// What a line of an instruction file claims: the paths its code spans name and the programs its commands run
// (scripts/agents-md-check/). Pure.
import path from 'node:path';
import { BUILTINS, CLAUSE_END, CMDLET, COMMAND_PREFIXES, COMMAND_SPLIT, DOCS_PLACEHOLDER, DOT_EXTENSION, DOTFILE, ENV_ASSIGNMENT, FILE_EXT, LINE_SUFFIX,
    LIST_SEP, NEGATION, NOT_A_PATH, PROGRAM, RECEIVER, RELATIVE_PATH, SUBJECT_ABSENT, SUFFIX_WORDS, TRAILING_COMMENT } from './constants.mts';
import { spanEnd } from './markdown.mts';
import type { PathRead, Span } from './types.mts';

// The spans of a list that holds a glob: a list of attach patterns, where a bare name (`nuget.config` beside `**/*.csproj`)
// is a pattern, never a claimed path.
export function patternSpans(line: string, spans: readonly Span[]): Set<number>
{
    const patterns = new Set<number>();
    let group: number[] = [];
    const close = (): void =>
    {
        if (group.some((at) => spans[at]?.text.includes('*'))) for (const at of group) patterns.add(at);
        group = [];
    };
    spans.forEach((span, at) =>
    {
        const previous = spans[at - 1];
        if (previous && !LIST_SEP.test(line.slice(spanEnd(previous), span.col))) close();
        group.push(at);
    });
    close();
    return patterns;
}

// True when the clause holding columns [from, to) of `prose` denies what it names.
export function isDenied(prose: string, from: number, to: number): boolean
{
    let start = 0;
    let end = prose.length;
    for (const stop of prose.matchAll(CLAUSE_END))
    {
        const after = stop.index + stop[0].length;
        if (after <= from) start = after;
        else if (stop.index >= to) { end = stop.index; break; }
    }
    return NEGATION.test(prose.slice(start, end)) || SUBJECT_ABSENT.test(prose.slice(to, end));
}

export const posixPath = (file: string): string => file.split(path.sep).join('/');
export const trimSlashes = (text: string): string => text.replace(/\/+$/, '');

// The path a code span names, or null when it names something else. An absolute or home path is the machine's, a
// leading-slash word a slash command (`/config`), a bare extension (`.md`) a kind of file: none of them is judged.
export function pathIn(span: string, docsRoot: string): PathRead | null
{
    const written = span.trim().replace(/\\/g, '/').replace(LINE_SUFFIX, '');
    const inDocs = written.startsWith(DOCS_PLACEHOLDER);
    const named = inDocs ? `${trimSlashes(docsRoot)}/${written.slice(DOCS_PLACEHOLDER.length)}` : written;
    if (!named || /\s/.test(named) || named.includes('...') || named.includes(':')) return null;
    if (NOT_A_PATH.test(named) || /^[@/-]/.test(named) || /^\.{1,2}$/.test(named) || RECEIVER.test(named)) return null;
    const last = trimSlashes(named).split('/').pop() ?? '';
    if (DOT_EXTENSION.test(last) && FILE_EXT.test(`x${last}`)) return null;
    // A bare dot-token of two dots or more is a suffix (`.api.ts`, `.hbm.xml`), and one naming a kind of
    // copy or a reserved domain is a word - neither is a dotfile.
    if (!named.includes('/') && named.startsWith('.') && (named.slice(1).includes('.') || SUFFIX_WORDS.has(named.slice(1).toLowerCase()))) return null;
    if (RELATIVE_PATH.test(named)) return { path: named, anchored: true, needsFirstSegment: false };
    if (named.endsWith('/') || DOTFILE.test(last) || FILE_EXT.test(last)) return { path: named, anchored: inDocs, needsFirstSegment: false };
    return named.includes('/') ? { path: named, anchored: inDocs, needsFirstSegment: true } : null;
}

const isPassedOver = (word: string): boolean => ENV_ASSIGNMENT.test(word) || COMMAND_PREFIXES.has(word);

// The programs a shell line runs, each as written: a trailing comment dropped, chains split, env assignments, variables,
// builtins and cmdlets passed over.
export function programsOf(line: string): string[]
{
    const programs: string[] = [];
    for (const segment of line.replace(TRAILING_COMMENT, '').split(COMMAND_SPLIT))
    {
        const words = segment.trim().replace(/^\(+/, '').split(/\s+/).filter(Boolean);
        const word = words.find((candidate) => !isPassedOver(candidate));
        if (word && !word.startsWith('$') && !CMDLET.test(word) && !BUILTINS.has(word) && PROGRAM.test(word)) programs.push(word);
    }
    return programs;
}

// A link escapes a space as %20. A malformed escape is a name as written.
export function decodedTarget(target: string): string
{
    try { return decodeURIComponent(target); }
    catch { return target; }
}
