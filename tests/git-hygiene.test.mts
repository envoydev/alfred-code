// THE DATA ROOT'S GIT LINE (scripts/git-hygiene.js) - the user's report of 2026-10-06: '.alfred/ is not suggested to
// be added to git ignore or git exclude'. Offered only where nothing under the root is meant to be committed, written
// only on the user's answer, never twice, and never over a root that holds committed docs.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { putWorkspace } from './workspace-fixture.mts';
import type { WorkspaceRecord } from './workspace-fixture.mts';
import { FILE } from '../scripts/install/variables.mts';
import { dataRootOffer, toolIgnoreOffer, applyIgnore, rewriteOwnLine, OWN_COMMENT } from '../scripts/git-hygiene-command.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'git-hygiene-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
interface RepoOptions { env?: Record<string, string>; files?: Record<string, string>; init?: boolean; workspace?: Partial<WorkspaceRecord> }
function repo({ env = {}, files = {}, init = true, workspace }: RepoOptions = {}): string
{
    const root = path.join(TMP, `r-${n += 1}`);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ env }));
    for (const [rel, body] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    if (workspace) putWorkspace(root, workspace);
    if (init) git(root, 'init', '-q');
    return root;
}
const ignored = (root: string, rel: string): boolean => { try { git(root, 'check-ignore', '-q', '--', rel); return true; } catch { return false; } };

const DATA_IGNORE = '/*\n!/.gitignore\n!/docs/\n';

test('offer: local docs under the root, or the docs root elsewhere - nothing under it is committed', () =>
{
    // The root's own .gitignore (data-root.mts dataIgnoreText) is present, as after every install.
    const local = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { '.alfred/docs/a.md': 'x', '.alfred/.gitignore': DATA_IGNORE } });
    const o = dataRootOffer({ projectRoot: local });
    assert.deepStrictEqual([o.state, o.root], ['offer', '.alfred']);
    assert.match(o.why, /machine-local/);
    const away = repo({ env: { ALFRED_CODE_DOCS_PATH: 'docs/alfred' }, files: { '.alfred/serena/project.yml': 'x' } });
    assert.match(dataRootOffer({ projectRoot: away }).why, /docs root is docs\/alfred, outside it/);
});

test('none: committed docs, tracked files, an ignored root or no repository', () =>
{
    assert.match(dataRootOffer({ projectRoot: repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' } }) }).why, /are committed/);
    const tracked = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { '.alfred/docs/a.md': 'x' } });
    git(tracked, 'add', '-f', '.alfred/docs/a.md');
    assert.match(dataRootOffer({ projectRoot: tracked }).why, /git tracks files under/);
    const already = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { '.gitignore': '.alfred\n', '.alfred/.gitignore': DATA_IGNORE } });
    assert.match(dataRootOffer({ projectRoot: already }).why, /already ignored/);
    assert.match(dataRootOffer({ projectRoot: repo({ init: false }) }).why, /not a git repository/);
});

// A project that inherits `local` from its workspace root has no choice to act on: the offer's yes writes a repository
// rule that pins it firm `local` and hides `.variables`, which a workspace child keeps committed.
test('none: an inheriting local child gets no data-root offer; a child local by its own value still does', () =>
{
    const top = path.join(TMP, `ws-${n += 1}`);
    const root = path.join(top, 'root');
    const kid = repo({ files: { '.alfred/docs/a.md': 'x', '.alfred/.gitignore': DATA_IGNORE }, workspace: { parent: '..' } });
    const inherit = path.join(root, 'api');
    fs.mkdirSync(path.dirname(inherit), { recursive: true });
    fs.renameSync(kid, inherit);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: x\nmanaged-env: \n');
    fs.writeFileSync(path.join(root, '.alfred', '.variables'), 'ALFRED_CODE_DOCS_VERSIONING=local\n');
    putWorkspace(root, { children: ['api'] });
    const got = dataRootOffer({ projectRoot: inherit });
    assert.strictEqual(got.state, 'none', JSON.stringify(got));
    assert.match(got.why, /comes from the workspace/);
    fs.writeFileSync(path.join(inherit, '.alfred', '.variables'), 'ALFRED_CODE_DOCS_VERSIONING=local\n');
    assert.strictEqual(dataRootOffer({ projectRoot: inherit }).state, 'offer', 'a value of its own is its choice');
});

test('apply: .gitignore gets one anchored line with its comment, kept EOL, and a re-run is current', () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { '.gitignore': 'node_modules\r\n', '.alfred/.gitignore': DATA_IGNORE } });
    const r = applyIgnore({ projectRoot: root, home: 'gitignore' });
    assert.deepStrictEqual([r.state, r.line], ['applied', '/.alfred/']);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'),
        'node_modules\r\n# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\r\n/.alfred/\r\n');
    assert.ok(ignored(root, '.alfred/serena/x'));
    assert.strictEqual(applyIgnore({ projectRoot: root, home: 'gitignore' }).state, 'none', 'now ignored: nothing offered');
});

// Workspace roles and variables, D6: at project and user scope git tracks `<root>/.variables`, so the root's line is the
// pair `/<root>/*` and `!/<root>/.variables`; an earlier line of this script's own becomes the pair, a user's line never.
test('apply at project scope writes /.alfred/* and the variables re-includes, so the variables are tracked and the rest ignored', () =>
{
    const files = { '.gitignore': 'node_modules\n', '.alfred/.gitignore': '/*\n!/.gitignore\n!/variables.json\n!/.variables\n!/docs/\n', '.claude/alfred-code.stamp': 'scope: project\n' };
    // An unconverted install: .variables stands, so both lines are written.
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { ...files, '.alfred/.variables': 'ALFRED_CODE_HISTORY=4\n' } });
    const r = applyIgnore({ projectRoot: root, home: 'gitignore' });
    assert.deepStrictEqual([r.state, r.lines], ['applied', ['/.alfred/*', '!/.alfred/variables.json', '!/.alfred/.variables']]);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `node_modules\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n!/.alfred/.variables\n`);
    assert.ok(ignored(root, '.alfred/serena/x'));
    assert.ok(!ignored(root, '.alfred/.variables') && !ignored(root, '.alfred/variables.json'));
    // A converted project (variables.json, no .variables): the new name alone.
    const converted = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { ...files, '.alfred/variables.json': '{}\n' } });
    const c = applyIgnore({ projectRoot: converted, home: 'gitignore' });
    assert.deepStrictEqual([c.state, c.lines], ['applied', ['/.alfred/*', '!/.alfred/variables.json']]);
    assert.ok(!ignored(converted, '.alfred/variables.json'));
    // A fresh project: nothing stands yet, so the line covers the file the writer will make (FILE).
    const fresh = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files });
    const f = applyIgnore({ projectRoot: fresh, home: 'gitignore' });
    assert.ok(f.lines?.includes(`!/.alfred/${FILE}`), `the file a run will write is re-included: ${f.lines}`);
    fs.writeFileSync(path.join(fresh, '.alfred', FILE), (FILE as string) === 'variables.json' ? '{}\n' : '');
    assert.ok(!ignored(fresh, `.alfred/${FILE}`));
});

test('rewriteOwnLine turns this script\'s own /.alfred/ line into the pair, keeps the EOL, and leaves a user\'s line alone', () =>
{
    const own = repo({ files: { '.gitignore': `a\r\n${OWN_COMMENT}\r\n/.alfred/\r\n`, '.alfred/.variables': 'K=v\n' } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: own, root: '.alfred' }), [path.join(own, '.gitignore')]);
    assert.strictEqual(fs.readFileSync(path.join(own, '.gitignore'), 'utf8'), `a\r\n${OWN_COMMENT}\r\n/.alfred/*\r\n!/.alfred/variables.json\r\n!/.alfred/.variables\r\n`);
    const none = repo({ files: { '.gitignore': `${OWN_COMMENT}\n/.alfred/\n`, '.alfred/variables.json': '{}\n' } });
    rewriteOwnLine({ projectRoot: none, root: '.alfred' });
    assert.strictEqual(fs.readFileSync(path.join(none, '.gitignore'), 'utf8'), `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n`, 'converted: the new name alone');
    // A fresh install: no variables file yet, so the line covers the file the writer will make.
    const fresh = repo({ files: { '.gitignore': `${OWN_COMMENT}\n/.alfred/\n` } });
    rewriteOwnLine({ projectRoot: fresh, root: '.alfred' });
    assert.ok(fs.readFileSync(path.join(fresh, '.gitignore'), 'utf8').split('\n').includes(`!/.alfred/${FILE}`), 'fresh: FILE is re-included');
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: own, root: '.alfred' }), [], 'a re-run rewrites nothing');
    const mine = repo({ files: { '.gitignore': 'a\n/.alfred/\n' } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: mine, root: '.alfred' }), []);
    assert.strictEqual(fs.readFileSync(path.join(mine, '.gitignore'), 'utf8'), 'a\n/.alfred/\n');
});

// Task 6: an own pair written before variables.json gains its re-include; the old one leaves once .variables is gone.
test('an own pair gains !/<root>/variables.json after !/<root>/.variables, and git then tracks variables.json', () =>
{
    const root = repo({ files: { '.gitignore': `a\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/.variables\nb\n`, '.alfred/.variables': 'K=v\n', '.alfred/variables.json': '{}\n' } });
    assert.ok(ignored(root, '.alfred/variables.json'), 'the old pair hides variables.json');
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred' }), [path.join(root, '.gitignore')]);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `a\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n!/.alfred/.variables\nb\n`);
    assert.ok(!ignored(root, '.alfred/variables.json'));
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred' }), [], 'a re-run rewrites nothing');
});

test('a user\'s own pair is left as written', () =>
{
    const text = 'a\n/.alfred/*\n!/.alfred/.variables\n';
    const root = repo({ files: { '.gitignore': text, '.alfred/.variables': 'K=v\n' } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred' }), []);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), text);
});

test('the old re-include leaves an own block once .variables is gone; a second run changes nothing; a user\'s own line stays', () =>
{
    const block = `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n!/.alfred/.variables\n`;
    const oldOrder = `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/.variables\n!/.alfred/variables.json\n`;
    const root = repo({ files: { '.gitignore': `a\n${oldOrder}`, '.alfred/variables.json': '{}\n' } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred' }), [path.join(root, '.gitignore')]);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `a\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n`);
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred' }), [], 'a second run changes nothing');
    // The same block while .variables stands is kept whole.
    const kept = repo({ files: { '.gitignore': block, '.alfred/.variables': 'K=v\n' } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: kept, root: '.alfred' }), []);
    // A 3-line block with the old line only (a pair from before) and no .variables left: the new name takes its place.
    const pair = repo({ files: { '.gitignore': `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/.variables\n`, '.alfred/variables.json': '{}\n' } });
    rewriteOwnLine({ projectRoot: pair, root: '.alfred' });
    assert.strictEqual(fs.readFileSync(path.join(pair, '.gitignore'), 'utf8'), `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n`);
    // A user's own re-include, with no stack comment above its block, stays.
    const mine = repo({ files: { '.gitignore': `/.alfred/*\n!/.alfred/.variables\n!/.alfred/variables.json\n` } });
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: mine, root: '.alfred' }), []);
    assert.strictEqual(fs.readFileSync(path.join(mine, '.gitignore'), 'utf8'), `/.alfred/*\n!/.alfred/.variables\n!/.alfred/variables.json\n`);
});

test('drop removes the 3- and the 4-line own block with its comment', () =>
{
    const root = repo({ files: { '.gitignore': 'x\n' } });
    const exclude = path.join(root, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, `keep\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n${OWN_COMMENT}\n/web/.alfred/*\n!/web/.alfred/.variables\n!/web/.alfred/variables.json\nlast\n`);
    assert.strictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(exclude, 'utf8'), `keep\n${OWN_COMMENT}\n/web/.alfred/*\n!/web/.alfred/.variables\n!/web/.alfred/variables.json\nlast\n`);
});

test('apply: the exclude file names the root from the top level, and no committed file is touched', () =>
{
    const top = repo({ init: true });
    const sub = path.join(top, 'apps', 'web');
    fs.mkdirSync(path.join(sub, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(sub, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
    const r = applyIgnore({ projectRoot: sub, home: 'exclude' });
    assert.deepStrictEqual([r.state, r.line], ['applied', '/apps/web/.alfred/']);
    assert.match(fs.readFileSync(path.join(top, '.git', 'info', 'exclude'), 'utf8'), /^\/apps\/web\/\.alfred\/$/m);
    assert.ok(!fs.existsSync(path.join(sub, '.gitignore')) && !fs.existsSync(path.join(top, '.gitignore')));
    assert.ok(ignored(sub, '.alfred/chrome-control/x'));
    assert.ok(!ignored(top, '.alfred/x'), 'the anchor keeps another folder of the same name untouched');
});

test('apply: a root with committed docs is never written', () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' } });
    assert.strictEqual(applyIgnore({ projectRoot: root, home: 'gitignore' }).state, 'none');
    assert.ok(!fs.existsSync(path.join(root, '.gitignore')));
});

// A workspace child installed at local scope: the stamp's scope, the data root's workspace record naming its parent.
const CHILD_WS = { parent: '..' };
const CHILD = { '.alfred/.gitignore': DATA_IGNORE, '.claude/alfred-code.stamp': 'scope: local\ntool-ignores: .prettierignore=created\n', '.prettierignore': '# alfred-code\n/.claude/\n' };

test('--local-child in a local workspace child: the data root is offered with committed docs, and a .prettierignore the run created beside it (AC8)', () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: CHILD, workspace: CHILD_WS });
    assert.match(dataRootOffer({ projectRoot: root }).why, /are committed/, 'without the flag: as today');
    assert.strictEqual(toolIgnoreOffer({ projectRoot: root }).state, 'none', 'without the flag: as today');
    const o = dataRootOffer({ projectRoot: root, localChild: true });
    assert.deepStrictEqual([o.state, o.root], ['offer', '.alfred']);
    assert.match(o.why, /local install in a workspace/);
    const t = toolIgnoreOffer({ projectRoot: root, localChild: true });
    assert.deepStrictEqual([t.state, t.file], ['offer', '.prettierignore']);
    const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', root, '--local-child'], { encoding: 'utf8' });
    assert.match(out, /^git-hygiene: offer \.alfred\/\t.*\ngit-hygiene: offer \.prettierignore\t/);
    assert.strictEqual(applyIgnore({ projectRoot: root, home: 'exclude' }).state, 'none', 'without the flag nothing is written');
    const r = applyIgnore({ projectRoot: root, home: 'exclude', localChild: true });
    assert.deepStrictEqual([r.state, r.lines], ['applied', ['/.alfred/', '/.prettierignore']]);
    assert.ok(ignored(root, '.alfred/docs/a.md') && ignored(root, '.prettierignore'));
    assert.ok(!fs.existsSync(path.join(root, '.gitignore')), 'the exclude home touches no committed file');
    assert.strictEqual(applyIgnore({ projectRoot: root, home: 'exclude', localChild: true }).state, 'none', 'both now ignored: nothing offered');
});

test('--local-child at project scope, without a parent line, or with the .prettierignore tracked, offers as today', () =>
{
    const project = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: { ...CHILD, '.claude/alfred-code.stamp': 'scope: project\ntool-ignores: .prettierignore=created\n' }, workspace: CHILD_WS });
    assert.match(dataRootOffer({ projectRoot: project, localChild: true }).why, /are committed/);
    assert.strictEqual(toolIgnoreOffer({ projectRoot: project, localChild: true }).state, 'none');
    const standalone = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: CHILD, workspace: { parentNone: true } });
    assert.match(dataRootOffer({ projectRoot: standalone, localChild: true }).why, /are committed/);
    assert.strictEqual(toolIgnoreOffer({ projectRoot: standalone, localChild: true }).state, 'none');
    const tracked = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: CHILD, workspace: CHILD_WS });
    git(tracked, 'add', '.prettierignore');
    assert.strictEqual(toolIgnoreOffer({ projectRoot: tracked, localChild: true }).state, 'none');
    assert.strictEqual(dataRootOffer({ projectRoot: tracked, localChild: true }).state, 'offer');
    const appended = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: { ...CHILD, '.claude/alfred-code.stamp': 'scope: local\ntool-ignores: .prettierignore=appended\n' }, workspace: CHILD_WS });
    assert.strictEqual(toolIgnoreOffer({ projectRoot: appended, localChild: true }).state, 'none', 'a file the project had is the project\'s');
});

test('cli: one line, a usage error on an unknown or a missing home', () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } });
    const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', root], { encoding: 'utf8' });
    assert.match(out, /^git-hygiene: offer \.alfred\/\t/);
    assert.throws(() => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', root, '--apply', 'nowhere'], { stdio: 'ignore' }));
    assert.throws(() => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', root, '--apply'], { stdio: 'ignore' }), { status: 1 }, '--apply with no home after it');
});

// The probe for 'already ignored' asks about the root's own .gitignore, which the script's `/<root>/*` pair does not
// hide: the read-only offer reads the lines themselves, so an applied offer does not come back at the next run.
const APPLIED = 'git-hygiene: none (the ignore lines are already there)\n';
const STAMPED = { '.claude/alfred-code.stamp': 'sha: x\nscope: project\n', '.alfred/.gitignore': DATA_IGNORE, '.alfred/docs/a.md': 'x' };
const stamped = (files: Record<string, string> = {}): string => repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { ...STAMPED, ...files } });
const cli = (root: string, ...args: string[]): string => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', root, ...args], { encoding: 'utf8' });

test('cli: an offer that was applied is not offered again, in either file', () =>
{
    for (const home of ['gitignore', 'exclude'])
    {
        const root = stamped();
        assert.match(cli(root), /^git-hygiene: offer \.alfred\/\t/, home);
        assert.match(cli(root, '--apply', home), /^git-hygiene: applied /, home);
        assert.strictEqual(cli(root), APPLIED, home);
        assert.match(cli(root, '--apply', home), /^git-hygiene: current /, `${home}: a second apply`);
    }
});

test('cli: one of the pair alone, or the lines split over the two files, still offers', () =>
{
    assert.match(cli(stamped({ '.gitignore': '/.alfred/*\n' })), /^git-hygiene: offer \.alfred\/\t/);
    const split = stamped({ '.gitignore': '/.alfred/*\n' });
    const exclude = path.join(split, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, '!/.alfred/variables.json\n');
    assert.match(cli(split), /^git-hygiene: offer \.alfred\/\t/);
});

test('cli: a linked .gitignore that holds both lines still offers, and the apply refuses it', { skip: process.platform === 'win32' ? 'a symlink needs rights' : false }, () =>
{
    const root = stamped();
    const target = path.join(TMP, `linked-${n += 1}`);
    fs.writeFileSync(target, '/.alfred/*\n!/.alfred/variables.json\n');
    fs.symlinkSync(target, path.join(root, '.gitignore'));
    assert.match(cli(root), /^git-hygiene: offer \.alfred\/\t/);
    assert.throws(() => cli(root, '--apply', 'gitignore'), (err: { status?: number; stdout?: string }) => err.status === 1 && /^git-hygiene: refused \.gitignore \(.*link/.test(String(err.stdout)));
});

// The update cascade asks each updated child's hygiene with `--root <child rel path>` from the project root (T16 W4.3).
test('cli: --root takes a child folder as a path below the working directory and offers that child only', () =>
{
    const top = path.join(TMP, `casc-${n += 1}`);
    for (const kid of ['api', 'web']) fs.mkdirSync(path.join(top, kid, '.alfred', 'docs'), { recursive: true });
    for (const kid of ['api', 'web']) fs.writeFileSync(path.join(top, kid, '.alfred', 'docs', 'a.md'), 'x');
    for (const kid of ['api', 'web']) { fs.mkdirSync(path.join(top, kid, '.claude'), { recursive: true }); git(path.join(top, kid), 'init', '-q'); }
    fs.writeFileSync(path.join(top, 'api', '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
    fs.writeFileSync(path.join(top, 'web', '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' } }));
    const run = (rel: string): string => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js'), '--root', rel], { cwd: top, encoding: 'utf8' });
    assert.match(run('api'), /^git-hygiene: offer \.alfred\/\t/, 'the child with an untracked data root is offered');
    assert.match(run('web'), /^git-hygiene: none \(/, 'the child with committed docs is not');
});

// Workspace source stage 1: at local scope the folder's own .gitignore hides the data root, so the exclude file's lines go.
test('stage 1: drop removes this project\'s own comment and lines from the exclude file and nothing else', () =>
{
    const root = repo({ files: { '.gitignore': `${OWN_COMMENT}\n/.alfred/\n`, 'web/x': '', 'api/x': '' } });
    const exclude = path.join(root, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const all = ['keep-me', OWN_COMMENT, '/.alfred/', OWN_COMMENT, '/web/.alfred/', OWN_COMMENT, '/api/.alfred/*', '!/api/.alfred/.variables', '/other/.alfred/'];
    const minus = (...gone: number[]): string => `${all.filter((_, i) => !gone.includes(i)).join('\n')}\n`;
    fs.writeFileSync(exclude, minus());
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred', drop: true }).map((f: string) => fs.realpathSync.native(f)), [fs.realpathSync.native(exclude)]);
    assert.strictEqual(fs.readFileSync(exclude, 'utf8'), minus(1, 2), 'the root project: its comment and its line');
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: root, root: '.alfred', drop: true }), [], 'a re-run rewrites nothing');
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `${OWN_COMMENT}\n/.alfred/\n`, 'the committed .gitignore is never touched');
    assert.strictEqual(rewriteOwnLine({ projectRoot: path.join(root, 'web'), root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(exclude, 'utf8'), minus(1, 2, 3, 4), 'a sub-folder project: only its own prefix');
    assert.strictEqual(rewriteOwnLine({ projectRoot: path.join(root, 'api'), root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(exclude, 'utf8'), 'keep-me\n/other/.alfred/\n', 'the pair goes with its comment; a line with no stack comment stays');

    const crlf = repo();
    const file = path.join(crlf, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `a\r\n${OWN_COMMENT}\r\n/.alfred/\r\nb\r\n`);
    assert.strictEqual(rewriteOwnLine({ projectRoot: crlf, root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a\r\nb\r\n');
    // review I1: the stack's line, or its pair, as the file's last line with no final newline
    fs.writeFileSync(file, `a\n${OWN_COMMENT}\n/.alfred/`);
    assert.strictEqual(rewriteOwnLine({ projectRoot: crlf, root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a');
    fs.writeFileSync(file, `a\nb\n${OWN_COMMENT}\n/.alfred/*\n!/.alfred/.variables`);
    assert.strictEqual(rewriteOwnLine({ projectRoot: crlf, root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a\nb');
    fs.writeFileSync(file, `${OWN_COMMENT}\n/.alfred/`);
    assert.strictEqual(rewriteOwnLine({ projectRoot: crlf, root: '.alfred', drop: true }).length, 1);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '');
    // a user's own line under no stack comment, and a folder that is no repository
    fs.writeFileSync(file, 'a\n/.alfred/\n');
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: crlf, root: '.alfred', drop: true }), []);
    assert.deepStrictEqual(rewriteOwnLine({ projectRoot: repo({ init: false, files: { '.gitignore': `${OWN_COMMENT}\n/.alfred/\n` } }), root: '.alfred', drop: true }), []);
});

// A git that does not answer in 5 s is no answer, never 'not ignored' or 'not tracked': no offer is made on a guess.
function withSlowGit<T>(subcommand: string, body: () => T): T
{
    const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = path.join(TMP, `slow-${n += 1}`);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *${subcommand}*) exec sleep 7;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const before = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${before ?? ''}`;
    try { return body(); }
    finally { process.env.PATH = before; }
}
const POSIX = { skip: process.platform === 'win32' ? 'the stub git is a shell script' : false };

test('a git that times out on rev-parse, check-ignore or ls-files gives no data-root offer', POSIX, () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' }, files: { '.alfred/docs/a.md': 'x', '.alfred/.gitignore': DATA_IGNORE } });
    assert.strictEqual(dataRootOffer({ projectRoot: root }).state, 'offer', 'the same repo offers with a git that answers');
    for (const sub of ['--show-toplevel', 'check-ignore', 'ls-files'])
    {
        const o = withSlowGit(sub, () => dataRootOffer({ projectRoot: root }));
        assert.deepStrictEqual([sub, o.state, o.why], [sub, 'none', 'git did not answer']);
    }
});

test('a git that times out on rev-parse, check-ignore or ls-files gives no .prettierignore offer', POSIX, () =>
{
    const root = repo({ env: { ALFRED_CODE_DOCS_VERSIONING: 'git' }, files: CHILD, workspace: CHILD_WS });
    assert.strictEqual(toolIgnoreOffer({ projectRoot: root, localChild: true }).state, 'offer');
    for (const sub of ['--show-toplevel', 'check-ignore', 'ls-files'])
    {
        const t = withSlowGit(sub, () => toolIgnoreOffer({ projectRoot: root, localChild: true }));
        assert.deepStrictEqual([sub, t.state, t.why], [sub, 'none', 'git did not answer']);
    }
});
