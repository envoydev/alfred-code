// The AGENTS.md template against a project's file: is the file still the seed, and which live text is the template's own
// (scripts/agents-md-check/). Pure.
import { FILL_IN, GENERATED_RULE_REF, HEADING, LIST_OR_HEADING_MARK, PLACEHOLDER_TITLE, SEED_IMPORT, SHINGLE, SHOWN_CHARS, WORD_END_STOPS } from './constants.mts';
import { fenceAfter, normalize, stripComments } from './markdown.mts';
import type { Fence, TemplateRun, Word } from './types.mts';

const trimmedLines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter(Boolean);

// True for a file as the installer seeded it (scripts/install/seeds.mts stamps the H1 with the folder name, so no placeholder
// is left to find): the template's fill-in block, no live section of the project's own - only the H1, and an older seed's
// `## Rules` - and no live line outside those the template does not carry itself (the seed's AGENTS import aside). A line of
// the user's own under the H1 makes it the project's file: Create mode would write over it with no diff shown. An older
// seed's `## Rules` section is not read line by line - its table changed between releases, so its rows are no user text.
export function unfilledSeed(text: string, template: string | null): boolean
{
    const whole = normalize(text);
    const { live } = stripComments(whole);
    if (!whole.includes(FILL_IN) && !PLACEHOLDER_TITLE.test(live)) return false;
    const seeded = new Set([...(template ? trimmedLines(stripComments(normalize(template)).live) : []), SEED_IMPORT]);
    let titles = 0;
    let inRules = false;
    for (const line of live.split('\n'))
    {
        const heading = HEADING.exec(line);
        if (heading === null)
        {
            if (!inRules && line.trim() && !seeded.has(line.trim())) return false;
            continue;
        }
        const isTitle = heading[1] === '#';
        titles += isTitle ? 1 : 0;
        if (titles > 1 || (!isTitle && heading[2]?.trim() !== 'Rules')) return false;
        inRules = heading[1] === '##';
    }
    return true;
}

// Compared without trailing punctuation: 'versions,' in the live text is the outline's 'versions'.
const wordsOf = (text: string, line: number): Word[] => text.replace(LIST_OR_HEADING_MARK, '').split(/\s+/).filter(Boolean)
    .map((word) => ({ text: word, key: word.replace(WORD_END_STOPS, ''), line }));
const shingleAt = (words: readonly Word[], at: number): string => words.slice(at, at + SHINGLE).map((word) => word.key).join(' ');

function shinglesOf(template: string): Set<string>
{
    const words = wordsOf(stripComments(normalize(template)).comments.join('\n'), 0);
    const shingles = new Set<string>();
    for (let at = 0; at + SHINGLE <= words.length; at++) shingles.add(shingleAt(words, at));
    return shingles;
}

// The live paragraphs, each as its words: a blank line, a fence or a fenced line ends one.
function paragraphsOf(lines: readonly string[]): Word[][]
{
    const paragraphs: Word[][] = [[]];
    let fence: Fence | null = null;
    lines.forEach((line, at) =>
    {
        const before = fence;
        fence = fenceAfter(line, before);
        if (before !== null || fence !== null || !line.trim()) paragraphs.push([]);
        else for (const word of wordsOf(line, at + 1)) paragraphs.at(-1)?.push(word);
    });
    return paragraphs;
}

// The runs of SHINGLE words or more a live paragraph shares with the template's comment blocks: written from the outline, not
// from the project - a whole outline sentence or one cut short alike. A run on a line that names a generated rule points at
// it, as the outline asks, and is none.
export function templateRuns(lines: readonly string[], template: string): TemplateRun[]
{
    const shingles = shinglesOf(template);
    const runs: TemplateRun[] = [];
    if (!shingles.size) return runs;
    for (const words of paragraphsOf(lines))
        for (let at = 0; at + SHINGLE <= words.length; at++)
        {
            if (!shingles.has(shingleAt(words, at))) continue;
            let end = at + SHINGLE;
            while (end < words.length && shingles.has(shingleAt(words, end - SHINGLE + 1))) end++;
            const run = words.slice(at, end);
            const text = run.map((word) => word.text).join(' ');
            if (!run.some((word) => GENERATED_RULE_REF.test(lines[word.line - 1] ?? '')))
                runs.push({ line: run[0]?.line ?? 0, text: text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS - 3)}...` : text });
            at = end - 1;
        }
    return runs;
}
