// The seat files the seat tests read: the seats, a seat's front matter and body, the shared-rules registry and a body's
// sections.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error - js-yaml ships no types and no @types/js-yaml is installed; adding the dev dependency would remove this
import yaml from 'js-yaml';

// The front matter keys the seat tests read.
interface SeatMeta { model?: string; effort?: string; maxTurns?: number; description: string; tools?: string; skills?: string[]; [key: string]: unknown }
// One place a shared rule's sentence lives: its file and the marker the sentence is found by.
interface Site { file: string; marker: string }

const ROOT = path.join(import.meta.dirname, '..');
const AGENTS = path.join(ROOT, 'stack', 'agents');

export const squash = (s: string): string => s.replace(/\s+/g, ' ');
export const seats = fs.readdirSync(AGENTS).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
export const read = (seat: string): string => fs.readFileSync(path.join(AGENTS, `${seat}.md`), 'utf8');
export const readRel = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const split = (text: string): { meta: SeatMeta; body: string } =>
{
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    assert.ok(m !== null, 'the seat file opens with front matter');
    const [, front = '', rest = ''] = m;
    return { meta: yaml.load(front) as SeatMeta, body: rest };
};
export const meta = (seat: string): SeatMeta => split(read(seat)).meta;
export const body = (seat: string): string => split(read(seat)).body;
export const rules = (): Record<string, { owner: Site; sites?: Site[] }> => JSON.parse(readRel('meta/shared-rules.json')).rules;
export const copiesOf = (id: string): Site[] =>
{
    const r = rules()[id];
    assert.ok(r !== undefined, `shared rule ${id} exists`);
    return [r.owner, ...(r.sites || [])];
};
export const listedIn = (id: string): Set<string> => new Set(copiesOf(id).map((c) => c.file));
// The section a heading opens, up to the next `## ` heading.
export const section = (text: string, heading: string): string =>
{
    const at = text.indexOf(`\n## ${heading}`);
    if (at < 0) return '';
    const rest = text.slice(at + 1);
    const next = rest.indexOf('\n## ', 3);
    return next < 0 ? rest : rest.slice(0, next);
};
