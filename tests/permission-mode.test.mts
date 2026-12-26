// `permission-mode.js show` and `set`: configure step 9's read of the two scope files and step 11's write of one key. Every case runs the
// real entry in a temp project with a temp HOME and CLAUDE_CONFIG_DIR, so no file of the machine running the suite is read or written.
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isInside } from '../scripts/permission-mode/mode.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'permission-mode.js');
const PROJECT_FILE = path.join('.claude', 'settings.local.json');
const SHARED_FILE = path.join('.claude', 'settings.json');
const BOM = '\uFEFF';

interface World { root: string; home: string; account: string; accountFile: string; projectFile: string }
interface Result { out: string; err: string; code: number }

const worlds: string[] = [];
test.after(() => { for (const dir of worlds) fs.rmSync(dir, { recursive: true, force: true }); });

// A project folder, a home and the account's config folder, all under one temp folder.
function world(): World
{
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'permmode-'));
    worlds.push(base);
    const root = path.join(base, 'project');
    const home = path.join(base, 'home');
    const account = path.join(base, 'account');
    for (const dir of [root, home, account]) fs.mkdirSync(dir);
    return { root, home, account, accountFile: path.join(account, 'settings.json'), projectFile: path.join(root, PROJECT_FILE) };
}

function run(w: World, args: string[], env: Record<string, string | undefined> = {}): Result
{
    const got = spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd: w.root, encoding: 'utf8',
        env: { ...process.env, HOME: w.home, USERPROFILE: w.home, CLAUDE_CONFIG_DIR: w.account, ...env },
    });
    return { out: got.stdout, err: got.stderr, code: got.status ?? -1 };
}

const show = (w: World, env?: Record<string, string | undefined>): Result => run(w, ['show', '--root', '.'], env);
const set = (w: World, mode: string): Result => run(w, ['set', '--root', '.', mode]);
const hashOf = (file: string): string => (fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'absent');
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const modeFile = (mode: string): string => JSON.stringify({ permissions: { defaultMode: mode } });

test('show: no files reads unset for both scopes', () =>
{
    const got = show(world());
    assert.deepStrictEqual([got.out, got.code], ['account: unset · project: unset\n', 0]);
});

test('show: the account value alone, the project value alone, and both', () =>
{
    const a = world();
    put(a.accountFile, modeFile('auto'));
    assert.strictEqual(show(a).out, 'account: auto · project: unset\n');
    const p = world();
    put(p.projectFile, modeFile('plan'));
    assert.strictEqual(show(p).out, 'account: unset · project: plan\n');
    const both = world();
    put(both.accountFile, modeFile('auto'));
    put(both.projectFile, modeFile('acceptEdits'));
    assert.strictEqual(show(both).out, 'account: auto · project: acceptEdits\n');
});

test('show: `manual`, another name of the default mode, reads default and never unset', () =>
{
    const w = world();
    fs.writeFileSync(w.accountFile, JSON.stringify({ permissions: { defaultMode: 'manual' } }));
    assert.strictEqual(show(w).out, 'account: default · project: unset\n');
    assert.notStrictEqual(set(w, 'manual').code, 0, 'set still takes the closed set alone');
});

test('show: an unreadable account file, a missing key and a value that is no string read unset', () =>
{
    const w = world();
    put(w.accountFile, '{ not json');
    put(w.projectFile, modeFile('plan'));
    assert.deepStrictEqual([show(w).out, show(w).code], ['account: unset · project: plan\n', 0]);
    put(w.accountFile, JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
    assert.strictEqual(show(w).out, 'account: unset · project: plan\n');
    put(w.accountFile, JSON.stringify({ permissions: { defaultMode: 5 } }));
    put(w.projectFile, JSON.stringify({ permissions: { defaultMode: { mode: 'plan' } } }));
    assert.strictEqual(show(w).out, 'account: unset · project: unset\n');
});

test('show: a file with a BOM is read, and the account folder falls back to HOME/.claude when CLAUDE_CONFIG_DIR is empty', () =>
{
    const w = world();
    put(w.accountFile, `${BOM}${modeFile('dontAsk')}`);
    assert.strictEqual(show(w).out, 'account: dontAsk · project: unset\n');
    put(path.join(w.home, '.claude', 'settings.json'), modeFile('bypassPermissions'));
    assert.strictEqual(show(w, { CLAUDE_CONFIG_DIR: '' }).out, 'account: bypassPermissions · project: unset\n');
});

test('show: prints the mode only, never another value of the file', () =>
{
    const w = world();
    const token = 'sk-synthetic-0123456789abcdef';
    put(w.accountFile, JSON.stringify({ permissions: { defaultMode: 'auto' }, env: { SERVICE_TOKEN: token } }));
    put(w.projectFile, JSON.stringify({ permissions: { defaultMode: `${token}` }, env: { SERVICE_TOKEN: token } }));
    const got = show(w);
    assert.ok(!got.out.includes('SERVICE_TOKEN') && !got.out.includes(token), got.out);
    // A value outside the closed set of modes is never echoed: it reads unset.
    assert.strictEqual(got.out, 'account: auto · project: unset\n');
});

test('show: a root that is no folder still reads unset', () =>
{
    const w = world();
    const got = run(w, ['show', '--root', 'nowhere/below']);
    assert.deepStrictEqual([got.out, got.code], ['account: unset · project: unset\n', 0]);
});

test('set: no file yet - the folder and the file are made, two-space, one key', () =>
{
    const w = world();
    const got = set(w, 'plan');
    assert.strictEqual(got.code, 0, got.err);
    assert.strictEqual(fs.readFileSync(w.projectFile, 'utf8'), '{\n  "permissions": {\n    "defaultMode": "plan"\n  }\n}\n');
    assert.match(got.out, /plan/);
    assert.match(got.out, /settings\.local\.json/);
    assert.strictEqual(show(w).out, 'account: unset · project: plan\n');
});

test('set: other permissions keys and other top-level keys stay, key order kept', () =>
{
    const w = world();
    const before = { env: { A: '1' }, permissions: { allow: ['Bash(ls)'], defaultMode: 'default', deny: ['Read(x)'], additionalDirectories: ['../d'] }, model: 'm' };
    put(w.projectFile, `${JSON.stringify(before, null, 2)}\n`);
    assert.strictEqual(set(w, 'acceptEdits').code, 0);
    const after = JSON.parse(fs.readFileSync(w.projectFile, 'utf8'));
    assert.deepStrictEqual(after, { ...before, permissions: { ...before.permissions, defaultMode: 'acceptEdits' } });
    assert.deepStrictEqual(Object.keys(after), ['env', 'permissions', 'model']);
    assert.deepStrictEqual(Object.keys(after.permissions), ['allow', 'defaultMode', 'deny', 'additionalDirectories']);
});

test('set: a file with no permissions block gets one, a BOM file keeps its BOM', () =>
{
    const w = world();
    put(w.projectFile, `${BOM}{\n  "env": { "A": "1" }\n}\n`);
    assert.strictEqual(set(w, 'plan').code, 0);
    const text = fs.readFileSync(w.projectFile, 'utf8');
    assert.ok(text.startsWith(BOM), 'BOM kept');
    assert.ok(!text.slice(1).includes(BOM));
    assert.deepStrictEqual(JSON.parse(text.slice(1)), { env: { A: '1' }, permissions: { defaultMode: 'plan' } });
});

test('set: a CRLF file stays CRLF and a 4-space file stays 4-space, only the key changes', () =>
{
    const crlf = world();
    put(crlf.projectFile, '{\r\n  "permissions": {\r\n    "defaultMode": "default"\r\n  }\r\n}\r\n');
    assert.strictEqual(set(crlf, 'dontAsk').code, 0);
    assert.strictEqual(fs.readFileSync(crlf.projectFile, 'utf8'), '{\r\n  "permissions": {\r\n    "defaultMode": "dontAsk"\r\n  }\r\n}\r\n');
    const four = world();
    put(four.projectFile, '{\n    "permissions": {\n        "defaultMode": "default",\n        "allow": ["x"]\n    }\n}\n');
    assert.strictEqual(set(four, 'acceptEdits').code, 0);
    assert.strictEqual(fs.readFileSync(four.projectFile, 'utf8'), '{\n    "permissions": {\n        "defaultMode": "acceptEdits",\n        "allow": [\n            "x"\n        ]\n    }\n}\n');
});

test('set: the four modes a project file gives are written', () =>
{
    for (const mode of ['default', 'plan', 'acceptEdits', 'dontAsk'])
    {
        const w = world();
        assert.strictEqual(set(w, mode).code, 0, mode);
        assert.strictEqual(show(w).out, `account: unset · project: ${mode}\n`);
    }
});

// From a project or local file `auto` and `bypassPermissions` never give their mode (code.claude.com/docs/en/permission-modes,
// 'Which mode a session starts in'), so `set` writes neither.
const ACCOUNT_ONLY = ['auto', 'bypassPermissions'];

test('set: auto and bypassPermissions are refused with one line naming the account settings.json, and nothing is written', () =>
{
    for (const mode of ACCOUNT_ONLY)
    {
        const none = world();
        const got = set(none, mode);
        assert.strictEqual(got.code, 1, mode);
        assert.strictEqual(got.out, '', mode);
        assert.match(got.err, /^permission-mode: .*does not take effect from a project.*account's settings\.json.*nothing written/, mode);
        assert.ok(got.err.includes(mode), got.err);
        assert.strictEqual(got.err.trim().split('\n').length, 1, 'one line');
        assert.ok(!fs.existsSync(path.dirname(none.projectFile)), 'no folder and no file made');
        const stored = world();
        put(stored.accountFile, modeFile('default'));
        put(stored.projectFile, modeFile('plan'));
        const before = [hashOf(stored.projectFile), hashOf(stored.accountFile)];
        assert.strictEqual(set(stored, mode).code, 1, mode);
        assert.deepStrictEqual([hashOf(stored.projectFile), hashOf(stored.accountFile)], before);
    }
});

test('show: a stored auto or bypassPermissions in the project file is still named, and a set of it changes no byte', () =>
{
    for (const mode of ACCOUNT_ONLY)
    {
        const w = world();
        put(w.projectFile, modeFile(mode));
        const before = hashOf(w.projectFile);
        assert.strictEqual(set(w, mode).code, 1, mode);
        assert.strictEqual(hashOf(w.projectFile), before);
        assert.strictEqual(show(w).out, `account: unset · project: ${mode}\n`);
        assert.strictEqual(set(w, 'default').code, 0, 'one of the four replaces it');
        assert.strictEqual(show(w).out, 'account: unset · project: default\n');
    }
});

test('set: the usage line names the four modes set writes, not the two it refuses', () =>
{
    const got = set(world(), 'nope');
    assert.match(got.err, /set --root <project> <default\|plan\|acceptEdits\|dontAsk>/);
});

test('set: a mode outside the set exits 2 and writes nothing', () =>
{
    for (const mode of ['yolo', 'Plan', '', 'plan ', 'auto;rm'])
    {
        const w = world();
        put(w.projectFile, modeFile('default'));
        const before = hashOf(w.projectFile);
        const got = set(w, mode);
        assert.strictEqual(got.code, 2, JSON.stringify(mode));
        assert.strictEqual(hashOf(w.projectFile), before);
        assert.match(got.err, /usage|default \/ plan/i);
    }
    const none = world();
    assert.strictEqual(set(none, 'nope').code, 2);
    assert.ok(!fs.existsSync(none.projectFile), 'no file made for a refused value');
});

test('set: a call with no subcommand or no mode exits 2', () =>
{
    const w = world();
    assert.strictEqual(run(w, []).code, 2);
    assert.strictEqual(run(w, ['frob', '--root', '.']).code, 2);
    assert.strictEqual(run(w, ['set', '--root', '.']).code, 2);
    assert.strictEqual(run(w, ['show']).code, 2, 'show needs --root');
});

test('set: a file that is not valid JSON, or whose permissions is no object, is refused and left as it is', () =>
{
    for (const text of ['{ not json', '[]', '{"permissions": []}', '{"permissions": "auto"}'])
    {
        const w = world();
        put(w.projectFile, text);
        const got = set(w, 'plan');
        assert.strictEqual(got.code, 1, text);
        assert.strictEqual(fs.readFileSync(w.projectFile, 'utf8'), text, 'bytes unchanged');
        assert.match(got.err, /permission-mode:/);
    }
});

test('set: a second run changes nothing', () =>
{
    const w = world();
    set(w, 'plan');
    const once = hashOf(w.projectFile);
    assert.strictEqual(set(w, 'plan').code, 0);
    assert.strictEqual(hashOf(w.projectFile), once);
});

test('set: the account file and the shared settings.json are never touched', () =>
{
    const w = world();
    put(w.accountFile, modeFile('auto'));
    put(path.join(w.root, SHARED_FILE), modeFile('default'));
    put(path.join(w.home, '.claude', 'settings.json'), modeFile('default'));
    const watched = [w.accountFile, path.join(w.root, SHARED_FILE), path.join(w.home, '.claude', 'settings.json')];
    const before = watched.map(hashOf);
    for (const prep of [(): void => undefined, (): void => put(w.projectFile, `${BOM}{"permissions":{"allow":[]}}`), (): void => put(w.projectFile, '{ garbage')])
    {
        prep();
        set(w, 'plan');
        set(w, 'nonsense');
        assert.deepStrictEqual(watched.map(hashOf), before);
    }
});

test('set: an empty or blank file is read as no settings and written with the one key', () =>
{
    for (const text of ['', '\n', '  \r\n'])
    {
        const w = world();
        put(w.projectFile, text);
        assert.strictEqual(set(w, 'plan').code, 0, JSON.stringify(text));
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(w.projectFile, 'utf8')), { permissions: { defaultMode: 'plan' } });
    }
});

// A symlink is made with the platform's own call; a Windows runner without the privilege skips these.
const NO_LINKS = { skip: process.platform === 'win32' && 'a Windows runner may lack the privilege to make a symlink' };

test('set: a settings.local.json that is a symlink to the account file is refused, and neither file changes', NO_LINKS, () =>
{
    const w = world();
    put(w.accountFile, modeFile('default'));
    fs.mkdirSync(path.dirname(w.projectFile), { recursive: true });
    fs.symlinkSync(w.accountFile, w.projectFile, 'file');
    const before = hashOf(w.accountFile);
    const got = set(w, 'acceptEdits');
    assert.strictEqual(got.code, 1, got.err);
    assert.strictEqual(hashOf(w.accountFile), before, 'the account file is untouched');
    assert.ok(fs.lstatSync(w.projectFile).isSymbolicLink(), 'the link stays a link');
    assert.match(got.err, /^permission-mode: .*symlink/);
    assert.strictEqual(got.err.trim().split('\n').length, 1, 'one line');
});

test('set: a dangling symlink in place of the file is refused, and nothing is made at its target', NO_LINKS, () =>
{
    const w = world();
    const target = path.join(w.account, 'not-yet.json');
    fs.mkdirSync(path.dirname(w.projectFile), { recursive: true });
    fs.symlinkSync(target, w.projectFile, 'file');
    assert.strictEqual(set(w, 'plan').code, 1);
    assert.ok(!fs.existsSync(target), 'nothing was made through the link');
});

test('set: a .claude folder that is a symlink is refused, and the folder it points at gets no file', NO_LINKS, () =>
{
    const w = world();
    const elsewhere = path.join(w.account, 'other-claude');
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(w.root, '.claude'), 'dir');
    const got = set(w, 'plan');
    assert.strictEqual(got.code, 1, got.err);
    assert.deepStrictEqual(fs.readdirSync(elsewhere), [], 'the target folder is empty');
    assert.match(got.err, /symlink/);
});

test('set: a root that is a symlink to a plain project folder writes inside that folder, and one that holds a linked .claude is refused', NO_LINKS, () =>
{
    const w = world();
    const real = path.join(w.account, 'real-project');
    fs.mkdirSync(real);
    const link = path.join(w.root, 'child');
    fs.symlinkSync(real, link, 'dir');
    assert.strictEqual(run(w, ['set', '--root', 'child', 'plan']).code, 0);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(real, PROJECT_FILE), 'utf8')), { permissions: { defaultMode: 'plan' } });
    const other = path.join(w.account, 'other');
    fs.mkdirSync(other);
    const bad = path.join(w.root, 'linked');
    fs.mkdirSync(bad);
    fs.symlinkSync(other, path.join(bad, '.claude'), 'dir');
    assert.strictEqual(run(w, ['set', '--root', 'linked', 'plan']).code, 1);
    assert.deepStrictEqual(fs.readdirSync(other), []);
});

test('set: a root that is a plain folder is still written, and a root that is no folder is refused', () =>
{
    const w = world();
    assert.strictEqual(set(w, 'dontAsk').code, 0);
    assert.strictEqual(show(w).out, 'account: unset · project: dontAsk\n');
    const got = run(w, ['set', '--root', 'no/such/folder', 'plan']);
    assert.strictEqual(got.code, 1);
    assert.ok(!fs.existsSync(path.join(w.root, 'no')), 'no folder is made for a missing root');
});

// A hard link shares its data with the file it was made from, so a write through it would change the account's file too.
test('set: a settings.local.json that is a hard link to the account file is refused, and neither file changes', () =>
{
    const w = world();
    put(w.accountFile, modeFile('default'));
    fs.mkdirSync(path.dirname(w.projectFile), { recursive: true });
    fs.linkSync(w.accountFile, w.projectFile);
    const before = hashOf(w.accountFile);
    const got = set(w, 'acceptEdits');
    assert.strictEqual(got.code, 1, got.err);
    assert.strictEqual(hashOf(w.accountFile), before, 'the account file is untouched');
    assert.strictEqual(hashOf(w.projectFile), before, 'and so is the linked file');
    assert.match(got.err, /^permission-mode: .*hard link/);
    assert.strictEqual(got.err.trim().split('\n').length, 1, 'one line');
});

// The outside-the-root check of the folder that holds the file: only a junction or a mount can reach it on a real disk, so the test is the rule itself.
test('isInside: the folder itself and what is under it are inside; a parent, a sibling and a sibling that shares a prefix are not', () =>
{
    const root = path.join(path.sep, 'work', 'project');
    assert.strictEqual(isInside(root, root), true, 'the folder itself');
    assert.strictEqual(isInside(root, path.join(root, '.claude')), true, 'one under');
    assert.strictEqual(isInside(root, path.join(root, '.claude', 'deep')), true, 'two under');
    assert.strictEqual(isInside(root, path.dirname(root)), false, 'one over');
    assert.strictEqual(isInside(root, path.join(path.dirname(root), 'other')), false, 'a sibling');
    assert.strictEqual(isInside(root, `${root}-x`), false, 'a sibling that shares the prefix');
    assert.strictEqual(isInside(root, path.join(path.sep, 'elsewhere')), false, 'an unrelated path');
});
