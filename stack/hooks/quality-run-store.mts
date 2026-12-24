// quality-run-store.mts - the state file of a quality run, `<data root>/state/quality-runs/<run id>.json`: read, write, sweep, and
// whether another session still works on it. An engine (HOOK_ENGINES): it imports the layout alone, never the prelude.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
import type { Skill } from './quality-args.mts';

export type UnitState = 'open' | 'done' | 'blocked' | 'skipped';
export interface Unit { n: number; project: string; root: string; part: string; id: string; state: UnitState; note: string; baseline: string; round: number; leave?: string[]; answers?: string[]; first?: boolean; verdict?: string; verdictAt?: string; verdictBy?: string }
// The unit in work: the first open one, a runner that goes first before the rest.
export const inWork = (units: readonly Unit[]): Unit | undefined => [...units].sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first))).find((u) => u.state === 'open');
// A unit's verdict is the record the commit gate reads. It is of the work as it stood, so a new start takes it away.
export const VERDICTS: readonly string[] = ['SATISFIED', 'PLATEAU', 'CAPPED'];
export const unsaid = (unit: Unit): void => { delete unit.verdict; delete unit.verdictAt; delete unit.verdictBy; };
const ENTRY_FILE = fileURLToPath(new URL('./quality-run.js', import.meta.url));
export const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;
// A `set` on a unit as one command that runs as printed from any folder.
const setCall = (run: Run, n: number): string => `cd ${quoted(run.root)} && node ${quoted(ENTRY_FILE)} set ${run.id} ${n}`;
// The word the report gives goes behind it: no placeholder, which a shell reads as a redirect.
export const verdictAsk = (run: Run, n: number): string => `${setCall(run, n)} --verdict followed by the word its report gives: ${VERDICTS.join(', ').replace(/, (?=[^,]+$)/, ' or ')}`;
// Records it on the unit in work of a loop that has started; returns why not, '' where it did. One verdict for one start: a second would
// move the time the commit gate judges the edits by.
export function recordVerdict(run: Run, unit: Unit, word: string): string
{
    if (run.skill !== 'loop') return '--verdict is a loop\'s: a capture run has none';
    if (!VERDICTS.includes(word)) return `--verdict takes ${VERDICTS.join(', ').replace(/, (?=[^,]+$)/, ' or ')}`;
    if (unit.state !== 'open') return `unit ${unit.n} is ${unit.state}: a verdict is recorded on the unit in work`;
    if (unit !== inWork(run.units)) return `unit ${unit.n} is not the unit in work: unit ${inWork(run.units)?.n} is`;
    if (!unit.baseline && !unit.round) return `unit ${unit.n} has not started: set --baseline or --round first`;
    if (unit.verdict) return `unit ${unit.n} has its verdict (${unit.verdict}) already: a new round takes it away - ${setCall(run, unit.n)} --round ${Math.max(unit.round, 1)}`;
    Object.assign(unit, { verdict: word, verdictAt: new Date().toISOString(), verdictBy: run.session });
    return '';
}
export interface Run
{
    id: string; at: string; skill: Skill; root: string; args: string; target: string; staged: boolean;
    // `commit` is the answer of the session that owns the run; `typedCommit` the last instruction typed for the run, which only a newer
    // one replaces. It is text for the hand-off line and opens no commit.
    mode: string; modeSaid: string; commit: '' | 'yes' | 'no'; commitFrom: '' | 'typed' | 'asked'; typedCommit: string;
    // `opened`: every question of the opening ask is answered. A stored mode is no such sign, since a person can type one with the command.
    opened: boolean;
    session: string; transcript: string; released: string; units: Unit[];
    // The root the run was planned under. A file from before this field is read as the reading root's.
    home?: string;
    // Each session that took the run, by `plan` or `resume`: the run a session took last is the one it works on, and of two sessions on
    // one project the later taker keeps it. `n` is one more than the highest number in any run file of the workspace.
    takers: Taker[];
}
export interface Taker { session: string; at: string; n?: number }
export type Stamp = Pick<Taker, 'at' | 'n'>;
// A second session may take a run after 120 minutes with no write. The longest silent stretch with a command running, over this repo's own
// session transcripts on 2026-12-23, was 59.8 minutes. A question left unanswered can be silent for hours: the run is then taken, and the
// first session's next `set` is refused.
export const LIVE_MINUTES = 120;
const LOCK_STALE_MS = 30000;
const GUARD_UNNAMED_MS = 4000;
const AHEAD_MS = 5000;
const START_SLACK_MS = 2000;
const SWEEP_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_FILE = /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/;

export const runsDir = (root: string): string => path.dirname(layout.statePath(root, 'quality-runs', 'x.json'));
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
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const ended = (pid: number): boolean => { try { process.kill(pid, 0); return false; } catch (err) { return (err as NodeJS.ErrnoException).code === 'ESRCH'; } };
// A pid given to another process since: that one started after the file was written. `ps` alone tells a start without a slow shell, so on
// Windows such a pid holds until the file is old.
const startsSeen = new Map<string, { at: number; taken: boolean }>();
function reused(pid: number, written: number): boolean
{
    if (process.platform === 'win32' || Date.now() - written < START_SLACK_MS) return false;
    const key = `${pid}:${written}`;
    const known = startsSeen.get(key);
    // Kept a second, whatever `ps` said: a waiting call judges the lock many times a second.
    if (known && Date.now() - known.at < 1000) return known.taken;
    const keep = (taken: boolean): boolean => { startsSeen.set(key, { at: Date.now(), taken }); return taken; };
    // `etime` is [[days-]hours:]minutes:seconds, the same in every locale.
    const got = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(spawnSync('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000, windowsHide: true }).stdout ?? '');
    if (!got) return keep(false);
    const [days, hours, minutes, seconds] = got.slice(1).map((n) => Number(n ?? 0)) as [number, number, number, number];
    return keep(Date.now() - (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 > written + START_SLACK_MS);
}
// No holder: the process is gone or its pid is another's, or the file is older than any call, or dated ahead of the clock.
const abandoned = (pid: number, written: number): boolean => { const age = Date.now() - written; return (pid > 0 && (ended(pid) || reused(pid, written))) || age > LOCK_STALE_MS || age < -AHEAD_MS; };
// The lock's text where nobody holds it; null where it stands or cannot be read.
function staleLock(file: string): string | null
{
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        return abandoned(Number.parseInt(text, 10), fs.statSync(file).mtimeMs) ? text : null;
    }
    catch { return null; }
}
// The guard of a stale lock goes once the process that made it is gone, which the one file in it names; one with no name yet is given a
// few seconds.
function clearGuard(guard: string): void
{
    try
    {
        const [pid] = fs.readdirSync(guard);
        const written = fs.statSync(guard).mtimeMs;
        const age = Date.now() - written;
        if (pid === undefined ? age <= GUARD_UNNAMED_MS && age >= -AHEAD_MS : !abandoned(Number(pid), written)) return;
        if (pid !== undefined) fs.rmSync(path.join(guard, pid), { force: true });
        fs.rmdirSync(guard);
    }
    catch { /* its owner, or another call, removed it */ }
}
// One call at a time takes a stale lock away. Under its guard the lock is judged again, renamed to a name of its own, checked and only
// then removed, so a lock another call has just made is never taken for the old one.
function breakLock(file: string): void
{
    const guard = `${file}.break`;
    const mine = path.join(guard, String(process.pid));
    try { fs.mkdirSync(guard); }
    catch { return clearGuard(guard); }
    try
    {
        fs.writeFileSync(mine, '');
        const text = staleLock(file);
        if (text === null) return;
        const aside = `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.renameSync(file, aside);
        if (fs.readFileSync(aside, 'utf8') !== text) fs.linkSync(aside, file);
        fs.rmSync(aside, { force: true });
    }
    catch { /* the next round judges what is there */ }
    finally { try { fs.rmSync(mine, { force: true }); fs.rmdirSync(guard); } catch { /* aged out by another call */ } }
}
// One call at a time reads the runs of a workspace, judges them and writes. Where no lock can be made the call runs without one: the
// write that follows fails too and says why, and `claim` still reads the others again after its own write.
export function withLock<T>(root: string, busy: (file: string) => never, work: () => T): T
{
    const file = path.join(runsDir(root), 'claim.lock');
    // The pid says whether the holder lives; the random part parts two calls, so a call removes no lock but its own.
    const token = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`;
    const until = Date.now() + LOCK_STALE_MS + 10000;
    let held = false;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { return work(); }
    while (!held)
    {
        try { fs.writeFileSync(file, token, { flag: 'wx' }); held = true; }
        catch (err)
        {
            const { code } = err as NodeJS.ErrnoException;
            // Windows answers EPERM for a file that another process is removing.
            if (code !== 'EEXIST' && !(code === 'EPERM' && process.platform === 'win32')) break;
            if (staleLock(file) !== null) breakLock(file);
            if (Date.now() > until) busy(file);
            pause(20);
        }
    }
    try { return work(); }
    finally { if (held) try { if (fs.readFileSync(file, 'utf8') === token) fs.rmSync(file, { force: true }); } catch { /* the next call reads it as stale */ } }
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
export function sweep(root: string, now: number): void
{
    let names: string[] = [];
    try { names = fs.readdirSync(runsDir(root)); } catch { return; }
    for (const name of names)
    {
        const file = path.join(runsDir(root), name);
        if (name === 'claim.lock.break') { clearGuard(file); continue; }
        // a half-written file names the process that wrote it: with that one gone, nobody finishes it
        const writer = Number(/(?:^|\.)(\d+)(?:-[0-9a-f]+)?\.tmp$/.exec(name)?.[1] ?? 0);
        try { if ((writer > 0 && ended(writer)) || ((RUN_FILE.test(name) || /\.(?:tmp|refused|at)$/.test(name)) && now - fs.statSync(file).mtimeMs > SWEEP_MS)) fs.rmSync(file, { force: true }); } catch { /* left for the next plan */ }
    }
}
