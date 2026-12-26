// How the check reads markdown: the live text, code spans, fenced blocks and imports (scripts/agents-md-check/). Pure.
import { CODE_SPAN, COMMENT, FENCE_LINE, IMPORT_REF, TRAILING_STOPS } from './constants.mts';
import type { Fence, ImportRef, Span } from './types.mts';

export const normalize = (text: unknown): string => String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

// The comments blanked out, every newline kept, so a line number means the same in both.
export function stripComments(text: string): { live: string; comments: string[] }
{
    const comments: string[] = [];
    const live = text.replace(COMMENT, (comment: string, body: string) => { comments.push(body); return comment.replace(/[^\n]/g, ' '); });
    return { live, comments };
}

export const spansOf = (line: string): Span[] => [...line.matchAll(CODE_SPAN)].map((match) => ({ text: match[1] ?? '', col: match.index }));
// Where a span ends in its line, its two backticks counted.
export const spanEnd = (span: Span): number => span.col + span.text.length + 2;
// The line with its code spans blanked to spaces, so a column means the same in both.
export const proseOf = (line: string): string => line.replace(CODE_SPAN, (span) => ' '.repeat(span.length));

// The fence a line opens or closes. A line with a backtick after its run (```npm start```) is inline code.
function fenceOn(line: string): Fence | null
{
    const match = FENCE_LINE.exec(line);
    const mark = match?.[1];
    if (mark === undefined || (mark.startsWith('`') && line.includes('`', line.indexOf(mark) + mark.length))) return null;
    return { mark, lang: (match?.[2] ?? '').toLowerCase() };
}

// The fence that is open after this line, given the one open before it.
export function fenceAfter(line: string, open: Fence | null): Fence | null
{
    const found = fenceOn(line);
    if (found === null) return open;
    if (open === null) return found;
    const closes = found.mark[0] === open.mark[0] && found.mark.length >= open.mark.length && found.lang === '';
    return closes ? null : open;
}

// The `@path` imports in a line's prose; the punctuation that ends a sentence is no part of one.
export function importsIn(prose: string): ImportRef[]
{
    return [...prose.matchAll(IMPORT_REF)]
        .map((match) => ({ target: (match[2] ?? '').replace(TRAILING_STOPS, ''), col: match.index }))
        .filter((ref) => ref.target !== '' && !ref.target.startsWith('~'));
}

// The imports of a whole memory file - never one in a comment, a fenced block or a code span.
export function importTargets(text: string): string[]
{
    const targets: string[] = [];
    let fence: Fence | null = null;
    for (const line of stripComments(normalize(text)).live.split('\n'))
    {
        const before = fence;
        fence = fenceAfter(line, before);
        if (before === null && fence === null) for (const ref of importsIn(proseOf(line))) targets.push(ref.target);
    }
    return targets;
}
