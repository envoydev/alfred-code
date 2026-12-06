// Workspace versioning, task 4: one ranked docs versioning answer (D2) and the firm mark the seed rule gives it.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestOptions } from 'node:test';
import { pathToFileURL } from 'node:url';
import * as copyModule from './install/copy.mts';
import * as docsModule from './install/docs.mts';
import * as stampModule from './install/stamp-command.mts';
import * as effects from './install/versioning/effects.mts';
import * as rankModule from './install/versioning/rank.mts';
import * as seedSandbox from './seed-sandbox.mts';
import { putWorkspace } from './workspace-fixture.mts';

const require = createRequire(import.meta.url);

// The JavaScript modules whose inferred types do not hold here (a default of `{}` reads as the only shape, a `log` default as the
// only shape of one) and the rank module, which types an answer as the seed rule's advice where the table passes a plain flag
// or an undefined chain: the members this file uses.
interface Advice { value: string; firm: boolean }
interface RankInput
{
    flag?: string; carry?: string; reseed?: string; own?: string; firm?: Advice; chain?: string | undefined; linked?: boolean;
}
interface LeavesInput
{
    value: string; atLedgerHash: boolean; answeredEnv: string[]; firm: boolean; chain: string | undefined; linked: boolean; heldElsewhere?: boolean; noRepo?: boolean;
}
interface RankApi
{
    rankVersioning(input: RankInput): { value: string; source: string };
    seedLeaves(input: LeavesInput): boolean;
    chainAnswers(input: { chain: string | undefined; advice: Advice }): string | undefined;
}
interface DocsApi
{
    docsVersioningAdvice(input: { projectRoot: string; docsPath: string; git?: { inRepo: () => boolean }; scope?: string; child?: boolean }): Advice;
    ensureDataIgnore(input: { projectRoot: string; root: string; docsPath: string; mode: string }): string;
    docsVersioningSeed(input: { projectRoot: string; docsPath: string }): string;
}
interface CopyApi
{
    resolveDocsVersioning(projectRoot: string, scope: string, options?: { ranked?: boolean; withSource?: boolean }): string | null | { value: string; source: string };
}
interface StampApi { valueHash(value: string): string }
interface Ranking { value: string; source: string; linked: boolean; chain: string | undefined }
interface RankingInput
{
    projectRoot: string; scope: string; docsPath: string; env: Record<string, string>; answeredEnv?: string[]; ledgerRows?: Record<string, string>; advice?: undefined;
}
interface EffectsApi { effectiveVersioning(input: RankingInput): Ranking }
interface WorkspaceApi
{
    pruneVersioningSeed(projectRoot: string, options: { env: Record<string, string>; advice: { value?: string; firm: boolean }; answeredEnv: string[]; log: () => void }): { dropped: boolean; kept: string | null };
    layerHolding(projectRoot: string, key: string, options: { env: Record<string, string> }): [string, string] | undefined;
}
interface SeedRunOptions<Result, Step>
{
    args?: string[]; env?: Record<string, string> | Record<string, string>[]; each?: (repo: string, step: number) => Step;
    prepare?: (repo: string) => unknown; inspect?: (repo: string) => Result;
}
interface SeedSandbox
{
    seedRun<Result = null, Step = null>(action: string | string[], selection: string, options?: SeedRunOptions<Result, Step>):
        { result: Result; out: string; outs: string[]; steps: Step[] };
    POSIX_ONLY: TestOptions;
}
const { rankVersioning, seedLeaves, chainAnswers } = rankModule as unknown as RankApi;
const { effectiveVersioning } = effects as unknown as EffectsApi;
const docs = docsModule as unknown as DocsApi;
const copy = copyModule as unknown as CopyApi;
const stampLib = stampModule as unknown as StampApi;
const { seedRun, POSIX_ONLY } = seedSandbox as SeedSandbox;
// One step's output or answer of a seeded run: a failure where the run has no such step.
const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
const stepAt = <Step,>(steps: readonly Step[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined, `step ${index} answered`);
    return step;
};

const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-versioning-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ON = { CLAUDE_CONFIG_DIR: path.join(TMP, 'acct'), ALFRED_CODE_WORKSPACE: '1' };

let seq = 0;
const repo = (): string =>
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: root });
    return fs.realpathSync.native(root);
};
const put = (root: string, rel: string, text = 'x\n'): void => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const advice = (root: string, docsPath = '.alfred/docs', extra: { scope?: string; child?: boolean } = {}): Advice => docs.docsVersioningAdvice({ projectRoot: root, docsPath, ...extra });

const GIT: Advice = { value: 'git', firm: false };
const FIRM_LOCAL: Advice = { value: 'local', firm: true };
const FIRM_GIT: Advice = { value: 'git', firm: true };

const RANK_TABLE: [string, RankInput, string, string][] = [
    ['the flag wins over all', { flag: 'git', carry: 'local', reseed: 'local', own: 'local', firm: FIRM_LOCAL, chain: 'local', linked: true }, 'git', 'flag'],
    ['the carry beats the reseed and the own value', { carry: 'local', reseed: 'git', own: 'git', firm: GIT, chain: 'git', linked: true }, 'local', 'carry'],
    ['the reseed beats the own value', { reseed: 'git', own: 'local', firm: GIT, linked: false }, 'git', 'reseed'],
    ['the reseed is skipped in a linked child whose chain holds a value', { reseed: 'git', own: 'local', firm: GIT, chain: 'local', linked: true }, 'local', 'own'],
    ['the reseed stands in a linked child with no chain value', { reseed: 'git', firm: GIT, chain: undefined, linked: true }, 'git', 'reseed'],
    ['the own value beats a firm answer', { own: 'git', firm: FIRM_LOCAL, chain: 'local', linked: true }, 'git', 'own'],
    ['a firm local beats a chain git', { firm: FIRM_LOCAL, chain: 'git', linked: true }, 'local', 'firm'],
    ['a firm git beats a chain local', { firm: FIRM_GIT, chain: 'local', linked: true }, 'git', 'firm'],
    ['the chain beats a non-firm seed', { firm: { value: 'local', firm: false }, chain: 'git', linked: true }, 'git', 'chain'],
    ['no chain: the seed answers', { firm: { value: 'local', firm: false }, linked: false }, 'local', 'seed'],
    ['nothing at all reads git', {}, 'git', 'seed'],
];
for (const [name, input, value, source] of RANK_TABLE)
    test(`rank: ${name}`, () => assert.deepStrictEqual(rankVersioning(input), { value, source }));

const LEAVES_TABLE: [string, LeavesInput, boolean][] = [
    ['a standalone non-firm seed at its hash stays', { value: 'git', atLedgerHash: true, answeredEnv: [], firm: false, chain: undefined, linked: false }, false],
    ['a linked child with no chain value keeps its seed', { value: 'git', atLedgerHash: true, answeredEnv: [], firm: false, chain: undefined, linked: true }, false],
    ['a non-firm seed at its hash leaves', { value: 'git', atLedgerHash: true, answeredEnv: [], firm: false, chain: 'local', linked: true }, true],
    ['a firm value equal to the chain leaves', { value: 'local', atLedgerHash: true, answeredEnv: [], firm: true, chain: 'local', linked: true }, true],
    ['a firm value that differs stays', { value: 'git', atLedgerHash: true, answeredEnv: [], firm: true, chain: 'local', linked: true }, false],
    ['a typed value (off its hash) stays', { value: 'git', atLedgerHash: false, answeredEnv: [], firm: false, chain: 'local', linked: true }, false],
    ['an answered value stays', { value: 'git', atLedgerHash: true, answeredEnv: [KEY], firm: false, chain: 'local', linked: true }, false],
    ['a value another layer holds keeps the line', { value: 'git', atLedgerHash: true, answeredEnv: [], firm: false, chain: 'local', linked: true, heldElsewhere: true }, false],
    ['a seed in a project with no git repository leaves, with no chain', { value: 'local', atLedgerHash: true, answeredEnv: [], firm: true, chain: undefined, linked: false, noRepo: true }, true],
    ['a typed value in a project with no git repository stays', { value: 'local', atLedgerHash: false, answeredEnv: [], firm: true, chain: undefined, linked: false, noRepo: true }, false],
    ['an answered value in a project with no git repository stays', { value: 'local', atLedgerHash: true, answeredEnv: [KEY], firm: true, chain: undefined, linked: false, noRepo: true }, false],
    ['a value another layer holds stays in a project with no git repository', { value: 'local', atLedgerHash: true, answeredEnv: [], firm: true, chain: undefined, linked: false, noRepo: true, heldElsewhere: true }, false],
];
for (const [name, input, leaves] of LEAVES_TABLE)
    test(`remover: ${name}`, () => assert.strictEqual(seedLeaves(input), leaves));

test('the stack\'s own data-root file is no own rule', () =>
{
    const root = repo();
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'local' }), 'written');
    put(root, '.alfred/docs/architecture/A.md');
    const got = advice(root);
    assert.deepStrictEqual([got.value, got.firm], ['local', false]);
});

test('a root .gitignore line keeping the docs out is firm', () =>
{
    const root = repo();
    put(root, '.gitignore', '.alfred/docs/\n');
    const got = advice(root);
    assert.deepStrictEqual([got.value, got.firm], ['local', true]);
});

test('docs exist, none committed is not firm', () =>
{
    const root = repo();
    put(root, '.alfred/docs/architecture/A.md');
    const got = advice(root);
    assert.deepStrictEqual([got.value, got.firm], ['local', false]);
});

test('a fresh project is git and not firm', () =>
{
    const got = advice(repo());
    assert.deepStrictEqual([got.value, got.firm], ['git', false]);
});

test('no repository and local scope are firm local', () =>
{
    const plain = path.join(TMP, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    const outside = docs.docsVersioningAdvice({ projectRoot: plain, docsPath: '.alfred/docs', git: { inRepo: () => false } });
    assert.deepStrictEqual([outside.value, outside.firm], ['local', true]);
    const scoped = advice(repo(), '.alfred/docs', { scope: 'local', child: true });
    assert.deepStrictEqual([scoped.value, scoped.firm], ['local', true]);
});

test('a tracked domain is firm git', () =>
{
    const root = repo();
    put(root, '.alfred/docs/architecture/A.md');
    execFileSync('git', ['add', '.alfred/docs/architecture/A.md'], { cwd: root });
    const got = advice(root);
    assert.deepStrictEqual([got.value, got.firm], ['git', true]);
});

test('branch overlays make local firm', () =>
{
    const root = repo();
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'local' });
    put(root, '.alfred/docs/architecture/A.md');
    put(root, '.alfred/docs/.branches/x/architecture/A/s1.md');
    const got = advice(root);
    assert.deepStrictEqual([got.value, got.firm], ['local', true]);
});

test('a docs path with backslashes reads the same', () =>
{
    const root = repo();
    put(root, '.gitignore', '.alfred/docs/\n');
    assert.deepStrictEqual(advice(root, '.alfred\\docs'), advice(root, '.alfred/docs'));
    const other = repo();
    put(other, '.alfred/docs/architecture/A.md');
    assert.deepStrictEqual(advice(other, '.alfred\\docs'), advice(other, '.alfred/docs'));
});

test('docsVersioningSeed keeps returning the value', () =>
{
    const root = repo();
    put(root, '.gitignore', '.alfred/docs/\n');
    assert.strictEqual(docs.docsVersioningSeed({ projectRoot: root, docsPath: '.alfred/docs' }), 'local');
});

// A root and a joined child, as `workspace.js join` leaves them.
const joined = ({ root = `${KEY}=local\n`, child, childStamp = 'sha: x\nmanaged-env: \n' }: { root?: string | null; child?: string; childStamp?: string } = {}): { root: string; child: string } =>
{
    const top = fs.mkdtempSync(path.join(TMP, 'j-'));
    const dirs = { root: path.join(top, 'ws'), child: path.join(top, 'ws', 'api') };
    for (const dir of Object.values(dirs)) fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: dirs.child });
    fs.writeFileSync(path.join(dirs.root, '.claude', 'alfred-code.stamp'), 'sha: x\nmanaged-env: \n');
    fs.writeFileSync(path.join(dirs.child, '.claude', 'alfred-code.stamp'), childStamp);
    putWorkspace(dirs.root, { children: ['api'] });
    putWorkspace(dirs.child, { parent: '..' });
    if (root !== null) fs.writeFileSync(path.join(dirs.root, '.alfred', '.variables'), root);
    if (child !== undefined) fs.writeFileSync(path.join(dirs.child, '.alfred', '.variables'), child);
    return { root: fs.realpathSync.native(dirs.root), child: fs.realpathSync.native(dirs.child) };
};
const rank = (at: { child: string }, extra: Partial<RankingInput> = {}): Ranking => effectiveVersioning({ projectRoot: at.child, scope: 'project', docsPath: '.alfred/docs', env: ON, ...extra });

test('a child with no value of its own reads the chain', () =>
{
    const got = rank(joined());
    assert.deepStrictEqual([got.value, got.source, got.linked, got.chain], ['local', 'chain', true, 'local']);
});

test('workspace switch 0 gives no chain value', () =>
{
    const got = rank(joined(), { env: { ...ON, ALFRED_CODE_WORKSPACE: '0' } });
    assert.notStrictEqual(got.source, 'chain');
    assert.deepStrictEqual([got.value, got.linked], ['git', false]);
});

test('a garbage workspace.json gives no chain value', () =>
{
    const at = joined();
    fs.writeFileSync(path.join(at.child, '.alfred', 'workspace.json'), '{ not json');
    const got = rank(at);
    assert.deepStrictEqual([got.value, got.source, got.linked, got.chain], ['git', 'seed', false, undefined]);
});

test('a typed value in the child outranks the chain', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const got = rank(at, { answeredEnv: [], ledgerRows: {} });
    assert.deepStrictEqual([got.value, got.source], ['git', 'own']);
});

test('a non-firm seed at its ledger hash is treated as absent under a chain', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const got = rank(at, { ledgerRows: { [KEY]: stampLib.valueHash('git') }, answeredEnv: [] });
    assert.deepStrictEqual([got.value, got.source], ['local', 'chain']);
});

test('an answered value at its ledger hash stays the child\'s own', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const got = rank(at, { ledgerRows: { [KEY]: stampLib.valueHash('git') }, answeredEnv: [KEY] });
    assert.deepStrictEqual([got.value, got.source], ['git', 'own']);
});

test('the ledger and the answers come from the project\'s own stamp when the caller passes none', () =>
{
    const stamp = `sha: x\nmanaged-env: .variables:${KEY}=${stampLib.valueHash('git')}\n`;
    const at = joined({ child: `${KEY}=git\n`, childStamp: stamp });
    assert.strictEqual(rank(at).source, 'chain');
    const answered = joined({ child: `${KEY}=git\n`, childStamp: `${stamp}answered-env: ${KEY}\n` });
    assert.deepStrictEqual([rank(answered).value, rank(answered).source], ['git', 'own']);
});

test('copy.resolveDocsVersioning ranked falls back to the chain; unranked still reads the own value only', () =>
{
    const at = joined();
    const before = process.env.ALFRED_CODE_WORKSPACE;
    process.env.ALFRED_CODE_WORKSPACE = '1';
    try
    {
        assert.strictEqual(copy.resolveDocsVersioning(at.child, 'project'), null);
        assert.strictEqual(copy.resolveDocsVersioning(at.child, 'project', { ranked: true }), 'local');
        assert.deepStrictEqual(copy.resolveDocsVersioning(at.child, 'project', { ranked: true, withSource: true }), { value: 'local', source: 'chain' });
    }
    finally { if (before === undefined) delete process.env.ALFRED_CODE_WORKSPACE; else process.env.ALFRED_CODE_WORKSPACE = before; }
    const typed = joined({ child: `${KEY}=git\n` });
    assert.strictEqual(copy.resolveDocsVersioning(typed.child, 'project', { ranked: true }), 'git');
    assert.deepStrictEqual(copy.resolveDocsVersioning(typed.child, 'project', { ranked: true, withSource: true }), { value: 'git', source: 'own' });
});

test('a seed another layer answers stays the child\'s own, in the ranking and in the remover', () =>
{
    const at = joined({ child: `${KEY}=git\n` });
    const ledgerRows = { [KEY]: stampLib.valueHash('git') };
    fs.writeFileSync(path.join(at.child, '.claude', 'settings.json'), JSON.stringify({ env: { [KEY]: 'local' } }));
    const got = rank(at, { ledgerRows, answeredEnv: [] });
    assert.deepStrictEqual([got.value, got.source], ['git', 'own'], 'the ranking keeps the line the loader reads first');
    const kept = (require('./install/workspace.mts') as WorkspaceApi).pruneVersioningSeed(at.child, { env: ON, advice: { firm: false }, answeredEnv: [], log: () => {} });
    assert.deepStrictEqual([kept.dropped, kept.kept], [false, 'git']);
});

test('layerHolding names the first layer between .variables and the members that holds the key', () =>
{
    const ws = require('./install/workspace.mts') as WorkspaceApi;
    const at = joined();
    const acct = path.join(TMP, 'acct');
    fs.mkdirSync(acct, { recursive: true });
    assert.strictEqual(ws.layerHolding(at.child, KEY, { env: ON }), undefined);
    assert.deepStrictEqual(ws.layerHolding(at.child, KEY, { env: { ...ON, [KEY]: 'git' } }), ['the run\'s environment', 'git']);
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ env: { [KEY]: 'local' } }));
    assert.deepStrictEqual(ws.layerHolding(at.child, KEY, { env: ON }), ['account settings', 'local']);
    fs.writeFileSync(path.join(at.child, '.claude', 'settings.json'), JSON.stringify({ env: { [KEY]: 'git' } }));
    assert.deepStrictEqual(ws.layerHolding(at.child, KEY, { env: ON }), ['settings.json', 'git']);
    fs.writeFileSync(path.join(at.child, '.claude', 'settings.json'), '{ not json');
    assert.strictEqual(ws.layerHolding(at.child, KEY, { env: ON })?.[0], 'account settings', 'a garbage file reads as empty, as the loader reads it');
    fs.rmSync(acct, { recursive: true, force: true });
});

// An ES module's exports cannot be replaced from outside: a load hook appends the stand-in to the module's own source,
// so its importers and its own calls all see it.
const docsStandIn = (file: string, appended: string): string =>
{
    fs.writeFileSync(file, `import { registerHooks } from 'node:module';\nregisterHooks({ load(url, context, nextLoad) { const r = nextLoad(url, context); return url.endsWith('/scripts/install/docs.mts') ? { ...r, source: String(r.source) + ${JSON.stringify(appended)} } : r; } });\n`);
    return `--import ${pathToFileURL(file).href}`;
};

// One read per run: the settings pass seeds from the ranked advice the run already holds, never from a second
// docsVersioningSeed read. A preloaded spy counts the calls in the installer process.
test('an install reads the docs versioning seed rule once, through the ranked advice', POSIX_ONLY, () =>
{
    const log = path.join(TMP, 'seed-spy.log');
    const preload = docsStandIn(path.join(TMP, 'seed-spy.mjs'), `\n;{ const real = docsVersioningSeed; docsVersioningSeed = (...args) => { process.getBuiltinModule('node:fs').appendFileSync(${JSON.stringify(log)}, 'x'); return real(...args); }; }\n`);
    const { steps } = seedRun(['install'], 'skill javascript\n', {
        env: { NODE_OPTIONS: preload },
        each: (repo) => fs.readFileSync(path.join(repo, '.alfred', '.variables'), 'utf8'),
    });
    assert.match(stepAt(steps, 0), /^ALFRED_CODE_DOCS_VERSIONING=git$/m, 'the seed still lands');
    assert.strictEqual(fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0, 0, 'no second read of the seed rule');
});

// P1 (parked fixes): when the advice read fails, the run seeds no docs versioning, and its note says so and that the next run seeds it.
test('a failed advice read says no docs versioning is seeded this run and that the next run seeds it', POSIX_ONLY, () =>
{
    const preload = docsStandIn(path.join(TMP, 'advice-fail.mjs'), `\n;docsVersioningAdvice = () => { throw new Error('advice down'); };\n`);
    const { outs, steps } = seedRun(['install', 'update'], 'skill javascript\n', {
        env: [{ NODE_OPTIONS: preload }, {}],
        each: (repo) => { try { return fs.readFileSync(path.join(repo, '.alfred', '.variables'), 'utf8'); } catch { return ''; } },
    });
    const note = outAt(outs, 0).split('\n').find((l) => l.includes('the docs versioning could not be read (advice down)'));
    assert.ok(note, outAt(outs, 0));
    assert.match(note, /no docs versioning is seeded this run, the next run seeds it/);
    assert.doesNotMatch(stepAt(steps, 0), /ALFRED_CODE_DOCS_VERSIONING/, 'the failed run seeds none');
    assert.match(stepAt(steps, 1), /^ALFRED_CODE_DOCS_VERSIONING=git$/m, 'the next run seeds it');
});

// P7 (parked fixes): the remover reads the line as the ranking does, so `Local` over a `local` ledger row is the seed in both.
test('the remover and the ranking agree on a seed typed with another case', () =>
{
    const ws = require('./install/workspace.mts') as WorkspaceApi;
    const stamp = `sha: x\nmanaged-env: .variables:${KEY}=${stampLib.valueHash('local')}\n`;
    const at = joined({ root: `${KEY}=git\n`, child: `${KEY}=Local\n`, childStamp: stamp });
    assert.strictEqual(rank(at, { advice: undefined }).source, 'chain', 'the ranking takes the line for the seed');
    const result = ws.pruneVersioningSeed(at.child, { env: ON, advice: { value: 'local', firm: false }, answeredEnv: [], log: () => {} });
    assert.deepStrictEqual([result.dropped, result.kept], [true, null], 'the remover does the same');
    assert.doesNotMatch(fs.readFileSync(path.join(at.child, '.alfred', '.variables'), 'utf8'), /ALFRED_CODE_DOCS_VERSIONING/);
});

// P5 (parked fixes, review round 1): at local scope over a tracked `.variables`, the flag is held only when that file holds
// the key with another value - the file the team shares answers only for a key it holds.
const TRACKED_LINE = /!! variables: ALFRED_CODE_DOCS_VERSIONING - \.variables is tracked here/;
const trackedVariables = (line: string) => (repo: string): void =>
{
    fs.mkdirSync(path.join(repo, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.alfred', '.variables'), `ALFRED_CODE_HISTORY=5\n${line}`);
    execFileSync('git', ['-C', repo, 'add', '-f', '.alfred/.variables']);
};
const localRun = (flag: string, line = ''): { result: string | undefined; out: string } => seedRun('install', 'skill javascript\n', {
    args: ['--scope', 'local', '--docs-versioning', flag], prepare: trackedVariables(line),
    inspect: (repo) => ((JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')).env || {}).ALFRED_CODE_DOCS_VERSIONING),
});

test('a --docs-versioning over a tracked .variables that does not hold the key is not held, and the local settings take it', POSIX_ONLY, () =>
{
    for (const flag of ['git', 'local'])
    {
        const run = localRun(flag);
        assert.doesNotMatch(run.out, TRACKED_LINE, flag);
        assert.strictEqual(run.result, flag, flag);
    }
});

test('a --docs-versioning equal to the tracked .variables line is not held', POSIX_ONLY, () =>
{
    assert.doesNotMatch(localRun('local', 'ALFRED_CODE_DOCS_VERSIONING=local\n').out, TRACKED_LINE);
});

test('a tracked .variables line with no valid value counts as no line: the flag is not held', POSIX_ONLY, () =>
{
    for (const line of ['ALFRED_CODE_DOCS_VERSIONING=\n', 'ALFRED_CODE_DOCS_VERSIONING=bogus\n'])
    {
        const run = localRun('local', line);
        assert.doesNotMatch(run.out, TRACKED_LINE, line);
        assert.strictEqual(run.result, 'local', line);
    }
});

test('a --docs-versioning that differs from the tracked .variables line is held and named', POSIX_ONLY, () =>
{
    assert.match(localRun('git', 'ALFRED_CODE_DOCS_VERSIONING=local\n').out, TRACKED_LINE);
});

test('chainAnswers: the chain answers unless the child holds a firm answer that differs', () =>
{
    assert.strictEqual(chainAnswers({ chain: 'local', advice: { value: 'git', firm: false } }), 'local');
    assert.strictEqual(chainAnswers({ chain: 'local', advice: { value: 'local', firm: true } }), 'local');
    assert.strictEqual(chainAnswers({ chain: 'git', advice: { value: 'local', firm: true } }), undefined);
    assert.strictEqual(chainAnswers({ chain: undefined, advice: { value: 'local', firm: true } }), undefined);
});
