// The review words the commit gate reads: which review a name is, the types a call runs, what its report proves and what a receipt asks for.
// A part of hook-prelude.mts.

import { createRequire } from 'node:module';
import { ENDED, JOINED, OLD_CAPTURE, OLD_PART, OUTCOME_LINES, PLACEHOLDER, REVIEW_SEAT, REVIEW_SKILL, RIGHT_BEHIND, TEST_OUTCOME, TEST_RUN } from './hook-prelude-constants.mts';
import type * as QualityArgs from './quality-args.mts';

const require = createRequire(import.meta.url);
type Reader = Pick<typeof QualityArgs, 'PARTS' | 'QUALITY_TOPICS' | 'isResume' | 'namedParts' | 'partsOf'>;
// quality-args.mts is loaded so that a missing, empty or broken one leaves the gate STRICTER, never silent: no result line
// and no receipt word names a type, so a loop proves none, and a capture runs every one. A static import would end the hook.
function reader(): Reader
{
    try
    {
        const got = require('./quality-args.mts') as Reader;
        if (got.PARTS && got.QUALITY_TOPICS && [got.isResume, got.namedParts, got.partsOf].every((read) => typeof read === 'function')) return got;
    }
    catch { /* the stand-in below */ }
    const parts = ['architecture-quality', 'code-quality', 'test-coverage-quality'];
    return { PARTS: parts, QUALITY_TOPICS: Object.fromEntries(parts.map((part) => [part, [part]])), isResume: () => false, namedParts: () => [], partsOf: () => [...parts] };
}
const { PARTS, QUALITY_TOPICS, isResume, namedParts, partsOf } = reader();

// A REVIEW, whatever its spelling - the one home of these words since 2026-10-22, when the session-start guard began to
// snapshot a review the commit guard judges. Every rename of a review (a 1.x `project-` name, the 2.0.0 `alfred-` prefix,
// a loop's older word order) kept the words that say what it reviews, so the kind is read from those words - never from
// a copy of the old names, which live only in the manifest's renamed map (guard-commit-gate.test.mts runs each of its
// review rows through the gate). A loop needs `loop` in its name: a capture of the same words is no review.
export const bareSkill = (s: unknown): string => String(s || '').trim().toLowerCase().replace(/^[\w-]+:/, '').replace(/^alfred-/, '');
export function reviewKind(s: unknown): string
{
    const b = bareSkill(s);
    const verify = /(?:^|-)verify-(code|plan)$/.exec(b);
    if (verify) return `verify-${verify[1]}`;
    if (/(?:^|-)loop(?:-|$)/.test(b))
    {
        if (b === 'loop-quality') return b;
        if (/(?:^|-)architecture-quality(?:-|$)/.test(b)) return 'loop-architecture-quality'; // legacy
        if (/(?:^|-)test-coverage(?:-|$)/.test(b)) return 'loop-test-coverage-quality'; // legacy
        if (/(?:^|-)quality(?:-|$)/.test(b)) return 'loop-code-quality'; // legacy
    }
    return b;
}
// capture-quality's three parts and the topic words that pick each are quality-args.mts's, the one reader of the words; the
// prelude hands them on to the hooks.
export { QUALITY_TOPICS };
// The types a capture-quality or loop-quality call runs, in run order, by the one reader (quality-args.mts); every type where it names
// none. On `resume` they are the run file's open ones, which `open` reads; a file it cannot read gives every type, the wider set. An
// older capture's name is its one part. [] for any other skill, the three older loops included.
export function qualityParts(skill: unknown, args: unknown, open: (skill: 'capture' | 'loop') => readonly string[] | null = () => null): string[]
{
    const b = bareSkill(skill);
    if (b !== 'capture-quality' && b !== 'loop-quality')
    {
        const hit = OLD_CAPTURE.test(b) && OLD_PART.find(([, re]) => re.test(b));
        return hit ? [hit[0]] : [];
    }
    const raw = String(args ?? '');
    return isResume(raw) ? [...(open(b === 'loop-quality' ? 'loop' : 'capture') ?? PARTS)] : partsOf(raw);
}
export const outcomeParts = (text: unknown): string[] => [...String(text ?? '').matchAll(OUTCOME_LINES)].flatMap((m) => (PLACEHOLDER.test(String(m[1])) ? [] : namedParts(ENDED.exec(String(m[1]))?.[1] ?? '')));
// What a run of a review proves to the commit gate. A loop-quality run proves the older loop of each type it holds whose own unit ended
// (`ended`, by the result lines), and its own name only where every one of them did; a resume's types cannot be read here, so it waits
// for each. The older code loop still proves `loop-quality`, which was its name.
export function reviewsMet(name: unknown, args: unknown, ended: readonly string[] = []): string[]
{
    const b = bareSkill(name);
    if (reviewKind(b) === 'loop-code-quality') return [b, 'loop-quality']; // legacy
    if (b !== 'loop-quality') return [b];
    const raw = String(args ?? '');
    const held = isResume(raw) ? PARTS : partsOf(raw);
    const done = held.filter((part) => ended.includes(part));
    return [...(done.length === held.length ? [b] : []), ...done.map((part) => `loop-${part}`)];
}
// The types a text holds anywhere, each with the word it was read from: a word that is one, or a 'code/tests' whose every piece is. A
// path is none.
function typesIn(text: string): Array<[string, string]>
{
    const found = new Map<string, string>();
    for (const word of text.match(/[\w./-]+/g) ?? [])
    {
        const pieces = word.replace(/^[./-]+|[./-]+$/g, '').split('/');
        const types = pieces.map((piece) => namedParts(piece)[0] ?? '');
        if (types.every(Boolean)) types.forEach((type, i) => { if (!found.has(type)) found.set(type, pieces[i] as string); });
    }
    return PARTS.flatMap((part) => (found.has(part) ? [[part, found.get(part) as string] as [string, string]] : []));
}
const noResults = (text: string, behindName: boolean): string => text.replace(TEST_RUN, ' ')
    .replace(TEST_OUTCOME, (hit, at: number, all: string) => (JOINED.test(all.slice(0, at)) || (behindName && RIGHT_BEHIND.test(all.slice(0, at))) ? hit : ' '));
// What a receipt's line asks for where it names a review, each with the word that asked for it ('' for the name itself). For
// `loop-quality`, each type in the clause that names it, before the name and behind it. The code loop's 1.x name asks for the
// code type.
export function reviewsRead(name: unknown, after: unknown, before: unknown = ''): Array<[string, string]>
{
    if (/(?:^|:)alfred-loop-quality$/i.test(String(name ?? '').trim())) return [['loop-code-quality', '']]; // legacy
    const kind = reviewKind(name);
    if (kind !== 'loop-quality') return [[kind, '']];
    const clause = /[.;]\s|\n/;
    const parts = typesIn(`${noResults(String(before ?? '').split(clause).at(-1) ?? '', false)} ${noResults(String(after ?? '').split(clause)[0] ?? '', true)}`);
    return parts.length ? parts.map(([part, word]) => [`loop-${part}`, word]) : [[kind, '']];
}
export const reviewsAsked = (name: unknown, after: unknown, before: unknown = ''): string[] => reviewsRead(name, after, before).map(([kind]) => kind);
// A call that reviews the CODE: a review skill other than the plan review, which reads none, or a review seat.
export function codeReviewCall(tool: unknown, name: unknown): boolean
{
    const n = String(name || '').trim();
    if (!n) return false;
    return tool === 'Skill' ? REVIEW_SKILL.test(n) && reviewKind(n) !== 'verify-plan' : REVIEW_SEAT.test(n);
}
export const reviewProof = (name: unknown): string => (/^loop-/.test(reviewKind(name)) ? 'outcome' : 'findings');
