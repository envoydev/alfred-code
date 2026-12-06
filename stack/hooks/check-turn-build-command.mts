// check-turn-build.js - Stop only. ONE scoped build check per turn,
// seeded OFF: nothing runs unless ALFRED_CODE_TURN_CHECK=1, and it turns on per project only after a
// measured week shows 'green' claims with no check behind them.
//   Stop  reads the turn's changed files from git - every path `git status` lists whose mtime is past the
//         previous Stop's marker (<data root>/state/sessions/turn-check-<session>), or past the session's start on its
//         first Stop - and when they hold source files, runs ONE check per nearest root - `tsc --noEmit -p
//         <tsconfig>` (the project's own node_modules/.bin/tsc) for TypeScript, `dotnet build --no-restore
//         -v q <csproj>` for C# - and hands the first 20 error lines back as a Stop block. Once per turn: the
//         continuation Stop after ITS OWN block (the Stop chain) passes and leaves the marker alone, so its
//         fix-up edits are the next turn's check.
// It was a PostToolUse hook on every edit too, listing the written paths - a process the model waited on after
// each edit, in every project, while no project had the check on (hooks review 2026-10-16). Git already knows
// what changed; the marker's time says which changes are this turn's. Outside a git work tree, or with no
// marker and no readable session start, nothing is this turn's and the check passes.
// A missing compiler, a timeout or anything unreadable is a pass: this hook reports errors, it never
// guesses them. It carries its OWN declared timeout (60s, install/settings.mts HOOK_TIMEOUTS) - the one
// documented exception to the 10s rule - and keeps its checks inside BUDGET_MS of it.
import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./check-turn-build.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type Spawn = (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => Partial<SpawnSyncReturns<string>> & { error?: NodeJS.ErrnoException | undefined };
export interface Root
{
  kind: 'ts' | 'cs';
  config: string;
  cwd: string;
  bin: string | null;
}
interface Outcome
{
  root: string;
  outcome: string;
  errors?: number;
}
interface StopResult
{
  code: number;
  stderr: string;
}
// The Stop payload's fields this file reads; it is parsed JSON, so each may be absent.
interface StopPayload
{
  hook_event_name?: string;
  cwd?: string;
  session_id?: string;
  transcript_path?: string;
  stop_hook_active?: boolean;
}
// The members of hook-prelude.mts this file reads: all but envOf are feature-detected, since a skewed copy may lack them.
interface Prelude
{
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined;
  stopHeldThisCycle?: (hook: string, input: StopPayload) => boolean;
  markStopHeld: (hook: string, input: StopPayload) => void;
  switchOn?: (suffix: string) => boolean;
  standDown: (hook: string) => boolean;
  yieldToCopiedTwin?: (hook: string) => boolean;
  cursorStandDown: (payload: StopPayload, file: string) => boolean;
  sweepStale?: (dir: string, prefix: string) => void;
}
interface Layout
{
  statePath: (root: string, kind: string, name: string) => string;
  findState: (root: string, kind: string, name: string) => string;
  statsPath: (root: string, parts: string[]) => string;
}

export const MAX_LINES = 20;
export const BUDGET_MS = 50000;
const TS_FILE = /\.(ts|tsx|mts|cts)$/i;
const CS_FILE = /\.cs$/i;
const WIN = process.platform === 'win32';

const inside = (file: string, root: string): boolean => { const rel = path.relative(root, file); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

// The nearest directory at or above `dir`, and not above `root`, that `has` a match.
function nearestUp<T>(dir: string, root: string, has: (dir: string) => T | null): T | null
{
  for (let d = dir; ; d = path.dirname(d))
  {
    const hit = has(d);
    if (hit) return hit;
    if (d === root || path.dirname(d) === d || !inside(d, root)) return null;
  }
}
const tsconfigIn = (d: string): string | null => { const f = path.join(d, 'tsconfig.json'); return fs.existsSync(f) ? f : null; };
const csprojIn = (d: string): string | null => { try { const n = fs.readdirSync(d).filter((x) => /\.csproj$/i.test(x)).sort()[0]; return n ? path.join(d, n) : null; } catch { return null; } };
const tscIn = (d: string): string | null => { const f = path.join(d, 'node_modules', '.bin', WIN ? 'tsc.cmd' : 'tsc'); return fs.existsSync(f) ? f : null; };

// The written source files, grouped by the root each one builds under: one entry per tsconfig or csproj.
export function groupRoots(files: string[], root: string): Root[]
{
  const roots = new Map<string, Root>();
  for (const file of files)
  {
    if (!inside(file, root)) continue;
    const dir = path.dirname(file);
    if (TS_FILE.test(file))
    {
      const config = nearestUp(dir, root, tsconfigIn);
      if (!config || roots.has(config)) continue;
      const cwd = path.dirname(config);
      roots.set(config, { kind: 'ts', config, cwd, bin: nearestUp(cwd, root, tscIn) });
    }
    else if (CS_FILE.test(file))
    {
      const config = nearestUp(dir, root, csprojIn);
      if (!config || roots.has(config)) continue;
      roots.set(config, { kind: 'cs', config, cwd: path.dirname(config), bin: 'dotnet' });
    }
  }
  return [...roots.values()];
}

// The command line for one root. On Windows the tsc shim is a .cmd, which Node spawns only through the
// shell - and cmd.exe splits an unquoted path at its first space (C:\Users\First Last\...), so the
// shim's path is quoted there. Every other launch is a plain argv, no shell.
export function commandFor(r: Root, win = WIN): { cmd: string | null; args: string[]; shell: boolean }
{
  const shell = win && r.kind === 'ts';
  const args = r.kind === 'ts' ? ['--noEmit', '-p', path.basename(r.config)] : ['build', '--no-restore', '-v', 'q', r.config];
  return { cmd: shell ? `"${r.bin}"` : r.bin, args, shell };
}

// Runs each root's check inside one shared budget; returns the first MAX_LINES distinct error lines and
// one outcome per root. `spawn` is spawnSync's shape, injected so the budget and timeouts are testable.
export function runChecks(roots: Root[], { budgetMs = BUDGET_MS, spawn = spawnSync, now = Date.now }: { budgetMs?: number; spawn?: Spawn; now?: () => number } = {}): { errors: string[]; outcomes: Outcome[] }
{
  const started = now();
  const errors: string[] = [];
  const outcomes: Outcome[] = [];
  for (const r of roots)
  {
    const left = budgetMs - (now() - started);
    if (!r.bin || left <= 0) { outcomes.push({ root: r.config, outcome: r.bin ? 'no-budget' : 'missing' }); continue; }
    const { cmd, args, shell } = commandFor(r);
    const res = spawn(cmd as string, args, { cwd: r.cwd, encoding: 'utf8', timeout: left, shell, windowsHide: true }) || {};
    if (res.error && res.error.code === 'ENOENT') { outcomes.push({ root: r.config, outcome: 'missing' }); continue; }
    if (res.status === null) { outcomes.push({ root: r.config, outcome: 'timeout' }); continue; }
    const pattern = r.kind === 'ts' ? /error TS\d+/ : /: error [A-Z]+\d+/;
    const lines = `${res.stdout || ''}\n${res.stderr || ''}`.split(/\r?\n/).filter((l) => pattern.test(l));
    // A project never restored fails `--no-restore` with NETSDK1004 (no assets file) on every line - not this turn's
    // error, and the check never restores, as its header says. A pass, said in the outcome (audit 2026-10-08 row 45).
    if (r.kind === 'cs' && res.status !== 0 && lines.length && lines.every((l) => /error NETSDK1004\b/.test(l)))
    { outcomes.push({ root: r.config, outcome: 'not-restored' }); continue; }
    outcomes.push({ root: r.config, outcome: res.status === 0 ? 'clean' : 'errors', errors: lines.length });
    for (const l of lines) if (errors.length < MAX_LINES && !errors.includes(l.trim())) errors.push(l.trim());
  }
  return { errors, outcomes };
}

// This turn's changed files, absolute: every path `git status` lists under the repo - tracked changes and untracked
// files, a rename by its new name - whose mtime is past `since`. A deleted file has no mtime and is skipped: the
// edits that removed its uses are listed. Not a git work tree, or git failing: none. Git prints the repo top's REAL
// path (macOS: /private/var/... for a /var/... project dir), so the files are spelled from `root` as the caller
// spells it - groupRoots holds every file to that root.
export function changedSince(root: string, since: number, { spawn = spawnSync }: { spawn?: Spawn } = {}): string[]
{
  const git = (args: string[]) => spawn('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', timeout: 10000, windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }) || {};
  const top = git(['rev-parse', '--show-toplevel']);
  const status = top.status === 0 ? git(['status', '--porcelain=v1', '-z', '--untracked-files=all']) : null;
  if (!status || status.status !== 0) return [];
  let realRoot = root;
  try { realRoot = fs.realpathSync.native(root); } catch { /* a root that cannot be resolved keeps its spelling */ }
  const base = path.resolve(root, path.relative(realRoot, String(top.stdout).trim()));
  const entries = String(status.stdout || '').split('\0');
  const files: string[] = [];
  for (let i = 0; i < entries.length; i++)
  {
    const e = entries[i] as string;
    if (e.length < 4) continue;
    if (/^[RC]/.test(e)) i++; // the rename's or copy's old path follows its new one
    const file = path.resolve(base, e.slice(3));
    try { if (fs.statSync(file).mtimeMs > since) files.push(file); } catch { /* deleted: no mtime */ }
  }
  return files;
}

// When this session began: the transcript's first timestamp, else the file's birth time, else 0 (unknown).
export function sessionStartMs(transcript: string): number
{
  if (!transcript) return 0;
  try
  {
    const fd = fs.openSync(transcript, 'r');
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(buf.toString('utf8', 0, n));
    const at = m ? Date.parse(m[1] as string) : NaN;
    if (at > 0) return at;
    const born = fs.statSync(transcript).birthtimeMs;
    return born > 0 ? born : 0;
  }
  catch { return 0; }
}

// THE STOP STEP - run by history-session.js inside its own Stop process (the user's ruling of 2026-10-16: this hook
// started a node process every turn to read a switch that is off in every project), or by this file's own wiring where
// history-session is not wired. Its gates are its own, so history switched off leaves the check alone and the reverse.
// Returns { code, stderr }: 2 blocks the stop with the text; 0 passes. Never throws, never exits.
const PASS: StopResult = Object.freeze({ code: 0, stderr: '' });
export function stopCheck(rawPayload: unknown): StopResult
{
  // STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in
  // every hook. Fail-open: envOf falls back to the bare ALFRED_CODE_ read (pre-2.0.0 behaviour: 'an
  // install without the prelude runs the hook unchanged') when hook-prelude.mts cannot be loaded - a
  // skewed copy (a newer hook beside an older/missing engine) must still orient, not crash.
  let envOf = (env: NodeJS.ProcessEnv, suffix: string): string | undefined => env[`ALFRED_CODE_${suffix}`];
  let switchOn = (suffix: string): boolean => String(envOf(process.env, suffix) || '').trim() === '1';
  // The Stop chain (hook-prelude.mts stopHeldThisCycle): without the prelude, any continuation stands down - the old reading.
  let stopHeld = (input: StopPayload): boolean => !!(input && input.stop_hook_active);
  let markHeld = (input: StopPayload): void => { void input; };
  try
  {
    const prelude = require('./hook-prelude.mts') as Prelude;
    envOf = prelude.envOf;
    if (prelude.stopHeldThisCycle)
    {
      stopHeld = (input) => (prelude.stopHeldThisCycle as NonNullable<Prelude['stopHeldThisCycle']>)('check-turn-build', input);
      markHeld = (input) => prelude.markStopHeld('check-turn-build', input);
    }
    // the hook profile applies here: strict reads the seeded 0 as on
    if (typeof prelude.switchOn === 'function') switchOn = (suffix) => (prelude.switchOn as NonNullable<Prelude['switchOn']>)(suffix);
    if (prelude.standDown('check-turn-build')) return PASS;
    // The plugin's copy also steps aside for a copied history-session: on the copy route that copy carries the check
    // (its row folds into history-session's), so the plugin's would run it a second time.
    if (typeof prelude.yieldToCopiedTwin === 'function' && prelude.yieldToCopiedTwin('history-session')) return PASS;
  }
  catch { /* an install without the prelude runs the hook unchanged */ }
  if (!switchOn('TURN_CHECK')) return PASS;
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) return PASS;
  const payload = rawPayload as StopPayload;
  // GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards.
  let cursorOff = false;
  try { cursorOff = (require('./hook-prelude.mts') as Prelude).cursorStandDown(payload, ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) return PASS;
  const event = payload.hook_event_name;
  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd());
  const docs = path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs');
  const sid = String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_');
  const name = `turn-check-${sid.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  // 2.8.0: session scratch, <data root>/state/sessions/ (layout.mts); the marker a pre-2.8.0 hook left in <docs>/flow/ is
  // still read once, and without layout.mts beside this file flow/ stays the only home
  let layout: Layout | null = null;
  try { layout = require('./layout.mts') as Layout; } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
  const legacy = path.join(docs, 'flow', name);
  const marker = layout ? layout.statePath(root, 'sessions', name) : legacy;
  const lastMarker = layout ? layout.findState(root, 'sessions', name) : legacy;

  if (event !== 'Stop') return PASS;
  // The continuation after OUR block passes and leaves the marker where the blocked Stop set it, so the fix-up edits
  // are the next turn's check - once per turn. One a sibling Stop hook caused is checked: its fix-up edits are this
  // turn's (hook-prelude.mts, the Stop chain - audit 2026-10-08 S1).
  if (stopHeld(payload)) return PASS;

  // This turn began at the previous Stop's marker, or - the session's first Stop - when the session began. The marker
  // moves to now before the check, so an edit made after this Stop is the next turn's.
  let since = 0;
  try { since = fs.statSync(lastMarker).mtimeMs; } catch { since = sessionStartMs(String(payload.transcript_path || '')); }
  try
  {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, `${new Date().toISOString()}\n`);
    const prelude = require('./hook-prelude.mts') as Prelude;
    if (typeof prelude.sweepStale === 'function') prelude.sweepStale(path.dirname(marker), 'turn-check-');
  }
  catch { /* no marker: the next Stop measures from the session start again */ }
  if (!since) return PASS;
  const roots = groupRoots(changedSince(root, since), root);
  if (!roots.length) return PASS;
  const { errors, outcomes } = runChecks(roots);
  // A root left unchecked because it was never restored is one `mode: probe` row, so the week's tally can tell a
  // checked turn from one the check could not judge; the block rate skips it like every mode row.
  if (outcomes.some((o) => o.outcome === 'not-restored'))
  {
    try
    {
      const dir = layout ? layout.statsPath(root, ['hook-blocks']) : path.join(docs, 'hook-blocks');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({
        ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: 'Stop', tool: '', mode: 'probe', kind: 'not-restored',
        reason: 'probe: a project the turn changed was never restored, so dotnet build --no-restore could not judge it - logged, not blocked',
        detail: { roots: outcomes.filter((o) => o.outcome === 'not-restored').map((o) => path.relative(root, o.root)) },
      })}\n`);
    }
    catch { /* a log row never throws */ }
  }
  if (!errors.length) return PASS;

  const ran = outcomes.filter((o) => o.outcome === 'errors').map((o) => o.root);
  const commands = roots.filter((r) => ran.includes(r.config)).map((r) => (r.kind === 'ts'
    ? `tsc --noEmit -p ${path.basename(r.config)} (in ${path.relative(root, r.cwd) || '.'})`
    : `dotnet build --no-restore -v q ${path.relative(root, r.config)}`));
  try
  {
    const dir = layout ? layout.statsPath(root, ['hook-blocks']) : path.join(docs, 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: 'Stop', tool: '',
      reason: `the turn's build check failed: ${errors.length} error line(s) shown`, detail: { roots: outcomes },
    })}\n`);
  }
  catch { /* a log row never throws */ }
  markHeld(payload);
  return {
    code: 2, // guard-ask: Stop hold
    stderr: `This turn changed source files and the build check for them fails - ${commands.join('; ')}.\n` +
      `The first ${errors.length} error line(s):\n${errors.join('\n')}\n` +
      'Fix them, or say plainly why they stand, before ending the turn. The check runs once per turn;\n' +
      'ALFRED_CODE_TURN_CHECK=0 in the data root\'s .variables switches it off.\n',
  };
}

// Its own wiring - the copy route with history-session not picked, or an install the fold has not reached yet.
if (IS_MAIN)
{
  let payload: unknown = null;
  try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const r = stopCheck(payload);
  if (r.stderr) process.stderr.write(r.stderr);
  process.exit(r.code);
}
