// guard-ungated-commit-picks.mts - the answers of the session's asks, as a receipt cites them: the pick an `answered:` line names, a waiver given by a pick, and the hint a denial
// carries. What the hook is for: see guard-ungated-commit-command.mts.
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { WAIVER_WORDS } from './guard-ungated-commit-consent-constants.mts';
import { normQuote } from './guard-ungated-commit-consent.mts';
import { ANSWERED_WORDS, OPTION_NUMBER, QUOTE_MARKS, SHOWN_ANSWER, SHOWN_QUOTE } from './guard-ungated-commit-gate-constants.mts';
import { openAnswer } from './guard-ungated-commit-free.mts';
import { refusedSince } from './guard-ungated-commit-newest-word.mts';
import { pickConsents } from './guard-ungated-commit-pick-route.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';
import { takenBack } from './guard-ungated-commit-turns.mts';

// Is this exact string one of the assistant's own AskUserQuestion option labels? Compared with the
// `(Recommended)` marker STRIPPED, because the harness stores the marked label as the user's answer
// (correction 3) - so the marker's presence proves nothing either way. A quote the user TYPED in a turn of
// their own is their words even when a label spells it too (audit 2026-10-10, session 5e550008: the user typed
// 'commit and push' after an ask had offered 'Commit and push', and the receipt quoting it was refused).
export function isOwnOptionLabel(ctx: UngatedCommitContext, span: unknown): boolean {
  const want = normQuote(span);
  if (!want) return false;
  const s = transcriptScan(ctx);
  if (!s.labels.has(want)) return false;
  return !s.typed.some((t) => t.includes(want));
}

// The session's latest ask answer, for a denial that names what the receipt should carry: a receipt quoted the user's
// typo ('commit and oush to develop') while the picked option sat in the transcript (audit 2026-10-10, session 5e550064).
export function answerHint(ctx: UngatedCommitContext): string {
  const answer = transcriptScan(ctx).answers.at(-1);
  if (!answer) return '';
  const last = answer.text.replace(/\s+/g, ' ').trim().slice(0, SHOWN_ANSWER);
  return ` - this session's latest ask was answered "${last}"; a picked option is written \`answered: ${last}\``;
}

// A waiver given by picking an option (deep hooks review 2026-10-16: with a non-English quote no consent, a user who answers
// in another language waives through a click): `WAIVED - answered: <label>`, `format: skipped - answered: <label>`. Null when
// the line names no answered: label; else { problem } - empty when the label skips the review in WAIVER_WORDS, an ask
// THIS session answered carries it, and someone is at the terminal (under auto-mode the Recommended option answers itself,
// and a skipped review is never the run's own call).
export function answeredWaiver(ctx: UngatedCommitContext, line: string | null | undefined): { problem: string | null } | null {
  const label = ANSWERED_WORDS.exec(String(line || ''))?.[1]?.trim();
  if (label === undefined) return null;
  if (!WAIVER_WORDS.test(label)) return { problem: `the answered: waiver (${JSON.stringify(label).slice(0, SHOWN_QUOTE)}) skips no review - its label names the skip ('Skip the review and commit')` };
  if (!answeredAt(ctx, label)) return { problem: noAskProblem(ctx, 'waiver', label) };
  if (!answeredAt(ctx, label, true)) return { problem: 'the answered: waiver was picked by no person (a hook gave that answer) - a skipped review needs the user' };
  // fail closed: a throw, or a prelude with no unattendedStrict, reads as nobody present (a skipped review needs the user)
  let nobody = true;
  try { nobody = prelude().unattendedStrict?.(ctx.payload) ?? true; } catch { nobody = true; }
  if (nobody) return { problem: 'the answered: waiver was given while auto-run is on or in print mode (auto-mode answers its own Recommended option) - a skipped review needs the user' };
  return { problem: null };
}

// A label as two spellings of it compare: no option number, no quote marks.
export const labelKey = (label: unknown): string => normQuote(String(label).replace(OPTION_NUMBER, '').replace(QUOTE_MARKS, ''));

// When the latest answer carrying `label` landed - with `own`, only an answer a person gave - or 0 when none carries it.
// With `gate`, only an answer that may be the word for its act (openAnswer).
export function answeredAt(ctx: UngatedCommitContext, label: unknown, own?: boolean, gate?: string): number {
  const want = labelKey(label);
  let at = 0;
  for (const a of transcriptScan(ctx).answers) if (a.ts > at && (gate ? openAnswer(ctx, a, gate) : a).labels.includes(want) && (!own || a.user)) at = a.ts;
  return at;
}

// The receipt's own `answered:` pick: the same, with the quote marks dropped on both sides, so a label that holds one
// ('Commit the user's fix') matches its own ask. A label no ask holds is the model's text, never the user's consent.
// `asked`: an ask holds the label. `at`: when the latest answer holding it as a yes to this gate's act landed, else 0.
// `takenBack`: the label was a yes, and a newer answer or typed message took it back.
export function pickedAt(ctx: UngatedCommitContext, label: unknown, gate: string | undefined): { asked: boolean, at: number, takenBack: boolean } {
  const key = (text: unknown) => normQuote(labelKey(text));
  const want = key(label);
  const scan = transcriptScan(ctx);
  const yes = (question: string, one: string) => pickConsents(question, one, gate);
  let asked = false;
  let at = 0;
  let byPerson = 0;
  let back = false;
  for (const a of scan.answers) {
    const open = openAnswer(ctx, a, gate).picks || [];
    for (const pick of a.picks || []) {
      const [question, one] = pick;
      if (key(one) !== want) continue;
      asked = true;
      // a pick a hook gave (auto-run answering the ask) is the run's own word, never consent; a row of unread source counts
      if (a.hook || !open.includes(pick) || !yes(question, one)) continue;
      if (takenBack(scan.answers, question, yes)) back = true;
      else {
        at = Math.max(at, a.ts);
        if (a.user) byPerson = Math.max(byPerson, a.ts);
      }
    }
  }
  if (at && refusedSince(ctx, byPerson, label, gate)) return { asked, at: 0, takenBack: true };
  return { asked, at, takenBack: back && !at };
}

// One text for a waiver and a receipt pick that no ask holds, with its way out. The transcript is read up to
// TRANSCRIPT_SCAN_MAX, and a resumed or other session's ask is not in it.
export function noAskProblem(ctx: UngatedCommitContext, what: string, label: string): string {
  return `the answered: ${what} (${JSON.stringify(label).slice(0, SHOWN_QUOTE)}) matches no ask answered in this session that could be read here - ask again, or quote the user's typed words${answerHint(ctx)}`;
}
