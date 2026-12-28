// guard-cross-project-write-reads.mts - the exit of a block and THE READ HALF: the read zone, the hits a Read, Grep, Glob or shell call makes past the boundary, and the shell and database calls that read.
// Every value it reads is a field of the per-run cell (guard-cross-project-write-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { crossRead, crossReader, fold, hasReadHits, layout, layoutReader, resolveTarget } from './guard-cross-project-write-base.mts';
import { expandTilde, HOME, INTERPRETER_SHELL_FAMILY } from './guard-cross-project-write-helpers.mts';
import { inside, memFold, ownMemory, realish, sameRepoWorktree, sessionScratchAllowed, trustedMemoryFolder, workspaceTop } from './guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { DenyRoot, Payload, Prelude, ReadHit, ReadHitList } from './guard-cross-project-write-types.mts';
const require = createRequire(import.meta.url);

type ShellCmd = import('./shell-writes.mts').Cmd;
type TargetedCmd = ShellCmd & { redirs: Array<ShellCmd['redirs'][number] & { target: NonNullable<ShellCmd['redirs'][number]['target']> }> };
// B6 (session audit fixes): a `sqlite3` database and an interpreter's path argument past the workspace ask like a write.
export const SQLITE_VERB = /^sqlite3?$/;
export const INTERPRETER_VERB = /^(?:python[\d.]*|node|ruby|perl|bash|sh)$/;
const INTERPRETER_FAMILY = Object.freeze({ python: /^python/, node: /^node$/, ruby: /^ruby$/, perl: /^perl$/ });
const SYSTEM_TOOL_ROOTS = Object.freeze(['/usr', '/bin', '/sbin', '/opt', '/etc', '/dev', '/System', '/Library', '/Applications', '/private/etc']);
// The Windows system folders, named by the environment (L1-16): the compare folds case on win32, where a path's case is free.
const WINDOWS_SYSTEM_ROOT_ENV = Object.freeze(['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'SystemRoot', 'windir']);
export const SQLITE_WRITE_WHAT = 'a sqlite3 database';
export const INTERPRETER_PATH_WHAT = 'call on a path';
// The call as the away judge takes it: a read outside the workspace, or a program that gets an outside path.
function awayCall(kind: 'read' | 'program', hits: readonly string[]): import('./away-acts-types.mts').AwayCall {
  const state = guardCrossProjectWriteState;
  return {
    payload: state.payload, guard: 'guard-cross-project-write', kind,
    judge: (tools) => {
      const judge = require('./away-acts-reads.mts') as typeof import('./away-acts-reads.mts');
      const ctx = judge.readCtx(state.payload, state.ROOT, state.HOME_REAL, hits);
      return kind === 'read' ? judge.outsideRead(String(state.tool), state.input, state.SHELL_CWD, ctx, tools)
        : judge.programOutside(String(state.input.command ?? ''), state.SHELL_CWD, ctx, tools);
    },
  };
}
// A plain read of folders the approved lines of a plan open, whoever is there: every hit lies in one, and the read judge
// passes the call. A module that is not there or a throw leaves the ask.
function readOpened(hits: readonly ReadHit[] | null): boolean {
  try {
    const { planFolders } = require('./guard-cross-project-write-allow.mts') as typeof import('./guard-cross-project-write-allow.mts');
    const folders = hits?.length ? planFolders(['read', 'write']) : [];
    if (!folders.length) return false;
    const state = guardCrossProjectWriteState;
    const { under } = require('./away-acts-lands.mts') as typeof import('./away-acts-lands.mts');
    const { realAhead } = require('./away-acts-places.mts') as typeof import('./away-acts-places.mts');
    if (!(hits as readonly ReadHit[]).every((hit) => folders.some((folder) => under(realAhead(hit.path), folder)))) return false;
    const judge = require('./away-acts-reads.mts') as typeof import('./away-acts-reads.mts');
    const written = planFolders(['write']);
    const ctx = judge.readCtx(state.payload, state.ROOT, state.HOME_REAL, (hits as readonly ReadHit[]).map((hit) => hit.path));
    const { toolsUntil } = require('./away-acts-tools.mts') as typeof import('./away-acts-tools.mts');
    const { AWAY_BUDGET_MS } = require('./away-acts-constants.mts') as typeof import('./away-acts-constants.mts');
    const open = { ...ctx, opened: (file: string) => written.some((folder) => under(realAhead(file), folder)) };
    return judge.outsideRead(String(state.tool), state.input, state.SHELL_CWD, open, toolsUntil(performance.now() + AWAY_BUDGET_MS)).answer === 'pass';
  } catch { return false; }
}
// The judge of a harmless read while the user is away. A module that is not there, or a throw on the way in, leaves the ask as it was.
function clearedAway(kind: 'read' | 'program', hits: readonly ReadHit[] | null): boolean {
  if (kind === 'read' && readOpened(hits)) return true;
  let settle: typeof import('./away-acts.mts').settleAway;
  let call: Parameters<typeof settle>[0];
  try { settle = (require('./away-acts.mts') as typeof import('./away-acts.mts')).settleAway; call = awayCall(kind, (hits ?? []).map((hit) => hit.path)); }
  catch { return false; }
  return settle(call);
}
// A critical block that is the guard's own, not the plugin walk's.
const ownCritical = (cls: string): boolean => cls === 'critical' && !guardCrossProjectWriteState.PLUGIN_ONLY;
// The block of a program on a path is the one critical block the judge may answer; a plugin walk's blocks are not.
const aboutProgram = (cls: string, text: string): boolean => ownCritical(cls)
  && !String((global.BLOCK_DETAIL as { branch?: string } | undefined)?.branch ?? '').startsWith('plugin') && text.includes(INTERPRETER_PATH_WHAT);
let actTaken = false;
// The one command an approved plan's `Act:` line names, where the block is about a write of the shell or a program on a path.
function actOpened(input: Payload, cls: string, text: string): boolean {
  if (!ownCritical(cls) || input.tool_name !== 'Bash') return false;
  const branch = String((global.BLOCK_DETAIL as { branch?: string } | undefined)?.branch ?? '');
  if (branch !== 'shell-write' && !(aboutProgram(cls, text))) return false;
  try {
    const command = (input.tool_input as { command?: unknown }).command;
    return typeof command === 'string' && (require('./away-acts-plan.mts') as typeof import('./away-acts-plan.mts')).takeAct(input, command);
  } catch { return false; }
}
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
export function blockCall(input: Payload, cls: string, text: string, route?: string) {
  // The approved command's own reads are part of it: the command file judges them on the way out, so the word is kept.
  if (actOpened(input, cls, text)) { actTaken = true; guardCrossProjectWriteState.readHits = null; process.exit(0); }
  if (aboutProgram(cls, text) && clearedAway('program', guardCrossProjectWriteState.readHits)) process.exit(0);
  if (hasReadHits(guardCrossProjectWriteState.readHits)) { text = crossReader().joinRead(text, readPrompt(guardCrossProjectWriteState.readHits)); guardCrossProjectWriteState.readHits = null; }
  let code = 2;
  try { const p = (require('./hook-prelude.mts') as Prelude); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-cross-project-write', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
export function readHalfOff() {
  if (!crossRead || guardCrossProjectWriteState.PLUGIN_ONLY || guardCrossProjectWriteState.unsetRepo) return true;
  try { return Boolean((require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).partOff('guard-cross-project-write', 'read')); } catch { return false; }
}
const readBoundary = () => workspaceTop() || guardCrossProjectWriteState.ROOT;
// A path is the project's when it, or any folder on its way, resolves inside the boundary: judged AS WRITTEN first, so a
// `node_modules/<dep>` linked to a sibling stays the project's, then by its real path.
function reachesBoundary(abs: string, boundary: string): boolean {
  if (inside(abs, boundary)) return true;
  const { root: top } = path.parse(abs);
  let prefix = top;
  for (const part of abs.slice(top.length).split(path.sep).filter(Boolean)) {
    prefix = path.join(prefix, part);
    if (inside(prefix, boundary)) return true;
  }
  return false;
}
export function workspaceRoots(): string[] {
  if (guardCrossProjectWriteState.workspaceRootList) return guardCrossProjectWriteState.workspaceRootList;
  guardCrossProjectWriteState.workspaceRootList = [guardCrossProjectWriteState.ROOT];
  // hoisted: a throw part-way through the chain keeps the members read so far, so their unreadable-settings ask stands
  let queue: string[] = [guardCrossProjectWriteState.ROOT];
  try {
    if (!layout || !layout.workspaceOn({ env: process.env, projectRoot: guardCrossProjectWriteState.ROOT })) return guardCrossProjectWriteState.workspaceRootList;
    const files = require('./workspace-file.mts') as typeof import('./workspace-file.mts');
    queue = [guardCrossProjectWriteState.ROOT, ...layout.workspaceChain(layout.chainProjectOf(guardCrossProjectWriteState.ROOT)).members.map((m) => m.root)];
    const seen = new Set(queue.map((r) => fold(realish(r))));
    for (let i = 0; i < queue.length && queue.length < 64; i++) {
      const read = files.readRecord(path.join((queue[i] as string), ...layout.dataRootOf((queue[i] as string)).split('/')));
      if (read.state !== 'ok') continue;
      for (const child of files.viewOf(read.record).children) {
        const dir = realish(path.join((queue[i] as string), ...child.split('/')));
        if (!seen.has(fold(dir))) { seen.add(fold(dir)); queue.push(dir); }
      }
    }
    guardCrossProjectWriteState.workspaceRootList = [...new Set([guardCrossProjectWriteState.ROOT, ...queue])];
  } catch { guardCrossProjectWriteState.workspaceRootList = [...new Set([guardCrossProjectWriteState.ROOT, ...queue])]; }
  return guardCrossProjectWriteState.workspaceRootList;
}
// The session's own folder under an account's `projects/`, named by the payload's transcript: a session launched in a linked
// worktree or a subfolder keeps its transcript and tool-results under the launch folder's key, not the project's. Only a
// transcript that sits directly in `<account dir>/projects/<key>/` names one.
function transcriptProjectKey() {
  if (!guardCrossProjectWriteState.TRANSCRIPT) return null;
  const folder = path.dirname(guardCrossProjectWriteState.TRANSCRIPT);
  const parent = path.dirname(folder);
  return guardCrossProjectWriteState.CONFIG_DIRS.some((account) => fold(path.join(account, 'projects')) === fold(parent)) ? path.basename(folder) : null;
}
function ownMemoryKeys(): Set<string> {
  if (guardCrossProjectWriteState.memoryKeyList) return guardCrossProjectWriteState.memoryKeyList;
  guardCrossProjectWriteState.memoryKeyList = new Set();
  const named = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if (named) guardCrossProjectWriteState.memoryKeyList.add(memFold(named));
  const launchKey = transcriptProjectKey();
  if (launchKey) guardCrossProjectWriteState.memoryKeyList.add(memFold(launchKey));
  try {
    for (const root of workspaceRoots())
      for (const dir of [...layoutReader().memoryDirsOf(root), ...layoutReader().defaultMemoryDirs(root)]) guardCrossProjectWriteState.memoryKeyList.add(memFold(path.basename(path.dirname(dir))));
  } catch { /* no layout reader: the keys read so far */ }
  return guardCrossProjectWriteState.memoryKeyList;
}
// The memory folder the user's own settings name under HOME (the write half's ownMemory refuses only a folder that holds the project or is HOME or above): the read half
// opens it when it is not HOME and holds neither this project nor a member.
function trustedReadMemory(t: string): boolean {
  const dir = trustedMemoryFolder();
  if (dir === null || !inside(dir, guardCrossProjectWriteState.HOME_REAL) || fold(dir) === fold(guardCrossProjectWriteState.HOME_REAL)) return false;
  try { return !workspaceRoots().some((r) => inside(r, dir)) && inside(t, dir); } catch { return false; }
}
// A granted folder that holds the home folder, or an account dir's `projects/`, opens nothing (and asks about nothing: denyRoots uses it too).
const grantOpens = (d: string): boolean => !inside(guardCrossProjectWriteState.HOME_REAL, d) && !guardCrossProjectWriteState.CONFIG_DIRS.some((c) => inside(path.join(c, 'projects'), d));
function grantedDirs(): string[] {
  if (guardCrossProjectWriteState.grantedDirList) return guardCrossProjectWriteState.grantedDirList;
  guardCrossProjectWriteState.grantedDirList = [];
  try {
    if (layout && typeof layout.trustedAdditionalDirs === 'function')
      guardCrossProjectWriteState.grantedDirList = layout.trustedAdditionalDirs(guardCrossProjectWriteState.ROOT).map(realish).filter(grantOpens);
  } catch { /* fail closed: nothing opened */ }
  return guardCrossProjectWriteState.grantedDirList;
}
// ITEM 9 - the folders an `Edit(...)` deny rule names, read from the three files Claude Code reads for them: the project's
// settings.local.json and settings.json, and the account's settings.json. The rule stops only Claude's edit tools, so a shell
// copy or move there needs its own ask (the command module's `denyAsk`). The rule's one shape is the installer's
// (`workspace-access.mts editDenyRule`): `Edit(/<posix path>/**)`, written `Edit(//<path>/**)` for an absolute one, and on
// Windows `/c/...` for `C:/...`. Each file is parsed with `parseJson` (a BOM stripped, garbage thrown) and never `readJson`, whose
// `{}` on garbage would read a broken file as 'no rule' and fail open. A file that is missing, empty or only whitespace holds no
// rule and is no failure; any other read or parse failure names the file in `unreadable` (the first one).
// A single-slash rule (`Edit(/src/**)`) is project-relative in Claude Code but is read here as the absolute folder `/src`, on purpose (spec item 9): an
// extra ask where a user meant the project's own `src`, never a missed one. The installer writes only the `//` form.
// Lazy up to the final `/**)`: the installer writes a path as given, and a folder name may hold a `)`.
const DENY_EDIT_RULE = /^Edit\((\/\/?.*?)\/\*\*\)$/;
const WINDOWS_DRIVE_POSIX = /^\/([A-Za-z])(\/.*)?$/;
const ABSOLUTE_RULE_PREFIX = '//';
const HOME_ENTRY = /^~([\\/]|$)/;
// The folder a rule path names, through realish: the guard compares real paths, and the installer writes a rule's path as given.
function denyRuleDir(ruleText: string): string {
  let posix = ruleText.startsWith(ABSOLUTE_RULE_PREFIX) ? ruleText.slice(1) : ruleText;
  if (process.platform === 'win32') posix = posix.replace(WINDOWS_DRIVE_POSIX, (_all, drive: string, rest: string | undefined) => `${drive.toUpperCase()}:${rest ?? '/'}`);
  return realish(guardCrossProjectWriteState.nativePath(posix));
}
export function denyRoots(projectDir: string, accountDir: string | null): { roots: DenyRoot[], granted: string[], unreadable: string | null } {
  const roots: DenyRoot[] = [];
  const granted: string[] = [];
  let unreadable: string | null = null;
  const files = [path.join(projectDir, '.claude', 'settings.local.json'), path.join(projectDir, '.claude', 'settings.json'), ...(accountDir ? [path.join(accountDir, 'settings.json')] : [])];
  for (const file of files) {
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') unreadable ??= file; continue; }
    if (!text.trim()) continue;
    let data: unknown;
    try { data = (require('./json-file.mts') as typeof import('./json-file.mts')).parseJson(text); }
    catch { unreadable ??= file; continue; }
    const permissions = data && typeof data === 'object' ? (data as { permissions?: unknown }).permissions : undefined;
    if (!permissions || typeof permissions !== 'object') continue;
    const { deny, additionalDirectories } = permissions as { deny?: unknown, additionalDirectories?: unknown };
    if (Array.isArray(deny)) {
      for (const rule of deny) {
        const named = typeof rule === 'string' ? DENY_EDIT_RULE.exec(rule.trim()) : null;
        if (named) roots.push({ rule: (rule as string).trim(), dir: denyRuleDir(named[1] as string), file });
      }
    }
    if (Array.isArray(additionalDirectories)) {
      // as layout-memory.mts trustedAdditionalDirs reads an entry: `~` is the home folder, else relative to the project
      for (const entry of additionalDirectories) {
        const value = typeof entry === 'string' ? entry.trim() : '';
        const dir = value ? realish(HOME_ENTRY.test(value) ? path.join(HOME, value.slice(1)) : path.resolve(projectDir, value)) : null;
        if (dir !== null && grantOpens(dir)) granted.push(dir);
      }
    }
  }
  return { roots, granted, unreadable };
}
// Whether a write to `t` lies where an unreadable settings file must make the guard ask: inside a workspace member's folder other
// than this project's, or a granted `permissions.additionalDirectories` folder - and under none of the guard's own allow roots
// (the session scratchpad, the OS temp dirs, Claude's memory folder), which pass as before.
export function denyScope(t: string, granted: readonly string[]): boolean {
  if (inside(t, guardCrossProjectWriteState.ROOT)) return false;
  if (guardCrossProjectWriteState.effectiveAllow.some((d) => inside(t, d)) || sessionScratchAllowed(t) || ownMemory(t)) return false;
  return workspaceRoots().some((r) => fold(r) !== fold(guardCrossProjectWriteState.ROOT) && inside(t, r)) || granted.some((g) => inside(t, g));
}
function foreignProjectFolder(t: string, account: string): boolean {
  const [first, key] = path.relative(account, t).split(path.sep);
  return memFold(first) === 'projects' && (!key || !ownMemoryKeys().has(memFold(key)));
}
// A LINK THAT LEADS OUT is judged where it leads, as if that path were typed: where it lands, when only the written path
// is inside the boundary; else null. A `node_modules` path, as written or as resolved (npm link, workspaces, a package
// store), stays as written, and so does a link nothing resolves (realish keeps the written path).
const NODE_MODULES = 'node_modules';
const throughModules = (file: string): boolean => fold(file).split(path.sep).includes(NODE_MODULES);
function linkedOut(abs: string): string | null {
  const t = realish(abs);
  if (fold(t) === fold(abs) || throughModules(abs) || throughModules(t)) return null;
  const boundary = readBoundary();
  return !inside(t, boundary) && !stackLink(abs, t) && reachesBoundary(abs, boundary) ? t : null;
}
// The stack's own skill and agent links: `.claude/<kind>/<name>` of this project leading to `.alfred/stack/<kind>/<name>`,
// wherever that store is (the installer leaves them with the workspace off), the home one through its own links too.
const STACK_KINDS: ReadonlySet<string> = new Set(['skills', 'agents']);
function stackLink(abs: string, t: string): boolean {
  const parts = abs.split(path.sep);
  const at = parts.lastIndexOf('.claude');
  const [kind, name] = [parts[at + 1] ?? '', parts[at + 2]];
  if (at < 1 || !STACK_KINDS.has(kind) || !name || fold(realish(parts.slice(0, at).join(path.sep))) !== fold(guardCrossProjectWriteState.ROOT)) return false;
  const lands = realish(parts.slice(0, at + 3).join(path.sep));
  const store = ['.alfred', 'stack', kind, name];
  return inside(t, lands) && (fold(lands).endsWith(fold(path.sep + store.join(path.sep))) || Boolean(HOME) && fold(lands) === fold(realish(path.join(HOME, ...store))));
}
const isLink = (abs: string): boolean => { try { return fs.lstatSync(abs).isSymbolicLink(); } catch { return false; } };
const keptInside = (abs: string, follow: boolean): boolean => !(follow && linkedOut(abs)) && reachesBoundary(abs, readBoundary());
function inReadZone(absAsWritten: string, follow = true): boolean {
  if (!guardCrossProjectWriteState.HOME_REAL) return false;
  const abs = resolveTarget(String(absAsWritten), guardCrossProjectWriteState.ROOT);
  const t = realish(abs);
  if (!inside(t, guardCrossProjectWriteState.HOME_REAL) || fold(t) === fold(guardCrossProjectWriteState.HOME_REAL)) return false;
  if (keptInside(abs, follow)) return false;
  const opened = guardCrossProjectWriteState.effectiveAllow.filter((d) => !guardCrossProjectWriteState.CONFIG_DIRS.some((c) => fold(c) === fold(d)));
  if (opened.some((d) => inside(t, d)) || sessionScratchAllowed(t)) return false;
  // The running plugin's own folder (CLAUDE_PLUGIN_ROOT, a `--plugin-dir` under HOME included) is read-only open, unless it holds the home folder.
  if (guardCrossProjectWriteState.PLUGIN_ROOT && !inside(guardCrossProjectWriteState.HOME_REAL, guardCrossProjectWriteState.PLUGIN_ROOT) && inside(t, guardCrossProjectWriteState.PLUGIN_ROOT)) return false;
  // The tests that need no git and no settings file first; the worktree and memory checks only for a path still in the zone.
  const account = guardCrossProjectWriteState.CONFIG_DIRS.find((d) => inside(t, d));
  if (account ? !foreignProjectFolder(t, account) : crossReader().firstSegmentApart(path.relative(guardCrossProjectWriteState.HOME_REAL, t).split(path.sep), process.platform)) return false;
  return !(sameRepoWorktree(t) || ownMemory(t) || trustedReadMemory(t) || (!account && grantedDirs().some((d) => inside(t, d))));
}
// macOS keeps a person's own apps in ~/Applications, and a tool's command (/usr/local/bin/docker) links into one: a file inside a
// `<name>.app` there is an installed program, as under /Applications. For a read alone - toolOwnedPath keeps inReadZone's answer.
function userAppFile(absAsWritten: string): boolean {
  if (process.platform !== 'darwin' || !guardCrossProjectWriteState.HOME_REAL) return false;
  const t = realish(resolveTarget(String(absAsWritten), guardCrossProjectWriteState.ROOT));
  const apps = path.join(guardCrossProjectWriteState.HOME_REAL, 'Applications');
  if (!inside(t, apps)) return false;
  const [app, ...rest] = path.relative(apps, t).split(path.sep);
  return /\.app$/i.test(app || '') && rest.length > 0;
}
const readsProject = (abs: string, follow = true): boolean => inReadZone(abs, follow) && !userAppFile(abs);
// HOME or any folder above it, or a folder that holds an account dir's `projects/` (the account dir itself, or a folder
// above it under HOME): a search from there reaches every other project's memory.
function searchRootInZone(abs: string, follow = true): boolean {
  if (!guardCrossProjectWriteState.HOME_REAL) return false;
  const resolved = resolveTarget(String(abs), guardCrossProjectWriteState.ROOT);
  const real = realish(resolved);
  const reachesProjects = (account: string) => inside(path.join(account, 'projects'), real) && (fold(real) === fold(account) || inside(real, guardCrossProjectWriteState.HOME_REAL));
  return (inside(guardCrossProjectWriteState.HOME_REAL, real) || guardCrossProjectWriteState.CONFIG_DIRS.some(reachesProjects)) && !keptInside(resolved, follow);
}
const readWord = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
// What a Read, Grep or Glob reaches: [{ tool, path, search }] for each root past the boundary. Grep and Glob search from
// `path`, else the working directory; a Glob pattern that leads with a path adds its fixed prefix.
export function readHitsOf(): ReadHit[] {
  const roots: string[] = [];
  if (guardCrossProjectWriteState.tool === 'Read') {
    const file = readWord(guardCrossProjectWriteState.input.file_path);
    if (file) roots.push(resolveTarget(expandTilde(file), guardCrossProjectWriteState.ROOT));
  } else {
    const dir = readWord(guardCrossProjectWriteState.input.path);
    roots.push(resolveTarget(dir ? expandTilde(dir) : guardCrossProjectWriteState.SHELL_CWD, guardCrossProjectWriteState.SHELL_CWD));
    const pattern = guardCrossProjectWriteState.tool === 'Glob' ? readWord(guardCrossProjectWriteState.input.pattern) : null;
    const prefix = pattern ? crossReader().globPrefix(pattern) : '';
    if (prefix) roots.push(resolveTarget(expandTilde(prefix), roots[0]));
  }
  const hits: ReadHit[] = [];
  for (const abs of new Set(roots)) {
    const search = guardCrossProjectWriteState.tool !== 'Read' && searchRootInZone(abs);
    const lands = linkedOut(abs);
    if (search || readsProject(abs)) hits.push({ tool: guardCrossProjectWriteState.tool, path: abs, search, ...(lands ? { lands } : {}) });
  }
  return hits;
}
// The prompt for what was read: the verdict of the read half, for the user and the model.
const readPrompt = (hits: ReadHitList): string => crossReader().readText(hits, { boundary: readBoundary(), homes: [HOME, guardCrossProjectWriteState.HOME_REAL], seat: guardCrossProjectWriteState.SEAT, platform: process.platform });
// One ask for the hits: the block row names the branch and the basenames, never a content.
export function askRead(hits: ReadHitList) {
  if (actTaken) return;
  // A pass returns, so the caller's judging of the rest of the call goes on.
  if (clearedAway('read', hits)) { guardCrossProjectWriteState.readHits = null; return; }
  const { READ_BRANCH, READ_PATHS_SHOWN } = crossReader();
  global.BLOCK_DETAIL = { branch: hits.some((h) => h.search) ? READ_BRANCH.search : READ_BRANCH.read, names: hits.slice(0, READ_PATHS_SHOWN).map((h) => path.basename(h.path)) };
  blockCall(guardCrossProjectWriteState.payload, 'routine', readPrompt(hits));
}
// THE READ HALF on the shell route (the judging is cross-read.mts `shellReadHits`): the units are the command itself and each
// script it carries - a heredoc or here-string into a shell, a `-c` string, a piped-in script, a script file - down to the
// depth the shared reader scans (`SCAN_LIMITS.depth`, cross-read.mts `scriptUnits`: at most eight scripts, each once) - and the
// bodies a runtime is handed. All come from the command file's one scan (shell-writes.mts `scanShell`: `cmds`, `carried` with the
// `carried` and `runtimes` of each, `runtimes`), so no script file is read, parsed or charged to the scan budget a second time.
export function shellReadHits() {
  const max = crossReader().SHELL_SCRIPTS_MAX;
  // shell-writes.mts types a redirect's target as null while it builds one and pushes the redirect only once the target is set; cross-read.mts reads every target.
  const targeted = (cmds: ShellCmd[]): cmds is TargetedCmd[] => cmds.every((cmd) => cmd.redirs.every((redir) => redir.target !== null));
  const readable = (cmds: ShellCmd[]): TargetedCmd[] => { if (!targeted(cmds)) throw new TypeError('a redirect with no target'); return cmds; };
  const textsOf = (runtimes: { body?: unknown, index: number }[] | null | undefined) => (runtimes || []).slice(0, max).map((s) => ({ text: String(s.body), index: s.index }));
  const top = { cmds: readable(guardCrossProjectWriteState.scan.cmds || []), expandVars: guardCrossProjectWriteState.scan.expandVars, anchorAt: (index: number) => guardCrossProjectWriteState.anchorAt(index) ?? undefined, texts: textsOf(guardCrossProjectWriteState.scan.runtimes), carried: guardCrossProjectWriteState.scan.carried };
  const childOf = (parent: typeof top, entry: NonNullable<typeof guardCrossProjectWriteState.scan.carried>[number]) => {
    const start = parent.anchorAt(Math.floor(entry.at)) || guardCrossProjectWriteState.SHELL_CWD;
    return {
      cmds: readable(entry.cmds), expandVars: entry.expandVars, anchorAt: (index: number) => guardCrossProjectWriteState.shell.anchorAt(entry.cds, index, start, guardCrossProjectWriteState.anchorNorm) ?? undefined,
      texts: textsOf(entry.runtimes), carried: entry.carried, key: entry.path ? `${entry.path}\0${start}` : null,
    };
  };
  const units = crossReader().scriptUnits(top, childOf);
  return crossReader().shellReadHits(units, {
    dequote: guardCrossProjectWriteState.shell.dequote, isVar: guardCrossProjectWriteState.isVar, platform: process.platform, tool: guardCrossProjectWriteState.tool, root: guardCrossProjectWriteState.ROOT, cwd: guardCrossProjectWriteState.SHELL_CWD,
    resolve: (word, base, logical) => resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base, logical), exists: fs.existsSync, key: fold,
    inZone: readsProject, searchZone: searchRootInZone, isLink, linkedOut,
  });
}
// The words of an interpreter call that name an existing path, read from `cwd` where a word is relative. An option is no
// path and a value option of that interpreter (`-c`, `-e`: code) takes the next word; no script body is read. `exists` is
// injected so the decision stays a pure function.
export function interpreterPaths(argv: string[], cwd: string, valueOptions: Set<string> = new Set(), exists: (path: string) => boolean = fs.existsSync): string[] & { script?: string } {
  const paths = ([] as string[] & { script?: string });
  // L1-15 (r1): the filesystem root alone is no project path as the value of a flag (`--base=/`, `--base /`).
  const isRootValue = (word: string) => { const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), cwd); return path.parse(abs).root === abs; };
  for (let at = 0; at < argv.length; at++) {
    const word = (argv[at] as string);
    if (word.startsWith('-')) {
      // L1-15: `--db=<path>` names the path as `--db <path>` does; a value option of the interpreter (`--eval=code`) stays code.
      const split = word.match(/^(--[^=\s]+)=(.+)$/s);
      if (split && !valueOptions.has((split[1] as string)) && !isRootValue((split[2] as string)) && exists(resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde((split[2] as string))), cwd))) paths.push((split[2] as string));
      else if (valueOptions.has(word)) at++;
      continue;
    }
    if (at > 0 && (argv[at - 1] as string).startsWith('-') && word && isRootValue(word)) continue;
    if (word && paths.script === undefined) paths.script = word;
    if (word && exists(resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), cwd))) paths.push(word);
  }
  return paths;
}
// The words of an interpreter call the deny-rule ask judges, whether or not the path exists yet: a script creates its output, so a new file
// is the common shape. Every non-option word counts (denyAsk drops what lies inside the project, a project link followed, and asks only under
// a rule's folder, so a relative word after a `cd` out of the project is judged too), and so does the value of `--flag=value` and of an
// attached short flag (`-o<path>`). A value option of the interpreter (`-c`, `-e`: code) and its code are no path, as in interpreterPaths.
export function interpreterDenyWords(argv: string[], valueOptions: Set<string> = new Set()): string[] {
  const words: string[] = [];
  for (let at = 0; at < argv.length; at++) {
    const word = (argv[at] as string);
    if (word.startsWith('-')) {
      const split = word.match(/^(--[^=\s]+)=(.+)$/s);
      if (split && !valueOptions.has((split[1] as string))) words.push((split[2] as string));
      else if (valueOptions.has(word)) at++;
      // `-o<path>`: one dash, one letter, then the value; an attached value of a code option (`-c<code>`) is code
      else if (/^-[^-]/.test(word) && word.length > 2 && !valueOptions.has(word.slice(0, 2)) && /[\\/]/.test(word.slice(2))) words.push(word.slice(2));
      continue;
    }
    if (word) words.push(word);
  }
  return words;
}
export const interpreterFamily = (name: string) => (Object.keys(INTERPRETER_FAMILY) as (keyof typeof INTERPRETER_FAMILY)[]).find((family) => INTERPRETER_FAMILY[family].test(name)) || INTERPRETER_SHELL_FAMILY;
export function toolOwnedPath(abs: string): boolean {
  const t = realish(abs);
  if (process.platform !== 'win32' && SYSTEM_TOOL_ROOTS.some((root) => inside(t, root))) return true;
  // the folder as the disk spells it: an environment value may name it through a link or a Windows 8.3 short name (RUNNER~1)
  if (WINDOWS_SYSTEM_ROOT_ENV.some((name) => path.isAbsolute(process.env[name] || '') && inside(t, realish((process.env[name] as string))))) return true;
  return Boolean(crossRead && guardCrossProjectWriteState.HOME_REAL && inside(t, guardCrossProjectWriteState.HOME_REAL) && fold(t) !== fold(guardCrossProjectWriteState.HOME_REAL) && !inReadZone(t));
}
// The arguments a command word's own words carry, dequoted and expanded the way `judge` expands them.
type ScanCommand = NonNullable<typeof guardCrossProjectWriteState.scan.cmds>[number];
type ScanCandidate = ScanCommand['cands'][number];
export function argvOf(cmd: ScanCommand, cand: ScanCandidate, next: ScanCandidate | undefined): string[] {
  const own = cmd.words.slice(cand.at + 1, next ? next.at : cmd.words.length);
  return own.map((word: { raw: string, s: number }) => guardCrossProjectWriteState.scan.expandVars(guardCrossProjectWriteState.shell.dequote(word.raw), word.s));
}
// Whether the read half already asks about this path (a project-zone database or file): its prompt covers the call, so the
// write ask adds none. A hit a link put outside covers nothing: the write ask on that call stands beside it.
export function readAsked(word: string, index: number): boolean {
  const base = guardCrossProjectWriteState.anchorAt(index);
  if (!base || !guardCrossProjectWriteState.readHits || !guardCrossProjectWriteState.readHits.length) return false;
  const abs = resolveTarget(guardCrossProjectWriteState.nativePath(expandTilde(word)), base);
  return guardCrossProjectWriteState.readHits.some((hit) => !hit.lands && fold(realish(hit.path)) === fold(realish(abs)));
}
