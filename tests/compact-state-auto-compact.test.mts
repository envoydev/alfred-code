// compact-state suite, part 'auto-compact' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHELL, FILES, TMP, WINDOW_ACCOUNT, project, usageRow, boundary, startText, ago, engine, settle, pointsOf, point, type Row, type Project } from './compact-state-fixture.mts';

test('compact-state: an automatic compaction records its context, and the trigger is held under it (C08)', async () =>
{
    const p = project();
    const fresh = await import('../stack/hooks/fresh-session.mts');
    // timed rows, as every real transcript's: a row with no time is an unknown gap, held for the settle pass (R133)
    const t = (ms: number) => new Date(Date.now() - ms).toISOString();
    const tp = p.transcript([{ ...usageRow('f', { cache_creation_input_tokens: 90000 }), timestamp: t(5000) }, { ...usageRow('a', { cache_read_input_tokens: 316849 }), timestamp: t(2000) }]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: tp });
    assert.ok(!fs.existsSync(path.join(p.sessions, 'compact-points.json')), 'a /compact the user typed is no ceiling reached');
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    fs.appendFileSync(tp, JSON.stringify({ ...boundary('auto', 317321), timestamp: t(0) }) + '\n');   // the harness writes the boundary after PreCompact
    p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp });
    const rows = pointsOf(p);
    assert.deepStrictEqual(rows.map((r) => [r.model, r.tokens]), [['claude-opus-5-5', 316849], ['claude-opus-5-5', 317321]]);
    assert.doesNotMatch(fs.readFileSync(p.state, 'utf8'), /compact-points/, 'the record is no flow stamp');
    // the engine reads it: the 1M tier's 400k trigger is held at 90% of the lowest point, 285,164 (requires the model
    // row - claude-opus-5-5 is 1M in model-windows.json)
    const saved = { ...process.env };
    try
    {
        process.env.CLAUDE_PROJECT_DIR = p.root;
        process.env.CLAUDE_CONFIG_DIR = WINDOW_ACCOUNT;
        delete process.env.ALFRED_CODE_CONTEXT_WINDOW_FOR_1M;
        delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        delete process.env.CLAUDE_CODE_AUTOCOMPACT_WINDOW;
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 285164);
        fs.writeFileSync(path.join(p.sessions, 'compact-points.json'), JSON.stringify([{ at: new Date().toISOString(), model: 'claude-sonnet-5', tokens: 120000 }]));
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 400000, "another model's point is not this model's");
        fs.writeFileSync(path.join(p.sessions, 'compact-points.json'), '{not json');
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 400000, 'a garbage record reads as none');
        // the documented auto-compact window lowers the window it is judged in, never the tier: the tier is the model's own
        // window (1M), so its 400k trigger stands inside a 500k window, and inside the 400k one the installer seeds from that
        // same trigger it is held at 90% of it - never the DEFAULT 300k a lowered window used to pick (2026-10-14)
        process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '500000';
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.knownWindow(), 500000);
        assert.strictEqual(fresh.ctxThreshold(), 400000);
        process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '400000';
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 360000);
        delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        const set = (file: string, json: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(json)); };
        set(path.join(p.root, '.claude', 'settings.json'), { modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 200000 } }, autoCompactWindow: 600000 });
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.knownWindow(), 200000, "a model's own entry wins over the file's top-level key");
        set(path.join(p.root, '.claude', 'settings.json'), { autoCompactWindow: 'auto' });
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.knownWindow(), 1000000, "'auto' is no window");
        // audit HK03: the USER file's top-level key is 'Scope: Any file' with no model limit (settings-reference) - it
        // lowers an Opus 5.5 window like any other file's
        set(path.join(WINDOW_ACCOUNT, 'settings.json'), { autoCompactWindow: 500000 });
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.knownWindow(), 500000, "the USER file's top-level key reaches Opus 5.5");
        set(path.join(WINDOW_ACCOUNT, 'settings.json'), {});
    }
    finally { process.env = saved; }
});
// Audit 2026-10-20 C10 (5e550082, 5e550104, 5e550103): a 350k window in settings.local.json had no effect - three sessions
// compacted at 466.8k-469.7k - while the asks quoted 350k. Once this project's own compactions show it, the key is no
// window, and the start hook says so once.
test('compact-state: a configured auto-compact window the compactions show was not honoured stops being quoted (audit 2026-10-20 C10)', async () =>
{
    const fresh = await import('../stack/hooks/fresh-session.mts');
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const local = (p: Project, mtimeHoursAgo: number) => {
        const f = path.join(p.root, '.claude', 'settings.local.json');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, JSON.stringify({ modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 350000 } } }));
        const t = new Date(Date.now() - mtimeHoursAgo * 3600000);
        fs.utimesSync(f, t, t);
    };
    const rows = (startedH: number, pre: number) => [{ ...usageRow('f', { cache_creation_input_tokens: 80000 }), timestamp: ago(startedH) },
        { ...usageRow('a', { cache_read_input_tokens: pre - 300 }), timestamp: ago(0.1) }, { ...boundary('auto', pre), timestamp: ago(0.02) }];
    const engine = (p: Project, tp: string, sid: string) => { fresh.use({ transcript_path: tp, cwd: p.root, session_id: sid }); return fresh; };
    const saved = { ...process.env };
    try
    {
        process.env.CLAUDE_CONFIG_DIR = WINDOW_ACCOUNT;
        delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        delete process.env.CLAUDE_CODE_AUTOCOMPACT_WINDOW;
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'acw-')) };
        // the key written 2h ago, a session started 1h ago compacts at 466.8k: not honoured
        const p = project();
        local(p, 2);
        const tp = p.transcript(rows(1, 466800));
        process.env.CLAUDE_PROJECT_DIR = p.root;
        assert.strictEqual(engine(p, tp, p.sid).autoCompactWindow(), 350000, 'before any compaction the key is the window');
        const start = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env));
        assert.match(start, /The 350k autoCompactWindow in \.claude\/settings\.local\.json was not honoured: this project compacted at ~467k/);
        assert.match(start, /`\/autocompact <value>` saves a window for this model in the user settings/);
        const point = pointsOf(p).at(-1);
        assert.ok(point && Date.parse(String(point.started)) <= Date.now() - 0.9 * 3600000, 'the point records when its session started');
        assert.strictEqual(engine(p, tp, p.sid).autoCompactWindow(), null, 'the key is no window now');
        assert.strictEqual(fresh.knownWindow(), 1000000, 'the model\'s own window stands');
        assert.doesNotMatch(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env)), /not honoured/, 'said once per session');
        // a NEW session of the same project reads the recorded point: its banner quotes no 350k window, and says why once
        const tp2 = path.join(p.root, 'second.jsonl');
        fs.writeFileSync(tp2, [{ ...usageRow('g', { cache_creation_input_tokens: 80000 }), timestamp: ago(0.2) }].map((r) => JSON.stringify(r)).join('\n') + '\n');
        const banner = () => p.run({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'task-solve', command_args: 'fix it',
            prompt: '/task-solve fix it', transcript_path: tp2, session_id: 'second' }, env).stdout;
        const first = banner();
        assert.match(first, /was not honoured: this project compacted at ~467k/);
        assert.doesNotMatch(first, /350k auto-compact window/, 'the banner never quotes the key as the window');
        assert.doesNotMatch(banner(), /not honoured/, 'once per session');
        // boundary: a compaction within 5% of the window is the window honoured
        const b = project();
        local(b, 2);
        const tb = b.transcript(rows(1, 367000));
        process.env.CLAUDE_PROJECT_DIR = b.root;
        assert.doesNotMatch(b.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tb }, env).stdout, /not honoured/);
        assert.strictEqual(engine(b, tb, b.sid).autoCompactWindow(), 350000, '367k under a 350k window is within the slack');
        // a key written AFTER the session started (mid-session) proves nothing about the key: Claude Code reads it at start
        const m = project();
        local(m, 0.5);
        const tm = m.transcript(rows(1, 466800));
        process.env.CLAUDE_PROJECT_DIR = m.root;
        assert.doesNotMatch(m.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tm }, env).stdout, /not honoured/);
        assert.strictEqual(engine(m, tm, m.sid).autoCompactWindow(), 350000);
        // audit 2026-10-20 (hooks minor list): a USER-scope file is named `~/`-relative with `/`, never its whole path
        const u = project();
        const home = fs.mkdtempSync(path.join(TMP, 'home-'));
        const userFile = path.join(home, '.claude', 'settings.json');
        fs.mkdirSync(path.dirname(userFile), { recursive: true });
        fs.writeFileSync(userFile, JSON.stringify({ autoCompactWindow: 350000 }));
        const two = new Date(Date.now() - 2 * 3600000);
        fs.utimesSync(userFile, two, two);
        const tu = u.transcript(rows(1, 466800));
        const userEnv = { ...env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'acw-u-')) };
        const said = startText(u.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tu }, userEnv));
        assert.match(said, /The 350k autoCompactWindow in ~\/\.claude\/settings\.json was not honoured/);
        assert.ok(!said.includes(home), 'the home folder\'s own name is never printed');
    }
    finally { process.env = saved; }
});
// Usage audit 2026-11-19 (5e550105): a session a /clear started 21 s after the window was saved compacted at 967.6k of a 400k
// window - it ran in the launch that had read the window before the save. Its compaction never marks the key not honoured;
// the same compaction in a session launched after the save still does.
test('compact-state: a /clear-started session after the save proves nothing about the window; a launch after the save does', async () =>
{
    const fresh = await import('../stack/hooks/fresh-session.mts');
    const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
    const saved = { ...process.env };
    try
    {
        process.env.CLAUDE_CONFIG_DIR = WINDOW_ACCOUNT;
        delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        delete process.env.CLAUDE_CODE_AUTOCOMPACT_WINDOW;
        const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'acw-clear-')) };
        const compacted = (clear: boolean) =>
        {
            const p = project();
            const file = path.join(p.root, '.claude', 'settings.local.json');
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 400000 } } }));
            const twoHours = new Date(Date.now() - 2 * 3600000);
            fs.utimesSync(file, twoHours, twoHours);
            const head = clear ? [{ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>' }, timestamp: ago(1) }] : [];
            const tp = p.transcript([...head, { ...usageRow('f', { cache_creation_input_tokens: 80000 }), timestamp: ago(1) },
                { ...usageRow('a', { cache_read_input_tokens: 967300 }), timestamp: ago(0.1) }, { ...boundary('auto', 967600), timestamp: ago(0.02) }]);
            process.env.CLAUDE_PROJECT_DIR = p.root;
            const out = p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env).stdout;
            const point = pointsOf(p).at(-1);
            assert.ok(point, 'the compaction recorded a point');
            fresh.use({ transcript_path: tp, cwd: p.root, session_id: p.sid });
            return { out, point, window: fresh.autoCompactWindow(), p, tp };
        };
        const cleared = compacted(true);
        assert.doesNotMatch(cleared.out, /not honoured/, 'a /clear-started session read its launch\'s window');
        assert.strictEqual(cleared.point.cleared, true, 'the point records that a /clear started its session');
        assert.strictEqual(cleared.window, 400000, 'the key is still the window');
        const launched = compacted(false);
        assert.match(launched.out, /The 400k autoCompactWindow in \.claude\/settings\.local\.json was not honoured: this project compacted at ~968k/);
        assert.strictEqual(launched.point.cleared, false, 'a launched session records cleared: false');
        assert.strictEqual(launched.window, null, 'a launch after the save that compacts past the window still marks it');
        // A point written before 928a174a has no `cleared`: it cannot tell a launch from a /clear, so it never marks the key
        // (the usage audit's C1a residual, closed 2026-11-19).
        const legacy = compacted(false);
        const file = path.join(legacy.p.sessions, 'compact-points.json');
        fs.writeFileSync(file, JSON.stringify(pointsOf(legacy.p).map(({ cleared, ...row }) => row)));
        const reread = await import(pathToFileURL(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'fresh-session.mts')).href + '?fresh=' + Date.now()) as typeof import('../stack/hooks/fresh-session.mts');
        reread.use({ transcript_path: legacy.tp, cwd: legacy.p.root, session_id: legacy.p.sid });
        assert.strictEqual(reread.autoCompactWindow(), 400000, 'a legacy point with no cleared field leaves the key the window');
    }
    finally { process.env = saved; }
});
test('compact-state: the first change after an automatic compaction is held once, with both numbers (C09)', () =>
{
    const log = fs.mkdtempSync(path.join(TMP, 'hold-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: log };
    const rows = [usageRow('f', { cache_creation_input_tokens: 40000 }), usageRow('a', { cache_read_input_tokens: 316000 }), boundary('auto', 317000),
        { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary ... Continue the conversation from where it left off without asking the user any further questions.' } }];
    const after = (tp: string, row: unknown) => fs.appendFileSync(tp, JSON.stringify(row) + '\n');
    const call = (p: Project, tp: string, tool: string, extra: Row = {}) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {}, transcript_path: tp, ...extra }, env).status;
    const p = project();
    const tp = p.transcript(rows);
    const started = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env));
    assert.match(started, /without asking the user any further questions' - that is the harness's default line, and this hook supersedes it/);
    assert.match(started, /when a fresh session would pay back with the cache warm/, 'the start states the cache-aware verdict');
    assert.doesNotMatch(started, /recover a real share/, 'and no longer the 40% rule');
    // audit 2026-10-20 C12, 5e550027: before any post-compaction reading, a shell call that writes nothing passes
    assert.strictEqual(call(p, tp, 'Bash', { tool_input: { command: 'cat .alfred/docs/flow/COMPACT-STATE' } }), 0, 'a reading shell call passes');
    after(tp, usageRow('b', { cache_read_input_tokens: 120000 }));
    assert.strictEqual(call(p, tp, 'Read'), 0, 'a read is never held');
    assert.strictEqual(call(p, tp, 'Edit', { agent_id: 'seat-1' }), 0, "a seat's call is the parent's work in flight");
    const held = p.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {}, transcript_path: tp }, env);
    assert.strictEqual(held.status, 'ask', 'the first edit is held');
    assert.match(held.stderr, /~120k tokens per message/, 'the measured post-compaction carry');
    assert.match(held.stderr, /A fresh session restarts at ~40k, written new at 1\.25x/, 'and the cold floor, priced');
    assert.strictEqual(call(p, tp, 'Bash'), 0, 'the ask was the offer, shown once: the next changing call passes whatever the user answered');
    assert.strictEqual(call(p, tp, 'Edit'), 0);
    const nobody = project();
    const tn = nobody.transcript(rows);
    nobody.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tn }, env);
    after(tn, usageRow('b', { cache_read_input_tokens: 120000 }));
    const quiet = { permission_mode: 'dontAsk' };
    assert.strictEqual(call(nobody, tn, 'Edit', quiet), 'deny', 'nobody to ask: a deny');
    assert.strictEqual(call(nobody, tn, 'Bash', quiet), 'deny', 'and it holds until an answer or the cap');
    assert.strictEqual(call(nobody, tn, 'Edit', quiet), 0, 'two denials, then it gives way - never a loop');
    const q = project();
    const tq = q.transcript(rows);
    q.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tq }, env);
    after(tq, usageRow('b', { cache_read_input_tokens: 120000 }));
    after(tq, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'Your questions have been answered: "Fresh?"="Continue here"' }] } });
    assert.strictEqual(call(q, tq, 'Write'), 0, 'an answered ask releases it');
    const s = project();
    const ts = s.transcript(rows);
    s.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: ts }, env);
    after(ts, usageRow('b', { cache_read_input_tokens: 120000 }, 'Single short step: rename the one test.'));
    assert.strictEqual(call(s, ts, 'Edit'), 0, 'the stated exemption releases it');
    const w = project();
    const tw = w.transcript([usageRow('f', { cache_creation_input_tokens: 90000 }), boundary('auto', 317000)]);
    w.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tw }, env);
    after(tw, usageRow('b', { cache_read_input_tokens: 120000 }));
    assert.strictEqual(call(w, tw, 'Edit'), 0, 'a carry mostly the cold floor (5e550101: 120k over 90k) is no hold');
    const m = project();
    const tm = m.transcript([usageRow('f', { cache_creation_input_tokens: 40000 }), boundary('manual', 200000)]);
    m.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tm }, env);
    after(tm, usageRow('b', { cache_read_input_tokens: 120000 }));
    assert.strictEqual(call(m, tm, 'Edit'), 0, 'a /compact the user typed is no hold');
    const a = project();
    // audit 2026-10-30 HK-03: a hand-written waiver counts where the user typed its words
    const ta = a.transcript([{ type: 'user', message: { role: 'user', content: 'run it overnight' } }, ...rows]);
    fs.mkdirSync(a.flow, { recursive: true });
    fs.writeFileSync(path.join(a.flow, 'APPROVAL'), 'AUTO - "run it overnight"\n');
    a.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: ta }, env);
    after(ta, usageRow('b', { cache_read_input_tokens: 120000 }));
    assert.strictEqual(call(a, ta, 'Edit'), 0, 'a live AUTO waiver holds nothing');
});
// AC-6 (session 5e550017): after 9.8h idle the hold asked for a fresh session while its own quoted payback was ~26
// messages for a task of ~3. Beside 'a single short step', the hold names a second exit - work shorter than the payback
// it quotes - in every text it prints, and the line releases a hold when its count is under the quoted payback.
test('compact-state: every hold text names the fewer-than-payback exit, and its line releases a hold it beats (AC-6)', () =>
{
    const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'payback-')) };
    const rows = [usageRow('f', { cache_creation_input_tokens: 40000 }), usageRow('a', { cache_read_input_tokens: 316000 }), boundary('auto', 317000)];
    const EXIT = /or fewer messages than the payback, say so in one line [-(] ?'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages'/;
    const after = (tp: string, text: string) => fs.appendFileSync(tp, JSON.stringify(usageRow('c', { cache_read_input_tokens: 120000 }, text)) + '\n');
    // nobody to ask (dontAsk): a deny keeps the hold standing, which these cases read; an ask is the offer and releases it
    const edit = (s: { p: Project, tp: string }) => s.p.run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: {}, transcript_path: s.tp, permission_mode: 'dontAsk' }, env);
    const armed = () =>
    {
        const p = project();
        const tp = p.transcript(rows);
        const started = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env));
        fs.appendFileSync(tp, JSON.stringify(usageRow('b', { cache_read_input_tokens: 120000 })) + '\n');
        return { p, tp, started };
    };
    const a = armed();
    assert.match(a.started.replace(/\s+/g, ' '), EXIT, 'the compact start names both exits');
    const held = edit(a);
    assert.strictEqual(held.status, 'deny');
    assert.match(held.stderr.replace(/\s+/g, ' '), EXIT, 'the compaction hold names both exits');
    const n = Number((/pays back in about (\d+) messages/.exec(held.stderr) || [])[1]);
    assert.ok(n > 2, held.stderr);
    after(a.tp, `fewer messages than the payback: rename the test, ~${n} messages`);
    assert.strictEqual(edit(a).status, 'deny', 'a count at the quoted payback is no exit');
    const b = armed();
    assert.strictEqual(edit(b).status, 'deny');
    after(b.tp, `Fewer messages than the payback: rename the one test, ~${n - 1} messages.`);
    assert.strictEqual(edit(b).status, 0, 'a count under the quoted payback releases the hold');
    const ledger = fs.readFileSync(path.join(b.p.root, '.alfred', 'statistics', 'hook-blocks', `${b.p.sid}.jsonl`), 'utf8');
    assert.match(ledger, /"kind":"compact-hold"[^\n]*"outcome":"fewer-than-payback"/, 'its own release row');
    const c = armed();
    after(c.tp, 'fewer messages than the payback: fix the typo, ~2 messages');
    assert.strictEqual(edit(c).status, 0, 'said before any hold quoted a payback, the line form is taken as the single-short-step line is');
    const d = armed();
    assert.strictEqual(edit(d).status, 'deny');
    after(d.tp, 'fewer messages than the payback: rename the test');
    assert.strictEqual(edit(d).status, 'deny', 'a line naming no count is no exit');
});
test('compact-state: the hold reaches an edit and a shell call through their one-process dispatchers (C09, 5e550106 / 5e550024)', () =>
{
    // The measured sessions went on with Bash and Edit after the compaction; both tools carry only their dispatcher
    // (2.1.5 M3), which runs the hook in-process from the manifest's folded rows.
    const env = { ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'hold-via-')) };
    const rows = [usageRow('f', { cache_creation_input_tokens: 40000 }), usageRow('a', { cache_read_input_tokens: 316000 }), boundary('auto', 317000)];
    const p = project();
    const tp = p.transcript(rows);
    const via = (hook: string, tool: string, input: Row, extra: Row = {}) => p.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tp, ...extra }, env, hook);
    assert.strictEqual(via(SHELL, 'Bash', { command: 'ls' }).status, 0, 'no hold pending: the dispatcher passes');
    assert.strictEqual(via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' }).status, 0);
    p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }, env);
    fs.appendFileSync(tp, JSON.stringify(usageRow('b', { cache_read_input_tokens: 120000 })) + '\n');
    assert.strictEqual(via(FILES, 'Read', { file_path: path.join(p.root, 'a.txt') }).status, 0, 'a read is never held');
    // audit 2026-10-20 C12, 5e550027: a shell call that writes nothing is the reading the ask needs - it passes
    assert.strictEqual(via(SHELL, 'Bash', { command: 'cat .alfred/docs/flow/COMPACT-STATE; grep -rlE "x" src' }).status, 0, 'a reading shell call is never held');
    const shell = via(SHELL, 'Bash', { command: 'echo x > a.txt' });
    assert.strictEqual(shell.status, 'ask', 'the first changing shell call after the compaction is held');
    assert.match(shell.stderr, /Held once: this session AUTO-COMPACTED/);
    assert.match(shell.stderr, /~120k tokens per message/);
    assert.strictEqual(via(FILES, 'Edit', { file_path: path.join(p.root, 'a.txt'), old_string: 'a', new_string: 'b' }).status, 0, 'the first ask was the offer: the other route passes');
    const q = project();
    const tq = q.transcript(rows);
    const viaQ = (hook: string, tool: string, input: Row) => q.run({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, transcript_path: tq, permission_mode: 'dontAsk' }, env, hook);
    q.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tq }, env);
    fs.appendFileSync(tq, JSON.stringify(usageRow('b', { cache_read_input_tokens: 120000 })) + '\n');
    assert.strictEqual(viaQ(SHELL, 'Bash', { command: 'echo x > a.txt' }).status, 'deny', 'nobody to ask: denied');
    const editHeld = viaQ(FILES, 'Edit', { file_path: path.join(q.root, 'a.txt'), old_string: 'a', new_string: 'b' });
    assert.strictEqual(editHeld.status, 'deny', 'an edit is held through the file dispatcher');
    assert.match(editHeld.stderr, /Held once/);
    assert.strictEqual(viaQ(SHELL, 'Bash', { command: 'echo y > a.txt' }).status, 0, 'two denials, then it gives way - the cap is shared by both routes');
});
