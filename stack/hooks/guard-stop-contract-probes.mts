// guard-stop-contract-probes.mts - the log-only rows of a Stop: what a close or a turn did against a rule, counted and never held.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import path from 'node:path';
import { rationalization } from './guard-stop-contract-closes.mts';
import { flowStateFile } from './guard-stop-contract-solve-run.mts';
import { noTestRule, testsDeclared } from './guard-stop-contract-io.mts';
import { strategySkippedOverFiles } from './guard-stop-contract-flow.mts';
import { doneClaim } from './guard-stop-contract-pending.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { firstTime, onceFile, projectRoot } from './guard-stop-contract-state.mts';
import { ledgerRow } from './guard-stop-contract-ledger.mts';
import { flowState } from './guard-stop-contract-steps-6.mts';
import { EXECUTION_LINE_RE } from './guard-stop-contract-turn-constants.mts';
import { execLineMissed, turnWork } from './guard-stop-contract-turn-work.mts';

// The done-gate PROBE, log-only since 2026-09-25 (the user's ruling: rely on the skill's description
// and the flows that load it, and count the misses). A claim over a turn with a source edit writes
// one row per turn - `unrun` when the last edit came after the last run (or none ran), `ran` when a
// run followed it - and never holds the close. It runs BEFORE every branch that can hold: a held
// close's continuation arrives with stop_hook_active, so a probe placed after one never ran.
// Everything it reads sits inside one try, so nothing it does can skip the branches below.
export function probeDoneClaim(ctx: StopContractContext): void {
  try {
    const claim = !ctx.continuation && !ctx.partOff('guard-stop-contract', 'done') ? doneClaim(ctx.prose) : null;
    const work = claim ? turnWork(ctx) : null;
    const outcome = !work ? null : work.lastEdit ? 'unrun' : work.lastKept && work.lastRun ? 'ran' : null;
    if (outcome && work && firstTime(onceFile(ctx, 'donegate', work.turnKey))) {
      const root = path.resolve(projectRoot(ctx));
      ledgerRow(ctx, {
        tool: '', mode: 'probe', kind: 'done-gate', reason: `probe: a done claim, ${outcome} - logged, not held`,
        detail: { claim, file: (work.lastEdit || work.lastKept)?.rel, outcome, run: work.lastRun ? work.lastRun.kind : null,
          skill: work.skill, tests: testsDeclared(root), rule: noTestRule(root) },
      });
    }
  } catch { /* an unreadable turn is no proof of an edit - no row, and the branches below still run */ }
}

// The RATIONALIZATION probe, log-only (the user's 'count first' ruling): a close dismissing a
// failure ('unrelated to my change', 'pre-existing', 'flaky', 'skipping the tests for now') in a
// turn that had a red build or test run, a run reporting a skipped test, or an edit adding a skip
// marker writes one row per turn. The phrase is read first, so a close without one reads no
// transcript. It sits before every holding branch for the done gate's reason.
export function probeDismissal(ctx: StopContractContext): void {
  try {
    const phrase = ctx.continuation ? null : rationalization(ctx.prose);
    const work = phrase ? turnWork(ctx) : null;
    const evidence = !work ? null : work.red.length ? 'red' : work.skipped.length ? 'skipped' : work.skipEdit ? 'skip-edit' : null;
    if (evidence && work && firstTime(onceFile(ctx, 'rationalization', work.turnKey))) {
      ledgerRow(ctx, {
        tool: '', mode: 'probe', kind: 'rationalization', reason: `probe: a dismissal after ${evidence === 'red' ? 'a red run' : 'a skipped test'} - logged, not held`,
        detail: { phrase, evidence, red: work.red, skipped: work.skipped, skipEdit: work.skipEdit },
      });
    }
  } catch { /* an unreadable turn logs nothing, and the branches below still run */ }
}

// Two FLOW probes, log-only (audit 2026-10-10, T4 cross-track - the rate is read before anything holds): a turn that
// loaded habits-execution-strategy and wrote no `Execution:` line after it (5e550006), and a source edit after a
// typed prompt that followed the plan's `Completed:` stamp, with no new plan file (5e550040) - one row per turn and
// one per stamp. Main session only: a seat's transcript is not the cycle's.
export function probeFlow(ctx: StopContractContext): void {
  if (!ctx.continuation && ctx.payload.hook_event_name === 'Stop') {
    try {
      const ex = execLineMissed(ctx);
      if (ex && ex.missed && !EXECUTION_LINE_RE.test(ctx.prose) && firstTime(onceFile(ctx, 'execline', ex.turnKey))) {
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'execution-line', reason: 'probe: habits-execution-strategy loaded and no `Execution:` line after it - logged, not held' });
      }
    } catch { /* an unreadable turn logs nothing */ }
    // A third, once per session: a session whose edits spanned 2+ files with no habits-execution-strategy load before its
    // first edit (5e550015). The flag rides the flow state, so the row is written once.
    try {
      const f = flowState(ctx);
      const skip = strategySkippedOverFiles(f);
      if (skip) {
        try { fs.writeFileSync(flowStateFile(ctx), JSON.stringify({ ...f, noStrategyLogged: true })); } catch { /* logs once more at most */ }
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'no-execution-strategy',
          reason: 'probe: edits across 2+ files with no habits-execution-strategy load before the first - logged, not held', detail: skip });
      }
    } catch { /* an unreadable transcript logs nothing */ }
    try {
      const f = flowState(ctx);
      if (f.flow && f.completed !== null && f.editAfterAt > f.completed && !f.planAfter && f.postCloseLogged !== f.completed) {
        try { fs.writeFileSync(flowStateFile(ctx), JSON.stringify({ ...f, postCloseLogged: f.completed })); } catch { /* logs once more at most */ }
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'post-close-edit',
          reason: 'probe: a source edit after the plan\'s Completed stamp, with no new plan file - logged, not held',
          detail: { file: f.editAfterFile, ungated: /(?:^|\n)[^\S\n]*(?:[-*+]\s*)?\**ungated\**\s*:/i.test(ctx.prose) } });
      }
    } catch { /* no flow state - no row */ }
  }
}
