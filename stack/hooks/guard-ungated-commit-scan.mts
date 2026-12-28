// guard-ungated-commit-scan.mts - the session's transcript, read once per call: which skills and reviews ran, the ask labels and answers, the user's own turns.
// The rows are read by guard-ungated-commit-scan-rows.mts; which review counted is settled by guard-ungated-commit-scan-settle.mts.
// What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { Scan, TranscriptReading } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { TRANSCRIPT_SCAN_MAX } from './guard-ungated-commit-constants.mts';
import { PLACES_PER_ROW, READ_CHUNK } from './guard-ungated-commit-gate-constants.mts';
import { readRow } from './guard-ungated-commit-scan-rows.mts';
import { settleReviews } from './guard-ungated-commit-scan-settle.mts';

// ran: the bare name of every skill run - the model's Skill call or the user's typed slash command; reviews: when each
// review started (ms); reviewSeat: a verifier or reviewer seat reported; codeReviews: when each review of the CODE
// started (the plan review left out) and what it covered (null: the whole change); answers: each AskUserQuestion
// answer, its labels and when it landed; done: the tool_use ids of the review calls that counted; typedDone: when each
// typed review that counted started.
const emptyScan = (): Scan => ({ ran: new Set(), labels: new Set(), typed: [], typedRaw: [], reviews: [], reviewSeat: false, codeReviews: [], answers: [], refused: new Set(),
  done: new Set(), typedDone: [], unprovenFindings: [], unprovenAt: [], elsewhere: new Set(), asks: new Set() });

// What the transcript holds, for the checks that need it. With no transcript nothing is found; one that cannot be read to its end gives what was read.
export function transcriptScan(ctx: UngatedCommitContext): Scan {
  if (ctx._scan) return ctx._scan;
  ctx._scan = emptyScan();
  const file = ctx.payload.transcript_path;
  if (!file) return ctx._scan;
  const reading: TranscriptReading = { calls: [], proofs: [], seatIds: new Set(), seatDone: new Set(), agentAt: new Map(), agentDoneAt: new Map(), receiptPending: new Map(), receiptCalls: [], asks: new Map() };
  let rowNo = 0;
  try { eachLine(file, (line) => readRow(ctx, reading, line, ++rowNo * PLACES_PER_ROW)); } catch { /* unreadable: nothing more collected */ }
  settleReviews(ctx, reading);
  return ctx._scan;
}

// Every line of the file's newest TRANSCRIPT_SCAN_MAX bytes, in order. The first line of a cut-in read is a torn row and is dropped, however many chunks it fills.
// The decoder holds a character that two chunks share until its last byte is read.
function eachLine(file: string, onLine: (line: string) => void): void {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    let pos = Math.max(0, size - TRANSCRIPT_SCAN_MAX);
    let torn = pos > 0;
    let carry = '';
    const buf = Buffer.alloc(READ_CHUNK);
    const decoder = new StringDecoder('utf8');
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(READ_CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const lines = decoder.write(buf.subarray(0, n)).split('\n');
      if (torn) {
        if (lines.length === 1) continue;
        lines.shift();
        torn = false;
      }
      lines[0] = carry + (lines[0] ?? '');
      carry = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    }
    carry += decoder.end();
    if (carry) onLine(carry);
  } finally {
    try { fs.closeSync(fd); } catch { /* closed */ }
  }
}
