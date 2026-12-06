import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import * as judges from '../../stack/hooks/guard-data-class-command.mts';
import {
  DEFAULT_ROOT_PARTS, DEFAULT_SAMPLE_LIMIT, TRANSCRIPT_EXT, TOOL_USE_MARK, GIT_TIMEOUT_MS, GIT_MAX_BUFFER, GIT_STATUS,
  GIT_SAFE_ARGS, TOOL, QUERY_GROUP, FOUND_STATE, SAMPLE_KIND,
} from './constants.mts';
import { createTally, noteQuery, reportOf, denySampleLine, askSampleLine, evenlySpaced } from './tally.mts';
import { readVerdict, needsTrackedCheck, wantsHead, planQuery, queryFindings } from './judging.mts';

type Tally = ReturnType<typeof createTally>;
type QueryGroup = (typeof QUERY_GROUP)[keyof typeof QUERY_GROUP];
type Plan = ReturnType<typeof planQuery>;
type RepoFound = { paths: unknown[]; names: unknown[]; state: string };
interface Samples { deny: string[]; ask: string[] }
interface GitResult { kind: string; stdout: string }
interface Findings { any: boolean; paths: unknown[]; names: unknown[]; codeLines?: number }
interface ToolItem { id?: unknown; name: string; input?: Record<string, unknown> }
interface TranscriptRow { cwd?: unknown; message?: { content?: unknown } }
interface RunOptions { root?: string | undefined; samplesFile?: string | undefined; sampleLimit?: number | undefined }

function transcriptsUnder(root: string): string[] {
  const found: string[] = [];
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop() as string;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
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
  const result = spawnSync('git', GIT_SAFE_ARGS.concat(argv), {
    cwd,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    encoding: 'utf8',
  });
  if (result.error) return { kind: (result.error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'fail', stdout: '' };
  if (result.status === GIT_STATUS.notARepo) return { kind: 'norepo', stdout: '' };
  if (okStatuses.includes(result.status)) return { kind: 'ok', stdout: result.stdout || '' };
  return { kind: 'fail', stdout: '' };
}

function isFolder(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function isTracked(file: string): boolean {
  return git(judges.trackedArgv(file) as string[], path.dirname(file), [0]).kind === 'ok';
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

function searchRepo(cwd: string | undefined, plan: Plan): RepoFound {
  const found: RepoFound = { paths: [], names: [], state: FOUND_STATE.repo };
  if (!cwd || !isFolder(cwd)) return { ...found, state: FOUND_STATE.none };
  const steps = [
    { wanted: plan.paths, argv: judges.pathsArgv, ok: [0], read: judges.pathsFound, key: 'paths' as const },
    { wanted: plan.names, argv: judges.namesArgv, ok: [0, 1], read: judges.namesFound, key: 'names' as const },
  ];
  for (const step of steps) {
    if (!step.wanted.length) continue;
    const result = git(step.argv(step.wanted), cwd, step.ok);
    if (result.kind === 'norepo' || result.kind === 'absent') return { paths: [], names: [], state: FOUND_STATE.none };
    if (result.kind === 'fail') found.state = FOUND_STATE.failed;
    else found[step.key] = step.read(result.stdout, step.wanted);
  }
  return found;
}

function queryGroup(name: string): QueryGroup {
  if (name === TOOL.webSearch) return QUERY_GROUP.webSearch;
  if (name === TOOL.webFetch) return QUERY_GROUP.webFetch;
  return QUERY_GROUP.mcp;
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
    const findings = queryFindings(text, found) as Findings;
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
  // @ts-expect-error - Record<string, number> read by index is number | undefined; tally.mts types asks by string, a branch-keyed type there would remove this
  tally.asks[verdict.branch] += 1;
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

function toolUses(line: string): { cwd: string; items: ToolItem[] } | null {
  if (!line.includes(TOOL_USE_MARK)) return null;
  let row: TranscriptRow | null;
  try {
    row = JSON.parse(line);
  } catch {
    return null;
  }
  const content = row && row.message && row.message.content;
  if (!Array.isArray(content)) return null;
  return { cwd: typeof row?.cwd === 'string' ? row.cwd : '', items: content.filter((c) => c && c.type === 'tool_use') };
}

async function replayTranscript(file: string, tally: Tally, samples: Samples, seenIds: Set<unknown>): Promise<void> {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const lines = readline.createInterface({ input: fs.createReadStream(null as unknown as string, { fd, autoClose: false }), crlfDelay: Infinity });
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

function writeSamples(file: string, samples: Samples, limit: number): void {
  const body = ([] as string[])
    .concat(evenlySpaced(samples.deny, limit).map((l) => `${SAMPLE_KIND.deny}\t${l}`))
    .concat(evenlySpaced(samples.ask, limit).map((l) => `${SAMPLE_KIND.ask}\t${l}`));
  fs.writeFileSync(file, body.join('\n') + '\n');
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
  if (samplesFile) writeSamples(samplesFile, samples, limit);
  return reportOf(tally);
}
