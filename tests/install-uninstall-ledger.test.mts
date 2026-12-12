// install-uninstall-ledger.test.mts - R10 UNINSTALL: the refusals and the ledger edge cases, and an earlier release's registrations.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ruleAt } from '../scripts/install/copy.mts';
import { seedRun, POSIX_ONLY, stepAt as nth, stepAt } from '../scripts/seed-sandbox.mts';
import { LISTING, RECORDING_CLAUDE, accountOf, olderRegistrations, put, type Account } from './install-uninstall-fixture.mts';

test('uninstall: a stamp from before the ledger is refused with the route to take, and nothing is touched (R10 ruling)', POSIX_ONLY, () =>
{
    const { code, err, result } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        failOk: true,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
            fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').split('\n').filter((l) => !l.startsWith('managed-')).join('\n'));
        },
        inspect: (repo) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), rule: fs.existsSync(ruleAt(repo, 'markdown-docs')) }),
    });
    assert.strictEqual(code, 1);
    assert.match(err, /predates the install ledger.*run \/alfred-code:update once .*then uninstall/);
    assert.deepStrictEqual(result, { stamp: true, rule: true });
});

test('uninstall: nothing installed is refused before anything runs', POSIX_ONLY, () =>
{
    const { code, err, calls } = seedRun('uninstall', '', { failOk: true });
    assert.strictEqual(code, 1);
    assert.match(err, /no alfred-code install here/);
    assert.deepStrictEqual(calls, []);
});

// Review finding 1: the ledger claims an entry in the FILE it was recorded for. A local-scope install
// records its secret-file denies in settings.local.json; a move back to project scope carries them into
// settings.json - but the ones the team's settings.json already held were never the stack's there, so
// uninstall leaves them.
test('uninstall after a move off local scope keeps the deny entries settings.json held before the move', POSIX_ONLY, () =>
{
    const { result, outs } = seedRun(['install', 'update', 'uninstall'], 'rule markdown-docs\n', {
        args: [['--scope', 'local'], ['--scope', 'project'], []],
        prepare: (repo) => put(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(.env)', 'Read(*.pem)', 'Bash(rm -rf:*)'] } })),
        inspect: (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
    });
    assert.deepStrictEqual(result.permissions, { deny: ['Read(.env)', 'Read(*.pem)', 'Bash(rm -rf:*)'] }, nth(outs, 2));
});

// Review finding 6: the first update of a pre-ledger install has no ledger to read, so a secret-file
// deny already in settings.json may be the team's - never claimed, so uninstall leaves it.
test('uninstall after the first update of a pre-ledger install keeps a secret-file deny the team held', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update', 'uninstall'], 'rule markdown-docs\n', {
        prepare: (repo) => put(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(.env)'] } })),
        each: (repo, i) =>
        {
            if (i !== 0) return;
            const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
            fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').split('\n').filter((l) => !l.startsWith('managed-')).join('\n'));
        },
        inspect: (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
    });
    assert.ok(result.permissions.deny.includes('Read(.env)'), JSON.stringify(result.permissions));
});

// Review finding 3: a plugin listing that is not JSON is no empty list - uninstall refuses before any
// change, so the stamp still lists what a retry must remove.
test('uninstall with an unreadable plugin listing refuses before any change', POSIX_ONLY, () =>
{
    const { code, err, calls, result } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING, failOk: true,
        each: (repo, i) => { if (i === 0) fs.writeFileSync(path.join(path.dirname(repo), 'plugins.json'), 'Error: not logged in'); },
        inspect: (repo) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), rule: fs.existsSync(ruleAt(repo, 'markdown-docs')) }),
    });
    assert.strictEqual(code, 1);
    assert.match(err, /claude plugin list --json.*run uninstall again/);
    assert.ok(!calls.some((c) => c.startsWith('plugin uninstall')), calls.join('\n'));
    assert.deepStrictEqual(result, { stamp: true, rule: true });
});

// Review finding 5: an update the settings file refused (it did not parse) wrote nothing there, so the
// ledger keeps that file's entries as the last run recorded them - once the file is fixed, uninstall
// still knows every key the stack wrote.
test('uninstall after an update over a malformed settings.json still removes every stack key', POSIX_ONLY, () =>
{
    let good = '';
    const { result, outs } = seedRun(['install', 'update', 'update', 'uninstall'], 'rule markdown-docs\n', {
        failOk: true,
        // Mode v2 stage 2: the file the stack writes, and so the one that breaks, is settings.local.json.
        each: (repo, i) =>
        {
            const file = path.join(repo, '.claude', 'settings.local.json');
            if (i === 0) { good = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, '{ broken'); }
            if (i === 1) fs.writeFileSync(file, good);
        },
        inspect: (repo) =>
        {
            const file = path.join(repo, '.claude', 'settings.local.json');
            return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
        },
    });
    assert.match(nth(outs, 1), /!! settings: \.claude\/settings\.local\.json is not valid JSON - no settings row was written or moved this run/, nth(outs, 1));
    assert.deepStrictEqual(Object.keys(result.env || {}).filter((k) => k.startsWith('ALFRED_CODE_')), [], nth(outs, 3));
    assert.ok(!result.attribution && !result.worktree, JSON.stringify(result));
});
const localServers = (account: Account): string[] => Object.values(account.projects || {}).map((p) => Object.keys(p.mcpServers || {})).flat().sort();

test('uninstall removes an earlier release\'s local-scope registrations the ledger records, and keeps one changed since and the user\'s own', POSIX_ONLY, () =>
{
    const { calls, result, outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        tools: { claude: RECORDING_CLAUDE },
        args: [['--scope', 'local'], []],
        each: (repo, i) =>
        {
            if (i === 0) olderRegistrations(repo, { ledgered: ['alfred-navigation', 'alfred-memory'], changed: ['alfred-documentation'], own: ['mine'] });
            return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
        },
        inspect: (repo) => ({ servers: localServers(accountOf(repo)), stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')) }),
    });
    const removes = calls.slice(stepAt(steps, 0)).filter((c) => /^mcp remove /.test(c)).sort();
    assert.deepStrictEqual(removes, ['mcp remove alfred-memory -s local', 'mcp remove alfred-navigation -s local'], nth(outs, 1));
    assert.deepStrictEqual(result.servers, ['alfred-documentation', 'mine'], nth(outs, 1));
    assert.match(nth(outs, 1), /mcp removed: alfred-navigation \(local scope\)/);
    assert.match(nth(outs, 1), /mcp alfred-documentation: kept - the local-scope registration changed since the stack registered it/, nth(outs, 1));
    assert.strictEqual(result.stamp, false, nth(outs, 1));
});

test('uninstall prints an earlier release\'s user-scope registrations\' remove commands and never runs them', POSIX_ONLY, () =>
{
    const { calls, result, outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        tools: { claude: RECORDING_CLAUDE },
        args: [['--scope', 'user'], []],
        each: (repo, i) =>
        {
            if (i === 0) olderRegistrations(repo, { scope: 'user', ledgered: ['chrome-control'] });
            return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
        },
        inspect: (repo) => Object.keys(accountOf(repo).mcpServers || {}).sort(),
    });
    assert.deepStrictEqual(calls.slice(stepAt(steps, 0)).filter((c) => c.startsWith('mcp remove')), [], calls.join('\n'));
    assert.deepStrictEqual(result, ['chrome-control'], nth(outs, 1));
    assert.match(nth(outs, 1), /chrome-control is registered at user scope.*claude mcp remove chrome-control -s user/);
});
