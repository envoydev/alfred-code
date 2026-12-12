// tools-order.mts - the order each actor is told: what the main session and a seat reach, the ranks of each job and the start line.
import * as prefs from './preferences-command.mts';
import * as lsp from './lsp-coverage.mts';
import type { AdapterType, Adapters, Deny, Env, Inventory, Job, Rank, Reach, ReachServer, Registrations, ResolvedRank, Seat, Skipped, SkippedDoc, ToolsDoc, ToolsEntry } from './tools-types.mts';
import { ACCOUNT_FILE_SKIPPED, TOOLS_CAP, TOOLS_DOC, TOOLS_LINE_CAP } from './tools-constants.mts';
import { isOwn, readAdapters } from './tools-base.mts';
import { findToolsDoc, lintToolsDoc, ownServer, parseToolsDoc } from './tools-prefs-doc.mts';
import { accountFileOf, accountServers, disabledMcpjsonServers, enabledPlugins, readInventory, registrationsAt, usableInventory } from './tools-registrations.mts';
import { classify, prefixOf } from './tools-inventory.mts';
import { SUGGEST_LINE } from './tools-suggest.mts';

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
