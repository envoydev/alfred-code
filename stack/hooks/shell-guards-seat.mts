// shell-guards-seat.mts - a read-only seat's shell write: the write targets and the git calls such a seat may not make.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import fs, { type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pushDryRun } from './forge-remote.mts';
import { cleanDryRun } from './guard-catastrophic-rm-loss.mts';
import { DRY_RUN_OFF, DRY_RUN_VERBS, FLAG_WITHOUT_VALUE, READ_ONLY_SEAT, SEAT_GIT_WRITES, SHELL_BUILT, SHORT_DRY_RUN, SYMBOLIC_REF_READ_FLAG } from './shell-guards-constants.mts';
import type { GitRead, Payload, SeatWrite, ShellWrites } from './shell-guards-types.mts';

// THE READ-ONLY SEATS (audit 2026-10-20 A-T1): a seat whose brief says it only observes - a verifier, a solution designer,
// an analyzer, the integration reviewer, the security auditor, the evidence gatherer, an issue diagnoser - still carries
// Bash, and a verifier's `git reset -q` unstaged a user's `git rm` (audit 2026-10-10). Keyed on the payload's
// `agent_type`, bare or the house's own prefix (another plugin's seat of that name is not ours); implementers and
// resolvers stay free. Each literal write target (shell-writes.mts scanShell: a redirect, tee, cp / mv, rm, an in-place
// edit, a PowerShell write cmdlet, a runtime's literal write) outside the OS temp dirs and `/dev`, and each git call that
// moves the index, the working tree, a ref or a stash (gitMutates, plus the plumbing that does), is the seat's write.
// A target the shell expands at run time (`> "$OUT"`, a computed interpreter path) cannot be judged and passes.

// A folder by its real path; as given where it resolves nowhere.
const realOf = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const isInside = (p: string, folder: string): boolean => p === folder || p.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
// A shell word as the path it names: unquoted, `~` the home folder, in this system's own spelling.
export const pathWord = (sw: ShellWrites) => (word: string): string => sw.nativePath(sw.unquote(word).replace(/^~(?=$|[\\/])/, os.homedir()));

// Whether a path is scratch: under one of the OS temp dirs. The project is never scratch, wherever it lives: a checkout under
// /tmp (a CI runner's, a throwaway clone) left every write in it exempt as a temp-dir write (found by the gate's Linux leg,
// 2026-10-20).
function scratchTest(project: string): (p: string) => boolean
{
    const scratch = [os.tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP, '/tmp', '/private/tmp', '/var/tmp']
        .filter((d): d is string => Boolean(d)).map(realOf);
    const root = realOf(project);
    return (p) => !isInside(p, root) && scratch.some((d) => isInside(p, d));
}

// The first literal write target outside scratch; null where the scan names none, or fails.
function fileWrite(command: string, cwd: string, sw: ShellWrites, isScratch: (p: string) => boolean): SeatWrite | null
{
    let scan: ReturnType<ShellWrites['scanShell']>;
    try { scan = sw.scanShell(command, { cwd }); }
    catch { return null; }
    const norm = pathWord(sw);
    for (const t of scan.targets)
    {
        const raw = scan.expandVars(t.raw);
        if (!raw || sw.isVar(raw) || raw === sw.UNKNOWN_WRITE) continue;
        if (/^\/dev(?:\/|$)/.test(raw) || /^(?:nul|NUL|\$null)$/.test(raw)) continue;
        const base = sw.anchorAt(scan.cds, t.index, cwd, norm) || cwd;
        const name = norm(raw);
        const abs = path.isAbsolute(name) ? name : path.resolve(base, name);
        if (isScratch(path.join(realOf(path.dirname(abs)), path.basename(abs)))) continue;
        return { what: `writes ${raw} (${t.what || 'a write'})`, matched: raw };
    }
    return null;
}

// Whether the call is a read form of a git verb that writes: a listing, a dry run, the help page. A word that may be the value of the
// option before it (`commit -m --dry-run`) is no flag, and one the shell builds may be `--no-dry-run`, so both stay a write.
function gitReads(sub: string, argv: string[]): boolean
{
    const first = argv[0] ?? '';
    if (first === '--help' || (argv.length === 1 && first === '-h')) return true;
    if (sub === 'clean') return cleanDryRun(argv);
    if (argv.some((a) => SHELL_BUILT.test(a))) return false;
    if (sub === 'push') return pushDryRun(argv);
    if (sub === 'symbolic-ref')
    {
        const names = argv.filter((a) => !SYMBOLIC_REF_READ_FLAG.test(a));
        return names.length === 1 && !names[0]?.startsWith('-');
    }
    if (sub === 'notes')
    {
        const verb = first === '--ref' ? argv[2] : /^--ref=/.test(first) ? argv[1] : argv[0];
        return verb === undefined || /^(?:list|show|get-ref)$/.test(verb);
    }
    if (sub === 'replace') return argv.length === 0 || /^(?:-l|--list)$/.test(first);
    if (sub === 'rebase' || sub === 'am') return argv.length === 1 && /^--show-current-patch(?:=(?:raw|diff))?$/.test(first);
    if (!DRY_RUN_VERBS.has(sub) || (sub === 'worktree' && first !== 'prune')) return false;
    const end = argv.indexOf('--');
    const args = end < 0 ? argv : argv.slice(0, end);
    if (args.some((a) => DRY_RUN_OFF.test(a))) return false;
    return args.some((a, i) =>
    {
        const before = args[i - 1] ?? '';
        return (a === '--dry-run' || (sub !== 'commit' && SHORT_DRY_RUN.test(a))) && (!before.startsWith('-') || FLAG_WITHOUT_VALUE.test(before));
    });
}
// Whether a git call moves the index, the working tree, a ref or a stash.
function gitWrites(sub: string, argv: string[], sw: ShellWrites): boolean
{
    if (gitReads(sub, argv)) return false;
    // bisect moves HEAD and the tree; its log, visualize / view and terms only read (audit 2026-10-21 agents T1-2)
    if (sub === 'bisect') return !/^(?:log|visualize|view|terms|help)$/.test(argv[0] || '');
    if (sub === 'apply' && argv.some((a) => /^--(?:check|stat|numstat|summary)$/.test(a)) && !argv.some((a) => /^--(?:apply|index|cached)$/.test(a))) return false;
    if (sub === 'worktree' && argv[0] === 'list') return false;
    return sw.gitMutates(sub, argv) || SEAT_GIT_WRITES.has(sub) || (sub === 'reflog' && /^(?:expire|delete)$/.test(argv[0] || ''));
}
// Whether a git call runs in a repository of its own under the OS temp dir (a scratch clone, a temp export): the nearest
// `.git` is a directory there. A `.git` file - a worktree, a submodule - may share the project's refs, so it is never scratch.
function inScratchRepo(folder: string | null | undefined, isScratch: (p: string) => boolean): boolean
{
    if (!folder || !isScratch(folder)) return false;
    for (let at = folder; ; at = path.dirname(at))
    {
        let st: Stats | null = null;
        try { st = fs.statSync(path.join(at, '.git')); } catch { /* keep climbing */ }
        if (st) return st.isDirectory() && isScratch(at);
        if (path.dirname(at) === at) return true;
    }
}
function gitWrite(command: string, cwd: string, sw: ShellWrites, isScratch: (p: string) => boolean): SeatWrite | null
{
    let read: GitRead | null;
    try { read = sw.gitText(command, cwd); }
    catch { return null; }
    for (const call of (read && read.calls) || [])
    {
        const sub = call.sub;
        const argv = (call.argv || []).map(String);
            // a call `xargs` or `parallel` carries gets words nobody read, so it is no read form and no dry run
        const carried = Boolean(sub) && (call.xargs || call.via === 'runner') && sub !== 'clean' && gitReads(sub as string, argv);
        if (!sub || !(carried || gitWrites(sub, argv, sw)) || (read && inScratchRepo(read.callDir ? read.callDir(call) : cwd, isScratch))) continue;
        return { what: `runs \`git ${[sub, ...argv].join(' ').slice(0, 80)}\`, which changes the repository`, matched: `git ${sub}` };
    }
    return null;
}

export function readOnlySeatWrite(payload: Payload, command: string, cwd: string, sw: ShellWrites): SeatWrite | null
{
    if (!READ_ONLY_SEAT.test(String(payload.agent_type || ''))) return null;
    const isScratch = scratchTest(process.env.CLAUDE_PROJECT_DIR || payload.cwd || cwd);
    return fileWrite(command, cwd, sw, isScratch) ?? gitWrite(command, cwd, sw, isScratch);
}
