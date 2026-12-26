// lsp-coverage.mts - whether a language server covers this project (spec N2), so the tool order ranks `LSP` only where it
// would answer: the enabled plugins' declared servers (a plugin's own plugin.json, its marketplace entry, its .lsp.json -
// the three ways Claude Code reads one, per code.claude.com/docs/en/plugins-reference), each command on PATH or not,
// against the file types the project holds. The installer runs it on every run (`tools.js lsp`, scripts/install/docs-preferences.mts) and the
// hooks only read its file, so no session or seat start pays for the walk.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Coverage, CoverageOptions, CoverageServer, DeclaredServer, InstallRecord, LspServerMap, Manifest, PluginServer, ScanOptions, ScanResult } from './lsp-coverage-types.mts';
import { FILE, GIT_TIMEOUT_MS, SKIP_DIRS, WALK_CAP } from './lsp-coverage-constants.mts';
import { DEFAULT_PATHEXT } from './mcp-client-constants.mts';
import { coverageOf, factsOf } from './lsp-coverage-report.mts';
import { pluginsRoot } from './plugins-root.mts';
import { dataRoot } from './preferences-docs.mts';
import { readJsonFile, realOf } from './preferences-io.mts';

export function coveragePath(projectRoot: string): string
{
    return path.resolve(projectRoot, dataRoot(projectRoot), 'state', FILE);
}

export function readCoverage(projectRoot: string): Coverage | null
{
    const data = readJsonFile<Coverage>(coveragePath(projectRoot));
    return data && typeof data === 'object' && Array.isArray(data.covered) && Array.isArray(data.servers) ? data : null;
}

// A plugin's entry in a marketplace file, or null.
const entryIn = (file: string, name: string): Manifest | null => (((readJsonFile<Manifest>(file) || {}).plugins) || []).find((p) => p && p.name === name) || null;

// One install's declared servers: `lspServers` inline, as a path, or a list of either, a file config wrapping its map or not.
export function declaredServers(installPath: string, name: string, marketDir?: string | null): DeclaredServer[]
{
    const manifests = [readJsonFile<Manifest>(path.join(installPath, '.claude-plugin', 'plugin.json')), entryIn(path.join(installPath, '.claude-plugin', 'marketplace.json'), name)];
    if (marketDir) manifests.push(entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json'), name));
    const configs = (v: unknown): LspServerMap[] =>
    {
        if (Array.isArray(v)) return v.flatMap(configs);
        const o = (typeof v === 'string' ? readJsonFile<Manifest>(path.join(installPath, v)) : v) as Manifest | null;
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

// Every enabled plugin's servers whose install record reaches this project: a record without a projectPath (user or
// managed scope) reaches every project, one with a projectPath only that project. A marketplace plugin is on only where
// a settings file sets it true: with no entry at any scope it stays off - its defaultEnabled was written into the entry
// at install (code.claude.com/docs/en/settings-reference, `enabledPlugins`). One row per plugin, command and install
// folder, so each resolves ${CLAUDE_PLUGIN_ROOT} against its own (m7).
function pluginServers({ projectRoot, env, enabled }: { projectRoot: string; env: NodeJS.ProcessEnv; enabled?: Map<string, boolean> | null | undefined }): PluginServer[]
{
    const plugins = pluginsRoot(env);
    const registry = readJsonFile<{ plugins?: Record<string, (InstallRecord | null)[]> }>(path.join(plugins, 'installed_plugins.json'));
    const markets = readJsonFile<Record<string, { installLocation?: string } | undefined>>(path.join(plugins, 'known_marketplaces.json')) || {};
    const here = realOf(projectRoot);
    const reach: { name: string; marketDir: string | undefined; root: string }[] = [];
    for (const [key, records] of Object.entries((registry && registry.plugins) || {}))
    {
        const [name, market] = key.split('@') as [string, string | undefined];
        if (!enabled || enabled.get(name) !== true) continue;
        const marketDir = market && markets[market] && markets[market].installLocation;
        for (const r of Array.isArray(records) ? records : [])
        {
            if (!r || !r.installPath || (r.projectPath && realOf(r.projectPath) !== here)) continue;
            reach.push({ name, marketDir, root: r.installPath });
        }
    }
    const out: PluginServer[] = [];
    for (const x of reach)
    {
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
    const suffixes = win && !path.extname(command) ? ['', ...String(env.PATHEXT || DEFAULT_PATHEXT).split(';').filter(Boolean)] : [''];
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
    const data = dataRoot(projectRoot);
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
    return coverageOf(servers, scanProject({ projectRoot, spawn, walkCap }));
}

// Written by temp file and rename, and only when the result changed - a re-run on another day leaves the file as it was.
export function writeCoverage(projectRoot: string, result: Coverage, { today = new Date().toISOString().slice(0, 10) }: { today?: string } = {}): boolean
{
    const file = coveragePath(projectRoot);
    const old = readCoverage(projectRoot);
    if (old && factsOf(old) === factsOf(result)) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, checked: today, servers: result.servers, covered: result.covered, missing: result.missing || [], settled: result.settled !== false, ...(result.why ? { why: result.why } : {}) }, null, 2)}\n`);
    fs.renameSync(tmp, file);
    return true;
}
