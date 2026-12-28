// The mode file (layout.modeFile): its trust test and its one writer (mode commands v2, stage 3). It requires the layout, the
// JSON reader and the held-file retry (hook-lock.mts) alone, never the prelude, which requires it - fresh-session.mts, which
// loads the prelude, is required in the call.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import * as layout from './layout.mts';
import { isPlainObject, wsReal } from './layout-chain.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { whileHeld } from './hook-lock.mts';

const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;
interface Settings { env?: Record<string, unknown> | undefined; modelSettings?: Record<string, Record<string, unknown>> | undefined; autoCompactEnabled?: unknown; autoCompactWindow?: unknown; [key: string]: unknown }
export interface WriteResult { changed: boolean; why: string; windows: Record<string, number>; replaced: string[]; left: string[]; unignored: boolean }
interface InheritedVerdict { held: string; from: string; file: string }
type Presence = '' | 'present' | 'away';
type Updates = Record<string, string | null>;
// A settings file as read, and the name a line gives it.
type NamedSettings = [data: unknown, name: string];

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
  if (!layout.gitTopOf(path.dirname(claude))) return 'own';
  const answer = status(file);
  return answer === 0 ? 'tracked' : answer === 1 ? 'own' : 'unknown';
}
const AUTO_RUN = layout.AUTO_RUN_KEY;
const COMPACT = 'ALFRED_CODE_AUTO_COMPACT';
export const WHY: Record<string, string> = { unreadable: 'the file is not valid JSON', tracked: 'git tracks the file', unvouched: 'git cannot say the file is yours alone',
  unwritable: 'the file cannot be written' };
const readObj = (file: string): unknown => { try { return parseJson(whileHeld(() => fs.readFileSync(file, 'utf8'))); } catch { return null; } };
const windowOf = (o: unknown, id: string): unknown => (isPlainObject(o) && isPlainObject(o.modelSettings) && isPlainObject(o.modelSettings[id]) ? o.modelSettings[id].autoCompactWindow : undefined);
// One model's window row; `undefined` takes it out, with the entry and the modelSettings it leaves empty.
function setWindow(data: Settings, id: string, value?: unknown) {
  const ms = isPlainObject(data.modelSettings) ? data.modelSettings : (data.modelSettings = {});
  if (value !== undefined) ms[id] = { ...ms[id], autoCompactWindow: value };
  else if (isPlainObject(ms[id]) && delete ms[id].autoCompactWindow && !Object.keys(ms[id]).length) delete ms[id];
  if (!Object.keys(ms).length) delete data.modelSettings;
}
// The env the windows are seeded from: where the mode file is another folder's (a session started in a sub-folder or a worktree), that
// folder's own tier triggers, so a command typed there writes what the top's own write gives.
function tierEnv(root: string, file: string, env: Env): Env {
  const owner = path.dirname(path.dirname(file));
  if (wsReal(root) === wsReal(owner)) return env;
  const values = layout.variablesOf(owner, { env }).values;
  return { ...env, ...Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith('ALFRED_CODE_CONTEXT_WINDOW_'))) };
}
// Step 4: Claude Code's own two keys, from ALFRED_CODE_AUTO_COMPACT once the updates are in (spec 3.4's table).
// `had`: the block held the key before the updates - a removal of a key never there leaves both of Claude Code's keys
// untouched (spec 3.4; the final review's finding 1: init's --auto-compact off took a user's own window).
function compactStep(data: Settings, file: string, updates: Updates, env: Env, out: WriteResult, had: boolean) {
  const tiers = readObj(path.join(import.meta.dirname, 'model-windows.json'));
  const models = isPlainObject(tiers) && isPlainObject(tiers.models) ? tiers.models : {};
  if (updates[COMPACT] === null) {
    if (had) { delete data.autoCompactEnabled; Object.keys(models).forEach((id) => setWindow(data, id)); }
    return;
  }
  const value = (data.env || {})[COMPACT];
  if (value === '0' && updates[COMPACT] === '0') data.autoCompactEnabled = false;
  if (value !== '1') return;
  if (data.autoCompactEnabled !== undefined && data.autoCompactEnabled !== true) out.replaced.push(`replaced autoCompactEnabled ${data.autoCompactEnabled}`);
  data.autoCompactEnabled = true;
  const others: NamedSettings[] = [[readObj(path.join(path.dirname(file), 'settings.json')), '.claude/settings.json'],
    [readObj(path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json')), 'the account settings.json']];
  const all: NamedSettings[] = [[data, '.claude/settings.local.json'], ...others];
  const top = all.find(([o]) => isPlainObject(o) && o.autoCompactWindow !== undefined);
  if (top) return void out.left.push(`window for every model left to ${top[1]}`);
  const seeds = (require('./fresh-session.mts') as typeof import('./fresh-session.mts')).compactWindowSeeds(models, env);
  for (const id of Object.keys(models)) {
    const named = others.find(([o]) => windowOf(o, id) !== undefined);
    if (named) { out.left.push(`window for ${id} left to ${named[1]}`); continue; }
    const held = windowOf(data, id);
    if (held !== undefined && held !== seeds[id]) out.replaced.push(`replaced autoCompactWindow ${held} for ${id}`);
    setWindow(data, id, seeds[id]);
    if (seeds[id]) out.windows[id] = seeds[id];
  }
}
// Claude Code is served unless the SAVED ALFRED_CODE_AGENTS names Cursor alone: an exported shell value is no saved choice, so only
// the account folder comes from the env (layout.claudeServed, the installer's own gate). An absent, empty or malformed value reads
// both; a read that throws serves Claude Code too, so the hook keeps today's behaviour rather than failing.
export const claudeServed = (root: string, env: Env = process.env): boolean => layout.claudeServed(root, { configDir: env.CLAUDE_CONFIG_DIR });
export const COMPACT_NOT_SERVED = `[mode] auto-compact: ${layout.CLAUDE_NOT_SERVED} - nothing written; /alfred-code:configure adds Claude Code`;
const refuse = (why: string): WriteResult => ({ changed: false, why, windows: {}, replaced: [], left: [], unignored: false });
// What one write makes of the file's text: `next` is the text to save, null where nothing is to be written.
interface Planned { text: string | null; next: string | null; out: WriteResult }
function planOf(root: string, file: string, text: string | null, updates: Updates, env: Env): Planned {
  const stop = (out: WriteResult): Planned => ({ text, next: null, out });
  let data: Settings | null = {};
  try { if (text !== null) data = parseJson(text); } catch { data = null; }
  if (!isPlainObject(data) || (Object.hasOwn(data, 'env') && !isPlainObject(data.env))) return stop(refuse('unreadable'));
  const trust = localTrust(file);
  if (trust === 'tracked' || (trust !== 'own' && updates[AUTO_RUN] === '1')) return stop(refuse(trust === 'tracked' ? 'tracked' : 'unvouched'));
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
  return next === text || (text === null && !Object.keys(data).length) ? stop(out) : { text, next, out };
}
function replaceModeFile(file: string, next: string): void {
  const target = (() => { try { return fs.realpathSync.native(file); } catch { return file; } })();   // a link keeps its target
  const tmp = path.join(path.dirname(target), `.settings.local.json.${process.pid}.tmp`);
  // the target's permission bits carry over the rename: a 0600 file holding a credential stays 0600 (final review, finding 5)
  const mode = (() => { try { return fs.statSync(target).mode & 0o7777; } catch { return null; } })();
  try { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(tmp, next); if (mode !== null) fs.chmodSync(tmp, mode); fs.renameSync(tmp, target); }
  catch (e) { try { fs.unlinkSync(tmp); } catch { /* none made */ } throw e; }
}
// The one writer: `updates` maps MODE_KEYS to a value, or null to remove it; a `why` means nothing was written.
export function writeModes(root: string, updates: Updates = {}, env: Env = process.env, platform: NodeJS.Platform = process.platform): WriteResult {
  const file = layout.modeFile(root);
  let plan: Planned | null = null;
  let broke: unknown;
  // One try: read, plan, save. A held file is tried again from the read, so a save that landed meanwhile is planned over.
  const attempt = (): Planned => {
    let text: string | null = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (!plan || plan.text !== text) {
      try { plan = planOf(root, file, text, updates, env); } catch (e) { broke = e; throw e; }
    }
    if (plan.next !== null) replaceModeFile(file, plan.next);
    return plan;
  };
  let done: Planned;
  try { done = whileHeld(attempt, platform); }
  catch (e) { if (e === broke) throw e; return refuse('unwritable'); }
  if (done.next === null) return done.out;
  done.out.unignored = done.text === null && Boolean(layout.gitTopOf(path.dirname(path.dirname(file))))
    && localGitStatus(file, ['check-ignore', '-q', '--', '.claude/settings.local.json']) === 1;
  return { ...done.out, changed: true };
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
export const autoRunHeld = (root: string | null, file: string = layout.modeFile(root as string), data: unknown = readObj(file)): string =>
  (isPlainObject(data) && isPlainObject(data.env) && data.env[AUTO_RUN] === '1' ? localTrust(file, (f) => indexMisses(f) ?? localGitStatus(f)) : '');
// The two words of InheritedVerdict.held that are no trust: no 1 in the member's file, and writeModes' word for git's 'unknown'.
const HELD = Object.freeze({ off: '0', unknown: 'unvouched' });
const inheritedAt: Map<string, InheritedVerdict | null> = new Map();
export const forgetInherited = (): void => { inheritedAt.clear(); };
function inheritedRecord(root: string, key: string, env: Env, applyVariables: typeof layout.applyVariables = layout.applyVariables)
{
    const record = layout.inheritedModes(env);
    if (record.root !== null && layout.pathKey(record.root) === key) return record;
    const copy = layout.launchEnv(env);   // the env as launched: the first root's applied winners are no launch value
    applyVariables(root, copy);
    return layout.inheritedModes(copy);
}
// The standing auto-run a joined child reads from a workspace member's mode file, one verdict a root a process; null where the
// checkout's own file decided, the switch is off, an ignore line stopped it or no member holds it.
export function autoRunInherited(root: string, env: Env = process.env): InheritedVerdict | null
{
    const checkout = layout.projectRootOf(root).checkout;   // a sub-folder reads the checkout it sits in
    const key = layout.pathKey(checkout);
    const known = inheritedAt.get(key);
    if (known !== undefined) return known;
    // A record made at the hook's start outlives a write of this process: the own file's key decides over it.
    const own = readObj(layout.modeFile(checkout));
    const decided = isPlainObject(own) && isPlainObject(own.env) && AUTO_RUN in own.env;
    const entry = decided ? null : inheritedRecord(checkout, key, env).modes[AUTO_RUN];
    let verdict: InheritedVerdict | null = null;
    if (entry)
    {
        // The record holds the value as text (the number 1 reads '1'); the own file's bar is the string '1' in the raw file.
        const trust = autoRunHeld(null, entry.file) || HELD.off;
        verdict = { held: trust === 'unknown' ? HELD.unknown : trust, from: entry.from, file: entry.file };
    }
    inheritedAt.set(key, verdict);
    return verdict;
}
const PRESENCE_WORDS: readonly string[] = ['present', 'away'];
const presenceIn = (data: unknown): Presence => {
  const word = isPlainObject(data) && isPlainObject(data.env) ? data.env[layout.AUTO_RUN_PRESENCE_KEY] : '';
  return typeof word === 'string' && PRESENCE_WORDS.includes(word) ? (word as Presence) : '';
};
// A linked mode file, or one in a linked folder, hands the word to whatever writes where the link leads. A look that fails reads as linked.
const linked = (file: string): boolean => {
  try { return [file, path.dirname(file)].some((entry) => fs.lstatSync(entry).isSymbolicLink()); } catch { return true; }
};
// The typed present or away. It counts only from the file whose own auto-run 1 counts: never the environment, a tracked file,
// variables.json or a link. A checkout whose own file decides the switch inherits no word (autoRunInherited gives null there).
export function presenceHeld(root: string, env: Env = process.env): Presence {
  const file = layout.modeFile(root);
  const data = readObj(file);
  const held = autoRunHeld(root, file, data);
  if (held) return held === 'own' && !linked(file) ? presenceIn(data) : '';
  const from = autoRunInherited(root, env);
  return from && from.held === 'own' && !linked(from.file) ? presenceIn(readObj(from.file)) : '';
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
