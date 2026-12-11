---
name: solve-task
description: "Use when solving a task in this repo end to end - '/solve-task', 'solve this', 'spec, plan and build it'. This repo's own flow, not the stack's task-solve."
---

# Solve task - this repo's own flow

One change to alfred-code, from the request to a local commit, through the superpowers skills and this repo's
invariants (`AGENTS.md`). Each step that names a skill loads it with the Skill tool.

## When to use

- A change to this repo that is more than one sentence: a feature, a fix, a hook, a skill, an installer step.
- Not for a consuming project, which runs the stack's `task-solve`; not for a release, which has its own procedure.

## Size first

State one line before anything else: `Size: <trivial|spike|bounded|architectural> - <the signal>`.

- trivial - no behaviour a test would see: a typo, a comment, formatting, a rename inside one file. It just gets
  made (`.claude/rules/execution.md`), its covering check runs, done. Anything that adds or changes behaviour - a new
  flag, option, output or branch - is at least bounded, however short the request. Wording in a skill, rule, agent
  or hook prompt that changes what a run does is behaviour too, so it is at least bounded - though skills have no
  tests. A typo or a formatting fix in one stays trivial.
- spike, bounded, architectural - load superpowers:brainstorming next and take its path for this size: a spike has its question
  and probe approved first, then ends in an answer and keeps nothing in the tree - a spike branch that holds commits
  is left and named, as the `cleanup` rule says; a bounded change gets an in-chat design,
  approved as step 3 says, then the build; an architectural change takes every step below.
- A design already settled by a run order or the user's rulings skips the spec and goes to the plan.

## The four models

The `kit status` line the status hook adds to each request (or `node .claude/kit/settings.mjs`) names them:
`plan_model` writes the plan, `review_model` grades and reviews, `implement_model` builds, `search_model` finds
things in the code for the other three.

- State them under the size line: `Models: session <this session's model> - plan <m>, review <m>, implement <m>,
  search <m>`. When this session's model is not the plan model, add that the spec and every decision made here are
  this session's model's work, not the plan model's, and that `/model` before the spec changes that - then go on.
- A step runs on its set model - plan, review, implement or search - not on what this session runs on. A session
  cannot change its own model. The plan model also runs a plan revision, and the implement model also runs the fix
  pass of step 7. A step runs here only where one of these holds, and the close names which:
  1. this session's model is the set model;
  2. no dispatch is available - the harness has no agent tool, or two dispatches in a row failed;
  3. the step is the spec, or a bounded change's in-chat design;
  4. the step is a search whose target is known - a few reads of named files, or one grep;
  5. the step is the build, and its size is trivial.

  Size, cost, speed and 'small' are no other exception - a bounded prose change included. Every other step is
  dispatched to an agent with that `model`. One exception to reason 1: the grade (steps 2 and 4) and the review
  (step 7) always go to a fresh agent with the review model, even when this session runs on it. The grader seat and
  a fresh review each need a new context.
- A dispatched agent cannot see this conversation. Its brief carries the files it works from - the approved spec,
  the plan, this repo's `AGENTS.md` - and names what it returns; its result is read before the next step.
- The spec and an in-chat design are written here, whatever the plan model: brainstorming is a conversation with the
  user, and an agent cannot hold one.
- A wide search - where a thing is defined, what calls it, how a pattern is used across the code - goes to a
  read-only search agent (`Explore` where the harness has one) with `model:` the search model, asked for paths with
  line numbers and one line on each, never a judgment on the design. Read the lines it points at before deciding
  anything on them: the search model finds, the step's own model decides.

## The steps

1. Spec - superpowers:brainstorming writes `docs/superpowers/specs/<date>-<topic>-design.md`.
2. Grade - `refining-plans` to the pass score, its own loop.
3. Approval - the `auto_approve` setting decides who approves the graded spec, as the `plan-approval` rule says:
   off, the user approves it and is notified that the run waits, under `auto-run` too; on, the run approves it and
   the score path is reported in place of the ask.
4. Plan - superpowers:writing-plans writes `docs/superpowers/plans/<date>-<topic>.md` from the approved spec, on the
   plan model, a revision too; grade it to the pass score; approval as in step 3.
5. Build - on the implement model, under the rule in 'The four models'. superpowers:executing-plans when this
   session runs on it (one context, cheapest); otherwise superpowers:subagent-driven-development, each implementer
   dispatched with that `model`. Also subagent-driven when the user asks for a gate per task, or when all of
   `execution.md`'s Mode conditions hold; with superpowers:test-driven-development throughout. The ledger is
   `docs/superpowers/sdd/<plan basename>/progress.md`. A build from an approved plan file publishes its progress and keeps
   its `## Time` section, as 'The plan file' and 'The Time section' below say. A bounded change built from an in-chat
   design, with no plan file, is dispatched to one
   implementer agent on the implement model, unless this session runs on it - then it runs here, by reason 1. The
   brief carries the approved design, the files it may edit, the checks, and the report it returns.
6. Checks, in the tiers of `execution.md`:
   - per batch: `npm run lint` and the tests that cover the change;
   - a temp-project matrix from this working tree with AGENTS.md's required edge cases - fresh install, update over
     an older install, re-run, the user's own config kept, missing or garbage input, every scope, every boundary -
     reading the written files, never the exit code alone;
   - the full `npm test` once, in the background, its output to a log, its tail read.

   House voice holds in every file written (single dashes; lint check 32). A case not run is reported NOT RUN.
7. Review - one fresh review of the whole branch on the review model, one fix pass on the implement
   model (each fix RED then GREEN), minors deferred to the ledger.
8. Commit - one commit per plan task as its commit step says, else one commit for the change; by pathspec,
   never `.gitignore` or `docs/habits-scorer-flow.html`. A run the session loaded by itself - no `/solve-task`, no ask for this flow in the user's words - has
   no word for a commit: before its first one, in whichever step it falls, it asks once (AskUserQuestion: 'Commit
   locally (Recommended)' / 'Leave the change uncommitted') and holds the answer - on 'Leave', every commit step is
   skipped and the close lists the files left uncommitted. No version bump, push or merge without the user's word.

## The plan file

alfred-mods reads the plan's progress from a file (its README, 'Plan and score files', is the contract).

- When the build starts from an approved plan file, Write `<root>/plans/<slug>.json` under the project root. Take
  the project root, the root and the slug from the Project root, Root and Slug bullets of 'The scores file' in
  `refining-plans`, and Read that section first where this session has not loaded the skill (scoring off, a
  compaction, a dispatched seat). Resolve the root before each write. The slug is the plan's basename without a leading `YYYY-MM-DD-` and its extension.
  The score then joins the plan row.
- Fields: `version` 1, `slug`, `title` (the plan's title), `updatedAt`, `steps[]` and `changes[]`.
- `steps[]`: one per plan task, in order, `{ id, title, status, estimateMin, startedAt, doneAt }`. The id is `T<n>`
  and the title is the task's heading without its number prefix: `Task 2: Rotate tokens` gives `Rotate tokens`.
  Every step starts `pending`.
- `estimateMin`: the plan's figure where it gives one. Else the run's estimate of the builder's working minutes, with
  tests, the gate, one fix pass and build waits - not waits for the user. It can change only while the step is
  `pending`.
- Set a step's state with the kit's script. Never edit the plan file for it, and never type a time. Run the script
  with `--start <step id>` before a task starts. Run it with `--done <step id>` after the task's checks and gate
  pass. Run it with `--skip <step id>` for a dropped task. The script stamps `startedAt` and `doneAt` from the clock
  and sets `updatedAt`. One call may take several flags: `--done T1 --start T2`. 'The Time section' gives the call.
- Where the script is missing or fails, set the state by hand. Use `in_progress` with `startedAt` before a task
  starts. Use `done` with `doneAt` after its checks and gate pass. Use `skipped` for a dropped task. Take each time
  from the clock.
- `changes[]` starts with `{ at, kind: 'created', source: 'claude' }`. Text the user gives to fold into the plan
  changes the affected steps and adds `{ at, kind: 'integrated', source: 'user', step, note }`, the note their words
  in 200 characters or fewer. Give `step` the step id when the text is about one step, else leave it out.
- Create the plan file with the Write tool. Rewrite the whole file with the Write tool for a re-estimate or an
  integrated change. Keep each `startedAt` and `doneAt` as the file has them, and update `updatedAt`. After the first
  step start, run the script with `--change` right after that rewrite. Before it, the rewrite is all. Never patch that
  file with Edit. A root that changed mid-build changes the path only: the steps and `changes[]` carry on.
- Every subagent dispatched on a task - implementer, reviewers, fix passes - carries the two lines `plan: <slug>` and
  `task: <step id>` in its prompt.
- A prompt run is `/solve-task` on a prompt file. Where it writes a plan (step 4), it uses that plan's file, document
  and ledger: the prompt's parts are not a second plan. Where it writes no plan, the prompt's steps are the build.
  The run then writes the plan file from those steps, one step each, with the same estimate rule. The prompt file is
  its plan: the slug is the file's basename by the Slug rule above, and the ledger is
  `docs/superpowers/sdd/<prompt basename>/progress.md`. Its `## Time` section goes in that ledger, as 'The Time
  section' says. A bounded change built from an in-chat design writes no plan file.
- The file is a view, never a gate: a write the permission mode denies is skipped, the build goes on, and the close
  says so.

```json
{ "version": 1, "slug": "token-refresh", "title": "Token refresh", "updatedAt": "2026-10-27T13:41:00Z",
  "steps": [
    { "id": "T1", "title": "Add refresh endpoint", "status": "done", "estimateMin": 15, "startedAt": "2026-10-27T13:20:00Z", "doneAt": "2026-10-27T13:40:00Z" },
    { "id": "T2", "title": "Rotate tokens", "status": "in_progress", "estimateMin": 20, "startedAt": "2026-10-27T13:41:00Z" },
    { "id": "T3", "title": "E2E tests", "status": "pending", "estimateMin": 15 } ],
  "changes": [ { "at": "2026-10-27T13:05:00Z", "kind": "created", "source": "claude" } ] }
```

## The Time section

The plan document keeps a `## Time` section after its header block and before its first task. It ends with its own
closing `---` line. Make it at the first step start. Before then there is no section: a re-estimate or a change only
updates the plan file. After that, refresh it at each step start, each step done or skipped, each re-estimate and
each integrated change. A script writes it. The columns and rules below are the spec of what the script writes.

- From the first step start on, run the script right after each Write of the plan file, before the next piece of
  work. Run it as its own tool call, never joined to another command with `&&`, `;` or `|`:
  `node .claude/kit/plan-time.mjs <plan file> <document>`. It inserts the section after the header block at the
  first run, and later replaces only the section, `## Time` through its closing `---` line.
  The script prints the row of each step a flag names, the Total row and the change line it added.
  Read the script's output. After a call that exits 0, do not read the document.
  Check the step's work before its `--done` call, in its own tool call. Add no other command to the script call.
- A step start, end or skip is the call itself: add `--start <step id>`, `--done <step id>` or `--skip <step id>`.
  The script sets the state in the plan file from the clock. For a re-estimate or an integrated change, Write the
  plan file first, then run the call with `--change`.
- The script reads and writes a plan file only under `.alfred-mods/plans/`. It writes only a document under
  `docs/superpowers/`. It refuses any other path. It refuses a `--change` text with a control character. It refuses a
  flag that does not fit the step's state.
- Add `--change '<what changed>'` for a plan change. Add `--waited <step id>` for a step the run waited in. The
  script keeps the change lines and the `(waited)` marks of earlier runs.
- A prompt run with no plan of its own has no plan document. Its section goes at the top of the ledger, made at the
  first step start too. The script creates a ledger that does not exist yet. Never put the section in the user's
  prompt file.
- If the script is missing or fails, make the section by hand with one Edit, as the bullets below say. The old text
  is the whole section. Read the document again and repeat the Edit once. After a second failure the section stays
  stale. In each case the close says that the script did not run.
- Columns: `Step | Estimate | Spent (wall clock) | Left (wall clock) | State`. One row per step, then a Total row.
- Estimate: the step's `estimateMin` now. Total: the sum over the steps not skipped.
- Spent: `doneAt` minus `startedAt` for a done step. For a running step, the write time minus `startedAt`. Before
  the start, `-`. Total: the sum.
- If the run waited for the user during a step - a question, an approval or a permission prompt it saw - write
  `(waited)` after its Spent figure. The ratio leaves that step out.
- Ratio: the Spent sum over the Estimate sum of the done steps with no `(waited)`, from 2 such steps. Before that
  it is 1.
- Left: `-` for a done or skipped step. A pending step: Estimate times the ratio. A running step: its forecast
  (Estimate times the ratio) minus its Spent. Past the forecast, write `over by <Spent minus forecast>`, with no `≈`.
  An `over by` figure adds 0 to the Total. Total: the sum of the other Left figures. Each of them carries `≈`.
- State: `done`, `in progress`, `pending` or `skipped`. The Total row gives `<done>/<steps not skipped> done`.
- Write minutes as `45m`, `1h 5m`, `1h`, and under a minute as `<1m`, as the alfred-mods Plan tab does. Round each
  minute figure to the nearest minute.
- Under the table, one line: `Ratio ×<r> from <n> done steps.` Show `<r>` to 1 decimal, or its first significant
  digit under 0.1, as the alfred-mods Plan tab does. Compute with the unrounded ratio. Before the ratio is live,
  write `Ratio uncalibrated - estimates as written.` Then the note that Spent and Left are wall clock and the
  alfred-mods Plan tab shows working time, then `Updated <date time>.`
- A plan change: an added step gets an estimate and a row. A dropped step stays as `skipped` and leaves the totals.
  A pending step's Estimate can change. A started step's Estimate stays frozen. Each change adds one line under
  the table: `- <date time> <what changed>: total <before> → <after>`.

```markdown
## Time

| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |
|---|---|---|---|---|
| T1 Add refresh endpoint | 15m | 20m | - | done |
| T2 Rotate tokens | 20m | 25m | - | done |
| T3 Update interceptor | 15m | 9m | ≈10m | in progress |
| T4 E2E tests | 10m | - | ≈13m | pending |
| Total | 1h | 54m | ≈23m | 2/4 done |

Ratio ×1.3 from 2 done steps. Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated
2026-12-11 14:22.

- 2026-12-11 14:05 T4 re-estimated 15m → 10m: total 1h 5m → 1h

---
```

## The close

`execution.md`'s close, then one line each for the spec, grade, plan, build, review, fix pass and searches, then
'Rulings I made' and 'Deferred minors' from the ledger, and `auto-run`'s close when it is on. A line reads
`<step> - <model> - as set` or `<step> - <model> - not as set: <the allowed reason>`. The reason is one of the five in
'The four models'. A line with no allowed reason is a broken rule: it reads `<step> - <model> - broken rule: <the
reason given>`, and the close's mode line says so too.

## Not here

- The stack's own `task-solve` and its seats, stamps and stops.
