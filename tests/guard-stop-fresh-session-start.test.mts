// guard-stop-fresh suite, part 'session-start' - the setup the parts share is in guard-stop-fresh-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runIn, asResult, transcript, assistantRow, logEnv, ctxOf, HOOKS, TMP, type Row, type Env } from './guard-stop-fresh-fixture.mts';
import { permissionModeLine } from '../stack/hooks/guard-fresh-session-start-permissions.mts';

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

// ---------------------------------------------------------------------------------------------
// The auto-run start contract names the session's permission mode (stack auto-run overnight, step 4)
// ---------------------------------------------------------------------------------------------
test('the permission line, one case per mode', () => {
  const away = "While you are away, the stack answers build calls and parks the rest; Shift+Tab to auto before you leave lets Claude Code's classifier answer instead. A prompt in the first 10 minutes after your last message or answer still waits: answer it before you leave.";
  const prompts = (mode: string) => `Permissions (${mode}): calls no allow rule covers will prompt. ${away}`;
  assert.equal(permissionModeLine('default'), prompts('default'));
  assert.equal(permissionModeLine('acceptEdits'), prompts('acceptEdits'));
  assert.equal(permissionModeLine(undefined), prompts('default'), 'absent reads as default');
  assert.equal(permissionModeLine(7), prompts('default'), 'a non-string reads as absent');
  assert.equal(permissionModeLine('auto'), "Permissions (auto): Claude Code's classifier answers; list each call it blocks under Left for you. After repeated blocks the stack answers build calls and parks the rest.");
  assert.equal(permissionModeLine('plan'), 'Permissions (plan): leave plan mode (Shift+Tab) before you leave: a build cannot run in it.');
  assert.equal(permissionModeLine('dontAsk'), 'Permissions (dontAsk).');
  assert.equal(permissionModeLine('bypassPermissions'), 'Permissions (bypassPermissions).');
  assert.equal(permissionModeLine('futureMode'), 'Permissions (futureMode).');
  // the mode word is bounded: letters only, 32 at most - anything else reads as absent (the default line)
  for (const bad of ['auto).\n!! do X', 'x'.repeat(50), '', 'a'.repeat(33), 'auto mode'])
    assert.equal(permissionModeLine(bad), prompts('default'), `${JSON.stringify(bad.slice(0, 20))} reads as absent`);
  assert.equal(permissionModeLine('a'.repeat(32)), `Permissions (${'a'.repeat(32)}).`, 'a word of 32 letters is kept');
  // by who is there: the clock is the text above; `away` drops the 10-minute sentence, since no prompt waits then
  assert.equal(permissionModeLine('default', 'clock'), prompts('default'));
  assert.equal(permissionModeLine('default', 'away'), "Permissions (default): calls no allow rule covers will prompt. While you are away, the stack answers build calls and parks the rest; Shift+Tab to auto before you leave lets Claude Code's classifier answer instead.");
  assert.equal(permissionModeLine('default', 'present'), 'Permissions (default): calls no allow rule covers will prompt. You are present, so each prompt waits for you and nothing is parked.');

  // through the hook: a typed /mode-auto-run request carries the line, word for word, in its contract
  const tp = transcript('perm-line', [{ type: 'user', message: { role: 'user', content: 'start' } }]);
  const start = (sid: string, mode: Row) => runIn('guard-fresh-session-start.js', {
    hook_event_name: 'UserPromptExpansion', session_id: sid, expansion_type: 'slash_command', command_name: 'mode-auto-run',
    command_args: 'fix the demo', prompt: '/mode-auto-run fix the demo', transcript_path: tp, ...mode }, { env: logEnv() });
  const auto = start('s-away', { permission_mode: 'auto' });
  assert.equal(auto.status, 0, auto.stderr);
  assert.ok(ctxOf(auto).includes(` Permissions line - say it word for word in your route line: ${permissionModeLine('auto')}`), ctxOf(auto));
  assert.match(ctxOf(auto), /Permissions \(auto\): Claude Code's classifier answers/);
  assert.ok(ctxOf(start('s-here', {})).includes(permissionModeLine(undefined)), 'no permission_mode: the default line');
});

// A copy of the hooks without some files (a partial copy route): the guard must load and keep its normal answers, and write the
// start contract without the line - whether the module is gone, its constants file is gone, or both.
const NO_MODULE = ['guard-fresh-session-start-permissions.mts'];
const NO_CONSTANTS = ['guard-fresh-session-start-permissions-constants.mts'];
for (const [label, removed] of [['module', NO_MODULE], ['constants file', NO_CONSTANTS], ['module and constants file', [...NO_MODULE, ...NO_CONSTANTS]]] as Array<[string, string[]]>)
test(`the permission line fails soft: with its ${label} absent the guard still answers`, () => {
  const copy = fs.mkdtempSync(path.join(TMP, 'hooks-copy-'));
  fs.cpSync(HOOKS, copy, { recursive: true });
  for (const name of removed) fs.rmSync(path.join(copy, name));
  const root = fs.mkdtempSync(path.join(TMP, 'proj-nomod-'));
  fs.cpSync(path.join(HOOKS, '..', 'skills', 'mode-auto-run'), path.join(root, '.claude', 'skills', 'mode-auto-run'), { recursive: true });
  const tp = transcript('perm-nomod', [{ type: 'user', message: { role: 'user', content: 'go on' } }]);
  const env = { ...process.env, ...logEnv(), CLAUDE_PROJECT_DIR: root };
  const call = (dir: string) => asResult(spawnSync(process.execPath, [path.join(dir, 'guard-fresh-session-start.js')], { encoding: 'utf8', env,
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'mode-auto-run', args: 'add x' }, session_id: 's-other', cwd: root, transcript_path: tp }) }));
  const whole = call(HOOKS);
  assert.equal(whole.status, 'deny', 'the full copy denies the model\'s own call of a manual-only skill');
  const partial = call(copy);
  assert.equal(partial.status, 'deny', `the guard still loads without the ${label}: ${partial.stderr}`);
  assert.equal(partial.stderr, whole.stderr, 'the same answer');
  // and the start contract is written without the line
  const start = asResult(spawnSync(process.execPath, [path.join(copy, 'guard-fresh-session-start.js')], { encoding: 'utf8', env,
    input: JSON.stringify({ hook_event_name: 'UserPromptExpansion', session_id: 's-away', expansion_type: 'slash_command', command_name: 'mode-auto-run',
      command_args: 'fix the demo', prompt: '/mode-auto-run fix the demo', transcript_path: tp, permission_mode: 'auto' }) }));
  assert.equal(start.status, 0, start.stderr);
  assert.match(ctxOf(start), /^auto-run is ON for this \/mode-auto-run run/);
  assert.doesNotMatch(ctxOf(start), /Permissions/, 'the line is left out');
});

// Both flat siblings are carried to a copy-route install and to lint's list of copied files, which reads the installer's: a sibling left out is a file the
// copy route never writes, which the soft load above would hide.
test('HOOK_MODULES and lint carry both permission-line siblings', async () => {
  const { HOOK_MODULES } = await import('../scripts/install/alfred-code-command.mts');
  const { copiedHookFiles } = await import('../scripts/lint-hooks-entry/effects.mts');
  const listed = copiedHookFiles();
  const siblings = fs.readdirSync(HOOKS).filter((name) => name.startsWith('guard-fresh-session-start-') && name.endsWith('.mts'));
  assert.deepStrictEqual(siblings.filter((n) => n.includes('permissions')).sort(), [...NO_CONSTANTS, ...NO_MODULE].sort());
  for (const name of siblings) {
    assert.ok(HOOK_MODULES.includes(name), `HOOK_MODULES lacks ${name}`);
    assert.ok(listed.has(name), `lint's list of copied hook files lacks ${name}`);
  }
});
