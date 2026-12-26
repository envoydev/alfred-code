// guard-unapproved-dispatch-approval.mts - which approval stands behind a dispatch: the root stamp with the session's run, the plan's own stamp, and the refusal
// of an implementer or a generic seat that no approval, or a running flow, lets through. A part of guard-unapproved-dispatch-command.mts.
import fs from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import { CONSENT, GENERIC_DISPATCH_SKILLS, MARKER_HEAD, QUOTE_CAP } from './guard-unapproved-dispatch-constants.mts';
import type { DispatchContext, Prelude, Refusal, RootApproval, SpentWaiver, Stamp } from './guard-unapproved-dispatch-context.mts';
import { autoSpentBy, readStamp, stampAfterTimeout, toPosixRel } from './guard-unapproved-dispatch-steps.mts';
const require = createRequire(import.meta.url);
const autoApproval = () => require('./auto-approval.mts') as typeof import('./auto-approval.mts');

// AUTO-RUN (stack-modes spec section 2, 2026-10-27): a session-named AUTO stamp is the session's MODE, and a run is
// active only while that session's run marker is open (<data root>/state/sessions/AUTO-RUN-<session>, written by each
// typed family command, deleted by the run's close or /alfred-code:mode:auto-run off). Between runs the mode answers asks but
// approves no seat: the stamp reads as absent here. A torn or garbage marker still counts as open; its `skill:` line is
// the run's skill. A hand-written AUTO (no `session:` line) and the plan stamps are read as before.
// D6 (the user's ruling of 2026-11-03): a hand-written AUTO waiver (no `session:` line) covers ONE run. A plan written
// after it that carries its `Completed:` line closes that run, and the waiver is spent: it passes no seat, implementer or
// generic. Bounded so a dispatch never walks a large tree (SPENT_SCAN_FILES and SPENT_SCAN_BYTES in
// guard-unapproved-dispatch-constants.mts); an unreadable folder or file is no evidence. Session-named AUTO (the run marker above),
// APPROVED and plan stamps are untouched.
export function readRootApproval(ctx: DispatchContext, gate: string): RootApproval {
  const rootStamp = readStamp(ctx, gate);
  const stampState = rootStamp.state;
  let runSkill: string | null = null;
  let noRunMarker = false;
  if (stampState && stampState.live && stampState.session && /^AUTO\b/.test(rootStamp.first)) {
    const marker = ctx.runMarkerFile ? ctx.runMarkerFile(ctx.root, ctx.payload.session_id) : null;
    if (!marker || !fs.existsSync(marker)) { rootStamp.first = ''; noRunMarker = true; }
    else {
      try { runSkill = (/^skill:[ \t]*(\S+)/m.exec(fs.readFileSync(marker, 'utf8').slice(0, MARKER_HEAD)) || [])[1] || ''; } catch { runSkill = ''; }
    }
  }
  let autoSpent: SpentWaiver | null = null;
  if (/^AUTO\b/.test(rootStamp.first) && ctx.layout && typeof ctx.layout.planDirs === 'function' && !(stampState && stampState.session)) {
    let dirs: string[] = [];
    try { dirs = ctx.layout.planDirs(ctx.root); } catch { dirs = []; }
    autoSpent = autoSpentBy(ctx, rootStamp.file, dirs, ctx.root);
    if (autoSpent) rootStamp.first = '';
  }
  return { stamp: rootStamp, runSkill, noRunMarker, autoSpent };
}

// PER-PLAN APPROVALS (2026-10-20, spec Part 4): two sessions on two plans shared one APPROVAL - the later approval
// overwrote the earlier and either session dispatched on it. A brief names its plan on a `plan: <id>` line, and only that
// plan's stamp passes it, or a live root AUTO (auto-run with its run marker open, or a solve flow's typed waiver). A brief
// with no line is a pre-2.8.0 skill copy's: the root stamp passes it, APPROVED or AUTO, for the 2.x line.
export function implementerRefusal(ctx: DispatchContext, seat: string, rootApproval: RootApproval, gateWrite: string): Refusal | null {
  const { stamp: rootStamp, noRunMarker, autoSpent } = rootApproval;
  const planId = ctx.layout && ctx.layout.planIdOf ? ctx.layout.planIdOf(ctx.input.prompt) : undefined; // an older layout.mts beside it: no plan lines
  const approvalsDir = ctx.layout ? ctx.layout.statePath(ctx.root, 'approvals', '') : path.dirname(gateWrite);
  const planWrite = ctx.layout ? path.join(approvalsDir, planId || '<plan id>', 'APPROVAL') : gateWrite;
  if (planId === null) {
    return {
      detail: { branch: 'implementer-bad-plan-id' },
      text:
        `Blocked: dispatch of ${seat} - the brief's plan: line names no plan id. A plan id is the plan file's name without\n` +
        `.md, or the run's own id: letters, digits, '.', '_' and '-', opening with a letter or digit, at most 128 characters.\n` +
        `Fix the line (plan: <plan id>) to name the plan whose stamp, ${path.join(approvalsDir, '<plan id>', 'APPROVAL')}, records the\n` +
        `user's approval, then retry the dispatch.`,
      route: 'fix the brief\'s line to plan: <plan id>, naming the plan whose approval stamp records the user\'s approval, then retry the dispatch',
    };
  }
  const planStamp = planId && ctx.layout ? readStamp(ctx, ctx.layout.approvalPath(ctx.root, planId), planId) : null;
  const approving = planStamp && CONSENT.test(planStamp.first) ? planStamp
    : /^AUTO\b/.test(rootStamp.first) || (!planId && CONSENT.test(rootStamp.first)) ? rootStamp : null;
  if (approving && stampAfterTimeout(ctx, approving.file)) {
    return {
      detail: { branch: 'implementer-ask-timed-out' },
      text:
        `Blocked: dispatch of ${seat} - the question timed out - re-ask. The approval stamp at ${approving.file} was written after\n` +
        `an AskUserQuestion that Claude Code closed on its idle timeout ('No response after ...'), so nobody approved\n` +
        `anything. Re-ask through ONE AskUserQuestion when the user is back and write the stamp from their answer.\n` +
        `Never delete or edit the stamp to get past this.`,
      route: 'put the question to the user again through ONE AskUserQuestion when they are back, and write the stamp from their answer',
    };
  }
  if (approving) return null;
  // Between runs, the plan auto-run approved still opens its own seats: the ask hook's record and the transcript's call
  // and hook-sourced answer agree (auto-approval.mts). A missing helper refuses.
  let approvedByRun = false;
  try { approvedByRun = noRunMarker && !!planId && autoApproval().autoApproved(ctx.root, ctx.payload, planId); } catch { approvedByRun = false; }
  if (approvedByRun) return null;
  // A message took back an approval auto-run had given: the refusal names it, and names no stamp to write (branch review G3).
  let takenBy = '';
  try {
    if (noRunMarker && planId) {
      const said = autoApproval().heldBy(ctx.root, ctx.payload, planId) || '';
      takenBy = said && (require('./hook-prelude.mts') as Prelude).redactShapes(said.replace(/\s+/g, ' ').trim()).slice(0, QUOTE_CAP);
    }
  } catch { takenBy = ''; }
  if (takenBy) {
    return {
      detail: { branch: 'implementer-taken-back' },
      text:
        `Blocked: dispatch of ${seat} - the user's message "${takenBy}" took back the approval of plan ${planId}, so its seats stay closed.\n` +
        `Ask again through ONE AskUserQuestion that names the plan, its Plan: line included: auto-run leaves that ask to the\n` +
        `user, and their own pick opens the seats. Write no approval stamp for it, and do not build the seat's work inline.`,
      route: 'put the plan to the user again through ONE AskUserQuestion - their own pick opens the seats',
    };
  }
  const needed = planStamp || rootStamp;
  return {
    detail: { branch: needed.stale ? 'implementer-stale-stamp' : autoSpent ? 'implementer-auto-spent' : 'implementer-unapproved' },
    text:
      (needed.stale
        ? `Blocked: dispatch of ${seat} - the approval stamp at ${needed.file} is stale: older than 8h, or written before this session began, so it records another run's decision rather than this one's (measured: a 2h52m-old stamp from a closed session authorized five implementer dispatches).\n`
        : autoSpent
          ? `Blocked: dispatch of ${seat} - the AUTO waiver at ${rootStamp.file} predates ${autoSpent.folder ? `${toPosixRel(ctx, autoSpent.file)}/ was completed (${autoSpent.completed.slice(0, QUOTE_CAP)})` : `${autoSpent.file}'s Completed: line (${autoSpent.completed.slice(0, QUOTE_CAP)})`} - the run it waived is closed; a new run is waived by a new AUTO line in the user's words or approved through one ask.\n`
        : planId && CONSENT.test(rootStamp.first)
          ? `Blocked: dispatch of ${seat} - its brief names plan ${planId}, and no stamp records the user's approval of THAT plan (${rootStamp.file} is another run's, or a pre-2.8.0 one).\n`
          : `Blocked: dispatch of ${seat} without an approval gate.\n`) +
        `Implementer fan-out runs only on the user's explicit approval, or a no-stops run - never on an\n` +
        `inferred or ambiguous go-ahead. A no-stops run is the user's '/alfred-code:mode:auto-run on' before the command (the hook\n` +
        `stamps it, and the command opens the run); a hand-written AUTO waiver exists only under task-solve and task-solve-cross, in the\n` +
        `user's typed words - anywhere else the user types /alfred-code:mode:auto-run on, then the command again.\n` +
        `If the user approved THIS plan in THIS conversation, write ${planWrite}\n` +
        `with one first line - APPROVED ${planId || '<plan id>'} - "<their words, verbatim>" - and give every implementer brief the line\n` +
        `plan: ${planId || '<plan id>'} (the plan file's name without .md), then retry the dispatch. Under those two solve flows only,\n` +
        `the no-stops waiver is AUTO - "<their words, verbatim>" in ${gateWrite}.\n` +
        `Never fabricate the quote. Otherwise: present the plan and ask the user through ONE\n` +
        `AskUserQuestion - that stop IS the recovery path. Do NOT route around this gate by doing the seat's\n` +
        `build work inline instead: a blocked dispatch means the flow is missing its\n` +
        `approval, not that the flow should be abandoned (measured: one session answered\n` +
        `this block by building inline and shipped the runtime defect the gated flow's\n` +
        `verify step exists to catch).\n` +
        `Clear the file when the run completes.`,
    route: 'get the user\'s approval of this plan through ONE AskUserQuestion, write the approval stamp from their answer, then retry the dispatch',
  };
}

// Generic seat: blocked only while a flow is actively stamped - the root stamp or any plan's.
export function genericRefusal(ctx: DispatchContext, seat: string, { stamp: rootStamp, runSkill }: RootApproval): Refusal | null {
  let liveStamp: Stamp | null = CONSENT.test(rootStamp.first) ? rootStamp : null;
  if (!liveStamp && ctx.layout && ctx.layout.approvalStamps) {
    const rootFile = ctx.layout.approvalPath(ctx.root, undefined);
    for (const file of ctx.layout.approvalStamps(ctx.root)) {
      if (file === rootFile) continue;
      const stamp = readStamp(ctx, file, path.basename(path.dirname(file)));
      if (CONSENT.test(stamp.first)) { liveStamp = stamp; break; }
    }
  }
  if (!liveStamp) return null;
  // ... unless the run open under the session's auto-run dispatches generic seats by design: the run marker's `skill:` names
  // it, and capture-usage-report's bundle authors are generic seats on a named model (audit 2026-10-20 H5: its authors were
  // denied under its own auto-mode stamp). Only THIS session's marker is read.
  if (runSkill && GENERIC_DISPATCH_SKILLS.has(runSkill.replace(/^alfred-code:/, ''))) return null;
  return {
    detail: { branch: 'generic-while-stamped' },
    text:
      `Blocked: dispatch of ${seat} while a flow is active (${liveStamp.file} is stamped).\n` +
        `A stamped run dispatches its NAMED domain seats - a generic seat carries none of the\n` +
        `seat's pins, preloads, or trap-lists, and silently bypasses the implementer gate.\n` +
        `Use the matching named seat (\`evidence-gatherer\`, where installed, to gather facts, or a read-only seat like Explore for pure research).\n` +
        `Never delete or edit the stamp to get past this - it is the user's consent to the run. If this\n` +
        `generic dispatch is deliberate work outside that run, ask the user through ONE AskUserQuestion\n` +
        `whether the run is over: 'Keep the run going (Recommended)' - use a named seat instead; 'End the run' -\n` +
        `the run's own close then deletes its run marker (auto-run itself ends only with the user's /alfred-code:mode:auto-run off),\n` +
        `and the dispatch goes after it.`,
    route: 'dispatch the matching named seat (evidence-gatherer, where installed, to gather facts) instead of the generic one',
  };
}
