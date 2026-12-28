// guard-ungated-commit-turns.mts - what the session's messages and answers add up to: a small change's consent, a commit refused, an earlier
// pick taken back, whether a receipt still opens the commit. A part of guard-ungated-commit-command.mts.
import { COMMIT_MADE, CONSENT_QUOTE_CAP, CONSENT_VERB, CURLY_APOSTROPHE, DRIVE_COLON, EXCLUSION_SPLIT, NO_PICK, POSITIVE_IDIOM, QUESTION_LEAD, QUOTE_OBJECT, RAW_COMMAND_RE, REFUSING_OPENER_RE, SENTENCE_END, STOP_BEFORE } from './guard-ungated-commit-consent-constants.mts';
import { DIDNT_RE } from './guard-ungated-commit-refusal-constants.mts';
import { blankNoun, exclusionPath, withoutExclusions } from './guard-ungated-commit-exclusions.mts';
import { actIsNoun, actNegated, actSlices, clauseBoundsOf, clearFile, consentIn, foreignQuote, isOwnAct, nameRole, namesPr, normQuote, readTurn } from './guard-ungated-commit-consent.mts';
import type { Answer, Scan } from './guard-ungated-commit-types.mts';

// A slash command the user typed opens with its tags; its words are the `<command-args>` ('' with none). Null for any other text.
function commandArgs(text: string): string | null {
  if (!/^\s*<(?:command-message|command-name)>/.test(text)) return null;
  return ((/<command-args>([\s\S]*?)<\/command-args>/.exec(text) || [])[1] || '').trim();
}

export function consentSaid(text: string, harness: boolean, origin?: unknown): { words: string, said?: string, notice?: true } | null {
  if (harness) {
    const mayBeTheUsers = REFUSING_OPENER_RE.test(text) && (origin === undefined || origin === 'human');
    return mayBeTheUsers && refusesCommit(text) ? { words: '', said: text, notice: true } : null;
  }
  const args = commandArgs(text);
  const raw = args === null ? RAW_COMMAND_RE.exec(text) : null;
  if (args === null && !raw) return { words: text };
  const name = (/<command-name>\s*\/?([^<]*?)\s*<\/command-name>/.exec(text) || [])[1] || '';
  const said = raw ? text : `/${name} ${args}`;
  const refusal: { refused?: boolean } = {};
  for (const part of withoutExclusions(said).rest.split(SENTENCE_END)) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
  return { words: refusal.refused ? '' : args ?? text.slice((raw as RegExpExecArray)[0].length).trim(), said };
}
// A transcript line that does not parse and may be a turn the user typed: both hooks count it as the newest turn, unread.
export const unreadTypedLine = (line: string) => (/"type"\s*:\s*"user"/.test(line) || line.includes('"queued_command"')) && !/"type"\s*:\s*"tool_result"/.test(line);
// The words of a user row's content, for the gate and the stop hook alike; null where the row is no typed turn: it holds a
// tool_result block, or its blocks join to nothing (a picture alone - two join to a line break: a turn with no words).
export function typedRowText(content: unknown): string | null {
  if (typeof content === 'string') return content || null;
  if (!Array.isArray(content) || content.some((b) => b && b.type === 'tool_result')) return null;
  return content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') || null;
}

// Does the question's asking sentence open with another act than this gate's ('Force push?', 'Include it in the commit?'), with
// no act of this gate joined to it ('Commit and push?')? `picked` is the label taken back: the pull request or the merge it
// names is its own act too. Where that cannot be told, the question asks this act.
function asksOtherAct(question: string, gate: string | undefined, picked: string) {
  const asked = question.split(/(?<=[.!?])\s+/).filter(Boolean).at(-1) || '';
  const push = gate === 'PUSH-GATE';
  const opens = push && namesPr(picked) ? '|open|create|make' : '';
  const merges = !push || !/\bmerge/i.test(picked) ? '|merge' : '';
  const makes = opens ? '' : push ? '|open|create|make' : `|open|(?:create|make|add)${COMMIT_MADE}`;
  const other = `${push ? 'commit|add' : 'push|release|publish'}${merges}|force|include|squash|amend|bump|split|reword|update|delete|tag|rebase${makes}`;
  const own = push ? `push|publish|release|ship|merge${opens}` : 'commit|land';
  return new RegExp(`${QUESTION_LEAD}(?:${other})\\b`, 'i').test(asked) && !new RegExp(String.raw`(?:\b(?:and|then)|[&+,/])\s*(?:(?:then|also)\s+)?(?:${own})\b`, 'i').test(asked);
}

function pickedNo(question: string, label: string, gate: string | undefined, picked = '') {
  const said = normQuote(label).replace(CURLY_APOSTROPHE, "'");
  const act = gate === 'PUSH-GATE' ? 'push' : 'commit';
  // 'Leave everything uncommitted' is the commit ask's own no
  if (!NO_PICK.test(said) && !leftUncommitted(said) && !new RegExp(String.raw`^(?:don'?t|do\s+not)\s+${act}(?![\w-])`, 'i').test(said)) return false;
  return (gate === 'PUSH-GATE' ? /\b(?:push|publish|release|ship|merge|PR\b|pull[\s-]?request)/i : /\b(?:commit|land)/i).test(question)
    && !asksOtherAct(question, gate, picked) && !consentIn(said, gate);
}
// The trivial-diff exit skips the verify receipt only, never the user's word (N01, 2026-11-27: a one-line commit went through
// with none). Consent is read from the LATEST typed turn alone - a sentence the commit reading takes - or from a picked
// option label it takes that landed after that turn (the controller's ruling: an old 'commit it' never covers a later change).
// The raw text is split at sentence ends, since normQuote joins the lines of a message into one. `takesExcluded` says
// whether the commit takes in a path the turn leaves out; the stop hook knows no file set and passes none.
export function trivialConsent(scan: Scan, takesExcluded: (excluded: string[]) => boolean = () => false, open: (a: Answer) => Answer = (a) => a) {
  // a kept row that is no turn (a harness row, the words of a rejected call) is the latest one only where it refuses the commit
  const last = scan.typedRaw.findLast((t) => !t.notice || refusesCommit(t.said ?? t.text));
  if (last) {
    // a sentence that refuses the commit ('do not commit yet') takes the whole turn's consent: a later 'commit it' in it is a plan, not the word
    const { excluded } = withoutExclusions(last.text);
    if (readTurn(last.text, 'COMMIT-GATE').asks && !(excluded.length && takesExcluded(excluded))) return true;
  }
  const since = last ? (last.ts || Infinity) : -1;   // a typed turn with no time is the newest: no earlier answer counts
  // the apostrophe straight, or a picked 'Don\u2019t commit' reads as a yes
  const yes = (label: string) => consentIn(label.replace(CURLY_APOSTROPHE, "'"), 'COMMIT-GATE');
  // only a person's answer is their word: a hook's own answer (auto-run's pick) is nobody's consent, as quoteTyped and answeredWaiver already read it (a.user: byUser)
  const refusedAfter = (ts: number) => scan.answers.some((a) => a.user && a.ts > ts && a.picks?.some(([question, label]) => pickedNo(question, label, 'COMMIT-GATE')));
  return scan.answers.some((a) => {
    if (!a.user || !(a.ts > since) || refusedAfter(a.ts)) return false;
    const taken = open(a);
    return taken.picks
      ? taken.picks.some(([question, label]) => yes(normQuote(label)) && !takenBack(scan.answers, question, (_q, newer) => yes(normQuote(newer))))
      : taken.labels.some(yes);
  });
}
// The newest answer to a question is the one that stands: a later pick on the same question that is no yes takes the earlier
// yes back. The newest answer a person gave counts too: a hook's later pick never lifts a person's no.
export function takenBack(answers: Answer[], question: string, yes: (question: string, label: string) => boolean): boolean {
  const on = answers.filter((a) => a.picks?.some(([q]) => q === question));
  return [on.at(-1), on.findLast((a) => a.user)].some((a) => !!a && !a.picks?.some(([q, label]) => q === question && yes(q, label)));
}
// The receipt route of a small change reads refusals more widely than the typed consent does, since here the receipt's quote
// is an OLDER message: a stopped noun ('hold off on the commit'), a change to be left uncommitted, and a sentence the gate
// cannot read (another language, or past the cap while it names the act) each keep the route shut.
const leftUncommitted = (sentence: string) => { const keep = /\b(?:leave|keep)\b/i.exec(sentence); return !!keep && /\buncommitted\b/i.test(sentence.slice(keep.index)); };
function refusingAct(sentence: string): boolean {
  const clean = sentence.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
  const bounds = clauseBoundsOf(clean);
  for (const m of clean.matchAll(new RegExp(CONSENT_VERB.source, 'gi'))) {
    const slices = actSlices(clean, bounds, m);
    if (!isOwnAct('COMMIT-GATE', m[0].trim(), slices.after) || (actIsNoun(slices, m) && !STOP_BEFORE.test(slices.before))) continue;
    if (actNegated(clean, bounds, m, slices) && !(nameRole(clean, m) === 'name' && clearFile(clean, m))) return true;
  }
  return false;
}
export function refusesCommit(text: string): boolean {
  for (const part of text.split(SENTENCE_END)) {
    const sentence = normQuote(part);
    if (!sentence) continue;
    if (foreignQuote(sentence) || leftUncommitted(sentence)) return true;
    if (sentence.length > CONSENT_QUOTE_CAP) { if (/\b(?:commit|land)/.test(sentence)) return true; continue; }
    // the colon of a drive letter ends a clause: the sentence is also read without the letter, and a no from either holds
    const joined = sentence.replace(DRIVE_COLON, '');
    if (refusingAct(sentence) || (joined !== sentence && refusingAct(joined))) return true;
  }
  return false;
}

function namedToCommit(quote: string): Set<string> {
  const named = new Set<string>();
  for (const m of withoutExclusions(quote).rest.matchAll(QUOTE_OBJECT)) {
    const paths = (m[1] as string).split(EXCLUSION_SPLIT).map(exclusionPath);
    if (!paths.includes(null)) for (const p of paths) if (p) named.add(p.toLowerCase());
  }
  return named;
}
// May a gate receipt open a small commit with no word in the newest turn? '' where it may, else why not. From the OLDEST
// turn or person's answer that holds the receipt's word onward (`holds`; the newest typed turn always), none may refuse
// the commit or be unreadable - the quoted turn itself only in consentIn's own sense. A path ANY turn or answer leaves out
// stays out; one left out before the quoted turn is dropped where the quote names it as what to commit.
export function receiptMayOpen(scan: Scan, takesExcluded: (excluded: string[]) => boolean, holds: (text: string, answer: Answer | null) => boolean, quote: string = ''): string {
  const last = scan.typedRaw.findLast((t) => !t.notice);   // a harness row's refusal is read below, and is no turn
  if (!last || last.unread) return 'the latest message cannot be read';
  const turns = [...scan.typedRaw.map((t) => ({ at: t.at || 0, text: t.text, said: t.said ?? t.text, unread: !!t.unread, answer: null as Answer | null })),
    ...scan.answers.filter((a) => a.user).map((a) => { const text = [a.text, ...a.labels].join('\n'); return { at: a.at || 0, text, said: text, unread: false, answer: a as Answer | null }; })].sort((a, b) => a.at - b.at);
  const held = turns.findIndex((t) => holds(t.answer ? t.answer.text : t.text, t.answer));
  if (held < 0) return 'it quotes no message the gate can hold it to';
  const start = Math.min(held, turns.findIndex((t) => !t.answer && t.at === (last.at || 0)));
  const named = namedToCommit(quote);
  const excluded: string[] = [];
  for (const [i, turn] of turns.entries()) {
    if (turn.unread) {
      if (i >= start) return 'a message at or after the quoted one cannot be read';
      continue;
    }
    const read = withoutExclusions(turn.said);
    for (const p of read.excluded) if (i >= held || !named.has(p.toLowerCase())) excluded.push(p);
    if (i < start) continue;
    const refusal: { refused?: boolean } = {};
    if (i === held) for (const part of read.rest.split(SENTENCE_END)) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
    else refusal.refused = refusesCommit(read.rest);
    if (refusal.refused) return 'the quoted message, or one after it, refuses the commit';
  }
  return excluded.length && takesExcluded(excluded) ? 'a message of the user leaves out a file this commit takes in' : '';
}
// Does the newest typed turn bar a commit a receipt would pass: it leaves out a path the commit takes in, or - with
// `refusals` - refuses the commit in consentIn's own sense (never the wider refusesCommit: a turn in another language must
// not start holding large commits)? A large commit has its review, so 'commit' as a noun is blanked in EVERY sentence and
// only a refusal of the act holds it. A person's later answer that consents is the newer word and lifts both. A harness
// row's refusal after the newest turn bars too, and never lifts that turn's own bar.
export function newestTurnBars(scan: Scan, takesExcluded: (excluded: string[]) => boolean, refusals: boolean, open: (a: Answer) => Answer = (a) => a): boolean {
  const from = scan.typedRaw.findLastIndex((t) => !t.notice);
  return scan.typedRaw.slice(Math.max(from, 0)).some((turn) => {
    const { rest, excluded } = withoutExclusions(turn.said ?? turn.text);
    const refusal: { refused?: boolean } = {};
    // a past tense ('you didn't commit it') reports, and refuses nothing (J6)
    if (refusals) for (const part of blankNoun(rest).split(SENTENCE_END)) if (!DIDNT_RE.test(normQuote(part).trim().replace(/[.!]+$/, ''))) consentIn(normQuote(part), 'COMMIT-GATE', refusal);
    if (!refusal.refused && !(excluded.length && takesExcluded(excluded))) return false;
    const since = turn.ts || Infinity;
    return !scan.answers.some((a) => a.user && a.ts > since && open(a).labels.some((label) => consentIn(label, 'COMMIT-GATE')));
  });
}
