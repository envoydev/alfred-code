// tools-prefs-doc.mts - the tools doc (TOOLS-PREFERENCES.md) read as data: where it sits, its entries and its lint.
import fs from 'node:fs';
import path from 'node:path';
import * as prefs from './preferences-command.mts';
import type { Adapters, FoundDoc, Inventory, InventoryEntry, Rank, RankResult, ToolsDoc, ToolsEntry } from './tools-types.mts';
import { TOOL, TOOLS_CAP, TOOLS_DOC, TOOLS_FIELD, TYPE } from './tools-constants.mts';
import { isOwn, readAdapters, readText, shown } from './tools-base.mts';

// ---------------------------------------------------------------- the doc

// The doc where the other preferences docs are looked for: this checkout, then a linked worktree's main checkout. A doc
// that is a link is never read and never passed over for another copy - the start line pastes its purposes, and a cloned
// repo could point one anywhere (the rule preferences.js keeps, audit 2026-10-21 PF-1).
// `dirs` is a reader's list (prefs.readDirs: the own dirs, then the ancestors'); the default is the project's own alone,
// which every capture verb keeps.
// The first doc in place, read; one that is a link or not a regular file (a FIFO would block the read) is returned as
// `{ skipped, why }` unread, so the start line and lint can name it (R042).
export function findToolsDoc(projectRoot: string, { dirs }: { dirs?: { dir: string; skip?: Set<string> }[] } = {}): FoundDoc | null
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
export const ownServer = (inventory: Inventory | null, type: string): InventoryEntry | null => Object.values((inventory && inventory.servers) || {}).find((s) => s && s.type === type) || null;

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
