// install-renames suite, part 'settings-writer' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeSettings } from '../scripts/install/settings.mts';
import { RENAMED, skill, LOCAL_DENY } from './install-renames-fixture.mts';

// ---------- the writer ----------

test('settings writer: a renamed seat\'s deny row goes, a skillOverrides key moves to the new name, the user\'s own entries stay', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({
            env: { MY_OWN_KEY: 'mine' },
            skillOverrides: { 'project-stack-usage-analyzer': 'off', 'my-own-skill': 'name-only' },
            permissions: { deny: [
                'Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)',
                'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)',
            ] },
        }, null, 2));
        const logs: string[] = [];
        const run = () => writeSettings({ file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.deepStrictEqual(data.permissions.deny.slice().sort(), ['Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)']);
        assert.deepStrictEqual(data.skillOverrides, { 'capture-usage-report': 'off', 'my-own-skill': 'name-only' });
        assert.strictEqual(data.env.MY_OWN_KEY, 'mine', "the user's own settings key survives");
        assert.ok(logs.some((m) => /agent deny rows removed .*ci-failure-diagnoser, runtime-failure-diagnoser/.test(m)), logs.join('\n'));
        assert.ok(logs.some((m) => /skillOverrides project-stack-usage-analyzer .*capture-usage-report/.test(m)), logs.join('\n'));
        const again = JSON.stringify(data);
        const second = run();
        assert.strictEqual(second.written, false, 'a second run changes nothing');
        assert.strictEqual(fs.readFileSync(file, 'utf8').trim(), JSON.stringify(JSON.parse(again), null, 2));
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('settings writer: a skillOverrides value already set under the new name wins over the old key', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: { 'project-quality-loop': 'off', 'loop-quality': 'on' } }));
        writeSettings({ file, renamed: RENAMED, log: () => {}, note: (m: string) => assert.fail(m) });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, { 'loop-quality': 'on' });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('settings writer: a personal skillOverrides switch-off in settings.local.json follows the rename there, and nothing moves to the shared file', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(file, JSON.stringify({ env: {} }));
        // one switch per type: the merged skill is switched off only where all three were
        const olds = { 'project-quality-loop': 'off', 'project-architecture-quality-loop': 'off', 'project-test-coverage-loop': 'off' };
        fs.writeFileSync(localFile, JSON.stringify({ skillOverrides: { ...olds, 'my-own-skill': 'off' }, MY_LOCAL_KEY: 1 }));
        const logs: string[] = [];
        // Mode v2 stage 2: the run writes settings.local.json at every scope (writeSettings' `localFile` is gone), and
        // settings.json is the shared file its stale-row pass reads.
        const run = () => writeSettings({ file: localFile, sharedFile: file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const local = JSON.parse(fs.readFileSync(localFile, 'utf8'));
        assert.deepStrictEqual(local.skillOverrides, { 'my-own-skill': 'off', 'loop-quality': 'off' });
        assert.strictEqual(local.MY_LOCAL_KEY, 1, "the user's own local key survives");
        assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, undefined, 'a personal switch-off stays personal');
        assert.ok(logs.some((m) => /settings\.local\.json: skillOverrides project-quality-loop re-keyed loop-quality/.test(m)), logs.join('\n'));
        const before = fs.readFileSync(localFile, 'utf8');
        run();
        assert.strictEqual(fs.readFileSync(localFile, 'utf8'), before, 'a second run changes nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('settings writer (I1): a seat deny in settings.local.json is taken out there, and the shared file gains none of it', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(file, JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }));
        fs.writeFileSync(localFile, JSON.stringify({ permissions: { deny: LOCAL_DENY }, MY_LOCAL_KEY: 1 }));
        const logs: string[] = [];
        // Mode v2 stage 2: the run writes settings.local.json at every scope; settings.json is the shared file.
        const run = () => writeSettings({ file: localFile, sharedFile: file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const local = JSON.parse(fs.readFileSync(localFile, 'utf8'));
        assert.deepStrictEqual(local.permissions.deny, ['Bash(my-own:*)'], local.permissions.deny.join('\n'));
        assert.strictEqual(local.MY_LOCAL_KEY, 1);
        const shared = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.ok(!((shared.permissions || {}).deny || []).some((d: string) => /diagnoser/.test(d)), `a personal switch-off moved into the shared file: ${JSON.stringify(shared.permissions)}`);
        assert.strictEqual(shared.env.MY_OWN_KEY, 'mine');
        assert.ok(logs.some((m) => /^ {2}settings\.local\.json: agent deny rows removed .*ci-failure-diagnoser/.test(m)), logs.join('\n'));
        const before = [fs.readFileSync(file, 'utf8'), fs.readFileSync(localFile, 'utf8')];
        run();
        assert.deepStrictEqual([fs.readFileSync(file, 'utf8'), fs.readFileSync(localFile, 'utf8')], before, 'a second run changes nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
// C3 (R133 b): at local scope settings.json is never written, so an old-keyed skillOverrides there was
// neither re-keyed nor reported - the switch-off silently stopped applying. The deny half's shape: the
// new key goes into settings.local.json with the same value, and one line names the shared entry.
test('settings writer: at local scope an old skillOverrides key in settings.json is set under the new name in settings.local.json, with a line (C3)', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-c3-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        const olds = { 'project-quality-loop': 'off', 'project-architecture-quality-loop': 'off', 'project-test-coverage-loop': 'off' };
        const shared = { skillOverrides: { ...olds, 'project-solve-task': 'off', 'my-own-skill': 'off' } };
        fs.writeFileSync(sharedFile, JSON.stringify(shared));
        fs.writeFileSync(localFile, JSON.stringify({ skillOverrides: { 'task-solve': 'on' } }));
        const logs: string[] = [];
        const opts = { file: localFile, renamed: RENAMED, inheritedOverrides: shared.skillOverrides, note: (m: string) => assert.fail(m) };
        writeSettings({ ...opts, log: (m: string) => logs.push(m) });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(localFile, 'utf8')).skillOverrides, { 'task-solve': 'on', 'loop-quality': 'off' }, 'the user\'s switch-off stopped applying');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(sharedFile, 'utf8')), shared, 'settings.json is never written at local scope');
        const text = logs.join('\n');
        assert.match(text, /settings\.local\.json: settings\.json still names skillOverrides project-quality-loop - set as loop-quality in settings\.local\.json; a local-scope run never writes settings\.json, a project-scope update re-keys it/);
        assert.doesNotMatch(text, /project-solve-task/, 'a new name the local file already sets wins, silently');
        const before = fs.readFileSync(localFile, 'utf8');
        const again: string[] = [];
        writeSettings({ ...opts, log: (m: string) => again.push(m) });
        assert.strictEqual(fs.readFileSync(localFile, 'utf8'), before, 'a re-run writes nothing');
        assert.doesNotMatch(again.join('\n'), /still names skillOverrides/, 'a re-run says nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
