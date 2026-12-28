// hook-prelude-events.test.mts - qualityParts, the review words, typedAutoEvent, autoRunFor, the idle-compaction reads, localOnlyRow and the session
// id pattern.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');

// capture-quality holds three captures (2026-10-29) and loop-quality runs the same types: the words after the name pick the
// types a hook reads, and an older capture copy's name keeps its part for the update's skew window.
test('qualityParts reads the types of both skills', () => {
    const { QUALITY_TOPICS, qualityParts } = prelude;
    const every = Object.keys(QUALITY_TOPICS);
    for (const skill of ['capture-quality', 'loop-quality', 'alfred-code:loop-quality'])
    {
        for (const [part, words] of Object.entries(QUALITY_TOPICS))
            for (const word of words) assert.deepStrictEqual(qualityParts(skill, word.toUpperCase()), [part], `${skill} ${word}`);
        assert.deepStrictEqual(qualityParts(skill, 'tests, architecture app'), ['architecture-quality', 'test-coverage-quality']);
        assert.deepStrictEqual(qualityParts(skill, '--auto-mode --mode-x \tcoverage\n src/api'), ['test-coverage-quality']);
        for (const args of ['', '--mode-auto-run-on', 'coverage/', 'coverages', 'src/api', undefined]) assert.deepStrictEqual(qualityParts(skill, args), every, String(args));
    }
    assert.deepStrictEqual(qualityParts('loop-code-quality', 'code'), []); // legacy
});
test('on resume the types are the run file\'s, and every type where it cannot be read', () => {
    const { qualityParts, QUALITY_TOPICS } = prelude;
    const asked: string[] = [];
    assert.deepStrictEqual(qualityParts('loop-quality', 'resume commit', (s) => { asked.push(s); return ['code-quality']; }), ['code-quality']);
    assert.deepStrictEqual(asked, ['loop']);
    assert.deepStrictEqual(qualityParts('capture-quality', 'resume', () => null), Object.keys(QUALITY_TOPICS));
});
test('loop-quality is a review of its own kind, closed by its Outcome line', () => {
    const { reviewKind, reviewProof, codeReviewCall } = prelude;
    assert.strictEqual(reviewKind('alfred-code:loop-quality'), 'loop-quality');
    assert.strictEqual(reviewKind('loop-code-quality'), 'loop-code-quality'); // legacy
    assert.strictEqual(reviewProof('loop-quality'), 'outcome');
    assert.ok(codeReviewCall('Skill', 'loop-quality'));
});
test('a run proves the types its result lines name, and a receipt line asks for the types it names', () => {
    const { outcomeParts, reviewsMet, reviewsAsked, REVIEW_PROOF } = prelude;
    const Q = 'loop-quality', A = 'loop-architecture-quality', C = 'loop-code-quality', T = 'loop-test-coverage-quality'; // legacy
    const a = 'architecture-quality', c = 'code-quality', t = 'test-coverage-quality';
    for (const [text, parts] of [['**Outcome**: code SATISFIED on round 1', [c]], ['**Outcome:** tests CAPPED on round 3', [t]], ['| Outcome | architecture PLATEAU on round 2 |', [a]], ['Resolved: x\n**Outcome**: code SATISFIED on round 1\n\n**Outcome**: tests SATISFIED on round 2', [c, t]],
        ['**Outcome**: SATISFIED on round 1', []], ['**Outcome**: app code SATISFIED', []], ['the Outcome: code', []], ['**Outcome**: code **SATISFIED**', [c]], ['Outcome: code CAPPED.', [c]],
        // no verdict that ends a type, right behind one type: nothing ended
        ['Outcome: tests are green', []], ['**Outcome**: architecture, code and tests - not started', []], ['**Outcome**: tests <verdict> on round <k>', []], ['**Outcome**: code BLOCKED on round 1', []],
        ['**Outcome**: code satisfied', []], ['**Outcome**: code: SATISFIED on round 1', [c]], ['**Outcome**: code (app) SATISFIED on round 1', [c]], ['**Outcome**: code - SATISFIED on round 1', [c]], ['**Outcome**: `code` SATISFIED', [c]],
        ['**Outcome**: SATISFIED - code, round 1', []], ['**Outcome**: code SATISFIED, PLATEAU, CAPPED or BLOCKED', []], ['**Outcome**: code SATISFIED on round <k>', []], ['**Outcome**: <type> SATISFIED', []], ['**Outcome**: code SATISFIED on round 1, tests still open', [c]],['| Outcome | code SATISFIED or CAPPED |', []], ['**Outcome**: code SATISFIED/PLATEAU', []], ['**Outcome**: <type> <verdict>', []]] as const)
    {
        assert.deepStrictEqual(outcomeParts(text), parts, text);
        if (parts.length) assert.match(text, REVIEW_PROOF.outcome);
    }
    // the bare name is met only where every type the run held has ended; a resume held types this call cannot read, so each one
    for (const [name, args, ended, met] of [[Q, undefined, [a], [A]], [Q, 'src/api commit after each type', [a, c, t], [Q, A, C, T]], [Q, '', [], []], ['alfred-code:loop-quality', 'tests app', [t], [Q, T]], [Q, 'tests app', [c], []],
        [Q, 'tests, code app, backend', [c], [C]], [Q, 'resume commit', [c], [C]], [Q, 'resume', [a, c, t], [Q, A, C, T]], [C, 'src', [], [C, Q]], [A, 'src', [], [A]], [T, '', [t], [T]], ['review-code', 'code', [c], ['review-code']],
        // 'alfred-loop-quality' goes by the units that ended, like the name it carries today // legacy
        ['alfred-loop-quality', undefined, [], []], ['alfred-code:alfred-loop-quality', 'tests', [t], [Q, T]], ['alfred-loop-quality', undefined, [c], [C]]] as const) // legacy
        assert.deepStrictEqual(reviewsMet(name, args, ended), met, `${name} ${args ?? ''}`);
    for (const [name, after, asked, before] of [[Q, ' passed', [Q]], [Q, ' code passed', [C]], [Q, ': tests - 2 rounds', [T]], [Q, ' (code, tests) passed', [C, T]], [Q, ' architecture+code. Tests are green', [A, C]], [Q, ' over src/code', [Q]],
        [Q, ' - tests', [T]], [Q, ' on tests', [T]], [Q, ' for code and tests', [C, T]], [Q, ' architecture passed, tests passed', [A]], [Q, ' run (tests)', [T]], [Q, ' with code', [C]], [Q, ' all types', [Q]],
        [Q, '\u2019s tests', [T]], [Q, ' app tests', [T]], [Q, ' **tests**', [T]], [Q, ' `tests`', [T]], [Q, ' (all: architecture, code, tests)', [A, C, T]], [Q, ' unit tests', [Q]], [Q, ' code/tests', [C, T]],
        // a test result is no type, unless it stands right behind the name or is joined to another type
        [Q, ' code passed, tests green', [C]], [Q, ' code on app, npm test 40/40', [C]], [Q, ' code: all tests pass', [C]], [Q, ' code, tests ok', [C, T]], [Q, ' code, tests: 40/40', [C, T]],
        // a comma between two type words joins them
        [Q, ' architecture, code, tests passed', [A, C, T]], [Q, ' architecture, code, and tests passed', [A, C, T]], [Q, ' code passed, tests added', [C]], [Q, ' code, 40 tests', [C]], [Q, ' code, 12 new tests', [C]], [Q, ' code - 3 tests', [C]],
        [Q, ' code and tests added', [C, T]],
        [Q, ' code, 40/40', [C]], [Q, ' code, test suite green', [C]], [Q, ' code, the full tests passed', [C]], [Q, ' code, unit tests 214 pass', [C]], [Q, ' code + npm test', [C]],
        [Q, ' code and tests passed', [C, T]], [Q, ' tests passed', [T]], [Q, ' passed for code and tests', [C, T]], [Q, ': tests passed', [T]], [Q, ' on tests passed', [T]],
        [Q, ' passed', [Q], 'VERIFIED tests green, '], [Q, ', tests pass', [Q]], [Q, ' code | tests 40/40', [C]],
        [Q, ' passed', [T], 'VERIFIED tests '], [Q, ' code', [C], 'VERIFIED npm test passes; '], [Q, ' passed', [Q], 'VERIFIED '],
        [A, ' code', [A]], ['review-code', '', ['review-code']], ['alfred-loop-quality', ' passed', [C]], ['alfred-code:alfred-loop-quality', ' tests', [C]]] as const) // legacy
        assert.deepStrictEqual(reviewsAsked(name, after, before), asked, `${before ?? ''}${name}${after}`);
});

test('the engine\'s mode-flag pattern is the prelude\'s', async () =>
{
    const { MODE_FLAG_RE } = await import('../stack/hooks/quality-args.mts');
    const { MODE_LIKE_RE } = await import('../stack/hooks/hook-prelude-constants.mts');
    assert.strictEqual(String(MODE_FLAG_RE), String(MODE_LIKE_RE));
});

// the old spelling's half lives in install-renames-quality-respell.test.mts, the test home allowed to spell it
test('an older copy\'s coverage loop is a review skill of its own kind', () => {
    const { reviewKind, REVIEW_SKILL } = prelude;
    assert.strictEqual(reviewKind('loop-test-coverage-quality'), 'loop-test-coverage-quality'); // legacy
    assert.ok(REVIEW_SKILL.test('loop-test-coverage-quality')); // legacy
    assert.ok(REVIEW_SKILL.test('alfred-code:loop-test-coverage-quality')); // legacy
});

// The one typed read every judge of auto-run shares: a mode command row or a `/mode-auto-run <request>` row, never a
// retired flag (the run it rode on was attended).
test('typedAutoEvent: the mode command and the typed request are events, a retired flag and another mode are none', () =>
{
    const { typedAutoEvent } = prelude;
    const row = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', sessionId: 's1', message: { role: 'user', content }, ...extra });
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on'), ''), 'on');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run off'), ''), 'off');
    assert.strictEqual(typedAutoEvent(row('<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>'), 's1'), 'on');
    assert.strictEqual(typedAutoEvent(row('/mode-auto-run fix the login'), ''), 'on');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:scoring on'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-compact on'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run'), ''), null, 'the bare command reports, it switches nothing');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on now'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/task-solve --mode-auto-run-on X'), ''), null, 'a retired flag is no event (R5)');
    assert.strictEqual(typedAutoEvent(row('/task-solve --mode-auto-run-off X'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on'), 's2'), null, 'another session\'s row');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on', { isMeta: true }), ''), null, 'a meta row is not typed');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on', { isCompactSummary: true }), ''), null);
});

// Session status file (2026-10-29, plan task 1): one auto-run decision for communication-reminder's prompt and the status file.
test('autoRunFor matches autoRunNow\'s cases (T10)', () =>
{
    const { autoRunFor, modeFlags } = prelude;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autorunfor-'));
    try
    {
        const env = { CLAUDE_PROJECT_DIR: root };
        const file = path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL');
        const stamp = (text: string, ageMs = 0) =>
        {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const at = (Date.now() - ageMs) / 1000;
            fs.utimesSync(file, at, at);
        };
        const s1 = { session_id: 's1' };
        stamp('AUTO - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, { ...modeFlags(''), autoRun: 'off' }), false, 'the run\'s -off wins over a live stamp');
        fs.rmSync(file);
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/alfred-code:mode:auto-run on')), true);
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/mode-auto-run fix x')), true, 'the typed request is its own start');
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/task-solve --mode-auto-run-on fix x')), false, 'a retired flag starts nothing');
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/alfred-code:mode:scoring on')), false, 'another mode\'s command starts nothing');
        assert.strictEqual(autoRunFor({ session_id: 's1', agent_id: 'a1' }, env, modeFlags('/alfred-code:mode:auto-run on')), false, 'a seat never starts auto-run');
        stamp('AUTO - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, null), true);
        assert.strictEqual(autoRunFor({ session_id: 's2' }, env, null), false);
        stamp('AUTO - "x"\n');
        assert.strictEqual(autoRunFor(s1, env, null), false, 'no session line - stricter than autoStampLive');
        stamp('APPROVED - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, null), false);
        stamp('AUTO - "x"\nsession: s1\n', 8 * 24 * 60 * 60 * 1000);
        assert.strictEqual(autoRunFor(s1, env, null), false, 'an 8-day-old stamp');
        assert.strictEqual(autoRunFor(null, env, null), false, 'no payload, no throw');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- idle compaction (2026-10-30): Claude Code's compaction about an hour after the last reply is no context limit ----
test('idleFloor: CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, raised to 100,000 under it, else 200,000', () => {
    const { idleFloor } = prelude;
    for (const v of [undefined, '', 'x', '0', '-5', '1.5'])
        assert.strictEqual(idleFloor(v === undefined ? {} : { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: v }), 200000, String(v));
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '50000' }), 100000);
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' }), 100000);
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: ' 250000 ' }), 250000);
});

test('isIdleNotice: a system informational row opening "Compacted while idle", string or text parts', () => {
    const { isIdleNotice } = prelude;
    const notice = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'system', subtype: 'informational', content, ...extra });
    assert.strictEqual(isIdleNotice(notice('Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json')), true);
    assert.strictEqual(isIdleNotice(notice('Compacted while idle - some other trailing text')), true, 'the second spelling: the prefix alone binds');
    assert.strictEqual(isIdleNotice(notice([{ type: 'text', text: 'Compacted while idle, before the prompt cache expired' }])), true);
    assert.strictEqual(isIdleNotice(notice('Compacted using a summary written while you were away · turn off with "idleCompaction": false in settings.json')), true,
        'the VS Code and desktop spelling (settings-reference#idle-compaction-in-vs-code-and-the-desktop-app)');
    assert.strictEqual(isIdleNotice(notice('Compacted using a summary')), false, 'that spelling binds through "while you were away"');
    assert.strictEqual(isIdleNotice(notice('Context left until auto-compact: 5%')), false);
    assert.strictEqual(isIdleNotice({ type: 'user', message: { role: 'user', content: 'Compacted while idle, before' } }), false);
    assert.strictEqual(isIdleNotice(notice('Compacted while idle', { subtype: 'compact_boundary' })), false);
    assert.strictEqual(isIdleNotice(notice('Not compacted while idle')), false, 'the prefix opens the text');
    assert.strictEqual(isIdleNotice(null), false);
});

test('idleByTiming: 50 min or more, no prompt since, at or over the floor; false on a number that is not finite', () => {
    const { idleByTiming, IDLE_GAP_MS } = prelude;
    assert.strictEqual(IDLE_GAP_MS, 3000000);
    const t = (o: Parameters<typeof idleByTiming>[0]) => idleByTiming({ gapMs: 3000000, promptSince: false, preTokens: 230000, floor: 200000, ...o });
    assert.strictEqual(t({}), true, 'at 50 min exactly');
    assert.strictEqual(t({ gapMs: 2999000 }), false, '49:59');
    assert.strictEqual(t({ promptSince: true }), false);
    assert.strictEqual(t({ preTokens: 200000 }), true, 'at the floor');
    assert.strictEqual(t({ preTokens: 199999 }), false, 'one under');
    assert.strictEqual(t({ gapMs: NaN }), false);
    assert.strictEqual(t({ preTokens: undefined }), false);
    assert.strictEqual(t({ floor: NaN }), false);
});

test('localOnlyRow: rows that cannot start a model call', () => {
    const { localOnlyRow } = prelude;
    const user = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
    assert.strictEqual(localOnlyRow(user('<local-command-caveat>The command below was run directly in Claude Code', { isMeta: true })), true);
    assert.strictEqual(localOnlyRow(user('<bash-input> ls</bash-input>')), true);
    assert.strictEqual(localOnlyRow(user('<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('<bash-stderr>no</bash-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('<local-command-stdout>Set model to Opus</local-command-stdout>')), true);
    assert.strictEqual(localOnlyRow(user('<local-command-stderr>x</local-command-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('This session is being continued ...', { isCompactSummary: true })), true);
    assert.strictEqual(localOnlyRow(user('please go on')), false, 'a typed prompt');
    assert.strictEqual(localOnlyRow(user('<command-message>solve-task</command-message>\n<command-name>/solve-task</command-name>')), false);
    assert.strictEqual(localOnlyRow(user('<task-notification>\n<task-id>b1</task-id>')), false);
    assert.strictEqual(localOnlyRow(user([{ type: 'tool_result', tool_use_id: 't', content: 'done' }])), false);
    assert.strictEqual(localOnlyRow({ type: 'assistant', message: { content: [] } }), false, 'not a user row');
});

test('SESSION_ID_RE: an id that can join a path - a UUID, never a separator or ..', () => {
    const { SESSION_ID_RE } = prelude;
    assert.ok(SESSION_ID_RE.test('64da2f9e-1b2c-4d5e-8f90-123456789abc'));
    assert.ok(SESSION_ID_RE.test('sess-12'));
    for (const bad of ['', '../x', 'a/b', 'a\\b', '.hidden', '-x', 'x'.repeat(129)]) assert.ok(!SESSION_ID_RE.test(bad), bad);
});

// W3.2: a last word `floor` of a scoring line is taken off before the level, rounds and end are read; anywhere else it makes the line extra.
test('modeFlags reads the floor word of a scoring line', () => {
    const { modeFlags } = prelude;
    const read = (line: string) => { const f = modeFlags(`/alfred-code:mode:scoring ${line}`); return { scoring: f.scoring, level: f.level, rounds: f.rounds, end: f.end, stall: f.stall, floor: f.floor, extra: f.extra }; };
    assert.deepStrictEqual(read('on 90 floor'), { scoring: 'on', level: '90', rounds: null, end: null, stall: null, floor: true, extra: false });
    assert.deepStrictEqual(read('on 90 FLOOR'), { scoring: 'on', level: '90', rounds: null, end: null, stall: null, floor: true, extra: false });
    assert.deepStrictEqual(read('on 90'), { scoring: 'on', level: '90', rounds: null, end: null, stall: null, floor: false, extra: false });
    assert.deepStrictEqual(read('on floor'), { scoring: 'on', level: null, rounds: null, end: null, stall: null, floor: true, extra: false });
    assert.deepStrictEqual(read('on 90 level 3 floor'), { scoring: 'on', level: '90', rounds: null, end: 'level', stall: '3', floor: true, extra: false });
    assert.deepStrictEqual(read('on 90 rounds 4 floor'), { scoring: 'on', level: '90', rounds: '4', end: 'rounds', stall: null, floor: true, extra: false });
    assert.strictEqual(read('on 90 floor floor').extra, true);
    assert.strictEqual(read('off floor').extra, true);
    assert.strictEqual(read('off floor').scoring, null);
    assert.strictEqual(read('floor').extra, true);
    assert.strictEqual(read('on floor 90').extra, true);
    assert.strictEqual(read('on 90 floor 3').extra, true);
    assert.strictEqual(read('off').floor, false);
    assert.strictEqual(modeFlags('/alfred-code:mode:auto-run on').floor, null);
    assert.strictEqual(modeFlags('/alfred-code:mode:auto-run on floor').extra, true);
});
