// TEST HELPER (not shipped): the scenario runner, the readers and the constants the install-workspace-*.test.mts suites share.
// Nothing here asserts.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as rt from '../scripts/install/runtime.mts';
import * as selectionLib from '../scripts/install/selection.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import * as variablesLib from '../scripts/install/variables.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { heldValues } from './variables-fixture.mts';
import { seedRun, present, treeHash } from '../scripts/seed-sandbox.mts';

export type EnvVars = Record<string, string | undefined>;

export const SEED = path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js');
export const CLI = path.join(import.meta.dirname, '..', 'scripts', 'workspace.js');

export interface Permissions { deny?: string[]; additionalDirectories?: string[] }
// A JSON file a run wrote: the keys this file reads.
export interface JsonFile
{
    env?: Record<string, string>; claudeMdExcludes?: string[]; mcpServers?: Record<string, unknown>; permissions?: Permissions;
    projects?: Record<string, { mcpServers?: Record<string, unknown> } | undefined>;
    pluginConfigs?: Record<string, { options?: Record<string, unknown> } | undefined>;
    [key: string]: unknown;
}

export const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
export const ROOT_SEL = 'skill javascript\nrule alfred-security\nrule alfred-navigation\n';
export const X = 'sqlite';   // outside the closure of the root's always rules (markdown-docs pulls markdown-style and docs-as-code)
export const OWN = 'npm';
export const SC = 'ALFRED_CODE_SCORING';
export const LEVEL = 'ALFRED_CODE_SCORING_LEVEL';

export const at = (work: string, rel = '.') => path.join(work, 'ws', ...(rel === '.' ? [] : rel.split('/')));
// The workspace is on by default since 3.0.0 (D9); every case here still pins it, so a launch 0 in the caller's env cannot freeze it - the kill-switch cases at 0.
export const acct = (work: string): Record<string, string> => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
export function readOr(file: string): string | null;
export function readOr(file: string, fallback: string): string;
export function readOr(file: string, fallback: string | null = null): string | null { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } }
export const json = (file: string): JsonFile | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
export const stampOf = (work: string, rel?: string) => readOr(path.join(at(work, rel), '.claude', 'alfred-code.stamp'), '');
export const lineOf = (text: string, key: string): string | null => { const m = new RegExp(`^${key}: ?(.*)$`, 'm').exec(text); return m ? (m[1] ?? null) : null; };
export const hasSkill = (work: string, rel: string, name: string) => fs.existsSync(path.join(at(work, rel), '.claude', 'skills', name, 'SKILL.md'));
export const envOf = (work: string, rel: string, file = 'settings.json'): Record<string, string> => ((json(path.join(at(work, rel), '.claude', file)) || {}).env || {});
// The stack's variables (D5): a project's own held file (variables.json, or an unconverted .variables), a value set through the CLI's library, and what a project reads.
export const varsOf = (work: string, rel: string): Record<string, string> => heldValues(path.join(at(work, rel), '.alfred'));
// The file an older install held: this tree's install writes variables.json, so an old-state case turns it into the dotenv `.variables` of 3.28.0 and
// earlier, holding the same values, and returns its path.
export const asOldFile = (work: string, rel: string): string =>
{
    const dir = path.join(at(work, rel), '.alfred');
    const values = heldValues(dir);
    const old = path.join(dir, '.variables');
    fs.rmSync(path.join(dir, 'variables.json'), { force: true });
    fs.writeFileSync(old, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
    return old;
};
export const setVar = (work: string, rel: string, values: Record<string, string>) => assert.deepStrictEqual(variablesLib.set(at(work, rel), Object.entries(values).map(([k, v]) => `${k}=${v}`), { env: acct(work), log: () => {} }).refused, []);
export const effectiveOf = (work: string, rel: string): Record<string, unknown> => Object.fromEntries(variablesLib.show(at(work, rel), { env: acct(work) }).map((r) => [r.key, r.value]));
export const excludesOf = (work: string, rel: string): string[] => (json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {}).claudeMdExcludes || [];
// Workspace stage 4c: a moved folder's library rules are sent by the loader and get no row; a generated rule in its
// .claude/rules still does, so these cases plant one and read the rows of what sits natively there.
export const { GENERATED_FILES } = selectionLib;
export const plantGen = (work: string, rel: string, name = 'alfred-project-awareness'): void =>
{
    fs.mkdirSync(path.join(at(work, rel), '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(at(work, rel), '.claude', 'rules', `${name}.md`), `# ${name}\n`);
};
export const ruleGlobs = (work: string, rel: string): string[] => (fs.existsSync(path.join(at(work, rel), '.claude', 'rules')) ? fs.readdirSync(path.join(at(work, rel), '.claude', 'rules')) : [])
    .filter((f) => GENERATED_FILES.has(f.replace(/\.md$/, ''))).map((f) => present(wsLib.excludeGlobs([path.join(at(work, rel), '.claude', 'rules', f)], process.platform)[0], `a glob for ${f}`));
export const setEnv = (work: string, rel: string, file: string, values: Record<string, string>): void =>
{
    const f = path.join(at(work, rel), '.claude', file);
    const data = json(f) || {};
    data.env = { ...(data.env || {}), ...values };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
};

export function layout(work: string, { rootRepo = true }: { rootRepo?: boolean } = {}): void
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
export function join(work: string, rel: string, { dataRoot, parent = '.' }: { dataRoot?: string; parent?: string } = {}): void
{
    const depth = rel.split('/').length - (parent === '.' ? 0 : parent.split('/').length);
    const up = Array.from({ length: depth }, () => '..').join('/');
    assert.ok(wsLib.writeWorkspace(at(work, rel), (m) => wsLib.setParent(m, up), { dataRoot }).ok);
    const childRel = parent === '.' ? rel : rel.slice(parent.length + 1);
    assert.ok(wsLib.writeWorkspace(at(work, parent), (m) => wsLib.addChild(m, childRel)).ok);
}
export const edit = (work: string, rel: string, mutate: Parameters<typeof wsLib.writeWorkspace>[1], dataRoot?: string) => assert.ok(wsLib.writeWorkspace(at(work, rel), mutate, { dataRoot }).ok);
// The record's own text is the subject: a key the reader does not know, added by hand to workspace.json.
export const addKey = (work: string, rel: string, key: string, value: unknown): void =>
{
    const f = path.join(at(work, rel), '.alfred', 'workspace.json');
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    data[key] = value;
    fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
};

// One sandbox, one step per entry: { at, act, sel, args: [] | (work: string) => [], env, before(work), after(work) }.
export interface Step<Answer>
{
    at?: string; act?: string; sel?: string; seed?: string; source?: string; env?: EnvVars; args?: string[] | ((work: string) => string[]);
    before?: (work: string) => unknown; after?: (work: string) => Answer;
}
export interface ScenarioOptions { plugins?: string; prepare?: (work: string) => void; account?: boolean; failOk?: boolean; rootRepo?: boolean }
export type Seeded<Steps> = Omit<ReturnType<typeof seedRun<null, unknown>>, 'steps'> & { steps: Steps };
// The answers come back as a tuple: the answer type of each step, read from its `after`.
export function scenario<Answers extends unknown[]>(steps: { [Index in keyof Answers]: Step<Answers[Index]> }, options?: ScenarioOptions): Seeded<{ [Index in keyof Answers]: Answers[Index] | null }>;
export function scenario(steps: Step<unknown>[], { plugins = PLUGINS, prepare = () => {}, account = false, failOk = false, rootRepo = true }: ScenarioOptions = {}): Seeded<unknown[]>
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
export const update = <Answer = null,>(rel: string, extra: Step<Answer> = {}): Step<Answer> => ({ at: rel, act: 'update', ...extra, args: (work: string) => ['--installed-only', ...(typeof extra.args === 'function' ? extra.args(work) : extra.args || [])] });
export const planStep = (file: string) => update('.', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, file)] });
// A workspace.js verb run as a step: seedRun hands it --source <this tree>, and the verb ignores --selection.
export const cli = <Answer = null,>(verb: string, extra: Step<Answer> = {}): Step<Answer> => ({ at: '.', seed: CLI, act: verb, ...extra, args: (work: string) => ['--root', '.', ...(typeof extra.args === 'function' ? extra.args(work) : extra.args || [])] });
export const LOCAL = (work: string, rel: string) => path.join(at(work, rel), '.claude', 'settings.local.json');

// Stage 6 M6 (3.12): a whole hook a joined child's off-list names by hand stays off through its updates - the parent's
// set no longer adds it back - while a walk's answer (an --add of the hook) still turns it on.
export const OFF = 'ALFRED_CODE_HOOKS_OFF';

// ------------------------------------------------------------------ the cascade (plan Task 12)
export 
const tree = (work: string, rel: string) => treeHash(path.join(at(work, rel), '.claude')) + treeHash(path.join(at(work, rel), '.alfred'));
export const ledgerRowsOf = (work: string, rel: string, arrayPath: string): string[] => Object.keys(stampLib.readLedger(path.join(at(work, rel), '.claude', 'alfred-code.stamp'))?.settings?.['settings.local.json'] ?? {})
    .filter((r) => r.startsWith(`${arrayPath}[`));
