// auto-approval-words.mts - how one message, question or label reads for a plan approval auto-run answered (auto-approval.mts): the plan a question names, a go-ahead, and the words that take the approval back.
// Pure: text in, a verdict out; no file, no git, no environment.
import { ABOUT_LEAD_RE, ASKING_LEAD_RE, CHANGED_MIND_RE, CHANGE_RE, FILLER_ALL_RE, GO_CLAUSE_RE, GO_RE, GO_WORDS, GO_WORD_RE, HALT_WORD_RE, LED_QUESTION_RE, NEGATED_HALT_RE, NEVER_MIND_RE, NOT_ASKING_RE, ONLY_APPROVES_RE, ONLY_FILLER_RE, ONLY_LOOKS_RE, PLAN_PART_RE, PLAN_SPAN_RE, PUTS_OFF_RE, QUESTION_RE, RESTART_CLAUSE_RE, RESUME_RE, SEAT_LABELS, SHORT_PLEASE_RE, SMALL_THING_RE, STOP_FILL_RE, STOP_OWN_RE, STOP_RES, STOP_WORD_RE, TAKEN_BACK_RE, WITH_LEAD_RE } from './auto-approval-constants.mts';
import { autoEventOf } from './hook-prelude-answers.mts';
import { planIdOf } from './layout.mts';

// The plan paths a question names in its Plan spans.
export const planPathsIn = (question: unknown): string[] => [...String(question || '').matchAll(PLAN_SPAN_RE)].map(([, plan = '']) => plan);
// The one plan a question names, else ''.
export function planNamedBy(question: unknown): string {
  const [only, ...more] = planPathsIn(question);
  return only !== undefined && !more.length ? planIdOf(`plan: ${only}`) || '' : '';
}
export const namesSeats = (label: unknown): boolean => SEAT_LABELS.has(String(label || '').replace(/\s*\(Recommended\)\s*$/i, '').trim());

// after one of these words: no object, or the build's own
const ownOrNone = (text: string, words: RegExp, lead?: RegExp): boolean => [...text.matchAll(words)].some((m) => {
  let rest = text.slice(m.index + m[0].length, m.index + m[0].length + 80).replace(/^[^\S\n]+/, '').replace(STOP_FILL_RE, '');
  if (lead) rest = rest.replace(lead, '').replace(STOP_FILL_RE, '');
  const head = /^[a-z]+(?![a-z-])/i.exec(rest)?.[0];
  return head ? STOP_OWN_RE.test(head) : !/^[\w-]/.test(rest);
});
const stopsBuild = (text: string): boolean => ownOrNone(text, STOP_WORD_RE);
const neverMindHolds = (text: string): boolean => [...text.matchAll(NEVER_MIND_RE)].some((m) => !SMALL_THING_RE.test(text.slice(m.index + m[0].length, m.index + m[0].length + 80)));
export const goesAhead = (text: string): boolean => !/\?\s*$/.test(text)
  && (GO_RE.test(text) || ownOrNone(text, RESUME_RE, WITH_LEAD_RE) || /\b(?:do not|don['\u2019]?t) stop\b/i.test(text));
// What lifts a stop, or opens a held plan by words, is a go-ahead: filler, a go verb with at most 'with <what>', filler
// (branch re-review, rule E). A held plan takes it from a message whose every clause is one; a word that puts it off, or a
// stop word, lifts nothing. A stop asks for the LAST clause only, since a restart opens with what happened (rule J9).
const clausesIn = (text: string): string[] => text.split(/[.,;:!\n]+|\s-\s/).map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
const isGoAhead = (clauses: string[]): boolean => clauses.every((c) => GO_CLAUSE_RE.test(c))
  && GO_WORD_RE.test(clauses.join(' ').replace(FILLER_ALL_RE, ' '));
export function liftsHold(text: string): boolean {
  const resumed = text.replace(NEGATED_HALT_RE, 'continue');
  return !/\?\s*$/.test(resumed) && !PUTS_OFF_RE.test(resumed) && !HALT_WORD_RE.test(resumed) && isGoAhead(clausesIn(resumed));
}
export function liftsStop(text: string): boolean {
  const resumed = text.replace(NEGATED_HALT_RE, 'continue');
  if (resumed.includes('?') || PUTS_OFF_RE.test(resumed) || HALT_WORD_RE.test(resumed.replace(TAKEN_BACK_RE, ''))) return false;
  // thanks after the go-ahead is no clause of its own
  const last = clausesIn(resumed).filter((c) => !ONLY_FILLER_RE.test(c)).slice(-1);
  return isGoAhead(last) || last.some((c) => RESTART_CLAUSE_RE.test(c));
}
export const wordOf = (planId: string) => new RegExp(`(?<![\\w-])${planId.replace(/\./g, '\\.')}(?![\\w-])`, 'gi');
// A message takes an approval back only where it takes back the plan or the build. A STOP (a stop word with no object or
// with the build's own, going back, a bare no, a 'do not build') holds until the person says go. A CHANGE of the plan is
// reopened by a later ask over a changed plan file. One that names the plan and cannot be judged is a stop.
export type Kind = 'stop' | 'change' | '';
export function takenBack(said: string, planId: string): Kind {
  const named = said.replace(wordOf(planId), 'plan');
  if (ONLY_LOOKS_RE.test(named) || ONLY_APPROVES_RE.test(named)) return '';
  const text = named.replace(PLAN_PART_RE, ' ');
  const asked = text.replace(ASKING_LEAD_RE, '');
  if ((asked === text ? QUESTION_RE : LED_QUESTION_RE).test(asked) && !NOT_ASKING_RE.test(asked)) return '';
  const spelled = text.replace(SHORT_PLEASE_RE, 'please');
  if (stopsBuild(spelled) || neverMindHolds(text) || ownOrNone(text, new RegExp(CHANGED_MIND_RE, 'gi'), ABOUT_LEAD_RE)
    || STOP_RES.some((re) => re.test(spelled)) || autoEventOf(said) === 'off') return 'stop';
  if (CHANGE_RE.test(text) || CHANGED_MIND_RE.test(text)) return 'change';
  if (!/\bplan\b/i.test(text) || goesAhead(spelled)) return '';
  return (text.toLowerCase().match(/[\p{L}\p{N}'\u2019]+/gu) ?? []).every((w) => GO_WORDS.has(w)) ? '' : 'stop';
}
