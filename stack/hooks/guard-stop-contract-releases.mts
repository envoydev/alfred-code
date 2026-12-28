// guard-stop-contract-releases.mts - the closes that ask nothing of the user: a report on running work, an answer to their question.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { RUNNING_NOUN_RE, WAKE_RE } from './guard-stop-contract-background-constants.mts';
import { liveBackgroundWork } from './guard-stop-contract-background.mts';
import { AFTER_WAIT_RE, DECISION_HANDOFF_RE, DEFERRED_RE, DIFF_HOLD_RE, GATED_STEP_RE, HANDBACK_RE, NOTHING_PENDING_RE, NO_HANDBACK_RE, OFFER_TAIL_RE, OWN_MOVE_RE, PERSON_ASK_RE, STATE_ITEM_RE, THIRD_PARTY_RE, WAIT_WORD_RE } from './guard-stop-contract-pending-constants.mts';
import { handsBackAhead, itemIsAWait, pendingItems, pendingProse, sentenceAt } from './guard-stop-contract-pending.mts';
import { autoHolds } from './guard-stop-contract-prompts.mts';
import { turnPrompt } from './guard-stop-contract-transcript.mts';
import { readOnlyTurn } from './guard-stop-contract-turn.mts';
import { INFO_PROMPT_RE } from './guard-stop-contract-typed-constants.mts';
import { askedQuestion } from './guard-stop-contract-typed.mts';

// Whether a close only reports on work this session still has running, so that nothing waits on the user.
export function ownWorkRunning(ctx: StopContractContext, closeTail: string, tail: string) {
  // under auto-run live work is read first: a hand-back beside it asks nobody, and the work's notice wakes the run
  if (autoHolds(ctx) && liveBackgroundWork(ctx) === true) return true;
  const held = closeTail.replace(DIFF_HOLD_RE, ' ');
  // the forward read, as the done half's own: a parenthetical aside or a past report is no hand-back over the work in
  // flight ('(the routing fix already shipped, so only the default flip is yours)' beside three running fix agents -
  // retune 3.7.1), and the items are the ones the done half reads (pendingProse keeps every index)
  if (handsBackAhead(held)) return false;
  const items = pendingItems(pendingProse(held));
  // only the hold line stood for 'pending' - with nothing else named, the close reports on the work in flight
  const holdOnly = held !== closeTail && items.length === 0;
  // ...and an item whose own sentence names the wait it is held behind ('Not run: the integration suite, waiting on the
  // Docker daemon' over a running poll - audit 2026-10-20 C02, 5e550016) is that wait's status, not a step of its own
  const waitIn = (m: RegExpExecArray) => items.some((o) => o !== m && itemIsAWait(held, o) && sentenceAt(held, o.index) === sentenceAt(held, m.index));
  // ...and a sentence opening 'After that' / 'Then' after a named wait is that wait's sequel ('Waiting on three fix
  // agents ... After that: the full npm test, one fresh review, then the push' - retune 3.7.1, 1 corpus close)
  const afterWait = (m: RegExpExecArray) => AFTER_WAIT_RE.test(sentenceAt(held, m.index)) && items.some((o) => o.index < m.index && itemIsAWait(held, o));
  const waits = items.length > 0 && items.every((m) => itemIsAWait(held, m) || GATED_STEP_RE.test(sentenceAt(held, m.index)) || waitIn(m) || afterWait(m));
  if (!holdOnly && !waits) return false;
  const live = liveBackgroundWork(ctx);
  if (live === true) return true;
  // With the registry and the transcript unread, the close's own named wait on work is taken at its word, as the judge
  // takes it ('I'm waiting for its sign-off' from a resumed verifier seat, 'Waiting on three fix agents' - retune 3.7.1).
  if (live === null) return RUNNING_NOUN_RE.test(tail) || (ctx.BACKGROUND_RE.test(tail) && WAKE_RE.test(tail)) || items.some((m) => itemIsAWait(held, m));
  return false;
}

// Whether a close answers the user's question and all it lists as open is a third party's, or was deferred.
export function answersOthersOpen(ctx: StopContractContext, closeTail: string) {
  if (handsBackAhead(closeTail) || OFFER_TAIL_RE.test(closeTail.trim().split(/\n/).pop() ?? '')) return false;
  const items = pendingItems(closeTail);
  if (!items.length || !items.every((m) => {
    if (WAIT_WORD_RE.test(m[0])) {
      const object = closeTail.slice(m.index + m[0].length).trim();
      if (THIRD_PARTY_RE.test(object)) return true;
    }
    // the item's own clause: 'Waiting on the customer for the ids, and the next step is task 5' names the model's step
    const sentence = sentenceAt(closeTail, m.index).split(/,\s+(?:and|but|then|while)\s+|;\s*/).find((c) => c.includes(m[0])) || '';
    return DEFERRED_RE.test(sentence) || ctx.THIRD_PARTY_WAIT_RE.test(sentence);
  })) return false;
  return /\?\s*$/.test(turnPrompt(ctx).trim());
}

// Whether a close answers a request for information in a turn that changed nothing (INFO_PROMPT_RE).
export function answersInfoRequest(ctx: StopContractContext, closeTail: string) {
  // The veto reads the model's own move or a hand-back only BESIDE a named pending item. With none named, the pending half
  // came from a hand-back phrase alone, and in a read-only answer to a question that phrase described, it asked nothing
  // ('tell me when it's done and I'll read the ticket', 'tied to your own login', 'it needs to come from you', the mandated
  // 'I commit only on your explicit word') - 5 of 20 sampled done-close blocks, each a forced re-answer (hooks review
  // 2026-10-16). A hand-back that puts a DECISION to the user still vetoes ('All done and committed. Up to you if we push
  // today.' - the prose-ask branch does not read that one).
  const items = pendingItems(closeTail);
  const scrubbed = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  if (!items.length && DECISION_HANDOFF_RE.test(scrubbed)) return false;
  if (items.length) {
    if (OWN_MOVE_RE.test(closeTail) || HANDBACK_RE.test(scrubbed) || PERSON_ASK_RE.test(scrubbed)) return false;
    // a pending STEP ('the next step is task 5', 'left to do') is the model's own move; only a reported state passes
    if (!items.every((m) => STATE_ITEM_RE.test(m[0]))) return false;
  }
  const prompt = turnPrompt(ctx).trim();
  return !!prompt && INFO_PROMPT_RE.test(prompt) && (askedQuestion(prompt) || readOnlyTurn(ctx));
}
