// Under auto-run an ask is answered, parked or left to the run, whoever is at the terminal (the user's field ruling, 2026-12-19, D1).
// Each case spawns the stop-contract hook with one PreToolUse AskUserQuestion payload under a live auto-run stamp and a user who typed a
// minute ago, then reads its stdout and the ledger. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { foreignWords, isolateHookSuite } from '../scripts/hook-test-env.mts';
import { autoStamp, nextId, transcript as fixtureTranscript } from './auto-run-fixture.mts';
import { approvalClause } from '../stack/hooks/guard-stop-contract-patterns.mts';

isolateHookSuite();

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-run-asks-'));
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.chdir(TMP);

type Row = Record<string, unknown>;
interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }
interface LedgerRow { kind?: string; reason?: string; detail?: { questions?: unknown[] } }
interface Project { root: string; gate: string; blocks: string; logDir: string }

const PARK_LEAD = 'Not asked - auto-run is on and this act waits for the user (';
const PARK_TAIL = '). Leave it undone, list it under \'Left for you\' with what it needs, and go on with the work that does not need it.';
const DECIDE = 'Not asked - auto-run is on. Decide it yourself: take the option you would recommend (for a multi-select, the set you would recommend), log it in the close as auto: <question> -> <choice>, and go on.';
const REPEAT = 'Not asked again - stop asking: write the park line for this act under Left for you (or take your own pick for a decide ask) and go on.';
const COVERED = 'Not asked - your word covers it: do it without an ask.';

function project(): Project
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    return { root, gate: path.join(approvals, 'APPROVAL'), blocks: path.join(root, '.alfred', 'statistics', 'hook-blocks'), logDir: fs.mkdtempSync(path.join(TMP, 'log-')) };
}
const q = (question: string, labels: string[], multiSelect = false, description = 'd'): Question =>
    ({ question, header: 'H', multiSelect, options: labels.map((label) => ({ label, description })) });
const typedRow = (text: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text }] } });
const toolUse = (id: string, name = 'Bash'): Row => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m${nextId()}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input: { command: 'true' } }] } });
const toolResult = (id: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const classifierDenial = (id: string): Row => ({ type: 'user', entrypoint: 'cli', toolDenialKind: 'automode-blocked',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions].' }] } });

// A transcript whose rows all read as typed a minute ago: the user is at the terminal, so only the dropped presence test lets the ask be judged.
const MINUTE = 60 * 1000;
function typedAgo(extra: Row[] = []): string
{
    const t = fixtureTranscript(TMP, extra);
    restamp(t);
    return t;
}
function restamp(t: string): void
{
    const at = new Date(Date.now() - MINUTE).toISOString();
    const out = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => ({ ...(JSON.parse(l) as Row), timestamp: at }));
    fs.writeFileSync(t, out.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const append = (t: string, extra: Row[]): void => { fs.appendFileSync(t, extra.map((r) => JSON.stringify({ ...r, timestamp: new Date().toISOString() })).join('\n') + '\n'); };

function send(p: Project, sid: string, questions: Question[], t: string, env: NodeJS.ProcessEnv = {}): { stdout: string; stderr: string; status: number | null }
{
    const spawned = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion',
        tool_input: { questions }, session_id: sid, cwd: p.root, transcript_path: t }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env } });
    assert.strictEqual(spawned.status, 0, `the hook exits 0: ${spawned.stderr}`);
    return { stdout: spawned.stdout, stderr: spawned.stderr, status: spawned.status };
}
const output = (r: { stdout: string }): Record<string, unknown> | null => { try { return (JSON.parse(r.stdout) as { hookSpecificOutput: Record<string, unknown> }).hookSpecificOutput; } catch { return null; } };
const decision = (r: { stdout: string }): unknown => output(r)?.permissionDecision;
const reason = (r: { stdout: string }): string => String(output(r)?.permissionDecisionReason || '');
const answers = (r: { stdout: string }): Record<string, string> | null => (decision(r) === 'allow' ? ((output(r)?.updatedInput as { answers: Record<string, string> }).answers) : null);
const rowsOf = (p: Project, sid: string): LedgerRow[] => { try { return fs.readFileSync(path.join(p.blocks, `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as LedgerRow); } catch { return []; } };
const kinds = (p: Project, sid: string, kind: string): LedgerRow[] => rowsOf(p, sid).filter((x) => x.kind === kind);
const live = (sid: string): Project => { const p = project(); autoStamp(p, sid); return p; };
const parkText = (why: string): string => `${PARK_LEAD}${why}${PARK_TAIL}`;
function assertParked(p: Project, sid: string, r: { stdout: string }, why: string | RegExp): void
{
    assert.strictEqual(decision(r), 'deny', r.stdout);
    if (typeof why === 'string') assert.strictEqual(reason(r), parkText(why)); else assert.match(reason(r), why);
    assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
    assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, 'one auto-ask-parked row');
    assert.strictEqual(kinds(p, sid, 'auto-ask-decided').length, 0, 'no decided row');
}

test('a plain ask is answered while the user typed a minute ago', () =>
{
    const p = live('r1');
    const one = q('Which way?', ['Go on (Recommended)', 'Stop']);
    const r = send(p, 'r1', [one], typedAgo());
    assert.strictEqual(decision(r), 'allow', r.stdout);
    assert.deepStrictEqual(answers(r), { 'Which way?': 'Go on (Recommended)' });
    assert.strictEqual(kinds(p, 'r1', 'auto-answer').length, 1);
    assert.strictEqual(kinds(p, 'r1', 'auto-ask-waits').length, 0);
});

test('a waits-for-you plan approval whose mark opens Approve is answered', () =>
{
    for (const label of ['Approve - build in this session (Recommended)', 'Build as planned - in this session (Recommended)'])
    {
        const p = live('r2');
        const r = send(p, 'r2', [q('waits for you: a plan approval. Build it?', [label, 'Not yet - changes needed'])], typedAgo());
        assert.deepStrictEqual(answers(r), { 'waits for you: a plan approval. Build it?': label }, r.stdout);
    }
});

test('Approve and push under waits for you is parked', () =>
{
    const p = live('r3');
    const r = send(p, 'r3', [q('waits for you: a plan approval. Build it?', ['Approve and push (Recommended)', 'Not yet'])], typedAgo());
    assertParked(p, 'r3', r, /^Not asked - auto-run is on and this act waits for the user \(/);
    assert.strictEqual(answers(r), null);
});

test('a waits-for-you multi-select is parked, not decided', () =>
{
    const p = live('r4');
    const r = send(p, 'r4', [q('waits for you: delete these folders?', ['old-a (Recommended)', 'old-b'], true)], typedAgo());
    assertParked(p, 'r4', r, 'waits for you: delete these folders?');
});

test('an unmarked waits-for-you ask is parked, not decided', () =>
{
    const p = live('r5');
    assertParked(p, 'r5', send(p, 'r5', [q('waits for you: delete these folders?', ['Delete them', 'Keep them'])], typedAgo()), 'waits for you: delete these folders?');
    const two = live('r5b');
    assertParked(two, 'r5b', send(two, 'r5b', [q('waits for you: delete these folders?', ['Delete them (Recommended)', 'Keep them (Recommended)'])], typedAgo()), 'waits for you: delete these folders?');
});

test('an Approve label that names no spec, design or plan is parked', () =>
{
    const p = live('r6');
    assertParked(p, 'r6', send(p, 'r6', [q('waits for you: delete the old folders?', ['Approve - delete X (Recommended)', 'Not yet'])], typedAgo()), 'waits for you: delete the old folders?');
    const pair = live('r6b');
    const r = send(pair, 'r6b', [q('waits for you: approve the design?', ['Approve (Recommended)', 'Not yet'])], typedAgo());
    assert.deepStrictEqual(answers(r), { 'waits for you: approve the design?': 'Approve (Recommended)' }, r.stdout);
});

test('an unmarked commit consent is parked', () =>
{
    const p = live('r7');
    const r = send(p, 'r7', [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])], typedAgo());
    assertParked(p, 'r7', r, /a commit or push consent - it needs the user's own word/);
});

test('the same commit ask after a typed \'commit it\' is covered', () =>
{
    const p = live('r8');
    const r = send(p, 'r8', [q('Tests are green. Next?', ['Commit now (Recommended)', 'Hold - review the diff first'])], typedAgo([typedRow('commit it')]));
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.strictEqual(reason(r), COVERED);
    assert.strictEqual(kinds(p, 'r8', 'auto-ask-covered').length, 1);
    assert.strictEqual(kinds(p, 'r8', 'auto-ask-parked').length, 0);
});

test('an Approve label is no commit consent', () =>
{
    const p = live('r9');
    const r = send(p, 'r9', [q('Plan ready. Build it?', ['Approve - build in this session (Recommended)', 'Not yet'])], typedAgo([typedRow('go')]));
    assert.deepStrictEqual(answers(r), { 'Plan ready. Build it?': 'Approve - build in this session (Recommended)' }, r.stdout);
});

test('each park reason is denied with the park text', () =>
{
    const foreign = `${foreignWords(3, 11)}?`;
    const cases: Array<[string, Question[], string]> = [
        ['unreadable shape', [{ question: 'Which way?', header: 'H', multiSelect: false } as unknown as Question], 'a question the hook cannot read'],
        ['waits for you', [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])], 'waits for you: money. Pay?'],
        ['outward pick', [q('Done. Next?', ['Push to origin (Recommended)', 'Not now'])], 'an outward pick'],
        ['billed pick', [q('Gate ready. Run it?', ['Run it, cap $5 (Recommended)', 'Not now'])], 'a billed run'],
        ['non-English', [q(foreign, [`${foreignWords(2, 12)} (Recommended)`, foreignWords(2, 13)])], 'an ask the English list cannot read'],
    ];
    cases.forEach(([name, questions, why], i) =>
    {
        const sid = `rp${i}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, questions, typedAgo()), why);
        assert.ok(name);
    });
});

test('a classifier denial writes an auto-ask-parked row', () =>
{
    const p = live('r10');
    const t = typedAgo([toolUse('tool-denied'), classifierDenial('tool-denied')]);
    const r = send(p, 'r10', [q('Which way?', ['Go on (Recommended)', 'Stop'])], t);
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.ok(reason(r).includes('an ask after the auto-mode classifier denied a call'), reason(r));
    assert.strictEqual(kinds(p, 'r10', 'auto-ask-parked').length, 1);
    assert.strictEqual(kinds(p, 'r10', 'auto-answer').length + kinds(p, 'r10', 'auto-ask-waits').length, 0);
});

test('each decide reason is denied with the decide text', () =>
{
    const cases: Array<[string, Question[]]> = [
        ['multi-select', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)]],
        ['two marks', [q('Which file?', ['Fix a.mts (Recommended)', 'Fix b.mts (Recommended)'])]],
        ['no mark', [q('Which file?', ['Fix a.mts', 'Fix b.mts'])]],
        ['grade under pass', [q('The plan scored 60/100 (level 90). Next?', ['Build it (Recommended)', 'Revise'])]],
    ];
    cases.forEach(([name, questions], i) =>
    {
        const sid = `rd${i}`;
        const p = live(sid);
        const r = send(p, sid, questions, typedAgo());
        assert.strictEqual(decision(r), 'deny', `${name}: ${r.stdout}`);
        assert.strictEqual(reason(r), DECIDE, name);
        const decided = kinds(p, sid, 'auto-ask-decided');
        assert.strictEqual(decided.length, 1, name);
        assert.strictEqual(decided[0]?.detail?.questions?.length, 1, name);
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 0, name);
    });
});

test('an unmarked billed ask parks, not decides', () =>
{
    const p = live('r11');
    const billed = { question: 'Gate ready. Run it?', header: 'H', multiSelect: false,
        options: [{ label: 'Run it', description: 'five billed Sonnet runs, cap 5 dollars' }, { label: 'Not now', description: 'd' }] };
    assertParked(p, 'r11', send(p, 'r11', [billed], typedAgo()), 'a billed run');
});

test('an outward multi-select parks, not decides', () =>
{
    const p = live('r12');
    assertParked(p, 'r12', send(p, 'r12', [q('Which of these next?', ['Push to origin', 'Fix the lint (Recommended)'], true)], typedAgo()), 'an outward pick');
});

test('an unmarked non-English ask parks, not decides', () =>
{
    const p = live('r13');
    assertParked(p, 'r13', send(p, 'r13', [q(`${foreignWords(3, 21)}?`, [foreignWords(2, 22), foreignWords(2, 23)])], typedAgo()), 'an ask the English list cannot read');
});

test('an unmarked local deletion ask parks, not decides', () =>
{
    const p = live('r14');
    assertParked(p, 'r14', send(p, 'r14', [q('Clean up?', ['Delete the old notes folder', 'Keep it'])], typedAgo()), /\(a deletion or an overwrite\)/);
    const settings = live('r14b');
    assertParked(settings, 'r14b', send(settings, 'r14b', [q('Clean up?', ['Overwrite the user settings', 'Leave them'])], typedAgo()), /\(a deletion or an overwrite\)/);
});

test('a plain unmarked internal choice still decides', () =>
{
    const p = live('r15');
    const r = send(p, 'r15', [q('Which file first?', ['Fix a.mts', 'Fix b.mts'])], typedAgo());
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(p, 'r15', 'auto-ask-decided').length, 1);
    const hold = live('r15b');
    const held = send(hold, 'r15b', [q('Which file first?', ['Fix a.mts', 'Hold - do not push yet'])], typedAgo());
    assert.strictEqual(reason(held), DECIDE, held.stdout);
    assert.strictEqual(kinds(hold, 'r15b', 'auto-ask-decided').length, 1);
});

test('a decide question beside an outward one parks the ask', () =>
{
    const p = live('r16');
    const r = send(p, 'r16', [q('Which sections?', ['a (Recommended)', 'b'], true), q('Push now?', ['Push to origin (Recommended)', 'Not yet'])], typedAgo());
    assertParked(p, 'r16', r, /\(an outward pick\)/);
});

test('a second identical denied send in the turn gets the repeat text', () =>
{
    const p = live('r17');
    const t = typedAgo();
    const decide = [q('Which sections?', ['Intro (Recommended)', 'Body'], true)];
    assert.strictEqual(reason(send(p, 'r17', decide, t)), DECIDE);
    assert.strictEqual(reason(send(p, 'r17', decide, t)), REPEAT);
    assert.strictEqual(reason(send(p, 'r17', decide, t)), REPEAT);
    assert.strictEqual(kinds(p, 'r17', 'auto-ask-repeat').length, 2);
    const w = live('r17b');
    const tw = typedAgo();
    const wait = [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])];
    assert.strictEqual(reason(send(w, 'r17b', wait, tw)), parkText('waits for you: money. Pay?'));
    assert.strictEqual(reason(send(w, 'r17b', wait, tw)), REPEAT);
    assert.strictEqual(kinds(w, 'r17b', 'auto-ask-repeat').length, 1);
});

test('two different denied asks under one typed prompt each get their own route', () =>
{
    const p = live('r18');
    const t = typedAgo();
    assert.strictEqual(reason(send(p, 'r18', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)], t)), DECIDE);
    assert.strictEqual(reason(send(p, 'r18', [q('waits for you: money. Pay?', ['Pay it (Recommended)', 'Not now'])], t)), parkText('waits for you: money. Pay?'));
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-decided').length, 1);
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-parked').length, 1);
    assert.strictEqual(kinds(p, 'r18', 'auto-ask-repeat').length, 0);
});

test('an identical ask after other work is judged fresh', () =>
{
    const p = live('r19');
    const t = typedAgo();
    const decide = [q('Which sections?', ['Intro (Recommended)', 'Body'], true)];
    assert.strictEqual(reason(send(p, 'r19', decide, t)), DECIDE);
    append(t, [toolUse('work-1'), toolResult('work-1')]);
    assert.strictEqual(reason(send(p, 'r19', decide, t)), DECIDE, 'a later cycle\'s ask is no repeat');
    assert.strictEqual(kinds(p, 'r19', 'auto-ask-decided').length, 2);
    assert.strictEqual(kinds(p, 'r19', 'auto-ask-repeat').length, 0);
    assert.strictEqual(reason(send(p, 'r19', decide, t)), REPEAT, 'no row between: a repeat');
});

test('an approve question beside an outward one parks the ask', () =>
{
    const p = live('r20');
    const r = send(p, 'r20', [q('waits for you: a plan approval. Build it?', ['Approve - build in this session (Recommended)', 'Not yet']),
        q('Push now?', ['Push to origin (Recommended)', 'Not yet'])], typedAgo());
    assert.strictEqual(decision(r), 'deny', r.stdout);
    assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
    assert.strictEqual(answers(r), null);
});

test('a plugin-walk ask and a post-stop ask still go to the user', () =>
{
    const one = [q('Apply the update?', ['Apply it (Recommended)', 'Not now'])];
    const p = live('r21');
    const walk = typedAgo([typedRow('<command-message>alfred-code:update</command-message>\n<command-name>/alfred-code:update</command-name>')]);
    const w = send(p, 'r21', one, walk);
    assert.strictEqual(w.stdout.trim(), '', 'no deny and no allow inside a walk');
    assert.strictEqual(kinds(p, 'r21', 'auto-walk-asks').length, 1);
    const s = live('r22');
    const aged = new Date(Date.now() - 3 * MINUTE);
    fs.utimesSync(s.gate, aged, aged);   // the typed stop below must be newer than the stamp
    const stopped = typedAgo([typedRow('stop')]);
    const r = send(s, 'r22', one, stopped);
    assert.strictEqual(r.stdout.trim(), '', 'no deny and no allow after a typed stop');
    assert.strictEqual(kinds(s, 'r22', 'auto-ask-stopped').length, 1);
});

test('a throw in the route keeps the ask with the user', () =>
{
    const p = live('r23');
    const file = path.join(TMP, 'not-a-folder');
    fs.writeFileSync(file, 'x');
    const r = send(p, 'r23', [q('Which sections?', ['Intro (Recommended)', 'Body'], true)], typedAgo(),
        { ALFRED_CODE_HOOK_LOG_DIR: file, TMPDIR: file, TEMP: file, TMP: file });
    assert.strictEqual(decision(r), undefined, r.stdout);
    assert.strictEqual(kinds(p, 'r23', 'auto-ask-waits').length, 1);
    assert.strictEqual(kinds(p, 'r23', 'auto-ask-decided').length, 0);
});

// Fix round 1 (task review): D1.5 holds 'whatever its lead'. The commit gate reads an answered label as consent, so a confirm word that
// the question gives its act to, and a hold-lead label whose rest is a commit, are consents the hook must not answer.
const COMMIT_WHY = 'a commit or push consent - it needs the user\'s own word';
test('a confirm-word commit pick is parked, and covered after a typed commit word', () =>
{
    ['Yes', 'Go ahead', 'Approve', 'Do it'].forEach((word, i) =>
    {
        const ask = [q('Commit the one-line fix?', [`${word} (Recommended)`, 'No'])];
        const p = live(`c1-${i}`);
        assertParked(p, `c1-${i}`, send(p, `c1-${i}`, ask, typedAgo()), COMMIT_WHY);
        const covered = live(`c1c-${i}`);
        const r = send(covered, `c1c-${i}`, ask, typedAgo([typedRow('commit it')]));
        assert.strictEqual(reason(r), COVERED, word);
        assert.strictEqual(kinds(covered, `c1c-${i}`, 'auto-ask-covered').length, 1, word);
    });
});

test('a hold-lead label whose rest is a commit is parked; a pure hold is still answered', () =>
{
    const p = live('c2');
    assertParked(p, 'c2', send(p, 'c2', [q('Next?', ['Skip the tests, commit now (Recommended)', 'Stop'])], typedAgo()), COMMIT_WHY);
    for (const label of ['Hold - commit later (Recommended)', 'Hold - publish when rooms are empty (Recommended)'])
    {
        const held = live('c2h');
        assert.deepStrictEqual(answers(send(held, 'c2h', [q('Next?', [label, 'Go on'])], typedAgo())), { 'Next?': label }, label);
    }
});

test('a confirm word under a question that names a plan is an approval, not a commit consent', () =>
{
    const p = live('c3');
    const r = send(p, 'c3', [q('Plan ready. Build it?', ['Yes (Recommended)', 'No'])], typedAgo());
    assert.deepStrictEqual(answers(r), { 'Plan ready. Build it?': 'Yes (Recommended)' }, r.stdout);
});

test('a decide ask whose question alone names an outward act parks', () =>
{
    const cases: Array<[string, Question]> = [
        ['publish, unmarked', q('Which package do I publish to npm?', ['core', 'cli'])],
        ['push, unmarked', q('Which branch should I push to origin?', ['develop', 'feature-x'])],
        ['push, multi-select', q('Which branch should I push to origin?', ['develop (Recommended)', 'feature-x'], true)],
        ['post, unmarked', q('Which channel do I post the summary to?', ['team', 'leads'])],
    ];
    cases.forEach(([name, question], i) =>
    {
        const sid = `c4-${i}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [question], typedAgo()), /\(an outward pick\)/);
        assert.ok(name);
    });
});

test('a waits-for-you plan approval graded under its pass is answered as an approval, never parked', () =>
{
    const p = live('c5');
    const question = 'waits for you: the plan scored 60/100 (level 90). Build it?';
    const r = send(p, 'c5', [q(question, ['Approve - build in this session (Recommended)', 'Not yet'])], typedAgo());
    assert.deepStrictEqual(answers(r), { [question]: 'Approve - build in this session (Recommended)' }, r.stdout);
    assert.strictEqual(kinds(p, 'c5', 'auto-ask-parked').length, 0);
});

test('a decide ask holding a commit option parks unless the typed prompt gave the word', () =>
{
    const ask = [q('Next?', ['Commit the fix', 'Run the tests'])];
    const p = live('c6');
    assertParked(p, 'c6', send(p, 'c6', ask, typedAgo()), COMMIT_WHY);
    const covered = live('c6c');
    const r = send(covered, 'c6c', ask, typedAgo([typedRow('commit it')]));
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(covered, 'c6c', 'auto-ask-decided').length, 1);
    const multi = live('c6m');
    assertParked(multi, 'c6m', send(multi, 'c6m', [q('Which next?', ['Commit the fix (Recommended)', 'Run the tests'], true)], typedAgo()), COMMIT_WHY);
});

// Fix round 2: a plain confirm names no commit, so it is answered; a refusal that leaves a commit word is no consent; a hold that commits is.
test('a plain confirm under a local question is answered, not parked as a commit consent', () =>
{
    const cases: Array<[string, string]> = [['Continue with the refactor?', 'Yes (Recommended)'], ['Continue with the refactor?', 'Go ahead (Recommended)'],
        ['Run the migration script locally?', 'Do it (Recommended)']];
    cases.forEach(([question, label], i) =>
    {
        const sid = `d1-${i}`;
        const p = live(sid);
        assert.deepStrictEqual(answers(send(p, sid, [q(question, [label, 'No'])], typedAgo())), { [question]: label }, `${question} ${label}`);
    });
    const unmarked = live('d1u');
    const r = send(unmarked, 'd1u', [q('Continue with the refactor?', ['Yes', 'No'])], typedAgo());
    assert.strictEqual(reason(r), DECIDE, r.stdout);
    assert.strictEqual(kinds(unmarked, 'd1u', 'auto-ask-decided').length, 1);
});

test('a confirm word under a question that names a commit, landing, push or PR is parked', () =>
{
    const cases: Array<[string, string]> = [['Ready to land it on develop?', 'Yes (Recommended)'], ['Push the branch?', 'Yes (Recommended)'], ['Should I open a PR?', 'Yes (Recommended)'],
        ['Commit the deletions?', 'Sure (Recommended)']];
    cases.forEach(([question, label], i) =>
    {
        const sid = `d2-${i}`;
        const p = live(sid);
        const r = send(p, sid, [q(question, [label, 'No'])], typedAgo());
        assert.strictEqual(decision(r), 'deny', `${question} ${label}: ${r.stdout}`);
        assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, question);
    });
});

// Fix round 3: a confirm word with another word in the label ('Yes please') still reads the question.
test('a confirm word plus another word under a commit, push or PR question is parked; under a local question it is answered', () =>
{
    const parked: Array<[string, string]> = [['Push the branch?', 'Yes please (Recommended)'], ['Push?', 'Yes please'], ['Open a PR for this?', 'Yes please']];
    parked.forEach(([question, label], i) =>
    {
        const sid = `d4-${i}`;
        const p = live(sid);
        const r = send(p, sid, [q(question, [label, 'No'])], typedAgo());
        assert.strictEqual(decision(r), 'deny', `${question} ${label}: ${r.stdout}`);
        assert.ok(reason(r).startsWith(PARK_LEAD), reason(r));
        assert.strictEqual(kinds(p, sid, 'auto-ask-parked').length, 1, question);
    });
    const p = live('d4l');
    assert.deepStrictEqual(answers(send(p, 'd4l', [q('Continue with the refactor?', ['Yes please (Recommended)', 'No'])], typedAgo())),
        { 'Continue with the refactor?': 'Yes please (Recommended)' });
});

test('a hold that refuses the commit is answered; a hold that goes on to commit is parked', () =>
{
    for (const label of ['Don\'t commit (Recommended)', 'Do not commit yet (Recommended)', 'Hold - commit later (Recommended)', 'Hold - publish when rooms are empty (Recommended)'])
    {
        const p = live('d3');
        assert.deepStrictEqual(answers(send(p, 'd3', [q('Next?', [label, 'Go on'])], typedAgo())), { 'Next?': label }, label);
    }
    for (const label of ['Skip the tests, commit now (Recommended)', 'Skip the review and commit (Recommended)'])
    {
        const sid = `d3p-${label.length}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [q('Next?', [label, 'Stop'])], typedAgo()), COMMIT_WHY);
    }
});

// D1.3: the done-close hold (stopRun12) under a live stamp says decide and do; without one it keeps its ask text. The user typed a minute
// ago, so the stamp does not read as away (an away user's close is logged, not held). Synthetic reply.
const DONE_REPLY = 'Step 3 is done. The next step is the docs pass.';
const DONE_AUTO = 'Auto-run is on: decide the next action and do it in this turn. An act that waits for the user (a commit or push their rules reserve, an outward act) goes under \'Left for you\' in the close - never into an ask.';
function stopWith(p: Project, sid: string, t: string): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: DONE_REPLY }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}

test('stopRun12 under auto-run says decide and do', () =>
{
    const p = live('s12a');
    const r = stopWith(p, 's12a', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), DONE_AUTO);
    assert.ok(rowsOf(p, 's12a').some((x) => /done-close/.test(JSON.stringify(x))), 'the block row is still written');
});

test('stopRun12 without auto-run keeps its text', () =>
{
    const p = project();
    const r = stopWith(p, 's12b', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('through ONE AskUserQuestion call'), r.stderr);
    assert.ok(!r.stderr.includes('Auto-run is on'), r.stderr);
});

// D1.3 (the prose twin of stopRun12): a turn that ends on a decision-shaped question in prose is told to decide or park under a live stamp, never
// to re-emit it as an ask; without a stamp the hold keeps its ask text. Synthetic reply.
const PROSE_REPLY = 'Two layouts fit the table: a flat one or a nested one. Which layout do you prefer?';
const PROSE_AUTO = 'Auto-run is on: this turn ends on a question. Decide it and go on with the work, or leave the act that needs the user\'s word undone and list it under \'Left for you\' in the close - never put it as an ask.';
function stopProse(p: Project, sid: string, t: string): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: PROSE_REPLY }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
}

test('stopRun13 under auto-run says decide or park, never re-ask', () =>
{
    const p = live('s13a');
    const r = stopProse(p, 's13a', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), PROSE_AUTO);
    assert.ok(rowsOf(p, 's13a').some((x) => /prose-ask|ends-on-question/.test(JSON.stringify(x))), 'the block row is still written');
});

test('stopRun13 without auto-run keeps its ask text', () =>
{
    const p = project();
    const r = stopProse(p, 's13b', typedAgo());
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('Re-emit the pending decision as ONE AskUserQuestion call'), r.stderr);
    assert.ok(!r.stderr.includes('Auto-run is on'), r.stderr);
});

test('D5.6: under auto-run the blind-approval check never runs', () =>
{
    const p = live('d56');
    const ask = [q('Apply the AGENTS.md diff above?', ['Apply it (Recommended)', 'Skip'])];
    const t = typedAgo();
    for (let i = 0; i < 2; i += 1)
    {
        const r = send(p, 'd56', ask, t);
        assert.ok(!/has not shown since the user's last message/.test(r.stdout + r.stderr), `send ${i + 1}: no blind route (${r.stdout})`);
    }
    const first = send(live('d56b'), 'd56b', ask, t);
    assert.strictEqual(decision(first), 'allow', first.stdout);
});

// D1.2, redone (kg-findings re-review): under auto-run a plan, spec or design approval is answered even where its question names a commit after
// the approve clause. A commit, push, PR or publish consent always parks, whatever its label opens with.
const APPROVE = 'Approve - build in this session (Recommended)';
const OUTWARD_WHY = 'an outward pick';
// each parked shape is pinned to its own reason: an outward act, or a commit consent
const PARKED_APPROVALS: Array<[string, string, string]> = [
    ['Ready? Push the plan branch to origin.', 'one', OUTWARD_WHY],
    ['Plan done. OK? Commit it now.', 'two', COMMIT_WHY],
    ['Approve the plan? Then I push the branch and open the PR.', 'three', OUTWARD_WHY],
    ['Approve the plan? It pushes each task to origin.', 'four', OUTWARD_WHY],
    ['The plan scored 60/100 (level 90). Build it? Each task is pushed.', 'five', OUTWARD_WHY],
    ['Approve the plan and push to origin?', 'six', OUTWARD_WHY],
    ['Plan approved - push now?', 'seven', OUTWARD_WHY],
    ['Plan ready? Commit it now.', 'eight', COMMIT_WHY],
    ['Approve the plan? Commit it now.', 'nine', COMMIT_WHY],
    ['Approved? Then I commit the plan.', 'ten', COMMIT_WHY],
    ['See plan.md?id=1 then commit it now?', 'eleven', COMMIT_WHY],
    ['Approve the plan? Shall I commit it too?', 'twelve', COMMIT_WHY],
    ['Approve the plan? Should I commit it after?', 'thirteen', COMMIT_WHY],
    ['Approve the plan? OK, then I commit it.', 'fourteen', COMMIT_WHY],
    ['Approve the plan? It is ready - commit it now.', 'fifteen', COMMIT_WHY],
    ['Approve the plan? Please commit it.', 'sixteen', COMMIT_WHY],
    ['Approve the plan? Also commit it now.', 'seventeen', COMMIT_WHY],
    ['Approve the plan? Committing it now.', 'eighteen', COMMIT_WHY],
    ['Approve the plan? I am committing it now.', 'nineteen', COMMIT_WHY],
    ['Approve the plan? Merging it now.', 'twenty', OUTWARD_WHY],
    ['Approve the plan? It is ready and I commit it now.', 'twentyone', COMMIT_WHY],
    ['Approve the plan? The next step is that I commit it.', 'twentytwo', COMMIT_WHY],
    ['Approve the plan? This done I commit it.', 'twentythree', COMMIT_WHY],
    ['Approve the plan? It is ready so commit it.', 'twentyfour', COMMIT_WHY],
    ['Approve the plan? It is ready \u2014 commit it now.', 'twentyfive', COMMIT_WHY],
    ['Approve the plan? It is ready (commit it now).', 'twentysix', COMMIT_WHY],
    ['Approve the plan? The agent will commit it.', 'twentyseven', COMMIT_WHY],
    // fix round 4: the tail is cut only when it holds letters, digits, spaces, commas, apostrophes and sentence ends, and its act word is a
    // third-person, passive or plural-noun form - any other character or form keeps the whole question
    ['Approve the plan? It is ready -- commit it now.', 'twentyeight', COMMIT_WHY],
    ['Approve the plan? It is ready but commit it now.', 'twentynine', COMMIT_WHY],
    ['Approve the plan? It is ready / commit it now.', 'thirty', COMMIT_WHY],
    ['Approve the plan? It is ready [commit it now].', 'thirtyone', COMMIT_WHY],
    ['Approve the plan? It is ready -commit it now.', 'thirtytwo', COMMIT_WHY],
    ['Approve the plan? The agent should commit it.', 'thirtythree', COMMIT_WHY],
    ['Approve the plan? The run is going to commit it.', 'thirtyfour', COMMIT_WHY],
    ['Approve the plan? It is ready to commit now.', 'thirtyfive', COMMIT_WHY],
    ['Approve the plan? It is ready but you commit it now.', 'thirtysix', COMMIT_WHY],
    ['Approve the plan? It is ready and commit it now.', 'thirtyseven', COMMIT_WHY],
    ['Approve the plan? It is ready then commit it.', 'thirtyeight', COMMIT_WHY],
    ['Approve the plan? It is ready \u2013 commit it now.', 'thirtynine', COMMIT_WHY],
];
test('D1.2: an approval whose question names a push, a commit or a PR is parked', () =>
{
    const notParked: string[] = [];
    for (const [question, id, why] of PARKED_APPROVALS)
    {
        const sid = `d12p-${id}`;
        const p = live(sid);
        try { assertParked(p, sid, send(p, sid, [q(question, [APPROVE, 'Not yet'])], typedAgo()), why); }
        catch { notParked.push(question); }
    }
    assert.deepStrictEqual(notParked, []);
});

test('D1.2: a doubled-mark approval under a commit question is parked', () =>
{
    const other = 'Approve - build in a fresh session (Recommended)';
    const asks: Array<[string, string]> = [['Ready? Commit the plan.', 'a'], ['Approve the plan? Commit it now.', 'b']];
    for (const [question, id] of asks)
    {
        const sid = `d12d-${id}`;
        const p = live(sid);
        assertParked(p, sid, send(p, sid, [q(question, [APPROVE, other])], typedAgo()), COMMIT_WHY);
    }
});

test('D1.2: an approval whose commit word comes only after its approve clause is answered', () =>
{
    const cases: Array<[string, string, Question['options']]> = [
        ['waits for you: approve the plan? Each task is committed as it lands.', 'a', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Approve the plan? It commits each task.', 'b', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['The plan scored 60/100 (level 90). Build it?', 'c', [{ label: APPROVE, description: 'build the plan as written' }, { label: 'Revise first', description: 'removes the weak tasks and grades again' }]],
        ['Approve the spec? Its tasks commit one by one.', 'd', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Is the design right? Each step is committed when it passes.', 'e', [{ label: 'Approve the design (Recommended)', description: 'd' }, { label: 'Not yet', description: 'd' }]],
        ['Approve the plan? The run commits it now.', 'f', [{ label: APPROVE, description: 'd' }, { label: 'Not yet', description: 'd' }]],
    ];
    const notAnswered: string[] = [];
    for (const [question, id, options] of cases)
    {
        const sid = `d12a-${id}`;
        const p = live(sid);
        const ask: Question = { question, header: 'H', multiSelect: false, options };
        const r = send(p, sid, [ask], typedAgo());
        if (answers(r)?.[question] !== options[0]?.label || kinds(p, sid, 'auto-ask-parked').length > 0) notAnswered.push(question);
    }
    assert.deepStrictEqual(notAnswered, []);
});

test('D1.2: what stays parked beside a plan approval - a bare commit question, a deletion decide ask, Approve and push', () =>
{
    const commit = live('d12e');
    assertParked(commit, 'd12e', send(commit, 'd12e', [q('Commit the change now?', ['Approve (Recommended)', 'Not yet'])], typedAgo()), COMMIT_WHY);
    const wipe = live('d12f');
    assertParked(wipe, 'd12f', send(wipe, 'd12f', [q('Which next?', ['Clean up (Recommended)', 'Keep'], true, 'removes the old folders')], typedAgo()), 'a deletion or an overwrite');
    const yes = live('d12g');
    assertParked(yes, 'd12g', send(yes, 'd12g', [q('Commit the fix?', ['Yes please (Recommended)', 'Not yet'])], typedAgo()), COMMIT_WHY);
    const push = live('d12h');
    assertParked(push, 'd12h', send(push, 'd12h', [q('Approve the plan?', ['Approve and push (Recommended)', 'Not yet'])], typedAgo()), OUTWARD_WHY);
    const wait = live('d12i');
    assertParked(wait, 'd12i', send(wait, 'd12i', [q('waits for you: approve the plan and commit it?', [APPROVE, 'Not yet'])], typedAgo()), COMMIT_WHY);
});

test('D1.2: a tail of 20,000 spaces after the approve clause is read in linear time', () =>
{
    const question = `Approve the plan?${' '.repeat(20000)}It commits each task.`;
    const started = performance.now();
    const cut = approvalClause(question);
    const ms = performance.now() - started;
    assert.strictEqual(cut, 'Approve the plan?');
    assert.ok(ms < 100, `approvalClause took ${ms.toFixed(1)} ms`);
});
