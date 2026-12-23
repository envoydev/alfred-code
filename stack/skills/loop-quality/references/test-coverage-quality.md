# The tests part

What differs from `SKILL.md` for this part, by its step. Every rule here is binding.

**Boundary.** Coverage lives OUTSIDE the build flows: implementers keep writing each task's tests as part of done (the `habits-done-gate` bar), but no build run measures coverage. This loop catches it up, never a substitute for that.

## 1. ANALYZE

INVOKE `capture-quality` with `test-coverage-quality <DELEGATED|INLINE> [<project>] <target>`, the project only in a run from a workspace root: the Skill tool, never its protocol replayed from memory. Where no Skill tool exists, say the coverage capture cannot run here and stop - a hand-rolled measurement is not comparable across rounds. The instrumented run stays the capture's, in the main session, in BOTH modes: a coverage run never enters a dispatch brief.

The work list is `<docs-path>/quality/COVERAGE-QUALITY.md`'s weak points, each with a tier and a simplify-testing action. The requirement and exclusions come from the doc.

## 2. TRIAGE + FIX

- Take weak points in leverage order. 'No test infrastructure' goes FIRST, early under this unit's `n` and id (`references/workspace-run.md`): propose the runner the stack's house testing skill records as default (else the framework's documented one, cited), and on approval wire the runner + coverage output and land first tests. It and a testability refactor are **substantial**.
- **small** (missing tests on existing seams) - the brief names the module, the uncovered symbols and the behavior each test must pin. DELEGATED dispatches each brief to the matching `<stack>-implementer`, exactly as the roster spells it, up to `ALFRED_CODE_MAXIMUM_RUN_AGENTS` at once (default 5), routes a red build/test to the matching resolver, and never sends the measurement. Tests assert behavior - a test written to touch lines is gamed coverage, not progress.
- A testability refactor stays behavior-preserving - the existing suite is green before and after.
- A fix that rewrites or deletes an EXISTING spec flagged `red-check pending` (the spec's name promises a behavior the audit says it never guards) runs the red-check FIRST: temporarily break that behavior and run the spec. This step is the label's only enforcement point.
  - **Still green** proves the flag: fix the spec and require RED against the same break before restoring.
  - **Goes red** means a false positive: leave the spec and report the disproof in the round outcome, so the reconcile records `red-check: disproved <date>` on the entry.

## 3. LOOP or STOP

- **Each round ends on the capture again,** before the verdict: closed weak points drop off, the numbers refresh, anything the fixes exposed is added. The doc is never hand-edited, and `<docs-path>/quality/ARCHITECTURE-ASSESSMENT.md` is never touched from here. That capture is the reconcile too: none runs again at STOP. Re-read only its `## Resume`, RANGED, after a compaction or resume.
- **SATISFIED** here means every measured surface meets the requirement, and only user-declined structural items or recorded overrides remain.
- The percentage is the proxy, pinned behavior is the goal: never weaken or delete an existing test (one exception: a spec the red-check just PROVED vacuous), never widen exclusions or lower the requirement - those two belong to the user, recorded in the doc. Do not chase the last decimal.
- This unit's verdict covers test files alone: the report names product code it changed, for a code round or a `review-code` run.
- The report adds a table of per-surface coverage before -> after, and the docs' state.
