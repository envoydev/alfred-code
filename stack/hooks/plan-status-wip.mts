// The wip route's pure half (stack-auto-run plan, task 4): which paths a failed step's work moves to its wip branch, what the plan's
// other tasks hold of them, and which files a plan card names. The effects - git, the start records, the branch record - are
// plan-status-wip-store.mts, and plan-status-wip-route.mts puts the two together.
import { CARD_PATH_RE, FILES_LINE_RE, NESTED_ITEM_RE, PATH_ESCAPES, PATH_QUOTE_RE, SECRET_NAME_RE } from './plan-status-constants.mts';
import type { Held, MovePlan, PathHashes, Peer, StartRecord, Status, Task, TaskSnap } from './plan-status-model.mts';
import { cardOf } from './plan-status-plan.mts';

// What a start record keeps of each task, and whether a task still reads as it was.
export function snapOf(tasks: Task[]): Record<string, TaskSnap>
{
    const out: Record<string, TaskSnap> = {};
    for (const t of tasks) out[t.id] = { status: t.status, startedAt: t.startedAt, doneAt: t.doneAt };
    return out;
}
const sameSnap = (a: TaskSnap, b: TaskSnap): boolean => a.status === b.status && a.startedAt === b.startedAt && a.doneAt === b.doneAt;

export const isSecretName = (rel: string): boolean => SECRET_NAME_RE.test(rel);

// A path in `now` and not in `start` moves. In both with another hash it moves and is mixed: the task changed text that was
// dirty before it began. In `start` and not in `now` the task cleaned it, which is mixed too and moves nothing. An equal
// hash stays. A moving path another task holds is kept for that task (path -> its id) and neither moves nor is mixed.
export function pathsToMove(start: PathHashes, now: PathHashes, held: Map<string, string>): MovePlan
{
    const move: string[] = [];
    const mixed: string[] = [];
    const kept: Array<[string, string]> = [];
    for (const path of Object.keys(now).sort())
    {
        const had = path in start;
        if (had && start[path] === now[path]) continue;
        const holder = held.get(path);
        if (holder !== undefined) { kept.push([path, holder]); continue; }
        move.push(path);
        if (had) mixed.push(path);
    }
    for (const path of Object.keys(start).sort()) if (!(path in now) && !held.has(path)) mixed.push(path);
    return { move, mixed: mixed.sort(), kept };
}

// A path a card names, as the project spells it: forward slashes, no leading './'. One that is absolute, has a '..' part
// or is empty names nothing in the project.
function cleanPath(word: string): string | null
{
    const slashed = word.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!slashed || slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed) || slashed.split('/').includes('..')) return null;
    return slashed;
}

// The paths of one entry: parted by commas, and what follows the last one is its note.
function entryPaths(item: string): string[]
{
    const out: string[] = [];
    for (let rest = item; ;)
    {
        const m = CARD_PATH_RE.exec(rest);
        if (!m) return out;
        const clean = cleanPath((m[1] ?? m[2] ?? m[3] ?? '').trim());
        if (clean !== null) out.push(clean);
        if (!m[4]) return out;
        rest = rest.slice(m[0].length);
    }
}
// The `- files:` entries of a plan card: one `- files: <path> (create | modify) - why` line each, or a `- files:` line over
// an indented list.
export function cardPaths(card: string | null): string[]
{
    const out: string[] = [];
    let nested = false;
    for (const line of String(card ?? '').replace(/\r/g, '').split('\n'))
    {
        const head = FILES_LINE_RE.exec(line);
        const inline: string = head?.[1] ?? '';
        const listed: string | null = !head && nested ? NESTED_ITEM_RE.exec(line)?.[1] ?? null : null;
        const item: string | null = head ? inline : listed;
        nested = head ? !inline.trim() : nested && listed !== null;
        if (item !== null) out.push(...entryPaths(item));
    }
    return out;
}

// A moving path held by another task: the path is that task's own card path, or a path under a folder it names.
function heldBy(paths: string[], owners: Array<{ id: string; paths: string[] }>): Map<string, string>
{
    const held = new Map<string, string>();
    for (const path of paths)
        for (const owner of owners)
            if (!held.has(path) && owner.paths.some((p) => path === p || path.startsWith(`${p.replace(/\/+$/, '')}/`))) held.set(path, owner.id);
    return held;
}

// One character as a quoted path spells it: octal as git does below 256, `\uXXXX` for a line or paragraph separator.
const escapeOf = (ch: string): string => { const code = ch.charCodeAt(0); return code > 0xff ? `\\u${code.toString(16).padStart(4, '0')}` : `\\${code.toString(8).padStart(3, '0')}`; };
// A path as one line of output: C-quoted, as git quotes it, where it holds a newline, a tab or another control character, a C1 one or a line or paragraph separator (or a
// quote or backslash, so a quoted path is never mistaken for a plain one) - a file name can never end a line and start another.
export function quotePath(path: string): string
{
    if (!PATH_QUOTE_RE.test(path)) return path;
    const body = [...path].map((ch) => PATH_ESCAPES[ch] ?? (PATH_QUOTE_RE.test(ch) ? escapeOf(ch) : ch)).join('');
    return `"${body}"`;
}

// What another task X of the plan holds, when this task T fails; `recordOf` gives X's own start record, `md` the plan's text for
// the cards. T's start record snapshots every task. An X that still reads as
// the snapshot says, and whose own record is no newer than T's (a restart writes a new one, a resume stamps `resumedAt`), did nothing since T began. If it was
// done, failed or blocked then, it holds only a path its work left dirty at T's start, and its card holds nothing: the rest of the
// tree is T's own work. A todo one holds the paths its card names. Every other X that ran - the snapshot differs, it is not in the
// snapshot, or it was dropped since - holds each path it changed since its own start record. An overlapping X with no readable
// record here cannot be told from T, so it is named in `unresolved` and no path is listed. An X that never started is skipped:
// it holds the paths its card names, as a todo task does.
// The times are minute-granular: a restart, a reopen or a resume in T's own start minute reads as quiet.
export function heldPaths(status: Status, md: string, t: Task, now: PathHashes, start: StartRecord, recordOf: (id: string) => StartRecord | null): Held
{
    const owners = new Map<string, string[]>();
    const unresolved: string[] = [];
    const early = new Set<string>();
    const others = status.tasks.filter((x) => x.id !== t.id);
    const peers: Peer[] = others.map((x) => ({ id: x.id, now: { status: x.status, startedAt: x.startedAt, doneAt: x.doneAt }, droppedAt: null }));
    for (const d of status.dropped) if (d.id !== t.id && !others.some((x) => x.id === d.id)) peers.push({ id: d.id, now: null, droppedAt: d.at });
    for (const x of peers)
    {
        const was = start.tasks[x.id];
        const rec = recordOf(x.id);
        // a restart writes a new record, so a task whose record is newer than T's began again since
        const restarted = rec !== null && (rec.at > start.at || (rec.resumedAt !== undefined && rec.resumedAt > start.at));
        // a task dropped before T began is quiet; one dropped since is quiet where it was failed when T began
        const quiet = !restarted && (x.now ? was !== undefined && sameSnap(was, x.now) : x.droppedAt !== null && (x.droppedAt <= start.at || was?.status === 'failed'));
        if (quiet && was?.status === 'todo') continue;
        if (quiet) early.add(x.id);
        else if (!(x.now ? x.now.startedAt !== null : rec !== null || (was !== undefined && was.status !== 'todo'))) continue;
        else if (!rec) { unresolved.push(x.id); continue; }
        if (!rec) continue;
        const paths = quiet ? Object.keys(start.dirty).filter((p) => p in now && rec.dirty[p] !== start.dirty[p]) : Object.keys(now).filter((p) => rec.dirty[p] !== now[p]);
        for (const p of paths) owners.set(p, [...(owners.get(p) ?? []), x.id]);
    }
    const held = new Map<string, string>();
    for (const [p, ids] of owners) held.set(p, ids.join(', '));
    const cards = others.filter((x) => !early.has(x.id)).map((x) => ({ id: x.id, paths: cardPaths(x.card ?? cardOf(md, x.id)) }));
    for (const [p, id] of heldBy(Object.keys(now), cards)) if (!held.has(p)) held.set(p, id);
    return { held, unresolved };
}
