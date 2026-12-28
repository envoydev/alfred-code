// quality-run-store.mts - the state file of a quality run, `<data root>/state/quality-runs/<run id>.json`: read, write, sweep, and
// whether another session still works on it. An engine (HOOK_ENGINES): it and its parts import the layout alone, never the prelude.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from './layout.mts';
import type { Skill } from './quality-args.mts';
import { LIVE_MINUTES, LOCK_FILE, RUN_FILE, SWEEP_MS } from './quality-run-constants.mts';
import { clearGuard, ended } from './quality-run-lock.mts';
import type { Run, Stamp } from './quality-run-types.mts';

export const runsDir = (root: string): string => path.dirname(layout.statePath(root, 'quality-runs', 'x.json'));
// The one lock of a workspace's run files, in the data of its outermost root.
export const lockFile = (root: string): string => path.join(runsDir(root), LOCK_FILE);
export const newRunId = (now: Date): string => `${now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;
export const sessionId = (env: NodeJS.ProcessEnv = process.env): string => (/^[A-Za-z0-9-]+$/.test(env.CLAUDE_CODE_SESSION_ID ?? '') ? String(env.CLAUDE_CODE_SESSION_ID) : '');

export const isRunId = (id: string): boolean => RUN_FILE.test(`${id}.json`);
const texts = (...values: unknown[]): boolean => values.every((v) => typeof v === 'string');
const listOfText = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((v) => typeof v === 'string'));
// Every field a reader uses, checked; more fields than these (a newer version's) are read past.
const isRun = (value: unknown, id: string): value is Run =>
{
    const run = value as Partial<Run> | null;
    return Boolean(run && run.id === id && texts(run.at, run.root, run.session, run.transcript) && (run.skill === 'capture' || run.skill === 'loop')
        && (run.takers === undefined || (Array.isArray(run.takers) && run.takers.every((t) => t && texts(t.session, t.at))))
        && Array.isArray(run.units) && run.units.every((u) => u && typeof u.n === 'number' && texts(u.root, u.project, u.part, u.state) && listOfText(u.leave) && listOfText(u.answers)));
};
// The run's root is where its file lies: a root that was renamed or moved takes its units along. Where the root it was planned
// under still stands elsewhere and keeps its runs in this same folder (a data folder two projects share), the run stays that
// root's: `root` then differs from the one asked.
export function readRun(root: string, id: string): Run | null
{
    if (!isRunId(id)) return null;
    try
    {
        const run: unknown = JSON.parse(fs.readFileSync(path.join(runsDir(root), `${id}.json`), 'utf8'));
        if (!isRun(run, id)) return null;
        if (typeof run.home === 'string' && layout.pathKey(run.home) !== layout.pathKey(root) && fs.existsSync(run.home)
            && layout.pathKey(runsDir(run.home)) === layout.pathKey(runsDir(root)))
        {
            run.root = run.home;
            return run;
        }
        run.home = root;
        if (run.root !== root) for (const unit of run.units) unit.root = path.join(root, path.relative(run.root, unit.root));
        run.root = root;
        return run;
    }
    catch { return null; }
}
// Which of two takings came later: by their numbers, and by their times where a file has none.
export const later = (a: Stamp, b: Stamp): number => (a.n && b.n ? a.n - b.n : 0) || a.at.localeCompare(b.at);
export const stampOf = (run: Run): Stamp => run.takers?.at(-1) ?? { at: run.at };
export const nextTaken = (runs: readonly Run[]): number => Math.max(0, ...runs.flatMap((run) => (run.takers ?? []).map((t) => Number(t.n) || 0))) + 1;
// `unread`: why the folder cannot be listed. Only a folder that is not there holds no run.
export function runsOf(root: string): { runs: Run[]; broken: string[]; unread: string }
{
    let names: string[] = [];
    let unread = '';
    try { names = fs.readdirSync(runsDir(root)).filter((name) => RUN_FILE.test(name)).sort().reverse(); }
    catch (err) { const { code } = err as NodeJS.ErrnoException; if (code !== 'ENOENT') unread = code ?? 'unknown error'; }
    const read = names.map((name) => ({ name, run: readRun(root, name.slice(0, -5)) }));
    return { runs: read.flatMap((r) => (r.run ? [r.run] : [])).sort((a, b) => later(stampOf(b), stampOf(a))), broken: read.filter((r) => !r.run).map((r) => r.name), unread };
}
// The run a refusal named to a session: its `resume anyway` takes that one.
const refusedFile = (root: string, me: string): string => path.join(runsDir(root), `${me}.refused`);
export function markRefused(root: string, me: string, id: string): void
{
    if (!me) return;
    try { fs.mkdirSync(runsDir(root), { recursive: true }); fs.writeFileSync(refusedFile(root, me), id); } catch { /* `resume anyway` then picks by the run files alone */ }
}
export function refusedOf(root: string, me: string): string
{
    if (!me) return '';
    try { const id = fs.readFileSync(refusedFile(root, me), 'utf8').trim(); return isRunId(id) ? id : ''; } catch { return ''; }
}
export function clearRefused(root: string, me: string): void { if (me) try { fs.rmSync(refusedFile(root, me), { force: true }); } catch { /* the sweep takes it */ } }
// '' when the file stands; else why it does not. Written beside and renamed, so a reader never sees half a file.
export function writeRun(root: string, run: Run, note: (line: string) => void = () => {}): string
{
    const file = path.join(runsDir(root), `${run.id}.json`);
    const temp = `${file}.${process.pid}.tmp`;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(temp, `${JSON.stringify(run, null, 2)}\n`); fs.renameSync(temp, file); }
    catch (err) { try { fs.rmSync(temp, { force: true }); } catch { /* nothing was written */ } return (err as Error).message; }
    point(root, run, note);
    return '';
}
const unseen = new Set<string>();
// A unit reached through a link is also named in the data of its real folder: a session there reads no run file of this root.
// The run file stands whether or not this can be written, so a failure is one note a call and no error.
function point(root: string, run: Run, note: (line: string) => void): void
{
    for (const unit of run.units)
    {
        const real = layout.realpathOrSelf(unit.root);
        if (real === unit.root || runsDir(real) === runsDir(root)) continue;
        try
        {
            fs.mkdirSync(runsDir(real), { recursive: true });
            fs.writeFileSync(path.join(runsDir(real), `${run.id}.at`), root);
        }
        catch (err)
        {
            if (unseen.has(real)) continue;
            unseen.add(real);
            note(`note: a session in ${real} cannot see this run (${(err as NodeJS.ErrnoException).code || (err as Error).message})`);
        }
    }
}
// The runs of other roots that name this folder so. One whose file is gone or cannot be read says nothing here: its root holds it.
export function pointedAt(folder: string): Run[]
{
    let names: string[] = [];
    try { names = fs.readdirSync(runsDir(folder)).filter((name) => name.endsWith('.at')); } catch { return []; }
    return names.flatMap((name) =>
    {
        try { const run = readRun(fs.readFileSync(path.join(runsDir(folder), name), 'utf8'), name.slice(0, -3)); return run ? [run] : []; }
        catch { return []; }
    });
}
// '' where the folder of the run files takes a write, else why it does not. The run's own file is not touched.
export function unwritable(root: string): string
{
    const probe = path.join(runsDir(root), `${process.pid}.tmp`);
    try { fs.mkdirSync(runsDir(root), { recursive: true }); fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true }); return ''; }
    catch (err) { return (err as Error).message; }
}
export function dropRun(root: string, id: string): void { try { fs.rmSync(path.join(runsDir(root), `${id}.json`), { force: true }); } catch { /* the sweep takes it */ } }
export const unfinished = (run: Run): boolean => run.units.some((u) => u.state === 'open');
// When `me` last took the run; null where it never did.
const takenAt = (run: Run, me: string): Stamp | null => (me ? run.takers?.findLast((t) => t.session === me) ?? (run.session === me ? { at: run.at } : null) : null);
const newestFor = (me: string) => (a: Run, b: Run): number => later(takenAt(b, me) ?? { at: '' }, takenAt(a, me) ?? { at: '' });
// The run this session took last, for `resume --own`: finished or not, and one that another session has taken since.
export const lastOf = (root: string, skill: Skill, me: string): Run | null => runsOf(root).runs.filter((run) => run.skill === skill && takenAt(run, me))
    .sort((a, b) => Number(b.root === root) - Number(a.root === root) || newestFor(me)(a, b))[0] ?? null;
// The run a typed `resume` goes on with: this session's own open one, then the newest one handed off, then the newest one whose session
// is dead, then the newest live one, which `resume` refuses without 'anyway'. The hooks take the same one, so they read the types of the
// run that goes on.
export function runToResume(root: string, skill: Skill, me: string, now = Date.now()): Run | null
{
    const open = runsOf(root).runs.filter((run) => run.root === root && run.skill === skill && unfinished(run));
    return open.filter((run) => me && run.session === me).sort(newestFor(me))[0] ?? open.find((run) => run.released) ?? open.find((run) => !isLive(run, now)) ?? open[0] ?? null;
}
// The types that run still has to do, for the hooks; null where no run can be read, and the caller takes every type. `anyway` is a
// typed `resume anyway`, which takes the run a refusal named.
export function openParts(root: string, skill: Skill, me: string, anyway = false): string[] | null
{
    const named = anyway ? readRun(root, refusedOf(root, me)) : null;
    const run = named && named.root === root && named.skill === skill && unfinished(named) ? named : runToResume(root, skill, me);
    return run ? [...new Set(run.units.filter((u) => u.state === 'open').map((u) => u.part))] : null;
}
// The transcript a session writes, found by its id under the account folder; '' where there is none.
export function transcriptOf(sid: string, env: NodeJS.ProcessEnv = process.env): string
{
    if (!sid) return '';
    const dir = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
    let folders: string[] = [];
    try { folders = fs.readdirSync(dir); } catch { return ''; }
    return folders.map((name) => path.join(dir, name, `${sid}.jsonl`)).find((file) => fs.existsSync(file)) ?? '';
}
// Minutes since the run's session wrote its transcript; null where that cannot be read.
export function lastWrite(run: Run, now: number): number | null
{
    try { return Math.max(0, Math.floor((now - fs.statSync(run.transcript).mtimeMs) / 60000)); } catch { return null; }
}
export function isLive(run: Run, now: number): boolean
{
    if (run.released) return false;
    const minutes = lastWrite(run, now);
    return minutes === null || minutes < LIVE_MINUTES;
}
// A unit whose folder is gone cannot run. The count of them, for the caller to store.
export function markGone(run: Run): number
{
    const gone = run.units.filter((u) => u.state === 'open' && !fs.existsSync(u.root));
    for (const unit of gone) { unit.state = 'blocked'; unit.note = 'the project folder is gone'; }
    return gone.length;
}
export function sweep(root: string, now: number): void
{
    let names: string[] = [];
    try { names = fs.readdirSync(runsDir(root)); } catch { return; }
    for (const name of names)
    {
        const file = path.join(runsDir(root), name);
        if (name === `${LOCK_FILE}.break`) { clearGuard(file); continue; }
        // A half-written file names the process that wrote it: with that one gone, nobody finishes it.
        const writer = Number(/(?:^|\.)(\d+)(?:-[0-9a-f]+)?\.tmp$/.exec(name)?.[1] ?? 0);
        try { if ((writer > 0 && ended(writer)) || ((RUN_FILE.test(name) || /\.(?:tmp|refused|at)$/.test(name)) && now - fs.statSync(file).mtimeMs > SWEEP_MS)) fs.rmSync(file, { force: true }); } catch { /* left for the next plan */ }
    }
}
