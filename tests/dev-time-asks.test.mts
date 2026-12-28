// The asks of habits-dev-time, filled from a repository whose commit subjects and branch names name acts, through the stop contract with the
// user away: a run that nobody watches decides each of them, so it ends with an estimate.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { REVIEW_ROW, legacyBlock, userPick } from '../scripts/hook-test-env.mts';
import { DECIDE, PARK_LEAD, TMP, answers, decision, live, project, reason, send, typedAgo } from './auto-run-asks-fixture.mts';
import type { Question } from './auto-run-asks-fixture.mts';

const GATE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-ungated-commit.js');

const SKILL = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-dev-time', 'SKILL.md'), 'utf8');
const [AUTHOR, DEVELOPMENT, PROJECT, SCOPE, TICKETS, COMMIT, ESTIMATE] = askBlocks(SKILL);
const BRANCH = 'release/ABC-101-delete-old-rows';
const SUBJECTS = ['Merge branch \'hotfix/ABC-102-push-the-mail\'', 'ABC-101 feat: send the invoice mail', 'ABC-101 fix: delete old rows', 'ABC-102 chore: release 2.4.0', 'BILL-8 deploy the site'];

const REPO = fs.mkdtempSync(path.join(TMP, 'repo-'));
const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: REPO, encoding: 'utf8' }).trim();
git('init', '-q');
git('checkout', '-q', '-b', BRANCH);
for (const subject of SUBJECTS) git('commit', '-q', '--allow-empty', '-m', subject);
const LOG = git('log', '--format=%s').split('\n');
const IDS = [...new Set(`${git('branch', '--show-current')}\n${LOG.join('\n')}`.match(/\b[A-Z][A-Z0-9]*-\d+/g))];
const commitsOf = (id: string): number => LOG.filter((subject) => subject.includes(id)).length;
const newestOf = (id: string): string => LOG.find((subject) => subject.includes(id)) ?? '';

const ask = (text: string, options: [label: string, description: string][], multiSelect = false, header = 'H'): Question =>
    ({ question: text, header, multiSelect, options: options.map(([label, description]) => ({ label, description })) });
// A block as it stands, each placeholder filled with what the skill says goes there. One the skill gains later fails here.
function filled(block: typeof SCOPE, values: Record<string, string>, multiSelect = false, header = 'H'): Question
{
    assert.ok(block);
    const fill = (text: string): string => text.replace(/<[^>]+>/g, (name) => { assert.ok(Object.hasOwn(values, name), `${name} has no value`); return values[name] ?? ''; });
    return ask(fill(block.question), block.options.map((option) => [fill(option.label), fill(option.why)]), multiSelect, header);
}
function away(): string
{
    const transcript = typedAgo();
    const at = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    fs.writeFileSync(transcript, fs.readFileSync(transcript, 'utf8').trim().split('\n').map((line) => `${JSON.stringify({ ...JSON.parse(line), timestamp: at })}\n`).join(''));
    return transcript;
}
let calls = 0;
const sent = (questions: Question[]) => { const sid = `dev-time-${calls += 1}`; return send(live(sid), sid, questions, away()); };

const scope = filled(SCOPE, { '<the scopes not listed>': 'issue investigation, documentation and ticket creation' }, false, 'Dev time');
const tickets = (): Question => filled(TICKETS, { '<the ids of the others found>': 'ABC-103, ABC-104', '<the branch\'s ticket>': 'ABC-101', '<the next ticket>': 'ABC-102', '<its count>': `${commitsOf('ABC-101')} commits here` }, true);
const commit = filled(COMMIT, {});
const estimate = filled(ESTIMATE, {});

test('the repository holds what must not reach an ask', () =>
{
    assert.deepStrictEqual(IDS, ['ABC-101', 'BILL-8', 'ABC-102']);
    for (const subject of LOG) assert.ok(reason(sent([ask('Which tickets?', [['ABC-101 (Recommended)', subject], ['ABC-102', '1 commit here']], true)])).startsWith(PARK_LEAD), subject);
    assert.ok(reason(sent([scope, ask('Which tickets?', [['ABC-101 (Recommended)', newestOf('ABC-101')]], true), commit, estimate])).startsWith(PARK_LEAD), 'one such option parks the whole call');
});

test('with the user away each question of the skill is decided, and so is the whole call', () =>
{
    const single = [scope, commit, estimate, filled(DEVELOPMENT, {}, false, 'Profile'), filled(PROJECT, {})];
    for (const question of single) assert.deepStrictEqual(answers(sent([question])), { [question.question]: question.options[0]?.label });
    for (const call of [[tickets()], [scope, tickets(), commit, estimate], [scope, tickets(), estimate]]) assert.strictEqual(reason(sent(call)), DECIDE);
});

test('each other scope in front, the ticket named in its question, and a commit message for a changed tree are decided too', () =>
{
    for (const first of ['Today\'s changes', 'Whole story', 'Everything done in this session', 'Issue investigation', 'Documentation and ticket creation'])
    {
        const question = ask(`${scope.question} The ticket used is ABC-101.`, [[`${first} (Recommended)`, 'with documents and tickets'], ['Current changes', 'the staged and unstaged changes and the branch\'s commits']]);
        assert.deepStrictEqual(answers(sent([question])), { [question.question]: `${first} (Recommended)` });
    }
    const changed = ask(commit.question, [['Write the message (Recommended)', 'plain text, one sentence on each line'], ['No message', 'the tree is clean']]);
    assert.deepStrictEqual(answers(sent([changed])), { [commit.question]: 'Write the message (Recommended)' });
});

// A real run named the header itself and wrote 'Message', which reads as a message to a person.
test('the headers the skill names are decided, with a commit message to write', () =>
{
    const headers = [...(/with the headers ([^:]+), as written/.exec(SKILL)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
    assert.deepStrictEqual(headers.map((header) => header.length <= 12), [true, true, true, true]);
    const write = ask(commit.question, [['Write the message (Recommended)', 'plain text, one sentence on each line'], ['No message', 'the tree is clean']]);
    const call = (names: string[]): Question[] => [scope, tickets(), write, estimate].map((question, i) => ({ ...question, header: names[i] ?? '' }));
    assert.strictEqual(reason(sent(call(headers))), DECIDE);
    assert.ok(reason(sent(call(headers.with(2, 'Message')))).startsWith(PARK_LEAD), 'control');
});

// The commit gate as a process, on a one-line change with a review behind it: whether `git commit` runs after these picks.
function commits(picks: [question: string, label: string][]): boolean
{
    const dir = fs.mkdtempSync(path.join(TMP, 'gate-'));
    const run = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
    run('init', '-q', '-b', 'main');
    run('commit', '-q', '--allow-empty', '-m', 'seed');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one line\n');
    run('add', 'a.txt');
    // Two times apart, both past: the pick is the newer word.
    const row = (content: unknown, extra: object = {}, secondsAgo = 30) => JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(), message: { role: 'user', content }, ...extra });
    const transcript = path.join(dir, '..', `${path.basename(dir)}.jsonl`);
    fs.writeFileSync(transcript, `${[REVIEW_ROW, row('estimate my work', {}, 60), ...picks.map(([question, label], i) => row([{ type: 'tool_result', tool_use_id: `q${i}`, content: 'answered' }],
        { ...userPick('user_temporary'), toolUseResult: { answers: { [question]: label } } }))].join('\n')}\n`);
    const r = legacyBlock(spawnSync(process.execPath, [GATE], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: path.basename(dir), tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: dir, transcript_path: transcript }) }));
    assert.ok(r.status === 0 || r.status === 2, String(r.stderr));
    return r.status === 0;
}

test('no pick on a question of the skill lets a commit run', () =>
{
    assert.strictEqual(commits([]), false);
    assert.strictEqual(commits([['Commit it now?', 'Yes']]), true, 'control: the gate reads a pick');
    for (const block of [AUTHOR, DEVELOPMENT, PROJECT, SCOPE, TICKETS, COMMIT, ESTIMATE])
    {
        assert.ok(block);
        for (const { label } of block.options) assert.strictEqual(commits([[block.question, label]]), false, `${block.question} -> ${label}`);
    }
    for (const label of ['Write the message (Recommended)', 'No message']) assert.strictEqual(commits([[commit.question, label]]), false, label);
});

test('the author question shows at once, with the mode off and under auto-run', () =>
{
    const author = filled(AUTHOR, { '<its count>': '2 commits' }, false, 'Dev time');
    for (const [sid, p] of [['dev-author-off', project()], ['dev-author-on', live('dev-author-on')]] as const)
    {
        const r = send(p, sid, [author], typedAgo());
        assert.notStrictEqual(decision(r), 'deny', r.stdout);
        assert.strictEqual(answers(r), null);
    }
});

test('an id that is a word of an act goes in by its number', () =>
{
    const of = (label: string) => reason(sent([ask('Which tickets?', [[label, '1 commit here'], ['ABC-102', '1 commit here']], true)]));
    assert.ok(of('DELETE-7 (Recommended)').startsWith(PARK_LEAD), 'DELETE-7');
    // 'bill' alone moves no money, so this id is decided as any other; 'Ticket 1' stays the safe form for both
    assert.strictEqual(of('BILL-8 (Recommended)'), DECIDE);
    assert.strictEqual(of('Ticket 1 (Recommended)'), DECIDE);
    assert.match(SKILL, /An id whose letters are a word, such as `BILL-8` or `DELETE-7`, goes in as 'Ticket 1'/);
});

// Two people on one branch. The log is read with the skill's own format, and the rules of its 'Whose work counts' are applied here as it states them.
const [ME, OTHER] = ['Ada Moss <ada@work.example>', 'Ben Lake <ben@work.example>'];
const TEAM = fs.mkdtempSync(path.join(TMP, 'team-'));
const NO_GLOBAL = { ...process.env, GIT_CONFIG_GLOBAL: path.join(TMP, 'no-such-config'), GIT_CONFIG_NOSYSTEM: '1' };
const teamGit = (args: string[], author = ME, committer = author): string =>
{
    const [name, email, byName, byEmail] = [author, committer].flatMap((person) => person.replace('>', '').split(' <'));
    return execFileSync('git', args, { cwd: TEAM, encoding: 'utf8', env: { ...NO_GLOBAL, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: byName, GIT_COMMITTER_EMAIL: byEmail } }).trim();
};
const commitAs = (message: string, author = ME, committer = author) => teamGit(['commit', '-q', '--allow-empty', '-m', message], author, committer);
teamGit(['init', '-q', '-b', 'ABC-101-import']);
fs.writeFileSync(path.join(TEAM, '.mailmap'), 'Ada Moss <ada@work.example> <a.moss@old.example>\n');
commitAs('ABC-101 import', ME);
commitAs('ABC-101 rebased by the other', ME, OTHER);
commitAs('ABC-102 from the laptop', 'Ada Moss <ada@home.example>');
commitAs('ABC-102 before the new address', 'amoss <a.moss@old.example>');
commitAs('ABC-900 delete old rows', OTHER);
commitAs('ABC-900 picked by the user', OTHER, ME);
commitAs('ABC-901 paired\n\nCo-authored-by: Ada Moss <ADA@work.example>', OTHER);
teamGit(['checkout', '-q', '-b', 'side', 'HEAD~1']);
commitAs('ABC-902 on a side branch', OTHER);
teamGit(['checkout', '-q', 'ABC-101-import']);
teamGit(['merge', '-q', '--no-ff', '-m', 'Merge branch side', 'side']);

interface Commit { day: string; when: string; ref: string; raw: string; mapped: string; parents: number; subject: string; shared: string }
// The first log line of the skill that holds this flag, its placeholders filled, as the words a shell makes of it.
function logLine(flag: string, id = '', opening = 'git log -'): string[]
{
    const line = SKILL.split('\n').map((text) => text.trim()).find((text) => text.startsWith(opening) && text.includes(flag));
    assert.ok(line, `${flag} stands in a line of the skill`);
    return [...line.replaceAll('<ID>', id).matchAll(/(?:[^\s']|'[^']*')+/g)].map((word) => word[0].replaceAll('\'', '')).slice(1);
}
function survey(git: (args: string[]) => string = teamGit, words = logLine('git log -50')): Commit[]
{
    return git(words).split('\n').filter(Boolean).map((line) =>
    {
        const at = /^\S+ (\S+) (\S+ \S+) (\S+) \[(.+?)\] \[(.+?)\] \(([^)]*)\) (.*?) \[(.*)\]$/.exec(line);
        assert.ok(at, line);
        const [, day = '', time = '', ref = '', raw = '', mapped = '', parents = '', subject = '', shared = ''] = at;
        return { day, when: `${day} ${time}`, ref, raw, mapped, parents: parents.split(' ').filter(Boolean).length, subject, shared };
    });
}
const isUser = (person: string, user: string): boolean =>
{
    const [[name, email], [userName, userEmail]] = [person, user].map((text) => text.toLowerCase().replace('>', '').split(' <')) as [string[], string[]];
    return name === userName || email === userEmail;
};
const counts = (commit: Commit, user: string): boolean => [commit.raw, commit.mapped, ...commit.shared.split(';')].some((person) => person.includes('<') && isUser(person, user));

test('a second author\'s commits stay out of the tickets, the counts and the asks', () =>
{
    const all = survey();
    const mine = all.filter((commit) => counts(commit, ME));
    assert.deepStrictEqual(mine.map((commit) => commit.subject), ['Merge branch side', 'ABC-901 paired', 'ABC-102 before the new address', 'ABC-102 from the laptop', 'ABC-101 rebased by the other', 'ABC-101 import']);
    assert.deepStrictEqual(all.filter((commit) => !mine.includes(commit)).map((commit) => [commit.subject, commit.mapped]),
        [['ABC-902 on a side branch', OTHER], ['ABC-900 picked by the user', OTHER], ['ABC-900 delete old rows', OTHER]]);
    assert.strictEqual(mine.find((commit) => commit.parents > 1)?.subject, 'Merge branch side', 'a merge commit shows by its two parents');
    const ids = [...new Set(mine.flatMap((commit) => commit.subject.match(/[A-Z]+-\d+/g) ?? []))].sort();
    assert.deepStrictEqual(ids, ['ABC-101', 'ABC-102', 'ABC-901']);
    const options = ids.map((id, i): [string, string] => [`${id}${i ? '' : ' (Recommended)'}`, `${mine.filter((commit) => commit.subject.includes(id)).length} commits here`]);
    const call = [scope, ask('Which tickets?', options, true), commit, estimate];
    assert.strictEqual(reason(sent(call)), DECIDE);
    assert.doesNotMatch(JSON.stringify(call), /ABC-90[02]|@|Ben|Ada/);
});

// The user's work on several branches: this one, a sub-ticket's own, one in a worktree with no branch, and 300 others.
const WIDE = fs.mkdtempSync(path.join(TMP, 'wide-'));
const SOON = new Date(Date.now() + 5 * 60 * 1000).toISOString();
const BEFORE = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
function wideGit(args: string[], { author = ME, date = SOON, cwd = WIDE, input = '' } = {}): string
{
    const [name, email] = author.replace('>', '').split(' <');
    return execFileSync('git', args, { cwd, input, encoding: 'utf8', env: { ...NO_GLOBAL, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: SOON } }).trim();
}
const wide = (message: string, options = {}) => wideGit(['commit', '-q', '--allow-empty', '-m', message], options);
wideGit(['init', '-q', '-b', 'develop']);
wide('base', { date: BEFORE });
wideGit(['checkout', '-q', '-b', 'ABC-102-delete-rows']);
wide('no id in this one');
wide('ABC-102 import page', { date: BEFORE });
wide('ABC-102 of a teammate', { author: OTHER });
wideGit(['worktree', 'add', '-q', '--detach', path.join(WIDE, 'wt'), 'develop']);
wide('ABC-103 in the worktree', { cwd: path.join(WIDE, 'wt') });
const [dash, remote, longer] = ['ABC-105 on a dash', 'ABC-104 on the server alone', 'ABC-1021 another ticket'].map((message) => wideGit(['commit-tree', '-m', message, '-p', 'develop', 'develop^{tree}']));
wideGit(['update-ref', '--stdin'], { input: [`create refs/heads/-release-all ${dash}`, `create refs/remotes/origin/ABC-104 ${remote}`, `create refs/heads/ABC-1021-other ${longer}`,
    ...Array.from({ length: 300 }, (_, i) => `create refs/heads/old/${i} ${wideGit(['rev-parse', 'develop'])}`)].join('\n') + '\n' });
wideGit(['checkout', '-q', '-b', 'ABC-101-import', 'develop']);
wide('ABC-101 import');
wideGit(['cherry-pick', '--allow-empty', 'ABC-102-delete-rows~1']);
const once = (commits: Commit[]): string[] => [...new Map(commits.filter((commit) => counts(commit, ME)).map((commit) => [`${commit.raw} ${commit.when} ${commit.subject}`, commit.subject])).values()].sort();

test('this branch alone holds two commits; a day and a story reach the other branches and the worktree, each commit once', () =>
{
    assert.deepStrictEqual(once(survey(wideGit)), ['ABC-101 import', 'ABC-102 import page']);
    const all = survey(wideGit, logLine('--since=midnight'));
    assert.ok(all.length < 20, '300 branches at one commit are one line at most');
    const first = new Date().toLocaleDateString('sv-SE');
    assert.deepStrictEqual(once(all.filter((commit) => commit.day >= first)), ['ABC-101 import', 'ABC-1021 another ticket', 'ABC-103 in the worktree', 'ABC-105 on a dash', 'no id in this one']);
    assert.ok(all.some((commit) => commit.subject === 'ABC-102 import page' && commit.day < first), 'a commit amended or rebased today shows, with its older author date, so the skill can name it');
    assert.ok(all.some((commit) => commit.ref === 'refs/heads/-release-all') && all.some((commit) => commit.ref.startsWith('worktrees/')), 'each line names its branch');
    const story = ['ABC-101', 'ABC-102', 'ABC-103', 'ABC-104'].flatMap((id) => ['-200 -F', '--branches=']
        .flatMap((flag) => survey(wideGit, logLine(flag, id))));
    assert.deepStrictEqual(once(story.filter((commit) => !commit.subject.includes('ABC-1021'))), ['ABC-101 import', 'ABC-102 import page', 'ABC-103 in the worktree', 'no id in this one']);
    assert.ok(story.some((commit) => commit.subject.includes('ABC-1021')), 'an id that opens another one matches it too, so the skill says that an id counts whole');
});

test('a detached HEAD gives the same day', () =>
{
    const before = once(survey(wideGit, logLine('--since=midnight')));
    wideGit(['checkout', '-q', '--detach']);
    assert.strictEqual(wideGit(['branch', '--show-current']), '');
    assert.deepStrictEqual(once(survey(wideGit, logLine('--since=midnight'))), before);
});

// The user's finished ABC-90 is on the server's develop, ABC-101 on the branch cut from it, and the local develop is one behind.
function basedOn(): { git: (args: string[]) => string; branch: () => string[]; bases: () => string }
{
    const cwd = fs.mkdtempSync(path.join(TMP, 'base-'));
    const git = (args: string[]): string => wideGit(args, { cwd });
    git(['init', '-q', '-b', 'develop']);
    git(['commit', '-q', '--allow-empty', '-m', 'start']);
    git(['checkout', '-q', '-b', 'ABC-101-x']);
    git(['commit', '-q', '--allow-empty', '-m', 'ABC-90 finished']);
    git(['update-ref', 'refs/remotes/origin/develop', 'HEAD']);
    git(['commit', '-q', '--allow-empty', '-m', 'ABC-101 mine']);
    const subjects = (words: string[]) => survey(git, words).map((commit) => commit.subject);
    return { git, branch: () => subjects(logLine('HEAD --not')), bases: () => git(logLine('refs/heads/develop', '', 'git for-each-ref')) };
}

test('a local base that is behind, or absent, lets no finished ticket into the branch', () =>
{
    const { git, branch, bases } = basedOn();
    assert.match(git(['log', '--format=%s', 'refs/heads/develop..HEAD']), /ABC-90/, 'the local copy alone lets it in');
    assert.deepStrictEqual(branch(), ['ABC-101 mine']);
    git(['update-ref', '-d', 'refs/heads/develop']);
    assert.throws(() => git(['log', 'refs/heads/develop..HEAD']));
    assert.deepStrictEqual(branch(), ['ABC-101 mine']);
    assert.strictEqual(bases(), 'refs/remotes/origin/develop');
});

test('with no remote the local base holds, and with no base at all the survey prints none', () =>
{
    const { git, branch, bases } = basedOn();
    git(['update-ref', 'refs/heads/develop', 'refs/remotes/origin/develop']);
    git(['update-ref', '-d', 'refs/remotes/origin/develop']);
    assert.deepStrictEqual(branch(), ['ABC-101 mine']);
    git(['update-ref', '-d', 'refs/heads/develop']);
    assert.strictEqual(bases(), '');
    assert.deepStrictEqual(branch(), ['ABC-101 mine', 'ABC-90 finished', 'start'], 'the whole history, so the skill takes the commits of today');
});

test('on the base itself, with no upstream, the commits no remote branch has are the ones that count', () =>
{
    const { git, branch } = basedOn();
    git(['checkout', '-q', '-B', 'develop', 'refs/remotes/origin/develop', '--no-track']);
    git(['commit', '-q', '--allow-empty', '-m', 'ABC-102 on the base']);
    assert.throws(() => git(['log', '@{upstream}..HEAD']));
    assert.deepStrictEqual(branch(), []);
    const words = logLine('HEAD --not');
    assert.match(SKILL, /the same line with `HEAD --not --remotes` at its end/);
    assert.deepStrictEqual(survey(git, [...words.slice(0, words.indexOf('HEAD')), 'HEAD', '--not', '--remotes']).map((commit) => commit.subject), ['ABC-102 on the base']);
});

test('the remote\'s default is a base under any name, and a squash of the branch is found there by its id', () =>
{
    const { git, branch, bases } = basedOn();
    git(['update-ref', 'refs/remotes/origin/trunk', 'refs/remotes/origin/develop']);
    for (const ref of ['refs/heads/develop', 'refs/remotes/origin/develop']) git(['update-ref', '-d', ref]);
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk']);
    assert.strictEqual(bases(), 'refs/remotes/origin/HEAD refs/remotes/origin/trunk');
    assert.deepStrictEqual(branch(), ['ABC-101 mine']);
    const squash = () => survey(git, logLine('-5 --ignore-missing', 'ABC-101')).map((commit) => [commit.subject, commit.parents]);
    assert.deepStrictEqual(squash(), []);
    git(['update-ref', 'refs/remotes/origin/trunk', git(['commit-tree', '-m', 'ABC-101 squashed (#7)', '-p', 'refs/remotes/origin/trunk', 'HEAD^{tree}'])]);
    assert.deepStrictEqual(squash(), [['ABC-101 squashed (#7)', 1]]);
    assert.deepStrictEqual(branch(), ['ABC-101 mine'], 'its own commits stay outside the base, so the skill names the ticket as finished');
});

test('with no git identity the user is asked, and an unwatched run takes no author for the user', () =>
{
    assert.throws(() => teamGit(['config', '--get-regexp', '^user[.](name|email)$']), 'no identity is set in this repository');
    const author = filled(AUTHOR, { '<its count>': '6 commits here' }, false, 'Dev time');
    assert.strictEqual(author.options[0]?.label, 'None of them (Recommended)');
    assert.deepStrictEqual(answers(sent([author])), { [author.question]: 'None of them (Recommended)' });
    assert.doesNotMatch(JSON.stringify(author), /@|<|Ada|Ben/);
});

test('the skill keeps the project\'s text above the ask', () =>
{
    assert.match(SKILL, /\*\*No text of the project stands in a question or an option\*\*: no commit subject, branch name, file name or ticket title/);
});
