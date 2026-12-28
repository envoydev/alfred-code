// A receipt's `answered:` label is the user's consent only where an ask of THIS session was answered with it: a label no
// ask holds is the model's own text. Both gates, through the hook's real entry. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TRANSCRIPT_SCAN_MAX } from '../stack/hooks/guard-ungated-commit-constants.mts';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-answered-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0;
const typed = (text: string, at = '10:00:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: text } });
const asked = (label: string, at = '10:01:00') => JSON.stringify({ type: 'assistant', timestamp: `2026-11-27T${at}Z`, message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Go on?', options: [{ label }, { label: 'Hold' }] }] } }] } });
const answer = (label: string, source = 'user_temporary', at = '10:02:00') => JSON.stringify({ type: 'user', timestamp: `2026-11-27T${at}Z`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick(source), toolUseResult: { answers: { 'Go on?': label } } });
const parked = () => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:02:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', is_error: true, content: 'parked for the user' }] } });
const picked = (label: string, source = 'user_temporary') => [asked(label), answer(label, source)];
const compacted = [JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-11-27T10:03:00Z' }),
  JSON.stringify({ type: 'user', isCompactSummary: true, timestamp: '2026-11-27T10:03:01Z', message: { role: 'user', content: 'summary of the work' } })];

type Gate = 'commit' | 'push';
const LABEL = { commit: 'Commit now (Recommended)', push: 'Push now (Recommended)' } as const;

// a repo whose act is a large one (40-line files), a transcript, and a hand-written receipt naming `label`
function act(gate: Gate, rows: string[] | null, label: string = LABEL[gate], transcript?: (file: string) => void) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n'));
  git('add', '-A');
  if (gate === 'push') git('commit', '-qm', 'second');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  if (rows) fs.writeFileSync(tp, `${[REVIEW_ROW, ...rows].join('\n')}\n`);
  transcript?.(tp);
  const receipt = path.join(dir, '.alfred', 'state', 'approvals', gate === 'push' ? 'PUSH-GATE' : 'COMMIT-GATE');
  fs.mkdirSync(path.dirname(receipt), { recursive: true });
  fs.writeFileSync(receipt, ['VERIFIED review-code', `answered: ${label}`, `head: ${head}`, gate === 'push' ? 'spec: 1 commit' : 'spec: 1 files - a.txt',
    'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `answered-${n}`, tool_name: 'Bash', tool_input: { command: gate === 'push' ? 'git push' : 'git commit -m x' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}
const passes = (r: ReturnType<typeof act>) => assert.equal(r.status, 0, String(r.stderr));
const refused = (r: ReturnType<typeof act>) => {
  assert.equal(r.status, 2, `the act is held: ${r.stderr}`);
  const text = String(r.stderr);
  assert.match(text, /matches no ask answered in this session that could be read here/);
  assert.match(text, /ask again, or quote the user's typed words/);
};

for (const gate of ['commit', 'push'] as const) {
  test(`${gate}: a label with no ask at all is refused`, () => { refused(act(gate, [typed('go on')])); });
  test(`${gate}: a label beside only a mode ask is refused`, () => { refused(act(gate, picked('In this session (Recommended)'))); });
  test(`${gate}: the answered ask passes`, () => { passes(act(gate, picked(LABEL[gate]))); });
  test(`${gate}: a parked ask with no answer is refused`, () => { refused(act(gate, [asked(LABEL[gate]), parked()])); });
  // the pick is the run's own answer: the typed request stands, and the receipt quotes it instead
  test(`${gate}: a hook's pick is no answered: consent, the user's typed request before it or not`, () => {
    const got = act(gate, [typed(`${gate} it`), ...picked(LABEL[gate], 'hook')]);
    assert.equal(got.status, 2, String(got.stderr));
    assert.match(String(got.stderr), /was not a yes to this (commit|push) - ask again with an option that names the (commit|push), or quote the user's typed words/);
  });
  test(`${gate}: the ask before a compaction in the same file passes`, () => { passes(act(gate, [...picked(LABEL[gate]), ...compacted])); });
  test(`${gate}: a transcript that cannot be read is refused`, () => { refused(act(gate, null)); });
  test(`${gate}: a label carried over in a resume block from another session is refused`, () => {
    refused(act(gate, [typed(`Resume the work.\nanswered: ${LABEL[gate]}`)]));
  });
}
test('a transcript past the scan limit whose cut hides the ask is refused', () => {
  refused(act('commit', picked(LABEL.commit), LABEL.commit, (file) => {
    const filler = `${JSON.stringify({ type: 'system', content: 'x'.repeat(1024 * 1024) })}\n`;
    for (let size = 0; size <= TRANSCRIPT_SCAN_MAX; size += filler.length) fs.appendFileSync(file, filler);
  }));
});
test('a label with quote marks in it matches its own answered ask', () => {
  passes(act('commit', picked("Commit the user's fix (Recommended)"), "Commit the user's fix (Recommended)"));
});
