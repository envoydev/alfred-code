// guard-config-protection-switches.mts - SYS-01's reading of the settings files: which files are watched, the off-list and the twin entries each holds, and the state a write carries.
// Every value it reads is a field of the per-run cell (guard-config-protection-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { layout, prelude, reader, shell } from './guard-config-protection-base.mts';
import { CARRIED_FILES_MAX, CARRIED_FILE_MAX, CLAUDE_DIR, CORE_FALSE_RE, CORE_PLUGIN, DISABLE_ALL_KEY, ENABLED_PLUGINS_KEY, HOOKS_OFF_SUFFIX, PLUGIN_OFF_VERBS, PLUGIN_RM_VERB, WATCHED_NAMES } from './guard-config-protection-constants.mts';
import { appliedChange, foldCase, offListText, real, stripJsonc } from './guard-config-protection-helpers.mts';
import { guardConfigProtectionState } from './guard-config-protection-state.mts';
import type { Edit, Hit, Payload, Prelude, Scan, SettingsState, State, ToolInput, Watched, WatchedFile } from './guard-config-protection-types.mts';
const require = createRequire(import.meta.url);

export const resolveIn = (p: unknown) => path.resolve(guardConfigProtectionState.CWD, guardConfigProtectionState.nativePath(p));

// The path a filesystem server's field names, read as the server reads it (FS_WRITE_TOOL, -constants.mts).
export const fsPath = (p: unknown): string | null => {
  if (typeof p !== 'string' || !p.trim()) return null;
  const home = (require('os') as typeof import('os')).homedir();
  const n = guardConfigProtectionState.nativePath(p === '~' || /^~[\\/]/.test(p) ? (home ? path.join(home, p.slice(1)) : p) : p);
  return path.resolve(guardConfigProtectionState.ROOT, n);
};

// ---- SYS-01 (system audit 2026-11-03, BLOCKER): a write that switches a PROTECTIVE guard off --------------------------
// The hooks read their off-list (the HOOKS_OFF csv) from the settings `env` (hook-prelude.mts GATE 1: layout.mts applies the project's
// settings.local.json and settings.json at every hook start, and Claude Code hands each hook the env of the user, project,
// local - the repository root's since 2.1.211 - and managed files), and Claude Code's `disableAllHooks: true` stands every
// hook down. So a write adding the rm, secret or force-push guard (hook-prelude.mts PROTECTIVE) to the csv, or
// setting disableAllHooks, stood that guard down from the next call on, and no guard judged it (replayed under
// bypassPermissions). Such a write is asked about (a deny where nobody can answer) on every route this guard covers - a file tool and a filesystem
// server judged on the file it leaves, a shell write on the JSON it carries (a heredoc body, a quoted literal, a copied
// file) and by name for the rest, an in-place sed applied in memory - and no receipt and no chat yes opens it: the
// permission prompt asks each time. It runs before every stand-down - the csv (naming this guard first would open the protective
// ones), `minimal`, a repo never set up (no block row there, R86), a Cursor payload, the old CONFIG_PROTECT=0. Removing a
// guard from the list, or any other key, passes. Not read: the variables file (variables.json or the old one - layout.mts never reads HOOKS_OFF there, D7) and a
// workspace member's files (they hand a child `<hook>:<part>` entries only, and no protective guard has a part). Review fix
// pass run B: a copy, move, link, install, rsync, Copy-Item or tar / unzip extract is judged by the watched files it LANDS
// (landedAt, guard-config-protection-landed.mts; a folder destination takes the source's last name), content it cannot read asks, `sponge` writes, a
// new hooks entry wiring a copied twin (TWIN_GUARDED) is a switch-off, and so is a twin file written while the plugin route
// is live. Ceilings: a destination or a value the shell computes, a runtime script that builds the JSON, a git checkout or
// clone laying a settings file down, and another extract tool. The core switched off in `enabledPlugins` or by the CLI is
// THE PLUGIN SWITCH-OFF, below.
export const PROTECTIVE_GUARDS = (() => { try { return [...(prelude as Prelude).PROTECTIVE]; } catch { return ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-web-command']; } })();
const RENAMED_HOOKS: Record<string, string> = (prelude && prelude.HOOK_RENAMED) || {};
export const under = (dir: string, file: string): string | null => { const r = path.relative(dir, file); return r !== '' && r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r) ? r.split(path.sep).join('/') : null; };
export const shownAs = (file: string): string => { const r = real(file); const inRoot = under(real(guardConfigProtectionState.ROOT), r); if (inRoot) return inRoot; const inHome = guardConfigProtectionState.HOME_DIR ? under(real(guardConfigProtectionState.HOME_DIR), r) : null; return inHome ? `~/${inHome}` : r; };
export const accountDir = () => process.env.CLAUDE_CONFIG_DIR || (guardConfigProtectionState.HOME_DIR ? path.join(guardConfigProtectionState.HOME_DIR, CLAUDE_DIR) : '');
const VARIABLES_NAME = layout?.VARIABLES_FILE ?? ''; // no layout engine, no variables file watched
// The outside allow list: the key of variables.json and the settings env variable that extends it, as the layout engine spells them.
const ALLOW_KEY = layout?.ALLOW_OUTSIDE_KEY || 'AllowWriteOutside';
const ALLOW_ENV = layout?.ALLOW_OUTSIDE_ENV || 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
const ALLOW_NAMED = new RegExp(`${ALLOW_KEY}|${ALLOW_ENV.replace(/^ALFRED_CODE_/, '')}`, 'i');
// The data-root variables.json of a checkout, or null when the layout engine is absent.
const variablesOf = (checkout: string): string | null => { try { return layout ? path.join(checkout, ...layout.dataRootOf(checkout).split('/'), VARIABLES_NAME) : null; } catch { return null; } };
// The settings file `abs` is, as { abs, shown, kind }, or null: the project's two, the repository root's local one Claude Code
// reads for a sub-folder or a worktree (layout.mts localSettingsFile), the account's, the managed file and its drop-ins - and the
// data root's variables.json the reader reads (layout.ownVariablesFiles), which the outside allow list lives in.
export function settingsAt(abs: string): WatchedFile | null {
  if (!guardConfigProtectionState.watched) {
    guardConfigProtectionState.watched = { files: new Map(), reals: new Map(), listFiles: new Set(), dropIns: null, dropInsAt: '' };
    const add = (file: string | null | undefined) => {
      if (!file) return;
      const at = real(file);
      (guardConfigProtectionState.watched as Watched).files.set(foldCase(at), shownAs(file));
      (guardConfigProtectionState.watched as Watched).reals.set(foldCase(at), at);
    };
    const addVariables = (file: string | null) => { if (file) { add(file); (guardConfigProtectionState.watched as Watched).listFiles.add(foldCase(real(file))); } };
    add(path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, WATCHED_NAMES.settings));
    add(path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, WATCHED_NAMES.local));
    try { add(layout && layout.localSettingsFile(guardConfigProtectionState.ROOT)); } catch { /* no repository */ }
    // The files the reader reads, from the one layout function that names them (a session in a sub-folder reads its owning project's file). A list that comes back empty
    // (the function failed) falls back to the session folder's own file, so a failure never leaves the list unwatched.
    let read: string[] = [];
    try { read = layout ? layout.ownVariablesFiles(guardConfigProtectionState.ROOT) : []; } catch { /* the fallback below watches the session folder's own file */ }
    for (const file of read.length ? read : [variablesOf(guardConfigProtectionState.ROOT)]) addVariables(file);
    // The folder the cross-project guard roots on (layout.sessionRoot: the repository top for a session in a sub-folder) is watched too, with its own settings and its reader's
    // files, so the guard that opens the list and the guard that watches it never name different files. The set only grows: the folder above is never dropped for it.
    try {
      const top = layout ? layout.sessionRoot(guardConfigProtectionState.CWD || guardConfigProtectionState.ROOT) : '';
      if (top && foldCase(real(top)) !== foldCase(real(guardConfigProtectionState.ROOT))) {
        add(path.join(top, CLAUDE_DIR, WATCHED_NAMES.settings));
        add(path.join(top, CLAUDE_DIR, WATCHED_NAMES.local));
        for (const file of layout ? layout.ownVariablesFiles(top) : []) addVariables(file);
      }
    } catch { /* no layout engine, or a folder that cannot be resolved: the root's own files are watched above */ }
    const account = accountDir();
    if (account) add(path.join(account, WATCHED_NAMES.settings));
    try {
      const managed = layout && layout.managedSettingsFile(process.platform);
      if (managed) {
        add(managed);
        guardConfigProtectionState.watched.dropInsAt = real(path.join(path.dirname(managed), WATCHED_NAMES.dropIns));
        guardConfigProtectionState.watched.dropIns = foldCase(guardConfigProtectionState.watched.dropInsAt);
      }
    } catch { /* no managed path */ }
  }
  const r = real(abs);
  const key = foldCase(r);
  const shown = guardConfigProtectionState.watched.files.get(key);
  if (shown) return { abs: r, shown, kind: guardConfigProtectionState.watched.listFiles.has(key) ? 'variables' : 'settings' };
  if (guardConfigProtectionState.watched.dropIns && /\.json$/i.test(r) && foldCase(path.dirname(r)) === guardConfigProtectionState.watched.dropIns) return { abs: r, shown: r };
  return null;
}
export const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const offEntry = (e: unknown): string => { const n = String(e).trim().toLowerCase().replace(/\.js$/, ''); return RENAMED_HOOKS[n] || n; };
// THE COPIED TWIN (review fix pass run B M2): hook-prelude.mts yieldToCopiedTwin stands a plugin hook down beside a copy at
// `<project>/.claude/hooks/<hook>.js` that a project settings entry wires - the copy route's own shape. A hooks entry
// naming the shell or file dispatcher, a protective guard or the cross-project guard (whose transcript rule every
// security receipt rests on) under `.claude/hooks/` therefore switches the plugin's guard off once the file is there,
// and the file stands it down once an entry names it. The installer writes both through its own process on the copy
// route (`ALFRED_CODE_HOOKS_VIA_PLUGIN=false`), never through a tool this guard judges, so only the model's writes ask.
const TWIN_GUARDED = [...new Set(['shell-guards', 'file-guards', ...PROTECTIVE_GUARDS, 'guard-cross-project-write'])];
const TWIN_RE = new RegExp(`(?:^|[\\\\/"'\\s=])\\.claude[\\\\/]+hooks[\\\\/]+(${TWIN_GUARDED.join('|')})\\.js(?![\\w.-])`, 'gi');
const twinNames = (text: unknown): Set<string> => new Set([...String(text || '').matchAll(TWIN_RE)].map((m) => (m[1] as string).toLowerCase()));
// Every hook command a settings object wires, whatever the event or matcher (the twin rule's own reading is narrower).
function wiredTwins(data: { hooks?: unknown } | null | undefined): Set<string> {
  const out: Set<string> = new Set();
  const hooks = data && data.hooks && typeof data.hooks === 'object' && !Array.isArray(data.hooks) ? data.hooks : {};
  for (const blocks of Object.values(hooks)) for (const block of Array.isArray(blocks) ? blocks : [])
    for (const h of block && Array.isArray(block.hooks) ? block.hooks : []) if (h && typeof h.command === 'string') for (const n of twinNames(h.command)) out.add(n);
  return out;
}
// THE PLUGIN SWITCH-OFF (SYS-01b; a side agent's note, the user's design of 2026-11-03): `enabledPlugins` holding the core
// `alfred-code@<key>` at false - or a file that enabled it no longer enabling it, since a dropped key loads nothing
// (docs/plugin-cli-evidence.md S29) - stands EVERY Alfred Code guard down from the next session, wider than any off-list
// entry; so do `claude plugin disable|uninstall|remove|rm` of the core and `disable --all` (pluginCliOff, guard-config-protection-landed.mts). The same ask.
// A reinstall of the core, or an enable after a disable, later in the same command is no switch-off (the
// update notes' same-version re-release). Ceilings: a scoped `claude plugin marketplace remove` of the core's marketplace,
// and a dropped key on a route that cannot parse the file it leaves (a fragment, a shell write by name).
export const isCoreId = (k: unknown): boolean => (String(k).split('@')[0] as string).toLowerCase() === CORE_PLUGIN;
// Mode commands v2: auto-run is the user's typed word, so a write that leaves the variable at 1 is never the model's.
export const AUTO_RUN_KEY = layout?.AUTO_RUN_KEY || 'ALFRED_CODE_AUTO_RUN';
const AUTO_RUN_RE = new RegExp(`${AUTO_RUN_KEY}["'\\\\\\]\\s]*[:=]\\s*["']?1(?![\\w.])`);
// Who answers under auto-run is the user's typed word too. A text is read for the value it gives the key, '?' where it names it with none.
export const PRESENCE_KEY = layout?.AUTO_RUN_PRESENCE_KEY || 'ALFRED_CODE_AUTO_RUN_PRESENCE';
const PRESENCE_RE = new RegExp(`${PRESENCE_KEY}["'\\\\\\]\\s]*[:=]\\s*["']?([\\w-]+)`);
const namedPresence = (text: string): string | undefined => PRESENCE_RE.exec(text)?.[1] ?? (text.includes(PRESENCE_KEY) ? '?' : undefined);
// What a settings text switches off - { off: the protective guards its csv names, all: disableAllHooks is true, twins: the
// guarded hooks it wires a copied twin of, core: enabledPlugins holds the core at false, coreOn / coreOff: the core keys it holds at
// true and at false, autoRun: the variable is at 1, allow / allowEnv: the outside folders it lists, allowNamed: always false, since a parse says what the list holds } - read as JSON (a BOM, comments and trailing commas forgiven), or null when it is no object.
export function offState(text: unknown): SettingsState | null {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  let data = null;
  for (const t of [src, stripJsonc(src)]) { try { data = JSON.parse(t); break; } catch { data = null; } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const env = data.env && typeof data.env === 'object' && !Array.isArray(data.env) ? data.env : {};
  const csv = offListText(env);
  const enabled = data[ENABLED_PLUGINS_KEY];
  const plugins = enabled && typeof enabled === 'object' && !Array.isArray(enabled) ? enabled : {};
  const coreKeys = Object.keys(plugins).filter(isCoreId);
  return { off: new Set(csv.split(',').map(offEntry).filter((n) => PROTECTIVE_GUARDS.includes(n))), all: data[DISABLE_ALL_KEY] === true, twins: wiredTwins(data),
    core: coreKeys.some((k) => plugins[k] === false), coreOn: new Set(coreKeys.filter((k) => plugins[k] === true)), coreOff: new Set(coreKeys.filter((k) => plugins[k] === false)),
    autoRun: env[AUTO_RUN_KEY] != null && String(env[AUTO_RUN_KEY]).trim() === '1', presence: String(env[PRESENCE_KEY] ?? '').trim(), allow: keyAllowOf(data), allowEnv: envAllowOf(env), allowNamed: false };
}
// The key's array of strings, each trimmed - what a variables.json lists. A value that is no array holds nothing the reader would open.
function keyAllowOf(data: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  const listed = data[ALLOW_KEY];
  if (Array.isArray(listed)) for (const e of listed) if (typeof e === 'string' && e.trim()) out.add(e.trim());
  return out;
}
// The env variable's entries, split on the path delimiter as the guard reads it, each trimmed - what a settings file's env lists.
function envAllowOf(env: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  const envKeys = Object.keys(env).filter((k) => (process.platform === 'win32' ? k.toUpperCase() === ALLOW_ENV : k === ALLOW_ENV));
  for (const k of envKeys) for (const e of String(env[k] == null ? '' : env[k]).split(path.delimiter)) if (e.trim()) out.add(e.trim());
  return out;
}
// A text that is no settings object (a fragment, a command, a script) by what it names: a guard's name as a word,
// `disableAllHooks` unless set false, a guarded hook's path under `.claude/hooks/`, and the core's key named false. What
// it enables is unknown (`coreOn` undefined), so a dropped key is never read from it.
function namedState(text: unknown): State {
  const s = String(text || '');
  return { off: new Set(PROTECTIVE_GUARDS.filter((n) => new RegExp(`(?<![\\w-])${n}(?:\\.js)?(?![\\w-])`, 'i').test(s))),
    all: s.includes(DISABLE_ALL_KEY) && !new RegExp(`${DISABLE_ALL_KEY}["'\\\\\\s]*[:=]\\s*["']?false\\b`, 'i').test(s)
      // a script's own spelling (`d['disableAllHooks']=False`, `$j.disableAllHooks = $false`) counts where each naming of the key sets it false, the value ending right there (`False or True` is no false)
      && s.replace(new RegExp(`${DISABLE_ALL_KEY}["'\\\\\\]\\s]*[:=]\\s*["'$]?false\\b(?=["']?[ \\t]*(?:$|[;,)\\]}\\r\\n]))`, 'gi'), '').includes(DISABLE_ALL_KEY),
    twins: twinNames(s), core: CORE_FALSE_RE.test(s), coreOn: undefined, autoRun: AUTO_RUN_RE.test(s), presence: namedPresence(s), allow: new Set(), allowEnv: new Set(), allowNamed: ALLOW_NAMED.test(s) };
}
export const NOTHING_OFF: State = { off: new Set(), all: false, twins: new Set(), core: false, coreOn: new Set(), autoRun: false, presence: '', allow: new Set(), allowEnv: new Set(), allowNamed: false };
export const stateOf = (text: unknown): State => (text == null ? NOTHING_OFF : offState(text) || namedState(text));
// The state of a file's WHOLE new text (a Write, an applied Edit, a copy's source): a text that is no settings object -
// empty, or JSON Claude Code cannot load - enables no plugin, so a core key it held is dropped.
export const wholeState = (text: unknown): State => {
  if (text == null) return NOTHING_OFF;
  const read = offState(text);
  if (read) return read;
  const named = namedState(text);
  return { ...named, presence: named.presence ?? '', coreOn: new Set() };
};
export const merged = (states: State[]): State => {
  const known = states.filter((s) => s.coreOn);
  return { off: new Set(states.flatMap((s) => [...s.off])), all: states.some((s) => s.all), twins: new Set(states.flatMap((s) => [...s.twins])),
    core: states.some((s) => s.core), coreOn: known.length ? new Set(known.flatMap((s) => [...(s.coreOn as Set<string>)])) : undefined,
    autoRun: states.some((s) => s.autoRun), presence: states.map((s) => s.presence).filter((word) => word !== undefined).at(-1), allow: new Set(states.flatMap((s) => [...s.allow])), allowEnv: new Set(states.flatMap((s) => [...s.allowEnv])), allowNamed: states.some((s) => s.allowNamed) };
};
// A presence word set or changed, or one removed from under a `present` that auto-run keeps: the run would answer as the clock does.
const presenceTurned = (before: State, after: State): boolean => after.presence !== undefined && after.presence !== (before.presence ?? '')
  && (after.presence !== '' || (before.presence === 'present' && after.autoRun));
const switchOffOf = (file: WatchedFile, before: State, after: State): Hit | null => {
  const added = [...after.off].filter((n) => !before.off.has(n));
  const twins = [...after.twins].filter((n) => !before.twins.has(n));
  const core = (after.core && !before.core) || Boolean(before.coreOn && before.coreOn.size && after.coreOn && !after.coreOn.size);
  if (after.autoRun && !before.autoRun) return { ...file, added, twins, all: false, core: false, autoRun: true };
  if (presenceTurned(before, after)) return { ...file, added, twins, all: false, core: false, presence: true };
  return added.length || twins.length || (after.all && !before.all) || core ? { ...file, added, twins, all: after.all && !before.all, core } : null;
};
// A write that grows the outside allow list: the entries it adds, or - where the text names the list and no parse says what it holds - an unread hit. An empty
// `allowAdded` marks the unread hit for the denial's wording.
const allowGrowth = (file: WatchedFile, before: State, after: State): Hit | null => {
  // each file kind is judged on the list its reader reads: the key in a variables.json, the env variable in a settings file
  const [was, now] = file.kind === 'variables' ? [before.allow, after.allow] : [before.allowEnv, after.allowEnv];
  const allowAdded = [...now].filter((e) => !was.has(e));
  if (allowAdded.length) return { ...file, added: [], twins: [], all: false, allowAdded };
  if (after.allowNamed && after.allow.size === 0 && after.allowEnv.size === 0) return { ...file, added: [], twins: [], all: false, allowAdded: [], unread: `a write naming ${ALLOW_KEY} whose entries this hook cannot read` };
  return null;
};
// A variables.json is judged on the allow list alone; a settings file on its switch-offs first, then the list.
export const switchedOff = (file: WatchedFile, before: State, after: State): Hit | null =>
  (file.kind === 'variables' ? allowGrowth(file, before, after) : switchOffOf(file, before, after) || allowGrowth(file, before, after));
// The plugin route is live when this run is the plugin's copy (Claude Code sets CLAUDE_PLUGIN_ROOT for a plugin hook) and
// not the project's own copy under an inherited root - hook-prelude.mts yieldToCopiedTwin's test.
const pluginLive = () => Boolean(process.env.CLAUDE_PLUGIN_ROOT) && foldCase(real(import.meta.dirname)) !== foldCase(real(guardConfigProtectionState.HOOKS_DIR));
// The guarded hook a path is a copied twin of, as { abs, shown, name, twinFile } - only while the plugin route is live:
// on the copy route that file IS the guard, and the installer writes it.
export function twinAt(abs: string): Hit | null {
  if (!pluginLive()) return null;
  const r = real(abs);
  if (foldCase(path.dirname(r)) !== foldCase(real(guardConfigProtectionState.HOOKS_DIR))) return null;
  const m = /^(.+)\.js$/i.exec(path.basename(r));
  const name = m ? (m[1] as string).toLowerCase() : '';
  return TWIN_GUARDED.includes(name) ? { abs: r, shown: shownAs(r), added: [], twins: [], all: false, twinFile: name } : null;
}
export function guardOffFile(given?: ToolInput): Hit | null {
  const ti = given || guardConfigProtectionState.payload.tool_input || {};
  const target = ti.file_path || ti.notebook_path;
  if (typeof target !== 'string' || !target) return null;
  const twin = twinAt(resolveIn(target));
  if (twin) return twin;
  const file = settingsAt(resolveIn(target));
  if (!file) return null;
  const beforeText = readOr(file.abs);
  const before = stateOf(beforeText);
  if (typeof ti.content === 'string') return switchedOff(file, before, wholeState(ti.content));
  if (typeof ti.new_source === 'string') return switchedOff(file, before, namedState(ti.new_source));
  const change = beforeText == null ? null : appliedChange(ti, file.abs);
  if (change && change.applied) return switchedOff(file, before, wholeState(change.after));
  // An edit Claude Code may still apply another way (its quote normalisation): judged on what it adds, by name.
  const edits: Edit[] = Array.isArray(ti.edits) ? ti.edits : [ti];
  return switchedOff(file, before, namedState(edits.map((e) => (e && typeof e.new_string === 'string' ? e.new_string : '')).join('\n')));
}
// An append_file's verdict: the settings file's current text plus `content`, judged as the Write of that whole text. A file
// that does not exist yet has no current text (the append creates it); one that EXISTS but cannot be read (a mode, an ACL)
// has text this hook does not know, so judging `content` alone would pass a guard name the two halves complete: that asks,
// as every other write whose result this hook cannot read does. A file that is no settings file keeps its own text unread.
export function guardOffAppend(abs: string, content: string): Hit | null {
  const file = settingsAt(abs);
  let current = '';
  if (file) {
    try { current = fs.readFileSync(file.abs, 'utf8'); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return { ...file, added: [], twins: [], all: false, unread: 'an append to a settings file whose current text this hook cannot read' };
    }
  }
  return guardOffFile({ file_path: abs, content: current + content });
}
// What a shell write can carry into a file: each JSON object it holds (a heredoc body, a quoted literal) read as settings,
// each existing file it names (a copy's source, a script - at most CARRIED_FILES_MAX, CARRIED_FILE_MAX bytes each; never a settings file itself) read as
// settings or by name, and the rest of its text by name.
export function carriedState(command: string, scan: Scan): State {
  const states: State[] = [];
  let text = command;
  const blank = (a: number, b: number) => { text = text.slice(0, a) + text.slice(a, b).replace(/[^\n]/g, ' ') + text.slice(b); };
  let docs: Array<{ bodyStart: number, bodyEnd: number }> = [];
  try { docs = reader().heredocsOf(command); } catch { docs = []; }
  for (const h of docs) {
    const st = offState(command.slice(h.bodyStart, h.bodyEnd));
    if (st) { states.push(st); blank(h.bodyStart, h.bodyEnd); }
  }
  let spans: Array<[number, number]> = [];
  try { spans = reader().quotedSpans(reader().blankHeredocs(command)); } catch { spans = []; }
  for (const [a, b] of spans) {
    const inner = command.slice(a + 1, b - 1);
    if (!/^\s*\{/.test(inner)) continue;
    const st = offState(command[a] === '"' ? inner.replace(/\\(["\\$`])/g, '$1') : inner);
    if (st) { states.push(st); blank(a, b); }
  }
  const norm = (t: string) => guardConfigProtectionState.nativePath(reader().unquote(t));
  let read = 0;
  for (const m of reader().blankHeredocs(text).matchAll(/'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|<>()]+/g)) {
    if (read >= CARRIED_FILES_MAX) break;
    const word = reader().unquote(m[0]);
    if (!word || /^-/.test(word) || /[$`*?]/.test(word)) continue;
    let anchor = guardConfigProtectionState.CWD;
    try { anchor = reader().anchorAt(scan.cds, m.index, guardConfigProtectionState.CWD, norm) || guardConfigProtectionState.CWD; } catch { anchor = guardConfigProtectionState.CWD; }
    const abs = path.resolve(anchor, guardConfigProtectionState.nativePath(word.replace(/^~(?=[\\/])/, guardConfigProtectionState.HOME_DIR || '~')));
    let st = null;
    try { st = fs.statSync(abs); } catch { st = null; }
    if (!st || !st.isFile() || st.size > CARRIED_FILE_MAX || settingsAt(abs)) continue;
    read += 1;
    states.push(stateOf(readOr(abs)));
  }
  states.push(namedState(text));
  // what the command makes of these is unknown (a jq filter, a sponge, a concatenation), so no state here says which core
  // keys the file will hold: no dropped-key read (the fresh review of 2026-11-03: any JSON file word read as 'drops it')
  return { ...merged(states), coreOn: undefined };
}
export const isDirAt = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
// The watched paths a landing is compared with: [{ w (folded real path), at (the real path), kind: 'settings' | 'variables' | 'twin' }].
export function watchList(): Array<{ w: string, at: string, kind: string }> {
  settingsAt(guardConfigProtectionState.ROOT);
  const watched = guardConfigProtectionState.watched as Watched;
  const list: Array<{ w: string, at: string, kind: string }> = [...watched.files.keys()].map((w) => ({ w, at: watched.reals.get(w) as string, kind: watched.listFiles.has(w) ? 'variables' : 'settings' }));
  if (pluginLive()) for (const n of TWIN_GUARDED) { const at = real(path.join(guardConfigProtectionState.HOOKS_DIR, `${n}.js`)); list.push({ w: foldCase(at), at, kind: 'twin' }); }
  return list;
}
// ---- A JUDGE THAT THROWS (fail closed) ------------------------------------------------------------------------------------------
// Every name a judge above keys on, built from that judge's own constant: the off-list key (its bare suffix too), each protective guard as
// namedState reads it, disableAllHooks, enabledPlugins, the core's key named false, the auto-run key, a copied twin's hook path,
// `claude plugin(s) disable|uninstall|remove|rm`, the names of the files settingsAt watches and of the folders they sit in (`.claude`, the data root's folder: a
// copy, extract, move or removal of a folder lands or drops the files in it), every guard a copied twin can stand down, and the outside allow list's key, variable and file.
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordOf = (name: string): RegExp => new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`, 'i');
// The data root's folder name, as the layout engine spells it (an absolute data path gives its last segment); none where the engine is absent.
const DATA_FOLDER = (() => { try { return layout ? path.posix.basename(layout.dataRootOf().replace(/\\/g, '/')) : ''; } catch { return ''; } })();
const ALLOW_NAMES: readonly RegExp[] = [ALLOW_NAMED, ...(VARIABLES_NAME ? [new RegExp(escaped(VARIABLES_NAME), 'i')] : []), ...(DATA_FOLDER ? [wordOf(DATA_FOLDER)] : [])];
export const SWITCH_NAMES: readonly RegExp[] = [
  new RegExp(HOOKS_OFF_SUFFIX, 'i'),
  ...TWIN_GUARDED.map(wordOf),
  new RegExp(DISABLE_ALL_KEY), new RegExp(ENABLED_PLUGINS_KEY), new RegExp(CORE_FALSE_RE.source, 'i'), new RegExp(AUTO_RUN_KEY),
  new RegExp(TWIN_RE.source, 'i'),
  new RegExp(`\\bplugins?\\W+(?:${[...PLUGIN_OFF_VERBS].filter((verb) => verb !== PLUGIN_RM_VERB).join('|')})\\b`, 'i'),
  new RegExp(`\\bclaude\\S*\\s+plugins?\\s+(?:\\\\\\s+)?${PLUGIN_RM_VERB}\\b`, 'i'),
  ...Object.values(WATCHED_NAMES).map((n) => new RegExp(`(?<![\\w-])${escaped(n)}`, 'i')),
  wordOf(CLAUDE_DIR),
  ...ALLOW_NAMES,
];
// Every string a tool input holds, keys included, as the text the judges' own patterns read.
const stringsOf = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.push(k); stringsOf(v, out); }
  return out;
};
// The watched file a tool input names, by its real path (so a link to one counts), or null.
function namedFile(ti: Record<string, unknown>): WatchedFile | null {
  for (const field of ['file_path', 'notebook_path', 'path', 'source', 'destination']) {
    const target = ti[field];
    if (typeof target !== 'string' || !target) continue;
    try { const file = settingsAt(resolveIn(target)); if (file) return file; } catch { /* the state is not set */ }
  }
  return null;
}
// The one place a judge's failure is caught. A judge that throws leaves the call unjudged, so a call that names anything the judges watch asks, as a write whose
// content this hook cannot read does (`unread`); one that names none of them passes, since no judge reads such a call as a switch-off and asking on every throw would
// ask on every Write and shell command. The text of the call that cannot be read at all asks too.
export function judgeSwitch(payload: Payload, judge: () => Hit | null): Hit | null {
  try { return judge(); } catch { /* fall through to the name check */ }
  // `allowOnly`: the call names the outside allow list and nothing else, so the denial speaks of the list (an empty `allowAdded`, as an unread list write has) and not of a guard.
  const unread = (shown: string, named: string, allowOnly = false, kind?: WatchedFile['kind']): Hit => ({ abs: shown, shown, added: [], twins: [], all: false, ...(kind ? { kind } : {}), ...(allowOnly ? { allowAdded: [] } : {}), unread: `a call this hook could not judge, which names ${named}` });
  try {
    const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input as Record<string, unknown> : {};
    // The text as written, and for a shell tool as the shell reads it: the quotes of `sett''ings.json` and `"dis"able` are gone there.
    const texts = [stringsOf(input).join('\n')];
    if (shell && shell.isShellTool(payload.tool_name) && typeof input.command === 'string') texts.push(reader().shellWords(input.command).join(' '));
    const file = namedFile(input);
    const named = SWITCH_NAMES.flatMap((re) => { const m = texts.map((text) => re.exec(text)).find((x) => x !== null); return m ? [{ re, text: m[0] }] : []; });
    const allowOnly = named.every((n) => ALLOW_NAMES.includes(n.re)) && (!file || file.kind === 'variables');
    if (file) return unread(file.shown, file.shown, allowOnly, file.kind);
    return named[0] ? unread('the call', named[0].text, allowOnly) : null;
  } catch { return unread('the call', 'text this hook could not read'); }
}
// What an allow-list hit says the write does, after 'this write': it adds folders to the list its file kind names (both lists where the call names no file), or it is a
// call this hook could not judge - which lands a named file, or is itself the whole of what the hit names ('the call'), and is never said to land 'the call'.
export function allowAskLine(off: Hit): string {
  const key = off.kind === 'variables' ? ALLOW_KEY : off.kind === 'settings' ? ALLOW_ENV : `${ALLOW_KEY} or ${ALLOW_ENV}`;
  const added = off.allowAdded || [];
  if (off.untracks) return `stops git tracking ${off.shown}, which would let the folders it lists in ${key} open${added.length ? `: ${added.join(', ')}` : ', and this hook cannot read them'}`;
  if (added.length) return `adds ${added.join(', ')} to ${key} in ${off.shown}`;
  return `${off.shown === 'the call' ? 'is' : `lands ${off.shown} by`} ${off.unread}, so what it adds to ${key} is unknown`;
}
