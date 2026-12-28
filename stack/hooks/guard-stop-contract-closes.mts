// guard-stop-contract-closes.mts - how guard-stop-contract-command.mts reads a close: verdict lines, a paste block, the reply's script, what an approval names, a rationalization phrase.
// A part of that command: pure functions over text, with their patterns in guard-stop-contract-closes-constants.mts.
import type { Subject } from './guard-stop-contract-types.mts';
import { APPROVAL_ASK_RE, APPROVAL_CONDITION_RE, RATIONALIZATION_RE, SUBJECT_NOUN, SUBJECT_PHRASE, VERDICT_RE } from './guard-stop-contract-closes-constants.mts';

// The verdict lines an edit adds: a Cause line already in old_string is the stamp being kept, not a new verdict.
export const addsVerdict = (next: unknown, prev: unknown): boolean => {
  const kept = new Set(String(prev || '').split('\n').map((l) => l.trim()));
  return String(next || '').split('\n').some((l) => VERDICT_RE.test(l) && !kept.has(l.trim()));
};
// True where a text carries a fenced block with something in it.
export function fencedPasteShown(t: unknown): boolean {
  // the tag stops at the next mark, so a long line of fence marks is read once
  const re = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[^\n`~]*\n([\s\S]*?)\n[ \t]*\1/g;
  for (let m = re.exec(String(t || '')); m; m = re.exec(String(t || ''))) if ((m[2] ?? '').trim()) return true;
  return false;
}
// The share of a text's letters in the Latin script, or null under 40 letters of prose (NEUTRAL_LATIN_SHARE says what it decides).
export function latinShare(text: unknown): number | null {
  const prose = String(text || '').replace(/((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?(?:\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, ' ').replace(/(?:[\w.~-]*[/\\])+[\w.-]+/g, ' ');
  const letters = prose.match(/\p{L}/gu) || [];
  if (letters.length < 40) return null;
  return letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length;
}
// A noun without its plural, in lower case.
export const stemOf = (w: unknown): string => String(w).toLowerCase().replace(/ies$/, 'y').replace(/(?<=(?:s|x|ch|sh))es$/, '').replace(/s$/, '');
// The nearest phrase a pronoun or 'as shown' points back at - never one after a preposition ('sub-tasks of the parent
// ticket' places the drafts, it is not what is approved).
const lastPhrase = (t: unknown): string | null => {
  let noun: string | null = null;
  const s = String(t);
  for (const m of s.matchAll(new RegExp(SUBJECT_PHRASE, 'gi')))
    if (!/\b(?:of|in|into|to|for|from|on|onto|with|under|at|by|about|after|before|than|under)\s+$/i.test(s.slice(0, m.index))) noun = m[1] ?? null;
  return noun;
};
// Where the clause that holds position `at` starts; `commas` counts a comma or an opening bracket as an edge too.
export function clauseStart(t: string, at: number, commas?: boolean): number {
  let start = 0;
  for (const m of t.slice(0, at).matchAll(commas ? /[.?!;:\n,(]|\s-\s/g : /[.?!;:\n]|\s-\s/g)) start = m.index + m[0].length;
  return start;
}
// A verb addressed to the user or said by the assistant - an imperative opening its clause, or one after 'I' / 'we' /
// 'you', a modal asking it, 'please', 'then', 'to' - is an approval; 'the page may send it differently' is a symptom (5e550127).
function addressed(t: string, at: number): boolean {
  const lead = t.slice(clauseStart(t, at, true), at).trim().toLowerCase();
  return lead === '' || /\b(?:please|then|and|or|now|so|i|i'll|i'd|we|we'll|let's|you|to)$/.test(lead)
    || /\b(?:i|we|you)\s+(?:will|can|could|should|would|shall|may|might)$/.test(lead) || /\b(?:shall|should|can|could|may|do)\s+(?:i|we)$/.test(lead);
}
// The thing an approval names, from the approval verb's OWN object (U04): after 'approve' / 'post ...', or before 'as
// shown' / 'shown above' / 'is ready' / '<the thing> above' in the same clause; a pronoun object ('posting them as
// shown') takes the nearest thing named before it. { noun } or null when the text holds no addressed approval.
export function approvalSubject(t: string): Subject | null {
  for (const m of t.matchAll(new RegExp(APPROVAL_ASK_RE.source, 'gi'))) {
    const word = m[0].toLowerCase();
    if (/^(?:approve|post|file|publish|send)\b/.test(word)) {
      // 'until you approve' says when something happens; a later match may still ask
      // the condition first, on its last words alone: `addressed` reads the whole text before the match
      if (APPROVAL_CONDITION_RE.test(t.slice(Math.max(0, m.index - 20), m.index)) || !addressed(t, m.index)) continue;
      const after = t.slice(m.index + (/^\w+/.exec(m[0])?.[0] ?? '').length);
      const end = after.search(/[.?!;:\n]/);
      const rest = end < 0 ? after : after.slice(0, end);
      const obj = new RegExp(`^\\s+${SUBJECT_PHRASE}`, 'i').exec(rest);
      if (obj) return { noun: obj[1] ?? null, at: m.index };
      return { noun: /^\s+(?:it|them|this|these|that|those)\b/i.test(rest) || !rest.trim() ? lastPhrase(t.slice(0, m.index)) : null, at: m.index };
    }
    if (/^(?:as shown|shown above|(?:is|are) ready)$/.test(word)) {
      const start = clauseStart(t, m.index);
      return { noun: lastPhrase(t.slice(start, m.index)) || lastPhrase(t.slice(0, start)), at: m.index };
    }
    const head = /([\w-]+)\s+above$/i.exec(m[0]);
    return { noun: head && new RegExp(`^(?:${SUBJECT_NOUN})$`, 'i').test(head[1] ?? '') ? (head[1] ?? null) : null, at: m.index };
  }
  return null;
}
// The first rationalization phrase of a text (RATIONALIZATION_RE), at most 60 characters of it, or null.
export function rationalization(text: unknown): string | null {
  const m = String(text || '').replace(/`[^`\n]*`/g, ' ').replace(/[‘’]/g, "'").match(RATIONALIZATION_RE);
  return m ? m[0].replace(/\s+/g, ' ').slice(0, 60) : null;
}
