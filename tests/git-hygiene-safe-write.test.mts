// The git-hygiene writers (scripts/git-hygiene-command.mts) write an ignore file the way the Cursor rules' exclude writer does
// (scripts/core/ignore-file.mts): bytes held as they are, no link followed, a temp file and a rename, each line's own ending kept.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyIgnore, rewriteOwnLine, OWN_COMMENT } from '../scripts/git-hygiene-command.mts';
import { POSIX_NOT_ROOT } from '../scripts/cursor-rules-sync-fixture.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'git-hygiene-safe-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const OLD_LINE = `${OWN_COMMENT}\n/.alfred/\n`;
const NEW_LINES = `${OWN_COMMENT}\n/.alfred/*\n!/.alfred/variables.json\n`;

// A repository whose `.alfred/variables.json` stands, so an own line becomes the pair with that one re-include.
function repo(files: Record<string, string | Buffer> = {}): string
{
    const root = path.join(TMP, `r-${n += 1}`);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', 'variables.json'), '{}\n');
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
    execFileSync('git', ['init', '-q'], { cwd: root });
    for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(root, rel), body);
    return root;
}
const excludeOf = (root: string): string => path.join(root, '.git', 'info', 'exclude');
const outside = (name: string, body: string | Buffer): string => { const f = path.join(TMP, `out-${n += 1}-${name}`); fs.writeFileSync(f, body); return f; };
interface Refusal { file: string; why: string }
const rewrite = (projectRoot: string, drop = false): { done: string[]; refused: Refusal[] } =>
{
    const refused: Refusal[] = [];
    const done = rewriteOwnLine({ projectRoot, root: '.alfred', drop, onRefused: (file: string, why: string) => refused.push({ file, why }) });
    return { done, refused };
};
const tempsIn = (folder: string): string[] => fs.readdirSync(folder).filter((name) => name.endsWith('.alfred-tmp'));

test('fault 1: a file that is not UTF-8 keeps its bytes, and the refusal names why', () =>
{
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe, 0x0a]), Buffer.from(OLD_LINE)]);
    const root = repo({ '.gitignore': bytes });
    const { done, refused } = rewrite(root);
    assert.deepStrictEqual(done, []);
    assert.ok(fs.readFileSync(path.join(root, '.gitignore')).equals(bytes), 'the bytes are as they were');
    assert.deepStrictEqual(refused.map((r) => r.file), [path.join(root, '.gitignore')]);
    assert.match(refused[0]?.why ?? '', /not UTF-8/);
    assert.deepStrictEqual(tempsIn(root), []);
    const dropRoot = repo();
    fs.writeFileSync(excludeOf(dropRoot), Buffer.concat([Buffer.from([0x80, 0x0a]), Buffer.from(OLD_LINE)]));
    const dropped = rewrite(dropRoot, true);
    assert.deepStrictEqual(dropped.done, []);
    assert.match(dropped.refused[0]?.why ?? '', /not UTF-8/);
});

test('fault 2: a linked .gitignore is not followed, and its target stays', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', OLD_LINE);
    const root = repo();
    fs.symlinkSync(target, path.join(root, '.gitignore'));
    const { done, refused } = rewrite(root);
    assert.deepStrictEqual(done, []);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), OLD_LINE);
    assert.ok(fs.lstatSync(path.join(root, '.gitignore')).isSymbolicLink(), 'the link is still a link');
    assert.match(refused[0]?.why ?? '', /link/);
});

test('fault 2: a hard-linked file, a read-only file and a linked folder are left, with both names unchanged', POSIX_NOT_ROOT, () =>
{
    const root = repo({ '.gitignore': OLD_LINE });
    const other = path.join(TMP, `hard-${n += 1}.txt`);
    fs.linkSync(path.join(root, '.gitignore'), other);
    const hard = rewrite(root);
    assert.deepStrictEqual(hard.done, []);
    assert.match(hard.refused[0]?.why ?? '', /hard link/);
    assert.strictEqual(fs.readFileSync(other, 'utf8'), OLD_LINE);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), OLD_LINE);

    const guarded = repo({ '.gitignore': OLD_LINE });
    fs.chmodSync(path.join(guarded, '.gitignore'), 0o444);
    const readOnly = rewrite(guarded);
    assert.deepStrictEqual(readOnly.done, []);
    assert.match(readOnly.refused[0]?.why ?? '', /read-only/);
    assert.strictEqual(fs.readFileSync(path.join(guarded, '.gitignore'), 'utf8'), OLD_LINE);

    const linked = repo();
    const info = path.dirname(excludeOf(linked));
    const real = path.join(TMP, `info-${n += 1}`);
    fs.renameSync(info, real);
    fs.writeFileSync(path.join(real, 'exclude'), OLD_LINE);
    fs.symlinkSync(real, info);
    const folder = rewrite(linked, true);
    assert.deepStrictEqual(folder.done, []);
    assert.match(folder.refused[0]?.why ?? '', /the folder of .* is a link/);
    assert.strictEqual(fs.readFileSync(path.join(real, 'exclude'), 'utf8'), OLD_LINE);
});

test('fault 3: a write that cannot be made keeps the old file and its mode, throws with file and op, and leaves no temp file', POSIX_NOT_ROOT, () =>
{
    const root = repo({ '.gitignore': OLD_LINE });
    fs.chmodSync(path.join(root, '.gitignore'), 0o664);
    fs.chmodSync(root, 0o555);
    try
    {
        assert.throws(() => rewrite(root), (err: unknown) => (err as { file?: string }).file === path.join(root, '.gitignore') && (err as { op?: string }).op === 'write');
    }
    finally { fs.chmodSync(root, 0o755); }
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), OLD_LINE);
    assert.deepStrictEqual(tempsIn(root), []);
    assert.strictEqual(rewrite(root).done.length, 1, 'with the folder writable again the rewrite goes through');
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), NEW_LINES);
    assert.strictEqual(fs.statSync(path.join(root, '.gitignore')).mode & 0o7777, 0o664, 'the file keeps its mode');
    assert.deepStrictEqual(tempsIn(root), []);
});

test('fault 3: an unreadable file still throws with file and op read', POSIX_NOT_ROOT, () =>
{
    const root = repo({ '.gitignore': OLD_LINE });
    fs.chmodSync(path.join(root, '.gitignore'), 0o000);
    try
    {
        assert.throws(() => rewrite(root), (err: unknown) => (err as { file?: string }).file === path.join(root, '.gitignore') && (err as { op?: string }).op === 'read');
    }
    finally { fs.chmodSync(path.join(root, '.gitignore'), 0o644); }
});

test('fault 4: a file with mixed line endings keeps each untouched line\'s ending, and an added line takes the main one', () =>
{
    const root = repo({ '.gitignore': `a\r\nb\n${OWN_COMMENT}\r\n/.alfred/\r\nc\n` });
    assert.deepStrictEqual(rewrite(root).done, [path.join(root, '.gitignore')]);
    assert.strictEqual(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `a\r\nb\n${OWN_COMMENT}\r\n/.alfred/*\r\n!/.alfred/variables.json\r\nc\n`);
    const dropRoot = repo();
    fs.writeFileSync(excludeOf(dropRoot), `a\r\nb\n${OWN_COMMENT}\n/.alfred/\r\nc\n`);
    assert.strictEqual(rewrite(dropRoot, true).done.length, 1);
    assert.strictEqual(fs.readFileSync(excludeOf(dropRoot), 'utf8'), 'a\r\nb\nc\n');
    const lf = repo({ '.gitignore': `a\nb\r\n${OLD_LINE}` });
    rewrite(lf);
    assert.strictEqual(fs.readFileSync(path.join(lf, '.gitignore'), 'utf8'), `a\nb\r\n${NEW_LINES}`, 'a file with mostly line feeds adds line feeds');
});

test('a refused file does not stop the other: the exclude file is rewritten where the .gitignore is left', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', OLD_LINE);
    const root = repo();
    fs.symlinkSync(target, path.join(root, '.gitignore'));
    fs.writeFileSync(excludeOf(root), `x\n${OLD_LINE}`);
    const { done, refused } = rewrite(root);
    assert.deepStrictEqual(done.map((f) => fs.realpathSync.native(f)), [fs.realpathSync.native(excludeOf(root))]);
    assert.strictEqual(refused.length, 1);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), OLD_LINE);
});

test('apply: an append through a linked or hard-linked file is refused, and the result says why', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', 'keep\n');
    const linked = repo();
    fs.symlinkSync(target, path.join(linked, '.gitignore'));
    const r = applyIgnore({ projectRoot: linked, home: 'gitignore' });
    assert.strictEqual(r.state, 'refused');
    assert.strictEqual(r.file, path.join(linked, '.gitignore'));
    assert.match(r.why ?? '', /link/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep\n');

    const hard = repo({ '.gitignore': 'keep\n' });
    const other = path.join(TMP, `hard-${n += 1}.txt`);
    fs.linkSync(path.join(hard, '.gitignore'), other);
    const h = applyIgnore({ projectRoot: hard, home: 'gitignore' });
    assert.strictEqual(h.state, 'refused');
    assert.match(h.why ?? '', /hard link/);
    assert.strictEqual(fs.readFileSync(other, 'utf8'), 'keep\n');

    const folder = repo();
    const info = path.dirname(excludeOf(folder));
    const real = path.join(TMP, `info-${n += 1}`);
    fs.renameSync(info, real);
    fs.symlinkSync(real, info);
    const f = applyIgnore({ projectRoot: folder, home: 'exclude' });
    assert.strictEqual(f.state, 'refused');
    assert.match(f.why ?? '', /the folder of .* is a link/);
    assert.ok(!fs.readFileSync(path.join(real, 'exclude'), 'utf8').includes('.alfred'));
});

test('apply: a plain file, an absent file and a file that is not UTF-8 are appended to as before', () =>
{
    const plain = repo({ '.gitignore': 'keep' });
    assert.strictEqual(applyIgnore({ projectRoot: plain, home: 'gitignore' }).state, 'applied');
    assert.strictEqual(fs.readFileSync(path.join(plain, '.gitignore'), 'utf8'), `keep\n${OWN_COMMENT}\n/.alfred/\n`);
    const absent = repo();
    assert.strictEqual(applyIgnore({ projectRoot: absent, home: 'gitignore' }).state, 'applied');
    const bytes = Buffer.from([0xff, 0x0a]);
    const odd = repo({ '.gitignore': bytes });
    assert.strictEqual(applyIgnore({ projectRoot: odd, home: 'gitignore' }).state, 'applied');
    assert.ok(fs.readFileSync(path.join(odd, '.gitignore')).subarray(0, 2).equals(bytes), 'an append leaves the earlier bytes as they are');
});

// F8: git does not read a linked .gitignore, so its lines are no ignore: 'current' would be a false answer.
test('apply: a linked .gitignore whose target already holds the lines is refused, never current', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', OLD_LINE);
    const root = repo();
    fs.symlinkSync(target, path.join(root, '.gitignore'));
    const r = applyIgnore({ projectRoot: root, home: 'gitignore' });
    assert.strictEqual(r.state, 'refused');
    assert.match(r.why ?? '', /link/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), OLD_LINE);
});

// F3: only an absent file is made; anything else that is not a plain file is refused, never appended to.
test('apply: a folder where the file should be is refused, and an absent file and folder are made', () =>
{
    const root = repo();
    fs.mkdirSync(path.join(root, '.gitignore'));
    const r = applyIgnore({ projectRoot: root, home: 'gitignore' });
    assert.strictEqual(r.state, 'refused');
    assert.match(r.why ?? '', /not a regular file/);
    const bare = repo();
    fs.rmSync(path.dirname(excludeOf(bare)), { recursive: true });
    const made = applyIgnore({ projectRoot: bare, home: 'exclude' });
    assert.strictEqual(made.state, 'applied');
    assert.ok(fs.readFileSync(excludeOf(bare), 'utf8').includes('/.alfred/'));
});

// F9: a pipe, or a link to one, never hangs a read. The call runs in a child with a time limit, so a hang is a red test.
function inChild(code: string): { out: string; timedOut: boolean }
{
    try { return { out: execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }), timedOut: false }; }
    catch (err) { return { out: String((err as { stdout?: string }).stdout ?? ''), timedOut: (err as { code?: string }).code === 'ETIMEDOUT' }; }
}
const COMMAND = new URL('../scripts/git-hygiene-command.mts', import.meta.url).href;
test('a pipe, or a link to one, is refused and never read to the end', POSIX_NOT_ROOT, () =>
{
    const viaLink = repo();
    const fifo = path.join(TMP, `fifo-${n += 1}`);
    execFileSync('mkfifo', [fifo]);
    fs.symlinkSync(fifo, path.join(viaLink, '.gitignore'));
    const link = inChild(`import { rewriteOwnLine, applyIgnore } from ${JSON.stringify(COMMAND)};
        const seen = []; const done = rewriteOwnLine({ projectRoot: ${JSON.stringify(viaLink)}, root: '.alfred', onRefused: (f, w) => seen.push(w) });
        console.log(JSON.stringify({ done, seen, apply: applyIgnore({ projectRoot: ${JSON.stringify(viaLink)}, home: 'gitignore' }).state }));`);
    assert.strictEqual(link.timedOut, false, 'a link to a pipe hangs nothing');
    assert.deepStrictEqual(JSON.parse(link.out), { done: [], seen: [], apply: 'refused' });
    // A pipe at the name itself is read by git first (it waits on it too), so that case is the core reader's own test: tests/ignore-file.test.mts.
});

// F5: the folder test reads the project folder by its real name, so a project reached through a link is not refused for it.
test('a project folder reached through a link is rewritten and appended to; a linked .gitignore inside it is still refused', POSIX_NOT_ROOT, () =>
{
    const real = repo({ '.gitignore': OLD_LINE });
    const via = path.join(TMP, `via-${n += 1}`);
    fs.symlinkSync(real, via);
    const done = rewrite(via);
    assert.deepStrictEqual(done.done, [path.join(via, '.gitignore')]);
    assert.deepStrictEqual(done.refused, []);
    assert.ok(fs.lstatSync(path.join(real, '.gitignore')).isFile(), 'the file stays a regular file');
    assert.strictEqual(fs.readFileSync(path.join(real, '.gitignore'), 'utf8'), NEW_LINES);
    const fresh = repo({ '.gitignore': 'keep\n' });
    const viaFresh = path.join(TMP, `via-${n += 1}`);
    fs.symlinkSync(fresh, viaFresh);
    assert.strictEqual(applyIgnore({ projectRoot: viaFresh, home: 'gitignore' }).state, 'applied');
    const target = outside('target', OLD_LINE);
    const linked = repo();
    fs.symlinkSync(target, path.join(linked, '.gitignore'));
    const viaLinked = path.join(TMP, `via-${n += 1}`);
    fs.symlinkSync(linked, viaLinked);
    assert.strictEqual(rewrite(viaLinked).refused.length, 1);
    assert.strictEqual(applyIgnore({ projectRoot: viaLinked, home: 'gitignore' }).state, 'refused');
    assert.strictEqual(fs.readFileSync(target, 'utf8'), OLD_LINE);
});

// N1: the caller tells a file that is itself a link (a linked .gitignore, which git does not read) from the other refusals, which it keeps as stops.
test('onRefused says whether the file itself is a link', POSIX_NOT_ROOT, () =>
{
    const seen: Record<string, boolean> = {};
    const note = (name: string) => (_file: string, _why: string, link: boolean): void => { seen[name] = link; };
    const target = outside('target', OLD_LINE);
    const linked = repo();
    fs.symlinkSync(target, path.join(linked, '.gitignore'));
    rewriteOwnLine({ projectRoot: linked, root: '.alfred', onRefused: note('link') });
    const hard = repo({ '.gitignore': OLD_LINE });
    fs.linkSync(path.join(hard, '.gitignore'), path.join(TMP, `hard-${n += 1}.txt`));
    rewriteOwnLine({ projectRoot: hard, root: '.alfred', onRefused: note('hard') });
    const odd = repo({ '.gitignore': Buffer.concat([Buffer.from([0xff, 0x0a]), Buffer.from(OLD_LINE)]) });
    rewriteOwnLine({ projectRoot: odd, root: '.alfred', onRefused: note('bytes') });
    const exclude = repo();
    const real = path.join(TMP, `excl-${n += 1}`);
    fs.writeFileSync(real, OLD_LINE);
    fs.rmSync(excludeOf(exclude));
    fs.symlinkSync(real, excludeOf(exclude));
    rewriteOwnLine({ projectRoot: exclude, root: '.alfred', drop: true, onRefused: note('exclude') });
    assert.deepStrictEqual(seen, { link: true, hard: false, bytes: false, exclude: true });
});

// F6: a refusal is named only where a change was due.
test('a refused file with no change due is not named', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', 'keep\n');
    const linked = repo();
    fs.symlinkSync(target, path.join(linked, '.gitignore'));
    assert.deepStrictEqual(rewrite(linked), { done: [], refused: [] });
    const odd = repo({ '.gitignore': Buffer.from([0xff, 0x0a]) });
    assert.deepStrictEqual(rewrite(odd), { done: [], refused: [] });
    const due = repo({ '.gitignore': Buffer.concat([Buffer.from([0xff, 0x0a]), Buffer.from(OLD_LINE)]) });
    assert.strictEqual(rewrite(due).refused.length, 1, 'with a change due the same file is named');
});

test('cli: a refused home prints one line that names the file and why, and exits 1', POSIX_NOT_ROOT, () =>
{
    const target = outside('target', 'keep\n');
    const root = repo();
    fs.symlinkSync(target, path.join(root, '.gitignore'));
    const script = path.join(import.meta.dirname, '..', 'scripts', 'git-hygiene.js');
    let out = '';
    try { execFileSync(process.execPath, [script, '--root', root, '--apply', 'gitignore'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); assert.fail('exit 1 expected'); }
    catch (err) { assert.strictEqual((err as { status?: number }).status, 1); out = String((err as { stdout?: string }).stdout); }
    assert.match(out, /^git-hygiene: refused \.gitignore \(.*link.*\)\n$/);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep\n');
});
