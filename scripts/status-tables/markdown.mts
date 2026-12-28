// What the areas read from a markdown file's frontmatter and from the install stamp. Pure.
import { unquoted } from '../core/frontmatter.mts';
import { FRONTMATTER } from '../core/frontmatter-constants.mts';
import { lines } from './text.mts';

const blockLines = (text: string | null): string[] => lines(FRONTMATTER.exec(text ?? '')?.[1] ?? '');

// The frontmatter of a markdown file as key to raw value; a quoted value loses its quotes.
export function frontmatter(text: string | null): Record<string, string>
{
    const out: Record<string, string> = {};
    for (const line of blockLines(text))
    {
        const m = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
        if (m) out[m[1] as string] = unquoted(m[2] as string);
    }
    return out;
}

// The `paths:` globs of a rule's frontmatter: an inline list, a comma list or a block list; none means always-on.
export function pathsOf(text: string | null): string[]
{
    const block = blockLines(text);
    const at = block.findIndex((l) => /^paths:/.test(l));
    if (at < 0) return [];
    const inline = (block[at] as string).slice('paths:'.length).trim();
    if (inline) return inline.replace(/^\[(.*)\]$/, '$1').split(',').map(unquoted).filter(Boolean);
    const out: string[] = [];
    for (const l of block.slice(at + 1)) { const m = /^\s+-\s+(.*)$/.exec(l); if (!m) break; out.push(unquoted(m[1] as string)); }
    return out;
}

/** The comma list a key of the install stamp holds. */
export const stampList = (text: string | null, key: string): string[] => ((new RegExp(`^${key}:(.*)$`, 'm').exec(text ?? '') ?? [])[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
