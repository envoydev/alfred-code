// the totals of one transcript, once its last row is read.

import { messageUsd, priceId, priceTable } from './prices.mts';
import { addUsage, newTally } from './tally.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { resolveParent } from './transcript-steps.mts';
import type { CostBlock, CostError, Dict } from './types.mts';

// Folds each message's usage into the tallies and prices it. A companion skill folds into its parent, resolved
// transitively, so a nested reference load never steals the run.
export function foldUsage(ctx: TranscriptContext): CostBlock | CostError {
  const carryRun: Dict<number> = {};
  const pt = priceTable();
  // A copied fork prefix was billed in the parent session, so its dollars are named apart and
  // never added to this session's cost - the rollup would otherwise bill that run twice.
  const costBlock: CostBlock = { usd: 0, prefixUsd: 0, byModel: {}, unpriced: {}, noSplitMsgs: 0, fastMsgs: 0 };
  const cost: CostBlock | CostError = pt.error ? { error: pt.error } : costBlock;
  for (const r of ctx.msgReg.values()) {
    const modelKey = String(r.model);
    if (pt.error === undefined) {
      const p = pt.byId.get(priceId(r.model));
      const usd = p ? messageUsd(p, r) : 0;
      if (r.foreign) costBlock.prefixUsd += usd;
      else if (!p) costBlock.unpriced[modelKey] = (costBlock.unpriced[modelKey] || 0) + 1;
      else {
        costBlock.usd += usd;
        costBlock.byModel[modelKey] = (costBlock.byModel[modelKey] || 0) + usd;
        if (r.u.cc && !r.split) costBlock.noSplitMsgs += 1;
        if (r.fast) costBlock.fastMsgs += 1;
      }
    }
    const u = { input_tokens: r.u.in, cache_creation_input_tokens: r.u.cc, cache_read_input_tokens: r.u.cr, output_tokens: r.u.out };
    addUsage(ctx.s.total, u);
    if (r.foreign) { ctx.s.forkPrefix.msgs += 1; ctx.s.forkPrefix.cacheRead += r.u.cr; ctx.s.forkPrefix.cacheCreate += r.u.cc; ctx.s.forkPrefix.output += r.u.out; }
    addUsage(ctx.s.byModel[modelKey] || (ctx.s.byModel[modelKey] = newTally()), u);
    if (r.skill) {
      const eff = resolveParent(ctx, r.skill);
      const a = ctx.s.skillAttribution[eff] || (ctx.s.skillAttribution[eff] = { msgs: 0, output: 0, cacheRead: 0, carriedMsgs: 0 });
      a.msgs += 1; a.output += r.u.out; a.cacheRead += r.u.cr;
      if (eff !== r.skill) { a.companionMsgs = (a.companionMsgs || 0) + 1; a.companionOut = (a.companionOut || 0) + r.u.out; }
      if (r.carried) {
        a.carriedMsgs = (a.carriedMsgs || 0) + 1;
        carryRun[eff] = (carryRun[eff] || 0) + 1;
        // A long unbroken carry is a stale stamp absorbing later phases, not the named
        // skill's cost (measured: one stamp froze across 2 full cycles / 1h42m) - surface
        // it so reports flag instead of charging it.
        if ((carryRun[eff] ?? 0) > (a.maxCarryRun || 0)) a.maxCarryRun = carryRun[eff] ?? 0;
      } else carryRun[eff] = 0;
    }
  }
  return cost;
}

// The facts that need the whole file: the corrections left unsaved, the rosters, the session's span, its compactions.
export function settleStats(ctx: TranscriptContext): void {
  // A correction the session ended on, with no store after it, was never saved.
  for (const p of ctx.pendingSaves) ctx.s.efficiency.correctionsUnsaved.push(p.ts);
  // The roster omits a manual-only skill (`disable-model-invocation`), and a slash run that loaded its body proves it
  // was installed all the same.
  if (ctx.rosters.skills) for (const n of Object.keys(ctx.s.slashSkillRuns)) ctx.rosters.skills.add(n);
  // Sets do not survive JSON.stringify - the --json dump is the report's own input.
  ctx.s.availableSkills = ctx.rosters.skills ? [...ctx.rosters.skills].sort() : null;
  ctx.s.availableAgents = ctx.rosters.agents ? [...ctx.rosters.agents].sort() : null;
  // an idle compaction nobody came back from ends the session at the activity before it, not at its own rows
  const lastCompaction = ctx.s.compactionEvents[ctx.s.compactionEvents.length - 1];
  if (lastCompaction && lastCompaction.idle && !ctx.replySinceBoundary && ctx.spanBeforeBoundary) ctx.s.lastTs = ctx.spanBeforeBoundary;
  if (!ctx.s.firstTs) { ctx.s.firstTs = ctx.s.anyFirstTs || null; ctx.s.lastTs = ctx.s.anyLastTs || null; }
  if (ctx.s.lastTs && ctx.s.anyLastTs && Date.parse(ctx.s.anyLastTs) > Date.parse(ctx.s.lastTs)) ctx.s.idleTail = { from: ctx.s.lastTs, to: ctx.s.anyLastTs, rowType: ctx.s.anyLastType };
  delete ctx.s.anyFirstTs; delete ctx.s.anyLastTs; delete ctx.s.anyLastType;
  ctx.s.compactions = ctx.compactMeta > 0 ? ctx.compactMeta : ctx.compactSummary;
  ctx.s.efficiency.compactionRereads = ctx.rereadTrackers.map((c) => ({ ts: c.ts, candidates: c.before.size, files: c.files, chars: c.chars }));
  // The bill sees calls the transcript never records - the harness's post-turn recap is one - so
  // cost-state cache-read exceeds the transcript's by whole contexts (measured: 694,773 vs 590,045,
  // a gap of exactly one peak context). Say so, or the bundle never reconciles to its bill and the
  // gap gets blamed on the tools.
  if (ctx.s.costState && ctx.s.costState.cacheRead > ctx.s.total.cacheRead) {
    const gap = ctx.s.costState.cacheRead - ctx.s.total.cacheRead;
    ctx.s.untranscribed = { cacheRead: gap, contexts: ctx.s.peakCtx ? Math.round((10 * gap) / ctx.s.peakCtx) / 10 : null };
  }
}
