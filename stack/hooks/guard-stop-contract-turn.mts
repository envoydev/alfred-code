// guard-stop-contract-turn.mts - what happened in this turn: work, a typed question, an answered or refused ask.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Block, Row } from './guard-stop-contract-types.mts';
import { FRESH_PICK_RE, RESUME_PICK_RE } from './guard-stop-contract-closes-constants.mts';
import { answersAsk } from './guard-stop-contract-ledger.mts';
import { ANSWER_RESULT_RE, ASK_DECLINED_RE, ASK_TOOL, HARNESS_SAID_RE, INTERRUPT_ROW_RE, JUST_ANSWERED_CALLS, PICK_FEEDBACK_RE, REJECTED_SAID_RE, STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import { askAnswerValues, isTypedTurn, localOutput, resultText, rowText } from './guard-stop-contract-rows.mts';
import { textSince, walkBack } from './guard-stop-contract-transcript.mts';
import { isQuestionInput } from './guard-stop-contract-typed.mts';
import { rowWorks } from './guard-stop-contract-work.mts';

// Did a call that is not a read run after the typed prompt that flowState records at byte offset `typedAt`? Read from that
// offset to the end, so a harness row between the prompt and the close (a task notice) cannot end the turn early, as
// readOnlyTurn's walk does. On any doubt - no offset, one past the file, a row that does not parse, a span past the cap,
// a throw - it says work ran, and the hold stays.
export function workSinceTyped(ctx: StopContractContext, typedAt: number): boolean {
  try {
    const p = ctx.payload.transcript_path;
    const text = p && typedAt >= 0 ? textSince(p, typedAt) : null;
    if (text === null) return true;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (o && o.type === 'assistant' && Array.isArray(o.message?.content) && rowWorks(ctx, o.message.content, false)) return true;
    }
    return false;
  } catch { return true; }
}

// `fromRow` (userQuestion's, rows back from the newest): only the calls after that row count, and an ask writes nothing.
export function readOnlyTurn(ctx: StopContractContext, fromRow?: number): boolean {
  const bounded = typeof fromRow === 'number' && Number.isInteger(fromRow);
  try {
    return walkBack(ctx, () => { let n = 0; return (o) => {
      if (bounded && n++ >= fromRow) return true;
      if (!o || !o.message) return undefined;
      const c = o.message.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        return rowWorks(ctx, c, bounded) ? false : undefined;
      }
      if (o.type === 'user' && isTypedTurn(o) && !STOP_FEEDBACK_RE.test(rowText(o))) return true;
      return undefined;
    }; }, false) === true;
  } catch { return false; }
}

// The question the user put in place of an answer to the newest ask, with its row and the ask's text; null where none stands open.
export function userQuestion(ctx: StopContractContext) {
  try {
    if (ctx.partOff('guard-stop-contract', 'question')) return null;
    return walkBack(ctx, () => {
      let n = 0;
      let newer: Row | null = null;
      let typedAt: { text: string, at: number } | null = null;
      let typedCount = 0;
      const results = new Map<string, { block: Block, row: Row, at: number }>();
      return (o) => {
        const at = n++;
        const next = newer;
        newer = o;
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, { block: b, row: o, at });
          if (typedMessage(ctx, o, next) && !STOP_FEEDBACK_RE.test(rowText(o))) {
            // a second typed message since the ask: the conversation moved on, the ask is no longer the open one
            if (++typedCount > 1) return null;
            typedAt = { text: rowText(o), at };
          }
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== ASK_TOOL) continue;
          const r = results.get(b.id);
          if (!r) continue;
          const text = resultText(r.block);
          if (r.block.is_error === true && !answersAsk(ctx, r.block)) continue;   // a hook's denial, or the user's No on a hook's ask, decided nothing
          const questions = (b.input && Array.isArray(b.input.questions)) ? b.input.questions : [];
          const askText = String((questions[0] && questions[0].question) || '');
          let input = null;
          if (ASK_DECLINED_RE.test(text)) {
            const said = ((REJECTED_SAID_RE.exec(text) || [])[1] || '').trim();
            input = typedAt ? { ...typedAt, kind: 'typed' }
              : said && !HARNESS_SAID_RE.test(said) ? { text: said, at: r.at, kind: 'rejected' } : null;
          } else {
            const labels = new Set(questions.flatMap((q: { options?: Array<{ label?: unknown } | null> } | null) => ((q && q.options) || []).map((x) => String((x && x.label) || '').trim())));
            const isLabel = (a: string) => labels.has(a.trim()) || a.split(/,\s*/).every((part) => labels.has(part.trim()));
            const free = askAnswerValues(r).find((a) => !isLabel(a));
            if (free === undefined) return null;   // an option picked: the decision is made
            // Other text that is no question (an instruction) settles the ask too: a question typed after it has no ask open
            // (final review Important 1, scenario D). After an Other QUESTION the ask is still open, and a typed one is the input.
            if (typedAt && !isQuestionInput(free)) return null;
            input = typedAt ? { ...typedAt, kind: 'typed' } : { text: free, at: r.at, kind: 'other' };
          }
          if (!input || !isQuestionInput(input.text)) return null;
          return { text: input.text.trim(), fromRow: input.at, kind: input.kind, askText };
        }
        return undefined;
      };
    }, null);
  } catch { return null; }
}

// Whether a row is a message the user typed: no harness prompt, no interrupt, no command that only printed. `next` is the row after it.
export function typedMessage(ctx: StopContractContext, o: Row, next: Row | null | undefined): boolean {
  if (!isTypedTurn(o)) return false;
  const t = rowText(o);
  if (ctx.harnessPrompt(t) || INTERRUPT_ROW_RE.test(t)) return false;
  return !(/^\s*<command-name>/.test(t) && localOutput(next));
}

// Whether an ask was answered within the last JUST_ANSWERED_CALLS calls of this turn.
export function askJustAnswered(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      let calls = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'assistant') {
          if (Array.isArray(c)) calls += c.filter((b) => b && b.type === 'tool_use').length;
          return calls > JUST_ANSWERED_CALLS ? false : undefined;
        }
        if (o.type !== 'user') return undefined;
        if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && answersAsk(ctx, b))) return true;
        if (isTypedTurn(o) && !STOP_FEEDBACK_RE.test(rowText(o))) return false;
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Were this turn's two newest AskUserQuestion calls both refused by a HOOK - an error result that is no answer and no
// user rejection (ANSWER_RESULT_RE), or the user's No on a hook's own `ask` (declinedHookAsk)? One refusal is a fixable ask the model resends; two mean it cannot ask, so the
// prose-ask hold lets the prose close stand (usage audit 2026-11-03 U06). Read by that hold alone.
export function askRefusedThisTurn(ctx: StopContractContext) {
  try {
    return walkBack(ctx, () => {
      const results = new Map<string, Block>();
      let refused = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, b);
          if (isTypedTurn(o) && !STOP_FEEDBACK_RE.test(rowText(o))) return false;
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== ASK_TOOL) continue;
          const r = results.get(b.id);
          if (!r || r.is_error !== true || answersAsk(ctx, r)) return false;
          if (++refused >= 2) return true;
        }
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Did an AskUserQuestion THIS turn put the fresh-session choice, and get answered? One home, fresh-session.mts, shared
// with guard-fresh-session-start.js (audit 2026-10-08: the phase Skill call after an answered stop ask was denied with
// the same question). The stand-in of an install without the engine answers no.
export function freshAskAnsweredThisTurn(ctx: StopContractContext) {
  return typeof ctx.fresh.freshAskAnsweredThisTurn === 'function' ? ctx.fresh.freshAskAnsweredThisTurn() : false;
}

// Did an ask answered in this turn take the option `pickRe` names?
function pickedThisTurn(ctx: StopContractContext, pickRe: RegExp): boolean {
  try {
    return walkBack(ctx, () => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && pickRe.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !PICK_FEEDBACK_RE.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

export const freshPickedThisTurn = (ctx: StopContractContext): boolean => pickedThisTurn(ctx, FRESH_PICK_RE);

export const resumePickedThisTurn = (ctx: StopContractContext): boolean => pickedThisTurn(ctx, RESUME_PICK_RE);
