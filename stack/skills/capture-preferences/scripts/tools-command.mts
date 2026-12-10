#!/usr/bin/env node
// tools.js - the scripted half of /capture-preferences tools: the tools doc (TOOLS-PREFERENCES.md - which tools each job
// uses first, what each is for, which servers stay with the main session), this machine's inventory of every tool it
// reaches, the order each session and seat is told at its start, and the inventory's refresh on update. The doc is the
// user's decisions and may be committed; the inventory is this machine's facts and never is. The hooks
// (preferences-session.js) and the installer (install/docs.mts) require this file from the snapshot.
//
// Usage, from the project root:
//   node .claude/skills/capture-preferences/scripts/tools.js lint      the doc against the adapter table and the inventory
//   node .../tools.js next                                             the id a new entry takes
//   node .../tools.js inventory [--session-tools <file>] [--label <prefix>=own:<label>]...
//                     every MCP server this project reaches and its tools, written to <data root>/state/tools-inventory.json
//   node .../tools.js order [--seat <agent file>]                      the start line the main session, or that seat, is sent
//   node .../tools.js validate                                         the `!! tools:` rows validate prints
//   node .../tools.js refresh                                          the inventory re-read where its registrations changed (update)
//   --project <dir>   the project root (default: the current directory)
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as prefs from './preferences-command.mts';
import * as client from './mcp-client.mts';
import * as lsp from './lsp-coverage.mts';
import { pluginsRoot } from './plugins-root.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./tools.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// A hook engine beside the skills folder (the plugin, a real copy in .claude), else in the project's .claude/hooks: a
// script reached through a link runs from the store, .alfred/stack, where no engine sits.
export const hookEngine = <T extends object>(name: string, root: string): T | null => [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(root, '.claude', 'hooks')].map((d) => path.join(d, name)).filter((f) => fs.existsSync(f)).map((f) => require(f))[0] || null;
// The stack's variables (D4) set on the process env before the first read: the hooks' loader; with none, the env as it is.
let loader: Loader | null = null;
try
{
    loader = hookEngine<Loader>('layout.mts', process.env.CLAUDE_PROJECT_DIR || process.cwd());
    (loader as Loader).applyVariables(process.env.CLAUDE_PROJECT_DIR || (loader as Loader).projectRootOf(process.cwd()).checkout);
}
catch { /* the process env as it stands */ }

type Env = NodeJS.ProcessEnv;
type ToolInfo = Extract<Awaited<ReturnType<typeof client.listServer>>, { ok: true }>['tools'][number];
interface AdapterType
{
    stack: string[];
    version: string | null;
    hosts: string[];
    packages: string[];
    sources?: string[];
    tools: string[];
    edit: string[];
    jobs?: Record<string, string[]>;
}
interface AdapterJob
{
    purpose?: string;
    default?: string[];
}
interface Adapters
{
    builtins?: string[];
    deferred?: string[];
    types: Record<string, AdapterType>;
    jobs?: Record<string, AdapterJob>;
}
type Rank = { kind: 'builtin'; name: string } | { kind: 'server'; type: string; tools: string[] };
type RankResult = { error: string; rank?: undefined } | { rank: Rank; error?: undefined };
interface Deny
{
    type: string;
    tool: string | null;
}
interface ToolsEntry
{
    id: string | null;
    heading: string;
    job: string | null;
    hasOrder: boolean;
    ranks: Rank[];
    purpose: string;
    held: string[];
    deny: Deny[];
    why: string;
    isDefault?: boolean;
}
interface ToolsDoc
{
    text: string;
    abs: string;
    rel: string;
    skipped?: undefined;
    why?: undefined;
}
interface SkippedDoc
{
    skipped: 'link' | 'not a file';
    why: string;
    abs: string;
    rel: string;
    text?: undefined;
}
type FoundDoc = ToolsDoc | SkippedDoc;
interface ToolMeta
{
    readOnly: boolean | null;
    destructive: boolean | null;
    target: string | null;
}
interface InventoryEntry
{
    name: string;
    prefix: string;
    scope: string;
    plugin?: string;
    type: string;
    version: string | null;
    registration: string | null;
    listed: string;
    why?: string;
    tools: Record<string, ToolMeta>;
}
interface Inventory
{
    version: number;
    captured: string;
    servers: Record<string, InventoryEntry>;
}
interface ServerDef
{
    type?: unknown;
    command?: unknown;
    args?: unknown;
    url?: unknown;
}
interface Registrations
{
    state: string;
    servers: Record<string, ServerDef | null>;
}
interface RegistrationFile
{
    mcpServers?: unknown;
    disabledMcpServers?: unknown;
    projects?: Record<string, RegistrationFile | undefined> | null;
}
interface PluginRow
{
    name: string;
    enabled: boolean;
    installPath: string | null;
    scope: string | null;
    projectPath: string | null;
    servers: Record<string, ServerDef | null>;
}
interface PluginListEntry
{
    id?: unknown;
    name?: unknown;
    enabled?: unknown;
    installPath?: unknown;
    scope?: unknown;
    projectPath?: unknown;
    mcpServers?: unknown;
}
type PluginListing = { ok: true; out: string } | { ok: false };
type ListPlugins = (projectRoot: string) => Promise<PluginListing> | PluginListing;
interface Classification
{
    type: string | null;
    version: string | null;
    atPin: boolean;
}
interface Candidate
{
    name: string;
    scope: string;
    plugin: string | null;
    pluginRoot: string | null;
    def: ServerDef;
}
interface ReachServer
{
    prefix: string;
    tools: Set<string>;
}
interface Reach
{
    builtins: Set<string>;
    servers: Map<string, ReachServer>;
    load: boolean;
    lspNone?: boolean;
    skipped?: Skipped[];
    parent?: Reach;
}
interface ResolvedRank
{
    label: string;
    names: string[];
    builtin?: boolean;
}
interface Skipped
{
    label: string;
    why: string;
}
interface Job
{
    job: string;
    purpose: string;
    ranks: ResolvedRank[];
    skipped: Skipped[];
    isDefault: boolean;
    fellBack: boolean;
}
interface Seat
{
    frontmatter: string;
}
interface MemorySetting
{
    file: string;
    abs: string;
    value: unknown;
    project: boolean;
}
interface Refusal
{
    text: string;
}
interface Share
{
    member: string;
    dir: string;
}
interface DocsState
{
    dir: string;
    shown: string;
    versioning: string;
    refusal: Refusal | null;
    setting: string | null;
    share: Share | null;
}
interface Variables
{
    values: Record<string, string | undefined>;
    from: Record<string, string | undefined>;
}
interface SettingsOptions
{
    env?: Env;
    home?: string;
    platform?: string;
    managed?: unknown;
}
// The hook engine (hooks/layout.mts) as this script uses it: the members older copies lack are optional.
interface Loader
{
    applyVariables(projectRoot: string): void;
    projectRootOf(cwd: string): { checkout: string };
    variablesOf(projectRoot: string, options: { env: Env; layers?: string }): Variables;
    realpathOrSelf?(p: string): string;
    memoryRowMatches?(value: unknown, hash: string | null): boolean;
    docsMemoryDir?(projectRoot: string, options: { env: Env }): string;
    docsMemoryRefusal(projectRoot: string, options: { wanted: string; tracked?: (file: string) => boolean; ours: (value: unknown) => boolean; home: string; platform?: string }): Refusal | null;
    memoryDirSetting(projectRoot: string, options: SettingsOptions): string | null;
    docsMemoryShare(projectRoot: string, options: SettingsOptions): Share | null;
    dirKey(dir: string): string;
    memoryDirsOf(projectRoot: string, options: { env: Env }): string[];
    defaultMemoryDirs(projectRoot: string, options: { env: Env }): string[];
    memoryFiles(dir: string): string[];
    mainCounterpart(projectRoot: string): string | null;
    gitTopOf(projectRoot: string, options: { home: string }): string | null;
    worktreeMain(top: string): unknown;
    localSettingsFile(projectRoot: string, options: { home: string; platform?: string }): string | null;
}
interface SecretChain
{
    chainOf(projectRoot: string, options: { env: Env }): { values: Record<string, unknown> };
}

export const TOOLS_DOC = 'TOOLS-PREFERENCES.md';
// The doc's cap. The main session gets every entry at every start, and each rank's Load clause spells its tools in full,
// so the line itself has a cap too: with the personal push beside it, one hook output stays well under Claude Code's.
export const TOOLS_CAP = 3000;
export const TOOLS_LINE_CAP = 4000;
// The account file (`.claude.json`) is the CLI's own and can run to megabytes, and the hook runs at every start: one over this size is not read.
export const ACCOUNT_FILE_MAX_BYTES = 4 * 1024 * 1024;
const ACCOUNT_FILE_SKIPPED: Skipped = { label: 'account file', why: `over ${ACCOUNT_FILE_MAX_BYTES / (1024 * 1024)} MB, not read` };
// A launch word naming a package by its git source: `git+<scheme>://<host>/<path>`, the path with an optional `.git`, `@<ref>` (a ref may hold `/`) and `#<fragment>`.
const GIT_SOURCE = /^git\+[a-z][a-z0-9+.-]*:\/\/[^/\s]*\/(.+?)(?:\.git)?(?:@[^@\s#]*)?(?:#.*)?$/i;
export const TOOLS_FIELD = /^- (Job|Order|Purpose|Held|Deny|Why):\s*(.*?)\s*$/;
const ADAPTERS = path.join(import.meta.dirname, 'tool-adapters.json');
export const PREFS_DIR = 'preferences';
const TYPE = /^(?:own:[a-z0-9][\w-]*|[A-Za-z][\w-]*)$/;
const TOOL = /^[\w.-]+$/;
// One server's listing; the capture runs them in parallel, so a capture takes about this long whatever it finds.
const LIST_TIMEOUT_MS = 30000;
const PLUGIN_LIST_TIMEOUT_MS = 45000;

const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const shown = (projectRoot: string, abs: string): string =>
{
    const rel = path.relative(projectRoot, abs);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs).split(path.sep).join('/');
};

// Where the code assumes the hook engine loaded, a missing one throws as it always did.
const engine = (): Loader => loader as Loader;

// ---------------------------------------------------------------- the adapter table

let adapterCache: Adapters | null = null;
// The built table beside this script (scripts/tool-adapters.mts builds it from meta/tool-adapters.json).
export function readAdapters(): Adapters
{
    if (!adapterCache) adapterCache = JSON.parse(fs.readFileSync(ADAPTERS, 'utf8')) as Adapters;
    return adapterCache;
}
const isOwn = (type: unknown): boolean => String(type).startsWith('own:');

// ---------------------------------------------------------------- the doc

// The doc where the other preferences docs are looked for: this checkout, then a linked worktree's main checkout. A doc
// that is a link is never read and never passed over for another copy - the start line pastes its purposes, and a cloned
// repo could point one anywhere (the rule preferences.js keeps, audit 2026-10-21 PF-1).
// `dirs` is a reader's list (prefs.readDirs: the own dirs, then the ancestors'); the default is the project's own alone,
// which every capture verb keeps.
// The first doc in place, read; one that is a link or not a regular file (a FIFO would block the read) is returned as
// `{ skipped, why }` unread, so the start line and lint can name it (R042).
function findToolsDoc(projectRoot: string, { dirs }: { dirs?: { dir: string; skip?: Set<string> }[] } = {}): FoundDoc | null
{
    for (const { dir, skip } of dirs || prefs.prefsDirs(projectRoot).map((d): { dir: string; skip?: Set<string> } => ({ dir: d })))
    {
        if (skip && skip.has(TOOLS_DOC)) continue;
        const abs = path.join(dir, TOOLS_DOC);
        let st: fs.Stats;
        try { st = fs.lstatSync(abs); } catch { continue; }
        const rel = shown(projectRoot, abs);
        if (st.isSymbolicLink()) return { skipped: 'link', why: 'a link', abs, rel };
        if (!st.isFile()) return { skipped: 'not a file', why: 'not a regular file', abs, rel };
        const text = readText(abs);
        if (text !== null) return { text, abs, rel };
    }
    return null;
}
export function readToolsDoc(projectRoot: string, opts: { dirs?: { dir: string; skip?: Set<string> }[] } = {}): ToolsDoc | null
{
    const found = findToolsDoc(projectRoot, opts);
    return found && !found.skipped ? found : null;
}

// One `Order:` rank: a built-in alone, or a type followed by the tools of it that serve the job.
function parseRank(text: string, builtins: string[]): RankResult
{
    const t = String(text).trim();
    const m = /^(\S+)(?:\s+(.*))?$/.exec(t);
    if (!m || !TYPE.test(m[1] as string)) return { error: `rank '${t}' is not '<type> <tool>, ...' or a built-in` };
    const rest = (m[2] || '').trim();
    if (builtins.includes(m[1] as string)) return rest ? { error: `${m[1]} is a built-in and takes no tools` } : { rank: { kind: 'builtin', name: m[1] as string } };
    const tools = rest ? rest.split(',').map((x) => x.trim()) : [];
    if (tools.some((x) => !TOOL.test(x))) return { error: `rank '${t}' is not '<type> <tool>, ...' or a built-in` };
    return { rank: { kind: 'server', type: m[1] as string, tools } };
}

// The doc's entries with their ranks and deny lists; `problems` are the ranks that do not parse.
export function parseToolsDoc(text: string | null, adapters: Adapters = readAdapters()): { entries: ToolsEntry[]; problems: string[] }
{
    const builtins = adapters.builtins || [];
    const problems: string[] = [];
    const entries = prefs.parseSections(text, TOOLS_FIELD).map((s) =>
    {
        const f = s.fields;
        const label = s.id || `\`## ${s.heading}\``;
        const ranks: Rank[] = [];
        if (f.Order !== undefined)
            for (const part of String(f.Order).split('>'))
            {
                const r = parseRank(part, builtins);
                if (r.error !== undefined) problems.push(`${label}: ${r.error}`);
                else ranks.push(r.rank);
            }
        const deny = String(f.Deny || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) =>
        {
            const [type, tool] = x.split(/\s+/) as [string, string | undefined];
            return { type, tool: tool || null };
        });
        return {
            id: s.id, heading: s.heading, job: f.Job === undefined ? null : f.Job.trim().toLowerCase(), hasOrder: f.Order !== undefined, ranks,
            purpose: f.Purpose || '', held: String(f.Held || '').split(',').map((x) => x.trim()).filter(Boolean), deny, why: f.Why || '',
        };
    });
    return { entries, problems };
}

// The inventory server an own: type names on this machine, or null.
const ownServer = (inventory: Inventory | null, type: string): InventoryEntry | null => Object.values((inventory && inventory.servers) || {}).find((s) => s && s.type === type) || null;

// Letters to add, drop or change to turn one name into the other - a job one or two from a table job is a typo of it.
function editDistance(a: string, b: string): number
{
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++)
    {
        const row = [i];
        for (let j = 1; j <= b.length; j++) row[j] = Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = row;
    }
    return prev[b.length] as number;
}

// Problems fail lint; notes are true of this machine only (a teammate's own: type) or are a choice worth naming.
// `shapeOnly` leaves out what is true of this machine or this release - a ranked tool its server or pin lacks: the start
// line skips that rank and names it, and only a doc whose shape is broken loses the defaults.
export function lintToolsDoc(text: string | null, { adapters = readAdapters(), inventory = null, shapeOnly = false }: { adapters?: Adapters; inventory?: Inventory | null; shapeOnly?: boolean } = {}): { problems: string[]; notes: string[] }
{
    const problems: string[] = [];
    const notes: string[] = [];
    const body = String(text || '');
    if (body.length > TOOLS_CAP) problems.push(`${TOOLS_DOC} is ${body.length} chars - the cap is ${TOOLS_CAP}`);
    const parsed = parseToolsDoc(body, adapters);
    problems.push(...parsed.problems);
    // An empty file, or text not in the shape, is broken - read as a doc ranking nothing, the defaults would fill every job.
    if (!parsed.entries.length) problems.push(`${TOOLS_DOC} holds no \`## T<n>\` entry - rank a job through /capture-preferences tools, or remove the file for the stack's defaults`);
    const types = adapters.types || {};
    const denied = parsed.entries.filter((e) => e.job === 'deny').flatMap((e) => e.deny);
    const jobs = new Map<string, string>();
    const tableJobs = Object.keys(adapters.jobs || {});
    for (const e of parsed.entries)
    {
        if (!e.id) { problems.push(`\`## ${e.heading}\` has no T<n> id`); continue; }
        if (!e.id.startsWith('T')) { problems.push(`${e.id} is not a T<n> id - this doc's entries are T1, T2, ...`); continue; }
        if (!e.job) { problems.push(`${e.id}: no Job: line`); continue; }
        if (!/^[a-z][a-z0-9 -]*$/.test(e.job)) { problems.push(`${e.id}: job '${e.job}' is not a name - use lower-case letters, digits, spaces and dashes`); continue; }
        // A misspelt table job is told as the user's own while the table job quietly takes the defaults.
        const near = e.job === 'deny' || tableJobs.includes(e.job) ? null : tableJobs.map((j): [string, number] => [j, editDistance(e.job as string, j)]).find(([, d]) => d <= 2);
        if (near) { problems.push(`${e.id}: ${e.job} is ${near[1]} letter${near[1] > 1 ? 's' : ''} from the table's ${near[0]} job - spell the table job exactly, or give your own job a name further from it`); continue; }
        if (e.job === 'deny')
        {
            if (e.hasOrder) problems.push(`${e.id}: the deny entry takes Deny:, not Order:`);
            if (!e.deny.length) problems.push(`${e.id}: no Deny: line`);
            for (const d of e.deny) if (!types[d.type] && !isOwn(d.type)) problems.push(`${e.id}: ${d.type} is neither a known type nor own:<label>`);
            continue;
        }
        if (!e.hasOrder) { problems.push(`${e.id}: no Order: line`); continue; }
        if (jobs.has(e.job)) problems.push(`${e.id}: ${e.job} is already ${jobs.get(e.job)}'s job`);
        else jobs.set(e.job, e.id);
        for (const r of e.ranks)
        {
            if (r.kind !== 'server') continue;
            const known = types[r.type];
            if (!known && !isOwn(r.type)) { problems.push(`${e.id}: ${r.type} is neither a known type nor own:<label>`); continue; }
            if (!r.tools.length) { problems.push(`${e.id}: ${r.type} names no tool - a server rank is the type and the tools of it that serve the job`); continue; }
            if (shapeOnly) { /* a tool's presence is this machine's or this pin's fact */ }
            else if (known)
            {
                for (const tool of r.tools) if (!known.tools.includes(tool)) problems.push(`${e.id}: ${r.type} ${tool} is not a tool of ${r.type}${known.version ? ` at ${known.version}` : ''}`);
            }
            else
            {
                const server = ownServer(inventory, r.type);
                if (!server) notes.push(`${e.id}: ${r.type} has no inventory entry here - run /capture-preferences tools on this machine`);
                else for (const tool of r.tools) if (!(server.tools && server.tools[tool])) problems.push(`${e.id}: ${r.type} ${tool} is not a tool of ${r.type} here`);
            }
            for (const tool of r.tools)
                if (denied.some((d) => d.type === r.type && (!d.tool || d.tool === tool))) notes.push(`${e.id}: ${r.type} ${tool} is also denied - agents skip that rank`);
        }
    }
    return { problems, notes };
}

// The id a new entry takes: past every id in use and every retired one.
export function nextToolsId(text: string | null): string
{
    const used = [...prefs.parseSections(text, TOOLS_FIELD).map((s) => s.id), ...prefs.retiredIds(text)]
        .filter((id): id is string => id !== null && id !== '' && id.startsWith('T')).map((id) => Number(id.slice(1))).filter(Number.isInteger);
    return `T${used.length ? Math.max(...used) + 1 : 1}`;
}

// ---------------------------------------------------------------- the inventory file

export const inventoryPath = (projectRoot: string): string => path.resolve(projectRoot, prefs.dataRoot(projectRoot), 'state', 'tools-inventory.json');
// The inventory, null when there is none, 'garbage' when the file is not one.
export function readInventory(projectRoot: string): Inventory | 'garbage' | null
{
    const text = readText(inventoryPath(projectRoot));
    if (text === null) return null;
    try
    {
        const inv = JSON.parse(text);
        return inv && typeof inv === 'object' && inv.servers && typeof inv.servers === 'object' ? inv : 'garbage';
    }
    catch { return 'garbage'; }
}
const usableInventory = (inv: Inventory | 'garbage' | null): Inventory | null => (inv && inv !== 'garbage' ? inv : null);
// Written beside itself and renamed over the file, so a reader never meets half an inventory.
export function writeInventory(projectRoot: string, inventory: Inventory): void
{
    const file = inventoryPath(projectRoot);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(inventory, null, 2)}\n`);
    fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- what this project reaches

export const accountFileOf = (env: Env = process.env): string => path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');

// One scope's registrations, read-only, judged as scripts/install/mcp.mts registrationsAt judges them (a test holds the
// two equal): `claude mcp get` would start the server to health-check it, and a known type is never started. The account
// file is the CLI's own and whole only as an object; a 0-byte, array or scalar one is unreadable.
function registrationsAt(scope: string, { projectRoot, accountFile }: { projectRoot: string; accountFile: string }): Registrations
{
    const read = readRegistrationFile(scope === 'project' ? path.join(projectRoot, '.mcp.json') : accountFile, scope);
    return 'state' in read ? { state: read.state, servers: {} } : { state: 'read', servers: serversAt(scope, read.data, projectRoot) };
}
// One registration file parsed: its state where it cannot be read, else its data - null for an empty project file.
function readRegistrationFile(file: string, scope: string): { state: string } | { data: RegistrationFile | null }
{
    let data: RegistrationFile | null;
    try { const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); data = raw.trim() ? JSON.parse(raw) : scope === 'project' ? {} : null; }
    catch (err) { return { state: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'unreadable' }; }
    if (scope !== 'project' && (!data || typeof data !== 'object' || Array.isArray(data))) return { state: 'unreadable' };
    return { data };
}
// This project's entry under the account file's `projects`. The CLI keys a project by the path it was started from, so a
// symlinked or differently spelt key (`/var` for `/private/var`, `C:/` for `C:\`) is found by what it resolves to.
function projectEntryOf(data: RegistrationFile | null, projectRoot: string): RegistrationFile | undefined
{
    const projects = (data && data.projects) || {};
    let real = projectRoot;
    try { real = fs.realpathSync(projectRoot); } catch { /* the path as given */ }
    let hit: RegistrationFile | undefined = projects[projectRoot] || projects[real];
    if (!hit) for (const [key, value] of Object.entries(projects))
    {
        let resolved: string;
        try { resolved = fs.realpathSync(key); } catch { continue; }
        if (resolved === real) { hit = value; break; }
    }
    return hit;
}
// A scope's servers out of its parsed file: the project file's and the account file's top-level `mcpServers`, or this project's entry under `projects`.
function serversAt(scope: string, data: RegistrationFile | null, projectRoot: string): Registrations['servers']
{
    let servers = data && data.mcpServers;
    if (scope === 'local') servers = (projectEntryOf(data, projectRoot) || {}).mcpServers;
    return servers && typeof servers === 'object' && !Array.isArray(servers) ? servers as Registrations['servers'] : {};
}
// The servers this project switched off: `disabledMcpServers` in the project's account-file entry, 'an opt-out list for
// user-configured servers, plugin servers ...' that Claude Code does not connect to (code.claude.com/docs/en/mcp, 'Disable a
// server without removing it', read 2026-12-09).
function disabledAt(data: RegistrationFile | null, projectRoot: string): Set<string>
{
    const list = (projectEntryOf(data, projectRoot) || {}).disabledMcpServers;
    return new Set(Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : []);
}
// The account file's servers for this project, local scope before user scope, from ONE read - none when the file is missing, not JSON or over the cap, and `overCap` says the last. `off` is the project's disabledMcpServers from the same read.
function accountServers(accountFile: string, projectRoot: string): { servers: Registrations['servers'][]; off: Set<string>; overCap: boolean }
{
    let size = 0;
    try { size = fs.statSync(accountFile).size; } catch { return { servers: [], off: new Set(), overCap: false }; }
    if (size > ACCOUNT_FILE_MAX_BYTES) return { servers: [], off: new Set(), overCap: true };
    const read = readRegistrationFile(accountFile, 'user');
    if (!('data' in read)) return { servers: [], off: new Set(), overCap: false };
    // a server this project switched off is not reached, whichever scope registered it
    const off = disabledAt(read.data, projectRoot);
    const on = (found: Registrations['servers']): Registrations['servers'] => Object.fromEntries(Object.entries(found).filter(([name]) => !off.has(name)));
    return { servers: ['local', 'user'].map((scope) => on(serversAt(scope, read.data, projectRoot))), off, overCap: false };
}
export function registrations({ projectRoot, accountFile = accountFileOf() }: { projectRoot: string; accountFile?: string }): Record<string, Registrations>
{
    return Object.fromEntries(['project', 'user', 'local'].map((scope): [string, Registrations] => [scope, registrationsAt(scope, { projectRoot, accountFile })]));
}

const readJsonFile = <T extends object = Record<string, unknown>>(file: string): T | null => { try { return JSON.parse((readText(file) || 'null').replace(/^\uFEFF/, '')); } catch { return null; } };
// The managed settings file per OS (code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file'), the same
// paths hooks/layout.mts managedSettingsFile gives: a copied skill cannot import from the hooks folder.
export function managedSettingsFile(platform: string = process.platform, env: Env = process.env): string
{
    if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
    if (platform === 'win32') return path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-settings.json');
    return '/etc/claude-code/managed-settings.json';
}
// The settings files that count for this project, in the order Claude Code gives them precedence
// (code.claude.com/docs/en/settings, 'Settings precedence'): the account file, the project's settings.json, its
// settings.local.json, then the managed policy - managed-settings.json first and its managed-settings.d drop-ins after it in
// name order. `enabledPlugins` and `disabledMcpjsonServers` both read this one list, so the two cannot drift. `managedFile`
// stands in for the OS path, for a test.
function settingsFiles(projectRoot: string, env: Env, managedFile: string): string[]
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const dropDir = path.join(path.dirname(managedFile), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dropDir, n)); } catch { /* none */ }
    return [account, path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json'), managedFile, ...drops];
}
// `enabledPlugins` as the settings resolve it for this project, each file overriding the ones before it. A file that is
// missing or not JSON adds nothing.
export function enabledPlugins(projectRoot: string, env: Env = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Map<string, boolean>
{
    const state = new Map<string, boolean>();
    for (const file of settingsFiles(projectRoot, env, managedFile))
    {
        const data = readJsonFile<{ enabledPlugins?: unknown }>(file);
        const map = data && typeof data === 'object' ? data.enabledPlugins : null;
        if (map && typeof map === 'object' && !Array.isArray(map))
            for (const [id, on] of Object.entries(map)) state.set(String(id).split('@')[0] as string, on === true);
    }
    return state;
}
// The `.mcp.json` servers any of those settings files rejects. Claude Code (code.claude.com/docs/en/mcp, read 2026-12-10):
// 'A `disabledMcpjsonServers` entry in any settings file still rejects the server.' So the names of every file are joined,
// and a file that is missing or not JSON adds none.
export function disabledMcpjsonServers(projectRoot: string, env: Env = process.env, managedFile: string = managedSettingsFile(process.platform, env)): Set<string>
{
    const off = new Set<string>();
    for (const file of settingsFiles(projectRoot, env, managedFile))
    {
        const data = readJsonFile<{ disabledMcpjsonServers?: unknown }>(file);
        const list = data && typeof data === 'object' ? data.disabledMcpjsonServers : null;
        if (Array.isArray(list)) for (const name of list) if (typeof name === 'string') off.add(name);
    }
    return off;
}

// `claude plugin list --json`: one row per plugin name, its narrowest install scope deciding (local, then project, then
// user), another project's project-scope row left out - the reading capture-awareness's inventory makes of it.
const SCOPES = ['local', 'project', 'user', 'managed'];
const scopeRank = (row: { scope?: unknown; projectPath?: unknown }): number => (SCOPES.includes(row.scope as string) ? SCOPES.indexOf(row.scope as string) : (row.projectPath ? 1 : 2));
const realOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
export function pluginRows(out: string, projectRoot: string): PluginRow[]
{
    let rows: unknown[];
    try { const data = JSON.parse(out); rows = Array.isArray(data) ? data : (data && Array.isArray(data.installed) ? data.installed : []); }
    catch { return []; }
    const here = realOf(projectRoot);
    const byName = new Map<string, PluginRow>();
    for (const raw of rows)
    {
        if (!raw || typeof raw !== 'object') continue;
        const e: PluginListEntry = raw;
        const name = String(e.id || e.name || '').split('@')[0];
        if (!name) continue;
        if (e.projectPath && realOf(String(e.projectPath)) !== here) continue;
        const row = { name, enabled: e.enabled === true, installPath: e.installPath ? String(e.installPath) : null, scope: e.scope ? String(e.scope) : null,
            projectPath: e.projectPath ? String(e.projectPath) : null, servers: e.mcpServers && typeof e.mcpServers === 'object' && !Array.isArray(e.mcpServers) ? e.mcpServers as PluginRow['servers'] : {} };
        const prev = byName.get(name);
        if (!prev || scopeRank(row) < scopeRank(prev)) byName.set(name, row);
    }
    return [...byName.values()];
}
// A plugin server's launch: the listing's own when it carries one, else the plugin's .mcp.json, its plugin.json, or its
// marketplace entry's inline mcpServers (the stack's own shape).
function pluginDef(row: PluginRow, server: string): ServerDef
{
    const has = (d: unknown): d is ServerDef => Boolean(d && typeof d === 'object' && ((d as ServerDef).command || (d as ServerDef).url));
    const own = row.servers[server];
    if (has(own)) return own;
    if (!row.installPath) return {};
    const fromMap = (data: { mcpServers?: unknown } | null): ServerDef | null => { const map = (data && (data.mcpServers || data)) as Record<string, unknown> | null; return map && typeof map === 'object' && has(map[server]) ? map[server] : null; };
    const mcpJson = fromMap(readJsonFile(path.join(row.installPath, '.mcp.json')));
    if (mcpJson) return mcpJson;
    const manifest = readJsonFile<{ mcpServers?: Record<string, unknown> }>(path.join(row.installPath, '.claude-plugin', 'plugin.json'));
    if (manifest && manifest.mcpServers && typeof manifest.mcpServers === 'object' && has(manifest.mcpServers[server])) return manifest.mcpServers[server];
    const market = readJsonFile<{ plugins?: { name?: unknown; mcpServers?: Record<string, unknown> }[] }>(path.join(row.installPath, '.claude-plugin', 'marketplace.json'));
    const entry = market && Array.isArray(market.plugins) ? market.plugins.find((p) => p && p.name === row.name) : null;
    const found = entry && entry.mcpServers && entry.mcpServers[server];
    return (has(found) && found) || {};
}
function claudePluginList(projectRoot: string): Promise<PluginListing>
{
    const plan = client.commandPlan('claude', ['plugin', 'list', '--json'], { cwd: projectRoot });
    if ('why' in plan) return Promise.resolve({ ok: false });
    const r = spawnSync(plan.cmd, plan.args, { ...plan.opts, cwd: projectRoot, encoding: 'utf8', timeout: PLUGIN_LIST_TIMEOUT_MS, windowsHide: true });
    return Promise.resolve(r.status === 0 && String(r.stdout || '').trim() ? { ok: true, out: r.stdout } : { ok: false });
}

// ---------------------------------------------------------------- one server: its type, its prefix, its registration

// A launch word naming the package, bare or at a version (`pkg@1.2.3`, `pkg==1.2.3`, `pkg[extra]==1.2.3`).
function packageVersion(word: string, pkg: string): { version: string | null } | null
{
    if (word === pkg) return { version: null };
    if (!word.startsWith(pkg)) return null;
    const m = /^(?:\[[^\]]*\])?(?:@|==)([^\s@=]+)$/.exec(word.slice(pkg.length));
    return m ? { version: m[1] as string } : null;
}
// A launch word that is a git source whose path ends in the row's source (`<owner>/<name>`), at the path's start or after a `/`;
// a git host reads the owner and name in any letter case.
function gitSourceMatches(word: string, source: string): boolean
{
    const where = GIT_SOURCE.exec(word)?.[1]?.toLowerCase();
    const wanted = source.toLowerCase();
    return where !== undefined && (where === wanted || where.endsWith(`/${wanted}`));
}
// The known type a registration is, and whether it runs at the table's pinned version - read from the table, never started.
export function classify(def: unknown, { plugin = null, adapters = readAdapters() }: { plugin?: string | null; adapters?: Adapters } = {}): Classification
{
    const types = Object.entries(adapters.types || {});
    if (plugin) for (const [type, t] of types) if (t.stack.includes(plugin)) return { type, version: t.version, atPin: true };
    const d: ServerDef = def && typeof def === 'object' ? def : {};
    let host: string | null = null;
    try { host = d.url ? new URL(String(d.url)).host : null; } catch { host = null; }
    if (host) for (const [type, t] of types) if (t.hosts.includes(host)) return { type, version: null, atPin: t.version === null };
    const words = [d.command, ...(Array.isArray(d.args) ? d.args : [])].filter((w) => w !== undefined && w !== null).map(String);
    for (const [type, t] of types)
        for (const pkg of t.packages)
            for (const word of words)
            {
                const m = packageVersion(word, pkg);
                if (m) return { type, version: m.version, atPin: m.version !== null && m.version === t.version };
            }
    for (const [type, t] of types)
        for (const source of t.sources || [])
            if (words.some((word) => gitSourceMatches(word, source))) return { type, version: null, atPin: false };
    return { type: null, version: null, atPin: false };
}
// What a refresh compares: the launch, never its env or headers - a rotated key lists the same tools.
export function registrationHash(def: unknown): string
{
    const d: ServerDef = def && typeof def === 'object' ? def : {};
    const shape = { type: d.type || null, command: d.command || null, args: Array.isArray(d.args) ? d.args.map(String) : [], url: d.url || null };
    return crypto.createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
// The name Claude Code gives a server's tools: `mcp__<server>__`, a plugin's `mcp__plugin_<plugin>_<server>__`.
const safeName = (x: unknown): string => String(x).replace(/[^A-Za-z0-9_-]/g, '_');
export const prefixOf = (name: string, plugin?: string | null): string => (plugin ? `mcp__plugin_${safeName(plugin)}_${safeName(name)}__` : `mcp__${safeName(name)}__`);
const ownLabel = (name: unknown): string => `own:${String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server'}`;
const tableTools = (t: AdapterType): Record<string, ToolMeta> => Object.fromEntries(t.tools.map((n) => [n, { readOnly: null, destructive: t.edit.includes(n) ? true : null, target: null }]));
const listedTools = (list: ToolInfo[]): Record<string, ToolMeta> => Object.fromEntries(list.map((t) => [t.name, { readOnly: t.readOnly, destructive: t.destructive, target: t.target }]));
const namesTools = (names: Iterable<string>): Record<string, ToolMeta> => Object.fromEntries([...names].sort().map((n) => [n, { readOnly: null, destructive: null, target: null }]));

// Every server this project reaches, by the name its tools carry. A name at several scopes is taken where Claude Code
// takes it - local, then project, then user; an enabled plugin's servers sit under their own plugin prefix.
async function candidates({ projectRoot, env, listPlugins, lines }: { projectRoot: string; env: Env; listPlugins: ListPlugins; lines: string[] }): Promise<Candidate[]>
{
    const regs = registrations({ projectRoot, accountFile: accountFileOf(env) });
    const byName = new Map<string, Candidate>();
    for (const scope of ['user', 'project', 'local'])
        for (const [name, def] of Object.entries((regs[scope] as Registrations).servers)) byName.set(name, { name, scope, plugin: null, pluginRoot: null, def: def && typeof def === 'object' ? def : {} });
    const out = [...byName.values()];
    const listing = await listPlugins(projectRoot);
    if (listing && listing.ok)
    {
        for (const row of pluginRows(listing.out, projectRoot))
        {
            if (!row.enabled) continue;
            for (const server of Object.keys(row.servers)) out.push({ name: server, scope: 'plugin', plugin: row.name, pluginRoot: row.installPath, def: pluginDef(row, server) });
        }
    }
    else
    {
        lines.push('tools: the claude CLI did not answer - plugin servers taken from the settings\' enabledPlugins');
        const stackNames = new Set(Object.values(readAdapters().types || {}).flatMap((t) => t.stack));
        for (const [name, on] of enabledPlugins(projectRoot, env)) if (on && stackNames.has(name)) out.push({ name, scope: 'plugin', plugin: name, pluginRoot: null, def: {} });
    }
    return out;
}

// The inventory: a known type at its pin from the table, every other server listed once (all in parallel, each capped),
// a failed one from the session's own names, and the servers only the session lists (a claude.ai connector) from those.
export async function takeInventory({ projectRoot, env = process.env, adapters = readAdapters(), sessionTools = [], listPlugins = claudePluginList, list = client.listServer, now = () => new Date().toISOString(), previous = null, labels = {} }: { projectRoot: string; env?: Env; adapters?: Adapters; sessionTools?: unknown[]; listPlugins?: ListPlugins; list?: typeof client.listServer; now?: () => string | Date; previous?: Inventory | null; labels?: Record<string, string> }): Promise<{ inventory: Inventory; lines: string[] }>
{
    const lines: string[] = [];
    const session = new Map<string, Set<string>>();
    for (const raw of sessionTools)
    {
        const name = String(raw || '').trim();
        const at = name.lastIndexOf('__');
        if (!name.startsWith('mcp__') || at <= 'mcp_'.length) continue;
        const prefix = name.slice(0, at + 2);
        if (!session.has(prefix)) session.set(prefix, new Set());
        (session.get(prefix) as Set<string>).add(name.slice(at + 2));
    }
    const was = (prefix: string): InventoryEntry | null => (previous && previous.servers && previous.servers[prefix]) || null;
    const found = await candidates({ projectRoot, env, listPlugins, lines });
    const servers: Record<string, InventoryEntry> = {};
    await Promise.all(found.map(async (c) =>
    {
        const prefix = prefixOf(c.name, c.plugin);
        const cls = classify(c.def, { plugin: c.plugin, adapters });
        const before = was(prefix);
        const keptType = before && isOwn(before.type) ? before.type : null;
        const entry = {
            name: c.name, prefix, scope: c.scope, ...(c.plugin ? { plugin: c.plugin } : {}),
            type: cls.type || labels[prefix] || keptType || ownLabel(c.name), version: cls.version, registration: registrationHash(c.def),
        };
        let listing: Pick<InventoryEntry, 'listed' | 'why' | 'tools'>;
        if (cls.type && cls.atPin) listing = { listed: 'table', tools: tableTools(adapters.types[cls.type] as AdapterType) };
        else
        {
            const r = await list(c.def, { env, pluginRoot: c.pluginRoot, timeoutMs: LIST_TIMEOUT_MS });
            if (r.ok) listing = { listed: 'exchange', tools: listedTools(r.tools) };
            else if (session.has(prefix)) listing = { listed: 'session', why: r.why, tools: namesTools(session.get(prefix) as Set<string>) };
            else listing = { listed: 'failed', why: r.why, tools: {} };
        }
        servers[prefix] = { ...entry, ...listing };
    }));
    for (const [prefix, names] of session)
    {
        if (servers[prefix]) continue;
        const name = prefix.slice('mcp__'.length, -2);
        const before = was(prefix);
        servers[prefix] = { name, prefix, scope: 'session', type: labels[prefix] || (before && isOwn(before.type) ? before.type : ownLabel(name)), version: null, registration: null, listed: 'session', tools: namesTools(names) };
    }
    const sorted = Object.fromEntries(Object.keys(servers).sort().map((k): [string, InventoryEntry] => [k, servers[k] as InventoryEntry]));
    for (const e of Object.values(sorted))
        lines.push(`tools: ${e.prefix} - ${e.type}${e.version ? ` ${e.version}` : ''} - ${Object.keys(e.tools).length} tools (${e.listed}${e.why && e.listed === 'failed' ? `: ${e.why}` : ''})`);
    lines.push(...secretsLines({ projectRoot, env, adapters }));
    return { inventory: { version: 1, captured: String(now()).slice(0, 10), servers: sorted }, lines };
}

// ---------------------------------------------------------------- the refresh on update

// The inventory brought up to date without a capture: an older release's server plugin and every registration of a known
// type at its pin are re-read from the table, a registration whose launch changed is listed again (all in parallel, each
// capped), one that is gone leaves, and every other server is never started. A server that cannot be listed keeps its entry and its old
// registration, so the next update tries again. Written only when something changed; a scope it cannot read keeps its own.
type Next = { kind: 'keep'; failed?: string } | { kind: 'gone' } | { kind: 'entry'; entry: InventoryEntry; how: 'table' | 'exchange' };
export async function refreshInventory({ projectRoot, env = process.env, adapters = readAdapters(), list = client.listServer, listPlugins = claudePluginList }: { projectRoot: string; env?: Env; adapters?: Adapters; list?: typeof client.listServer; listPlugins?: ListPlugins }): Promise<{ state: string; lines: string[] }>
{
    const raw = readInventory(projectRoot);
    if (raw === null) return { state: 'none', lines: [] };
    if (raw === 'garbage') return { state: 'none', lines: ['!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools'] };
    const accountFile = accountFileOf(env);
    const scopes = new Map<string, Registrations>();
    const scopeOf = (scope: string): Registrations => { if (!scopes.has(scope)) scopes.set(scope, registrationsAt(scope, { projectRoot, accountFile })); return scopes.get(scope) as Registrations; };
    // The promise is kept, not its answer: the entries ask in parallel, and the listing is one CLI start of up to 45 s.
    let plugins: Promise<PluginRow[] | 'unread'> | null = null;
    const pluginsOf = (): Promise<PluginRow[] | 'unread'> => (plugins ||= Promise.resolve(listPlugins(projectRoot)).then((r): PluginRow[] | 'unread' => (r && r.ok ? pluginRows(r.out, projectRoot) : 'unread'), (): 'unread' => 'unread'));
    const stackType = (e: InventoryEntry): string | null => (e.scope === 'plugin' && e.plugin ? classify({}, { plugin: e.plugin, adapters }).type : null);
    // The current launch: a def, 'gone', or 'unread' (its scope or the plugin listing could not be read).
    async function current(e: InventoryEntry): Promise<'unread' | 'gone' | { def: ServerDef; pluginRoot: string | null }>
    {
        if (e.scope === 'plugin')
        {
            const rows = await pluginsOf();
            if (rows === 'unread') return 'unread';
            const row = rows.find((r) => r.name === e.plugin);
            return row && row.servers[e.name] ? { def: pluginDef(row, e.name), pluginRoot: row.installPath } : 'gone';
        }
        const regs = scopeOf(e.scope);
        if (regs.state === 'unreadable') return 'unread';
        const def = regs.servers[e.name];
        return def === undefined ? 'gone' : { def: def && typeof def === 'object' ? def : {}, pluginRoot: null };
    }
    const fromTable = ({ why, ...e }: InventoryEntry, type: string, extra: Partial<InventoryEntry>): InventoryEntry => ({ ...e, type, version: (adapters.types[type] as AdapterType).version, ...extra, listed: 'table', tools: tableTools(adapters.types[type] as AdapterType) });
    async function next(e: InventoryEntry | null): Promise<Next>
    {
        if (!e || typeof e !== 'object' || !e.prefix || e.scope === 'session' || !e.registration) return { kind: 'keep' };
        const own = stackType(e);
        if (own) return { kind: 'entry', entry: fromTable(e, own, { registration: e.registration }), how: 'table' };
        const now = await current(e);
        if (now === 'unread') return { kind: 'keep' };
        if (now === 'gone') return { kind: 'gone' };
        const hash = registrationHash(now.def);
        const cls = classify(now.def, { plugin: e.plugin || null, adapters });
        if (cls.type && cls.atPin) return { kind: 'entry', entry: { ...fromTable(e, cls.type, { registration: hash }), version: cls.version }, how: 'table' };
        if (hash === e.registration && e.listed !== 'table') return { kind: 'keep' };
        const r = await list(now.def, { env, pluginRoot: now.pluginRoot, timeoutMs: LIST_TIMEOUT_MS });
        if (!r.ok) return { kind: 'keep', failed: r.why || 'no answer' };
        const { why, ...rest } = e;
        return { kind: 'entry', entry: { ...rest, type: cls.type || (isOwn(e.type) ? e.type : ownLabel(e.name)), version: cls.version, registration: hash, listed: 'exchange', tools: listedTools(r.tools) }, how: 'exchange' };
    }
    const keys = Object.keys(raw.servers);
    const results = await Promise.all(keys.map((k) => next(raw.servers[k] as InventoryEntry)));
    const lines: string[] = [];
    const servers: Record<string, InventoryEntry> = {};
    const touched: InventoryEntry[] = [];
    keys.forEach((k, i) =>
    {
        const e = raw.servers[k] as InventoryEntry;
        const r = results[i] as Next;
        if (r.kind === 'gone') { lines.push(`tools: ${e.prefix} is no longer registered - dropped from the inventory`); return; }
        if (r.kind === 'keep')
        {
            if (r.failed) lines.push(`!! tools: ${e.prefix} could not be re-listed (${r.failed}) - its recorded tools stand`);
            servers[k] = e;
            return;
        }
        const entry = r.entry;
        servers[k] = entry;
        if (JSON.stringify(entry) === JSON.stringify(e)) return;
        touched.push(entry);
        const n = Object.keys(entry.tools).length;
        lines.push(r.how === 'table' ? `tools: ${e.prefix} re-read from the table - ${n} tools` : `tools: ${e.prefix} re-listed - ${n} tools`);
    });
    const changed = touched.length > 0 || Object.keys(servers).length !== keys.length;
    // A ranked tool the new listing lacks: named once here, for the servers this run changed - the start line skips its rank.
    const doc = touched.length ? readToolsDoc(projectRoot) : null;
    if (doc)
    {
        const said = new Set<string>();
        for (const entry of parseToolsDoc(doc.text, adapters).entries)
            for (const rank of entry.ranks || [])
            {
                if (rank.kind !== 'server') continue;
                const sv = touched.find((t) => t.type === rank.type);
                if (!sv) continue;
                for (const tool of rank.tools)
                {
                    const key = `${rank.type} ${tool}`;
                    if (sv.tools[tool] || said.has(key)) continue;
                    said.add(key);
                    lines.push(`!! tools: ${key} is gone from ${sv.prefix} - its rank is skipped until /capture-preferences tools runs again`);
                }
            }
    }
    if (!changed) return { state: 'unchanged', lines };
    writeInventory(projectRoot, { ...raw, servers });
    return { state: 'refreshed', lines };
}

// ---------------------------------------------------------------- the order each actor is told

// What the main session reaches: every built-in, each enabled stack plugin's server, each project registration of a known
// type, and each inventory server still registered - a plugin's while its plugin stays enabled, a project one while
// .mcp.json still holds its name, a user or local one unless this project's disabledMcpServers names it. A type served twice is taken where first found, the stack's own plugin first. The
// account file adds this project's local-scope servers and the user-scope ones (the same two keys `registrations` reads)
// when it is ACCOUNT_FILE_MAX_BYTES or less: it can run to megabytes, and the hook runs at every start. One over the cap, or
// one that is missing or not JSON, adds nothing; an over-cap one is named in `skipped`.
export function mainReach({ projectRoot, env = process.env, adapters = readAdapters(), inventory = null }: { projectRoot: string; env?: Env; adapters?: Adapters; inventory?: Inventory | 'garbage' | null }): Reach
{
    const types = adapters.types || {};
    const inv = (inventory && inventory !== 'garbage' && inventory.servers) || {};
    const servers = new Map<string, ReachServer>();
    const add = (type: string, prefix: string, fallback: string[]): void =>
    {
        if (servers.has(type)) return;
        const held = inv[prefix];
        const listed = held && Object.keys(held.tools || {});
        servers.set(type, { prefix, tools: new Set(listed && listed.length ? listed : fallback) });
    };
    const enabled = enabledPlugins(projectRoot, env);
    const account = accountServers(accountFileOf(env), projectRoot);
    // A plugin server registers as `plugin:<plugin-name>:<server-name>` (code.claude.com/docs/en/mcp, read 2026-12-10: 'The
    // server itself registers under the scoped name `plugin:<plugin-name>:<server-name>`'), and `disabledMcpServers` is 'an
    // opt-out list for user-configured servers, plugin servers, ...' (same page). The docs name no other stored form, so only
    // that string is matched: if Claude Code stores another one, nothing matches and the order stays as it was. A stack
    // plugin's server is named like the plugin (`prefixOf(plugin, plugin)`).
    const pluginOff = (plugin: string, server: string): boolean => account.off.has(`plugin:${plugin}:${server}`);
    for (const [type, t] of Object.entries(types))
        for (const plugin of t.stack) if (enabled.get(plugin) === true && !pluginOff(plugin, plugin)) add(type, prefixOf(plugin, plugin), t.tools);
    const addServers = (found: Registrations['servers']): void =>
    {
        for (const [name, def] of Object.entries(found))
        {
            const c = classify(def, { adapters });
            if (c.type) add(c.type, prefixOf(name), (types[c.type] as AdapterType).tools);
        }
    };
    // A project `.mcp.json` server that a settings file lists in `disabledMcpjsonServers` is rejected, so it is not reached.
    const rejected = disabledMcpjsonServers(projectRoot, env);
    const project = Object.fromEntries(Object.entries(registrationsAt('project', { projectRoot, accountFile: accountFileOf(env) }).servers).filter(([name]) => !rejected.has(name)));
    addServers(project);
    for (const found of account.servers) addServers(found);
    for (const sv of Object.values(inv))
    {
        if (!sv || !sv.type || !sv.prefix) continue;
        if (sv.plugin && (enabled.get(sv.plugin) !== true || pluginOff(sv.plugin, sv.name))) continue;
        if (sv.scope === 'project' && !Object.prototype.hasOwnProperty.call(project, sv.name)) continue;
        if ((sv.scope === 'user' || sv.scope === 'local') && account.off.has(sv.name)) continue;
        add(sv.type, sv.prefix, []);
    }
    // The install-time language-server check: no file yet keeps LSP, as before it existed.
    const coverage = lsp.readCoverage(projectRoot);
    return { builtins: new Set(adapters.builtins || []), servers, load: true, lspNone: !!coverage && coverage.settled !== false && !coverage.covered.length, ...(account.overCap ? { skipped: [ACCOUNT_FILE_SKIPPED] } : {}) };
}

// A frontmatter list, as a comma line or a YAML list under the key; null when the key is absent.
function frontmatterList(frontmatter: unknown, key: string): string[] | null
{
    const text = String(frontmatter || '');
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const lines = ((block ? block[1] : text) as string).split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (at < 0) return null;
    const inline = (lines[at] as string).slice(key.length + 1).trim();
    if (inline) return inline.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    const out: string[] = [];
    for (const l of lines.slice(at + 1))
    {
        const m = /^\s+-\s+(.+?)\s*$/.exec(l);
        if (!m) break;
        out.push((m[1] as string).replace(/^['"]|['"]$/g, ''));
    }
    return out;
}
// What a seat reaches: what its `tools:` grants of the main reach - a whole server by its prefix, one tool by its full
// name, a built-in by its name - less its `disallowedTools`. A seat with no `tools:` line holds every tool, its MCP ones
// deferred, so it loads them as the main session does; a granted MCP tool is loaded already.
export function seatReach(frontmatter: unknown, main: Reach): Reach
{
    const granted = frontmatterList(frontmatter, 'tools');
    const denied = new Set(frontmatterList(frontmatter, 'disallowedTools') || []);
    const whole = (set: Set<string>, prefix: string): boolean => set.has(prefix.slice(0, -2)) || set.has(`${prefix}*`);
    const grant = granted ? new Set(granted) : null;
    const builtins = new Set([...main.builtins].filter((b) => (!grant || grant.has(b)) && !denied.has(b)));
    const servers = new Map<string, ReachServer>();
    for (const [type, sv] of main.servers)
    {
        if (whole(denied, sv.prefix)) continue;
        const tools = new Set([...sv.tools].filter((t) => (!grant || whole(grant, sv.prefix) || grant.has(sv.prefix + t)) && !denied.has(sv.prefix + t)));
        if (tools.size) servers.set(type, { prefix: sv.prefix, tools });
    }
    return { builtins, servers, load: !granted, parent: main };
}

// The table's default order for each job that has one, as doc entries.
const defaultEntries = (adapters: Adapters): ToolsEntry[] => Object.entries(adapters.jobs || {}).filter(([, j]) => Array.isArray(j.default)).map(([job, j]): ToolsEntry => ({
    id: null, heading: job, job, hasOrder: true, purpose: '', held: [], deny: [], why: '', isDefault: true,
    ranks: (j.default as string[]).map((x): Rank => ((adapters.builtins || []).includes(x) ? { kind: 'builtin', name: x }
        : { kind: 'server', type: x, tools: (((adapters.types || {})[x] || {} as Partial<AdapterType>).jobs || {})[job] || [] })),
}));

// Each job's ranks this actor can call, in the doc's order, and each rank it cannot with the reason. For an agent the
// deny list narrows the ranks, and a job left with no rank is left out whole - a seat is told only its own jobs. A job the
// user's doc ranks with nothing this actor reaches takes the stack's order for it (spec N1, N3): a seat would otherwise
// lose the job's line, and the main session its order.
// No enabled plugin's language server, on PATH, maps a file type the project holds (lsp-coverage.mts).
const NO_LSP = 'no language server covers this project';
function resolveOrder({ entries, adapters = readAdapters(), inventory = null, reach, agent = false }: { entries: ToolsEntry[]; adapters?: Adapters; inventory?: Inventory | null; reach: Reach; agent?: boolean }): Job[]
{
    const types = adapters.types || {};
    const machine = reach.parent || reach;
    const denied: Deny[] = agent ? entries.filter((e) => e.job === 'deny').flatMap((e) => e.deny) : [];
    const isDenied = (type: string, tool: string): boolean => denied.some((d) => d.type === type && (!d.tool || d.tool === tool));
    const fallbacks = defaultEntries(adapters);
    const jobs: Job[] = [];
    const seen = new Set<string>();
    // One entry's ranks this actor reaches, and the ones it does not with the reason.
    const ranksOf = (e: ToolsEntry): { ranks: ResolvedRank[]; skipped: Skipped[] } =>
    {
        const ranks: ResolvedRank[] = [];
        const skipped: Skipped[] = [];
        // A default rank the actor cannot reach is the normal state since the stack ships no server (2.10.1), so it is left
        // out silently; one the user's doc chose is named, and so is a default whose server is here but mismatched.
        const quiet = (why: string): boolean | undefined => e.isDefault && (why === 'not on this machine' || why === 'not in your tools' || why === NO_LSP);
        const skip = (label: string, why: string): void => { if (!quiet(why)) skipped.push({ label, why }); };
        for (const r of e.ranks)
        {
            if (r.kind === 'builtin')
            {
                if (r.name === 'LSP' && machine.lspNone) { skip(r.name, NO_LSP); continue; }
                // A deferred built-in is loaded through ToolSearch like a server's tools (final review B2), so its rank names it.
                if (reach.builtins.has(r.name)) ranks.push({ label: r.name, names: (adapters.deferred || []).includes(r.name) ? [r.name] : [], builtin: true });
                else skip(r.name, machine.builtins.has(r.name) ? 'not in your tools' : 'not on this machine');
                continue;
            }
            // A rank lint rejects (an unknown type, no tools) is named by lint, not here.
            if (!r.tools.length || (!types[r.type] && !isOwn(r.type))) continue;
            if (isOwn(r.type) && !ownServer(inventory, r.type)) { skip(r.type, 'no inventory entry here'); continue; }
            const at = machine.servers.get(r.type);
            if (!at) { skip(r.type, 'not on this machine'); continue; }
            const gone = r.tools.filter((t) => !at.tools.has(t));
            if (gone.length) { skip(`${r.type} ${gone.join(', ')}`, `gone from ${at.prefix}`); continue; }
            let names = r.tools;
            if (agent)
            {
                names = names.filter((t) => !isDenied(r.type, t));
                if (!names.length) { skip(r.type, 'denied to agents'); continue; }
            }
            const mine = reach.servers.get(r.type);
            names = mine ? names.filter((t) => mine.tools.has(t)) : [];
            if (!names.length) { skip(r.type, 'not in your tools'); continue; }
            ranks.push({ label: `${r.type} ${names.join(', ')}`, names: names.map((t) => (mine as ReachServer).prefix + t) });
        }
        return { ranks, skipped };
    };
    for (const e of entries)
    {
        if (!e.job || e.job === 'deny' || !e.hasOrder || seen.has(e.job)) continue;
        seen.add(e.job);
        const job: Job = { job: e.job, purpose: e.purpose || ((adapters.jobs || {})[e.job] || {}).purpose || '', ranks: [], skipped: [], isDefault: !!e.isDefault, fellBack: false };
        Object.assign(job, ranksOf(e));
        const fallback = !e.isDefault && !job.ranks.length ? fallbacks.find((d) => d.job === e.job) : null;
        const stand = fallback ? ranksOf(fallback) : null;
        if (stand && stand.ranks.length)
        {
            job.ranks = stand.ranks;
            job.fellBack = true;
            // A seat is told the order it can use, not the user's ranks it cannot.
            if (agent) job.skipped = [];
        }
        if (job.ranks.length || !agent) jobs.push(job);
    }
    return jobs;
}

const PROBLEM_LINES = 3;
// The start line: one line per job that has a rank, then what was skipped, the doc's problems and the suggestion.
export function startLine({ jobs, docRel = null, defaults = false, problems = [], suggest = false, load = true, fillNote = true, skippedDoc = null, skippedReach = [] }: { jobs: Job[]; docRel?: string | null; defaults?: boolean; problems?: string[]; suggest?: boolean; load?: boolean; fillNote?: boolean; skippedDoc?: { rel: string; why: string } | null; skippedReach?: Skipped[] }): string
{
    const stated = jobs.filter((j) => j.ranks.length);
    const skipped = [...jobs.flatMap((j) => j.skipped), ...skippedReach];
    if (!stated.length && !skipped.length && !problems.length) return '';
    const filled = !defaults && stated.some((j) => j.isDefault) ? ' (the stack\'s defaults for the jobs it leaves out)' : '';
    const source = defaults ? (skippedDoc ? `the stack's defaults (${skippedDoc.rel} is ${skippedDoc.why} - not read)` : `the stack's defaults (no ${TOOLS_DOC})`) : `the user's, from ${docRel}${filled}`;
    const render = (withLoad: boolean): string[] =>
    {
        const lines = [`Tool order - ${source}: in each job use the first rank that serves the target before the next.`];
        for (const j of stated)
        {
            const names = j.ranks.flatMap((r) => r.names);
            lines.push(`- ${j.job}${j.purpose ? ` (${j.purpose})` : ''}: ${j.ranks.map((r) => r.label).join(' > ')}.${withLoad && names.length ? ` Load: ToolSearch select:${names.join(',')}` : ''}`);
        }
        if (skipped.length) lines.push(`Skipped here: ${skipped.map((x) => `${x.label} (${x.why})`).join(', ')}.`);
        if (fillNote) for (const j of stated.filter((x) => x.fellBack)) lines.push(`Filled in: ${j.job} - your ranks reach nothing here, so the stack's order stands in; fix them with /capture-preferences tools.`);
        for (const p of problems.slice(0, PROBLEM_LINES)) lines.push(`Doc problem: ${p}`);
        if (problems.length > PROBLEM_LINES) lines.push(`... and ${problems.length - PROBLEM_LINES} more - run tools.js lint`);
        if (!load && stated.some((j) => j.ranks.some((r) => r.names.length && !r.builtin))) lines.push('Call them directly - your tools grant them.');
        if (load && !withLoad) lines.push('Load clauses cut for size: load a rank\'s tools with ToolSearch by name before its first call.');
        if (suggest) lines.push(SUGGEST_LINE);
        return lines;
    };
    // Past the line's cap the Load clauses go first, then the tail - the head keeps the jobs the doc ranks first.
    let lines = render(load);
    if (lines.join('\n').length > TOOLS_LINE_CAP) lines = render(false);
    if (lines.join('\n').length <= TOOLS_LINE_CAP) return lines.join('\n');
    const cut = `... cut at ${TOOLS_LINE_CAP} chars - run tools.js order for the whole order`;
    const kept: string[] = [];
    let size = cut.length;
    for (const l of lines)
    {
        if (size + l.length + 1 > TOOLS_LINE_CAP) break;
        kept.push(l);
        size += l.length + 1;
    }
    return [...kept, cut].join('\n');
}

// The one call the hooks make. `seat` is null for the main session, `{ frontmatter }` for a stack seat, and 'other' for a
// built-in seat or another plugin's, which reaches what the main session does. A valid doc keeps the defaults for the
// jobs it does not rank; a malformed one states only the entries that resolve, never a default that could outrank the
// user's choice. Never throws: a start line is never worth a failed start.
// Each job's order for one actor, with the doc and its problems - what the start line states and the modes lines read.
export function orderFor({ projectRoot, env = process.env, seat = null }: { projectRoot: string; env?: Env; seat?: Seat | 'other' | null }): { jobs: Job[]; doc: ToolsDoc | null; problems: string[]; reach: Reach; agent: boolean; skipped: SkippedDoc | null }
{
    const adapters = readAdapters();
    const inventory = usableInventory(readInventory(projectRoot));
    const main = mainReach({ projectRoot, env, adapters, inventory });
    const reach = seat && typeof seat === 'object' ? seatReach(seat.frontmatter, main) : main;
    const agent = seat !== null && seat !== undefined;
    const found = findToolsDoc(projectRoot, { dirs: prefs.readDirs(projectRoot, { env }) });
    const doc = found && !found.skipped ? found : null;
    let entries = defaultEntries(adapters);
    let problems: string[] = [];
    if (doc)
    {
        const own = parseToolsDoc(doc.text, adapters).entries;
        problems = lintToolsDoc(doc.text, { adapters, inventory, shapeOnly: true }).problems;
        const ranked = new Set(own.map((e) => e.job));
        // An over-cap doc states nothing but its problem: its entries are what overran.
        entries = doc.text.length > TOOLS_CAP ? [] : problems.length ? own : [...own, ...entries.filter((e) => !ranked.has(e.job))];
    }
    return { jobs: resolveOrder({ entries, adapters, inventory, reach, agent }), doc, problems, reach, agent, skipped: found && found.skipped ? found : null };
}

export function toolsLine({ projectRoot, env = process.env, seat = null, suggest = false }: { projectRoot: string; env?: Env; seat?: Seat | 'other' | null; suggest?: boolean }): string
{
    try
    {
        const { jobs, doc, problems, reach, agent, skipped } = orderFor({ projectRoot, env, seat });
        return startLine({ jobs, docRel: doc ? doc.rel : null, defaults: !doc, problems: agent ? [] : problems, suggest: suggest && !agent, load: reach.load, fillNote: !agent, skippedDoc: skipped, skippedReach: agent ? [] : reach.skipped || [] });
    }
    catch { return ''; }
}

// One job's ranks for one actor, by label: whether the user's doc ranks it, and whether the stack's order stood in.
export function jobOrder({ projectRoot, env = process.env, job, seat = null }: { projectRoot: string; env?: Env; job: string; seat?: Seat | 'other' | null }): { ranks: string[]; own: boolean; fellBack: boolean; docRel: string | null }
{
    const { jobs, doc } = orderFor({ projectRoot, env, seat });
    const found = jobs.find((j) => j.job === job);
    return { ranks: found ? found.ranks.map((r) => r.label) : [], own: !!found && !found.isDefault, fellBack: !!found && found.fellBack, docRel: doc ? doc.rel : null };
}

// The memory mode (ALFRED_CODE_MEMORY), one of the stack's variables: the loader's winner (settings.local.json, the
// project's .variables, settings.json, the account file, the process env, a linked member - spec D4). Anything but
// exactly `custom` or `docs` is the default, so a typo never leaves a project without Claude's own memory.
// `layers` as the loader takes it: 'team' is the value under a developer's own settings.local.json. The choice is
// { name, value } - `name` the layer it came from ('settings.local.json', 'own', 'env' or a member) - or null.
function memoryChoice(projectRoot: string, env: Env = process.env, layers = 'all'): { name: string; value: string } | null
{
    const got: Variables = loader ? loader.variablesOf(projectRoot, { env, layers }) : { values: { ...env }, from: {} };
    const value = got.values.ALFRED_CODE_MEMORY;
    return value === undefined || value === '' ? null : { name: got.from.ALFRED_CODE_MEMORY || 'env', value };
}
export function memoryMode({ projectRoot, env = process.env }: { projectRoot: string; env?: Env }): string
{
    const choice = memoryChoice(projectRoot, env);
    return choice && (choice.value === 'custom' || choice.value === 'docs') ? choice.value : 'default';
}

// The `autoMemoryEnabled` in effect here: the narrowest file that sets the key (settings.local.json, settings.json, then the
// account's), Claude Code's precedence - a broader value a narrower one outranks decides nothing. `file` is shown
// project-relative, `~/`-relative, or in full; `project` says it is one of the project's own two files.
function memorySetting({ projectRoot, env = process.env, home = os.homedir() }: { projectRoot: string; env?: Env; home?: string }): MemorySetting | null
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
    for (const abs of [path.join(projectRoot, '.claude', 'settings.local.json'), path.join(projectRoot, '.claude', 'settings.json'), account])
    {
        const data = readJsonFile<{ autoMemoryEnabled?: unknown }>(abs);
        if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'autoMemoryEnabled')) continue;
        const under = (dir: string): string | false => abs.startsWith(dir + path.sep) && path.relative(dir, abs).split(path.sep).join('/');
        return { file: under(projectRoot) || (under(home) ? `~/${under(home)}` : abs), abs, value: data.autoMemoryEnabled, project: abs !== account };
    }
    return null;
}
// The file whose `autoMemoryEnabled: false` is in effect here, as a list of none or one.
export function memoryOffIn(opts: { projectRoot: string; env?: Env; home?: string }): string[]
{
    const s = memorySetting(opts);
    return s && s.value === false ? [s.file] : [];
}
// The team's custom switch-off kept for a developer whose settings.local.json answers default: the team's files (the
// project's .variables, settings.json beneath it) still say custom, so every update keeps its false (settings.mts, fix-pass
// review I1) and only this developer's file can turn Claude's own memory back on.
function teamSwitchOff(projectRoot: string, setting: MemorySetting | null, env: Env = process.env): boolean
{
    if (!setting || setting.value !== false || setting.abs !== path.join(projectRoot, '.claude', 'settings.json')) return false;
    const choice = memoryChoice(projectRoot, env, 'files');
    const team = memoryChoice(projectRoot, env, 'team');
    return choice !== null && choice.name === 'settings.local.json' && choice.value !== 'custom' && team !== null && team.value === 'custom';
}

// Whose switch-off that false is when the stack wrote it, else null. Custom memory's: the stamp's ledger records it in that
// file at its value - after a hand-edit back to default it is the stack's until the next update removes it, never 'yours'
// (final review M6). The old memory server's: an install from before its retirement never ledgered it, and the first update
// past it lifts the false from the run's own file (alfred-code.js liftMemorySwitchOff, fix-pass review m5).
const MEMORY_SERVER_RETIRED_IN = '2.10.1';
function stackSwitchOff(projectRoot: string, setting: MemorySetting | null): string | null
{
    if (!setting || !setting.project || setting.value !== false) return null;
    const text = readText(path.join(projectRoot, '.claude', 'alfred-code.stamp')) || '';
    const field = (key: string): string => ((text.match(new RegExp(`^${key}: *(.*)$`, 'm')) || [])[1] || '').trim();
    const hash = crypto.createHash('sha256').update('false').digest('hex');
    const name = path.basename(setting.abs);
    if (field('managed-settings').split(',').map((s) => s.trim()).includes(`${name}:autoMemoryEnabled=${hash}`)) return "custom memory's switch-off";
    const version = field('version').split('.').map(Number);
    const floor = MEMORY_SERVER_RETIRED_IN.split('.').map(Number);
    const at = version.findIndex((n, i) => n !== floor[i]);
    const older = version.length === 3 && version.every(Number.isInteger) && at !== -1 && (version[at] as number) < (floor[at] as number);
    return older && name === (field('scope') === 'local' ? 'settings.local.json' : 'settings.json') ? "the old memory server's switch-off" : null;
}

// ---------------------------------------------------------------- docs memory (memory P3)
// The place, the setting and the refusal come from layout.mts (docsMemoryDir, memoryDirSetting, docsMemoryRefusal,
// docsMemoryShare), the installer's rule, so the lines here never disagree with what an update writes.

// A folder as the memory lines show it: project-relative, `~/`-relative, or in full.
function placeShown(projectRoot: string, abs: string, home: string = os.homedir()): string
{
    const real = (p: string): string => (loader && loader.realpathOrSelf ? loader.realpathOrSelf(p) : path.resolve(p));
    const at = real(abs);
    const under = (dir: string): string | null =>
    {
        const rel = path.relative(real(dir), at);
        return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
    };
    const inProject = under(projectRoot);
    if (inProject !== null) return inProject;
    const inHome = under(home);
    return inHome !== null ? `~/${inHome}` : at.split(path.sep).join('/');
}
const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');
// Whether a value is the one the stamp's row vouches for: through the loader's place-under-the-project match, else (a
// loader too old to know it) the row as an absolute value.
const rowMatches = (value: unknown, hash: string | null): boolean => (typeof engine().memoryRowMatches === 'function' ? (engine().memoryRowMatches as (value: unknown, hash: string | null) => boolean)(value, hash)
    : hash !== null && sha256(JSON.stringify(value)) === hash);
// The stamp's hash of the stack's own autoMemoryDirectory (the installer's ledger row, memory-dir.mts), or null.
function stackMemoryRow(projectRoot: string): string | null
{
    const text = readText(path.join(projectRoot, '.claude', 'alfred-code.stamp')) || '';
    const field = (text.match(/^managed-settings: *(.*)$/m) || [])[1] || '';
    const row = field.split(',').map((s) => s.trim()).find((s) => s.startsWith('settings.local.json:autoMemoryDirectory='));
    return row ? row.slice(row.indexOf('=') + 1) : null;
}
// git's own answer whether a file is tracked; a failed or missing git says no.
function gitTracked(file: string): boolean
{
    try
    {
        return spawnSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', path.basename(file)],
            { cwd: path.dirname(file), stdio: 'ignore', timeout: 5000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).status === 0;
    }
    catch { return false; }
}
// Docs mode's state here: { dir, shown, versioning, refusal, setting, share }, or null when the loader beside this file is
// too old to know docs mode. `tracked` is git's check; the session start passes () => false, spawning nothing (D6).
function docsMemoryState({ projectRoot, env = process.env, tracked = gitTracked, home = os.homedir() }: { projectRoot: string; env?: Env; tracked?: (file: string) => boolean; home?: string }): DocsState | null
{
    if (!loader || typeof loader.docsMemoryDir !== 'function') return null;
    const dir = loader.docsMemoryDir(projectRoot, { env });
    const hash = stackMemoryRow(projectRoot);
    const ours = (value: unknown): boolean => hash !== null && rowMatches(value, hash);
    const versioning = loader.variablesOf(projectRoot, { env }).values.ALFRED_CODE_DOCS_VERSIONING === 'local' ? 'local' : 'git';
    return {
        dir, shown: placeShown(projectRoot, dir, home), versioning,
        refusal: loader.docsMemoryRefusal(projectRoot, { wanted: dir, tracked, ours, home }),
        setting: loader.memoryDirSetting(projectRoot, { env, home }),
        share: loader.docsMemoryShare(projectRoot, { env, home }),
    };
}
const keptBy = (state: DocsState): string => (state.versioning === 'local' ? 'kept out of git' : 'committed with the docs');
// Where docs mode stands: 'share', 'refused', 'unset', 'stale' or 'in place'.
function docsStanding(state: DocsState): string
{
    if (state.share) return 'share';
    if (state.refusal) return 'refused';
    if (!state.setting) return 'unset';
    return engine().dirKey(state.setting) === engine().dirKey(state.dir) ? 'in place' : 'stale';
}
function docsLines(projectRoot: string, state: DocsState): string[]
{
    switch (docsStanding(state))
    {
        case 'share': return [`memory: docs - shares ${(state.share as Share).member}'s docs memory, in ${placeShown(projectRoot, (state.share as Share).dir)}/`];
        case 'refused': return [`memory: docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`];
        case 'unset': return ['memory: docs, but no autoMemoryDirectory is set here - /alfred-code:update writes it'];
        case 'stale': return [`memory: docs, but autoMemoryDirectory points at ${placeShown(projectRoot, state.setting as string)}, not ${state.shown}/ - /alfred-code:update re-points it`];
        default: return [`memory: docs - Claude Code's own memory, in ${state.shown}/ (${keptBy(state)})`];
    }
}
// The lines init and configure ask from, after the memory lines: whether docs mode can be written here, and - for a
// `target` native place other than the current one - how many memory files the copy offer would carry (R5).
export function memoryPlanLines({ projectRoot, env = process.env, target = null }: { projectRoot: string; env?: Env; target?: string | null }): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state) return [];
    if (state.share) return [`memory-docs: shares ${state.share.member}'s docs memory - nothing to write here`];
    if (state.refusal) return [`memory-docs: cannot be written - ${state.refusal.text}`];
    const lines = [`memory-docs: can be written - ${state.shown}/, ${keptBy(state)}`];
    if (target !== 'docs' && target !== 'default') return lines;
    const from = engine().memoryDirsOf(projectRoot, { env });
    const to = target === 'docs' ? [state.dir] : engine().defaultMemoryDirs(projectRoot, { env });
    const index = (dir: string): boolean => fs.existsSync(path.join(dir, 'MEMORY.md'));
    const [fromDir, toDir] = [from[0] as string, to[0] as string];
    if (from.length === 1 && to.length === 1 && engine().dirKey(fromDir) !== engine().dirKey(toDir) && index(fromDir) && !index(toDir))
        lines.push(`memory-copy: ${engine().memoryFiles(fromDir).length} memory files at ${placeShown(projectRoot, fromDir)}/, none at ${placeShown(projectRoot, toDir)}/`);
    return lines;
}
// The main session's start line when docs mode is not in effect here (R6, and a value the folder's move left stale), else
// ''. Files only, never a spawn (D6): a settings.local.json git tracks reads like any other, and validate names it. A
// same-repo child sharing its member's docs memory is in effect (OD5). `<docs-path>` is shown from the main checkout.
export function memoryStartLine({ projectRoot, env = process.env, platform = process.platform, home = os.homedir(), managed = undefined }: { projectRoot: string; env?: Env; platform?: string; home?: string; managed?: unknown }): string
{
    try
    {
        if (!loader || typeof loader.docsMemoryDir !== 'function' || memoryMode({ projectRoot, env }) !== 'docs') return '';
        const docsMemoryDir = loader.docsMemoryDir;
        if (loader.docsMemoryShare(projectRoot, { env, home, platform, ...(managed ? { managed } : {}) })) return '';
        const dir = docsMemoryDir(projectRoot, { env });
        const setting = loader.memoryDirSetting(projectRoot, { env, home, platform, ...(managed ? { managed } : {}) });
        if (setting && loader.dirKey(setting) === loader.dirKey(dir)) return '';
        const docs = `${placeShown(loader.mainCounterpart(projectRoot) || projectRoot, dir, home)}/`;
        const top = loader.gitTopOf(projectRoot, { home });
        if (!setting && top && loader.worktreeMain(top))
            return `Memory: this worktree has no autoMemoryDirectory, so Claude's own memory reads and saves at its default place this session, not ${docs}.`;
        // The update cannot change a value that is the user's own (P3 review finding 4): the line names the cause instead.
        const refusal = loader.docsMemoryRefusal(projectRoot, { wanted: dir, ours: (v: unknown) => rowMatches(v, stackMemoryRow(projectRoot)), home, platform });
        if (refusal) return `Memory: docs mode, but Claude's own memory is not in ${docs} this session: ${refusal.text}.`;
        // Nor one a higher setting puts over the stack's row in place.
        const read = loader.localSettingsFile(projectRoot, { home, platform });
        const local = read ? readJsonFile<{ autoMemoryDirectory?: unknown }>(read) : null;
        const row = local && typeof local === 'object' && typeof local.autoMemoryDirectory === 'string' ? local.autoMemoryDirectory.trim() : '';
        const rowDir = /^~[\\/]/.test(row) ? path.join(home, row.slice(2)) : path.isAbsolute(row) ? path.resolve(row) : null;
        if (setting && rowDir && loader.dirKey(rowDir) === loader.dirKey(dir))
            return `Memory: docs mode, but autoMemoryDirectory points at ${placeShown(projectRoot, setting, home)} from a setting that outranks .claude/settings.local.json, so Claude's own memory is not in ${docs} this session.`;
        const value = setting ? `points at ${placeShown(projectRoot, setting, home)}` : 'is not set';
        return `Memory: docs mode, but autoMemoryDirectory ${value} here, so Claude's own memory is not in ${docs} this session - /alfred-code:update re-points it.`;
    }
    catch { return ''; }
}
// R7 (D7): a docs memory committed with the docs is read for what must not be committed - an absolute local path (the
// project root, the home folder, or a /Users/ /home/ C:\Users\ path) and a secrets-store value of 8 characters or more,
// named by file:line and key, never the value. Ten rows, then a count.
const LOCAL_PATH = /(?:^|[\s(`'"=:])(?:\/(?:Users|home)\/[^\s/`'")]+|[A-Za-z]:\\Users\\[^\s\\`'")]+)/;
const SECRET_MIN = 8;
const LEAK_ROWS = 10;
function memoryLeakRows(projectRoot: string, state: DocsState, env: Env = process.env): string[]
{
    let chain: SecretChain | null = null;
    try { chain = hookEngine<SecretChain>('secret-chain.mts', projectRoot); }
    catch { /* no store reader beside the loader: paths alone */ }
    let values: [string, string][] = [];
    try { values = chain ? Object.entries(chain.chainOf(projectRoot, { env }).values).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length >= SECRET_MIN) : []; }
    catch { values = []; }
    const real = engine().realpathOrSelf || ((p: string) => p);
    const home = os.homedir();
    const roots = [...new Set([projectRoot, real(projectRoot), home].filter((p) => typeof p === 'string' && p.length > 1))];
    const found: string[] = [];
    for (const name of engine().memoryFiles(state.dir))
    {
        (readText(path.join(state.dir, name)) || '').split(/\r?\n/).forEach((line, i) =>
        {
            const at = `${state.shown}/${name}:${i + 1}`;
            if (roots.some((r) => line.includes(r)) || LOCAL_PATH.test(line)) found.push(`!! memory: ${at} holds an absolute local path - it is committed with the docs; make it project-relative`);
            for (const [key, value] of values) if (line.includes(value)) found.push(`!! memory: ${at} holds the value of ${key} from the secrets store - it is committed with the docs; remove it`);
        });
    }
    if (found.length <= LEAK_ROWS) return found;
    return [...found.slice(0, LEAK_ROWS), `!! memory: ${found.length - LEAK_ROWS} more in ${state.shown}/ - fix the ten above, then run /alfred-code:validate again`];
}
function docsValidateRows(projectRoot: string, env: Env): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state || state.share) return [];
    const rows: string[] = [];
    const standing = docsStanding(state);
    if (standing === 'refused') rows.push(`!! memory: ALFRED_CODE_MEMORY is docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`);
    else if (standing === 'unset') rows.push('!! memory: ALFRED_CODE_MEMORY is docs, but no autoMemoryDirectory is set here - run /alfred-code:update to write it');
    else if (standing === 'stale') rows.push(`!! memory: ALFRED_CODE_MEMORY is docs, but autoMemoryDirectory points at ${placeShown(projectRoot, state.setting as string)}, not ${state.shown}/ - run /alfred-code:update to re-point it`);
    if (state.versioning === 'git') rows.push(...memoryLeakRows(projectRoot, state, env));
    return rows;
}
// R160 (burn-down 2026-11-04): a docs memory left committed after a switch away from docs is still read for leaks.
function leftDocsLeakRows(projectRoot: string, env: Env): string[]
{
    const state = docsMemoryState({ projectRoot, env });
    if (!state || state.share || state.versioning !== 'git' || !engine().memoryFiles(state.dir).length) return [];
    return memoryLeakRows(projectRoot, state, env);
}
// The stack's docs row still in settings.local.json after a switch away from docs (the update removes it).
function staleDocsRow(projectRoot: string, mode: string): string[]
{
    const hash = stackMemoryRow(projectRoot);
    const local = readJsonFile<{ autoMemoryDirectory?: unknown }>(path.join(projectRoot, '.claude', 'settings.local.json'));
    if (!hash || !local || typeof local !== 'object' || !Object.hasOwn(local, 'autoMemoryDirectory') || !rowMatches(local.autoMemoryDirectory, hash)) return [];
    return [`!! memory: ALFRED_CODE_MEMORY is ${mode}, but the stack's autoMemoryDirectory is still in .claude/settings.local.json - run /alfred-code:update to remove it`];
}

// What memory this project uses and where Claude's own memory stands, the lines modeLines leads with. `preview: 'custom'`
// says what custom would use while the mode on disk is still default - init and configure ask before the installer
// writes it (final review C1).
function memoryLines({ projectRoot, env = process.env, preview = null }: { projectRoot: string; env?: Env; preview?: string | null }): string[]
{
    const setting = memorySetting({ projectRoot, env });
    const off = setting && setting.value === false ? [setting.file] : [];
    const mode = memoryMode({ projectRoot, env });
    if (preview === 'custom' && mode !== 'custom')
    {
        const ranks = jobOrder({ projectRoot, env, job: 'memory' }).ranks;
        return [ranks.length ? `memory: custom (preview) - ${ranks.join(' > ')}; Claude's own memory goes off`
            : 'memory: custom (preview) - no memory tool is reachable here, so nothing would be stored; rank one with /capture-preferences tools'];
    }
    const docs = mode === 'docs' || preview === 'docs' ? docsMemoryState({ projectRoot, env }) : null;
    if (preview === 'docs' && mode !== 'docs' && docs)
        return [docs.refusal ? `memory: docs (preview) - cannot be written here: ${docs.refusal.text}` : `memory: docs (preview) - Claude Code's own memory, in ${docs.shown}/ (${keptBy(docs)})`];
    if (preview === 'default' && mode === 'docs') return ["memory: default (preview) - Claude Code's own memory, at its default place"];
    if (mode !== 'custom')
    {
        const first = mode === 'docs' && docs ? docsLines(projectRoot, docs) : ["memory: default - Claude Code's own memory, at its default place"];
        if (teamSwitchOff(projectRoot, setting, env))
            return [...first, `memory: autoMemoryEnabled is false in ${(setting as MemorySetting).file} - the team's custom memory switch-off, which every update keeps; set autoMemoryEnabled: true in .claude/settings.local.json to turn it on for you`];
        const whose = stackSwitchOff(projectRoot, setting);
        return [...first, ...off.map((f) => (whose
            ? `memory: autoMemoryEnabled is false in ${f} - ${whose}, which the next /alfred-code:update removes`
            : `memory: autoMemoryEnabled is false in ${f} - yours; native memory stays off until you remove it`))];
    }
    const ranks = jobOrder({ projectRoot, env, job: 'memory' }).ranks;
    const own = off.length ? "Claude's own memory is off" : "Claude's own memory is still on (autoMemoryEnabled is not false here)";
    if (ranks.length) return [`memory: custom - ${ranks.join(' > ')}; ${own}`];
    return [off.length ? 'memory: custom - no memory tool is reachable here, so nothing is stored; rank one with /capture-preferences tools'
        : `memory: custom - no memory tool is reachable here; ${own}; rank one with /capture-preferences tools`];
}

// The seat 'agents' stands for in the mode lines: a stack seat holds built-ins only since 2.10.1 (seatReach).
const AGENT_PROBE = '---\ntools: LSP, Read, Grep, Glob, Bash\n---\n';
// The memory mode, what navigation each actor gets and whether a language server answers here, one line each - the lines
// init, configure and status paste verbatim. `memory` previews that mode and names its copy offer (the plan lines).
export function modeLines({ projectRoot, env = process.env, memory = null }: { projectRoot: string; env?: Env; memory?: string | null }): string[]
{
    const ranks = (o: { ranks: string[] }): string => o.ranks.join(' > ') || 'none';
    const main = jobOrder({ projectRoot, env, job: 'navigation' });
    const agents = jobOrder({ projectRoot, env, job: 'navigation', seat: { frontmatter: AGENT_PROBE } });
    let nav: string;
    // A doc with problems states only its own entries, so a job it does not rank gets no order at all.
    if (!main.own && main.docRel && orderFor({ projectRoot, env }).problems.length) nav = `navigation: none stated - ${main.docRel} has problems the start line names; fix them with /capture-preferences tools`;
    else if (!main.own) nav = `navigation: the stack's order - ${ranks(main)}`;
    else if (main.fellBack) nav = `navigation: yours, from ${main.docRel}, reaches nothing here - the stack's order stands in: ${ranks(main)}`;
    else nav = `navigation: yours, from ${main.docRel} - main session: ${ranks(main)}; agents: ${ranks(agents)}${agents.fellBack ? " (the stack's order)" : ''}`;
    return [...memoryLines({ projectRoot, env, preview: memory }), ...memoryPlanLines({ projectRoot, env, target: memory }), nav, lsp.coverageLine(lsp.readCoverage(projectRoot)), ...secretsLines({ projectRoot, env })];
}

// A browser server the user registered (the stack ships none since 2.10.1) fills a login from the project's store only
// when Playwright was started with `--secrets <dotenv file>`; without it a key name is typed as the literal text (a
// reported login, 2026-11-13). Each such registration is named with the args to add, while the store exists - Playwright
// reads the file at start and fails to start when it is gone, so the arg is the user's to add, never written here. The
// store is checked for presence only; no value is read.
export function secretsLines({ projectRoot, env = process.env, adapters = readAdapters() }: { projectRoot: string; env?: Env; adapters?: Adapters }): string[]
{
    const custom = env.ALFRED_CODE_DATA_PATH && path.isAbsolute(env.ALFRED_CODE_DATA_PATH) ? env.ALFRED_CODE_DATA_PATH : null;
    const store = path.join(custom || path.resolve(projectRoot, '.alfred'), '.secrets');
    try { if (!fs.statSync(store).isFile()) return []; } catch { return []; }
    const accountFile = accountFileOf(env);
    const regs = registrations({ projectRoot, accountFile });
    const lines: string[] = [];
    for (const scope of ['project', 'local', 'user'])
        for (const [name, def] of Object.entries((regs[scope] as Registrations).servers))
        {
            if (!def || typeof def !== 'object' || classify(def, { adapters }).type !== 'playwright') continue;
            const args = Array.isArray(def.args) ? def.args.map(String) : [];
            if (args.some((a) => a === '--secrets' || a.startsWith('--secrets='))) continue;
            const where = scope === 'project' ? '.mcp.json' : accountFile;
            lines.push(`browser: ${name} (${scope}, ${where}) was started without --secrets, so a login types a key name from the store literally - add "--secrets", "${store}" to its args and reconnect it with /mcp`);
        }
    return lines;
}

// The start line suggests the capture once per project while no doc is in place. The hook asks `wantsSuggest`, builds the
// line, and calls `markSuggested` only when the line it sends carries SUGGEST_LINE - an empty or cut line spends nothing
// (R043b). A marker that cannot be written costs a repeat, never the line.
export const SUGGEST_LINE = 'The user can rank their own with /capture-preferences tools.';
const suggestMarker = (projectRoot: string): string => path.resolve(projectRoot, prefs.dataRoot(projectRoot), 'state', 'tool-preferences', 'suggested');
export function wantsSuggest(projectRoot: string): boolean
{
    if (findToolsDoc(projectRoot, { dirs: prefs.readDirs(projectRoot) })) return false;
    return !fs.existsSync(suggestMarker(projectRoot));
}
export function markSuggested(projectRoot: string): void
{
    const marker = suggestMarker(projectRoot);
    try { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, `${new Date().toISOString()}\n`); } catch { /* said again next start */ }
}
// The older single call, kept for a hook copy that still makes it: asks and marks in one step.
export function suggestOnce(projectRoot: string): boolean
{
    if (!wantsSuggest(projectRoot)) return false;
    markSuggested(projectRoot);
    return true;
}

// Another plugin's seat `<plugin>:<seat>`: its definition under the plugin's install folder, from the install record that
// reaches this project (the narrowest scope first), or null - the hook then gives it the main session's reach (R040).
export function pluginAgentFile(projectRoot: string, plugin: string, seat: string, env: Env = process.env): string | null
{
    if (!/^[\w.-]+$/.test(String(plugin)) || !/^[\w.-]+$/.test(String(seat)) || seat === '.' || seat === '..') return null;
    const registry = readJsonFile<{ plugins?: Record<string, unknown> | null }>(path.join(pluginsRoot(env), 'installed_plugins.json'));
    const here = realOf(projectRoot);
    const records: { installPath: string; projectPath?: unknown; scope?: unknown }[] = [];
    for (const [key, list] of Object.entries((registry && typeof registry.plugins === 'object' && registry.plugins) || {}))
    {
        if (key.split('@')[0] !== plugin || !Array.isArray(list)) continue;
        for (const r of list as { installPath?: unknown; projectPath?: unknown; scope?: unknown }[])
            if (r && typeof r.installPath === 'string' && r.installPath && (!r.projectPath || realOf(String(r.projectPath)) === here)) records.push(r as { installPath: string; projectPath?: unknown; scope?: unknown });
    }
    records.sort((a, b) => scopeRank(a) - scopeRank(b));
    for (const r of records)
    {
        const file = path.join(r.installPath, 'agents', `${seat}.md`);
        try { if (fs.statSync(file).isFile()) return file; } catch { /* the next record */ }
    }
    return null;
}

// The `!! tools:` rows validate prints: a ranked type this machine cannot serve, and a registration changed since the
// inventory recorded it. The account file is read here - validate is asked for, not run at every start.
export function validateRows(projectRoot: string, env: Env = process.env): string[]
{
    const rows: string[] = [];
    const raw = readInventory(projectRoot);
    if (raw === 'garbage') rows.push('!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools');
    const inventory = usableInventory(raw);
    const adapters = readAdapters();
    const doc = readToolsDoc(projectRoot);
    if (doc)
    {
        const main = mainReach({ projectRoot, env, adapters, inventory });
        const named = new Set();
        for (const e of parseToolsDoc(doc.text, adapters).entries)
        {
            if (!e.id || e.job === 'deny') continue;
            for (const r of e.ranks)
            {
                if (r.kind === 'builtin' && r.name === 'LSP' && main.lspNone && !named.has(`${e.id} LSP`))
                {
                    named.add(`${e.id} LSP`);
                    rows.push(`!! tools: ${e.id} ranks LSP, but no language server covers this project's files - install the language's *-lsp plugin and its server, then /alfred-code:update checks again, or change the rank through /capture-preferences tools`);
                }
                if (r.kind !== 'server' || named.has(`${e.id} ${r.type}`)) continue;
                named.add(`${e.id} ${r.type}`);
                if (isOwn(r.type) && !ownServer(inventory, r.type)) rows.push(`!! tools: ${e.id} ranks ${r.type}, which has no inventory entry on this machine - run /capture-preferences tools`);
                else if ((adapters.types[r.type] || isOwn(r.type)) && !main.servers.has(r.type)) rows.push(`!! tools: ${e.id} ranks ${r.type}, which this machine does not reach - add the server or change the rank through /capture-preferences tools`);
            }
        }
    }
    if (inventory)
    {
        const regs = registrations({ projectRoot, accountFile: accountFileOf(env) });
        for (const sv of Object.values(inventory.servers || {}))
        {
            if (!sv || !sv.registration) continue;
            const reg = regs[sv.scope];
            if (!reg || reg.state === 'unreadable') continue;
            if (registrationHash(reg.servers[sv.name]) !== sv.registration) rows.push(`!! tools: ${sv.prefix} changed since the inventory was taken - run /alfred-code:update or /capture-preferences tools`);
        }
    }
    const setting = memorySetting({ projectRoot, env });
    const mode = memoryMode({ projectRoot, env });
    rows.push(...(mode === 'docs' ? docsValidateRows(projectRoot, env) : [...staleDocsRow(projectRoot, mode), ...leftDocsLeakRows(projectRoot, env)]));
    if (mode === 'custom')
    {
        if (!jobOrder({ projectRoot, env, job: 'memory' }).ranks.length) rows.push('!! memory: ALFRED_CODE_MEMORY is custom, but the tool order ranks no memory tool this machine reaches - rank one with /capture-preferences tools, or switch to native in /alfred-code:configure');
        // Final review M5: the user's own true in one of the project's files is kept by every update, so it stands until
        // they take it out (one in the account file is outranked by the switch-off the next update writes here). One in
        // settings.json under a choice in settings.local.json is outranked the same way (fix-pass review m3).
        const below = setting !== null && path.basename(setting.abs) === 'settings.json' && (memoryChoice(projectRoot, env) || {}).name === 'settings.local.json';
        if (setting && setting.project && setting.value === true) rows.push(below
            ? `!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in ${setting.file} - Claude's own memory stays on beside your memory tool until /alfred-code:update writes the switch-off into .claude/settings.local.json`
            : `!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in ${setting.file} - Claude's own memory stays on beside your memory tool; remove the key from ${setting.file} and /alfred-code:update switches it off`);
    }
    else if (setting && setting.value === false)
    {
        const whose = stackSwitchOff(projectRoot, setting);
        if (teamSwitchOff(projectRoot, setting, env)) rows.push(`!! memory: native memory is chosen in .claude/settings.local.json, but the team's ${setting.file} is on custom memory and its switch-off keeps Claude's own memory off for you - set autoMemoryEnabled: true in .claude/settings.local.json, or remove ALFRED_CODE_MEMORY there to follow the team`);
        else rows.push(whose ? `!! memory: native memory is chosen, but ${whose} is still in ${setting.file} - run /alfred-code:update to remove it`
            : `!! memory: native memory is chosen, but autoMemoryEnabled is false in ${setting.file} - Claude's own memory stays off until you remove it`);
    }
    return rows;
}

// The language-server check run and written. A data root the file cannot be written to is one line, never a stack trace in
// init's step 4 (final review M4): the last result stands.
function checkLsp(projectRoot: string): { result: lsp.Coverage | null; changed: boolean }
{
    let result: lsp.Coverage | null = null;
    try
    {
        result = lsp.computeCoverage({ projectRoot, enabled: enabledPlugins(projectRoot) });
        return { result, changed: lsp.writeCoverage(projectRoot, result) };
    }
    catch (err)
    {
        console.log(`!! lsp: the language-server check ${result ? `could not write ${lsp.FILE}` : 'stopped'} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the last result stands; the next run checks again`);
        return { result: null, changed: false };
    }
}

// ---------------------------------------------------------------- the command line

function lintCommand(projectRoot: string): number
{
    const found = findToolsDoc(projectRoot);
    if (found && found.skipped) { console.log(`tools: ${found.rel} is ${found.why} - not read; the stack's defaults apply`); return 1; }
    const doc = found;
    if (!doc) { console.log(`tools: no ${TOOLS_DOC} - the stack's defaults apply`); return 0; }
    const { problems, notes } = lintToolsDoc(doc.text, { inventory: usableInventory(readInventory(projectRoot)) });
    for (const p of problems) console.log(`${doc.rel}: ${p}`);
    for (const n of notes) console.log(`note: ${n}`);
    console.log(problems.length ? `tools: ${problems.length} problem(s)` : 'tools: ok');
    return problems.length ? 1 : 0;
}

async function inventoryCommand(projectRoot: string, sessionFile: string | undefined, labelArgs: string[]): Promise<number>
{
    const labels: Record<string, string> = {};
    for (const a of labelArgs)
    {
        const m = /^(mcp__[^=]+__)=(own:[a-z0-9][\w-]*)$/.exec(a);
        if (!m) { console.error(`tools: --label takes <prefix>=own:<label>, not '${a}'`); return 2; }
        labels[m[1] as string] = m[2] as string;
    }
    const sessionTools = sessionFile ? String(readText(sessionFile) || '').split(/[\s,]+/).filter(Boolean) : [];
    const { inventory, lines } = await takeInventory({ projectRoot, sessionTools, labels, previous: usableInventory(readInventory(projectRoot)) });
    for (const l of lines) console.log(l);
    writeInventory(projectRoot, inventory);
    console.log(`tools: inventory written - ${shown(projectRoot, inventoryPath(projectRoot))}`);
    return 0;
}

async function refreshCommand(projectRoot: string): Promise<number>
{
    const { lines } = await refreshInventory({ projectRoot });
    for (const l of lines) console.log(l);
    return 0;
}

function main(argv: string[]): number | Promise<number>
{
    const [cmd, ...rest] = argv;
    const value = (name: string): string | undefined => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
    const values = (name: string): string[] => rest.flatMap((a, i) => (a === name && rest[i + 1] !== undefined ? [rest[i + 1] as string] : []));
    const projectRoot = path.resolve(value('--project') || process.cwd());
    if (cmd === 'lint') return lintCommand(projectRoot);
    if (cmd === 'inventory') return inventoryCommand(projectRoot, value('--session-tools'), values('--label'));
    if (cmd === 'order')
    {
        const seatFile = value('--seat');
        const seat = seatFile ? { frontmatter: readText(path.resolve(seatFile)) || '' } : null;
        const text = toolsLine({ projectRoot, seat });
        if (text) console.log(text);
        return 0;
    }
    if (cmd === 'refresh') return refreshCommand(projectRoot);
    if (cmd === 'modes')
    {
        // --lsp: the check re-run first; status leaves it out, being read-only.
        if (rest.includes('--lsp')) checkLsp(projectRoot);
        for (const line of modeLines({ projectRoot, memory: value('--memory') || null })) console.log(line);
        return 0;
    }
    if (cmd === 'lsp')
    {
        // --changed-only: the installer's call, quiet on a re-run that found what the last one did.
        const { result, changed } = checkLsp(projectRoot);
        if (result && (changed || !rest.includes('--changed-only'))) console.log(lsp.coverageLine(result));
        return 0;
    }
    if (cmd === 'validate')
    {
        for (const row of validateRows(projectRoot)) console.log(row);
        return 0;
    }
    if (cmd === 'next')
    {
        const doc = readToolsDoc(projectRoot);
        console.log(`Next: ${nextToolsId(doc ? doc.text : '')}`);
        return 0;
    }
    console.error('usage: tools.js lint | next | inventory [--session-tools <file>] [--label <prefix>=own:<label>] | order [--seat <file>] | validate | refresh | lsp [--changed-only] | modes [--lsp] [--memory default|docs|custom]  [--project <dir>]');
    return 2;
}

if (IS_MAIN)
{
    // A refresh the update stops at its cap, or a capture the user interrupts, takes the servers it is listing with it -
    // each leads a process group of its own - then dies of the signal as it would have.
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { client.stopAll(); process.kill(process.pid, signal); });
    // A rejection here is a bug, not an outcome: Node's own report of it, with its stack, is the message and the exit 1.
    void Promise.resolve(main(process.argv.slice(2))).then((code) => { process.exitCode = code; });
}
