// Cursor rule files, Task 4: the pass on disk - failed writes and removals, bad names, folders and unreadable input.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import { isPlainName, sha256 } from '../scripts/install/cursor-rules/plan.mts';
import { COMMA_RAW, MOVED_RAW, OTHER_HASH, POSIX, POSIX_NOT_ROOT, RAW, WANT, fileAt, read, rulesDir, rulesIn, setup, type Env, type StoreRule } from '../scripts/cursor-rules-sync-fixture.mts';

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

// Review M4: where the stack made nothing in `.cursor/rules` (no record, no created entry), a `.cursor` of the user's is not its business.
test('sync unpicked: a .cursor that is a file says nothing where the stack holds no record and made no folder, picked still says it', (t) =>
{
    const env = setup(t);
    fs.writeFileSync(path.join(env.project, '.cursor'), 'mine');
    env.run({ mode: 'unpicked' });
    assert.strictEqual(env.lines.length, 0);
    env.run({ mode: 'picked' });
    assert.ok(env.lines.some((l) => l.includes('.cursor could not be used')), env.lines.join('\n'));
    env.lines.length = 0;
    env.run({ mode: 'unpicked', record: { ts: OTHER_HASH } });
    assert.ok(env.lines.some((l) => l.includes('.cursor could not be used')), 'a recorded copy keeps the line');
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

// `<dir>/a/link/..` is `<dir>/b` on disk but `<dir>/a` once the path is tidied by text.
function dotDotRoot(env: Env): { aside: string; real: string; root: string }
{
    fs.mkdirSync(path.join(env.dir, 'b', 'c'), { recursive: true });
    fs.mkdirSync(path.join(env.dir, 'a'));
    fs.symlinkSync(path.join(env.dir, 'b', 'c'), path.join(env.dir, 'a', 'link'));
    return { aside: path.join(env.dir, 'a'), real: path.join(env.dir, 'b'), root: `${env.dir}/a/link/..` };
}

test('sync: a root with .. after a link builds the folders under the real root, never beside the link', POSIX, (t) =>
{
    const env = setup(t);
    const { aside, real, root } = dotDotRoot(env);
    const result = env.run({ projectRoot: root });
    assert.deepStrictEqual(fs.readdirSync(aside), ['link']);
    assert.strictEqual(read(path.join(real, '.cursor', 'rules', 'ts.mdc')), WANT);
    assert.deepStrictEqual(result.written, ['ts']);
});

test('sync: a root with .. after a link leaves an existing folder beside the link alone', POSIX, (t) =>
{
    const env = setup(t);
    const { aside, real, root } = dotDotRoot(env);
    fs.mkdirSync(path.join(aside, '.cursor', 'rules'), { recursive: true });
    env.run({ projectRoot: root, record: { ts: OTHER_HASH } });
    assert.deepStrictEqual(fs.readdirSync(path.join(aside, '.cursor', 'rules')), []);
    assert.strictEqual(fs.existsSync(path.join(real, '.cursor', 'rules', 'ts.mdc')), true);
});

test('sync: a folder whose parent resolves outside the project is not made', POSIX, (t) =>
{
    const env = setup(t);
    const outside = path.join(env.dir, 'outside');
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(env.project, '.cursor'));
    const realNative = fs.realpathSync.native;
    t.mock.method(fs.realpathSync, 'native', (file: fs.PathLike, options?: fs.EncodingOption) =>
        (String(file).endsWith(`${path.sep}.cursor`) ? outside : realNative(file, options)));
    const result = env.run();
    assert.deepStrictEqual(fs.readdirSync(path.join(env.project, '.cursor')), []);
    assert.deepStrictEqual(fs.readdirSync(outside), []);
    assert.deepStrictEqual(result.created, []);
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

test('sync: a held name whose store file is gone keeps its record even when git tracks the file, and names it once', (t) =>
{
    const env = setup(t);
    const first = env.run();
    fs.rmSync(env.held[0]?.file as string);
    env.lines.length = 0;
    const second = env.run({ record: first.record, created: first.created, tracked: () => 'yes' });
    assert.strictEqual(second.record.ts, first.record.ts);
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(env.lines.filter((line) => line.includes('store rule could not be read')).length, 1);
});

test('sync: a told user file that cannot be read for one run is named once across three runs', POSIX_NOT_ROOT, (t) =>
{
    const env = setup(t);
    fs.mkdirSync(rulesDir(env), { recursive: true });
    fs.writeFileSync(fileAt(env), 'my own rule\n');
    const first = env.run();
    fs.chmodSync(fileAt(env), 0o000);
    const second = env.run({ told: first.told });
    fs.chmodSync(fileAt(env), 0o644);
    const third = env.run({ told: second.told });
    assert.deepStrictEqual(third.told, ['cursor-rule:ts']);
    assert.strictEqual(env.lines.filter((line) => line.includes('cursor rule kept, yours')).length, 1);
});

test('sync: a name that is a Windows device name or holds a colon is skipped', (t) =>
{
    const env = setup(t, {});
    const { file } = env.addStore('plain', RAW);
    const bad = ['con', 'CON', 'Nul.txt', 'aux', 'prn.x', 'com1', 'LPT9', 'lpt3.md', 'a:b', 'c:'];
    const good = ['console', 'com10', 'confusing', 'lpt0', 'auxiliary'];
    for (const name of bad) assert.strictEqual(isPlainName(name), false, name);
    for (const name of good) assert.strictEqual(isPlainName(name), true, name);
    const result = env.run({ rules: bad.map((name) => ({ name, file })) });
    assert.deepStrictEqual(result.written, []);
    assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
});

test('sync: a bad name is printed quoted, so a control character cannot reach the terminal', (t) =>
{
    const env = setup(t, {});
    const { file } = env.addStore('plain', RAW);
    env.run({ rules: [{ name: 'a\u001b[31mb', file }] });
    assert.strictEqual(env.lines.length, 1);
    assert.ok(!env.lines[0]?.includes('\u001b'));
    assert.ok(env.lines[0]?.includes('\\u001b'));
});

test('sync: a name outside the stamp\'s item shape gets one badName line and no file', (t) =>
{
    const bad = ['conin$', 'conout$', 'com\u00b9', 'lpt\u00b2', 'con ', 'a\u202eb', 'a\u009bb', 'Upper', ' lead', 'tail\n'];
    for (const name of bad)
    {
        const env = setup(t, {});
        const { file } = env.addStore('plain', RAW);
        const result = env.run({ rules: [{ name, file }] });
        assert.strictEqual(isPlainName(name), false, JSON.stringify(name));
        assert.strictEqual(env.lines.filter((line) => line.includes('not a plain rule name')).length, 1, JSON.stringify(name));
        assert.deepStrictEqual(result.written, []);
        assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
    }
    for (const name of ['ts-style', 'a', 'x.y_z', '9lives']) assert.strictEqual(isPlainName(name), true, name);
    for (const name of [undefined, null, 5, {}, ['a']]) assert.strictEqual(isPlainName(name), false, String(name));
});
