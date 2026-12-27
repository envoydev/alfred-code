// install-workspace-store-access.test.mts - a joined child's skill, agent and rule folders
// are links into a chain member's stack store, so the store is an additional directory of the child with an Edit deny beside it
// (a read through a link whose target sits outside the allowed directories prompts). Nothing outside the chain is granted.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as rt from '../scripts/install/runtime.mts';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { SECRET_DENY } from '../scripts/install/alfred-code-lists.mts';
import { realLong } from '../scripts/test-paths.mts';
import { POSIX_ONLY, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { acct, at, join, json, ledgerRowsOf, scenario, update, type JsonFile, type Permissions } from './install-workspace-fixture.mts';

const STORE = path.join('.alfred', 'stack');
const storeAt = (work: string, rel = '.') => path.join(realLong(at(work, rel)), STORE);
// The root's own `.claude/skills` is git-visible in these sandboxes, so it is the home its children's skills link from.
const homeAt = (work: string, rel = '.') => path.join(realLong(at(work, rel)), '.claude', 'skills');
const docsAt = (work: string, rel = '.') => layoutLib.docsRootOf(realLong(at(work, rel)), { env: acct(work) });
const denyFor = (p: string) => wsLib.editDenyRule(p, process.platform);
const localOf = (work: string, rel: string): JsonFile => json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {};
// The additional directories and the Edit denies alone, as the other release 3 cases read them.
const permsOf = (work: string, rel: string): Permissions =>
{
    const perms: Permissions = { ...(localOf(work, rel).permissions || {}) };
    if (Array.isArray(perms.deny)) perms.deny = perms.deny.filter((d) => d.startsWith('Edit('));
    return perms;
};

// ancestorAccess alone on a bare tree: ws is the member, ws/api the project; `prepare` builds what the case needs.
function accessOf(prepare: (ws: string) => void, { ignores = [] as Array<{ category: string, name: string }>, self = 'api', members = ['.'] } = {})
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-store-')));
    try
    {
        fs.mkdirSync(path.join(work, 'ws', 'api'), { recursive: true });
        prepare(path.join(work, 'ws'));
        const root = (rel: string) => (rel === '.' ? path.join(work, 'ws') : path.join(work, 'ws', rel));
        const env = { CLAUDE_CONFIG_DIR: path.join(work, 'acct') };
        const access = wsLib.ancestorAccess({ projectRoot: root(self), env }, { ignores, members: members.map((m) => ({ root: root(m), dataRoot: '.alfred', view: { ignores: [] } })) });
        return { work, ws: path.join(work, 'ws'), access };
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
}
const withStore = (ws: string) => fs.mkdirSync(path.join(ws, STORE, 'skills'), { recursive: true });

test('ancestorAccess lists the member\'s docs root and its stack store, each with an Edit deny beside it', () =>
{
    const { ws, access } = accessOf(withStore);
    const docs = path.join(ws, '.alfred', 'docs');
    const store = path.join(ws, STORE);
    assert.deepStrictEqual(access.dirs, [docs, store]);
    assert.ok(access.deny.includes(denyFor(docs)) && access.deny.includes(denyFor(store)), `${access.deny}`);
    // the Windows form of the same rule is the //c/ spelling
    assert.strictEqual(wsLib.editDenyRule('C:\\ws\\.alfred\\stack', 'win32'), 'Edit(//c/ws/.alfred/stack/**)');
});

test('a member with no store folder adds no store row; the project\'s own store is never listed', () =>
{
    const none = accessOf(() => {});
    assert.deepStrictEqual(none.access.dirs, [path.join(none.ws, '.alfred', 'docs')]);
    // the store is a file, not a folder
    const file = accessOf((ws) => { fs.mkdirSync(path.join(ws, '.alfred'), { recursive: true }); fs.writeFileSync(path.join(ws, STORE), 'x'); });
    assert.deepStrictEqual(file.access.dirs, [path.join(file.ws, '.alfred', 'docs')]);
    // a member that is the project itself: its store sits inside the project
    const own = accessOf((ws) => fs.mkdirSync(path.join(ws, 'api', STORE, 'skills'), { recursive: true }), { members: ['api'] });
    assert.ok(!own.access.dirs.some((d) => d.endsWith(path.join('api', STORE))), `${own.access.dirs}`);
    assert.ok(!own.access.deny.some((d) => d.includes('/api/.alfred/stack')), `${own.access.deny}`);
});

test('ignore docs root drops the docs row and keeps the store row', () =>
{
    const { ws, access } = accessOf(withStore, { ignores: [{ category: 'docs', name: 'root' }] });
    assert.deepStrictEqual(access.dirs, [path.join(ws, STORE)]);
    assert.ok(access.deny.includes(denyFor(path.join(ws, STORE))));
    assert.ok(!access.deny.some((d) => d.includes('/.alfred/docs')), `${access.deny}`);
});

test('nothing outside the workspace chain is granted: a store that is a link out of the member is skipped', POSIX_ONLY, () =>
{
    const { ws, access } = accessOf((w) =>
    {
        const outside = path.join(path.dirname(w), 'elsewhere', 'stack');
        fs.mkdirSync(path.join(outside, 'skills'), { recursive: true });
        fs.mkdirSync(path.join(w, '.alfred'), { recursive: true });
        fs.symlinkSync(outside, path.join(w, STORE), 'dir');
    });
    assert.deepStrictEqual(access.dirs, [path.join(ws, '.alfred', 'docs')]);
    assert.ok(!access.deny.some((d) => d.includes('elsewhere')), `${access.deny}`);
    assert.ok(!access.dirs.some((d) => d.includes('elsewhere')), `${access.dirs}`);
});

test('a joined child gets its root\'s store as an added directory with an Edit deny, ledgered per member; a second run changes nothing; the user\'s own entry is kept', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ perms: permsOf(work, 'api'), dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories').length, deny: ledgerRowsOf(work, 'api', 'permissions.deny').length,
        hash: treeHash(path.join(at(work, 'api'), '.claude')), store: storeAt(work), home: homeAt(work), docs: docsAt(work), held: fs.readdirSync(path.join(at(work, '.'), STORE)) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: (work: string) =>
        {
            fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['/mine'] } }, null, 2));
        }, after: read },
        update('api', { after: read }),
        update('api', { after: read }),
    ]);
    const got = stepAt(r.steps, 1);
    assert.ok(got.held.length > 0, 'the root holds a store');
    assert.deepStrictEqual([...present(got.perms.additionalDirectories, 'the additional directories')].sort(), ['/mine', got.docs, got.store, got.home].sort(), outAt(r.outs, 1));
    const denies = present(got.perms.deny, 'the deny list');
    assert.ok(denies.includes(denyFor(got.store)) && denies.includes(denyFor(got.docs)));
    // Four Edit denies, and beside the root's read row one Read deny per secret pattern (install-workspace-read-grant).
    assert.deepStrictEqual([got.dirs, got.deny], [3, 4 + SECRET_DENY.length], 'the user\'s entry is no row; docs, store, the .claude home (and memory) are the stack\'s');
    assert.deepStrictEqual(stepAt(r.steps, 2).perms, got.perms, 'the update keeps them');
    assert.strictEqual(stepAt(r.steps, 3).hash, stepAt(r.steps, 2).hash, 'a second update changes nothing');
});

test('an update over an older child (rows for the docs root only) adds the store rows; the same workspaceStep sync runs on every update', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ perms: permsOf(work, 'api'), dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories').length, store: storeAt(work), home: homeAt(work), docs: docsAt(work) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        // the older child: its first install ran while the root's store folder did not exist, so it holds the docs rows alone
        { at: 'api', before: (work: string) => fs.rmSync(path.join(at(work, '.'), STORE), { recursive: true, force: true }), after: (work: string) => ({ perms: permsOf(work, 'api'), dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories').length, docs: docsAt(work), home: homeAt(work) }) },
        update('api', { before: (work: string) => fs.mkdirSync(path.join(at(work, '.'), STORE, 'skills'), { recursive: true }), after: read }),
    ]);
    const old = stepAt(r.steps, 1);
    assert.deepStrictEqual([...present(old.perms.additionalDirectories, 'the additional directories')].sort(), [old.docs, old.home].sort(), outAt(r.outs, 1));
    assert.strictEqual(old.dirs, 2);
    const now = stepAt(r.steps, 2);
    assert.deepStrictEqual([...present(now.perms.additionalDirectories, 'the additional directories')].sort(), [now.docs, now.store, now.home].sort(), outAt(r.outs, 2));
    assert.ok(present(now.perms.deny, 'the deny list').includes(denyFor(now.store)));
    assert.strictEqual(now.dirs, 3);
});

// Round 1: a link points at the member's HOME for the kind - `<member>/.claude/<kind>` when git shows that folder, the store only when git ignores it.
const gitInit = (ws: string) => rt.execCommand('git', ['init', '-q', ws]);
const claudeAt = (ws: string, kind: string) => path.join(ws, '.claude', kind);
const withHomes = (ws: string) => { for (const kind of ['skills', 'agents']) fs.mkdirSync(claudeAt(ws, kind), { recursive: true }); };

test('a member\'s .claude skills and agents folders are granted with an Edit deny when git shows them (the links point there); no second row where the home is inside the store', () =>
{
    const shown = accessOf((ws) => { gitInit(ws); withStore(ws); withHomes(ws); });
    assert.deepStrictEqual(shown.access.dirs, [path.join(shown.ws, '.alfred', 'docs'), path.join(shown.ws, STORE), claudeAt(shown.ws, 'skills'), claudeAt(shown.ws, 'agents')]);
    for (const dir of shown.access.dirs) assert.ok(shown.access.deny.includes(denyFor(dir)), `a deny beside ${dir}`);
    // outside a repository the home is the store's own folder: nothing new to grant
    const stored = accessOf((ws) => { withStore(ws); fs.mkdirSync(path.join(ws, STORE, 'agents'), { recursive: true }); withHomes(ws); });
    assert.deepStrictEqual(stored.access.dirs, [path.join(stored.ws, '.alfred', 'docs'), path.join(stored.ws, STORE)]);
    // no store yet: the homes are the .claude folders
    const bare = accessOf(withHomes);
    assert.deepStrictEqual(bare.access.dirs, [path.join(bare.ws, '.alfred', 'docs'), claudeAt(bare.ws, 'skills'), claudeAt(bare.ws, 'agents')]);
});

test('a member\'s .claude home folder that is missing, no folder, inside the project or a link out of the member is not granted', POSIX_ONLY, () =>
{
    const missing = accessOf((ws) => { gitInit(ws); fs.mkdirSync(claudeAt(ws, 'skills'), { recursive: true }); });
    assert.deepStrictEqual(missing.access.dirs, [path.join(missing.ws, '.alfred', 'docs'), claudeAt(missing.ws, 'skills')], 'agents folder absent: no row');
    const out = accessOf((ws) =>
    {
        gitInit(ws);
        const outside = path.join(path.dirname(ws), 'elsewhere', 'skills');
        fs.mkdirSync(outside, { recursive: true });
        fs.mkdirSync(path.join(ws, '.claude'), { recursive: true });
        fs.symlinkSync(outside, claudeAt(ws, 'skills'), 'dir');
    });
    assert.deepStrictEqual(out.access.dirs, [path.join(out.ws, '.alfred', 'docs')]);
    assert.ok(!out.access.deny.some((d) => d.includes('elsewhere')), `${out.access.deny}`);
    const own = accessOf((ws) => { gitInit(ws); fs.mkdirSync(claudeAt(path.join(ws, 'api'), 'skills'), { recursive: true }); }, { members: ['api'] });
    assert.ok(!own.access.dirs.some((d) => d.includes(path.join('api', '.claude'))), `${own.access.dirs}`);
});

test('a child\'s real skill links land under a granted additional directory, with an Edit deny, when the root\'s .claude/skills is visible to git', POSIX_ONLY, () =>
{
    const read = (work: string) =>
    {
        const skills = path.join(at(work, 'api'), '.claude', 'skills');
        const links = fs.readdirSync(skills).filter((n) => fs.lstatSync(path.join(skills, n)).isSymbolicLink());
        return { perms: permsOf(work, 'api'), real: links.map((n) => realLong(path.join(skills, n))), count: fs.readdirSync(skills).length };
    };
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        // the child's .claude is ignored (its skills become links); the root's is not (its skills stay real folders in .claude/skills)
        { at: 'api', before: (work: string) => fs.writeFileSync(path.join(at(work, 'api'), '.gitignore'), '.claude/\n.alfred/\n'), after: read },
    ]);
    const got = stepAt(r.steps, 1);
    assert.ok(got.real.length > 0, `the child holds real links: ${got.count} entries\n${outAt(r.outs, 1)}`);
    const dirs = present(got.perms.additionalDirectories, 'the additional directories');
    const denies = present(got.perms.deny, 'the deny list');
    for (const target of got.real)
    {
        const home = dirs.find((d) => target.startsWith(`${d}${path.sep}`));
        assert.ok(home, `${target} lies under a granted directory: ${dirs.join(' | ')}`);
        assert.ok(denies.includes(denyFor(present(home, 'the granted home'))), `an Edit deny beside ${home}`);
    }
});
