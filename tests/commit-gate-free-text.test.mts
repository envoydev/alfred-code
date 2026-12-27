// Free text typed into an ask is the user's word for a commit, a push, a merge or a deletion only where the question it
// answers asks about that act, or where the whole answer is a request for it. A picked option is judged as before.
// Through the hook's real entry, with the rows an answered ask writes. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-free-text-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0;
const lines = (count: number) => `${Array.from({ length: count }, (_, i) => `line ${i}`).join('\n')}\n`;

// a clone on 'develop' with one unpushed commit and a staged file of the given size
function repo(staged: number) {
  const base = fs.mkdtempSync(path.join(TMP, 'r-'));
  const dir = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')]);
  spawnSync('git', ['clone', '-q', path.join(base, 'remote.git'), dir]);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
  git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'develop'); git('push', '-q', '-u', 'origin', 'develop');
  git('push', '-q', 'origin', 'develop:feature/old'); git('fetch', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git('add', '-A'); git('commit', '-qm', 'second');
  fs.writeFileSync(path.join(dir, 'code.ts'), lines(staged));
  git('add', '-A');
  return { dir, head: () => git('rev-parse', 'HEAD').stdout.trim() };
}
const small = repo(3);
const large = repo(60);

interface Asked { question: string, header: string, options: string[], answer: string, multi?: boolean }
const ask = (question: string, answer: string, options: string[] = ['First', 'Second'], header = 'Choice', multi = false): Asked => ({ question, header, options, answer, multi });

// the rows one AskUserQuestion call writes: the call, then its result with the questions and the answers
function asked(questions: Asked[]): string[] {
  const input = { questions: questions.map((q) => ({ question: q.question, header: q.header, multiSelect: !!q.multi, options: q.options.map((label) => ({ label, description: 'one' })) })) };
  const answers = Object.fromEntries(questions.map((q) => [q.question, q.answer]));
  return [
    JSON.stringify({ type: 'assistant', timestamp: '2026-11-27T10:03:00Z', message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input }] } }),
    JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:04:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { ...input, answers } }),
  ];
}
const typed = (content: string) => JSON.stringify({ type: 'user', timestamp: '2026-11-27T10:02:00Z', message: { role: 'user', content } });

type Act = 'small' | 'large' | 'push';
function run(act: Act, rows: string[], word?: string, command?: string) {
  const r = act === 'small' ? small : large;
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, typed('look at the tree'), ...rows].join('\n')}\n`);
  const approvals = path.join(r.dir, '.alfred', 'state', 'approvals');
  fs.rmSync(approvals, { recursive: true, force: true });
  if (word !== undefined) {
    fs.mkdirSync(approvals, { recursive: true });
    fs.writeFileSync(path.join(approvals, `${act === 'push' ? 'PUSH' : 'COMMIT'}-GATE`), ['VERIFIED review-code', word.startsWith('answered: ') ? word : `authorized: "${word}"`,`head: ${r.head()}`,
      'spec: 9 files', 'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  }
  const out = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `free-${n}`, tool_name: 'Bash', tool_input: { command: command ?? (act === 'push' ? 'git push origin develop' : 'git commit -m x') }, cwd: r.dir, transcript_path: tp }),
    cwd: r.dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: r.dir } }));
  assert.ok(out.status === 0 || out.status === 2, String(out.stderr));
  return { passed: out.status === 0, said: String(out.stderr) };
}

// what each act rests on: a small commit reads the answer itself, a large one and a push a receipt that quotes it
const passes = (act: Act, questions: Asked[], words: string, command?: string) =>
  run(act, asked(questions), act === 'small' ? undefined : words, command);

const PROFILE = 'Full-stack developer, I commit and push every day';
const SCOPE = 'commit abc123 only';
const UNRELATED: Array<[string, Asked, string, Act[]]> = [
  ['a profile text', ask('What is your role here?', PROFILE), PROFILE, ['small', 'large', 'push']],
  ['a profile question that names the acts', ask('How do you commit and push your work?', PROFILE), PROFILE, ['small', 'large', 'push']],
  ['a scope text', ask('Which commits should the review read?', SCOPE, ['Last 3 commits', 'All commits'], 'Commits'), SCOPE, ['small', 'large']],
  ['a yes to something else', ask('Should I add the dark theme?', 'Yes'), 'Yes', ['small', 'large', 'push']],
  ['an ok to something else', ask('Should the notes move to docs?', 'ok'), 'ok', ['small', 'large', 'push']],
  ['a go to a question of nouns', ask('Are the commits squashed?', 'go'), 'go', ['small', 'large', 'push']],
  ['a sentence that only holds the word', ask('Which theme fits?', 'the dark one, I will commit it myself after lunch'), 'commit it', ['small', 'large']],
  ['a waiver-less note on a push', ask('Which port should the server use?', 'the one we push to in staging'), 'push', ['push']],
  ['a yes to a commit, for a push', ask('Commit the change?', 'yes'), 'yes', ['push']],
];
for (const [name, question, words, acts] of UNRELATED) {
  for (const act of acts) {
    test(`opens nothing: ${name}, ${act}`, () => { const got = passes(act, [question], words); assert.equal(got.passed, false, got.said); });
  }
}

const RELATED: Array<[string, Asked, string, Act[]]> = [
  ['yes but only the tests, to a commit ask', ask('Commit the change?', 'yes but only the tests'), 'yes but only the tests', ['small', 'large']],
  ['a picked option', ask('Tests pass. What next?', 'Commit locally', ['Commit locally', 'Hold']), 'Commit locally', ['small']],
  ['a picked push', ask('Tests pass. What next?', 'Commit and push', ['Commit and push', 'Hold']), 'answered: Commit and push', ['push']],
  ['a picked commit, as an answered line', ask('Tests pass. What next?', 'Commit locally', ['Commit locally', 'Hold']), 'answered: Commit locally', ['large']],  ['a yes to a commit ask', ask('Should I commit this?', 'yes'), 'yes', ['small', 'large']],
  ['a yes to a push ask', ask('Do you want me to push?', 'yes'), 'yes', ['push']],
  ['free words to a push header', ask('Next step for the branch?', 'go on, push', ['Hold', 'Wait'], 'Push'), 'go on, push', ['push']],
  ['free words where an option offers the act', ask('Tests pass. What next?', 'yes, commit it', ['Commit locally', 'Hold']), 'yes, commit it', ['small', 'large']],
  ['a whole request to another question', ask('Which theme fits?', 'commit it'), 'commit it', ['small', 'large']],
  ['a whole push request to another question', ask('Which theme fits?', 'yes, push it now'), 'yes, push it now', ['small', 'large', 'push']],
];
for (const [name, question, words, acts] of RELATED) {
  for (const act of acts) {
    test(`still opens: ${name}, ${act}`, () => { const got = passes(act, [question], words); assert.equal(got.passed, true, got.said); });
  }
}

// words typed where a pick goes are no pick, whether the receipt spells them as one or as a quote
test('typed words spelled as an answered: label open nothing', () => {
  const got = passes('large', [ask('What is your role here?', 'commit it for me, the developer')], 'answered: commit it for me, the developer');
  assert.equal(got.passed, false, got.said);
});
// the call holds the options where the result row does not
test('the options are read from the call where the result has none', () => {
  const rows = asked([ask('Which way?', 'yes please', ['Commit', 'Hold'])]);
  const result = JSON.parse(rows[1] as string);
  delete result.toolUseResult.questions;
  const got = run('small', [rows[0] as string, JSON.stringify(result)]);
  assert.equal(got.passed, true, got.said);
});

// four questions in one call: each answer is read with its own question
const four = (commit: string, profile: string): Asked[] => [
  ask('What is your role here?', profile),
  ask('Should I add the dark theme?', 'Yes'),
  ask('Which commits should the review read?', 'All commits', ['Last 3 commits', 'All commits'], 'Commits'),
  ask('Commit the change?', commit, ['Commit', 'Hold']),
];
for (const act of ['small', 'large'] as const) {
  test(`four questions: the commit answer opens, ${act}`, () => { const got = passes(act, four('yes', 'a developer'), 'yes'); assert.equal(got.passed, true, got.said); });
  test(`four questions: another answer opens nothing, ${act}`, () => { const got = passes(act, four('Hold', PROFILE), PROFILE); assert.equal(got.passed, false, got.said); });
}
test('four questions: a yes to the other three opens no push', () => {
  const got = passes('push', four('yes', PROFILE), PROFILE);
  assert.equal(got.passed, false, got.said);
});
test('a multi-select answer: typed words beside a picked option are judged by the question', () => {
  const got = passes('small', [ask('Which parts stay?', 'First, commit it later maybe', ['First', 'Second'], 'Parts', true)], 'commit it');
  assert.equal(got.passed, false, got.said);
});

// a deletion pushed to the remote: the question that asks for it is the one a yes answers
test('a yes to a deletion question opens the push that deletes', () => {
  const got = passes('push', [ask('Delete the remote branch feature/old?', 'yes')], 'yes', 'git push origin --delete feature/old');
  assert.equal(got.passed, true, got.said);
});
test('the same yes opens no other push', () => { assert.equal(passes('push', [ask('Delete the remote branch feature/old?', 'yes')], 'yes').passed, false); });

test('a yes to a merge question opens the merge, and no plain push', () => {
  const question = [ask('Merge the pull request?', 'yes')];
  const merge = passes('push', question, 'yes', 'gh pr merge 5 --merge');
  assert.equal(merge.passed, true, merge.said);
  assert.equal(passes('push', question, 'yes').passed, false);
});

test('the refusal of a quoted answer to another question says so', () => {
  assert.match(passes('large', [ask('What is your role here?', PROFILE)], PROFILE).said, /did not ask about this act/);
});
test('a typed message in chat is read as before', () => {
  const got = run('large', [typed('commit it')], 'commit it');
  assert.equal(got.passed, true, got.said);
});
