// the transcript parser - one pass over a session file.

import path from 'node:path';
import { forkParents, readJsonl } from './transcript-io.mts';
import { attachmentsRow, commandRow, sessionRow } from './transcript-rows-1.mts';
import { assistantAnswer, assistantTools, assistantUsage } from './transcript-rows-2.mts';
import { userTurn } from './transcript-rows-3.mts';
import { newTranscriptContext } from './transcript-state.mts';
import { countStopBlock, firstOfTurn, isInjectedText, onHumanTurn, stopCandidate } from './transcript-steps.mts';
import { foldUsage, settleStats } from './transcript-totals.mts';
import type { Row, Stats, TimeWindow } from './types.mts';
import { STOP_FEEDBACK_RE } from '../../stack/hooks/guard-stop-contract-rows-constants.mts';

export async function analyzeTranscript(file: string, window: TimeWindow | null | undefined): Promise<Stats> {
  const ctx = newTranscriptContext(file);
  // Rows proven to be a copied prefix are counted apart, and the ledger join runs over the tail.
  const ownId = path.basename(file, '.jsonl');
  const fork = await forkParents(file, ownId);
  await readJsonl(file, (o: Row, raw: string) => {
    const origin = typeof o.session_id === 'string' ? o.session_id : typeof o.sessionId === 'string' ? o.sessionId : null;
    // The id alone is a candidate, never the verdict: an assistant row is prefix only when the
    // parent's transcript holds its message id, and the other row types only inside a file some
    // assistant row already proved to be a copy of that parent.
    const foreignOrigin = !!origin && origin !== ownId && fork.origins.has(origin);
    const rowMsgId = o.type === 'assistant' && o.message && typeof o.message.id === 'string' ? o.message.id : null;
    const foreign = foreignOrigin && (rowMsgId ? fork.ids.has(rowMsgId) : true);
    if (foreign) {
      ctx.s.forkPrefix.rows += 1;
      if (!ctx.s.forkPrefix.sessionIds.includes(origin)) ctx.s.forkPrefix.sessionIds.push(origin);
    }
    // What the session sent before its first answer - the typed prompt and a slash run's expansion - is the session's
    // own, not the install's. A windowed run still counts it, and nothing the session sent after that answer.
    if (!foreign && !ctx.s.firstMsgCtx && !ctx.answeredBeforeWindow && o.type === 'user' && o.message) {
      const c = o.message.content;
      ctx.s.floorPromptChars += typeof c === 'string' ? c.length
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').reduce((n, b) => n + String(b.text || '').length, 0) : 0;
    }
    if (window && o.timestamp) {
      const ts = Date.parse(o.timestamp);
      if ((window.from != null && ts < window.from) || (window.to != null && ts > window.to)) {
        if (!foreign && o.type === 'assistant' && o.message?.usage) ctx.answeredBeforeWindow = true;
        return;
      }
    }
    attachmentsRow(ctx, o, foreign);
    sessionRow(ctx, o, raw);
    commandRow(ctx, o, raw);

    if (o.type === 'assistant' && o.message) {
      const m = o.message;
      assistantUsage(ctx, o, m, foreign);
      assistantTools(ctx, o, m, foreign);
      assistantAnswer(ctx, o, m, foreign);
    }

    if (o.type === 'user' && o.message) {
      const content = o.message.content;
      if (typeof content === 'string') {
        if (STOP_FEEDBACK_RE.test(content)) countStopBlock(ctx, content, o.timestamp);
        if (!o.isMeta && !isInjectedText(o, content) && firstOfTurn(ctx, o)) {
          ctx.s.userPrompts++;
          onHumanTurn(ctx, content, o.timestamp);
          stopCandidate(ctx, o.timestamp);
        }
        return;
      }
      if (!Array.isArray(content)) return;
      userTurn(ctx, o, content);
    }
  });

  const cost = foldUsage(ctx);
  settleStats(ctx);
  return { ...ctx.s, cost, companionOf: ctx.companionOf };
}
