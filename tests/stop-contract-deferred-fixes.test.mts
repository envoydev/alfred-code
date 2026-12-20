// Session audit 2026-11-27, seat A (the deferred fixes of guard-stop-contract.js). Each test is named for the defect it pins.
// Asks go through the hook's real PreToolUse route under auto-run; Stop closes go through its real Stop route.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

isolateHookSuite();

interface LedgerRow
{
    kind: string;
}
interface Option
{
    label: string;
    description: string;
}
type Env = Record<string, string>;

for (const k of Object.keys(process.env)) if (k.startsWith('ALFRED_CODE_')) delete process.env[k];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-deferred-'));
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
delete process.env.CLAUDE_PROJECT_DIR;
process.chdir(TMP);

let counter = 0;
const iso = (ms: number): string => new Date(ms).toISOString();
function project(): { root: string; gate: string; blocks: string }
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    return { root, gate: path.join(approvals, 'APPROVAL'), blocks: path.join(root, '.alfred', 'statistics', 'hook-blocks') };
}
function autoTranscript(): string
{
    const file = path.join(TMP, `t-${++counter}.jsonl`);
    // 11 minutes old: the user reads as away, so the asks under test are still answered (task 9)
    const at = iso(Date.now() - 11 * 60 * 1000);
    const typed = (text: string) => ({ type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: [{ type: 'text', text }] } });
    const said = (usage: Record<string, number>) => ({ type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${++counter}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage } });
    const rows = [
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } },
        typed('take every recommendation'), typed('go'), said({ cache_creation_input_tokens: 20000 }), said({ cache_read_input_tokens: 30000 }),
    ];
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return file;
}
const ledger = (p: { blocks: string }, sid: string): LedgerRow[] => { try { return fs.readFileSync(path.join(p.blocks, `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const opt = (label: string, description = 'd'): Option => ({ label, description });

// One AskUserQuestion under a live auto-run stamp of its own session. Returns the ledger's waits (D1: a parked or a decided ask) and answers and the raw output.
function ask(question: string, options: Option[], env: Env = {})
{
    const p = project();
    const sid = `d${++counter}`;
    fs.writeFileSync(p.gate, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    const input = { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: sid, cwd: p.root, transcript_path: autoTranscript(),
        tool_input: { questions: [{ question, header: 'H', multiSelect: false, options }] } };
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8',
        env: { ...process.env, CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...env } });
    const rows = ledger(p, sid);
    return { waits: rows.filter((x) => x.kind === 'auto-ask-parked' || x.kind === 'auto-ask-decided'), answers: rows.filter((x) => x.kind === 'auto-answer'), out: `${r.stdout}\n${r.stderr}`, status: r.status };
}
const PICK = [opt('Build it (Recommended)'), opt('Revise')];
const SLOW_PATH_BOUND_MS = 2500;
const answeredByAuto = (question: string, options: Option[] = PICK, env?: Env): boolean => ask(question, options, env).answers.length === 1;
const waitsOn = (question: string, options: Option[] = PICK, env?: Env): boolean => { const r = ask(question, options, env); return r.answers.length === 0 && r.waits.length === 1; };

// A Stop close over a transcript holding one typed turn and the reply.
function stop(reply: string, { env = {}, rows = [] }: { env?: Env; rows?: unknown[] } = {})
{
    const p = project();
    const sid = `s${++counter}`;
    fs.mkdirSync(p.blocks, { recursive: true });
    if (rows.length) fs.writeFileSync(path.join(p.blocks, `${sid}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const file = path.join(TMP, `t-${++counter}.jsonl`);
    const at = iso(Date.now() - 60000);
    const lines = [{ type: 'user', timestamp: at, message: { role: 'user', content: 'go' } },
        { type: 'assistant', timestamp: at, message: { id: `m${counter}`, role: 'assistant', content: [{ type: 'text', text: reply }] } }];
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', cwd: p.root,
        input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: file, last_assistant_message: reply }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...env } });
    return { status: r.status, stderr: r.stderr, stdout: r.stdout };
}
const passes = (reply: string): boolean => stop(reply).status === 0;
const holds = (reply: string): boolean => stop(reply).status === 2;

// ---- group (a): prose and wait items ----

test('L1-02: "Are you back from lunch?" is no more answered under auto-run than "Are you back?"', () =>
{
    assert.strictEqual(answeredByAuto('Are you back?'), false, 'control: the short form is blocked');
    for (const question of ['Are you back from lunch?', 'Are you back at your desk?', 'Are you there with the team now?'])
        assert.strictEqual(answeredByAuto(question), false, question);
    assert.strictEqual(answeredByAuto('Are you back to the old plan or the new one?'), true, 'a question about a plan stays an ordinary ask');
});

test('L1-03: "Hold the push until green and deploy now" deploys, so the ask waits', () =>
{
    const deploy = [opt('Hold the push until green and deploy now (Recommended)'), opt('Revise')];
    assert.strictEqual(waitsOn('Which route?', deploy), true, 'the deploy is the pick\'s own act');
    assert.strictEqual(answeredByAuto('Which route?', [opt('Hold the push until green (Recommended)'), opt('Revise')]), true, 'control: a pure hold is answered');
    assert.strictEqual(answeredByAuto('Which route?', [opt('Hold the push until green and then run the tests (Recommended)'), opt('Revise')]), true, 'a local act after the deferral is no outward act');
    assert.strictEqual(waitsOn('Which route?', [opt('Hold the push until green, then deploy (Recommended)'), opt('Revise')]), true, 'then deploy');
});

test('L1-08: "Tell me if I should have used another flag." is a past-tense courtesy and passes', () =>
{
    assert.ok(passes('Done: the lint run is clean.\n\nTell me if I should have used another flag.'));
    assert.ok(holds('Done: the lint run is clean.\n\nTell me if I should push it.'), 'control: a decision is held');
});

test('X-1: "Let me know if it happens again." passes as "Tell me if it happens again." does', () =>
{
    assert.ok(passes('Done: the lint run is clean.\n\nTell me if it happens again.'), 'control');
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if it happens again.'));
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if anything breaks.'));
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know if you want me to push it.'), 'a decision word keeps the hold');
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know whether to push it.'), 'whether to');
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know if I should push it.'), 'if I should');
});

test('L2-11: a waited ask that also fails the mark check is parked, not decided', () =>
{
    const r = ask('waits for you: pick the region', [opt('Skip it'), opt('West (Recommended)')]);
    assert.match(r.out, /Not asked - auto-run is on and this act waits for the user \(waits for you: pick the region\)/, 'the ask is parked (D1), never handed back by the mark check');
});

test('L2-29: a Stop held for another reason still carries the note for an unrecorded auto line', () =>
{
    const r = stop("Fixed the lint run.\n\nAuto: 'Commit now?' -> 'Commit now (Recommended)'\n\nShall I push it now?");
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /does not hold: no auto-run answer is on record/);
    const clean = stop("Fixed the lint run.\n\nAuto: 'Commit now?' -> 'Commit now (Recommended)'\n");
    assert.strictEqual(clean.status, 0, 'control: the exit 0 route still carries the note as context');
    assert.match(clean.stdout, /no auto-run answer is on record/);
    const noAuto = stop('Fixed the lint run.\n\nShall I push it now?');
    assert.strictEqual(noAuto.status, 2);
    assert.doesNotMatch(noAuto.stderr, /on record/, 'no auto line, no note');
});

// ---- group (b): grade items ----

test('L2-20: each grade is paired with the pass in its own clause', () =>
{
    assert.strictEqual(answeredByAuto('The spec 95/100 (pass 90), plan 60/100 (pass 50). Accept both?'), true, 'both pass');
    assert.strictEqual(waitsOn('The spec 95/100 (pass 90), plan 40/100 (pass 50). Accept both?'), true, 'the plan is under its own pass');
    assert.strictEqual(waitsOn('The spec 85/100 (pass 90), plan 60/100 (pass 50). Accept both?'), true, 'the spec is under its own pass');
    assert.strictEqual(answeredByAuto('The spec scored 95 of 100 (pass 90), plan scored 60 of 100 (pass 50). Accept both?'), true, 'the "of 100" form pairs too');
});

test('L2-21a: a grade with no pass named is judged against the scoring level, else 90', () =>
{
    assert.strictEqual(waitsOn('The plan scored 60/100. Accept it?'), true, 'under the default level 80');
    assert.strictEqual(answeredByAuto('The plan scored 85/100. Accept it?'), true, 'over the default level 80');
    assert.strictEqual(waitsOn('The plan scored 85/100. Accept it?', PICK, { ALFRED_CODE_SCORING_LEVEL: '90' }), true, 'under a level of 90');
    assert.strictEqual(answeredByAuto('The plan scored 92/100. Accept it?', PICK, { ALFRED_CODE_SCORING_LEVEL: '90' }), true, 'over a level of 90');
});

test('L2-22: "The pass score is 90" in a sentence of its own is the pass of the grade before it', () =>
{
    assert.strictEqual(waitsOn('The plan scored 85/100. The pass score is 90. Accept it?'), true, '85 under 90, over the default 80');
    assert.strictEqual(answeredByAuto('The plan scored 95/100. The pass score is 90. Accept it?'), true, '95 over 90');
});

test('L2-23: a count of unit tests, findings, cases or assertions is no grade', () =>
{
    for (const noun of ['unit tests', 'findings', 'cases', 'assertions', 'failing tests'])
        assert.strictEqual(answeredByAuto(`The plan scored 45 of 50 ${noun}. Next?`), true, noun);
    assert.strictEqual(waitsOn('The plan scored 45 of 50. Next?'), true, 'control: a bare "45 of 50" is a grade under its pass');
    assert.strictEqual(waitsOn('The plan scored 45 of 50 and tests pass. Next?'), true, 'a connector is no filler word');
});

// ---- deferred-findings wave 2026-11-28, round 1 ----

test('L1-03 (r1): a noun phrase inside the deferral is no act of the pick, so the hold is answered', () =>
{
    const held = [
        'Hold the push until CI is green and the deploy until Monday',
        'Defer the merge until review and the deploy until the freeze ends',
        'Hold the push until CI passes and the release until Friday',
        'Hold until the push and deploy jobs finish',
        'Skip it until the tests and the merge are done',
    ];
    for (const label of held)
        assert.strictEqual(answeredByAuto('Which route?', [opt(`${label} (Recommended)`), opt('Revise')]), true, label);
    assert.strictEqual(waitsOn('Which route?', [opt('Hold the push until green and deploy now (Recommended)'), opt('Revise')]), true, 'keep: a bare act after the deferral waits');
    assert.strictEqual(answeredByAuto('Which route?', [opt('Hold the push until green (Recommended)'), opt('Revise')]), true, 'keep: a pure hold is answered');
});

test('X-1 (r1): "Let me know if you would rather I push it now" and its kin hand the decision back', () =>
{
    const decisions = [
        "Let me know if you'd rather I push it now.",
        "Let me know if that's OK and I'll push.",
        'Let me know if this looks right before I push.',
        "Let me know if you're happy for me to push.",
        'Let me know if the push should go out now.',
    ];
    for (const line of decisions) assert.ok(holds(`Done: the lint run is clean.\n\n${line}`), line);
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if I missed anything.'), 'a courtesy, like its Tell me twin');
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if I should have pushed.'), 'past tense');
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know if you want X.'), 'keep: you want');
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know if I should push.'), 'keep: I should');
    assert.ok(holds('Done: the lint run is clean.\n\nLet me know when the review is back.'), 'keep: when');
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if it happens again.'), 'keep: it happens again');
    assert.ok(passes('Done: the lint run is clean.\n\nLet me know if anything breaks.'), 'keep: anything breaks');
});

test('L2-21a (r1): a count of 30/100 endpoints is no grade, a grade word or the draft word before N/100 is', () =>
{
    assert.strictEqual(answeredByAuto('The plan migrates 30/100 endpoints first. Build it?'), true, 'a count after a verb');
    assert.strictEqual(answeredByAuto('The spec phase 1 covers 25/100 services. Approve?'), true, 'a count after covers');
    assert.strictEqual(waitsOn('The plan scored 60/100. Accept it?'), true, 'keep: scored');
    assert.strictEqual(waitsOn('The plan 60/100. Accept it?'), true, 'the draft word right before the grade');
    assert.strictEqual(waitsOn('The plan graded 60/100. Accept it?'), true, 'graded');
});

test('SLOW PATH (r1): a 100KB run of commas in an ask ends under 2.5 s of the clause split', () =>
{
    // The same ask without the commas carries the hook's start-up and the machine's load: the comma ask alone took
    // 517-925 ms in full parallel runs, and one run of 1,597 ms against 370 ms failed a loaded full suite (2026-12-08).
    // Each side keeps its fastest of three runs, so one load spike moves neither; a backtracking split is slow every run.
    // The split's own linear cost is real CPU: about 125 ms at rest and 750 ms at a load of 45 (both measured 2026-12-08),
    // so the bound sits past that, while a quadratic split over 100,000 commas would take minutes.
    const timed = (question: string): { ms: number; status: number | null } =>
    {
        const started = Date.now();
        const { status } = ask(question, PICK);
        return { ms: Date.now() - started, status };
    };
    const fastest = (question: string): { ms: number; status: number | null } =>
        [timed(question), timed(question), timed(question)].reduce((a, b) => (b.ms < a.ms ? b : a));
    const control = fastest('The plan Accept it?');
    const commas = fastest(`The plan ${','.repeat(100000)} Accept it?`);
    assert.ok(commas.status === 0 || commas.status === 2, `the hook ran (${commas.status})`);
    assert.ok(commas.ms - control.ms < SLOW_PATH_BOUND_MS, `took ${commas.ms} ms against ${control.ms} ms without the commas`);
});

// A step only the user can do - a command that asks for their password - is handed over as a command for them to run, not
// put as a decision (feedback 2026-12-07, a publish under auto-run: the hold turned 'run this in your own terminal, then say
// done' into an AskUserQuestion, and the user was asked four times around one password prompt).
test('a command only the user can run, handed over in prose, is no decision to hold', () =>
{
    const terminal = 'Progress: publish 2 of 4 steps\n\nYour user does not exist yet. Please create it in your own terminal, because it asks for your password:\n\n'
        + '```bash\ncd ~/app && docker compose exec -it app npm run user:add -- me\n```\n\nThen say \'done\', and I run the dry-run import.';
    assert.ok(passes(terminal), 'the hand-off in your own terminal passes');
    assert.ok(passes('Your user does not exist yet. It asks for your password, so run it here:\n\n```bash\n! docker compose exec -it app npm run user:add -- me\n```\n\nI run the import once it prints that the user was created.'), 'the ! form passes');
    assert.ok(passes('The rebuild is done.\n\nYour user is left: run it in your own terminal, since it asks for your password:\n\n```bash\nnpm run user:add -- me\n```'), 'a done close with the user step pending passes');
    assert.ok(holds(terminal.replace('Then say \'done\', and I run the dry-run import.', 'Should I also run the real import after it?')), 'control: a question beside the command is still held');
    assert.ok(holds('The rebuild is done.\n\nThen say \'done\' and I run the import.'), 'control: no command handed over, so the say-done wait is held');
});

test('the user-command hand-off: other asks beside it still hold, and only a real hand-off at the close counts (review 2026-12-07)', () =>
{
    const fence = '```bash\nnpm login\n```';
    assert.ok(holds(`Run this in your own terminal:\n\n${fence}\n\nThen say go and I publish, or tell me which registry you want instead.`), 'a decision beside the hand-off holds');
    assert.ok(holds('Publish to npm or to the private registry - your call.\n\n```bash\n! npm login\n```'), 'your call beside a ! block holds');
    assert.ok(holds('The rebuild is done; the tests print the same in your terminal:\n\n```\nok 1\n```\n\nThe release is not pushed yet.'), '\'in your terminal\' in passing is no hand-off');
    const handoff = 'Your user does not exist yet. Please create it in your own terminal, because it asks for your password:\n\n'
        + '```bash\nnpm run user:add -- me\n```\n\nThen open `http://localhost:3000/?setup=1` and say \'done\', and I run the import.';
    assert.ok(passes(handoff), 'a ? inside inline code or a URL asks nothing');
    assert.ok(passes('Your user does not exist yet. It asks for your password:\n\n~~~bash\n! npm run user:add -- me\n~~~\n\nThen say \'done\', and I run the import.'), 'a ~~~ block reads as a ``` block');
});

test('the user-command hand-off needs a step only the user can do, and keeps the close\'s other waits and choices (review round 2, 2026-12-07)', () =>
{
    assert.ok(holds('The rebuild is done. The release is not pushed yet.\n\nTo see it yourself, run this in your own terminal:\n\n```bash\nnode cli.js --help\n```'), 'a pending push above a demo command holds');
    assert.ok(holds('The rebuild is done. The release is not pushed yet.\n\n```bash\n! node cli.js --help\n```'), 'a ! demo command is no user-only step');
    assert.ok(holds('The fix is in. Please run the tests in your own terminal:\n\n```bash\nnpm test\n```\n\nThen say \'done\' and I commit.'), 'the tests are the model\'s own step');
    const login = 'The package is built. Please log in to npm in your own terminal, since it asks for your password:\n\n```bash\nnpm login\n```\n\n';
    assert.ok(holds(`${login}Then say 'done' and I publish, or 'skip' and I stop here.`), 'a two-way choice beside the wait holds');
    assert.ok(holds(`${login}Then say 'done', and I publish to npm - or to the private registry if you prefer.`), 'a choice after a dash holds');
    assert.ok(passes(`${login}Then say 'done', and I publish to npm.`), 'control: the plain hand-off passes');
});

test('the user-command hand-off: the step it unblocks, a plain \'or\' and \'log in\' as words (review round 3, 2026-12-07)', () =>
{
    const login = 'Please log in to npm in your own terminal, since it asks for your password:\n\n```bash\nnpm login\n```\n\n';
    assert.ok(passes(`The release build is done. It is not pushed yet: npm needs your login.\n\n${login}Then say 'done', and I publish.`), 'the pending publish waits on the login itself');
    assert.ok(passes(`The package is built.\n\n${login}Then say 'done', and I publish, which takes a minute or two.`), 'an \'or\' later in the sentence is no choice');
    assert.ok(holds('The fix is in.\n\nRun this in your own terminal to watch the log in real time:\n\n```bash\ntail -f build.log\n```\n\nThen say \'done\', and I commit.'), '\'log in real time\' is no login');
});

// Deferred from round 3 (2026-12-08): bash's own `!` (negation) also opens a line with '! ', so a `!` block is a hand-off
// only where its lead speaks to the user - 'you' / 'your', or a run, type, enter, paste or sign-in verb opening a sentence.
test('the user-command hand-off: a bash negation the model ran is no hand-off (deferred round 3, 2026-12-08)', () =>
{
    const negation = 'The rebuild is done. I checked that the config holds no password line:\n\n```bash\n! grep -q password config.yml\n```\n\nThe release is not pushed yet.';
    assert.ok(holds(negation), 'a negation the model ran, with a pending push, holds');
    assert.ok(passes('The release build is done. It is not pushed yet: npm needs your login.\n\nSign in once:\n\n```bash\n! npm login\n```\n\nThen say \'done\', and I publish.'), 'control: an imperative sign-in lead passes');
    assert.ok(passes('The release build is done. It is not pushed yet: npm needs a login.\n\nRun this with the prompt:\n\n```bash\n! npm login\n```\n\nThen say \'done\', and I publish.'), 'control: an imperative run lead passes');
});
