// compact-state suite, part 'idle-gap' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { SHELL, FILES, TMP, ledgerOf, project, usageRow, boundary, startText, ago, holdOf, reply, type Env, type Row, type Project } from './compact-state-fixture.mts';

test('compact-state: the prompt ending an idle gap past the clock hours is offered a fresh session once (C09, 5e550067)', () =>
{
    const log = fs.mkdtempSync(path.join(TMP, 'idle-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: log };
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const at = (row: Row, h: number) => ({ ...row, timestamp: ago(h) });
    // 5e550067: 19h02m idle, then a prompt at 289.9k over a 77.6k floor
    const rows = (h: number, carry: number = 289900) => [at(usageRow('f', { cache_creation_input_tokens: 77600 }), h + 1), at(usageRow('l', { cache_read_input_tokens: carry }), h)];
    const prompt = (p: Project, tp: string, extra: Row = {}, more: Env = {}) => p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next card', transcript_path: tp, ...extra }, { ...env, ...more });
    const p = project();
    const tp = p.transcript(rows(19));
    const r = prompt(p, tp);
    assert.strictEqual(r.status, 0);
    const text = startText(r);
    assert.match(text, /sat idle 19\.0h since its last reply/);
    assert.match(text, /This session carries ~290k tokens per message/);
    assert.match(text, /A fresh session restarts at ~78k, written new at 1\.25x/);
    assert.match(text, /this message has already re-written the context, so the choice is priced as from now/);
    assert.match(text, /Resume in a fresh session \(Recommended\)/);
    assert.strictEqual(prompt(p, tp).stdout, '', 'once per gap - the next prompt of the same gap is not offered again');
    const ledger = fs.readdirSync(log, { recursive: true }).filter((f) => String(f).endsWith('.jsonl')).map((f) => fs.readFileSync(path.join(log, String(f)), 'utf8')).join('')
        + (fs.existsSync(path.join(p.root, '.alfred', 'statistics', 'hook-blocks')) ? fs.readdirSync(path.join(p.root, '.alfred', 'statistics', 'hook-blocks')).map((f) => fs.readFileSync(path.join(p.root, '.alfred', 'statistics', 'hook-blocks', f), 'utf8')).join('') : '');
    assert.match(ledger, /"kind":"idle-gap-offer"/, 'one probe row records it');
    // an explicit hour count overrides the cache life (usage audit 2026-11-03 U16); these rows wrote no split
    const q = project();
    assert.strictEqual(prompt(q, q.transcript(rows(1.9)), {}, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }).stdout, '', 'under an explicit 2h: no offer');
    assert.match(prompt(q, q.transcript(rows(2.1)), {}, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }).stdout, /sat idle 2\.1h/, 'over it: the offer');
    const off = project();
    assert.strictEqual(prompt(off, off.transcript(rows(19)), {}, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }).stdout, '', '0 switches the route off');
    const w = project();
    assert.strictEqual(prompt(w, w.transcript(rows(19, 100000))).stdout, '', 'a carry mostly the cold floor is no offer');
    // the mode block's auto-compact (/alfred-code:mode:auto-compact on writes it into the checkout's settings.local.json
    // since 3.11.0, the per-session switch file gone): no fresh-session ask is made
    const sw = project();
    const modeFile = path.join(sw.root, '.claude', 'settings.local.json');
    fs.mkdirSync(path.dirname(modeFile), { recursive: true });
    fs.writeFileSync(modeFile, `${JSON.stringify({ env: { ALFRED_CODE_AUTO_COMPACT: '1' } }, null, 2)}\n`);
    assert.strictEqual(prompt(sw, sw.transcript(rows(19))).stdout, '', 'auto-compact on: no idle-gap offer');
    fs.writeFileSync(modeFile, `${JSON.stringify({ env: { ALFRED_CODE_AUTO_COMPACT: '0' } }, null, 2)}\n`);
    assert.match(prompt(sw, sw.transcript(rows(19))).stdout, /sat idle 19\.0h/, 'switched off again: the offer is back');
    const n = project();
    assert.strictEqual(prompt(n, n.transcript(rows(19)), { prompt: '<task-notification><task-id>b1</task-id></task-notification>' }).stdout, '', 'a harness notice is no return');
    const s = project();
    assert.strictEqual(prompt(s, s.transcript(rows(19)), { agent_id: 'seat-1' }).stdout, '', 'a seat has no user');
    const c = project();
    assert.strictEqual(prompt(c, c.transcript([...rows(19), boundary('auto', 300000)])).stdout, '', 'the context past a compaction is unknown');
    const u = project();
    assert.strictEqual(prompt(u, u.transcript(rows(19)), {}, { ALFRED_CODE_UNATTENDED: '1' }).stdout, '', 'nobody at the terminal: no offer');
    assert.strictEqual(project().run('garbage', env).status, 0, 'garbage stdin never blocks');
});
// Audit 2026-10-11 SD11: the injection was spent on the first prompt after the gap even when that prompt was a question
// answered from context, and the work prompt minutes later went unasked (5e550018: 98 messages at 238.6k-412.6k;
// 5e550009: 47 at 342k-390k). The gap leaves the compaction route's hold, marked idle: reads pass, the first change is held.
test('compact-state: the idle gap leaves a hold the first change meets, released as the compaction hold is (audit 2026-10-11 SD11)', () =>
{
    const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'idle-hold-')) };
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const rows = (carry = 289900) => [{ ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(20) }, { ...usageRow('l', { cache_read_input_tokens: carry }), timestamp: ago(19) }];
    const setup = (more: Env = {}, carry?: number) => {
        const p = project();
        const tp = p.transcript(rows(carry));
        const offer = p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'is the export done?', transcript_path: tp }, { ...env, ...more });
        const via = (hook: string, tool: string, input: Row) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp }, { ...env, ...more }, hook);
        return { p, tp, offer, via, edit: () => via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' }) };
    };
    const s = setup();
    assert.match(startText(s.offer), /sat idle 19\.0h/, 'the injection still goes out');
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'git status --short; git log --oneline -3 2>/dev/null' }).status, 0, 'a reading shell call answers a question unheld');
    assert.strictEqual(s.via(FILES, 'Read', { file_path: path.join(s.p.root, 'a.txt') }).status, 0, 'a read is never held');
    assert.strictEqual(s.p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'ok, go ahead and fix it', transcript_path: s.tp }, env).stdout, '', 'the work prompt is not injected again');
    const held = s.edit();
    assert.strictEqual(held.status, 'ask', '5e550018: the work prompt\'s first change is held');
    assert.match(held.stderr.replace(/\s+/g, ' '), /sat idle 19(?:\.0)?h before this turn and its prompt cache went cold; the turns since have re-written it, so the choice is priced as from now/);
    assert.match(held.stderr, /~290k tokens per message/);
    assert.match(held.stderr, /A fresh session restarts at ~78k, written new at 1\.25x/);
    assert.match(held.stderr.replace(/\s+/g, ' '), /or fewer messages than the payback, say so in one line - 'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages' - and retry/, 'AC-6: the idle hold names both exits');
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'echo x > a.txt' }).status, 0, 'the ask was the offer: the next change passes, whatever the user answered');
    assert.strictEqual(s.edit().status, 0);
    const a = setup();
    fs.appendFileSync(a.tp, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'Your questions have been answered: "Fresh?"="Continue here"' }] } }) + '\n');
    assert.strictEqual(a.edit().status, 0, 'an ask answered after the gap releases it');
    const t = setup();
    fs.appendFileSync(t.tp, JSON.stringify({ type: 'assistant', message: { id: 'z', content: [{ type: 'text', text: 'single short step: fix the typo' }] } }) + '\n');
    assert.strictEqual(t.edit().status, 0, 'the single-short-step line releases it');
    assert.strictEqual(setup({ ALFRED_CODE_UNATTENDED: '1' }).edit().status, 0, 'nobody at the terminal: no hold');
    assert.strictEqual(setup({}, 100000).edit().status, 0, 'a carry mostly the cold floor: no offer, no hold');
    assert.strictEqual(setup({ ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }).edit().status, 0, 'the route off: no hold');
    const c = project();
    const tc = c.transcript([...rows(), boundary('auto', 300000)]);
    c.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tc }, env);
    fs.appendFileSync(tc, JSON.stringify({ ...usageRow('b', { cache_read_input_tokens: 300000 }), timestamp: ago(19) }) + '\n');
    c.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next', transcript_path: tc }, env);
    assert.match(c.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(c.root, 'a.txt') }, transcript_path: tc }, env, FILES).stderr,
        /AUTO-COMPACTED/, 'a compaction hold already standing is kept');
});
// Audit 2026-10-20 C49, 5e550097: an ask posted at 01:09 and answered at 05:57 never reached the idle-gap offer - no
// typed prompt ended the gap - and 52 messages ran at 198-244k after the cache went cold. The answer arms the idle hold.
test('compact-state: an ask answered after a long gap leaves the idle hold for the first change (audit 2026-10-20 C49)', () =>
{
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const rows = (gapH: number, carry: number = 289900) => [
        { ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(gapH + 1) },
        { type: 'assistant', timestamp: ago(gapH), message: { id: 'q', model: 'claude-opus-5-5', usage: { cache_read_input_tokens: carry },
            content: [{ type: 'tool_use', id: 'toolu_ask1', name: 'AskUserQuestion', input: { questions: [{ question: 'Push now?' }] } }] } },
        { type: 'user', timestamp: ago(0.01), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_ask1',
            content: 'Your questions have been answered: "Push now?"="Push (Recommended)"' }] } },
    ];
    const setup = (gapH: number, more: Env = {}, carry?: number) => {
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'askgap-')), ...more };
        const p = project();
        const tp = p.transcript(rows(gapH, carry));
        const via = (hook: string, tool: string, input: Row) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp }, env, hook);
        return { p, tp, via, edit: () => via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' }) };
    };
    const s = setup(4.8);
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'git status --short' }).status, 0, 'a reading shell call passes - the hold stands');
    const held = s.via(SHELL, 'Bash', { command: 'git push origin develop' });
    assert.strictEqual(held.status, 'ask', 'the first change after the answer is held');
    assert.match(held.stderr.replace(/\s+/g, ' '), /last ask waited 4\.8h for its answer and its prompt cache went cold; the turns since have re-written it, so the choice is priced as from now/);
    assert.match(held.stderr, /~290k tokens per message/);
    assert.match(held.stderr, /A fresh session restarts at ~78k, written new at 1\.25x/);
    const ledger = fs.readFileSync(path.join(s.p.root, '.alfred', 'statistics', 'hook-blocks', `${s.p.sid}.jsonl`), 'utf8');
    assert.match(ledger, /"kind":"idle-gap-offer"[^\n]*"via":"ask-answer"/, 'one probe row says where it came from');
    fs.appendFileSync(s.tp, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'f2',
        content: 'Your questions have been answered: "Fresh?"="Continue here"' }] } }) + '\n');
    assert.strictEqual(s.edit().status, 0, 'the fresh-session ask answered releases it');
    assert.strictEqual(s.edit().status, 0, 'and the same long ask never arms it twice');
    assert.strictEqual(setup(1.9, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }).edit().status, 0, 'under an explicit 2h: no hold');
    assert.strictEqual(setup(2.1, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }).edit().status, 'ask', 'over it: held');
    assert.strictEqual(setup(4.8, { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }).edit().status, 0, '0 switches it off');
    assert.strictEqual(setup(4.8, { ALFRED_CODE_UNATTENDED: '1' }).edit().status, 0, 'nobody at the terminal: no hold');
    assert.strictEqual(setup(4.8, {}, 100000).edit().status, 0, 'a carry mostly the cold floor: no hold');
    const seat = setup(4.8);
    assert.strictEqual(seat.p.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {}, transcript_path: seat.tp, agent_id: 'seat-1' },
        { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'askgap-')) }).status, 0, 'a seat is never held');
});
// Usage audit 2026-11-03 U15-1: the user answered the long-gap ask, then typed a new prompt - they are back, and the prompt
// route judges that prompt's own gap - yet the ask's hold still denied the first change after it.
test('U15-1: a typed prompt after the gap answer releases the idle hold', () =>
{
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const rows = [
        { ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(5.8) },
        { type: 'assistant', timestamp: ago(4.8), message: { id: 'q', model: 'claude-opus-5-5', usage: { cache_read_input_tokens: 289900 },
            content: [{ type: 'tool_use', id: 'toolu_ask9', name: 'AskUserQuestion', input: { questions: [{ question: 'Push now?' }] } }] } },
        { type: 'user', timestamp: ago(0.01), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_ask9',
            content: 'Your questions have been answered: "Push now?"="Push (Recommended)"' }] } },
    ];
    const setup = () => {
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'askgap-typed-')) };
        const p = project();
        const tp = p.transcript(rows);
        const via = (hook: string, tool: string, input: Row) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp }, env, hook);
        const user = (content: unknown) => fs.appendFileSync(tp, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content } }) + '\n');
        return { p, tp, via, user, edit: () => via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' }) };
    };
    const s = setup();
    assert.strictEqual(s.via(SHELL, 'Bash', { command: 'git status --short' }).status, 0, 'a reading call arms the hold and passes');
    s.user('go on and push it');
    assert.strictEqual(s.edit().status, 0, 'the typed prompt released it');
    const ledger = fs.readFileSync(path.join(s.p.root, '.alfred', 'statistics', 'hook-blocks', `${s.p.sid}.jsonl`), 'utf8');
    assert.match(ledger, /"kind":"idle-hold"[^\n]*"outcome":"typed-after-answer"/, 'one release row names why');
    const n = setup();
    assert.strictEqual(n.via(SHELL, 'Bash', { command: 'git status --short' }).status, 0);
    n.user('<task-notification><task-id>b1</task-id><status>completed</status></task-notification>');
    n.user([{ type: 'text', text: 'Stop hook feedback: held' }]);
    assert.strictEqual(n.edit().status, 'ask', 'a harness notice or a Stop hook feedback row is no typed prompt: still held');
    const b = setup();
    b.user('push it now');
    assert.strictEqual(b.edit().status, 0, 'typed before the first call after the answer: the arm and the release in one call');
});
// Usage audit 2026-11-03 U16: the idle offer waited the knob's seeded 2h, past the cache life on every route - a
// subscription's main conversation caches for 1h, an API key's for 5m (code.claude.com/docs/en/prompt-caching) - so the
// gap's first message had paid the cold re-write long before anyone was asked. The wait now follows the cache life the
// last main-conversation reply wrote; no split is the fallback, one hour; an explicit hour count still overrides.
test('compact-state: the idle wait follows the cache life the last reply wrote (usage audit 2026-11-03 U16)', () =>
{
    const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
    const life = (ttl?: string | null, carry: number = 289900) => ({ cache_read_input_tokens: carry, cache_creation_input_tokens: 400,
        ...(ttl ? { cache_creation: { ephemeral_1h_input_tokens: ttl === '1h' ? 400 : 0, ephemeral_5m_input_tokens: ttl === '5m' ? 400 : 0 } } : {}) });
    const reply = (gapMin: number, ttl?: string | null, extra: unknown[] = []) => [{ ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(gapMin + 30) },
        { ...usageRow('l', life(ttl)), timestamp: ago(gapMin) }, ...extra];
    const offered = (rows: unknown[], more: Env = {}) =>
    {
        const p = project();
        const r = p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next card', transcript_path: p.transcript(rows) },
            { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'wait-')), ...more });
        assert.strictEqual(r.status, 0, r.stderr);
        return r.stdout ? startText(r) : '';
    };
    assert.strictEqual(offered(reply(4, '5m')), '', '5m cache, 4 minutes idle: still warm, no offer');
    assert.match(offered(reply(6, '5m')), /sat idle 6 min since its last reply/, '5m cache, 6 minutes idle: the offer');
    assert.strictEqual(offered(reply(59, '1h')), '', '1h cache, 59 minutes: no offer');
    assert.match(offered(reply(61, '1h')), /sat idle 1\.0h since its last reply/, '1h cache, 61 minutes: the offer');
    assert.strictEqual(offered(reply(54, null)), '', 'no split: the one-hour fallback - 54 minutes, no offer');
    assert.match(offered(reply(66, null)), /sat idle 1\.1h/, 'no split: 66 minutes, the offer');
    const zero = [{ ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(90) },
        { ...usageRow('l', { cache_read_input_tokens: 289900, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } }), timestamp: ago(30) }];
    assert.strictEqual(offered(zero), '', 'both splits zero: the fallback - 30 minutes, no offer');
    assert.strictEqual(offered(reply(114, '5m'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }), '', 'an explicit 2 overrides a 5m cache: 1.9h, no offer');
    assert.match(offered(reply(126, '5m'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }), /sat idle 2\.1h/, 'and 2.1h offers');
    assert.strictEqual(offered(reply(600, '1h'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }), '', '0 is still off');
    assert.match(offered(reply(6, '5m'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'garbage' }), /sat idle 6 min/, 'a garbage value follows the cache');
    assert.match(offered(reply(6, '5m'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'cache' }), /sat idle 6 min/, 'the seed word follows it too');
    // a seat's row in the main transcript is no main-conversation reply: its 1-minute-old row neither resets the gap
    // nor sets the life
    const seatRow = { ...usageRow('s', life('1h')), isSidechain: true, timestamp: ago(1) };
    assert.match(offered(reply(6, '5m', [seatRow])), /sat idle 6 min/, 'a sidechain row is skipped');
    // garbage lines among the rows are skipped, never thrown on
    const p = project();
    const tp = path.join(p.root, 'transcript.jsonl');
    fs.writeFileSync(tp, ['{"cut', JSON.stringify(reply(6, '5m')[0]), 'not json', JSON.stringify(reply(6, '5m')[1]), '[1,2]', 'null'].join('\n') + '\n');
    const g = p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next card', transcript_path: tp }, { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'wait-')) });
    assert.match(startText(g), /sat idle 6 min/, 'garbage lines are skipped');
    const ledger = fs.readFileSync(path.join(p.root, '.alfred', 'statistics', 'hook-blocks', `${p.sid}.jsonl`), 'utf8');
    assert.match(ledger, /"kind":"idle-gap-offer"[^\n]*"wait":"cache"[^\n]*"waitMin":5/, 'the probe row says which wait it took');

    // the ask-gap arm waits the life the ask's own reply wrote
    const askRows = (gapMin: number, ttl: string | null): Row[] => [
        { ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(gapMin + 60) },
        { type: 'assistant', timestamp: ago(gapMin + 1), message: { id: 'q', model: 'claude-opus-5-5', usage: life(ttl),
            content: [{ type: 'tool_use', id: 'toolu_ask1', name: 'AskUserQuestion', input: { questions: [{ question: 'Push now?' }] } }] } },
        { type: 'user', timestamp: ago(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_ask1',
            content: 'Your questions have been answered: "Push now?"="Push (Recommended)"' }] } },
    ];
    const edit = (rows: unknown[], more: Env = {}) =>
    {
        const q = project();
        const tq = q.transcript(rows);
        return q.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(q.root, 'a.txt'), old_string: 'a', new_string: 'b' }, transcript_path: tq },
            { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'wait-ask-')), ...more }, FILES);
    };
    assert.strictEqual(edit(askRows(4, '5m')).status, 0, 'a 5m ask answered in 4 minutes: no hold');
    const held = edit(askRows(6, '5m'));
    assert.strictEqual(held.status, 'ask', 'answered in 6 minutes: held');
    assert.match(held.stderr.replace(/\s+/g, ' '), /last ask waited 6 min for its answer/);
    assert.strictEqual(edit(askRows(59, '1h')).status, 0, 'a 1h ask answered in 59 minutes: no hold');
    assert.strictEqual(edit(askRows(61, '1h')).status, 'ask', 'in 61 minutes: held');
    assert.strictEqual(edit(askRows(54, null)).status, 0, 'no split: the one-hour fallback');
    assert.strictEqual(edit(askRows(66, null)).status, 'ask', 'past it: held');
    assert.strictEqual(edit(askRows(6, '5m'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '2' }).status, 0, 'an explicit 2 overrides the cache');
    assert.strictEqual(edit(askRows(600, '1h'), { ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: '0' }).status, 0, '0 is off');
    // Claude Code's idle compaction (the one-hour cache only) between the ask and its answer: the context past it is unknown, no hold
    const compacted = askRows(66, '1h');
    compacted.splice(2, 0, { ...boundary('auto', 290000), timestamp: ago(5) });
    assert.strictEqual(edit(compacted).status, 0, 'an idle compaction inside the gap leaves no hold');
});
// Review fix pass, run B (M4): since U16 the idle wait follows the cache - 5 minutes on an API key - and the two idle
// routes kept no decline. A fresh-session ask answered 'Continue here' past the wait read as a NEW slow ask: the next
// changing call armed the hold again and was denied at once, and the next prompt past the wait offered again, at the
// carry the user had just declined. Now a fresh-session ask never arms the ask route, and both idle routes wait for the
// carry to grow REOFFER_GROWTH (1.5x) past the newest answered fresh-session ask, as the Stop and tick routes do.
test('compact-state: a declined fresh-session ask is not re-offered by the idle routes until the carry grows 1.5x (review fix M4)', () =>
{
    const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
    const life5m = (carry: number) => ({ cache_read_input_tokens: carry, cache_creation_input_tokens: 400,
        cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 400 } });
    const floorRow = () => ({ ...usageRow('f', { cache_creation_input_tokens: 77600 }), timestamp: ago(240) });
    const reply = (id: string, carry: number, min: number) => ({ ...usageRow(id, life5m(carry)), timestamp: ago(min) });
    const FRESH = { questions: [{ question: 'This session carries ~290k tokens per message. Resume in a fresh session, or continue here?', header: 'Session',
        multiSelect: false, options: [{ label: 'Resume in a fresh session (Recommended)', description: 'restarts at ~78k' }, { label: 'Continue here', description: 'keeps the carry' }] }] };
    const PUSH = { questions: [{ question: 'Push now?', header: 'Push', multiSelect: false, options: [{ label: 'Push (Recommended)', description: 'x' }, { label: 'Hold', description: 'y' }] }] };
    const ask = (id: string, input: Row, carry: number, min: number) => ({ type: 'assistant', timestamp: ago(min), message: { id: `m-${id}`, model: 'claude-opus-5-5', usage: life5m(carry),
        content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input }] } });
    const answer = (id: string, pick: string, min: number) => ({ type: 'user', timestamp: ago(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id,
        content: `Your questions have been answered: ${pick}` }] } });
    const declined = (carry = 290000) => [floorRow(), reply('r0', carry - 1000, 40), ask('toolu_fresh1', FRESH, carry, 30), answer('toolu_fresh1', '"Resume?"="Continue here"', 23)];
    const world = (rows: unknown[], more: Env = {}) =>
    {
        const p = project();
        const tp = p.transcript(rows);
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'decline-')), ...more };
        const via = (hook: string, tool: string, input: Row) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp }, env, hook);
        const edit = () => via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' });
        const prompt = () => { const r = p.run({ hook_event_name: 'UserPromptSubmit', prompt: 'next card', transcript_path: tp }, env); assert.strictEqual(r.status, 0, r.stderr); return r.stdout ? startText(r) : ''; };
        const add = (...more: unknown[]) => fs.appendFileSync(tp, more.map((r) => JSON.stringify(r)).join('\n') + '\n');
        const ledger = () => ledgerOf(p);
        return { p, tp, env, via, edit, prompt, add, ledger, hold: holdOf({ tmpdir: env.ALFRED_CODE_HOOK_LOG_DIR }, tp) };
    };

    // THE DECLINE LOOP: the fresh-session ask, answered 'Continue here' 7 minutes on (past the 5-minute wait), is no new
    // slow ask - the next change goes through and no hold is left.
    const d = world(declined());
    assert.strictEqual(d.edit().status, 0, 'the change after a slow decline is not held');
    assert.ok(!fs.existsSync(d.hold), 'no hold was armed');
    assert.strictEqual(d.edit().status, 0, 'nor on the call after it');
    assert.doesNotMatch(d.ledger(), /"kind":"idle-gap-offer"/, 'no ask-route offer row');
    // the next prompt past the 5-minute wait, at about the carry just declined: no offer
    d.add(reply('r1', 291000, 7));
    assert.strictEqual(d.prompt(), '', 'a 7-minute gap at the declined carry is not offered again');
    // the same gap with no decline before it IS offered - the 5-minute cache's own wait, unchanged
    const plain = world([floorRow(), reply('r1', 291000, 7)]);
    assert.match(plain.prompt(), /sat idle 7 min since its last reply/, 'no decline: the 5-minute wait offers');

    // The reviewer's chain: a slow ordinary ask arms the hold, the model puts the fresh-session choice, the user takes
    // longer than the wait to decline it - the change after it passes, and every call after that too.
    const c = world([floorRow(), reply('r0', 289000, 40), ask('toolu_push', PUSH, 290000, 30), answer('toolu_push', '"Push now?"="Push (Recommended)"', 23)]);
    assert.strictEqual(c.edit().status, 'ask', 'the slow ordinary ask holds the first change');
    c.add(ask('toolu_fresh1', FRESH, 290500, 22), answer('toolu_fresh1', '"Resume?"="Continue here"', 15));
    assert.strictEqual(c.edit().status, 0, 'the declined choice releases it');
    assert.strictEqual(c.edit().status, 0, 'and no new hold comes from the slow decline');
    assert.strictEqual(c.via(SHELL, 'Bash', { command: 'echo y > b.txt' }).status, 0, 'a writing shell call passes too');
    assert.ok(!fs.existsSync(c.hold), 'no hold left standing');

    // GROWTH: a later slow ordinary ask under 1.5x the declined carry arms nothing; past it, one hold.
    const under = world([...declined(), reply('r1', 400000, 12), ask('toolu_push', PUSH, 420000, 10), answer('toolu_push', '"Push now?"="Hold"', 3)]);
    assert.strictEqual(under.edit().status, 0, '420k is under 1.5x the 290k declined: no hold');
    assert.doesNotMatch(under.ledger(), /"kind":"idle-gap-offer"/);
    const over = world([...declined(), reply('r1', 430000, 12), ask('toolu_push', PUSH, 440000, 10), answer('toolu_push', '"Push now?"="Hold"', 3)]);
    const held = over.edit();
    assert.strictEqual(held.status, 'ask', '440k is past 1.5x the 290k declined: held');
    assert.match(held.stderr.replace(/\s+/g, ' '), /last ask waited 7 min for its answer/);
    assert.match(over.ledger(), /"kind":"idle-gap-offer"[^\n]*"via":"ask-answer"/, 'one offer row');
    over.add(answer('toolu_x', '"Fresh?"="Continue here"', 1));
    assert.strictEqual(over.edit().status, 0, 'an answer releases it');
    assert.strictEqual(over.edit().status, 0, 'and the same ask never arms it twice');
    // the exact step: each usage row carries 400 written tokens beside its read, so the declined carry is 290,400 and the
    // step 435,600 - one under is no hold, at it is held
    const at = (ctx: number) => world([...declined(), reply('r1', ctx - 1400, 12), ask('toolu_push', PUSH, ctx - 400, 10), answer('toolu_push', '"Push now?"="Hold"', 3)]).edit().status;
    assert.strictEqual(at(435599), 0, 'one under the step: no hold');
    assert.strictEqual(at(435600), 'ask', 'at the step: held');
    // the prompt route: under 1.5x no offer, past it one offer, once per gap
    const pu = world([...declined(), reply('r1', 420000, 7)]);
    assert.strictEqual(pu.prompt(), '', '420k at the prompt: no offer');
    assert.ok(!fs.existsSync(pu.hold), 'and no hold');
    const po = world([...declined(), reply('r1', 440000, 7)]);
    const offer = po.prompt();
    assert.match(offer, /sat idle 7 min since its last reply/, '440k at the prompt: the offer');
    assert.match(offer, /This session carries ~440k tokens per message/);
    assert.strictEqual(po.prompt(), '', 'once per gap');
    assert.ok(fs.existsSync(po.hold), 'the offer leaves the idle hold');
    // a second decline, at 441k, moves the step to the newest answer: 600k waits, 670k is offered
    const twice = (carry: number) => [floorRow(), reply('r0', 289000, 120), ask('toolu_fresh1', FRESH, 290000, 110), answer('toolu_fresh1', '"Resume?"="Continue here"', 103),
        reply('r1', 440000, 60), ask('toolu_fresh2', FRESH, 441000, 50), answer('toolu_fresh2', '"Resume?"="Continue here"', 43), reply('r2', carry, 7)];
    assert.strictEqual(world(twice(600000)).prompt(), '', '600k is under 1.5x the 441k declined second: no offer');
    assert.match(world(twice(670000)).prompt(), /~670k tokens per message/, '670k is past it: the offer');

    // A fresh-session ask answered past the wait arms nothing even with no earlier decline - the user just chose.
    const first = world([floorRow(), reply('r0', 289000, 40), ask('toolu_fresh1', FRESH, 290000, 30), answer('toolu_fresh1', '"Resume?"="Continue here"', 23)]);
    assert.strictEqual(first.edit().status, 0, 'a slow fresh-session answer is no slow ask');

    // UNATTENDED, unchanged: a slow ordinary ask with no decline writes the unattended row and holds nothing; a prompt past
    // the wait injects nothing and writes its row.
    const u = world([floorRow(), reply('r0', 289000, 40), ask('toolu_push', PUSH, 290000, 30), answer('toolu_push', '"Push now?"="Push (Recommended)"', 23)], { ALFRED_CODE_UNATTENDED: '1' });
    assert.strictEqual(u.edit().status, 0, 'nobody at the terminal: no hold');
    assert.match(u.ledger(), /"mode":"unattended"[^\n]*"kind":"idle-gap-offer"/, 'the unattended row is written');
    const up = world([floorRow(), reply('r1', 291000, 7)], { ALFRED_CODE_UNATTENDED: '1' });
    assert.strictEqual(up.prompt(), '', 'nobody at the terminal: no injection');
    assert.match(up.ledger(), /"mode":"unattended"[^\n]*"kind":"idle-gap-offer"/);
});
