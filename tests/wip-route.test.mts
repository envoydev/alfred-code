// The wip route end to end (stack-auto-run plan, task 6): a temp git repo on `develop`, an approved plan of four tasks, a live
// AUTO stamp for s-away and an away transcript. The steps are the ones the skill gives ('Failed work under auto-run' in
// stack/skills/task-solve/references/step-mechanics.md), each git step its own call with single-quoted -m values and the
// `git diff --cached --name-only` check before the commit. Every call runs through the real commit gate first and runs only
// where the gate lets it through; the plan-status calls are the real CLI entry. Synthetic data only: session ids s-away and
// s-other, branches wip/demo-t1, wip/demo-t2 and wip/demo-t3.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite, testGitEnv } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { autoStamp, forty, runIn, transcript } from './auto-run-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): this suite reads the refusals as exit 2, which guard level 'high' keeps.
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'wip-route-')));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const ENGINE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'plan-status.js');
const PARK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'permission-park.js');
const AWAY = 's-away';
const NOTE = 'npm test - 1 failing on the export';
const DECISION_PRECEDENT = 'no precedent - failed task kept apart';

interface Work { dir: string; transcript: string }
interface Out { status: number | null; out: string; err: string; lines: string[] }
const out = (r: { status: number | null; stdout: string; stderr: string }): Out => ({ status: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean) });
const git = (w: Work, ...argv: string[]): string => spawnSync('git', ['-C', w.dir, ...argv], { encoding: 'utf8', env: testGitEnv() }).stdout.trim();
const put = (w: Work, file: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(w.dir, file)), { recursive: true }); fs.writeFileSync(path.join(w.dir, file), text); };
// A file of 40 lines that differ per `tag`: past the commit gate's trivial-diff bar, so the gate wants a receipt unless the wip pass applies.
const body = (tag: string): string => forty().replace(/line/g, tag);
const SEEDED = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'x.txt', 'm.txt', 'keep.txt'];
const CARDS: Array<[number, string, string]> = [[1, 'Export projection', 'a.txt'], [2, 'Streamed endpoint', 'b.txt'], [3, 'Docs page', 'c.txt'], [4, 'Index page', 'd.txt']];

// A repo on `develop` with the approved plan `demo` of four tasks, an AUTO stamp for s-away and an away transcript.
// m.txt and keep.txt are dirty from the start: the user's own work, there before any task.
function repo(): Work
{
    const dir = realLong(fs.mkdtempSync(path.join(TMP, 'repo-')));
    const w: Work = { dir, transcript: transcript(TMP) };
    git(w, 'init', '-q', '-b', 'develop');
    git(w, 'config', 'user.email', 't@example.com');
    git(w, 'config', 'user.name', 'test');
    put(w, '.gitignore', '.alfred/\n');
    for (const f of SEEDED) put(w, f, `seed ${f}\n`);
    const plan = path.join('.alfred', 'docs', 'work', 'plans', 'demo');
    put(w, path.join(plan, 'demo.md'), ['# demo - plan', '', '## Tasks', '', ...CARDS.flatMap(([n, title, file]) => [`### Task ${n} - ${title}`, '', `- files: ${file}`, '']), '## Decisions', '', '- none', ''].join('\n'));
    git(w, 'add', '-A');
    git(w, 'commit', '-qm', 'seed');
    put(w, 'm.txt', 'm dirty at the start\n');
    put(w, 'keep.txt', 'keep dirty at the start\n');
    const approvals = path.join(dir, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    autoStamp({ gate: path.join(approvals, 'APPROVAL') }, AWAY);
    for (const [verb, ...more] of [['sync'], ['approve', '--mode', 'session']] as [string, ...string[]][]) assert.strictEqual(engine(w, verb, ...more).status, 0, verb);
    return w;
}

// The engine's own CLI, as `node .claude/hooks/plan-status.js <verb> ... --plan demo` runs it in the session.
const engine = (w: Work, verb: string, ...more: string[]): Out => engineIn(w, verb, '', ...more);
function engineIn(w: Work, verb: string, stdin: string, ...more: string[]): Out
{
    const r = spawnSync(process.execPath, [ENGINE, verb, '--plan', 'demo', ...more], { cwd: w.dir, input: stdin, encoding: 'utf8',
        env: { ...testGitEnv(), CLAUDE_PROJECT_DIR: w.dir, CLAUDE_CODE_SESSION_ID: AWAY } });
    return out(r);
}
const startTask = (w: Work, id: string): void => { const r = engine(w, 'start', '--task', id); assert.strictEqual(r.status, 0, `start ${id}: ${r.err}`); assert.ok(!r.lines.some((l) => l.startsWith('!!')), r.out); };

// The text the model types for one git step: a word with a space or a quote mark is single-quoted, as the skill says.
const quoted = (a: string): string => (/^[\w./:=@,+-]+$/.test(a) ? a : `'${a}'`);
const typed = (argv: string[]): string => ['git', ...argv].map(quoted).join(' ');
const gate = (w: Work, command: string) => runIn('guard-ungated-commit.js',
    { session_id: AWAY, cwd: w.dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, transcript_path: w.transcript },
    { env: { ...process.env, CLAUDE_PROJECT_DIR: w.dir }, cwd: w.dir });
// The permission-park hook's answer to one Bash call while the user is away: 'allow', 'deny' (parked) or '' (no output).
function parkAnswer(w: Work, command: string): string
{
    const payload = { session_id: AWAY, cwd: w.dir, hook_event_name: 'PermissionRequest', permission_mode: 'default', tool_name: 'Bash', tool_input: { command }, transcript_path: w.transcript };
    const r = spawnSync(process.execPath, [PARK], { input: JSON.stringify(payload), encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: w.dir, ALFRED_CODE_GUARD_LEVEL: 'medium', ALFRED_CODE_HOOK_LOG_DIR: path.join(TMP, 'hook-log') } });
    return /"behavior":"(allow|deny)"/.exec(r.stdout)?.[1] ?? '';
}
// The skill's rule for the note in both `-m` texts: each of < > $ ` = becomes a space, and the word tee is left out.
const cleaned = (text: string): string => text.replace(/[<>$`=]/g, ' ').replace(/\btee\b/g, '');
const ledger = (w: Work): Array<Record<string, unknown>> =>
{
    try { return fs.readFileSync(path.join(w.dir, '.alfred', 'statistics', 'hook-blocks', `${AWAY}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
    catch { return []; }
};
// One git step as its own call: the gate reads it, and it runs only where the gate lets it through.
function step(w: Work, ...argv: string[]): Out
{
    const verdict = gate(w, typed(argv));
    assert.strictEqual(verdict.status, 0, `the gate lets '${typed(argv)}' through: ${verdict.stderr}`);
    assert.strictEqual(parkAnswer(w, typed(argv)), 'allow', `the permission hook answers '${typed(argv)}' while the user is away`);
    const r = spawnSync('git', argv, { cwd: w.dir, encoding: 'utf8', env: testGitEnv() });
    assert.strictEqual(r.status, 0, `'${typed(argv)}' ran: ${r.stderr}`);
    return out(r);
}

// The skill's step 1 to 4 for one failed task: fail, decide, then switch, add, check the index, commit, switch back.
function failAndMove(w: Work, id: string, branch: string, why = NOTE): Out
{
    const failed = engineIn(w, 'fail', `why: ${why}\n`, '--task', id, '--wip-branch', branch);
    assert.strictEqual(failed.status, 0, `fail ${id}: ${failed.err}`);
    assert.ok(failed.lines.includes(`wip-branch: ${branch}`), failed.out);
    assert.ok(!failed.lines.some((l) => l.startsWith('!!')), failed.out);
    const names = (prefix: string) => failed.lines.filter((l) => l.startsWith(`${prefix}: `)).map((l) => l.slice(prefix.length + 2).split(' - ')[0] as string);
    const moving = [...new Set([...names('move'), ...names('mixed').filter((p) => names('move').includes(p))])].sort();
    // the skill: a mixed path is named as 'mixed' in the note, with the `git cat-file -p <hash>` that reads its earlier text
    const mixedNote = failed.lines.filter((l) => l.startsWith('mixed: ') && moving.includes(l.slice(7).split(' - ')[0] as string))
        .map((l) => `; ${l.slice(7).split(' - ')[0]} is mixed, its earlier text is git cat-file -p ${/blob ([0-9a-f]+) /.exec(l)?.[1]}`).join('');
    const decided = engineIn(w, 'decide', `choice: ${why}; tried the repair route; next, read the export test; branch ${branch}${mixedNote}\nprecedent: ${DECISION_PRECEDENT}\n`);
    assert.strictEqual(decided.status, 0, `decide: ${decided.err}`);
    const from = git(w, 'branch', '--show-current');
    step(w, 'switch', '-c', branch);
    step(w, 'add', '--', ...moving);
    const staged = step(w, 'diff', '--cached', '--name-only').lines.sort();
    assert.deepStrictEqual(staged, moving, 'the index holds only the move paths');
    step(w, 'commit', '-m', `wip: task ${id} - ${cleaned(why)}`, '-m', `${cleaned(why)}; tried the repair route; next, read the export test${mixedNote}`);
    step(w, 'switch', from);
    return failed;
}

test('two failed tasks move to wip branches', () =>
{
    const w = repo();
    const head = git(w, 'rev-parse', 'HEAD');
    // the gate is on: staged work on a wip branch no `fail` recorded is refused under a wip subject and under any other, so
    // the passes below are the recorded-branch wip pass and nothing else
    put(w, 'n1.txt', body('n1'));
    git(w, 'switch', '-q', '-c', 'wip/demo-other');
    git(w, 'add', '--', 'n1.txt');
    for (const subject of ['wip: task 1 - red', 'fix: the export'])
    {
        const control = gate(w, typed(['commit', '-m', subject]));
        assert.strictEqual(control.status, 2, `'${subject}' on an unrecorded branch wants the receipt`);
        assert.match(control.stderr, /gate receipt/);
    }
    git(w, 'reset', '-q');
    git(w, 'switch', '-q', 'develop');
    git(w, 'branch', '-q', '-d', 'wip/demo-other');
    fs.rmSync(path.join(w.dir, 'n1.txt'));

    // task 1: adds n1.txt and edits x.txt, outside its card (a.txt); both move
    startTask(w, '1');
    put(w, 'n1.txt', body('n1'));
    put(w, 'x.txt', body('x'));
    const first = failAndMove(w, '1', 'wip/demo-t1');
    assert.deepStrictEqual(first.lines.filter((l) => /^(?:move|mixed|kept):/.test(l)), ['move: n1.txt', 'move: x.txt']);
    assert.strictEqual(git(w, 'branch', '--show-current'), 'develop');

    // task 2: edits m.txt, dirty at the start (mixed, whole), and its card file b.txt; keep.txt stays dirty and untouched
    startTask(w, '2');
    put(w, 'b.txt', body('b'));
    put(w, 'm.txt', `${body('m')}`);
    const second = failAndMove(w, '2', 'wip/demo-t2');
    const mixed = second.lines.filter((l) => l.startsWith('mixed: m.txt - dirty at the start; its earlier text is blob '));
    assert.strictEqual(mixed.length, 1, second.out);
    assert.ok(second.lines.includes('move: m.txt') && second.lines.includes('move: b.txt'), second.out);
    assert.ok(!second.lines.some((l) => l.includes('keep.txt')), 'an untouched dirty file is no line');
    const blob = /blob ([0-9a-f]+) /.exec(mixed[0] as string)?.[1] as string;
    assert.strictEqual(git(w, 'cat-file', '-p', blob), 'm dirty at the start', 'the earlier text lives in the blob');

    // develop holds none of their paths, and keep.txt is still dirty in the tree
    assert.strictEqual(git(w, 'branch', '--show-current'), 'develop');
    assert.strictEqual(git(w, 'rev-parse', 'HEAD'), head, 'develop took no commit');
    assert.strictEqual(git(w, 'ls-files', 'n1.txt'), '', 'the added file is not on develop');
    assert.strictEqual(git(w, 'status', '--porcelain'), 'M keep.txt', 'only the user\'s file is dirty');
    assert.strictEqual(fs.readFileSync(path.join(w.dir, 'keep.txt'), 'utf8'), 'keep dirty at the start\n');
    for (const f of ['x.txt', 'b.txt', 'm.txt']) assert.strictEqual(git(w, 'show', `develop:${f}`), `seed ${f}`, `${f} on develop is the seed`);

    // the branches hold the work, and only a wip commit each
    assert.deepStrictEqual(git(w, 'show', '--stat', '--format=%s', 'wip/demo-t1').split('\n').filter((l) => /\|/.test(l)).map((l) => l.trim().split(/\s+/)[0]).sort(), ['n1.txt', 'x.txt']);
    assert.strictEqual(git(w, 'log', '-1', '--format=%s', 'wip/demo-t1'), `wip: task 1 - ${NOTE}`);
    assert.strictEqual(git(w, 'rev-list', '--count', 'develop..wip/demo-t1'), '1');
    assert.strictEqual(git(w, 'show', 'wip/demo-t2:m.txt'), body('m'), 'the mixed file sits whole on wip/demo-t2');
    assert.strictEqual(git(w, 'show', 'wip/demo-t2:b.txt'), body('b'));
    assert.strictEqual(git(w, 'show', 'wip/demo-t2:keep.txt'), 'seed keep.txt', 'the user\'s dirty file went nowhere');
    assert.match(git(w, 'log', '-1', '--format=%B', 'wip/demo-t2'), /npm test - 1 failing on the export; tried the repair route/, 'the commit carries the note');
    assert.match(git(w, 'log', '-1', '--format=%B', 'wip/demo-t2'), new RegExp(`m\\.txt is mixed, its earlier text is git cat-file -p ${blob}`), 'and names the mixed path with its blob');

    // the gate let both commits through as wip passes, each on its own recorded branch, and refused nothing
    const rows = ledger(w);
    assert.deepStrictEqual(rows.filter((r) => r.kind === 'wip-pass').map((r) => (r.detail as { branch: string }).branch), ['wip/demo-t1', 'wip/demo-t2']);
    const refusals = rows.filter((r) => r.kind !== 'wip-pass');
    assert.strictEqual(refusals.length, 2, 'the two control refusals are the only other rows');
    assert.ok(refusals.every((r) => /pre-commit gate receipt/.test(String(r.reason))), JSON.stringify(refusals));

    // the decisions reached the plan, and the branches are the engine's record
    const status = JSON.parse(fs.readFileSync(path.join(w.dir, '.alfred', 'docs', 'work', 'plans', 'demo', 'status.json'), 'utf8'));
    assert.deepStrictEqual(status.decisions.map((d: { precedent: string }) => d.precedent), [DECISION_PRECEDENT, DECISION_PRECEDENT], 'both decide rows reached the plan');
    assert.match(status.decisions[1].choice, /wip\/demo-t2/);
    assert.match(status.decisions[1].choice, /m\.txt is mixed, its earlier text is git cat-file -p [0-9a-f]+/, 'the decision names the mixed path');
    assert.deepStrictEqual(status.tasks.map((t: { id: string; status: string }) => `${t.id}:${t.status}`), ['1:failed', '2:failed', '3:todo', '4:todo']);
    const branches = fs.readFileSync(path.join(w.dir, '.alfred', 'state', 'sessions', `wip-branches-${AWAY}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l).branch);
    assert.deepStrictEqual(branches, ['wip/demo-t1', 'wip/demo-t2']);

    // the dependents are blocked on the failed tasks, as step 3 says
    const blocked = engineIn(w, 'block', 'needs: task 1 (failed) - wip/demo-t1\n', '--task', '3');
    assert.strictEqual(blocked.status, 0, blocked.err);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(w.dir, '.alfred', 'docs', 'work', 'plans', 'demo', 'status.json'), 'utf8')).tasks[2].status, 'blocked');

    // the close's `Start here:` command shows the failed task's files
    step(w, 'switch', 'wip/demo-t1');
    // git writes the checked-out files with the platform's line ends (a Windows checkout turns `\n` into `\r\n`); the blob holds `\n`
    const checkedOut = (file: string): string => fs.readFileSync(path.join(w.dir, file), 'utf8').replace(/\r\n/g, '\n');
    assert.strictEqual(checkedOut('n1.txt'), body('n1'));
    assert.strictEqual(checkedOut('x.txt'), body('x'));
    assert.strictEqual(fs.readFileSync(path.join(w.dir, 'keep.txt'), 'utf8'), 'keep dirty at the start\n', 'and the user\'s dirty file comes along');
    step(w, 'switch', 'develop');
});

test('one of two running tasks fails', () =>
{
    const w = repo();
    // task 3 starts and works; task 4 starts after it, so task 3's edits are in task 4's start record and task 4 holds only its own
    startTask(w, '3');
    put(w, 'c.txt', body('c'));
    put(w, 'n3.txt', body('n3'));
    startTask(w, '4');
    put(w, 'd.txt', body('d'));
    put(w, 'n4.txt', body('n4'));
    // task 4 still runs: the move waits, and the engine lists no path
    const waits = engineIn(w, 'fail', `why: ${NOTE}\n`, '--task', '3', '--wip-branch', 'wip/demo-t3');
    assert.strictEqual(waits.status, 0, waits.err);
    assert.ok(waits.lines.includes('!! the move waits: task 4 in_progress - run fail --task 3 --wip-branch wip/demo-t3 again once they end'), waits.out);
    assert.ok(!waits.lines.some((l) => /^(?:move|mixed|kept|wip-branch):/.test(l)), 'no path line and no branch line while it waits');
    // task 4 ends, and the second fail names its paths as kept
    const done = engineIn(w, 'done', 'result: ok\n', '--task', '4');
    assert.strictEqual(done.status, 0, done.err);
    const head = git(w, 'rev-parse', 'HEAD');
    const second = failAndMove(w, '3', 'wip/demo-t3');
    assert.deepStrictEqual(second.lines.filter((l) => /^(?:move|mixed|kept):/.test(l)), ['move: c.txt', 'move: n3.txt', 'kept: d.txt - task 4 changed it', 'kept: n4.txt - task 4 changed it'], second.out);
    // task 4's paths stay in the tree for its own commit; the branch holds task 3's work alone
    assert.strictEqual(git(w, 'branch', '--show-current'), 'develop');
    assert.strictEqual(git(w, 'rev-parse', 'HEAD'), head);
    assert.deepStrictEqual(git(w, 'status', '--porcelain').split('\n').map((l) => l.trim()).sort(), ['M d.txt', 'M keep.txt', 'M m.txt', '?? n4.txt'].sort());
    assert.strictEqual(fs.readFileSync(path.join(w.dir, 'd.txt'), 'utf8'), body('d'));
    assert.deepStrictEqual(git(w, 'show', '--stat', '--format=', 'wip/demo-t3').split('\n').filter((l) => /\|/.test(l)).map((l) => l.trim().split(/\s+/)[0]).sort(), ['c.txt', 'n3.txt']);
    assert.strictEqual(ledger(w).filter((r) => r.kind === 'wip-pass').length, 1, 'one wip pass');
    // a repeat fail with the recorded branch changes nothing; the work is on the branch, so no move: line and no branch line print
    const again = engineIn(w, 'fail', `why: ${NOTE}\n`, '--task', '3', '--wip-branch', 'wip/demo-t3');
    assert.strictEqual(again.status, 0, again.err);
    assert.ok(!again.lines.some((l) => /^(?:move|wip-branch):/.test(l)), again.out);
});

// Two tasks that began together cannot tell whose edit is whose: each holds every path changed since its own start, so a
// failed task's call prints only `kept:` lines and nothing moves. The work stays in the tree - none of it is lost.
test('tasks that started together keep every path for each other', () =>
{
    const w = repo();
    startTask(w, '3');
    startTask(w, '4');
    put(w, 'c.txt', body('c'));
    put(w, 'd.txt', body('d'));
    assert.strictEqual(engineIn(w, 'done', 'result: ok\n', '--task', '4').status, 0);
    const failed = engineIn(w, 'fail', `why: ${NOTE}\n`, '--task', '3', '--wip-branch', 'wip/demo-t3');
    assert.strictEqual(failed.status, 0, failed.err);
    assert.deepStrictEqual(failed.lines.filter((l) => /^(?:move|mixed|kept):/.test(l)), ['kept: c.txt - task 4 changed it', 'kept: d.txt - task 4 changed it'], failed.out);
    assert.ok(!failed.lines.some((l) => l.startsWith('wip-branch:')), `nothing moves, so no branch is named: ${failed.out}`);
    assert.strictEqual(git(w, 'branch', '--list', 'wip/*'), '', 'the engine creates no branch');
    assert.strictEqual(fs.readFileSync(path.join(w.dir, 'c.txt'), 'utf8'), body('c'), 'the work stays in the tree');
});

// The review's input: an error line with the characters the permission hook parks. Typed raw it is parked; cleaned as the skill
// says, every step of the route passes the commit gate and the permission hook, and the unstage and the branch delete of the
// commit-did-not-land route pass the hook too.
const ERROR_LINE = 'AssertionError: expected 2 > 1 at Object.<anonymous> (export.test.mts:3) with $x, a=1 and a tee word';
test('a note with shell characters: raw it is parked, cleaned the route passes the permission hook', () =>
{
    const w = repo();
    startTask(w, '1');
    put(w, 'n1.txt', body('n1'));
    const raw = typed(['commit', '-m', `wip: task 1 - ${ERROR_LINE}`, '-m', ERROR_LINE]);
    assert.strictEqual(parkAnswer(w, raw), 'deny', 'the raw error line is parked');
    for (const bad of ['<', '>', '$', '`', '(a=1', 'tee']) assert.strictEqual(parkAnswer(w, typed(['commit', '-m', `wip: x ${bad}`, '-m', 'y'])), 'deny', `a text holding ${bad} is parked`);
    const failed = failAndMove(w, '1', 'wip/demo-t1', ERROR_LINE);
    assert.deepStrictEqual(failed.lines.filter((l) => /^move:/.test(l)), ['move: n1.txt']);
    assert.strictEqual(parkAnswer(w, typed(['commit', '-m', `wip: task 1 - ${cleaned(ERROR_LINE)}`, '-m', cleaned(ERROR_LINE)])), 'allow');
    const message = git(w, 'log', '-1', '--format=%B', 'wip/demo-t1');
    assert.ok(message.includes('expected 2   1 at Object. anonymous  (export.test.mts:3) with  x, a 1 and a  word'), message);

    // the commit-did-not-land route: unstage what the run staged, switch back, delete the empty branch
    startTask(w, '2');
    put(w, 'b.txt', body('b'));
    step(w, 'switch', '-c', 'wip/demo-t2');
    step(w, 'add', '--', 'b.txt');
    step(w, 'restore', '--staged', '--', 'b.txt');
    step(w, 'switch', 'develop');
    step(w, 'branch', '-d', 'wip/demo-t2');
    assert.strictEqual(git(w, 'branch', '--list', 'wip/demo-t2'), '', 'the empty branch is gone');
    assert.strictEqual(fs.readFileSync(path.join(w.dir, 'b.txt'), 'utf8'), body('b'), 'the work stays in the tree');
    for (const command of ['git branch -D wip/demo-t2', 'git branch -d develop', 'git restore --staged -- .env']) assert.strictEqual(parkAnswer(w, command), 'deny', `${command} is parked`);
});

// Final review M3: a session that starts in a linked worktree has CLAUDE_PROJECT_DIR on the worktree in its hooks, while the Bash tool's
// env carries none, so the engine roots its files where the install record is - the main checkout - and the gate must read that file too.
test('a session in a linked worktree: the gate reads the record the engine wrote in the main checkout', () =>
{
    const w = repo();
    put(w, path.join('.claude', 'alfred-code.stamp'), 'installed\n');
    const tree = realLong(path.join(TMP, `tree-${path.basename(w.dir)}`));
    git(w, 'worktree', 'add', '-q', '-b', 'tree-branch', tree);
    const inTree: Work = { dir: tree, transcript: w.transcript };
    const bash = (verb: string, stdin: string, ...more: string[]): Out => out(spawnSync(process.execPath, [ENGINE, verb, '--plan', 'demo', ...more], { cwd: tree, input: stdin, encoding: 'utf8',
        env: { ...testGitEnv(), CLAUDE_CODE_SESSION_ID: AWAY, CLAUDE_PROJECT_DIR: '' } }));
    assert.strictEqual(bash('start', '', '--task', '1').status, 0);
    put(inTree, 'n1.txt', body('n1'));
    const failed = bash('fail', `why: ${NOTE}\n`, '--task', '1', '--wip-branch', 'wip/demo-t1');
    assert.strictEqual(failed.status, 0, failed.err);
    assert.ok(failed.lines.includes('move: n1.txt') && failed.lines.includes('wip-branch: wip/demo-t1'), failed.out);
    assert.ok(fs.existsSync(path.join(w.dir, '.alfred', 'state', 'sessions', `wip-branches-${AWAY}.jsonl`)), 'the engine wrote its record in the main checkout');
    // the hooks of this session see the worktree as the project: its own stamp, the main checkout's record
    const approvals = path.join(tree, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    autoStamp({ gate: path.join(approvals, 'APPROVAL') }, AWAY);
    const treeGate = (command: string) => runIn('guard-ungated-commit.js',
        { session_id: AWAY, cwd: tree, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, transcript_path: w.transcript },
        { env: { ...process.env, CLAUDE_PROJECT_DIR: tree }, cwd: tree });
    git(inTree, 'switch', '-q', '-c', 'wip/demo-t1');
    git(inTree, 'add', '--', 'n1.txt');
    const verdict = treeGate(typed(['commit', '-m', 'wip: task 1 - red', '-m', 'npm test - 1 failing']));
    assert.strictEqual(verdict.status, 0, `the wip pass reads the record in the main checkout: ${verdict.stderr}`);
});

// Fix round 2 (N7): the engine calls of the route as the model types them - the note on stdin through a quoted heredoc - go through
// the installed permission hook while the user is away, and none parks. The same body through an unquoted heredoc parks.
test('the route\'s engine calls pass the permission hook through a quoted heredoc', () =>
{
    const w = repo();
    const call = (verb: string, body: string, ...more: string[]): string => `node .claude/hooks/plan-status.js ${verb} --plan demo ${more.join(' ')} <<'EOF'\n${body}\nEOF`;
    const raw = 'AssertionError: expected 2 > 1 at Object.<anonymous> ($HOME/`x`) a=b';
    const calls = [
        `node .claude/hooks/plan-status.js start --plan demo --task 1`,
        call('fail', `why: ${raw}`, '--task 1', '--wip-branch wip/demo-t1'),
        call('decide', `choice: ${raw}; branch wip/demo-t1\nprecedent: no precedent - failed task kept apart`),
        call('block', 'needs: task 1 (failed)', '--task 2'),
    ];
    for (const command of calls) assert.strictEqual(parkAnswer(w, command), 'allow', `the permission hook answers '${command.split('\n')[0]}'`);
    const unquoted = calls[1]?.replace("<<'EOF'", '<<EOF') as string;
    assert.notStrictEqual(parkAnswer(w, unquoted), 'allow', 'the same body through an unquoted heredoc is parked');
});

// Each engine call rewrites its own plan's `<id>.md` (the Time section), so a second plan's document is never the failing task's work.
test("another plan's document is no work of a failing task: it is not listed and stays in the tree", () =>
{
    const w = repo();
    put(w, '.gitignore', '.alfred/state/\n.alfred/statistics/\n');
    const other = path.join('.alfred', 'docs', 'work', 'plans', 'other', 'other.md');
    put(w, other, '# other - plan\n\n## Tasks\n\n### Task 1 - Other work\n\n- files: o.txt\n- estimate: 5m\n');
    git(w, 'add', '--', '.gitignore', '.alfred');
    git(w, 'commit', '-qm', 'track the plan folders');
    startTask(w, '1');
    const changed = '# other - plan\n\n## Time\n\nwritten by the other plan\'s engine call\n\n---\n\n## Tasks\n';
    put(w, other, changed);
    const tmpFile = `${other}.4242.tmp`;
    put(w, tmpFile, changed);        // another session's write in flight, or one a kill left
    put(w, 'n1.txt', body('n1'));
    const failed = failAndMove(w, '1', 'wip/demo-t1');
    assert.ok(failed.lines.includes('move: n1.txt'), failed.out);
    assert.ok(!failed.lines.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('plans/other/other.md')), failed.out);
    assert.ok(!failed.lines.some((l) => /^(?:move|mixed|kept):/.test(l) && l.includes('other.md.4242.tmp')), 'nor its temp file');
    assert.strictEqual(fs.readFileSync(path.join(w.dir, other), 'utf8'), changed, 'still in the tree, with the other plan\'s text');
    assert.ok(!git(w, 'show', '--name-only', '--format=', 'wip/demo-t1').includes('other.md'), 'and not on the wip branch');
    assert.ok(fs.existsSync(path.join(w.dir, tmpFile)), 'the temp file stays in the tree');
});

// GIT_TRACE writes a line for each git the engine starts: the listing of a repository of many files is the slow one.
test('a fail with a wip branch lists the changed paths of the tree once', () =>
{
    const w = repo();
    startTask(w, '1');
    put(w, 'a.txt', body('task one'));
    const trace = path.join(TMP, 'git-trace.txt');
    const r = spawnSync(process.execPath, [ENGINE, 'fail', '--plan', 'demo', '--task', '1', '--wip-branch', 'wip/demo-t1'], { cwd: w.dir, input: `why: ${NOTE}\n`, encoding: 'utf8',
        env: { ...testGitEnv(), CLAUDE_PROJECT_DIR: w.dir, CLAUDE_CODE_SESSION_ID: AWAY, GIT_TRACE: trace } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^move: a\.txt$/m);
    const listings = fs.readFileSync(trace, 'utf8').split('\n').filter((line) => /built-in: git status --porcelain/.test(line));
    assert.strictEqual(listings.length, 1, listings.join('\n'));
});

// The wip commit passes for a user who is away: a saved `present` keeps the gate asking over an old prompt, a saved `away` passes it
// over a new one.
for (const [word, minutes, passes] of [['present', 11, false], ['away', 1, true]] as const)
    test(`a wip commit of a failed task under auto-run with ${word}: ${passes ? 'passes' : 'is asked'}`, () =>
    {
        const w = repo();
        const [, , file] = CARDS[0]!;
        startTask(w, '1');
        put(w, file, body('one'));
        assert.strictEqual(engineIn(w, 'fail', `why: ${NOTE}\n`, '--task', '1', '--wip-branch', 'wip/demo-t1').status, 0, 'fail');
        git(w, 'switch', '-c', 'wip/demo-t1');
        git(w, 'add', '--', file);
        fs.mkdirSync(path.join(w.dir, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(w.dir, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: word } }));
        fs.appendFileSync(w.transcript, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - minutes * 60000).toISOString(), message: { role: 'user', content: 'go on' } })}\n`);
        const verdict = gate(w, "git commit -m 'wip: task 1 - failed' -m 'next, read the export test'");
        assert.strictEqual(verdict.status === 0, passes, verdict.stderr);
    });
