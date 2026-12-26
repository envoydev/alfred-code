// guard-stop-contract-ask.mts - what an AskUserQuestion asks: a wait, a step only the user can do, a billed act, an approval, a hand-off.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { AskOption } from './guard-stop-contract-types.mts';
import { ACT_VERB_RE, APPROVE_LABEL_RE, APPROVE_OBJECT_RE, APPROVE_WORD_RE, AUTO_AMOUNT_RE, AUTO_BILL_RE, AUTO_CLAUSE_SPLIT_RE, AUTO_DECLINE_RE, AUTO_DEFERRAL_END_RE, AUTO_DEFERRAL_RE, AUTO_FORWARD_AMOUNT_RE, CHANGE_VERBS, COMMIT_ACT_RE, CONFIRM_WORDS, DESCRIBED_RE, HANDOFF_NEGATED_RE, HANDOFF_OPEN_RE, HANDOFF_PLACE_RE, MARK_TAIL_RE, MONEY_WORD_RE, NOT_A_FILE_RE, NO_ACT_WORDS, PAYS_RE, PRONOUN_ACT_RE, QUESTION_MARK_END_RE, REMOTE_NAME_RE, REMOTE_STATE_RE, SENTENCE_SPLIT_RE, SPEND_DATA_RE, STALE_ANY_RE, STALE_IN_BRACKETS_RE, TAIL_ACT_FORM_RE, TAIL_ACT_WORD_RE, TAIL_CLAUSE_SPLIT_RE, TAIL_OTHER_CHAR_RE, TAIL_PERSON_RE, TAIL_SUBJECT_OPEN_RE, USER_STATE_RE, USER_STEP_I_RE, USER_STEP_REASON, USER_STEP_VERBS, USER_STEP_YOU_RE, WAIT_PREFIX_RE, WORD_RE } from './guard-stop-contract-ask-constants.mts';

// Whether a text speaks of the state of a remote.
export const namesRemoteState = (text: string) => REMOTE_STATE_RE.test(text) || REMOTE_NAME_RE.test(text);

// Whether an ask opens on the words that hold it for the user.
export function waitsForUser(question: unknown)
{
    return WAIT_PREFIX_RE.test(String(question || ''));
}

// The refusal of an ask about the user's own state, or whose marked option is a step only they can do; null for any other ask.
export function userStepAsk({ question, marked }: { question: unknown, marked: unknown })
{
    const label = String(marked || '').replace(MARK_TAIL_RE, '');
    const you = USER_STEP_YOU_RE.exec(label);
    const aboutUser = USER_STATE_RE.test(String(question || ''));
    const userStep = USER_STEP_I_RE.test(label) || (!!you && USER_STEP_VERBS.has((you[1] ?? '').toLowerCase()));
    if (!aboutUser && !userStep) return null;
    const what = aboutUser ? 'asks about the user\'s own state or whereabouts' : `marks '${label.slice(0, 80)}', a step only the user can do`;
    return { reason: `Blocked: this AskUserQuestion ${what}. An ask is for a choice the user can make from here: ${USER_STEP_REASON}. `
      + 'A pick in your own voice opens with a verb (\'Run the tests, then I\'ll push\'); reword the ask if it was not about the user.' };
}

// A part of an ask that adds no act: nothing, one word of description, or a bare yes.
const addsNoAct = (part: string, description: boolean): boolean => (description && /^\s*[\w'-]*[.!]?\s*$/.test(part)) || namesNoAct(part) || SPEND_DATA_RE.test(part);

// Whether every word of a text is a yes or a word that names no act.
export const namesNoAct = (text: string): boolean => (text.toLowerCase().replace(/\bno objections?\b/g, '').match(/[a-z]+/g) ?? []).every((word) => CONFIRM_WORDS.has(word) || NO_ACT_WORDS.has(word));

// The question without the counts of old rows it only describes. One that would commit keeps every word.
export function withoutStaleCounts(question: string): string {
  if (COMMIT_ACT_RE.test(question.replace(STALE_ANY_RE, ' '))) return question;
  return question.split(/(?<=[.!?])(\s+)/).map((sentence) => {
    if (!DESCRIBED_RE.test(sentence) || NOT_A_FILE_RE.test(sentence)) return sentence;
    return /\?\s*$/.test(sentence) ? sentence.replace(STALE_IN_BRACKETS_RE, '$1 ') : sentence.replace(STALE_ANY_RE, ' ');
  }).join('');
}

// Whether the marked option spends money: it bills, or names an amount. A declining option is read by its label alone.
export function autoBilled(question: string, pick: { label: string, description?: unknown }) {
  const whole = `${question} ${pick.label} ${pick.description || ''}`;
  const data = !MONEY_WORD_RE.test(whole) && !/\d/.test(whole) && addsNoAct(question, false) && addsNoAct(pick.label.replace(MARK_TAIL_RE, ''), false) && addsNoAct(String(pick.description || ''), true);
  const bills = (text: string): boolean => (!data && AUTO_BILL_RE.test(text)) || PAYS_RE.test(text);
  if (AUTO_DECLINE_RE.test(pick.label)) return bills(pick.label) || AUTO_AMOUNT_RE.test(pick.label);
  const own = `${pick.label} ${pick.description || ''}`;
  return bills(own) || AUTO_AMOUNT_RE.test(own) || bills(question) || AUTO_FORWARD_AMOUNT_RE.test(question);
}

// A plan approval is answered before the decide branch and the commit-consent read (D1.2): the pick passes APPROVE_LABEL_RE and APPROVE_OBJECT_RE.
export const isPlanApproval = (question: string, label: string): boolean => APPROVE_LABEL_RE.test(label) && APPROVE_OBJECT_RE.test(`${question} ${label}`);

const describes = (clause: string): boolean => !TAIL_ACT_WORD_RE.test(clause)
    || (TAIL_SUBJECT_OPEN_RE.test(clause) && !TAIL_PERSON_RE.test(clause) && !TAIL_ACT_WORD_RE.test(clause.replace(TAIL_ACT_FORM_RE, ' ')));

// The question up to its mark where what follows only describes the draft to approve; else the whole question.
export function approvalClause(question: string): string
{
    const mark = QUESTION_MARK_END_RE.exec(question);
    if (!mark) return question;
    const end = mark.index + 1;
    const upToMark = question.slice(0, end);
    const lastSentence = upToMark.split(SENTENCE_SPLIT_RE).pop() ?? '';
    const lastClause = lastSentence.split(AUTO_CLAUSE_SPLIT_RE).pop() ?? '';
    if (!APPROVE_OBJECT_RE.test(lastClause) && !APPROVE_WORD_RE.test(lastClause)) return question;
    const tail = question.slice(end);
    if (TAIL_OTHER_CHAR_RE.test(tail)) return question;
    const tailClauses = tail.split(SENTENCE_SPLIT_RE).flatMap((sentence) => sentence.split(TAIL_CLAUSE_SPLIT_RE));
    return tailClauses.every(describes) ? upToMark : question;
}

function bareConfirm(label: unknown)
{
    const words = String(label || '').replace(MARK_TAIL_RE, '').toLowerCase().match(WORD_RE) || [];
    return words.length > 0 && words.every((word) => CONFIRM_WORDS.has(word));
}

// Whether a label is a bare yes, or acts on the 'it' the question names.
export function actsOnQuestion(label: unknown)
{
    return bareConfirm(label) || PRONOUN_ACT_RE.test(String(label || '').replace(MARK_TAIL_RE, ''));
}

// Whether a label opens on an act the question names too.
export function actsOnAsked(label: unknown, question: string)
{
    const first = /^\s*([a-z]+)/i.exec(String(label || ''))?.[1]?.toLowerCase() ?? '';
    // 'it' in 'Make it public' is whatever the question names
    if (first === 'yes' || first === 'allow' || /^\s*make\s+it\s+public\b/i.test(String(label))) return true;
    if (!ACT_VERB_RE.test(first)) return false;
    return new RegExp(`\\b(?:${new RegExp(`^(?:${CHANGE_VERBS})$`).test(first) ? CHANGE_VERBS : first})\\b`, 'i').test(question);
}

// A text without the part it defers ('later', 'once', 'after'), up to the act that follows it.
export const cutAtDeferral = (text: string): string =>
{
    const at = text.search(AUTO_DEFERRAL_RE);
    if (at < 0) return text;
    const tail = AUTO_DEFERRAL_END_RE.exec(text.slice(at));
    return tail ? `${text.slice(0, at)} ${cutAtDeferral(tail[1] ?? '')}` : text.slice(0, at);
};

// A fresh-session HAND-OFF option (spec 2026-10-28 section 4): its label opens on the move - Resume, Start, Continue or
// Build - and moves the work 'in a fresh session' (or a new one, or a chat) further on, with no 'no', 'not', 'never' or
// 'without' word before it. A label that only mentions a session ('Build the new session expiry check', 'Continue fixing
// the fresh session bug') is the user's own work (the final review, 2026-10-29), and a setting ('Offer a fresh session',
// the init walk) or an audit's own hand-off ('Hand off to a fresh session', capture-usage-report) is none.
export function isFreshHandoff(o: AskOption | null): boolean {
  const label = o && typeof o === 'object' ? String(o.label || '') : '';
  const m = HANDOFF_PLACE_RE.exec(label);
  return !!m && HANDOFF_OPEN_RE.test(label) && !HANDOFF_NEGATED_RE.test(label.slice(0, m.index));
}
