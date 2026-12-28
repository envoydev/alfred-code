// The typed `present` under auto-run, for guards, seats and permission prompts: what cannot be asked is denied with the way to ask and
// nothing is parked, one call is judged by one reading, and an act parked under `away` is asked once the user is back. Made-up shapes only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { envOf, fixture, session, typed } from './auto-run-acts-fixture.mts';
import type { Fixture, Row, Session } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';

isolateHookSuite({ ownTmp: true });
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;
delete process.env.CLAUDE_PROJECT_DIR;
const require = createRequire(import.meta.url);
const P = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const MINUTE_MS = 60 * 1000;

const saved = (fx: Fixture, word: string): void =>
    void fx.put('work/proj/.claude/settings.local.json', JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: word } }));
function run(word: string, typedMinutes = 11): { fx: Fixture; s: Session }
{
    const fx = fixture();
    saved(fx, word);
    const s = session(fx, [], { startAt: Date.now() - typedMinutes * MINUTE_MS });
    fs.writeFileSync(s.file, `${[typed('<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', Date.now() - typedMinutes * MINUTE_MS), typed('go', Date.now() - typedMinutes * MINUTE_MS)].map((r) => JSON.stringify(r)).join('\n')}\n`);
    return { fx, s };
}
const says = (fx: Fixture, s: Session, more: Row = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push' }, session_id: s.sid, cwd: fx.proj, transcript_path: s.file, permission_mode: 'default', ...more });
const parkedList = (fx: Fixture, s: Session): string => path.join(fx.proj, '.alfred', 'state', 'sessions', `PARKED-${s.sid}.jsonl`);

// ---- the verdict texts ----------------------------------------------------------------------------------------------------
const REASON = 'Blocked: a made-up act. A second sentence.';
function verdict(fx: Fixture, payload: Record<string, unknown>, opts: Record<string, unknown> = {}, env: Record<string, string> = {}): [string, string]
{
    const out = P.blockVerdict(payload, REASON, { cls: 'critical', guard: 'guard-x', ...opts, env: { CLAUDE_PROJECT_DIR: fx.proj, ...env } });
    return [out.decision, String(out.hookSpecificOutput.permissionDecisionReason)];
}

test('under present a prompt that cannot show is a deny with the way to ask, and nothing is parked', () =>
{
    const rows: ReadonlyArray<readonly [string, Row, Record<string, string>, RegExp]> = [
        // Claude Code refuses the question tool in dontAsk and Shift+Tab does not reach that mode: the line sends nobody there
        ['dontAsk', { permission_mode: 'dontAsk' }, {}, /\nThe user is present, but the dontAsk mode refuses every prompt and the question tool.*Left for you.*a mode that prompts\.$/],
        ['bypassPermissions', { permission_mode: 'bypassPermissions' }, {}, /\nThe user is present, but this permission mode shows no prompt.*I switch the mode/],
        ['a seat', { agent_id: 'a1' }, {}, /\nThe main session asks the user: hand this act back in your report as 'Ask the user: <the act>'/],
        ['a seat in dontAsk', { agent_id: 'a1', permission_mode: 'dontAsk' }, {}, /\nThe main session asks the user/],
        ['prompts switched off', {}, { ALFRED_CODE_GUARD_ASK: '0' }, /\nThe user is present, but guard prompts are switched off \(ALFRED_CODE_GUARD_ASK=0\)/],
    ];
    for (const [name, more, env, added] of rows)
    {
        const { fx, s } = run('present');
        const [decision, text] = verdict(fx, says(fx, s, more), {}, env);
        assert.strictEqual(decision, 'deny', name);
        assert.ok(text.startsWith(`${REASON}\n`), `${name}: the guard's own reason first: ${text}`);
        assert.match(text, added, name);
        assert.strictEqual(text.split('\n').length, 2, `${name}: one line added`);
        assert.ok(!fs.existsSync(parkedList(fx, s)), `${name}: nothing parked`);
    }
});

test('after the mode changes from dontAsk the same call asks', () =>
{
    const { fx, s } = run('present');
    assert.strictEqual(verdict(fx, says(fx, s, { permission_mode: 'dontAsk' }))[0], 'deny');
    assert.strictEqual(verdict(fx, says(fx, s))[0], 'ask');
});

test('no line is added to a handback, a route, a forced deny of a route, level high or a nested guard', () =>
{
    const { fx, s } = run('present');
    const quiet: ReadonlyArray<readonly [string, Row, Record<string, unknown>, Record<string, string>]> = [
        ['SubagentHandback', { tool_name: 'SubagentHandback' }, {}, {}],
        ['a route', { permission_mode: 'dontAsk' }, { cls: 'route' }, {}],
        ['a forced deny', { agent_id: 'a1' }, { forceDeny: true }, {}],
        ['level high', { permission_mode: 'dontAsk' }, {}, { ALFRED_CODE_GUARD_LEVEL: 'high' }],
        ['a nested guard', { permission_mode: 'dontAsk' }, {}, { ALFRED_CODE_GUARD_NESTED: '1' }],
    ];
    for (const [name, more, opts, env] of quiet)
    {
        const [decision, text] = verdict(fx, says(fx, s, more), opts, env);
        assert.strictEqual(decision, 'deny', name);
        assert.doesNotMatch(text, /The user is present|The main session asks/, name);
    }
    assert.ok(!fs.existsSync(parkedList(fx, s)));
});

test('under away and under a bare on the deny and the park read as before', () =>
{
    for (const word of ['away', ''])
    {
        const { fx, s } = run(word);
        const [decision, text] = verdict(fx, says(fx, s, { permission_mode: 'dontAsk' }));
        assert.strictEqual(decision, 'park', word);
        assert.doesNotMatch(text, /The user is present/, word);
    }
});

// ---- one call, one reading: the dispatcher -------------------------------------------------------------------------------
test('present turned to away between two guards of one call: both ask, and the next call parks', () =>
{
    const { fx, s } = run('present');
    fx.put('other-repo/dir/keep.txt');
    fx.put('work/proj/a.txt', 'one\n');
    git(fx.proj, 'add', 'a.txt');
    git(fx.proj, 'commit', '-qm', 'a');
    fx.put('work/proj/a.txt', 'two\n');
    const flip = fx.put('flip.mjs', [
        "import fs from 'node:fs';",
        "import { syncBuiltinESMExports } from 'node:module';",
        'const append = fs.appendFileSync;',
        'let done = false;',
        'fs.appendFileSync = (file, data, ...rest) =>',
        '{',
        '    append(file, data, ...rest);',
        "    if (done || !String(file).includes('hook-blocks') || !String(data).includes('\"ask\"')) return;",
        '    done = true;',
        `    fs.writeFileSync(${JSON.stringify(path.join(fx.proj, '.claude', 'settings.local.json'))}, JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' } }));`,
        '};',
        'syncBuiltinESMExports();',
        '',
    ].join('\n'));
    const command = `rm -rf ${fx.at('other-repo', 'dir').split(path.sep).join('/')}; git checkout -- a.txt`;
    const ledger = path.join(fx.proj, '.alfred', 'statistics', 'hook-blocks', `${s.sid}.jsonl`);
    const decisions = (): string[] => fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row).filter((row) => typeof row['decision'] === 'string').map((row) => String(row['decision']));
    const call = (id: string): void =>
    {
        const out = spawnSync(process.execPath, ['--import', pathToFileURL(flip).href, path.join(HOOKS, 'shell-guards.js')], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx), input: JSON.stringify(says(fx, s, { tool_input: { command }, tool_use_id: id })) });
        assert.strictEqual(out.status, 0, out.stderr);
    };
    call('toolu_one');
    assert.deepStrictEqual(decisions(), ['ask', 'ask'], 'both guards of the first call');
    assert.match(fs.readFileSync(path.join(fx.proj, '.claude', 'settings.local.json'), 'utf8'), /"away"/, 'the word changed during the call');
    call('toolu_two');
    assert.strictEqual(decisions()[2], 'park', 'the next call reads the new word');
});

// ---- permission-park as a process ----------------------------------------------------------------------------------------
const answer = (fx: Fixture, s: Session): string =>
{
    const out = spawnSync(process.execPath, [path.join(HOOKS, 'permission-park.js')], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
        // A call that sends data: the away judge passes a plain fetch, so this one is what still waits.
        input: JSON.stringify(says(fx, s, { hook_event_name: 'PermissionRequest', tool_input: { command: 'curl -d a=1 https://example.com/a' } })) });
    assert.strictEqual(out.status, 0, out.stderr);
    if (!out.stdout.trim()) return '';
    return (JSON.parse(out.stdout) as { hookSpecificOutput: { decision: { behavior: string } } }).hookSpecificOutput.decision.behavior;
};
const stamp = (fx: Fixture, s: Session): void =>
    void fx.put('work/proj/.alfred/state/approvals/APPROVAL', `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${s.sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
const age = (fx: Fixture, s: Session, minutes: number): void =>
{
    const file = `${parkedList(fx, s)}.seen`;
    const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.stringify({ ...(JSON.parse(line) as Row), ts: new Date(Date.now() - minutes * MINUTE_MS).toISOString() }));
    fs.writeFileSync(file, `${rows.join('\n')}\n`);
};
const append = (s: Session, text: string): void => fs.appendFileSync(s.file, `${JSON.stringify(typed(text, Date.now() - MINUTE_MS))}\n`);

test('permission-park: present leaves the prompt, away answers it, and a user who came back after the park gets it', () =>
{
    const here = run('present');
    stamp(here.fx, here.s);
    assert.strictEqual(answer(here.fx, here.s), '', 'present, an old prompt');
    assert.ok(!fs.existsSync(parkedList(here.fx, here.s)));

    const gone = run('away', 1);
    stamp(gone.fx, gone.s);
    assert.strictEqual(answer(gone.fx, gone.s), 'deny', 'away, a new prompt');

    for (const [name, word, want] of [['a typed row', 'go on with it', ''], ['auto-run on away alone', 'auto-run on away', 'deny']] as const)
    {
        const back = run('away');
        stamp(back.fx, back.s);
        assert.strictEqual(answer(back.fx, back.s), 'deny', `${name}: parked first`);
        age(back.fx, back.s, 5);
        append(back.s, word);
        assert.strictEqual(answer(back.fx, back.s), want, name);
    }
});

// ---- a real guard, the routine class --------------------------------------------------------------------------------------
test('the write guard parks an outside read under away, and asks once the user has typed again', () =>
{
    const { fx, s } = run('away');
    // A data file: the away judge passes a plain read, so this one is what still waits.
    fx.put('work/a.csv');
    const read = (): string =>
    {
        const out = spawnSync(process.execPath, [path.join(HOOKS, 'guard-cross-project-write.js')], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
            input: JSON.stringify(says(fx, s, { tool_name: 'Read', tool_input: { file_path: fx.at('work', 'a.csv') } })) });
        return (JSON.parse(out.stdout) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision;
    };
    assert.strictEqual(read(), 'deny', 'parked');
    assert.ok(fs.existsSync(parkedList(fx, s)));
    age(fx, s, 5);
    append(s, 'go on with it');
    assert.strictEqual(read(), 'ask', 'the user is back');
});
