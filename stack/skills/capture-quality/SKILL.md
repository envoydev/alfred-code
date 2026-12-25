---
name: capture-quality
description: "Use when asked about test coverage, or to assess how good the code or architecture is - deliberate only. Not for fixes or writing tests (the quality loops)."
---

# Quality - the architecture, the code and the test coverage, judged

Three deliberate captures share this skill. Each part is a reference the run reads and follows; the first word picks
the parts, and the typed command with no topic word runs all three behind one ask.

| Part | Topic words | Writes | Seats |
|---|---|---|---|
| architecture-quality | `architecture-quality`, `architecture` | `<docs-path>/quality/ARCHITECTURE-ASSESSMENT.md` | architecture-analyzer |
| code-quality | `code-quality`, `code` | `<docs-path>/quality/CODE-ASSESSMENT.md` | code-quality-analyzer |
| test-coverage-quality | `test-coverage-quality`, `test-coverage`, `coverage`, `tests`, `test` | `<docs-path>/quality/COVERAGE-QUALITY.md`, `<docs-path>/quality/coverage-raw/` | test-coverage-analyzer |

## When to use

- `/capture-quality [types] [projects] [target]`: types and projects are lists joined by commas or 'and' - `/capture-quality code`,
  `/capture-quality code,architecture app, backend`, `/capture-quality coverage src/api`. No type runs all three, one after another.
- At a workspace root the person picks the projects, or types them. In any other folder the run is for that project.
- One ask opens the run and answers every part's run gate. A description match runs the types the request names.
- Not for fixing the findings or raising coverage (the quality loop: `/loop-quality architecture`,
  `/loop-quality code`, `/loop-quality tests`), building the architecture map alone (the awareness capture's architecture part), recording
  the code style, a security audit (the security-auditor seat) or one diff (task-verify-code, review-code). Each part's
  own `## When to use` names the rest of its boundary.
- A part's run gate is there because a conversational question - 'what are the risks here?', 'what is our
  coverage?' - can match this skill: no seats, instrumented suite or doc rewrite start on a description match without
  its answer. A bare 'is this code any good?' measured no load (0 of 10), so the code part runs from its topic word or
  a request that names the code assessment.

**Modes.** Auto-run, auto-compact and output scoring are modes the user turns on and off with the mode commands (`/alfred-code:mode:auto-run on`, `/alfred-code:mode:scoring on`); each stays on, new sessions included, until its off command, and a hook line on each prompt says which are on. Under the hook's auto-run contract, follow it. With no hook line (hooks off, a host that runs none), a mode is on only when the user said so in this conversation and holds for this conversation: under auto-run each stop takes its `(Recommended)` option while the user is away (no typed prompt in the last 10 minutes), listed in the close, one whose question opens 'waits for you:' waits, nothing goes outward, no fresh-session hand-off; under scoring this run's output is graded before it is handed over. A `--mode-*` token after the command is no part of the request and switches nothing: drop it and say the mode commands replaced it.

## 1. The run

`quality-run.js` reads the words, never you. Run it from the folder the session started in, with every word the person typed behind the command as ONE single-quoted string (a `'` inside it is written `'\''`, in a `--note` or a `--said` too):

```bash
node .claude/hooks/quality-run.js plan --skill capture -- '<the words>'
```

- `resume` as the first word: `node .claude/hooks/quality-run.js resume --skill capture -- '<the words>'`. It prints `run: <id>`, the stored `mode:`, `opening: done` or `opening: due`, then the next unit as `next` does.
  - `opening: done`: every question has its answer. Go to section 3 and ask nothing.
  - `opening: due`: the run stopped before its opening ask was answered, a typed mode or not. It prints each open unit: put section 2's call over them, without a question whose answer stands on a `mode:` line or behind `answers`.
- After a compaction in a run, its close included: `node .claude/hooks/quality-run.js resume --skill capture --own`, by yourself. It takes this session's last run and no other, and prints the same lines; `done` with the `ended:` and `blocked:` lines means the close is left. Where no `run:` line was printed yet, run `plan` again with the typed words.
- Exit 2: print its line, and stop. The line says what clears it, and `resume anyway` in it is the person's word to type, never yours.
  - A live run of another session, or a project one holds (written within 120 minutes): stop; the person waits, or takes it over.
  - `belongs to another session now`: write no doc any more, and name the docs this session wrote.
  - `was handed off`: end on the block of section 5 again.
  - `call it from there`: run the call the line prints, and go on. `make the same call again from <folder>`: the same call from that folder.
  - `the run file cannot be written ... ends here`: say what is done and what is left.
  - `release` that says `go on here`, or close with the command: do as it says.
- A `note:` that names the run file (not written, gone, not readable), on any call: the run goes on without it. Work the `unit:` lines behind the note in their order, with none there the last ones printed. Call no `next`, `set`, `resume` or `release` again: the answers and each unit's note stay in this chat. A compaction ends such a run: say which units are done and which are open.
- Any other exit but 0: print its line where it has one. With the script not there, say the quality hooks are not installed. Name `/alfred-code:update`, and stop.
- A call of the script that was cut off: the same call again.
- A description match: hand the script the types the request names, joined by commas, and a path only where it exists - 'how is our test coverage?' is `coverage`. A request for all of them hands no type. One that names no type gets this question first, the part closest to its words marked:

```ask
Which quality capture should run? The request names none of the three parts.
- '<the part closest to the request's words> (Recommended)' - its Writes or topic words come nearest the request
- '<the next part in table order>' - writes <its doc>
- '<the last part in table order>' - writes <its doc>
```

- `ask: projects`: put ONE call, `multiSelect: true` on every question, one question per `question:` line with that line's projects, ` (k of n)` behind each question where there are several. Then run `plan` again with `--projects '<the picked paths, joined by commas>'` before `--`. Nothing picked: say so in one line, and stop.

```ask
waits for you: which projects should this run on?
- '<the first project> (Recommended)' - <its path>
- '<the next project>' - <its path>
```

  An `own:` line: put its words behind the question. `.` is this folder's own code, never an option, and a typed `.` goes into the picked list as it stands. Under auto-run with the user away the hook parks this ask: the close prints the command with a project list to type.
- Otherwise it prints `run: <id>` and one `unit:` line per unit, in run order: number, project (`.` for this one), absolute root, type, the doc's state, the id, then `leave out` (section 3) and a typed `target`, which goes to the part. Print those lines, and a `note:` line as it stands; no question repeats a state. A `mode:` line is the mode the person typed: leave the mode question out. A state of `unknown` means the state script is missing: read it as absent where the doc is missing, else as stale.

## 2. The opening ask

ONE AskUserQuestion call: one question per type the run holds, from the template of its state, and the mode question where dispatch is available (with none, every part runs INLINE). It is each part's run gate and mode answer, so no part asks again. Store each answer at once, so a hand-off keeps it - behind `node .claude/hooks/quality-run.js`:

- the mode, or INLINE where nobody was asked: `set <run id> --mode <DELEGATED|INLINE> --said '<the answer>'`
- 'Run it in full' and 'Run every project in full', on each unit of the type: `set <run id> <n> --answer full`
- 'Report from the existing ... only', the same: `set <run id> <n> --answer report`. A project with no doc is set `skipped`, its note 'no doc to report from'.
- 'Skip it', the same: `set <run id> <n> skipped --note 'the person skipped it'`
- a coverage bar: `set <run id> <n> --answer bar <1-100>`, with `branch`, `function` or `statement` behind it where the bar is not on lines; a suite that cannot run here: `set <run id> <n> --answer suite <run|unmeasured>`
- last, when no question is open: `set <run id> --opened`

Where a type's unit says `map due`, the description of each of its options that runs the part ends on ', the architecture map first'.

A Recommended option of a doc's question is not stored: the unit's state says what it does. A question the idle timeout closed has no answer: store none and leave `--opened` out, so a `resume` puts it again.

For `absent`, any part:

```ask
Run the <part> capture? <DOC> does not exist yet.
- 'Run it (Recommended)' - the part's first run; it writes <DOC>
- 'Skip it' - nothing runs for <part>
```

For `unstamped`, any part:

```ask
<DOC> has no stamp, so its state is unknown. Refresh it?
- 'Refresh it (Recommended)' - the part runs again and stamps <DOC>
- 'Skip it' - <DOC> stays as it is
```

For `stale`, the two assessments:

```ask
<DOC> is stale. Refresh it?
- 'Refresh it (Recommended)' - the part's full run; <DOC> is replaced
- 'Skip it' - <DOC> stays as it is
```

For `current`, the code-quality part:

```ask
CODE-ASSESSMENT.md is current at this HEAD. Run it again?
- 'Run it again (Recommended)' - a changed rule, decision or shipped fix still changes the answer when the code did not
- 'Skip it' - CODE-ASSESSMENT.md stays as it is
```

For `stale` or `current`, the coverage part:

```ask
COVERAGE-QUALITY.md is <stale|current at this HEAD>. Re-measure every surface and reconcile it?
- 'Re-measure and reconcile (Recommended)' - each surface's suite runs once, its raw files are replaced
- 'Report from the existing COVERAGE-QUALITY.md only' - nothing runs, nothing is written; the close reports from the doc
- 'Skip it' - nothing runs for test-coverage-quality
```

For `current`, the architecture part:

```ask
ARCHITECTURE-ASSESSMENT.md is current at this HEAD. Verify and rewrite it, run it in full, or skip it?
- 'Verify and rewrite at this HEAD (Recommended)' - every recorded entry re-measured, the accepted decisions folded in, one whole-file Write
- 'Run it in full' - a fresh judgment, seats as picked in the mode question
- 'Skip it' - ARCHITECTURE-ASSESSMENT.md stays as it is
```

Several projects whose docs of one type differ in state, the two assessments:

```ask
Run <part> on <n> projects? Their docs differ in state.
- 'What each project needs (Recommended)' - each takes its own state's recommended option
- 'Run every project in full' - a full run on each
- 'Skip it' - nothing runs for <part>
```

The same, the coverage part:

```ask
Run <part> on <n> projects? Their docs differ in state.
- 'What each project needs (Recommended)' - a first run or a re-measure, by each project's own state
- 'Run every project in full' - every surface of each is measured again
- 'Report from the existing docs only' - nothing runs; a project with no doc is named
- 'Skip it' - nothing runs for test-coverage-quality
```

The mode question:

```ask
Run the chosen parts through their analyzer seats or in this session?
- 'Through the seats (Recommended)' - the cheap seats absorb the reads; the judgment and the writes stay here
- 'In this session' - navigation-tools-first and bounded, no dispatch
```

- No part recommends a skip. The two assessments keep no zero-drift shortcut, because a changed rule, an accepted decision or a shipped fix changes the answer even when the code did not.
- Every project that gets its first coverage doc needs its % bar: ONE more call right behind the opening one, the coverage part's own bar question per such project, its path in the question, four per call. Where a suite cannot run here (Docker is down, a red baseline), the same call asks to run it or to record it unmeasured. So no part asks in the middle of a run.
- The architecture part's verify-and-rewrite path dispatches nothing, so it runs in this session whatever the mode. The mode reaches the coverage part only on a first capture: its update analysis is INLINE by its own rule.
- Under auto-run each question takes its Recommended option; one that waits for the user is parked and listed in the close. The project ask of section 1 is parked only while the user is away.

## 3. The units

Until it prints `done`: `node .claude/hooks/quality-run.js next <run id>` before the unit's first write, run that unit's part, then `node .claude/hooks/quality-run.js set <run id> <n> <done|blocked|skipped> --note '<one line>'`. On exit 2 write nothing (section 1). A unit that stops is set `blocked` with its reason, and the next one starts. `left: <n>` counts the open units, and each `blocked:` line is one for the close; behind `done`, so is each `ended:` line. `set` prints back what it wrote.

- **Where a unit's line says `map due`, the map comes first,** behind `next` and before the part: `capture-awareness` with `architecture <mode> --project <absolute root> <target>`.
- **`answers` behind a unit is what the person picked,** so its part asks nothing. `full`: the whole run, whatever the state. `report`: nothing runs and nothing is written; its REPORT comes from the doc. `bar 80% line`: the bar to judge against. `suite run`: start what the suite needs; `suite unmeasured`: record it as unmeasured. With none of the first two the state decides: `current` architecture is verified and rewritten, each other one runs.
- **The project is the unit's.** `<docs-path>` is that project's own docs root. Every file path is absolute under the unit's root, and every command runs there in a subshell, so this session's folder does not move: `( cd '<absolute root>' && <command> )`. Each seat brief carries `project: <absolute root>`. A unit marked `seats: inline` runs INLINE. In a lone project the root is the folder you are in.
- **`leave out <paths>`: the unit is this root's own code,** project `.`. Its docs are the root's, and no file under those paths, which are its joined projects, is listed, read, measured or named in the doc: every seat brief carries the words, `capture-awareness` gets them right behind its root, a test run names only the root's own suites, and each `git diff` and `git status` takes `-- . ':(exclude)<path>'` for each.
- architecture-quality: read `references/architecture-quality.md` and follow it.
  - `references/architecture-quality-doc-shape.md` - the findings gate, the buckets and the doc's shape, read before JUDGE.
- code-quality: read `references/code-quality.md` and follow it.
  - `references/code-quality-doc-shape.md` - the rule sources, the findings gate and the doc's shape, read before JUDGE.
- test-coverage-quality: read `references/test-coverage-quality.md` and follow it.
  - `references/test-coverage-quality-weak-points.md` - the exclusions, the findings gate and the buckets, read at ANALYZE.

Each part's contract file is read in full at its step, never from the part's mention alone, and read once for all projects. The run is one skill load: no fresh-session gate fires between parts. After a compaction `resume --own` (section 1) names the unit to start again, with its answers.

## 4. Callers

- A calling flow's Skill call hands `<type> <DELEGATED|INLINE> <project> <target>`; the project only at a workspace root. The mode word marks the run as started by a flow: no project ask, no opening ask, no run file, and the part inherits the mode.
  - Take the root, the state and the `answers` of the calling loop's unit from the one `unit: -` line of `node .claude/hooks/quality-run.js unit <type> '<project>'` (`.` in a lone project, and for a root's own code). Then run that one part (section 3).
  - In a loop without its run file, the answers stand in this chat.
- A command the person typed always goes through `plan` (section 1), one with a mode word and a project too: its mode word only takes the mode question away. The form without a run is a calling flow's alone.

## 5. The close

One unit: its REPORT, as its reference writes it. Several: the blocked units first, then one line per unit in run order, `<project> <type>: ran - <its REPORT block's first line> | skipped | blocked - <why>`, then each REPORT below. A unit an earlier session ended has its line from the note on its `ended:` line.

A run that stops with units open, or a person who picks a fresh session: run `node .claude/hooks/quality-run.js release <run id>`, and end the close with these lines, the command it printed alone in its fence. Without the release the next session is refused while this one counts as live. A run without its file has no release: name the command for the open units, `/capture-quality <types> <projects> <target>`, in its place:

In <the folder this session started in>, type `/clear`, then send:

```text
<the printed command>
```
