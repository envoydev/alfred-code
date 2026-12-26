// tools-doc-rules.mts - the tools doc's text read as data and held to its shape: its entries, ranks and deny lists, its lint and its next id. Nothing here touches the file system.
import type { Adapters, Deny, Inventory, InventoryEntry, Rank, RankResult, ToolsEntry } from './tools-types.mts';
import { TOOL, TOOLS_CAP, TOOLS_DOC, TOOLS_FIELD, TYPE } from './tools-constants.mts';
import { parseSections, retiredIds } from './preferences-parse.mts';

export const isOwn = (type: unknown): boolean => String(type).startsWith('own:');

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
export function entriesOf(text: string | null, adapters: Adapters): { entries: ToolsEntry[]; problems: string[] }
{
    const builtins = adapters.builtins || [];
    const problems: string[] = [];
    const entries = parseSections(text, TOOLS_FIELD).map((s) =>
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

// One entry's Order: ranks against the table and this machine.
function rankLines(id: string, ranks: Rank[], { adapters, inventory, shapeOnly, denied }: { adapters: Adapters; inventory: Inventory | null; shapeOnly: boolean; denied: Deny[] }): { problems: string[]; notes: string[] }
{
    const problems: string[] = [];
    const notes: string[] = [];
    for (const r of ranks)
    {
        if (r.kind !== 'server') continue;
        const known = (adapters.types || {})[r.type];
        if (!known && !isOwn(r.type)) { problems.push(`${id}: ${r.type} is neither a known type nor own:<label>`); continue; }
        if (!r.tools.length) { problems.push(`${id}: ${r.type} names no tool - a server rank is the type and the tools of it that serve the job`); continue; }
        const server = known ? null : ownServer(inventory, r.type);
        // a tool's presence is this machine's or this pin's fact, never the doc's shape
        if (!shapeOnly && known)
        {
            for (const tool of r.tools) if (!known.tools.includes(tool)) problems.push(`${id}: ${r.type} ${tool} is not a tool of ${r.type}${known.version ? ` at ${known.version}` : ''}`);
        }
        else if (!shapeOnly && !server) notes.push(`${id}: ${r.type} has no inventory entry here - run /capture-preferences tools on this machine`);
        else if (!shapeOnly && server)
        {
            for (const tool of r.tools) if (!(server.tools && server.tools[tool])) problems.push(`${id}: ${r.type} ${tool} is not a tool of ${r.type} here`);
        }
        for (const tool of r.tools)
            if (denied.some((x) => x.type === r.type && (!x.tool || x.tool === tool))) notes.push(`${id}: ${r.type} ${tool} is also denied - agents skip that rank`);
    }
    return { problems, notes };
}

// Problems fail lint; notes are true of this machine only (a teammate's own: type) or are a choice worth naming.
// `shapeOnly` leaves out what is true of this machine or this release - a ranked tool its server or pin lacks: the start
// line skips that rank and names it, and only a doc whose shape is broken loses the defaults.
export function lintEntries(text: string | null, { adapters, inventory = null, shapeOnly = false }: { adapters: Adapters; inventory?: Inventory | null; shapeOnly?: boolean }): { problems: string[]; notes: string[] }
{
    const problems: string[] = [];
    const notes: string[] = [];
    const body = String(text || '');
    if (body.length > TOOLS_CAP) problems.push(`${TOOLS_DOC} is ${body.length} chars - the cap is ${TOOLS_CAP}`);
    const parsed = entriesOf(body, adapters);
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
        const ranked = rankLines(e.id, e.ranks, { adapters, inventory, shapeOnly, denied });
        for (const problem of ranked.problems) problems.push(problem);
        for (const note of ranked.notes) notes.push(note);
    }
    return { problems, notes };
}

// The id a new entry takes: past every id in use and every retired one.
export function nextToolsId(text: string | null): string
{
    const used = [...parseSections(text, TOOLS_FIELD).map((s) => s.id), ...retiredIds(text)]
        .filter((id): id is string => id !== null && id !== '' && id.startsWith('T')).map((id) => Number(id.slice(1))).filter(Number.isInteger);
    return `T${used.length ? Math.max(...used) + 1 : 1}`;
}
