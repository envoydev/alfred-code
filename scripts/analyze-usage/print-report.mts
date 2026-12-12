// the terminal report.

import path from 'node:path';
import { computeAggregates, efficiencyRows } from './aggregates.mts';
import { CTX_WARN } from './constants.mts';
import { approxTok, dur, fmt, pad, rpad } from './format.mts';
import { hookJoinStats, joinUnattributedDenials } from './hook-join.mts';
import { installedCell, inventoryLayers, type InventoryUse, onDiskNote, usedCell } from './inventory-use.mts';
import { evidenceLines, ledgersText, runLines } from './ledgers.mts';
import { ledgerVersionText } from './markdown-parts.mts';
import { fmtUsd } from './prices.mts';
import { blockSplit, correctionLine, doneGateLine, rationalizationLine, rootCauseLine } from './probes.mts';
import { floorPromptTok, floorShare, hookTimeoutRows, idleTailLine, imageLine, instructionsBreakdown, interruptLine, rewriteLine, tallyRow, windowSource } from './report-lines.mts';
import { ctxOf } from './tally.mts';
import type { AgentStats, BlockLedger, HookLog, ReportSources, Stats, TimeWindow } from './types.mts';

// The complement of every consumption table above it: one row per INSTALLED artifact, and the
// unused names collapsed to one line per layer so a 79-skill install stays readable.
export function printInventoryBlock(invUse: InventoryUse | null | undefined, rel?: string): void {
  if (!invUse) return;
  const many = invUse.source.sessions > 1;
  const tag = rel === undefined ? '' : ` [${rel}]`;
  if (!invUse.source.sessions) console.log(`\nINVENTORY vs USE${tag} (what the install HAS - no session of this project in the run, so nothing was touched)`);
  else console.log(`\nINVENTORY vs USE${tag} (what the install HAS against what ${many ? `these ${invUse.source.sessions} sessions` : 'this session'}`
    + ' touched - a name listed and unused was installed and never reached)');
  console.log(`  source: skills/agents/rules from ${invUse.source.skills_agents_rules}; plugins from ${invUse.source.plugins}; MCP from ${invUse.source.mcps}`);
  for (const L of inventoryLayers(invUse)) {
    if (!L.rows) continue;
    console.log(`  ${L.label.toUpperCase()} - used ${L.usedInstalled} of ${L.total} installed${onDiskNote(L)}${L.observedOnly ? `, +${L.observedOnly} used but in no inventory the run could read` : ''}`);
    if (L.used.length) console.log(`    ${pad('name', 38)} ${pad('source', 10)} ${pad('installed', 9)} ${pad('used', 9)} ${pad('how', 42)} first use`);
    for (const r of L.used) console.log(`    ${pad(r.name, 38)} ${pad(r.source, 10)} ${pad(installedCell(r), 9)} ${pad(usedCell(r), 9)} ${pad(r.how.join(', '), 42)} ${r.firstUse || ''}`);
    if (L.notObservable.length) console.log(`    always-on - in every prompt, use not observable (${L.notObservable.length}): ${L.notObservable.join(', ')}`);
    if (L.unused.length) console.log(`    ${many ? 'never used' : 'unused'} (${L.unused.length}): ${L.unused.join(', ')}`);
  }
  console.log('  a plugin counts as installed only in the sessions a registry record reaches (its scope, project, install date and enable) or that loaded or used it; a hook scores from the rows naming its command, so one that only adds context is not observable; and a catalog-sourced row proves the stack ships the artifact, never that this project installed it');
}
export function printReport(main: Stats, agents: AgentStats[], hookLog: HookLog | null | undefined, window: TimeWindow | null | undefined, blockLedger: BlockLedger | null | undefined, invUse: InventoryUse | null | undefined, sources: ReportSources = {}): void {
  const span = main.firstTs && main.lastTs ? new Date(main.lastTs).getTime() - new Date(main.firstTs).getTime() : null;
  console.log(`Session ${path.basename(main.file, '.jsonl')}  ${main.firstTs || '?'} → ${main.lastTs || '?'} (${dur(span)})${main.ccVersion ? `  Claude Code ${main.ccVersion}` : ''}`);
  if (main.idleTail) console.log(`  ${idleTailLine(main).replace(/`/g, '')}`);
  if (main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs) {
    console.log(`  active window since last /clear: ${main.clearTs} → ${main.lastTs} (${dur(new Date(main.lastTs ?? 0).getTime() - new Date(main.clearTs).getTime())}) - use this, not the raw span, for duration claims`);
  }
  if (window) console.log(`windowed: ${window.fromStr || 'start'} → ${window.toStr || 'end'} (subagents dispatched outside the window are excluded)`);
  console.log(`user prompts ${main.userPrompts}${main.queuedPrompts ? ` (${main.queuedPrompts} queued while the model worked)` : ''} · API messages ${main.total.msgs} · compactions ${main.compactions} · API errors ${main.apiErrors} · git commits ${main.gitCommits || 0}${main.prMerges ? ` (+${main.prMerges} pr-merge)` : ''}`);
  // The PEAK is what every threshold in the stack keys off; the average understated it by 17-43%.
  if (main.peakCtx) console.log(`peak ctx ${fmt(main.peakCtx)} per message${main.peakCtxAt ? ` (at ${main.peakCtxAt})` : ''} - the number every fresh-session threshold is measured against, not the average below`);
  if (main.thinkingTokens) console.log(`thinking ${fmt(main.thinkingTokens)} tok (cost-state.modelUsage) - billed, and attributable to no single message: spike residuals close against this, not against tool output`);
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    console.log(`standing inventory ~${fmt(main.floorCtx)} tok/msg (system prompt + tool schemas + CLAUDE.md + always-on rules) - paid on EVERY message${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}, and re-paid in full after every compaction`);
    if (own) console.log(`  of which ~${fmt(own)} is the session's own first prompt (typed text + slash expansion, chars/4) - the install's floor is ~${fmt(main.floorCtx - own)}`);
    const ins = instructionsBreakdown(main);
    if (ins) {
      console.log(`  instructions at session start: ${ins.files} file(s), ${ins.chars} chars (~${fmt(approxTok(ins.chars))} tok) - ${ins.rows.slice(0, 8).map((r) => `${r.file} ${r.chars}`).join(', ')}${ins.rows.length > 8 ? `, +${ins.rows.length - 8} more` : ''}`);
      if (ins.twice.length) console.log(`  LOADED TWICE under a renamed rule's old and new name: ${ins.twice.map((t) => `${t.old} + ${t.now}`).join(', ')} - ~${fmt(approxTok(ins.twiceChars))} tok of the floor is the stale copies`);
    }
  }
  {
    const src = windowSource(main);
    if (src) console.log(`model (with window suffix) ${src} - the assistant messages strip the suffix, and it is what picks the context tier`);
    const il = interruptLine(main);
    if (il) console.log(il);
  }
  if (main.totalCostUSD != null) console.log(`billed $${Number(main.totalCostUSD).toFixed(2)} (cost-state)`);
  if (main.untranscribed) console.log('untranscribed calls: cost-state cache-read ' + fmt(main.costState?.cacheRead) + ' vs transcript ' + fmt(main.total.cacheRead) + (main.untranscribed.seatsCacheRead ? ' + seats ' + fmt(main.untranscribed.seatsCacheRead) : '') + ' - gap ' + fmt(main.untranscribed.cacheRead) + (main.untranscribed.contexts != null ? ' (~' + main.untranscribed.contexts + 'x the peak context)' : '') + ': the harness' + String.fromCharCode(39) + 's post-turn recap or compaction call(s) are billed and written to no transcript row - the bundle reconciles to its bill only with this line');
  if (main.forkPrefix && main.forkPrefix.msgs) console.log('fork prefix: ' + main.forkPrefix.msgs + ' msgs / ' + fmt(main.forkPrefix.cacheRead) + ' cache-read / ' + main.forkPrefix.toolCalls + ' tool calls carry another session' + String.fromCharCode(39) + 's id (' + main.forkPrefix.sessionIds.join(', ') + ') - a copied prefix of that transcript, counted there; this file' + String.fromCharCode(39) + 's own tail is ' + (main.total.msgs - main.forkPrefix.msgs) + ' msgs / ' + fmt(main.total.cacheRead - main.forkPrefix.cacheRead) + ' cache-read, and the ledger cross-check is judged over that tail only');
  if (main.stopHookBlocks) console.log(`Stop-hook denials ${main.stopHookBlocks} - these arrive as meta user TEXT, not tool results, so they are absent from the hook-blk column below`);
  if (main.harnessDenials) console.log(`Harness denials ${main.harnessDenials} - read as a block (auto-mode classifier, a foreground sleep, a tool-schema failure) but no stack hook ran: excluded from hook-blk, never charge a guard for them`);
  {
    const byHook = Object.entries(main.denialsByHook || {}).sort((a, b) => b[1] - a[1]);
    if (byHook.length) console.log(`denials by hook: ${byHook.map(([h, n]) => `${h}×${n}`).join(', ')} - the bracket is attribution only; '(unattributed)' is the JSON permission route, not a missing block`);
    const dj = joinUnattributedDenials(main, blockLedger);
    if (dj.matched) console.log(`  joined by ledger timestamp (within ${Math.round(dj.worstMs)}ms): ${Object.entries(dj.joined).map(([h, n]) => `${h}×${n}`).join(', ')}${dj.matched < dj.total ? ` - ${dj.total - dj.matched} still unattributed` : ''}`);
  }
  for (const c of main.compactionEvents || []) {
    console.log(`  compaction ${c.ts || '?'}: ${c.pre != null ? fmt(c.pre) : '?'} -> ${c.post != null ? fmt(c.post) : '?'} tok, dropped ${c.dropped != null ? fmt(c.dropped) : '?'}${c.durationMs ? `, ${dur(c.durationMs)}` : ''}${c.trigger ? ` (${c.trigger}${c.idle ? ', idle' : ''})` : ''}`);
  }
  {
    const evs = (main.apiErrorEvents || []).filter((e) => e.ctx != null);
    if (evs.length) console.log(`  API errors fired at ctx ${evs.slice(0, 5).map((e) => `~${fmt(e.ctx)}`).join(', ')}${evs.length > 5 ? ` … +${evs.length - 5} more` : ''} - a cluster at high ctx is context pressure, not provider flakiness`);
  }
  if (main.unheldStopCandidates && main.unheldStopCandidates.length) {
    const cands = main.unheldStopCandidates;
    console.log(`  ${cands.length} unheld-stop candidate${cands.length === 1 ? '' : 's'} (free-text user turn right after a no-tool end_turn - check each against the active skill's stop contract): ${cands.slice(0, 10).map((c) => `${c.stopTs}→${c.userTs || '?'}`).join(', ')}${cands.length > 10 ? ` … +${cands.length - 10} more` : ''}`);
  }
  if (sources.ledgers) console.log(`ledgers read: ${ledgersText(sources.ledgers, sources.dir)}`);
  console.log('\nEVIDENCE COVERAGE');
  for (const l of evidenceLines(sources.evidence)) console.log(`  ${l}`);
  const agg = computeAggregates(main, agents);

  console.log('\nTOKENS (deduped per API message; ctx/msg = avg context re-sent per call)');
  console.log(`  ${pad('scope / model', 22)} ${rpad('input', 8)} ${rpad('cache-write', 11)} ${rpad('cache-read', 11)} ${rpad('output', 8)} ${rpad('msgs', 6)} ${rpad('ctx/msg', 8)}`);
  console.log(tallyRow('main session', main.total));
  for (const [m, t] of Object.entries(main.byModel)) console.log(tallyRow('  ' + m, t));
  if (ctxOf(main.total) > CTX_WARN) {
    console.log(`  ! avg context/msg ${fmt(ctxOf(main.total))} - the cost driver is carried-forward conversation, not tool output:`);
    console.log(`    run pipeline steps in fresh sessions that resume from the plan file instead of one long chat.`);
  }
  if (agents.length) {
    console.log(tallyRow(`subagents (${agents.length})`, agg.agentTotal));
    console.log(tallyRow('TOTAL', agg.grand));
  }

  if (agents.length) {
    console.log('\nSUBAGENTS (exact per-dispatch cost, grouped by agent type)');
    console.log(`  ${pad('agent type', 28)} ${rpad('n', 3)} ${rpad('output', 8)} ${rpad('cache-read', 11)} ${rpad('msgs', 5)} ${rpad('cost', 8)} ${rpad('wall', 7)}  top tools`);
    for (const [type, g] of Object.entries(agg.byType).sort((a, b) => b[1].tally.output - a[1].tally.output)) {
      const top = Object.entries(g.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      // seat-time is printed for EVERY multi-dispatch group: when seats overlap it shows the
      // parallelism win, when they don't it stops the outer span being read as per-seat cost
      // (measured: a 1h17m span over ~22m of actual seat activity framed as 'most expensive pair').
      const waves = g.n > 1 && g.span > g.wall * 1.5 ? `, dispatched in waves over ${dur(g.span)}` : '';
      console.log(`  ${pad(type, 28)} ${rpad(g.n, 3)} ${rpad(fmt(g.tally.output), 8)} ${rpad(fmt(g.tally.cacheRead), 11)} ${rpad(g.tally.msgs, 5)} ${rpad(agg.cost.error ? '-' : fmtUsd(g.cost), 8)} ${rpad(dur(g.wall), 7)}  ${top}${g.n > 1 ? ` (seat-time ${dur(g.seatMs)}${waves})` : ''}`);
      if (g.descs.length) console.log(`  ${pad('', 28)} e.g. ${g.descs.map((d) => JSON.stringify(d.slice(0, 40))).join(', ')}`);
    }
  }

  if (agg.skillRows.length) {
    // Main and subagent attribution are printed SPLIT, never summed: a dispatched seat
    // inherits whatever skill stamp was last active in the main session, so a seat type
    // foreign to the skill (a verifier charged to an installer command) means the stamp
    // bled from an adjacent run - measured in a real session, where 223 verifier msgs
    // landed on a plugin-update command that dispatches nothing.
    console.log('\nSKILLS (cmd = slash invocations; calls = Skill tool invocations; attributed = API msgs stamped while the skill was active - the real cost signal)');
    console.log('  (sub rows list the seat types carrying the stamp - a seat type foreign to the skill = stamp bleed from an adjacent run, do not charge it)');
    console.log(`  ${pad('skill', 44)} ${rpad('cmd', 4)} ${rpad('calls', 5)} ${rpad('result', 9)} ${rpad('attr msgs', 9)} ${rpad('attr out', 9)} ${rpad('attr cache-rd', 13)}`);
    for (const r of agg.skillRows) {
      const carried = r.mAttr.carriedMsgs ? ` (${r.mAttr.carriedMsgs} carried${(r.mAttr.maxCarryRun ?? 0) >= 30 ? ', carry likely stale - a frozen stamp absorbing later phases' : ''})` : '';
      const comp = r.mAttr.companionMsgs ? ` (+${r.mAttr.companionMsgs} via companion loads, ~${fmt(r.mAttr.companionOut || 0)} of the out)` : '';
      const folded = r.folded && !r.mAttr.msgs;
      const msgCell = folded ? `folded -> ${r.folded}` : r.mAttr.msgs + carried + comp;
      console.log(`  ${pad(r.skill, 44)} ${rpad(r.cmd || '', 4)} ${rpad(r.inv.calls, 5)} ${rpad('~' + fmt(approxTok(r.inv.injectedChars)), 9)} ${rpad(msgCell, 9)} ${rpad(folded ? '-' : fmt(r.mAttr.output), 9)} ${rpad(folded ? '-' : fmt(r.mAttr.cacheRead), 13)}`);
      if (r.sub.msgs) {
        const seats = Object.entries(r.sub.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
        console.log(`  ${pad(`    sub: ${seats}`, 44)} ${rpad('', 4)} ${rpad('', 5)} ${rpad('', 9)} ${rpad(r.sub.msgs, 9)} ${rpad(fmt(r.sub.output), 9)} ${rpad(fmt(r.sub.cacheRead), 13)}`);
      }
    }
    if (agg.unattributed.n || agg.unattributed.selfInvoked) {
      const types = Object.entries(agg.unattributed.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
      const guesses = Object.entries(agg.unattributed.guesses).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ');
      const self = agg.unattributed.selfInvoked ? ` (+${agg.unattributed.selfInvoked} more stamped only by their own Skill calls)` : '';
      if (agg.unattributed.n) console.log(`  (${agg.unattributed.n} dispatched seat${agg.unattributed.n === 1 ? '' : 's'} carry no skill stamp and are uncosted above: ${types}${guesses ? `; dispatch-window suggests ${guesses} - inferred, cite as such, never charge` : ''} - attribution coverage, not fewer dispatches)${self}`);
      else console.log(`  ${self.trim()}`);
    }
  }

  if (Object.keys(agg.docRows).length || agg.inject || agg.attach) {
    console.log('\nGENERATED DOCS (capture-doc consumption; reads = orientation happening, writes = capture/loop maintenance)');
    console.log(`  ${pad('doc', 44)} ${rpad('main-reads', 10)} ${rpad('agent-reads', 11)} ${rpad('writes', 6)}`);
    for (const [rel, r] of Object.entries(agg.docRows).sort((a, b) => (b[1].main + b[1].agents) - (a[1].main + a[1].agents))) {
      const bash = (r.bashReads || r.bashWrites) ? `  (+${r.bashReads || 0}r/${r.bashWrites || 0}w via Bash${r.docsJs ? `, ${r.docsJs} by docs.js` : ''})` : '';
      console.log(`  ${pad(rel, 44)} ${rpad(r.main, 10)} ${rpad(r.agents, 11)} ${rpad(r.writes, 6)}${bash}`);
    }
    if (agg.attach) console.log(`  ${pad('(style rule attached on file touch)', 44)} ${rpad('-', 10)} ${rpad('-', 11)} ${rpad('-', 6)}  ×${agg.attach}`);
    if (agg.inject) console.log(`  ${pad('(style injected by legacy hook)', 44)} ${rpad('-', 10)} ${rpad('-', 11)} ${rpad('-', 6)}  ×${agg.inject}`);
  }

  if (Object.keys(agg.mcpServers).length) {
    console.log('\nMCP (main + subagents; results measured in chars, shown as ~tokens)');
    console.log(`  ${pad('server', 18)} ${rpad('calls', 5)} ${rpad('results', 9)} ${rpad('errors', 6)}  top tools`);
    for (const [server, m] of Object.entries(agg.mcpServers).sort((a, b) => b[1].calls - a[1].calls)) {
      const top = Object.entries(m.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      console.log(`  ${pad(server, 18)} ${rpad(m.calls, 5)} ${rpad('~' + fmt(approxTok(m.resultChars)), 9)} ${rpad(m.errors, 6)}  ${top}`);
    }
  }

  printInventoryBlock(invUse);

  console.log('\nTOOLS (main + subagents; result volume = what lands back in context; declines = the USER answering an ask, never a failure; hook-blk = PreToolUse denials - a denial may be a FALSE POSITIVE, so read the block before scoring it as the gate working; hook-rw = calls a PreToolUse hook rewrote before they ran)');
  console.log(`  ${pad('tool', 28)} ${rpad('calls', 5)} ${rpad('results', 9)} ${rpad('errors', 6)} ${rpad('declines', 9)} ${rpad('hook-blk', 8)} ${rpad('hook-rw', 7)}`);
  {
    // Top 15 by result volume, PLUS any dropped row carrying errors or hook blocks - a
    // 100%-error tool must never vanish on low volume (measured: 2/2-error browser_click did).
    const rows = Object.entries(agg.tools).sort((a, b) => b[1].resultChars - a[1].resultChars);
    const shown = rows.slice(0, 15).concat(rows.slice(15).filter(([, t]) => t.errors > 0 || t.hookBlocks > 0 || t.rewrites > 0));
    for (const [name, t] of shown) {
      console.log(`  ${pad(name, 28)} ${rpad(t.calls, 5)} ${rpad('~' + fmt(approxTok(t.resultChars)), 9)} ${rpad(t.errors, 6)} ${rpad(t.declines || '', 9)} ${rpad(t.hookBlocks || '', 8)} ${rpad(t.rewrites || '', 7)}`);
    }
    const rmv = Object.values(agg.tools).reduce((n, t) => n + (t.rmVerifyTails || 0), 0);
    if (rmv) console.log(`  ${rmv} shell call(s) ended on an ls/test verifying an rm - the non-zero exit there is the removal CONFIRMED, so they are not in the errors column`);
    const img = imageLine(main, agents);
    if (img) console.log(`  ${img}`);
    const rw = rewriteLine(main, agents, agg.tools);
    if (rw) console.log(`  ${rw}`);
  }
  {
    const errs = Object.entries(agg.tools).filter(([, t]) => (t.errorTs || []).length);
    if (errs.length) {
      console.log('\n  errors, by WHEN they landed (attribute them to the phase running at that time, never to the loudest one):');
      for (const [name, t] of errs) {
        const ts = t.errorTs.slice(0, 6).map((x) => String(x).slice(11, 19)).join(', ');
        const rw = (t.rewriteErrors || []).length;
        console.log(`  ${pad(name, 28)} ${rpad(t.errors, 5)} ${ts}${t.errorTs.length > 6 ? ` … +${t.errorTs.length - 6}` : ''}${rw ? ` - ${rw} on a call a hook rewrote` : ''}`);
      }
    }
  }
  {
    const hto = hookTimeoutRows(main, agents);
    if (hto.length) {
      console.log('\nHOOK TIMEOUTS (hook runs the harness CANCELLED - each one gave no verdict: a PreToolUse gate that times out does not gate, and the call runs on)');
      console.log(`  ${pad('hook', 32)} ${rpad('timed-out', 9)} ${rpad('cancelled', 9)} ${pad('longest run', 22)} event / tool`);
      for (const r of hto) console.log(`  ${pad(r.hook, 32)} ${rpad(r.timedOut, 9)} ${rpad(r.cancelled || '', 9)} ${pad(r.longest, 22)} ${r.where}`);
    }
  }
  if (main.topResults && main.topResults.length) {
    console.log('\n  biggest single results (the call is named, so nothing has to be mapped back by hand):');
    for (const r of main.topResults.slice(0, 8)) {
      console.log(`  ${pad(r.name + (r.label ? ` ${r.label}` : ''), 60)} ${rpad('~' + fmt(approxTok(r.chars)), 9)} ${r.error ? 'error' : ''}`);
    }
  }

  console.log('\nEFFICIENCY (the practice scorecard - measured numbers with their denominators; the rate is judged, never the presence)');
  for (const r of efficiencyRows(main, agg, blockLedger)) {
    console.log(`  ${pad(r.practice, 22)} ${r.measured}`);
    console.log(`  ${pad('', 22)} tests: ${r.tests}`);
  }

  if (blockLedger && blockLedger.rows) {
    console.log('\nHOOK BLOCKS (which guard fired; a block costs its denial text plus the retried turn)');
    console.log(`  ${pad('hook', 32)} ${rpad('blocks', 6)} ${rpad('event / tool', 22)} top reason`);
    for (const [h, e] of Object.entries(blockLedger.byHook).sort((a, b) => b[1].blocks - a[1].blocks)) {
      const reasons = [...e.reasons.entries()].sort((a, b) => b[1] - a[1]);
      const where = [...e.events].join(',') + (e.tools.size ? ' / ' + [...e.tools].join(',') : '');
      console.log(`  ${pad(h, 32)} ${rpad(e.blocks, 6)} ${rpad(where, 22)} ${(reasons[0] && reasons[0][0]) || ''}${reasons[0] && reasons[0][1] > 1 ? ` x${reasons[0][1]}` : ''}`);
      // Each further DISTINCT reason on its own line: they are different causes, and one line per
      // hook made a report assert a single shared cause across rows that named different files.
      for (const [r, n] of reasons.slice(1, 5)) console.log(`  ${pad('', 32)} ${rpad('', 6)} ${rpad('', 22)} ${r}${n > 1 ? ` x${n}` : ''}`);
      if (reasons.length > 5) console.log(`  ${pad('', 32)} ${rpad('', 6)} ${rpad('', 22)} … +${reasons.length - 5} more distinct reason(s)`);
    }
    console.log(`  ${blockLedger.rows} block(s) total${blockSplit(blockLedger)} - review each distinct reason on its own; two reasons naming two files are two causes.`);
    for (const r of runLines(blockLedger)) console.log(`  ${r.run}: ${r.text}`);
  }
  if (blockLedger && blockLedger.missing) console.log(`\nHOOK BLOCKS: ${blockLedger.missing} (looked for <sid>.jsonl and hook-blocks-<sid>.jsonl) - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript`);
  if (blockLedger && blockLedger.doneGate) console.log('\n' + doneGateLine(blockLedger.doneGate));
  if (blockLedger && blockLedger.rootCause) console.log((blockLedger.doneGate ? '' : '\n') + rootCauseLine(blockLedger.rootCause));
  if (blockLedger && blockLedger.correction) console.log((blockLedger.doneGate || blockLedger.rootCause ? '' : '\n') + correctionLine(blockLedger.correction));
  if (blockLedger && blockLedger.rationalization) console.log((blockLedger.doneGate || blockLedger.rootCause || blockLedger.correction ? '' : '\n') + rationalizationLine(blockLedger.rationalization));
  if (blockLedger && blockLedger.probes) console.log('\nPROBES ' + blockLedger.probes + ' row(s), log-only - denied nothing: ' + Object.entries(blockLedger.probeKinds ?? {}).map(([k, n]) => k + ' x' + n).join(', ') + ' (a probe row is a measurement of how often the gate WOULD fire; judge its rate before it becomes a denial)');

  if (main.spikes.length) {
    console.log('\nCONTEXT SPIKES (main session - biggest single-turn context jumps and what landed before them)');
    for (const sp of main.spikes) {
      console.log(`  +${rpad(fmt(sp.delta), 7)} → ${fmt(sp.ctx)} ctx  ${sp.ts || '?'}  after: ${sp.causes || '(prompt/attachment only)'}`);
    }
  }

  if (hookLog) {
    console.log(`\nHOOK LOG join (${hookLog.rows} rows - identity ledger only, tokens come from the transcript)`);
    for (const [tool, t] of Object.entries(hookLog.byTool).sort((a, b) => b[1].calls - a[1].calls).slice(0, 10)) {
      const top = Object.entries(t.details).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, n]) => `${d}×${n}`).join(', ');
      console.log(`  ${pad(tool, 28)} ${rpad(t.calls, 5)}  ${top}`);
    }
    const ledgerVer = ledgerVersionText(hookLog);
    if (ledgerVer) console.log(`  stack loaded: ${ledgerVer} (the hook's own read of the install it ran from)`);
    const j = hookJoinStats(main, agents, hookLog, agg.tools);
    if (j.coverage) {
      console.log(`  coverage: ledger window ${hookLog.firstTs} → ${hookLog.lastTs} spans ~${j.coverage.pct}% of the session`);
      console.log(`  cross-check: ${j.coverage.callPct}% of tool calls are inside the ledger window - ${j.coverage.inWin} of ${j.coverage.calls}${j.coverage.calls !== j.trTools ? ` (${j.trTools} in the file; the rest belong to the fork prefix)` : ''} - vs ${hookLog.rows} ledger rows`);
      if (j.coverage.outside > 0) console.log(`  ${j.coverage.outside} call${j.coverage.outside === 1 ? '' : 's'} outside the ledger window (${j.coverage.tailCalls} after its last row${j.coverage.tailCalls === 0 ? ' - a quiet tail, not lost coverage' : ''}) - two causes, both real: a ledger wired mid-session legitimately misses the head, and a call the HARNESS rejected before PreToolUse (a classifier denial, a schema failure) never reaches a hook at all and can have no row`);
      console.log(`  joined: ${j.coverage.matchedCalls} call(s) - ${j.coverage.matchedById} by tool_use_id, ${j.coverage.matchedByTime} by tool + timestamp within ${j.coverage.latencyMs}ms, ${j.coverage.matchedByDetail} by detail (same tool and detail, between the call and its result)${j.coverage.lagJoined ? `; ${j.coverage.lagJoined} of them stamped outside the ledger window by hook lag, counted covered` : ''}`);
      if (j.coverage.unmatchedCallCount) console.log('  ' + j.coverage.unmatchedCallCount + ' in-window call(s) UNJOINED - no row carrying its tool_use_id, none of the same tool within ' + j.coverage.latencyMs + 'ms, none naming its detail before its result' + (j.coverage.ambiguousCalls ? ` (${j.coverage.ambiguousCalls} of them ambiguous: two rows of that tool sit equally close)` : '') + ': ' + j.coverage.unmatchedCalls.map((c) => c.tool + '@' + c.ts + (c.ambiguous ? ' (ambiguous)' : '') + (c.cause ? ` (${c.cause})` : '')).join(', ') + ' - a call the harness rejected before PreToolUse leaves no row, so unjoined is reported rather than guessed');
      if (j.coverage.unmatchedRowCount) console.log('  ' + j.coverage.unmatchedRowCount + ' ledger row(s) with no transcript call: ' + j.coverage.unmatchedRows.map((c) => c.tool + '@' + c.ts).join(', ') + ' - an ask or a call the transcript never wrote');
      if (j.coverage.unmatched > 0) console.log(`  ${j.coverage.unmatched} in-window call${j.coverage.unmatched === 1 ? '' : 's'} with no ledger row - check each call's own tool_result for a Blocked:/error string (harness-level blocks and input-validation failures never reach PreToolUse) before calling it a gap`);
    } else {
      console.log(`  cross-check: transcript saw ${j.trTools} tool calls vs ${hookLog.rows} hook rows (ledger rows carry no timestamps, so window coverage is unavailable)`);
    }
  }
}
