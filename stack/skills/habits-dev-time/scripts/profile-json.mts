// profile-json.mts - the text rules of profile.js, pure: the bound of a value, the save call's object, and the shape a settings file is written back in.
import { CONTROL_CHAR, EXPERIENCE_MAX, KEYS } from './profile-constants.mts';
import type { Settings } from './profile-types.mts';

export const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why a text is no experience value, or null: one line, 1 to 200 characters, no control character. */
export function experienceProblem(value: unknown): string | null
{
    if (typeof value !== 'string' || value.trim() === '') return 'it holds no text';
    if (CONTROL_CHAR.test(value)) return 'it holds a line break or a control character';
    const length = [...value].length;
    return length > EXPERIENCE_MAX ? `it has ${length} characters, over ${EXPERIENCE_MAX}` : null;
}

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
export const parseJson = (text: string): unknown => JSON.parse(stripBom(text));

// `<KEY>=<text>` lines, each text as typed up to the end of its line.
function linesOf(text: string): { data: unknown } | { why: string }
{
    const data: Record<string, unknown> = {};
    for (const line of stripBom(text).split(/\r?\n/).filter((each) => each.trim() !== ''))
    {
        const [, key = '', value = ''] = /^([A-Z_]+)=(.*)$/.exec(line) ?? [];
        if (key === '') return { why: 'a line of the input is no <KEY>=<text> - a text is one line' };
        if (Object.hasOwn(data, key)) return { why: `the input names ${key} twice` };
        data[key] = value;
    }
    return { data };
}

function objectOf(text: string): { data: unknown } | { why: string }
{
    try { return { data: parseJson(text) }; } catch { return { why: 'the input is not valid JSON' }; }
}

/**
 * The pairs of a save call's input, or the reason nothing is saved: a JSON object, which the setup walk writes to a file, or lines, which the
 * skill sends. JSON in a heredoc makes the permission check ask at every save (tests/bash-brace-quote.test.mts).
 */
export function pairsOf(text: string): { pairs: [string, string][] } | { why: string }
{
    const read = /^\uFEFF?\s*[{[]/.test(text) ? objectOf(text) : linesOf(text);
    if ('why' in read) return read;
    const { data } = read;
    if (!isPlainObject(data)) return { why: 'the input is not a JSON object' };
    const names = Object.keys(data);
    const other = names.find((name) => !KEYS.some((key) => key === name));
    if (other !== undefined) return { why: `the input names another key - only ${KEYS.join(' and ')} are saved here` };
    if (names.length === 0) return { why: 'the input names no key' };
    const pairs: [string, string][] = [];
    for (const key of KEYS)
    {
        if (!Object.hasOwn(data, key)) continue;
        const why = experienceProblem(data[key]);
        if (why !== null) return { why: `${key}: ${why}` };
        pairs.push([key, String(data[key])]);
    }
    return { pairs };
}

/**
 * `data` as text in the shape `text` was read in: its BOM, line ends, indent and final line end. The same rule as formatOf and
 * stringifyLike of stack/hooks/json-file.mts, which a skill copy has no way to load on every route.
 */
export function renderLike(data: Settings, text: string | null): string
{
    const bom = text !== null && text.startsWith('\uFEFF');
    const body = text === null ? '' : stripBom(text);
    const indented = body.split(/\r?\n/).find((line) => /^[ \t]+\S/.test(line));
    const indent = indented === undefined ? '  ' : (/^[ \t]+/.exec(indented)?.[0] ?? '  ');
    const eol = body.includes('\r\n') ? '\r\n' : '\n';
    const final = body.trim() === '' || /\r?\n$/.test(body) || !body.includes('\n');
    return `${bom ? '\uFEFF' : ''}${JSON.stringify(data, null, indent).split('\n').join(eol)}${final ? eol : ''}`;
}
