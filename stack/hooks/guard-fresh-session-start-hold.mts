import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { sweepOffers } from './guard-fresh-session-start-banner.mts';
import { ledgerRow, blockCall } from './guard-fresh-session-start-block.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import { writesNothing, planStatusEngine, shortStepSince, typedAfterAnswer, paysAt } from './guard-fresh-session-start-ticks.mts';
import type { Usage, ToolInput, PlanEdit } from './guard-fresh-session-start-types.mts';
export const UNATTENDED_SKIP = 'skip: auto-run is on, or this is a print-mode run - no person is asked, logged, not offered';
export function compactHoldFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-compact-${key}.hold`);
}
const STATUS_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?([A-Za-z_]+)/im;
const HOLD_EXIT = `If the remaining work is a single short step, or fewer messages than the payback, say so in one line -\n`
  + `'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages' - and retry this call.`;
// The hold itself. Released - never denied again - once an ask was answered after the compaction, the turn wrote the
// single-short-step line, a fresh session would not pay back with the cache warm (the engine's verdict - audit
// 2026-10-10 C26, 5e550101: 120k carry over a 90k floor, the unconditional ask cost two turns), no person to ask
// (a live AUTO waiver included), or it has denied twice; a hold past 12h is stale. With no post-compaction reading yet
// (ctx 0) the call passes and the hold stays armed, no denial spent, for the first changing call that has one. A seat's call is the parent's work in
// flight, never held. One `compact-hold` row (`idle-hold` on the idle route, `tick-hold` on the tick route) records how it ended.
export function compactHold() {
  let hold;
  try { hold = JSON.parse(fs.readFileSync(compactHoldFile(), 'utf8')); } catch { return; }
  if (guardFreshSessionStartState.payload.agent_id || !hold || typeof hold !== 'object') return;
  const idle = hold.route === 'idle';
  const tick = hold.route === 'tick';
  // the tick route: the plan's own edits pass - its Resume line and Decisions ledger are written after the tick
  // PF1 flat plan - until 4.0.0
  if (tick && /^(?:Write|Edit|MultiEdit)$/.test(String(guardFreshSessionStartState.payload.tool_name || '')) && samePath((guardFreshSessionStartState.payload.tool_input || {}).file_path, hold.plan)) return;
  if (/^(?:Bash|PowerShell|Monitor)$/.test(String(guardFreshSessionStartState.payload.tool_name || '')) && writesNothing((guardFreshSessionStartState.payload.tool_input || {}).command)) return;
  const kind = idle ? 'idle-hold' : tick ? 'tick-hold' : 'compact-hold';
  const release = (outcome: string, detail?: Record<string, unknown>) => {
    try { fs.unlinkSync(compactHoldFile()); } catch { /* already gone */ }
    ledgerRow({ mode: 'probe', kind, reason: `probe: ${idle ? 'idle-gap' : tick ? 'plan-tick' : 'post-compaction'} hold released - ${outcome}`, detail: { outcome, ...(detail || {}) } });
  };
  // PF1 (R27): a folder plan's tick hold stands only once its done landed - the engine refused it (no result:, a lock
  // held), so the task is not done on disk at this changing call: dropped, and the call passes
  let folderStatus = null;
  if (tick && hold.dir) {
    const S = planStatusEngine();
    const read = S ? S.readStatus(String(hold.dir)) : null;
    if (read && read.ok) {
      folderStatus = read.status;
      const task = (read.status.tasks || []).find((t) => t.id === String(hold.taskId));
      if (!task || task.status !== 'done') return release('not-landed');
    }
  }
  const since = Number(hold.size) || 0;
  if (Date.now() - (Date.parse(hold.at) || 0) > 12 * 3600 * 1000) return release('stale');
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) return release('unattended');
  if (guardFreshSessionStartState.fresh.askAnsweredSince(since)) return release('asked');
  const stated = shortStepSince(since, Number(hold.payback) || 0);
  if (stated) return release(stated);
  if (hold.via === 'ask' && typedAfterAnswer(hold)) return release('typed-after-answer');
  // the Stop branch blocked at this carry or past it since the tick: the offer was made at the close
  if (tick && Number(hold.ctx) > 0 && typeof guardFreshSessionStartState.fresh.stopOfferCtx === 'function' && guardFreshSessionStartState.fresh.stopOfferCtx() >= Number(hold.ctx)) return release('offered-at-stop');
  const ctx = typeof guardFreshSessionStartState.fresh.contextNow === 'function' ? guardFreshSessionStartState.fresh.contextNow() : 0;
  const floor = guardFreshSessionStartState.fresh.coldFloor();
  if (!(ctx > 0)) return;
  if (!paysAt(kind, ctx)) return release('not-worth-resuming', { ctx, floor });
  if ((Number(hold.denied) || 0) >= 2) return release('denied-twice', { ctx, floor });
  const verdict = guardFreshSessionStartState.fresh.freshVerdict(ctx);   // its break-even is the payback the AC-6 exit's count is held under
  try { fs.writeFileSync(compactHoldFile(), JSON.stringify({ ...hold, denied: (Number(hold.denied) || 0) + 1, payback: verdict.breakEven })); } catch { /* the cap still ends it */ }
  global.BLOCK_DETAIL = { branch: kind, ctx, floor };
  guardFreshSessionStartState.askedOffer = () => release('offered-by-ask', { ctx, floor });
  const pay = guardFreshSessionStartState.fresh.payText(ctx, verdict);
  if (tick && hold.dir) {
    // PF1: the cursor as the status file holds it NOW - the build moves it after the tick through the script
    let resume = String(hold.resume || '');
    try { if (folderStatus) resume = planStatusEngine()?.resumeText(folderStatus) || resume; } catch { /* the text read at the tick */ }
    blockCall(guardFreshSessionStartState.payload, 'route',
      `Held once: plan task '${hold.task}' was just ticked DONE in ${hold.rel}, and the next task is a clean point\n`
      + `to resume from. ${pay}\n`
      + `The plan's Resume line is the cursor a fresh session picks up from${resume ? ` (now: '${resume}')` : ''} - keep it naming\n`
      + `the next task; a plan-status.js cursor call passes. Before the next task's first change, put the choice to the user as ONE\n`
      + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready\n`
      + `resume block naming the plan), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  if (tick) {
    // PF1 flat plan - until 4.0.0: the Resume line as the plan holds it NOW - the build rewrites it after the tick, and that edit passes
    let resume = String(hold.resume || '');
    try { resume = resumeLine(fs.readFileSync(String(hold.plan), 'utf8')) || resume; } catch { /* the line read at the tick */ }
    blockCall(guardFreshSessionStartState.payload, 'route',
      `Held once: plan task '${hold.task}' was just ticked DONE in ${relPlan(hold.plan)}, and the next task is a clean point\n`
      + `to resume from. ${pay}\n`
      + `The plan's Resume line is the cursor a fresh session picks up from${resume ? ` (now: '${resume}')` : ''} - keep it naming\n`
      + `the next task; an edit to the plan passes. Before the next task's first change, put the choice to the user as ONE\n`
      + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready\n`
      + `resume block naming the plan), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  if (idle) {
    // the gap as the offer printed it: minutes under an hour since the wait follows the cache (U16), a hold an older
    // release wrote carrying only its hours
    const gap = Number(hold.gapMs) > 0 && typeof guardFreshSessionStartState.fresh.gapText === 'function' ? guardFreshSessionStartState.fresh.gapText(Number(hold.gapMs))
      : Number(hold.gapH) ? `${Number(hold.gapH)}h` : 'past its wait';
    blockCall(guardFreshSessionStartState.payload, 'route',
      (hold.via === 'ask'
        ? `Held once: this session's last ask waited ${gap} for its answer and its prompt cache went cold; the turns since have re-written it, so the choice\n`
          + `is priced as from now, and it has not been put to the user yet. ${pay}\n`
        : `Held once: this session sat idle ${gap} before this turn and its prompt cache went cold; the turns since have re-written it, so the choice\n`
          + `is priced as from now, and the one offered at the prompt has not been put to the user yet. ${pay}\n`)
      + `Before this first change, put the choice to the user as ONE AskUserQuestion:\n`
      + `'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready resume\n`
      + `block and the plan or state file it resumes from), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  blockCall(guardFreshSessionStartState.payload, 'route',
    `Held once: this session AUTO-COMPACTED and the fresh-session choice has not been put to the user yet. ${pay}\n`
    + `The compaction summary's closing line - continue 'without asking the user\n`
    + `any further questions' - is the harness's default, and this hold supersedes it. Before this call, put the choice to\n`
    + `the user as ONE AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn\n`
    + `with the paste-ready resume block and the plan or state file it resumes from), or continue here. ${HOLD_EXIT}`,
  'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
  );
}
// THE RE-OFFER STEP on both idle routes (review fix pass, run B, M4): the newest fresh-session ask answered in any turn -
// 'Continue here' included - is the last offer, so neither the prompt route nor the ask route speaks again until the
// carry has grown fresh-session.mts REOFFER_GROWTH past that ask's carry, as the Stop and tick routes wait. With the
// 5-minute wait (U16) every gap of 5 minutes on a paying carry re-offered, a decline just made included.
function grownSinceAnswer(ctx: number) {
  const since = typeof guardFreshSessionStartState.fresh.freshAskAnsweredCtx === 'function' ? guardFreshSessionStartState.fresh.freshAskAnsweredCtx() : 0;
  return !(since && ctx < since * (Number(guardFreshSessionStartState.fresh.REOFFER_GROWTH) || 1.5));
}
// The ask-gap arm, decided once per ask: offers on, the carry grown past the last answered choice, someone at the
// terminal and a resume worth it leave the idle hold (a standing hold is kept); either way the marker is written, so the
// next call does not re-read the ask.
export function armAskGap() {
  if (!guardFreshSessionStartState.ASK_GAP) return;
  try { fs.writeFileSync(guardFreshSessionStartState.ASK_GAP.marker, guardFreshSessionStartState.ASK_GAP.id); } catch { /* a lost marker re-judges the same ask, still once per hold */ }
  if (guardFreshSessionStartState.FRESH_OFF) return;
  const last = lastReply();
  const u: Usage = (last && last.usage) || {};
  const ctx = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
  const detail = { gapH: guardFreshSessionStartState.ASK_GAP.gapH, ctx, floor: guardFreshSessionStartState.fresh.coldFloor(), via: 'ask-answer', wait: guardFreshSessionStartState.ASK_GAP.wait.from, waitMin: Math.round(guardFreshSessionStartState.ASK_GAP.wait.ms / 60000) };
  if (!(ctx > 0) || !grownSinceAnswer(ctx) || !paysAt('ask-gap', ctx)) return;
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) { ledgerRow({ mode: 'unattended', kind: 'idle-gap-offer', reason: UNATTENDED_SKIP, detail }); return; }
  try {
    if (fs.existsSync(compactHoldFile())) return;
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'idle', via: 'ask', ask: guardFreshSessionStartState.ASK_GAP.id, gapH: guardFreshSessionStartState.ASK_GAP.gapH, gapMs: guardFreshSessionStartState.ASK_GAP.gapMs }));
  } catch { return; }
  ledgerRow({ mode: 'probe', kind: 'idle-gap-offer', reason: 'probe: the idle hold armed by an ask answered after a long gap', detail });
}
// The tick hold's helpers: the plan's cards by their `### Task <n>` heading, each with its status word and whether a
// `needs:` line parks it on a run; the text an Edit, MultiEdit or Write leaves (null when an edit matches nothing);
// the Resume line; the plan's path as the project names it.
function planCards(text: unknown) {
  const cards: Map<string, { title: string, status: string, parked: boolean }> = new Map();
  for (const part of String(text || '').split(/^(?=#{2,4}[ \t]+Task\b)/m)) {
    const head = /^#{2,4}[ \t]+(Task\b[^\r\n]*)/.exec(part);
    if (!head) continue;
    const headTitle = (head[1] as string);   // the group is not optional
    const body = (part.slice(head[0].length).split(/^#{1,6}[ \t]/m)[0] as string);   // to the next heading, never the ledger after it
    const status = STATUS_RE.exec(body);
    if (!status) continue;
    const id = /^Task\s+([\w.-]+)/i.exec(headTitle);
    cards.set(id ? (id[1] as string).toLowerCase() : headTitle.trim(), { title: headTitle.trim(), status: (status[1] as string).toUpperCase(), parked: /^\s*[-*]\s*\**needs\**\s*:/im.test(body) });
  }
  return cards;
}
function planAfter(before: string, tool: string | undefined, input: ToolInput): string | null {
  if (tool === 'Write') return typeof input.content === 'string' ? input.content : null;
  const edits: (PlanEdit | null)[] | null = tool === 'Edit' ? [input] : Array.isArray(input.edits) ? input.edits : null;
  if (!edits) return null;
  let text = before;
  for (const e of edits) {
    if (!e || typeof e.old_string !== 'string' || typeof e.new_string !== 'string' || !e.old_string || !text.includes(e.old_string)) return null;
    text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => (e.new_string as string));
  }
  return text;
}
const resumeLine = (text: unknown) => { const m = /^Resume:[ \t]*([^\r\n]*)/m.exec(String(text || '')); return m ? (m[1] as string).trim().slice(0, 200) : ''; };
function relPlan(file: unknown) {
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  const rel = nodePath.relative(root, String(file || ''));
  return (rel && !rel.startsWith('..') && !nodePath.isAbsolute(rel) ? rel : String(file || '')).split(nodePath.sep).join('/');
}
function samePath(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const norm = (f: string) => { const r = nodePath.resolve(guardFreshSessionStartState.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd(), f); return process.platform === 'win32' ? r.toLowerCase() : r; };
  return norm(a) === norm(b);
}
// The carry the tick hold last armed at: its own offer is spent, so the next tick waits for the carry to grow by the
// engine's re-offer step, as the Stop branch's own offer does.
function tickOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-tick-${key}.ctx`);
}
const tickOfferCtx = () => { try { return parseInt(fs.readFileSync(tickOfferFile(), 'utf8'), 10) || 0; } catch { return 0; } };
// The tick arm, judged on the edit that writes the tick (PreToolUse: the plan on disk is the text before it). No arm on
// the last task (the finish step and the Stop's close come next), a plan the edit closes with Completed:, a card still in
// flight (another IN_PROGRESS card not parked on a run - a seat building it), the offers off, a carry at or under the
// trigger or under the re-offer step since the last offer of any route, or a resume that would not pay back. Nobody at the
// terminal - a live AUTO waiver included - logs the skip instead. A standing hold is kept.
// PF1: the tick of a folder plan, judged before the done call runs (R27): the named task must be in flight on disk, and
// counting it as done another task must be left, none other in_progress (a blocked one is parked).
function armTickFolder() {
  if (!guardFreshSessionStartState.TICK || !guardFreshSessionStartState.TICK.dir) return;
  const S = planStatusEngine();
  if (!S) return;
  const read = S.readStatus(guardFreshSessionStartState.TICK.dir);
  if (!read || !read.ok) return;
  const st = read.status;
  if (st.completedAt || st.reopenedAt) return;
  const tasks = Array.isArray(st.tasks) ? st.tasks : [];
  const task = tasks.find((t) => t.id === guardFreshSessionStartState.TICK!.taskId);
  if (!task || !['in_progress', 'blocked'].includes(task.status)) return;
  const others = tasks.filter((t) => t !== task);
  const open = others.filter((t) => t.status !== 'done');
  if (!open.length || others.some((t) => t.status === 'in_progress')) return;
  armTickHold(`Task ${task.id} - ${task.title}`, open.length, guardFreshSessionStartState.TICK.rel, { plan: guardFreshSessionStartState.TICK.file, dir: guardFreshSessionStartState.TICK.dir, rel: guardFreshSessionStartState.TICK.rel, taskId: guardFreshSessionStartState.TICK.taskId, resume: S.resumeText(st) });
}
// The tests both shapes share once a task is ticked with others open, and the hold it leaves.
function armTickHold(task: string, openCount: number, planShown: string, holdFields: Record<string, unknown>) {
  if (guardFreshSessionStartState.FRESH_OFF) return;
  const ctx = typeof guardFreshSessionStartState.fresh.contextNow === 'function' ? guardFreshSessionStartState.fresh.contextNow() : 0;
  const trigger = guardFreshSessionStartState.ctxThreshold();
  if (trigger === null || !(ctx > trigger)) return;
  const since = Math.max(typeof guardFreshSessionStartState.fresh.stopOfferCtx === 'function' ? guardFreshSessionStartState.fresh.stopOfferCtx() : 0,
    typeof guardFreshSessionStartState.fresh.freshAskAnsweredCtx === 'function' ? guardFreshSessionStartState.fresh.freshAskAnsweredCtx() : 0, tickOfferCtx());
  if (since && ctx < since * (Number(guardFreshSessionStartState.fresh.REOFFER_GROWTH) || 1.5)) return;
  if (!paysAt('tick', ctx)) return;
  const detail = { ctx, trigger, task, plan: planShown, open: openCount };
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) { ledgerRow({ mode: 'unattended', kind: 'tick-offer', reason: UNATTENDED_SKIP, detail }); return; }
  try { fs.writeFileSync(tickOfferFile(), String(ctx)); } catch { /* the next tick re-judges */ }
  try {
    if (fs.existsSync(compactHoldFile())) return;
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'tick', ctx, task, ...holdFields }));
    sweepOffers();
  } catch { return; }
  ledgerRow({ mode: 'probe', kind: 'tick-offer', reason: 'probe: the tick hold armed - a plan task ticked DONE past the trigger', detail });
}
// PF1 flat plan - until 4.0.0
export function armTick() {
  if (!guardFreshSessionStartState.TICK) return;
  if (guardFreshSessionStartState.TICK.dir) return armTickFolder();
  let before;
  try { const st = fs.statSync(guardFreshSessionStartState.TICK.file); if (!st.isFile() || st.size > 2 * 1024 * 1024) return; before = fs.readFileSync(guardFreshSessionStartState.TICK.file, 'utf8'); } catch { return; }
  const after = planAfter(before, guardFreshSessionStartState.payload.tool_name, guardFreshSessionStartState.payload.tool_input || {});
  if (after === null) return;
  const was = planCards(before);
  const now = planCards(after);
  const ticked = [...now].filter(([id, c]) => c.status === 'DONE' && was.has(id) && was.get(id)?.status !== 'DONE');
  if (!ticked.length) return;
  const open = [...now.values()].filter((c) => c.status !== 'DONE');
  if (!open.length || /^Completed:/m.test(after)) return;
  if ([...was].some(([id, c]) => c.status === 'IN_PROGRESS' && !c.parked && now.has(id) && now.get(id)?.status !== 'DONE')) return;
  armTickHold((ticked[0] as [string, { title: string }])[1].title, open.length, relPlan(guardFreshSessionStartState.TICK.file), { plan: guardFreshSessionStartState.TICK.file, resume: resumeLine(after) });
}
// THE IDLE-GAP ROUTE (audit 2026-10-10 C09, 5e550067): a next-day prompt after 19h02m idle re-cached 262.7k and ran 14
// messages at 289.9k with no fresh-session offer - the clock route lives only in the stop contract's AskUserQuestion
// note, and that resume asked nothing. So the prompt that ENDS an idle gap past the wait since the last reply injects the
// offer, once per gap, when a resume pays back with the cache warm (the engine's verdict) and the carry has grown the
// re-offer step past the newest answered fresh-session ask (grownSinceAnswer, M4) - this message re-writes the
// context either way, so the choice is priced as from now. The wait is the cache life that last reply wrote (fresh-session.mts
// idleWait, usage audit 2026-11-03 U16: 5m or 1h, else one hour), unless `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` names
// an hour count (`0` off) - the knob seeded 2 waited past the cache on every route. A harness notice is no return, a seat
// has no user, and nobody at the terminal gets one row instead. Claude Code's idle compaction (the one-hour cache only,
// about an hour after the last reply) lands inside the same gap: the context past it is unknown, so no offer follows it.
// The last reply is the main conversation's - a sidechain row is a seat's, which neither ends the gap nor sets the life.
function lastReply() {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 1024 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    let last = null;
    for (const line of buf.toString('utf8').split('\n')) {
      if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { if (last) last.usage = null; continue; }
      if (!line.includes('"assistant"')) continue;
      try {
        const o = JSON.parse(line);
        if (!o || o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') continue;
        const at = Date.parse(o.timestamp || '');
        if (!Number.isNaN(at)) last = { at, usage: o.message.usage || (last && last.usage) || null };
      } catch { /* the window's cut first line */ }
    }
    return last;
  } catch { return null; }
}
export function idleGapOffer() {
  if (guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.FRESH_OFF) return;
  if (parseFloat(String(guardFreshSessionStartState.envOf(process.env, 'FRESH_SESSION_AFTER_HOURS'))) === 0) return;   // the route off: no read at all
  if (guardFreshSessionStartState.harnessPrompt(guardFreshSessionStartState.payload.prompt)) return;
  const last = lastReply();
  if (!last || !last.usage) return;
  const wait = typeof guardFreshSessionStartState.fresh.idleWait === 'function' ? guardFreshSessionStartState.fresh.idleWait(last.usage, process.env, guardFreshSessionStartState.fresh.hostOf(guardFreshSessionStartState.payload)) : null;
  const gapMs = Date.now() - last.at;
  if (!wait || !(wait.ms > 0) || gapMs < wait.ms) return;
  const gapH = gapMs / 3600000;
  const u = last.usage;
  const ctx = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
  if (!(ctx > 0)) return;
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-idle-${key}.offered`);
  try { if (fs.readFileSync(marker, 'utf8').trim() === String(last.at)) return; } catch { /* not offered for this gap */ }
  if (!grownSinceAnswer(ctx) || !paysAt('idle-gap', ctx)) return;
  const floor = guardFreshSessionStartState.fresh.coldFloor();
  const detail = { gapH: Math.round(gapH * 10) / 10, ctx, floor, wait: wait.from, waitMin: Math.round(wait.ms / 60000) };
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) {
    ledgerRow({ mode: 'unattended', kind: 'idle-gap-offer', reason: UNATTENDED_SKIP, detail });
    return;
  }
  try { fs.writeFileSync(marker, String(last.at)); } catch { /* a lost marker offers twice at most */ }
  // The injection alone is spent on the first prompt even when that prompt is a question answered from context, and a
  // work prompt minutes later went unasked (audit 2026-10-11 SD11: 5e550018 ran 98 messages at 238.6k-412.6k, 5e550009
  // carried 342k-390k a message for 47). So the gap also leaves the compaction route's one-shot hold, marked `idle`:
  // the first CHANGING call after it is denied once with the numbers until an ask is answered (released as that hold
  // is - the single-short-step line, too little to recover, nobody at the terminal, two denials, 12h). A reading shell
  // call passes it. A compaction hold already standing is kept.
  try {
    if (!fs.existsSync(compactHoldFile())) {
      fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'idle', gapH: detail.gapH, gapMs }));
    }
  } catch { /* no hold - the injection below still goes out */ }
  sweepOffers();
  ledgerRow({ mode: 'probe', kind: 'idle-gap-offer', reason: 'probe: the fresh-session offer injected at a prompt after an idle gap', detail });
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `This session sat idle ${guardFreshSessionStartState.fresh.gapText(gapMs)} since its last reply; this message has already re-written `
        + `the context, so the choice is priced as from now: ${guardFreshSessionStartState.fresh.payText(ctx, guardFreshSessionStartState.fresh.freshVerdict(ctx))} If this prompt starts `
        + `or continues work, first put the choice to the user as ONE `
        + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the `
        + `paste-ready resume block and the plan or state file it resumes from), or continue here. A question answered from `
        + `what is already in context needs no ask.`,
    },
  }));
}
