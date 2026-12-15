// THE RETIRED MCP SERVERS - what an older release registered, and reading it back so an update can take it out.
//
// The stack ships, registers and launches no MCP server since 2.10.1 (the user's ruling of 2026-10-24): every server it
// shipped is in meta/stack-manifest.json `retired.mcps`, its plugin row in meta/retired-plugins.json with the add-back line,
// and how each one shipped in stack/mcp/shipped-mcps.json. What is left here is the retire path's reading:
//
//   - A SERVER THE PROJECT ADDED BY HAND is not the stack's: kept, named with its remove command. Only a registration the
//     ledger recorded at its hash, or with no row the release template's EXACT shape (exactStack), is the stack's to remove.
//   - THE ACCOUNT FILE is the CLI's own and never hand-edited; the stack's local- and user-scope rows go through
//     `claude mcp remove`, and a file the CLI replaced since the last run is read through its backups (accountLoss).
//   - THE PROJECT'S .mcp.json is a tracked file: a run that touches it gives it back its bytes, BOM, line ends, indent and
//     key order (keepMcpOrder).
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parseJson, formatOf, stringifyLike, stripBom } from './json-file.mts';
import { entryHash } from './stamp-command.mts';
import ORIGINAL_MCPS from '../../stack/mcp/original-mcps.json' with { type: 'json' };
import { ENGINES as PW_ENGINES, engineServer } from '../../stack/mcp/data-root.mts';
import { serverWords } from './mcp-account.mts';
import type { McpEntry } from './mcp-account.mts';
export { mcpArgv, expectShape, wantFor, pwArgsFor, accountBackups, accountLoss, hasShippedTemplate, exactStack } from './mcp-account.mts';

export { PW_ENGINES };
// The names the add-back lines register (stack/mcp/original-mcps.json): from 2.10.1 on a registration under one is the
// user's, put back on purpose - the retire step never prunes or names one, whatever its shape.
export const ADD_BACK_NAMES = new Set(Object.keys(ORIGINAL_MCPS.mcpServers));
// Every name the browser server was registered under: the 1.x single `playwright`, the `playwright-<engine>`
// servers 2.0.0 renamed, the `browser-<engine>` ones 2026-10-13 renamed, and one `<engine>-control` per engine.
export const PW_SERVERS = ['playwright', ...PW_ENGINES.map((e) => `playwright-${e}`), ...PW_ENGINES.map((e) => `browser-${e}`), ...PW_ENGINES.map(engineServer)];
// `browser` sits in the manifest's retired.mcps for the readers that lift approvals and denies, but it was the walk's
// selection token for the browser engines - each registered as `<engine>-control` - never a registration name, and it has
// no retirement row to close it: the retire step never walks it, so a user's own server under it is never pruned or named.
export const SELECTION_TOKENS = ['browser'];
type Renamed = Record<string, string>;
type RetiredRow = { name?: string | undefined, retiredIn?: string | undefined, registration?: { url?: string | undefined, package?: string | undefined } | undefined };

type Snapshot = { raw: string, data: unknown };

type AccountFile = { mcpServers?: unknown, projects?: Record<string, { mcpServers?: unknown } | undefined> | undefined, firstStartTime?: unknown };
type Registrations = { state: string, servers: Record<string, unknown>, file: string, entry?: boolean, started?: string };

// THE MCP RENAMES (meta/stack-manifest.json `renamed.mcps`, old -> new; 2.0.0 gave the servers role names,
// 2.2.0 the `alfred-` prefix, 2026-10-13 the `-control` names - each old name maps straight to today's, an
// engine's per engine): an MCP name an older release used reads as the name it goes by now - the plugin and its
// server alike (`browser-chrome` and `playwright-chrome` -> `chrome-control`). Any other name comes back as it is.
export function currentMcp(name: unknown, renamed: Renamed = {}): string
{
    const text = String(name);
    return Object.hasOwn(renamed || {}, text) ? (renamed[text] as string) : text;
}

// Every plugin and server name the renames left behind - what an older install can still hold. The bare 1.x
// `playwright` (renamed to the catalog's `browser` row, which expands per engine) is its own legacy registration
// (PW_SERVERS), never a plugin.
export function renamedFrom(renamed: Renamed = {}): string[]
{
    return Object.entries(renamed || {}).filter(([, to]) => to !== 'browser').map(([from]) => from);
}

// The CORE entry is enabled whenever the hooks or the skills ride a plugin route.
export const corePluginOn = (routes: { hooks?: unknown, skills?: unknown }): boolean => Boolean(routes.hooks || routes.skills);

// The names this run must UNREGISTER: what the release authored as retired and is due here (dueRetired), and every name the
// renames left behind - this release registers none of them, so one still here is an older install's own (a registration
// the user made under an old name is kept by the callers' shape and ledger checks).
export function retiredMcps({ authored = [], legacy = [] }: { authored?: string[], legacy?: string[] }): string[]
{
    return [...new Set([...authored, ...legacy])];
}

// Of the names a release RETIRED, the ones this run still prunes. A name with a retirement row
// (meta/retired-plugins.json) goes only while the last install's stamp predates it - that install is
// what registered it. The first update past it prunes the registration and prints the row's add-back
// line, so from then on a registration under the name is the user's own and stays; with no stamp at
// all the stack never registered it either, and a server added by hand is never touched. A name with
// no row is pruned every run, as before.
export function dueRetired({ names = [], rows = [], lastVersion = '', compare }: { names?: string[], rows?: RetiredRow[], lastVersion?: string, compare: (a: string, b: string) => number }): string[]
{
    return names.filter((name) =>
    {
        const row = rows.find((r) => r && r.name === name);
        if (!row || !row.retiredIn) return true;
        return Boolean(lastVersion) && compare(lastVersion, row.retiredIn) < 0;
    });
}

// Of the names the renames left behind, the ones this run still prunes: each on the first update past its own retirement
// row, else its successor's (dueRetired) - never one the record hands out as an add-back name (ADD_BACK_NAMES), which the
// shipped template of its successor matches exactly (the serena, memory and context7 lines - measured 2026-10-24).
export function dueLegacy({ renamed = {}, rows = [], lastVersion = '', compare }: { renamed?: Renamed, rows?: RetiredRow[], lastVersion?: string, compare: (a: string, b: string) => number }): string[]
{
    const names = renamedFrom(renamed).filter((name) => !ADD_BACK_NAMES.has(name));
    const rowOf = (name: string): RetiredRow => rows.find((r) => r && r.name === name) || rows.find((r) => r && r.name === currentMcp(name, renamed)) || {};
    return dueRetired({ names, rows: names.map((name) => ({ ...rowOf(name), name })), lastVersion, compare });
}

// The project's .mcp.json is a tracked file. `claude mcp add` appends the name it writes, and an update re-registers every
// server (remove, then add), so without this the first update after an install rewrote the file in a new key order with the
// same content (re-verify 3 follow-up). snapshotMcp keeps the file as the run found it; keepMcpOrder, once the run's writes
// are done, puts every object's keys back in that order (a new key last) in the file's own indent, line ends and BOM, puts
// back the top-level keys other than mcpServers that the CLI's `mcp add` / `mcp remove` drop (a team's note, say) in their
// old place - and when the content is what it was, the exact bytes it had (re-verify 4 T4). The file is read as bytes, so no
// read another module reshaped (a CRLF-to-LF replacement of fs.readFileSync) can reach the snapshot.
export function snapshotMcp(mcpFile: string): Snapshot | null
{
    let raw;
    try { raw = fs.readFileSync(mcpFile).toString('utf8'); } catch { return null; }
    try { return { raw, data: parseJson(raw) }; } catch { return null; }
}
const plainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function inOrderOf(now: unknown, was: unknown): unknown
{
    if (Array.isArray(now)) return now.map((v, i) => inOrderOf(v, Array.isArray(was) ? was[i] : undefined));
    if (!plainObject(now)) return now;
    const prior = plainObject(was) ? Object.keys(was).filter((k) => Object.hasOwn(now, k)) : [];
    const keys = [...prior, ...Object.keys(now).filter((k) => !prior.includes(k))];
    return Object.fromEntries(keys.map((k) => [k, inOrderOf(now[k], plainObject(was) ? was[k] : undefined)]));
}
// 'restored' | 'reordered' | 'kept' (already in order) | 'none' (no file before, or none readable now).
export function keepMcpOrder({ mcpFile, before }: { mcpFile: string, before: Snapshot | null }): string
{
    if (!before || !plainObject(before.data)) return 'none';
    const now = snapshotMcp(mcpFile);
    if (!now || !plainObject(now.data)) return 'none';
    const data = { ...now.data };
    for (const key of Object.keys(before.data)) if (key !== 'mcpServers' && !Object.hasOwn(data, key)) data[key] = before.data[key];
    if (isDeepStrictEqual(data, before.data))
    {
        if (now.raw === before.raw) return 'kept';
        fs.writeFileSync(mcpFile, before.raw);
        return 'restored';
    }
    const text = stringifyLike(inOrderOf(data, before.data), formatOf(before.raw));
    if (text === now.raw) return 'kept';
    fs.writeFileSync(mcpFile, text);
    return 'reordered';
}

// A-M2 / A-M3: WHICH server a registration runs - the url it calls, or the package it launches - the
// part of its shape that does not move with a pin, a flag, a path or the Windows `cmd /c` wrapper. A
// registration of the stack's own shape is the stack's to remove; another under the same name is the
// user's. '' when the entry names neither.
const VALUED_FLAGS = ['--python', '--with', '--from', '--package', '-p', '--index-url', '--extra-index-url', '--exclude-newer'];
function packageName(word: unknown): string
{
    let w = String(word || '').replace(/@[A-Z][A-Z0-9_]*@/g, '').replace(/\[[^\]]*\]/, '');
    w = w.split(/==|>=|<=|~=/)[0] as string;
    const at = w.lastIndexOf('@');
    return at > 0 ? w.slice(0, at) : w;
}

export function identityOf(entry: McpEntry | null | undefined): string
{
    if (!entry || typeof entry !== 'object') return '';
    if (entry.url || entry.type === 'http' || entry.type === 'sse') return `http:${String(entry.url || '').replace(/\/+$/, '')}`;
    const words = serverWords(entry);
    const rest = words.slice(1);
    const from = rest.findIndex((w) => w === '--from' || w === '--package' || w === '-p');
    let pkg = from > -1 ? rest[from + 1] : '';
    for (let i = 0; !pkg && i < rest.length; i += 1)
    {
        if (VALUED_FLAGS.includes(rest[i] as string)) { i += 1; continue; }
        if (!(rest[i] as string).startsWith('-')) pkg = rest[i];
    }
    return pkg ? `stdio:${packageName(pkg)}` : '';
}

// Every identity the stack has registered under each name: each retired server's `registration` (meta/retired-plugins.json) -
// what the stack wrote, never the add-back line the user may have run - each playwright engine and the 1.x single
// `playwright` under the browser's, the 1.x local context7 (`--context7 local` put the npx transport under the context7 name
// itself), and an old name (the renames) under its successor's.
export function stackIdentities({ retiredRows = [], renamed = {} }: { retiredRows?: RetiredRow[], renamed?: Renamed }): Record<string, Set<string>>
{
    const out: Record<string, Set<string>> = {};
    const add = (name: string | undefined, id: string) => { if (id) (out[name as string] ||= new Set()).add(id); };
    for (const row of retiredRows)
    {
        const reg = row && row.registration;
        if (reg && reg.url) add(row.name, `http:${String(reg.url).replace(/\/+$/, '')}`);
        else if (reg && reg.package) add(row.name, `stdio:${packageName(reg.package)}`);
    }
    for (const id of out['chrome-control'] || []) for (const n of PW_SERVERS) add(n, id);
    add('context7', 'stdio:@upstash/context7-mcp');
    for (const old of renamedFrom(renamed))
        for (const id of out[currentMcp(old, renamed)] || []) add(old, id);
    return out;
}

// R10 THE LEDGER: the .mcp.json entries this run MANAGES (`managed-mcp`, name -> hash of the entry) -
// registered by it now, recorded by the last run and unchanged since, or, with no ledger to read (a
// stamp from before R10), of a stack name and the stack's own shape (`adopt`). An entry changed since
// the stack wrote it is the user's, like one it never wrote.
export function managedMcp({ servers = {}, prior = null, written = [], adopt = () => false }: { servers?: Record<string, unknown>, prior?: Record<string, string> | null, written?: string[], adopt?: (name: string, entry: unknown) => boolean }): Record<string, string>
{
    const out: Record<string, string> = {};
    for (const [name, entry] of Object.entries(servers || {}))
    {
        const hash = entryHash(entry);
        if (written.includes(name) || (prior ? prior[name] === hash : adopt(name, entry))) out[name] = hash;
    }
    return out;
}

// Uninstall's half: each managed entry whose hash still matches goes, and the file with them when
// nothing else is left in it. A file that cannot be read is left exactly as it is. The installer
// never hand-edits the ACCOUNT config, so this is .mcp.json alone - the ledger's local- and user-scope
// registrations go through the CLI, or are printed (uninstall.js removeScopedMcp).
export function removeManagedMcp({ mcpFile, managed = {}, log = () => {}, note = () => {} }: { mcpFile: string, managed?: Record<string, string>, log?: (line: string) => void, note?: (line: string) => void }): { removed: string[] }
{
    const removed: string[] = [];
    if (!Object.keys(managed).length || !fs.existsSync(mcpFile)) return { removed };
    let raw;
    try { raw = fs.readFileSync(mcpFile, 'utf8'); }
    catch (err) { note(`.mcp.json could not be read (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - left untouched, nothing of the stack's was removed from it; fix it and re-run`); return { removed }; }
    let data: Record<string, unknown>;
    try { data = parseJson(raw); }
    catch { note('.mcp.json is not valid JSON - left untouched, nothing of the stack\'s was removed from it; fix it and re-run'); return { removed }; }
    const servers = data && plainObject(data.mcpServers) ? data.mcpServers : null;
    if (!servers) return { removed };
    for (const [name, hash] of Object.entries(managed))
    {
        if (!Object.hasOwn(servers, name)) continue;
        if (entryHash(servers[name]) !== hash) { log(`  mcp ${name}: kept - changed since the stack registered it, so it is yours`); continue; }
        delete servers[name];
        removed.push(name);
        log(`  mcp removed: ${name} (.mcp.json)`);
    }
    if (!removed.length) return { removed };
    if (!Object.keys(servers).length && Object.keys(data).length === 1) { fs.rmSync(mcpFile, { force: true }); log('  .mcp.json removed - it held nothing but the stack\'s servers'); }
    else fs.writeFileSync(mcpFile, stringifyLike(data, formatOf(raw)));
    return { removed };
}

// The registrations one scope holds: `.mcp.json` at project scope; the account's `.claude.json` - its
// top-level `mcpServers` at user scope, `projects[<root>].mcpServers` at local scope. `absent` (no
// file) holds nothing; `unreadable` is said by the caller and removes nothing.
export function registrationsAt({ scope, mcpFile, accountFile, projectRoot }: { scope: string, mcpFile: string, accountFile?: string | undefined, projectRoot: string }): Registrations
{
    const file = scope === 'project' ? mcpFile : (accountFile as string);
    let data: AccountFile | null | undefined;
    try { const raw = stripBom(fs.readFileSync(file, 'utf8')); data = raw.trim() ? parseJson(raw) : scope === 'project' ? {} : null; }
    catch (err) { return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'absent', servers: {}, file } : { state: 'unreadable', servers: {}, file }; }
    // The account file is the CLI's own and whole only as an object: it replaces a 0-byte one as corrupt and rewrites an
    // array or a scalar in place (measured on 2.1.284) - either way what it held is gone (review 2.1.6 B1).
    if (scope !== 'project' && (!data || typeof data !== 'object' || Array.isArray(data))) return { state: 'unreadable', servers: {}, file };
    let servers: unknown = data && data.mcpServers;
    // The account file also says whether it is the one the CLI wrote for this project (review 2.1.6 re-verify N3): a file
    // the CLI recovered or rewrote holds no entry for it and no firstStartTime, while the user's own removal of every
    // registration leaves both.
    let entry = true;
    if (scope === 'local')
    {
        const projects = (data && data.projects) || {};
        let real = projectRoot;
        try { real = fs.realpathSync(projectRoot); } catch { /* the path as given */ }
        const held = projects[projectRoot] || projects[real];
        entry = Boolean(held);
        servers = held?.mcpServers;
    }
    const read = { state: 'read', servers: plainObject(servers) ? servers : {}, file };
    return scope === 'project' ? read : { ...read, entry, started: typeof data?.firstStartTime === 'string' ? data.firstStartTime : '' };
}
