// What a seat's row in meta/seat-tools.json means as the two lines of its file, and back. Pure - the pinned lists come in as values.
import { frontmatterOf } from '../core/frontmatter.mts';
import { BROWSER_ENGINE, BROWSER_ROLE, DISALLOWED_KEY, EVERY_TOOL, EXCEPT_SIGN, OUTER_QUOTE, REGISTERED_SERVER, SERVER_GRANT, TOOLS_KEY } from './constants.mts';
import type { Generated, Lines, Listed, Pins, ServerIntent } from './types.mts';

/** The key a server's tools are pinned under. */
export const roleOf = (server: string): string => (BROWSER_ENGINE.test(server) ? BROWSER_ROLE : server);
const grantOf = (server: string): string => `mcp__plugin_${server}_${server}`;
const toolOf = (server: string, tool: string): string => `${grantOf(server)}__${tool}`;
/** The name a tool of the user's own registered server has. */
export const registeredToolOf = (tool: string): string => `mcp__${REGISTERED_SERVER}__${tool}`;

// One seat's intent, parsed: built-ins in order, and per server either the named tools or `*` with its exceptions.
function parseIntent(seat: string, tokens: readonly unknown[]): { order: Listed[]; errors: string[] }
{
    const order: Listed[] = [];
    const servers = new Map<string, ServerIntent>();
    const intentOf = (server: string): ServerIntent =>
    {
        const known = servers.get(server);
        if (known) return known;
        const intent: ServerIntent = { tools: [], all: false, except: [] };
        servers.set(server, intent);
        order.push({ server, intent });
        return intent;
    };
    for (const raw of tokens)
    {
        const token = String(raw).trim();
        const at = token.indexOf(':');
        if (at < 0) { order.push({ builtin: token }); continue; }
        const intent = intentOf(token.slice(0, at));
        const tool = token.slice(at + 1);
        if (tool === EVERY_TOOL) intent.all = true;
        else if (tool.startsWith(EXCEPT_SIGN)) intent.except.push(tool.slice(1));
        else intent.tools.push(tool);
    }
    const errors = [...servers].flatMap(([server, { tools, all, except }]) => [
        ...(all && tools.length ? [`${seat}: ${server} is granted whole (*) and tool by tool - name one or the other`] : []),
        ...(!all && except.length ? [`${seat}: ${server}:!${except[0]} needs ${server}:* beside it`] : []),
    ]);
    return { order, errors };
}

// The registered server's exact names; it is never granted whole.
function registeredGrants(seat: string, { tools, all, except }: ServerIntent, navigation: () => readonly string[]): Generated
{
    const server = REGISTERED_SERVER;
    if (all || except.length) return { tools: '', disallowed: '', errors: [`${seat}: ${server} is never granted whole - name its navigation tools one by one`] };
    const known = navigation();
    return {
        tools: tools.filter((tool) => known.includes(tool)).map(registeredToolOf).join(', '), disallowed: '',
        errors: tools.filter((tool) => !known.includes(tool)).map((tool) => `${seat}: ${server}:${tool} is not a navigation tool of ${server} (meta/tool-adapters.json jobs.navigation) - a seat holds those only`),
    };
}

// A pinned server granted whole, with every tool the seat must not hold removed.
function pinnedGrants(seat: string, server: string, { tools, all, except }: ServerIntent, pins: Pins): Generated
{
    const pinned = pins[roleOf(server)]?.tools;
    if (!Array.isArray(pinned)) return { tools: '', disallowed: '', errors: [`${seat}: ${server} has no pinned tool list in meta/mcp-tools.json, so its other tools cannot be removed - run node scripts/refresh-mcp-pins.mts --write`] };
    const removed = all ? except : pinned.filter((tool) => !tools.includes(tool));
    return {
        tools: grantOf(server), disallowed: removed.map((tool) => toolOf(server, tool)).join(', '),
        errors: [...tools, ...except].filter((tool) => !pinned.includes(tool)).map((tool) => `${seat}: ${server} has no tool '${tool}' at its pin (meta/mcp-tools.json)`),
    };
}

/**
 * Produces the two frontmatter values of a seat.
 * @param seat - The seat's name, which opens each error.
 * @param tokens - Its row of meta/seat-tools.json.
 * @param pins - The pinned tool lists.
 * @param navigation - Reads the registered server's navigation tools; asked only for a row that names that server.
 * @returns The values, and what kept the row from producing them.
 */
export function generatedLines(seat: string, tokens: readonly unknown[], pins: Pins, navigation: () => readonly string[]): Generated
{
    const { order, errors } = parseIntent(seat, tokens);
    const parts = order.map((item): Generated =>
    {
        if ('builtin' in item) return { tools: item.builtin, disallowed: '', errors: [] };
        return item.server === REGISTERED_SERVER ? registeredGrants(seat, item.intent, navigation) : pinnedGrants(seat, item.server, item.intent, pins);
    });
    const joined = (values: readonly string[]): string => values.filter(Boolean).join(', ');
    return { tools: joined(parts.map((part) => part.tools)), disallowed: joined(parts.map((part) => part.disallowed)), errors: [...errors, ...parts.flatMap((part) => part.errors)] };
}

/**
 * Resolves what a seat file's two lines grant against the pinned lists: the proof that a rewrite kept every seat's tools.
 * @param toolsLine - The `tools:` value. An exact name is itself; a whole-server grant (`mcp__x` or `mcp__x__*`) is every pinned tool of x.
 * @param disallowedLine - The `disallowedTools:` value, taken out after.
 * @param pins - The pinned tool lists.
 * @returns The tools the seat holds.
 */
export function grantedTools(toolsLine: unknown, disallowedLine: unknown, pins: Pins): Set<string>
{
    const split = (line: unknown): string[] => String(line || '').split(',').map((t) => t.trim().replace(OUTER_QUOTE, '')).filter(Boolean);
    const out = new Set<string>();
    for (const t of split(toolsLine))
    {
        const server = SERVER_GRANT.exec(t)?.[2];
        const pinned = server === undefined ? undefined : pins[roleOf(server)]?.tools;
        if (server !== undefined && Array.isArray(pinned)) for (const tool of pinned) out.add(toolOf(server, tool));
        else out.add(t);
    }
    for (const t of split(disallowedLine)) out.delete(t);
    return out;
}

const valueOf = (frontmatter: string, key: string): string => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(frontmatter)?.[1] ?? '';

/** Reads a seat file's two values as they stand, quotes and all: they are compared with the generated ones. */
export function linesOf(text: string): Lines
{
    const frontmatter = frontmatterOf(text);
    return { tools: valueOf(frontmatter, 'tools'), disallowed: valueOf(frontmatter, 'disallowedTools') };
}

/**
 * Replaces a seat file's two lines: `disallowedTools:` sits right after `tools:`, and goes when nothing is removed.
 * @param text - The seat file, whose line ending is kept.
 * @param want - The two values.
 * @returns The new text; a file with no frontmatter or no `tools:` line throws.
 */
export function rewrite(text: string, want: Lines): string
{
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const end = lines.indexOf('---', 1);
    if (lines[0] !== '---' || end < 0) throw new Error('no frontmatter');
    const head = lines.slice(1, end).filter((l) => !DISALLOWED_KEY.test(l));
    const at = head.findIndex((l) => TOOLS_KEY.test(l));
    if (at < 0) throw new Error('no tools: line');
    head.splice(at, 1, `tools: ${want.tools}`, ...(want.disallowed ? [`disallowedTools: ${want.disallowed}`] : []));
    return ['---', ...head, ...lines.slice(end)].join(eol);
}
