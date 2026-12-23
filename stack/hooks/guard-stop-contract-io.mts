// guard-stop-contract-io.mts - the module-level helpers of guard-stop-contract-command.mts: the auto-line check, the transcript tail reader and the error readers.
// A part of it; the command file re-exports unrecordedAutoLines. It loads once beside the command file.
import fs from 'node:fs';
import type { AskQ, ToolInput } from './guard-stop-contract-types.mts';
/** the code of an error value, or undefined where it carries none */
export const codeOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined);
// C16 (session audit 2026-11-27, N01): a close that logs `auto: <question> -> <choice>` says auto-run answered an ask. One line is
// one answer, and one auto-answer ledger row holds a whole ask, so the lines are counted against the ENTRIES of each row's
// `detail.answers`. A fenced span is a quoted template, never a line of the close. The one reply-line pattern of this hook.
export const AUTO_LINE_RE = /^[ \t]*(?:[-*+][ \t]+)?\**auto\**[ \t]*:[^\n]*->/gim;
export const AUTO_LINE_FENCE_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?(?:\1|$)/g;
export const AUTO_LINE_NOTE = 'The close lists an `auto:` answer that the hook ledger does not hold: no auto-run answer is on record for this - say what really happened.';
// True when the reply's `auto:` lines outnumber the answers the auto-answer rows hold (rows are ledger rows, any kind). An auto-ask-decided row
// holds one entry per question the run was told to decide itself (D1.1), so its `auto:` lines are on record too.
export function unrecordedAutoLines(reply: unknown, rows: unknown): boolean {
  const lines = (String(reply || '').replace(AUTO_LINE_FENCE_RE, '\n').match(AUTO_LINE_RE) || []).length;
  if (!lines) return false;
  const recorded = (Array.isArray(rows) ? rows : []).reduce((sum, row) => {
    const answers = row && row.kind === 'auto-answer' && row.detail && row.detail.answers;
    const decided = row && row.kind === 'auto-ask-decided' && row.detail && Array.isArray(row.detail.questions) ? row.detail.questions.length : 0;
    return sum + (answers && typeof answers === 'object' ? Object.keys(answers).length : 0) + decided;
  }, 0);
  return lines > recorded;
}
export const messageOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'message' in err ? err.message : undefined);
export const askQuestionsOf = (input: ToolInput | null | undefined): Array<AskQ | null> => ((input || {}).questions || []) as Array<AskQ | null>;
// The last `tailBytes` of a file as text, and the offset the text starts at; the descriptor is closed on every path.
export function readTail(file: string, tailBytes: number): { text: string, start: number } {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - tailBytes);
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return { text: buf.toString('utf8'), start };
}
