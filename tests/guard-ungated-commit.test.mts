// The commit gate's wip pass (stack-auto-run plan, task 4): while the user is away under auto-run, a commit of a failed
// step's work onto a wip branch the session's own `plan-status.js fail --wip-branch` recorded passes with no review
// receipt. Each condition of the pass has its own case that fails without it, and every shape that merely looks like the
// pass - another branch, another session, a chained switch, a flag, a second command - stays gated as today. Synthetic
// data only: session ids s-away, s-other; branches wip/demo-t1, wip/demo-t2.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import * as P from '../stack/hooks/plan-status-command.mts';
import * as layout from '../stack/hooks/layout.mts';
import { commitArgvClean, headTarget, movesHead, moverNamesWip, previousBranchRef, pushTargets, repoFlagValue, wipOntoNonWip, wipPass, wipSubject } from '../stack/hooks/guard-ungated-commit-wip.mts';
import type { WipFacts } from '../stack/hooks/guard-ungated-commit-wip-types.mts';
import { autoStamp, runIn, scratchRepo, transcript } from './auto-run-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): this suite reads the refusals as exit 2, which guard level 'high' keeps.
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-ungated-commit-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

type Row = Record<string, unknown>;
const AWAY = 's-away';
const BRANCH = 'wip/demo-t1';
const WIP_MESSAGE = "git commit -m 'wip: task 1 - red' -m 'npm test - 1 failing'";
const git = (dir: string, ...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
const repos: string[] = [];
test.after(() => { for (const dir of repos) fs.rmSync(dir, { recursive: true, force: true }); });

// The engine's own calls in the repo - the branch record is written by `fail`, never by hand.
const engine = (dir: string, session: string, ...argv: string[]) => P.run(argv, { cwd: dir, env: { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: session }, now: () => new Date('2026-12-01T10:00:00Z') });
function recordBranch(dir: string, session: string, branch = BRANCH): void
{
    const plan = path.join(dir, '.alfred', 'docs', 'work', 'plans', 'demo');
    fs.mkdirSync(plan, { recursive: true });
    fs.writeFileSync(path.join(plan, 'demo.md'), '# demo - plan\n\n## Tasks\n\n### Task 1 - red step\n\n- files: a.txt\n');
    for (const argv of [['sync', '--plan', 'demo'], ['approve', '--plan', 'demo', '--mode', 'session'], ['start', '--plan', 'demo', '--task', '1'], ['fail', '--plan', 'demo', '--task', '1', '--wip-branch', branch]])
    {
        const r = engine(dir, session, ...argv);
        assert.strictEqual(r.code, 0, `${argv[0]}: ${r.err}`);
        // `fail` records its branch only where something moves: the task writes one file between its start and its fail
        if (argv[0] === 'start') fs.writeFileSync(path.join(dir, 'task-work.txt'), 'the failed step\n');
        if (argv[0] === 'fail') fs.rmSync(path.join(dir, 'task-work.txt'));
    }
}

interface Setup { record?: string | null; branch?: string; stamp?: boolean; typedAgoMs?: number | null; staged?: boolean }
// A dirty repo on `branch`, three 40-line files staged, an AUTO stamp for s-away and the record `fail` wrote.
function wipRepo({ record = AWAY, branch = BRANCH, stamp = true, typedAgoMs = null, staged = true }: Setup = {})
{
    const dir = realLong(scratchRepo());
    repos.push(dir);
    if (record) recordBranch(dir, record);
    git(dir, 'branch', 'develop');
    git(dir, 'checkout', '-q', '-b', branch);
    if (staged) git(dir, 'add', 'a.txt', 'b.txt', 'c.txt');
    const approvals = path.join(dir, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    if (stamp) autoStamp({ gate: path.join(approvals, 'APPROVAL') }, AWAY);
    const typed: Row[] = typedAgoMs === null ? [] : [{ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - typedAgoMs).toISOString(), message: { role: 'user', content: [{ type: 'text', text: 'how is it going' }] } }];
    return { dir, transcript: transcript(TMP, typed) };
}
// The guard's git reads share an 8 s budget from its start, and a busy machine (a Windows VM running the suite beside other work) can
// spend it before the guard reaches its verdict: it then fails closed and says 'run the same commit again'. The test does as the
// message says, up to 3 runs, so each case reads the guard's own verdict and never the budget's. A guard that really cannot finish
// stays refused on every run and fails the case on the receipt text. The refused run wrote a block row; the ledger goes back to
// its size before that run, so a case that counts the rows reads the verdict's rows alone.
const BUDGET_REFUSAL = /git reads ran past their \d+s budget/;
const ledgerFile = (dir: string, session: string): string => path.join(dir, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`);
const gate = (w: { dir: string; transcript: string }, command: string, over: Row = {}) =>
{
    const payload = { session_id: AWAY, cwd: w.dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, transcript_path: w.transcript, ...over };
    const file = ledgerFile(w.dir, String(payload.session_id));
    const size = (): number => { try { return fs.statSync(file).size; } catch { return 0; } };
    const before = size();
    const run = () => runIn('guard-ungated-commit.js', payload, { env: { ...process.env, CLAUDE_PROJECT_DIR: w.dir }, cwd: w.dir });
    let r = run();
    for (let again = 0; again < 2 && BUDGET_REFUSAL.test(r.stderr); again++)
    {
        if (size() > before) fs.truncateSync(file, before);
        r = run();
    }
    return r;
};
const ledger = (dir: string, session = AWAY): Row[] =>
{
    try { return fs.readFileSync(path.join(dir, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
    catch { return []; }
};
const refused = (r: { status: number | null; stderr: string }, what: string): void =>
{
    assert.strictEqual(r.status, 2, `${what}: gated as today (${r.stderr.slice(0, 120)})`);
    assert.match(r.stderr, /gate receipt/, `${what}: the receipt refusal`);
};

test('a wip commit on a recorded wip branch passes', () =>
{
    const w = wipRepo();
    const r = gate(w, WIP_MESSAGE);
    assert.strictEqual(r.status, 0, `no block: ${r.stderr}`);
    const rows = ledger(w.dir);
    const pass = rows.filter((row) => row.kind === 'wip-pass');
    assert.strictEqual(pass.length, 1, 'one wip-pass row');
    assert.strictEqual(pass[0]?.mode, 'probe');
    assert.deepStrictEqual(pass[0]?.detail, { branch: BRANCH });
    assert.ok(!JSON.stringify(rows).includes('red'), 'the row never carries the message');
    assert.strictEqual(rows.filter((row) => row.mode !== 'probe').length, 0, 'and no block row');
});

// Final review M1: the pass takes `git add -- <files>` beside the commit, as the permission hook does - never `-A`, `-u`, a dot, a folder
// spelling or a glob, which would carry the user's other files and other tasks' paths onto the wip branch.
test('only a plain add of named files passes beside the commit', () =>
{
    const w = wipRepo({ staged: false });
    for (const add of ['git add -A', 'git add .', 'git add -u', 'git add --all', 'git add a.txt', "git add -- 'src/*'", 'git add -- src/', 'git add -- .', 'git add -- ..', 'git add -- /var/work/a.txt', 'git add -- C:/work/a.txt', 'git add -- src/..', 'git add -- src/.', 'git add -- ./a.txt', 'git add -- a/../b.txt',
        'git add -- :/', "git add -- ':(top)a.txt'", 'git add -- a.txt .', 'git add -p -- a.txt', 'git add --update -- a.txt', 'git add --all -- a.txt'])
        refused(gate(w, `${add} && git commit -m 'wip: x'`), add);
    assert.strictEqual(gate(w, "git add -- a.txt && git commit -m 'wip: x'").status, 0, 'one named file');
    assert.strictEqual(gate(w, "git add -- a.txt b.txt && git commit -m 'wip: x'").status, 0, 'two named files');
});

test('an add in the same command passes', () =>
{
    const w = wipRepo({ staged: false });
    const r = gate(w, "git add -- a.txt b.txt c.txt && git commit -m 'wip: x'");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(ledger(w.dir).filter((row) => row.kind === 'wip-pass').length, 1);
});

test('the user present: a typed row 2 minutes old keeps the gate', () => refused(gate(wipRepo({ typedAgoMs: 2 * 60 * 1000 }), WIP_MESSAGE), 'the user present'));
test('no stamp', () => refused(gate(wipRepo({ stamp: false }), WIP_MESSAGE), 'no stamp'));
test('an unrecorded wip branch', () => refused(gate(wipRepo({ branch: 'wip/demo-t2' }), WIP_MESSAGE), 'wip/demo-t2'));
test("another session's record", () => refused(gate(wipRepo({ record: 's-other' }), WIP_MESSAGE), 'the record under s-other'));
test('no record at all', () => refused(gate(wipRepo({ record: null }), WIP_MESSAGE), 'no record'));
test('another subject', () => refused(gate(wipRepo(), "git commit -m 'fix: x'"), 'fix: x'));
test('a wip subject with a second message that is not wip passes only by its first line', () =>
{
    assert.strictEqual(gate(wipRepo(), "git commit -m 'wip: a' -m 'fix: b'").status, 0);
    refused(gate(wipRepo(), "git commit -m 'fix: b' -m 'wip: a'"), 'the first message decides');
});
test('on develop', () =>
{
    const w = wipRepo();
    git(w.dir, 'checkout', '-q', 'develop');
    refused(gate(w, WIP_MESSAGE), 'on develop');
});
test('on a detached head', () =>
{
    const w = wipRepo();
    git(w.dir, 'checkout', '-q', '--detach');
    refused(gate(w, WIP_MESSAGE), 'detached');
});
test('an amend', () => refused(gate(wipRepo(), "git commit --amend -m 'wip: x'"), 'an amend'));
test('-a', () => refused(gate(wipRepo(), "git commit -a -m 'wip: x'"), '-a'));
test('a switch in the same command', () => refused(gate(wipRepo(), "git switch develop && git commit -m 'wip: x'"), 'a switch'));
test('created in the same command', () =>
{
    const w = wipRepo();
    git(w.dir, 'checkout', '-q', 'develop');
    git(w.dir, 'branch', '-D', BRANCH);
    refused(gate(w, "git switch -c wip/demo-t1 && git add -- a.txt && git commit -m 'wip: x'"), 'created in the same command');
});

// Shapes that read like the pass and are not it.
test('a path-limited commit, an attached message, a long message flag and an extra flag stay gated', () =>
{
    for (const command of ["git commit -m 'wip: x' -- a.txt", "git commit -m'wip: x'", "git commit --message='wip: x'", "git commit --no-verify -m 'wip: x'",
        "git commit -m 'wip: x' --allow-empty", "git commit -m", "git commit"])
        refused(gate(wipRepo(), command), command);
});
test('a repo named by -C, a config pin, an env assignment or a work tree stays gated', () =>
{
    const w = wipRepo();
    for (const command of [`git -C ${w.dir} commit -m 'wip: x'`, "git -c core.hooksPath=/x commit -m 'wip: x'", "GIT_DIR=.git git commit -m 'wip: x'",
        "GIT_WORK_TREE=. git commit -m 'wip: x'", "git --git-dir=.git commit -m 'wip: x'", "git --work-tree=. commit -m 'wip: x'"])
        refused(gate(w, command), command);
});
test('another command in the same command stays gated', () =>
{
    const w = wipRepo();
    for (const command of ["echo go && git commit -m 'wip: x'", "cd . && git commit -m 'wip: x'", "git commit -m 'wip: x' && rm -f a.txt", "git commit -m 'wip: x' | cat",
        "git commit -m 'wip: x' && git commit -m 'wip: y'", "git commit -m 'wip: x'; git push", "git add -f a.txt && git commit -m 'wip: x'", "git add --force a.txt && git commit -m 'wip: x'",
        "git add -fA && git commit -m 'wip: x'", "git stash && git commit -m 'wip: x'", "git reset --hard && git commit -m 'wip: x'", 'git commit -m "wip: $(echo x)"'])
        refused(gate(w, command), command);
});
test('an add that moves git elsewhere, a plain assignment and GIT_ text stay gated', () =>
{
    const w = wipRepo();
    for (const command of [`git -C ${w.dir} add -- a.txt && git commit -m 'wip: x'`, "git -c core.hooksPath=/x add -- a.txt && git commit -m 'wip: x'",
        "git --git-dir=.git add -- a.txt && git commit -m 'wip: x'", "FOO=1 git commit -m 'wip: x'", "FOO=1; git commit -m 'wip: x'", "git commit -m 'wip: GIT_DIR'",
        "git add -- a.txt && git commit -m 'wip: x' -m 'GIT_INDEX_FILE'"])
        refused(gate(w, command), command);
});
test('a record that names a branch off the wip shape never vouches for it', () =>
{
    const w = wipRepo({ record: null, branch: 'develop-copy' });
    fs.mkdirSync(path.dirname(layout.wipBranchesFile(w.dir, AWAY)), { recursive: true });
    fs.writeFileSync(layout.wipBranchesFile(w.dir, AWAY), `${JSON.stringify({ branch: 'develop-copy', plan: 'demo', task: '1', at: '2026-12-01T10:00Z' })}\n`);
    refused(gate(w, WIP_MESSAGE), 'a recorded branch off the shape');
    const short = wipRepo({ record: null, branch: 'wip/x' });
    fs.mkdirSync(path.dirname(layout.wipBranchesFile(short.dir, AWAY)), { recursive: true });
    fs.writeFileSync(layout.wipBranchesFile(short.dir, AWAY), `${JSON.stringify({ branch: 'wip/x', plan: 'demo', task: '1' })}\n`);
    refused(gate(short, WIP_MESSAGE), 'a record line with a field missing');
});
test('a git global option before the verb stays gated', () =>
{
    const w = wipRepo();
    for (const command of ["git --exec-path=/x commit -m 'wip: x'", "git --namespace=n commit -m 'wip: x'", "git --no-pager commit -m 'wip: x'", "git -P commit -m 'wip: x'",
        "git --exec-path=/x add -- a.txt && git commit -m 'wip: x'", "git add -- a.txt && git --no-pager commit -m 'wip: x'", "git -p add -- a.txt && git commit -m 'wip: x'"])
        refused(gate(w, command), command);
    assert.strictEqual(gate(w, "git   commit -m 'wip: x'").status, 0, 'plain spacing still passes');
});
test('a commit tool of a git server never takes the pass', () =>
{
    const w = wipRepo();
    refused(gate(w, '', { tool_name: 'mcp__git__git_commit', tool_input: { repo_path: w.dir, message: 'wip: x' } }), 'the MCP route');
});
test('a transcript the hook cannot read, no session id and a record file that is garbage give no pass', () =>
{
    refused(gate(wipRepo(), WIP_MESSAGE, { transcript_path: path.join(TMP, 'absent.jsonl') }), 'no transcript');
    refused(gate(wipRepo(), WIP_MESSAGE, { session_id: undefined }), 'no session id');
    const garbage = wipRepo();
    fs.writeFileSync(layout.wipBranchesFile(garbage.dir, AWAY), '{ not json\n[]\n"wip/demo-t1"\n');
    refused(gate(garbage, WIP_MESSAGE), 'garbage record');
    const missing = wipRepo();
    fs.rmSync(layout.wipBranchesFile(missing.dir, AWAY));
    refused(gate(missing, WIP_MESSAGE), 'record file gone');
    const unreadable = wipRepo();
    fs.rmSync(layout.wipBranchesFile(unreadable.dir, AWAY));
    fs.mkdirSync(layout.wipBranchesFile(unreadable.dir, AWAY));
    refused(gate(unreadable, WIP_MESSAGE), 'a folder where the record is');
});
test('a record line that names another branch for the same session does not vouch for this one', () =>
{
    const w = wipRepo({ branch: 'wip/demo-t1x' });
    refused(gate(w, WIP_MESSAGE), 'a longer name than the record');
});
test('the pass is read from the stamp and the transcript, never from an env var', () =>
{
    const w = wipRepo({ stamp: false });
    const r = runIn('guard-ungated-commit.js', { session_id: AWAY, cwd: w.dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: WIP_MESSAGE }, transcript_path: w.transcript },
        { env: { ...process.env, CLAUDE_PROJECT_DIR: w.dir, ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_UNATTENDED: '1', ALFRED_CODE_GUARD_LEVEL: 'low' }, cwd: w.dir });
    refused(r, 'env switches');
});

// ---- the pure pass: each condition alone ----
const FACTS: WipFacts = { autoRun: true, away: true, branch: BRANCH, recorded: [BRANCH], argv: ['-m', 'wip: task 1 - red', '-m', 'body'], othersOnlyAdd: true };
test('wipPass: all conditions hold', () => assert.strictEqual(wipPass(FACTS), true));
test('wipPass: each condition alone refuses', () =>
{
    const breaks: Array<[string, Partial<WipFacts>]> = [
        ['autoRun', { autoRun: false }], ['away', { away: false }], ['branch null', { branch: null }], ['branch off the shape', { branch: 'develop', recorded: ['develop'] }],
        ['branch with a dot-dot part', { branch: 'wip/../x', recorded: ['wip/../x'] }], ['branch not recorded', { recorded: ['wip/demo-t2'] }], ['nothing recorded', { recorded: [] }],
        ['argv with a flag', { argv: ['--no-verify', '-m', 'wip: x'] }], ['argv with no message', { argv: [] }], ['subject not wip', { argv: ['-m', 'fix: x'] }],
        ['subject opens late', { argv: ['-m', ' wip: x'] }], ['a bare wip', { argv: ['-m', 'wip'] }], ['others not only add', { othersOnlyAdd: false }],
    ];
    for (const [what, over] of breaks) assert.strictEqual(wipPass({ ...FACTS, ...over }), false, what);
});
test('commitArgvClean: one or more -m pairs and nothing else', () =>
{
    assert.strictEqual(commitArgvClean(['-m', 'a']), true);
    assert.strictEqual(commitArgvClean(['-m', 'a', '-m', 'b', '-m', 'c']), true);
    for (const argv of [[], ['-m'], ['-m', 'a', '-m'], ['-m', 'a', 'b'], ['-ma'], ['--message', 'a'], ['--message=a'], ['-a', '-m', 'a'], ['-m', 'a', '--'], ['-m', 'a', '--amend'], ['-m', 'a', '-n'], ['a', '-m', 'b'], ['-m', 'a', '--', 'f']])
        assert.strictEqual(commitArgvClean(argv), false, JSON.stringify(argv));
});
test('wipSubject: the first line of the first -m value', () =>
{
    assert.strictEqual(wipSubject(['-m', 'wip: a\nmore', '-m', 'b']), 'wip: a');
    assert.strictEqual(wipSubject(['-m', 'wip: a\r\nmore']), 'wip: a');
    assert.strictEqual(wipSubject(['-m', 'x', '-m', 'wip: a']), 'x');
    assert.strictEqual(wipSubject([]), null);
    assert.strictEqual(wipSubject(['--amend']), null);
});

// ---- the push check's pure parts: which branches a push sends, which words name a wip branch, which range holds a wip commit ----
test('pushTargets reads the branches a push sends', () =>
{
    const refs = (argv: string[], branch = 'develop', upstream: string | null = 'develop') => pushTargets(argv, branch, upstream);
    const one = (src: string, dst: string) => ({ kind: 'refs', targets: [{ src, dst }] });
    assert.deepStrictEqual(refs([]), one('HEAD', 'develop'), 'a bare push goes to its upstream branch');
    assert.deepStrictEqual(refs(['origin']), one('HEAD', 'develop'));
    assert.deepStrictEqual(refs([], 'feature-x', null), one('HEAD', 'feature-x'), 'no upstream: the current branch name');
    assert.deepStrictEqual(refs([], 'feature-x', 'main'), one('HEAD', 'main'), 'the upstream names the destination');
    assert.deepStrictEqual(refs(['origin', 'wip/demo-t1:develop']), one('wip/demo-t1', 'develop'), 'src:dst');
    assert.deepStrictEqual(refs(['origin', 'feature-x']), one('feature-x', 'feature-x'), 'src alone goes to a branch of its name');
    assert.deepStrictEqual(refs(['origin', '+feature-x']), one('feature-x', 'feature-x'), 'the force mark is dropped');
    assert.deepStrictEqual(refs(['origin', ':develop']), { kind: 'refs', targets: [] }, 'a delete sends nothing');
    assert.deepStrictEqual(refs(['--delete', 'origin', 'feature-x']), { kind: 'refs', targets: [] }, '--delete sends nothing');
    assert.deepStrictEqual(refs(['-d', 'origin', 'feature-x']), { kind: 'refs', targets: [] }, '-d sends nothing');
    assert.deepStrictEqual(refs(['-o', 'x', 'origin', 'a:b']), one('a', 'b'), 'a value option is skipped with its value');
    assert.deepStrictEqual(refs(['-u', 'origin', 'feature-x']), one('feature-x', 'feature-x'), 'a flag is no refspec');
    // round 1 I-1: a value that holds a d is no delete flag, so the push still names its branch
    assert.deepStrictEqual(refs(['-o', '-d', 'origin', 'feature-x']), one('feature-x', 'feature-x'), 'the value of -o is no flag');
    assert.deepStrictEqual(refs(['-odraft', 'origin', 'feature-x']), one('feature-x', 'feature-x'), '-o<value> is no delete');
    assert.deepStrictEqual(refs(['-odraft', 'origin', 'wip/x:main']), one('wip/x', 'main'), 'the wip-onto check still sees the destination');
    assert.deepStrictEqual(refs(['-o', 'ci.skip', '-d', 'origin', 'feature-x']), { kind: 'refs', targets: [] }, 'a real delete after an option still sends nothing');
    assert.deepStrictEqual(refs(['origin', 'HEAD:refs/heads/feature-x']), one('HEAD', 'feature-x'), 'refs/heads/ is dropped from the destination');
    assert.deepStrictEqual(refs(['origin', 'refs/tags/v1']), { kind: 'refs', targets: [] }, 'a tag names no branch');
    assert.deepStrictEqual(refs(['origin', 'HEAD:refs/tags/v1']), { kind: 'refs', targets: [] });
    assert.deepStrictEqual(refs(['origin', 'a:b', 'c']), { kind: 'refs', targets: [{ src: 'a', dst: 'b' }, { src: 'c', dst: 'c' }] }, 'every refspec is a target');
    assert.deepStrictEqual(refs(['origin', 'HEAD'], 'wip/demo-t1', 'wip/demo-t1'), one('HEAD', 'wip/demo-t1'), 'a lone HEAD goes to the current branch');
    assert.deepStrictEqual(refs(['origin', '@'], 'wip/demo-t1', null), one('HEAD', 'wip/demo-t1'), 'a lone @ reads as HEAD');
    assert.deepStrictEqual(refs(['origin', 'HEAD'], 'HEAD', null), { kind: 'refs', targets: [] }, 'a lone HEAD on a detached HEAD names no branch');
    assert.deepStrictEqual(refs(['origin', 'HEAD:feature-x'], 'HEAD', null), one('HEAD', 'feature-x'), 'an explicit destination works on a detached HEAD');
    assert.deepStrictEqual(refs([], 'HEAD', null), { kind: 'refs', targets: [] }, 'a bare push on a detached HEAD sends nothing');
    assert.deepStrictEqual(refs(['--repo=origin', 'wip/demo-t1:develop']), one('wip/demo-t1', 'develop'), '--repo=<remote> is the remote: every positional is a refspec');
    assert.deepStrictEqual(refs(['--repo', 'origin', 'wip/demo-t1:develop']), one('wip/demo-t1', 'develop'), '--repo <remote> is the remote: every positional is a refspec');
    assert.deepStrictEqual(refs(['--repo=origin']), one('HEAD', 'develop'), '--repo alone is a bare push');
    for (const flag of ['--all', '--branches', '--mirror']) assert.deepStrictEqual(refs([flag, 'origin']), { kind: 'all' }, flag);
    assert.deepStrictEqual(refs(['--tags', 'origin']), one('HEAD', 'develop'), '--tags sends tags, which this check never reads');
    assert.deepStrictEqual(refs(['origin', '--', '-x']), one('-x', '-x'), 'a word after -- is a refspec');
});
test('pushTargets: with --repo the first word is still the remote when it names one', () =>
{
    const remotes = ['origin', 'fork'];
    const one = (src: string, dst: string) => ({ kind: 'refs', targets: [{ src, dst }] });
    assert.deepStrictEqual(pushTargets(['--repo=origin', 'origin', 'feature-z'], 'feature-z', null, remotes), one('feature-z', 'feature-z'), 'a positional remote wins over --repo=');
    assert.deepStrictEqual(pushTargets(['--repo', 'origin', 'origin', 'feature-z'], 'feature-z', null, remotes), one('feature-z', 'feature-z'), 'a positional remote wins over --repo <value>');
    assert.deepStrictEqual(pushTargets(['--repo=origin', 'wip/demo-t1:develop'], 'develop', 'develop', remotes), one('wip/demo-t1', 'develop'), 'a first word that is no remote is a refspec');
    assert.deepStrictEqual(pushTargets(['--repo=origin', 'fork'], 'develop', 'develop', remotes), one('HEAD', 'develop'), 'a lone remote word is a bare push');
    assert.deepStrictEqual(pushTargets(['--repo=origin', 'feature-z'], 'develop', 'develop', []), one('feature-z', 'feature-z'), 'with no remote list every word is a refspec');
});
test('repoFlagValue reads the value of --repo', () =>
{
    assert.strictEqual(repoFlagValue(['--repo=fork', 'a:b']), 'fork');
    assert.strictEqual(repoFlagValue(['--repo', 'fork', 'a:b']), 'fork');
    assert.strictEqual(repoFlagValue(['origin', 'a:b']), null);
    assert.strictEqual(repoFlagValue(['--repo']), null);
    assert.strictEqual(repoFlagValue(['--', '--repo=fork']), null, 'a word after -- is no flag');
});
test('movesHead: path checkouts move nothing, a branch made from a wip/ HEAD moves its commits', () =>
{
    for (const argv of [['develop'], ['-'], ['@{-1}'], ['-f', 'develop'], ['-b', 'x', 'develop']]) assert.strictEqual(movesHead('checkout', argv, false), true, `checkout ${argv.join(' ')}`);
    for (const argv of [['--', 'a.txt'], ['HEAD', 'a.txt'], ['HEAD', 'a.txt', 'b.txt'], ['.'], ['develop', 'a.txt']]) assert.strictEqual(movesHead('checkout', argv, false), false, `checkout ${argv.join(' ')}`);
    assert.strictEqual(movesHead('switch', ['-c', 'x'], false), false, 'a branch made from HEAD keeps its commits');
    assert.strictEqual(movesHead('switch', ['-c', 'x'], true), true, 'from a wip/ HEAD it carries them');
    assert.strictEqual(movesHead('checkout', ['-b', 'x'], true), true);
    assert.strictEqual(movesHead('checkout', ['-B', 'x'], true), true);
    assert.strictEqual(movesHead('switch', ['--create', 'x'], true), true);
    assert.strictEqual(movesHead('checkout', ['--', 'a.txt'], true), false, 'a path checkout moves nothing from a wip/ HEAD either');
    assert.strictEqual(movesHead('merge', ['develop'], true), false);
    assert.strictEqual(movesHead(null, ['develop'], true), false);
});
test('headTarget and previousBranchRef read where a switch goes', () =>
{
    assert.strictEqual(headTarget(['develop']), 'develop');
    assert.strictEqual(headTarget(['-f', 'develop']), 'develop');
    assert.strictEqual(headTarget(['-']), '-');
    assert.strictEqual(headTarget(['@{-2}']), '@{-2}');
    assert.strictEqual(headTarget(['-c']), null);
    assert.strictEqual(previousBranchRef('-'), '@{-1}');
    assert.strictEqual(previousBranchRef('@{-1}'), '@{-1}');
    assert.strictEqual(previousBranchRef('@{-12}'), '@{-12}');
    for (const word of ['develop', '@{u}', '@{-}', '@{1}', '@{-1}x', null]) assert.strictEqual(previousBranchRef(word), null, String(word));
});
test('moverNamesWip reads a wip branch word', () =>
{
    for (const words of [['wip/demo-t1'], ['origin/wip/demo-t1'], ['refs/heads/wip/demo-t1'], ['refs/remotes/origin/wip/demo-t1'], ['--no-ff', 'wip/demo-t1'], ['-b', 'feature-x', 'wip/demo-t1'], ['wip/demo-t1~1'], ['wip/demo-t1^']])
        assert.strictEqual(moverNamesWip(words), true, JSON.stringify(words));
    for (const words of [[], ['--no-ff'], ['feature'], ['-b'], ['-b', 'feature-x'], ['wip'], ['wip/'], ['wip/../x'], ['develop'], ['refs/heads/develop'], ['origin/develop'], ['--wip/demo-t1']])
        assert.strictEqual(moverNamesWip(words), false, JSON.stringify(words));
});
test('wipOntoNonWip refuses a wip subject onto a non-wip destination only', () =>
{
    assert.strictEqual(wipOntoNonWip([]), null);
    assert.deepStrictEqual(wipOntoNonWip([{ dst: 'develop', subjects: ['feat: a', 'wip: demo step'] }]), { dst: 'develop', subject: 'wip: demo step' });
    assert.strictEqual(wipOntoNonWip([{ dst: 'wip/demo-t1', subjects: ['wip: demo step'] }]), null, 'a wip commit onto a wip branch');
    assert.strictEqual(wipOntoNonWip([{ dst: 'develop', subjects: ['feat: a', 'fix: b'] }]), null, 'no wip subject');
    assert.strictEqual(wipOntoNonWip([{ dst: 'develop', subjects: ['feat: wip: inside', ' wip: late', 'WIP: other case'] }]), null, 'only a subject opening wip: counts');
    assert.strictEqual(wipOntoNonWip([{ dst: 'develop', subjects: [] }]), null, 'an empty range');
    assert.deepStrictEqual(wipOntoNonWip([{ dst: 'wip/demo-t1', subjects: ['wip: a'] }, { dst: 'main', subjects: ['wip: b'] }, { dst: 'develop', subjects: ['wip: c'] }]), { dst: 'main', subject: 'wip: b' }, 'the first target that holds one');
});
