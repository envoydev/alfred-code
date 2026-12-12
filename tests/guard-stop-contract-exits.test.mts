// The stop contract's two exits that a fail-open catch could swallow: the prelude's stand-down (exit 0) and the scoring
// backstop's hold (exit 2). A runner whose process.exit throws - inProcess (hook-inprocess.mts), through
// shell-guards-command.mts runGuard - reaches the catch, so each exit stays outside its try. Each case runs the hook in
// this process and spawned, and the two answers agree.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { inProcess, spawned } from '../scripts/hook-inprocess.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const HOOK = 'guard-stop-contract.js';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-exits-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
const ROOT = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = ROOT;
// Each run gets its own log dir, so the Stop chain marker one run writes never decides the other's answer.
const envWith = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ...process.env, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...extra });

test('a hook switched off exits 0 in-process as it does spawned', async () => {
  const payload = { hook_event_name: 'Stop', session_id: 'off-1', last_assistant_message: 'The parser is fixed. Should I also refactor the lexer, or leave it for now?' };
  // switched on, the same close is held: the pass below is the stand-down's
  assert.strictEqual(spawned(HOOK, payload, { env: envWith() }).status, 2);
  const off = { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract' };
  const spawn = spawned(HOOK, payload, { env: envWith(off) });
  assert.deepStrictEqual(spawn, { status: 0, stdout: '', stderr: '' });
  assert.deepStrictEqual(await inProcess(HOOK, payload, { env: envWith(off) }), spawn);
});

test('the scoring backstop holds with exit 2 in-process as it does spawned', async () => {
  fs.mkdirSync(path.join(ROOT, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
  // A draft written to this session's scoring folder and a close with no Scored: line: the backstop owes the grade.
  const stop = (sessionId: string) => {
    const draft = path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring', sessionId, 'x', 'ab12cd34.draft.md');
    const rows = [{ type: 'user', message: { role: 'user', content: 'go' } },
      { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: draft, content: 'd' } }] } },
      { type: 'assistant', message: { id: 'c1', content: [{ type: 'text', text: 'done' }] } }];
    const transcript = path.join(TMP, `${sessionId}.jsonl`);
    fs.writeFileSync(transcript, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return { hook_event_name: 'Stop', session_id: sessionId, transcript_path: transcript, last_assistant_message: 'done' };
  };
  const scoring = { ALFRED_CODE_SCORING: '1' };
  const spawn = spawned(HOOK, stop('hold-spawned'), { env: envWith(scoring), cwd: ROOT });
  assert.strictEqual(spawn.status, 2);
  assert.match(spawn.stderr, /^Stop: this request owes a grade/);
  const inproc = await inProcess(HOOK, stop('hold-inprocess'), { env: envWith(scoring), cwd: ROOT });
  assert.strictEqual(inproc.status, 2);
  assert.match(inproc.stderr, /^Stop: this request owes a grade/);
});
