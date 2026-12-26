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
  [key: string]: unknown;
}
// hook-prelude.mts and layout.mts load inside a try, so an install without them runs the check unchanged; a prelude
// older than this hook may lack every member but the four it calls outright, so the other four are feature-detected.
type PreludeModule = typeof import('./hook-prelude.mts');
type Prelude = Pick<PreludeModule, 'envOf' | 'markStopHeld' | 'standDown' | 'cursorStandDown'>
  & Partial<Pick<PreludeModule, 'stopHeldThisCycle' | 'switchOn' | 'yieldToCopiedTwin' | 'sweepStale'>>;
type Layout = Pick<typeof import('./layout.mts'), 'statePath' | 'findState' | 'statsPath' | 'dataRootOf' | 'variablesName'>;

export const MAX_LINES = 20;
const BUDGET_MS = 50000;
const GIT_TIMEOUT_MS = 10000;
const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const TRANSCRIPT_HEAD_BYTES = 65536;
const TIMESTAMP_FIELD = /"timestamp"\s*:\s*"([^"]+)"/;
const TS_ERROR_LINE = /error TS\d+/;
const CS_ERROR_LINE = /: error [A-Z]+\d+/;
const NOT_RESTORED_LINE = /error NETSDK1004\b/;
const TS_FILE = /\.(ts|tsx|mts|cts)$/i;
const CS_FILE = /\.cs$/i;
const NO_OWN_FILES = /"files"\s*:\s*\[\s*\]/;
const OWN_INCLUDE = /"include"\s*:\s*\[\s*[^\]\s]/;
const OWN_REFERENCES = /"references"\s*:\s*\[\s*[^\]\s]/;
const NOT_BUILT_LINE = /error TS6305\b/;
const REFERENCE_FILE = /"path"\s*:\s*"(?:\.\/)?([^"/\\]+\.json)"/g;
const WIN = process.platform === 'win32';

const inside = (file: string, root: string): boolean => { const rel = path.relative(root, file); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

// The nearest directory at or above `dir`, and not above `root`, that `has` a match.
function nearestUp<T>(dir: string, root: string, has: (dir: string) => T | null): T | null
{
  for (let folder = dir; ; folder = path.dirname(folder))
  {
    const hit = has(folder);
    if (hit) return hit;
    if (folder === root || path.dirname(folder) === folder || !inside(folder, root)) return null;
  }
}
const tsconfigIn = (d: string): string | null => { const f = path.join(d, 'tsconfig.json'); return fs.existsSync(f) ? f : null; };
const csprojIn = (d: string): string | null => { try { const n = fs.readdirSync(d).filter((x) => /\.csproj$/i.test(x)).sort()[0]; return n ? path.join(d, n) : null; } catch { return null; } };
const tscIn = (d: string): string | null => { const f = path.join(d, 'node_modules', '.bin', WIN ? 'tsc.cmd' : 'tsc'); return fs.existsSync(f) ? f : null; };
// A solution tsconfig - `"files": []` and references, as the Angular CLI and Vite write it - compiles nothing itself, so
// the configs beside it are checked in its place. A reference to a folder needs no row: that folder's own tsconfig.json is
// the nearest one to its files. A config that references another itself is left out: the compiler reads that project from its
// last build, and a missing or an old one gives errors on correct code. Read by pattern, since the file may hold comments; unreadable or any other shape is itself.
const standsAlone = (config: string): boolean => { try { return !OWN_REFERENCES.test(fs.readFileSync(config, 'utf8')); } catch { return false; } };
function configsOf(config: string): string[]
{
  let text = '';
  try { text = fs.readFileSync(config, 'utf8'); } catch { return [config]; }
  if (!NO_OWN_FILES.test(text) || OWN_INCLUDE.test(text)) return [config];
  const beside = [...text.matchAll(REFERENCE_FILE)].map((m) => path.join(path.dirname(config), m[1] as string)).filter(standsAlone);
  return beside.length ? [...new Set(beside)] : [config];
}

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
      if (!config) continue;
      const cwd = path.dirname(config);
      for (const own of configsOf(config))
        if (!roots.has(own)) roots.set(own, { kind: 'ts', config: own, cwd, bin: nearestUp(cwd, root, tscIn) });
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
export function commandFor(target: Root, win = WIN): { cmd: string | null; args: string[]; shell: boolean }
{
  const shell = win && target.kind === 'ts';
  const args = target.kind === 'ts' ? ['--noEmit', '-p', path.basename(target.config)] : ['build', '--no-restore', '-v', 'q', target.config];
  return { cmd: shell ? `"${target.bin}"` : target.bin, args, shell };
}

// Runs each root's check inside one shared budget; returns the first MAX_LINES distinct error lines and
// one outcome per root. `spawn` is spawnSync's shape, injected so the budget and timeouts are testable.
export function runChecks(roots: Root[], { budgetMs = BUDGET_MS, spawn = spawnSync, now = Date.now }: { budgetMs?: number; spawn?: Spawn; now?: () => number } = {}): { errors: string[]; outcomes: Outcome[] }
{
  const started = now();
  const errors: string[] = [];
  const outcomes: Outcome[] = [];
  for (const target of roots)
  {
    const left = budgetMs - (now() - started);
    if (!target.bin || left <= 0) { outcomes.push({ root: target.config, outcome: target.bin ? 'no-budget' : 'missing' }); continue; }
    const { cmd, args, shell } = commandFor(target);
    const result = spawn(cmd as string, args, { cwd: target.cwd, encoding: 'utf8', timeout: left, shell, windowsHide: true }) || {};
    if (result.error && result.error.code === 'ENOENT') { outcomes.push({ root: target.config, outcome: 'missing' }); continue; }
    if (result.status === null) { outcomes.push({ root: target.config, outcome: 'timeout' }); continue; }
    const pattern = target.kind === 'ts' ? TS_ERROR_LINE : CS_ERROR_LINE;
    const lines = `${result.stdout || ''}\n${result.stderr || ''}`.split(/\r?\n/).filter((l) => pattern.test(l));
    // TS6305: a project this config references was never built, so its types are unknown and every line after may come from that.
    if (target.kind === 'ts' && lines.some((l) => NOT_BUILT_LINE.test(l))) { outcomes.push({ root: target.config, outcome: 'not-built' }); continue; }
    // A project never restored fails `--no-restore` with NETSDK1004 (no assets file) on every line - not this turn's
    // error, and the check never restores, as its header says. A pass, said in the outcome (audit 2026-10-08 row 45).
    if (target.kind === 'cs' && result.status !== 0 && lines.length && lines.every((l) => NOT_RESTORED_LINE.test(l)))
    { outcomes.push({ root: target.config, outcome: 'not-restored' }); continue; }
    outcomes.push({ root: target.config, outcome: result.status === 0 ? 'clean' : 'errors', errors: lines.length });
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
  const git = (args: string[]) => spawn('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true, maxBuffer: GIT_MAX_BUFFER_BYTES, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }) || {};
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
    const entry = entries[i] as string;
    if (entry.length < 4) continue;
    if (/^[RC]/.test(entry)) i++; // the rename's or copy's old path follows its new one
    const file = path.resolve(base, entry.slice(3));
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
    const head = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
    let read = 0;
    try { read = fs.readSync(fd, head, 0, head.length, 0); }
    finally { fs.closeSync(fd); }
    const stamp = TIMESTAMP_FIELD.exec(head.toString('utf8', 0, read));
    const at = Date.parse(stamp?.[1] ?? '');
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
// The hint's switch, spelled for the file the project's values are in: variables.json's PascalCase key, or the env key of the
// old dotenv file an unconverted project still holds. A layout.mts without the name reader (an older copy route) reads as variables.json.
function switchOff(root: string, layout: Layout | null): string
{
  let name = 'variables.json';
  try { if (layout && typeof layout.variablesName === 'function' && typeof layout.dataRootOf === 'function') name = layout.variablesName(path.join(root, ...layout.dataRootOf(root).split('/'))); }
  catch { /* the file name is only wording: variables.json */ }
  return name === 'variables.json' ? '"TurnCheck": "0" in the data root\'s variables.json' : `ALFRED_CODE_TURN_CHECK=0 in the data root's ${name}`;
}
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
    const heldThisCycle = prelude.stopHeldThisCycle;
    if (heldThisCycle)
    {
      stopHeld = (input) => heldThisCycle('check-turn-build', input);
      markHeld = (input) => prelude.markStopHeld('check-turn-build', input);
    }
    // the hook profile applies here: strict reads the seeded 0 as on
    const profileSwitch = prelude.switchOn;
    if (typeof profileSwitch === 'function') switchOn = (suffix) => profileSwitch(suffix);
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
  // One row of the session's hook-blocks ledger, after the four fields every row carries.
  const ledgerRow = (row: Record<string, unknown>): void =>
  {
    try
    {
      const dir = layout ? layout.statsPath(root, ['hook-blocks']) : path.join(docs, 'hook-blocks');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: 'Stop', tool: '', ...row })}\n`);
    }
    catch { /* a log row never throws */ }
  };
  // A root left unchecked - never restored, or reading a project that was never built - is one `mode: probe` row a kind, so
  // the week's tally can tell a checked turn from one the check could not judge; the block rate skips it like every mode row.
  for (const [kind, why] of [['not-restored', 'a project the turn changed was never restored, so dotnet build --no-restore could not judge it'],
    ['not-built', 'a project the turn changed references one that was never built, so tsc --noEmit could not judge it']] as const)
  {
    const unjudged = outcomes.filter((o) => o.outcome === kind);
    if (!unjudged.length) continue;
    ledgerRow({ mode: 'probe', kind, reason: `probe: ${why} - logged, not blocked`, detail: { roots: unjudged.map((o) => path.relative(root, o.root)) } });
  }
  if (!errors.length) return PASS;

  const ran = outcomes.filter((o) => o.outcome === 'errors').map((o) => o.root);
  const commands = roots.filter((checked) => ran.includes(checked.config)).map((checked) => (checked.kind === 'ts'
    ? `tsc --noEmit -p ${path.basename(checked.config)} (in ${path.relative(root, checked.cwd) || '.'})`
    : `dotnet build --no-restore -v q ${path.relative(root, checked.config)}`));
  ledgerRow({ reason: `the turn's build check failed: ${errors.length} error line(s) shown`, detail: { roots: outcomes } });
  markHeld(payload);
  return {
    code: 2, // guard-ask: Stop hold
    stderr: `This turn changed source files and the build check for them fails - ${commands.join('; ')}.\n` +
      `The first ${errors.length} error line(s):\n${errors.join('\n')}\n` +
      'Fix them, or say plainly why they stand, before ending the turn. The check runs once per turn;\n' +
      `${switchOff(root, layout)} switches it off.\n`,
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
