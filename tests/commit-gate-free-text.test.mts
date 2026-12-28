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
  ['the closed words, to a commit ask', ask('Commit the change?', 'yes, go ahead and commit it now'), 'yes, go ahead and commit it now', ['small', 'large']],
  ['a picked option', ask('Tests pass. What next?', 'Commit locally', ['Commit locally', 'Hold']), 'Commit locally', ['small']],
  ['a picked push', ask('Tests pass. What next?', 'Commit and push', ['Commit and push', 'Hold']), 'answered: Commit and push', ['push']],
  ['a picked commit, as an answered line', ask('Tests pass. What next?', 'Commit locally', ['Commit locally', 'Hold']), 'answered: Commit locally', ['large']],
  ['a yes to a commit ask', ask('Should I commit this?', 'yes'), 'yes', ['small', 'large']],
  ['a yes to a push ask', ask('Do you want me to push?', 'yes'), 'yes', ['push']],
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

// ---- a closed set of permission questions opens an act, and everything else does not ----

const shut = (name: string, question: Asked, acts: Act[], words = question.answer, command?: string) => {
  for (const act of acts) test(`closed: ${name}, ${act}`, () => { const got = passes(act, [question], words, command); assert.equal(got.passed, false, got.said); });
};
const open = (name: string, question: Asked, acts: Act[], words = question.answer, command?: string) => {
  for (const act of acts) test(`open: ${name}, ${act}`, () => { const got = passes(act, [question], words, command); assert.equal(got.passed, true, got.said); });
};

// 1: a question that only holds the word asks no permission
for (const text of ['Commit messages in English?', 'Should I add a commit button?', 'Should I push back on this review?',
  'Should we document commit and push rules?', 'Should the script commit and push?', 'Do you want to push it yourself?']) {
  shut(text, ask(text, 'yes'), ['small', 'large', 'push']);
}
// 2: a header never makes a question
shut('a header over a question of choice', ask('Which style fits?', 'yes', ['Short', 'Long'], 'Commit'), ['small', 'large']);
shut('a header over a plain question', ask('All good?', 'yes', ['Short', 'Long'], 'Commit'), ['small', 'large']);
shut('a header where the answer names the act', ask('Which way now?', 'yes, commit', ['Short', 'Long'], 'Commit'), ['small']);
shut('a commit header over a question about a message', ask('Do you need a commit message for this work?', 'yes', ['Short', 'Long'], 'Commit'), ['small', 'large']);
shut('a push header over a question about CI', ask('Is the CI green?', 'yes', ['Short', 'Long'], 'Push'), ['small', 'push']);
// 3: an option offers the act only beside holds
shut('an act beside another choice', ask('What next?', 'yes, run the audit', ['Commit now', 'Run the audit']), ['small', 'large'], 'yes');
open('an act beside a hold', ask('Next?', 'yes', ['Commit the 3 files', 'Hold']), ['small', 'large']);
// 4: each act of the command needs its own word
const DROP = 'git push origin --delete feature/old';
shut('a deletion yes, for a push', ask('Delete the remote branch feature/old?', 'yes'), ['push']);
shut('a push yes, for a deletion', ask('Push to origin?', 'yes'), ['push'], 'yes', DROP);
open('the same push question, for a push', ask('Push to origin?', 'yes'), ['push']);
shut('a deletion that names no branch', ask('Delete the remote branch?', 'yes'), ['push'], 'yes', DROP);
shut('a deletion that names another branch', ask('Delete the remote branch feature/new?', 'yes'), ['push'], 'yes', DROP);
shut('a deletion whose branch only the answer names', ask('Delete the remote branch?', 'yes, delete feature/old'), ['push'], 'yes, delete feature/old', DROP);
open('a deletion whose question names the branch', ask('Delete the remote branch feature/old?', 'yes, delete it'), ['push'], 'yes, delete it', DROP);
for (const both of [`${DROP}; git push origin develop`, 'git push origin develop :feature/old']) {
  shut(`a push yes alone for ${both}`, ask('Push to origin?', 'yes'), ['push'], 'yes', both);
  shut(`a deletion yes alone for ${both}`, ask('Delete the remote branch feature/old?', 'yes'), ['push'], 'yes', both);
  test(`open: both asked, ${both}`, () => {
    const got = passes('push', [ask('Delete the remote branch feature/old?', 'yes'), ask('Push to origin?', 'yes')], 'yes', both);
    assert.equal(got.passed, true, got.said);
  });
}
// 5: a whole answer opens the act it names, a commit or a push alone
shut('commit it, for a push', ask('Which theme fits?', 'commit it'), ['push']);
shut('delete it, for a deletion', ask('Which theme fits?', 'yes, delete feature/old'), ['push'], 'yes, delete feature/old', DROP);
shut('merge it, for a merge', ask('Which theme fits?', 'merge it'), ['push'], 'merge it', 'gh pr merge 5 --merge');
open('a whole push', ask('Which theme fits?', 'push it now'), ['small', 'push']);
for (const lone of ['commit', 'Commit and push']) shut(`a lone verb to a question of choice: ${lone}`, ask('Which command do you use most?', lone), ['small', 'large']);
for (const next of ['What next?', 'What should I do now?', 'What should I do first?']) open(`a lone verb to '${next}'`, ask(next, 'commit'), ['small', 'large']);
// 6: typed words that hang the act on a condition
for (const words of ['push it, but only after the tests', 'yes, but not now', 'Push it? I am not sure', 'push it once the build is green', 'yes, if the tests pass']) {
  shut(`a condition: ${words}`, ask('Push it?', words), ['small', 'large', 'push'], 'yes');
}
// 7: honest words
for (const text of ['Do you allow this commit?', 'Is it fine to commit now?', 'I will commit this now, fine?', 'Shall we land it?', 'OK to commit the changes?', 'May I commit the fix?']) {
  open(text, ask(text, 'yes'), ['small', 'large']);
}
for (const text of ['Do I have your OK for the push?', 'Release 3.29.0?', 'Want me to commit and push?']) open(text, ask(text, 'yes'), ['push']);
for (const words of ['looks good, commit and push', 'no, commit and push', 'ok, commit and push']) shut(`no word to a question of choice: ${words}`, ask('Which theme fits?', words), ['small', 'large']);
for (const words of ['just commit it', 'commit all changes', 'commit the fix', 'ok, commit it and push']) {
  open(`typed to another question: ${words}`, ask('Which theme fits?', words), ['small', 'large']);
}
test('a typed skip waives the review again', () => {
  const rows = asked([ask('Run the review now?', 'no, skip the review', ['Run it', 'Skip'])]);
  const approvals = path.join(large.dir, '.alfred', 'state', 'approvals');
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[typed('look at the tree'), ...rows].join('\n')}\n`);
  fs.rmSync(approvals, { recursive: true, force: true });
  fs.mkdirSync(approvals, { recursive: true });
  fs.writeFileSync(path.join(approvals, 'COMMIT-GATE'), 'WAIVED - "skip the review"\n');
  const out = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `free-${n}`, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: large.dir, transcript_path: tp }),
    cwd: large.dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: large.dir } }));
  assert.equal(out.status, 0, String(out.stderr));
});

// ---- a push or a merge question may name its branch, and the act then counts for that branch ----

for (const text of ['Push develop to origin?', 'Push branch develop to origin?', 'Push the develop branch?', 'Push develop?', 'Commit and push develop to origin?']) {
  open(text, ask(text, 'yes'), ['push']);
  shut(`${text} against another branch`, ask(text, 'yes'), ['push'], 'yes', 'git push origin develop:main');
}
open('a named branch, a push that names none', ask('Push develop to origin?', 'yes'), ['push'], 'yes', 'git push');
shut('every branch against one named', ask('Push develop to origin?', 'yes'), ['push'], 'yes', 'git push --all origin');
for (const text of ['Push main?', 'Push notifications?', 'Push messages to users?', 'Push back to origin?', 'Push rules to the team?', 'Push 3 harder?']) {
  shut(text, ask(text, 'yes'), ['push']);
}
shut('a whole answer that names no branch of this repository', ask('Which theme fits?', 'push harder'), ['push']);
shut('two branches, one asked', ask('Push develop to origin?', 'yes'), ['push'], 'yes', 'git push origin develop develop:other');
shut('a merge of branches, against a numbered pull request', ask('Merge develop into main?', 'yes'), ['push'], 'yes', 'gh pr merge 5 --merge');

// ---- round 3: the answer is a closed set, a clause before the question makes it none, and the word opens what is named ----

// 1: every word of a typed answer
for (const words of ['yes, tomorrow', 'yes, as soon as CI is green', 'yes, provided the tests pass', 'yes, but let me look first', 'yes, wait for Anna', 'yes, in English', 'yes but only the tests']) {
  shut(`a word outside the set: ${words}`, ask('Commit this?', words), ['small', 'large'], 'yes');
  shut(`a word outside the set: ${words}, push`, ask('Push it?', words), ['push'], 'yes');
}
for (const words of ['yes', 'go ahead', 'yes, commit it', 'sure, do it now']) open(`inside the set: ${words}`, ask('Commit this?', words), ['small'], words);
shut('a picked yes with a word outside the set', ask('Commit this?', 'Yes, after lunch', ['Yes, after lunch', 'No']), ['small'], 'Yes, after lunch');
// 3: the clause before the question
for (const text of ['What does the hook do here: commit and push?', 'Button label: publish?', 'When the tests pass - push?', 'If CI is green. Push?', 'Wait until Monday. Push?']) {
  shut(text, ask(text, 'yes'), ['small', 'push']);
}
open('a full sentence before the question', ask('The build is green. Push?', 'yes'), ['push']);
// 4: where an act goes
for (const text of ['Commit to memory?', 'Push notifications to users?', 'Push it to staging?', 'Publish on Friday?', 'Ship on Monday?', 'Publish to the team?']) {
  shut(text, ask(text, 'yes'), ['small', 'push']);
}
open('Commit to develop?', ask('Commit to develop?', 'yes'), ['small', 'large']);
for (const text of ['Publish 2 commits to origin/develop?', 'Publish to origin?', 'Ship it to origin/develop?', 'Push it to develop?', 'Push them to origin/develop?', 'Commit and push to origin?']) {
  open(text, ask(text, 'yes'), ['push']);
}
// 5: the word opens what the question names
const NAMED_PUSH = 'Push develop to origin?';
for (const command of ['git push upstream develop', 'git push https://example.com/x.git develop', 'git push --repo=upstream', 'git push origin develop && git push upstream develop',
  'git push --force origin develop', 'git push --force-with-lease origin develop', 'git push origin +develop', 'git push --mirror origin', 'git push --prune origin develop',
  'git push --all origin', 'git push origin develop --tags', 'git push --follow-tags origin develop', 'git switch feature/old && git push', 'git checkout feature/old && git push origin develop',
  'git reset --hard HEAD~1 && git push origin develop', 'git rebase feature/old && git push origin develop']) {
  shut(`beyond what is named: ${command}`, ask(NAMED_PUSH, 'yes'), ['push'], 'yes', command);
}
open('the named remote and branch', ask(NAMED_PUSH, 'yes'), ['push'], 'yes', 'git push origin develop');
open('force, asked', ask('Force push develop to origin?', 'yes'), ['push'], 'yes', 'git push --force-with-lease origin develop');
open('force, said', ask(NAMED_PUSH, 'yes, force push it'), ['push'], 'yes, force push it', 'git push --force origin develop');
open('all, asked', ask('Push all to origin?', 'yes'), ['push'], 'yes', 'git push --all origin');
open('tags, asked', ask('Push develop and the tags to origin?', 'yes'), ['push'], 'yes', 'git push --follow-tags origin develop');
// 6: a picked label that names its act is held to the named branch and remote
for (const [command, opens] of [['git push origin develop', true], ['git push upstream develop', false], ['git push origin develop:main', false]] as const) {
  test(`picked Push under '${NAMED_PUSH}', ${command}`, () => {
    const got = passes('push', [ask(NAMED_PUSH, 'Push', ['Push', 'Hold'])], 'answered: Push', command);
    assert.equal(got.passed, opens, got.said);
  });
}
test('picked Push under a question that names neither opens as before', () => {
  const got = passes('push', [ask('What next?', 'Push', ['Push', 'Hold'])], 'answered: Push', 'git push upstream develop');
  assert.equal(got.passed, true, got.said);
});
// 7: a numbered pull request
const MERGE = 'gh pr merge 5 --merge';
for (const text of ['Merge pull request 5?', 'Merge PR 5?', 'Merge PR #5 into main?', 'Merge #5 into main?']) open(text, ask(text, 'yes'), ['push'], 'yes', MERGE);
shut('another pull request', ask('Merge pull request 4?', 'yes'), ['push'], 'yes', MERGE);
shut('a number typed only in another answer', ask('Merge pull request 4?', 'yes, merge 5'), ['push'], 'yes, merge 5', MERGE);
open('a merge that names no branch and no number', ask('Merge the pull request?', 'yes'), ['push'], 'yes', MERGE);
test('the refusal of a numbered merge says to ask with the number', () => {
  assert.match(passes('push', [ask('Merge develop into main?', 'yes')], 'yes', MERGE).said, /pull request number/);
});

// ---- a picked label that names no act counts only where the question asks permission ----

const picks = (question: string, label: string, options: string[], acts: Act[], opens: boolean) => {
  for (const act of acts) {
    test(`picked ${label}, ${opens ? 'open' : 'closed'}: ${question}, ${act}`, () => {
      const got = passes(act, [ask(question, label, options)], `answered: ${label.replace(' (Recommended)', '')}`);
      assert.equal(got.passed, opens, got.said);
    });
  }
};
for (const question of ['Commit messages in English?', 'Should I add a commit button?', 'Which commits should the review read?']) {
  picks(question, 'Yes', ['Yes', 'No'], ['small', 'large'], false);
}
for (const label of ['Yes', 'OK', 'Go on', 'Do it (Recommended)']) picks('Should I push back on this review?', label, [label, 'No'], ['small', 'push'], false);
// which confirm words a pick takes is the pick reader's own rule, unchanged: 'Go on' is none, and 'OK' none for a small commit
for (const label of ['Yes', 'Do it (Recommended)']) picks('Commit the change?', label, [label, 'Hold'], ['small', 'large'], true);
picks('Commit the change?', 'OK', ['OK', 'Hold'], ['large'], true);
picks('Push develop to origin?', 'Yes', ['Yes', 'No'], ['push'], true);
picks('What next?', 'Commit locally', ['Commit locally', 'Run the audit'], ['small', 'large'], true);

// every commit, push and merge ask of the stack's own templates, read from the skill and command files
const ROOT = path.join(import.meta.dirname, '..');
const markdown = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? markdown(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
const filled = (text: string) => text.replace(/<; merge [^>]*(?:>[^>]*)*?- why>/g, '').replace(/<N files[^>]*>/g, '3 files - src/a.ts, src/b.ts')
  .replace(/<N>|<n>|<m>/g, '3').replace(/<sha>/g, 'abc123').replace(/<remote>/g, 'origin').replace(/<branch>/g, 'develop')
  .replace(/<commit set>|<the commit set>/g, '2 commits').replace(/<VERIFIED phrase>/g, 'Build green, tests 12/12').replace(/<[^>]*>/g, 'x');
const HOLD = /^\s*(?:hold|leave|no|not)\b/i;
const templates = [path.join(ROOT, 'stack'), path.join(ROOT, 'setup-plugin')].flatMap(markdown).flatMap((file) =>
  [...fs.readFileSync(file, 'utf8').matchAll(/^ *```ask\n([\s\S]*?)^ *```/gm)].map((block) => {
    const [question = '', ...rest] = (block[1] as string).split('\n').map((line) => line.trim()).filter(Boolean);
    const options = rest.flatMap((line) => { const label = /^- '(.*?)' - /.exec(line)?.[1]; return label ? [filled(label)] : []; });
    return { file: path.relative(ROOT, file), question: filled(question), options };
  }))
  .filter((t) => {
    const marked = t.options.find((label) => label.endsWith('(Recommended)')) || '';
    return t.options.some((label) => /^(?:commit|publish|push)\b/i.test(label)) && /^(?:commit|publish|push|hold|leave)\b/i.test(marked);
  });

test('the templates hold the stack\'s commit and push asks', () => { assert.ok(templates.length >= 10, String(templates.length)); });
for (const t of templates) {
  const push = /\bpush|\bpublish|not pushed/i.test([t.question, ...t.options].join(' '));
  const act: Act = push ? 'push' : 'small';
  const marked = t.options.find((label) => label.endsWith('(Recommended)')) as string;
  const bare = marked.replace(/ \(Recommended\)$/, '');
  test(`a template opens with yes: ${t.file}: ${t.question}`, () => {
    const got = passes(act, [ask(t.question, 'yes', t.options)], 'yes');
    assert.equal(got.passed, true, got.said);
  });
  test(`a template's marked pick: ${t.file}: ${t.question}`, () => {
    const got = passes(act, [ask(t.question, marked, t.options)], `answered: ${bare}`);
    assert.equal(got.passed, !HOLD.test(bare), got.said);
  });
}

// ---- the closing rows: a push flag the gate does not know, the answer's own words, a picked push, the refspec and the calls beside it ----

const CLOSING_PUSH = 'Push develop to origin?';
const pushing = (answer = 'yes') => ask(CLOSING_PUSH, answer);
for (const flag of ['--mirr', '--delet', '--force-w', '--al', '--prun', '--tag']) {
  shut(`a push flag the gate does not know: ${flag}`, pushing(), ['push'], 'yes', `git push ${flag} origin develop`);
}
for (const flag of ['-u', '--no-verify', '--porcelain']) open(`a push flag the gate knows: ${flag}`, pushing(), ['push'], 'yes', `git push ${flag} origin develop`);
for (const words of ['fix it, then commit', 'go ahead with the fix', 'yes, fix it', 'commit?', 'yes, delete all the changes', 'you can commit it']) {
  shut(`no request and more than a yes: ${words}`, ask('Commit this?', words), ['small', 'large']);
}
for (const words of ['yes, just the commit', 'yes, locally', 'push?', 'yes, origin']) shut(`no request and more than a yes: ${words}`, pushing(words), ['push']);
open('a whole request that names the branch and the remote', pushing('yes, push develop to origin'), ['push']);
test('a branch that is named like a word of no consent', () => {
  for (const r of [small, large]) spawnSync('git', ['-C', r.dir, 'branch', 'wait']);
  assert.equal(passes('push', [ask('Push wait to origin?', 'yes, wait')], 'yes, wait', 'git push origin wait').passed, false);
  const bare = passes('push', [ask('Push wait to origin?', 'yes')], 'yes', 'git push origin wait');
  assert.equal(bare.passed, true, bare.said);
});

const picking = ask(CLOSING_PUSH, 'Push', ['Push', 'Hold']);
open('a picked push of the named branch', picking, ['push'], 'answered: Push');
for (const flag of ['--force', '--tags', '--all', '--mirr']) shut(`a picked push with ${flag}`, picking, ['push'], 'answered: Push', `git push ${flag} origin develop`);

for (const command of ['git push origin develop:other', 'git push origin other:develop', 'git push origin develop refs/tags/v1', 'git tag v1 && git push origin develop', 'git branch -f x && git push origin develop']) {
  shut(`beside or behind the named push: ${command}`, pushing(), ['push'], 'yes', command);
}
for (const read of ['git rev-list --count HEAD', 'git ls-files', 'git describe --always', 'git ls-remote origin']) {
  open(`a plain read beside the push: ${read}`, pushing(), ['push'], 'yes', `${read} && git push origin develop`);
}
open('every branch, asked as push all', ask('Push all to origin?', 'yes'), ['push'], 'yes', 'git push --all origin');
shut('every branch, asked as all the changes', ask('Should I push all the changes to origin?', 'yes'), ['push'], 'yes', 'git push --all origin');

const PULL = 'gh pr merge 5 --merge';
for (const [flag, context] of [['--admin', 'It needs admin.'], ['--repo other/x', 'It lives in other/x.'], ['-R other/x', 'It lives in other/x.']] as const) {
  shut(`a merge with ${flag} the question does not name`, ask('Merge pull request 5?', 'yes'), ['push'], 'yes', `${PULL} ${flag}`);
  open(`a merge with ${flag} the question names`, ask(`${context} Merge pull request 5?`, 'yes'), ['push'], 'yes', `${PULL} ${flag}`);
}

// the remote of a push with none written is read for the branch as it is written, and where git cannot say, it is unknown
test('a branch with capitals sends to its own remote', () => {
  const git = (...a: string[]) => spawnSync('git', ['-C', large.dir, ...a], { encoding: 'utf8' });
  git('remote', 'add', 'upstream', large.dir); git('checkout', '-qb', 'Feature/Cased'); git('config', 'branch.Feature/Cased.remote', 'upstream');
  try {
    assert.equal(passes('push', [ask('Push to origin?', 'yes')], 'yes', 'git push').passed, false);
    const own = passes('push', [ask('Push to upstream?', 'yes')], 'yes', 'git push');
    assert.equal(own.passed, true, own.said);
  } finally { git('checkout', '-q', 'develop'); git('remote', 'remove', 'upstream'); }
});
test('a push whose remote git cannot say is held where the question names one', { skip: process.platform === 'win32' }, () => {
  const shim = fs.mkdtempSync(path.join(TMP, 'shim-'));
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase "$*" in *pushremote*) exit 3;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const before = process.env['PATH'];
  process.env['PATH'] = `${shim}${path.delimiter}${before}`;
  try {
    assert.equal(passes('push', [ask('Push to origin?', 'yes')], 'yes', 'git push').passed, false);
  } finally { process.env['PATH'] = before; }
});

// ---- a held push says what is missing, and the question it writes opens it ----

// The refusal of a picked 'Push' under a question that says too little, then the question it writes, asked to the letter.
function told(command: string, held: string, says: RegExp) {
  const first = passes('push', [ask(held, 'Push (Recommended)', ['Push (Recommended)', 'Hold'])], 'answered: Push (Recommended)', command);
  assert.equal(first.passed, false, first.said);
  assert.match(first.said, says);
  assert.match(first.said, /Asking the same question again is refused again; the user's own typed request/);
  return { question: /written as "([^"]+)"/.exec(first.said)?.[1], label: /and '([^']+ \(Recommended\))' first/.exec(first.said)?.[1], said: first.said };
}
function opens(command: string, question = '', label = '') {
  const got = passes('push', [ask(question, label, [label, 'Hold'])], `answered: ${label}`, command);
  assert.equal(got.passed, true, `${question} / ${label}: ${got.said}`);
}

const HELD: Array<[string, string, string, RegExp]> = [
  ['the forced push', 'git push --force origin develop', CLOSING_PUSH, /missing: the forced push\./],
  ['the tags', 'git push --follow-tags origin develop', CLOSING_PUSH, /missing: the tags\./],
  ['the tags alone', 'git push --tags origin', CLOSING_PUSH, /missing: the tags/],
  ['every branch', 'git push --all origin', CLOSING_PUSH, /missing: 'push all branches'/],
  ['the branch', 'git push origin side', CLOSING_PUSH, /missing: the branch or the remote it goes to\./],
  ['admin', 'gh pr merge 5 --merge --admin', 'Merge pull request 5?', /missing: 'admin'/],
  ['the repository', 'gh pr merge 5 --merge --repo other/x', 'Merge pull request 5?', /missing: the repository 'other\/x'/],
  ['two of them', 'git push --force --tags origin develop', CLOSING_PUSH, /missing: the forced push; the tags/],
];
// a local branch beside develop, for a push the question does not name
for (const r of [small, large]) spawnSync('git', ['-C', r.dir, 'branch', 'side']);
for (const [name, command, held, says] of HELD) {
  test(`a held push names ${name}, and its question opens it`, () => {
    const { question, label } = told(command, held, says);
    opens(command, question, label);
  });
}
test('a held push asks for a flag written in full, and the question opens the push written so', () => {
  const { question, label } = told('git push --force-w origin develop', CLOSING_PUSH, /missing: the flag --force-w, which the gate does not read\b.*Write the flag in full/);
  opens('git push --force-with-lease origin develop', question, label);
});
test('a held push asks to be sent alone, and the question opens it alone', () => {
  const { question, label } = told('git tag v2 && git push origin develop', CLOSING_PUSH, /another git call runs beside the push \(git tag\).*send the push alone/);
  opens('git push origin develop', question, label);
});
for (const [name, command, says] of [
  ['a refspec with two sides', 'git push origin develop:other', /two sides \(develop:other\), which no question opens: push the branch under its own name, or ask the user for a typed message/],
  ['a mirror', 'git push --mirror origin', /--mirror and --prune delete branches they do not name, which no question opens/],
] as const) {
  test(`a held push says no question opens ${name}`, () => {
    const { question } = told(command, CLOSING_PUSH, says);
    assert.equal(question, undefined);
  });
}
test('a typed yes held for a deletion names the branch, and its question opens it', () => {
  const command = 'git push origin --delete feature/old';
  const got = passes('push', [ask(CLOSING_PUSH, 'yes')], 'yes', command);
  assert.equal(got.passed, false, got.said);
  assert.match(got.said, /missing: the branch the deletion removes \(feature\/old\)/);
  opens(command, /written as "([^"]+)"/.exec(got.said)?.[1], /and '([^']+ \(Recommended\))' first/.exec(got.said)?.[1]);
});
test('a typed yes held for the tags says the same', () => {
  const got = passes('push', [ask(CLOSING_PUSH, 'yes')], 'yes', 'git push --follow-tags origin develop');
  assert.equal(got.passed, false);
  assert.match(got.said, /did not ask about this act - missing: the tags\..*written as "Push develop to origin with the tags\?"/);
});
test('a two-sided refspec with no consent at all is refused', () => {
  spawnSync('git', ['-C', small.dir, 'tag', 'v1']);
  spawnSync('git', ['-C', large.dir, 'tag', 'v1']);
  const got = run('push', [], undefined, 'git push origin v1:refs/tags/v1');
  assert.equal(got.passed, false, got.said);
});
test("the user's typed request in the chat opens a forced and a two-sided push", () => {
  for (const command of ['git push --force origin develop', 'git push origin develop:other']) {
    const got = run('push', [typed('push it')], 'push it', command);
    assert.equal(got.passed, true, `${command}: ${got.said}`);
  }
});
test('a picked no is told to ask nothing again', () => {
  const got = passes('push', [ask(CLOSING_PUSH, 'Hold', ['Push', 'Hold'])], 'answered: Hold');
  assert.equal(got.passed, false);
  assert.doesNotMatch(got.said, /written as|Asking the same question again/);
});

// ---- a pick opens a deletion on a remote only where the words say delete or remove and name each branch it removes ----

const DROPS = ['git push origin --delete feature/old', 'git push origin -d feature/old', 'git push origin :feature/old', 'git push origin develop :feature/old',
  'git push --prune origin develop', 'git push --mirror origin'];
const chosen = (question: string, label: string) => ask(question, label, [label, 'Hold']);
for (const command of DROPS) {
  for (const [question, label] of [[CLOSING_PUSH, 'Push'], [CLOSING_PUSH, 'Yes'], ['Commit and push?', 'Commit and push'], [CLOSING_PUSH, 'Commit'], ['Merge pull request 5?', 'Merge']] as const) {
    test(`closed: a picked ${label} under '${question}' opens no ${command}`, () => {
      const got = passes('push', [chosen(question, label)], `answered: ${label}`, command);
      assert.equal(got.passed, false, got.said);
    });
  }
}
const GONE = 'git push origin --delete feature/old';
const TWO = 'git push origin --delete feature/old side';
// a picked 'Yes' under a deletion question is no push yes to the pick reader, before this rule as after it
for (const label of ['Push']) {
  for (const question of ['Delete the merged branch feature/old on origin?', 'Delete feature/old on origin?', 'feature/old is merged. Remove the branch feature/old?']) {
    open(`a deletion its question names: ${question} ${label}`, chosen(question, label), ['push'], `answered: ${label}`, GONE);
  }
  shut(`a deletion of another branch than the question names: ${label}`, chosen('Delete feature/new on origin?', label), ['push'], `answered: ${label}`, GONE);
  shut(`two deletions with one named: ${label}`, chosen('Delete feature/old on origin?', label), ['push'], `answered: ${label}`, TWO);
  shut(`a branch named without the word: ${label}`, chosen('Push feature/old to origin?', label), ['push'], `answered: ${label}`, GONE);
  shut(`a deletion the question denies: ${label}`, chosen('Push, and do not delete feature/old?', label), ['push'], `answered: ${label}`, GONE);
}
open('two deletions, both named', chosen('Delete the branch feature/old and side?', 'Push'), ['push'], 'answered: Push', TWO);
for (const no of ['Keep', 'Do not delete']) {
  shut(`a push picked beside a deletion answered ${no}`, chosen(CLOSING_PUSH, 'Push'), ['push'], 'answered: Push', GONE);
  test(`closed: the deletion answered ${no}, the push beside it picked`, () => {
    const got = passes('push', [ask('Delete feature/old on origin?', no, ['Delete', no]), chosen(CLOSING_PUSH, 'Push')], 'answered: Push', `git push origin develop :feature/old`);
    assert.equal(got.passed, false, got.said);
  });
}
test('a typed deletion in the chat still opens it', () => {
  const got = run('push', [typed('delete the remote branch feature/old')], 'delete the remote branch feature/old', GONE);
  assert.equal(got.passed, true, got.said);
});
test('a held deletion writes the question that opens it', () => {
  const { question, label } = told(GONE, CLOSING_PUSH, /missing: the branch the deletion removes \(feature\/old\)/);
  assert.equal(question, 'Delete feature/old on origin?');
  opens(GONE, question, label);
});
