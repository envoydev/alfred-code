// The shared ignore-file writer (scripts/core/ignore-file.mts): the append that never follows a link at its last name, and the read that never blocks on a pipe.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendSafely } from '../scripts/core/ignore-file.mts';
import { POSIX_NOT_ROOT } from '../scripts/cursor-rules-sync-fixture.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ignore-file-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const at = (name: string): string => path.join(TMP, `${name}-${n += 1}`);

test('appendSafely makes an absent file and its folder, and appends to a plain one', () =>
{
    const made = path.join(at('dir'), 'sub', 'exclude');
    assert.strictEqual(appendSafely(made, 'a\n'), null);
    assert.strictEqual(appendSafely(made, 'b\n'), null);
    assert.strictEqual(fs.readFileSync(made, 'utf8'), 'a\nb\n');
});

test('appendSafely refuses a link at the last name and writes nothing to its target', POSIX_NOT_ROOT, () =>
{
    const target = at('target');
    fs.writeFileSync(target, 'keep\n');
    const link = at('link');
    fs.symlinkSync(target, link);
    assert.match(appendSafely(link, 'x\n', 'the .gitignore') ?? '', /the \.gitignore is a link/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep\n');
    const dangling = at('dangling');
    fs.symlinkSync(at('nowhere'), dangling);
    assert.match(appendSafely(dangling, 'x\n') ?? '', /is a link/);
    assert.ok(!fs.existsSync(at('nowhere')), 'a dangling link is not made good');
});

// With a reader on the pipe the open succeeds, so only the check on the open file stops the write.
test('appendSafely refuses a pipe that has a reader, and writes nothing into it', POSIX_NOT_ROOT, () =>
{
    const fifo = at('fifo');
    execFileSync('mkfifo', [fifo]);
    const reader = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try
    {
        assert.match(appendSafely(fifo, 'x\n', 'the exclude file') ?? '', /the exclude file is not a regular file/);
        const probe = Buffer.alloc(8);
        let got = 0;
        try { got = fs.readSync(reader, probe, 0, 8, null); } catch { got = 0; }   // EAGAIN: nothing in the pipe
        assert.strictEqual(got, 0, 'nothing was written into the pipe');
    }
    finally { fs.closeSync(reader); }
});

test('appendSafely refuses a folder where the file should be', () =>
{
    const folder = at('folder');
    fs.mkdirSync(folder);
    // POSIX refuses the open itself (EISDIR); Windows opens a folder, and the check on the open file refuses it.
    let refused: string | null;
    try { refused = appendSafely(folder, 'x\n'); }
    catch (error) { refused = (error as NodeJS.ErrnoException).code ?? ''; }
    assert.match(refused ?? '', /^EISDIR$|is not a regular file/);
    assert.deepStrictEqual(fs.readdirSync(folder), [], 'nothing was written');
});

test('a read of a pipe or of a link to one gives a reason and does not block', POSIX_NOT_ROOT, () =>
{
    const fifo = at('fifo');
    execFileSync('mkfifo', [fifo]);
    const link = at('fifo-link');
    fs.symlinkSync(fifo, link);
    const code = `import { peekIgnoreText, readIgnoreFile } from ${JSON.stringify(new URL('../scripts/core/ignore-file.mts', import.meta.url).href)};
        console.log(JSON.stringify({ peek: peekIgnoreText(${JSON.stringify(link)}), read: readIgnoreFile(${JSON.stringify(fifo)}), linked: readIgnoreFile(${JSON.stringify(link)}) }));`;
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 }));
    assert.strictEqual(out.peek, null);
    assert.match(out.read.fail, /not a regular file/);
    assert.match(out.linked.fail, /is a link/);
});
