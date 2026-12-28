// guard-stop-contract-steps-4.mts - the route of an ask under auto-run: answered with its Recommended option, parked for the user, or left to the run to decide.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for. The commit gate reads commitConsentPick from here too.
import { createRequire } from 'node:module';
import type { AskOption, Why } from './guard-stop-contract-types.mts';
import { actsOnAsked, actsOnLive, actsOnQuestion, approvalClause, approvalDescription, approvalRead, asksLocalAct, asksNextStep, asksUsersFact, autoBilled, cutAtDeferral, isBareYes, isEcho, isPlanApproval, isTimePick, localCommit,localCommitOption, namesAct, ownStop, waitsForUser, withoutPastActs, withoutStaleCounts } from './guard-stop-contract-ask.mts';
import { ACT_NAMED_RE, LOSS_HEADER_RE, AMEND_OPEN_RE, AUTO_DECLINE_RE,BARE_HOLD_RE, DATA_GONE_RE, HELD_LIST_RE, RELEASE_TIME_RE, SENT_FACT_OWN_RE, SENT_FACT_RE, AUTO_CLAUSE_SPLIT_RE, AUTO_DEFERRAL_RE, AUTO_FORWARD_ACT_RE, AUTO_FRESH_RE, AUTO_HOLD_OPEN_RE, AUTO_NEXT_ACT_RE, AUTO_PICK_SCOPE_RE, AUTO_SERIES_RE, AUTO_TICKET_KEY_RE, AUTO_UPLOADS_ACT_RE, AUTO_UPLOADS_LOCAL_RE, AUTO_UPLOADS_MORE_RE, COMMIT_ACT_RE, COUNTED_COMMITS_RE, DECIDE_HOLD_RE, HOLD_ALONE_RE, MARK_TAIL_RE, NEGATED_ACT_LIST_RE, SEND_NAMES_RE, USER_FACT_RE, WAIT_DESIGN_HINT, WAIT_DESIGN_RE, WAIT_HELD_RE, WAIT_LEAD_RE, WAIT_REASON_END_RE, WAIT_UNDO_OBJECT_RE, WAIT_UNDO_RE, WAIT_WHY_MAX } from './guard-stop-contract-ask-constants.mts';
import { recommendsLoss } from './guard-stop-contract-loss.mts';
import { gradeUnderPass } from './guard-stop-contract-machine.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { AUTO_HELD_CLAUSE_RE, AUTO_OUTWARD_RE, COMMIT_CONSENT_WHY, DEV_TIME_ASKS, GENERIC_WORDS_RE, HAS_GENERIC_WORD_RE, LOSS_WHY, PASSIVE_COMMIT_AHEAD_RE, PROJECT_ASK_RE } from './guard-stop-contract-auto-ask-constants.mts';
import { RECOMMENDED_RE } from './guard-stop-contract-turn-constants.mts';
const require = createRequire(import.meta.url);

const withoutHeldClauses = (description: unknown) => String(description || '').replace(AUTO_HELD_CLAUSE_RE, ' ');

// What a hold label leaves once its held clauses are cut (null where the label opens with no hold word): the text a pick is judged on.
function holdRest(label: unknown): string | null
{
    const plain = String(label || '').replace(MARK_TAIL_RE, '');
    if (!AUTO_HOLD_OPEN_RE.test(plain)) return null;
    const [first, ...later] = plain.split(AUTO_CLAUSE_SPLIT_RE);
    const heldBy = cutAtDeferral((first ?? '').replace(AUTO_HOLD_OPEN_RE, ' '));
    const holdAlone = HOLD_ALONE_RE.test(heldBy.trim());
    const kept = later.filter((clause) => !(holdAlone && !AUTO_NEXT_ACT_RE.test(clause) && AUTO_DEFERRAL_RE.test(clause)))
        .map((clause) => (AUTO_NEXT_ACT_RE.test(clause) ? clause : cutAtDeferral(clause)));
    return [heldBy, ...kept].join(', ');
}

function holdLabel(label: unknown)
{
    const rest = holdRest(label);
    return rest !== null && !AUTO_OUTWARD_RE.test(rest) && !AUTO_FORWARD_ACT_RE.test(rest);
}

// A negated list stands for nothing only where no '?' follows it.
const withoutNegatedLists = (text: string): string => {
  const asked = text.lastIndexOf('?');
  return text.replace(NEGATED_ACT_LIST_RE, (list: string, at: number) => (at + list.length > asked ? ' ' : list));
};

// A plan approval's closing 'Plan: `<path>.md`' names the plan and asks for nothing, so an id that holds an outward word
// ('release-notes') parks no approval. Cut only where it is the one such span, ends the question, holds no space and gives
// a plan id; else the question as it is.
function withoutPlanLine(question: string): string {
  const closing = /\bPlan: `([^`\s]+\.md)`\s*$/.exec(question);
  if (!closing || question.indexOf('Plan: `') !== question.lastIndexOf('Plan: `')) return question;
  try {
    const { planIdOf } = require('./layout.mts') as typeof import('./layout.mts');
    return planIdOf(`plan: ${closing[1]}`) ? question.slice(0, closing.index).trimEnd() : question;
  } catch { return question; }
}

// `readQuestion` is true for a plan approval pick (D1.2): its label ('Approve - build it') names no act, but its question can ('Approve the plan and push to origin?').
function outwardAsk(question: string, own: string, pickLabel: unknown = '', readQuestion = false)
{
    if (actsOnLive(question, String(pickLabel))) return true;
    const keyed = (text: string) => withoutNegatedLists(text).replace(AUTO_TICKET_KEY_RE, 'ticket');
    const asked = keyed(withoutPastActs(question, SENT_FACT_RE));
    // each alone, before the join: a list that ends the question ends it there, not against the pick's words
    const mine = keyed(withoutPastActs(own, SENT_FACT_OWN_RE));
    const plain = `${asked} ${mine}`;
    // a series ask for N outward writes names them in the question, whatever its label says (final review 2026-11-18)
    const read = readQuestion || actsOnQuestion(pickLabel) ? plain : actsOnAsked(pickLabel, question) ? plain.replace(SEND_NAMES_RE, ' ') : mine;
    if (AUTO_OUTWARD_RE.test(read) || AUTO_SERIES_RE.test(question)) return true;
    return /\buploads\b/i.test(plain) && (!AUTO_UPLOADS_LOCAL_RE.test(String(pickLabel)) || AUTO_UPLOADS_ACT_RE.test(plain)
        || AUTO_UPLOADS_MORE_RE.test(String(pickLabel)));
}

// A pick that loses something the user answers for: a stop of a local test service is none, and data removed with the thing is one
// whatever the verb. No removal passes on the run's own word that it started the thing.
function loses(question: string, pick: { label: string, description?: unknown }): boolean
{
    if (DATA_GONE_RE.test(`${question} ${pick.label} ${String(pick.description || '')}`)) return true;
    return recommendsLoss(question, pick) && !ownStop(question, pick);
}

// The typed `away` covers the run's local commits. A prelude that cannot say covers nothing.
export function awayCovers(ctx: StopContractContext): boolean
{
    try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).typedPresence(ctx.payload) === 'away'; }
    catch { return false; }
}

// THE DECIDE GATE (2026-12-19, D1.1): a decide ask has the run take the act itself, so before a question gets route decide the question and
// EVERY option are read as the pick is - an outward act, a billed run, text the English list cannot read, a deletion or an overwrite
// (DECIDE_HOLD_RE). Returns the park text of the first hit, or '' when the ask may be decided.
function decideGate(ctx: StopContractContext, q: { question: string, options: Array<AskOption | null> }, covers: () => boolean): string {
  const options = q.options.filter((o): o is AskOption & { label: string } => !!o && typeof o.label === 'string');
  // a decide makes no pick, so the question itself is the act it names: read it as a bare confirm's question is read ('Which package do I publish to npm?')
  const header = String((q as { header?: unknown }).header ?? '');
  if (outwardAsk(q.question, '', 'Yes') || namesAct(q.question) || ACT_NAMED_RE.test(header) || LOSS_HEADER_RE.test(header)) return 'an outward pick';
  for (const o of options) {
    const holds = holdLabel(o.label) && !AUTO_FORWARD_ACT_RE.test(withoutHeldClauses(o.description));
    const own = `${o.label} ${withoutHeldClauses(o.description)}`.replace(AUTO_PICK_SCOPE_RE, ' ');
    if (!holds && outwardAsk(q.question, own, o.label)) return 'an outward pick';
  }
  if (options.some((o) => autoBilled(q.question, o))) return 'a billed run';
  if (options.some((o) => loses(q.question, o))) return LOSS_WHY;
  // a yes, or an option that only repeats the verb, is picked by the run for a local act alone; a grade may still leave the next step to it
  if (options.some((o) => isBareYes(o.label) || isEcho(q.question, o.label)) && !asksLocalAct(q.question)
    && !(gradeUnderPass(q.question) && asksNextStep(q.question))) return 'a bare yes to no local act';
  if (ctx.unreadable(`${q.question} ${options.map((o) => o.label).join(' ')}`)) return 'an ask the English list cannot read';
  if (DECIDE_HOLD_RE.test(`${q.question} ${options.map((o) => `${o.label} ${String(o.description || '')}`).join(' ')}`)) return 'a deletion or an overwrite';
  if (options.some((o) => AMEND_OPEN_RE.test(o.label)) && !covers()) return COMMIT_CONSENT_WHY;
  // an option that is a commit or push consent is the user's word to give: the run takes it only where their typed prompt already gave it
  // the typed `away` covers a plain local commit and no other consent
  try { if (options.some((o) => commitConsentPick(q.question, o.label) && !(awayCovers(ctx) && localCommitOption(q.question, o.label, o.description))) && !covers()) return COMMIT_CONSENT_WHY; } catch { return COMMIT_CONSENT_WHY; }   // an unread consent parks: the safe side
  return '';
}

// The commit gate's consent reader, loaded where it is used: a copy with guard-ungated-commit-receipts.mts missing then throws inside the ask's
// route, which keeps the ask with the user, and every other path of this hook runs as before (a missing helper never blocks).
export const commitGateReader = (): typeof import('./guard-ungated-commit-receipts.mts') => require('./guard-ungated-commit-receipts.mts');

// A label that is a commit, push, merge, publish, release, ship or land consent: the commit gate's own reader with the generic words blanked,
// since consentIn reads 'approve', 'yes', 'do it' and 'go ahead' as consent and a plan approval or a plain confirm would park on them.
const commitConsentLabel = (label: string): boolean =>
  commitGateReader().consentIn(label.replace(GENERIC_WORDS_RE, (m) => ' '.repeat(m.length)), 'COMMIT-GATE');

// The project ask of a workspace run (the quality skills): the user typed the command a moment ago. It opens nothing by itself, so
// every question of the call must be it and no more: the skill's question, then at most ' (k of n)' and the words of the script's `own:`
// line. Its options are folder names, so a label with no space is a name whatever word it is; one with a space is a name only where the
// workspace joins a folder by that path, and parks the ask where the folders cannot be read.
// The folders a workspace joins, as quality-run.js reads them from here; none where that cannot be read, so the ask parks.
export function joinedProjects(root: string): string[] {
  try { return (require('./quality-run-units.mts') as typeof import('./quality-run-units.mts')).hereOf(root).place.projects.map((p) => p.path); } catch { return []; }
}
export const isProjectAsk = (questions: unknown, joined: () => readonly string[] = () => []): boolean => Array.isArray(questions) && questions.length > 0
  && questions.every((q) => q?.multiSelect === true && typeof q.question === 'string' && PROJECT_ASK_RE.test(q.question.replace(/[\u2018\u2019]/g, "'"))
    && (Array.isArray(q.options) ? q.options : []).every((o: AskOption | null) =>
    {
      const label = String(o?.label ?? '').replace(MARK_TAIL_RE, '').trim();
      return !/\s/.test(label) || joined().includes(label.replace(/^'(.*)'$/, '$1'));
    }));

// The asks of the time-estimate skill (habits-dev-time), by the first question's header and opening words, as written: they ask who the user is
// and what they want estimated, so a present user answers them.
export const isDevTimeAsk = (questions: unknown): boolean =>
{
  if (!Array.isArray(questions)) return false;
  const texts = DEV_TIME_ASKS.get(questions[0]?.header);
  return texts !== undefined && texts.some((text) => String(questions[0].question).startsWith(text));
};

// The commit consent of one picked label, whatever its lead (D1.5). A confirm-word label ('Yes', 'Go ahead', 'Do it', 'Approve') names no act of
// its own, so the question is read with it, as outwardAsk reads it: only a commit word in the question makes it a consent. A hold-lead label is
// read in what its held clauses leave, and only where the label as written is no refusal either ('Don't commit' leaves 'commit' but refuses it).
export function commitConsentPick(rawQuestion: string, label: string): boolean {
  const plain = label.replace(MARK_TAIL_RE, '');
  // a time picked under 'When' consents to nothing
  if (isTimePick(rawQuestion, plain)) return false;
  // a plan, spec or design approval (D1.2) is read on its own ask: the commit words a question holds after its '?' describe the plan, not the act asked
  const counted = withoutStaleCounts(rawQuestion);
  const asked = COMMIT_ACT_RE.test(counted) ? counted : counted.replace(COUNTED_COMMITS_RE, '$1$2 ');
  const question = isPlanApproval(rawQuestion, plain) ? approvalClause(withoutPlanLine(asked)) : withoutNegatedLists(asked);
  const rest = holdRest(label);
  if (rest !== null) return commitConsentLabel(plain) && commitConsentLabel(rest);
  const joined = actsOnQuestion(label) || HAS_GENERIC_WORD_RE.test(plain);
  return (joined && PASSIVE_COMMIT_AHEAD_RE.test(question)) || commitConsentLabel(joined ? `${question} ${plain}` : plain);
}

// Whether a parked wait may say how a design choice is asked: every question of the ask that waits states a design or product reason, names no held
// act and no fact only the user holds, and the decide gate holds nothing in it. It changes no verdict, and a read that fails gives no hint.
function waitHint(ctx: StopContractContext, questions: unknown[], covers: () => boolean): boolean {
  try {
    if (ctx.partOff('guard-stop-contract', 'wait-hint')) return false;
    return (questions as Array<{ question: string, options: Array<AskOption | null> } | null>).every((q) => {
      if (!q || !waitsForUser(q.question)) return true;
      const [stated = ''] = q.question.replace(WAIT_LEAD_RE, '').split(WAIT_REASON_END_RE);
      if (!WAIT_DESIGN_RE.test(stated)) return false;
      const texts = [q.question, ...q.options.flatMap((o) => (o ? [String(o.label || ''), String(o.description || '')] : []))];
      const whole = texts.join('\n');
      if (WAIT_UNDO_RE.test(whole) && WAIT_UNDO_OBJECT_RE.test(whole)) return false;
      return !texts.some((text) => WAIT_HELD_RE.test(text) || USER_FACT_RE.test(text)) && !decideGate(ctx, q, covers);
    });
  } catch { return false; }
}

// `why` is an optional out object: when the ask is not answered, `why.text` says why and `why.route` where it goes - park (the act waits
// for the user) or decide (the run takes the pick itself); a null with no route reads as park (D1.1, the route table).
export function autoAnswers(ctx: StopContractContext, questions: unknown, why: Why = {}, covers: () => boolean = () => false): Record<string, string> | null {
  const park = (text: string): null => { why.text = text; why.route = 'park'; return null; };
  if (!Array.isArray(questions) || !questions.length) return park('a question the hook cannot read');
  const answers: Record<string, string> = {};
  const away = awayCovers(ctx);
  let decided = '';
  let held = false;
  for (const q of questions) {
    if (!q || typeof q.question !== 'string' || !Array.isArray(q.options)) return park('a question the hook cannot read');
    const marked = q.options.filter((o: AskOption | null) => o && typeof o.label === 'string' && RECOMMENDED_RE.test(o.label));
    // a plan, spec or design approval is never parked for its wording (D1.2): auto-run approves a draft under its pass level too (plan-approval.md), so its grade,
    // a hold word in another option and a commit word after its own ask are no hold here. It is judged first; its pick still meets the outward (the whole question
    // is read), billed and unreadable checks below.
    const approves = !q.multiSelect && marked.length === 1 && isPlanApproval(q.question, marked[0].label);
    // a question that waits for the user never falls to decide: only a spec, design or plan approval is answered
    if (!approves && waitsForUser(q.question)) {
      if (waitHint(ctx, questions, covers)) why.note = WAIT_DESIGN_HINT;
      return park(`waits for you: ${q.question.replace(WAIT_LEAD_RE, '').trim()}`.slice(0, WAIT_WHY_MAX));
    }
    // only the user knows what they did, hold or see: under every mode
    if (asksUsersFact(q.question)) return park('a fact only the user knows');
    // a set, a grade under its pass level and a missing or doubled mark have no one pick: the run decides, once the gate finds nothing held
    const unpicked = approves ? '' : q.multiSelect ? 'a multi-select question' : gradeUnderPass(q.question) ? 'a grade under its pass level' : marked.length !== 1 ? 'no single Recommended option' : '';
    if (unpicked) {
      const hit = decideGate(ctx, q, covers);
      if (hit) return park(hit);
      decided ||= unpicked;
      continue;
    }
    // The fresh-session hand-off is never taken: nobody is there to paste its resume block (task-solve's AUTO rule). An ask that
    // recommends it past a trigger gets the next option in the template's order, the smallest safe mode.
    const pick = AUTO_FRESH_RE.test(marked[0].label)
      ? q.options.find((o: AskOption | null) => o && typeof o.label === 'string' && o !== marked[0] && !AUTO_FRESH_RE.test(o.label)) : marked[0];
    if (!pick) {
      if (waitsForUser(q.question)) return park('no option left after the fresh-session hand-off');
      const hit = decideGate(ctx, q, covers);
      if (hit) return park(hit);
      decided ||= 'no option left after the fresh-session hand-off';
      continue;
    }
    // under the typed `away` a local commit is covered, so its description ('undo with reset') approves and holds nothing
    if (away && !approves && localCommit(q.question, pick.label, pick.description)) { answers[q.question] = pick.label; continue; }
    if (AMEND_OPEN_RE.test(pick.label) && !covers()) return park(COMMIT_CONSENT_WHY);
    const described = approves ? approvalDescription(pick.description) : pick.description;
    const holds = holdLabel(pick.label) && !AUTO_FORWARD_ACT_RE.test(withoutHeldClauses(described));
    const own = `${pick.label} ${withoutHeldClauses(described)}`.replace(AUTO_PICK_SCOPE_RE, ' ');
    // a time picked under 'When' is no act: the asking sentence is read, and the description for an act ahead
    const timed = isTimePick(q.question, pick.label);
    const read = approves ? approvalRead(q.question) : timed ? (q.question.split('?')[0] ?? '') : q.question;
    const timedActs = (): boolean => AUTO_OUTWARD_RE.test(read) || AUTO_OUTWARD_RE.test(pick.label.replace(RELEASE_TIME_RE, ' ')) || AUTO_FORWARD_ACT_RE.test(String(pick.description || ''));
    if (timed ? timedActs() : !holds && outwardAsk(read, own, pick.label, approves)) return park('an outward pick');
    // an act the asking sentence names waits whatever the label says; a hold, a decline and a commit consent (its own route) are read apart
    const header = String((q as { header?: unknown }).header ?? '');
    if (!holds && !AUTO_DECLINE_RE.test(pick.label) && !commitConsentPick(q.question, pick.label) && (namesAct(read) || ACT_NAMED_RE.test(header))) return park('an outward pick');
    if (autoBilled(read, pick)) return park('a billed run');
    if (loses(read, { label: pick.label, description: String(pick.description || '').replace(HELD_LIST_RE, ' ') })) return park(LOSS_WHY);
    // a bare yes names no act: it is answered only where the question names a local one (the outward reasons above come first)
    // a commit or push consent waits on its own route, with its own reason; a plan approval is read here still, since `away` may excuse its consent
    const consent = !approves && commitConsentPick(q.question, pick.label);
    if (isBareYes(pick.label) && (LOSS_HEADER_RE.test(header) || (!consent && !asksLocalAct(read)))) return park('a bare yes to no local act');
    if (isEcho(q.question, pick.label)) return park('a pick that only repeats the question');
    // an ask the English list cannot read waits for the user: a miss could push or post for them, a wait costs one click
    if (ctx.unreadable(`${read} ${pick.label}`)) return park('an ask the English list cannot read');
    // only the user holds work: a pick that does nothing is not answered in their name
    if (BARE_HOLD_RE.test(pick.label.replace(MARK_TAIL_RE, ''))) held = true;
    answers[q.question] = pick.label;
  }
  if (held) { why.text = 'a hold is the user\'s to give'; why.route = 'hold'; return null; }
  if (decided) { why.text = decided; why.route = 'decide'; return null; }
  return answers;
}
