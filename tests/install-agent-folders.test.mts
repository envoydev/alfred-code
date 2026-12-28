// Workspace versioning, task 6 (D4 / D8): the agent-folder pass - `local` keeps `.claude` and `.cursor` out of git through
// one `.gitignore` each - and uninstall taking the stack's texts back. The pure table first, then the pass on temp
// repositories, then whole installer runs.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import * as docsModule from '../scripts/install/docs.mts';
import { CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE, keptLine, notServedEntry, notServedNotice, ownNotice, trackedNotice } from '../scripts/install/agent-folders/constants.mts';
import { apply } from '../scripts/install/agent-folders/effects.mts';
import { folderPlan } from '../scripts/install/agent-folders/plan.mts';
import * as rt from '../scripts/install/runtime.mts';
import * as variablesModule from '../scripts/install/variables.mts';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { heldFile } from './variables-fixture.mts';

const require = createRequire(import.meta.url);
const variables = variablesModule as unknown as VariablesApi;
const docs = docsModule as unknown as DocsApi;

type FolderFacts = Parameters<typeof folderPlan>[0];
// The JavaScript modules whose inferred types do not hold here (a `null` default reads as the only value): the members this file uses.
interface VariablesApi { ignoreVerdict(projectRoot: string, dataRoot: string, rel?: string | null): { ignored: boolean; source?: string; line?: number; own?: boolean } }
interface DocsApi { docsVersioningAdvice(options: { projectRoot: string; docsPath: string; scope: string; dataRoot: string }): { value: string; firm: boolean } }
interface RunOptions { cursor?: boolean; cursorDirLater?: boolean; scope?: string; versioning?: string | null; told?: string[]; created?: string[]; second?: boolean; skip?: Record<string, string | null> }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-folders-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
let seq = 0;
const project = ({ repo = true }: { repo?: boolean } = {}): string =>
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(root, { recursive: true });
    if (repo) git(root, 'init', '-q');
    return fs.realpathSync.native(root);
};
const read = (root: string, ...rel: string[]): string | null => { try { return fs.readFileSync(path.join(root, ...rel), 'utf8'); } catch { return null; } };
const put = (root: string, rel: string, text: string): void => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const run = (root: string, { scope = 'project', versioning = 'local', told = [], created = [], second = false, skip, cursor, cursorDirLater }: RunOptions = {}) =>
{
    const lines: string[] = [];
    const record = apply({ projectRoot: root, claudeDir: path.join(root, '.claude'), scope, log: (l) => lines.push(l), rt, told, created }, { versioning, second, ...(skip === undefined ? {} : { skip }), ...(cursor === undefined ? {} : { cursor }), ...(cursorDirLater === undefined ? {} : { cursorDirLater }) });
    return { lines, ...record };
};

const PLAN: FolderFacts = { folder: '.claude', scope: 'project', versioning: 'local', have: null, tracked: false, inRepo: true, told: [], created: [] };
const PLAN_TABLE: [string, Partial<FolderFacts>, Record<string, unknown>][] = [
    ['local scope keeps today\'s text on .claude', { scope: 'local', versioning: 'local' }, { action: 'write', text: CLAUDE_IGNORE }],
    ['local scope with versioning git still keeps today\'s text', { scope: 'local', versioning: 'git' }, { action: 'write', text: CLAUDE_IGNORE }],
    ['project + local writes the versioning text on .claude', {}, { action: 'write', text: CLAUDE_VERSIONING_IGNORE }],
    ['project + local writes the versioning text on .cursor', { folder: '.cursor' }, { action: 'write', text: CURSOR_VERSIONING_IGNORE }],
    ['user scope + local writes both too', { scope: 'user', folder: '.cursor' }, { action: 'write', text: CURSOR_VERSIONING_IGNORE }],
    ['local scope + local writes the versioning text on .cursor too', { scope: 'local', folder: '.cursor' }, { action: 'write', text: CURSOR_VERSIONING_IGNORE }],
    ['local scope + git writes nothing on .cursor', { scope: 'local', versioning: 'git', folder: '.cursor' }, { action: 'keep' }],
    ['project + git removes the stack text', { versioning: 'git', have: CLAUDE_VERSIONING_IGNORE }, { action: 'remove', dir: false }],
    ['project + git removes the old local scope text', { versioning: 'git', have: CLAUDE_IGNORE }, { action: 'remove', dir: false }],
    ['project + git with no file does nothing', { versioning: 'git' }, { action: 'keep' }],
    ['project + git keeps anything else', { versioning: 'git', have: `${CLAUDE_VERSIONING_IGNORE}!keep.md\n` }, { action: 'keep' }],
    ['an unknown versioning (null) with no file writes nothing', { versioning: null }, { action: 'keep' }],
    ['an unknown versioning (null) keeps a stack text on .claude', { versioning: null, have: CLAUDE_VERSIONING_IGNORE }, { action: 'keep' }],
    ['an unknown versioning (null) keeps the recorded .cursor and its stack text', { folder: '.cursor', versioning: null, have: CURSOR_VERSIONING_IGNORE, created: ['.cursor'] }, { action: 'keep' }],
    ['an unknown versioning (null) keeps the old local scope text at project scope', { versioning: null, have: CLAUDE_IGNORE }, { action: 'keep' }],
    ['an unknown versioning (null) at local scope still writes a local install\'s own text', { scope: 'local', versioning: null }, { action: 'write', text: CLAUDE_IGNORE }],
    ['a removed .cursor the stack made is flagged for its folder', { folder: '.cursor', versioning: 'git', have: CURSOR_VERSIONING_IGNORE, created: ['.cursor'] }, { action: 'remove', dir: true }],
    ['a scope change rewrites one stack text as the other', { have: CLAUDE_IGNORE }, { action: 'write', text: CLAUDE_VERSIONING_IGNORE }],
    ['the wanted text already there is kept', { have: CLAUDE_VERSIONING_IGNORE }, { action: 'keep' }],
    ['tracked and not told: tell with the exact notice', { tracked: true }, { action: 'tell', line: '!! .claude: git tracks files under it - versioning local cannot hide it; untrack them (git rm -r --cached .claude) to keep it out', entry: '.claude' }],
    ['tracked and told: keep', { tracked: true, told: ['.claude'] }, { action: 'keep' }],
    ['not in a repository: keep', { inRepo: false }, { action: 'keep' }],
    ['the stack\'s first line plus one more is the user\'s: kept and named once', { have: `${CLAUDE_VERSIONING_IGNORE}!shared.md\n` }, { action: 'tell', line: ownNotice('.claude', CLAUDE_VERSIONING_IGNORE), entry: 'own:.claude' }],
    ['a user file at .cursor is kept and named once', { folder: '.cursor', have: '*.log\n' }, { action: 'tell', line: ownNotice('.cursor', CURSOR_VERSIONING_IGNORE), entry: 'own:.cursor' }],
    ['a user file already named is kept silently', { folder: '.cursor', have: '*.log\n', told: ['own:.cursor'] }, { action: 'keep' }],
    ['a user file is not named where the stack would write nothing', { versioning: 'git', have: '*.log\n' }, { action: 'keep' }],
    ['Cursor left out: a .cursor with no file is kept', { folder: '.cursor', cursor: false }, { action: 'keep' }],
    ['Cursor left out: the stack text in a folder the stack made is removed with the folder', { folder: '.cursor', cursor: false, have: CURSOR_VERSIONING_IGNORE, created: ['.cursor'] }, { action: 'remove', dir: true }],
    ['Cursor left out: the stack text in a folder that was there before goes, the folder stays', { folder: '.cursor', cursor: false, have: CURSOR_VERSIONING_IGNORE }, { action: 'remove', dir: false }],
    ['Cursor left out: a user file is kept and named under its own entry', { folder: '.cursor', cursor: false, have: 'mine\n' }, { action: 'tell', line: notServedNotice('.cursor'), entry: 'own:.cursor:not-served' }],
    ['Cursor left out: an older own:.cursor entry does not suppress the notice', { folder: '.cursor', cursor: false, have: 'mine\n', told: ['own:.cursor'] }, { action: 'tell', line: notServedNotice('.cursor'), entry: 'own:.cursor:not-served' }],
    ['Cursor left out: a user file already named is kept silently', { folder: '.cursor', cursor: false, have: 'mine\n', told: ['own:.cursor:not-served'] }, { action: 'keep' }],
    ['Cursor left out: a user file is not named where the stack would have written nothing', { folder: '.cursor', cursor: false, versioning: 'git', have: 'mine\n' }, { action: 'keep' }],
    ['Cursor left out: .claude is unchanged', { folder: '.claude', scope: 'local', cursor: false }, { action: 'write', text: CLAUDE_IGNORE }],
    ['Cursor left out: the stack text of .claude, found in .cursor, is kept and named', { folder: '.cursor', cursor: false, have: CLAUDE_VERSIONING_IGNORE, created: ['.cursor'] }, { action: 'tell', line: notServedNotice('.cursor'), entry: 'own:.cursor:not-served' }],
    ['the stack text of .claude, found in .cursor, is the project\'s own: kept and named once, never removed', { folder: '.cursor', versioning: 'git', have: CLAUDE_VERSIONING_IGNORE }, { action: 'keep' }],
    ['the stack text of .claude, found in .cursor, under versioning local is named as the project\'s own', { folder: '.cursor', have: CLAUDE_IGNORE }, { action: 'tell', line: ownNotice('.cursor', CURSOR_VERSIONING_IGNORE), entry: 'own:.cursor' }],
    ['a .cursor stack text in .claude is the project\'s own too', { versioning: 'git', have: CURSOR_VERSIONING_IGNORE }, { action: 'keep' }],
    ['Cursor served (true) writes as before', { folder: '.cursor', cursor: true }, { action: 'write', text: CURSOR_VERSIONING_IGNORE }],
];
for (const [name, input, expected] of PLAN_TABLE)
    test(`folderPlan: ${name}`, () => assert.deepStrictEqual(folderPlan({ ...PLAN, ...input }), expected));

test('folderPlan: the notice is the one the brief names, per folder', () =>
{
    assert.strictEqual(trackedNotice('.cursor', CURSOR_VERSIONING_IGNORE), '!! .cursor: git tracks files under it - versioning local cannot hide it; untrack them (git rm -r --cached .cursor) to keep it out');
});

test('folderPlan: at local scope a notice on .claude names the local install, not versioning local', () =>
{
    const tracked = folderPlan({ ...PLAN, scope: 'local', versioning: 'git', tracked: true });
    assert.strictEqual(tracked.line, '!! .claude: git tracks files under it - a local install cannot hide it; untrack them (git rm -r --cached .claude) to keep it out');
    const own = folderPlan({ ...PLAN, scope: 'local', versioning: 'git', have: '*.log\n' });
    assert.strictEqual(own.line, '!! .claude/.gitignore: not the stack\'s text, so it is yours and stays - a local install does not hide .claude until its rule is in that file');
    const projectOwn = folderPlan({ ...PLAN, scope: 'project', have: '*.log\n' });
    assert.ok(projectOwn.line !== undefined);
    assert.match(projectOwn.line, /versioning local does not hide \.claude/, 'at project scope versioning is the cause');
});

test('apply: versioning local at project scope writes both files, makes .cursor and records it', () =>
{
    const root = project();
    const result = run(root);
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE);
    assert.strictEqual(read(root, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    assert.deepStrictEqual(result.createdDirs, ['.cursor']);
    assert.deepStrictEqual(result.toldTracked, []);
    assert.strictEqual(git(root, 'status', '--porcelain'), '', 'git sees neither folder');
});

test('apply: a first write of a versioning text at project scope logs one line naming the file', () =>
{
    const root = project();
    const { lines } = run(root);
    assert.deepStrictEqual(lines, ['  .claude/.gitignore written - versioning local keeps .claude out of git', '  .cursor/.gitignore written - versioning local keeps .cursor out of git']);
});

test('apply: a second run writes nothing and says nothing', () =>
{
    const root = project();
    const first = run(root);
    const before = [read(root, '.claude', '.gitignore'), read(root, '.cursor', '.gitignore')];
    const second = run(root, { told: first.toldTracked, created: first.createdDirs });
    assert.deepStrictEqual(second.lines, []);
    assert.deepStrictEqual([read(root, '.claude', '.gitignore'), read(root, '.cursor', '.gitignore')], before);
    assert.deepStrictEqual(second, { lines: [], toldTracked: first.toldTracked, createdDirs: first.createdDirs, failed: [], failedWant: {} });
});

test('apply: a .cursor that already existed is not recorded, and never removed', () =>
{
    const root = project();
    put(root, '.cursor/rules/mine.mdc', 'x\n');
    const on = run(root);
    assert.deepStrictEqual(on.createdDirs, []);
    const off = run(root, { versioning: 'git', created: on.createdDirs });
    assert.strictEqual(read(root, '.cursor', '.gitignore'), null);
    assert.strictEqual(read(root, '.cursor', 'rules', 'mine.mdc'), 'x\n');
    assert.deepStrictEqual(off.createdDirs, []);
});

test('apply: back at git only the stack text goes from a .cursor holding a user file, and the folder stays recorded', () =>
{
    const root = project();
    const on = run(root);
    put(root, '.cursor/mine.json', '{}\n');
    const off = run(root, { versioning: 'git', created: on.createdDirs });
    assert.strictEqual(read(root, '.cursor', '.gitignore'), null);
    assert.strictEqual(read(root, '.cursor', 'mine.json'), '{}\n');
    assert.deepStrictEqual(off.createdDirs, ['.cursor'], 'the folder is not empty, so it is not removed or dropped');
});

test('apply: back at git the .claude text goes and the .cursor folder the stack made goes with its file', () =>
{
    const root = project();
    const on = run(root);
    const off = run(root, { versioning: 'git', created: on.createdDirs });
    assert.strictEqual(read(root, '.claude', '.gitignore'), null);
    assert.strictEqual(fs.existsSync(path.join(root, '.cursor')), false);
    assert.deepStrictEqual(off.createdDirs, []);
    assert.match(off.lines.join('\n'), /\.claude\/\.gitignore removed/);
});

test('apply: a file of the user\'s - even the stack\'s first line plus more - is never rewritten or removed, and named once', () =>
{
    const root = project();
    const mine = `${CLAUDE_VERSIONING_IGNORE}!shared.md\n`;
    put(root, '.claude/.gitignore', mine);
    put(root, '.cursor/.gitignore', '*.tmp\n');
    const first = run(root, { versioning: 'local' });
    assert.deepStrictEqual(first.lines, [`  ${ownNotice('.claude', CLAUDE_VERSIONING_IGNORE)}`, `  ${ownNotice('.cursor', CURSOR_VERSIONING_IGNORE)}`]);
    assert.deepStrictEqual(first.toldTracked, ['own:.claude', 'own:.cursor']);
    let record = first;
    for (const versioning of ['git', 'local'])
    {
        record = run(root, { versioning, told: record.toldTracked, created: record.createdDirs });
        assert.deepStrictEqual(record.lines, [], versioning);
    }
    assert.deepStrictEqual(record.toldTracked, ['own:.claude', 'own:.cursor']);
    assert.strictEqual(read(root, '.claude', '.gitignore'), mine);
    assert.strictEqual(read(root, '.cursor', '.gitignore'), '*.tmp\n');
});

test('apply: an unread docs versioning (null) removes nothing - the stack texts, the recorded .cursor and the records stay', () =>
{
    const root = project();
    const on = run(root);
    assert.deepStrictEqual(on.createdDirs, ['.cursor']);
    const failed = run(root, { versioning: null, told: ['.claude'], created: on.createdDirs });
    assert.deepStrictEqual(failed.lines, []);
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE);
    assert.strictEqual(read(root, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    assert.deepStrictEqual({ toldTracked: failed.toldTracked, createdDirs: failed.createdDirs }, { toldTracked: ['.claude'], createdDirs: ['.cursor'] });
    const second = run(root, { versioning: null, second: true, created: on.createdDirs });
    assert.deepStrictEqual(second.lines, []);
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE);
});

test('apply: a folder git tracks files in gets no file and one notice, told once', () =>
{
    const root = project();
    put(root, '.claude/team.md', 'ours\n');
    git(root, 'add', '-f', '.claude/team.md');
    git(root, 'commit', '-q', '-m', 'team file');
    const first = run(root);
    assert.strictEqual(read(root, '.claude', '.gitignore'), null);
    assert.deepStrictEqual(first.lines.filter((l) => l.includes('!!')), [`  ${trackedNotice('.claude', CLAUDE_VERSIONING_IGNORE)}`]);
    assert.deepStrictEqual(first.toldTracked, ['.claude']);
    assert.strictEqual(read(root, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE, '.cursor is a folder of its own');
    const again = run(root, { told: first.toldTracked, created: first.createdDirs });
    assert.deepStrictEqual(again.lines, []);
    assert.deepStrictEqual(again.toldTracked, ['.claude']);
});

test('apply: not in a git repository writes no agent-folder file', () =>
{
    const root = project({ repo: false });
    const result = run(root);
    assert.deepStrictEqual(result, { lines: [], toldTracked: [], createdDirs: [], failed: [], failedWant: {} });
    assert.strictEqual(fs.existsSync(path.join(root, '.claude')), false);
    assert.strictEqual(fs.existsSync(path.join(root, '.cursor')), false);
});

test('apply: a failed write is one !! line naming the file and records nothing', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, '.claude'));
    fs.chmodSync(root, 0o555);
    try
    {
        const result = run(root);
        const bang = result.lines.filter((l) => l.includes('!!'));
        assert.strictEqual(bang.length, 1, result.lines.join('\n'));
        const bangLine = bang[0];
        assert.ok(bangLine !== undefined);
        assert.match(bangLine, /^ {2}!! \.cursor\/\.gitignore could not be written/);
        assert.deepStrictEqual(result.createdDirs, []);
        assert.deepStrictEqual(result.toldTracked, []);
    }
    finally { fs.chmodSync(root, 0o755); }
    const retry = run(root);
    assert.deepStrictEqual(retry.createdDirs, ['.cursor'], 'the next run tries again');
});

test('apply: an unwritable .claude keeps the stack text on local -> git, with one !! line and no record change', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const root = project();
    const on = run(root);
    const folder = path.join(root, '.claude');
    fs.chmodSync(folder, 0o555);
    try
    {
        const back = run(root, { versioning: 'git', told: on.toldTracked, created: on.createdDirs });
        const bang = back.lines.filter((l) => l.includes('!!'));
        assert.strictEqual(bang.length, 1, back.lines.join('\n'));
        const bangLine = bang[0];
        assert.ok(bangLine !== undefined);
        assert.match(bangLine, /^ {2}!! \.claude\/\.gitignore could not be removed/);
        assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE, 'the file stays');
        assert.deepStrictEqual([back.toldTracked, back.failed], [on.toldTracked, ['.claude']]);
    }
    finally { fs.chmodSync(folder, 0o755); }
    assert.strictEqual(run(root, { versioning: 'git', created: on.createdDirs }).lines.filter((l) => l.includes('!!')).length, 0, 'the next run takes the file back');
    assert.strictEqual(read(root, '.claude', '.gitignore'), null);
});

test('apply: a second pass that changes the answer says the link homes move at the next run', () =>
{
    const root = project();
    const first = run(root, { versioning: 'git' });
    assert.deepStrictEqual(first.lines, []);
    const second = run(root, { versioning: 'local', second: true });
    assert.ok(second.lines.some((l) => /link homes: \.claude is hidden now, so skills and agents move at the next run/.test(l)), second.lines.join('\n'));
    const quiet = run(root, { versioning: 'local', second: true, created: second.createdDirs });
    assert.deepStrictEqual(quiet.lines, [], 'no change, no line');
    const back = run(root, { versioning: 'git', second: true, created: second.createdDirs });
    assert.ok(back.lines.some((l) => /link homes: \.claude is shared now/.test(l)), back.lines.join('\n'));
});

test('apply: a wanted text replaces the other stack text in place', () =>
{
    const root = project();
    put(root, '.claude/.gitignore', CLAUDE_IGNORE);
    const result = run(root, { scope: 'project', versioning: 'local' });
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE);
    const firstLine = result.lines[0];
    assert.ok(firstLine !== undefined);
    assert.match(firstLine, /^ {2}\.claude\/\.gitignore rewritten - versioning local keeps \.claude out of git$/);
});

// Review fix round 1: the install never writes through a link at an agent folder or at its `.gitignore`.
test('apply: a linked .cursor or .claude, or a link in place of the .gitignore, is left whole and nothing is written behind it', { skip: process.platform === 'win32' }, () =>
{
    const root = project();
    const behind = path.join(root, 'behind');
    fs.mkdirSync(path.join(behind, 'cursor'), { recursive: true });
    fs.mkdirSync(path.join(behind, 'claude'), { recursive: true });
    fs.symlinkSync(path.join(behind, 'cursor'), path.join(root, '.cursor'));
    fs.symlinkSync(path.join(behind, 'claude'), path.join(root, '.claude'));
    const linked = run(root);
    assert.deepStrictEqual([fs.readdirSync(path.join(behind, 'cursor')), fs.readdirSync(path.join(behind, 'claude'))], [[], []]);
    assert.deepStrictEqual([linked.createdDirs, linked.failed], [[], []]);
    assert.ok(linked.lines.some((l) => l.includes('.cursor is a link - left alone')), linked.lines.join('\n'));
    assert.ok(linked.lines.some((l) => l.includes('.claude is a link - left alone')), linked.lines.join('\n'));
    const file = project();
    put(file, '.cursor', 'a file\n');
    put(file, '.claude', 'a file\n');
    assert.doesNotThrow(() => run(file));
    assert.deepStrictEqual([read(file, '.cursor'), read(file, '.claude')], ['a file\n', 'a file\n']);
    const own = project();
    put(own, 'behind/theirs', 'theirs\n');
    fs.mkdirSync(path.join(own, '.cursor'));
    fs.mkdirSync(path.join(own, '.claude'));
    fs.symlinkSync(path.join(own, 'behind', 'theirs'), path.join(own, '.cursor', '.gitignore'));
    fs.symlinkSync(path.join(own, 'behind', 'theirs'), path.join(own, '.claude', '.gitignore'));
    run(own);
    assert.strictEqual(read(own, 'behind', 'theirs'), 'theirs\n');
    assert.ok(fs.lstatSync(path.join(own, '.cursor', '.gitignore')).isSymbolicLink() && fs.lstatSync(path.join(own, '.claude', '.gitignore')).isSymbolicLink());
});

const ROOT_FREE = { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) };

test('apply: the second pass skips a folder the first pass failed on only while the wanted text is the same', ROOT_FREE, () =>
{
    const root = project();
    put(root, '.claude/.gitignore', CLAUDE_IGNORE);
    const file = path.join(root, '.claude', '.gitignore');
    fs.chmodSync(file, 0o444);
    let first: ReturnType<typeof run> | undefined;
    try { first = run(root, { versioning: 'local' }); }
    finally { fs.chmodSync(file, 0o644); }
    assert.deepStrictEqual(first.failed, ['.claude'], 'the write failed');
    const same = run(root, { versioning: 'local', second: true, skip: first.failedWant, told: first.toldTracked, created: first.createdDirs });
    assert.deepStrictEqual(same.lines.filter((l) => l.includes('.claude/.gitignore')), [], 'the same wanted text is not tried again this run');
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_IGNORE);
    const changed = run(root, { versioning: 'git', second: true, skip: first.failedWant, told: first.toldTracked, created: first.createdDirs });
    assert.ok(changed.lines.some((l) => /\.claude\/\.gitignore removed/.test(l)), changed.lines.join('\n'));
    assert.strictEqual(read(root, '.claude', '.gitignore'), null, 'a changed wanted text is tried');
});

test('apply: an own:<folder> entry leaves the record when the file is gone or is a stack text again, so a later user file is named again', () =>
{
    const root = project();
    put(root, '.cursor/.gitignore', '*.tmp\n');
    const first = run(root, { versioning: 'local' });
    assert.ok(first.toldTracked.includes('own:.cursor'));
    fs.rmSync(path.join(root, '.cursor', '.gitignore'));
    const gone = run(root, { versioning: 'git', told: first.toldTracked, created: first.createdDirs });
    assert.ok(!gone.toldTracked.includes('own:.cursor'), 'the file is gone: the entry goes');
    put(root, '.cursor/.gitignore', CURSOR_VERSIONING_IGNORE);
    const told = run(root, { versioning: 'git', told: ['own:.cursor'] });
    assert.ok(!told.toldTracked.includes('own:.cursor'), 'a stack text again: the entry goes');
    put(root, '.cursor/.gitignore', '*.log\n');
    const again = run(root, { versioning: 'local', told: gone.toldTracked, created: gone.createdDirs });
    assert.deepStrictEqual(again.lines.filter((l) => l.includes('.cursor')), [`  ${ownNotice('.cursor', CURSOR_VERSIONING_IGNORE)}`], 'a later different user file is named again');
    assert.ok(again.toldTracked.includes('own:.cursor'));
});

test('apply: a stack-to-stack rewrite does not say the folder is hidden now', () =>
{
    const root = project();
    put(root, '.claude/.gitignore', CLAUDE_IGNORE);
    const result = run(root, { scope: 'project', versioning: 'local', second: true });
    const line = result.lines.find((l) => l.includes('link homes'));
    assert.ok(line !== undefined);
    assert.match(line, /rewritten/);
    assert.doesNotMatch(line, /hidden now/);
});

test('apply: a second pass whose rewrite fails says no link-homes line', ROOT_FREE, () =>
{
    const root = project();
    put(root, '.claude/.gitignore', CLAUDE_IGNORE);
    const file = path.join(root, '.claude', '.gitignore');
    fs.chmodSync(file, 0o444);
    let result: ReturnType<typeof run> | undefined;
    try { result = run(root, { scope: 'project', versioning: 'local', second: true }); }
    finally { fs.chmodSync(file, 0o644); }
    assert.ok(result.lines.some((l) => l.startsWith('  !! .claude/.gitignore could not be written')), result.lines.join('\n'));
    assert.ok(!result.lines.some((l) => l.includes('link homes')), result.lines.join('\n'));
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_IGNORE);
});

test('apply: a .gitignore that cannot be read is left as it is with one !! line, never taken for absent', ROOT_FREE, () =>
{
    const root = project();
    put(root, '.claude/.gitignore', '*.log\n');
    const file = path.join(root, '.claude', '.gitignore');
    fs.chmodSync(file, 0o200);
    let result: ReturnType<typeof run> | undefined;
    try { result = run(root, { scope: 'project', versioning: 'local' }); }
    finally { fs.chmodSync(file, 0o644); }
    assert.strictEqual(read(root, '.claude', '.gitignore'), '*.log\n', 'the project\'s file is not overwritten');
    assert.deepStrictEqual(result.lines.filter((l) => l.includes('.claude/.gitignore')), ['  !! .claude/.gitignore could not be read (EACCES) - it stays as it is; the next run tries again']);
    assert.deepStrictEqual(result.failed, ['.claude']);
});

test('folderPlan: the Cursor notices are the ones the brief names', () =>
{
    assert.strictEqual(notServedNotice('.cursor'), '!! .cursor/.gitignore: not the stack\'s text, so it is yours and stays - Cursor is not served here (ALFRED_CODE_AGENTS)');
    assert.strictEqual(notServedEntry('.cursor'), 'own:.cursor:not-served');
    assert.strictEqual(keptLine('.cursor'), '.cursor stays - it holds files of yours');
});

test('apply: dropping Cursor removes the stack text and the folder the stack made', () =>
{
    const root = project();
    const on = run(root);
    assert.deepStrictEqual(on.createdDirs, ['.cursor']);
    const off = run(root, { cursor: false, created: on.createdDirs, told: on.toldTracked });
    assert.strictEqual(fs.existsSync(path.join(root, '.cursor')), false);
    assert.deepStrictEqual(off.createdDirs, []);
    assert.match(off.lines.join('\n'), /\.cursor\/\.gitignore removed - Cursor is not served here \(ALFRED_CODE_AGENTS\)/);
    assert.strictEqual(read(root, '.claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE, '.claude is untouched');
    assert.deepStrictEqual(run(root, { cursor: false, created: off.createdDirs, told: off.toldTracked }).lines, [], 'a second run says nothing');
});

test('apply: dropping Cursor keeps a .cursor holding files of yours and says so once', () =>
{
    const root = project();
    const on = run(root);
    put(root, '.cursor/mine.json', '{}\n');
    const off = run(root, { cursor: false, created: on.createdDirs, told: on.toldTracked });
    assert.strictEqual(read(root, '.cursor', '.gitignore'), null);
    assert.strictEqual(read(root, '.cursor', 'mine.json'), '{}\n');
    assert.strictEqual(off.lines.filter((l) => l.includes(keptLine('.cursor'))).length, 1);
    const again = run(root, { cursor: false, created: off.createdDirs, told: off.toldTracked });
    assert.deepStrictEqual(again.lines, [], 'the next run has nothing to remove and says nothing');
    assert.strictEqual(read(root, '.cursor', 'mine.json'), '{}\n');
});

test('agent folders: cursorDirLater removes the stack\'s .cursor/.gitignore and leaves the folder silently', () =>
{
    const root = project();
    const on = run(root);
    put(root, '.cursor/rules/ts.mdc', 'x\n');
    const later = run(root, { cursor: false, cursorDirLater: true, created: on.createdDirs, told: on.toldTracked });
    assert.strictEqual(read(root, '.cursor', '.gitignore'), null);
    assert.strictEqual(read(root, '.cursor', 'rules', 'ts.mdc'), 'x\n');
    assert.deepStrictEqual(later.createdDirs, ['.cursor']);
    assert.ok(later.lines.some((l) => l.includes('.cursor/.gitignore removed')), 'the file removal is still said');
    assert.ok(!later.lines.some((l) => l.includes(keptLine('.cursor')) || l.includes('.cursor removed')), later.lines.join('\n'));
});

test('agent folders: without cursorDirLater the same call logs the kept line, as before', () =>
{
    const root = project();
    const on = run(root);
    put(root, '.cursor/rules/ts.mdc', 'x\n');
    const now = run(root, { cursor: false, created: on.createdDirs, told: on.toldTracked });
    assert.strictEqual(now.lines.filter((l) => l.includes(keptLine('.cursor'))).length, 1);
    assert.deepStrictEqual(now.createdDirs, ['.cursor']);
});

test('apply: dropping Cursor keeps a .cursor/.gitignore of the user\'s, names it once under its own entry', () =>
{
    const root = project();
    put(root, '.cursor/.gitignore', 'mine\n');
    const first = run(root, { cursor: false, told: ['own:.cursor'] });
    assert.deepStrictEqual(first.lines.filter((l) => l.includes('.cursor')), [`  ${notServedNotice('.cursor')}`]);
    assert.deepStrictEqual(first.toldTracked, ['own:.cursor', 'own:.cursor:not-served']);
    assert.strictEqual(read(root, '.cursor', '.gitignore'), 'mine\n');
    assert.deepStrictEqual(run(root, { cursor: false, told: first.toldTracked }).lines.filter((l) => l.includes('.cursor')), []);
    fs.rmSync(path.join(root, '.cursor', '.gitignore'));
    const gone = run(root, { cursor: false, told: first.toldTracked });
    assert.deepStrictEqual(gone.toldTracked, [], 'both entries leave with the file');
});

test('apply: a .cursor that is a file is left and the run does not throw', () =>
{
    const root = project();
    put(root, '.cursor', 'a file\n');
    const off = run(root, { cursor: false, created: ['.cursor'] });
    assert.strictEqual(read(root, '.cursor'), 'a file\n');
    assert.deepStrictEqual(off.lines.filter((l) => l.includes('.cursor')), []);
    assert.deepStrictEqual(off.failed, []);
});

test('apply: dropping Cursor over a .cursor symlink leaves the link and the file behind it, and names the link once', () =>
{
    const root = project();
    const target = path.join(root, 'elsewhere');
    put(root, 'elsewhere/.gitignore', CURSOR_VERSIONING_IGNORE);
    fs.symlinkSync(target, path.join(root, '.cursor'));
    const off = run(root, { cursor: false, created: ['.cursor'] });
    const said = off.lines.join('\n');
    assert.doesNotMatch(said, /!! \.cursor|holds files of yours/);
    assert.deepStrictEqual(off.lines.filter((l) => l.includes('.cursor is a link - left alone')).length, 1, said);
    assert.strictEqual(read(root, 'elsewhere', '.gitignore'), CURSOR_VERSIONING_IGNORE, 'the file behind the link is not removed');
    assert.ok(fs.lstatSync(path.join(root, '.cursor')).isSymbolicLink(), 'the link is as it was');
    // A link is no folder of the stack's: the record goes, quietly, and a next run finds nothing to do.
    assert.deepStrictEqual(off.createdDirs, []);
    const next = run(root, { cursor: false, created: off.createdDirs, told: off.toldTracked });
    assert.deepStrictEqual(next.createdDirs, []);
    assert.deepStrictEqual(next.lines.filter((l) => l.includes('.cursor')), [], 'the record is gone, so the next run is quiet');
});
test('apply: dropping Cursor over a linked .cursor/.gitignore names the link and keeps the file behind it', { skip: process.platform === 'win32' }, () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, '.cursor'));
    put(root, 'elsewhere/theirs', CURSOR_VERSIONING_IGNORE);
    fs.symlinkSync(path.join(root, 'elsewhere', 'theirs'), path.join(root, '.cursor', '.gitignore'));
    const off = run(root, { cursor: false, created: ['.cursor'] });
    const said = off.lines.filter((l) => l.includes('.cursor/.gitignore is a link - left alone'));
    assert.strictEqual(said.length, 1, off.lines.join('\n'));
    assert.strictEqual(read(root, 'elsewhere', 'theirs'), CURSOR_VERSIONING_IGNORE);
    assert.ok(fs.lstatSync(path.join(root, '.cursor', '.gitignore')).isSymbolicLink());
    // The real folder holds the link, so it stays recorded; the link is named on the first run only.
    assert.deepStrictEqual(off.createdDirs, ['.cursor']);
    const next = run(root, { cursor: false, created: off.createdDirs, told: off.toldTracked });
    assert.deepStrictEqual(next.lines.filter((l) => l.includes('is a link')), [], 'a second run says nothing of the same link');
    assert.deepStrictEqual(next.createdDirs, ['.cursor']);
    // The link goes: the told entry goes with it, the empty folder the stack made is removed, and a link put back is named again.
    fs.rmSync(path.join(root, '.cursor', '.gitignore'));
    const gone = run(root, { cursor: false, created: next.createdDirs, told: next.toldTracked });
    assert.deepStrictEqual(gone.createdDirs, []);
    assert.deepStrictEqual(gone.toldTracked.filter((e) => e.startsWith('link:')), []);
    fs.mkdirSync(path.join(root, '.cursor'));
    fs.symlinkSync(path.join(root, 'elsewhere', 'theirs'), path.join(root, '.cursor', '.gitignore'));
    const again = run(root, { cursor: false, created: ['.cursor'], told: gone.toldTracked });
    assert.strictEqual(again.lines.filter((l) => l.includes('.cursor/.gitignore is a link - left alone')).length, 1, again.lines.join('\n'));
});
test('apply: .cursor moving between a link and a real folder with a linked .gitignore drops the other path\'s told entry', { skip: process.platform === 'win32' }, () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, 'elsewhere'));
    put(root, 'elsewhere/theirs', CURSOR_VERSIONING_IGNORE);
    const cursor = path.join(root, '.cursor');
    fs.symlinkSync(path.join(root, 'elsewhere'), cursor);
    const asLink = run(root, { cursor: false, created: ['.cursor'] });
    assert.deepStrictEqual(asLink.toldTracked.filter((e) => e.startsWith('link:')), ['link:.cursor']);
    // The link becomes a real folder holding a linked .gitignore: the old entry goes and the new path is named.
    fs.rmSync(cursor);
    fs.mkdirSync(cursor);
    fs.symlinkSync(path.join(root, 'elsewhere', 'theirs'), path.join(cursor, '.gitignore'));
    const asFile = run(root, { cursor: false, created: ['.cursor'], told: asLink.toldTracked });
    assert.deepStrictEqual(asFile.toldTracked.filter((e) => e.startsWith('link:')), ['link:.cursor/.gitignore']);
    assert.strictEqual(asFile.lines.filter((l) => l.includes('.cursor/.gitignore is a link - left alone')).length, 1, asFile.lines.join('\n'));
    // And back: the folder's entry goes, and the link is named again.
    fs.rmSync(cursor, { recursive: true });
    fs.symlinkSync(path.join(root, 'elsewhere'), cursor);
    const back = run(root, { cursor: false, created: ['.cursor'], told: asFile.toldTracked });
    assert.deepStrictEqual(back.toldTracked.filter((e) => e.startsWith('link:')), ['link:.cursor']);
    assert.strictEqual(back.lines.filter((l) => l.includes('.cursor is a link - left alone')).length, 1, back.lines.join('\n'));
});
test('apply: the link line comes on the second pass when the first could not read the versioning, and only once', { skip: process.platform === 'win32' }, () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, '.cursor'));
    const first = run(root, { versioning: null, cursor: false, created: ['.cursor'] });
    assert.deepStrictEqual(first.lines.filter((l) => l.includes('is a link')), [], 'an unread versioning decides nothing');
    assert.deepStrictEqual(first.createdDirs, ['.cursor']);
    const second = run(root, { second: true, cursor: false, created: first.createdDirs, told: first.toldTracked });
    assert.strictEqual(second.lines.filter((l) => l.includes('.cursor is a link - left alone')).length, 1, second.lines.join('\n'));
    assert.deepStrictEqual(second.createdDirs, []);
});

// A recorded .cursor whose .gitignore is already gone (a removal that failed on the run that took the file, or a hand delete) is
// tried again: the stamp made the folder, so an empty one goes whatever its file.
test('apply: a recorded empty .cursor with no .gitignore is removed on the next run and leaves the record', () =>
{
    for (const over of [{ versioning: 'git' }, { cursor: false }])
    {
        const root = project();
        fs.mkdirSync(path.join(root, '.cursor'));
        const off = run(root, { ...over, created: ['.cursor'] });
        assert.strictEqual(fs.existsSync(path.join(root, '.cursor')), false, JSON.stringify(over));
        assert.deepStrictEqual(off.createdDirs, [], JSON.stringify(over));
        assert.match(off.lines.join('\n'), /\.cursor removed - the stack made it and it is empty/);
    }
});
test('apply: a recorded .cursor that is gone leaves the record; one holding files stays recorded and quiet', () =>
{
    const gone = project();
    assert.deepStrictEqual(run(gone, { versioning: 'git', created: ['.cursor'] }).createdDirs, []);
    const full = project();
    put(full, '.cursor/mine.json', '{}\n');
    for (const over of [{ versioning: 'git' }, { cursor: false }])
    {
        const got = run(full, { ...over, created: ['.cursor'] });
        assert.deepStrictEqual(got.createdDirs, ['.cursor']);
        assert.deepStrictEqual(got.lines.filter((l) => l.includes('.cursor')), [], 'a folder with your files is no news on a retry');
    }
    assert.strictEqual(read(full, '.cursor', 'mine.json'), '{}\n');
});
test('apply: a recorded .cursor is kept where the versioning is unread or Cursor wants it', () =>
{
    const unread = project();
    fs.mkdirSync(path.join(unread, '.cursor'));
    assert.deepStrictEqual(run(unread, { versioning: null, created: ['.cursor'] }).createdDirs, ['.cursor']);
    assert.ok(fs.existsSync(path.join(unread, '.cursor')));
});
test('apply: a recorded .cursor that became a link is no longer the stack\'s: the record goes, the link stays, the link is named once', () =>
{
    const root = project();
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, '.cursor'));
    const got = run(root, { cursor: false, created: ['.cursor'] });
    assert.deepStrictEqual(got.createdDirs, []);
    assert.deepStrictEqual(got.lines.filter((l) => l.includes('.cursor')), [`  .cursor is a link - left alone; nothing is written or removed through it`]);
    assert.ok(fs.lstatSync(path.join(root, '.cursor')).isSymbolicLink());
});

// Uninstall judges each folder's text against that folder's own stack text: a .claude text found in .cursor is the project's.
test('uninstall: the stack text of .claude, found in .cursor, survives, the real .cursor text and folder go', () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const foreign = project();
    put(foreign, '.claude/.gitignore', CLAUDE_VERSIONING_IGNORE);
    put(foreign, '.cursor/.gitignore', CLAUDE_VERSIONING_IGNORE);
    removeAgentFolders({ projectRoot: foreign, claudeDir: path.join(foreign, '.claude'), created: ['.cursor'] });
    assert.strictEqual(read(foreign, '.claude', '.gitignore'), null, 'the real .claude text goes');
    assert.strictEqual(read(foreign, '.cursor', '.gitignore'), CLAUDE_VERSIONING_IGNORE, 'a .claude text in .cursor is yours');
    const own = project();
    put(own, '.cursor/.gitignore', CURSOR_VERSIONING_IGNORE);
    const lines: string[] = [];
    removeAgentFolders({ projectRoot: own, claudeDir: path.join(own, '.claude'), created: ['.cursor'], log: (l) => lines.push(l) });
    assert.strictEqual(fs.existsSync(path.join(own, '.cursor')), false, 'the real text and the folder go');
    assert.match(lines.join('\n'), /\.cursor\/\.gitignore removed/);
    const reverse = project();
    put(reverse, '.claude/.gitignore', CURSOR_VERSIONING_IGNORE);
    removeAgentFolders({ projectRoot: reverse, claudeDir: path.join(reverse, '.claude'), created: [] });
    assert.strictEqual(read(reverse, '.claude', '.gitignore'), CURSOR_VERSIONING_IGNORE, 'a .cursor text in .claude is yours');
});

// Task 8, carried item (a): an rmdir failure other than ENOTEMPTY or ENOENT reaches the caller's note, so the stamp stays.
test('uninstall: .cursor that cannot be removed (EACCES) is passed to note, a folder that holds your files is not', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const stuck = project();
    fs.mkdirSync(path.join(stuck, '.cursor'));
    const notes: string[] = [];
    fs.chmodSync(stuck, 0o555);
    try { removeAgentFolders({ projectRoot: stuck, claudeDir: path.join(stuck, '.claude'), created: ['.cursor'], note: (m) => notes.push(m) }); }
    finally { fs.chmodSync(stuck, 0o755); }
    assert.deepStrictEqual(notes, ['.cursor could not be removed (EACCES)']);
    assert.ok(fs.existsSync(path.join(stuck, '.cursor')));
    const mine = project();
    put(mine, '.cursor/mine.txt', 'yours\n');
    const quiet: string[] = [];
    removeAgentFolders({ projectRoot: mine, claudeDir: path.join(mine, '.claude'), created: ['.cursor'], note: (m) => quiet.push(m) });
    assert.deepStrictEqual(quiet, []);
    assert.strictEqual(read(mine, '.cursor', 'mine.txt'), 'yours\n');
});

// Task 8, carried item (b): a link at an agent folder, or a folder that is a file, is left whole - nothing behind it is read or removed.
test('uninstall: a linked .cursor or .claude keeps the stack text behind the link, and a file in place of a folder is left', { skip: process.platform === 'win32' }, () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const root = project();
    const behind = path.join(root, 'behind');
    put(behind, 'cursor/.gitignore', CURSOR_VERSIONING_IGNORE);
    put(behind, 'claude/.gitignore', CLAUDE_VERSIONING_IGNORE);
    fs.symlinkSync(path.join(behind, 'cursor'), path.join(root, '.cursor'));
    fs.symlinkSync(path.join(behind, 'claude'), path.join(root, '.claude'));
    const lines: string[] = [];
    removeAgentFolders({ projectRoot: root, claudeDir: path.join(root, '.claude'), created: ['.cursor'], log: (l) => lines.push(l) });
    assert.strictEqual(read(behind, 'cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    assert.strictEqual(read(behind, 'claude', '.gitignore'), CLAUDE_VERSIONING_IGNORE);
    assert.ok(fs.lstatSync(path.join(root, '.cursor')).isSymbolicLink() && fs.lstatSync(path.join(root, '.claude')).isSymbolicLink());
    assert.deepStrictEqual(lines, []);
    const plain = project();
    put(plain, '.cursor', 'a file\n');
    put(plain, '.claude', 'a file\n');
    assert.doesNotThrow(() => removeAgentFolders({ projectRoot: plain, claudeDir: path.join(plain, '.claude'), created: ['.cursor'] }));
    assert.strictEqual(read(plain, '.cursor'), 'a file\n');
    assert.strictEqual(read(plain, '.claude'), 'a file\n');
});

// Review fix round 1: the `.gitignore` itself may be a link; the stack's text behind it is not the stack's file to remove.
test('uninstall: a .gitignore that is a link, in .cursor or .claude, stays and so does its target', { skip: process.platform === 'win32' }, () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const root = project();
    const behind = path.join(root, 'behind');
    put(behind, 'cursor.ignore', CURSOR_VERSIONING_IGNORE);
    put(behind, 'claude.ignore', CLAUDE_VERSIONING_IGNORE);
    fs.mkdirSync(path.join(root, '.cursor'));
    fs.mkdirSync(path.join(root, '.claude'));
    fs.symlinkSync(path.join(behind, 'cursor.ignore'), path.join(root, '.cursor', '.gitignore'));
    fs.symlinkSync(path.join(behind, 'claude.ignore'), path.join(root, '.claude', '.gitignore'));
    const lines: string[] = [];
    const notes: string[] = [];
    removeAgentFolders({ projectRoot: root, claudeDir: path.join(root, '.claude'), created: ['.cursor'], log: (l) => lines.push(l), note: (m) => notes.push(m) });
    for (const dir of ['.cursor', '.claude']) assert.ok(fs.lstatSync(path.join(root, dir, '.gitignore')).isSymbolicLink(), `${dir}/.gitignore is still a link`);
    assert.strictEqual(read(behind, 'cursor.ignore'), CURSOR_VERSIONING_IGNORE);
    assert.strictEqual(read(behind, 'claude.ignore'), CLAUDE_VERSIONING_IGNORE);
    assert.deepStrictEqual([lines, notes], [[], []]);
});

// Review fix round 1: EEXIST is how some platforms say 'not empty' (agent-folders/effects.mts retryRecordedDir): the folder is the project's, no note.
test('uninstall: an rmdir that says EEXIST reads as a folder that holds your files', () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const root = project();
    fs.mkdirSync(path.join(root, '.cursor'));
    const notes: string[] = [];
    const rmdir = mock.method(fs, 'rmdirSync', () => { throw Object.assign(new Error('exists'), { code: 'EEXIST' }); });
    try { removeAgentFolders({ projectRoot: root, claudeDir: path.join(root, '.claude'), created: ['.cursor'], note: (m) => notes.push(m) }); }
    finally { rmdir.mock.restore(); }
    assert.strictEqual(rmdir.mock.callCount(), 1, 'the removal was tried');
    assert.deepStrictEqual(notes, []);
});

test('apply: adding Cursor back writes the file and records the folder again', () =>
{
    const root = project();
    const on = run(root);
    const off = run(root, { cursor: false, created: on.createdDirs, told: on.toldTracked });
    const back = run(root, { cursor: true, created: off.createdDirs, told: off.toldTracked });
    assert.strictEqual(read(root, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    assert.deepStrictEqual(back.createdDirs, ['.cursor']);
    assert.match(back.lines.join('\n'), /\.cursor\/\.gitignore written/);
});

test('install: --agents claude under versioning local writes no .cursor, and --agents claude,cursor on the next update writes it', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, { args: [[...LOCAL_VERSIONING, '--agents', 'claude'], [...LOCAL_VERSIONING, '--agents', 'claude,cursor'], [...LOCAL_VERSIONING, '--agents', 'claude']], env: COPY, each: snapshot });
    assert.ok(steps[0] !== undefined && steps[1] !== undefined && steps[2] !== undefined && outs[0] !== undefined && outs[2] !== undefined);
    assert.strictEqual(steps[0].claude, CLAUDE_VERSIONING_IGNORE);
    assert.strictEqual(steps[0].cursor, null);
    assert.doesNotMatch(steps[0].stamp, /^created-dirs:/m);
    assert.doesNotMatch(outs[0], /\.cursor\/\.gitignore written/);
    assert.strictEqual(steps[1].cursor, CURSOR_VERSIONING_IGNORE);
    assert.match(steps[1].stamp, /^created-dirs: \.cursor$/m);
    assert.strictEqual(steps[2].cursor, null, 'dropping Cursor again removes the stack text');
    assert.doesNotMatch(steps[2].stamp, /^created-dirs:/m);
    assert.match(outs[2], /^==> {3}\.cursor\/\.gitignore removed - Cursor is not served here/m);
});

const SEL = 'skill markdown-style\nskill javascript\n';
const COPY = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const LOCAL_VERSIONING = ['--scope', 'project', '--docs-versioning', 'local'];
const stampLines = (repo: string): string => (read(repo, '.claude', 'alfred-code.stamp') || '').split('\n').filter((l) => !/^installed(-ms)?:/.test(l)).join('\n');
const snapshot = (repo: string) => ({
    claude: read(repo, '.claude', '.gitignore'), cursor: read(repo, '.cursor', '.gitignore'), data: read(repo, '.alfred', '.gitignore'),
    variables: read(repo, '.alfred', path.basename(heldFile(path.join(repo, '.alfred')))), stamp: stampLines(repo),
});
const isLink = (repo: string, ...rel: string[]): boolean => { try { return fs.lstatSync(path.join(repo, ...rel)).isSymbolicLink(); } catch { return false; } };
const isDir = (repo: string, ...rel: string[]): boolean => { try { return fs.lstatSync(path.join(repo, ...rel)).isDirectory(); } catch { return false; } };

test('install: versioning local at project scope writes both files, records .cursor and a second run changes nothing', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'install'], SEL, { args: [LOCAL_VERSIONING, LOCAL_VERSIONING], env: COPY, each: snapshot });
    assert.ok(steps[0] !== undefined && outs[0] !== undefined && outs[1] !== undefined);
    assert.strictEqual(steps[0].claude, CLAUDE_VERSIONING_IGNORE);
    assert.strictEqual(steps[0].cursor, CURSOR_VERSIONING_IGNORE);
    assert.match(steps[0].stamp, /^created-dirs: \.cursor$/m);
    assert.match(outs[0], /^==> {3}\.claude\/\.gitignore written - versioning local keeps \.claude out of git$/m);
    assert.match(outs[0], /^==> {3}\.cursor\/\.gitignore written - versioning local keeps \.cursor out of git$/m);
    assert.deepStrictEqual(steps[1], steps[0], 'every file and the stamp, byte for byte');
    assert.doesNotMatch(outs[1], /\.(claude|cursor)\/\.gitignore (written|rewritten|removed)/);
});

// R17a / R17b: a `.cursor` that cannot be made (a file holds its name) is said once per run, and the next run tries again.
test('install: an unwritable .cursor prints its !! line once per run, and the next run still retries', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'install'], SEL, {
        args: [LOCAL_VERSIONING, LOCAL_VERSIONING], env: COPY,
        prepare: (repo) => fs.writeFileSync(path.join(repo, '.cursor'), 'a file, not a folder\n'),
        each: (repo, i) => { const row = { cursor: read(repo, '.cursor', '.gitignore'), stamp: stampLines(repo) }; if (i === 0) fs.rmSync(path.join(repo, '.cursor')); return row; },
    });
    const said = (out: string): number => (out.match(/^==> {3}!! \.cursor\/\.gitignore could not be written/gm) || []).length;
    assert.ok(steps[0] !== undefined && steps[1] !== undefined && outs[0] !== undefined && outs[1] !== undefined);
    assert.strictEqual(said(outs[0]), 1, outs[0]);
    assert.strictEqual(steps[0].cursor, null);
    assert.strictEqual(said(outs[1]), 0, outs[1]);
    assert.strictEqual(steps[1].cursor, CURSOR_VERSIONING_IGNORE, 'the next run tries again');
});

test('install: versioning local then git at project scope turns the links into copies and takes the files back', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update'], SEL, {
        args: [LOCAL_VERSIONING, ['--docs-versioning', 'git']], env: COPY,
        each: (repo) => ({ ...snapshot(repo), linked: isLink(repo, '.claude', 'skills', 'javascript'), copied: isDir(repo, '.claude', 'skills', 'javascript'),
            cursorDir: fs.existsSync(path.join(repo, '.cursor')) }),
    });
    assert.ok(steps[0] !== undefined && steps[1] !== undefined);
    assert.strictEqual(steps[0].linked, true, 'hidden .claude: the store and a link');
    assert.strictEqual(steps[0].cursorDir, true);
    assert.strictEqual(steps[1].claude, null);
    assert.strictEqual(steps[1].cursor, null);
    assert.strictEqual(steps[1].cursorDir, false, 'the folder the stack made goes with its file');
    assert.strictEqual(steps[1].linked, false);
    assert.strictEqual(steps[1].copied, true, 'the link became a real folder');
    assert.doesNotMatch(steps[1].stamp, /created-dirs:/);
});

test('uninstall: removes the stack\'s texts and the .cursor folder it made', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'uninstall'], SEL, {
        args: [LOCAL_VERSIONING, []], env: COPY,
        inspect: (repo) => ({ claude: read(repo, '.claude', '.gitignore'), cursorDir: fs.existsSync(path.join(repo, '.cursor')) }),
    });
    assert.strictEqual(result.claude, null);
    assert.strictEqual(result.cursorDir, false);
});

test('uninstall: a .cursor holding a user file keeps the folder and the file, and the user\'s .gitignore stays', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'uninstall'], SEL, {
        args: [LOCAL_VERSIONING, []], env: COPY,
        each: (repo, i) => { if (i === 0) fs.writeFileSync(path.join(repo, '.cursor', 'mine.json'), '{}\n'); },
        inspect: (repo) => ({ cursorGitignore: read(repo, '.cursor', '.gitignore'), mine: read(repo, '.cursor', 'mine.json') }),
    });
    assert.strictEqual(result.cursorGitignore, null);
    assert.strictEqual(result.mine, '{}\n');
});

test('uninstall: a .cursor/.gitignore the user wrote stays', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'uninstall'], SEL, {
        args: [LOCAL_VERSIONING, []], env: COPY,
        each: (repo, i) => { if (i === 0) fs.writeFileSync(path.join(repo, '.cursor', '.gitignore'), `${CURSOR_VERSIONING_IGNORE}!keep\n`); },
        inspect: (repo) => read(repo, '.cursor', '.gitignore'),
    });
    assert.strictEqual(result, `${CURSOR_VERSIONING_IGNORE}!keep\n`);
});

test('uninstall: a .claude/.gitignore the user wrote stays', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'uninstall'], SEL, {
        args: [LOCAL_VERSIONING, []], env: COPY,
        each: (repo, i) => { if (i === 0) fs.writeFileSync(path.join(repo, '.claude', '.gitignore'), `${CLAUDE_VERSIONING_IGNORE}!keep\n`); },
        inspect: (repo) => read(repo, '.claude', '.gitignore'),
    });
    assert.strictEqual(result, `${CLAUDE_VERSIONING_IGNORE}!keep\n`);
});

test('uninstall: a folder that cannot be written keeps the stack text, with one note and no throw', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const { removeAgentFolders } = require('../scripts/install/uninstall-command.mts') as typeof import('../scripts/install/uninstall-command.mts');
    const root = project();
    put(root, '.cursor/.gitignore', CURSOR_VERSIONING_IGNORE);
    put(root, '.claude/.gitignore', CLAUDE_VERSIONING_IGNORE);
    const cursor = path.join(root, '.cursor');
    fs.chmodSync(cursor, 0o555);
    const lines: string[] = [];
    const notes: string[] = [];
    try
    {
        assert.doesNotThrow(() => removeAgentFolders({ projectRoot: root, claudeDir: path.join(root, '.claude'), created: ['.cursor'], log: (l) => lines.push(l), note: (m) => notes.push(m) }));
    }
    finally { fs.chmodSync(cursor, 0o755); }
    assert.strictEqual(read(root, '.cursor', '.gitignore'), CURSOR_VERSIONING_IGNORE);
    assert.deepStrictEqual(notes, ['.cursor/.gitignore could not be removed (EACCES) - remove it by hand']);
    assert.deepStrictEqual(lines.filter((l) => l.includes('!!')), [], 'a failure is a note, not a log line the stamp ignores');
    assert.strictEqual(read(root, '.claude', '.gitignore'), null, 'the writable folder is still cleaned');
});

test('uninstall end to end: an unwritable .cursor ends the run with exit 0, one !! line and the file kept', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const { out, codes, result } = seedRun(['install', 'uninstall'], SEL, {
        args: [LOCAL_VERSIONING, []], env: COPY,
        each: (repo, i) => { if (i === 0) fs.chmodSync(path.join(repo, '.cursor'), 0o555); },
        inspect: (repo) => { const kept = read(repo, '.cursor', '.gitignore'); fs.chmodSync(path.join(repo, '.cursor'), 0o755); return kept; },
    });
    assert.deepStrictEqual(codes, [0, 0]);
    assert.strictEqual(result, CURSOR_VERSIONING_IGNORE);
    assert.strictEqual(out.split('\n').filter((l) => l.includes('!! .cursor/.gitignore could not be removed')).length, 1);
});

test('ignoreVerdict: the stack\'s own .claude/.gitignore is the stack\'s rule, a user file is not', () =>
{
    const root = project();
    put(root, '.claude/.gitignore', CLAUDE_VERSIONING_IGNORE);
    assert.deepStrictEqual(variables.ignoreVerdict(root, '.alfred', '.claude/docs/'), { ignored: true, source: '.claude/.gitignore', line: 2, own: true });
    put(root, '.claude/.gitignore', CLAUDE_IGNORE);
    assert.strictEqual(variables.ignoreVerdict(root, '.alfred', '.claude/docs/').own, true);
    put(root, '.claude/.gitignore', `${CLAUDE_VERSIONING_IGNORE}!shared.md\n`);
    assert.strictEqual(variables.ignoreVerdict(root, '.alfred', '.claude/docs/').own, false, 'the stack\'s first line plus more is the user\'s');
    put(root, '.claude/.gitignore', '*\n');
    assert.strictEqual(variables.ignoreVerdict(root, '.alfred', '.claude/docs/').own, false);
});

test('a docs root under .claude with the stack\'s .claude/.gitignore is not firm, and a user\'s rule there is', () =>
{
    const root = project();
    put(root, '.claude/docs/architecture/NOTES.md', 'x\n');
    put(root, '.claude/.gitignore', CLAUDE_VERSIONING_IGNORE);
    const stacks = docs.docsVersioningAdvice({ projectRoot: root, docsPath: '.claude/docs', scope: 'project', dataRoot: '.alfred' });
    assert.deepStrictEqual({ value: stacks.value, firm: stacks.firm }, { value: 'local', firm: false });
    put(root, '.claude/.gitignore', '*\n');
    const users = docs.docsVersioningAdvice({ projectRoot: root, docsPath: '.claude/docs', scope: 'project', dataRoot: '.alfred' });
    assert.deepStrictEqual({ value: users.value, firm: users.firm }, { value: 'local', firm: true });
});

test('install: a .claude/.gitignore of the user\'s is named once and on the stamp, and a second run says nothing', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'install'], SEL, {
        args: [LOCAL_VERSIONING, LOCAL_VERSIONING], env: COPY,
        prepare: (repo) => { fs.mkdirSync(path.join(repo, '.claude'), { recursive: true }); fs.writeFileSync(path.join(repo, '.claude', '.gitignore'), '!mine\n'); },
        each: snapshot,
    });
    assert.ok(steps[0] !== undefined && outs[0] !== undefined && outs[1] !== undefined);
    assert.strictEqual(steps[0].claude, '!mine\n');
    assert.match(steps[0].stamp, /^told-tracked: own:\.claude$/m);
    assert.match(outs[0], /^==> {3}!! \.claude\/\.gitignore: not the stack's text, so it is yours and stays/m);
    assert.doesNotMatch(outs[1], /not the stack's text/);
    assert.deepStrictEqual(steps[1], steps[0]);
});
