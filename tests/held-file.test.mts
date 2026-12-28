// A file another process holds: Windows refuses the rename, the read or the lock's create for a moment (hook-lock.mts).
// The refusals are made here by mocking fs, and the platform is handed in, so every system runs these rows.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { HELD_RETRIES, HELD_WAIT_MS } from '../stack/hooks/hook-lock-constants.mts';
import { lockRecord, releaseRecord } from '../stack/hooks/hook-lock.mts';
import { emptyRecord, queueFile, readQueue, saveQueue } from '../stack/hooks/mode-queue-record.mts';
import { writeModes } from '../stack/hooks/mode-settings.mts';

isolateHookSuite();
const BASE = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'held-file-')));
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

const ALWAYS = Number.MAX_SAFE_INTEGER;
const refusal = (code: string): Error => Object.assign(new Error(code), { code });
const folder = (): string => fs.mkdtempSync(path.join(BASE, 'w-'));

// `name` of fs refuses its first `times` calls on a path `match` takes; the count is every call on such a path.
function refuse(t: TestContext, name: 'renameSync' | 'readFileSync' | 'writeFileSync' | 'rmSync' | 'lstatSync',match: (args: string[]) => boolean, times: number, code = 'EPERM'): () => number
{
    const real = fs[name] as (...args: unknown[]) => unknown;
    let calls = 0;
    t.mock.method(fs, name, (...args: unknown[]) =>
    {
        if (match(args.map(String)) && ++calls <= times) throw refusal(code);
        return real(...args);
    });
    return () => calls;
}

// A project whose mode file holds one key.
function project(): { root: string; file: string; text: string; tmpLeft: () => string[] }
{
    const root = folder();
    const file = path.join(root, '.claude', 'settings.local.json');
    const text = '{\n  "env": {\n    "KEPT": "1"\n  }\n}\n';
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, text);
    return { root, file, text, tmpLeft: () => fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp')) };
}
const toModeFile = ([, to]: string[]): boolean => to!.endsWith('settings.local.json');
const save = (root: string, platform: NodeJS.Platform) => writeModes(root, { ALFRED_CODE_SCORING: '1' }, {}, platform);

test('writeModes: a rename refused twice for a moment is tried again and saved', (t) =>
{
    for (const code of ['EPERM', 'EBUSY', 'EACCES'])
    {
        const p = project();
        refuse(t, 'renameSync', toModeFile, 2, code);
        const got = save(p.root, 'win32');
        t.mock.restoreAll();
        assert.deepStrictEqual([got.why, got.changed], ['', true], code);
        assert.strictEqual(JSON.parse(fs.readFileSync(p.file, 'utf8')).env.ALFRED_CODE_SCORING, '1', code);
    }
});

test('writeModes: a rename that stays refused answers unwritable, the file unchanged and no temp file left', (t) =>
{
    const p = project();
    const calls = refuse(t, 'renameSync', toModeFile, ALWAYS);
    const got = save(p.root, 'win32');
    assert.deepStrictEqual([got.why, got.changed], ['unwritable', false]);
    assert.strictEqual(calls(), HELD_RETRIES + 1);
    assert.strictEqual(fs.readFileSync(p.file, 'utf8'), p.text);
    assert.deepStrictEqual(p.tmpLeft(), []);
});

test('writeModes: away from Windows a refused rename is not tried again, nor on Windows another error', (t) =>
{
    for (const [platform, code] of [['linux', 'EACCES'], ['darwin', 'EPERM'], ['win32', 'ENOSPC']] as const)
    {
        const p = project();
        const calls = refuse(t, 'renameSync', toModeFile, ALWAYS, code);
        assert.strictEqual(save(p.root, platform).why, 'unwritable');
        assert.strictEqual(calls(), 1, `${platform} ${code}`);
        t.mock.restoreAll();
    }
});

test('writeModes: its first read is tried again the same way', (t) =>
{
    const p = project();
    refuse(t, 'readFileSync', ([file]) => file === p.file, 2, 'EBUSY');
    const got = save(p.root, 'win32');
    t.mock.restoreAll();
    assert.deepStrictEqual([got.why, got.changed], ['', true]);
    assert.strictEqual(JSON.parse(fs.readFileSync(p.file, 'utf8')).env.KEPT, '1');
});

test('saveQueue: a rename refused twice for a moment is saved; one that stays refused leaves the record and no temp file', (t) =>
{
    const root = folder();
    const record = (at: number) => ({ ...emptyRecord(), typed: { scoring: at }, words: { scoring: 'on' } });
    const toQueue = ([, to]: string[]): boolean => path.basename(to!).startsWith('MODE-QUEUED-');
    refuse(t, 'renameSync', toQueue, 2);
    saveQueue(root, 's', record(1), 'win32');
    t.mock.restoreAll();
    assert.strictEqual(readQueue(root, 's').typed.scoring, 1);
    const calls = refuse(t, 'renameSync', toQueue, ALWAYS);
    saveQueue(root, 's', record(2), 'win32');
    assert.strictEqual(calls(), HELD_RETRIES + 1);
    assert.strictEqual(readQueue(root, 's').typed.scoring, 1);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(queueFile(root, 's'))), ['MODE-QUEUED-s.json']);
});

test('lockRecord: on Windows a create refused twice for a moment takes the lock', (t) =>
{
    for (const code of ['EPERM', 'EBUSY'])
    {
        const file = path.join(folder(), 'record.json');
        refuse(t, 'writeFileSync', ([to]) => to === `${file}.lock`, 2, code);
        const got = lockRecord([file], 'win32');
        t.mock.restoreAll();
        assert.strictEqual(got, true, code);
        assert.ok(fs.existsSync(`${file}.lock`), code);
        releaseRecord();
        assert.ok(!fs.existsSync(`${file}.lock`), code);
    }
});

test('lockRecord: a refusal that stays with no lock on disk goes to the next place, well inside the lock wait', (t) =>
{
    const [first, second] = [path.join(folder(), 'record.json'), path.join(folder(), 'record.json')];
    const calls = refuse(t, 'writeFileSync', ([to]) => to === `${first}.lock`, ALWAYS);
    const start = Date.now();
    assert.strictEqual(lockRecord([first, second], 'win32'), true);
    const took = Date.now() - start;
    assert.ok(fs.existsSync(`${second}.lock`));
    releaseRecord();
    assert.strictEqual(calls(), HELD_RETRIES + 1);
    assert.ok(took < 2000, `${took} ms`);   // LOCK_WAIT_MS is 3000
});

// The first rename onto a path `match` takes is refused, and `land` saves there in that moment.
function refuseWhileAnotherSaves(t: TestContext, match: (args: string[]) => boolean, land: () => void): void
{
    const real = fs.renameSync;
    let landed = false;
    t.mock.method(fs, 'renameSync', (from: string, to: string) =>
    {
        if (!landed && match([from, to])) { landed = true; land(); throw refusal('EPERM'); }
        real(from, to);
    });
}

test('writeModes: a save that lands while the rename is refused stands beside this one', (t) =>
{
    const p = project();
    const other = { env: { KEPT: '1', ALFRED_CODE_GUARD_LEVEL: 'high', ALFRED_CODE_AUTO_RUN: '0' }, permissions: { deny: ['Read(x)'] } };
    refuseWhileAnotherSaves(t, toModeFile, () => fs.writeFileSync(p.file, `${JSON.stringify(other, null, 2)}\n`));
    const got = save(p.root, 'win32');
    t.mock.restoreAll();
    assert.deepStrictEqual([got.why, got.changed], ['', true]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(p.file, 'utf8')), { ...other, env: { ...other.env, ALFRED_CODE_SCORING: '1' } });
    assert.deepStrictEqual(p.tmpLeft(), []);
});

test('writeModes: a file that changes before every try stays inside the one bound of tries', (t) =>
{
    const p = project();
    let calls = 0;
    t.mock.method(fs, 'renameSync', () =>
    {
        fs.writeFileSync(p.file, JSON.stringify({ env: { KEPT: String(++calls) } }));
        throw refusal('EPERM');
    });
    assert.strictEqual(save(p.root, 'win32').why, 'unwritable');
    assert.strictEqual(calls, HELD_RETRIES + 1);
    assert.deepStrictEqual(p.tmpLeft(), []);
});

test('writeModes: a throw of the plan step comes through the retry as it is, a held file\'s code included', () =>
{
    for (const [code, tries] of [['EPERM', HELD_RETRIES + 1], ['EBADF', 1]] as const)
    {
        const thrown = refusal(code);
        let reads = 0;
        const env = { get CLAUDE_CONFIG_DIR(): string { reads++; throw thrown; } };
        assert.throws(() => writeModes(project().root, { ALFRED_CODE_AUTO_COMPACT: '1' }, env, 'win32'), (e) => e === thrown);
        assert.strictEqual(reads, tries, code);
    }
});

test('writeModes: the replaced and left lists are those of the try that was saved', (t) =>
{
    const p = project();
    const env = { CLAUDE_CONFIG_DIR: folder() };
    fs.writeFileSync(p.file, JSON.stringify({ autoCompactEnabled: false, autoCompactWindow: 5 }));
    refuseWhileAnotherSaves(t, toModeFile, () => fs.writeFileSync(p.file, JSON.stringify({ autoCompactEnabled: 'x' })));
    const got = writeModes(p.root, { ALFRED_CODE_AUTO_COMPACT: '1' }, env, 'win32');
    assert.deepStrictEqual([got.why, got.replaced, got.left], ['', ['replaced autoCompactEnabled x'], []]);
});

test('writeModes: unignored says whether the saved try created the file', (t) =>
{
    for (const [before, meanwhile, unignored] of [['{}', null, true], [null, '{}', false]] as const)
    {
        const p = project();
        execFileSync('git', ['init', '-q', p.root]);
        execFileSync('git', ['-C', p.root, 'config', 'core.excludesFile', path.join(p.root, 'none')]);   // the machine's own ignores stay out
        const put = (text: string | null): void => (text === null ? fs.rmSync(p.file) : fs.writeFileSync(p.file, text));
        put(before);
        refuseWhileAnotherSaves(t, toModeFile, () => put(meanwhile));
        const got = save(p.root, 'win32');
        t.mock.restoreAll();
        assert.deepStrictEqual([got.why, got.unignored], ['', unignored], String(before));
    }
});

test('saveQueue: a save that lands while the rename is refused stands beside this one', (t) =>
{
    const root = folder();
    saveQueue(root, 's', emptyRecord());
    const file = queueFile(root, 's');
    const other = { ...emptyRecord(), offset: 7, typed: { 'guard-level': 5 }, words: { 'guard-level': 'high' }, shut: { 'guard-level': 5 } };
    refuseWhileAnotherSaves(t, ([, to]) => to === file, () => fs.writeFileSync(file, JSON.stringify(other)));
    saveQueue(root, 's', { ...emptyRecord(), typed: { scoring: 3 }, words: { scoring: 'on' } }, 'win32');
    t.mock.restoreAll();
    const got = readQueue(root, 's');
    assert.deepStrictEqual([got.offset, got.typed, got.words, got.shut],
        [7, { scoring: 3, 'guard-level': 5 }, { scoring: 'on', 'guard-level': 'high' }, { 'guard-level': 5 }]);
});

test('readQueue: a record refused twice for a moment is read', (t) =>
{
    const root = folder();
    saveQueue(root, 's', { ...emptyRecord(), typed: { scoring: 3 }, words: { scoring: 'on' } });
    const file = queueFile(root, 's');
    refuse(t, 'readFileSync', ([at]) => at === file, 2, 'EBUSY');
    assert.strictEqual(readQueue(root, 's', 'win32').typed.scoring, 3);
});

test('saveQueue: a record that stays refused to the read is not written over', (t) =>
{
    const root = folder();
    saveQueue(root, 's', { ...emptyRecord(), typed: { scoring: 3 }, words: { scoring: 'on' } });
    const file = queueFile(root, 's');
    const calls = refuse(t, 'readFileSync', ([at]) => at === file, ALWAYS, 'EBUSY');
    saveQueue(root, 's', { ...emptyRecord(), typed: { 'guard-level': 5 }, words: { 'guard-level': 'high' } }, 'win32');
    assert.strictEqual(calls(), HELD_RETRIES + 1);
    t.mock.restoreAll();
    assert.deepStrictEqual(readQueue(root, 's').typed, { scoring: 3 });
});

test('the tries of one held file leave room under 500 ms for late timers', () =>
{
    assert.ok(HELD_RETRIES * HELD_WAIT_MS <= 400, `${HELD_RETRIES} x ${HELD_WAIT_MS}`);
});

test('lockRecord: a lock that lstat cannot answer for counts as held until the deadline', (t) =>
{
    const [first, second] = [path.join(folder(), 'record.json'), path.join(folder(), 'record.json')];
    refuse(t, 'writeFileSync', ([to]) => to === `${first}.lock`, ALWAYS);
    refuse(t, 'lstatSync', ([at]) => at === `${first}.lock`, ALWAYS);
    assert.strictEqual(lockRecord([first, second], 'win32'), false);
    assert.ok(!fs.existsSync(`${second}.lock`));
});

test('lockRecord: a create refused while another holds a young lock takes it once that one lets go, never before', (t) =>
{
    const file = path.join(folder(), 'record.json');
    const lock = `${file}.lock`;
    fs.writeFileSync(lock, 'another-1234');
    const real = fs.writeFileSync;
    const seen: string[] = [];
    t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof fs.writeFileSync>) =>
    {
        if (args[0] !== lock) return real(...args);
        seen.push(fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8') : '');
        if (seen.length === HELD_RETRIES + 3) fs.rmSync(lock);   // let go: this try is still refused
        if (seen.length <= HELD_RETRIES + 3) throw refusal('EPERM');
        return real(...args);
    });
    assert.strictEqual(lockRecord([file], 'win32'), true);
    assert.deepStrictEqual(seen, [...Array<string>(HELD_RETRIES + 3).fill('another-1234'), '']);
    releaseRecord();
});

test('releaseRecord: a read and a remove refused for a moment are tried again, and another\'s lock is left', (t) =>
{
    for (const name of ['readFileSync', 'rmSync'] as const)
    {
        const file = path.join(folder(), 'record.json');
        assert.strictEqual(lockRecord([file]), true);
        refuse(t, name, ([at]) => at === `${file}.lock`, 2, 'EBUSY');
        releaseRecord('win32');
        t.mock.restoreAll();
        assert.ok(!fs.existsSync(`${file}.lock`), name);
    }
    const file = path.join(folder(), 'record.json');
    assert.strictEqual(lockRecord([file]), true);
    fs.writeFileSync(`${file}.lock`, 'another-1234');
    releaseRecord('win32');
    assert.strictEqual(fs.readFileSync(`${file}.lock`, 'utf8'), 'another-1234');
});

test('lockRecord: away from Windows a refused create goes to the next place at once', (t) =>
{
    const file = path.join(folder(), 'record.json');
    const calls = refuse(t, 'writeFileSync', ([to]) => to === `${file}.lock`, ALWAYS);
    assert.strictEqual(lockRecord([file], 'linux'), false);
    assert.strictEqual(calls(), 1);
});
