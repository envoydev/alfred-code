// capture-quality's state script (spec 1.4, 2026-10-29): three lines, one per part, each doc's stamp held against git
// with the docs root and the data root out of the pathspec - so committing a captured doc, or leaving one uncommitted,
// never makes a part stale. The chain ask picks its template from these lines.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-quality', 'scripts', 'quality-state.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-state-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const ENV: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^ALFRED_CODE_|^CLAUDE_PROJECT_DIR$|^GIT_/.test(k)));
ENV.CLAUDE_CONFIG_DIR = path.join(TMP, 'account');
ENV.GIT_CEILING_DIRECTORIES = TMP;

const DOCS = '.alfred/docs/quality';
const ARCH = `${DOCS}/ARCHITECTURE-ASSESSMENT.md`;
const CODE = `${DOCS}/CODE-ASSESSMENT.md`;
const COVERAGE = `${DOCS}/COVERAGE-QUALITY.md`;

let seq = 0;
const git = (root: string, ...args: string[]): string => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: root, env: ENV, encoding: 'utf8' }).trim();
const put = (root: string, rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
function repo(): string
{
    const root = path.join(TMP, `r-${seq++}`);
    fs.mkdirSync(root, { recursive: true });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'x@example.invalid');
    git(root, 'config', 'user.name', 'x');
    put(root, 'src/a.js', 'a\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'code');
    return root;
}
const commit = (root: string, rel: string, text: string, msg = 'change'): string => { put(root, rel, text); git(root, 'add', '-A'); git(root, 'commit', '-qm', msg); return git(root, 'rev-parse', 'HEAD'); };
const state = (root: string): string => execFileSync(process.execPath, [SCRIPT], { cwd: root, env: ENV, encoding: 'utf8' });
const lines = (root: string): string[] => state(root).trimEnd().split('\n');
const asOf = (sha: string, extra = ''): string => `# Assessment\n\nAs of: main@${sha.slice(0, 7)}${extra}, 2026-10-29\n\nbody\n`;

test('no docs: every part is absent, in table order', () =>
{
    assert.deepStrictEqual(lines(repo()), ['architecture-quality: absent', 'code-quality: absent', 'test-coverage-quality: absent']);
});

test('a doc with no stamp, and an unreadable one, are unstamped', () =>
{
    const root = repo();
    put(root, CODE, '# Code\n\nno stamp here\n');
    fs.mkdirSync(path.join(root, ARCH), { recursive: true });
    assert.deepStrictEqual(lines(root), ['architecture-quality: unstamped', 'code-quality: unstamped', 'test-coverage-quality: absent']);
});

test('a stamp at HEAD on a clean tree is current; a doc-only commit and an uncommitted doc leave it current', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    put(root, CODE, asOf(head));
    put(root, COVERAGE, `# Coverage\n\nCaptured: main@${head.slice(0, 7)}, 2026-10-29\n`);
    assert.deepStrictEqual(lines(root).slice(1), [`code-quality: current main@${head.slice(0, 7)}`, `test-coverage-quality: current main@${head.slice(0, 7)}`]);
    commit(root, CODE, asOf(head), 'the doc');
    put(root, ARCH, asOf(head));
    assert.deepStrictEqual(lines(root), [`architecture-quality: current main@${head.slice(0, 7)}`, `code-quality: current main@${head.slice(0, 7)}`, `test-coverage-quality: current main@${head.slice(0, 7)}`]);
});

test('a code commit after the stamp is stale by the scoped count', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    commit(root, 'src/b.js', 'b\n');
    commit(root, CODE, asOf(head), 'the doc');
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${head.slice(0, 7)} (1 commits behind HEAD)`);
});

test('a stamp off the branch, and one a shallow clone lacks, are not on this branch', () =>
{
    const root = repo();
    git(root, 'checkout', '-q', '-b', 'side');
    const side = commit(root, 'src/side.js', 's\n');
    git(root, 'checkout', '-q', 'main');
    put(root, CODE, asOf(side));
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${side.slice(0, 7)} (not on this branch)`);

    const first = git(root, 'rev-parse', 'HEAD');
    commit(root, 'src/c.js', 'c\n');
    const shallow = path.join(TMP, `shallow-${seq++}`);
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${root}`, shallow], { env: ENV });
    put(shallow, CODE, asOf(first));
    assert.strictEqual(lines(shallow)[1], `code-quality: stale main@${first.slice(0, 7)} (not on this branch)`);
});

test('a dirty code file, or +dirty in the stamp, is uncommitted changes', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    put(root, CODE, asOf(head, '+dirty'));
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${head.slice(0, 7)} (uncommitted changes)`);
    put(root, CODE, asOf(head));
    put(root, 'src/a.js', 'changed\n');
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${head.slice(0, 7)} (uncommitted changes)`);
});

test('+dirty after the date on the stamp line is uncommitted changes, LF and CRLF', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    const doc = `# Assessment\n\nAs of: main@${head.slice(0, 7)}, 2026-10-29 +dirty\n\nbody +dirty\n`;
    put(root, CODE, doc);
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${head.slice(0, 7)} (uncommitted changes)`);
    put(root, CODE, doc.replace(/\n/g, '\r\n'));
    assert.strictEqual(lines(root)[1], `code-quality: stale main@${head.slice(0, 7)} (uncommitted changes)`);
    put(root, CODE, `# Assessment\n\nAs of: main@${head.slice(0, 7)}, 2026-10-29\n\nbody +dirty\n`);
    assert.strictEqual(lines(root)[1], `code-quality: current main@${head.slice(0, 7)}`);
});

// DL-T12-m3: a sha256 repository's stamp is 64 hex characters; the reader takes it whole, not the first 40 of it.
test('a 64-hex capture stamp is read whole', () =>
{
    const root = path.join(TMP, `r256-${seq++}`);
    fs.mkdirSync(root, { recursive: true });
    git(root, 'init', '-q', '-b', 'main', '--object-format=sha256');
    git(root, 'config', 'user.email', 'x@example.invalid');
    git(root, 'config', 'user.name', 'x');
    put(root, 'src/a.js', 'a\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'code');
    const head = git(root, 'rev-parse', 'HEAD');
    assert.strictEqual(head.length, 64);
    put(root, CODE, `# Assessment\n\nAs of: main@${head}, 2026-10-29\n\nbody\n`);
    assert.strictEqual(lines(root)[1], `code-quality: current main@${head.slice(0, 7)}`, 'the whole sha names HEAD: current, not a truncated sha off the branch');
});

test('a detached HEAD is computed against HEAD', () =>
{
    const root = repo();
    const first = git(root, 'rev-parse', 'HEAD');
    commit(root, 'src/b.js', 'b\n');
    git(root, 'checkout', '-q', '--detach', first);
    put(root, CODE, asOf(first));
    assert.strictEqual(lines(root)[1], `code-quality: current main@${first.slice(0, 7)}`);
});

test('a CRLF doc reads like LF', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    put(root, ARCH, asOf(head).replace(/\n/g, '\r\n'));
    assert.strictEqual(lines(root)[0], `architecture-quality: current main@${head.slice(0, 7)}`);
});

test('no git: a stamped doc is stale (no git), an unstamped one stays unstamped', () =>
{
    const root = path.join(TMP, `plain-${seq++}`);
    put(root, CODE, '# Code\n\nAs of: main@abc1234, 2026-10-29\n');
    put(root, COVERAGE, '# Coverage\n');
    assert.deepStrictEqual(lines(root), ['architecture-quality: absent', 'code-quality: stale main@abc1234 (no git)', 'test-coverage-quality: unstamped']);
});

test('fixed root: the docs are read under .alfred whatever a settings key names, the data root out of the pathspec', () =>
{
    const root = repo();
    const head = commit(root, '.claude/settings.json', JSON.stringify({ env: { ALFRED_CODE_DATA_PATH: 'data' } }), 'settings');
    put(root, '.alfred/docs/quality/CODE-ASSESSMENT.md', asOf(head));
    put(root, '.alfred/state/x.json', '{}');
    assert.strictEqual(lines(root)[1], `code-quality: current main@${head.slice(0, 7)}`, 'its doc found, and the data root out of the pathspec');
});

// V86-1 (audit 2026-12-04): the command runs only as the entry, so a require of the script prints no state lines.
test('a require of the entry runs no command: no state lines', () =>
{
    const out = execFileSync(process.execPath, ['-e', `require(${JSON.stringify(SCRIPT)}); console.log('loaded');`], { cwd: repo(), env: ENV, encoding: 'utf8' });
    assert.strictEqual(out, 'loaded\n');
});

test('--root reads another project and leaves the current folder alone; a missing folder is said', () =>
{
    const app = repo();
    const other = repo();
    put(app, CODE, asOf(git(app, 'rev-parse', 'HEAD')));
    const from = (args: string[]): string => execFileSync(process.execPath, [SCRIPT, ...args], { cwd: other, env: ENV, encoding: 'utf8' });
    assert.strictEqual(from(['--root', app]), state(app));
    assert.strictEqual(from([]), state(other));
    assert.match(from(['--root', path.join(TMP, 'gone')]), /^quality-state: failed \(no folder at /);
    assert.match(from(['--root']), /^quality-state: failed \(no folder at --root/);
});

test('a --without outside the root, or a git read that fails, is never current; a --root that is a file is named', () =>
{
    const root = repo();
    put(root, CODE, asOf(git(root, 'rev-parse', 'HEAD')));
    const out = (args: string[]): string => execFileSync(process.execPath, [SCRIPT, ...args], { cwd: root, env: ENV, encoding: 'utf8' });
    for (const outside of ['../side', path.join(TMP, 'away'), '.'])
        assert.match(String(out(['--root', root, '--without', outside]).split('\n')[1]), /^code-quality: stale .*\(--without names no folder inside the project\)$/, outside);
    put(root, '.git/index', 'garbage');
    assert.match(String(out(['--root', root]).split('\n')[1]), /^code-quality: stale .*\(git failed\)$/);
    const file = path.join(root, CODE);
    assert.strictEqual(out(['--root', file]).trim(), `quality-state: failed (${file} is not a folder)`);
});

test('--without keeps a joined project out of the root\'s state, tracked or a repository of its own', () =>
{
    const root = repo();
    put(root, CODE, asOf(git(root, 'rev-parse', 'HEAD')));
    put(root, 'app/a.ts', 'x\n');
    const line = (...apart: string[]): string => String(execFileSync(process.execPath, [SCRIPT, '--root', root, ...apart.flatMap((p) => ['--without', p])], { cwd: root, env: ENV, encoding: 'utf8' }).split('\n')[1]);
    assert.match(line(), /^code-quality: stale .*\(uncommitted changes\)$/);
    assert.match(line('app', 'gone'), /^code-quality: current /);
    git(root, 'add', 'app');
    git(root, 'commit', '-qm', 'app');
    assert.match(line(), /^code-quality: stale .*\(1 commits behind HEAD\)$/);
    assert.match(line('app'), /^code-quality: current /);
    // A repository of its own inside the root: untracked there, so it reads as a change until it is left out.
    git(root, 'init', '-q', 'backend');
    put(root, 'backend/b.ts', 'x\n');
    assert.match(line('app'), /^code-quality: stale .*\(uncommitted changes\)$/);
    assert.match(line('app', 'backend'), /^code-quality: current /);
});

test('SP86-3: an absolute ALFRED_CODE_DATA_PATH is the data root the quality state reads', () =>
{
    const root = repo();
    const head = git(root, 'rev-parse', 'HEAD');
    const scratch = path.join(TMP, `data-${seq++}`);
    put(scratch, 'docs/quality/CODE-ASSESSMENT.md', asOf(head));
    const run = (extra: Record<string, string>): string[] => execFileSync(process.execPath, [SCRIPT], { cwd: root, env: { ...ENV, ...extra }, encoding: 'utf8' }).trimEnd().split('\n');
    assert.strictEqual(run({ ALFRED_CODE_DATA_PATH: scratch })[1], `code-quality: current main@${head.slice(0, 7)}`, 'the doc under the absolute data root is read');
    assert.strictEqual(run({})[1], 'code-quality: absent', 'with the variable unset the doc under .alfred/docs is the only one read');
    put(root, '.alfred/docs/quality/CODE-ASSESSMENT.md', asOf(head));
    assert.strictEqual(run({})[1], `code-quality: current main@${head.slice(0, 7)}`, 'unset reads <project>/.alfred/docs');
    assert.strictEqual(run({ ALFRED_CODE_DATA_PATH: 'relative-data' })[1], `code-quality: current main@${head.slice(0, 7)}`, 'a relative value keeps .alfred');
    assert.strictEqual(run({ ALFRED_CODE_DATA_PATH: '' })[1], `code-quality: current main@${head.slice(0, 7)}`, 'an empty value is unset');
});
