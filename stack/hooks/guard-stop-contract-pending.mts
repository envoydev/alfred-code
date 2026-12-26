// guard-stop-contract-pending.mts - what a close says is done, pending or handed back.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { APPROVAL_WORDS, CANNOT_RUN_HERE_RE, CARRIED_OPEN_RE, CLAIM_RES, COND_CLAUSE_RE, DECISION_RECORD_LINE_RE, DECISION_RECORD_RE, DELIVERABLE_HANDOFF_RE, DIFF_HOLD_RE, DONE_NOISE_RE, EARLIER_DONE_RE, FUTURE_DONE_RE, HANDBACK_RE, HANDOFF_ACT_RE, HANDOFF_TIMING_RE, LATER_ITEM_RE, LIST_ITEM_RE, NEGATED_DONE_RE, NEGATED_PENDING_RE, NOTHING_PENDING_RE, NOT_RUN_LINE_RE, NOT_RUN_RE, NOT_RUN_SPAN_RE, NO_HANDBACK_RE, OPEN_ACT_RE, OPEN_HEADING_RE, OTHERS_ITEM_RE, OWED_BY_YOU_RE, PAST_REPORT_CLAUSE, PENDING_RE, PERSON_ASK_RE, QUOTED_SPAN_RE, RUNNING_ITEM_RE, USER_CHOSE_RE, WAIT_WORD_RE, WORK_WORDS, YOU_CLAUSE_RE } from './guard-stop-contract-pending-constants.mts';

// A close without its quotes and without the done words it negates, plans or reports of an earlier turn.
export const doneProse = (text: string) => text.replace(QUOTED_SPAN_RE, ' ').replace(NEGATED_DONE_RE, ' ').replace(FUTURE_DONE_RE, ' ').replace(EARLIER_DONE_RE, ' ');

// A close without its code spans, its paths and its negated pending words.
export function closeProse(text: string) {
  return text
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/(?:^|\s)(?:~|\.{1,2})?\/[^\s`)\]]*/g, ' ')
    .replace(/\b\w[\w.-]*\/[\w.-]+\/[\w.-]*/g, ' ')
    .replace(NEGATED_PENDING_RE, ' ');
}

// Whether a close says that nothing is pending, with nothing else owed by the user.
export const nothingPending = (tail: string, closeTail: string) => NOTHING_PENDING_RE.test(tail) && !OWED_BY_YOU_RE.test(closeTail.replace(NOTHING_PENDING_RE, ' '));

// True when the close holds a hand-off and every other sentence of it is free of a pending item and a hand-back. A hand-off
// sentence is read with its hand-off phrase and a leading 'next step:' label blanked: what is left may hold no pending item
// and no hand-back (an approval or a decision asked of the user). A send line may name only its timing.
export function onlyHandoffPending(closeTail: string) {
  const sentences = closeTail.split(/(?<=[.!?])\s+|\n+|;\s*/).filter((s) => s.trim());
  let handed = false;
  for (const raw of sentences) {
    if (DELIVERABLE_HANDOFF_RE.test(raw)) {
      handed = true;
      const rest = raw.replace(new RegExp(DELIVERABLE_HANDOFF_RE.source, 'gi'), ' ').replace(/^\W*next steps?\s*:/i, ' ');
      if (PENDING_RE.test(rest) || handsBack(rest)) return false;
      continue;
    }
    const sentence = HANDOFF_ACT_RE.test(raw) ? raw.replace(HANDOFF_TIMING_RE, ' ') : raw;
    if (PENDING_RE.test(sentence) || handsBack(sentence)) return false;
  }
  return handed;
}

const blankRecords = (t: string) => t.replace(DECISION_RECORD_RE, (m) => m.replace(/[^\n]/g, ' '))
  .replace(DECISION_RECORD_LINE_RE, (m) => ' '.repeat(m.length));

function blankOthersItems(text: string) {
  const lines = text.split('\n');
  const out = lines.map((l) => (LIST_ITEM_RE.test(l) && OTHERS_ITEM_RE.test(l) ? ' '.repeat(l.length) : l));
  for (let i = 0; i < out.length; i += 1) {
    if (!OPEN_HEADING_RE.test(out[i] ?? '')) continue;
    let j = i + 1;
    while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '') && (lines[j] ?? '').search(/\S/) > (lines[i] ?? '').search(/\S/)) j += 1;
    if (j === i + 1) while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '')) j += 1;
    if (j > i + 1 && out.slice(i + 1, j).every((l) => !l.trim())) out[i] = ' '.repeat((out[i] ?? '').length);
  }
  return out.join('\n');
}

// A text with each character but its line breaks blanked, so that every index stays.
export const blankLines = (m: string) => m.replace(/[^\n]/g, ' ');

// A close with the items blanked that no one owes now; every index stays.
export function pendingProse(text: string) {
  return blankOthersItems(blankRecords(text).replace(DIFF_HOLD_RE, blankLines).replace(CARRIED_OPEN_RE, blankLines)
    .replace(LATER_ITEM_RE, blankLines).replace(USER_CHOSE_RE, blankLines)
    .replace(NOT_RUN_SPAN_RE, (m) => (CANNOT_RUN_HERE_RE.test(m) ? blankLines(m) : m)));
}

// Whether a close hands the next move to the user.
export function handsBack(closeTail: string) {
  const t = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  return HANDBACK_RE.test(t) || PERSON_ASK_RE.test(t) || OPEN_ACT_RE.test(t);
}

// What a forward read leaves out: a parenthetical aside records a call already made ('not run (your call,
// environment-sensitive)'), a past report clause, a record of decisions taken.
const blankPastClauses = (closeTail: string) => closeTail.replace(/\([^()\n]*\)/g, (m) => ' '.repeat(m.length))
  .replace(PAST_REPORT_CLAUSE, (m: string, kept: string) => kept + ' '.repeat(m.length - kept.length));

const blankPast = (closeTail: string) => blankRecords(blankPastClauses(closeTail)).replace(DIFF_HOLD_RE, (m) => ' '.repeat(m.length));

// The pending half of a done close also takes a FUTURE-frame hand-back with no pending word ('Push when you approve',
// 'The push is yours'), never a past report (re-verify 3 R3-M2).
export function handsBackAhead(closeTail: string) {
  return handsBack(blankPast(closeTail));
}

// The words that made it a hand-back, for the ledger row: with no PENDING_RE word its pending half read the literal
// 'undefined' (audit 2026-10-10 C15, 5e550031: 'committed + undefined' over 'held for your review').
export function handBackText(closeTail: string) {
  const t = blankPast(closeTail).replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  for (const re of [HANDBACK_RE, PERSON_ASK_RE, OPEN_ACT_RE]) { const m = t.match(re); if (m) return m[0].trim(); }
  return 'hand-back';
}

// The pending words of a close, each with its index.
export function pendingItems(closeTail: string) {
  return [...closeTail.matchAll(new RegExp(PENDING_RE.source, 'gi'))];
}

// Whether a pending word waits on running work, and not on an approval or a step.
export function itemIsAWait(closeTail: string, m: RegExpExecArray) {
  if (RUNNING_ITEM_RE.test(m[0])) return true;
  if (!WAIT_WORD_RE.test(m[0])) return false; // a step, not a wait
  const object = closeTail.slice(m.index + m[0].length).split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  // a bare 'awaiting review' names no running seat, and the FIRST noun decides: work before approval is a wait on the
  // work ('awaiting the verifier's answer'), approval first is a hand-back (re-verify 2 R2-B1, R2-m3); the running
  // work's own possessive is the work ('waiting for its sign-off' - a resumed verifier, audit 2026-10-10 C15, 5e550060)
  if (/^reviews?\b/i.test(object)) return false;
  const a = object.search(APPROVAL_WORDS);
  const w = object.search(WORK_WORDS);
  return w >= 0 && (a < 0 || w < a);
}

// The sentence of a text that holds the character at `index`.
export function sentenceAt(text: string, index: number) {
  const before = text.slice(0, index);
  const from = Math.max(before.lastIndexOf('.'), before.lastIndexOf('\n'), before.lastIndexOf('!'), before.lastIndexOf(';')) + 1;
  const m = /[.!;\n]/.exec(text.slice(index));
  return text.slice(from, m ? index + m.index : text.length);
}

// The word by which a close claims its work done, or null. A close that says a check did not run claims nothing.
export function doneClaim(text: unknown) {
  const sentences = String(text || '').replace(DONE_NOISE_RE, ' ').split(/(?<=[.!?])\s+|\n+/)
    .map((raw) => raw.trim().replace(/^(?:[-*>]|\d+\.)\s+/, '').replace(/^\*\*|\*\*$/g, ''));
  if (sentences.some((s) => NOT_RUN_LINE_RE.test(s))) return null; // the honest close the skill asks for
  for (const whole of sentences) {
    if (!whole || /\?["')\]*]*$/.test(whole)) continue; // a question claims nothing
    if (NOT_RUN_RE.test(whole)) continue; // this sentence says it did not run
    const s = whole.replace(YOU_CLAUSE_RE, ' ').replace(COND_CLAUSE_RE, ' ').replace(/^[\s,;:-]+/, '');
    for (const re of CLAIM_RES) {
      const m = re.exec(s);
      if (m && !/\b(?:not|never|no|nothing|yet to)\s+(?:\w+\s+)?$|n't\s+(?:\w+\s+)?$/i.test(s.slice(Math.max(0, m.index - 30), m.index + m[0].length - (m[1] ?? '').length))) return m[1];
    }
  }
  return null;
}
