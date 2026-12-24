// preferences-session-typed.test.mts - a typed quality or review command read at its expansion, and the end of a run at
// the user's next typed turn.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as layoutLib from '../stack/hooks/layout.mts';
import { ARCHITECTURE, PERSONAL, codeDoc, denied, entry, heldRead, heldText, out, pre, project, sid, start, typed, type Payload, type Project } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// R124 (burn-down 2026-11-04): an expansion with no command_args read no topic, so every typed run was the chain.
test('R124: a typed capture-quality expansion carrying only the prompt reads its part from the prompt', () =>
{
    const p = project();
    try
    {
        const marks = (s: string) => JSON.parse(fs.readFileSync(layoutLib.statePath(p.root, 'sessions', `preferences-${s}-main.json`), 'utf8'));
        const cases: Array<[string, string[]]> = [['/capture-quality code', ['code-quality']], ['/capture-quality --mode-x coverage', ['test-coverage-quality']], ['/loop-quality tests and code', ['code-quality', 'test-coverage-quality']],
            ['/capture-quality', ['architecture-quality', 'code-quality', 'test-coverage-quality']]];
        for (const [prompt, parts] of cases)
        {
            const s = sid();
            p.hook({ hook_event_name: 'UserPromptExpansion', session_id: s, expansion_type: 'slash_command', command_name: prompt.slice(1).split(' ')[0], prompt });
            assert.deepStrictEqual(marks(s).parts, parts, prompt);
        }
    }
    finally { p.rm(); }
});
// What a run hands out goes by its types: the architecture entries where it holds architecture, the code docs where it holds architecture or code.
test('runKinds goes by the list of types, for both skills and an older record', async () =>
{
    const { runKinds, partsMarked } = await import('../stack/hooks/preferences-session-consts.mts');
    const A = 'architecture-quality', C = 'code-quality', T = 'test-coverage-quality';
    for (const run of ['capture-quality', 'loop-quality'])
        for (const [parts, review, arch] of [[[A], true, true], [[C], true, false], [[T], false, false], [[C, T], true, false], [[A, T], true, true], [undefined, true, true]] as const)
            assert.deepStrictEqual(runKinds(run, parts), { review, arch }, `${run} ${String(parts)}`);
    assert.deepStrictEqual(runKinds('loop-architecture-quality', undefined), { review: true, arch: true }); // legacy
    assert.deepStrictEqual(partsMarked({ part: 'chain' }), [A, C, T], 'a record from before the update');
    assert.deepStrictEqual(partsMarked({ part: C }), [C]);
    assert.strictEqual(partsMarked({}), undefined);
});
test('a typed resume takes the open types of the run file', () =>
{
    const p = project();
    try
    {
        const file = layoutLib.statePath(p.root, 'quality-runs', '20261222-101500-ab12.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const unit = (n: number, part: string, state: string) => ({ n, project: '', root: p.root, part, id: 'x', state, note: '', baseline: '', round: 0 });
        fs.writeFileSync(file, JSON.stringify({ id: '20261222-101500-ab12', at: '2026-12-22T10:15:00.000Z', skill: 'loop', root: p.root, session: 'a', transcript: '', units: [unit(1, 'architecture-quality', 'done'), unit(2, 'code-quality', 'open')] }));
        const s = sid();
        p.hook({ hook_event_name: 'UserPromptExpansion', session_id: s, expansion_type: 'slash_command', command_name: 'loop-quality', prompt: '/loop-quality resume' });
        const marks = JSON.parse(fs.readFileSync(layoutLib.statePath(p.root, 'sessions', `preferences-${s}-main.json`), 'utf8'));
        assert.deepStrictEqual(marks.parts, ['code-quality']);
        // `resume anyway` reads the run a refusal named to this session, not the one a plain resume would take.
        const other = '20261222-101600-cd34';
        fs.writeFileSync(path.join(path.dirname(file), `${other}.json`), JSON.stringify({ id: other, at: '2026-12-22T10:16:00.000Z', skill: 'loop', root: p.root, session: 'b', transcript: '', released: 'x', units: [unit(1, 'test-coverage-quality', 'open')] }));
        const named = sid();
        fs.writeFileSync(path.join(path.dirname(file), `${named}.refused`), '20261222-101500-ab12');
        p.hook({ hook_event_name: 'UserPromptExpansion', session_id: named, expansion_type: 'slash_command', command_name: 'loop-quality', prompt: '/loop-quality resume anyway' });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(layoutLib.statePath(p.root, 'sessions', `preferences-${named}-main.json`), 'utf8')).parts, ['code-quality']);
    }
    finally { p.rm(); }
});
test('architecture-analyzer is handed the architecture entries alone in an architecture quality run; past one room its first reads bring the rest', () =>
{
    const longA = (i: number) => entry(`a${i}`, `Arch ${i}`, `- Rule: arch rule number ${i} ${'stays put. '.repeat(70)}`);
    const small = project();
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'ARCHITECTURE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => longA(i + 1))).replace('# Code preferences', '# Architecture preferences') } });
    try
    {
        const who = { agent_id: 'a1', agent_type: 'alfred-code:architecture-analyzer' };
        const qualityRun = (q: Project) => { const s = sid(); q.hook(typed('capture-quality', s)); return s; };
        const push = String(out(small.hook({ hook_event_name: 'SubagentStart', session_id: qualityRun(small), ...who })).additionalContext || '');
        assert.match(push, /The user's architecture preferences/);
        assert.match(push, /a handler validates/);
        assert.doesNotMatch(push, /put behaviour on the type|Single quotes|File-scoped namespaces/, 'no code doc');
        assert.match(push, /report each place the code departs from one as a smell naming its id/);
        const s = qualityRun(big);
        const first = String(out(big.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who })).additionalContext || '');
        assert.match(first, /Not pasted yet/);
        const texts = [first];
        let r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who));
        assert.ok(heldRead(r), 'its first Read brings the next part');
        for (; heldRead(r); r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who))) { texts.push(heldText(r)); assert.ok(texts.length < 6, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/arch rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every architecture entry once');
        assert.ok(!texts.some((t) => /put behaviour on the type/.test(t)), 'the code doc never');
        const start = (session: string, extra: Payload = who) => big.hook({ hook_event_name: 'SubagentStart', session_id: session, ...extra });
        assert.match(String(out(start(qualityRun(big), { agent_id: 'x', agent_type: 'other:architecture-analyzer' })).additionalContext || ''), /put behaviour on the type/, 'another plugin\'s analyzer is no architecture seat (C10: it is handed the code docs as a seat that may write)');
        big.write('.claude/agents/architecture-analyzer.md', '---\nname: architecture-analyzer\ntools: Read, Grep\n---\nbody\n'); // the project's own read-only agent of that name
        assert.strictEqual(start(qualityRun(big), { agent_id: 'x', agent_type: 'architecture-analyzer' }).stdout, '', 'bare with no stamp: nothing');
        // Outside a quality run - none, the map capture typed or called, a scoping pass - nothing, and no read is held.
        const quiet = (s: string, label: string) => {
            assert.strictEqual(start(s).stdout, '', `${label}: no push`);
            assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, who))), `${label}: no held read`);
        };
        quiet(sid(), 'no run');
        let m = sid(); big.hook({ ...typed('capture-awareness', m), command_args: 'architecture', prompt: '/capture-awareness architecture' }); quiet(m, 'the typed map capture');
        m = qualityRun(big); big.hook(pre('Skill', { skill: 'capture-awareness', args: 'architecture' }, m)); quiet(m, 'the map capture called after a quality run');
        m = qualityRun(big); big.hook(typed('task-solve-cross', m)); quiet(m, 'a solve run');
        m = sid(); big.hook(pre('Skill', { skill: 'capture-awareness', args: 'architecture' }, m)); big.hook(pre('Skill', { skill: 'javascript' }, m));
        quiet(m, 'a skill that is no run leaves the map run on');
        m = sid(); big.hook(pre('Skill', { skill: 'loop-architecture-quality' }, m)); // legacy
        assert.match(String(out(start(m)).additionalContext || ''), /arch rule number 1 /, 'the loop called is a quality run');
        // A compaction keeps the run: the next analyzer is still handed the doc.
        m = qualityRun(big); big.hook({ hook_event_name: 'SessionStart', session_id: m, source: 'compact' });
        assert.match(String(out(start(m)).additionalContext || ''), /arch rule number 1 /, 'the run survives a compaction');
        m = qualityRun(big); big.hook({ hook_event_name: 'SessionStart', session_id: m, source: 'clear' });
        assert.strictEqual(start(m).stdout, '', 'a /clear ends it');
    }
    finally { small.rm(); big.rm(); }
});

// A typed review emits no Skill call (code.claude.com/docs/en/hooks: typing /name bypasses PreToolUse; UserPromptExpansion
// fires): its expansion is handed the code docs, and past one room the main session's first reads bring the rest.
test('a typed review is handed the code docs at its expansion; past one room the main session\'s first reads bring the rest', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const small = project();
    try
    {
        for (const command of ['review-code', 'review-security', 'code-review', 'security-review', 'capture-quality', 'loop-architecture-quality']) // legacy
        {
            const s = sid();
            const r = small.hook(typed(command, s));
            assert.strictEqual(out(r).hookEventName, 'UserPromptExpansion', command);
            assert.match(String(out(r).additionalContext || ''), /put behaviour on the type[\s\S]*a handler validates/, `${command}: both of the user's docs`);
            assert.ok(!heldRead(small.hook(pre('Read', { file_path: path.join(small.root, 'src/app.ts') }, s))), `${command}: all of it fit, so no read waits`);
            assert.strictEqual(small.hook(typed(command, s)).stdout, '', `${command}: typed again, nothing more`);
        }
        for (const command of ['capture-awareness', 'task-solve', 'javascript', 'superpowers:requesting-code-review', 'other:code-review', 'other:review-code'])
            assert.strictEqual(small.hook(typed(command, sid())).stdout, '', `${command}: no review`);
        assert.strictEqual(small.hook({ ...typed('code-review', sid()), agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' }).stdout, '', 'never inside a seat');
        const s = sid();
        const texts = [String(out(big.hook(typed('code-review', s))).additionalContext || '')];
        assert.match(texts[0] ?? '', /Not pasted yet/);
        let r = big.hook(pre('Grep', { pattern: 'Order', path: path.join(big.root, 'src') }, s));
        assert.ok(heldRead(r), 'its first read brings the next part');
        assert.match(heldText(r), /^Locate a symbol through the navigation tools your start line orders/m, 'a Grep earns the steer');
        for (; heldRead(r); r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s))) { texts.push(heldText(r)); assert.ok(texts.length < 7, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry once');
        const other = sid();
        big.hook(typed('capture-awareness', other));
        assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, other))), 'outside a review run the main session reads freely');
        assert.strictEqual(small.hook(typed('code-review', sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '', 'the off-list stands it down');
    }
    finally { big.rm(); small.rm(); }
});

// A run is the last one started, so it outlived its turn: the run ends at the user's next typed turn - any but the run's
// own command row (the user's answer 'Transcript check at the hold'). Read only where it matters: an architecture
// analyzer's start, and a reviewing main session's held read.
const row = (o: Payload) => `${JSON.stringify(o)}\n`;
const human = (text: string | Payload[]) => row({ type: 'user', message: { role: 'user', content: text } });
test('a run ends at the user\'s next typed turn: the analyzer and a reviewing main session stop being handed the docs', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const T = path.join(p.root, 'transcript.jsonl');
        fs.writeFileSync(T, human('hello'));
        let seat = 0;
        const analyzer = (s: string) => /a handler validates/.test(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, transcript_path: T, agent_id: `a${++seat}`, agent_type: 'alfred-code:architecture-analyzer' })).additionalContext || ''));
        let s = sid();
        p.hook({ ...typed('capture-quality', s), transcript_path: T });
        fs.appendFileSync(T, human('<command-message>capture-quality is running</command-message>\n<command-name>/capture-quality</command-name>'));
        fs.appendFileSync(T, row({ type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: ...' } }));
        fs.appendFileSync(T, row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Dispatching.' }] } }));
        fs.appendFileSync(T, row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }] } }));
        fs.appendFileSync(T, human('<task-notification>agent finished</task-notification>'));
        fs.appendFileSync(T, row({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } }));
        fs.appendFileSync(T, '{garbage line\n');
        assert.ok(analyzer(s), 'its own command row, a skill body, tool results, a notification and a summary keep the run');
        // An Esc writes a user row of its own with no isMeta (measured in real transcripts), a `!` shell command and a
        // seat's hand-back frame are the harness's too: none is the user typing a new turn.
        fs.appendFileSync(T, row({ type: 'user', interruptedMessageId: 'm1', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }));
        fs.appendFileSync(T, human([{ type: 'text', text: '[Request interrupted by user for tool use]' }]));
        fs.appendFileSync(T, human('<bash-input>git status</bash-input>'));
        fs.appendFileSync(T, human('<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>'));
        fs.appendFileSync(T, human('Another Claude session sent a message:\n<agent-message>report</agent-message>'));
        fs.appendFileSync(T, human('Here is a note offered by a side agent:\nthe build is red'));
        assert.ok(analyzer(s), 'an interrupt, a ! shell command, a hand-back frame and a side agent\'s note keep the run');
        // A reply that only says go on is no new turn (the user's answer 'Keep go-on replies').
        for (const word of ['continue', '  Go on. ', 'proceed!', 'carry on', 'resume', 'keep going', 'yes', 'OK', 'okay']) fs.appendFileSync(T, human(word));
        fs.appendFileSync(T, human([{ type: 'text', text: 'Continue' }]));
        assert.ok(analyzer(s), 'a go-on reply keeps the run');
        fs.appendFileSync(T, human('continue with the login bug'));
        assert.ok(!analyzer(s), 'a typed turn ends it, a go-on word opening it included');
        p.hook({ ...pre('Skill', { skill: 'capture-quality' }, s), transcript_path: T });
        assert.ok(analyzer(s), 'a run called again starts again');
        fs.appendFileSync(T, human([{ type: 'text', text: 'and the next thing' }]));
        assert.ok(!analyzer(s), 'a typed turn as text blocks ends it too');
        s = sid();
        p.hook({ ...typed('capture-quality', s), transcript_path: path.join(p.root, 'gone.jsonl') });
        assert.ok(analyzer(s), 'a transcript that cannot be read keeps the run');
        // The reviewing main session: held while the review is the turn, free once a typed turn ended it.
        const read = (q: string) => p.hook({ ...pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, q), transcript_path: T });
        s = sid();
        p.hook({ ...typed('code-review', s), transcript_path: T });
        assert.ok(heldRead(read(s)), 'the review\'s first read brings the next part');
        fs.appendFileSync(T, human('thanks, now something else'));
        assert.ok(!heldRead(read(s)), 'after a typed turn the main session reads freely');
        assert.ok(!heldRead(read(s)), 'and stays free');
        // A call another hook refused never ran (review 2026-10-23): its run ends at the refused result, so the analyzer is
        // handed nothing for it. This hook refuses no review: it hands the docs as context and lets the call run (card item 13).
        const call = (skill: string, q: string, id: string) => p.hook({ ...pre('Skill', { skill }, q, { tool_use_id: id }), transcript_path: T });
        const result = (id: string, error?: boolean) => fs.appendFileSync(T, row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, ...(error ? { is_error: true } : {}), content: error ? 'PreToolUse:Skill hook error: denied' : 'Launching skill' }] } }));
        s = sid();
        const first = call('capture-quality', s, 'ca0');
        assert.ok(!denied(first) && heldRead(first), 'the review call runs with the code docs as context');
        result('ca0', true);   // another hook refused it
        assert.ok(!analyzer(s), 'a run whose call another hook refused hands the analyzer nothing');
        assert.ok(!denied(call('capture-quality', s, 'cb')), 'called again');
        result('cb', false);
        assert.ok(analyzer(s), 'and run, it does');
        s = sid();
        const rv = call('review-code', s, 'rv1');
        assert.ok(!denied(rv) && heldRead(rv), 'the first review call runs with the docs as context');
        result('rv1', false);
        assert.ok(heldRead(read(s)), 'and the review\'s next read brings the next part');
    }
    finally { p.rm(); }
});
