// awareness-routing-rows.mts - the MCP routing map read as data, and the row each server gets from it. Nothing here touches the file system.
import type { RoutingEntry, RoutingMap, ServerRef, Slots } from './awareness-types.mts';
import { PLAYWRIGHT_SERVER } from './awareness-constants.mts';
import { collapse } from './awareness-doc-text.mts';

export const routingKey = (name: string): string => (PLAYWRIGHT_SERVER.test(name) ? 'playwright' : name);

// A row names one server, or several that share it (`- \`a\`, \`b\` - ...`): every name maps to the same entry.
export function routingMapOf(reference: string): RoutingMap
{
    const lines = reference.split(/\r?\n/);
    const start = lines.findIndex((l) => /^The routing map/.test(l));
    const map: RoutingMap = new Map();
    if (start === -1) return map;
    let cur: RoutingEntry | null = null;
    for (let i = start + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^#{1,6} /.test(l)) break;
        if (/^- /.test(l))
        {
            const head = /^- ((?:`[^`]+`)(?:, `[^`]+`)*) - /.exec(l);
            const keys = head ? [...(head[1] as string).matchAll(/`([^`]+)`/g)].map((m) => m[1] as string) : [];
            cur = { keys, head: head ? head[1] as string : null, text: l.trim() };
            for (const key of keys) map.set(key, cur);
        }
        else if (cur && /^[ \t]+\S/.test(l)) cur.text += ` ${l.trim()}`;
        else if (l.trim() === '') cur = null;
    }
    return map;
}

// The literal values a row carries into the rule: the generated rule is a pointer and cannot itself hold
// the slot it exists to resolve (a desktop row told the model to write `<data root>/...`).
function fillSlots(row: string, slots: Slots = {}): string
{
    let out = row;
    if (slots.dataRoot) out = out.replace(/<data root>/g, slots.dataRoot);
    if (slots.docsRoot) out = out.replace(/<docs-path>/g, String(slots.docsRoot).replace(/[\\/]+$/, ''));
    return out;
}

// Every row here is for a server REGISTERED in .mcp.json (every add-back line of the 2.0.0 cut lands
// there), and a registration's tools are `mcp__<name>__<tool>`. The catalog rows name the plugin
// spelling, `mcp__plugin_<name>_<name>__<tool>`, which finds nothing for a registration - so a row is
// re-spelled to the bare form before it is printed (R63).
export const routingRow = (name: string, map: RoutingMap, slots?: Slots): string => rowFor(name, `mcp__${name}__`, map, slots);

// A server an enabled PLUGIN provides - the default route, where nothing sits in .mcp.json (pilot 2:
// the empty routing block meant 'None registered' in the rule and 0 MCP calls in 12 cells). Its tools
// are `mcp__plugin_<plugin>_<server>__<tool>`: the catalog's own spelling for the stack's servers,
// whose plugin and server share a name, and re-spelled for one whose names differ.
export const pluginRoutingRow = (plugin: string, server: string, map: RoutingMap, slots?: Slots): string => rowFor(server, `mcp__plugin_${plugin}_${server}__`, map, slots);

// A server's row with its own name and its tools' `prefix`, or the row that says where to look when the catalog has none.
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function rowFor(server: string, prefix: string, map: RoutingMap, slots?: Slots): string
{
    const key = routingKey(server);
    const hit = map.get(key);
    if (!hit) return `- \`${server}\` - routing: see project docs. first call: \`ToolSearch select:\` plus the \`${prefix}*\` names the session's own listing shows.`;
    let row = collapse(hit.text).replace(/<server>/g, server);
    if (key !== server) row = row.replace(`\`${key}\``, `\`${server}\``);
    return fillSlots(row.replace(new RegExp(`mcp__plugin_${escapeRe(server)}_${escapeRe(server)}__`, 'g'), prefix), slots);
}

// Every row, in the order the servers come (registrations, then plugin servers): a row several servers
// share is printed ONCE, at its first server, naming only the ones present - a server the install lacks is not
// claimed. Its text names no tool, so it needs no re-spelling for either route.
export function routingRowsFor(servers: ServerRef[], map: RoutingMap, slots?: Slots): string[]
{
    const out: string[] = [];
    const done = new Set<RoutingEntry>();
    for (const s of servers)
    {
        const hit = map.get(routingKey(s.name));
        if (hit && hit.keys.length > 1)
        {
            if (done.has(hit)) continue;
            done.add(hit);
            const present = hit.keys.filter((k) => servers.some((o) => routingKey(o.name) === k));
            out.push(fillSlots(collapse(hit.text).replace(hit.head as string, present.map((k) => `\`${k}\``).join(', ')), slots));
        }
        else out.push(s.plugin ? pluginRoutingRow(s.plugin, s.name, map, slots) : routingRow(s.name, map, slots));
    }
    return out;
}
