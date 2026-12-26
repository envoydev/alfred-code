// The `skills:` line a seat's placement needs. Pure - the seat's text and the placement in, a row out.
import { LIBRARY } from '../plugin-placement.mts';
import { FENCE_LENGTH, FRONTMATTER, LIST_MARK, OWN_PREFIX, SKILLS_FLOW, SKILLS_LIST } from './constants.mts';
import type { Place, PreloadRow, Preloads } from './types.mts';
import { SEAT_SUFFIX } from '../core/file-names.mts';

/**
 * Finds the `skills:` list in a seat's frontmatter. A YAML list only - every agent in this repo writes it that way, and a
 * flow-style `skills: [a, b]` would be a different shape to parse, so it is reported rather than guessed at.
 * @param text - The seat file.
 * @param file - Its name, which opens the error.
 * @returns The list, or null where the seat has none; a file with no frontmatter or a flow-style list throws.
 */
export function parse(text: string, file: string): Preloads | null
{
    const frontmatter = FRONTMATTER.exec(text)?.[1];
    if (frontmatter === undefined) throw new Error(`${file}: no frontmatter block`);
    const list = SKILLS_LIST.exec(frontmatter);
    if (!list)
    {
        if (SKILLS_FLOW.test(frontmatter)) throw new Error(`${file}: skills: is not a YAML list - rewrite it as one before running this`);
        return null;
    }
    const names = (list[1] ?? '').split('\n').map(line => line.replace(LIST_MARK, '').trim()).filter(Boolean);
    return { block: list[0], names, at: FENCE_LENGTH + list.index };
}

// The plugin that carries an item, or undefined where none does; the last one wins, as a map filled in order has it.
const homeOf = (place: Place, kind: 'skills' | 'agents', name: string): string | undefined => Object.keys(place.plugins).findLast((plugin) => place.plugins[plugin]?.[kind].includes(name));

/**
 * Computes the `skills:` block of one seat.
 * @param seat - The seat file's name and text.
 * @param place - Where every skill and seat lives.
 * @param isManualOnly - Tells whether a skill carries `disable-model-invocation: true`, which no preload reaches.
 * @returns The row, or null where the seat preloads nothing.
 */
export function rowFor(seat: { file: string; text: string }, place: Place, isManualOnly: (skill: string) => boolean): PreloadRow | null
{
    const { file, text } = seat;
    const parsed = parse(text, file);
    if (!parsed) return null;
    const agent = file.replace(SEAT_SUFFIX, '');
    const problems: string[] = [];
    const wanted = parsed.names.map((name) =>
    {
        if (name.includes(':') && !name.startsWith(OWN_PREFIX)) return name;   // foreign, not ours to scope
        const bare = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
        const home = homeOf(place, 'skills', bare);
        if (home) return `${home}:${bare}`;
        if (!place.library.skills.includes(bare)) { problems.push(`${bare} is neither a core nor a library skill`); return name; }
        if (isManualOnly(bare)) problems.push(`${bare} is manual-only (disable-model-invocation) - a preload can never load it`);
        return bare;
    });
    const block = `skills:\n${wanted.map(name => `  - ${name}\n`).join('')}`;
    return { file, agent, plugin: homeOf(place, 'agents', agent) || LIBRARY, text, at: parsed.at, block: parsed.block, wanted: block, problem: problems.join('; ') || null };
}
