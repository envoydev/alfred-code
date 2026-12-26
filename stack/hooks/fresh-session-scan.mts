// fresh-session-scan.mts - the reads of a transcript too long to take whole: its first reply, and the window around a compact point.
import fs from 'node:fs';
import { FLOOR_CHUNK, FLOOR_READ_MAX, READ_CAP, READ_SLACK } from './fresh-session-constants.mts';
import type { Boundary } from './fresh-session-types.mts';
import * as prelude from './hook-prelude.mts';

// The first line of a file `find` takes, read forward in chunks: lines split on the newline byte, the bytes past a chunk's
// last one carried into the next, so a line - and a multibyte character on the cut - is decoded whole. Null where no line is
// taken within FLOOR_READ_MAX or the file cannot be read.
export function firstInFile<T>(file: string, find: (line: string) => T | null): T | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(FLOOR_CHUNK);
    let carry = Buffer.alloc(0);
    let pos = 0;
    let eof = false;
    while (pos < FLOOR_READ_MAX) {
      const n = fs.readSync(fd, buf, 0, Math.min(FLOOR_CHUNK, FLOOR_READ_MAX - pos), pos);
      if (n <= 0) { eof = true; break; }
      pos += n;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      let start = 0;
      for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, start)) {
        const hit = find(data.toString('utf8', start, nl));
        start = nl + 1;
        if (hit) return hit;
      }
      carry = Buffer.from(data.subarray(start));
    }
    // a last line with no newline is whole only at the end of the file
    return eof && carry.length ? find(carry.toString('utf8')) : null;
  } catch { return null; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
  }
}

type WindowRead = { boundaries: Boundary[], notices: number[], bytes: number, reachedTo: number, capped: boolean };
// A point's WINDOW of its transcript, never the whole file (real ones run to hundreds of MB): a binary search over 64KB
// blocks by the newest timestamp in each, for the first block 20 min before `fromMs` - the slack over the worst lag a row
// was measured to sit behind the newest before it (14.5 min over the twelve largest transcripts, 2026-10-30) - then one
// forward read until the newest timestamp passes `toMs` + the slack, or `capBytes`. Only boundary and notice lines parse.
// `reachedTo`: the newest timestamp the forward read saw, Infinity once it read to the file's end.
export function readWindow(file: string, fromMs: number, toMs: number, { slackMs = READ_SLACK, capBytes = READ_CAP }: { slackMs?: number, capBytes?: number } = {}): WindowRead {
  const out: WindowRead = { boundaries: [], notices: [], bytes: 0, reachedTo: NaN, capped: false };
  const newest = (text: string) => {
    let best = NaN;
    for (const m of text.matchAll(/"timestamp"\s*:\s*"([^"]+)"/g)) { const t = Date.parse(m[1] as string); if (Number.isFinite(t) && !(t <= best)) best = t; }
    return best;
  };
  const take = (line: string) => {
    if (!line.includes('"compact_boundary"') && !line.includes('Compacted ')) return;   // either notice spelling (hook-prelude.mts)
    let o;
    try { o = JSON.parse(line); } catch { return; }   // a garbage line, or one still being written
    const at = Date.parse((o && o.timestamp) || '');
    if (!Number.isFinite(at)) return;
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      const m = o.compactMetadata || {};
      out.boundaries.push({ at, durationMs: Number(m.durationMs), preTokens: Number(m.preTokens), trigger: m.trigger });
    } else if (prelude.isIdleNotice(o)) out.notices.push(at);
  };
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const BLOCK = 64 * 1024;
    const probe = Buffer.alloc(BLOCK);
    // the newest timestamp from block `i` on, reading up to 16 blocks past a stretch with none (one huge row)
    const stamp = (k: number) => {
      const n = fs.readSync(fd, probe, 0, BLOCK, k * BLOCK);
      out.bytes += n;
      return newest(probe.toString('utf8', 0, n));
    };
    // ... and with none ahead (a row of over 1 MB whose timestamp ends it), the nearest one behind stands for the block
    const blockAt = (i: number) => {
      for (let k = i; k < i + 16 && k * BLOCK < size; k++) { const t = stamp(k); if (Number.isFinite(t)) return t; }
      for (let k = i - 1; k >= 0 && k > i - 16; k--) { const t = stamp(k); if (Number.isFinite(t)) return t; }
      return NaN;
    };
    let lo = 0;
    let hi = Math.ceil(size / BLOCK);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const t = blockAt(mid);
      if (!Number.isFinite(t) || t >= fromMs - slackMs) hi = mid; else lo = mid + 1;
    }
    let pos = Math.max(0, lo - 1) * BLOCK;
    const first = pos;
    const chunk = Buffer.alloc(1024 * 1024);
    let rest = '';
    let seen = NaN;
    let read = 0;
    while (pos < size && read < capBytes && !(seen >= toMs + slackMs)) {
      // never past the cap: a caller's budget is a number of bytes, not of chunks (R130)
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, capBytes - read), pos);
      if (n <= 0) break;
      pos += n;
      read += n;
      out.bytes += n;
      const lines = (rest + chunk.toString('utf8', 0, n)).split('\n');
      rest = lines.pop() as string;
      if (first > 0 && read === n) lines.shift();   // the block's cut first line
      for (const line of lines) {
        const t = newest(line);
        if (Number.isFinite(t) && !(t <= seen)) seen = t;
        take(line);
      }
    }
    if (rest) take(rest);   // the file's last line, with no newline after it yet
    out.reachedTo = pos >= size ? Infinity : seen;
    out.capped = pos < size && read >= capBytes && !(seen >= toMs + slackMs);
  } finally { fs.closeSync(fd); }
  return out;
}
