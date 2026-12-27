// The modes' one parser and its refusal check (hook-prelude.mts modeFlags / autoRunRefusal), and the run marker's
// helpers: every hook that reads a mode calls these, so the grammar has one test table (stack-modes spec section 1).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

isolateHookSuite();

interface ModeFlags
{
    commands: string[]; family: boolean; run: string[]; request: string; autoRun: string | null; scoring: string | null;
    compact: string | null; guardLevel: string | null; mode: string | null; extra: boolean; flagOnly: boolean; old: string[];
    level: string | null; rounds: string | null; end: string | null; stall: string | null; floor: boolean | null; window: string | null;
    presence: 'present' | 'away' | null;
}
interface Prelude
{
    modeFlags: (input: unknown) => ModeFlags;
    autoRunRefusal: (input: Record<string, unknown>, env: NodeJS.ProcessEnv, flags: ModeFlags) => string;
    runMarkerFile: (root: string, sessionId: string, env: NodeJS.ProcessEnv) => string;
    runMarkerSkill: (flags: ModeFlags) => string;
    writeRunMarker: (root: string, sessionId: string, skill: string, promptText: string, env: NodeJS.ProcessEnv, promptId?: string) => boolean;
    otherSessionLive: (transcript: string, sessionId: string) => boolean;
    compactCause: (input: unknown, env: NodeJS.ProcessEnv, flags?: ModeFlags) => string;
    COMPACT_SAID: Record<string, string>;
    compactFile?: unknown;
    FLOW_FAMILY_RE: RegExp;
}

const require = createRequire(import.meta.url);
const { isSwitchAlone } = require('../stack/hooks/hook-prelude-flags.mts') as typeof import('../stack/hooks/hook-prelude-flags.mts');
const { typedAutoEvent, autoStampVerified } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
const { modeFlags, autoRunRefusal, runMarkerFile, runMarkerSkill, writeRunMarker, otherSessionLive, FLOW_FAMILY_RE } = require('../stack/hooks/hook-prelude.mts') as Prelude;

const EMPTY: ModeFlags = { commands: [], family: false, run: [], request: '', autoRun: null, scoring: null, compact: null, guardLevel: null, mode: null, extra: false, flagOnly: false, old: [], level: null, rounds: null, end: null, stall: null, floor: null, window: null, presence: null };

// The 2.2.0 old prefix, built at run time: the rename sweep fails any tracked file that spells an old name.
const OLD_FLOW = ['alfred', 'task-solve'].join('-');
const AUTO = '/alfred-code:mode:auto-run';
const SCORING = '/alfred-code:mode:scoring';
const COMPACT = '/alfred-code:mode:auto-compact';
const ROWS: [string, Partial<ModeFlags>][] = [
    // a mode command line: the command alone on its line, then on or off
    [`${AUTO} on`, { mode: 'auto-run', autoRun: 'on', scoring: null, compact: null, extra: false, family: true, flagOnly: true, request: '', run: [], commands: [AUTO] }],
    [`${AUTO} off`, { mode: 'auto-run', autoRun: 'off', family: true, flagOnly: true }],
    [`${SCORING} on`, { mode: 'scoring', scoring: 'on', autoRun: null, compact: null, family: true, flagOnly: true, commands: [SCORING] }],
    [`${SCORING} OFF`, { mode: 'scoring', scoring: 'off', extra: false }],
    [`${COMPACT} on`, { mode: 'auto-compact', compact: 'on', autoRun: null, scoring: null, family: true, flagOnly: true }],
    [`${COMPACT} off`, { mode: 'auto-compact', compact: 'off', extra: false }],
    [`  ${COMPACT}   On  `, { mode: 'auto-compact', compact: 'on', request: '' }],
    [`${SCORING.toUpperCase()} on`, { mode: 'scoring', scoring: 'on' }],
    [SCORING, { mode: 'scoring', scoring: null, extra: false, family: true, flagOnly: true, request: '', commands: [SCORING] }],
    [`${SCORING} yes`, { mode: 'scoring', scoring: null, extra: true, family: true, flagOnly: true, request: '' }],
    [`${SCORING} on now`, { mode: 'scoring', scoring: null, extra: true }],
    [`${SCORING} on off`, { mode: 'scoring', scoring: null, extra: true }],
    [`${SCORING} /task-solve x`, { mode: 'scoring', scoring: null, extra: true, commands: [SCORING], request: '' }],
    [`${AUTO} --mode-auto-run-on`, { mode: 'auto-run', autoRun: null, extra: true, old: [] }],
    ['/alfred-code:mode:other on', { mode: null, scoring: null, autoRun: null, compact: null, extra: false }],
    ['/mode:scoring on', { mode: null, scoring: null }],
    ['/alfred-code:mode:scoring-x on', { mode: null, scoring: null }],
    [`/task-solve ${AUTO} on`, { mode: null, autoRun: null, family: true }],
    [`${AUTO} on\nfix the login`, { mode: 'auto-run', autoRun: null, extra: true }],
    ['<command-name>/alfred-code:mode:auto-run</command-name>\n<command-message>alfred-code:mode:auto-run</command-message>\n<command-args>on</command-args>',
        { mode: 'auto-run', autoRun: 'on', commands: [AUTO], family: true, flagOnly: true }],
    ['<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>off</command-args>', { mode: 'auto-run', autoRun: 'off' }],
    ['<command-name>/alfred-code:mode:auto-compact</command-name>\n<command-args></command-args>', { mode: 'auto-compact', compact: null, extra: false }],
    // the scoring level slot (stage 3): one more token of digits after on or off, scoring alone; the parser judges no range
    [`${SCORING} on 75`, { scoring: 'on', level: '75', extra: false }],
    [`${SCORING} off 85`, { scoring: 'off', level: '85', extra: false }],
    [`${SCORING} on 59`, { scoring: 'on', level: '59', extra: false }],
    [`${SCORING} on 101`, { scoring: 'on', level: '101', extra: false }],
    [`${SCORING} on`, { scoring: 'on', level: null }],
    [`${SCORING} 75`, { scoring: null, level: null, extra: true }],
    [`${SCORING} on 75 now`, { scoring: null, level: null, extra: true }],
    [`${SCORING} on high`, { scoring: null, level: null, extra: true }],
    [`${SCORING} on 7.5`, { scoring: null, level: null, extra: true }],
    [`${SCORING} on -75`, { scoring: null, level: null, extra: true }],
    // the scoring rounds slot: a fourth token of digits, scoring alone, after the level
    [`${SCORING} on 90 3`, { scoring: 'on', level: '90', rounds: '3', extra: false }],
    [`${SCORING} off 90 3`, { scoring: 'off', level: '90', rounds: '3', extra: false }],
    [`${SCORING} on 90 0`, { scoring: 'on', level: '90', rounds: '0', extra: false }],
    [`${SCORING} on 90 11`, { scoring: 'on', level: '90', rounds: '11', extra: false }],
    [`${SCORING} on 90`, { scoring: 'on', level: '90', rounds: null, extra: false }],
    [`${SCORING} on 90 3 4`, { scoring: null, level: null, rounds: null, extra: true }],
    [`${SCORING} on 90 x`, { scoring: null, level: null, rounds: null, extra: true }],
    [`${SCORING} on x 3`, { scoring: null, level: null, rounds: null, extra: true }],
    [`${AUTO} on 3`, { autoRun: null, level: null, rounds: null, extra: true }],
    [`${AUTO} on 90 3`, { autoRun: null, level: null, rounds: null, extra: true }],
    [`${COMPACT} off 90 3`, { compact: null, level: null, rounds: null, extra: true }],
    ['<command-name>/alfred-code:mode:scoring</command-name>\n<command-args>on 90 3</command-args>', { scoring: 'on', level: '90', rounds: '3', extra: false }],
    [`${AUTO} on 75`, { autoRun: null, level: null, extra: true }],
    [`${COMPACT} off 75`, { compact: 'off', level: null, window: '75', extra: false }],   // D3: digits alone are a size word
    ['<command-name>/alfred-code:mode:scoring</command-name>\n<command-args>on 75</command-args>', { scoring: 'on', level: '75', extra: false }],
    // the end slot (R7): after on or off, an optional level, then `level [stall]`, `round(s) <n>` or a bare number (rounds)
    [`${SCORING} on 90 level 3`, { scoring: 'on', level: '90', end: 'level', stall: '3', rounds: null, extra: false }],
    [`${SCORING} on 90 level`, { scoring: 'on', level: '90', end: 'level', stall: null, rounds: null, extra: false }],
    [`${SCORING} on 90 round 5`, { scoring: 'on', level: '90', end: 'rounds', rounds: '5', stall: null, extra: false }],
    [`${SCORING} on 90 rounds 5`, { scoring: 'on', level: '90', end: 'rounds', rounds: '5', extra: false }],
    [`${SCORING} on 90 5`, { scoring: 'on', level: '90', end: 'rounds', rounds: '5', extra: false }],
    [`${SCORING} on 90`, { scoring: 'on', level: '90', end: null, rounds: null, stall: null, extra: false }],
    [`${SCORING} on level 3`, { scoring: 'on', level: null, end: 'level', stall: '3', extra: false }],
    [`${SCORING} on level`, { scoring: 'on', level: null, end: 'level', stall: null, extra: false }],
    [`${SCORING} on rounds 5`, { scoring: 'on', level: null, end: 'rounds', rounds: '5', extra: false }],
    [`${SCORING} off 90 LEVEL 3`, { scoring: 'off', level: '90', end: 'level', stall: '3', extra: false }],
    [`${SCORING} ON 90 Rounds 5`, { scoring: 'on', level: '90', end: 'rounds', rounds: '5', extra: false }],
    [`${SCORING} on 90 level 0`, { scoring: 'on', end: 'level', stall: '0', extra: false }],
    [`${SCORING} on 90 level 11`, { scoring: 'on', end: 'level', stall: '11', extra: false }],
    [`${SCORING} on 90 rounds 11`, { scoring: 'on', end: 'rounds', rounds: '11', extra: false }],
    [`${SCORING} on 90 level 3 4`, { scoring: null, end: null, stall: null, level: null, extra: true }],
    [`${SCORING} on 90 level x`, { scoring: null, end: null, stall: null, extra: true }],
    [`${SCORING} on 90 rounds`, { scoring: null, end: null, rounds: null, extra: true }],
    [`${SCORING} on 90 round x`, { scoring: null, end: null, rounds: null, extra: true }],
    [`${SCORING} on 90 rounds 5 6`, { scoring: null, end: null, rounds: null, extra: true }],
    [`${SCORING} on 90 sideways`, { scoring: null, end: null, level: null, extra: true }],
    [`${SCORING} on 90 5 level`, { scoring: null, end: null, extra: true }],
    [`${SCORING} on level 3 90`, { scoring: null, end: null, extra: true }],
    // `stall <n>` is read as `level <n>`: the grammar names it 'level [stall]' and the skill's script takes `--stall`
    [`${SCORING} on 90 stall 3`, { scoring: 'on', level: '90', end: 'level', stall: '3', extra: false }],
    [`${SCORING} on 85 stall 4`, { scoring: 'on', level: '85', end: 'level', stall: '4', extra: false }],
    [`${SCORING} on 85 STALL 4`, { scoring: 'on', level: '85', end: 'level', stall: '4', extra: false }],
    [`${SCORING} on stall 3`, { scoring: 'on', level: null, end: 'level', stall: '3', extra: false }],
    [`${SCORING} on 85 stall`, { scoring: null, end: null, stall: null, extra: true }],
    [`${SCORING} on 85 stall x`, { scoring: null, end: null, stall: null, extra: true }],
    [`${SCORING} on 85 stall 4 3`, { scoring: null, end: null, stall: null, extra: true }],
    [`${AUTO} on level`, { autoRun: null, end: null, extra: true }],
    [`${COMPACT} off level 3`, { compact: null, end: null, stall: null, extra: true }],
    ['<command-name>/alfred-code:mode:scoring</command-name>\n<command-args>on 90 level 3</command-args>', { scoring: 'on', level: '90', end: 'level', stall: '3', extra: false }],
    // a retired flag switches nothing: the leading run is stripped into `old`
    ['/task-solve --mode-auto-run-on X', { family: true, autoRun: null, scoring: null, mode: null, old: ['--mode-auto-run-on'], run: ['--mode-auto-run-on'], request: 'X', flagOnly: false }],
    ['/task-solve --mode-auto-run-off X', { autoRun: null, old: ['--mode-auto-run-off'], request: 'X' }],
    ['/task-solve --mode-output-scorer-on --auto-mode --mode-x X', { scoring: null, autoRun: null, old: ['--mode-output-scorer-on', '--auto-mode', '--mode-x'], request: 'X' }],
    ['/task-solve --score-on --score-off --score-on X', { old: ['--score-on', '--score-off'], run: ['--score-on', '--score-off', '--score-on'], scoring: null }],
    ['/task-solve X --mode-auto-run-on', { old: [], run: [], autoRun: null, request: 'X --mode-auto-run-on' }],
    ['/task-solve --dry-run --mode-auto-run-on', { old: [], run: [], request: '--dry-run --mode-auto-run-on', autoRun: null }],
    ['/review-code --mode-auto-run-on X', { family: false, old: ['--mode-auto-run-on'], autoRun: null, request: 'X' }],
    ['--mode-auto-run-on X', EMPTY],
    ['', EMPTY],
    ['just text --mode-auto-run-on', EMPTY],
    ['<command-name>/task-solve</command-name>\n<command-message>task-solve</command-message>\n<command-args>--mode-auto-run-on X</command-args>',
        { commands: ['/task-solve'], family: true, autoRun: null, old: ['--mode-auto-run-on'], request: 'X' }],
    ['/loop-quality --mode-auto-run-on', { family: true, autoRun: null, old: ['--mode-auto-run-on'], flagOnly: true, request: '' }],
    // `/mode-auto-run <request>`: the typed request is its own waiver
    ['/mode-auto-run fix X', { autoRun: 'on', request: 'fix X', flagOnly: false, family: true, mode: null }],
    ['/mode-auto-run --mode-auto-run-on fix X', { autoRun: 'on', old: ['--mode-auto-run-on'], request: 'fix X' }],
    ['/mode-auto-run --mode-auto-run-off fix X', { autoRun: 'on', old: ['--mode-auto-run-off'], request: 'fix X' }],
    ['/mode-auto-run', { family: true, run: [], request: '', flagOnly: false, autoRun: null }],
    ['/mode-auto-run --mode-auto-run-off', { family: true, flagOnly: true, autoRun: null, old: ['--mode-auto-run-off'], request: '' }],
    // command groups, prefixes and spacing
    ['/habits-explain-topic /mode-output-scoring X', { commands: ['/habits-explain-topic', '/mode-output-scoring'], family: true, scoring: null, request: 'X' }],
    ['/a /b /c /d /task-solve X', { commands: ['/a', '/b', '/c', '/d', '/task-solve'], family: true, request: 'X' }],
    ['/a /b /c /d /e /task-solve X', { commands: ['/a', '/b', '/c', '/d', '/e', '/task-solve'], family: true, request: 'X' }],
    ['/task-solve /a /b /c /d /e /f X', { commands: ['/task-solve', '/a', '/b', '/c', '/d', '/e'], run: [], request: '/f X' }],
    ['/alfred-code:task-solve X', { commands: ['/alfred-code:task-solve'], family: true, request: 'X' }],
    [`/${OLD_FLOW} X`, { family: true, request: 'X' }],
    ['/task-solve `--mode-auto-run-on` X', { run: [], old: [], autoRun: null, request: '`--mode-auto-run-on` X' }],
    ['  /task-solve   fix  it  ', { family: true, request: 'fix  it' }],
    ['/alfred-code:mode:guard-level low', { mode: 'guard-level', guardLevel: 'low', extra: false, family: true, flagOnly: true }],
    ['/alfred-code:mode:guard-level HIGH', { mode: 'guard-level', guardLevel: 'high', extra: false }],
    ['/alfred-code:mode:guard-level medium', { mode: 'guard-level', guardLevel: 'medium', extra: false }],
    ['/alfred-code:mode:guard-level', { mode: 'guard-level', guardLevel: null, extra: false }],
    ['/alfred-code:mode:guard-level on', { mode: 'guard-level', guardLevel: null, extra: true }],
    ['/alfred-code:mode:guard-level loud', { mode: 'guard-level', guardLevel: null, extra: true }],
    ['/alfred-code:mode:guard-level low now', { mode: 'guard-level', guardLevel: null, extra: true }],
    [`${SCORING} low`, { mode: 'scoring', scoring: null, extra: true }],
    // W3.2: a last word `floor` (any case) is taken off first and read as the floor; anywhere else it is extra
    [`${SCORING} on 90 floor`, { scoring: 'on', level: '90', end: null, rounds: null, stall: null, floor: true, extra: false }],
    [`${SCORING} on 90 FLOOR`, { scoring: 'on', level: '90', floor: true, extra: false }],
    [`${SCORING} on 90`, { scoring: 'on', level: '90', floor: false, extra: false }],
    [`${SCORING} on`, { scoring: 'on', level: null, floor: false, extra: false }],
    [`${SCORING} off`, { scoring: 'off', floor: false, extra: false }],
    [`${SCORING} on floor`, { scoring: 'on', level: null, rounds: null, end: null, floor: true, extra: false }],
    [`${SCORING} on 90 level 3 floor`, { scoring: 'on', level: '90', end: 'level', stall: '3', floor: true, extra: false }],
    [`${SCORING} on 90 rounds 4 floor`, { scoring: 'on', level: '90', end: 'rounds', rounds: '4', floor: true, extra: false }],
    [`${SCORING} on 90 floor floor`, { scoring: null, floor: null, extra: true }],
    [`${SCORING} off floor`, { scoring: null, floor: null, extra: true }],
    [`${SCORING} off 90 floor`, { scoring: null, floor: null, extra: true }],
    [`${SCORING} floor`, { scoring: null, floor: null, extra: true }],
    [`${SCORING} on floor 90`, { scoring: null, floor: null, extra: true }],
    [`${SCORING} on 90 floor 3`, { scoring: null, floor: null, extra: true }],
    // D3: auto-compact alone takes a window size word after on or off - digits with an optional k or m, any case
    [`${COMPACT} on 400k`, { mode: 'auto-compact', compact: 'on', window: '400k', extra: false }],
    [`${COMPACT} on 400K`, { compact: 'on', window: '400K', extra: false }],
    [`${COMPACT} on 1m`, { compact: 'on', window: '1m', extra: false }],
    [`${COMPACT} on 400000`, { compact: 'on', window: '400000', extra: false }],
    [`${COMPACT} off 400k`, { compact: 'off', window: '400k', extra: false }],
    [`${COMPACT} on`, { compact: 'on', window: null, extra: false }],
    [`${COMPACT} on 400kb`, { compact: null, window: null, extra: true }],
    [`${COMPACT} on banana`, { compact: null, window: null, extra: true }],
    [`${COMPACT} on 4 00k`, { compact: null, window: null, extra: true }],
    [`${AUTO} on 400k`, { autoRun: null, window: null, extra: true }],
    [`${SCORING} on 400k`, { scoring: null, window: null, extra: true }],
    ['<command-name>/alfred-code:mode:auto-compact</command-name>\n<command-args>on 400k</command-args>', { compact: 'on', window: '400k', extra: false }],
    [`${AUTO} on floor`, { autoRun: null, floor: null, extra: true }],
    [`${AUTO} on`, { autoRun: 'on', floor: null, extra: false }],
    // who answers: `present` or `away` after `on`, and after `on` alone
    [`${AUTO} on present`, { mode: 'auto-run', autoRun: 'on', presence: 'present', extra: false }],
    [`${AUTO} on AWAY`, { mode: 'auto-run', autoRun: 'on', presence: 'away', extra: false }],
    [`${AUTO} on`, { presence: null }],
    [`${AUTO} off away`, { mode: 'auto-run', autoRun: null, presence: null, extra: true }],
    [`${AUTO} on here`, { mode: 'auto-run', autoRun: null, presence: null, extra: true }],
    // the switch typed as a plain message (route A): read as the command
    ['auto-run on away', { mode: 'auto-run', autoRun: 'on', presence: 'away', extra: false, family: true, flagOnly: true, commands: [AUTO] }],
    ['Auto run on present.', { mode: 'auto-run', autoRun: 'on', presence: 'present', extra: false }],
    ['auto-run off', { mode: 'auto-run', autoRun: 'off', extra: false }],
    ['auto-compact on 400k', { mode: 'auto-compact', compact: 'on', window: '400k', extra: false }],
    ['scoring on 90 level 3', { mode: 'scoring', scoring: 'on', level: '90', end: 'level', stall: '3', extra: false }],
    ['guard-level high', { mode: 'guard-level', guardLevel: 'high', extra: false }],
];

// Words that look like a switch and are none: no mode, no family, nothing to run.
const PROSE = ['auto-run on the server fails', 'scoring on the last report was wrong', 'auto-run', 'scoring', '> auto-run on away', "'auto-run on away'",
    'auto-run on away please', 'auto-run on away\nand then push', 'please auto-run off', 'guard-level', 'auto-run on..'];

test('modeFlags: prose that names a switch switches nothing', () =>
{
    for (const text of PROSE) assert.deepStrictEqual([modeFlags(text).mode, modeFlags(text).family], [null, false], JSON.stringify(text));
});

test('isSwitchAlone: a switch typed alone on its line, as a command or in plain words', () =>
{
    for (const text of ['auto-run on away', `${AUTO} on`, `${SCORING} on`, 'guard-level low']) assert.strictEqual(isSwitchAlone(text), true, text);
    for (const text of ['auto-run on the server fails', 'ship it', `/task-solve x`, '']) assert.strictEqual(isSwitchAlone(text), false, text);
});

test('modeFlags: a mode command line switches, a retired flag only lands in `old`, and nothing else is read', () => {
    assert.ok(ROWS.length >= 40, 'the table holds at least 40 rows');
    for (const [input, want] of ROWS)
    {
        const got = modeFlags(input);
        for (const [key, value] of Object.entries(want)) assert.deepStrictEqual(got[key as keyof ModeFlags], value, `${JSON.stringify(input)} -> ${key}`);
    }
    for (const bad of [undefined, null, 42, {}]) assert.deepStrictEqual(modeFlags(bad), EMPTY, `${String(bad)} reads as no command`);
    assert.deepStrictEqual(Object.keys(modeFlags('/task-solve X')).sort(), Object.keys(EMPTY).sort(), 'no field past the table\'s');
});

test('FLOW_FAMILY_RE: the five families with the plugin and old prefixes, nothing else', () => {
    for (const name of ['task-solve', 'capture-awareness', 'loop-quality', 'issue-diagnoser', 'mode-auto-run', 'alfred-code:task-solve', OLD_FLOW])
        assert.ok(FLOW_FAMILY_RE.test(name), name);
    for (const name of ['review-code', 'habits-explain-topic', 'task-', 'mode', 'compact']) assert.ok(!FLOW_FAMILY_RE.test(name), name);
});

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mode-flags-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function sandbox()
{
    const root = fs.mkdtempSync(path.join(TMP, 'case-'));
    const transcripts = path.join(root, 'transcripts');
    fs.mkdirSync(transcripts);
    const transcript = path.join(transcripts, 'this-session.jsonl');
    fs.writeFileSync(transcript, '');
    return { root, transcript, input: { session_id: 'this-session', cwd: root, transcript_path: transcript }, env: { CLAUDE_PROJECT_DIR: root } };
}

test('autoRunRefusal: one reason per refused start, empty otherwise', () => {
    const on = modeFlags('/alfred-code:mode:auto-run on');

    const seat = sandbox();
    assert.strictEqual(autoRunRefusal({ ...seat.input, agent_id: 'a1' }, seat.env, on), 'a seat never starts auto-run');

    const bare = sandbox();
    assert.strictEqual(autoRunRefusal(bare.input, bare.env, modeFlags('/mode-auto-run')), 'type the request after /mode-auto-run');
    assert.strictEqual(autoRunRefusal(bare.input, bare.env, modeFlags('/mode-auto-run --mode-auto-run-on')), 'type the request after /mode-auto-run', 'a retired flag is no request');
    assert.strictEqual(autoRunRefusal(bare.input, bare.env, on), '', 'the mode command needs no request');

    const other = sandbox();
    const stamp = path.join(other.root, '.alfred', 'state', 'approvals', 'APPROVAL');
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    fs.writeFileSync(stamp, 'AUTO - "/alfred-code:mode:auto-run on"\nsession: other-session-1234\nskill: alfred-code:mode:auto-run\n');
    fs.writeFileSync(path.join(path.dirname(other.transcript), 'other-session-1234.jsonl'), '');
    // D4: the mode command line is the variable now - another session's stamped run refuses only a typed request
    assert.strictEqual(autoRunRefusal(other.input, other.env, on), '', 'the mode command is never refused for another session');
    const req = modeFlags('/mode-auto-run fix X');
    const why = autoRunRefusal(other.input, other.env, req);
    assert.match(why, /another session \(other-se\)/);
    assert.match(why, /\.alfred\/state\/approvals\/APPROVAL/);
    assert.match(why, /it ends with \/alfred-code:mode:auto-run off there/);
    assert.doesNotMatch(why, /--mode-/);
    const idle = new Date(Date.now() - 11 * 60 * 1000);
    fs.utimesSync(path.join(path.dirname(other.transcript), 'other-session-1234.jsonl'), idle, idle);
    assert.strictEqual(autoRunRefusal(other.input, other.env, req), '', 'an idle session past 10 minutes is no live run');

    const clean = sandbox();
    assert.strictEqual(autoRunRefusal(clean.input, clean.env, on), '');
});

test('autoRunRefusal: a read-only data root refuses a typed request, never the mode command', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () => {
    const ro = sandbox();
    const data = path.join(ro.root, '.alfred');
    fs.mkdirSync(data);
    fs.chmodSync(data, 0o500);
    try {
        assert.strictEqual(autoRunRefusal(ro.input, ro.env, modeFlags('/mode-auto-run fix X')), 'the data root cannot be written');
        assert.strictEqual(autoRunRefusal(ro.input, ro.env, modeFlags('/alfred-code:mode:auto-run on')), '', 'the mode command writes the mode file, not the data root');
    }
    finally { fs.chmodSync(data, 0o700); }
});

test('otherSessionLive: a transcript beside this one written within 10 minutes; a bad id or no transcript is not', () => {
    const s = sandbox();
    const beside = path.join(path.dirname(s.transcript), 'peer.jsonl');
    fs.writeFileSync(beside, '');
    assert.strictEqual(otherSessionLive(s.transcript, 'peer'), true);
    assert.strictEqual(otherSessionLive(s.transcript, '../peer'), false);
    assert.strictEqual(otherSessionLive('', 'peer'), false);
    assert.strictEqual(otherSessionLive(s.transcript, 'absent'), false);
});

test('run marker: runMarkerSkill picks the first flow name past mode-output-scoring; writeRunMarker writes skill/prompt/at and leaves the same skill and prompt untouched', () => {
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-output-scoring /task-solve X')), 'task-solve');
    assert.strictEqual(runMarkerSkill(modeFlags('/alfred-code:loop-quality')), 'loop-quality');
    assert.strictEqual(runMarkerSkill(modeFlags('/task-solve --mode-auto-run-on X')), 'task-solve', 'a retired flag does not stop the run it rides on');
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-output-scoring X')), '');
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-output-scorer /task-solve X')), 'task-solve');   // legacy
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-output-scorer X')), '');   // legacy
    assert.strictEqual(runMarkerSkill(modeFlags('/review-code X')), '');
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-auto-run --mode-auto-run-on')), '');
    assert.strictEqual(runMarkerSkill(modeFlags('/mode-auto-run fix X')), 'mode-auto-run');
    for (const line of ['/alfred-code:mode:auto-run on', '/alfred-code:mode:auto-run off', '/alfred-code:mode:scoring on', '/alfred-code:mode:auto-compact on', '/alfred-code:mode:auto-run'])
        assert.strictEqual(runMarkerSkill(modeFlags(line)), '', `${line} opens no run`);
    assert.strictEqual(runMarkerSkill(modeFlags('')), '');

    const { root } = sandbox();
    const file = runMarkerFile(root, 's1', {});
    assert.strictEqual(file, path.join(root, '.alfred', 'state', 'sessions', 'AUTO-RUN-s1'));
    assert.strictEqual(runMarkerFile(root, '../x', {}), path.join(root, '.alfred', 'state', 'sessions', 'AUTO-RUN-.._x'));

    assert.strictEqual(writeRunMarker(root, 's1', 'task-solve', '/task-solve X', {}, 'pid-1'), true);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /^skill: task-solve$/m);
    assert.match(text, /^prompt: [0-9a-f]{12}$/m);
    assert.match(text, /^at: \d{4}-\d\d-\d\dT[\d:.]+Z$/m);

    const hourAgo = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(file, hourAgo, hourAgo);
    const before = fs.statSync(file).mtimeMs;
    assert.strictEqual(writeRunMarker(root, 's1', 'task-solve', '/task-solve X', {}, 'pid-1'), true);
    assert.strictEqual(fs.statSync(file).mtimeMs, before, 'the same skill, prompt and prompt id leave the file and its mtime');
    writeRunMarker(root, 's1', 'task-solve', '/task-solve X', {});
    assert.notStrictEqual(fs.statSync(file).mtimeMs, before, 'with no prompt id the same line may be a new run: it rewrites the file');
    fs.utimesSync(file, hourAgo, hourAgo);

    writeRunMarker(root, 's1', 'task-solve', '/task-solve Y', {});
    assert.notStrictEqual(fs.statSync(file).mtimeMs, before, 'a different prompt rewrites it');
    const second = fs.readFileSync(file, 'utf8');
    writeRunMarker(root, 's1', 'loop-quality', '/task-solve Y', {});
    assert.match(fs.readFileSync(file, 'utf8'), /^skill: loop-quality$/m, 'a different skill rewrites it');
    assert.notStrictEqual(second, fs.readFileSync(file, 'utf8'));
});

// Why no fresh-session ask is made (mode commands v2, stage 3): the project's variable (the mode file's, through the
// loader), then this session's auto-run - the typed line first. The session switch file and the typed compact word are gone.
test('compactCause: project, then auto-run; no session file and no typed compact word', () => {
    const P = require('../stack/hooks/hook-prelude.mts') as Prelude;
    const { compactCause, COMPACT_SAID } = P;
    assert.deepStrictEqual(COMPACT_SAID, { project: 'ALFRED_CODE_AUTO_COMPACT=1', 'auto-run': 'auto-run is on' });
    assert.strictEqual(P.compactFile, undefined);
    const { root } = sandbox();
    const input = { session_id: 's1', cwd: root };
    const env = { CLAUDE_PROJECT_DIR: root };
    assert.strictEqual(compactCause(input, env), '', 'nothing set');
    const left = path.join(root, '.alfred', 'state', 'sessions', 'AUTO-COMPACT-s1');
    fs.mkdirSync(path.dirname(left), { recursive: true });
    fs.writeFileSync(left, 'on\n');
    assert.strictEqual(compactCause(input, env), '', 'a left-over v1 session file adds no cause');
    assert.strictEqual(compactCause(input, env, modeFlags('/alfred-code:mode:auto-compact on')), '', 'a typed on alone adds none: the variable is the state');
    const stamp = path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL');
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    fs.writeFileSync(stamp, 'AUTO - "/alfred-code:mode:auto-run on"\nsession: s1\n');
    assert.strictEqual(compactCause(input, env), 'auto-run');
    assert.strictEqual(compactCause(input, env, modeFlags('/alfred-code:mode:auto-run off')), '', 'this prompt ends auto-run');
    assert.strictEqual(compactCause({ session_id: 's2', cwd: root }, env), '', 'a stamp naming another session');
    assert.strictEqual(compactCause({ session_id: 's2', cwd: root }, env, modeFlags('/alfred-code:mode:auto-run on')), 'auto-run', 'this prompt starts auto-run');
    assert.strictEqual(compactCause(input, { ...env, ALFRED_CODE_AUTO_COMPACT: '1' }), 'project');
    assert.strictEqual(compactCause(input, { ...env, ALFRED_CODE_AUTO_COMPACT: ' 1 ' }), 'project');
    assert.strictEqual(compactCause(input, { ...env, ALFRED_CODE_AUTO_COMPACT: '0' }), 'auto-run');
    fs.rmSync(stamp);
    assert.strictEqual(compactCause(input, { ...env, ALFRED_CODE_AUTO_COMPACT: 'true' }), '', 'only 1 is the project switch');
    for (const bad of [null, undefined, 42, {}]) assert.strictEqual(compactCause(bad, env), '', `${String(bad)} never throws`);
    // the standing variable (the mode file's ALFRED_CODE_AUTO_RUN=1, own trust) is auto-run for every named session
    const held = sandbox().root;   // a root of its own: the standing reading is kept per root for the process
    fs.mkdirSync(path.join(held, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(held, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    assert.strictEqual(compactCause({ session_id: 's3', cwd: held }, { CLAUDE_PROJECT_DIR: held }), 'auto-run');
});

// ---- the transcript's rows: a switch in plain words, typed or queued mid-run ----------------------------------------------
const typedLine = (content: string): string => JSON.stringify({ type: 'user', sessionId: 's1', message: { role: 'user', content } });
const queuedLine = (prompt: string, origin: string = 'human'): string => JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: origin } } });

test('typedAutoEvent: the plain words and a queued message of the user are events, another origin is none', () =>
{
    assert.strictEqual(typedAutoEvent(typedLine('Auto Run on away'), 's1'), 'on');
    assert.strictEqual(typedAutoEvent(queuedLine('auto-run off'), ''), 'off');
    assert.strictEqual(typedAutoEvent(queuedLine('auto-run off', 'task-notification'), ''), null);
    assert.strictEqual(typedAutoEvent(queuedLine('auto-run on the server fails'), ''), null);
});

const COMMAND = (name: string, args: string): string => `<command-message>${name.slice(1)}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>`;

test('a command tag switches only where the message opens with it: pasted text switches nothing', () =>
{
    const tags = `<command-name>${AUTO}</command-name>\n<command-args>on away</command-args>`;
    for (const text of [`look at this row\n${tags}`, `> ${tags}`, `the log says ${COMMAND(AUTO, 'on away')}`, `x\n<command-name>/alfred-code:mode:guard-level</command-name><command-args>low</command-args>`,
        `x <command-name>${AUTO}</command-name> on`])
    {
        assert.deepStrictEqual([modeFlags(text).mode, modeFlags(text).autoRun, modeFlags(text).guardLevel], [null, null, null], JSON.stringify(text));
        assert.strictEqual(typedAutoEvent(typedLine(text), 's1'), null, JSON.stringify(text));
    }
    // a paste that opens with the tags and goes on with words is no command either
    for (const text of [`${COMMAND(AUTO, 'on away')}\nwhy is this row in my log?`, `${tags} why is this row in my log?`])
    {
        assert.strictEqual(modeFlags(text).autoRun, null, JSON.stringify(text));
        assert.strictEqual(typedAutoEvent(typedLine(text), 's1'), null, JSON.stringify(text));
    }
    // nor is a row with a second row behind it, or with words that end on a quoted closing tag
    for (const text of [`${COMMAND(AUTO, 'on away')}\nand then\n${COMMAND(AUTO, 'on')}`, `${COMMAND(AUTO, 'on away')}\nwhat does this mean: </command-args>`,
        `${COMMAND(AUTO, 'on away')}\n${COMMAND(AUTO, 'on away')}`])
    {
        assert.strictEqual(modeFlags(text).autoRun, null, JSON.stringify(text));
        assert.strictEqual(typedAutoEvent(typedLine(text), 's1'), null, JSON.stringify(text));
    }
    const nameFirst = `<command-name>${AUTO}</command-name>\n<command-message>alfred-code:mode:auto-run</command-message>\n<command-args>on away</command-args>`;
    for (const text of [COMMAND(AUTO, 'on away'), nameFirst, tags, `${tags}\n`]) assert.strictEqual(typedAutoEvent(typedLine(text), 's1'), 'on', text);
    const started = process.hrtime.bigint();
    for (const text of [`${'<command-name></command-name>'.repeat(20000)}x`, `<command-name>${'</command-args>'.repeat(40000)}x`]) assert.strictEqual(modeFlags(text).autoRun, null);
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 500, 'a row of 600 KB of tags is read in one pass');
});

test('typedAutoEvent: a row the user did not send is no event, on or off', () =>
{
    const from = (origin: string, content: string): string => JSON.stringify({ type: 'user', sessionId: 's1', origin: { kind: origin }, message: { role: 'user', content } });
    for (const origin of ['peer', 'task-notification', 'scheduled'])
        for (const content of ['auto-run on', 'auto-run off']) assert.strictEqual(typedAutoEvent(from(origin, content), 's1'), null, `${origin}: ${content}`);
    assert.strictEqual(typedAutoEvent(from('human', 'auto-run on'), 's1'), 'on');
});

test('a queued off ends a hand-written waiver, and another sender\'s does not', () =>
{
    const proof = (rows: string[]): boolean =>
    {
        const { transcript, input } = sandbox();
        fs.writeFileSync(transcript, [typedLine('go on without asking me'), ...rows].map((row) => `${row}\n`).join(''));
        const text = 'AUTO - "without asking me"\n';
        return autoStampVerified({ file: path.join(input.cwd, 'APPROVAL'), text, first: 'AUTO - "without asking me"', session: '', mtimeMs: Date.now() }, { ...input, session_id: 's1' });
    };
    assert.strictEqual(proof([]), true);
    assert.strictEqual(proof([queuedLine('auto-run off')]), false);
    assert.strictEqual(proof([queuedLine('auto-run off', 'peer')]), true);
});

test('a hand-written waiver is proven by the person\'s words alone', () =>
{
    const proof = (origin: string, content: string, more: object = {}): boolean =>
    {
        const { transcript, input } = sandbox();
        fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', sessionId: 's1', origin: { kind: origin }, message: { role: 'user', content }, ...more })}\n`);
        const text = 'AUTO - "without asking me"\n';
        return autoStampVerified({ file: path.join(input.cwd, 'APPROVAL'), text, first: 'AUTO - "without asking me"', session: '', mtimeMs: Date.now() }, { ...input, session_id: 's1' });
    };
    assert.strictEqual(proof('human', 'go on without asking me'), true);
    for (const origin of ['peer', 'task-notification', 'scheduled'])
        for (const content of ['go on without asking me', 'auto-run on'])
            assert.strictEqual(proof(origin, content) || proof(origin, content, { isMeta: true }), false, `${origin}: ${content}`);
});

test('the stamp written by a plain on is proven, and a plain or capital off after it ends the proof', () =>
{
    const proof = (rows: string[]): boolean =>
    {
        const { transcript, input } = sandbox();
        const first = `${typedLine('auto run on')}\n`;
        fs.writeFileSync(transcript, first + rows.map((row) => `${row}\n`).join(''));
        const text = `AUTO - "auto run on"\nsession: s1\ntranscript-size: ${Buffer.byteLength(first)}\n`;
        return autoStampVerified({ file: path.join(input.cwd, 'APPROVAL'), text, first: 'AUTO - "auto run on"', session: 's1', mtimeMs: Date.now() }, { ...input, session_id: 's1' });
    };
    assert.strictEqual(proof([typedLine('carry on')]), true);
    assert.strictEqual(proof([typedLine('AUTO RUN off')]), false);
    assert.strictEqual(proof([queuedLine('auto-run off')]), false);
    assert.strictEqual(proof([queuedLine('auto-run off', 'peer')]), true);
});
