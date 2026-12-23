# The architecture part

What differs from `SKILL.md` for this part, by its step. Every rule here is binding.

**Boundary.** Structural weaknesses are flagged for a user decision, never auto-applied, and a decision the run turns up is proposed, never written. Not for a code-quality polish or coverage weaknesses, which are the other two parts'. This part asks for no model switch: a skill-level pin lasts only for the turn it activates in, and Sonnet at xhigh matched Opus on a capture at the same cost.

## 1. ANALYZE

Two captures, in order, both Skill calls: `capture-awareness` with `architecture <DELEGATED|INLINE> [--project <absolute root>] <target>` for the map (its own UPDATE path is diff-scoped and cheap where the stamp already matches HEAD), then `capture-quality` with `architecture-quality <DELEGATED|INLINE> [<project>] <target>`. The project stands only in a run from a workspace root. The second one recomputes `<docs-path>/quality/ARCHITECTURE-ASSESSMENT.md` fresh: it has no zero-drift shortcut, so it always runs in full - one exception, the reuse ask.

**Reuse ask - round 1 over a current assessment.** Put before the findings capture or any of its references is read, only when the assessment's `As of:` sha is HEAD, the tree is clean and no decision record is newer than it. It stands in the opening call (`references/workspace-run.md`), which stores the answer on the unit. `answers reuse` on the unit's line makes the doc round 1's work list, as long as that line still says `current`; any other line runs the capture and asks nothing. The end-of-loop reconcile still runs in full:

```ask
ARCHITECTURE-ASSESSMENT.md is current at this HEAD, clean tree, no newer decision. Reuse it?
- 'Reuse it as the work list (Recommended)' - no findings capture this round
- 'Recompute it' - the findings capture runs in full
```

The work list is the assessment's Must-fix weaknesses, each with a remediation and a tier: small / substantial / structural.

**Lens sweep - when the work list is drained,** or a later round wants findings the last capture missed, in place of a new findings capture:

- Pick 3-5 distinct cross-cutting defect classes the codebase is actually exposed to - e.g. concurrency, money/precision handling, fail-open error paths, boot/config wiring, external-API trust.
- Sweep the code one lens at a time. DELEGATED: one architecture-analyzer seat per lens, each briefed with ONLY its lens plus the areas to read. INLINE: one lens per pass, yourself. A seat that gets two lenses dilutes both.
- For map orientation the brief pastes the RELEVANT sections of `<docs-path>/awareness/ARCHITECTURE-AWARENESS.md` (or names them for a ranged read), never a bare path to the whole doc - a path-only brief makes every seat whole-read the map.
- Findings triage into the same tiers and are worked the same way, but are never hand-added to `<docs-path>/quality/ARCHITECTURE-ASSESSMENT.md`: this loop does not write that file. Report each as Resolved off the sweep.

## 2. TRIAGE + FIX

- Take the open weaknesses in leverage order, the assessment's top few first. The rule id of a preference is `ARCHITECTURE-PREFERENCES.md#a<n>`.
- Hold every fix against the assessment's Strengths list: a remediation whose entry names a strength tension is applied the way the entry preserves the strength, and a fix that turns out mid-round to erode a listed strength stops. A genuine strength-vs-weakness tradeoff is a structural-tier user decision, never an auto-fix.
- INLINE: map and assess against the house architecture skills yourself.
- Architecture changes are expensive and consequential: do not loop on the last debatable weakness, and a rewrite that introduces new coupling makes the loop diverge.
- The designer's brief holds the weakness, its assessment entry (strength tensions included) and the remediation.

## 3. LOOP or STOP

- **A coverage limit.** Where the project's own config sets one (a threshold in the test runner's config, a gate in CI), the final test run of a unit that shipped a fix is the project's own command with coverage, once, as the final build + tests, before the sweep. A limit the unit broke is a red like any other: add the missing tests, never lower the limit. The project sets none: nothing to run, and nothing to say.
- Reconcile: `capture-awareness` with the same words as step 1 (its UPDATE path - the diff since the `Captured:` stamp) so the map picks up the shipped boundaries, then `capture-quality` so the assessment reflects the code. This run's declined set still applies. A 'targeted reconcile' and a hand edit are both substitutes: they go through the ask.
- **Docs** in the report: `ARCHITECTURE-AWARENESS.md: UPDATE`, `quality/ARCHITECTURE-ASSESSMENT.md: recomputed`, or `skipped - nothing shipped`. Neither doc is EDITED by this loop; a touch on either in a loop-authored diff is a defect. The docs hook asks no loop seat about the assessment, and the session's close skips an entry the stop's recompute already rewrote - only a change made after that recompute is asked.
- **Deferred** also names the accepted tradeoffs left alone.
- **Proposed decisions** take the shape of the assessment's own section, accepted-tradeoff-shaped calls included.
