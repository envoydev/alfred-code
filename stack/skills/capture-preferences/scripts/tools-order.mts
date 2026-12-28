// tools-order.mts - the order each actor is told: what the main session reaches, the start line and the one call the hooks make.
import type { AdapterType, Adapters, Env, Inventory, Job, Reach, ReachServer, Registrations, Seat, Skipped, SkippedDoc, ToolsDoc } from './tools-types.mts';
import { ACCOUNT_FILE_SKIPPED, PROBLEM_LINES, SUGGEST_LINE, TOOLS_CAP, TOOLS_DOC, TOOLS_LINE_CAP } from './tools-constants.mts';
import { readCoverage } from './lsp-coverage.mts';
import { readDirs } from './preferences-docs.mts';
import { readAdapters } from './tools-base.mts';
import { classify, prefixOf } from './tools-classify.mts';
import { findToolsDoc, lintToolsDoc, parseToolsDoc } from './tools-prefs-doc.mts';
import { defaultEntries, resolveOrder, seatReach } from './tools-ranks.mts';
import { accountFileOf, accountServers, disabledMcpjsonServers, enabledPlugins, readInventory, registrationsAt, usableInventory } from './tools-registrations.mts';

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
    const coverage = readCoverage(projectRoot);
    return { builtins: new Set(adapters.builtins || []), servers, load: true, lspNone: !!coverage && coverage.settled !== false && !coverage.covered.length, ...(account.overCap ? { skipped: [ACCOUNT_FILE_SKIPPED] } : {}) };
}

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

// Each job's order for one actor, with the doc and its problems - what the start line states and the modes lines read.
// `seat` is null for the main session, `{ frontmatter }` for a stack seat, and 'other' for a built-in seat or another
// plugin's, which reaches what the main session does. A valid doc keeps the defaults for the jobs it does not rank; a
// malformed one states only the entries that resolve, never a default that could outrank the user's choice.
export function orderFor({ projectRoot, env = process.env, seat = null }: { projectRoot: string; env?: Env; seat?: Seat | 'other' | null }): { jobs: Job[]; doc: ToolsDoc | null; problems: string[]; reach: Reach; agent: boolean; skipped: SkippedDoc | null }
{
    const adapters = readAdapters();
    const inventory = usableInventory(readInventory(projectRoot));
    const main = mainReach({ projectRoot, env, adapters, inventory });
    const reach = seat && typeof seat === 'object' ? seatReach(seat.frontmatter, main) : main;
    const agent = seat !== null && seat !== undefined;
    const found = findToolsDoc(projectRoot, { dirs: readDirs(projectRoot, { env }) });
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

// The one call the hooks make. Never throws: a start line is never worth a failed start.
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
