// compact-state suite, part 'plan-ticks' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { planFolder, PLANS as PLAN_ROOT } from './plan-folder-fixture.mts';
import { SHELL, FILES, TMP, ledgerOf, project, usageRow, engine, holdOf, type Env, type Row } from './compact-state-fixture.mts';

// ---- PF1 plan 2: a plan-status call sets the session plan and arms the tick hold on done; the hold passes plan calls ----
type PlanOpts = NonNullable<Parameters<typeof planFolder>[2]>;
const ENGINE = 'node .claude/hooks/plan-status.js';
const heredoc = (verb: string, rest: string, body: string) => `${ENGINE} ${verb} ${rest} <<'EOF'\n${body}\nEOF`;
// setup() of the U13 tick test with a folder plan in place of export.md: the carry past the trigger, the hooks fed
// PreToolUse payloads. more.hold writes a hold file of that route before the first call.
function folderSetup(planOpts: PlanOpts = {}, more: { carry?: number, hold?: string } = {})
{
    const p = project();
    const env: Env & { ALFRED_CODE_HOOK_LOG_DIR: string } = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'pf-tick-')) };
    const tp = p.transcript([usageRow('f', { cache_creation_input_tokens: 40000 }), usageRow('a', { cache_read_input_tokens: more.carry || 450000 })]);
    const plan = planFolder(p.root, 'csv', { session: p.sid, ...planOpts });
    const via = (hook: string, tool: string, input: Row, extra: Row = {}) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp, ...extra }, env, hook);
    const edit = () => via(FILES, 'Edit', { file_path: path.join(p.root, 'src.js'), old_string: 'a', new_string: 'b' });
    const ledger = () => ledgerOf(p);
    const statusFile = () => path.join(p.root, '.alfred', 'state', 'sessions', 'status', `${p.sid}.json`);
    const resetStatus = () => fs.rmSync(statusFile(), { force: true });
    if (more.hold)
    {
        const hold: Row = { at: new Date().toISOString(), size: 0, denied: 0, route: more.hold, ctx: 450000 };
        if (more.hold === 'idle') hold.gapMs = 3 * 3600 * 1000;
        if (more.hold === 'tick')
        {
            plan.run(['done', '--plan', 'csv', '--task', '1'], 'result: ok 1\n');
            Object.assign(hold, { plan: plan.md, dir: plan.dir, rel: plan.rel, taskId: '1', task: 'Task 1 - slice 1', resume: 'next task 2' });
        }
        fs.writeFileSync(holdOf({ tmpdir: env.ALFRED_CODE_HOOK_LOG_DIR }, tp), JSON.stringify(hold));
    }
    return { p, tp, env, plan, via, edit, ledger, statusFile, resetStatus };
}
test('PF1 tick: a done call past the trigger holds the next task\'s first change; the plan calls pass', () =>
{
    const s = folderSetup({ approve: true, start: ['1'] });
    const done = () => s.via(SHELL, 'Bash', { command: heredoc('done', `--plan ${PLAN_ROOT}/csv --task 1`, 'result: npm test - 12 passed') });
    assert.strictEqual(done().status, 0, 'the tick itself is never held');
    s.plan.run(['done', '--plan', 'csv', '--task', '1'], 'result: npm test - 12 passed\n');   // the call lands
    assert.strictEqual(s.via(SHELL, 'Bash', { command: heredoc('cursor', '--plan csv', 'note: step 4 BUILD - mode session') }).status, 0, 'cursor passes');
    s.plan.run(['cursor', '--plan', 'csv'], 'note: step 4 BUILD - mode session\n');
    assert.strictEqual(s.via(SHELL, 'Bash', { command: `${ENGINE} resume --plan csv` }).status, 0, 'resume passes');
    const held = s.edit();
    assert.strictEqual(held.status, 'ask', 'the next source edit is held');
    const said = held.stderr.replace(/\s+/g, ' ');
    assert.match(said, /plan task 'Task 1 - slice 1' was just ticked DONE in \.alfred\/docs\/work\/plans\/csv\//);
    assert.match(said, /\(now: 'step 4 BUILD - mode session - next task 2'\)/, 'the status on disk at the denial');
    assert.match(said, /a plan-status\.js cursor call passes/);
    assert.match(s.ledger(), /"kind":"tick-offer"/);
});
test('PF1 tick: not armed on the last task, with another task in flight, under the trigger, or for a seat', () =>
{
    const arms = (opts: PlanOpts & { tick?: string }, extra: { payload?: Row } = {}, more: { carry?: number, hold?: string } = {}) =>
    {
        const s = folderSetup({ approve: true, start: ['1'], ...opts }, more);
        s.via(SHELL, 'Bash', { command: `${ENGINE} done --plan csv --task ${opts.tick || '1'}` }, extra.payload);
        return /"kind":"tick-offer"/.test(s.ledger());
    };
    assert.strictEqual(arms({}), true, 'the base case arms');
    assert.strictEqual(arms({ cards: 1 }), false, 'the last task');
    assert.strictEqual(arms({ start: ['1', '2'] }), false, 'another task is in_progress');
    assert.strictEqual(arms({ start: ['1'], block: ['2'] }), true, 'a blocked task is parked');
    assert.strictEqual(arms({}, {}, { carry: 100000 }), false, 'under the trigger');
    assert.strictEqual(arms({}, { payload: { agent_id: 'a1' } }), false, 'a seat');
    assert.strictEqual(arms({ start: [], tick: '2' }), false, 'a todo task: the engine refuses the done (R27)');
});
test('PF1 tick: a done that did not land leaves no hold (R27); unreadable status arms nothing', () =>
{
    const s = folderSetup({ approve: true, start: ['1'] });
    s.via(SHELL, 'Bash', { command: `${ENGINE} done --plan csv --task 1` });          // no result: line - refused by the engine
    assert.strictEqual(s.edit().status, 0, 'the task is still in_progress on disk: the hold is dropped');
    assert.match(s.ledger(), /"kind":"tick-hold"[^\n]*"outcome":"not-landed"/);
    const g = folderSetup({ approve: true, start: ['1'] });
    fs.writeFileSync(path.join(g.plan.dir, 'status.json'), '{');
    g.via(SHELL, 'Bash', { command: `${ENGINE} done --plan csv --task 1` });
    assert.doesNotMatch(g.ledger(), /tick-offer/);
});
test('the status gate: the mod enabled in the account settings writes the file, neither route writes none', () =>
{
    const call = (settings: Row | null) =>
    {
        const account = fs.mkdtempSync(path.join(TMP, 'gate-acct-'));
        if (settings) fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify(settings));
        const s = folderSetup({ approve: true });
        s.env.CLAUDE_CONFIG_DIR = account;
        s.via(SHELL, 'Bash', { command: `${ENGINE} start --plan csv --task 1` });
        return s.statusFile();
    };
    assert.ok(fs.existsSync(call({ enabledPlugins: { 'alfred-mods@market': true } })), 'written through the settings route');
    assert.ok(!fs.existsSync(call(null)), 'no mod: no file');
});
test('PF1: the plan call sets the session plan - four spellings name one folder, complete and a seat set nothing', () =>
{
    const s = folderSetup({ approve: true });
    const plan = () => { try { return JSON.parse(fs.readFileSync(s.statusFile(), 'utf8')).plan; } catch { return undefined; } };
    for (const ref of ['csv', `${PLAN_ROOT}/csv`, `${PLAN_ROOT}/csv/csv.md`, `${PLAN_ROOT.replace(/\//g, '\\')}\\csv\\`])
    {
        s.resetStatus();
        s.via(SHELL, 'Bash', { command: `${ENGINE} start --plan ${ref} --task 1` });
        assert.strictEqual(plan(), `${PLAN_ROOT}/csv/`, ref);
    }
    s.resetStatus();
    s.via(SHELL, 'Bash', { command: `${ENGINE} complete --plan csv` });
    s.via(SHELL, 'Bash', { command: `${ENGINE} list` });
    s.via(SHELL, 'Bash', { command: `${ENGINE} show --plan csv` });
    s.via(SHELL, 'Bash', { command: `${ENGINE} start --plan "$P" --task 1` });
    s.via(SHELL, 'Bash', { command: `${ENGINE} start --plan csv --task 1` }, { agent_id: 'a1' });
    assert.strictEqual(plan(), undefined, 'complete, list, show, a variable ref and a seat write no status file');
    s.via(SHELL, 'Bash', { command: `${ENGINE} resume --plan csv` });
    assert.strictEqual(plan(), `${PLAN_ROOT}/csv/`, 'resume sets it');
});
test('PF1: the hold passes every plan call on its three routes, and still holds a call that also writes a file (F4)', () =>
{
    const ps = `${ENGINE} done --plan csv --task 1 @'\nresult: ok\n'@`;
    for (const route of ['compact', 'idle', 'tick'])
    {
        const s = folderSetup({ approve: true, start: ['1'] }, { hold: route });
        assert.strictEqual(s.via(SHELL, 'Bash', { command: `${ENGINE} resume --plan csv` }).status, 0, `${route}: resume`);
        assert.strictEqual(s.via(SHELL, 'Bash', { command: heredoc('done', '--plan csv --task 1', 'result: a > b') }).status, 0, `${route}: done with a heredoc`);
        assert.strictEqual(s.via(SHELL, 'PowerShell', { command: ps }).status, 0, `${route}: a PowerShell here-string`);
        assert.strictEqual(s.via(SHELL, 'Bash', { command: `${ENGINE} resume --plan csv > out.txt` }).status, 'ask', `${route}: a call that also writes a file`);
    }
});
// B3: the one flow-end rule reads another plugin's walk command as it reads alfred-code's. A walk is no slash command that merely ends
// the flow before it: the walk row leaves `track.slash` false (it is a boolean, `walkOfPrompt(prompt) === ''`), and the next typed
// slash command ends the walk. `flowEndStep` itself does not change.
test('flowEndStep: /alfred-tools:update opens a walk as /alfred-code:update does, and the next typed slash command ends it', async () =>
{
    const prelude = await import('../stack/hooks/hook-prelude.mts');
    const { flowEndStep } = prelude;
    const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
    for (const walk of ['/alfred-code:update', '/alfred-tools:update', '/alfred-tools:install', '/acme-kit:setup acme-app'])
    {
        const track: Row = {};
        assert.strictEqual(flowEndStep(track, typed(walk)), 'end', `${walk}: a typed command ends the flow before it`);
        assert.strictEqual(track.slash, false, `${walk}: a walk is no slash command that ends one`);
        assert.strictEqual(flowEndStep(track, typed('/task-solve x')), 'end', `${walk}: the next typed slash command ends the walk`);
        assert.strictEqual(track.slash, true, 'an ordinary slash command ends one');
    }
    const track: Row = {};
    flowEndStep(track, typed('/alfred-tools:update'));
    assert.strictEqual(flowEndStep(track, typed('/alfred-code:mode:auto-run on')), '', 'a mode switch leaves the walk');
    assert.strictEqual(flowEndStep(track, typed('/superpowers:brainstorming')), 'end', 'a namespaced skill ends it');
});
