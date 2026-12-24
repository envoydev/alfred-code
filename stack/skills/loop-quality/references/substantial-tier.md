# Substantial and structural findings

Read before the first one of a run. `<plan id>` is the unit's own, the `id` on its line; the stamp path is under the session's root, also for a project below it.

- **substantial** (a designer-led multi-task change) - five steps in order, none of them optional:
  1. **Decompose** - dispatch the domain solution-designer to turn the remediation into a decomposition.
  2. **Gate the plan** - `task-verify-plan`, an actual Skill invocation, recording its `Passes:` line.
  3. **Get the user's approval on that plan before building** - never fan out against an unapproved plan. Before the ask, run `node .claude/hooks/plan-status.js page --plan <the plan>`. On `due`, load `habits-explain-topic` and write the page by its plan track. On `current` or `off`, write nothing. On any other exit, say `Plan page: not written - <its line>` and go on. Name the page path in the question when a page exists. Present the plan, then:

     ```ask
     <plan id>, <N> tasks. Build it?
     - 'Approve and build (Recommended)' - stamp, then fan out
     - 'Changes needed' - I ask what to change next, in plain text
     ```
  4. **Stamp the approval**, in four parts:
     - *Shape* - write `<data root>/state/approvals/<plan id>/APPROVAL` (`<plan id>` is the unit's own, the `id` on its line), first line `APPROVED <plan id> - "<the user's words, verbatim>"` (under auto-run the hook's `AUTO` stamp already stands - leave it); the selected answer IS those words. The dispatch hook blocks an unstamped implementer; delete the file when the run completes. A question the idle timeout closed is no answer: its result opens 'No response after' and says the user may be away from keyboard, even when it carries an option already selected - write no APPROVED or AUTO line from it; re-ask, or stop and say what waits.
     - *Path* - Write the stamp at the ABSOLUTE path `<project root>/<data root>/state/approvals/<plan id>/APPROVAL` with the Write tool, and give every implementer brief the line `plan: <plan id>` - the dispatch hook passes a brief only on its own plan's stamp. A relative write follows whatever cwd the shell drifted to, and the dispatch then bounces.
     - *Ownership* - the stamp belongs to the session that dispatches, written when its own decision lands and deleted at its own close; an earlier session's leftover stamp is not consent.
     - *Refused* - if BOTH the Write tool and an absolute-path Bash write are refused by the harness's classifier, stop and ask rather than retrying blind or dispatching around the gate:

       ```ask
       Both write routes refused the approval stamp: <the refusal>.
       - 'Retry the stamp (Recommended)' - allow the write at the prompt
       - 'Run this fix inline' - no dispatch, no stamp
       ```
  5. **Build and verify** - fan the tasks out to the domain implementers, then gate the assembled result with the domain verifier, looping its punch-list back. This is the domain-trio vertical (this skill's own `references/domain-trio-protocol.md`), dispatched directly.

  Re-tier only through the ask: when the designer's findings SHRINK the item ('this is actually small'), the re-tier still routes through this ask before any implementer dispatch - a self-declared downgrade that proceeds on the old small-tier stamp is the silent downgrade this tiering forbids:

  ```ask
  The designer reads <finding> as small: <why>.
  - 'Keep it substantial (Recommended)' - the gated plan stands
  - 'Re-tier to small' - one implementer, scoped brief
  ```
- For the plan of a project below the session's root, hand `task-verify-plan` the plan's absolute path in that project's docs.
- **structural** (a risky, cross-cutting rework) - do NOT auto-apply. Present the finding, its reasoning and the remediation, then ask:

  ```ask
  <finding> is structural: <the remediation>.
  - 'Defer (Recommended)' - <why it can wait>
  - 'Apply - routes as substantial' - <what it touches>
  - 'Decline' - <the tradeoff kept>
  ```

  A structural rework the user has not approved is flagged in the final report, not attempted. **decline or defer adds the entry to this run's declined set**, as does any declined entry of another tier - an in-context list only, never written to a file: the same finding reappearing later this run (a sweep, the next round's fresh capture) is checked against it and skipped without a second ask. A fresh session starts clean and may ask again - an undecided finding stays undecided until someone writes it to the decision log.
