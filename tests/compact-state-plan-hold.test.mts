// compact-state suite, part 'plan-hold' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { SHELL, FILES, TMP, ledgerOf, project, usageRow, boundary, startText, ago, holdOf, type Env, type Row, type Project } from './compact-state-fixture.mts';

// Usage audit 2026-11-03 U13: past the trigger, the fresh-session offer waited for a Stop - and a build that ticks its plan
// card by card emits none between tasks, so the next task ran at the full carry. A tick past the trigger now arms the
// hold, and the next task's first change is the one put to the user; the plan's Resume line is the cursor.
test('compact-state: a plan task ticked DONE past the trigger holds the next task\'s first change (usage audit 2026-11-03 U13)', () =>
{
    const plan = (statuses: string[], resume: string = 'next task 2') => ['# Export - plan', '', 'Asked: "export the rows"', `Resume: ${resume}`, '', '## Tasks', '',
        ...statuses.flatMap((s, i) => [`### Task ${i + 1} - slice ${i + 1}`, '', `- status: ${s}`, '- estimate: 10m', ''])].join('\n');
    const DONE = '- status: DONE (`npm test` - 12 passed)';
    const setup = ({ statuses = ['IN_PROGRESS', 'TODO', 'TODO'], carry = 450000, floor = 40000, env: more = {}, head = [], mid = [] }: { statuses?: string[], carry?: number, floor?: number, env?: Env, head?: unknown[], mid?: unknown[] } = {}) =>
    {
        const p = project();
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'tick-')), ...more };
        const tp = p.transcript([...head, usageRow('f', { cache_creation_input_tokens: floor }), ...mid, usageRow('a', { cache_read_input_tokens: carry })]);
        const file = path.join(p.root, '.alfred', 'docs', 'work', 'plans', 'export.md');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, plan(statuses));
        const via = (hook: string, tool: string, input: Row, extra: Row = {}) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp, ...extra }, env, hook);
        // the tick as a build writes it: judged at PreToolUse, then the edit lands
        const tick = (old = '- status: IN_PROGRESS', next = DONE, extra = {}) =>
        {
            const r = via(FILES, 'Edit', { file_path: file, old_string: old, new_string: next }, extra);
            if (r.status === 0) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(old, next));
            return r;
        };
        const edit = () => via(FILES, 'Edit', { file_path: path.join(p.root, 'src.js'), old_string: 'a', new_string: 'b' });
        const ledger = () => ledgerOf(p);
        const stopFile = path.join(env.ALFRED_CODE_HOOK_LOG_DIR, `guard-stop-fresh-${tp.replace(/[^a-zA-Z0-9]/g, '_').slice(-80)}.blocked`);
        return { p, tp, env, file, via, tick, edit, ledger, stopFile };
    };
    const answered = (id: string, q: string = 'Fresh?') => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `Your questions have been answered: "${q}"="Continue here"` }] } });

    const s = setup();
    assert.strictEqual(s.tick().status, 0, 'the tick itself is never held');
    assert.strictEqual(s.via(FILES, 'Edit', { file_path: s.file, old_string: 'Resume: next task 2', new_string: 'Resume: next task 2 - nothing mid-task' }).status, 0,
        "the plan's own edits pass - the Resume line, the Decisions ledger");
    fs.writeFileSync(s.file, fs.readFileSync(s.file, 'utf8').replace('Resume: next task 2', 'Resume: next task 2 - nothing mid-task'));
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'git status --short' }).status, 0, 'a reading shell call passes');
    assert.strictEqual(s.via(FILES, 'Read', { file_path: s.file }).status, 0, 'a read passes');
    const held = s.edit();
    assert.strictEqual(held.status, 'ask', "the next task's first change is held");
    const said = held.stderr.replace(/\s+/g, ' ');
    assert.match(said, /plan task 'Task 1 - slice 1' was just ticked DONE in \.alfred\/docs\/work\/plans\/export\.md/);
    assert.match(said, /\(now: 'next task 2 - nothing mid-task'\)/, 'the Resume line as it stands at the denial');
    assert.match(said, /~450k tokens per message/);
    assert.match(said, /A fresh session restarts at ~40k/);
    assert.match(said, /'Resume in a fresh session \(Recommended\)'/);
    assert.match(said, /or fewer messages than the payback, say so in one line - 'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages' - and retry/, 'AC-6: the tick hold names both exits');
    assert.match(s.ledger(), /"kind":"tick-offer"/, 'one probe row records the arm');
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'echo x > src.js' }).status, 0, 'the ask was the offer: the next change passes, whatever the user answered');
    assert.strictEqual(s.edit().status, 0);
    assert.match(s.ledger(), /"kind":"tick-hold"[^\n]*"outcome":"offered-by-ask"/);

    const a = setup();
    a.tick();
    fs.appendFileSync(a.tp, JSON.stringify(answered('q1')) + '\n');
    assert.strictEqual(a.edit().status, 0, 'an answered ask releases it');
    const o = setup();
    o.tick();
    fs.writeFileSync(o.stopFile, '452000');
    assert.strictEqual(o.edit().status, 0, 'the Stop made the offer since: released');
    assert.match(o.ledger(), /"kind":"tick-hold"[^\n]*"outcome":"offered-at-stop"/);

    // every way a build writes the tick
    const both = setup();
    both.tick('- status: IN_PROGRESS\n- estimate: 10m\n\n### Task 2 - slice 2\n\n- status: TODO', `${DONE}\n- estimate: 10m\n\n### Task 2 - slice 2\n\n- status: IN_PROGRESS`);
    assert.strictEqual(both.edit().status, 'ask', 'a tick that also starts the next card holds');
    const multi = setup();
    multi.via(FILES, 'MultiEdit', { file_path: multi.file, edits: [{ old_string: '- status: IN_PROGRESS', new_string: DONE }, { old_string: 'Resume: next task 2', new_string: 'Resume: next task 2 (fresh)' }] });
    assert.strictEqual(multi.edit().status, 'ask', 'a MultiEdit tick holds');
    const write = setup();
    write.via(FILES, 'Write', { file_path: write.file, content: plan(['DONE (`npm test` - 12 passed)', 'TODO', 'TODO']) });
    assert.strictEqual(write.edit().status, 'ask', 'a Write that ticks holds');
    const parked = setup({ statuses: ['IN_PROGRESS', 'TODO', 'IN_PROGRESS\n- needs: the integration run'] });
    parked.tick();
    assert.strictEqual(parked.edit().status, 'ask', "a card parked on a run (needs:) is no work in flight");

    const none = (label: string, t: ReturnType<typeof setup>, args: [(string | undefined)?, (string | undefined)?, Row?] = []) => { t.tick(...args); assert.strictEqual(t.edit().status, 0, label); return t; };
    none('under the trigger: no hold', setup({ carry: 300000 }));
    none('the last task: the finish step is next, no hold', setup({ statuses: ['DONE (x)', 'DONE (x)', 'IN_PROGRESS'] }));
    none('another card still in flight: no hold', setup({ statuses: ['IN_PROGRESS', 'IN_PROGRESS', 'TODO'] }));
    none('a tick that closes the plan with Completed: no hold', setup({ statuses: ['DONE (x)', 'IN_PROGRESS', 'TODO'] }), ['- status: IN_PROGRESS', `${DONE}\n\nCompleted: 2026-11-03`]);
    const un = none('nobody at the terminal: no hold', setup({ env: { ALFRED_CODE_UNATTENDED: '1' } }));
    assert.match(un.ledger(), /"mode":"unattended"[^\n]*"kind":"tick-offer"/, 'logged, not offered');
    none('the project compacts instead (AUTO_COMPACT=1): no hold', setup({ env: { ALFRED_CODE_AUTO_COMPACT: '1' } }));
    none('a fresh session would not pay back: no hold', setup({ floor: 420000 }));
    const auto = setup({ head: [{ type: 'user', message: { role: 'user', content: 'run it overnight' } }] });
    fs.mkdirSync(auto.p.flow, { recursive: true });
    fs.writeFileSync(path.join(auto.p.flow, 'APPROVAL'), 'AUTO - "run it overnight"\n');
    none('a live AUTO waiver: no hold', auto);
    none("a seat's tick: no hold", setup(), [undefined, undefined, { agent_id: 'seat-1' }]);
    const grown = setup();
    fs.writeFileSync(grown.stopFile, '400000');
    none('the Stop offered at 400k: 450k has not grown 1.5x, no hold', grown);
    const askRow = { type: 'assistant', message: { id: 'q', model: 'claude-opus-5-5', usage: { cache_read_input_tokens: 400000 },
        content: [{ type: 'tool_use', id: 'toolu_f1', name: 'AskUserQuestion', input: { questions: [{ question: 'Resume in a fresh session?' }] } }] } };
    none('a fresh-session ask answered at 400k: no hold before 600k', setup({ mid: [askRow, answered('toolu_f1', 'Resume in a fresh session?')] }));
    // the tick's own offer counts as spent: the next tick waits for the carry to grow 1.5x
    const twice = setup({ statuses: ['IN_PROGRESS', 'TODO', 'TODO', 'TODO'] });
    twice.tick();
    fs.appendFileSync(twice.tp, JSON.stringify(usageRow('b', { cache_read_input_tokens: 455000 }, 'single short step: none left in this card')) + '\n');
    assert.strictEqual(twice.edit().status, 0, 'the single-short-step line releases it');
    none('the next tick at 455k: no hold', twice, ['- status: TODO', DONE]);
    fs.appendFileSync(twice.tp, JSON.stringify(usageRow('c', { cache_read_input_tokens: 700000 })) + '\n');
    twice.tick('- status: TODO', DONE);
    assert.strictEqual(twice.edit().status, 'ask', 'grown past 1.5x (700k over 450k): held again');

    // missing, empty and garbage input never block, and arm nothing
    const g = setup();
    const plans = path.join(g.p.root, '.alfred', 'docs', 'work', 'plans');
    assert.strictEqual(g.via(FILES, 'MultiEdit', { file_path: g.file, edits: 'garbage' }).status, 0);
    assert.strictEqual(g.via(FILES, 'Edit', { file_path: path.join(plans, 'gone.md'), old_string: '- status: IN_PROGRESS', new_string: DONE }).status, 0, 'a plan not on disk');
    assert.strictEqual(g.via(FILES, 'Write', { file_path: path.join(plans, 'new.md'), content: plan(['DONE (x)', 'TODO']) }).status, 0, 'a new plan written with a card DONE');
    assert.strictEqual(g.via(FILES, 'Edit', { file_path: path.join(g.p.root, 'notes', 'status.md'), old_string: 'x', new_string: DONE }).status, 0, 'a file outside a plans folder');
    fs.writeFileSync(path.join(plans, 'empty.md'), '');
    assert.strictEqual(g.via(FILES, 'Write', { file_path: path.join(plans, 'empty.md'), content: DONE }).status, 0, 'an empty plan');
    assert.strictEqual(g.via(FILES, 'Edit', { file_path: g.file, old_string: 'no such text', new_string: DONE }).status, 0, 'an edit that matches nothing');
    assert.strictEqual(g.edit().status, 0, 'none of them armed a hold');
    assert.strictEqual(g.p.run('{not json', {}, FILES).status, 0, 'garbage stdin');
});
// The cache-aware verdict (spec 2026-10-28, sections 1-3): claude-opus-5-5 reads at 0.05x, the 1h split writes at 2x and
// the payback window is 30, so over a 79k floor a fresh session pays back past a 211,600 carry - and never at ctx 0.
test('compact-state: the chained, hold and idle routes offer only where a fresh session pays back with the cache warm', () =>
{
    const F = 79000;
    const H1 = { cache_creation_input_tokens: F, cache_creation: { ephemeral_1h_input_tokens: F, ephemeral_5m_input_tokens: 0 } };
    const read = (n: number) => ({ cache_read_input_tokens: n });
    const PAYS = /This session carries ~250k tokens per message; with the cache warm \(1h TTL\) a turn re-reads it at 0\.05x the input price\. A fresh session restarts at ~79k, written new at 2x, and pays back in about 23 messages\./;

    // The chained run (the second typed command): judged on the verdict alone, no size floor.
    const user = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
    const result = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } });
    const call = (id: string, usage: Row | null) => ({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }], ...(usage ? { usage } : {}) } });
    const said = (id: string, text: string, usage: Row | null) => ({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text }], ...(usage ? { usage } : {}) } });
    const chain = (ctx: number, head?: boolean) => [...(head ? [user('x'.repeat(600 * 1024))] : []), user('<command-name>/capture-awareness</command-name>'),
        call('c1', ctx ? H1 : null), result(), call('c2', ctx ? read(F) : null), result(), said('c3', 'captured', ctx ? read(F) : null),
        user('now the quality loop'), said('c4', 'ok', ctx ? read(ctx) : null), user('<command-name>/loop-quality</command-name>')];
    const slash = (ctx: number, head?: boolean) => {
        const p = project();
        const r = p.run({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'loop-quality', command_args: '',
            prompt: '/loop-quality', transcript_path: p.transcript(chain(ctx, head)) }, { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'pay-chain-')) });
        assert.strictEqual(r.status, 0, r.stderr);
        return (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '').replace(/(?:^|\n\n)Open your reply to this command with these two lines[\s\S]*$/, '');
    };
    assert.strictEqual(slash(100000), '', '100k does not pay back');
    assert.strictEqual(slash(200000), '', '200k does not either - the 40% rule offered it');
    assert.strictEqual(slash(0), '', 'no reading: no offer');
    assert.strictEqual(slash(100000, true), '', 'a floor behind a 600KB head is read, and 100k over it does not pay');
    const chained = slash(250000);
    assert.match(chained, /ALREADY run one/, '250k pays back - the offer');
    assert.match(chained, PAYS, 'priced with the cache warm');
    assert.doesNotMatch(chained, /re-sends/, 'no re-send claim');

    // The compaction hold: holds where it pays, releases where it does not, and waits out a call with no reading.
    const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'pay-hold-')) };
    const rows = [usageRow('f', H1), usageRow('a', read(316000)), boundary('auto', 317000)];
    const edit = (p: Project, tp: string) => p.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {}, transcript_path: tp }, env);
    const low = project();
    const tl = low.transcript(rows);
    low.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tl }, env);
    fs.appendFileSync(tl, JSON.stringify(usageRow('b', read(110000))) + '\n');
    assert.strictEqual(edit(low, tl).status, 0, '110k does not pay back: the change goes through');
    assert.match(ledgerOf(low), /"kind":"compact-hold"[^\n]*"outcome":"not-worth-resuming"/, 'released, one row');
    const zero = project();
    const tz = zero.transcript(rows);
    zero.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tz }, env);
    assert.strictEqual(edit(zero, tz).status, 0, 'ctx 0 - no reading after the compaction: the call passes');
    const holdFile = holdOf({ tmpdir: env.ALFRED_CODE_HOOK_LOG_DIR }, tz);
    assert.ok(fs.existsSync(holdFile), 'the hold stays armed');
    assert.strictEqual(JSON.parse(fs.readFileSync(holdFile, 'utf8')).denied, 0, 'no denial spent');
    fs.appendFileSync(tz, JSON.stringify(usageRow('b', read(250000))) + '\n');
    const held = edit(zero, tz);
    assert.strictEqual(held.status, 'ask', 'the next changing call, at 250k, is held');
    assert.match(held.stderr, PAYS, 'with the paying text');
    assert.doesNotMatch(held.stderr, /re-sends|re-writes all/);

    // The idle-gap offer after a 3h gap.
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const idle = (carry: number) => {
        const p = project();
        const tp = p.transcript([{ ...usageRow('f', H1), timestamp: ago(4) }, { ...usageRow('l', read(carry)), timestamp: ago(3) }]);
        const r = p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next card', transcript_path: tp }, { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'pay-idle-')) });
        return r.stdout ? startText(r) : '';
    };
    assert.strictEqual(idle(100000), '', '100k after 3h: no offer');
    const offer = idle(250000);
    assert.match(offer, /sat idle 3\.0h since its last reply; this message has already re-written the context, so the choice is priced as from now: /);
    assert.match(offer, PAYS);
});
// Audit 2026-10-10 C19, 5e550035: spec-check printed `path: gated`, the plan was written and task-verify-plan ran 8s
// later with no stop; the one stop the user saw in 38 minutes was the approval.
test('gated stops: a gated cycle\'s gate and build skills wait for a stop after the step before them (C19)', () =>
{
    const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
    let k = 0;
    const call = (name: string, input: Row, out: string) => { const id = `g${++k}`; return [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: out }] } }]; };
    const spec = (p: string) => call('Bash', { command: 'node spec-check.js "add the export"' },
        `surface: no\nbehaviour: yes - export\nverified: no\nstacks: 1 - node\nsecurity: no\nspec: not full - surface; verified\npath: ${p}`);
    const design = call('Skill', { skill: 'task-design' }, 'Launching skill: task-design');
    const plan = call('Write', { file_path: 'docs/plans/2026-10-10-export.md', content: '# plan' }, 'ok');
    const answered = call('AskUserQuestion', { questions: [] }, 'Your questions have been answered: "Design done. Audit it?"="Audit (Recommended)". You can now continue.');
    const base = [typed('<command-name>/task-solve</command-name>'), ...call('Skill', { skill: 'task-solve' }, 'Its `path: gated` is final.'), ...spec('gated'), ...design, ...plan];
    const skillCall = (s: string, extra: Row = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: s }, ...extra });
    const p = project();
    const tp = p.transcript(base);
    const r = p.run({ ...skillCall('task-verify-plan'), transcript_path: tp });
    assert.strictEqual(r.status, 'ask', 'the gate skill right after the design is held');
    assert.match(r.stderr, /spec check printed `path: gated`, so step 1 DESIGN ends with a STOP before task-verify-plan/);
    const again = p.run({ ...skillCall('task-verify-plan'), transcript_path: tp });
    assert.strictEqual(again.status, 0, 'held once per step call - never a loop');
    const rows = fs.readFileSync(path.join(p.root, '.alfred', 'statistics', 'hook-blocks', `${p.sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(rows.some((x) => x.mode === 'probe' && x.kind === 'gated-stop'), 'the pass after the deny is a row');
    const pass = (name: string, rowsOf: unknown[], s: string = 'task-verify-plan', extra: Row = {}, env: Env = {}) => { const q = project(); assert.strictEqual(q.run({ ...skillCall(s, extra), transcript_path: q.transcript(rowsOf) }, env).status, 0, name); };
    pass('an answered ask after the design releases it', [...base, ...answered]);
    pass('a typed prompt after the design releases it', [...base, typed('looks good, audit it')]);
    pass('a merged path is never held', [typed('<command-name>/task-solve</command-name>'), ...spec('merged'), ...design, ...plan]);
    pass('the skill body naming `path: gated` is no spec check', [typed('<command-name>/task-solve</command-name>'), ...call('Skill', { skill: 'task-solve' }, 'Its `path: gated` is final.'), ...design, ...plan]);
    pass('a seat is never held', base, 'task-verify-plan', { agent_id: 'a1' });
    pass('nobody at the terminal waives the stops', base, 'task-verify-plan', {}, { ALFRED_CODE_UNATTENDED: '1' });
    pass('another skill is never held', base, 'habits-clarify');
    // A bare `auto-run on` minutes after a typed prompt: not yet unattended, and auto-run answers the stop it would ask.
    const minuteAgo = [{ ...(base[0] as Row), timestamp: new Date(Date.now() - 60000).toISOString() }, ...base.slice(1)];
    const held = (name: string, want: 0 | 'ask', mode: Env, said: string[] = []) => {
        const q = project();
        fs.mkdirSync(path.join(q.root, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(q.root, '.claude', 'settings.local.json'), JSON.stringify({ env: mode }));
        assert.strictEqual(q.run({ ...skillCall('task-verify-plan'), transcript_path: q.transcript([...minuteAgo.slice(0, 1), ...said.map((text) => ({ ...typed(text), timestamp: new Date(Date.now() - 60000).toISOString() })), ...minuteAgo.slice(1)]) }).status, want, name);
    };
    held('auto-run just after a prompt puts no stop to the user', 0, { ALFRED_CODE_AUTO_RUN: '1' });
    held('auto-run with the user away', 0, { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' });
    held('a present user keeps the stop', 'ask', { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'present' });
    held('no auto-run keeps the stop', 'ask', {});
    const AUTO_ON = { ALFRED_CODE_AUTO_RUN: '1' };
    held('a typed stop keeps the stop', 'ask', AUTO_ON, ['stop']);
    held('a stop taken back passes', 0, AUTO_ON, ['stop', 'go on']);
    held('a stop before the typed auto-run command is behind it', 0, AUTO_ON, ['stop', '<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>']);
    held('a request that wishes to be asked keeps the stop', 'ask', AUTO_ON, ['add the export and ask me questions when unsure']);
    const gate = call('Skill', { skill: 'alfred-code:task-verify-plan' }, 'Launching skill: task-verify-plan');
    const q = project();
    const b = q.run({ ...skillCall('alfred-code:task-implement'), transcript_path: q.transcript([...base, ...answered, ...gate]) });
    assert.strictEqual(b.status, 'ask', 'the build skill right after the gate is held');
    assert.match(b.stderr, /step 2 GATE ends with a STOP before task-implement/);
    pass('the build after the approval ask passes', [...base, ...answered, ...gate, ...answered], 'task-implement');
    // 5e550035: the design's own clarify ask (L122) was answered BEFORE the plan was written - no stop after the artifact
    const c = project();
    const mid = [typed('<command-name>/task-solve</command-name>'), ...spec('gated'), ...design, ...answered, ...plan];
    assert.strictEqual(c.run({ ...skillCall('task-verify-plan'), transcript_path: c.transcript(mid) }).status, 'ask', 'a clarify ask answered mid-design is no stop');
    const stamp = call('Edit', { file_path: 'docs/plans/2026-10-10-export.md', old_string: 'x', new_string: 'Gated: passed' }, 'ok');
    const d = project();
    assert.strictEqual(d.run({ ...skillCall('task-implement'), transcript_path: d.transcript([...base, ...answered, ...gate, ...answered, ...stamp]) }).status, 0,
        'step 3\'s Approved: stamp after the approval answer moves nothing');
    // PF1: a folder plan's Markdown reaching disk is the design's artifact, as the flat write is
    const folderPlan = call('Write', { file_path: '.alfred/docs/work/plans/csv/csv.md', content: '# plan' }, 'ok');
    const e = project();
    assert.strictEqual(e.run({ ...skillCall('task-verify-plan'), transcript_path: e.transcript([typed('<command-name>/task-solve</command-name>'), ...spec('gated'), ...design, ...folderPlan]) }).status, 'ask',
        'a folder plan is the design\'s artifact');
});
