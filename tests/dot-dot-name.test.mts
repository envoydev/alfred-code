// A folder named `..api` is a folder, not a step up: only a relative path that IS `..` or starts with `..` and a separator
// leaves a folder. Held for the exported readers one by one, and for every other place by the spelling itself.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { shownPath } from '../scripts/init-plan/captures.mts';
import { docsVerdict } from '../scripts/git-hygiene/lines.mts';
import { fileRel, relOf } from '../stack/hooks/plan-status-plan.mts';
import { inside } from '../stack/hooks/preferences-session-paths.mts';
import { docLabel } from '../stack/skills/capture-awareness/scripts/awareness-io.mts';
import { insideOf } from '../stack/skills/capture-quality/scripts/quality-state-lines.mts';

const ROOT = path.resolve('made-up', 'project');
const at = (...parts: string[]): string => path.join(ROOT, ...parts);

test('a path under a folder named `..api` is inside, as under `api`, and a step up is still outside', () =>
{
    for (const name of ['api', '..api'])
    {
        const file = at(name, 'a.md');
        assert.strictEqual(shownPath(ROOT, file), `${name}/a.md`);
        assert.strictEqual(relOf(ROOT, at(name)), `${name}/`);
        assert.strictEqual(fileRel(ROOT, file), `${name}/a.md`);
        assert.strictEqual(inside(ROOT, file), true, name);
        assert.strictEqual(docLabel(ROOT, file), `${name}/a.md`);
        assert.strictEqual(insideOf(ROOT, file), `${name}/a.md`);
    }
    const up = path.resolve(ROOT, '..', 'other', 'a.md');
    assert.strictEqual(shownPath(ROOT, up), up.split(path.sep).join('/'));
    assert.strictEqual(inside(ROOT, up), false);
    assert.strictEqual(inside(ROOT, path.dirname(ROOT)), false, '`..` itself');
    assert.strictEqual(insideOf(ROOT, up), null);
    assert.strictEqual(fileRel(ROOT, up), up.split(path.sep).join('/'));
});

test('the data root under `..docs` is judged as one under `docs`', () =>
{
    const verdict = (docsPath: string) => docsVerdict({ root: '.alfred', docsPath, versioning: 'git', fromWorkspace: false, child: () => false } as unknown as Parameters<typeof docsVerdict>[0]);
    assert.deepStrictEqual(verdict('.alfred/..docs'), verdict('.alfred/docs'));
    assert.notDeepStrictEqual(verdict('elsewhere/docs'), verdict('.alfred/docs'));
});

// The bare spelling takes `..api` for a step up. The files whose names hold 'secret', and three closed hook files, are not read.
const CLOSED = /secret|^(?:guard-cross-project-write-command|shell-writes-state|shell-writes-find)\.mts$/;
const REPO = path.join(import.meta.dirname, '..');
const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : /\.(?:mts|js|mjs)$/.test(entry.name) && !CLOSED.test(entry.name) ? [path.join(dir, entry.name)] : []));

test('no script, hook or skill takes a name that starts with two dots for a step up', () =>
{
    const bare = ['scripts', 'stack', 'setup-plugin'].flatMap((dir) => filesUnder(path.join(REPO, dir))).flatMap((file) =>
        fs.readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
            (/\.startsWith\((['"`])\.\.\1\)/.test(line) ? [`${path.relative(REPO, file).split(path.sep).join('/')}:${i + 1}`] : [])));
    assert.deepStrictEqual(bare, []);
});
