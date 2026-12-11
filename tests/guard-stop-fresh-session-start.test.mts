// guard-stop-fresh suite, part 'session-start' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import { runIn, transcript, assistantRow, logEnv, ctxOf, type Row, type Env } from './guard-stop-fresh-fixture.mts';

// ---------------------------------------------------------------------------------------------
// 8. fresh-session-abandoned-run - a typed-then-abandoned slash command is not a finished run
// ---------------------------------------------------------------------------------------------
test('guard-fresh-session-start: an abandoned or double-submitted run is not a PRIOR run', () => {
  // Measured (AUDIT/_tools/dupslash.js): 7 of 115 sessions re-submitted an orchestration command
  // before any assistant turn. Worst case: a fresh post-`/clear` build resume was told to start a
  // fresh session, the user rejected it and quit - 0 of 2 tasks landed, 100% of 86.7k tokens wasted.
  const FLOOR = { cache_creation_input_tokens: 20000 };
  const COLD = { cache_read_input_tokens: 60000 };
  const userRow = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const cmd = (name: string) => userRow(`<command-name>/${name}</command-name>`);
  // A prior run counts once it WORKED - two tool calls (audit 2026-10-20 C13, 5e550115).
  const callRow = (id: string, usage: Row) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }], usage } });
  const result = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } });
  const worked = (id: string, usage: Row) => [callRow(`${id}-c1`, usage), result(), callRow(`${id}-c2`, usage), result()];
  // The slash route is UserPromptExpansion (2.1.5 M14): the typed command arrives by name.
  const slash = (tp: string, skill?: string) => {
    const name = skill || 'task-solve';
    const r = runIn('guard-fresh-session-start.js',
      { hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: name, command_args: '', prompt: `/${name}`, transcript_path: tp },
      { env: logEnv() });
    assert.equal(r.status, 0, 'the slash route never denies');
    // the mode banner every typed task-* command carries (2026-10-15) is no offer
    return (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '').replace(/(?:^|\n\n)Open your reply to this command with these two lines[\s\S]*$/, '');
  };

  assert.equal(slash(transcript('ab-dup', [
    cmd('alfred-code:init'), cmd('alfred-code:update'),
  ]), 'alfred-code:update'), '', 'two commands 4s apart with NO assistant turn between them is one abandoned run');
  assert.equal(slash(transcript('ab-resume', [
    cmd('task-solve'), userRow('resume the build cycle, steps 1-3 are stamped'),
  ])), '', "a re-typed run the model never answered is not a run this session already made");

  // ... and the measured chain the trigger exists for still fires: a run, an ANSWER, then a second run.
  assert.match(slash(transcript('ab-real', [
    cmd('capture-awareness'),
    ...worked('r1', FLOOR),
    assistantRow('r1', 'Captured the architecture doc.', FLOOR),
    userRow('now run the task cycle'),
    assistantRow('r2', 'ok', COLD),
    cmd('task-solve'),
  ])), /ALREADY run one/i, 'a finished prior run, with the model\'s own turn in between, is still the measured chain');

  // `init` is the guided install and, after its restart, the bootstrap (setup merged into it on 2026-10-17); update
  // is a multi-phase run too - both take the offer.
  for (const walk of ['alfred-code:init', 'alfred-code:update'])
    assert.match(slash(transcript(`ab-${walk.split(':')[1]}`, [
      cmd('capture-awareness'),
      ...worked('i1', FLOOR),
      assistantRow('i1', 'Captured the architecture doc.', FLOOR),
      userRow('now install the stack'),
      assistantRow('i2', 'ok', COLD),
      cmd(walk),
    ]), walk), /ALREADY run one/i, `${walk} is a guided walk`);
});
// ---------------------------------------------------------------------------------------------
// 9 + 10. communication-reminder: the verbatim re-ask, and the two Stop hooks no longer contradict
// ---------------------------------------------------------------------------------------------
const promptSubmit = (prompt: string, tp: string, env?: Env) => {
  const r = runIn('communication-reminder.js', { hook_event_name: 'UserPromptSubmit', prompt, transcript_path: tp }, { env: env || logEnv() });
  assert.equal(r.status, 0, 'UserPromptSubmit never denies - a denial erases the prompt');
  return ctxOf(r);
};
test('communication-reminder: a verbatim-repeated prompt is an ambiguity signal, not a re-answer', () => {
  // Measured in three sessions of one day: the user re-sent an identical question 2-3 times,
  // escalating /model and /effort between them, before the model asked what was meant.
  const q = 'do we need to update claude file according to alfred code?';
  const again = transcript('vr-again', [
    { type: 'user', message: { role: 'user', content: q } },
    assistantRow('v1', 'Here is a long answer about the file.'),
  ]);
  assert.match(promptSubmit(q, again), /VERBATIM RE-ASK[\s\S]*Ask ONE AskUserQuestion about the goal/,
    'the FIRST repeat is the signal - the measured sessions took three');
  // the prompt row is already on disk when UserPromptSubmit fires, so the current turn must not
  // read as its own repeat
  const onDisk = transcript('vr-ondisk', [
    { type: 'user', message: { role: 'user', content: 'something else entirely, at length' } },
    assistantRow('v2', 'answered'),
    { type: 'user', message: { role: 'user', content: q } },
  ]);
  assert.doesNotMatch(promptSubmit(q, onDisk), /VERBATIM RE-ASK/, 'a prompt seeing itself on disk is not a repeat');
  const different = transcript('vr-diff', [
    { type: 'user', message: { role: 'user', content: 'what does the docs hook actually gate?' } },
    assistantRow('v3', 'answered'),
  ]);
  assert.doesNotMatch(promptSubmit(q, different), /VERBATIM RE-ASK/, 'a different question is an ordinary turn');
  const short = transcript('vr-short', [
    { type: 'user', message: { role: 'user', content: 'continue' } },
    assistantRow('v4', 'ok'),
  ]);
  assert.doesNotMatch(promptSubmit('continue', short), /VERBATIM RE-ASK/, "a repeated 'continue' is pacing, not ambiguity");
});
