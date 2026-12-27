// guard-ungated-commit-refusal.mts - the one reader of a no for the push, the pull request and the commit: does it name the call's own act?
// A part of guard-ungated-commit-command.mts. The shapes it matches are in guard-ungated-commit-refusal-constants.mts.
import { CURLY_APOSTROPHE, SENTENCE_END } from './guard-ungated-commit-consent-constants.mts';
import { ACT_SHAPES, ACT_WORD_RE, ASKS_MADE_RE, ASKS_PR_RE, ASKS_VERB_RE, BARE_RE, CARRIED_RE, CLAUSES_RE, DIDNT_RE, EVERY_ACT, FILLER_RE, FILL_ONLY_RE, FIRST_RE, GO_RE, LATER_RE, LEFT_ALL_RE, LOCAL_RE, MAY_REFUSE_RE, NAMES, NARROWER_RE, NO_ANSWER_RE, NO_BRANCH_RE, OTHER_PUSH_RE, OWN_OBJECT_RE, PR_NOW_RE, PR_SHAPES, PR_YES_RE, TARGET_RE } from './guard-ungated-commit-refusal-constants.mts';
import { namesPr, readTurn } from './guard-ungated-commit-consent.mts';
import type { Act, Goes } from './guard-ungated-commit-reading-types.mts';

// runs of blanks are folded first: the split patterns are quadratic over a long one
export const clausesOf = (text: string): string[] => String(text).replace(CURLY_APOSTROPHE, "'").replace(CARRIED_RE, ' x ').replace(/[^\S\n]+/g, ' ')
  .split(SENTENCE_END).flatMap((sentence) => sentence.split(CLAUSES_RE)).map((c) => c.trim()).filter(Boolean);

const bareNo = (clause: string): boolean => BARE_RE.test(clause);
// Is the message's last clause, or the whole of it, a bare no? 'push it, then stop' asks for the push first.
const tailBare = (said: string, clauses: readonly string[]): boolean => {
  if (/\bthen stop\W*$/i.test(said)) return false;
  for (let i = clauses.length - 1; i >= 0; i -= 1) {
    if (bareNo(clauses[i] as string)) return true;
    if (!FILL_ONLY_RE.test(clauses[i] as string)) return false;
  }
  return false;
};

function targetOf(after: string): string {
  const { to, name = '' } = TARGET_RE.exec(after)?.groups || {};
  if (!name || NO_BRANCH_RE.test(name)) return '';
  return to || /^(?:main|master|develop|trunk)$|\//i.test(name) ? name : '';
}

// `asking`: the verb is in a question, so any object of it is what the question asks about.
function actsNamed(clause: string, match: RegExpExecArray, asking = false): Act[] {
  if (match.groups?.['force']) return ['force'];
  const verb = (match.groups?.['verb'] || '').toLowerCase();
  const after = clause.slice(match.index + match[0].length);
  if (/^(?:merg|land)/.test(verb)) return ['merge'];
  if (/^(?:releas|tag)/.test(verb)) return ['release'];
  if (/^commit/.test(verb)) return asking || OWN_OBJECT_RE.test(after) ? ['commit'] : [];
  if (/^ship/.test(verb)) return OWN_OBJECT_RE.test(after) ? ['push', 'release'] : [];
  if (/^publish/.test(verb)) return OTHER_PUSH_RE.test(after) ? [] : ['push', 'release'];
  return /^\s*(?:the\s+)?tags?\b/i.test(after) ? ['release'] : OTHER_PUSH_RE.test(after) ? [] : ['push'];
}
// Does this clause say no to one of these acts, by name? A bare word is not read here.
export function namesNo(clause: string, acts: readonly Act[], goes?: Goes): boolean {
  const said = clause.replace(FILLER_RE, '');
  if (acts.includes('pr') && PR_SHAPES.some((shape) => shape.test(said))) return true;
  if (acts.includes('push') && LOCAL_RE.test(said)) return true;
  if (acts.includes('commit') && LEFT_ALL_RE.test(said)) return true;
  return ACT_SHAPES.some((shape) => {
    const match = shape.exec(said);
    if (!match || !actsNamed(said, match).some((act) => acts.includes(act))) return false;
    const target = goes && /^(?:push|publish)/i.test(match.groups?.['verb'] || '') ? targetOf(said.slice(match.index + match[0].length)) : '';
    return !target || goes!(target);
  });
}

// Is a message still an ask for a push once the clauses are dropped that only say what did not happen, or say no to
// another act ('never force push', 'do not merge it')? Every other clause stays, and `asks` judges what is left.
export function asksDespite(text: string, asks: (said: string) => boolean, goes?: Goes): boolean {
  const clauses = clausesOf(text);
  // a no of another act, of a registry or of a branch this push does not go to
  const elsewhere = (c: string) => [...ACT_SHAPES, ...PR_SHAPES].some((shape) => shape.test(c.replace(FILLER_RE, ''))) && !namesNo(c, ['push'], goes);
  const rest = clauses.filter((c) => !DIDNT_RE.test(c) && !elsewhere(c));
  return rest.length > 0 && rest.length < clauses.length && !bareNo(clauses[0] as string) && asks(rest.join(', '));
}
// --- what one message says of one act
const gateOf = (act: Act) => (act === 'commit' ? 'COMMIT-GATE' : 'PUSH-GATE');

const asksIn = (text: string, gate: string): boolean => ACT_WORD_RE.test(text) && readTurn(text, gate).asks;

const namesYes = (part: string, act: Act): boolean => (act === 'pr'
  ? PR_NOW_RE.test(part) || (namesPr(part) && asksIn(part, 'PUSH-GATE'))
  : NAMES[act].test(part) && asksIn(part, gateOf(act)));
const anyYes = (part: string): boolean => asksIn(part, 'PUSH-GATE') || asksIn(part, 'COMMIT-GATE');
// the words that lift a named no without naming the act again
const liftsNamed = (part: string, act: Act): boolean => {
  const m = /^(?:(?:ok|okay|yes|fine|so|and|good|sorry) )*(?:now you can|you can now|ok(?:ay)? now|now|go ahead with (?:the )?(?<what>\w+(?: request)?))$/i.exec(part);
  return !!m && (!m.groups?.['what'] || NAMES[act].test(m.groups['what']));
};

const goAhead = (clauses: readonly string[]) => clauses.some((c) => GO_RE.test(c)) && clauses.every((c) => GO_RE.test(c) || /^(?:ok|okay|fine|good|better|great|alright|sorry|thanks)$/i.test(c));

export const mayRefuse = (said: string): boolean => MAY_REFUSE_RE.test(said.replace(CURLY_APOSTROPHE, "'"));

// true: a no stands. false: a yes to this act. 'lift': a yes or a go-ahead, which lifts an older BARE no only. null: neither.
export function turnSays(said: string, act: Act, kind: 'typed' | 'notice' | 'rejected', lifted: boolean, goes?: Goes): boolean | 'lift' | null {
  if (kind === 'typed' && !mayRefuse(said)) {
    const clauses = clausesOf(said);
    if (clauses.some((c) => liftsNamed(c, act)) || (NAMES[act].test(said) && asksIn(said, gateOf(act))) || (act === 'pr' && clauses.some((c) => PR_NOW_RE.test(c)))) return false;
    return anyYes(said) || goAhead(clauses) ? 'lift' : null;
  }
  const clauses = clausesOf(said);
  const named = (c: string) => namesNo(c, [act], goes);
  if (kind === 'notice') return clauses.some(named) || FIRST_RE.test(clauses[0] || '') ? true : null;
  if (kind === 'rejected') {
    const whole = LATER_RE.test(said) || (tailBare(said, clauses) && clauses.every((c) => bareNo(c) || FILL_ONLY_RE.test(c)));
    return whole || clauses.some(named) ? true : null;
  }
  if (!lifted && tailBare(said, clauses)) return true;
  let lifts = false;
  for (let i = clauses.length - 1; i >= 0; i -= 1) {
    const part = clauses[i] as string;
    if (named(part)) return true;
    if (liftsNamed(part, act) || namesYes(part, act)) return false;
    lifts ||= anyYes(part);
  }
  if (!lifted && !lifts && FIRST_RE.test(clauses[0] || '')) return true;
  // an ask a clause split cut in two
  if (NAMES[act].test(said) && asksIn(said, gateOf(act))) return false;
  return lifts || goAhead(clauses) ? 'lift' : null;
}

export function asksFor(question: string, acts: readonly Act[]): boolean {
  const whole = String(question).replace(/\s+/g, ' ');
  // the stack's own push asks that end on no question mark
  if (acts.includes('push') && /\bnot pushed to\b|^You asked for this push\b/i.test(whole)) return true;
  const sentences = whole.split(/(?<=[.!?]) /).filter(Boolean);
  const asked = sentences.findLast((s) => /\?["')\]]*$/.test(s)) || sentences.at(-1) || '';
  return asked.split(/[,:]| (?:and|then|or) | [&+\u2013\u2014-]+ /i).map((c) => c.trim().replace(/\?+$/, '')).some((clause) => {
    if (acts.includes('pr') && ASKS_PR_RE.test(clause)) return true;
    if (acts.includes('commit') && ASKS_MADE_RE.test(clause) && !NARROWER_RE.test(clause)) return true;
    const match = ASKS_VERB_RE.exec(clause);
    return !!match && actsNamed(clause, match, true).some((act) => acts.includes(act) && !(act === 'commit' && NARROWER_RE.test(clause)));
  });
}

// What one ask call's answers say of one act, in turnSays' terms. A no counts on a question that asks for the act, or
// where the answer names it. A no on the asking question wins; a yes there wins over a no elsewhere.
export function picksSay(picks: ReadonlyArray<readonly [string, string]>, act: Act, user: boolean,
  consents: (question: string, label: string, gate: string) => boolean, goes?: Goes): boolean | 'lift' | null {
  let yesAsked = false;
  let noElsewhere = false;
  let yesElsewhere = false;
  let yes = false;
  for (const question of new Set(picks.map(([q]) => q))) {
    const ones = picks.filter(([q]) => q === question).map(([, one]) => one);
    const whole = (ones[0] as string).replace(CURLY_APOSTROPHE, "'");
    const asked = asksFor(question, [act]);
    const clauses = clausesOf(whole);
    // 'Don't push' on 'Commit and push?' names its own act: a no to that one alone
    const other = clauses.some((c) => namesNo(c, EVERY_ACT) && !namesNo(c, [act]));
    const no = clauses.some((c) => namesNo(c, [act], goes)) || (asked && !other && (NO_ANSWER_RE.test(whole) || bareNo(clauses[0] || '')));
    if (no && asked) return true;
    if (no) { noElsewhere = true; continue; }
    if (!user) continue;
    const consented = ones.some((one) => consents(question, one, gateOf(act)));
    const mine = act === 'pr' ? (asked && PR_YES_RE.test(whole)) || (namesPr(whole) && consented) : consented && (asked || NAMES[act].test(whole));
    if (mine && asked) yesAsked = true;
    else if (mine) yesElsewhere = true;
    yes ||= consented || ones.some((one) => consents(question, one, 'PUSH-GATE') || consents(question, one, 'COMMIT-GATE'));
  }
  if (yesAsked) return false;
  return noElsewhere ? true : yesElsewhere ? false : yes ? 'lift' : null;
}
