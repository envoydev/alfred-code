// TEST HELPER (not shipped): the skill text the stack-skill content tests read - a repo file, a skill's file, the text
// with its whitespace runs squashed, one heading's section, and the check that a block moved from a body to a reference.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..');
export const SKILLS = path.join(ROOT, 'stack', 'skills');

export const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
export const skill = (name: string, file = 'SKILL.md'): string => read(`stack/skills/${name}/${file}`);
export const squash = (s: string): string => s.replace(/\s+/g, ' ');

// The text of one heading's section, up to the next heading of the same or higher level; a missing heading fails the case.
export function section(text: string, heading: string): string
{
    const lines = text.split('\n');
    const start = lines.findIndex((l) => /^#+ /.test(l) && l.replace(/^#+\s*/, '') === heading);
    assert.ok(start >= 0, `section '${heading}' not found`);
    const levelOf = (l: string | undefined): number => /^#+/.exec(l ?? '')?.[0].length ?? 0;
    const level = levelOf(lines[start]);
    let end = lines.findIndex((l, i) => i > start && /^#+ /.test(l) && levelOf(l) <= level);
    if (end < 0) end = lines.length;
    return lines.slice(start, end).join('\n');
}

// A block moved out of a skill body: the phrase lives in the reference, not the body, and the body cites the reference.
export function assertMoved(name: string, ref: string, phrase: string): void
{
    const body = skill(name);
    assert.ok(skill(name, ref).includes(phrase), `${name}/${ref} lacks '${phrase}'`);
    assert.ok(!body.includes(phrase), `${name}/SKILL.md still carries '${phrase}' - one home`);
    assert.ok(body.includes(`\`${ref}\``), `${name}/SKILL.md never cites ${ref}`);
}
