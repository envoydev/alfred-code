// The checks over one seat: its description, its shape, its turn cap, the tools and servers it names, and its pin on the inventory page
// (checks 15b, 15d, 40, 43, 50 and 60b). Pure.
import { AGENT_DESC_LIMIT, TOOL_NAMES } from './constants.mts';
import { MCP_GRANT } from './constants-patterns.mts';
import type { SeatPin } from './types.mts';
import { isObjectOrArray } from '../core/values.mts';

export function lintAgentDescription(label: string, description: unknown): string[]
{
    if (typeof description !== 'string' || description.length <= AGENT_DESC_LIMIT) return [];
    return [`${label} description is ${description.length} chars (> ${AGENT_DESC_LIMIT}) - keep the 'Use when...' sentence and its 'Do NOT use' clause, and move the rest into the agent body`];
}
// 15b's shape (2.1.5 M55): the clause, and ONE `## Scope` section holding what the cap cut - code-style-analyzer
// had no clause, test-coverage-analyzer two Scope headings (the second its dispatch inputs), a resolver none.
export function lintAgentShape(label: string, description: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    if (typeof description === 'string' && !/\b(Do NOT use|Not for)\b/.test(description))
        out.push(`${label} description has no 'Do NOT use' or 'Not for' clause - the listing is where a dispatcher learns when not to pick the seat`);
    const scopes = (String(body || '').match(/^## Scope[ \t]*$/gm) || []).length;
    if (scopes !== 1) out.push(`${label} has ${scopes} '## Scope' sections (want exactly 1) - the 'Use when...' paragraph and what the 300-char description left out live there`);
    return out;
}

// 15d (2.1.6 M59). A seat with a `## Loop` section runs until a gate turns green, and its prose bound ('5
// cycles', '3 attempts') is one the model can talk itself past. `maxTurns` is the runtime's backstop: at the
// cap Claude Code returns the output marked partial (code.claude.com/docs/en/sub-agents). A cap set anywhere
// must be a positive integer - a quoted or zero value is either ignored or no cap at all.
export function lintAgentTurnCap(label: string, meta: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    const has = Boolean(meta) && Object.prototype.hasOwnProperty.call(meta, 'maxTurns');
    const turns: unknown = isObjectOrArray(meta) ? meta['maxTurns'] : undefined;
    if (has && !(typeof turns === 'number' && Number.isInteger(turns) && turns > 0))
        out.push(`${label} maxTurns must be a positive integer (got ${JSON.stringify(turns)})`);
    if (!has && /^## Loop(?:[ \t]+\([^)\n]*\))?[ \t]*$/m.test(String(body || '')))
        out.push(`${label} has a '## Loop' section but no maxTurns - a loop seat carries a runaway cap, twice the most turns measured for its kind`);
    return out;
}

export function lintAgentTools(label: string, text?: string): string[]
{
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return [];

    return (line[1] ?? '').split(',').map(t => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
        .filter(t => !TOOL_NAMES.has(t) && !MCP_GRANT.test(t))
        .map(t => `${label} grants tool '${t}', which is not a Claude Code tool name or an `
            + `mcp__<server>[__<tool>] grant - a dead entry grants nothing and fails silently; fix the `
            + `spelling or drop it (tool names: https://code.claude.com/docs/en/tools-reference)`);
}

// 43. A seat grants no MCP server, and a seat that runs the handoff bus holds Bash. The user's ruling of 2026-10-24:
// the stack depends on no MCP server - a seat navigates with the LSP and grep, checks docs with WebFetch, and hands off
// through `node .claude/hooks/handoff.js`, which needs Bash (the alfred-memory grant this check required before is
// gone). Tool preferences phase 4 is where a seat may hold a server again, behind its own gate. An agent with no
// `tools:` line inherits every tool, so it has nothing to fix.
// The one lift (the user, 2026-12-10, 'Read-only grant'): a seat may name serena's `jobs.navigation` tools
// (meta/tool-adapters.json) as exact names, and a seat that holds `LSP` holds all of them, so a new seat cannot miss one.
// Any other server, any other serena tool and a whole-serena grant still fail; a removal line names no server at all.
/** Check 43 over one seat file: `grants` are the navigation tools of `server`, the one server a seat may name. */
export function seatServerFindings(label: string, text: string, grants: string[], server: string): string[]
{
    const out: string[] = [];
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return out;
    const removed = /^disallowedTools:\s*(.+)$/m.exec(text || '');
    const tools = (line[1] ?? '').split(',').map(s => s.trim());
    const servers = [...tools.filter(s => !grants.includes(s)), ...(removed ? (removed[1] ?? '').split(',').map(s => s.trim()) : [])].filter(s => s.startsWith('mcp__'));
    if (servers.length) out.push(`${label} names MCP server tools (${servers.join(', ')}) - the stack depends on no MCP server, so a seat holds built-in tools and ${server}'s read-only navigation tools only`);
    const missing = grants.filter(g => !tools.includes(g));
    if (tools.includes('LSP') && missing.length)
        out.push(`${label} holds LSP but not ${missing.join(', ')} - a seat that navigates holds all of ${server}'s read-only navigation tools (meta/tool-adapters.json jobs.navigation); add them to its row in meta/seat-tools.json`);
    if (/handoff\.js (put|list)/.test(text) && !tools.includes('Bash'))
        out.push(`${label} runs \`node .claude/hooks/handoff.js\` but its tools: allowlist holds no Bash - the handoff bus runs through it`);
    return out;
}

// 43, the rows' side: a meta/seat-tools.json row names a server only for serena's `jobs.navigation` tools, and a row that
// holds LSP names all of them (the generator turns each into its exact registered-name tool).
export function seatRowServerFindings(rows: Record<string, unknown[]>, navigation: string[], server: string): string[]
{
    const out: string[] = [];
    const grant = (tool: string): string => `${server}:${tool}`;
    for (const [seat, row] of Object.entries(rows))
    {
        const tokens = row.map(String);
        const named = tokens.filter(t => t.includes(':') && !navigation.map(grant).includes(t));
        if (named.length) out.push(`meta/seat-tools.json: ${seat} names server tools (${named.join(', ')}) - a row names ${server}'s read-only navigation tools (${navigation.join(', ')}) and no other server tool`);
        const missing = navigation.filter(t => !tokens.includes(grant(t)));
        if (tokens.includes('LSP') && missing.length)
            out.push(`meta/seat-tools.json: ${seat} holds LSP but not ${missing.map(grant).join(', ')} - a row that navigates holds all of ${server}'s read-only navigation tools`);
    }
    return out;
}

// 50. A preload's spelling is computed from the placement (2.1.0: every house skill is a project copy,
// so every house cite is bare - spike S6 measured a plugin seat's bare preload load the project copy),
// and a manual-only skill is never preloadable. This only checks that the files agree with it.
export function preloadScopeFindings(rows: readonly { file: string; problem?: string | null | undefined; block?: unknown; wanted?: unknown }[]): string[]
{
    return rows.flatMap((row) =>
    {
        if (row.problem) return [`agent preload: ${row.file} - ${row.problem}`];
        return row.block === row.wanted ? [] : [`agent preload: ${row.file} is not scoped to the placement - run \`npm run scope-preloads\``];
    });
}

// 60b (2.1.5 M57). The page states each seat's pin twice - the `mdl` badge (text and tier class) and the row's
// 'Pinned <model>/<effort>' - and nothing compared them with the frontmatter: architecture-analyzer read
// 'sonnet · low' for two weeks after its pin moved to medium. A badge in a shape this cannot read is flagged too,
// so a changed markup cannot pass as an empty check.
export function seatPinFindings(html: string, pins: ReadonlyMap<string, SeatPin>): string[]
{
    const page = 'docs/alfred-code.html';
    const out: string[] = [];
    const badges = [...html.matchAll(/class="agent [^"]*">([a-z0-9-]+)<span class="role">[^<]*<\/span><span class="mdl ([a-z]+)">([^<]*)<\/span>/g)];
    const all = (html.match(/class="mdl /g) || []).length;
    if (badges.length !== all) out.push(`${page}: ${all - badges.length} model badge(s) are not in the seat-badge shape this check reads`);
    for (const [, seat, tier, shown] of badges)
    {
        const pin = pins.get(seat ?? '');
        if (!pin) { out.push(`${page}: a model badge names '${seat}', which is no seat in stack/agents`); continue; }
        if (shown !== `${pin.model} · ${pin.effort}`) out.push(`${page}: the model badge for '${seat}' reads '${shown}' but its frontmatter pins ${pin.model} · ${pin.effort}`);
        if (tier !== pin.model) out.push(`${page}: the model badge for '${seat}' carries class 'mdl ${tier}' but the seat runs ${pin.model}`);
    }
    for (const [, seat, model, effort, turns] of html.matchAll(/\["([a-z0-9-]+)", "subagent",[^\n]*?\bPinned (\w+)\/(\w+)(?:, max (\d+) turns)?/g))
    {
        const pin = pins.get(seat ?? '');
        if (!pin) { out.push(`${page}: an inventory row names '${seat}', which is no seat in stack/agents`); continue; }
        if (model !== pin.model || effort !== pin.effort) out.push(`${page}: the inventory row for '${seat}' says 'Pinned ${model}/${effort}' but its frontmatter pins ${pin.model}/${pin.effort}`);
        // 2.1.6 M59: the cap is frontmatter too, stated after the pin as ', max <n> turns'.
        const cap = pin.maxTurns === undefined ? null : String(pin.maxTurns);
        if (turns === undefined && cap !== null) out.push(`${page}: the inventory row for '${seat}' shows no turn cap but its frontmatter sets maxTurns: ${cap}`);
        else if (turns !== undefined && turns !== cap) out.push(`${page}: the inventory row for '${seat}' says 'max ${turns} turns' but its frontmatter sets ${cap === null ? 'no maxTurns' : `maxTurns: ${cap}`}`);
    }
    return out;
}
