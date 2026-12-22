import { createRequire } from 'node:module';
import type { Consent, GitCall, GitEntry, GitRun, GitSafe, GitSpec, Group, Loss, Payload, Plan } from './guard-catastrophic-rm-types.mts';
const require = createRequire(import.meta.url);

// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
export const gitSafe = (() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe as GitSafe; } catch { return (((argv, opts = {}) => ['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }]) as GitSafe); } })();

// A git read cut by its timeout is no clean tree (the commit guard's gap before cda4d57a): the discard is refused with a
// retry. A git that answered - not a repository, git absent - still reads as no loss.
export const GIT_TIMEOUT_MS = 5000;
export const GIT_MAX_BUFFER = 256 * 1024 * 1024; // the scan's own listing buffer: a large dirty tree is read, not cut
const GIT_OVERFLOW = 'ENOBUFS';
// An output past the buffer is killed with a signal too (ENOBUFS): no timeout, since a retry overflows again.
export const gitTimedOut = (e: unknown): boolean => e instanceof Error && !('code' in e && e.code === GIT_OVERFLOW)
  && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));
export const gitOverflowed = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === GIT_OVERFLOW;
export const GIT_TIMEOUT_BLOCK = `Blocked: git did not answer within ${GIT_TIMEOUT_MS / 1000}s, so the guard could not read what this command discards. A busy machine does this; nothing is wrong with the command itself. Run the same command again.`;
export const GIT_TIMEOUT_ROUTE = 'run the same command again';

// ---- git, read as git reads its argv -----------------------------------------------------------
// (shell-writes.mts `gitText` reads the words, the `-C` / `-c` options and the alias; a call's verb and argv come from it.)

// The verbs `gitPlan` can find a loss in - any other git call has nothing to lose and spawns nothing.
export const LOSS_VERBS = new Set(['checkout', 'restore', 'reset', 'switch', 'clean', 'stash']);
// A `git stash list` or `show` beside the drop reads and moves nothing, so it is no second call: Claude checks the list
// in the same command (the user's session of 2026-11-27, `git stash list && git stash drop`).
const STASH_READ_SUBS = new Set(['list', 'show']);
export const stashRead = (c: GitCall): boolean => c.sub === 'stash' && STASH_READ_SUBS.has(String((c.argv || [])[0] || ''));
// A command that may run a call more than once: a shell loop (zsh's repeat too), xargs, find -exec, fd --exec / -x,
// parallel or watch, `for((` and zsh `foreach` too (fifth review R5-3). The word is read anywhere, an echo's or a comment's included: a false ask is the safe side
// (fourth review N7: a command-position reading missed `{ for`, `time for` and `! for`).
export const LOOPED_RE = /(?:^|[\s;&|(`{!])(?:for|foreach|while|until|select|repeat|xargs|parallel|watch)(?=[\s;(]|$)|\s--?exec(?:dir)?\b|\s-x\s/;

// Per verb: the short letters and long names that take a VALUE, and the long names this guard reads. A
// long option may be cut to any unique prefix, as git's own parser allows (`git reset --har` is --hard).
const GIT_OPTS: Record<string, GitSpec> = {
    checkout: { short: 'bB', value: ['orphan', 'conflict', 'pathspec-from-file'], flags: ['force', 'patch', 'ours', 'theirs'] },
    restore: { short: 's', value: ['source', 'conflict', 'pathspec-from-file'], flags: ['staged', 'worktree', 'patch', 'ours', 'theirs'] },
    switch: { short: 'cC', value: ['create', 'force-create', 'orphan', 'conflict'], flags: ['force', 'discard-changes'] },
    reset: { short: '', value: ['pathspec-from-file'], flags: ['hard'] },
    clean: { short: 'e', value: ['exclude'], flags: ['force', 'dry-run', 'quiet', 'interactive'] },
};

// One verb's argv as entries (`-f`, `--force`, each with its value when it takes one), the positionals,
// and the words after `--` (null when there is no `--`). Flags may sit anywhere before `--`.
function parseGitArgs(args: string[], spec: GitSpec)
{
    const known = [...spec.value, ...spec.flags];
    const full = (name: string) =>
    {
        if (known.includes(name)) return name;
        const hits = known.filter((n) => n.startsWith(name));
        return name && hits.length === 1 ? (hits[0] as string) : name;
    };
    const entries: GitEntry[] = [];
    const pos: string[] = [];
    let paths: string[] | null = null;
    for (let i = 0; i < args.length; i++)
    {
        const a = (args[i] as string);
        if (paths) { paths.push(a); continue; }
        if (a === '--') { paths = []; continue; }
        if (a.startsWith('--'))
        {
            const eq = a.indexOf('=');
            const name = full(eq < 0 ? a.slice(2) : a.slice(2, eq));
            const value = eq >= 0 ? a.slice(eq + 1) : spec.value.includes(name) ? (args[++i] ?? '') : undefined;
            entries.push({ name: `--${name}`, value });
            continue;
        }
        if (a.length > 1 && a.startsWith('-'))
        {
            for (let k = 1; k < a.length; k++)
            {
                if (spec.short.includes(a[k] as string))
                {
                    entries.push({ name: `-${a[k]}`, value: a.slice(k + 1) || (args[++i] ?? '') });
                    break;
                }
                entries.push({ name: `-${a[k]}` });
            }
            continue;
        }
        pos.push(a);
    }
    const has = (...names: string[]) => entries.some((e) => names.includes(e.name));
    const values = (...names: string[]) => entries.filter((e) => names.includes(e.name) && e.value !== undefined).map((e) => e.value);
    const count = (...names: string[]) => entries.filter((e) => names.includes(e.name)).length;
    return { entries, pos, paths, has, values, count };
}

// What ONE git call would destroy, as a plan the loss reader in main() answers - or null when the call
// is no destructive form at all. `isRev(word)` says whether a word names a commit or tree: git's own
// rule for `checkout <tree-ish> <paths>` written without `--`.
export function gitPlan(verb: string, args: string[], isRev: (word: string) => boolean): Plan | null
{
    const p = parseGitArgs(args, GIT_OPTS[verb] || { short: '', value: [], flags: [] });
    const prev = (t: string) => (t === '-' ? '@{-1}' : t);   // `-` is the previous branch to checkout and switch
    // `--ours` / `--theirs` take one side of a conflict: the stages stay in the index, so the unmerged rows are no lost work.
    const side = p.has('--ours') ? '--ours' : p.has('--theirs') ? '--theirs' : undefined;
    if (verb === 'checkout')
    {
        const forced = p.has('-f', '--force');
        const creates = p.has('-b', '-B', '--orphan');
        let source: string | undefined;
        let paths: string[] = [];
        if (p.has('--pathspec-from-file')) return { kind: 'tree', paths: [], target: undefined };   // paths unknowable: the whole tree
        if (p.paths) { source = p.pos[0]; paths = p.paths; }
        else if (creates) source = p.pos[0];
        else if (p.pos.length && isRev(prev(p.pos[0] as string))) { source = p.pos[0]; paths = p.pos.slice(1); }
        else paths = p.pos;
        if (paths.length || p.has('-p', '--patch')) return { kind: 'tree', paths, target: source && prev(source), side };
        // a branch switch or a new branch carries the work along - unless forced, which overwrites it
        return forced ? { kind: 'tree', paths: [], target: source && prev(source) } : null;
    }
    if (verb === 'restore')
    {
        // the working tree is the default; --staged alone restores the index only
        if (p.has('-S', '--staged') && !p.has('-W', '--worktree')) return null;
        const paths = [...p.pos, ...(p.paths || [])];
        if (!paths.length && !p.has('--pathspec-from-file')) return null;   // git refuses a restore with no path
        return { kind: 'tree', paths, target: p.values('-s', '--source').pop(), side };
    }
    if (verb === 'reset') return p.has('--hard') ? { kind: 'tree', paths: [], target: p.pos[0] } : null;
    if (verb === 'switch')
    {
        if (!p.has('-f', '--force', '--discard-changes')) return null;
        const target = p.has('--orphan') ? undefined : p.pos[0];
        return { kind: 'tree', paths: [], target: target && prev(target) };
    }
    if (verb === 'clean')
    {
        const force = p.count('-f', '--force');
        if (!force || p.has('-n', '--dry-run')) return null;
        // The dry run of the SAME call is exactly what it removes. -q and -i are left out: quiet prints
        // nothing, interactive would wait on a prompt. Every -f is kept: a second one reaches nested repos.
        const dry = ['-c', 'core.quotePath=false', 'clean', '-n'];
        for (let k = 0; k < force; k++) dry.push('-f');
        for (const flag of ['-d', '-x', '-X']) if (p.has(flag)) dry.push(flag);
        for (const v of p.values('-e', '--exclude')) dry.push(`--exclude=${v}`);
        const paths = [...p.pos, ...(p.paths || [])];
        // an unexpanded variable is unknowable - judged as the whole directory rather than guessed
        if (paths.length && !paths.some((a) => /\$/.test(a))) dry.push('--', ...paths);
        return { kind: 'clean', dry, paths };
    }
    if (verb === 'stash')
    {
        if (args[0] === 'clear') return { kind: 'stash', all: true };
        if (args[0] !== 'drop') return null;
        const named = args.slice(1).find((a) => !a.startsWith('-')) || '0';
        return { kind: 'stash', ref: /^\d+$/.test(named) ? `stash@{${named}}` : named };
    }
    return null;
}

// What a plan destroys, read from git itself: [{ kind, rows, named }] - `rows` the lines the
// denial lists, `named` when the command named paths.
// `run(argv)` is git in the call's own directory; it throws when git cannot answer. `opAborted`: the same command aborts
// a merge, rebase, cherry-pick, revert or am in progress here before this call (below).
export function readLoss(plan: Plan, run: GitRun, opAborted: boolean = false): Loss[]
{
    const lines = (out: string) => out.split('\n').filter(Boolean);
    if (plan.kind === 'stash')
    {
        const entries = lines(run(['stash', 'list']));
        if (plan.all) return [{ kind: 'stash', rows: entries }];
        return [{ kind: 'stash', rows: entries.filter((e) => e.startsWith(`${plan.ref}:`)) }];
    }
    if (plan.kind === 'clean')
    {
        // `git status` never lists an ignored file, so -x / -X deleted an ignored .env or .claude/ with
        // exit 0; the dry run of the same flags lists exactly what goes, ignored files included.
        const removed = lines(run(plan.dry)).map((l) => /^Would remove (.+)$/.exec(l)).filter(Boolean).map((m) => (m as RegExpExecArray)[1]);
        const named = plan.paths.length > 0 && !plan.paths.some((a) => /\$/.test(a));
        return [{ kind: 'tree', rows: removed.map((f) => `clean removes ${f}`), named }];
    }
    // The PATHSPEC the command actually names. The gate used to ask only 'is the tree dirty', which made
    // its own prescribed escape - 'name the ONE file to revert instead of the whole tree' - unreachable:
    // `git restore .gitignore` was denied with all seven dirty files listed, six of which the command
    // never touched (measured live, twice in one session). `.` is the whole tree spelled as a path, and
    // an unexpanded variable is unknowable - both fall back to the whole-tree check rather than a guess.
    const whole = !plan.paths.length || plan.paths.some((a) => a === '.' || /\$/.test(a));
    const spec = whole ? [] : plan.paths;
    // -z: NUL-separated records, never C-quoted, so a non-ASCII name reads as written (the quoted
    // "caf\303\251.txt" never matched the target's ls-tree, and the untracked copy was overwritten).
    // A rename or copy record carries its source as the next field.
    const fields = run(['status', '--porcelain', '-z', ...(spec.length ? ['--', ...spec] : [])]).split('\0');
    const recs: { xy: string, file: string, orig?: string | undefined }[] = [];
    for (let i = 0; i < fields.length; i++)
    {
        if ((fields[i] as string).length < 4) continue;
        const rec: { xy: string, file: string, orig?: string | undefined } = { xy: (fields[i] as string).slice(0, 2), file: (fields[i] as string).slice(3) };
        if (/[RC]/.test(rec.xy)) rec.orig = fields[++i];
        recs.push(rec);
    }
    // An untracked row is lost only to clean, or to a call whose TARGET tracks that path (git overwrites
    // it); a path checkout, a restore and a reset to HEAD never touch one (measured: the guard's own
    // untracked ledger turned every whole-tree verb into a false block).
    const loose = recs.filter((r) => r.xy === '??').map((r) => r.file);
    let clash: Set<string> = new Set();
    if (plan.target && loose.length)
    {
        // a target git cannot list, or one spelled as an option, keeps every untracked row - never pass on our own failure
        try
        {
            if (plan.target.startsWith('-')) throw new Error('an option, not a target');
            const tracked = run(['ls-tree', '-r', '-z', '--full-tree', '--name-only', plan.target, '--', ...loose]).split('\0').filter(Boolean);
            clash = new Set(loose.filter((p) => tracked.some((t) => t === p || (p.endsWith('/') && t.startsWith(p)))));
        }
        catch { clash = new Set(loose); }
    }
    // A row the aborted operation made is not the user's work: git refuses to start one with the index off HEAD, so a
    // staged-only row or an unmerged one is the operation's, and its abort drops it before this call runs (audit
    // 2026-10-10 C17, session 5e550006: `git merge --abort && git reset --hard origin/staging` was denied over the
    // conflicted merge's 37 index rows; split, the reset found 0). A row the work tree also changes is still judged.
    const unmerged = (xy: string) => /^(?:DD|AU|UD|UA|DU|AA|UU)$/.test(xy);
    const opRow = (xy: string) => unmerged(xy) || (/^[MADRCT]$/.test(xy[0] as string) && xy[1] === ' ');
    const lost = recs.filter((r) => (r.xy === '??' ? clash.has(r.file) : r.xy !== '!!') && !(opAborted && opRow(r.xy)) && !(plan.side && unmerged(r.xy)));
    return [{
        kind: 'tree',
        rows: lost.map((r) => `${r.xy} ${r.orig ? `${r.orig} -> ` : ''}${r.file}`),
        named: spec.length > 0,
    }];
}

// A discard the user's own typed word asked for, or one that loses only this session's own lines, runs unasked
// (discard-consent.mts, the user's request of 2026-11-27). No module, no transcript or a git that cannot answer: it asks.
export function discardConsented(payload: Payload, groups: Group[], losses: Loss[], gitIn: (cwd: string) => GitRun, single: boolean): boolean
{
    let consent: Consent;
    try { consent = require('./discard-consent.mts') as typeof import('./discard-consent.mts'); } catch { return false; }
    let isHarness: (text: string) => boolean = () => false;
    try { isHarness = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).harnessPrompt; } catch { /* no prelude: every typed row reads as typed */ }
    const diffOf = (loss: Loss, row: string) =>
    {
        if (!loss.cwd) return null;
        try
        {
            const run = gitIn(loss.cwd);
            const top = run(['rev-parse', '--show-toplevel']).trim();
            if (loss.kind === 'stash')
            {
                const ref = ((consent.STASH_ROW_RE.exec(row) as RegExpExecArray)[1] as string);
                try { run(['rev-parse', '--verify', '--quiet', `${ref}^3`]); return null; } catch { /* no untracked part: judged */ }
                // The index the stash saved is a third copy unless it equals the base or the tree (review F10).
                const same = (a: string, b: string) => { try { run(['diff', '--quiet', a, b]); return true; } catch { return false; } };
                if (!same(`${ref}^1`, `${ref}^2`) && !same(`${ref}^2`, ref)) return null;
                return { top, diff: run(['stash', 'show', '-p', '--no-color', '--no-ext-diff', ref]) };
            }
            const file = (consent.TREE_ROW_RE.exec(row) as RegExpExecArray)[3];
            return { top, diff: run(['diff', '--no-color', '--no-ext-diff', 'HEAD', '--', `:(top)${file}`]) };
        }
        catch { return null; }
    };
    if (consent.discardCleared({ transcriptPath: payload.transcript_path, groups, losses, diffOf, isHarness, single, seat: Boolean(payload.agent_id), callId: payload.tool_use_id || null })) return true;
    // Under auto-run the run's own worktree (run-made.mts). A module that is missing or broken passes nothing.
    try { return (require('./run-made.mts') as typeof import('./run-made.mts')).runMadeDiscard(payload, losses, single, (cwd) => gitIn(cwd)(['rev-parse', '--show-toplevel']).trim()); }
    catch { return false; }
}
