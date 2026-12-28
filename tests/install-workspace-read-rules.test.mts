// install-workspace-read-rules.test.mts - what bounds a joined child's read row: the root's own Read denies and asks,
// the account folder, and the states a downgrade, a killed run or a leaving root must never leave the row in.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as wsLib from '../scripts/install/workspace.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import { realLong } from '../scripts/test-paths.mts';
import { POSIX_ONLY, outAt, present, releaseExport, skipWithout, stepAt } from '../scripts/seed-sandbox.mts';
import { at, cli, edit, join, json, scenario, update, type Step } from './install-workspace-fixture.mts';
import { allowRow, grantOf, secretRows, spelledOf, type Grant } from './install-workspace-read-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');

// ancestorAccess on a bare tree: `<work>/ws` the root, `child` under it; `files` are the root's settings files by name,
// `mid` those of the folder `<work>/ws/mid`.
type Files = Record<string, unknown>;
function writeSettings(folder: string, files: Files): void
{
    fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
    for (const [name, value] of Object.entries(files))
    {
        const file = path.join(folder, '.claude', name);
        if (value === null) fs.mkdirSync(file);                     // there, and not readable as a file
        else fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    }
}
// `link`: a symbolic link of that name in `<work>`, leading to `<work>`.
function accessOf(files: Files = {}, { env = {} as Record<string, string>, child = 'api', mid = {} as Files, link = '' } = {})
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-rules-')));
    try
    {
        const ws = path.join(work, 'ws');
        if (link) fs.symlinkSync(work, path.join(work, link));
        fs.mkdirSync(path.join(ws, child), { recursive: true });
        writeSettings(ws, files);
        if (Object.keys(mid).length) writeSettings(path.join(ws, 'mid'), mid);
        const home = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, path.join(work, v)]));
        const access = wsLib.ancestorAccess({ projectRoot: path.join(ws, child), env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ...home } },
            { ignores: [], members: [{ root: ws, dataRoot: '.alfred', view: { ignores: [] } }] });
        return { work, ws, access };
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
}
const deny = (...rules: unknown[]) => ({ permissions: { deny: rules } });
const readDenies = (list: string[]): string[] => list.filter((d) => d.startsWith('Read('));

test('the root\'s Read denies join the child\'s grant, each anchored as Claude Code reads it at the root', () =>
{
    // Measured 2.1.358: a `./` changes nothing; no inner slash, or `dir/**`, matches at any depth; else it is anchored.
    const forms: Array<[string, string]> = [['.env.ci', '<R>/**/.env.ci'], ['./dot.txt', '<R>/**/dot.txt'], ['./dd/**', '<R>/**/dd/**'],
        ['private/**', '<R>/**/private/**'], ['./d5/', '<R>/**/d5/'], ['a/inner.txt', '<R>/a/inner.txt'], ['./e/s/**', '<R>/e/s/**'],
        ['d7/*', '<R>/d7/*'], ['**/any.txt', '<R>/**/any.txt'], ['/s1.txt', '<R>/s1.txt'], ['/d8/**', '<R>/d8/**'],
        ['//srv/keys/**', '//srv/keys/**'], ['~/h.txt', '~/h.txt']];
    const { ws, access } = accessOf({ 'settings.json': deny(...forms.slice(0, 6).map(([p]) => `Read(${p})`), 'Read(.env)', 'Edit(x/**)', 'Bash(rm:*)'),
        'settings.local.json': deny(...forms.slice(6).map(([p]) => `Read(${p})`)) });
    const at = spelledOf(ws);
    const want = forms.map(([, mapped]) => `Read(${mapped.replace('<R>', at)})`);
    assert.strictEqual(access.why, undefined, access.why);
    assert.deepStrictEqual(access.allow, [allowRow(ws)]);
    assert.deepStrictEqual([...access.reads].sort(), [...secretRows(at), ...want].sort());
    for (const row of access.reads) assert.ok(access.deny.includes(row), row);
});

const REFUSED: Array<[string, Record<string, unknown>, RegExp]> = [
    ['a `..` path', { 'settings.json': deny('Read(../out/**)') }, /Read\(\.\.\/out\/\*\*\)/],
    ['a negation', { 'settings.local.json': deny('Read(!sample.env)') }, /Read\(!sample\.env\)/],
    ['a bare Read', { 'settings.json': deny('Read') }, /holds Read\b/],
    ['every path', { 'settings.json': deny('Read(**)') }, /Read\(\*\*\)/],
    ['a tool-name glob over Read', { 'settings.json': deny('*') }, /holds \*/],
    ['a rule that does not close', { 'settings.json': deny('Read(secret') }, /Read\(secret/],
    ['a rule that is no text', { 'settings.json': deny(7) }, /7/],
    ['a backslash path', { 'settings.json': deny('Read(a\\b)') }, /Read\(a\\b\)/],
    ['an ask for Read', { 'settings.json': { permissions: { ask: ['Read(docs/**)'] } } }, /Read\(docs\/\*\*\)/],
    ['a file that does not parse', { 'settings.local.json': '{ not json' }, /settings\.local\.json/],
    ['a file that cannot be read', { 'settings.json': null }, /settings\.json/],
    ['a deny list that is no list', { 'settings.json': { permissions: { deny: 'Read(x)' } } }, /settings\.json/],
];
for (const [what, files, named] of REFUSED)
{
    test(`no read row where the root holds ${what}, and the line names the file and the rule`, () =>
    {
        const { access } = accessOf(files);
        assert.deepStrictEqual([access.allow, access.reads, readDenies(access.deny)], [[], [], []]);
        assert.match(String(access.why), named);
        assert.match(String(access.why), /settings(\.local)?\.json/);
    });
}

test('a root with no settings file, an empty one or rules of other tools keeps the row', () =>
{
    for (const files of [{}, { 'settings.json': '' }, { 'settings.json': { permissions: { ask: ['Bash(git:*)'], deny: ['Edit'] } } }])
        assert.strictEqual(accessOf(files).access.allow.length, 1, JSON.stringify(files));
});

test('no read row where the root is or holds the account folder', () =>
{
    for (const folder of ['ws', path.join('ws', 'acct')]) assert.deepStrictEqual(accessOf({}, { env: { CLAUDE_CONFIG_DIR: folder } }).access.allow, [], folder);
    assert.strictEqual(accessOf({}, { env: { CLAUDE_CONFIG_DIR: 'acct' } }).access.allow.length, 1);
});

// ------------------------------------------------------------------ through the installer

const childGrant = (work: string, rel = 'api') => ({ grant: grantOf(at(work, rel)), root: realLong(at(work)) });
const rootDeny = (work: string, rules: string[]) =>
{
    const file = path.join(at(work), '.claude', 'settings.local.json');
    const data = json(file) || {};
    const perms = (data.permissions || {}) as { deny?: string[] };
    data.permissions = { ...perms, deny: [...(perms.deny || []), ...rules] };
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

test('a rule the root adds later reaches the child at its next update; a rule it cannot carry takes the row out', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: childGrant },
        update('api', { before: (work: string) => rootDeny(work, ['Read(./private/**)']), after: childGrant }),
        update('api', { before: (work: string) => rootDeny(work, ['Read(../up)']), after: childGrant }),
    ]);
    const first = present(stepAt(r.steps, 1), 'the install');
    const added = present(stepAt(r.steps, 2), 'the first update');
    assert.deepStrictEqual(first.grant.allow, [allowRow(first.root)], outAt(r.outs, 1));
    assert.ok(added.grant.reads.includes(`Read(${spelledOf(added.root)}/**/private/**)`), outAt(r.outs, 2));
    const refused = present(stepAt(r.steps, 3), 'the second update');
    assert.deepStrictEqual([refused.grant.allow, refused.grant.reads], [[], []], outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /no read row.*settings\.local\.json.*Read\(\.\.\/up\)/);
});

// The allow row stands with every deny of its set, or not at all.
function assertWhole(got: { grant: Grant, root: string }, out: string): void
{
    if (!got.grant.allow.includes(allowRow(got.root))) return;
    for (const row of secretRows(spelledOf(got.root))) assert.ok(got.grant.reads.includes(row), `${row} is missing beside the allow row\n${out}`);
}
const assertNothingLeft = (got: { grant: Grant }, out: string): void => assert.deepStrictEqual([got.grant.allow, got.grant.reads], [[], []], out);

// A step run by the v3.28.0 release's own installer.
const byRelease = (act: 'update' | 'uninstall'): Step<{ grant: Grant, root: string }> =>
{
    const old = releaseExport('v3.28.0') ?? ROOT;
    return { at: 'api', act, seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old, args: act === 'update' ? ['--installed-only'] : [], after: childGrant };
};

for (const act of ['update', 'uninstall'] as const)
{
    test(`v3.28.0's ${act} after this tree's install leaves the allow row with all its denies or not at all`, skipWithout('v3.28.0'), () =>
    {
        const r = scenario([
            { at: '.', after: (work: string) => join(work, 'api') },
            { at: 'api' },
            byRelease(act),
        ], { failOk: true });
        assertWhole(present(stepAt(r.steps, 2), `the release's ${act}`), outAt(r.outs, 2));
    });
}

test('after a v3.28.0 update, this tree\'s update takes the standing set back and its uninstall leaves nothing of it', skipWithout('v3.28.0'), () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        byRelease('update'),
        update('api', { after: childGrant }),
        { at: 'api', act: 'uninstall', after: childGrant },
    ], { failOk: true });
    assertWhole(present(stepAt(r.steps, 3), 'the update'), outAt(r.outs, 3));
    assertNothingLeft(present(stepAt(r.steps, 4), 'the uninstall'), outAt(r.outs, 4));
});

// A run killed after its settings writes and before the stamp: the rows stand, the ledger names none of them.
function unledger(work: string): void
{
    const stamp = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
    const ledger = present(stampLib.readLedger(stamp), 'a ledger');
    const rows = Object.entries(ledger.settings?.['settings.local.json'] || {}).filter(([row]) => !row.startsWith('permissions.allow[') && !row.startsWith('permissions.deny[r'));
    stampLib.markLine(stamp, 'managed-settings', stampLib.settingsLine({ ...ledger.settings, 'settings.local.json': Object.fromEntries(rows) }));
}

test('rows a killed run left are taken into the ledger by the next update, so unregister takes them out', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        update('api', { before: unledger, after: childGrant }),
        cli('unregister', { at: 'api', after: childGrant }),
    ]);
    assert.strictEqual(present(stepAt(r.steps, 2), 'the update').grant.allow.length, 1, outAt(r.outs, 2));
    assertNothingLeft(present(stepAt(r.steps, 3), 'unregister'), outAt(r.outs, 3));
});

test('a user who wrote the allow row alone keeps it through update and uninstall', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', before: (work: string) =>
        {
            fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: [allowRow(realLong(at(work)))] } }));
        } },
        update('api', { after: childGrant }),
        { at: 'api', act: 'uninstall', after: childGrant },
    ]);
    const kept = present(stepAt(r.steps, 3), 'the uninstall');
    assert.deepStrictEqual([kept.grant.allow, kept.grant.reads], [[allowRow(kept.root)], []], outAt(r.outs, 3));
});

// ------------------------------------------------------------------ no state holds an allow row without its denies

// Preloaded into the installer: every text written to the watched settings file, one JSON string per line.
const MONITOR = `const fs = require('node:fs'); const write = fs.writeFileSync;
fs.writeFileSync = function (file, data, ...rest) {
    const done = write.call(this, file, data, ...rest);
    if (String(file).split('\\\\').join('/').endsWith(process.env.ALFRED_TEST_WATCH)) write.call(this, process.env.ALFRED_TEST_LOG, JSON.stringify(String(data)) + '\\n', { flag: 'a' });
    return done;
};
`;
// Runs `steps`, then one watched update in `rel`; every state the file passed through is checked against `root`.
function watched(rel: string, steps: Step<unknown>[], change: (work: string) => void): void
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-watch-'));
    try
    {
        const monitor = path.join(dir, 'monitor.cjs');
        const log = path.join(dir, 'states.log');
        fs.writeFileSync(monitor, MONITOR);
        let roots: string[] = [];
        const r = scenario([...steps, update(rel, {
            env: { NODE_OPTIONS: `--require ${monitor}`, ALFRED_TEST_WATCH: `/ws/${rel}/.claude/settings.local.json`, ALFRED_TEST_LOG: log },
            before: (work: string) => { change(work); roots = [realLong(at(work)), realLong(at(work, 'api'))]; },
        })]);
        const states = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(JSON.parse(line) as string) as { permissions?: { allow?: string[], deny?: string[] } });
        assert.ok(states.length > 0, outAt(r.outs, steps.length));
        for (const [i, state] of states.entries())
            for (const root of roots.filter((x) => (state.permissions?.allow || []).includes(allowRow(x))))
                for (const row of secretRows(spelledOf(root))) assert.ok((state.permissions?.deny || []).includes(row), `write ${i + 1} holds the allow row of ${root} without ${row}`);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a child its root no longer lists passes through no state with the allow row and without its denies', POSIX_ONLY, () =>
{
    watched('api', [{ at: '.', after: (work: string) => join(work, 'api') }, { at: 'api' }],
        (work) => edit(work, '.', (m) => wsLib.removeChild(m, 'api')));
});

test('a child whose topmost root moves passes through no state with an allow row and without its denies', POSIX_ONLY, () =>
{
    watched('api/tool', [
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
        { at: 'api/tool' },
    ], (work) =>
    {
        edit(work, 'api', (m) => wsLib.setParent(m, null));
        edit(work, '.', (m) => wsLib.removeChild(m, 'api'));
    });
});

// ------------------------------------------------------------------ what the drop says where it cannot finish

// A project with one ledgered allow row, as dropReadGrant reads it.
function dropped(prepare: (claude: string) => void): { said: string[], allow: string[] }
{
    const project = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-drop-')));
    const claude = path.join(project, '.claude');
    try
    {
        fs.mkdirSync(claude);
        const row = 'Read(//srv/ws/**)';
        const hash = stampLib.valueHash(row);
        fs.writeFileSync(path.join(claude, 'settings.local.json'), JSON.stringify({ permissions: { allow: [row] } }));
        fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), `managed-settings: ${stampLib.settingsLine({ 'settings.local.json': { [`permissions.allow[${hash}]`]: hash } })}\n`);
        prepare(claude);
        const said: string[] = [];
        wsLib.dropReadGrant(project, { log: (l) => said.push(l) });
        return { said, allow: grantOf(project).allow };
    }
    finally
    {
        for (const name of ['alfred-code.stamp', 'settings.local.json']) { try { fs.chmodSync(path.join(claude, name), 0o644); } catch { /* not there */ } }
        fs.rmSync(project, { recursive: true, force: true });
    }
}

test('dropReadGrant says what stands: a stamp it cannot write, rows it cannot reach, a frozen update', POSIX_ONLY, () =>
{
    const stamp = dropped((claude) => fs.chmodSync(path.join(claude, 'alfred-code.stamp'), 0o444));
    assert.deepStrictEqual(stamp.allow, []);
    assert.match(stamp.said.join('\n'), /rows are out of .*settings\.local\.json, but its stamp could not be updated/);
    const rows = dropped((claude) => fs.chmodSync(path.join(claude, 'settings.local.json'), 0o444));
    assert.match(rows.said.join('\n'), /rows stay in .*its next update takes them out/);
    const frozen = dropped((claude) =>
    {
        fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_WORKSPACE: '0' } }));
        fs.chmodSync(path.join(claude, 'settings.local.json'), 0o444);
    });
    assert.match(frozen.said.join('\n'), /rows stay in .*ALFRED_CODE_WORKSPACE is 0/);
});

// ------------------------------------------------------------------ a deny that touches the child's own folder

test('a deny that lies wholly inside the child\'s folder is not carried, and the row stands', () =>
{
    const inside = ['api/private/**', './api/s.txt', '/api/private/**', 'api/**/*.pem', 'api/*.md', '/api/sub/'];
    const { ws, access } = accessOf({ 'settings.json': deny(...inside.map((p) => `Read(${p})`), 'Read(web/x.txt)') });
    const at = spelledOf(ws);
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.deepStrictEqual([...access.reads].sort(), [...secretRows(at), `Read(${at}/web/x.txt)`].sort());
});

test('no read row where a deny covers the child\'s folder whole or reaches into it from outside', () =>
{
    for (const rule of ['api/**', 'api', 'api/', '/api', 'api/*', '/api/**/*', './api', '**/api/**', '//**/ws/**', '/*', '*/private/**', '/a*/x.txt'])
    {
        const { access } = accessOf({ 'settings.json': deny(`Read(${rule})`) });
        assert.deepStrictEqual([access.allow, access.reads], [[], []], rule);
        assert.ok(String(access.why).includes(`Read(${rule})`), `${rule}: ${access.why}`);
        assert.match(String(access.why), /this project's own folder/, rule);
    }
});

test('a child whose name reads as a class does not hide a deny of the sibling that class matches', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read([ab]/private/**)') }, { child: '[ab]' });
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.ok(access.reads.includes(`Read(${spelledOf(ws)}/[ab]/private/**)`), access.reads.join('\n'));
});

test('no read row where the child\'s name reads as a glob that matches itself', POSIX_ONLY, () =>
{
    const { access } = accessOf({ 'settings.json': deny('Read(a*b/private/**)') }, { child: 'a*b' });
    assert.deepStrictEqual([access.allow, access.reads], [[], []]);
    assert.match(String(access.why), /Read\(a\*b\/private\/\*\*\).*this project's own folder/);
});

test('a folder above the child whose name reads as a class does not make a top rule an inside one', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read([id]/api/private/**)') }, { child: path.join('[id]', 'api') });
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.ok(access.reads.includes(`Read(${spelledOf(ws)}/[id]/api/private/**)`), access.reads.join('\n'));
});

// macOS and Windows compare names with letter case ignored; Linux does not, and there the rule names a sibling.
test('a deny that spells the child\'s folder in another case leaves no read row where case is ignored', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read(API/private/**)') });
    if (process.platform === 'linux') { assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why); return; }
    assert.deepStrictEqual([access.allow, access.reads], [[], []]);
    assert.match(String(access.why), /Read\(API\/private\/\*\*\).*this project's own folder/);
});

test('braces are plain text, as Claude Code reads them: the rule is carried and ends nothing', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read({api,web}/private/**)') });
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.ok(access.reads.includes(`Read(${spelledOf(ws)}/{api,web}/private/**)`), access.reads.join('\n'));
});

test('a `~/` deny inside the child is left out where the home folder is reached through a link', POSIX_ONLY, () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read(~/ws/api/private/**)') }, { env: { HOME: 'h' }, link: 'h' });
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.deepStrictEqual([...access.reads].sort(), secretRows(spelledOf(ws)).sort());
});

test('an any-depth deny names a kind of file and is carried', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read(**/*.pem)', 'Read(./private)', 'Read(dd/**)') });
    const at = spelledOf(ws);
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    for (const tail of ['**/*.pem', '**/private', '**/dd/**']) assert.ok(access.reads.includes(`Read(${at}/${tail})`), tail);
});

// ------------------------------------------------------------------ every folder above the child

const NEST = { child: 'mid/api' };

test('a folder between the child and the topmost root carries its own denies, anchored to it', () =>
{
    const { ws, access } = accessOf({ 'settings.json': deny('Read(top.txt)') },
        { ...NEST, mid: { 'settings.json': deny('Read(a/b.txt)', 'Read(/s.txt)', 'Read(hidden/**)', 'Read(api/own/**)') } });
    const at = spelledOf(ws);
    assert.deepStrictEqual(access.allow, [allowRow(ws)], access.why);
    assert.deepStrictEqual([...access.reads].sort(), [...secretRows(at), `Read(${at}/**/top.txt)`,
        `Read(${at}/mid/a/b.txt)`, `Read(${at}/mid/s.txt)`, `Read(${at}/mid/**/hidden/**)`].sort());
});

for (const [what, mid, named] of [
    ['does not parse', { 'settings.local.json': '{ not json' }, /mid.*settings\.local\.json/],
    ['covers the child', { 'settings.json': deny('Read(api/**)') }, /mid.*settings\.json.*Read\(api\/\*\*\)/],
    ['asks for a Read', { 'settings.json': { permissions: { ask: ['Read(x)'] } } }, /mid.*permissions\.ask/],
] as const)
{
    test(`no read row where a middle folder's settings file ${what}`, () =>
    {
        const { access } = accessOf({}, { ...NEST, mid });
        assert.deepStrictEqual([access.allow, access.reads], [[], []]);
        assert.match(String(access.why), named);
    });
}

// ------------------------------------------------------------------ over the rows the earlier build wrote

const childLocal = (work: string, rel: string) => path.join(at(work, rel), '.claude', 'settings.local.json');
// A ledgered deny as c1b989cb3 wrote it: in the settings file and in the stamp.
function plant(work: string, rel: string, row: string): void
{
    const data = json(childLocal(work, rel)) as { permissions: { deny: string[] } };
    data.permissions.deny.push(row);
    fs.writeFileSync(childLocal(work, rel), `${JSON.stringify(data, null, 2)}\n`);
    const stamp = path.join(at(work, rel), '.claude', 'alfred-code.stamp');
    const ledger = present(stampLib.readLedger(stamp), 'a ledger');
    const hash = stampLib.valueHash(row);
    stampLib.markLine(stamp, 'managed-settings', stampLib.settingsLine({ ...ledger.settings,
        'settings.local.json': { ...ledger.settings?.['settings.local.json'], [`permissions.deny[r${hash}]`]: hash } }));
}
const ledgeredReads = (work: string, rel = 'api'): string[] => Object.entries(present(stampLib.readLedger(path.join(at(work, rel), '.claude', 'alfred-code.stamp')), 'a ledger')
    .settings?.['settings.local.json'] || {}).filter(([key]) => key.startsWith('permissions.deny[r')).map(([, hash]) => String(hash)).sort();
const ledgerAndGrant = (work: string) => ({ ...childGrant(work), ledger: ledgeredReads(work) });
// No duplicate row, and the ledger names exactly the rows that stand.
function assertExact(got: { grant: Grant, ledger: string[] }, out: string): void
{
    assert.strictEqual(new Set(got.grant.reads).size, got.grant.reads.length, out);
    assert.deepStrictEqual(got.ledger, got.grant.reads.map((row) => stampLib.valueHash(row)).sort(), out);
}

for (const scope of ['project', 'local'])
{
    for (const [rule, carriedTail, keeps] of [['api/private/**', 'api/private/**', true], ['api/**', '**/api/**', false]] as const)
    {
        test(`${scope} scope: the update takes back the carried Read(${rule}) row`, POSIX_ONLY, () =>
        {
            const args = ['--scope', scope];
            let old = '';
            const r = scenario([
                { at: '.', args, after: (work: string) => join(work, 'api') },
                { at: 'api', args },
                update('api', { args, before: (work: string) =>
                {
                    rootDeny(work, [`Read(${rule})`]);
                    old = `Read(${spelledOf(realLong(at(work)))}/${carriedTail})`;
                    plant(work, 'api', old);
                }, after: ledgerAndGrant }),
            ]);
            const got = present(stepAt(r.steps, 2), 'the update');
            assert.ok(!got.grant.reads.includes(old), outAt(r.outs, 2));
            assert.strictEqual(got.grant.allow.length, keeps ? 1 : 0, outAt(r.outs, 2));
            if (!keeps) assert.match(outAt(r.outs, 2), /no read row.*this project's own folder/);
            assertExact(got, outAt(r.outs, 2));
        });
    }

    test(`${scope} scope: a middle folder's deny reaches the grandchild at its update`, POSIX_ONLY, () =>
    {
        const args = ['--scope', scope];
        const r = scenario([
            { at: '.', args, after: (work: string) => join(work, 'api') },
            { at: 'api', args, after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
            { at: 'api/tool', args },
            update('api/tool', { args, before: (work: string) =>
                fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.json'), JSON.stringify(deny('Read(a/b.txt)'))),
            after: (work: string) => ({ grant: grantOf(at(work, 'api/tool')), root: realLong(at(work)), ledger: ledgeredReads(work, 'api/tool') }) }),
        ]);
        const got = present(stepAt(r.steps, 3), 'the update');
        assert.ok(got.grant.reads.includes(`Read(${spelledOf(got.root)}/api/a/b.txt)`), outAt(r.outs, 3));
        assertExact(got, outAt(r.outs, 3));
    });
}
