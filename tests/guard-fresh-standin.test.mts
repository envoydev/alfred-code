// The fresh-session guard beside an engine that is missing or older than the guard (an update's skew window): the offers
// stay off, and the two reads that are no offer - the active flow of a PreCompact note and the gated step's one hold -
// keep judging a typed turn the way they did before the engine held the shared parses.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { HOOKS_DIR, TMP, project, usageRow, userRow, startText, type Project, type Row } from './compact-state-fixture.mts';

// A copy of the hooks folder with the engine left out (`missing`), or with the shared parses the guard now asks of it
// taken out of its exports (an engine from before them).
function hooksCopy(engine: 'missing' | 'old'): string
{
    const dir = fs.mkdtempSync(path.join(TMP, 'hooks-'));
    for (const name of fs.readdirSync(HOOKS_DIR))
    {
        if (name === 'fresh-session.mts' && engine === 'missing') continue;
        try { fs.copyFileSync(path.join(HOOKS_DIR, name), path.join(dir, name)); } catch { /* a folder */ }
    }
    if (engine === 'old')
    {
        const file = path.join(dir, 'fresh-session.mts');
        const text = fs.readFileSync(file, 'utf8').replace(/^export function (usageFromTail|priorWalkFromTail|isHumanTurn)\b/gm, 'function $1');
        assert.ok(!/^export function (usageFromTail|priorWalkFromTail|isHumanTurn)\b/m.test(text));
        fs.writeFileSync(file, text);
    }
    return path.join(dir, 'guard-fresh-session-start.js');
}
const HOOK = { present: path.join(HOOKS_DIR, 'guard-fresh-session-start.js'), missing: hooksCopy('missing'), old: hooksCopy('old') };

const call = (id: string, name: string, input: Row, out: string) => [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: out }] } },
];
// A gated solve cycle whose design just wrote its plan: the next gate skill waits for a stop.
const gatedCycle = (): Row[] => [
    userRow('<command-name>/task-solve</command-name>'),
    ...call('g1', 'Skill', { skill: 'task-solve' }, 'Its `path: gated` is final.'),
    ...call('g2', 'Bash', { command: 'node spec-check.js "add the export"' }, 'surface: no\nspec: not full - surface\npath: gated'),
    ...call('g3', 'Skill', { skill: 'task-design' }, 'Launching skill: task-design'),
    ...call('g4', 'Write', { file_path: 'docs/plans/2026-10-10-export.md', content: '# plan' }, 'ok'),
];
// A typed run over the trigger: a first reply that sets the cold floor, then a reply carrying 450k.
const hotRows = (): Row[] => [userRow('<command-name>/task-solve</command-name>'), usageRow('a0', { cache_creation_input_tokens: 20000 }), usageRow('a1', { cache_read_input_tokens: 450000 })];
const expansion = { hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'task-solve', command_args: 'x', prompt: '/task-solve x' };
const gate = (p: Project, hook: string, rows: Row[]) => p.run({ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'task-verify-plan' }, transcript_path: p.transcript(rows) }, {}, hook);

for (const engine of ['missing', 'old'] as const)
{
    test(`guard beside ${engine} engine: a typed prompt after the design is a human turn - the gated step is released, a bare one is held`, () =>
    {
        assert.strictEqual(gate(project(), HOOK[engine], gatedCycle()).status, 'ask', 'the hold still runs');
        assert.strictEqual(gate(project(), HOOK[engine], [...gatedCycle(), userRow('looks good, audit it')]).status, 0, 'a typed prompt is the stop');
        assert.strictEqual(gate(project(), HOOK[engine], [...gatedCycle(), userRow('<bash-input>ls</bash-input>')]).status, 'ask', 'a shell line typed with ! is no stop');
        assert.strictEqual(gate(project(), HOOK[engine], [...gatedCycle(), userRow('<local-command-stdout>ok</local-command-stdout>')]).status, 'ask', 'a harness row is no stop');
    });

    test(`guard beside ${engine} engine: PreCompact still names a typed slash flow`, () =>
    {
        const p = project();
        const tp = p.transcript([userRow('<command-name>/task-solve</command-name>'), usageRow('a1', { cache_read_input_tokens: 900 })]);
        p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp }, {}, HOOK[engine]);
        assert.match(fs.readFileSync(p.state, 'utf8'), /^active flow: \/task-solve \(slash command/m);
        const quoted = project();
        const tq = quoted.transcript([userRow('go'), ...call('t1', 'Bash', { command: 'cat t' }, '<command-name>/task-solve</command-name>')]);
        quoted.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tq }, {}, HOOK[engine]);
        assert.match(fs.readFileSync(quoted.state, 'utf8'), /^active flow: none found$/m);
    });

    test(`guard beside ${engine} engine: no offer on a typed run over the trigger`, () =>
    {
        const p = project();
        const r = p.run({ ...expansion, transcript_path: p.transcript(hotRows()) }, {}, HOOK[engine]);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.doesNotMatch(r.stdout, /Do NOT start the run yet/);
    });
}

test('guard beside the engine: the same typed run over the trigger is offered a fresh session (the control)', () =>
{
    const p = project();
    const r = p.run({ ...expansion, transcript_path: p.transcript(hotRows()) });
    assert.match(startText(r), /Do NOT start the run yet/);
});
