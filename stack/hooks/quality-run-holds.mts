// quality-run-holds.mts - which other session holds a project. What cannot be read counts as held. It writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { LIVE_MINUTES } from './quality-run-constants.mts';
import { isLive, lastWrite, later, pointedAt, runsDir, runsOf, stampOf, unfinished } from './quality-run-store.mts';
import type { Here, Holds, Run, Stamp, Unit } from './quality-run-types.mts';
import { dirOf, lies } from './quality-run-units.mts';

// A unit holds its folder and what lies in it, but not what it leaves out: the root's own code ('.') leaves out the joined projects.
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
