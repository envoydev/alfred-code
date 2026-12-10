// The shared readers of the flow-skill-prose suites (flow-skill-prose-*.test.mts): a skill body, a section, the ask templates and the shared-rule rows.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import sharedRulesJson from '../meta/shared-rules.json' with { type: 'json' };

export const ROOT = path.join(import.meta.dirname, '..');
// A capture group or a list entry the pattern always fills: its text, a failure where it is missing.
export const groupAt = (parts: readonly (string | undefined)[] | null, index = 1): string => {
    const part = parts?.[index];
    assert.ok(part !== undefined, `part ${index} of the match is there`);
    return part;
};
export const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
export const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
export const flat = (s: unknown) => String(s).replace(/\s+/g, ' ');
export const body = (text: unknown) => String(text).replace(/^---\n[\s\S]*?\n---\n/, '');
export const skill = (name: string) => read(`stack/skills/${name}/SKILL.md`);
export const description = (name: string) => (skill(name).match(/^description:\s*"(.*)"\s*$/m) || [])[1] || '';
// A `## <title>` section of a markdown text, up to the next H2.
export const section = (text: string, title: string) => {
    const at = text.indexOf(`\n## ${title}`);
    if (at < 0) return '';
    const next = text.indexOf('\n## ', at + 4);
    return text.slice(at, next < 0 ? undefined : next);
};
interface Ask { question: string; options: string[] }
export const asks = (text: unknown): Ask[] => [...String(text).matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm)].map((m) => {
    const lines = groupAt(m).split('\n').map((l) => l.trim()).filter(Boolean);
    return { question: groupAt(lines, 0), options: lines.filter((l) => /^- '/.test(l)).map((l) => groupAt(l.match(/^- '(.*)' - /) || l.match(/^- '(.*)'\s*$/))) };
});
interface SharedEntry { owner: { file: string }; sites: { file: string }[]; _note?: string }
export const shared = (): Record<string, SharedEntry | undefined> => sharedRulesJson.rules;
export const copiesOf = (entry: { owner: { file: string }; sites?: { file: string }[] }) => [entry.owner, ...(entry.sites || [])].map((c) => c.file);
// capture-quality's parts are references beside its router (2026-10-29)
export const part = (name: string) => read(`stack/skills/capture-quality/references/${name}.md`);
