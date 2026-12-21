// Cursor rule files, Task 4: the pass on disk - failed writes and removals, bad names, folders and unreadable input.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import { sha256 } from '../scripts/install/cursor-rules/plan.mts';
import { COMMA_RAW, MOVED_RAW, OTHER_HASH, POSIX, POSIX_NOT_ROOT, RAW, WANT, fileAt, read, rulesDir, rulesIn, setup, type StoreRule } from '../scripts/cursor-rules-sync-fixture.mts';

test('sync: a read-only folder fails the fresh write, records nothing, goes on', POSIX_NOT_ROOT, (t) =>
{
    const env = setup(t);
    fs.mkdirSync(rulesDir(env), { recursive: true });
    fs.chmodSync(rulesDir(env), 0o555);
    try
    {
        const result = env.run();
        assert.deepStrictEqual({ ...result.record }, {});
        assert.deepStrictEqual(result.written, []);
        assert.strictEqual(result.changed, false);
        assert.ok(env.lines.some((line) => line.startsWith('  !! cursor rule not written: .cursor/rules/ts.mdc')));
        assert.deepStrictEqual(rulesIn(env), []);
    }
    finally { fs.chmodSync(rulesDir(env), 0o755); }
});

test('sync: a failed rewrite removes the stack\'s copy and drops the record', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const held = [env.addStore('ts', MOVED_RAW)];
    t.mock.method(fs, 'renameSync', () => { throw new Error('rename refused'); });
    const second = env.run({ rules: held, record: first.record, created: first.created });
    assert.deepStrictEqual(rulesIn(env), []);
    assert.strictEqual(Object.hasOwn(second.record, 'ts'), false);
    assert.deepStrictEqual(second.removed, ['ts']);
    assert.strictEqual(second.changed, true);
});

test('sync: a failed rewrite whose removal fails too names both and keeps the record', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const held = [env.addStore('ts', MOVED_RAW)];
    const realUnlink = fs.unlinkSync;
    t.mock.method(fs, 'renameSync', () => { throw new Error('rename refused'); });
    t.mock.method(fs, 'unlinkSync', (file: fs.PathLike) =>
    {
        if (String(file).endsWith('ts.mdc')) throw new Error('unlink refused');
        realUnlink(file);
    });
    const second = env.run({ rules: held, record: first.record, created: first.created });
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.strictEqual(second.record.ts, sha256(WANT));
    assert.deepStrictEqual(second.removed, []);
    assert.ok(env.lines.some((line) => line.includes('not rewritten') && line.includes('rename refused')));
    assert.ok(env.lines.some((line) => line.includes('not removed') && line.includes('unlink refused')));
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
});

test('sync: a failed rename leaves neither the target nor the temp file', (t) =>
{
    const env = setup(t);
    t.mock.method(fs, 'renameSync', () => { throw new Error('rename refused'); });
    const result = env.run();
    assert.deepStrictEqual(rulesIn(env), []);
    assert.deepStrictEqual({ ...result.record }, {});
    assert.ok(env.lines.some((line) => line.startsWith('  !! cursor rule not written: .cursor/rules/ts.mdc') && line.includes('rename refused')));
});

test('sync: a leftover temp file of a killed run is replaced', (t) =>
{
    const env = setup(t);
    fs.mkdirSync(rulesDir(env), { recursive: true });
    fs.writeFileSync(path.join(rulesDir(env), '.ts.mdc.alfred-tmp'), 'half');
    const result = env.run();
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
    assert.deepStrictEqual(result.written, ['ts']);
});

test('sync: a comma pattern removes the stack\'s copy', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const held = [env.addStore('ts', COMMA_RAW)];
    const second = env.run({ rules: held, record: first.record, created: first.created });
    assert.deepStrictEqual(rulesIn(env), []);
    assert.deepStrictEqual(second.removed, ['ts']);
    assert.strictEqual(Object.hasOwn(second.record, 'ts'), false);
});

test('sync: a bad name is skipped and named', (t) =>
{
    const env = setup(t, {});
    const { file } = env.addStore('plain', RAW);
    const names = ['../escape', '.hidden', 'a\\b', 'a,b', 'a=b', 'a\u0001b', ''];
    const result = env.run({ rules: names.map((name) => ({ name, file })), record: { '../old': OTHER_HASH } });
    assert.deepStrictEqual(result.written, []);
    assert.strictEqual(env.lines.filter((line) => line.includes('not a plain rule name')).length, names.length + 1);
    assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
    assert.strictEqual(fs.existsSync(path.join(env.dir, 'escape.mdc')), false);
    assert.strictEqual(result.record['../old'], OTHER_HASH);
});

test('sync: rules null changes nothing', (t) =>
{
    const env = setup(t);
    const record = { ts: OTHER_HASH };
    const result = env.run({ rules: null, record, told: ['cursor-rule:x'], created: ['.cursor'] });
    assert.deepStrictEqual({ ...result.record }, record);
    assert.deepStrictEqual(result.told, ['cursor-rule:x']);
    assert.deepStrictEqual(result.created, ['.cursor']);
    assert.strictEqual(result.changed, false);
    assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
    assert.strictEqual(env.lines.length, 1);
    assert.ok(env.lines[0]?.startsWith('  !! '));
});

test('sync: .cursor/rules resolving outside the project writes nothing', POSIX, (t) =>
{
    const env = setup(t);
    // `<dir>/a/link/..` is `<dir>/b` on disk but `<dir>/a` once the path is tidied, so the rules folder under it lies outside the project's real path.
    fs.mkdirSync(path.join(env.dir, 'b', 'c'), { recursive: true });
    fs.mkdirSync(path.join(env.dir, 'a', '.cursor', 'rules'), { recursive: true });
    fs.symlinkSync(path.join(env.dir, 'b', 'c'), path.join(env.dir, 'a', 'link'));
    const result = env.run({ projectRoot: `${env.dir}/a/link/..`, record: { ts: OTHER_HASH } });
    assert.deepStrictEqual(fs.readdirSync(path.join(env.dir, 'a', '.cursor', 'rules')), []);
    assert.deepStrictEqual({ ...result.record }, { ts: OTHER_HASH });
    assert.strictEqual(result.changed, false);
    assert.ok(env.lines.some((line) => line.includes('outside the project')));
});

test('sync: a made .cursor and .cursor/rules are recorded in created', (t) =>
{
    const env = setup(t);
    const first = env.run();
    assert.deepStrictEqual(first.created, ['.cursor', '.cursor/rules']);
    assert.deepStrictEqual(env.run({ record: first.record, created: first.created }).created, ['.cursor', '.cursor/rules']);
});

test('sync: folders that already existed are not recorded in created', (t) =>
{
    const env = setup(t);
    fs.mkdirSync(rulesDir(env), { recursive: true });
    assert.deepStrictEqual(env.run().created, []);
});

test('sync: made folders that end empty are removed, others stay', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const second = env.run({ rules: [], record: first.record, created: first.created });
    assert.deepStrictEqual(second.created, []);
    assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
    const kept = setup(t);
    const again = kept.run();
    fs.writeFileSync(path.join(rulesDir(kept), 'user.mdc'), 'user\n');
    const last = kept.run({ rules: [], record: again.record, created: again.created });
    assert.deepStrictEqual(last.created, ['.cursor', '.cursor/rules']);
    assert.deepStrictEqual(rulesIn(kept), ['user.mdc']);
});

test('sync: a held rule whose store file cannot be read leaves its copy and record and names it once', POSIX_NOT_ROOT, (t) =>
{
    const env = setup(t, { a: RAW, b: RAW });
    const first = env.run();
    const [a, b] = env.held as [StoreRule, StoreRule];
    const before = read(fileAt(env, 'a'));
    fs.writeFileSync(b.file, MOVED_RAW);
    fs.chmodSync(a.file, 0o000);
    env.lines.length = 0;
    const second = env.run({ record: first.record, created: first.created });
    assert.strictEqual(read(fileAt(env, 'a')), before);
    assert.strictEqual(second.record.a, first.record.a);
    assert.strictEqual(env.lines.filter((line) => line.startsWith('  !! cursor rule left:')).length, 1);
    assert.ok(env.lines.some((line) => line.includes('.cursor/rules/a.mdc') && line.includes('store rule could not be read')));
    assert.strictEqual(read(fileAt(env, 'b')), mdcText(MOVED_RAW, 'b'));
    assert.deepStrictEqual(second.updated, ['b']);
});

test('sync: an lstat error other than ENOENT reads as unreadable and writes nothing', (t) =>
{
    const env = setup(t);
    fs.mkdirSync(rulesDir(env), { recursive: true });
    const realLstat = fs.lstatSync;
    t.mock.method(fs, 'lstatSync', (file: fs.PathLike, options?: fs.StatSyncOptions) =>
    {
        if (String(file).endsWith('ts.mdc')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
        return realLstat(file, options);
    });
    const result = env.run({ record: { ts: OTHER_HASH } });
    assert.deepStrictEqual(rulesIn(env), []);
    assert.strictEqual(result.record.ts, OTHER_HASH);
    assert.strictEqual(result.changed, false);
    assert.ok(env.lines.some((line) => line.includes('could not be read')));
});

test('sync: a folder at the name is kept as the user\'s and nothing is written through it', (t) =>
{
    const env = setup(t);
    fs.mkdirSync(path.join(fileAt(env), 'inner'), { recursive: true });
    const result = env.run();
    assert.deepStrictEqual(fs.readdirSync(fileAt(env)), ['inner']);
    assert.deepStrictEqual(result.told, ['cursor-rule:ts']);
    assert.deepStrictEqual(result.written, []);
});

test('sync: the returned record has no prototype, for a plain input record too', (t) =>
{
    const env = setup(t);
    const plain = env.run({ record: { constructor: OTHER_HASH } });
    assert.strictEqual(Object.getPrototypeOf(plain.record), null);
    assert.strictEqual(plain.record.ts, sha256(WANT));
    assert.strictEqual(Object.getPrototypeOf(env.run({ rules: null }).record), null);
});

test('sync: when every copy is gone the record is an empty record', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const second = env.run({ rules: [], record: first.record, created: first.created });
    assert.deepStrictEqual({ ...second.record }, {});
    assert.strictEqual(Object.getPrototypeOf(second.record), null);
});
