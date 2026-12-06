// Workspace layering, release 1, the installer half (plan Task 9): a child project under a stamped root installs and
// updates against the root's set - the delta, the excludes, the env pass-down and the own-picks line - and every case
// reads the files the run left. The tree is `work/ws` (a plain folder) with `ws/api` and `ws/web` as git repos and
// `ws/api/tool` as a git repo inside `api`. A child joins through the workspace library (the CLI lands in Task 11).
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import * as layoutModule from '../stack/hooks/layout.mts';
import migrationsJson from '../meta/migrations.json' with { type: 'json' };
import * as rt from './install/runtime.mts';
import * as selectionLib from './install/selection.mts';
import * as stampModule from './install/stamp-command.mts';
import * as variablesModule from './install/variables.mts';
import * as workspaceModule from './install/workspace.mts';
import { seedRun, POSIX_ONLY, releaseExport, skipWithout, plantOlderRoot } from './seed-sandbox.mts';
import { putWorkspace, readWorkspaceRecord, readWorkspaceValues } from './workspace-fixture.mts';

const require = createRequire(import.meta.url);

type EnvVars = Record<string, string | undefined>;
// The stack's CommonJS modules have inferred types that do not hold here: the members this file uses.
interface RoleAsk { case: string; options: string[]; answers: string[] }
interface WorkspaceApi
{
    writeWorkspace(projectRoot: string, change: (record: Record<string, unknown>) => unknown, options?: { env?: Record<string, string>; dataRoot?: string | undefined; plural?: boolean }): { ok: boolean };
    setParent(record: unknown, parent: string): unknown;
    addChild(record: unknown, child: string): unknown;
    removeChild(record: unknown, child: string): unknown;
    addIgnore(record: unknown, category: string, name: string): unknown;
    removeIgnore(record: unknown, category: string, name: string): unknown;
    addIgnoredChild(record: unknown, child: string): unknown;
    setRole(record: unknown, role: string): unknown;
    roleAsk(projectRoot: string, options: { env: Record<string, string>; when: string }): RoleAsk | null;
    editDenyRule(folder: string, platform: string): string;
    excludeGlobs(paths: string[], platform: string): string[];
    ancestorAccess(context: { projectRoot: string; env: Record<string, string> }, chain: { ignores: string[]; members: { root: string; dataRoot: string; view: { ignores: string[] } }[] }): { deny: string[]; dirs: string[] };
    ancestorExcludes(root: string, options: { childIgnores: string[]; nearer: string[] }): string[];
    stampedAncestors(projectRoot: string, options: { env: Record<string, string> }): string[];
    refreshBelow(options: { projectRoot: string; env: Record<string, string>; log: (line: string) => void; release: string; compare: (a: string, b: string) => number }): unknown;
    WIDE: string[];
}
interface LayoutApi
{
    readDotenv(file: string): { values?: Record<string, string> } | null;
    variablesOf(projectRoot: string, options: { env: EnvVars }): { values: Record<string, string>; from: Record<string, string> };
    hooksOffOf(projectRoot: string, options: { env: EnvVars }): string;
    docsRootOf(projectRoot: string, options: { env: EnvVars }): string;
    memoryDirsOf(projectRoot: string, options: { env: EnvVars; home: string }): string[];
    workspaceChain(projectRoot: string, options: { env: EnvVars }): { members: unknown[] };
    MODE_KEYS: string[];
    VARIABLE_KEYS: string[];
    MEMBER_NEVER: Set<string>;
    CHAIN_PRUNE_NEVER: Set<string>;
}
interface VariablesApi
{
    set(projectRoot: string, assignments: string[], options: { env: Record<string, string>; log: (line: string) => void }): { refused: string[] };
    show(projectRoot: string, options: { env: Record<string, string> }): { key: string; value: string }[];
    write(file: string, values: Record<string, string | null>): unknown;
}
interface StampApi
{
    entryHash(entry: unknown): string;
    markLine(file: string, key: string, value: string | null): boolean;
    valueHash(value: string): string;
    readLedger(file: string): { settings: Record<string, Record<string, unknown> | undefined> | null } | null;
    readLinks(file: string): { path: string; kind: string; hash: string }[];
    ACCOUNT_KEYS: string[];
}
const wsLib = workspaceModule as unknown as WorkspaceApi;
const layoutLib = layoutModule as unknown as LayoutApi;
const variablesLib = variablesModule as unknown as VariablesApi;
const stampLib = stampModule as unknown as StampApi;

const SEED = path.join(import.meta.dirname, 'install', 'alfred-code.js');
const CLI = path.join(import.meta.dirname, 'workspace.js');

interface Permissions { deny?: string[]; additionalDirectories?: string[] }
// A JSON file a run wrote: the keys this file reads.
interface JsonFile
{
    env?: Record<string, string>; claudeMdExcludes?: string[]; mcpServers?: Record<string, unknown>; permissions?: Permissions;
    projects?: Record<string, { mcpServers?: Record<string, unknown> } | undefined>;
    pluginConfigs?: Record<string, { options?: Record<string, unknown> } | undefined>;
    [key: string]: unknown;
}

// A value a step read that may be absent: a failure where it is.
const present = <Value,>(value: Value, what: string): NonNullable<Value> =>
{
    if (value === null || value === undefined) assert.fail(`${what} exists`);
    return value;
};
// The output or the answer of run `index` of a seeded run: a failure where the run has none.
const outAt = (outs: readonly string[], index: number): string => present(outs[index], `run ${index + 1} printed`);
const stepAt = <Steps extends readonly unknown[], Index extends number>(steps: Steps, index: Index): NonNullable<Steps[Index]> => present(steps[index], `run ${index + 1} answered`);

const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
const ROOT_SEL = 'skill javascript\nrule alfred-security\nrule alfred-navigation\n';
const X = 'sqlite';   // outside the closure of the root's always rules (markdown-docs pulls markdown-style and docs-as-code)
const OWN = 'npm';
const SC = 'ALFRED_CODE_SCORING';
// [key, the stack's old seed, the value it resets to] - the env pass's reseed list (meta/migrations.json): an update moves
// the stack's own old seeds (U16's idle wait, B1's scoring pair), and every other value an older install holds stays.
const RESEEDS = (require('./install/env-migrations.mts') as typeof import('./install/env-migrations.mts')).envMigrations(migrationsJson).reseed;
const reseeded = (env: Record<string, string>) => { const out = { ...env }; for (const [k, bad, to] of RESEEDS) if (out[k] === bad) out[k] = to; return out; };

const at = (work: string, rel = '.') => path.join(work, 'ws', ...(rel === '.' ? [] : rel.split('/')));
// The workspace is on by default since 3.0.0 (D9); every case here still pins it, so a launch 0 in the caller's env cannot freeze it - the kill-switch cases at 0.
const acct = (work: string): Record<string, string> => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
function readOr(file: string): string | null;
function readOr(file: string, fallback: string): string;
function readOr(file: string, fallback: string | null = null): string | null { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } }
const json = (file: string): JsonFile | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const stampOf = (work: string, rel?: string) => readOr(path.join(at(work, rel), '.claude', 'alfred-code.stamp'), '');
const lineOf = (text: string, key: string): string | null => { const m = new RegExp(`^${key}: ?(.*)$`, 'm').exec(text); return m ? (m[1] ?? null) : null; };
const hasSkill = (work: string, rel: string, name: string) => fs.existsSync(path.join(at(work, rel), '.claude', 'skills', name, 'SKILL.md'));
const envOf = (work: string, rel: string, file = 'settings.json'): Record<string, string> => ((json(path.join(at(work, rel), '.claude', file)) || {}).env || {});
// The stack's variables (D5): a project's own `.variables`, a value set through the CLI's library, and what a project reads.
const varsOf = (work: string, rel: string): Record<string, string> => ((layoutLib.readDotenv(path.join(at(work, rel), '.alfred', '.variables')) || {}).values || {});
const setVar = (work: string, rel: string, values: Record<string, string>) => assert.deepStrictEqual(variablesLib.set(at(work, rel), Object.entries(values).map(([k, v]) => `${k}=${v}`), { env: acct(work), log: () => {} }).refused, []);
const effectiveOf = (work: string, rel: string): Record<string, string> => Object.fromEntries(variablesLib.show(at(work, rel), { env: acct(work) }).map((r) => [r.key, r.value]));
const excludesOf = (work: string, rel: string): string[] => (json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {}).claudeMdExcludes || [];
// Workspace stage 4c: a moved folder's library rules are sent by the loader and get no row; a generated rule in its
// .claude/rules still does, so these cases plant one and read the rows of what sits natively there.
const { GENERATED_FILES } = selectionLib;
const plantGen = (work: string, rel: string, name = 'alfred-project-awareness'): void =>
{
    fs.mkdirSync(path.join(at(work, rel), '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(at(work, rel), '.claude', 'rules', `${name}.md`), `# ${name}\n`);
};
const ruleGlobs = (work: string, rel: string): string[] => (fs.existsSync(path.join(at(work, rel), '.claude', 'rules')) ? fs.readdirSync(path.join(at(work, rel), '.claude', 'rules')) : [])
    .filter((f) => GENERATED_FILES.has(f.replace(/\.md$/, ''))).map((f) => present(wsLib.excludeGlobs([path.join(at(work, rel), '.claude', 'rules', f)], process.platform)[0], `a glob for ${f}`));
const setEnv = (work: string, rel: string, file: string, values: Record<string, string>): void =>
{
    const f = path.join(at(work, rel), '.claude', file);
    const data = json(f) || {};
    data.env = { ...(data.env || {}), ...values };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
};

function layout(work: string, { rootRepo = true }: { rootRepo?: boolean } = {}): void
{
    fs.mkdirSync(at(work), { recursive: true });
    // A root inside no repository reads docs versioning `local` (firm), which its children inherit and which would hide their
    // `.claude` (the agent-folder pass); most cases are about the workspace's picks, so the root is a repository too.
    if (rootRepo) rt.execCommand('git', ['init', '-q', at(work)]);
    for (const rel of ['api', 'web', 'api/tool'])
    {
        fs.mkdirSync(at(work, rel), { recursive: true });
        rt.execCommand('git', ['init', '-q', at(work, rel)]);
    }
}

// What `workspace.js register` writes: the child's parent line and the root's child line.
function join(work: string, rel: string, { dataRoot, parent = '.' }: { dataRoot?: string; parent?: string } = {}): void
{
    const depth = rel.split('/').length - (parent === '.' ? 0 : parent.split('/').length);
    const up = Array.from({ length: depth }, () => '..').join('/');
    assert.ok(wsLib.writeWorkspace(at(work, rel), (m) => wsLib.setParent(m, up), { env: acct(work), dataRoot }).ok);
    const childRel = parent === '.' ? rel : rel.slice(parent.length + 1);
    assert.ok(wsLib.writeWorkspace(at(work, parent), (m) => wsLib.addChild(m, childRel), { env: acct(work) }).ok);
}
const edit = (work: string, rel: string, mutate: (record: Record<string, unknown>) => unknown, dataRoot?: string) => assert.ok(wsLib.writeWorkspace(at(work, rel), mutate, { env: acct(work), dataRoot }).ok);
// The record's own text is the subject: a key the reader does not know, added by hand to workspace.json.
const addKey = (work: string, rel: string, key: string, value: unknown): void =>
{
    const f = path.join(at(work, rel), '.alfred', 'workspace.json');
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    data[key] = value;
    fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
};

// One sandbox, one step per entry: { at, act, sel, args: [] | (work: string) => [], env, before(work), after(work) }.
interface Step<Answer>
{
    at?: string; act?: string; sel?: string; seed?: string; source?: string; env?: EnvVars; args?: string[] | ((work: string) => string[]);
    before?: (work: string) => unknown; after?: (work: string) => Answer;
}
interface ScenarioOptions { plugins?: string; prepare?: (work: string) => void; account?: boolean; failOk?: boolean; rootRepo?: boolean }
type Seeded<Steps> = Omit<ReturnType<typeof seedRun<null, unknown>>, 'steps'> & { steps: Steps };
// The answers come back as a tuple: the answer type of each step, read from its `after`.
function scenario<Answers extends unknown[]>(steps: { [Index in keyof Answers]: Step<Answers[Index]> }, options?: ScenarioOptions): Seeded<{ [Index in keyof Answers]: Answers[Index] | null }>;
function scenario(steps: Step<unknown>[], { plugins = PLUGINS, prepare = () => {}, account = false, failOk = false, rootRepo = true }: ScenarioOptions = {}): Seeded<unknown[]>
{
    return seedRun<null, unknown>(steps.map((s) => s.act || 'install'), '', {
        plugins, account, failOk,
        seed: steps.map((s) => s.seed || SEED),
        source: steps.map((s) => s.source || path.join(import.meta.dirname, '..')),
        cwds: steps.map((s) => path.join('ws', ...(s.at && s.at !== '.' ? s.at.split('/') : []))),
        env: steps.map((s) => ({ ALFRED_CODE_WORKSPACE: '1', ...(s.env || {}) })),
        args: steps.map((s, i) => (repo, work) =>
        {
            if (s.before) s.before(work);
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, s.sel ?? ROOT_SEL);
            return ['--selection', sel, ...(typeof s.args === 'function' ? s.args(work) : s.args || [])];
        }),
        prepare: (repo, work) => { layout(work, { rootRepo }); prepare(work); },
        each: (repo, i) => { const after = steps[i]?.after; return after ? after(path.dirname(repo)) : null; },
    });
}
const update = <Answer = null,>(rel: string, extra: Step<Answer> = {}): Step<Answer> => ({ at: rel, act: 'update', ...extra, args: (work: string) => ['--installed-only', ...(typeof extra.args === 'function' ? extra.args(work) : extra.args || [])] });
const planStep = (file: string) => update('.', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, file)] });
// A workspace.js verb run as a step: seedRun hands it --source <this tree>, and the verb ignores --selection.
const cli = <Answer = null,>(verb: string, extra: Step<Answer> = {}): Step<Answer> => ({ at: '.', seed: CLI, act: verb, ...extra, args: (work: string) => ['--root', '.', ...(typeof extra.args === 'function' ? extra.args(work) : extra.args || [])] });

// Every file under `dir` with its size and sha256, a stamp read without its two run times.
function treeHash(dir: string, skip: string[] = []): string
{
    const rows: string[] = [];
    const walk = (d: string): void =>
    {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(d, e.name);
            if (e.name === '.git' || skip.includes(p)) continue;
            if (e.isDirectory()) { walk(p); continue; }
            // A link (a skill or agent in the store, workspace stage 3) is its target, never read as a file.
            if (e.isSymbolicLink()) { rows.push(`${path.relative(dir, p)} -> ${fs.readlinkSync(p)}`); continue; }
            let body = fs.readFileSync(p);
            if (e.name === 'alfred-code.stamp') body = Buffer.from(String(body).replace(/^installed(-ms)?: .*$/gm, ''));
            rows.push(`${path.relative(dir, p)} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
        }
    };
    walk(dir);
    return rows.join('\n');
}

test('a child install writes its excludes and keeps the root\'s set (AC1)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => ({
            want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api'), own: lineOf(stampOf(work, 'api'), 'own-picks'),
            js: hasSkill(work, 'api', 'javascript'), npm: hasSkill(work, 'api', OWN),
        }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.ok(got.want.length > 0, 'the root holds a generated rule');
    for (const g of got.want) assert.ok(got.excludes.includes(g), `no exclude for ${g}:\n${got.excludes.join('\n')}`);
    assert.strictEqual(got.own, `skill/${OWN}`, outAt(r.outs, 1));
    assert.ok(got.js && got.npm);
});

// Mode v2 stage 2, Task 2: a settings.local.json the repository owns gets no workspace row of the stack's.
const gitIn = (work: string, rel: string, ...a: string[]) => rt.execCommand('git', ['-C', at(work, rel), ...a]);
const LOCAL = (work: string, rel: string) => path.join(at(work, rel), '.claude', 'settings.local.json');
test('a child whose settings.local.json git tracks gets no workspace row, keeps its own picks, and gets the rows once the file is untracked', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`,
            before: (work: string) => { fs.mkdirSync(path.dirname(LOCAL(work, 'api')), { recursive: true }); fs.writeFileSync(LOCAL(work, 'api'), '{}\n'); gitIn(work, 'api', 'add', '-f', '.claude/settings.local.json'); },
            after: (work: string) => ({ bytes: readOr(LOCAL(work, 'api')), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), own: lineOf(stampOf(work, 'api'), 'own-picks') }) },
        update('api', { before: (work: string) => gitIn(work, 'api', 'rm', '-q', '-f', '--cached','.claude/settings.local.json'),
            after: (work: string) => ({ want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes') }) }),
    ]);
    const [held, freed] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(held.bytes, '{}\n', outAt(r.outs, 1));
    assert.deepStrictEqual(held.excludes, []);
    assert.deepStrictEqual(held.rows, []);
    assert.strictEqual(held.own, `skill/${OWN}`);
    assert.ok(outAt(r.outs, 1).includes('!! settings: .claude/settings.local.json is tracked by git - git rm --cached it'), outAt(r.outs, 1));
    assert.ok(freed.want.length > 0, 'the root holds a generated rule');
    for (const g of freed.want) assert.ok(freed.excludes.includes(g), `no exclude for ${g}\n${outAt(r.outs, 2)}`);
    for (const g of freed.want) assert.ok(freed.rows.includes((require('./install/settings.mts') as typeof import('./install/settings.mts')).memberRow('claudeMdExcludes', g)), `no ledger row for ${g}`);
});

test('a tracked settings.local.json keeps the workspace rows the last run recorded', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', after: (work: string) => { gitIn(work, 'api', 'add', '-f', '.claude/settings.local.json'); return { bytes: readOr(LOCAL(work, 'api')), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), want: ruleGlobs(work, '.') }; } },
        update('api', { before: (work: string) => plantGen(work, '.', 'alfred-architecture'),
            after: (work: string) => ({ bytes: readOr(LOCAL(work, 'api')), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), want: ruleGlobs(work, '.') }) }),
    ]);
    const [first, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.ok(first.rows.length > 0, 'setup: the install recorded no exclude row');
    assert.strictEqual(after.bytes, first.bytes, outAt(r.outs, 2));
    assert.ok(after.want.length > first.want.length, 'setup: the root gained no second generated rule');
    assert.ok(after.want.some((g) => !after.excludes.includes(g)), 'the new rule\'s glob stays out of a tracked file');
    assert.deepStrictEqual(after.rows, first.rows);
});

test('the root adds X: an update in each child adds X, except one with ignore skill X (AC3)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); edit(work, 'web', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        { at: 'api' },
        { at: 'web' },
        // The first update brings in what the root's always rules require (a fixed point), so the next delta is X alone.
        update('api'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('web', { after: (work: string) => hasSkill(work, 'web', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 6), true, outAt(r.outs, 6));
    assert.match(outAt(r.outs, 6), /==> {3}workspace: from \.\. - 1 added, 0 dropped/);
    assert.strictEqual(stepAt(r.steps, 7), false, outAt(r.outs, 7));
    assert.match(outAt(r.outs, 7), /==> {3}workspace: from \.\. - 0 added, 0 dropped/);
});

test('the root drops X: the child loses X unless own (AC4)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web', sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => lineOf(stampOf(work, 'web'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('.', { args: ['--drop', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('web', { after: (work: string) => [hasSkill(work, 'web', X), lineOf(stampOf(work, 'web'), 'own-picks')] }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), `skill/${X}`, 'X picked where the root lacks it is the child\'s own');
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
    assert.strictEqual(stepAt(r.steps, 6), false, outAt(r.outs, 6));
    assert.deepStrictEqual(stepAt(r.steps, 7), [true, `skill/${X}`], outAt(r.outs, 7));
});

test('a second update changes no file in any project (AC5)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('.'),
        update('api', { after: (work: string) => treeHash(at(work)) }),
        update('.'),
        update('api', { after: (work: string) => treeHash(at(work)) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 5), stepAt(r.steps, 3), 'the second update changed a file');
});

test('the user\'s own exclude entry, settings key and .mcp.json server survive install, update and uninstall (AC11)', POSIX_ONLY, () =>
{
    const mine = (work: string) =>
    {
        const local = json(path.join(at(work, 'api'), '.claude', 'settings.local.json')) || {};
        return {
            own: (local.claudeMdExcludes || []).includes('/my/own/**'), key: local.myKey === 1,
            server: Boolean(((json(path.join(at(work, 'api'), '.mcp.json')) || {}).mcpServers || {}).mine),
            stack: ruleGlobs(work, '.').filter((g) => (local.claudeMdExcludes || []).includes(g)).length,
        };
    };
    const r = scenario([
        { at: '.', after: (work: string) =>
        {
            join(work, 'api');
            plantGen(work, '.');
            fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ claudeMdExcludes: ['/my/own/**'], myKey: 1 }));
            fs.writeFileSync(path.join(at(work, 'api'), '.mcp.json'), JSON.stringify({ mcpServers: { mine: { command: 'mine' } } }));
        } },
        { at: 'api', after: mine },
        update('api', { after: mine }),
        { at: 'api', act: 'uninstall', after: mine },
    ]);
    for (const i of [1, 2, 3] as const) assert.ok(stepAt(r.steps, i).own && stepAt(r.steps, i).key && stepAt(r.steps, i).server, `run ${i}: ${JSON.stringify(stepAt(r.steps, i))}\n${outAt(r.outs, i)}`);
    assert.ok(stepAt(r.steps, 1).stack > 0 && stepAt(r.steps, 2).stack > 0);
    assert.strictEqual(stepAt(r.steps, 3).stack, 0, `uninstall left the stack's excludes:\n${outAt(r.outs, 3)}`);
});

test('env: the root\'s ALFRED_CODE_SCORING=1 reaches a local-scope child through the chain; configure\'s value stays; ignore env seeds the default (D5)', POSIX_ONLY, () =>
{
    const local = ['--scope', 'local'];
    const read = (rel: string) => (work: string) => [effectiveOf(work, rel)[SC], varsOf(work, rel)[SC]];
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [SC]: '1' }); join(work, 'api'); join(work, 'web'); } },
        { at: 'api', args: local, after: read('api') },
        { at: 'web', args: local, after: (work: string) => { setVar(work, 'web', { [SC]: '0' }); edit(work, 'api', (m) => wsLib.addIgnore(m, 'env', SC)); } },
        update('web', { args: local, after: read('web') }),
        update('api', { args: local, after: read('api') }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), ['1', undefined], `read through the chain, never copied: ${outAt(r.outs, 1)}`);
    assert.deepStrictEqual(stepAt(r.steps, 3), ['0', '0'], outAt(r.outs, 3));
    // the ignore env key takes the catalog default (seeded on since B1 of the 2026-11-03 usage audit), not the chain's 1
    const catalog: { env: { key: string; default: string }[] } = JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8'));
    const seed = present(catalog.env.find((row) => row.key === SC), `the catalog row of ${SC}`).default;
    assert.deepStrictEqual(stepAt(r.steps, 4), [seed, seed], outAt(r.outs, 4));
});

// AC14's env half, Review Focus 7: a 2.12.0 tree with the switch at 1 - the root and a local-scope child installed by that
// release, the child holding the root's values as copies and one key of its own - updated by this tree, root first.
test('a 2.12.0 tree with the switch at 1: own-env keys land in the child\'s file, copies leave its settings, the own-env line goes, HOOKS_OFF keeps only the child\'s entries, every effective value unchanged but the release\'s reseeds, and the parent\'s guard-ungated-commit:push still stands down there (AC14)', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const oldWs = old === null ? null : (require(path.join(old, 'scripts', 'install', 'workspace.js')) as WorkspaceApi);
    const OLD = old === null ? {} : { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old };
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    // v2.12.0 writes and records the names 3.11.0 renamed: its side of the scenario spells them
    const [OLD_SC, OLD_LEVEL] = ['ALFRED_CODE_SCORER', 'ALFRED_CODE_SCORER_LEVEL'];
    const OFF = 'ALFRED_CODE_HOOKS_OFF';
    const on = (work: string) => ({ ...acct(work) });
    const api = (work: string) => ({
        effective: Object.fromEntries(variablesLib.show(at(work, 'api'), { env: on(work) }).map((r) => [r.key, r.value])),
        local: envOf(work, 'api', 'settings.local.json'),
        vars: (layoutLib.readDotenv(path.join(at(work, 'api'), '.alfred', '.variables')) || {}).values || {},
        ownEnv: lineOf(stampOf(work, 'api'), 'own-env'),
        off: layoutLib.hooksOffOf(at(work, 'api'), { env: on(work) }).split(',').filter(Boolean).sort(),
    });
    const local = ['--scope', 'local'];
    const r = scenario([
        { at: '.', ...OLD, after: (work: string) =>
        {
            setEnv(work, '.', 'settings.json', { [OLD_SC]: '1', [OFF]: 'guard-ungated-commit:push' });
            const olderWs = present(oldWs, 'the v2.12.0 workspace library');
            assert.ok(olderWs.writeWorkspace(at(work, 'api'), (m) => olderWs.setParent(m, '..'), { env: acct(work) }).ok);
            assert.ok(olderWs.writeWorkspace(at(work), (m) => olderWs.addChild(m, 'api'), { env: acct(work) }).ok);
        } },
        { at: 'api', ...OLD, args: local, after: (work: string) => setEnv(work, 'api', 'settings.local.json', { [OLD_LEVEL]: '95', [OFF]: 'guard-ungated-commit:push,docs-session:gate' }) },
        { at: 'api', ...OLD, act: 'update', args: [...local, '--installed-only'], after: api },
        update('.'),
        update('api', { args: local, after: api }),
    ]);
    const [before, after] = [stepAt(r.steps, 2), stepAt(r.steps, 4)];
    assert.strictEqual(before.local[OLD_SC], '1', `v2.12.0 copied the root's value: ${outAt(r.outs, 1)}`);
    assert.strictEqual(before.local[OFF], 'guard-ungated-commit:push,docs-session:gate', outAt(r.outs, 2));
    assert.ok(present(before.ownEnv, 'the own-env line').split(',').includes(OLD_LEVEL), `v2.12.0 recorded the child's own value: ${before.ownEnv}`);
    assert.deepStrictEqual(after.effective, reseeded(before.effective), outAt(r.outs, 4));
    // mode commands v2 stage 3: the scoring keys are modes - each stays in the child's own settings.local.json under its new
    // name (the mode file's block), never moved into .variables
    assert.deepStrictEqual([after.local[LEVEL], after.local[SC]], ['95', '1'], `the modes stay in the mode file: ${JSON.stringify(after.local)}\n${outAt(r.outs, 4)}`);
    assert.ok(!Object.hasOwn(after.vars, LEVEL) && !Object.hasOwn(after.vars, SC), `no mode in .variables: ${JSON.stringify(after.vars)}`);
    // a mode the child's own settings.local.json holds stays there as v2.12.0 left it (mode commands v2: the mode file's block)
    assert.deepStrictEqual(Object.keys(after.local).filter((k) => k.startsWith('ALFRED_CODE_') && k !== OFF && !layoutLib.MODE_KEYS.includes(k)), [], JSON.stringify(after.local));
    assert.strictEqual(after.ownEnv, null, 'the own-env line went');
    assert.strictEqual(after.local[OFF], 'docs-session:gate', 'HOOKS_OFF keeps only the child\'s own entries');
    assert.deepStrictEqual(after.off, ['docs-session:gate', 'guard-ungated-commit:push'], 'the root\'s part entry still reaches the child');
});

// D5's leave (AC15): every value the child read through the chain is written into its own file first, so nothing
// changes; with the parent's stamp gone there is no chain to read, the keys that go to the defaults are named, and the
// next update seeds them as a standalone's.
test('AC15: leaving keeps every effective value; with ws deleted the child is seeded as standalone and names the keys that went to defaults', POSIX_ONLY, () =>
{
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, ws: readWorkspaceValues(at(work, 'api')) });
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [LEVEL]: '90' }); join(work, 'api'); } },
        { at: 'api', after: read },
        cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
    ]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(before.effective[LEVEL], '90', outAt(r.outs, 1));
    assert.strictEqual(before.from[LEVEL], '..', 'read through the chain before the leave');
    assert.deepStrictEqual(after.effective, before.effective, outAt(r.outs, 2));
    assert.strictEqual(after.vars[LEVEL], '90', 'the root\'s value now sits in the child\'s own file');
    assert.ok(!Object.values(after.from).includes('..'), JSON.stringify(after.from));
    assert.deepStrictEqual(after.ws, { role: 'standalone', above: '..' });

    const gone = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => { fs.rmSync(path.join(at(work), '.claude', 'alfred-code.stamp')); return varsOf(work, 'api'); } },
        cli('role', { at: 'api', args: ['--when', 'update'] }),
        cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
        update('api', { after: read }),
    ]);
    const held = Object.keys(stepAt(gone.steps, 1));
    assert.match(outAt(gone.outs, 2), /^ask: Become standalone \(Recommended\)\tleave:standalone$/m, outAt(gone.outs, 2));
    const named = /^workspace: \.\. is gone - (\d+) values read the stack's defaults here now \(([A-Z0-9_, ]+)\); the next update seeds them$/m.exec(outAt(gone.outs, 3));
    assert.ok(named, outAt(gone.outs, 3));
    const defaults = present(named[2], 'the default names').split(', ');
    assert.strictEqual(Number(named[1]), defaults.length);
    assert.ok(defaults.length > 0 && defaults.every((k) => !held.includes(k)), `${held} / ${defaults}`);
    // A child under a valued root holds no seed of the docs versioning (D3), so with the root gone it reads the default and the next update seeds it.
    assert.ok(defaults.includes('ALFRED_CODE_DOCS_VERSIONING') && !held.includes('ALFRED_CODE_DOCS_VERSIONING') && !defaults.includes('ALFRED_CODE_WORKSPACE'));
    assert.deepStrictEqual(stepAt(gone.steps, 3).ws, { role: 'standalone', above: 'none' });
    const seeded = stepAt(gone.steps, 4).vars;
    const fresh = Object.keys(seeded).filter((k) => !held.includes(k));
    assert.ok(fresh.length > 0 && fresh.every((k) => defaults.includes(k)), `the update seeded the named keys: ${fresh}`);
    assert.ok(!Object.values(stepAt(gone.steps, 4).from).includes('..'));
});

// AC24: a 2.12.0 standalone below a 3.0.0 root joins - at update by the Recommended answer, and through configure - and
// D5's prune leaves it its typed value and DOCS_VERSIONING only; leaving writes the root's value back into its file.
test('AC24: a 2.12.0 standalone joined at update and through configure reads SCORING_LEVEL=90 from ws, keeps its typed CORRECTION_NUDGE=inject, holds no other seeded key, keeps DOCS_VERSIONING; leaving writes SCORING_LEVEL=90 back', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = old === null ? {} : { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old };
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    const NUDGE = 'ALFRED_CODE_CORRECTION_NUDGE';
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, settings: envOf(work, 'api') });
    for (const when of ['update', 'configure'])
    {
        const pick = (work: string) =>
        {
            const ask = present(wsLib.roleAsk(at(work, 'api'), { env: acct(work), when }), 'the role ask');
            const i = when === 'update' ? 0 : ask.options.findIndex((label) => label.startsWith('Join ..'));
            assert.ok(i >= 0, JSON.stringify(ask));
            if (when === 'update') assert.deepStrictEqual([ask.case, ask.options[0]], ['never', 'Join .. (ws) (Recommended)']);
            return ['--answer', present(ask.answers[i], 'the answer of the pick')];
        };
        const r = scenario([
            { at: '.', ...OLD },
            { at: 'api', ...OLD, after: (work: string) => setEnv(work, 'api', 'settings.json', { [NUDGE]: 'inject' }) },
            update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
            update('api', { after: read }),
            cli('role', { at: 'api', args: pick, after: read }),
            cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
        ]);
        const [joined, left] = [stepAt(r.steps, 4), stepAt(r.steps, 5)];
        assert.ok(stepAt(r.steps, 3).vars.ALFRED_CODE_DOCS_VERSIONING !== undefined, `${when}: the 2.12.0 seeds moved into the file: ${outAt(r.outs, 3)}`);
        assert.strictEqual(joined.effective[LEVEL], '90', `${when}: ${outAt(r.outs, 4)}`);
        assert.strictEqual(joined.from[LEVEL], '..', when);
        // Mode v2 stage 2: a row changed since the stack wrote it stays in settings.json (the move to settings.local.json
        // takes only rows at their ledger hash), so the typed value is kept there, and still read over the chain.
        assert.deepStrictEqual(Object.keys(joined.vars).sort(), ['ALFRED_CODE_DOCS_VERSIONING'], `${when}: ${JSON.stringify(joined.vars)}`);
        assert.strictEqual(joined.settings[NUDGE], 'inject', `${when}: the typed value stays in settings.json`);
        assert.strictEqual(joined.effective[NUDGE], 'inject', `${when}: the typed value is still the one read`);
        // the join's prune reads .variables alone, so the typed value settings.json keeps is not counted there
        assert.match(outAt(r.outs, 4), /^workspace: \d+ stack seeds and values equal to the workspace's removed from \.alfred\/\.variables \(.*\) - 1 kept as this project's own \(ALFRED_CODE_DOCS_VERSIONING\)$/m, outAt(r.outs, 4));
        assert.strictEqual(left.vars[LEVEL], '90', `${when}: leaving wrote the root's value back: ${outAt(r.outs, 5)}`);
        assert.deepStrictEqual(left.effective, joined.effective, when);
    }
});

// AC24 in the update walk's own order: the role answer runs BEFORE the installer call, so the 2.12.0 seeds are still in
// settings.json when the project joins - the move must drop them as the join's prune would, never carry them in as its own.
test('AC24: answered before the update moves its values, a 2.12.0 standalone still holds only its typed key, and its docs seed leaves', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = old === null ? {} : { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old };
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    const NUDGE = 'ALFRED_CODE_CORRECTION_NUDGE';
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, settings: readOr(path.join(at(work, 'api'), '.claude', 'settings.json')), local: envOf(work, 'api', 'settings.local.json'), stamp: stampOf(work, 'api') });
    const r = scenario([
        { at: '.', ...OLD },
        { at: 'api', ...OLD, after: (work: string) => setEnv(work, 'api', 'settings.json', { [NUDGE]: 'inject' }) },
        update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
        cli('role', { at: 'api', args: ['--answer', 'join:..'] }),
        update('api', { after: read }),
        update('api', { after: read }),
    ]);
    const [joined, again] = [stepAt(r.steps, 4), stepAt(r.steps, 5)];
    assert.strictEqual(joined.effective[LEVEL], '90', outAt(r.outs, 4));
    assert.strictEqual(joined.from[LEVEL], '..');
    // Mode v2 stage 2: the 2.12 seeds at their ledger hash move to settings.local.json, where the prune drops them; the typed
    // value is a row changed since the stack wrote it, so it stays in settings.json and is still the one read.
    // The update after the join runs the remover (D3): the 2.12 child's own docs seed is no answer and the root answers it, so it leaves too.
    assert.deepStrictEqual(Object.keys(joined.vars).sort(), [], `${JSON.stringify(joined.vars)}\n${outAt(r.outs, 4)}`);
    assert.strictEqual(joined.effective[NUDGE], 'inject');
    const left = Object.keys(JSON.parse(present(joined.settings, 'the child settings.json')).env || {}).filter((k) => layoutLib.VARIABLE_KEYS.includes(k));
    assert.deepStrictEqual(left, [NUDGE], 'no stack value left in settings.json, only the typed one');
    assert.deepStrictEqual(Object.keys(joined.local).filter((k) => layoutLib.VARIABLE_KEYS.includes(k)), [], 'no stack value in settings.local.json');
    // the file held the 2.12 name: the prune drops it as written, before the rename pass   // legacy
    assert.match(outAt(r.outs, 4), /settings\.local\.json env: ALFRED_CODE_SCORER_LEVEL removed - a stack seed, so the workspace's value reaches this project/);   // legacy
    assert.deepStrictEqual(again.vars, joined.vars, `a second update changes nothing: ${outAt(r.outs, 5)}`);
    assert.ok(!/^join-prune:/m.test(joined.stamp), 'the run consumed the join-prune line');
});

// The spec's Migration: a 2.12.0 child registered while the switch was off (2.12's init joined unasked; no own-env line)
// is a project 'with the switch never set' - its update moves every value into its own .variables, nothing pruned.
test('a 2.12.0 child registered with the switch off keeps every value through the update - no join prune without a join', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = old === null ? {} : { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old };
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    const r = scenario([
        { at: '.', ...OLD },
        { at: 'api', ...OLD, args: ['--auto-compact', 'on'], after: (work: string) => join(work, 'api') },
        update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
        update('api', { after: (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), stamp: readOr(path.join(at(work, 'api'), '.claude', 'alfred-code.stamp')) }) }),
    ]);
    const got = stepAt(r.steps, 3);
    assert.ok(!/^own-env:/m.test(present(got.stamp, 'the child stamp')), 'a dormant 2.12 child has no own-env line');
    assert.strictEqual(got.vars[LEVEL], '80', `its own seed moved, not pruned: ${JSON.stringify(got.vars)}\n${outAt(r.outs, 3)}`);
    assert.strictEqual(got.vars.ALFRED_CODE_AUTO_COMPACT, '1', 'its init answer moved');
    assert.strictEqual(got.effective[LEVEL], '80');
    assert.ok(!/a stack seed, so the workspace's value reaches this project/.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});

// W1: every run that writes a joined child's .variables drops each value equal to the one the chain hands it, ledger rows
// included. A mode key lives in the mode file since mode v2 stage 3, so the equal key here is a plain variable.
const W1_EQ = 'ALFRED_CODE_MAXIMUM_RUN_AGENTS';
const W1_OWN = 'ALFRED_CODE_HISTORY';
const W1_PRUNED = /equal to the workspace's removed/;
const w1Read = (work: string) => ({
    vars: varsOf(work, 'api'), text: readOr(path.join(at(work, 'api'), '.alfred', '.variables')), effective: effectiveOf(work, 'api'),
    env: lineOf(stampOf(work, 'api'), 'managed-env') || '', root: varsOf(work, '.'),
});
const w1Join = (work: string) => { setVar(work, '.', { [W1_EQ]: '7' }); setVar(work, 'api', { [W1_EQ]: '7', [W1_OWN]: '9' }); join(work, 'api'); return w1Read(work); };

test('W1: an update in a joined child drops every value equal to the workspace\'s in that run, rows included, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.' }, { at: 'api', after: w1Join }, update('api', { after: w1Read }), update('api', { after: w1Read })]);
    const [before, first, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(Object.keys(before.vars).length > 2, `the standalone child held its seeds: ${before.text}`);
    const equal = Object.keys(first.vars).filter((k) => !layoutLib.MEMBER_NEVER.has(k) && !layoutLib.CHAIN_PRUNE_NEVER.has(k) && first.root[k] === first.vars[k]);
    assert.deepStrictEqual(equal, [], `no value equal to the root's is left: ${first.text}\n${outAt(r.outs, 2)}`);
    assert.ok(!Object.hasOwn(first.vars, W1_EQ), String(first.text));
    assert.strictEqual(first.vars[W1_OWN], '9');
    const rows = [...first.env.matchAll(/\.variables:([A-Z0-9_]+)=/g)].map((m) => present(m[1], 'a .variables row'));
    assert.deepStrictEqual(rows.filter((k) => !Object.hasOwn(first.vars, k)), [], `no row for a key the file no longer holds: ${first.env}`);
    // The standalone's own docs seed (git) is the stack's, not an answer: the remover takes it out and the root's value is read (D3).
    assert.ok(!Object.hasOwn(first.vars, 'ALFRED_CODE_DOCS_VERSIONING'), String(first.text));
    assert.deepStrictEqual(first.effective, { ...before.effective, ALFRED_CODE_DOCS_VERSIONING: first.root.ALFRED_CODE_DOCS_VERSIONING }, outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`^==>\\s+workspace: \\d+ values equal to the workspace's removed from \\.alfred\\/\\.variables \\(.*${W1_EQ}.*\\) - \\d+ kept as this project's own`, 'm'), outAt(r.outs, 2));
    assert.deepStrictEqual([again.text, again.env], [first.text, first.env], outAt(r.outs, 3));
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});

test('W1: nothing is pruned by --print-plan, with the switch at 0 or by an uninstall', POSIX_ONLY, () =>
{
    const tail = [
        update('api', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')], after: w1Read }),
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: w1Read }),
        { at: 'api', act: 'uninstall', after: w1Read },
    ];
    tail.forEach((step, i) =>
    {
        const r = scenario([{ at: '.' }, { at: 'api', after: w1Join }, step]);
        if (i < 2) assert.strictEqual(stepAt(r.steps, 2).text, stepAt(r.steps, 1).text, `step ${i}: ${outAt(r.outs, 2)}`);
        assert.ok(!W1_PRUNED.test(outAt(r.outs, 2)), `step ${i}: ${outAt(r.outs, 2)}`);
    });
});

// 3.12: the file is the team's, so a local-scope run never writes it - each equal key is named instead, once per run.
test('W1: a local-scope run leaves a .variables git tracks as it is and names each value equal to the workspace\'s', POSIX_ONLY, () =>
{
    const git = (work: string, ...a: string[]) => rt.execCommand('git', ['-C', at(work, 'api'), '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a]);
    const status = (work: string) => String(git(work, 'status', '--porcelain', '--untracked-files=all') || '');
    const r = scenario([
        { at: '.' },
        { at: 'api', after: (work: string) => { w1Join(work); git(work, 'add', '-f', '.alfred/.variables'); git(work, 'commit', '-q', '-m', 'own'); return { ...w1Read(work), status: status(work) }; } },
        update('api', { args: ['--scope', 'local'], after: (work: string) => ({ ...w1Read(work), status: status(work) }) }),
    ]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(before.vars[W1_EQ], '7', String(before.text));
    assert.strictEqual(after.text, before.text, outAt(r.outs, 2));
    assert.ok(!/\.variables/.test(after.status), after.status);
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 2)), outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`^==>\\s+workspace: \\d+ values? equal to the workspace's stay in \\.alfred\\/\\.variables \\(.*${W1_EQ}.*\\) - git tracks it, so this run leaves the team's file as it is`, 'm'), outAt(r.outs, 2));
    assert.ok(!new RegExp(`stay in .*${W1_OWN}`).test(outAt(r.outs, 2)), outAt(r.outs, 2));
});

test('W1 at local scope: an untracked .variables is trimmed, each key named, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: ['--scope', 'local'] },
        { at: 'api', args: ['--scope', 'local'], after: w1Join },
        update('api', { after: w1Read }),
        update('api', { after: w1Read }),
    ]);
    const [before, first, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.strictEqual(before.vars[W1_EQ], '7', String(before.text));
    assert.ok(!Object.hasOwn(first.vars, W1_EQ), `${first.text}\n${outAt(r.outs, 2)}`);
    assert.strictEqual(first.vars[W1_OWN], '9');
    assert.deepStrictEqual(first.effective, before.effective, outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`workspace: \\d+ values equal to the workspace's removed from \\.alfred\\/\\.variables \\(.*${W1_EQ}.*\\)`), outAt(r.outs, 2));
    assert.deepStrictEqual([again.text, again.env], [first.text, first.env], outAt(r.outs, 3));
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});

// Stage 6 M6 (3.12): a whole hook a joined child's off-list names by hand stays off through its updates - the parent's
// set no longer adds it back - while a walk's answer (an --add of the hook) still turns it on.
const OFF = 'ALFRED_CODE_HOOKS_OFF';
const offOf = (work: string, rel: string) => { const l = envOf(work, rel, 'settings.local.json'); return Object.hasOwn(l, OFF) ? l[OFF] : envOf(work, rel)[OFF]; };
const handOff = (work: string) => setEnv(work, 'api', 'settings.local.json', { [OFF]: 'docs-session,preferences-session:host' });
test('M6: an update of a joined child keeps a whole hook its off-list names by hand, a part entry too, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ off: offOf(work, 'api'), stamp: stampOf(work, 'api') });
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) => { join(work, 'api'); } }, update('api', { before: handOff, after: read }), update('api', { after: read })]);
    const [first, again] = [stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.deepStrictEqual(String(first.off).split(',').sort(), ['docs-session', 'preferences-session:host'], outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), /workspace: hook docs-session stays off here - this project's ALFRED_CODE_HOOKS_OFF names it/, outAt(r.outs, 2));
    assert.ok(!/^picked-hooks:.*\bdocs-session\b/m.test(first.stamp), first.stamp);
    assert.strictEqual(again.off, first.off, outAt(r.outs, 3));
});

test('M6: a walk answer that turns the hand-switched hook on (--add hook) takes it out of the off-list', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) => { join(work, 'api'); } },
        update('api', { before: handOff, args: ['--add', 'hook docs-session'], after: (work: string) => offOf(work, 'api') })]);
    assert.deepStrictEqual(String(stepAt(r.steps, 2)).split(',').filter(Boolean), ['preferences-session:host'], outAt(r.outs, 2));
});

// F10 (the 2026-10-28 workspace run): a child joined BEFORE its install, given the value its workspace already hands it,
// wrote an own copy - frozen against a later change at the root. It writes nothing now; a different answer is its own.
const AC = 'ALFRED_CODE_AUTO_COMPACT';
const childRun = (flagArgs: string[], before: (work: string) => unknown = () => {}) => scenario([
    { at: '.', after: (work: string) => { before(work); join(work, 'api'); } },
    { at: 'api', args: flagArgs, after: (work: string) => ({ vars: varsOf(work, 'api'), env: envOf(work, 'api'), root: varsOf(work, '.') }) },
]);
const NOT_JOINED = /ignored - this project is not a joined child/;

test('F10: a linked child given the inherited value writes nothing', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'on'], (work: string) => variablesLib.write(path.join(at(work, '.'), '.alfred', '.variables'), { [AC]: '1' }));
    const got = stepAt(r.steps, 1);
    assert.strictEqual(got.root[AC], '1', 'the root holds the value');
    assert.ok(!Object.hasOwn(got.vars, AC), `no own copy in .variables: ${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.ok(!Object.hasOwn(got.env, AC), 'none in settings.json');
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_AUTO_COMPACT '1' comes from the workspace - nothing written \(the --auto-compact answer equals it\)/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

test('F10: a linked child given another value writes it as its own', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'on']);
    assert.strictEqual(stepAt(r.steps, 1).vars[AC], '1', outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /comes from the workspace - nothing written/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

test('F10: --auto-compact off writes nothing where no member sets the key (mode commands v2: off takes the key out)', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'off']);
    const got = stepAt(r.steps, 1);
    assert.ok(!Object.hasOwn(got.root, AC), 'the root holds no value - nothing seeds it');
    assert.ok(!Object.hasOwn(got.vars, AC), `${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_AUTO_COMPACT absent, unchanged \(--auto-compact off\)/);
});

test('F10: an unlinked child with a parent line writes its answer', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.' },
        { at: 'api', args: ['--auto-compact', 'on'], before: (work: string) => edit(work, 'api', (m) => wsLib.setParent(m, '..')), after: (work: string) => ({ vars: varsOf(work, 'api') }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 1).vars[AC], '1', outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /comes from the workspace - nothing written/);
});

test('F10: a linked child given --memory default writes nothing', POSIX_ONLY, () =>
{
    const r = childRun(['--memory', 'default']);
    const got = stepAt(r.steps, 1);
    assert.ok(!Object.hasOwn(got.vars, 'ALFRED_CODE_MEMORY'), `${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_MEMORY 'default' comes from the workspace - nothing written \(the --memory answer equals it\)/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

// D4 step 5 for Claude Code's own settings: a child whose AUTO_COMPACT and MEMORY come from the root writes the rows a
// project holding them itself would - else its hooks run compact / custom memory while Claude Code does neither.
test('a child reading AUTO_COMPACT=1 and MEMORY=custom from its root gets the autoCompactWindow rows and autoMemoryEnabled false', POSIX_ONLY, () =>
{
    // Mode v2 stage 2: the stack's rows sit in settings.local.json at project scope too.
    const settingsOf = (work: string, rel: string) => json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {};
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { ALFRED_CODE_AUTO_COMPACT: '1', ALFRED_CODE_MEMORY: 'custom' }); join(work, 'api'); } },
        { at: 'api', after: (work: string) => ({ api: settingsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from }) },
        update('api', { after: (work: string) => ({ api: settingsOf(work, 'api') }) }),
    ]);
    const got = stepAt(r.steps, 1);
    // mode commands v2: the root's 1 is copied into the child's own mode file once, which writes its windows (modes.mts refresh)
    assert.deepStrictEqual([got.from.ALFRED_CODE_AUTO_COMPACT, got.from.ALFRED_CODE_MEMORY], ['settings.local.json', '..'], 'the mode in its own file, memory from the root');
    const rows = Object.values(got.api.modelSettings || {}).filter((e) => e && e.autoCompactWindow !== undefined);
    assert.ok(rows.length > 0, `no autoCompactWindow row in the child: ${JSON.stringify(got.api.modelSettings)}\n${outAt(r.outs, 1)}`);
    assert.strictEqual(got.api.autoMemoryEnabled, false, outAt(r.outs, 1));
    assert.deepStrictEqual(stepAt(r.steps, 2).api.modelSettings, got.api.modelSettings, 'an update keeps them');
    assert.strictEqual(stepAt(r.steps, 2).api.autoMemoryEnabled, false);
});

// AC19: on by default, and a launch 0 still freezes - the child reads a chain of one and an install there removes nothing.
test('AC19: a launch 0 in ws/api reads a chain of one and an install there removes nothing', POSIX_ONLY, () =>
{
    const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';
    const files = (work: string) => ['.', 'api'].flatMap((rel: string) => ['workspace', '.variables'].map((f) => readOr(path.join(at(work, rel), '.alfred', f))));
    const r = scenario([
        { at: '.', env: { ALFRED_CODE_WORKSPACE: '' }, after: (work: string) => { setVar(work, '.', { [LEVEL]: '90' }); join(work, 'api'); } },
        { at: 'api', env: { ALFRED_CODE_WORKSPACE: '' }, after: (work: string) => ({ files: files(work), from: layoutLib.variablesOf(at(work, 'api'), { env: { CLAUDE_CONFIG_DIR: acct(work).CLAUDE_CONFIG_DIR } }).from[LEVEL] }) },
        { at: 'api', env: { ALFRED_CODE_WORKSPACE: '0' }, after: (work: string) => ({ files: files(work), from: layoutLib.variablesOf(at(work, 'api'), { env: { CLAUDE_CONFIG_DIR: acct(work).CLAUDE_CONFIG_DIR, ALFRED_CODE_WORKSPACE: '0' } }).from[LEVEL] }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 1).from, '..', `unset is on: the child reads the root's value through the chain: ${outAt(r.outs, 1)}`);
    assert.notStrictEqual(stepAt(r.steps, 2).from, '..', 'a launch 0 reads a chain of one');
    // These cases are about a child under a VALUED root: the root is a repository, so it seeds `git`, which the child inherits (no line). A plain-folder root seeds none (only a chosen value chains).
    // At 0 the chain is empty, so the child seeds its docs versioning as a standalone would (D3: no chain value, as before); nothing else moves.
    const seeded = [...stepAt(r.steps, 1).files];
    seeded[3] = 'ALFRED_CODE_DOCS_VERSIONING=git\n';
    assert.strictEqual(stepAt(r.steps, 1).files[3], null, 'a child under a valued root seeds no versioning line');
    assert.deepStrictEqual(stepAt(r.steps, 2).files, seeded, `the workspace files are unchanged, nothing is removed, the docs versioning seeded: ${outAt(r.outs, 2)}`);
});

// A project outside any git repository seeds no docs versioning (only a chosen value chains): a plain-folder root hands its
// git children nothing, so their `.claude` stays visible and no `.cursor` is made.
const DV = 'ALFRED_CODE_DOCS_VERSIONING';
const kidAgentFolders = (work: string) =>
{
    const dir = at(work, 'api');
    const skill = (() => { try { return fs.lstatSync(path.join(dir, '.claude', 'skills', 'javascript')); } catch { return null; } })();
    return { gitignore: readOr(path.join(dir, '.claude', '.gitignore')), cursor: fs.existsSync(path.join(dir, '.cursor')), copy: skill !== null && skill.isDirectory() && !skill.isSymbolicLink(), vars: varsOf(work, 'api')[DV] };
};
const seedRow = (work: string) => lineOf(stampOf(work, '.'), 'managed-env') || '';
// What an older release left in a plain-folder root: the seed in `.variables` and its ledger row at the seed's hash.
const plantRootSeed = (work: string) =>
{
    const vars = path.join(at(work), '.alfred', '.variables');
    fs.writeFileSync(vars, `${readOr(vars, '')}${DV}=local\n`);
    const stamp = path.join(at(work), '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^managed-env: ?(.*)$/m, (_, rest) => `managed-env: ${rest ? `${rest},` : ''}.variables:${DV}=${stampLib.valueHash('local')}`));
};

test('plain-folder root: it seeds no docs versioning, and its git child keeps .claude visible and makes no .cursor', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } },
        { at: 'api', after: kidAgentFolders },
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 0).vars, undefined, outAt(r.outs, 0));
    assert.ok(!stepAt(r.steps, 0).row.includes(`.variables:${DV}`), stepAt(r.steps, 0).row);
    for (const i of [1, 2]) assert.deepStrictEqual(stepAt(r.steps, i), { gitignore: null, cursor: false, copy: true, vars: stepAt(r.steps, i).vars }, outAt(r.outs, i));
});

test('plain-folder root: an older root\'s stack seed leaves on update, and the child is still not hidden', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantRootSeed(work); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } },
        update('.', { after: (work: string) => { join(work, 'api'); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } }),
        { at: 'api' },
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 0).vars, 'local', 'setup: the older root\'s seed is there');
    assert.ok(stepAt(r.steps, 0).row.includes(`.variables:${DV}=`), stepAt(r.steps, 0).row);
    assert.strictEqual(stepAt(r.steps, 1).vars, undefined, outAt(r.outs, 1));
    assert.ok(!stepAt(r.steps, 1).row.includes(`.variables:${DV}`), stepAt(r.steps, 1).row);
    assert.match(outAt(r.outs, 1), /removed from \.alfred\/\.variables - the stack's seed; a folder outside any git repository seeds none/);
    assert.deepStrictEqual({ ...stepAt(r.steps, 3), vars: null }, { gitignore: null, cursor: false, copy: true, vars: null }, outAt(r.outs, 3));
});

test('plain-folder root: a child run before its older root updates takes no stale seed, keeps its own seed and files, and is told to update the root', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantRootSeed(work); join(work, 'api'); } },
        { at: 'api', after: kidAgentFolders },
        update('api', { after: kidAgentFolders }),
        update('.', { after: (work: string) => varsOf(work, '.')[DV] }),
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    for (const i of [1, 2]) assert.deepStrictEqual(stepAt(r.steps, i), { gitignore: null, cursor: false, copy: true, vars: 'git' }, `the child keeps its own seed and its files: ${outAt(r.outs, i)}`);
    assert.match(outAt(r.outs, 1), /workspace: .* update \.\. first/, outAt(r.outs, 1));
    assert.strictEqual(r.steps[3], undefined, `the root's own run removes the seed: ${outAt(r.outs, 3)}`);
    assert.deepStrictEqual(stepAt(r.steps, 4), { gitignore: null, cursor: false, copy: true, vars: stepAt(r.steps, 4).vars }, outAt(r.outs, 4));
    assert.doesNotMatch(outAt(r.outs, 4), /update \.\. first/, outAt(r.outs, 4));
});

test('plain-folder root: a value the user typed local still hands it on, and the child hides .claude and .cursor', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); setVar(work, '.', { [DV]: 'local' }); } },
        update('.', { after: (work: string) => varsOf(work, '.')[DV] }),
        { at: 'api', after: (work: string) => ({ ...kidAgentFolders(work), cursorFile: readOr(path.join(at(work, 'api'), '.cursor', '.gitignore')) }) },
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 1), 'local', 'the typed value stays at the root');
    assert.match(present(stepAt(r.steps, 2).gitignore, 'the .claude/.gitignore'), /versioning local - nothing under \.claude is committed/, outAt(r.outs, 2));
    assert.match(present(stepAt(r.steps, 2).cursorFile, 'the .cursor file'), /versioning local - nothing under \.cursor is committed/);
    assert.strictEqual(stepAt(r.steps, 2).vars, undefined, 'the child holds no line of its own');
});

test('a parent read-back that fails adds and drops nothing and prints one !! line', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => fs.writeFileSync(path.join(at(work), '.claude', 'settings.local.json'), '{ not json') }),
        update('api', { after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 3), [false, stepAt(r.steps, 1)], outAt(r.outs, 3));
    assert.strictEqual((outAt(r.outs, 3).match(/!! workspace: the read-back of \.\. failed \(/g) || []).length, 1, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /nothing inherited is added or dropped this run/);
});

test('kill switch: at 0, nothing is added or dropped, the own lines are carried and the child seeds its docs versioning as a standalone would (AC16)', POSIX_ONLY, () =>
{
    const keep = (work: string) => ({ own: lineOf(stampOf(work, 'api'), 'own-picks'), ex: excludesOf(work, 'api').length, vars: varsOf(work, 'api'), x: hasSkill(work, 'api', X) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: keep },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => setVar(work, '.', { [SC]: '1' }) }),
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: keep }),
        update('api', { after: (work: string) => ({ level: effectiveOf(work, 'api')[SC], versioning: varsOf(work, 'api').ALFRED_CODE_DOCS_VERSIONING }) }),
    ]);
    assert.ok(stepAt(r.steps, 1).ex > 0);
    assert.deepStrictEqual(Object.keys(stepAt(r.steps, 1).vars), [], 'a child under a valued root seeds no chained key and no versioning line');
    // At 0 the chain is empty: the child seeds its docs versioning as a standalone would (D3), and nothing else is added or removed.
    assert.deepStrictEqual(stepAt(r.steps, 3), { ...stepAt(r.steps, 1), vars: { ALFRED_CODE_DOCS_VERSIONING: 'git' } }, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 4).level, '1', 'switched back on, the root\'s value reaches the child - nothing seeded at 0 shadows it');
    assert.strictEqual(stepAt(r.steps, 4).versioning, undefined, 'the seed made at 0 leaves once the workspace answers again');
    assert.doesNotMatch(outAt(r.outs, 3), /workspace: from/);
});

test('the parent stays byte-identical across a child update (AC32)', POSIX_ONLY, () =>
{
    const parentOnly = (work: string) => treeHash(at(work), [at(work, 'api'), at(work, 'web')]);
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: parentOnly },
        update('api', { after: parentOnly }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), stepAt(r.steps, 1));
});

test('a child whose back-reference was deleted inherits nothing, writes nothing into the parent, and keeps its own parent line (AC18)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => edit(work, '.', (m) => wsLib.removeChild(m, 'api')) },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => readWorkspaceRecord(at(work)).text }),
        update('api', { after: (work: string) => ({ x: hasSkill(work, 'api', X), root: readWorkspaceRecord(at(work)).text, own: readWorkspaceValues(at(work, 'api')) }) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3).x, false, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 3).root, stepAt(r.steps, 2), 'the parent\'s workspace file was written');
    assert.strictEqual(present(stepAt(r.steps, 3).own, 'the child record').parent, '..');
    // the run converted the child's old file before the workspace pass read it, so the note names workspace.json
    assert.match(outAt(r.outs, 3), /!! workspace: parent \.\. in \.alfred\/workspace\.json ignored - \.\. does not list this folder as a child/);
});

test('a parent print-plan with a failure note, or with an unparseable settings.json, gives parentLines null', POSIX_ONLY, () =>
{
    const state = (work: string) => [hasSkill(work, 'api', X), effectiveOf(work, 'api')[SC]];
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [SC]: '1' }); join(work, 'api'); } },
        { at: 'api', after: state },
        update('.', { args: ['--add', `skill ${X}`] }),
        planStep('good.json'),
        update('api', {
            before: (work: string) => { const p = json(path.join(work, 'good.json')); fs.writeFileSync(path.join(work, 'failed.json'), JSON.stringify({ ...p, failures: 1 })); },
            args: (work: string) => ['--parent-plan', path.join(work, 'failed.json')],
            after: (work: string) => { const s = state(work); fs.writeFileSync(path.join(at(work), '.claude', 'settings.json'), '{ garbage'); return s; },
        }),
        update('api', { after: state }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), [false, '1'], outAt(r.outs, 1));
    assert.deepStrictEqual(stepAt(r.steps, 4), [false, '1'], outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: the read-back of \.\. failed \([^)]*1 failure/);
    assert.deepStrictEqual(stepAt(r.steps, 5), [false, '1'], outAt(r.outs, 5));
    assert.match(outAt(r.outs, 5), /!! workspace: the read-back of \.\. failed \([^)]*settings\.json/);
});

test('a parent read-back with no claude on PATH is blind and gives parentLines null', POSIX_ONLY, () =>
{
    const noClaude = { PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('blind.json'), env: noClaude, after: (work: string) => present(json(path.join(work, 'blind.json')), 'blind.json').blind },
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'blind.json')], after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3), true, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 4), false, outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: the read-back of \.\. failed \([^)]*blind/);
});

test('a child whose own listing is blind adds and drops nothing and keeps its own-picks line byte for byte', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('good.json'), after: (work: string) => fs.writeFileSync(path.join(work, 'plugins.json'), '[]') },
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'good.json')], after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 4), [false, stepAt(r.steps, 1)], outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /!! workspace: this project's plugin listing could not be read - nothing inherited is added or dropped this run/);
});

test('a parent with an unknown workspace key still yields parentLines', POSIX_ONLY, () =>
{
    const r = scenario([
        // the file's text is the subject: an unknown key beside the known ones
        { at: '.', after: (work: string) => { join(work, 'api'); addKey(work, '.', 'frobnicate', 'the tree'); } },
        { at: 'api' },
        update('.', { args: ['--add', `skill ${X}`] }),
        { ...planStep('plan.json'), after: (work: string) => present(json(path.join(work, 'plan.json')), 'plan.json').failures },
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3), 0, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /!! workspace: \.alfred\/workspace\.json: unknown key 'frobnicate' kept/);
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
});

test('a parent none project handed --parent-plan gets nothing, and a plan whose root is another folder is refused', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'web'); edit(work, 'api', (m) => wsLib.setParent(m, 'none')); } },
        { at: 'api' },
        { at: 'web' },
        update('.', { args: ['--add', `skill ${X}`] }),
        planStep('root.json'),
        update('api', { args: (work: string) => ['--parent-plan', path.join(work, 'root.json')], after: (work: string) => hasSkill(work, 'api', X) }),
        { ...update('api', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'api.json')] }) },
        update('web', { args: (work: string) => ['--parent-plan', path.join(work, 'api.json')], after: (work: string) => hasSkill(work, 'web', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 5), false, outAt(r.outs, 5));
    assert.match(outAt(r.outs, 5), /!! workspace: --parent-plan ignored - this project is not a joined child/);
    assert.strictEqual(stepAt(r.steps, 7), false, outAt(r.outs, 7));
    assert.match(outAt(r.outs, 7), /!! workspace: the read-back of \.\. failed \(the plan is from /);
});

test('an older custom root at the workspace root is carried to .alfred with its workspace file, and the child\'s chain still finds the root', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => void plantOlderRoot(at(work), '.ws-data') },
        update('.', { after: (work: string): [Record<string, unknown> | null, boolean] => [readWorkspaceValues(at(work)), fs.existsSync(path.join(at(work), '.ws-data'))] }),
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
    ]);
    assert.deepStrictEqual(present(stepAt(r.steps, 2)[0], 'the root record').children, ['api'], outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2)[1], false, 'the emptied older root is gone');
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
});

test('a joined child whose older custom root is carried to .alfred while it adds an own pick keeps its chain and records the pick', POSIX_ONLY, () =>
{
    // The move runs before the workspace read: a read at .alfred ahead of it found no chain, carried the own lines
    // unchanged, and the pick was dropped by the next update's delta (the final review, finding 2).
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => void plantOlderRoot(at(work, 'api'), '.kid-data') },
        update('api', { args: ['--add', `skill ${X}`], after: (work: string) => ({
            own: lineOf(stampOf(work, 'api'), 'own-picks'), file: readWorkspaceValues(at(work, 'api')), old: fs.existsSync(path.join(at(work, 'api'), '.kid-data')),
        }) }),
        update('api', { after: (work: string) => ({ x: hasSkill(work, 'api', X), js: hasSkill(work, 'api', 'javascript') }) }),
    ]);
    assert.strictEqual((stepAt(r.steps, 2).file || {}).parent, '..', outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).old, false, outAt(r.outs, 2));
    assert.match(stepAt(r.steps, 2).own || '', new RegExp(`skill/${X}`), outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 3), { x: true, js: true }, outAt(r.outs, 3));
});

test('a child\'s --drop of an item its parent holds writes the ignore line, so the next update keeps it out; an --add lifts it (validate, a hand-run update)', POSIX_ONLY, () =>
{
    const ignored = (values: Record<string, unknown> | null): string[] =>
    {
        const ignore = values?.['ignore'];
        const skill = typeof ignore === 'object' && ignore !== null && 'skill' in ignore ? ignore.skill : undefined;
        return Array.isArray(skill) ? skill : [];
    };
    const wsFile = (work: string) => readWorkspaceValues(at(work, 'api'));
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('api', { args: ['--drop', 'skill javascript'], after: (work: string) => ({ file: wsFile(work), js: hasSkill(work, 'api', 'javascript') }) }),
        update('api', { after: (work: string) => hasSkill(work, 'api', 'javascript') }),
        update('api', { args: ['--print-plan', '--add', 'skill javascript'], after: (work: string) => wsFile(work) }),
        update('api', { args: ['--add', 'skill javascript'], after: (work: string) => ({ file: wsFile(work), js: hasSkill(work, 'api', 'javascript'), own: lineOf(stampOf(work, 'api'), 'own-picks') }) }),
    ]);
    assert.ok(ignored(stepAt(r.steps, 2).file).includes('javascript'), outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).js, false);
    assert.strictEqual(stepAt(r.steps, 3), false, `the next update brought it back:\n${outAt(r.outs, 3)}`);
    assert.ok(ignored(stepAt(r.steps, 4)).includes('javascript'), 'a print-plan writes nothing');
    assert.ok(!ignored(stepAt(r.steps, 5).file).includes('javascript'), outAt(r.outs, 5));
    assert.strictEqual(stepAt(r.steps, 5).js, true);
    assert.doesNotMatch(stepAt(r.steps, 5).own || '', /skill\/javascript/, 'taken from the parent again, not an own pick');
});

test('a child install with --parent-plan takes the parent\'s set even when its selection left a row out, and never an ignored one', POSIX_ONLY, () =>
{
    // init-child.md keeps every from-root row in raw.json; the installer no longer relies on the model doing so.
    const r = scenario([
        { at: '.', sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => { join(work, 'api'); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        planStep('root.json'),
        { at: 'api', sel: `skill ${OWN}\n`, args: (work: string) => ['--parent-plan', path.join(work, 'root.json')], after: (work: string) => ({
            js: hasSkill(work, 'api', 'javascript'), x: hasSkill(work, 'api', X), own: lineOf(stampOf(work, 'api'), 'own-picks'),
        }) },
    ]);
    assert.deepStrictEqual([stepAt(r.steps, 2).js, stepAt(r.steps, 2).x], [true, false], outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 2).own, `skill/${OWN}`);
});

test('a D5 decline, a managed-account row and the own lines survive an update', POSIX_ONLY, () =>
{
    const ROW = `settings.json:${stampLib.ACCOUNT_KEYS[0]}=${'a'.repeat(64)}`;
    const lines = (rel: string) => (work: string) => ['instructions-both', 'managed-account', 'own-picks'].map((k) => lineOf(stampOf(work, rel), k));
    const stampFile = (work: string, rel: string) => path.join(at(work, rel), '.claude', 'alfred-code.stamp');
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => { stampLib.markLine(stampFile(work, 'api'), 'instructions-both', 'declined'); return lines('api')(work); } },
        { at: 'web', after: (work: string) => { stampLib.markLine(stampFile(work, 'web'), 'managed-account', ROW); return lines('web')(work); } },
        update('api', { after: lines('api') }),
        update('web', { after: lines('web') }),
    ]);
    assert.strictEqual(stepAt(r.steps, 1)[0], 'declined');
    assert.strictEqual(stepAt(r.steps, 2)[1], ROW);
    assert.deepStrictEqual(stepAt(r.steps, 3), stepAt(r.steps, 1), outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 4), stepAt(r.steps, 2), outAt(r.outs, 4));
});

test('a project-scope child whose settings.local.json the excludes create, with git not ignoring it, gets the !! settings.local.json line once (AC7, AC27)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => excludesOf(work, 'api').length },
    ]);
    assert.ok(stepAt(r.steps, 1) > 0, outAt(r.outs, 1));
    assert.strictEqual((outAt(r.outs, 1).match(/!! settings\.local\.json: created for this machine's own values - git does not ignore it here/g) || []).length, 1, outAt(r.outs, 1));
});

test('a child-only update\'s yes (--add) for an item the parent lacks lands in own-picks and survives a root cascade that declined it (AC14)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        update('api', { args: ['--add', `skill ${X}`], after: (work: string) => lineOf(stampOf(work, 'api'), 'own-picks') }),
        update('.'),
        update('api', { after: (work: string) => [hasSkill(work, 'api', X), lineOf(stampOf(work, 'api'), 'own-picks')] }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), `skill/${X}`, outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 4), [true, `skill/${X}`], outAt(r.outs, 4));
});

test('a nested project with parent none still gets the root\'s excludes, and a child also gets an unlinked stamped intermediate folder\'s excludes (AC27)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { edit(work, 'web', (m) => wsLib.setParent(m, 'none')); join(work, 'api/tool'); plantGen(work, '.'); } },
        { at: 'web', after: (work: string) => ({ want: ruleGlobs(work, '.'), got: excludesOf(work, 'web') }) },
        { at: 'api', after: (work: string) => plantGen(work, 'api', 'alfred-architecture') },
        { at: 'api/tool', after: (work: string) => ({ want: [...ruleGlobs(work, '.'), ...ruleGlobs(work, 'api')], got: excludesOf(work, 'api/tool') }) },
    ]);
    for (const i of [1, 3] as const)
    {
        assert.ok(stepAt(r.steps, i).want.length > 0);
        for (const g of stepAt(r.steps, i).want) assert.ok(stepAt(r.steps, i).got.includes(g), `run ${i}: no exclude for ${g}\n${outAt(r.outs, i)}`);
    }
});

// ------------------------------------------------------------------ the cascade (plan Task 12)

const tree = (work: string, rel: string) => treeHash(path.join(at(work, rel), '.claude')) + treeHash(path.join(at(work, rel), '.alfred'));

test('plan lists the tree top-down with projected add and drop', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); edit(work, 'web', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        { at: 'api' },
        { at: 'web' },
        update('api'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`] }),
        cli('plan'),
    ]);
    const out = outAt(r.outs, 6);
    assert.match(out, /^workspace-plan: 3 projects$/m, out);
    const row = (rel: string) => new RegExp(`^project: ${rel.replace('.', '\\.')}\\tscope=project\\tversion=(\\S+)->\\1\\tadd=([^\\t]+)\\tdrop=(\\S+)$`, 'm').exec(out);
    assert.deepStrictEqual([row('.')?.[2], row('.')?.[3]], ['-', '-'], out);
    assert.deepStrictEqual([row('api')?.[2], row('api')?.[3]], [`skill ${X}`, '-'], out);
    assert.deepStrictEqual([row('web')?.[2], row('web')?.[3]], ['-', '-'], 'an ignored item is no projected add');
    assert.ok(out.indexOf('project: .\t') < out.indexOf('project: api\t') && out.indexOf('project: api\t') < out.indexOf('project: web\t'), out);
});

test('cascade: a failed mid-level parent skips its subtree while the sibling updates (AC6)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
        { at: 'api/tool' },
        { at: 'web' },
        update('api'),
        update('api/tool'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) =>
        {
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), '{ not json');
            return tree(work, 'api/tool');
        } }),
        cli('cascade', { after: (work: string) => ({ tool: tree(work, 'api/tool'), toolX: hasSkill(work, 'api/tool', X), webX: hasSkill(work, 'web', X) }) }),
    ]);
    const out = outAt(r.outs, 8);
    assert.match(out, /^cascade: api\tfailed$/m, out);
    assert.match(out, /^cascade: api\/tool\tskipped$/m, out);
    assert.match(out, /^cascade: web\tupdated$/m, out);
    assert.match(out, /^cascade: done 1 updated, 1 failed, 1 skipped$/m, out);
    assert.strictEqual(stepAt(r.steps, 8).tool, stepAt(r.steps, 7), 'the skipped child kept every file');
    assert.deepStrictEqual([stepAt(r.steps, 8).toolX, stepAt(r.steps, 8).webX], [false, true]);
});

test('cascade: a deleted child is gone and loses its line (AC6)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web', after: (work: string) => fs.rmSync(at(work, 'web'), { recursive: true, force: true }) },
        cli('cascade', { after: (work: string) => readWorkspaceValues(at(work)) }),
    ]);
    assert.match(outAt(r.outs, 3), /^cascade: web\tgone$/m, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /^cascade: api\t(updated|unchanged)$/m, outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 3), { children: ['api'] });
});

test('cascade applies one project\'s answer and no other\'s', POSIX_ONLY, () =>
{
    const answers = (work: string) => path.join(work, 'answers.json');
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web' },
        cli('cascade', {
            before: (work: string) => fs.writeFileSync(answers(work), JSON.stringify({ web: ['--add', `skill ${X}`] })),
            args: (work: string) => ['--answers', answers(work)],
            after: (work: string) => ({ web: hasSkill(work, 'web', X), api: hasSkill(work, 'api', X) }),
        }),
    ]);
    // api had no entry, so its run got no --add and took nothing more.
    assert.deepStrictEqual(stepAt(r.steps, 3), { web: true, api: false }, outAt(r.outs, 3));
});

test('a mid-level parent with an unknown workspace key still cascades', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        // the file's text is the subject: an unknown key beside the known ones
        { at: 'api', after: (work: string) => { join(work, 'api/tool', { parent: 'api' }); addKey(work, 'api', 'frobnicate', 'x'); } },
        { at: 'api/tool' },
        update('api'),
        update('api/tool'),
        update('.', { args: ['--add', `skill ${X}`] }),
        cli('cascade', { after: (work: string) => hasSkill(work, 'api/tool', X) }),
    ]);
    assert.match(outAt(r.outs, 6), /^cascade: api\tupdated$/m, outAt(r.outs, 6));
    assert.match(outAt(r.outs, 6), /^cascade: api\/tool\tupdated$/m, outAt(r.outs, 6));
    assert.strictEqual(stepAt(r.steps, 6), true);
});

test('--rescan lists a stamped project with no parent line (AC13)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        { at: 'web' },
        cli('plan', { args: ['--rescan'] }),
    ]);
    assert.match(outAt(r.outs, 3), /^rescan: web$/m, outAt(r.outs, 3));
    assert.doesNotMatch(outAt(r.outs, 3), /^rescan: api$/m);
    assert.match(outAt(r.outs, 3), /^workspace-plan: 2 projects$/m, 'a rescan row is an offer, not a project of the cascade');
});

// ------------------------------------------------------------------ uninstall (plan Task 14)

const KEY = 'instructionFiles';
const accountKey = (work: string): unknown => json(path.join(work, 'acct', 'settings.json'))?.pluginConfigs?.['cc-plugin-agents-md@builtin']?.options?.[KEY];
// D5's yes in each named child, and the account file listing them, as Claude Code keeps it.
function applyAccount(work: string, rels: string[], accountText?: string | null): void
{
    const roots = rels.flatMap((rel: string) => ['--root', at(work, rel)]);
    rt.execCommand(process.execPath, [CLI, 'account-instructions', ...roots, '--apply'], { env: { ...process.env, ...acct(work) }, encoding: 'utf8' });
    fs.writeFileSync(path.join(work, 'acct', '.claude.json'), accountText ?? JSON.stringify({ projects: Object.fromEntries(rels.map((rel: string) => [at(work, rel), {}])) }));
}

test('uninstall at ws: each child keeps every item, its parent line is gone, the grandchild is untouched (AC10)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
        { at: 'api/tool' },
        { at: 'web', after: (work: string) => ({ tool: tree(work, 'api/tool'), vars: readOr(path.join(at(work), '.alfred', '.variables')), apiReads: effectiveOf(work, 'api').ALFRED_CODE_DOCS_VERSIONING }) },
        { at: '.', act: 'uninstall', after: (work: string) => ({
            apiVars: readOr(path.join(at(work, 'api'), '.alfred', '.variables')),
            api: readWorkspaceValues(at(work, 'api')), web: readWorkspaceValues(at(work, 'web')),
            root: readWorkspaceValues(at(work)), own: lineOf(stampOf(work, 'api'), 'own-picks'),
            skills: [hasSkill(work, 'api', 'javascript'), hasSkill(work, 'api', OWN), hasSkill(work, 'web', 'javascript')],
            tool: tree(work, 'api/tool'), rootStamp: fs.existsSync(path.join(at(work), '.claude', 'alfred-code.stamp')),
        }) },
        update('api', { after: (work: string) => ({ excludes: excludesOf(work, 'api'), skills: [hasSkill(work, 'api', 'javascript'), hasSkill(work, 'api', OWN)] }) }),
    ]);
    const got = stepAt(r.steps, 4);
    assert.strictEqual(got.rootStamp, false, outAt(r.outs, 4));
    assert.deepStrictEqual(got.api, { children: ['tool'] }, outAt(r.outs, 4));
    assert.deepStrictEqual(got.web, {});
    assert.ok(!(got.root || {}).children, `the root still lists a child: ${JSON.stringify(got.root)}`);
    assert.strictEqual(got.own, null, 'a released child reads as standalone: every pick its own');
    assert.deepStrictEqual(got.skills, [true, true, true]);
    assert.strictEqual(got.tool, stepAt(r.steps, 3).tool, 'the grandchild kept every file');
    // D5: the root's values reach api through its own file now - its seeds included, read before the settings pass took
    // them (an empty value reads as unset, the default before and after)
    const pairs = (text: string | null | undefined) => Object.fromEntries((text || '').split('\n').filter((l) => /^ALFRED_CODE_\w+=/.test(l)).map((l): [string, string] => { const [key = '', value = ''] = l.split(/=(.*)/s); return [key, value]; }));
    const rootVars = pairs(stepAt(r.steps, 3).vars);
    assert.ok(Object.keys(rootVars).length, `the root seeded no .variables:\n${stepAt(r.steps, 3).vars}`);
    const apiVars = pairs(got.apiVars);
    // The child holds no seed of the docs mode under a valued root (D3), so leaving writes the value it read through the chain.
    assert.ok(stepAt(r.steps, 3).apiReads !== undefined, 'api read a docs versioning before the uninstall');
    assert.strictEqual(apiVars.ALFRED_CODE_DOCS_VERSIONING, stepAt(r.steps, 3).apiReads, `api keeps the docs versioning it read:\n${got.apiVars}`);
    for (const [key, value] of Object.entries(rootVars)) if (!layoutLib.MEMBER_NEVER.has(key) && !layoutLib.CHAIN_PRUNE_NEVER.has(key) && value !== '') assert.strictEqual(apiVars[key], value, `${key} in api after the root's uninstall:\n${got.apiVars}\n${outAt(r.outs, 4)}`);
    assert.match(outAt(r.outs, 4), /workspace: released api - /);
    assert.match(outAt(r.outs, 4), /workspace: released web - /);
    // the next update of a released child removes its stale excludes, and keeps every item
    assert.deepStrictEqual(stepAt(r.steps, 5).excludes, [], outAt(r.outs, 5));
    assert.deepStrictEqual(stepAt(r.steps, 5).skills, [true, true]);
});

test('uninstall in a child removes its child line from the parent and its excludes (AC9)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); fs.writeFileSync(path.join(at(work), 'CLAUDE.md'), '# team\n'); } },
        { at: 'api' },
        { at: 'web', after: (work: string): [unknown, number] => { applyAccount(work, ['api', 'web']); return [accountKey(work), excludesOf(work, 'api').length]; } },
        { at: 'api', act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), excludes: excludesOf(work, 'api'), key: accountKey(work), parent: readWorkspaceValues(at(work, 'api')) }) },
        { at: 'web', act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), key: accountKey(work) }) },
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 2), ['claude-md-and-agents-md', stepAt(r.steps, 2)[1]]);
    assert.ok(stepAt(r.steps, 2)[1] > 0, 'the child held excludes before');
    const first = stepAt(r.steps, 3);
    assert.deepStrictEqual(first.root, { children: ['web'] }, outAt(r.outs, 3));
    assert.deepStrictEqual(first.excludes, [], outAt(r.outs, 3));
    assert.ok(!(first.parent || {}).parent, outAt(r.outs, 3));
    assert.strictEqual(first.key, 'claude-md-and-agents-md', 'another child still records the key');
    assert.match(outAt(r.outs, 3), /instructionFiles key kept - 1 other project still records it: .*\/ws\/web/, outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 4).root, {}, outAt(r.outs, 4));
    assert.strictEqual(stepAt(r.steps, 4).key, undefined, outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /instructionFiles key removed - no other project records it/, outAt(r.outs, 4));
});

test('uninstall in a child with the account file unreadable keeps the account key and prints the remove command', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); fs.writeFileSync(path.join(at(work), 'CLAUDE.md'), '# team\n'); } },
        { at: 'api', after: (work: string) => applyAccount(work, ['api'], '{ not json') },
        { at: 'api', act: 'uninstall', after: (work: string) => accountKey(work) },
    ]);
    assert.strictEqual(stepAt(r.steps, 2), 'claude-md-and-agents-md', outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), /!! workspace: the account's instructionFiles key kept - .*\.claude\.json could not be read.*account-instructions --root \S+ --remove --hash [0-9a-f]{64}/, outAt(r.outs, 2));
    assert.doesNotMatch(outAt(r.outs, 2), /stamp kept/, 'the unread account file does not hold the uninstall back');
});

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
const rowMap = (line: string | null) => Object.fromEntries((line || '').split(',').filter(Boolean).map((r): [string, string | undefined] => { const [key = '', value] = r.replace(/^local:/, '').split('='); return [key, value]; }));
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
const ledgerRowsOf = (work: string, rel: string, arrayPath: string): string[] => Object.keys((stampLib.readLedger(path.join(at(work, rel), '.claude', 'alfred-code.stamp')) || { settings: {} }).settings?.['settings.local.json'] || {})
    .filter((r) => r.startsWith(`${arrayPath}[`));
const denyFor = (p: string) => wsLib.editDenyRule(p, process.platform);
const docsOf = (work: string, rel: string) => layoutLib.docsRootOf(fs.realpathSync(at(work, rel)), { env: acct(work) });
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
    return { work, access, covers: (file: string) => access.deny.some((rule) => (file + '/').startsWith(rule.slice('Edit(/'.length, -'**)'.length))) };
};

test('ancestorAccess never denies a folder holding the child\'s own memory, its project or its docs root; a relative autoMemoryDirectory is not read', POSIX_ONLY, () =>
{
    const nested = accessTree({ '.': { autoMemoryDirectory: '/m/ws' }, 'api': { autoMemoryDirectory: '/m/ws/api' } });
    assert.ok(!nested.covers('/m/ws/api/MEMORY.md'), `the child's own nested memory: ${nested.access.deny}`);
    assert.strictEqual(nested.access.deny.length, 1, 'the docs root keeps its row');
    const dot = accessTree({ '.': { autoMemoryDirectory: '.' } });
    assert.ok(!dot.covers(path.join(at(dot.work, 'api'), 'src', 'a.ts')), `a relative value: ${dot.access.deny}`);
    assert.ok(dot.access.deny.includes(denyFor(path.join(dot.work, 'acct', 'projects', at(dot.work).replace(/[^A-Za-z0-9]/g, '-'), 'memory'))), `the default folder instead: ${dot.access.deny}`);
    const docs = accessTree({ '.': { env: { ALFRED_CODE_DOCS_PATH: '.' } } });
    assert.deepStrictEqual(docs.access.dirs, [], 'a docs root holding the child is no additional directory');
    assert.ok(!docs.covers(path.join(at(docs.work, 'api'), 'src', 'a.ts')), `a docs root holding the child: ${docs.access.deny}`);
    const whole = accessTree({ '.': { autoMemoryDirectory: '/' } });
    assert.ok(!whole.covers(path.join(at(whole.work, 'api'), 'src', 'a.ts')), `an absolute folder above the child: ${whole.access.deny}`);
});

test('a child gets each linked ancestor\'s docs root and an Edit deny row for it and its memory folder, ledgered per member; the excludes stay beside them; a second run changes nothing', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ perms: permsOf(work, 'api'), excludes: excludesOf(work, 'api').length, dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories').length,
        deny: ledgerRowsOf(work, 'api', 'permissions.deny').length, ex: ledgerRowsOf(work, 'api', 'claudeMdExcludes').length, docs: docsOf(work, '.'), mem: memOf(work, '.'), hash: treeHash(at(work, 'api')) });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: read },
        update('api', { after: read }),
        update('api', { after: read }),
        { at: 'web', after: (work: string) => ({ perms: permsOf(work, 'web') }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.deepStrictEqual(got.perms.additionalDirectories, [got.docs], outAt(r.outs, 1));
    assert.strictEqual(got.mem.length, 1);
    assert.deepStrictEqual([...present(got.perms.deny, 'the deny list')].sort(), [denyFor(got.docs), denyFor(present(got.mem[0], 'the memory folder'))].sort());
    assert.deepStrictEqual([got.dirs, got.deny], [1, 2], 'one ledger row per member');
    assert.ok(got.excludes > 0 && got.ex === got.excludes, 'the claudeMdExcludes rows survive beside them');
    assert.deepStrictEqual(stepAt(r.steps, 2).perms, got.perms, 'the update keeps them');
    assert.strictEqual(stepAt(r.steps, 3).hash, stepAt(r.steps, 2).hash, 'a second update changes nothing');
    assert.deepStrictEqual(stepAt(r.steps, 4).perms, {}, 'a project with no parent gets none');
});

test('ignore docs root drops the docs row and its deny, the memory deny stays; a moved docs root swaps its rows', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        // a leftover key the root's own update would retire: set where only the child's run reads it
        update('api', { before: (work: string) => setEnv(work, '.', 'settings.local.json', { ALFRED_CODE_DOCS_PATH: 'moved/docs' }), after: (work: string) => ({ perms: permsOf(work, 'api'), docs: docsOf(work, '.'), mem: memOf(work, '.') }) }),
        update('api', { before: (work: string) => edit(work, 'api', (m) => wsLib.addIgnore(m, 'docs', 'root')), after: (work: string) => ({ perms: permsOf(work, 'api'), mem: memOf(work, '.'), dirs: ledgerRowsOf(work, 'api', 'permissions.additionalDirectories') }) }),
    ]);
    const moved = stepAt(r.steps, 2);
    assert.ok(moved.docs.endsWith(path.join('moved', 'docs')));
    assert.deepStrictEqual(moved.perms.additionalDirectories, [moved.docs], outAt(r.outs, 2));
    assert.ok(present(moved.perms.deny, 'the deny list').includes(denyFor(moved.docs)) && !present(moved.perms.deny, 'the deny list').some((d) => d.includes('/.alfred/docs')), 'the old row is removed, the new one written');
    const ignored = stepAt(r.steps, 3);
    assert.strictEqual(ignored.perms.additionalDirectories, undefined, outAt(r.outs, 3));
    assert.deepStrictEqual(ignored.perms.deny, [denyFor(present(ignored.mem[0], 'the memory folder'))]);
    assert.deepStrictEqual(ignored.dirs, []);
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
    assert.strictEqual(stepAt(r.steps, 1).deny, 1, 'the user\'s copy of the docs deny is not claimed - only the memory deny is the stack\'s');
    assert.deepStrictEqual(stepAt(r.steps, 2).perms, inst, 'frozen: the rows stay');
    const after = stepAt(r.steps, 3).perms;
    assert.deepStrictEqual(after.additionalDirectories, ['/mine'], outAt(r.outs, 3));
    assert.deepStrictEqual(after.deny, present(mine, 'the user\'s rules').deny, 'the user\'s rules survive; the stack\'s memory deny goes');
});

test('a memory folder equal to the child\'s own gets no deny row', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', before: (work: string) => { fs.mkdirSync(path.join(work, 'acct'), { recursive: true }); fs.writeFileSync(path.join(work, 'acct', 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/shared-mem' })); }, after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => ({ perms: permsOf(work, 'api'), docs: docsOf(work, '.') }) },
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1).perms.deny, [denyFor(stepAt(r.steps, 1).docs)], outAt(r.outs, 1));
});

// ------------------------------------------------------------------ refreshBelow (2026-11-10, spec section 4)
// The user's report: a child session loaded the root's rules twice. Each project's own run writes excludes for every
// stamped folder above it, so the duplicates came only from a child installed before its root, or a rule the root added
// later - until that child's own next run. The root's install or update now brings that write forward for every stamped
// project below, against each project's OWN ledger.
{
    const settingsOf = (work: string, rel: string) => readOr(path.join(at(work, rel), '.claude', 'settings.local.json'));
    const claudeHash = (work: string, rel: string) => treeHash(path.join(at(work, rel), '.claude'));
    const ledgerRows = (work: string, rel: string) => (lineOf(stampOf(work, rel), 'managed-settings') || '').split(',').filter(Boolean);
    const HAND = '/somewhere/else/CLAUDE.md';
    const NEW_RULE = 'rule sql-conventions';
    const created = (out: string) => (out.match(/!! settings\.local\.json: created/g) || []).length;

    test('refreshBelow: children installed first get the root\'s excludes, a new root rule, a re-run and the child\'s own update (spec 4)', POSIX_ONLY, () =>
    {
        const keep: { api?: string; tool?: string; plan?: string } = {};
        const r = scenario([
            { at: 'api/tool' },
            { at: 'api' },
            { at: 'web', before: (work: string) => fs.writeFileSync(path.join(at(work, 'web'), '.gitignore'), '.claude/settings.local.json\n') },
            { at: '.', before: (work: string) =>
            {
                const f = path.join(at(work, 'api'), '.claude', 'settings.local.json');
                const data = json(f) || {};
                data.claudeMdExcludes = [...(data.claudeMdExcludes || []), HAND];
                fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
                plantGen(work, '.');
            }, after: (work: string) => ({
                want: ruleGlobs(work, '.'), api: excludesOf(work, 'api'), tool: excludesOf(work, 'api/tool'), web: excludesOf(work, 'web'),
                rows: ledgerRows(work, 'api'),
            }) },
            update('.', { args: ['--add', NEW_RULE], before: (work: string) => plantGen(work, '.', 'alfred-architecture'), after: (work: string) => { keep.api = claudeHash(work, 'api'); keep.tool = claudeHash(work, 'api/tool'); return { want: ruleGlobs(work, '.'), api: excludesOf(work, 'api') }; } }),
            update('.', { after: (work: string) => ({ api: claudeHash(work, 'api') === keep.api, tool: claudeHash(work, 'api/tool') === keep.tool }) }),
            update('api', { after: (work: string) => ({ api: excludesOf(work, 'api'), rows: ledgerRows(work, 'api') }) }),
            update('.', { before: (work: string) => { keep.plan = claudeHash(work, 'api'); }, args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')],
                after: (work: string) => ({ api: claudeHash(work, 'api') === keep.plan }) }),
        ], { rootRepo: false });
        const root = stepAt(r.steps, 3);
        assert.ok(root.want.length > 0, 'the root holds a generated rule');
        const listed: [string, string[]][] = [['api', root.api], ['api/tool', root.tool], ['web', root.web]];
        for (const [rel, list] of listed)
            for (const g of root.want) assert.ok(list.includes(g), `${rel}: no exclude for ${g}\n${outAt(r.outs, 3)}`);
        assert.ok(root.api.includes(HAND), 'the hand-added member is kept');
        const glob = () => `settings.local.json:claudeMdExcludes[`;
        assert.ok(root.rows.some((row) => row.startsWith(glob())), 'the child\'s stamp ledgers the rows');
        assert.strictEqual(root.rows.filter((row) => row.startsWith(glob())).length, root.api.length - 1, 'every stack member ledgered, the hand one not');
        assert.match(outAt(r.outs, 3), /workspace: api - excludes refreshed \(\d+ rules\)/);
        assert.match(outAt(r.outs, 3), /workspace: api\/tool - excludes refreshed \(\d+ rules\)/);
        assert.match(outAt(r.outs, 1), /workspace: tool - excludes refreshed/, 'api is a root over tool too');
        assert.strictEqual(created(outAt(r.outs, 1)), 1, 'api\'s install made tool\'s file, in a repo that does not ignore it');
        assert.strictEqual(created(outAt(r.outs, 3)), 0, 'the root made only web\'s file, and web ignores it (api\'s was there already)');
        assert.strictEqual(stepAt(r.steps, 3).web.length > 0, true, 'web got the file');
        const added = stepAt(r.steps, 4);
        assert.ok(added.want.length > root.want.length, `the update added a rule\n${outAt(r.outs, 4)}`);
        for (const g of added.want) assert.ok(added.api.includes(g), `the new rule's glob reached the child: ${g}\n${outAt(r.outs, 4)}`);
        assert.deepStrictEqual(stepAt(r.steps, 5), { api: true, tool: true }, 'a re-run changes no byte below');
        assert.match(outAt(r.outs, 5), /workspace: api - excludes current/);
        const own = stepAt(r.steps, 6);
        assert.strictEqual(new Set(own.api).size, own.api.length, 'no duplicate member after the child\'s own update');
        assert.deepStrictEqual([...own.api].sort(), [...added.api].sort(), 'the child\'s own update keeps the same set');
        assert.doesNotMatch(outAt(r.outs, 6), /!!/, outAt(r.outs, 6));
        assert.strictEqual(stepAt(r.steps, 7).api, true, '--print-plan writes nothing below');
    });

    test('refreshBelow: a switched-off child, a locked one, a garbage settings file and a garbage workspace record are left as they are (spec 4)', POSIX_ONLY, () =>
    {
        const keep: Record<string, string> = {};
        const lock = (work: string) => path.join(at(work, 'web'), '.alfred', 'workspace.lock');
        const rels = ['api', 'web', 'api/tool', 'cli'];
        const r = scenario([
            { at: 'api/tool' },
            { at: 'api' },
            { at: 'web' },
            { at: 'cli' },
            { at: '.', before: (work: string) =>
            {
                setEnv(work, 'api', 'settings.local.json', { ALFRED_CODE_WORKSPACE: '0' });
                fs.mkdirSync(path.dirname(lock(work)), { recursive: true });
                fs.writeFileSync(lock(work), '');
                fs.writeFileSync(path.join(at(work, 'api/tool'), '.claude', 'settings.local.json'), '{ not json');
                // review I5: a child whose own workspace.json is garbage - its ignores cannot be read, so nothing is written there
                fs.mkdirSync(path.join(at(work, 'cli'), '.alfred'), { recursive: true });
                fs.writeFileSync(path.join(at(work, 'cli'), '.alfred', 'workspace.json'), '{');
                for (const rel of rels) keep[rel] = claudeHash(work, rel);
            }, after: (work: string) =>
            {
                fs.rmSync(lock(work), { force: true });
                return Object.fromEntries(rels.map((rel: string) => [rel, claudeHash(work, rel) === keep[rel]]));
            } },
        ], { prepare: (work: string) => { fs.mkdirSync(at(work, 'cli'), { recursive: true }); rt.execCommand('git', ['init', '-q', at(work, 'cli')]); } });
        assert.deepStrictEqual(stepAt(r.steps, 4), { api: true, web: true, 'api/tool': true, cli: true }, outAt(r.outs, 4));
        assert.match(outAt(r.outs, 4), /!! workspace: web is locked/);
        assert.match(outAt(r.outs, 4), /!! .*api\/tool/, 'the unreadable settings file is named');
        assert.doesNotMatch(outAt(r.outs, 4), /workspace: api - excludes/, 'the switched-off child is not touched');
        assert.ok(outAt(r.outs, 4).includes(GARBAGE_LINE('cli/.alfred/workspace.json')), outAt(r.outs, 4));
        assert.doesNotMatch(outAt(r.outs, 4), /workspace: cli - excludes/, 'the garbage child is not touched');
    });

    test('refreshBelow: a stamp that cannot be written leaves the child\'s settings as they were (spec 4)', { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (process.getuid?.() === 0 && 'root writes through the mode bits') }, () =>
    {
        // Mode v2 stage 2: the child's own install wrote the stack's rows into settings.local.json at project scope, so the
        // file exists before the root's run - the rows refreshBelow added are taken out again and the bytes come back.
        const stampFile = (work: string) => path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
        let before: string | null = null;
        const r = scenario([
            { at: 'api' },
            { at: '.', before: (work: string) => { before = settingsOf(work, 'api'); fs.chmodSync(stampFile(work), 0o444); }, after: (work: string) =>
            {
                fs.chmodSync(stampFile(work), 0o644);
                return { settings: settingsOf(work, 'api'), rows: ledgerRows(work, 'api').filter((row) => row.includes('claudeMdExcludes')).length };
            } },
        ]);
        assert.ok(before !== null, 'setup: the child\'s install wrote settings.local.json');
        assert.strictEqual(stepAt(r.steps, 1).settings, before, 'the child\'s settings.local.json is as it was');
        assert.strictEqual(stepAt(r.steps, 1).rows, 0);
        assert.match(outAt(r.outs, 1), /!! workspace: api/);
    });

    test('refreshBelow: every other ledger row comes back byte for byte (spec 4)', POSIX_ONLY, () =>
    {
        const { memberRow } = require('./install/settings.mts') as typeof import('./install/settings.mts');
        const deny = 'Edit(//elsewhere/**)';
        const dir = '/elsewhere';
        const extra = [`settings.json:modelSettings.claude-opus-5-5.autoCompactWindow=${'a'.repeat(64)}`,
            `settings.local.json:${memberRow('permissions.deny', deny).replace(/\[(.*)\]$/, '[$1]')}=${memberRow('permissions.deny', deny).slice(-65, -1)}`,
            `settings.local.json:${memberRow('permissions.additionalDirectories', dir)}=${memberRow('permissions.additionalDirectories', dir).slice(-65, -1)}`];
        const r = scenario([
            { at: 'api' },
            { at: '.', before: (work: string) =>
            {
                const f = path.join(at(work, 'api'), '.claude', 'settings.local.json');
                fs.writeFileSync(f, `${JSON.stringify({ permissions: { deny: [deny], additionalDirectories: [dir] } }, null, 2)}\n`);
                const s = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
                const line = lineOf(stampOf(work, 'api'), 'managed-settings') || '';
                stampLib.markLine(s, 'managed-settings', [line, ...extra].filter(Boolean).join(','));
            }, after: (work: string) => ({ rows: ledgerRows(work, 'api') }) },
        ]);
        for (const row of extra) assert.ok(stepAt(r.steps, 1).rows.includes(row), `kept: ${row}\n${stepAt(r.steps, 1).rows.join('\n')}`);
        assert.ok(stepAt(r.steps, 1).rows.some((row) => row.startsWith('settings.local.json:claudeMdExcludes[')), outAt(r.outs, 1));
    });
}

// ------------------------------------------------------------------ workspace.json: the conversion and a garbage record

const jsonAt = (work: string, rel: string) => path.join(at(work, rel), '.alfred', 'workspace.json');
const oldAt = (work: string, rel: string) => path.join(at(work, rel), '.alfred', 'workspace');
// The record made garbage by hand: the old file gone, workspace.json no valid JSON.
const garble = (work: string, rel: string) => { fs.rmSync(oldAt(work, rel), { force: true }); fs.mkdirSync(path.dirname(jsonAt(work, rel)), { recursive: true }); fs.writeFileSync(jsonAt(work, rel), '{"children": ["api"],'); };
const GARBAGE_LINE = (rel: string) => `!! workspace: ${rel} is not valid JSON - fix it by hand; the workspace pass neither reads nor writes it until then`;

test('install converts an old file before the workspace pass, and --print-plan does not', POSIX_ONLY, () =>
{
    const r = scenario([
        // the old file's text is the subject: a comment the conversion names - the workspace pass, reading it after, names nothing
        { at: '.', after: (work: string) => { putWorkspace(at(work), { children: ['api'] }, { legacy: true }); fs.mkdirSync(path.dirname(oldAt(work, 'api')), { recursive: true }); fs.writeFileSync(oldAt(work, 'api'), 'parent ..\n# hand note\n'); } },
        { at: 'api', after: (work: string) => ({ json: fs.existsSync(jsonAt(work, 'api')), old: fs.existsSync(oldAt(work, 'api')), members: layoutLib.workspaceChain(fs.realpathSync.native(at(work, 'api')), { env: acct(work) }).members.length }) },
        { ...planStep('plan.json'), after: (work: string) => ({ json: fs.existsSync(jsonAt(work, '.')), old: fs.existsSync(oldAt(work, '.')) }) },
        update('.', { after: (work: string) => ({ json: fs.existsSync(jsonAt(work, '.')), old: fs.existsSync(oldAt(work, '.')), values: readWorkspaceValues(at(work)) }) }),
    ]);
    const line = 'workspace: .alfred/workspace converted to workspace.json - restart any session open in this project since before this run';
    assert.deepStrictEqual(stepAt(r.steps, 1), { json: true, old: false, members: 1 }, outAt(r.outs, 1));
    assert.ok(outAt(r.outs, 1).includes("workspace: .alfred/workspace converted to workspace.json (comment '# hand note' not carried into workspace.json) - restart any session open in this project since before this run"), outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /!! workspace: \.alfred\/workspace(\.json)?: comment/, 'the workspace pass read the converted record');
    assert.deepStrictEqual(stepAt(r.steps, 2), { json: false, old: true }, outAt(r.outs, 2));
    assert.ok(!outAt(r.outs, 2).includes('converted to workspace.json'), outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 3), { json: true, old: false, values: { children: ['api'] } }, outAt(r.outs, 3));
    assert.ok(outAt(r.outs, 3).includes(line), outAt(r.outs, 3));
});

test('the run\'s own garbage record freezes the workspace part of an update', POSIX_ONLY, () =>
{
    const snap = (work: string) => ({
        env: envOf(work, 'api'), vars: readOr(path.join(at(work, 'api'), '.alfred', '.variables')),
        own: lineOf(stampOf(work, 'api'), 'own-picks'), ownEnv: lineOf(stampOf(work, 'api'), 'own-env'), x: hasSkill(work, 'api', X),
    });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => { const s = snap(work); garble(work, 'api'); return s; } }),
        update('api', { after: (work: string) => ({ ...snap(work), json: readOr(jsonAt(work, 'api')) }) }),
    ]);
    const before = stepAt(r.steps, 2);
    const after = stepAt(r.steps, 3);
    assert.strictEqual(after.json, '{"children": ["api"],', 'the garbage record is left byte for byte');
    assert.strictEqual(after.x, false, `nothing inherited is added:\n${outAt(r.outs, 3)}`);
    assert.deepStrictEqual(after.env, before.env, outAt(r.outs, 3));
    // A frozen workspace reads no chain, so the child seeds its docs versioning as a standalone would (D3); the file held no line before.
    assert.strictEqual(before.vars, null);
    assert.strictEqual(after.vars, 'ALFRED_CODE_DOCS_VERSIONING=git\n', outAt(r.outs, 3));
    assert.strictEqual(after.own, before.own, outAt(r.outs, 3));
    assert.strictEqual(after.ownEnv, before.ownEnv, outAt(r.outs, 3));
    assert.strictEqual(outAt(r.outs, 3).split('\n').filter((l) => l.replace(/^==>\s*/, '').trim() === GARBAGE_LINE('.alfred/workspace.json')).length, 1, outAt(r.outs, 3));
    assert.doesNotMatch(outAt(r.outs, 3), /workspace: from \.\. - /);
});

test('uninstall refuses before any change over a garbage workspace record', POSIX_ONLY, () =>
{
    const refusal = (rel: string) => `error: ${rel} is not valid JSON - the workspace links it records cannot be released; nothing was removed - fix it by hand, then run uninstall again`;
    const snapOf = (work: string) => `${tree(work, '.')}\n${tree(work, 'api')}`;
    const fix = (work: string, rel: string) => { fs.rmSync(jsonAt(work, rel), { force: true }); putWorkspace(at(work, rel), rel === '.' ? { children: ['api'] } : { parent: '..' }, { legacy: false }); };
    const garbageCases: [string, string, string][] = [['.', '.', '.alfred/workspace.json'], ['api', '.', '../.alfred/workspace.json'], ['.', 'api', 'api/.alfred/workspace.json']];
    for (const [where, garbled, named] of garbageCases)
    {
        const label = `uninstall in ${where} over ${garbled}'s garbage record`;
        const r = scenario([
            { at: '.', after: (work: string) => join(work, 'api') },
            { at: 'api', after: (work: string) => { garble(work, garbled); return snapOf(work); } },
            { at: where, act: 'uninstall', after: (work: string) => { const s = snapOf(work); fix(work, garbled); return s; } },
            { at: where, act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), api: readWorkspaceValues(at(work, 'api')) }) },
        ], { failOk: true });
        assert.strictEqual(r.codes[2], 1, `${label}:\n${outAt(r.outs, 2)}`);
        const refused = present(r.errs[2], 'the refusal on stderr');
        assert.ok(refused.includes(refusal(named)), `${label}:\n${refused}`);
        assert.strictEqual(stepAt(r.steps, 2), stepAt(r.steps, 1), `${label}: a file changed`);
        // fixed by hand, the next uninstall releases the child
        assert.strictEqual(r.codes[3], 0, `${label}:\n${outAt(r.outs, 3)}${r.errs[3]}`);
        assert.ok(!(stepAt(r.steps, 3).api || {}).parent, `${label}: api still names its parent\n${outAt(r.outs, 3)}`);
        assert.ok(!(stepAt(r.steps, 3).root || {}).children, `${label}: the root still lists api\n${outAt(r.outs, 3)}`);
    }
});

// ------------------------------------------------------------------ the fixed root (2026-11-11)
// A parent an older release left on a custom root R: its folder, the key and the stamp's line name R until its own next
// run moves it. A child's run reads the parent where it is and writes nothing under the parent's `.alfred`.
test('fixed root: a child\'s run reads its parent\'s unmoved folder', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantOlderRoot(at(work)); join(work, 'api'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => ({
            own: lineOf(stampOf(work, 'api'), 'own-picks'), js: hasSkill(work, 'api', 'javascript'),
            record: fs.existsSync(path.join(at(work), 'var', 'data', 'workspace.json')), alfred: fs.existsSync(path.join(at(work), '.alfred')),
        }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.strictEqual(got.own, `skill/${OWN}`, outAt(r.outs, 1));
    assert.ok(got.js, 'the parent\'s set reached the child');
    assert.ok(got.record, 'the parent\'s record stays under R');
    assert.strictEqual(got.alfred, false, 'nothing is written under the parent\'s .alfred');
});

// ------------------------------------------------------------------ stage 1: the update's one rewrite of the ignore keys (Section 7)
// refreshBelow called as the update calls it, on a root holding a stamp and a record; a project below is a folder with a
// stamp naming its release. The launch 0 keeps each project below out of the excludes pass, which is not the subject.
{
    const { compareVersions } = require('./install/source.mts') as typeof import('./install/source.mts');
    const HOLD = (rel: string, version: string) => `  workspace.json keeps its singular keys: ${rel} is at ${version}`;
    const tree = (t: TestContext, record: unknown) =>
    {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-plural-')));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const stamp = (rel: string, version: string | null) =>
        {
            const dir = path.join(root, ...rel.split('/').filter(Boolean), '.claude');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'alfred-code.stamp'), version === null ? 'scope: project\n' : `version: ${version}\nscope: project\n`);
        };
        const file = path.join(root, '.alfred', 'workspace.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
        stamp('', '3.11.0');
        const run = (release: string) =>
        {
            const lines: string[] = [];
            wsLib.refreshBelow({ projectRoot: root, env: { ALFRED_CODE_WORKSPACE: '0' }, log: (l) => lines.push(l), release, compare: compareVersions });
            return lines.filter((l) => l.includes('workspace.json'));
        };
        return { root, file, stamp, run, text: () => fs.readFileSync(file, 'utf8'), json: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
    };

    test('Section 7: an update rewrites singular ignore keys once, and a second run changes nothing', (t) =>
    {
        const w = tree(t, { role: 'root', ignore: { rule: ['a'], env: ['E'] } });
        assert.deepStrictEqual(w.run('3.11.0'), []);
        assert.deepStrictEqual(w.json(), { role: 'root', ignore: { rules: ['a'], env: ['E'] } });
        const after = w.text();
        const then = (Date.now() - 60000) / 1000;
        fs.utimesSync(w.file, then, then);
        const mtime = fs.statSync(w.file).mtimeMs;
        assert.deepStrictEqual(w.run('3.11.0'), []);
        assert.strictEqual(w.text(), after);
        assert.strictEqual(fs.statSync(w.file).mtimeMs, mtime, 'the second run does not write the file');
    });

    test('Section 7: the rewrite is held while a project below is stamped by an older release, the line names it, and it is made once that project is updated', (t) =>
    {
        const w = tree(t, { ignore: { rule: ['a'] } });
        const before = w.text();
        w.stamp('below/api', '3.10.0');
        w.stamp('below/bare', null);
        assert.deepStrictEqual(w.run('3.11.0'), [HOLD('below/api', '3.10.0')]);
        assert.strictEqual(w.text(), before, 'held: the file keeps its bytes');
        w.stamp('below/api', '3.11.0');
        assert.deepStrictEqual(w.run('3.11.0'), [], 'a stamp with no version line holds nothing');
        assert.deepStrictEqual(w.json(), { ignore: { rules: ['a'] } });

        // a tree not yet at PLURAL_SINCE compares with its own release, as JSON_SINCE does
        const early = tree(t, { ignore: { hook: ['h'] } });
        early.stamp('kid', '3.9.2');
        assert.deepStrictEqual(early.run('3.10.0'), [HOLD('kid', '3.9.2')]);
        early.stamp('kid', '3.10.0');
        assert.deepStrictEqual(early.run('3.10.0'), []);
        assert.deepStrictEqual(early.json(), { ignore: { hooks: ['h'] } });
    });

    test('Section 7: no release (an install run), a plural file and a file with no ignore keys are left alone', (t) =>
    {
        const leftAlone: [unknown, string][] = [
            [{ ignore: { rule: ['a'] } }, ''],
            [{ ignore: { rules: ['a'] } }, '3.11.0'],
            [{ role: 'root' }, '3.11.0'],
            [{ ignore: { env: ['E'] } }, '3.11.0'],
        ];
        for (const [record, release] of leftAlone)
        {
            const w = tree(t, record);
            w.stamp('below/api', '3.10.0');
            const before = w.text();
            assert.deepStrictEqual(w.run(release), [], JSON.stringify(record));
            assert.strictEqual(w.text(), before, JSON.stringify(record));
        }
    });
}

// W3 Task 3: the canary is seeded where no stamped folder above sends this project rules - an ignored project is cut off
// from every one above it, so it seeds its own; an unmarked standalone project below a root still seeds none (pinned).
test('canary: an ignored project below a root seeds its own; an unmarked standalone one below a root seeds none', POSIX_ONLY, () =>
{
    const canary = (work: string, rel: string) => fs.existsSync(path.join(at(work, rel), '.claude', 'rules', 'alfred-rules.md'));
    const r = scenario([
        { at: '.', after: (work: string) =>
        {
            edit(work, '.', (m) => wsLib.addIgnoredChild(wsLib.setRole(m, 'root'), 'web'));
            for (const rel of ['web', 'api']) fs.writeFileSync(path.join(at(work, rel), '.gitignore'), '.claude/\n.alfred/\n');
            return { root: canary(work, '.') };
        } },
        { at: 'web', after: (work: string) => ({ web: canary(work, 'web') }) },
        { at: 'api', after: (work: string) => ({ api: canary(work, 'api') }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 0).root, true, outAt(r.outs, 0));
    assert.strictEqual(stepAt(r.steps, 1).web, true, outAt(r.outs, 1));
    assert.strictEqual(stepAt(r.steps, 2).api, false, outAt(r.outs, 2));
});

// W3 Task 4: D16's wide rows. `legacy` is a plain folder between the root and the ignored project `legacy/app`.
const putMcpAt = (work: string, rel: string, names: string[]) => fs.writeFileSync(path.join(at(work, rel), '.mcp.json'),
    `${JSON.stringify({ mcpServers: Object.fromEntries(names.map((n) => [n, { command: 'node', args: [`${n}.js`] }])) }, null, 2)}\n`);
const appTree = (work: string) => { fs.mkdirSync(at(work, 'legacy/app'), { recursive: true }); rt.execCommand('git', ['init', '-q', at(work, 'legacy/app')]); };
const HAND_ROW = '/my/own/**';

test('an ignored project\'s run writes the wide rows and drops the ancestor rows', POSIX_ONLY, () =>
{
    const read = (work: string) => ({
        local: json(LOCAL(work, 'legacy/app')) || {}, bytes: readOr(LOCAL(work, 'legacy/app')),
        stamp: stampOf(work, 'legacy/app').replace(/^installed(-ms)?: .*$/gm, ''),
        ex: ledgerRowsOf(work, 'legacy/app', 'claudeMdExcludes'), mcp: ledgerRowsOf(work, 'legacy/app', 'disabledMcpjsonServers'),
        dirs: ledgerRowsOf(work, 'legacy/app', 'permissions.additionalDirectories'), deny: ledgerRowsOf(work, 'legacy/app', 'permissions.deny'),
        want: wsLib.excludeGlobs(['legacy', '.'].flatMap((rel: string) => wsLib.WIDE.map((n) => path.join(fs.realpathSync.native(at(work, rel)), ...n.split('/').filter(Boolean)) + (n.endsWith('/') ? path.sep : ''))), process.platform),
    });
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'legacy/app'); plantGen(work, '.'); putMcpAt(work, '.', ['rootsrv', 'both']); } },
        { at: 'legacy/app', before: (work: string) => putMcpAt(work, 'legacy/app', ['both']), after: read },
        update('legacy/app', { before: (work: string) =>
        {
            edit(work, '.', (m) => wsLib.addIgnoredChild(m, 'legacy/app'));
            const data = present(json(LOCAL(work, 'legacy/app')), 'the local settings');
            data.claudeMdExcludes = [...(data.claudeMdExcludes || []), HAND_ROW];
            fs.writeFileSync(LOCAL(work, 'legacy/app'), `${JSON.stringify(data, null, 2)}\n`);
        }, after: read }),
        update('legacy/app', { after: read }),
    ], { prepare: appTree, account: true });
    const [joined, cut, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(joined.dirs.length > 0 && joined.deny.length > 0, `the joined child held ancestor rows first:\n${outAt(r.outs, 1)}`);
    assert.strictEqual(cut.want.length, 12);
    const cutExcludes = present(cut.local.claudeMdExcludes, 'the local excludes');
    assert.deepStrictEqual(cutExcludes.filter((g) => g !== HAND_ROW).sort(), [...cut.want].sort(), outAt(r.outs, 2));
    assert.ok(cutExcludes.includes(HAND_ROW), 'the hand-added row stays');
    assert.strictEqual(cutExcludes.filter((g) => g !== HAND_ROW && /\/\*\*$/.test(g) && /\[rR\]\[uU\]\[lL\]\[eE\]\[sS\]\/\*\*$|rules\/\*\*$/.test(g)).length, 2, 'two rules folders, each as <path>/**');
    assert.strictEqual(cut.ex.length, 12, cut.ex.join('\n'));
    assert.deepStrictEqual(cut.local.disabledMcpjsonServers, ['rootsrv']);
    assert.strictEqual(cut.mcp.length, 1);
    assert.deepStrictEqual([cut.dirs, cut.deny], [[], []], 'no docs-root or memory row for an ancestor');
    assert.strictEqual(((cut.local.permissions || {}).additionalDirectories || []).length, 0);
    assert.deepStrictEqual([again.bytes, again.stamp], [cut.bytes, cut.stamp], 'a second update changes no byte');
});

test('an unmarked joined child and an unmarked standalone project write today\'s rows and no server row', POSIX_ONLY, () =>
{
    // The rows as <BASE> computes them: F3's for every stamped folder above, nothing for a server nobody ignores.
    const base = (work: string, rel: string) =>
    {
        const self = fs.realpathSync.native(at(work, rel));
        const anc = wsLib.stampedAncestors(self, { env: acct(work) });
        return [...new Set(wsLib.excludeGlobs(anc.flatMap((root, i) => wsLib.ancestorExcludes(root, { childIgnores: [], nearer: [self, ...anc.slice(0, i)] })), process.platform))].sort();
    };
    const read = (rel: string) => (work: string) => ({ local: json(LOCAL(work, rel)) || {}, base: base(work, rel) });
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); putMcpAt(work, '.', ['rootsrv']); fs.writeFileSync(path.join(at(work, 'web'), '.gitignore'), '.claude/\n.alfred/\n'); } },
        { at: 'api', after: read('api') },
        { at: 'web', after: read('web') },
    ], { account: true });
    for (const [i, rel] of [[1, 'api'], [2, 'web']] as const)
    {
        const got = stepAt(r.steps, i);
        assert.ok(got.base.length > 0, rel);
        assert.deepStrictEqual([...(got.local.claudeMdExcludes || [])].sort(), got.base, `${rel}:\n${outAt(r.outs, i)}`);
        assert.strictEqual(got.local.disabledMcpjsonServers, undefined, rel);
    }
});

// W3 Task 6: a project the root marks by hand releases itself at its own next update.
const markApi = (work: string) => edit(work, '.', (m) => wsLib.addIgnoredChild(m, 'api'));
const joinedApi = { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); fs.writeFileSync(path.join(at(work, 'api'), '.gitignore'), '.claude/\n.alfred/\n'); } };
const apiState = (work: string) =>
{
    const store = path.join(at(work, 'api'), '.alfred', 'stack');
    const stampFile = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
    return {
        rec: readOr(path.join(at(work, 'api'), '.alfred', 'workspace.json')),
        stamp: stampOf(work, 'api').replace(/^installed(-ms)?: .*$/gm, ''),
        local: readOr(LOCAL(work, 'api')),
        store: fs.existsSync(store) ? treeHash(store) : '',
        links: lineOf(stampOf(work, 'api'), 'links'),
        inherited: (require('./install/links.mts') as typeof import('./install/links.mts')).inherited(at(work, 'api'), stampLib.readLinks(stampFile)).length,
        canary: fs.existsSync(path.join(at(work, 'api'), '.claude', 'rules', 'alfred-rules.md')),
        rulesRow: wsLib.excludeGlobs([`${path.join(fs.realpathSync.native(at(work)), '.claude', 'rules')}${path.sep}`], process.platform)[0],
    };
};

test('an ignored project releases itself at its own update', POSIX_ONLY, () =>
{
    const r = scenario([joinedApi, { at: 'api', after: apiState }, update('api', { before: markApi, after: apiState }), update('api', { after: apiState })]);
    const [joined, cut, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(joined.links && joined.inherited > 0, `the joined child linked from above first:\n${outAt(r.outs, 1)}`);
    assert.strictEqual(JSON.parse(present(cut.rec, 'the file text')).parent, undefined, outAt(r.outs, 2));
    for (const key of ['own-picks', 'own-env', 'workspace-mcp']) assert.strictEqual(lineOf(cut.stamp, key), null, key);
    assert.strictEqual(cut.inherited, 0, 'each link is the project\'s own now');
    assert.match(outAt(r.outs, 2), /workspace: \.\. ignores this project - /);
    assert.match(outAt(r.outs, 2), /workspace: released api - /);
    assert.ok(JSON.parse(present(cut.local, 'the file text')).claudeMdExcludes.includes(cut.rulesRow), outAt(r.outs, 2));
    assert.strictEqual(cut.canary, true);
    assert.doesNotMatch(outAt(r.outs, 3), /ignores this project|released api/);
    assert.deepStrictEqual([again.rec, again.stamp, again.local, again.store], [cut.rec, cut.stamp, cut.local, cut.store], 'a second update changes no byte');
});

test('--print-plan releases nothing', POSIX_ONLY, () =>
{
    const r = scenario([joinedApi, { at: 'api', after: apiState },
        update('api', { before: markApi, args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')], after: apiState })]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.deepStrictEqual([after.rec, after.stamp, after.store], [before.rec, before.stamp, before.store], outAt(r.outs, 2));
});

test('a release that cannot finish freezes the workspace part', POSIX_ONLY, () =>
{
    const lock = (work: string) => path.join(at(work, 'api'), '.alfred', 'workspace.lock');
    const r = scenario([joinedApi, { at: 'api', after: apiState },
        update('api', { before: (work: string) => { markApi(work); fs.writeFileSync(lock(work), 'held\n'); }, after: (work: string) => { const s = apiState(work); fs.unlinkSync(lock(work)); return s; } }),
        update('api', { after: apiState })]);
    const [before, held, freed] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.match(outAt(r.outs, 2), /api could not be released \(.*\) - the next update retries/);
    assert.strictEqual(JSON.parse(present(held.rec, 'the file text')).parent, '..', 'the parent is still recorded');
    assert.strictEqual(held.links, before.links, 'no link was replaced');
    assert.strictEqual(r.codes[2], 0);
    assert.strictEqual(JSON.parse(present(freed.rec, 'the file text')).parent, undefined, outAt(r.outs, 3));
});

test('the switch at 0, and a same-repository entry, release nothing', POSIX_ONLY, () =>
{
    const off = scenario([joinedApi, { at: 'api' },
        update('api', { before: (work: string) => { markApi(work); setEnv(work, 'api', 'settings.local.json', { ALFRED_CODE_WORKSPACE: '0' }); }, after: apiState })]);
    assert.strictEqual(JSON.parse(present(stepAt(off.steps, 2).rec, 'the file text')).parent, '..', outAt(off.outs, 2));
    assert.doesNotMatch(outAt(off.outs, 2), /released api|ignores this project/);
    assert.ok(!(JSON.parse(present(stepAt(off.steps, 2).local, 'the file text')).claudeMdExcludes || []).includes(stepAt(off.steps, 2).rulesRow));
    const lib = (work: string) => path.join(at(work), 'lib');
    const same = scenario([
        { at: '.', after: (work: string) => { fs.mkdirSync(lib(work), { recursive: true }); } },
        { at: 'lib', after: (work: string) => { edit(work, '.', (m) => wsLib.addIgnoredChild(wsLib.setRole(m, 'root'), 'lib')); } },
        update('lib', { after: (work: string) => ({ local: json(path.join(lib(work), '.claude', 'settings.local.json')) || {}, rec: readOr(path.join(lib(work), '.alfred', 'workspace.json')) }) }),
    ], { prepare: (work: string) => rt.execCommand('git', ['init', '-q', at(work)]) });
    assert.ok(!(stepAt(same.steps, 2).local.claudeMdExcludes || []).some((g) => /\/\*\*$/.test(g)), outAt(same.outs, 2));
    assert.doesNotMatch(outAt(same.outs, 2), /released lib|ignores this project/);
});

// The keep, child side (workspace-child-stacks, Task 5): the root's `keptFor` entry for a child is read as one more inherited
// set whatever the child's state, and a root's run adds no link to a set-aside child.
const LOCAL_ARGS = ['--scope', 'local'];   // a local install is where the store and its links exist
const Y = 'npm';   // a second skill outside the closure of the root's always rules
const keepFor = (rel: string, lines: string[], { setAside = true } = {}) => (work: string) => edit(work, '.', (m) =>
{
    m.includeAsked = [rel];
    if (!setAside) m.includedChildren = [rel];
    m.keptFor = { [rel]: lines };
});
const keptState = (work: string) => ({ x: hasSkill(work, 'api', X), y: hasSkill(work, 'api', Y), record: readWorkspaceValues(at(work, 'api')) });

test('child: a line its parent kept for it is inherited, and its own ignore wins', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\nskill ${Y}\n`, after: (work: string) => { join(work, 'api'); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', Y)); } },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: keptState },
        update('.', { before: keepFor('api', [`skill ${X}`, `skill ${Y}`]), args: ['--drop', `skill ${X}`, '--drop', `skill ${Y}`], after: (work: string) => ({ store: fs.existsSync(path.join(at(work), '.alfred', 'stack', 'skills', X)) }) }),
        update('api', { after: keptState }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), { x: true, y: false, record: stepAt(r.steps, 1).record }, outAt(r.outs, 1));
    assert.strictEqual(stepAt(r.steps, 2).store, true, outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 3).x, true, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 3).y, false, 'its own ignore wins over the parent\'s keep');
    assert.deepStrictEqual(stepAt(r.steps, 3).record, stepAt(r.steps, 1).record, 'its ignores are unchanged');
});

test('child: a set-aside child included again keeps reading its kept lines', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => join(work, 'api') },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n` },
        update('.', { before: keepFor('api', [`skill ${X}`]), args: ['--drop', `skill ${X}`] }),
        update('api', { before: keepFor('api', [`skill ${X}`], { setAside: false }), after: keptState }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3).x, true, outAt(r.outs, 3));
});

test('child: a kept plugin line joins the child\'s inherited set', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, after: (work: string) => { join(work, 'api'); keepFor('api', ['plugin typescript-lsp'])(work); } },
        { at: 'api', args: LOCAL_ARGS },
        planStep('good.json'),
        update('api', { args: (work: string) => ['--print-plan', '--parent-plan', path.join(work, 'good.json')] }),
    ]);
    const plan = outAt(r.outs, 3).split('\n').find((l) => l.includes('plan plugins:')) || '';
    assert.match(plan, /\btypescript-lsp\b/, outAt(r.outs, 3));
});

test('child: a kept line is read through the manifest - renamed to its new name, a retired one dropped and named', POSIX_ONLY, () =>
{
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-child-source-'));
    try
    {
        (require('./clean-export.mts') as typeof import('./clean-export.mts')).cleanExport(path.join(import.meta.dirname, '..'), source);
        const file = path.join(source, 'meta', 'stack-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        manifest.renamed.skills = { ...manifest.renamed.skills, [`${X}-old`]: X };
        manifest.retired.skills = [...manifest.retired.skills, `${X}-gone`];
        fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
        const r = scenario([
            { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => { join(work, 'api'); keepFor('api', [`skill ${X}-old`, `skill ${X}-gone`])(work); } },
            { at: 'api', args: LOCAL_ARGS, source, sel: `${ROOT_SEL}skill ${X}\n` },
            update('api', { source, after: keptState }),
        ]);
        assert.match(outAt(r.outs, 1), new RegExp(`kept line skill ${X}-old read as skill ${X}$`, 'm'));
        assert.match(outAt(r.outs, 1), new RegExp(`kept line skill ${X}-gone dropped: retired$`, 'm'));
        assert.strictEqual(stepAt(r.steps, 2).x, true, outAt(r.outs, 2));
    }
    finally { fs.rmSync(source, { recursive: true, force: true }); }
});

test('refreshBelow adds no link to a set-aside child and removes its link to a dropped copy, and its excludes are written', POSIX_ONLY, () =>
{
    const links = (work: string) => ({ js: hasSkill(work, 'api', 'javascript'), x: hasSkill(work, 'api', X), y: hasSkill(work, 'api', Y) });
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${Y}\n`, after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${Y}\n`, after: links },
        update('.', {
            before: (work: string) => { keepFor('api', [])(work); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', Y)); plantGen(work, '.', 'alfred-architecture'); },
            args: ['--add', `skill ${X}`, '--drop', `skill ${Y}`],
            after: (work: string) => ({ ...links(work), want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api') }),
        }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), { js: true, x: false, y: true }, outAt(r.outs, 1));
    const got = stepAt(r.steps, 2);
    assert.deepStrictEqual([got.js, got.x, got.y], [true, false, false], outAt(r.outs, 2));
    for (const g of got.want) assert.ok(got.excludes.includes(g), `no exclude for ${g}`);
});
