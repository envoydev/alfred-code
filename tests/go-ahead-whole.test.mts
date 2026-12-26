// Which words lift a typed stop and open a held plan, and which take a plan's approval back (branch re-review, rules E and
// F). The two readers alone, one table per rule. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { liftsHold, liftsStop, takenBack } from '../stack/hooks/auto-approval-words.mts';

const lifting = (rows: string[]) => rows.filter((text) => liftsHold(text));
const still = (rows: string[]) => rows.filter((text) => !liftsHold(text));

test('rule E: only a message that is a go-ahead as a whole lifts a stop', () => {
  assert.deepStrictEqual(still(['go on', 'continue', 'ok go on', 'ok, go on', 'go ahead', 'carry on', 'please continue', 'resume', 'proceed', 'ok, proceed',
    'continue with the docs', 'go on with the import page', 'go ahead with the plan', 'yes, build the plan', 'build it', 'build', 'go', 'looks good, go ahead',
    'go ahead and build it', 'yes please continue', 'thanks, carry on', "don't stop", 'do not stop now', "let's continue", 'continue please.']), []);
  assert.deepStrictEqual(lifting(['not now, continue tomorrow', 'continue tomorrow', 'resume tomorrow', 'go on tomorrow', 'go ahead and stop', 'go on, then stop',
    'implement it later', 'start it tomorrow', 'then go, I am done', 'do not stop the dev server', "don't stop the watcher", 'go on holiday', 'do not continue',
    "don't go on", 'continue later', 'can you go on?', 'continue when I am back', 'I will go on myself', 'I will continue tomorrow', 'we continue tomorrow',
    'go ahead when CI is green', 'proceed only after I say so', 'proceed when I am back', 'continue tonight', 'go ahead after lunch', 'start the dev server',
    'build it yourself', 'now go home', 'yes', 'ok', 'thanks', 'now fix the footer', 'I am not ready to continue', 'the tests continue, but you stay put',
    'and start this tomorrow', 'continue, but do not touch the import page', 'go ahead, but wait before you dispatch', 'do not go ahead',
    'should you continue?', 'how is it going?', 'can you make the button blue']), []);
});

// J9: a typed stop is lifted by the LAST clause; a held plan keeps rule E's every clause.
test('J9: a restart after a stop lifts it where its last clause is a go-ahead', () => {
  const restarts = ['I am back, go on', "I'm back, continue", 'sorry, go on', 'fixed it, go on', 'never mind, go on', 'stop. never mind, go on', 'keep going',
    'keep on', 'ok, keep on going', 'resume the run', 'continue the run', 'continue where you left off', 'go on, no need to wait', 'go on, thanks', "don't stop", 'I am back - go on'];
  assert.deepStrictEqual(restarts.filter((text) => !liftsStop(text)), []);
  assert.deepStrictEqual(['go on, then stop', 'stop, keep going', 'never mind, go on, but wait', 'keep going tomorrow', 'go on when CI is green', 'continue later, sorry',
    'is it done? go on', 'keep going?', 'never mind', 'no need to wait for CI, fix the footer', 'go on, but fix the footer first', 'keep the old name',
    'do not stop the dev server, go on', 'thanks', 'sorry', 'do not go on'].filter((text) => liftsStop(text)), []);
  assert.deepStrictEqual(lifting(['I am back, go on', 'sorry, go on', 'fixed it, go on', 'never mind, go on']), []);
});

// J9b: a closed list of restarts, read for a stop only.
test('J9b: a listed restart as the last clause lifts a stop and opens no held plan', () => {
  const restarts = ['pick it up again', 'pick it up where you left off', 'back to work', 'get back to work', 'ok go for it', 'go on from there', 'please go ahead and finish',
    'start again', 'start over', 'do task 4 next', 'do the next task', 'sorry, back to work', 'never mind, start over', 'start again, thanks'];
  assert.deepStrictEqual(restarts.filter((text) => !liftsStop(text)), []);
  assert.deepStrictEqual(lifting(restarts), []);
  assert.deepStrictEqual(['back to work tomorrow', "don't go for it", 'do not start over', 'start again?', 'stop, back to work', 'start over when CI is green',
    'go for lunch', 'start again with the header', 'do task four next', 'back to work, but fix the footer first'].filter((text) => liftsStop(text)), []);
});

const kinds = (rows: string[], kind: string) => rows.filter((text) => takenBack(text, 'billing') !== kind);

test('rule F: never mind takes nothing back only for a small named thing', () => {
  assert.deepStrictEqual(kinds(['never mind', 'nevermind', 'never mind, I will do it myself', 'never mind the billing export', 'never mind the export',
    'never mind that', 'never mind it', 'never mind all that', 'never mind this whole thing', 'never mind the feature', 'never mind the task',
    'never mind the tasks', 'never mind the run', 'never mind everything', 'never mind for now', 'never mind, thanks', 'ok never mind then',
    'never mind about the seats', 'never mind the implementation', 'never mind the work', 'never mind building it'], 'stop'), []);
  assert.deepStrictEqual(kinds(['never mind the lint', 'never mind the lint warning', 'never mind that warning', 'never mind the typo', 'never mind the colour',
    'never mind about the comment', 'never mind the test', 'never mind the log line', 'never mind the formatting', 'never mind the typo, go on'], ''), []);
});

test('rule F: a question behind wait or hold on holds nothing only where it opens with a question word', () => {
  assert.deepStrictEqual(kinds(['wait, what does task 3 delete?', 'hold on, what does task 3 delete?', 'wait, why?', 'wait. what is in task 3?',
    'wait what is in task 3?', 'wait, wait, what is in task 3?', 'hold on, how long is task 2?', 'wait, which table does it touch?',
    'wait, where does the export go?', 'wait, when does it run?', 'what does the plan say about quotes?', 'how is it going?', 'did you read the plan?'], ''), []);
  assert.deepStrictEqual(kinds(['wait, did I say yes?', 'wait, is that what I approved?', 'hold on, is it ok if I look first?', 'wait, is this the right plan?',
    'wait, does the plan cover refunds?', 'hold on, are we sure?', 'wait, has it started already?', 'hang on, is it safe to start?', 'wait, can we talk about task 3?'], 'stop'), []);
});
