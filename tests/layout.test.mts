// stack/hooks/layout.mts - the one home of the 2.8.0 layout: the state, statistics and work paths, the
// pre-2.8.0 ones a reader still falls back to for the 2.x line, and the move map the installer applies.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { LayoutMove } from '../stack/hooks/layout.mts';


const require = createRequire(import.meta.url);
const LAYOUT = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'layout.mts');
const layout = require(LAYOUT) as typeof import('../stack/hooks/layout.mts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-layout-'));
const put = (file: string, text: string = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('dataRoot is .alfred: a relative value and an empty one read as unset, an absolute one is normalized', () =>
{
    assert.strictEqual(layout.dataRoot({}), '.alfred');
    assert.strictEqual(layout.dataRoot({ ALFRED_CODE_DATA_PATH: './x\\y/' }), '.alfred');
    assert.strictEqual(layout.dataRoot({ ALFRED_CODE_DATA_PATH: 'C:\\x\\y\\' }), 'C:/x/y');
    assert.strictEqual(layout.dataRoot({ ALFRED_CODE_DATA_PATH: '' }), '.alfred');
});

test('docsRoot defaults to .alfred/docs', () =>
{
    assert.strictEqual(layout.docsRoot({}), '.alfred/docs');
    assert.strictEqual(layout.docsRoot({ ALFRED_CODE_DOCS_PATH: 'docs' }), 'docs');
});

test('flowKind sorts a receipt into approvals and everything else into sessions', () =>
{
    for (const name of ['APPROVAL', 'COMMIT-GATE', 'PUSH-GATE', 'SECRET-READ-ALLOW', 'STAGED-SCAN-ALLOW', 'CROSS-WRITE-ALLOW'])
        assert.strictEqual(layout.flowKind(name), 'approvals', name);
    for (const name of ['turn-check-abc', 'compact-points.json', 'COMPACT-STATE', 'trivial-x', 'untracked-at-start-0a1b2c', 'monitor-1.json'])
        assert.strictEqual(layout.flowKind(name), 'sessions', name);
});

test('statePath and statsPath sit under the data root', () =>
{
    const env = {};
    assert.strictEqual(layout.statePath('/p', 'approvals', 'APPROVAL', env), path.resolve('/p', '.alfred', 'state', 'approvals', 'APPROVAL'));
    assert.strictEqual(layout.statePath('/p', 'history', 's.json', env), path.resolve('/p', '.alfred', 'state', 'history', 's.json'));
    assert.strictEqual(layout.statsPath('/p', ['hook-blocks', 's.jsonl'], env), path.resolve('/p', '.alfred', 'statistics', 'hook-blocks', 's.jsonl'));
});

test('the legacy paths are the pre-2.8.0 ones under the docs root', () =>
{
    const env = {};
    assert.strictEqual(layout.legacyStatePath('/p', 'approvals', 'APPROVAL', env), path.resolve('/p', '.alfred/docs', 'flow', 'APPROVAL'));
    assert.strictEqual(layout.legacyStatePath('/p', 'sessions', 'COMPACT-STATE', env), path.resolve('/p', '.alfred/docs', 'flow', 'COMPACT-STATE'));
    assert.strictEqual(layout.legacyStatePath('/p', 'history', 's.json', env), path.resolve('/p', '.alfred/docs', 'history', 's.json'));
    assert.strictEqual(layout.legacyStatsPath('/p', ['docs-log.jsonl'], env), path.resolve('/p', '.alfred/docs', 'docs-log.jsonl'));
});

test('findState reads the new path first, the legacy one second, and names the new one when neither exists', () =>
{
    const root = tmp();
    const env = {};
    const fresh = layout.statePath(root, 'approvals', 'APPROVAL', env);
    const legacy = layout.legacyStatePath(root, 'approvals', 'APPROVAL', env);
    assert.strictEqual(layout.findState(root, 'approvals', 'APPROVAL', env), fresh, 'neither exists');
    put(legacy);
    assert.strictEqual(layout.findState(root, 'approvals', 'APPROVAL', env), legacy, 'only the legacy one exists');
    put(fresh);
    assert.strictEqual(layout.findState(root, 'approvals', 'APPROVAL', env), fresh, 'both exist');
    fs.rmSync(root, { recursive: true, force: true });
});

test('findStats falls back the same way', () =>
{
    const root = tmp();
    const env = {};
    put(layout.legacyStatsPath(root, ['docs-log.jsonl'], env));
    assert.strictEqual(layout.findStats(root, ['docs-log.jsonl'], env), layout.legacyStatsPath(root, ['docs-log.jsonl'], env));
    fs.rmSync(root, { recursive: true, force: true });
});

test('planDirs lists work/plans first, the legacy plans/ second', () =>
{
    assert.deepStrictEqual(layout.planDirs('/p', {}), [path.resolve('/p', '.alfred/docs', 'work', 'plans'), path.resolve('/p', '.alfred/docs', 'plans')]);
});

test('planIdOf reads the brief\'s plan: line, reduces a path to its name and refuses a bad id', () =>
{
    assert.strictEqual(layout.planIdOf('build task 2\nplan: cart-checkout\nfiles: a.ts'), 'cart-checkout');
    assert.strictEqual(layout.planIdOf('plan: .alfred/docs/work/plans/cart-checkout.md'), 'cart-checkout');
    assert.strictEqual(layout.planIdOf('plan: C:\\repo\\.alfred\\docs\\work\\plans\\cart.md'), 'cart');
    assert.strictEqual(layout.planIdOf('plan:   v2.1_fix  '), 'v2.1_fix');
    assert.strictEqual(layout.planIdOf('build it'), undefined, 'no plan line');
    assert.strictEqual(layout.planIdOf('the plan: build it'), undefined, 'only a line OPENING with plan:');
    assert.strictEqual(layout.planIdOf('plan: ../plans/cart.md'), 'cart', 'a relative path is reduced to its name too');
    assert.strictEqual(layout.planIdOf('plan: .hidden'), null, 'a dot-led name is no id');
    assert.strictEqual(layout.planIdOf('plan: ..'), null, 'nor is a parent reference');
    assert.strictEqual(layout.planIdOf('plan: two words'), null, 'a space is no id');
    assert.strictEqual(layout.planIdOf(`plan: ${'a'.repeat(129)}`), null, 'past 128 chars');
    assert.strictEqual(layout.planIdOf('plan:'), null, 'an empty id');
    assert.strictEqual(layout.planIdOf(undefined), undefined);
});

test('approvalPath puts a plan\'s stamp in its own folder; approvalStamps lists the root one and every plan\'s', () =>
{
    const root = tmp();
    assert.strictEqual(layout.approvalPath(root, 'cart', {}), path.join(root, '.alfred', 'state', 'approvals', 'cart', 'APPROVAL'));
    assert.strictEqual(layout.approvalPath(root, undefined, {}), path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL'));
    assert.throws(() => layout.approvalPath(root, '../x', {}), /plan id/);
    assert.deepStrictEqual(layout.approvalStamps(root, {}), [], 'nothing stamped');
    put(layout.approvalPath(root, undefined, {}), 'AUTO - "x"\n');
    put(layout.approvalPath(root, 'cart', {}), 'APPROVED cart - "go"\n');
    put(layout.approvalPath(root, 'search', {}), 'APPROVED search - "go"\n');
    fs.mkdirSync(path.join(root, '.alfred', 'state', 'approvals', 'empty'), { recursive: true });
    put(path.join(root, '.alfred', 'state', 'approvals', 'COMMIT-GATE'), 'x');
    const listed = layout.approvalStamps(root, {}).map((f: string) => path.relative(path.join(root, '.alfred', 'state', 'approvals'), f).split(path.sep).join('/'));
    assert.deepStrictEqual(listed, ['APPROVAL', 'cart/APPROVAL', 'search/APPROVAL']);
    fs.rmSync(root, { recursive: true, force: true });
});

test('LAYOUT_MOVES is the spec\'s move map, frozen', () =>
{
    const froms = layout.LAYOUT_MOVES.map((m) => m.from).sort();
    assert.deepStrictEqual(froms, ['.branches', 'architecture', 'cross-project-tasks', 'diagnoses', 'docs-log.jsonl', 'flow', 'history', 'hook-blocks', 'loops', 'plans', 'quality/test-coverage', 'related-context', 'specs', 'test-coverage', 'tools-usage', 'tutorial', 'usage-report']);
    assert.ok(Object.isFrozen(layout.LAYOUT_MOVES));
    const by: Record<string, Readonly<LayoutMove> | undefined> = Object.fromEntries(layout.LAYOUT_MOVES.map((m) => [m.from, m]));
    assert.strictEqual(by.flow?.split, 'flow');
    assert.deepStrictEqual([by.history?.base, by.history?.to], ['data', 'state/history']);
    assert.deepStrictEqual([by['related-context']?.base, by['related-context']?.to], ['docs', 'work/cross-project-tasks']);
    // capture-quality (2026-10-29): both coverage homes go to quality/, the 2.8 row first so its doc wins, one frozen rename map
    const rename = { 'COVERAGE.md': 'COVERAGE-QUALITY.md', raw: 'coverage-raw' };
    for (const from of ['quality/test-coverage', 'test-coverage'])
    {
        assert.deepStrictEqual([by[from]?.base, by[from]?.to, by[from]?.rename], ['docs', 'quality', rename], from);
        assert.ok(Object.isFrozen(by[from]?.rename), `${from}: its rename map is frozen`);
    }
    const order = layout.LAYOUT_MOVES.map((m) => m.from);
    assert.strictEqual(order.indexOf('quality/test-coverage') + 1, order.indexOf('test-coverage'), 'the 2.8 row sits right before the older one');
    assert.strictEqual(by['.branches']?.removeIfEmpty, true);
    // the capture-awareness merge (2026-10-29): the map's row is lint 65's alone - docs.migrateArchitecture moves the folder
    assert.deepStrictEqual([by.architecture?.base, by.architecture?.to, by.architecture?.rename, by.architecture?.lintOnly], ['docs', 'awareness', layout.ARCH_RENAME, true]);
});

test('the module loads with nothing beside it', () =>
{
    const dir = tmp();
    fs.copyFileSync(LAYOUT, path.join(dir, 'layout.mts'));
    fs.copyFileSync(path.join(path.dirname(LAYOUT), 'workspace-file.mts'), path.join(dir, 'workspace-file.mts'));
    for (const part of fs.readdirSync(path.dirname(LAYOUT)).filter((name) => /^(layout|workspace-file)-.+\.mts$/.test(name))) fs.copyFileSync(path.join(path.dirname(LAYOUT), part), path.join(dir, part));
    const loaded = require(path.join(dir, 'layout.mts')) as typeof import('../stack/hooks/layout.mts');
    assert.strictEqual(typeof loaded.findState, 'function');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('LAYOUT_MOVES moves the old tutorial folder to explanations (item 6)', () =>
{
    assert.ok(layout.LAYOUT_MOVES.some((m) => m.from === 'tutorial' && m.base === 'docs' && m.to === 'explanations'));
});

// The run book's key (spec 2026-10-29 section 3): the new name wins, the old one is read only while it is alone.
test('runBookKey in its five states', () =>
{
    const states: [string[], string][] = [
        [['RUN-AND-DEBUG-AWARENESS'], 'RUN-AND-DEBUG-AWARENESS'],
        [['PROJECT-AWARENESS'], 'PROJECT-AWARENESS'],
        [['RUN-AND-DEBUG-AWARENESS', 'PROJECT-AWARENESS'], 'RUN-AND-DEBUG-AWARENESS'],
        [[], 'RUN-AND-DEBUG-AWARENESS'],
        [['PROJECT-INFO-AWARENESS'], 'RUN-AND-DEBUG-AWARENESS'],
    ];
    for (const [files, want] of states)
    {
        const dir = tmp();
        for (const f of files) put(path.join(dir, 'awareness', `${f}.md`));
        assert.strictEqual(layout.runBookKey(dir), want, `with ${files.join(' + ') || 'neither'}`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const docsPath = createRequire(import.meta.url).resolve(path.join(path.dirname(LAYOUT), 'docs-command.mts'));
    assert.ok(!createRequire(import.meta.url).cache[docsPath], 'layout.mts answers without loading the docs engine');
});

test('ARCH_RENAME is the map move, frozen', () =>
{
    assert.deepStrictEqual({ ...layout.ARCH_RENAME }, {
        'ARCHITECTURE.md': 'ARCHITECTURE-AWARENESS.md', 'ORIENTATION.md': 'ARCHITECTURE-ORIENTATION-AWARENESS.md',
        'BRANCH-DELTA.md': 'BRANCH-DELTA.md', references: 'references', history: 'history',
    });
    assert.ok(Object.isFrozen(layout.ARCH_RENAME));
});

test('planIdOf reads a plan folder with a trailing slash as its id (F1)', () =>
{
    assert.strictEqual(layout.planIdOf('plan: .alfred/docs/work/plans/csv/'), 'csv');
    assert.strictEqual(layout.planIdOf('plan: .alfred/docs/work/plans/csv//'), 'csv');
    assert.strictEqual(layout.planIdOf('plan: C:\\repo\\.alfred\\docs\\work\\plans\\csv\\'), 'csv');
    assert.strictEqual(layout.planIdOf('plan: .alfred/docs/work/plans/csv/csv.md'), 'csv');
    assert.strictEqual(layout.planIdOf('plan: /'), null, 'nothing left after the slashes');
});

test('planFolderId: the plan id rule plus the two refusals a folder needs', () =>
{
    for (const ok of ['csv', 'v2.1_fix', 'a'.repeat(128), 'console', 'com10']) assert.strictEqual(layout.planFolderId(ok), true, ok);
    for (const bad of ['con', 'NUL', 'com1', 'lpt9.md', 'aux.x.y', 'csv.', '.csv', 'a'.repeat(129), 'two words', '']) assert.strictEqual(layout.planFolderId(bad), false, bad);
    const handoff = fs.readFileSync(path.join(path.dirname(LAYOUT), 'handoff-command.mts'), 'utf8');
    assert.ok(handoff.includes('layout.PLAN_DEVICE.test('), 'handoff refuses a device name by PLAN_DEVICE');
});

test('planOf names the plan a path belongs to, by shape alone', () =>
{
    const folder = (dir: string, sep: string = '/') => ({ id: 'csv', shape: 'folder', dir, md: `${dir}${sep}csv.md` });
    assert.deepStrictEqual(layout.planOf('.alfred/docs/work/plans/csv/csv.md'), folder('.alfred/docs/work/plans/csv'));
    assert.deepStrictEqual(layout.planOf('/p/api/.alfred/docs/work/plans/csv/status.json'), folder('/p/api/.alfred/docs/work/plans/csv'));
    assert.deepStrictEqual(layout.planOf('/p/x/plans/csv/scoring.json'), folder('/p/x/plans/csv'));
    assert.deepStrictEqual(layout.planOf('/p/x/plans/csv/'), folder('/p/x/plans/csv'));
    assert.deepStrictEqual(layout.planOf('/p/x/plans/csv'), folder('/p/x/plans/csv'));
    assert.deepStrictEqual(layout.planOf('C:\\r\\plans\\csv\\status.json'), folder('C:\\r\\plans\\csv', '\\'));
    assert.deepStrictEqual(layout.planOf('/p/x/plans/old-export.md'), { id: 'old-export', shape: 'flat', dir: null, md: '/p/x/plans/old-export.md' });
    for (const none of ['/p/x/plans/csv/notes.md', '/p/x/plans/csv/sub/status.json', '/p/x/plans/csv/status.json.lock', '/p/x/plans/con/con.md', '/p/src/a.ts', '/p/x/plans/', '', undefined])
        assert.strictEqual(layout.planOf(none), null, String(none));
});

test('planFiles lists both shapes and skips what is no plan', () =>
{
    const root = tmp();
    const [work, legacy] = layout.planDirs(root, {});
    put(path.join(work, 'csv', 'csv.md'));
    put(path.join(work, 'csv', 'status.json'), '{}');
    put(path.join(work, 'old-export.md'));
    put(path.join(work, 'notes', 'readme.md'));            // a folder with no <id>/<id>.md
    put(path.join(work, 'bare'));                           // a file where a folder is expected
    fs.mkdirSync(path.join(work, 'dir', 'dir.md'), { recursive: true });   // a folder where the Markdown is expected
    put(path.join(work, 'con', 'con.md'));                  // a device name
    put(path.join(legacy, 'older.md'));
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(work, 'csv', 'status.json'), later, later);
    const got = layout.planFiles(root, {});
    assert.deepStrictEqual(got.map((p: { id: string, shape: string }) => [p.id, p.shape]), [['csv', 'folder'], ['old-export', 'flat'], ['older', 'flat']]);
    assert.deepStrictEqual([got[0]?.dir, got[0]?.md], [path.join(work, 'csv'), path.join(work, 'csv', 'csv.md')]);
    assert.strictEqual(got[0]?.mtimeMs, fs.statSync(path.join(work, 'csv', 'status.json')).mtimeMs, 'the newer of the two');
    assert.deepStrictEqual([got[1]?.dir, got[1]?.md], [null, path.join(work, 'old-export.md')]);
    assert.deepStrictEqual(layout.planFiles(path.join(root, 'absent'), {}), []);
    fs.rmSync(root, { recursive: true, force: true });
});

// trustedAdditionalDirs reads the account settings.json alone: a `~/` entry from home, a relative one from the project root.
test('trustedAdditionalDirs reads only the account file and resolves each entry', () =>
{
    const dir = tmp();
    try
    {
        const account = path.join(dir, 'acct');
        const root = path.join(dir, 'proj');
        const home = path.join(dir, 'home');
        put(path.join(account, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['~/notes', 'sib', ' ', 7] } }));
        put(path.join(root, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['/etc'] } }));
        assert.deepStrictEqual(layout.trustedAdditionalDirs(root, { env: { CLAUDE_CONFIG_DIR: account }, home }), [path.join(home, 'notes'), path.resolve(root, 'sib')]);
        put(path.join(account, 'settings.json'), `\uFEFF${JSON.stringify({ permissions: { additionalDirectories: ['~/notes'] } })}`);
        assert.deepStrictEqual(layout.trustedAdditionalDirs(root, { env: { CLAUDE_CONFIG_DIR: account }, home }), [path.join(home, 'notes')], 'a file saved with a byte order mark reads the same');
        put(path.join(account, 'settings.json'), JSON.stringify({ permissions: 'all' }));
        assert.deepStrictEqual(layout.trustedAdditionalDirs(root, { env: { CLAUDE_CONFIG_DIR: account }, home }), [], 'a permissions value that is no object grants nothing');
        assert.deepStrictEqual(layout.trustedAdditionalDirs(root, { env: { CLAUDE_CONFIG_DIR: path.join(dir, 'none') }, home }), [], 'no account file grants nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
