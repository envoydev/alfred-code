// fresh-session-settle.mts - the settle pass over the recorded compact points, idle compaction and the trigger, from fresh-session.mts.
import fs from 'fs';
import path from 'path';
import { freshSessionState } from './fresh-session-state.mts';
import type { IgnoredWindow, Point, Boundary, Row, TriggerWhy } from './fresh-session-types.mts';
import { configuredCompactWindow, sessionModelId, sessionStartedAt, readCompactPoints, compactPointsFile, COMPACT_FRESH_MS, COMPACT_POINTS_DAYS, tableWindow, tierKeyOf } from './fresh-session-window.mts';
import * as prelude from './hook-prelude.mts';
// A configured window the harness did NOT honour (audit 2026-10-20 C10, 5e550082 / 5e550104 / 5e550103): a 350k
// `modelSettings.<model>.autoCompactWindow` in the project's settings.local.json, and three sessions compacted at
// 466.8k-469.7k while the asks quoted 350k. The settings reference does not say which scopes Claude Code reads the key
// from, so no cause is claimed - only the measurement: an automatic compaction this project recorded for the model, more
// than 5% above the configured window, by a session that LAUNCHED after the value was written (the key is read when claude
// launches: a session already running when it was written proves nothing, and nor does one a /clear started, which runs in
// the launch before it - usage audit 2026-11-19, 5e550105: cleared 21 s after the save, it compacted at 967.6k of a 400k
// window; an env window counts this session's own points). Then the key is no window: the asks stop quoting it, and the
// start hook says once that it was not honoured.
const IGNORED_SLACK = 1.05;
export function compactWindowIgnored(): IgnoredWindow | null {
  if (freshSessionState._ignored !== undefined) return freshSessionState._ignored;
  freshSessionState._ignored = null;
  try {
    const c = configuredCompactWindow();
    const id = String(sessionModelId() || '').toLowerCase();
    if (!c || !id) return freshSessionState._ignored;
    const sid = String(freshSessionState.payload.session_id || '');
    // A point written before 928a174a carries no `cleared`, so it cannot tell a launch from a /clear: it is no evidence,
    // and a saved window is never marked not honoured by one (the usage audit's C1a residual, closed 2026-11-19).
    const launched = (r: Point) => c.mtimeMs == null || r.cleared === false;
    const mine = (r: Point) => sid && r.session === sid && (c.mtimeMs == null || (sessionStartedAt() || 0) >= c.mtimeMs) && launched(r);
    const after = (r: Point) => c.mtimeMs != null && Date.parse(r.started || '') >= c.mtimeMs && launched(r);
    const over = truePoints().filter((r) => r.model === id && Number(r.tokens) > c.n * IGNORED_SLACK && (mine(r) || after(r)));
    if (over.length) freshSessionState._ignored = { configured: c.n, seen: Math.max(...over.map((r) => Number(r.tokens))), source: c.source };
  } catch { /* unreadable - the key stands */ }
  return freshSessionState._ignored;
}
export function autoCompactWindow(): number | null {
  const c = configuredCompactWindow();
  return c && !compactWindowIgnored() ? c.n : null;
}
// The points that count. A HELD one - a compaction after a 50-minute gap, so perhaps Claude Code's idle compaction
// (hook-prelude.mts idleByTiming) - counts only once the settle pass found no idle notice after its boundary.
function truePoints(): Point[] {
  if (!freshSessionState._settleRan) { freshSessionState._settleRan = true; settleCompactPoints(); }
  return readCompactPoints().filter((r) => !r.held);
}
// --- the settle pass (2026-10-30): each pending point confirmed against its own transcript ---------
// Once per process. A row with no session, or one that is no id (hook-prelude.mts SESSION_ID_RE), is out of reach: kept,
// counted, never read. Else, read the transcript beside this session's own: missing 10 min on - dropped (untied); not
// 30 s old - wait; its boundary's idle notice - dropped; no boundary while the session went on 10 min, or after an hour -
// dropped (untied); a boundary 30 s past with no notice - settled, a true point. Untied is DROPPED, not kept: a kept one
// can hold a wrong trigger for 30 days, a dropped true one costs until the next real compaction (the seeded tier till then).
const SETTLE_BUDGET = 64 * 1024 * 1024;
const READ_CAP = 32 * 1024 * 1024;
const READ_SLACK = 1200000;
const pointKey = (r: Point) => `${r.at}|${r.session}|${r.tokens}`;
const DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
export function settleCompactPoints({ now = Date.now(), budgetBytes = SETTLE_BUDGET, capBytes = READ_CAP }: { now?: number, budgetBytes?: number, capBytes?: number } = {}): { dropped: number, settled: number } {
  const res = { dropped: 0, settled: 0 };
  try {
    const own = String(freshSessionState.payload.transcript_path || '');
    const sid = String(freshSessionState.payload.session_id || '');
    const byFile: Map<string, Point[]> = new Map();
    for (const r of readCompactPoints()) {
      const at = Date.parse(r.at as string);
      // a Windows device name is no transcript to open (R132): kept, never read
      if (r.settled || !r.session || !prelude.SESSION_ID_RE.test(String(r.session)) || DEVICE_NAME_RE.test(String(r.session)) || !Number.isFinite(at) || !own) continue;
      if (now < at + 30000) continue;
      const file = r.session === sid ? own : path.join(path.dirname(own), `${r.session}.jsonl`);
      if (!byFile.has(file)) byFile.set(file, []);
      (byFile.get(file) as Point[]).push(r);
    }
    const decide: Map<string, string> = new Map();
    let spent = 0;
    for (const [file, rows] of byFile) {
      if (spent >= budgetBytes) break;
      let st: import('fs').Stats | null = null;
      try { st = fs.statSync(file); } catch { /* missing */ }
      if (!st) { for (const r of rows) if (now >= Date.parse(r.at as string) + 600000) decide.set(pointKey(r), 'drop'); continue; }
      // a transcript that is no plain file (a directory) waits, decided by nothing: on Windows a directory's size reads 0,
      // so no read fails there and an empty window would drop its rows an hour on (the gate's VM leg, 2026-11-04)
      if (!st.isFile()) continue;
      // one file that cannot be read (a directory, a lock) is skipped alone; the rest of the pass still decides (R131)
      try {
      // one window per run of rows under 15 min apart, so the hours between two compactions are never read
      const sorted = rows.slice().sort((a, b) => Date.parse(a.at as string) - Date.parse(b.at as string));
      const runs: Point[][] = [];
      for (const r of sorted) {
        const last = runs[runs.length - 1];
        if (last && Date.parse(r.at as string) - Date.parse((last[last.length - 1] as Point).at as string) <= 900000) last.push(r); else runs.push([r]);
      }
      for (const run of runs) {
        if (spent >= budgetBytes) break;
        // past the first window a read takes only what the budget has left (R130); a window that budget cut short decides
        // nothing - the next pass reads it whole - so a point is never dropped for the budget's sake
        const room = spent ? Math.min(capBytes, budgetBytes - spent) : capBytes;
        const w = readWindow(file, Date.parse((run[0] as Point).at as string) - 120000, Date.parse((run[run.length - 1] as Point).at as string) + 750000, { capBytes: room });
        spent += w.bytes;
        if (w.capped && room < capBytes) break;
        // a row is decided only on what the read reached: a cut read decides nothing it stopped short of, and an hour on drops it
        const reached = (t: number) => w.reachedTo >= t + READ_SLACK;
        for (const r of run) {
          const at = Date.parse(r.at as string);
          const b = w.boundaries.find((x) => x.trigger === 'auto' && x.at - (Number(x.durationMs) || 0) - 120000 <= at && at <= x.at + 120000);
          if (!reached(b ? b.at + 30000 : at + 750000)) { if (now >= at + 3600000) decide.set(pointKey(r), 'drop'); continue; }
          if (!b) { if (st.mtimeMs >= at + 600000 || now >= at + 3600000) decide.set(pointKey(r), 'drop'); continue; }
          if (w.notices.some((n) => n >= b.at - 1000 && n <= b.at + 30000)) decide.set(pointKey(r), 'drop');
          else if (now >= b.at + 30000) decide.set(pointKey(r), 'settle');
        }
      }
      } catch { /* this file's rows wait; the next pass tries again */ }
    }
    if (!decide.size) return res;
    // applied to a fresh read, by key: a point another hook recorded since this pass began survives it
    const rows: Point[] = [];
    for (const r of readCompactPoints()) {
      const d = decide.get(pointKey(r));
      if (d === 'drop') { res.dropped++; continue; }
      if (d === 'settle' && !r.settled) {
        const { held, ...rest } = r;
        rows.push({ ...rest, settled: true });
        res.settled++;
        continue;
      }
      rows.push(r);
    }
    if (!res.dropped && !res.settled) return res;
    const out = compactPointsFile(true);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows, null, 1) + '\n');
    fs.renameSync(tmp, out);
    freshSessionState._ignored = undefined;
    freshSessionState._knownWindow = undefined;
  } catch { /* the points stand as they are; the next pass tries again */ }
  return res;
}
// A point's WINDOW of its transcript, never the whole file (real ones run to hundreds of MB): a binary search over 64KB
// blocks by the newest timestamp in each, for the first block 20 min before `fromMs` - the slack over the worst lag a row
// was measured to sit behind the newest before it (14.5 min over the twelve largest transcripts, 2026-10-30) - then one
// forward read until the newest timestamp passes `toMs` + the slack, or `capBytes`. Only boundary and notice lines parse.
// `reachedTo`: the newest timestamp the forward read saw, Infinity once it read to the file's end.
function readWindow(file: string, fromMs: number, toMs: number, { slackMs = READ_SLACK, capBytes = READ_CAP }: { slackMs?: number, capBytes?: number } = {}): { boundaries: Boundary[], notices: number[], bytes: number, reachedTo: number, capped: boolean } {
  const out: { boundaries: Boundary[], notices: number[], bytes: number, reachedTo: number, capped: boolean } = { boundaries: [], notices: [], bytes: 0, reachedTo: NaN, capped: false };
  const TS_RE = /"timestamp"\s*:\s*"([^"]+)"/g;
  const newest = (text: string) => {
    let best = NaN;
    for (const m of text.matchAll(TS_RE)) { const t = Date.parse(m[1] as string); if (Number.isFinite(t) && !(t <= best)) best = t; }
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
// --- the idle compaction (2026-10-30) ------------------------------------------------------------
// What a compaction's transcript says about it, from a 4MB tail: the last main-thread reply before it, whether anything
// that could start a model call came since (a typed prompt, a prompt command, a task notification, a tool result - a
// local command or a `!` line cannot), its start and context, and at the boundary the idle notice when already written.
const COMMAND_ROW_RE = /^\s*<command-(?:name|message)>/;
const LOCAL_OUTPUT_RE = /^\s*<local-command-std(?:out|err)>/;
function rowText(o: Row | null | undefined): string {
  const c = o && o.message && o.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
}
// True when a boundary row's timestamp is within COMPACT_FRESH_MS of now: the boundary of THIS compaction. An older one, or one
// with no usable time, is an earlier compaction's (12c). The one test the facts reader and the compact start share.
export function boundaryFresh(timestamp: unknown, now: number = Date.now()): boolean {
  return now - Date.parse(String(timestamp || '')) <= COMPACT_FRESH_MS;
}
function compactionFacts({ atBoundary = false }: { atBoundary?: boolean } = {}): { lastReplyAt: number, promptSince: boolean, start: number, preTokens: number, boundaryAt: number, notice: boolean } | null {
  const p = String(freshSessionState.payload.transcript_path || '');
  if (!p) return null;
  const size = fs.statSync(p).size;
  const from = Math.max(0, size - 4 * 1024 * 1024);
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(size - from);
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const rows: Row[] = [];
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line) continue;
    try { const o = JSON.parse(line); if (o && typeof o === 'object') rows.push(o); } catch { /* the tail's cut first line */ }
  }
  let b = -1;
  if (atBoundary) {
    for (let i = rows.length - 1; i >= 0 && b < 0; i--) if ((rows[i] as Row).type === 'system' && (rows[i] as Row).subtype === 'compact_boundary') b = i;
    if (b < 0) return null;
  }
  const before = b < 0 ? rows : rows.slice(0, b);
  let reply = -1;
  for (let i = before.length - 1; i >= 0 && reply < 0; i--) {
    const o = before[i] as Row;
    if (o.type === 'assistant' && !o.isSidechain && o.message && o.message.model !== '<synthetic>') reply = i;
  }
  // a command row is a prompt command unless a local command's output row follows it
  let promptSince = false;
  let command = false;
  for (const o of before.slice(reply + 1)) {
    if (o.type !== 'user') continue;
    if (prelude.localOnlyRow(o)) { if (LOCAL_OUTPUT_RE.test(rowText(o))) command = false; continue; }
    if (COMMAND_ROW_RE.test(rowText(o))) { command = true; continue; }
    promptSince = true;
    break;
  }
  if (command) promptSince = true;
  const lastReplyAt = reply < 0 ? NaN : Date.parse((before[reply] as Row).timestamp || '');
  if (!atBoundary) return { lastReplyAt, promptSince, start: Date.now(), preTokens: NaN, boundaryAt: NaN, notice: false };
  const meta = (rows[b] as Row).compactMetadata || {};
  const boundaryAt = Date.parse((rows[b] as Row).timestamp || '');
  if (!boundaryFresh((rows[b] as Row).timestamp)) return null;   // 12c: an earlier compaction's boundary, or no time on it
  const duration = Number(meta.durationMs);
  let notice = false;
  for (const o of rows.slice(b + 1)) {
    if (o.type === 'system' && o.subtype === 'compact_boundary') break;
    if (prelude.isIdleNotice(o) && Math.abs(Date.parse(o.timestamp || '') - boundaryAt) <= 30000) notice = true;
  }
  return { lastReplyAt, promptSince, start: boundaryAt - (Number.isFinite(duration) ? duration : 0), preTokens: Number(meta.preTokens), boundaryAt, notice };
}
// The verdict on this session's compaction: `idle` - the notice, else the timing (hook-prelude.mts idleByTiming); `held`
// - `idle`, or a gap of 50 minutes or more whatever came since and whatever the tokens (PreCompact's count is the last
// reply's input side, 1-5k under the boundary's preTokens, so a floor test there lets an idle one through). A reader that
// fails answers neither, and the point is recorded as before.
export function idleCompaction({ atBoundary = false, preTokens }: { atBoundary?: boolean, preTokens?: unknown } = {}): { idle: boolean, held: boolean } {
  try {
    const f = compactionFacts({ atBoundary });
    if (!f) return { idle: false, held: false };
    const gapMs = f.start - f.lastReplyAt;
    const idle = f.notice || prelude.idleByTiming({ gapMs, promptSince: f.promptSince, preTokens: atBoundary ? f.preTokens : Number(preTokens),
      floor: prelude.idleFloor(process.env) });
    // A last reply with no time (or none) is an unknown gap - maybe idle: never CALLED idle, but held so the settle pass
    // decides it from the transcript (R133).
    return { idle: !!idle, held: !!idle || !Number.isFinite(gapMs) || gapMs >= prelude.IDLE_GAP_MS };
  } catch { return { idle: false, held: false }; }
}
function observedCompaction(): number | null {
  const id = String(sessionModelId() || '').toLowerCase();
  if (!id) return null;
  const cut = Date.now() - COMPACT_POINTS_DAYS * 86400000;
  const seen = truePoints().filter((r) => r.model === id && Date.parse(r.at as string) >= cut).map((r) => Number(r.tokens));
  return seen.length ? Math.min(...seen) : null;
}
export function knownWindow(): number | null {
  if (freshSessionState._knownWindow === undefined) {
    const table = tableWindow();
    const acw = autoCompactWindow();
    freshSessionState._knownWindow = acw && (!table || acw < table) ? acw : table;
  }
  return freshSessionState._knownWindow;
}
// The trigger this session is judged against: the tier of the model's own capacity (tierKeyOf), else - no known
// capacity, one under 200K - ALFRED_CODE_CONTEXT_WINDOW_DEFAULT itself, so the offer always has a number behind it.
export function ctxThreshold(): number | null {
  return ctxThresholdWhy().at;
}
// The trigger and WHY it sits where it does (2026-11-10, the user's report: a banner said 329k on a 1M model and nothing
// said why it was not the 400k tier): { at, tierAt, tiered, by: 'window' | 'capacity' | 'compaction' | null, n }.
export function ctxThresholdWhy(): TriggerWhy {
  const window = knownWindow();
  const table = tableWindow();
  // The TIER is the model's own capacity, its table row - an auto-compact window only lowers the room the trigger must
  // fit in (the clamp below). Tiering by the lowered window put a 1M model under a 400k compaction window on another
  // tier's trigger (2026-10-14).
  const tier = tierKeyOf(table);
  const tierAt = tier ? freshSessionState.FRESH_AT[tier] : freshSessionState.DEFAULT_AT;
  let at = tierAt;
  let by: string | null = null;
  let n: number | null = null;
  // A trigger at or above the window it applies to can never be reached, and a gate that cannot
  // fire is the gate not existing. Honour the number that was set up to the point it goes
  // unreachable, then clamp it back inside the window.
  if (at > 0 && window && at >= window) {
    at = Math.floor(window * 0.9);
    by = table && window < table ? 'window' : 'capacity';
    n = window;
  }
  // ... and a trigger the harness's MEASURED compaction point sits under is the same unreachable gate: it is held at
  // 90% of the lowest automatic compaction this project recorded for this model. The seeded tier numbers are untouched.
  const seen = at > 0 ? observedCompaction() : null;
  if (seen && at >= seen * 0.9) {
    at = Math.floor(seen * 0.9);
    by = 'compaction';
    n = seen;
  }
  return { at: at > 0 ? at : null, tierAt, tiered: !!tier, by, n };   // at null = this trigger's offer is switched off
}
// What lowered the trigger, in words, or '' when nothing did: 'the 400k tier, lowered by this project's auto-compact
// window of 366k'. triggerText puts it after the number: '329k (the 400k tier, ...)'.
export function triggerReason(why: TriggerWhy | null | undefined): string {
  if (!why || !why.by || !why.at) return '';
  const k = (x: number) => `${Math.round(x / 1000)}k`;
  const base = why.tiered ? `the ${k(why.tierAt)} tier` : `the ${k(why.tierAt)} default`;
  return why.by === 'window' ? `${base}, lowered by this project's auto-compact window of ${k(why.n as number)}`
    : why.by === 'compaction' ? `${base}, lowered by the lowest compaction this project recorded, ~${k(why.n as number)}`
      : `${base}, lowered to fit the model's ${k(why.n as number)} context window`;
}
export function triggerText(why: TriggerWhy | null | undefined): string {
  if (!why || !why.at) return '';
  const reason = triggerReason(why);
  return `${Math.round(why.at / 1000)}k${reason ? ` (${reason})` : ''}`;
}
