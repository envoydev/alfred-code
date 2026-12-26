// The checks over one skill's own files: its description's cap, the references it points at and their contents list (checks 15c, 34 and 41). Pure.
import { LONG_REFERENCE_LINES, POINTER_REACH, REFERENCE_HEAD_LINES, SKILL_DESC_LIMIT } from './constants.mts';

export function lintSkillDescription(label: string, description: unknown, whenToUse?: unknown): string[]
{
    if (typeof description !== 'string') return [];
    const extra = typeof whenToUse === 'string' ? whenToUse.length : 0;
    const total = description.length + extra;
    if (total <= SKILL_DESC_LIMIT) return [];
    const what = extra ? 'description + when_to_use' : 'description';
    return [`${label} ${what} is ${total} chars (> ${SKILL_DESC_LIMIT}) - keep 'Use when' / 'Load when' plus the strongest trigger phrases and one 'Not for' boundary, and move the rest into the body's '## When to use' section`];
}

// A skill body may point at a SIBLING skill's reference file as a locating pointer ('`csharp` (its
// `references/concurrency.md`)'). Nothing loads it, so a sibling rename dangles the pointer silently
// - the reader is sent to a file that no longer exists and nothing in the repo notices. Every
// `references/<file>.md` a skill names must resolve: in its own folder, in the sibling skill named
// beside it (a backticked skill name within the preceding ~160 chars), or - for a pointer that
// describes the owner by capability instead of naming it - in SOME skill folder.
export function referencePointerFindings(skill: string, label: string, text: string, skillDirs: readonly string[], holds: (skill: string, rel: string) => boolean): string[]
{
    const findings: string[] = [];
    for (const m of text.matchAll(/`(references\/[A-Za-z0-9._/-]+\.md)`/g))
    {
        const rel = m[1] ?? '';
        if (holds(skill, rel)) continue;
        const before = text.slice(Math.max(0, m.index - POINTER_REACH), m.index);
        const named = [...before.matchAll(/`([a-z0-9-]+)`/g)].map((x) => x[1] ?? '').filter((name) => name !== skill && skillDirs.includes(name));
        if (named.length > 0)
        {
            if (!named.some((name) => holds(name, rel)))
                findings.push(`${label}: points at \`${rel}\` beside \`${named.join('`/`')}\` and none of them has that file - a sibling rename dangled the pointer; fix the path or the name`);
        }
        else if (!skillDirs.some((name) => holds(name, rel)))
            findings.push(`${label}: points at \`${rel}\` which no skill folder holds - the file was renamed or removed under the pointer`);
    }
    return findings;
}

// 41. A reference over 100 lines opens with a table of contents, inside the first 15 lines. Without
// one a seat has to read the whole file to find out whether the answer is in it, which is the exact
// cost a reference exists to avoid - and the 2026-09-12 audits counted 21 such files across the
// collection, the largest at 288 lines. A heading or bold line saying Contents / TOC / Table of
// contents counts, and so does a bare anchor list (two or more `[...](#...)` links).
export function referenceContentsFindings(label: string, text: string): string[]
{
    const lines = text.split('\n');
    if (lines.length <= LONG_REFERENCE_LINES) return [];
    const head = lines.slice(0, REFERENCE_HEAD_LINES);
    const named = head.some((line) => /^(?:#{1,6}\s|\s*\*\*).*\b(?:contents|toc|table of contents)\b/i.test(line));
    const anchors = head.filter((line) => /\[[^\]]+\]\(#[^)]+\)/.test(line)).length;
    if (named || anchors >= 2) return [];
    return [`${label}: ${lines.length} lines with no table of contents in its first ${REFERENCE_HEAD_LINES} - `
        + `open it with a Contents list of its own section anchors, so a seat can see what is in the file `
        + `without reading all of it`];
}
