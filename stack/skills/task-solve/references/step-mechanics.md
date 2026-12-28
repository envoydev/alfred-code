# Solve Task - step mechanics

Read by `task-solve` at step 3 APPROVE, before the approve ask is built; complete on its own.
The rules here are each applied at the step named: the mode-fit rule (step 3), the APPROVAL
stamp's write mechanics and lifetime (step 3 onward), the agents-mode dispatch rules and the build
bar (step 4), the background-run line (any wait of minutes), the reviewer-fit rule (the step-4 stop), the conformance run (step 5), and the purge, the sibling hand-off and the
doc-drift surface list (step 6). The
step-3 stop's `Result:` line carries `mechanics: read` - the line that proves this file was loaded
this cycle, not remembered from an earlier one.

## Contents

- Mode fit - the step-3 approve ask
- The APPROVAL stamp - writing it, and its lifetime
- Agents and serial-seats dispatch - step 4
- The build bar - every mode
- Background runs - the one start line
- Reviewer fit - the step-4 stop's recommendation
- Conformance - step 5
- The step-6 notes purge
- The sibling hand-off - step 6
- New scope after Completed - step 6
- Doc-drift surfaces - the step-6 close line
- Failed work under auto-run - a build task still red after its repair route

## Mode fit - the step-3 approve ask

Three build modes, the recommendation decided per plan by the `Execution:` verdict that
`habits-execution-strategy` gave for it, the reason in the option's description:

- **session** - `task-implement` runs the tasks in this chat. Fits when the tasks are few,
  serial, or one stack's.
- **agents** - each task card goes to its stack's `<stack>-implementer` seat, up to `ALFRED_CODE_MAXIMUM_RUN_AGENTS` at once (default 5),
  frontmatter models unless the user names one. Fits when the plan holds independent tasks that
  can build in parallel (the measured multi-slice exception: built inline, such a plan cost a
  multiple of its dispatched build).
- **serial seats** - each task card goes to its stack's `<stack>-implementer` seat, ONE at a time, in the shared tree. The
  session edits and builds nothing while a seat runs, so no two builds touch one `obj/bin`. Fits a serial plan of 4 or more
  task cards, each owned by one stack's seat, where the cards depend on each other or share a build output. Its dispatch rules are
  'Agents and serial-seats dispatch' below, the approval stamp first.

The verdict maps straight to the mark: `parallel seats` recommends agents; `serial` with 4 or more task cards recommends serial seats;
`serial` with fewer cards, and `batched`, recommend session. A pick of serial seats is recorded as `approve --mode serial`, never `agents`, so a resumed build
dispatches one seat at a time. The approval is recorded (`approve`) after this ask is answered, quoting the answer - never
in the same step as the gate block, ahead of the ask. A plan whose cards own their files and verify alone recommends agents - building
it one card after another loses time and buys no quality. A fixed default is not a recommendation. Agents and serial-seats modes exist only where subagent dispatch is
available; where it is not, the ask offers session only and says so.

AskUserQuestion takes 2 to 4 options a question. Where the fresh-session option makes a fifth, drop one first:

- In this approval ask and in the merged path's, drop the seats option that fits least: agents where the verdict is
  `serial` with 4 or more task cards, else serial seats.
- In the blocked-task ask, drop 'Wait for the blocker to clear'.
- In `task-implement`'s `<task> FAILED` ask, drop 'Continue inline'.
- Name the dropped option in the question, so a typed answer can still pick it.

Where this session's chat already holds the user's answer to the same stop - design mode, reviewer; the stop is its ask template's first line - the next run takes it as the default: state the pick in one line and go on. Ask again when the flow's size label (`Size: <trivial|small|standard|cross>`) differs from the earlier run's, or the user's words name another choice. A pick you no longer see after a compaction is asked again. The step-3 approval ask is never defaulted: a reused build mode never answers it, the mark stays the mode-fit verdict's, and the user still answers.

The approval ask, the merged path's too, repeats each `Outside:` and `Act:` line of the plan, word for word (`habits-plan-writing` holds the forms): only a line in a question the user answers themselves opens; an answer auto-run gave opens none.

## The APPROVAL stamp - writing it, and its lifetime

The waiver's root stamp, its `AUTO` first line and the 'an earlier session's stamp is not consent' rule
are in `SKILL.md`, and step 4's per-plan APPROVED stamp is under 'Agents and serial-seats dispatch' below; these are the mechanics around both.
The waiver's stamp is written when the session's own decision lands.

- A relative write follows whatever cwd the shell drifted to, and the dispatch then bounces
  because the guard reads the absolute path.
- If BOTH the Write tool and an absolute-path Bash write are refused by the harness's classifier,
  stop and put the choice through AskUserQuestion - 'Retry the stamp (Recommended)' / 'Run this stage inline' -
  rather than retrying blind or dispatching around the gate.
- A question the idle timeout closed is no answer: its result opens 'No response after' and says the user may be away from keyboard, even when it carries an option already selected - write no APPROVED or AUTO line from it; re-ask, or stop and say what waits.
- **Lifetime.** This hand-written AUTO stamp lives until step 6's close deletes it or the session ends (the hook's session stamp is never deleted - step 6 deletes its run marker) - a
  resumed session re-writes it only from the user's waiver words typed in THAT session, else the
  next dispatch asks. Step 6 ends the marker by printing the close: the Stop hook reads its `Result:` and `Leftovers:`
  lines and removes the file, so never delete it by hand. Step 4's
  delete-when-fan-out-completes applies to per-plan APPROVED stamps, and a step-5 punch-list
  re-dispatch under AUTO rides the still-live waiver. A plan completed after the stamp was written
  spends it too: the dispatch hook passes no seat on it, so a next run needs the user's waiver words again.
- **The hand-written stamp goes LAST.** Step 6 deletes it only after the close stop's ask is answered, or after
  the close printed when nothing is pending - never before the ask. With the stamp gone the hooks read the session
  as attended, so the ask waits for a user who is away (usage audit 2026-11-03: deleted first, a close ask sat 3.8 hours).
- **Under auto-run neither the commit nor the push is an ask** - the ask hook refuses both. A commit the user's typed
  words asked for runs `habits-commit-checkpoint` with no ask. Any other diff stays uncommitted. That diff and an unpushed
  commit are each a `Leftovers:` line. Two typed forms differ: after `on present` both are asked, and `on away` is the
  word for a local commit (never for a push).
- **Under AUTO the run has no person to ask** (audit 2026-10-10, sessions 5e550025 and 5e550040: an overnight run
  asked for a fresh session nobody could take, and a waived close printed none of its fields). So the fresh-session
  offer and the post-compaction hold are logged, not asked - the hooks read a live AUTO stamp as unattended - and the
  fresh-session option is never taken, since nobody is there to paste the resume block. Every stop still prints its
  `Result:` / `Progress:` / `Leftovers:` lines, and the close its receipts (bold labels count, a table does not): they are the user's first sight of the run.
- **The fresh-session numbers are this stop's.** The stop-contract hook injects the carry and the cold floor at each
  stop; a figure injected at an earlier stop is stale (5e550140 quoted a 74-minute-old 192k while the request carried
  284.5k). An idle gap is the clock route's `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` (default `cache`: the prompt
  cache's own life - 5 min or 1 h, else 1 h; an explicit hour count overrides): the prompt that ends it is offered the
  fresh session by the hook, and the next ask lists it.
- **The plan page under the waiver.** The plan approval stop (step 3, or the merged-path ask) can take its recommended option without an ask. It still runs the plan page check first. Then its `Result:` line carries `page: <the page path>` where a page exists.

## Agents and serial-seats dispatch - step 4

Each task card goes to its stack's `<stack>-implementer` seat, dispatched exactly as the roster
spells it - a flat fan-out with the main
session the only orchestrator. Agents mode sends the cards at once; serial seats (`approve --mode serial`) send ONE card at a
time and start the next only when that seat's report has landed. Every rule below holds for both:

- **The stamp first.** Write the approval gate file first - first line `APPROVED <contract_version> - "<the step-3 answer, verbatim>"` (under auto-run the hook's `AUTO` stamp already stands - leave it)
  (the dispatch hook blocks an unstamped implementer). It is the plan's own - `<plan id>` is the plan folder's name. Write the stamp at the ABSOLUTE path `<project root>/<data root>/state/approvals/<plan id>/APPROVAL` with the Write tool, and give every implementer brief the line `plan: <plan id>` - the dispatch hook passes a brief only on its own plan's stamp. DELETE it when the fan-out completes,
  before the step-5 stop: a live stamp can authorize an unrelated dispatch for up to 8h.
- **The contract version.** MINT it - `<the date of the plan's Approved: line as show prints it>-<plan slug>` - and put it in EVERY
  dispatch prompt verbatim, with the seat's literal note name:
  `note: <feature>/<contract_version>/<seat>/<task>` (the seat stores its note under that name on the handoff bus).
- **The card's docs anchors ride the brief** - the `docs.js where <file>` section ids the design
  read for the card's files - so the seat reads those sections instead of re-orienting or skipping
  it (measured: 0 docs reads in 18 of 18 seat transcripts whose briefs named none).
- **No isolation.** Dispatch into the shared tree, never a separate worktree: the seats build on the
  plan, keys and files this cycle has not committed, which a worktree cut from HEAD does not hold
  (measured: a worktree seat stopped and re-dispatched). Serial seats work in the shared tree too.
- **No `model:` override.** The seat's frontmatter pin is its model; a dispatch names one only when
  the user did. An execution method the user named (a subagent-driven one) sets the ORDER of the
  dispatches, never the seat type or its model (measured: 19 of 19 dispatches overridden).
- **Fast seat gates.** Each seat's green gate stays fast - build + fast tests, never integration
  replays or another minutes-long run; the slow full run happens once, in this session, at the
  step-5 review / step-6 done-gate. A red build/test routes per the repair-agent rules; tick the
  plan's status file per task as reports land.

## The build bar - every mode

Every mode builds to the bar `task-implement` and every `<stack>-implementer` seat carry - the
quality loop's five stages met on the first pass, comments carrying the why, each judgment call
decided against the codebase's precedent - and the plan's decisions grow through `decide` as they
land: recorded directly in session mode, folded in from each seat's `decisions:` report lines as
its report lands in agents or serial mode. A mid-build how-to-build question is a protocol violation.
Build-time stops are for what the BUILD cannot decide - scope beyond the plan, a decision the plan
left open that the code now forces, an EXTERNAL blocker (a dependency down, a credential missing, a
locked file), and a task still red after its repair route (the resolver seats, then one scoped re-dispatch): each is the blocked-task ask - except under auto-run, when the run puts no blocked-task ask and acts by cause: 'Failed work under auto-run' below. A tool the environment blocks is not yet a blocker: `task-implement`'s in-session route
comes first. A return with no closing status line - a seat stopped at its `maxTurns` (Claude Code marks the output partial from 2.1.246) or killed mid-task - is never DONE and never resumed as-is, since a resume hands a runaway a fresh budget: re-dispatch it ONCE with a scoped resume brief (its handoff note and partial diff name what landed); a second status-less return from that task goes to the user as BLOCKED.

## Background runs - the one start line

A run of minutes (a suite, a container build, a migration, a CI run) is watched by ONE wait whose
command ends on the result or a crash - a background `until` on the result line, or a `Monitor` whose
filter matches the success line AND every failure signature and exits on either. Its start gets one
line to the user: what runs, and when it should finish. Then the turn says nothing about it until
that wait ends - no reply per sample or per poll (measured: 35 short finals of progress cost ~5.07M
tokens in one session, 23 pings ~4.82M in another) - and never goes silent past the finish time it
gave: a run still going then gets one line with the new estimate (measured the other way: users asked
'is it still running?' 3 and 2 times when nothing was said).

## Reviewer fit - the step-4 stop's recommendation

Three options, one recommended, reason stated:

- **'task-verify-code in-session'** - a routine diff: no dispatch, stays in this context.
- **'the stack's `<stack>-verifier` seat'** - the diff is large, trips a risk trigger (auth,
  migration, concurrency, security, a big refactor), or was built in this session and deserves
  eyes that did not write it; frontmatter model unless the user names one.
- **'skip'** - straight to step 6's done-gate; never the recommendation.

For a broader sweep the user can run `/review-code --depth deep` themselves - it is not part of
this flow. The user can inspect the diff themselves at this stop before answering.

The session-pick default in 'Mode fit' above covers this stop: a reviewer the chat already holds is stated in one line, not asked again; a reused pick is never `skip`.

## Conformance - step 5

The reviewer the step-4 stop chose RUNS: a Skill tool call on `task-verify-code`, or an Agent dispatch
of the seat - reviewing from memory of an earlier load is not running it, and a COMMIT-GATE receipt may
only name a review that ran. Point it at the plan folder's Markdown - its task cards and `## Decisions` - and give it the build record: run `show --full` and paste its output under a `Build record` heading.
Deviations and findings become a punch list routed back to step 4 - and the fix delta gets the SAME
reviewer again before anything is stamped: a punch-list fix is unreviewed code. Then the body's
`Conformance:` stamp.

**The findings ask's mark.** 'Fix now' keeps the mark while a BLOCKER or MATERIAL is open in the
request's area - the code this diff changed, or a behaviour the `Asked:` line names - under AUTO too:
deferring it ships the defect the user came to have fixed (usage audit 2026-11-03: a run marked 'Close
now' over an in-area MATERIAL, and the user had to push back). The mark moves to 'Close now' only when
every open finding is MINOR or outside that area. With nothing open, the stop is the step-done ask.

## The step-6 notes purge

**The purge is counted, not claimed.** At close, from the project root: `node .claude/hooks/handoff.js left <feature>` with the feature's slug - its first line counts what is left of the feature's handoff notes, each listed `note <name>` below it, read from the bus, so no recollection decides it; an unreadable store prints no number and exits 1. Above zero the close is not done - purge the rest, then count again. The evidence table and `Deviations:` are read from `show --full` - its `## Tasks` and `## Deviations` sections.

## The sibling hand-off - step 6

A change a sibling repo must follow is written as a task card under
`<docs-path>/work/cross-project-tasks/` (the cross-project write guard blocks the sibling's tree), after reading the sibling's actual source: for each client action the card tells the sibling
to wire, its handler there, and each backend route that handler calls confirmed to exist in THIS repo (one grep
over the endpoint files) - a route that does not exist leaves the bullet out. The close then prints it beside
the card as the docs-root rule's hand-off block, ready to paste into the sibling's session, so nobody has to ask for it inline (measured:
the 12th 'write it here as markdown' ask in one project, each a full-context turn). A reply drafted for
another session waits for the commit / publish answer, so every id it quotes is final.

## New scope after Completed - step 6

New scope arriving in-chat after `Completed:` is a NEW cycle in a NEW plan folder (a completed plan takes no further write - it is a record, never appended to) - re-enter step 1, or state in one `ungated: <why>` line that the work runs outside the cycle; never build it on a casual 'yes, add it'. A change a sibling repo must follow is handed off as a FILE in THIS repo - a task card under `<docs-path>/work/cross-project-tasks/` - and printed as a paste-ready block, by the sibling hand-off rules above.

## Doc-drift surfaces - the step-6 close line

**An open publish, checked before the close's push ask** - a fix to a branch whose push or pull request the user asked for in this session, still open, is part of that publish. Ask the second push form ('You asked for this push'), its push marked, never the Hold mark. The push still needs that answer or the user's typed words. Where it stays held, the close opens with 'PR #<n> does not have this fix', or with no pull request '<branch> on the remote does not have this fix'.

**Doc-drift awareness** - one line at most in the close report, never auto-run, by the surface list below.

An architecture-critical surface, any one of which earns the close report's one-line pointer to
the architecture capture: a schema / EF migration, a new module or project, a moved boundary or
dependency direction, a changed cross-stack seam or eventing contract, a new external dependency.
Such a change names `/capture-awareness architecture` (diff-scoped, cheap); substantial code + tests with the
coverage doc absent or stamped before the change names `/capture-quality test-coverage-quality`.

A build, test or run command this cycle proved wrong - a red the documented command gave and a changed
flag or path turned green - is doc drift too, whatever the code surface: the close line names the
AGENTS.md line or the run-book section (`<docs-path>/awareness/RUN-AND-DEBUG-AWARENESS.md`) that still
prints the old command, beside the command that worked. A plan's `## Decisions` entry is not that
record - the plan closes, the run book is what the next session reads.

Never edit `status.json`, `scoring.json` or an approved plan: the script is the only writer. Flat plans (until 4.0.0): a plan that is a single file is stamped in the file, by the closing section of the plan shape the build reads.

## Failed work under auto-run

Under auto-run, a re-scope changes the approved plan, and the hook answers any ask with its
Recommended option, which is the re-scope. With `on present` the blocked-task ask is put to them, and the rest of this
section does not apply. Else the run puts no blocked-task ask (`SKILL.md`, step 4). In session mode it
also skips `task-implement`'s `<task> FAILED` ask, whose marked option stops the build. It acts by cause:

- A task blocked by something outside the run (a credential, a service, a decision only the user can make) is marked blocked with its need:
  `node .claude/hooks/plan-status.js block --task <n> --plan <the plan folder>`, with `needs:` on stdin. List it under
  Left for you. The run builds the tasks that do not need it; it never re-scopes the approved plan alone.
- Scope beyond the plan: the task is marked blocked as above and listed under Left for you; the run builds none of the
  extra scope. A decision the plan left open that the code now forces: the run takes the option the codebase's precedent
  favours, records it with `decide` (`precedent:` names the evidence) and goes on.
- A build task still red after its repair route (the resolver seats, then one scoped re-dispatch; in session mode, the
  route `task-implement`'s fifth-red ask picks) takes 'Keep it apart and go on' and follows the steps below. Its work
  goes to a `wip/` branch with a note, the working branch keeps none of it, and the tasks that do not need it go on.

In session mode that route has an end: `task-implement` puts its fifth-red ask once for a task, and the pick gets at
most five more red runs of the gate, a resolver seat's own counted. After the fifth, or at once where the pick is
'Stop', the route is over: the task is kept apart, and that ask is not put again.

Each `git` step below is its own Bash call - the commit gate reads the branch before a command runs, so a switch typed
beside a commit is gated. A plain `git add` beside the commit in one call is the one allowed pair.

0. At each task's start, in every mode: `node .claude/hooks/plan-status.js start --task <n> --plan <the plan folder>`. It
   records the tree's changed paths and a hash of each.
1. `node .claude/hooks/plan-status.js fail --task <n> --wip-branch wip/<feature>-t<n> --plan <the plan folder>`, the note
   as `why:`. Add `--waited` when the run waited for the user during the task - a question, an approval, a permission prompt - so that the plan's Time section leaves the task out of its ratio; where the call answers `unknown flag --waited` (an older engine), run it again without the flag, then go on with the move below. Where the call answers `unknown flag --wip-branch` (an older engine), run `fail --task <n>` again with only its `why:` (no `--wip-branch`, no `--waited`), run no step 2, leave the task's paths in the tree, list them under Left for you and name `/alfred-code:update` there. Give each engine call its stdin (`why:`, `choice:`, `precedent:`, `needs:`) as a quoted heredoc, `<<'EOF'`:
   the permission hook parks the unquoted form while the user is away. Where that branch name is taken, add `-2`; from then on use the name on the `wip-branch:` line, in every
   command below and in the close. Then `node .claude/hooks/plan-status.js decide --plan <the plan folder>` with
   `choice:` and `precedent:` on stdin: `choice:` is the note - the failing command and its last error line, what was
   tried, the next thing to try, the branch - and `precedent:` is `no precedent - failed task kept apart`, so it reaches
   the plan's `## Decisions`. `fail` creates no branch; it prints what to move:
   - `move: <path>` - a path the task added or changed, listed in the plan or not.
   - `mixed: <path> - dirty at the start; its earlier text is blob <hash>` - the task changed a file that was dirty when
     it began. Where a `move:` line lists it too, it goes to the branch whole: name it as 'mixed' in the note, with
     `git cat-file -p <hash>`, so the morning reader splits it. A `mixed:` path with no `move:` line - the task cleaned
     it back - stays in the tree and its earlier text lives only in the blob: the note carries the
     `git cat-file -p <hash>` command, and the file is listed under Left for you.
   - `kept: <path> - task <id> changed it` - another task holds it. Never move it: it stays for that task's commit.
   - `wip-branch: <name>` - the name the commit gate now knows. It prints only where a `move:` line does, or a `!!` line
     sends the paths to the hand list: with no `move:` line nothing goes to a branch.
   No `move:` line and no `!!` line (tasks started together, every path `kept:`; a credential-file or Time section `!!` line below does not count): there is no branch. Run no step 2 and no
   `git switch -c`; `Start here:` names no branch for that task; list its paths under Left for you, and keep them out of
   every other task's commit checkpoint.
2. Run step 2 on the move list or the hand list - where `fail` printed `move:` lines and no `!!` line (a credential-file or Time section
   `!!` line apart), or the hand list below. Run these, each as its own Bash call:
   - `git switch -c wip/<feature>-t<n>` - the name on the `wip-branch:` line, a `-2` included
   - `git add -- <the move: paths>` (and each `mixed:` path that has a `move:` line)
   - `git diff --cached --name-only` - it lists only the `move:` and `mixed:` paths (the hand list, where step 2 runs on
     one). Anything else staged is the user's or another task's: take the commit-did-not-land route, and unstage none of it.
   - `git commit -m 'wip: <task> - <the note's first line>' -m '<the failing command and its last error line; what was tried; the next thing to try>'`
   - `git switch <the working branch>`

   Single quotes keep a backtick, `$(...)` and `$VAR` in an error line from running or expanding. Double quotes either
   fail at the gate or change the text, so use single quotes: keep `'` and every `GIT_` name out of both texts. The
   permission hook parks a commit text that holds `<`, `>`, `$`, a backtick, `=` or the word `tee`, so copy the error line
   into both `-m` texts with each of `<`, `>`, `$`, a backtick and `=` replaced by a space and the word `tee` left out
   (`expected 2 > 1 at Object.<anonymous>` becomes `expected 2   1 at Object. anonymous `). The commit carries the whole note, so
   `git log wip/...` holds it without the ledger. The gate lets this commit through with no review receipt, and only
   this one: a `wip:` subject, on the recorded branch, with auto-run live and the user away. Never push the branch.

   **A commit did not land** - the gate refused it, a project pre-commit hook fails, or the index held more than the
   paths. Where step 2 ran, unstage and switch back: unstage only the paths this run added for the move
   (`git restore --staged -- <those paths>`) - the start record hashes the working tree, not the index, so a path the user
   staged before the run cannot be told, and any other staged path stays - then switch back to the working branch (the
   changes come along). The `wip/` branch is empty: delete it with `git branch -d <the name>` after the switch. `Broke:`
   names the task, 'no branch' and the note's first line; `Start here:` names the top Left for you act. Leave the paths in
   the tree, name them in the note (`decide`) and under Left for you, and keep them out of any commit checkpoint. Never
   `--no-verify`, never hunt for a receipt. A git call the permission hook parks while the user is away - its message
   names the call - is not retried, reshaped or routed around: list that call under Left for you.
3. `node .claude/hooks/plan-status.js block --task <d> --plan <the plan folder>` on each task that depends on it, its
   `needs:` naming the failed task.
4. The close names it: `Broke:` carries the task, its branch and the note's first line; `Start here:` gives
   `git switch wip/<feature>-t<n>` (the name on the `wip-branch:` line) and the next thing to try. A task with no branch -
   nothing moved, or the commit did not land - has 'no branch' on `Broke:`, and `Start here:` names the top Left for you act.

A `!!` line from `fail` changes step 2:

- `!! <path> - a credential file, never read or moved ...`: the engine does not read such a file (a key, `.env`, `.npmrc`).
  It changes no step. List every such path under Left for you, by name and unchecked, and keep it out of every commit.
- `!! <id>.md: <why> - Time section not written`: the plan document's Time section was left as it was. It changes no
  step: the move goes on. Name the line in the close.
- `!! the branch record could not be written ...` or `!! no session id ...`: the commit gate will not pass the commit, so
  run no step 2. Leave the paths in the tree and list them under Left for you.
- `!! the move waits: task <ids> in_progress ...` - in agents mode the seats share one tree, so the move waits until no
  other task of the wave is in progress. Block the dependents now and start no new task until the move is done; the
  block itself is step 3. Finish the tasks already running, wait for the other tasks to end, then run the same `fail` again; the repeat call
  prints the same paths.
- `!! no start record for task <id> ...`, `!! task <x> ran beside task <t> with no start record here ...` or
  `!! git could not be read for task <id>`: the call printed no `move:` line. List the task's paths by hand from
  `git status`, leave out every path another task of the run changed and every path another task's card owns, name the
  list in the note, then run step 2 on it.
