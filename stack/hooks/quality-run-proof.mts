// quality-run-proof.mts - what the commit gate reads of the loop runs a session took: each unit, when the verdict the run file holds for
// it was recorded, and the files that verdict covers. A printed line records nothing: `set <run id> <n> --verdict` does. It reads run
// files alone and writes none.
import path from 'node:path';
import * as layout from './layout.mts';
import { inWork, runsOf, verdictAsk, type Run, type Unit } from './quality-run-store.mts';
import { hereOf, tidy } from './quality-run-units.mts';

// A test file, by its path under the unit's folder: a tests unit reviews these and no product code.
const TEST_PATH = /(?:^|\/)(?:__tests__|__mocks__|__snapshots__|e2e|cypress|tests?|[\w.-]*Tests)\/|\.(?:spec|test|cy|e2e)\.[cm]?[jt]sx?$|_test\.(?:go|py|dart|rb|exs)$|_spec\.rb$|(?:^|\/)(?:test_[^/]*|conftest)\.py$|Tests?\.(?:cs|java|kt|swift)$/;

// `at`: the time of the verdict that counts for this session, 0 where none does. `under`: a file of the unit's folder; `covers`: one its
// verdict reviewed. `ask`: the call that would record a verdict, on the unit in work alone.
export interface Proven { root: string; part: string; at: number; ask: string; under: (file: string) => boolean; covers: (file: string) => boolean }
export interface Taken { id: string; args: string; units: Proven[] }

const lies = (file: string, dir: string): boolean => { const at = layout.pathKey(file); const top = layout.pathKey(dir); return at === top || at.startsWith(top.endsWith('/') ? top : `${top}/`); };

// Its folder, less what it leaves to other projects. A tests unit covers the test files in it; another covers the run's target where it
// has one, and the test files its own fixes wrote.
function filesOf(run: Run, u: Unit): Pick<Proven, 'under' | 'covers'>
{
    const under = (file: string): boolean => lies(file, u.root) && !(u.leave ?? []).some((p) => lies(file, path.resolve(u.root, p)));
    const targets = run.target.split(' ').filter(Boolean).map((word) => path.resolve(u.root, word));
    const test = (file: string): boolean => TEST_PATH.test(path.relative(u.root, file).split(path.sep).join('/'));
    return { under, covers: (file) => under(file) && (test(file) || (u.part !== 'test-coverage-quality' && (!targets.length || targets.some((t) => lies(file, t))))) };
}

// The loop runs `me` took. A verdict counts where this session recorded it, or one that had the run before it did: on a done unit, and
// on the unit in work of a run that was not handed off.
export function takenRuns(cwd: string, me: string): Taken[]
{
    if (!me) return [];
    return hereOf(cwd).folders.flatMap((dir) => runsOf(dir).runs).filter((run) => run.skill === 'loop').flatMap((run) =>
    {
        const takers = (run.takers ?? []).map((t) => t.session);
        const upTo = takers.lastIndexOf(me);
        if (upTo < 0) return [];
        const now = inWork(run.units);
        const proven = (u: Unit): Proven =>
        {
            const open = u === now && !run.released;
            const counts = (u.state === 'done' || (u.state === 'open' && open)) && Boolean(u.verdict) && takers.slice(0, upTo + 1).includes(u.verdictBy ?? '');
            const ask = open && !u.verdict && (u.baseline || u.round) ? verdictAsk(run, u.n) : '';
            return { root: u.root, part: u.part, at: counts ? Date.parse(u.verdictAt ?? '') || 0 : 0, ask, ...filesOf(run, u) };
        };
        return [{ id: run.id, args: run.args, units: run.units.map(proven) }];
    });
}
// Whether words typed now are the ones a run was planned with.
export const sameWords = (a: string, b: string): boolean => tidy(a) === tidy(b);
