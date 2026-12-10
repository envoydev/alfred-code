// the markdown report skeleton.

import path from 'node:path';
import { computeAggregates, efficiencyRows } from './aggregates.mts';
import { CTX_WARN, SHELL_PROBES } from './constants.mts';
import { approxTok, dur, fmt } from './format.mts';
import { hookJoinStats, joinUnattributedDenials } from './hook-join.mts';
import type { InventoryUse } from './inventory-use.mts';
import { evidenceLines, evidenceTotals, ledgersText, runLines } from './ledgers.mts';
import { conformanceSection, inventoryMarkdown, vintageMarkdown } from './markdown-parts.mts';
import { fmtUsd } from './prices.mts';
import { blockSplit } from './probes.mts';
import { floorPromptTok, floorShare, hookTimeoutRows, idleTailLine, imageLine, instructionsBreakdown, interruptLine, rewriteLine, windowSource } from './report-lines.mts';
import { ctxOf } from './tally.mts';
import type { AgentStats, BlockLedger, Conformance, HookLog, ReportSources, Stats, Tally, TimeWindow } from './types.mts';

export function printMarkdown(main: Stats, agents: AgentStats[], hookLog: HookLog | null | undefined, window: TimeWindow | null | undefined, blockLedger: BlockLedger | null | undefined, invUse: InventoryUse | null | undefined, conformance: Conformance | null | undefined, sources: ReportSources = {}): void {
  const extraFacts: string[] = [];
  if (main.peakCtx) extraFacts.push(`- **Peak context** ${fmt(main.peakCtx)} tokens per message${main.peakCtxAt ? ` (at ${main.peakCtxAt})` : ''} - every fresh-session threshold is measured against this, not the average.`);
  if (main.thinkingTokens) extraFacts.push(`- **Thinking** ${fmt(main.thinkingTokens)} tokens (\`cost-state.modelUsage\`) - billed, attributable to no single message.`);
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    const ins = instructionsBreakdown(main);
    if (ins) {
      extraFacts.push(`- **Instructions at session start**: ${ins.files} file(s), ${ins.chars} chars (~${fmt(approxTok(ins.chars))} tok) - ${ins.rows.map((r) => `\`${r.file}\` ${r.chars}`).join(', ')}.`);
      if (ins.twice.length) extraFacts.push(`- **Loaded twice** under a renamed rule's old and new name: ${ins.twice.map((t) => `\`${t.old}\` + \`${t.now}\``).join(', ')} - ~${fmt(approxTok(ins.twiceChars))} tokens of the floor are the stale copies.`);
    }
    extraFacts.push(`- **Standing inventory** ~${fmt(main.floorCtx)} tokens/message (system prompt + tool schemas + CLAUDE.md + always-on rules) - paid on EVERY message${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}, and re-paid in full after every compaction.${own ? ` Of it, ~${fmt(own)} is the session's own first prompt (typed text + slash expansion, chars/4), so the install's floor is ~${fmt(main.floorCtx - own)}.` : ''}`);
  }
  {
    const src = windowSource(main);
    if (src) extraFacts.push(`- **Model (with window suffix)** ${src} - the assistant messages strip the suffix, and it is what picks the context tier.`);
    const il = interruptLine(main);
    if (il) extraFacts.push(`- **Interrupts** ${il.replace(/^user interrupts /, '')}`);
  }
  if (main.totalCostUSD != null) extraFacts.push(`- **Billed** $${Number(main.totalCostUSD).toFixed(2)} (\`cost-state\`).`);
  if (main.untranscribed) extraFacts.push('- **Untranscribed calls** cost-state cache-read ' + fmt(main.costState?.cacheRead) + ' vs transcript ' + fmt(main.total.cacheRead) + (main.untranscribed.seatsCacheRead ? ' + seats ' + fmt(main.untranscribed.seatsCacheRead) : '') + ' - gap ' + fmt(main.untranscribed.cacheRead) + (main.untranscribed.contexts != null ? ' (~' + main.untranscribed.contexts + 'x the peak context)' : '') + ': the harness' + String.fromCharCode(39) + 's post-turn recap or compaction call(s) are billed and written to no transcript row.');
  if (main.forkPrefix && main.forkPrefix.msgs) extraFacts.push('- **Fork prefix** ' + main.forkPrefix.msgs + ' msgs / ' + fmt(main.forkPrefix.cacheRead) + ' cache-read / ' + main.forkPrefix.toolCalls + ' tool calls carry another session' + String.fromCharCode(39) + 's id (' + main.forkPrefix.sessionIds.join(', ') + ') - a copied prefix, counted under that transcript; this file' + String.fromCharCode(39) + 's own tail is ' + (main.total.msgs - main.forkPrefix.msgs) + ' msgs / ' + fmt(main.total.cacheRead - main.forkPrefix.cacheRead) + ' cache-read.');
  if (main.stopHookBlocks) extraFacts.push(`- **Stop-hook denials** ${main.stopHookBlocks} - meta user TEXT, not tool results, so absent from the \`hook-blk\` column.`);
  if (main.harnessDenials) extraFacts.push(`- **Harness denials** ${main.harnessDenials} - the auto-mode classifier, a foreground \`sleep\`, or a tool-schema failure. They read as a block and no stack hook ran: excluded from \`hook-blk\`, and never charged to a guard.`);
  {
    const byHook = Object.entries(main.denialsByHook || {}).sort((a, b) => b[1] - a[1]);
    if (byHook.length) extraFacts.push(`- **Denials by hook**: ${byHook.map(([h, n]) => `\`${h}\` x${n}`).join(', ')} - the bracket is attribution only; \`(unattributed)\` is the JSON permission route.`);
    const dj = joinUnattributedDenials(main, blockLedger);
    if (dj.matched) extraFacts.push(`- **Unattributed denials joined by ledger timestamp** (within ${Math.round(dj.worstMs)}ms): ${Object.entries(dj.joined).map(([h, n]) => `\`${h}\` x${n}`).join(', ')}${dj.matched < dj.total ? ` - ${dj.total - dj.matched} still unattributed.` : '.'}`);
  }
  for (const c of main.compactionEvents || []) {
    extraFacts.push(`- **Compaction** ${c.ts || '?'}: ${c.pre != null ? fmt(c.pre) : '?'} -> ${c.post != null ? fmt(c.post) : '?'} tokens, dropped ${c.dropped != null ? fmt(c.dropped) : '?'}${c.durationMs ? `, ${dur(c.durationMs)}` : ''}${c.idle ? ' (auto, idle)' : ''}.`);
  }
  const agg = computeAggregates(main, agents);
  const out: string[] = [];
  const span = main.firstTs && main.lastTs ? new Date(main.lastTs).getTime() - new Date(main.firstTs).getTime() : null;
  const mdTally = (label: string, t: Tally): string => `| ${label} | ${fmt(t.input)} | ${fmt(t.cacheCreate)} | ${fmt(t.cacheRead)} | ${fmt(t.output)} | ${t.msgs} | ${fmt(ctxOf(t))} |`;

  out.push(`# Stack usage report - session \`${path.basename(main.file, '.jsonl')}\``, '');
  out.push('Generated by `analyze-usage.js --report-md` - every number in the tables below is the');
  out.push("analyzer's own output. Fill ONLY the marked judgment sections; a claim there must cite a");
  out.push('table row above, or a transcript measurement labeled as such.', '');
  if (window) out.push(`> Windowed: ${window.fromStr || 'start'} → ${window.toStr || 'end'} (subagents dispatched outside the window are excluded)`, '');

  out.push('## Environment', '');
  out.push('| | |', '|---|---|');
  out.push(`| Session window | ${main.firstTs || '?'} → ${main.lastTs || '?'} (${dur(span)})${main.idleTail ? `; ${idleTailLine(main)}` : ''} |`);
  if (main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs) {
    out.push(`| Active window (since last /clear) | ${main.clearTs} → ${main.lastTs} (${dur(new Date(main.lastTs ?? 0).getTime() - new Date(main.clearTs).getTime())}) - use this, not the raw span, for duration claims |`);
  }
  if (main.ccVersion) out.push(`| Claude Code (this session's transcript) | ${main.ccVersion} |`);
  out.push(`| Volume | ${main.userPrompts} user prompts${main.queuedPrompts ? ` (${main.queuedPrompts} queued while the model worked)` : ''} · ${main.total.msgs} API messages · ${main.compactions} compactions · ${main.apiErrors} API errors |`);
  {
    const evs = (main.apiErrorEvents || []).filter((e) => e.ctx != null);
    if (evs.length) out.push(`| API errors fired at ctx | ${evs.slice(0, 5).map((e) => `~${fmt(e.ctx)}`).join(', ')}${evs.length > 5 ? ` … +${evs.length - 5} more` : ''} - a cluster at high ctx is context pressure, not provider flakiness |`);
  }
  out.push(`| Git commits (Bash occurrence count) | ${main.gitCommits || 0}${main.prMerges ? ` (+${main.prMerges} pr-merge)` : ''} |`);
  if (main.unheldStopCandidates && main.unheldStopCandidates.length) {
    const cands = main.unheldStopCandidates;
    out.push(`| Unheld-stop candidates | ${cands.length} (free-text user turn right after a no-tool end_turn; check each against the active skill's stop contract): ${cands.slice(0, 10).map((c) => `${c.stopTs}→${c.userTs || '?'}`).join(', ')}${cands.length > 10 ? ` … +${cands.length - 10} more` : ''} |`);
  }
  out.push(`| Models (main) | ${Object.entries(main.byModel).map(([m, t]) => `\`${m}\` ×${t.msgs}`).join(', ') || '-'} |`);
  out.push(`| Subagent transcripts | ${agents.length} |`);
  out.push(`| Hook ledger | ${hookLog ? `joined (${hookLog.rows} rows)` : 'absent - identity attribution unavailable, not inferred; the tool-usage ledger records only with ALFRED_CODE_INSTRUMENT=1 (default 0)'} |`);
  if (sources.ledgers) out.push(`| Ledgers read | ${ledgersText(sources.ledgers, sources.dir)} |`);
  out.push('');
  if (extraFacts.length) out.push('', ...extraFacts, '');

  out.push('## Evidence coverage', '');
  if (sources.evidence && !sources.evidence.error) {
    out.push(`_The collector's receipt (\`collected.json\`, written ${sources.evidence.collectedAt || '?'}): ${evidenceTotals(sources.evidence)}. One row per store it looked for. An \`absent\` row's why is the reason the store is missing - never a measured zero._`, '');
    out.push('| store | status | count | why |', '|---|---|---|---|');
    for (const r of sources.evidence.rows) out.push(`| ${r.id} | ${r.status} | ${r.count} | ${String(r.why).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')} |`);
    out.push('');
  } else {
    out.push(...evidenceLines(sources.evidence), '');
  }

  vintageMarkdown(invUse, main, out, hookLog);

  out.push('## Tokens (deduped per API message; ctx/msg = avg context re-sent per call)', '');
  out.push('| scope | input | cache-write | cache-read | output | msgs | ctx/msg |', '|---|---|---|---|---|---|---|');
  out.push(mdTally('main session', main.total));
  for (const [m, t] of Object.entries(main.byModel)) out.push(mdTally(`- ${m}`, t));
  if (agents.length) { out.push(mdTally(`subagents (${agents.length})`, agg.agentTotal)); out.push(mdTally('**TOTAL**', agg.grand)); }
  out.push('');
  if (ctxOf(main.total) > CTX_WARN) {
    out.push(`> ! avg context/msg ${fmt(ctxOf(main.total))} - the cost driver is carried-forward conversation, not tool output: run pipeline steps in fresh sessions that resume from the plan file instead of one long chat.`, '');
  }

  if (agents.length) {
    out.push('## Subagent dispatches (exact per-dispatch cost, grouped by agent type)', '');
    out.push('| agent type | n | output | cache-read | msgs | cost | wall | top tools |', '|---|---|---|---|---|---|---|---|');
    for (const [type, g] of Object.entries(agg.byType).sort((a, b) => b[1].tally.output - a[1].tally.output)) {
      const top = Object.entries(g.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      const waves = g.n > 1 && g.span > g.wall * 1.5 ? `, dispatched in waves over ${dur(g.span)}` : '';
      out.push(`| ${type} | ${g.n} | ${fmt(g.tally.output)} | ${fmt(g.tally.cacheRead)} | ${g.tally.msgs} | ${agg.cost.error ? '-' : fmtUsd(g.cost)} | ${dur(g.wall)}${g.n > 1 ? ` (seat-time ${dur(g.seatMs)}${waves})` : ''} | ${top} |`);
    }
    out.push('');
  }

  if (agg.skillRows.length) {
    out.push('## Skills (attribution split main vs sub)', '');
    out.push('A `sub:` row names the seat types carrying the stamp - a seat type foreign to the skill is');
    out.push('stamp bleed from an adjacent run: report it as bleed, never charge it to the skill.');
    out.push('`cmd` = slash invocations counted from command markers; `(N carried)` = msgs attributed by');
    out.push('carry-forward after the stamp dropped at a task-notification - inferred, not stamped.');
    out.push('`(+N via companion loads)` = msgs a nested in-protocol reference load would have stolen,');
    out.push('folded back into the invoking skill, and `folded -> <skill>` on the companion row itself -');
    out.push('its cost is charged there, so the row is not a run that cost nothing; `carry likely stale` = an unbroken 30+-msg carry run -');
    out.push("a frozen stamp absorbing later phases, flag it, don't charge it.", '');
    out.push('| skill | cmd | calls | result | attr msgs | attr out | attr cache-rd |', '|---|---|---|---|---|---|---|');
    for (const r of agg.skillRows) {
      const carried = r.mAttr.carriedMsgs ? ` (${r.mAttr.carriedMsgs} carried${(r.mAttr.maxCarryRun ?? 0) >= 30 ? ', carry likely stale' : ''})` : '';
      const comp = r.mAttr.companionMsgs ? ` (+${r.mAttr.companionMsgs} via companion loads, ~${fmt(r.mAttr.companionOut || 0)} of the out)` : '';
      const folded = r.folded && !r.mAttr.msgs;
      const msgCell = folded ? `folded -> ${r.folded}` : `${r.mAttr.msgs}${carried}${comp}`;
      out.push(`| ${r.skill} | ${r.cmd || ''} | ${r.inv.calls} | ~${fmt(approxTok(r.inv.injectedChars))} | ${msgCell} | ${folded ? '-' : fmt(r.mAttr.output)} | ${folded ? '-' : fmt(r.mAttr.cacheRead)} |`);
      if (r.sub.msgs) {
        const seats = Object.entries(r.sub.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
        out.push(`| - sub: ${seats} | | | | ${r.sub.msgs} | ${fmt(r.sub.output)} | ${fmt(r.sub.cacheRead)} |`);
      }
    }
    if (agg.unattributed.n || agg.unattributed.selfInvoked) {
      const types = Object.entries(agg.unattributed.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
      const guesses = Object.entries(agg.unattributed.guesses).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ');
      const self = agg.unattributed.selfInvoked ? ` +${agg.unattributed.selfInvoked} more stamped only by their own Skill calls.` : '';
      if (agg.unattributed.n) out.push('', `> ${agg.unattributed.n} dispatched seat${agg.unattributed.n === 1 ? '' : 's'} carry no skill stamp and are uncosted in the rows above: ${types}${guesses ? `; dispatch-window suggests ${guesses} - inferred, cite as such, never charge` : ''} - attribution coverage, not fewer dispatches (cross-check the Subagent dispatches table).${self}`);
      else out.push('', `>${self}`);
    }
    out.push('');
  }

  const docEntries = Object.entries(agg.docRows).sort((a, b) => (b[1].main + b[1].agents) - (a[1].main + a[1].agents));
  if (docEntries.length || agg.inject || agg.attach) {
    out.push('## Generated docs (reads = orientation happening, writes = capture/loop maintenance)', '');
    out.push('_A **lower bound**. This table reads the Bash command text, so doc I/O routed through a script the session WROTE and then ran is invisible to it - measured at 5 reported against >=53 real. When a session writes its own helper, name that script here and treat the counts as a floor. A `docs.js` section read or write is counted from the call\'s own output (the file it names), in the via-Bash cell._', '');
    out.push('| doc | main-reads | agent-reads | writes | via Bash (r/w) |', '|---|---|---|---|---|');
    for (const [rel, r] of docEntries) out.push(`| ${rel} | ${r.main} | ${r.agents} | ${r.writes} | ${(r.bashReads || r.bashWrites) ? `${r.bashReads || 0}/${r.bashWrites || 0}${r.docsJs ? ` (${r.docsJs} by docs.js)` : ''}` : ''} |`);
    if (agg.attach) out.push(`| (style rule attached on file touch) | - | - | ×${agg.attach} | |`);
    if (agg.inject) out.push(`| (style injected by legacy hook) | - | - | ×${agg.inject} | |`);
    out.push('');
  }

  const mcpEntries = Object.entries(agg.mcpServers).sort((a, b) => b[1].calls - a[1].calls);
  if (mcpEntries.length) {
    out.push('## MCP (main + subagents)', '');
    out.push('| server | calls | results | errors | top tools |', '|---|---|---|---|---|');
    for (const [server, m] of mcpEntries) {
      const top = Object.entries(m.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      out.push(`| ${server} | ${m.calls} | ~${fmt(approxTok(m.resultChars))} | ${m.errors} | ${top} |`);
    }
    out.push('');
  }

  inventoryMarkdown(invUse, out);

  out.push('## Tools (main + subagents; result volume = what lands back in context)', '');
  out.push('`hook-blk` = PreToolUse denials. A denial is not automatically the gate working - it may be a FALSE POSITIVE, and a false positive costs the denial text plus the whole retried turn. Read the block before scoring it. (Shipped verbatim over sessions whose blocks were 2 of 2 and 3 of 3 false positives, across 11 bundles.)', '');
  out.push('`hook-rw` = calls a PreToolUse hook REWROTE (`updatedInput`) before they ran - what ran is not what the model wrote.', '');
  out.push('| tool | calls | results | errors | declines | hook-blk | hook-rw |', '|---|---|---|---|---|---|---|');
  {
    const rows = Object.entries(agg.tools).sort((a, b) => b[1].resultChars - a[1].resultChars);
    const shown = rows.slice(0, 15).concat(rows.slice(15).filter(([, t]) => t.errors > 0 || t.hookBlocks > 0 || t.rewrites > 0));
    for (const [name, t] of shown) {
      out.push(`| ${name} | ${t.calls} | ~${fmt(approxTok(t.resultChars))} | ${t.errors} | ${t.declines || ''} | ${t.hookBlocks || ''} | ${t.rewrites || ''} |`);
    }
    const rmv = Object.values(agg.tools).reduce((n, t) => n + (t.rmVerifyTails || 0), 0);
    if (rmv) out.push('', `> ${rmv} shell call(s) ended on an \`ls\`/\`test\` verifying an \`rm\` - the non-zero exit there is the removal CONFIRMED, so they are not counted in the errors column.`);
    const img = imageLine(main, agents);
    if (img) out.push('', `> ${img}.`);
    const rw = rewriteLine(main, agents, agg.tools);
    if (rw) out.push('', `> ${rw}.`);
  }
  out.push('');
  {
    const hto = hookTimeoutRows(main, agents);
    if (hto.length) {
      out.push('### Hook timeouts', '');
      out.push('Hook runs the harness CANCELLED - each one gave no verdict: a PreToolUse gate that times out does not gate, and the call runs on.', '');
      out.push('| hook | timed out | cancelled | longest run | event / tool |', '|---|---|---|---|---|');
      for (const r of hto) out.push(`| ${r.hook} | ${r.timedOut} | ${r.cancelled || ''} | ${r.longest} | ${r.where} |`);
      out.push('');
    }
  }
  {
    const errs = Object.entries(agg.tools).filter(([, t]) => (t.errorTs || []).length);
    if (errs.length) {
      out.push('### Errors, by when they landed', '');
      out.push('Attribute each error to the phase that was RUNNING at that time. Measured: two errors at');
      out.push('06:57 were reported as the browser phase\'s, and the browser work started ~07:2x.', '');
      out.push('| tool | errors | timestamps | after a hook rewrite |', '|---|---|---|---|');
      for (const [name, t] of errs) {
        const rw = (t.rewriteErrors || []).map((e) => `${String(e.ts || '?').slice(11, 19)} ${e.hooks.join(' + ')}`).join(', ');
        out.push(`| ${name} | ${t.errors} | ${t.errorTs.slice(0, 6).map((x) => String(x).slice(11, 19)).join(', ')}${t.errorTs.length > 6 ? ` … +${t.errorTs.length - 6}` : ''} | ${rw} |`);
      }
      out.push('');
    }
  }
  if (main.topResults && main.topResults.length) {
    out.push('### Biggest single results', '');
    out.push('Each row is ONE call with its own label - the Bash description the model wrote, the file a');
    out.push('Read named, the seat a dispatch went to - so a result size never has to be mapped back onto');
    out.push('a call by hand (measured: one report re-derived eight of these by eye).', '');
    out.push('| tool | what the call asked for | result | when |', '|---|---|---|---|');
    for (const r of main.topResults.slice(0, 8)) {
      out.push(`| ${r.name}${r.error ? ' (error)' : ''} | ${r.label || ''} | ~${fmt(approxTok(r.chars))} | ${r.ts || ''} |`);
    }
    out.push('');
  }

  out.push('## Efficiency scorecard (machine-written; judge the rate, never the presence)', '');
  out.push('Each row measures the session against one practice - the official Claude Code guidance and the stack\'s own audits agree on all of them. A number here is not yet a finding: the row says what to open before it becomes one.', '');
  out.push('| practice | measured | what it tests |', '|---|---|---|');
  for (const r of efficiencyRows(main, agg, blockLedger)) out.push(`| ${r.practice} | ${r.measured.replace(/\|/g, '\\|')} | ${r.tests.replace(/\|/g, '\\|')} |`);
  out.push('');

  if (main.spikes.length) {
    out.push('## Context spikes (main session)', '');
    out.push('| Δ | to ctx | when | after |', '|---|---|---|---|');
    for (const sp of main.spikes) out.push(`| +${fmt(sp.delta)} | ${fmt(sp.ctx)} | ${sp.ts || '?'} | ${sp.causes || '(prompt/attachment only)'} |`);
    out.push('');
  }

  if (hookLog) {
    const j = hookJoinStats(main, agents, hookLog, agg.tools);
    out.push('## Hook-log join (identity ledger; tokens come from the transcript)', '');
    if (j.coverage) {
      out.push(`- Coverage: ledger window ${hookLog.firstTs} → ${hookLog.lastTs} spans ~${j.coverage.pct}% of the session.`);
      out.push(`- Cross-check: ${j.coverage.callPct}% of tool calls are inside the ledger window - ${j.coverage.inWin} of ${j.coverage.calls}${j.coverage.calls !== j.trTools ? ` (${j.trTools} in the file; the rest belong to the fork prefix)` : ''} - vs ${hookLog.rows} ledger rows.`);
      if (j.coverage.outside > 0) out.push(`- ${j.coverage.outside} call${j.coverage.outside === 1 ? '' : 's'} outside the ledger window (${j.coverage.tailCalls} after its last row${j.coverage.tailCalls === 0 ? ' - a quiet tail, not lost coverage' : ''}) - two causes, both real: a ledger wired mid-session legitimately misses the head, and a call the HARNESS rejected before PreToolUse (a classifier denial, a schema failure) never reaches a hook and can have no row.`);
      out.push(`- joined: ${j.coverage.matchedCalls} call(s) - ${j.coverage.matchedById} by \`tool_use_id\`, ${j.coverage.matchedByTime} by tool + timestamp within ${j.coverage.latencyMs}ms, ${j.coverage.matchedByDetail} by detail (same tool and detail, between the call and its result)${j.coverage.lagJoined ? `; ${j.coverage.lagJoined} of them stamped outside the ledger window by hook lag, counted covered` : ''}`);
      if (j.coverage.unmatchedCallCount) out.push('- ' + j.coverage.unmatchedCallCount + ' in-window call(s) UNJOINED - no row carrying its `tool_use_id`, none of the same tool within ' + j.coverage.latencyMs + 'ms, none naming its detail before its result' + (j.coverage.ambiguousCalls ? ` (${j.coverage.ambiguousCalls} ambiguous: two rows of that tool sit equally close)` : '') + ': ' + j.coverage.unmatchedCalls.map((c) => c.tool + '@' + c.ts + (c.ambiguous ? ' (ambiguous)' : '') + (c.cause ? ` (${c.cause})` : '')).join(', ') + ' - an unjoinable call is reported unjoined, never joined to a neighbouring row. A call the harness rejected before PreToolUse leaves no row at all.');
      if (j.coverage.unmatchedRowCount) out.push('- ' + j.coverage.unmatchedRowCount + ' ledger row(s) with no transcript call: ' + j.coverage.unmatchedRows.map((c) => c.tool + '@' + c.ts).join(', ') + ' - an ask or a call the transcript never wrote.');
      if (j.coverage.unmatched > 0) out.push(`- ${j.coverage.unmatched} in-window call${j.coverage.unmatched === 1 ? '' : 's'} with no ledger row - check each call's own tool_result for a Blocked:/error string (harness-level blocks and input-validation failures never reach PreToolUse) before calling it a gap.`);
    } else {
      out.push(`- ${j.trTools} transcript tool calls vs ${hookLog.rows} ledger rows (ledger rows carry no timestamps, so window coverage is unavailable).`);
    }
    out.push('');
  }

  // The markdown emitter never received the ledger at all, so the bundle reports the sweeps
  // actually read carried no guard-block section - 7 confirmations, while the terminal report
  // printed one from the same data.
  out.push('## Guard blocks - FILL IN (which guard fired; a block costs its denial text plus the retried turn)', '');
  if (blockLedger && blockLedger.rows) {
    out.push('_A block is not automatically the gate working. A FALSE positive is the most expensive event in this table - it costs the denial plus the whole retried turn - so read each top reason and say whether it stopped honest work._', '');
    out.push('_Answer that below the table: one line per ROW, saying whether that reason caught something or stopped honest work._', '');
    out.push('_ONE ROW PER DISTINCT REASON, not per hook: a reason carries the file the denial named, so two reasons under one hook are two causes and must be judged separately (measured: a report asserted one shared cause across three rows, one of which named a different file and a real credential)._', '');
    out.push('| hook | blocks | event / tool | reason |', '|---|---|---|---|');
    for (const [hook, e] of Object.entries(blockLedger.byHook).sort((a, b) => b[1].blocks - a[1].blocks)) {
      const where = [...e.events].join(',') + (e.tools.size ? ' / ' + [...e.tools].join(',') : '');
      for (const [r, n] of [...e.reasons.entries()].sort((x, y) => y[1] - x[1])) {
        out.push(`| \`${hook}\` | ${n} | ${where} | ${String(r).replace(/\|/g, '\\|')} |`);
      }
    }
    out.push('', `${blockLedger.rows} block(s) total${blockSplit(blockLedger)}.`, '');
    const perRun = runLines(blockLedger);
    if (perRun.length) out.push(...perRun.map((r) => `- \`${r.run}\`: ${r.text}`), '');
  } else if (blockLedger && blockLedger.missing) {
    out.push(`_${blockLedger.missing} (looked for \`<sid>.jsonl\` and \`hook-blocks-<sid>.jsonl\`) - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript. Pass the ledger file itself._`, '');
  } else {
    out.push('_No ledger rows. That means EITHER no guard fired OR the ledger was never written - say which, do not infer. The transcript alone records which TOOL was denied, never which hook._', '');
    out.push('_This is a QUESTION to answer here, in one line, from the ledger test you ran: `no guard fired` (the ledger path was absent AND the Tools table shows no `hook-blk`), or `ledger absent` (there ARE hook-blk denials and the hook that fired is unavailable). Shipped unanswered, verbatim, in audited bundles._', '');
  }
  if (blockLedger && (blockLedger.doneGate || blockLedger.rootCause || blockLedger.correction || blockLedger.rationalization || blockLedger.shellProbes)) {
    out.push('## Probes - log-only (where a method skill or a habit was needed, and what the session did)', '');
    const dg = blockLedger.doneGate;
    if (dg) out.push('| probe | claims over an edit | ran after it | excused by a rule | no tests found | skill loaded, unrun | loaded earlier, unrun | MISSED |', '|---|---|---|---|---|---|---|---|',
      `| done gate | ${dg.claims} | ${dg.ran} | ${dg.byRule} | ${dg.noTests} | ${dg.skillLoaded} | ${dg.inContext} | ${dg.missed} |`, '');
    const rc = blockLedger.rootCause;
    if (rc) out.push('| probe | red streaks | loaded before the fix | in context | preloaded | loaded after the fix | MISSED | no fix after | unmatched | intended red (test-first, not counted) |', '|---|---|---|---|---|---|---|---|---|---|',
      `| root cause | ${rc.streaks} | ${rc.beforeFix} | ${rc.inContext} | ${rc.preloaded} | ${rc.afterFix} | ${rc.missed} | ${rc.noFix} | ${rc.unmatched} | ${rc.intended || 0} |`, '');
    const co = blockLedger.correction;
    if (co) out.push('| probe | correction turns | save line injected | logged only |', '|---|---|---|---|',
      `| correction nudge | ${co.turns} | ${co.injected} | ${co.turns - co.injected} |`, '');
    const ra = blockLedger.rationalization;
    if (ra) out.push('| probe | dismissing closes | after a red run | after a skipped test | after a skip marker | pre-existing | unrelated | flaky or transient | deferred |', '|---|---|---|---|---|---|---|---|---|',
      `| rationalization | ${ra.closes} | ${ra.red} | ${ra.skipped} | ${ra.skipEdit} | ${ra.preExisting} | ${ra.unrelated} | ${ra.flaky} | ${ra.deferred} |`, '');
    for (const [kind, marks] of Object.entries(SHELL_PROBES)) {
      const sp = blockLedger.shellProbes && blockLedger.shellProbes[kind];
      if (sp) out.push('| probe | rows | what it marks |', '|---|---|---|', `| ${kind} | ${sp.rows} | ${marks} |`, '');
    }
  }
  if (conformance) out.push(...conformanceSection(conformance));
  out.push('## Waste analysis - FILL IN', '', '_Ranked by tokens wasted. Every claim cites a table row above, or a transcript measurement labeled as such._', '');
  out.push('## Protocol check - FILL IN', '', "_One verdict per skill run, judged against that skill's own SKILL.md steps, citing the transcript turn that proves it. Mark unavailable rather than inferring._", '');
  out.push('## Efficiency verdict - FILL IN', '');
  out.push('_Two lines, both mandatory, each citing scorecard rows or table rows above:_', '');
  out.push('- **TOKEN VERDICT**: delivered <what the session left behind> / cost <total tokens from the Tokens table> / avoidable <N of M tok, P%> - the avoidable share is a measured number built from the rows above (re-reads, whole-suite output, build-dir reads, cache misses, dispatch overhead), never an adjective. A session that spent heavily and delivered is a PASS - say so.');
  out.push('- **EFFECTIVENESS**: did the work land (the artifact, the commits and whether each was checked), how many corrections it took (the correction-streak row plus every user redirect you read), how many green claims had no check behind them, how many stops were not held (the protocol check\'s sweep 1). One line, numbers with denominators.', '');
  out.push('## Verdict - FILL IN', '', '| skill | worked as intended | biggest strength | biggest waste source | one concrete suggestion |', '|---|---|---|---|---|', '');
  console.log(out.join('\n'));
}
