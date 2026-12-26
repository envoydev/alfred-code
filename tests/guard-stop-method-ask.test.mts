// R106: the ask checks of guard-stop-contract.js - the same ask re-sent while the user's question is open, and the ask's house voice.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { verdictOf, blockText, askText } from '../scripts/hook-test-env.mts';
import { present, project, run, ledger, typed, call, say, transcript, stop } from './guard-stop-method-fixture.mts';
import type { Row, Env, Result } from './guard-stop-method-fixture.mts';

// This file's own id counter, far above the fixture's, so an ask's tool_use_id never meets a transcript row's.
let n = 1000000;

// 2026-11-10 (the user's report on 2.9.0, task-solve): the user met a stop's ask with a question, and the same ask came
// back with the answer. While that question is open (guard-stop-contract.js userQuestion), the SAME ask re-sent is denied
// ONCE per (ask, question) pair - answer in prose and end the turn - and the identical second send goes out (the valve).
{
    const Q = 'Which follow-up?';
    const askInput = (question = Q) => ({ questions: [{ question, header: 'Next', options: [{ label: 'The cache fix (Recommended)', description: 'x' }, { label: 'The docs pass', description: 'y' }] }] });
    const answeredRow = (id: string, text: string): Row => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
        content: `Your questions have been answered: "${Q}"="${text}". You can now continue with these answers in mind.` }] }, toolUseResult: { answers: { [Q]: text } } });
    let sq = 0;
    const sidOf = () => `rq-${process.pid}-${++sq}`;
    const opened = (answer: string, lead: Row[] = []): Row[] =>
    {
        const a = call('AskUserQuestion', askInput());
        return [...lead, typed('/task-solve next'), a.row, answeredRow(a.id, answer), say('There are two issues: the stale cache read and the missing test.')];
    };
    const reask = (root: string, rows: Row[], { sid = sidOf(), question, env }: { sid?: string; question?: string; env?: Env } = {}): Result =>
        run(root, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: sid, tool_use_id: `t-${++n}`,
            transcript_path: transcript(root, rows), tool_input: askInput(question) }, env);
    const decision = (r: Result): string => { try { return JSON.parse(r.stdout).hookSpecificOutput.permissionDecision || ''; } catch { return ''; } };
    const reason = (r: Result): string => blockText(r);
    const QUESTION = 'Tell me what issues you have found here?';

    test('re-ask: the same ask re-sent after an Other question is denied once, the identical second send goes out', () => {
        const root = project();
        const sid = sidOf();
        const rows = opened(QUESTION);
        const first = reask(root, rows, { sid });
        assert.strictEqual(decision(first), 'ask', first.stdout + first.stderr);
        assert.match(reason(first), /the user asked a question - answer it in prose and end the turn/);
        const f = path.join(root, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`);
        const written = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        assert.strictEqual(written.filter((x) => x.detail && x.detail.branch === 'reask').length, 1, 'one block row, the site\'s own - not two');
        assert.strictEqual(present(written.find((x) => x.detail && x.detail.branch === 'reask')).decision, 'ask', 'the row says the host was asked, so a No on it reads as a declined ask');
        const second = reask(root, rows, { sid });
        assert.strictEqual(decision(second), '', 'the valve: the second send goes out');
    });

    test('re-ask: nobody to ask - the same ask is denied once with the full reason (B60)', () => {
        const root = project();
        const first = reask(root, opened(QUESTION), { env: { ALFRED_CODE_GUARD_ASK: '0' } });
        assert.strictEqual(verdictOf(first), 'deny', first.stdout + first.stderr);
        assert.match(blockText(first), /the user asked a question - answer it in prose and end the turn/);
        assert.strictEqual(JSON.parse(first.stdout).hookSpecificOutput.additionalContext, undefined);
    });

    // B61: the ask's own voice slip beside an unmarked question - no mechanical fix alone - is held once, the corrected
    // questions carried in the text the model reads.
    const voiceAsk = (tag: string): Row => ({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 'sess-1', tool_use_id: `t-${++n}`,
        tool_input: { questions: [{ question: `Pick one \u2014 ${tag}`, header: 'Pick', options: [{ label: 'A', description: 'x' }, { label: 'B', description: 'y' }] }] } });
    const voiceRun = (root: string, tag: string, extra: Row = {}, env?: Env): Result => run(root, { ...voiceAsk(tag), transcript_path: transcript(root, [typed('clean up'), say('ok')]), ...extra }, env);

    test("the stop contract's ask voice asks, carrying the corrected questions in the model text (B61)", () => {
        const root = project();
        const r = voiceRun(root, 'asks');
        assert.strictEqual(verdictOf(r), 'ask', r.stdout + r.stderr);
        assert.match(blockText(r), /Re-send the ask with these questions - only the dashes and quotes changed:\n\[/);
        assert.match(blockText(r), /"question": "Pick one - asks"/);
        assert.match(askText(r), /^alfred-code guard-stop-contract: this AskUserQuestion carries /);
        assert.strictEqual(verdictOf(voiceRun(root, 'asks', { tool_use_id: 'again' })), 0, 'the identical re-send goes out');
        const nobody = voiceRun(root, 'dontask', { permission_mode: 'dontAsk' });
        assert.strictEqual(verdictOf(nobody), 'deny', nobody.stdout + nobody.stderr);
        assert.match(blockText(nobody), /Re-send the ask with these questions/);
        assert.strictEqual(JSON.parse(nobody.stdout).hookSpecificOutput.additionalContext, undefined);
    });

    // Hooks audit 2026-12-25: the fix took the line break beside a dash with it, and a list of options became one line.
    test('a dash that opens a line is fixed in its line: the ask keeps its line breaks', () => {
        const root = project();
        const question = 'Which fix first?\n\u2014 the cache\n\u2014 the docs \u2014 short';
        const r = run(root, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 'sess-lines', tool_use_id: `t-${++n}`, transcript_path: transcript(root, [typed('clean up'), say('ok')]),
            tool_input: { questions: [{ question, header: 'Fix', options: [{ label: 'The cache (Recommended)', description: 'x' }, { label: 'The docs', description: 'y' }] }] } });
        assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.updatedInput.questions[0].question, 'Which fix first?\n - the cache\n - the docs - short');
    });

    test('a B61 ask writes one hook-blocks row', () => {
        const root = project();
        const r = voiceRun(root, 'row');
        assert.strictEqual(verdictOf(r), 'ask', r.stdout + r.stderr);
        const rows = ledger(root).filter((x) => !x.mode && x.detail && x.detail.branch === 'ask-voice');
        assert.strictEqual(rows.length, 1, JSON.stringify(ledger(root)));
        assert.match(present(rows[0]).reason, /^Blocked: this AskUserQuestion carries/);
        assert.strictEqual(present(rows[0]).tool, 'AskUserQuestion');
        assert.strictEqual(present(rows[0]).decision, 'ask', 'the block row of an ask says so; a deny carries no decision');
    });

    test('re-ask: a label pick, another question text, the part switch and nobody at the terminal all pass', () => {
        const root = project();
        assert.strictEqual(decision(reask(root, opened('The docs pass'))), '', 'a label pick closed the ask');
        assert.strictEqual(decision(reask(root, opened(QUESTION), { question: 'Which file first?' })), '', 'a different ask');
        assert.strictEqual(decision(reask(root, opened(QUESTION), { env: { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:question' } })), '', 'the part switch');
        assert.strictEqual(decision(reask(root, opened(QUESTION), { env: { ALFRED_CODE_UNATTENDED: '1' } })), '', 'an unattended run');
        assert.strictEqual(decision(reask(root, opened(QUESTION))), 'ask', 'the control still asks');
    });

    test('re-ask: a live auto-run waiver of this session passes', () => {
        const root = project();
        const sid = sidOf();
        fs.mkdirSync(path.join(root, '.alfred', 'state', 'approvals'), { recursive: true });
        fs.writeFileSync(path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL'), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
        const at = new Date(Date.now() - 60000).toISOString();
        const modeRow = { type: 'user', timestamp: at, message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } };
        // auto-run answers the ask itself (an allow), so the pass here is no block of either kind
        assert.ok(!['ask', 'deny'].includes(decision(reask(root, opened(QUESTION, [modeRow]), { sid }))));
    });
}
