// tools-ranks.mts - each job's ranks for one actor: what a seat's frontmatter grants of the main reach, the table's default order and the doc's order resolved. Nothing here touches the file system.
import type { AdapterType, Adapters, Deny, Job, Rank, Reach, ReachServer, ResolvedRank, Skipped, ToolsEntry } from './tools-types.mts';
import type { OrderInput } from './tools-order-types.mts';
import { NO_LSP } from './tools-constants.mts';
import { isOwn, ownServer } from './tools-doc-rules.mts';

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
export const defaultEntries = (adapters: Adapters): ToolsEntry[] => Object.entries(adapters.jobs || {}).filter(([, j]) => Array.isArray(j.default)).map(([job, j]): ToolsEntry => ({
    id: null, heading: job, job, hasOrder: true, purpose: '', held: [], deny: [], why: '', isDefault: true,
    ranks: (j.default as string[]).map((x): Rank => ((adapters.builtins || []).includes(x) ? { kind: 'builtin', name: x }
        : { kind: 'server', type: x, tools: (((adapters.types || {})[x] || {} as Partial<AdapterType>).jobs || {})[job] || [] })),
}));

// One entry's ranks this actor reaches, and the ones it does not with the reason.
function ranksOf(e: ToolsEntry, { adapters, inventory, reach, agent, denied }: OrderInput & { denied: Deny[] }): { ranks: ResolvedRank[]; skipped: Skipped[] }
{
    const types = adapters.types || {};
    const machine = reach.parent || reach;
    const isDenied = (type: string, tool: string): boolean => denied.some((d) => d.type === type && (!d.tool || d.tool === tool));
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
}

// Each job's ranks this actor can call, in the doc's order, and each rank it cannot with the reason. For an agent the
// deny list narrows the ranks, and a job left with no rank is left out whole - a seat is told only its own jobs. A job the
// user's doc ranks with nothing this actor reaches takes the stack's order for it (spec N1, N3): a seat would otherwise
// lose the job's line, and the main session its order.
export function resolveOrder({ entries, ...input }: OrderInput & { entries: ToolsEntry[] }): Job[]
{
    const { adapters, agent } = input;
    const denied: Deny[] = agent ? entries.filter((e) => e.job === 'deny').flatMap((e) => e.deny) : [];
    const fallbacks = defaultEntries(adapters);
    const jobs: Job[] = [];
    const seen = new Set<string>();
    for (const e of entries)
    {
        if (!e.job || e.job === 'deny' || !e.hasOrder || seen.has(e.job)) continue;
        seen.add(e.job);
        const job: Job = { job: e.job, purpose: e.purpose || ((adapters.jobs || {})[e.job] || {}).purpose || '', ...ranksOf(e, { ...input, denied }), isDefault: !!e.isDefault, fellBack: false };
        const fallback = !e.isDefault && !job.ranks.length ? fallbacks.find((d) => d.job === e.job) : null;
        const stand = fallback ? ranksOf(fallback, { ...input, denied }) : null;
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
