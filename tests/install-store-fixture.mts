// Workspace stage 3, Task 2: the home, the move and the links in one project - the store in `.alfred/stack/<kind>` where
// git cannot commit a link, one link per item in `.claude/<kind>`, the stamp's `links:` line.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { hashItem } from '../scripts/install/library.mts';
import { execCommand } from '../scripts/install/runtime.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as workspace from '../scripts/install/workspace.mts';
import { seedRun, present } from '../scripts/seed-sandbox.mts';

export type EnvVars = Record<string, string | undefined>;
export const SELECTION = 'skill markdown-style\nskill javascript\nagent evidence-gatherer\n';
export const COPY: EnvVars = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
export const ROUTES: [string, EnvVars][] = [['plugin', {}], ['copy', COPY]];
export const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
export const store = (repo: string, kind: string, name = '') => path.join(repo, '.alfred', 'stack', kind, name);
export const claude = (repo: string, kind: string, name = '') => path.join(repo, '.claude', kind, name);
export const lstat = (p: string): fs.Stats | null => { try { return fs.lstatSync(p); } catch { return null; } };
// An entry the run must have left in a folder: a failure where there is none.
export const statOf = (p: string): fs.Stats => present(lstat(p), `${p} exists`);
export const ledgerFiles = (repo: string): Record<string, string> => present(stamp.readLedger(stampOf(repo)), 'the ledger').files ?? {};
export const libraryOf = (repo: string) => present(stamp.readLibrary(stampOf(repo)), 'the library record');
export const ignoreClaude = (repo: string) => fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/\n');
// The tree's state: every file's hash under .claude/skills, .claude/agents and the store, links read as links.
export function tree(repo: string)
{
    const out: Record<string, string | null> = {};
    const walk = (dir: string, rel: string): void =>
    {
        for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })())
        {
            const at = path.join(dir, e.name);
            if (e.isSymbolicLink()) out[`${rel}/${e.name}`] = `-> ${fs.readlinkSync(at)}`;
            else if (e.isDirectory()) walk(at, `${rel}/${e.name}`);
            else out[`${rel}/${e.name}`] = hashItem(at);
        }
    };
    walk(path.join(repo, '.claude', 'skills'), 'cs');
    walk(path.join(repo, '.claude', 'agents'), 'ca');
    walk(path.join(repo, '.alfred', 'stack'), 'st');
    return out;
}
export const lineOf = (text: string, key: string): string | null => ((new RegExp(`^${key}: ?(.*)$`, 'm').exec(text) || [])[1] ?? null);
// The value of a stamp line the run must have written: a failure where there is none.
export const lineIn = (text: string, key: string): string => present(lineOf(text, key), `the ${key} line`);
export const bare = (text: string) => text.split('\n').filter((l) => !/^installed(-ms)?:/.test(l)).join('\n');
// Workspace stage 3, Task 4: the joined child. `ws` is a plain folder (no repository, so every kind is linkable) holding
// the root, and `ws/api` a child below it in its own repository; every run is at local scope. A step: { at, act, sel, args, before(ws), after(ws) }.
export const KID_SEL = 'skill javascript\nrule alfred-security\n';
// A joined child is its own repository (workspace-tree.mts joinVerdict refuses a same-repository or a plain folder).
export const gitInit = (dir: string): void => { fs.mkdirSync(dir, { recursive: true }); execCommand('git', ['init', '-q', dir]); };
// A step of `child`: where it runs (`at`), what (`act`), its selection, env and flags, a hook before the run and what it answers after.
export interface ChildStep<Answer>
{
    at?: string; act?: string; sel?: string; env?: EnvVars; args?: string[] | ((ws: string, work: string) => string[]);
    before?: (ws: string, work: string) => unknown; after?: (ws: string) => Answer;
}
export interface ChildOptions { prepare?: (ws: string) => void }
export type Seeded<Steps> = Omit<ReturnType<typeof seedRun<null, unknown>>, 'steps'> & { steps: Steps };
// The answers come back as a tuple: the answer type of each step, read from its `after`.
export function child<Answers extends unknown[]>(steps: { [Step in keyof Answers]: ChildStep<Answers[Step]> }, options?: ChildOptions): Seeded<{ [Step in keyof Answers]: Answers[Step] | null }>;
export function child(steps: ChildStep<unknown>[], { prepare = () => {} }: ChildOptions = {}): Seeded<unknown[]>
{
    return seedRun<null, unknown>(steps.map((s) => s.act || 'install'), '', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]),
        cwds: steps.map((s) => path.join('ws', ...(s.at && s.at !== '.' ? s.at.split('/') : []))),
        env: steps.map((s) => ({ ALFRED_CODE_WORKSPACE: '1', ...(s.env || {}) })),
        args: steps.map((s, i) => (repo, work) =>
        {
            const ws = path.join(work, 'ws');
            if (s.before) s.before(ws, work);
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, s.sel ?? KID_SEL);
            const act = s.act || 'install';
            return [...(act === 'install' ? ['--selection', sel, '--scope', 'local'] : act === 'update' ? ['--installed-only', '--scope', 'local'] : []), ...(typeof s.args === 'function' ? s.args(ws, work) : s.args || [])];
        }),
        prepare: (repo, work) => { gitInit(path.join(work, 'ws', 'api')); prepare(path.join(work, 'ws')); },
        each: (repo, i) => { const after = steps[i]?.after; return after ? after(path.join(path.dirname(repo), 'ws')) : null; },
    });
}
export const joinTo = (rel: string) => (ws: string): void =>
{
    assert.ok(workspace.writeWorkspace(path.join(ws, rel), (m) => workspace.setParent(m, '..')).ok);
    assert.ok(workspace.writeWorkspace(ws, (m) => workspace.addChild(m, rel)).ok);
};
export const joinApi = joinTo('api');
export const linkOf = (dir: string, kind: string, name: string): string | null => { const st = lstat(claude(dir, kind, name)); return st && st.isSymbolicLink() ? fs.realpathSync.native(claude(dir, kind, name)) : null; };
export const OWN_PICK = 'npm';
export const inRoot = (got: { rootStore: string | null }, p: string | null): boolean => Boolean(p && got.rootStore) && p !== null && p.startsWith((got.rootStore ?? '') + path.sep);
// Workspace stage 4c: the library rules live in .alfred/stack/rules, where the rule loader sends them from.
export const ALWAYS_RULES = ['alfred-interaction', 'alfred-preferences', 'alfred-docs-root', 'alfred-security', 'alfred-quality-gates', 'alfred-navigation', 'markdown-docs'];
export const RULE_SEL = `${SELECTION}${ALWAYS_RULES.map((r) => `rule ${r}\n`).join('')}`;
export const ruleNames = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)) : []);
// The old shape: every stamped rule back in .claude/rules, as an install before this stage left it.
export const unmove = (repo: string): void => { fs.mkdirSync(claude(repo, 'rules'), { recursive: true }); for (const n of ruleNames(store(repo, 'rules'))) fs.renameSync(store(repo, 'rules', `${n}.md`), claude(repo, 'rules', `${n}.md`)); };
