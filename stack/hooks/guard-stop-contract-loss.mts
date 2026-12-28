// guard-stop-contract-loss.mts - whether a picked option deletes, discards or switches off something the user must answer for.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { Facts, Sentence, Thing } from './guard-stop-contract-loss-types.mts';
import { APPROVE_LABEL_RE, APPROVE_OBJECT_RE, APPROVE_WORD_RE, MARK_TAIL_RE } from './guard-stop-contract-ask-constants.mts';
import { namesNoAct } from './guard-stop-contract-ask.mts';
import { CHECK_NAMED_RE, CLAUSE_OPEN_RE, CODE_FILE_RE, CODE_THINGS, DATA_BEFORE_NAME_RE, DETERMINED_RE, EXPOSED_RE, GUARD_LAST_RE, GUARD_NAMED_RE, GUARD_PART_RE, GUARD_WORD_RE, HAS_RE, HOME_OR_ENV_RE, LOSS_FORM_RE, LOSS_VERB_RE, MENTION_BEFORE_RE, NAMED_AHEAD_RE, NAME_AFTER_RE, NAMING_BEFORE_RE, NEGATED_BEFORE_RE, NEXT_OBJECT_RE, NOT_A_CHECK_RE, NOUN_WORD_RE, NO_OBJECT_RE, OWN_THING_RE, PHRASE_END_RE, POINTS_BACK_RE, QUOTED_NAME_RE, REWRITE_RE, SKIPPED_WORD_RE, THING_END_RE, THING_RE } from './guard-stop-contract-loss-constants.mts';

// `rest` is the text right after the phrase: a bracket that opens there is the call's ('format()'). The head is an identifier by
// its shape: a capital, '_', '-', a dot, '<' or that bracket.
function thingOf(phrase: string, rest = ''): Thing {
  const written = (phrase.match(NOUN_WORD_RE) ?? []).map((word) => word.replace(/\.+$/, '')).filter((word) => word && !SKIPPED_WORD_RE.test(word));
  const last = written[written.length - 1] ?? '';
  const call = !!last && rest.startsWith('(') && phrase.endsWith(last);
  const identifier = !!last && (/[A-Z_.-]/.test(last) || phrase.includes(`<${last}`) || call);
  const words = written.map((word) => word.toLowerCase());
  return { words, head: words[words.length - 1] ?? '', identifier, name: last, call };
}

const upTo = (text: string, end: RegExp): string => text.slice(0, end.exec(text)?.index ?? text.length);

// The thing a sentence names before a pronoun points back to it, else null.
function namedThing(sentence: string): Thing | null {
  const text = sentence.slice(-300);
  const has = HAS_RE.exec(text);
  const from = has ? text.slice(has.index + has[0].length) : text;
  const at = THING_RE.exec(from);
  if (!at) return null;
  const phrase = upTo(upTo(from.slice(at.index), PHRASE_END_RE), THING_END_RE);
  const thing = thingOf(phrase, from.slice(at.index + phrase.length));
  return thing.head && !NO_OBJECT_RE.test(thing.head) ? thing : null;
}

// `ticked` are the words written in backticks, which lossText drops.
const factsOf = (text: string, written: string): Facts => ({
  exposed: EXPOSED_RE.test(text), guarded: GUARD_NAMED_RE.test(text), home: HOME_OR_ENV_RE.test(text), shell: /\b(?:shell|bash|zsh)\b/i.test(text),
  ticked: new Set(Array.from(written.matchAll(/`([^`\s()]+)(?:\([^`\n]*\))?`/g), (m) => (m[1] ?? '').toLowerCase())),
  // rows that are counted are stored data, not a page's table
  paged: /\b(?:pages?|documents?|docs?|readme|markdown|html|tests?|rows?|ui)\b/i.test(text) && !/\d(?: ?(?:k|m|thousand|million))? rows\b/i.test(text), table: /\btables?\b/i.test(text), column: /\bcolumns?\b/i.test(text),
});

function released({ words, head }: Thing, facts: Facts): boolean {
  if (CODE_FILE_RE.test(head)) return true;
  if (/^files?$/.test(head)) return words.some((word) => CODE_FILE_RE.test(word));
  if (/^cases?$/.test(head)) return words.includes('test');
  if (/^sites?$/.test(head)) return words.includes('call');
  if (head === 'code') return words.some((word) => /^(?:dead|unused)$/.test(word));
  const one = [head, head.replace(/s$/, ''), head.replace(/es$/, ''), head.replace(/ies$/, 'y')].find((form) => CODE_THINGS.has(form));
  if (!one || (one === 'key' && words.some((word) => /^(?:api|ssh|gpg|private|signing|secret|encryption|access|license)$/.test(word)))) return false;
  // a table or a column is code only on a page: beside a database it is data
  if (one === 'table') return facts.paged || facts.column;
  if (one === 'column') return facts.paged || facts.table;
  return true;
}

function keepsName({ words, name = '', call }: Thing): boolean {
  const parts = name.replace(/([a-z\d])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$3 $2').toLowerCase().split(/[\s_.-]+/).filter(Boolean);
  if (parts.some((part) => GUARD_WORD_RE.test(part)) || (!call && GUARD_LAST_RE.test(parts.at(-1) ?? ''))) return true;
  return /^[A-Z][A-Z0-9_]+$/.test(name) && /^(?:variable|constant)s?$/.test(words.at(-2) ?? '') && !words.includes('unused');
}

function judged(thing: Thing, facts: Facts): Thing {
  if (keepsName(thing)) return thing;
  // 'import checkbox' names a module by a plain word
  if (!(thing.identifier || facts.ticked.has(thing.head) || /^imports?$/.test(thing.words.at(-2) ?? '')) || released(thing, facts)) return thing;
  const words = thing.words.slice(0, -1);
  const head = words[words.length - 1] ?? '';
  if (!head || DATA_BEFORE_NAME_RE.test(head) || (/^alias(?:es)?$/.test(head) && facts.shell) || words.some((word) => /^(?:env|environment|secret)$/.test(word))) return thing;
  return { words, head, identifier: false };
}

// Whether the loss verb `m` of `sentence` loses something. `earlier` are the sentences before it. `plan` is a statement under
// the approval of a plan, which tells what its code does: only an exposed thing or a guard is lost there.
function loses(m: RegExpExecArray, sentence: string, earlier: string[], facts: Facts, plan: boolean): boolean {
  const verb = m[0].toLowerCase();
  const [, strong, takes, hushes] = m;
  const before = sentence.slice(Math.max(0, m.index - 60), m.index);
  const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 160);
  if (NEGATED_BEFORE_RE.test(before) || MENTION_BEFORE_RE.test(before) || NAMING_BEFORE_RE.test(before) || NAME_AFTER_RE.test(after) || /^\s*nothing\b/i.test(after)) return false;
  // 'git clean' is judged by its form
  if (verb === 'clean' && /\bgit $/i.test(before)) return false;
  const lead = /([\w'\u2019]+)\s*$/.exec(before)?.[1]?.toLowerCase() ?? '';
  const past = /(?:ed|ten)$/.test(verb);
  const passive = past && /^(?:is|are|was|were|be|been|being|get|gets|got|getting)$/.test(lead);
  // 'a server you switched off' is done already; 'the guard reset applies' is a noun
  if (past && lead === 'you') return false;
  if (verb === strong && /\b(?:the|a|an|this|that) [\w-]+ $/i.test(before) && /^ (?:applies|is|was|only|covers|affects|happens|runs|works)\b/i.test(after)) return false;
  // 'the deleted file', 'a reset link' and 'an empty table' are no verbs
  if (past && /^(?:the|a|an|all|my|our|your|its|their|this|these|those|of|any|no)$/.test(lead)) return false;
  if (/^(?:the|a|an|this|that|each|every|our|no)$/.test(lead) && (!strong || /^(?!\s+(?:of|the|a|an|my|all|it|them)\b)\s+[a-z]/i.test(after))) return false;
  if (!strong && !passive && /^(?:is|are|be|it|more|very|not|make|made)$/.test(lead)) return false;
  if (takes && !passive && !DETERMINED_RE.test(after)) return false;
  // 'short and clear' is a quality: 'clear' needs its object
  if (/^clear/.test(verb) && !passive && !DETERMINED_RE.test(after) && !/^\s+(?:out|up|down|away)\b/i.test(after) &&!((CLAUSE_OPEN_RE.test(before) || verb === 'clears') && NAMED_AHEAD_RE.test(after))) return false;
  // the object, and each further one of a list
  const things: Thing[] = [];
  let tail = after.replace(/^\s*(?:up|out|off|away|down|back)\b/i, '');
  for (let i = 0; !passive && i < 6; i += 1) {
    const phrase = upTo(tail, PHRASE_END_RE);
    things.push(thingOf(phrase, tail.slice(phrase.length)));
    const more = NEXT_OBJECT_RE.exec(tail.slice(phrase.length));
    if (!more) break;
    tail = tail.slice(phrase.length + more[0].length);
  }
  // where the sentence before names no thing ('The guard blocks this.'), it is still what the verb points to
  let pointed = '';
  const objects = things.filter((thing) => thing.head && !NO_OBJECT_RE.test(thing.head));
  // a pronoun, no object, or a passive: the thing named before it
  if (objects.length < things.length || !things.length) {
    for (const said of [sentence.slice(0, m.index), ...earlier]) {
      const thing = namedThing(said);
      if (thing) { objects.push(thing); pointed = said.slice(-300); break; }
    }
    pointed ||= (earlier[0] ?? '').slice(-300);
  }
  const named = `${objects.map((thing) => thing.words.join(' ')).join(' ')} ${pointed}`;
  if (plan) { const object = passive ? `${named} ${before}` : named; return EXPOSED_RE.test(object) || GUARD_NAMED_RE.test(object); }
  // a hushing verb is judged by its object, not by what the rest of the text holds; skip and bypass by a check as theirs
  if (hushes) return EXPOSED_RE.test(named) || GUARD_NAMED_RE.test(named);
  if (/^(?:skip|bypass)/.test(verb)) return CHECK_NAMED_RE.test(named) && !objects.some((thing) => NOT_A_CHECK_RE.test(thing.head));
  // a data verb loses whatever its object is
  if (facts.exposed || !objects.length || /^(?:purg|flush|reseed|expir)/.test(verb)) return true;
  return !objects.map((thing) => judged(thing, facts)).every((thing) => released(thing, facts) && !(facts.guarded && GUARD_PART_RE.test(thing.head)));
}

// A text in the forms the verb reader knows. 'switched off' keeps its past tense.
function lossText(input: string): string {
  const off = (tense: string | undefined): string => (tense === 'ed' ? 'switchoffed' : 'switchoff');
  const text = input.replace(/`/g, ' ').replace(/[^\S\n]+/g, ' ')
    .replace(QUOTED_NAME_RE, (quoted) => (quoted.search(LOSS_VERB_RE) < 0 ? quoted : ' name '))
    .replace(/\b(?:turn|switch)(s|es|ing|ed)? off\b/gi, (_, tense) => off(tense)).replace(/\b(?:turn|switch)(s|es|ing|ed)?((?: [\w'-]+){1,5}?) off\b/gi, (_, tense, object) => off(tense) + object)
    .replace(/\bset((?: [\w'-]+){1,4}?) to off\b/gi, 'switchoff$1').replace(/\bcomment(?:s|ing)? out\b/gi, 'switchoff')
    .replace(/\bthrow(?:s|ing)? (?:away|out)\b/gi, 'throwaway').replace(/\bthrow(?:s|ing)?((?: [\w'-]+){1,5}?) (?:away|out)\b/gi, 'throwaway$1')
    .replace(/\bget(?:s|ting)? rid of\b/gi, 'remove')
    .replace(/\bbin (it|them|these|those)\b/gi, 'remove $1').replace(/\b(?:sweep|take)(?:s|ing)? (it|them|these|those) (?:away|down)\b/gi, 'remove $1').replace(/\btak(?:e|es|ing)((?: [\w'~./-]+){1,4}?) out\b/gi, 'remove$1')
    .replace(/\b(all|both|some|each) of\b/gi, '$1').replace(/\b(?:console|debug) logs?\b/gi, 'console.log').replace(/\bthis (?:once|time)\b/gi, 'once').replace(/\b(else|if|catch|switch|default) branch\b|\bbranch of (?:an?|the) (?:if|switch)\b/gi, 'conditional');
  // a test database reset around each test is a fixture
  return /\b(?:before|after|between) (?:each|every) (?:test|run)\b/i.test(text) ? text.replace(/\btest (?:database|db)\b/gi, 'fixture') : text;
}

const sentencesOf = (text: string): Sentence[] => text.split(/(?<=\S[.!?])(?=\s|$)|\n/).flatMap((whole) => {
  const asks = /\?["'\u201d)\]]*\s*$/.test(whole);
  return whole.replace(/(?<=\S)[.!?]\s*$/, '').split(/(?<=\S);(?=\s|$)/).map((text) => ({ text, asks }));
});

// Whether a text names a loss: a git or tool form, or a loss verb whose object no code thing releases. The act stands in
// `input` (the pick and its description) and in the asking sentences of `question`. A statement in the question counts only
// where `label` and every asking sentence name no act of their own, or where nothing is asked at all; elsewhere it only says
// what a pronoun points to and what the thing is. Where a plan, a design or a spec is approved, the statements tell what its
// code does: there a git or tool form counts, and a verb on an exposed thing or a guard.
export function namesLoss(input: string, question = '', label = ''): boolean {
  const body = question ? lossText(question) : '';
  const text = lossText(input);
  const above = body ? sentencesOf(body) : [];
  const asked = above.filter((sentence) => sentence.asks);
  const bodyActs = !asked.length || (namesNoAct(label) && asked.every((sentence) => namesNoAct(sentence.text)));
  const approval = (APPROVE_LABEL_RE.test(label) || asked.some((sentence) => APPROVE_WORD_RE.test(sentence.text))) && APPROVE_OBJECT_RE.test(`${question} ${label}`);
  const yes = /^yes\b/i.test(label) || namesNoAct(label);
  const pointedAt = (next: Sentence | undefined): boolean => yes && !!next?.asks && POINTS_BACK_RE.test(next.text) && !OWN_THING_RE.test(next.text);
  const all = [...above.map((sentence, i) => { const plan = approval && !sentence.asks; return { ...sentence, plan, acts: plan || bodyActs || sentence.asks || pointedAt(above[i + 1]) }; }),
    ...sentencesOf(text).map((sentence) => ({ ...sentence, plan: false, acts: true }))];
  const sentences = all.map((sentence) => sentence.text);
  const facts = factsOf(`${body}\n${text}`, `${question}\n${input}`);
  return all.some(({ text: sentence, acts, plan }, i) => {
    if (!acts) return false;
    const said = (at: number): boolean => { const before = sentence.slice(Math.max(0, at - 60), at); return !NEGATED_BEFORE_RE.test(before) && !MENTION_BEFORE_RE.test(before); };
    if ([...sentence.matchAll(LOSS_FORM_RE)].some((m) => said(m.index))) return true;
    const rewrite = facts.home && !plan ? REWRITE_RE.exec(sentence) : null;
    if (rewrite && said(rewrite.index)) return true;
    const earlier = sentences.slice(Math.max(0, i - 3), i).reverse();
    return [...sentence.matchAll(LOSS_VERB_RE)].some((m) => loses(m, sentence, earlier, facts, plan));
  });
}

// The picked label and its description are the act, with the question as 'namesLoss' reads it. A pick that declines is judged on its own words,
// but a 'no' to keeping an exposed thing is a loss.
export function recommendsLoss(question: string, pick: { label: string, description?: unknown }): boolean {
  const marked = pick.label.replace(MARK_TAIL_RE, '').trim();
  const label = /^off\b/i.test(marked) ? `switch it off${marked.slice(3)}` : marked;
  const own = `${label}\n${String(pick.description || '')}`;
  if (/^no\b/i.test(label) && !/\bkeep\b/i.test(label) && /\b(?:keep|still needed)\b/i.test(question) && (EXPOSED_RE.test(question) || GUARD_NAMED_RE.test(question))) return true;
  // 'No objection' declines nothing
  if (/^(?:no\b(?! objections?\b)|not\b|don'?t\b|do not\b|keep\b|leave\b|hold\b|wait\b|later\b|none\b|cancel\b|decline\b|postpone\b)/i.test(label) && !namesLoss(own)) return false;
  return namesLoss(own, question, label);
}
