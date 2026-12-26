// The matchers of an expectation file over one event of a trace. Pure.
import { MATCHER_FLAGS, MATCHER_KEYS } from './constants.mts';
import type { EventInput, Grader, Matcher, Refs } from './types.mts';
import { canonical, list, strings } from './values.mts';

function resolve(spec: unknown, refs: Refs | undefined): Matcher
{
    if (typeof spec === 'string') return { tool: spec };
    const m = (spec || {}) as Matcher;
    if (spec && m.ref !== undefined)
    {
        if (!refs || !refs[m.ref]) throw new Error(`matcher ref '${m.ref}' is not defined in the file's matchers`);
        return resolve(refs[m.ref], refs);
    }
    return m;
}

// The option labels of an AskUserQuestion call, from `questions` as an array or as the JSON string a stream-json run carries.
function askLabels(input: Record<string, unknown>): string[]
{
    let q: unknown = input.questions;
    if (typeof q === 'string')
    {
        try { q = JSON.parse(q); }
        catch { return []; }
    }
    if (!Array.isArray(q)) return [];
    const fieldOf = (value: unknown, key: string): unknown => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined);
    const labelOf = (option: unknown): unknown => (typeof option === 'string' ? option : fieldOf(option, 'label'));
    return q.flatMap((question) => { const options = fieldOf(question, 'options'); return Array.isArray(options) ? options : []; })
        .map(labelOf).filter((text): text is string => typeof text === 'string' && text !== '');
}

/**
 * Tells whether an event of the trace is what a matcher asks for.
 * @param ev - The event.
 * @param raw - A tool name, a matcher object or a `ref` into the file's matchers.
 * @param refs - The file's matchers; a ref they do not hold throws.
 * @returns True where every field the matcher names holds.
 */
export function matches(ev: EventInput, raw: unknown, refs?: Refs): boolean
{
    const m = resolve(raw, refs);
    if (m.succeeded === true && ev.failed) return false;
    if (m.answered === true && ev.timedOut) return false;
    if (Array.isArray(m.any)) return m.any.some((x) => matches(ev, x, refs));
    if (Array.isArray(m.all)) return m.all.every((x) => matches(ev, x, refs));
    if (m.tool !== undefined && canonical(ev.tool) !== canonical(m.tool)) return false;
    if (m.input_match !== undefined && !new RegExp(m.input_match).test(String(ev.inputText))) return false;
    const text = strings(m.field !== undefined ? ev.input[m.field] : ev.input).join('\n');
    for (const p of list(m.text_match)) if (!new RegExp(p, 'm').test(text)) return false;
    for (const p of list(m.text_not_match)) if (new RegExp(p, 'm').test(text)) return false;
    if (m.labels_match !== undefined)
    {
        const labels = askLabels(ev.input).join('\n');
        for (const p of list(m.labels_match as string | string[])) if (!new RegExp(p, 'm').test(labels)) return false;
    }
    return true;
}

/** The name a matcher prints under. */
export function label(raw: unknown, refs: Refs | undefined): string
{
    const m = resolve(raw, refs);
    const own = raw && typeof raw === 'object' ? (raw as Matcher) : undefined;
    if (own && own.ref !== undefined) return own.ref;
    if (Array.isArray(m.any)) return `any(${m.any.map((x) => label(x, refs)).join(' | ')})`;
    if (Array.isArray(m.all)) return `all(${m.all.map((x) => label(x, refs)).join(' & ')})`;
    const pat = m.input_match ?? list(m.text_match)[0];
    return `${m.tool || '*'}${pat !== undefined ? ` /${pat}/` : ''}`;
}

/** Where the first event a matcher takes stands, -1 where none does. */
export const firstIndex = (events: EventInput[], m: unknown, refs: Refs | undefined): number => events.findIndex((e) => matches(e, m, refs));

/** Where the last event a matcher takes stands, -1 where none does. */
export function lastIndex(events: EventInput[], m: unknown, refs: Refs | undefined): number
{
    return events.findLastIndex((e) => matches(e, m, refs));
}

// The inline matcher of a tool_used / x_quotes_user grader: the eval shape (`tool`, `input_match`)
// plus this script's own fields, or a `match` holding any matcher.
export function inlineMatcher(g: Grader): unknown
{
    if (g.match !== undefined) return g.match;
    const m: Matcher = {};
    for (const k of [...MATCHER_KEYS, ...MATCHER_FLAGS]) if (g[k] !== undefined) m[k] = g[k];
    return m;
}
