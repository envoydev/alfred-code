// R106: the flow probes of guard-stop-contract.js (execution line, post-close edit, plan folder close) and the plan folder's close through the script (PF1).

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { present, project, run, ledger, typed, call, result, say, steps, transcript } from './guard-stop-method-fixture.mts';
import type { Row, Result, LedgerRow } from './guard-stop-method-fixture.mts';

// --- flow probes: Stop (log-only, audit 2026-10-10, T4 cross-track) -------------------------------
// 5e550006: habits-execution-strategy loaded and no `Execution:` line after it; 5e550040: source edited after the plan's
// `Completed:` stamp under a new prompt, with no new plan file. One row each, never held, nothing injected.
const flowProbes = (root: string, kind: string): LedgerRow[] => ledger(root).filter((r) => r.mode === 'probe' && r.kind === kind);
const flowStop = (root: string, tp: string, text: string): Result =>
{
    const r = run(root, { hook_event_name: 'Stop', stop_hook_active: false, transcript_path: tp, last_assistant_message: text });
    assert.strictEqual(r.status, 0, `a flow probe never holds: ${r.stderr}`);
    return r;
};

test('flow probes: a turn that loaded habits-execution-strategy and wrote no Execution line writes one row', () => {
    const root = project();
    const skill = call('Skill', { skill: 'alfred-code:habits-execution-strategy' });
    const base = [typed('<command-name>/task-solve</command-name>'), skill.row, result(skill.id, 'Launching skill: habits-execution-strategy')];
    const tp = transcript(root, [...base, say('The plan is gated.')]);
    flowStop(root, tp, 'Approved - building in this session.');
    assert.strictEqual(flowProbes(root, 'execution-line').length, 1, 'a row');
    flowStop(root, tp, 'Approved - building in this session.');
    assert.strictEqual(flowProbes(root, 'execution-line').length, 1, 'once per turn');
    const ok = project();
    flowStop(ok, transcript(ok, [...base, say('Execution: session - the three tasks share one file.')]), 'Approved.');
    flowStop(ok, transcript(ok, [...base]), 'Approved.\n\n**Execution:** session - one chat fits.');
    const q = call('AskUserQuestion', { questions: [{ question: 'The plan is gated. Execution: session - one chat fits. Build it?', options: [] }] });
    flowStop(ok, transcript(ok, [...base, q.row, result(q.id, 'Your questions have been answered: "x"="y"')]), 'Building.');
    flowStop(ok, transcript(ok, [typed('/task-solve'), say('The plan is gated.')]), 'Approved.');
    assert.strictEqual(flowProbes(ok, 'execution-line').length, 0, 'the line in prose, in the close, in the ask - or no load - writes nothing');
});

test('flow probes: a source edit under a new prompt after the plan\'s Completed stamp, with no new plan, writes one row', () => {
    const root = project();
    const plan = path.join(root, '.alfred', 'docs', 'plans', '2026-10-10-cart.md');
    const stamp = call('Edit', { file_path: plan, old_string: 'Approved: yes', new_string: 'Approved: yes\nCompleted: 2026-10-10' });
    const head = [typed('<command-name>/task-solve</command-name>'), stamp.row, result(stamp.id, 'ok')];
    const tp = transcript(root, [...head, ...steps(root, [['prompt', 'also fix the header colour'], ['edit', 'src/header.css']])]);
    flowStop(root, tp, 'The header colour is fixed.');
    const rows = flowProbes(root, 'post-close-edit');
    assert.strictEqual(rows.length, 1, 'a row');
    assert.strictEqual(present(rows[0]).detail.file, 'header.css');
    assert.strictEqual(present(rows[0]).detail.ungated, false);
    flowStop(root, tp, 'The header colour is fixed.');
    assert.strictEqual(flowProbes(root, 'post-close-edit').length, 1, 'once per stamp');
    const ok = project();
    const next = call('Write', { file_path: path.join(ok, '.alfred', 'docs', 'plans', '2026-10-11-header.md'), content: '# header' });
    flowStop(ok, transcript(ok, [...head, typed('now the header'), next.row, result(next.id, 'ok'), ...steps(ok, [['edit', 'src/header.css']])]), 'Done.');
    flowStop(ok, transcript(ok, [...head, ...steps(ok, [['edit', 'src/header.css']])]), 'Done.');
    flowStop(ok, transcript(ok, [...head, ...steps(ok, [['prompt', 'and the readme'], ['edit', 'README.md']])]), 'Done.');
    flowStop(ok, transcript(ok, [typed('fix the header'), stamp.row, result(stamp.id, 'ok'), ...steps(ok, [['prompt', 'more'], ['edit', 'src/header.css']])]), 'Done.');
    assert.strictEqual(flowProbes(ok, 'post-close-edit').length, 0, 'a new plan, the same turn as the stamp, a prose file, or no flow - nothing');
});

// Audit 2026-10-11, session 5e550015: 21 Edits over 5 files with habits-execution-strategy never loaded, against the
// always-on clause that makes it the first action of a multi-file task. Log-only, once per session.
test('flow probes: a session whose edits span 2+ files with no habits-execution-strategy load before them writes one row', () => {
    const root = project();
    // the measured run spread its edits over many prompts: the second file arrives two turns after the first
    const tp = transcript(root, steps(root, [['prompt', 'fix the totals'], ['edit', 'src/cart.ts'], ['edit', 'src/cart.ts'], ['prompt', 'and the rounding'], ['text', 'On it.']]));
    flowStop(root, tp, 'Done.');
    assert.strictEqual(flowProbes(root, 'no-execution-strategy').length, 0, 'one file so far');
    fs.appendFileSync(tp, steps(root, [['prompt', 'now the totals helper'], ['edit', 'src/totals.ts']]).map((r) => JSON.stringify(r)).join('\n') + '\n');
    flowStop(root, tp, 'The totals are fixed.');
    const rows = flowProbes(root, 'no-execution-strategy');
    assert.strictEqual(rows.length, 1, 'a row once the second file is edited');
    assert.deepStrictEqual(present(rows[0]).detail, { loaded: 'never', files: ['cart.ts', 'totals.ts'] });
    fs.appendFileSync(tp, steps(root, [['prompt', 'and the header'], ['edit', 'src/a.css']]).map((r) => JSON.stringify(r)).join('\n') + '\n');
    flowStop(root, tp, 'Done.');
    assert.strictEqual(flowProbes(root, 'no-execution-strategy').length, 1, 'once per session');
    const skill = call('Skill', { skill: 'alfred-code:habits-execution-strategy' });
    const late = project();
    flowStop(late, transcript(late, [...steps(late, [['prompt', 'fix it'], ['edit', 'src/cart.ts']]), skill.row, result(skill.id, 'ok'), ...steps(late, [['edit', 'src/totals.ts']])]), 'Done.');
    assert.deepStrictEqual(flowProbes(late, 'no-execution-strategy').map((r) => r.detail.loaded), ['after-first-edit'], 'loaded after the first edit');
    const ok = project();
    flowStop(ok, transcript(ok, [typed('fix the totals'), skill.row, result(skill.id, 'Launching skill: habits-execution-strategy'), ...steps(ok, [['edit', 'src/cart.ts'], ['edit', 'src/totals.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(ok, 'no-execution-strategy').length, 0, 'the skill loaded first - nothing');
    const r = run(project(), { hook_event_name: 'Stop', stop_hook_active: true, transcript_path: tp, last_assistant_message: 'Done.' });
    assert.strictEqual(r.status, 0, 'a continuation never holds on it');
});

// Audit 2026-10-20 C08: the probe fired on every conforming flow run - the plan written at step 2 counted as the first
// edit (5e550129, 5e550097), scratch scripts under the session scratchpad (5e550130, 5e550088), generated docs (5e550093),
// and a resumed step-4 session whose plan already carried its approved mode (5e550062, 5e550131). The execution-line
// probe missed the verdict riding the mode ask (5e550087, 5e550129).
test('flow probes (C08): only source edits inside the project count, an approved plan read first settles the mode, and the mode ask carries the Execution line', () => {
    const skill = call('Skill', { skill: 'alfred-code:habits-execution-strategy' });
    const plan = (root: string): string => path.join(root, '.alfred', 'docs', 'plans', '2026-10-15-pdf.md');
    const writePlan = (root: string): Row[] => { const w = call('Write', { file_path: plan(root), content: '# plan' }); return [w.row, result(w.id, 'ok')]; };
    const flowRun = project();
    flowStop(flowRun, transcript(flowRun, [typed('<command-name>/task-solve</command-name>'), ...writePlan(flowRun), skill.row, result(skill.id, 'ok'),
        ...steps(flowRun, [['edit', 'src/cart.ts'], ['edit', 'src/totals.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(flowRun, 'no-execution-strategy').length, 0, '5e550097: the plan written at step 2 is no first edit');
    const scratch = project();
    const tmpFile = (n: string): Row[] => { const e = call('Write', { file_path: path.join(os.tmpdir(), 'claude-501', 'scratchpad', n), content: 'x' }); return [e.row, result(e.id, 'ok')]; };
    flowStop(scratch, transcript(scratch, [typed('fix it'), ...tmpFile('repro.mjs'), ...tmpFile('entry.js'), ...steps(scratch, [['edit', 'src/cart.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(scratch, 'no-execution-strategy').length, 0, '5e550130: scratchpad scripts and one source file');
    const docs = project();
    const doc = (n: string): Row[] => { const e = call('Write', { file_path: path.join(docs, '.alfred', 'docs', 'architecture', n), content: 'x' }); return [e.row, result(e.id, 'ok')]; };
    flowStop(docs, transcript(docs, [typed('capture it'), ...doc('boundaries.md'), ...doc('blind-spots.md')]), 'Done.');
    assert.strictEqual(flowProbes(docs, 'no-execution-strategy').length, 0, '5e550093: generated docs');
    const resumed = project();
    const read = call('Read', { file_path: plan(resumed) });
    flowStop(resumed, transcript(resumed, [typed('/task-solve resume step 4'), read.row, result(read.id, '    16→Gated: 5 passes\n    17→Approved: build in this session - "approve"\n'),
        ...steps(resumed, [['edit', 'src/cart.ts'], ['edit', 'src/totals.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(resumed, 'no-execution-strategy').length, 0, '5e550062: the mode was approved before this session');
    // the case the probe exists for still logs
    const real = project();
    flowStop(real, transcript(real, [typed('fix both'), ...writePlan(real), ...steps(real, [['edit', 'src/cart.ts'], ['edit', 'src/totals.ts']])]), 'Done.');
    assert.deepStrictEqual(flowProbes(real, 'no-execution-strategy').map((r) => r.detail.files), [['cart.ts', 'totals.ts']], 'two source files, no load: one row naming them');
    // execution-line: the verdict riding the mode ask is the line
    const base = [typed('<command-name>/task-solve</command-name>'), skill.row, result(skill.id, 'Launching skill: habits-execution-strategy')];
    const modeAsk = call('AskUserQuestion', { questions: [{ question: 'The plan passed. I recommend this session: the tasks depend on each other.', options: [{ label: 'Approve - build in this session (Recommended)' }, { label: 'Approve - dispatch the agent seats' }] }] });
    const ok = project();
    flowStop(ok, transcript(ok, [...base, modeAsk.row, result(modeAsk.id, 'Your questions have been answered: "x"="y"')]), 'Building.');
    assert.strictEqual(flowProbes(ok, 'execution-line').length, 0, '5e550087: the mode ask carries the verdict');
    const plain = call('AskUserQuestion', { questions: [{ question: 'The plan passed. Build it?', options: [{ label: 'Approve (Recommended)' }, { label: 'Not yet' }] }] });
    const miss = project();
    flowStop(miss, transcript(miss, [...base, plain.row, result(plain.id, 'Your questions have been answered: "x"="y"')]), 'Building.');
    assert.strictEqual(flowProbes(miss, 'execution-line').length, 1, 'an ask naming no mode is still a miss');
});

test('flow probes: a Windows plan path - backslashes, as Claude Code writes file_path there - is read the same (gate, Windows leg)', () => {
    const root = project();
    const plan = 'C:\\proj\\.alfred\\docs\\plans\\2026-10-10-cart.md';
    const stamp = call('Edit', { file_path: plan, old_string: 'Approved: yes', new_string: 'Approved: yes\nCompleted: 2026-10-10' });
    const head = [typed('<command-name>/task-solve</command-name>'), stamp.row, result(stamp.id, 'ok')];
    const edit = call('Edit', { file_path: 'C:\\proj\\src\\header.css', old_string: 'a', new_string: 'b' });
    const tp = transcript(root, [...head, typed('also fix the header colour'), edit.row, result(edit.id, 'ok')]);
    flowStop(root, tp, 'The header colour is fixed.');
    const rows = flowProbes(root, 'post-close-edit');
    assert.strictEqual(rows.length, 1, 'the backslash plan stamp is read');
    assert.strictEqual(present(rows[0]).detail.file, 'header.css', 'the basename on either separator');
    const ok = project();
    const next = call('Write', { file_path: 'C:\\proj\\.alfred\\docs\\plans\\2026-10-11-header.md', content: '# header' });
    flowStop(ok, transcript(ok, [...head, typed('also fix the header colour'), next.row, result(next.id, 'ok'), edit.row, result(edit.id, 'ok')]), 'Planned and fixed.');
    assert.strictEqual(flowProbes(ok, 'post-close-edit').length, 0, 'a new backslash plan file covers the edit');
});

// --- PF1: a plan folder closes through the script (plan 2, Task 5; spec 6, R23-R25) ----------------------------------
// The cycle closes on the engine's own `complete ok` line in the result of the call that ran `complete`, never on an echo
// of those words; a new plan folder after it is a new plan, the closed plan's own Markdown is not.
const planCallRows = (id: string, command: string, result: string, { is = 'Bash' }: { is?: string } = {}): Row[] => [
    { type: 'assistant', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: is, input: { command } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result }] } },
];
const CLOSED = 'plan-status: complete ok - plan csv (.alfred/docs/work/plans/csv/)\nCompleted: 2026-11-13T10:42Z\nResume: step 6 CLOSE - no task left\n';
const COMPLETE = "node .claude/hooks/plan-status.js complete --plan .alfred/docs/work/plans/csv <<'EOF'\nsuite: npm test - 40 passed\nEOF";
const flowMark = () => typed('<command-name>/task-solve</command-name>');

test('PF1 close: the script\'s complete line closes the cycle', () => {
    const root = project();
    flowStop(root, transcript(root, [flowMark(), ...planCallRows('c1', COMPLETE, CLOSED), ...steps(root, [['prompt', 'also fix the header'], ['edit', 'src/a.ts']])]), 'The header is fixed.');
    const rows = flowProbes(root, 'post-close-edit');
    assert.strictEqual(rows.length, 1, 'one post-close-edit row, as the flat stamp gets');
    assert.strictEqual(present(rows[0]).detail.file, 'a.ts');
});

test('PF1 close: not from an echo of other words', () => {
    const read = call('Read', { file_path: 'scripts/plan-status.test.mts' });
    const cases: [string, Row[]][] = [
        ['an echo', planCallRows('c1', 'echo "plan-status: complete ok - plan csv (.alfred/docs/work/plans/csv/)"', CLOSED)],
        ['a Read of a test file', [read.row, result(read.id, CLOSED)]],
        ['a refused complete', planCallRows('c1', COMPLETE, 'plan-status: complete refused: task 2 is in_progress')],
        ['a show call', planCallRows('c1', 'node .claude/hooks/plan-status.js show --plan csv', CLOSED)],
    ];
    for (const [name, rows] of cases) {
        const root = project();
        flowStop(root, transcript(root, [flowMark(), ...rows, ...steps(root, [['prompt', 'also fix the header'], ['edit', 'src/a.ts']])]), 'Done.');
        assert.strictEqual(flowProbes(root, 'post-close-edit').length, 0, `${name}: no close`);
    }
});

test('PF1 close: a variable plan ref and a CRLF result', () => {
    const root = project();
    const rows = planCallRows('c1', 'node .claude/hooks/plan-status.js complete --plan "$P" < suite.txt', CLOSED.replace(/\n/g, '\r\n'), { is: 'PowerShell' });
    flowStop(root, transcript(root, [flowMark(), ...rows, ...steps(root, [['prompt', 'also fix the header'], ['edit', 'src/a.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(root, 'post-close-edit').length, 1);
});

test('PF1 close: a new plan folder after the close is a new plan, the closed plan\'s own Markdown is not', () => {
    const run = (root: string, planFile: string[]): number => {
        const w = call('Write', { file_path: path.join(root, '.alfred', 'docs', 'work', 'plans', ...planFile), content: '# plan' });
        flowStop(root, transcript(root, [flowMark(), ...planCallRows('c1', COMPLETE, CLOSED), typed('now the header'), w.row, result(w.id, 'ok'),
            ...steps(root, [['edit', 'src/a.ts']])]), 'Done.');
        return flowProbes(root, 'post-close-edit').length;
    };
    assert.strictEqual(run(project(), ['next', 'next.md']), 0, '(a) a new plan folder covers the edit');
    assert.strictEqual(run(project(), ['csv', 'csv.md']), 1, '(b) the closed plan\'s own Markdown is no new plan (R24)');
});

test('PF1: an Approved: line in a resume result settles the mode (D13)', () => {
    const root = project();
    const rows = planCallRows('r1', 'node .claude/hooks/plan-status.js resume --plan csv',
        'plan-status: resume ok - plan csv (.alfred/docs/work/plans/csv/)\nApproved: 2026-11-13T10:05Z - mode session\nResume: next task 1\nTasks: 0 of 3 done\n');
    flowStop(root, transcript(root, [typed('/task-solve resume step 4'), ...rows, ...steps(root, [['edit', 'src/cart.ts'], ['edit', 'src/totals.ts']])]), 'Done.');
    assert.strictEqual(flowProbes(root, 'no-execution-strategy').length, 0, 'the approved mode was read back');
});
