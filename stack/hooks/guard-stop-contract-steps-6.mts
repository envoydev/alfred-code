// guard-stop-contract-steps-6.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import fs from 'node:fs';
import type { AskQ, FlowFacts } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { SHELL_TOOL_RE } from './guard-stop-contract-runs.mts';
import { REMOTE_READ_RE, fieldsStamped, flowReceiptsOwed, isTypedTurn, reproOwed } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { cycleMarkerFile, readCycleMarker } from './guard-stop-contract-steps-4.mts';
import { flowStateFile, flowLine } from './guard-stop-contract-steps-5.mts';
import { forgeRead } from './guard-stop-contract-steps-1.mts';
import { typedMessage } from './guard-stop-contract-steps-2.mts';

// The post-cycle re-offer's facts (usage audit 2026-11-03 U13): a plan's `Completed:` stamp with a typed turn after it
// (flowState), no re-offer made for that stamp yet (the `.cycle` marker beside the block record holds the stamp's byte
// offset), and no fresh-session choice answered after that typed turn - one made since stands. Returns the stamp's offset
// as a string, or null.
export function postCycleReoffer(ctx: StopContractContext) {
  try {
    const f = flowState(ctx);
    if (f.completed === null || !f.typedAfter) return null;
    if (readCycleMarker(ctx) === String(f.completed)) return null;
    const ask = typeof ctx.fresh.freshAskAnswered === 'function' ? ctx.fresh.freshAskAnswered() : { at: -1 };
    if (ask.at > f.typedAfterAt) return null;
    return String(f.completed);
  } catch { return null; }
}

export function markCycleOffered(ctx: StopContractContext) {
  try {
    const f = flowState(ctx);
    if (f.completed !== null && f.typedAfter) fs.writeFileSync(cycleMarkerFile(ctx), String(f.completed));
  } catch { /* never let state break the gate */ }
}

// FLOW STOP FIELDS, the ask branch's check 6: a solve-task stop names three fields before its ask. Bold counts - it is
// what the sessions that did comply actually wrote - and so does a field opening a sentence inside a one-line question
// (audit 2026-10-10, session 5e550063: 5 of 5 compliant asks wrote 'Result: ... Progress: ...' inline). An ask auto-mode
// answers gets the same notes beside its answer: it returned before this check, so 0 of 4 waived stops in 5e550086,
// 5e550096, 5e550012 and 5e550097 carried the fields or `mechanics: read` (audit 2026-10-20 C04).
export function flowFieldNotes(ctx: StopContractContext, questions: Array<AskQ | null> | null | undefined, askText: string, turnText: string): string[] {
  const notes: string[] = [];
  const flow = flowState(ctx);
  if (!flow.flow) return notes;
  // Past the cycle: the plan is stamped `Completed:` and the user typed since, so an ask now is no stop of the flow until a
  // new cycle's marker - a typed /task-solve or the flow's Skill call - or a flow step's Skill call after that typed turn
  // (new scope re-enters at task-design) re-arms the notes (usage audit 2026-11-03 U08: 6 of 6 post-cycle asks in one
  // session carried the three-field note; the review of 2026-11-03: a step call is the new cycle too).
  if (flow.completed !== null && flow.typedAfter && !(flow.flowAt > flow.completed) && !(flow.stepAt > flow.typedAfterAt)) return notes;
  // No step since the last answer or rejection (2026-11-10, the user's report on 2.9.0: a rejected stop, a typed question,
  // and the same ask back with the three-field and Repro notes): an ask on a turn where the flow did not move - no step
  // Skill call, no new marker, no source edit, no plan written or stamped, no seat dispatched (the cross flow's work) - is
  // the same stop re-put or a side question, never a new stop. `askAt` keeps its meaning for the receipts.
  // `guard-stop-contract:question` restores the old reading.
  const lastSettled = Math.max(flow.askAt, flow.rejectAt);
  const moved = Math.max(flow.stepAt, flow.flowAt, flow.editAt, flow.planWriteAt, flow.agentAt, flow.completed === null ? -1 : flow.completed);
  if (lastSettled >= 0 && !(moved > lastSettled) && !ctx.partOff('guard-stop-contract', 'question')) return notes;
  if (!fieldsStamped(turnText) && !fieldsStamped(askText)) {
    notes.push('The ask just answered was a stop in a solve-task cycle, and it went out without its THREE '
      + 'named fields - `Result:` (one line plus the artifact path), `Progress:` (<N> of <M> steps), '
      + '`Leftovers:` (what this run started and did not finish, or `none`). State them in your next '
      + 'message, and before every later stop\'s ask. Markdown-bold spelling counts. Measured: 13 sessions '
      + 'loaded this contract and 5 used the fields at all, across 109 asks - the named form is what '
      + 'survives a compaction that eats the prose.');
  }
  const owed = flowReceiptsOwed(flow, `${turnText}\n${askText}`, questions);
  if (owed.length) {
    notes.push(`The ask just answered was the solve-task stop that owes ${owed.length === 1 ? 'a receipt' : 'receipts'} in its \`Result:\` line, `
      + `and it went out without ${owed.length === 1 ? 'it' : 'them'}: ${owed.join('; ')}. State ${owed.length === 1 ? 'it' : 'them'} in your next message `
      + '- a receipt is the proof the step\'s read or purge ran, and a stop without it reads as skipped.');
  }
  // A bug cycle's stop past design names whether the reported error was reproduced (reproOwed, guard-stop-contract-patterns.mts).
  const repro = reproOwed(flow, `${turnText}\n${askText}`, questions);
  if (repro) {
    notes.push(`The ask just answered was a stop in a bug cycle (${repro}), and it went out with no \`Repro:\` line. State it in `
      + 'your next message and in every later stop\'s `Result:` - `Repro: <the reported error matched | differs: <what it '
      + 'showed> | not reproduced>` (task-solve references/full-spec.md). Without it the user has to ask whether the bug '
      + 'was reproduced - four times in one audited run.');
  }
  return notes;
}

export function flowState(ctx: StopContractContext): FlowFacts {
  const none: FlowFacts = { flow: false, completed: null, typedAfter: false, typedAfterAt: -1, typedAt: -1, flowAt: -1, cross: false, askAt: -1,
    completedPlan: null, planAfter: false, editAfterAt: -1, editAfterFile: null, postCloseLogged: null,
    firstEditAt: -1, editFiles: [], strategyAt: -1, noStrategyLogged: false, approvedReadAt: -1, verifyPlanAt: -1,
    sizeSaid: null, sizeFloor: null, sizeRaisedAt: -1, bugSaid: null, reproPlanAt: -1, standardAt: -1, planAt: -1, editAt: -1,
    autoCmd: false, stepAt: -1, rejectAt: -1, lastAskId: '', planWriteAt: -1, agentAt: -1,
    completeCall: '', closedPlans: [], planTouched: '', endTrack: {}, flowEndedAt: -1, flowEndPrev: -1 };
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return none;
    const size = fs.statSync(p).size;
    let state: FlowFacts & { v: number, upTo: number } = { v: 13, upTo: 0, ...none, editFiles: [], closedPlans: [], endTrack: {} };
    try {
      const kept = JSON.parse(fs.readFileSync(flowStateFile(ctx), 'utf8'));
      // a shorter file is another transcript under the same name - read it whole; v4 added the no-strategy facts, v5 counts
      // only source edits and the approved plan read (audit 2026-10-20 C08), v6 the cycle's size and bug facts (C37), v7
      // the /mode-auto-run read mark, v8 that mark armed only by a request and disarmed by the next typed prompt (M1), v9
      // where a flow step's Skill call sits (the review of 2026-11-03), v10 the newest rejected ask and a closed plan's Repro,
      // v11 the script's close, the closed plans and the plan last touched (PF1), v12 the one flow-end rule's track (card item 7), v13 where the newest typed prompt sits (W2.2)
      if (kept && kept.v === 13 && kept.upTo > 0 && kept.upTo <= size) state = kept;
    } catch { /* no state yet, or the old one-word format - read it all */ }
    const fd = fs.openSync(p, 'r');
    try {
      const CHUNK = 4 * 1024 * 1024;
      let at = state.upTo;
      let carry = Buffer.alloc(0);
      while (at < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - at));
        fs.readSync(fd, buf, 0, buf.length, at);
        const whole = Buffer.concat([carry, buf]);
        const start = at - carry.length;
        let from = 0;
        for (let nl = whole.indexOf(10); nl >= 0; nl = whole.indexOf(10, from)) {
          flowLine(ctx, whole.toString('utf8', from, nl), start + from, state);
          from = nl + 1;
        }
        carry = whole.subarray(from);   // a row cut by the chunk is read whole with the next one
        at += buf.length;
        state.upTo = at - carry.length;
      }
    } finally { fs.closeSync(fd); }
    try { fs.writeFileSync(flowStateFile(ctx), JSON.stringify(state)); } catch { /* the next ask reads it all again */ }
    return state;
  } catch {
    return none;
  }
}

// Past the cycle - its plan stamped `Completed:` and the user typed since, with no new marker or step call after that turn -
// no solve-task close is owed: the same test flowFieldNotes reads (U08). The auto-fields hold kept firing on later closes
// without it (usage audit 2026-11-19, 5e550001: three holds after the run's close).
export function solveTaskCycle(ctx: StopContractContext) {
  const flow = flowState(ctx);
  if (flow.flow && flow.flowEndedAt > flow.flowAt) return false;   // the one flow-end rule (card item 7)
  return flow.flow && !(flow.completed !== null && flow.typedAfter && !(flow.flowAt > flow.completed) && !(flow.stepAt > flow.typedAfterAt));
}

// A solve-task step - a flow Skill call, a plan write, a seat dispatch or a source edit of the cycle - ran since the newest prompt the user typed. The
// auto-fields hold reads it: a typed prompt answered by reads alone leaves no fields owed (W2.2). typedAt is -1 (or
// missing from an old cache) where the run's own start prompt is the newest typed one (flowLine resets it on the flow mark) or none shows:
// today's verdict, held. The hold's caller also keeps it for any turn that did work (readOnlyTurn): a prose edit or a shell write is no step here.
export function solveStepSinceTyped(flow: FlowFacts) {
  return !(flow.typedAt >= 0) || Math.max(flow.stepAt, flow.planWriteAt, flow.agentAt, flow.editAt) > flow.typedAt;
}

// Did a repository/remote state read run since the last typed user turn? The ask's scope has to be
// derived at ask time, and the cheap proof of that is a state-reading call in the same turn.
// Git's own options before the subcommand (`git -C <dir> status`, `git --no-pager log`), dropped before a command is read.
const GIT_OWN_OPTIONS_RE = /\bgit(?:\s+(?:(?:-C|-c|--git-dir|--work-tree)\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s"';|&-][^\s"';|&]*)|--?[a-zA-Z][\w-]*(?:=[^\s;|&]*)?))+(?=\s)/g;
export function freshStateReadThisTurn(ctx: StopContractContext, remote: boolean) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return false;
    const lines = readTail(p, 256 * 1024).text.split('\n');
    // walk BACKWARDS to the turn boundary - the last typed (non-tool_result) user row
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i] ?? '';
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.message) continue;
      if (o.type === 'user' && isTypedTurn(o)) return false;
      if (o.type === 'assistant' && Array.isArray(o.message.content)) {
        for (const b of o.message.content) {
          if (!b || b.type !== 'tool_use') continue;
          if (forgeRead(ctx, b)) return true;
          if (!SHELL_TOOL_RE.test(String(b.name))) continue;
          const cmd = String((b.input && b.input.command) || '').replace(GIT_OWN_OPTIONS_RE, 'git');
          if ((remote ? REMOTE_READ_RE : /\bgit\s+(status|diff|log|show|rev-parse|rev-list|ls-files|fetch)\b/).test(cmd)) return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

// How many typed messages the user sent before the reply now in progress. Two or more is the shape
// that produced the contradicted-recommendation failure.
export function typedTurnsBeforeThisReply(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return 0;
    const text = readTail(p, 256 * 1024).text;
    let run = 0;
    let last = 0;
    const rows = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o && typeof o === 'object') rows.push(o);
    }
    // Only the LIVE branch counts (audit 2026-10-10 C15, 5e550067): the client double-submitted a slash command as two
    // siblings of one parent, the abandoned one was counted as a second typed turn, and the note fired twice on one
    // message. Walk parentUuid back from the newest row (attachments and system rows are links too); rows with no uuid
    // (an older transcript) are read in order.
    const byId = new Map(rows.filter((o) => o.uuid).map((o) => [o.uuid, o]));
    let chain = rows;
    const newest = rows.length ? rows[rows.length - 1] : null;
    if (newest && newest.uuid) {
      chain = [];
      const seen = new Set();
      for (let o = newest; o && !seen.has(o.uuid); o = o.parentUuid ? byId.get(o.parentUuid) : null) { seen.add(o.uuid); chain.push(o); }
      chain.reverse();
    }
    chain.forEach((o, i) => {
      if (!o.message) return;
      if (o.type === 'user' && typedMessage(ctx, o, chain[i + 1])) run += 1;
      else if (o.type === 'assistant' && run > 0) { last = run; run = 0; }
    });
    return run > 0 ? run : last;
  } catch {
    return 0;
  }
}
