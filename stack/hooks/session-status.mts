// session-status.mts - the session status file (2026-10-29): what the stack does at a full context, published per main
// session for session-inspector at <project root>/.alfred/state/sessions/status/<session id>.json, schema 1 (the data
// root's own .gitignore keeps it out of git; through 3.12.1 it was <root>/.claude/session-inspector/status/). A public
// contract: a field is never renamed, dropped or retyped, only added. No stdin and no process of its own -
// history-session.js calls it at SessionStart and Stop, communication-reminder.js at UserPromptSubmit, each inside a try.
// Fail-open: nothing here throws, and a failed write leaves no half-written file.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
type Payload = Record<string, unknown>;
type Exec = (cmd: string, argv: string[], opts: ExecFileSyncOptionsWithStringEncoding) => string | Buffer;
type Gate = () => unknown;
type GitCall = [string, string[], ExecFileSyncOptionsWithStringEncoding];
type WriteResult = 'skipped' | 'unchanged' | 'written';
// The members of each engine this file reads, and all a test's fake engine (`deps`) has to give.
interface Layout
{
  dirKey: (p: string) => string;
  gitTopOf: (from: string) => string | null;
  worktreeMain: (top: string) => string | null;
  managedSettingsFile: () => string;
  modeFile: (root: string) => string;
  dataRoot: (env?: Env) => string;
  statsPath: (root: string, parts: string[], env?: Env) => string;
  statePath: (root: string, kind: string, name: string, env?: Env) => string;
  planOf: (file: string) => { shape: 'folder'; dir: string } | { shape: 'flat'; dir: null } | null;
  realpathOrSelf: (p: string) => string;
}
interface Prelude
{
  envOf?: (env: Env, suffix: string) => string | undefined;
  compactCause?: (p: Payload, env: Env) => unknown;
  autoRunFor?: (p: Payload, env: Env, flags: null) => unknown;
  unattended?: (p: Payload, env: Env) => unknown;
  scoringState?: (root: string, id: string, env: Env) => unknown;
  gitSafe?: (argv: string[], opts: ExecFileSyncOptionsWithStringEncoding) => GitCall;
  guardLevel?: (env: Env) => string;
}
interface Fresh
{
  use: (p: Payload) => void;
  sessionModelId: () => unknown;
  ctxThreshold: () => unknown;
  knownWindow: () => unknown;
  autoCompactWindow: () => unknown;
  COMPACT_INSTEAD: unknown;
  FRESH_OFF: unknown;
}
interface HistoryEntry { branch?: unknown; plan?: unknown }
interface OpenPlan { dir?: string; plan?: string; resume?: string }
interface History
{
  openPlan?: (root: string, branch: string, count: number) => unknown;
  historyCount: (value: string | undefined) => number;
  entryFor?: (root: string, id: string) => HistoryEntry | null;
}
interface PlanStatus { readStatus?: (dir: string) => { ok?: boolean; status?: { completedAt?: unknown } } | null }
interface Engines { fresh: Fresh; prelude: Prelude; history: History; layout: Layout; planStatus: PlanStatus }
type EngineName = keyof Engines;
// `deps` names what a test injects: any engine, the env, the clock, the uptime, the exec and the data root.
interface DepsInput
{
  resolved?: boolean | undefined;
  env?: Env | undefined;
  clock?: (() => number) | undefined;
  uptime?: (() => number) | undefined;
  exec?: Exec | undefined;
  dataRoot?: string | undefined;
  fresh?: Fresh | null | undefined;
  prelude?: Prelude | null | undefined;
  history?: History | null | undefined;
  layout?: Layout | null | undefined;
  planStatus?: PlanStatus | null | undefined;
}
interface Deps
{
  resolved: true;
  env: Env;
  clock: () => number;
  uptime: (() => number) | undefined;
  exec: Exec | undefined;
  dataRoot: string | undefined;
  readonly fresh: Fresh | null;
  readonly prelude: Prelude | null;
  readonly history: History | null;
  readonly layout: Layout | null;
  readonly planStatus: PlanStatus | null;
}
type ScorerField = { on: boolean; level: unknown; rounds: unknown };
interface StatusFile
{
  schema: 1;
  session: string;
  fullContext: string;
  updatedAt: string;
  model: string | null;
  window: number | null;
  resumeAt: number | null;
  autoRun: boolean;
  scorer: Record<string, unknown> | null;
  autoCompact: { on: boolean; at: number | null } | null;
  handoffPrompt: string | null;
  plan: string | null;
}
interface Fields { autoRun?: unknown; scorer?: unknown; handoffPrompt?: unknown; entry?: HistoryEntry | null | undefined; plan?: unknown }
interface WriteOptions { when?: string; deps?: DepsInput | null; gate?: Gate | undefined; on?: unknown }
interface RemoveOptions { except?: string; rootMinAgeMs?: number }
interface RemoveResult { files: number; folders: string[]; lines: number; bases?: number; late?: number }
interface ModesSource { autoRun?: unknown; scorer?: unknown; autoCompact?: unknown; guardLevel?: unknown }
interface StatusItem { i: number; base: string; top: string }
interface ExcludeGroup { top: string; drop: Set<string>; keep: Set<string>; bases: string[] }

// `plan` came last in 3.12 (PF1 D12): a file without it is still read, and upgraded in place at its next write.
export const FIELDS: readonly (keyof StatusFile)[] = Object.freeze(['schema', 'session', 'fullContext', 'updatedAt', 'model', 'window', 'resumeAt', 'autoRun', 'scorer', 'autoCompact',
  'handoffPrompt', 'plan']);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const PRUNE_MS = 7 * 86400000;
export const SLOW_MS = 200;
const PROMPT_MAX = 1000;
export const EXCLUDE_COMMENT = '# alfred-code: session-inspector status files';
// history-session's SessionStart timeout is 10s, and a timed-out hook's output - the history start block with it - is
// discarded: no exclude spawn starts past 8s of the process's life.
const EXCLUDE_DEADLINE_MS = 8000;
const DAY_MS = 86400000;
const PRUNE_NAME = /^[A-Za-z0-9_-]{1,128}\.json(?:\.\d+\.tmp)?$/;
const STATUS_PARTS = ['.claude', 'session-inspector', 'status'];
const STATUS_FOLDER_PARTS = Object.freeze(['state', 'sessions', 'status']);
// The reader gate (status-file-root design, Part 2): the mod that reads the file, under either name, in any marketplace.
const READER_PLUGIN_RE = /^(alfred-mods|session-inspector)@/;
const SETTINGS_FILE = 'settings.json';
const MANAGED_DROPIN_DIR = 'managed-settings.d';
// The managed sources besides the file tier (code.claude.com/docs/en/managed-settings, 'How Claude Code combines managed
// sources', read 2026-12-09): the server-managed cache in the account folder, kept for 24 hours after its fetch
// (server-managed-settings, 'Fetch and caching behavior'); the macOS MDM domain; the Windows registry's `Settings` value.
const REMOTE_SETTINGS_FILE = 'remote-settings.json';
const REMOTE_CACHE_MAX_MS = 24 * 3600 * 1000;
const MDM_DOMAIN = 'com.anthropic.claudecode';
const MDM_DIR = '/Library/Managed Preferences';
const POLICY_KEYS = { machine: 'HKLM\\SOFTWARE\\Policies\\ClaudeCode', user: 'HKCU\\SOFTWARE\\Policies\\ClaudeCode' } as const;
const POLICY_VALUE = 'Settings';
const REG_VALUE_RE = /^\s*Settings\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/mi;
const MANAGED_MERGE = 'merge';
// The control keys: they say how the sources combine, and a source holding only these is no policy source.
const MANAGED_CONTROL_KEYS: ReadonlySet<string> = new Set(['managedSourcesBehavior', 'wslInheritsWindowsSettings']);
const POLICY_TIMEOUT_MS = 5000;
// The sweep (Part 3): a status file at the root younger than this may belong to a live session - the first age no
// session leaves one (an unchanged file only has its time moved once past 24 hours) - and the root's exclude line.
export const SWEEP_ROOT_MIN_AGE_MS = 25 * 3600 * 1000;
const ROOT_FORM_LINE = '/.claude/session-inspector/status/';

// The engines, each loaded on first use: an unchanged prompt pays one small file read, never fresh-session's load.
const ENGINE_FILES: Record<EngineName, string> = { fresh: './fresh-session.mts', prelude: './hook-prelude.mts', history: './history-command.mts', layout: './layout.mts', planStatus: './plan-status-command.mts' };
const loaded: { [N in EngineName]?: Engines[N] | null } = {};
const engine = <N extends EngineName>(name: N): Engines[N] | null =>
{
  if (!(name in loaded)) { try { loaded[name] = require(ENGINE_FILES[name]) as Engines[N]; } catch { loaded[name] = null; } }
  return loaded[name] as Engines[N] | null;
};
// An engine a caller reaches with no guard: a missing one throws a TypeError, which the caller's own try already absorbs.
const layoutOf = (d: Deps): Layout => { if (!d.layout) throw new TypeError('the layout engine is not loaded'); return d.layout; };
const gitCall = (d: Deps, argv: string[], opts: ExecFileSyncOptionsWithStringEncoding): GitCall =>
{
  if (!d.prelude || !d.prelude.gitSafe) throw new TypeError('the hook prelude is not loaded');
  return d.prelude.gitSafe(argv, opts);
};
// `deps` names what a test injects; anything it leaves out is the real engine, the process env and Date.now.
function depsOf(deps?: DepsInput | null): Deps {
  if (deps && deps.resolved) return deps as Deps;
  const given: DepsInput = deps && typeof deps === 'object' ? deps : {};
  const out = { resolved: true as const, env: given.env || process.env, clock: given.clock || Date.now, uptime: given.uptime, exec: given.exec, dataRoot: given.dataRoot };
  for (const name of Object.keys(ENGINE_FILES) as EngineName[]) Object.defineProperty(out, name, { enumerable: true, get: () => (name in given ? given[name] : engine(name)) });
  return out as Deps;
}
const objectOf = (payload: unknown): Payload | null => (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Payload : null);
const posInt = (n: unknown): number | null => (Number.isInteger(n) && (n as number) > 0 ? n as number : null);
const posix = (p: unknown): string => String(p).split(path.sep).join('/');
const envOf = (d: Deps, suffix: string): string | undefined =>
{
  if (d.prelude && d.prelude.envOf) return d.prelude.envOf(d.env, suffix);
  const value = d.env[`ALFRED_CODE_${suffix}`];
  return value === '' ? undefined : value;
};

// The base is the project root (status-file-root design, Part 1): a subfolder cwd never makes a folder of its own. The
// root is the project dir, else the cwd.
export function baseOf(payload: unknown, env: Env = process.env): string | null {
  return rootOf(payload, env);
}
export function rootOf(payload: unknown, env: Env = process.env): string | null {
  const p = objectOf(payload) || {};
  return env.CLAUDE_PROJECT_DIR || (typeof p.cwd === 'string' && p.cwd) || null;
}
// A base belongs to the project: inside its root by real path (case-folded on Windows), or inside a linked worktree
// whose main checkout is the project's (A8) - so a `cd ~` never writes into the account's own .claude/.
function ownBase(base: string | null, root: string | null, deps?: DepsInput | null): boolean {
  try {
    const L = depsOf(deps).layout;
    if (!L || !base || !root) return false;
    const b = L.dirKey(base);
    const r = L.dirKey(root);
    if (b === r || b.startsWith(r.endsWith(path.sep) ? r : `${r}${path.sep}`)) return true;
    const top = L.gitTopOf(base);
    const rootTop = L.gitTopOf(root);
    if (!top || !rootTop) return false;
    const main = L.worktreeMain(top);
    return !!main && L.dirKey(main) === L.dirKey(rootTop);
  } catch { return false; }
}
// A session-inspector or status folder that is a symbolic link is refused: a cloned repo could point it anywhere, and
// the prune would delete there. The root's own `.claude` may be one - users link it on purpose - but one below the
// root is the clone's to point (A8).
function linkedStatus(base: string, root: string, deps?: DepsInput | null): boolean {
  let atRoot = false;
  try { const L = depsOf(deps).layout; atRoot = !!L && L.dirKey(base) === L.dirKey(root); } catch { atRoot = false; }
  for (const n of atRoot ? [2, 3] : [1, 2, 3]) {
    try { if (fs.lstatSync(path.join(base, ...STATUS_PARTS.slice(0, n))).isSymbolicLink()) return true; } catch { /* absent */ }
  }
  return false;
}
// A control character in a path would break the exclude line apart, and a file the exclude cannot cover is never written.
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const refusedBase = (base: string, root: string, deps?: DepsInput | null): boolean => CONTROL_RE.test(base) || !ownBase(base, root, deps) || linkedStatus(base, root, deps);
const legacyStatusDir = (base: string): string => path.join(base, ...STATUS_PARTS);

// The status folder: <data root>/state/sessions/status. `d.dataRoot` is the uninstall's override.
export function statusFolder(root: string, deps?: DepsInput | null): string {
  const d = depsOf(deps);
  return path.resolve(root, d.dataRoot || layoutOf(d).dataRoot(d.env), ...STATUS_FOLDER_PARTS);
}
const isAbsoluteData = (raw: string): boolean => path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw);
// A data-root segment that is a symbolic link or junction pointing outside its anchor is refused: a cloned repo could
// point it anywhere, and the prune would delete there. A relative data root is judged from `.alfred` down, anchored at
// the project root; an absolute one (a harness's, the user's) from `state` down, anchored at itself. A link that stays
// inside its anchor is followed, and one that cannot be resolved counts as outside.
export function linkedState(root: string, deps?: DepsInput | null): boolean {
  try {
    const d = depsOf(deps);
    const L = layoutOf(d);
    const raw = String(d.dataRoot || L.dataRoot(d.env));
    const absolute = isAbsoluteData(raw);
    const anchor = absolute ? path.resolve(raw) : root;
    const anchorKey = L.dirKey(anchor);
    const inside = (real: string): boolean => { const key = L.dirKey(real); return key === anchorKey || key.startsWith(anchorKey.endsWith(path.sep) ? anchorKey : `${anchorKey}${path.sep}`); };
    let at = anchor;
    const segments = absolute ? STATUS_FOLDER_PARTS : [...raw.split('/').filter(Boolean), ...STATUS_FOLDER_PARTS];
    for (const segment of segments) {
      at = path.join(at, segment);
      let linked = false;
      try { linked = fs.lstatSync(at).isSymbolicLink(); } catch { continue; }   // absent: nothing to follow
      if (!linked) continue;
      let real: string;
      try { real = fs.realpathSync(at); } catch { return true; }
      if (!inside(real)) return true;
    }
    return false;
  } catch { return true; }
}

const plainObject = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
// One settings file as an object, or null: a file that is missing, unreadable, not JSON or no plain object adds nothing.
function settingsOf(file: string): Record<string, unknown> | null {
  try { return plainObject(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; }
}
const enabledPluginsIn = (settings: Record<string, unknown> | null): Record<string, unknown> | null => plainObject(settings && settings.enabledPlugins);
// The settings files below the managed tier, lowest first: the user's, the project's and the local file Claude Code reads
// for the root.
function settingsLayers(root: string, env: Env, d: Deps): string[] {
  const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return [path.join(account, SETTINGS_FILE), path.join(root, '.claude', SETTINGS_FILE), layoutOf(d).modeFile(root)];
}
// The file tier: the managed file, then its drop-ins in name order, merged - a later file's `enabledPlugins` keys win.
// Null when no file holds a key.
function managedFileTier(managed: string): Record<string, unknown> | null {
  const dropDir = path.join(path.dirname(managed), MANAGED_DROPIN_DIR);
  let drops: string[] = [];
  try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dropDir, n)); } catch { /* none */ }
  const merged: Record<string, unknown> = {};
  const plugins: Record<string, unknown> = {};
  for (const file of [managed, ...drops]) {
    const one = settingsOf(file);
    if (!one) continue;
    Object.assign(merged, one);
    Object.assign(plugins, enabledPluginsIn(one));
  }
  if (!Object.keys(merged).length) return null;
  return { ...merged, enabledPlugins: plugins };
}
// The server-managed cache, while it is under 24 hours old; null otherwise.
function remoteTier(env: Env, d: Deps): Record<string, unknown> | null {
  const file = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), REMOTE_SETTINGS_FILE);
  let mtimeMs: number;
  try { mtimeMs = fs.statSync(file).mtimeMs; } catch { return null; }   // the clock is read only for a cache on disk
  if (d.clock() - mtimeMs > REMOTE_CACHE_MAX_MS) return null;
  return settingsOf(file);
}
const run = (d: Deps, cmd: string, argv: string[]): string => String((d.exec || execFileSync)(cmd, argv, { encoding: 'utf8', timeout: POLICY_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }));
// A `reg query <key> /v Settings` listing's JSON, or null.
export function registrySettings(listing: string): Record<string, unknown> | null {
  const m = REG_VALUE_RE.exec(listing);
  if (!m) return null;
  try { return plainObject(JSON.parse(m[1] as string)); } catch { return null; }
}
function registryTier(d: Deps, key: string): Record<string, unknown> | null {
  try { return registrySettings(run(d, 'reg', ['query', key, '/v', POLICY_VALUE])); } catch { return null; }
}
// The macOS MDM domain: the machine's profile, then the user's, read through plutil.
function mdmTier(d: Deps): Record<string, unknown> | null {
  let user = '';
  try { user = os.userInfo().username; } catch { /* a uid with no passwd entry: the machine profile alone */ }
  const files = [path.join(MDM_DIR, `${MDM_DOMAIN}.plist`), ...(user ? [path.join(MDM_DIR, user, `${MDM_DOMAIN}.plist`)] : [])];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try { const read = plainObject(JSON.parse(run(d, 'plutil', ['-convert', 'json', '-o', '-', file]))); if (read) return read; } catch { /* the next one */ }
  }
  return null;
}
// What the managed tier sets in `enabledPlugins` (code.claude.com/docs/en/managed-settings, 'How Claude Code combines
// managed sources'), from its sources highest first and the user-writable HKCU source apart. The merge key is read from
// the highest source that holds it or a policy key; first-wins takes the highest source holding a policy key (a key
// other than the control keys), HKCU last; merge applies every policy source, a higher one winning per key, and never
// HKCU.
export function managedPlugins(sources: ReadonlyArray<Record<string, unknown> | null>, user: Record<string, unknown> | null = null): Record<string, unknown> {
  const policyIn = (one: Record<string, unknown> | null): one is Record<string, unknown> => !!one && Object.keys(one).some((key) => !MANAGED_CONTROL_KEYS.has(key));
  const deciding = sources.find((one) => !!one && ('managedSourcesBehavior' in one || policyIn(one)));
  const policy = sources.filter(policyIn);
  if (deciding?.managedSourcesBehavior !== MANAGED_MERGE) {
    const first = policy[0] ?? (policyIn(user) ? user : null);
    return first ? { ...enabledPluginsIn(first) } : {};
  }
  const merged: Record<string, unknown> = {};
  for (const one of [...policy].reverse()) Object.assign(merged, enabledPluginsIn(one));
  return merged;
}
// `managedFile` replaces the whole managed tier with that file and its drop-ins (a test's seam). `policy` also reads the
// MDM domain and the registry, which start a process: the installer asks for it, while a hook's gate keeps to files.
export type ManagedOptions = { managedFile?: string | undefined; policy?: boolean | undefined };
function managedSources(env: Env, d: Deps, opts: ManagedOptions): { sources: Array<Record<string, unknown> | null>; user: Record<string, unknown> | null } {
  if (opts.managedFile) return { sources: [managedFileTier(opts.managedFile)], user: null };
  const policy = opts.policy === true;
  return {
    sources: [
      remoteTier(env, d),
      policy && process.platform === 'darwin' ? mdmTier(d) : null,
      policy && process.platform === 'win32' ? registryTier(d, POLICY_KEYS.machine) : null,
      managedFileTier(layoutOf(d).managedSettingsFile()),
    ],
    user: policy && process.platform === 'win32' ? registryTier(d, POLICY_KEYS.user) : null,
  };
}
// The `enabledPlugins` keys set to true: the user's, project and local files merged (a later one wins per key), then the
// managed tier on top - the one reader of the plugins a session loads: the status-file gate below and the installer's
// recommendations read it. Any failure reads as none.
export function enabledPluginKeys(root: string | null, env: Env | null | undefined, deps?: DepsInput | null, opts: ManagedOptions = {}): string[] {
  try {
    const d = depsOf(deps);
    const source = env && typeof env === 'object' ? env : d.env;
    if (!root || !d.layout) return [];
    const merged: Record<string, unknown> = {};
    for (const file of settingsLayers(root, source, d)) Object.assign(merged, enabledPluginsIn(settingsOf(file)));
    const tier = managedSources(source, d, opts);
    Object.assign(merged, managedPlugins(tier.sources, tier.user));
    return Object.keys(merged).filter((key) => merged[key] === true);
  } catch { return []; }
}
// Whether the mod that reads the status file is on: the merged `enabledPlugins` alone, nothing overrides it. Any failure
// reads as off - a write that cannot be justified is not made.
export function readerOn(root: string | null, env: Env | null | undefined, deps?: DepsInput | null): boolean {
  return enabledPluginKeys(root, env, deps).some((key) => READER_PLUGIN_RE.test(key));
}
const msSince = (from: bigint): number => Math.round(Number(process.hrtime.bigint() - from) / 1e4) / 100;

// The file a write goes to, and whether a linked data-root segment refused it. `readerIsOn`, when a boolean, is the
// caller's one read of the reader gate.
function statusTarget(payload: unknown, deps?: DepsInput | null, readerIsOn?: unknown): { file: string | null; refused: boolean } {
  const none = { file: null, refused: false };
  try {
    const d = depsOf(deps);
    const p = objectOf(payload);
    if (!p || p.agent_id) return none;
    const id = String(p.session_id || '');
    if (!ID_RE.test(id)) return none;
    const root = rootOf(p, d.env);
    if (!root || !path.isAbsolute(root) || !d.layout) return none;
    if (!(typeof readerIsOn === 'boolean' ? readerIsOn : readerOn(root, d.env, d))) return none;
    if (!fs.statSync(root).isDirectory()) return none;   // a vanished root: never rebuilt by mkdirSync
    if (CONTROL_RE.test(root)) return none;
    if (linkedState(root, d)) return { file: null, refused: true };
    return { file: path.join(statusFolder(root, d), `${id}.json`), refused: false };
  } catch { return none; }
}
export const statusFile = (payload: unknown, deps?: DepsInput | null, readerIsOn?: unknown): string | null => statusTarget(payload, deps, readerIsOn).file;

const compactOn = (p: Payload, d: Deps): boolean | null => (d.prelude && d.prelude.compactCause ? Boolean(d.prelude.compactCause(p, d.env)) : null);
// The prompt writes an auto-compact-only change at once; a window's own change waits for the Stop.
const compactSame = (s: StatusFile, p: Payload, d: Deps): boolean => { try { return !s.autoCompact || s.autoCompact.on === compactOn(p, d); } catch { return true; } };
function scoringField(state: unknown): ScorerField | null {
  const given = state as { usable?: unknown; on?: unknown; level?: unknown; rounds?: unknown } | null | undefined;
  return given && typeof given === 'object' && given.usable ? { on: Boolean(given.on), level: given.level, rounds: given.rounds } : null;
}

// The prompt that resumes this session's work: its newest open plan on the branch, with the plan's Resume: text (spec 3).
export function handoffPrompt(root: string | null, branch: string, deps?: DepsInput | null): string | null {
  try {
    const d = depsOf(deps);
    const H = d.history;
    if (!H || !H.openPlan || !root) return null;
    const count = H.historyCount(envOf(d, 'HISTORY'));
    if (!count || !branch || branch === 'HEAD') return null;
    const open = H.openPlan(root, branch, count) as OpenPlan | null;
    if (!open) return null;
    // PF1 (R26): a folder plan is resumed through the writer script, which prints its state and its open cards
    if (open.dir) return `Run node .claude/hooks/plan-status.js resume --plan ${open.dir}, check that branch ${branch} is checked out, and continue from its Resume: line (${open.resume}).`.slice(0, PROMPT_MAX);
    // PF1 flat plan - until 4.0.0
    return `Read ${open.plan}, check that branch ${branch} is checked out, and continue from its Resume: line (${open.resume}).`.slice(0, PROMPT_MAX);
  } catch { return null; }
}

// The plan the session works on (PF1 D12): its folder relative to the root, forward slashes, one trailing slash - or
// null for anything that is no plan folder by shape, no directory, outside the root or a plan whose status.json says it
// is completed. An absent or unreadable status.json, or an engine that did not load, keeps the folder (PF1 F7).
export function planField(root: unknown, candidate: unknown, deps?: DepsInput | null): string | null {
  try {
    if (typeof candidate !== 'string' || !candidate || typeof root !== 'string' || !root) return null;
    const d = depsOf(deps);
    const L = d.layout;
    if (!L || typeof L.planOf !== 'function' || typeof L.realpathOrSelf !== 'function') return null;
    const abs = path.resolve(root, candidate.replace(/\\/g, '/'));
    const plan = L.planOf(abs);
    if (!plan || plan.shape !== 'folder' || path.resolve(plan.dir) !== abs) return null;
    if (!fs.statSync(abs).isDirectory()) return null;
    const rel = path.relative(L.realpathOrSelf(root), L.realpathOrSelf(abs));
    if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith(`..${path.sep}`)) return null;
    const P = d.planStatus;
    if (P && typeof P.readStatus === 'function') {
      const read = P.readStatus(abs);
      if (read && read.ok && read.status && read.status.completedAt) return null;
    }
    return `${posix(rel)}/`;
  } catch { return null; }
}

// The schema 1 object. `fields` may carry autoRun, scorer and handoffPrompt as they go in the file, and the history
// `entry` (undefined: read it); anything it leaves out is computed as at SessionStart.
export function buildStatus(payload: unknown, fields?: Fields | null, deps?: DepsInput | null): StatusFile {
  const d = depsOf(deps);
  const p = objectOf(payload) || {};
  const f = fields && typeof fields === 'object' ? fields : {};
  const id = String(p.session_id || '');
  const root = rootOf(p, d.env);
  const out: StatusFile = { schema: 1, session: id, fullContext: 'off', updatedAt: new Date().toISOString(), model: null, window: null, resumeAt: null,
    autoRun: false, scorer: null, autoCompact: null, handoffPrompt: null, plan: null };
  try {
    if ('autoRun' in f) out.autoRun = Boolean(f.autoRun);
    else if (d.prelude && d.prelude.autoRunFor) out.autoRun = Boolean(d.prelude.autoRunFor(p, d.env, null));   // R118
  } catch { out.autoRun = false; }
  // Auto-run offers no fresh session - the session compacts (guard-fresh-session-start's context line) - whatever the
  // trigger; nor does a session nobody attends (hook-prelude.mts unattended) or one that compacts instead (compactCause).
  let noOffer = out.autoRun;
  try { noOffer = noOffer || Boolean(d.prelude && ((d.prelude.unattended && d.prelude.unattended(p, d.env)) || (d.prelude.compactCause && d.prelude.compactCause(p, d.env)))); } catch { /* attended */ }
  if (noOffer) out.fullContext = 'compact';
  try {
    const F = d.fresh;
    if (F) {
      F.use(p);
      const model = F.sessionModelId();
      const at = F.ctxThreshold();
      out.model = typeof model === 'string' && model ? model : null;
      out.window = posInt(F.knownWindow());
      out.resumeAt = posInt(at);
      out.fullContext = noOffer || F.COMPACT_INSTEAD ? 'compact' : F.FRESH_OFF || at == null ? 'off' : 'fresh-session';
    }
  } catch { /* the engine's fields stay null */ }
  try {
    if ('scorer' in f) out.scorer = (f.scorer || null) as StatusFile['scorer'];
    else if (d.prelude && d.prelude.scoringState && root) out.scorer = scoringField(d.prelude.scoringState(root, id, d.env));
  } catch { out.scorer = null; }
  try { const on = compactOn(p, d); if (d.fresh && on !== null) out.autoCompact = { on, at: on ? posInt(d.fresh.autoCompactWindow()) : null }; }
  catch { out.autoCompact = null; }   // null: the engine cannot be loaded
  try {
    if ('handoffPrompt' in f) out.handoffPrompt = typeof f.handoffPrompt === 'string' && f.handoffPrompt ? f.handoffPrompt.slice(0, PROMPT_MAX) : null;
    else {
      const entry = f.entry !== undefined ? f.entry : d.history && d.history.entryFor && root ? d.history.entryFor(root, id) : null;
      out.handoffPrompt = handoffPrompt(root, entry && typeof entry.branch === 'string' ? entry.branch : '', d);
    }
  } catch { out.handoffPrompt = null; }
  if ('plan' in f) out.plan = planField(root, f.plan, d);
  return out;
}

// One probe row in the hook-blocks ledger communication-reminder's ledgerRow writes; its own failure is swallowed.
function probeRow(payload: unknown, row: Record<string, unknown>, d: Deps): void {
  try {
    const p = objectOf(payload) || {};
    const root = rootOf(p, d.env);
    if (!root || !d.layout) return;
    const dir = d.layout.statsPath(root, ['hook-blocks'], d.env);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${String(p.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), `${JSON.stringify({
      ts: new Date().toISOString(), hook: 'session-status.mts', event: p.hook_event_name || '', tool: '', mode: 'probe', ...row,
    })}\n`);
  } catch { /* never throws */ }
}

// The legacy folder list: the bases an older release wrote a status file under, absolute with `/`; nothing appends to it now, and the sweep (removeStatus) is its only editor.
// `dataRoot` is the uninstall's alone: the folder an older install's data still sits in. A hook never hands one.
const listFile = (root: string, d: Deps): string | null => (d.dataRoot ? path.join(root, ...String(d.dataRoot).split('/'), 'state', 'sessions', 'status-folders.json')
  : d.layout ? d.layout.statePath(root, 'sessions', 'status-folders.json', d.env) : null);
// The list's text, or null: only a regular file (no link, FIFO or device) under 64 KB is read - 32 entries are a few
// KB, and a link to a FIFO or /dev/zero stalled the session start (R134).
const LIST_MAX = 64 * 1024;
function readListText(file: string | null): string | null {
  if (file === null) return null;
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size <= LIST_MAX ? fs.readFileSync(file, 'utf8') : null;
  } catch { return null; }
}
function readList(root: string, d: Deps): string[] {
  try {
    const list: unknown = JSON.parse(String(readListText(listFile(root, d))));
    return Array.isArray(list) ? list.filter((b): b is string => typeof b === 'string') : [];
  } catch { return []; }
}
function writeList(root: string, list: string[], d: Deps): void {
  const file = listFile(root, d);
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (err) { try { fs.unlinkSync(tmp); } catch { /* none */ } throw err; }
}
const readStatusFile = (file: string, id: string): StatusFile | null => {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8')) as StatusFile | null;
    return s && typeof s === 'object' && !Array.isArray(s) && s.schema === 1 && s.session === id && FIELDS.every((k) => k === 'plan' || k in s) ? s : null;
  } catch { return null; }
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
// A carried value as the file should hold it: autoRun true only as the boolean, a scorer only as null or an object - a
// hand-edited "false" read as true (R136).
const autoRunOf = (s: { autoRun?: unknown }): boolean => s.autoRun === true;
const scoringOf = (s: { scorer?: unknown }): Record<string, unknown> | null => (s.scorer && typeof s.scorer === 'object' && !Array.isArray(s.scorer) ? s.scorer as Record<string, unknown> : null);
const sameButTime = (a: StatusFile, b: StatusFile): boolean => FIELDS.every((k) => k === 'updatedAt' || same(a[k], b[k]));

// 'always' writes; 'modes' (UserPromptSubmit) compares autoRun and the scorer first and builds only on a difference;
// 'changed' (Stop) writes when any field but updatedAt differs, carrying the prompt's autoRun and scorer from the file;
// 'plan' (a plan call at PreToolUse, PF1 R28) compares the checked folder with the file's first and carries the rest.
// `gate` (the prompt's stand-down) runs only once a write is due - after the compare, never on an unchanged prompt (R137).
export function writeStatus(payload: unknown, fields?: Fields | null, { when = 'always', deps, gate, on }: WriteOptions = {}): WriteResult {
  const d = depsOf(deps);
  let file: string | null = null;
  let tmp: string | null = null;
  let t0 = 0;
  let gateMs = 0;
  try {
    const gateFrom = process.hrtime.bigint();
    const target = statusTarget(payload, d, on);
    file = target.file;
    gateMs = msSince(gateFrom);
    if (!file) {
      if (target.refused) probeRow(payload, { kind: 'status-write', result: 'refused', ms: 0, gateMs }, d);
      return 'skipped';
    }
    const p = objectOf(payload) ?? {};
    const id = String(p.session_id);
    t0 = d.clock();
    const current = readStatusFile(file, id);
    const f: Fields = { ...(fields && typeof fields === 'object' ? fields : {}) };
    // PF1 D12: every write carries the plan the file holds, checked again; a file from before the key is written once
    // whatever else changed, so it gains the key (R2)
    const upgrade = !!current && !('plan' in current);
    if (current && !('plan' in f)) f.plan = current.plan;
    const root = rootOf(p, d.env);
    if (when === 'changed' && !f.plan) {
      // PF1 (R30): at Stop, a file with no plan takes the history record's folder plan - the session's newest plan write
      // or plan call - when the fresh-session hook set none (it is off, or the plan was named before 3.12)
      const entry = f.entry !== undefined ? f.entry : d.history && d.history.entryFor && root ? d.history.entryFor(root, id) : null;
      f.entry = entry;   // buildStatus takes it as read: the record is read once per write
      const named = entry && typeof entry.plan === 'string' ? entry.plan.replace(/\\/g, '/') : '';
      if (named && root && !named.startsWith('~/') && !path.posix.isAbsolute(named) && !/^[A-Za-z]:\//.test(named) && d.layout && d.layout.planOf) {
        const plan = d.layout.planOf(path.resolve(root, named));
        if (plan && plan.shape === 'folder') f.plan = plan.dir;
      }
    }
    if (when === 'plan') {
      // PF1 (R28): the plan call's folder, checked, against the file's - equal is unchanged, with no build and no write
      const want = planField(root, f.plan, d);
      if (!upgrade && current && same(current.plan, want)) return 'unchanged';
      // a --plan naming no folder on disk (a typo) names no plan: the session keeps the one it has (final review, finding 3)
      if (want === null && current && root && !fs.existsSync(path.resolve(root, String(f.plan).replace(/\\/g, '/')))) return 'unchanged';
      if (gate && !gate()) return 'skipped';
      f.plan = want;
      if (current) { f.autoRun = autoRunOf(current); f.scorer = scoringOf(current); f.handoffPrompt = current.handoffPrompt; }
    } else if (when === 'modes') {
      // ...unless the file says auto-run without compact - an older core's file, corrected now, not at the next Stop (R116)
      if (!upgrade && current && compactSame(current, p, d) && same(current.autoRun, f.autoRun) && same(current.scorer, f.scorer)
        && (current.autoRun !== true || current.fullContext === 'compact')) return 'unchanged';
      if (gate && !gate()) return 'skipped';
      if (current) f.handoffPrompt = current.handoffPrompt;
    } else if (when === 'changed' && current) {
      f.autoRun = autoRunOf(current);
      f.scorer = scoringOf(current);
    }
    let next = buildStatus(p, f, d);
    if (when === 'changed' && current) {
      if (!upgrade && sameButTime(next, current)) {
        // a live session's file never reaches the prune age
        try { if (Date.now() - fs.statSync(file).mtimeMs > DAY_MS) { const now = new Date(); fs.utimesSync(file, now, now); } } catch { /* the next Stop */ }
        return 'unchanged';
      }
      const again = readStatusFile(file, id);   // a prompt landing since the first read keeps its values
      // a changed autoRun changes fullContext too: rebuilt, the handoff prompt carried so history is not read twice
      if (again && autoRunOf(again) !== next.autoRun) next = buildStatus(p, { ...f, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: next.handoffPrompt }, d);
      else if (again) next.scorer = scoringOf(again);
      // PF1: a plan call landing since the first read keeps its plan
      if (again && !same(again.plan, current.plan)) next.plan = planField(root, again.plan, d);
    } else if (when === 'modes') {
      // A Stop writing the handoff prompt since the first read keeps it: the rename would undo it (R135).
      const again = readStatusFile(file, id);
      if (again && !same(again.handoffPrompt, current ? current.handoffPrompt : null)) next.handoffPrompt = again.handoffPrompt;
      // PF1: a plan call landing since the first read keeps its plan
      if (again && !same(again.plan, current ? current.plan : null)) next.plan = planField(root, again.plan, d);
    } else if (when === 'plan' && current) {
      // a prompt's or a Stop's values that landed since the first read are kept; a changed autoRun rebuilds fullContext
      const again = readStatusFile(file, id);
      if (again && autoRunOf(again) !== next.autoRun) next = buildStatus(p, { ...f, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: again.handoffPrompt }, d);
      else if (again) { next.scorer = scoringOf(again); next.handoffPrompt = again.handoffPrompt; }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    tmp = `${file}.${process.pid}.tmp`;
    try { fs.unlinkSync(tmp); } catch { /* none there */ }
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, file);
    tmp = null;
    const ms = Math.max(0, d.clock() - t0);
    probeRow(p, { kind: 'status-write', result: ms > SLOW_MS ? 'slow' : 'ok', ms, gateMs }, d);
    return 'written';
  } catch {
    if (tmp) { try { fs.unlinkSync(tmp); } catch { /* none */ } }
    if (file) probeRow(payload, { kind: 'status-write', result: 'failed', ms: Math.max(0, (() => { try { return d.clock() - t0; } catch { return 0; } })()), gateMs }, d);
    return 'skipped';
  }
}

// At SessionStart: every status file over 7 days old in the status folder goes, this session's own kept; a linked
// folder is skipped. The legacy folders and the list are the sweep's alone (removeStatus).
export function pruneStatus(root: unknown, sessionId: string, now: number, deps?: DepsInput | null): number {
  const d = depsOf(deps);
  let count = 0;
  try {
    if (typeof root !== 'string' || !path.isAbsolute(root) || !d.layout || linkedState(root, d)) return 0;
    const own = `${sessionId}.json`;
    const folder = statusFolder(root, d);
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { return 0; }
    for (const name of names) {
      if (!PRUNE_NAME.test(name) || name === own) continue;
      const file = path.join(folder, name);
      try {
        const st = fs.lstatSync(file);
        if (st.isFile() && now - st.mtimeMs > PRUNE_MS) { fs.unlinkSync(file); count++; }
      } catch { /* gone, or not ours to remove */ }
    }
  } catch { /* what was pruned */ }
  return count;
}

// Out of git: `/<base from its top>/.claude/session-inspector/status/` in the common dir's info/exclude, one gitSafe
// spawn per common dir - a main checkout and its linked worktrees share one.
function excludeLine(top: string, base: string): string | null {
  const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
  const rel = posix(path.relative(real(top), real(base)));
  if (CONTROL_RE.test(rel)) return null;
  const escaped = rel.replace(/[\\*?[]/g, (c) => `\\${c}`);
  return escaped ? `/${escaped}/.claude/session-inspector/status/` : '/.claude/session-inspector/status/';
}
function excludeOne(common: string, top: string, base: string): string {
  try {
    const line = excludeLine(top, base);
    if (!line) return 'skipped';
    const file = path.join(common, 'info', 'exclude');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    if (text.split(/\r?\n/).some((l) => l.trim() === line)) return 'present';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    fs.appendFileSync(file, `${text && !text.endsWith('\n') ? eol : ''}${EXCLUDE_COMMENT}${eol}${line}${eol}`);
    return 'added';
  } catch { return 'failed'; }
}
export function ensureExcluded(bases: unknown, deps?: DepsInput | null): string[] {
  const d = depsOf(deps);
  const list: string[] = Array.isArray(bases) ? bases : [];
  const out = list.map(() => 'skipped');
  try {
    const L = d.layout;
    if (!L) return out;
    const uptime = d.uptime || (() => process.uptime() * 1000);
    const exec = d.exec || execFileSync;
    const groups = new Map<string, [StatusItem, ...StatusItem[]]>();
    list.forEach((base, i) => {
      const top = L.gitTopOf(base);
      if (!top) return;
      const key = L.dirKey(L.worktreeMain(top) || top);
      const item = { i, base, top };
      const group = groups.get(key);
      if (group) group.push(item); else groups.set(key, [item]);
    });
    let late = false;
    for (const items of groups.values()) {
      if (late || uptime() > EXCLUDE_DEADLINE_MS) { late = true; for (const it of items) out[it.i] = 'late'; continue; }
      let common: string | null = null;
      try {
        const [cmd, argv, opts] = gitCall(d, ['-C', items[0].top, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        const answer = String(exec(cmd, argv, opts)).trim();
        common = answer ? path.resolve(items[0].top, answer) : null;
      } catch { common = null; }
      for (const it of items) out[it.i] = common ? excludeOne(common, it.top, it.base) : 'failed';
    }
  } catch { /* what was decided */ }
  return out;
}

// UNINSTALL (audit 2026-11-03 SYS-03): what this module wrote for the project goes - under the root and each listed base,
// every file a status write names (`<id>.json`, a crashed write's `.tmp`), then the `status/`, `session-inspector/` and
// `.claude/` folders each only once empty; each exclude pair it added for those bases (the comment with the anchored line
// right under it); and the list of bases. Never a file session-inspector keeps there (HANDOFF.md, plans/, scores/), a
// file no status write names, a refused base (outside the project, a linked folder), a line of the user's own, nor
// another project's pair still in use in a shared git dir. A stack pair whose status folder exists in NONE of the
// repository's work trees goes too (E-batch SYS-03: a base the list had dropped kept its pair): it excludes nothing, and
// no write adds one back (the status file lives in the data root). Only a non-root pair is swept - the root-form pair goes through the list alone -
// and with no worktree listing (git failed or timed out) nothing is swept, today's reading.
// THE SWEEP (status-file-root design, Part 3): with `options` - `except` (a base left whole) or `rootMinAgeMs` (a file
// at the root, or in a listed linked worktree's own top, younger than that stays: a new-version session owns it) - the
// same care runs at SessionStart over the folders earlier versions left. A base still holding a status file, or one whose
// exclude group the deadline did not reach, keeps its list entry and its pair; the list is rewritten to those and removed
// only when none is left. An uninstall past the deadline keeps the list the same way. Returns { files, folders, lines } (and `bases` kept, when sweeping, and `late`, the bases not reached, when any); fail-open like the rest.
function holdsStatusFile(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((name) => { try { return PRUNE_NAME.test(name) && fs.lstatSync(path.join(dir, name)).isFile(); } catch { return false; } });
  } catch { return false; }
}
const isFolder = (dir: string): boolean => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
// A list that is a link, a FIFO or any non-file is never replaced or removed by a sweep; an absent one may be written.
const listReplaceable = (file: string): boolean => { try { return fs.lstatSync(file).isFile(); } catch { return true; } };
// Whether a work tree's own exclude file may hold the stack's pair: a file that is there without the marker comment, or a
// `.git` folder with none, holds nothing to take. A `.git` that is a file (a linked work tree) is read by git, so it may.
function excludeMayHoldPair(top: string): boolean {
  try {
    if (!fs.statSync(path.join(top, '.git')).isDirectory()) return true;
    try { return fs.readFileSync(path.join(top, '.git', 'info', 'exclude'), 'utf8').includes(EXCLUDE_COMMENT); } catch (e) { return !(e && (e as NodeJS.ErrnoException).code === 'ENOENT'); }
  } catch { return true; }
}
// The uninstall's take of the data-root status files: each distinct folder of the kept data root (`d.dataRoot`) and of the
// one the hook writes to, its status files and then the folder itself once empty. A folder behind a link that leaves the
// project is left alone. The exclude lines are the legacy sweep's; no line covers these files.
function removeStateStatus(root: string, d: Deps, out: RemoveResult): void {
  const seen = new Set<string>();
  for (const where of [d, { ...d, dataRoot: undefined }]) {
    let folder: string;
    try {
      folder = statusFolder(root, where);
      const key = layoutOf(d).dirKey(folder);
      if (seen.has(key)) continue;
      seen.add(key);
      if (linkedState(root, where)) continue;
    } catch { continue; }
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const name of names) {
      if (!PRUNE_NAME.test(name)) continue;
      try {
        const file = path.join(folder, name);
        if (!fs.lstatSync(file).isFile()) continue;
        fs.unlinkSync(file);
        out.files++;
      } catch { /* gone */ }
    }
    try { fs.rmdirSync(folder); out.folders.push(folder); } catch { /* not empty, or gone */ }
  }
}
export function removeStatus(root: unknown, deps?: DepsInput | null, options?: RemoveOptions | null): RemoveResult {
  const d = depsOf(deps);
  const opt: RemoveOptions = options && typeof options === 'object' ? options : {};
  const sweeping = opt.except !== undefined || opt.rootMinAgeMs !== undefined;
  const out: RemoveResult = { files: 0, folders: [], lines: 0 };
  if (sweeping) out.bases = 0;
  try {
    if (typeof root !== 'string' || !root || !path.isAbsolute(root) || !d.layout) return out;
    const L = d.layout;
    const rootKey = L.dirKey(root);
    const exceptKey = typeof opt.except === 'string' && opt.except ? L.dirKey(opt.except) : null;
    const minAge = opt.rootMinAgeMs !== undefined && opt.rootMinAgeMs > 0 ? opt.rootMinAgeMs : 0;
    const now = d.clock();
    const rootTop = minAge ? L.gitTopOf(root) : '';
    // the age a file in this base must reach before the sweep takes it: the root's and a linked worktree's own top (a
    // new-version session started there owns it); any other subfolder is an older version's litter, swept at any age
    const minAgeOf = (b: string): number => {
      if (!sweeping || !minAge) return 0;
      const key = L.dirKey(b);
      if (key === rootKey) return minAge;
      const top = L.gitTopOf(b);
      return top && L.dirKey(top) === key && !(rootTop && L.dirKey(rootTop) === key) ? minAge : 0;
    };
    const bases: string[] = [];
    const seen = new Set<string>();
    const listed = readList(root, d);
    for (const b of [root, ...listed]) {
      if (typeof b !== 'string' || !path.isAbsolute(b)) continue;
      const key = L.dirKey(b);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!refusedBase(b, root, d)) bases.push(b);
    }
    // what stays whole after the sweep: the except base while its folder exists, any base still holding a status file
    const holding = new Set<string>();
    for (const b of bases) {
      const dir = legacyStatusDir(b);
      const key = L.dirKey(b);
      if (exceptKey && key === exceptKey) { if (isFolder(dir)) holding.add(key); continue; }
      const youngerThan = minAgeOf(b);
      let names: string[] | null = null;
      try { names = fs.readdirSync(dir); } catch { names = null; }
      for (const name of names || []) {
        if (!PRUNE_NAME.test(name)) continue;
        const file = path.join(dir, name);
        try {
          const st = fs.lstatSync(file);
          if (!st.isFile() || (youngerThan && now - st.mtimeMs < youngerThan)) continue;
          fs.unlinkSync(file);
          out.files++;
        } catch { /* gone */ }
      }
      if (sweeping && holdsStatusFile(dir)) holding.add(key);
      // the folders this module made, innermost first, each only once empty; the root's .claude is the uninstall's
      const tops = key === rootKey ? [dir, path.dirname(dir)] : [dir, path.dirname(dir), path.join(b, '.claude')];
      for (const at of tops) {
        try { if (fs.readdirSync(at).length) break; fs.rmdirSync(at); out.folders.push(at); } catch { break; }
      }
    }
    const uptime = d.uptime || (() => process.uptime() * 1000);
    const exec = d.exec || execFileSync;
    const groups = new Map<string, ExcludeGroup>();
    for (const base of bases) {
      const top = L.gitTopOf(base);
      if (!top) continue;
      const line = excludeLine(top, base);
      if (!line) continue;
      const key = L.dirKey(L.worktreeMain(top) || top);
      let group = groups.get(key);
      if (!group) { group = { top, drop: new Set(), keep: new Set(), bases: [] }; groups.set(key, group); }
      group.bases.push(L.dirKey(base));
      (holding.has(L.dirKey(base)) ? group.keep : group.drop).add(line);
    }
    const late = new Set<string>();
    let past = false;
    for (const { top, drop, keep, bases: members } of groups.values()) {
      if (!drop.size) continue;
      if (past || uptime() > EXCLUDE_DEADLINE_MS) {
        past = true;
        // a group whose exclude file cannot hold a pair has nothing to be late for
        if (excludeMayHoldPair(top)) for (const key of members) late.add(key);
        continue;
      }
      let common: string | null = null;
      try {
        const [cmd, argv, opts] = gitCall(d, ['-C', top, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        const answer = String(exec(cmd, argv, opts)).trim();
        common = answer ? path.resolve(top, answer) : null;
      } catch { common = null; }
      if (!common) continue;
      const file = path.join(common, 'info', 'exclude');
      let text: string;
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      // every work tree of the repository, listed once; null when git could not answer
      let trees: string[] | null = null;
      try {
        if (uptime() > EXCLUDE_DEADLINE_MS) { if (!sweeping) for (const key of members) late.add(key); throw new Error('past the deadline'); }
        const [cmd, argv, opts] = gitCall(d, ['-C', top, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
        trees = String(exec(cmd, argv, opts)).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim()).filter(Boolean);
      } catch { trees = null; }
      // the root form is one line of the common exclude, shared by the main checkout and every linked worktree: a sweep keeps
      // it while any work tree git lists still holds a legacy status file (an older release's session there writes it), and
      // when the list could not be read
      const rootFormNeeded = sweeping && (!trees || trees.some((tree) => holdsStatusFile(legacyStatusDir(tree))));
      // a line a base still holding a file needs, an except base's root form and a root form a work tree still needs are never dropped
      const droppable = (line: string): boolean => !keep.has(line) && !(line === ROOT_FORM_LINE && (exceptKey || rootFormNeeded));
      const unused = (line: string): boolean => {
        const m = /^\/(.+)\/\.claude\/session-inspector\/status\/$/.exec(line);
        if (!m || !trees || !trees.length) return false;
        const rel = (m[1] ?? '').replace(/\\(.)/g, '$1');
        return !trees.some((t) => { try { return fs.statSync(path.join(t, rel, '.claude', 'session-inspector', 'status')).isDirectory(); } catch { return false; } });
      };
      // each row with its own line ending, so every other byte of the file stays as it was
      const rows = text.match(/[^\n]*\n|[^\n]+$/g) || [];
      const bare = (r: string): string => r.replace(/\r?\n$/, '').trim();
      const kept: string[] = [];
      let dropped = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] ?? '';
        const next = bare(rows[i + 1] ?? '');
        if (bare(row) === EXCLUDE_COMMENT && i + 1 < rows.length && droppable(next) && (drop.has(next) || unused(next))) { i++; dropped++; continue; }
        kept.push(row);
      }
      if (!dropped) continue;
      try { fs.writeFileSync(file, kept.join('')); out.lines += dropped; } catch { /* left as it was */ }
    }
    if (!sweeping) removeStateStatus(root, d, out);
    const listPath = listFile(root, d);
    // an uninstall that ran out of time keeps the list, cut to the bases not reached, so a run again finds their pairs
    if (late.size) out.late = late.size;
    if (!sweeping && !late.size) { try { if (listPath) fs.rmSync(listPath, { force: true }); } catch { /* none */ } return out; }
    const stay = bases.filter((b) => holding.has(L.dirKey(b)) || late.has(L.dirKey(b))).map(posix);
    if (sweeping) out.bases = stay.length;
    if (listPath && listReplaceable(listPath)) {
      try {
        if (!stay.length) fs.rmSync(listPath, { force: true });
        else if (!same(listed.map(posix), stay)) writeList(root, stay, d);
      } catch { /* the next start sweeps again */ }
    }
  } catch { /* what was done */ }
  return out;
}

// The saved guard level the loader gave this hook's env: 'high', 'medium' or 'low'; 'medium' where the prelude is absent.
const guardLevelOf = (d: Deps): string => { try { return d.prelude && d.prelude.guardLevel ? d.prelude.guardLevel(d.env) : 'medium'; } catch { return 'medium'; } };

// The modes a status names, in the words and order of the first prompt's ON line (communication-reminder.js); '' when none is on.
export function modesLine(s: ModesSource | null | undefined): string {
  const [sc, ac]: [Record<string, unknown> | null, { on?: unknown; at?: unknown }] = s && typeof s === 'object' ? [scoringOf(s), (s.autoCompact || {}) as { on?: unknown; at?: unknown }] : [null, {}];
  const on = [s && s.autoRun === true && 'auto-run', sc && sc.on && `scoring (level ${sc.level}${posInt(sc.rounds) ? ` rounds ${sc.rounds}` : ''})`,
    ac.on && `auto-compact${posInt(ac.at) ? ` (at ${Math.round((ac.at as number) / 1000)}k)` : ''}`,
    s && (s.guardLevel === 'high' || s.guardLevel === 'low') && `guard level ${s.guardLevel}`].filter(Boolean);
  return on.length ? `Modes ON: ${on.join(', ')}` : '';
}

// Whether the sweep has work: the list names an absolute base, or the root holds the legacy status folder. Nothing writes
// in either any more, so the reader's state no longer matters. An empty or absent list and no folder cost one list read.
function sweepDue(root: string, d: Deps): boolean {
  try {
    return readList(root, d).some((b) => path.isAbsolute(b)) || isFolder(legacyStatusDir(root));
  } catch { return false; }
}

// The callers' one line each. The session start returns the modes line (startup, resume, clear - a compaction says none).
// `deps` is a test's seam: history-session.js hands none.
export function onSessionStart(payload: unknown, entry: HistoryEntry | null | undefined, deps?: DepsInput | null): string {
  let line = '';
  try {
    const p = objectOf(payload);
    if (!p || p.agent_id || !ID_RE.test(String(p.session_id || ''))) return '';
    const d = depsOf(deps);
    const root = rootOf(p, d.env);
    // once per SessionStart (a compact start included): an install without the mod leaves one timed row at the start, never one per turn
    const gateFrom = process.hrtime.bigint();
    const on = readerOn(root, d.env, d);
    if (!on) probeRow(p, { kind: 'status-gate', result: 'off', ms: msSince(gateFrom) }, d);
    writeStatus(p, { entry }, { when: 'always', deps: d, on });
    if ((['startup', 'resume', 'clear'] as unknown[]).includes(p.source)) line = modesLine({ ...(readStatusFile(statusFile(p, d, on) || '', String(p.session_id))
      || buildStatus(p, { entry, handoffPrompt: null }, d)), guardLevel: guardLevelOf(d) });
    if (!root) return line;
    if (path.isAbsolute(root) && sweepDue(root, d)) {
      const sweepFrom = process.hrtime.bigint();
      const swept = removeStatus(root, d, { rootMinAgeMs: SWEEP_ROOT_MIN_AGE_MS });
      if (swept.files || swept.lines) probeRow(p, { kind: 'status-sweep', files: swept.files, lines: swept.lines, bases: swept.bases, ms: msSince(sweepFrom) }, d);
    }
    pruneStatus(root, String(p.session_id), Date.now(), d);
  } catch { /* fail-open */ }
  return line;
}
export function onStop(payload: unknown, entry?: HistoryEntry | null): WriteResult {
  try { return writeStatus(payload, { entry }, { when: 'changed' }); } catch { return 'skipped'; }
}
// PF1 (D12, R28): a plan call at PreToolUse names the plan the session works on; a seat's call sets nothing.
export function onPlan(payload: unknown, folder: unknown, gate?: unknown): WriteResult {
  try {
    const p = objectOf(payload);
    if (!p || p.agent_id || typeof folder !== 'string' || !folder) return 'skipped';
    return writeStatus(p, { plan: folder }, { when: 'plan', gate: typeof gate === 'function' ? gate as Gate : undefined });
  } catch { return 'skipped'; }
}
export function onPrompt(payload: unknown, modes: { autoRun?: unknown; scoring?: unknown } | null | undefined, gate?: unknown): WriteResult {
  try {
    if (!modes || typeof modes.autoRun !== 'boolean') return 'skipped';
    return writeStatus(payload, { autoRun: modes.autoRun, scorer: scoringField(modes.scoring) }, { when: 'modes', gate: typeof gate === 'function' ? gate as Gate : undefined });
  } catch { return 'skipped'; }
}
