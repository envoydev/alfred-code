// The stack's settings raise Claude Code's skill listing budget (`skillListingBudgetFraction`, 0.01 by default) to 0.02, so
// the stack's skill descriptions fit a 200K window: at 1% the listing held 8 of 27 descriptions on a TypeScript install and
// 7 of 40 on a .NET one (docs.claude.com skills page, 'Skill descriptions are cut short'). The key is any-file, a number
// above 0 and at most 1 (code.claude.com/docs/en/settings-reference). Add-only, like worktree.baseRef: a value the user set
// stays, in this file, in settings.json beside it or in the account file under it. The update writes it into an older
// install because the settings pass runs on every installer run and the row is ledgered the same way.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert';

import environment from '../meta/environment.json' with { type: 'json' };
import { SKILL_BUDGET_FRACTION, SKILL_BUDGET_KEY } from '../scripts/install/skill-budget-constants.mts';
import * as stamp from '../scripts/install/stamp-command.mts';

const require = createRequire(import.meta.url);
type Opts = Record<string, unknown>;
type Hashes = Record<string, string>;
interface Written { written: boolean, refused: boolean, managed: { settings: Record<string, Hashes> } }
const { writeSettings, removeManagedSettings } = require('../scripts/install/settings.mts') as {
    writeSettings: (opts: Opts) => Written,
    removeManagedSettings: (opts: Opts) => unknown,
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-skill-budget-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const MIGRATIONS = { renames: [], retired: [], reseed: [] };
const NO_LEDGER = { env: {}, deny: [], hooks: [] };
const OWN_VALUE = 0.05;

let seq = 0;
function settingsFile(initial?: string | object): string
{
    const dir = path.join(TMP, `s-${seq++}`, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'settings.local.json');
    if (initial !== undefined) fs.writeFileSync(file, typeof initial === 'string' ? initial : JSON.stringify(initial, null, 2));
    return file;
}

function write(file: string, opts: Opts = {})
{
    const logs: string[] = [];
    const result = writeSettings({ file, catalog: environment.env, migrations: MIGRATIONS, log: (m: string) => logs.push(m), note: () => {}, skillBudget: {}, ...opts });
    let data: Record<string, unknown> | null = null;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; }
    catch { data = null; }
    return { result, logs, data };
}

test('skill budget: the key and the fraction are the documented ones', () =>
{
    assert.strictEqual(SKILL_BUDGET_KEY, 'skillListingBudgetFraction');
    assert.strictEqual(SKILL_BUDGET_FRACTION, 0.02);
});

test('skill budget: a fresh install writes 0.02 and says so', () =>
{
    const { data, logs } = write(settingsFile({}));
    assert.strictEqual(data?.[SKILL_BUDGET_KEY], SKILL_BUDGET_FRACTION);
    assert.ok(logs.some((m) => m.includes(SKILL_BUDGET_KEY)), logs.join(' | '));
});

test('skill budget: an update over a file without the key adds it once, keeps the other keys, and a re-run changes nothing', () =>
{
    const file = settingsFile({ model: 'mine', permissions: { allow: ['Bash(ls)'] } });
    const first = write(file);
    assert.strictEqual(first.data?.[SKILL_BUDGET_KEY], SKILL_BUDGET_FRACTION);
    assert.strictEqual(first.data?.model, 'mine');
    assert.deepStrictEqual((first.data?.permissions as { allow?: unknown } | undefined)?.allow, ['Bash(ls)']);
    const bytes = fs.readFileSync(file, 'utf8');
    const again = write(file);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), bytes, 'a second run changes nothing');
    assert.ok(!again.logs.some((m) => m.includes(SKILL_BUDGET_KEY)), again.logs.join(' | '));
});

test('skill budget: a value the user set stays - in the file, in settings.json beside it, in the account file under it', () =>
{
    assert.strictEqual(write(settingsFile({ [SKILL_BUDGET_KEY]: OWN_VALUE })).data?.[SKILL_BUDGET_KEY], OWN_VALUE, 'the file holds it');
    const beside = write(settingsFile({}), { skillBudget: { inherited: { [SKILL_BUDGET_KEY]: OWN_VALUE } } });
    assert.ok(!(beside.data && Object.hasOwn(beside.data, SKILL_BUDGET_KEY)), 'settings.json holds it: a local seed would hide it');
    const under = write(settingsFile({}), { skillBudget: { account: { [SKILL_BUDGET_KEY]: OWN_VALUE } } });
    assert.ok(!(under.data && Object.hasOwn(under.data, SKILL_BUDGET_KEY)), 'the account file holds it: a project seed would hide it');
    assert.strictEqual(write(settingsFile({ [SKILL_BUDGET_KEY]: 'x' })).data?.[SKILL_BUDGET_KEY], 'x', 'a value of any shape is the user\'s');
});

test('skill budget: nothing is written when the install does not ask for it', () =>
{
    assert.ok(!Object.hasOwn(write(settingsFile({}), { skillBudget: null }).data ?? {}, SKILL_BUDGET_KEY));
});

test('skill budget: a settings file that is not JSON keeps the installer\'s behaviour - refused, left untouched', () =>
{
    const file = settingsFile('{ not json');
    const { result } = write(file);
    assert.strictEqual(result.refused, true);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ not json');
});

test('skill budget: the ledger lists the key when this run wrote it or the ledger had it, never the user\'s own', () =>
{
    const ledger = (prior: unknown) => ({ ledger: { prior, releaseHooks: [] } });
    const row = (r: Written) => (r.managed.settings['settings.local.json'] ?? {})[SKILL_BUDGET_KEY];
    const hash = stamp.valueHash(JSON.stringify(SKILL_BUDGET_FRACTION));
    assert.strictEqual(row(write(settingsFile({}), ledger(null)).result), hash);
    assert.strictEqual(row(write(settingsFile({ [SKILL_BUDGET_KEY]: SKILL_BUDGET_FRACTION }), ledger(null)).result), undefined, 'the user set it first');
    const listed = { ...NO_LEDGER, settings: { 'settings.local.json': { [SKILL_BUDGET_KEY]: hash } } };
    assert.strictEqual(row(write(settingsFile({ [SKILL_BUDGET_KEY]: SKILL_BUDGET_FRACTION }), ledger(listed)).result), hash, 'listed at the value written');
    assert.strictEqual(row(write(settingsFile({ [SKILL_BUDGET_KEY]: OWN_VALUE }), ledger(listed)).result), undefined, 'edited since: the user\'s');
});

test('skill budget: the stamp ledger keeps the row, and uninstall takes it out while a changed value stays', () =>
{
    const hash = stamp.valueHash(JSON.stringify(SKILL_BUDGET_FRACTION));
    const line = stamp.settingsLine({ 'settings.local.json': { [SKILL_BUDGET_KEY]: hash } });
    const file = path.join(TMP, `stamp-${seq++}`);
    fs.writeFileSync(file, `managed-settings: ${line}\n`);
    const read = stamp.readLedger(file);
    assert.deepStrictEqual(read?.settings, { 'settings.local.json': { [SKILL_BUDGET_KEY]: hash } });

    const dir = path.join(TMP, `rm-${seq++}`, '.claude');
    fs.mkdirSync(dir, { recursive: true });
    const local = path.join(dir, 'settings.local.json');
    const ledger = { ...NO_LEDGER, settings: { 'settings.local.json': { [SKILL_BUDGET_KEY]: hash } } };
    fs.writeFileSync(local, JSON.stringify({ model: 'mine', [SKILL_BUDGET_KEY]: SKILL_BUDGET_FRACTION }));
    removeManagedSettings({ claudeDir: dir, ledger, log: () => {} });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { model: 'mine' });
    fs.writeFileSync(local, JSON.stringify({ [SKILL_BUDGET_KEY]: OWN_VALUE }));
    removeManagedSettings({ claudeDir: dir, ledger, log: () => {} });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { [SKILL_BUDGET_KEY]: OWN_VALUE }, 'a changed value is the user\'s');
});
