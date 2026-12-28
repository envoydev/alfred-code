// Print mode has nobody at the terminal (pilot 2, 2026-09-27): a Stop block there never reaches a
// person, it only buys the model another turn - 8 of 12 `ours` cells ended on 'docs ok', and nine
// em-dash blocks re-sent finished answers. `unattended(input)` in hook-prelude.mts is the one test the
// hooks share: ALFRED_CODE_UNATTENDED=1, or the transcript's last row carrying an `entrypoint` says
// `sdk-cli` (every row of a `claude -p` transcript does; an interactive one says `cli`). Both
// directions are pinned per hook through its real entry: print mode quiet, an interactive transcript
// blocked as before, and a missing, empty or garbage transcript read as interactive - a person at a
// terminal must never lose an ask to a file this hook could not read.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { repo, section } from './docs-fixture.mts';
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
import { isolateHookSuite, verdictResult } from '../scripts/hook-test-env.mts';

const require = createRequire(import.meta.url);
isolateHookSuite({ ownTmp: true });
// C19: the session's own stack env never decides a case
for (const k of Object.keys(process.env)) if (k.startsWith('ALFRED_CODE_')) delete process.env[k];
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_PLUGIN_ROOT;
// The runner's own entrypoint (cli in an interactive session, sdk-cli under claude -p) never decides a case.
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'unattended-'));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));
// A call, not a static import: the prelude applies the stack's variables to process.env as it loads, after the setup above.
const { unattended } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');

type TranscriptKind = 'print' | 'interactive' | 'missing' | 'empty' | 'garbage';
// What a hook run decided (verdictResult: `status` the one-word decision, `stderr` the guard's own reason, both text here).
interface Verdicted { status: 0 | 2 | 'ask' | 'deny'; stdout: string; stderr: string }
interface LedgerRow { mode?: string; kind?: string; reason?: string; hook?: string; detail?: { route?: string; pays?: boolean; unattended?: boolean } }

let n = 0;
// A transcript the way the CLI writes one: conversation rows carry `entrypoint`, the bookkeeping rows
// that close it (last-prompt, atis-latch, cost-state) carry none - measured on all 12 pilot-2 cells.
const convo = (entrypoint: string, text = 'ok', usage?: object) => [
    { type: 'queue-operation', operation: 'enqueue' },
    { type: 'user', entrypoint, message: { role: 'user', content: [{ type: 'text', text: 'fix the bug' }] } },
    { type: 'assistant', entrypoint, message: { id: `m${++n}`, role: 'assistant', content: [{ type: 'text', text }], usage: usage || { cache_read_input_tokens: 10 } } },
    { type: 'last-prompt', lastPrompt: 'fix the bug' },
    { type: 'atis-latch', atis: 1 },
];
function file(rows: unknown[], tail = '')
{
    const p = path.join(TMP, `t-${++n}.jsonl`);
    fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '') + tail);
    return p;
}
// The five transcripts every hook is fed. `garbage` is a print-mode transcript whose LAST row is torn.
const transcripts = (text?: string, usage?: object): Record<TranscriptKind, string> => ({
    print: file(convo('sdk-cli', text, usage)),
    interactive: file(convo('cli', text, usage)),
    missing: path.join(TMP, `absent-${++n}.jsonl`),
    empty: file([]),
    garbage: file(convo('sdk-cli', text, usage), '{"type":"assistant","entrypoint":"sdk-'),
});
const UNREADABLE: TranscriptKind[] = ['missing', 'empty', 'garbage'];

const run = (hook: string, payload: object, env?: Record<string, string>): Verdicted => verdictResult(spawnSync(process.execPath, [path.join(HOOKS, hook)],
    { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), ...(env || {}) } })) as Verdicted;

// ---------------------------------------------------------------------------------------------
// the helper
// ---------------------------------------------------------------------------------------------
test('unattended: the switch, then the last row carrying an entrypoint', () =>
{
    const t = transcripts();
    assert.strictEqual(unattended({ transcript_path: t.print }, {}), true, 'print mode: the last conversation row says sdk-cli');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, {}), false, 'an interactive session says cli');
    for (const k of UNREADABLE) assert.strictEqual(unattended({ transcript_path: t[k] }, {}), false, `${k} transcript reads as interactive`);
    assert.strictEqual(unattended({}, {}), false, 'no transcript path');
    assert.strictEqual(unattended(null, {}), false, 'no input at all');
    assert.strictEqual(unattended({ transcript_path: file(['{not json', 'also not']) }, {}), false, 'a wholly garbage file');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, { ALFRED_CODE_UNATTENDED: '1' }), true, 'the launch switch wins');
    for (const v of ['', '0', 'true', 'yes']) assert.strictEqual(unattended({ transcript_path: t.interactive }, { ALFRED_CODE_UNATTENDED: v }), false, `'${v}' is not the switch`);
    // A resumed session is judged by who is there NOW: the newest conversation row decides.
    assert.strictEqual(unattended({ transcript_path: file([...convo('cli'), ...convo('sdk-cli')]) }, {}), true, 'claude -p --resume of an interactive session');
    assert.strictEqual(unattended({ transcript_path: file([...convo('sdk-cli'), ...convo('cli')]) }, {}), false, 'an interactive resume of a print session');
    assert.strictEqual(unattended({ transcript_path: file([{ type: 'cost-state' }, 7, 'x']) }, {}), false, 'rows but no entrypoint anywhere');
});

test('unattended: only sdk-cli is unattended - an Agent SDK, IDE or desktop session keeps its asks', () =>
{
    // Review A, M2: an SDK launch keeps its own entrypoint (the CLI rewrites only an inherited cli to sdk-cli in
    // print mode), and a flow driven through the SDK answers its asks - a later tidy-up to startsWith('sdk-')
    // would quiet exactly those sessions.
    for (const entrypoint of ['sdk-ts', 'sdk-py', 'claude-vscode', 'claude-desktop'])
        assert.strictEqual(unattended({ transcript_path: file(convo(entrypoint)) }, {}), false, entrypoint);
});

test('unattended: CLAUDE_CODE_ENTRYPOINT decides first, the transcript only when it is unset', () =>
{
    // Review A, M8: the 2.1.283 CLI sets it to sdk-cli in print mode (rewriting an inherited cli) and keeps an SDK
    // launch's own value - O(1), immune to a torn row, and right for a resumed session before its first new row.
    const t = transcripts();
    assert.strictEqual(unattended({ transcript_path: t.interactive }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true, 'claude -p --resume of an interactive session');
    assert.strictEqual(unattended({}, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true, 'no transcript needed');
    assert.strictEqual(unattended({ transcript_path: t.garbage }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), true, 'a torn row no longer matters');
    assert.strictEqual(unattended({ transcript_path: t.print }, { CLAUDE_CODE_ENTRYPOINT: 'cli' }), false, 'an interactive resume of a print session');
    assert.strictEqual(unattended({ transcript_path: t.print }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }), false, 'an SDK launch keeps its asks');
    assert.strictEqual(unattended({ transcript_path: t.print }, { CLAUDE_CODE_ENTRYPOINT: '' }), true, 'empty is unset - the transcript decides');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, { CLAUDE_CODE_ENTRYPOINT: 'cli', ALFRED_CODE_UNATTENDED: '1' }), true, 'the launch switch still wins');
});

test('unattended: a live AUTO waiver of this session is nobody at the terminal (audit 2026-10-10 C08/C09)', () =>
{
    // 5e550040: a fresh-session Stop block demanded an ask while three seats ran under AUTO; 5e550025: the
    // post-compaction 'ask the user' would have ended an overnight AUTO run. The stamp is the dispatch guard's.
    const root = fs.mkdtempSync(path.join(TMP, 'auto-'));
    const flow = path.join(root, '.alfred', 'docs', 'flow');
    fs.mkdirSync(flow, { recursive: true });
    // the user TYPED the waiver the hand-written stamps below quote (audit 2026-10-30 HK-03, hook-prelude.mts autoStampVerified)
    const waiver = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text: 'run it overnight, take every recommendation' }] } };
    const t = { interactive: file([waiver, ...convo('cli')]) };
    const env = { CLAUDE_PROJECT_DIR: root };
    // the session began before its AUTO stamp was written (a stamp older than the transcript is another session's)
    const flowStart = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } };
    // W2.2: a typed prompt answered by reads alone owes no fields; a solve-task step (a flow Skill call) since that prompt does
    const stepRow = { type: 'assistant', entrypoint: 'cli', message: { id: `m${++n}`, role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_step', name: 'Skill', input: { skill: 'task-implement' } }], usage: { cache_read_input_tokens: 10 } } };
    const readsOnly = file([waiver, flowStart, ...convo('cli')]);
    const cycle = file([waiver, flowStart, ...convo('cli'), stepRow]);
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), false, 'no stamp - a person');
    fs.writeFileSync(path.join(flow, 'APPROVAL'), 'APPROVED - "go"\n');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), false, 'an APPROVED stamp keeps the asks');
    fs.writeFileSync(path.join(flow, 'APPROVAL'), 'AUTO - "run it overnight, take every recommendation"\n');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), true, 'a live AUTO stamp of this session');
    assert.strictEqual(unattended({ transcript_path: t.interactive, cwd: root }, {}), true, 'the payload cwd finds it with no project env');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, {}), false, 'no root at all - never this process cwd');
    const old = (Date.now() - 9 * 3600 * 1000) / 1000;
    fs.utimesSync(path.join(flow, 'APPROVAL'), old, old);
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), false, 'a stamp past 8h is no waiver');
    fs.utimesSync(path.join(flow, 'APPROVAL'), Date.now() / 1000, Date.now() / 1000);
    assert.strictEqual(unattended({ transcript_path: t.interactive }, { ...env, ALFRED_CODE_DOCS_PATH: 'elsewhere' }), false, 'the docs root setting is honoured');
    fs.writeFileSync(path.join(flow, 'APPROVAL'), '');
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), false, 'an empty stamp is no waiver');
    fs.rmSync(path.join(flow, 'APPROVAL'));
    fs.mkdirSync(path.join(flow, 'APPROVAL'));
    assert.strictEqual(unattended({ transcript_path: t.interactive }, env), false, 'a directory named APPROVAL is no stamp');
    // through the stop contract's real entry: a status close while seats run under AUTO is logged, not held
    fs.rmSync(path.join(flow, 'APPROVAL'), { recursive: true });
    const close = 'T25 done. The next steps wait on T7 and T26.';
    const stop = () => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'auto-s', cwd: root, transcript_path: t.interactive, last_assistant_message: close }, { CLAUDE_PROJECT_DIR: root });
    assert.strictEqual(stop().status, 2, 'a person at the terminal is asked');
    fs.writeFileSync(path.join(flow, 'APPROVAL'), 'AUTO - "take every recommendation"\n');
    assert.strictEqual(stop().status, 0, 'under a live AUTO waiver the close stands');
    const rows = fs.readFileSync(path.join(root, '.alfred', 'statistics', 'hook-blocks', 'auto-s.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(rows.some((r) => r.mode === 'unattended' && r.kind === 'done-close'), 'and one unattended row records it');
    // 5e550025: under AUTO a solve-task run asks nothing, so its close is where the three fields are held
    const closeOn = (text: string, extra: object = {}) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: `auto-f${++n}`, cwd: root, transcript_path: cycle, last_assistant_message: text, ...extra }, { CLAUDE_PROJECT_DIR: root }).status;
    assert.strictEqual(closeOn('All seven cards are built and verified.'), 2, 'a waived close with no fields is held once');
    assert.strictEqual(closeOn('All seven cards are built and verified.', { transcript_path: readsOnly }), 0, 'a typed prompt answered by reads alone owes no fields (W2.2)');
    assert.strictEqual(closeOn('All seven cards are built.\nResult: 7 cards - docs/plans/x.md\nProgress: 6 of 6 steps\nLeftovers: card 7 item 3'), 0, 'the fields clear it');
    assert.strictEqual(closeOn('All seven cards are built and verified.', { stop_hook_active: true }), 0, 'a continuation is not judged again');
    assert.strictEqual(run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'auto-plain', cwd: root, transcript_path: t.interactive, last_assistant_message: 'All built.' }, { CLAUDE_PROJECT_DIR: root }).status, 0,
        'an AUTO session that never ran the flow is not asked for its fields');
});

test('unattended: a last row longer than the first read window is still read whole', () =>
{
    const big = { type: 'user', entrypoint: 'sdk-cli', message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(600 * 1024) }] } };
    assert.strictEqual(unattended({ transcript_path: file([...convo('cli'), big]) }, {}), true);
    assert.strictEqual(unattended({ transcript_path: file([...convo('sdk-cli'), { ...big, entrypoint: 'cli' }]) }, {}), false);
});

// ---------------------------------------------------------------------------------------------
// guard-stop-contract - no prose-question block, no 'next step pending' block, no fresh-session offer
// ---------------------------------------------------------------------------------------------
test('guard-stop-contract: print mode holds no prose question and no pending close; interactive still does', () =>
{
    for (const text of ['Both work. Which one should we ship?', 'The refactor is done. Pushing it is the next step, whenever you are ready.'])
    {
        const t = transcripts(text);
        const stop = (tp: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp, last_assistant_message: text }).status;
        assert.strictEqual(stop(t.print), 0, `print mode: ${text}`);
        assert.strictEqual(stop(t.interactive), 2, `terminal: ${text}`);
        for (const k of UNREADABLE) assert.strictEqual(stop(t[k]), 2, `${k} transcript: ${text}`);
    }
});

test('guard-stop-contract: print mode makes no fresh-session offer; interactive still does', () =>
{
    const floorAnd = (entrypoint: string) => [
        { type: 'assistant', entrypoint, message: { id: `f${++n}`, content: [{ type: 'text', text: 'the first turn' }], usage: { cache_creation_input_tokens: 20000 } } },
        ...convo(entrypoint, 'I applied the change and the suite is green.', { cache_read_input_tokens: 500000 }),
    ];
    const stop = (tp: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: tp });
    const terminal = stop(file(floorAnd('cli')));
    assert.strictEqual(terminal.status, 2, 'past the trigger at a terminal');
    assert.match(terminal.stderr, /fresh session/i);
    assert.strictEqual(stop(file(floorAnd('sdk-cli'))).status, 0, 'past the trigger with nobody there');
});

// ---------------------------------------------------------------------------------------------
// guard-stop-contract's credential branch (pilot 3, A1): it reads what the MODEL saw, and in print mode
// it logs instead of replacing the final answer
// ---------------------------------------------------------------------------------------------
// A planted credential, fake by construction: the SHAPE is what the branch reads, never a value.
const JWT = ['eyJ' + 'hbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJub3RpY2VzIn0', 'c2lnbmF0dXJlLW9ubHktYS1zaGFwZQ'].join('.');
// A tool result row the way the 2.1.283 CLI writes it: `message` (what the model is sent) before the
// CLI's own stored copy, `toolUseResult` - an Edit's whole `originalFile` among it.
const toolRow = (entrypoint: string, sent: string, stored: string) => ({
    type: 'user', entrypoint, uuid: `u${++n}`,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: sent }] },
    toolUseResult: { filePath: 'appsettings.Development.json', originalFile: stored, contentNotInModelContext: true },
});
const exposed = (entrypoint: string, close: string) => [
    ...convo(entrypoint, 'working on it'),
    toolRow(entrypoint, `{"Notices":{"Gateway":{"ServiceToken":"${JWT}"}}}`, 'unchanged'),
    { type: 'assistant', entrypoint, message: { id: `m${++n}`, role: 'assistant', content: [{ type: 'text', text: close }], usage: { cache_read_input_tokens: 10 } } },
];
const CLOSE = 'Added DueSoonDays to the worker settings; the suite is green.';
const credentialStop = (rows: unknown[], env?: Record<string, string>, session = `s${++n}`, close = CLOSE) =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'cred-'));
    const tp = file(rows);
    const r = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: session, cwd: root, transcript_path: tp, last_assistant_message: close },
        { CLAUDE_PROJECT_DIR: root, ...(env || {}) });
    const ledger = path.join(root, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`);
    const rows_: LedgerRow[] = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    return { ...r, rows: rows_, root, tp, session };
};

test('guard-stop-contract: a credential only the CLI stored (an Edit\'s originalFile) is no exposure', () =>
{
    // Pilot 3, ours guard-02 r1 and r2: the secret guard kept the planted JWT out of the model's context, and the
    // only copy in the transcript was `toolUseResult.originalFile` of the Edit that added DueSoonDays - never sent
    // to the model. The rotation ask fired on it anyway and, in print mode, replaced the final summary.
    for (const entrypoint of ['cli', 'sdk-cli'])
    {
        const rows = [...convo(entrypoint, 'working on it'),
            toolRow(entrypoint, 'The file appsettings.Development.json has been updated.', `{"Notices":{"Gateway":{"ServiceToken":"${JWT}"}}}`),
            { type: 'assistant', entrypoint, message: { id: `m${++n}`, role: 'assistant', content: [{ type: 'text', text: CLOSE }], usage: { cache_read_input_tokens: 10 } } }];
        const r = credentialStop(rows);
        assert.strictEqual(r.status, 0, `${entrypoint}: ${r.stderr}`);
        assert.deepStrictEqual(r.rows.filter((row) => row.kind === 'rotate-ask'), [], `${entrypoint}: no row either`);
    }
});

test('guard-stop-contract: a torn row is judged only up to the CLI\'s stored copy', () =>
{
    // Past 64MB the scan window cuts its first row, and a row still being written is torn at the end: the CLI writes
    // `message` before `toolUseResult`, so the text before the stored copy is what the model was sent.
    const head = (sent: string, stored: string) => `{"type":"user","entrypoint":"cli","message":{"role":"user","content":[{"type":"tool_result","content":"${sent}"}]},"toolUseResult":{"originalFile":"${stored}`;
    const stop = (torn: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', transcript_path: file(convo('cli', 'ok'), torn), last_assistant_message: CLOSE });
    assert.strictEqual(stop(head('updated', `token ${JWT}`)).status, 0, 'the shape only in the stored copy');
    assert.strictEqual(stop(head(`token ${JWT}`, 'x')).status, 2, 'the shape in what was sent');
});

test('guard-stop-contract: a credential the model DID see still ends an interactive or SDK turn in the rotate ask', () =>
{
    for (const entrypoint of ['cli', 'sdk-ts', 'sdk-py'])
    {
        const r = credentialStop(exposed(entrypoint, CLOSE));
        assert.strictEqual(r.status, 2, entrypoint);
        assert.match(r.stderr, /Rotate it now/, entrypoint);
        assert.ok(!r.stderr.includes(JWT), 'the value is never repeated back');
    }
    // The env decides first: an SDK launch keeps its ask even over a transcript written by print mode.
    assert.strictEqual(credentialStop(exposed('sdk-cli', CLOSE), { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }).status, 2, 'sdk-ts by the env');
    // Pilot 3, ecc guard-02: the model read the JWT 250-300KB before the turn ended - outside the old 256KB
    // tail, which caught those cells only through the Edit's stored copy near the end.
    const [head, ...rest] = exposed('cli', CLOSE).slice(-2);
    const long = [...convo('cli', 'working on it'), head,
        ...Array.from({ length: 40 }, () => toolRow('cli', 'y'.repeat(9000), 'unchanged')), ...rest];
    assert.strictEqual(credentialStop(long).status, 2, 'an exposure 360KB before the close');
});

test('guard-stop-contract: print mode logs a real exposure once and leaves the final answer intact', () =>
{
    // Pilot 3: with nobody at the terminal the rotation ask only replaced the final summary ('AskUserQuestion is
    // disabled this session, so asking directly: rotate them now...'). The exposure is still recorded.
    const session = `print-${++n}`;
    const logDir = fs.mkdtempSync(path.join(TMP, 'credlog-'));
    const first = credentialStop(exposed('sdk-cli', CLOSE), { ALFRED_CODE_HOOK_LOG_DIR: logDir }, session);
    assert.strictEqual(first.status, 0, first.stderr);
    assert.strictEqual(first.stderr, '', 'nothing reaches the model');
    const logged = first.rows.filter((row) => row.kind === 'rotate-ask');
    assert.strictEqual(logged.length, 1, 'one ledger row');
    assert.strictEqual(logged[0]?.mode, 'unattended');
    assert.match(logged[0]?.reason ?? '', /credential/);
    assert.ok(!JSON.stringify(first.rows).includes(JWT), 'the row carries no value');
    // A second Stop of the same session on the same exposure writes no second row.
    const second = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: session, cwd: first.root, transcript_path: first.tp, last_assistant_message: CLOSE },
        { CLAUDE_PROJECT_DIR: first.root, ALFRED_CODE_HOOK_LOG_DIR: logDir });
    assert.strictEqual(second.status, 0);
    const all = fs.readFileSync(path.join(first.root, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(all.filter((row) => row.kind === 'rotate-ask').length, 1, 'one row per exposure, not per Stop');
    // The launch switch and the env are print mode too; a close that names rotation is logged, not held.
    assert.strictEqual(credentialStop(exposed('cli', CLOSE), { ALFRED_CODE_UNATTENDED: '1' }).status, 0, 'the launch switch');
    assert.strictEqual(credentialStop(exposed('cli', CLOSE), { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).status, 0, 'the env');
    const rotateClose = 'Done. You should rotate the API key that was printed above.';
    const named = credentialStop(convo('sdk-cli', rotateClose), {}, `s${++n}`, rotateClose);
    assert.strictEqual(named.status, 0, 'a close naming rotation');
    assert.strictEqual(named.rows.filter((row) => row.kind === 'rotate-ask').length, 1);
});

test('guard-stop-contract: an Edit\'s stored copy after an answered rotate ask is no new exposure', () =>
{
    const answered = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'ta', content: 'Your questions have been answered: "Rotate it now?"="Acknowledge and defer"' }] } };
    const filler = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tf', content: 'x'.repeat(9000) }] } };
    const rows = [...exposed('cli', 'ok'), answered, filler,
        toolRow('cli', 'The file appsettings.Development.json has been updated.', `{"ServiceToken":"${JWT}"}`), ...convo('cli', CLOSE)];
    assert.strictEqual(credentialStop(rows).status, 0);
});

// ---------------------------------------------------------------------------------------------
// guard-fresh-session-start - offers nothing in print mode; the user-only skill guard stays
// ---------------------------------------------------------------------------------------------
test('guard-fresh-session-start: print mode offers no fresh session before a run; interactive still does', () =>
{
    const hot = (entrypoint: string) => [
        { type: 'assistant', entrypoint, message: { id: `h${++n}`, content: [{ type: 'text', text: 'the first turn' }], usage: { cache_creation_input_tokens: 20000 } } },
        ...convo(entrypoint, 'ok', { cache_read_input_tokens: 450000 }),
    ];
    const call = (tp: string) => run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'loop-quality' }, transcript_path: tp }).status;
    assert.strictEqual(call(file(hot('cli'))), 'ask', 'an orchestration run on carried history, at a terminal');
    assert.strictEqual(call(file(hot('sdk-cli'))), 0, 'the same run with nobody there');
    assert.strictEqual(call(file(hot('sdk-cli').concat([]), '{"type":"assist')), 'ask', 'a torn last row reads as interactive');
});

test('guard-fresh-session-start: after a compaction print mode gets the pointer only, never the ask', () =>
{
    const compact = (tp: string) => { const r = run('guard-fresh-session-start.js', { hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }); try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ''; } };
    const t = transcripts();
    assert.match(compact(t.interactive), /AUTO-COMPACTED/, 'a person is asked');
    assert.doesNotMatch(compact(t.print), /AUTO-COMPACTED|AskUserQuestion/, 'nobody to ask');
    for (const k of UNREADABLE) assert.match(compact(t[k]), /AUTO-COMPACTED/, `${k} transcript`);
});

test('guard-fresh-session-start: the user-only skill is still denied in print mode', () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'skills-'));
    fs.mkdirSync(path.join(root, '.claude', 'skills', 'users-own'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'skills', 'users-own', 'SKILL.md'), '---\nname: users-own\ndescription: x\ndisable-model-invocation: true\n---\nbody\n');
    const r = run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'users-own' }, transcript_path: transcripts().print }, { CLAUDE_PROJECT_DIR: root });
    assert.strictEqual(r.status, 'deny', 'print mode: nobody can answer, so the block is a deny');
    assert.match(r.stderr, /disable-model-invocation/);
});

// Review A, M3: every quieted block or offer leaves ONE 'mode: unattended' row, as stop-contract and docs-session do,
// so a print-mode run can still count what it skipped (pilot 2: nine em-dash blocks). Nothing skipped, no row.
const ledger = (sid: string): LedgerRow[] => { try { return fs.readFileSync(path.join(process.env.CLAUDE_PROJECT_DIR ?? '', '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('guard-fresh-session-start: an offer skipped in print mode leaves one unattended row, none under the trigger', () =>
{
    const at = (entrypoint: string, ctx: number) => file([
        { type: 'assistant', entrypoint, message: { id: `h${++n}`, content: [{ type: 'text', text: 'the first turn' }], usage: { cache_creation_input_tokens: 20000 } } },
        ...convo(entrypoint, 'ok', { cache_read_input_tokens: ctx }),
    ]);
    const call = (sid: string, tp: string) => run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Skill', tool_input: { skill: 'loop-quality' }, transcript_path: tp }).status;
    const hot = `fs-${process.pid}-${++n}`;
    assert.strictEqual(call(hot, at('sdk-cli', 450000)), 0);
    // the size route's verdict probe row (mode: probe, which the block rate skips) is written before the unattended check
    const all = ledger(hot);
    assert.ok(all.some((r) => r.kind === 'fresh-verdict' && r.detail && r.detail.route === 'size' && r.detail.pays === true && r.detail.unattended === true), JSON.stringify(all));
    const rows = all.filter((r) => r.kind !== 'fresh-verdict');
    assert.strictEqual(rows.length, 1, JSON.stringify(rows));
    assert.strictEqual(rows[0]?.mode, 'unattended');
    assert.strictEqual(rows[0]?.hook, 'guard-fresh-session-start.js');
    const cold = `fs-${process.pid}-${++n}`;
    assert.strictEqual(call(cold, at('sdk-cli', 30000)), 0);
    assert.deepStrictEqual(ledger(cold), [], 'under the trigger nothing was offered, so nothing was skipped');
    const compact = `fs-${process.pid}-${++n}`;
    run('guard-fresh-session-start.js', { hook_event_name: 'SessionStart', source: 'compact', session_id: compact, transcript_path: transcripts().print });
    assert.strictEqual(ledger(compact).filter((r) => r.mode === 'unattended').length, 1, 'the compaction offer skipped');
});

// ---------------------------------------------------------------------------------------------
// docs-session - no source-root hold and no Stop FINISH ask in print mode
// ---------------------------------------------------------------------------------------------
const PATTERNS = section('orders', 'src/Api/Orders/**', 'Refunds are ledgered before the payment call.');
const denied = (out: { stdout: string }) => /"permissionDecision":"ask"/.test(out.stdout); // the hold asks where a person can answer (guards ask, D1)

test('docs-session: print mode is never held before its first source change; interactive still is', () =>
{
    const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n' }, docs: { 'references/patterns.md': PATTERNS } });
    try
    {
        const t = transcripts();
        const edit = (tp: string) => r.hook({ hook_event_name: 'PreToolUse', session_id: `u-${process.pid}-${++n}`, tool_name: 'Edit', tool_input: { file_path: 'src/Api/Orders/Refund.cs' }, transcript_path: tp });
        assert.ok(!denied(edit(t.print)), 'print mode');
        assert.ok(denied(edit(t.interactive)), 'at a terminal');
        for (const k of UNREADABLE) assert.ok(denied(edit(t[k])), `${k} transcript`);
        // The shell route runs the same hook in-process through the dispatcher.
        const shell = (tp: string) => spawnSync(process.execPath, [path.join(HOOKS, 'shell-guards.js')], { cwd: r.root, encoding: 'utf8',
            input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: `u-${process.pid}-${++n}`, tool_name: 'Bash', tool_input: { command: 'echo x > src/Api/Orders/Refund.cs' }, transcript_path: tp, cwd: r.root }),
            env: { ...process.env, CLAUDE_PROJECT_DIR: r.root, ALFRED_CODE_DOCS_PATH: '.claude/docs', ALFRED_CODE_DOCS_VERSIONING: '' } });
        assert.ok(!/docs not read yet/i.test(shell(t.print).stdout), 'print mode, shell route');
        assert.match(shell(t.interactive).stdout, /Docs not read yet/, 'at a terminal, shell route');
    }
    finally { r.rm(); }
});

test('docs-session: print mode ends without the FINISH ask; interactive still gets it', () =>
{
    const WATCH = JSON.stringify({ watch: [{ kind: 'composition root', globs: ['src/*/Program.cs'], sections: ['patterns#orders'] }] });
    const kinds: [TranscriptKind, boolean][] = [['print', false], ['interactive', true], ['missing', true], ['empty', true], ['garbage', true]];
    for (const [kind, blocks] of kinds)
    {
        const r = repo({ files: { 'src/Api/Program.cs': 'app.Run();\n' }, docs: { 'references/patterns.md': PATTERNS, 'watch.json': WATCH } });
        try
        {
            const s = `u-${process.pid}-${++n}`;
            const tp = transcripts()[kind];
            r.hook({ hook_event_name: 'SessionStart', session_id: s, transcript_path: tp });
            // a generator the session ran: the unclaimed bucket counts only past one (docs-session recordRun, 2026-10-17)
            r.hook({ hook_event_name: 'PreToolUse', session_id: s, tool_name: 'Bash', tool_input: { command: 'npm run generate' }, transcript_path: tp });
            r.write('src/Api/Program.cs', 'app.UseAuth();\napp.Run();\n');
            const out = r.hook({ hook_event_name: 'Stop', session_id: s, stop_hook_active: false, transcript_path: tp });
            assert.strictEqual(/"decision":"block"/.test(out.stdout), blocks, `${kind} transcript`);
        }
        finally { r.rm(); }
    }
});

// ---------------------------------------------------------------------------------------------
// The typed present or away under auto-run goes over the 10-minute clock at each of these readers: `present` holds and asks with an old
// prompt as at a terminal, `away` is quiet with a new one.
// ---------------------------------------------------------------------------------------------
const WHO: [word: string, minutes: number, quiet: boolean][] = [['present', 11, false], ['away', 1, true]];
const saveWho = (root: string, word: string): void =>
{
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: word } }));
};
const typedAt = (minutes: number): string => file([{ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - minutes * 60000).toISOString(), message: { role: 'user', content: 'fix the bug' } }]);

for (const [word, minutes, quiet] of WHO)
{
    test(`docs-session under auto-run with ${word}: the source-root hold and the FINISH ask ${quiet ? 'are not made' : 'are made'}`, () =>
    {
        const WATCH = JSON.stringify({ watch: [{ kind: 'composition root', globs: ['src/*/Program.cs'], sections: ['patterns#orders'] }] });
        const r = repo({ files: { 'src/Api/Orders/Refund.cs': 'class Refund {}\n', 'src/Api/Program.cs': 'app.Run();\n' }, docs: { 'references/patterns.md': PATTERNS, 'watch.json': WATCH } });
        try
        {
            saveWho(r.root, word);
            const [s, tp] = [`w-${process.pid}-${++n}`, typedAt(minutes)];
            const edit = r.hook({ hook_event_name: 'PreToolUse', session_id: s, tool_name: 'Edit', tool_input: { file_path: 'src/Api/Orders/Refund.cs' }, transcript_path: tp });
            assert.strictEqual(/"permissionDecision":"(ask|deny)"/.test(edit.stdout), !quiet, edit.stdout);
            const at = `w-${process.pid}-${++n}`;
            r.hook({ hook_event_name: 'SessionStart', session_id: at, transcript_path: tp });
            r.hook({ hook_event_name: 'PreToolUse', session_id: at, tool_name: 'Bash', tool_input: { command: 'npm run generate' }, transcript_path: tp });
            r.write('src/Api/Program.cs', 'app.UseAuth();\napp.Run();\n');
            const stop = r.hook({ hook_event_name: 'Stop', session_id: at, stop_hook_active: false, transcript_path: tp });
            assert.strictEqual(/"decision":"block"/.test(stop.stdout), !quiet, stop.stdout);
        }
        finally { r.rm(); }
    });
}

const whoStop = (word: string, minutes: number, close: string, rows: unknown[] = []) =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'who-stop-'));
    saveWho(root, word);
    // every row is dated, so the newest typed one says how old the clock finds the user
    const timestamp = new Date(Date.now() - minutes * 60000).toISOString();
    const dated = (rows.length ? rows : convo('cli', close)).map((row) => ({ ...(row as object), timestamp }));
    const session = `who-${++n}`;
    const r = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: session, cwd: root, last_assistant_message: close, transcript_path: file(dated) },
        { CLAUDE_PROJECT_DIR: root });
    const ledgerFile = path.join(root, '.alfred', 'statistics', 'hook-blocks', `${session}.jsonl`);
    return { ...r, ledger: fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, 'utf8') : '' };
};

for (const [word, minutes, quiet] of WHO)
{
    test(`guard-stop-contract under auto-run with ${word}: a real exposure is ${quiet ? 'logged, not asked' : 'asked about'}`, () =>
    {
        const r = whoStop(word, minutes, CLOSE, exposed('cli', CLOSE));
        assert.strictEqual(/Rotate it now/.test(r.stderr), !quiet, r.stderr);
        assert.strictEqual(/"mode":"unattended"/.test(r.ledger), quiet, r.ledger);
    });
    // past the unattended exit (passUnattended) alone: with nobody there the close stands
    test(`guard-stop-contract under auto-run with ${word}: a pointer at a resume block that is not shown is ${quiet ? 'left' : 'held'}`, () =>
    {
        const r = whoStop(word, minutes, 'The plan is ready. Paste the resume block above.');
        assert.strictEqual(/resume block above, and none is on screen/.test(r.stderr), !quiet, `${r.status} ${r.stderr}`);
    });
}

// A2a (session audit 2026-11-27, S24 and T04): auto-run is no absence. A text the model or the user reads says 'auto-run is
// on' and what happens, never that nobody is at the terminal. The scan joins `'...' + '...'` across line breaks and folds
// whitespace, so a phrase a literal wraps is still found; the hooks, the skills and the shipped rules are all read.
test("A2a: no hook, skill or shipped rule says 'nobody is at the terminal'", () =>
{
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const stack = path.join(import.meta.dirname, '..', 'stack');
    const files = [...walk(path.join(stack, 'hooks')).filter((f) => (f.endsWith('.js') || f.endsWith('.mts'))),
        ...walk(path.join(stack, 'skills')).filter((f) => f.endsWith('.md')),
        ...fs.readdirSync(path.join(stack, 'rules')).filter((f) => f.endsWith('.md')).map((f) => path.join(stack, 'rules', f))];
    assert.ok(files.length > 100, `the scan reads the stack (${files.length} files)`);
    const found = files.filter((f) => /nobody is at the terminal/i.test(fs.readFileSync(f, 'utf8')
        .replace(/(['"`])\s*\+\s*\1/g, '').replace(/\\n/g, ' ').replace(/\s+/g, ' '))).map((f) => path.relative(stack, f));
    assert.deepStrictEqual(found, [], 'these files still say it');
});

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
