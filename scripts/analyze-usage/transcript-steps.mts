// the steps several row readers share: denials, human turns, compactions, stop candidates, companion skills.

import { SAVE_WINDOW, STREAK_LONG, STREAK_SHORT, STREAK_TURNS } from './constants.mts';
import { maskSecrets } from './format.mts';
import { correctionMarker } from './text.mts';
import { CONTINUATION_MAX_CHARS, CONTINUATION_RE, DENIAL_HOOK_RE, INJECTED_TEXT_RE, INTERRUPT_MARKER } from './transcript-constants.mts';
import type { TranscriptContext } from './transcript-context.mts';
import type { ModelUsage, Row } from './types.mts';

// The ["…/hooks/<file>.js"] bracket is an ATTRIBUTION signal, never the test for a denial: the
// JSON permission-decision route carries no bracket at all. An unattributable denial still counts,
// it just lands in its own bucket - the transcript alone records which TOOL was denied, never
// which hook, and that is the whole reason the hook-block ledger exists.
export const attributeDenial = (ctx: TranscriptContext, text: string, ts: string | undefined): void => {
  const m = DENIAL_HOOK_RE.exec(text);
  const key = m ? m[1] ?? '' : '(unattributed)';
  ctx.s.denialsByHook[key] = (ctx.s.denialsByHook[key] || 0) + 1;
  // A denial the bracket cannot name is still attributable from the OUTSIDE: every guard writes
  // its own block-ledger row within milliseconds of denying (measured: 0.3s on the case that
  // filed this). Keep the timestamp so the report can join it instead of naming a phantom guard.
  if (!m && ts) (ctx.s.unattributedDenials = ctx.s.unattributedDenials || []).push(ts);
};

// A Stop hook's denial is a user row with no tool_result, so no error count sees it.
export const countStopBlock = (ctx: TranscriptContext, text: string, ts: string | undefined): void => {
  ctx.s.stopHookBlocks += 1;
  attributeDenial(ctx, text, ts);
};

// A continuation opens no new phase, so the carried skill stamp survives it; any other human turn ends the carry.
const continuesRun = (t: string): boolean => t.length <= CONTINUATION_MAX_CHARS && CONTINUATION_RE.test(t);

export const onHumanTurn = (ctx: TranscriptContext, typed: unknown, ts: string | null | undefined): void => {
  ctx.turnHadCheck = false;
  const t = String(typed || '').trim();
  if (!t || /^</.test(t)) return;
  // A human turn closes one reply for every correction still waiting on a memory store.
  ctx.pendingSaves = ctx.pendingSaves.filter((p) => {
    p.left -= 1;
    if (p.left > 0) return true;
    ctx.s.efficiency.correctionsUnsaved.push(p.ts);
    return false;
  });
  if (!continuesRun(t)) {
    if (ctx.lastSkill) ctx.s.skillTimeline.push({ ts: ts || null, skill: null });
    ctx.lastSkill = null;
  }
  const interrupt = t.startsWith(INTERRUPT_MARKER);
  ctx.turns.push({ role: 'user', len: t.length, interrupt });
  // the loose pair first: the answer before this turn, consecutive assistant rows merged
  {
    let j = ctx.turns.length - 2, alen = 0;
    while (j >= 0 && ctx.turns[j]?.role === 'assistant') { alen += ctx.turns[j]?.len ?? 0; j -= 1; }
    if (alen >= STREAK_LONG) {
      ctx.s.efficiency.longAnswered += 1;
      if (t.length <= STREAK_SHORT) ctx.s.efficiency.correctionTurns += 1;
    }
  }
  // A correction waiting on a save: the hook's single-turn test - an answer before it (an
  // interruption row between them does not count), at most STREAK_SHORT chars, a marker.
  if (!interrupt && t.length <= STREAK_SHORT && correctionMarker(t)) {
    let k = ctx.turns.length - 2;
    while (k >= 0 && ctx.turns[k]?.role === 'user' && ctx.turns[k]?.interrupt) k -= 1;
    if (k >= 0 && ctx.turns[k]?.role === 'assistant') ctx.pendingSaves.push({ ts: ts || null, left: SAVE_WINDOW });
  }
  let streak = 0;
  for (let i = ctx.turns.length - 1; i >= 1; i -= 2) {
    const u = ctx.turns[i], a = ctx.turns[i - 1];
    if (!u || !a) break;
    if (u.role !== 'user' || a.role !== 'assistant' || u.len === 0 || u.len > STREAK_SHORT || a.len < STREAK_LONG) break;
    streak += 1;
  }
  if (streak === STREAK_TURNS) ctx.s.efficiency.correctionStreaks.push(ts || null);
};

export const openCompactionTracker = (ctx: TranscriptContext, ts: string | undefined): void => {
  ctx.afterCompaction = true;
  ctx.liveImgTok = 0;                // the summary carries no image
  ctx.rereadTrackers.push({ ts: ts || null, before: new Set(ctx.readPaths), seen: new Set<string>(), files: 0, chars: 0 });
};

export const stopCandidate = (ctx: TranscriptContext, ts: string | undefined): void => { if (ctx.prevAssistantNoTool) { if (ctx.stopFlowOpen) ctx.s.unheldStopCandidates.push({ stopTs: ctx.prevAssistantNoTool, userTs: ts || null }); ctx.prevAssistantNoTool = null; } };

export const countRuleAttach = (ctx: TranscriptContext, o: Row, ruleFile: string, key: 'records' | 'shellNotices' | 'loaderBlocks'): void => {
  const e = ctx.s.ruleAttachments[ruleFile] || (ctx.s.ruleAttachments[ruleFile] = { records: 0, shellNotices: 0, loaderBlocks: 0, firstTs: null });
  e[key] += 1;
  if (o.timestamp && (!e.firstTs || o.timestamp < e.firstTs)) e.firstTs = o.timestamp;
};

// One field of a cost-state row, added up over its models.
export const sumModelUsage = (o: Row, k: keyof ModelUsage): number => Object.values(o.modelUsage ?? {}).reduce((n, v) => n + ((v && v[k]) || 0), 0);

// Masked before the cut: a slice through a token leaves a prefix the shape regex can no longer see.
export const maskedCut = (v: unknown, n: number): string => maskSecrets(v).slice(0, n);

// A row the harness wrote (a task notification, a system reminder, a command's marker) is no turn of the person. The
// row's own mark answers first: `origin.kind` is 'human' for a typed turn. The tag list is the fallback for a transcript
// whose rows carry no origin.
export const isInjectedText = (o: Row, txt: string): boolean => (o.origin
  ? o.origin.kind !== 'human'
  : INJECTED_TEXT_RE.test(txt))
  || o.isCompactSummary === true;

// One typed turn can emit several user records sharing a parentUuid (the command marker, its
// message, its stdout). The first one counts; the rest are the same turn.
export const firstOfTurn = (ctx: TranscriptContext, o: Row): boolean => {
  if (!o.parentUuid) return true;
  if (ctx.promptParents.has(o.parentUuid)) return false;
  ctx.promptParents.add(o.parentUuid);
  return true;
};

// The flow a companion skill was loaded for, through any chain of them.
export const resolveParent = (ctx: TranscriptContext, k: string): string => { const seen = new Set<string>(); while (ctx.companionOf[k] && !seen.has(k)) { seen.add(k); k = ctx.companionOf[k] ?? k; } return k; };
