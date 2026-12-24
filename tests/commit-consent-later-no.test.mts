// A later no of the user beats an earlier yes, and a later yes beats it again: on a push, on a pull request the message
// refused, and as the words given with a rejected call. Through the hook's real entry. Synthetic data only.
import test from 'node:test';
import { isolateHookSuite, legacyBlock, userPick, REVIEW_ROW } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
isolateHookSuite();

const GUARD = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-consent-later-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// a feature branch one commit ahead of its remote, with a small file staged on top
const dir = path.join(TMP, 'repo');
spawnSync('git', ['init', '-q', '--bare', path.join(TMP, 'remote.git')]);
spawnSync('git', ['clone', '-q', path.join(TMP, 'remote.git'), dir]);
const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
git('remote', 'set-url', '--push', 'origin', path.join(TMP, 'remote.git'));
fs.writeFileSync(path.join(dir, 'seed.txt'), 'seed\n');
git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
git('checkout', '-q', '-b', 'feat/x'); git('push', '-q', '-u', 'origin', 'feat/x');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
git('add', '-A'); git('commit', '-qm', 'second');
fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n');
git('add', 'b.txt');

let n = 0;
let clock = Date.parse('2026-11-27T10:00:00Z');
const stamp = () => new Date(clock += 60000).toISOString();
const typed = (text: string) => () => [{ type: 'user', timestamp: stamp(), message: { role: 'user', content: text } }];
const picked = (question: string, label: string) => () => [
  { type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id: `q${n}`, name: 'AskUserQuestion', input: { questions: [{ question, options: [{ label }, { label: 'Hold' }] }] } }] } },
  { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `q${n}`, content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers: { [question]: label } } },
];
const rejected = (words: string) => () => [
  { type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id: `r${n}`, name: 'Bash', input: { command: 'git commit -m x' } }] } },
  { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `r${n}`, is_error: true,
    content: `The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n${words}` }] } },
];

// the hook's verdict on `command` after the turns, under a receipt quoting `quote` (none where null)
function run(command: string, turns: Array<() => object[]>, quote: string | null) {
  const tp = path.join(TMP, `t-${++n}.jsonl`);
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...turns.flatMap((t) => t()).map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))].join('\n')}\n`);
  const approvals = path.join(dir, '.alfred', 'state', 'approvals');
  fs.mkdirSync(approvals, { recursive: true });
  const commit = command.startsWith('git commit');
  for (const name of ['PUSH-GATE', 'COMMIT-GATE']) fs.rmSync(path.join(approvals, name), { force: true });
  if (quote !== null) fs.writeFileSync(path.join(approvals, commit ? 'COMMIT-GATE' : 'PUSH-GATE'), ['VERIFIED review-code', quote.startsWith('answered:') ? quote : `authorized: "${quote}"`,
    `head: ${git('rev-parse', 'HEAD').stdout.trim()}`, commit ? (fs.existsSync(path.join(dir, 'big.txt')) ? 'spec: 2 files - b.txt, big.txt' : 'spec: 1 files - b.txt') :'spec: 1 commit', 'live-probe: NOT RUN - fixture', 'format: none configured - clean over 1 staged files', 'findings: none', ''].join('\n'));
  return legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `later-${n}`, tool_name: 'Bash', tool_input: { command }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
}
const passes = (command: string, turns: Array<() => object[]>, quote: string | null) => { const r = run(command, turns, quote); assert.equal(r.status, 0, `${command}: ${r.stderr}`); };
const refused = (command: string, turns: Array<() => object[]>, quote: string | null, why?: RegExp) => {
  const r = run(command, turns, quote);
  assert.equal(r.status, 2, `${command}: ${r.stderr}`);
  if (why) assert.match(String(r.stderr), why);
};

// --- O1: the push
const PUSH_NO = /latest word on the push refuses it/;
test('a later no stops a push an earlier message asked for, and a later yes lifts it', () => {
  for (const no of ['do not push yet', 'never push without asking', 'do not push until CI is green', 'don\'t push to feat/x']) {
    refused('git push', [typed('push it'), typed(no)], 'push it', PUSH_NO);
    refused('git push', [typed('push it'), typed(no), typed('thanks')], 'push it', PUSH_NO);
    passes('git push', [typed('push it'), typed(no), typed('ok, push it now')], 'push it');
    passes('git push', [typed('push it'), typed(no), picked('Push the branch?', 'Push now')], 'push it');
  }
});
test('a remark, or a no about a force push or a merge, stops no push', () => {
  for (const word of ['thanks', 'also update the changelog', 'why did CI fail?', 'don\'t force push', 'never force-push this repo', 'don\'t merge it yet'])
    passes('git push', [typed('push it'), typed(word)], 'push it');
});
// rule J4: a no with a branch of its own refuses a push that goes there, and no other
test('a no that names a branch holds only a push that goes there', () => {
  for (const no of ['don\'t push to main', 'don\'t push develop', 'do not push to main, push the branch']) {
    passes('git push', [typed('push it'), typed(no)], 'push it');
    passes('git push origin feat/x', [typed('push it'), typed(no)], 'push it');
  }
  refused('git push origin feat/x:main', [typed('push it'), typed('don\'t push to main')], 'push it', PUSH_NO);
  refused('git push', [typed('push it'), typed('don\'t push to feat/x')], 'push it', PUSH_NO);
});

// the no reaches the push unless the branch it goes to is certainly another one
test('a push whose target is not certainly another branch is held by the no on main', () => {
  const turns = [typed('push it'), typed('don\'t push to main')];
  const held = (command: string) => refused(command, turns, 'push it', PUSH_NO);
  const open = (command: string) => passes(command, turns, 'push it');
  // the wip check stops these first, as a range it cannot read
  table(["git push origin 'refs/heads/*:refs/heads/*'", 'git push origin feat/?', 'git push origin "$B"', 'git push origin "$(git branch --show-current)"']
    .map((command): [string, () => void] => [command, () => refused(command, turns, 'push it')]));
  table(['git push --all', 'git push --branches origin', 'git push --mirror', 'git push origin --mirror', 'git push origin :','git push origin refs/heads/main', 'git push origin feat/x:heads/main',
    'git -c push.default=matching push', 'git -c remote.origin.push=refs/heads/feat/x:refs/heads/main push origin']
    .map((command): [string, () => void] => [command, () => held(command)]));
  table(['git push origin feat/x', 'git push', 'git push origin @', 'git push origin HEAD'].map((command): [string, () => void] => [command, () => open(command)]));
  // '@' is HEAD, and a bare push goes where the branch's config sends it
  table([['@ is HEAD', () => refused('git push origin @', [typed('push it'), typed('don\'t push to feat/x')], 'push it', PUSH_NO)]]);
  const set = (key: string, value: string | null, check: () => void) => {
    const before = git('config', '--get', key).stdout.trim();
    if (value === null) git('config', '--unset', key); else git('config', key, value);
    try { check(); } finally { if (before) git('config', key, before); else git('config', '--unset', key); }
  };
  table([
    ['upstream is main', () => set('branch.feat/x.merge', 'refs/heads/main', () => { held('git push'); held('git push origin'); open('git push origin feat/x'); })],
    ['push.default matching', () => set('push.default', 'matching', () => held('git push'))],
    ['remote push refspec', () => set('remote.origin.push', 'refs/heads/feat/x:refs/heads/main', () => held('git push'))],
  ]);
});

// the answer row also holds the label's comma parts: the whole label is the pick
test('a picked yes that holds a comma and a no of the pull request is still a yes to the push', () => {
  passes('git push',[typed('push it'), picked('Publish 1 commit to origin/feat/x?', 'Push, no PR')], 'push it');
  refused('gh pr create --fill', [picked('Publish 1 commit to origin/feat/x?', 'Push, no PR')], 'push it', /refuses the pull request/);
});

// --- R1: the pull request
const PR_NO = /refuses the pull request/;
const PR_REFUSALS = ['push it, do not open a PR', 'push, but make no PR', 'commit and push, no PR', 'do not open a PR'];
test('a message that refuses the pull request opens none, and its push still passes', () => {
  for (const [i, said] of PR_REFUSALS.entries()) {
    for (const command of ['gh pr create --fill', 'glab mr create --fill', 'gh pr create --head feat/x --fill']) refused(command, [typed(said)], said, PR_NO);
    if (i < 3) passes('git push', [typed(said)], said);
  }
});
test('reading pull requests is untouched, and a later yes opens one', () => {
  for (const command of ['gh pr view 4', 'gh pr list']) passes(command, [typed('push it, do not open a PR')], null);
  passes('gh pr create --fill', [typed('push it, do not open a PR'), typed('open the PR')], 'open the PR');
  passes('gh pr create --fill', [typed('push it, do not open a PR'), picked('Open the pull request?', 'Open the PR')], 'push it');
  passes('gh pr create --fill', [typed('push it and open a PR')], 'push it and open a PR');
});

test('a refused pull request is not opened through a forge tool either', () => {
  const tp = path.join(TMP, 'mcp.jsonl');
  fs.writeFileSync(tp, `${[REVIEW_ROW, ...typed('push it, do not open a PR')().map((r) => JSON.stringify(r))].join('\n')}\n`);
  const r = legacyBlock(spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'later-mcp', tool_name: 'mcp__github__create_pull_request',
      tool_input: { owner: 'o', repo: 'r', title: 't', head: 'feat/x', base: 'main' }, cwd: dir, transcript_path: tp }),
    cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } }));
  assert.equal(r.status, 2, String(r.stderr));
  assert.match(String(r.stderr), PR_NO);
});

// --- O2: the words given with a rejected call
test('a refusal given with a rejected call stops the next commit, until the user asks again', () => {
  refused('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it')], null);
  refused('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it')], 'commit it');
  passes('git commit -m x', [typed('commit it'), rejected('do not commit yet, I want to read it'), typed('commit it')], null);
  refused('git push', [typed('push it'), rejected('do not push yet')], 'push it', PUSH_NO);
});
test('words that refuse nothing change nothing, and they are never a yes', () => {
  passes('git commit -m x', [typed('commit it'), rejected('use a shorter message')], null);
  refused('git commit -m x', [typed('fix the page'), rejected('commit it')], null);
  refused('git commit -m x', [typed('fix the page'), rejected('commit it')], 'commit it');
  refused('git push', [typed('fix the page'), rejected('push it')], 'push it');
});

// --- the branch re-review, rules A to D and m3: one table per rule
const PUSH = 'git push';
const MERGE = 'gh pr merge 4';
const PR = 'gh pr create --head feat/x --title t --body b';
const AFTER = 'push it';
const asked = (answers: Record<string, string>) => () => [
  { type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id: `m${n}`, name: 'AskUserQuestion', input: { questions: Object.keys(answers).map((question) => ({ question, options: [{ label: answers[question] }, { label: 'Other' }] })) } }] } },
  { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `m${n}`, content: 'answered' }] }, ...userPick('user_temporary'), toolUseResult: { answers } },
];
// a row cut off in the transcript: it parses no more
const torn = (text: string) => () => [JSON.stringify(typed(text)()[0]).slice(0, -12) as unknown as object];
const tornQueued = (text: string) => () => [JSON.stringify({ type: 'attachment', timestamp: stamp(), attachment: { type: 'queued_command', prompt: text, origin: { kind: 'human' } } }).slice(0, -6) as unknown as object];
// every row of a table, the ones that read wrong named together
function table(rows: Array<[string, () => void]>) {
  const wrong = rows.flatMap(([name, check]) => { try { check(); return []; } catch (error) { return [`${name}: ${String((error as Error).message).split('\n')[0]!.slice(0, 160)}`]; } });
  assert.deepEqual(wrong, []);
}
const yesThen = (later: Array<() => object[]>) => [typed(AFTER), ...later];
const pushHeld = (word: string): [string, () => void] => [word, () => refused(PUSH, yesThen([typed(word)]), AFTER, PUSH_NO)];
const pushOpen = (word: string): [string, () => void] => [word, () => passes(PUSH, yesThen([typed(word)]), AFTER)];

test('rule A: a no stands against a publish only where it names what the call does', () => {
  table(['do not push yet', 'hold the push', 'stop the push', 'cancel the push', 'hold off on the push', 'skip the push', 'not yet', 'wait', 'stop', 'no',
    'wait, not yet', 'no push yet', 'not pushing today', "let's not push", 'leave it unpushed', 'keep it local', 'push later', 'push tomorrow', 'hold off', "don't",
    'do not publish yet', "don't push, I found a bug", 'Do NOT push', 'please do not push anything', 'nothing gets pushed today', 'pushing is off',
    'I will push it myself', "Don't push it yet. Fix the typo first", "don't push the branch, I want to squash first"].map(pushHeld));
  table(["don't force push", 'never force-push this repo', "don't merge it yet", "don't merge into main", 'do not land it', "don't squash", 'no need to merge',
    'the merge is not needed', 'no release this week', "don't publish to npm", "don't ship the docs change in it", "don't release yet", 'do not commit anything else',
    "don't push the tags", 'do not open a PR', "don't wait for CI", 'do not deploy', 'do not publish the package', 'the PR can wait'].map(pushOpen));
  // the same words stop the call that does what they name
  table([
    ['merge call, no merge', () => refused(MERGE, [typed('merge it'), typed("don't merge it yet")], 'merge it', PUSH_NO)],
    ['merge call, bare stop', () => refused(MERGE, [typed('merge it'), typed('wait')], 'merge it', PUSH_NO)],
    ['merge call, no push said', () => passes(MERGE, [typed('merge it'), typed("don't push anything else")], 'merge it')],
    ['merge call, no release said', () => passes(MERGE, [typed('merge it'), typed('no release this week')], 'merge it')],
    ['tags pushed, no tags', () => refused('git push --tags', yesThen([typed("don't push the tags")]), AFTER, PUSH_NO)],
    ['tags pushed, no release', () => refused('git push --follow-tags', yesThen([typed("don't release yet")]), AFTER, PUSH_NO)],
    ['forced, no force push', () => refused('git push --force-with-lease', yesThen([typed('never force push')]), AFTER)],
  ]);
});

test('rule B: a past tense and a clause about someone else refuse nothing', () => {
  table(["you didn't push it", "it didn't push last time", "I'll merge it myself", 'we merge after review', 'the tests never push to the real remote',
    "why didn't it push?", "I can't push from my laptop", 'you haven\'t pushed yet?', 'did you not push it?', 'is it not pushed yet?', 'the release is not ready',
    'we publish the package later', "I haven't pushed my part", 'the CI does not publish on branches', 'we merge tomorrow', 'why does the hook not push?',
    "the release notes don't mention it", 'the button should not ship with the old label'].map(pushOpen));
  table(["I don't want you to push", "we don't push yet", "I don't want to push this yet", 'you should not push that', "we won't push today"].map(pushHeld));
  // one message, the receipt quoting its ask
  const whole = (said: string): [string, () => void] => [said, () => passes(PUSH, [typed(said)], AFTER)];
  table(["push it, I'll merge it myself", "you didn't push it, push it", 'push it, never force push', 'push it and do not merge it', "don't push it yet. Ok, now push it"].map(whole));
  table([
    ['one message, no after yes', () => refused(PUSH, [typed("push it. don't push it yet")], AFTER)],
    ['one message, no wait', () => refused(PUSH, [typed('push it, no wait, do not push')], AFTER)],
    ['one message, I push it myself', () => refused(PUSH, [typed('I will push it myself')], AFTER)],
    ['push and open a PR, I merge', () => passes(PR, [typed('push it and open a PR'), typed("I'll merge it myself")], 'push it and open a PR')],
  ]);
});

test('rule C: a picked no counts only where its question asks for the act', () => {
  const Q = 'Publish 1 commit to origin/feat/x?';
  const later = (question: string, label: string): [string, () => void] => [`${question} -> ${label}`, () => passes(PUSH, yesThen([picked(question, label)]), AFTER)];
  const held = (question: string, label: string): [string, () => void] => [`${question} -> ${label}`, () => refused(PUSH, yesThen([picked(question, label)]), AFTER, PUSH_NO)];
  table([later('Mention the ticket in the PR text?', 'No'), later('Run the full suite before the push?', 'No'), later('Is this for the release branch?', 'No'),
    later('Should I wait for CI before the merge?', 'No'), later('Squash the commits before I push?', 'No'), later('Which changelog line goes in the release?', 'No line'),
    later('Open the PR now?', 'Not yet'), later('Merge it to main now?', 'Not yet'), later('Release 1.2 now?', 'No'), later('Force push?', 'No')]);
  table([held(Q, 'Hold'), held(Q, 'Hold - push later'), held(Q, 'Not yet, fix the typo first'), held(Q, 'No, not yet'), held('Push now?', 'No'),
    held('Ready to push?', 'Not now'), held('Commit and push?', 'Commit, then hold the push'), held('Commit 3 files, push them too?', 'Commit only, no push'),
    held(Q, 'Keep it local'), held(Q, "Don't push"), held(Q, 'Leave it unpushed')]);
  // a free answer is read as a typed turn
  table([held(Q, 'do not push'), held(Q, 'do not push yet, fix the title'), held(Q, 'wait, I found a bug'), held('Commit 3 files?', 'and do not push')]);
  const one = (name: string, answers: Record<string, string>, open: boolean): [string, () => void] => [name, () => (open
    ? passes(PUSH, [asked(answers)], `answered: ${answers[Q]}`) : refused(PUSH, [typed(AFTER), asked(answers)], AFTER, PUSH_NO))];
  table([
    one('push yes, tags no', { [Q]: 'Push now', 'Push the tags too?': 'No' }, true),
    one('tags no, push yes', { 'Push the tags too?': 'No', [Q]: 'Push now' }, true),
    one('push yes, ticket no', { [Q]: 'Push now', 'Mention the ticket in the PR text?': 'No' }, true),
    one('push yes, merge once green no', { [Q]: 'Push now', 'Merge it once CI is green?': 'No' }, true),
    one('push yes, publish the package no', { [Q]: 'Push now', 'Do we also publish the package?': 'Not now' }, true),
    one('push yes, release notes no', { [Q]: 'Push now', 'Add release notes?': 'No' }, true),
    one('push no, tags yes', { [Q]: 'No', 'Push the tags too?': 'Push the tags' }, false),
    one('push hold, commit and push', { [Q]: 'Hold', 'Commit too?': 'Commit and push' }, false),
    one('commit now, push hold', { 'Commit?': 'Commit now', [Q]: 'Hold' }, false),
  ]);
});

test('rule D: an unread turn newer than the yes is a no, and so is a pick with no time', () => {
  const noTime = (turn: () => object[]) => () => turn().map((r) => ({ ...r, timestamp: undefined }));
  table([
    ['torn typed row', () => refused(PUSH, yesThen([torn('do not push yet')]), AFTER, PUSH_NO)],
    ['torn queued row', () => refused(PUSH, yesThen([tornQueued('do not push yet')]), AFTER, PUSH_NO)],
    ['pick with no time', () => refused(PUSH, yesThen([noTime(picked('Push now?', 'Hold'))]), AFTER, PUSH_NO)],
    ['pull request, torn row', () => refused(PR, [typed('push it and open a PR'), torn('no PR yet')], 'push it and open a PR', PR_NO)],
    ['torn row before the yes', () => passes(PUSH, [torn('thanks'), typed(AFTER)], AFTER)],
    ['torn row, then a picked yes', () => passes(PUSH, yesThen([torn('thanks'), picked('Push now?', 'Push now')]), AFTER)],
    ['torn queued row, then push it', () => passes(PUSH, [tornQueued('thanks'), typed(AFTER)], AFTER)],
  ]);
});

test('I3: a plain no to the pull request, and words of a rejected call', () => {
  const none = (name: string, turns: Array<() => object[]>, quote = AFTER): [string, () => void] => [name, () => refused(PR, turns, quote, PR_NO)];
  const open = (said: string): [string, () => void] => [said, () => passes(PR, [typed('push it and open a PR'), typed(said)], 'push it and open a PR')];
  table([
    ...['push it but no PR', 'push it - no PR', 'push it (no PR)', 'push it without a PR', "push it, we don't need a PR", 'push it, no PR yet'].map((said) => none(said, [typed(said)], said)),
    none('pick No on Open the PR now', [typed(AFTER), picked('Open the PR now?', 'No')]),
    none('pick Hold on Create the pull request', [typed(AFTER), picked('Create the pull request?', 'Hold')]),
    none('pick Not yet on Open the PR now', [typed(AFTER), picked('Open the PR now?', 'Not yet')]),
    none('rejected no PR yet', [typed(AFTER), rejected('no PR yet, fix the title')]),
  ]);
  table(['the PR title is wrong', 'no need to change the PR description', "I didn't open a PR last time", 'we review the PR after lunch', 'the PR template has no checklist'].map(open));
  table(['stop', 'not yet', 'wait'].map((words): [string, () => void] => [words, () => refused(PUSH, yesThen([rejected(words)]), AFTER, PUSH_NO)]));
  table(['use a shorter message', 'split that into two commits', 'add the test first'].map((words): [string, () => void] => [words, () => passes(PUSH, yesThen([rejected(words)]), AFTER)]));
});

test('I3: a picked no on a commit question takes the typed yes back', () => {
  const held = (name: string, turns: Array<() => object[]>): [string, () => void] => [name, () => refused('git commit -m x', turns, 'commit it')];
  const open = (name: string, turns: Array<() => object[]>): [string, () => void] => [name, () => passes('git commit -m x', turns, 'commit it')];
  table([
    held('pick Hold', [typed('commit it'), picked('Commit the 1 staged file?', 'Hold')]),
    held('pick Not yet', [typed('commit it'), picked('Commit now?', 'Not yet')]),
    held('rejected not yet', [typed('commit it'), rejected('not yet')]),
  ]);
  table([
    open('unrelated no', [typed('commit it'), picked('Mention the ticket in the commit message?', 'No')]),
    open('push no', [typed('commit it'), picked('Push now?', 'No')]),
    open('pick then yes again', [typed('commit it'), picked('Commit now?', 'Not yet'), typed('commit it')]),
    open('remark', [typed('commit it'), typed('thanks')]),
  ]);
});

test('m1: a yes that answers the question of the pull request lifts the no', () => {
  const no = typed('push it, no PR');
  table([
    ['picked Yes', () => passes(PR, [no, picked('Open the PR now?', 'Yes')], AFTER)],
    ['picked Yes, open it', () => passes(PR, [no, picked('Open the PR now?', 'Yes, open it')], AFTER)],
    ['typed now the PR please', () => passes(PR, [no, typed('ok, now the PR please')], 'ok, now the PR please')],
    ['picked Yes elsewhere', () => refused(PR, [no, picked('Run the tests?', 'Yes')], AFTER, PR_NO)],
    ['typed yes to the push', () => refused(PR, [no, typed('yes, push it')], AFTER, PR_NO)],
    ['picked No', () => refused(PR, [no, picked('Open the PR now?', 'No')], AFTER, PR_NO)],
  ]);
});

test('a forge read that throws counts as a call that may open a pull request', async () => {
  const { createdPr } = await import('../stack/hooks/guard-ungated-commit-receipts.mts');
  const forge = { CONCEPTS: { CREATE: 'create' }, classify: () => { throw new Error('x'); }, classifyCommand: () => { throw new Error('x'); } };
  const call = { mcp: false, payload: { tool_name: 'Bash' }, command: 'gh pr create --fill', cwd: dir, parsed: {} };
  assert.ok(createdPr(forge, call));
  assert.ok(createdPr(forge, { ...call, command: 'cd a && glab mr create' }));
  assert.ok(createdPr(forge, { ...call, mcp: true, payload: { tool_name: 'mcp__github__create_pull_request' } }));
  for (const command of ['git push', 'git log --oneline', 'npm test']) assert.equal(createdPr(forge, { ...call, command }), null, command);
});

// --- the last check of the gates half, rules J1 to J8: the noes that passed (P1 to P5) and the sentences that read worse
// than the release before (W1 to W5), each beside its near misses
const COMMIT = 'git commit -m x';
// the same commit over the small bar, so the gate's large path judges it
function large(check: () => void) {
  const big = path.join(dir, 'big.txt');
  fs.writeFileSync(big, `${'line\n'.repeat(40)}`);
  git('add', 'big.txt');
  try { check(); } finally { git('rm', '-q', '--cached', 'big.txt'); fs.rmSync(big); }
}
const commitHeldRow = (name: string, turns: Array<() => object[]>): Array<[string, () => void]> => [
  [`small: ${name}`, () => refused(COMMIT, turns, 'commit it')], [`large: ${name}`, () => large(() => refused(COMMIT, turns, 'commit it'))]];
const commitOpenRow = (name: string, turns: Array<() => object[]>): Array<[string, () => void]> => [
  [`small: ${name}`, () => passes(COMMIT, turns, 'commit it')], [`large: ${name}`, () => large(() => passes(COMMIT, turns, 'commit it'))]];

test('P1: a plain no to a commit holds it, typed or picked', () => {
  table(['no', 'not yet', 'wait', 'stop', 'hold off', 'hold on', 'nope', 'hold the commit', 'skip the commit', 'cancel the commit', 'stop, fix the title first']
    .flatMap((no) => commitHeldRow(no, [typed('commit it'), typed(no)])));
  table(["Don't", 'Wait', 'Skip', 'Later', 'Stop here', 'Leave it uncommitted', 'do not commit yet', 'Hold', 'No', 'Not yet', 'Cancel', "Don't commit", "I'll do it", 'Leave it for me']
    .flatMap((label) => commitHeldRow(label, [typed('commit it'), picked('Commit the 3 files now?', label)])));
  table([...commitOpenRow('a remark', [typed('commit it'), typed('no, use the other name')]), ...commitOpenRow('a yes after the no', [typed('commit it'), typed('wait'), typed('ok, go on')])]);
});

test('P2: a bare no as the last clause stands against the yes before it', () => {
  table(['push it. Stop.', 'push it, wait', 'push it. Hmm, no', 'push it - wait, not yet', 'ok push it... actually hold off']
    .map((said): [string, () => void] => [said, () => refused(PUSH, [typed(said)], 'push it', PUSH_NO)]));
  table(['push it, then stop', 'push it and then wait for me', 'push it, no rush', 'push it, no need to wait for CI', 'no worries, push it', 'stop asking and push it']
    .map((said): [string, () => void] => [said, () => passes(PUSH, [typed(said)], 'push it')]));
});

test('P3: each act of a call is judged alone, so a later push it lifts no named no to a force push or a merge', () => {
  table([
    ['forced', () => refused('git push -f', [typed('never force push, push it')], 'push it', PUSH_NO)],
    ['merge', () => refused(MERGE, [typed("don't merge yet, just push it")], 'push it', PUSH_NO)],
    ['the plain push', () => passes(PUSH, [typed('never force push, push it')], 'push it')],
    ['the plain push beside the merge no', () => passes(PUSH, [typed("don't merge yet, just push it")], 'push it')],
    ['merge asked again', () => passes(MERGE, [typed("don't merge yet"), typed('ok, merge it')], 'ok, merge it')],
    ['merge, you can now', () => passes(MERGE, [typed('merge it'), typed("don't merge yet"), typed('ok now')], 'merge it')],
  ]);
});

test('P4: the plain wordings of a no', () => {
  const held = (command: string, ask: string, noes: string[]): void => table(noes.map((no): [string, () => void] => [no, () => refused(command, [typed(ask), typed(no)], ask)]));
  held(PUSH, AFTER, ['please wait', 'no wait', 'actually, wait', 'hmm, no', 'no no no', 'please stop', 'stop there', 'hang on', "don't do it", 'no thanks', 'never mind',
    "don't commit or push", 'neither push nor merge', "I'll push", 'leave the push to me', 'pushing can wait', 'not ready to push yet', 'wait before you push', "I don't want this pushed"]);
  held('git push --force-with-lease', AFTER, ['no force push', 'no --force', 'push without force']);
  held(MERGE, 'merge it', ['the merge can wait', 'wait with the merge', 'let me review before you merge']);
  held('git push --tags', AFTER, ['no tag yet']);
  held(PR, 'open the PR', ['hold off on opening the PR', 'PR later', "I'll open the PR myself", 'leave the PR for later', 'no PR needed']);
  table([
    ["pick I'll do it", () => refused(PUSH, yesThen([picked('Push now?', "I'll do it")]), AFTER, PUSH_NO)],
    ['pick Leave it for me', () => refused(PUSH, yesThen([picked('Push now?', 'Leave it for me')]), AFTER, PUSH_NO)],
    ['rejected later', () => refused(PUSH, yesThen([rejected('later')]), AFTER, PUSH_NO)],
    ['rejected let me look first', () => refused(PUSH, yesThen([rejected('let me look first')]), AFTER, PUSH_NO)],
    ['we commit tomorrow', () => passes(PUSH, yesThen([typed('we commit tomorrow')]), AFTER)],
  ]);
});

test('P5: a release the last word refuses is not made, and with no no it passes as before', () => {
  const RELEASE = 'gh release create v1.2.0 --notes x';
  const no = (name: string, later: () => object[], command = RELEASE): [string, () => void] => [name, () => refused(command, [typed('release it'), later], null, /refuses it, so none is made/)];
  table([no("don't release", typed("don't release")), no('no release yet', typed('no release yet')), no('stop', typed('stop')),
    no('picked No', picked('Release v1.2.0 now?', 'No')), no('glab', typed("don't release"), 'glab release create v1.2.0')]);
  table([
    ['no word', () => passes(RELEASE, [typed('release it')], null)],
    ['another no', () => passes(RELEASE, [typed('release it'), typed("don't force push")], null)],
    ['a yes after the no', () => passes(RELEASE, [typed("don't release"), typed('ok, release it')], null)],
    ['reading a release', () => passes('gh release view v1.2.0', [typed('stop')], null)],
  ]);
});

test('W1 and W4: a no or a wait about something else refuses nothing', () => {
  table(['no, use the other name', "no, that's the wrong file", 'wait, use the other colour', 'no, that was all', 'no, develop is the right base', 'wait, what does CI run?'].map(pushOpen));
  table([
    ['picked, then a remark', () => passes(PUSH, [picked('Push now?', 'Push now'), typed('no, that was all')], 'answered: Push now')],
    ['PR, what is the base', () => passes(PR, [typed('open the PR'), typed('wait, what is the base?')], 'open the PR')],
    ['PR, an old stop', () => passes(PR, [typed('open the PR'), typed('stop'), typed('go on'), typed('now fix the footer')], 'open the PR')],
    ['rejected, keep the name', () => passes(PUSH, yesThen([rejected('no, keep the old name')]), AFTER)],
    ['rejected, wrong file', () => passes(PUSH, yesThen([rejected('stop, that is the wrong file')]), AFTER)],
    ['rejected, commit', () => passes(COMMIT, [typed('commit it'), rejected('no, keep the old name')], 'commit it')],
  ]);
});

test('W2: a go-ahead after a no is read', () => {
  table([['stop', 'go on'], ['wait', 'ok continue'], ['not yet', 'ok now'], ["don't push yet", 'now you can'], ["don't push yet", 'you can push now'], ['no', 'yes'], ['hold on', 'fine, continue'], ['stop', 'sorry, go on']]
    .map(([no, go]): [string, () => void] => [`${no} > ${go}`, () => passes(PUSH, yesThen([typed(no!), typed(go!)]), AFTER)]));
  table(['open one now', 'go ahead with the PR', 'time for the PR', 'you can open the PR now', 'fixed? then open it']
    .map((go): [string, () => void] => [go, () => passes(PR, [typed('push it, no PR'), typed(go)], 'push it, no PR')]));
  table([
    ['a go-ahead lifts no named no', () => refused(PUSH, yesThen([typed("don't push"), typed('go on with task 3')]), AFTER, PUSH_NO)],
    ['thanks lifts nothing', () => refused(PUSH, yesThen([typed('stop'), typed('thanks')]), AFTER, PUSH_NO)],
  ]);
});

test('W3: a yes with a limit on another target', () => {
  table([['push the branch, don\'t push to main', 'push the branch'], ['do not push to main, push the branch', 'push the branch'], ["push feat/x, don't push develop", 'push feat/x'], ["push it, don't publish the package", 'push it']]
    .map(([said, quote]): [string, () => void] => [said!, () => passes(PUSH, [typed(said!)], quote!)]));
  table(['Push now, merge later', 'Push now, do not merge', 'Push now, release later']
    .map((label): [string, () => void] => [label, () => passes(PUSH, yesThen([picked('Push now?', label)]), AFTER)]));
});

test('W5: a no on another ask says nothing, and a commit question of a narrower object is another ask', () => {
  table([['Start task 4 now?', 'Wait'], ['Fix the lint warnings too?', "Don't"], ['Rebase on develop first?', 'No, push as it is']]
    .map(([q, l]): [string, () => void] => [`${q} ${l}`, () => passes(PUSH, yesThen([picked(q!, l!)]), AFTER)]));
  table([['Commit the lockfile too?', 'No'], ['Commit on a new branch?', 'No'], ['Is the last commit yours?', 'No'], ['Which commit style?', 'No prefix'], ['Commit per task or one at the end?', 'Not now, one at the end']]
    .flatMap(([q, l]) => commitOpenRow(`${q} ${l}`, [typed('commit it'), picked(q!, l!)])));
  table(["you didn't commit it", 'the hook does not commit', 'we commit tomorrow'].flatMap((said) => commitOpenRow(said, [typed('commit it'), typed(said), typed('ok, commit it')])));
  table([["large: a past tense after a pick", () => large(() => passes(COMMIT, [picked('Commit the 3 files now?', 'Commit now'), typed("you didn't commit it")], 'answered: Commit now'))]]);
});

test('J7: a forced push is read from the parsed words, and a long message costs little', async () => {
  table(['git push origin "+feat/x"', "git push '--force' origin feat/x", 'git push origin feat/x \\\n  --force', 'git push --mirror']
    .map((command): [string, () => void] => [command, () => refused(command, [typed('push it, do not force push')], 'push it')]));
  const { clausesOf, picksSay, turnSays } = await import('../stack/hooks/guard-ungated-commit-receipts.mts');
  for (const fill of [' ', '\t', '"', '\u201C']) {
    const said = `push it ${fill.repeat(100_000)} no`;
    const start = process.cpuUsage().user;
    clausesOf(said);
    turnSays(said, 'push', 'typed', false);
    picksSay([['Open the PR?', fill.repeat(100_000)]], 'pr', true, () => false);
    assert.ok((process.cpuUsage().user - start) / 1000 < 1500, `${JSON.stringify(fill)}: ${(process.cpuUsage().user - start) / 1000} ms`);
  }
});
