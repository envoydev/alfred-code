// install-workspace-read-grant.test.mts - a joined child reads any file under its workspace root with no prompt: one
// `Read(//<root>/**)` allow row, with a Read deny beside it for each secret pattern of the stack. Neither is written
// where the row cannot be given safely, and both leave with the child.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as wsLib from '../scripts/install/workspace.mts';
import { SECRET_DENY } from '../scripts/install/alfred-code-lists.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import { realLong } from '../scripts/test-paths.mts';
import { POSIX_ONLY, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { at, cli, join, json, ledgerRowsOf, scenario, setEnv, update } from './install-workspace-fixture.mts';

// The stack's secret reads, spelled from the root: `<root>` in the rule's path form.
const secretRows = (spelled: string): string[] => SECRET_DENY.map((r) => `Read(${spelled}/**/${r.slice('Read('.length, -1)})`);
// `p` as a POSIX or Windows host spells it in a rule - the expected side, written out by hand.
const spelledOf = (p: string): string => (process.platform === 'win32'
    ? `//${p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => d.toLowerCase())}` : `/${p}`);
const allowRow = (p: string): string => `Read(${spelledOf(p)}/**)`;

interface Grant { allow: string[], reads: string[], edits: string[] }
function grantOf(dir: string): Grant
{
    const perms = ((json(path.join(dir, '.claude', 'settings.local.json')) || {}).permissions || {}) as { allow?: string[], deny?: string[] };
    const deny = Array.isArray(perms.deny) ? perms.deny : [];
    return { allow: perms.allow || [], reads: deny.filter((d) => d.startsWith('Read(/')), edits: deny.filter((d) => d.startsWith('Edit(')) };
}

// ancestorAccess alone on a bare tree: `<work>/ws` holds the folders, `members` nearest first.
function accessOf({ members = ['.'], self = 'api', top = 'ws', env = {} as Record<string, string>, ignores = [] as Array<{ category: string, name: string }>, homeIs = '' } = {})
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-read-')));
    try
    {
        const ws = path.join(work, top);
        fs.mkdirSync(path.join(ws, self), { recursive: true });
        const root = (rel: string) => (rel === '.' ? ws : path.join(ws, rel));
        const home: Record<string, string> = homeIs ? { HOME: path.join(work, homeIs) } : {};
        if (homeIs) fs.mkdirSync(path.join(work, homeIs), { recursive: true });
        const access = wsLib.ancestorAccess({ projectRoot: root(self), env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ...home, ...env } },
            { ignores, members: members.map((m) => ({ root: root(m), dataRoot: '.alfred', view: { ignores: [] } })) });
        return { ws, access };
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
}
const noRow = (access: { allow: string[], deny: string[] }, why: string): void =>
{
    assert.deepStrictEqual(access.allow, [], why);
    assert.deepStrictEqual(access.deny.filter((d) => d.startsWith('Read(')), [], why);
};

test('ancestorAccess: one Read allow row for the root, a Read deny for each secret pattern beside it, ignore docs root or not', () =>
{
    for (const ignores of [[], [{ category: 'docs', name: 'root' }]])
    {
        const { ws, access } = accessOf({ ignores });
        assert.deepStrictEqual(access.allow, [allowRow(ws)]);
        assert.deepStrictEqual(access.deny.filter((d) => d.startsWith('Read(')), secretRows(spelledOf(ws)));
    }
});

test('ancestorAccess: a grandchild gets the topmost linked root and no nearer one', () =>
{
    const { ws, access } = accessOf({ self: path.join('mid', 'leaf'), members: ['mid', '.'] });
    assert.deepStrictEqual(access.allow, [allowRow(ws)]);
    assert.deepStrictEqual(access.deny.filter((d) => d.startsWith('Read(')), secretRows(spelledOf(ws)));
});

test('ancestorAccess: no row with no linked member, or a root that is or holds the home folder', () =>
{
    noRow(accessOf({ members: [] }).access, 'no member');
    noRow(accessOf({ homeIs: 'ws' }).access, 'the root is the home folder');
    noRow(accessOf({ homeIs: path.join('ws', 'me') }).access, 'the root holds the home folder');
    assert.strictEqual(accessOf({ homeIs: 'home' }).access.allow.length, 1, 'a home beside the root is no reason');
});

test('ancestorAccess: no row where the root\'s path holds a character a rule reads as a pattern', () =>
{
    // `*` and `?` name no folder on Windows; the rule helper case below covers them there.
    const chars = process.platform === 'win32' ? ['[', ']', '{', '}', '(', ')', '!'] : ['*', '?', '[', ']', '{', '}', '(', ')', '!', '\\'];
    for (const c of chars) noRow(accessOf({ top: `w${c}s` }).access, `a root named w${c}s`);
});

test('ancestorAccess: no row for a root that cannot be resolved', () =>
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-read-')));
    try
    {
        fs.mkdirSync(path.join(work, 'api'), { recursive: true });
        const access = wsLib.ancestorAccess({ projectRoot: path.join(work, 'api'), env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct') } },
            { ignores: [], members: [{ root: path.join(work, 'gone'), dataRoot: '.alfred' }] });
        noRow(access, 'a missing root');
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('readRules: the win32 form is //c/..., and a file system root or a pattern character gets nothing', () =>
{
    assert.deepStrictEqual(wsLib.readRules('C:\\work\\ws', 'win32'), { allow: ['Read(//c/work/ws/**)'], deny: secretRows('//c/work/ws') });
    assert.deepStrictEqual(wsLib.readRules('/srv/ws', 'linux'), { allow: ['Read(//srv/ws/**)'], deny: secretRows('//srv/ws') });
    for (const root of ['C:\\', 'C:', 'C:\\Program Files (x86)\\ws']) assert.deepStrictEqual(wsLib.readRules(root, 'win32'), { allow: [], deny: [] }, root);
    for (const root of ['/', '/srv/a*b', '/srv/a?b', '/srv/a\\b']) assert.deepStrictEqual(wsLib.readRules(root, 'linux'), { allow: [], deny: [] }, root);
});

const MINE = { allow: ['Bash(ls:*)', 'Read(//mine/**)'], deny: ['Read(//mine/x)'] };
const writeMine = (work: string): void =>
{
    fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
    fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ permissions: MINE }, null, 2));
};
const read = (work: string) => ({ grant: grantOf(at(work, 'api')), root: realLong(at(work)), top: grantOf(at(work)),
    rows: ledgerRowsOf(work, 'api', 'permissions.allow').length, hash: treeHash(path.join(at(work, 'api'), '.claude')) });

// The stack's rows as a joined child holds them, beside the user's own.
function assertGranted(got: { grant: Grant, root: string }, out: string): void
{
    assert.deepStrictEqual(got.grant.allow.filter((a) => !MINE.allow.includes(a)), [allowRow(got.root)], out);
    assert.deepStrictEqual(got.grant.reads.filter((d) => !MINE.deny.includes(d)).sort(), secretRows(spelledOf(got.root)).sort(), out);
}
function assertGone(got: { grant: Grant, rows: number }, out: string): void
{
    assert.deepStrictEqual(got.grant.allow, MINE.allow, out);
    assert.deepStrictEqual(got.grant.reads, MINE.deny, out);
    assert.strictEqual(got.rows, 0, out);
}

test('a joined child gets the row and its denies beside the user\'s own; a second run changes nothing; its uninstall takes only the stack\'s', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: writeMine, after: read },
        update('api', { after: read }),
        update('api', { after: read }),
        { at: 'api', act: 'uninstall', after: read },
    ]);
    const got = present(stepAt(r.steps, 1), 'the install');
    assertGranted(got, outAt(r.outs, 1));
    assert.strictEqual(got.rows, 1, 'the allow row is ledgered');
    assert.deepStrictEqual(got.top.allow, [], 'the root, a standalone project, gets none');
    assert.deepStrictEqual(got.top.reads, [], 'and no deny');
    assert.strictEqual(present(stepAt(r.steps, 3), 'the second update').hash, present(stepAt(r.steps, 2), 'the first update').hash, 'a second update changes nothing');
    assertGone(present(stepAt(r.steps, 4), 'the uninstall'), outAt(r.outs, 4));
});

// Takes out of a child what a release before this one never wrote: the allow row, the Read denies and their ledger rows;
// `grant` false takes 3.27.0's additional directories and Edit denies out too, which is what 3.26.x left.
function age(work: string, { grant }: { grant: boolean }): void
{
    const file = path.join(at(work, 'api'), '.claude', 'settings.local.json');
    const data = json(file) || {};
    const perms = data.permissions as { allow?: string[], deny?: string[], additionalDirectories?: string[] };
    perms.allow = (perms.allow || []).filter((a) => MINE.allow.includes(a));
    perms.deny = (perms.deny || []).filter((d) => !d.startsWith('Read(/') || MINE.deny.includes(d)).filter((d) => grant || !d.startsWith('Edit('));
    if (!grant) delete perms.additionalDirectories;
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    const stamp = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
    const ledger = present(stampLib.readLedger(stamp), 'a ledger');
    const held = new Set([...(perms.allow || []), ...(perms.deny || []), ...(perms.additionalDirectories || [])].map((v) => stampLib.valueHash(v)));
    const rows = Object.entries(ledger.settings?.['settings.local.json'] || {}).filter(([row, hash]) => !row.startsWith('permissions.') || held.has(hash));
    stampLib.markLine(stamp, 'managed-settings', stampLib.settingsLine({ ...ledger.settings, 'settings.local.json': Object.fromEntries(rows) }));
}

for (const [from, grant] of [['3.26.x (no grant)', false], ['3.27.0 (the docs and store grant)', true]] as const)
{
    test(`an update of a child left by ${from} ends with the read row and its denies`, POSIX_ONLY, () =>
    {
        const r = scenario([
            { at: '.', after: (work: string) => join(work, 'api') },
            { at: 'api', before: writeMine },
            update('api', { before: (work: string) => age(work, { grant }), after: read }),
        ]);
        const got = present(stepAt(r.steps, 2), 'the update');
        assertGranted(got, outAt(r.outs, 2));
        assert.strictEqual(got.rows, 1);
        assert.ok(got.grant.edits.length > 0, 'the Edit denies are there');
    });
}

test('a deny list the run cannot write leaves the child with no read row', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: writeMine },
        update('api', { before: (work: string) =>
        {
            const file = path.join(at(work, 'api'), '.claude', 'settings.local.json');
            const data = json(file) || {};
            (data.permissions as Record<string, unknown>).deny = 'not a list';
            fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
        }, after: (work: string) => grantOf(at(work, 'api')).allow }),
    ], { failOk: true });
    assert.deepStrictEqual(stepAt(r.steps, 2), MINE.allow, outAt(r.outs, 2));
});

// Each way a child leaves: the row and its denies go at once, the user's stay.
const LEAVES = {
    'ignore-child on the root': cli('ignore-child', { args: ['--add', 'api'], after: read }),
    'unregister in the child': cli('unregister', { at: 'api', after: read }),
    'the standalone role answer': cli('role', { at: 'api', args: ['--answer', 'standalone'], after: read }),
    'the root\'s uninstall': { at: '.', act: 'uninstall', after: read },
};
for (const [how, step] of Object.entries(LEAVES))
{
    test(`${how} takes the read row and its denies out of the child`, POSIX_ONLY, () =>
    {
        const r = scenario([
            { at: '.', after: (work: string) => join(work, 'api') },
            { at: 'api', before: writeMine, after: read },
            step,
        ]);
        assertGranted(present(stepAt(r.steps, 1), 'the install'), outAt(r.outs, 1));
        assertGone(present(stepAt(r.steps, 2), how), outAt(r.outs, 2));
    });
}

test('a child that moves to another root loses the old root\'s row at the move, and its next update writes the new one', POSIX_ONLY, () =>
{
    const tool = (work: string) => ({ grant: grantOf(at(work, 'api/tool')), api: realLong(at(work, 'api')), top: realLong(at(work)) });
    const r = scenario([
        // `tool` is joined to the top folder past `api`, a project of its own; the `child` answer moves it under `api`.
        { at: '.', after: (work: string) => join(work, 'api/tool') },
        { at: 'api' },
        { at: 'api/tool', after: tool },
        cli('role', { at: 'api/tool', args: ['--answer', 'child'], after: tool }),
        update('api/tool', { after: tool }),
    ]);
    const first = present(stepAt(r.steps, 2), 'the install');
    assert.deepStrictEqual(first.grant.allow, [allowRow(first.top)], outAt(r.outs, 2));
    const off = present(stepAt(r.steps, 3), 'the move');
    assert.deepStrictEqual([off.grant.allow, off.grant.reads], [[], []], outAt(r.outs, 3));
    const moved = present(stepAt(r.steps, 4), 'the update');
    assert.deepStrictEqual(moved.grant.allow, [allowRow(moved.api)], outAt(r.outs, 4));
});

test('ignore-child takes the row out of a child whose switch is off, where its own update releases nothing', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: writeMine, after: read },
        // The child's own switch at 0 freezes the workspace part of its update.
        cli('ignore-child', { args: ['--add', 'api'], env: { ALFRED_CODE_WORKSPACE: '' }, before: (work: string) => setEnv(work, 'api', 'settings.local.json', { ALFRED_CODE_WORKSPACE: '0' }), after: read }),
    ], { failOk: true });
    assertGranted(present(stepAt(r.steps, 1), 'the install'), outAt(r.outs, 1));
    assertGone(present(stepAt(r.steps, 2), 'ignore-child'), outAt(r.outs, 2));
});
