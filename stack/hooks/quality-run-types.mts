// quality-run-types.mts - the shapes the parts of quality-run.js share. Its run file is `Run`, written as JSON.
import type { Place, Skill } from './quality-args.mts';

export type UnitState = 'open' | 'done' | 'blocked' | 'skipped';
export interface Unit
{
    n: number; project: string; root: string; part: string; id: string; state: UnitState; note: string; baseline: string; round: number;
    // `leave`: the joined folders it keeps out of. `first`: the test runner of its project, before the other units.
    leave?: string[]; answers?: string[]; first?: boolean;
    verdict?: string; verdictAt?: string; verdictBy?: string;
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
interface Taker { session: string; at: string; n?: number }
export type Stamp = Pick<Taker, 'at' | 'n'>;

// `outer` is the outermost root, where the lock of the run files lies; `folders` is each folder of that workspace that can hold one.
export interface Here { root: string; top: string; outer: string; folders: string[]; place: Place }
export interface Holds { held: string; by: Run | null; notes: string[] }
// A unit as a line shows it: one of a run, or one `unit` asks for with no run behind it.
export type Line = Pick<Unit, 'project' | 'root' | 'part' | 'id'> & Partial<Unit>;
export interface LineRun { skill: Skill; root: string; target: string; staged: boolean; units: readonly Line[] }

// `at`: the time of the verdict that counts for this session, 0 where none does. `under`: a file of the unit's folder; `covers`: one its
// verdict reviewed. `ask`: the call that would record a verdict, on the unit in work alone.
export interface Proven { root: string; part: string; at: number; ask: string; under: (file: string) => boolean; covers: (file: string) => boolean }
// `takenAt`: when this session last took the run.
export interface Taken { id: string; args: string; takenAt: number; units: Proven[] }
