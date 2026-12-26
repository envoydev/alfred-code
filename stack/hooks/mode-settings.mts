// The mode file (layout.modeFile): its trust test and its one writer (mode commands v2, stage 3). It requires the layout and
// JSON readers alone, never the prelude, which requires it - fresh-session.mts, which loads the prelude, is required in the call.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import * as layout from './layout.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';

const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
interface Settings { env?: Record<string, unknown> | undefined; modelSettings?: Record<string, Record<string, unknown>> | undefined; autoCompactEnabled?: unknown; autoCompactWindow?: unknown; [key: string]: unknown }
export interface WriteResult { changed: boolean; why: string; windows: Record<string, number>; replaced: string[]; left: string[]; unignored: boolean }
interface InheritedVerdict { held: string; from: string }
type Updates = Record<string, string | null>;

// git's exit status in the folder holding `.claude` (fsmonitor off, no optional locks, no inherited GIT_*); null when it cannot run.
export function localGitStatus(file: string, args: string[] = ['ls-files', '--error-unmatch', '--', ':(icase).claude/settings.local.json']): number | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  // Loaded here, not at the top: most runs answer from indexMisses and never spawn git.
  const result = process.getBuiltinModule('node:child_process').spawnSync('git', ['-c', 'core.fsmonitor=false', ...args],
    { cwd: path.dirname(path.dirname(file)), env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, stdio: 'ignore', timeout: 3000, windowsHide: true });
  return result.error || result.status === null ? null : result.status;
}
// 'tracked', 'own' (no repository, or git finds no match) or 'unknown' (a linked `.claude` or one holding a `.git`; git odd).
export function localTrust(file: string, status: (file: string) => number | null = localGitStatus): string {
  const claude = path.dirname(file);
  try { const st = fs.lstatSync(claude, { throwIfNoEntry: false });
    if (st && (st.isSymbolicLink() || fs.existsSync(path.join(claude, '.git')))) return 'unknown'; } catch { return 'unknown'; }
  return !layout.gitTopOf(path.dirname(claude)) ? 'own' : (({ 0: 'tracked', 1: 'own' }) as Record<number, string>)[((status(file)) as number)] || 'unknown';
}
const AUTO_RUN = layout.AUTO_RUN_KEY;
const COMPACT = 'ALFRED_CODE_AUTO_COMPACT';
export const WHY: Record<string, string> = { unreadable: 'the file is not valid JSON', tracked: 'git tracks the file', unvouched: 'git cannot say the file is yours alone',
  unwritable: 'the file cannot be written' };
const plain = (o: unknown): o is Record<string, unknown> => o !== null && typeof o === 'object' && !Array.isArray(o);
const readObj = (file: string): unknown => { try { return parseJson(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const windowOf = (o: unknown, id: string): unknown => (plain(o) && plain(o.modelSettings) && plain(o.modelSettings[id]) ? o.modelSettings[id].autoCompactWindow : undefined);
// One model's window row; `undefined` takes it out, with the entry and the modelSettings it leaves empty.
function setWindow(data: Settings, id: string, value?: unknown) {
  const ms = plain(data.modelSettings) ? data.modelSettings : (data.modelSettings = {});
  if (value !== undefined) ms[id] = { ...ms[id], autoCompactWindow: value };
  else if (plain(ms[id]) && delete ms[id].autoCompactWindow && !Object.keys(ms[id]).length) delete ms[id];
  if (!Object.keys(ms).length) delete data.modelSettings;
}
// The tier triggers the windows are seeded from: the mode file's own folder's, when the file is another folder's (a session
// started in a sub-folder or a worktree reads its start folder's variables, which hold none of them) - so the command typed
// there writes the bytes the top's own write and the installer's refresh give (Task 10's matrix, M12).
const realOr = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
function tierEnv(root: string, file: string, env: Env): Env {
  const owner = path.dirname(path.dirname(file));
  if (realOr(root) === realOr(owner)) return env;
  const values = layout.variablesOf(owner, { env }).values;
  return { ...env, ...Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith('ALFRED_CODE_CONTEXT_WINDOW_'))) };
}
// Step 4: Claude Code's own two keys, from ALFRED_CODE_AUTO_COMPACT once the updates are in (spec 3.4's table).
// `had`: the block held the key before the updates - a removal of a key never there leaves both of Claude Code's keys
// untouched (spec 3.4; the final review's finding 1: init's --auto-compact off took a user's own window).
function compactStep(data: Settings, file: string, updates: Updates, env: Env, out: WriteResult, had: boolean) {
  const models = (((((readObj(path.join(import.meta.dirname, 'model-windows.json')) || {}) as { models?: unknown })).models || {}) as Record<string, unknown>);
  if (updates[COMPACT] === null) {
    if (had) { delete data.autoCompactEnabled; Object.keys(models).forEach((id) => setWindow(data, id)); }
    return;
  }
  const value = (data.env || {})[COMPACT];
  if (value === '0' && updates[COMPACT] === '0') data.autoCompactEnabled = false;
  if (value !== '1') return;
  if (!((([undefined, true]) as unknown[])).includes(data.autoCompactEnabled)) out.replaced.push(`replaced autoCompactEnabled ${data.autoCompactEnabled}`);
  data.autoCompactEnabled = true;
  const others = (([[path.dirname(file), '.claude/settings.json'], [env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
    'the account settings.json']]) as [string, string][]).map(([dir, name]) => (([readObj(path.join(dir, 'settings.json')), name]) as [unknown, string]));
  const top = (([[data, '.claude/settings.local.json'], ...others]) as [unknown, string][]).find(([o]) => plain(o) && o.autoCompactWindow !== undefined);
  if (top) return void out.left.push(`window for every model left to ${top[1]}`);
  const seeds = (require('./fresh-session.mts') as typeof import('./fresh-session.mts')).compactWindowSeeds(models, env);
  for (const id of Object.keys(models)) {
    const named = others.find(([o]) => windowOf(o, id) !== undefined);
    if (named) { out.left.push(`window for ${id} left to ${named[1]}`); continue; }
    if (!((([undefined, seeds[id]]) as unknown[])).includes(windowOf(data, id))) out.replaced.push(`replaced autoCompactWindow ${windowOf(data, id)} for ${id}`);
    setWindow(data, id, seeds[id]);
    if (seeds[id]) out.windows[id] = seeds[id];
  }
}
// Claude Code is served unless the SAVED ALFRED_CODE_AGENTS names Cursor alone: an exported shell value is no saved choice, so only
// the account folder comes from the env (layout.claudeServed, the installer's own gate). An absent, empty or malformed value reads
// both; a read that throws serves Claude Code too, so the hook keeps today's behaviour rather than failing.
export const claudeServed = (root: string, env: Env = process.env): boolean => layout.claudeServed(root, { configDir: env.CLAUDE_CONFIG_DIR });
export const COMPACT_NOT_SERVED = `[mode] auto-compact: ${layout.CLAUDE_NOT_SERVED} - nothing written; /alfred-code:configure adds Claude Code`;
// The one writer: `updates` maps MODE_KEYS to a value, or null to remove it; a `why` means nothing was written.
export function writeModes(root: string, updates: Updates = {}, env: Env = process.env): WriteResult {
  const refuse = (why: string): WriteResult => ({ changed: false, why, windows: {}, replaced: [], left: [], unignored: false });
  const file = layout.modeFile(root);
  let [text, data]: [string | null, Settings | null] = [null, {}];
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return refuse('unwritable'); }
  try { if (text !== null) data = parseJson(text); } catch { data = null; }
  if (!plain(data) || (Object.hasOwn(data, 'env') && !plain(data.env))) return refuse('unreadable');
  const trust = localTrust(file);
  if (trust === 'tracked' || (trust !== 'own' && updates[AUTO_RUN] === '1')) return refuse(trust === 'tracked' ? 'tracked' : 'unvouched');
  const [out, block] = [refuse(''), data.env || {}];
  const had = Object.hasOwn(block, COMPACT);
  let emptied = false;
  for (const key of layout.MODE_KEYS.filter((k) => Object.hasOwn(updates, k)))
    if (updates[key] !== null) block[key] = String(updates[key]);
    else if (Object.hasOwn(block, key)) emptied = delete block[key] && !Object.keys(block).length;
  if (Object.keys(block).length) data.env = block;
  else if (emptied) delete data.env;
  // only the write waits on Claude Code being served: a removal (uninstall) takes the tuning out whatever the value reads, and the
  // reader is asked only where compactStep has work (a 0 typed, or the key reading 1). A skipped compact update is named.
  const compactWork = updates[COMPACT] === '0' || (data.env || {})[COMPACT] === '1';
  if (updates[COMPACT] === null || (compactWork && claudeServed(root, env))) compactStep(data, file, updates, (data.env || {})[COMPACT] === '1' ? tierEnv(root, file, env) : env, out, had);
  else if (compactWork && typeof updates[COMPACT] === 'string') out.left.push(layout.CLAUDE_NOT_SERVED);
  const next = stringifyLike(data, formatOf(text ?? ''));
  if (next === text || (text === null && !Object.keys(data).length)) return out;
  const target = (() => { try { return fs.realpathSync.native(file); } catch { return file; } })();   // a link keeps its target
  const tmp = path.join(path.dirname(target), `.settings.local.json.${process.pid}.tmp`);
  // the target's permission bits carry over the rename: a 0600 file holding a credential stays 0600 (final review, finding 5)
  const mode = (() => { try { return fs.statSync(target).mode & 0o7777; } catch { return null; } })();
  try { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(tmp, next); if (mode !== null) fs.chmodSync(tmp, mode); fs.renameSync(tmp, target); }
  catch { try { fs.unlinkSync(tmp); } catch { /* none made */ } return refuse('unwritable'); }
  out.unignored = text === null && Boolean(layout.gitTopOf(path.dirname(path.dirname(file))))
    && localGitStatus(file, ['check-ignore', '-q', '--', '.claude/settings.local.json']) === 1;
  return { ...out, changed: true };
}
// The per-prompt read's fast 'not tracked' (a git spawn cost ~70 ms a prompt on Windows): 1 when the index names no
// settings.local.json at any depth or case; null - git asked - for a linked .git, a split or sparse index, version 4's
// compressed paths, an index past 8MB or none, or the name found. The typed command's write still asks git (M8).
export function indexMisses(file: string): 1 | null {
  try {
    const dir = path.join(layout.gitTopOf(path.dirname(path.dirname(file))) || '\0', '.git');
    if (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).some((n) => n.startsWith('sharedindex.'))) return null;
    const idx = path.join(dir, 'index');
    if (fs.statSync(idx).size > 8 << 20) return null;
    const text = fs.readFileSync(idx).toString('latin1');
    if (!text.startsWith('DIRC') || !['\0\0\0\x02', '\0\0\0\x03'].includes(text.slice(4, 8)) || text.includes('sdir')) return null;
    return /\.claude\/settings\.local\.json/i.test(text) ? null : 1;
  } catch { return null; }
}
// '' unless the mode file's env holds ALFRED_CODE_AUTO_RUN '1'; then its trust - only 'own' is a standing auto-run.
export const autoRunHeld = (root: string | null, file: string = layout.modeFile((root as string)), data: unknown = readObj(file)): string =>
  (plain(data) && plain(data.env) && data.env[AUTO_RUN] === '1' ? localTrust(file, (f) => indexMisses(f) ?? localGitStatus(f)) : '');
// D2 (mode inheritance): the standing auto-run a joined child reads from a workspace member's mode file. `held` is the
// member file's trust ('own', 'tracked', 'unvouched' - the word writeModes uses for git's 'unknown') for a 1, else '0'; null
// when the checkout's own file decided, the switch is off, an ignore line stopped it or no member holds it. One verdict a root a process.
const HELD = Object.freeze({ off: '0', unknown: 'unvouched' });
const inheritedAt: Map<string, InheritedVerdict | null> = new Map();
function inheritedRecord(root: string, key: string, env: Env, applyVariables: typeof layout.applyVariables = layout.applyVariables)
{
    const record = layout.inheritedModes(env);
    if (record.root !== null && layout.pathKey(record.root) === key) return record;
    const copy = layout.launchEnv(env);   // the env as launched: the first root's applied winners are no launch value
    applyVariables(root, copy);
    return layout.inheritedModes(copy);
}
export function autoRunInherited(root: string, env: Env = process.env): InheritedVerdict | null
{
    const checkout = layout.projectRootOf(root).checkout;   // a sub-folder reads the checkout it sits in
    const key = layout.pathKey(checkout);
    if (inheritedAt.has(key)) return ((inheritedAt.get(key)) as InheritedVerdict | null);
    const entry = inheritedRecord(checkout, key, env).modes[AUTO_RUN];
    let verdict: InheritedVerdict | null = null;
    if (entry)
    {
        // The record holds the value as text (the number 1 reads '1'); the own file's bar is the string '1' in the raw file.
        const trust = autoRunHeld(null, entry.file) || HELD.off;
        verdict = { held: trust === 'unknown' ? HELD.unknown : trust, from: entry.from };
    }
    inheritedAt.set(key, verdict);
    return verdict;
}
// D3: the mode `key` a joined child took from a workspace member's mode file - { value, from, file }, else null. The record
// of the env a hook start applied, else the one resolve the same start would make. The record's root is the project that owns
// the launch folder, so a sub-folder is read at the checkout it sits in, as autoRunInherited does.
export function inheritedMode(root: string, key: string, env: Env = process.env, applyVariables: typeof layout.applyVariables = layout.applyVariables)
{
    const checkout = layout.projectRootOf(root).checkout;
    return inheritedRecord(checkout, layout.pathKey(checkout), env, applyVariables).modes[key] || null;
}
// ' (from <rel>)' after a bare state line, only where the member's value is the state said: a session stamp that turns
// the mode on over a member's 0 is no inheritance.
export function fromTag(root: string, key: string, on: boolean, env: Env = process.env, applyVariables: typeof layout.applyVariables = layout.applyVariables): string
{
    const entry = inheritedMode(root, key, env, applyVariables);
    return entry && on === (String(entry.value).trim() === '1') ? ` (from ${entry.from})` : '';
}
// The child's own `off` over an inherited auto-run: said once it is written, or - where git tracks the child's file or it
// cannot be written - as the refusal, which names the existing ignore command (a hook writes no workspace record).
export const offHere = (from: string): string => `[mode] auto-run is OFF here - ${from} keeps it on for itself; remove ALFRED_CODE_AUTO_RUN from this folder's .claude/settings.local.json to inherit it again`;
export const offRefused = (from: string, why: string): string => `[mode] auto-run stays ON here: it is inherited from ${from}, and ${why === 'tracked' ? 'git tracks this folder\'s .claude/settings.local.json'
  : `this folder's .claude/settings.local.json cannot be changed (${WHY[why] || why})`}, so the off cannot be kept in it - run node "${process.env.CLAUDE_PLUGIN_ROOT || '<plugin>'}/scripts/workspace.js" ignore --root . --add 'env ALFRED_CODE_AUTO_RUN' here to stop inheriting it`;
export const said = (r: Pick<WriteResult, 'replaced' | 'left' | 'unignored'>): string => [...r.replaced, ...r.left].map((n) => ` - ${n}`).join('')
  + (r.unignored ? ' - .claude/settings.local.json was created and git does not ignore it here: add it to .gitignore' : '');
