// effects.mts - what the layer-table gate reads and writes outside itself: the transcript, its own rows in the hook-blocks ledger, the marks of a printed table and the environment.
// Reads nothing at load and keeps no state: the payload and its derived values come from the cell (state.mts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ASK_ROW_STEP_MS, ASK_ROW_WAIT_MS, TRANSCRIPT_TAIL } from './constants.mts';
import { layerTableState } from './state.mts';
import { unappliedVoids } from './transcript.mts';

// An id as one file name.
const safeName = (v: unknown) => String(v || '').replace(/[^\w.-]/g, '_');

// One block row in the hook-blocks ledger, so this gate's block RATE is measured like every other guard's - in the data
// root's statistics/ (2.8.0, stack/hooks/layout.mts; this plugin's hooks ship apart from it, so the reader is inline).
// Best-effort; a repo never set up gets none.
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(layerTableState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const blocksFile = () => path.join(path.resolve(process.env.CLAUDE_PROJECT_DIR || layerTableState.payload.cwd || process.cwd(), dataRoot(), 'statistics', 'hook-blocks'),
  `${safeName(layerTableState.payload.session_id || 'nosession')}.jsonl`);
export const appendRow = (row: Record<string, unknown>) => {
  const file = blocksFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), hook: path.basename(layerTableState.ENTRY_FILE), event: layerTableState.EVENT, tool: layerTableState.payload.tool_name || '', ...row }) + '\n');
};
// One probe row per kind and id: a later gate run reads the same transcript again and writes none.
export function probeRow(kind: string, id: string, extra: Record<string, unknown> = {}) {
  if (layerTableState.unsetRepo) return;
  try {
    let have = '';
    try { have = fs.readFileSync(blocksFile(), 'utf8'); } catch { /* none yet */ }
    const seen = have.split('\n').some((l) => { try { const o = JSON.parse(l); return o.kind === kind && o.detail && o.detail.id === id; } catch { return false; } });
    if (!seen) appendRow({ mode: 'probe', kind, detail: { id, ...extra } });
  } catch { /* telemetry is never allowed to break the gate */ }
}
// One probe row for each void Claude Code did not apply.
export const probeUnapplied = (rs: string[]) => { for (const id of unappliedVoids(rs)) probeRow('void-not-applied', id); };

export const readRows = (tail = TRANSCRIPT_TAIL): string[] => {
  const size = fs.statSync(layerTableState.payload.transcript_path).size;
  const start = Math.max(0, size - tail);
  const fd = fs.openSync(layerTableState.payload.transcript_path, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8').split('\n');
  } finally {
    fs.closeSync(fd);
  }
};

/** What stands before the read tail: the rows from the newest marked one (`rows`), that row alone where the rows from it pass `maxRows`,
 *  nothing where no row is marked, and `unfound` where the look back hit its bound of bytes or time first. */
export type Back = { rows: string[] } | { far: string } | { none: true } | { unfound: true };
export function readBack(marked: (line: string) => boolean, tail: number, maxRows: number, maxBytes: number, maxMs: number, chunk: number): Back {
  const file = layerTableState.payload.transcript_path;
  const size = fs.statSync(file).size;
  if (size <= tail) return { none: true };
  const fd = fs.openSync(file, 'r');
  try {
    const until = Date.now() + maxMs;
    let carry = Buffer.alloc(0);
    for (let end = size; end > 0;) {
      if (size - end >= maxBytes || Date.now() > until) return { unfound: true };
      const start = Math.max(0, end - chunk);
      const read = Buffer.alloc(end - start);
      fs.readSync(fd, read, 0, read.length, start);
      const buf = Buffer.concat([read, carry]);
      // The first line of a chunk is partial unless the chunk starts the file: it waits for the chunk before.
      const cut = start === 0 ? -1 : buf.indexOf(10);
      if (start > 0 && cut < 0) { carry = buf; end = start; continue; }
      carry = buf.subarray(0, Math.max(cut, 0));
      const lines = buf.subarray(cut + 1).toString('utf8').split('\n');
      const at = lines.findLastIndex(marked);
      if (at >= 0) {
        const from = start + cut + 1 + Buffer.byteLength(lines.slice(0, at).join('\n')) + (at > 0 ? 1 : 0);
        if (size - from > maxRows) return { far: lines[at] ?? '' };
        const rows = Buffer.alloc(size - from);
        fs.readSync(fd, rows, 0, rows.length, from);
        return { rows: rows.toString('utf8').split('\n') };
      }
      end = start;
    }
    return { none: true };
  } finally {
    fs.closeSync(fd);
  }
}

export const printedPath = (session: string | undefined, id: string) => path.join(os.tmpdir(), `alfred-layer-printed-${safeName(session || 'nosession')}-${safeName(id)}`);
export const wasPrinted = (session: string | undefined, id: string) => { try { return !!id && fs.existsSync(printedPath(session, id)); } catch { return false; } };

// Whether the ask's own row is on disk, waited for as long as ASK_ROW_WAIT_MS (constants.mts says why).
export function ownAskOnDisk() {
  if (!layerTableState.ownId || !layerTableState.payload.transcript_path) return false;
  const needle = `"id":${JSON.stringify(layerTableState.ownId)}`;
  const holds = () => { try { return fs.readFileSync(layerTableState.payload.transcript_path, 'utf8').includes(needle); } catch { return false; } };
  for (const until = Date.now() + ASK_ROW_WAIT_MS; ;) {
    if (holds()) return true;
    if (Date.now() >= until) return false;
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ASK_ROW_STEP_MS); } catch { return false; }
  }
}
