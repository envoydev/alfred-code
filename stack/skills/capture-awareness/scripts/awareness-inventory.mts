// awareness-inventory.mts - the inventory mode: one pass over every layer, and the report lines.
import path from 'node:path';
import type { Facts, McpRow, PluginRow, Precheck, Say, SkillRow } from './awareness-types.mts';
import { AGENTS_REF, MCP_LIST_TIMEOUT_MS, SKILL_DIR } from './awareness-constants.mts';
import { agentsDocPath, docLabel, readText, today } from './awareness-io.mts';
import { bareSeat, deniedSeats, pluginCoveredLayers, scanAgents, scanRules, scanSkills, seatFamilies } from './awareness-layers.mts';
import { claude, probePlugins } from './awareness-probes.mts';
import { decidingRow, parseMcpList } from './awareness-listings.mts';
import { dataRoot, pluginServers, routingMap } from './awareness-routing.mts';
import { routingKey, routingRowsFor } from './awareness-routing-rows.mts';
import { docsRoot, installStamp, precheck } from './awareness-project.mts';
import { policyBlock } from './awareness-doc-text.mts';

type Sub = (line: string) => void;
type Probed = ReturnType<typeof probePlugins>;

// ---------------------------------------------------------------- one section of the printed inventory each

function printDoc(say: Say, sub: Sub, projectRoot: string, docFile: string, docRel: string, docText: string | null): Precheck
{
    const skillPolicy = policyBlock(readText(path.join(SKILL_DIR, AGENTS_REF)));
    const liveRev = policyBlock(docText).rev;
    say('DOC', docText === null
        ? `${docRel} - absent, this is the FIRST capture`
        : `${docRel} - ${Buffer.byteLength(docText)} bytes, policy-rev ${liveRev || 'none'} (skill: ${skillPolicy.rev || 'none'}${liveRev && skillPolicy.rev ? (liveRev === skillPolicy.rev ? ', current' : ', STALE - the stamped policy moved') : ''})`);
    const pre = precheck(projectRoot, docFile);
    if (pre.first) say('PRECHECK', 'FIRST - no doc yet, capture everything');
    else if (pre.hits.length === 0) say('PRECHECK', `empty - 0 files newer than the doc (Captured: ${pre.captured}${pre.stampSame ? `; a stamp rewrite at the same revision ${pre.stampSame} is not drift` : ''}). Say so in one line and STOP, unless the user asked for a refresh or the machine-global plugin state is what changed.`);
    else
    {
        say('PRECHECK', `drift - ${pre.hits.length} file(s) newer than the doc (Captured: ${pre.captured})`);
        for (const h of pre.hits.slice(0, 3)) sub(h.path);
        if (pre.hits.length > 3) sub(`... and ${pre.hits.length - 3} more`);
    }
    return pre;
}

// The project's own skills and seats, joined with what the enabled plugins carry.
function joinLayers(say: Say, projectRoot: string, pluginRows: PluginRow[], cliRead: boolean): { skills: SkillRow[]; seats: string[]; noSource: boolean }
{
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
        say('SOURCE', `no local .claude/skills or .claude/agents${cliRead ? ' and no enabled plugin carries them' : ' and the CLI is absent, so a plugin source cannot be read'} - say so and STOP rather than generate an empty doc over a good one`);
        return { skills, seats, noSource: true };
    }
    return { skills, seats, noSource: false };
}

function printSkills(say: Say, sub: Sub, skills: SkillRow[]): string[]
{
    const orchestration = skills.filter((s) => s.slashOnly || s.byDesign);
    say('SKILLS', `${skills.length} total, ${orchestration.length} orchestration (${orchestration.filter((s) => s.byDesign).length} model-invocable-by-design)`);
    const rows = orchestration.map((s) => `/${s.name} - ${s.clause}${s.byDesign ? ' (model-invocable-by-design)' : ''}`);
    for (const row of rows) sub(row);
    for (const s of skills.filter((s) => s.unreadable)) sub(`UNREADABLE ${s.name}: ${s.unreadable} - report it as unreadable, never fill it from memory`);
    return rows;
}

// The seats the project did not switch off.
function printSeats(say: Say, sub: Sub, projectRoot: string, all: string[]): string[]
{
    const denied = deniedSeats(projectRoot);
    // A linked seat is dispatched bare, and Claude Code matches the name dispatched: an `Agent(alfred-code:<seat>)` row an
    // earlier release wrote is inert, so only the bare row switches a seat off here.
    const offSeats = all.filter((s) => denied.has(s));
    const seats = all.filter((s) => !denied.has(s));
    say('SEATS', `${seats.length} total${offSeats.length ? ` (${offSeats.length} denied in permissions.deny, left out)` : ''}`);
    sub(seats.join(', ') || 'none');
    const fams = seatFamilies(seats);
    sub(`seat families (${fams.length}): ${fams.join(', ') || 'none'}`);
    return seats;
}

function printRules(say: Say, sub: Sub, projectRoot: string): number
{
    const rules = ['.claude/rules', '.alfred/stack/rules'].flatMap((d) => scanRules(path.join(projectRoot, d)));   // native, then the store
    const scoped = rules.filter((r) => r.pathScoped);
    say('RULES', `${rules.length} total, ${rules.length - scoped.length} pathless, ${scoped.length} path-scoped`);
    sub(`pathless: ${rules.filter((r) => !r.pathScoped).map((r) => r.name).join(', ') || 'none'}`);
    for (const r of scoped) sub(`path-scoped: ${r.name} [${r.globs.join(', ')}]`);
    sub('coverage: cross-check the seat families above against these path-scoped rows - a family whose stack no rule names is a flag row');
    return rules.length;
}

// The servers .mcp.json registers, and what to say of a file that cannot be read.
function registeredServers(projectRoot: string): { names: string[]; note: string }
{
    const raw = readText(path.join(projectRoot, '.mcp.json'));
    if (raw === null) return { names: [], note: 'no .mcp.json' };
    try { return { names: Object.keys(JSON.parse(raw).mcpServers || {}).sort(), note: '' }; }
    catch (err) { return { names: [], note: `.mcp.json UNREADABLE (${(err as Error).message}) - report it as unreadable` }; }
}

// A live-only server gets no routing row by design, and the line says so with whether the project's own
// instructions name it - a bare 'no routing rows for them' read as a defect and cost the user two asks
// (audit 2026-10-20 C44, 5e550098), while the report's Flags rule forbids the model to add the cause itself.
function printLiveOnly(sub: Sub, projectRoot: string, rows: McpRow[]): void
{
    const instructions = ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']
        .map((f) => readText(path.join(projectRoot, f)) || '').join('\n').toLowerCase();
    const instructionsName = (name: string) =>
    {
        const bare = name.replace(/^claude\.ai\s+/i, '').toLowerCase();
        return instructions.includes(name.toLowerCase()) || (bare.length >= 3 && instructions.includes(bare));
    };
    for (const r of rows) sub(`${r.name.padEnd(20)} -           live: ${r.state}  (reaches the session from the account or the harness, not .mcp.json; no routing row by design - ${instructionsName(r.name) ? 'the project\'s AGENTS.md names it' : 'name it in the project\'s AGENTS.md to route it'})`);
}

function printServers(say: Say, sub: Sub, projectRoot: string, pluginProbe: Probed['probe'], pluginRows: PluginRow[], map: ReturnType<typeof routingMap>, docs: unknown): { rows: string[]; count: string }
{
    const { names: registered, note: mcpNote } = registeredServers(projectRoot);
    const live = claude(['mcp', 'list'], MCP_LIST_TIMEOUT_MS, projectRoot);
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
    printLiveOnly(sub, projectRoot, liveRows.filter((r) => !registered.includes(r.name) && !pluginLive.has(r.name)));
    const slots = { dataRoot: dataRoot(projectRoot), docsRoot: docs };
    sub(`MCP ROUTING rows - paste verbatim, one per registered or plugin-provided server (data root ${slots.dataRoot}):`);
    const servers = [...registered.map((name) => ({ name })), ...provided.map((s) => ({ name: s.server, plugin: s.plugin }))];
    const rows = routingRowsFor(servers, map, slots);
    for (const row of rows) sub(row);
    // MCP is every server that reaches the session through a registration or an enabled plugin (one routing target
    // each), the other two figures beside it (audit 2026-10-10, session 5e550046: three printed figures, one
    // hand-summed `MCP 6`).
    return { rows, count: `MCP ${registered.length + provided.length} (${registered.length} in .mcp.json + ${provided.length} from plugins; ${live.ok ? `${liveRows.length} live` : 'live list unavailable'})` };
}

function printPlugins(say: Say, sub: Sub, plugins: Probed): string | null
{
    if (!plugins.probe.ok)
    {
        say('PLUGINS', `${plugins.probe.reason} - OMIT the Plugins section from the doc rather than guess`);
        return null;
    }
    say('PLUGINS', `${plugins.checked.rows.length} after dedupe (state only - \`claude plugin list\` is machine-global, so it never says WHY)`);
    sub(plugins.line);
    for (const p of plugins.parsed) if (p.scope !== undefined) sub(`decided by ${decidingRow(p)}`);
    for (const f of plugins.checked.flags) say('FLAG', `${f} - a Flags: row of the report`);
    return plugins.line;
}

// ---------------------------------------------------------------- the inventory and its report

// The inventory every mode prints, and the facts --write composes the rule from - one pass, so the rule carries
// exactly the rows the block printed.
export function inventory(projectRoot: string): { out: string[]; say: Say; facts: Facts }
{
    const out: string[] = [];
    const say: Say = (label: string, value: string) => out.push(`${(`${label}:`).padEnd(11)}${value}`);
    const sub = (line: string) => out.push(`  ${line}`);

    const docs = docsRoot(projectRoot);
    const rulePath = agentsDocPath(projectRoot, docs.value);
    const docRel = docLabel(projectRoot, rulePath);
    const ruleText = readText(rulePath);
    const map = routingMap();
    const captured = `${today()} from ${installStamp(projectRoot) || 'no stamp'}`;

    out.push('=== capture-awareness - agents inventory (one node pass, no per-skill fork) ===');
    say('PROJECT', projectRoot);
    say('DOCS ROOT', `${docs.value}  (from ${docs.from}) - every \`<docs-path>\` in the template is this literal`);
    say('CAPTURED', captured);
    say('TEMPLATE', `${AGENTS_REF} - ${map.size} routing rows read`);
    const pre = printDoc(say, sub, projectRoot, rulePath, docRel, ruleText);

    const plugins = probePlugins(projectRoot);
    // The layers and the servers count a plugin the CLI did not call disabled, as before; only the printed state is
    // checked against the settings (a CLI with no boolean `enabled` must not lose the core's seats).
    const pluginRows = plugins.parsed.map((p) => (p.state === 'unclear' ? { ...p, state: 'enabled' } : p));
    const layers = joinLayers(say, projectRoot, pluginRows, plugins.probe.ok);
    const orchestrationRows = printSkills(say, sub, layers.skills);
    const seats = printSeats(say, sub, projectRoot, layers.seats);
    const rules = printRules(say, sub, projectRoot);
    const servers = printServers(say, sub, projectRoot, plugins.probe, pluginRows, map, docs.value);
    const pluginsLine = printPlugins(say, sub, plugins);
    const inventoryLine = `skills ${layers.skills.length} / seats ${seats.length} / rules ${rules} / ${servers.count} / plugins ${plugins.probe.ok ? plugins.checked.rows.length : 'CLI absent'}`;
    say('INVENTORY', inventoryLine);
    const facts: Facts = {
        captured, docs: docs.value, rulePath, docRel, ruleText, pre, noSource: layers.noSource,
        orchestrationRows, seatsLine: seats.join(', ') || 'none', routingRows: servers.rows, pluginsLine, inventoryLine,
    };
    return { out, say, facts };
}

export function report(projectRoot: string): number
{
    const { out, say } = inventory(projectRoot);
    say('COMPARE', 'no verdict yet - `--write` composes the doc from these lines, compares it, writes only on differs and verifies what it wrote');
    console.log(out.join('\n'));
    return 0;
}
