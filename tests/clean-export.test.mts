import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { cleanExport } from '../scripts/clean-export.mts';

// A temp repository the test context removes after the test, pass or fail.
function fixture(t: TestContext)
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, '.gitignore'), '.mcp.json\nnode_modules/\n');
    fs.mkdirSync(path.join(repo, 'stack'));
    fs.writeFileSync(path.join(repo, 'stack', 'a.md'), 'committed\n');
    git('add', '-A');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
    // the three shapes that matter: a tracked file changed in the tree, an ignored file, an untracked one
    fs.writeFileSync(path.join(repo, 'stack', 'a.md'), 'working tree\n');
    fs.writeFileSync(path.join(repo, '.mcp.json'), '{"mcpServers":{"local":{}}}\n');
    fs.writeFileSync(path.join(repo, 'scratch.txt'), 'untracked\n');
    return { repo, dest: path.join(tmp, 'out') };
}

test('the export carries tracked files at their WORKING-TREE content, not HEAD', (t) => {
    const { repo, dest } = fixture(t);
    const result = cleanExport(repo, dest);
    assert.strictEqual(fs.readFileSync(path.join(dest, 'stack', 'a.md'), 'utf8'), 'working tree\n',
        'the matrix proves THIS working tree, so the export must carry it');
    assert.ok(result.files >= 2, 'it reports how many files it wrote');
});

test('the export carries no ignored and no untracked file - the S9c leak', (t) => {
    const { repo, dest } = fixture(t);
    cleanExport(repo, dest);
    assert.ok(!fs.existsSync(path.join(dest, '.mcp.json')),
        'a machine-local .mcp.json at the root would register this repo\'s own servers into the temp project');
    assert.ok(!fs.existsSync(path.join(dest, 'scratch.txt')), 'nor any other untracked file');
    assert.ok(fs.existsSync(path.join(dest, '.gitignore')), 'a tracked dotfile still comes over');
});

test('a re-export into the same destination replaces it rather than merging', (t) => {
    const { repo, dest } = fixture(t);
    cleanExport(repo, dest);
    fs.writeFileSync(path.join(dest, 'stale.txt'), 'left over\n');
    cleanExport(repo, dest);
    assert.ok(!fs.existsSync(path.join(dest, 'stale.txt')), 'a stale file from an earlier export is gone');
});

test('a destination that is no earlier export is refused with every file kept - the exported repo above all', (t) => {
    const { repo, dest } = fixture(t);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'notes.txt'), 'keep me\n');
    assert.throws(() => cleanExport(repo, dest), /not an empty folder and not an earlier export/);
    assert.strictEqual(fs.readFileSync(path.join(dest, 'notes.txt'), 'utf8'), 'keep me\n');
    // One argument is the destination: `clean-export.mts .` typed in a repo names the repo itself.
    const script = path.join(import.meta.dirname, '..', 'scripts', 'clean-export.mts');
    const typed = spawnSync(process.execPath, [script, '.'], { cwd: repo, encoding: 'utf8' });
    assert.strictEqual(typed.status, 1, typed.stderr);
    assert.match(typed.stderr, /not an earlier export/);
    assert.ok(fs.existsSync(path.join(repo, '.git')) && fs.existsSync(path.join(repo, 'scratch.txt')), 'the repo and its untracked files are still there');
});

test('a file mode is preserved - an installer script has to stay executable', { skip: process.platform === 'win32' && 'no mode bits on Windows' }, (t) => {
    const { repo, dest } = fixture(t);
    const script = path.join(repo, 'run.sh');
    fs.writeFileSync(script, '#!/bin/sh\necho hi\n', { mode: 0o755 });
    execFileSync('git', ['-C', repo, 'add', 'run.sh'], { stdio: 'ignore' });
    cleanExport(repo, dest);
    assert.ok(fs.statSync(path.join(dest, 'run.sh')).mode & 0o111, 'the executable bit survives the export');
});

test('a non-repository source fails loudly', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    assert.throws(() => cleanExport(tmp, path.join(tmp, 'out')), /not a git repository|git/i);
});

test('the export carries a RELEASE-SOURCE, because it has no .git for the installer to read', (t) => {
    const { repo, dest } = fixture(t);
    const result = cleanExport(repo, dest);
    const said = fs.readFileSync(path.join(dest, 'RELEASE-SOURCE'), 'utf8');
    assert.match(said, /^sha: [0-9a-f]{40}$/m, 'the installer reads sha: from it, and writes no stamp without one');
    assert.match(said, /^ref: .+$/m);
    assert.match(said, /^source: clean-export$/m);
    assert.match(said, /^tree: working-tree$/m, 'the fixture has uncommitted changes, and the file says so');
    assert.strictEqual(result.sha.length, 40);
    assert.ok(!fs.existsSync(path.join(dest, '.git')), 'and no .git, which is the whole point');
});
