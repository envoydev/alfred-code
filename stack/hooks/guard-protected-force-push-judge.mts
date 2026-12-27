// guard-protected-force-push-judge.mts - whether a command would force-update, delete or mirror a protected branch, and by which route.
// Logic alone: the shared reader and the reads of the checkouts come in.
import { pushDryRun } from './forge-remote.mts';
import { FORCE_FLAG, PROTECTED } from './guard-protected-force-push-constants.mts';
import { headAt, heldRefs } from './guard-protected-force-push-head.mts';
import { configuredFor, ghApiForce, ghRepoSyncForce, isBarePush, normalizeBranch, pushWords, refDestination, refSource, unquote } from './guard-protected-force-push-refs.mts';
import type { GitRead, RepoReads, ShellWrites } from './guard-protected-force-push-types.mts';

function ghForce(read: GitRead, shell: ShellWrites): string | null
{
    for (const c of shell.commandWords(null, read.parsed))
    {
        if (!/^gh(?:\.exe)?$/i.test(c.name))
        {
            continue;
        }
        if (c.argv[0] === 'api' && ghApiForce(c.argv.slice(1)))
        {
            return 'gh-api';
        }
        if (c.argv[0] === 'repo' && c.argv[1] === 'sync' && ghRepoSyncForce(c.argv.slice(2)))
        {
            return 'gh-repo-sync';
        }
    }

    return null;
}

/**
 * Judges a command for a push that would force-update, delete or mirror a protected branch.
 * @param command - The shell command as typed.
 * @param cwd - The folder it starts in.
 * @param shell - The shared shell reader.
 * @param repo - The reads of the checkouts.
 * @returns The route that fired (the block row's branch), or null for a command to let through.
 */
export function protectedPushRoute(command: string, cwd: string, shell: ShellWrites, repo: RepoReads): string | null
{
    const read = shell.gitText(command, cwd);
    // A reader that failed (an exception, not text it chose to leave) on a command naming a push: judged as the push
    // (review 15, 7) - unread text in general stays out of this guard's model, as the header says
    if (read.failed && /\b(?:push|send-pack)\b/.test(command))
    {
        return 'unread';
    }
    const viaGh = read.parsed ? ghForce(read, shell) : null;
    if (viaGh)
    {
        return viaGh;
    }
    for (const call of read.calls)
    {
        const sendPack = call.sub === 'send-pack';
        if (call.sub !== 'push' && !sendPack)
        {
            continue;
        }
        const gitCwd = read.callDir(call);
        // a push `xargs` or `parallel` carries gets words nobody read, `--no-dry-run` among them
        if (!sendPack && !call.xargs && call.via !== 'runner' && pushDryRun(call.argv))
        {
            continue;
        }
        // a variable is read past the remote only: a loop over remotes keeps a bare force bare (review 17, 1)
        const words = pushWords(call.argv);
        const ri = words.findIndex(t => !t.startsWith('-'));
        const after = ri < 0 ? words : words.slice(0, ri + 1).concat(words.slice(ri + 1).flatMap(heldRefs(read, call, gitCwd, repo)));
        // HEAD and @ name the branch checked out where git runs when the push runs - `git push -f origin HEAD` on main
        // is the bare force spelled out, and read literally it named no protected branch and passed.
        let head: string | null | undefined;
        const branchOf = (ref: string) => (ref === 'HEAD' || ref === '@' ? (head === undefined ? (head = headAt(read, call, gitCwd, repo)) : head) : ref);
        // The first non-option word names the remote; the default branch is read once per call, and only when asked.
        const remoteGiven = after.find(t => !t.startsWith('-'));
        const remote = remoteGiven || 'origin';
        let dflt: string | null | undefined;
        const isProtected = (name: string | null | undefined, risky: boolean) => PROTECTED.includes(name as string)
            || (risky && !!name && name === (dflt === undefined ? (dflt = repo.remoteDefault(gitCwd, unquote(remote))) : dflt));

        // FORCE_FLAG catches -f / --force / --force-with-lease / --force-if-includes as whole tokens;
        // also catch clustered short flags (-fu, -uf, -fv): single-dash token containing f.
        const hasForceFlag = after.some(t => FORCE_FLAG.test(t))
            || after.some(t => /^-[A-Za-z]*f[A-Za-z]*$/.test(t) && !t.startsWith('--'));
        // ... and -d inside a cluster (`-ud origin main` deleted main - audit 2026-10-08).
        const hasDeleteFlag = after.includes('--delete') || after.some(t => /^-[A-Za-z]*d[A-Za-z]*$/.test(t) && !t.startsWith('--'));

        // --mirror / --mirror=<value> (and a forced --all) rewrite/prune every remote ref,
        // protected ones included, without naming them - always catastrophic on a shared remote. `--branches` is git's other name
        // for `--all`, and `--prune` beside either deletes each remote branch this clone does not hold.
        if (after.some(t => t === '--mirror' || t.startsWith('--mirror='))
            || (after.some(t => t === '--all' || t === '--branches') && (hasForceFlag || after.includes('--prune'))))
        {
            return 'mirror-or-all';
        }
        // a forced send-pack naming no ref updates every head both sides hold - main among them
        if (sendPack && hasForceFlag && isBarePush(after))
        {
            return 'send-pack';
        }

        // A wildcard destination (`'refs/heads/*:refs/heads/*'`) names every branch, protected ones included: forced, or
        // under --prune (which deletes every remote branch the source side lacks), it is the --all case spelled as a
        // refspec, and it passed (audit 2026-10-08).
        const prune = after.some(t => t === '--prune');
        const wildRisky = (t: string) => refDestination(t).includes('*') && (unquote(t).startsWith('+') || hasForceFlag || prune);
        if (after.some(t => !t.startsWith('-') && wildRisky(t)))
        {
            return 'wildcard';
        }

        // A push naming no refspec takes the remote's configured one: set by this call's `-c` or an earlier `git config`.
        if (!sendPack)
        {
            const conf = configuredFor(read, call).filter(e => !remoteGiven || e.remote === unquote(remoteGiven));
            if (conf.some(e => e.key === 'mirror' && /^(?:true|yes|on|1)$/i.test(e.value)))
            {
                return 'config-refspec';
            }
            if (isBarePush(after))
            {
                for (const e of conf)
                {
                    if (e.key !== 'push' || !e.value)
                    {
                        continue;
                    }
                    const forced = e.value.startsWith('+') || hasForceFlag || hasDeleteFlag || refSource(e.value) === '';
                    if (wildRisky(e.value) || (forced && isProtected(branchOf(normalizeBranch(refDestination(e.value))), true)))
                    {
                        return 'config-refspec';
                    }
                }
            }
        }

        // Explicit refspec whose destination is a protected branch, when the op is a
        // force ('+' prefix or a force flag) or a delete (--delete/-d, or ':dst').
        // Unquote first so a quoted token - `"main"` or `"+main"` - is read correctly.
        const risky = (t: string) => unquote(t).startsWith('+') || hasForceFlag || hasDeleteFlag || refSource(t) === '';
        if (after.some(t => !t.startsWith('-') && risky(t) && isProtected(branchOf(normalizeBranch(refDestination(t))), t !== remote)))
        {
            return 'refspec';
        }

        // Bare push targets HEAD's branch - block a force or delete of a protected one. The flags are read first, so an
        // ordinary push spawns no git.
        if ((hasForceFlag || hasDeleteFlag) && isBarePush(after) && isProtected(branchOf('HEAD'), true))
        {
            return 'bare';
        }
    }

    return null;
}
