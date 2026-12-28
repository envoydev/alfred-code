// fresh-session-settle.mts - the settle pass over the recorded compact points, idle compaction and the trigger, from fresh-session.mts.
import fs from 'fs';
import path from 'path';
import { BOUNDARY_SLACK_MS, BOUNDARY_WAIT_MS, COMMAND_ROW_RE, COMPACTION_TAIL, COMPACT_FRESH_MS, COMPACT_POINTS_DAYS, DEVICE_NAME_RE, IGNORED_SLACK, LOCAL_OUTPUT_RE, NOTICE_MS, READ_CAP, READ_SLACK, RUN_GAP_MS, SETTLE_BUDGET, UNDECIDED_MS, UNTIED_MS, WINDOW_SHARE } from './fresh-session-constants.mts';
import { transcriptTail, writeJson } from './fresh-session-effects.mts';
import { readWindow } from './fresh-session-scan.mts';
import { freshSessionState } from './fresh-session-state.mts';
import type { IgnoredWindow, Point, Row, TriggerWhy } from './fresh-session-types.mts';
import { compactPointsFile, configuredCompactWindow, readCompactPoints, sessionModelId, sessionStartedAt, tableWindow, tierKeyOf } from './fresh-session-window.mts';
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
    if (over.length) freshSessionState._ignored = { configured: c.n, seen: over.reduce((top, r) => Math.max(top, Number(r.tokens)), -Infinity), source: c.source };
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
const pointKey = (r: Point) => `${r.at}|${r.session}|${r.tokens}`;
// The points not settled yet whose transcript can be read, by that transcript.
function pendingByFile(now: number): Map<string, Point[]> {
  const own = String(freshSessionState.payload.transcript_path || '');
  const sid = String(freshSessionState.payload.session_id || '');
  const byFile: Map<string, Point[]> = new Map();
  for (const r of readCompactPoints()) {
    const at = Date.parse(r.at as string);
    // a Windows device name is no transcript to open (R132): kept, never read
    if (r.settled || !r.session || !prelude.SESSION_ID_RE.test(String(r.session)) || DEVICE_NAME_RE.test(String(r.session)) || !Number.isFinite(at) || !own) continue;
    if (now < at + NOTICE_MS) continue;
    const file = r.session === sid ? own : path.join(path.dirname(own), `${r.session}.jsonl`);
    const rows = byFile.get(file);
    if (rows) rows.push(r); else byFile.set(file, [r]);
  }
  return byFile;
}
// One run per stretch of points under RUN_GAP_MS apart, so the hours between two compactions are never read.
function runsOf(rows: Point[]): Point[][] {
  const runs: Point[][] = [];
  for (const r of rows.slice().sort((a, b) => Date.parse(a.at as string) - Date.parse(b.at as string))) {
    const last = runs[runs.length - 1];
    if (last && Date.parse(r.at as string) - Date.parse((last[last.length - 1] as Point).at as string) <= RUN_GAP_MS) last.push(r); else runs.push([r]);
  }
  return runs;
}
// What a point's window says of it; null waits for the next pass. A row is decided only on what the read reached: a cut
// read decides nothing it stopped short of, and an hour on drops it.
function decisionOf(r: Point, w: ReturnType<typeof readWindow>, mtimeMs: number, now: number): 'drop' | 'settle' | null {
  const at = Date.parse(r.at as string);
  const b = w.boundaries.find((x) => x.trigger === 'auto' && x.at - (Number(x.durationMs) || 0) - BOUNDARY_SLACK_MS <= at && at <= x.at + BOUNDARY_SLACK_MS);
  if (!(w.reachedTo >= (b ? b.at + NOTICE_MS : at + BOUNDARY_WAIT_MS) + READ_SLACK)) return now >= at + UNDECIDED_MS ? 'drop' : null;
  if (!b) return mtimeMs >= at + UNTIED_MS || now >= at + UNDECIDED_MS ? 'drop' : null;
  if (w.notices.some((n) => n >= b.at - 1000 && n <= b.at + NOTICE_MS)) return 'drop';
  return now >= b.at + NOTICE_MS ? 'settle' : null;
}
// The points with the decisions applied: a fresh read, by key, so a point another hook recorded since the pass began survives it.
function applyDecisions(decide: Map<string, string>): { dropped: number, settled: number } {
  const res = { dropped: 0, settled: 0 };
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
  try {
    writeJson(compactPointsFile(true), rows);
    freshSessionState._ignored = undefined;
    freshSessionState._knownWindow = undefined;
  } catch { /* the points stand as they are; the next pass tries again */ }
  return res;
}
export function settleCompactPoints({ now = Date.now(), budgetBytes = SETTLE_BUDGET, capBytes = READ_CAP }: { now?: number, budgetBytes?: number, capBytes?: number } = {}): { dropped: number, settled: number } {
  try {
    const decide: Map<string, string> = new Map();
    let spent = 0;
    for (const [file, rows] of pendingByFile(now)) {
      if (spent >= budgetBytes) break;
      let st: import('fs').Stats | null = null;
      try { st = fs.statSync(file); } catch { /* missing */ }
      if (!st) { for (const r of rows) if (now >= Date.parse(r.at as string) + UNTIED_MS) decide.set(pointKey(r), 'drop'); continue; }
      // a transcript that is no plain file (a directory) waits, decided by nothing: on Windows a directory's size reads 0,
      // so no read fails there and an empty window would drop its rows an hour on (the gate's VM leg, 2026-11-04)
      if (!st.isFile()) continue;
      // one file that cannot be read (a directory, a lock) is skipped alone; the rest of the pass still decides (R131)
      try {
        for (const run of runsOf(rows)) {
          if (spent >= budgetBytes) break;
          // past the first window a read takes only what the budget has left (R130); a window that budget cut short decides
          // nothing - the next pass reads it whole - so a point is never dropped for the budget's sake
          const room = spent ? Math.min(capBytes, budgetBytes - spent) : capBytes;
          const w = readWindow(file, Date.parse((run[0] as Point).at as string) - BOUNDARY_SLACK_MS, Date.parse((run[run.length - 1] as Point).at as string) + BOUNDARY_WAIT_MS, { capBytes: room });
          spent += w.bytes;
          if (w.capped && room < capBytes) break;
          for (const r of run) { const d = decisionOf(r, w, st.mtimeMs, now); if (d) decide.set(pointKey(r), d); }
        }
      } catch { /* this file's rows wait; the next pass tries again */ }
    }
    return decide.size ? applyDecisions(decide) : { dropped: 0, settled: 0 };
  } catch { return { dropped: 0, settled: 0 }; }
}
// --- the idle compaction (2026-10-30) ------------------------------------------------------------
// What a compaction's transcript says about it, from a 4MB tail: the last main-thread reply before it, whether anything
// that could start a model call came since (a typed prompt, a prompt command, a task notification, a tool result - a
// local command or a `!` line cannot), its start and context, and at the boundary the idle notice when already written.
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
  const tail = transcriptTail(COMPACTION_TAIL);
  if (!tail) return null;
  const rows: Row[] = [];
  for (const line of tail.bytes.toString('utf8').split('\n')) {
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
    if (prelude.isIdleNotice(o) && Math.abs(Date.parse(o.timestamp || '') - boundaryAt) <= NOTICE_MS) notice = true;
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
  return seen.length ? seen.reduce((a, b) => Math.min(a, b), Infinity) : null;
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
    at = Math.floor(window * WINDOW_SHARE);
    by = table && window < table ? 'window' : 'capacity';
    n = window;
  }
  // ... and a trigger the harness's MEASURED compaction point sits under is the same unreachable gate: it is held at
  // 90% of the lowest automatic compaction this project recorded for this model. The seeded tier numbers are untouched.
  const seen = at > 0 ? observedCompaction() : null;
  if (seen && at >= seen * WINDOW_SHARE) {
    at = Math.floor(seen * WINDOW_SHARE);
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
