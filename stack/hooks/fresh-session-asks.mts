// fresh-session-asks.mts - the fresh-session choices this session was asked and answered, and the Stop branch's last offer.
import fs from 'node:fs';
import { ANSWERED_OR_DECLINED_RE, ANSWERED_RE, FRESH_ASK_RE, TAIL, TAIL_WIDE } from './fresh-session-constants.mts';
import { hookLogDir, transcriptTail } from './fresh-session-effects.mts';
import { freshSessionState } from './fresh-session-state.mts';
import type { Block, Payload, Row } from './fresh-session-types.mts';
import { contextTokens } from './fresh-session-verdict.mts';
import { harnessPrompt } from './hook-prelude-transcript.mts';
import { LOCAL_ONLY_RE } from './hook-prelude-transcript-constants.mts';
import * as prelude from './hook-prelude.mts';

// An ask the idle timeout closed is no answer (ruling S3); a prelude without the test reads none as timed out.
const askTimedOut = typeof prelude.askTimedOut === 'function' ? prelude.askTimedOut : () => false;

// A text the harness wrote into a `user` row: a `!` line's or a local command's output, a task notification, a frame another
// session's message arrives in, a Stop hook's feedback.
export const harnessText = (text: string): boolean => LOCAL_ONLY_RE.test(text) || harnessPrompt(text) || /^\s*Stop hook feedback:/.test(text);
// The transcript's text from byte `from` on, the newest `max` bytes at most; '' when there is none.
const transcriptText = (from: number = 0, max: number = TAIL): string => transcriptTail(max, from)?.bytes.toString('utf8') ?? '';
// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives as a user message.
export function isTypedTurn(o: { message: { content?: unknown }, isMeta?: boolean | undefined }): boolean {
  const c = o.message.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}
// Did an AskUserQuestion THIS turn (since the last typed prompt) put the fresh-session choice, and get answered?
// Measured (5e550124): a capture skill's own gate asked 'Fresh session (Recommended) / Continue here', the user
// answered, and the fresh-session block on the close forced an identical second ask; task-solve's stop asks carry
// 'Resume in a fresh session', and after 'Implement' the phase Skill call was denied with the same question. The
// choice is made either way - 'Continue here' included. A row the harness wrote (`harnessText`: a Stop hook's feedback, a
// background task's notice) is no typed prompt and ends no turn. Fail-open.
// An AskUserQuestion input that puts the fresh-session choice - the one test every reader of an answered choice makes,
// the idle ask route's too (review fix pass, run B, M4).
export const isFreshAsk = (input: unknown): boolean => FRESH_ASK_RE.test(JSON.stringify(input || {}));
const blockText = (b: Block): string => (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => (x && x.text) || '').join('') : '');
// A tool_result block of a user row that ANSWERS an ask: one of the two answer wordings, and no idle timeout - in the
// text or the row's own `toolUseResult.afkTimeoutMs` (ruling S3: a dialog closed with some picks made still says so).
const answeredBlock = (o: Row | null | undefined, b: Block | null | undefined, re: RegExp = ANSWERED_RE): boolean => !!b && b.type === 'tool_result' && re.test(blockText(b))
  && !askTimedOut(blockText(b)) && !askTimedOut(o && o.toolUseResult);
export function freshAskAnsweredThisTurn(): boolean {
  try {
    const lines = transcriptText().split('\n');
    const answered = new Set();
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!(lines[i] as string).trim()) continue;
      let o;
      try { o = JSON.parse(lines[i] as string); } catch { continue; }
      if (!o || !o.message) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        if (Array.isArray(c)) {
          for (const b of c) {
            if (answeredBlock(o, b)) answered.add(b.tool_use_id);
          }
        }
        if (isTypedTurn(o) && !harnessText(typeof c === 'string' ? c : (c as Block[]).map((b) => (b && b.type === 'text' && b.text) || '').join('\n'))) return false;
        continue;
      }
      if (o.type !== 'assistant' || !Array.isArray(c)) continue;
      for (const b of c) {
        if (b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
// The context, in tokens, at the NEWEST answered AskUserQuestion that put the fresh-session choice - in any turn of the
// newest 8MB - read from the usage of the model call that made the ask; 0 when there is none. The Stop offer counts it
// as its own last offer, so a choice answered one typed turn back is not asked again until the carry grows past the
// re-offer step (audit 2026-10-11 SD11, session 5e550015: 'Continue in fresh session' answered, the next turn's close
// carrying the asked-for resume prompt was blocked and the re-ask denied by the user, 878.8k cache-read).
export function freshAskAnsweredCtx(): number { return freshAskAnswered().ctx; }
// The same newest answered fresh-session ask with `at`, the byte offset of the row that answered it (-1 when there is
// none): the Stop branch's post-cycle re-offer counts a choice made before the cycle's next typed turn as spent, and one
// made after it as standing (usage audit 2026-11-03 U13). Lines split on the newline byte, so an offset is a byte offset.
export function freshAskAnswered(): { ctx: number, at: number } {
  const none = { ctx: 0, at: -1 };
  try {
    const tail = transcriptTail(TAIL_WIDE);
    if (!tail) return none;
    const { bytes: buf, start } = tail;
    const rows: [number, number][] = [];
    for (let from = 0; from < buf.length;) {
      let nl = buf.indexOf(10, from);
      if (nl < 0) nl = buf.length;
      rows.push([from, nl]);
      from = nl + 1;
    }
    const answered = new Map();
    for (let i = rows.length - 1; i >= 0; i--) {
      const line = buf.toString('utf8', (rows[i] as [number, number])[0], (rows[i] as [number, number])[1]);
      // only an answer row or an ask row can matter: the idle prompt route reads this at every prompt past the wait
      // (review fix pass, run B, M4), so no other row is parsed
      if (!line.includes('tool_result') && !line.includes('AskUserQuestion')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.message || !Array.isArray(o.message.content)) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        for (const b of c) {
          if (answeredBlock(o, b) && !answered.has(b.tool_use_id)) answered.set(b.tool_use_id, start + (rows[i] as [number, number])[0]);
        }
        continue;
      }
      if (o.type !== 'assistant') continue;
      const hit = c.find((b: Block) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input));
      if (!hit) continue;
      return { ctx: contextTokens(o.message.usage || {}), at: answered.get(hit.id) };
    }
    return none;
  } catch {
    return none;
  }
}
// Was any ask answered (or declined) in the transcript past byte `from` - the size an offer recorded? Only an ask's own
// tool_result counts - the answer wordings opening it - never the same words inside a file a Read or a shell call printed,
// and never an ask the idle timeout closed (audit 2026-10-20, the hooks track's minor list; ruling S3).
export function askAnsweredSince(from: number): boolean {
  for (const line of transcriptText(from, TAIL_WIDE).split('\n')) {
    if (!line.includes('tool_result')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.type !== 'user' || !o.message || !Array.isArray(o.message.content)) continue;
    if (o.message.content.some((b: Block) => answeredBlock(o, b, ANSWERED_OR_DECLINED_RE))) return true;
  }
  return false;
}
// ---- the last offer the Stop branch made (usage audit 2026-11-03 U13) --------------------------------------------------
// The Stop branch's record of the carry it last blocked at. The tick hold reads it too: an offer made at a close is spent
// for the tick after it, and a tick hold the Stop has offered over since is released.
export function stopOfferFile(p: Payload = freshSessionState.payload): string {
  const key = String((p && p.transcript_path) || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${hookLogDir()}/guard-stop-fresh-${key}.blocked`;
}
export function stopOfferCtx(p: Payload = freshSessionState.payload): number {
  try { return parseInt(fs.readFileSync(stopOfferFile(p), 'utf8'), 10) || 0; } catch { return 0; }
}
