// quality-run-store.mts - the state file of a quality run, `<data root>/state/quality-runs/<run id>.json`: read, write, sweep, and
// whether another session still works on it. An engine (HOOK_ENGINES): it imports the layout alone, never the prelude.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from './layout.mts';
import type { Skill } from './quality-args.mts';

export type UnitState = 'open' | 'done' | 'blocked' | 'skipped';
export interface Unit { n: number; project: string; root: string; part: string; id: string; state: UnitState; note: string; baseline: string; round: number; leave?: string[]; answers?: string[]; first?: boolean }
export interface Run
{
    id: string; at: string; skill: Skill; root: string; args: string; target: string; staged: boolean;
    // `commit` is the answer of the session that owns the run; `typedCommit` the last instruction typed for the run, which only a newer
    // one replaces. It is text for the hand-off line and opens no commit.
    mode: string; modeSaid: string; commit: '' | 'yes' | 'no'; commitFrom: '' | 'typed' | 'asked'; typedCommit: string;
    // `opened`: every question of the opening ask is answered. A stored mode is no such sign, since a person can type one with the command.
    opened: boolean;
    session: string; transcript: string; released: string; units: Unit[];
    // Each session that took the run, by `plan` or `resume`: the run a session took last is the one it works on.
    takers: { session: string; at: string }[];
}
// A second session may take a run after 120 minutes with no write. The longest silent stretch with a command running, over this repo's own
// session transcripts on 2026-12-23, was 59.8 minutes. A question left unanswered can be silent for hours: the run is then taken, and the
// first session's next `set` is refused.
const LIVE_MINUTES = 120;
const SWEEP_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_FILE = /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/;

export const runsDir = (root: string): string => path.dirname(layout.statePath(root, 'quality-runs', 'x.json'));
export const newRunId = (now: Date): string => `${now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${crypto.randomBytes(2).toString('hex')}`;
export const sessionId = (env: NodeJS.ProcessEnv = process.env): string => (/^[A-Za-z0-9-]+$/.test(env.CLAUDE_CODE_SESSION_ID ?? '') ? String(env.CLAUDE_CODE_SESSION_ID) : '');

export const isRunId = (id: string): boolean => RUN_FILE.test(`${id}.json`);
const isRun = (value: unknown): value is Run =>
{
    const run = value as Partial<Run> | null;
    return Boolean(run && typeof run.id === 'string' && typeof run.session === 'string' && typeof run.transcript === 'string' && (run.skill === 'capture' || run.skill === 'loop')
        && Array.isArray(run.units) && run.units.every((u) => u && typeof u.root === 'string' && typeof u.part === 'string' && typeof u.state === 'string'));
};
export function readRun(root: string, id: string): Run | null
{
    if (!isRunId(id)) return null;
    try { const run: unknown = JSON.parse(fs.readFileSync(path.join(runsDir(root), `${id}.json`), 'utf8')); return isRun(run) ? run : null; }
    catch { return null; }
}
export function runsOf(root: string): { runs: Run[]; broken: string[] }
{
    let names: string[] = [];
    try { names = fs.readdirSync(runsDir(root)).filter((name) => RUN_FILE.test(name)).sort().reverse(); } catch { /* no run here yet */ }
    const read = names.map((name) => ({ name, run: readRun(root, name.slice(0, -5)) }));
    return { runs: read.flatMap((r) => (r.run ? [r.run] : [])).sort((a, b) => String(b.at).localeCompare(String(a.at))), broken: read.filter((r) => !r.run).map((r) => r.name) };
}
// '' when the file stands; else why it does not. Written beside and renamed, so a reader never sees half a file.
export function writeRun(root: string, run: Run): string
{
    const file = path.join(runsDir(root), `${run.id}.json`);
    const temp = `${file}.${process.pid}.tmp`;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(temp, `${JSON.stringify(run, null, 2)}\n`); fs.renameSync(temp, file); return ''; }
    catch (err) { try { fs.rmSync(temp, { force: true }); } catch { /* nothing was written */ } return (err as Error).message; }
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
// When `me` last took the run; '' where it never did.
const takenAt = (run: Run, me: string): string => (me ? run.takers?.findLast((t) => t.session === me)?.at ?? (run.session === me ? run.at : '') : '');
const newestFor = (me: string) => (a: Run, b: Run): number => takenAt(b, me).localeCompare(takenAt(a, me));
// The run this session took last, for `resume --own`: finished or not, and one that another session has taken since.
export const lastOf = (root: string, skill: Skill, me: string): Run | null => runsOf(root).runs.filter((run) => run.skill === skill && takenAt(run, me)).sort(newestFor(me))[0] ?? null;
// The run a typed `resume` goes on with: this session's own open one, then the newest one handed off, then the newest one whose session
// is dead, then the newest live one, which `resume` refuses without 'anyway'. The hooks take the same one, so they read the types of the
// run that goes on.
export function runToResume(root: string, skill: Skill, me: string, now = Date.now()): Run | null
{
    const open = runsOf(root).runs.filter((run) => run.skill === skill && unfinished(run));
    return open.filter((run) => me && run.session === me).sort(newestFor(me))[0] ?? open.find((run) => run.released) ?? open.find((run) => !isLive(run, now)) ?? open[0] ?? null;
}
// The types that run still has to do, for the hooks; null where no run can be read, and the caller takes every type.
export function openParts(root: string, skill: Skill, me: string): string[] | null
{
    const run = runToResume(root, skill, me);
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
        try { if ((RUN_FILE.test(name) || name.endsWith('.tmp')) && now - fs.statSync(file).mtimeMs > SWEEP_MS) fs.rmSync(file, { force: true }); } catch { /* left for the next plan */ }
    }
}
