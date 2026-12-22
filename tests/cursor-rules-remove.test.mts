// Cursor rule files, Task 7: removal where Cursor is not picked (the sync pass, unpicked) and at uninstall and remove-nested
// (removeCursorRules, install/cursor-rules/effects.mts).
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as realRuntime from '../scripts/install/runtime.mts';
import { CURSOR_VERSIONING_IGNORE } from '../scripts/install/agent-folders/constants.mts';
import { EXCLUDE_COMMENT, LOG, WHY_KEPT } from '../scripts/install/cursor-rules/constants.mts';
import { removeCursorRules } from '../scripts/install/cursor-rules/effects.mts';
import { sha256 } from '../scripts/install/cursor-rules/plan.mts';
import { ownExcludes } from '../scripts/install/cursor-rules/exclude.mts';
import type { Runtime } from '../scripts/install/cursor-rules/types.mts';
import { MOVED_RAW, POSIX, POSIX_NOT_ROOT, RAW, WANT, fileAt, read, rulesDir, rulesIn, seedFile, setup } from '../scripts/cursor-rules-sync-fixture.mts';
import type { Env } from '../scripts/cursor-rules-sync-fixture.mts';

const rt: Runtime = realRuntime;
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// Two rules written by a picked pass: the env, and the record, told and created the pass handed back.
function installed(t: Parameters<typeof setup>[0])
{
    const env = setup(t, { ts: RAW, other: MOVED_RAW });
    const first = env.run();
    return { env, record: first.record, created: first.created };
}
const removal = (env: Env, over: Partial<Parameters<typeof removeCursorRules>[0]> & { record: Record<string, string>; created: string[] }) =>
    removeCursorRules({ projectRoot: env.project, scope: 'project', rt, excludes: false, log: (line) => env.lines.push(line), ...over });

test('sync unpicked: the stack\'s copies go, a user-edited one and a user file stay', (t) =>
{
    const { env, record, created } = installed(t);
    seedFile(env, 'mine', '# mine\n');
    fs.appendFileSync(fileAt(env, 'other'), 'my edit\n');
    const done = env.run({ mode: 'unpicked', record, created });
    assert.deepStrictEqual(rulesIn(env), ['mine.mdc', 'other.mdc']);
    assert.deepStrictEqual(done.removed, ['ts']);
    assert.deepStrictEqual(Object.keys(done.record), ['other']);
    assert.ok(env.lines.some((l) => l.includes('cursor rule removed: .cursor/rules/ts.mdc - Cursor is not picked here (Agents)')), env.lines.join('\n'));
    assert.strictEqual(env.lines.filter((l) => l.includes('cursor rule kept') && l.includes('other.mdc')).length, 1);
    assert.ok(done.created.includes('.cursor'));
});

test('sync unpicked: a second run names nothing again, and the .cursor line comes once', (t) =>
{
    const { env, record, created } = installed(t);
    fs.appendFileSync(fileAt(env, 'other'), 'my edit\n');
    const first = env.run({ mode: 'unpicked', record, created });
    assert.strictEqual(env.lines.filter((l) => l === '  .cursor stays - it holds files of yours').length, 1, env.lines.join('\n'));
    env.lines.length = 0;
    const second = env.run({ mode: 'unpicked', record: first.record, told: first.told, created: first.created });
    assert.deepStrictEqual(env.lines, []);
    assert.strictEqual(second.changed, false);
});

test('sync unpicked: nothing the stack wrote means the folders it made go', (t) =>
{
    const { env, record, created } = installed(t);
    const done = env.run({ mode: 'unpicked', record, created });
    assert.strictEqual(fs.existsSync(path.join(env.project, '.cursor')), false);
    assert.deepStrictEqual(done.created, []);
    assert.deepStrictEqual(Object.keys(done.record), []);
});

test('sync unpicked: a marked copy with no record and this run\'s bytes goes', (t) =>
{
    const env = setup(t);
    seedFile(env, 'ts', WANT);
    const done = env.run({ mode: 'unpicked' });
    assert.deepStrictEqual(rulesIn(env), []);
    assert.deepStrictEqual(done.removed, ['ts']);
});

test('sync unpicked: a recorded name whose file the user deleted drops the record', (t) =>
{
    const env = setup(t);
    const done = env.run({ mode: 'unpicked', record: { ts: sha256(WANT) } });
    assert.deepStrictEqual(Object.keys(done.record), []);
    assert.deepStrictEqual(env.lines, []);
});

test('sync unpicked: a link at .cursor/rules removes nothing behind it', POSIX, (t) =>
{
    const { env, record, created } = installed(t);
    const elsewhere = path.join(env.dir, 'elsewhere');
    fs.renameSync(rulesDir(env), elsewhere);
    fs.symlinkSync(elsewhere, rulesDir(env));
    env.run({ mode: 'unpicked', record, created });
    assert.deepStrictEqual(fs.readdirSync(elsewhere).sort(), ['other.mdc', 'ts.mdc']);
});

test('remove: the recorded copies and the folder they made go', (t) =>
{
    const { env, record, created } = installed(t);
    const done = removal(env, { record, created });
    assert.deepStrictEqual(done.removed.sort(), ['other', 'ts']);
    assert.strictEqual(done.failed, false);
    assert.strictEqual(fs.existsSync(rulesDir(env)), false);
    assert.deepStrictEqual(done.created, ['.cursor']);
    assert.ok(fs.existsSync(path.join(env.project, '.cursor')), 'removeAgentFolders takes .cursor');
    assert.ok(env.lines.some((l) => l === 'cursor rule removed: .cursor/rules/ts.mdc - the install is removed'), env.lines.join('\n'));
});

test('remove: an unrecorded marked copy stays and is named once, a user file stays silently', (t) =>
{
    const { env, record, created } = installed(t);
    seedFile(env, 'late', WANT);
    seedFile(env, 'mine', '# mine\n');
    const done = removal(env, { record, created });
    assert.deepStrictEqual(rulesIn(env), ['late.mdc', 'mine.mdc']);
    assert.deepStrictEqual(done.removed.sort(), ['other', 'ts']);
    const named = env.lines.filter((l) => l.includes('late.mdc'));
    assert.deepStrictEqual(named, ['cursor rule kept: .cursor/rules/late.mdc - the stamp does not record it, so it stays']);
    assert.ok(!env.lines.some((l) => l.includes('mine.mdc')));
    assert.deepStrictEqual(done.created, ['.cursor', '.cursor/rules']);
});

test('remove: a recorded copy whose hash is stale is named and kept', (t) =>
{
    const { env, record, created } = installed(t);
    const done = removal(env, { record: { ...record, ts: sha256(MOVED_RAW) }, created });
    assert.deepStrictEqual(done.removed, ['other']);
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
    assert.ok(env.lines.some((l) => l.includes('cursor rule kept: .cursor/rules/ts.mdc')), env.lines.join('\n'));
});

test('remove: a link at .cursor/rules removes nothing behind it', POSIX, (t) =>
{
    const { env, record, created } = installed(t);
    const elsewhere = path.join(env.dir, 'elsewhere');
    fs.renameSync(rulesDir(env), elsewhere);
    fs.symlinkSync(elsewhere, rulesDir(env));
    const done = removal(env, { record, created });
    assert.deepStrictEqual(done.removed, []);
    assert.deepStrictEqual(fs.readdirSync(elsewhere).sort(), ['other.mdc', 'ts.mdc']);
    assert.ok(env.lines.some((l) => l.includes('cursor rule kept: .cursor/rules - it is a link')), env.lines.join('\n'));
});

test('remove: a link at .cursor removes nothing behind it', POSIX, (t) =>
{
    const { env, record, created } = installed(t);
    const elsewhere = path.join(env.dir, 'elsewhere');
    fs.renameSync(path.join(env.project, '.cursor'), elsewhere);
    fs.symlinkSync(elsewhere, path.join(env.project, '.cursor'));
    const done = removal(env, { record, created });
    assert.deepStrictEqual(done.removed, []);
    assert.deepStrictEqual(fs.readdirSync(path.join(elsewhere, 'rules')).sort(), ['other.mdc', 'ts.mdc']);
    assert.ok(env.lines.some((l) => l.includes('cursor rule kept: .cursor - it is a link')), env.lines.join('\n'));
});

test('remove: a link at <name>.mdc is left', POSIX, (t) =>
{
    const { env, record, created } = installed(t);
    const outside = path.join(env.dir, 'outside.mdc');
    fs.writeFileSync(outside, WANT);
    fs.rmSync(fileAt(env, 'ts'));
    fs.symlinkSync(outside, fileAt(env, 'ts'));
    const done = removal(env, { record, created });
    assert.deepStrictEqual(done.removed, ['other']);
    assert.strictEqual(fs.lstatSync(fileAt(env, 'ts')).isSymbolicLink(), true);
    assert.strictEqual(read(outside), WANT);
});

test('remove: a guard that refuses a path keeps it with the outside reason, and the folder with it', (t) =>
{
    const { env, record, created } = installed(t);
    const target = fileAt(env, 'ts');
    const done = removal(env, { record, created, guard: (at) => at !== fs.realpathSync.native(target) && at !== target });
    assert.deepStrictEqual(done.removed, ['other']);
    assert.ok(fs.existsSync(target));
    assert.ok(env.lines.some((l) => l === '  kept: .cursor/rules/ts.mdc - outside this folder'), env.lines.join('\n'));
    assert.ok(done.created.includes('.cursor/rules'));
});

test('remove: a failed unlink sets failed and keeps the file', POSIX_NOT_ROOT, (t) =>
{
    const { env, record, created } = installed(t);
    fs.chmodSync(rulesDir(env), 0o555);
    let done: ReturnType<typeof removeCursorRules>;
    try { done = removal(env, { record, created }); }
    finally { fs.chmodSync(rulesDir(env), 0o755); }
    assert.strictEqual(done.failed, true);
    assert.deepStrictEqual(done.removed, []);
    assert.ok(env.lines.some((l) => l.includes('cursor rule not removed')), env.lines.join('\n'));
});

test('remove: a project with no .cursor folder is a no-op', (t) =>
{
    const env = setup(t);
    const done = removal(env, { record: { ts: sha256(WANT) }, created: ['.cursor', '.cursor/rules'] });
    assert.deepStrictEqual(done, { created: ['.cursor'], removed: [], failed: false });
    assert.deepStrictEqual(env.lines, []);
});

test('remove: a tracked copy at local scope is left and only its record goes', (t) =>
{
    const { env, record, created } = installed(t);
    git(env.project, 'init', '-q');
    git(env.project, 'add', '--', '.cursor/rules/ts.mdc');
    git(env.project, 'commit', '-q', '-m', 'x');
    const done = removal(env, { record, created, scope: 'local' });
    assert.deepStrictEqual(done.removed, ['other']);
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
});

// Review M4: an install that never held copies has nothing to remove, so a `.cursor` link or file of the user's draws no line and no failure.
test('remove: a .cursor link or file says nothing where the record is empty and the stack made no .cursor/rules', POSIX, (t) =>
{
    const env = setup(t);
    const elsewhere = path.join(env.dir, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(env.project, '.cursor'));
    assert.deepStrictEqual(removal(env, { record: {}, created: [] }), { created: [], removed: [], failed: false });
    fs.rmSync(path.join(env.project, '.cursor'));
    fs.writeFileSync(path.join(env.project, '.cursor'), 'mine');
    assert.deepStrictEqual(removal(env, { record: {}, created: [] }), { created: [], removed: [], failed: false });
    assert.strictEqual(env.lines.length, 0);
    removal(env, { record: { ts: sha256(WANT) }, created: [] });
    assert.ok(env.lines.some((l) => l.includes('cursor rule kept: .cursor')), 'a recorded copy keeps the line');
});

// Review M2: a git probe that does not answer is a failure to name, not 'tracked': the copies stay, each is named, and the stamp stays.
test('remove: a git probe that fails keeps every copy, names each and sets failed', (t) =>
{
    const { env, record, created } = installed(t);
    const silent: Runtime = { spawnCommand: () => ({ status: null, stdout: '' }) };
    const done = removal(env, { record, created, scope: 'local', rt: silent });
    assert.strictEqual(done.failed, true);
    assert.deepStrictEqual(done.removed, []);
    assert.deepStrictEqual(rulesIn(env), ['other.mdc', 'ts.mdc']);
    for (const name of ['ts', 'other']) assert.ok(env.lines.some((l) => l.startsWith('  !! cursor rule left:') && l.includes(`${name}.mdc`) && l.includes('git')), env.lines.join('\n'));
});

test('remove: an untracked copy at local scope goes, with its exclude pair', (t) =>
{
    const { env, record, created } = installed(t);
    git(env.project, 'init', '-q');
    const exclude = path.join(env.project, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, ['ts', 'other'].map((n) => `${EXCLUDE_COMMENT}\n/.cursor/rules/${n}.mdc\n`).join(''));
    const done = removal(env, { record, created, scope: 'local', excludes: true });
    assert.deepStrictEqual(done.removed.sort(), ['other', 'ts']);
    assert.strictEqual(read(exclude).includes('.cursor'), false);
    assert.deepStrictEqual(ownExcludes({ projectRoot: env.project, rt }), []);
});

// Task 11, R2: in a linked worktree the exclude file is the main checkout's, so the uninstall takes none of its pairs out. It names
// the pairs it leaves, once, so the user can take them out by hand.
test('remove: an uninstall in a linked worktree removes the copies, leaves the shared pairs and names them once', (t) =>
{
    const env = setup(t, { ts: RAW, other: MOVED_RAW });
    const main = path.join(env.dir, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
    git(main, 'worktree', 'add', '-q', env.project);
    const first = env.run();
    const exclude = path.join(main, '.git', 'info', 'exclude');
    const pairs = ['ts', 'other'].map((n) => `${EXCLUDE_COMMENT}\n/.cursor/rules/${n}.mdc\n`).join('');
    fs.appendFileSync(exclude, pairs);
    const before = read(exclude);
    const done = removal(env, { record: first.record, created: first.created, scope: 'local', excludes: true });
    assert.deepStrictEqual(done.removed.sort(), ['other', 'ts']);
    assert.deepStrictEqual(rulesIn(env), []);
    assert.strictEqual(read(exclude), before);
    const said = env.lines.filter((l) => l.includes('exclude lines left'));
    assert.strictEqual(said.length, 1, env.lines.join('\n'));
    for (const name of ['ts', 'other']) assert.ok((said[0] ?? '').includes(`/.cursor/rules/${name}.mdc`), said.join('\n'));
    assert.match(said[0] ?? '', /linked worktree/);
});

test('remove: an uninstall in a plain checkout takes its pairs out and says nothing about left lines', (t) =>
{
    const { env, record, created } = installed(t);
    git(env.project, 'init', '-q');
    const exclude = path.join(env.project, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, ['ts', 'other'].map((n) => `${EXCLUDE_COMMENT}\n/.cursor/rules/${n}.mdc\n`).join(''));
    removal(env, { record, created, scope: 'local', excludes: true });
    assert.strictEqual(env.lines.some((l) => l.includes('exclude lines left')), false, env.lines.join('\n'));
});

test('remove: an exclude pair of a copy that stays is kept', (t) =>
{
    const { env, record, created } = installed(t);
    git(env.project, 'init', '-q');
    const exclude = path.join(env.project, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, ['ts', 'other'].map((n) => `${EXCLUDE_COMMENT}\n/.cursor/rules/${n}.mdc\n`).join(''));
    fs.appendFileSync(fileAt(env, 'ts'), 'my edit\n');
    removal(env, { record, created, scope: 'local', excludes: true });
    assert.deepStrictEqual(ownExcludes({ projectRoot: env.project, rt }), ['ts']);
});

test('remove: excludes false leaves the exclude file as it is', (t) =>
{
    const { env, record, created } = installed(t);
    git(env.project, 'init', '-q');
    const exclude = path.join(env.project, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const text = `${EXCLUDE_COMMENT}\n/.cursor/rules/ts.mdc\n`;
    fs.writeFileSync(exclude, text);
    removal(env, { record, created, scope: 'local', excludes: false });
    assert.strictEqual(read(exclude), text);
});

test('remove: a name in the record that is no plain name is skipped and named', (t) =>
{
    const { env, record, created } = installed(t);
    const done = removal(env, { record: { ...record, '../x': sha256(WANT) }, created });
    assert.deepStrictEqual(done.removed.sort(), ['other', 'ts']);
    assert.ok(env.lines.some((l) => l.includes('is not a plain rule name')), env.lines.join('\n'));
});

// Fix round 1.
test('remove: an unreadable recorded copy is left, named with !!, and sets failed so the stamp stays', POSIX_NOT_ROOT, (t) =>
{
    const { env, record, created } = installed(t);
    fs.chmodSync(fileAt(env, 'ts'), 0);
    let done: ReturnType<typeof removeCursorRules>;
    try { done = removal(env, { record, created }); }
    finally { fs.chmodSync(fileAt(env, 'ts'), 0o644); }
    assert.strictEqual(done.failed, true);
    assert.deepStrictEqual(done.removed, ['other']);
    assert.ok(env.lines.some((l) => l === LOG.unread('ts')), env.lines.join('\n'));
    assert.ok(LOG.unread('ts').includes('!!'));
    assert.deepStrictEqual(rulesIn(env), ['ts.mdc']);
});

test('remove: a .cursor folder that cannot be looked at sets failed and removes nothing', POSIX_NOT_ROOT, (t) =>
{
    const { env, record, created } = installed(t);
    fs.chmodSync(env.project, 0);
    let done: ReturnType<typeof removeCursorRules>;
    try { done = removal(env, { record, created }); }
    finally { fs.chmodSync(env.project, 0o755); }
    assert.strictEqual(done.failed, true);
    assert.deepStrictEqual(done.removed, []);
    assert.deepStrictEqual(rulesIn(env), ['other.mdc', 'ts.mdc']);
});

test('remove: a recorded copy with a stale hash is kept for its own reason, not as an edit', (t) =>
{
    const { env, record, created } = installed(t);
    removal(env, { record: { ...record, ts: sha256(MOVED_RAW) }, created });
    assert.ok(env.lines.includes(LOG.keptAt('ts', WHY_KEPT.differs)), env.lines.join('\n'));
    assert.ok(!env.lines.some((l) => l.includes('was edited')), env.lines.join('\n'));
    assert.ok(WHY_KEPT.differs.includes('record'));
});

test('sync unpicked: a .cursor left holding only the stack\'s own .gitignore is not called a folder of yours', (t) =>
{
    const { env, record, created } = installed(t);
    fs.writeFileSync(path.join(env.project, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    env.lines.length = 0;
    const done = env.run({ mode: 'unpicked', record, created });
    assert.strictEqual(fs.existsSync(rulesDir(env)), false);
    assert.ok(fs.existsSync(path.join(env.project, '.cursor', '.gitignore')));
    assert.ok(!env.lines.some((l) => l.includes('stays - it holds files of yours')), env.lines.join('\n'));
    assert.deepStrictEqual(done.told, []);
});

test('sync unpicked: a .cursor that holds a user file beside the stack\'s .gitignore is said once', (t) =>
{
    const { env, record, created } = installed(t);
    fs.writeFileSync(path.join(env.project, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    fs.writeFileSync(path.join(env.project, '.cursor', 'mcp.json'), '{}\n');
    env.lines.length = 0;
    env.run({ mode: 'unpicked', record, created });
    assert.strictEqual(env.lines.filter((l) => l.includes('stays - it holds files of yours')).length, 1, env.lines.join('\n'));
});

test('sync unpicked: a .cursor/.gitignore that is not the stack\'s text counts as a file of yours', (t) =>
{
    const { env, record, created } = installed(t);
    fs.writeFileSync(path.join(env.project, '.cursor', '.gitignore'), 'mine\n');
    env.lines.length = 0;
    env.run({ mode: 'unpicked', record, created });
    assert.strictEqual(env.lines.filter((l) => l.includes('stays - it holds files of yours')).length, 1, env.lines.join('\n'));
});
