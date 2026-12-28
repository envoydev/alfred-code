// Behavior tests for stack/hooks/communication-reminder.js - the answer budget it injects with the rules summary line,
// the last-reply note, the correction streak and nudge, the typed-answer note and the idle-timeout marker after an ask,
// the Stop silence the 2026-10-20 ruling left (it never blocks), the scoring, auto-run and guard-level mode lines, the
// Modes ON message and the session status file.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
import { isolateHookSuite, statusAccount } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import stackManifest from '../meta/stack-manifest.json' with { type: 'json' };
isolateHookSuite({ ownTmp: true }); // audit 2026-10-08: its hooks' tmp state stays in a dir of its own

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'communication-reminder.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-hook-'));
// The hook appends a block row to `<root>/<data root>/statistics/hook-blocks/`, and the root falls back to the
// process cwd when CLAUDE_PROJECT_DIR is unset - so a suite run from this checkout wrote its
// fixtures into the repo's own field ledger. Pin a scratch root for the whole run.
const PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));
process.env.CLAUDE_PROJECT_DIR = PROJECT_DIR;

// A transcript is JSONL: one user turn, then the assistant answer under test.
function transcript(name: string, userText: string | null, assistantBlocks: unknown[]): string {
    const p = path.join(TMP, `${name}.jsonl`);
    const rows = [];
    if (userText !== null)
        rows.push({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: userText }] } });
    rows.push({ type: 'assistant', message: { role: 'assistant', content: assistantBlocks } });
    fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return p;
}

function run(payload: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, ...env } });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const WALL = 'This sentence exists only to burn prose characters against the cap. '.repeat(40); // ~2600 chars
const SHORT = 'Done - the build is green and the two failing tests now pass.';

test('the prompt reminder carries the summary line in its one block', () => {
    const home = realLong(fs.mkdtempSync(path.join(TMP, 'home-')));
    const project = path.join(home, 'ws-root');
    fs.mkdirSync(path.join(project, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'rules', 'one.md'), '# One\n\nBe plain.\n');
    const r = run({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?', session_id: 'sum-1' }, { HOME: home, CLAUDE_PROJECT_DIR: project });
    assert.strictEqual(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.match(out.hookSpecificOutput.additionalContext, /Native rules, full text in context - follow them: ws-root \(1 always-on, 0 by path\)/);
    assert.match(out.hookSpecificOutput.additionalContext, /900 characters/, 'the budget stays in the same block');
    const bare = run({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?', session_id: 'sum-2' }, { HOME: home, CLAUDE_PROJECT_DIR: path.join(home, 'none') });
    assert.doesNotMatch(JSON.parse(bare.stdout).hookSpecificOutput.additionalContext, /Native rules/, 'no rule, no line');
});

test('the compact SessionStart output carries the summary line, and a seat start none', () => {
    const home = realLong(fs.mkdtempSync(path.join(TMP, 'home-')));
    const project = path.join(home, 'ws-root');
    fs.mkdirSync(path.join(project, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'rules', 'one.md'), '# One\n\nBe plain.\n');
    const env = { HOME: home, CLAUDE_PROJECT_DIR: project };
    const r = run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'sum-3' }, env);
    assert.strictEqual(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(out.hookSpecificOutput.additionalContext, /900 characters/, 'the budget is in the same block');
    assert.match(out.hookSpecificOutput.additionalContext, /Native rules, full text in context - follow them: ws-root \(1 always-on, 0 by path\)$/);
    const seat = run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'sum-4', agent_id: 'agent-x' }, env);
    assert.strictEqual(seat.stdout, '', 'a seat gets no reminder block');
});

test('UserPromptSubmit injects the answer budget as additionalContext', () => {
    const r = run({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?' });
    assert.strictEqual(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    const ctx = out.hookSpecificOutput.additionalContext;
    assert.match(ctx, /3 sentences/, 'the budget names the sentence cap');
    assert.match(ctx, /900 characters/, 'the budget names the character cap');
    assert.match(ctx, /at most 900 characters of prose, near 150 words, bullets count; lead with 3 sentences or fewer/, 'the hook line matches the rule');
    assert.doesNotMatch(ctx, /~900|plus bullets/, 'no soft wording in the hook line');
    // 2026-11-20: the rule's two new clauses ride the per-turn copy too, the last text before the answer.
    assert.match(ctx, /lead with 3 sentences or fewer, a short reply too, result first; answer only what was asked - no unasked size, risks or other ways;/, 'the hook line carries the short-reply and asked-only clauses');
    assert.match(ctx, /first sentence carries its label: \(high confidence\), \(medium confidence - <what is not verified>\) or \(low confidence - <why>\)/, 'the hook line names the confidence label, as the rule does');
    assert.match(ctx, /Code, tables and command output are exempt/, 'the exemption travels with the budget');
    assert.ok(ctx.includes('Code, tables and command output are exempt. A list of items is a table, one short row each.'), 'the table sentence follows the exemption, once');
    assert.ok(ctx.includes('It binds replies to the user only, never code, code comments, tickets or dev-log data.'), 'the budget names what it does not bind');
    assert.strictEqual(ctx.split('A list of items is a table').length, 2, 'one copy');
    // 2026-11-22 (the user's ruling): a question gets the answer, never the work; the rule holds the rest.
    assert.ok(ctx.includes('A list of items is a table, one short row each. A question gets an answer, not the work.'), 'the question clause rides every prompt');
    assert.ok(ctx.includes('A question gets an answer, not the work. So does a discussion - an idea, an opinion, an observation or thinking aloud - with at most read-only checks.'), 'the discussion clause rides every prompt');
    const rule = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', 'alfred-interaction.md'), 'utf8');
    for (const clause of ['A question or a discussion (an idea, opinion, observation, thinking aloud) gets an answer, not the work**', 'Make no edit, commit, sync or push, and dispatch no agent that edits',
        'Start work only on the user\'s word', 'Name a fix in one line at most', 'Under auto-run, answer either mid-run, then go on with the work.',
        'if unsure, it is a discussion.', 'A request names an act in any form (\'add X\', \'can you fix X?\')'])
        assert.ok(rule.includes(clause), `the rule carries: ${clause}`);
    // Ruling S9 (the user's, 2026-10-20): 'step by step' lifts the budget like the other depth words.
    assert.match(ctx, /\(in detail \/ walk me through \/ step by step \/ teach me \/ ELI5 \/ write a plan, or the same ask in any language\)/, 'the lift list names step by step');
    // Audit 2026-11-03 SYS-05: the per-turn copy carries the rule's 'the same ask in any language' (alfred-interaction.md).
    assert.match(fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', 'alfred-interaction.md'), 'utf8'), /'write a plan', the same ask in any language\)/, 'the rule it copies');
});

// The last-reply note (reply-budget.mts): UserPromptSubmit adds it right after the budget when the LAST reply passed it.
const NOTE_SHAPE = /Last reply: \d+ characters of prose, lead sentences: \d+ - over the limit\. Make this one fit\./;
const submit = (transcriptPath?: string, extra: Record<string, unknown> = {}) => run({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?', ...(transcriptPath === undefined ? {} : { transcript_path: transcriptPath }), ...extra });

test('an over-long last reply gets the note right after the budget text', () => {
    const r = submit(transcript('note-long', 'did the build pass?', [{ type: 'text', text: WALL }]));
    assert.strictEqual(r.status, 0);
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, new RegExp(`text included\\. ${NOTE_SHAPE.source}`), 'the note follows the budget text');
});

test('a short last reply gets no note', () => {
    const r = submit(transcript('note-short', 'did the build pass?', [{ type: 'text', text: SHORT }]));
    assert.strictEqual(r.status, 0);
    assert.doesNotMatch(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /Last reply:/);
});

test('no transcript_path, a missing file and a directory add no note and exit 0', () => {
    for (const target of [undefined, '', path.join(TMP, 'no-such-transcript.jsonl'), TMP]) {
        const r = submit(target);
        assert.strictEqual(r.status, 0, String(target));
        assert.doesNotMatch(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /Last reply:/, String(target));
    }
});

test('a request beyond the first 512 KB tail is found by the growing tail', () => {
    const file = path.join(TMP, 'note-grow.jsonl');
    const pad = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: { pad: 'p'.repeat(100000) } }] } };
    const rows = [{ type: 'user', message: { role: 'user', content: 'go' } }, ...Array.from({ length: 8 }, () => pad),
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: WALL }] } }];
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    assert.ok(fs.statSync(file).size > 512 * 1024 && fs.statSync(file).size < 2 * 1024 * 1024);
    assert.match(JSON.parse(submit(file).stdout).hookSpecificOutput.additionalContext, NOTE_SHAPE);
});

test('a hooks folder without reply-budget.mts still sends the budget, adds no note and exits 0', () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'no-module-'));
    const hooks = path.dirname(HOOK);
    for (const name of fs.readdirSync(hooks)) {
        if (name !== 'reply-budget.mts' && fs.statSync(path.join(hooks, name)).isFile()) fs.copyFileSync(path.join(hooks, name), path.join(dir, name));
    }
    const file = transcript('note-no-module', 'did the build pass?', [{ type: 'text', text: WALL }]);
    const r = spawnSync(process.execPath, [path.join(dir, 'communication-reminder.js')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?', transcript_path: file }), encoding: 'utf8', env: process.env });
    assert.strictEqual(r.status, 0, r.stderr);
    const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes('Answer budget'));
    assert.doesNotMatch(ctx, /Last reply:/);
});

test('the SessionStart compaction route carries no note, and the table sentence rides the budget', () => {
    const file = transcript('note-start', 'did the build pass?', [{ type: 'text', text: WALL }]);
    const start = JSON.parse(run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's', transcript_path: file }).stdout).hookSpecificOutput.additionalContext;
    assert.doesNotMatch(start, /Last reply:/);
    assert.ok(start.includes('A list of items is a table, one short row each.'));
});

// The user's ruling 2026-10-20: the answer budget is the interaction rule's and is injected, never enforced - the
// length cap and the em-dash block at Stop are gone. A Stop payload, wired by hand or by an old install, is silent.
test('no Stop wiring, and a Stop payload is silent: no block, no output, whatever the answer holds', () => {
    const rows = stackManifest.hooks.filter((h) => h.file === path.basename(HOOK));
    assert.ok(rows.length > 0, 'the hook is still wired for its other events');
    assert.ok(!rows.some((h) => /@Stop$/.test(h.matcher)), 'no Stop row');
    const dashes = WALL + ' \u2014 an em-dash \u2014 '.repeat(5);
    for (const [name, ask, text] of [['wall', 'did the build pass?', WALL], ['dash', 'status?', dashes], ['short', 'status?', SHORT]] as [string, string, string][]) {
        const r = run({ hook_event_name: 'Stop', transcript_path: transcript(name, ask, [{ type: 'text', text }]), last_assistant_message: text });
        assert.strictEqual(r.status, 0, name);
        assert.strictEqual(r.stdout, '', `${name}: no decision on stdout`);
        assert.strictEqual(r.stderr, '', `${name}: nothing on stderr`);
    }
});

test('fails open on unparseable input and an unknown event', () => {
    assert.strictEqual(run({ hook_event_name: 'PreCompact' }).status, 0);
    const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
    assert.strictEqual(r.status, 0);
    // a JSON scalar parses fine and used to throw a TypeError on the first field read (exit 1, stack trace shown as a hook error)
    assert.strictEqual(spawnSync(process.execPath, [HOOK], { input: 'null', encoding: 'utf8' }).status, 0);
});

// The interaction rule's 're-ask on the SAME deliverable -> ONE format AskUserQuestion' shipped as
// prose and lost: nine corrections, nine redrafts of one report, 1.64M cache-read, no ask
// (measured). The UserPromptSubmit half now names the ask on the third short turn in a row that
// follows a long answer - injection only, so a wrong guess costs one sentence, never a turn.
test('UserPromptSubmit names the format ask after three short turns that each followed a long answer', () => {
    const long = (id: string) => ({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: WALL }] } });
    const short = (t: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: t }] } });
    const rows = [short('write the report'), long('a1'), short('no, shorter'), long('a2'), short('drop the table'), long('a3')];
    const write = (name: string, rs: unknown[]) => { const p = path.join(TMP, name + '.jsonl'); fs.writeFileSync(p, rs.map((r) => JSON.stringify(r)).join('\n') + '\n'); return p; };
    const ctxOf = (prompt: string, tp: string) => JSON.parse(run({ hook_event_name: 'UserPromptSubmit', prompt, transcript_path: tp }).stdout).hookSpecificOutput.additionalContext;
    const ctx = ctxOf('and in Ukrainian', write('streak', rows));
    assert.match(ctx, /FORMAT ASK/, 'the third short correction gets the format-ask line');
    assert.match(ctx, /3 consecutive short turns/, '... naming the count');
    assert.match(ctx, /3 sentences/, '... beside the budget, not instead of it');
    assert.doesNotMatch(ctxOf('and in Ukrainian', write('streak2', rows.slice(0, 4))), /FORMAT ASK/, 'two short turns are a conversation, not a streak');
    assert.doesNotMatch(ctxOf(WALL, write('streak3', rows)), /FORMAT ASK/, 'a long turn is a brief, not a correction');
    assert.doesNotMatch(ctxOf('<command-name>/help</command-name>', write('streak4', rows)), /FORMAT ASK/, 'a slash turn is not a correction');
});

// The correction nudge (ECC comparison R3, log-only first). The single-turn test used to be a SHAPE -
// a short turn right after a 1,500+ char answer - and the replay over the local transcripts put its
// precision near one in eight: status checks ('how much time is left?') and requests counted as
// corrections. It is now a short turn that follows an answer AND carries a correction marker. Each hit
// writes one `mode: probe` / `kind: correction` row; ALFRED_CODE_CORRECTION_NUDGE=inject also hands the
// save line back, `0` switches it off.
const ledgerRows = (sid: string) => {
    const f = path.join(PROJECT_DIR, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
const correctionRows = (sid: string) => ledgerRows(sid).filter((r) => r.mode === 'probe' && r.kind === 'correction');
let nudgeSeq = 0;
function prompted(prompt: string, { rows, env }: { rows?: unknown[]; env?: NodeJS.ProcessEnv } = {}) {
    const sid = `nudge-${++nudgeSeq}`;
    const p = path.join(TMP, `${sid}.jsonl`);
    const rs = rows || [
        { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'set up the pipeline' }] } },
        { type: 'assistant', message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'Done - the workflow runs lint and tests.' }] } },
    ];
    fs.writeFileSync(p, rs.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sid, prompt, transcript_path: p }),
        encoding: 'utf8', env: { ...process.env, ...(env || {}) } });
    assert.strictEqual(r.status, 0, 'the nudge never blocks a prompt');
    return { sid, rows: correctionRows(sid), ctx: JSON.parse(r.stdout).hookSpecificOutput.additionalContext };
}

test('the correction test counts a short turn carrying a correction marker, after any answer', () => {
    for (const prompt of ['I meant the CI pipeline', 'no, shorter', 'shorter', 'But there is no resume block', 'Why did you stop?',
        'I told you to use the org token', 'Do not commit when you finish the whole work', 'Elementor updated, but the error is still there',
        'It’s wrong approach of CI', 'you forgot the tests', 'I do not want the host in that url', 'that name does not fit',
        'Okay but do not forget to verify changes', 'you said 30 minutes, but they have passed']) {
        const { rows } = prompted(prompt);
        assert.strictEqual(rows.length, 1, `a correction: ${prompt}`);
        assert.strictEqual(rows[0].hook, 'communication-reminder.js');
        assert.strictEqual(rows[0].event, 'UserPromptSubmit');
        assert.ok(rows[0].detail && rows[0].detail.marker, 'the row names the marker that matched');
        assert.ok(!JSON.stringify(rows[0]).includes(prompt.slice(12)) || prompt.length < 24, 'the row carries the marker, never the prompt');
    }
});

test('the correction test leaves questions, status checks and requests alone', () => {
    for (const prompt of ['how much time is left?', 'Are you still running?', 'But is it effective?', 'what about an MCP instead of skills?',
        'Why you cannot connect to the staging backend?', 'continue', 'yes, do it', 'push', 'Stop or run?', 'have you finished?',
        'Commit current changes!', 'Set the docs versioning to local', 'what is left?']) {
        assert.deepStrictEqual(prompted(prompt).rows, [], `not a correction: ${prompt}`);
    }
});

// Audit 2026-10-11 SD14, session 5e550021: a request matched the weak 'it should be' inside a wh-clause ('investigate
// what type of a ticket it should be') and was logged as a correction.
test('the weak \'it should\' marker inside a wh-clause is no correction; standing alone it still is', () => {
    for (const prompt of ['Create a ticket for the browser extension, but before investigate what type of a ticket it should be',
        'check how it should be wired', 'find out which branch this should go to']) {
        assert.deepStrictEqual(prompted(prompt).rows, [], `a wh-clause: ${prompt}`);
    }
    for (const prompt of ['it should be the staging branch', 'Check the log. It should be empty', 'what a mess, it should be one file']) {
        assert.strictEqual(prompted(prompt).rows.length, 1, `a correction: ${prompt}`);
    }
});

// Audit 2026-10-20 C20 (5e550010, 5e550096): a request for an explanation and the user's remark about their own system
// were logged as corrections of the model.
test('C20: \'why you\' after an explain verb and a \'not working\' inside a stated reason are no correction; bare, both still are', () => {
    for (const prompt of ['Explain why you choose such an approach', 'Can you explain why you did that?', 'tell me why you picked Redis',
        'push without ci (because it;s not working right now)', 'merge it, because the staging deploy doesn\'t work today']) {
        assert.deepStrictEqual(prompted(prompt).rows, [], `not a correction: ${prompt}`);
    }
    for (const prompt of ['why did you delete the test?', 'Why you changed the port?', 'it is not working', 'the build doesn\'t work',
        'because your change broke it, it\'s not working']) {
        assert.strictEqual(prompted(prompt).rows.length, 1, `a correction: ${prompt}`);
    }
});

test('the correction test needs an answer before it, a typed turn and at most 200 characters', () => {
    const userOnly = [{ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } }];
    assert.deepStrictEqual(prompted('no, use the org token', { rows: userOnly }).rows, [], 'a first turn corrects nothing');
    assert.deepStrictEqual(prompted('/review no, shorter').rows, [], 'a slash command is not a correction');
    const at = 'no, ' + 'x'.repeat(196);
    assert.strictEqual(at.length, 200);
    assert.strictEqual(prompted(at).rows.length, 1, '200 characters is still a short turn');
    assert.deepStrictEqual(prompted(at + 'x').rows, [], '201 is a brief, not a correction');
    const interrupted = [
        { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'set up the pipeline' }] } },
        { type: 'assistant', message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'Working on it.' }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    ];
    assert.strictEqual(prompted('no, the other workflow', { rows: interrupted }).rows.length, 1, 'an interruption row sits between the answer and its correction');
    const noTranscript = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'nudge-none', prompt: 'no, shorter' }), encoding: 'utf8' });
    assert.strictEqual(noTranscript.status, 0);
    assert.deepStrictEqual(correctionRows('nudge-none'), [], 'no transcript, no answer to correct - fail-open');
});

// Audit 2026-12-25 B11-6: a compaction's summary and a side agent's note are user rows nobody typed, and each hid the user's last turn.
test('a compaction summary or a side note between two typed turns is no turn', () => {
    const user = (text: string, more: Record<string, unknown> = {}) => ({ type: 'user', message: { role: 'user', content: text }, ...more });
    const answer = (id: string) => ({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: 'It runs lint and tests.' }] } });
    const question = 'why does the build fail on the server?';
    for (const between of [user('This session is being continued from a previous conversation.', { isCompactSummary: true }), user('Here is a note offered by a side agent: the build is red'),
        user('[SYSTEM NOTIFICATION - NOT USER INPUT] a task ended'), user('a reminder', { isMeta: true })]) {
        assert.strictEqual(prompted('no, the other workflow', { rows: [user('set up the pipeline'), answer('a1'), between] }).rows.length, 1, `a correction: ${JSON.stringify(between)}`);
        assert.match(prompted(question, { rows: [user(question), answer('a1'), between, answer('a2')] }).ctx, /VERBATIM RE-ASK/, `a re-ask: ${JSON.stringify(between)}`);
    }
    const typed = [user(question), answer('a1'), user('and on Windows?'), answer('a2')];
    assert.doesNotMatch(prompted(question, { rows: typed }).ctx, /VERBATIM RE-ASK/, 'a typed turn between them still counts');
});

test('ALFRED_CODE_CORRECTION_NUDGE: log writes the row only, inject adds the save line, 0 is off', () => {
    const LINE = /this reads as a correction - keep what it teaches before continuing/;
    const log = prompted('no, shorter');
    assert.strictEqual(log.rows.length, 1);
    assert.strictEqual(log.rows[0].injected, false);
    assert.doesNotMatch(log.ctx, LINE, 'log (the seed, and the value when absent) injects nothing');
    assert.match(log.ctx, /3 sentences/, 'the budget still goes out');
    const inject = prompted('no, shorter', { env: { ALFRED_CODE_CORRECTION_NUDGE: 'inject' } });
    assert.strictEqual(inject.rows.length, 1);
    assert.strictEqual(inject.rows[0].injected, true);
    assert.match(inject.ctx, /a preference it states \('per project, never global'\) as an entry in the preferences docs \(\/capture-preferences\)/, 'audit 2026-10-11 SD16 (5e550022): a stated preference is named with its home');
    assert.match(inject.ctx, LINE);
    // The stack depends on no memory server (2026-10-24): the line names no MCP tool.
    assert.doesNotMatch(inject.ctx, /mcp__|memory_store/, 'the save line names no server');
    // 5e550024 (audit 2026-10-10, T5 cross-track): a stated project fact rode a correction and was never stored
    assert.match(inject.ctx, /a project fact it states \(a branch, an environment, a version pairing\) in Claude Code's own memory/, 'the save line names the fact\'s home too');
    assert.match(inject.ctx, /own memory, or, where the same fact about this code was wrong before, as a line of the project's instruction file/, 'a repeated mistake goes to the instruction file');
    assert.doesNotMatch(prompted('how much time is left?', { env: { ALFRED_CODE_CORRECTION_NUDGE: 'inject' } }).ctx, LINE, 'no correction, no line');
    for (const off of ['0', 'off']) {
        const o = prompted('no, shorter', { env: { ALFRED_CODE_CORRECTION_NUDGE: off } });
        assert.deepStrictEqual(o.rows, [], `${off} writes no row`);
        assert.doesNotMatch(o.ctx, LINE);
    }
});

// Audit 2026-10-10 C15 / C07: an answer TYPED into an ask (its Other field) is the user speaking, but it arrives as a
// tool result - the prompt-time correction test never saw it (5e550041, 5e550053) and an answer naming a folder was
// never opened (5e550070).
let askSeq = 0;
function answered(answers: Record<string, string> | null, { questions, env, text }: { questions?: unknown[]; env?: NodeJS.ProcessEnv; text?: string } = {}) {
    const sid = `ask-${++askSeq}`;
    const qs = questions || [{ question: 'Run the demo login?', options: [{ label: 'Scripted login (Recommended)' }, { label: 'Skip it' }] }];
    const tool_response = text !== undefined ? text : { questions: qs, answers };
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sid,
        tool_input: { questions: qs }, tool_response }), encoding: 'utf8', env: { ...process.env, ...(env || {}) } });
    assert.strictEqual(r.status, 0, 'the typed-answer probe never blocks');
    const ctx = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
    return { rows: ledgerRows(sid), ctx };
}
test('an answer typed into an ask is logged, a correction in it counts, a path in it is opened first (audit 2026-10-10 C15)', () => {
    const picked = answered({ 'Run the demo login?': 'Scripted login (Recommended)' });
    assert.deepStrictEqual(picked.rows, [], 'a picked label is no typed answer');
    assert.strictEqual(picked.ctx, '');
    const corr = answered({ 'Run the demo login?': 'Why you bother me with that, log in yourself right now!' });
    assert.deepStrictEqual(corr.rows.map((r) => r.kind), ['ask-answer-typed', 'correction'], 'the correction test reads the typed answer');
    assert.strictEqual(corr.rows[1].detail.via, 'ask-answer');
    assert.strictEqual(corr.ctx, '', 'log mode injects nothing');
    const inj = answered({ 'Run the demo login?': 'no, do not script it' }, { env: { ALFRED_CODE_CORRECTION_NUDGE: 'inject' } });
    assert.match(inj.ctx, /CORRECTION: the answer typed into the ask reads as a correction/);
    const fact = answered({ 'Run the demo login?': 'Already logged in; if http://127.0.0.1:9030/login shows a loading bar, wait until it loads.' });
    assert.deepStrictEqual(fact.rows.map((r) => r.kind), ['ask-answer-typed'], 'a project fact is logged, never a correction');
    assert.strictEqual(fact.ctx, '', 'a URL is no path to open');
    const dir = answered({ 'Where does the card go?': 'It is on ../sibling-app/.claude/docs/cross-project-tasks folder' },
        { questions: [{ question: 'Where does the card go?', options: [{ label: 'Here (Recommended)' }, { label: 'Later' }] }] });
    assert.match(dir.ctx, /names a path \(\.\.\/sibling-app\/\.claude\/docs\/cross-project-tasks\)\. Open it before acting/);
    assert.strictEqual(dir.rows[0].detail.path, true);
    const multi = answered({ 'Which?': 'A, B' }, { questions: [{ question: 'Which?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }] });
    assert.deepStrictEqual(multi.rows, [], 'a multi-select pick of offered labels is no typed answer');
    // Audit 2026-12-25 B11-4: a label that holds a comma was split at it, and the pick read as typed
    const commas = [{ question: 'Which?', multiSelect: true, options: [{ label: 'Lint, types and tests' }, { label: 'Lint' }, { label: 'Docs' }] }];
    for (const picks of ['Lint, types and tests', 'Lint, types and tests, Docs', 'Lint, Docs', 'Docs, Lint, types and tests']) assert.deepStrictEqual(answered({ 'Which?': picks }, { questions: commas }).rows, [], picks);
    for (const own of ['Lint, but later', 'Lint, types and tests, and the docs', 'Linting']) assert.strictEqual(answered({ 'Which?': own }, { questions: commas }).rows.length, 1, own);
    // B11-5: a path outside ASCII was cut or missed, a Windows one missed, and a date was a path to open
    for (const named of ['docs/planung/Übersicht/plan.md', 'docs/плани/тест.md', 'C:\\work\\api\\notes.md', '~/work/api/notes.md'])
        assert.ok(answered({ 'Run the demo login?': `see ${named} first` }).ctx.includes(`names a path (${named}).`), named);
    assert.strictEqual(answered({ 'Run the demo login?': 'after 24/12/2026, please' }).ctx, '', 'a date is no path');
    assert.match(answered({ 'Run the demo login?': 'it is in 2026/12/24/notes.md' }).ctx, /names a path \(2026\/12\/24\/notes\.md\)/, 'a folder per day is one');
    const textForm = answered(null, { text: 'The user answered: "Run the demo login?"="no, wrong account". Read the answers carefully.' });
    assert.deepStrictEqual(textForm.rows.map((r) => r.kind), ['ask-answer-typed', 'correction'], 'the text form of the result is read too');
    const off = answered({ 'Run the demo login?': 'no, wrong account' }, { env: { ALFRED_CODE_CORRECTION_NUDGE: '0' } });
    assert.deepStrictEqual(off.rows.map((r) => r.kind), ['ask-answer-typed'], 'the nudge switch off keeps the typed row only');
    assert.strictEqual(run({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_response: 'garbage' }).status, 0);
});

// Audit 2026-10-10 C25, 5e550101: the 780-char budget rode a background gate's completion notice (~195 tokens carried on
// every later message). A harness task notice is no user turn.
test('a task notice arriving as a prompt gets no budget and no correction row', () => {
    const sid = 'notice-1';
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sid,
        prompt: '<task-notification>\n<task-id>b1</task-id>\n<status>failed</status>\n<summary>no, the gate is wrong</summary>\n</task-notification>' }),
        encoding: 'utf8', env: { ...process.env } });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '', 'nothing injected');
    assert.deepStrictEqual(correctionRows(sid), [], 'no row');
    // a seat's hand-back is the same: 351 of 960 budget injections in a week rode one (audit 2026-10-14 HK14)
    const back = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sid,
        prompt: 'Another Claude session sent a message:\n<agent-message from="a1b2">\n[Subagent hand-back] no, the gate is wrong\n</agent-message>' }),
        encoding: 'utf8', env: { ...process.env } });
    assert.strictEqual(back.status, 0);
    assert.strictEqual(back.stdout, '', 'nothing injected for a hand-back');
    assert.deepStrictEqual(correctionRows(sid), [], 'and no row');
    assert.match(prompted('next step please').ctx, /3 sentences/, 'a typed prompt still gets the budget');
});

// Ruling S3 (2026-10-20): Claude Code closes an idle AskUserQuestion itself - `afkTimeoutMs` on the result and 'No
// response after <N>s - the user may be away from keyboard' in its text. That is no answer: the hook writes the session's
// timeout marker, one `ask-timeout` row and a note; an answered ask or a typed prompt clears the marker.
test('S3: an ask the idle timeout closed is no answer - marker, row and note; an answer or a typed prompt clears it', async () => {
    const logDir = fs.mkdtempSync(path.join(TMP, 's3-'));
    const env = { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: logDir };
    const sid = 's3-sess';
    const marker = path.join(logDir, `alfred-ask-timeout-${sid}`);
    const qs = [{ question: 'Approve the plan?', options: [{ label: 'Approve (Recommended)' }, { label: 'Change it' }] }];
    const post = (tool_response: unknown) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion',
        session_id: sid, tool_input: { questions: qs }, tool_response }), encoding: 'utf8', env });
    const timedOut = post({ questions: qs, answers: {}, afkTimeoutMs: 60000 });
    assert.strictEqual(timedOut.status, 0, 'never blocks');
    assert.match(JSON.parse(timedOut.stdout).hookSpecificOutput.additionalContext, /timed out - nobody answered it.*no approval/);
    assert.ok(fs.existsSync(marker), 'the session marker is written');
    assert.deepStrictEqual(ledgerRows(sid).map((r) => [r.mode, r.kind, r.detail.afkTimeoutMs]), [['probe', 'ask-timeout', 60000]]);
    post({ questions: qs, answers: { 'Approve the plan?': 'Approve (Recommended)' } });
    assert.ok(!fs.existsSync(marker), 'a real answer clears it');
    const text = post('No response after 60s — the user may be away from keyboard. Proceed using your best judgment based on the context so far.\nBefore going idle the user had selected: "Approve the plan?"="Approve (Recommended)".');
    assert.match(JSON.parse(text.stdout).hookSpecificOutput.additionalContext, /timed out/, 'the text form, picks made before going idle included');
    assert.ok(fs.existsSync(marker));
    spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sid, prompt: 'back - go on' }), encoding: 'utf8', env });
    assert.ok(!fs.existsSync(marker), 'a typed prompt clears it');
    const prelude = await import('../stack/hooks/hook-prelude.mts');
    assert.strictEqual(prelude.askTimedOut({ answers: { a: 'b' } }), false, 'a human-resolved result has no afkTimeoutMs');
    assert.strictEqual(prelude.askTimedOut('Your questions have been answered: "a"="b".'), false);
});

// Loading audit 2026-10-21 G3 and preferences ask Q-3 (the Recommended option, taken under the user's standing rule): a
// seat's own compaction start gets no answer budget - its report has its own shape - and a personal preferences entry
// sets the budget.
test('a seat\'s own compaction start carries no budget; the budget names the personal preferences doc', () => {
    assert.strictEqual(run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's', agent_id: 'agent-1', agent_type: 'alfred-code:web-angular-implementer' }).stdout, '');
    const text = JSON.parse(run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's' }).stdout).hookSpecificOutput.additionalContext;
    assert.match(text, /an entry of the user's personal preferences doc sets it/);
});

// ---------------------------------------------------------------------------------------------
// the scoring (mode-output-scoring): the scoring mode command, the on line, the stacked line, the ON line, compaction
// ---------------------------------------------------------------------------------------------
const ROOT = process.env.CLAUDE_PROJECT_DIR;
const SKILL_COPY = path.join(ROOT, '.claude', 'skills', 'mode-output-scoring');
const seedSkillCopy = () => { fs.mkdirSync(SKILL_COPY, { recursive: true }); fs.writeFileSync(path.join(SKILL_COPY, 'SKILL.md'), '---\nname: mode-output-scoring\n---\n'); };
seedSkillCopy();
const SCORING_CFG = { CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(TMP, 'cfg-')) };   // no account copy or override reaches in
const ON = { ALFRED_CODE_SCORING: '1' };
// B1 (2026-11-03): an unset switch reads on and unset outputs read plan files only, so a case about the switch off sets 0
const OFF = { ALFRED_CODE_SCORING: '0' };
const ALL = { ALFRED_CODE_SCORING_OUTPUTS: 'designer-plan,root-cause,inline-plan' };
const ON_LINE = ' - load mode-output-scoring before releasing a designer plan file, root-cause verdict or inline plan for work started now; /alfred-code:mode:scoring off stops it';
const PLAN_LINE = ' - load mode-output-scoring before releasing a designer plan file; /alfred-code:mode:scoring off stops it';
const ctxOf = (result: { stdout: string }) => JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
const msgOf = (sid: string, text: string, env: NodeJS.ProcessEnv = {}, extra: Record<string, unknown> = {}) => JSON.parse(run({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: sid, ...extra }, { ...SCORING_CFG, ...env }).stdout).systemMessage;
const prompt = (sid: string, text: string, env: NodeJS.ProcessEnv = {}) => ctxOf(run({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: sid }, { ...SCORING_CFG, ...env }));
const said = (payload: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) => run(payload, { ...SCORING_CFG, ...env }).stdout;

const scoringRows = (kind: string) => {
    const dir = path.join(ROOT, '.alfred', 'statistics', 'hook-blocks');
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.flatMap((n) => fs.readFileSync(path.join(dir, n), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((r) => r.kind === kind);
};
const settingsLocal = path.join(ROOT, '.claude', 'settings.local.json');
const writeOverride = (name: string, value: unknown) => fs.writeFileSync(settingsLocal, JSON.stringify({ skillOverrides: { [name]: value } }));
const clearOverride = () => fs.rmSync(settingsLocal, { force: true });
// the AUTO stamp a typed `/alfred-code:mode:auto-run on` writes, naming its session (auto-mode.test.mts autoStamp)
const SCORING = '/alfred-code:mode:scoring';
const AUTO_CMD = '/alfred-code:mode:auto-run';
const APPROVAL = path.join(ROOT, '.alfred', 'state', 'approvals', 'APPROVAL');
const autoStamp = (sid: string) => { fs.mkdirSync(path.dirname(APPROVAL), { recursive: true }); fs.writeFileSync(APPROVAL, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\n`); };
// mode commands v2 (stage 3): a scoring command writes the project's mode file, which every later session reads and which
// outranks the launch env - so each test starts with none, and with the skill copy in place
const rawMode = () => { try { return fs.readFileSync(settingsLocal, 'utf8'); } catch { return null; } };
const modeOf = () => JSON.parse(String(rawMode()));
const putRawMode = (text: string) => { fs.mkdirSync(path.dirname(settingsLocal), { recursive: true }); fs.writeFileSync(settingsLocal, text); };
const putMode = (obj: unknown) => putRawMode(JSON.stringify(obj));
const clearMode = () => fs.rmSync(settingsLocal, { force: true });
const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => Object.hasOwn(o, k)).map((k) => [k, o[k]]));
const switchFileOf = (sid: string) => path.join(ROOT, '.alfred', 'state', 'sessions', `SCORING-${sid}`);
const removeSkillCopy = () => fs.rmSync(SKILL_COPY, { recursive: true, force: true });
const MODEL = 'claude-opus-5-5';
const transcriptFor = (model: string) => { const t = path.join(TMP, `model-${model}.jsonl`);
    fs.writeFileSync(t, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', model, content: [{ type: 'text', text: 'ok' }] } })}\n`); return t; };
const outOf = (sid: string, text: string, env: NodeJS.ProcessEnv = {}, extra: Record<string, unknown> = {}) => JSON.parse(run({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: sid, ...extra }, { ...SCORING_CFG, ...env }).stdout);
const lineOf = (out: { hookSpecificOutput?: { additionalContext?: string } }) => ((out.hookSpecificOutput && out.hookSpecificOutput.additionalContext) || '').split('\n').find((l) => l.startsWith('[mode]')) || '';
test.afterEach(() => { clearMode(); seedSkillCopy(); });

test('scoring: env on injects the on line with the level, the run cap and every listed output (AC2)', () => {
    assert.ok(prompt('a1', 'plan it', { ...ON, ...ALL }).endsWith(` alfred-code: scoring 80 rounds 3 (env)${ON_LINE}`));
});
test('scoring: all four keys unset read the catalog defaults - on, level 80, rounds 3, plan files only (B1)', () => {
    assert.ok(prompt('a1b', 'plan it').endsWith(` alfred-code: scoring 80 rounds 3 (env)${PLAN_LINE}`));
    assert.ok(prompt('a1b', 'plan it', { ALFRED_CODE_SCORING_OUTPUTS: '' }).endsWith(` alfred-code: scoring 80 rounds 3 (env)${PLAN_LINE}`), 'set empty: unset, plan files only');
    assert.strictEqual(msgOf('a1b', 'plan it'), 'Modes ON: scoring 80 rounds 3');
    assert.strictEqual(rawMode(), null, 'the default writes no mode file');
});
test('mode command: scoring on writes the mode file and says the [mode] line; off writes 0 (AC7)', () => {
    const on = JSON.parse(said({ hook_event_name: 'UserPromptSubmit', prompt: `${SCORING} on`, session_id: 'a2' }, OFF));
    const ctx = on.hookSpecificOutput.additionalContext;
    assert.ok(ctx.startsWith('[mode] alfred-code: scoring 80 rounds 3\n'), ctx.slice(0, 80));
    assert.strictEqual(ctx.split('\n').filter((l: string) => l.startsWith('[mode]')).length, 1, 'one [mode] line, a line of its own');
    assert.match(ctx, /alfred-code: scoring 80 rounds 3 \(env\)/);
    assert.strictEqual(on.systemMessage, 'Modes ON: scoring 80 rounds 3');
    assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING, '1');
    assert.match(prompt('a2', 'next', OFF), /alfred-code: scoring 80 rounds 3 \(env\)/, 'the file outranks the launch env');
    assert.doesNotMatch(prompt('a2', 'next', OFF), /\[mode\]/, 'only the command\'s own prompt carries the line');
    assert.match(prompt('a3', 'next', OFF), /alfred-code: scoring \d/, 'every session reads the mode file');
    const off = prompt('a2', `${SCORING} OFF`);
    assert.ok(off.startsWith('[mode] alfred-code: scoring off (80 rounds 3 kept)\n'), off.slice(0, 80));
    assert.match(off, / alfred-code: scoring off$/);
    assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING, '0');
    assert.doesNotMatch(prompt('a2', 'next'), /alfred-code: scoring/, 'the file\'s 0 beats the unset default');
    assert.strictEqual(msgOf('a2', `${SCORING} off`), undefined);
});
test('mode command: scoring off beats env on, and says so once (AC4)', () => {
    assert.match(prompt('a4', `${SCORING} off`, ON), / alfred-code: scoring off$/);
    assert.doesNotMatch(prompt('a4', 'next', ON), /alfred-code: scoring/);
});
test('mode command: a bare scoring command reports and writes nothing; anything but on or off switches nothing', () => {
    assert.ok(prompt('a5', SCORING, ON).startsWith('[mode] alfred-code: scoring 80 rounds 3\n'));
    assert.ok(prompt('a5', SCORING, OFF).startsWith('[mode] alfred-code: scoring off\n'));
    for (const text of [`${SCORING} yes`, `${SCORING} on now`, `${SCORING} on off`, `${SCORING} /task-solve x`, `go ${SCORING} on`, `what does \`${SCORING} on\` do`,
        `${AUTO_CMD} on`, '/alfred-code:mode:auto-compact on', '/alfred-code:mode:scoring-x on'])
        assert.doesNotMatch(prompt('a5', text, OFF), /alfred-code: scoring \d|\[mode\]/, text);
    assert.strictEqual(rawMode(), null);
});
test('mode command: scoring where the scoring skill cannot be used writes nothing and says why', () => {
    fs.rmSync(SKILL_COPY, { recursive: true });
    try {
        for (const word of ['on', 'off', ''])
            assert.ok(prompt('a7', `${SCORING} ${word}`.trim(), ON).startsWith('[mode] scoring is not available here: the scoring skill is not installed in this project\n'), word);
    } finally { seedSkillCopy(); }
    writeOverride('mode-output-scoring', 'off');
    try { assert.ok(prompt('a7', `${SCORING} on`, ON).startsWith('[mode] scoring is not available here: the scoring skill is switched off in this project\n')); }
    finally { clearOverride(); }
    assert.ok(prompt('a7', `${SCORING} on`, { ...ON, ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:scoring' }).startsWith('[mode] scoring is not available here: a scoring hook is switched off\n'));
    assert.strictEqual(rawMode(), null, 'no mode written');
});
test('scoring: a mode command line is no stack; a stacked request still is (AC7)', () => {
    assert.doesNotMatch(prompt('a5b', `${SCORING} on`), / - stacked for this request/);
    assert.doesNotMatch(prompt('a5b', '/mode-output-scoring --mode-x'), / - stacked for this request/, 'mode-like tokens alone are no request');
    assert.match(prompt('a5b', '/mode-output-scoring explain x'), / - stacked for this request/);
});
test('scoring: the level and the run cap read their defaults for bad values and as given in range (AC6, AC23)', () => {
    for (const [v, want] of [['59', 80], ['101', 80], ['abc', 80], ['', 80], ['60', 60], ['100', 100]] as [string, number][])
        assert.match(prompt('a7', 'x', { ...ON, ALFRED_CODE_SCORING_LEVEL: v }), new RegExp(`alfred-code: scoring ${want} rounds 3 \\(env\\)`), `level ${v}`);
    for (const [v, want] of [['0', 3], ['11', 3], ['abc', 3], ['', 3], ['1', 1], ['10', 10]] as [string, number][])
        assert.match(prompt('a7', 'x', { ...ON, ALFRED_CODE_SCORING_ROUNDS: v }), new RegExp(`alfred-code: scoring 80 rounds ${want} \\(env\\)`), `rounds ${v}`);
});
test('scoring: the outputs list narrows the phrases; a bad name is ignored with one row per session (AC24, R25)', () => {
    assert.match(prompt('a8', 'x', { ...ON, ALFRED_CODE_SCORING_OUTPUTS: 'designer-plan,root-cause' }), /releasing a designer plan file or root-cause verdict;/);
    assert.match(prompt('a8', 'x', { ...ON, ALFRED_CODE_SCORING_OUTPUTS: ' Root-Cause ' }), /releasing a root-cause verdict;/);
    for (const bad of ['topic-explainer', 'foo']) {
        const env = { ...ON, ALFRED_CODE_SCORING_OUTPUTS: bad };
        assert.ok(prompt(`a9${bad}`, 'x', env).endsWith(PLAN_LINE), `${bad}: no valid name reads the default, plan files only`);
        prompt(`a9${bad}`, 'y', env);
        assert.strictEqual(scoringRows('scoring-outputs-ignored').filter((r) => r.detail.name === bad).length, 1, bad);
    }
});
test('scoring: the auto-run word while the session holds a live AUTO stamp, and the longest line stays under 230 chars', () => {
    autoStamp('b5');
    const ctx = prompt('b5', `${SCORING} on`, { ALFRED_CODE_SCORING_LEVEL: '100', ALFRED_CODE_SCORING_ROUNDS: '10' });
    fs.rmSync(APPROVAL, { force: true });
    const line = ctx.slice(ctx.indexOf('alfred-code: scoring 100 rounds 10 ('), ctx.indexOf(' auto-run: on'));
    assert.match(line, /^alfred-code: scoring 100 rounds 10 \(env, auto-run\) - /);
    assert.ok(line.length <= 230, `${line.length}`);
});
test('scoring: a typed stack with the switch off injects the stacked line; the name in code or a quote does not (AC25)', () => {
    const STACKED = 'alfred-code: scoring 80 rounds 3 - stacked for this request - grade this request\'s output with mode-output-scoring before releasing it';
    for (const t of ['/task-version-upgrade /mode-output-scoring upgrade to .NET 10', 'using mode-output-scoring, explain closures'])
        assert.ok(prompt('c1', t, OFF).endsWith(` ${STACKED}`), t);
    for (const t of ['what does `/mode-output-scoring` do', '> /mode-output-scoring x'])
        assert.doesNotMatch(prompt('c1', t, OFF), /alfred-code: scoring/, t);
    assert.strictEqual(rawMode(), null, 'a stack writes no mode');
});
test('scoring: the bare name in a question is talk - only the slash form or a usage word stacks it (final review 4)', () => {
    assert.doesNotMatch(prompt('c2', 'why did mode-output-scoring not run?'), / - stacked for this request/);
    assert.match(prompt('c2b', 'explain closures with mode-output-scoring'), / - stacked for this request/);
});
test('scoring: on and a stack in one message carry both lines, on first', () => {
    const ctx = prompt('c3', '/task-solve /mode-output-scoring explain x');
    assert.ok(ctx.indexOf('alfred-code: scoring 80 rounds 3 (') >= 0 && ctx.indexOf('alfred-code: scoring 80 rounds 3 (') < ctx.indexOf(' - stacked for this request'), ctx);
});
test('scoring: user-invocable-only - no on line with the switch on, a stack still gets its line (AC19)', () => {
    writeOverride('mode-output-scoring', 'user-invocable-only');
    assert.doesNotMatch(prompt('c4', 'x', ON), /alfred-code: scoring \d/);
    assert.match(prompt('c4', '/mode-output-scoring explain x', ON), / - stacked for this request/);
    clearOverride();
});
test('scoring: no skill copy, or skillOverrides off - no line, a stack included (AC19)', () => {
    writeOverride('mode-output-scoring', 'off');
    assert.doesNotMatch(prompt('c5', '/mode-output-scoring x', ON), /alfred-code: scoring/);
    clearOverride(); fs.rmSync(SKILL_COPY, { recursive: true });
    assert.doesNotMatch(prompt('c5', '/mode-output-scoring x', ON), /alfred-code: scoring/);
    seedSkillCopy();
});
test('scoring: communication-reminder, guard-stop-contract, or either scoring part off - no line, a stack included (AC13, AC20)', () => {
    for (const off of ['communication-reminder', 'communication-reminder:scoring', 'guard-stop-contract', 'guard-stop-contract:scoring'])
        assert.ok(!said({ hook_event_name: 'UserPromptSubmit', prompt: '/mode-output-scoring x', session_id: 'c6' }, { ...ON, ALFRED_CODE_HOOKS_OFF: off }).includes('scoring:'), off);
});
test('scoring: a payload with agent_id, a harness prompt, and the switch at 0 - no line, no file (AC1)', () => {
    assert.ok(!said({ hook_event_name: 'UserPromptSubmit', prompt: `${SCORING} on`, session_id: 'd1', agent_id: 'g1' }).includes('scoring:'));
    assert.ok(!said({ hook_event_name: 'UserPromptSubmit', prompt: `<task-notification>done</task-notification> ${SCORING} on`, session_id: 'd1' }).includes('scoring:'));
    assert.doesNotMatch(prompt('d1', 'plain', OFF), /alfred-code: scoring/);
    assert.strictEqual(msgOf('d1', 'plain', OFF), undefined);
    assert.strictEqual(rawMode(), null);
});
test('scoring: a v1 session file left behind is not read and leaves no row', () => {
    fs.mkdirSync(path.dirname(switchFileOf('d2')), { recursive: true }); fs.writeFileSync(switchFileOf('d2'), 'garbage');
    assert.match(prompt('d2', 'x', ON), /scoring 80 rounds 3 \(env\)/);
    assert.strictEqual(scoringRows('scoring-file-garbage').length, 0);
});
test('scoring: a plain prompt sweeps an 8-day-old scoring folder (R11)', () => {
    const dir = path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring');
    const old = path.join(dir, 'gone', 'x', 'ab12cd34.draft.md'); fs.mkdirSync(path.dirname(old), { recursive: true }); fs.writeFileSync(old, 'd');
    const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(old, s, s);
    fs.rmSync(path.join(dir, '.alfred-sweep-scoring'), { force: true });     // an earlier prompt may have swept today
    prompt('d3', 'plain', ON);
    assert.ok(!fs.existsSync(path.join(dir, 'gone')));
});
test('scoring: the compaction route carries the on line while on, and nothing while off', () => {
    const compact = (env: NodeJS.ProcessEnv) => ctxOf(run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'd4' }, { ...SCORING_CFG, ...env }));
    assert.match(compact(ON), /alfred-code: scoring 80 rounds 3 \(env\)/);
    assert.ok(compact({}).endsWith(` alfred-code: scoring 80 rounds 3 (env)${PLAN_LINE}`), 'unset: the default, plan files only');
    assert.doesNotMatch(compact(OFF), /alfred-code: scoring/);
});

// ---------------------------------------------------------------------------------------------
// the ON line (stack-modes spec section 3): one systemMessage listing the modes on, computed from the prompt's own line
// ---------------------------------------------------------------------------------------------
const AUTO_LINE = 'auto-run: on - each ask takes its (Recommended) option or is parked; only /alfred-code:mode:auto-run off ends it';
const clearStamp = () => fs.rmSync(APPROVAL, { force: true });
test('ON line: lists exactly the modes on, on the prompt that turns one on or off, /mode-auto-run fix X included (AC8)', () => {
    clearStamp();
    assert.strictEqual(msgOf('e1', 'plain', OFF), undefined, 'nothing on - no message');
    assert.strictEqual(msgOf('e1', `${AUTO_CMD} on`, OFF), undefined, 'the switching prompt: the start hook says what became of it');
    assert.strictEqual(msgOf('e2', '/mode-auto-run fix X', OFF), 'Modes ON: auto-run, auto-compact');
    assert.strictEqual(msgOf('e3', `${SCORING} on`, OFF), 'Modes ON: scoring 80 rounds 3');
    assert.strictEqual(msgOf('e3', 'next', OFF), 'Modes ON: scoring 80 rounds 3');
    clearMode();   // the scoring command wrote the mode file, which outranks the env the lines below set
    assert.strictEqual(msgOf('e4', `${AUTO_CMD} on`, { ALFRED_CODE_SCORING_LEVEL: '90' }), 'Modes ON: scoring 90 rounds 3');
    autoStamp('e5');
    assert.strictEqual(msgOf('e5', 'next', ON), 'Modes ON: auto-run, scoring 80 rounds 3, auto-compact');
    assert.ok(prompt('e5', 'next', OFF).endsWith(` ${AUTO_LINE}`));
    assert.strictEqual(msgOf('e5', `${AUTO_CMD} off`, ON), 'Modes ON: scoring 80 rounds 3');
    assert.strictEqual(msgOf('e5', `${AUTO_CMD} off`, OFF), undefined);
    assert.strictEqual(msgOf('e6', 'next', { ALFRED_CODE_SCORING_ROUNDS: '5' }), 'Modes ON: scoring 80 rounds 5', 'the rounds the scorer holds');
    clearStamp();
    assert.doesNotMatch(prompt('e6', 'next', OFF), /auto-run: on/);
});
test('ON line: a plugin walk turn says auto-run does not answer its asks - the typed command and a reply typed inside it (2026-11-20)', () => {
    clearStamp();
    autoStamp('w1');
    const WALK_LINE = 'auto-run: on, but not for /alfred-code:update - put each of its asks to the user and wait for the answer';
    assert.ok(prompt('w1', '/alfred-code:update', OFF).endsWith(` ${WALK_LINE}`), 'the typed walk command');
    const t = path.join(TMP, 'walk.jsonl');
    // the user's own mode command first: a live stamp is proven by it (hook-prelude.mts autoStampVerified)
    fs.writeFileSync(t, [{ type: 'user', message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } },
        { type: 'user', message: { role: 'user', content: '<command-message>alfred-code:update</command-message>\n<command-name>/alfred-code:update</command-name>' } }]
        .map((r) => JSON.stringify(r)).join('\n') + '\n');
    // with a transcript the stamp is proven from it: its offset line points at the typed mode command (autoStampVerified)
    fs.appendFileSync(APPROVAL, 'transcript-size: 0\n');
    const mid = ctxOf(run({ hook_event_name: 'UserPromptSubmit', prompt: 'keep going', session_id: 'w1', transcript_path: t }, { ...SCORING_CFG, ...OFF }));
    assert.ok(mid.endsWith(` ${WALK_LINE}`), 'a reply typed inside the walk');
    const next = ctxOf(run({ hook_event_name: 'UserPromptSubmit', prompt: '/task-solve fix x', session_id: 'w1', transcript_path: t }, { ...SCORING_CFG, ...OFF }));
    assert.ok(next.endsWith(` ${AUTO_LINE}`), 'another typed command ends the walk');
    assert.ok(prompt('w1', 'next', OFF).endsWith(` ${AUTO_LINE}`), 'no walk in the transcript');
    clearStamp();
});
test('ON line: auto-compact is listed for the variable and auto-run, never on the prompt that switches it', () => {
    clearStamp();
    const COMPACT = '/alfred-code:mode:auto-compact';
    assert.strictEqual(msgOf('p1', 'plain', { ...OFF, ALFRED_CODE_AUTO_COMPACT: '1' }), 'Modes ON: auto-compact', 'the variable is the mode now');
    assert.strictEqual(msgOf('p1', `${COMPACT} on`, OFF), undefined, 'the start hook writes and says it');
    assert.strictEqual(msgOf('p1', `${COMPACT} on`, { ...OFF, ALFRED_CODE_HOOKS_OFF: 'guard-fresh-session-start' }), undefined, 'the writer is off: nothing is stored');
    assert.strictEqual(msgOf('p1', `${COMPACT} off`, { ...OFF, ALFRED_CODE_AUTO_COMPACT: '1' }), undefined, 'the typed off, before the write');
    putMode({ env: { ALFRED_CODE_AUTO_COMPACT: '1' } });
    assert.strictEqual(msgOf('p3', 'next', OFF), 'Modes ON: auto-compact', 'every session reads the mode file');
    assert.ok(!fs.existsSync(path.join(ROOT, '.alfred', 'state', 'sessions', 'AUTO-COMPACT-p1')), 'no session file');
});
test('ON line: with the start hook switched off a typed on claims no auto-run, since no stamp gets written (R092)', () => {
    clearStamp();
    const startOff = { ...OFF, ALFRED_CODE_HOOKS_OFF: 'guard-fresh-session-start' };
    assert.strictEqual(msgOf('r92', `${AUTO_CMD} on`, startOff), undefined);
    autoStamp('r92');
    assert.strictEqual(msgOf('r92', 'next', startOff), 'Modes ON: auto-run, auto-compact', 'a live stamp still reads');
    clearStamp();
});
test('ON line: a prelude older than autoRunFor (a copy-route skew) still lists auto-run and carries its line', async () => {
    const real = path.dirname(HOOK);
    const dir = fs.mkdtempSync(path.join(TMP, 'old-prelude-'));
    ((from, to) => { fs.copyFileSync(from, to); const code = from.replace(/\.js$/, '-command.mts'); if (code !== from && fs.existsSync(code)) for (const name of fs.readdirSync(path.dirname(code)).filter((n) => /^communication-reminder-.+\.mts$/.test(n))) fs.copyFileSync(path.join(path.dirname(code), name), path.join(path.dirname(to), name)); })(HOOK, path.join(dir, 'communication-reminder.js'));
    for (const name of ['layout.mts', 'agent-cap.mts', 'session-status.mts', 'hook-prelude-scoring-constants.mts', 'mode-words-constants.mts']) {
        fs.writeFileSync(path.join(dir, name), `export * from ${JSON.stringify(pathToFileURL(path.join(real, name)).href)};\n`);
        assert.ok(Object.keys(await import(pathToFileURL(path.join(dir, name)).href)).length > 0, `the ${name} stand-in loads`);
    }
    const realPrelude = path.join(real, 'hook-prelude.mts');
    const kept = Object.keys(await import(pathToFileURL(realPrelude).href)).filter((name) => name !== 'autoRunFor');
    fs.writeFileSync(path.join(dir, 'hook-prelude.mts'), `export { ${kept.join(', ')} } from ${JSON.stringify(pathToFileURL(realPrelude).href)};\n`);
    clearStamp();
    autoStamp('e7');
    const r = spawnSync(process.execPath, [path.join(dir, 'communication-reminder.js')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'next', session_id: 'e7' }), encoding: 'utf8', env: { ...process.env, ...SCORING_CFG, ...OFF } });
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.systemMessage, 'Modes ON: auto-run, auto-compact');
    assert.ok(out.hookSpecificOutput.additionalContext.endsWith(` ${AUTO_LINE}`));
    clearStamp();
});
test('ON line: a refused start (another session running, empty /mode-auto-run) does not list auto-run; the mode command is never refused there (AC8, D4)', () => {
    clearStamp();
    assert.strictEqual(msgOf('f1', '/mode-auto-run', OFF), undefined, 'an empty /mode-auto-run');
    assert.strictEqual(msgOf('f1', '/mode-auto-run', ON), 'Modes ON: scoring 80 rounds 3');
    // another session's stamp, its transcript beside this one written just now
    const tdir = fs.mkdtempSync(path.join(TMP, 'tr-'));
    fs.writeFileSync(path.join(tdir, 'other-sid.jsonl'), '{}\n');
    fs.writeFileSync(path.join(tdir, 'f2.jsonl'), '{}\n');
    fs.mkdirSync(path.dirname(APPROVAL), { recursive: true });
    fs.writeFileSync(APPROVAL, 'AUTO - "/alfred-code:mode:auto-run on"\nsession: other-sid\nskill: alfred-code:mode:auto-run\n');
    assert.strictEqual(msgOf('f2', '/mode-auto-run fix X', OFF, { transcript_path: path.join(tdir, 'f2.jsonl') }), undefined, 'another session running');
    assert.strictEqual(msgOf('f2', `${AUTO_CMD} on`, OFF, { transcript_path: path.join(tdir, 'f2.jsonl') }), undefined, 'D4: the start hook says the command\'s own outcome');
    clearStamp();
});
// A folder's mode bits do not make it read-only on Windows, and root writes through them.
test('ON line: a typed request on a read-only data root does not list auto-run (AC8)', { skip: (process.platform === 'win32' && 'a mode bit does not make a Windows folder read-only') || (process.getuid?.() === 0 && 'root writes a mode-555 folder') }, () => {
    clearStamp();
    const ro = fs.mkdtempSync(path.join(TMP, 'ro-'));
    fs.chmodSync(ro, 0o555);
    try {
        const out = JSON.parse(run({ hook_event_name: 'UserPromptSubmit', prompt: '/mode-auto-run fix X', session_id: 'f3' }, { ...SCORING_CFG, ...OFF, CLAUDE_PROJECT_DIR: ro }).stdout);
        assert.strictEqual(out.systemMessage, undefined, 'read-only data root');
    } finally { fs.chmodSync(ro, 0o755); }
});
test('ON line: the typed line beats the stored state, so the parallel start hook cannot race it (Review Focus 3)', () => {
    autoStamp('g1');   // the stamp still stands: the start hook's off has not run yet
    assert.strictEqual(msgOf('g1', `${AUTO_CMD} off`, OFF), undefined);
    assert.doesNotMatch(prompt('g1', `${AUTO_CMD} off`, OFF), /auto-run: on/);
    clearStamp();      // no stamp yet: the start hook's write has not landed
    assert.strictEqual(msgOf('g2', `${AUTO_CMD} on`, OFF), undefined);
    assert.doesNotMatch(prompt('g2b', `${AUTO_CMD} on`, OFF), /auto-run: on/);
    assert.strictEqual(fs.existsSync(APPROVAL), false, 'communication-reminder writes no stamp');
});
test('ON line: a seat or a harness prompt gets no message', () => {
    autoStamp('h2');
    assert.ok(!said({ hook_event_name: 'UserPromptSubmit', prompt: 'next', session_id: 'h2', agent_id: 'g1' }).includes('systemMessage'));
    assert.ok(!said({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>done</task-notification>', session_id: 'h2' }).includes('systemMessage'));
    clearStamp();
});
test('compaction: both context lines come back, no systemMessage', () => {
    autoStamp('k1');
    const out = JSON.parse(run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'k1' }, { ...SCORING_CFG, ...ON }).stdout);
    clearStamp();
    assert.strictEqual(out.systemMessage, undefined);
    assert.match(out.hookSpecificOutput.additionalContext, /alfred-code: scoring 80 rounds 3 \(env, auto-run\)/);
    assert.ok(out.hookSpecificOutput.additionalContext.endsWith(` ${AUTO_LINE}`));
});

// The session status file (2026-10-29, plan task 5): the prompt's own autoRun and scoring, written when one changes.
const statusPath = (sid: string) => path.join(ROOT, '.alfred', 'state', 'sessions', 'status', `${sid}.json`);
const statusRead = (sid: string) => JSON.parse(fs.readFileSync(statusPath(sid), 'utf8'));
const typed = (sid: string, text: string, env: NodeJS.ProcessEnv = {}) => run({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: sid }, { ...SCORING_CFG, CLAUDE_CONFIG_DIR: statusAccount(), ...env });
// An auto-run switch is written and put in the status file by the start hook, which applies it.
const START = path.join(path.dirname(HOOK), 'guard-fresh-session-start.js');
const switched = (sid: string, text: string) => spawnSync(process.execPath, [START], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: text, session_id: sid, cwd: ROOT }), encoding: 'utf8', env: { ...process.env, ...SCORING_CFG, CLAUDE_CONFIG_DIR: statusAccount() } });
test('T4 autoRun at the prompt', () => {
    clearStamp();
    switched('st1', `${AUTO_CMD} on`);
    assert.strictEqual(statusRead('st1').autoRun, true, 'written at the prompt that turns it on');
    switched('st1', `${AUTO_CMD} off`);
    assert.strictEqual(statusRead('st1').autoRun, false);
    fs.mkdirSync(path.dirname(APPROVAL), { recursive: true });
    fs.writeFileSync(APPROVAL, 'AUTO - "x"\n');
    typed('st2', 'plain');
    assert.strictEqual(statusRead('st2').autoRun, false, 'a stamp with no session line');
    autoStamp('someone-else');
    typed('st3', 'plain');
    assert.strictEqual(statusRead('st3').autoRun, false, 'another session\'s stamp');
    clearStamp();
    const bytes = fs.readFileSync(statusPath('st3'), 'utf8');
    const at = (Date.now() - 3600000) / 1000;
    fs.utimesSync(statusPath('st3'), at, at);
    const mtime = fs.statSync(statusPath('st3')).mtimeMs;
    typed('st3', 'plain again');
    assert.strictEqual(fs.readFileSync(statusPath('st3'), 'utf8'), bytes, 'a second plain prompt leaves the bytes');
    assert.strictEqual(fs.statSync(statusPath('st3')).mtimeMs, mtime, 'and the mtime');
    fs.writeFileSync(statusPath('st3'), 'garbage');
    typed('st3', 'plain');
    assert.strictEqual(statusRead('st3').schema, 1, 'a garbage file is replaced by a full write');
    const kept = { ...statusRead('st3'), handoffPrompt: 'X' };
    fs.writeFileSync(statusPath('st3'), JSON.stringify(kept));
    switched('st3', `${AUTO_CMD} on`);
    assert.deepStrictEqual([statusRead('st3').autoRun, statusRead('st3').handoffPrompt], [true, 'X'], 'the file\'s handoffPrompt rides an auto-run flip');
    switched('st3', `${AUTO_CMD} off`);
    clearStamp();
    const plan = path.join(ROOT, '.alfred', 'docs', 'work', 'plans', 'st4.md');
    fs.mkdirSync(path.dirname(plan), { recursive: true });
    fs.writeFileSync(plan, '# P\n\nResume: task 2 - the router\n');
    const record = path.join(ROOT, '.alfred', 'state', 'history', 'st4.json');
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(record, JSON.stringify({ session: 'st4', branch: 'feat/x', offset: 1, rulings: [], plan: '.alfred/docs/work/plans/st4.md' }));
    typed('st4', 'plain');
    assert.strictEqual(statusRead('st4').handoffPrompt, 'Read .alfred/docs/work/plans/st4.md, check that branch feat/x is checked out, and continue from its Resume: line (task 2 - the router).');
    const quiet = typed('st5', 'plain', { ALFRED_CODE_HOOKS_OFF: 'history-session' });
    assert.ok(!fs.existsSync(statusPath('st5')), 'history-session off: no file');
    // R138: a status write that throws (its folder is a file) leaves the prompt's stdout as the off run's, exit 0.
    const statusDir = path.dirname(statusPath('st6'));
    const aside = `${statusDir}.aside`;
    fs.renameSync(statusDir, aside);
    fs.writeFileSync(statusDir, 'not a folder');
    try {
        const broken = typed('st6', 'plain');
        assert.strictEqual(broken.status, 0, broken.stderr);
        assert.strictEqual(broken.stdout, quiet.stdout, 'the prompt\'s stdout unchanged by a failing status write');
    } finally { fs.rmSync(statusDir, { force: true }); fs.renameSync(aside, statusDir); }
    assert.strictEqual(JSON.parse(quiet.stdout).hookSpecificOutput.additionalContext, JSON.parse(typed('st7', 'plain').stdout).hookSpecificOutput.additionalContext, 'the same context with the file on');
});
// The settings route (status-file-root design, Part 2): the mod enabled in the account's settings.json.
test('the gate: the mod enabled in the account settings writes the file, neither route writes none', () => {
    const enabledAccount = fs.mkdtempSync(path.join(TMP, 'gate-on-'));
    fs.writeFileSync(path.join(enabledAccount, 'settings.json'), JSON.stringify({ enabledPlugins: { 'alfred-mods@market': true } }));
    typed('gt1', 'plain', { CLAUDE_CONFIG_DIR: enabledAccount });
    assert.strictEqual(statusRead('gt1').session, 'gt1', 'written through the settings route');
    const bareAccount = fs.mkdtempSync(path.join(TMP, 'gate-off-'));
    typed('gt2', 'plain', { CLAUDE_CONFIG_DIR: bareAccount });
    assert.ok(!fs.existsSync(statusPath('gt2')), 'no mod: no file');
});
test('T5 scoring at the prompt', () => {
    clearOverride();
    typed('sc1', `${SCORING} on`);
    assert.deepStrictEqual(statusRead('sc1').scorer, { on: true, level: 80, rounds: 3 });
    typed('sc1', `${SCORING} off`);
    assert.strictEqual(statusRead('sc1').scorer.on, false, 'rewritten');
    writeOverride('mode-output-scoring', 'off');
    try {
        typed('sc1', 'plain');
        assert.strictEqual(statusRead('sc1').scorer, null, 'no usable scoring');
    } finally { clearOverride(); }
});

// ---------------------------------------------------------------------------------------------
// mode commands v2 (stage 3, Task 6): scoring writes the mode block; the level rides the command
// ---------------------------------------------------------------------------------------------
test('v2 scoring on 75: both keys stored, the line and the ON line say the level', () => { seedSkillCopy(); const m = outOf('s1', '/alfred-code:mode:scoring on 75');
    assert.deepStrictEqual(pick(modeOf().env, ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL']), { ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '75' });
    assert.match(lineOf(m), /^\[mode\] alfred-code: scoring 75 rounds 3$/); assert.match(m.systemMessage, /Modes ON: .*scoring 75 rounds 3/); });
test('v2 scoring off 85, then on: off at 85 kept, then on at 85', () => { assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring off 85')), /^\[mode\] alfred-code: scoring off \(85 rounds 3 kept\)$/);
    assert.match(lineOf(outOf('s2', '/alfred-code:mode:scoring on')), /^\[mode\] alfred-code: scoring 85 rounds 3$/); });
for (const n of ['59', '101']) test(`v2 scoring on ${n}: nothing changes`, () => { const before = rawMode();
    assert.strictEqual(lineOf(outOf('s1', `/alfred-code:mode:scoring on ${n}`)), '[mode] the level is a whole number from 60 to 100 - nothing changed'); assert.strictEqual(rawMode(), before); });
for (const n of ['60', '100']) test(`v2 scoring on ${n} is stored`, () => { outOf('s1', `/alfred-code:mode:scoring on ${n}`); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_LEVEL, n); });
test('v2 the level is stored canonical, a number past the range is refused', () => { outOf('s1', '/alfred-code:mode:scoring on 080'); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_LEVEL, '80');
    outOf('s1', '/alfred-code:mode:scoring on 0075'); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_LEVEL, '75');
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on 99999999999999999999')), /nothing changed$/); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_LEVEL, '75'); });
const ROUNDS_LINE = '[mode] the rounds are a whole number from 1 to 10 - nothing changed';
test('v2 scoring on 90 3: level and rounds stored, the line and the next prompt say both', () => { seedSkillCopy(); const m = outOf('s1', '/alfred-code:mode:scoring on 90 3');
    assert.deepStrictEqual(pick(modeOf().env, ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS']), { ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '90', ALFRED_CODE_SCORING_ROUNDS: '3' });
    assert.match(lineOf(m), /^\[mode\] alfred-code: scoring 90 rounds 3$/);
    assert.match(outOf('s9', 'hello').hookSpecificOutput.additionalContext, / alfred-code: scoring 90 rounds 3 \(env\) - /); });
for (const n of ['0', '11', '99999999999999999999']) test(`v2 scoring on 90 ${n}: the rounds line, nothing written`, () => { const before = rawMode();
    assert.strictEqual(lineOf(outOf('s1', `/alfred-code:mode:scoring on 90 ${n}`)), ROUNDS_LINE); assert.strictEqual(rawMode(), before); });
for (const n of ['1', '10']) test(`v2 scoring on 90 ${n} is stored`, () => { outOf('s1', `/alfred-code:mode:scoring on 90 ${n}`);
    assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_ROUNDS, n); });
test('v2 a level out of range is judged before the rounds, and nothing is written', () => { const before = rawMode();
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on 59 3')), /^\[mode\] the level is a whole number from 60 to 100/); assert.strictEqual(rawMode(), before); });
test('v2 the rounds are stored canonical: 03 is 3', () => { outOf('s1', '/alfred-code:mode:scoring on 90 03'); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_ROUNDS, '3'); });
test('v2 scoring on 90 keeps the stored rounds', () => { outOf('s1', '/alfred-code:mode:scoring on 90 5');
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on 90')), /^\[mode\] alfred-code: scoring 90 rounds 5$/); assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_ROUNDS, '5');
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on')), /^\[mode\] alfred-code: scoring 90 rounds 5$/); });
test('v2 scoring off 90 3: both stored and scoring off', () => { const m = outOf('s1', '/alfred-code:mode:scoring off 90 3');
    assert.deepStrictEqual(pick(modeOf().env, ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS']), { ALFRED_CODE_SCORING: '0', ALFRED_CODE_SCORING_LEVEL: '90', ALFRED_CODE_SCORING_ROUNDS: '3' });
    assert.match(lineOf(m), /^\[mode\] alfred-code: scoring off \(90 rounds 3 kept\)$/); });
// the extra line itself comes from guard-fresh-session-start.js (auto-mode.test.mts); this hook only switches nothing and says nothing
for (const text of ['scoring on 90 3 4', 'scoring on 90 x', 'scoring on x 3', 'auto-run on 3']) test(`v2 ${text} is extra: nothing written, no [mode] line from the scoring hook`, () => { const before = rawMode();
    assert.strictEqual(lineOf(outOf('s1', `/alfred-code:mode:${text}`)), ''); assert.strictEqual(rawMode(), before); });
test('v2 a new session reads the mode with no command typed in it', () => { outOf('s1', '/alfred-code:mode:scoring off'); assert.doesNotMatch(outOf('s9', 'hello').systemMessage || '', /scoring/);
    outOf('s1', '/alfred-code:mode:scoring on'); assert.match(outOf('s9', 'hello').systemMessage, /scoring \d+ rounds \d+/); });
test('v2 no switch file is written, and one left by v1 is not read', () => { outOf('s1', '/alfred-code:mode:scoring off'); assert.ok(!fs.existsSync(switchFileOf('s1')));
    outOf('s1', '/alfred-code:mode:scoring on'); fs.mkdirSync(path.dirname(switchFileOf('s3')), { recursive: true }); fs.writeFileSync(switchFileOf('s3'), 'off\n');
    assert.match(outOf('s3', 'hello').systemMessage, /scoring/); });
test('v2 scoring where the copy is absent: the not-available line, nothing written', () => { removeSkillCopy(); const before = rawMode();
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on 75')), /^\[mode\] scoring is not available here: /); assert.strictEqual(rawMode(), before); });
test('v2 a failed save says why', () => { putRawMode('{ bad'); assert.strictEqual(lineOf(outOf('s1', '/alfred-code:mode:scoring on')), '[mode] scoring could not be saved: the file is not valid JSON - nothing changed'); });
test('v2 the ON line: auto-compact for either cause, with the window when it is known', () => { putMode({ env: { ALFRED_CODE_AUTO_COMPACT: '1' }, modelSettings: { [MODEL]: { autoCompactWindow: 400000 } } });
    assert.match(outOf('s1', 'hello', {}, { transcript_path: transcriptFor(MODEL) }).systemMessage, /^Modes ON: .*auto-compact \(at 400k\)$/);
    putMode({ env: { ALFRED_CODE_AUTO_COMPACT: '1' } }); assert.match(outOf('s1', 'hello').systemMessage, /auto-compact$/); });

// the guard level (guard prompt classes, 2026-12-03): /alfred-code:mode:guard-level high|medium|low saves ALFRED_CODE_GUARD_LEVEL
const GUARD_LEVEL = '/alfred-code:mode:guard-level';
const GUARD_KEY = 'ALFRED_CODE_GUARD_LEVEL';
test('guard level: low and high write the key and say the [mode] line', () => {
    assert.strictEqual(lineOf(outOf('gl1', `${GUARD_LEVEL} low`)), '[mode] guard level is LOW');
    assert.strictEqual(modeOf().env[GUARD_KEY], 'low');
    assert.strictEqual(lineOf(outOf('gl1', `${GUARD_LEVEL} HIGH`)), '[mode] guard level is HIGH');
    assert.strictEqual(modeOf().env[GUARD_KEY], 'high');
});
test('guard level: medium removes the key, the default, and keeps the user\'s other env key', () => {
    putMode({ env: { [GUARD_KEY]: 'low', MY_KEY: 'keep' } });
    assert.strictEqual(lineOf(outOf('gl2', `${GUARD_LEVEL} medium`)), '[mode] guard level is MEDIUM');
    assert.deepStrictEqual(modeOf().env, { MY_KEY: 'keep' });
});
test('guard level: a word other than the three changes nothing', () => {
    putMode({ env: { [GUARD_KEY]: 'low' } });
    const before = rawMode();
    assert.strictEqual(lineOf(outOf('gl3', `${GUARD_LEVEL} loud`)), '[mode] the guard level is high, medium or low - nothing changed');
    assert.strictEqual(lineOf(outOf('gl3', `${GUARD_LEVEL} on`)), '[mode] the guard level is high, medium or low - nothing changed');
    assert.strictEqual(rawMode(), before);
});
test('guard level: the loader carries the saved key into a hook env', async () => {
    outOf('gl4', `${GUARD_LEVEL} low`);
    const env: Record<string, string | undefined> = { CLAUDE_PROJECT_DIR: ROOT };
    (await import('../stack/hooks/layout.mts')).applyVariables(ROOT, env);
    assert.strictEqual(env[GUARD_KEY], 'low');
});
test('guard level: the next prompt reads the saved level, and the Modes ON line lists it unless medium', () => {
    outOf('gl5', `${GUARD_LEVEL} low`);
    autoStamp('gl5');
    assert.match(msgOf('gl5', 'next', ON), /^Modes ON: auto-run, .*guard level low$/);
    assert.match(msgOf('gl5', 'next', OFF), /guard level low$/);
    outOf('gl5', `${GUARD_LEVEL} medium`);
    assert.doesNotMatch(msgOf('gl5', 'next', OFF), /guard level/);
});

// ---------------------------------------------------------------------------------------------
// the scoring end and stall (2026-12-13): `on 90 level 3` saves END and STALL, every line speaks the user's words
// ---------------------------------------------------------------------------------------------
const END_KEY = 'ALFRED_CODE_SCORING_END';
const STALL_KEY = 'ALFRED_CODE_SCORING_STALL';
const SCORING_KEYS = ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS', END_KEY, STALL_KEY];
const STALL_LINE = '[mode] the stall is a whole number from 1 to 10 - nothing changed';
test('end grammar: on 90 level 3 saves the end and the stall, and every line says level 3', () => {
    const m = outOf('n1', `${SCORING} on 90 level 3`);
    assert.deepStrictEqual(pick(modeOf().env, SCORING_KEYS), { ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '90', [END_KEY]: 'level', [STALL_KEY]: '3' });
    assert.strictEqual(lineOf(m), '[mode] alfred-code: scoring 90 level 3');
    assert.strictEqual(m.systemMessage, 'Modes ON: scoring 90 level 3');
    assert.match(m.hookSpecificOutput.additionalContext, / alfred-code: scoring 90 level 3 \(env\) - load mode-output-scoring before releasing a designer plan file; \/alfred-code:mode:scoring off stops it/);
    assert.match(outOf('n9', 'hello').hookSpecificOutput.additionalContext, / alfred-code: scoring 90 level 3 \(env\) - load /, 'a later session reads it with no command');
});
test('end grammar: on 90 level keeps the stored stall; a bare level keeps the end too; the level alone saves the level only', () => {
    outOf('n2', `${SCORING} on 90 level 4`);
    assert.strictEqual(lineOf(outOf('n2', `${SCORING} on 90 level`)), '[mode] alfred-code: scoring 90 level 4');
    assert.strictEqual(modeOf().env[STALL_KEY], '4');
    assert.strictEqual(lineOf(outOf('n2', `${SCORING} on 85`)), '[mode] alfred-code: scoring 85 level 4');
    assert.deepStrictEqual(pick(modeOf().env, [END_KEY, STALL_KEY]), { [END_KEY]: 'level', [STALL_KEY]: '4' });
    assert.strictEqual(lineOf(outOf('n2', `${SCORING} on`)), '[mode] alfred-code: scoring 85 level 4');
});
for (const typed of ['on 90 5', 'on 90 round 5', 'on 90 rounds 5', 'ON 90 ROUNDS 5']) test(`end grammar: ${typed} saves the end rounds and the run cap 5`, () => {
    outOf('n3', `${SCORING} on 90 level 3`);
    const m = outOf('n3', `${SCORING} ${typed}`);
    assert.deepStrictEqual(pick(modeOf().env, [END_KEY, 'ALFRED_CODE_SCORING_ROUNDS', STALL_KEY]), { [END_KEY]: 'rounds', ALFRED_CODE_SCORING_ROUNDS: '5', [STALL_KEY]: '3' }, 'the stall is kept for a later level');
    assert.strictEqual(lineOf(m), '[mode] alfred-code: scoring 90 rounds 5');
    assert.strictEqual(m.systemMessage, 'Modes ON: scoring 90 rounds 5');
});
for (const n of ['0', '11', '99999999999999999999']) test(`end grammar: on 90 level ${n} says the stall range and writes nothing`, () => {
    outOf('n4', `${SCORING} on 90 level 3`);
    const before = rawMode();
    assert.strictEqual(lineOf(outOf('n4', `${SCORING} on 90 level ${n}`)), STALL_LINE); assert.strictEqual(rawMode(), before);
});
test('end grammar: on level 90 (a stall over 10, no level typed) names the order on <level> level <stall> and writes nothing', () => {
    outOf('n4b', `${SCORING} on 90 level 3`);
    const before = rawMode();
    const order = '[mode] the stall is a whole number from 1 to 10 - to set the level, type on <level> level <stall> - nothing changed';
    assert.strictEqual(lineOf(outOf('n4b', `${SCORING} on level 90`)), order); assert.strictEqual(rawMode(), before);
    assert.strictEqual(lineOf(outOf('n4b', `${SCORING} on 90 level 11`)), STALL_LINE, 'a level typed: the plain stall line');
    assert.strictEqual(lineOf(outOf('n4b', `${SCORING} on level 0`)), STALL_LINE, 'a stall under 1 is no level mix-up');
    assert.strictEqual(lineOf(outOf('n4b', `${SCORING} on level 30`)), STALL_LINE, 'a number under 60 is no level');
    assert.strictEqual(lineOf(outOf('n4b', `${SCORING} off level 90`)), STALL_LINE, 'an off takes no level');
    assert.strictEqual(rawMode(), before);
});
test('end grammar: a rounds value out of range, and a level out of range, still change nothing', () => {
    outOf('n5', `${SCORING} on 90 level 3`);
    const before = rawMode();
    assert.strictEqual(lineOf(outOf('n5', `${SCORING} on 90 rounds 11`)), ROUNDS_LINE);
    assert.strictEqual(lineOf(outOf('n5', `${SCORING} on 59 level 3`)), '[mode] the level is a whole number from 60 to 100 - nothing changed');
    assert.strictEqual(rawMode(), before);
});
for (const text of ['on 90 rounds', 'on 90 round x', 'on 90 level x', 'on 90 sideways', 'on 90 level 3 4']) test(`end grammar: ${text} is extra - nothing written`, () => {
    outOf('n6', `${SCORING} on 90 level 3`);
    const before = rawMode();
    outOf('n6', `${SCORING} ${text}`); assert.strictEqual(rawMode(), before);
});
test('display: off keeps the words, the stacked line follows the end, and the ON line names auto-run', () => {
    assert.strictEqual(lineOf(outOf('n7', `${SCORING} off 90 level 3`)), '[mode] alfred-code: scoring off (90 level 3 kept)');
    assert.match(outOf('n7', 'hello').hookSpecificOutput.additionalContext, /^(?:(?!alfred-code: scoring)[\s\S])*$/, 'off: no ON line');
    assert.strictEqual(lineOf(outOf('n7', `${SCORING} on 90 rounds 4`)), '[mode] alfred-code: scoring 90 rounds 4');
    assert.match(lineOf(outOf('n7', `${SCORING} off`)), /^\[mode\] alfred-code: scoring off \(90 rounds 4 kept\)$/);
    assert.ok(prompt('n7', `${SCORING} off`).endsWith(' alfred-code: scoring off'));
    clearMode();
    assert.ok(prompt('n8', '/mode-output-scoring explain x', OFF).endsWith(" alfred-code: scoring 80 rounds 3 - stacked for this request - grade this request's output with mode-output-scoring before releasing it"));
    outOf('n8', `${SCORING} on 70 level 2`);
    assert.ok(prompt('n8', '/mode-output-scoring explain x').endsWith(" alfred-code: scoring 70 level 2 - stacked for this request - grade this request's output with mode-output-scoring before releasing it"));
    autoStamp('n8');
    assert.match(prompt('n8', 'next'), / alfred-code: scoring 70 level 2 \(env, auto-run\) - load mode-output-scoring before releasing a designer plan file;/);
    clearStamp();
});
test('display: the end and the stall read from the env and a garbage value reads the default', () => {
    assert.match(prompt('n10', 'x', { ...ON, [END_KEY]: 'level', [STALL_KEY]: '5' }), / alfred-code: scoring 80 level 5 \(env\) - /);
    assert.match(prompt('n10', 'x', { ...ON, [END_KEY]: 'level', [STALL_KEY]: 'x' }), / alfred-code: scoring 80 level 3 \(env\) - /);
    assert.match(prompt('n10', 'x', { ...ON, [END_KEY]: 'sideways' }), / alfred-code: scoring 80 rounds 3 \(env\) - /);
    assert.strictEqual(msgOf('n10', 'x', { ...ON, [END_KEY]: 'level' }), 'Modes ON: scoring 80 level 3');
});
test('status: the scorer field names the end and the stall only in level mode, so the default shape holds', () => {
    clearOverride();
    typed('sc2', `${SCORING} on`);
    assert.deepStrictEqual(statusRead('sc2').scorer, { on: true, level: 80, rounds: 3 });
    typed('sc2', `${SCORING} on 90 level 3`);
    assert.deepStrictEqual(statusRead('sc2').scorer, { on: true, level: 90, rounds: 3, end: 'level', stall: 3 });
    typed('sc2', `${SCORING} on 90 rounds 4`);
    assert.deepStrictEqual(statusRead('sc2').scorer, { on: true, level: 90, rounds: 4 });
});

// W3.2: the scoring floor is a ninth mode key, written by the typed line's last word `floor` (1) and cleared by any other on or off line (0).
test('v2 scoring on 90 floor: the floor is stored, the line and the next prompt name it, a plain on clears it', () => { seedSkillCopy();
    const m = outOf('s1', '/alfred-code:mode:scoring on 90 floor');
    assert.deepStrictEqual(pick(modeOf().env, ['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_FLOOR']), { ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '90', ALFRED_CODE_SCORING_FLOOR: '1' });
    assert.match(lineOf(m), /^\[mode\] alfred-code: scoring 90 rounds 3 floor$/);
    assert.match(outOf('s9', 'hello').hookSpecificOutput.additionalContext, / alfred-code: scoring 90 rounds 3 floor \(env\) - /);
    outOf('s1', '/alfred-code:mode:scoring on 90');
    assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_FLOOR, '0');
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on 90')), /^\[mode\] alfred-code: scoring 90 rounds 3$/);
    outOf('s1', '/alfred-code:mode:scoring on 90 floor'); outOf('s1', '/alfred-code:mode:scoring off');
    assert.strictEqual(modeOf().env.ALFRED_CODE_SCORING_FLOOR, '0', 'off clears it too'); });
test('v2 scoring on floor saves the floor with the level it already has', () => { seedSkillCopy(); outOf('s1', '/alfred-code:mode:scoring on 75');
    assert.match(lineOf(outOf('s1', '/alfred-code:mode:scoring on floor')), /^\[mode\] alfred-code: scoring 75 rounds 3 floor$/);
    assert.deepStrictEqual(pick(modeOf().env, ['ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_FLOOR']), { ALFRED_CODE_SCORING_LEVEL: '75', ALFRED_CODE_SCORING_FLOOR: '1' }); });
for (const text of ['scoring on 90 floor floor', 'scoring off floor', 'scoring on floor 90']) test(`v2 ${text} is extra: nothing written, no [mode] line from the scoring hook`, () => { const before = rawMode();
    assert.strictEqual(lineOf(outOf('s1', `/alfred-code:mode:${text}`)), ''); assert.strictEqual(rawMode(), before); });
