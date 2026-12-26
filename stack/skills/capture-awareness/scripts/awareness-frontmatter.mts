// awareness-frontmatter.mts - a skill's frontmatter parsed by Node, and the first clause of its description.
import type { Frontmatter } from './awareness-types.mts';
import { collapse } from './awareness-doc-text.mts';

// ---------------------------------------------------------------- frontmatter, parsed by NODE

// A PyYAML import is not available everywhere and a run that died on ModuleNotFoundError still
// reported 'frontmatter parses' - so the parse is here, over the flat `key: value` block these
// rules and skills actually carry, and it says WHY it failed.
export function parseFrontmatter(text: string | null): Frontmatter
{
    if (text === null) return { ok: false, error: 'file unreadable' };
    const lines = text.split(/\r?\n/);
    if (lines[0] !== '---') return { ok: false, error: 'no opening `---` on line 1' };
    const end = lines.indexOf('---', 1);
    if (end === -1) return { ok: false, error: 'no closing `---`' };
    const keys: Record<string, string> = {};
    let last: string | null = null;
    for (let i = 1; i < end; i++)
    {
        const line = lines[i] as string;
        if (line.trim() === '') continue;
        const m = /^([A-Za-z0-9_.-]+):[ \t]*(.*)$/.exec(line);
        if (m)
        {
            if (Object.prototype.hasOwnProperty.call(keys, m[1] as string)) return { ok: false, error: `duplicate key \`${m[1]}\`` };
            last = m[1] as string;
            keys[last] = m[2] as string;
        }
        else if (last && /^[ \t]+\S/.test(line)) keys[last] += ` ${line.trim()}`;
        else return { ok: false, error: `line ${i + 1} is not \`key: value\`: ${collapse(line).slice(0, 60)}` };
    }
    if (Object.keys(keys).length === 0) return { ok: false, error: 'the frontmatter block is empty' };
    return { ok: true, keys, bodyFrom: end + 1 };
}

// The row is a ROUTER, not the skill's documentation: house first sentences run 460-588 chars, so
// the cap is the first CLAUSE at 120.
export function firstClause(desc: string | undefined): string
{
    if (!desc) return '';
    const d = collapse(desc).replace(/^["']/, '').replace(/["']$/, '');
    return (d.split(/\.\s|\s-\s/)[0] as string).slice(0, 120).trim();
}
