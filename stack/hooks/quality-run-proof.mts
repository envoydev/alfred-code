// quality-run-proof.mts - what a loop-quality call proves to the commit gate: the units of the run that call planned or took, each with
// whether it counts. It reads run files alone and writes none. A call is matched to its run by this session's takes, never by its words;
// where the match is not sure, it proves nothing.
import { runsOf, type Run, type Unit } from './quality-run-store.mts';
import { hereOf } from './quality-run-units.mts';

export interface Proven { root: string; part: string; counts: boolean }
// The session's loop-quality calls: when each was made (ms, 0 where its row has no time) and the types printed behind any of them.
export interface Calls { at: readonly number[]; lines: readonly string[] }

// The run each call took. With a time on every call, a call's takes are those from it to the next one. Without, the calls and the takes
// pair by order, and only where there are as many of one as of the other.
function runOf(runs: readonly Run[], me: string, at: readonly number[], i: number): Run | null
{
    const takes = runs.flatMap((run) => (run.takers ?? []).filter((t) => t.session === me).map((t) => ({ run, n: Number(t.n) || 0, at: Date.parse(t.at) })))
        .sort((a, b) => a.n - b.n || a.at - b.at);
    if (!at.every(Boolean)) return takes.length === at.length ? takes[i]?.run ?? null : null;
    const from = at[i] as number;
    const to = at[i + 1] ?? Infinity;
    const behind = [...new Set(takes.filter((t) => t.at >= from && t.at < to).map((t) => t.run))];
    return behind.length === 1 ? behind[0] as Run : null;
}
// A unit counts where the file says it is done, by this session or one that had the run before it. The unit in work counts where this
// session still holds the run, it has started, and its own result line stands behind the call: more lines of its type than this session
// has closed units of that type.
export function provenBy(cwd: string, me: string, calls: Calls, i: number, ended: readonly string[]): Proven[] | null
{
    if (!me || i < 0) return null;
    const runs = hereOf(cwd).folders.flatMap((dir) => runsOf(dir).runs).filter((run) => run.skill === 'loop');
    const run = runOf(runs, me, calls.at, i);
    if (!run) return null;
    const takers = (run.takers ?? []).map((t) => t.session);
    const upTo = takers.lastIndexOf(me);
    const closed = (part: string): number => runs.filter((r) => r.takers?.some((t) => t.session === me))
        .flatMap((r) => r.units).filter((u) => u.part === part && u.state === 'done' && u.by === me).length;
    const inWork = [...run.units].sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first))).find((u) => u.state === 'open');
    const counts = (u: Unit): boolean =>
    {
        if (u.state === 'done') return Boolean(u.by) && takers.slice(0, upTo + 1).includes(u.by as string);
        if (u !== inWork || run.session !== me || run.released || !(u.baseline || u.round) || !ended.includes(u.part)) return false;
        return calls.lines.filter((part) => part === u.part).length > closed(u.part);
    };
    return run.units.map((u) => ({ root: u.root, part: u.part, counts: counts(u) }));
}
