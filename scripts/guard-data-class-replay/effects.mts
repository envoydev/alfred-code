import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import * as judges from '../../stack/hooks/guard-data-class-command.mts';
import { gitSafe } from '../../stack/hooks/hook-prelude.mts';
import {
  DEFAULT_ROOT_PARTS, DEFAULT_SAMPLE_LIMIT, TRANSCRIPT_EXT, GIT_TIMEOUT_MS, GIT_MAX_BUFFER, GIT_STATUS, GIT_KIND,
  GIT_OK_STATUSES, TOOL, FOUND_STATE,
} from './constants.mts';
import { createTally, noteAsk, noteQuery, queryGroup, reportOf, denySampleLine, askSampleLine, samplesText } from './tally.mts';
import { readVerdict, needsTrackedCheck, wantsHead, planQuery, queryFindings } from './judging.mts';
import { toolUses } from './transcript.mts';
import type { Findings, GitResult, QueryPlan, RepoFound, RunOptions, Samples, Tally, ToolItem } from './types.mts';

function transcriptsUnder(root: string): string[] {
  const found: string[] = [];
  const pending = [root];
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (dir === root) throw new Error('the transcripts root cannot be read', { cause: error });
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name.endsWith(TRANSCRIPT_EXT)) found.push(full);
    }
  }
  return found.sort();
}

function git(argv: string[], cwd: string, okStatuses: readonly (number | null)[]): GitResult {
  const [command, args, options] = gitSafe(argv, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER });
  const result = spawnSync(command, args, { ...options, encoding: 'utf8' });
  if (result.error) return { kind: 'code' in result.error && result.error.code === 'ENOENT' ? GIT_KIND.absent : GIT_KIND.fail, stdout: '' };
  if (result.status === GIT_STATUS.notARepo) return { kind: GIT_KIND.noRepo, stdout: '' };
  if (okStatuses.includes(result.status)) return { kind: GIT_KIND.ok, stdout: result.stdout || '' };
  return { kind: GIT_KIND.fail, stdout: '' };
}

function isFolder(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function isTracked(file: string): boolean {
  return git(judges.trackedArgv(file), path.dirname(file), GIT_OK_STATUSES.tracked).kind === GIT_KIND.ok;
}

function readHead(file: string): string | undefined {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(judges.HEAD_BYTES);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, count).toString('utf8');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function judgeRead(file: string): { branch: string; ext: string; bytes: number } | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const ext = path.extname(file);
  const facts = { base: path.basename(file), ext, bytes: stat.size, tracked: false, head: wantsHead(ext) ? readHead(file) : undefined };
  let verdict = readVerdict(facts);
  if (needsTrackedCheck(verdict)) {
    facts.tracked = isTracked(file);
    verdict = readVerdict(facts);
  }
  return verdict ? { branch: verdict.branch, ext, bytes: stat.size } : null;
}

function searchRepo(cwd: string | undefined, plan: QueryPlan): RepoFound {
  const found: RepoFound = { paths: [], names: [], state: FOUND_STATE.repo };
  if (!cwd || !isFolder(cwd)) return { ...found, state: FOUND_STATE.none };
  const steps = [
    { wanted: plan.paths, argv: judges.pathsArgv, ok: GIT_OK_STATUSES.paths, read: judges.pathsFound, key: 'paths' as const },
    { wanted: plan.names, argv: judges.namesArgv, ok: GIT_OK_STATUSES.names, read: judges.namesFound, key: 'names' as const },
  ];
  for (const step of steps) {
    if (!step.wanted.length) continue;
    const result = git(step.argv(step.wanted), cwd, step.ok);
    if (result.kind === GIT_KIND.noRepo || result.kind === GIT_KIND.absent) return { paths: [], names: [], state: FOUND_STATE.none };
    if (result.kind === GIT_KIND.fail) found.state = FOUND_STATE.failed;
    else found[step.key] = step.read(result.stdout, step.wanted);
  }
  return found;
}

function judgeQuery(name: string, input: unknown, cwd: string | undefined) {
  const texts = judges.judgedTexts(name, input);
  if (texts === null) return null;
  let state: string = FOUND_STATE.repo;
  let first: { text: string; findings: Findings } | null = null;
  for (const text of texts) {
    const found = searchRepo(cwd, planQuery(text));
    if (found.state === FOUND_STATE.failed) state = FOUND_STATE.failed;
    else if (found.state === FOUND_STATE.none && state === FOUND_STATE.repo) state = FOUND_STATE.none;
    const findings = queryFindings(text, found);
    if (findings.any && !first) first = { text, findings };
  }
  if (!texts.length) state = FOUND_STATE.noText;
  return { group: queryGroup(name), state, denied: first !== null, first };
}

function noteRead(tally: Tally, samples: Samples, item: ToolItem, cwd: string | undefined): void {
  tally.reads += 1;
  const input = item.input || {};
  if (typeof input.file_path !== 'string' || !input.file_path) return;
  const verdict = judgeRead(path.resolve(cwd || '', input.file_path));
  if (!verdict) return;
  noteAsk(tally, verdict.branch);
  samples.ask.push(askSampleLine(verdict.branch, verdict.ext, verdict.bytes));
}

function noteTool(tally: Tally, samples: Samples, item: ToolItem, cwd: string | undefined): void | undefined {
  if (item.name === TOOL.read) return noteRead(tally, samples, item, cwd);
  const outcome = judgeQuery(item.name, item.input, cwd);
  if (!outcome) return undefined;
  noteQuery(tally, outcome.group, outcome);
  if (outcome.denied && outcome.first) samples.deny.push(denySampleLine(item.name, outcome.first.findings, outcome.first.text));
  return undefined;
}

async function replayTranscript(file: string, tally: Tally, samples: Samples, seenIds: Set<unknown>): Promise<void> {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const lines = readline.createInterface({ input: fs.createReadStream(file, { fd, autoClose: false }), crlfDelay: Infinity });
    for await (const line of lines) {
      const row = toolUses(line);
      if (!row) continue;
      for (const item of row.items) {
        if (item.id) {
          if (seenIds.has(item.id)) continue;
          seenIds.add(item.id);
        }
        noteTool(tally, samples, item, row.cwd);
      }
    }
  } catch {
    tally.unreadable += 1;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export async function run({ root, samplesFile, sampleLimit }: RunOptions): Promise<Tally> {
  const base = root || path.join(os.homedir(), ...DEFAULT_ROOT_PARTS);
  const limit = Number.isInteger(sampleLimit) ? (sampleLimit as number) : DEFAULT_SAMPLE_LIMIT;
  const tally = createTally();
  const samples: Samples = { deny: [], ask: [] };
  const seenIds = new Set<unknown>();
  for (const file of transcriptsUnder(base)) {
    tally.transcripts += 1;
    await replayTranscript(file, tally, samples, seenIds);
  }
  if (samplesFile) fs.writeFileSync(samplesFile, samplesText(samples, limit));
  return reportOf(tally);
}

export function writeReport(report: Tally): void {
  process.stdout.write(JSON.stringify(report) + '\n');
}

export function failReplay(error: unknown): void {
  process.stderr.write(`replay failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
