// quality-run-proof.mts - what the commit gate reads of the loop runs a session took: each unit, when the verdict the run file holds for
// it was recorded, and the files that verdict covers. A printed line records nothing: `set <run id> <n> --verdict` does. It reads run
// files alone and writes none.
import path from 'node:path';
import * as layout from './layout.mts';
import { wordsOf } from './quality-args.mts';
import { TESTS_PART, TEST_PATH } from './quality-run-constants.mts';
import { tidy, verdictAsk } from './quality-run-output.mts';
import { runsOf } from './quality-run-store.mts';
import type { Proven, Run, Taken, Unit } from './quality-run-types.mts';
import { hereOf } from './quality-run-units.mts';
import { inWork } from './quality-run-verdict.mts';

const lies = (file: string, dir: string): boolean => { const at = layout.pathKey(file); const top = layout.pathKey(dir); return at === top || at.startsWith(top.endsWith('/') ? top : `${top}/`); };
const fold = (text: string): string => (process.platform === 'darwin' || process.platform === 'win32' ? text.toLowerCase() : text);
// A target word is a path, or a glob as `plan` takes one: it covers the path it names, and what lies in it.
function targets(root: string, word: string): (file: string) => boolean
{
    const named = path.resolve(root, word);
    const pattern = fold(path.relative(root, named).split(path.sep).join('/'));
    return (file) =>
    {
        if (lies(file, named)) return true;
        const names = fold(path.relative(root, file).split(path.sep).join('/')).split('/');
        return /[*?[{]/.test(pattern) && names.some((_, i) => path.posix.matchesGlob(names.slice(0, i + 1).join('/'), pattern));
    };
}

// Its folder, less what it leaves to other projects. A tests unit covers the test files in it; another covers the run's target where it
// has one, and the test files its own fixes wrote.
function filesOf(run: Run, u: Unit): Pick<Proven, 'under' | 'covers'>
{
    const under = (file: string): boolean => lies(file, u.root) && !(u.leave ?? []).some((p) => lies(file, path.resolve(u.root, p)));
    const named = wordsOf(run.target).map((word) => targets(u.root, word));
    const test = (file: string): boolean => TEST_PATH.test(path.relative(u.root, file).split(path.sep).join('/'));
    return { under, covers: (file) => under(file) && (test(file) || (u.part !== TESTS_PART && (!named.length || named.some((holds) => holds(file))))) };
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
        return [{ id: run.id, args: run.args, takenAt: Date.parse(run.takers?.[upTo]?.at ?? '') || 0, units: run.units.map(proven) }];
    });
}
// Whether words typed now are the ones a run was planned with.
export const sameWords = (a: string, b: string): boolean => tidy(a) === tidy(b);
