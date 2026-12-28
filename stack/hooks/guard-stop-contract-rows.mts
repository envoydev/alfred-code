// guard-stop-contract-rows.mts - what one transcript row says: its text, whether the user typed it, the answers it carries.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { Block, Row } from './guard-stop-contract-types.mts';
import { LOCAL_OUTPUT_RE } from './guard-stop-contract-rows-constants.mts';

// The text of a tool result.
export function resultText(b: Block | null | undefined): string {
  const c = b && b.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('') : '';
}

// The text of a transcript row, without its tool blocks.
export function rowText(o: Row | null | undefined): string {
  const c = o && o.message && o.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && b.type === 'text' && b.text) || '').join('\n') : '';
}

// the command's output row: a `system` row of subtype `local_command` (/reload-plugins), or a user row (/exit, /model)
export const localOutput = (n: Row | null | undefined) => !!n && (n.subtype === 'local_command' || LOCAL_OUTPUT_RE.test(n.message ? rowText(n) : String(n.content || '')));

// One raw transcript line as its row, or null (the solve-flow mark's two typed-row reads, M1).
export function lineRow(line: string): Row | null {
  try { const o = JSON.parse(line); return o && o.message ? o : null; } catch { return null; }
}

// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives
// as a user message, and counting those made every turn look like a multi-prompt turn.
export function isTypedTurn(o: Row): boolean {
  const c = o.message?.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}

// The text of a message typed while the model worked, or null: a `queued_command` attachment of `human` origin
// (guard-ungated-commit-scan-rows.mts reads the same row).
export function queuedPrompt(o: Row | null | undefined): string | null {
  if (!o || o.type !== 'attachment' || o.isMeta || o.isSidechain || o.isCompactSummary) return null;
  const att = o.attachment;
  if (att?.type !== 'queued_command' || att.origin?.kind !== 'human') return null;
  const text = rowText({ message: { content: att.prompt } });
  return text.trim() ? text : null;
}

// The words the user typed in one row, or null - never the harness's own text. A typed user row, or a queued message, which
// is no typed TURN: the turn boundary stays isTypedTurn.
export function typedText(o: Row | null | undefined, harnessPrompt: (text: unknown) => boolean): string | null {
  if (!o || o.isCompactSummary || o.isSidechain) return null;
  const queued = queuedPrompt(o);
  if (queued === null && !(o.type === 'user' && o.message && isTypedTurn(o))) return null;
  const text = queued ?? rowText(o);
  return text.trim() && !harnessPrompt(text) ? text : null;
}

// The answers an ask came back with: from the row's own record, else from the text of the result.
export function askAnswerValues(r: { block: Block, row: Row, at: number }) {
  const result: unknown = r.row.toolUseResult;
  const answers = result && typeof result === 'object' && 'answers' in result ? result.answers : undefined;
  if (answers && typeof answers === 'object') return Object.values(answers).map((a) => String(a));
  return [...resultText(r.block).matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)].map((m) => m[2] ?? '');
}
