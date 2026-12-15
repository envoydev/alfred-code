import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginsRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { frontmatterValue, injectedRuleText, listedTools } from '../always-on-surface.mts';
import { BRAND } from '../install/brand.mts';

// What a JSON file read from disk holds: the shape is the file's, not the type's.
export type Json = ReturnType<typeof JSON.parse>;
// `readJson`'s answer: the parsed value, the parse error, or a flag for a file that is not there.
interface JsonRead { value?: Json; error?: string; missing?: true }
// One settings layer the session merges: its scope and file, and what reading the file gave.
export interface Layer extends JsonRead { scope: string; file: string }
export interface Account { dir: string; accountFile: string; plugins: string }
// The names this repo ships, so an installed copy reads as the stack's and anything else as the project's own.
export interface Inventory { skills: Set<string>; rules: Set<string>; generated: Set<string>; plugins: Set<string> }
interface PluginMissing { name: string; market: string; missing: true }
interface PluginFound
{
    name: string; market: string; missing?: undefined; root: string; version: string; skills: string[]; commands: string[];
    commandNames: Record<string, string>; agents: string[]; hooks: Json[]; servers: Json; lsp: Json;
}
type Plugin = PluginMissing | PluginFound;
interface MemoryFile { source: string; chars: number; note: string; text?: string }

// A loader marker's first line, read: the member, its size, the session and the actor, and when the file was written.
interface Marker { member: string; chars: number; session: string; actor: string; unsent: string[]; at: number }
export interface Member { member: string; actor: string; parts: number; chars: number; unsent: string[] }

// The options `surface` reads; `main` fills them from the command line, so a flag's value is text.
export interface SurfaceOptions
{
    configDir?: string | undefined; env?: NodeJS.ProcessEnv; home?: string; inventory?: Inventory; withUser?: boolean; runHooks?: boolean;
    window?: string | number | undefined; listingFraction?: string | number | undefined; model?: string | undefined;
}

export const ROOT = path.join(import.meta.dirname, '..', '..');

export const readSoft = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
// { value } or { error }: a malformed file is a row of its own, never a crash and never silently empty.
export function readJson(file: string): JsonRead
{
    const text = readSoft(file);
    if (text === null) return { missing: true };
    try { return { value: JSON.parse(text.replace(/^\uFEFF/, '')) }; }
    catch (e) { return { error: (e as Error).message }; }
}
export const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const realOr = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const listMd = (dir: string): string[] => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return []; } };
// An agents folder's definitions as paths under it: a seat held as a folder `<name>/<name>.md` first, else a flat `<name>.md`.
export function listAgents(dir: string): string[]
{
    const out = new Map<string, string>();
    for (const f of listMd(dir)) out.set(f.slice(0, -3), f);
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => !n.endsWith('.md')); } catch { /* no folder */ }
    for (const n of names) if (fs.existsSync(path.join(dir, n, `${n}.md`))) out.set(n, path.join(n, `${n}.md`));
    return [...out.values()].sort();
}
export const bodyOf = (text: unknown): string => String(text).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
// The MCP servers a seat's `tools:` grants, each as its tool prefix (`mcp__<server>`, `mcp__plugin_<plugin>_<server>`):
// a whole-server grant is the prefix itself, a one-tool grant the prefix plus `__<tool>`.
export const grantedServers = (fm: string): string[] => [...new Set(listedTools(fm).replace(/^ \(Tools: |\)$/g, '').split(',').map((t) => t.trim())
    .filter((t) => t.startsWith('mcp__')).map((t) => `mcp__${t.slice('mcp__'.length).split('__')[0]}`))];

// The names this repo ships, so an installed copy reads as the stack's and anything else as the project's own.
export function stackInventory(root: string = ROOT): Inventory
{
    const names = (dir: string, pick: (file: string) => string): Set<string> => { try { return new Set(fs.readdirSync(dir).map(pick).filter(Boolean)); } catch { return new Set(); } };
    const skills = names(path.join(root, 'stack', 'skills'), (f: string) => f);
    const rules = names(path.join(root, 'stack', 'rules'), (f: string) => (f.endsWith('.md') ? f.slice(0, -3) : ''));
    // A generated rule is one a capture skill writes: named as `.claude/rules/<name>.md` in a stack skill.
    const generated = new Set<string>();
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.md'))
                for (const m of String(readSoft(p) || '').matchAll(/\.claude\/rules\/([a-z0-9-]+)\.md/g))
                    if (!rules.has(m[1] ?? '')) generated.add(m[1] ?? '');
        }
    };
    walk(path.join(root, 'stack', 'skills'));
    let plugins: string[] = [];
    const manifest = readJson(path.join(root, 'meta', 'stack-manifest.json')).value || {};
    plugins = (manifest.plugins || []).map((p: Json) => String((p && p.id) || p).split('@')[0]);
    return { skills, rules, generated, plugins: new Set(plugins) };
}

export function accountPaths({ configDir, env = process.env, home = os.homedir() }: { configDir?: string | undefined; env?: NodeJS.ProcessEnv; home?: string }): Account
{
    const dir = configDir || env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    // The installer's own rule: the account file sits in CLAUDE_CONFIG_DIR when one is set, else in the home dir.
    const accountFile = configDir || env.CLAUDE_CONFIG_DIR ? path.join(dir, '.claude.json') : path.join(home, '.claude.json');
    // The registry, the marketplace list and cache/ sit in the plugins root, which CLAUDE_CODE_PLUGIN_CACHE_DIR moves.
    return { dir, accountFile, plugins: pluginsRoot(env, dir) };
}

// Every settings layer the session merges, lowest first; each one read or reported unreadable.
export function settingsLayers(projectRoot: string, account: Account): Layer[]
{
    const layers: { scope: string; file: string }[] = [
        { scope: 'user', file: path.join(account.dir, 'settings.json') },
        { scope: 'project', file: path.join(projectRoot, '.claude', 'settings.json') },
        { scope: 'local', file: path.join(projectRoot, '.claude', 'settings.local.json') },
    ];
    return layers.map((l) => ({ ...l, ...readJson(l.file) }));
}

// enabledPlugins merged across the layers (a later layer wins a key), each spec with the scope that enabled it.
export function enabledPlugins(layers: readonly Layer[]): Map<string, string>
{
    const out = new Map<string, string>();
    for (const l of layers)
        for (const [spec, on] of Object.entries((l.value && l.value.enabledPlugins) || {}))
        {
            if (on === false) out.delete(spec);
            else if (on) out.set(spec, l.scope);
        }
    return out;
}

export const ownerOfPlugin = (spec: string, inventory: Inventory): string =>
{
    const [name = '', market] = spec.split('@');
    if (market === BRAND.marketplace) return 'house';
    return inventory.plugins.has(name) ? `plugin:${name}` : 'user';
};

// One enabled plugin's components, from its cache copy and its marketplace entry: the entry may carry every
// manifest field inline (a marketplace entry is a full manifest), and the default folders load beside them.
export function pluginComponents(spec: string, account: Account, projectRoot: string): Plugin
{
    // A spec is `<name>@<marketplace>`; one with no `@` reads as a plugin of no marketplace.
    const [name = '', market = ''] = spec.split('@');
    const registry = readJson(path.join(account.plugins, 'installed_plugins.json')).value || {};
    const rows = ((registry.plugins || {})[spec] || []);
    const here = realOr(projectRoot);
    const row = rows.find((r: Json) => r.scope !== 'user' && r.projectPath && realOr(r.projectPath) === here)
        || rows.find((r: Json) => r.scope === 'user') || rows[0];
    if (!row || !row.installPath || !isDir(row.installPath)) return { name, market, missing: true };
    const root = row.installPath;
    const markets = readJson(path.join(account.plugins, 'known_marketplaces.json')).value || {};
    const mpDir = (markets[market] && markets[market].installLocation) || path.join(account.plugins, 'marketplaces', market);
    const catalog = readJson(path.join(mpDir, '.claude-plugin', 'marketplace.json')).value || {};
    const entry = ((catalog.plugins || []).find((p: Json) => p && p.name === name)) || {};
    const manifest = readJson(path.join(root, '.claude-plugin', 'plugin.json')).value || {};
    const field = (k: string): Json => (entry[k] !== undefined ? entry[k] : manifest[k]);
    const asList = (v: Json): Json[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
    const inRoot = (p: unknown): string => path.join(root, String(p).replace(/^\.\//, ''));
    // `names`, for commands: a file one folder down is listed with its folder as one more segment (`mode/b.md` is
    // `<plugin>:mode:b`), as Claude Code names it when the commands FOLDER is listed or scanned by default.
    const commandNames: Record<string, string> = {};
    const mdFiles = (paths: Json, fallback: string, names: Record<string, string> | null = null): string[] =>
    {
        const list = asList(paths);
        const from = list.length ? list.map(inRoot) : [path.join(root, fallback)];
        const out: string[] = [];
        for (const p of from)
            if (isDir(p))
            {
                for (const f of listMd(p)) out.push(path.join(p, f));
                if (!names) continue;
                let subs: string[] = [];
                try { subs = fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { subs = []; }
                for (const sub of subs) for (const f of listMd(path.join(p, sub)))
                {
                    out.push(path.join(p, sub, f));
                    names[path.join(p, sub, f)] = `${sub}:${f.slice(0, -3)}`;
                }
            }
            else if (p.endsWith('.md') && fs.existsSync(p)) out.push(p);
        return out;
    };
    const skillDirs: string[] = [];
    for (const p of [...asList(field('skills')).map(inRoot), path.join(root, 'skills')])
    {
        if (!isDir(p)) continue;
        if (fs.existsSync(path.join(p, 'SKILL.md'))) skillDirs.push(p);
        else for (const d of fs.readdirSync(p)) if (fs.existsSync(path.join(p, d, 'SKILL.md'))) skillDirs.push(path.join(p, d));
    }
    const jsonOrObject = (v: Json): Json => (typeof v === 'string' ? readJson(inRoot(v)).value || {} : v || {});
    const hookMaps = [jsonOrObject(field('hooks')), readJson(path.join(root, 'hooks', 'hooks.json')).value || {}];
    const servers = { ...(readJson(path.join(root, '.mcp.json')).value || {}).mcpServers, ...jsonOrObject(field('mcpServers')) };
    const lsp = { ...(readJson(path.join(root, '.lsp.json')).value || {}), ...jsonOrObject(field('lspServers')) };
    return {
        name, market, root, version: row.version || '',
        skills: [...new Set(skillDirs)].map((d) => path.join(d, 'SKILL.md')),
        commands: mdFiles(field('commands'), 'commands', commandNames),
        commandNames,
        agents: mdFiles(field('agents'), 'agents'),
        hooks: hookMaps.map((h: Json) => (h && h.hooks && typeof h.hooks === 'object' && !Array.isArray(h.hooks) ? h.hooks : h)),
        servers: servers.mcpServers || servers,
        lsp,
    };
}

// The memory files a session loads at launch (code.claude.com/docs/en/memory, read 2026-10-16): CLAUDE.md,
// .claude/CLAUDE.md and CLAUDE.local.md in the project and every directory above it, root first; AGENTS.md and
// .claude/AGENTS.md in their place only while none of those three sits anywhere on that path. `@path` imports
// expand, four hops deep, skipping code spans and fenced blocks. The user's own ~/.claude/CLAUDE.md is --with-user's.
const CLAUDE_FILES = ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'];
const AGENTS_FILES = ['AGENTS.md', path.join('.claude', 'AGENTS.md')];
function importsOf(text: unknown): string[]
{
    const prose = String(text).replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '').replace(/`[^`\n]*`/g, '');
    return [...prose.matchAll(/(?:^|\s)@((?:~\/|\.{0,2}\/)?[^\s@`]*[/.][^\s@`]*)/g)].map((m) => (m[1] ?? '').replace(/[.,;:)]+$/, ''));
}
export function memoryFiles(projectRoot: string): MemoryFile[]
{
    const chain: string[] = [];
    for (let dir = projectRoot; ; dir = path.dirname(dir))
    {
        chain.unshift(dir);
        if (path.dirname(dir) === dir) break;
    }
    const present = (names: string[]): string[] => chain.flatMap((dir) => names.map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p)));
    const claude = present(CLAUDE_FILES);
    const found = claude.length ? claude : present(AGENTS_FILES);
    const out: MemoryFile[] = [];
    const seen = new Set<string>();
    const add = (abs: string, hops: number, via: string): void =>
    {
        if (seen.has(abs) || hops > 4) return;
        seen.add(abs);
        const shownAs = path.relative(projectRoot, abs) || path.basename(abs);
        const text = readSoft(abs);
        if (text === null) { out.push({ source: shownAs, chars: 0, note: `import from ${via} - missing` }); return; }
        const sent = injectedRuleText(text);
        out.push({ source: shownAs, chars: sent.length, note: via ? `imported by ${via}` : 'memory file', text: sent });
        for (const target of importsOf(text))
            add(target.startsWith('~/') ? path.join(os.homedir(), target.slice(2)) : path.resolve(path.dirname(abs), target), hops + 1, shownAs);
    };
    for (const f of found) add(f, 0, '');
    return out;
}

export const parseList = (fm: string, key: string): string[] =>
{
    const inline = frontmatterValue(fm, key);
    if (inline) return inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
    const m = new RegExp(`^${key}:[ \\t]*\\r?\\n((?:[ \\t]+-[ \\t]+.*(?:\\r?\\n|$))+)`, 'm').exec(fm);
    return m ? (m[1] ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, '').trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean) : [];
};

// The members the newest session entered (stage 5), a row per member and actor: a loader marker's first line, read from its end.
export function membersEntered(projectRoot: string, dir: string = path.join(projectRoot, '.alfred', 'state', 'sessions')): Member[]
{
    const one = (f: string, lines: string[] = String(readSoft(path.join(dir, f)) || '').split('\n'), w: string[] = (lines[0] ?? '').split(' ')): Marker | false => w[0] === '/' && w.length >= 5 && {
        member: w.slice(1, -3).join(' '), chars: Number(w[w.length - 3]), session: w[w.length - 2] ?? '', actor: w[w.length - 1] ?? '',
        unsent: lines.filter((l) => l.startsWith('/ not sent: ')).flatMap((l) => l.slice(12).split(', ')), at: fs.statSync(path.join(dir, f)).mtimeMs };
    const marks = (() => { try { return fs.readdirSync(dir).filter((f) => /^rules-.+-m-[\da-f]{12}-[1-5]$/.test(f)); } catch { return []; } })()
        .map((f) => one(f)).filter((m): m is Marker => m !== false && Number.isInteger(m.chars)).sort((a, b) => b.at - a.at);
    const rows = new Map<string, Member>();
    for (const m of marks.filter((x) => x.session === marks[0]?.session))
    {
        const r: Member = rows.get(`${m.member}\0${m.actor}`) || { member: m.member, actor: m.actor, parts: 0, chars: 0, unsent: [] };
        rows.set(`${m.member}\0${m.actor}`, { ...r, parts: r.parts + 1, chars: r.chars + m.chars, unsent: [...r.unsent, ...m.unsent] });
    }
    const key = (r: Member): string => `${r.member}\0${r.actor === 'main' ? '' : r.actor}`;   // by member, then actor, main first
    return [...rows.values()].sort((x, y) => (key(x) < key(y) ? -1 : 1));
}
