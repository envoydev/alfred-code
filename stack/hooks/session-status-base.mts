import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import type { Deps, DepsInput, EngineName, Engines, Env, GitCall, Layout, Payload } from './session-status-types.mts';
import { CONTROL_RE, ENGINE_FILES, LIST_FILE, LIST_MAX, STATUS_FOLDER_PARTS, STATUS_PARTS } from './session-status-constants.mts';
const require = createRequire(import.meta.url);

const loaded: { [N in EngineName]?: Engines[N] | null } = {};
const engine = <N extends EngineName>(name: N): Engines[N] | null =>
{
  if (!(name in loaded)) { try { loaded[name] = require(ENGINE_FILES[name]) as Engines[N]; } catch { loaded[name] = null; } }
  return loaded[name] as Engines[N] | null;
};
// An engine a caller reaches with no guard: a missing one throws a TypeError, which the caller's own try already absorbs.
export const layoutOf = (d: Deps): Layout => { if (!d.layout) throw new TypeError('the layout engine is not loaded'); return d.layout; };
export const gitCall = (d: Deps, argv: string[], opts: ExecFileSyncOptionsWithStringEncoding): GitCall =>
{
  if (!d.prelude || !d.prelude.gitSafe) throw new TypeError('the hook prelude is not loaded');
  return d.prelude.gitSafe(argv, opts);
};
// `deps` names what a test injects; anything it leaves out is the real engine, the process env and Date.now.
export function depsOf(deps?: DepsInput | null): Deps {
  if (deps && deps.resolved) return deps as Deps;
  const given: DepsInput = deps && typeof deps === 'object' ? deps : {};
  const out = { resolved: true as const, env: given.env || process.env, clock: given.clock || Date.now, uptime: given.uptime, exec: given.exec, dataRoot: given.dataRoot };
  for (const name of Object.keys(ENGINE_FILES) as EngineName[]) Object.defineProperty(out, name, { enumerable: true, get: () => (name in given ? given[name] : engine(name)) });
  return out as Deps;
}
export const objectOf = (payload: unknown): Payload | null => (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Payload : null);
export const posInt = (n: unknown): number | null => (Number.isInteger(n) && (n as number) > 0 ? n as number : null);
export const posix = (p: unknown): string => String(p).split(path.sep).join('/');
export const envOf = (d: Deps, suffix: string): string | undefined =>
{
  if (d.prelude && d.prelude.envOf) return d.prelude.envOf(d.env, suffix);
  const value = d.env[`ALFRED_CODE_${suffix}`];
  return value === '' ? undefined : value;
};

// The project root (status-file-root design, Part 1): the project dir, else the cwd. A subfolder cwd never makes a folder of
// its own.
export function rootOf(payload: unknown, env: Env = process.env): string | null {
  const p = objectOf(payload) || {};
  return env.CLAUDE_PROJECT_DIR || (typeof p.cwd === 'string' && p.cwd) || null;
}
// Whether a folder's key is another's, or stands under it.
const keyWithin = (key: string, top: string): boolean => key === top || key.startsWith(top.endsWith(path.sep) ? top : `${top}${path.sep}`);
// A base belongs to the project: inside its root by real path (case-folded on Windows), or inside a linked worktree
// whose main checkout is the project's (A8) - so a `cd ~` never writes into the account's own .claude/.
function ownBase(base: string | null, root: string | null, deps?: DepsInput | null): boolean {
  try {
    const L = depsOf(deps).layout;
    if (!L || !base || !root) return false;
    const b = L.dirKey(base);
    const r = L.dirKey(root);
    if (keyWithin(b, r)) return true;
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
export const refusedBase = (base: string, root: string, deps?: DepsInput | null): boolean => CONTROL_RE.test(base) || !ownBase(base, root, deps) || linkedStatus(base, root, deps);
export const legacyStatusDir = (base: string): string => path.join(base, ...STATUS_PARTS);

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
    let at = anchor;
    const segments = absolute ? STATUS_FOLDER_PARTS : [...raw.split('/').filter(Boolean), ...STATUS_FOLDER_PARTS];
    for (const segment of segments) {
      at = path.join(at, segment);
      let linked = false;
      try { linked = fs.lstatSync(at).isSymbolicLink(); } catch { continue; }   // absent: nothing to follow
      if (!linked) continue;
      let real: string;
      try { real = fs.realpathSync(at); } catch { return true; }
      if (!keyWithin(L.dirKey(real), anchorKey)) return true;
    }
    return false;
  } catch { return true; }
}

// The legacy folder list: the bases an older release wrote a status file under, absolute with `/`; nothing appends to it now, and the sweep (removeStatus) is its only editor.
// `dataRoot` is the uninstall's alone: the folder an older install's data still sits in. A hook never hands one.
export const listFile = (root: string, d: Deps): string | null => (d.dataRoot ? path.join(root, ...String(d.dataRoot).split('/'), 'state', 'sessions', LIST_FILE)
  : d.layout ? d.layout.statePath(root, 'sessions', LIST_FILE, d.env) : null);
// The list's text, or null: only a regular file (no link, FIFO or device) under LIST_MAX is read:
// a link to a FIFO or /dev/zero stalled the session start (R134).
function readListText(file: string | null): string | null {
  if (file === null) return null;
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size <= LIST_MAX ? fs.readFileSync(file, 'utf8') : null;
  } catch { return null; }
}
export function readList(root: string, d: Deps): string[] {
  try {
    const list: unknown = JSON.parse(String(readListText(listFile(root, d))));
    return Array.isArray(list) ? list.filter((b): b is string => typeof b === 'string') : [];
  } catch { return []; }
}
// A file written whole or not at all: beside it first, then renamed over it. Throws where a step fails, with the part removed.
export function writeWhole(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.unlinkSync(tmp); } catch { /* none there */ }
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (err) { try { fs.unlinkSync(tmp); } catch { /* none */ } throw err; }
}
export function writeList(root: string, list: string[], d: Deps): void {
  const file = listFile(root, d);
  if (file) writeWhole(file, list);
}
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
