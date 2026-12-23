# Loop mechanics

The seat briefs (step 2) and the report's field rules (step 3).

## Seat briefs

- **small-tier implementer brief** - the file/symbol, the smallest correct change, the check that proves it, the line `plan: <plan id>` (the small-tier stamp's own id), and `note: none`: a scoped fix has no note hand-off. A brief that does hand a note names it literally, read side included (handoff hygiene: `references/domain-trio-protocol.md`) - an un-briefed seat writes unrequested notes.
- **substantial-tier designer brief** - the finding and its doc entry as the requirement, with what the part file adds; the designer returns the decomposition.

## The report

One line per field, a table where a field lists several items - the close is an answer like any other and the answer budget caps prose.

- `**Outcome**: <architecture | code | tests> <SATISFIED | PLATEAU | CAPPED | BLOCKED> on round <n>` - first; the commit gate takes that type as run. A session that ends on the fresh-session option with fixable findings left is a LOOP handoff, not CAPPED.
- **Resolved** - each finding, its tier, and the change that closed it.
- **Deferred** - structural items the user declined or has not decided this run - never silently dropped.
- **Proposed decisions** - each declined-but-recurring finding: the claim, the reason, what it costs. This loop never writes the decision log - a person accepts one by writing it.
- **Docs** - the captures that ran at stop, or `skipped - nothing shipped`.
- **Baseline** - build + tests at stop (or the red that blocked it), plus the push state when commits exist.
- **Anti-gaming** - the sweep's result, or `not run - nothing shipped`.
- **Notes** - `notes purged: <names|none>`, fold-first per `references/domain-trio-protocol.md`.
- **Next actions** - when Deferred items wait on the operator, a ranked what-to-do list ships IN this report.
- **Mechanics** - `loop-mechanics.md: read` - the receipt that this file was read this step.

## The RESUME BLOCK

First `set <run id> <n> --note '<the open sweep findings and deferred items, each file:line>'` on the open unit: the final report names them. Then run `release <run id>` and close with the command it prints, alone in its fence - the Stop hook holds any other shape:

In <the folder this session started in>, type `/clear`, then send:

```text
<the printed command>
```

The declined set does NOT carry across a resume: it lives in context only, so an item may surface again.
