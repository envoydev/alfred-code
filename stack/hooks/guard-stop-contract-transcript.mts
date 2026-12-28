// guard-stop-contract-transcript.mts - the transcript read from its newest row back.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Block, Row } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { ANSWER_RESULT_RE, ASK_TOOL, CLASSIFIER_DENIAL_KIND, CLASSIFIER_DENIAL_RE, CLASSIFIER_TAIL_BYTES, HARNESS_NOTE_RE, PROMPT_TAIL_BYTES, WALK_TAIL_BYTES, WORK_SPAN_MAX } from './guard-stop-contract-rows-constants.mts';
import { isTypedTurn, resultText } from './guard-stop-contract-rows.mts';

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null;

// The rows of a transcript text, newest first. A line that does not parse - the cut first line of a tail among them - is passed over.
function* rowsFromEnd(text: string): Generator<Row> {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let row: unknown;
    try { row = JSON.parse(lines[i] ?? ''); } catch { continue; }
    if (isRow(row)) yield row;
  }
}

// A file's text from byte `from` to its end, or null where `from` is not inside it or the span is past WORK_SPAN_MAX.
export function textSince(file: string, from: number): string | null {
  const size = fs.statSync(file).size;
  if (from >= size || size - from > WORK_SPAN_MAX) return null;
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  return buf.toString('utf8');
}

// Whether the auto mode classifier denied a call in this turn with no ask since. `ownCallId` is the ask under judgement, which does not end the walk.
export function classifierDeniedThisTurn(transcriptPath: string | undefined, ownCallId = '') {
  try {
    if (!transcriptPath) return false;
    for (const row of rowsFromEnd(readTail(transcriptPath, CLASSIFIER_TAIL_BYTES).text)) {
      if (row.isSidechain || !row.message) continue;
      const blocks: Block[] = Array.isArray(row.message.content) ? row.message.content : [];
      if (row.type === 'assistant' && blocks.some((block) => block && block.type === 'tool_use' && block.name === ASK_TOOL && block.id !== ownCallId)) return false;
      if (row.type !== 'user') continue;
      if (isTypedTurn(row)) return false;
      for (const block of blocks) {
        if (!block || block.type !== 'tool_result') continue;
        const body = resultText(block);
        if (block.is_error === true && (row.toolDenialKind === CLASSIFIER_DENIAL_KIND || CLASSIFIER_DENIAL_RE.test(body))) return true;
        if (block.is_error !== true && ANSWER_RESULT_RE.test(body)) return false;
      }
    }
    return false;
  } catch { return false; }
}

// THE WORK-CYCLE SCOPE OF THE AUTO-RUN LOOP GUARD (2026-12-19, D1.5): the id of the newest main-chain assistant tool_use block that is no
// AskUserQuestion, read back from the transcript tail as classifierDeniedThisTurn reads it. An identical ask with no other tool call
// between is a repeat; once work ran, the same ask belongs to a later cycle and is judged fresh. '' for no block, no path or a throw.
export function lastWorkCallId(transcriptPath: string | undefined): string {
  try {
    if (!transcriptPath) return '';
    for (const row of rowsFromEnd(readTail(transcriptPath, CLASSIFIER_TAIL_BYTES).text)) {
      if (row.type !== 'assistant' || row.isSidechain || !row.message) continue;
      const blocks: Block[] = Array.isArray(row.message.content) ? row.message.content : [];
      for (let b = blocks.length - 1; b >= 0; b--) {
        const block = blocks[b];
        if (block && block.type === 'tool_use' && block.name !== ASK_TOOL) return String(block.id || '');
      }
    }
    return '';
  } catch { return ''; }
}

// The prompt that opened this turn, or '' where none is in the read tail.
export function turnPrompt(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return '';
    for (const o of rowsFromEnd(readTail(p, PROMPT_TAIL_BYTES).text)) {
      if (o.type !== 'user' || !o.message || !isTypedTurn(o)) continue;
      const c = o.message.content;
      const t = typeof c === 'string' ? c : (c as Block[]).filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
      if (HARNESS_NOTE_RE.test(t)) continue;
      return t;
    }
  } catch { /* unreadable - no prompt */ }
  return '';
}

// The transcript's rows, NEWEST first, from a 256KB tail widened once to 8MB when the walk has not settled. Each pass
// takes a fresh visitor from `start()`; a visitor returns undefined to keep walking and anything else to answer.
// `bad` answers for a line that does not parse; without it such a line is passed over.
export function walkBack<T>(ctx: StopContractContext, start: () => (o: Row) => T | undefined, fallback: T, bad?: (line: string) => T | undefined): T {
  const p = ctx.payload.transcript_path;
  if (!p) return fallback;
  for (const tailBytes of WALK_TAIL_BYTES) {
    const { text, start: from } = readTail(p, tailBytes);
    const lines = text.split('\n');
    if (from > 0) lines.shift();   // cut mid-row
    const visit = start();
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawRow = lines[i] ?? '';
      if (!rawRow.trim()) continue;
      let o;
      try { o = JSON.parse(rawRow); } catch { const unread = bad?.(rawRow); if (unread !== undefined) return unread; continue; }
      if (!o || typeof o !== 'object') continue;
      const v = visit(o);
      if (v !== undefined) return v;
    }
    if (from === 0) break;
  }
  return fallback;
}

// No transcript to read this turn (none named, or gone): the transcript-backed exemptions cannot see an answer or a pick,
// so the two that have a text form - a `Deferred by you:` line, the resume hand-off - take the close at its word.
export function turnUnread(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return true;
  try { fs.statSync(p); return false; } catch { return true; }
}
