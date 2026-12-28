// guard-stop-contract-auto-ask.mts - an ask while auto-run is on: answered with its Recommended option, denied with what the run does instead, or left to the user.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Scan } from './guard-ungated-commit-types.mts';
import type { AskOption, ToolInput, Why } from './guard-stop-contract-types.mts';
import { approvalRead, isPlanApproval, localCommit } from './guard-stop-contract-ask.mts';
import { AUTO_FILING_RE, AUTO_TICKET_KEY_RE, COMMIT_SENTENCE_RE, COMMIT_WORDS_RE, SECOND_ACT_RE } from './guard-stop-contract-ask-constants.mts';
import { classifierDeniedThisTurn, lastWorkCallId } from './guard-stop-contract-transcript.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { AWAY_COMMIT_REST, AWAY_COMMIT_TEXT, COMMIT_CONSENT_WHY, COVERED_TEXT, DECIDE_TEXT, HOLD_TEXT, PARK_TEXT, REPEAT_TEXT } from './guard-stop-contract-auto-ask-constants.mts';
import { newestTypedPrompt, userPresent } from './guard-stop-contract-prompts.mts';
import { claimMarker, logDir, projectRoot, sessionName } from './guard-stop-contract-state.mts';
import { ledgerRow } from './guard-stop-contract-ledger.mts';
import { redactShapes } from './guard-stop-contract-steps-3.mts';
import { autoAnswers, awayCovers, commitConsentPick, commitGateReader, isDevTimeAsk, isProjectAsk, joinedProjects } from './guard-stop-contract-steps-4.mts';
import { newestConsentText, turnProseBeforeAsk } from './guard-stop-contract-steps-5.mts';
import { flowFieldNotes } from './guard-stop-contract-steps-6.mts';
import { RECOMMENDED_RE } from './guard-stop-contract-turn-constants.mts';
const require = createRequire(import.meta.url);

// The commit gate reads the newest typed turn alone, so the hook agrees with it: the user's own word to commit covers the ask.
function typedCovers(ctx: StopContractContext): boolean {
  return commitGateReader().trivialConsent({ typedRaw: [{ text: newestConsentText(ctx), ts: Infinity }], answers: [] } as unknown as Scan);
}

// The loop guard of one denied ask: an exclusive marker per (session, ask, newest typed prompt, work cycle). True where the marker is new; false
// where it exists - the same ask again with no work between. The key is built here, never from ctx.askText, which readAskText sets after this runs.
function spendAutoDeny(ctx: StopContractContext, input: ToolInput): boolean {
  const key = crypto.createHash('sha1').update(`${JSON.stringify(input.questions ?? null)}\n${newestTypedPrompt(ctx)}\n${lastWorkCallId(ctx.payload.transcript_path)}`).digest('hex').slice(0, 16);
  const claim = claimMarker(path.join(logDir(ctx), `guard-stop-autodeny-${sessionName(ctx.payload)}-${key}`));
  if (claim === 'unwritable') throw new Error('no marker can be written');   // the caller keeps the ask with the user
  return claim === 'new';
}

// a wait or park the tracker-filing clause caused names it, so its false holds can be counted from the ledger (usage audit 2026-11-19)
function trackerFilingAsk(input: ToolInput): boolean {
  return (Array.isArray(input.questions) ? input.questions : []).some((q) => q && Array.isArray(q.options) && q.options.some((o: AskOption | null) =>
    o && RECOMMENDED_RE.test(String(o.label || '')) && AUTO_FILING_RE.test(`${q.question} ${o.label} ${o.description || ''}`.replace(AUTO_TICKET_KEY_RE, 'ticket'))));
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

// An answered plan approval that names seats and one plan is recorded for the dispatch gate. A missing helper or a write
// that fails changes nothing: the gate then refuses the seats, as before.
function recordApprovals(ctx: StopContractContext, answers: Record<string, string>): void {
  try {
    const { recordAutoApproval, planNamedBy, namesSeats } = require('./auto-approval.mts') as typeof import('./auto-approval.mts');
    const root = projectRoot(ctx);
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
    return asksHeldPlan(projectRoot(ctx), ctx.payload, questions);
  } catch { return false; }
}
// Nobody to show an ask to. A failed read is away: the ask parks and nothing is answered.
function awayFromAsk(ctx: StopContractContext): boolean {
  try {
    const { nobodyCanAnswer, userAway, heardLately } = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return nobodyCanAnswer(ctx.payload) || (userAway(ctx.payload) && !heardLately(ctx.payload));
  } catch { return true; }
}

// The ask of a live auto-run. It exits where the ask is answered or denied; it returns where the ask waits for the user.
export function routeAutoAsk(ctx: StopContractContext): void {
  // The typed `present`: every question is the user's. It is neither answered, denied nor rewritten; the form checks after this still run.
  if (userPresent(ctx)) {
    ledgerRow(ctx, { tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-waits', reason: 'auto-mode: the ask goes to the user - the user is present' });
    ctx.autoAskWaits = true;
    return;
  }
  const input = ctx.payload.tool_input || {};
  const waited: Why = {};
  const denied = classifierDeniedThisTurn(ctx.payload.transcript_path, ctx.payload.tool_use_id);
  if (denied) { waited.text = 'an ask after the auto-mode classifier denied a call - the denial is the user\'s to settle'; waited.route = 'park'; }
  // The project ask of a workspace run shows while the user is present. A presence that cannot be read counts as away: the ask is
  // parked, and the close prints the command to type. The time-estimate skill's questions show the same way; unread, they go the usual way.
  let present = false;
  const devTime = isDevTimeAsk(input.questions);
  try { present = !denied && (devTime || isProjectAsk(input.questions, () => joinedProjects(projectRoot(ctx)))) && !ctx.askerAway(ctx.payload); } catch { present = false; }
  if (present) waited.text = devTime ? 'the questions of a time estimate' : 'the projects of a workspace run';
  const away = awayCovers(ctx);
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
      // under the typed `away` a plan approval that asks for no more than local commits asks for none: the consent is gone once the
      // commit words are cut, and they are what `away` covers
      const commitsOnly = (question: string, label: string): boolean => away && isPlanApproval(question, label) && !/commit/i.test(label)
        && !commitConsentPick(approvalRead(question).replace(COMMIT_WORDS_RE, ' '), label)
        && !approvalRead(question).split(/(?<=[.!?])\s+/).some((s) => COMMIT_SENTENCE_RE.test(s) && SECOND_ACT_RE.test(s));
      const consenting = Object.entries(answers).filter(([question, label]) => commitConsentPick(question, label) && !commitsOnly(question, label));
      const described = (question: string, label: string): unknown => (input.questions as Array<{ question?: unknown, options?: AskOption[] }>)
        .find((q) => q.question === question)?.options?.find((o) => o.label === label)?.description;
      if (consenting.length && typedCovers(ctx)) denyAutoAsk(ctx, input, 'auto-ask-covered', COVERED_TEXT, 'the user\'s typed word covers it');
      else if (consenting.length && away && consenting.every(([question, label]) => localCommit(question, label, described(question, label)))) {
        const rest = Object.keys(answers).length > consenting.length ? AWAY_COMMIT_REST : '';
        denyAutoAsk(ctx, input, 'auto-ask-covered', `${AWAY_COMMIT_TEXT}${rest}`, 'the typed away covers a local commit');
      }
      else if (consenting.length) denyAutoAsk(ctx, input, 'auto-ask-parked', PARK_TEXT(COMMIT_CONSENT_WHY), COMMIT_CONSENT_WHY);
    } else if (present) { /* neither answered nor denied */ } else if (waited.route === 'hold') denyAutoAsk(ctx, input, 'auto-ask-hold', HOLD_TEXT, waited.text || 'no reason recorded');
    else if (waited.route === 'decide') denyAutoAsk(ctx, input, 'auto-ask-decided', DECIDE_TEXT, waited.text || 'no reason recorded');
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
