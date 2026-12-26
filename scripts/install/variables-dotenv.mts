// THE VARIABLES WRITER'S DOTENV HALF: the pure line edits of the old variables file (no file access), the mirror of
// variables-json.mts. Comments, unknown lines and untouched values keep their bytes.
import * as layout from '../../stack/hooks/layout.mts';
import type { Updates } from './variables-types.mts';

const keyOf = (line: string): string | null => (layout.COMMENT_LINE.test(line) ? null : (layout.DOTENV_LINE.exec(line) || [])[1] || null);
// A value the reader would read back otherwise (edge spaces, a quoted pair) is quoted on the way in.
const quoted = (value: string): string => (layout.unquote(value) === value ? value : value.includes('"') ? `'${value}'` : `"${value}"`);

// The lines after `updates` ({ KEY: value | null }): a key's last line takes the value (its `export` kept), null drops
// every line of the key, a key with no line is appended in `order`.
export function applyDotenv(lines: string[], updates: Updates, order: readonly string[]): string[]
{
    const out = [...lines];
    const fresh: [string, string][] = [];
    for (const [key, value] of Object.entries(updates))
    {
        const at = out.map((line, i) => (keyOf(line) === key ? i : -1)).filter((i) => i >= 0);
        if (value === null) { for (const i of at.reverse()) out.splice(i, 1); continue; }
        const line = `${key}=${quoted(String(value))}`;
        const last = at[at.length - 1];
        if (last !== undefined) out[last] = `${/^\s*(?:export\s+)?/.exec(out[last] ?? '')?.[0] ?? ''}${line}`;
        else fresh.push([key, line]);
    }
    const rank = (key: string) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };
    fresh.sort((a, b) => rank(a[0]) - rank(b[0]));
    return [...out, ...fresh.map(([, line]) => line)];
}
export const renderDotenv = (lines: string[], eol: string): string => (lines.length ? `${lines.join(eol)}${eol}` : '');
