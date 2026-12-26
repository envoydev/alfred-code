// guard-fresh-session-start-entry.mts - the steps lifted out of the top-level entry statements of guard-fresh-session-start-command.mts (Rule L3 of the file-splits plan, task H11).
// A part of that command: each function is a run of statements, or a module-level helper a run needs, that stood in the PreCompact or the SessionStart branch. The statements that block a call (blockCall), the block telemetry, the auto-run contract and the pinned texts stay in the command file.
// The parts hold no state of their own: the command file is imported afresh on every run, so a step reaches per-run state through the cell and takes the locals of the block it came from as parameters.
import fs from 'node:fs';
import nodePath from 'node:path';
import { acwIgnoredNote, sweepOffers } from './guard-fresh-session-start-banner.mts';
import { COMPACT_STATE, FILES_SHOWN, IDLE_NOTE } from './guard-fresh-session-start-base.mts';
import { ledgerRow } from './guard-fresh-session-start-block.mts';
import { activeFlow, boundaryPreTokens, compactPointer, flowStamps, sessionWrites } from './guard-fresh-session-start-flow.mts';
import { UNATTENDED_SKIP, compactHoldFile } from './guard-fresh-session-start-hold.mts';
import { livePlan } from './guard-fresh-session-start-mode.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';

// The context this compaction happened at, kept per project for the fresh-session trigger (fresh-session-settle.mts
// observedCompaction - audit 2026-10-10 C08). PreCompact carries no token count (code.claude.com/docs/en/hooks), so it
// records the last real model call's context; the compact start below adds the boundary row's own `preTokens`. A HELD
// point (fresh-session.mts idleCompaction: a 50-minute gap, perhaps Claude Code's idle compaction) counts toward no trigger
// until the settle pass reads its transcript.
export function recordCompaction(tokens: number, held: boolean) {
  if (typeof guardFreshSessionStartState.fresh.recordCompactPoint === 'function' && tokens) guardFreshSessionStartState.fresh.recordCompactPoint(tokens, guardFreshSessionStartState.fresh.sessionModelId(), { held });
}
export const idleVerdict = (o: { atBoundary?: boolean, preTokens?: number }) => (typeof guardFreshSessionStartState.fresh.idleCompaction === 'function' ? guardFreshSessionStartState.fresh.idleCompaction(o) : { idle: false, held: false });

// PreCompact: the snapshot a resume reads, written to the session's COMPACT-STATE file (`idle` - the first step judged this compaction idle).
export function writeCompactState(idle: boolean) {
  const plan = livePlan();
  const stamps = flowStamps();
  const wrote = sessionWrites();
  const flow = activeFlow();
  const lines = [
    '# COMPACT-STATE - written by guard-fresh-session-start.js at PreCompact, no model call. Read it before re-orienting.',
    `session: ${guardFreshSessionStartState.payload.session_id || ''}`,
    `written: ${new Date().toISOString()}`,
    `trigger: ${guardFreshSessionStartState.payload.trigger || ''}${idle ? ' (idle)' : ''}`,
    `live plan: ${plan || 'none found'}`,
    flow ? `active flow: /${flow.name} (${flow.route === 'slash' ? 'slash command - its body is not re-attached after a compaction' : 'Skill call - the harness re-attaches its body up to 5,000 tokens'})` : 'active flow: none found',
    ...(flow && flow.body ? [`flow body: ${flow.body.split(nodePath.sep).join('/')}`] : []),
    ...(flow && flow.chain && flow.chain.length ? ['open flows:', ...flow.chain.map((r) => `  /${r.name} - ${r.route === 'slash' ? 'slash command' : 'Skill call'}`
      + `${r.body ? ` - body ${r.body.split(nodePath.sep).join('/')}` : ''}${r.route === 'skill' ? ` (${r.chars} chars, ${r.after} Skill calls after it)` : ''}${r.reread ? ' - re-read' : ''}`)] : []),
    stamps.length ? 'flow stamps:' : 'flow stamps: none',
    ...stamps.map((s) => `  ${s.f} - ${s.age} min old`),
    `files written this session (${wrote.length})${wrote.length ? ':' : ''}`,
    ...wrote.slice(0, FILES_SHOWN).map((w) => `  ${w}`),
    ...(wrote.length > FILES_SHOWN ? [`  ... and ${wrote.length - FILES_SHOWN} more`] : []),
  ];
  fs.mkdirSync(nodePath.dirname(COMPACT_STATE()), { recursive: true });
  fs.writeFileSync(COMPACT_STATE(), lines.join('\n') + '\n');
}

// SessionStart carries no run name and nothing measurable - the transcript has just been REPLACED
// by its summary - so the compaction event itself is the evidence, and the offer goes out on it.
// `compactNote` is the command file's COMPACT_NOTE, a const it builds from the cell on each load.
export function compactStart(compactNote: string) {
  if (String(guardFreshSessionStartState.payload.source || '') !== 'compact') process.exit(0);
  const pointer = compactPointer();
  const boundary = boundaryPreTokens();
  // The boundary row's own measurement of where the harness compacted (fresh-session-settle.mts observedCompaction) - held, and
  // no fresh session offered, when it is Claude Code's idle compaction, which no full context caused.
  const verdict = boundary && boundary.trigger === 'auto' ? idleVerdict({ atBoundary: true }) : { idle: false, held: false };
  const idle = verdict.idle;
  // An earlier compaction's boundary (or one with no time) recorded its own point then: only this compaction's is recorded now (12c).
  if (boundary && boundary.trigger === 'auto' && boundary.preTokens && typeof guardFreshSessionStartState.fresh.boundaryFresh === 'function' && guardFreshSessionStartState.fresh.boundaryFresh(boundary.timestamp)) recordCompaction(boundary.preTokens, verdict.held);
  // a configured window this compaction (or an earlier one) shows was not honoured is said here, once (C10)
  const acwNote = acwIgnoredNote();
  const withNote = (t: string) => (acwNote ? (t ? `${t} ${acwNote}` : acwNote) : t);
  // Nobody at the terminal (hook-prelude.mts unattended) has nobody to ask: the pointer, never the offer - and the
  // skipped offer leaves its row (review A, M3). A compaction the USER asked for (`/compact`) is no ceiling reached.
  const quiet = !guardFreshSessionStartState.FRESH_OFF && !idle && guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload);
  if (quiet) ledgerRow({ mode: 'unattended', kind: 'compact-offer', reason: UNATTENDED_SKIP });
  const manual = !!boundary && boundary.trigger === 'manual';
  const after = 'Two more things for the moment after a compaction. The summary above is the harness' + String.fromCharCode(39) + 's own ' +
    'and it is in English: keep answering in the language of the user' + String.fromCharCode(39) + 's own prompts, unless a loaded skill or the personal preferences doc (PERSONAL-PREFERENCES.md) sets the answer language (measured: ' +
    'two sessions switched to English right after compacting). And when a plan or state file is ' +
    'live, re-read its HEADER first - it holds the anchors and the next step - before re-orienting ' +
    'from the code (measured: a resume grepped the tree and read a 10k-char source range before ' +
    'opening the plan whose header already named the ranges).' + (pointer ? ` ${pointer}` : '');
  if (guardFreshSessionStartState.FRESH_OFF || quiet || manual || idle) {
    // Compacting IS this project's answer to a full context (fresh-session.mts COMPACT_INSTEAD): the summary's own
    // 'continue' line stands, and the two notes after it still apply.
    const text = withNote(idle ? `${IDLE_NOTE} ${after}` : manual ? after : guardFreshSessionStartState.COMPACT_INSTEAD ? `${compactNote} Continue the work from the summary. ${after}` : pointer);
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
    process.exit(0);
  }
  // The one-shot hold the first changing call meets (compactHold), keyed by the transcript's size now: an ask
  // answered past it releases it.
  try {
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0 }));
    sweepOffers();
  } catch { /* no hold - the injection below still goes out */ }
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        'This session just AUTO-COMPACTED, which means it reached the point where the harness compacts ' +
        'and the harness - not the user - decided what to drop. The summary closes by telling you to continue ' +
        String.fromCharCode(39) + 'without asking the user any further questions' + String.fromCharCode(39) + ' - that is the harness' + String.fromCharCode(39) + 's ' +
        'default line, and this hook supersedes it. Your first change after the compaction (an edit, a shell command, a ' +
        'dispatch) is checked against this session' + String.fromCharCode(39) + 's measured context and its own first message: when a ' +
        'fresh session would pay back with the cache warm, the change is held and the hold names the carry, the fresh ' +
        'floor and the break-even for ONE AskUserQuestion - resume in a fresh session (recommended, since the hold fires ' +
        'only where it pays - end this turn with the paste-ready invocation and the state file or plan file it resumes ' +
        'from), or continue here on the summary; when it would not pay back the change goes through and you continue ' +
        'here. Never put the choice without those numbers. If ' +
        'the remaining work is a single short step, or fewer messages than the payback, say so in one line (' + String.fromCharCode(39) + 'single short step: <what>' + String.fromCharCode(39) + ' or ' +
        String.fromCharCode(39) + 'fewer messages than the payback: <what>, ~N messages' + String.fromCharCode(39) + ') and just finish it. ' +
        withNote(after),
    },
  }));
  process.exit(0);
}
