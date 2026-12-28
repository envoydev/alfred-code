---
name: auto-run
description: "Load before the first step when the user is away or says 'auto mode', 'without stopping', 'run without asking' or 'take the recommended options'."
---

# Auto-run - take the recommended option and keep going

The user said to run without them. A session parked on a question costs them the whole time they are away and buys
nothing; a wrong ruling costs rework they can see and undo. So every ask that would go to them takes its
`(Recommended)` option, every such choice is written down, and only the acts below still stop the run.

## When to use

- The user's words: 'auto mode', 'auto-run', 'run without asking', 'take the recommended options', 'continue without
  me', 'turn on auto run', 'enable auto run', or that they are away.
- Also on as a standing default while the `kit status` line (or `node .claude/kit/settings.mjs`) says `autoRun` is on
  from the settings. Say that it is on from the settings in the first reply that acts on it.
- It is on from that message until the user turns it off, in this session and every later one. A message the user
  types mid-run keeps it on and is answered; one that says to stop it or turn it off - 'stop auto run', 'turn off
  auto run', 'disable auto mode', any words - turns it off the same way, a standing `KIT_AUTO_RUN=on` included. Turned
  on by the user's words, it is on whatever a `KIT_AUTO_RUN` variable says.
- This repo's own skill, kept in claude-kit and synced into each repo; the stack's typed mode for consuming projects
  is a different thing.

## The ledger and the saved switch

Two places, because one is a record and the other is the switch:

- **The run ledger** records what the run decided, however many plans it spans: the ledger file the user's run already
  names, else `docs/superpowers/<YYYY-MM-DD>-auto-run.md` under the project root. Every session in the repo that day
  may write to it, so it never says whether THIS session is in auto-run.
- **The switch** is `autoRun` in the kit's settings file, `.claude/kit/settings.json`. What the user says about the
  mode is saved there and holds in every session until it is changed.

1. The first action saves the switch where the request's `kit status` line does not already say
   `saved: autoRun=on`: run `node .claude/kit/settings.mjs set autoRun on` and say what it printed. Where the mode
   was already on from the settings, nothing is saved.
2. Rulings go to the run ledger; those made while a plan executes go to that plan's
   `docs/superpowers/sdd/<plan basename>/progress.md` too.
3. The status hook reads the settings with every request and reports `autoRun=on` or `off` with its source, so
   the mode outlives a compaction with no read. Where no `kit status` line arrives, run
   `node .claude/kit/settings.mjs` before the next ask after a compaction.
4. When a request switches the mode - 'stop auto run', 'turn off auto mode', 'enable auto run' - read its `kit status`
   line: `saved: autoRun=off in .claude/kit/settings.json` (or `on`) means the status hook saved it. Where the line
   carries no `saved: autoRun=` - it says `not saved`, says nothing of it, or did not arrive - run
   `node .claude/kit/settings.mjs set autoRun off` (or `on`) yourself. The saved value outranks a `KIT_AUTO_RUN`
   variable, both ways.

## The rule

- Every ask that would go to the user takes its `(Recommended)` option, and the ledger gets
  `Ruling: <the ask> - <the option taken> - <why> - <cost if wrong>`. The why is the reason this option beat the
  others, so the user can check the ruling without redoing it (the user, 2026-12-11).
- An ask with no marked option takes the option you would recommend, ledgered the same way.
- The user's own words about how to run ('one by one without stopping') outrank a prompt file's or a plan's own
  'one task only': finish a task, write its ledger line, start the next in the same turn.

## Failed work

A step that still fails its checks after its fix budget - the plan's or its skill's, else three fix attempts - is
not a stop. Its work is kept apart, so the user finds it in the morning, and the run goes on (the user, 2026-12-11).

1. Move the step's work to its own branch, `wip/<plan slug>-<step id>` (`wip/<task slug>` with no plan), with `-2`
   added where that name exists: `git switch -c <branch>`, `git add -- <the step's paths>`, new files included, commit,
   `git switch <working branch>`. Never merge it into the working branch. Where the request authorises no commits,
   use `git stash push -u -m <branch name> -- <the step's paths>` instead. The session that dispatched a build seat
   does this, never the seat.
2. A file that held uncommitted changes when the step began - the user's, or an earlier step's - is left out of the
   move and stays in the tree; the note names it.
3. Write the note to the commit's body and to each ledger a ruling goes to: the failing command, its last error line,
   what was tried, and the next thing to try. The note's first line is the failing command and its error.
4. Record the branch or stash, as the `cleanup` rule says: it holds work, so it stays. In a plan file, set the step
   `skipped`, since its contract has no failed state.
5. Go on with the next step that does not depend on it. A step that does is skipped, and its ledger line names the
   failed step.

## What still stops

- A push, a merge, a version bump, a billed run (named with its cost), anything irreversible or outward-facing (a
  publish, a deletion outside the scratchpad and the docs root with no backup, a message to another person), and a
  security-sensitive action - unless the user's own words in this session already authorised that exact act.
  - A merge can be refused even then: Claude Code's auto permission mode denied a `gh pr merge` the user had asked for
    (2026-11-04). When the run will end in a merge, ask for it before the user leaves, and name the permission rule
    that allows it. Never hand them a `!` command: from a phone they cannot type one. Never route around a denial;
    what depends on the merge, such as tags or a marketplace move, waits with it.
  - A thing this run made and recorded that holds no work, and that
    the `cleanup` rule removes is not such a deletion: it is removed by its recorded identity alone (the user's
    go-ahead, 2026-11-19).
- A guard's security ask - a credential shown, work discarded, a write outside the project, a protective guard
  switched off - is never auto-run's to answer, whatever the user authorised around it: take its safe option and list
  the act under `Left for you`. Only the user's own pick of its unsafe option opens it; a reply that merely implies it
  does not (2026-11-04: a discard guard refused a receipt written on such a reply).
- A plan so broken that every path forward is a guess - a plan being built, not a graded draft: a graded draft under the pass score with no honest resolution is failed work, not a stop, as the `plan-approval` rule says.
- Approval of a spec, a design or a plan is this mode's to give, and `autoRun` alone decides it, as the `plan-approval`
  rule says (the user, 2026-12-13, replacing the separate approval switch and the rulings of 2026-11-04, 2026-11-10 and
  2026-11-16). 'On' means `autoRun` on and nothing else - no presence test.
  - At the pass score or more: the run approves the draft and says so in the rule's line,
    `Approved by the run (auto-run): <path> - <score path>`, written to the file's status line and to the run ledger as
    well, and the next step starts in the same turn - for a plan, the build, with the execution method its handoff
    recommends. A skill's own 'ask the user to review' step, its handoff included, is that approval and is not put: a
    turn that ends on 'please review the plan' is this rule skipped (2026-11-04: two such stops in one run).
  - Under the pass score, where the loop of `refining-plans` ended there: nothing waits and no finding is left open.
    Every finding of the best round - BLOCKER, MATERIAL and MINOR - is fixed, or rejected with the evidence that it is
    wrong; a decision only the user could make takes its recommended answer, ledgered as a `Ruling:`. That last fix pass
    is not graded again. Then the run approves the draft, marked, in the rule's line:
    `Approved by the run below the pass score (auto-run): <path> - <score path> - <n> findings fixed after the last grade, <m> rejected with evidence`.
    A finding with no honest resolution - every path is a guess - is failed work (above): kept apart, named, and the
    run goes on with what does not depend on it. A SELF grade is approved the same way, marked SELF.
  - With auto-run off the draft waits for the user, who is notified, under the pass score too: the `plan-approval`
    rule has the wait.
- A stop names the one decision it needs and its recommended option on the turn's last line, after any close, and
  sends a push notification where the session has a tool for one (`PushNotification` in Claude Code). It appends
  `Waiting: <the decision> - <the recommended option>` to the run ledger. The ledger only appends: a stop writes no
  block at its top, since every session that day shares it.

## Scope

Work the request does not name is not done. It goes in a `## Optional` list in the close, each line
`Recommended - <reason>` or `Not worth it - <reason>`.

## The permission mode

A prompt for a tool call stops an unattended run as surely as a question does, and this skill does not answer it. So
before the first step, the run says in one line whether the session's permission mode will prompt (the user,
2026-12-11).

- Name the mode only from a harness note in the session, such as 'auto mode is active'. `permissions.defaultMode`
  in the settings is only the mode a session starts in - a flag or a Shift+Tab press changes it - so with no note,
  say the mode is not known.
- `default` (manual) prompts on each call no allow rule covers. `acceptEdits` prompts on each command but common
  file commands in the working directory, and on each path outside it. For either, and for a mode not known, say:
  'Press Shift+Tab until the status bar shows auto mode before you leave: Claude Code's classifier then answers the
  calls no allow rule covers. Where auto does not appear, add allow rules for the commands the run needs.'
- `auto` rarely prompts, but it denies a call its classifier blocks, so a step can fail on a denial. `dontAsk`
  denies each call that would prompt. `bypassPermissions` prompts only on an explicit ask rule. Say which one runs.
- In `plan`, say: 'Press Shift+Tab to leave plan mode before you leave: a build cannot run in it.'
- The run never changes the mode itself, and never writes `denyInsteadOfPrompting` or any other permission setting.
  The mode is the user's check, as the `execution` rule's 'Blocked commands' says of a block.
- A step a denial stopped goes on `Broke:` with the denied command, and its act under `Left for you`.
- Where Claude Code is not the harness, say the harness's own word for whether calls will prompt.

## The close

```text
Done: <what the request asked for, and whether it is met>
Broke: <each failed step - its wip/ branch or stash, its note's first line> | none
Start here: <one act of about 15 minutes: the waiting decision, else the first failed branch and its next thing to try, else the top Left for you act> | nothing waits
Changed: <files, and each commit with its subject>
Checks: <each command run, with its result line>
Cleanup: <what was removed or stopped, and what was left with its reason - no line where the run made and started nothing>
Decisions auto-mode made for you:
- <the ask> - <the option taken> - <why, in 15 words or fewer>
- approval of <path> - approved by the run at <score path>
Left for you: <each outward act, each NOT RUN and why> | none
```
