import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import nodePath from 'node:path';
import { ledgerRow } from './guard-fresh-session-start-block.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Fresh, Usage, AnsweredAsk, ContentBlock, TickFlat, PlanCall, Hold } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
// THE ASK-GAP ARM (audit 2026-10-20 C49, 5e550097): an ask answered after a long idle never reached the idle-gap offer -
// that route reads the gap since the last reply at a TYPED prompt, and here the gap sat inside the ask (posted 01:09,
// answered 05:57); the first call after it re-cached ~170k and 52 messages ran at 198-244k. So a changing call whose
// newest answered AskUserQuestion waited the idle wait or more leaves the idle route's hold, once per ask (a marker naming
// its tool_use id). The wait is the cache life the ask's own reply wrote (fresh-session.mts idleWait, usage audit 2026-11-03
// U16 - 5m, 1h, else one hour), unless `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` names an hour count. A fresh-session ask
// is the choice itself, never a new slow ask (review fix pass, run B, M4: with the 5-minute wait, a 'Continue here' given
// after the wait re-armed the hold it had just answered, and the next change was denied at once). The common case pays
// one 256KB tail read and a substring test; the engine loads only once an answered ask is found.
function engineOf(): Fresh | null {
  try { return require(nodePath.join(import.meta.dirname, 'fresh-session.mts')) as Fresh; } catch { return null; }   // no engine beside this hook: every offer is off anyway
}
function idleWaitOf(usage: Usage | null) {
  const eng = engineOf();
  try { return eng ? eng.idleWait(usage, process.env, eng.hostOf(guardFreshSessionStartState.payload)) : null; } catch { return null; }
}
export function askGapArm() {
  try {
    if (parseFloat(String(guardFreshSessionStartState.envOf(process.env, 'FRESH_SESSION_AFTER_HOURS'))) === 0) return null;   // the route off: no read at all
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p || guardFreshSessionStartState.payload.agent_id) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 256 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const text = buf.toString('utf8');
    if (!text.includes('"AskUserQuestion"')) return null;
    let ask: AnsweredAsk | null = null;
    let answeredAt = NaN;
    for (const line of text.split('\n')) {
      if (line.includes('"AskUserQuestion"') && line.includes('"assistant"')) {
        try {
          const o = JSON.parse(line);
          const use = o.type === 'assistant' && !o.isSidechain && Array.isArray(o.message && o.message.content)
            && o.message.content.find((b: ContentBlock | null) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion');
          if (use) { ask = { id: String(use.id || ''), at: Date.parse(o.timestamp || ''), usage: o.message.usage || null, input: use.input }; answeredAt = NaN; }
        } catch { /* the window's cut first line */ }
      } else if (ask && ask.id && line.includes('"tool_result"') && line.includes(ask.id)) {
        try {
          const o = JSON.parse(line);
          if (o.type === 'user' && Array.isArray(o.message && o.message.content)
            && o.message.content.some((b: ContentBlock | null) => b && b.type === 'tool_result' && b.tool_use_id === (ask as AnsweredAsk).id)) answeredAt = Date.parse(o.timestamp || '');
        } catch { /* a cut row */ }
      }
    }
    if (!ask || !ask.id || !Number.isFinite(ask.at) || !Number.isFinite(answeredAt)) return null;
    const eng = engineOf();
    if (eng && typeof eng.isFreshAsk === 'function' && eng.isFreshAsk(ask.input)) return null;
    const gapMs = answeredAt - ask.at;
    const wait = idleWaitOf(ask.usage);
    if (!wait || !(wait.ms > 0) || gapMs < wait.ms) return null;
    const key = String(p || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
    const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-askgap-${key}.armed`);
    try { if (fs.readFileSync(marker, 'utf8').trim() === ask.id) return null; } catch { /* not armed for this ask */ }
    return { id: ask.id, gapH: Math.round(gapMs / 360000) / 10, gapMs, wait, marker };
  } catch { return null; }
}
// THE TICK HOLD (usage audit 2026-11-03 U13): past the trigger the offer waited for a Stop, and a build that ticks its
// plan card by card emits none between tasks - so the next task ran at the full carry, and the offer came only at the
// close. A main-session edit that ticks a plan card DONE is judged here: past the trigger, with tasks still open, no other
// card in flight and the verdict paying, it leaves the hold (route 'tick'), and the NEXT task's first change is put to the
// user - the plan's Resume line already holds the cursor. The common case pays a path test and one regex.
const PLAN_FILE_RE = /(?:^|[\\/])plans[\\/][^\\/]+\.md$/i;
const DONE_LINE_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?DONE\b/im;
// PF1 flat plan - until 4.0.0: the tick as an edit of a single-file plan
export function tickCall(): TickFlat | null {
  try {
    if (guardFreshSessionStartState.payload.agent_id || !/^(?:Edit|MultiEdit|Write)$/.test(String(guardFreshSessionStartState.payload.tool_name || ''))) return null;
    const input = guardFreshSessionStartState.payload.tool_input || {};
    const file = typeof input.file_path === 'string' ? input.file_path : '';
    if (!PLAN_FILE_RE.test(file)) return null;
    const added = guardFreshSessionStartState.payload.tool_name === 'Write' ? input.content
      : guardFreshSessionStartState.payload.tool_name === 'Edit' ? input.new_string
      : Array.isArray(input.edits) ? input.edits.map((e) => (e && typeof e.new_string === 'string' ? e.new_string : '')).join('\n') : '';
    if (typeof added !== 'string' || !DONE_LINE_RE.test(added)) return null;
    return { file: nodePath.resolve(guardFreshSessionStartState.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd(), file) };
  } catch { return null; }
}
// PF1 (D12, spec 6): a main-session shell call of the plan writer script names its plan. The substring test is all a call
// that names no plan pays; the engine is required on first use, and one that did not load is no evidence.
const loadPlanStatus = () => require('./plan-status-command.mts') as typeof import('./plan-status-command.mts');
export const planStatusEngine = () => { if (guardFreshSessionStartState.planStatusMod === undefined) { try { guardFreshSessionStartState.planStatusMod = loadPlanStatus(); } catch { guardFreshSessionStartState.planStatusMod = null; } } return guardFreshSessionStartState.planStatusMod; };
export function planCall(): PlanCall | null {
  try {
    if (guardFreshSessionStartState.payload.agent_id || !/^(?:Bash|PowerShell|Monitor)$/.test(String(guardFreshSessionStartState.payload.tool_name || ''))) return null;
    const command = (guardFreshSessionStartState.payload.tool_input || {}).command;
    if (typeof command !== 'string' || !command.includes('plan-status.js')) return null;
    const S = planStatusEngine();
    const call = S && S.parseCall(command);
    if (!call || !call.plan) return null;
    const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    const res = S.resolvePlan(call.plan, { cwd: guardFreshSessionStartState.payload.cwd || root, env: process.env });
    if (!res || !res.ok) return null;
    return { verb: call.verb, task: call.task, dir: res.dir, md: res.md, rel: res.rel };
  } catch { return null; }
}
// A typed turn, as fresh-session.mts isHumanTurn judges it. The stand-in (an engine missing or from before the shared
// parses) keeps this copy: the active flow of a PreCompact note and the gated step's one hold read it, and neither is an offer.
export function humanTurn(line: string): boolean {
  let row;
  try { row = JSON.parse(line); } catch { return false; }
  if (row.type !== 'user' || row.isMeta || row.isCompactSummary) return false;
  const c = row.message && row.message.content;
  const t = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((x: { type?: string }) => x && x.type === 'text') || {}).text || '' : '');
  return !/^\s*<(local-command-stdout|local-command-caveat|task-notification)>/.test(t);
}
// The cache-aware verdict on one route (fresh-session.mts freshVerdict): its probe row goes to the ledger once per
// session, route and answer, so a suppressed offer is counted beside a made one.
export function paysAt(route: string, ctx: number) {
  const v = guardFreshSessionStartState.fresh.freshVerdict(ctx);
  const row = typeof guardFreshSessionStartState.fresh.verdictProbe === 'function' ? guardFreshSessionStartState.fresh.verdictProbe(route, ctx, v) : null;
  if (row) ledgerRow(row);
  return !!v.pays;
}
// The hold itself. Released - never denied again - once an ask was answered after the compaction, the turn wrote the
// single-short-step line, a fresh session would not pay back with the cache warm (the engine's verdict - audit
// 2026-10-10 C26, 5e550101: 120k carry over a 90k floor, the unconditional ask cost two turns), no person to ask
// (a live AUTO waiver included), or it has denied twice; a hold past 12h is stale. With no post-compaction reading yet
// (ctx 0) the call passes and the hold stays armed, no denial spent, for the first changing call that has one. A seat's call is the parent's work in
// flight, never held. One `compact-hold` row (`idle-hold` on the idle route) records how it ended.
const SHORT_STEP_RE = /\b(?:single|one) short step\b/i;
// AC-6 (session 5e550017: held after 9.8h idle for a task of ~3 messages under a quoted payback of ~26): the second exit,
// work shorter than the payback the hold quoted. Its count must be under the payback the hold recorded at its denial; said
// before any denial, the line form is taken as the single-short-step line is.
const FEWER_RE = /\bfewer messages than the payback\b[^\n]*?~\s*(\d+)\s*messages?\b/i;
// 'single-short-step' or 'fewer-than-payback' - the exit the turn stated since `from` - or ''.
export function shortStepSince(from: number, payback: number = 0): string {
  const said = (text: string) => (SHORT_STEP_RE.test(text) ? 'single-short-step'
    : ((m) => (m && !(payback > 0 && Number(m[1]) >= payback) ? 'fewer-than-payback' : ''))(FEWER_RE.exec(text)));
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return '';
    const size = fs.statSync(p).size;
    const start = Math.max(from, size - 8 * 1024 * 1024, 0);
    if (start >= size) return '';
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    for (const line of buf.toString('utf8').split('\n')) {
      if (!SHORT_STEP_RE.test(line) && !/fewer messages than the payback/i.test(line)) continue;
      try {
        const o = JSON.parse(line);
        if (o.type !== 'assistant' || !Array.isArray(o.message && o.message.content)) continue;
        for (const b of o.message.content) if (b && b.type === 'text' && said(String(b.text || ''))) return said(String(b.text || ''));
      } catch { /* a cut row */ }
    }
  } catch { /* unreadable - not stated */ }
  return '';
}
// The hold waits for WORK: a shell command that writes nothing (no write target, no git write, by shell-writes.mts's
// reader) is the reading a question needs, so it passes and keeps the hold standing - on the idle route (audit 2026-10-11
// SD11) and the compaction route alike (audit 2026-10-20 C12, 5e550027: the first call after a compaction, a read-only
// `cat COMPACT-STATE; grep`, was denied before any post-compaction context could be read - the next call would have read
// 82k over a 74k floor and released the hold as not worth resuming, with no ask).
export function writesNothing(command: unknown) {
  try {
    const sw = require(nodePath.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts');
    const scan = sw.scanShell(String(command || ''));
    return !!String(command || '').trim() && !scan.targets.some((t: { raw?: unknown }) => t.raw !== '/dev/null') && !(scan.gitWrites && scan.gitWrites.length)
      && !(scan.unread && scan.unread.length);
  } catch { return false; }
}
// U15-1 (usage audit 2026-11-03): a prompt the user typed after the answer that armed the ask route's hold is the user
// back at the terminal - the prompt route judges that prompt's own gap - so it releases the hold. Read in the tail past
// that answer's tool_result (a hold written before the ask id was recorded reads past its own size); a harness prompt
// and a Stop hook's feedback row are nobody typing.
export function typedAfterAnswer(hold: Hold) {
  if (typeof guardFreshSessionStartState.fresh.isTypedTurn !== 'function') return false;
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return false;
    const size = fs.statSync(p).size;
    const start = Math.max(hold.ask ? 0 : Number(hold.size) || 0, size - 8 * 1024 * 1024, 0);
    if (start >= size) return false;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    let after = !hold.ask;
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.includes('"user"')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || o.type !== 'user' || !o.message) continue;
      const c = o.message.content;
      if (!after) { after = Array.isArray(c) && c.some((b: ContentBlock | null) => b && b.type === 'tool_result' && b.tool_use_id === hold.ask); continue; }
      if (!guardFreshSessionStartState.fresh.isTypedTurn(o)) continue;
      const text = typeof c === 'string' ? c : c.filter((b: ContentBlock | null) => b && b.type === 'text').map((b: ContentBlock | null) => String(b && b.text || '')).join('\n');
      if (!guardFreshSessionStartState.harnessPrompt(text) && !/^\s*Stop hook feedback:/.test(text)) return true;
    }
  } catch { /* unreadable - the hold stands */ }
  return false;
}
// The parse of a prior run - the typed marker, the human turn after it, the answered-run count - is
// fresh-session.mts priorWalkFromTail, shared with the context-gate script; this keeps the file read.
export function isHumanTurn(line: string): boolean { return (typeof guardFreshSessionStartState.fresh.isHumanTurn === 'function' ? guardFreshSessionStartState.fresh.isHumanTurn : humanTurn)(line); }
