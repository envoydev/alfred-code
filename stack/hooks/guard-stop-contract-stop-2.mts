// guard-stop-contract-stop-2.mts - runs of consecutive statements of `main`, lifted to functions; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AskOption, ToolInput, Why } from './guard-stop-contract-types.mts';
import type { Scan } from './guard-ungated-commit-types.mts';
import { askQuestionsOf, codeOf } from './guard-stop-contract-io.mts';
import { DONE_RE, FRESH_RE, PENDING_RE, handBackText, proseAskMatch, typedQuestion } from './guard-stop-contract-runs.mts';
import { ASK_ABOVE_RE, RESUME_ABOVE_RE, RESUME_HANDOFF_RE, USER_RUN_WAIT_RE, fencedPasteShown } from './guard-stop-contract-closes.mts';
import { LEFT_ADVICE, WHOLE_ANSWER, AUTO_ACT_SERIES, AUTO_ACT_WORD, AUTO_FILING_RE, AUTO_HELD_TAIL, AUTO_SECRET_WORD, AUTO_SERIES_ACTS, AUTO_TARGET, AUTO_TICKET_KEY_RE, AUTO_UPLOADS_VERB, classifierDeniedThisTurn, isFreshHandoff, lastWorkCallId, smallCloseOwesReview, userStepAsk, isPlanApproval, OUTWARD_CREDENTIAL, OUTWARD_PRODUCTION, OUTWARD_PUBLIC } from './guard-stop-contract-patterns.mts';
import type { AskQ } from './guard-stop-contract-types.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { ledgerRow, paysAt, proseAsk, liveBackgroundWork } from './guard-stop-contract-steps-1.mts';
import { lastAssistantMessage, shownSinceTyped, approvalOverNothingShown, redactShapes, blockDetail, breadcrumb, closesRun } from './guard-stop-contract-steps-3.mts';
import { userQuestion, askJustAnswered, askRefusedThisTurn, freshAskAnsweredThisTurn, readOnlyTurn } from './guard-stop-contract-steps-2.mts';
import { lastBlockCtx, recordBlockCtx, typedStopSinceStamp, stampCutoffMs, autoAnswers, commitConsentPick, commitGateReader, isProjectAsk, joinedProjects, COMMIT_CONSENT_WHY } from './guard-stop-contract-steps-4.mts';
import { postCycleReoffer, markCycleOffered, flowFieldNotes, flowState } from './guard-stop-contract-steps-6.mts';
import { settleAskFixed, turnProseBeforeAsk, newestTypedPrompt, newestUserPrompt, newestConsentText, askedFor } from './guard-stop-contract-steps-5.mts';

// An away done close the run can go on from by itself: it names the run's own next step, or a draft that waits for the approval the
// run gives. A step named on the 'Left for you' line, or in the list under it, is the user's.
const LEFT_NAME = String.raw`(?:Left for you|Leftovers)(?:[ \t]*\(\d+\))?`;
const LEFT_LINE_RE = new RegExp(String.raw`^[ \t]*(?:#{1,6}[ \t]+\**${LEFT_NAME}\**[ \t]*:?|(?:[-*+][ \t]+)?\**${LEFT_NAME}\**[ \t]*:)(.*)$`, 'i');
const NO_VALUE_RE = /^[*_ \t]*(?:(?:none|nothing|n\/a)\b|-[*_. \t]*$)/i;
const LIST_LINE_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/;
// 'next step(s)' before is, are, a colon or a dash, 'Next:', 'Next, I'll', 'Still to do:', and a 'Next steps' heading.
const NEXT_STEP_RE = /(?:^|[.!?;,]|\band\b)[ \t]*(?:[-*+][ \t]+)?\**(?:(?:(?:the|my)[ \t]+)?next steps?(?:[ \t]+(?:is|are)\b|\**[ \t]*(?::|[-\u2013\u2014](?=[ \t])))|next\**[ \t]*:|next,? i(?:'ll| will)\b|still to do\**[ \t]*:)/gi;
const STEP_HEADING_RE = /^[ \t]*#{1,6}[ \t]+\**next steps?\b\**(?:[ \t]*\(\d+\))?\**[ \t]*:?/i;
// The user's step, not the run's: the sentence names them (the request they made aside), or the step opens with an act of theirs or 'no'.
const USERS_WORD_RE = /\b(?:you(?:rs?|rself|rselves)?|the user)\b/i;
// A hand-off step is the user's only with its object: a pronoun, or a written thing - 'share the parser' is the run's own.
const NOT_THE_RUNS_RE = /^(?:(?:none|nothing|n\/a|no|push|merge|publish|release|deploy)\b|(?:send|post|paste|share|forward)[ \t]+(?:(?:it|them|this|these)\b|(?:the|this|your)[ \t]+(?:draft|message|text|reply|report|summary|link|email|mail|note|post|update|announcement|letter)(?![\w-])))/i;
const APPROVAL_WAIT_RE = /\b(?:wait(?:s|ing)?[ \t]+(?:for|on)|await(?:s|ing)?|needs?|pending)[ \t]+(?:your[ \t]+)?approval\b/i;
const bare = (step: string): string => step.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, '').replace(/^[*_ \t:"'`(]+/, '').replace(/^to /i, '');
const runsOwn = (step: string, sentence: string): boolean => !NOT_THE_RUNS_RE.test(step) && !USERS_WORD_RE.test(sentence.replace(/\byou (?:asked for|wanted)\b/gi, ' '));
// The sentence of `line` around the match at `from` to `to`.
function sentenceAround(line: string, from: number, to: number): string {
  const ends = [...line.matchAll(/[.!?](?=\s|$)/g)].map((m) => m.index);
  return line.slice((ends.filter((e) => e <= from).pop() ?? -1) + 1, (ends.find((e) => e >= to) ?? line.length) + 1).trim();
}
// The first next step of the run's own in `lines`, as its sentence; '' when there is none. A marker with nothing after it names
// the lines below it, up to a blank line or a heading.
function ownStep(lines: string[]): string {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const heading = STEP_HEADING_RE.exec(line);
    for (const m of heading ? [heading] : line.matchAll(NEXT_STEP_RE)) {
      const to = m.index + m[0].length;
      const rest = bare(line.slice(to));
      if (rest) {
        const sentence = heading ? line : sentenceAround(line, m.index, to);
        if (runsOwn(rest, sentence)) return sentence;
        continue;
      }
      let j = i + 1;
      while (j < lines.length && !(lines[j] ?? '').trim()) j += 1;
      for (; (lines[j] ?? '').trim() && !/^[ \t]*#/.test(lines[j] ?? ''); j += 1) {
        if (runsOwn(bare(lines[j] ?? ''), lines[j] ?? '')) return `${m[0].trim()} ${bare(lines[j] ?? '')}`;
      }
    }
  }
  return '';
}
// Each item is judged by its opening, after a leading 'none' sentence: the run's own act ('I'll fix', 'next I run', 'then stage
// 4', 'stage 4 comes next') is the run's, anything else is the user's ('set the key, then I'll run the test'). 'reply', 'say'
// or 'type' with a quote is the user's whatever follows.
const NONE_LEAD_RE = /^(?:none|nothing|nada|n\/a)\b[^.;!?\n]{0,60}?(?:[.;!?]\s+|\s[-\u2013\u2014]\s+)/i;
const OWN_OPEN_RE = /^(?:(?:and|so|now|then|after that),? )*(?:I(?:['\u2019]ll| will| am| still (?:have|need) to| (?:have|need) to| go on| continue| run| fix)\b(?! (?:wait\w*|blocked|stuck|not|hold|stop|leave|never)\b)|I (?!(?:need|have|want|can|could|would|will|am|don|did|was|do not)\b)[\w'\u2019]+\b[^.\n]{0,60}\bnext\b|next,? I\b|mine to do\b|still (?:to (?:do|run)|mine)\b|(?:stage|step|phase) [\w.]+,? (?:next|is mine)\b|(?:stages?|steps?|tasks?|phases?|parts?|batch(?:es)?) [\w.]+(?:(?: and | ?, ?| ?- ?)[\w.]+)*(?: (?:starts?|begins?|follows?|runs?|comes?|is|are) [^,;\n]{0,20}?\bnext\b| ?[.!]?$))/i;
// 'the tests, I run them now', 'the tests are mine to do'
const OWN_TAIL_RE = /^[^,;\n]{0,40}(?:, I [\w'\u2019]+ (?:it|them) (?:now|next)\b|\b(?:is|are) (?:still )?mine to do\b)/i;
const SAID_WORD_RE = /\b(?:reply|say|type)\b[^\n]{0,20}?["'`\u2018\u201c]/i;
// The bare 'stage 4' of 'then stage 4' needs its lead.
const THEN_STAGE_RE = /^(?:and |so )?then (?:on to )?(?:stage|step|phase) /i;
// An act of the run's that waits for the user's ('I will watch the CI run after it') is no step of its own.
const AFTER_USERS_RE = /\b(?:after (?:it|that|this|you)|once (?:you|it is|that is)|when you|until you)\b/i;
function opensOwn(item: string): boolean {
  const said = bare(item).replace(NONE_LEAD_RE, '');
  return !SAID_WORD_RE.test(said) && !AFTER_USERS_RE.test(said) && (OWN_OPEN_RE.test(said) || THEN_STAGE_RE.test(said) || OWN_TAIL_RE.test(said));
}
// True where a 'Left for you' value names the run's own step, not what waits for the user.
export function namesOwnStep(value: string): boolean {
  const lines = value.split('\n');
  return ownStep(lines) !== '' || lines.some(opensOwn);
}
// The approval words of a sentence that asks the user's approval of a draft, else ''.
function approvalWait(lines: string[]): string {
  for (const sentence of lines.flatMap((l) => l.split(/(?<=[.!?])\s+/))) {
    const m = APPROVAL_WAIT_RE.exec(sentence);
    if (!m || !(/\byour\b/i.test(m[0]) || /\b(?:plan|spec|design)s?\b/i.test(sentence))) continue;
    if (!/\b(?:no|not|never|nothing)\b|n['\u2019]t\b/i.test(sentence.slice(0, m.index).split(/[,;]|\band\b/).pop() ?? '')) return m[0];
  }
  return '';
}
// What the run can go on from, as the text that named it; '' when nothing does. The 'Left for you' lines are read over the whole
// reply, the step over the close's end.
function runGoesOn(reply: string): string {
  const lines = reply.split('\n');
  const own: string[] = [];
  let left = false;
  for (let i = 0; i < lines.length; i += 1) {
    const value = LEFT_LINE_RE.exec(lines[i] ?? '')?.[1]?.replace(/^\*+/, '').trim();
    let next = i + 1;
    if (value === '') while (next < lines.length && !(lines[next] ?? '').trim()) next += 1;
    if (value === undefined || NO_VALUE_RE.test(value) || (!value && !LIST_LINE_RE.test(lines[next] ?? ''))) { own.push(lines[i] ?? ''); continue; }
    left = true;
    if (!value) i = next;
    while (LIST_LINE_RE.test(lines[i + 1] ?? '')) i += 1;
  }
  const close = own.join('\n').slice(-1500).split('\n');
  return ownStep(close) || (left ? '' : approvalWait(close));
}

// The away holds per typed prompt, tool calls between them or not.
const AWAY_HOLD_CAP = 3;
// This hold's number under the newest typed prompt - the stamp file's time where no prompt can be read, and a fixed word where
// neither can (a standing auto-run keeps no stamp file); 0 where the count cannot be read or written. The hold guards no act,
// so no count is no hold: a loop is the worse failure.
function countAwayHold(ctx: StopContractContext): number {
  try {
    const stamped = (): string => { try { return String(fs.statSync(ctx.stampOf(ctx.payload)?.file ?? '').mtimeMs); } catch { return 'standing'; } };
    const key = `${ctx.payload.session_id}@${newestUserPrompt(ctx).key || stamped()}`;
    const file = `${ctx.autoCountFile(ctx.payload)}.away`;
    let n = 0;
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!o || typeof o.key !== 'string' || !Number.isInteger(o.count) || o.count < 0) return 0;
      if (o.key === key) n = o.count;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 0; }
    fs.writeFileSync(file, JSON.stringify({ key, count: n + 1 }));
    return n + 1;
  } catch { return 0; }
}

// The away hold's own exemptions: a printed run close already lists what waits for the user, a read-only answer to a typed
// question starts no work ('decide it and go on' would), a done close needs a step the run can take, and a live background task
// wakes the run itself. 'capped' is a hold past AWAY_HOLD_CAP. A throw reads as no hold: the close is logged and passes.
function awayHold(ctx: StopContractContext): 'hold' | 'pass' | 'capped' {
  try {
    if (ctx.partOff('guard-stop-contract', 'away-hold') || closesRun(ctx, ctx.text)) return 'pass';
    if (!ctx.partOff('guard-stop-contract', 'question') && typedQuestion(newestUserPrompt(ctx).text) && readOnlyTurn(ctx)) return 'pass';
    if (!proseAsk(ctx, ctx.tail) && !ctx.endsOnQuestion) {
      ctx.awayStep = runGoesOn(ctx.prose);
      if (!ctx.awayStep) return 'pass';
    }
    if (liveBackgroundWork(ctx) === true) return 'pass';
    const n = countAwayHold(ctx);
    return n === 0 ? 'pass' : n > AWAY_HOLD_CAP ? 'capped' : 'hold';
  } catch { return 'pass'; }
}

// True where the caller puts the auto hold on an away user's asking close; every other unattended close exits here.
export function stopRun7(ctx: StopContractContext, autoOn: boolean): boolean {
  // Every branch below asks a PERSON something - a decision, a pending step, a fresh session - and
  // with nobody at the terminal (hook-prelude.mts unattended) the block only buys another turn. The
  // probes of guard-stop-contract-stop-1.mts still log, and so does the credential branch - its row is the record of the exposure.
  if (ctx.unattended(ctx.payload)) {
    // 'Next: the docs pass.' leaves a step pending in words the done-close read does not know: for an away run it is one, unless
    // a done-close exemption holds nothing there, or the close hands the user the paste for a fresh session.
    if (autoOn && !ctx.doneClose && DONE_RE.test(ctx.closeDone) && runGoesOn(ctx.prose)
      && !(fencedPasteShown(ctx.text) && RESUME_HANDOFF_RE.test(ctx.prose)) && !ctx.doneExempted()) ctx.doneClose = true;
    if (proseAsk(ctx, ctx.tail) || ctx.doneClose || ctx.endsOnQuestion) {
      // Under auto-run the hold asks no person - it tells the model to decide or park (D1.3), so an away user gets it too.
      const away = autoOn ? awayHold(ctx) : 'pass';
      if (away === 'hold') return true;
      ledgerRow(ctx, away === 'capped'
        ? { tool: '', mode: 'unattended', kind: 'away-hold-cap', reason: `skip: ${AWAY_HOLD_CAP} away holds since the newest typed prompt - logged, not held` }
        : { tool: '', mode: 'unattended', kind: proseAsk(ctx, ctx.tail) ? 'prose-ask' : ctx.doneClose ? 'done-close' : 'ends-on-question',
          reason: 'skip: auto-run is on, or this is a print-mode run - no person is asked, logged, not held' });
    }
    process.exit(0);
  }
  // The fresh-session pick's close carries the paste text in a fenced block (RESUME_PICK_RE, guard-stop-contract-closes.mts) - held once per cycle.
  ctx.pointsAbove = !fencedPasteShown(ctx.text) && RESUME_ABOVE_RE.test(ctx.text.replace(/```[\s\S]*?```/g, ' ')) && !fencedPasteShown(shownSinceTyped(ctx));
  return false;
}

export function stopRun8(ctx: StopContractContext): void {
  blockDetail(ctx, 'resume-block', ctx.pointsAbove ? 'a close pointing at a resume block above with none shown' : 'a fresh-session pick closed with no fenced paste text');
  process.stderr.write((ctx.pointsAbove ? 'This close points at a resume block above, and none is on screen. Rewrite it as the\n'
    : 'The user picked the fresh session, and this close gives them nothing to paste. Rewrite it as the\n')
    + 'RESUME BLOCK: one line saying where to run it (the project root) and to type /clear first; then the paste text\n'
    + 'ALONE in its own fenced block - the flow\'s command naming its plan or state file and nothing more (the file says\n'
    + 'where it picks up), or the prompt that carries the work on; then at most two lines, outside the fence, on what the\n'
    + 'fresh session does first and what follows.\n'
    + 'Never point at a block printed earlier. No new work in this chat.');
}

export function stopRun9(ctx: StopContractContext): void {
  // The turn closed cleanly - the work is DONE, which is the only moment this offer belongs at.
  // Past the window-scaled trigger, ask once per cost step whether to carry on here or resume
  // fresh; a turn that already made the offer, and a session already asked at this cost step,
  // both pass untouched.
  const usage = (() => { const l = lastAssistantMessage(ctx); return (l && l.contextUsage) || null; })();
  if (!usage || ctx.FRESH_OFF) process.exit(0);
  const ctxTokens = (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.input_tokens || 0);
  // null = this window's trigger is 0, which is the user switching the offer off.
  const _fresh_at = ctx.ctxThreshold();
  if (_fresh_at === null || ctxTokens <= _fresh_at) process.exit(0);
  if (FRESH_RE.test(ctx.prose)) process.exit(0); // the OFFER is prose - a fenced example is not one
  // The user's question at an open ask is answered first (2026-11-10): the offer waits for a clean close with none.
  if (userQuestion(ctx)) {
    breadcrumb(ctx, 'Stop: fresh-session offer deferred, the user\'s question at an open ask is answered first');
    process.exit(0);
  }
  if (freshAskAnsweredThisTurn(ctx)) {
    breadcrumb(ctx, 'Stop: fresh-session offer skipped, a fresh-session ask was answered this turn');
    process.exit(0);
  }
  // The last offer is this hook's own block OR the newest fresh-session ask answered in any turn (audit 2026-10-11
  // SD11, 5e550015): the choice made one typed turn back is not re-asked before the carry grows past the step.
  const since = Math.max(lastBlockCtx(ctx), typeof ctx.fresh.freshAskAnsweredCtx === 'function' ? ctx.fresh.freshAskAnsweredCtx() : 0);
  // THE POST-CYCLE RE-OFFER (usage audit 2026-11-03 U13): an offer declined while a plan cycle closed held the next
  // scope at the full carry, the step since the decline outliving the cycle. After the plan's `Completed:` stamp a
  // declined offer counts as spent only until the next typed turn: that turn's clean close re-offers once per stamp.
  const cycle = since && ctxTokens < since * ctx.REOFFER_GROWTH ? postCycleReoffer(ctx) : null;
  if (since && ctxTokens < since * ctx.REOFFER_GROWTH && !cycle) {
    breadcrumb(ctx, `Stop: fresh-session offer skipped, ctx ${ctxTokens} has not grown ${ctx.REOFFER_GROWTH}x since ${since}`);
    process.exit(0);
  }
  // 'The work in this turn is finished' is false while a seat this session dispatched is still out: the offer went out
  // 3s after a verifier launched, the resume was picked and the seat was killed and re-dispatched (audit 2026-10-10
  // C09, 5e550036). Deferred, not spent - the next clean close after the work ends makes it.
  if (liveBackgroundWork(ctx) === true) {
    breadcrumb(ctx, 'Stop: fresh-session offer deferred, work this session launched is still running');
    process.exit(0);
  }
  if (!paysAt(ctx, 'stop', ctxTokens)) {
    breadcrumb(ctx, `Stop: fresh-session offer skipped, ctx ${ctxTokens} does not pay back with the cache warm`);
    process.exit(0);
  }
  recordBlockCtx(ctx, ctxTokens);
  // any offer made after the stamp and a typed turn spends that cycle's one re-offer
  markCycleOffered(ctx);
  if (cycle) breadcrumb(ctx, `Stop: fresh-session offer re-made once after the plan's Completed stamp and a typed turn, ctx ${ctxTokens} under ${ctx.REOFFER_GROWTH}x since ${since}`);
  blockDetail(ctx, cycle ? 'fresh-session-post-cycle' : 'fresh-session', `ctx ${ctxTokens} > trigger ${_fresh_at}`);
  process.stderr.write(
    // The old text claimed a resume 'costs roughly a tenth' - a ratio no measurement held, which reached users verbatim
    // inside the option descriptions they then acted on. State the absolute numbers instead, the ones the model can
    // actually read: this turn's own per-message context, the session's cold floor and the break-even.
    `The work in this turn is finished. ${ctx.fresh.payText(ctxTokens, ctx.fresh.freshVerdict(ctxTokens))}\n` +
    `Quote those absolute numbers, never a ratio. Before continuing here, put the choice to the user with ONE\n` +
    `AskUserQuestion call: first option 'Resume in a fresh session (Recommended)' carrying those\n` +
    `numbers, second option continuing here. Say in the description that the harness's own\n` +
    `auto-compaction would recover a similar floor unaided, so what the resume buys is the\n` +
    `difference plus keeping the choice theirs. If they pick the resume, answer with a short ack\n` +
    `and the paste-ready\n` +
    `resume block only - do not start new work in this chat. Add nothing else to this turn: the\n` +
    `report you just wrote stands.`,
  );
}

export function stopRun10(ctx: StopContractContext, openQuestion: { text: string; fromRow: number; kind: string; askText: string; } | null): void {
  blockDetail(ctx, 'question-turn-offer', proseAskMatch(ctx.tail) || ctx.tail.trim().slice(-80));
  process.stderr.write(
    (openQuestion ? 'The user met the open decision with a question, and this turn answers it.\n' : 'The user typed a question, and this read-only turn answers it.\n') +
    'you answered a question - end on the answer; the open decision waits for the user\'s next message. Drop the\n' +
    'closing offer and put no new ask in this turn - the decision comes back when their next message picks, approves or\n' +
    'says go on. A clarifying question back is fine; an offer to change something waits for that decision.');
}

export function stopRun11(ctx: StopContractContext, answeredReadOnly: boolean, openQuestion: { text: string; fromRow: number; kind: string; askText: string; } | null): void {
  if (answeredReadOnly && ctx.endsOnQuestion) {
    ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'discussion-close', reason: `probe: a ${openQuestion ? openQuestion.kind : 'typed'} question${openQuestion ? ' at an open ask' : ''}, answered read-only and closed on a question - logged, not held` });
    process.exit(0);
  }
  if (askJustAnswered(ctx) && !(ctx.doneClose && USER_RUN_WAIT_RE.test(ctx.closeTail))) {
    breadcrumb(ctx, 'Stop: an AskUserQuestion was just answered or declined - not re-asking');
    process.exit(0);
  }
}

const DONE_AUTO_TEXT = 'Auto-run is on: where the user\'s request covers the next action, decide it and do it in this turn. Work they did not ask for or ruled out, and an act that waits for the user (a commit or push their rules reserve, an outward act, a deletion), is left undone and goes under \'Left for you\' in the close - never into an ask.\n' + `${LEFT_ADVICE} ${WHOLE_ANSWER}`;

// Under auto-run (`autoOn`) the hold says decide and do: an ask would only be answered or parked by the ask route (D1.3).
export function stopRun12(ctx: StopContractContext, autoOn: boolean): void {
  blockDetail(ctx, 'done-close', ctx.awayStep || `${(ctx.closeDone.match(DONE_RE) || [])[0]} + ${(ctx.closeTail.match(PENDING_RE) || [])[0] || handBackText(ctx.closeTail)}`);
  if (autoOn) { process.stderr.write(DONE_AUTO_TEXT); return; }
  process.stderr.write(
    'This turn reports the step done and leaves the next action pending, stated as a fact\n' +
    'rather than asked. Measured across four projects: that close draws a literal "are you\n' +
    'finished?" from the user 2-22 minutes later. Per alfred-interaction.md, put the pending decision (continue or stop,\n' +
    'which deliverable next) through ONE AskUserQuestion call with the options you already\n' +
    'have in mind, recommended one marked. An uncommitted diff is held for the user\'s review:\n' +
    'a commit waits for their own OK (GIT-PREFERENCES.md), and a commit or publish choice is\n' +
    'habits-commit-checkpoint\'s own ask, marked as its template marks it - one mark in every\n' +
    'home (audit 2026-10-10 C18, 5e550031: three homes marked three options, the user\n' +
    'overrode the mark 3 of 3 times). A deferred item either side still owes - a check the user runs, an id\n' +
    'someone sends, a step put off - is pending: it goes in the ask, never under a\n' +
    '\'nothing pending\' line - except an item the user deferred through an ask answered this\n' +
    'turn, which goes on its own line opening \'Deferred by you:\' and is not owed. An owed action\n' +
    'that is yours and needs no decision (a reprint, a re-run, a step a tool you hold can do) is\n' +
    // audit 2026-10-20 C03: 5e550012 asked 'Reprint the block?', 5e550076 offered only user-side options
    'done in this turn, never asked. Only when\n' +
    'nothing at all is owed, say so in one line with no open next action and stop.',
  );
}

const PROSE_AUTO_TEXT = 'Auto-run is on: this turn ends on a question. Where the user\'s request covers it, decide it and go on. Work they did not ask for or ruled out, a commit, push, merge, publish, post, spend or deletion their rules reserve, is not the run\'s to decide: leave it undone and list it under \'Left for you\' in the close - never put it as an ask.\n' + `${LEFT_ADVICE} ${WHOLE_ANSWER}`;

// Under auto-run (`autoOn`) the hold says decide or park: an ask would only be answered or parked by the ask route (D1.3).
export function stopRun13(ctx: StopContractContext, autoOn: boolean): void {
  if (askRefusedThisTurn(ctx)) {
    ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'prose-after-refused-ask', reason: 'probe: two asks this turn refused by a hook, then a prose question - logged, not held' });
    process.exit(0);
  }
  blockDetail(ctx, proseAsk(ctx, ctx.tail) ? 'prose-ask' : 'ends-on-question',
    proseAskMatch(ctx.tail) || ctx.tail.trim().slice(-80));
  if (autoOn) { process.stderr.write(PROSE_AUTO_TEXT); return; }
  // The fresh-session cue used to be the literal '~150k tokens per message' - a number that is only
  // this session's trigger on a 200k window. On a 1M one the real trigger is 400,000, so two re-asks
  // measured at 267k and 352k were told to add an option the mechanism did not want (and correctly
  // did not carry). Print what this session actually measures and what this window actually uses.
  const _carry = (() => {
    const l = lastAssistantMessage(ctx);
    const u = (l && l.contextUsage) || null;
    return u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
  })();
  const _trigger = ctx.ctxThreshold();
  // the trigger and what lowered it, in the banner's own words (fresh-session.mts triggerText, 2026-11-10); an engine
  // older than the hook has no triggerText and the bare number stands
  const _triggerSaid = (() => { try { return ctx.fresh.triggerText(ctx.fresh.ctxThresholdWhy()) || `${Math.round((_trigger ?? 0) / 1000)}k`; } catch { return `${Math.round((_trigger ?? 0) / 1000)}k`; } })();
  const freshLine = ctx.COMPACT_INSTEAD
    ? `This session compacts instead of offering a fresh session (${ctx.COMPACT_WHY}), so no resume option belongs in the ask.\n`
    : _trigger === null
    ? 'The fresh-session offer is switched off on this install, so no resume option is expected.\n'
    : (_carry
      ? `This session carries ~${Math.round(_carry / 1000)}k tokens per message and this window's\n`
        + `fresh-session trigger is ${_triggerSaid} - past it, the resume option belongs in the\n`
        + 'same ask.\n'
      : `This window's fresh-session trigger is ${_triggerSaid} per message and this turn's own\n`
        + 'carry could not be read - past the trigger, the resume option belongs in the same ask.\n');
  const pendingOwed = ((ctx.closeTail.match(PENDING_RE) || [])[0] || '').trim();
  process.stderr.write(
    'This turn ends on a decision-shaped question in prose. Per alfred-interaction.md a\n' +
    'blocking ask goes through the AskUserQuestion tool - a prose-only question gets skipped\n' +
    'in live runs (measured stalls: 13 minutes to 37 hours; one security decision died at\n' +
    '/exit). Re-emit the pending decision as ONE AskUserQuestion call with concrete options\n' +
    '(recommended one marked). ' + freshLine +
    // The restate escape let 'I can start the M2 plan ... whenever you want' come back as 'The M2 plan ... starts on
    // your word' - the same offer as a statement, which no later Stop re-judges (audit 2026-10-10 C15, 5e550118). A
    // close that also names pending work holds a decision by definition, so it gets no escape.
    (pendingOwed
      ? `This close also names pending work ('${pendingOwed}'), so it holds a decision: restating it\n`
        + 'as a statement is no exit - the ask is. '
      : 'If the turn truly holds no decision -\n'
        + 'the question was rhetorical or informational - restate the close WITHOUT question\n'
        + 'phrasing and stop. ') +
    'If AskUserQuestion is not available in this session, keep the\n' +
    'plain-text options and stop - the flows\' own no-tool exit.',
  );
}

export function entryRun5(ctx: StopContractContext): void {
ctx.AUTO_OUTWARD_RE = new RegExp([
  // A negated act is the opposite statement ('Commit locally (no push)', 'without pushing'): session 5e550003,
  // 2026-11-25..27 - 11 local commit asks waited for an away user on such a line. AUTO_PICK_SCOPE_RE takes the pick's own.
  String.raw`(?<!\b(?:no|never|without)\s+)\b(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|release[sd]?|ship(?:s|ped|ping)?)\b`,
  String.raw`\b(?:pull requests?|merge requests?|PRs?|MRs?)\b`,
  String.raw`\b(?:open|create|raise|submit|file|report)\b[^.;?\n]{0,40}\b(?:issues?|tickets?|bugs?|incidents?)\b`,
  AUTO_FILING_RE.source,
  // Opening a thing to the public, running on production, reading a credential (branch review O4; rules G and J10).
  ...OUTWARD_PUBLIC, ...OUTWARD_PRODUCTION, ...OUTWARD_CREDENTIAL,
  // The series ask the auto-run contract asks for (one ask for N outward writes, its question naming 'outward acts') waits for
  // the user whatever verb its label uses: a pick made here would read as the user's approval of N writes (final review 2026-11-18).
  // 'no / not / without outward acts' is the opposite statement ('Commit locally - no outward acts') and runs on.
  AUTO_SERIES_ACTS,
  // A comment or a page, ticket or post write holds only with an outward TARGET: a comment on a ticket, a page update aimed at
  // Confluence. The bare words ('Add a comment to the function', 'Update the docs pages', 'Comment out the test', the
  // 'post-install' script) are local work and run on. A ticket key is rewritten to 'ticket' first (`outwardAsk`), because
  // this pattern is case-insensitive and a key shape would read 'post-1' as one. Known false hold: 'Add a comment in the
  // issue parser'.
  String.raw`\bcomment(?:s|ed|ing)?\b(?![- ]out\b)[^.;?\n]{0,40}\b(?:on|to|in)\b[^.;?\n]{0,30}\b${AUTO_TARGET}\b|\bcomment\s+on\b`,
  String.raw`\b(?:update|create|edit|post|add)\b[^.;?\n]{0,40}\b(?:${AUTO_TARGET}\b(?!\s+files?\b)|(?:pages?|comments?|posts?)\b(?!-)[^.;?\n]{0,30}\b(?:on|to|in)\b[^.;?\n]{0,20}\b${AUTO_TARGET}\b)`,
  // ... but not the fresh-session cost line ('this chat sends about 226k tokens with every message', '~254k tokens re-sent
  // per message'), so auto-mode can step past a fresh-session ask. Measured over the 2,656 real recommended questions to
  // 2026-10-16: this and the money-word narrowing below drop 91 of 955 hits, every one a cost line, the pay idiom or a URL
  // path, and add none.
  String.raw`(?<!\btokens\s(?:re-)?)\b(?:post(?:s|ed|ing)?|send(?:s|ing)?|sent|e-?mail(?:s|ed|ing)?|upload(?:ed|ing)?|${AUTO_UPLOADS_VERB}|announc(?:e|es|ed|ing)|notif(?:y|ies|ied))\b(?!-)(?!\s+(?:about\s+|roughly\s+|~)?\d[\d.,]*\s?k?\s+tokens\b)`,
  String.raw`\b(?:delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|prun(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:remote|origin|upstream|branch(?:es)?|tags?|releases?|repo(?:sitor(?:y|ies))?|environments?)\b`,
  String.raw`\breset\b[^.;?\n]{0,40}(?:--hard|\bhard\b|\borigin\b|\bupstream\b|\bbranch\b)`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing)|wip(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:database|db|tables?|schemas?|collections?|data)\b`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing))\b[^.;?\n]{0,10}\b(?:it|them)\b[^\n]{0,80}\b(?:database|db|tables?|schemas?)\b`,
  String.raw`\b(?:databases?|db|tables?|schemas?)\b[^\n]{0,80}\bdrop(?:s|ped|ping)?\b`,
  String.raw`\bforce[- ]?push|--force\b|\brotat(?:e|es|ed|ing|ion)\b(?=[\s\S]*${AUTO_SECRET_WORD})|${AUTO_SECRET_WORD}[\s\S]*\brotat(?:e|es|ed|ing|ion)\b|\brevok(?:e|es|ed|ing)\b|(?<![/\w.-])(?:pay(?!\s+for\s+(?:itself|themselves|(?:the\s+|its\s+|their\s+)?(?:agent\s+)?seats?)\b)|purchas(?:e|es|ed|ing)|buy|charg(?:e|ed|ing))\b`,
].join('|'), 'i');
ctx.AUTO_HELD_CLAUSE_RE = new RegExp([
  String.raw`${AUTO_ACT_SERIES}${AUTO_HELD_TAIL}`,
  String.raw`\bfor\s+you\s+to\s+${AUTO_ACT_WORD}`,
].join('|'), 'gi');
// The answer is this session's alone: only a stamp naming it (the auto-mode start's `session:` line) answers its asks, as
// only such a stamp holds its Stop. A hand-written AUTO stamp (task-solve's waiver, no session line) is live for every
// session born before it, so it answered a second session's asks in the same project (audit 2026-10-14 HK02, replayed).
const askStamp = ctx.payload.tool_name === 'AskUserQuestion' && !ctx.payload.agent_id ? ctx.stampOf(ctx.payload) : null;
// A live auto-mode run of this session takes no fresh-session offer at all - the run's own contract says so (nobody is
// there to paste the resume block), and demanding the option made an approval the run could have answered wait for the
// user (2026-10-16, the user's bug report: task-solve's second cycle in one session). The shape checks below read it.
// A plugin's walks are never auto-run's (the user's ruling, 2026-11-20, widened to every plugin by B3): inside a typed
// /<plugin>:init, update, configure, validate, install or setup the ask goes to the user, the stamp live or not.
const autoStampHere = !!(askStamp && askStamp.live && askStamp.session && /^AUTO\b/.test(askStamp.first));
const walkHere = autoStampHere ? ctx.pluginWalk(ctx.payload) : '';
// A typed stop since the stamp ends the answers too (A2d): the user is back, and the next ask goes to them.
const runStopped = autoStampHere && !walkHere && typedStopSinceStamp(ctx, stampCutoffMs(ctx, askStamp, ctx.payload));
ctx.autoRun = autoStampHere && !walkHere && !runStopped;
// Under auto-run an ask is answered, parked or left to the run whoever is at the terminal (the user's field ruling, 2026-12-19, D1): it replaced
// the 2026-12-09 away-only reading. Asks only - every guard keeps its own `awayNow()` test.
ctx.autoAnswer = ctx.autoRun;
if (runStopped) ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-stopped', reason: 'auto-run answers no ask after the user typed a stop - it goes to the user until the next run starts' });
if (walkHere) ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-walk-asks', reason: `auto-run answers no ask inside a plugin's ${walkHere} walk - it goes to the user` });
// The user asked to be asked (askedFor): every ask of that request is theirs, whatever it asks for. The stamp and the run
// marker stay, and no guard reads this.
if (ctx.autoRun && askedFor(ctx)) {
  ctx.autoRun = ctx.autoAnswer = false;
  ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-asked-for', reason: 'auto-run answers no ask: the user\'s request asks for questions - it goes to the user' });
}
}

export function askRun1(ctx: StopContractContext): void {
  ctx.userStepHit = null;
  try {
    const askInput: ToolInput = ctx.payload.tool_input || {};
    for (const q of Array.isArray(askInput.questions) ? askInput.questions : []) {
      if (!q) continue;
      const pick = q.multiSelect || !Array.isArray(q.options) ? null : q.options.find((o: AskOption | null) => o && /\(Recommended\)/i.test(String(o.label || '')));
      ctx.userStepHit = userStepAsk({ question: q.question, marked: pick ? pick.label : '' });
      if (ctx.userStepHit) break;
    }
  } catch { ctx.userStepHit = null; }
}

const PARK_TEXT = (why: string): string => `Not asked - auto-run is on and this act waits for the user (${why}). Leave it undone, list it under 'Left for you' with what it needs, and go on with the work that does not need it.`;
const DECIDE_TEXT = 'Not asked - auto-run is on. Decide it yourself: take the option you would recommend (for a multi-select, the set you would recommend), log it in the close as auto: <question> -> <choice>, and go on.';
const REPEAT_TEXT = 'Not asked again - stop asking: write the park line for this act under Left for you (or take your own pick for a decide ask) and go on.';
const COVERED_TEXT = 'Not asked - the user already gave the OK for it: do it without an ask.';

// The commit gate reads the newest typed turn alone, so the hook agrees with it: the user's own word to commit covers the ask.
function typedCovers(ctx: StopContractContext): boolean {
  return commitGateReader().trivialConsent({ typedRaw: [{ text: newestConsentText(ctx), ts: Infinity }], answers: [] } as unknown as Scan);
}

// The loop guard of one denied ask: an exclusive marker per (session, ask, newest typed prompt, work cycle). True where the marker is new; false
// where it exists - the same ask again with no work between. The key is built here, never from ctx.askText, which askRun2 sets after this runs.
function spendAutoDeny(ctx: StopContractContext, input: ToolInput): boolean {
  const key = crypto.createHash('sha1').update(`${JSON.stringify(input.questions ?? null)}\n${newestTypedPrompt(ctx)}\n${lastWorkCallId(ctx.payload.transcript_path)}`).digest('hex').slice(0, 16);
  const name = `guard-stop-autodeny-${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}-${key}`;
  try { fs.writeFileSync(path.join(ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), name), '', { flag: 'wx' }); return true; } catch (e) { if (codeOf(e) === 'EEXIST') return false; }
  try { fs.writeFileSync(path.join(os.tmpdir(), name), '', { flag: 'wx' }); return true; } catch (e) { if (codeOf(e) === 'EEXIST') return false; throw e; }
}

// a wait or park the tracker-filing clause caused names it, so its false holds can be counted from the ledger (usage audit 2026-11-19)
function trackerFilingAsk(input: ToolInput): boolean {
  return (Array.isArray(input.questions) ? input.questions : []).some((q) => q && Array.isArray(q.options) && q.options.some((o: AskOption | null) =>
    o && /\(Recommended\)/i.test(String(o.label || '')) && AUTO_FILING_RE.test(`${q.question} ${o.label} ${o.description || ''}`.replace(AUTO_TICKET_KEY_RE, 'ticket'))));
}

// The route of an ask that auto-run does not answer: a deny that names it, written to stdout, never an ask the user sees (D1). Exits 0 on the deny.
// `hint` marks a park whose text says how a design choice is asked, so the hint can be counted: the first deny alone shows it.
function denyAutoAsk(ctx: StopContractContext, input: ToolInput, kind: string, text: string, why: string, hint = false): void {
  const questions = (Array.isArray(input.questions) ? input.questions : []).map((q) => redactShapes(ctx, String(q && q.question || '')));
  const first = spendAutoDeny(ctx, input);
  const row = first ? kind : 'auto-ask-repeat';
  const detail = { ...(row === 'auto-ask-decided' ? { questions } : {}), ...(trackerFilingAsk(input) ? { clause: 'tracker-filing' } : {}), ...(hint && first ? { hint: true } : {}) };
  ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: row, reason: `auto-mode: ${row.replace('auto-ask-', '')} - ${redactShapes(ctx, why)}`,
    ...(Object.keys(detail).length ? { detail } : {}) });
  const reason = first ? text : REPEAT_TEXT;
  // guard-ask: auto-run deny, the ask is answered or denied and never shown
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  process.exit(0);
}

const require = createRequire(import.meta.url);
// An answered plan approval that names seats and one plan is recorded for the dispatch gate. A missing helper or a write
// that fails changes nothing: the gate then refuses the seats, as before.
function recordApprovals(ctx: StopContractContext, answers: Record<string, string>): void {
  try {
    const { recordAutoApproval, planNamedBy, namesSeats } = require('./auto-approval.mts') as typeof import('./auto-approval.mts');
    const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
    for (const [question, label] of Object.entries(answers)) {
      const planId = isPlanApproval(question, label) && namesSeats(label) ? planNamedBy(question) : '';
      if (planId && ctx.payload.tool_use_id) recordAutoApproval(root, ctx.payload.session_id, { planId, toolUseId: ctx.payload.tool_use_id });
    }
  } catch { /* no record */ }
}

// Whether an ask names a plan whose approval a message holds back. A missing helper answers as before: the dispatch gate
// reads the same helper and refuses the seats without it.
function heldPlanAsk(ctx: StopContractContext, input: ToolInput): boolean {
  try {
    const { asksHeldPlan } = require('./auto-approval.mts') as typeof import('./auto-approval.mts');
    const questions = (Array.isArray(input.questions) ? input.questions : []).map((q) => String((q && q.question) || ''));
    return asksHeldPlan(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd(), ctx.payload, questions);
  } catch { return false; }
}
// Nobody to show an ask to. A failed read is away: the ask parks and nothing is answered.
function awayFromAsk(ctx: StopContractContext): boolean {
  try {
    const { userAway, heardLately } = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return userAway(ctx.payload) && !heardLately(ctx.payload);
  } catch { return true; }
}

export function entryRun6(ctx: StopContractContext): void {
ctx.autoAskWaits = false;   // set where an auto-run ask waits for the user: the command file's notes block tells the model the answer is theirs
if (ctx.autoRun) {
  const input = ctx.payload.tool_input || {};
  const waited: Why = {};
  const denied = classifierDeniedThisTurn(ctx.payload.transcript_path, ctx.payload.tool_use_id);
  if (denied) { waited.text = 'an ask after the auto-mode classifier denied a call - the denial is the user\'s to settle'; waited.route = 'park'; }
  // The project ask of a workspace run shows while the user is present. A presence that cannot be read counts as away: the ask is
  // parked, and the close prints the command to type.
  let present = false;
  try { present = !denied && isProjectAsk(input.questions, () => joinedProjects(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd())) && !ctx.askerAway(ctx.payload); } catch { present = false; }
  if (present) waited.text = 'the projects of a workspace run';
  let answers = denied || present ? null : autoAnswers(ctx, input.questions, waited, () => typedCovers(ctx));
  // A plan approval a message holds back is the person's (branch review G3): neither answered nor left to the run.
  let shown = false;   // the person is there: the ask goes to them
  if ((answers || waited.route === 'decide') && heldPlanAsk(ctx, input)) {
    answers = null;
    waited.text = 'a plan approval a later message holds back - their own pick opens it';
    waited.route = 'park';
    shown = !awayFromAsk(ctx);
  }
  // A throw in the route keeps the ask with the user: it is never answered or denied on a half-read verdict (the catch below).
  let routed = false;
  try {
    if (answers) {
      const consents = Object.entries(answers).some(([question, label]) => commitConsentPick(question, label));
      if (consents && typedCovers(ctx)) denyAutoAsk(ctx, input, 'auto-ask-covered', COVERED_TEXT, 'the user\'s typed word covers it');
      else if (consents) denyAutoAsk(ctx, input, 'auto-ask-parked', PARK_TEXT(COMMIT_CONSENT_WHY), COMMIT_CONSENT_WHY);
    } else if (present) { /* neither answered nor denied */ } else if (waited.route === 'decide') denyAutoAsk(ctx, input, 'auto-ask-decided', DECIDE_TEXT, waited.text || 'no reason recorded');
    else if (!shown) denyAutoAsk(ctx, input, 'auto-ask-parked', PARK_TEXT(waited.text || 'no reason recorded') + (waited.note ? ` ${waited.note}` : ''), waited.text || 'no reason recorded', Boolean(waited.note));
    routed = true;
  } catch { routed = false; }
  if (answers && routed) {
    const picked = Object.entries(answers).map(([q, a]) => `'${q}' -> '${a}'`).join('; ');
    // The flow stop-field check runs BEFORE this return (audit 2026-10-20 C04): a waived stop still prints its fields.
    let fieldNotes: string[] = [];
    try {
      const qs = Array.isArray(input.questions) ? input.questions : [];
      const text = qs.flatMap((q) => (q ? [String(q.question || ''), String(q.header || ''), ...(q.options || []).flatMap((o: AskOption | null) => (o ? [String(o.label || ''), String(o.description || '')] : []))] : [])).join('\n');
      fieldNotes = flowFieldNotes(ctx, qs, text, turnProseBeforeAsk(ctx));
    } catch { /* fail-open: the answer goes out without the note */ }
    recordApprovals(ctx, answers);
    ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-answer', reason: 'auto-mode: answered with the Recommended option',
      detail: { answers: Object.fromEntries(Object.entries(answers).map(([question, label]) => [redactShapes(ctx, question), redactShapes(ctx, label)])) } });
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'auto-mode: the Recommended option',
      updatedInput: { ...input, answers },
      additionalContext: `auto-mode answered this ask with its Recommended option (${picked}) - auto-run is on. `
        + 'Log it in the run\'s close as `auto: <question> -> <choice>` and go on with the run.'
        + (fieldNotes.length ? `\n\n${fieldNotes.join('\n\n')}` : ''),
    } }));
    process.exit(0);
  }
  const filing = trackerFilingAsk(input);
  ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-waits', reason: `auto-mode: the ask waits for the user - ${redactShapes(ctx, waited.text || 'no reason recorded')}`,
    ...(filing ? { detail: { clause: 'tracker-filing' } } : {}) });
  ctx.autoAskWaits = true;
}
if (ctx.payload.tool_name === 'AskUserQuestion') { try { settleAskFixed(ctx); } catch { /* never decides */ } }
// THE RE-ASK (2026-11-10, the user's report on 2.9.0, task-solve): the user met a stop's ask with a question, and the same
// ask came back attached to the answer, three times. While that question is open (userQuestion), the SAME ask - its first
// question equal, case and spacing folded - is denied ONCE per (ask, question) pair: an exclusive marker under the temp
// dir, and the identical second send goes out (the valve, so a model that has a reason to re-ask is never looped). Off
// for a seat, nobody at the terminal (auto-run answers its own asks), and `guard-stop-contract:question`.
ctx.reaskDenied = false;
}

export function askRun2(ctx: StopContractContext): void {
  // Build the ask's text from its FIELDS. JSON.stringify would introduce double quotes of its
  // own and make the house-voice check fire on every ask ever made.
  const parts = [];
  for (const q of askQuestionsOf(ctx.payload.tool_input)) {
    if (!q) continue;
    parts.push(String(q.question || ''), String(q.header || ''));
    for (const o of q.options || []) {
      if (!o) continue;
      parts.push(String(o.label || ''), String(o.description || ''));
    }
  }
  ctx.askText = parts.join('\n');

  // 5. HOUSE VOICE on the ask's own text is the one check here that is deterministic and cheap, and the one
  // whose fix is mechanical - so it DENIES, carrying the corrected strings (I3, 2.1.4 audit): a note would
  // land next to the tool result, which for an ask is the user's answer, and 'fix the text before sending
  // it' arrived after it was sent. Once per ask text and session: the same ask re-sent unchanged passes with
  // the note, so a model that keeps the slip is never looped.
  // Code is not prose (R5, 2.1.5 final review): a string's delimiters in code or JSON stay double
  // (alfred-interaction.md), so a backticked span or a fenced block is blanked before the check and handed
  // back unchanged by the fix - rewriting it corrupted the snippet the corrected ask carried.
  const CODE_SPAN = /```[\s\S]*?```|`[^`\n]*`/g;
  const proseText = ctx.askText.replace(CODE_SPAN, (m) => ' '.repeat(m.length));
  // The house dash class (hook-prelude.mts HOUSE_DASH), and a curly double quote is a
  // double quote too - U+201C / U+201D passed the `"` test (audit 2026-10-08).
  ctx.DASH = ctx.houseDash.source;
  ctx.voice = [];
  if (new RegExp(ctx.DASH).test(proseText)) ctx.voice.push('an em- or en-dash (use a single dash)');
  if (/["“”]/.test(proseText)) ctx.voice.push('a double quote (use single quotes)');
  ctx.questions = askQuestionsOf(ctx.payload.tool_input);
  // 7. FRESH-SESSION NUMBERS. An option to resume fresh is the user's cost decision, and the flows' contract is the two
  // ABSOLUTE numbers - this session's carry and a fresh start's floor. The note route (3) lands after the answer, so
  // an ask that carried the option with no number, or with a stale one, went out as written: 3h46m idle with neither
  // number (audit 2026-10-10 C09, 5e550063), '~192k' quoted 74 minutes after it was measured while the carry was
  // 284.5k (5e550140). Mechanical, so it is fixed here: the fresh option whose question quotes no number within 20%
  // of the measured carry gets both numbers appended to its description.
  const FRESH_OPT_RE = /\b(?:fresh session|new session|fresh chat)\b/i;
  // isFreshOpt is any option naming a fresh session - checks 10, 13 and 14 read it. The numbers check and check 15 judge
  // only a HAND-OFF (isFreshHandoff, its label): a description that only mentions one ('runs the fresh-session
  // self-check') took the numbers line at 80k (audit 2026-10-20 C07, 5e550088), and a setting is no hand-off (2026-10-29).
  const FRESH_DESC_RE = /^\s*(?:resume|start|continue|run|open|move|hand)\b[^.]{0,40}\b(?:fresh session|new session|fresh chat)\b/i;
  ctx.isFreshOpt = (o: AskOption | null): boolean => !!(o && typeof o === 'object' && (FRESH_OPT_RE.test(String(o.label || '')) || FRESH_DESC_RE.test(String(o.description || ''))));
  ctx.numbers = null;
  if (!ctx.FRESH_OFF && ctx.questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshHandoff))) {
    const u = (() => { const l = lastAssistantMessage(ctx); return (l && l.contextUsage) || null; })();
    const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
    const quotes = (t: unknown) => [...String(t).matchAll(/(\d{2,4}(?:\.\d+)?)\s?k\b/gi)].map((m) => parseFloat(m[1] ?? '') * 1000)
      .concat([...String(t).matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{5,7})\s*tokens?\b/gi)].map((m) => parseInt((m[1] ?? '').replace(/,/g, ''), 10)));
    const near = (n: number) => Math.abs(n - ctxNow) <= ctxNow * 0.2;
    const stale = ctx.questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshHandoff)
      && !quotes([q.question, ...q.options.map((o: AskOption | null) => `${(o && o.label) || ''} ${(o && o.description) || ''}`)].join(' ')).some(near));
    // ...and only where a resume recovers something: at a carry near the cold floor the numbers argue for nothing (C07)
    if (ctxNow > 0 && stale && paysAt(ctx, 'numbers', ctxNow)) ctx.numbers = { ctx: ctxNow, floor: ctx.coldFloor() };
  }
}

export function askRun3(ctx: StopContractContext, otherQ: AskQ | null | undefined): void {
  ctx.typeIntoOther = !!otherQ;
  ctx.pickLabels = (() => {
    const labels = (otherQ && Array.isArray(otherQ.options) ? otherQ.options : []).map((o: AskOption | null) => String((o && o.label) || '').replace(/\s*\(Recommended\)\s*$/i, '').trim()).filter(Boolean);
    return labels.length >= 2 ? `'${labels[0]}' / '${labels[1]}'` : "'I have them' / 'Someone else owns them' / 'Defer'";
  })();
  // 9. THE RECOMMENDED MARK (alfred-interaction.md: 'the recommended one marked'). A single-select question with
  // options and none marked '(Recommended)', or more than one, went out in 2 of 11 questions of one session (C26,
  // 5e550064), and the mark goes on the FIRST option (lint check 61's rule for the ask templates). Denied once: the
  // same ask re-sent unchanged passes. No question is exempt for saying why it has no default (B8, session audit
  // 2026-11-27: that escape showed the user no pick): an ask that must wait opens 'waits for you: <why>' and marks the
  // safe option, and auto-run never answers it (waitsForUser).
  ctx.unmarked = ctx.questions.filter((q) => {
    if (!q || q.multiSelect || !Array.isArray(q.options) || q.options.length < 2) return false;
    const marks = q.options.map((o: AskOption | null, i: number) => (o && /\(Recommended\)/i.test(String(o.label || '')) ? i : -1)).filter((i: number) => i >= 0);
    return marks.length !== 1 || marks[0] !== 0;
  }).length;
  // 9b. THE MARK AGREES WITH THE QUESTION. A question saying 'Recommended: the alpha site after you deploy the fix branch'
  // marked 'Swap the scripts on production (Recommended)'; the user rejected it to ask which one was meant (audit
  // 2026-10-20 C45, 5e550094 L2845). Read only when the question names its pick that way: the marked option shares no
  // content word with it while another option does. Denied once, like the unmarked case.
  const contentWords = (t: unknown) => new Set(String(t).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) || []);
  const STOP_WORDS = new Set(['recommended', 'after', 'before', 'with', 'this', 'that', 'then', 'your', 'from', 'into', 'first', 'them', 'they', 'there', 'will', 'would', 'should', 'which', 'what', 'when', 'here', 'more', 'only', 'just', 'than']);
  ctx.misMarked = ctx.questions.filter((q) => {
    if (!q || q.multiSelect || !Array.isArray(q.options) || q.options.length < 2) return false;
    const said = /\brecommended:\s*([^.?!\n]+)/i.exec(String(q.question || ''));
    const marked = q.options.filter((o: AskOption | null) => o && /\(Recommended\)/i.test(String(o.label || '')));
    const markedOne = marked[0];
    if (!said || !markedOne || marked.length !== 1) return false;
    const want = [...contentWords((said[1] ?? ''))].filter((w) => !STOP_WORDS.has(w));
    // the marked option is read whole; another option by its LABEL alone - a word in its description is no pick
    // (usage audit 2026-11-03 U05, 5e550126: 'checks' in 'Keep it open' - 'for your own checks' denied a right mark)
    const shares = (o: AskOption, whole: boolean) => { const have = contentWords(whole ? `${o.label || ''} ${o.description || ''}` : `${o.label || ''}`); return want.some((w) => have.has(w)); };
    return want.length > 0 && !shares(markedOne, true) && q.options.some((o: AskOption | null) => o && o !== markedOne && shares(o, false));
  }).length;
  // 10. A NEW CYCLE IN A FINISHED CYCLE'S CHAT. task-solve: a cycle starting after a finished one in the same session
  // recommends the fresh-session hand-off in its first ask - prose, slipped in 5e550064 (C08, ~2.0M avoidable). A
  // typed prompt after this session's plan was stamped `Completed:`, then an ask with no fresh option and a carry a
  // resume would recover, is that ask.
  // Only an ask that opens work counts: a flow stop (its `Result:` field) or an option naming a plan,
  // task-solve, task-design, an approval or a new scope - a plain question after the cycle ('install Node 26 now?') is
  // no new cycle (usage audit 2026-11-03 U09).
  const NEW_CYCLE_ASK_RE = /\b(?:plans?|task-solve|task-design|approve|new (?:scope|cycle))\b/i;
  const opensCycle = ctx.questions.some((q) => q && (/\bResult:/.test(String(q.question || ''))
    || (Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && NEW_CYCLE_ASK_RE.test(`${o.label || ''} ${o.description || ''}`)))));
  ctx.newCycle = null;
  if (opensCycle && !ctx.FRESH_OFF && !ctx.autoRun && !ctx.questions.some((q) => q && Array.isArray(q.options) && q.options.some(ctx.isFreshOpt))) {
    const fs2 = flowState(ctx);
    if (fs2.flow && fs2.completed !== null && fs2.typedAfter) {
      const u = (() => { const l = lastAssistantMessage(ctx); return (l && l.contextUsage) || null; })();
      const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
      if (ctxNow > 0 && paysAt(ctx, 'new-cycle', ctxNow)) ctx.newCycle = { ctx: ctxNow, floor: ctx.coldFloor(), at: fs2.completed };
    }
  }
  // 11. APPROVAL OVER NOTHING SHOWN. An ask to approve, post, file or execute something is answered on what the chat
  // showed: no text since the user's last typed turn that carries the thing it names (at least SHOWN_MIN characters,
  // naming its noun) is a blind approval (audit 2026-10-11, session 5e550009: a 6-stage plan and a ticket comment were
  // approved unseen, then the user typed 'show me it here'). Denied once per ask text, like the others: an ask whose
  // subject sits in a file the user has open is re-sent unchanged and passes.
  ctx.blind = approvalOverNothingShown(ctx, ctx.questions);
  // 12. A SMALL CLOSE WITH NO REVIEW RECEIPT (smallCloseOwesReview, guard-stop-contract-patterns.mts) - denied once per ask text: the verifier runs
  // before the close is put to the user, not after the answer.
  ctx.noReview = (() => { try { const f = flowState(ctx); return f.flow ? smallCloseOwesReview(f, `${turnProseBeforeAsk(ctx)}\n${ctx.askText}`) : null; } catch { return null; } })();
  // 13. A FRESH-SESSION OPTION WHERE THE SESSION COMPACTS INSTEAD (hook-prelude.mts compactCause, the user's ruling of
  // 2026-10-14). The flows' stop asks offer the hand-off from their own text; here the session compacts and goes on, so
  // the option is dropped - mechanical, so the fix is handed back: a '(Recommended)' mark it carried moves to the first
  // option left, listed first.
  ctx.compactFresh = ctx.COMPACT_INSTEAD && !ctx.payload.agent_id && ctx.questions.some((q) => q && Array.isArray(q.options) && q.options.some(ctx.isFreshOpt));
  // 14. A FRESH OPTION POINTING AT A BLOCK 'ABOVE' that the chat never showed (RESUME_ABOVE_RE, the 2026-10-17 usage
  // audit) - the block comes after the pick, so the pointer is rewritten to say that. Mechanical, fixed in place.
  ctx.pointsAbove2 = !ctx.compactFresh && ctx.questions.some((q) => q && Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && ctx.isFreshOpt(o)
    && new RegExp(ASK_ABOVE_RE.source, 'i').test(`${o.label || ''} ${o.description || ''}`))) && !fencedPasteShown(shownSinceTyped(ctx));
  // 15. A FRESH-SESSION HAND-OFF THAT DOES NOT PAY BACK (the cache-aware verdict, spec 2026-10-28 section 4): check 13's
  // drop with the verdict in place of COMPACT_INSTEAD, and it only removes. Judged on a single-select question's hand-off
  // options (isFreshHandoff); never with its part off (`guard-stop-contract:fresh-ask`), under FRESH_OFF or auto-run,
  // for nobody at the terminal, in a seat, at ctx 0 or an unmeasured floor, or when the user's newest typed prompt names
  // a fresh or new session, chat or conversation, /clear, clearing the context or starting over - the user asked, so the
  // answer may recommend it.
  ctx.handoff = null;
  if (!ctx.partOff('guard-stop-contract', 'fresh-ask') && !ctx.FRESH_OFF && !ctx.autoRun && !ctx.unattended(ctx.payload) && !ctx.payload.agent_id
    && ctx.questions.some((q) => q && !q.multiSelect && Array.isArray(q.options) && q.options.some(isFreshHandoff) && !q.options.every(isFreshHandoff))) {
    const u = (() => { const l = lastAssistantMessage(ctx); return (l && l.contextUsage) || null; })();
    const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
    if (ctxNow > 0 && !/\b(?:fresh|new) (?:session|chat|conversation)\b|\/clear\b|\bclear (?:the |this )?(?:context|chat|conversation)\b|\bstart over\b/i.test(newestTypedPrompt(ctx))) {
      const v = ctx.fresh.freshVerdict(ctxNow);
      if (!v.unmeasured && !v.pays) ctx.handoff = { ctx: ctxNow, v };
    }
  }
  ctx.dropHandoff = !!ctx.handoff;
}
