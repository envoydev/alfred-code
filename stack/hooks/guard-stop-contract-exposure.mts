// guard-stop-contract-exposure.mts - the credential scan of the transcript: the shapes the model was sent, the rotation asks and their answers.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Exposure, ScanInto, ScanState } from './guard-stop-contract-types.mts';
import { isRotateBlock, requestRecord, visibleRow } from './guard-stop-contract-credentials.mts';
import { ANY_ANSWER_RE, ROTATE_ANSWER_RE, SCAN_COLD_BYTES } from './guard-stop-contract-credentials-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { logDir, sessionName } from './guard-stop-contract-state.mts';
import { hookBlocksFile } from './guard-stop-contract-ledger.mts';

/** the shape of the kept scan: a file of another version is read as absent */
const SCAN_VERSION = 3;

function scanStateFile(ctx: StopContractContext, p: string) {
  const tag = crypto.createHash('sha1').update(p).digest('hex').slice(0, 8);
  return path.join(logDir(ctx), `guard-stop-scan-${sessionName(ctx.payload).slice(-80)}-${tag}.json`);
}

// One row's effect on the four positions: a rotate-ask block, an answer after one (or naming rotation), a shape.
function scanRow(ctx: StopContractContext, line: string, n: number, into: ScanInto) {
  if (requestRecord(line)) return;
  if (isRotateBlock(line)) into.block = n;
  if (ROTATE_ANSWER_RE.test(line) || (into.block >= 0 && ANY_ANSWER_RE.test(line))) into.answer = n;
  if (!ctx.SECRET_SHAPE.test(line)) return;
  const seen = visibleRow(line);
  if (!exposedShape(ctx, seen)) return;
  into.any = n;
  // USER-role rows: both the tool_results the model's own reads returned, and the user's own typed or pasted text. The
  // assistant's own text is judged separately, by ROTATE_RE.
  if (seen.includes('"tool_result"') || /"type"\s*:\s*"user"/.test(seen)) into.user = { at: n, key: crypto.createHash('sha1').update(line).digest('hex').slice(0, 16), id: (/"tool_use_id"\s*:\s*"([\w-]{1,128})"/.exec(line) || [])[1] || null };
}

const parsesRow = (line: string): boolean => { try { const row: unknown = JSON.parse(line); return !!row && typeof row === 'object'; } catch { return false; } };

// 'Nothing found' and 'cannot be read' give the same positions, so the result says how far to trust them: `read` - the
// whole file was scanned from byte 0, this run or before, and held a row; `seen` - a shape was in it at any scan, one a
// shortened or replaced file no longer holds included.
export function credentialScan(ctx: StopContractContext): ScanInto & { read: boolean, seen: boolean } {
  if (ctx.SCAN) return ctx.SCAN;
  const empty: ScanInto = { user: null, any: -1, block: -1, answer: -1 };
  const p = ctx.payload.transcript_path;
  if (!p) return (ctx.SCAN = { ...empty, read: false, seen: false });
  let seen = false;
  try {
    const st = fs.statSync(p);
    const file = scanStateFile(ctx, p);
    const bytes = (from: number, to: number) => {
      const b = Buffer.alloc(to - from);
      const fd = fs.openSync(p, 'r');
      try { if (fs.readSync(fd, b, 0, b.length, from) !== b.length) throw new Error('the transcript was read in part'); } finally { fs.closeSync(fd); }
      return b;
    };
    // the last bytes before the read point: a file rewritten in place and longer no longer holds them there
    const tailAt = (end: number) => bytes(Math.max(0, end - 64), end).toString('base64');
    let state: ScanState | null = null;
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'));
      seen = !!o && o.path === p && (o.seen === true || o.any >= 0);
      if (o && o.v === SCAN_VERSION && o.path === p && o.ino === st.ino && Number.isInteger(o.scanned) && o.scanned <= st.size && Number.isInteger(o.lines) && o.tail === tailAt(o.scanned)) state = o;
    } catch { /* absent or torn: a cold scan */ }
    if (!state) {
      const from = Math.max(0, st.size - SCAN_COLD_BYTES);
      state = { v: SCAN_VERSION, path: p, ino: st.ino, scanned: from, tail: '', lines: 0, whole: from === 0, parsed: false, seen, ...empty };
    }
    const buf = bytes(state.scanned, st.size);
    const cut = buf.lastIndexOf(10) + 1;
    const done = cut ? buf.toString('utf8', 0, cut).split('\n') : [];
    done.pop();   // the empty string after the last newline
    done.forEach((line, i) => scanRow(ctx, line, state.lines + i, state));
    state.parsed ||= done.some(parsesRow);
    state.seen ||= state.any >= 0;
    state.lines += done.length;
    state.scanned += cut;
    state.tail = tailAt(state.scanned);
    try { const tmp = `${file}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file); } catch { /* the next run scans cold */ }
    const result = { user: state.user, any: state.any, block: state.block, answer: state.answer, read: state.whole && state.parsed, seen: state.seen };
    if (cut < buf.length) scanRow(ctx, buf.toString('utf8', cut), state.lines, result);
    result.seen ||= result.any >= 0;
    return (ctx.SCAN = result);
  } catch {
    return (ctx.SCAN = { ...empty, read: false, seen });
  }
}

// A token inside a link that states an hour of life or less (hook-prelude.mts shortLivedLinks - a Jira media `?token=`, an S3
// presigned URL) is that link's own capability and expires by itself, so it is blanked before the shape test: rotating it is no
// answer to anything.
const exposedShape = (ctx: StopContractContext, row: string) => ctx.SECRET_SHAPE.test(ctx.withoutShortLived(row));

// The newest row that put a credential shape in front of the model, as `{ at, key, id }`, or null.
export const secretExposure = (ctx: StopContractContext) => credentialScan(ctx).user;

export const secretInSession = (ctx: StopContractContext) => secretExposure(ctx) !== null;

// The CONSENT to a value being in this transcript is the secret guard's own ask (swap 1, ruling 10): its hook-blocks
// row with `decision: 'ask'` (an older release wrote `mode: 'ask'`) and the exposure's call id says the host was asked about that Read, and the tool result in the
// transcript says the user allowed it - such a shape is not re-asked for rotation every turn. The ledger is a file the
// model can write: a forged row skips one rotation ask and nothing more. No receipt is read any more.
export function askedExposure(ctx: StopContractContext, row: Exposure | null | undefined) {
  if (!row || !row.id) return false;
  const askedId = row.id;
  try {
    const rows = fs.readFileSync(hookBlocksFile(ctx), 'utf8').split('\n');
    return rows.some((line) => {
      if (!line.includes(askedId)) return false;
      try { const r = JSON.parse(line); return r.hook === 'guard-secret-value.js' && r.tool === 'Read' && (r.decision === 'ask' || r.mode === 'ask') && r.tool_use_id === askedId; } catch { return false; }
    });
  } catch {
    return false; // no ledger - no consent recorded
  }
}

export function rotateAskAnswered(ctx: StopContractContext) {
  const { answer, any } = credentialScan(ctx);
  return answer >= 0 && answer > any;
}
