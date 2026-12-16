// analyzeTranscript's nested steps, lifted to module scope: each takes the context first (Rule L1).

import { SAVE_WINDOW, STREAK_LONG, STREAK_SHORT, STREAK_TURNS } from './constants.mts';
import { maskSecrets } from './format.mts';
import { correctionMarker } from './text.mts';
import type { TranscriptContext } from './transcript-context.mts';
import type { ModelUsage, Row } from './types.mts';

// The ["…/hooks/<file>.js"] bracket is an ATTRIBUTION signal, never the test for a denial: the
// JSON permission-decision route carries no bracket at all. An unattributable denial still counts,
// it just lands in its own bucket - the transcript alone records which TOOL was denied, never
// which hook, and that is the whole reason the hook-block ledger exists.
export const attributeDenial = (ctx: TranscriptContext, text: string, ts: string | undefined): void => {
  // The bracket the harness prints is `[node "<path>/hooks/<file>.js"]` - the interpreter, a
  // SPACE, then the quoted path. The first shape of this pattern allowed no space before the
  // quote and required the quote to sit right after `[`, so it matched none of the 90 real stack
  // denials in the audit corpus and every one of them landed in `(unattributed)` - the bucket
  // meant for the JSON permission-decision route, which made a working attribution look absent.
  // Windows paths arrive backslashed, so both separators are accepted.
  const m = /\[[^\]]*[\/\\]hooks[\/\\]([A-Za-z0-9._-]+\.js)/.exec(text);
  const key = m ? m[1] ?? '' : '(unattributed)';
  ctx.s.denialsByHook = ctx.s.denialsByHook || {};
  ctx.s.denialsByHook[key] = (ctx.s.denialsByHook[key] || 0) + 1;
  // A denial the bracket cannot name is still attributable from the OUTSIDE: every guard writes
  // its own block-ledger row within milliseconds of denying (measured: 0.3s on the case that
  // filed this). Keep the timestamp so the report can join it instead of naming a phantom guard.
  if (!m && ts) (ctx.s.unattributedDenials = ctx.s.unattributedDenials || []).push(ts);
};

export const continuesRun = (ctx: TranscriptContext, t: string): boolean => t.length <= 60 && ctx.CONTINUATION_RE.test(t);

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
  if (!continuesRun(ctx, t)) {
    if (ctx.lastSkill) ctx.s.skillTimeline.push({ ts: ts || null, skill: null });
    ctx.lastSkill = null;
  }
  const interrupt = /^\[Request interrupted by user/.test(t);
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

export const bump = (ctx: TranscriptContext, o: Row, ruleFile: string, key: 'records' | 'shellNotices' | 'loaderBlocks'): void => {
  const e = ctx.s.ruleAttachments[ruleFile] || (ctx.s.ruleAttachments[ruleFile] = { records: 0, shellNotices: 0, loaderBlocks: 0, firstTs: null });
  e[key] += 1;
  if (o.timestamp && (!e.firstTs || o.timestamp < e.firstTs)) e.firstTs = o.timestamp;
};

export const sum = (ctx: TranscriptContext, o: Row, k: keyof ModelUsage): number => Object.values(o.modelUsage ?? {}).reduce((n, v) => n + ((v && v[k]) || 0), 0);

export const cut = (ctx: TranscriptContext, v: unknown, n: number): string => maskSecrets(v).slice(0, n);

// Harness-injected user turns (task notifications, system reminders) are not the
// person typing: counting them inflated userPrompts and manufactured unheld-stop
// candidates out of background-task completions (measured: a clean session reported
// 1 candidate whose 'user turn' was a task-notification landing after the close).
// The harness's own UserPromptSubmit hook already implements the right discriminator, and it
// is a POSITIVE one: origin.kind === 'human'. Counting by exclusion list inflated the prompt
// count by up to 500% across 12 bundles - it missed <command-name>, <local-command-stdout>,
// isCompactSummary, and the sibling records one typed turn produces. The list stays as the
// fallback for a transcript generation that carries no origin, and it is only as good as its
// enumeration: <local-command-caveat> (117 occurrences in the 489-transcript audit corpus)
// and <fork-boilerplate> were still missing, each one manufacturing a free-text user turn -
// which is what an unheld-stop candidate is built from (285 candidates across that corpus).
export const isInjectedText = (ctx: TranscriptContext, o: Row, txt: string): boolean => (o.origin
  ? o.origin.kind !== 'human'
  : /^\s*<(task-notification|system-reminder|teammate-message|background-task|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|fork-boilerplate)\b/.test(txt))
  || o.isCompactSummary === true;

// One typed turn can emit several user records sharing a parentUuid (the command marker, its
// message, its stdout). The first one counts; the rest are the same turn.
export const firstOfTurn = (ctx: TranscriptContext, o: Row) => {
  if (!o.parentUuid) return true;
  if (ctx.promptParents.has(o.parentUuid)) return false;
  ctx.promptParents.add(o.parentUuid);
  return true;
};

export const resolveParent = (ctx: TranscriptContext, k: string): string => { const seen = new Set<string>(); while (ctx.companionOf[k] && !seen.has(k)) { seen.add(k); k = ctx.companionOf[k] ?? k; } return k; };
