# loop-quality - evidence appendix

## Contents

- [Architecture](#architecture)
- [Code](#code)
- [Tests](#tests)

## Architecture

The measured anecdotes behind this skill's rules, kept out of the run-time body so every session stops paying
for them. Audit material: read it to learn WHY a rule is shaped the way it is, never to run the skill.

### Intro
- **a skill-level `model` pin applies only for the rest of the turn in which the skill activates** - measured: three invocations ran the session model, while agent-level pins held exactly; the documented turn scope is what the measurement shows, so the session model is the lever

### 1. ANALYZE + ASSESS (lens sweep, now in references/loop-mechanics.md)
- **the brief pastes the RELEVANT map sections, never a bare path to the whole doc** - measured: 7 seats each whole-read an identical 8.4k-token map, md5-proven, because the brief passed only the path
- **Lenses are disjoint by construction; sweeps find what captures miss** - proven practice across eleven consecutive rounds of one project's loop: sweeps surfaced real off-list production bugs, including a fee under-charging money bug and a silent config zero-default, that captures and the work list never held

### 2. TRIAGE + FIX by tier
- **The brief states `note: none`; a note handed is named literally** - measured: un-briefed seats wrote unrequested notes and ran full-store note listings
- **gate the returned plan with an actual Skill invocation, stated here** - the reference carrying it went unread in two runs, one of which paid 41k tokens of rework for a defect the gate exists to catch
- **a self-declared downgrade on the old small-tier stamp is the silent downgrade** - measured: 'so I'm proceeding' built a substantial fix on a 29-minute-old stamp for an unrelated consent

### Why the loop no longer edits the assessment
This loop used to prune `architecture/ASSESSMENT.md` under the docs root itself at a step between FIX and LOOP-or-STOP - delete resolved weaknesses, add exposed ones, one batched edit per round. It never held: six audited rounds broke the one-batched-edit rule at 5-11 edits each, twice right after the model narrated 'writing it as one batched edit' (self-reported counts were wrong in three of them - only the mechanical count ever held), and a no-prune round grew the doc's history +8.2KB in one pass. The fix was not a stricter edit protocol - it was removing the loop's write access entirely: the findings capture (now `capture-quality`'s architecture-quality part) recomputes the doc fresh every round from the map, the code and the decision log, so there is nothing left for this loop to prune. The measurements above are why that redesign happened, not a rule still in force.

### 3. LOOP or STOP
- **decide off the set already in context; do not re-run the findings capture just to re-read it** - the same waste the old rule caught (21 needless re-reads of the file-based assessment / 33.5k tokens in one session) recurs one layer out if the capture itself gets re-invoked out of habit instead of trusting the in-context result
- **a verdict line without the ask's receipt is an unfinished step 3** - measured: a continue-ask fired without the fresh-session option and round 2 ran inside the same 411k-ctx/msg chat
- **a substitution offered back in prose is a skipped mandatory step** - measured twice: one run silently downgraded to a hand reconcile, another improvised a single mis-permissioned dispatch the read-only agent rightly refused
- **Outcome: a fresh-session handoff is a LOOP handoff, not CAPPED** - two audited rounds labeled the same state differently; the rule is the tiebreak
- **Baseline: the push state when commits exist** - measured: three committed rounds sat unpushed until the user asked twice what was left
- **Memories: the trio receipt restated in the report** - loop rounds measured 0 purges with the rule sitting unloaded
- **Next actions ship IN the report, not on request** - measured: a CAPPED stop without one cost three clarifying prompts and an ad hoc doc no contract names
- **the commit decision goes through AskUserQuestion, never a prose 'your call' bullet** - measured: three such bullets in one session drifted unresolved for 5h while the uncommitted set grew 16 -> 23 files

### Bounded and honest
- **Each round boundary is a fresh-session resume point** - measured: carried-forward conversation, not tool output, dominates session cost

### Rules
- **the dispatch guard is deliberately tier-blind, so an unstamped small-tier dispatch bounces** - measured: one sat blocked 34 minutes behind an unrelated substantial approval
- **the resumed small-tier stamp quotes the RESUME BLOCK's own dispatch line** - measured: a resume improvised its stamp source from general instructions
- **The mode answer covers the WHOLE round** - measured twice: every small-tier fix of one DELEGATED round was applied inline; another round's ask covered only 'the lens sweep' and the fix ran unmoded

## Code

The measured anecdotes behind this skill's rules, kept out of the run-time body so every session stops paying
for them. Audit material: read it to learn WHY a rule is shaped the way it is, never to run the skill.

Every section below measures the numbered-prompt run, which was this skill's whole body before 2.0.0 and is
now its STAGED mode (`references/staged-mode.md`). The default analyze-triage-fix loop is new in 2.0.0 and
has no measurements of its own yet.

### Intro - autonomy, pauses and the approval stamp
- **every other decision ... you make yourself, apply, and log** - measured: one run asked the user a mid-stage FIX-mode question this line already forbade
- **never a prose 'which do you want?' that ends the turn with the handoff unwritten** - measured: one mid-pass stop narrated two options and left RUN-STATE unwritten until the user asked what to paste into a new session
- **never a relative Bash write, which follows whatever cwd the shell drifted to** - measured: two sessions landed the stamp in a phantom nested docs tree and lost dispatches to the guard
- **never retry blind, and never let a run degrade to inline with nothing said** - measured: five sessions in one project silently degraded every FIX to inline for a whole 12-stage run because the stamp could not be written and nothing said so
- **an earlier session's leftover stamp is not consent** - measured: a 2h52m-old stamp from another session authorized five implementer dispatches
- **an orchestration or fan-out tool never replaces DISCOVERY, the numbered stages, or the anti-gaming sweep** - measured: two runs re-implemented the loop as ad hoc fan-out scripts and lost the sweep entirely

### Intro - stage boundaries and the fresh-session ask
- **carried-forward conversation, not tool output, is what dominates session cost** - measured across the audited loop sessions: the carried conversation, not tool output, dominated per-message cost
- **A step, not advice** - the advice form was ignored in 4 of 4 audited long sessions
- **DECISIONS.md, a side file no resume reads whole** - measured: the all-in-one carryover grew to ~1,447 lines and its whole-file resume read alone was 39% of one session's tool-result volume, recurring in 8 of 11 sessions

### EXECUTION MODES
- **Seats are always the NAMED domain seats, never a generic seat** - measured: one run put all 10 dispatches on generic seats, losing every seat pin, preload, and trap-list

### OUTER LOOP
- **a next stage started with that field absent is a protocol violation, headless runs included** - measured: one headless run recorded three stage outcomes and fired zero of the three mandated asks; the same model honored the identically-shaped run-start ask, so the binding lives on the outcome line, not in prose reminders
- **Review the FULL diff - never cap it** - measured: one sweep piped the diff through `head -400` - harmless that run only because the diff was 177 lines

### INNER LOOP
- **one auditor ALWAYS takes the cumulative diff ... (the diff-lens seat) - stated here because a resumed session re-reads this file** - measured: one resume dropped the diff-lens seat with the rule sitting unread

### RULES
- **An enumerable finding class ... pairs the model audit with the deterministic scan** - measured: five auditors together missed 6 of a class's 81 instances that a one-line grep listed

## Tests

An audit appendix, not a run-time load: read it when a rule in SKILL.md looks like ceremony, never
during a round.

- **The red-check runs before a flagged spec is rewritten (2. TRIAGE + FIX).** About 1 in 20 flags was
  false, caught only by this check.
- **The round verdict carries the fresh-session ask's receipt (4. LOOP or STOP).** The step-not-advice
  form alone was still skipped: one session ran rounds 4 and 5 inside the same 13h chat with only a
  prose question between them - 79.3M cache-read, against 9.4M for the round that owned a fresh
  session.
- **The close restates the purge receipt (4. LOOP or STOP).** Loop rounds measured 0 purges with the
  trio reference's rule unloaded.
- **The commit decision is an ask, never a prose bullet (4. LOOP or STOP).** Three 'your call' bullets
  in one session drifted unresolved for 5h while the uncommitted set grew 16 -> 23 files.
- **Each round boundary is a fresh-session point (Bounded and honest).** Carried-forward conversation,
  not tool output, dominates session cost - measured across the audited loop sessions.
- **The resume reads `## Resume` ranged (Bounded and honest).** Whole-file round-start reads cost
  ~15-16k tokens each on a grown doc, ~24% of it needed.
- **The resume loads the capture's protocol (Bounded and honest).** Two resumed rounds skipped it and
  reconciled by convention-copying instead.
