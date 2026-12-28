# The code part

What differs from `SKILL.md` for this part, by its step. Every rule here is binding.

**Boundary.** Each round the capture judges the code against the project's own rules: the user's code preferences, the numbered prompts under the loops folder, the convention rules and the recorded code style. Not for restructuring or coverage, which are the other two parts'.

**STAGED** (the pre-2.0.0 numbered-prompt run, kept for a project that relies on it) - each stage prompt runs in numeric order as its own review-fix loop to that prompt's bar, with no assessment and no tiers. Reached ONLY when the unit's line says `staged`, typed (`/loop-quality code staged [TARGET]`) or resumed; then Read `references/staged-mode.md` and run it exactly as written - its own mode ask, stages, stage closes and final report - instead of steps 1 to 3. A `map due` call waits for that mode. A mode the run already holds answers that ask, and its answer is recorded as `SKILL.md` says. On a resume the unit's stage stands in `<LOOP_DIR>/RUN-STATE.md`, so Read `references/stage-close.md` first. Record the sweep baseline of its DISCOVERY with `set <run id> <n> --baseline <sha>`: a unit with none takes no verdict. The final report opens on the `**Outcome**` line of `references/loop-mechanics.md`, with `code` as its type, since the commit gate reads there which type ended. Its word is SATISFIED only where every stage was, CAPPED where one capped, else PLATEAU. Record that word as `SKILL.md` step 3 says; then `SKILL.md`'s stamp and commit lines apply. Its companions, each Read at its step and never up front: `references/rules.md` (before the first stage's first pass), `references/stage-close.md` (at each stage STOP or pause, and on resume), `references/delegated-mode.md` (DELEGATED only, before the first dispatch), `references/worked-example.md` (optional, when the inner loop's shape is unclear) and `references/bootstrap.md` (a missing or empty loops folder). The default run never switches into it on its own.

## The rule source - the loops folder
The numbered prompt files under `<docs-path>/quality/loops/` are the rules the capture judges the code against - each stage prompt's bar is a rule. An existing folder is used exactly as it is - never rewrite or renumber a prompt, and never seed the starter set around a folder that already holds `.md` files, which are the user's. Missing or empty: Read `references/bootstrap.md` and seed the starter set - the six prompts in `assets/loops-starter/`, copied, never read - silently before round 1's ANALYZE - a missing folder is never a reason to pause. The `0.`-numbered file is FIX discipline, not a rule: read it once, hold it for every fix, and fold it into every implementer brief; re-read it after a compaction or a resume.

## 1. ANALYZE

One capture, a Skill call: `capture-quality` with `code-quality <DELEGATED|INLINE> [<project>] <target>`, the project only in a run from a workspace root. It recomputes `<docs-path>/quality/CODE-ASSESSMENT.md` fresh; it has no zero-drift shortcut, so it always runs in full. The work list is its Must-fix findings, each with its rule, its file:line, its severity and its tier.

## 2. TRIAGE + FIX

- Take the findings in the assessment's rank order, severity first. Every fix holds the fix discipline. The rule id of a preference is `PERSONAL-CODE-PREFERENCES.md#c<n>`.
- Seats are always the NAMED domain seats, never a generic one. INLINE is for a scope of one module, never several slices. A wider run that is INLINE all the same (the user chose it, or nothing can dispatch) says so in one line and takes one module at a time.
- **small** - ONE brief per module batching its small findings: per finding the file:line, the rule it breaks, the smallest correct change already decided and the check that proves it; then the `0.`-numbered fix discipline's text folded in whole. An ambiguity the remediation leaves open is decided by the codebase's own precedent, never asked, and appended to `<docs-path>/quality/loops/DECISIONS.md` with that precedent.
- **Before any brief** - trace each finding to its exact line with a deterministic locator (the navigation tools for a symbol, grep for a text pattern) and note the sibling pattern the fix must mirror; a brief written from an untraced finding ships the capture's guess. A finding whose seat already quoted the locator and its reproducing output is traced - do not re-derive it.
- The designer's brief holds the finding, its assessment entry (rule, severity, remediation) and the fix discipline.

## 3. LOOP or STOP

- **A coverage limit.** Where the project's own config sets one (a threshold in the test runner's config, a gate in CI), the final test run of a unit that shipped a fix is the project's own command with coverage, once, as the final build + tests, before the sweep. A limit the unit broke is a red like any other: add the missing tests, never lower the limit. The project sets none: nothing to run, and nothing to say.
- Reconcile: run the capture again so `<docs-path>/quality/CODE-ASSESSMENT.md` reflects the code as it now stands. This run's declined set still applies.
- **Resolved** names each finding's rule. **Docs**: `quality/CODE-ASSESSMENT.md: recomputed`, or `skipped - nothing shipped`; the loop never EDITS that doc or a loops prompt, and a touch on either in a loop-authored diff is a defect.
- **Mechanics** adds `bootstrap.md: <yes|n/a>` (`yes` when the run seeded the loops folder).
- After a resume or a compaction, re-read the fix discipline first.
