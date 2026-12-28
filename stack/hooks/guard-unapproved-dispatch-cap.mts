// guard-unapproved-dispatch-cap.mts - the agent cap of the dispatch guard: how many of a session's agents run at once, and what a call past the cap is told.
// A part of guard-unapproved-dispatch-command.mts. The registry and its texts are agent-cap.mts's; a copy without that module judges nothing here.
import path from 'path';
import { createRequire } from 'node:module';
import { FETCH_SEAT } from './guard-unapproved-dispatch-constants.mts';
import type { AgentCap, CapCount, CapGate, CapHold, CapProbe, DispatchContext, Prelude, Refusal } from './guard-unapproved-dispatch-context.mts';
import { seatOf } from './guard-unapproved-dispatch-steps.mts';
const require = createRequire(import.meta.url);

const capProbe = (ctx: DispatchContext, g: CapGate): CapProbe => (ctx.agentCap ? ctx.agentCap.probeWriter(g.root, ctx.payload, path.basename(ctx.ENTRY_FILE)) : () => undefined);

const capUnjudged = (ctx: DispatchContext, g: CapGate): void => capProbe(ctx, g)('agent-cap-unjudged', 'probe: the agent cap could not take its lock or write its registry - the call passed unjudged');

// Whether the transcript holds the answer of a pending page fetch - the seat's own transcript where a seat asked for the page.
function fetchAnswered(cap: AgentCap, g: CapGate, id: string, parent: string): boolean {
  try {
    const file = parent ? cap.subagentTranscript(g.reg.transcript, g.reg.sid, parent) : g.reg.transcript;
    return Boolean(file) && (require('./hook-prelude.mts') as Prelude).toolResultOf(file, id).found;
  } catch { return false; }
}
// How many agents run now. At the cap, a page fetch that has its answer gives its slot back: no stop of it reaches this hook,
// and its pending file would refuse the next dispatch for the rest of its 60 s. Called under the registry's lock.
function countNow(ctx: DispatchContext, cap: AgentCap, g: CapGate): CapCount {
  const count = (): CapCount => cap.count(g.reg, { probe: capProbe(ctx, g) });
  const now = count();
  if (now.running < g.n) return now;
  const answered = now.live.filter((e) => e.kind === 'P' && e.body.type === FETCH_SEAT && fetchAnswered(cap, g, e.id, String(e.body.parent || '')));
  for (const e of answered) cap.dropPending(g.reg, e.id);
  return answered.length ? count() : now;
}

// --- ALFRED_CODE_MAXIMUM_RUN_AGENTS (the maximum-run-agents design of 2026-10-27) --------------------------------
// How many of a session's agents may run at once, counted in agent-cap.mts's per-session registry. The module is
// required inside a try, so a copy without it runs every other rule unchanged. A dispatch this call's cap block passed
// holds a pending file; a later exit 2 or deny drops it, and a later ask keeps it marked `asked` (CapHold.keep): the user may
// approve it, so a fan-out wider than the cap cannot run over it, and the count releases it when the transcript holds
// the call's result - a decline included (agent-cap.mts count). This wrapper sits after the telemetry one and leaves it as it is.
export function watchCapExit(hold: CapHold): void {
  const exit: typeof process.exit = process.exit;
  process.exit = (code?: string | number | null) => {
    const verdict = global.BLOCK_VERDICT;
    if ((code === 2 || verdict) && hold.release) {
      try { if (!(verdict && verdict.decision === 'ask' && hold.keep && hold.keep())) hold.release(); } catch { /* fail open */ }
    }
    // `.denied` tells the main session's Stop to send the dispatch again, so only a real denial writes it - never an ask,
    // which the user may approve (the seat ran) or decline.
    if ((code === 2 || (verdict && verdict.decision === 'deny')) && hold.markDenied) { try { hold.markDenied(); } catch { /* fail open */ } }
    exit(code);
  };
}

// One refusal, both routes: the block row's branch, the three lines, and `.denied` (written at the exit, on a deny only) for the main session's Stop.
function capRefusal(ctx: DispatchContext, cap: AgentCap, g: CapGate, c: CapCount, hold: CapHold): Refusal {
  if (!ctx.payload.agent_id) hold.markDenied = () => cap.markDenied(g.reg, c, g.n);
  return {
    detail: { branch: 'agent-cap', running: c.running, cap: g.n, ...(c.byName ? { byName: true } : {}) },
    text: cap.denialText(c, g.n, { seat: Boolean(ctx.payload.agent_id), byName: !!c.byName }),
    route: 'wait for a running agent to end, then dispatch this one again',
  };
}

// The start and the stop of an agent, noted in the registry whether or not a later call is judged.
export function noteAgentEvent(ctx: DispatchContext): void {
  const cap = ctx.agentCap;
  const g = cap && cap.capGates(ctx.payload, process.env);
  if (cap && g) {
    const tp = typeof ctx.payload.transcript_path === 'string' ? ctx.payload.transcript_path : '';
    const done = cap.withLock(g.reg, () => (ctx.payload.hook_event_name === 'SubagentStart'
      ? cap.startAgent(g.reg, { agentId: ctx.payload.agent_id, type: ctx.payload.agent_type, transcript: cap.subagentTranscript(tp, ctx.payload.session_id, ctx.payload.agent_id) })
      : cap.stopAgent(g.reg, { agentId: ctx.payload.agent_id, transcriptPath: ctx.payload.agent_transcript_path, sessionDir: tp ? path.dirname(tp) : '' })));
    if (!done.ok) capUnjudged(ctx, g);
  }
  // A seat reads its number here, as the session reads it from its prompt context - nothing at the default 5.
  const line = cap && ctx.payload.hook_event_name === 'SubagentStart' && !ctx.unsetRepo ? cap.startLine(process.env) : '';
  if (line) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: line } }));
}

// A message that would resume a stopped seat past the cap.
export function messageRefusal(ctx: DispatchContext, hold: CapHold): Refusal | null {
  const cap = ctx.agentCap;
  const g = cap && cap.capGates(ctx.payload, process.env);
  const to = cap ? cap.cleanId((ctx.payload.tool_input || {}).to, { agent: true }) : '';
  if (cap && g && to) {
    // A message to a STOPPED seat resumes it, so it is judged like a dispatch - one its registry file names, or any agent id
    // once that file is gone (kept 2 minutes, or dropped by a Stop reconcile); a running agent passes. A NAME (a teammate,
    // a seat's name) cannot be told from a resume, so at the cap it is refused and under it passes untouched (R087).
    const judged = cap.withLock(g.reg, () => {
      const target = cap.readEntry(cap.fileOf(g.reg, 'R', to));
      if (!target && !cap.AGENT_ID.test(to)) {
        const c = countNow(ctx, cap, g);
        return c.running >= g.n ? { ...c, byName: true } : null;
      }
      const c = countNow(ctx, cap, g);
      if (c.counted.has(`R-${to}`)) return null;
      if (c.running >= g.n) return c;
      cap.addPending(g.reg, ctx.payload.tool_use_id, { type: (target && target.type) || 'agent', parent: ctx.payload.agent_id || '' });
      if (!ctx.payload.agent_id) cap.clearDenied(g.reg);
      return null;
    });
    if (!judged.ok) capUnjudged(ctx, g);
    else if (judged.value) return capRefusal(ctx, cap, g, judged.value, hold);
  }
  return null;
}

// A dispatch past the cap; one under it takes a pending file, which a later refusal of the same call gives back.
export function dispatchRefusal(ctx: DispatchContext, hold: CapHold): Refusal | null {
  const cap = ctx.agentCap;
  const g = cap && cap.capGates(ctx.payload, process.env);
  if (cap && g) {
    const seatType = seatOf(ctx.payload.tool_input);
    const judged = cap.withLock(g.reg, () => {
      const c = countNow(ctx, cap, g);
      if (c.running >= g.n) return c;
      const id = cap.addPending(g.reg, ctx.payload.tool_use_id, { type: seatType, parent: ctx.payload.agent_id || '' });
      if (id) {
        hold.release = () => cap.dropPending(g.reg, id);
        hold.keep = () => Boolean(ctx.payload.tool_use_id) && cap.withLock(g.reg, () => cap.markAsked(g.reg, id, ctx.payload.tool_use_id)).value === true;
      }
      if (!ctx.payload.agent_id) cap.clearDenied(g.reg);
      return null;
    });
    if (!judged.ok) capUnjudged(ctx, g);
    else if (judged.value) return capRefusal(ctx, cap, g, judged.value, hold);
  }
  return null;
}
