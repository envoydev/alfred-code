import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as placementLib from '../scripts/plugin-placement.mts';
import * as stackSelect from '../scripts/stack-select-command.mts';

const { placement, formerCore, costOf, costToday, CORE, LIBRARY } = placementLib;
const { computeClosure } = stackSelect;

const REPO = path.resolve(import.meta.dirname, '..');
interface Core { skills: string[]; agents: string[]; dependencies: string[] }
interface Placement { plugins: Record<string, Core>; library: { skills: string[]; agents: string[] } }

const p = placement() as Placement;
const graph = JSON.parse(fs.readFileSync(path.join(REPO, 'meta/stack-graph.json'), 'utf8'));
const recs = JSON.parse(fs.readFileSync(path.join(REPO, 'meta/recommendations.json'), 'utf8'));

// 2.1.0: a skill needs a per-project off-switch (a copy can be deleted or set `off` in skillOverrides;
// a plugin skill is locked on, the 2026-09-24 library test). Seats left the core after it: a seat is a
// folder in the store, linked like a skill, so an unpicked one has no copy and no deny row.
test('the core carries no seat and no skill', () => {
    const core = p.plugins[CORE];
    assert.ok(core, 'the core plugin must exist');
    assert.deepStrictEqual(core.skills, [], 'no skill rides the core - every one is a project copy');
    assert.deepStrictEqual(core.agents, [], 'no seat rides the core - every one is a project copy');
    for (const a of ['integration-reviewer', 'security-auditor'])
        assert.ok(p.library.agents.includes(a), `${a} is a project copy`);
    assert.deepStrictEqual(core.dependencies, [], 'the core depends on nothing');
});

test('every skill and every seat is a library copy, every habit included', () => {
    assert.deepStrictEqual(p.library.skills, Object.keys(graph.skills).sort());
    assert.deepStrictEqual(p.library.agents, Object.keys(graph.agents).sort());
    for (const s of ['habits-root-cause', 'habits-done-gate', 'habits-test-first', 'habits-plan-writing',
        'habits-clarify', 'habits-execution-strategy', 'habits-code-comments', 'habits-commit-checkpoint',
        'habits-adjust-agents-md', 'habits-create-ticket', 'habits-dev-time', 'habits-explain-topic'])
        assert.ok(p.library.skills.includes(s), `${s} is a project copy`);
});

test('the core is the only plugin; every item has exactly one home', () => {
    assert.deepStrictEqual(Object.keys(p.plugins), [CORE]);
    assert.strictEqual(LIBRARY, 'library');
    const core = p.plugins[CORE] as Core;
    for (const s of Object.keys(graph.skills))
        assert.ok(core.skills.includes(s) !== p.library.skills.includes(s), `skill ${s} has exactly one home`);
    for (const a of Object.keys(graph.agents))
        assert.ok(core.agents.includes(a) !== p.library.agents.includes(a), `agent ${a} has exactly one home`);
    assert.ok(p.library.skills.includes('angular-conventions'));
    assert.ok(p.library.agents.includes('angular-test-resolver') && p.library.agents.includes('related-project-analyzer'));
    assert.ok(!(LIBRARY in p.plugins), 'the library is a set of files, never a plugin entry');
});

test('the opt-in skills and the opt-in agent are placed like every stack item', () => {
    for (const s of ['postgres', 'capture-usage-report', 'dotnet-web-backend'])
        assert.ok(p.library.skills.includes(s), `${s} is library`);
    assert.ok(!p.library.skills.includes('plugin-authoring') && !(p.plugins[CORE] as Core).skills.includes('plugin-authoring'), 'plugin-authoring left the shipped catalog (2.1.0)');
    assert.ok(p.library.agents.includes('related-project-analyzer') && !(p.plugins[CORE] as Core).agents.includes('related-project-analyzer'), 'the opt-in seat is library, absent until picked');
});

// What the core carried BEFORE 2.1.0 - the always closure - is what a 2.0.x install's read-back and
// the 1.x alias still go by.
test('formerCore is the always closure: the skills and seats the core carried before 2.1.0', () => {
    const want = computeClosure(graph, recs.always);
    const former = formerCore();
    assert.deepStrictEqual(former.skills, [...want.skills].sort());
    assert.deepStrictEqual(former.agents, [...want.agents].sort());
    for (const s of ['habits-done-gate', 'capture-awareness', 'task-solve-cross', 'habits-adjust-agents-md'])
        assert.ok(former.skills.includes(s), `${s} is always-closure, so the former core carried it`);
    assert.ok(former.agents.includes('security-auditor') && former.agents.includes('integration-reviewer'));
    assert.ok(!former.agents.includes('aspnet-implementer'), 'a stack seat was library then');
});

test('a project pays exactly its per-item closure', () => {
    for (const stacks of [['web-angular'], ['aspnet', 'data'], ['browser-extension']])
        assert.strictEqual(costOf(stacks).chars, costToday(stacks).chars, stacks.join('+'));
});

test('costOf never double-counts and grows with the stacks', () => {
    const one = costOf(['aspnet']);
    assert.strictEqual(one.chars, costOf(['aspnet', 'aspnet']).chars, 'a repeated stack is not paid twice');
    assert.deepStrictEqual(one.plugins, [CORE], 'a project enables the core and nothing else of the stack');
    assert.ok(costOf(['aspnet', 'web-angular', 'data']).chars > one.chars, 'more stacks cost more');
});
