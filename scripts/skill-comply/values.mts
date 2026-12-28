// Small readers of a value whose shape a transcript or an expectation file decides. Pure.

/** Every string inside a value, in order. */
export function strings(v: unknown, out: string[] = []): string[]
{
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, out);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
    return out;
}

/**
 * Gives a tool's bare name. The plugin route spells a server's tools `mcp__plugin_<n>_<n>__<tool>` (one plugin, one server,
 * same name); the registration route spells them bare. Both are the same tool to a grader.
 */
export const canonical = (name: unknown): string => String(name).replace(/^mcp__plugin_(.+?)_\1__/, 'mcp__$1__');
/** A text with every run of white space as one space. */
export const norm = (s: unknown): string => String(s).replace(/\s+/g, ' ').trim();
/** A value, a list of them or none, as a list. */
export const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** A value as JSON, '' where it has none. */
export function jsonText(v: unknown): string
{
    try { return JSON.stringify(v) ?? ''; }
    catch { return ''; }
}
