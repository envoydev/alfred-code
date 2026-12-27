// A folder named `..api` is a folder, not a step up: only a relative path that IS `..` or starts with `..` and a separator
// leaves a folder. Held for the exported readers one by one, and for every other place by the spelling itself.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { shownPath } from '../scripts/init-plan/captures.mts';
import { docsVerdict } from '../scripts/git-hygiene/lines.mts';
import { fileRel, relOf } from '../stack/hooks/plan-status-plan.mts';
import { inside } from '../stack/hooks/preferences-session-paths.mts';
import { variablesTrust } from '../stack/hooks/variables-trust.mts';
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

// From one Windows drive to another the relative path is the other drive's own absolute path, which starts with no `..`.
// These readers take no path flavour, so the spelling is held: a line that tests for a step up tests for an absolute path too.
test('no reader takes a path on another Windows drive for one inside its folder', () =>
{
    assert.ok(path.win32.isAbsolute(path.win32.relative('C:\\a', 'D:\\b')), 'the case these lines stand for');
    const sites: Record<string, number> = {
        'stack/hooks/docs-session-domains.mts': 1, 'stack/hooks/docs-session-pretool.mts': 1, 'stack/hooks/docs-versioning.mts': 1,
        'stack/hooks/docs-files.mts': 1, 'stack/hooks/docs-session-ledger.mts': 1, 'stack/hooks/docs-session-record.mts': 1,
        'stack/hooks/docs-session-targets.mts': 2, 'stack/hooks/guard-ungated-commit-places.mts': 1,
        'stack/skills/capture-awareness/scripts/awareness-io.mts': 1,
    };
    const wrong: string[] = [];
    for (const [file, count] of Object.entries(sites))
    {
        // the one line left out builds the prefixes a ref may start with, and decides nothing about a folder
        const tests = fs.readFileSync(path.join(REPO, file), 'utf8').split('\n').filter((line) => /[=!]== '\.\.'/.test(line) && !line.includes('`./${rel}/`'));
        const guarded = tests.filter((line) => /isAbsolute\(/.test(line)).length;
        if (tests.length !== count || guarded !== count) wrong.push(`${file}: ${guarded} of ${tests.length} tests an absolute path, ${count} expected`);
    }
    assert.deepStrictEqual(wrong, []);
});

// The one place where another drive is NOT read as outside: an outside file skips the walk over its parent folders for a
// link, and a file that walk clears can open folders. So a file on another drive takes the walk.
test('a variables file on another drive still has its parent folders read for a link', (t) =>
{
    const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'trust-drive-')));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const project = path.join(tmp, 'project');
    const elsewhere = path.join(tmp, 'elsewhere');
    fs.mkdirSync(project);
    fs.mkdirSync(path.join(elsewhere, 'data'), { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'data', 'variables.json'), '{}\n');
    fs.symlinkSync(elsewhere, path.join(tmp, 'link'), 'junction');
    const through = path.join(tmp, 'link', 'data', 'variables.json');
    // between two drives Windows answers with the target itself
    const relative = path.relative;
    t.mock.method(path, 'relative', (from: string, to: string) => (from === project ? to : relative(from, to)));
    const verdict = (file: string) => variablesTrust(file, { root: project, run: () => 1 });
    assert.strictEqual(verdict(through), 'unknown');
    assert.strictEqual(verdict(path.join(elsewhere, 'data', 'variables.json')), 'untracked', 'the control: no link on the way');
});
