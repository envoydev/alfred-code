// the join of the hook log to the tool calls.

import { DENIAL_JOIN_MS } from './constants.mts';
import type { AgentStats, BlockLedger, CallRef, Dict, JoinLog, JoinMain, JoinRow, Stats, ToolStat } from './types.mts';

export function joinUnattributedDenials(main: Stats, blockLedger: BlockLedger | null | undefined) {
  const stamps = (main.unattributedDenials || []).map((t) => Date.parse(t)).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  const rows = ((blockLedger && blockLedger.rowTs) || []).slice().sort((a, b) => a.ts - b.ts);
  const used = new Set<number>();
  const joined: Dict<number> = {};
  let matched = 0;
  let worst = 0;
  for (const at of stamps) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < rows.length; i++) {
      if (used.has(i)) continue;
      const d = Math.abs((rows[i]?.ts ?? 0) - at);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0 || bestD > DENIAL_JOIN_MS) continue;
    used.add(best);
    matched += 1;
    if (bestD > worst) worst = bestD;
    const bestHook = rows[best]?.hook ?? '';
    joined[bestHook] = (joined[bestHook] || 0) + 1;
  }
  return { total: stamps.length, matched, joined, worstMs: worst };
}
export function hookJoinStats(main: JoinMain, agents: AgentStats[], hookLog: JoinLog, tools: Dict<Pick<ToolStat, 'calls'> & Partial<ToolStat>>) {
  const trTools = Object.values(tools).reduce((n, t) => n + t.calls, 0);
  if (!hookLog.firstTs || !hookLog.lastTs) return { trTools, coverage: null };
  // Compare only calls inside the ledger's own window: a ledger wired mid-session
  // (instrumentation installed during the run) legitimately misses everything before
  // its first row - measured at 67 of an 80-row "gap" in a real install session.
  // A 35-58ms hook latency is NOT a coverage gap: comparing raw timestamps put the ledger row a
  // few ms outside the transcript's own window and printed '1 call outside the window' plus a FALSE
  // 'wired mid-session' line over 62/62 and 194/194 real coverage, across 16 bundles. Widen the
  // window by the hook's own latency budget before comparing.
  // Both sides are ISO STRINGS. `firstTs - HOOK_LATENCY_MS` on a string is NaN and every `>=`
  // against NaN is false, so inWin was 0 for every session that had a ledger at all - the report
  // printed '0% of tool calls are inside the ledger window' plus the very 'wired mid-session' line
  // the latency budget above was added to remove. Re-derived by hand across the audited corpus, the
  // true coverage of those same sessions runs 8/8, 10/10, 12/12, 25/25, 50/51 and 65/66. Parse to
  // epoch milliseconds on BOTH sides before any arithmetic.
  // 250ms was the first guess and it was too tight: the hook latencies measured in the audit
  // corpus ran 183/190/213/259/300/331/333/497ms, so HALF of them fell outside the budget and the
  // call they belong to read as out-of-window - which prints the false 'ledger wired mid-session'
  // line this budget exists to remove. 750 clears the measured maximum with room; the window is a
  // tolerance for one hook's own spawn time, not a semantic boundary, so widening it cannot pull
  // in a call from a different phase of the session.
  // Do NOT widen it further. A row written before the ledger gained `tool_use_id` joins by tool name +
  // timestamp, and every extra millisecond buys matches that are guesses; a late row is joined only by the
  // detail it names, inside its own call's span (pass 3 below). A call none of the three passes can match is
  // reported UNJOINED - a wrong join reads as evidence, an unjoined call reads as what it is.
  const HOOK_LATENCY_MS = 750;
  const ms = (ts: string | number): number => (typeof ts === 'number' ? ts : Date.parse(ts));
  const firstMs = ms(hookLog.firstTs);
  const lastMs = ms(hookLog.lastTs);
  const allTs = [main, ...agents.map((a) => a.stats)].flatMap((src) => src.toolCallTs || []);
  // Anchor coverage to the ACTIVE window (after a mid-file /clear) - the raw span counted a
  // dead 23h50m gap as uncovered session time, reporting ~6% coverage for a ~96%-covered
  // 89-minute work window (measured).
  const sessStart = main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs ? main.clearTs : main.firstTs;
  const sessSpan = sessStart && main.lastTs ? Date.parse(main.lastTs) - Date.parse(sessStart) : 0;
  const covSpan = Math.max(0, Math.min(Date.parse(main.lastTs || hookLog.lastTs), Date.parse(hookLog.lastTs)) - Math.max(Date.parse(sessStart || hookLog.firstTs), Date.parse(hookLog.firstTs)));
  const pct = sessSpan > 0 ? Math.round((100 * covSpan) / sessSpan) : 100;
  // A quiet tail (zero calls after the ledger's last row) and a real coverage gap read the
  // same in percentages - count the tail's calls so the report can tell them apart
  // (measured: an idle 38%-of-session tail with 0 tool calls was reported as unlogged activity).
  // Per-side join. A call the harness rejects before PreToolUse leaves no ledger row, and a ledger
  // row can have no transcript call (an ask the transcript never wrote) - a count-based 'unmatched'
  // cancels the two into a false 40 vs 40 (measured). Match each in-window call to the nearest
  // unused row of the same tool within the latency budget and list the leftovers on each side.
  // (a stats object with stamps and no call index - an older dump - still counts its calls by stamp)
  const allCalls: CallRef[] = [main, ...agents.map((a) => a.stats)].flatMap((src): CallRef[] => ((src.toolCallIdx || []).length ? src.toolCallIdx || [] : (src.toolCallTs || []).map((ts) => ({ ts }))));
  const rowsIdx: JoinRow[] = (hookLog.rowsIdx || []).map((r) => ({ ts: r.ts, tool: r.tool, id: r.id || null, detail: r.detail || null, ms: ms(r.ts), used: false }));
  const unmatchedCalls: { ts: string; tool: string | undefined; ambiguous: boolean; cause: string | null }[] = [];
  let matchedCalls = 0;
  let ambiguousCalls = 0;
  // Pass 1 - the call's own id, which a row written since the ledger gained `tool_use_id` carries: exact, whatever the
  // lag (audit 2026-10-10 C07: a batched message's calls run after it finishes streaming, up to 12s past their stamps).
  const byId = new Map(rowsIdx.filter((r) => r.id).map((r): [string | null, JoinRow] => [r.id, r]));
  const joinedById = new Set<CallRef>();
  for (const c of allCalls) {
    const r = c.id ? byId.get(c.id) : null;
    if (r && !r.used && r.tool === c.tool) { r.used = true; joinedById.add(c); }
  }
  const matchedById = joinedById.size;
  const otherDetail = (c: CallRef, r: JoinRow): boolean => !!(c.detail && r.detail && c.detail !== r.detail && !/redacted/.test(`${c.detail}${r.detail}`));
  const timeLeft: { c: CallRef; ambiguous: boolean }[] = [];
  const joinedByTime = new Set<CallRef>();
  for (const c of allCalls) {
    if (joinedById.has(c)) continue;
    const t = ms(c.ts);
    // In the window when the call's run - its stamp to its result, where PreToolUse fires - meets the ledger's.
    const runEnd = c.resultTs ? Math.max(t, ms(c.resultTs)) : t;
    if (!(runEnd >= firstMs - HOOK_LATENCY_MS && t <= lastMs + HOOK_LATENCY_MS)) continue;
    let best: { r: JoinRow; d: number } | null = null;
    let runnerUp: { r: JoinRow; d: number } | null = null;
    for (const r of rowsIdx) {
      if (r.used || r.tool !== c.tool) continue;
      // A row naming another file or description is another call, however close in time (5e550059: four Edits of one
      // batch took each other's rows by nearest stamp). A masked detail may be spelled apart, so it never excludes.
      if (otherDetail(c, r)) continue;
      const d = Math.abs(r.ms - t);
      if (d > HOOK_LATENCY_MS) continue;
      if (!best || d < best.d) { runnerUp = best; best = { r, d }; }
      else if (!runnerUp || d < runnerUp.d) runnerUp = { r, d };
    }
    // Two rows of the same tool within 100ms of each other cannot be told apart by time, and the
    // rows carry no tool_use_id to break the tie - so neither is joined.
    const ambiguous = best && runnerUp && Math.abs(runnerUp.d - best.d) <= 100;
    if (best && !ambiguous) { best.r.used = true; matchedCalls += 1; joinedByTime.add(c); } else timeLeft.push({ c, ambiguous: !!ambiguous });
  }
  // Pass 3 - an older row (no id) the time budget missed: the same tool naming the same detail (the Bash description, the
  // file's basename, the skill), written between the call and its result - PreToolUse fires in that span, however late a
  // batched call runs. Calls take rows in order, so two Edits of one file pair first with first (5e550030: 'Check for
  // legacy capabilities rule files' 869ms late read as an UNJOINED call plus an orphan row naming that same text).
  let matchedByDetail = 0;
  // A call whose own instrumentation hook the harness cancelled has no row because the hook never wrote one - name that
  // cause, which the transcript records, instead of leaving only the 'rejected before PreToolUse' guess.
  const cancels: Dict<{ hook: string; ms: number | null; timedOut: boolean }[]> = {};
  for (const src of [main, ...agents.map((a) => a.stats)]) Object.assign(cancels, src.hookCancelsByCall || {});
  const causeOf = (c: CallRef): string | null => {
    const x = c.id && (cancels[c.id] || []).find((k) => k.hook === 'instrument-tool-usage.js');
    return x ? `its instrumentation hook was cancelled${x.timedOut ? ' at its timeout' : ''}${x.ms ? ` after ${(x.ms / 1000).toFixed(1)}s` : ''} - no row was written` : null;
  };
  const spanOf = (c: CallRef): [number, number] => [ms(c.ts) - HOOK_LATENCY_MS, (c.resultTs ? ms(c.resultTs) : ms(c.ts) + 60000) + HOOK_LATENCY_MS];
  const inSpan = (x: JoinRow, [lo, hi]: [number, number]): boolean => x.ms >= lo && x.ms <= hi;
  for (const { c, ambiguous } of timeLeft) {
    // two rows equally close by time stay a tie: a detail pass would only pick one of the same two
    if (ambiguous) { unmatchedCalls.push({ ts: c.ts, tool: c.tool, ambiguous, cause: causeOf(c) }); ambiguousCalls += 1; continue; }
    const span = spanOf(c);
    const cands = rowsIdx.filter((x) => !x.used && !x.id && x.tool === c.tool && (x.detail || null) === (c.detail || null) && inSpan(x, span)).sort((a, b) => a.ms - b.ms);
    // A tool that names no detail (SendMessage, TodoWrite) joins only when its run holds one such row and no other
    // leftover call of that tool reaches it.
    const lone = !c.detail && cands.length === 1 && !timeLeft.some((o) => o.c !== c && o.c.tool === c.tool && cands[0] !== undefined && inSpan(cands[0], spanOf(o.c)));
    const r = c.detail ? cands[0] : lone ? cands[0] : null;
    if (r) { r.used = true; matchedByDetail += 1; joinedByTime.add(c); continue; }
    unmatchedCalls.push({ ts: c.ts, tool: c.tool, ambiguous, cause: causeOf(c) });
    if (ambiguous) ambiguousCalls += 1;
  }
  const unmatchedRows = rowsIdx.filter((r) => !r.used).map((r) => ({ ts: r.ts, tool: r.tool }));
  // A call a pass JOINED is covered whatever its stamp: Windows PreToolUse lag ran 788-5,616ms on 6 of 13 calls of one
  // session, so a joined call stamped before the ledger's first row read 'outside the ledger window' and printed the
  // false 'wired mid-session' cause (audit 2026-10-11, session 5e550052). Only an UNJOINED call is judged by its stamp.
  const joined = (c: CallRef): boolean => joinedById.has(c) || joinedByTime.has(c);
  const inTsWindow = (c: CallRef): boolean => ms(c.ts) >= firstMs - HOOK_LATENCY_MS && ms(c.ts) <= lastMs + HOOK_LATENCY_MS;
  const inWin = allCalls.filter((c) => joined(c) || inTsWindow(c)).length;
  const lagJoined = allCalls.filter((c) => joined(c) && !inTsWindow(c)).length;
  // `lastTs + HOOK_LATENCY_MS` on a string CONCATENATES ('...Z' + 250 = '...Z250'), so this was
  // always false too and the quiet-tail line printed unconditionally.
  const tailCalls = allCalls.filter((c) => !joined(c) && ms(c.ts) > lastMs + HOOK_LATENCY_MS).length;
  // CALL coverage leads, wall clock follows: a session whose last hour is one idle await_summary
  // reads as 38% time-covered and 100% call-covered, and the second number is the true one.
  const callPct = allTs.length ? Math.round((100 * inWin) / allTs.length) : 100;
  return { trTools, coverage: {
    inWin, callPct, pct, calls: allTs.length, outside: allTs.length - inWin, tailCalls, lagJoined, unmatched: Math.max(0, inWin - hookLog.rows),
    latencyMs: HOOK_LATENCY_MS, matchedCalls: matchedCalls + matchedById + matchedByDetail, matchedById, matchedByTime: matchedCalls, matchedByDetail, ambiguousCalls,
    unmatchedCallCount: unmatchedCalls.length, unmatchedCalls: unmatchedCalls.slice(0, 8),
    unmatchedRowCount: unmatchedRows.length, unmatchedRows: unmatchedRows.slice(0, 8),
  } };
}
