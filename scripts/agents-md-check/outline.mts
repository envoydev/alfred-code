// The template's numbered outline sections against a file's headings (scripts/agents-md-check/). Pure. A heuristic listing:
// `lacks` names a candidate addition, which still needs a fact.
import { HEADING, INTRO_SECTION, INTRO_WORDS, OUTLINE_ALIASES, OUTLINE_BLOCK, OUTLINE_ROW, OUTLINE_STOP, STEM_PREFIX_MIN, WORD_SPLIT } from './constants.mts';
import { normalize, stripComments } from './markdown.mts';
import type { OutlineSection, SectionHeading } from './types.mts';

const stemOf = (word: string): string => word.toLowerCase().replace(/ing$/, '').replace(/s$/, '');
const wordsIn = (text: string): string[] => text.split(WORD_SPLIT).filter(Boolean);

function stemsMatch(one: string, other: string): boolean
{
    const [short, long] = one.length <= other.length ? [one, other] : [other, one];
    return short === long || (short.length >= STEM_PREFIX_MIN && long.startsWith(short));
}

export function outlineSections(template: string): OutlineSection[]
{
    const block = stripComments(normalize(template)).comments.find((comment) => OUTLINE_BLOCK.test(comment)) ?? '';
    return [...block.matchAll(OUTLINE_ROW)].map((match) => ({ number: Number(match[1]), title: (match[2] ?? '').trim() }));
}

// The headings under the H1, and the first line of the paragraph between it and the first of them (0 for none).
function headingsOf(text: string): { headings: SectionHeading[]; intro: number }
{
    const headings: SectionHeading[] = [];
    let intro = 0;
    let isUnderTitle = false;
    stripComments(normalize(text)).live.split('\n').forEach((line, at) =>
    {
        const heading = HEADING.exec(line);
        if (heading?.[1] === '#') isUnderTitle = true;
        else if (heading) headings.push({ line: at + 1, text: line.trim(), stems: wordsIn(heading[2] ?? '').map(stemOf) });
        else if (isUnderTitle && !headings.length && !intro && line.trim() && !line.trim().startsWith('@')) intro = at + 1;
    });
    return { headings, intro };
}

// The stems a heading may hold for this section: its title's own words, their aliases and, for the first, the usual names.
function wantedStems(section: OutlineSection): string[]
{
    const keys = wordsIn(section.title).filter((word) => !OUTLINE_STOP.has(word.toLowerCase()));
    const aliases = keys.flatMap((word) => OUTLINE_ALIASES[word.toLowerCase()] ?? []);
    return [...keys, ...aliases, ...(section.number === INTRO_SECTION ? INTRO_WORDS : [])].map(stemOf);
}

// One row a section: where the file holds it, or `lacks`.
export function outlineRows(file: string, text: string, sections: readonly OutlineSection[]): string[]
{
    const { headings, intro } = headingsOf(text);
    return sections.map((section) =>
    {
        const prefix = `${file}: outline ${section.number}. ${section.title} - `;
        if (section.number === INTRO_SECTION && intro) return `${prefix}has (line ${intro})`;
        const wanted = wantedStems(section);
        const heading = headings.find((candidate) => candidate.stems.some((stem) => wanted.some((want) => stemsMatch(stem, want))));
        return heading ? `${prefix}has (line ${heading.line} '${heading.text}')` : `${prefix}lacks`;
    });
}
