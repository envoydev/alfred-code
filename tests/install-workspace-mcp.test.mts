// install-workspace-mcp.test.mts - the workspace-mcp hints (D8, D2) and the ancestor access rows: the docs root and memory
// deny rules a child gets.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { SECRET_DENY } from '../scripts/install/alfred-code-lists.mts';
import { realLong } from '../scripts/test-paths.mts';
import { POSIX_ONLY, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { acct, at, cli, edit, excludesOf, join, json, ledgerRowsOf, lineOf, readOr, scenario, setEnv, stampOf, update, type JsonFile, type Permissions, type Step } from './install-workspace-fixture.mts';

// ------------------------------------------------------------------ release 2, D2: the parent's local MCP registrations
// The account stub keeps `.claude.json` as the CLI does: local scope is `projects[<real path>]`, an add-json entry is stored
// with its `type`. Each case writes the root's registrations itself, as a session in the root would have.

const accountOf = (work: string) => path.join(work, 'acct', '.claude.json');
const keyAt = (work: string, rel: string) => fs.realpathSync(at(work, rel));
const localOf = (work: string, rel: string): Record<string, unknown> => json(accountOf(work))?.projects?.[keyAt(work, rel)]?.mcpServers || {};
function putLocal(work: string, rel: string, servers: Record<string, unknown>): void
{
    const data: JsonFile = json(accountOf(work)) || {};
    const entry = ((data.projects ||= {})[keyAt(work, rel)] ||= {});
    entry.mcpServers = { ...(entry.mcpServers || {}), ...servers };
    for (const [n, v] of Object.entries(servers)) if (v === null) delete entry.mcpServers[n];
    fs.mkdirSync(path.dirname(accountOf(work)), { recursive: true });
    fs.writeFileSync(accountOf(work), JSON.stringify(data, null, 2));
}
const putAccount = (work: string, mutate: (data: JsonFile) => void) => { const data: JsonFile = json(accountOf(work)) || {}; mutate(data); fs.writeFileSync(accountOf(work), JSON.stringify(data, null, 2)); };
const mcpCalls = (work: string) => (readOr(path.join(work, 'claude-calls.log'), '') || '').split('\n').filter((l) => /^mcp (add-json|remove) /.test(l));
const stateOf = (work: string, rel: string) => json(path.join(at(work, rel), '.alfred', 'state', 'workspace-mcp.json'));
const rowsOf = (work: string, rel: string) => lineOf(stampOf(work, rel), 'workspace-mcp');
const hashOf = (entry: unknown) => stampLib.entryHash(entry);
const SRV = { type: 'stdio', command: 'node', args: ['srv.js', '--stdio'], env: { MODE: 'one' } };
const mcpState = (work: string) => ({ calls: mcpCalls(work), local: localOf(work, 'api'), rows: rowsOf(work, 'api'), state: stateOf(work, 'api') });
const d2 = <Answers extends unknown[]>(steps: { [Index in keyof Answers]: Step<Answers[Index]> }) => scenario<Answers>(steps, { account: true });

// ------------------------------------------------------------------ D8: the hint that replaced D2's copies
// A child is told about a linked member's local-scope server it cannot see; nothing registers it here.
const HINT = (name: string, rel: string) => `mcp ${name}: registered for ${rel} only (local scope) - not seen here. Share it: claude mcp add-json -s user, or the root's .mcp.json - approve it once in this folder; or copy it here: claude mcp get ${name} in ${rel}, then claude mcp add-json -s local ${name}`;
const hintsIn = (out: string) => out.split('\n').map((l) => l.replace(/^==>/, '').trim()).filter((l) => /^mcp \S+: registered for /.test(l));
const writeCopies = (work: string, rel: string, names: string[]) =>
{
    const f = path.join(at(work, rel), '.claude', 'alfred-code.stamp');
    stampLib.markLine(f, 'workspace-mcp', names.map((n) => `local:${n}=${hashOf(localOf(work, rel)[n])}`).join(','));
    const s = path.join(at(work, rel), '.alfred', 'state', 'workspace-mcp.json');
    fs.mkdirSync(path.dirname(s), { recursive: true });
    fs.writeFileSync(s, `${JSON.stringify(Object.fromEntries(names.map((n) => [n, '0'.repeat(64)])), null, 2)}\n`);
};

test('D8: a child names each linked member\'s local server it cannot see', POSIX_ONLY, () =>
{
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'api/tool', { parent: 'api' }); putLocal(work, '.', { srv: SRV, other: SRV }); } },
        { at: 'api', after: (work: string) => putLocal(work, 'api', { near: SRV }) },
        { at: 'api/tool' },
    ]);
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 1)).sort(), [HINT('other', '..'), HINT('srv', '..')], outAt(r.outs, 1));
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 2)).sort(), [HINT('near', '..'), HINT('other', '../..'), HINT('srv', '../..')], outAt(r.outs, 2));
});

test('D8: no line for a server registered here at any scope, in an ancestor\'s .mcp.json, at user scope or under ignore mcp', POSIX_ONLY, () =>
{
    const r = d2([
        { at: '.', after: (work: string) =>
        {
            join(work, 'api');
            putLocal(work, '.', { mine: SRV, theirs: SRV, proj: SRV, anc: SRV, ign: SRV, shown: SRV });
            putLocal(work, 'api', { mine: { type: 'stdio', command: 'node', args: ['own.js'], env: {} } });
            putAccount(work, (d) => { d.mcpServers = { theirs: { type: 'stdio', command: 'node', args: ['user.js'], env: {} } }; });
            fs.writeFileSync(path.join(at(work, 'api'), '.mcp.json'), `${JSON.stringify({ mcpServers: { proj: { command: 'node', args: ['p.js'] } } }, null, 2)}\n`);
            fs.writeFileSync(path.join(at(work), '.mcp.json'), `${JSON.stringify({ mcpServers: { anc: { command: 'node', args: ['a.js'] } } }, null, 2)}\n`);
            edit(work, 'api', (m) => wsLib.addIgnore(m, 'mcp', 'ign'));
        } },
        { at: 'api' },
    ]);
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 1)), [HINT('shown', '..')], outAt(r.outs, 1));
});

test('D8: the hint calls no claude mcp verb', POSIX_ONLY, () =>
{
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { srv: SRV }); } },
        { at: 'api', after: (work: string) => mcpCalls(work) },
        update('api', { after: (work: string) => (readOr(path.join(work, 'claude-calls.log'), '') || '').split('\n').filter((l) => /^mcp /.test(l)) }),
    ]);
    assert.strictEqual(hintsIn(outAt(r.outs, 1)).length, 1, outAt(r.outs, 1));
    assert.deepStrictEqual(stepAt(r.steps, 1), [], 'no add-json or remove');
    assert.deepStrictEqual(stepAt(r.steps, 2), [], 'no claude mcp call of any kind');
});

test('D8: an unreadable or two-key account file prints its one !! line; a keyless member prints none', POSIX_ONLY, () =>
{
    const bad = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { srv: SRV }); } },
        { at: 'api', before: (work: string) => fs.writeFileSync(accountOf(work), '{ not json') },
    ]);
    assert.strictEqual((outAt(bad.outs, 1).match(/^(==>)?\s*!! workspace: .*\.claude\.json could not be read - no MCP hint for the linked folders$/gm) || []).length, 1, outAt(bad.outs, 1));
    assert.deepStrictEqual(hintsIn(outAt(bad.outs, 1)), []);
    const two = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { srv: SRV }); putAccount(work, (d) => { present(d.projects, 'the account projects')[`${keyAt(work, '.')}/`] = { mcpServers: { srv: SRV } }; }); } },
        { at: 'api' },
    ]);
    assert.strictEqual((outAt(two.outs, 1).match(/^(==>)?\s*!! workspace: .*\.claude\.json holds 2 entries for \.\. \(.*\) - no MCP hint for it$/gm) || []).length, 1, outAt(two.outs, 1));
    const none = d2([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
    ]);
    assert.doesNotMatch(outAt(none.outs, 1), /!! workspace: .*\.claude\.json|^(==>)?\s*mcp /m, outAt(none.outs, 1));
});

test('D8: no output names an entry\'s JSON or a value', POSIX_ONLY, () =>
{
    const TOKEN = 'tok-d8-0123456789abcdef';
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { a: { type: 'stdio', command: 'node', args: ['secret-arg.js'], env: { API_TOKEN: TOKEN } } }); } },
        { at: 'api' },
        cli('status', { at: 'api' }),
    ]);
    assert.strictEqual(hintsIn(outAt(r.outs, 1)).length, 1, outAt(r.outs, 1));
    for (const out of [outAt(r.outs, 1), outAt(r.outs, 2)])
        for (const bit of [TOKEN, 'secret-arg.js', '"command"', 'API_TOKEN']) assert.ok(!out.includes(bit), `the output holds ${bit}:\n${out}`);
});

test('D8: status prints the hint lines', POSIX_ONLY, () =>
{
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { srv: SRV }); } },
        { at: 'api' },
        cli('status', { at: 'api' }),
    ]);
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 2)), [HINT('srv', '..')], outAt(r.outs, 2));
});

test('D8: an install with workspace-mcp rows drops them and the state file, leaves the account file byte-identical and names the kept registrations in one line', POSIX_ONLY, () =>
{
    let before: Buffer | null = null;
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { a: SRV, b: SRV }); } },
        { at: 'api', after: (work: string) => { putLocal(work, 'api', { a: SRV, b: SRV }); writeCopies(work, 'api', ['a', 'b']); before = fs.readFileSync(accountOf(work)); return mcpState(work); } },
        update('api', { after: (work: string) => ({ ...mcpState(work), account: fs.readFileSync(accountOf(work)).equals(present(before, 'the account file before')) }) }),
        update('api', { after: mcpState }),
    ]);
    assert.ok(stepAt(r.steps, 1).rows && stepAt(r.steps, 1).state, 'the older record is in place');
    const got = stepAt(r.steps, 2);
    assert.strictEqual(got.rows, null, outAt(r.outs, 2));
    assert.strictEqual(got.state, null, outAt(r.outs, 2));
    assert.ok(got.account, 'the account file is byte-identical');
    assert.deepStrictEqual(Object.keys(got.local).sort(), ['a', 'b'], 'the registrations stay');
    assert.deepStrictEqual(got.calls, [], 'no claude mcp call');
    assert.strictEqual((outAt(r.outs, 2).match(/workspace: the MCP registrations an earlier release copied here \(a, b\) are kept as yours/g) || []).length, 1, outAt(r.outs, 2));
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 2)), [], 'a server registered here is not hinted');
    assert.doesNotMatch(outAt(r.outs, 3), /earlier release copied here/, 'a second update says nothing more');
});

test('D8: with the switch at 0 nothing is hinted and the rows stay as recorded', POSIX_ONLY, () =>
{
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { a: SRV, c: SRV }); } },
        { at: 'api', after: (work: string) => { putLocal(work, 'api', { a: SRV }); writeCopies(work, 'api', ['a']); return mcpState(work); } },
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: mcpState }),
    ]);
    assert.deepStrictEqual(hintsIn(outAt(r.outs, 2)), [], outAt(r.outs, 2));
    assert.deepStrictEqual([stepAt(r.steps, 2).rows, stepAt(r.steps, 2).state], [stepAt(r.steps, 1).rows, stepAt(r.steps, 1).state]);
});

test('D8: uninstall in a child with workspace-mcp rows removes no registration and names them; at the root it strips the children\'s rows', POSIX_ONLY, () =>
{
    const child = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { a: SRV }); } },
        { at: 'api', after: (work: string) => { putLocal(work, 'api', { a: SRV }); writeCopies(work, 'api', ['a']); } },
        { at: 'api', act: 'uninstall', after: (work: string) => ({ ...mcpState(work), stamp: fs.existsSync(path.join(at(work, 'api'), '.claude', 'alfred-code.stamp')) }) },
    ]);
    const got = stepAt(child.steps, 2);
    assert.deepStrictEqual(got.calls, [], outAt(child.outs, 2));
    assert.deepStrictEqual(Object.keys(got.local), ['a'], 'the registration stays as the user\'s');
    assert.match(outAt(child.outs, 2), /workspace: the MCP registrations an earlier release copied here \(a\) are kept as yours/);
    assert.strictEqual(got.state, null, 'the state file goes');
    assert.strictEqual(got.stamp, false, outAt(child.outs, 2));
    const root = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); putLocal(work, '.', { a: SRV }); } },
        { at: 'api', after: (work: string) => { putLocal(work, 'api', { a: SRV }); writeCopies(work, 'api', ['a']); return mcpState(work); } },
        { at: '.', act: 'uninstall', after: mcpState },
    ]);
    assert.ok(stepAt(root.steps, 1).rows, outAt(root.outs, 1));
    assert.strictEqual(stepAt(root.steps, 2).rows, null, outAt(root.outs, 2));
    assert.deepStrictEqual(stepAt(root.steps, 2).local, stepAt(root.steps, 1).local, 'the copies stay as the user\'s own');
    assert.deepStrictEqual(stepAt(root.steps, 2).calls, [], outAt(root.outs, 2));
});

test('D2: ignore mcp for a parent .mcp.json server writes a disabledMcpjsonServers member, ledgered, and removes it when lifted', POSIX_ONLY, () =>
{
    const disabledOf = (work: string) => (json(path.join(at(work, 'api'), '.claude', 'settings.local.json')) || {}).disabledMcpjsonServers;
    const settingsRows = (work: string) => lineOf(stampOf(work, 'api'), 'managed-settings') || '';
    const r = d2([
        { at: '.', after: (work: string) => { join(work, 'api'); fs.writeFileSync(path.join(at(work), '.mcp.json'), `${JSON.stringify({ mcpServers: { shared: { command: 'node', args: ['s.js'] } } }, null, 2)}\n`); } },
        { at: 'api', after: disabledOf },
        update('api', { before: (work: string) => edit(work, 'api', (m) => wsLib.addIgnore(m, 'mcp', 'shared')), after: (work: string) => ({ disabled: disabledOf(work), rows: settingsRows(work), excludes: excludesOf(work, 'api').length }) }),
        update('api', { before: (work: string) => edit(work, 'api', (m) => wsLib.removeIgnore(m, 'mcp', 'shared')), after: (work: string) => ({ disabled: disabledOf(work), rows: settingsRows(work), excludes: excludesOf(work, 'api').length }) }),
    ]);
    const h = stampLib.valueHash('shared');
    assert.strictEqual(r.steps[1], undefined, 'nothing is disabled before the ignore line');
    assert.deepStrictEqual(stepAt(r.steps, 2).disabled, ['shared'], outAt(r.outs, 2));
    assert.ok(stepAt(r.steps, 2).rows.includes(`settings.local.json:disabledMcpjsonServers[${h}]=${h}`), stepAt(r.steps, 2).rows);
    assert.ok(stepAt(r.steps, 2).excludes > 0, 'the excludes rows stay beside it');
    assert.strictEqual(stepAt(r.steps, 3).disabled, undefined, outAt(r.outs, 3));
    assert.ok(!stepAt(r.steps, 3).rows.includes('disabledMcpjsonServers'), stepAt(r.steps, 3).rows);
    assert.strictEqual(stepAt(r.steps, 3).excludes, stepAt(r.steps, 2).excludes);
});

// ---- release 3, T3: a child reads its ancestors' docs roots; their docs and memory are read-only (R2, R8) -----------
const localSettingsOf = (work: string, rel: string): JsonFile => json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {};
// Mode v2 stage 2: settings.local.json holds the stack's secret-file and seat denies at project scope too; the rows these
// cases are about are the additional directories and the Edit denies, so the deny list is read as those alone.
const permsOf = (work: string, rel: string): Permissions =>
{
    const perms: Permissions = { ...(localSettingsOf(work, rel).permissions || {}) };
    if (Array.isArray(perms.deny)) perms.deny = perms.deny.filter((d) => d.startsWith('Edit('));
    if (Array.isArray(perms.deny) && !perms.deny.length) delete perms.deny;
    return perms;
};
const denyFor = (p: string) => wsLib.editDenyRule(p, process.platform);
const docsOf = (work: string, rel: string) => layoutLib.docsRootOf(fs.realpathSync(at(work, rel)), { env: acct(work) });
// The member's stack store is the third folder a child gets beside the docs root and the memory folder.
const storeOf = (work: string, rel: string) => path.join(realLong(at(work, rel)), '.alfred', 'stack');
// ...and the git-visible `.claude/skills` the children's skills link from.
const homeOf = (work: string, rel: string) => path.join(realLong(at(work, rel)), '.claude', 'skills');
const memOf = (work: string, rel: string) => layoutLib.memoryDirsOf(fs.realpathSync(at(work, rel)), { env: acct(work), home: work });

test('editDenyRule writes the POSIX form the permissions docs give, //c/ on win32', () =>
{
    assert.strictEqual(wsLib.editDenyRule('/x/my docs', 'linux'), 'Edit(//x/my docs/**)');
    assert.strictEqual(wsLib.editDenyRule('C:\\Users\\a b\\docs\\', 'win32'), 'Edit(//c/Users/a b/docs/**)');
    assert.strictEqual(wsLib.editDenyRule('d:\\w', 'win32'), 'Edit(//d/w/**)');
});

// ancestorAccess alone, on a bare tree: `local` maps a folder to its settings.local.json object.
const accessTree = (local: Record<string, unknown>) =>
{
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-access-')));
    for (const rel of ['.', 'api']) fs.mkdirSync(at(work, rel), { recursive: true });
    for (const [rel, o] of Object.entries(local))
    {
        fs.mkdirSync(path.join(at(work, rel), '.claude'), { recursive: true });
        fs.writeFileSync(path.join(at(work, rel), '.claude', 'settings.local.json'), JSON.stringify(o));
    }
    const env = acct(work);
    const access = wsLib.ancestorAccess({ projectRoot: at(work, 'api'), env }, { ignores: [], members: [{ root: at(work), dataRoot: '.alfred', view: { ignores: [] } }] });
    fs.rmSync(work, { recursive: true, force: true });
    // The Edit rows alone: the root's secret Read denies are install-workspace-read-grant's.
    const edits = access.deny.filter((rule) => rule.startsWith('Edit('));
    return { work, access, edits, covers: (file: string) => edits.some((rule) => (file + '/').startsWith(rule.slice('Edit(/'.length, -'**)'.length))) };
};

test('ancestorAccess never denies a folder holding the child\'s own memory, its project or its docs root; a relative autoMemoryDirectory is not read', POSIX_ONLY, () =>
{
    const nested = accessTree({ '.': { autoMemoryDirectory: '/m/ws' }, 'api': { autoMemoryDirectory: '/m/ws/api' } });
    assert.ok(!nested.covers('/m/ws/api/MEMORY.md'), `the child's own nested memory: ${nested.access.deny}`);
    assert.strictEqual(nested.edits.length, 1, 'the docs root keeps its row');
    const dot = accessTree({ '.': { autoMemoryDirectory: '.' } });
    assert.ok(!dot.covers(path.join(at(dot.work, 'api'), 'src', 'a.ts')), `a relative value: ${dot.access.deny}`);
    assert.ok(dot.access.deny.includes(denyFor(path.join(dot.work, 'acct', 'projects', at(dot.work).replace(/[^A-Za-z0-9]/g, '-'), 'memory'))), `the default folder instead: ${dot.access.deny}`);
    const docs = accessTree({ '.': { env: { ALFRED_CODE_DOCS_PATH: '.' } } });
    assert.deepStrictEqual(docs.access.dirs, [], 'a docs root holding the child is no additional directory');
    assert.ok(!docs.covers(path.join(at(docs.work, 'api'), 'src', 'a.ts')), `a docs root holding the child: ${docs.access.deny}`);
    const whole = accessTree({ '.': { autoMemoryDirectory: '/' } });
    assert.ok(!whole.covers(path.join(at(whole.work, 'api'), 'src', 'a.ts')), `an absolute folder above the child: ${whole.access.deny}`);
});

test('a child gets each linked ancestor\'s docs root and stack store and an Edit deny row for each and for its memory folder, ledgered per member; the excludes stay beside them; a second run changes nothing', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ perms: permsOf(work, 'api'), excludes: excludesOf(work, 'api').length, dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories').length,
        deny: ledgerRowsOf(work, 'api', 'permissions.deny').length, ex: ledgerRowsOf(work, 'api', 'claudeMdExcludes').length, docs: docsOf(work, '.'), store: storeOf(work, '.'), home: homeOf(work, '.'), mem: memOf(work, '.'), hash: treeHash(at(work, 'api')) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: read },
        update('api', { after: read }),
        update('api', { after: read }),
        { at: 'web', after: (work: string) => ({ perms: permsOf(work, 'web') }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.deepStrictEqual([...present(got.perms.additionalDirectories, 'the additional directories')].sort(), [got.docs, got.store, got.home].sort(), outAt(r.outs, 1));
    assert.strictEqual(got.mem.length, 1);
    assert.deepStrictEqual([...present(got.perms.deny, 'the deny list')].sort(), [denyFor(got.docs), denyFor(got.store), denyFor(got.home), denyFor(present(got.mem[0], 'the memory folder'))].sort());
    assert.deepStrictEqual([got.dirs, got.deny], [3, 4 + SECRET_DENY.length], 'one ledger row per member and folder, and one per secret pattern');
    assert.ok(got.excludes > 0 && got.ex === got.excludes, 'the claudeMdExcludes rows survive beside them');
    assert.deepStrictEqual(stepAt(r.steps, 2).perms, got.perms, 'the update keeps them');
    assert.strictEqual(stepAt(r.steps, 3).hash, stepAt(r.steps, 2).hash, 'a second update changes nothing');
    assert.deepStrictEqual(stepAt(r.steps, 4).perms, {}, 'a project with no parent gets none');
});

// Final fix wave I2 and T15 r1 M3: `ancestorAccess` over a member tree built by hand, the member being a folder of its own with `.claude/skills`
// and `.claude/agents` that git does not ignore (the temp dir sits in no repository, so the homes stay in `.claude`).
function memberAccess(setup: (member: string) => void, env: Record<string, string> = {}): { work: string, member: string, dirs: string[], deny: string[] }
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-member-')));
    const member = path.join(work, 'root');
    const child = path.join(work, 'root', 'api');
    for (const d of [member, child, path.join(member, '.claude', 'skills'), path.join(member, '.claude', 'agents')]) fs.mkdirSync(d, { recursive: true });
    setup(member);
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try
    {
        const access = wsLib.ancestorAccess({ projectRoot: child, env: acct(work) }, { ignores: [], members: [{ root: member, dataRoot: '.alfred', view: { ignores: [] } }] });
        return { work, member, ...access };
    }
    finally { for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] as string; } }
}

const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

test('a member folder the user cannot stat skips its own grant, never throws out of the workspace step', { skip: process.platform === 'win32' || IS_ROOT }, () =>
{
    let locked = '';
    try
    {
        const got = memberAccess((member) =>
        {
            locked = path.join(member, '.alfred', 'stack');
            fs.mkdirSync(path.join(locked, 'skills'), { recursive: true });
            fs.chmodSync(locked, 0o000);
        });
        fs.chmodSync(locked, 0o755);
        for (const d of got.dirs) assert.ok(!d.startsWith(path.join(got.member, '.alfred', 'stack', 'skills')), `an unreadable kind folder is no grant: ${got.dirs}`);
        fs.rmSync(got.work, { recursive: true, force: true });
    }
    finally { if (locked && fs.existsSync(locked)) fs.chmodSync(locked, 0o755); }
});

test('with git off the PATH the grant is the member\'s own .claude skills and agents folders and nothing wider', POSIX_ONLY, () =>
{
    const nogit = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-nogit-'));
    const got = memberAccess(() => {}, { PATH: nogit });
    const homes = [path.join(got.member, '.claude', 'skills'), path.join(got.member, '.claude', 'agents')];
    for (const home of homes) assert.ok(got.dirs.includes(home), `${home} is granted: ${got.dirs}`);
    const wider = got.dirs.filter((d) => !homes.includes(d) && !d.startsWith(path.join(got.member, '.alfred')));
    assert.deepStrictEqual(wider, [], 'no folder outside the two homes and the docs root');
    for (const d of got.dirs) assert.ok(d !== got.member && d !== path.join(got.member, '.claude') && d !== got.work, `${d} is wider than a kind folder`);
    assert.ok(got.dirs.every((d) => got.deny.includes(denyFor(d))), 'each has its Edit deny');
    fs.rmSync(got.work, { recursive: true, force: true }); fs.rmSync(nogit, { recursive: true, force: true });
});

test('ignore docs root drops the docs row and its deny, the memory deny stays; a moved docs root swaps its rows', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        // a leftover key the root's own update would retire: set where only the child's run reads it
        update('api', { before: (work: string) => setEnv(work, '.', 'settings.local.json', { ALFRED_CODE_DOCS_PATH: 'moved/docs' }), after: (work: string) => ({ perms: permsOf(work, 'api'), docs: docsOf(work, '.'), store: storeOf(work, '.'), home: homeOf(work, '.'), mem: memOf(work, '.') }) }),
        update('api', { before: (work: string) => edit(work, 'api', (m) => wsLib.addIgnore(m, 'docs', 'root')), after: (work: string) => ({ perms: permsOf(work, 'api'), mem: memOf(work, '.'), dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories') }) }),
    ]);
    const moved = stepAt(r.steps, 2);
    assert.ok(moved.docs.endsWith(path.join('moved', 'docs')));
    assert.deepStrictEqual([...present(moved.perms.additionalDirectories, 'the additional directories')].sort(), [moved.docs, moved.store, moved.home].sort(), outAt(r.outs, 2));
    assert.ok(present(moved.perms.deny, 'the deny list').includes(denyFor(moved.docs)) && !present(moved.perms.deny, 'the deny list').some((d) => d.includes('/.alfred/docs')), 'the old row is removed, the new one written');
    const ignored = stepAt(r.steps, 3);
    assert.deepStrictEqual([...present(ignored.perms.additionalDirectories, 'the additional directories')].sort(), [moved.store, moved.home].sort(), outAt(r.outs, 3));
    assert.deepStrictEqual([...present(ignored.perms.deny, 'the deny list')].sort(), [denyFor(moved.store), denyFor(moved.home), denyFor(present(ignored.mem[0], 'the memory folder'))].sort());
    assert.strictEqual(ignored.dirs.length, 2, 'the store and home rows stay, the docs row is gone');
});

test('a user\'s own additionalDirectories entry and deny rule are never claimed and survive install, update and uninstall; uninstall removes the stack\'s rows; the kill switch keeps them', POSIX_ONLY, () =>
{
    let mine: Permissions | undefined;
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: (work: string) =>
        {
            const docs = fs.realpathSync(path.join(at(work), '.alfred')) + `${path.sep}docs`;
            mine = { additionalDirectories: ['/mine'], deny: ['Edit(//x/**)', denyFor(docs)] };
            fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ permissions: mine }, null, 2));
        }, after: (work: string) => ({ perms: permsOf(work, 'api'), deny: ledgerRowsOf(work, 'api', 'permissions.deny').length }) },
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: (work: string) => ({ perms: permsOf(work, 'api') }) }),
        { at: 'api', act: 'uninstall', after: (work: string) => ({ perms: permsOf(work, 'api') }) },
    ]);
    const inst = stepAt(r.steps, 1).perms;
    assert.ok(present(inst.additionalDirectories, 'the additional directories').includes('/mine') && present(inst.deny, 'the deny list').includes('Edit(//x/**)'), outAt(r.outs, 1));
    assert.strictEqual(stepAt(r.steps, 1).deny, 3 + SECRET_DENY.length, 'the user\'s copy of the docs deny is not claimed - the store, home and memory denies are the stack\'s');
    assert.deepStrictEqual(stepAt(r.steps, 2).perms, inst, 'frozen: the rows stay');
    const after = stepAt(r.steps, 3).perms;
    assert.deepStrictEqual(after.additionalDirectories, ['/mine'], outAt(r.outs, 3));
    assert.deepStrictEqual(after.deny, present(mine, 'the user\'s rules').deny, 'the user\'s rules survive; the stack\'s memory deny goes');
});

test('a memory folder equal to the child\'s own gets no deny row', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', before: (work: string) => { fs.mkdirSync(path.join(work, 'acct'), { recursive: true }); fs.writeFileSync(path.join(work, 'acct', 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/shared-mem' })); }, after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => ({ perms: permsOf(work, 'api'), docs: docsOf(work, '.'), store: storeOf(work, '.'), home: homeOf(work, '.') }) },
    ]);
    assert.deepStrictEqual([...present(stepAt(r.steps, 1).perms.deny, 'the deny list')].sort(), [denyFor(stepAt(r.steps, 1).docs), denyFor(stepAt(r.steps, 1).store), denyFor(stepAt(r.steps, 1).home)].sort(), outAt(r.outs, 1));
});
