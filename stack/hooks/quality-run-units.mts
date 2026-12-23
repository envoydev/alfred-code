// quality-run-units.mts - what quality-run-command.mts reads: the workspace around the folder the command was typed in, the ids of its
// projects, and one unit's line with its doc's state. It reads files, asks the two state scripts for a state and git for a root's own
// files, and writes nothing. An engine (HOOK_ENGINES).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layout from './layout.mts';
import { wsDir, wsRead } from './layout-chain.mts';
import { low } from './workspace-file.mts';
import { PARTS, SHORT, quoteWord, type Joined, type Place, type Skill } from './quality-args.mts';
import type { Unit } from './quality-run-store.mts';

// A refusal: one line, exit 2.
export class Refusal extends Error {}
export const refuse = (line: string): never => { throw new Refusal(line); };

// The answers of the opening ask one unit can hold: the kind, the skill that asks it ('' for both), the types that take it, and the words
// behind it. Kinds of one `slot` replace each other. A Recommended option stores nothing: the doc's state says what it does.
const TESTS = ['test-coverage-quality'];
const ANSWERS = [
    { kind: 'full', skill: 'capture', slot: 'run', parts: PARTS, words: /^$/, takes: 'no word behind it' },
    { kind: 'report', skill: 'capture', slot: 'run', parts: TESTS, words: /^$/, takes: 'no word behind it' },
    { kind: 'reuse', skill: 'loop', slot: 'run', parts: ['architecture-quality'], words: /^$/, takes: 'no word behind it' },
    { kind: 'recompute', skill: 'loop', slot: 'run', parts: ['architecture-quality'], words: /^$/, takes: 'no word behind it' },
    { kind: 'bar', skill: '', slot: 'bar', parts: TESTS, words: /^(?:[1-9]\d?|100)(?: (?:line|branch|function|statement))?$/, takes: 'a whole number from 1 to 100, then line, branch, function or statement where it is not line' },
    { kind: 'suite', skill: '', slot: 'suite', parts: TESTS, words: /^(?:run|unmeasured)$/, takes: 'run or unmeasured' },
] as const;
const slotOf = (answer: string): string => ANSWERS.find((a) => a.kind === answer.split(' ')[0])?.slot ?? '';
export function withAnswer(unit: Pick<Unit, 'part' | 'answers'>, skill: Skill, kind: string, words: string): string[]
{
    const own = ANSWERS.filter((a) => (!a.skill || a.skill === skill) && (a.parts as readonly string[]).includes(unit.part));
    const hit = own.find((a) => a.kind === kind) ?? refuse(`'${kind}' is no answer for this unit: ${SHORT[unit.part]} in ${skill}-quality takes ${own.map((a) => a.kind).join(', ') || 'none'}`);
    if (!hit.words.test(words)) return refuse(`--answer ${kind} takes ${hit.takes}`);
    const text = kind === 'bar' ? words.replace(/^(\d+)(?: (\w+))?$/, (_, n: string, metric = 'line') => `bar ${n}% ${metric}`) : [kind, words].filter(Boolean).join(' ');
    return [...(unit.answers ?? []).filter((a) => slotOf(a) !== hit.slot), text];
}
// What a capture that a loop calls is told of the loop's unit: a recompute is its full run, and a reuse is the loop's own.
export const handedOn = (answers: readonly string[] = []): string[] => answers.filter((a) => a !== 'reuse').map((a) => (a === 'recompute' ? 'full' : a));

// The options of each question of the project ask: 2 to 4 each, as even as they go.
export function splitAsk(count: number): number[]
{
    const questions = Math.ceil(count / 4);
    return Array.from({ length: questions }, (_, i) => Math.floor(count / questions) + (i < count % questions ? 1 : 0));
}
// One id per project path; a short hash parts two paths that slug alike, so no stamp opens another project's seats.
export function unitIds(paths: readonly string[], short: string): string[]
{
    const slugOf = (p: string): string => p.replace(/[^A-Za-z0-9._]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 80);
    const slugs = paths.map((p) => low(slugOf(p), true));
    return paths.map((p, i) =>
    {
        if (!p) return `loop-quality-${short}`;
        const shared = !slugs[i] || slugs.filter((s) => s === slugs[i]).length > 1;
        return `loop-quality-${short}-${slugOf(p)}${shared ? `-${crypto.createHash('sha256').update(p).digest('hex').slice(0, 6)}` : ''}`;
    });
}

// The joined projects of a root in the record's order, those below them included. A step down counts as included only where each is.
function joinedOf(root: string): Joined[]
{
    const list: Joined[] = [];
    const walk = (at: string, included: boolean, depth: number): void =>
    {
        const dir = path.join(root, ...at.split('/').filter(Boolean));
        const { state, file, view } = wsRead(wsDir(dir, process.env));
        if (state === 'garbage' && !at) refuse(`the workspace file cannot be read: ${file} - mend it, then type the command again`);
        for (const rel of view.children)
        {
            const below = at ? `${at}/${rel}` : rel;
            if (list.some((p) => p.path === below)) continue;
            const inc = included && view.includedChildren.includes(rel);
            list.push({ path: below, included: inc, ok: layout.holdsRecord(path.join(root, ...below.split('/'))) });
            if (depth < 8) walk(below, inc, depth + 1);
        }
    };
    walk('', true, 0);
    return list;
}
// What a word is under `base`: a path or a glob that stays inside it, links followed. `apart` are the folders of the joined projects
// where `base` is their root: a word with nothing outside them is theirs.
function targetIn(base: string, word: string, apart: readonly string[]): ReturnType<Place['target']>
{
    const under = (p: string, dir: string): boolean => { const at = layout.pathKey(p), key = layout.pathKey(dir); return at === key || at.startsWith(`${key}/`); };
    const judge = (paths: readonly string[]): ReturnType<Place['target']> => (!paths.every((p) => under(p, base)) ? 'outside'
        : paths.every((p) => apart.some((dir) => under(p, dir))) ? 'joined' : 'ok');
    const abs = path.resolve(base, word);
    const rel = path.relative(base, abs);
    if (fs.existsSync(abs)) return judge([abs]);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return 'outside';
    if (!/[*?[{]/.test(word)) return 'absent';
    try { const hits = fs.globSync(word, { cwd: base }); return hits.length ? judge(hits.map((hit) => path.join(base, hit))) : 'absent'; }
    catch { return 'absent'; }
}
export interface Here { root: string; top: string; place: Place }
export function hereOf(start: string): Here
{
    const root = layout.realpathOrSelf(layout.projectRootOf(start).checkout);
    const own = joinedOf(root);
    const top = own.length ? '' : layout.workspaceChain(root).members.at(-1)?.root ?? '';
    const place: Place = {
        kind: own.length ? 'root' : top ? 'child' : 'lone', root: top || root, projects: own.length ? own : top ? joinedOf(top) : [], fold: (text) => low(text),
        self: top ? path.relative(top, root).split(path.sep).join('/') : path.basename(root),
        target: (project, word) => targetIn(dirOf(root, project), word, project ? [] : own.map((p) => dirOf(root, p.path))),
    };
    return { root, top, place };
}
const dirOf = (root: string, project: string): string => path.join(root, ...project.split('/').filter(Boolean));
export const rootOf = (here: Here, project: string): string => dirOf(here.root, project);
// Over every joined project and the root's own code (''), so one project has one id in each run and in a nested call.
export function idOf(here: Here, project: string, part: string): string
{
    const paths = [...(here.place.kind === 'root' ? here.place.projects.map((p) => p.path) : []), ''];
    return unitIds(paths, SHORT[part] ?? part)[paths.indexOf(project)] ?? '';
}
// The joined folders a unit on the root's own code keeps out of: the topmost ones, since each holds those below it.
export function leaveOut(here: Here, project: string): string[]
{
    const paths = here.place.kind === 'root' && !project ? here.place.projects.map((p) => p.path) : [];
    return paths.filter((p) => !paths.some((q) => p.startsWith(`${q}/`)));
}
// Whether the root tracks a file outside its projects; no git, or a git that fails, names nothing.
export const ownFiles = (here: Here): string[] => (spawnSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--', '.', ...leaveOut(here, '').map((p) => `:(exclude,literal)${p}`)],
    { cwd: here.root, encoding: 'utf8', timeout: 10000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).stdout ? ['own: type \'.\' for this folder\'s own files'] : []);

// One line per part from a skill's state script, by its place beside this file; 'unknown' where the script or its answer is missing.
function statesOf(script: string, args: readonly string[], cwd: string): (part: string) => string
{
    const file = path.join(import.meta.dirname, '..', 'skills', ...script.split('/'));
    const out = fs.existsSync(file) ? spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true }).stdout ?? '' : '';
    return (part) => out.split('\n').find((l) => l.startsWith(`${part}: `))?.slice(part.length + 2).trim() ?? 'unknown';
}
const seatsAt = (dir: string): string[] => { try { return fs.readdirSync(path.join(dir, '.claude', 'agents')).filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)); } catch { return []; } };
export type Line = Pick<Unit, 'project' | 'root' | 'part' | 'id'> & Partial<Unit>;
export function unitLine(unit: Line, run: { skill: Skill; root: string; target: string; staged: boolean; units: readonly Line[] }): string
{
    const out = unit.leave ?? [];
    const state = statesOf('capture-quality/scripts/quality-state.js', ['--root', unit.root, ...out.flatMap((p) => ['--without', p])], unit.root)(unit.part);
    // The map is due before the first part that still reads it; a unit that was skipped or blocked drew none. The loop's architecture part
    // draws the map itself, as its first step.
    const [first] = run.units.filter((u) => u.root === unit.root && u.part !== 'test-coverage-quality' && u.state !== 'skipped' && u.state !== 'blocked');
    const draws = run.skill === 'loop' && unit.part === 'architecture-quality';
    const map = first === unit && !draws ? statesOf('capture-awareness/scripts/awareness-state.js', ['--state', '--project', unit.root], unit.root)('architecture') : 'current';
    const missing = unit.project ? seatsAt(unit.root).filter((name) => !seatsAt(run.root).includes(name)) : [];
    return [`unit: ${unit.n ?? '-'}`, unit.project || '.', unit.root, SHORT[unit.part], state, `id ${unit.id}`,
        out.length > 0 && `leave out ${out.map(quoteWord).join(', ')}`, run.target && `target ${run.target}`, run.staged && 'staged', unit.answers?.length && `answers ${unit.answers.join(', ')}`, unit.baseline && `baseline ${unit.baseline}`, unit.round && `round ${unit.round}`, unit.first && 'runner first',
        !map.startsWith('current') && `map due (${map})`, missing.length > 0 && `seats: inline (${missing.join(', ')} not at the root)`].filter(Boolean).join(' | ');
}
