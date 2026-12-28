// guard-ungated-commit-consent.mts - one text of the user read for one gate: which clause names the act, whether it asks for it or refuses it.
// A part of guard-ungated-commit-command.mts. The two memos below hold the last text read; every function answers from its arguments alone.
import { ACT_BEFORE, ALLOWED_ACT, ANSWERED_NO, BARE_EDGE, BARE_NO_AFTER, BEFORE_REACH, CI_DEFERRAL, CLASS_COMMIT, CLASS_PUSH, CLAUSE_END, CONSENT_PR, CONSENT_QUOTE_CAP, CONSENT_VERB, CONSENT_WINDOW, CURLY_APOSTROPHE, CURLY_QUOTE, DEFERRAL_CLAUSE, DRIVE_COLON, ELLIPSIS_SIGN, FILE_EXTENSION, GENERIC_CONSENT, IDE_BLOCK, JOINED_ACTS, LAND_PUBLISH_OBJECT, LAND_VERB, LISTED_BEHIND, MADE_CAP, MADE_FILLER, MADE_OBJECT_STOP, MADE_PR_SHAPE, MADE_SPLIT, MERGE_VERB, NEGATION_AFTER, NEGATION_BEFORE, NEGATION_DIRECT, NON_WORD, NOTHING_OBJECT, NOT_PLAIN, NOUN_AFTER, NOUN_BEFORE, PIECE, POSITIVE_IDIOM, PR_REFUSED, QUOTED_SPAN, REVIEW_DEFERRAL, SENTENCE_PARTS, STATEMENT_AFTER, STOP_BEFORE, TAKES_BACK, TOKEN_REACH, USER_KEEPS, WHY_CLAUSE } from './guard-ungated-commit-consent-constants.mts';
import { withoutExclusions } from './guard-ungated-commit-exclusions.mts';
import type { ActSlices } from './guard-ungated-commit-types.mts';
import type { Reading } from './guard-ungated-commit-reading-types.mts';

export function madePrAsk(text: string): boolean {
  const own = text.includes('<ide_') ? text.replace(IDE_BLOCK, '\n') : text;
  if (own.length > MADE_CAP || NOT_PLAIN.test(own)) return false;
  const parts = own.split(MADE_SPLIT);
  let requests = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = (parts[i] as string).trim();
    const asked = (parts[i + 1] || '').includes('?');
    if (!sentence) { if (asked) return false; continue; }
    const request = MADE_PR_SHAPE.exec(sentence);
    if (request && (!asked || request[1]) && !MADE_OBJECT_STOP.test(request[2] || '')) requests++;
    else if (asked || !MADE_FILLER.test(sentence)) return false;
  }
  return requests === 1;
}

// Does the message open with the user's approval of this gate's act (ALLOWED_ACT), with nothing behind it that could take
// it back? A push named opens the commit too, as 'push it' does. A letter the lists cannot read voids it.
export function allowsAct(text: string, gate: string | undefined): boolean {
  const m = ALLOWED_ACT.exec(text);
  if (!m || foreignQuote(text)) return false;
  const behind = text.slice(m[0].length).trimEnd();
  if (behind && !(m[3] && LISTED_BEHIND.test(behind) && !TAKES_BACK.test(behind))) return false;
  return gate !== 'PUSH-GATE' || [m[1], m[2]].some((act) => /^push$/i.test(act || ''));
}

const inWindow = (total: number, at: number, length: number) => total <= 2 * CONSENT_WINDOW || at + length <= CONSENT_WINDOW || at >= total - CONSENT_WINDOW;

export const isOwnAct = (gate: string | undefined, word: string, after: string) => (gate === 'PUSH-GATE'
  ? CLASS_PUSH.test(word)
  : CLASS_COMMIT.test(word) && !(LAND_VERB.test(word) && LAND_PUBLISH_OBJECT.test(after)));

export const straightText = (text: unknown) => normQuote(text).replace(CURLY_APOSTROPHE, "'").replace(CURLY_QUOTE, '"').replace(ELLIPSIS_SIGN, '...');
export const matchKey = (text: unknown) => straightText(text).replace(NON_WORD, ' ').trim();
// The first bound past `i` in the sorted bounds, by binary search.
function boundAfter(bounds: number[], i: number) {
  let lo = 0;
  let hi = bounds.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((bounds[mid] as number) <= i) lo = mid + 1; else hi = mid; }
  return lo;
}
// A quote holding any letter outside ASCII: the lists cannot read it, so it is no consent (the header, ENGLISH ONLY).
export const foreignQuote = (text: unknown) => /[^\x00-\x7f]/.test(String(text).replace(/[^\p{L}]/gu, ''));

// The sorted clause bounds of a text, the clause around an index, and the slices of one act verb match - shared by consentIn and the
// quote reader, so one negation test reads both.
export function clauseBoundsOf(clean: string): number[] {
  const bounds = [0];
  for (const b of clean.matchAll(CLAUSE_END)) bounds.push((b.index as number) + b[0].length);
  bounds.push(clean.length + 1);
  return bounds;
}
export function actSlices(clean: string, bounds: number[], m: RegExpExecArray): ActSlices {
  const k = boundAfter(bounds, m.index);
  const a = bounds[k - 1] || 0;
  const z = Math.min(k < bounds.length ? (bounds[k] as number) : clean.length, clean.length);
  return { z, clause: clean.slice(a, z), before: clean.slice(a, m.index), after: clean.slice(m.index + m[0].length, z) };
}
// Is this match no act: the verb used as a noun ('the push', 'commit messages') or in a question about the past ('why did you push').
export function actIsNoun({ clause, before, after }: ActSlices, m: RegExpExecArray) {
  const near = before.slice(-BEFORE_REACH);
  if ((NOUN_BEFORE.test(near) && !ACT_BEFORE.test(near)) || WHY_CLAUSE.test(clause)) return true;
  return /^commit$/i.test(m[0].trim()) && NOUN_AFTER.test(after);
}

// Is this act verb match refused: a negation, a stop, a deferral, the user keeping the act, a bare 'no' answer after it,
// or a commit of nothing.
export function actNegated(clean: string, bounds: number[], m: RegExpExecArray, slices: ActSlices) {
  const { z, clause, before, after } = slices;
  const nk = boundAfter(bounds, z);
  const nextEnd = nk < bounds.length ? bounds[nk] : undefined;
  const answeredNo = nextEnd !== undefined && ANSWERED_NO.test(clean.slice(z, nextEnd));
  if (answeredNo || NOTHING_OBJECT.test(after) || NEGATION_BEFORE.test(before) || STOP_BEFORE.test(before.slice(-BEFORE_REACH)) || NEGATION_AFTER.test(after) || BARE_NO_AFTER.test(after)) return true;
  const said = clauseTests(clause);
  return said.deferred || (said.ci && !MERGE_VERB.test(m[0].trim())) || (said.review && CLASS_PUSH.test(m[0].trim())) || said.kept;
}

// What the clause as a whole says. The last clause's answers are kept: a long one holds many act words.
let clauseRead = { clause: '', deferred: false, ci: false, review: false, kept: false };
function clauseTests(clause: string) {
  if (clause !== clauseRead.clause) clauseRead = { clause, deferred: DEFERRAL_CLAUSE.test(clause), ci: CI_DEFERRAL.test(clause), review: REVIEW_DEFERRAL.test(clause), kept: USER_KEEPS.test(clause) };
  return clauseRead;
}

// a quoted or back-quoted span whose first word holds a slash is a path, spaces and all. The spans of the last text read are
// kept, so a long turn is searched once and not at every act word.
let spanText = '';
let spans: Array<[from: number, to: number]> = [];
const inQuotedPath = (text: string, from: number, end: number) => {
  if (text !== spanText) {
    spanText = text;
    spans = [...text.matchAll(QUOTED_SPAN)].filter((q) => /^[^\s\\/]*[\\/]/.test(q[2] as string)).map((q) => [q.index, q.index + q[0].length]);
  }
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((spans[mid] as [number, number])[0] < from) lo = mid + 1; else hi = mid; }
  return lo > 0 && end < (spans[lo - 1] as [number, number])[1];
};

export function nameRole(text: string, m: RegExpExecArray): 'word' | 'name' | 'tail' {
  const end = m.index + m[0].length;
  if (/^\s?$/.test(text.charAt(m.index - 1)) && BARE_EDGE.test(text.charAt(end))) return inQuotedPath(text, m.index, end) ? 'name' : 'word';
  const lead = text.slice(Math.max(0, m.index - TOKEN_REACH), m.index);
  const tail = text.slice(end, end + TOKEN_REACH);
  const before = (/(?<![\p{L}\p{N}_\\/-])[\p{L}\p{N}_\\/-]*$/u.exec(lead) as RegExpExecArray)[0];
  const behind = (/^[\p{L}\p{N}_\\/-]*/u.exec(tail) as RegExpExecArray)[0];
  const token = before + m[0] + behind;
  // a typed '/commit' that follows 'run' or 'use' is the act, not a path; a message that is the command alone asks for none
  if (before.startsWith('/') && /\b(?:run|use)\s+$/i.test(lead.slice(0, lead.length - before.length)) && JOINED_ACTS.test(token.slice(1)) && !/^\.\p{L}/u.test(tail.slice(behind.length))) return 'word';
  // a sentence's dot with no space behind it ('Done.Commit it'): a word, where a space or the end follows the act word
  const sentenceDot = /[\p{L}\p{N}]\.$/u.test(lead) && /^(?:\s|$)/.test(tail) && !/[\\/]\S*$/.test(lead);
  const dotted = !sentenceDot && (/^\.\p{L}/u.test(tail) || /(?:^|[\p{L}\p{N}\s])\.$/u.test(lead));
  if (!dotted && ((/[\\/-]/.test(token) && JOINED_ACTS.test(token)) || /(?<![\p{L}\p{N}_.\\/-])re-$/iu.test(lead))) return 'word';
  if (dotted || /[\\/]/.test(token) || tail.startsWith('-')) return 'name';
  if (inQuotedPath(text, m.index, end)) return 'name';
  // a dash that opens a list item ends no compound
  return lead.endsWith('-') && !/(?:^|\s)-$/.test(lead) ? 'tail' : 'word';
}

export function clearFile(text: string, m: RegExpExecArray): boolean {
  const end = m.index + m[0].length;
  // the dot of the file name ends the clause, so a second act joined behind it is read from here ('... commit.ts or commit',
  // '... commit.ts, stage or commit', and '... commit.ts and commit' where that closes the sentence)
  if (NEGATION_DIRECT.test(text.slice(Math.max(0, m.index - TOKEN_REACH), m.index))) return false;
  const next = text.slice(end, end + TOKEN_REACH);
  if (/^\S*(?:[ \t]+[\w-]+,?){0,3}?[ \t]+n?or[ \t]+(?:commit|push)/i.test(next) || /^\S*[ \t]+and[ \t]+(?:commit|push)[ \t]*(?:[.!?\n]|$)/i.test(next)) return false;
  const token = (/(?<!\S)\S*$/.exec(text.slice(Math.max(0, m.index - TOKEN_REACH), m.index)) || [''])[0] + m[0] + (/^\S*/.exec(text.slice(end, end + TOKEN_REACH)) as RegExpExecArray)[0];
  return FILE_EXTENSION.test(token) || /^["'`(]*\.{1,2}[\\/]/.test(token) || inQuotedPath(text, m.index, end);
}

const actFamily = (word: string) => (/^(?:commit|land)/i.test(word) ? 'commit' : /^merge/i.test(word) ? 'merge' : /\bPRs?\b|pull|^(?:open|create|raise|submit)/i.test(word) ? 'pr' : 'push');

// A yes counts only where the words read as one without the drive letter too, and a no or a void of either reading stands.
export function consentIn(text: string, gate: string | undefined, detail?: Reading | null | undefined) {
  const said = consentRead(text, gate, detail);
  const joined = text.replace(DRIVE_COLON, '');
  return joined === text ? said : consentRead(joined, gate, detail) && said;
}
function consentRead(text: string, gate: string | undefined, detail?: Reading | null | undefined) {
  if (text.length > CONSENT_QUOTE_CAP || foreignQuote(text)) return false;
  const clean = text.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
  const bounds = clauseBoundsOf(clean);
  const push = gate === 'PUSH-GATE';
  const noPr = push && PR_REFUSED.test(clean);
  if (noPr && detail) detail.prRefused = true;
  let ownHit = false;
  let prHit = false;
  let otherHit = false;
  let genericHit = false;
  let voided = false;
  let other = false;
  for (const re of noPr ? [CONSENT_VERB] : [CONSENT_VERB, CONSENT_PR]) {
    for (const m of clean.matchAll(new RegExp(re.source, `${re.flags.replace('g', '')}g`))) {
      const slices = actSlices(clean, bounds, m);
      const { after } = slices;
      const role = re === CONSENT_VERB ? nameRole(clean, m) : 'word';
      if (actIsNoun(slices, m)) continue;
      // a commit word beside a generic yes names what the yes is for, whatever role it plays; a noun ('the commit') names none
      if (push && /^commit/i.test(m[0])) other = true;
      const negated = actNegated(clean, bounds, m, slices);
      if (role === 'name') {
        if (!negated) continue;
        // a negated name leaves a generic yes no consent: on a push whatever the name, on a commit where it names one
        if (push || isOwnAct(gate, m[0].trim(), after)) voided = true;
        if (clearFile(clean, m)) continue;
      }
      const word = m[0].trim();
      if (negated && isOwnAct(gate, word, after) && (!detail?.only || detail.only.has(actFamily(word)))) { if (detail) detail.refused = true; return false; }
      if (negated || role !== 'word' || STATEMENT_AFTER.test(after)) continue;
      if (GENERIC_CONSENT.test(word)) genericHit = true;
      else if (re === CONSENT_PR) prHit = true;
      else if (!push || CLASS_PUSH.test(word)) ownHit = true;
      else otherHit = true;
    }
  }
  if (push && !noPr && !detail?.turn && madePrAsk(text)) prHit = true;
  if (!detail?.turn && !voided && !noPr && allowsAct(text, gate)) ownHit = true;
  const generic = genericHit && !otherHit && !other && !voided && !noPr;
  if (detail) {
    if (voided) detail.voided = true;
    if (other) detail.other = true;
    if (!ownHit && prHit) detail.pr = true;
    if (!ownHit && !prHit && generic) detail.generic = true;
  }
  return ownHit || prHit || generic;
}

const pieces = (sentence: string) => {
  const out: string[] = [];
  for (let at = 0; at < sentence.length; at += PIECE - 200) out.push(sentence.slice(at, at + PIECE));
  return out;
};
// A whole typed turn (or a person's free answer) read for one gate, a sentence at a time: a consent from its head or tail
// (inWindow), a refusal from anywhere in it. `quote`: the turn is read behind a receipt quote cut from it - a refusal
// counts for the acts that quote names, a later consent lifts an earlier sentence's refusal, a sentence past the cap is
// read in pieces and a letter of another script is a plain letter, as the quote itself is what the gate reads in English.
export function readTurn(text: string, gate: string | undefined, quote?: string): { asks: boolean, refused: boolean, prRefused: boolean } {
  const cut = quote !== undefined;
  const named = cut ? [...quote.matchAll(new RegExp(CONSENT_VERB.source, 'gi')), ...quote.matchAll(new RegExp(CONSENT_PR.source, 'gi'))].map((m) => m[0]).filter((w) => !GENERIC_CONSENT.test(w)).map(actFamily) : [];
  const only = named.length ? new Set(named) : undefined;
  const words = cut ? matchKey(quote) : '';
  const { rest } = withoutExclusions(cut ? text.replace(/[^\x00-\x7f]/g, (c) => (/\p{L}/u.test(c) ? 'x' : c)) : text);
  const parts = rest.split(SENTENCE_PARTS);
  let verb = false;
  let pr = false;
  let generic = false;
  let refused = false;
  let prRefused = false;
  let voided = false;
  let other = false;
  let at = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i] as string;
    const sentence = normQuote(raw);
    let said = false;
    let no = false;
    for (const piece of cut && sentence.length > CONSENT_QUOTE_CAP ? pieces(sentence) : [sentence]) {
      const read: Reading = { turn: true, only };
      const yes = !!piece && consentIn(piece, gate, read);
      no ||= !!read.refused;
      prRefused ||= !!read.prRefused;
      voided ||= !!read.voided;
      other ||= !!read.other;
      if (yes && inWindow(rest.length, at, raw.length)) {
        said = true;
        if (read.pr) pr = true;
        else if (read.generic) generic = true;
        else verb = true;
      }
    }
    if (no) refused = true;
    // a later sentence lifts a refusal only where it says the quoted words again
    else if (said && cut && matchKey(sentence).includes(words)) refused = false;
    at += raw.length + (parts[i + 1] || '').length;
  }
  if (!prRefused && allowsAct(text, gate)) verb = true;
  if (gate === 'PUSH-GATE' && !prRefused && madePrAsk(text)) pr = true;
  // 'make a PR' quoted stands only where the whole turn is that request, never beside a yes to something else
  else if (cut && gate === 'PUSH-GATE' && madePrAsk(quote)) return { asks: false, refused, prRefused };
  // a quote that names the pull request does not stand where the turn refuses one, whatever else it asks for
  let quoteRefused = false;
  if (cut && prRefused && /\b(?:PRs?|pull[\s-]?requests?)\b/i.test(quote)) {
    // a quote that itself says no to the pull request asks for something else: 'push it, do not open a PR'
    const own: Reading = {};
    consentIn(quote, gate, own);
    quoteRefused = !own.prRefused;
  }
  return { asks: !refused && !quoteRefused && (verb || (!prRefused && (pr || (generic && !voided && !other)))), refused, prRefused };
}

// Whitespace collapses first: a pattern opening on `\s*` or `\s+` and tied to the end is quadratic on a long run of spaces.
export const normQuote = (t: unknown) => String(t).replace(/\s+/g, ' ').trim().toLowerCase().replace(/ ?\(recommended\)$/, '');

// A label that names a pull request, opened or made.
export const bareLabel = (label: unknown) => String(label).replace(/(?<!\s)\s*\(recommended\)\s*$/i, '');
export const namesPr = (label: unknown) => CONSENT_PR.test(String(label)) || madePrAsk(bareLabel(label));
