# A run of several units, of a project below this folder, or with more than the mode to ask

## The projects

`ask: projects`: put ONE call, `multiSelect: true` on every question, one question per `question:` line with that line's projects, ` (k of n)` behind each question where there are several. Then run `plan` again with `--projects '<the picked paths, joined by commas>'` before `--`. Nothing picked: say so in one line, and stop. Under auto-run with the user away the hook parks this ask: the close prints the command with a project list to type.

```ask
waits for you: which projects should this run on?
- '<the first project> (Recommended)' - <its path>
- '<the next project>' - <its path>
```

An `own:` line: put its words behind the question. `.` is this folder's own code, never an option, and a typed `.` goes into the picked list as it stands.

## The opening call

Print the `unit:` lines. Then ONE call with two questions at most: the mode question of `SKILL.md`, left out where a `mode:` line stands, and the architecture part's reuse ask where an architecture unit's doc is current and no decision record is newer. For several projects that ask is one question, 'Reuse the current ones as the work list (Recommended)' / 'Recompute them all'; a project whose assessment is not current is captured either way. A tests unit with no doc: the bar question the coverage part of `capture-quality` asks, one per such project, four per call, in one more call right behind it, with run-it-or-record-unmeasured for a suite that cannot run here. So no unit asks in the middle of a run.

Store each answer at once, so a hand-off keeps it - behind `node .claude/hooks/quality-run.js`:

- the mode, as `SKILL.md` says; with nobody asked, INLINE
- the reuse ask, on each architecture unit that is `current`: `set <run id> <n> --answer <reuse|recompute>`
- a bar: `set <run id> <n> --answer bar <1-100>`, with `branch`, `function` or `statement` behind it where it is not on lines; a suite: `set <run id> <n> --answer suite <run|unmeasured>`. The unit's capture reads both by itself, so its call carries neither.
- last, when no question is open: `set <run id> --opened`

A question the idle timeout closed has no answer: store none and leave `--opened` out, so a `resume` puts it again.

The commit question is the next call, ALONE: the stop contract judges a call as one. Put it only on `commit: ask`:

```ask
Commit each finished type locally?
- 'Commit each finished type locally (Recommended)' - one local commit per finished unit, through the checkpoint
- 'Leave everything uncommitted' - the close prints the command with the commit words
```

Record it: `node .claude/hooks/quality-run.js set <run id> --commit <yes|no>`. With auto-run on, unless the user typed `auto-run on present`, the hook parks it, and the run goes on uncommitted. A stored answer opens no commit: the gate reads what the person typed in this session.

**A resumed run** prints its mode, its commit answer and the opening. `opening: due`: it prints each open unit; put the opening call over them, without a question whose answer stands on the `mode:` line or behind `answers`. `opening: done`: ask nothing of it again. `commit: asked yes` or `asked no` is this session's own answer to the question above. `commit: ask` in a new session: put the question, whatever an earlier session answered.

## A run that breaks off

- **After a compaction** in a run, its close included: `node .claude/hooks/quality-run.js resume --skill loop --own`, by yourself. It takes this session's last run and no other, and prints what a resumed run prints. `done` with the `ended:` and `blocked:` lines means the close is left: go on with it, and ask again only what this chat holds no answer to. Where no `run:` line was printed yet, run `plan` again with the typed words.
- **A `note:` that names the run file** (not written, gone, not readable), on any call: the run goes on without it. Work the `unit:` lines behind the note in their order, with none there the last ones printed. Call no `next`, `set`, `resume` or `release` again: the answers, baselines, rounds and each unit's note stay in this chat, where its captures read their answers too. Such a run is not handed off, so no fresh-session ask: a guard that asks gets 'Continue here'. With units open its close names the command for them, `/loop-quality <types> <projects> <target>`. A compaction ends it: say which units are done, which are open and what is uncommitted.
- **Exit 2 that says the run belongs to, or is held by, another session:** no fix and no commit any more. Name the files this session left uncommitted, and stop.
- **Exit 2 that says it was handed off:** end on the RESUME BLOCK again, with the command in that line.
- **A call of the script that was cut off:** the same call again.

## Working in a project from here

- The unit's root is absolute. Every file path is absolute under it, `<docs-path>` is that project's own docs root, and every command runs there in a subshell: `( cd '<absolute root>' && <command> )`. This session's folder does not move.
- Nothing of a project's unit is written to this folder but the run file and the approval stamps. The docs, the `loops/` prompts, the commit receipts and git are the project's own.
- `leave out <paths>`: the unit is this folder's own code, project `.`, and its docs, receipts and git are this folder's. No file under those paths is read, measured, changed or committed: every seat brief carries the words, `capture-awareness` gets them right behind its root, and each `git diff` and `git status` takes `-- . ':(exclude)<path>'` for each.
- Every seat brief carries `project: <absolute root>` beside its `plan: <plan id>`.
- A nested capture names the project, so it asks for none and starts no run.
- **A project with no test runner, in a run that holds its tests unit and another one:** when its turn comes, the tests part's 'No test infrastructure' item runs before its other units, under the tests unit's `n` and id. `set <run id> <n> --first` puts it in front, and `next` prints it with `runner first` until the work ends. Its baseline is recorded first; no capture and no `--round`. Then the item's plan, approval and stamp, the runner with its first tests, the build + tests, and the four commands of the sweep against that baseline. The stamp deleted, a commit of its own where the run commits, reviewed by `review-code` since no verdict stands for it. Then `set <run id> <n> --first done`: the unit stays `open` with no baseline, and `next` goes on in the run order. The next unit's baseline is taken after that, so each sweep reads its own unit's work alone. Declined or failed: set the tests unit `blocked` with the reason; the others open on the build alone. In a run without its file, keep the same order from this chat.

## Between units

- The note of `set <run id> <n> done` is the unit's Outcome with its commit sha or `uncommitted`: the close of a later session has nothing else of it.
- A finished unit with a commit yes: `habits-commit-checkpoint`, run with the project's root named. Without one it stays uncommitted, and the next unit's baseline is the `git stash create` sha; its baseline line names that work, so a red caused there is known. A project with no git makes no commit and says why.
- A unit that ends BLOCKED or fails its gate is set `blocked` with its reason and its APPROVED stamp deleted, and the next one starts, uncommitted work or not. A BLOCKED one's shipped fixes are first committed as `SKILL.md` step 3 says.
- No ask stands between units but the fresh-session one, where a hook says a fresh session pays back. On 'fresh', the RESUME BLOCK of `references/loop-mechanics.md`.
- A unit that starts again after a compaction or a resume keeps the baseline and the rounds `next` prints. Only its capture runs anew; one with a `verdict` has ended its loop and goes on at its stamp and commit.

## The close

The blocked units first, each with its reason. Then one line per unit - project, type, Outcome, commit sha or `uncommitted` - then each unit's report, on its own `**Outcome**` line with its type. A unit that stopped before a report gets no such line: the commit gate takes each type it reads there as run. A unit an earlier session ended gets its one line from its `ended:` line, and no report. Work left uncommitted: print `/loop-quality <types> <projects> <target> commit after each type`, with the run's own ones and no other word of the typed command. An unfinished run ends on the RESUME BLOCK, so the next session may take it at once.
