// Cursor rule files, Task 4: the pass on disk (install/cursor-rules/effects.mts) - the rows of the picked column and the links.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { mdcText } from '../scripts/install/cursor-rules/text.mts';
import { sha256 } from '../scripts/install/cursor-rules/plan.mts';
import { OTHER_HASH, POSIX, WANT, MOVED_RAW, RAW, fileAt, read, rulesDir, rulesIn, seedFile, setup } from '../scripts/cursor-rules-sync-fixture.mts';

test('sync: absent, no record writes the file and records its hash', (t) =>
{
    const env = setup(t);
    const result = env.run();
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(result.written, ['ts']);
    assert.strictEqual(result.record.ts, sha256(WANT));
    assert.strictEqual(result.changed, true);
    assert.deepStrictEqual(env.lines, ['cursor rule written: .cursor/rules/ts.mdc']);
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
});

test('sync: absent, recorded writes it again', (t) =>
{
    const env = setup(t);
    const first = env.run();
    fs.rmSync(fileAt(env));
    const second = env.run({ record: first.record, created: first.created });
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(second.written, ['ts']);
    assert.strictEqual(second.record.ts, sha256(WANT));
});

test('sync: the stack\'s copy unchanged is kept and nothing is logged', (t) =>
{
    const env = setup(t);
    const first = env.run();
    env.lines.length = 0;
    const second = env.run({ record: first.record, created: first.created });
    assert.deepStrictEqual(env.lines, []);
    assert.strictEqual(second.changed, false);
    assert.deepStrictEqual(second.written, []);
    assert.deepStrictEqual({ ...second.record }, { ts: sha256(WANT) });
});

test('sync: the stack\'s copy, store text moved, is rewritten and re-recorded', (t) =>
{
    const env = setup(t);
    const first = env.run();
    const held = [env.addStore('ts', MOVED_RAW)];
    const second = env.run({ rules: held, record: first.record, created: first.created });
    const moved = mdcText(MOVED_RAW, 'ts') as string;
    assert.strictEqual(read(fileAt(env)), moved);
    assert.deepStrictEqual(second.updated, ['ts']);
    assert.strictEqual(second.record.ts, sha256(moved));
    assert.ok(env.lines.includes('cursor rule updated: .cursor/rules/ts.mdc'));
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
});

test('sync: marked, no record, bytes equal is claimed', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    const result = env.run();
    assert.strictEqual(result.record.ts, sha256(WANT));
    assert.strictEqual(result.changed, true);
    assert.deepStrictEqual(result.written, []);
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(env.lines, []);
});

test('sync: marked, bytes differ from both the record and this run\'s text is kept and named once', (t) =>
{
    const env = setup(t);
    const edited = `${WANT}My own line.\n`;
    seedFile(env, 'ts', edited);
    const first = env.run({ record: { ts: sha256(WANT) } });
    assert.strictEqual(read(fileAt(env)), edited);
    assert.strictEqual(env.lines.length, 1);
    assert.ok(env.lines[0]?.startsWith('  !! cursor rule kept, yours: .cursor/rules/ts.mdc'));
    assert.deepStrictEqual(first.told, ['cursor-rule:ts']);
    assert.deepStrictEqual(first.kept, ['ts']);
    assert.strictEqual(first.record.ts, sha256(WANT));
    env.lines.length = 0;
    env.run({ record: first.record, told: first.told });
    assert.deepStrictEqual(env.lines, []);
});

// Review M3: a kept-file entry of a name no rule holds and no record names is dropped, so a later rule of that name is told again.
test('sync: a cursor-rule told entry of a name that is neither held nor recorded is dropped, the others stay', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', 'my own rule\n');
    const first = env.run();
    assert.deepStrictEqual(first.told, ['cursor-rule:ts']);
    const retired = env.run({ rules: [], told: [...first.told, 'link:.cursor'] });
    assert.deepStrictEqual(retired.told, ['link:.cursor']);
    env.lines.length = 0;
    const back = env.run({ told: retired.told });
    assert.strictEqual(env.lines.length, 1, env.lines.join('\n'));
    assert.deepStrictEqual(back.told, ['link:.cursor', 'cursor-rule:ts']);
});

test('sync: a stale record with bytes equal to this run\'s text is claimed and re-recorded', (t) =>
{
    const env = setup(t);
    const first = env.run();
    env.lines.length = 0;
    const second = env.run({ record: { ts: OTHER_HASH }, created: first.created });
    assert.strictEqual(second.record.ts, sha256(read(fileAt(env))));
    assert.strictEqual(second.changed, true);
    assert.deepStrictEqual(env.lines, []);
});

test('sync: an unmarked file of the name is kept and named once, the record dropped', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', 'my own rule\n');
    const result = env.run({ record: { ts: OTHER_HASH } });
    assert.strictEqual(read(fileAt(env)), 'my own rule\n');
    assert.strictEqual(Object.hasOwn(result.record, 'ts'), false);
    assert.deepStrictEqual(result.told, ['cursor-rule:ts']);
    assert.strictEqual(env.lines.length, 1);
    env.lines.length = 0;
    env.run({ told: result.told });
    assert.deepStrictEqual(env.lines, []);
});

test('sync: a tracked file drops the record and is left alone', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    const result = env.run({ record: { ts: sha256(WANT) }, tracked: (rel) => (rel === '.cursor/rules/ts.mdc' ? 'yes' : 'no') });
    assert.strictEqual(Object.hasOwn(result.record, 'ts'), false);
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(env.lines, []);
});

// Re-review N2: where git does not answer, the unpicked column keeps the stack's copy and its record and names it, not drops the record.
test('sync unpicked: a git probe that does not answer keeps the copy and its record and names it', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    const record = { ts: sha256(WANT) };
    const result = env.run({ mode: 'unpicked', record, tracked: () => 'failed' });
    assert.deepStrictEqual({ ...result.record }, record);
    assert.strictEqual(read(fileAt(env)), WANT);
    assert.deepStrictEqual(result.removed, []);
    assert.strictEqual(env.lines.length, 1);
    assert.match(env.lines[0] ?? '', /^  !! cursor rule left: \.cursor\/rules\/ts\.mdc - git could not say whether it is tracked/);
    env.lines.length = 0;
    env.run({ mode: 'unpicked', record, tracked: () => 'failed' });
    assert.strictEqual(env.lines.length, 1, 'a probe that keeps failing is named each run');
    const later = env.run({ mode: 'unpicked', record, tracked: () => 'no' });
    assert.deepStrictEqual(later.removed, ['ts']);
});

// Task 11, R1: a file of the user's own (no marker, no record) is kept with no line where git does not answer, as the table says; the
// line is for a recorded name or a marked copy only.
test('sync unpicked: a git probe that does not answer draws no line for the user\'s own unrecorded file', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', 'my own rule\n');
    const result = env.run({ mode: 'unpicked', record: {}, tracked: () => 'failed' });
    assert.strictEqual(read(fileAt(env)), 'my own rule\n');
    assert.deepStrictEqual({ ...result.record }, {});
    assert.deepStrictEqual(env.lines, []);
    env.run({ mode: 'unpicked', record: {}, tracked: () => 'failed' });
    assert.deepStrictEqual(env.lines, [], 'a second run is as silent');
});

test('sync unpicked: a git probe that does not answer still names an unrecorded marked copy and a recorded user file', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    env.run({ mode: 'unpicked', record: {}, tracked: () => 'failed' });
    assert.strictEqual(env.lines.length, 1);
    assert.match(env.lines[0] ?? '', /git could not say whether it is tracked/);
    assert.strictEqual(read(fileAt(env)), WANT);
    env.lines.length = 0;
    seedFile(env, 'ts', 'my own rule\n');
    const result = env.run({ mode: 'unpicked', record: { ts: OTHER_HASH }, tracked: () => 'failed' });
    assert.strictEqual(env.lines.length, 1);
    assert.deepStrictEqual({ ...result.record }, { ts: OTHER_HASH });
    assert.strictEqual(read(fileAt(env)), 'my own rule\n');
});

// Task 11, L1: a rule only a member picked is not the root's own (the pass is handed it as `memberOnly`), but a byte-exact marked copy of it with
// no record is a stack copy left by an earlier run: it goes like a copy of a rule no longer held, so it cannot go stale. A user's file stays.
test('sync: a byte-exact marked unrecorded copy of a member-only rule is removed', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    const result = env.run({ rules: [], memberOnly: env.held, record: {} });
    assert.deepStrictEqual(result.removed, ['ts']);
    assert.deepStrictEqual(rulesIn(env), []);
    assert.deepStrictEqual({ ...result.record }, {});
    assert.ok(env.lines.some((l) => l.includes('cursor rule removed: .cursor/rules/ts.mdc')), env.lines.join('\n'));
});

test('sync: an edited marked copy and an unmarked file of a member-only rule stay, and are named once', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', `${WANT}my edit\n`);
    const first = env.run({ rules: [], memberOnly: env.held, record: {} });
    assert.strictEqual(read(fileAt(env)), `${WANT}my edit\n`);
    assert.deepStrictEqual(first.removed, []);
    assert.strictEqual(env.lines.length, 1, env.lines.join('\n'));
    env.lines.length = 0;
    env.run({ rules: [], memberOnly: env.held, record: {}, told: first.told });
    assert.deepStrictEqual(env.lines, [], 'a second run is silent');
    seedFile(env, 'ts', 'my own rule\n');
    env.run({ rules: [], memberOnly: env.held, record: {}, told: [] });
    assert.strictEqual(read(fileAt(env)), 'my own rule\n');
});

test('sync: a member-only rule with no file writes none, and a held rule of the same list still does', (t) =>
{
    const env = setup(t, { ts: RAW, other: MOVED_RAW });
    const [ts, other] = env.held;
    const result = env.run({ rules: [other as (typeof env.held)[number]], memberOnly: [ts as (typeof env.held)[number]], record: {} });
    assert.deepStrictEqual(rulesIn(env), ['other.mdc']);
    assert.deepStrictEqual(result.written, ['other']);
});

test('sync: a link at .cursor writes nothing through it', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(env.project, '.cursor'));
    const result = env.run({ record: { ts: OTHER_HASH } });
    assert.deepStrictEqual(fs.readdirSync(target), []);
    assert.deepStrictEqual(result.told, ['cursor-rules:link']);
    assert.deepStrictEqual({ ...result.record }, { ts: OTHER_HASH });
    assert.strictEqual(result.changed, false);
    assert.strictEqual(env.lines.length, 1);
    env.lines.length = 0;
    env.run({ told: result.told });
    assert.deepStrictEqual(env.lines, []);
});

// With Cursor left out the 'session start sends the text' line is wrong. A non-empty record means copies of the stack's stay behind the
// link, so that is said once, in its own words - except for a link at `.cursor` the agent-folder pass already named (its `link:.cursor` entry).
test('sync unpicked: a link at .cursor or .cursor/rules with copies recorded says once that they stay', POSIX, (t) =>
{
    for (const at of ['.cursor', '.cursor/rules'])
    {
        const env = setup(t);
        const target = path.join(env.dir, 'elsewhere');
        fs.mkdirSync(target);
        if (at === '.cursor/rules') fs.mkdirSync(path.join(env.project, '.cursor'));
        fs.symlinkSync(target, path.join(env.project, ...at.split('/')));
        const result = env.run({ mode: 'unpicked', record: { ts: OTHER_HASH } });
        assert.strictEqual(env.lines.length, 1, at);
        assert.match(env.lines[0] ?? '', new RegExp(`${at} is a link - the stack's Cursor rule copies behind it stay; nothing is removed through it`), at);
        assert.doesNotMatch(env.lines[0] ?? '', /session start/, at);
        assert.deepStrictEqual(result.told, ['cursor-rules:link-unpicked'], at);
        assert.deepStrictEqual({ ...result.record }, { ts: OTHER_HASH }, at);
        assert.deepStrictEqual(fs.readdirSync(target), [], at);
        env.lines.length = 0;
        env.run({ mode: 'unpicked', record: { ts: OTHER_HASH }, told: result.told });
        assert.deepStrictEqual(env.lines, [], `${at}: said once`);
    }
});

test('sync unpicked: a link at .cursor the agent-folder pass named, or with no record, adds no line', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(env.project, '.cursor'));
    const named = env.run({ mode: 'unpicked', record: { ts: OTHER_HASH }, told: ['link:.cursor'] });
    assert.deepStrictEqual(env.lines, [], 'the agent-folder line names this link');
    assert.deepStrictEqual(named.told, ['link:.cursor']);
    const empty = env.run({ mode: 'unpicked' });
    assert.deepStrictEqual(env.lines, [], 'no copies recorded, nothing stays behind');
    assert.deepStrictEqual(empty.told, []);
});

// Carried from the Task 9 re-review: where the first agent-folder pass could not read the versioning it adds no `link:.cursor` entry,
// but `.cursor` is then in `created` and that pass still names the link, so this pass adds no second line.
test('sync unpicked: a link at .cursor while created holds .cursor adds no line', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(env.project, '.cursor'));
    const result = env.run({ mode: 'unpicked', record: { ts: OTHER_HASH }, created: ['.cursor'] });
    assert.deepStrictEqual(env.lines, []);
    assert.deepStrictEqual(result.told, []);
});

// The unpicked line has its own told entry, so a switch between picked and unpicked does not hide the other mode's line.
test('sync: a switch between picked and unpicked over a link at .cursor/rules says each mode\'s line once', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(env.project, '.cursor'));
    fs.symlinkSync(target, rulesDir(env));
    const record = { ts: OTHER_HASH };
    const picked = env.run({ record });
    assert.deepStrictEqual([picked.told, env.lines.length], [['cursor-rules:link'], 1]);
    env.lines.length = 0;
    const unpicked = env.run({ mode: 'unpicked', record, told: picked.told });
    assert.deepStrictEqual([unpicked.told, env.lines.length], [['cursor-rules:link-unpicked'], 1]);
    env.lines.length = 0;
    const again = env.run({ mode: 'unpicked', record, told: unpicked.told });
    assert.deepStrictEqual([again.told, env.lines.length], [['cursor-rules:link-unpicked'], 0]);
    const back = env.run({ record, told: again.told });
    assert.deepStrictEqual([back.told, env.lines.length], [['cursor-rules:link'], 1]);
});

test('sync: a link at .cursor/rules writes nothing through it', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(env.project, '.cursor'));
    fs.symlinkSync(target, rulesDir(env));
    const result = env.run();
    assert.deepStrictEqual(fs.readdirSync(target), []);
    assert.deepStrictEqual(result.told, ['cursor-rules:link']);
    assert.strictEqual(env.lines.length, 1);
});

test('sync: a link at <name>.mdc writes nothing through it', POSIX, (t) =>
{
    const env = setup(t);
    const target = path.join(env.dir, 'user-file.mdc');
    fs.writeFileSync(target, 'user text\n');
    fs.mkdirSync(rulesDir(env), { recursive: true });
    fs.symlinkSync(target, fileAt(env));
    const result = env.run();
    assert.strictEqual(read(target), 'user text\n');
    assert.strictEqual(fs.lstatSync(fileAt(env)).isSymbolicLink(), true);
    assert.deepStrictEqual(result.told, ['cursor-rule:ts']);
    assert.strictEqual(env.lines.length, 1);
});

test('sync: a link that was told about is forgotten once it is gone', (t) =>
{
    const env = setup(t);
    assert.deepStrictEqual(env.run({ told: ['cursor-rules:link'] }).told, []);
});

test('sync: a recorded name no rule holds is removed', (t) =>
{
    const env = setup(t, { ts: RAW, old: RAW });
    const first = env.run();
    assert.deepStrictEqual(rulesIn(env), ['old.mdc', 'ts.mdc']);
    env.lines.length = 0;
    const second = env.run({ rules: env.held.filter((rule) => rule.name === 'ts'), record: first.record, created: first.created });
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
    assert.deepStrictEqual(second.removed, ['old']);
    assert.strictEqual(Object.hasOwn(second.record, 'old'), false);
    assert.strictEqual(second.changed, true);
    assert.ok(env.lines[0]?.startsWith('cursor rule removed: .cursor/rules/old.mdc - '));
});

test('sync: a user file at a dropped name stays', (t) =>
{
    const env = setup(t);
    seedFile(env, 'old', 'user text\n');
    const result = env.run({ record: { old: OTHER_HASH } });
    assert.strictEqual(read(fileAt(env, 'old')), 'user text\n');
    assert.strictEqual(Object.hasOwn(result.record, 'old'), false);
    assert.deepStrictEqual(result.removed, []);
});

test('sync: a user file is in kept only on the run that first names it', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', 'my own rule\n');
    const first = env.run();
    const second = env.run({ told: first.told });
    assert.deepStrictEqual(first.kept, ['ts']);
    assert.deepStrictEqual(second.kept, []);
    assert.deepStrictEqual(second.told, ['cursor-rule:ts']);
});
