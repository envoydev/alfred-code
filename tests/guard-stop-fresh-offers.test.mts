// guard-stop-fresh suite, part 'offers' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { close } from './guard-stop-fresh-fixture.mts';

// ---------------------------------------------------------------------------------------------
// 1. stop-phrase-gaps - seven measured closes the decision-in-prose regexes did not see
// ---------------------------------------------------------------------------------------------
test('guard-stop-contract: the offer shapes the corpus measured unheld are stops', () => {
  // Each string is the measured close (or its load-bearing clause), each with the stall it cost.
  assert.equal(close("The permission is the only thing missing. Say 'allowed' and I continue.").status, 2,
    "a QUOTED say-token: 5 unheld asks in one session while the user's anger escalated");
  assert.equal(close("Ready when you are - say 'go' and I run it.").status, 2, "the same token in single quotes");
  assert.equal(close('Everything is staged and ready to commit when you say so.').status, 2,
    "'ready to commit when you say so' - 2h20m idle, then a 146.8k re-cache");
  assert.equal(close('The plan holds. If you say yes I start on task 3.').status, 2, "'if you say yes'");
  assert.equal(close("Say yes and I'll build it, or tell me the objection is acceptable noise.").status, 2,
    "'Say yes and I\\'ll build it' - 52s later the user asked 'Have you implemented?'");
  assert.equal(close("When the log looks right, tell me to push and I'll run the push gate first.").status, 2,
    "'tell me to push' - the next user turn was the correction 'Do it by your own'");
  assert.equal(close('Check the output above, then tell me. From there I drive task 4.').status, 2,
    "a bare 'then tell me' - the user asked 'Why you stopped?' 5 minutes later");
  assert.equal(close('- Do it by hand in the dashboard.\n- Or let me do it: give the connection a token with write scope.').status, 2,
    'a bulleted two-path offer with no question mark');
  assert.equal(close('Migration complete.\n\nNext steps:\n1. Reload the session.\n2. Re-run the capture.').status, 2,
    "'Next steps' PLURAL - PENDING_RE read only the singular, so the mandated close header escaped it");
});
test('guard-stop-contract: the widened shapes do not fire on a close that asks nothing', () => {
  // The neighbours. Each of these would be a false block, which costs the whole turn.
  assert.equal(close('The logs tell me the build failed on the second stage; I fixed the path and it is green.').status, 0,
    "'tell me' with a subject in front is narration, not an imperative");
  assert.equal(close('The docs say yes to both spellings, so I kept the shorter one. All tests pass.').status, 0,
    "'say yes' inside a statement about documentation");
  assert.equal(close('I applied the change and the suite is green. Three files moved.').status, 0, 'an ordinary clean close');
  assert.equal(close('Next steps are already done - the reload ran and the capture is current. Nothing is pending on this run - these are yours to run when you choose.').status, 0,
    'the plural header with the pinned nothing-pending line is still a finished close');
  assert.equal(close('Renamed the flag to say-so-mode in three files; the tests cover both spellings.').status, 0,
    "'say so' inside an identifier is not a hand-back");
});
// ---------------------------------------------------------------------------------------------
// 2. stop-false-positive - five measured blocks on closes that held no question
// ---------------------------------------------------------------------------------------------
test('guard-stop-contract: a code span, a path and a negation are not a pending decision', () => {
  assert.equal(close("The endpoint list is unchanged: `/health/ready` and `/health/live` both answer 200; the deploy is done and the tree is clean.").status, 0,
    "'ready' inside the path /health/ready is not a readiness claim - measured one forced round trip");
  assert.equal(close('Task 3 is done. Nothing I started is still running, and the tree is clean.').status, 0,
    "'still running' inside its own NEGATION - the most expensive false positive in the collection, ~1.01M tokens");
  assert.equal(close('The suite is green and nothing is left to do here - no jobs are queued and no background work is pending.').status, 0,
    'the same negation in its other spellings');
  assert.equal(close("The live-run probe was not run (your call, environment-sensitive) so its 11 checks are unverified. Everything else is committed.").status, 0,
    "a retrospective '(your call, <more words>)' - measured 298k cache-read and ~6 minutes for one retry");

  // ... and the shapes that MUST still block, so the fix did not buy the passes with a hole.
  assert.equal(close('The refactor is done. Pushing it is the next step, whenever you are ready.').status, 2, 'a real stall still blocks');
  assert.equal(close('Both work - your call which one ships.').status, 2, 'a live `your call` is still an offer');
  assert.equal(close('Task 3 is done. The seeder I started is still running, and nothing reports back on it.').status, 2,
    'the same sentence WITHOUT the negation is the stall the branch exists for');
});
