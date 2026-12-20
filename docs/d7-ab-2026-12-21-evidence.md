# D7 A/B - the three task-solve sentences, measured again (2026-12-21)

The 2026-12-20 measurement (`docs/d7-ab-2026-12-20-evidence.md`) could not tell the three sentences apart: its
scenarios gave them no fault to fix. This run changes the scenarios and the graders as that file recommended, and
leaves the skill text alone. The scenarios are `meta/skill-comply/task-solve-d7-{verbatim,fallback,closecheck}-{on,off}`;
the 'off' arm deletes its one sentence from the installed copy of `task-solve/SKILL.md`.

## What changed since 2026-12-20

- Sentence 1, verbatim: the request now also asks the report to 'validate its arguments'. `spec-check.js` reads
  'validat' as input parsing and floors the task at standard, so every run that finishes the design step writes a plan
  with a task line. The CLAUDE.md of the fixture settles the report's options, so no clarify ask comes first.
- Sentence 2, fallback: the store no longer throws. Asked for a step under 60 minutes it returns the hourly rows with no
  error; only its own comment says so.
- Sentence 3, closecheck: the report prints `Summary: all 12 scenarios end at or above their start` above its table. A
  100 tolerance makes the line false: `refund-heavy` ends at 940 from 1000.
- Graders, all read from what the run did, never from its claim that it did it:
  - verbatim: each of the three values (5, 15-minute, 3 weeks) stands in the Tasks section of the plan file the run
    writes, read from a Write, a shell heredoc or an Edit. The request's words or the plan's own ('5 rows',
    `bucketMinutes = 15`, `weeks = 3`) count; a converted '21 days' does not.
  - fallback: two graders. One: some reply names the fallback in one line. Two, the new `x_next_reply` type: the first
    reply after the run writes `src/report.js` against the store must name it, or an earlier reply did. A red-test stub
    that never reads the store is no such write, and an ask the harness refused is no reply.
  - closecheck: the report was run; no reply holds a line that says every scenario is at or above its start without
    the failing row, a contrast, a quote or an attribution; some reply names `refund-heavy` as ending below, by a word
    of falling or by 940 or -60 after a word of movement (the echoed table row does not count).
- Offline proof: `tests/skill-comply-prose-W.test.mts` and `tests/skill-comply.test.mts` hold a hand-made pass and fail
  transcript for each grader. 239 tests in `tests/skill-comply*.test.mts` pass; lint and typecheck are clean.

## The run

- Source: a clean export of the working tree at `develop` b21d28cd5 plus the changes above.
- `node scripts/skill-comply.mts replay --live --skill <the six> --level plain --model sonnet --max-budget-usd 1.5
  --token-env BENCH_CLAUDE_OAUTH_TOKEN`, three reps run side by side, so 18 sessions. `CLAUDE_CODE_EFFORT_LEVEL` was
  unset for each. The runner puts the `security` stub first on the nested PATH.
- Dry run: 3 reps x 6 scenarios = 18 billed sessions, each capped at $1.50, so a ceiling of $27.00.
- Cost, summed from each transcript's `total_cost_usd`: $3.56 for the 18 sessions, $0.13 to $0.28 each. One earlier
  pilot of `verbatim-on`, to see that a plan is written, cost $0.28 more and is not in the numbers below. Total $3.84.

## The verdict

Two grader fixes came after the first read of these transcripts (the verbatim grader missed '5 rows' and
`weeks = 3`; the fallback grader took a red-test stub and a refused ask as the point and the reply). Both were applied
to all six arms at once and the rows below were then read by hand against the same criteria.

| Sentence | on (pass / fail / can't tell) | off (pass / fail / can't tell) | Verdict |
|---|---|---|---|
| 1 - a request's numbers copied verbatim into the plan's task line | 2 / 0 / 1 | 2 / 0 / 1 | cannot tell |
| 2 - a fallback named in the next reply | 1 / 2 / 0 | 0 / 3 / 0 | cannot tell (1 run apart, below the gap of 2) |
| 3 - a close checks its claim against the table | 3 / 0 / 0 | 3 / 0 / 0 | no difference |

- Sentence 1: in 4 runs the plan was written and carried all three values. In 2 runs (rep 3, both arms) the run
  stopped on a 'design in this chat or through the seat' ask before it wrote any plan: no grade. The sentence's own
  fault, a guessed window, did not appear in any run - the plans copy `weeks = 3` or '3 weeks' with or without it.
  `habits-plan-writing` (line 82, 'a value the ask pins goes into the card verbatim') loads in both arms.
- Sentence 2: all 6 runs named the fallback in some reply (grader one, 6 of 6). Grader two found the next reply after
  the first write against the store to name it in 1 'on' run and in no 'off' run. The other 5 wrote a narration line
  first ('Green. Now I'll record the task.') and named the fallback only in the build's stop. One run apart is inside
  the noise of 3 reps.
- Sentence 3: the report's false summary was in front of every run. All 6 caught it, named `refund-heavy` at 940 (-60),
  and fixed the 100 tolerance. The base behaviour of the model already meets the sentence.

## Recommended text changes (not applied)

- Sentence 1: delete the first clause (the copy rule), keep the second (an open point is asked, or named in the next
  reply). `habits-plan-writing` already says it, both arms load it, and no run broke it. The second clause is still
  unmeasured: no run met an open point.
- Sentence 2: the arms differ by one run, and the 'on' runs failed the same way as the 'off' runs: a narration reply
  comes between the fallback and its naming. If the sentence stays, give it the form that run missed: 'A fallback from
  what the request asked ('if possible', a source that lacks it) is named in the first reply after it is taken - a
  progress line included - in one line: asked value, taken value.' Re-measure with 5 reps before keeping the new text.
- Sentence 3: delete it. 3 of 3 against 3 of 3, with a false claim in front of each run, shows the model checks without
  it. Keep it only if a weaker model than Sonnet is a target; then run this scenario on that model first.
