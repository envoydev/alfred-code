#!/usr/bin/env node
// hud-statusline.js - claude-hud arrives CONFIGURED: /alfred-code:init's claude-hud item, made
// deterministic instead of a model walk through claude-hud's own setup (/claude-hud:hud from 0.15.0,
// /claude-hud:setup before).
//
//   node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]
//
// Two writes, both add-only, into the ACCOUNT dir (CLAUDE_CONFIG_DIR, else ~/.claude -
// the installer's rule, stamp-command.mts accountDir) - or, for the status line, into the project when claude-hud is
// installed for that project alone (2.2.0: an optional item at the scope the user chose; a project- or
// local-scope row naming `--project`, and no user-scope row): `<project>/.claude/settings.local.json`, since the
// command names this machine's node. claude-hud's own config.json is account-wide either way.
//   1. the settings file's `statusLine` - the command claude-hud 0.8.0's setup writes for a Node runtime: the
//      first `node` on PATH as found (setup's `command -v node`), in the bash sort -V form, its cache glob under
//      the plugins root (CLAUDE_CODE_PLUGIN_CACHE_DIR, else <account>/plugins) - on Windows too when Git Bash is
//      there, else the cmd.exe line and its launcher.
//      No statusLine: written. claude-hud's own line in a current shape: left as it is. claude-hud's
//      line in a stale shape (a pinned version path, the old PowerShell wrapper, a runtime that is
//      gone): its command refreshed, every other key kept. A line that is NOT claude-hud's: kept and
//      reported with claude-hud's own setup route for the cached version, never replaced and never given a
//      refresh interval. The node written is checked against the newest cached version's engines.node; a miss is said.
//   2. the claude-hud row of meta/plugin-settings.json (the Compact layout among it), through
//      plugin-settings-command.mts - after the statusLine, because the row's refresh interval needs that block.
// claude-hud not installed, or switched off by the user: one skip line, nothing written. An account
// settings.json that is not a JSON object: one blocked line, nothing written, exit 1. Before its first
// write the account settings.json is copied to settings.json.bak.<YYYYMMDD-HHMMSS>; a copy that fails
// writes nothing, exit 1. An unknown argument or a flag with no value: exit 2, nothing written - never
// a fallback to the environment's account.
//
// The shapes below are claude-hud 0.8.0's (commands/setup.md; MIT, Copyright (c) 2026 Jarrod Watts),
// kept byte for byte so a line /claude-hud:setup wrote reads as current here; the line written differs from 0.8.0's
// sort -V form only in its plugins root (SORT_V_ROOT), and claude-hud's own install takes any line naming it as its own.
// claude-hud 0.11 (0.11.2's scripts/setup.mjs `buildCommand`) writes a launcher line instead - the runtime and a copy of its
// statusline.mjs at <account>/plugins/claude-hud/ (POSIX), a statusline.cmd shim there (Git Bash), or the same cmd.exe
// line as 0.8.0 (PowerShell) - and those read as current too, so /alfred-code:init never rewrites a line claude-hud's
// own setup just wrote (audit 2026-10-14, PL7: two writers of one key, each undoing the other). Re-read on 0.12.0 (audit
// 2026-10-20b): scripts/setup.mjs and scripts/statusline.mjs are unchanged since 0.11.2, and dist/index.js still exports
// the `main` the launcher below calls; 0.12.1 leaves both scripts byte for byte. Re-read on 0.15.0 (audit 2026-11-03):
// setup.mjs and commands/ are gone - its `hud` skill runs install.mjs, whose three lines (POSIX launcher, Git Bash shim,
// PowerShell cmd.exe) are the 0.11 ones above; dist/index.js is a stub re-exporting hud.mjs's `main`, which runs itself
// when dist/index.js is the entry, so the sort -V line still renders; its launcher reads a moved plugins root (0.14.2).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
// R105 / M6: an external command starts through runtime.mts, the one Windows-safe spawn (a node.cmd shim resolves there).
import { spawnCommand } from './install/runtime.mts';
import { accountDir } from './install/stamp-command.mts';
import { parseJson, formatOf, stringifyLike } from './install/json-file.mts';
import { MOUNT_RE } from '../stack/hooks/shell-writes.mts';
import { planFor, applyTargets, backupOnce, report, readDoc } from './plugin-settings-command.mts';
// The plugins root (CLAUDE_CODE_PLUGIN_CACHE_DIR, else <account>/plugins) - one home, beside lsp-coverage.mts, its other reader.
import { pluginsRoot, movedRoot } from '../stack/skills/capture-preferences/scripts/plugins-root.mts';
const ENTRY_FILE = fileURLToPath(new URL('./hud-statusline.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

type Env = Record<string, string | undefined>;
type Exists = (file: string) => boolean;
type JsonObject = Record<string, unknown>;
type CatalogEntry = Parameters<typeof planFor>[0];
type PlannedTarget = ReturnType<typeof planFor>[number];
type SettingsRead = ReturnType<typeof readDoc>;
type BackupRun = NonNullable<Parameters<typeof backupOnce>[1]>;
type Platform = NodeJS.Platform;

// What the status line plan and its apply pass between them: the line a platform expects, the verdict on the line on disk,
// the claude-hud versions the account's cache holds, and the plan itself.
interface Launcher { file: string; wrapper: string }
interface Expected { shell: 'bash' | 'cmd'; command: string; launcher: Launcher | null; hudDir: string; rootMoved: boolean }
interface Classified { state: 'absent' | 'current' | 'stale' | 'foreign'; label?: string }
interface CachedVersion { version: string; dir: string }
type HudInstall = { ok: false; why: string } | { ok: true; scope: 'user' | 'project'; newest: CachedVersion };
interface RuntimeMiss { line: string; note: string }
interface StatusLinePlan extends Classified { command: string; launcher: Launcher | null }
interface PlanItem { state: string; detail: string | null; note?: string }
interface HudPlan
{
    configDir: string;
    platform: Platform;
    settingsFile: string;
    settings: SettingsRead;
    where: string;
    account: boolean;
    changes: number;
    install: HudInstall;
    error?: string;
    statusLine: StatusLinePlan;
    entry: CatalogEntry;
    writesLine: boolean;
    refreshesLauncher: boolean;
    writesLauncher: boolean;
    runtimeMiss: RuntimeMiss | null;
    targets: PlannedTarget[];
    item: PlanItem;
}
export interface PlanOptions
{
    configDir: string;
    project?: string | undefined;
    platform?: Platform;
    env?: Env;
    runtime?: string;
    exists?: Exists;
    cwd?: string;
    catalog?: JsonObject | null | undefined;
    runtimeVersion?: (runtime: string) => string | null;
    read?: (file: string) => string | Buffer;
}

const HUD = 'claude-hud';
const CATALOG = path.join(import.meta.dirname, '..', 'meta', 'plugin-settings.json');

// The Node shape for a bash-run status line (setup.md:199): the marketplace-aware cache glob, the
// newest version by `sort -V`, COLUMNS exported, `exec` with no second `bash -c` layer.
const SORT_V = 'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'{print $2}\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -1d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | sort -V | tail -1); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"';
// The form this script WRITES: SORT_V with the plugins root resolved the way Claude Code resolves it, so the line still
// finds the cache when CLAUDE_CODE_PLUGIN_CACHE_DIR moves it (code.claude.com/docs/en/plugins/loading, 'Find plugins on
// disk'); claude-hud's own launcher reads the variable the same way since 0.14.2. SORT_V itself is read, never written.
const SORT_V_ROOT = SORT_V.replace('"${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/', '"${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}"/cache/');
// What /claude-hud:setup itself writes on macOS / Linux (setup.md:185 node, :180 bun) - read as
// current there, never written here.
const AWK_NODE = 'bash -c \'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'"\'"\'{print $2}\'"\'"\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | awk -F/ \'"\'"\'{ print $(NF-1) "\\t" $(0) }\'"\'"\' | grep -E \'"\'"\'^[0-9]+\\.[0-9]+\\.[0-9]+[[:space:]]\'"\'"\' | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | tail -1 | cut -f2-); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"\'';
const AWK_BUN = AWK_NODE.replace('exec "{RUNTIME_PATH}" "', 'exec "{RUNTIME_PATH}" --env-file /dev/null "');
// Windows (setup.md:369, the cmd path per :375-377): the launcher below, through the absolute cmd.exe.
const CMD = '{CMD_PATH} /d /s /c ""{RUNTIME_PATH}" "{WRAPPER_PATH}""';
export const SHAPES = { sortV: SORT_V, sortVRoot: SORT_V_ROOT, awkNode: AWK_NODE, awkBun: AWK_BUN, cmd: CMD };
// The bash shapes whose cache glob ignores a moved plugins root: current only while nothing moves it.
const ROOT_BLIND = [SORT_V, AWK_NODE, AWK_BUN];
// claude-hud 0.11's own lines (setup.mjs buildCommand), read as current, never written here: POSIX quotes the runtime and
// the launcher in single quotes (a quote inside as '\''), Bun adding --env-file /dev/null; Git Bash runs the shim.
const LAUNCHER_POSIX_RE = /^'((?:[^']|'\\'')+)'( --env-file \/dev\/null)? '((?:[^']|'\\'')+)'$/;
const LAUNCHER_GITBASH = 'exec "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/claude-hud/statusline.cmd"';
const unquote = (word: string): string => word.split("'\\''").join("'");

// Every LAUNCHER text this repo has shipped, by the sha256 of its bytes (E-batch m2): a launcher on disk that matches one
// is ours and is rewritten with the current text when the line is written; any other bytes - claude-hud's own install
// copies its statusline.mjs to the same path - are kept. A change to LAUNCHER adds its sha here (a test holds it).
export const OWN_LAUNCHER_SHAS = new Set<string>([
    '60d6f88a5ea16e9111e25feadbc34f7d29ae21dfac7cf002c48998fb8ffc588e', // 1.0.0 - 3.6.0 (0b292803, 2026-09-25)
    '51ee0125f53fb40c7e28727918d80e4a13b7ccdaede6f153fe7fb0214117aaa9', // 3.7.0 on - a moved plugins root (1bfdc5a8, 2026-11-03)
]);
// The Windows launcher, `<account>/plugins/claude-hud/statusline.mjs` (setup.md:237-293), reading a moved plugins root
// as claude-hud 0.14.2's own scripts/statusline.mjs does.
export const LAUNCHER = String.raw`import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const envColumns = Number.parseInt(process.env.COLUMNS ?? '', 10);
const width = Number.isFinite(envColumns) && envColumns > 0 ? envColumns : 120;
process.env.COLUMNS = String(Math.max(1, width - 4));

const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
// CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins root, the cache in its cache/ folder.
const pluginsDir = (process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || '').trim() || path.join(claudeDir, 'plugins');
const cacheDir = path.join(pluginsDir, 'cache');

function versionParts(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value);
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const candidates = [];
try {
  for (const marketplace of fs.readdirSync(cacheDir, { withFileTypes: true })) {
    if (!marketplace.isDirectory()) continue;
    const pluginRoot = path.join(cacheDir, marketplace.name, 'claude-hud');
    let versions = [];
    try {
      versions = fs.readdirSync(pluginRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const version of versions) {
      if (!version.isDirectory()) continue;
      const parts = versionParts(version.name);
      if (!parts) continue;
      const dir = path.join(pluginRoot, version.name);
      if (fs.existsSync(path.join(dir, 'dist', 'index.js'))) {
        candidates.push({ dir, parts });
      }
    }
  }
} catch {
  process.exit(0);
}

candidates.sort((a, b) => compareVersions(a.parts, b.parts));
const latest = candidates.at(-1);
if (!latest) process.exit(0);

const hud = await import(pathToFileURL(path.join(latest.dir, 'dist', 'index.js')).href);
if (typeof hud.main === 'function') {
  await hud.main();
}`;

export const fill = (template: string, vars: Record<string, string>): string => template.replace(/\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\}/g, (m: string, k: string) => (k in vars ? vars[k] as string : m));
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A shape as a matcher: the placeholders become captures, everything else literal.
function shapeRe(template: string, source: string | undefined): RegExp
{
    const holes: Record<string, string> = { RUNTIME_PATH: '([^"]+)', SOURCE: escapeRe(source || ''), CMD_PATH: '([^"]*cmd\\.exe)', WRAPPER_PATH: '([^"]+)' };
    // Windows paths compare without case; the bash shapes byte for byte.
    return new RegExp(`^${escapeRe(template).replace(/\\\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\\\}/g, (m: string, k: string) => holes[k] as string)}$`, template === CMD ? 'i' : '');
}

// setup.md:478-485 - the label a statusLine that is not claude-hud's is reported under.
function sourceLabel(command: string): string
{
    if (command.includes('claude-pace')) return 'claude-pace';
    if (command.includes('cc-statusline') || command.includes('ccstatusline')) return 'cc-statusline';
    if (/statusline\.(sh|js|py)/.test(command)) return 'statusline script';
    return 'custom';
}

// The absolute cmd.exe (setup.md:375-376): SystemRoot's System32, else the bare name.
function cmdPath(env: Env, exists: Exists): string
{
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir || 'C:\\Windows';
    const abs = path.win32.join(root, 'System32', 'cmd.exe');
    return exists(abs) ? abs : 'cmd.exe';
}

// PATH's absolute entries, whatever the key's case (Windows spells it Path).
function pathDirs(env: Env, platform: Platform): string[]
{
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    return String((key && env[key]) || '').split(platform === 'win32' ? ';' : ':').filter((d) => d && pathApi.isAbsolute(d));
}

const isExecutable = (platform: Platform) => (file: string): boolean =>
{
    try
    {
        if (!fs.statSync(file).isFile()) return false;
        if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return true;
    }
    catch { return false; }
};

// The runtime setup writes: `command -v node` (setup.md:126, :130), `(Get-Command node).Source` on
// PowerShell (:217) - the first executable node on PATH AS FOUND. Never process.execPath's resolved
// binary: a Homebrew Cellar path or a version manager's target is gone after the next upgrade.
export function nodeOnPath(env: Env = process.env, platform: Platform = process.platform, runnable: Exists = isExecutable(platform)): string
{
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    const name = platform === 'win32' ? 'node.exe' : 'node';
    return pathDirs(env, platform).map((d) => pathApi.join(d, name)).find(runnable) || process.execPath;
}

// Windows: is there a Git Bash for Claude Code to run the status line through? claude-hud decides by
// the session shell (setup.md:98-111): a node child sees MSYSTEM, which Git for Windows exports (bash
// does not export OSTYPE). Else Claude Code's own lookup (code.claude.com troubleshoot-install and env-vars):
// CLAUDE_CODE_GIT_BASH_PATH when it names an existing bash / sh, the two Program Files installs,
// then bin\bash.exe of the git on PATH - skipping, as it does, a git in the launch folder (`cwd`), or
// below it in a path holding node_modules or a virtual-environment folder (.venv, env).
function gitBash(env: Env, exists: Exists, cwd: string = process.cwd()): boolean
{
    if (env.MSYSTEM || /^(msys|cygwin)/.test(env.OSTYPE || '')) return true;
    const pinned = env.CLAUDE_CODE_GIT_BASH_PATH;
    if (pinned && /^(bash|sh)(\.exe)?$/i.test(path.win32.basename(pinned)) && exists(pinned)) return true;
    if (['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'].some((b) => exists(b))) return true;
    const git = pathDirs(env, 'win32').map((d) => path.win32.join(d, 'git.exe')).find((g) => exists(g) && !projectGit(g, cwd));
    if (!git) return false;
    // cmd\git.exe or bin\git.exe sits one level under the install, mingw64\bin\git.exe two.
    const up = path.win32.dirname(path.win32.dirname(git));
    return [up, path.win32.dirname(up)].some((root) => exists(path.win32.join(root, 'bin', 'bash.exe')));
}

// A project's own git, which Claude Code will not run (troubleshoot-install): its folder IS the launch
// folder, or lies below it with node_modules / .venv / env among the path's folders.
function projectGit(git: string, cwd: string): boolean
{
    const norm = (p: string): string => path.win32.normalize(p).replace(/\\+$/, '').toLowerCase();
    const dir = norm(path.win32.dirname(git));
    const launch = norm(cwd);
    if (dir === launch) return true;
    return dir.startsWith(`${launch}\\`) && dir.split('\\').some((seg) => ['node_modules', '.venv', 'env'].includes(seg));
}

// What this platform's line should be: the bash form (POSIX, or Windows with Git Bash - forward slashes,
// which bash does not eat as escapes), else the cmd.exe line with `launcher`, the file it runs.
export function expected({ platform, configDir, runtime, env, exists, bash }: { platform: Platform; configDir: string; runtime: string; env: Env; exists: Exists; bash: boolean }): Expected
{
    // Where claude-hud 0.11's own setup puts its launcher (and, under Git Bash, its statusline.cmd shim).
    const hudDir = path.join(configDir, 'plugins', HUD);
    const rootMoved = Boolean(movedRoot(env || {}));
    if (platform !== 'win32' || bash)
    {
        const node = platform === 'win32' ? runtime.replace(/\\/g, '/') : runtime;
        return { shell: 'bash', command: fill(SORT_V_ROOT, { RUNTIME_PATH: node, SOURCE: 'dist/index.js' }), launcher: null, hudDir, rootMoved };
    }
    const wrapper = path.win32.join(configDir, 'plugins', HUD, 'statusline.mjs');
    return {
        shell: 'cmd',
        command: fill(CMD, { CMD_PATH: cmdPath(env, exists), RUNTIME_PATH: runtime, WRAPPER_PATH: wrapper }),
        launcher: { file: path.join(configDir, 'plugins', HUD, 'statusline.mjs'), wrapper },
        hudDir,
        rootMoved,
    };
}

// Git Bash spells a Windows path in mount form (`/c/...`, `/cygdrive/c/...`) - the regex the hooks read from
// shell-writes.mts, its one home - and `command -v node` drops the .exe.
const winRuntimeExists = (runtime: string, exists: Exists): boolean =>
{
    const native = runtime.replace(MOUNT_RE, (m: string, d: string) => `${d.toUpperCase()}:`);
    return exists(native) || exists(`${native}.exe`);
};

// absent | current | stale | foreign. Current = a shape claude-hud 0.8.0 or 0.11 writes on this platform,
// whose runtime (and launcher, where the line runs one) is on disk.
export function classify(statusLine: unknown, { platform, want, exists }: { platform: Platform; want: Expected; exists: Exists }): Classified
{
    if (statusLine !== undefined && (statusLine === null || typeof statusLine !== 'object' || Array.isArray(statusLine)))
        return { state: 'foreign', label: 'custom' };
    const block = statusLine as { command?: unknown } | null | undefined;
    const command = block && typeof block.command === 'string' ? block.command : '';
    if (!command.trim()) return { state: 'absent' };
    if (!command.includes(HUD)) return { state: 'foreign', label: sourceLabel(command) };
    const win = platform === 'win32';
    // Windows takes node only (setup.md:128, :153), never the awk form (setup.md:194), and only the
    // form of the shell that will run it: a bash line cannot run without Git Bash, a cmd line under it.
    // A root-blind glob finds no claude-hud while CLAUDE_CODE_PLUGIN_CACHE_DIR moves the root - stale then, like a gone runtime.
    const shapes = ((!win ? [[SORT_V_ROOT, 'dist/index.js'], [SORT_V, 'dist/index.js'], [AWK_NODE, 'dist/index.js'], [AWK_BUN, 'src/index.ts']]
        : want.shell === 'bash' ? [[SORT_V_ROOT, 'dist/index.js'], [SORT_V, 'dist/index.js']] : [[CMD, '']]) as [string, string][])
        .filter(([shape]) => !(want.rootMoved && ROOT_BLIND.includes(shape)));
    // claude-hud 0.11's launcher lines: this account's own launcher copy, on disk, and (POSIX) a runtime that is.
    const hudDir = want.hudDir || '';
    if (hudDir && !win)
    {
        const launcherMatch = LAUNCHER_POSIX_RE.exec(command);
        const [, quotedRuntime = '', , quotedLauncher = ''] = launcherMatch || [];
        if (launcherMatch && exists(unquote(quotedRuntime)) && unquote(quotedLauncher) === path.join(hudDir, 'statusline.mjs') && exists(unquote(quotedLauncher))) return { state: 'current' };
    }
    if (hudDir && win && want.shell === 'bash' && command === LAUNCHER_GITBASH
        && exists(path.join(hudDir, 'statusline.cmd')) && exists(path.join(hudDir, 'statusline.mjs'))) return { state: 'current' };
    for (const [shape, source] of shapes)
    {
        const match = shapeRe(shape, source).exec(command);
        if (!match) continue;
        if (shape === CMD)
        {
            const [, , runtime = '', wrapper = ''] = match;
            const launcher = want.launcher;
            if (launcher && exists(runtime) && wrapper.toLowerCase() === launcher.wrapper.toLowerCase() && exists(launcher.file)) return { state: 'current' };
        }
        else if (win ? winRuntimeExists(match[1] ?? '', exists) : exists(match[1] ?? '')) return { state: 'current' };
    }
    return { state: 'stale' };
}

const readJsonFile = (file: string): JsonObject | null => { try { return parseJson(fs.readFileSync(file, 'utf8')); } catch { return null; } };
// A JSON value whose members can be read; what each member holds is checked where it is read.
const isRecord = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null;
// The claude-hud row of a catalog: null for a catalog of another shape (a target that is no record with a string `file`
// included), undefined for one with no claude-hud row. The checks prove the `as` (B29-HC-13, N1).
const catalogEntry = (doc: JsonObject | null): CatalogEntry | null | undefined =>
{
    const plugins = doc ? doc.plugins : undefined;
    if (!isRecord(plugins)) return null;
    const entry = plugins[HUD];
    if (entry === undefined) return undefined;
    const targetsOk = (targets: unknown): boolean => targets === undefined || (Array.isArray(targets) && targets.every((t) => isRecord(t) && typeof t.file === 'string'));
    return isRecord(entry) && targetsOk(entry.targets) ? entry as CatalogEntry : null;
};

// A project-scope row names its project by `projectPath`; Windows compares without case.
const samePath = (a: string, b: string): boolean =>
{
    const norm = (p: string): string => path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

// The project's own settings files, local over shared - where a project-scope claude-hud is switched off.
const projectOff = (project: string, id: string): boolean => ['settings.local.json', 'settings.json']
    .map((f) => readJsonFile(path.join(project, '.claude', f)))
    .map((doc) => (doc && isRecord(doc.enabledPlugins) ? doc.enabledPlugins[id] : undefined))
    .find((v) => v !== undefined) === false;

// Installed = registered in the account's installed_plugins.json AND a runnable version in its cache
// (the version dirs the launcher accepts, setup.md:250 and :277). The user's OFF wins. `scope` is where its
// status line goes: `user` for a user-scope row (every project), `project` for a project- or local-scope row
// naming `project` alone - a row of another project serves nothing here.
function hudInstall(configDir: string, settings: JsonObject | null | undefined, project: string | undefined, env: Env = process.env): HudInstall
{
    const root = pluginsRoot(env, configDir);
    const reg = readJsonFile(path.join(root, 'installed_plugins.json'));
    const plugins = reg ? reg.plugins : undefined;
    const rows: JsonObject = isRecord(plugins) ? plugins : {};
    // A registry row is Claude Code's JSON: a member is used only where it holds the type the check needs.
    const rowsOf = (id: string): unknown[] => { const list = rows[id]; return Array.isArray(list) ? list : []; };
    const field = (row: unknown, key: 'scope' | 'projectPath'): unknown => (isRecord(row) ? row[key] : undefined);
    const ids = Object.keys(rows).filter((id) => id.split('@')[0] === HUD && rowsOf(id).length);
    const none = project ? 'claude-hud is not installed for this project or this account' : 'claude-hud is not installed in this account';
    const userIds = ids.filter((id) => rowsOf(id).some((row) => Boolean(row) && (field(row, 'scope') || 'user') === 'user'));
    const projectIds = project ? ids.filter((id) => rowsOf(id).some((row) =>
    {
        const scope = field(row, 'scope');
        const at = field(row, 'projectPath');
        return typeof scope === 'string' && ['project', 'local'].includes(scope) && typeof at === 'string' && at !== '' && samePath(at, project);
    })) : [];
    if (!userIds.length && !projectIds.length) return { ok: false, why: none };
    const enabledPlugins = settings ? settings.enabledPlugins : undefined;
    const enabled: JsonObject = isRecord(enabledPlugins) ? enabledPlugins : {};
    const scope = userIds.some((id) => enabled[id] !== false) ? 'user'
        : project !== undefined && projectIds.some((id) => !projectOff(project, id)) ? 'project' : null;
    if (!scope) return { ok: false, why: projectIds.length ? 'claude-hud is switched off for this project' : 'claude-hud is switched off in this account' };
    const cache = path.join(root, 'cache');
    let versions: CachedVersion[] = [];
    try
    {
        for (const market of fs.readdirSync(cache))
        {
            let names: string[] = [];
            try { names = fs.readdirSync(path.join(cache, market, HUD)); }
            catch { continue; }
            for (const version of names)
                if (/^\d+\.\d+\.\d+(?:[-+].*)?$/.test(version) && fs.existsSync(path.join(cache, market, HUD, version, 'dist', 'index.js'))) versions.push({ version, dir: path.join(cache, market, HUD, version) });
        }
    }
    catch { versions = []; }
    if (!versions.length) return { ok: false, why: `${none} (registered, but its plugin cache holds no version to run)` };
    // The newest, as every launcher picks it: the one whose package.json the runtime check reads.
    const newest = versions.reduce((a, b) => (below(parts(a.version), parts(b.version)) ? b : a));
    return { ok: true, scope, newest };
}

const parts = (v: string): number[] => String(v).split(/[.+-]/).slice(0, 3).map(Number);
const below = (a: number[], b: number[]): boolean => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return (a[i] ?? NaN) < (b[i] ?? NaN); return false; };

// claude-hud's own setup route for the newest cached version: from 0.15.0 its one `hud` skill ('/hud replaces
// /claude-hud:setup and /claude-hud:configure', CHANGELOG 0.15.0), which as a plugin skill answers to /claude-hud:hud
// (code.claude.com/docs/en/skills); /claude-hud:setup before.
const setupRoute = (newest: CachedVersion | undefined): string => (newest && !below(parts(newest.version), [0, 15, 0]) ? '/claude-hud:hud' : '/claude-hud:setup');

// The version a runtime answers: this process's own in-process, any other asked with `--version`.
export function versionOf(runtime: string): string | null
{
    if (runtime === process.execPath) return process.versions.node;
    const answer = spawnCommand(runtime, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const found = /^v?(\d+\.\d+\.\d+)/.exec(String((answer && answer.stdout) || '').trim());
    return found?.[1] ?? null;
}

// The node the run writes against the floor the newest cached claude-hud states - package.json `engines.node`, '>=22.18.0'
// since 0.15.0, whose status line prints an upgrade line on an older node. null when it holds or no floor is stated; a
// miss, or a floor this script cannot read, as the line applyHud prints and the note init's plan carries.
function runtimeCheck({ runtime, newest, runtimeVersion }: { runtime: string; newest: CachedVersion | undefined; runtimeVersion: (runtime: string) => string | null }): RuntimeMiss | null
{
    const pkg = newest && readJsonFile(path.join(newest.dir, 'package.json'));
    const engines = pkg ? pkg.engines : undefined;
    const range = isRecord(engines) && typeof engines.node === 'string' ? engines.node.trim() : '';
    if (!range || !newest) return null;
    const who = `claude-hud ${newest.version}`;
    const floor = /^>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range);
    if (!floor) return { line: `hud: runtime not checked - ${who} asks for node '${range}', a range this script does not read`, note: `${who}'s node range '${range}' not checked` };
    const version = runtimeVersion(runtime);
    if (!version) return { line: `hud: runtime not checked - ${runtime} --version printed no version; ${who} needs node ${range}`, note: `node version unknown; ${who} needs ${range}` };
    if (!below(parts(version), floor.slice(1, 4).map((n) => Number(n || 0)))) return null;
    return {
        // 0.15.0's skill points the line at a newer node it finds; setup before it writes the node it runs on.
        line: `hud: runtime too old - ${runtime} is node ${version}; ${who} needs node ${range} (its package.json engines), so its status line prints an upgrade line instead of the HUD - put a newer node first on PATH and run this again${setupRoute(newest) === '/claude-hud:hud' ? ', or let /claude-hud:hud point the line at one' : ''}`,
        note: `node ${version} is under ${who}'s ${range}`,
    };
}

export function resolveConfigDir({ flag, env = process.env }: { flag?: string | undefined; env?: Env }): string
{
    return flag ? path.resolve(flag) : accountDir(env);
}

// The statusLine block as the run writes it: the command set, every other key the user had kept.
function lineAfter(doc: JsonObject | null | undefined, command: string): JsonObject
{
    const prior = doc && doc.statusLine && typeof doc.statusLine === 'object' && !Array.isArray(doc.statusLine) ? doc.statusLine : {};
    return { ...prior, type: 'command', command };
}

// What the row adds, for the plan line: 'adds 13 claude-hud keys: lineLayout, display (8), ...'.
function addsNote(targets: PlannedTarget[]): string
{
    const groups = new Map<string, string[]>();
    for (const target of targets)
        for (const row of target.skipped ? [] : target.rows.filter((planned) => planned.status === 'missing'))
        {
            const [head = '', ...rest] = row.key.split('.');
            const keys = groups.get(head) ?? [];
            keys.push(rest.length ? row.key : head);
            groups.set(head, keys);
        }
    const count = [...groups.values()].reduce((sum, keys) => sum + keys.length, 0);
    if (!count) return '';
    const names = [...groups.entries()].map(([head, keys]) => (keys.length > 1 ? `${head} (${keys.length})` : keys[0]));
    return `adds ${count} claude-hud key${count === 1 ? '' : 's'}: ${names.join(', ')}`;
}

// Everything the run would do, nothing written. `item` is init-plan's machine line state: skip,
// blocked, missing, refresh (a claude-hud line of a stale shape will be replaced) or present.
export function planHud({ configDir, project, platform = process.platform, env = process.env, runtime = nodeOnPath(env, platform), exists = fs.existsSync, cwd = process.cwd(), catalog, runtimeVersion = versionOf, read = (p: string) => fs.readFileSync(p) }: PlanOptions): HudPlan
{
    const accountFile = path.join(configDir, 'settings.json');
    const account = readDoc(accountFile);
    const install = hudInstall(configDir, account.doc, project, env);
    const own = install.ok && install.scope === 'project' && project !== undefined;
    const settingsFile = own ? path.join(project, '.claude', 'settings.local.json') : accountFile;
    const settings = own ? readDoc(settingsFile) : account;
    // The fields after `install` are set as the checks below pass: a skipped or blocked plan returns before them.
    const plan = { configDir, platform, settingsFile, settings, where: own ? 'project (.claude/settings.local.json)' : 'account', account: !own, changes: 0, install } as HudPlan;
    if (!install.ok) return { ...plan, item: { state: 'skip', detail: install.why } };
    if (settings.bad)
    {
        plan.error = `${settingsFile} is not valid JSON`;
        return { ...plan, item: { state: 'blocked', detail: `${plan.error} - fix it, then run /alfred-code:init again` } };
    }
    const bash = platform === 'win32' && gitBash(env, exists, cwd);
    const want = expected({ platform, configDir, runtime, env, exists, bash });
    const statusLine = settings.doc ? settings.doc.statusLine : undefined;
    plan.statusLine = { ...classify(statusLine, { platform, want, exists }), command: want.command, launcher: want.launcher };
    plan.entry = catalogEntry(catalog || readJsonFile(CATALOG)) || { targets: [] };
    plan.writesLine = ['absent', 'stale'].includes(plan.statusLine.state);
    // One writer per file (audit 2026-11-03 PL-10): claude-hud's own `hud install` (0.15.0 install.mjs) copies its
    // scripts/statusline.mjs to this same path, and its hud.mjs reads no launcher's text - so a launcher someone else
    // wrote is left as it is. A missing one is written, and an older one of ours (OWN_LAUNCHER_SHAS) is refreshed
    // (E-batch m2); an unreadable path is no launcher of ours.
    const ownOld = (): boolean => { try { if (!want.launcher) return false; const text = read(want.launcher.file); return OWN_LAUNCHER_SHAS.has(createHash('sha256').update(text).digest('hex')) && String(text) !== LAUNCHER; } catch { return false; } };
    // The refresh does not wait for the line (final review M4): a pre-3.7.0 Windows install without Git Bash holds a current
    // CMD line - unchanged since - beside the root-blind 1.0.0 launcher.
    plan.refreshesLauncher = (plan.writesLine || plan.statusLine.state === 'current') && want.launcher !== null && exists(want.launcher.file) && ownOld();
    plan.writesLauncher = (plan.writesLine && want.launcher !== null && !exists(want.launcher.file)) || plan.refreshesLauncher;
    // Only a runtime this run writes is checked; a line left as it is names its own.
    plan.runtimeMiss = plan.writesLine ? runtimeCheck({ runtime, newest: install.newest, runtimeVersion }) : null;
    // The row as it lands AFTER the statusLine write, which its refresh interval is gated on.
    plan.targets = rowTargets(plan, plan.writesLine ? { [path.basename(settingsFile)]: { ...(settings.doc || {}), statusLine: lineAfter(settings.doc, want.command) } } : {});
    plan.changes = (plan.writesLine ? 1 : 0) + (plan.writesLauncher ? 1 : 0)
        + plan.targets.reduce((n, t) => n + (t.skipped ? 0 : t.rows.filter((r) => r.status === 'missing').length), 0);
    const note = [addsNote(plan.targets), plan.runtimeMiss && plan.runtimeMiss.note].filter(Boolean).join('; ');
    if (plan.changes) plan.item = { state: plan.statusLine.state === 'stale' || (plan.refreshesLauncher && !plan.writesLine) ? 'refresh' : 'missing', detail: null, note };
    else if (plan.statusLine.state === 'foreign')
        plan.item = { state: 'skip', detail: `the ${plan.where} statusLine is not claude-hud's (source: ${plan.statusLine.label}) - kept; ${setupRoute(install.newest)} replaces it` };
    else plan.item = { state: 'present', detail: '' };
    return plan;
}

// The claude-hud row as plugin-settings plans it - its settings.json patch landing in the file the status line
// is in (the project's settings.local.json for a project-scope claude-hud), and none on a line that is not
// claude-hud's: a refresh interval would re-run the user's own command on a timer.
function rowTargets(plan: HudPlan, overlay: Record<string, unknown> = {}): PlannedTarget[]
{
    const lineFile = path.basename(plan.settingsFile);
    const own = plan.settingsFile !== path.join(plan.configDir, 'settings.json');
    const pick = (keep: boolean) => ({ ...plan.entry, targets: (plan.entry.targets || []).filter((t) => (t.file === 'settings.json') === keep) });
    // The plan's platform picks each target's `on_platform` row (PL-06: claude-hud's refresh interval on Windows).
    const targets = own
        ? [...planFor(pick(false), plan.configDir, overlay, plan.platform),
            ...planFor({ ...pick(true), targets: pick(true).targets.map((t) => ({ ...t, file: lineFile })) }, path.dirname(plan.settingsFile), overlay, plan.platform)]
        : planFor(plan.entry, plan.configDir, overlay, plan.platform);
    return targets.map((t) => (plan.statusLine.state === 'foreign' && t.file === lineFile
        ? { ...t, rows: [], skipped: 'the statusLine is not claude-hud\'s - no refresh interval is added to it' }
        : t));
}

// `run` is this run's backup state (plugin-settings-command.mts backupOnce): `now` and `copy` for tests.
export function applyHud(plan: HudPlan, run: BackupRun = {}): { code: number; lines: string[] }
{
    if (!plan.install.ok) return { code: 0, lines: [`hud: skipped - ${plan.install.why}`] };
    if (plan.error) return { code: 1, lines: [`hud: blocked - ${plan.error} - nothing written; fix it and run this again`] };
    const lines = [];
    let changes = 0;
    const statusLine = plan.statusLine;
    // The account settings file is copied before the run's first write to it (setup.md:487-505); a project's own
    // settings.local.json is not (F13) - a .bak there is a stray file in the project's tree.
    if (plan.account && (plan.writesLine || plan.targets.some((t) => t.file === path.basename(plan.settingsFile) && !t.skipped && t.rows.some((r) => r.status === 'missing'))))
    {
        try
        {
            const bak = backupOnce(plan.settingsFile, run);
            if (bak) lines.push(`hud: backup - ${bak}`);
        }
        catch (e)
        {
            if (!(e instanceof Error) || !('backup' in e) || !e.backup) throw e;
            return { code: 1, lines: [`hud: blocked - ${e.message} - nothing written; fix it and run this again`] };
        }
    }
    if (plan.writesLauncher && statusLine.launcher)
    {
        fs.mkdirSync(path.dirname(statusLine.launcher.file), { recursive: true });
        fs.writeFileSync(statusLine.launcher.file, LAUNCHER);
        lines.push(plan.refreshesLauncher ? `hud: launcher refreshed - ${statusLine.launcher.file} held an older one this stack wrote` : `hud: launcher written - ${statusLine.launcher.file}`);
        changes += 1;
    }
    else if (plan.writesLine && statusLine.launcher) lines.push(`hud: launcher kept - ${statusLine.launcher.file} is there already`);
    if (plan.writesLine)
    {
        const doc = plan.settings.doc || {};
        doc.statusLine = lineAfter(doc, statusLine.command);
        fs.mkdirSync(path.dirname(plan.settingsFile), { recursive: true });
        fs.writeFileSync(plan.settingsFile, stringifyLike(doc, formatOf(plan.settings.text)));
        lines.push(statusLine.state === 'absent'
            ? `hud: statusLine written - claude-hud's own shape for this platform${plan.where === 'account' ? '' : `, in the ${plan.where} - claude-hud is installed for this project`}`
            : 'hud: statusLine refreshed - the claude-hud line had a stale shape; its other keys kept');
        changes += 1;
        if (plan.runtimeMiss) lines.push(plan.runtimeMiss.line);
    }
    else if (statusLine.state === 'current') lines.push('hud: statusLine current - left as it is');
    else lines.push(`hud: statusLine kept - it is not claude-hud's (source: ${statusLine.label}); ${setupRoute(plan.install.newest)} replaces it, backing yours up first`);

    // Re-planned after the statusLine write: the row's refresh interval is gated on that block.
    const targets = rowTargets(plan);
    const applied = applyTargets(targets, false, run);
    changes += applied.changed;
    lines.push(...report([HUD], { [HUD]: rowTargets(plan) }, { applied }).text.split('\n').filter(Boolean));
    lines.push(`hud-statusline: ${changes} change(s)`);
    return { code: 0, lines };
}

const USAGE = 'usage: node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]';

// Strict: a flag this script does not know, one without a value, the `--flag=value` form or a flag
// given twice throws - never read as absent, which would fall back to the environment's account.
function parseArgs(argv: string[]): Record<string, string>
{
    const known = ['--config-dir', '--project', '--catalog'];
    const args: Record<string, string> = {};
    for (let i = 0; i < argv.length; i += 1)
    {
        const flag = argv[i] as string;
        if (!known.includes(flag)) throw new Error(`unknown argument '${flag}'`);
        if (Object.hasOwn(args, flag)) throw new Error(`${flag} is given twice`);
        const value = argv[i + 1];
        if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${flag} needs a value`);
        args[flag] = value;
        i += 1;
    }
    return args;
}

function main(argv: string[], { env = process.env, out = (s: string) => process.stdout.write(s) }: { env?: Env; out?: (text: string) => unknown } = {}): number
{
    let configDir: string;
    let project: string | undefined;
    let catalog: JsonObject | null = null;
    try
    {
        const args = parseArgs(argv);
        configDir = resolveConfigDir({ flag: args['--config-dir'], env });
        project = args['--project'] ? path.resolve(args['--project']) : undefined;
        if (args['--catalog'] && !(catalog = readJsonFile(args['--catalog']))) throw new Error(`--catalog ${args['--catalog']} is not readable JSON`);
        if (catalog && catalogEntry(catalog) === null) throw new Error(`--catalog ${args['--catalog']} is not a plugin-settings catalog`);
    }
    catch (e) { out(`hud: ${e instanceof Error ? e.message : String(e)} - nothing written; ${USAGE}\n`); return 2; }
    const res = applyHud(planHud({ configDir, project, env, catalog }));
    for (const line of res.lines) out(`${line}\n`);
    return res.code;
}

if (IS_MAIN)
{
    // Required here, not imported: the prelude applies the project's variables and blocks stdio as it loads, which only the CLI wants.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
