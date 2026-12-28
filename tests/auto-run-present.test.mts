// The typed `present` under auto-run, for questions and for what the model is told: every ask stays on screen, a turn that asks
// in prose is sent to the question tool, no hook text says that nobody answers, and a request to be asked holds a picked turn
// once. Under `away` and a bare `on` today's holds stand. Made-up shapes only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { autoStamp, marker, openRun, transcript as oldTranscript } from './auto-run-fixture.mts';
import { TMP, answers, decision, kinds, live, project, q,reason, send, toolResult, toolUse, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { answerRows, appendRows } from './presence-rows-fixture.mts';
import { ASK_FIRST_LINE, PRESENT_ASKS, PRESENT_OUTWARD, PRESENT_RUN_ON, autoLineFor } from '../stack/hooks/mode-words-constants.mts';
import { permissionModeLine } from '../stack/hooks/guard-fresh-session-start-permissions.mts';
import { asksForQuestions } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { AUTO_LINE_FACT } from '../stack/hooks/guard-stop-contract-closes-constants.mts';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
// What no hook may tell a session whose user typed `present`.
const NOBODY = ['whoever is at the terminal', 'Nobody answers', 'never put as an ask', 'decide what you can yourself', 'option or is parked', 'While you are away', 'goes under Left for you'];
const calm = (name: string, text: string): void => { for (const phrase of NOBODY) assert.ok(!text.includes(phrase), `${name}: says '${phrase}'\n${text}`); };

// A project with a live auto-run stamp and the saved word; '' saves none, which is the clock.
function held(sid: string, word: string): Project
{
    const p = live(sid);
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ...(word ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) } }));
    return p;
}
const envOf = (p: Project, env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env });
function hook(p: Project, file: string, payload: Row, env: NodeJS.ProcessEnv = {}): { status: number | null; stdout: string; stderr: string; context: string }
{
    const r = spawnSync(process.execPath, [path.join(HOOKS, file)], { encoding: 'utf8', input: JSON.stringify({ cwd: p.root, ...payload }), env: envOf(p, env) });
    let context = '';
    try { context = String((JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext?: string } }).hookSpecificOutput.additionalContext || ''); } catch { /* no JSON: no context */ }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, context };
}
const stop = (p: Project, sid: string, t: string, message: string, env: NodeJS.ProcessEnv = {}) =>
    hook(p, 'guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, transcript_path: t, last_assistant_message: message }, env);

// ---- the asks -------------------------------------------------------------------------------------------------------------
const ASKS = [
    ['a design choice with one mark', q('Which order should the list open in?', ['By name (Recommended)', 'By date'])],
    ['a choice with no mark', q('Which order should the list open in?', ['By name', 'By date'])],
    ['a question that waits', q('waits for you: delete these folders?', ['Keep them (Recommended)', 'Delete them'])],
    ['a plan approval', q('Plan ready. Build it?', ['Approve - build in this session (Recommended)', 'Not yet'])],
    ['a commit', q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])],
    ['a push', q('The branch is built. Push it?', ['Push to origin (Recommended)', 'Keep it local'])],
    ['a multi-select', q('Which columns should show?', ['Name (Recommended)', 'Date', 'Size'], true)],
] as const;

test('under present every ask stays with the user: no answer, no deny, one row', () =>
{
    ASKS.forEach(([name, ask], i) =>
    {
        const sid = `pa${i}`;
        const p = held(sid, 'present');
        const r = send(p, sid, [ask], oldTranscript(TMP));
        assert.strictEqual(answers(r), null, `${name}: ${r.stdout}`);
        // the unmarked one meets the form check every attended ask meets; no other ask is denied
        if (name === 'a choice with no mark') assert.match(reason(r), /without exactly one option marked '\(Recommended\)'/, name);
        else assert.strictEqual(decision(r), undefined, `${name}: ${r.stdout}`);
        const rows = kinds(p, sid, 'auto-ask-waits');
        assert.strictEqual(rows.length, 1, name);
        assert.match(String(rows[0]?.reason), /the user is present$/, name);
        assert.strictEqual(kinds(p, sid, 'auto-answer').length, 0, name);
    });
});

test('under present the form checks still run', () =>
{
    const voice = held('pv', 'present');
    const dashed = send(voice, 'pv', [q('Which order should the list open in — by name?', ['By name (Recommended)', 'By date'])], oldTranscript(TMP));
    assert.strictEqual(answers(dashed), null);
    assert.ok(/updatedInput|permissionDecisionReason/.test(dashed.stdout), dashed.stdout);
    assert.ok(!JSON.stringify(JSON.parse(dashed.stdout).hookSpecificOutput.updatedInput ?? {}).includes('—'), 'the corrected text goes out');
    const step = held('ps', 'present');
    const run = send(step, 'ps', [q('Who runs the login command?', ['I run it myself (Recommended)', 'Skip it'])], oldTranscript(TMP));
    assert.strictEqual(decision(run), 'deny', run.stdout);
    assert.ok(reason(run).length > 0);
});

test('present launched unattended answers, and so does a bare on with a new prompt', () =>
{
    const ask = q('Which order should the list open in?', ['By name (Recommended)', 'By date']);
    const alone = held('pu', 'present');
    assert.deepStrictEqual(answers(send(alone, 'pu', [ask], oldTranscript(TMP), { ALFRED_CODE_UNATTENDED: '1' })), { [ask.question]: 'By name (Recommended)' });
    const bare = held('pb', '');
    assert.deepStrictEqual(answers(send(bare, 'pb', [ask], typedAgo())), { [ask.question]: 'By name (Recommended)' });
});

// ---- the Stop flow under a live run marker --------------------------------------------------------------------------------
const PROSE = 'The list view is built. Shall the list open sorted?';
const ON_QUESTION = 'The header row is in place. Is the header row sticky on scroll?';
const BETWEEN = 'Stage 2 of 4 is done; stage 3 starts next.';
const PUSH_WAITS = 'The branch is built and its tests pass. The push waits for an OK.';
const ATTENDED = /goes through the AskUserQuestion tool/;
const OPEN = /auto-run is on and its run is not closed/;

function runStop(sid: string, word: string, message: string, extra: Row[] = [], env: NodeJS.ProcessEnv = {})
{
    const p = held(sid, word);
    openRun(p, sid);
    const r = stop(p, sid, oldTranscript(TMP, extra), message, env);
    return { p, ...r };
}

test('under present a question in prose is held for the question tool, and the run stays open', () =>
{
    for (const [sid, message] of [['s1', PROSE], ['s2', ON_QUESTION]] as const)
    {
        const r = runStop(sid, 'present', message);
        assert.strictEqual(r.status, 2, r.stderr);
        assert.match(r.stderr, ATTENDED, message);
        assert.doesNotMatch(r.stderr, OPEN, message);
        assert.ok(fs.existsSync(marker(r.p, sid)), 'the marker stands');
        calm(message, r.stderr);
    }
});

test('under present a turn that stops between steps gets the run hold that asks', () =>
{
    const rows: ReadonlyArray<readonly [string, string, Row[]]> = [
        ['s3', BETWEEN, []],
        ['s4', PUSH_WAITS, []],
        ['s5', 'It reloads because the key changes. I can fix it if you want.', [typedRow('why does the list reload twice?')]],
        ['s6', BETWEEN, [...answerRows(60000, { source: 'user', result: { answers: {}, afkTimeoutMs: 60000 } }) as Row[], toolUse('t-after'), toolResult('t-after')]],
    ];
    for (const [sid, message, extra] of rows)
    {
        const r = runStop(sid, 'present', message, extra);
        assert.strictEqual(r.status, 2, `${sid}: ${r.stderr}`);
        assert.match(r.stderr, OPEN, sid);
        assert.ok(r.stderr.includes(PRESENT_RUN_ON), `${sid}: ${r.stderr}`);
        assert.ok(!r.stderr.includes('needs your OK: reply'), sid);
        assert.strictEqual(r.stderr.includes('Your answer to the user\'s question stands.'), sid === 's5', sid);
        calm(sid, r.stderr);
    }
});

test('under present a run close ends the run', () =>
{
    const r = runStop('s7', 'present', 'Done: the list view is built.\nLeft for you: nothing.');
    assert.ok(!fs.existsSync(marker(r.p, 's7')), r.stderr);
});

test('under present a turn that owes a grade between steps gets both holds in one', () =>
{
    const p = held('s8', 'present');
    fs.mkdirSync(path.join(p.root, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\ndescription: x\n---\n');
    autoStamp(p, 's8', `at: ${new Date().toISOString()}\n`);
    openRun(p, 's8');
    const draft = path.join(p.root, '.alfred', 'state', 'sessions', 'scoring', 's8', 'x', 'ab12cd34.draft.md');
    const t = oldTranscript(TMP, [{ type: 'assistant', message: { id: 'w-s8', content: [{ type: 'tool_use', id: 't-s8', name: 'Write', input: { file_path: draft, content: 'd' } }] } }]);
    const r = stop(p, 's8', t, BETWEEN, { ALFRED_CODE_SCORING: '1' });
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /^Stop: this request owes a grade/);
    assert.ok(r.stderr.includes(PRESENT_RUN_ON), r.stderr);
    calm('the joint hold', r.stderr);
});

test('under away and under a bare on the four turns get today\'s run hold', () =>
{
    let n = 0;
    for (const word of ['away', ''])
        for (const message of [PROSE, ON_QUESTION, BETWEEN, PUSH_WAITS])
        {
            const r = runStop(`t${++n}`, word, message);
            assert.strictEqual(r.status, 2, r.stderr);
            assert.match(r.stderr, OPEN, `${word || 'on'}: ${message}`);
            assert.ok(r.stderr.includes('Take each stop\'s (Recommended) option and decide what you can yourself; an act that needs the user\'s OK is left undone and listed under \'Left for you\', never put as an ask.'), r.stderr);
            assert.ok(r.stderr.includes('needs your OK: reply'), r.stderr);
            assert.ok(!r.stderr.includes(PRESENT_RUN_ON), r.stderr);
        }
});

// ---- what a hook says during a run ----------------------------------------------------------------------------------------
const start = (p: Project, sid: string, env: NodeJS.ProcessEnv = {}, extra: Row = {}) => hook(p, 'guard-fresh-session-start.js', {
    hook_event_name: 'UserPromptExpansion', session_id: sid, transcript_path: typedAgo(), expansion_type: 'slash_command', command_name: 'mode-auto-run',
    command_args: 'fix the demo', prompt: '/mode-auto-run fix the demo', ...extra,
}, env);
const submit = (p: Project, sid: string, prompt: string, file = 'guard-fresh-session-start.js') =>
    hook(p, file, { hook_event_name: 'UserPromptSubmit', session_id: sid, transcript_path: typedAgo([typedRow(prompt)]), prompt });

const ASK_NINE = '(9) When an act does not run, look for another honest way to finish the task before the step is left - a new folder name instead of a delete, the docs page instead of the code query, a local copy instead of the outside file. A way never reaches the blocked effect by another route. Only then list the act under Left for you.';
const OWN_LIMIT = 'A limit you wrote yourself is no rule of the user\'s: call something their rule only where they typed or saved it. An item goes under Left for you only where it needs their money, account, device, a person or a decision.';
const SERIES = 'When the run holds a series of outward acts of one kind';

test('the run contract and the banner take their opening by who is there', () =>
{
    const here = start(held('c1', 'present'), 'c1').context;
    assert.ok(here.includes(PRESENT_ASKS), here);
    assert.ok(here.includes(PRESENT_OUTWARD), here);
    assert.ok(here.includes(SERIES), here);
    assert.match(here, /A finding the run raises, a MINOR included, is fixed in the run when the fix stays inside the change; one that needs the user's decision or an outward act is put to them\./);
    assert.ok(here.includes(ASK_NINE.replace('Only then list the act under Left for you.', 'Only then ask the user.')), here);
    assert.ok(!here.includes(OWN_LIMIT), here);
    assert.ok(here.includes('**Auto-run: ON, you are present**'), here);
    calm('the contract under present', here);

    const gone = start(held('c2', 'away'), 'c2').context;
    assert.ok(gone.includes('Nobody answers until the run ends: an ask is answered, parked or yours to decide. '), gone);
    assert.ok(gone.includes(ASK_NINE), gone);
    assert.ok(gone.includes(OWN_LIMIT), gone);
    assert.ok(gone.includes('**Auto-run: ON, you are away**'), gone);
    assert.ok(!gone.includes('A prompt in the first 10 minutes'), gone);

    const clock = start(held('c3', ''), 'c3').context;
    assert.ok(clock.includes('Nobody answers until the run ends, whoever is at the terminal: an ask is answered, parked or yours to decide. '), clock);
    assert.ok(clock.includes('(3) Commit through the usual gates; never push, merge, deploy or send anything out'), clock);
    assert.ok(clock.includes(ASK_NINE), clock);
    assert.ok(!clock.includes(OWN_LIMIT), clock);
    assert.ok(clock.includes('**Auto-run: ON** for /mode-auto-run - every question takes its (Recommended) option'), clock);
});

test('the permissions line says who answers a prompt', () =>
{
    assert.strictEqual(permissionModeLine('default', 'present'), 'Permissions (default): calls no allow rule covers will prompt. You are present, so each prompt waits for you and nothing is parked.');
    assert.strictEqual(permissionModeLine('auto', 'present'), 'Permissions (auto): Claude Code\'s classifier answers. A call it blocks that the run still needs is put to you through the question tool.');
    assert.strictEqual(permissionModeLine('plan', 'present'), 'Permissions (plan): leave plan mode (Shift+Tab): a build cannot run in it.');
    assert.strictEqual(`${permissionModeLine('default', 'away')} A prompt in the first 10 minutes after your last message or answer still waits: answer it before you leave.`, permissionModeLine('default'));
    for (const mode of ['auto', 'plan', 'dontAsk']) assert.strictEqual(permissionModeLine(mode, 'away'), permissionModeLine(mode), mode);
});

test('a solve flow that is not there puts a code change to a present user', () =>
{
    const here = start(held('f1', 'present'), 'f1').context;
    assert.match(here, /Solve flow: not installed here - put a code change to the user before you make it\./);
    assert.match(start(held('f2', 'away'), 'f2').context, /Solve flow: not installed here - a code change goes under Left for you\./);
});

test('the mid-run note, the bare on line and the reminder line follow the word', () =>
{
    const here = held('n1', 'present');
    openRun(here, 'n1');
    const note = submit(here, 'n1', 'use the other endpoint instead').context;
    assert.match(note, /INPUT to the run.*; put each choice of theirs through the question tool\. If this message/s);
    calm('the mid-run note', note);
    const gone = held('n2', 'away');
    openRun(gone, 'n2');
    assert.match(submit(gone, 'n2', 'use the other endpoint instead').context, /each ask takes its \(Recommended\) option or is parked, whoever is at the terminal/);

    // the reminder runs beside the hook that applies the switch, so on that prompt it says nothing of auto-run
    const switched = submit(held('n3', 'present'), 'n3', '/alfred-code:mode:auto-run on', 'communication-reminder.js').context;
    assert.doesNotMatch(switched, /auto-run: on/);

    for (const [sid, word] of [['r1', 'present'], ['r2', 'away'], ['r3', '']] as const)
    {
        const line = submit(held(sid, word), sid, 'carry on', 'communication-reminder.js').context;
        assert.ok(line.includes(autoLineFor(word || 'clock')), `${word || 'on'}: ${line}`);
        if (word === 'present') calm('the reminder', line);
    }
    assert.strictEqual(autoLineFor('clock'), 'auto-run: on - each ask takes its (Recommended) option or is parked; only /alfred-code:mode:auto-run off ends it');
    assert.strictEqual(autoLineFor('present', 'app'), 'auto-run: on, inherited from app, the user is present - each project question and each guard prompt goes to them; /alfred-code:mode:auto-run off here stops it for this folder');
    assert.strictEqual(autoLineFor('away', 'app'), 'auto-run: on, inherited from app, the user is away - each ask takes its (Recommended) option, a harmless act and a local commit are done, the rest is parked; /alfred-code:mode:auto-run off here stops it for this folder');
});

// ---- 'ask me before you choose' -------------------------------------------------------------------------------------------
const WISH = 'Ask me before you choose';
const PICKED = 'The list is split into two files.\nauto: order -> A first';

test('a request to be asked gets one line with the prompt, under present alone', () =>
{
    assert.ok(submit(held('w1', 'present'), 'w1', WISH).context.includes(ASK_FIRST_LINE));
    for (const [sid, word] of [['w2', 'away'], ['w3', '']] as const) assert.ok(!submit(held(sid, word), sid, WISH).context.includes(ASK_FIRST_LINE), word);
    assert.ok(!submit(held('w4', 'present'), 'w4', 'sort the list by name').context.includes(ASK_FIRST_LINE));
});

test('a turn that logs a pick after such a request, with no question put, is sent back once', () =>
{
    const p = held('h1', 'present');
    const t = typedAgo([typedRow(WISH)]);
    const first = stop(p, 'h1', t, PICKED);
    assert.strictEqual(first.status, 2, first.stderr);
    assert.ok(first.stderr.includes(ASK_FIRST_LINE), first.stderr);
    assert.strictEqual(kinds(p, 'h1', 'ask-first').length, 1);
    assert.ok(!stop(p, 'h1', t, PICKED).stderr.includes(ASK_FIRST_LINE), 'the second Stop passes');

    const asked = held('h2', 'present');
    const after = typedAgo([typedRow(WISH)]);
    appendRows(after, answerRows(30000));
    assert.ok(!stop(asked, 'h2', after, PICKED).stderr.includes(ASK_FIRST_LINE), 'a question was put');

    const newer = held('h3', 'present');
    assert.ok(!stop(newer, 'h3', typedAgo([typedRow(WISH), toolUse('t-h3'), toolResult('t-h3'), typedRow('now sort it by date')]), PICKED).stderr.includes(ASK_FIRST_LINE), 'a newer request without the wish');

    for (const [sid, word] of [['h4', 'away'], ['h5', '']] as const)
        assert.ok(!stop(held(sid, word), sid, typedAgo([typedRow(WISH)]), PICKED).stderr.includes(ASK_FIRST_LINE), word || 'on');
});

// ---- the request to be asked moves `present` alone ------------------------------------------------------------------------
const LATER_WISH = 'Build the list view. Ask me before you start the migration.';
test('the new wish phrase is read under present alone: off, a bare on and away judge as before', () =>
{
    const design = q('Which order should the list open in?', ['By name (Recommended)', 'By date']);
    for (const [sid, word] of [['i1', ''], ['i2', 'away']] as const)
    {
        const p = held(`${sid}a`, word);
        assert.deepStrictEqual(answers(send(p, `${sid}a`, [design], oldTranscript(TMP, [typedRow(LATER_WISH)]))), { [design.question]: 'By name (Recommended)' }, word || 'on');
        const r = runStop(`${sid}s`, word, PROSE, [typedRow(LATER_WISH)]);
        assert.strictEqual(r.status, 2, `${word || 'on'}: ${r.stderr}`);
        assert.match(r.stderr, OPEN, word || 'on');
    }
    const off = project(); // no run stamp: the mode is off
    assert.strictEqual(answers(send(off, 'i3', [design], oldTranscript(TMP, [typedRow(LATER_WISH)]))), null, 'off');
    assert.strictEqual(asksForQuestions(LATER_WISH), false, 'off, a bare on and away');
    assert.strictEqual(asksForQuestions(LATER_WISH, true), true, 'present');
    for (const present of [false, true]) assert.strictEqual(asksForQuestions('Decide it yourself rather than ask me before you choose.', present), false, `rather than, ${present}`);
    assert.strictEqual(asksForQuestions('Ask me questions first.'), true, 'an old phrase');
});

// ---- the `auto:` note -------------------------------------------------------------------------------------------------------
test('a logged pick is no unrecorded answer under present, and still is under a bare on and away', () =>
{
    const close = 'Done: the list view is built.\nauto: order -> A first\nLeft for you: nothing.';
    for (const [sid, word, noted] of [['l1', 'present', false], ['l2', '', true], ['l3', 'away', true]] as const)
    {
        const r = runStop(sid, word, close);
        assert.strictEqual(`${r.stdout}${r.stderr}`.includes(AUTO_LINE_FACT) || r.stdout.includes('send your whole last answer again'), noted, `${word || 'on'}: ${r.stdout}${r.stderr}`);
    }
});

// ---- what counts as a logged pick -------------------------------------------------------------------------------------------
test('the send-back reads a pick line with an arrow, outside a fence, bold or plain', () =>
{
    const rows: ReadonlyArray<readonly [string, string, boolean]> = [
        ['k1', 'A sample:\n```\nauto: order -> A first\n```\nNothing was picked.', false],
        ['k2', 'The scanner reports:\nauto: the scan has finished', false],
        ['k3', 'Split in two.\n**auto:** order -> A first', true],
        ['k4', 'Split in two.\n- auto: order → A first', true],
    ];
    for (const [sid, message, sent] of rows)
    {
        const r = stop(held(sid, 'present'), sid, typedAgo([typedRow(WISH)]), message);
        assert.strictEqual(r.stderr.includes(ASK_FIRST_LINE), sent, `${sid}: ${r.stderr}`);
    }
});
