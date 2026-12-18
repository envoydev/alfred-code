---
name: refining-plans
description: "Use when a spec or plan is drafted for the user's approval, or on 'grade this plan' / 'scoring for plans' - a fresh reviewer grades it to the pass score."
---

# Refining plans - an independent grade before the handoff

The user's bar for anything they approve before work starts is 9 or 10 out of 10 from an independent grade, and they should never have to ask for it. A fresh reviewer that never saw this conversation grades the draft against a fixed rubric, the author revises, and the draft reaches the user only once it passes or the loop stops.

## When to use

- Before the step that asks the user to review a written spec, an implementation plan, a design doc, an ADR or a migration plan in this repo - after the author's own self-review, never in place of it.
- Again when the user's requested changes alter a graded draft's substance; a wording fix needs no new grade.
- Also when the user asks for it in their words - 'grade this plan', 'scoring for plans', 'score the spec'.
- Not for code diffs (the review skills own those), and not for an inline plan of five to ten lines.
- Off once the user says to stop it or turn it off - 'stop scoring', 'turn off scoring', 'disable scoring', any words - in this session and every later one until they turn it on, the always-grade rule and a `KIT_SCORING=on` variable included. A handoff in the session where they said it says `ungraded - scoring stopped` in place of a score path.
- Off as a standing default where a session finds it so (the Settings step below finds `scoring` off): the handoff says `ungraded - scoring off in the settings`. A grade the user asks for in their words runs all the same, and once they say to turn scoring on or enable it, it is on until they turn it off.
- What the user says about it is saved in the kit's settings file, `.claude/kit/settings.json`, and outranks a `KIT_SCORING` variable. Where that request's `kit status` line says `saved: scoring=off in .claude/kit/settings.json` (or `on`), the status hook saved it; where it carries no `saved: scoring=` - it says `not saved`, says nothing of it, or did not arrive - run `node .claude/kit/settings.mjs set scoring off` (or `on`) yourself.
- Cost, measured 2026-10-24 on a 250-300-line design: 160k-280k tokens and 9-13 minutes per round on Opus; that run took five rounds (60, 86, 86, 91, 95).

## Settings

Before round 0, take the values from the `kit status` line the status hook added to the request; where none arrived, run `node .claude/kit/settings.mjs` once. Both give the values this run takes, each with its source:

- `scoring` off - stop here unless the user asked for this grade in their words.
- `passScore` - the score this run grades to, 'the pass score' below. Where neither source is there, 90.
- `reviewModel` - the reviewer's model. Where it says `none` or neither source is there, `opus`.
- `scoringEnd` - how the loop ends: `rounds` (the default) or `level`, as 'The loop' below says.
- `scoringRounds` - in `rounds` mode, the most graded rounds the loop runs, round 0 counted (3 by default).
- `scoringStall` - in `level` mode, the graded rounds in a row with no progress that stop the loop, as 'The loop' below defines progress (3 by default).
- What the user says for this run only outranks the settings: 'grade it to 95', or a review model named for this run. A review model named without that limit ('grade with fable') is a saved setting, and the `kit status` line gives it from then on. So are 'scoring until level', 'scoring 5 rounds' and 'stall after 4': where that request's `kit status` line says `saved: scoringEnd=level in .claude/kit/settings.json` (or `scoringRounds=`, `scoringStall=`, `passScore=`), the status hook saved it; where it carries no `saved:` for a scoring word the user said - it says `not saved`, says nothing of it, or did not arrive - run `node .claude/kit/settings.mjs set scoringEnd level` (or `scoringRounds <n>`, `scoringStall <n>`, `passScore <n>`) yourself and say what it printed.
- Write the pass score, the review model, `scoringEnd`, `scoringRounds` and `scoringStall`, each with its source, to `refining/<slug>/run.md`, with the run's first round number: the number round 0 gets in the scores file, which the script's `--first` takes. After a compaction, Read that file before the next round: it is how the run's values outlive the summary.
- Auto-run is on when the `kit status` line, or `node .claude/kit/settings.mjs`, says `autoRun=on`, and nothing else counts. The user's words in this session that turn it on are saved first, as the `auto-run` skill's switch steps say, and then the line reads on.

## Inputs

Write them to a folder `refining/<slug>/` in the session scratchpad. The slug is the one 'The scores file' below defines:

1. `task.md` - the user's request and hard constraints verbatim (typos kept), their answers to the design questions, and the repo constraints the draft must honour (from `AGENTS.md` and the rules). No author reasoning, no alternatives weighed, no self-assessment.
2. The artifact is the file the request asked for - the spec file, the plan file - never a stand-in: a chat summary or an inline outline is never graded in its place, and a missing file is written first (2026-10-25: 3 of 18 scored stack runs graded an inline plan instead of the plan file asked for, and lost all 3). For an implementation plan, the spec it implements is part of the artifact (the reviewer prompt's last line says how to pass it).
3. Nothing the reviewer reads carries a score, a grade history or a review note - a status line such as 'graded 60, 86, 91' tells it this is a revision. Copy such a file into the folder without that line and pass the copy.

## The loop

Round 0 grades the draft; each later round revises, then grades again. `scoringEnd` sets how the loop ends:

- `rounds`: at most `scoringRounds` graded rounds, round 0 counted. A caller that names fewer - the audit flow grades a plan twice at most - wins: the loop runs the smaller number. The loop also stops early, as step 4 says.
- `level`: re-grade until a full PASS (the pass score or more, no BLOCKER and no MATERIAL open) and stop only after `scoringStall` graded rounds in a row with no progress. A round is progress when it holds fewer open BLOCKERs or fewer open MATERIALs than any round before it, or when it beats a best total that is under the pass score. A round with nothing open whose total and ceiling are both under the pass score is never progress. `scoringRounds` and a caller's limit do not apply.

1. Dispatch ONE new reviewer: the Agent tool, `subagent_type: general-purpose`, `model:` the review model, description `Review <kind> round <n>`, prompt = `references/reviewer-prompt.md` with TASK = `task.md`, RUBRIC = `${CLAUDE_SKILL_DIR}/references/rubric.md`, ARTIFACT = the draft (and, for a plan, its spec). Never a fork, never resumed, never told earlier scores, findings, the change log, or that this is a revision.
2. Validate the scorecard: recompute each criterion as weight x met / 4 and the total rounded; flip a `yes` with no quote to `no`, and an `n/a` on a check that allows none to `no`; apply the BLOCKER cap of 60. Change nothing else. A malformed reply gets one re-run with a new reviewer - a failed grade, not a second opinion. A well-formed grade is never repeated on an unchanged draft: a fail is revised at once (2026-10-25: 10 of 10 stack re-grades of an unchanged draft were followed by the revision anyway, 16% of the scored minutes). Save it as `round-<n>.md` in the folder, and a copy of the draft it graded as `draft-<n>` (the draft's own extension) beside it. Step 4 publishes the round as 'The scores file' says, after its roll-back check.
3. Verify each finding against what it cites before acting on it. A finding that is factually wrong is rejected with the evidence, never 'fixed' to please the grader.
4. Decide. The pass score is the target, not a strict bar: whether another round is worth it depends on what it can still reach.
   - ROLL BACK first - when this total is lower than an earlier round's, copy the highest-scoring round's `draft-<k>` back over the draft and take its `round-<k>.md` as this round's scorecard: every rule below, the stall test and the next revision work from the best version, never the lower one. A tie keeps the newer draft. In `level` mode roll back only when the round is neither a full PASS nor one that holds fewer open BLOCKERs or fewer open MATERIALs than the best round: a full PASS ends the loop, and a round that closed BLOCKERs or MATERIALs is kept, and the stall test judges it. `rounds` mode rolls back as written. Why: a revision can trade a fixed finding for two new ones, and the user's bar is the best the loop reached, not the last it wrote (the user, 2026-10-27).
   - Publish the round as 'The scores file' says. Then measure the CEILING - the most the next round can reach in the current circumstances: the uncapped total plus the points (weight / 4) of each unmet check you can close with what is in hand - the reviewer's `[closable]` / `[needs: ...]` tag is its claim, the sum is yours (the repository, the docs, the user's answers so far). A check that needs a decision only the user can make, information nobody has, or a section this kind of artifact does not carry adds nothing, and an open BLOCKER whose fix needs such a decision keeps the cap of 60. `--closable` is the ceiling minus this round's published total - the capped one, never the uncapped total: a BLOCKER-capped round at 60 with a ceiling of 91 has 31 closable, and a round at 86 with a ceiling of 91 has 5. Print the ceiling on the round's line.
   - Run `node .claude/kit/scoring-next.mjs <scores file> --ceiling <c> --closable <p> --first <n>` as its own tool call - never joined to another command - with `<n>` the run's first round number from `run.md`. Add `--round-limit <n>` where a caller set a limit and `--bought <n>` for the user's 'one more round' answers in this run. It writes nothing and prints one line, `<decision> - rounds <used>/<cap>` or `<decision> - stall <k>/<n>`. Follow it. The script finds the scores file under the git top level of the working folder; where the project root is not that folder it exits 1. On exit 1, or where the script is missing, decide by the text below and put `script did not run` on the round's line.
   - `pass` - the pass score or more and no BLOCKER or MATERIAL open: finish. `pass-with-fixes` (`rounds` mode only) - the pass score or more, no BLOCKER, a MATERIAL open: finish too. Either ends with one fix pass and no further grade: fix every MATERIAL and MINOR the evidence confirms, reject with its evidence any finding the evidence shows wrong, and list each as fixed after the last grade in the handoff. A round to confirm a fix already checked against the finding's own evidence costs 160k-280k tokens and mostly measures grader noise. Aim for 100 only when every unmet check closes with information in hand and the stakes are high (stored data, a public contract, security, a release).
   - `revise` - revise (step 5) and go back to step 1. In `level` mode a pass with a MATERIAL open is `revise`: the MATERIALs are fixed and the draft is graded again.
   - `stopped <reason> ask` - fix the open BLOCKERs and MATERIALs the evidence confirms, then put the ask below and act on the answer. (2026-10-24: a round after a stall at 86 went on to 91 and 95, so a stall under the pass score is the user's call, not a stop.) Where a caller's limit is what stopped the loop (the cap equals the caller's `--round-limit`), put no ask: the draft waits for the user as the `plan-approval` rule says, its open findings listed.
   - `stopped <reason> approve-marked` - auto-run is on. Give every finding of the best round's scorecard one disposition: fixed (the recommended resolution applied), or rejected with the evidence that it is factually wrong. A decision only the user could make takes its recommended answer, ledgered as `Ruling: <the finding> - <the answer> - <why> - <cost if wrong>`. Nothing is deferred and the draft is not graded again. Then approve it marked, as the `plan-approval` rule says.
   - `stopped <reason> rule-blocker` - the same, and the best round holds a BLOCKER: take its recommended resolution and ledger it as a `Ruling:`. Where no honest resolution exists - every path is a guess - the step is failed work as the `auto-run` skill's 'Failed work' says: kept apart, named, and the run goes on with what does not depend on it.
   - The stops when the script did not run, in the stack's order and thresholds. `rounds` mode: `scoringRounds` graded rounds (the smaller of it and a caller's limit, plus one for each 'one more round' answer); a graded round that is not the run's first and rose by under 5 over the round before; a ceiling under the pass score; under 5 points closable over this round's published total. `level` mode: `scoringStall` graded rounds in a row, after the run's first, with no progress. A round is progress when one of these holds: it holds fewer open BLOCKERs than any round before it; it holds fewer open MATERIALs than any round before it; the best total before it is under the pass score, and its total is 1 or more over that best. Once the best total before it is the pass score or more, a higher total alone is no progress. A round that cannot get better is never progress: no BLOCKER and no MATERIAL open, a total under the pass score, and a ceiling under the pass score. The scores file holds no ceiling per round, so the newest round's ceiling judges the older rounds too. While the newest round is in that state, each older round with nothing open and a total under the pass score is no progress. While it is not, older rounds count by the other rules. Where no ceiling is given, this rule does not apply. A rolled-back round is no progress. The closable points do not stop a `level` loop, and the ceiling stops it only by this rule. Everything else is `revise`.
5. Revise: every BLOCKER, then every MATERIAL; a MINOR only when trivial. Each finding gets one disposition - fixed (what changed), rejected (the evidence), needs-human (the decision). Never delete substance to dodge a check, never add a hollow section to satisfy one, never edit the rubric or the reviewer prompt mid-run. A finding whose fix adds a guard, rule or feature the TASK does not name becomes one `## Optional` line, `Recommended - <reason>` or `Not worth it - <reason>`, whatever grade it came with, unless the request cannot be met safely without it - the rubric's C4.2 holds the grader to the same line.

```ask
The draft scored <S>/100 after round <n> (<why it stopped>); the next round can reach at most <ceiling> (<what blocks the rest>), for about 250k tokens and 12 minutes. How should it go on?
- 'Fix all, one more round (Recommended)' - the confirmed findings are fixed and a fresh reviewer grades once more
- 'Hand it over as is' - you review it now, with the open findings and the ceiling listed
- 'Answer <the decision> first' - only when a decision of yours is what caps the ceiling
```

Recommend 'Fix all, one more round' when the ceiling is the pass score or more; under it, 'Answer `<the decision>` first' when your decision lifts it, else 'Hand it over as is'. The recommended option is always listed first. In `level` mode a 'one more round' answer revises and grades once more, and the script's next line decides.

With auto-run on the ask is not put and nothing waits for the user: the script's action is `approve-marked` or `rule-blocker`. A decision only the user can make - an `Answer <the decision> first` recommendation, a MATERIAL tagged `[needs: ...]` - takes that decision's own recommended answer. Write `Ruling: <the ask> - <the option taken> - <why> - <cost if wrong>` to the run's ledger when one is named (a plan's `progress.md`, a task ledger under `docs/superpowers/`), else to `docs/superpowers/<YYYY-MM-DD>-auto-run.md` - the default ledger of the `auto-run` skill. A SELF grade (the fallback below) is approved the same way, marked SELF. Why: the user wants the plan made the best it can be without being asked; a stop under the pass score is settled by fixing or rejecting every finding, never by a wait (the user, 2026-12-13, replacing the rulings of 2026-11-25).

## The scores file

alfred-mods reads each graded draft's rounds from a file, so every saved round is published there (its README, 'Plan and score files', is the contract).

- Slug: the graded file's basename without a leading `YYYY-MM-DD-` and without its extension. A file with a fixed name in a run folder - an audit's `plan.md`, `ts-convert`'s `convert.md` - puts the folder's name first: `<folder>-plan`. The `refining/<slug>/` folder uses the same slug.
- Project root: the folder the session started in, never a seat's worktree. Why: alfred-mods reads these files from the folder its own session runs in, so a file under a worktree shows in no other session's band (the alfred-mods session's word, 2026-11-19).
- Root: `.alfred-mods` under the project root, whatever `plansFolder` says. Why: alfred-mods shows these files only under its `plansFolder` `.alfred-mods` or with the field unset - `.alfred` shows Alfred Code's own plans and `default` none - and a write under `.alfred/` or `.claude/` makes a folder the user does not want (the user, 2026-11-25).
- Path: `<root>/scores/<slug>.json` under the project root.
- Read the file where it exists, append the round, and rewrite the whole file with the Write tool. Never use Edit.
- Never change an earlier round. A later run on the same slug appends with the next round number after the file's last.
- Fields: `version` 1, `slug`, `subject` `{ kind: 'plan', ref: <slug> }`, `scale` 100, `updatedAt` (ISO 8601), and `rounds[]`, each `{ round, at, total, criteria, findings }`.
- `criteria`: one entry per rubric id (`C1` to `C7`), the value `round(100 x points / weight)`.
- `findings`: `{ text, severity }` only, severity `BLOCKER`, `MATERIAL` or `MINOR`. Give no id, status or by: a fresh grader each round cannot recognise a finding across rounds.
- A rolled-back round publishes the scorecard the loop takes for it, the best round's, so the score shown is the draft's. A `SELF` fallback grade is published the same way.
- Scoring off means the loop does not run, and no file is written.
- The file is a view, never a gate: a write the permission mode denies is skipped, the loop goes on, and the handoff says so.

```json
{ "version": 1, "slug": "token-refresh", "subject": { "kind": "plan", "ref": "token-refresh" },
  "updatedAt": "2026-10-27T13:10:00Z", "scale": 100,
  "rounds": [ { "round": 0, "at": "2026-10-27T13:10:00Z", "total": 60,
    "criteria": { "C1": 75, "C2": 50, "C3": 75, "C4": 75, "C5": 50, "C6": 50, "C7": 75 },
    "findings": [ { "text": "No migration rollback", "severity": "BLOCKER" } ] } ] }
```

## In the chat

- One line per round, never the scorecard table: `Round <n> - <S>/100 (<delta>) - ceiling <c> - <b> BLOCKER, <m> MATERIAL - <decision>`; in `level` mode `... - stall <k>/<n> - <decision>`. A rolled-back round's decision starts `ROLLED BACK to round <k>`; a decision decided by the text says `script did not run`.
- The handoff names the draft's path, the score path (`60 -> 86 -> 91 -> 95`; a drop shows where it went back: `60 -> 86 -> 82 (back to round 1) -> 91`), `independent` or `SELF`, the pass score and the review model where either is not the default, and every finding fixed after the last grade (not re-graded), each with its disposition where the run approved below the pass score. A status line goes into the file only now, after the loop.

## Fallback

No Agent tool, or two failed dispatches: grade in a separate step that reads only `task.md`, the rubric and the draft, looking for the reason to answer no before yes. Label it `SELF`; 100 is not allowed; a PASS says an independent review is recommended before work starts.

## Signs it was skipped

- A spec or plan handed over for review with no score path.
- The user asking whether it was scored.
- A reviewer that was told an earlier score, or read a file carrying one.
- A draft handed over, or revised again, that scored lower than an earlier round of the same run.
