// refreshBelow with a `release` and no `compare` (audit 2026-12-04, B36-D5-1): the plural-key rewrite cannot judge a
// project below without a comparator, so it holds - the same answer olderProjectLines gives - and never throws.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as wsLib from '../scripts/install/workspace.mts';

test('a release with no comparator holds the plural rewrite and throws nothing, a project below is stamped or not', (t) =>
{
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-nocmp-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const stampAt = (rel: string, version: string) =>
    {
        const dir = path.join(root, ...rel.split('/').filter(Boolean), '.claude');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'alfred-code.stamp'), `version: ${version}\nscope: project\n`);
    };
    const file = path.join(root, '.alfred', 'workspace.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ignore: { rule: ['a'] } }, null, 2)}\n`);
    stampAt('', '3.11.0');
    stampAt('below/api', '3.10.0');
    const before = fs.readFileSync(file, 'utf8');
    const lines: string[] = [];
    const run = (release: string): void => { wsLib.refreshBelow({ projectRoot: root, env: { ALFRED_CODE_WORKSPACE: '0' }, log: (l) => lines.push(l), release }); };
    assert.doesNotThrow(() => run('3.11.0'));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'the file keeps its singular bytes');
    assert.deepStrictEqual(lines.filter((l) => l.includes('workspace.json')), [], 'no hold line: nothing was compared');
});
