// One file replaced whole (scripts/install/replace-file.mts): no half file, no temp file left, and a busy target waited out.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { STEP_MS } from '../scripts/install/file-lock.mts';
import { renameBusy, replaceFile } from '../scripts/install/replace-file.mts';
import { convertVariables } from '../scripts/install/variables-convert-step.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'replace-file-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const refuse = (code: string) => (): never => { throw Object.assign(new Error(code), { code }); };

test('replaceFile writes the whole text and leaves no temp file', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'p-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, 'old');
    replaceFile(file, 'new');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'new');
    assert.deepStrictEqual(fs.readdirSync(dir), ['a.json']);
});

test('replaceFile throws what the rename threw, keeps the file and removes its temp file', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'p-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, 'old');
    assert.throws(() => replaceFile(file, 'new', refuse('EPERM')), { code: 'EPERM' });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'old');
    assert.deepStrictEqual(fs.readdirSync(dir), ['a.json']);
});

test('renameBusy tries a busy target again until its time is up, and throws any other error at once', () =>
{
    const clock = { t: 0 };
    const time = { now: () => clock.t, sleep: (ms: number) => { clock.t += ms; } };
    let calls = 0;
    renameBusy('a', 'b', { ...time, retryMs: 1000, rename: () => { calls += 1; if (calls < 3) refuse('EBUSY')(); } });
    assert.deepStrictEqual([calls, clock.t], [3, 2 * STEP_MS], 'two waits, then the rename holds');

    clock.t = 0;
    assert.throws(() => renameBusy('a', 'b', { ...time, retryMs: 2 * STEP_MS, rename: refuse('EACCES') }), { code: 'EACCES' });
    assert.strictEqual(clock.t, 2 * STEP_MS, 'the wait ends at its limit');

    clock.t = 0;
    assert.throws(() => renameBusy('a', 'b', { ...time, retryMs: 1000, rename: refuse('ENOENT') }), { code: 'ENOENT' });
    assert.strictEqual(clock.t, 0, 'no wait for an error that will not pass');
});

// The empty variables.json of an old file with no key in it goes in through a temp file: a rename Windows refuses (a scanner holds
// the name open) leaves the old file alone, and no temp file.
test('a conversion whose empty variables.json cannot be renamed into place leaves no temp file behind', (t) =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'p-'));
    const dataDir = path.join(root, '.alfred');
    const old = path.join(dataDir, '.variables');
    fs.mkdirSync(dataDir);
    fs.writeFileSync(old, '# only a comment\n');
    t.mock.method(fs, 'renameSync', refuse('EPERM'));
    const r = convertVariables({ dataDir, scope: 'project', projectRoot: root, log: () => {}, ledgerRows: {}, timing: { retryMs: 0 } });
    t.mock.restoreAll();
    assert.strictEqual(r.state, 'left');
    assert.deepStrictEqual(fs.readdirSync(dataDir), ['.variables']);
    assert.strictEqual(fs.readFileSync(old, 'utf8'), '# only a comment\n', 'the old file stands');
});

test('the replaced file keeps the mode it had, whatever the umask', { skip: process.platform === 'win32' && 'modes need posix' }, () =>
{
    const file = path.join(fs.mkdtempSync(path.join(TMP, 'mode-')), 'a');
    for (const mode of [0o600, 0o664])
    {
        fs.writeFileSync(file, 'old');
        fs.chmodSync(file, mode);
        replaceFile(file, 'new');
        assert.strictEqual(fs.statSync(file).mode & 0o777, mode);
    }
});

test('a volume with no modes refuses the chmod, and the write still lands', (t) =>
{
    const file = path.join(fs.mkdtempSync(path.join(TMP, 'modeless-')), 'a');
    fs.writeFileSync(file, 'old');
    t.mock.method(fs, 'chmodSync', refuse('ENOTSUP'));
    replaceFile(file, 'new');
    t.mock.restoreAll();
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'new');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ['a']);
});
