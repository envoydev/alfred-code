// quality-run-units.mts - the workspace around the folder the command was typed in: its roots, the ids of its projects and the
// project ask. It reads files, asks git for a root's own files, and writes nothing to disk. An engine (HOOK_ENGINES).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layout from './layout.mts';
import { wsDir, wsRead } from './layout-chain.mts';
import { covered, low } from './workspace-file.mts';
import { SHORT, pathsOf, quoteWord, statusLine, type ArgsRead, type Joined, type Place, type Skill } from './quality-args.mts';
import { GIT_TIMEOUT_MS, MAX_ASKED, MAX_DEPTH, MAX_OPTIONS, OWN_FILES_WORDS } from './quality-run-constants.mts';
import { refuse, say } from './quality-run-output.mts';
import type { Here } from './quality-run-types.mts';

// Whether a path key is another one, or lies in it.
export const lies = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(`${outer}/`);
export const dirOf = (root: string, project: string): string => path.join(root, ...project.split('/').filter(Boolean));

// The options of each question of the project ask: 2 to MAX_OPTIONS each, as even as they go.
export function splitAsk(count: number): number[]
{
    const questions = Math.ceil(count / MAX_OPTIONS);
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
            if (depth < MAX_DEPTH) walk(below, inc, depth + 1);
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
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return 'outside';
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
const ownFiles = (here: Here): string[] => (spawnSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--', '.', ...leaveOut(here, '').map((p) => `:(exclude,literal)${p}`)],
    { cwd: here.root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).stdout ? [`own: ${OWN_FILES_WORDS}`] : []);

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
