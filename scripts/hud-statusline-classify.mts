// The line a platform expects and the verdict on the line on disk.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from './install/json-file.mts';
import { MOUNT_RE } from '../stack/hooks/shell-writes.mts';
// The plugins root (CLAUDE_CODE_PLUGIN_CACHE_DIR, else <account>/plugins) - one home, beside lsp-coverage.mts, its other reader.
import { pluginsRoot, movedRoot } from '../stack/skills/capture-preferences/scripts/plugins-root.mts';
import type { Platform, Env, Exists, Expected, Classified, JsonObject, CatalogEntry, HudInstall, CachedVersion } from './hud-statusline-types.mts';
import { HUD, SORT_V_ROOT, CMD, SORT_V, AWK_NODE, AWK_BUN, ROOT_BLIND, LAUNCHER_POSIX_RE, unquote, LAUNCHER_GITBASH } from './hud-statusline-constants.mts';
import { fill, cmdPath, sourceLabel, shapeRe } from './hud-statusline-platform.mts';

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

export const readJsonFile = (file: string): JsonObject | null => { try { return parseJson(fs.readFileSync(file, 'utf8')); } catch { return null; } };
// A JSON value whose members can be read; what each member holds is checked where it is read.
export const isRecord = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null;
// The claude-hud row of a catalog: null for a catalog of another shape (a target that is no record with a string `file`
// included), undefined for one with no claude-hud row. The checks prove the `as` (B29-HC-13, N1).
export const catalogEntry = (doc: JsonObject | null): CatalogEntry | null | undefined =>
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
export function hudInstall(configDir: string, settings: JsonObject | null | undefined, project: string | undefined, env: Env = process.env): HudInstall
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

export const parts = (v: string): number[] => String(v).split(/[.+-]/).slice(0, 3).map(Number);
export const below = (a: number[], b: number[]): boolean => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return (a[i] ?? NaN) < (b[i] ?? NaN); return false; };
