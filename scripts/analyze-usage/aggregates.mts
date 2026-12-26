// the report aggregates and the efficiency rows.

import { SHELL_TOOLS } from '../../stack/hooks/shell-writes.mts';
import { ANSWER_BUDGET, CHECK_WINDOW, HEAVY_PRELOAD_SHARE, HEAVY_SEATS_KEPT, LONG_ANSWER, NAV_WINDOW, SAVE_WINDOW, STREAK_LONG, STREAK_SHORT, STREAK_TURNS, TOOL_ROWS, WHOLE_FILE_HOOK } from './constants.mts';
import { approxTok, fmt, maskSecrets, sharePct } from './format.mts';
import { fmtUsd, priceTable } from './prices.mts';
import { floorPromptTok, floorShare } from './report-lines.mts';
import { mergeTally, newTally } from './tally.mts';
import type { AgentStats, BlockLedger, Dict, Efficiency, ScoreRow, Stats, TypeGroup } from './types.mts';

// One aggregation, two renderers (text + markdown) - the numbers can never diverge by printer.
export function computeAggregates(main: Stats, agents: AgentStats[]) {
  const sources = [main, ...agents.map((a) => a.stats)];
  const agentTotal = newTally();
  const byType: Dict<TypeGroup> = {};
  for (const a of agents) {
    mergeTally(agentTotal, a.stats.total);
    const type = a.meta.agentType || '(unknown)';
    const g = byType[type] || (byType[type] = { n: 0, tally: newTally(), tools: {}, descs: [], wall: 0, span: 0, seatMs: 0, intervals: [], firstTs: null, lastTs: null, cost: 0 });
    g.n += 1; mergeTally(g.tally, a.stats.total);
    g.cost += (a.stats.cost && a.stats.cost.usd) || 0;
    for (const [name, t] of Object.entries(a.stats.toolCalls)) g.tools[name] = (g.tools[name] || 0) + t.calls;
    if (a.meta.description && g.descs.length < 2) g.descs.push(maskSecrets(a.meta.description));
    if (a.stats.firstTs && a.stats.lastTs) {
      g.seatMs += new Date(a.stats.lastTs).getTime() - new Date(a.stats.firstTs).getTime();
      g.intervals.push([Date.parse(a.stats.firstTs), Date.parse(a.stats.lastTs)]);
      if (!g.firstTs || a.stats.firstTs < g.firstTs) g.firstTs = a.stats.firstTs;
      if (!g.lastTs || a.stats.lastTs > g.lastTs) g.lastTs = a.stats.lastTs;
    }
  }
  // wall = the union of the group's seat intervals, NOT the outer span and NOT summed seat
  // durations - the summed form overstated a 10-seat parallel fan-out 3x, and the outer
  // span read two 10-minute waves dispatched 4h apart as a 4h11m wall (both measured).
  // span (outer first -> last) is kept so the printer can flag multi-wave groups.
  for (const g of Object.values(byType)) {
    if (!g.intervals.length) continue;
    g.intervals.sort((x, y) => x[0] - y[0]);
    let wall = 0; let [cs, ce] = g.intervals[0] ?? [0, 0];
    for (const [st, en] of g.intervals.slice(1)) {
      if (st <= ce) ce = Math.max(ce, en);
      else { wall += ce - cs; cs = st; ce = en; }
    }
    g.wall = wall + (ce - cs);
    g.span = Date.parse(g.lastTs ?? '') - Date.parse(g.firstTs ?? '');
  }
  const grand = newTally(); mergeTally(grand, main.total); mergeTally(grand, agentTotal);

  const skillSet = new Set([...Object.keys(main.skillInvocations), ...Object.keys(main.skillAttribution)]);
  for (const a of agents) for (const k of [...Object.keys(a.stats.skillInvocations), ...Object.keys(a.stats.skillAttribution)]) skillSet.add(k);
  const skillRows = [...skillSet].sort().map((k) => {
    const inv = { calls: 0, injectedChars: 0 };
    for (const src of sources) {
      const si = src.skillInvocations[k];
      if (si) { inv.calls += si.calls; inv.injectedChars += si.injectedChars; }
    }
    const mAttr: Stats['skillAttribution'][string] = main.skillAttribution[k] || { msgs: 0, output: 0, cacheRead: 0, carriedMsgs: 0 };
    const sub: { msgs: number; output: number; cacheRead: number; types: Dict<number> } = { msgs: 0, output: 0, cacheRead: 0, types: {} };
    for (const a of agents) {
      const sa = a.stats.skillAttribution[k];
      if (!sa) continue;
      sub.msgs += sa.msgs; sub.output += sa.output; sub.cacheRead += sa.cacheRead || 0;
      const ty = a.meta.agentType || '(unknown)';
      sub.types[ty] = (sub.types[ty] || 0) + 1;
    }
    // A companion's own cost is folded into the skill that loaded it, so its row would read
    // `0 msgs / 0 output` for a run that provably happened - measured, and read by an audit as
    // 'the skill did not run'. Name the row it was folded into instead of printing the zero.
    const folded = (() => {
      const map = main.companionOf || {};
      const seen = new Set<string>();
      let cur: string | null = map[k] || null;
      while (cur && map[cur] && !seen.has(cur)) { seen.add(cur); cur = map[cur] ?? null; }
      return cur;
    })();
    return { skill: k, cmd: main.commandInvocations[k] || 0, inv, mAttr, sub, folded };
  });
  // Seats whose transcripts carry no skill stamp are real dispatch cost the SKILLS rows
  // cannot show - name them so an undercount reads as coverage, never as fewer dispatches.
  // A seat with its OWN Skill invocations is not stampless (its calls show in the rows) -
  // counted separately; for the truly stampless, the main session's stamp timeline at the
  // seat's dispatch moment gives a suggestion the report may cite as inferred, never charge.
  const unattributed: { n: number; types: Dict<number>; selfInvoked: number; guesses: Dict<number> } = { n: 0, types: {}, selfInvoked: 0, guesses: {} };
  const tl = main.skillTimeline || [];
  for (const a of agents) {
    if (Object.keys(a.stats.skillAttribution).length) continue;
    if (Object.keys(a.stats.skillInvocations).length) { unattributed.selfInvoked += 1; continue; }
    unattributed.n += 1;
    const ty = a.meta.agentType || '(unknown)';
    unattributed.types[ty] = (unattributed.types[ty] || 0) + 1;
    if (a.stats.firstTs) {
      let guess: string | null = null;
      for (const e of tl) {
        if (!e.ts || e.ts > a.stats.firstTs) break;
        guess = e.skill;
      }
      if (guess) unattributed.guesses[guess] = (unattributed.guesses[guess] || 0) + 1;
    }
  }

  const docRows: Dict<{ main: number; agents: number; writes: number; bashReads: number; bashWrites: number; docsJs: number }> = {};
  let inject = main.styleInjections;
  let attach = main.styleRuleAttaches;
  const addDocs = (touches: Stats['docTouches'], reader: 'main' | 'agents'): void => {
    for (const [rel, d] of Object.entries(touches)) {
      const r = docRows[rel] || (docRows[rel] = { main: 0, agents: 0, writes: 0, bashReads: 0, bashWrites: 0, docsJs: 0 });
      r[reader] += d.reads; r.writes += d.writes; r.bashReads += d.bashReads || 0; r.bashWrites += d.bashWrites || 0; r.docsJs += d.docsJs || 0;
    }
  };
  addDocs(main.docTouches, 'main');
  for (const a of agents) {
    inject += a.stats.styleInjections;
    attach += a.stats.styleRuleAttaches;
    addDocs(a.stats.docTouches, 'agents');
  }

  const mcpServers: Dict<{ calls: number; resultChars: number; errors: number; rejected: number; tools: Dict<number> }> = {};
  for (const src of sources) {
    for (const [server, m] of Object.entries(src.mcp)) {
      const e = mcpServers[server] || (mcpServers[server] = { calls: 0, resultChars: 0, errors: 0, rejected: 0, tools: {} });
      e.calls += m.calls; e.resultChars += m.resultChars; e.errors += m.errors; e.rejected += m.rejected || 0;
      for (const [t, n] of Object.entries(m.tools)) e.tools[t] = (e.tools[t] || 0) + n;
    }
  }

  const tools: Dict<{ calls: number; resultChars: number; errors: number; hookBlocks: number; declines: number; rmVerifyTails: number; rewrites: number; errorTs: string[]; rewriteErrors: { ts: string | null; hooks: string[] }[] }> = {};
  for (const src of sources) {
    for (const [name, t] of Object.entries(src.toolCalls)) {
      const e = tools[name] || (tools[name] = { calls: 0, resultChars: 0, errors: 0, hookBlocks: 0, declines: 0, rmVerifyTails: 0, rewrites: 0, errorTs: [], rewriteErrors: [] });
      e.calls += t.calls; e.resultChars += t.resultChars; e.errors += t.errors; e.hookBlocks += t.hookBlocks || 0;
      e.declines += t.declines || 0; e.rmVerifyTails += t.rmVerifyTails || 0; e.rewrites += t.rewrites || 0;
      if (t.errorTs) e.errorTs = e.errorTs.concat(t.errorTs).sort();
      if (t.rewriteErrors) e.rewriteErrors = e.rewriteErrors.concat(t.rewriteErrors);
    }
  }

  // Dispatch overhead: how much of each seat's input was re-sending its OWN first-message context
  // (CLAUDE.md, the rules, the skills its frontmatter preloads - measured 26k-70k chars of skills
  // alone per designer / implementer / verifier seat) rather than the work. A seat over 60% bought
  // little per dispatch; a one-message seat is 100% by construction and says so.
  const dispatchOverhead: { seats: number; heavy: number; preloadTokens: number; seatInputTokens: number; heavySeats: { type: string; msgs: number; floor: number; share: number }[] } = { seats: 0, heavy: 0, preloadTokens: 0, seatInputTokens: 0, heavySeats: [] };
  for (const a of agents) {
    const st = a.stats;
    const inTok = st.total.cacheRead + st.total.input + st.total.cacheCreate;
    if (!st.total.msgs || !inTok || !st.floorCtx) continue;
    const preload = st.floorCtx * st.total.msgs;
    dispatchOverhead.seats += 1; dispatchOverhead.preloadTokens += preload; dispatchOverhead.seatInputTokens += inTok;
    if (preload / inTok > HEAVY_PRELOAD_SHARE) {
      dispatchOverhead.heavy += 1;
      if (dispatchOverhead.heavySeats.length < HEAVY_SEATS_KEPT) dispatchOverhead.heavySeats.push({ type: a.meta.agentType || '(unknown)', msgs: st.total.msgs, floor: st.floorCtx, share: Math.round((100 * preload) / inTok) });
    }
  }
  // Navigation is counted per transcript - a seat's locate window never reaches into the main
  // session's calls - and summed here, because the seats do most of the code reading.
  const navigation = { reads: 0, located: 0, symbolLocated: 0, grepLocated: 0, symbolCalls: 0, grepCalls: 0 };
  let wholeFileBracket = 0;
  for (const src of sources) {
    const n: Partial<Efficiency['navigation']> = (src.efficiency && src.efficiency.navigation) || {};
    for (const k of Object.keys(navigation) as (keyof typeof navigation)[]) navigation[k] += n[k] || 0;
    wholeFileBracket += (src.denialsByHook && src.denialsByHook[WHOLE_FILE_HOOK]) || 0;
  }
  // Dollars: the session is its main transcript plus every seat, each priced from its own folded
  // messages; the seat types are the table's per-seat rows.
  const cost: { usd: number; main: number; subagents: number; seats: number; byType: Dict<number>; unpriced: Dict<number>; noSplitMsgs: number; fastMsgs: number; prefixUsd: number; error: string | null } = { usd: 0, main: 0, subagents: 0, seats: agents.length, byType: {}, unpriced: {}, noSplitMsgs: 0, fastMsgs: 0, prefixUsd: 0, error: null };
  for (const src of sources) {
    const c = src.cost;
    if (c.error) { cost.error = c.error; continue; }
    cost.usd += c.usd || 0; cost.prefixUsd += c.prefixUsd || 0;
    cost.noSplitMsgs += c.noSplitMsgs || 0; cost.fastMsgs += c.fastMsgs || 0;
    for (const [m, n] of Object.entries(c.unpriced || {})) cost.unpriced[m] = (cost.unpriced[m] || 0) + n;
  }
  cost.main = (main.cost && main.cost.usd) || 0;
  for (const [type, g] of Object.entries(byType)) { cost.byType[type] = g.cost; cost.subagents += g.cost; }
  return { agentTotal, grand, byType, skillRows, unattributed, docRows, inject, attach, mcpServers, tools, dispatchOverhead, navigation, wholeFileBracket, cost };
}
type Aggregates = ReturnType<typeof computeAggregates>;
// The TOOLS table both renderers print: the top rows by result volume, PLUS any dropped row carrying errors, hook blocks
// or rewrites - a 100%-error tool must never vanish on low volume (measured: 2/2-error browser_click did).
export function toolTableRows(tools: Aggregates['tools']): [string, Aggregates['tools'][string]][] {
  const rows = Object.entries(tools).sort((a, b) => b[1].resultChars - a[1].resultChars);
  return rows.slice(0, TOOL_ROWS).concat(rows.slice(TOOL_ROWS).filter(([, t]) => t.errors > 0 || t.hookBlocks > 0 || t.rewrites > 0));
}

// ---------- the efficiency scorecard ----------
// One row per practice, each a measured number with its denominator and what the number tests.
// The report JUDGES the rows; the analyzer never scores a session - a rate is read against the
// practice, the turn is opened before a row becomes a finding.
export function efficiencyRows(main: Stats, agg: Aggregates, blockLedger: BlockLedger | null | undefined): ScoreRow[] {
  const e: Efficiency = main.efficiency;
  const rows: ScoreRow[] = [];
  const tsList = (arr: (string | null)[], n = 6): string => arr.slice(0, n).map((t) => (t ? String(t).slice(11, 19) : '?')).join(', ') + (arr.length > n ? ` … +${arr.length - n}` : '');
  {
    const c = agg.cost || {};
    const pt = priceTable();
    if (c.error || pt.error !== undefined) {
      rows.push({ practice: 'cost at list price', measured: `price table unreadable (${c.error || pt.error}) - no cost computed`, tests: 'meta/model-prices.json, or the file --prices names' });
    } else {
      const seats = Object.entries(c.byType || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, usd]) => `${t} ${fmtUsd(usd)}`).join(', ');
      // The table holds every row the page prices, so a model with no row is one the page did not list when it was
      // fetched - said with the date, never guessed at a sibling's price (2.1.6 K3).
      const unpriced = Object.entries(c.unpriced || {}).map(([m, n]) => `${m} x${n} msg${n === 1 ? '' : 's'} - not on the pricing page (fetched ${pt.table.fetched})`).join(', ');
      const parts = [`~${fmtUsd(c.usd)} - main ${fmtUsd(c.main)}${c.seats ? `, subagents ${fmtUsd(c.subagents)} over ${c.seats} seat(s) (${seats})` : ''}`];
      if (main.totalCostUSD != null) parts.push(`cost-state billed ${fmtUsd(Number(main.totalCostUSD))}`);
      if (unpriced) parts.push(`unpriced: ${unpriced}`);
      if (c.noSplitMsgs) parts.push(`${c.noSplitMsgs} msg(s) with no cache-write split, billed at the 5-minute rate`);
      if (c.fastMsgs) parts.push(`${c.fastMsgs} fast-mode msg(s)`);
      if (c.prefixUsd) parts.push(`fork prefix ${fmtUsd(c.prefixUsd)} left to the parent session's bill`);
      rows.push({ practice: 'cost at list price', measured: parts.join('; '), tests: `list price from ${pt.table.source}, fetched ${pt.table.fetched} - what the work costs at the API's list price, not what a subscription charges; a gap to cost-state's billed figure is the harness's untranscribed side calls; refresh the table from its page, never from memory` });
    }
  }
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    rows.push({ practice: 'standing floor', measured: `~${fmt(main.floorCtx)} tok/msg${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}${own ? `, of which the first prompt ~${fmt(own)} (install ~${fmt(main.floorCtx - own)})` : ''}`, tests: 'the always-on set is the one lever on this number - lint check 33 caps it, /alfred-code:status reports it per install' });
  }
  if (main.imageResults) {
    const carry = main.imageCarryTok || 0;
    rows.push({ practice: 'image carry', measured: `${main.imageResults} image(s) in the main session: ~${fmt(main.imageTok || 0)} tok on arrival (${main.imagesMeasured || 0} measured), ~${fmt(carry)} tok carried as cache-read by the later messages${carry && main.total.cacheRead ? `, ${sharePct(carry, main.total.cacheRead)} of cache-read` : ''}`, tests: 'an image is paid on arrival and again on every later message until a compaction or /clear - a smaller or cropped capture, or reading the UI as text, cuts the carry, not just the arrival' });
  }
  rows.push({
    practice: 'cache continuity',
    measured: `${e.cacheMisses || 0} miss(es), ~${fmt(e.cacheMissTokens || 0)} tok re-cached; ${e.expectedRebuilds || 0} expected rebuild(s) after compaction, ~${fmt(e.expectedRebuildTokens || 0)} tok${(e.cacheMissAt || []).length ? ` - misses at: ${tsList(e.cacheMissAt.map((x) => x.ts))}` : ''}`,
    tests: "Claude Code's own miss rule (over 5% and at least 2,000 tok re-processed); a miss outside a compaction is a cache break - open the turn before it: a system-prompt change, a tool-set change, an idle past the TTL",
  });
  {
    const cr = e.compactionRereads || [];
    const files = cr.reduce((n: number, c) => n + c.files, 0), chars = cr.reduce((n: number, c) => n + c.chars, 0);
    rows.push({ practice: 'compaction re-reads', measured: cr.length ? `${cr.length} compaction(s): ${files} file(s) read before one and again after it, ~${fmt(approxTok(chars))} tok` : 'no compaction', tests: 'what a compaction instruction should keep (the modified files, the plan, the commands) - a re-read after the summary is the summary having dropped it' });
  }
  {
    const b = e.buildDirReads || { calls: 0, chars: 0, paths: {} };
    const top = Object.entries(b.paths).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([p, c]) => `${p.split(/[/\\]/).slice(-2).join('/')} ~${fmt(approxTok(c))}`).join(', ');
    rows.push({ practice: 'build-dir reads', measured: `${b.calls} call(s), ~${fmt(approxTok(b.chars))} tok${top ? ` - top: ${top}` : ''}`, tests: 'node_modules / bin / obj / dist / coverage / lockfiles / logs on either route - the read guard has no class for these; the rate decides whether it gets one' });
  }
  {
    const c = e.checks;
    const t = c.test;
    const bashChars = SHELL_TOOLS.reduce((n, k) => n + ((agg.tools[k] && agg.tools[k].resultChars) || 0), 0);
    const checkChars = (['test', 'build', 'lint', 'ci'] as const).reduce((n: number, k) => n + (c[k].chars || 0), 0);
    const share = bashChars ? Math.round((100 * checkChars) / bashChars) : null;
    rows.push({ practice: 'test and build runs', measured: `test ${t.calls} (${t.scoped} scoped, ${t.whole} whole-suite) ~${fmt(approxTok(t.chars))} tok; build ${c.build.calls || 0} ~${fmt(approxTok(c.build.chars || 0))}; lint ${c.lint.calls || 0} ~${fmt(approxTok(c.lint.chars || 0))}; ci ${c.ci.calls || 0}${e.checkLogReads ? `; ${e.checkLogReads} read(s) of a log a check wrote` : ''}${share != null ? ` - ${share}% of shell result volume` : ''}`, tests: 'iterate on ONE test or project, run the whole suite once at the gate; the result chars are what lands in context - a green run needs its summary line, a red run earns its trace' });
  }
  {
    const n = main.gitCommits || 0, k = e.commitsChecked || 0;
    rows.push({ practice: 'checked commits', measured: n ? `${k} of ${n} commit(s) had a test, build, lint or ci-status call in the ${CHECK_WINDOW} tool calls before${(e.commitsUnchecked || []).length ? ` - unchecked at: ${tsList(e.commitsUnchecked)}` : ''}` : 'no commit', tests: 'a check the session can run, before the work is called done - ran, not necessarily green; open the run' });
  }
  rows.push({ practice: 'green claims', measured: `${(e.unverifiedGreenClaims || []).length} of ${e.greenClaims || 0} claim(s) that a check passed landed in a turn that ran no check${e.greenClaimsInAsks ? ` (${e.greenClaimsInAsks} of the claims in an ask's question)` : ''}${(e.unverifiedGreenClaims || []).length ? ` - at: ${tsList(e.unverifiedGreenClaims)}` : ''}`, tests: "evidence, not assertion - open each turn: a check run in an EARLIER turn, or in a dispatched seat's own transcript, is evidence the regex cannot see" });
  rows.push({ practice: 'correction streaks', measured: `${(e.correctionStreaks || []).length} streak(s) (${STREAK_TURNS} short user turns in a row, each after a ${fmt(STREAK_LONG)}+ char answer, as communication-reminder counts them)${(e.correctionStreaks || []).length ? ` at: ${tsList(e.correctionStreaks)}` : ''}; ${e.correctionTurns || 0} of ${e.longAnswered || 0} answer(s) over ${fmt(STREAK_LONG)} chars drew a short (under ${STREAK_SHORT} char) user turn`, tests: 'after two corrections the context holds the failed drafts: the format ask, or /clear with a prompt that carries what was learned; the second number is what the strict walk did not chain' });
  {
    const total = (e.correctionsSaved || 0) + (e.correctionsUnsaved || []).length;
    const unsaved = (e.correctionsUnsaved || []).length;
    rows.push({ practice: 'corrections saved to memory', measured: `${e.correctionsSaved || 0} of ${total} correction(s) saved within ${SAVE_WINDOW} replies; ${unsaved} unsaved${total ? ` (${Math.round((100 * unsaved) / total)}%)` : ''}${unsaved ? ` at: ${tsList(e.correctionsUnsaved)}` : ''}`, tests: 'a correction the user had to make (a short turn carrying a correction marker, as communication-reminder reads it) is a preference or a lesson; one never stored is made again next session' });
  }
  rows.push({ practice: 'long answers', measured: `${e.overBudget || 0} of ${e.finalAnswers || 0} final answer(s) over the ${ANSWER_BUDGET}-char answer budget, ${e.longAnswers || 0} over ${fmt(LONG_ANSWER)} chars of prose (code, tables and command output exempt)`, tests: "the answer budget (alfred-interaction, a HARD rule no hook enforces) - the user's own ask may have lifted it, check the prompt before scoring" });
  {
    const n = agg.navigation || { reads: 0, located: 0, grepLocated: 0, symbolCalls: 0 };
    // The ledger names the guard for every denial; the transcript's bracket misses the JSON
    // permission route, so it is the fallback and says so.
    const denials = blockLedger && blockLedger.given
      ? `${(blockLedger.byHook[WHOLE_FILE_HOOK] || { blocks: 0 }).blocks} whole-file denial(s) (hook-block ledger)`
      : `${agg.wholeFileBracket || 0} whole-file denial(s) (transcript bracket - ${blockLedger && blockLedger.missing ? `${blockLedger.missing}` : 'pass --hook-blocks for the ledger'})`;
    rows.push({ practice: 'navigation', measured: `${n.located} of ${n.reads} source-file read(s) had a locate step in the ${NAV_WINDOW} calls before${n.reads ? ` (${Math.round((100 * n.located) / n.reads)}%)` : ''}; symbol tools ${n.symbolCalls} call(s) against ${n.grepLocated} grep-then-read sequence(s); ${denials}`, tests: 'alfred-navigation, main and seats: locate through the navigation tools (the LSP first, then a scoped grep), then read the range - a read with no locate step before it reads to FIND something, a grep-then-read answers a symbol question by name-match, and every whole-file denial is a round trip lost' });
  }
  {
    const servers = Object.entries(agg.mcpServers || {});
    const calls = servers.reduce((n, [, m]) => n + m.calls, 0);
    const errs = servers.reduce((n, [, m]) => n + m.errors, 0);
    const rejected = servers.reduce((n, [, m]) => n + (m.rejected || 0), 0);
    const per = servers.filter(([, m]) => m.errors).sort((a, b) => b[1].errors - a[1].errors).map(([s, m]) => `${s} ${m.errors}/${m.calls}`).join(', ');
    rows.push({ practice: 'MCP failures', measured: calls ? `${errs} of ${calls} MCP call(s) returned an error${per ? `: ${per}` : ''}${rejected ? `; ${rejected} more rejected before the server ran (a guard or the harness)` : ''}` : 'no MCP call', tests: "main and seats: a server that errors on a material share of its calls is down or misconfigured, not misused - that count, never one error, is what opens a server health check; a guard denial, a harness rejection and a declined ask are not the server's" });
  }
  {
    const d = agg.dispatchOverhead || { seats: 0 };
    rows.push({ practice: 'dispatch overhead', measured: d.seats ? `${d.heavy} of ${d.seats} seat(s) spent over ${Math.round(100 * HEAVY_PRELOAD_SHARE)}% of their input re-sending their own first-message context; ~${fmt(d.preloadTokens)} of ~${fmt(d.seatInputTokens)} seat input tok is that context${d.heavySeats.length ? ` - ${d.heavySeats.slice(0, 4).map((h) => `${h.type} (${h.msgs} msg, ${h.share}%)`).join(', ')}` : ''}` : 'no dispatch', tests: 'a dispatch pays its preload before any work - a brief that returns less than that preload is a trade lost; a one-message seat is 100% by construction' });
  }
  return rows;
}
