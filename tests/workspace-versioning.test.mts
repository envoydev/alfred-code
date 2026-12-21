// Workspace versioning, task 2: ALFRED_CODE_DOCS_VERSIONING reaches a joined child through the one variable loader, and
// only an `ignore env` line (D3) stops it - the join and W1 prunes never remove a child's own value of it.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as layoutModule from '../stack/hooks/layout.mts';
import * as workspaceModule from '../scripts/install/workspace.mts';
import * as stampModule from '../scripts/install/stamp-command.mts';
import * as variablesModule from '../scripts/install/variables.mts';
import * as selection from '../scripts/install/selection.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';
import { seedRun, POSIX_ONLY } from '../scripts/seed-sandbox.mts';

type Env = Record<string, string>;
type Log = (line: string) => void;
interface Values { values: Record<string, string | undefined> }
interface Ledger { env?: Record<string, Record<string, string> | undefined> }
interface NoticeInput
{
    scope?: string; before?: string | null; after?: string | null; value?: string; source?: string; seed?: string; ownLine?: string;
    ledgerRow?: string | undefined; answered?: boolean; chain?: string | undefined; said?: string[];
}
// The members of the plain-JavaScript modules this file calls, typed once where each is bound.
interface Layout
{
    MEMBER_NEVER: Iterable<string>;
    CHAIN_PRUNE_NEVER: Iterable<string>;
    variablesOf(dir: string, opts: { env: Env }): Values;
    readDotenv(file: string): Values | null;
}
interface Workspace
{
    chainValues(dir: string, opts: { env: Env }): Record<string, string>;
    pruneChained(dir: string, opts: { env: Env; log: Log; seeds?: boolean }): { own: string[]; dropped: string[] };
    keepOnLeave(dir: string, opts: { env: Env; log: Log }): { written: string[] };
    envPlan(input: unknown): { copies: string[]; seeds: string[] };
    chain(dir: string, opts: { env: Env }): { members: unknown };
    writeWorkspace(dir: string, edit: (model: unknown) => unknown, opts: { env: Env }): { ok: boolean };
    setParent(model: unknown, parent: string): unknown;
    addChild(model: unknown, child: string): unknown;
    pruneVersioningSeed(dir: string, opts: { env: Env; advice: { value: string; firm: boolean; noRepo: boolean }; answeredEnv: string[]; log: Log; write: boolean }): { dropped: boolean; kept: string };
    versioningNotices(dir: string, input: NoticeInput): string[];
    refreshBelow(opts: { projectRoot: string; env: Env; log: Log; retryMs?: number }): unknown;
    locate(dir: string): { lock: string };
}
interface Stamp
{
    markLine(file: string, key: string, value: string): void;
    readAnsweredEnv(file: string): string[];
    readLedger(file: string): Ledger | null;
    readToldTracked(file: string): string[];
    valueHash(value: string): string;
}
interface Variables
{
    read(...args: never[]): unknown;
    set(root: string, entries: string[], opts: { env: Env; log: Log }): { refused: string[] };
}
// What the file uses of copy.mts: its inferred `ruleAt` may answer undefined, but the `.claude` candidate always stands.
interface CopyModule { ruleAt(projectRoot: string, name: string): string }
interface Joined { root: string; child: string }
interface Look { own: string | undefined; read: string | undefined; row: string | undefined; answered: string[] }
interface ScenarioStep<Row>
{
    at?: string; act?: string; args?: string[]; env?: Env;
    before?: (work: string) => void;
    after?: (work: string) => Row | void;
}

const require = createRequire(import.meta.url);
const layout = layoutModule as unknown as Layout;
const ws = workspaceModule as unknown as Workspace;
const stampLib = stampModule as unknown as Stamp;
const variablesLib = variablesModule as unknown as Variables;
const { GENERATED_FILES } = selection;

const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-versioning-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ON = { CLAUDE_CONFIG_DIR: path.join(TMP, 'acct'), ALFRED_CODE_WORKSPACE: '1' };
const hashOf = stampLib.valueHash;

// A root and a joined child, as `workspace.js join` leaves them: the root lists the child, the child names its parent.
const joined = ({ root = `${KEY}=local\n`, child, childStamp = 'sha: x\nmanaged-env: \n', rootStamp = 'sha: x\nmanaged-env: \n' }: { root?: string | null; child?: string; childStamp?: string; rootStamp?: string } = {}): Joined =>
{
    const top = fs.mkdtempSync(path.join(TMP, 'j-'));
    const dirs = { root: path.join(top, 'ws'), child: path.join(top, 'ws', 'api') };
    for (const dir of Object.values(dirs))
    {
        fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
        fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    }
    execFileSync('git', ['init', '-q'], { cwd: dirs.child });
    fs.writeFileSync(path.join(dirs.root, '.claude', 'alfred-code.stamp'), rootStamp);
    fs.writeFileSync(path.join(dirs.child, '.claude', 'alfred-code.stamp'), childStamp);
    putWorkspace(dirs.root, { children: ['api'] });
    putWorkspace(dirs.child, { parent: '..' });
    if (root !== null) fs.writeFileSync(path.join(dirs.root, '.alfred', '.variables'), root);
    if (child !== undefined) fs.writeFileSync(path.join(dirs.child, '.alfred', '.variables'), child);
    return { root: fs.realpathSync.native(dirs.root), child: fs.realpathSync.native(dirs.child) };
};
// The held file's text, whichever name holds it (a planted .variables, or the variables.json a run wrote).
const varsText = (dir: string) => fs.readFileSync(heldFile(path.join(dir, '.alfred')), 'utf8');

test('a child reads the root\'s versioning through the loader', () =>
{
    const at = joined();
    assert.strictEqual(layout.variablesOf(at.child, { env: {} }).values[KEY], 'local');
});

test('the layout sets: only the switch is never taken from a member, and the key is never pruned', () =>
{
    assert.deepStrictEqual([...layout.MEMBER_NEVER], ['ALFRED_CODE_WORKSPACE']);
    assert.deepStrictEqual([...layout.CHAIN_PRUNE_NEVER], [KEY]);
});

test('chainValues hands the key on, and never the switch the root holds', () =>
{
    const at = joined({ root: `${KEY}=local\nALFRED_CODE_WORKSPACE=1\n` });
    assert.deepStrictEqual(ws.chainValues(at.child, { env: ON }), { [KEY]: 'local' });
});

test('W1 keeps a typed local equal to the root\'s', () =>
{
    const at = joined({ child: `${KEY}=local\n` });
    const got = ws.pruneChained(at.child, { env: ON, log: () => {} });
    assert.ok(got.own.includes(KEY), JSON.stringify(got));
    assert.ok(!got.dropped.includes(KEY));
    assert.strictEqual(varsText(at.child), `${KEY}=local\n`);
});

test('a join keeps an answered git', () =>
{
    const stamp = `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('git')}\n`;
    const at = joined({ child: `${KEY}=git\n`, childStamp: stamp });
    const got = ws.pruneChained(at.child, { env: ON, log: () => {}, seeds: true });
    assert.ok(got.own.includes(KEY), JSON.stringify(got));
    assert.ok(!got.dropped.includes(KEY));
    assert.strictEqual(varsText(at.child), `${KEY}=git\n`);
    assert.strictEqual(stampLib.readLedger(path.join(at.child, '.claude', 'alfred-code.stamp'))?.env?.[layoutModule.VARIABLES_LEDGER]?.[KEY], hashOf('git'), 'its ledger row stays');
});

test('envPlan never copies or seeds the key', () =>
{
    const planFor = (stampText: string, settings: Env) =>
    {
        const at = joined({ childStamp: stampText });
        fs.writeFileSync(path.join(at.child, '.claude', 'settings.json'), JSON.stringify({ env: settings }));
        const ledger = stampLib.readLedger(path.join(at.child, '.claude', 'alfred-code.stamp'));
        return ws.envPlan({ workspace: { on: true, members: ws.chain(at.child, { env: ON }).members, ignores: [] }, args: { action: 'update', scope: 'project' },
            projectRoot: at.child, env: ON, claudeDir: path.join(at.child, '.claude'), ledger });
    };
    const rows = `settings.json:${KEY}=${hashOf('local')},settings.json:ALFRED_CODE_HISTORY=${hashOf('5')}`;
    const copies = planFor(`sha: x\nmanaged-env: ${rows}\nown-env: \n`, { [KEY]: 'local' });
    assert.ok(!copies.copies.includes(KEY) && !copies.seeds.includes(KEY), JSON.stringify(copies));
    const seeded = planFor(`sha: x\nmanaged-env: settings.json:${KEY}=${hashOf('git')}\njoin-prune: settings\n`, { [KEY]: 'git' });
    assert.ok(!seeded.copies.includes(KEY) && !seeded.seeds.includes(KEY), JSON.stringify(seeded));
});

test('ignore env stops it', () =>
{
    const at = joined();
    putWorkspace(at.child, { parent: '..', ignore: { env: [KEY] } });
    assert.strictEqual(layout.variablesOf(at.child, { env: {} }).values[KEY], undefined);
    assert.ok(!Object.hasOwn(ws.chainValues(at.child, { env: ON }), KEY));
});

test('keepOnLeave writes the inherited value and its ledger row', () =>
{
    const at = joined({ rootStamp: `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('local')}\n` });
    execFileSync('git', ['init', '-q'], { cwd: at.root });
    const got = ws.keepOnLeave(at.child, { env: ON, log: () => {} });
    assert.ok(got.written.includes(KEY), JSON.stringify(got));
    assert.strictEqual(heldValues(path.join(at.child, '.alfred'))[KEY], 'local');
    assert.strictEqual(stampLib.readLedger(path.join(at.child, '.claude', 'alfred-code.stamp'))?.env?.[layoutModule.VARIABLES_LEDGER]?.[KEY], hashOf('local'), 'the seed keeps its ledger row');
});

// P3 (parked fixes): A1's rule holds on the way out too - a plain folder's stale stack seed is no chosen value to copy.
test('keepOnLeave copies no stale stack seed of a root outside any git repository, and still copies a chosen value', () =>
{
    const seed = joined({ rootStamp: `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('local')}\n` });
    const dropped = ws.keepOnLeave(seed.child, { env: ON, log: () => {} });
    assert.ok(!dropped.written.includes(KEY), JSON.stringify(dropped));
    assert.ok(!Object.hasOwn(heldValues(path.join(seed.child, '.alfred')), KEY), 'no stale seed was copied');
    const chosen = joined({ rootStamp: `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('local')}\nanswered-env: ${KEY}\n` });
    assert.ok(ws.keepOnLeave(chosen.child, { env: ON, log: () => {} }).written.includes(KEY), 'a value the root chose is kept');
});

// --- Task 5: the installer's seeds, the answers it records and the one remover (D3, D3b) ------------------------------
// Each case runs the installer from this tree in a sandbox: `ws` is a plain folder (no repository, so its own docs
// versioning is `local`), `ws/api` a git repository. A step is { at, act, args, before(work), after(work) }.
const SOURCE = path.join(import.meta.dirname, '..');
const SEED = path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js');
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
const SELECTION = 'rule alfred-docs-root\nrule alfred-git\n';
const API = 'api';

function scenario<Row = Look>(steps: ScenarioStep<Row>[]): ReturnType<typeof seedRun<null, Row>>
{
    return seedRun(steps.map((s) => s.act || 'install'), '', {
        plugins: PLUGINS, source: SOURCE, seed: SEED,
        cwds: steps.map((s) => path.join('ws', s.at || '')),
        env: steps.map((s) => ({ ALFRED_CODE_WORKSPACE: '1', ...(s.env || {}) })),
        args: steps.map((s, i) => (repo, work) =>
        {
            if (s.before) s.before(work);
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, SELECTION);
            // The root's first install chooses `local` (a plain-folder root seeds none, and only a chosen value chains).
            const chosen = i === 0 && !s.at && !s.act && !s.args ? ['--docs-versioning', 'local'] : [];
            return [...(s.act === 'update' ? ['--installed-only'] : []), '--selection', sel, ...chosen, ...(s.args || [])];
        }),
        prepare: (repo, work) =>
        {
            fs.mkdirSync(path.join(work, 'ws', API), { recursive: true });
            execFileSync('git', ['init', '-q', path.join(work, 'ws', API)]);
        },
        each: (repo, i) =>
        {
            const step = steps[i];
            return (step?.after ? step.after(path.dirname(repo)) : null) as Row;
        },
    });
}
const acct = (work: string) => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
const rootAt = (work: string) => path.join(work, 'ws');
const childAt = (work: string) => path.join(work, 'ws', API);
const stampAt = (dir: string) => path.join(dir, '.claude', 'alfred-code.stamp');
const join = (work: string) =>
{
    assert.ok(ws.writeWorkspace(childAt(work), (m) => ws.setParent(m, '..'), { env: acct(work) }).ok);
    assert.ok(ws.writeWorkspace(rootAt(work), (m) => ws.addChild(m, API), { env: acct(work) }).ok);
};
const setRoot = (work: string, value: string) => assert.deepStrictEqual(variablesLib.set(rootAt(work), [`${KEY}=${value}`], { env: acct(work), log: () => {} }).refused, []);
const look = (work: string): Look => ({
    own: heldValues(path.join(childAt(work), '.alfred'))[KEY],
    read: layout.variablesOf(childAt(work), { env: acct(work) }).values[KEY],
    row: (((stampLib.readLedger(stampAt(childAt(work))) || {}).env || {})[layoutModule.VARIABLES_LEDGER] || {})[KEY],
    answered: stampLib.readAnsweredEnv(stampAt(childAt(work))),
});

test('a fresh child under a local root gets no versioning line', POSIX_ONLY, () =>
{
    const r = scenario([{ after: join }, { at: API, after: look }]);
    assert.deepStrictEqual(r.steps[1], { own: undefined, read: 'local', row: undefined, answered: [] }, r.outs[1]);
    assert.ok(r.outs[1] !== undefined);
    assert.doesNotMatch(r.outs[1], /ALFRED_CODE_DOCS_VERSIONING seeded/);
});

// An older child: it installed on its own and seeded `git`, then joined a root that answers `local`.
const olderChild = (extra = {}) => [{}, { at: API, after: look }, { at: API, act: 'update', before: join, ...extra }];

test('an older child\'s git seed leaves', POSIX_ONLY, () =>
{
    const r = scenario([...olderChild({ after: look })]);
    assert.deepStrictEqual(r.steps[1], { own: 'git', read: 'git', row: hashOf('git'), answered: [] }, 'the standalone install seeded git');
    assert.deepStrictEqual(r.steps[2], { own: undefined, read: 'local', row: undefined, answered: [] }, r.outs[2]);
});

test('an older child\'s git seed leaves after the stamp and the same run already wrote the local shape', POSIX_ONLY, () =>
{
    const shape = (work: string) => ({ ...look(work), ignore: fs.readFileSync(path.join(childAt(work), '.alfred', '.gitignore'), 'utf8') });
    const r = scenario([{}, { at: API, after: shape }, { at: API, act: 'update', before: join, after: shape }]);
    assert.ok(r.steps[1] !== undefined && r.steps[2] !== undefined && r.outs[2] !== undefined);
    assert.strictEqual(r.steps[2].row, undefined, 'the stamp the run wrote holds no row for the removed line');
    const { markerOf } = require('../scripts/install/versioning/notices.mts') as typeof import('../scripts/install/versioning/notices.mts');
    assert.deepStrictEqual([markerOf(r.steps[1].ignore), markerOf(r.steps[2].ignore)], ['git', 'local'], 'the .gitignore follows the workspace\'s local');
    assert.match(r.outs[2], /workspace: .*ALFRED_CODE_DOCS_VERSIONING.*removed/);
});

test('an older child\'s git seed stays while its settings.json holds a versioning value', POSIX_ONLY, () =>
{
    const hold = (work: string) => fs.writeFileSync(path.join(childAt(work), '.claude', 'settings.json'), JSON.stringify({ env: { [KEY]: 'local' } }));
    const r = scenario([{}, { at: API, after: look }, { at: API, act: 'update', before: (work: string) => { hold(work); join(work); }, after: look }]);
    assert.deepStrictEqual(r.steps[2], { own: 'git', read: 'git', row: hashOf('git'), answered: [] }, r.outs[2]);
    assert.ok(r.outs[2] !== undefined);
    assert.match(r.outs[2], /workspace: ALFRED_CODE_DOCS_VERSIONING 'git' stays in \.alfred\/variables\.json: settings\.json holds a value for it/, r.outs[2]);
});

test('--docs-versioning git stays after a second run', POSIX_ONLY, () =>
{
    const r = scenario([{ after: join }, { at: API, args: ['--docs-versioning', 'git'], after: look }, { at: API, act: 'update', after: look }]);
    for (const step of [1, 2]) assert.deepStrictEqual(r.steps[step], { own: 'git', read: 'git', row: hashOf('git'), answered: [KEY] }, `step ${step}\n${r.outs[step]}`);
});

test('a firm local child under a git root is seeded local', POSIX_ONLY, () =>
{
    const r = scenario([{ after: (work: string) => { join(work); setRoot(work, 'git'); } }, { at: API, args: ['--scope', 'local'], after: look }]);
    assert.deepStrictEqual(r.steps[1], { own: 'local', read: 'local', row: hashOf('local'), answered: [] }, r.outs[1]);
});

test('a firm seed equal to the chain is not written', POSIX_ONLY, () =>
{
    const r = scenario([{ after: join }, { at: API, args: ['--scope', 'local'], after: look }]);
    assert.deepStrictEqual(r.steps[1], { own: undefined, read: 'local', row: undefined, answered: [] }, r.outs[1]);
});

// A child that installed at local scope on its own (it seeded `local`), joins a root and moves to project scope.
const leavingLocal = (rootValue?: string) => scenario([{ after: (work: string) => { if (rootValue) setRoot(work, rootValue); } },
    { at: API, args: ['--scope', 'local'], after: look },
    { at: API, act: 'update', args: ['--scope', 'project'], before: join, after: look }]);

test('a child leaving local scope under a local root is not reseeded git', POSIX_ONLY, () =>
{
    const r = leavingLocal();
    assert.ok(r.steps[1] !== undefined);
    assert.strictEqual(r.steps[1].own, 'local', 'the local install seeded local');
    assert.deepStrictEqual(r.steps[2], { own: undefined, read: 'local', row: undefined, answered: [] }, r.outs[2]);
});

test('a garbage chain value neither skips the reseed nor ranks', POSIX_ONLY, () =>
{
    const r = leavingLocal('bogus');
    assert.ok(r.steps[2] !== undefined);
    assert.strictEqual(r.steps[2].own, 'git', `the reseed ran:\n${r.outs[2]}`);
});

// An older child whose hand-set docs root `docs-ext` is kept out of git: the update that moves it carries `local`.
const olderDocsRoot = (work: string) =>
{
    const child = childAt(work);
    const settings = path.join(child, '.claude', 'settings.json');
    const { ruleAt } = require('../scripts/install/copy.mts') as CopyModule;
    const rule = ruleAt(child, 'alfred-docs-root');
    fs.writeFileSync(path.join(child, '.gitignore'), '/docs-ext/\n');
    fs.writeFileSync(settings, JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs-ext' } }, null, 2));
    fs.writeFileSync(stampAt(child), fs.readFileSync(stampAt(child), 'utf8').replace(/^managed-env: ?(.*)$/m, (_, rest) => `managed-env: ${rest ? `${rest},` : ''}settings.json:ALFRED_CODE_DOCS_PATH=${hashOf('docs-ext')}`));
    fs.writeFileSync(rule, fs.readFileSync(rule, 'utf8').replace(/This install's root: `[^`]*`/, 'This install\'s root: `docs-ext`'));
    fs.rmSync(path.join(child, '.alfred', 'docs'), { recursive: true, force: true });
    for (const rel of ['architecture/ARCHITECTURE.md', 'ORIENTATION.md'])
    {
        fs.mkdirSync(path.dirname(path.join(child, 'docs-ext', rel)), { recursive: true });
        fs.writeFileSync(path.join(child, 'docs-ext', rel), '# x\n');
    }
};

test('a carried local is recorded and stays', POSIX_ONLY, () =>
{
    const r = scenario([{ after: (work: string) => setRoot(work, 'git') }, { at: API, after: olderDocsRoot },
        { at: API, act: 'update', before: join, args: ['--docs-root-move', 'move'], after: look }, { at: API, act: 'update', after: look }]);
    assert.ok(r.outs[2] !== undefined);
    assert.match(r.outs[2], /the old root was kept out of git/, r.outs[2]);
    for (const step of [2, 3]) assert.deepStrictEqual(r.steps[step], { own: 'local', read: 'local', row: hashOf('local'), answered: [KEY] }, `step ${step}\n${r.outs[step]}`);
});

const cli = (work: string, ...args: string[]) => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), 'set', '--root', childAt(work), ...args],
    { env: { ...process.env, ...acct(work) }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('variables.js set records the answer', POSIX_ONLY, () =>
{
    const r = scenario([{ after: join }, { at: API, after: (work: string) =>
    {
        const file = stampAt(childAt(work));
        stampLib.markLine(file, 'answered-env', 'ALFRED_CODE_HISTORY');
        // This test is about the answer record in the stamp, not the D9 gate: the child's docs root is git-ignored here, so the
        // set takes the gate's 'set git anyway' route (the gate itself is tested in variables-docs-versioning).
        cli(work, '--anyway', `${KEY}=git`);
        const recorded = stampLib.readAnsweredEnv(file);
        cli(work, '--anyway', `${KEY}=git`);
        const again = stampLib.readAnsweredEnv(file);
        cli(work, 'ALFRED_CODE_HISTORY=5');
        const other = stampLib.readAnsweredEnv(file);
        cli(work, `${KEY}=`);
        return { recorded, again, other, removed: stampLib.readAnsweredEnv(file) };
    } }]);
    assert.deepStrictEqual(r.steps[1], { recorded: ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HISTORY'], again: ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HISTORY'],
        other: ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HISTORY'], removed: ['ALFRED_CODE_HISTORY'] });
    const bare = fs.mkdtempSync(path.join(TMP, 'bare-'));
    fs.mkdirSync(path.join(bare, '.claude'));
    execFileSync('git', ['init', '-q'], { cwd: bare });
    execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), 'set', '--root', bare, `${KEY}=git`], { env: { ...process.env, ...ON }, stdio: 'ignore' });
    assert.deepStrictEqual(fs.readdirSync(path.join(bare, '.claude')), [], 'no stamp, nothing written to one');
});

test('variables.js set with a read-only stamp still writes the value and prints one !! line', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const bare = fs.mkdtempSync(path.join(TMP, 'ro-'));
    fs.mkdirSync(path.join(bare, '.claude'));
    execFileSync('git', ['init', '-q'], { cwd: bare });
    const stamp = path.join(bare, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stamp, 'sha: x\nmanaged-env: \n');
    fs.chmodSync(stamp, 0o444);
    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), 'set', '--root', bare, `${KEY}=git`], { env: { ...process.env, ...ON }, encoding: 'utf8' });
    assert.strictEqual(run.status, 0, run.stderr);
    assert.match(run.stderr, /^!! \.claude\/alfred-code\.stamp could not be written \(EACCES\)/m);
    assert.deepStrictEqual(heldValues(path.join(bare, '.alfred')), { [KEY]: 'git' });
    assert.deepStrictEqual(stampLib.readAnsweredEnv(stamp), []);
});

test('the remover whose write finds an unreadable file says it cannot be read, not that it could not be written', () =>
{
    const plain = fs.mkdtempSync(path.join(TMP, 'unreadable-'));
    fs.mkdirSync(path.join(plain, '.claude'));
    fs.mkdirSync(path.join(plain, '.alfred'));
    fs.writeFileSync(path.join(plain, '.claude', 'alfred-code.stamp'), `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('local')}\n`);
    fs.writeFileSync(path.join(plain, '.alfred', '.variables'), `${KEY}=local\n`);
    const call = (why: string): string[] =>
    {
        const appended = `\n;write = () => ({ changed: false, why: ${JSON.stringify(why)} });\n`;
        const script = path.join(TMP, `unreadable-stand-in-${why}.mjs`);
        fs.writeFileSync(script, `import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, nextLoad) { const r = nextLoad(url, context); return url.endsWith('/scripts/install/variables.mts') ? { ...r, source: String(r.source) + ${JSON.stringify(appended)} } : r; } });\nconst ws = await import(process.argv[2]);\nconst lines = [];\nws.pruneVersioningSeed(process.argv[3], { env: JSON.parse(process.argv[4]), advice: { value: 'local', firm: true, noRepo: true }, answeredEnv: [], log: (l) => lines.push(l), write: true });\nconsole.log(JSON.stringify(lines));\n`);
        return JSON.parse(execFileSync(process.execPath, [script, pathToFileURL(path.join(import.meta.dirname, '..', 'scripts', 'install', 'workspace.mts')).href, plain, JSON.stringify(ON)], { encoding: 'utf8' })) as string[];
    };
    assert.deepStrictEqual(call('unreadable'), [`!! workspace: .alfred/.variables cannot be read - ${KEY} stays`]);
    assert.deepStrictEqual(call('locked'), [`!! workspace: .alfred/.variables could not be written (locked) - ${KEY} stays`], 'another reason keeps its wording');
});

test('the remover that may not write names the true cause, never "git tracks the file", outside a repository', () =>
{
    const plain = fs.mkdtempSync(path.join(TMP, 'noway-'));
    fs.mkdirSync(path.join(plain, '.claude'));
    fs.mkdirSync(path.join(plain, '.alfred'));
    fs.writeFileSync(path.join(plain, '.claude', 'alfred-code.stamp'), `sha: x\nmanaged-env: .variables:${KEY}=${hashOf('local')}\n`);
    fs.writeFileSync(path.join(plain, '.alfred', '.variables'), `${KEY}=local\n`);
    const lines: string[] = [];
    const got = ws.pruneVersioningSeed(plain, { env: ON, advice: { value: 'local', firm: true, noRepo: true }, answeredEnv: [], log: (l) => lines.push(l), write: false });
    assert.deepStrictEqual([got.dropped, got.kept], [false, 'local']);
    assert.strictEqual(lines.length, 1, lines.join('\n'));
    assert.ok(lines[0] !== undefined);
    assert.match(lines[0], /this folder is no git repository - this run does not write that file, so it leaves it as it is/);
    assert.doesNotMatch(lines[0], /git tracks/);
});

test('local scope names the seed and removes nothing', POSIX_ONLY, () =>
{
    const tracked = (work: string) =>
    {
        execFileSync('git', ['add', '-f', path.relative(childAt(work), heldFile(path.join(childAt(work), '.alfred'))).split(path.sep).join('/')], { cwd: childAt(work) });
        join(work);
    };
    const r = scenario([{}, { at: API, args: ['--scope', 'local'], after: look }, { at: API, act: 'update', before: tracked, after: look }]);
    assert.ok(r.steps[1] !== undefined && r.outs[2] !== undefined);
    assert.strictEqual(r.steps[1].own, 'local', 'the local install seeded local');
    assert.deepStrictEqual(r.steps[2], r.steps[1], r.outs[2]);
    assert.match(r.outs[2], /workspace: ALFRED_CODE_DOCS_VERSIONING 'local' in \.alfred\/variables\.json is the stack's seed .* leaves it as it is/, r.outs[2]);
});

// ------------------------------------------------------------------ task 7: the notices (D6b, D7)

const TRACKED_HEAD = (value: string | null) => `# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=${value})\n/*\n!/.gitignore\n`;
const CHAINED_LINE = 'docs versioning local comes from the workspace and changed .alfred/.gitignore, which git tracks - teammates without the workspace read git; set ALFRED_CODE_DOCS_VERSIONING here to share it';
const PULLED_LINE = 'docs versioning git in .variables came from another machine and outranks the workspace\'s local - remove the entry to inherit, or keep it to share git';

// A child whose `.alfred/.gitignore` holds `before` and is tracked (or not) by git.
const trackedChild = ({ tracked = true, before = TRACKED_HEAD('git') } = {}) =>
{
    const at = joined();
    fs.writeFileSync(path.join(at.child, '.alfred', '.gitignore'), before);
    if (tracked) execFileSync('git', ['add', '-f', '.alfred/.gitignore'], { cwd: at.child });
    return at;
};
const chainedInput = (over: NoticeInput = {}): NoticeInput => ({ scope: 'project', before: TRACKED_HEAD('git'), after: TRACKED_HEAD('local'), value: 'local', source: 'chain', seed: 'git', chain: 'local', said: [], ...over });

test('a project-scope child whose tracked .alfred/.gitignore changes says D6b\'s line once', () =>
{
    const at = trackedChild();
    const said: string[] = [];
    assert.deepStrictEqual(ws.versioningNotices(at.child, chainedInput({ said })), [CHAINED_LINE]);
    assert.deepStrictEqual(said, ['versioning:local'], 'the value is recorded for the stamp');
    assert.deepStrictEqual(ws.versioningNotices(at.child, chainedInput({ said })), [], 'said once per value');
    const other = trackedChild();
    assert.deepStrictEqual(ws.versioningNotices(other.child, chainedInput({ scope: 'user' })), [CHAINED_LINE], 'user scope shares the file too');
});

test('a tracked .alfred/.gitignore that did not change because of the inherited value says nothing', () =>
{
    const at = trackedChild();
    const quiet = (over: NoticeInput) => ws.versioningNotices(at.child, chainedInput(over));
    assert.deepStrictEqual(quiet({ before: TRACKED_HEAD('local') }), [], 'the marker was already the value');
    assert.deepStrictEqual(quiet({ after: TRACKED_HEAD('git') }), [], 'the text holds another marker');
    assert.deepStrictEqual(quiet({ source: 'own' }), [], 'the value is the project\'s own');
    assert.deepStrictEqual(quiet({ before: null, after: null }), [], 'no file');
    const untracked = trackedChild({ tracked: false });
    assert.deepStrictEqual(ws.versioningNotices(untracked.child, chainedInput()), [], 'git does not track the file');
});

test('a local-scope child says nothing', () =>
{
    const at = trackedChild();
    assert.deepStrictEqual(ws.versioningNotices(at.child, chainedInput({ scope: 'local' })), []);
});

test('a line with no ledger row says the pulled-seed line once, removes nothing', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const before = varsText(at.child);
    const said: string[] = [];
    const input: NoticeInput = { scope: 'project', before: null, after: null, value: 'git', source: 'own', seed: 'git', ownLine: 'git', ledgerRow: undefined, answered: false, chain: 'local', said };
    assert.deepStrictEqual(ws.versioningNotices(at.child, input), [PULLED_LINE]);
    assert.deepStrictEqual(said, ['versioning-pulled:git']);
    assert.deepStrictEqual(ws.versioningNotices(at.child, input), [], 'said once per value');
    assert.strictEqual(varsText(at.child), before, 'the line stays');
    const variants: [string, NoticeInput][] = [['a ledger row', { ledgerRow: hashOf('git') }], ['an answer', { answered: true }], ['the chain\'s own value', { chain: 'git' }], ['no chain', { chain: undefined }]];
    for (const [why, over] of variants)
        assert.deepStrictEqual(ws.versioningNotices(at.child, { ...input, said: [], ...over }), [], why);
});

test('a line with no ledger row in a held variables.json says the pulled-seed line naming variables.json, once, and removes nothing', () =>
{
    const at = joined();
    const file = path.join(at.child, '.alfred', 'variables.json');
    fs.writeFileSync(file, `${JSON.stringify({ [layoutModule.jsonNameOf(KEY)]: 'git' }, null, 2)}\n`);
    const before = fs.readFileSync(file, 'utf8');
    const said: string[] = [];
    const input: NoticeInput = { scope: 'project', before: null, after: null, value: 'git', source: 'own', seed: 'git', ownLine: 'git', ledgerRow: undefined, answered: false, chain: 'local', said };
    assert.deepStrictEqual(ws.versioningNotices(at.child, input), [PULLED_LINE.replace('in .variables', 'in variables.json')]);
    assert.deepStrictEqual(said, ['versioning-pulled:git']);
    assert.deepStrictEqual(ws.versioningNotices(at.child, input), [], 'said once per value');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'the entry stays');
});

const lagging = (marker: string | null, { text }: { text?: string } = {}) =>
{
    const at = joined();
    if (text !== undefined || marker) fs.writeFileSync(path.join(at.child, '.alfred', '.gitignore'), text !== undefined ? text : TRACKED_HEAD(marker));
    const lines: string[] = [];
    ws.refreshBelow({ projectRoot: at.root, env: ON, log: (l) => lines.push(l) });
    return lines.filter((l) => /reads versioning/.test(l));
};

test('refreshBelow names a child whose marker differs', () =>
{
    assert.deepStrictEqual(lagging('git'), ['workspace: api reads versioning local from here - its .gitignore files follow at its next update']);
});

test('refreshBelow names none when current, for the .branches line alone, or with no marker', () =>
{
    assert.deepStrictEqual(lagging('local'), [], 'current');
    assert.deepStrictEqual(lagging(null, { text: `${TRACKED_HEAD('local')}/.alfred/docs/.branches/\n` }), [], 'the .branches line alone');
    assert.deepStrictEqual(lagging(null, { text: '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n*\n' }), [], 'no marker');
    assert.deepStrictEqual(lagging(null), [], 'no file');
});

test('refreshBelow writes nothing in the child and names none whose own line is its answer', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const file = path.join(at.child, '.alfred', '.gitignore');
    fs.writeFileSync(file, TRACKED_HEAD('git'));
    const lines: string[] = [];
    ws.refreshBelow({ projectRoot: at.root, env: ON, log: (l) => lines.push(l) });
    assert.ok(!lines.some((l) => /reads versioning/.test(l)), 'the child\'s own git is its answer, not the root\'s local');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), TRACKED_HEAD('git'));
    assert.strictEqual(varsText(at.child), `${KEY}=git\n`);
});

test('a project-scope child run says D6b\'s line when the inherited value changes its tracked file, and records it', POSIX_ONLY, () =>
{
    const track = (work: string) =>
    {
        fs.mkdirSync(path.join(childAt(work), '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(childAt(work), '.alfred', '.gitignore'), `${TRACKED_HEAD('git').split('\n')[0]}\n/*\n!/.gitignore\n!/.variables\n!/docs/\n`);
        execFileSync('git', ['add', '-f', '.alfred/.gitignore'], { cwd: childAt(work) });
        join(work);
    };
    const told = (work: string) => stampLib.readToldTracked(stampAt(childAt(work)));
    const r = scenario([{}, { at: API, args: ['--scope', 'project'], before: track, after: told }, { at: API, act: 'update', after: told }]);
    assert.ok(r.outs[1] !== undefined && r.outs[2] !== undefined);
    assert.ok(r.outs[1].includes(CHAINED_LINE), r.outs[1]);
    assert.deepStrictEqual(r.steps[1], ['versioning:local']);
    assert.ok(!r.outs[2].includes(CHAINED_LINE), r.outs[2]);
    assert.deepStrictEqual(r.steps[2], ['versioning:local'], 'the record stays');
});

test('a pulled versioning line says D6b\'s second line once and stays', POSIX_ONLY, () =>
{
    const pull = (work: string) =>
    {
        fs.mkdirSync(path.join(childAt(work), '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(childAt(work), '.alfred', '.variables'), `${KEY}=git\n`);
        join(work);
    };
    const told = (work: string) => ({ told: stampLib.readToldTracked(stampAt(childAt(work))), line: look(work).own });
    const r = scenario([{}, { at: API, args: ['--scope', 'project'], before: pull, after: told }, { at: API, act: 'update', after: told }]);
    assert.ok(r.outs[1] !== undefined && r.outs[2] !== undefined);
    // The planted old-state .variables is converted before the notices, so the line names the file the value is in now.
    assert.ok(r.outs[1].includes(PULLED_LINE.replace('in .variables', 'in variables.json')), r.outs[1]);
    assert.deepStrictEqual(r.steps[1], { told: ['versioning-pulled:git'], line: 'git' });
    assert.ok(!r.outs[2].includes(PULLED_LINE.replace('in .variables', 'in variables.json')), r.outs[2]);
    assert.deepStrictEqual(r.steps[2], r.steps[1], 'the line and the record stay');
});

test('refreshBelow names no lag for a child it skips: no ledger, or a held lock', () =>
{
    const run = (at: Joined) =>
    {
        const lines: string[] = [];
        ws.refreshBelow({ projectRoot: at.root, env: ON, log: (l) => lines.push(l), retryMs: 1 });
        return lines;
    };
    const noLedger = joined({ childStamp: 'sha: x\n' });
    fs.writeFileSync(path.join(noLedger.child, '.alfred', '.gitignore'), TRACKED_HEAD('git'));
    const skipped = run(noLedger);
    assert.ok(skipped.some((l) => /holds no ledger/.test(l)), skipped.join('\n'));
    assert.ok(!skipped.some((l) => /reads versioning/.test(l)), 'no ledger: the child\'s own run decides');
    const locked = joined();
    fs.mkdirSync(path.join(locked.root, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(locked.root, '.claude', 'rules', `${[...GENERATED_FILES][0]}.md`), '# generated\n');
    fs.writeFileSync(path.join(locked.child, '.alfred', '.gitignore'), TRACKED_HEAD('git'));
    fs.writeFileSync(ws.locate(locked.child).lock, '');
    const held = run(locked);
    assert.ok(held.some((l) => /is locked/.test(l)), held.join('\n'));
    assert.ok(!held.some((l) => /reads versioning/.test(l)), 'locked: skipped');
});

// An ES module's exports cannot be replaced from outside: a load hook appends the stand-in to the module's own source, so
// its importers and its own calls all see it. The call runs in a child that registers the hook before it loads the library.
const refreshBelowWithStandIn = (root: string, appended: string): string[] =>
{
    const script = path.join(TMP, 'refresh-below-stand-in.mjs');
    fs.writeFileSync(script, `import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, nextLoad) { const r = nextLoad(url, context); return url.endsWith('/scripts/install/versioning/effects.mts') ? { ...r, source: String(r.source) + ${JSON.stringify(appended)} } : r; } });\nconst ws = await import(process.argv[2]);\nconst lines = [];\nws.refreshBelow({ projectRoot: process.argv[3], env: JSON.parse(process.argv[4]), log: (l) => lines.push(l) });\nconsole.log(JSON.stringify(lines));\n`);
    return JSON.parse(execFileSync(process.execPath, [script, pathToFileURL(path.join(import.meta.dirname, '..', 'scripts', 'install', 'workspace.mts')).href, root, JSON.stringify(ON)], { encoding: 'utf8' })) as string[];
};

test('refreshBelow names a failed versioning read and goes on', () =>
{
    const at = joined();
    fs.writeFileSync(path.join(at.child, '.alfred', '.gitignore'), TRACKED_HEAD('git'));
    const lines = refreshBelowWithStandIn(at.root, `\n;effectiveVersioning = () => { throw new Error('boom'); };\n`);
    assert.ok(lines.some((l) => /!! workspace: api - its versioning could not be read \(boom\)/.test(l)), lines.join('\n'));
});

test('ownVersioningLine throws a defect instead of hiding it', () =>
{
    const effects = require('../scripts/install/versioning/effects.mts') as typeof import('../scripts/install/versioning/effects.mts');
    assert.throws(() => effects.ownVersioningLine({ projectRoot: joined().child, dataRoot: '.alfred', readVariables: () => { throw new Error('boom'); } }), /boom/);
});

// P6 (parked fixes): a run whose advice read failed has no firm mark, so the remover would judge the seed on a guess; it waits.
test('a linked child whose advice read failed keeps its stack seed this run and says so', POSIX_ONLY, () =>
{
    const spy = path.join(TMP, 'advice-fail.mjs');
    // An ES module's exports cannot be replaced from outside: a load hook appends the stand-in to the module's own source.
    const appended = `\n;docsVersioningAdvice = () => { throw new Error('advice down'); };\n`;
    fs.writeFileSync(spy, `import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, nextLoad) { const r = nextLoad(url, context); return url.endsWith('/scripts/install/docs-domains.mts') ? { ...r, source: String(r.source) + ${JSON.stringify(appended)} } : r; } });\n`);
    const r = scenario([{}, { at: API, after: look }, { at: API, act: 'update', before: join, env: { NODE_OPTIONS: `--import ${pathToFileURL(spy).href}` }, after: look }]);
    assert.deepStrictEqual(r.steps[2], { own: 'git', read: 'git', row: hashOf('git'), answered: [] }, r.outs[2]);
    assert.ok(r.outs[2] !== undefined);
    assert.match(r.outs[2], /workspace: ALFRED_CODE_DOCS_VERSIONING in \.alfred\/variables\.json is left as it is - the docs versioning advice could not be read this run/, r.outs[2]);
    assert.doesNotMatch(r.outs[2], /ALFRED_CODE_DOCS_VERSIONING 'git' removed from/);
});
