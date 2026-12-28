// scripts/core/paths.mts and scripts/core/text-files.mts: how the scripts name a path, tell what lies inside a folder and read a text.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInside, relPosix } from '../scripts/core/paths.mts';
import { readCapped } from '../scripts/core/text-files.mts';
import { MAX_TEXT_BYTES } from '../scripts/core/text-files-constants.mts';

test('relPosix names a file with forward slashes', () =>
{
    assert.strictEqual(relPosix(path.join('a', 'b'), path.join('a', 'b', 'c', 'd.ts')), 'c/d.ts');
    assert.strictEqual(relPosix('a', 'a'), '');
});

test('isInside: the folder and what is below it, not a sibling that starts with two dots', () =>
{
    assert.ok(isInside('/p', '/p', path.posix));
    assert.ok(isInside('/p', '/p/a/b', path.posix));
    assert.ok(isInside('/p', '/p/..a', path.posix));
    assert.ok(!isInside('/p', '/q', path.posix));
    assert.ok(!isInside('/p', '/p-x', path.posix));
    assert.ok(!isInside('/p/a', '/p', path.posix));
});

test('isInside: a file on another Windows drive is outside', () =>
{
    assert.ok(!isInside('D:\\work\\project', 'C:\\account\\leak.txt', path.win32));
    assert.ok(isInside('D:\\work\\project', 'D:\\work\\project\\a.txt', path.win32));
});

test('readCapped: the text without its byte order mark, null over the cap and for no file', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-paths-'));
    try
    {
        const file = path.join(dir, 'a.json');
        fs.writeFileSync(file, '\uFEFF{}');
        assert.strictEqual(readCapped(file), '{}');
        fs.writeFileSync(file, 'x'.repeat(MAX_TEXT_BYTES));
        assert.strictEqual(readCapped(file)?.length, MAX_TEXT_BYTES);
        fs.writeFileSync(file, 'x'.repeat(MAX_TEXT_BYTES + 1));
        assert.strictEqual(readCapped(file), null);
        assert.strictEqual(readCapped(path.join(dir, 'none')), null);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
