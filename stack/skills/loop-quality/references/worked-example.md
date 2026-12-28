# Worked example and the convergence note

Optional reading for the staged run - a DELEGATED inner loop over one stage file, and why the stages are
numbered the way they are. Nothing here is a rule `staged-mode.md` does not already state.

## Example - one file's inner loop

DELEGATED, `3.naming.md` over src/Orders/:

```
3.naming.md | Pass 1 - BLOCKER: 0, MAJOR: 1, MINOR: 2, DECIDED: 0
open: [(MAJOR, OrderSvc.cs:14, abbreviation in public type), (MINOR, OrderQueries.cs:22, vague 'data' param), (MINOR, OrderQueries.cs:41, vague 'tmp' local)]
```

- RUN dispatched the stack's verifier seat (here the .NET web one) as a read-only auditor; the open set above is its result.
- FIX: OrderSvc -> OrderService (clear); the two vague names renamed to follow the OrderQueries naming
  precedent, logged to DECISIONS. Dispatch the same stack's implementer seat with that findings-plan.
- Pass 2 re-runs the auditor -> `open: []` -> **SATISFIED**; advance to the next file.

## Note on convergence

The pipeline is a single forward pass through the files. A later file's edits are not re-checked
against earlier files. If you want a full fixpoint, run the whole pipeline again - a clean second run
(every file SATISFIED, or a stable PLATEAU) means it has converged. Order the files by blast radius so
later stages do not invalidate earlier ones: structure (widest - a move changes a symbol's public path,
so every later finding would have to be re-keyed), then code-quality (it carries
architecture-conformance), then naming, then logging (its messages are written against the settled
names, and its edits - a log line added, a duplicate removed - move nothing a later stage keys on),
then comments. DISCOVERY step 2 checks the numeric order against exactly this list.

## One run per part

### Architecture

DELEGATED, one run over the Orders module:

1. **ANALYZE + ASSESS** - the map, then the findings: a **small** con (a repository leaks an EF type across the boundary), a **substantial** one (queries and handlers share one namespace).
2. **FIX by tier** - baselines recorded. Small: aspnet-implementer, scoped brief. Substantial: designer, plan gated and approved, implementers, verifier. A **structural** con (invert the persistence dependency) is declined into the declined set.
3. **LOOP or STOP** - only the declined item and accepted tradeoffs remain -> **SATISFIED**; the sweep is clean, both captures reconcile, then the report.

### Code

DELEGATED, one run over `src/Orders/`, with the starter prompts in `loops/`:

1. **ANALYZE** - green baseline; the capture fans code-quality-analyzer out per module and writes three Must-fix findings: a **small** BLOCKER (a swallowed refund exception, `loops/2.code-quality.md`), a **small** MINOR (a vague `data` parameter, `loops/3.naming.md`), a **substantial** MAJOR (one handler class carrying three unrelated jobs).
2. **FIX by tier** - the two small findings go to the aspnet-implementer in one brief; the substantial one through the aspnet-solution-designer, the plan gate and the user's approval, then the implementers and the aspnet-verifier.
3. **LOOP or STOP** - the round-2 capture returns no fixable finding -> **SATISFIED**; the sweep is clean, the capture reconciles the doc, then the report.

### Tests

INLINE, one round over a two-surface workspace:

1. **ANALYZE** - the capture writes COVERAGE-QUALITY.md: the .NET API at 84% vs 90% (two small weak points - uncovered error branches in `InvoiceService` - and one substantial: `PaymentGateway` news up its `HttpClient`, untestable), the Angular app at 91% - meets.
2. **TRIAGE + FIX** - green baseline confirmed. Small: write the four branch tests, suite green. Substantial: plan the seam (inject the handler), get approval, apply + test.
3. **UPDATE DOCS** - re-run the capture: the .NET surface reads 92%, the closed weak points drop off.
4. **LOOP or STOP** - every surface meets the requirement -> **SATISFIED**; report.
