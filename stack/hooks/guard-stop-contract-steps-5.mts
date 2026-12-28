// guard-stop-contract-steps-5.mts - a run ended by a typed stop or an interrupt, the rows of the asks fixed in place, the session's clock, and what the turn said and the user consented to.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import path from 'node:path';
import type { Block, Payload, Prelude } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { isTypedTurn, queuedPrompt, resultText, rowText } from './guard-stop-contract-rows.mts';
import { INTERRUPT_ROW_RE, SKIPPED_CALL_RE } from './guard-stop-contract-rows-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { typedStopSinceStamp } from './guard-stop-contract-prompts.mts';
import { loadPrelude, logDir, sessionName } from './guard-stop-contract-state.mts';
import { declinedHookAsk, ledgerRow } from './guard-stop-contract-ledger.mts';
import { commitGateReader } from './guard-stop-contract-steps-4.mts';
import { ASKFIXED_DENIED_RE, HOUR_MS, READ_BYTES } from './guard-stop-contract-turn-constants.mts';
import { walkBack } from './guard-stop-contract-transcript.mts';

// Removes this session's run marker when the user typed a stop since it was written (typedStopSinceStamp), whatever they typed
// after the stop; true once the marker is gone. The stamp and the saved auto_run switch stay: only the user's mode command
// changes them. A typed /task-solve later writes a newer marker, so the run it starts is held again. A marker time that is 0
// or unread is no time to read from: no stop, and the hold stays.
export function endRunOnTypedStop(ctx: StopContractContext, input: Payload, marker: string | null, markerMs: number) {
  if (input.agent_id || !marker || !(markerMs > 0) || !typedStopSinceStamp(ctx, markerMs)) return false;
  try { fs.rmSync(marker, { force: true }); } catch { /* a marker that will not go keeps the hold and its cap */ }
  if (fs.existsSync(marker)) return false;
  ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-run-stopped', detail: { marker },
    reason: 'auto-run: the user typed a stop - the hook removed the run marker; auto-run stays on until /alfred-code:mode:auto-run off' });
  return true;
}

// THE ask-fixed ROW IS SETTLED LATER (audit 2026-10-20, the hooks track's minor list): PreToolUse hooks run in parallel, so
// a sibling gate (guard-layer-table.js) can deny the very call this hook fixed, and the row then counted a fix the user
// never saw. The row waits in `guard-stop-askfixed-<session>.jsonl` with the call's tool_use_id, and this hook's next
// AskUserQuestion or Stop writes it once the call's own tool_result is on disk (hook-prelude.mts toolResultOf) - unless that
// result is a hook's denial (the layer gate's marker, or Claude Code's 'hook error' / 'blocked' wording) or the user's No on a
// hook's `ask` (declinedHookAsk): the user never saw the question. A result not yet written waits; a pending
// row older than a day is written as it stands.
const askFixedFile = (ctx: StopContractContext): string => path.join(logDir(ctx), `guard-stop-askfixed-${sessionName(ctx.payload)}.jsonl`);

export function pendAskFixed(ctx: StopContractContext, row: Record<string, unknown>) {
  if (!ctx.payload.tool_use_id) { ledgerRow(ctx, row); return; }
  try { fs.appendFileSync(askFixedFile(ctx), `${JSON.stringify({ id: ctx.payload.tool_use_id, at: Date.now(), row })}\n`); } catch { ledgerRow(ctx, row); }
}

export function settleAskFixed(ctx: StopContractContext) {
  const file = askFixedFile(ctx);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  // a torn line is dropped alone, so the rows beside it still settle
  const pending = text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const results: Record<string, ReturnType<Prelude['toolResultOf']>> = {};
  try {
    const pre = loadPrelude();
    for (const x of pending) {
      const found = x && x.id ? pre.toolResultOf(ctx.payload.transcript_path, x.id, { tailBytes: READ_BYTES.result }) : null;
      if (found && found.found) results[x.id] = found;
    }
  } catch { /* unreadable: every row waits, or ages out */ }
  const keep = [];
  for (const x of pending) {
    if (!x || !x.row) continue;
    const settled = x.id in results ? results[x.id] : undefined;
    if (settled) { if (!ASKFIXED_DENIED_RE.test(settled.text ?? '') && !declinedHookAsk(ctx, x.id, settled)) ledgerRow(ctx, { ...x.row, tool_use_id: x.id }); }
    else if (Date.now() - Number(x.at || 0) > 24 * HOUR_MS) ledgerRow(ctx, { ...x.row, tool_use_id: x.id, settled: 'aged' });
    else keep.push(x);
  }
  try { if (keep.length) fs.writeFileSync(file, keep.map((x) => JSON.stringify(x)).join('\n') + '\n'); else fs.rmSync(file, { force: true }); } catch { /* the next run settles it */ }
}

// How long this session has been open, and the longest IDLE gap inside its tail - both in hours,
// both read from the transcript's own `timestamp` rows so a clock skew or a paused machine cannot
// invent one. The newest row is 'now': a wall-clock read would make the number depend on when the
// hook happened to run.
export function sessionClock(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return { spanH: 0, gapH: 0 };
    const size = fs.statSync(p).size;
    const head = Buffer.alloc(Math.min(size, READ_BYTES.head));
    const start = Math.max(0, size - READ_BYTES.turn);
    const tailBuf = Buffer.alloc(size - start);
    const fd = fs.openSync(p, 'r');
    try {
      fs.readSync(fd, head, 0, head.length, 0);
      fs.readSync(fd, tailBuf, 0, tailBuf.length, start);
    } finally { fs.closeSync(fd); }
    const at = (line: string) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(line);
      const t = m ? Date.parse(m[1] ?? '') : NaN;
      return Number.isNaN(t) ? null : t;
    };
    let first = null;
    for (const line of head.toString('utf8').split('\n')) { const t = at(line); if (t) { first = t; break; } }
    let prev = null; let gap = 0; let last = null;
    for (const line of tailBuf.toString('utf8').split('\n')) {
      const t = at(line);
      if (!t) continue;
      if (prev && t - prev > gap) gap = t - prev;
      prev = t; last = t;
    }
    return { spanH: first && last && last > first ? (last - first) / HOUR_MS : 0, gapH: gap / HOUR_MS };
  } catch {
    return { spanH: 0, gapH: 0 };   // unreadable clock - this route simply does not fire
  }
}

// The assistant prose written in THIS turn, before the ask now being made: every text block after
// the last typed user row - a surface no Stop hook reaches, because the message it belongs to ends on
// a tool call.
export function turnProseBeforeAsk(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return '';
    const lines = readTail(p, READ_BYTES.turn).text.split('\n');
    const out = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawLine = lines[i] ?? '';
      if (!rawLine.trim()) continue;
      let o;
      try { o = JSON.parse(rawLine); } catch { continue; }
      if (!o || !o.message) continue;
      if (o.type === 'user' && isTypedTurn(o)) break;   // the turn boundary
      if (o.type === 'assistant' && Array.isArray(o.message.content)) {
        out.unshift(o.message.content.filter((b: Block | null): b is Block => !!b && b.type === 'text').map((b: Block) => b.text || '').join('\n'));
      }
    }
    // Fenced spans are payload, not prose - the same rule the Stop branch applies to a close.
    return out.join('\n').replace(/```[\s\S]*?```/g, ' ');
  } catch {
    return '';
  }
}

// True when the newest thing of the user's side is their stop of the turn: the interrupt row, or the result a stopped task
// leaves for a call it skipped. A later typed or queued message is newer and ends it.
export function interruptedLast(ctx: StopContractContext): boolean {
  try {
    return walkBack(ctx, () => (o) => {
      if (queuedPrompt(o) !== null) return false;
      if (!o || o.type !== 'user' || !o.message || o.isMeta || o.isSidechain || o.isCompactSummary) return undefined;
      return isInterruptRow(o);
    }, false);
  } catch { return false; }
}

// Whether a row of the user's side is their stop of the turn.
export function isInterruptRow(o: Parameters<typeof rowText>[0]): boolean {
  const c = o?.message?.content;
  // the interrupt words are the user's row alone: a tool result may quote them out of a file
  const results = Array.isArray(c) ? c.filter((b: Block | null) => b?.type === 'tool_result').map((b: Block) => resultText(b)) : [];
  return INTERRUPT_ROW_RE.test(rowText(o)) || [rowText(o), ...results].some((t) => SKIPPED_CALL_RE.test(t));
}

// The words of the newest turn as the commit gate reads it (typedRowText), for the consent read: '' when there is none.
export function newestConsentText(ctx: StopContractContext): string {
  try {
    const gate = commitGateReader();
    return walkBack(ctx, () => (o) => {
      let text = queuedPrompt(o);
      if (text === null) {
        if (!o || o.type !== 'user' || !o.message || o.isCompactSummary || o.isSidechain || o.isMeta) return undefined;
        text = gate.typedRowText(o.message.content);
      }
      const origin = (o.origin as { kind?: unknown } | undefined)?.kind;   // a queued row carries its own on the attachment, `human` already
      return text === null ? undefined : gate.consentSaid(text, ctx.harnessPrompt(text), origin)?.words;
    }, '', (line) => (gate.unreadTypedLine(line) ? '' : undefined));
  } catch { return ''; }
}
