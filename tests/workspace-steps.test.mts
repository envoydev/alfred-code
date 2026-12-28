// The workspace part of an installer run without an install: the parent's plan read from a file, and a child's own word
// on what it inherits (scripts/install/workspace-steps.mts).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readPlan, recordWord } from '../scripts/install/workspace-steps.mts';
import { putWorkspace, readWorkspaceRecord } from './workspace-fixture.mts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-steps-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('readPlan hands on a sound plan and says why any other cannot be inherited from', () =>
{
    const file = path.join(TMP, 'plan.json');
    const why = (text: string) => { fs.writeFileSync(file, text); return readPlan(file).why; };
    assert.strictEqual(readPlan(path.join(TMP, 'absent.json')).why, 'no plan was written');
    for (const text of ['{ not json', '[]', 'null', '7']) assert.strictEqual(why(text), 'the plan does not parse', text);
    assert.strictEqual(why('{"failures":2}'), "the plan's run reported 2 failure(s)");
    assert.strictEqual(why('{"unreadable":["a.json","b.json"]}'), "the plan's run could not read a.json and b.json");
    assert.strictEqual(why('{"blind":true}'), 'the plan is blind - its plugin listing could not be read');
    fs.writeFileSync(file, '{"skills":["npm"],"failures":0,"unreadable":[],"blind":false}');
    assert.deepStrictEqual(readPlan(file).plan?.skills, ['npm']);
});

test('recordWord writes an ignore line for a dropped inherited item, lifts one for an added item and leaves any other line alone', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'child-'));
    putWorkspace(root, { parent: '..', ignore: { agent: ['planner'] } });
    const lines: string[] = [];
    const ignores = recordWord({ projectRoot: root, parentLines: ['skill npm', 'mcp srv', 'agent planner'], ignores: [{ category: 'agent', name: 'planner' }],
        drops: ['skill npm', 'mcp srv', 'skill own'], adds: ['agent planner', 'skill new'], log: (line) => lines.push(line) });
    assert.deepStrictEqual(ignores, [{ category: 'skill', name: 'npm' }]);
    assert.deepStrictEqual(lines, ["  workspace: ignore skill npm written - the parent's skill npm stays out of this project",
        '  workspace: ignore agent planner removed - this project takes it from its parent again']);
    const { ignore } = readWorkspaceRecord(root).record;
    assert.deepStrictEqual([ignore.skill, ignore.agent], [['npm'], undefined]);
});

test('recordWord keeps the ignores of the run when the record cannot be written', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'garbage-'));
    fs.mkdirSync(path.join(root, '.alfred'));
    fs.writeFileSync(path.join(root, '.alfred', 'workspace.json'), '{ not json');
    const lines: string[] = [];
    const held = [{ category: 'agent', name: 'planner' }];
    assert.strictEqual(recordWord({ projectRoot: root, parentLines: ['skill npm'], ignores: held, drops: ['skill npm'], log: (line) => lines.push(line) }), held);
    assert.ok(lines.includes('  !! workspace: the ignore lines could not be written (garbage) - the next update takes skill npm from the parent as before'), lines.join('\n'));
});
