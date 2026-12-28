// install/remove-path.mts: a link goes and what it points at stays. Node 23.6.0 to 24.0.0 gets rmSync on a link wrong -
// it refuses one to a folder unless recursive, and leaves a dangling one with no error.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removePath } from '../scripts/install/remove-path.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-path-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const there = (p: string): boolean => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
// A folder holding one file, and a path beside it for the thing to remove.
function fixture()
{
    const root = fs.mkdtempSync(path.join(TMP, 'case-'));
    const folder = path.join(root, 'folder');
    fs.mkdirSync(folder);
    const file = path.join(folder, 'keep');
    fs.writeFileSync(file, 'x');
    return { folder, file, at: path.join(root, 'at'), gone: path.join(root, 'gone') };
}

// A junction needs no rights on Windows; a file link does, so that row is skipped where one cannot be made.
const LINKS = [
    { name: 'a link to a folder', target: 'folder', type: 'junction' },
    { name: 'a link to a file', target: 'file', type: 'file' },
    { name: 'a dangling link', target: 'gone', type: 'junction' },
] as const;

for (const row of LINKS)
    test(`removePath: ${row.name} goes, and its target is kept`, (t) =>
    {
        const f = fixture();
        try { fs.symlinkSync(f[row.target], f.at, row.type); }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EPERM') throw err; t.skip('this account cannot make a file link'); return; }
        removePath(f.at);
        assert.equal(there(f.at), false, 'the link is gone');
        assert.equal(fs.readFileSync(f.file, 'utf8'), 'x');
    });

test('removePath: a folder goes with what it holds, a file goes, and an absent path is no error', () =>
{
    const f = fixture();
    fs.writeFileSync(f.at, 'y');
    removePath(f.at);
    assert.equal(there(f.at), false, 'the file is gone');
    removePath(f.folder);
    assert.equal(there(f.folder), false, 'the folder is gone');
    removePath(f.gone);
});
