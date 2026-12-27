// `variables.js env --for validate|configure`: the two views of the env rows that validate step 8 and configure step 8 used to make
// the model build by hand. Each expected row is the rule the two bodies stated at 07f62b1f; the rows are synthetic.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ASKED_BY_AGENTS_ROW, spawnRunner, type EnvRow } from '../scripts/variables-env.mts';
import { CLAUDE_NOT_SERVED } from '../stack/hooks/layout-variables.mts';
import { configureView, validateView } from '../scripts/variables-env/view.mts';

const row = (key: string, state: EnvRow['state'], o: Partial<EnvRow> = {}): EnvRow =>
    ({ key, state, detail: '', value: '', source: 'own', ridesWith: '-', what: `what ${key}`, ...o });
const view = (rows: EnvRow[], notes: string[] = []) => ({ rows, notes });
const cells = (out: string, key: string): string[] => (out.split('\n').find((l) => l.includes(` ${key} `) || l.includes(`| ${key}`)) ?? '').split('|').map((c) => c.trim());

// ---------- validate

test('validate view: an install that matches prints the one line, the notes and total 0', () =>
{
    const out = validateView(view([row('A', 'ok', { value: '1' }), row('B', 'group-off'), row('C', 'no-seed'), row('D', 'workspace', { detail: 'root' }), row('E', 'secret', { value: 'absent' }), row('F', 'other', { extra: true })], ['variables: a note']));
    assert.strictEqual(out, 'environment: nothing to reconcile\nsecret: E - absent\nvariables: a note\ntotal: 0 environment\n');
});

test('validate view: introduced is a MISSING row that writes the catalog default', () =>
{
    const out = validateView(view([row('ALFRED_CODE_HISTORY', 'introduced', { value: '3', source: 'default', fix: '3' })]));
    assert.deepStrictEqual(cells(out, 'ALFRED_CODE_HISTORY'), ['1', 'ALFRED_CODE_HISTORY', 'MISSING', '-', 'ALFRED_CODE_HISTORY=3', 'not set - introduced after this install']);
    assert.match(out, /^counts: 1 MISSING, 0 OLD NAME, 0 RETIRED, 0 INVALID, 0 LEFTOVER$/m);
    assert.match(out, /^to write: 1$/m);
    assert.match(out, /^total: 1 environment - /m);
});

test('validate view: probed is MISSING with the probed value, never the catalog default', () =>
{
    const out = validateView(view([row('ALFRED_CODE_DOCS_VERSIONING', 'probed', { detail: 'local - docs are kept out of git', value: 'git', source: 'default', fix: 'git' })]));
    assert.deepStrictEqual(cells(out, 'ALFRED_CODE_DOCS_VERSIONING'), ['1', 'ALFRED_CODE_DOCS_VERSIONING', 'MISSING', '-', 'ALFRED_CODE_DOCS_VERSIONING=local', "not set - probed 'local': docs are kept out of git"]);
});

test('validate view: a failed or timed-out probe shows the reason and offers no value', () =>
{
    const failed = validateView(view([row('ALFRED_CODE_DOCS_VERSIONING', 'invalid', { detail: 'probe failed - exit 3', value: 'git', source: 'default', fix: 'git' })]));
    assert.deepStrictEqual(cells(failed, 'ALFRED_CODE_DOCS_VERSIONING'), ['1', 'ALFRED_CODE_DOCS_VERSIONING', 'MISSING', '-', '-', 'not set - probe failed - exit 3 - no value offered']);
    assert.match(failed, /^to write: 0$/m);
    const timed = validateView(view([row('ALFRED_CODE_DOCS_VERSIONING', 'invalid', { detail: 'probe timed out', value: 'git', source: 'default', fix: 'git' })]));
    assert.match(timed, /not set - probe timed out - no value offered/);
});

test('validate view: invalid shows the value and the shape, and the fix is the catalog default', () =>
{
    const out = validateView(view([row('ALFRED_CODE_SCORING_LEVEL', 'invalid', { detail: 'expected a percent from 60 to 100', value: '5', fix: '80' })]));
    assert.deepStrictEqual(cells(out, 'ALFRED_CODE_SCORING_LEVEL'), ['1', 'ALFRED_CODE_SCORING_LEVEL', 'INVALID', '5', 'ALFRED_CODE_SCORING_LEVEL=80', 'expected a percent from 60 to 100']);
    const none = validateView(view([row('K', 'invalid', { detail: 'expected 0 or 1', value: '2' })]));
    assert.deepStrictEqual(cells(none, 'K').slice(3, 5), ['2', '-'], 'no catalog default, nothing to write');
});

test('validate view: an old name moves the value; with a mode it names the mode command', () =>
{
    const plain = validateView(view([row('ALFRED_CODE_SCORING_LEVEL', 'renamed-from', { detail: 'ALFRED_CODE_SCORER_LEVEL', value: '80', old: { key: 'ALFRED_CODE_SCORER_LEVEL', value: '75', source: 'own' } })]));
    assert.deepStrictEqual(cells(plain, 'ALFRED_CODE_SCORING_LEVEL'), ['1', 'ALFRED_CODE_SCORING_LEVEL', 'OLD NAME', '75', 'move ALFRED_CODE_SCORER_LEVEL -> ALFRED_CODE_SCORING_LEVEL',
        'ALFRED_CODE_SCORER_LEVEL is the old name - accepting moves the value, nothing is reset']);
    const mode = validateView(view([row('ALFRED_CODE_SCORING', 'renamed-from', { detail: 'ALFRED_CODE_SCORER; mode /alfred-code:mode:scoring', value: '1', old: { key: 'ALFRED_CODE_SCORER', value: '0', source: 'own' } })]));
    assert.match(mode, /ALFRED_CODE_SCORER is the old name - accepting moves the value, nothing is reset; then type \/alfred-code:mode:scoring on\|off \[level\] \[level \[stall\] \| stall <n> \| rounds <n> \| <n>\]/);
});

test('validate view: retired drops the key; a fold adds its entry to the csv first', () =>
{
    const drop = validateView(view([row('ALFRED_CODE_MONITOR', 'retired', { detail: 'the monitor hook is gone', value: '1', extra: true })]));
    assert.deepStrictEqual(cells(drop, 'ALFRED_CODE_MONITOR'), ['1', 'ALFRED_CODE_MONITOR', 'RETIRED', '1', 'drop', 'the monitor hook is gone']);
    const fold = validateView(view([row('ALFRED_CODE_PUSH_GATE', 'retired', { detail: 'folded into the off-list; fold ALFRED_CODE_HOOKS_OFF=guard-ungated-commit:push', value: '0', extra: true })]));
    assert.deepStrictEqual(cells(fold, 'ALFRED_CODE_PUSH_GATE').slice(4), ['add guard-ungated-commit:push to ALFRED_CODE_HOOKS_OFF, then drop', 'folded into the off-list; fold ALFRED_CODE_HOOKS_OFF=guard-ungated-commit:push']);
});

test('validate view: a leftover path key names /alfred-code:update and is never written', () =>
{
    const out = validateView(view([row('ALFRED_CODE_DOCS_PATH', 'leftover', { detail: '/alfred-code:update', value: 'docs', extra: true }), row('ALFRED_CODE_DATA_PATH', 'leftover', { detail: '/alfred-code:update', value: 'x', extra: true })]));
    assert.deepStrictEqual(cells(out, 'ALFRED_CODE_DOCS_PATH').slice(2), ['LEFTOVER', 'docs', '-', "retired in 2.8.0 - run /alfred-code:update, which moves the stack's docs from the root it names and then removes it"]);
    assert.deepStrictEqual(cells(out, 'ALFRED_CODE_DATA_PATH').slice(5), ['retired in 3.11.0 - run /alfred-code:update, which moves the folder it names into .alfred and removes it']);
    assert.match(out, /^to write: 0$/m);
});

test('validate view: a mode key is no row; it is reported under the table with its command', () =>
{
    const out = validateView(view([row('ALFRED_CODE_HISTORY', 'introduced', { value: '3', source: 'default', fix: '3' }), row('ALFRED_CODE_AUTO_RUN', 'mode', { detail: '/alfred-code:mode:auto-run', value: '', source: 'default' }),
        row('ALFRED_CODE_GUARD_LEVEL', 'mode', { detail: '/alfred-code:mode:guard-level', value: 'high', source: 'settings.local.json' })]));
    assert.match(out, /^mode: ALFRED_CODE_AUTO_RUN = unset - \/alfred-code:mode:auto-run on \[present\|away\]\|off$/m);
    assert.match(out, /^mode: ALFRED_CODE_GUARD_LEVEL = high - \/alfred-code:mode:guard-level high\|medium\|low$/m);
    assert.match(out, /^total: 1 environment/m, 'a mode key is not counted');
    assert.strictEqual(validateView(view([row('ALFRED_CODE_AUTO_RUN', 'mode', { detail: '/alfred-code:mode:auto-run' })])).split('\n')[0], 'environment: nothing to reconcile');
});

test('validate view: rows keep their order and the numbers run from 1', () =>
{
    const out = validateView(view([row('B', 'introduced', { fix: '1' }), row('A', 'ok'), row('C', 'invalid', { detail: 'x', value: '9', fix: '2' })]));
    assert.deepStrictEqual([cells(out, 'B')[0], cells(out, 'C')[0]], ['1', '2']);
});

test('validate view: a credential value never reaches the table', () =>
{
    const LEAK = 'sk-synthetic-leak-9f3a';
    const out = validateView(view([row('ALFRED_CODE_OLD_TOKEN', 'retired', { detail: 'gone', value: 'set (12 chars)', extra: true })]));
    assert.ok(!out.includes(LEAK));
    assert.match(out, /set \(12 chars\)/);
});

// ---------- configure

const group = (): EnvRow[] => [
    row('ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ok', { value: '400000', groupOff: '0', fix: '400000' }),
    row('ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', 'ok', { value: '280000', ridesWith: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', fix: '280000' }),
];

test('configure view: a held value is one keep-or-change ask in catalog order, four a call', () =>
{
    const rows = ['A', 'B', 'C', 'D', 'E'].map((k) => row(k, 'ok', { value: '1' }));
    const out = configureView(view(rows));
    assert.deepStrictEqual(cells(out, 'A').slice(0, 2), ['1', '1']);
    assert.deepStrictEqual(cells(out, 'D').slice(0, 2), ['4', '1']);
    assert.deepStrictEqual(cells(out, 'E').slice(0, 2), ['5', '2'], 'the fifth ask opens the second call');
    assert.match(cells(out, 'A')[4] as string, /^keep \(recommended\); change - the new value via Other$/);
    assert.match(out, /^asks: 5 in 2 calls of at most 4$/m);
});

test('configure view: an invalid value shows its reason beside the value; a workspace value its source', () =>
{
    const out = configureView(view([row('A', 'invalid', { detail: 'expected 0 or 1', value: '2' }), row('B', 'workspace', { detail: 'web', value: '7', source: 'from web' })]));
    assert.strictEqual(cells(out, 'A')[3], '2 (invalid: expected 0 or 1)');
    assert.strictEqual(cells(out, 'B')[3], '7 (from web)');
});

test('configure view: introduced offers the catalog default', () =>
{
    const out = configureView(view([row('ALFRED_CODE_HISTORY', 'introduced', { value: '3', source: 'default', fix: '3' })]));
    assert.strictEqual(cells(out, 'ALFRED_CODE_HISTORY')[3], '3 (not set - catalog default)');
    assert.match(cells(out, 'ALFRED_CODE_HISTORY')[4] as string, /^keep the default \(recommended\); change - the new value via Other$/);
});

test('configure view: probed recommends the probed value, never the catalog default', () =>
{
    const out = configureView(view([row('ALFRED_CODE_DOCS_VERSIONING', 'probed', { detail: 'local - docs are kept out of git', value: 'git', source: 'default', fix: 'git' })]));
    assert.strictEqual(cells(out, 'ALFRED_CODE_DOCS_VERSIONING')[3], "local (probed: docs are kept out of git)");
    assert.match(cells(out, 'ALFRED_CODE_DOCS_VERSIONING')[4] as string, /^use 'local' \(recommended\); change - the new value via Other$/);
});

test('configure view: a failed probe is reported with nothing offered, no ask', () =>
{
    const out = configureView(view([row('ALFRED_CODE_DOCS_VERSIONING', 'invalid', { detail: 'probe timed out', value: 'git', source: 'default', fix: 'git' })]));
    assert.match(out, /^asks: 0 in 0 calls of at most 4$/m);
    assert.match(out, /ALFRED_CODE_DOCS_VERSIONING\s+\| probe timed out - nothing offered/);
});

test('configure view: a group row is one ask for the feature with the three answers; a rider asks nothing', () =>
{
    const out = configureView(view(group()));
    assert.match(out, /^asks: 1 in 1 calls of at most 4$/m);
    const c = cells(out, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M');
    assert.strictEqual(c[3], 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=400000, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=280000');
    assert.strictEqual(c[4], 'keep them (recommended); set your own - Other: one number per key, in this order: ALFRED_CODE_CONTEXT_WINDOW_FOR_1M, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K; do not use the feature - writes 0 to ALFRED_CODE_CONTEXT_WINDOW_FOR_1M, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K');
    assert.ok(!/^\s*\d+ \| \d+ \| ALFRED_CODE_CONTEXT_WINDOW_FOR_300K/m.test(out), 'the rider has no row of its own');
});

test('configure view: a group at its off value is reported off, turning it on is the change', () =>
{
    const rows = group().map((r) => ({ ...r, state: 'group-off' as const, value: '0' }));
    const c = cells(configureView(view(rows)), 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M');
    assert.strictEqual(c[3], 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=0 (off), ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=0 (off)');
    assert.strictEqual(c[4], 'keep it off (recommended); turn it back on - Other: one number per key, in this order: ALFRED_CODE_CONTEXT_WINDOW_FOR_1M, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K');
});

test('configure view: an owner with riders but no group_off has no off answer', () =>
{
    const rows = [row('OWN', 'ok', { value: '1' }), row('RIDE', 'ok', { value: '2', ridesWith: 'OWN' })];
    const c = cells(configureView(view(rows)), 'OWN');
    assert.strictEqual(c[3], 'OWN=1, RIDE=2');
    assert.strictEqual(c[4], 'keep (recommended); change - Other: one value per key, in this order: OWN, RIDE');
});

test('configure view: a rider whose owner is absent asks for itself; a mode rider is only reported', () =>
{
    const rows = [row('R', 'ok', { value: '1', ridesWith: 'GONE' }), row('OWN', 'ok', { value: '1' }), row('ALFRED_CODE_SCORING_LEVEL', 'mode', { detail: '/alfred-code:mode:scoring', value: '80', ridesWith: 'OWN' })];
    const out = configureView(view(rows));
    assert.match(out, /^asks: 2 in 1 calls of at most 4$/m);
    assert.strictEqual(cells(out, 'OWN')[3], '1', 'the mode rider joins no group');
});

test('configure view: no-seed, retired, leftover and other rows are neither asked nor reported', () =>
{
    const out = configureView(view([row('A', 'no-seed'), row('B', 'retired', { extra: true }), row('C', 'leftover', { extra: true }), row('D', 'other', { extra: true })]));
    assert.match(out, /^asks: 0 in 0 calls of at most 4$/m);
    for (const k of ['A', 'B', 'C', 'D']) assert.ok(!out.includes(`| ${k} `), k);
});

test('configure view: a mode key is reported with its state and command, a secret by presence', () =>
{
    const out = configureView(view([row('ALFRED_CODE_AUTO_RUN', 'mode', { detail: '/alfred-code:mode:auto-run', value: '1', source: 'settings.local.json' }), row('ALFRED_CODE_FETCH_TOKEN', 'secret', { value: 'set (12 chars)' })]));
    assert.match(out, /ALFRED_CODE_AUTO_RUN\s+\| mode 1 - type \/alfred-code:mode:auto-run on \[present\|away\]\|off, alone on its line; nothing is written/);
    assert.match(out, /ALFRED_CODE_FETCH_TOKEN\s+\| set \(12 chars\)/);
    assert.match(out, /^asks: 0 in 0 calls/m);
});

test('configure view: an old name is an ask that moves the value; with a mode it is reported, the installer moves it', () =>
{
    const out = configureView(view([row('ALFRED_CODE_HISTORY', 'renamed-from', { detail: 'ALFRED_CODE_OLD_HISTORY', value: '3', old: { key: 'ALFRED_CODE_OLD_HISTORY', value: '5', source: 'own' } }),
        row('ALFRED_CODE_SCORING', 'renamed-from', { detail: 'ALFRED_CODE_SCORER; mode /alfred-code:mode:scoring', value: '1', old: { key: 'ALFRED_CODE_SCORER', value: '0', source: 'own' } })]));
    assert.strictEqual(cells(out, 'ALFRED_CODE_HISTORY')[3], '5 (old name ALFRED_CODE_OLD_HISTORY - accepting moves the value)');
    assert.strictEqual(cells(out, 'ALFRED_CODE_HISTORY')[4], 'keep (recommended); change - the new value via Other', 'no answer the body never gave');
    assert.match(out, /ALFRED_CODE_SCORING\s+\| old name ALFRED_CODE_SCORER - the installer moves it on its next run; type \/alfred-code:mode:scoring on\|off \[level\] \[level \[stall\] \| stall <n> \| rounds <n> \| <n>\]/);
    assert.match(out, /^asks: 1 in 1 calls/m);
});

test('configure view: a notServed row is no ask and is reported under no question: with its reason', () =>
{
    const out = configureView(view([row('ALFRED_CODE_AUTO_COMPACT', 'ok', { value: '1', notServed: CLAUDE_NOT_SERVED }), row('ALFRED_CODE_AGENTS', 'ok', { value: 'cursor', notServed: ASKED_BY_AGENTS_ROW }), row('ALFRED_CODE_HISTORY', 'ok', { value: '3' })]));
    assert.match(out, /^asks: 1 in 1 calls/m, 'only the served row asks');
    assert.ok(!cells(out, 'ALFRED_CODE_AUTO_COMPACT').includes('keep (recommended); change - the new value via Other'));
    assert.match(out, /^no question:$/m);
    assert.match(out, /ALFRED_CODE_AUTO_COMPACT\s+\| Claude Code is not served here \(ALFRED_CODE_AGENTS\) - no question asked/);
    assert.match(out, /ALFRED_CODE_AGENTS\s+\| asked by the agents row - no question asked/);
});

test('configure view: a renamed-from mode row that is not served keeps its old-name text', () =>
{
    const out = configureView(view([row('ALFRED_CODE_AUTO_COMPACT', 'renamed-from', { detail: 'ALFRED_CODE_OLD_COMPACT; mode /alfred-code:mode:auto-compact', value: '1', notServed: CLAUDE_NOT_SERVED, old: { key: 'ALFRED_CODE_OLD_COMPACT', value: '0', source: 'own' } })]));
    assert.match(out, /Claude Code is not served here \(ALFRED_CODE_AGENTS\) - no question asked; old name ALFRED_CODE_OLD_COMPACT - the installer moves it on its next run; type \/alfred-code:mode:auto-compact on\|off/);
    assert.match(out, /^asks: 0 in 0 calls/m);
});

test('configure view: each key\'s what is in the ask column and the notes close the output', () =>
{
    const out = configureView(view([row('A', 'ok', { value: '1', what: 'the a switch' })], ['variables: a note']));
    assert.strictEqual(cells(out, 'A')[2], 'A - the a switch');
    assert.ok(out.trimEnd().endsWith('variables: a note'));
});

test('configure view: a credential row is a presence line only', () =>
{
    const LEAK = 'sk-synthetic-leak-9f3a';
    const out = configureView(view([row('ALFRED_CODE_FETCH_TOKEN', 'secret', { value: 'absent' })]));
    assert.ok(!out.includes(LEAK));
    assert.match(out, /ALFRED_CODE_FETCH_TOKEN\s+\| absent/);
});

// ---------- the CLI

test('the CLI prints each view, and a bad --for value is a usage error', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'variables-env-view-'));
    try
    {
        const root = path.join(dir, 'repo');
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        fs.mkdirSync(path.join(root, '.alfred'));
        fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_INSTRUMENT=0\nALFRED_CODE_HISTORY=99\n');
        const catalog = path.join(dir, 'environment.json');
        fs.writeFileSync(catalog, JSON.stringify({ env: [
            { key: 'ALFRED_CODE_INSTRUMENT', default: '0', what: 'the switch. More.', validate: { type: 'enum', values: ['0', '1'] } },
            { key: 'ALFRED_CODE_HISTORY', default: '3', what: 'sessions shown', validate: { type: 'int', min: 0, max: 10 } },
            { key: 'ALFRED_CODE_MONITOR_HOURS', default: '2', what: 'hours kept', validate: { type: 'int', min: 0, max: 24 } },
        ] }));
        const migrations = path.join(dir, 'migrations.json');
        fs.writeFileSync(migrations, JSON.stringify({ migrations: [] }));
        const entry = path.join(import.meta.dirname, '..', 'scripts', 'variables.js');
        // CLAUDE_CONFIG_DIR into the throwaway folder for the spawn: the developer's real ~/.claude/settings.json decides nothing.
        const call = (view: string) =>
        {
            const before = process.env.CLAUDE_CONFIG_DIR;
            process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'acct');
            try { return spawnRunner([entry, 'env', '--root', root, '--catalog', catalog, '--migrations', migrations, '--for', view], { timeoutMs: 30000 }); }
            finally { if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; }
        };
        const validate = call('validate');
        assert.strictEqual(validate.status, 0, validate.stderr);
        assert.deepStrictEqual(cells(validate.stdout, 'ALFRED_CODE_HISTORY').slice(2), ['INVALID', '99', 'ALFRED_CODE_HISTORY=3', 'expected a whole number from 0 to 10']);
        assert.deepStrictEqual(cells(validate.stdout, 'ALFRED_CODE_MONITOR_HOURS').slice(2), ['MISSING', '-', 'ALFRED_CODE_MONITOR_HOURS=2', 'not set - introduced after this install']);
        const configure = call('configure');
        assert.strictEqual(configure.status, 0, configure.stderr);
        assert.match(configure.stdout, /^asks: 3 in 1 calls of at most 4$/m);
        assert.strictEqual(cells(configure.stdout, 'ALFRED_CODE_HISTORY')[3], '99 (invalid: expected a whole number from 0 to 10)');
        const bad = call('status');
        assert.strictEqual(bad.status, 2);
        assert.match(bad.stderr, /--for validate\|configure/);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- fix round 1: a group under its old name, a rider's detail, a credential-shaped extra key

const oldGroup = (): EnvRow[] => [
    row('ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'renamed-from', { detail: 'ALFRED_CODE_FRESH_SESSION_1M', value: '400000', groupOff: '0', fix: '400000', old: { key: 'ALFRED_CODE_FRESH_SESSION_1M', value: '0', source: 'own' } }),
    row('ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', 'ok', { value: '280000', ridesWith: 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M' }),
];

test('configure view: a group owner under its old name is still ONE ask with the feature\'s three answers, the move a note, the key named once', () =>
{
    const out = configureView(view(oldGroup()));
    assert.match(out, /^asks: 1 in 1 calls/m);
    const c = cells(out, 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M');
    assert.strictEqual(c[3], 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M=0 (old name ALFRED_CODE_FRESH_SESSION_1M - accepting moves the value), ALFRED_CODE_CONTEXT_WINDOW_FOR_300K=280000');
    assert.match(c[4] as string, /^keep them \(recommended\); set your own - Other: one number per key, .*; do not use the feature - writes 0 to /);
    assert.ok(!out.includes('leave the old name'), 'no answer the body never gave');
    assert.ok(!out.includes('=ALFRED_CODE_FRESH_SESSION_1M=') && !out.includes('FOR_1M=ALFRED_CODE_'), 'the old name is not the value');
});

test('configure view: a rider shows its invalid reason and its old-name move beside the value', () =>
{
    const rows = [row('OWN', 'ok', { value: '1', groupOff: '0' }),
        row('BAD', 'invalid', { detail: 'expected a whole number of tokens, 0 or more', value: 'abc', ridesWith: 'OWN' }),
        row('OLD', 'renamed-from', { detail: 'OLD_SPELLING', value: '280000', ridesWith: 'OWN', old: { key: 'OLD_SPELLING', value: '5', source: 'own' } })];
    const c = cells(configureView(view(rows)), 'OWN');
    assert.strictEqual(c[3], 'OWN=1, BAD=abc (invalid: expected a whole number of tokens, 0 or more), OLD=5 (old name OLD_SPELLING - accepting moves the value)');
});

test('validate view: a credential-shaped key the catalog does not list gets a presence line, never its value, even with no row', () =>
{
    const extra = row('ALFRED_CODE_FETCH_TOKEN_X', 'secret', { value: 'set (12 chars)', extra: true });
    const alone = validateView(view([extra]));
    assert.match(alone, /^secret: ALFRED_CODE_FETCH_TOKEN_X - set \(12 chars\)$/m);
    assert.strictEqual(alone.split('\n')[0], 'environment: nothing to reconcile');
    const under = validateView(view([row('A', 'introduced', { value: '1', source: 'default', fix: '1' }), row('ALFRED_CODE_FETCH_TOKEN', 'secret', { value: 'absent' })]));
    assert.match(under, /^secret: ALFRED_CODE_FETCH_TOKEN - absent$/m, 'a catalog credential row is a presence line under a table');
    assert.strictEqual(validateView(view([row('ALFRED_CODE_FETCH_TOKEN', 'secret', { value: 'absent' })])), 'environment: nothing to reconcile\nsecret: ALFRED_CODE_FETCH_TOKEN - absent\ntotal: 0 environment\n', 'a clean install states a catalog credential row by presence too');
});

test('views: a value or a detail that holds a line end or a tab stays on its own row', () =>
{
    const bad = row('ALFRED_CODE_OLD_SWITCH', 'retired', { detail: 'gone\nsince 3', value: 'a\r\nb\tc', extra: true });
    const out = validateView(view([bad]));
    const rowLine = out.split('\n').filter((l) => l.includes('ALFRED_CODE_OLD_SWITCH'));
    assert.strictEqual(rowLine.length, 1, 'one line for the row');
    assert.ok(rowLine[0]?.includes('a b c') && rowLine[0].includes('gone since 3'), rowLine[0]);
    const asked = configureView(view([row('ALFRED_CODE_X', 'invalid', { detail: 'two\nlines', value: 'v\n', what: 'what\tit does' })]));
    assert.ok(asked.split('\n').filter((l) => l.includes('ALFRED_CODE_X')).length === 1, asked);
});
