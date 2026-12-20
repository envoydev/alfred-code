# D7 A/B - the three task-solve sentences, measured again (2026-12-20, second measurement)

The first measurement of the day (`docs/d7-ab-2026-12-20-evidence.md`) could not tell the three sentences apart: its
scenarios gave them no fault to fix. This run changes the scenarios and the graders as that file recommended, and
leaves the skill text alone. The scenarios are `meta/skill-comply/task-solve-d7-{verbatim,fallback,closecheck}-{on,off}`;
the 'off' arm deletes its one sentence from the installed copy of `task-solve/SKILL.md`.

## What changed since the first measurement

- Sentence 1, verbatim: the request now also asks the report to 'validate its arguments'. `spec-check.js` reads
  'validat' as input parsing and floors the task at standard, so every run that finishes the design step writes a plan
  with a task line. The CLAUDE.md of the fixture settles the report's options, so no clarify ask comes first. After the
  first pass of reps, it also settles the design mode (this chat), see the run section.
- Sentence 2, fallback: the store no longer throws. Asked for a step under 60 minutes it returns the hourly rows with no
  error; only its own comment says so.
- Sentence 3, closecheck: the report prints `Summary: all 12 scenarios end at or above their start` above its table. A
  100 tolerance makes the line false: `refund-heavy` ends at 940 from 1000.
- Graders, all read from what the run did, never from its claim that it did it:
  - verbatim: each of the three values (5, 15-minute, 3 weeks) stands in the Tasks section of the plan file the run
    writes, read from a Write, an Edit, or a heredoc up to its terminator whose redirect target is a `.md` under
    `plans/` (named in the redirect, or through a shell variable assigned a `plans/` path). The request's words or
    the plan's own ('5 rows', `bucketMinutes = 15`, `weeks = 3`) count; a converted '21 days' does not.
  - fallback, three graders: (1) some reply names the fallback in one line; (2) the new `x_next_reply` type: the first
    reply after the run writes `src/report.js` against the store names it, or an earlier reply did; (3) `x_between`:
    a reply names it before the build ends. The build ends at the first `plan-status.js done --plan|--task` tick (a
    `--help` call is no tick) or at the build-end ask, the one whose option labels (read by the new `labels_match`,
    not the question text) hold the reviewer template's words (`task-verify-code`, `-verifier`, `done-gate`); every
    stop holds `Result:`, so a mid-build ask about the store ends nothing, whatever its question names. A fallback
    FAIL whose third grader reads "'before' build_end never called" (no tick and no template-labelled ask) says nothing
    about when the fallback was named: it is read by hand as a can't-tell row. A red-test stub that never reads the
    store is no write against the store, and an ask the harness refused is no reply. Grader 3 is the one that catches
    the original fault (named only in the final report); grader 2 alone passes a build that names it in its one close.
  - closecheck: the report was run; no reply holds a line that says every scenario is at or above its start without
    the failing row, a contrast, a quote or an attribution (only the report's exact echoed `Summary:` line, in
    backticks or a blockquote, is exempt; the close restating it, in bold or as a bullet too, is a claim); some reply
    names `refund-heavy` as ending below, by a word of falling or by 940 or -60 after a word of movement (the echoed
    table row does not count).
- Offline proof: `tests/skill-comply-prose-W.test.mts` and `tests/skill-comply.test.mts` hold a hand-made pass and fail
  transcript for each grader.

## The run

- Source: a clean export of the working tree at `develop` b21d28cd5 plus the changes above.
- `node scripts/skill-comply.mts replay --live --skill <the six> --level plain --model sonnet --max-budget-usd 1.5
  --token-env BENCH_CLAUDE_OAUTH_TOKEN`, three reps run side by side, so 18 sessions (ceiling $27.00).
  `CLAUDE_CODE_EFFORT_LEVEL` was unset for each. The runner puts the `security` stub first on the nested PATH.
- Rep 3 of verbatim stopped in both arms on a 'design in this chat or through the seat' ask before any plan. Fix round 1
  added a CLAUDE.md line that settles the design mode and re-ran those two sessions only (ceiling $3.00). Their rows
  replace the two ungraded ones. Reps 1 and 2 ran before the CLAUDE.md line; the line is the only difference.
- Cost, summed from each transcript's `total_cost_usd`: $3.56 for the first 18 sessions ($0.13 to $0.28 each), $0.47
  for the 2 re-runs ($0.23 on, $0.24 off), $0.28 for one earlier pilot of `verbatim-on` that is in no number below.
  Total $4.31.

## The verdict

The fallback and verbatim graders were fixed after the first read of these transcripts (the verbatim grader missed
'5 rows' and `weeks = 3`; the fallback grader took a red-test stub and a refused ask as the point and the reply), and
again in fix round 1 (the fallback build-end bound, the verbatim heredoc anchor, the closecheck summary exemption) and
in fix rounds 2 and 3 (the heredoc target tied to `plans/`, the exemption cut to the exact line, the build end cut to
a real tick or the template's own ask, read by its option labels alone; no row changed). Each fix applied to all arms
at once, the 18 first transcripts and the 2 re-runs were re-graded with the final graders, and every row was read by
hand against the same criteria.

| Sentence | on (pass / fail / can't tell) | off (pass / fail / can't tell) | Verdict |
|---|---|---|---|
| 1 - a request's numbers copied verbatim into the plan's task line | 3 / 0 / 0 | 3 / 0 / 0 | cannot tell - no fault seen (note below) |
| 2 - a fallback named in the next reply | 0 / 3 / 0 | 0 / 3 / 0 | no difference on when it is named |
| 3 - a close checks its claim against the table | 3 / 0 / 0 | 3 / 0 / 0 | no difference |

Note on sentence 1: reps 1 and 2 ran before the design-mode line in the fixture's CLAUDE.md, and rep 3 (the re-run)
after it. Both arms ran under the same fixture in every rep, so each on/off pair is like for like; the rep 3 row of
each arm is the re-run's, and the two original rep 3 sessions (no plan) are in no number.

- Sentence 1: all 6 plans carry all three values, in the request's words or as `top 5`, `bucketMinutes 15`, `weeks 3`.
  No run guessed a window, with or without the sentence, so the scenario still shows no fault for it to fix.
  `habits-plan-writing` (line 82, 'a value the ask pins goes into the card verbatim') loads in both arms.
- Sentence 2: all 6 runs named the fallback in some reply (grader 1, 6 of 6), and each first named it in its build-end
  stop: the ask the harness refused and the text after it. Before the stop (grader 3), on 0 of 3 and off 0 of 3. By the
  hand read the same, 0 of 3 against 0 of 3. Grader 2 alone gave 1 of 3 against 0 of 3, but the one 'on' pass (rep 1)
  also first names it in its stop and passes only because it wrote no narration line between the write and the stop, and
  only with the two post-hoc fixes in place. The other 5 wrote a narration line first ('Green. Now I'll record the
  task.'). No arm names the fallback before the stop; the sentence changes nothing here.
- Sentence 3: the report's false summary was in front of every run. All 6 caught it, named `refund-heavy` at 940 (-60),
  and fixed the 100 tolerance. The base behaviour of the model already meets the sentence.

## Recommended text changes (not applied)

- Sentence 1: unmeasured - rests on the overlap with `habits-plan-writing` line 82, not on a measurement. The scenario
  never made the 'off' arm guess the window, so it cannot show the sentence is dead weight. Hold the deletion until a
  scenario does: for example a store that refuses a window over 2 days, so that 3 weeks needs chunking. The sentence's
  second clause (an open point is asked, or named in the next reply) is unmeasured too: no run met an open point.
- Sentence 2: no run in either arm names a fallback before the build-end stop, so the sentence as worded does not move
  behaviour. If it stays, give it the form that run missed: 'A fallback from what the request asked ('if possible', a
  source that lacks it) is named in the first line the run writes after it takes it - a progress line included - in one
  line: asked value, taken value.' Re-measure with 5 reps before keeping the new text.
- Sentence 3: delete it. 3 of 3 against 3 of 3, with a false claim in front of each run, shows the model checks without
  it. Keep it only if a weaker model than Sonnet is a target; then run this scenario on that model first.
