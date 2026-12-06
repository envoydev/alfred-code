// lsp-coverage.mts - whether a language server covers this project (spec N2), so the tool order ranks `LSP` only where it
// would answer: the enabled plugins' declared servers (a plugin's own plugin.json, its marketplace entry, its .lsp.json -
// the three ways Claude Code reads one, per code.claude.com/docs/en/plugins-reference), each command on PATH or not,
// against the file types the project holds. The installer runs it on every run (`tools.js lsp`, install/docs.mts) and the
// hooks only read its file, so no session or seat start pays for the walk.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as prefs from './preferences-command.mts';
import { pluginsRoot } from './plugins-root.mts';

interface LspServer
{
    command?: unknown;
    extensionToLanguage?: Record<string, unknown> | null;
}
type LspServerMap = Record<string, LspServer | null>;
interface Manifest
{
    name?: unknown;
    plugins?: (Manifest | null)[];
    lspServers?: unknown;
    defaultEnabled?: unknown;
    dependencies?: unknown;
}
type Dependency = string | { name?: unknown; marketplace?: unknown } | null;
interface InstallRecord
{
    installPath?: string;
    projectPath?: string;
}
interface DeclaredServer
{
    command: string;
    exts: string[];
}
interface PluginServer extends DeclaredServer
{
    plugin: string;
    root: string;
}
interface CoverageServer
{
    plugin: string;
    command: string;
    onPath: boolean;
    exts: string[];
}
interface MissingServer
{
    plugin: string;
    command: string;
}
export interface Coverage
{
    version?: number;
    checked?: string;
    servers: CoverageServer[];
    covered: string[];
    missing?: MissingServer[];
    settled?: boolean;
    why?: string | null;
}
interface ScanOptions
{
    projectRoot: string;
    spawn?: typeof spawnSync;
    walkCap?: number;
}
interface CoverageOptions extends ScanOptions
{
    env?: NodeJS.ProcessEnv;
    enabled?: Map<string, boolean> | null | undefined;
    platform?: string;
}
interface ScanResult
{
    exts: Set<string>;
    files: number;
    capped: boolean;
}

export const FILE = 'lsp-coverage.json';
export const WALK_CAP = 20000;
const GIT_TIMEOUT_MS = 20000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.claude']);

const readJson = <T extends object = Record<string, unknown>>(file: string): T | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const realOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

export function coveragePath(projectRoot: string): string
{
    return path.resolve(projectRoot, prefs.dataRoot(projectRoot), 'state', FILE);
}

export function readCoverage(projectRoot: string): Coverage | null
{
    const data = readJson<Coverage>(coveragePath(projectRoot));
    return data && typeof data === 'object' && Array.isArray(data.covered) && Array.isArray(data.servers) ? data : null;
}

// A plugin's entry in a marketplace file, or null.
const entryIn = (file: string, name: string): Manifest | null => (((readJson<Manifest>(file) || {}).plugins) || []).find((p) => p && p.name === name) || null;

// One install's declared servers: `lspServers` inline, as a path, or a list of either, a file config wrapping its map or not.
export function declaredServers(installPath: string, name: string, marketDir?: string | null): DeclaredServer[]
{
    const manifests = [readJson<Manifest>(path.join(installPath, '.claude-plugin', 'plugin.json')), entryIn(path.join(installPath, '.claude-plugin', 'marketplace.json'), name)];
    if (marketDir) manifests.push(entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json'), name));
    const configs = (v: unknown): LspServerMap[] =>
    {
        if (Array.isArray(v)) return v.flatMap(configs);
        const o = (typeof v === 'string' ? readJson<Manifest>(path.join(installPath, v)) : v) as Manifest | null;
        if (!o || typeof o !== 'object') return [];
        return [o.lspServers && typeof o.lspServers === 'object' ? o.lspServers as LspServerMap : o as LspServerMap];
    };
    const maps = [...manifests.filter((m): m is Manifest => Boolean(m)).flatMap((m) => configs(m.lspServers)), ...configs('.lsp.json')];
    const out: DeclaredServer[] = [];
    for (const map of maps)
        for (const srv of Object.values(map))
        {
            if (!srv || typeof srv.command !== 'string' || !srv.command) continue;
            const exts = Object.keys(srv.extensionToLanguage || {}).map((e) => e.toLowerCase());
            // One binary may serve two languages: the servers sharing a command keep every file type between them.
            const same = out.find((x) => x.command === srv.command);
            if (same) same.exts = [...new Set([...same.exts, ...exts])].sort();
            else out.push({ command: srv.command, exts: [...new Set(exts)].sort() });
        }
    return out;
}

// Whether a plugin no settings file names is on: its `defaultEnabled`, a marketplace entry's over the manifest's, true when
// none sets it (code.claude.com/docs/en/plugins-reference, `defaultEnabled`; final review M3).
export function defaultOn(installPath: string, name: string, marketDir?: string | null): boolean
{
    const sources = [marketDir && entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json'), name),
        entryIn(path.join(installPath, '.claude-plugin', 'marketplace.json'), name), readJson<Manifest>(path.join(installPath, '.claude-plugin', 'plugin.json'))];
    const set = sources.find((m) => m && typeof m.defaultEnabled === 'boolean');
    return set ? set.defaultEnabled as boolean : true;
}

// The plugins one install depends on, as `name@marketplace` keys: `"name"` (this plugin's own marketplace),
// `"name@marketplace"` or `{ name, marketplace }` (code.claude.com/docs/en/plugins-reference, `dependencies`).
export function dependenciesOf(installPath: string, name: string, marketDir: string | null | undefined, market: string | undefined): string[]
{
    const manifests = [readJson<Manifest>(path.join(installPath, '.claude-plugin', 'plugin.json')), entryIn(path.join(installPath, '.claude-plugin', 'marketplace.json'), name),
        marketDir && entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json'), name)];
    const keys = manifests.filter((m): m is Manifest => Boolean(m)).flatMap((m) => (Array.isArray(m.dependencies) ? m.dependencies as Dependency[] : [])).map((d): string | null =>
    {
        if (typeof d === 'string') return d.includes('@') ? d : `${d}@${market}`;
        return d && typeof d.name === 'string' ? `${d.name}@${d.marketplace || market}` : null;
    });
    return [...new Set(keys.filter((k): k is string => Boolean(k)))];
}

// Every enabled plugin's servers whose install record reaches this project: a record without a projectPath (user or
// managed scope) reaches every project, one with a projectPath only that project. A plugin the settings do not name is on
// by its own default, or because an enabled plugin depends on it - that one starts enabled regardless (plugins-reference,
// `defaultEnabled`; fix-pass review m6). One row per plugin, command and install folder, so each resolves
// ${CLAUDE_PLUGIN_ROOT} against its own (m7).
export function pluginServers({ projectRoot, env, enabled }: { projectRoot: string; env: NodeJS.ProcessEnv; enabled?: Map<string, boolean> | null | undefined }): PluginServer[]
{
    const plugins = pluginsRoot(env);
    const registry = readJson<{ plugins?: Record<string, (InstallRecord | null)[]> }>(path.join(plugins, 'installed_plugins.json'));
    const markets = readJson<Record<string, { installLocation?: string } | undefined>>(path.join(plugins, 'known_marketplaces.json')) || {};
    const here = realOf(projectRoot);
    const reach: { key: string; name: string; market: string | undefined; marketDir: string | undefined; root: string; on: boolean }[] = [];
    for (const [key, records] of Object.entries((registry && registry.plugins) || {}))
    {
        const [name, market] = key.split('@') as [string, string | undefined];
        const named = enabled && enabled.has(name) ? enabled.get(name) === true : null;
        if (named === false) continue;
        const marketDir = market && markets[market] && markets[market].installLocation;
        for (const r of Array.isArray(records) ? records : [])
        {
            if (!r || !r.installPath || (r.projectPath && realOf(r.projectPath) !== here)) continue;
            reach.push({ key, name, market, marketDir, root: r.installPath, on: named === true || defaultOn(r.installPath, name, marketDir) });
        }
    }
    // The set only grows and holds at most every key, so the pass ends.
    const needed = new Set<string>();
    for (let grew = true; grew;)
    {
        grew = false;
        for (const x of reach) if (x.on || needed.has(x.key))
            for (const dep of dependenciesOf(x.root, x.name, x.marketDir, x.market)) if (!needed.has(dep)) { needed.add(dep); grew = true; }
    }
    const out: PluginServer[] = [];
    for (const x of reach)
    {
        if (!x.on && !needed.has(x.key)) continue;
        for (const s of declaredServers(x.root, x.name, x.marketDir))
        {
            const same = out.find((o) => o.plugin === x.name && o.command === s.command && o.root === x.root);
            if (same) same.exts = [...new Set([...same.exts, ...s.exts])].sort();
            else out.push({ plugin: x.name, ...s, root: x.root });
        }
    }
    return out;
}

// A command Claude Code could start: an absolute path that exists, or a PATH entry holding it (on win32 with each PATHEXT
// suffix, the way a .cmd shim is found). Claude Code resolves `${...}` in an LSP server's command - the plugin's
// install folder, the project root, its data folder, a user_config value (code.claude.com/docs/en/plugins-reference,
// 'Where each variable resolves'); `vars` holds the first two, and a reference this check cannot resolve is taken as
// present - a server read as missing would drop LSP on a guess.
export function onPath(command: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, vars: Record<string, string> = {}): boolean
{
    command = String(command).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all: string, name: string) => (Object.hasOwn(vars, name) && vars[name] ? vars[name] as string : all));
    if (command.includes('${')) return true;
    const win = platform === 'win32';
    const suffixes = win && !path.extname(command) ? ['', ...String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
    const isFile = (f: string): boolean => { try { return fs.statSync(f).isFile(); } catch { return false; } };
    if (path.isAbsolute(command)) return suffixes.some((x) => isFile(command + x));
    const dirs = String(env.PATH || env.Path || '').split(win ? ';' : ':').filter(Boolean);
    return dirs.some((d) => suffixes.some((x) => isFile(path.join(d, command + x)) || isFile(path.join(d, command + x.toLowerCase()))));
}

// The file types the project holds: where git answers, its tracked files and the ones not committed yet that it does not
// ignore (a fresh repo has nothing tracked), every one of them - git hands the list over whole, so a cap would only cut
// covered files off (final review I2) - else a breadth-first walk that stops at `walkCap` files. Both skip git's, the
// packages' and Claude Code's folders at any depth and the stack's data root at the top: git lists the stack's own copies
// (.claude/hooks/*.js) too, which made a project holding nothing else read as covered wherever a server maps .js.
// `files` counts what was read, `capped` says the walk stopped short.
export function scanProject({ projectRoot, spawn = spawnSync, walkCap = WALK_CAP }: ScanOptions): ScanResult
{
    const exts = new Set<string>();
    const add = (name: string): void => { const e = path.extname(name).toLowerCase(); if (e) exts.add(e); };
    const data = prefs.dataRoot(projectRoot);
    const skipped = (rel: string): boolean => { const parts = rel.split('/'); return parts.some((p) => SKIP_DIRS.has(p)) || rel === data || rel.startsWith(`${data}/`); };
    const git = spawn('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: projectRoot, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
    if (git && git.status === 0 && typeof git.stdout === 'string')
    {
        let files = 0;
        for (const f of git.stdout.split('\0'))
        {
            if (!f || skipped(path.posix.dirname(f))) continue;
            files++;
            add(f);
        }
        return { exts, files, capped: false };
    }
    const queue = [projectRoot];
    let n = 0;
    let capped = false;
    while (queue.length && !capped)
    {
        const dir = queue.shift() as string;
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
        catch { continue; }
        for (const d of entries)
        {
            if (d.isDirectory()) { if (!skipped(path.relative(projectRoot, path.join(dir, d.name)).split(path.sep).join('/'))) queue.push(path.join(dir, d.name)); continue; }
            if (!d.isFile()) continue;
            if (n >= walkCap) { capped = true; break; }
            n++;
            add(d.name);
        }
    }
    return { exts, files: n, capped };
}
export const projectExtensions = (opts: ScanOptions): Set<string> => scanProject(opts).exts;

export function computeCoverage({ projectRoot, env = process.env, enabled, platform = process.platform, spawn = spawnSync, walkCap = WALK_CAP }: CoverageOptions): Coverage
{
    // Each install folder resolves its own ${CLAUDE_PLUGIN_ROOT}, then one row per plugin and command: on PATH from any folder.
    const servers: CoverageServer[] = [];
    for (const s of pluginServers({ projectRoot, env, enabled }))
    {
        const on = onPath(s.command, env, platform, { CLAUDE_PLUGIN_ROOT: s.root, CLAUDE_PROJECT_DIR: projectRoot });
        const same = servers.find((x) => x.plugin === s.plugin && x.command === s.command);
        if (same) { same.onPath = same.onPath || on; same.exts = [...new Set([...same.exts, ...s.exts])].sort(); }
        else servers.push({ plugin: s.plugin, command: s.command, onPath: on, exts: s.exts });
    }
    const scan = scanProject({ projectRoot, spawn, walkCap });
    const held = scan.exts;
    const covered = new Set<string>();
    for (const s of servers) if (s.onPath) s.exts.filter((e) => held.has(e)).forEach((e) => covered.add(e));
    // A server not on PATH is missing where it would serve a file type of the project's that nothing else covers.
    const missing = servers.filter((s) => !s.onPath && s.exts.some((e) => held.has(e) && !covered.has(e))).map((s) => ({ plugin: s.plugin, command: s.command }));
    // Final review I3: nothing covered in an empty project or a walk cut short is no finding - LSP stays until a check settles.
    const why = !scan.files ? 'empty' : scan.capped && !covered.size ? 'capped' : null;
    return { version: 1, servers, covered: [...covered].sort(), missing, settled: !why, ...(why ? { why } : {}) };
}

// Written by temp file and rename, and only when the result changed - a re-run on another day leaves the file as it was.
export function writeCoverage(projectRoot: string, result: Coverage, { today = new Date().toISOString().slice(0, 10) }: { today?: string } = {}): boolean
{
    const file = coveragePath(projectRoot);
    const old = readCoverage(projectRoot);
    const facts = (r: Coverage): string => JSON.stringify({ version: r.version, servers: r.servers, covered: r.covered, missing: r.missing || [], settled: r.settled !== false, why: r.why || null });
    if (old && facts(old) === facts(result)) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, checked: today, servers: result.servers, covered: result.covered, missing: result.missing || [], settled: result.settled !== false, ...(result.why ? { why: result.why } : {}) }, null, 2)}\n`);
    fs.renameSync(tmp, file);
    return true;
}

export function coverageLine(result: Coverage | null): string
{
    if (!result) return 'lsp: not checked yet - the next update or /alfred-code:init checks it';
    if (result.settled === false)
        return `lsp: not settled - ${result.why === 'capped' ? `the walk stopped at ${WALK_CAP} files before a covered one` : 'the project holds no files yet'}, so LSP stays in the order; /alfred-code:update checks again`;
    const missing = (result.missing || []).map((m) => `${m.plugin}'s ${m.command}`);
    const absent = missing.length ? `; ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not on PATH` : '';
    if (!result.covered.length) return `lsp: none covers this project's files - navigation starts at the grep${absent}; /alfred-code:update checks again`;
    // Final review M7: a server missing beside one that covers is named too - a mixed repo's other language has no LSP.
    const plugins = [...new Set(result.servers.filter((s) => s.onPath && s.exts.some((e) => result.covered.includes(e))).map((s) => s.plugin))].sort();
    return `lsp: covers ${result.covered.join(', ')} (${plugins.join(', ')})${absent}`;
}
