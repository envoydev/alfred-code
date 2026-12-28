# Git preferences

Updated: __TODAY__

## G1 - Ask before any commit or push
<!-- id: g1 -->
<!-- locked: consent -->
- Rule: Do NOT commit or push until the user explicitly says to, however done the task looks - a picked ask option is that word. A commit ask recommends the local commit (`git reset --soft HEAD~1` undoes it) and offers the diff first; when it names anything still owed, 'Show the diff first' takes the mark, and every push or publish ask marks holding unless the user's typed words in this exchange asked for that push or publish, a go-ahead to it included. A commit ask always marks one option. Under auto-run no pick of the run's is that word: a commit the user's typed words did not ask for is parked under `Left for you:`, and so is a push or publish. A typed `auto-run on away` is that word for local commits: never for a push, a merge, a tag or an amend of a pushed commit.
- Scope: every commit, push, merge and publish
- Why: the user owns what leaves the working tree.

## G2 - Run the pre-commit checkpoint first
<!-- id: g2 -->
<!-- locked: checkpoint -->
- Rule: when a non-trivial commit, a `git push`, or merging or opening a change request by any route is next, the FIRST action is the `habits-commit-checkpoint` Skill call, before the command runs. It writes the `<data root>/state/approvals/COMMIT-GATE` receipt, or the same-shaped `<data root>/state/approvals/PUSH-GATE` receipt for a publish.
- Scope: commits, pushes, change-request merges and openings
- Why: `guard-ungated-commit` blocks a commit, a push and a merge without a fresh receipt, through any tool; opening a change request publishes its branch.

## G3 - Never lose work
<!-- id: g3 -->
<!-- locked: safety -->
- Rule: a discard of uncommitted work or a stash - `git reset --hard`, `git clean -f`, a checkout or restore over uncommitted changes, `git stash drop` or `clear` - goes to the user's permission prompt through the stack's rm guard, which names what it loses, so it takes no ask of yours first; where hooks are off, ask first. Ask before what no guard judges: `git branch -D`, an amend or rebase of a pushed commit; force-push only with `--force-with-lease`; know the undo before any non-trivial git (rebase, cherry-pick, recovery).
- Scope: discards, history rewrites and recovery
- Why: a forced push or a botched rebase loses work nobody can get back.

## G4 - No AI attribution
<!-- id: g4 -->
<!-- locked: attribution -->
- Rule: never mention yourself - no AI or assistant attribution in commits, branches or pull request text.
- Scope: commit messages, branch names, pull request text
- Why: a deliberate override of the platform default.

## G5 - Never bypass a check
<!-- id: g5 -->
<!-- locked: checks -->
- Rule: never skip a hook or a signature - no `--no-verify`, `--no-gpg-sign` or `-c core.hooksPath=` - unless the user says so for that command.
- Scope: commits, pushes, merges
- Why: a hook or a signature is the project's own check; skipping it ships what the check exists to stop.
