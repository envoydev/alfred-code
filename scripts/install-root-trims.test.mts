// A workspace top root lists a skill it links only for its children by name alone (root-children-only-picks, Task 3): a
// `skillOverrides` key `"<name>": "name-only"` beside the `<rel>:<name>` hide keys. Each case runs the real installer over a
// root and its children in a temp tree; the children are laid down after the root's install, as in install-root-hides.test.mts.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as childHide from './install/child-hide.mts';
import * as childrenOnly from './install/children-only-read.mts';
import { NAME_ONLY, ROOT_SKILLS, trimLogLine } from './install/children-only-constants.mts';
import * as rt from './install/runtime.mts';
import * as settingsKeys from './install/settings-keys.mts';
import { SKILL_SHOWN } from './install/settings-keys-constants.mts';
import * as stampLib from './install/stamp-command.mts';
import { seedRun, POSIX_ONLY } from './seed-sandbox.mts';
import { putWorkspace } from './workspace-fixture.mts';

const SELECTION = 'skill javascript\n';
const SCOPE = ['--scope', 'local'];
const UPDATE = [...SCOPE, '--installed-only'];
const OFF = 'off';
const ON = { ALFRED_CODE_WORKSPACE: '1' };
const WEB = 'web';
const API = 'api';
const WEB_SKILLS = ['angular-conventions', 'typescript'];
const API_SKILLS = ['csharp', 'dotnet-testing'];
const TRIMMED = [...WEB_SKILLS, ...API_SKILLS];
const KID_PICKS: Record<string, string[]> = { [WEB]: WEB_SKILLS, [API]: API_SKILLS };

// The keys of settings.local.json this file reads.
interface LocalSettings { skillOverrides?: Record<string, string>; [key: string]: unknown }
// What a step reads back after a run: the keys and their ledger rows.
interface Seen { over: Record<string, string>; rows: string[] }
interface KidOptions { shareRepo?: boolean; picks?: string[]; links?: string[]; stampText?: string | null }
interface LayOptions { kids?: Record<string, KidOptions>; shared?: string[] }
interface RunOptions<Step>
{
    env?: Record<string, string | undefined> | Record<string, string | undefined>[]; args?: (string[] | null)[]; lay?: LayOptions;
    after?: (repo: string, step: number) => Step;
}
// What trimWant and skillKeys take and give: the members of the run's context this file sets.
interface TrimContext
{
    workspace: { on: boolean; parent?: string }; projectRoot: string; env: Record<string, string>; configDir: string; dataInfo: { root: string };
    source: { dir: string } | null; linkedSkills: string[]; claudeDir?: string;
}
interface TrimWant { want: Record<string, string>; said: string[] }
// install/ JavaScript modules have inferred types that do not hold here (the ledger's `settings` reads as `null`): the members this file uses.
interface StampApi { readLedger(file: string): { settings: Record<string, Record<string, string> | undefined> } | null }
interface SettingsKeysApi { keyRow(key: string, name: string): string }
interface ChildrenOnlyApi { trimWant(ctx: TrimContext): TrimWant }
interface ChildHideApi { skillKeys(ctx: TrimContext): TrimWant }
const stamp = stampLib as unknown as StampApi;
const keys = settingsKeys as unknown as SettingsKeysApi;
const trimmer = childrenOnly as unknown as ChildrenOnlyApi;
const hider = childHide as unknown as ChildHideApi;

// One step's answer of a seeded run, and one step's output: a failure where there is none.
const stepAt = <Step,>(steps: readonly Step[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined, `step ${index} answered`);
    return step;
};
const outAt = (outs: readonly string[], index: number): string => stepAt(outs, index);

const localOf = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
const stampOf = (repo: string): string => path.join(repo, '.claude', 'alfred-code.stamp');
const readJson = (file: string): LocalSettings | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as LocalSettings; } catch { return null; } };
const overrides = (repo: string): Record<string, string> => (readJson(localOf(repo)) || {}).skillOverrides || {};
const ledgerRows = (repo: string): string[] => Object.keys((stamp.readLedger(stampOf(repo)) || { settings: {} }).settings['settings.local.json'] || {});
const hasRow = (repo: string, name: string): boolean => ledgerRows(repo).includes(keys.keyRow('skillOverrides', name));
const trimKeys = (over: Record<string, string>): string[] => Object.keys(over).filter((key) => over[key] === NAME_ONLY).sort();
const rootLinks = (repo: string): string[] => fs.readdirSync(path.join(repo, '.claude', 'skills'));

// One child, a project of its own: its stamp with the links it holds and its own picks, real links into the root's store.
function putChild(repo: string, rel: string, { shareRepo = false, picks = KID_PICKS[rel] || [], links = ['javascript', ...picks], stampText = null }: KidOptions = {}): void
{
    const at = path.join(repo, rel);
    const skills = path.join(at, '.claude', 'skills');
    fs.mkdirSync(skills, { recursive: true });
    fs.writeFileSync(path.join(at, '.claude', 'alfred-code.stamp'), stampText !== null ? stampText
        : `seats-route: plugin\nown-picks: ${picks.map((name) => `skill/${name}`).join(',')}\nlinks: ${links.map((name) => `skills/${name}=symlink`).join(',')}\n`);
    for (const name of links) fs.symlinkSync(path.relative(skills, path.join(repo, '.alfred', 'stack', 'skills', name)), path.join(skills, name), 'dir');
    fs.writeFileSync(path.join(at, '.gitignore'), '.claude/\n.alfred/\n');
    if (!shareRepo) rt.execCommand('git', ['init', '-q', at]);
    putWorkspace(at, { parent: '..' });
}

function layChildren(repo: string, options: LayOptions = {}): void
{
    const rels = Object.keys(options.kids || KID_PICKS);
    for (const rel of rels) putChild(repo, rel, { ...(options.kids || {})[rel], shareRepo: (options.shared || []).includes(rel) });
    putWorkspace(repo, { children: rels, includeAsked: rels, includedChildren: rels });
}

const seen = (repo: string): Seen => ({ over: overrides(repo), rows: ledgerRows(repo).filter((row) => row.startsWith('skillOverrides{')) });
const run = <Step = Seen,>(actions: string[], { env = ON, args = [], lay = {}, after = seen as unknown as (repo: string, step: number) => Step }: RunOptions<Step> = {}) =>
    seedRun<null, Step>(actions, SELECTION, {
        args: [SCOPE, ...actions.slice(1).map((_, i) => args[i] || UPDATE)], env,
        each: (repo: string, i: number) => { if (i === 0) layChildren(repo, lay); return after(repo, i); },
    });

test('a top root with an Angular child and a .NET child lists their skills by name, with a row for each key', POSIX_ONLY, () =>
{
    const { outs, steps } = run(['install', 'update'], { after: (repo, i) => ({ ...seen(repo), links: i ? rootLinks(repo) : [] }) });
    assert.deepStrictEqual(stepAt(steps, 0).over, {}, 'the children were not there at the install');
    for (const name of TRIMMED)
    {
        assert.strictEqual(stepAt(steps, 1).over[name], NAME_ONLY, `${name}: ${outAt(outs, 1)}`);
        assert.ok(stepAt(steps, 1).rows.includes(settingsKeys.keyRow('skillOverrides', name)), `${name} has its ledger row`);
        assert.ok(stepAt(steps, 1).links.includes(name), `${name} stays linked at the root`);
    }
    assert.strictEqual(stepAt(steps, 1).over[`${WEB}:angular-conventions`], SKILL_SHOWN, 'a trimmed skill\'s child key shows the child\'s copy in full');
    for (const key of Object.keys(stepAt(steps, 1).over).filter((candidate) => candidate.includes(':')))
        assert.strictEqual(stepAt(steps, 1).over[key], trimKeys(stepAt(steps, 1).over).includes(key.slice(key.lastIndexOf(':') + 1)) ? SKILL_SHOWN : OFF, key);
    assert.strictEqual(stepAt(steps, 1).rows.length, Object.keys(stepAt(steps, 1).over).length, 'one ledger row a key');
    assert.ok(trimKeys(stepAt(steps, 1).over).every((name) => !['habits-clarify', 'task-solve'].includes(name)), 'a locked skill is never trimmed');
    assert.match(outAt(outs, 1), new RegExp(trimLogLine('typescript').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('a re-run changes no byte of settings.local.json or the stamp', POSIX_ONLY, () =>
{
    const bytes = (repo: string): [string, string | undefined] => [fs.readFileSync(localOf(repo), 'utf8'), (/^managed-settings: .*$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[0]];
    const { outs, steps } = run(['install', 'update', 'update', 'update'], { after: bytes });
    const ledgerLine = stepAt(steps, 1)[1];
    assert.ok(ledgerLine !== undefined, 'the stamp holds a managed-settings line');
    assert.match(ledgerLine, /skillOverrides\{/);
    assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1));
    assert.deepStrictEqual(stepAt(steps, 3), stepAt(steps, 1));
    assert.ok(!/listed by name at the root/.test(outAt(outs, 2)), 'a re-run says nothing about a key it already holds');
});

test('a user "on" for a skill the run would trim stays and gets no row; a key set after a trim is not claimed either', POSIX_ONLY, () =>
{
    const { steps } = run(['install', 'update', 'update'], {
        after: (repo, i) =>
        {
            if (i === 0) fs.writeFileSync(localOf(repo), JSON.stringify({ skillOverrides: { typescript: 'on' } }));
            if (i === 1) fs.writeFileSync(localOf(repo), JSON.stringify({ ...readJson(localOf(repo)), skillOverrides: { ...overrides(repo), csharp: 'on' } }));
            return { ...seen(repo), hasTs: hasRow(repo, 'typescript'), hasCs: hasRow(repo, 'csharp') };
        },
    });
    assert.strictEqual(stepAt(steps, 1).over.typescript, 'on');
    assert.strictEqual(stepAt(steps, 1).hasTs, false);
    assert.strictEqual(stepAt(steps, 2).over.csharp, 'on', 'a value the user changed stays theirs');
    assert.strictEqual(stepAt(steps, 2).hasCs, false, 'and its row is dropped');
    assert.strictEqual(stepAt(steps, 2).over['angular-conventions'], NAME_ONLY);
});

const childKeysOf = (over: Record<string, string>): string[] => Object.keys(over).filter((key) => key.includes(':')).sort();
const childKeyOf = (name: string): string => `${name in Object.fromEntries(API_SKILLS.map((skill) => [skill, 1])) ? API : WEB}:${name}`;

test('ALFRED_CODE_ROOT_SKILLS=all after a trim removes exactly the trim keys, keeps every <rel>:<name> key, and puts the trimmed skills\' child keys back to off', POSIX_ONLY, () =>
{
    const { outs, steps } = run(['install', 'update', 'update'], { env: [ON, ON, { ...ON, [ROOT_SKILLS.key]: ROOT_SKILLS.all }] });
    assert.deepStrictEqual(trimKeys(stepAt(steps, 1).over).filter((name) => TRIMMED.includes(name)), [...TRIMMED].sort());
    assert.deepStrictEqual(trimKeys(stepAt(steps, 2).over), [], outAt(outs, 2));
    assert.deepStrictEqual(childKeysOf(stepAt(steps, 2).over), childKeysOf(stepAt(steps, 1).over), 'the <rel>:<name> keys stay');
    assert.ok(childKeysOf(stepAt(steps, 1).over).length > TRIMMED.length);
    for (const name of TRIMMED)
    {
        assert.strictEqual(stepAt(steps, 1).over[childKeyOf(name)], SKILL_SHOWN, `${name}: on while it is trimmed`);
        assert.strictEqual(stepAt(steps, 2).over[childKeyOf(name)], OFF, `${name}: back to off with the switch`);
    }
    for (const key of childKeysOf(stepAt(steps, 2).over)) assert.strictEqual(stepAt(steps, 2).over[key], OFF, `${key} after the switch`);
    assert.strictEqual(stepAt(steps, 2).rows.length, Object.keys(stepAt(steps, 2).over).length, 'one ledger row a key, the rewritten ones too');
});

test('a trimmed skill\'s child key is on and goes back to off with the all switch, and to on again without it', POSIX_ONLY, () =>
{
    const key = childKeyOf('typescript');
    const { steps } = run(['install', 'update', 'update', 'update'], { env: [ON, ON, { ...ON, [ROOT_SKILLS.key]: ROOT_SKILLS.all }, ON] });
    assert.deepStrictEqual(steps.slice(1).map((step) => step.over[key]), [SKILL_SHOWN, OFF, SKILL_SHOWN]);
    assert.ok(stepAt(steps, 1).rows.includes(settingsKeys.keyRow('skillOverrides', key)));
    assert.deepStrictEqual(stepAt(steps, 3), stepAt(steps, 1), 'the round trip leaves the file and its rows as the first trim wrote them');
});

test('a user\'s own <rel>:<name> value stays through a trim and through the all switch, with no row', POSIX_ONLY, () =>
{
    const mine = childKeyOf('typescript');
    const { steps } = run(['install', 'update', 'update'], {
        env: [ON, ON, { ...ON, [ROOT_SKILLS.key]: ROOT_SKILLS.all }],
        after: (repo, i) =>
        {
            if (i === 0) fs.writeFileSync(localOf(repo), JSON.stringify({ skillOverrides: { [mine]: OFF } }));
            return { ...seen(repo), mineRow: hasRow(repo, mine) };
        },
    });
    for (const i of [1, 2]) { assert.strictEqual(stepAt(steps, i).over[mine], OFF, `step ${i}`); assert.strictEqual(stepAt(steps, i).mineRow, false); }
    assert.strictEqual(stepAt(steps, 1).over[childKeyOf('angular-conventions')], SKILL_SHOWN, 'the other trimmed skills\' child keys are still on');
});

test('a user\'s bare "on" keeps the skill\'s child key off, so the skill is never listed in full twice', POSIX_ONLY, () =>
{
    const { steps } = run(['install', 'update'], { after: (repo, i) => { if (i === 0) fs.writeFileSync(localOf(repo), JSON.stringify({ skillOverrides: { typescript: 'on' } })); return { ...seen(repo), hasTs: hasRow(repo, childKeyOf('typescript')) }; } });
    assert.strictEqual(stepAt(steps, 1).over.typescript, 'on');
    assert.strictEqual(stepAt(steps, 1).over[childKeyOf('typescript')], OFF);
    assert.strictEqual(stepAt(steps, 1).hasTs, true, 'the child key is the stack\'s, at off');
    assert.strictEqual(stepAt(steps, 1).over[childKeyOf('angular-conventions')], SKILL_SHOWN);
});

test('a root file that ends the trim puts the child key back to off, and takes the bare key out', POSIX_ONLY, () =>
{
    const key = childKeyOf('typescript');
    const { steps } = run(['install', 'update', 'update'], {
        after: (repo, i) =>
        {
            if (i === 1) { fs.mkdirSync(path.join(repo, 'src', 'app'), { recursive: true }); fs.writeFileSync(path.join(repo, 'src', 'app', 'x.ts'), ''); }
            return { ...seen(repo), keyRow: hasRow(repo, key) };
        },
    });
    assert.deepStrictEqual([stepAt(steps, 1).over.typescript, stepAt(steps, 1).over[key]], [NAME_ONLY, SKILL_SHOWN]);
    assert.strictEqual(stepAt(steps, 2).over[key], OFF);
    assert.strictEqual(stepAt(steps, 2).keyRow, true, 'with its row');
    assert.strictEqual(stepAt(steps, 2).over.typescript, undefined, 'the bare key is gone');
});

test('an uninstall takes the trim keys out and leaves the user\'s', POSIX_ONLY, () =>
{
    const { steps } = run(['install', 'update', 'uninstall'], {
        args: [null, SCOPE],
        after: (repo, i) => { if (i === 0) fs.writeFileSync(localOf(repo), JSON.stringify({ skillOverrides: { mine: OFF } })); return overrides(repo); },
    });
    assert.ok(TRIMMED.every((name) => stepAt(steps, 1)[name] === NAME_ONLY), JSON.stringify(stepAt(steps, 1)));
    assert.deepStrictEqual(stepAt(steps, 2), { mine: OFF });
});

test('a garbage settings.local.json gets no write', POSIX_ONLY, () =>
{
    const garbage = '{ not json';
    const { steps } = run(['install', 'update'], { after: (repo, i) => { if (i === 0) fs.writeFileSync(localOf(repo), garbage); return fs.readFileSync(localOf(repo), 'utf8'); } });
    assert.strictEqual(stepAt(steps, 1), garbage);
});

test('a same-repository child stops every trim key: its sessions read the root\'s bare keys', POSIX_ONLY, () =>
{
    const { outs, steps } = run(['install', 'update'], { lay: { shared: [API] } });
    assert.deepStrictEqual(trimKeys(stepAt(steps, 1).over), [], `${JSON.stringify(stepAt(steps, 1).over)}`);
    assert.match(outAt(outs, 1), new RegExp(`  skills: nothing listed by name at the root - ${API} shares its repository`));
    assert.strictEqual(stepAt(steps, 1).over[`${WEB}:typescript`], OFF, 'the hide keys are written all the same');
});

test('a child, run on its own, writes no trim key', () =>
{
    const wanted = trimmer.trimWant({ workspace: { parent: '..', on: true }, projectRoot: '/none', env: {}, configDir: '/none', dataInfo: { root: '/none' }, source: { dir: '/none' }, linkedSkills: TRIMMED });
    assert.deepStrictEqual(wanted, { want: {}, said: [] });
});

// A root and its children laid down by hand, for the cases that call trimWant with a snapshot of their own.
function bareRoot(options: LayOptions = {}): { work: string; repo: string }
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'root-trims-'));
    const repo = path.join(work, 'repo');
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    rt.execCommand('git', ['init', '-q', repo]);
    fs.writeFileSync(stampOf(repo), 'seats-route: plugin\nown-picks: \n');
    layChildren(repo, options);
    return { work, repo };
}
const ctxOf = (repo: string, work: string, sourceDir: string): TrimContext => ({
    workspace: { on: true }, projectRoot: repo, env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct') }, configDir: path.join(work, 'acct'),
    dataInfo: { root: path.join(repo, '.alfred') }, source: { dir: sourceDir }, linkedSkills: TRIMMED, claudeDir: path.join(repo, '.claude'),
});
const REPO_ROOT = path.join(import.meta.dirname, '..');

test('trimWant reads the run\'s snapshot: the shipped one trims, one with no catalog trims nothing and says which file', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        assert.deepStrictEqual(Object.keys(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)).want).sort(), [...TRIMMED].sort());
        const empty = path.join(work, 'snapshot');
        fs.mkdirSync(path.join(empty, 'meta'), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, 'meta', 'evidence.json'), path.join(empty, 'meta', 'evidence.json'));
        assert.deepStrictEqual(trimmer.trimWant(ctxOf(repo, work, empty)), { want: {}, said: ['!! workspace: meta/stack-graph.json could not be read - no skill is trimmed to its name this run'] });
        fs.writeFileSync(path.join(empty, 'meta', 'stack-graph.json'), '{ not json');
        const [said] = trimmer.trimWant(ctxOf(repo, work, empty)).said;
        assert.ok(said !== undefined, 'the run says why');
        assert.match(said, /meta\/stack-graph\.json could not be read/);
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a root whose own files hold a .ts file under src/ keeps typescript and angular-conventions in full', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        fs.mkdirSync(path.join(repo, 'src', 'app'), { recursive: true });
        fs.writeFileSync(path.join(repo, 'src', 'app', 'main.ts'), '');
        assert.deepStrictEqual(Object.keys(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)).want).sort(), [...API_SKILLS].sort());
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a file past the depth cap in the root\'s own tree trims nothing and says so; a child\'s deep tree does not', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        const deep = (base: string): void => { fs.mkdirSync(path.join(base, 'a', 'b', 'c', 'd', 'e', 'f'), { recursive: true }); fs.writeFileSync(path.join(base, 'a', 'b', 'c', 'd', 'e', 'f', 'g.ts'), ''); };
        deep(path.join(repo, WEB));
        assert.strictEqual(Object.keys(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)).want).length, TRIMMED.length, 'inside a child the depth is the child\'s own');
        deep(path.join(repo, 'tools'));
        assert.deepStrictEqual(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)), { want: {}, said: ['!! workspace: the root\'s file walk stopped at depth 6 - no skill is trimmed to its name this run'] });
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a deep clone of its own below the root leaves the root\'s cap and signals alone', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        const clone = path.join(repo, 'vendor', 'clone');
        fs.mkdirSync(path.join(clone, 'a', 'b', 'c', 'd', 'e', 'f'), { recursive: true });
        fs.writeFileSync(path.join(clone, 'a', 'b', 'c', 'd', 'e', 'f', 'g.ts'), '');
        rt.execCommand('git', ['init', '-q', clone]);
        assert.deepStrictEqual(Object.keys(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)).want).sort(), [...TRIMMED].sort());
        fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });
        assert.deepStrictEqual(Object.keys(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)).want).sort(), [...TRIMMED].sort(), 'the same with no git at the root');
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

// The wrong-shape catalogs: a copy of the shipped meta files with one replaced.
function snapshotWith(work: string, replace: Record<string, string>): string
{
    const dir = path.join(work, 'snapshot');
    fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
    for (const file of ['evidence.json', 'stack-graph.json', 'recommendations.json'])
    {
        const text = replace[file] ?? fs.readFileSync(path.join(REPO_ROOT, 'meta', file), 'utf8');
        fs.writeFileSync(path.join(dir, 'meta', file), text);
    }
    return dir;
}
// The part of meta/stack-graph.json this file edits: each rule's signal paths and the skills it attaches.
interface StackGraph { rules: Record<string, { paths: unknown; skills: unknown } | undefined> }
const shippedGraph = (): StackGraph => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'meta', 'stack-graph.json'), 'utf8')) as StackGraph;

test('a catalog that parses to the wrong shape trims nothing, says which file, and the hide keys still sync', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        const wrongShapes: [string, string][] = [['recommendations.json', 'null'], ['evidence.json', 'null'], ['stack-graph.json', '[]'], ['evidence.json', '"x"']];
        for (const [file, text] of wrongShapes)
        {
            const got = hider.skillKeys(ctxOf(repo, work, snapshotWith(work, { [file]: text })));
            assert.deepStrictEqual(trimKeys(got.want), [], `${file} = ${text}`);
            assert.deepStrictEqual(got.said, [`!! workspace: meta/${file} could not be read - no skill is trimmed to its name this run`]);
            assert.strictEqual(got.want[`${WEB}:typescript`], OFF, 'the hide keys are still wanted');
        }
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a rule whose paths is not an array is skipped: no throw, the skill that only it signalled is not trimmed', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        const graph = shippedGraph();
        const angular = graph.rules['angular-conventions'];
        const csharp = graph.rules['csharp-conventions'];
        assert.ok(angular !== undefined && csharp !== undefined, 'the shipped graph holds both rules');
        angular.paths = '**/*.ts';
        csharp.skills = 'csharp';
        const got = hider.skillKeys(ctxOf(repo, work, snapshotWith(work, { 'stack-graph.json': JSON.stringify(graph) })));
        assert.strictEqual(got.want['angular-conventions'], undefined, 'its only signal was the broken rule');
        assert.strictEqual(got.want.typescript, NAME_ONLY, 'a skill with a sound rule is still trimmed');
        assert.strictEqual(got.want[`${WEB}:typescript`], SKILL_SHOWN);
        assert.strictEqual(got.want[`${WEB}:angular-conventions`], OFF, 'a skill that is not trimmed keeps its child key off');
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a throw inside the trim step gives an empty trim want, one !! line, and the hide keys still sync', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot();
    try
    {
        const got = hider.skillKeys({ ...ctxOf(repo, work, REPO_ROOT), source: null });
        assert.deepStrictEqual(trimKeys(got.want), []);
        assert.strictEqual(got.said.length, 1);
        const [first] = got.said;
        assert.ok(first !== undefined, 'the step says why');
        assert.match(first, /^!! workspace: .* - no skill is trimmed to its name this run$/);
        assert.strictEqual(got.want[`${WEB}:typescript`], OFF);
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('a same-repository child and a git child linking csharp: no trim key, and trimWant names the child', POSIX_ONLY, () =>
{
    const { work, repo } = bareRoot({ shared: [API] });
    try
    {
        assert.deepStrictEqual(trimmer.trimWant(ctxOf(repo, work, REPO_ROOT)), { want: {}, said: [`skills: nothing listed by name at the root - ${API} shares its repository`] });
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
});
