---
name: task-solve
description: "Use to run a task through the gated single-chat vertical - 'run the task cycle', 'build this with approvals', 'with my sign-off'. Not a one-line edit."
disable-model-invocation: true
argument-hint: "<the task, feature or bug>"
---

# Solve Task - the gated single-chat vertical

## When to use

- One task in this chat - not the dispatched multi-agent flow (task-solve-cross), not greenfield, not a one-line edit.

## State - the plan folder is truth and cursor

- **The plan folder** (`<docs-path>/work/plans/<feature>/`): `<feature>.md` the design, frozen at approval; `status.json` every stamp, tick and the resume note - the one cursor (step, modes, next task). Each stop runs `cursor` before its ask. Never edit `status.json`, `scoring.json` or an approved plan: only the script writes. On any conflict, the folder wins.
- **Handoff notes** (`node .claude/hooks/handoff.js`) are the seats' hand-offs in agents and serial modes
  (`<feature>/<contract_version>/<seat>/<task>`), never a second cursor.

**On invocation, resume before starting** - both before step 1, in this order:

1. `node .claude/hooks/handoff.js left <feature>` - always, a new request included (the seats' notes, by name).
2. Only when `<docs-path>/work/plans/<feature>/` exists: `node .claude/hooks/plan-status.js resume --plan <that folder>`.
   A new request has no folder yet - skip it, never guess an id.

A cycle mid-flight resumes at its cursor, never a passed step. A resume paste that lands in a chat still holding the earlier cycle's conversation (no
`/clear` between) is answered with one line - `/clear first, then paste it again` - and nothing else.
A NEW cycle after a finished one here offers the fresh-session hand-off
in its first ask, after the in-session option.

Invoked with no request and no plan to resume, the one reply is an ask for the task - nothing runs before its answer.
Notes an earlier run left: read `references/full-spec.md`.

## The stop contract

A stop IS one AskUserQuestion call: report THREE named fields, then put the next move through the
AskUserQuestion tool - EVERY stop, step-done ones too.

```
Result:    <one line> - <the artifact path>
Progress:  <N> of <M> steps
Leftovers: <what this run started and did not finish | none>
```

`none` is an answer, an omitted line is not.

These fields go with a flow stop and with the close. An answer to a side question carries none of them. A step
that waits is named: `Progress: 3 of 4 steps - step 4 waits for your OK: commit`.

**Every ask marks exactly one option `(Recommended)`, listed first** - the move this stop's rule
recommends, the reason in its description. A multi-select question marks one option too - or asks each judgment item as its own yes/no
question; every option marked reads as a blanket approval. The templates mark the usual pick;
a stop's rule may move the mark, never add a second. A step-done stop:

```ask
<Step> done - <artifact path>. Continue to <next step>: <the one reason it is next>.
- '<Next step> (Recommended)' - <what it does, in one line>
- 'Route back to <step>' - <the gap>
- 'Resume in a fresh session' - required past the fresh-session trigger below
```
A reply that ASKS is no pick: answer it and end the turn - the stop stays open. Concrete
options; free text comes through the built-in Other. Without such a tool, list the same options in plain
text and END THE TURN.

**The fresh-session resume.** A fresh session (`/clear`) resumes from the plan folder alone. Once the cycle has crossed the install's
fresh-session trigger (400,000 tokens on a window of 1M or more, 280,000 on one of 300k up to 1M, 180,000 on any other), spans hours, or resumes after an idle gap past the cache, the fresh-session resume IS one of the next ask's
options - every ask until it is taken or the cycle closes. Below all three (a new cycle's first ask and the compaction stop aside), no ask
carries it and no resume block prints unless the user asks; hours and gaps are the hook's clock, never your guess.
The stop-contract hook injects the two measured numbers (this session's carry per message, a fresh one's cold floor): quote THIS stop's, or say they are unmeasured.
Mark the fresh option only when a hook's fresh-session text in this session says a fresh session pays back, and then it goes first, the in-session option after it unmarked; on Claude Code the stop-contract hook drops it where one does not, and when that leaves one option it refuses the ask - then take the option it names.
HONOR the answer: when the user picks it, the turn ENDS with this
block, after the answer - no new work in this chat. The fence holds the command alone: `cursor` put the step
in the resume note.

````
**Resume in a fresh session** - in <the project root>, type `/clear`, then paste and send:
```text
/task-solve <the plan folder>
```
Next: <its first move> -> <the steps left>.
````

**Autonomy waiver (AUTO).** When the user explicitly asks for a no-stops run ('run all
recommended without asking me'), never self-authorize silently - write `<project root>/<data root>/state/approvals/APPROVAL`,
first line `AUTO - "<their words, verbatim>"`, say in one line that stops are waived, and take each stop's recommended option; the
pre-commit checkpoint and its receipt still apply. A session past the trigger, or one that already closed a cycle, first puts ONE ask - 'Start AUTO here (Recommended)', then the fresh-session resume - and AUTO starts after its answer. The stamp is the dispatching session's own, deleted at its own close; an earlier session's leftover stamp is not consent. `references/step-mechanics.md` holds the rest.

## Size first

State the size in ONE line before anything else - `Size: <trivial|small|standard|cross> - <the
signal that decided it>`, never below the `size floor:` the full-spec check prints (run it first, on
every size) - then run only that row's steps; it rides the first stop's `Result:`, `Spec:` beside it.
Print it as its own chat line the moment `spec-check.js` returns - before any skill load, urgency included;
`Result:` repeats it, never replaces it.
The size can be raised mid-run, never lowered - re-checked before a trivial or small close
(`references/full-spec.md`); a small close's `Result:` carries `review: <reviewer> - <its verdict>`.

| Size | Signals | Steps that run |
|---|---|---|
| trivial | one file, no new dependency, no behaviour a test would see (typo, comment, format, rename inside a file) | edit -> scoped check -> close. No design, no audit, no stop |
| small | up to 3 files in one domain, no new dependency, no public contract touched | plan inline -> build -> `task-verify-code` inline, no ask -> `habits-done-gate` -> close. One stop, the close |
| standard | anything else in one domain | the full gated vertical below |
| cross | more than one domain | the cross-domain orchestrator (`/task-solve-cross`, the user's command) |

Floor: auth, secrets, input parsing, permissions, a public contract or a migration is never below
standard.

## Full spec - design and audit as one step

On `standard`, the same check decides this step - `references/full-spec.md` holds what a FULL spec names and how to run `scripts/spec-check.js`; any doubt keeps every gate below. State its verdict in one line, `Spec: <full|not full> - <path> - <its reason>`.

Its `path: gated` is final. Its `path: merged` you may raise to gated, never lower.

On `path: merged`, steps 1 and 2 are ONE step, run by `references/full-spec.md`. Step 3's read and its `habits-execution-strategy` load come first (`mechanics: read` in `Result:`), then the audit's eight-field block printed as recorded through `gate` - never the bare verdict. Before the ask, run `node .claude/hooks/plan-status.js page --plan <the plan>`. On `due`, load `habits-explain-topic` and write the page by its plan track. On `current` or `off`, write nothing. On any other exit, say `Plan page: not written - <its line>` and go on. Name the page path in the question when a page exists. Then ONE ask in place of step 3's:

```ask
Full spec - designed and audited in one step (<the Passes: line>; <the Gated: verdict>). Build it as planned <in this session | through the seats>: <the mode-fit reason>. Plan: `<plan path>`
- 'Build as planned - in this session (Recommended)' - <why the tasks fit one chat>
- 'Build as planned - dispatch the agent seats' - <independent tasks that build in parallel>
- 'Build as planned - dispatch the seats one at a time' - <4+ serial cards in one tree>
- 'Not yet - changes needed' - edit the plan, or I ask what to change
```

Stamps as steps 2 and 3 (`gate`, `approve --mode <session|agents|serial>`), and the mark follows step 3's mode-fit rule.

## The steps

Each step that names a skill INVOKES it via the Skill tool, again on every new cycle, even when an earlier cycle loaded it. Except a capture a step-6 close-out
line names: a POINTER for the user to type, never a call.

1. **DESIGN** - run `task-design`, with `habits-clarify` loaded first, once the `Size:` and `Spec:` lines
   are printed. It writes and syncs `<feature>.md`, design rules settled IN it. Copy each number, period, count or list in the request verbatim into the plan's task line; an open point in the request is asked, or under auto-run settled from the request's own words and named in the next reply - never guessed. *Stop* -
   none on a full spec (above).
2. **GATE** - run `task-verify-plan` over the plan in the mode step 1 ran - no mode ask. It
   records its eight-field block through `gate`: `Gated: passed`; `passed - <N> fixes applied` for the
   non-judgment fixes it landed in this step, each named in the stop's `Result:` line; or the gaps,
   which route back to step 1 on the user's word. A `judgment` item is never applied in-step - each
   gets its own ask:

   ```ask
   Audit judgment: <the item>. Keep or apply?
   - 'Keep the plan as written (Recommended)' - the plan stands
   - 'Apply it to the plan' - <the audit's reason>
   ```

   A declined audit goes through `gate` as `Gated: skipped by user - <their words>`, the rest `NOT RUN` -
   never a faked pass. *Stop* - except on a pass with no open item, where step 3's approval
   ask is this stop too ('Not yet' is the route-back).
3. **APPROVE** - Read `references/step-mechanics.md` now - it holds this ask's mode-fit rule and steps 4-6; this stop's `Result:` line carries `mechanics: read` as the receipt. Then load
   `habits-execution-strategy` (the Skill tool); its `Execution:` line is the
   mode-fit reason. Before the ask, run `node .claude/hooks/plan-status.js page --plan <the plan>`. On `due`, load `habits-explain-topic` and write the page by its plan track. On `current` or `off`, write nothing. On any other exit, say `Plan page: not written - <its line>` and go on. Name the page path in the question when a page exists. Then present the gated plan; ONE question puts the gate, its
   options each NAMING the mode:

   ```ask
   The plan is gated. Build it <in this session | through the seats>: <the mode-fit reason>. Plan: `<plan path>`
   - 'Approve - build in this session (Recommended)' - <why the tasks fit one chat>
   - 'Approve - dispatch the agent seats' - <independent tasks that build in parallel>
   - 'Approve - dispatch the seats one at a time' - <4+ serial cards in one tree>
   - 'Not yet - changes needed' - edit the plan, or I ask what to change
   - 'Resume in a fresh session' - required past the fresh-session trigger above
   ```

   The mark moves to the seats option when the mode-fit rule picks it for THIS plan, and to the fresh option where the resume rule above marks it. Approval and mode arrive as one answer; an Other answer
   with no mode is re-asked, never defaulted (a mode the invocation named leaves approve / not-yet).
   Record it with `approve --mode <session|agents|serial>` after the answer, quoting the pick as the approval
   words.
4. **BUILD** - per the approved mode:
   - *session*: run `task-implement` (it ticks tasks via the script).
   - *serial seats* (`approve --mode serial`): the agents dispatch, ONE seat at a time; the session edits nothing meanwhile.
   - *agents*: fan the task cards out to the matching `<stack>-implementer` seats, each dispatched exactly as the roster spells it, by the
     step mechanics' dispatch rules.
   A fallback from what the request asked ('if possible', a source that lacks it) is named in the next reply, in one line.
   Every mode builds to the step mechanics' bar and build-time stop list. State what blocks
   and what is done, then ONE ask - never 'retry the same command' or 'you run it':

   ```ask
   <What blocks task N>. <The in-session route> finishes it here - the task cannot close without it.
   - 'Re-scope around it - <the in-session route> (Recommended)' - <what the route does, one line>
   - 'Keep it apart and go on' - its work goes to a wip/ branch with a note, and the run builds the tasks that do not need it
   - 'Drop the blocked part and close on the rest' - <what stays unbuilt>
   - 'Wait for the blocker to clear' - stop until you say go
   ```

   Auto-run: no ask (`## Failed work under auto-run`).

   The harness compacting the context mid-build is a stop too (under AUTO, one line, then continue):

   ```ask
   Context compacted during task <N>; the status file holds every tick. Fresh: <the cold floor>, here: <carry>.
   - 'Continue the build here (Recommended)' - on the compacted summary
   - 'Resume in a fresh session' - the resume block ends this turn; this chat stops here
   ```

   *Stop* at the build's end, choosing step 5's reviewer. Its first sentence is
   the gate's verdict line, quoted; a red the run root-caused outside the diff is quoted red,
   its cause named, never called green:

   ```ask
   <The gate's verdict line, quoted>. Review it <inline | through the seat>: <the reviewer-fit reason>.
   - 'task-verify-code in-session (Recommended)' - no dispatch, stays in this context
   - 'The <stack>-verifier seat' - isolated eyes, frontmatter model unless you name one
   - 'Skip - straight to the done-gate' - stamped as skipped
   ```

   The mark moves to the seat when the reviewer-fit rule picks it for the whole diff.
5. **CONFORMANCE** (unless skipped - `conformance` with `skipped:` the user's words) - INVOKE the reviewer chosen at the step-4 stop, and
   re-review each punch-list fix, by the step mechanics' conformance rules. Record
   the verdict with `conformance`, `verdict:` and `reviewer: <reviewer>, <the pass that cleared the last fix delta>`. The stop's
   `Result:` carries the review's named fields as it emitted them. *Stop* - an open finding's ask:

   ```ask
   <The review's `Findings:` line, quoted>; open in the request's area: <each BLOCKER / MATERIAL | none>. Fix first?
   - 'Fix now (Recommended)' - back to step 4, then the same reviewer on the fix delta
   - 'Close now - defer the findings' - each one named in Leftovers
   ```

6. **CLOSE** - the done gate
   (load `habits-done-gate` - each acceptance criterion, and each Verify or Done-when bullet of a
   card the ask cited, demonstrated by a run this session, quoted). Record the close: `complete`, `suite:` the final gate's command and quoted result (`--with-open` if a task stays open). Purge the notes - `node .claude/hooks/handoff.js purge <feature>` - then the purge count and the doc-drift close line (`references/step-mechanics.md`).
   The close stop's `Result:` line carries the receipts - `Completed <date>, notes purged: <names|none>` -
   plus `Deviations: <each Decisions entry that departs from the Asked: words, one apiece | none>`,
   under AUTO the user's first sight of them. A close that states a result checks it against the table or output it shows; a claim the table contradicts is not written.
   *Stop* - the close-out decisions: anything PENDING (an uncommitted diff, an unpushed commit, a
   deferred item, a cross-repo follow-up) goes into the ask; only a cycle with nothing pending ends on
   the report alone. An uncommitted diff waits for the user's pick (`GIT-PREFERENCES.md`):

   ```ask
   The feature is done and verified; the diff is uncommitted. Commit it on this machine?
   - 'Commit now (Recommended)' - runs `habits-commit-checkpoint` in full, formatter included, then commits
   - 'Hold - review the diff first' - nothing is committed; the diff stays as it is
   ```

   A deferred item or follow-up is a SECOND question in the same AskUserQuestion call, never an
   option beside the diff's:

   ```ask
   Next: <the deferred item or follow-up>. It opens a NEW cycle in a NEW plan folder.
   - 'Start it here (Recommended)' - a new cycle in this chat, from step 1
   - 'Leave it for later' - named in Leftovers
   - 'Start it in a fresh session' - the resume block ends this turn; this context stays behind
   ```

   'Start it here' goes back to step 1 of this file - never a Skill call, which refuses a skill only the user types.

   An unpushed commit is its own question too (several branches: the merge order):

   ```ask
   <sha> on <branch> (<N> commits) is not pushed to <remote><; merge <A> before <B> - why>.
   - 'Hold - push later (Recommended)' - nothing leaves this machine
   - 'Push now' - the checkpoint's publish half takes this answer as its confirmation
   ```

   Typed words for this push are the `authorized:` line - no ask. Where they only gave a go-ahead to your own push proposal, ask:

   ```ask
   You asked for this push: <sha> to <remote>.
   - 'Push now (Recommended)' - the checkpoint's publish half takes this answer as its confirmation
   - 'Hold - push later' - nothing leaves this machine
   ```

   New scope after `Completed:`: read `references/step-mechanics.md`, 'New scope after Completed', before you act on it.

## Do not

- Never pass a stop without the user's explicit word, and never approve the plan yourself; an answer
  that names no build mode approves nothing.
- Never dispatch a seat the user did not choose at a stop - dispatch is explicit-only house-wide.

Flat plans (until 4.0.0) are stamped in the file.
