// What one git call would destroy: its argv read as git reads it, then git's own answer read as rows. Pure: git is handed in.
// (shell-writes.mts `gitText` reads the words, the `-C` / `-c` options and the alias; a call's verb and argv come from it.)
import { GIT_OPTS, GIT_OVERFLOW, OVERFLOW_ROW, STASH_READ_SUBS, TOO_LONG_CODES, TOO_LONG_ROW, UNREADABLE_RE } from './guard-catastrophic-rm-constants.mts';
import type { GitCall, GitEntry, GitRun, GitSpec, Loss, Plan } from './guard-catastrophic-rm-types.mts';

// An output past the buffer is killed with a signal too (ENOBUFS): no timeout, since a retry overflows again.
export const gitTimedOut = (e: unknown): boolean => e instanceof Error && !('code' in e && e.code === GIT_OVERFLOW)
  && (('code' in e && e.code === 'ETIMEDOUT') || ('signal' in e && Boolean(e.signal) && 'status' in e && e.status === null));
// Why a git that failed left the loss unread, or '' where its failure means that nothing is lost (no repository, no git).
export function unreadWhy(e: unknown): string
{
    if (e instanceof RangeError) return TOO_LONG_ROW;
    if (!(e instanceof Error) || !('code' in e)) return '';
    if (e.code === GIT_OVERFLOW) return OVERFLOW_ROW;
    return TOO_LONG_CODES.has(e.code) ? TOO_LONG_ROW : '';
}

export const stashRead = (c: GitCall): boolean => c.sub === 'stash' && STASH_READ_SUBS.has(String((c.argv || [])[0] || ''));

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

// Whether git reads these `clean` words as a dry run: the last of `-n`, `--dry-run` and `--no-dry-run` wins, each cut as
// short as git takes it, and `-e` eats the rest of its cluster or the next word. A `$`, a backquote or a brace ends the
// dry run, in a pattern too: the shell can make any word of it. A glob (`*`, `?`, `[`) does not - it names paths, and
// listing them is the everyday read, though a file named like the flag would slip through. The read-only seat check reads it too.
export function cleanDryRun(args: readonly string[]): boolean
{
    let dry = false;
    for (let k = 0; k < args.length; k++)
    {
        const word = args[k] as string;
        if (word === '--' || word === '--end-of-options') break;
        if (UNREADABLE_RE.test(word) || word.includes('{')) return false;
        const long = word.startsWith('--') ? word.split('=')[0] as string : '';
        let takesNext = false;
        if (long.length > 2 && '--dry-run'.startsWith(long)) dry = true;
        else if (long.length > 5 && '--no-dry-run'.startsWith(long)) dry = false;
        else if (long.length > 2 && '--exclude'.startsWith(long)) takesNext = !word.includes('=');
        else if (/^-[^-]/.test(word))
        {
            const e = word.indexOf('e');
            if ((e < 0 ? word : word.slice(0, e)).includes('n')) dry = true;
            takesNext = e === word.length - 1;
        }
        if (!takesNext) continue;
        const value = args[++k] ?? '';
        if (UNREADABLE_RE.test(value) || value.includes('{')) return false;
    }
    return dry;
}

// What ONE git call would destroy, as a plan `readLoss` (below) answers - or null when the call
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
        if (!force || cleanDryRun(args)) return null;
        // The dry run of the SAME call is exactly what it removes. -q and -i are left out: quiet prints
        // nothing, interactive would wait on a prompt. Every -f is kept: a second one reaches nested repos.
        const dry = ['-c', 'core.quotePath=false', 'clean', '-n'];
        for (let k = 0; k < force; k++) dry.push('-f');
        for (const flag of ['-d', '-x', '-X']) if (p.has(flag)) dry.push(flag);
        for (const v of p.values('-e', '--exclude')) dry.push(`--exclude=${v}`);
        const paths = [...p.pos, ...(p.paths || [])];
        // an unexpanded variable is unknowable - judged as the whole directory rather than guessed
        if (paths.length && !paths.some((a) => /\$/.test(a))) for (const word of ['--', ...paths]) dry.push(word);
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
export function readLoss(plan: Plan, run: GitRun, opAborted: boolean = false, folderAlone: boolean = false): Loss[]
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
    // never touched (measured live, twice in one session). An unexpanded variable is unknowable and falls back to the
    // whole-tree check rather than a guess. `.` is the folder git runs in only where `folderAlone` says the move there
    // cannot be skipped (discards.mts, audit 2026-12-25); elsewhere it is the whole tree.
    const whole = !plan.paths.length || plan.paths.some((a) => /\$/.test(a) || (a === '.' && !folderAlone));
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
        named: spec.length > 0 && !spec.includes('.'),
    }];
}
