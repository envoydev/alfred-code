// The keep of a path-scoped rule (workspace-child-stacks, final review): the root keeps its marked native `.claude/rules/<name>.md`
// while a set-aside child keeps the rule, so the child loads it through Claude Code's ancestor loading and nothing is written in
// the child. The file goes with the keep.
import test from 'node:test';
import type { TestOptions } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as nativeRules from './install/native-rules.mts';
import * as seedSandbox from './seed-sandbox.mts';
import { putWorkspace, readWorkspaceValues } from './workspace-fixture.mts';

// seed-sandbox.mts's inferred types do not hold here (a default of `() => null` reads as the only shape): the members this file uses.
interface SeedRunOptions<Result, Step>
{
    args?: unknown; env?: Record<string, string | undefined>; plugins?: string; prepare?: (repo: string) => unknown;
    each?: (repo: string, step: number) => Step; inspect?: (repo: string) => Result;
}
interface SeedSandbox
{
    seedRun<Result = null, Step = null>(action: string | string[], selection: string, options?: SeedRunOptions<Result, Step>): { result: Result; out: string; outs: string[]; steps: Step[] };
    POSIX_ONLY: TestOptions;
}
const { seedRun, POSIX_ONLY } = seedSandbox as unknown as SeedSandbox;

// One step's output of a seeded run, or its answer: a failure where the run has no such step, or the step answered nothing.
const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
const stepAt = <Step,>(steps: readonly (Step | null | undefined)[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined && step !== null, `step ${index} answered`);
    return step;
};

const RULE = 'angular-conventions';
const KEPT_LINE = `rule ${RULE}`;
const SELECTION = `skill markdown-style\nrule ${RULE}\n`;
const SCOPE = ['--scope', 'local'];
const DROP = [...SCOPE, '--installed-only', '--drop', KEPT_LINE];
const UPDATE = [...SCOPE, '--installed-only'];

const stampOf = (repo: string): string => path.join(repo, '.claude', 'alfred-code.stamp');
const lineOf = (text: string, key: string): string | null => ((new RegExp(`^${key}: ?(.*)$`, 'm').exec(text) || [])[1] ?? null);
function setAside(repo: string, keptFor: Record<string, string[]>): void
{
    fs.mkdirSync(path.join(repo, 'api', '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'api', '.claude', 'alfred-code.stamp'), 'seats-route: plugin\nown-picks: \n');
    putWorkspace(path.join(repo, 'api'), { parent: '..' });
    putWorkspace(repo, { children: ['api'], includeAsked: ['api'], keptFor });
}
const stateOf = (repo: string) =>
{
    const native = path.join(repo, '.claude', 'rules', `${RULE}.md`);
    return {
        native: fs.existsSync(native) && nativeRules.hasMarker(fs.readFileSync(native, 'utf8')),
        store: fs.existsSync(path.join(repo, '.alfred', 'stack', 'rules', `${RULE}.md`)),
        child: fs.existsSync(path.join(repo, 'api', '.claude', 'rules', `${RULE}.md`)),
        stamp: fs.readFileSync(stampOf(repo), 'utf8'),
        record: readWorkspaceValues(repo),
    };
};
const run = (args: string[][], each: (repo: string, step: number) => ReturnType<typeof stateOf>) => seedRun(['install', 'update', 'update'], SELECTION, { args: [SCOPE, ...args], each });

test('root: a kept rule keeps its marked native file and its store copy, a later run keeps both, and the child gets none', POSIX_ONLY, () =>
{
    const { outs, steps } = run([DROP, UPDATE], (repo, i) =>
    {
        if (i === 0) { assert.ok(stateOf(repo).native, 'the root writes its own pick natively'); setAside(repo, { api: [KEPT_LINE] }); }
        return stateOf(repo);
    });
    for (const i of [1, 2])
    {
        assert.ok(stepAt(steps, i).store, outAt(outs, i));
        assert.ok(stepAt(steps, i).native, `run ${i} keeps the root's marked native file: ${outAt(outs, i)}`);
        assert.ok(!stepAt(steps, i).child, 'nothing is written in the set-aside child');
        assert.strictEqual(lineOf(stepAt(steps, i).stamp, 'kept-only'), `rule/${RULE}`);
    }
});

test('root: the native file of a kept rule goes once the child ignores the rule', POSIX_ONLY, () =>
{
    const { outs, steps } = run([DROP, UPDATE], (repo, i) =>
    {
        if (i === 0) setAside(repo, { api: [KEPT_LINE] });
        if (i === 1) putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { rule: [RULE] } });
        return stateOf(repo);
    });
    assert.ok(stepAt(steps, 1).native, outAt(outs, 1));
    assert.ok(!stepAt(steps, 2).native, outAt(outs, 2));
    assert.ok(!stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), null);
});

test('root: the native file of a kept rule goes once the child is included again', POSIX_ONLY, () =>
{
    const { outs, steps } = run([DROP, UPDATE], (repo, i) =>
    {
        if (i === 0) setAside(repo, { api: [KEPT_LINE] });
        if (i === 1) putWorkspace(repo, { children: ['api'], includedChildren: ['api'], includeAsked: ['api'] });
        return stateOf(repo);
    });
    assert.ok(stepAt(steps, 1).native, outAt(outs, 1));
    assert.ok(!stepAt(steps, 2).native, outAt(outs, 2));
    assert.ok(!stepAt(steps, 2).store, outAt(outs, 2));
});

test('root: a run the store lock refused never prunes a rule store copy, even one a member picks while the child ignores it', POSIX_ONLY, () =>
{
    const lock = (repo: string): string => path.join(repo, '.alfred', 'workspace.lock');
    const { outs, steps } = run([DROP, UPDATE], (repo, i) =>
    {
        if (i === 0) setAside(repo, { api: [KEPT_LINE] });
        if (i === 1)
        {
            fs.writeFileSync(path.join(repo, 'api', '.claude', 'alfred-code.stamp'), `seats-route: plugin\nown-picks: rule/${RULE}\n`);
            putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { rule: [RULE] } });
            fs.writeFileSync(lock(repo), String(process.pid));
        }
        return stateOf(repo);
    });
    assert.match(outAt(outs, 2), /!! workspace: the store is locked/);
    assert.doesNotMatch(outAt(outs, 2), /rule pruned \(no member below picks it now\)/, outAt(outs, 2));
    assert.ok(stepAt(steps, 2).store, `the store copy stays while the member picks it: ${outAt(outs, 2)}`);
});

test('root: a rule store copy with no recorded hash stays when the keep ends, and the log says it has no record', POSIX_ONLY, () =>
{
    const { outs, steps } = run([DROP, UPDATE], (repo, i) =>
    {
        if (i === 0) setAside(repo, { api: [KEPT_LINE] });
        if (i === 1)
        {
            putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { rule: [RULE] } });
            const text = fs.readFileSync(stampOf(repo), 'utf8').replace(new RegExp(`(^library-rules: .*?)(^|,)${RULE}=[0-9a-f]+`, 'm'), '$1');
            fs.writeFileSync(stampOf(repo), text);
        }
        return stateOf(repo);
    });
    assert.ok(stepAt(steps, 2).store, outAt(outs, 2));
    assert.match(outAt(outs, 2), /rule kept: angular-conventions\.md - no member below picks it now, but it has no recorded hash, so it stays/, outAt(outs, 2));
    assert.doesNotMatch(outAt(outs, 2), /edited since the stack wrote it/);
});
