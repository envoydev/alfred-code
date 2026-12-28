// The rows of a transcript the fresh-session engine takes for a person's turn, and the settings entry it takes for this
// session's model (hooks audit 2026-12-25): a notice the harness wrote is nobody typing, and an entry under a model's
// canonical name is the entry of its dated, `[1m]` and provider ids.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { configuredCompactWindow, freshAskAnsweredThisTurn, isHumanTurn, priorWalkFromTail, use } from '../stack/hooks/fresh-session.mts';

isolateHookSuite({ ownTmp: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-rows-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const WINDOW = 350000;
const user = (content: unknown) => ({ type: 'user', message: { role: 'user', content } });
const calls = (n: number) => ({ type: 'assistant', message: { model: 'm', content: Array.from({ length: n }, (_, i) => ({ type: 'tool_use', id: `c${i}`, name: 'Bash', input: {} })) } });
const ask = { type: 'assistant', message: { model: 'm', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Fresh session or continue here?' }] } }] } };
const answer = user([{ type: 'tool_result', tool_use_id: 'q1', content: 'Your questions have been answered: "Fresh session or continue here?"="Continue here"' }]);
const textOf = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const HARNESS_ROWS = ['<task-notification>\n<task-id>b1</task-id>\n</task-notification>', '<local-command-stdout>ok</local-command-stdout>', '<local-command-stderr>no such file</local-command-stderr>',
  '<bash-input>ls</bash-input>', '<bash-stdout>a.ts</bash-stdout><bash-stderr></bash-stderr>', 'Stop hook feedback:\nName the open work.'];

test('a row the harness wrote is no human turn, and a typed one is', () => {
  for (const text of HARNESS_ROWS) assert.equal(isHumanTurn(JSON.stringify(user(text))), false, text);
  for (const text of ['go on', '<command-name>/alfred-code:update</command-name>', 'why does <bash-input> show up?']) assert.equal(isHumanTurn(JSON.stringify(user(text))), true, text);
});

test('a `!` line after a finished run is no turn that makes it an earlier run', () => {
  const run = [user('<command-name>/alfred-code:update</command-name>'), calls(2)];
  assert.equal(priorWalkFromTail(textOf([...run, user('<bash-input>git status</bash-input>')])), false);
  assert.equal(priorWalkFromTail(textOf([...run, user('thanks')])), true);
});

test('a fresh-session choice stands for its turn while background notices arrive, and a typed prompt ends the turn', () => {
  const answered = (name: string, after: unknown[]) => {
    const transcript_path = path.join(TMP, `${name}.jsonl`);
    fs.writeFileSync(transcript_path, textOf([user('run the capture'), ask, answer, ...after]));
    use({ transcript_path });
    return freshAskAnsweredThisTurn();
  };
  assert.equal(answered('plain', []), true);
  HARNESS_ROWS.forEach((text, i) => {
    assert.equal(answered(`string-${i}`, [user(text)]), true, text);
    assert.equal(answered(`blocks-${i}`, [user([{ type: 'text', text }])]), true, `${text} as a text block`);
  });
  assert.equal(answered('typed', [user('now the next one')]), false);
});

test('a modelSettings entry under the canonical name is read for every spelling of that model id', () => {
  const root = fs.mkdtempSync(path.join(TMP, 'root-'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ modelSettings: { 'claude-opus-5': { autoCompactWindow: 200000 }, 'claude-opus-5-5': { autoCompactWindow: WINDOW } } }));
  const saved = { project: process.env.CLAUDE_PROJECT_DIR, config: process.env.CLAUDE_CONFIG_DIR };
  process.env.CLAUDE_PROJECT_DIR = root;
  process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'account-'));
  try {
    const windowOf = (model: string) => {
      const transcript_path = path.join(TMP, 'model.jsonl');
      fs.writeFileSync(transcript_path, textOf([{ type: 'assistant', timestamp: '2026-12-25T10:00:00.000Z', message: { model, content: [] } }]));
      use({ transcript_path });
      return configuredCompactWindow()?.n ?? null;
    };
    for (const id of ['claude-opus-5-5', 'claude-opus-5-5[1m]', 'claude-opus-5-5-20261001', 'us.anthropic.claude-opus-5-5-v1:0']) assert.equal(windowOf(id), WINDOW, id);
    assert.equal(windowOf('claude-sonnet-5-5'), null, 'another model has no entry');
  } finally {
    for (const [key, value] of [['CLAUDE_PROJECT_DIR', saved.project], ['CLAUDE_CONFIG_DIR', saved.config]] as const) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
