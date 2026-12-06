#!/usr/bin/env node
// awareness-state.js - the scripted half of /capture-awareness in ONE node pass: the precheck, the full
// inventory with a printed COUNT per layer (skills, seats, rules, MCP, plugins), the LIVE `claude mcp list`, the
// MCP routing rows, and with --write <docs-path>/awareness/AGENTS-AWARENESS.md composed from the agents reference's
// copy target, the compare, the write on differs, the post-write verify and the report lines; with --rule the
// generated .claude/rules/alfred-awareness.md, one @ import per awareness doc, and the removal of the rules it
// supersedes; with --state the chain ask's one line per part. Node built-ins only - no install, no network, and no
// per-skill fork (the shell loop it replaces measured 4m13s on Git Bash).
//
// Usage, from the project root:
//   node .claude/skills/capture-awareness/scripts/awareness-state.js --write [--refresh]
//   node .../awareness-state.js --rule                           the awareness rule, after the parts ran
//   node .../awareness-state.js --state                          one line per part, for the chain ask; always exits 0
//   node .../awareness-state.js                                  the inventory alone, nothing written
//   node .../awareness-state.js --body <composed-doc-file|->      the compare verdict for a hand-composed body
//   node .../awareness-state.js --verify <doc-file>              exits 1 on failure
//   --refresh         write over an empty precheck (the user asked, or the plugin state moved)
//   --project <dir>   the project root (default: the current directory)
//
// Every line it prints is a report field. A claim with no printed line behind it is not one.
import fs, { existsSync, realpathSync, type Dirent, type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ENTRY_FILE = fileURLToPath(new URL('./awareness-state.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

type Say = (label: string, value: string) => unknown;
interface DirEntry
{
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
}
interface SkillRow
{
    name: string;
    slashOnly: boolean;
    byDesign: boolean;
    clause: string;
    unreadable: string | null;
}
interface RuleRow
{
    name: string;
    globs: string[];
    pathScoped: boolean;
}
type Frontmatter = { ok: true; keys: Record<string, string>; bodyFrom: number } | { ok: false; error: string };
interface ManifestEntry
{
    name?: unknown;
    skills?: unknown[];
    agents?: unknown[];
    commands?: unknown;
}
interface PluginState
{
    state: string;
    installPath?: string | null;
    enabled?: unknown;
    servers?: string[] | null;
    scope?: string | null;
    projectPath?: string | null;
    skipped?: number;
}
interface PluginRow extends PluginState
{
    name: string;
}
interface PluginSetting
{
    on: boolean;
    file: string;
    own: boolean;
}
type ClaudeProbe = { ok: true; out: string } | { ok: false; reason: string };
interface McpRow
{
    name: string;
    state: string;
}
interface ListedPlugin
{
    id?: unknown;
    name?: unknown;
    projectPath?: unknown;
    mcpServers?: unknown;
    enabled?: unknown;
    installPath?: unknown;
    scope?: unknown;
}
interface RoutingEntry
{
    keys: string[];
    head: string | null;
    text: string;
}
type RoutingMap = Map<string, RoutingEntry>;
interface Slots
{
    dataRoot?: string;
    docsRoot?: unknown;
}
interface ServerRef
{
    name: string;
    plugin?: string;
}
interface SettingsFile
{
    enabledPlugins?: unknown;
    env?: Record<string, string>;
    permissions?: { deny?: unknown };
}
interface PrecheckHit
{
    path: string;
    mtime: number;
}
interface Precheck
{
    first: boolean;
    hits: PrecheckHit[];
    captured?: string;
    stampSame?: string;
}
interface PolicyBlock
{
    rev: string | null | undefined;
    lines: string[];
}
interface Facts
{
    captured: string;
    docs: string;
    rulePath: string;
    docRel: string;
    ruleText: string | null;
    pre: Precheck;
    noSource?: boolean;
    orchestrationRows: string[];
    seatsLine: string;
    routingRows: string[];
    pluginsLine: string | null;
    inventoryLine: string;
}
interface VerifyResult
{
    verdict?: string;
}
interface ComposeInput
{
    projectRoot: string;
    docs?: unknown;
    skillText?: string | null;
}
interface ComposedRule
{
    text: string | null;
    imports: string[];
    mapLine: boolean;
    error: string | null;
}
type MapHome = 'awareness' | 'architecture';
type DocKind = 'current' | 'stale' | 'unstamped' | 'absent';
interface DocState
{
    rel: string;
    kind: DocKind;
    stamp?: string | null;
    n?: number;
}
declare global
{
    // The stream handle blockingStdio reads, which Node has and its typings leave out.
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

const SKILL_DIR = path.resolve(import.meta.dirname, '..');
// The agents reference is the ONE home of the doc's copy target, the stamped usage policy and the routing map;
// SKILL.md holds the rule's copy target.
const AGENTS_REF = 'references/agents.md';
const AWARENESS_DIR = 'awareness';
const AGENTS_DOC = 'AGENTS-AWARENESS.md';
const INFO_DOC = 'PROJECT-INFO-AWARENESS.md';
const RESOURCES_DOC = 'RESOURCES-AWARENESS.md';
const RELATED_DOC = 'RELATED-PROJECTS-AWARENESS.md';
const USER_DOC = 'USER-AWARENESS.md';
const MAP_DOC = 'ARCHITECTURE-AWARENESS.md';
// The run book's two names: RUN-AND-DEBUG-AWARENESS.md since the 2026-10-29 split, PROJECT-AWARENESS.md before an update
// renames it - the first that exists, else the first (layout.mts runBookKey answers the same; a test holds them equal).
export const RUN_BOOK_NAMES: [string, string] = ['RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md'];
export const runBookOf = (docsDir: string): string => RUN_BOOK_NAMES.find((n) => statOf(path.join(docsDir, AWARENESS_DIR, n))) || RUN_BOOK_NAMES[0];
// The project part's byte budgets (spec 1.4): warned past, never trimmed.
const BUDGETS: Record<string, number> = { [INFO_DOC]: 2000, [RESOURCES_DOC]: 1500, [USER_DOC]: 4000 };
const RULE_REL = '.claude/rules/alfred-awareness.md';
// The rules the awareness rule replaces (the user's ruling of 2026-10-16: one rule of @ imports), each removed by --rule
// once what it pointed at is imported - the run book under either name - or, for the architecture marker, once the
// map's line is written (2026-10-29); the 1.x project-capabilities rule went the same way before them.
const MAP_LINE_COVERS = 'map line';
const SUPERSEDED_RULES: [string, string[]][] = [
    ['alfred-agent-awareness.md', [AGENTS_DOC]],
    ['alfred-project-awareness.md', RUN_BOOK_NAMES],
    ['alfred-related-context.md', [RELATED_DOC]],
    ['alfred-architecture.md', [MAP_LINE_COVERS]],
    ['baseline-project-capabilities.md', [AGENTS_DOC]],
];
// Where AGENTS-AWARENESS.md lives, from the docs root as the settings name it (relative or absolute).
const agentsDocPath = (projectRoot: string, docs: unknown): string => path.resolve(projectRoot, String(docs), AWARENESS_DIR, AGENTS_DOC);
const docLabel = (projectRoot: string, file: string): string => { const rel = relTo(projectRoot, file); return rel.startsWith('..') ? slash(file) : rel; };
// The orchestration skills that carry NO `disable-model-invocation` by design, so the architecture, code-quality
// and coverage loops can invoke them - they belong with the slash-only set in the rule, marked as the exception.
const MODEL_INVOCABLE_BY_DESIGN = new Set(['capture-awareness', 'capture-quality']);
// The record registers the browser server once per engine (`playwright-chrome`, ...), the upstream docs once as
// `playwright`: every name maps to the one routing row.
const PLAYWRIGHT_SERVER = /^playwright(?:-(?:chrome|msedge|firefox|webkit))?$/;
const CORE_PLUGIN = 'alfred-code';
const SEAT_ROLES = ['-solution-designer', '-implementer', '-verifier'];
const REQUIRED_HEADINGS = ['## Orchestration skills', '## Subagent seats', '## MCP routing'];

// ---------------------------------------------------------------- small IO helpers (all fail-soft)

const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
// A link (a store item linked into .claude) reads as what it points at; a dangling one as neither a folder nor a file.
const follow = (dir: string, e: Dirent): DirEntry => { if (!e.isSymbolicLink()) return e; const st = statOf(path.join(dir, e.name)); return { name: e.name, isDirectory: () => Boolean(st && st.isDirectory()), isFile: () => Boolean(st && st.isFile()) }; };
const readDir = (p: string): DirEntry[] => { try { return fs.readdirSync(p, { withFileTypes: true }).map((e) => follow(p, e)); } catch { return []; } };
const statOf = (p: string): Stats | null => { try { return fs.statSync(p); } catch { return null; } };
const slash = (p: string): string => p.split(path.sep).join('/');
const relTo = (root: string, p: string): string => slash(path.relative(root, p));
const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

function argOf(flag: string): string | undefined
{
    const i = process.argv.indexOf(flag);
    return i > -1 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

function today()
{
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------------------------------------------------------------- frontmatter, parsed by NODE

// A PyYAML import is not available everywhere and a run that died on ModuleNotFoundError still
// reported 'frontmatter parses' - so the parse is here, over the flat `key: value` block these
// rules and skills actually carry, and it says WHY it failed.
function parseFrontmatter(text: string | null): Frontmatter
{
    if (text === null) return { ok: false, error: 'file unreadable' };
    const lines = text.split(/\r?\n/);
    if (lines[0] !== '---') return { ok: false, error: 'no opening `---` on line 1' };
    const end = lines.indexOf('---', 1);
    if (end === -1) return { ok: false, error: 'no closing `---`' };
    const keys: Record<string, string> = {};
    let last: string | null = null;
    for (let i = 1; i < end; i++)
    {
        const line = lines[i] as string;
        if (line.trim() === '') continue;
        const m = /^([A-Za-z0-9_.-]+):[ \t]*(.*)$/.exec(line);
        if (m)
        {
            if (Object.prototype.hasOwnProperty.call(keys, m[1] as string)) return { ok: false, error: `duplicate key \`${m[1]}\`` };
            last = m[1] as string;
            keys[last] = m[2] as string;
        }
        else if (last && /^[ \t]+\S/.test(line)) keys[last] += ` ${line.trim()}`;
        else return { ok: false, error: `line ${i + 1} is not \`key: value\`: ${collapse(line).slice(0, 60)}` };
    }
    if (Object.keys(keys).length === 0) return { ok: false, error: 'the frontmatter block is empty' };
    return { ok: true, keys, bodyFrom: end + 1 };
}

// The row is a ROUTER, not the skill's documentation: house first sentences run 460-588 chars, so
// the cap is the first CLAUSE at 120.
function firstClause(desc: string | undefined): string
{
    if (!desc) return '';
    const d = collapse(desc).replace(/^["']/, '').replace(/["']$/, '');
    return (d.split(/\.\s|\s-\s/)[0] as string).slice(0, 120).trim();
}

// ---------------------------------------------------------------- the layers

function scanSkills(dir: string): SkillRow[]
{
    const out: SkillRow[] = [];
    for (const e of readDir(dir))
    {
        if (!e.isDirectory()) continue;
        const text = readText(path.join(dir, e.name, 'SKILL.md'));
        if (text === null) continue;
        const fm = parseFrontmatter(text);
        const keys: Record<string, string> = fm.ok ? fm.keys : {};
        const name = collapse(keys.name || e.name);
        out.push({
            name,
            slashOnly: /^true$/i.test(collapse(keys['disable-model-invocation'] || '')),
            byDesign: MODEL_INVOCABLE_BY_DESIGN.has(name),
            clause: firstClause(keys.description),
            unreadable: fm.ok ? null : fm.error,
        });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

// A seat is a flat `<name>.md` or a folder `<name>/<name>.md` (the store layout; a link to one reads as the folder).
const scanAgents = (dir: string): string[] => readDir(dir)
    .filter((e) => (e.isFile() && e.name.endsWith('.md')) || (e.isDirectory() && readText(path.join(dir, e.name, `${e.name}.md`)) !== null))
    .map((e) => e.name.replace(/\.md$/, ''))
    .sort((a, b) => a.localeCompare(b));

// A seat from another plugin is addressable ONLY as `<plugin>:<agent>`; the core's seats are linked bare. The
// family is the bare part, so the prefix comes off first.
const bareSeat = (s: unknown): string => String(s).replace(/^[A-Za-z0-9_-]+:/, '');

function seatFamilies(seats: string[]): string[]
{
    const fams = new Set<string>();
    for (const raw of seats)
    {
        const s = bareSeat(raw);
        for (const role of SEAT_ROLES) if (s.endsWith(role)) fams.add(s.slice(0, -role.length));
    }
    return [...fams].sort((a, b) => a.localeCompare(b));
}

function scanRules(dir: string): RuleRow[]
{
    const out: RuleRow[] = [];
    for (const e of readDir(dir))
    {
        if (!e.isFile() || !e.name.endsWith('.md')) continue;
        const fm = parseFrontmatter(readText(path.join(dir, e.name)));
        const raw = fm.ok ? (fm.keys.paths || '') : '';
        const globs = raw ? collapse(raw).replace(/^\[|\]$/g, '').split(',').map((g) => g.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
        out.push({ name: e.name.replace(/\.md$/, ''), globs, pathScoped: globs.length > 0 });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- the plugin-covered branch

// An install whose skills and agents come only from a plugin has no `.claude/skills` at all, and
// that is a NAMED branch, not an empty inventory. The roots are the ENABLED plugins this project
// actually carries - each listing row names its own `installPath` - never a walk of the config
// dir, which would sweep in every marketplace clone and every stale cached version on the machine.
// The entry's OWN item lists, read from the marketplace manifest that ships in the plugin root.
// Returns null when there is no such entry - a plugin with its own root, or a manifest shape this
// does not know - and the caller falls back to scanning the directory.
function entryItems(installPath: string, pluginName: string): { skills: SkillRow[]; agents: string[] } | null
{
    let entry: ManifestEntry | undefined;
    // The plugin's own manifest when it names the plugin and lists its items (the core since the catalog left its repo,
    // 2026-11-14), else a marketplace manifest shipped at the root (an older core).
    try
    {
        const own = JSON.parse(fs.readFileSync(path.join(installPath, '.claude-plugin', 'plugin.json'), 'utf8'));
        if (own && own.name === pluginName && (own.skills || own.agents || own.commands)) entry = own;
    }
    catch { /* none of its own: the marketplace manifest below */ }
    if (!entry) try
    {
        const mk = JSON.parse(fs.readFileSync(path.join(installPath, '.claude-plugin', 'marketplace.json'), 'utf8'));
        entry = (mk.plugins || []).find((x: ManifestEntry | null) => x && x.name === pluginName);
    }
    catch { return null; }
    // An entry that exists and lists nothing ships nothing - an MCP entry, or the 1.x hooks alias.
    // Returning null there sent it to the directory scan, which handed back all 43 of the shared
    // root's seats under its name (measured: 85 seats where the truth is 42 plus one local extra).
    if (!entry) return null;
    const abs = (rel: unknown) => path.join(installPath, String(rel).replace(/^\.\//, ''));
    const skills: SkillRow[] = [];
    for (const rel of entry.skills || [])
    {
        const dir = abs(rel);
        const text = readText(path.join(dir, 'SKILL.md'));
        if (text === null) continue;
        const fm = parseFrontmatter(text);
        const keys: Record<string, string> = fm.ok ? fm.keys : {};
        const name = collapse(keys.name || path.basename(dir));
        skills.push({
            name,
            slashOnly: /^true$/i.test(collapse(keys['disable-model-invocation'] || '')),
            byDesign: MODEL_INVOCABLE_BY_DESIGN.has(name),
            clause: firstClause(keys.description),
            unreadable: fm.ok ? null : fm.error,
        });
    }
    const agents = (entry.agents || []).map((rel: unknown) => path.basename(String(rel)).replace(/\.md$/, ''));
    return { skills: skills.sort((a, b) => a.name.localeCompare(b.name)), agents: agents.sort((a, b) => a.localeCompare(b)) };
}

function pluginCoveredLayers(pluginRows: PluginRow[]): { skills: SkillRow[]; seats: string[]; from: string[] }
{
    const skills: SkillRow[] = [];
    const seats: string[] = [];
    const from: string[] = [];
    for (const p of pluginRows)
    {
        if (p.state !== 'enabled' || !p.installPath) continue;
        // Two shapes. A plugin with its own root ships `skills/` and `agents/` there and a
        // directory scan is exact. A plugin that SHARES a repo root with its siblings (this stack,
        // from the release that moved them) has the WHOLE repo in its cache, so a scan counts every
        // sibling's items as its own - measured at 860 seats across 20 entries where the truth is
        // 43. The marketplace manifest inside that root is what says which items the entry ships,
        // so it is read first and the scan is only the fallback.
        const listed = entryItems(p.installPath, p.name);
        const s = listed ? listed.skills : [...scanSkills(path.join(p.installPath, 'skills')), ...scanSkills(path.join(p.installPath, 'stack', 'skills'))];
        const a = listed ? listed.agents : [...scanAgents(path.join(p.installPath, 'agents')), ...scanAgents(path.join(p.installPath, 'stack', 'agents'))];
        if (s.length || a.length) from.push(p.name);
        skills.push(...s);
        // The DISPATCH name, which is the only one that resolves - the rule this generates is read at dispatch
        // time. The core's seats are linked under their bare names, so only another plugin's seat is prefixed.
        seats.push(...a.map((name) => (p.name === CORE_PLUGIN ? name : `${p.name}:${name}`)));
    }
    const seen = new Set();
    return {
        skills: skills.filter((s) => (seen.has(s.name) ? false : seen.add(s.name))).sort((a, b) => a.name.localeCompare(b.name)),
        seats: [...new Set(seats)].sort((a, b) => a.localeCompare(b)),
        from,
    };
}

// The seats `permissions.deny` switches off, merged across the account, project and local settings
// (deny rules merge across scopes) - `Agent(<dispatch name>)`, the exact name Claude Code matches. From
// 2.1.0 the core carries every seat and the project denies each one it did not pick: a denied seat is
// not in the listing (spike S3) and fails at dispatch, so the rule must never route to one. An
// unreadable file denies nothing.
function deniedSeats(projectRoot: string): Set<string>
{
    const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const out = new Set<string>();
    for (const file of [path.join(account, 'settings.json'), path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json')])
    {
        let data: SettingsFile | null = null;
        try { data = JSON.parse(readText(file) || 'null'); } catch { data = null; }
        const deny = data && data.permissions && Array.isArray(data.permissions.deny) ? data.permissions.deny : [];
        for (const rule of deny)
        {
            const m = /^Agent\(([^()\s]+)\)$/.exec(String(rule).trim());
            if (m) out.add(m[1] as string);
        }
    }
    return out;
}

// ---------------------------------------------------------------- the CLI probes

// Run from the project root: `plugin list` reports `enabled` for the directory it runs in, and `mcp list` reads that
// directory's project scope - a run with `--project` elsewhere would otherwise read the caller's folder.
function claude(args: string[], timeoutMs: number, cwd?: string): ClaudeProbe
{
    const r = spawnSync(`claude ${args.join(' ')}`, { shell: true, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, ...(cwd && statOf(cwd) ? { cwd } : {}) });
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') return { ok: false, reason: `timed out at ${Math.round(timeoutMs / 1000)}s` };
    if (r.signal) return { ok: false, reason: `killed (${r.signal})` };
    const out = `${r.stdout || ''}`;
    if (r.error || r.status === 127 || (!out.trim() && /not found|not recognized/i.test(`${r.stderr || ''}`))) return { ok: false, reason: 'CLI absent' };
    if (r.status !== 0 && !out.trim()) return { ok: false, reason: `exit ${r.status}` };
    return { ok: true, out };
}

// Order matters: the CLI's failure row reads `Failed to connect`, so a connected-first test would
// report a dead server as live - the one claim in this block nothing downstream can catch.
const mcpState = (s: string): string => (/fail|error|refus|timed out/i.test(s) ? 'failed'
    : /disabl/i.test(s) ? 'disabled'
        : /connect/i.test(s) ? 'connected'
            : (s.replace(/[^\x20-\x7E]/g, '').trim() || 'unknown'));

// `claude mcp list` prints `<name>: <target> - <state>`. The name may carry spaces (a connector
// reaching the session from the account or the harness), and those rows are the whole reason the
// file alone is not the inventory - a run that read `.mcp.json` only wrote 'no issue-tracker
// connector is registered' while 41 of that connector's tools were live in the same session.
function parseMcpList(out: string): McpRow[]
{
    const rows: McpRow[] = [];
    for (const line of out.split(/\r?\n/))
    {
        const t = line.trim();
        if (!t || /^Checking MCP server/i.test(t)) continue;
        const m = /^(\S.*?):[ \t]+(.*)$/.exec(t);
        if (!m) continue;
        const rest = m[2] as string;
        const dash = rest.lastIndexOf(' - ');
        rows.push({ name: (m[1] as string).trim(), state: mcpState(dash > -1 ? rest.slice(dash + 3) : '') });
    }
    return rows;
}

// A project path as the listing's `projectPath` is compared: a Windows drive path case-blind, separators and a trailing
// one folded (`c:\WINDOWS\...` and `C:/Windows/.../` are one folder - the file system says so), a POSIX one through
// realpath and case-exact. Audit 2026-10-11 SD07, session 7be545ce: a case-exact compare dropped the project's own row
// and the refresh wrote that drop into the always-on rule. A copy of the installer's plugins.js projectKey (this script
// ships without the installer); path-key.test.mts runs one table through both.
// listing-key: a drive-letter path case-folded, any other path its real path with its case kept - the plugin listing's own compare (bug 5 of the complexity audit, Task 5's probe).
export function projectKey(p: unknown, platform: string = process.platform): string
{
    const s = String(p);
    const real = (native: boolean) => { try { return native ? fs.realpathSync.native(s) : fs.realpathSync(s); } catch { return null; } };
    if (/^[A-Za-z]:[\\/]/.test(s)) return path.win32.resolve(platform === 'win32' ? real(true) || real(false) || s : s).replace(/\\/g, '/').toLowerCase();
    return (real(false) || path.resolve(s)).split(path.sep).join('/');
}
// The install scopes, narrowest first: a plugin at several is decided by its narrowest row here, as enabledPlugins
// precedence decides it (local over project over user). A row naming no scope ranks by its projectPath.
const SCOPES = ['local', 'project', 'user', 'managed'];
const scopeRank = (row: PluginState): number => (row.scope && SCOPES.includes(row.scope) ? SCOPES.indexOf(row.scope) : (row.projectPath ? 1 : 2));
// `enabled` is a boolean on every CLI that prints --json; anything else is no answer, never 'enabled' (ce9d4811: the
// first row that passed the path filter decided, and a non-false value read as enabled).
const stateOf = (enabled: unknown): string => (enabled === true ? 'enabled' : enabled === false ? 'disabled' : 'unclear');

export function parsePluginList(out: string, projectRoot: string, { platform = process.platform }: { platform?: string } = {}): PluginRow[]
{
    const here = projectKey(projectRoot, platform);
    const byName = new Map<string, PluginState>();
    const skipped = new Map<string, number>();
    let rows: ListedPlugin[] | null = null;
    try
    {
        const data = JSON.parse(out);
        rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : null);
    }
    catch { rows = null; }
    if (rows)
    {
        for (const e of rows)
        {
            if (!e || typeof e !== 'object') continue;
            const name = String(e.id || e.name || '').split('@')[0];
            if (!name) continue;
            // The listing is machine-global: a row carrying another repo's projectPath is a sibling's.
            if (e.projectPath && projectKey(String(e.projectPath), platform) !== here) { skipped.set(name, (skipped.get(name) || 0) + 1); continue; }
            // `mcpServers` is on the rows of a plugin that declares a server, keyed by server name.
            const servers = e.mcpServers && typeof e.mcpServers === 'object' && !Array.isArray(e.mcpServers) ? Object.keys(e.mcpServers) : null;
            const row = { state: stateOf(e.enabled), enabled: e.enabled, installPath: e.installPath ? String(e.installPath) : null, servers,
                scope: e.scope ? String(e.scope) : null, projectPath: e.projectPath ? String(e.projectPath) : null };
            const prev = byName.get(name);
            if (!prev || scopeRank(row) < scopeRank(prev)) byName.set(name, row);
        }
        for (const [name, row] of byName) row.skipped = skipped.get(name) || 0;
    }
    else
    {
        // An older CLI without --json prints blocks: `❯ <name>@<marketplace>` then `Status: <word>`.
        // It names no installPath, so a plugin-covered inventory cannot be read off it.
        let name: string | null = null;
        for (const line of out.split(/\r?\n/))
        {
            const head = /^\s*\S?\s*([A-Za-z0-9_.-]+)@[A-Za-z0-9_.-]+\s*$/.exec(line);
            if (head) { name = head[1] as string; if (!byName.has(name)) byName.set(name, { state: 'enabled', installPath: null }); continue; }
            const st = /^\s*Status:\s*\S?\s*([A-Za-z]+)/.exec(line);
            if (st && name) byName.set(name, { state: (st[1] as string).toLowerCase(), installPath: null });
        }
    }
    return [...byName].map(([name, row]) => ({ name, ...row })).sort((a, b) => a.name.localeCompare(b.name));
}

// The deciding row per plugin, said: its scope and whose path, and how many other projects' rows were skipped - so a
// state on the Plugins line is a read row, never an inference (ce9d4811, 7be545ce).
const decidingRow = (p: PluginRow): string => `${p.name}: ${p.state} - row ${p.scope || 'no scope'}${p.projectPath ? ', this project\'s path' : ', no projectPath'}`
    + `${p.skipped ? `; ${p.skipped} other project row(s) skipped` : ''}`;

// The plugin rows checked against what the settings say (local over project over user, `enabledPlugins`), so a
// disagreement prints as one instead of the CLI's word alone: a row whose state the settings contradict, or whose
// `enabled` is no boolean, is `state unclear: CLI <x> / settings <y>`; a plugin THIS project's settings enable that no
// row for this path carries is listed as exactly that (7be545ce: csharp-lsp vanished from the rule with no row at all).
// Each one is a FLAG line. No commas inside a state: the Plugins line is comma-separated.
export function crossCheckPlugins(rows: PluginRow[], settings: Map<string, PluginSetting>): { rows: PluginRow[]; flags: string[] }
{
    const flags: string[] = [];
    const out = rows.map((p): PluginRow =>
    {
        const s = settings.get(p.name);
        const said = s ? `${s.on ? 'enabled' : 'disabled'} in ${s.file}` : 'none';
        if (p.state === 'unclear' || (s && p.state !== (s.on ? 'enabled' : 'disabled') && (p.state === 'enabled' || p.state === 'disabled')))
        {
            const cli = p.state === 'unclear' ? `enabled=${JSON.stringify(p.enabled)}` : p.state;
            flags.push(`${p.name}: the CLI row says ${cli}, the settings say ${said} - state unclear, read neither as the answer`);
            return { ...p, state: `state unclear: CLI ${cli} / settings ${said}` };
        }
        return p;
    });
    for (const [name, s] of settings)
    {
        if (!s.on || !s.own || out.some((p) => p.name === name)) continue;
        out.push({ name, state: `enabled in .claude/${s.file} - no CLI row for this path`, installPath: null, servers: null });
        flags.push(`${name}: .claude/${s.file} enables it, and \`claude plugin list\` has no row for this path - installed for another project only, or not at all`);
    }
    return { rows: out.sort((a, b) => a.name.localeCompare(b.name)), flags };
}

// The plugin probe, parsed, checked against the settings, and the Plugins line it gives - one home, read by the
// inventory and by --verify, so the rule and its check say the same thing.
function probePlugins(projectRoot: string)
{
    const probe = claude(['plugin', 'list', '--json'], 30000, projectRoot);
    const parsed = probe.ok ? parsePluginList(probe.out, projectRoot) : [];
    const checked = probe.ok ? crossCheckPlugins(parsed, settingsPluginState(projectRoot)) : { rows: [], flags: [] };
    return { probe, parsed, checked, line: checked.rows.map((p) => `${p.name} (${p.state})`).join(', ') || 'none' };
}
// `name (state)` entries of a Plugins line, as a map; a state never holds a comma, so the split is exact.
export const pluginEntries = (line: unknown): Map<string, string> => new Map(String(line).split(/,\s+(?=[^,()]+\s\()/).map((e) => /^(.+?)\s\((.*)\)$/.exec(e.trim())).filter((m): m is RegExpExecArray => m !== null).map((m): [string, string] => [m[1] as string, m[2] as string]));

// ---------------------------------------------------------------- the routing map

const routingKey = (name: string): string => (PLAYWRIGHT_SERVER.test(name) ? 'playwright' : name);

// A row names one server, or several that share it (`- \`a\`, \`b\` - ...`): every name maps to the same entry.
export function routingMap(): RoutingMap
{
    const lines = (readText(path.join(SKILL_DIR, AGENTS_REF)) || '').split(/\r?\n/);
    const start = lines.findIndex((l) => /^The routing map/.test(l));
    const map: RoutingMap = new Map();
    if (start === -1) return map;
    let cur: RoutingEntry | null = null;
    for (let i = start + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^#{1,6} /.test(l)) break;
        if (/^- /.test(l))
        {
            const head = /^- ((?:`[^`]+`)(?:, `[^`]+`)*) - /.exec(l);
            const keys = head ? [...(head[1] as string).matchAll(/`([^`]+)`/g)].map((m) => m[1] as string) : [];
            cur = { keys, head: head ? head[1] as string : null, text: l.trim() };
            for (const key of keys) map.set(key, cur);
        }
        else if (cur && /^[ \t]+\S/.test(l)) cur.text += ` ${l.trim()}`;
        else if (l.trim() === '') cur = null;
    }
    return map;
}

// THE DATA ROOT a row names (`<data root>`): always `.alfred` under the project root (the fixed root, 3.11.0).
export const dataRoot = (_projectRoot?: string): string => '.alfred';

// The literal values a row carries into the rule: the generated rule is a pointer and cannot itself hold
// the slot it exists to resolve (a desktop row told the model to write `<data root>/...`).
export function fillSlots(row: string, slots: Slots = {}): string
{
    let out = row;
    if (slots.dataRoot) out = out.replace(/<data root>/g, slots.dataRoot);
    if (slots.docsRoot) out = out.replace(/<docs-path>/g, String(slots.docsRoot).replace(/[\\/]+$/, ''));
    return out;
}
const UNRESOLVED_SLOT = /<(data root|docs-path|server)>/g;

// Every row here is for a server REGISTERED in .mcp.json (every add-back line of the 2.0.0 cut lands
// there), and a registration's tools are `mcp__<name>__<tool>`. The catalog rows name the plugin
// spelling, `mcp__plugin_<name>_<name>__<tool>`, which finds nothing for a registration - so a row is
// re-spelled to the bare form before it is printed (R63).
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function routingRow(name: string, map: RoutingMap, slots?: Slots): string
{
    const key = routingKey(name);
    const hit = map.get(key);
    if (!hit) return `- \`${name}\` - routing: see project docs. first call: \`ToolSearch select:\` plus the \`mcp__${name}__*\` names the session's own listing shows.`;
    let row = collapse(hit.text).replace(/<server>/g, name);
    if (key !== name) row = row.replace(`\`${key}\``, `\`${name}\``);
    return fillSlots(row.replace(new RegExp(`mcp__plugin_${escapeRe(name)}_${escapeRe(name)}__`, 'g'), `mcp__${name}__`), slots);
}

// A server an enabled PLUGIN provides - the default route, where nothing sits in .mcp.json (pilot 2:
// the empty routing block meant 'None registered' in the rule and 0 MCP calls in 12 cells). Its tools
// are `mcp__plugin_<plugin>_<server>__<tool>`: the catalog's own spelling for the stack's servers,
// whose plugin and server share a name, and re-spelled for one whose names differ.
export function pluginRoutingRow(plugin: string, server: string, map: RoutingMap, slots?: Slots): string
{
    const key = routingKey(server);
    const hit = map.get(key);
    if (!hit) return `- \`${server}\` - routing: see project docs. first call: \`ToolSearch select:\` plus the \`mcp__plugin_${plugin}_${server}__*\` names the session's own listing shows.`;
    let row = collapse(hit.text).replace(/<server>/g, server);
    if (key !== server) row = row.replace(`\`${key}\``, `\`${server}\``);
    return fillSlots(row.replace(new RegExp(`mcp__plugin_${escapeRe(server)}_${escapeRe(server)}__`, 'g'), `mcp__plugin_${plugin}_${server}__`), slots);
}

// Every row, in the order the servers come (registrations, then plugin servers): a row several servers
// share is printed ONCE, at its first server, naming only the ones present - a server the install lacks is not
// claimed. Its text names no tool, so it needs no re-spelling for either route.
export function routingRowsFor(servers: ServerRef[], map: RoutingMap, slots?: Slots): string[]
{
    const out: string[] = [];
    const done = new Set<RoutingEntry>();
    for (const s of servers)
    {
        const hit = map.get(routingKey(s.name));
        if (hit && hit.keys.length > 1)
        {
            if (done.has(hit)) continue;
            done.add(hit);
            const present = hit.keys.filter((k) => servers.some((o) => routingKey(o.name) === k));
            out.push(fillSlots(collapse(hit.text).replace(hit.head as string, present.map((k) => `\`${k}\``).join(', ')), slots));
        }
        else out.push(s.plugin ? pluginRoutingRow(s.plugin, s.name, map, slots) : routingRow(s.name, map, slots));
    }
    return out;
}

// `enabledPlugins` of the project's own settings, the local file winning a key both name.
function settingsPlugins(projectRoot: string): Map<string, boolean>
{
    const merged = new Map<string, boolean>();
    for (const file of ['settings.json', 'settings.local.json'])
    {
        let settings: SettingsFile | null = null;
        try { settings = JSON.parse(readText(path.join(projectRoot, '.claude', file)) || 'null'); }
        catch { settings = null; }
        const map: unknown = settings && typeof settings === 'object' ? settings.enabledPlugins : null;
        if (map && typeof map === 'object' && !Array.isArray(map)) for (const [id, on] of Object.entries(map)) merged.set(String(id).split('@')[0] as string, on === true);
    }
    return merged;
}

// `enabledPlugins` as the settings resolve it for this project - the account file, then the project's settings.json, then
// its settings.local.json, the later winning - each value with the file that set it; `own` marks the project's two.
export function settingsPluginState(projectRoot: string, env: NodeJS.ProcessEnv = process.env): Map<string, PluginSetting>
{
    const state = new Map<string, PluginSetting>();
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const files: [string, string, boolean][] = [[account, 'account settings.json', false],
        [path.join(projectRoot, '.claude', 'settings.json'), 'settings.json', true],
        [path.join(projectRoot, '.claude', 'settings.local.json'), 'settings.local.json', true]];
    for (const [file, label, own] of files)
    {
        let settings: SettingsFile | null = null;
        try { settings = JSON.parse(readText(file) || 'null'); }
        catch { settings = null; }
        const map: unknown = settings && typeof settings === 'object' ? settings.enabledPlugins : null;
        if (map && typeof map === 'object' && !Array.isArray(map)) for (const [id, on] of Object.entries(map)) state.set(String(id).split('@')[0] as string, { on: on === true, file: label, own });
    }
    return state;
}

// The servers the enabled plugins provide, one per server name. The CLI's listing is the authority
// when it answered (it resolves every scope and names each plugin's servers); a row from a CLI too old
// to carry `mcpServers` counts by the catalog's names. With no CLI, the project settings' enabledPlugins
// stand in, by the same catalog names - a plugin the catalog does not name cannot be judged from a key.
function pluginServers(projectRoot: string, pluginProbe: ClaudeProbe, pluginRows: PluginRow[], map: RoutingMap): { plugin: string; server: string }[]
{
    const out: { plugin: string; server: string }[] = [];
    const known = (name: string) => map.has(routingKey(name));
    if (pluginProbe.ok)
    {
        for (const p of pluginRows)
        {
            if (p.state !== 'enabled') continue;
            for (const server of p.servers || (known(p.name) ? [p.name] : [])) out.push({ plugin: p.name, server });
        }
    }
    else
    {
        for (const [name, on] of settingsPlugins(projectRoot)) if (on && known(name)) out.push({ plugin: name, server: name });
    }
    const seen = new Set<string>();
    return out.filter((s) => (seen.has(s.server) ? false : seen.add(s.server))).sort((a, b) => a.server.localeCompare(b.server));
}

// ---------------------------------------------------------------- the project, and the live rule

// This script has no hook-prelude.mts to share, so it reads the key itself. The docs root is <data root>/docs (2.8.0, the
// user's ruling of 2026-10-20); a leftover ALFRED_CODE_DOCS_PATH, which an update moves and removes, is still read first
// for the 2.x line.
const DOCS_PATH_KEYS = ['ALFRED_CODE_DOCS_PATH'];

export function docsRoot(projectRoot: string): { value: string; from: string }
{
    for (const key of DOCS_PATH_KEYS)
    {
        if (process.env[key]) return { value: process.env[key], from: `${key} in the environment` };
    }
    // A local-scope install writes the key into settings.local.json, which is read over settings.json (R99).
    for (const file of ['settings.local.json', 'settings.json'])
    {
        try
        {
            const env: Record<string, string> = (JSON.parse(readText(path.join(projectRoot, '.claude', file)) || '{}') || {}).env || {};
            for (const key of DOCS_PATH_KEYS)
            {
                if (env[key]) return { value: env[key], from: `${key} in .claude/${file} env` };
            }
        }
        catch { /* a malformed settings file is the next one's case, not a failure */ }
    }
    return { value: `${dataRoot(projectRoot)}/docs`, from: 'the data root\'s docs/' };
}

// This script ships inside a skill with no installer module beside it, so it names the stamp itself.
const STAMPS = ['.claude/alfred-code.stamp'];

function installStamp(projectRoot: string): string | null
{
    const text = STAMPS.map((f) => readText(path.join(projectRoot, f))).find((t) => t !== null) ?? null;
    if (text === null) return null;
    const pick = (k: string) => (new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(text) || [])[1];
    const sha = (pick('sha') || '').trim();
    const version = (pick('version') || '').trim();
    if (!sha && !version) return null;
    return `${version || 'no version'}@${sha.slice(0, 7) || 'no sha'}`;
}

// The precheck the shell form could never make print empty: its `find ... -newer` listed the start
// DIRECTORIES, whose mtime moves on every child create or rename (the rule's own save included),
// and `head -3` then filled with those three directories and hid the real changed files. FILES
// only, the generated rules excluded, newest first, and a COUNT before the names.
function precheck(projectRoot: string, rulePath: string): Precheck
{
    const ruleStat = statOf(rulePath);
    if (!ruleStat) return { first: true, hits: [] };
    const skipName = (n: string) => /^(alfred|baseline)-project-/.test(n) || ['project-code-style.md', 'alfred-awareness.md', 'alfred-agent-awareness.md', 'alfred-related-context.md', 'alfred-architecture.md'].includes(n);
    const hits: PrecheckHit[] = [];
    const visit = (p: string, depth: number): void =>
    {
        const st = statOf(p);
        if (!st) return;
        if (st.isDirectory())
        {
            if (depth > 6) return;
            for (const e of readDir(p)) visit(path.join(p, e.name), depth + 1);
            return;
        }
        if (!st.isFile() || skipName(path.basename(p)) || path.resolve(p) === path.resolve(rulePath)) return;
        if (st.mtimeMs > ruleStat.mtimeMs) hits.push({ path: relTo(projectRoot, p), mtime: st.mtimeMs });
    };
    for (const src of ['.claude/skills', '.claude/agents', '.claude/rules', '.alfred/stack/rules', '.mcp.json', ...STAMPS])
    {
        visit(path.join(projectRoot, src), 0);
    }
    hits.sort((a, b) => b.mtime - a.mtime);
    const captured = ((/^Captured:\s*(.+)$/m.exec(readText(rulePath) || '') || [])[1] || 'no Captured: line').trim();
    // Every update rewrites the stamp, a no-op one included, so a newer stamp alone said drift after each update and
    // the full compose that followed came out identical. When the stamp is the ONLY newer file, its revision is
    // compared with the one the rule's `Captured: <date> from <version>@<sha>` line recorded: the same revision is
    // no drift. A stamp with no revision, or a rule with no `from`, stays drift.
    const recorded = (/\bfrom\s+(\S+)\s*$/.exec(captured) || [])[1];
    const live = installStamp(projectRoot);
    if (hits.length && hits.every((h) => STAMPS.includes(h.path)) && live && recorded === live)
    {
        return { first: false, hits: [], captured, stampSame: live };
    }
    return { first: false, hits, captured };
}

const sectionsOf = (text: string | null): Map<string, string> =>
{
    const map = new Map<string, string>();
    let head = '(preamble)';
    let buf: string[] = [];
    for (const line of (text || '').split(/\r?\n/))
    {
        if (/^## /.test(line)) { map.set(head, buf.join('\n').trim()); head = line.trim(); buf = []; }
        else buf.push(line);
    }
    map.set(head, buf.join('\n').trim());
    return map;
};

const normalize = (t: string | null): string => (t || '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');

// The Captured line is the run's date, so it never counts as a change: an identical rewrite stays skipped on a later day.
const withoutCaptured = (t: string): string => t.replace(/^Captured:.*\n/m, '');

// The policy block ships VERBATIM from the skill - it is the ONE home of the house usage policy and
// its `policy-rev` stamp is what tells a current copy from a two-release-old one. The skill's copy
// carries the `<docs-path>` placeholder the generated rule must resolve, so the comparison puts it
// back before it compares.
function policyBlock(text: string | null): PolicyBlock
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /<!--\s*policy-rev:\s*[0-9a-f]+\s*-->/.test(l));
    if (at === -1) return { rev: null, lines: [] };
    const rev = (/policy-rev:\s*([0-9a-f]+)/.exec(lines[at] as string) || [])[1];
    const body = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const line = lines[i] as string;
        if (/^#{1,6} /.test(line) || /^```/.test(line)) break;
        body.push(line);
    }
    return { rev, lines: body.map((l) => l.trim()).filter(Boolean) };
}

function mcpRowsOf(text: string | null): string[] | null
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /^## MCP routing\s*$/.test(l));
    if (at === -1) return null;
    const rows: string[] = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^## /.test(l)) break;
        if (/^- /.test(l)) rows.push(l.trim());
        else if (rows.length && /^[ \t]+\S/.test(l)) rows[rows.length - 1] += ` ${l.trim()}`;
    }
    return rows;
}

// ---------------------------------------------------------------- the three modes

// The inventory every mode prints, and the facts --write composes the rule from - one pass, so the rule carries
// exactly the rows the block printed.
function inventory(projectRoot: string)
{
    const out: string[] = [];
    const facts = {} as Facts;
    const say: Say = (label: string, value: string) => out.push(`${(`${label}:`).padEnd(11)}${value}`);
    const sub = (line: string) => out.push(`  ${line}`);

    const docs = docsRoot(projectRoot);
    const rulePath = agentsDocPath(projectRoot, docs.value);
    const docRel = docLabel(projectRoot, rulePath);
    const ruleText = readText(rulePath);
    const stamp = installStamp(projectRoot);
    const map = routingMap();
    const slots = { dataRoot: dataRoot(projectRoot), docsRoot: docs.value };
    const skillPolicy = policyBlock(readText(path.join(SKILL_DIR, AGENTS_REF)));

    out.push('=== capture-awareness - agents inventory (one node pass, no per-skill fork) ===');
    say('PROJECT', projectRoot);
    say('DOCS ROOT', `${docs.value}  (from ${docs.from}) - every \`<docs-path>\` in the template is this literal`);
    facts.captured = `${today()} from ${stamp || 'no stamp'}`;
    facts.docs = docs.value;
    facts.rulePath = rulePath;
    facts.docRel = docRel;
    facts.ruleText = ruleText;
    say('CAPTURED', facts.captured);
    say('TEMPLATE', `${AGENTS_REF} - ${map.size} routing rows read`);

    const liveRev = policyBlock(ruleText).rev;
    say('DOC', ruleText === null
        ? `${docRel} - absent, this is the FIRST capture`
        : `${docRel} - ${Buffer.byteLength(ruleText)} bytes, policy-rev ${liveRev || 'none'} (skill: ${skillPolicy.rev || 'none'}${liveRev && skillPolicy.rev ? (liveRev === skillPolicy.rev ? ', current' : ', STALE - the stamped policy moved') : ''})`);

    const pre = precheck(projectRoot, rulePath);
    facts.pre = pre;
    if (pre.first) say('PRECHECK', 'FIRST - no doc yet, capture everything');
    else if (pre.hits.length === 0) say('PRECHECK', `empty - 0 files newer than the doc (Captured: ${pre.captured}${pre.stampSame ? `; a stamp rewrite at the same revision ${pre.stampSame} is not drift` : ''}). Say so in one line and STOP, unless the user asked for a refresh or the machine-global plugin state is what changed.`);
    else
    {
        say('PRECHECK', `drift - ${pre.hits.length} file(s) newer than the doc (Captured: ${pre.captured})`);
        for (const h of pre.hits.slice(0, 3)) sub(h.path);
        if (pre.hits.length > 3) sub(`... and ${pre.hits.length - 3} more`);
    }

    const plugins = probePlugins(projectRoot);
    const pluginProbe = plugins.probe;
    // The layers and the servers count a plugin the CLI did not call disabled, as before; only the printed state is
    // checked against the settings (a CLI with no boolean `enabled` must not lose the core's seats).
    const pluginRows = plugins.parsed.map((p) => (p.state === 'unclear' ? { ...p, state: 'enabled' } : p));

    let skills = scanSkills(path.join(projectRoot, '.claude', 'skills'));
    let seats = scanAgents(path.join(projectRoot, '.claude', 'agents'));
    const localCount = { skills: skills.length, seats: seats.length };
    const plug = pluginCoveredLayers(pluginRows);
    if (plug.from.length)
    {
        // UNION, never a fallback. The plugin route still copies the EXTRAS, so a branch that read
        // the plugins only when the local dir was EMPTY saw 25 skills and 1 seat on a plugin-native
        // install and generated the project's rule over that - measured; the real set is 79 and 43.
        // A local copy WINS a name clash: it is what the harness would load first.
        const seen = new Set(skills.map((s) => s.name));
        skills = [...skills, ...plug.skills.filter((s) => !seen.has(s.name))].sort((a, b) => a.name.localeCompare(b.name));
        // A seat copied under .claude/agents wins its name too: the project keeps it as its own (a tuned or
        // edited seat), and a flow dispatches the roster's spelling - the core's twin would run the stack's pins.
        seats = [...new Set([...seats, ...plug.seats.filter((s) => !seats.includes(bareSeat(s)))])].sort((a, b) => a.localeCompare(b));
        say('SOURCE', `PLUGIN-COVERED - ${plug.from.length} enabled plugin(s) carry ${plug.skills.length} skill(s) and ${plug.seats.length} seat(s), beside ${localCount.skills} skill(s) and ${localCount.seats} seat(s) copied under .claude/: ${plug.from.join(', ')}`);
    }
    else if (localCount.skills === 0 || localCount.seats === 0)
    {
        facts.noSource = true;
        say('SOURCE', `no local .claude/skills or .claude/agents${pluginProbe.ok ? ' and no enabled plugin carries them' : ' and the CLI is absent, so a plugin source cannot be read'} - say so and STOP rather than generate an empty doc over a good one`);
    }

    const orchestration = skills.filter((s) => s.slashOnly || s.byDesign);
    say('SKILLS', `${skills.length} total, ${orchestration.length} orchestration (${orchestration.filter((s) => s.byDesign).length} model-invocable-by-design)`);
    facts.orchestrationRows = orchestration.map((s) => `/${s.name} - ${s.clause}${s.byDesign ? ' (model-invocable-by-design)' : ''}`);
    for (const row of facts.orchestrationRows) sub(row);
    for (const s of skills.filter((s) => s.unreadable)) sub(`UNREADABLE ${s.name}: ${s.unreadable} - report it as unreadable, never fill it from memory`);

    const denied = deniedSeats(projectRoot);
    // A linked seat is dispatched bare, and Claude Code matches the name dispatched: an `Agent(alfred-code:<seat>)` row an
    // earlier release wrote is inert, so only the bare row switches a seat off here.
    const offSeats = seats.filter((s) => denied.has(s));
    seats = seats.filter((s) => !denied.has(s));
    say('SEATS', `${seats.length} total${offSeats.length ? ` (${offSeats.length} denied in permissions.deny, left out)` : ''}`);
    facts.seatsLine = seats.join(', ') || 'none';
    sub(facts.seatsLine);
    const fams = seatFamilies(seats);
    sub(`seat families (${fams.length}): ${fams.join(', ') || 'none'}`);

    const rules = ['.claude/rules', '.alfred/stack/rules'].flatMap((d) => scanRules(path.join(projectRoot, d)));   // native, then the store
    const scoped = rules.filter((r) => r.pathScoped);
    say('RULES', `${rules.length} total, ${rules.length - scoped.length} pathless, ${scoped.length} path-scoped`);
    sub(`pathless: ${rules.filter((r) => !r.pathScoped).map((r) => r.name).join(', ') || 'none'}`);
    for (const r of scoped) sub(`path-scoped: ${r.name} [${r.globs.join(', ')}]`);
    sub('coverage: cross-check the seat families above against these path-scoped rows - a family whose stack no rule names is a flag row');

    let registered: string[] = [];
    let mcpNote = '';
    const mcpRaw = readText(path.join(projectRoot, '.mcp.json'));
    if (mcpRaw === null) mcpNote = 'no .mcp.json';
    else
    {
        try { registered = Object.keys(JSON.parse(mcpRaw).mcpServers || {}).sort(); }
        catch (err) { mcpNote = `.mcp.json UNREADABLE (${(err as Error).message}) - report it as unreadable`; }
    }
    const live = claude(['mcp', 'list'], 45000, projectRoot);
    const liveRows = live.ok ? parseMcpList(live.out) : [];
    // A registration wins its name: the CLI ranks the project, local and user scopes above a plugin.
    const provided = pluginServers(projectRoot, pluginProbe, pluginRows, map).filter((s) => !registered.includes(s.server));
    say('MCP', `${registered.length} registered in .mcp.json${mcpNote ? ` (${mcpNote})` : ''}, ${provided.length} from enabled plugins, ${live.ok ? `${liveRows.length} live in \`claude mcp list\`` : `live list unavailable - ${live.reason}`}`);
    const liveByName = new Map(liveRows.map((r): [string, string] => [r.name, r.state]));
    const liveOf = (name: string) => liveByName.get(name) || (live.ok ? 'not in the live list' : 'unknown');
    for (const name of registered) sub(`${name.padEnd(20)} registered  live: ${liveOf(name)}${routingKey(name) !== name ? `  routing: ${routingKey(name)}` : ''}`);
    // The live list names a plugin's server `plugin:<plugin>:<server>`.
    const pluginLive = new Set(provided.map((s) => `plugin:${s.plugin}:${s.server}`));
    for (const s of provided) sub(`${s.server.padEnd(20)} plugin      live: ${liveOf(`plugin:${s.plugin}:${s.server}`)}  from ${s.plugin}${routingKey(s.server) !== s.server ? `  routing: ${routingKey(s.server)}` : ''}`);
    // A live-only server gets no routing row by design, and the line says so with whether the project's own
    // instructions name it - a bare 'no routing rows for them' read as a defect and cost the user two asks
    // (audit 2026-10-20 C44, 0738b25a), while the report's Flags rule forbids the model to add the cause itself.
    const instructions = ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']
        .map((f) => readText(path.join(projectRoot, f)) || '').join('\n').toLowerCase();
    const instructionsName = (name: string) =>
    {
        const bare = name.replace(/^claude\.ai\s+/i, '').toLowerCase();
        return instructions.includes(name.toLowerCase()) || (bare.length >= 3 && instructions.includes(bare));
    };
    for (const r of liveRows) if (!registered.includes(r.name) && !pluginLive.has(r.name)) sub(`${r.name.padEnd(20)} -           live: ${r.state}  (reaches the session from the account or the harness, not .mcp.json; no routing row by design - ${instructionsName(r.name) ? 'the project\'s AGENTS.md names it' : 'name it in the project\'s AGENTS.md to route it'})`);
    sub(`MCP ROUTING rows - paste verbatim, one per registered or plugin-provided server (data root ${slots.dataRoot}):`);
    const servers = [...registered.map((name) => ({ name })), ...provided.map((s) => ({ name: s.server, plugin: s.plugin }))];
    facts.routingRows = routingRowsFor(servers, map, slots);
    for (const row of facts.routingRows) sub(row);

    facts.pluginsLine = null;
    if (!pluginProbe.ok) say('PLUGINS', `${pluginProbe.reason} - OMIT the Plugins section from the doc rather than guess`);
    else
    {
        say('PLUGINS', `${plugins.checked.rows.length} after dedupe (state only - \`claude plugin list\` is machine-global, so it never says WHY)`);
        facts.pluginsLine = plugins.line;
        sub(facts.pluginsLine);
        for (const p of plugins.parsed) if (p.scope !== undefined) sub(`decided by ${decidingRow(p)}`);
        for (const f of plugins.checked.flags) say('FLAG', `${f} - a Flags: row of the report`);
    }
    // The report's Inventory line, ready-made: MCP is every server that reaches the session through a registration
    // or an enabled plugin (one routing target each), the other two figures beside it (audit 2026-10-10, session
    // b91d6135: three printed figures, one hand-summed `MCP 6`).
    facts.inventoryLine = `skills ${skills.length} / seats ${seats.length} / rules ${rules.length} / MCP ${registered.length + provided.length} (${registered.length} in .mcp.json + ${provided.length} from plugins; ${live.ok ? `${liveRows.length} live` : 'live list unavailable'}) / plugins ${pluginProbe.ok ? plugins.checked.rows.length : 'CLI absent'}`;
    say('INVENTORY', facts.inventoryLine);
    return { out, say, facts };
}

function report(projectRoot: string): number
{
    const { out, say } = inventory(projectRoot);
    say('COMPARE', 'no verdict yet - `--write` composes the doc from these lines, compares it, writes only on differs and verifies what it wrote');
    console.log(out.join('\n'));
    return 0;
}

// ---------------------------------------------------------------- --write: compose, compare, write, verify

// The copy target in the agents reference is the ONE home of the doc's shape (SKILL.md's, of the rule's); --write fills
// its slots from the inventory's own lines, so no row, count or sentence passes through the model (audit 2026-10-10, session b91d6135: the read-template,
// compose, compare and write turns copied script lines by hand for ~60% of the run's context tokens).
function copyTarget(skillText: string | null): string | null
{
    const lines = (skillText || '').split(/\r?\n/);
    const marker = lines.findIndex((l) => /COPY TARGET/.test(l));
    const open = marker === -1 ? -1 : lines.findIndex((l, i) => i > marker && /^```markdown\s*$/.test(l));
    const close = open === -1 ? -1 : lines.findIndex((l, i) => i > open && /^```\s*$/.test(l));
    return close === -1 ? null : lines.slice(open + 1, close).join('\n');
}

function composeRule(template: string, facts: Facts): { text: string; left: string | null }
{
    const fill = (text: string, re: RegExp, value: string) => text.replace(re, () => value);
    let text = fill(template, /^Captured: <[^>\n]*>$/m, `Captured: ${facts.captured}`);
    text = fill(text, /^<the script's `\/name - clause` rows[^\n]*>$/m, facts.orchestrationRows.join('\n') || 'none');
    // The seats slot runs over two lines and names `<plugin>:<seat>` inside it, so it ends at the first `>` closing a line.
    text = fill(text, /^<the script's SEATS name line[\s\S]*?>$/m, facts.seatsLine);
    text = fill(text, /^<the script's `MCP ROUTING rows` block[^\n]*>$/m, facts.routingRows.join('\n') || 'none');
    text = facts.pluginsLine === null
        ? fill(text, /\n*^## Plugins\n<the script's PLUGINS name line[^\n]*>$/m, '')
        : fill(text, /^<the script's PLUGINS name line[^\n]*>$/m, facts.pluginsLine);
    text = text.split('<docs-path>').join(facts.docs);
    const left = /^<the script's[^\n]*/m.exec(text);
    return { text: normalize(`${text}\n`), left: left ? left[0] : null };
}

function writeRule(projectRoot: string, refresh: boolean): number
{
    const { out, say, facts } = inventory(projectRoot);
    const pre = facts.pre;
    const drift = pre.first ? 'first capture - no doc before this run'
        : pre.hits.length ? `${pre.hits.length} file(s): ${pre.hits.slice(0, 3).map((h) => h.path).join(', ')}${pre.hits.length > 3 ? ` and ${pre.hits.length - 3} more` : ''}`
            : refresh ? 'none in the tree - a --refresh run' : 'none - PRECHECK empty';
    const finish = (rule: string, verified: string | undefined, code: number) =>
    {
        out.push('REPORT - copy these four lines as they stand into the Agents and Inventory lines:');
        out.push(`Doc:        ${rule}`, `Verify:     ${verified}`, `Inventory:  ${facts.inventoryLine}`, `Drift:      ${drift}`);
        console.log(out.join('\n'));
        return code;
    };
    if (facts.noSource)
    {
        say('WRITE', 'refused - no local skills or seats and no plugin carrying them; the doc is left as it is. Say so and STOP.');
        return finish('not written - no inventory source', 'not run - nothing written', 1);
    }
    const template = copyTarget(readText(path.join(SKILL_DIR, AGENTS_REF)));
    const body = template === null ? null : composeRule(template, facts);
    if (body === null || body.left)
    {
        say('COMPOSE', `FAIL - ${body === null ? `no COPY TARGET block in the skill's ${AGENTS_REF}` : `the copy target holds a slot this script does not fill: ${(body.left as string).slice(0, 80)}`}; nothing written - a stack defect, report it, never hand-write the doc`);
        return finish('not written - COMPOSE failed', 'not run - nothing written', 1);
    }
    const live = facts.ruleText;
    const bytes = Buffer.byteLength(body.text);
    if (live !== null && withoutCaptured(normalize(live)) === withoutCaptured(body.text))
    {
        say('COMPARE', `identical - not rewritten (${Buffer.byteLength(live)} bytes)`);
        ensureNotOwned(path.dirname(facts.rulePath), say);
        ignoredLine(projectRoot, facts.rulePath, say);
        return finish(`unchanged, not rewritten - ${Buffer.byteLength(live)} bytes`, 'not run - nothing written', 0);
    }
    const changed = live === null ? '' : sectionsChanged(live, body.text);
    if (live !== null && !pre.first && pre.hits.length === 0 && !refresh)
    {
        say('COMPARE', `differs (sections changed: ${changed}) - NOT WRITTEN: the precheck is empty, so only the machine-global plugin state or the skill's own copy target moved. Re-run with \`--write --refresh\` when the user asked for a refresh or that is the plugin state`);
        return finish(`unchanged, not rewritten - ${Buffer.byteLength(live)} bytes (precheck empty)`, 'not run - nothing written', 0);
    }
    fs.mkdirSync(path.dirname(facts.rulePath), { recursive: true });
    fs.writeFileSync(facts.rulePath, body.text);
    say('COMPARE', live === null ? `differs - no doc yet, WRITTEN ${facts.docRel} (${bytes} bytes)`
        : `differs - WRITTEN ${facts.docRel}, the whole file (live ${Buffer.byteLength(live)} bytes, now ${bytes}); sections changed: ${changed}`);
    ensureNotOwned(path.dirname(facts.rulePath), say);
    ignoredLine(projectRoot, facts.rulePath, say);
    console.log(out.splice(0).join('\n'));
    const result: VerifyResult = {};
    const code = verify(projectRoot, facts.rulePath, result, { pluginsLine: facts.pluginsLine });
    return finish(`${live === null ? 'created' : 'refreshed'} - ${bytes} bytes`, result.verdict, code);
}

function sectionsChanged(live: string, composed: string): string
{
    const a = sectionsOf(withoutCaptured(normalize(live)));
    const b = sectionsOf(withoutCaptured(composed));
    return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).join(' | ') || '(whitespace only)';
}

// The awareness domain's watch.json carries `notOwned` for the script's own doc, so the docs engine never sections,
// lints or writes it. Read-modify-write here, never by the model: the run book's write of the same file may drop it,
// and the rule step puts it back. A malformed file is the user's to fix - said, never overwritten.
export function ensureNotOwned(dir: string, say: Say = () => {}): boolean
{
    const file = path.join(dir, 'watch.json');
    const raw = readText(file);
    let j: { notOwned?: unknown } = {};
    if (raw !== null)
    {
        try { j = JSON.parse(raw.replace(/^\uFEFF/, '')); }
        catch (err) { say('WATCH', `${slash(file)} is not valid JSON (${(err as Error).message}) - left as it is; the docs engine sections ${AGENTS_DOC} until it is fixed`); return false; }
        if (!j || typeof j !== 'object' || Array.isArray(j)) { say('WATCH', `${slash(file)} is not a JSON object - left as it is`); return false; }
    }
    const owned = Array.isArray(j.notOwned) ? j.notOwned : [];
    if (owned.includes(AGENTS_DOC)) return false;
    j.notOwned = [...owned, AGENTS_DOC];
    // The file keeps its BOM, line ending, indent and final newline - an update merges the map's entries into it and
    // keeps them, so this write must not undo that (two spaces where it shows no indent).
    const text = raw || '';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = (/^[ \t]+(?=\S)/.exec(text.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => /^[ \t]+\S/.test(l)) || '') || ['  '])[0];
    const body = `${text.startsWith('\uFEFF') ? '\uFEFF' : ''}${JSON.stringify(j, null, indent).split('\n').join(eol)}${raw === null || /\r?\n$/.test(text) ? eol : ''}`;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, body); }
    catch (err) { say('WATCH', `${slash(file)} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); return false; }
    say('WATCH', `${raw === null ? 'created' : 'updated'} the awareness domain's watch.json - notOwned: ${AGENTS_DOC}`);
    return true;
}

// The doc names this machine's plugins, so it never belongs in a shared commit: `git check-ignore` says whether
// git would take it. Outside git, or with no git to ask, there is nothing to say.
function ignoredLine(projectRoot: string, file: string, say: Say): void
{
    const r = spawnSync('git', ['check-ignore', '-q', file], { cwd: projectRoot, encoding: 'utf8', timeout: 5000 });
    if (r.status === 0) say('IGNORED', 'yes - git keeps the doc out of a commit');
    else if (r.status === 1) say('IGNORED', `no - git would commit ${docLabel(projectRoot, file)}, which names this machine's plugins: a Flags row with /alfred-code:update, which writes the data root's ignore line`);
}

function compare(projectRoot: string, bodyArg: string): number
{
    const rulePath = agentsDocPath(projectRoot, docsRoot(projectRoot).value);
    const composed = normalize(bodyArg === '-' ? fs.readFileSync(0, 'utf8') : readText(path.resolve(bodyArg)));
    if (composed === null || composed.trim() === '')
    {
        console.log(`COMPARE:   FAIL - the composed body at ${bodyArg} is empty or unreadable`);
        return 1;
    }
    const live = readText(rulePath);
    if (live === null)
    {
        console.log(`COMPARE:   differs - no doc yet, WRITE ${docLabel(projectRoot, rulePath)} (composed ${Buffer.byteLength(composed)} bytes)`);
        return 0;
    }
    if (withoutCaptured(normalize(live)) === withoutCaptured(composed))
    {
        console.log(`COMPARE:   identical - DO NOT WRITE (${Buffer.byteLength(live)} bytes). Report \`doc unchanged - ${Buffer.byteLength(live)} bytes, not rewritten\`.`);
        return 0;
    }
    console.log(`COMPARE:   differs - WRITE ${docLabel(projectRoot, rulePath)} in ONE call, whole file (live ${Buffer.byteLength(live)} bytes, composed ${Buffer.byteLength(composed)} bytes)`);
    console.log(`  sections changed: ${sectionsChanged(live, composed)}`);
    return 0;
}

// `known.pluginsLine` is the line a --write run just composed from its own probe; a bare --verify probes afresh.
function verify(projectRoot: string, ruleArg: string, result: VerifyResult = {}, known: { pluginsLine?: string | null } = {}): number
{
    const rulePath = path.resolve(ruleArg);
    const text = readText(rulePath);
    const fails: string[] = [];
    const line = (label: string, ok: boolean, detail: string) =>
    {
        if (!ok) fails.push(label);
        console.log(`${(`${label}:`).padEnd(15)}${ok ? 'ok' : 'FAIL'} - ${detail}`);
    };
    console.log(`=== verify ${slash(path.relative(projectRoot, rulePath)) || rulePath} ===`);
    if (text === null || text.trim() === '')
    {
        console.log('file:          FAIL - absent or empty');
        console.log('VERIFY:        FAIL (1 check)');
        result.verdict = 'FAIL (1 check) - the doc is absent or empty';
        return 1;
    }

    line('frontmatter', !/^---\r?\n/.test(text), /^---\r?\n/.test(text) ? 'present - the doc is imported whole, so a frontmatter block reaches every session as text' : 'none, as an imported doc needs');

    const skillPolicy = policyBlock(readText(path.join(SKILL_DIR, AGENTS_REF)));
    const rulePolicy = policyBlock(text);
    line('policy-rev', !!(rulePolicy.rev && skillPolicy.rev && rulePolicy.rev === skillPolicy.rev),
        rulePolicy.rev ? `${rulePolicy.rev} vs the skill's ${skillPolicy.rev || 'none'}` : 'no `<!-- policy-rev: ... -->` line - the stamped block was not copied with it');

    const docs = docsRoot(projectRoot).value;
    const back = rulePolicy.lines.map((l) => l.split(docs).join('<docs-path>'));
    const diffAt = skillPolicy.lines.findIndex((l, i) => back[i] !== l);
    const sameLen = back.length === skillPolicy.lines.length;
    line('policy block', sameLen && diffAt === -1,
        sameLen && diffAt === -1 ? `${back.length} lines, verbatim from the skill (\`<docs-path>\` resolved to ${docs})`
            : `differs from the skill at line ${diffAt === -1 ? back.length + 1 : diffAt + 1} of the block - it ships VERBATIM, re-copy it`);

    const missing = REQUIRED_HEADINGS.filter((h) => !new RegExp(`^${h}`, 'm').test(text));
    line('headings', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${REQUIRED_HEADINGS.length} inventory sections present (Plugins is optional - omitted when the CLI probe failed)`);

    const left = [...new Set([...text.matchAll(UNRESOLVED_SLOT)].map((m) => m[0]))];
    line('slots', left.length === 0, left.length ? `unresolved ${left.join(', ')} - re-paste the script's rows, which carry this project's literal values` : 'none left unfilled');

    const rows = mcpRowsOf(text);
    const bad = (rows || []).filter((r) => !/first call:/.test(r));
    line('mcp rows', rows !== null && bad.length === 0,
        rows === null ? 'no `## MCP routing` section'
            : bad.length ? `${bad.length} of ${rows.length} carry no 'first call:' - ${bad.map((r) => (/^- `([^`]+)`/.exec(r) || [, r.slice(0, 40)])[1]).join(', ')}`
                : `${rows.length} of ${rows.length} carry their 'first call:' line`);

    // The Plugins line against a fresh probe (ce9d4811: the rule said `csharp-lsp (enabled)` while the CLI listed every row
    // disabled, and VERIFY passed). A rule with no Plugins section, or no CLI to ask, has nothing to compare.
    const pluginsAt = /^## Plugins\r?\n([^\r\n]*)/m.exec(text);
    if (pluginsAt)
    {
        const fresh: { ok: boolean; line: string; reason?: string | undefined } = known.pluginsLine !== undefined && known.pluginsLine !== null
            ? { ok: true, line: known.pluginsLine } : (() => { const p = probePlugins(projectRoot); return { ok: p.probe.ok, line: p.line, reason: p.probe.ok ? undefined : p.probe.reason }; })();
        if (!fresh.ok) line('plugins', true, `not compared - ${fresh.reason}`);
        else
        {
            const said = pluginEntries(pluginsAt[1]);
            const now = pluginEntries(fresh.line);
            const off = [...new Set([...said.keys(), ...now.keys()])].sort()
                .filter((n) => said.get(n) !== now.get(n)).map((n) => `${n}: rule ${said.get(n) || 'absent'}, now ${now.get(n) || 'absent'}`);
            line('plugins', off.length === 0, off.length ? `the Plugins line contradicts a fresh \`claude plugin list\` - ${off.join('; ')}; re-run with --write --refresh`
                : `${now.size} plugin(s), as a fresh \`claude plugin list\` reads them`);
        }
    }

    result.verdict = fails.length ? `FAIL (${fails.length} check(s): ${fails.join(', ')})` : 'PASS';
    console.log(`VERIFY:        ${result.verdict}`);
    return fails.length ? 1 : 0;
}

// ---------------------------------------------------------------- --rule: the one generated rule of @ imports

// The import line's path. Claude Code resolves an @ import from the folder of the file holding it
// (code.claude.com/docs/en/memory, 'Import additional files'), so a project-relative docs root is reached from
// .claude/rules/ through ../../; an absolute one is written as it is, and a space is escaped (a bare one ends the path).
export function awarenessImport(docs: unknown, file: string): string
{
    const r = String(docs || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const abs = /^(?:\/|[A-Za-z]:\/|~\/)/.test(r);
    return `@${abs ? '' : '../../'}${r}/${AWARENESS_DIR}/${file}`.replace(/ /g, '\\ ');
}

// Which docs the rule imports, in this order: each that exists, the run book under the name runBookOf picks, the
// related one only once it holds an entry - a standalone repo's 'none' answer is a doc with no section, and importing
// it would cost every session for nothing - and the user's own file whenever it exists, its header alone included.
function awarenessDocs(projectRoot: string, docs: unknown): string[]
{
    const root = path.resolve(projectRoot, String(docs));
    const dir = path.join(root, AWARENESS_DIR);
    return [AGENTS_DOC, INFO_DOC, runBookOf(root), RESOURCES_DOC, RELATED_DOC, USER_DOC].filter((name) =>
    {
        const text = readText(path.join(dir, name));
        if (text === null || text.trim() === '') return false;
        return name !== RELATED_DOC || /^## \S/m.test(text);
    });
}

// The map is never imported - it is read by section, and an import loads it whole at every start (spec 1.7): the rule
// carries one pointer line to it whenever it exists, and only that line says the map is not imported, so a project with
// no map is told nothing about one (audit 2026-10-30 RU-17). Exported for lint 33's measure of the generated rule.
export const MAP_LINE = `Architecture map: \`<docs-path>/${AWARENESS_DIR}/${MAP_DOC}\` - only pointed at, never imported: read it by section before a structural change.`;
const mapLineOf = (projectRoot: string, docs: unknown): string | null => (statOf(path.resolve(projectRoot, String(docs), AWARENESS_DIR, MAP_DOC)) ? MAP_LINE : null);

// A root whose workspace record lists a child carries this line right after the rule's frontmatter, so a session inside the
// child reads the child's own awareness rule. The installer writes the same bytes (scripts/install/native-rules.mts).
const CHILD_WINS_LINE = 'For a file under a child project\'s folder, that child\'s own .claude/rules/alfred-awareness.md wins over this one.';
function hasChildren(projectRoot: string): boolean
{
    try
    {
        const record = JSON.parse((readText(path.join(projectRoot, dataRoot(projectRoot), 'workspace.json')) ?? '').replace(/^\uFEFF/, ''));
        const ignored = Array.isArray(record.ignoredChildren) ? record.ignoredChildren : [];
        const listed = (c: unknown) => typeof c === 'string' && c.trim() !== '' && !ignored.some((i: string) => c === i || c.startsWith(`${i}/`));
        return Array.isArray(record.children) && record.children.some(listed);
    }
    catch { return false; }
}
function withChildWins(text: string): string
{
    const close = /^---\n[\s\S]*?\n---\n/.exec(text);
    const at = close ? close[0].length : 0;
    return `${text.slice(0, at)}${CHILD_WINS_LINE}\n${text.slice(at)}`;
}

// The rule from SKILL.md's copy target: the docs root stamped in, one import line per doc, the map's line after them.
// Neither an import nor the map, no rule. An empty slot leaves no blank lines behind it.
export function composeAwarenessRule({ projectRoot, docs, skillText }: ComposeInput = {} as ComposeInput): ComposedRule
{
    const root = docs === undefined ? docsRoot(projectRoot).value : docs;
    const template = copyTarget(skillText === undefined ? readText(path.join(SKILL_DIR, 'SKILL.md')) : skillText);
    if (template === null) return { text: null, imports: [], mapLine: false, error: "no COPY TARGET block in the skill's SKILL.md" };
    const imports = awarenessDocs(projectRoot, root);
    const mapLine = mapLineOf(projectRoot, root);
    if (!imports.length && !mapLine) return { text: null, imports, mapLine: false, error: null };
    let text = template.replace(/^<the script's import lines[^\n]*>$/m, () => imports.map((n) => awarenessImport(root, n)).join('\n'))
        .replace(/^<the script's map line[^\n]*>$/m, () => mapLine || '');
    text = text.split('<docs-path>').join(String(root).replace(/\\/g, '/').replace(/\/+$/, '')).replace(/\n{3,}/g, '\n\n');
    const left = /^<the script's[^\n]*/m.exec(text);
    if (left) return { text: null, imports, mapLine: !!mapLine, error: `the copy target holds a slot this script does not fill: ${left[0].slice(0, 80)}` };
    const body = normalize(`${text}\n`);
    return { text: hasChildren(projectRoot) ? withChildWins(body) : body, imports, mapLine: !!mapLine, error: null };
}

// --rule: compose, compare, write on differs, put the notOwned entry back, remove the superseded rules whose doc is
// now imported. Also the installer's route on an update that moved an older layout in (scripts/install/docs.mts), so
// both write the same bytes; `say` takes its log there.
// A superseded rule goes only when it holds the capture's own text - its stamp, or a description naming the capture
// that generated it; one the user wrote or changed past that still loads, so it is named and kept. The 1.x rule's
// removal was unconditional before this, and stays so. The run-book pointer carries nothing a doc holds, and its shape
// is fixed in every release (one `Run book:` line, the 2026-10-15 one an `@` import beside it), so its body is held to
// that shape too: a line past it is the user's, and deleting the rule would lose it. The inventory rule's body moves into
// AGENTS-AWARENESS.md, and the sibling rule was composed from the entries its doc keeps. The architecture marker's body
// was one fixed line in every release, so it is held to that line the same way.
const ARCH_MARKER_LINE = 'The architecture docs are captured for this project - read them before a structural change.';
const RUN_BOOK_LINE = /^(?:Run book: `[^`]+` - (?:read it before you build, start, log into or hand-check the app\.|the project's workflow, imported below at every session start; follow it before you build, start, log into or hand-check the app, and if its text is not below, Read it first\.)|@\S+)$/;
function capturesOwn(name: string, text: string): boolean
{
    if (name === 'baseline-project-capabilities.md') return true;
    const stamped = /<!--\s*policy-rev:/.test(text) || /^description: [^\n]*generated by \/[a-z-]+/m.test(text);
    if (!stamped || !['alfred-project-awareness.md', 'alfred-architecture.md'].includes(name)) return stamped;
    const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
    const own = name === 'alfred-architecture.md' ? (l: string) => l === ARCH_MARKER_LINE : (l: string) => RUN_BOOK_LINE.test(l);
    return body.split('\n').map((l) => l.trim()).filter(Boolean).every(own);
}

export function writeAwarenessRule(projectRoot: string, { say: sayArg, print = true, docs: docsArg }: { say?: Say; print?: boolean; docs?: unknown } = {}): { code: number; rule: string; imports?: string[]; removed?: string[] }
{
    const out: string[] = [];
    const say: Say = sayArg || ((label: string, value: string) => out.push(`${(`${label}: `).padEnd(11)}${value}`));
    const docs = docsArg === undefined ? docsRoot(projectRoot).value : docsArg;
    const rulePath = path.join(projectRoot, RULE_REL);
    const done = (rule: string, code: number, extra: { imports?: string[]; removed?: string[] } = {}) =>
    {
        out.push(`Rule:       ${rule}`);
        if (print && out.length) console.log(out.join('\n'));
        return { code, rule, ...extra };
    };
    const composed = composeAwarenessRule({ projectRoot, docs });
    if (composed.error)
    {
        say('RULE', `FAIL - ${composed.error}; nothing written - a stack defect, report it, never hand-write the rule`);
        return done('not written - RULE failed', 1);
    }
    // The folder is a docs domain whenever an awareness doc sits in it, an imported one or not: a sibling doc moved in
    // by an update with no entry yet is still the engine's to section.
    const dir = path.resolve(projectRoot, String(docs), AWARENESS_DIR);
    const anyDoc = [AGENTS_DOC, INFO_DOC, ...RUN_BOOK_NAMES, RESOURCES_DOC, RELATED_DOC, USER_DOC, MAP_DOC].some((n) => statOf(path.join(dir, n)));
    if (anyDoc) ensureNotOwned(dir, say);
    if (composed.text === null)
    {
        say('RULE', anyDoc ? `not written - nothing to import yet: ${RELATED_DOC} holds no entry and no other awareness doc exists`
            : `not written - no awareness doc under ${slash(String(docs))}/${AWARENESS_DIR}/ yet; the rules it would supersede are left in place`);
        return done(anyDoc ? 'not written - nothing to import yet' : 'not written - no awareness doc yet', 0, { imports: [] });
    }
    say('IMPORTS', composed.imports.join(', ') || 'none - the map\'s line alone');
    // The budgets are the script's to count, never the model's (spec 1.4): a size line per import, a warning past a cap.
    for (const name of composed.imports)
    {
        const bytes = Buffer.byteLength(readText(path.join(dir, name)) || '');
        say('size', `${name} ${bytes} bytes`);
        if (BUDGETS[name] && bytes > BUDGETS[name]) say('over budget', `${name} ${bytes} of ${BUDGETS[name]} bytes`);
    }
    const live = readText(rulePath);
    let verdict: string;
    if (live !== null && normalize(live) === composed.text) verdict = `unchanged, not rewritten - ${RULE_REL}, ${Buffer.byteLength(live)} bytes`;
    else
    {
        try { fs.mkdirSync(path.dirname(rulePath), { recursive: true }); fs.writeFileSync(rulePath, composed.text); }
        catch (err) { say('RULE', `FAIL - ${RULE_REL} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); return done('not written - the write failed', 1); }
        verdict = `${live === null ? 'created' : 'refreshed'} - ${RULE_REL}, ${Buffer.byteLength(composed.text)} bytes, imports ${composed.imports.length}${composed.mapLine ? ', the map\'s line' : ''}`;
    }
    say('RULE', verdict);
    const removed: string[] = [];
    for (const [name, covers] of SUPERSEDED_RULES)
    {
        const file = path.join(projectRoot, '.claude', 'rules', name);
        // the related rule goes once the doc records the user's answer, an empty 'none' doc included
        const covered = covers.some((doc) => composed.imports.includes(doc) || (doc === MAP_LINE_COVERS && composed.mapLine)
            || (doc === RELATED_DOC && readText(path.join(dir, RELATED_DOC)) !== null));
        if (!covered || !statOf(file)) continue;
        if (!capturesOwn(name, readText(file) || ''))
        {
            say('REMOVED', `kept .claude/rules/${name} - it is not the capture's own text, so it still loads beside alfred-awareness.md: merge what you need into the awareness docs and remove it`);
            continue;
        }
        try { fs.rmSync(file); removed.push(name); }
        catch (err) { say('REMOVED', `.claude/rules/${name} is still there - ${(err as NodeJS.ErrnoException).code || (err as Error).message}; name it in the report`); }
    }
    if (removed.length) say('REMOVED', `removed ${removed.map((n) => `.claude/rules/${n}`).join(', ')} - alfred-awareness.md imports their content${removed.includes('alfred-architecture.md') ? ' or points at the map' : ''}`);
    return done(`${verdict}${removed.length ? `; superseded removed: ${removed.join(', ')}` : ''}`, 0, { imports: composed.imports, removed });
}

// ---------------------------------------------------------------- --state: one line per part, for the chain ask

// The map's home as the docs engine reads it (docs.js mapDomain): architecture/ while only it holds the map or its block,
// else awareness/ - so a provisional ORIENTATION.md alone leaves the map absent at the old home.
const MAP_HOMES: Record<MapHome, string[]> = { awareness: ['ARCHITECTURE-AWARENESS.md', 'ARCHITECTURE-ORIENTATION-AWARENESS.md'], architecture: ['ARCHITECTURE.md', 'ORIENTATION.md'] };
function mapHome(docsDir: string): MapHome
{
    const holds = (d: MapHome) => MAP_HOMES[d].some((n) => statOf(path.join(docsDir, d, n)));
    return holds('architecture') && !holds('awareness') ? 'architecture' : 'awareness';
}
// The router table's rows and each part's docs (its Writes column, the generated rules and the user's own file aside).
function stateParts(docsDir: string): [string, string[], MapHome?][]
{
    const home = mapHome(docsDir);
    return [
        ['project', [INFO_DOC, runBookOf(docsDir), RESOURCES_DOC].map((n) => `${AWARENESS_DIR}/${n}`)],
        ['related-projects', [`${AWARENESS_DIR}/${RELATED_DOC}`]],
        ['project-code-style', ['preferences/PROJECT-CODE-PREFERENCES.md']],
        ['architecture', [`${home}/${MAP_HOMES[home][0]}`], home],
    ];
}
// The top stamp's branch and sha, markup around it allowed (capture-quality's quality-state.js reads it the same way).
function capturedStamp(text: unknown): string | null
{
    const m = /^[ \t>*_`]*Captured:[ \t*_`]*([^\s@`*,]+)@([0-9a-f]{4,40})/m.exec(String(text).replace(/\r\n/g, '\n'));
    return m ? `${m[1]}@${(m[2] as string).slice(0, 7)}` : null;
}
// The engine's drift signal, one `docs.js stale` run: each row's file key counted. null when the engine is absent or
// failed - the lines then read by presence alone.
function staleKeys(projectRoot: string): { counts: Map<string, number> | null; why: string | null }
{
    const engine = path.join(projectRoot, '.claude', 'hooks', 'docs.js');
    if (!statOf(engine)) return { counts: null, why: 'no docs engine' };
    const r = spawnSync(process.execPath, [engine, 'stale'], { cwd: projectRoot, env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot }, encoding: 'utf8', timeout: 30000 });
    if (r.error || r.status !== 0) return { counts: null, why: 'docs engine failed' };
    const counts = new Map<string, number>();
    for (const m of String(r.stdout).matchAll(/^([^#\s]+)#\S+ - \d+ covered file/gm)) counts.set(m[1] as string, (counts.get(m[1] as string) || 0) + 1);
    return { counts, why: null };
}
const RANK: Record<DocKind, number> = { current: 0, stale: 1, unstamped: 2, absent: 3 };
function partLine(docsDir: string, docs: string[], home: MapHome | undefined, counts: Map<string, number> | null, why: string | null): string
{
    const name = (rel: string) => path.posix.basename(rel);
    const key = (rel: string) => name(rel).replace(/\.md$/, '');
    // the map's references/ and history/ sections are the architecture part's too, by their file key
    const refKeys = home ? ['references', 'history'].flatMap((d) => readDir(path.join(docsDir, home, d)).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name.slice(0, -3))) : [];
    const each = docs.map((rel, i): DocState =>
    {
        const st = statOf(path.join(docsDir, rel));
        if (!st) return { rel, kind: 'absent' };
        const stamp = st.isFile() ? capturedStamp(readText(path.join(docsDir, rel)) || '') : null;
        // no engine at all (the docs hook deselected): presence alone; a failed one loses only the stale signal
        if (!stamp) return { rel, kind: why === 'no docs engine' ? 'current' : 'unstamped' };
        const n = counts ? [key(rel), ...(i === 0 ? refKeys : [])].reduce((sum, k) => sum + (counts.get(k) || 0), 0) : 0;
        return { rel, kind: n ? 'stale' : 'current', stamp, n };
    });
    const worst = each.reduce((a, b) => (RANK[b.kind] > RANK[a.kind] ? b : a));
    const tail = why ? ` (${why})` : '';
    if (worst.kind === 'absent') return why === 'no docs engine' ? `absent${tail}` : `absent (no ${name(worst.rel)})${tail}`;
    if (worst.kind === 'unstamped') return `unstamped (${name(worst.rel)})${tail}`;
    if (worst.kind === 'stale')
    {
        const stale = each.filter((d) => d.kind === 'stale');
        const n = stale.reduce((sum, d) => sum + (d.n ?? 0), 0);
        return `stale ${(stale[0] as DocState).stamp} (${n} sections stale${docs.length > 1 ? ` in ${stale.map((d) => name(d.rel)).join(', ')}` : ''})`;
    }
    return `current${(each[0] as DocState).stamp ? ` ${(each[0] as DocState).stamp}` : ''}${tail}`;
}
// --state reads, never writes, and always exits 0: the chain ask is put whatever this prints.
function printState(projectRoot: string): number
{
    try
    {
        const docsDir = path.resolve(projectRoot, String(docsRoot(projectRoot).value));
        const { counts, why } = staleKeys(projectRoot);
        for (const [part, docs, home] of stateParts(docsDir)) console.log(`${part}: ${partLine(docsDir, docs, home, counts, why)}`);
        console.log('agents: run');
    }
    catch (err) { console.log(`awareness-state: failed (${(err as Error).message})`); }
    return 0;
}

// ---------------------------------------------------------------- entry

function main(): number
{
    if (process.argv.includes('--help') || process.argv.includes('-h'))
    {
        console.log((readText(import.meta.filename) as string).split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
        return 0;
    }
    const projectRoot = path.resolve(argOf('--project') || process.cwd());
    const ruleArg = argOf('--verify');
    if (process.argv.includes('--verify') && !ruleArg) { console.log('--verify needs a doc file path'); return 2; }
    if (ruleArg) return verify(projectRoot, ruleArg);
    const bodyArg = argOf('--body');
    if (process.argv.includes('--body') && !bodyArg) { console.log('--body needs a file path (or `-` for stdin)'); return 2; }
    if (bodyArg) return compare(projectRoot, bodyArg);
    if (process.argv.includes('--state')) return printState(projectRoot);
    if (process.argv.includes('--rule')) return writeAwarenessRule(projectRoot).code;
    if (process.argv.includes('--write')) return writeRule(projectRoot, process.argv.includes('--refresh'));
    return report(projectRoot);
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

if (IS_MAIN)
{
    blockingStdio();
    process.exitCode = main();
}
