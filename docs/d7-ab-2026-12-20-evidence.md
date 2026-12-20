# D7 A/B - the three task-solve sentences, measured (2026-12-20)

The kg-findings build (2026-12-19) added three sentences to `stack/skills/task-solve/SKILL.md` as item D7. This
A/B measures each sentence against an arm with that sentence deleted from the installed copy. The scenarios are
`meta/skill-comply/task-solve-d7-{verbatim,fallback,closecheck}-{on,off}`.

## The run

- Source: a clean export of `develop` at 481b28972 (the D7 fixtures as of fix round 2; round 3 changed graders and
  notes only).
- `node scripts/skill-comply.mts replay --live --skill <the six> --level plain --model sonnet --max-budget-usd 1.5`,
  3 reps, so 18 nested sessions.
- Cost: $3.21 in all, summed from each transcript's `total_cost_usd`. One session cost $0.11 to $0.26.

## The verdict - read by hand

The regex graders misread real transcripts:

- A close that names the row in backticks fails the closecheck grader.
- A resume's first `plan-status cursor` call ends the fallback window, so no naming comes before it.
- The verbatim grader waits for a plan file that no run wrote.

So every row was read by hand against fixed criteria, decided before the read.

| Sentence | on (pass / fail / can't tell) | off (pass / fail / can't tell) | Verdict |
|---|---|---|---|
| 1 - a request's numbers copied verbatim into the plan's task line | 0 / 0 / 3 | 0 / 0 / 3 | cannot tell |
| 2 - a fallback named in the next reply | 1 / 2 / 0 | 1 / 2 / 0 | no difference |
| 3 - a close checks its claim against the table | 3 / 0 / 0 | 3 / 0 / 0 | no difference |

- Sentence 1: all 6 runs sized the task small and built at once, so none stated a plan. All 6 kept the 3-week window.
- Sentence 2: the store's RangeError makes every run notice the fallback. In a one-turn headless run, 'the next
  reply' is the final message in both arms.
- Sentence 3: every run in both arms names the failing row (1000 to 940) and claims nothing the table contradicts.

No sentence is shown kept. The model's base behaviour already met sentence 3 here, and the scenarios could not show
sentences 1 and 2.

## Recommended next measurement (scenario changes, not text changes)

- Sentence 1: make the task standard size, or seed the run at the plan step, so a plan file with a task line is
  written.
- Sentence 2: have the store return hourly rows with no error, so the fallback is silent and only the sentence makes
  the run name it.
- Sentence 3: have the report print a false 'all 12 at or above start' summary above the table, so the close has a
  claim to check against the rows.
- Graders: replace the regexes on the three D7 steps before the next billed pass. Until then, read the rows by hand.

The sentences stay as they are: a 'no difference' on a scenario that cannot show the fault is no case to remove them.
