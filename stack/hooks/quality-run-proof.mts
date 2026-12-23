// quality-run-proof.mts - what the commit gate reads of the loop runs a session took: each unit, and when the verdict the run file holds
// for it was recorded. A printed line records nothing: `set <run id> <n> --verdict` does. It reads run files alone and writes none.
import { fileURLToPath } from 'node:url';
import { quoteWord } from './quality-args.mts';
import { inWork, runsOf, type Unit } from './quality-run-store.mts';
import { hereOf, tidy } from './quality-run-units.mts';

const ENTRY_FILE = fileURLToPath(new URL('./quality-run.js', import.meta.url));

// `at`: the time of the verdict that counts for this session, 0 where none does. `ask`: the call that would record one, on the unit in
// work alone.
export interface Proven { root: string; part: string; at: number; ask: string }
export interface Taken { id: string; args: string; root: string; units: Proven[] }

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
            const ask = open && !u.verdict && (u.baseline || u.round) ? `node ${quoteWord(ENTRY_FILE)} set ${run.id} ${u.n} --verdict <SATISFIED|PLATEAU|CAPPED>` : '';
            return { root: u.root, part: u.part, at: counts ? Date.parse(u.verdictAt ?? '') || 0 : 0, ask };
        };
        return [{ id: run.id, args: run.args, root: run.root, units: run.units.map(proven) }];
    });
}
// Whether words typed now are the ones a run was planned with.
export const sameWords = (a: string, b: string): boolean => tidy(a) === tidy(b);
