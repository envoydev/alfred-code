// hook-prelude-bytes.test.mts - readSpan, the one bounded read the transcript reads and the log cap share.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSpan } from '../stack/hooks/hook-prelude-bytes.mts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-prelude-bytes-'));
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

test('readSpan gives the bytes asked for, and zeros past the end of the file', () =>
{
    const file = path.join(dir, 'rows');
    fs.writeFileSync(file, 'one\ntwo\n');
    assert.strictEqual(readSpan(file, 4, 3).toString('utf8'), 'two');
    assert.strictEqual(readSpan(file, 0, 0).length, 0);
    assert.strictEqual(readSpan(file, 4, 6).toString('latin1'), 'two\n\0\0');
});

test('readSpan throws for a file that is not there', () =>
{
    assert.throws(() => readSpan(path.join(dir, 'gone'), 0, 4), { code: 'ENOENT' });
});
