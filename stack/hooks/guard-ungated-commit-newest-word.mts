// guard-ungated-commit-newest-word.mts - the user's newest word on an act, and whether it is a no. The push, the pull request, the release and the commit share this one reader.
// What the hook is for: see guard-ungated-commit-command.mts.
import type { Scan } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { namesPr, readTurn } from './guard-ungated-commit-consent.mts';
import { openAnswer } from './guard-ungated-commit-free.mts';
import { PUSH_GATE, YES_SEARCH_MAX } from './guard-ungated-commit-gate-constants.mts';
import { pickConsents } from './guard-ungated-commit-pick-route.mts';
import { goesTo } from './guard-ungated-commit-push.mts';
import { quoteTyped } from './guard-ungated-commit-quote.mts';
import type { Act, Goes } from './guard-ungated-commit-reading-types.mts';
import { asksDespite, clausesOf, mayRefuse, namesNo, picksSay, turnSays } from './guard-ungated-commit-refusal.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';

// For a commit's `authorized:` quote: does a no the person PICKED still stand? A typed one is read by the newest-turn
// checks, and a push is judged by the call's own acts (pushRefused), which the receipt read does not know.
export function quoteTakenBack(ctx: UngatedCommitContext, gate: string | undefined): boolean {
  return gate !== PUSH_GATE && lastWordIsNo(ctx, -1, 'commit', undefined, false, true);
}

// Does a no stand after `since`, the person's own pick (0 where only a hook picked it)? A person's later typed or picked
// yes lifts it. The push, the pull request and the commit share one reader of a no (the end of guard-ungated-commit-refusal.mts).
export function refusedSince(ctx: UngatedCommitContext, since: number, label: unknown, gate: string | undefined): boolean {
  const push = gate === PUSH_GATE;
  const acts: Act[] = push ? ['push'] : ['commit'];
  // the acts the label asks for beside it: 'merge later' and 'do not merge' ask for none
  const named = clausesOf(String(label));
  if (push && namesPr(label) && !named.some((c) => namesNo(c, ['pr']))) acts.push('pr');
  if (push && named.some((c) => /\bmerg/i.test(c) && !namesNo(c, ['merge']))) acts.push('merge');
  const goes = goesTo(ctx);
  return acts.some((act) => lastWordIsNo(ctx, since, act, goes));
}

// The newest word after `since` on ONE act of the call: true where it is a no. Read newest first, so a long transcript is
// read only back to the word that decides, and not at all where no word of it can be a no. Past YES_SEARCH_MAX characters
// read, only a message that can refuse is read on, so an older no stands and the run asks again.
function lastWordIsNo(ctx: UngatedCommitContext, since: number, act: Act, goes?: Goes, unreadHolds = true, pickedOnly = false): boolean {
  let picked = false;
  const scan = transcriptScan(ctx);
  let read = 0;
  let lifted = false;
  let oldest = Infinity;
  let may = false;
  const words: Array<{ ts: number, say: () => boolean | 'lift' | null }> = [];
  const candidate = (ts: number) => { may = true; oldest = Math.min(oldest, ts); };
  const timed = [...scan.typedRaw, ...scan.answers].filter((w) => w.ts);
  for (const t of scan.typedRaw) {
    // an unread turn is a no, and its place is its line: after every word read above it, before the ones below
    const ts = t.unread ? timed.reduce((newest, w) => ((w.at || 0) < (t.at || 0) && w.ts > newest ? w.ts : newest), 0) + 0.5 : t.ts || Infinity;
    if (!(ts > since) || (t.unread && !unreadHolds)) continue;
    const said = t.said ?? t.text;
    const refusing = !!t.unread || !!t.rejected || mayRefuse(said);
    if (refusing) candidate(ts);
    words.push({ ts, say: () => {
      if (t.unread) return true;
      if (!refusing && read > YES_SEARCH_MAX) return null;
      read += said.length;
      return turnSays(said, act, t.rejected ? 'rejected' : t.notice ? 'notice' : 'typed', lifted, goes);
    } });
  }
  // a typed turn or a pick with no time is the newest, as the trivial bar reads it. A hook's own answer is nobody's.
  for (const a of scan.answers) {
    const ts = a.ts || Infinity;
    if (!(ts > since) || a.hook) continue;
    // a no is read from every answer; a yes only from a picked option or words openAnswer takes
    const said = picksSay(a.picks || [], act, !!a.user, (question, one, gate) => pickConsents(question, one, gate)
      && openAnswer(ctx, a, gate).picks?.some(([q, label]) => q === question && label === one) === true, goes);
    if (said === true) { candidate(ts); picked = true; }
    words.push({ ts, say: () => said });
  }
  if (!may || (pickedOnly && !picked)) return false;
  for (const word of words.filter((w) => w.ts >= oldest).reverse().sort((a, b) => b.ts - a.ts)) {
    const said = word.say();
    if (said === 'lift') lifted = true;
    else if (said !== null) return said;
  }
  return false;
}

// Is the user's latest word a no to anything this call does? Each act is judged alone (J1).
export function pushRefused(ctx: UngatedCommitContext, acts: readonly Act[]): boolean {
  const goes = goesTo(ctx);
  return acts.some((act) => lastWordIsNo(ctx, -1, act, goes));
}

export const prRefusedLast = (ctx: UngatedCommitContext): boolean => lastWordIsNo(ctx, -1, 'pr');

// Under the typed away a no older than the switch is lifted by it (awaySince, set by guard-ungated-commit-away.mts).
export const commitHeld = (ctx: UngatedCommitContext): boolean => lastWordIsNo(ctx, ctx.awaySince ?? -1, 'commit', undefined, false);

// The same reader for the away word, where a turn that cannot be read is a no.
export const lastWordOnCommitIsNo = (ctx: UngatedCommitContext, since: number): boolean => lastWordIsNo(ctx, since, 'commit');

// Is the message a quote is cut from itself a yes to the gate's act? A cut can leave the refusal behind ('do not open a PR'
// quoted as 'open a PR'), so some turn, or a person's answer, holding the quote must read as a consent and no refusal whole.
export function cutFromConsent(ctx: UngatedCommitContext, quote: string, gate: string): boolean {
  const scan = transcriptScan(ctx);
  const holds = (part: Partial<Pick<Scan, 'typedRaw' | 'answers'>>) => quoteTyped(ctx, quote, { typedRaw: [], answers: [], ...part }, gate);
  return scan.typedRaw.some((t) => holds({ typedRaw: [t] }) && (readTurn(t.text, gate, quote).asks
    || (gate === PUSH_GATE && asksDespite(t.text, (said) => said.toLowerCase().includes(quote.toLowerCase()) && readTurn(said, gate, quote).asks, goesTo(ctx)))))
    || scan.answers.some((a) => {
      if (!a.user || !holds({ answers: [a] })) return false;
      const open = openAnswer(ctx, a, gate);
      return readTurn(open.text, gate, quote).asks || (open.picks || []).some(([question, one]) => pickConsents(question, one, gate));
    });
}
