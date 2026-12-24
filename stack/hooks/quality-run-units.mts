// quality-run-units.mts - what quality-run-command.mts reads and prints: the workspace around the folder the command was typed in, the
// ids of its projects, the project ask, which other session holds a project, and a run's lines. It reads files, asks the two state
// scripts for a state and git for a root's own files, and writes nothing to disk. An engine (HOOK_ENGINES).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layout from './layout.mts';
import { wsDir, wsRead } from './layout-chain.mts';
import { covered, low } from './workspace-file.mts';
import { PARTS, SHORT, pathsOf, quoteWord, statusLine, type ArgsRead, type Joined, type Place, type Skill } from './quality-args.mts';
import { LIVE_MINUTES, isLive, lastWrite, later, runsDir, runsOf, stampOf, unfinished, pointedAt, type Run, type Stamp, type Unit } from './quality-run-store.mts';

// A refusal: one line, exit 2.
export class Refusal extends Error {}
export const refuse = (line: string): never => { throw new Refusal(line); };
export const say = (line: string): void => console.log(line);
const MAX_ASKED = 16;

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
        if (state === 'garbage') unreadable(file);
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
    const rel = path.relative(base, path.resolve(base, word));
    const opened = openedBy(base, word);
    if (fs.existsSync(opened)) return judge([layout.realpathOrSelf(opened)]);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return 'outside';
    const { lit, rest } = splitGlob(word);
    if (!rest) return 'absent';
    const from = openedBy(base, lit);
    if (!fs.existsSync(from)) return 'absent';
    const at = layout.realpathOrSelf(from);
    // A '..' behind a pattern cannot be followed to the file it opens.
    if (judge([at]) === 'outside' || rest.split('/').includes('..')) return 'outside';
    try { const hits = fs.globSync(rest, { cwd: at }); return hits.length ? judge(hits.map((hit) => layout.realpathOrSelf(path.join(at, hit)))) : 'absent'; }
    catch { return 'absent'; }
}
// What the file system opens for a word typed under `base`: a link is read before any '..' behind it, so the text is not folded first.
const openedBy = (base: string, word: string): string => (!word ? base : path.isAbsolute(word) ? word : `${base}${path.sep}${word}`);
// A word's literal folders, and the pattern behind them; '' for a word with none.
function splitGlob(word: string): { lit: string; rest: string }
{
    const parts = word.split('/');
    const at = parts.findIndex((part) => /[*?[{]/.test(part));
    return at < 0 ? { lit: word, rest: '' } : { lit: parts.slice(0, at).join('/'), rest: parts.slice(at).join('/') };
}
function shownIn(base: string, word: string): string
{
    const { lit, rest } = splitGlob(word);
    const opened = openedBy(base, lit);
    if (!lit || !fs.existsSync(opened)) return word;
    const realBase = layout.realpathOrSelf(base);
    const real = layout.realpathOrSelf(opened);
    if (real.toLowerCase() === path.join(realBase, path.relative(base, path.resolve(base, lit))).toLowerCase()) return word;
    return [path.relative(realBase, real).split(path.sep).join('/'), rest].filter(Boolean).join('/') || '.';
}
const unreadable = (file: string): never => refuse(`the workspace file cannot be read: ${file} - mend it, then type the command again`);
// The nearest folder above whose record lists `dir`, for a child whose own record names no parent; '' where none does.
function listingAbove(dir: string): string
{
    for (let at = path.dirname(dir); at !== path.dirname(at); at = path.dirname(at))
    {
        if (!fs.existsSync(path.join(at, '.claude', 'alfred-code.stamp'))) continue;
        const { state, file, view } = wsRead(wsDir(at, process.env));
        if (state === 'garbage') return unreadable(file);
        if (covered(view.ignoredChildren, layout.pathKey(at), layout.pathKey(dir))) return '';
        if (view.children.some((child) => layout.pathKey(dirOf(at, child)) === layout.pathKey(dir))) return at;
    }
    return '';
}
// Every root above a folder, nearest first: the chain's parent links, and behind the last of them a root that lists it all the same. A
// broken link leaves the holds above unknown, so it stops the run.
function rootsAbove(dir: string): string[]
{
    const found: string[] = [];
    for (let at = dir; ;)
    {
        const chain = layout.workspaceChain(at);
        if (chain.garbage[0]) return unreadable(path.resolve(at, chain.garbage[0]));
        found.push(...chain.members.map((m) => m.root));
        at = chain.members.at(-1)?.root ?? at;
        const up = wsRead(wsDir(at, process.env)).view.parent ? '' : listingAbove(at);
        if (!up) return found;
        found.push(up);
        at = up;
    }
}
// Every install above a folder whose record names the folder, or one it lies in, whatever the records between say: a run typed there can
// reach into it. One that names neither is no concern of this run; a garbage record cannot say, and stops it.
function installsAbove(dir: string): string[]
{
    const found: string[] = [];
    const inside = layout.pathKey(dir);
    for (let at = path.dirname(dir); at !== path.dirname(at); at = path.dirname(at))
    {
        if (!fs.existsSync(path.join(at, '.claude', 'alfred-code.stamp'))) continue;
        const { state, file, view } = wsRead(wsDir(at, process.env));
        if (state === 'garbage') unreadable(file);
        if (view.children.some((child) => lies(inside, layout.pathKey(dirOf(at, child))))) found.push(at);
    }
    return found;
}
// `outer` is the outermost root, where the lock of the run files lies; `folders` is each folder of that workspace that can hold one.
export interface Here { root: string; top: string; outer: string; folders: string[]; place: Place }
export function hereOf(start: string): Here
{
    const root = layout.realpathOrSelf(layout.projectRootOf(start).checkout);
    const own = joinedOf(root);
    const above = rootsAbove(root);
    const top = own.length ? '' : above.at(-1) ?? '';
    const roots = [...above, ...installsAbove(root)];
    // Each of them lies above `root`, so the shortest path is the outermost.
    const outer = roots.reduce((out, dir) => (dir.length < out.length ? dir : out), root);
    const joined = [outer, ...roots].flatMap((at) => joinedOf(at).map((p) => dirOf(at, p.path)));
    const folders = [...new Map([root, ...roots, ...joined].map((dir) => [layout.pathKey(dir), dir])).values()];
    const place: Place = {
        kind: own.length ? 'root' : top ? 'child' : 'lone', root: top || root, projects: own.length ? own : top ? joinedOf(top) : [], fold: (text) => low(text),
        self: top ? path.relative(top, root).split(path.sep).join('/') : path.basename(root),
        target: (project, word) => targetIn(dirOf(root, project), word, project ? [] : own.map((p) => dirOf(root, p.path))),
        shown: (project, word) => shownIn(dirOf(root, project), word),
    };
    return { root, top, outer, folders, place };
}
// A unit holds its folder and what lies in it, but not what it leaves out: the root's own code ('.') leaves out the joined projects.
const lies = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(`${outer}/`);
const reaches = (unit: Unit, other: Unit): boolean =>
{
    const at = layout.pathKey(other.root);
    return lies(at, layout.pathKey(unit.root)) && !(unit.leave ?? []).some((p) => lies(at, layout.pathKey(dirOf(unit.root, p))));
};
const overlap = (a: Unit, b: Unit): boolean => reaches(a, b) || reaches(b, a);
export function heldLine(name: string, run: Run, now: number): string
{
    const minutes = lastWrite(run, now);
    const when = minutes === null ? 'its transcript cannot be read' : `last write ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    return `${name} is held by another session (${run.session.slice(0, 8) || 'no id'}), ${when}: wait for it, or type '/${run.skill}-quality resume anyway' in ${run.root} to take its run ${run.id} over`;
}
export interface Holds { held: string; by: Run | null; notes: string[] }
// A run file that cannot be read may hold anything: one written within the live limit holds, an older one is named.
export function brokenHolds(folders: readonly string[], except: string, now = Date.now()): Holds
{
    const notes: string[] = [];
    for (const dir of folders)
    {
        const { broken, unread } = runsOf(dir);
        if (unread) return { held: `${runsDir(dir)} cannot be listed (${unread}), so its runs count as held: mend it, then type the command again`, by: null, notes };
        for (const name of broken.filter((n) => n !== `${except}.json`))
        {
            const file = path.join(runsDir(dir), name);
            let written = 0;
            try { written = fs.statSync(file).mtimeMs; } catch { continue; }
            const minutes = Math.max(0, Math.floor((now - written) / 60000));
            if (minutes < LIVE_MINUTES) return { held: `${file} cannot be read and was written ${minutes} minute${minutes === 1 ? '' : 's'} ago, so its projects count as held: delete that file to free them`, by: null, notes };
            notes.push(`note: ${name} cannot be read and holds nothing now`);
        }
    }
    return { held: '', by: null, notes };
}
// The runs that can hold a project of these folders: each folder's own, and those of another root that name it by its real path.
// A run of another root that only shares a data folder holds nothing here.
const runsAt = (folders: readonly string[]): Run[] => folders.flatMap((dir) => [...runsOf(dir).runs.filter((run) => run.root === dir), ...pointedAt(dir)]);
// A run whose own file is lost names no project, so any other live run of the workspace holds it off.
export function lostHolds(here: Here, id: string, me: string, now = Date.now()): Holds
{
    const broken = brokenHolds(here.folders, id, now);
    if (broken.held) return broken;
    const other = runsAt(here.folders)
        .filter((run) => run.id !== id && !(me && run.session === me) && unfinished(run) && isLive(run, now))
        .sort((a, b) => later(stampOf(b), stampOf(a)))[0];
    const open = other?.units.find((u) => u.state === 'open');
    if (!other || !open) return broken;
    return { held: heldLine(path.relative(here.outer, open.root).split(path.sep).join('/') || path.basename(open.root), other, now), by: other, notes: broken.notes };
}
// The other sessions' live runs on an open unit of `run`, and those on another project. With `after`, a session that acts on a run it
// holds, or takes the run a refusal named, yields only to one that took a project later: an older one is refused at its own next call.
// A run made with no session id is held against every other run here, and a caller with no id may still go on with it: a harness
// that gives none would else have no run at all.
export function holdsOn(here: Here, run: Run, after: Stamp | null, now = Date.now()): Holds
{
    const mine = run.units.filter((u) => u.state === 'open');
    if (!mine.length) return { held: '', by: null, notes: [] };
    const broken = brokenHolds(here.folders, run.id, now);
    if (broken.held) return broken;
    const live = runsAt(here.folders)
        .filter((other) => other.id !== run.id && !(run.session && other.session === run.session) && unfinished(other) && isLive(other, now) && (!after || later(stampOf(other), after) > 0))
        .sort((a, b) => later(stampOf(b), stampOf(a)));
    const notes = [...broken.notes];
    const named = new Set<string>();
    for (const other of live)
    {
        for (const unit of other.units.filter((u) => u.state === 'open'))
        {
            const name = path.relative(here.top || here.root, unit.root).split(path.sep).join('/') || path.basename(unit.root);
            if (mine.some((u) => overlap(u, unit))) return { held: heldLine(name, other, now), by: other, notes };
            if (!named.has(name)) notes.push(`note: ${name} has a live run in another session: its unsaved work can show as reds here`);
            named.add(name);
        }
    }
    return { held: '', by: null, notes };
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
// The words the script adds to the project ask; the stop hook's closed shape takes these and no other.
export const OWN_FILES_WORDS = 'type \'.\' for this folder\'s own files';
// Whether the root tracks a file outside its projects; no git, or a git that fails, names nothing.
export const ownFiles = (here: Here): string[] => (spawnSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--', '.', ...leaveOut(here, '').map((p) => `:(exclude,literal)${p}`)],
    { cwd: here.root, encoding: 'utf8', timeout: 10000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).stdout ? [`own: ${OWN_FILES_WORDS}`] : []);

// One line per part from a skill's state script, by its place beside this file; 'unknown' where the script or its answer is missing.
function statesOf(script: string, args: readonly string[], cwd: string): (part: string) => string
{
    const file = path.join(import.meta.dirname, '..', 'skills', ...script.split('/'));
    const out = fs.existsSync(file) ? spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true }).stdout ?? '' : '';
    return (part) => out.split('\n').find((l) => l.startsWith(`${part}: `))?.slice(part.length + 2).trim() ?? 'unknown';
}
// A seat is `<name>.md`, or the folder an install lays, `<name>/<name>.md`, links followed.
function seatsAt(dir: string): string[]
{
    const agents = path.join(dir, '.claude', 'agents');
    let entries: string[] = [];
    try { entries = fs.readdirSync(agents); } catch { return []; }
    return [...new Set(entries.flatMap((n) => (fs.existsSync(path.join(agents, n.endsWith('.md') ? n : `${n}/${n}.md`)) ? [n.replace(/\.md$/, '')] : [])))];
}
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
        !map.startsWith('current') && `map due (${map})`, missing.length > 0 && `seats: inline (${missing.join(', ')} not at the root)`,
        unit.verdict && `verdict ${unit.verdict}`, unit.note && `note ${unit.note}`].filter(Boolean).join(' | ');
}

// A picked or handed project by its exact joined path: a project named like a type word is that project, and '.' is the root's own code.
export function joinedAt(here: Here, text: string): string
{
    if (text === '.') return '';
    const hit = here.place.projects.find((p) => low(p.path) === low(text));
    const why = hit ? statusLine(hit) : `'${text}' is no joined project: the joined ones are ${here.place.projects.map((p) => p.path).join(', ')}`;
    return why || !hit ? refuse(why) : hit.path;
}
export function projectsOf(here: Here, skill: Skill, read: ArgsRead, picked: string): string[] | null
{
    if (here.place.kind !== 'root' || read.projects.length) return read.projects;
    const open = here.place.projects.filter((p) => p.included && p.ok).map((p) => p.path);
    const picks = pathsOf(picked);
    if (picks.length) return [...new Set(picks.map((text) => joinedAt(here, text)))];
    if (!open.length) return refuse('no project of this workspace is included: include one with /alfred-code:configure');
    if (open.length === 1) { say(`note: one included project, ${open[0]}: it runs there`); return open; }
    if (open.length > MAX_ASKED)
    {
        const types = read.named ? `${read.parts.map((p) => SHORT[p]).join(',')} ` : '';
        return refuse([`${open.length} projects are included, more than one ask holds: ${open.join(', ')}`, ...ownFiles(here),
            `type: /${skill}-quality ${types}<projects, joined by commas>${read.commitText ? ` ${read.commitText}` : ''}`].join('\n'));
    }
    for (const line of ['ask: projects', ...ownFiles(here)]) say(line);
    let at = 0;
    const sizes = splitAsk(open.length);
    for (const [i, size] of sizes.entries()) { say([`question: ${i + 1} of ${sizes.length}`, ...open.slice(at, at + size).map(quoteWord)].join(' | ')); at += size; }
    return null;
}

// A written free text: one line, no control character.
export const tidy = (text: string): string => text.replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g, '').replace(/\s+/g, ' ').trim();
// The mode and the commit answer as the run holds them, each only where there is something to say. A capture commits nothing.
export function sayAnswers(run: Run): void
{
    if (run.mode) say(`mode: ${run.mode} - "${run.modeSaid}"`);
    if (run.skill === 'loop') say(`commit: ${run.commit ? `${run.commitFrom} ${run.commit}` : run.typedCommit || run.units.length > 1 ? 'ask' : 'none'}`);
}
export function sayRun(run: Run, notes: readonly string[]): void
{
    say(`run: ${run.id}`);
    for (const note of notes) say(note);
    sayAnswers(run);
    say(`opening: ${run.opened ? 'done' : 'due'}`);
}
// Without its file a run goes on from the list in the chat: no later call can know what this one could not store.
export const fileNote = (why: string): string => `note: the run file ${why}: go on from the list in this chat, call no next, set, resume or release for this run, and end it at a compaction`;
export const notWritten = (why: string): string => fileNote(`was not written (${why})`);
export const nameOf = (u: Unit): string => `${u.project || '.'} ${SHORT[u.part]}`;
export function openOf(run: Run): string
{
    const open = run.units.filter((u) => u.state === 'open').map(nameOf);
    return open.length ? `${open.join(', ')} ${open.length > 1 ? 'are' : 'is'} open` : 'no unit is open';
}
// A unit whose folder is gone cannot run. The count of them, for the caller to store.
export function markGone(run: Run): number
{
    const gone = run.units.filter((u) => u.state === 'open' && !fs.existsSync(u.root));
    for (const unit of gone) { unit.state = 'blocked'; unit.note = 'the project folder is gone'; }
    return gone.length;
}
export function sayState(run: Run, every: boolean, ended = false): void
{
    const open = run.units.filter((u) => u.state === 'open').sort((a, b) => Number(b.first ?? false) - Number(a.first ?? false));
    for (const unit of every ? open : open.slice(0, 1)) say(unitLine(unit, run));
    if (!open.length) say('done');
    say(`left: ${open.length}`);
    // The units an earlier session ended have no report in this one, so the last call hands their notes to the close.
    for (const u of ended || !open.length ? run.units : []) if (u.state === 'done' || u.state === 'skipped') say(`ended: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.state} | ${u.note}`);
    for (const u of run.units) if (u.state === 'blocked') say(`blocked: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.note}`);
}
export const brokenIn = (broken: readonly string[]): string => (broken.length ? ` (${broken.join(', ')} cannot be read)` : '');
// The command alone, since a skill puts this line in its fenced block as it stands. The last typed instruction goes along, but not a yes
// that a later 'leave it uncommitted' answered.
export function handOffLine(run: Run): string
{
    const words = run.commitFrom === 'asked' && run.commit === 'no' ? '' : run.typedCommit;
    return `/${run.skill}-quality resume${words && ` ${words}`}`;
}
