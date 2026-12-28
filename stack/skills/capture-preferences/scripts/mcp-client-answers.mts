// mcp-client-answers.mts - an MCP server's answers and a stored registration read as data: a tool's facts, the message in an HTTP body and the variables in a value. Nothing here touches the network.
import type { Env, RawTool, RpcMessage, ToolInfo, ToolSchema } from './mcp-client-types.mts';

const hint = (annotations: Record<string, unknown> | null | undefined, key: string): boolean | null => (annotations && typeof annotations[key] === 'boolean' ? annotations[key] : null);
function targetOf(schema: ToolSchema | null | undefined): string | null
{
    const props = (schema && schema.properties) || {};
    const required: unknown = schema && schema.required;
    for (const name of (Array.isArray(required) ? required : []) as string[])
        if (props[name] && props[name].type === 'string') return name;
    return null;
}
export const toolsOf = (result: { tools?: unknown } | null | undefined): ToolInfo[] | null => (result && Array.isArray(result.tools)
    ? result.tools.filter((t: RawTool | null): t is RawTool => Boolean(t && typeof t.name === 'string')).map((t) => ({
        name: t.name, readOnly: hint(t.annotations, 'readOnlyHint'), destructive: hint(t.annotations, 'destructiveHint'), target: targetOf(t.inputSchema),
    }))
    : null);

// The answer to request `id` in a streamable HTTP body: the JSON itself, or the one event of an event stream that carries it.
// The server may send notifications and requests of its own on the stream before the answer.
export function answerOf(body: string, id: number): RpcMessage | null
{
    const events = body.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n')).filter(Boolean);
    if (!events.length) return JSON.parse(body) as RpcMessage | null;
    for (const data of events)
    {
        let msg: RpcMessage | null;
        try { msg = JSON.parse(data) as RpcMessage | null; } catch { continue; }
        if (msg && typeof msg === 'object' && msg.id === id) return msg;
    }
    return null;
}

// `${VAR}` and `${VAR:-default}` from the environment, `${CLAUDE_PLUGIN_ROOT}` from the plugin's install path - the
// expansions Claude Code applies to a server's command, args, env, url and headers (code.claude.com/docs/en/mcp): a variable
// set to nothing counts as set, and one that is not set and has no default stays as it is written.
export function expand(value: unknown, env: Env = process.env, pluginRoot: string | null = null): string
{
    return String(value).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (written: string, name: string, fallback: string | undefined) =>
        (name === 'CLAUDE_PLUGIN_ROOT' && pluginRoot ? pluginRoot : env[name] ?? fallback ?? written));
}
export const expandMap = (map: unknown, env?: Env, pluginRoot?: string | null): Record<string, string> => Object.fromEntries(Object.entries(map && typeof map === 'object' ? map : {}).map(([k, v]) => [k, expand(v, env, pluginRoot)]));
