// Everything a replay touches: the corpus, the manifest, the spawned hooks, the scratch folder and the report file.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Dirent } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DENY_EXIT, INJECTED, LEDGER_NAME, META_EXT, PRINTED_VERDICT, PROGRESS_EVERY, SLASH_EVENT, SLASH_HOOK, STDERR_CHARS, SUBAGENT_FILE, WRITE_UPS_FOLDER } from './constants.mts';
import { addTranscript, newExtraction, sha } from './extract.mts';
import { countLedgerRows, hasProbeRow } from './report.mts';
import type { Counts, Job, Result, TranscriptSource } from './types.mts';
import { TRANSCRIPT_EXT } from '../core/file-names.mts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const HOOKS_DIR = path.join(ROOT, 'stack', 'hooks');

export const coreCount = (): number => os.cpus().length;
export const folderExists = (folder: string): boolean => fs.existsSync(folder);
export const say = (line: string): void => { console.log(line); };
export const note = (line: string): void => { process.stderr.write(`${line}\n`); };

// The slash route's matcher, read from the manifest row that wires it - the commands Claude Code would spawn
// the hook for (a regex: its characters are past the exact-list set). Unreadable: every command is replayed.
function readCommandMatcher(): RegExp | null {
  try {
    const manifest: { hooks: { file: string; matcher?: string }[] } = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8'));
    const matcher = manifest.hooks.find((h) => h.file === SLASH_HOOK && h.matcher?.startsWith(SLASH_EVENT))?.matcher;
    return matcher === undefined ? null : new RegExp(matcher.slice(SLASH_EVENT.length));
  } catch { return null; }
}

// Every file under a folder that `wanted` keeps, the folders `skipped` names left out. A folder that cannot be read holds none.
function filesUnder(folder: string, wanted: (name: string, folder: string) => boolean, skipped: string | null = null): string[] {
  let entries: Dirent[];
  try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((e) => {
    const full = path.join(folder, e.name);
    if (e.isDirectory()) return e.name === skipped ? [] : filesUnder(full, wanted, skipped);
    return wanted(e.name, folder) ? [full] : [];
  });
}

export const transcriptsUnder = (corpus: string): string[] => filesUnder(corpus, (name) => name.endsWith(TRANSCRIPT_EXT), WRITE_UPS_FOLDER);

function readTranscript(file: string): TranscriptSource | null {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  // The seat a subagent ran as is what the harness sends as agent_type; a transcript with no readable .meta.json names none.
  let agentType = '';
  if (SUBAGENT_FILE.test(file)) {
    try { agentType = JSON.parse(fs.readFileSync(file.slice(0, -TRANSCRIPT_EXT.length) + META_EXT, 'utf8')).agentType || ''; } catch { agentType = ''; }
  }
  return { file, text, agentType };
}

export function extract(files: string[], { stops }: { stops: number }): { jobs: Job[]; counts: Counts } {
  const found = newExtraction();
  const commandMatcher = readCommandMatcher();
  for (const file of files) {
    const source = readTranscript(file);
    if (source) addTranscript(found, source, { stops, commandMatcher });
  }
  return { jobs: [...found.jobs.values()], counts: found.counts };
}

// Replay. Each job is the shipped hook, spawned exactly as the harness spawns
// it. The isolation matters: ALFRED_CODE_DOCS_PATH goes to scratch so no state
// file or hook-block row lands in a real project, and CLAUDE_CONFIG_DIR is empty
// so a real account settings.json model id cannot move a context threshold.
function makeEnv(scratch: string, cwd: string | undefined): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CLAUDE_PROJECT_DIR: cwd || scratch,
    ALFRED_CODE_DOCS_PATH: path.join(scratch, 'docs'),
    // 2.8.0: the hooks' state and ledgers sit in the data root (stack/hooks/layout.mts) - kept in scratch too
    ALFRED_CODE_DATA_PATH: scratch,
    CLAUDE_CONFIG_DIR: path.join(scratch, 'config'),
    ALFRED_CODE_INSTRUMENT: '0',
    // Once-markers and latches (the SubagentStop hold, the fresh-session latch) land in scratch: in the
    // default os.tmpdir() a second replay would read the first run's markers and pass every repeat.
    ALFRED_CODE_HOOK_LOG_DIR: scratch,
  };
}

function ledgerText(scratch: string, sessionId: unknown): string {
  try { return fs.readFileSync(path.join(scratch, 'statistics', LEDGER_NAME, `${sessionId}${TRANSCRIPT_EXT}`), 'utf8'); } catch { return ''; }
}

// A deny route fires on exit 2, or on an ask or a deny the guard prints (guards ask where a person can answer). A probe
// route fires when its row landed in the job's own session ledger. An injection route fires when it actually emitted
// additionalContext - a silent exit 0 is the hook deciding there was nothing to say.
function hasFired(job: Job, status: number | null, out: string, scratch: string): boolean {
  if (job.deny) return status === DENY_EXIT || PRINTED_VERDICT.test(out);
  if (job.probe) return hasProbeRow(ledgerText(scratch, job.payload?.session_id), job.probe);
  return INJECTED.test(out);
}

function runOne(job: Job, scratch: string): Promise<Result> {
  return new Promise((resolve) => {
    let payload = job.payload;
    let prefixPath = '';
    if (job.prefix) {
      // The transcript the hook would have read at that moment: the real bytes up to this row.
      // Three of the guards size the session's context off it, so a payload WITHOUT it can never
      // fire - the first full run reported two of them dead for exactly that reason.
      const lines = fs.readFileSync(job.prefix.file, 'utf8').split('\n');
      prefixPath = path.join(scratch, 'transcripts', sha(job.key) + TRANSCRIPT_EXT);
      fs.writeFileSync(prefixPath, lines.slice(0, job.prefix.upto + 1).join('\n') + '\n');
      payload = payload
        ? { ...payload, transcript_path: prefixPath }
        : { hook_event_name: 'Stop', transcript_path: prefixPath, cwd: job.cwd };
    }
    const child = spawn(process.execPath, [path.join(HOOKS_DIR, job.hook)], {
      env: makeEnv(scratch, job.cwd), stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', () => resolve({ key: job.key, route: job.route, status: -1, fired: false, error: 'spawn' }));
    child.on('close', (status) => {
      if (prefixPath) fs.rmSync(prefixPath, { force: true });
      const failed = status !== 0 && status !== DENY_EXIT;
      resolve({ key: job.key, route: job.route, status, fired: hasFired(job, status, out, scratch), error: failed ? err.slice(0, STDERR_CHARS) : '' });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function pool(jobs: Job[], n: number, scratch: string, onTick: (done: number, total: number) => void): Promise<Result[]> {
  const results: Result[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => {
    while (i < jobs.length) {
      const job = jobs[i++] as Job;
      results.push(await runOne(job, scratch));
      if (results.length % PROGRESS_EVERY === 0) onTick(results.length, jobs.length);
    }
  });
  await Promise.all(workers);
  return results;
}

// Runs the jobs in a scratch folder that is removed however the run ends: it holds the transcripts' own text.
export async function replay(jobs: Job[], atOnce: number): Promise<{ results: Result[]; seconds: number }> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-replay-'));
  const started = Date.now();
  const elapsed = (): number => Math.round((Date.now() - started) / 1000);
  try {
    fs.mkdirSync(path.join(scratch, 'transcripts'));
    fs.mkdirSync(path.join(scratch, 'config'));
    const results = await pool(jobs, atOnce, scratch, (done, total) => note(`  ${done}/${total} (${elapsed()}s)`));
    return { results, seconds: elapsed() };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// The rows `<data root>/statistics/hook-blocks/<session>.jsonl` (`<docs-path>/hook-blocks/` before 2.8.0) accumulated in the field, collected with the
// bundles. Small - the ledger shipped recently, so most bundles predate it - but it is ground truth.
export function fieldBlocks(corpus: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const isLedger = (name: string, folder: string): boolean =>
    name.endsWith(TRANSCRIPT_EXT) && (name.startsWith(LEDGER_NAME) || path.basename(folder) === LEDGER_NAME);
  for (const file of filesUnder(corpus, isLedger)) {
    try { countLedgerRows(fs.readFileSync(file, 'utf8'), counts); } catch { continue; }
  }
  return counts;
}

export const today = (): string => new Date().toISOString().slice(0, 10);
export const writeReport = (file: string, text: string): void => { fs.writeFileSync(file, text); };
