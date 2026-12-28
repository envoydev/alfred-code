// guard-ungated-commit-quote.mts - is a receipt's quote the user's own words? What the hook is for: see guard-ungated-commit-command.mts.
import type { Scan, TurnView } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { ELLIPSIS_GAP, GENERIC_CONSENT, POSITIVE_IDIOM, STOP_BEFORE } from './guard-ungated-commit-consent-constants.mts';
import { actIsNoun, actNegated, actSlices, allowsAct, clauseBoundsOf, clearFile, consentIn, isOwnAct, matchKey, nameRole, straightText } from './guard-ungated-commit-consent.mts';
import { openAnswer } from './guard-ungated-commit-free.mts';
import { partPlace, turnView } from './guard-ungated-commit-receipts.mts';

// Does this quote consent only as an approval in words (allowsAct), with no act word of its own?
export const wordsOnly = (quote: string, gate: string | undefined): boolean => allowsAct(quote, gate) && !consentIn(quote, gate, { turn: true });

// Is this quote the user's own words (C3, N02)? Its parts (the quote cut at '...') are whole words of one turn the user typed
// (a slash command's args included; a side agent's note, a peer message and a compaction summary are no typed turn) or of
// an ask answer a person gave - an answer a hook gave (`user` false) is nobody's words. The quote's own consent is judged
// apart by consentIn. A part's place in the turn is read too (C17): an act verb of the gate's own class inside the place,
// refused by the turn's own clause around it ('don't push it yet'), makes it no place - a quote cut out of a refusal is not
// the user's yes. The turn has no cap and no foreign-letter check: those stay on the quote.
// `waiver`: the quote skips a check and is no consent for an act, so every answer a person gave is read.
export function quoteTyped(ctx: UngatedCommitContext, quote: string, scan: Pick<Scan, 'typedRaw' | 'answers'>, gate: string | undefined, waiver = false): boolean {
  const parts = straightText(quote).split(ELLIPSIS_GAP).map(matchKey).filter(Boolean);
  if (!parts.length) return false;
  const places = parts.map(partPlace);
  // words typed into an ask count only where openAnswer takes them, each question's answer a turn of its own
  const turns = [...scan.typedRaw.map((t) => t.text), ...scan.answers.filter((a) => a.user).flatMap((a) => (waiver ? [a.text] : openAnswer(ctx, a, gate).texts))];
  // an approval in words stands or falls by the whole message, never by the words cut out of it
  const own = wordsOnly(quote, gate);
  return turns.some((text) => (!own || allowsAct(text, gate)) && turnHolds(ctx, turnView(text, gate), places));
}

// True when an own-class act verb or a generic yes that lies whole inside [from, to) of the turn is refused by its clause.
function actRefusedIn(ctx: UngatedCommitContext, view: TurnView, from: number, to: number): boolean {
  const clean = view.clean ??= view.raw.replace(POSITIVE_IDIOM, (m) => ' '.repeat(m.length));
  const bounds = view.bounds ??= clauseBoundsOf(clean);
  // act words of a name ('src/commit.ts') are no place for a quoted word, unless a word of its own stands in the place too
  let names = 0;
  let words = 0;
  for (const scanner of ctx.ACT_SCANNERS) {
    scanner.lastIndex = from;
    for (let m = scanner.exec(clean); m && m.index + m[0].length <= to; m = scanner.exec(clean)) {
      const slices = actSlices(clean, bounds, m);
      // 'hold off on the push' names the noun after a stop word: that is the refusal, not a noun use
      const word = m[0].trim();
      const role = nameRole(clean, m);
      if (role === 'word') words++; else names++;
      if (!(isOwnAct(view.gate, word, slices.after) || GENERIC_CONSENT.test(word)) || (actIsNoun(slices, m) && !STOP_BEFORE.test(slices.before))) continue;
      if (actNegated(clean, bounds, m, slices) && !(role === 'name' && clearFile(clean, m))) return true;
    }
  }
  return names > 0 && words === 0;
}

// Each part sits at its first place that no refusal covers, after the end of the one before it: one pass, no backtracking.
function turnHolds(ctx: UngatedCommitContext, view: TurnView, places: RegExp[]): boolean {
  let from = 0;
  for (const place of places) {
    place.lastIndex = from;
    let end = -1;
    let m = place.exec(view.raw);
    while (m && end === -1) {
      if (!actRefusedIn(ctx, view, m.index, m.index + m[0].length)) end = m.index + m[0].length;
      else { place.lastIndex = m.index + 1; m = place.exec(view.raw); }
    }
    if (end === -1) return false;
    from = end;
  }
  return true;
}
