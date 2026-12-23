---
name: loop-quality
description: "Use when asked to run the quality loop, or improve architecture, code or coverage in rounds; code has a staged mode. Manual, /-only. Not for a capture."
disable-model-invocation: true
---

# Quality Loop - Analyze, Triage, Fix (Deliberate)

Each round a capture judges the project and writes its doc fresh. The doc is never yours to write or prune.

| Part | Topic words | Its own rules |
|---|---|---|
| architecture-quality | `architecture-quality`, `architecture` | `references/architecture-quality.md` |
| code-quality | `code-quality`, `code` | `references/code-quality.md` |
| test-coverage-quality | `test-coverage-quality`, `test-coverage`, `coverage`, `tests`, `test` | `references/test-coverage-quality.md` |

## When to use

- Typed only: `/loop-quality [types] [projects] [target] [commit ...]`. No type runs all three in the table's order, project by project. On a large codebase, name a target: one module or subtree.
- Not for a capture with no fixes (/capture-quality), one feature build (task-solve-cross), or a single diff (task-verify-code, review-code or review-security).

**Modes.** Auto-run, auto-compact and output scoring are modes the user turns on and off with the mode commands (`/alfred-code:mode:auto-run on`, `/alfred-code:mode:scoring on`); each stays on, new sessions included, until its off command, and a hook line on each prompt says which are on. Under the hook's auto-run contract, follow it. With no hook line (hooks off, a host that runs none), a mode is on only when the user said so in this conversation and holds for this conversation: under auto-run each stop takes its `(Recommended)` option while the user is away (no typed prompt in the last 10 minutes), listed in the close, one whose question opens 'waits for you:' waits, nothing goes outward, no fresh-session hand-off; under scoring this run's output is graded before it is handed over. A `--mode-*` token after the command is no part of the request and switches nothing: drop it and say the mode commands replaced it. A typed 'no stops' or 'run it without asking me' is no waiver in this flow: say in one line that `/alfred-code:mode:auto-run on`, typed on its own line, turns auto-run on, and never hand-write an `AUTO` line.

## The run

`quality-run.js` reads the words, never you. Run it from the session's start folder, all typed behind the command as ONE single-quoted string (`'` inside it, or in `--said` or `--note`: `'\''`):

```bash
node .claude/hooks/quality-run.js plan --skill loop -- '<the words>'  # `resume` typed: resume --skill loop -- '<the words>'; a compaction: resume --skill loop --own
node .claude/hooks/quality-run.js next <run id>
node .claude/hooks/quality-run.js set <run id> <n> <done|blocked|skipped> --note '<one line>'
```

- Exit 2 on `plan` or `resume`: print its line, and stop - `resume anyway` in it is the person's word to type, never yours. On a later call, do what its line says. Exit 1: print it, and stop.
- Else one `unit:` line per unit (a type on a project): its absolute root, doc's state and id - the `<plan id>` below.
- `ask: projects`, `leave out`, two or more units, a project below this folder, a `current` architecture or `absent` tests unit, a resumed run, a `run file` note or a line that names another session: first Read `references/workspace-run.md`.
- `commit: typed yes`: a finished unit is committed through `habits-commit-checkpoint`, unasked. `typed no` or `asked no`: no commit and no close ask; the close prints the typed command with `commit after each type`. `none`: the close's ask decides. `ask`: that reference puts it. No run answers a commit question for the user.
- `mode:`: the person chose it, so no mode ask. `note:`: print it. `left:` counts the open units, `done` means none; each `blocked:` or `ended:` line is one for the close. `set` prints back its write.
- Behind a unit's id: `target` goes to its captures; `staged` is the code part's; `baseline` and `round` are step 1's; `seats: inline` runs the unit INLINE; `map due (<state>)` means `capture-awareness` with `architecture <mode> --project <absolute root> <target>` before the unit, once the mode is known; `verdict` and `note` are what it already holds, for the report.
- Per unit: Read its part's file, work steps 1 to 3, then `set` it. The part file's rules join the step it names. Call `next` before each unit and after each `set`; `done` is the close.

## Execution modes
DELEGATED vs INLINE keys on dispatch capability, not file presence: with no agent files, or no Agent tool, it is INLINE. When dispatch is available, ask ONE question before ANALYZE and hold the answer for the run, every unit of it - the captures inherit it and never re-ask; the mark sits on the mode the `habits-execution-strategy` verdict picks (`parallel seats` moves it to the seats, listed first):

```ask
Run this loop here or through the stack seats? <the verdict's reason>
- 'In this session (Recommended)' - <why it fits one chat>
- 'Dispatch the stack seats' - <the fixes that run in parallel>
```
No dispatch capability is INLINE without asking. Every AskUserQuestion below falls back to plain-text options where the harness lacks the tool.

- **DELEGATED** (the user chose agents) - the main session dispatches every seat, exactly as the roster spells it, never doing their work itself: the capture's analyzers, an implementer for a small fix, the domain designer / implementers / verifier for a substantial one. A surface with no matching installed seat is fixed INLINE and said so.
- **INLINE** (the user chose the current session - or forced: a non-stack project, a scope too small to fan out) - the same steps in-session, smallest blast radius first, loading the convention skill of each file family you edit.

Record the answer: `set <run id> --mode <DELEGATED|INLINE> --said '<the answer, verbatim>' --opened` - without `--opened` while another opening question is open.

In DELEGATED mode, the mode ask's answer IS the dispatch consent for small-tier fixes: write the `<data root>/state/approvals/<plan id>/APPROVAL` stamp (`APPROVED small-tier - "<the answer, verbatim>"`) when the unit starts (under auto-run the hook's `AUTO` stamp already stands - leave it), and rewrite it as substantial-tier approvals arrive - the dispatch guard is deliberately tier-blind, so an unstamped small-tier dispatch just bounces. On a RESUMED session the small-tier stamp quotes the `mode:` line `resume` printed (`APPROVED small-tier - resumed round <N>, "<that line, verbatim>"`). A typed mode too. A question the idle timeout closed is no answer: its result opens 'No response after' and says the user may be away from keyboard - stamp nothing from it. The mode answer covers the WHOLE round - its fixes and its sweeps go to the seats, never inline under a DELEGATED answer.

## The loop, per unit

### 1. ANALYZE
A unit opens with the green baseline (build + tests, command-first): a red one is fixed first through the matching resolver, or recorded. It then records the sweep baseline - HEAD, or on a dirty tree the sha `git stash create` prints - with `set <run id> <n> --baseline <sha>`. Where `next` printed a baseline, keep that one: the sweep must see every fix of the unit. Each round starts with `set <run id> <n> --round <k>`.

Then the part's captures, each a Skill call by the part file's line. Hand each the run's mode, the project and the TARGET only - never a status of the findings: the capture recomputes them from the code, and a status brief turns a reconcile into a patch of the old file. Past the fresh-session trigger (400,000 tokens on a window of 1M or more, 280,000 on one of 300k up to 1M, 180,000 on any other) a Skill call the fresh-session guard blocks is the gate working, not a fault - on 'continue', re-issue the same Skill call: the answered offer lets it through until the context grows 1.5x past it:

```ask
The fresh-session guard held the capture at <N>k; a fresh session restarts at <M>k.
- 'Resume in a fresh session (Recommended)' - this turn ends with the RESUME BLOCK
- 'Continue here' - the same Skill call again
```

The capture's output is the work list: the Must-fix entries, each with a tier; counts are outputs, never targets. The Worth-knowing and Deliberate-tradeoff buckets, and any entry declined this run, are left alone - never 'fix' a recorded choice. A later round here takes the last capture as its list.

### 2. TRIAGE + FIX by tier
Take the open findings in the part's order. A user preference's breach (its rule `<doc>-PREFERENCES.md#<id>`) is fixed like any other; one whose fix sweeps many modules - wrap every external package - is structural, taken one module per round. Route each by its tier:

- **small** (a localized edit) - dispatch the matching domain implementer with one scoped brief, its shape in `references/loop-mechanics.md`. Re-run build + tests.
- **substantial** (a designer-led multi-task change) and **structural** (a risky, cross-cutting rework, never auto-applied) - Read `references/substantial-tier.md` before the first one of the run and follow it: plan, plan gate, approval, stamp, build and verify.

Keep the build and tests green across the round: after each fix batch, re-run them, and a red routes, in DELEGATED mode, to the matching build- or test-failure resolver seat where the project installed one, before the next finding. INLINE, or with no matching seat installed, fix the red in-session - never carry a red into the next finding.

### 3. LOOP or STOP
Read `references/loop-mechanics.md` now - the report's field rules are this step's gate. Decide off the set the capture returned this round, not by eye - do not re-run it mid-decision. On a LOOP verdict, run the fresh-session ask (Bounded and honest) before the next round. The round verdict line carries the ask's receipt - `next: fresh-session | continue - "<the user's answer, verbatim>"` - and that receipt can only come from the AskUserQuestion answer; a verdict line without it is an unfinished step 3:

- **SATISFIED** - no fixable (small/substantial) finding remains; only recorded tradeoffs and declined or deferred items are left.
- **PLATEAU** - the fixable set equals the previous round's and none is now resolvable - stop rather than re-run identically.
- **CAPPED** - you reached the round cap.
- **BLOCKED** - the unit cannot go on (a red or refusal nothing here clears): report and stop. Shipped fixes with a commit yes: `review-code` over them, then the checkpoint.

On STOP, when any fix shipped: the final build + tests, then Read `references/anti-gaming-sweep.md` and run its four commands against the unit's baseline. A finding in the stack's own files (`.alfred/`, `.claude/`) counts in neither the gate nor the report. Then reconcile ONCE by the part file's line, past the fresh-session trigger through the same choice as step 1. Substituting anything lighter goes through this ask first:

```ask
The reconcile reruns the part's captures; <the substitute> covers <what>.
- 'Run the reconcile captures (Recommended)' - each doc matches the code
- '<the substitute>' - <what it leaves stale>
```

A unit that shipped nothing skips both. Then the unit's report, by `references/loop-mechanics.md`, `**Outcome**` first.

A loop unit that ended SATISFIED, PLATEAU or CAPPED is recorded next, with the word its report gives: `node .claude/hooks/quality-run.js set <run id> <n> --verdict <SATISFIED|PLATEAU|CAPPED>`. The commit gate reads that verdict, and `set <run id> <n> done` is refused without it; a BLOCKED unit is `set` `blocked` instead. It covers the run's target (the whole folder with none) and test files; any other changed file needs a `review-code` run. A later edit is not covered: record it again after a new `--round <k>`.

Then, whatever the commit answer, delete the unit's APPROVED stamp, before its checkpoint and before `set <run id> <n> done` - every implementer and verifier has returned, and a live one refuses the checkpoint's generic security seat (an AUTO stamp stays with its owner, and the checkpoint runs that half inline). A unit that ends blocked, skipped or handed off deletes its own too.

A commit's receipt line names every type whose unit wrote a file in it ('loop-quality architecture, code and tests passed'): a type it does not name covers nothing.

When the last unit's report closes with uncommitted work and no typed or asked no, the commit decision is the ask below, never a prose 'your call' bullet. The same close names what this round's runs started and still have up - a Docker container or compose stack, seeded integration-test data, a background process - and puts tear-down-vs-keep through AskUserQuestion, in a call of its own (started-nothing is said plainly):

```ask
<N> files changed, uncommitted.
- 'Commit now (Recommended)' - `habits-commit-checkpoint`, whole
- 'Hold - review the diff first' - nothing committed
```

```ask
This round started <what is still up>.
- 'Tear it down (Recommended)' - only what this round started
- 'Keep it running' - named in the report
```

## Bounded and honest
- **Hard cap: 3 improve rounds** per unit, over all its sessions: `next` prints the rounds used. Say it in the first reply, unattended runs included: '3 rounds, then STOP with the remainder listed'.
- **Each round boundary is a fresh-session resume point** - carried-forward conversation (not tool output) dominates session cost, and the run file plus a fresh capture is the handoff. The ask ALWAYS holds the fresh-session option, and when the hook refuses the ask because a fresh session does not pay back, start the next round here (its receipt `next: continue - "refused: a fresh session does not pay back"`). Mark the fresh option only when a hook's fresh-session text in this session says a fresh session pays back, and then it goes first, the in-session option after it unmarked; on Claude Code the stop-contract hook drops it where one does not, and when that leaves one option it refuses the ask - then take the option it names. On 'fresh', end the turn with the RESUME BLOCK of `references/loop-mechanics.md` and nothing else.

  ```ask
  Round <N>: LOOP - <what is left>. A fresh session restarts at <M>k.
  - 'Continue here (Recommended)' - the next round in this chat
  - 'Resume in a fresh session' - the RESUME BLOCK, then this turn ends
  ```
- Never weaken a test or delete an assertion to make a con look resolved, and never skip one - that is a new finding, not a fix, and the anti-gaming sweep exists to catch it.
- Make the smallest change that resolves each finding; a rewrite that introduces new ones makes the loop diverge.
- The tier is the routing authority - do not silently upgrade a small finding into a rewrite, or downgrade a structural one to sneak it past the approval gate.

## Rules
- The main session is the only orchestrator: every seat it dispatches carries no Agent tool, so the fan-out stays flat; analysis and fix are separate dispatches from here.
- No loop pushes.
