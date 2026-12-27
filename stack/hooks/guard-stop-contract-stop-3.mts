// guard-stop-contract-stop-3.mts - what the hook says about an ask: the text fixed in place, the reasons of a denial, the notes beside the user's answer; and the joint text of a grade's hold and an open run's.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AskOption, AskQ, BlindVerdict } from './guard-stop-contract-types.mts';
import { FRESH_RE } from './guard-stop-contract-prose-ask-constants.mts';
import { ASK_ABOVE_RE } from './guard-stop-contract-closes-constants.mts';
import { isFreshHandoff, namesRemoteState } from './guard-stop-contract-ask.mts';
import { insideGitWorkTree } from './guard-stop-contract-machine.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { GIT_PUSH_RE, GIT_STATE_RE, MEASURED_RE } from './guard-stop-contract-auto-ask-constants.mts';
import { AUTO_CONTINUE_CAP } from './guard-stop-contract-credentials-constants.mts';
import { WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';
import { askedExposure, rotateAskAnswered, secretExposure, secretInSession } from './guard-stop-contract-exposure.mts';
import { isRunStamp, typedStopSinceStamp } from './guard-stop-contract-prompts.mts';
import { claimMarker, lastBlockCtx, logDir, projectRoot, sessionName } from './guard-stop-contract-state.mts';
import { liveBackgroundWork } from './guard-stop-contract-background.mts';
import { ledgerRow, paysAt } from './guard-stop-contract-ledger.mts';
import { userCommandHandoff } from './guard-stop-contract-prose-ask.mts';
import { closesRun, countAutoContinue, currentCarry } from './guard-stop-contract-steps-3.mts';
import { pendAskFixed, sessionClock, turnProseBeforeAsk } from './guard-stop-contract-steps-5.mts';
import { flowFieldNotes, freshStateReadThisTurn, typedTurnsBeforeThisReply } from './guard-stop-contract-steps-6.mts';
import { autoCapRow, autoContinueText } from './guard-stop-contract-stop-1.mts';

// W2.6 (H-F13): a Stop that owes a grade under a live auto-run run was held twice - once for the grade, once for the open run -
// two full-context turns for one close. The scoring exit writes this text: the grade's hold, then the run's own ask, as ONE hold
// counted once against AUTO_CONTINUE_CAP. Each hold is kept whole: where the run's half would not hold (holdOpenRun's own passes - a
// command only the user can run, work this session launched, the cap - a close that ends the run, a typed stop) or cannot be
// computed (a throw), the grade alone goes out, as before. The count and the cap row are holdOpenRun's.
export function scoringStopText(ctx: StopContractContext): string {
  const hold = ctx.scoringHold;
  try {
    if (ctx.payload.agent_id) return hold;
    const stamp = ctx.stampOf(ctx.payload);
    if (!isRunStamp(stamp)) return hold;
    const marker = ctx.runMarkerOf(ctx.payload);
    if (!marker || !fs.existsSync(marker)) return hold;
    const text = typeof ctx.payload.last_assistant_message === 'string' ? ctx.payload.last_assistant_message : '';
    const since = fs.statSync(marker).mtimeMs;   // 0 is no time to read a stop from
    if (closesRun(ctx, text) || (since > 0 && typedStopSinceStamp(ctx, since))) return hold;
    if (userCommandHandoff(ctx, text) || liveBackgroundWork(ctx) === true) return hold;
    const nth = countAutoContinue(ctx, stamp.session, fs.statSync(marker).mtimeMs);
    if (nth >= AUTO_CONTINUE_CAP) { autoCapRow(ctx, nth, marker); return hold; }
    // the run's half ends on the request for the answer: once is enough
    return `${hold.replace(`\n${WHOLE_ANSWER}\n`, '\n')}\n${autoContinueText(ctx, marker)}`;
  } catch { return hold; }
}

export function fixAsk(ctx: StopContractContext): void {
  const fixProse = (t: unknown) => (ctx.voice.length ? String(t).replace(new RegExp(`[^\\S\\n]*${ctx.DASH}[^\\S\\n]*`, 'g'), ' - ').replace(/["“”]/g, "'") : String(t));
  const fixAbove = (t: unknown) => (ctx.pointsAbove2 ? String(t).replace(ASK_ABOVE_RE, 'the resume block, printed after this answer') : String(t));
  const fix = (t: unknown) => String(t).split(/(```[\s\S]*?```|`[^`\n]*`)/).map((s: string, i: number) => (i % 2 ? s : fixProse(s))).join('');
  ctx.k = (n: number) => `~${Math.round(n / 1000)}k`;
  const numberLine = ctx.numbers ? ` Measured now: ${ctx.fresh.payText(ctx.numbers.ctx, ctx.fresh.freshVerdict(ctx.numbers.ctx))}` : '';
  const restated = (q: AskQ) => !!ctx.numbers && typeof q.question === 'string' && MEASURED_RE.test(q.question);
  const MARK = /\s*\(Recommended\)/i;
  const dropBy = (test: (o: AskOption | null) => boolean) => (opts: Array<AskOption | null>) => {
    const kept = opts.filter((o: AskOption | null) => !test(o));
    if (kept.length === opts.length || !kept.length || kept.some((o: AskOption | null) => o && MARK.test(String(o.label || '')))) return kept;
    if (!opts.some((o: AskOption | null) => o !== null && test(o) && MARK.test(String(o.label || '')))) return kept;
    return [{ ...kept[0], label: `${String(kept[0]?.label || '').replace(MARK, '')} (Recommended)` }, ...kept.slice(1)];
  };
  const dropFresh = dropBy(ctx.isFreshOpt);
  // a question of hand-offs alone is left as written: dropping them all leaves nothing to take (the final review, 2026-10-29)
  const dropHandoffs = (opts: Array<AskOption | null>) => (opts.every(isFreshHandoff) ? opts : dropBy(isFreshHandoff)(opts));
  ctx.fixed = ctx.questions.map((q) => (q && typeof q === 'object' ? {
    ...q,
    ...(q.question !== undefined ? { question: restated(q) ? fix(q.question).replace(MEASURED_RE, numberLine.trim()) : fix(q.question) } : {}),
    ...(q.header !== undefined ? { header: fix(q.header) } : {}),
    ...(Array.isArray(q.options) ? { options: (ctx.compactFresh ? dropFresh(q.options) : ctx.dropHandoff && !q.multiSelect ? dropHandoffs(q.options) : q.options).map((o) => (o && typeof o === 'object' ? { ...o, label: fix(o.label || ''), description: (ctx.isFreshOpt(o) ? fixAbove(fix(o.description || '')) : fix(o.description || '')) + (ctx.numbers && isFreshHandoff(o) && !restated(q) ? numberLine : '') } : o)) } : {}),
  } : q));
  // check 15's drop leaves a question with one option only where it removed one; that question is refused, naming it
  const lone = (q: AskQ | null, i: number) => q && Array.isArray(q.options) && q.options.length < 2
    && Array.isArray(ctx.questions[i]?.options) && (ctx.questions[i]?.options?.length ?? 0) > q.options.length;
  ctx.leftAlone = ctx.dropHandoff ? ctx.fixed.find(lone) : null;
  ctx.tooFew = (ctx.compactFresh && ctx.fixed.some((q) => q && Array.isArray(q.options) && q.options.length < 2)) || !!ctx.leftAlone;
  // the deny names a lone question's option to take, so the re-send carries only the questions still worth asking
  ctx.resend = ctx.fixed.filter((q, i) => !lone(q, i));
  ctx.notPay = ctx.dropHandoff && ctx.handoff ? ctx.fresh.notPayText(ctx.handoff.ctx, ctx.handoff.v) : '';
  if (ctx.dropHandoff && ctx.handoff) ledgerRow(ctx, ctx.fresh.verdictRow('fresh-ask', ctx.handoff.ctx, ctx.handoff.v));
  const key = crypto.createHash('sha1').update(ctx.askText).digest('hex').slice(0, 16);
  const marker = (kind: string, of: unknown) => `${logDir(ctx)}/guard-stop-${kind}-${sessionName(ctx.payload)}-${of}.denied`;
  // Once per ask text: a marker that cannot be written where HOOK_LOG_DIR points is written under the temp dir, and
  // one that cannot be written at all denies nothing - a missing log dir denied the same ask on every re-send.
  // The new-cycle reason also holds once per Completed stamp, so a re-worded ask is not denied for it again.
  // Spent only where this hook DENIES (audit 2026-10-20, the hooks track's minor list): an ask fixed in place denies
  // nothing, and a sibling gate that denied the same call (guard-layer-table.js) must not cost the re-sent ask its deny.
  ctx.first = true;
  if (ctx.newCycle) {
    try { fs.writeFileSync(marker('newcycle', ctx.newCycle.at), '', { flag: 'wx' }); }
    catch { ctx.newCycle = null; }
  }
  ctx.mechanical = ctx.voice.length || ctx.numbers || ctx.compactFresh || ctx.pointsAbove2 || ctx.dropHandoff;
  ctx.fixesInPlace = ctx.mechanical && !ctx.tooFew && !(ctx.typeIntoOther || ctx.unmarked || ctx.misMarked || ctx.newCycle || ctx.blind || ctx.noReview);
  if (!ctx.fixesInPlace) ctx.first = claimMarker(marker('askvoice', key)) === 'new';
  // D5.6: the blind verdict counts twice. The re-send of an approval ask over a diff the chat still has not shown is denied once
  // more (an exclusive second marker per ask text), then passes - never a loop. A marker that cannot be written denies nothing.
  ctx.blindAgain = false;
  if (!ctx.first && ctx.blind) ctx.blindAgain = claimMarker(marker('askblind2', key)) === 'new';
}

export function noteFixedAsk(ctx: StopContractContext, notes: string[]): void {
  ctx.askFixed = ctx.fixed;
  const what = [ctx.voice.length ? 'its dashes and double quotes' : '', ctx.numbers ? 'the fresh option\'s measured numbers' : '', ctx.compactFresh ? 'the fresh-session option dropped (this session compacts instead)' : '', ctx.pointsAbove2 ? 'its pointer at a resume block above (none is on screen) reworded' : '', ctx.dropHandoff ? 'the fresh-session hand-off dropped (a fresh session does not pay back here)' : ''].filter(Boolean);
  pendAskFixed(ctx, { tool: 'AskUserQuestion', mode: 'rewrite', kind: 'ask-fixed', reason: `ask fixed in place: ${what.join(', ')}`, detail: { voice: ctx.voice.map((v) => v.split(' (')[0]), numbers: !!ctx.numbers, compactFresh: ctx.compactFresh, pointsAbove: ctx.pointsAbove2, dropHandoff: ctx.dropHandoff } });
  notes.push(`The ask just answered went out with ${what.join(' and ')} fixed in place by the hook - the user saw the fixed text. `
    + (ctx.voice.length ? 'Keep the house voice (alfred-interaction.md) in every later ask: single dashes, single quotes. ' : '')
    + (ctx.numbers ? 'Quote this session\'s carry and a fresh start\'s floor in any later fresh-session option. ' : '')
    + (ctx.dropHandoff ? `${ctx.notPay} So no later ask offers the hand-off until a hook's fresh-session text says it pays back. ` : '')
    + (ctx.pointsAbove2 ? 'If the user picks the fresh session, this turn ends with the resume block in its own fenced block. ' : ''));
}

// The transcript lags the message in flight, so the hook can only say what it read, never what the user has not seen.
function blindReason(blind: BlindVerdict): string {
  return `${blind.pointer ? 'a pointer at' : 'an approval of'} ${blind.noun ? `the ${blind.noun}` : 'something'}${blind.pointer ? ' above' : ''}, and the transcript this hook read holds no reply text showing it since the user's last message`;
}

export function denyAsk(ctx: StopContractContext): void {
  if (ctx.blindAgain && ctx.blind) {
    // D5.6: the re-send is denied for the blind reason alone
    ctx.reasons = [blindReason(ctx.blind)];
    global.BLOCK_DETAIL = { branch: 'ask-voice', blind: true, blindAgain: true };
    ctx.denied = true;
    return;
  }
  ctx.reasons = [...ctx.voice];
  if (ctx.compactFresh) ctx.reasons.push(`a fresh-session option, while this session compacts instead (${ctx.COMPACT_WHY})`);
  if (ctx.noReview) ctx.reasons.push(ctx.noReview.from === 'text' ? 'a small solve-task close whose `Result:` line has no `review:` field'
    : `a solve-task close that states no \`Size:\` (this cycle's ${ctx.noReview.from === 'floor' ? `spec-check \`size floor:\` is ${ctx.noReview.size}` : `\`Size:\` was ${ctx.noReview.size}`}) and whose \`Result:\` line has no \`review:\` field`);
  if (ctx.blind) ctx.reasons.push(blindReason(ctx.blind));
  if (ctx.numbers) ctx.reasons.push(`a fresh-session option with no measured number (this session carries ${ctx.k(ctx.numbers.ctx)} per message now)`);
  if (ctx.typeIntoOther) ctx.reasons.push('an option that tells the user to type into Other');
  if (ctx.unmarked) ctx.reasons.push(`${ctx.unmarked} question(s) without exactly one option marked '(Recommended)', listed first`);
  if (ctx.misMarked) ctx.reasons.push(`${ctx.misMarked} question(s) whose 'Recommended:' text names another option than the one marked`);
  if (ctx.newCycle) ctx.reasons.push('no fresh-session option, while this ask opens new work after this session already finished a solve-task cycle');
  if (ctx.pointsAbove2) ctx.reasons.push('a fresh-session option pointing at a resume block above that the chat never showed');
  if (ctx.dropHandoff) ctx.reasons.push('a fresh-session hand-off where a fresh session does not pay back with the cache warm');
  global.BLOCK_DETAIL = { branch: 'ask-voice', voice: ctx.voice.map((v) => v.split(' (')[0]), numbers: !!ctx.numbers, other: ctx.typeIntoOther, unmarked: ctx.unmarked, misMarked: ctx.misMarked, newCycle: !!ctx.newCycle, blind: !!ctx.blind, noReview: !!ctx.noReview, compactFresh: ctx.compactFresh, pointsAbove: ctx.pointsAbove2, dropHandoff: ctx.dropHandoff };
  ctx.denied = true;
}

export function noteAsk(ctx: StopContractContext, notes: string[]): void {
  // 1. STALE SCOPE: an option that names repository, remote or job state is a MEASUREMENT, and a
  // measurement taken before this turn is not evidence about now. Worded for where it lands - next to the
  // user's answer - so the model re-checks the scope the answer rests on rather than an ask already sent.
  // A bare 'push' is not git state: 'Run the push check on the Android emulator against staging?' named a push
  // NOTIFICATION and got the git re-read note (audit 2026-10-10 C15, 5e550071) - so push counts in a git shape only.
  if ((GIT_STATE_RE.test(ctx.askText) || GIT_PUSH_RE.test(ctx.askText) || namesRemoteState(ctx.askText))
      && !freshStateReadThisTurn(ctx, namesRemoteState(ctx.askText))) {
    // Merge, pull-request, remote and job state lives past the clone: `git status` cannot see whether a ticket branch
    // merged, so such an ask is backed only by a remote-aware read (audit 2026-10-11 SD10, session 5e550009: 'wait
    // until the earlier ticket is merged' rested on a day-old read and one `git status --short`; it had merged - and
    // 'merged' was no word of the list above, so that ask drew no note at all).
    // Each note is its imperative alone (deep hooks review 2026-10-16, ~67k chars a window): the two stories - a
    // day-old merge read, a fifty-minute-old status overtaken by another agent - are in docs/baseline-rules-evidence.md.
    if (namesRemoteState(ctx.askText)) { if (insideGitWorkTree(projectRoot(ctx))) notes.push('This ask named remote or job state that no remote-aware read in this turn backed. '
      + 'Read it fresh (`git fetch` then `git log origin/<branch>`, or the change request or pipeline through the forge tool this session has) before acting; if it moved, say so and re-ask.'); }
    else notes.push('This ask named git state that no `git status` / `git diff` / forge read in this turn backed. '
      + 'Read it fresh before acting; if it moved, say so and re-ask.');
  }

  // 2. CONTRADICTED REQUEST: the presence signal is two typed turns arriving before one reply.
  if (typedTurnsBeforeThisReply(ctx) >= 2) {
    notes.push('The user sent more than one message before the ask just answered. Check the answer, and ' +
      'the option it took, against BOTH before acting - an ask whose recommendation contradicted an ' +
      'un-actioned earlier request was taken by the user, who then re-typed that request verbatim. On a ' +
      'contradiction, name it and re-ask.');
  }

  // 3. FRESH SESSION. No recordBlockCtx here: this is a note, not the ask itself, so it must not
  // consume the cost step the Stop wiring's real offer is owed.
  // TWO routes to the same note. The context one is the trigger; the CLOCK one is the flows' own
  // 'spans hours / resumes after an idle gap' clause, which is prose and slipped in 3 of 3 bundles
  // that tested it - measured: 12 asks over 3h+ and a two-day idle gap carried no option at all
  // and the resume then re-carried ~346k. Both routes make no offer a fresh session would not pay
  // back: the verdict is the one the size trigger uses, so a carry that is mostly this install's
  // own cold floor stays quiet however long the session has been open.
  if (!ctx.FRESH_OFF && !ctx.autoRun && !FRESH_RE.test(ctx.askText)) {
    const ctxTokens = currentCarry(ctx);
    const since = lastBlockCtx(ctx);
    const at = ctx.ctxThreshold();   // null = this window's trigger is switched off
    const clock = sessionClock(ctx);
    const overHours = ctx.FRESH_AFTER_HOURS > 0 && Math.max(clock.spanH, clock.gapH) >= ctx.FRESH_AFTER_HOURS;
    const overCtx = at !== null && ctxTokens > at;
    if ((overCtx || overHours) && ctxTokens > 0 && !(since && ctxTokens < since * ctx.REOFFER_GROWTH) && paysAt(ctx, 'post-answer', ctxTokens)) {
      // The ABSOLUTE numbers the flows' stop step has to quote and measured 0 of 2 in one run and 'a fraction of the
      // token cost' in another: what a message costs now, what a fresh one starts at, and when it pays back. All are
      // read from this session, never estimated.
      const why = overCtx
        ? `is past this window's fresh-session trigger (${at === null ? 'off' : Math.round(at / 1000) + 'k'})`
        : `has been open ${Math.max(clock.spanH, clock.gapH).toFixed(1)}h`;
      // The moment is part of the number: an ask quoted a 74-minute-old '~192k' while the carry was 284.5k (C09, 5e550140).
      notes.push(`This session ${why} (measured at this ask, ${new Date().toISOString().slice(11, 16)} UTC - quote a later `
        + `ask's own number, never this one). ${ctx.fresh.payText(ctxTokens, ctx.fresh.freshVerdict(ctxTokens))} `
        + `The ask just answered offered no fresh session: if the work goes on, put an option to resume in a `
        + `fresh session in the NEXT ask about what to do next, quoting those absolute numbers in its `
        + `description - never a ratio.`);
    }
  }

  // 5. HOUSE VOICE, second surface: the prose THIS TURN wrote before the ask. No Stop hook reads
  // it, because the turn it belongs to ended on a tool call.
  const turnText = turnProseBeforeAsk(ctx);
  if (/[\u2014\u2015]/.test(turnText)) {
    notes.push(`The prose this turn wrote before the ask just answered carries an em-dash. The house voice is `
      + `single dashes (alfred-interaction.md), and no hook checks prose once it is shipped. `
      + `Use single dashes for the rest of this turn.`);
  }

  // 6. FLOW STOP FIELDS (flowFieldNotes, guard-stop-contract-steps-6.mts).
  notes.push(...flowFieldNotes(ctx, ctx.questions, ctx.askText, turnText));

  // 4. CREDENTIAL.
  // The Stop branch's own conditions: once per exposure, off under its rotate part, and not for an
  // exposure the secret guard asked the host about.
  if (ctx.ROTATE_ASK_ON && secretInSession(ctx) && !rotateAskAnswered(ctx) && !askedExposure(ctx, secretExposure(ctx))) {
    notes.push('A credential-shaped value has already entered this session\'s tool results. It ' +
      'cannot be unsent, and the ask just answered did not settle its rotation. Before this turn ' +
      'closes, ask whether to rotate it now - name the key and its shape only, never the value.');
  }
}

export function writeAskNotes(ctx: StopContractContext, notes: string[]): void {
  if (notes.length || ctx.askFixed) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        ...(ctx.askFixed ? { updatedInput: { ...(ctx.payload.tool_input || {}), questions: ctx.askFixed } } : {}),
        ...(notes.length ? { additionalContext: notes.join('\n\n') } : {}),
      },
    }));
  }
  process.exit(0);
}
