// guard-protected-force-push-head.mts - the branch a push's words and HEAD name when it runs, after every switch before it in the command.
// Logic alone: what it asks git and the disk comes in as `repo`.
import { ALL_PASSED, CURRENT_BRANCH, CURRENT_SUB, MAY_SKIP, PROTECTED, REBASE_VALUE, SPELLINGS_MAX, SWITCH_NEW } from './guard-protected-force-push-constants.mts';
import { unquote } from './guard-protected-force-push-refs.mts';
import type { Cursor, GitCall, GitRead, HeadState, RepoReads, SwitchTarget } from './guard-protected-force-push-types.mts';

// The branch checked out where the SHELL stands at `at` - a substitution runs there, never in a push's `-C` checkout
// (review 20, F2: `BR=$(git branch --show-current) && cd ../other && git push -f origin "$BR"` read the other checkout).
// Past a checkout the replay cannot read it is unknown, as in 3.8.0 (review 21, F1: `for b in feat-a feat-b; do git
// checkout "$b" && git push --force-with-lease origin "$(git branch --show-current)"; done` on main read main).
function shellHeadAt(read: GitRead, at: number, repo: RepoReads): string | null
{
    const here = { at, dirs: [] };
    const st = headStateAt(read, here, read.callDir(here), repo);
    return st && !st.unsure && st.name && !st.name.includes('$') ? st.name : null;
}
// A branch held in a variable (review 16: `b=main; git push -f origin "$b"` passed): the binding that runs last before the
// use, when it is a LITERAL, is read as its value; one that asks git for the branch checked out, as the branch checked out
// where it was assigned (review 17, 4: a `git checkout "$BR"` back to it reads no branch). Anything else - a loop or `read`
// name, a value any other substitution computes, a binding that runs after the use (review 19, F3: a carried checkout read
// back to a later one) - stays unread and passes, as in 3.8.0: reviews 17-19 each found new false blocks in reading loop
// words, so a loop over branches is a stated ceiling. Each variable in the word is read (`$B:$B`).
function heldValues(read: GitRead, call: { at: number }, name: string, repo: RepoReads): string[] | null
{
    const ev = read.vars.eventOf(name, call.at);
    if (!ev || ev.bound || read.orderOf(ev.at, call.at) >= 0)
    {
        return null;
    }
    const lit = read.vars.literalOf(name, call.at);
    if (lit !== null)
    {
        return [lit];
    }
    if (!CURRENT_BRANCH.test(String(ev.raw)))
    {
        return null;
    }
    const head = shellHeadAt(read, ev.at, repo);
    return head ? [head] : null;
}
/**
 * Reads a pushed word as every ref it can name.
 * @param read - The command as the shared reader read it.
 * @param call - The git call the word stands in.
 * @param dir - The folder that call runs in.
 * @param repo - The reads of the checkouts.
 * @returns For one word: the word itself, and each spelling its variables and substitutions give.
 */
export function heldRefs(read: GitRead, call: { at: number }, dir: string, repo: RepoReads): (raw: unknown) => string[]
{
    const held: Map<string, string[] | null> = new Map();
    const valuesOf = (name: string) =>
    {
        if (!held.has(name))
        {
            held.set(name, heldValues(read, call, name, repo));
        }
        return held.get(name);
    };
    return (raw: unknown) =>
    {
        // the same substitution written into the push itself (`git push -f origin "$(git branch --show-current)"` on main
        // passed - a side note to review 16) is HEAD as the push runs
        const word = String(raw).replace(CURRENT_SUB, (m) =>
        {
            const name = shellHeadAt(read, call.at, repo);
            return name === null ? m : repo.checkoutOf(read.callDir({ at: call.at, dirs: [] })) === repo.checkoutOf(dir) ? 'HEAD' : name;
        });
        const vs = read.vars ? [...word.matchAll(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g)] : [];
        if (!vs.length)
        {
            return [word];
        }
        let outs = [''];
        let last = 0;
        for (const v of vs)
        {
            const vals = valuesOf(((v[1] || v[2]) as string));
            const opts = vals && vals.length ? vals : [v[0]];
            const next: string[] = [];
            for (const o of outs)
            {
                for (const x of opts)
                {
                    if (next.length < SPELLINGS_MAX)
                    {
                        next.push(o + word.slice(last, v.index) + x);
                    }
                }
            }
            outs = next;
            last = v.index + v[0].length;
        }
        outs = outs.map(o => o + word.slice(last));
        return outs.includes(word) ? outs : [word, ...outs];
    };
}

// ---- the branch HEAD names when the push runs (audit 2026-10-30 HK-12) ----------------------------------------------
// HEAD was read before the command ran, so on `feature` a `git switch main && git push --force` (or `git checkout main;
// git push -f origin HEAD`) named the feature branch and passed. Each `git switch` / `git checkout` that runs before the
// push in the same checkout moves it: the push names the last branch switched to. A path checkout moves nothing (`git
// checkout main -- a.txt`, `git checkout main a.txt`), nor does a word naming no branch, local or remote-tracking
// (`git checkout src/x.ts`) - a protected name is taken as the branch without asking git.
function switchTarget(call: GitCall): SwitchTarget | null
{
    const a = call.argv;
    const before: string[] = [];
    const after: string[] = [];
    let dashes = false;
    let track = false;
    for (let i = 0; i < a.length; i++)
    {
        const w = (a[i] as string);
        if (dashes)
        {
            after.push(w);
            continue;
        }
        if (w === '--')
        {
            dashes = true;
            continue;
        }
        if (SWITCH_NEW.test(w))
        {
            return a[i + 1] !== undefined ? { branch: a[i + 1] } : null;
        }
        const attached = /^(?:-[cCbB](.+)|--(?:create|force-create|orphan)=(.+))$/.exec(w);
        if (attached)
        {
            return { branch: attached[1] || attached[2] };
        }
        if (w === '--detach' || (call.sub === 'switch' && w === '-d'))
        {
            return { detached: true };
        }
        if (w === '-t' || w === '--track' || w.startsWith('--track='))
        {
            track = true;
            continue;
        }
        if (w !== '-' && w.startsWith('-'))
        {
            continue;
        }
        before.push(w);
    }
    if (call.sub === 'switch')
    {
        return before[0] === '-' ? { prev: true } : before.length ? { branch: before[0] } : null;
    }
    // checkout: paths after `--`, or a tree-ish and paths, restore files and switch nothing
    if (after.length || before.length !== 1)
    {
        return null;
    }
    if (before[0] === '-')
    {
        return { prev: true };
    }
    // `git checkout -t origin/main` creates and switches to the local `main`
    return track && (before[0] as string).includes('/') ? { branch: (before[0] as string).replace(/^[^/]+\//, '') } : { branch: before[0], verify: true };
}

// `git rebase <upstream> <branch>` checks <branch> out first and leaves HEAD on it, as `git rebase --root <branch>` does.
function rebaseTarget(call: GitCall): SwitchTarget | null
{
    const named: string[] = [];
    for (let i = 0; i < call.argv.length; i++)
    {
        const w = (call.argv[i] as string);
        if (REBASE_VALUE.has(w))
        {
            i++;
        }
        else if (!w.startsWith('-'))
        {
            named.push(w);
        }
    }
    const branch = named[call.argv.includes('--root') ? 0 : 1];

    return branch === undefined ? null : { branch, verify: true };
}
// Whether `push` runs only after this rebase went through: `&&` alone stands between the two, and nothing before the rebase can skip it.
function wentThrough(read: GitRead, call: { at: number }, push: { at: number }): boolean
{
    const text = read.parsed?.command ?? '';
    const between = text.slice(call.at, push.at).replace(/\\\r?\n|(?<=&&)\s+/g, ' ');

    return ALL_PASSED.test(between) && !MAY_SKIP.test(text.slice(0, call.at));
}
function protectedRebase(call: GitCall): SwitchTarget | null
{
    const t = rebaseTarget(call);
    return t && PROTECTED.includes(t.branch as string) ? t : null;
}

// The protected branch a `git symbolic-ref HEAD refs/heads/<name>` or a `git branch -m` / `-M` leaves HEAD on, else null:
// neither is a switch, and each left the push naming the branch before it. A move to any other name is not replayed, so
// no push that asked passes for it.
function movedOnto(call: GitCall, current: () => string | null | undefined): string | null
{
    const named: string[] = [];
    let renames = false;
    for (let i = 0; i < call.argv.length; i++)
    {
        const w = (call.argv[i] as string);
        if (call.sub === 'symbolic-ref' && w === '-m') i++;
        else if (w === '--move' || (call.sub === 'branch' && /^-[A-Za-z]*[mM]/.test(w))) renames = true;
        else if (!w.startsWith('-')) named.push(unquote(w));
    }
    let to: string | undefined;
    if (call.sub === 'symbolic-ref') to = named.length === 2 && named[0] === 'HEAD' ? /^refs\/heads\/(.+)$/.exec(named[1] as string)?.[1] : undefined;
    else if (renames) to = named.length === 1 ? named[0] : named.length === 2 && named[0] === current() ? named[1] : undefined;
    return to !== undefined && PROTECTED.includes(to) ? to : null;
}

// The branch HEAD names when `push` runs in `dir`: every switch before it in that checkout replayed in run order, once
// per point (review 19, F3: a switch to a held branch asks where HEAD was when it was bound, so eighteen `BR=$(git branch
// --show-current); ... git checkout "$BR"` rounds took 15s). A point asked while it is being replayed names no branch.
const HEAD_AT: WeakMap<GitRead, Map<string, HeadState | null>> = new WeakMap();
/** The branch HEAD names when `push` runs in `dir`; null when it is detached or unknown. */
export function headAt(read: GitRead, push: { at: number }, dir: string, repo: RepoReads): string | null | undefined
{
    const st = headStateAt(read, push, dir, repo);
    return st ? st.name : null;
}
function headStateAt(read: GitRead, push: { at: number }, dir: string, repo: RepoReads): HeadState | null
{
    let memo = HEAD_AT.get(read);
    if (!memo)
    {
        HEAD_AT.set(read, (memo = new Map()));
    }
    const key = `${repo.checkoutOf(dir)}\0${push.at}`;
    if (!memo.has(key))
    {
        memo.set(key, null);
        memo.set(key, replayHead(read, push, dir, repo));
    }
    return (memo.get(key) as HeadState | null);
}
// The calls in run order: a carried script's sit after the whole command in the text, but run where its carrier
// stands (review 20, F1: `./scripts/sync-main.sh && git checkout main && git push -f` replayed the script's checkout back
// to the feature branch last, and passed)
const RUN_ORDER: WeakMap<GitRead, GitCall[]> = new WeakMap();
// ... with each `gh pr checkout`, a switch no git call names (review 21, F1)
function callsInRunOrder(read: GitRead): GitCall[]
{
    if (!RUN_ORDER.has(read))
    {
        const gh: GitCall[] = [];
        for (const k of (read.parsed && read.parsed.cmds) || [])
        {
            const w = k.words.map(x => x.raw);
            const pr = w.indexOf('pr');
            if (pr > 0 && /(?:^|[\\/])gh(?:\.exe)?$/i.test(w[0] as string) && /^(?:checkout|co)$/.test(w[pr + 1] || ''))
            {
                gh.push((({ at: (k.words[0] as { s: number }).s, dirs: [], gh: true }) as unknown as GitCall));
            }
        }
        RUN_ORDER.set(read, read.calls.concat(gh).sort((x, y) => read.orderOf(x.at, y.at)));
    }
    return (RUN_ORDER.get(read) as GitCall[]);
}
function replayHead(read: GitRead, push: { at: number }, dir: string, repo: RepoReads): HeadState
{
    const key = repo.checkoutOf(dir);
    let cur: Cursor = { kind: 'current' };
    let prev: Cursor = { kind: 'previous' };
    let rebased: { from: Cursor, to: Cursor } | null = null; // the rebase that moved HEAD to a protected branch, and HEAD before it
    for (const c of callsInRunOrder(read))
    {
        const moves = c.sub === 'branch' || c.sub === 'symbolic-ref';
        if ((!c.gh && !moves && c.sub !== 'switch' && c.sub !== 'checkout' && c.sub !== 'rebase') || read.orderOf(c.at, push.at) >= 0)
        {
            continue;
        }
        if (c.gh)
        {
            cur = repo.checkoutOf(read.callDir(c)) === key ? { ...cur, unsure: true } : cur;
            continue;
        }
        const cDir = read.callDir(c);
        if (repo.checkoutOf(cDir) !== key)
        {
            continue;
        }
        if (moves)
        {
            const to = movedOnto(c, () => (cur.kind === 'current' ? repo.currentBranch(dir) : cur.kind === 'branch' ? cur.name : null));
            if (to) cur = { kind: 'branch', name: to };
            continue;
        }
        // help and `--exec` leave HEAD where it was or move it, and a `git branch` or `symbolic-ref` before the push may rename or move it
        const sure = c.sub === 'rebase' && !c.argv.some((a) => /^(?:--he|--ex|-[A-Za-z]*[hx])/.test(a)) && !read.calls.some((o) => (o.sub === 'branch' || o.sub === 'symbolic-ref') &&o.at > c.at && o.at < push.at);
        const landsOn = sure && wentThrough(read, c, push) ? rebaseTarget(c)?.branch : undefined;
        if (landsOn && !PROTECTED.includes(landsOn) && repo.namesBranch(cDir, landsOn))
        {
            cur = { kind: 'branch', name: landsOn };
            continue;
        }
        if (c.sub === 'rebase' && rebased && cur === rebased.to)
        {
            // a further rebase of another branch leaves the protected one, so HEAD reads as it did before the first
            const branch = rebaseTarget(c)?.branch;
            if (branch && !PROTECTED.includes(branch) && repo.namesBranch(cDir, branch))
            {
                cur = rebased.from;
                continue;
            }
        }
        let t = c.sub === 'rebase' ? protectedRebase(c) : switchTarget(c);
        if (!t)
        {
            continue;
        }
        if (t.prev)
        {
            [cur, prev] = [prev, cur];
            continue;
        }
        if (t.branch && t.branch.includes('$'))
        {
            // a target held in a variable is read as a pushed one is (review 18, F2: `git checkout "$BR"` back to the branch
            // a current-branch binding held stayed on main); one it cannot read still leaves for a branch, and a checkout of
            // it is skipped, both as before (review 19, F2: `git checkout -b "feature/${TICKET}"` stayed on main)
            const vals = heldRefs(read, c, cDir, repo)(unquote(t.branch)).filter(v => !v.includes('$'));
            if (vals.length)
            {
                t = { ...t, branch: vals[0] };
            }
            else if (t.verify)
            {
                cur = { ...cur, unsure: true };
                continue;
            }
        }
        if (t.verify && !PROTECTED.includes(t.branch as string) && !repo.namesBranch(cDir, (t.branch as string)))
        {
            continue; // a path or a commit, not a branch
        }
        const from: Cursor = rebased && cur === rebased.to ? rebased.from : cur;
        if (c.sub !== 'rebase') prev = cur;   // `git checkout -` does not go back over a rebase
        cur = t.detached ? { kind: 'detached' } : { kind: 'branch', name: t.branch };
        if (c.sub === 'rebase') rebased = { from, to: cur };
    }
    const name = cur.kind === 'current' ? repo.currentBranch(dir) : cur.kind === 'previous' ? repo.previousBranch(dir) : cur.kind === 'branch' ? cur.name : null;
    return { name, unsure: !!cur.unsure };
}
