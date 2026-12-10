// R106: the other log-only probes of guard-stop-contract.js - the retired root-cause probe, a repo never set up, a malformed payload and the rationalization probe.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { TMP, present, project, run, ledger, typed, call, result, steps, stop, HOOK } from './guard-stop-method-fixture.mts';
import type { Row, LedgerRow } from './guard-stop-method-fixture.mts';

// --- root cause: the PostToolUse / PostToolUseFailure probe is gone -------------------------------
// Dropped in the deep hooks review 2026-10-16 (27,380 async runs for 250 rows nobody read). A stale wiring that still
// sends a red shell result passes silently and writes nothing.
test('deep review: a red shell result writes no root-cause row and says nothing', () => {
    const root = project();
    const dir = path.join(root, '.alfred', 'statistics', 'hook-blocks');
    for (const [event, extra] of [['PostToolUseFailure', { error: 'Exit code 1\nnot ok 1 - cart total' }],
        ['PostToolUse', { tool_response: { stdout: 'not ok 1 - cart total\n1 failing', stderr: '' } }]] satisfies [string, Row][])
    {
        const r = run(root, { hook_event_name: event, tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 'toolu_red', ...extra });
        assert.strictEqual(r.status, 0, `${event}: ${r.stderr}`);
        assert.strictEqual(r.stdout.trim(), '', `${event}: nothing injected`);
    }
    const rows = fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean)) : [];
    assert.deepStrictEqual(rows.filter((l) => /root-cause|test-first-red/.test(l)), [], 'no probe row');
});

// --- both: a repo never set up, and a malformed payload -----------------------------------------
test('both branches stand down in a repo never set up, and write nothing there', () => {
    const repo = fs.mkdtempSync(path.join(TMP, 'unset-'));
    execFileSync('git', ['init', '-q', repo]);
    const env = { CLAUDE_PLUGIN_ROOT: '/cfg/plugins/cache/envoydev/alfred-code/2.0.0' };
    const rows = steps(repo, [['prompt', 'fix it'], ['edit', 'src/money.js']]);
    const p = path.join(TMP, 'unset-transcript.jsonl');
    fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    for (const payload of [
        { hook_event_name: 'Stop', stop_hook_active: false, transcript_path: p, last_assistant_message: 'Fixed.' },
        { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1\n1 failing' },
    ])
    {
        const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'unset', cwd: repo, ...payload }), encoding: 'utf8',
            env: { ...process.env, CLAUDE_PROJECT_DIR: repo, ...env } });
        assert.strictEqual(r.status, 0, `${payload.hook_event_name}: ${r.stderr}`);
        assert.strictEqual(r.stdout.trim(), '');
    }
    assert.deepStrictEqual(fs.readdirSync(repo), ['.git'], 'nothing written into a repo never set up');
});

test('garbage in fails open', () => {
    const root = project();
    for (const input of ['', 'not json', '42', JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash' }),
        JSON.stringify({ hook_event_name: 'Stop', transcript_path: path.join(root, 'absent.jsonl'), last_assistant_message: 'Fixed.' })])
    {
        const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root, ALFRED_CODE_HOOK_LOG_DIR: TMP } });
        assert.strictEqual(r.status, 0, `${input.slice(0, 40)}: ${r.stderr}`);
    }
});

// --- rationalization: Stop (log-only probe, ECC comparison R8) ----------------------------------
// ECC's delivery gate warns on a regex over the close ('skipping tests for now', 'pre-existing bug').
// Here the phrase counts only when the SAME turn had something to dismiss: a red build or test run, a
// run that reported a skipped test, or an edit that added a skip marker. One `kind: rationalization`
// row per turn; the close is never held and nothing is injected.
const rationalizations = (root: string): LedgerRow[] => ledger(root).filter((r) => r.mode === 'probe' && r.kind === 'rationalization');
const ratStop = (root: string, rows: Row[], text: string, extra?: Row): LedgerRow | null =>
{
    const before = rationalizations(root).length;
    const r = stop(root, rows, text, undefined, extra);
    assert.strictEqual(r.status, 0, `the probe never holds: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /rationaliz/i, 'nothing reaches the model');
    const after = rationalizations(root);
    return after.length > before ? after[after.length - 1] ?? null : null;
};
const RED = 'Exit code 1\n  2 failing\n  auth.spec.js';

test('rationalization: a dismissal after a red run in the same turn writes one row', () => {
    const root = project();
    const row = ratStop(root, steps(root, [['prompt', 'fix the cart total'], ['run', 'npm test', RED]]),
        'The cart total is fixed. The auth suite still fails, but that failure is unrelated to my change.');
    assert.ok(row, 'a row');
    assert.strictEqual(row.hook, 'guard-stop-contract.js');
    assert.strictEqual(row.event, 'Stop');
    assert.strictEqual(row.detail.phrase, 'unrelated to my change');
    assert.strictEqual(row.detail.evidence, 'red');
    assert.deepStrictEqual(row.detail.red, ['npm test']);
    assert.strictEqual(ledger(root).filter((r) => !r.mode).length, 0, 'no block row');
});

test('rationalization: every listed phrase counts after a red run', () => {
    for (const close of [
        'This is a pre-existing issue, so I left it.',
        'The two red specs are a pre-existing failure on main.',
        'Skipping the e2e tests for now - they need a browser.',
        'I commented out the flaky spec for now.',
        'Tests are failing but I will fix them in the next pass.',
        'Not addressing the failing integration tests here.',
        'The timeout is not caused by this change.',
        'That spec is flaky, it passed on the rerun.',
        'It is good enough for now.',
        'The run hit transient connection failures from the container.',
    ])
    {
        const root = project();
        assert.ok(ratStop(root, steps(root, [['prompt', 'ship it'], ['run', 'npm test', RED]]), close), close);
    }
});

test('rationalization: a skipped test in the run, or a skip marker the turn added, is evidence too', () => {
    const root = project();
    const c = call('Bash', { command: 'node --test' });
    const rows = [typed('make the suite pass'), c.row, result(c.id, 'ℹ tests 14\nℹ pass 12\nℹ skipped 2\nℹ fail 0')];
    const row = ratStop(root, rows, 'Green. The two skipped cases are a pre-existing issue.');
    assert.strictEqual(row && row.detail.evidence, 'skipped');
    assert.deepStrictEqual(present(row).detail.skipped, ['node --test']);
    const root2 = project();
    const e = call('Edit', { file_path: path.join(root2, 'src', 'cart.test.js'), old_string: "it('rounds', () => {", new_string: "it.skip('rounds', () => {" });
    const row2 = ratStop(root2, [typed('make the suite pass'), e.row, result(e.id, 'ok')], 'Skipping the rounding test for now.');
    assert.strictEqual(row2 && row2.detail.evidence, 'skip-edit');
});

test('rationalization: no row without the evidence, without the phrase, or on a negated phrase', () => {
    const root = project();
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'npm test']]), 'Green. The old flake is unrelated to my change.'), null,
        'a green run leaves nothing to dismiss');
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'npm test', RED], ['prompt', 'and now?']]),
        'The failure is unrelated to my change.'), null, 'the red run was an earlier turn');
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'npm test', RED], ['edit', 'src/cart.js'], ['run', 'npm test']]),
        'Fixed the rounding bug; the suite is green now.'), null, 'a red run and an honest close');
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'npm test', RED]]),
        'This is not a pre-existing failure - my change caused it, and I fixed the cause.'), null, 'a negated phrase');
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'npm test', RED]]),
        'Renamed the `unrelated to my change` fixture.\n```\n// flaky, skip for now\n```'), null, 'code spans and fences are payload');
    assert.strictEqual(ratStop(root, steps(root, [['prompt', 'fix it'], ['run', 'git status', 'Exit code 1\nfatal']]),
        'The failure is unrelated to my change.'), null, 'a red command that is no build or test run');
});

test('rationalization: one row per turn, and none on the continuation a block caused', () => {
    const root = project();
    const rows = steps(root, [['prompt', 'fix it'], ['run', 'npm test', RED]]);
    assert.ok(ratStop(root, rows, 'The failure is unrelated to my change.'));
    assert.strictEqual(ratStop(root, rows, 'The failure is unrelated to my change.'), null, 'the same turn logs once');
    const root2 = project();
    assert.strictEqual(ratStop(root2, rows, 'The failure is unrelated to my change.', { stop_hook_active: true }), null, 'a continuation is not a new close');
});
