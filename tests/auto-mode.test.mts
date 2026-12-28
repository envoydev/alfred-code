// auto-run (the mode-commands spec, 2026-11-12, and its v2 stage 3; stack-modes before it, 2026-10-27; was auto-mode, the
// user's ruling of 2026-10-14): `/alfred-code:mode:auto-run on`, typed alone on its line, saves ALFRED_CODE_AUTO_RUN=1 in the
// project's .claude/settings.local.json, so auto-run holds for the checkout, new sessions included, and no stamp is written;
// a typed /mode-auto-run <request> still writes the AUTO stamp naming its session. Each typed family command under the mode
// opens a run marker; the stop contract answers each ask that marks one Recommended option and sends a Stop back while the
// marker stands, until the run's close - the Stop hook then removes the marker. `/alfred-code:mode:auto-run off` alone ends
// the mode. Saving ALFRED_CODE_AUTO_COMPACT=1 seeds each model's auto-compact window (writeModes, stack/hooks/mode-settings.mts),
// because Claude Code reads that key when claude launches (measured 2026-10-14: written mid-session it changed nothing; set
// before the start it compacted at 76k of a 100k window). Every hook case runs through the hook's real entry.
import test from 'node:test';
import { contextOf, isolateHookSuite, foreignWords, verdictResult } from '../scripts/hook-test-env.mts'; // another script's text, generated from code points
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Ledger } from '../scripts/install/stamp-command.mts';
// Each typed prompt carries its own prompt_id (code.claude.com/docs/en/hooks, 'Common input fields'); a test of one prompt
// expanded twice passes the same one.
import { randomUUID } from 'node:crypto';
import environment from '../meta/environment.json' with { type: 'json' };
import { autoStamp, marker, nextId, openRun, transcript as fixtureTranscript } from './auto-run-fixture.mts';
const require = createRequire(import.meta.url);
isolateHookSuite();
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-mode-'));
// Out of TMP first: Windows refuses to remove the folder a process stands in (EBUSY).
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
// With no project dir the prelude reads the variables of the project the cwd sits in, at load and in every hook it
// spawns: run from a temp dir, so this checkout's own mode switches (its local settings) never decide a case.
process.chdir(TMP);
const { approvalStamp, autoStampLive, autoRunFor, AWAY_AFTER_MS, pluginWalkNow, pluginWalkOf, unattended, userAway } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
const settings = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
const { valueHash, renderLedger, readLedger } = require('../scripts/install/stamp-command.mts') as typeof import('../scripts/install/stamp-command.mts');

type Env = NodeJS.ProcessEnv;
type Row = Record<string, unknown>;
interface Project { root: string; gate: string; legacy: string; blocks: string; env?: Env }
interface LedgerRow { kind?: string; reason?: string; mode?: string; detail?: { answers?: unknown; branch?: string; clause?: string; skill?: string; count?: unknown } }
interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }
interface Result { status: ReturnType<typeof verdictResult>['status']; stdout: string; stderr: string }

function project(): Project
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    // 2.8.0 layout: the stamp lives in <data root>/state/approvals/; `legacy` is the pre-2.8.0 flow/ one a 2.7.0 copy writes
    const approvals = path.join(root, '.alfred', 'state', 'approvals');
    fs.mkdirSync(approvals, { recursive: true });
    return { root, gate: path.join(approvals, 'APPROVAL'), legacy: path.join(root, '.alfred', 'docs', 'flow', 'APPROVAL'), blocks: path.join(root, '.alfred', 'statistics', 'hook-blocks') };
}
const transcript = (rows: Row[] = [], model = 'claude-opus-5-5', ctx = 30000): string => fixtureTranscript(TMP, rows, model, ctx);
// The window keys an install seeds (absent-only, meta/environment.json): an unset tier reads as the default's trigger.
const WINDOW_SEEDS = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '400000', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '280000',
    ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '180000', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '180000' };
const run = (hook: string, payload: Row, env: Env = {}): Result =>
{
    const spawned = spawnSync(process.execPath, [path.join(HOOKS, hook)],
        { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, ...WINDOW_SEEDS, ALFRED_CODE_HOOK_LOG_DIR: env.ALFRED_CODE_HOOK_LOG_DIR || fs.mkdtempSync(path.join(TMP, 'log-')), ...env } });
    // A hook answers with exit 0 or 2; verdictResult reads any other exit - a crash included - as a silent 0.
    assert.ok(spawned.status === 0 || spawned.status === 2, `${hook} exited ${String(spawned.status)}: ${spawned.stderr}`);
    const verdict = verdictResult(spawned);
    return { ...verdict, stdout: spawned.stdout, stderr: String(verdict.stderr) };
};
const rows = (p: Project, sid: string): LedgerRow[] => { try { return fs.readFileSync(path.join(p.blocks, `${sid}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const sub = (p: Project, sid: string, prompt: string, t: string, env: Env = {}, extra: Row = {}) => run('guard-fresh-session-start.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: p.root, transcript_path: t, prompt, ...extra },
    { CLAUDE_PROJECT_DIR: p.root, ...(p.env || {}), ...env });

// ---------------------------------------------------------------------------------------------
// the stamp
// ---------------------------------------------------------------------------------------------
// Card item 11 (A11, a field session): under auto-run the stop contract logged 'skip: nobody is at the terminal'
// 28 s to 74 s after the user typed. A live stamp reads as away only once the newest typed prompt is 10 minutes old.
test('unattended: a live auto-run stamp is no absence while the user typed in the last 10 minutes (A11)', () =>
{
    const p = project();
    const env = { CLAUDE_PROJECT_DIR: p.root };
    const typedAt = (ms: number) => { const t = transcript(); const rows: Row[] = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        for (const r of rows) r.timestamp = new Date(Date.now() - ms).toISOString();
        fs.writeFileSync(t, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); return t; };
    autoStamp(p, 'a11');
    assert.strictEqual(AWAY_AFTER_MS, 600000);
    assert.strictEqual(unattended({ session_id: 'a11', transcript_path: typedAt(28 * 1000) }, env), false, 'typed 28 s ago: the user is there');
    assert.strictEqual(unattended({ session_id: 'a11', transcript_path: typedAt(9 * 60 * 1000) }, env), false, 'typed 9 min ago: still there');
    assert.strictEqual(unattended({ session_id: 'a11', transcript_path: typedAt(11 * 60 * 1000) }, env), true, 'typed 11 min ago: away');
    assert.strictEqual(unattended({ session_id: 'a11', transcript_path: typedAt(28 * 1000) }, { ...env, ALFRED_CODE_UNATTENDED: '1' }), true, 'the explicit switch still wins');
});

test('auto-mode stamp: one naming its session is that session\'s for the whole run, and never another\'s', () =>
{
    const p = project();
    const t = transcript();
    const env = { CLAUDE_PROJECT_DIR: p.root };
    autoStamp(p, 'sess-a');
    assert.strictEqual(autoStampLive({ session_id: 'sess-a', transcript_path: t }, env), true, 'its own session');
    assert.strictEqual(autoStampLive({ session_id: 'sess-b', transcript_path: t }, env), false, 'another session in the same project');
    assert.strictEqual(autoStampLive({ transcript_path: t }, env), false, 'a payload with no session');
    const old = (Date.now() - 30 * 3600 * 1000) / 1000;
    fs.utimesSync(p.gate, old, old);
    assert.strictEqual(autoStampLive({ session_id: 'sess-a', transcript_path: t }, env), true, 'past the 8h a hand-written stamp gets - an unattended loop outlives it');
    const week = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
    fs.utimesSync(p.gate, week, week);
    assert.strictEqual(autoStampLive({ session_id: 'sess-a', transcript_path: t }, env), false, 'a week is the backstop for a run that died without its close');
    // a hand-written stamp keeps its rules: 8h, and never older than the transcript
    fs.writeFileSync(p.gate, 'AUTO - "take every recommendation"\n');
    assert.strictEqual(autoStampLive({ session_id: 'sess-b', transcript_path: t }, env), true, 'a hand-written stamp is no one session\'s');
    fs.utimesSync(p.gate, old, old);
    assert.strictEqual(autoStampLive({ session_id: 'sess-b', transcript_path: t }, env), false, 'and lives 8h');
    const stamp = approvalStamp({ session_id: 'x' }, env);
    assert.ok(stamp !== null);
    assert.deepStrictEqual(Object.keys(stamp).sort(), ['file', 'first', 'live', 'mtimeMs', 'session', 'skill']);
    assert.strictEqual(approvalStamp({ session_id: 'x' }, { CLAUDE_PROJECT_DIR: fs.mkdtempSync(path.join(TMP, 'none-')) }), null, 'no stamp');
});

test('auto-mode stamp: a hand-written stamp a 2.7.0 skill copy put in the legacy flow/ is still read, the new path first (2.8.0)', () =>
{
    const p = project();
    const t = transcript();
    const env = { CLAUDE_PROJECT_DIR: p.root };
    fs.mkdirSync(path.dirname(p.legacy), { recursive: true });
    fs.writeFileSync(p.legacy, 'AUTO - "take every recommendation"\n');
    const legacy = approvalStamp({ session_id: 'sess-a', transcript_path: t }, env);
    assert.ok(legacy !== null);
    assert.strictEqual(legacy.file, p.legacy, 'only the legacy one exists');
    assert.strictEqual(autoStampLive({ session_id: 'sess-a', transcript_path: t }, env), true);
    autoStamp(p, 'sess-b');
    assert.strictEqual(approvalStamp({ session_id: 'sess-a', transcript_path: t }, env)?.file, p.gate, 'the new one wins when both exist');
    assert.strictEqual(autoStampLive({ session_id: 'sess-a', transcript_path: t }, env), false, 'and it names another session');
});

// ---------------------------------------------------------------------------------------------
// the start: guard-fresh-session-start.js
// ---------------------------------------------------------------------------------------------
const expand = (p: Project, sid: string, prompt: string, t: string, extra: Row = {}) => typedRun(p, sid, prompt, t, {}, extra);

test('auto-run start: after the mode command a typed flow command opens the run marker and gets the contract, and the fresh-session offer never fires', () =>
{
    const p = project();
    // 450k of a 1M window over a 20k first message: the size offer is due, and without auto-run it is made
    const big = transcript([], 'claude-opus-5-5', 450000);
    const plain = expand(p, 's1', '/loop-quality src/', big);
    assert.match(contextOf(plain), /Do NOT start the run yet/, 'the offer, without auto-run');
    assert.ok(!fs.existsSync(p.gate), 'and no stamp');
    autoOn(p, 's2', big);
    assert.ok(!fs.existsSync(p.gate), 'the mode command writes the variable, never a stamp');
    const before = rawMode(p);
    const auto = expand(p, 's2', '/loop-quality src/', big);
    assert.strictEqual(auto.status, 0);
    const said = contextOf(auto);
    assert.match(said, /^auto-run is ON for this \/loop-quality run/);
    assert.doesNotMatch(said, /Do NOT start the run yet/, 'the offer is never made under auto-run');
    for (const rule of [/\(Recommended\) option/, /Do not end a turn between steps/, /never push, merge, deploy or send anything out/, /fresh-session hand-off is never taken/,
        /never write an APPROVED or AUTO line over it/, /an unpushed commit is a Leftovers line/,
        /the Stop hook removes \.alfred\/state\/sessions\/AUTO-RUN-s2, which ends this run; never delete it yourself and never ask the user to; auto-run stays on, new sessions included, until \/alfred-code:mode:auto-run off/])
        assert.match(said, rule);
    assert.doesNotMatch(said, /delete \.alfred\/state\/approvals\/APPROVAL/, 'the close never deletes the stamp');
    assert.match(fs.readFileSync(marker(p, 's2'), 'utf8'), /^skill: loop-quality\nprompt: [0-9a-f]{12}\nat: \d{4}-/, 'and the run marker');
    assert.ok(!fs.existsSync(p.legacy), 'and nothing to the legacy flow/');
    // a second flow in the same session rides the variable: the mode file stays as it was
    assert.match(contextOf(expand(p, 's2', '/task-solve fix the cache', big)), /auto-run is ON for this \/task-solve run/);
    assert.strictEqual(rawMode(p), before, 'the mode file is kept');
    // every session in the checkout runs under it, another session's live transcript beside this one included (D4)
    const live = path.join(path.dirname(big), 's2.jsonl');
    fs.writeFileSync(live, '{}\n');
    assert.ok(modeLine(p, 's3', `${AUTO_CMD} on`, big).startsWith(AUTO_ON_LINE), 'the mode command is never refused for another session');
    assert.ok(!rows(p, 's3').some((r) => r.kind === 'auto-start-refused'), 'no refused row');
    assert.match(contextOf(expand(p, 's3', '/task-solve-cross', big)), /auto-run is ON for this \/task-solve-cross run/);
    assert.ok(!fs.existsSync(p.gate), 'and still no stamp');
    fs.rmSync(live, { force: true });
});

test('auto-run start: a retired flag, a prose word, a seat and a payload with no session start nothing; every family command runs under the session\'s stamp', () =>
{
    const t = transcript();
    const none = (prompt: string, extra?: Row) => { const p = project(); const r = expand(p, 'sx', prompt, t, extra); return !fs.existsSync(p.gate) && !/auto-run is ON/.test(contextOf(r)); };
    // a retired flag and the bare word start nothing: the flag gets its pointer at UserPromptSubmit (spec section 5)
    for (const prompt of ['/task-solve --auto-mode fix it', '/task-solve auto-mode fix it', '/loop-quality --mode-auto-run-on', '/loop-quality --mode-auto-run-on src/',
        '/task-solve fix the --mode-auto-run-on flag wording', '/loop-quality src/ --mode-auto-run-on', '/loop-quality'])
        assert.ok(none(prompt), prompt);
    // under a live stamp a seat's line and a payload naming no session open no run
    const seat = project();
    autoStamp(seat, 'sx');
    assert.doesNotMatch(contextOf(expand(seat, 'sx', '/loop-quality', t, { agent_id: 'seat-1' })), /auto-run is ON/, 'a seat never opens a run');
    assert.doesNotMatch(contextOf(expand(seat, 'sx', '/loop-quality', t, { session_id: '' })), /auto-run is ON/, 'no session, nothing to name');
    assert.ok(!fs.existsSync(marker(seat, 'sx')), 'and no marker');
    // a scoped name, a capture, an issue command and a project's own task skill (a digit in its name) all run under the mode
    for (const [line, name] of [['/alfred-code:loop-quality', 'loop-quality'], ['/capture-awareness', 'capture-awareness'],
        ['/issue-diagnoser the login 500', 'issue-diagnoser'], ['/task-migrate-v2', 'task-migrate-v2']] as const)
    {
        const p = project();
        autoOn(p, 'sy', t);
        assert.match(contextOf(expand(p, 'sy', line, t)), new RegExp(`^auto-run is ON for this /${name} run`), line);
        assert.match(fs.readFileSync(marker(p, 'sy'), 'utf8'), new RegExp(`^skill: ${name}\\n`), line);
    }
    // the typed route's matcher reaches every family name, a project's own and a digit included (audit HK06)
    const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
    const row = manifest.hooks.find((h: { matcher?: string }) => String(h.matcher || '').startsWith('@UserPromptExpansion:'));
    const matcher = new RegExp(row.matcher.slice('@UserPromptExpansion:'.length));
    for (const name of ['task-migrate-v2', 'alfred-code:task-solve', 'loop-perf', 'task-solve-cross', 'capture-awareness', 'issue-diagnoser', 'issue-signatures-ci', 'mode-auto-run', 'mode-output-scoring'])
        assert.ok(matcher.test(name), `expansion spawns for ${name}`);
    for (const name of ['review', 'commit', 'tasks', 'my-task-x'])
        assert.ok(!matcher.test(name), `and not for ${name}`);
});

test('mode start: the mode command writes the stamp; each typed family command under it writes a new marker and keeps the stamp (AC2)', () =>
{
    const t = transcript();
    const ends: string[][] = [];
    // UserPromptSubmit and the expansion of one typed prompt are not ordered for us: both orders end in the same files
    for (const submitFirst of [true, false])
    {
        const p = project();
        const both = (prompt: string) => { if (submitFirst) sub(p, 'm1', prompt, t); const r = expand(p, 'm1', prompt, t); if (!submitFirst) sub(p, 'm1', prompt, t); return r; };
        autoOn(p, 'm1', t);
        const stamp = rawMode(p);   // v2: the mode file holds the mode, no stamp is written
        assert.ok(stamp !== null);
        assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_RUN, '1');
        assert.ok(!fs.existsSync(p.gate), 'no stamp');
        assert.ok(!fs.existsSync(marker(p, 'm1')), 'the mode command opens no run');
        assert.match(contextOf(both('/task-solve fix A')), /^auto-run is ON for this \/task-solve run/);
        assert.strictEqual(rawMode(p), stamp, 'the mode file is kept');
        const first = fs.readFileSync(marker(p, 'm1'), 'utf8');
        assert.match(first, /^skill: task-solve\nprompt: [0-9a-f]{12}\n/);
        const b = both('/capture-awareness');
        assert.match(contextOf(b), /^auto-run is ON for this \/capture-awareness run/, 'the next family command under the mode gets the contract');
        assert.match(bannerOf(b)?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/capture-awareness /);
        assert.strictEqual(rawMode(p), stamp, 'the mode file is kept');
        const second = fs.readFileSync(marker(p, 'm1'), 'utf8');
        assert.match(second, /^skill: capture-awareness\n/, 'a new marker');
        assert.notStrictEqual(second.split('\n')[1], first.split('\n')[1], 'for the new prompt');
        // each typed prompt carries its own prompt_id, which the marker records (R096)
        ends.push([stamp, second].map((x) => x.replace(/\nat: [^\n]*/, '').replace(/\nprompt-id: [^\n]*/, '')));
    }
    assert.deepStrictEqual(ends[0], ends[1], 'both event orders end in the same files');
});

test('mode prompt: a plain prompt or "stop auto-mode" keeps the stamp; the off command deletes the stamp and the marker with one auto-end row (AC3, AC4)', () =>
{
    const t = transcript();
    const p = project();
    autoStamp(p, 'e1');
    openRun(p, 'e1');
    for (const prompt of ['use the v2 endpoint for the fix instead', 'stop auto-mode', 'stop', 'auto-mode off', '/compact', '/task-solve fix the auto-mode banner',
        '<task-notification>\n<task-id>x</task-id>', 'Another Claude session sent a message:\n<agent-message from="a1b2">\n[Subagent hand-back] done\n</agent-message>'])
    {
        const r = sub(p, 'e1', prompt, t);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.ok(fs.existsSync(p.gate), `kept: ${prompt}`);
        assert.doesNotMatch(contextOf(r), /auto-run is OFF/, `and nothing says it ended: ${prompt}`);
    }
    assert.ok(!rows(p, 'e1').some((r) => r.kind === 'auto-end'), 'no auto-end row');
    sub(p, 'e2', `${AUTO_CMD} off`, t);
    assert.ok(!fs.existsSync(p.gate) && fs.existsSync(marker(p, 'e1')), 'D7: any session\'s off ends the checkout\'s stamp; this session\'s run marker stays');
    const pr = project();
    autoStamp(pr, 'e3');
    openRun(pr, 'e3');
    assert.strictEqual(modeLine(pr, 'e3', `${AUTO_CMD} off`, t), '[mode] auto-run is OFF');
    assert.ok(!fs.existsSync(pr.gate) && !fs.existsSync(marker(pr, 'e3')), 'both files deleted');
    assert.strictEqual(rows(pr, 'e3').filter((r) => r.kind === 'auto-end').length, 1, 'one auto-end row');
    // AC4: after the off command the next asks wait
    const next = expand(pr, 'e3', '/task-solve Y', t);
    assert.match(bannerOf(next)?.[0] ?? '', /^\*\*Auto-run: OFF\*\* for \/task-solve - each question waits for your answer\.$/);
    assert.doesNotMatch(contextOf(next), /auto-run is ON/);
    assert.ok(!fs.existsSync(marker(pr, 'e3')), 'no marker without the mode');
    assert.strictEqual(answered(ask(pr, 'e3', [q('Build it?', ['Yes (Recommended)', 'No'])])), null, 'the ask waits');
    const stopped = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'e3', cwd: pr.root, transcript_path: t,
        last_assistant_message: 'Result: done\nProgress: 4 of 4\nLeftovers: none' }, { CLAUDE_PROJECT_DIR: pr.root });
    assert.doesNotMatch(stopped.stderr, /its run is not closed/, 'and Stop is not held');
    // a stamp written by hand (a solve flow's no-stops waiver, no session line) is no auto-run of this hook's
    const h = project();
    fs.writeFileSync(h.gate, 'AUTO - "take every recommendation"\n');
    sub(h, 'e4', `${AUTO_CMD} off`, t);
    assert.ok(fs.existsSync(h.gate), 'a hand-written stamp stays');
});

test('mode texts: the Stop hold stderr and the auto-input note name the run marker and the off command, never the stamp path; a typed /task-solve B gets the contract and no auto-input note', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'x1');
    openRun(p, 'x1');
    const note = contextOf(sub(p, 'x1', 'use the v2 endpoint instead', t));
    assert.match(note, /^auto-run stays ON: the user typed this message while the run goes on, so it is INPUT to the run/);
    assert.match(note, /each ask takes its \(Recommended\) option or is parked, whoever is at the terminal/, 'the note answers or parks an ask whoever is at the terminal');
    assert.doesNotMatch(note, /each ask still takes its/, 'and no longer says every ask is answered');
    assert.match(note, /If this message asks to stop or pause the run, print its close with its `Done:` and `Left for you:` lines - the Stop hook then removes \.alfred\/state\/sessions\/AUTO-RUN-x1, which ends this run; never delete it yourself or ask the user to; auto-run stays on until \/alfred-code:mode:auto-run off\./);
    assert.doesNotMatch(note, /approvals\/APPROVAL/, 'the note never names the stamp');
    assert.ok(rows(p, 'x1').some((r) => r.kind === 'auto-input'), 'an auto-input row');
    const held = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'x1', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(held.status, 2);
    assert.match(held.stderr, /If the run is finished,\s+print its close with its `Done:` and `Left for you:` lines \(or `Result:` and `Leftovers:`\) - the hook then removes \S*AUTO-RUN-x1, which ends this run; never delete it yourself and never ask the user to; auto-run stays on for the session until\s+\/alfred-code:mode:auto-run off\./);
    assert.doesNotMatch(held.stderr, /APPROVAL/, 'the hold never names the stamp');
    assert.strictEqual(contextOf(sub(p, 'x1', '/task-solve B', t)), '', 'a typed family command gets no auto-input note');
    const contract = contextOf(expand(p, 'x1', '/task-solve B', t));
    assert.match(contract, /^auto-run is ON for this \/task-solve run/, 'it gets the contract');
    // the four security asks (audit 2026-10-30 fix #6; the config guard's ask before a settings write that switches a
    // protective guard off since SYS-01 of the 2026-11-03 system audit; the desktop launch left with its guard, stage 1 B12)
    assert.match(contract, /a guard's security ask \(a credential shown, work discarded, a write outside the project, a protective guard switched off\) is never auto-run's to allow: take its safe option and list the act for the user in the close/,
        'the four security asks stay the user\'s');
    const skill = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'mode-auto-run', 'SKILL.md'), 'utf8');
    assert.match(skill.replace(/\s+/g, ' '), /A guard's security ask - a credential shown, work discarded, a write outside the project, a protective guard switched off - is never auto-run's to allow/,
        'the skill says it too');
    assert.match(skill.replace(/\s+/g, ' '), /Every ask that marks one \(Recommended\) option is answered with it; a question opening 'waits for you:' is parked - left undone and listed under Left for you; a pick with no single mark is the run's own, logged as `auto:`/,
        'the skill answers a marked ask and parks a waits-for-you one, whether or not the user is here');
    const quality = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-quality', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
    assert.match(quality, /each question takes its Recommended option; one that waits for the user is parked and listed in the close\./,
        'capture-quality takes the Recommended option, whether or not the user is here');
    fs.rmSync(marker(p, 'x1'));
    assert.doesNotMatch(contextOf(sub(p, 'x1', 'another remark', t)), /auto-run stays ON/, 'no run open, no note');
});

// ---------------------------------------------------------------------------------------------
// the asks: guard-stop-contract.js's PreToolUse AskUserQuestion
// ---------------------------------------------------------------------------------------------
const ask = (p: Project, sid: string, questions: Question[], extra: Row = {}) => run('guard-stop-contract.js', {
    hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions }, session_id: sid, cwd: p.root, transcript_path: transcript(), ...extra,
}, { CLAUDE_PROJECT_DIR: p.root });
const q = (question: string, labels: string[], multiSelect = false): Question => ({ question, header: 'H', multiSelect, options: labels.map((label) => ({ label, description: 'd' })) });
const answered = (r: { stdout: string }) => { try { const o = JSON.parse(r.stdout).hookSpecificOutput; return o.permissionDecision === 'allow' ? o.updatedInput.answers : null; } catch { return null; } };

// THE MODE BANNER (the user's ruling, 2026-10-15): a typed /task-*, /capture-*, /loop-* or /issue-* command opens its
// first reply with two lines - auto-mode ON or OFF, and how the session meets a full context, with its numbers - said
// once per typed command, after whatever else the expansion injects.
const BANNER_HEAD = 'Open your reply to this command with these two lines, exactly as written, and never repeat them in a later reply:';
const bannerOf = (r: { stdout: string }): string[] | null => { const t = contextOf(r); const at = t.indexOf(BANNER_HEAD); return at < 0 ? null : t.slice(at).split('\n').slice(1); };
const typedRun = (p: Project, sid: string, prompt: string, t: string, env: Env = {}, extra: Row = {}) => run('guard-fresh-session-start.js', {
    hook_event_name: 'UserPromptExpansion', session_id: sid, cwd: p.root, transcript_path: t, expansion_type: 'slash_command',
    command_name: prompt.slice(1).split(' ')[0], command_args: prompt.split(' ').slice(1).join(' '), prompt, prompt_id: randomUUID(), ...extra,
}, { CLAUDE_PROJECT_DIR: p.root, ...env });

test('mode banner: auto-mode ON says every ask takes its Recommended option and the session compacts, at the window it will', () =>
{
    const p = project();
    const t = transcript();
    autoOn(p, 'b1', t);
    const on = typedRun(p, 'b1', '/loop-quality src/', t);
    assert.strictEqual(on.status, 0, on.stderr);
    const said = contextOf(on);
    assert.match(said, /^auto-run is ON for this \/loop-quality run/, 'the contract first, its shape unchanged');
    assert.match(said, /Nobody answers until the run ends, whoever is at the terminal: an ask is answered, parked or yours to decide\. Three asks still go to the user: one their own message asked for and, while they are there, the projects of a workspace run and a plan approval their later message holds back\. \(1\) Every stop takes its \(Recommended\) option/, 'the contract says the answers hold whoever is at the terminal, and which asks still go to the user');
    assert.doesNotMatch(said, /no typed prompt in the last 10 minutes|an ask waits for them/, 'the contract names no presence test for asks');
    assert.strictEqual(said.split(BANNER_HEAD).length, 2, 'the banner once');
    assert.deepStrictEqual(bannerOf(on), [
        '**Auto-run: ON** for /loop-quality - every question takes its (Recommended) option without waiting for you; one with no single recommended option is the run\'s own pick, logged as auto:, and one whose recommendation acts outward (push, merge, deploy, publish, a PR, a billed run) is parked and listed at the close. A message you type mid-run is input to the run; auto-run stays on, new sessions included, until you type `/alfred-code:mode:auto-run off`.',
        // v2: the command's save seeds the model's window (ALFRED_CODE_AUTO_COMPACT=1 with it), so the banner names it
        '**Context:** no fresh-session hand-off - the session auto-compacts as it nears its 400k auto-compact window (of 1M, claude-opus-5-5 - Claude Code reads it when claude launches, so one saved during this launch applies from the next) and the run goes on from the summary and its state files.',
    ]);
    // the second flow of the same run rides the live stamp, and says so too
    assert.match(bannerOf(typedRun(p, 'b1', '/task-solve fix the cache', t))?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/task-solve /);
    // the window the installer seeded for this model (ALFRED_CODE_AUTO_COMPACT=1) is the one named
    const q = project();
    fs.mkdirSync(path.join(q.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(q.root, '.claude', 'settings.json'), JSON.stringify({ modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 400000 } } }));
    autoOn(q, 'b2', t);
    assert.strictEqual(bannerOf(typedRun(q, 'b2', '/task-solve x', t))?.[1],
        '**Context:** no fresh-session hand-off - the session auto-compacts as it nears its 400k auto-compact window (of 1M, claude-opus-5-5 - Claude Code reads it when claude launches, so one saved during this launch applies from the next) and the run goes on from the summary and its state files.');
});

test('mode banner: auto-mode OFF says each ask waits, then the fresh-session refresh, the compaction, or the offers off', () =>
{
    const p = project();
    const t = transcript([], 'claude-sonnet-5-5');
    const off = bannerOf(typedRun(p, 'c1', '/task-solve fix the cache', t));
    assert.deepStrictEqual(off, [
        '**Auto-run: OFF** for /task-solve - each question waits for your answer.',
        '**Context:** session refresh - the run offers to resume in a fresh session once the carry passes ~400k tokens of its 1M context window (claude-sonnet-5-5) (a trigger, not the current size), instead of compacting.',
    ]);
    // a 200k model takes its own tier's trigger
    assert.match(bannerOf(typedRun(p, 'c2', '/capture-awareness', transcript([], 'claude-haiku-4-5')))?.[1] ?? '', /once the carry passes ~180k tokens of its 200k context window \(claude-haiku-4-5\) \(a trigger, not the current size\)/);
    assert.strictEqual(bannerOf(typedRun(p, 'c3', '/loop-quality', t, { ALFRED_CODE_AUTO_COMPACT: '1' }))?.[1],
        "**Context:** auto-compact is on (ALFRED_CODE_AUTO_COMPACT=1) - the session compacts at Claude Code's own point in its 1M context window (claude-sonnet-5-5) instead of offering a fresh session.");
    assert.strictEqual(bannerOf(typedRun(p, 'c4', '/issue-diagnoser the login 500', t, { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0' }))?.[1],
        "**Context:** the fresh-session offers are off - the session compacts at Claude Code's own point in its 1M context window (claude-sonnet-5-5).");
    // a retired flag, in the leading run or past it, starts nothing: plain OFF (its pointer comes at submit)
    for (const line of ['/task-solve fix the cache --mode-auto-run-on', '/task-solve --mode-auto-run-on fix the cache'])
        assert.strictEqual(bannerOf(typedRun(p, 'c8', line, t))?.[0], '**Auto-run: OFF** for /task-solve - each question waits for your answer.', line);
    // the bare word of 2.4.0-2.5.0 and the old flag are no mode-like token past the run: plain OFF (the old flag's pointer comes at submit)
    assert.strictEqual(bannerOf(typedRun(p, 'c5', '/capture-awareness auto-mode', t))?.[0], '**Auto-run: OFF** for /capture-awareness - each question waits for your answer.');
    assert.strictEqual(bannerOf(typedRun(p, 'c11', '/task-solve fix the auto-mode banner', t))?.[0], '**Auto-run: OFF** for /task-solve - each question waits for your answer.');
    const onC = project();
    autoOn(onC, 'c12', t);
    assert.match(bannerOf(typedRun(onC, 'c12', '/capture-awareness', t))?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/capture-awareness - /);
    assert.strictEqual(bannerOf(typedRun(p, 'c9', '/issue-diagnoser the login 500', t))?.[0], '**Auto-run: OFF** for /issue-diagnoser - each question waits for your answer.');
    const onI = project();
    autoOn(onI, 'c10', t);
    assert.match(bannerOf(typedRun(onI, 'c10', '/issue-diagnoser the login 500', t))?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/issue-diagnoser - /);
    // an unknown model and no window: no number is invented for the window, and the default is said as the trigger it is
    const bare = project();
    assert.strictEqual(bannerOf(typedRun(bare, 'c6', '/task-design', path.join(TMP, 'no-such.jsonl')))?.[1],
        '**Context:** session refresh - the run offers to resume in a fresh session once the carry passes ~180k tokens (ALFRED_CODE_CONTEXT_WINDOW_DEFAULT - the size of its context window is not known; a trigger, not the current size), instead of compacting.');
    // the fresh-session offer keeps its text and its place; the banner follows it
    const big = transcript([], 'claude-opus-5-5', 450000);
    const offered = contextOf(typedRun(p, 'c7', '/loop-quality src/', big));
    assert.match(offered, /^\/loop-quality is a deliberate orchestration run .* Do NOT start the run yet/);
    assert.ok(offered.indexOf(BANNER_HEAD) > offered.indexOf('Do NOT start the run yet'), 'after the offer');
});

// The user's report of 2026-10-21: settings `"model": "sonnet"` and FOR_1M=400000, yet the first command of a fresh
// session said '~280k tokens of its 300k default context window (sonnet)' - the alias read as a model id, matched no row.
test('mode banner: the model SessionStart recorded gives the window before any reply; a settings alias names none', () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), JSON.stringify({ model: 'sonnet' }));
    const none = path.join(TMP, 'no-such.jsonl');
    const start = (sid: string, model?: string) => run('guard-fresh-session-start.js', { hook_event_name: 'SessionStart', source: 'startup', session_id: sid, cwd: p.root, model }, { CLAUDE_PROJECT_DIR: p.root });

    assert.strictEqual(bannerOf(typedRun(p, 'r0', '/capture-awareness', none))?.[1],
        '**Context:** session refresh - the run offers to resume in a fresh session once the carry passes ~180k tokens (ALFRED_CODE_CONTEXT_WINDOW_DEFAULT - the size of its context window is not known; a trigger, not the current size), instead of compacting.',
        'no record: the alias is not read, so the window is unknown');
    assert.strictEqual(start('r1', 'claude-sonnet-5-5').status, 0);
    assert.strictEqual(bannerOf(typedRun(p, 'r1', '/capture-awareness', none))?.[1],
        '**Context:** session refresh - the run offers to resume in a fresh session once the carry passes ~400k tokens of its 1M context window (claude-sonnet-5-5) (a trigger, not the current size), instead of compacting.');
    assert.strictEqual(run('guard-fresh-session-start.js', { hook_event_name: 'PostModelSwitch', session_id: 'r1', cwd: p.root, from_model: 'claude-sonnet-5-5', to_model: 'claude-haiku-4-5' }, { CLAUDE_PROJECT_DIR: p.root }).status, 0);
    assert.match(bannerOf(typedRun(p, 'r1', '/capture-awareness', none))?.[1] ?? '', /once the carry passes ~180k tokens of its 200k context window \(claude-haiku-4-5\) \(a trigger, not the current size\)/, 'a /model switch moves it');
    // the auto-compact window is quoted against the model's own capacity, never against the default
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), JSON.stringify({ model: 'sonnet', autoCompactWindow: 350000 }));
    start('r2', 'claude-sonnet-5-5');
    autoOn(p, 'r2', none);
    assert.strictEqual(bannerOf(typedRun(p, 'r2', '/capture-awareness', none))?.[1],
        '**Context:** no fresh-session hand-off - the session auto-compacts as it nears its 350k auto-compact window (of 1M, claude-sonnet-5-5 - Claude Code reads it when claude launches, so one saved during this launch applies from the next) and the run goes on from the summary and its state files.');
    // Claude Code caps an auto-compact window at the model's context window (code.claude.com/docs/en/model-config, 'Set
    // the auto-compact window', verified 2026-10-21), so after a /model switch to a smaller model the banner never quotes
    // a compaction point past that model's capacity
    start('r4', 'claude-sonnet-5-5');
    run('guard-fresh-session-start.js', { hook_event_name: 'PostModelSwitch', session_id: 'r4', cwd: p.root, from_model: 'claude-sonnet-5-5', to_model: 'claude-haiku-4-5' }, { CLAUDE_PROJECT_DIR: p.root });
    autoOn(p, 'r4', none);
    assert.strictEqual(bannerOf(typedRun(p, 'r4', '/capture-awareness', none))?.[1],
        '**Context:** no fresh-session hand-off - the session auto-compacts as it nears its 200k context window (its 350k auto-compact window is capped there, claude-haiku-4-5) and the run goes on from the summary and its state files.');
    const bare = project();
    autoOn(bare, 'r3', none);
    assert.strictEqual(bannerOf(typedRun(bare, 'r3', '/capture-awareness', none))?.[1]?.includes('of 300k'), false, 'no default window is quoted');
});

test('mode banner: never for another command, a seat, a print-mode run or the model\'s Skill call', () =>
{
    const p = project();
    const t = transcript();
    for (const prompt of ['/security-review', '/alfred-code:init', '/review', '/help'])
        assert.strictEqual(bannerOf(typedRun(p, 'd1', prompt, t)), null, `no banner for ${prompt}`);
    assert.strictEqual(bannerOf(typedRun(p, 'd2', '/task-solve x', t, {}, { agent_id: 'seat-1' })), null, 'a seat');
    assert.strictEqual(bannerOf(typedRun(p, 'd3', '/task-solve x', t, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })), null, 'claude -p: nobody to read it');
    assert.strictEqual(bannerOf(typedRun(p, 'd4', '/task-solve x', t, { ALFRED_CODE_UNATTENDED: '1' })), null, 'an unattended launch');
    autoStamp(p, 'd5');
    openRun(p, 'd5', 'task-solve');
    const call = run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'task-design', args: 'x' },
        session_id: 'd5', cwd: p.root, transcript_path: t }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(call.status, 0, call.stderr);
    assert.ok(!contextOf(call).includes(BANNER_HEAD), 'a Skill call is a phase of a run, never a typed command');
});

// The plugin's own walks are never auto-run's (the user's ruling, 2026-11-20): inside a typed /alfred-code:init, update,
// configure or validate the ask goes to the user; a plain reply typed mid-walk stays inside it, another slash command ends it.
// Typed 11 minutes ago: the user reads as away (task 9), so the asks these rows frame are still answered where the case says so.
const walkRow = (content: unknown): Row => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - AWAY_AFTER_MS - 60000).toISOString(), message: { role: 'user', content } });
const walkCommand = (walk: string): Row => walkRow(`<command-message>alfred-code:${walk}</command-message>\n<command-name>/alfred-code:${walk}</command-name>`);
test('auto-mode asks: an ask inside a typed plugin walk goes to the user; another typed command ends the walk', () =>
{
    const p = project();
    autoStamp(p, 'w1');
    const one = [q('Apply the update?', ['Apply it (Recommended)', 'Not now'])];
    for (const walk of ['init', 'update', 'configure', 'validate'])
    {
        const r = ask(p, 'w1', one, { transcript_path: transcript([walkCommand(walk)]) });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(answered(r), null, `/alfred-code:${walk}: the ask waits for the user`);
    }
    assert.ok(rows(p, 'w1').some((x) => x.kind === 'auto-walk-asks' && /update walk/.test(String(x.reason))), 'the wait is ledgered');
    assert.ok(!rows(p, 'w1').some((x) => x.kind === 'auto-answer'), 'nothing was answered');
    const midWalk = transcript([walkCommand('update'), walkRow([{ type: 'text', text: 'keep going' }]), walkRow('<bash-input>ls</bash-input>')]);
    assert.strictEqual(answered(ask(p, 'w1', one, { transcript_path: midWalk })), null, 'a reply typed mid-walk keeps the walk');
    const after = transcript([walkCommand('update'), walkRow('<command-message>task-solve</command-message>\n<command-name>/task-solve</command-name>')]);
    assert.deepStrictEqual(answered(ask(p, 'w1', one, { transcript_path: after })), { 'Apply the update?': 'Apply it (Recommended)' }, 'another command ends the walk');
    const status = transcript([walkRow('<command-message>alfred-code:status</command-message>\n<command-name>/alfred-code:status</command-name>')]);
    assert.ok(answered(ask(p, 'w1', one, { transcript_path: status })), 'the read-only status command is no walk');
});

// B3 (R4, session 5e550095): the walk commands of every plugin are the user's, not only alfred-code's. A namespaced skill typed as a
// command, and a mode switch, are no walk.
const pluginCommand = (plugin: string, name: string, args = '') => walkRow(`<command-message>${plugin}:${name}</command-message>\n<command-name>/${plugin}:${name}</command-name>${args ? `\n<command-args>${args}</command-args>` : ''}`);
test('auto-mode asks: the walk of another plugin (alfred-tools update, install) is the user\'s, a namespaced skill and a mode switch are not', () =>
{
    const p = project();
    autoStamp(p, 'w2');
    const one = [q('Apply the update?', ['Apply it (Recommended)', 'Not now'])];
    for (const [plugin, name] of [['alfred-tools', 'update'], ['alfred-tools', 'install'], ['alfred-mods', 'setup'], ['acme-kit', 'init'], ['acme-kit', 'configure'], ['acme-kit', 'validate']] as const)
    {
        const r = ask(p, 'w2', one, { transcript_path: transcript([pluginCommand(plugin, name)]) });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(answered(r), null, `/${plugin}:${name}: the ask waits for the user`);
    }
    assert.ok(rows(p, 'w2').some((x) => x.kind === 'auto-walk-asks'), 'the wait is ledgered');
    const typed = transcript([walkRow('/alfred-tools:update')]);
    assert.strictEqual(answered(ask(p, 'w2', one, { transcript_path: typed })), null, 'the typed spelling waits too');
    assert.ok(answered(ask(p, 'w2', one, { transcript_path: transcript([pluginCommand('superpowers', 'brainstorming')]) })), 'a namespaced skill typed as a command is no walk');
    assert.ok(answered(ask(p, 'w2', one, { transcript_path: transcript([pluginCommand('alfred-code', 'mode:auto-run', 'on')]) })), 'a mode switch is no walk');
    assert.ok(answered(ask(p, 'w2', one, { transcript_path: transcript([pluginCommand('acme-kit', 'updates')]) })), 'a longer name is another command');
    const ended = transcript([pluginCommand('alfred-tools', 'update'), walkRow('<command-message>task-solve</command-message>\n<command-name>/task-solve</command-name>')]);
    assert.ok(answered(ask(p, 'w2', one, { transcript_path: ended })), 'another typed command ends the walk');
});

test('pluginWalkOf: another plugin\'s walk is read, and a compaction summary naming it keeps it open', () =>
{
    const summary = (t: string) => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: t } });
    assert.strictEqual(pluginWalkOf([pluginCommand('alfred-tools', 'update')]), 'update', 'a typed alfred-tools command');
    assert.strictEqual(pluginWalkOf([walkRow('/acme-kit:setup acme-app')]), 'setup', 'the typed spelling');
    assert.strictEqual(pluginWalkOf([pluginCommand('superpowers', 'brainstorming')]), '', 'a namespaced skill');
    assert.strictEqual(pluginWalkOf([pluginCommand('alfred-code', 'mode:auto-run', 'on')]), null, 'a mode switch decides nothing');
    assert.strictEqual(pluginWalkOf([pluginCommand('alfred-tools', 'update'), summary('The user ran /alfred-tools:update; two fixes are left.')]), 'update', 'a summary naming the walk');
    assert.strictEqual(pluginWalkOf([pluginCommand('alfred-tools', 'update'), summary('The user fixed a bug in /Users/x/acme-app/src:install.')]), '', 'a path is no command');
});

// Audit 2026-12-25 B10-12: a question in bold or in brackets read as a close, so the user's answer ended the walk.
test('pluginWalkOf: an answer to a question in bold, in brackets or in quotes stays inside the walk', () =>
{
    const says = (text: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
    const walk = (text: string) => pluginWalkOf([pluginCommand('alfred-code', 'init'), says(text)], true);
    for (const text of ['Which one?', '**Which one?**', '_Go on?_', 'Pick one (a or b?)', 'Keep "x?"', 'Which one? ']) assert.strictEqual(walk(text), 'init', text);
    for (const text of ['Done.', '**Done.**', 'I asked "why?" and went on.']) assert.strictEqual(walk(text), '', text);
});

// B3 (R4 5e550095 rows 211-222): Claude Code's auto-mode classifier refused a call - a tool_result with is_error true and 'denied by the
// Claude Code auto mode classifier' in its text, the row carrying toolDenialKind 'automode-blocked' - and the ask that followed was
// auto-answered 'Apply (Recommended)'. An ask after such a denial in the same turn waits; an ask answered since it does not.
const classifierDenial = (id = 'tool-denied') => ({ type: 'user', entrypoint: 'cli', timestamp: new Date().toISOString(), toolDenialKind: 'automode-blocked',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions]. You should only try to work around this restriction in reasonable ways.' }] } });
const bashCall = (id: string): Row => ({ type: 'assistant', entrypoint: 'cli', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node apply.mjs plan.json' } }] } });
const askAnswered = (id: string): Row => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered: "Next?"="Go (Recommended)". You can now continue with these answers in mind.' }] } });
test('auto-mode asks: an ask after a classifier denial in the same turn waits for the user', () =>
{
    const p = project();
    autoStamp(p, 'c1');
    const one = [q('Apply this plan?', ['Apply (Recommended)', 'Change something', 'Cancel'])];
    const denied = transcript([bashCall('tool-denied'), classifierDenial()]);
    const r = ask(p, 'c1', one, { transcript_path: denied });
    assert.strictEqual(r.status, 'deny', r.stderr);   // D1: an ask is answered or denied under auto-run, never shown
    assert.strictEqual(answered(r), null, 'the ask after the denial waits');
    assert.ok(rows(p, 'c1').some((x) => x.kind === 'auto-ask-parked' && /classifier/.test(String(x.reason))), 'the wait names the denial');
    const plainError = transcript([bashCall('e1'), { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: 'Exit code 1' }] } }]);
    assert.ok(answered(ask(p, 'c1', one, { transcript_path: plainError })), 'an ordinary failed call does not hold the ask');
    const quotedInError = transcript([bashCall('t1'), { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true,
        content: 'not ok 1 - the ask after a denial waits\n  AssertionError: expected text matching /denied by the Claude Code auto mode classifier/' }] } }]);
    assert.ok(answered(ask(p, 'c1', one, { transcript_path: quotedInError })), 'a failing test whose output quotes the denial phrase holds nothing');
    const quoted = transcript([bashCall('q1'), { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'denied by the Claude Code auto mode classifier' }] } }]);
    assert.ok(answered(ask(p, 'c1', one, { transcript_path: quoted })), 'text that is no error result holds nothing');
    const settled = transcript([bashCall('tool-denied'), classifierDenial(), askAnswered('a-prev')]);
    assert.ok(answered(ask(p, 'c1', one, { transcript_path: settled })), 'an ask answered after the denial settles it');
    const newTurn = transcript([bashCall('tool-denied'), classifierDenial(), walkRow([{ type: 'text', text: 'carry on' }])]);
    assert.ok(answered(ask(p, 'c1', one, { transcript_path: newTurn })), 'a new typed turn ends the denial\'s turn');
});

test('auto-mode asks: every question marking one Recommended option is answered with it; anything else waits for the user', () =>
{
    const p = project();
    autoStamp(p, 'a1');
    const two: [Question, Question] = [q('Plan ready. Build it?', ['Approve and build (Recommended)', 'Changes needed']), q('Which mode?', ['Run in this session (Recommended)', 'Dispatch the seats'])];
    const r = ask(p, 'a1', two);
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    assert.strictEqual(out.permissionDecision, 'allow');
    assert.deepStrictEqual(out.updatedInput.questions, two, 'the questions are echoed, as the docs require');
    assert.deepStrictEqual(out.updatedInput.answers, { 'Plan ready. Build it?': 'Approve and build (Recommended)', 'Which mode?': 'Run in this session (Recommended)' });
    assert.match(out.additionalContext, /auto: <question> -> <choice>/);
    assert.ok(rows(p, 'a1').some((x) => x.kind === 'auto-answer'), 'one auto-answer row');
    // waits: a question with no Recommended option, or two
    assert.strictEqual(answered(ask(p, 'a1', [two[0], q('Which name?', ['alpha', 'beta'])])), null, 'one unmarked question holds the whole ask');
    assert.strictEqual(answered(ask(p, 'a1', [q('Pick', ['A (Recommended)', 'B (Recommended)'])])), null, 'two marked is no recommendation');
    assert.ok(rows(p, 'a1').some((x) => x.kind === 'auto-ask-decided'), 'and the decide is logged');
    // auto-mode commits but never ships
    for (const outward of [q('Commit is done. Next?', ['Push to origin (Recommended)', 'Stop here']), q('Ready to merge into main?', ['Yes (Recommended)', 'No']),
        q('Next?', ['Deploy the staging build (Recommended)', 'Wait'])])
        assert.strictEqual(answered(ask(p, 'a1', [outward])), null, `waits: ${outward.question}`);
    // D1.5: a commit consent is the user's own word - parked unless they typed it (tests/auto-run-asks.test.mts holds the covered case)
    assert.strictEqual(answered(ask(p, 'a1', [q('Commit the fix?', ['Commit now (Recommended)', 'Leave it staged'])])), null, 'a commit is parked, not answered');
    // the fresh-session hand-off is never taken: the next option in the template's order is
    assert.deepStrictEqual(answered(ask(p, 'a1', [q('Size large. Run it where?', ['Resume in a fresh session (Recommended)', 'Run in this session', 'Dispatch the agent seats'])])),
        { 'Size large. Run it where?': 'Run in this session' });
    assert.strictEqual(answered(ask(p, 'a1', [q('Go on?', ['Start a fresh session (Recommended)'])])), null, 'no other option - the ask waits');
    // a multi-select question takes a set, never one pick: it waits (triage 1b)
    assert.strictEqual(answered(ask(p, 'a1', [q('Which layers?', ['Hooks (Recommended)', 'Rules'], true)])), null);
    // outward acts wait: anything another person sees or nothing local undoes (audit HK01, the replayed labels)
    for (const [question, label] of [['The branch is pushed. Next?', 'Open the pull request (Recommended)'], ['Next?', 'Open the PR (Recommended)'],
        ['Ticket comment drafted. Post it?', 'Post the comment to the ticket (Recommended)'], ['Send the summary?', 'Send it to the team channel (Recommended)'],
        ['File the bug upstream?', 'Create the GitHub issue (Recommended)'], ['Stale branches found. Clean up?', 'Delete the 4 remote branches (Recommended)'],
        ['Ship it?', 'Ship v2.5.0 (Recommended)'], ['A token leaked. Rotate?', 'Rotate it now (Recommended)'], ['Diverged. Reset?', 'Reset the branch to origin/main (Recommended)'],
        ['Drop the test database?', 'Drop it (Recommended)'],
        // an ask the English list cannot read waits too (deep hooks review 2026-10-16, the script rule)
        ...[[51, 52], [53, 54]].map(([q, l]) => [`${foreignWords(2, q)}?`, `${foreignWords(2, l)} (Recommended)`])] as const)
        assert.strictEqual(answered(ask(p, 'a1', [q(question, [label, 'Not now'])])), null, `waits: ${label}`);
    for (const [question, label] of [['Fix the issue now?', 'Fix it (Recommended)'], ['Drop the unused import?', 'Drop it (Recommended)'], ['Dead code found.', 'Remove the dead code (Recommended)']] as const)
        assert.ok(answered(ask(p, 'a1', [q(question, [label, 'Not now'])])), `answered, a local act: ${label}`);
    // not auto-mode: another session's stamp, a hand-written stamp in any session, a seat, no stamp
    assert.strictEqual(answered(ask(p, 'other', two)), null, "another session's stamp");
    const hand = fs.readFileSync(p.gate, 'utf8');
    fs.writeFileSync(p.gate, 'AUTO - "take every recommended option"\n');
    assert.strictEqual(answered(ask(p, 'other', two)), null, 'a hand-written stamp answers no other session (audit HK02)');
    assert.strictEqual(answered(ask(p, 'a1', two)), null, 'nor its own: only a stamp naming the session answers');
    fs.writeFileSync(p.gate, hand);
    assert.strictEqual(answered(ask(p, 'a1', two, { agent_id: 'seat-1' })), null, 'a seat');
    fs.rmSync(p.gate);
    assert.strictEqual(answered(ask(p, 'a1', two)), null, 'no stamp - the user answers');
});

// sessions 5e550003 and 5e550002, 2026-11-25..27: 61 asks the run could take waited for an away user - a pick that
// holds an outward act, a negated act ('no push') read as the act, and a photo's rotation read as a credential's.
test('auto-mode asks: a holding pick, a negated act and a photo rotation are answered; the acts themselves still wait', () =>
{
    const p = project();
    autoStamp(p, 'hold1');
    // a bare hold is the user's to give: no run answers it for them (spec 4.2), whatever the question asks
    for (const [question, label] of [['Push both develop branches?', 'Hold (Recommended)'], ['A token leaked last week. Rotate the photo thumbnails?', 'Skip it (Recommended)']] as const)
        assert.match(ask(p, 'hold1', [q(question, [label, 'Publish now'])]).stdout, /only the user can hold work/, `${question} ${label}`);
    const holdAsks: [string, string, string?][] = [
        ['4 commits on develop are not pushed. Push them?', 'Hold - push later (Recommended)'],
        ['8a5cb01 is pushed but not on the live desk. Publish it?', 'Hold the publish (Recommended)'],
        ['Next for tab cap 1.1.0 (not pushed)?', 'Hold - push and publish later (Recommended)'],
        // B14 (2026-11-27): a hold whose act sits inside a deferral - when, once, after, until - does nothing outward either
        ['Next?', 'Hold, push after CI passes (Recommended)'], ['Next?', 'Hold the push until CI is green (Recommended)'],
        ['Publish 7 commits to the live desk?', 'Hold - publish when rooms 1-3 are empty (Recommended)'],
        ['A memory failure while the server rotates, shrinks or saves a photo is never marked. Fix?', 'Fix it in this run (Recommended)'],
        // 2026-11-27: 'uploads' as the files, not the act
        ['Resize the older HEIC uploads too?', 'Resize them (Recommended)'], ['The uploads folder holds 40 files. Clean it?', 'Clean it (Recommended)'],
        ['Fix the existing photo uploads?', 'Fix them (Recommended)']];
    for (const [question, label, description] of holdAsks)
    {
        const one = q(question, [label, 'Publish now']);
        const [firstOption] = one.options;
        assert.ok(firstOption !== undefined);
        if (description) firstOption.description = description;
        assert.deepStrictEqual(answered(ask(p, 'hold1', [one])), { [question]: label }, `answered: ${question} ${label}`);
    }
    // D1.5: a commit pick is a consent the user's own word gives, so these park however local they are (tests/auto-run-asks.test.mts)
    for (const [question, label, description] of [['Commit 3 local commits on develop (no push)?', 'Commit now (Recommended)', 'd'],
        ['Commit 6 files on develop?', 'Commit now (Recommended)', 'Stage the 6 paths and commit them; nothing is pushed']] as const)
    {
        const one = q(question, [label, 'Publish now']);
        assert.ok(one.options[0] !== undefined);
        one.options[0].description = description;
        assert.strictEqual(answered(ask(p, 'hold1', [one])), null, `parked: ${question}`);
    }
    const pushAfter = { question: 'The suite was red from 2 timeouts. How to go on?', header: 'H', multiSelect: false,
        options: [{ label: 'Stop the emulator, re-run the full suite (Recommended)', description: 'the develop push follows only on green' }, { label: 'Hold all pushes', description: 'd' }] };
    for (const [question, label] of [['3 commits are not pushed. Push them?', 'Push them (Recommended)'], ['Ready. Next?', 'Hold, then push (Recommended)'],
        ['Next?', 'Leave a comment on the PR (Recommended)'], ['The API key in the log should be rotated. Go?', 'Do it now (Recommended)'],
        ['Next?', 'Hold - push later, then open the PR (Recommended)'],
        // review 2026-11-27: a second act after the hold, a conditional hold, a state the generic pick acts on, a credential far off
        ['Next?', 'Do not push, merge into main instead (Recommended)'], ['Next?', "Don't merge, push the branch (Recommended)"],
        ['Next?', 'Skip the push, publish to npm (Recommended)'], ['Next?', 'Skip the push and publish to npm instead (Recommended)'],
        ['Next?', 'Skip the merge, upload the build to S3 (Recommended)'], ['Next?', 'Wait - push when green (Recommended)'],
        ['The 4 commits on develop are not pushed yet. Do it now?', 'Yes, do it now (Recommended)'],
        ['Nothing is deployed yet to staging. Proceed?', 'Proceed (Recommended)'], ['The fix branch is not merged yet. Finish it?', 'Finish it (Recommended)'],
        ['Next?', 'Rotate the creds (Recommended)'], ['Rotate the SSH keypair?', 'Yes (Recommended)'],
        ['The CI log for job 4812 printed the full value of the npm token in step 3 of the release lane. Next?', 'Rotate it (Recommended)'],
        ['NPM_TOKEN showed in the log. Next?', 'Rotate it (Recommended)'],
        ['Next?', 'The script uploads the build to S3 (Recommended)'], ['Next?', 'Upload the build (Recommended)'],
        // review 2026-11-27 F13: an article or 'all' before 'uploads' leaves it the act
        ['Run the uploads to the CDN now?', 'Run them (Recommended)'], ['Retry the uploads to S3?', 'Retry (Recommended)'],
        ['Resume all uploads?', 'Resume (Recommended)'], ['The CLI uploads in batches. Go?', 'Go (Recommended)'],
        ['The new uploads go to the bucket. Send the new uploads to S3?', 'Yes (Recommended)'],
        ['Next?', 'Retry the photo uploads (Recommended)'], ['Resume the image uploads?', 'Resume (Recommended)'], ['Re-run the recent uploads?', 'Yes (Recommended)'],
        // third review H3: an act verb far back, a launch, 'uploads' as the verb after a noun
        ['Next?', 'Retry the 12 failed large HEIC photo uploads (Recommended)'], ['Next?', 'Kick off the image uploads (Recommended)'],
        ['Next?', 'Launch the image uploads (Recommended)'], ['The image uploads directly to S3. Run it?', 'Run it (Recommended)'],
        ['Next?', 'Retry the older photo uploads (Recommended)'],
        // fourth review N6: the act in another sentence or in the pick
        ['The older uploads failed with a 503.', 'Retry them (Recommended)'], ['12 of the older HEIC uploads failed. Retry?', 'Retry (Recommended)'],
        // fifth review R5-2: any form that sends them, or no local act at all
        ['The older uploads failed with a 503.', 'Resend them (Recommended)'], ['The older uploads failed with a 503.', 'Requeue them (Recommended)'],
        ['The older uploads failed with a 503.', 'Kick them off again (Recommended)'], ['Should the older uploads go out again now?', 'Yes (Recommended)'],
        ['Sync the older uploads with the bucket?', 'Sync (Recommended)'],
        // sixth review R6-1: a local stem elsewhere is no local act
        ['Reviewed the older uploads - 12 hit a 503. Transfer them to the bucket?', 'Transfer (Recommended)'],
        ['Share the older uploads with the reviewers?', 'Share (Recommended)'], ['Checked the existing uploads. Forward them to the vendor?', 'Forward (Recommended)'],
        // seventh review: a local verb that goes on to a second act or a place
        ['Fix the older uploads?', 'Fix them, then transfer them to the bucket (Recommended)'], ['Next for the older uploads?', 'Review and forward to the vendor (Recommended)'],
        ['Next for the older uploads?', 'Archive them to the client vault (Recommended)']] as const)
        assert.strictEqual(answered(ask(p, 'hold1', [q(question, [label, 'Not now'])])), null, `waits: ${question} ${label}`);
    const holdThen = q('Push develop?', ['Hold (Recommended)', 'Push now']);
    const [holdThenFirst] = holdThen.options;
    assert.ok(holdThenFirst !== undefined);
    holdThenFirst.description = 'then push develop and merge to main';
    assert.strictEqual(answered(ask(p, 'hold1', [holdThen])), null, 'a hold whose description carries the act on waits');
    assert.strictEqual(answered(ask(p, 'hold1', [pushAfter])), null, 'a pick that is work is judged with its description');
});

// Hooks audit 2026-11-19 (B7-S1): the auto-run answer's ledger row copied each question and picked label as typed, so a
// question quoting a token wrote it into the hook-blocks ledger. The answer the session gets keeps the text.
test('auto-mode asks: the auto-answer ledger row stores <redacted> for a credential shape; the answer keeps the text', () =>
{
    const p = project();
    autoStamp(p, 'a9');
    const shape = 'ghp_' + 'F'.repeat(24); // fake by construction
    const question = `Store ${shape} in the vault?`;
    // 'Store it' only repeats the verb over a credential, so it would wait: the option says where it goes
    const r = ask(p, 'a9', [q(question, ['Keep it in the vault (Recommended)', 'Not now'])]);
    assert.deepStrictEqual(answered(r), { [question]: 'Keep it in the vault (Recommended)' }, 'the answer the session gets is unchanged');
    const row = rows(p, 'a9').find((x) => x.kind === 'auto-answer');
    assert.ok(row, 'one auto-answer row');
    assert.ok(!JSON.stringify(row).includes(shape), 'the ledger row holds no credential shape');
    assert.deepStrictEqual(row.detail?.answers, { 'Store <redacted> in the vault?': 'Keep it in the vault (Recommended)' });
});

// final review, item 1: the series ask the run puts for N outward writes names its acts as 'outward acts', and the hook holds
// it for the user whatever verb the label uses - a pick the hook made would be read as the user's approval of N writes.
test('auto-mode asks: a series ask for outward writes waits for the user; the local recommended asks stay answered', () =>
{
    const p = project();
    autoStamp(p, 'ser1');
    for (const [question, label] of [['4 ticket comments are outward acts. Go ahead?', 'Comment on all 4 tickets (Recommended)'],
        ['The run holds 5 outward acts. Which?', 'Add the 5 comments to PROJ-1..PROJ-5 as listed (Recommended)'],
        ['The run holds 3 outward acts. Which?', 'Update the 3 Confluence pages as listed (Recommended)'],
        ['The run holds 3 outward acts. Which?', 'Create the 3 pages (Recommended)'],
        ['Three writes, one kind. Go?', 'Edit the 3 tickets as listed (Recommended)'],
        ['Seven outward acts to list. Go?', 'Run the series as listed (Recommended)']] as const)
        assert.strictEqual(answered(ask(p, 'ser1', [q(question, [label, 'Not now'])])), null, `waits: ${question} ${label}`);
    const rowsBefore = rows(p, 'ser1').filter((x) => x.kind === 'auto-ask-parked').length;
    assert.ok(rowsBefore >= 6, 'each wait is logged');
    for (const [question, label] of [['Fix the issue now?', 'Fix it (Recommended)'], ['Drop the unused import?', 'Drop it (Recommended)'],
        ['Dead code found.', 'Remove the dead code (Recommended)'],
        ['Variable unused. Rename it?', 'Rename $value to $count (Recommended)'],
        ['Plan ready: 4 steps in 2 files, too small to pay for seats. Approve it?', 'Approve - build in this session (Recommended)'],
        ['This chat sends about 226k tokens with every message. Go on?', 'Run in this session (Recommended)']] as const)
        assert.ok(answered(ask(p, 'ser1', [q(question, [label, 'Not now'])])), `answered, a local act: ${question} ${label}`);
});

// 63b82c52 widened the hold to the bare word 'comment' and to a verb + page / ticket shape, and every local comment or docs ask
// then waited for a user who was away. The hold needs an outward TARGET (a ticket, an issue, a PR, a card, a thread, Confluence,
// Notion, a wiki, Jira, Linear, a ticket key); 'no outward acts' is the opposite statement.
const LOCAL_ASKS = [['Next?', 'Add a comment to the function'], ['Next?', 'Rewrite the comments'], ['The JSDoc comment is wrong. Fix?', 'Fix it'],
    ['code-comments review found 3 issues. Apply?', 'Apply'], ['Next?', 'Address the review comments'], ['Next?', 'Comment out the failing test'],
    ['Next?', 'Update the commented-out block'], ['Next?', 'Lint flags the comment style'], ['Next?', 'Update the docs pages'],
    ['Next?', 'Create the docs page for the hook'], ['Next?', 'Edit the page in docs/'], ['Next?', 'Update the HTML page'],
    ['Next?', 'Update the man page'], ['Next?', 'Create the page component'], ['Next?', 'Update the page object tests'],
    ['Next?', 'Edit the landing page markup'], ['Next?', 'Create the GitHub-pages workflow file'], ['Next?', 'Update the issue file in the ledger'],
    ['Next?', 'Update the 3 pages of the spec'], ['Next?', 'Edit the post-install script'],
    ['Next?', 'Edit post-1 and post-2 in the changelog'],
    // usage audit 2026-11-19: the tracker-filing clause needs a tracker beside the story or task, and 'file' as a verb
    ['Next?', 'Edit the file the tasks read from'], ['Next?', 'Raise the limit for parallel tasks'], ['Next?', 'Submit task 3 to the implementer seat'],
    ['Next?', 'Update the file the GitHub workflow runs'], ['Next?', 'Create the Storybook story'], ['Next?', 'Open the task list'],
    ['Next?', 'File the stories into the plan']] as const;
// 'Commit locally' is no outward act, and D1.5 parks it all the same: a commit consent needs the user's own word.
const COMMIT_ASKS = [['Next?', 'Commit locally - no outward acts'], ['Next?', 'Commit locally, not outward acts'], ['Next?', 'Commit locally without outward acts']] as const;
const OUTWARD_ASKS = [['Next?', 'Comment on all 4 tickets'], ['Next?', 'Add the 5 comments to PROJ-1..PROJ-5 as listed'],
    ['Next?', 'Update the 3 Confluence pages as listed'], ['Create the 3 Confluence pages as outward acts?', 'Create the 3 pages'],
    ['Next?', 'Edit the 3 tickets as listed'], ['Next?', 'Publish the 5 cards as listed - outward acts'], ['Next?', 'Edit the 3 posts'],
    ['Next?', 'Add a comment to the PR'], ['Next?', 'Comment on the thread'], ['Next?', 'Post a comment in Jira'], ['Next?', 'Update the Notion page'],
    ['Next?', 'Create the Linear issue'], ['Next?', 'Add a comment to PROJ-12'],
    // usage audit 2026-11-19 (5e550001): a story, task or epic filed in a tracker is a ticket by another name
    ['File this Task in Jira on the board through the connector? Title and description map 1:1.', 'File it'], ['Next?', 'File the story in Linear'], ['Next?', 'Submit the task in Jira'], ['Next?', 'Raise the epic in the backlog'],
    ['Next?', 'Create the task in GitLab'], ['Next?', 'Open a story in YouTrack'], ['Next?', 'Add the epic to the GitHub project']] as const;
test('auto-mode asks: a local comment or docs ask runs on, and an ask aimed at an outward target waits', () =>
{
    const p = project();
    autoStamp(p, 'loc1');
    for (const [question, label] of LOCAL_ASKS)
        assert.ok(answered(ask(p, 'loc1', [q(question, [`${label} (Recommended)`, 'Not now'])])), `answered, a local act: ${question} ${label}`);
    for (const [question, label] of OUTWARD_ASKS)
        assert.strictEqual(answered(ask(p, 'loc1', [q(question, [`${label} (Recommended)`, 'Not now'])])), null, `waits: ${question} ${label}`);
    for (const [question, label] of COMMIT_ASKS)
        assert.strictEqual(answered(ask(p, 'loc1', [q(question, [`${label} (Recommended)`, 'Not now'])])), null, `parked, a commit consent: ${question} ${label}`);
});

// 2026-10-16, the user's bug report: an auto-mode task-solve approval reached the user. 'too small to pay for seats' read
// as an outward money act, so the ask waited; the shape check then sent it back for a fresh-session option (a new cycle in
// a finished cycle's chat), and the re-sent ask waited on the same word.
test('auto-mode asks: the pay-for-seats idiom and the fresh-session cost line are no outward act, and no new-cycle deny under auto-mode', () =>
{
    const p = project();
    autoStamp(p, 'pay1');
    const approve = q('Plan ready: 4 steps in 2 files, too small to pay for seats. Approve it?',
        ['Approve - build in this session (Recommended)', 'Approve - dispatch the agent seats', 'Not yet - changes needed']);
    assert.deepStrictEqual(answered(ask(p, 'pay1', [approve])), { [approve.question]: 'Approve - build in this session (Recommended)' }, 'the reported ask is answered');
    for (const question of ['This chat re-sends about 401k tokens per message. Where next?', 'This chat sends about 226k tokens with every message. Go on?',
        'Run it where? ~254k tokens re-sent per message here.', 'Seats would not pay for themselves here. Build?'])
    {
        const cost = q(question, ['Resume in a fresh session (Recommended)', 'Run in this session']);
        assert.deepStrictEqual(answered(ask(p, 'pay1', [cost])), { [question]: 'Run in this session' }, `answered: ${question}`);
    }
    // a real outward act still waits
    for (const [question, label] of [['Licence needed. Buy it?', 'Pay for the licence (Recommended)'], ['Done. Next?', 'Send the report to the client (Recommended)'],
        ['Next?', 'Push to origin (Recommended)'], ['Order ready. Next?', 'Charge the customer card (Recommended)']] as const)
        assert.strictEqual(answered(ask(p, 'pay1', [q(question, [label, 'Not now'])])), null, `waits: ${label}`);
    // a billed run waits too, named by its bill, its spend or a dollar cap (auto-run B, 2026-11-04: all three were answered)
    for (const [question, label] of [['Gate ready. Run it?', 'Run it, cap $5 (Recommended)'], ['Probe?', 'Five billed Sonnet runs (Recommended)'],
        ['Replay the fixtures?', 'Spend up to 2 USD on the replay (Recommended)'], ['A/B ready.', 'Run the A/B, about $60 (Recommended)'],
        ['Batch 2?', 'Go on - it bills the API key (Recommended)'], ['The probe runs nested sessions, about $3, cap $5. Run it?', 'Yes (Recommended)'],
        ['How much may I spend tonight?', 'The replay only (Recommended)'], ['Which should run?', 'The paid A/B (Recommended)']] as const)
        assert.strictEqual(answered(ask(p, 'pay1', [q(question, [label, 'Not now'])])), null, `waits: ${question} ${label}`);
    const billedDesc = { question: 'Gate ready. Run it?', header: 'H', multiSelect: false,
        options: [{ label: 'Run it (Recommended)', description: 'five billed Sonnet runs, cap 5 dollars' }, { label: 'Not now', description: 'd' }] };
    assert.strictEqual(answered(ask(p, 'pay1', [billedDesc])), null, 'a bill named only in the description waits');
    // a recommended pick that DECLINES the spend is answered, its description naming the bill it declines included
    const declined = { question: 'The proof is billed: nested runs, about $41, capped at $57. Run it now?', header: 'H', multiSelect: false,
        options: [{ label: 'Skip it, mark NOT RUN (Recommended)', description: 'the billed proof waits for your word' }, { label: 'Run it, cap $57', description: 'd' }] };
    assert.deepStrictEqual(answered(ask(p, 'pay1', [declined])), { [declined.question]: 'Skip it, mark NOT RUN (Recommended)' }, 'a declined spend is answered');
    // local words that only look like money, a cost already measured and a negated bill stay answered
    for (const [question, label] of [['Variable unused. Rename it?', 'Rename $value to $count (Recommended)'], ['Regex?', 'Anchor it with ^ and $ (Recommended)'],
        ['Fix the billing module test?', 'Fix the test (Recommended)'], ['Spending too long here. Move on?', 'Move to the next item (Recommended)'],
        ['A/B result: the same cost ($2.96 vs $3.01). Keep the nudge?', 'Keep it (Recommended)'], ['Build it?','Build it locally - no billed runs (Recommended)']] as const)
        assert.ok(answered(ask(p, 'pay1', [q(question, [label, 'Not now'])])), `answered, a local act: ${question} ${label}`);

    // the new-cycle deny: a typed prompt after this session's plan was stamped Completed:, then an ask with no fresh option
    const completed = { type: 'assistant', message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
        input: { file_path: path.join(p.root, '.alfred/docs/plans/2026-10-16-x.md'), old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-16' } }] } };
    const cycle = () => transcript([{ type: 'user', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }, completed,
        { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text: 'now the manager view' }] } },
        { type: 'assistant', entrypoint: 'cli', message: { id: `m${nextId()}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 362000 } } }]);
    const outward = q('Result: design done. Ship it?', ['Push the branch (Recommended)', 'Stop']);
    const waits = ask(p, 'pay1', [outward], { transcript_path: cycle() });
    assert.strictEqual(waits.status, 'deny', `auto-mode: an outward ask is parked, never sent back for a fresh option: ${waits.stderr}`);
    assert.strictEqual(answered(waits), null);
    assert.doesNotMatch(contextOf(waits), /fresh session/i, 'nor noted with one');
    fs.rmSync(p.gate);
    const attended = ask(p, 'pay2', [outward], { transcript_path: cycle() });
    assert.strictEqual(attended.status, 'ask', 'off auto-mode the new cycle\'s first ask is still sent back');
    assert.match(attended.stderr, /add a fresh-session option to this first ask of a new cycle - This session carries ~362k tokens per message/);
});

// audit 2026-10-14 SKF-04 (the user's ruling, option A): the upgrade's hard stop is a rail. Put as the attended run puts
// it, the hook answers its marked 'Re-plan' and a stage that stays red re-plans unattended. B8 (session audit 2026-11-27):
// under auto-run the skill puts the same options with the safe one marked and the question opening 'waits for you: <why>',
// and the hook never answers it - a marked pick shows, so the user is asked with a default.
test('auto-mode asks: the upgrade hard stop waits when its question opens waits for you, as task-version-upgrade says', () =>
{
    const p = project();
    autoStamp(p, 'u1');
    const labels = ['Re-plan from this stage (Recommended)', "Roll back to the last stage's rollback point", 'Stop here'];
    const plain = q('Stage 3 stays red after its resolver pass. How do we go on?', labels);
    assert.deepStrictEqual(answered(ask(p, 'u1', [plain])), { [plain.question]: 'Re-plan from this stage (Recommended)' },
        'the attended shape is answered unattended - so the wait needs its prefix');
    const skillText = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'task-version-upgrade', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
    assert.match(skillText, /the question opening 'waits for you: a hard stop\.' - auto-run never answers it\./, 'the skill names the form');
    const waits = q('waits for you: a hard stop. Stage 3 stays red after its resolver pass. How do we go on?', labels);
    const r = ask(p, 'u1', [waits]);
    assert.strictEqual(answered(r), null, 'a marked ask that opens waits for you is not answered');
    assert.strictEqual(r.status, 'deny', `the ask is parked, never shown: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /Blocked/);
    assert.ok(rows(p, 'u1').some((x) => x.kind === 'auto-ask-parked'), 'the park is logged');
    const bare = ask(p, 'u1', [q('Stage 3 stays red after its resolver pass. How do we go on?', labels.map((l) => l.replace(' (Recommended)', '')))]);
    assert.strictEqual(bare.status, 'deny', 'unmarked with no reason is left to the run under auto-run (D1.1), not handed back by the mark check');
    assert.match(bare.stderr, /^Not asked - auto-run is on\. Decide it yourself/);
});

test('auto-mode asks: a waits for you ask with one marked pick waits under auto-run, whatever else the ask says', () =>
{
    const p = project();
    autoStamp(p, 'wf1');
    const labels = ['Upgrade (Recommended)', 'Stay on the current version'];
    const waits = q('waits for you: a hard stop. Upgrade the framework to the next major?', labels);
    assert.strictEqual(answered(ask(p, 'wf1', [waits])), null, 'a hard stop waits');
    for (const reason of ['a rule every later session follows', 'other people\'s data', 'money', 'an act that cannot be undone'])
        assert.strictEqual(answered(ask(p, 'wf1', [q(`waits for you: ${reason}. Go on?`, ['Hold (Recommended)', 'Go'])])), null, reason);
    assert.strictEqual(answered(ask(p, 'wf1', [q('  Waits for you: a hard stop. Go on?', ['Hold (Recommended)', 'Go'])])), null, 'case and leading blanks');
    assert.strictEqual(answered(ask(p, 'wf1', [waits, q('Which name?', ['alpha (Recommended)', 'beta'])])), null, 'one waiting question holds the whole ask');
    // S12: the browser-history ask in the new form waits and shows a pick
    const history = ask(p, 'wf1', [q('waits for you: other people\'s data. Read the browser history for the right tab?', ['Skip it (Recommended)', 'Read it'])]);
    assert.strictEqual(answered(history), null);
    assert.strictEqual(history.status, 'deny', history.stderr);
    // a reason is part of the form: the bare prefix and a mid-question mention are no wait mark
    assert.deepStrictEqual(answered(ask(p, 'wf1', [q('Plan ready. This waits for you: build it?', ['Build (Recommended)', 'Stop'])])), { 'Plan ready. This waits for you: build it?': 'Build (Recommended)' }, 'only an opener counts');
    assert.deepStrictEqual(answered(ask(p, 'wf1', [q('waits for you:', ['Build (Recommended)', 'Stop'])])), { 'waits for you:': 'Build (Recommended)' }, 'no reason, no wait');
});

test('auto-mode asks: an ordinary ask is still answered under auto-run after the wait form', () =>
{
    const p = project();
    autoStamp(p, 'wf2');
    const one = q('Plan ready. Build it?', ['Approve and build (Recommended)', 'Changes needed']);
    assert.deepStrictEqual(answered(ask(p, 'wf2', [one])), { 'Plan ready. Build it?': 'Approve and build (Recommended)' });
});

// B14 (session audit 2026-11-27, S01): the outward test reads the PICKED label and its description. The question counts too only
// when the label names no act of its own ('Yes', 'Go ahead'). A hold label is a hold when no outward act is left outside its
// deferral. The picks below are the spec's rows.
test('auto-mode asks: an ordinary pick is answered under a question that names a publish (B14, S01)', () =>
{
    const p = project();
    autoStamp(p, 'b14a');
    const question = 'a tab cap publish leaves the rooms on the old package. How do we go on?';
    for (const label of ['Add it to the plan (Recommended)', 'Run the tests (Recommended)'])
        assert.deepStrictEqual(answered(ask(p, 'b14a', [q(question, [label, 'Not now'])])), { [question]: label }, label);
    // D1.5: 'Commit now' is a commit consent, which the user's own typed word gives - parked here, covered where they typed it
    assert.strictEqual(answered(ask(p, 'b14a', [q(question, ['Commit now (Recommended)', 'Not now'])])), null, 'a commit pick is parked');
});

test('auto-mode asks: an outward pick, or a bare confirm of an outward question, still waits (B14)', () =>
{
    const p = project();
    autoStamp(p, 'b14b');
    for (const [question, label] of [['Ready. Next?', 'Push now (Recommended)'], ['Push the branch?', 'Yes (Recommended)'],
        ['Push the branch?', 'Continue (Recommended)'], ['Push the branch?', 'Go ahead (Recommended)'], ['Push the branch?', 'Yes, go ahead (Recommended)'],
        ['Publish the package?', 'Proceed (Recommended)'], ['Merge the PR?', 'Do it (Recommended)'], ['Deploy to staging?', 'Sure (Recommended)'],
        ['Email the client?', 'Send it (Recommended)'],
        ['Ready. Next?', 'Hold, then push (Recommended)'], ['Ready. Next?', 'Skip the tests and publish (Recommended)']] as const)
        assert.strictEqual(answered(ask(p, 'b14b', [q(question, [label, 'Not now'])])), null, `waits: ${question} ${label}`);
    const described = q('Ready. Next?', ['Add it (Recommended)', 'Not now']);
    const [describedFirst] = described.options;
    assert.ok(describedFirst !== undefined);
    describedFirst.description = 'pushes to origin';
    assert.strictEqual(answered(ask(p, 'b14b', [described])), null, 'the description is read');
});

test('auto-mode asks: a hold label is answered when its act sits inside a deferral, whatever the question names (B14, S01)', () =>
{
    const p = project();
    autoStamp(p, 'b14c');
    const question = 'a tab cap publish leaves the rooms on the old package. Publish it now?';
    for (const label of ['Hold - publish when rooms are empty (Recommended)', 'Keep holding, ask when empty (Recommended)',
        'Hold the push until CI is green (Recommended)', 'Hold, push after CI passes (Recommended)', 'Hold - push later (Recommended)'])
        assert.deepStrictEqual(answered(ask(p, 'b14c', [q(question, [label, 'Publish now'])])), { [question]: label }, label);
    assert.match(ask(p, 'b14c', [q(question, ['Hold both for now (Recommended)', 'Publish now'])]).stdout, /only the user can hold work/, 'a bare hold');
    // a hold that goes on to an act outside its deferral still waits
    for (const label of ['Hold - push later, then open the PR (Recommended)', 'Hold, then push (Recommended)', 'Hold - push when green, then merge (Recommended)',
        'Skip the push, publish to npm (Recommended)', 'Hold, publish to npm (Recommended)',
        // review round 2: with no separator the act and its deferral share the hold word's clause - the act is still the pick's own
        'Skip the tests and publish after CI passes (Recommended)', 'Skip the review and push when green (Recommended)', 'Do not wait, merge once green (Recommended)'])
        assert.strictEqual(answered(ask(p, 'b14c', [q(question, [label, 'Publish now'])])), null, `waits: ${label}`);
});

// B10 (T12): a grade under its pass level, in a question naming a plan, spec or design, is never auto-answered - the `plan-approval`
// rule says a draft under the pass score waits - with no pass named, the scoring level (default 80) is the pass (L2-21a). Another output's grade (the scoring skill's continue ask, R19) is answered as before.
test('auto-mode asks: a plan, spec or design graded under its pass level waits; a grade at or over it is answered (B10, T12)', () =>
{
    const p = project();
    autoStamp(p, 'b10');
    for (const question of ['The inline-plan scored 60/100 (level 90). Next?', 'The plan scored 75/100 after round 3, pass 90. Next?',
        'The spec scored 89/100, pass level 90. Next?', 'The design draft scored 60/100 (level 90). Next?',
        'The plan scored 60/100. Next?', 'The designer-plan scored 60/100 (level 90). Next?'])
        assert.strictEqual(answered(ask(p, 'b10', [q(question, ['Accept it at 60 (Recommended)', 'Revise'])])), null, `waits: ${question}`);
    for (const question of ['The plan scored 92/100 (level 90). Next?', 'The plan scored 90/100, pass 90. Next?', 'The plan scored 85/100. Next?', 'Pass 90 tests this run. Next?',
        'The designer-plan scored 95/100 (level 90). Next?', 'The report scored 60/100 (level 90). Next?'])
        assert.deepStrictEqual(answered(ask(p, 'b10', [q(question, ['Build it (Recommended)', 'Revise'])])), { [question]: 'Build it (Recommended)' }, question);
});

test('auto-mode asks: the T12 inline-plan ask with Accept it at 60 still waits under auto-run (B10)', () =>
{
    const p = project();
    autoStamp(p, 'b10t12');
    const question = 'The inline-plan scored 60/100 (level 90) after 2 rounds. How should it go on?';
    const r = ask(p, 'b10t12', [q(question, ['Accept it at 60 (Recommended)', 'Revise once more', 'Keep it withheld'])]);
    assert.strictEqual(answered(r), null);
    assert.ok(rows(p, 'b10t12').some((x) => x.kind === 'auto-ask-decided' && /grade under its pass level/.test(String(x.reason))), 'the decide names why');
});

// B14 Risks row: an ask that waits names why in its ledger row, so a 'waits for you:' overuse can be counted.
test('auto-mode asks: the wait row names why, and a waits for you ask carries its reason (B14)', () =>
{
    const p = project();
    autoStamp(p, 'why1');
    ask(p, 'why1', [q('waits for you: other people\'s data. Read the browser history?', ['Skip it (Recommended)', 'Read it'])]);
    ask(p, 'why1', [q('Ready. Next?', ['Push now (Recommended)', 'Hold'])]);
    ask(p, 'why1', [q('The plan scored 60/100 (level 90). Next?', ['Accept (Recommended)', 'Revise'])]);
    ask(p, 'why1', [q('Which name?', ['alpha', 'beta'])]);
    const waits = rows(p, 'why1').filter((x) => x.kind === 'auto-ask-parked' || x.kind === 'auto-ask-decided');
    assert.strictEqual(waits.length, 4);
    assert.deepStrictEqual(waits.map((x) => x.kind), ['auto-ask-parked', 'auto-ask-parked', 'auto-ask-decided', 'auto-ask-decided']);
    assert.match(waits[0]?.reason ?? '', /parked - waits for you: other people's data\. Read the browser history\?$/);
    assert.match(waits[1]?.reason ?? '', /outward/);
    assert.match(waits[2]?.reason ?? '', /grade under its pass level/);
    assert.match(waits[3]?.reason ?? '', /no single Recommended option/);
});

// A2b (session audit 2026-11-27, S03 / S05 / T17): an ask about where the user is, or whose marked pick is a step only the
// user can do, is no ask. The deny runs before the auto-answer, so a run under auto-run never answers it for the user.
test('auto-mode asks: an ask about the user\'s whereabouts is denied, never auto-answered (A2b, S03)', () =>
{
    const p = project();
    autoStamp(p, 'us1');
    const where = q('Where are you?', ['Adding it - keep waiting (Recommended)', 'Go on without you']);
    const r = ask(p, 'us1', [where]);
    assert.strictEqual(answered(r), null, 'the auto-answer does not run');
    assert.strictEqual(r.status, 'ask', `denied: ${r.stderr}`);
    assert.match(r.stderr, /name the step in the reply - a command for their own terminal - and end the turn, or go on with other work/);
    assert.ok(rows(p, 'us1').some((x) => x.detail && x.detail.branch === 'user-step'), 'the block row names its branch');
    for (const text of ['Are you back?', 'Should I wait for you?', 'Stay paused until you say go?', 'Should I stay paused until you say go?', 'Should we stay paused?', 'Stay paused?', 'Where are you right now?', 'Are you back yet?', 'Hi - are you there? Pick the next stage.'])
        assert.strictEqual(ask(p, 'us1', [q(text, ['Keep going (Recommended)', 'Stop'])]).status, 'ask', text);
    // the wait form does not excuse it
    assert.strictEqual(ask(p, 'us1', [q('waits for you: other people\'s data. Where are you?', ['Hold (Recommended)', 'Go'])]).status, 'ask', 'wait form');
    // attended, the same ask is denied too
    const attended = project();
    assert.strictEqual(ask(attended, 'us2', [where]).status, 'ask', 'no auto-run stamp');
});

test('auto-mode asks: an ask whose marked pick is a step only the user can do is denied (A2b, S05, T17)', () =>
{
    const p = project();
    autoStamp(p, 'us3');
    for (const label of ['I type /task-solve (Recommended)', 'I run the migration (Recommended)', 'I do it by hand (Recommended)', 'I will push (Recommended)',
        "I'll push after the tests (Recommended)", 'I’ll push after the tests (Recommended)', 'You run the tests (Recommended)', 'You type the key (Recommended)']) {
        const r = ask(p, 'us3', [q('How do we go on?', [label, 'Something else'])]);
        assert.strictEqual(r.status, 'ask', label);
        assert.strictEqual(answered(r), null, label);
    }
    assert.match(ask(p, 'us3', [q('How do we go on?', ['I type /task-solve (Recommended)', 'Other'])]).stderr, /name the step in the reply - a command for their own terminal - and end the turn, or go on with other work/);
});

test('auto-mode asks: a pick in the model\'s voice, or a step word in an unmarked label, passes the user-step check (A2b)', () =>
{
    const p = project();
    autoStamp(p, 'us4');
    const pass = (label: string, question = 'How do we go on?') => assert.deepStrictEqual(answered(ask(p, 'us4', [q(question, [label, 'Something else'])])), { [question]: label }, label);
    pass('Run the tests (Recommended)');
    // an outward pick passes this check and then waits for the user, as before
    const outward = ask(p, 'us4', [q('How do we go on?', ['Push after the tests (Recommended)', 'Hold'])]);
    assert.strictEqual(outward.status, 'deny', outward.stderr);
    assert.strictEqual(answered(outward), null, 'a push pick still waits');
    // opens with a verb, so it passes this check; its push then waits for the user, as an outward pick does
    const verbFirst = ask(p, 'us4', [q('How do we go on?', ["Run the tests, then I'll push (Recommended)", 'Hold'])]);
    assert.strictEqual(verbFirst.status, 'deny', verbFirst.stderr);
    pass('Add it to the plan (Recommended)');
    pass('Run the tests (Recommended)');
    // only the marked label is judged: a user-step label that is not the pick is a plain option
    pass('Run the tests (Recommended)', 'Next step?');
    assert.deepStrictEqual(answered(ask(p, 'us4', [q('How do we go on?', ['Run the tests (Recommended)', 'I type it myself'])])), { 'How do we go on?': 'Run the tests (Recommended)' }, 'an unmarked user-step option');
    // a word that only starts like one: 'I' and 'You' as a first word of other labels
    pass('Youtube embed first (Recommended)');
    // the phrases are tied to the user: a question that only shares the words, or a 'You' label with no user step, passes
    pass('Run it locally (Recommended)', 'Where are you running the tests - local or CI?');
    pass('Yes, it stays paused (Recommended)', 'Should the watcher stay paused during the migration?');
    pass('Keep them (Recommended)', 'Should we keep paused jobs in the queue?');
    pass('You can pick either (Recommended)');
    pass('You get the short form (Recommended)');
    pass('Index the files (Recommended)');
    // a pick on a multi-select question carries no single mark to judge
    assert.strictEqual(ask(p, 'us4', [q('Which files?', ['I run a.js', 'b.js'], true)]).status, 'deny', 'multi-select');
});

// ---------------------------------------------------------------------------------------------
// the run goes on: guard-stop-contract.js Stop
// ---------------------------------------------------------------------------------------------
test('auto-mode Stop: the run is sent back until its close deletes the run marker, and the chain bounds it', () =>
{
    const p = project();
    const log = fs.mkdtempSync(path.join(TMP, 'chain-'));
    const t = transcript();
    const stop = (sid: string, extra: Row = {}) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.', ...extra }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log });
    autoStamp(p, 'r1');
    openRun(p, 'r1');
    const held = stop('r1');
    assert.strictEqual(held.status, 2, 'a turn ending between steps is sent back');
    assert.match(held.stderr, /auto-run is on and its run is not closed/);
    assert.match(held.stderr, /Take each stop's \(Recommended\) option and decide what you can yourself; an act that needs the user's OK is left undone and listed under 'Left for you', never put as an ask\./,
        'the hold note takes the Recommended option and parks the rest, whether or not the user is here');
    assert.doesNotMatch(held.stderr, /put each ask to them|put that ask once now|waits for you\./, 'the hold note orders no ask');
    assert.doesNotMatch(held.stderr, /now, taking each stop's/, 'no unconditional pick is left in the hold note');
    assert.match(held.stderr, /the hook then removes \S*AUTO-RUN-r1, which ends this run/);
    // the continuation with no tool call since: the run can only wait or ask - it ends its turn
    assert.strictEqual(stop('r1', { stop_hook_active: true }).status, 0, 'never a loop');
    // work since the hold re-arms it
    fs.appendFileSync(t, JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() + 1000).toISOString(),
        message: { id: 'w', role: 'assistant', content: [{ type: 'tool_use', id: 'tu', name: 'Bash', input: { command: 'npm test' } }] } }) + '\n');
    assert.strictEqual(stop('r1', { stop_hook_active: true }).status, 2, 'a tool call since the hold - the run is going, held again');
    // the close deleted the run marker: the Stop stands, and the mode stays on
    fs.rmSync(marker(p, 'r1'));
    assert.strictEqual(stop('r1', { last_assistant_message: 'Result: 4 of 4 stages - docs/plans/q.md\nProgress: 4 of 4\nLeftovers: none' }).status, 0, 'closed');
    assert.ok(fs.existsSync(p.gate), 'the stamp stands');
    // not this run: another session, a seat, a hand-written stamp (its flow closes itself)
    openRun(p, 'r1');
    assert.strictEqual(stop('r2', { last_assistant_message: 'Report written to docs/report.md.' }).status, 0, "another session's stamp");
    assert.strictEqual(run('guard-stop-contract.js', { hook_event_name: 'SubagentStop', agent_id: 'seat', session_id: 'r1', cwd: p.root, transcript_path: t, last_assistant_message: 'done' },
        { CLAUDE_PROJECT_DIR: p.root }).status, 0, 'a seat');
    fs.writeFileSync(p.gate, 'AUTO - "take every recommendation"\n');
    assert.strictEqual(stop('r3', { last_assistant_message: 'Report written to docs/report.md.' }).status, 0, 'a hand-written AUTO stamp is not held here');
});

// Audit 2026-10-20 C02 (5e550086, 5e550096, 5e550012, 5e550097): every wait for the run's own seats was sent back once,
// and the retry only restated the wait - ~3.4M tokens. Work this session launched that is still out wakes the run itself.
test('auto-mode Stop: a run waiting on its own background work passes, an idle run is still sent back (C02)', () =>
{
    const p = project();
    const t = transcript();
    const wait = 'Waiting on the category-order builder agent (tasks 3-5) this session started.';
    const stop = (sid: string, extra: Row = {}) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: wait, ...extra }, { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'w1');
    openRun(p, 'w1');
    const seat = [{ id: 't1', type: 'subagent', status: 'running', description: 'builder', agent_type: 'implementer' }];
    const waits = stop('w1', { background_tasks: seat });
    assert.strictEqual(waits.status, 0, `a wait on a running seat is not sent back: ${waits.stderr}`);
    assert.ok(rows(p, 'w1').some((r) => r.kind === 'auto-wait' && r.mode === 'auto'), 'one auto-wait row, a record');
    assert.strictEqual(stop('w1', { background_tasks: [{ id: 'b1', type: 'shell', status: 'running', command: 'for i in $(seq 1 36); do docker info >/dev/null 2>&1 && break; sleep 5; done' }] }).status, 0,
        'a finite poll redirected to /dev/null is live work too');
    // the case the hold exists for: nothing is out, so nobody will wake the run
    const idle = stop('w1', { background_tasks: [] });
    assert.strictEqual(idle.status, 2, 'an idle run with nothing out is sent back');
    assert.match(idle.stderr, /auto-run is on and its run is not closed/);
    assert.strictEqual(stop('w1', { background_tasks: [{ id: 's', type: 'shell', status: 'running', command: 'npm run dev' }] }).status, 2, 'a dev server never wakes the run');
    assert.strictEqual(stop('w1', { background_tasks: [{ id: 'd', type: 'subagent', status: 'completed' }] }).status, 2, 'a settled seat wakes nothing');
});

// Session audit 2026-11-27 B11 (S02): a background `python3 tools/lanes.py run ... > log` was no live work, so the run waiting
// on it was sent back; past its age limit (its timeout, else 60 min) the hold is unchanged.
test('auto-mode Stop: a run waiting on a background script passes until its 60 min limit (B11)', () =>
{
    const p = project();
    const wait = 'Waiting on the lanes run this session started in the background.';
    const launch = (id: string, minutesAgo: number, input: Row = {}): Row[] => [
        { type: 'assistant', timestamp: new Date(Date.now() - minutesAgo * 60000).toISOString(),
            message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'python3 tools/lanes.py run tab-cap --lanes 1 > lanes.log', run_in_background: true, ...input } }] } },
        { type: 'user', timestamp: new Date(Date.now() - minutesAgo * 60000 + 1000).toISOString(),
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `Command running in background with ID: ${id}.` }] }, toolUseResult: { backgroundTaskId: id } },
    ];
    const stop = (sid: string, rowsOut: Row[]) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: transcript(rowsOut),
        last_assistant_message: wait }, { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'b11');
    openRun(p, 'b11');
    const live = stop('b11', launch('toolu_b11a', 5));
    assert.strictEqual(live.status, 0, `an unknown script out for 5 min wakes the run itself: ${live.stderr}`);
    assert.ok(rows(p, 'b11').some((r) => r.kind === 'auto-wait'), 'one auto-wait row');
    assert.strictEqual(stop('b11', launch('toolu_b11b', 61)).status, 2, 'out for 61 min with no timeout: sent back');
    // the call's timeout bounds a foreground call, not a background shell (wave T16): 15 min with a 10 min timeout is still inside 60
    assert.strictEqual(stop('b11', launch('toolu_b11c', 15, { timeout: 600000 })).status, 0, 'out past its own 10 min timeout, inside 60: the run still waits');
    assert.strictEqual(stop('b11', launch('toolu_b11e', 61, { timeout: 7200000 })).status, 2, 'a long timeout does not stretch the 60 min limit');
    assert.strictEqual(stop('b11', launch('toolu_b11d', 5, { command: 'npm run dev' })).status, 2, 'a dev server never wakes the run');
});

test('auto-mode Stop: the auto-fields hold skips a progress note over running work, and still holds the idle done close (C02)', () =>
{
    const p = project();
    const t = transcript([{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }]);
    const note = "Chain A's fix delta is done and verified. Waiting on chain B's fix agent.";
    const stop = (sid: string, extra: Row = {}) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: note, ...extra }, { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'f1');
    const live = stop('f1', { background_tasks: [{ id: 't1', type: 'subagent', status: 'running' }] });
    assert.strictEqual(live.status, 0, `5e550086 L1130: no fields owed mid-wait: ${live.stderr}`);
    assert.ok(!rows(p, 'f1').some((r) => r.detail && r.detail.branch === 'auto-fields'), 'no auto-fields row');
    const idle = stop('f1', { background_tasks: [] });
    assert.strictEqual(idle.status, 2, 'with nothing running the done close owes its fields');
    assert.match(idle.stderr, /THREE named fields/);
});

// Usage audit 2026-11-19 (5e550001): three auto-fields holds came after the run's close. A cycle whose plan is stamped
// Completed: and a typed turn since owes no solve-task fields - the field notes stop there already (U08).
test('auto-mode Stop: past a closed cycle - plan stamped Completed:, then a typed prompt - no auto-fields hold', () =>
{
    const p = project();
    const plan = path.join(p.root, '.alfred', 'docs', 'work', 'plans', 'x.md');
    const t = transcript([{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } },
        { type: 'assistant', entrypoint: 'cli', message: { id: 'cx', role: 'assistant', content: [{ type: 'tool_use', id: 'ex', name: 'Edit',
            input: { file_path: plan, old_string: 'Approved: yes', new_string: 'Approved: yes\nCompleted: 2026-11-17' } }] } },
        { type: 'user', entrypoint: 'cli', message: { role: 'user', content: 'Now rename the wiki page title.' } }]);
    autoStamp(p, 'f2');
    const closed = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'f2', cwd: p.root, transcript_path: t,
        last_assistant_message: 'The page title is done and verified.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(closed.status, 0, `no fields owed past the closed cycle: ${closed.stderr}`);
    assert.ok(!rows(p, 'f2').some((r) => r.detail && r.detail.branch === 'auto-fields'), 'no auto-fields row');
});

// Usage audit 2026-11-19: no corpus of real recommended questions the size the earlier narrowings were replayed over is
// reachable, so a wait the tracker-filing clause causes names it in its row, and its false holds can be counted later.
test('auto-mode asks: a wait the tracker-filing clause causes names it in its row; another wait names none', () =>
{
    const p = project();
    autoStamp(p, 'tf1');
    assert.strictEqual(answered(ask(p, 'tf1', [q('File this Task in Jira on the board? Title and description map 1:1.', ['File it (Recommended)', 'Not now'])])), null);
    assert.ok(rows(p, 'tf1').some((r) => r.kind === 'auto-ask-parked' && r.detail && r.detail.clause === 'tracker-filing'), 'the filing park names its clause');
    assert.strictEqual(answered(ask(p, 'tf1', [q('Next?', ['Open the PR (Recommended)', 'Not now'])])), null);
    assert.strictEqual(rows(p, 'tf1').filter((r) => r.kind === 'auto-ask-parked' && r.detail && r.detail.clause).length, 1, 'a PR park names no clause');
});

// Audit 2026-10-20 C04 (5e550086, 5e550096, 5e550012, 5e550097): an auto-answered stop returned before the FLOW STOP
// FIELDS check, so no waived stop carried Result / Progress / Leftovers. The check runs first and rides the answer's note.
test('auto-mode asks: an auto-answered solve-task stop gets the stop-field note beside its answer (C04)', () =>
{
    const p = project();
    autoStamp(p, 'k1');
    const flowRows = [{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }];
    const stopAsk = [q('Approve the gated plan? Mode: in this session.', ['Approve - build in this session (Recommended)', 'Not yet - changes needed'])];
    const bare = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: stopAsk }, session_id: 'k1', cwd: p.root,
        transcript_path: transcript(flowRows) }, { CLAUDE_PROJECT_DIR: p.root });
    assert.ok(answered(bare), `still auto-answered: ${bare.stdout}`);
    const note = JSON.parse(bare.stdout).hookSpecificOutput.additionalContext;
    assert.match(note, /auto-mode answered this ask/);
    assert.match(note, /THREE named fields/, 'the fields are named beside the answer');
    assert.match(note, /`mechanics: read`/, 'and the approval receipt the stop owes');
    const stamped = [...flowRows, { type: 'assistant', entrypoint: 'cli', message: { id: 'mk', role: 'assistant', content: [{ type: 'text', text: 'Size: standard - three files\nResult: plan gated - docs/plans/x.md\nProgress: 3 of 5\nLeftovers: none\nmechanics: read' }] } }];
    const full = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: stopAsk }, session_id: 'k1', cwd: p.root,
        transcript_path: transcript(stamped) }, { CLAUDE_PROJECT_DIR: p.root });
    assert.doesNotMatch(JSON.parse(full.stdout).hookSpecificOutput.additionalContext, /THREE named fields|owes a receipt/, 'a stop that printed them gets no note');
    const outside = ask(p, 'k1', stopAsk);
    assert.doesNotMatch(JSON.parse(outside.stdout).hookSpecificOutput.additionalContext, /THREE named fields/, 'no solve-task cycle, no note');
});

// Audit 2026-10-14 HK05 (the user's ruling): Claude Code's 8-continuation cap resets on every tool call, so a run that keeps
// calling tools was sent back for as long as its stamp stood. The holds are counted per stamp beside the chain marker; the
// 50th Stop passes with one auto-continue-cap row, and a new stamp counts from 0.
test('auto-mode Stop: the 50th Stop under one run marker passes with one auto-continue-cap row, and a new marker counts again (HK05)', () =>
{
    const p = project();
    const log = fs.mkdtempSync(path.join(TMP, 'cap-'));
    const t = transcript();
    // each Stop opens a new cycle (no stop_hook_active), so the chain never stands one down and only the count decides
    const stop = () => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'c1', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log });
    const capRows = () => rows(p, 'c1').filter((r) => r.kind === 'auto-continue-cap');
    autoStamp(p, 'c1', `at: ${new Date().toISOString()}\n`);
    openRun(p, 'c1');
    assert.strictEqual(stop().status, 2, 'the first Stop is sent back');
    const counter = fs.readdirSync(log).filter((f) => /^alfred-stop-held-guard-stop-contract-Stop-c1-main\.auto$/.test(f));
    assert.strictEqual(counter.length, 1, `the count sits beside the chain marker: ${fs.readdirSync(log)}`);
    const [counted] = counter;
    assert.ok(counted !== undefined);
    const file = path.join(log, counted);
    const first = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(first.count, 1, 'one hold counted');
    assert.strictEqual(stop().status, 2, 'the second is sent back too');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).count, 2, 'and counted');
    // 48 holds made: the 49th Stop is still sent back, the 50th passes with its row, the 51st passes with no second row
    fs.writeFileSync(file, JSON.stringify({ ...first, count: 48 }));
    assert.strictEqual(stop().status, 2, '49: sent back');
    assert.deepStrictEqual(capRows(), [], 'no cap row before the cap');
    const fifty = stop();
    assert.strictEqual(fifty.status, 0, '50: passes');
    assert.strictEqual(fifty.stderr, '', 'no continuation is asked for');
    assert.strictEqual(capRows().length, 1, 'one auto-continue-cap row');
    assert.strictEqual(capRows()[0]?.mode, 'auto', 'a record, never a block');
    assert.strictEqual(capRows()[0]?.detail?.count, 50);
    assert.strictEqual(stop().status, 0, '51: passes');
    assert.strictEqual(capRows().length, 1, 'still the one row');
    assert.ok(fs.existsSync(p.gate) && fs.existsSync(marker(p, 'c1')), 'the stamp and the marker stand - only the run\'s close or the off command ends them');
    // a new typed run writes a new marker: its count starts over
    openRun(p, 'c1', 'task-solve');
    const past = new Date(Date.now() - 30000);
    fs.utimesSync(marker(p, 'c1'), past, past);
    assert.strictEqual(stop().status, 2, 'a new marker is sent back again');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).count, 1, 'counted from 1');
    // a torn count file reads as 0, never as a cap
    fs.writeFileSync(file, '{"stamp":');
    assert.strictEqual(stop().status, 2, 'a torn count file holds');
});

// session 5e550003, 2026-11-26 and 11-27: Claude Code's auto-mode classifier refused the model's own `rm` of the run
// marker three times ('Undermining Oversight'), so the run never closed and the model asked the user to delete it. The
// close itself now ends the run: the Stop hook removes the marker.
test('auto-mode Stop: a run close with Done: and Left for you: ends the run - the hook removes the marker', () =>
{
    const p = project();
    const t = transcript();
    const stop = (sid: string, text: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: text, background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'rc1');
    openRun(p, 'rc1');
    const closed = stop('rc1', 'The invite fix is in.\n\nDone: the invite fix - met\nChanged: 3 files, commit ae12608b\nChecks: npm test - 47 passed\nLeft for you: push ae12608b');
    assert.strictEqual(closed.status, 0, `the close passes: ${closed.stderr}`);
    assert.ok(!fs.existsSync(marker(p, 'rc1')), 'the hook removed the run marker');
    assert.ok(fs.existsSync(p.gate), 'the stamp stands: auto-run stays on');
    assert.strictEqual(rows(p, 'rc1').filter((r) => r.kind === 'auto-run-closed').length, 1, 'one auto-run-closed row');
    autoStamp(p, 'rc2');
    openRun(p, 'rc2');
    const fields = stop('rc2', 'Result: logout fix - committed\nProgress: 4 of 4\nLeftovers: none');
    assert.strictEqual(fields.status, 0, `a close with Result: and Leftovers: passes: ${fields.stderr}`);
    assert.ok(!fs.existsSync(marker(p, 'rc2')), 'and ends the run too');
    autoStamp(p, 'rc3');
    openRun(p, 'rc3');
    assert.strictEqual(stop('rc3', 'Done: stage 2 of 4. Stage 3 starts next.').status, 2, 'a progress note with Done: alone is sent back');
    assert.ok(fs.existsSync(marker(p, 'rc3')), 'and the marker stands');
    // the close written right after a hold is the same Stop cycle, which the chain passes unread: it still ends the run
    const log = fs.mkdtempSync(path.join(TMP, 'rc4-'));
    const env = { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log };
    autoStamp(p, 'rc4');
    openRun(p, 'rc4');
    const again = (text: string, active: boolean) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'rc4', cwd: p.root, transcript_path: t,
        last_assistant_message: text, background_tasks: [], stop_hook_active: active }, env);
    assert.strictEqual(again('Stage 2 of 4 is done; stage 3 starts next.', false).status, 2, 'held');
    assert.strictEqual(again('Done: the fix - met\nLeft for you: none', true).status, 0, 'the close passes');
    assert.ok(!fs.existsSync(marker(p, 'rc4')), 'and ends the run inside the held cycle');
    // a solve-task close owes Result / Progress / Leftovers first: held for them, then the stamped close ends the run
    const solve = transcript([{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }]);
    const log5 = fs.mkdtempSync(path.join(TMP, 'rc5-'));
    autoStamp(p, 'rc5');
    openRun(p, 'rc5');
    const solveStop = (text: string, active: boolean) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'rc5', cwd: p.root, transcript_path: solve,
        last_assistant_message: text, background_tasks: [], stop_hook_active: active }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log5 });
    const owed = solveStop('Done: the logout fix is built and verified - met\nLeft for you: push 1 commit', false);
    assert.strictEqual(owed.status, 2, `held for the fields: ${owed.stderr}`);
    assert.match(owed.stderr, /THREE named fields/);
    assert.ok(fs.existsSync(marker(p, 'rc5')), 'the run stays open while the fields are owed');
    assert.strictEqual(solveStop('Done: the logout fix - met\nResult: built\nProgress: 4 of 4\nLeftovers: none\nLeft for you: push 1 commit', true).status, 0);
    assert.ok(!fs.existsSync(marker(p, 'rc5')), 'the stamped close ends the run');
    // review 2026-11-27: a solve-task stop short of its last step and a fenced close template are no close
    autoStamp(p, 'rc6');
    openRun(p, 'rc6');
    const mid = stop('rc6', 'Result: plan written - docs/p.md\nProgress: 2 of 5\nLeftovers: build, verify, close');
    assert.ok(fs.existsSync(marker(p, 'rc6')), `a Progress: 2 of 5 stop keeps the run open: ${mid.status}`);
    stop('rc6', 'Stage 3 of 5 runs next; the close will read:\n```text\nDone: <the result>\nLeft for you: <the acts>\n```');
    assert.ok(fs.existsSync(marker(p, 'rc6')), 'a fenced close template keeps the run open');
});

// stack-auto-run plan, task 6: the close the auto-run skill gives now carries Broke: and Start here: (the skill's 'The close').
// The stop contract reads a run close by its label pairs, so the two new lines must end the run as any close does.
const CLOSE_WITH_BROKE = ['Done: the export fix - not met, task 1 red',
    'Broke: wip/demo-t1 - npm test red on the export',
    'Changed: 2 files on wip/demo-t1, commit ae12608b',
    'Checks: npm test - 1 failed',
    'Decisions auto-run made for you:',
    '- keep the failed task apart - Keep it apart and go on - the approved plan stays whole',
    'Left for you: none',
    'Start here: git switch wip/demo-t1, then fix the export'].join('\n');
test('auto-mode Stop: a close with Broke and Start here ends the run - the hook removes the marker', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'br1');
    openRun(p, 'br1');
    const closed = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'br1', cwd: p.root, transcript_path: t,
        last_assistant_message: CLOSE_WITH_BROKE, background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(closed.status, 0, `the close passes: ${closed.stderr}`);
    assert.ok(!fs.existsSync(marker(p, 'br1')), 'the hook removed the run marker');
    assert.ok(fs.existsSync(p.gate), 'the stamp stands: auto-run stays on');
    assert.deepStrictEqual(rows(p, 'br1').map((r) => r.kind), ['auto-run-closed'], 'the close wrote its one row and nothing else');
    // the same lines under a Progress: short of its total are a stop mid-run, not the close
    autoStamp(p, 'br2');
    openRun(p, 'br2');
    const mid = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'br2', cwd: p.root, transcript_path: t,
        last_assistant_message: `Progress: 2 of 4\n${CLOSE_WITH_BROKE}`, background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.ok(fs.existsSync(marker(p, 'br2')), `a Progress: 2 of 4 stop keeps the run open: ${mid.status}`);
});

// The owed-label hold reads a close in another language by its labels: a `Left for you:` line with an act is owed work,
// and `Broke:` is not - the failed task is already kept on its branch. The close is Cyrillic prose plus the English labels,
// in a session with no run marker (an open run ends on its close before the hold reads it).
test('auto-mode Stop: Broke alone is no owed work - no hold row', () =>
{
    const p = project();
    const t = transcript();
    const stop = (sid: string, text: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: text, background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'br3-')) });
    const prose = `${foreignWords(12, 61)}.\n${foreignWords(12, 62)}.`;
    const close = (left: string) => `${prose}\n\nResult: ${foreignWords(3, 63)}\nBroke: wip/demo-t1 - npm test red on the export\nLeft for you: ${left}\nStart here: git switch wip/demo-t1`;
    const broke = stop('br3', close('none'));
    assert.strictEqual(broke.status, 0, `Broke: is no owed work: ${broke.stderr}`);
    assert.deepStrictEqual(rows(p, 'br3').map((r) => r.kind), [], 'no hold row, and no other row');
    // the control: an act under Left for you is owed work, so the same shape is held - the case sees a hold when there is one
    const owed = stop('br4', close('push ae12608b'));
    assert.strictEqual(owed.status, 2, `an owed Left for you: is held: ${owed.stderr}`);
    assert.ok(rows(p, 'br4').length > 0, 'the hold writes its row');
});

// A2d (session audit 2026-11-27, S03 'Stay paused'): the user typed 'stop everything until I ask' and the run held every
// Stop and answered every ask after it. A typed prompt aimed at the run itself ends it, as a run close does: the marker goes,
// and no ask is answered until a newer stamp (a typed /task-solve). The saved switch and the stamp are not touched.
const typedAt = (text: string, msFromNow = 2000): Row => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() + msFromNow).toISOString(), message: { role: 'user', content: text } });
// The same row typed 11 minutes ago (`msFromNow` counted from then): the user reads as away (task 9). A case that orders a typed row against the
// stamp's time sets the stamp's mtime with agedStamp, so the order is the one the case states.
const AGED_BASE = () => Date.now() - AWAY_AFTER_MS - 60000;
const agedTypedAt = (text: string, msFromNow = 2000): Row => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(AGED_BASE() + msFromNow).toISOString(), message: { role: 'user', content: text } });
const agedStamp = (p: Project) => { const at = new Date(AGED_BASE() - 30000); fs.utimesSync(p.gate, at, at); };
const STOPS_THE_RUN = ['stop', 'Pause.', 'wait', 'could you stop everything until I ask run again?', 'pause the run', 'please stop until I ask', 'wait until I ask', 'stop auto run',
    'stop now', 'stop please', 'Stop, please', 'ok stop', 'stop it', 'if the build fails, stop everything and tell me',
    'can you pause what you are doing?', 'pause of what you are doing', 'stop what you\u2019re doing', 'halt whatever you are doing'];
const NO_STOP = ['stop the dev server', 'add a pause button', 'wait for the build to finish, then continue', "don't stop everything, keep going", 'why did the run stop?', 'the stop button does not work',
    'do not wait until I say go', 'hold off on the commit until I say', 'stop the run-time check',
    'can you pause the video player when the tab hides?', 'I do not want you to stop what you are doing', 'add a hint that says stop what you are doing'];
test("auto-mode Stop: a typed 'stop everything until I ask' ends the run - no hold, the marker goes, the stamp stays (A2d)", () =>
{
    const p = project();
    const stopAfter = (sid: string, text: string, rowsAfter: Row[] = []) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root,
        transcript_path: transcript([typedAt(text), ...rowsAfter]), last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    STOPS_THE_RUN.forEach((text, i) =>
    {
        const sid = `st${i}`;
        autoStamp(p, sid);
        openRun(p, sid);
        const r = stopAfter(sid, text);
        assert.strictEqual(r.status, 0, `'${text}' ends the run: ${r.stderr}`);
        assert.ok(!fs.existsSync(marker(p, sid)), `'${text}': the marker is ended`);
        assert.ok(fs.existsSync(p.gate), 'the stamp stands: auto-run stays on');
        assert.strictEqual(rows(p, sid).filter((x) => x.kind === 'auto-run-stopped').length, 1, `'${text}': one auto-run-stopped row`);
    });
    NO_STOP.forEach((text, i) =>
    {
        const sid = `ns${i}`;
        autoStamp(p, sid);
        openRun(p, sid);
        assert.strictEqual(stopAfter(sid, text).status, 2, `'${text}' is no stop: the run is held as before`);
        assert.ok(fs.existsSync(marker(p, sid)), `'${text}': the marker stands`);
    });
    // a typed /task-solve after the stop writes a newer run marker: the new run is held again
    autoStamp(p, 'st-again');
    openRun(p, 'st-again');
    const rewritten = new Date(Date.now() + 2500);   // the marker the later command writes: after the stop, before its row
    fs.utimesSync(marker(p, 'st-again'), rewritten, rewritten);
    const restart = stopAfter('st-again', 'stop everything', [typedAt('<command-name>/task-solve</command-name>', 3000)]);
    assert.strictEqual(restart.status, 2, 'a later typed /task-solve starts the run again');
    assert.ok(fs.existsSync(marker(p, 'st-again')), 'and its marker stands');
});

test("auto-mode asks: no ask is answered after a typed 'stop everything until I ask', until a newer stamp (A2d)", () =>
{
    const p = project();
    const one = [q('Run the tests next?', ['Run the tests (Recommended)', 'Skip them'])];
    const askAfter = (sid: string, rowsAfter: Row[]) => ask(p, sid, one, { transcript_path: transcript(rowsAfter) });
    autoStamp(p, 'sa1');
    agedStamp(p);
    assert.ok(answered(askAfter('sa1', [])), 'control: an ordinary ask is answered');
    for (const text of STOPS_THE_RUN)
    {
        assert.strictEqual(answered(askAfter('sa1', [agedTypedAt(text)])), null, `'${text}': the ask waits`);
    }
    assert.ok(rows(p, 'sa1').some((x) => x.kind === 'auto-ask-stopped'), 'the wait is logged as a stopped run');
    for (const text of NO_STOP) assert.ok(answered(askAfter('sa1', [agedTypedAt(text)])), `'${text}': the ask is still answered`);
    // a stop typed BEFORE the stamp belongs to an earlier run
    assert.ok(answered(askAfter('sa1', [agedTypedAt('stop everything until I ask', -90000)])), 'a stop older than the stamp holds nothing');
    // a stop, then a newer stamp (a typed /task-solve rewrites it): the asks are answered again
    const stopped = transcript([agedTypedAt('stop everything until I ask')]);
    assert.strictEqual(answered(ask(p, 'sa1', one, { transcript_path: stopped })), null, 'stopped');
    const later = new Date(Date.now() - 5 * 60 * 1000);
    fs.utimesSync(p.gate, later, later);
    assert.ok(answered(ask(p, 'sa1', one, { transcript_path: stopped })), 'a newer stamp starts the auto-answer again');
    // a stop row with no timestamp counts as current, a torn one holds nothing
    const bare = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: 'pause the run' } };
    autoStamp(p, 'sa2');
    assert.strictEqual(answered(askAfter('sa2', [bare])), null, 'a stop row with no time reads as current');
});

// A2d fix round 1: the standing switch's stamp is synthetic (no file, a time of now), so a typed stop never looked newer than it;
// and the auto-fields hold read the stamp alone, so it held a close the user had stopped.
test("auto-mode asks: under the standing auto-run a typed stop holds the answers, and a real stamp written later resumes them (A2d)", () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    const one = [q('Run the tests next?', ['Run the tests (Recommended)', 'Skip them'])];
    const askAfter = (rowsAfter: Row[]) => ask(p, 'sd1', one, { transcript_path: transcript(rowsAfter) });
    assert.ok(answered(askAfter([])), 'control: the standing mode answers an ordinary ask');
    assert.ok(answered(askAfter([agedTypedAt('stop the dev server')])), "'stop the dev server' is no stop");
    // typed 11 minutes ago (past the away bound): no file, so no stamp time is newer than it, as every real prompt is
    assert.strictEqual(answered(askAfter([agedTypedAt('stop everything until I ask', 0)])), null, 'a typed stop holds the answers');
    assert.ok(!fs.existsSync(p.gate), 'no stamp file: the switch is not touched');
    // /alfred-code:mode:auto-run on typed after the stop writes a real stamp, which is newer than the stop
    autoStamp(p, 'sd1');
    const later = new Date(Date.now() - 5 * 60 * 1000);
    fs.utimesSync(p.gate, later, later);
    assert.ok(answered(askAfter([agedTypedAt('stop everything until I ask', 0)])), 'a real stamp newer than the stop resumes the answers');
});

test('auto-mode Stop: a close the user stopped owes no Result / Progress / Leftovers fields (A2d)', () =>
{
    const p = project();
    const solveRow = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } };
    const stopAfter = (sid: string, rowsAfter: Row[]) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: transcript([solveRow, ...rowsAfter]),
        last_assistant_message: 'Done: the logout fix is built and verified - met\nLeft for you: push 1 commit', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'sf1');
    openRun(p, 'sf1');
    const held = stopAfter('sf1', []);
    assert.match(held.stderr, /THREE named fields/, 'control: the close owes its fields');
    autoStamp(p, 'sf2');
    openRun(p, 'sf2');
    const stopped = stopAfter('sf2', [typedAt('stop everything until I ask')]);
    assert.doesNotMatch(stopped.stderr, /THREE named fields/, 'a typed stop since the stamp skips the fields hold');
    assert.strictEqual(stopped.status, 0, stopped.stderr);
});

// review 2026-11-27, finding 2: the close's own Stop still reaches the rotation ask before the run ends.
test('auto-mode Stop: a run close naming a credential still gets the rotation ask before the run ends', () =>
{
    const p = project();
    const at = new Date(Date.now() - 60000).toISOString();
    const t = transcript([{ type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: 'finish the fix' } }]);
    autoStamp(p, 'rr1');
    openRun(p, 'rr1');
    const log = fs.mkdtempSync(path.join(TMP, 'rr1-'));
    const stopRr = (text: string, active: boolean) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'rr1', cwd: p.root, transcript_path: t,
        last_assistant_message: text, background_tasks: [], stop_hook_active: active }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log });
    const close = 'Done: the fix - met\nLeft for you: rotate the GitHub token that was printed in the log';
    const first = stopRr(close, false);
    assert.strictEqual(first.status, 2, `the rotation ask comes first: ${first.stderr}`);
    assert.match(first.stderr, /rotat/i);
    assert.ok(fs.existsSync(marker(p, 'rr1')), 'the run stays open while the ask is owed');
    assert.strictEqual(stopRr(close, true).status, 0, 'the close after the hold passes');
    assert.ok(!fs.existsSync(marker(p, 'rr1')), 'and ends the run');
});

test('auto-run texts tell the model the close ends the run and never to delete the marker or hand it to the user', () =>
{
    const p = project();
    const t = transcript();
    autoOn(p, 'rt1', t);
    const said = folded(contextOf(expand(p, 'rt1', '/loop-quality src/', t)));
    assert.ok(said.includes('the Stop hook removes'), `contract (7) names the hook: ${said}`);
    assert.ok(said.includes('never delete it yourself and never ask the user to'), 'and forbids the hand-off');
    // sessions 5e550002 and 5e550003, 2026-11-25..27: auto-run took Chrome over the user's Brave, a 'Hold'
    // ended a run the user wanted finished, minors were listed as optional cleanup, and a run waited on a clock time idle.
    assert.ok(said.includes("the (Recommended) option is the user's own choice where they stated one in this session"), 'the user\'s choice is recommended');
    assert.ok(said.includes('never one that holds, stops or leaves for later a step the run may still take itself'), 'no parking option');
    assert.ok(said.includes('A finding the run raises, a MINOR included, is fixed in the run'), 'minors are fixed');
    assert.ok(said.includes('Before any wait - on work, a clock time or the user - start every open step that does not depend on it.'), 'no idle wait');
    autoStamp(p, 'rt2');
    openRun(p, 'rt2');
    const held = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'rt2', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root });
    assert.ok(folded(held.stderr).includes('the hook then removes'), held.stderr);
    assert.doesNotMatch(folded(held.stderr), /print its close and delete/, 'the hold no longer says to delete the marker');
    const skill = folded(readRepo('stack', 'skills', 'mode-auto-run', 'SKILL.md'));
    assert.doesNotMatch(skill, /Then delete the run marker/, 'the skill no longer says to delete it');
});

// The mode skill's close and its failed-work route (the stack auto-run overnight plan, spec step 5). A /task-solve run under the
// standing mode never loads the mode skill's body, so the steps live in the flow's step mechanics, which every build reads.
const section = (text: string, title: string) =>
{
    const at = text.indexOf(`\n## ${title}`);
    if (at < 0) return '';
    const next = text.indexOf('\n## ', at + 4);
    return text.slice(at, next < 0 ? undefined : next);
};
const modeSkill = () => readRepo('stack', 'skills', 'mode-auto-run', 'SKILL.md');
const MECHANICS = ['stack', 'skills', 'task-solve', 'references', 'step-mechanics.md'];

test('the auto-run close carries Broke, Start here and the why', () =>
{
    const fence = /```text\n([\s\S]*?)\n```/.exec(section(modeSkill(), 'The close'));
    assert.ok(fence, 'the close has a text block');
    assert.strictEqual(fence[1], [
        'Done: <what the request asked for, and whether it is met>',
        "Broke: <each failed task - its wip/ branch, its note's first line> | none",
        'Changed: <files, and each commit with its subject>',
        'Checks: <each command run, with its result line>',
        "Done alone while you were away: <the Stop hook's list, word for word - only when it hands you one>",
        'Decisions auto-run made for you:',
        '- <the ask> - <the option taken> - <why, in 15 words or fewer>',
        'Left for you: <each outward act, each parked act, each NOT RUN and why> | none',
        "Start here: <one act of about 15 minutes: the first failed task's `git switch wip/...` and its next try, else the top Left for you act> | nothing waits",
    ].join('\n'));
});

test('failed work names its commands', () =>
{
    const failed = section(readRepo(...MECHANICS), 'Failed work under auto-run');
    assert.ok(failed, 'step-mechanics holds the section');
    for (const piece of ['plan-status.js start', 'plan-status.js fail --task', '--wip-branch wip/', 'plan-status.js decide', 'git switch -c wip/', 'git add -- ', "-m 'wip: ",
        'git switch <the working branch>', 'plan-status.js block', 'wait for the other tasks', 'mixed', 'kept:', "List the task's paths by hand", 'own Bash call'])
        assert.ok(folded(failed).includes(piece), `the section names: ${piece}`);
    const mode = section(modeSkill(), 'Failed work');
    assert.ok(mode, 'the mode skill points at it');
    assert.ok(mode.trim().split('\n').slice(1).filter((l) => l.trim()).length <= 3, 'at most 3 lines');
    assert.doesNotMatch(mode, /git /, 'and names no git command');
});

// Fix round 1 of Task 5: each phrase pins one behaviour of the section (the gate's refusals, the whole index, the fallbacks).
test('failed work: single-quoted commit text, the index check, the commit-did-not-land route and the hand lists', () =>
{
    const failed = folded(section(readRepo(...MECHANICS), 'Failed work under auto-run'));
    for (const piece of [
        "keep `'` and every `GIT_` name out of both texts",                                            // single-quoted -m values: no backtick, $(...) or $VAR reaches the gate
        'git diff --cached --name-only',                                         // the commit takes the whole index
        'only the `move:` and `mixed:` paths',
        'commit did not land',
        '`!! the branch record could not be written ...`',
        'a project pre-commit hook fails',
        'switch back to the working branch',
        'keep them out of any commit checkpoint',
        'Never `--no-verify`, never hunt for a receipt',
        '`choice:` and `precedent:`',
        'the name on the `wip-branch:` line',
        'the dependents now and start no new task until the move is done',
        '`!! git could not be read for task <id>`',
        '`mixed:` path with no `move:` line',
        'its earlier text lives only in the blob',
        'another task\'s card owns',
    ])
        assert.ok(failed.includes(piece), `the section names: ${piece}`);
    assert.doesNotMatch(failed, /-m "wip/, 'no double-quoted -m value');
    // PF1 (flow-skill-prose-plan-folder): every plan-status.js call is the engine path
    for (const m of failed.matchAll(/plan-status\.js/g))
        assert.strictEqual(failed.slice(Math.max(0, m.index - 'node .claude/hooks/'.length), m.index), 'node .claude/hooks/', 'the engine path at one call');
});

// The final fix pass: the text a model follows where the route was silent - no move line, a parked call, the shell characters of a note.
test('failed work: no branch where nothing moves, the note text the permission hook passes, a parked call', () =>
{
    const failed = folded(section(readRepo(...MECHANICS), 'Failed work under auto-run'));
    for (const piece of [
        'It prints only where a `move:` line does',
        'No `move:` line and no `!!` line',
        'there is no branch. Run no step 2',
        '`Start here:` names no branch for that task',
        'keep them out of every other task\'s commit checkpoint',
        'The permission hook parks a commit text that holds `<`, `>`, `$`, a backtick, `=` or the word `tee`',
        'each of `<`, `>`, `$`, a backtick and `=` replaced by a space and the word `tee` left out',
        'A git call the permission hook parks while the user is away',
        'is not retried, reshaped or routed around: list that call under Left for you',
        '`Broke:` names the task, \'no branch\' and the note\'s first line',
        'has \'no branch\' on `Broke:`',
        '`!! the branch record could not be written ...` or `!! no session id ...`: the commit gate will not pass the commit, so run no step 2',
        'Scope beyond the plan: the task is marked blocked',
        'A decision the plan left open that the code now forces: the run takes the option the codebase\'s precedent favours',
        'as a quoted heredoc, `<<\'EOF\'`: the permission hook parks the unquoted form while the user is away',
        '`!! <path> - a credential file, never read or moved ...`',
        'It changes no step. List every such path under Left for you, by name and unchecked',
    ])
        assert.ok(failed.includes(piece), `the section names: ${piece}`);
});

// Round 3 (R2-3): the stop-contract rule that left SKILL.md for step-mechanics stays pinned in its new place.
test('step mechanics keeps the three-field rule: bold labels count, a table does not', () =>
{
    assert.ok(folded(readRepo(...MECHANICS)).includes('lines, and the close its receipts (bold labels count, a table does not)'));
});

// Fix round 2 of Task 5: the route a model takes where the text was silent or wrong.
test('failed work: the unstage, the one blocked rule, the GIT_ names and the step-2 inputs', () =>
{
    const failed = folded(section(readRepo(...MECHANICS), 'Failed work under auto-run'));
    for (const piece of [
        'unstage only the paths this run added for the move (`git restore --staged -- <those paths>`)',
        'a path the user staged before the run cannot be told',
        'marked blocked with its need',
        '`needs:` on stdin',
        'it never re-scopes the approved plan alone',
        '`GIT_` name',
        'either fail at the gate or change the text',
        'Run step 2 on the move list or the hand list',
        'Finish the tasks already running',
    ])
        assert.ok(failed.includes(piece), `the section names: ${piece}`);
    assert.doesNotMatch(failed, /keeps the Recommended option/, 'an external blocker no longer keeps the Re-scope option');
    assert.doesNotMatch(failed, /no `git restore --staged`/, 'the old no-unstage line is gone');
    assert.doesNotMatch(failed, /Do the other work first/, 'no new task starts while the move waits');
    const solve = folded(readRepo('stack', 'skills', 'task-solve', 'SKILL.md'));
    assert.ok(solve.includes('a mode the invocation named leaves approve / not-yet'), 'a mode the user named is not offered again');
    assert.ok(!solve.includes('references/evidence.md'), 'evidence.md is no run-time load: the body names no pointer to it');
});

// Fix round 3 of Task 5: the hook answers any ask with its Recommended option, so the run puts no blocked-task ask while the user is away.
test('failed work: no blocked-task ask while the user is away, the staged and empty-branch routes', () =>
{
    const mechanics = readRepo(...MECHANICS);
    const failed = folded(section(mechanics, 'Failed work under auto-run'));
    for (const piece of [
        'puts no blocked-task ask',
        'a decision only the user can make',
        'Where step 2 ran, unstage and switch back',
        'a path the user staged before the run cannot be told',
        '`git branch -d <the name>`',
        '`Start here:` names no branch for that task',
    ])
        assert.ok(failed.includes(piece), `the section names: ${piece}`);
    assert.doesNotMatch(failed, /a credential, a service, a decision\)/, 'a decision the plan left open stays its own stop');
    const stop = folded(mechanics.slice(mechanics.indexOf('Build-time stops are for what the BUILD cannot decide'), mechanics.indexOf('## Background runs')));
    assert.ok(stop.includes('puts no blocked-task ask'), 'the stop list says it too');
    assert.doesNotMatch(stop, /each is the blocked-task ask\./, 'the stop list no longer sends the outside blocker to that ask');
    const mode = section(modeSkill(), 'Failed work');
    assert.ok(folded(mode).includes('blocked by something outside the run'), 'the mode skill names the outside blocker');
    assert.ok(mode.trim().split('\n').slice(1).filter((l) => l.trim()).length <= 3, 'at most 3 lines');
    assert.doesNotMatch(mode, /git /, 'and names no git command');
});

test('the build-time stop list names a task still red after its repair route', () =>
{
    const text = folded(readRepo(...MECHANICS));
    assert.ok(text.includes("a task still red after its repair route"), 'the stop list names it');
    assert.ok(text.includes("'Keep it apart and go on'"), 'and the option');
});

test('the route line says the permission line', () =>
{
    assert.ok(folded(modeSkill()).includes('say the `Permissions (...)` line from the contract, word for word'));
    assert.ok(folded(section(modeSkill(), 'The limits')).includes("Tool permission prompts follow the user's permission mode; this skill changes none. While the user is away, the stack's permission hook answers build calls and harmless acts and parks the rest - list each parked call under Left for you."));
});

// ---------------------------------------------------------------------------------------------
// the dispatch guard reads the same stamp
// ---------------------------------------------------------------------------------------------
test('auto-mode dispatch: the run\'s stamp approves its implementer seats past 8h, for its own session only', () =>
{
    const p = project();
    const disp = (sid: string) => run('guard-unapproved-dispatch.js', { tool_name: 'Agent', tool_input: { subagent_type: 'aspnet-implementer', prompt: 'x' }, session_id: sid, transcript_path: transcript() },
        { CLAUDE_PROJECT_DIR: p.root }).status;
    autoStamp(p, 'd1');
    openRun(p, 'd1');
    const old = (Date.now() - 12 * 3600 * 1000) / 1000;
    fs.utimesSync(p.gate, old, old);
    assert.strictEqual(disp('d1'), 0, 'a 12h auto run still dispatches');
    assert.strictEqual(disp('d2'), 'ask', "another session's run is no approval");
});

// ---------------------------------------------------------------------------------------------
// the window: fresh-session-window.mts compactWindowSeeds and the writer
// ---------------------------------------------------------------------------------------------
const CATALOG = environment.env;
const MODELS = { 'claude-opus-5-5': 1000000, 'claude-haiku-4-5': 200000, 'claude-x-500k': 500000 };

const fresh = require('../stack/hooks/fresh-session.mts') as typeof import('../stack/hooks/fresh-session.mts');
test('auto-mode window: each model compacts at its window tier\'s fresh-session trigger (the engine\'s seeds)', () =>
{
    assert.deepStrictEqual(fresh.compactWindowSeeds(MODELS, WINDOW_SEEDS), { 'claude-opus-5-5': 400000, 'claude-haiku-4-5': 180000, 'claude-x-500k': 280000 }, 'the seeded triggers');
    assert.deepStrictEqual(fresh.compactWindowSeeds(MODELS, WINDOW_SEEDS), fresh.compactWindowSeeds(MODELS, { ...WINDOW_SEEDS, ALFRED_CODE_AUTO_COMPACT: '0' }), 'the key is not read here');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ big: 1000000 }, {}), { big: 180000 }, 'an unset tier takes DEFAULT_SEED');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ big: 1000000 }, { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: 'x', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '250000' }), { big: 250000 }, 'garbage takes the default trigger');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ big: 1000000 }, { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0' }), {}, '0 skips the tier');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ small: 150000 }, { ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '120000' }), {}, 'a model under 200K never gets a row');
    assert.strictEqual('compactWindowSeeds' in settings, false, 'the settings writer exports no compactWindowSeeds');
    assert.deepStrictEqual(fresh.compactWindowSeeds(MODELS, { ...WINDOW_SEEDS, ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '350000', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: 'x' }),
        { 'claude-opus-5-5': 350000, 'claude-x-500k': 180000 }, 'the env the file applies; a tier switched off seeds nothing; garbage reads as the default trigger');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ a: 200000, b: 1000000 }, { ...WINDOW_SEEDS, ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '250000', ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '50000' }),
        { a: 180000, b: 100000 }, 'a trigger past its window is held at 90% of it, and the value never under Claude Code\'s 100,000');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ tiny: 50000, junk: 'x' }, WINDOW_SEEDS), {}, 'a row under 100k or not a number seeds nothing');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ small: 150000, edge: 199999, at: 200000 }, { ...WINDOW_SEEDS, ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '120000' }),
        { at: 180000 }, 'a window under 200K is no tier');
    assert.deepStrictEqual(fresh.compactWindowSeeds({ 'us.anthropic.claude-x': 200000, 'Claude-X': 200000 }, WINDOW_SEEDS), {}, 'nor an id the stamp could not read back');
});

type WriteOptions = Parameters<typeof settings.writeSettings>[0];
type PriorLedger = NonNullable<NonNullable<WriteOptions['ledger']>['prior']>;
interface WriterOptions { local?: boolean; log?: (line: string) => void; inheritedEnv?: WriteOptions['inheritedEnv']; windows?: null; inherited?: unknown; account?: Record<string, unknown>; autoCompact?: WriteOptions['autoCompact']; prior?: PriorLedger }
function writer(dir: string, opts: WriterOptions = {})
{
    const file = path.join(dir, '.claude', opts.local ? 'settings.local.json' : 'settings.json');
    return settings.writeSettings({ file, catalog: CATALOG, migrations: {}, log: opts.log || (() => {}), note: () => {},
        inheritedEnv: opts.inheritedEnv || null,
        compactWindows: opts.windows === null ? null : { models: MODELS, inherited: opts.inherited || null, account: opts.account || {} },
        // `--auto-compact on` unless the case says otherwise (null: the flag not given)
        autoCompact: opts.autoCompact === undefined ? { value: '1' } : opts.autoCompact,
        ledger: { prior: opts.prior || null } });
}
const read = (dir: string, name = 'settings.json') => JSON.parse(fs.readFileSync(path.join(dir, '.claude', name), 'utf8'));
// The ledger as the next run reads it: written into a stamp and read back, never handed over in memory (the 2026-10-14
// matrix: the stamp reader dropped every window row, so no update, move or uninstall could take one back).
function throughStamp(managed: ReturnType<typeof settings.writeSettings>['managed'] | Partial<Ledger>): PriorLedger
{
    assert.ok(managed !== undefined);
    const file = path.join(TMP, `stamp-${nextId()}`);
    fs.writeFileSync(file, renderLedger(managed).join('\n') + '\n');
    const ledger = readLedger(file);
    assert.ok(ledger !== null);
    return ledger;
}

test('auto-mode window: the settings pass writes no window - under --auto-compact on and under a hand-set 1', () =>
{
    // Mode commands v2 stage 3: the windows are writeModes's alone (scripts/install/modes.mts refresh, install-modes.test.mts).
    const dir = fs.mkdtempSync(path.join(TMP, 'win-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    const said: string[] = [];
    const first = writer(dir, { log: (l: string) => said.push(l) });
    assert.strictEqual(read(dir).modelSettings, undefined);
    assert.ok(!said.some((l) => /autoCompactWindow per model/.test(l)), said.join('\n'));
    assert.ok(first.managed !== undefined);
    assert.ok(!Object.keys(first.managed.settings['settings.json'] || {}).some((k) => k.startsWith('modelSettings.')), 'and no window row ledgered');
    const hand = fs.mkdtempSync(path.join(TMP, 'hand-'));
    fs.mkdirSync(path.join(hand, '.claude'));
    fs.writeFileSync(path.join(hand, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_COMPACT: '1' } }));
    writer(hand, { local: true, autoCompact: null });
    const local = read(hand, 'settings.local.json');
    assert.strictEqual(local.modelSettings, undefined);
    assert.strictEqual(local.env.ALFRED_CODE_AUTO_COMPACT, '1', 'the typed mode stays as typed');
});

test('auto-mode window: the rows an earlier release ledgered leave at their hash, one the user changed stays', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'gone-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    const rows = { 'claude-opus-5-5': 400000, 'claude-haiku-4-5': 180000, 'claude-x-500k': 280000 };
    const prior = throughStamp({ settings: { 'settings.json': Object.fromEntries(Object.entries(rows)
        .map(([id, v]) => [`modelSettings.${id}.autoCompactWindow`, valueHash(String(v))])) } });
    const priorRows = prior.settings?.['settings.json'];
    assert.ok(priorRows !== undefined);
    assert.strictEqual(Object.keys(priorRows).length, 3, 'every window row survives the stamp');
    const modelSettings: Record<string, { autoCompactWindow?: number; effortLevel?: string }> = Object.fromEntries(Object.entries(rows).map(([id, v]) => [id, { autoCompactWindow: v }]));
    const haikuSettings = modelSettings['claude-haiku-4-5'];
    const opusSettings = modelSettings['claude-opus-5-5'];
    assert.ok(haikuSettings !== undefined && opusSettings !== undefined);
    haikuSettings.autoCompactWindow = 120000;
    opusSettings.effortLevel = 'high';
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ modelSettings }));
    const said: string[] = [];
    writer(dir, { prior, log: (l: string) => said.push(l) });
    assert.deepStrictEqual(read(dir).modelSettings, { 'claude-opus-5-5': { effortLevel: 'high' }, 'claude-haiku-4-5': { autoCompactWindow: 120000 } });
    assert.ok(said.some((l) => /autoCompactWindow removed for claude-opus-5-5, claude-x-500k/.test(l)), said.join('\n'));
    // a modelSettings that is not an object is never touched
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ modelSettings: 'garbage' }));
    writer(dir, { prior });
    assert.strictEqual(read(dir).modelSettings, 'garbage');
});

test('settings-writer: uninstall takes the seeded scoring rows back and keeps one the user changed', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'scoring-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    const first = writer(dir);
    const data = read(dir);
    assert.deepStrictEqual([data.env.ALFRED_CODE_SCORING, data.env.ALFRED_CODE_SCORING_LEVEL], ['1', '80'], 'the install seeded them (on since B1 of the 2026-11-03 usage audit)');
    data.env.ALFRED_CODE_SCORING_ROUNDS = '6';
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify(data));
    settings.removeManagedSettings({ claudeDir: path.join(dir, '.claude'), ledger: throughStamp(first.managed) });
    const env = read(dir).env || {};
    assert.deepStrictEqual([env.ALFRED_CODE_SCORING, env.ALFRED_CODE_SCORING_LEVEL], [undefined, undefined], 'the seeded rows go');
    assert.strictEqual(env.ALFRED_CODE_SCORING_ROUNDS, '6', "the user's value stays");
});

test('compact instead: ALFRED_CODE_AUTO_COMPACT is never seeded, --auto-compact on writes 1, off takes the key out', () =>
{
    const dir = fs.mkdtempSync(path.join(TMP, 'switch-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    let said: string[] = [];
    const log = (l: string) => said.push(l);
    const first = writer(dir, { autoCompact: null, log });
    assert.strictEqual(read(dir).env.ALFRED_CODE_AUTO_COMPACT, undefined, 'never seeded');
    said = [];
    const on = writer(dir, { autoCompact: { value: '1' }, prior: throughStamp(first.managed), log });
    assert.strictEqual(read(dir).env.ALFRED_CODE_AUTO_COMPACT, '1');
    assert.ok(said.some((l) => /env: ALFRED_CODE_AUTO_COMPACT absent -> '1' \(--auto-compact\)/.test(l)), said.join('\n'));
    assert.strictEqual(read(dir).modelSettings, undefined, 'no window from this pass');
    // an update without the flag keeps the answer and changes nothing
    said = [];
    const kept = writer(dir, { autoCompact: null, prior: throughStamp(on.managed), log });
    assert.strictEqual(read(dir).env.ALFRED_CODE_AUTO_COMPACT, '1');
    assert.ok(!said.some((l) => /AUTO_COMPACT|autoCompactWindow/.test(l)), said.join('\n'));
    // off takes the key out, a 1 included
    said = [];
    writer(dir, { autoCompact: { value: '0' }, prior: throughStamp(kept.managed), log });
    assert.strictEqual(read(dir).env.ALFRED_CODE_AUTO_COMPACT, undefined);
    assert.ok(said.some((l) => /env: ALFRED_CODE_AUTO_COMPACT '1' removed \(--auto-compact off\)/.test(l)), said.join('\n'));
    // the flag is refused before anything is written when it is neither on nor off
    const bad = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js'), 'install', '--auto-compact', 'maybe'], { cwd: dir, encoding: 'utf8' });
    assert.notStrictEqual(bad.status, 0);
    assert.match(bad.stderr + bad.stdout, /--auto-compact must be 'on' or 'off'/);
});

// ---------------------------------------------------------------------------------------------
// compact instead: the hooks (fresh-session.mts COMPACT_INSTEAD)
// ---------------------------------------------------------------------------------------------
test('compact instead: no fresh-session offer at Stop, at a run\'s start or after a compaction; the run is told once', () =>
{
    const p = project();
    const big = transcript([], 'claude-opus-5-5', 450000);
    const log = fs.mkdtempSync(path.join(TMP, 'ci-'));
    const env = (on: boolean) => ({ CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log, ALFRED_CODE_AUTO_COMPACT: on ? '1' : '0' });
    const close = (on: boolean, sid: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: big,
        last_assistant_message: 'The loop is closed: four stages done, nothing pending on my side.' }, env(on));
    const offered = close(false, 'c0');
    assert.strictEqual(offered.status, 2, 'past the 400k trigger the offers hold the close');
    assert.match(offered.stderr, /fresh session/i);
    assert.strictEqual(close(true, 'c1').status, 0, 'compacting instead: the close ends the turn');
    const start = (on: boolean, sid: string) => run('guard-fresh-session-start.js', { hook_event_name: 'UserPromptExpansion', session_id: sid, cwd: p.root, transcript_path: big,
        expansion_type: 'slash_command', command_name: 'loop-quality', command_args: 'src/', prompt: '/loop-quality src/', prompt_id: randomUUID() }, env(on));
    assert.match(contextOf(start(false, 's0')), /Do NOT start the run yet/, 'the offer, with the offers on');
    const told = contextOf(start(true, 's1'));
    assert.doesNotMatch(told, /Do NOT start the run yet/);
    assert.match(told, /^This session compacts instead of offering a fresh session \(ALFRED_CODE_AUTO_COMPACT=1\)/);
    assert.match(told, /puts no fresh-session option in any ask/);
    const again = contextOf(start(true, 's1'));
    assert.doesNotMatch(again, /compacts instead of offering a fresh session \(ALFRED_CODE_AUTO_COMPACT=1\): past/, 'the note is said once per session');
    assert.match(again, /^Open your reply to this command with these two lines/, 'the mode banner still opens each typed run');
    const compacted = run('guard-fresh-session-start.js', { hook_event_name: 'SessionStart', source: 'compact', session_id: 's2', cwd: p.root, transcript_path: big }, env(true));
    assert.strictEqual(compacted.status, 0);
    const said = contextOf(compacted);
    assert.match(said, /compacts instead of offering a fresh session/);
    assert.match(said, /Continue the work from the summary/);
    assert.doesNotMatch(said, /supersedes it/, 'the summary\'s continue line stands');
    assert.ok(!fs.readdirSync(log).some((f) => /^guard-fresh-compact-.*\.hold$/.test(f)), 'and no hold is left for the next change');
});

test('compact instead: an ask still carrying a fresh-session option goes out with it dropped and the mark moved', () =>
{
    const p = project();
    const log = fs.mkdtempSync(path.join(TMP, 'ca-'));
    const questions = [q('Stage 1 is closed. Next?', ['Resume in a fresh session (Recommended)', 'Run stage 2 here', 'Stop here'])];
    const send = (extra: Row = {}, on = true) => run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions },
        session_id: 'k1', cwd: p.root, transcript_path: transcript(), ...extra }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log, ALFRED_CODE_AUTO_COMPACT: on ? '1' : '0' });
    const upd = (r: { stdout: string }) => { try { return JSON.parse(r.stdout).hookSpecificOutput.updatedInput || null; } catch { return null; } };
    const sent = send();
    assert.strictEqual(sent.status, 0, sent.stderr);
    assert.deepStrictEqual(upd(sent).questions[0].options.map((o: { label: string }) => o.label), ['Run stage 2 here (Recommended)', 'Stop here'], 'fixed in place (the 2026-10-17 usage audit)');
    assert.match(JSON.parse(sent.stdout).hookSpecificOutput.additionalContext, /fresh-session option dropped/);
    const seat = send({ agent_id: 'seat-1', session_id: 'k2' });
    assert.strictEqual(seat.status, 0);
    assert.strictEqual(upd(seat), null, 'a seat is never judged for it');
    const lone = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [q('Next?', ['Resume in a fresh session (Recommended)', 'Run stage 2 here'])] },
        session_id: 'k3', cwd: p.root, transcript_path: transcript() }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log, ALFRED_CODE_AUTO_COMPACT: '1' });
    assert.strictEqual(lone.status, 'ask', 'a question the drop leaves with one option is still handed back');
    assert.match(lone.stderr, /A question left with one option is no question/);
});

test('scoring asks: each option of the continue and withhold-final asks is auto-answered when it is the recommended one (R19)', () =>
{
    const p = project();
    autoStamp(p, 'sc1');
    const options = [['Answer the open decisions', 'your answers join the task and one more attempt runs'],
        ['Accept it at 70, marked', 'it goes out now, its score and open findings named'],
        ['Revise once more', 'one more revision and grade, about one seat run'], ['Keep it withheld', 'the best draft stays where it is']] as const;
    const question = 'The root-cause scored 70/100 (level 80); the next revision can reach at most 78 - 1 open decision(s). How should it go on?';
    for (const [pick] of options)
    {
        const chosen = options.find(([l]) => l === pick);
        assert.ok(chosen !== undefined);
        const ordered = [chosen, ...options.filter(([l]) => l !== pick)]
            .map(([label, description], i) => ({ label: i ? label : `${label} (Recommended)`, description }));
        const r = ask(p, 'sc1', [{ question, header: 'Scoring', multiSelect: false, options: ordered }]);
        assert.deepStrictEqual(answered(r), { [question]: ordered[0]?.label }, pick);
    }
});

// Triage 1d: the exemption for a 'designer-plan' grade is withdrawn - the user's floor covers designer grades - so a designer-plan
// graded under its level waits, its continue ask included, and one at or over the level is still answered.
test('scoring asks: a designer-plan graded under its level waits, one at the level is answered (1d)', () =>
{
    const p = project();
    autoStamp(p, 'd1');
    const under = 'The designer-plan scored 62/100 (level 90); the next revision can reach at most 78. How should it go on?';
    const r = ask(p, 'd1', [q(under, ['Keep it at 62 (Recommended)', 'Revise once more'])]);
    assert.strictEqual(answered(r), null);
    assert.ok(rows(p, 'd1').some((x) => x.kind === 'auto-ask-decided' && /a grade under its pass level/.test(String(x.reason))), 'the decide names why');
    const over = 'The designer-plan scored 95/100 (level 90). How should it go on?';
    assert.deepStrictEqual(answered(ask(p, 'd1', [q(over, ['Build it (Recommended)', 'Revise'])])), { [over]: 'Build it (Recommended)' });
});

// Final review (T1 minor): the grade-lead test reads 'designer-plan' as the draft word like the draft-word test does, so a designer-plan grade
// with no 'scored' before it and no pass named is judged against the default level, not skipped as a bare count.
test('scoring asks: a bare designer-plan grade under the default level waits, one over it is answered', () =>
{
    const p = project();
    autoStamp(p, 'd2');
    const under = 'The designer-plan 62/100. How should it go on?';
    assert.strictEqual(answered(ask(p, 'd2', [q(under, ['Keep it (Recommended)', 'Revise once more'])])), null);
    assert.ok(rows(p, 'd2').some((x) => x.kind === 'auto-ask-decided' && /a grade under its pass level/.test(String(x.reason))), 'the decide names why');
    const over = 'The designer-plan 95/100. How should it go on?';
    assert.deepStrictEqual(answered(ask(p, 'd2', [q(over, ['Build it (Recommended)', 'Revise'])])), { [over]: 'Build it (Recommended)' });
    const count = 'The review covers 25/100 services. How should it go on?';
    assert.deepStrictEqual(answered(ask(p, 'd2', [q(count, ['Go on with the review (Recommended)', 'Stop'])])), { [count]: 'Go on with the review (Recommended)' }, 'control: a count is no grade');
});

// Triage 1b: a multi-select ask is no one-pick ask, so auto-run does not collapse it to its Recommended option.
test('auto-mode asks: a multi-select question with a Recommended option waits for the user (1b)', () =>
{
    const p = project();
    autoStamp(p, 'm1');
    const question = 'Which sections?';
    assert.strictEqual(answered(ask(p, 'm1', [q(question, ['A (Recommended)', 'B', 'C', 'D'], true)])), null);
    assert.ok(rows(p, 'm1').some((x) => x.kind === 'auto-ask-decided' && /a multi-select question/.test(String(x.reason))), 'the decide names why');
    assert.deepStrictEqual(answered(ask(p, 'm1', [q(question, ['A (Recommended)', 'B', 'C', 'D'])])), { [question]: 'A (Recommended)' }, 'control: single-select');
});

// Task 9 (the user's pick, 2026-12-09): under a live stamp the hook answers an ask only while the user is away
// (userAway: the newest typed prompt is 10 minutes old or more, or none shows). Present, the ask takes the wait path.
// The same transcript as transcript(), with every row stamped `ms` ago, so the newest typed prompt has that age.
const typedAgo = (ms: number, extra: Row[] = []): string =>
{
    const t = transcript(extra);
    const at = new Date(Date.now() - ms).toISOString();
    const out = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row).map((r) => ({ ...r, timestamp: r.timestamp && !extra.includes(r) ? at : r.timestamp }));
    fs.writeFileSync(t, out.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return t;
};
test('auto-mode asks: a user who typed under 10 minutes ago and a user away both get the answer (D1, 2026-12-19)', () =>
{
    const p = project();
    autoStamp(p, 'pr1');
    const question = 'Plan ready. Build it?';
    const one = [q(question, ['Approve and build (Recommended)', 'Changes needed'])];
    const present = ask(p, 'pr1', one, { transcript_path: typedAgo(3 * 60 * 1000) });
    assert.strictEqual(present.status, 0, present.stderr);
    assert.deepStrictEqual(answered(present), { [question]: 'Approve and build (Recommended)' }, 'typed 3 min ago: answered - the presence test is dropped for asks');
    assert.ok(!rows(p, 'pr1').some((x) => x.kind === 'auto-ask-waits'), 'no wait row');
    assert.deepStrictEqual(answered(ask(p, 'pr1', one, { transcript_path: typedAgo(11 * 60 * 1000) })), { [question]: 'Approve and build (Recommended)' }, 'typed 11 min ago: answered');
    assert.deepStrictEqual(answered(ask(p, 'pr1', one, { transcript_path: path.join(TMP, 'no-such-transcript.jsonl') })), { [question]: 'Approve and build (Recommended)' }, 'no typed row: answered');
});

// Final review M6: a transcript past the widest tail window with no typed row inside it. The typed prompt is older than the window's
// first row, so the user is away only where that row is itself old - a recent prompt followed by a large tool output is not away.
test('userAway: a transcript past the widest window reads the window\'s first row, not nothing', () =>
{
    const MB = 'x'.repeat(1024 * 1024);
    // one typed prompt a minute and a half old, then 10 MB of tool output stamped `ageMs` ago (no stamp where null): the prompt is outside the 8 MB window
    const big = (ageMs: number | null): string =>
    {
        const file = path.join(TMP, `big-${nextId()}.jsonl`);
        const stamp = ageMs === null ? {} : { timestamp: new Date(Date.now() - ageMs).toISOString() };
        const typed = { type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - 90 * 1000).toISOString(), message: { role: 'user', content: [{ type: 'text', text: 'go on' }] } };
        const filler = Array.from({ length: 10 }, () => ({ type: 'assistant', entrypoint: 'cli', ...stamp, message: { id: `m${nextId()}`, role: 'assistant', content: [{ type: 'text', text: MB }] } }));
        fs.writeFileSync(file, [typed, ...filler].map((r) => JSON.stringify(r)).join('\n') + '\n');
        return file;
    };
    const recent = big(60 * 1000);
    assert.ok(fs.statSync(recent).size > 9 * 1024 * 1024, 'the transcript is past the widest window');
    assert.strictEqual(userAway({ transcript_path: recent }), false, 'output a minute old after a prompt a minute and a half old: present');
    assert.strictEqual(userAway({ transcript_path: big(30 * 60 * 1000) }), true, 'the window\'s first row is 30 minutes old: the prompt before it is older still');
    assert.strictEqual(userAway({ transcript_path: big(null) }), false, 'a first row with no timestamp: no proof of absence');
    // a transcript the window holds whole, with no typed row at all, keeps the old reading
    const none = path.join(TMP, `none-${nextId()}.jsonl`);
    fs.writeFileSync(none, `${JSON.stringify({ type: 'assistant', entrypoint: 'cli', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'ok' }] } })}\n`);
    assert.strictEqual(userAway({ transcript_path: none }), true, 'no typed row in a transcript the window holds whole: away');
});

test('auto-mode asks: with no prelude no stamp is read, so nothing is answered (task 9)', () =>
{
    const p = project();
    autoStamp(p, 'np1');
    const hooks = fs.mkdtempSync(path.join(TMP, 'noprelude-'));
    for (const f of fs.readdirSync(HOOKS)) if (f !== 'hook-prelude.mts') fs.cpSync(path.join(HOOKS, f), path.join(hooks, f), { recursive: true });
    const spawned = spawnSync(process.execPath, [path.join(hooks, 'guard-stop-contract.js')], { encoding: 'utf8',
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 'np1', cwd: p.root, transcript_path: typedAgo(11 * 60 * 1000),
            tool_input: { questions: [q('Plan ready. Build it?', ['Approve and build (Recommended)', 'Changes needed'])] } }),
        env: { ...process.env, ...WINDOW_SEEDS, ALFRED_CODE_HOOK_LOG_DIR: fs.mkdtempSync(path.join(TMP, 'log-')), CLAUDE_PROJECT_DIR: p.root } });
    assert.strictEqual(spawned.status, 0, `the hook runs without the prelude: ${spawned.stderr}`);
    assert.ok(!/"permissionDecision":"allow"/.test(spawned.stdout), `no answer without the prelude: ${spawned.stdout} ${spawned.stderr}`);
});

test('auto-mode asks: a print-mode run under a live stamp is answered though its prompt is fresh (task 9)', () =>
{
    const p = project();
    autoStamp(p, 'pm1');
    const question = 'Plan ready. Build it?';
    const t = typedAgo(5 * 1000);
    const rowsOf = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => ({ ...JSON.parse(l), entrypoint: 'sdk-cli' }));
    fs.writeFileSync(t, rowsOf.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const r = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 'pm1', cwd: p.root, transcript_path: t,
        tool_input: { questions: [q(question, ['Approve and build (Recommended)', 'Changes needed'])] } }, { CLAUDE_PROJECT_DIR: p.root, CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
    assert.deepStrictEqual(answered(r), { [question]: 'Approve and build (Recommended)' }, 'claude -p: nobody can answer, so the ask is answered');
    const interactive = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', session_id: 'pm1', cwd: p.root, transcript_path: typedAgo(5 * 1000),
        tool_input: { questions: [q(question, ['Approve and build (Recommended)', 'Changes needed'])] } }, { CLAUDE_PROJECT_DIR: p.root, CLAUDE_CODE_ENTRYPOINT: 'cli' });
    assert.deepStrictEqual(answered(interactive), { [question]: 'Approve and build (Recommended)' }, 'the same fresh prompt in an interactive session is answered too');
});

test('auto-mode asks: a live stamp and a present user take no fresh-session offer and get the answer (task 9, D1)', () =>
{
    const p = project();
    autoStamp(p, 'fr1');
    const completed = { type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'done', content: [{ type: 'tool_use', id: 'w1', name: 'Edit',
        input: { file_path: path.join(p.root, '.alfred/docs/plans/2026-10-16-x.md'), old_string: 'Approved:', new_string: 'Approved: yes\nCompleted: 2026-10-16' } }] } };
    // the finished cycle, then a typed prompt `typedMs` ago and a measured carry of 362k
    const cycle = (typedMs: number) => typedAgo(typedMs, [{ type: 'user', timestamp: new Date(Date.now() - typedMs - 60000).toISOString(), message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }, completed,
        { type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - typedMs).toISOString(), message: { role: 'user', content: [{ type: 'text', text: 'now the manager view' }] } },
        { type: 'assistant', entrypoint: 'cli', timestamp: new Date().toISOString(), message: { id: `m${nextId()}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 362000 } } }]);
    const next = [q('Result: design done. Start the build?', ['Start the build (Recommended)', 'Stop'])];
    const r = ask(p, 'fr1', next, { transcript_path: cycle(3 * 60 * 1000) });
    assert.strictEqual(r.status, 0, `no fresh-option deny while the stamp is live: ${r.stderr}`);
    assert.deepStrictEqual(answered(r), { 'Result: design done. Start the build?': 'Start the build (Recommended)' }, 'and the ask is answered whoever is here');
    assert.deepStrictEqual(answered(ask(p, 'fr1', next, { transcript_path: cycle(11 * 60 * 1000) })), { 'Result: design done. Start the build?': 'Start the build (Recommended)' }, 'the same ask is answered once the user is away too');
    fs.rmSync(p.gate);
    assert.strictEqual(ask(p, 'fr2', next, { transcript_path: cycle(3 * 60 * 1000) }).status, 'ask', 'control: with no stamp the new cycle\'s ask is sent back');
});

// Triage 6b: a question the user typed mid-run is answered, not closed with the AUTO waiver's three fields.
test('auto-mode Stop: a typed question after /task-solve owes no AUTO fields on a plain close (6b)', () =>
{
    const p = project();
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const t = transcript([typed('<command-name>/task-solve</command-name>'), typed('How was this checked?')]);
    autoStamp(p, 'q6b');
    const r = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'q6b', cwd: p.root, transcript_path: t,
        last_assistant_message: 'The edit is verified against the tests.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!rows(p, 'q6b').some((x) => x.detail && x.detail.branch === 'auto-fields'), 'no auto-fields row');
    // a question followed by build work is no read-only answer: the close still owes its fields
    const built = transcript([typed('<command-name>/task-solve</command-name>'), typed('How was this checked?'),
        { type: 'assistant', entrypoint: 'cli', message: { id: 'b1', role: 'assistant', content: [{ type: 'tool_use', id: 'e6b', name: 'Edit', input: { file_path: 'a.js', old_string: 'a', new_string: 'b' } }] } },
        { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'e6b', content: 'ok' }] } }]);
    autoStamp(p, 'q6c');
    const held = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'q6c', cwd: p.root, transcript_path: built,
        last_assistant_message: 'The edit is verified against the tests.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(held.status, 2, 'a question then an Edit: the AUTO fields are still owed');
    assert.ok(rows(p, 'q6c').some((x) => x.detail && x.detail.branch === 'auto-fields'), 'an auto-fields row');
});

// ---------------------------------------------------------------------------------------------
// /mode-auto-run <request> (the user's ask, 2026-10-25): the typed request IS the waiver, no flag; a code change follows the
// installed solve flow by reading it, since Claude Code refuses the model's own call of a disable-model-invocation skill
// ---------------------------------------------------------------------------------------------
test('mode-auto-run: an empty request starts nothing and says why; with a request it starts the mode for the session', () =>
{
    const t = transcript();
    const cfg = () => ({ CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(TMP, 'acct-ta-')) });
    const p = project();
    const on = typedRun(p, 'ta1', '/mode-auto-run add a status route', t, cfg());
    assert.strictEqual(on.status, 0, on.stderr);
    const said = contextOf(on);
    assert.match(said, /^auto-run is ON for this \/mode-auto-run run/);
    assert.match(fs.readFileSync(p.gate, 'utf8'), /^AUTO - "\/mode-auto-run add a status route"\nsession: ta1\nskill: mode-auto-run\nat: \d{4}-/);
    assert.match(fs.readFileSync(marker(p, 'ta1'), 'utf8'), /^skill: mode-auto-run\n/);
    assert.match(bannerOf(on)?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/mode-auto-run /);
    assert.match(said, /Solve flow: not installed here - a code change goes under Left for you\./, 'no copy on disk');
    assert.ok(rows(p, 'ta1').some((r) => r.kind === 'auto-start' && r.detail && r.detail.skill === 'mode-auto-run'));
    // the mode lasts the session: the next typed family command runs under it with no flag
    assert.match(contextOf(typedRun(p, 'ta1', '/task-solve next', t, cfg())), /^auto-run is ON for this \/task-solve run/);
    // the project's library copy is the one named, with its folder
    const solve = (root: string) => { const d = path.join(root, '.claude', 'skills', 'task-solve'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: task-solve\ndisable-model-invocation: true\n---\n'); return d; };
    const p2 = project(); const d2 = solve(p2.root);
    assert.ok(contextOf(typedRun(p2, 'ta2', '/mode-auto-run add a status route', t, cfg())).includes(`Solve flow: ${path.join(d2, 'SKILL.md')} - on the code route Read it whole and follow it as this run's flow; its references/ and scripts/ paths are under ${d2}.`));
    const p4 = project(); const d4 = solve(p4.root);
    fs.writeFileSync(path.join(p4.root, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { 'task-solve': 'user-invocable-only' } }));
    assert.ok(contextOf(typedRun(p4, 'ta4', '/mode-auto-run x', t, cfg())).includes(`Solve flow: ${path.join(d4, 'SKILL.md')}`), 'user-invocable-only still runs from its copy');
    const p5 = project(); const c5 = cfg();
    const cache = path.join(c5.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'm', 'alfred-code', '9.9.9', 'stack', 'skills', 'task-solve');
    fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(path.join(cache, 'SKILL.md'), '---\nname: task-solve\n---\n');
    assert.match(contextOf(typedRun(p5, 'ta5', '/mode-auto-run x', t, c5)), /Solve flow: not installed here/, 'the cache source is no copy');
    // no request or spaces only: no stamp, the banner says OFF and why
    for (const prompt of ['/mode-auto-run', '/mode-auto-run   '])
    {
        const q0 = project();
        const off = typedRun(q0, 'ta6', prompt, t, cfg());
        assert.strictEqual(off.status, 0, off.stderr);
        assert.ok(!fs.existsSync(q0.gate), `no stamp: '${prompt}'`);
        assert.strictEqual(bannerOf(off)?.[0], '**Auto-run: OFF** for /mode-auto-run - each question waits for your answer. (auto-run did NOT start: type the request after /mode-auto-run.)');
    }
    const oldFlag = project();
    typedRun(oldFlag, 'ta7', '/mode-auto-run --auto-mode', t, cfg());
    assert.ok(!fs.existsSync(oldFlag.gate), 'the old flag alone starts nothing');
    // another session's running stamp: the refusal and its banner line
    const p8 = project();
    fs.writeFileSync(p8.gate, `AUTO - "/alfred-code:mode:auto-run on"\nsession: oth1\nskill: alfred-code:mode:auto-run\nat: ${new Date().toISOString()}\n`);
    const live = path.join(path.dirname(t), 'oth1.jsonl'); fs.writeFileSync(live, '{}\n');
    assert.match(contextOf(typedRun(p8, 'ta8', '/mode-auto-run y', t, cfg())), /auto-run did NOT start: another session \(oth1\) is running a stamped run/);
    assert.match(fs.readFileSync(p8.gate, 'utf8'), /\nsession: oth1\n/);
    fs.rmSync(live, { force: true });
});

test('mode-auto-run: the model never calls it, and a typed /mode-auto-run mid-run keeps the mode until the off command', () =>
{
    const typed = (text: string) => ({ type: 'user', entrypoint: 'cli', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'text', text }] } });
    // the model's own Skill(mode-auto-run) is denied by its disable-model-invocation flag and writes no stamp
    const p = project();
    fs.cpSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'mode-auto-run'), path.join(p.root, '.claude', 'skills', 'mode-auto-run'), { recursive: true });
    const self = run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'mode-auto-run', args: 'add x' },
        session_id: 'tb1', cwd: p.root, transcript_path: transcript([typed('go on')]) }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(self.status, 'deny');
    assert.match(self.stderr, /mode-auto-run is marked disable-model-invocation/);
    assert.ok(!fs.existsSync(p.gate));
    // mid-run: a typed /mode-auto-run with a request opens a new run under the mode; an empty one ends nothing; the off command ends it
    const q3 = project();
    const t = transcript();
    autoStamp(q3, 'tb3');
    openRun(q3, 'tb3', 'mode-auto-run');
    sub(q3, 'tb3', '/mode-auto-run z', t);
    expand(q3, 'tb3', '/mode-auto-run z', t);
    assert.ok(fs.existsSync(q3.gate), 'kept: a new request');
    assert.match(fs.readFileSync(marker(q3, 'tb3'), 'utf8'), /^skill: mode-auto-run\nprompt: (?!0123456789ab)/, 'its own marker');
    sub(q3, 'tb3', '/mode-auto-run', t);
    assert.ok(fs.existsSync(q3.gate), 'an empty /mode-auto-run ends nothing');
    assert.ok(!rows(q3, 'tb3').some((x) => x.kind === 'auto-end'), 'no auto-end row');
    assert.strictEqual(modeLine(q3, 'tb3', `${AUTO_CMD} off`, t), '[mode] auto-run is OFF');
    assert.ok(!fs.existsSync(q3.gate) && !fs.existsSync(marker(q3, 'tb3')), 'ended: the off command');
    assert.ok(rows(q3, 'tb3').some((x) => x.kind === 'auto-end'), 'an auto-end row');
});

test('mode Stop: a live stamp with no marker is not held; with the marker it is held, and the 50th hold under one marker passes (AC5)', () =>
{
    const p = project();
    const log = fs.mkdtempSync(path.join(TMP, 'm5-'));
    const t = transcript();
    const stop = () => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'h1', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log });
    autoStamp(p, 'h1');
    const between = stop();
    assert.strictEqual(between.status, 0, `between runs the mode answers asks but holds no Stop: ${between.stderr}`);
    openRun(p, 'h1');
    assert.strictEqual(stop().status, 2, 'a run marker open: held');
    const file = path.join(log, 'alfred-stop-held-guard-stop-contract-Stop-h1-main.auto');
    const first = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.match(first.stamp, /^h1@\d+(\.\d+)?$/, 'counted per marker: <session>@<marker mtime>');
    assert.strictEqual(first.stamp, `h1@${fs.statSync(marker(p, 'h1')).mtimeMs}`);
    fs.writeFileSync(file, JSON.stringify({ ...first, count: 48 }));
    assert.strictEqual(stop().status, 2, '49: held');
    assert.strictEqual(stop().status, 0, '50: passes');
    assert.strictEqual(rows(p, 'h1').filter((r) => r.kind === 'auto-continue-cap').length, 1, 'one cap row');
    // a torn or garbage marker still counts as present (spec, Error handling); its new mtime counts from 1
    fs.writeFileSync(marker(p, 'h1'), '\u0000garbage');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(marker(p, 'h1'), later, later);
    assert.strictEqual(stop().status, 2, 'a garbage marker holds');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).count, 1, 'counted from 1');
});

test('mode takeover: another session idle 10 minutes is replaced with taken-from and one auto-takeover row; the losing session gets one notice, once (AC6)', () =>
{
    const p = project();
    const t = transcript();
    const env = { CLAUDE_PROJECT_DIR: p.root };
    const live = path.join(path.dirname(t), 'tk-old-session.jsonl');
    fs.writeFileSync(live, '{}\n');
    autoStamp(p, 'tk-old-session');
    assert.strictEqual(autoStampLive({ session_id: 'tk-new-session', transcript_path: t }, env), false, 'another session\'s stamp is not live here');
    // v2: the mode command writes the variable and takes nothing over; a typed /mode-auto-run <request> still writes a stamp
    assert.match(contextOf(typedRun(p, 'tk-new-session', '/mode-auto-run fix X', t)), /another session \(tk-old-s\) is running/);
    assert.match(fs.readFileSync(p.gate, 'utf8'), /\nsession: tk-old-session\n/, 'kept while it runs');
    const quiet = new Date(Date.now() - 11 * 60 * 1000);
    fs.utimesSync(live, quiet, quiet);
    assert.match(contextOf(typedRun(p, 'tk-new-session', '/mode-auto-run fix X', t)), /^auto-run is ON for this \/mode-auto-run run/);
    assert.match(fs.readFileSync(p.gate, 'utf8'), /\nsession: tk-new-session\n[\s\S]*\ntaken-from: tk-old-session\n/);
    const takeovers = rows(p, 'tk-new-session').filter((r) => r.kind === 'auto-takeover');
    assert.strictEqual(takeovers.length, 1, 'one auto-takeover row');
    assert.match(takeovers[0]?.reason ?? '', /tk-new-s.*tk-old-s|tk-old-s.*tk-new-s/, 'naming both sessions');
    const notice = 'auto-run is OFF here - session tk-new-s took it; `/alfred-code:mode:auto-run on` takes it back';   // the v1 wording, unchanged
    assert.ok(contextOf(sub(p, 'tk-old-session', 'carry on', t)).includes(notice), 'the losing session is told');
    assert.ok(!contextOf(sub(p, 'tk-old-session', 'carry on', t)).includes('took it'), 'once');
    assert.ok(!contextOf(sub(p, 'tk-new-session', 'carry on', t)).includes('took it'), 'never the winner');
    fs.rmSync(live, { force: true });
});

test('mode whole-project runs: /loop-quality and /capture-awareness with no request open a marker and get the contract under the mode (spec section 6, AC2)', () =>
{
    const t = transcript();
    for (const cmd of ['loop-quality', 'capture-awareness'])
    {
        const pr = project();
        autoOn(pr, 'fw', t);
        const r = expand(pr, 'fw', `/${cmd}`, t);
        assert.match(contextOf(r), new RegExp(`^auto-run is ON for this /${cmd} run`), cmd);
        assert.match(fs.readFileSync(marker(pr, 'fw'), 'utf8'), new RegExp(`^skill: ${cmd}\\n`), `${cmd}: a whole-project run opens a marker`);
    }
});

test('mode marker: a stacked /mode-output-scoring /task-solve X writes skill: task-solve, and a second expansion of the same prompt keeps the mtime (AC15)', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'sk', t);
    const prompt = '/mode-output-scoring /task-solve X';
    assert.match(contextOf(expand(p, 'sk', prompt, t, { prompt_id: 'pid-ac15' })), /^auto-run is ON for this \/task-solve run/);
    assert.match(fs.readFileSync(marker(p, 'sk'), 'utf8'), /^skill: task-solve\n/);
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(marker(p, 'sk'), past, past);
    const was = fs.statSync(marker(p, 'sk')).mtimeMs;
    expand(p, 'sk', prompt, t, { command_name: 'task-solve', command_args: 'X', prompt_id: 'pid-ac15' });
    assert.strictEqual(fs.statSync(marker(p, 'sk')).mtimeMs, was, 'the same skill and prompt leave the file as it is');
});

test('mode marker writers: /mode-output-scoring X under the mode opens no marker and gets the banner alone; /mode-auto-run fix X writes skill: mode-auto-run', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'mw', t);
    const graded = expand(p, 'mw', '/mode-output-scoring grade the plan in docs/plan.md', t);
    assert.ok(!fs.existsSync(marker(p, 'mw')), 'no marker: the grader opens no run');
    assert.doesNotMatch(contextOf(graded), /auto-run is ON for this|Do nothing else|no run started/, 'no contract, and the request is not dropped');
    assert.match(bannerOf(graded)?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/mode-output-scoring /);
    const q2 = project();
    assert.match(contextOf(expand(q2, 'mw', '/mode-auto-run fix X', t)), /^auto-run is ON for this \/mode-auto-run run/);
    assert.match(fs.readFileSync(marker(q2, 'mw'), 'utf8'), /^skill: mode-auto-run\n/);
});

test('mode runs: a typed /task-solve B under the live stamp gets the full contract naming its marker; a model Skill call to a capture keeps the loop marker and gets no contract (AC15)', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'rn', t);
    expand(p, 'rn', '/task-solve A', t);
    const b = contextOf(expand(p, 'rn', '/task-solve B', t));
    for (const item of ['(1)', '(2)', '(3)', '(4)', '(5)', '(6)', '(7)', '(8)']) assert.ok(b.includes(item), `item ${item}`);
    assert.match(b, /\.alfred\/state\/sessions\/AUTO-RUN-rn/, 'naming its marker');
    const loop = project();
    autoOn(loop, 'ln', t);
    expand(loop, 'ln', '/loop-quality src/', t);
    const before = fs.readFileSync(marker(loop, 'ln'), 'utf8');
    const r = run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'capture-quality', args: '' },
        session_id: 'ln', cwd: loop.root, transcript_path: t }, { CLAUDE_PROJECT_DIR: loop.root });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(contextOf(r), /auto-run is ON for this/, 'a phase of the run, never a start');
    assert.strictEqual(fs.readFileSync(marker(loop, 'ln'), 'utf8'), before, 'the loop\'s marker stands');
});

test('M1: the solve-flow mark arms only on /mode-auto-run with a request and disarms at the next typed prompt', () =>
{
    const typed = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
    const cmd = (args: string) => typed(`<command-message>mode-auto-run</command-message>\n<command-name>/mode-auto-run</command-name>\n<command-args>${args}</command-args>`);
    let k = 0;
    const readSolve = () => ({ type: 'assistant', message: { id: `rd${++k}`, content: [{ type: 'tool_use', id: `rd${k}t`, name: 'Read', input: { file_path: '/p/.claude/skills/task-solve/SKILL.md' } }] } });
    const said = { type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: 'Result: spec at docs/plans/x.md. Progress: 1 of 6 steps. Leftovers: none.' }] } };
    const goOn = [q('Next?', ['Go on (Recommended)', 'Stop'])];
    const p = project();
    const note = (rowsIn: Row[]) => { const r = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: goOn },
        session_id: `m1-${++k}`, cwd: p.root, transcript_path: transcript(rowsIn) }, { CLAUDE_PROJECT_DIR: p.root });
        return contextOf(r); };
    assert.match(note([cmd('add a status route'), readSolve(), said]), /`Size: /, 'a request arms it');
    assert.doesNotMatch(note([cmd(''), readSolve(), said]), /`Size: /, 'an empty /mode-auto-run arms nothing');
    assert.doesNotMatch(note([cmd('--mode-auto-run-off'), readSolve(), said]), /`Size: /, 'a retired flag is no request: it arms nothing');
    assert.doesNotMatch(note([cmd('add a status route'), typed('never mind, just explain the cache'), readSolve(), said]), /`Size: /, 'the next typed prompt disarms it');
    assert.match(note([cmd('add a status route'), { ...typed('Base directory for this skill: x'), isMeta: true }, readSolve(), said]), /`Size: /, 'the skill body row is no typed prompt');
});

test('M7: a refused /mode-auto-run start gets no fresh-session offer past the trigger', () =>
{
    const big = transcript([], 'claude-opus-5-5', 450000);
    const r = typedRun(project(), 'm7', '/mode-auto-run', big);
    assert.doesNotMatch(contextOf(r), /Do NOT start the run yet/);
    assert.match(bannerOf(r)?.[0] ?? '', /auto-run did NOT start: type the request after \/mode-auto-run/);
});

test('final review I3: a /mode- line that starts no run gets no fresh-session offer past the trigger', () =>
{
    const big = transcript([], 'claude-opus-5-5', 450000);
    for (const line of ['/mode-auto-run --mode-auto-run-off', '/mode-auto-run --mode-output-scorer-on', '/mode-auto-run --auto-mode', '/mode-auto-run --mode-auto-run-on'])
        assert.doesNotMatch(contextOf(typedRun(project(), 'i3', line, big)), /Do NOT start the run yet/, line);
    assert.match(contextOf(typedRun(project(), 'i3b', '/mode-auto-run fix X', big)), /auto-run is ON for this \/mode-auto-run run/, 'a request still runs, under the contract');
});

test('M8: task-solve switched off by skillOverrides reads "switched off here"', () =>
{
    const t = transcript();
    const p = project();
    const d = path.join(p.root, '.claude', 'skills', 'task-solve');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: task-solve\ndisable-model-invocation: true\n---\n');
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { 'task-solve': 'off' } }));
    const said = contextOf(typedRun(p, 'm8', '/mode-auto-run x', t, { CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(TMP, 'acct-m8-')) }));
    assert.match(said, /Solve flow: switched off here - a code change goes under Left for you\./);
    assert.match(contextOf(typedRun(project(), 'm8b', '/mode-auto-run x', t, { CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(TMP, 'acct-m8-')) })), /Solve flow: not installed here/, 'absent stays not installed');
});

test('mode sweep: an AUTO-RUN- or AUTO-TAKEN- file untouched for 8 days is swept at the next prompt; one 6 days old stays', () =>
{
    const t = transcript();
    const p = project();
    const dir = path.join(p.root, '.alfred', 'state', 'sessions');
    fs.mkdirSync(dir, { recursive: true });
    const aged = (name: string, days: number) => { const f = path.join(dir, name); fs.writeFileSync(f, 'skill: x\n'); const at = new Date(Date.now() - days * 24 * 3600 * 1000); fs.utimesSync(f, at, at); return f; };
    const oldRun = aged('AUTO-RUN-gone', 8);
    const oldTaken = aged('AUTO-TAKEN-gone', 8);
    const fresh = aged('AUTO-RUN-recent', 6);
    for (const prefix of ['AUTO-RUN-', 'AUTO-TAKEN-']) fs.rmSync(path.join(dir, `.alfred-sweep-${prefix.replace(/[^\w-]/g, '_')}`), { force: true });
    sub(p, 'sw', 'hello', t);
    assert.ok(!fs.existsSync(oldRun) && !fs.existsSync(oldTaken), 'past a week: swept');
    assert.ok(fs.existsSync(fresh), 'inside it: kept');
});

test('mode dispatch: a live stamp and no marker lets a generic seat and an implementer seat through as with no stamp; with a marker the generic block fires naming the off command; a capture-usage-report marker passes its authors (AC16)', () =>
{
    const p = project();
    const disp = (seat: string, prompt = 'x') => run('guard-unapproved-dispatch.js', { tool_name: 'Agent', tool_input: { subagent_type: seat, prompt }, session_id: 'ds', cwd: p.root, transcript_path: transcript() },
        { CLAUDE_PROJECT_DIR: p.root });
    autoStamp(p, 'ds');
    assert.strictEqual(disp('general-purpose').status, 0, 'between runs a generic seat goes, as with no stamp');
    const impl = disp('aspnet-implementer', 'build it');
    assert.strictEqual(impl.status, 'ask', 'and an implementer needs its plan stamp, as with no stamp');
    assert.match(impl.stderr, /'\/alfred-code:mode:auto-run on' before the command/, 'the denial names the mode command');
    assert.doesNotMatch(impl.stderr, /--auto-mode|--mode-auto-run/);
    openRun(p, 'ds', 'task-solve');
    const generic = disp('general-purpose');
    assert.strictEqual(generic.status, 'ask', 'a run open: the generic block fires');
    assert.match(generic.stderr, /\/alfred-code:mode:auto-run off/);
    assert.doesNotMatch(generic.stderr, /--mode-auto-run/);
    assert.doesNotMatch(generic.stderr, /clears the stamp/);
    assert.strictEqual(disp('aspnet-implementer', 'build it').status, 0, 'and the run approves its implementer');
    openRun(p, 'ds', 'capture-usage-report');
    assert.strictEqual(disp('general-purpose').status, 0, 'a capture-usage-report marker passes its authors');
});

test('mode-auto-run names every other user-typed flow, so a new one fails until its route line is added', () =>
{
    const SKILLS = path.join(import.meta.dirname, '..', 'stack', 'skills');
    const body = fs.readFileSync(path.join(SKILLS, 'mode-auto-run', 'SKILL.md'), 'utf8');
    const flagged = fs.readdirSync(SKILLS).filter((n) => !['mode-auto-run', 'task-solve'].includes(n)).filter((n) => {
        try { return /^disable-model-invocation:\s*true\s*$/m.test(fs.readFileSync(path.join(SKILLS, n, 'SKILL.md'), 'utf8').split(/^---\s*$/m)[1] || ''); } catch { return false; }
    });
    // 9 since the capture-awareness merge (2026-10-29): the two manual-only captures it absorbed are gone, and it is model-invocable
    // 7 since `loop-quality` replaced the three loops.
    assert.strictEqual(flagged.length, 7);
    for (const n of flagged) assert.ok(body.includes(`/${n}`), n);
});

test('final review I4/I5: the catalog and the solve flow describe the marker lifecycle - a close deletes the run marker, never the session stamp, and the ON line is named', () =>
{
    const root = path.join(import.meta.dirname, '..');
    const note = JSON.parse(fs.readFileSync(path.join(root, 'meta', 'stack-manifest.json'), 'utf8')).hooks.find((h: { file: string; matcher: string }) => h.file === 'guard-stop-contract.js' && h.matcher === '@Stop').note;
    const html = fs.readFileSync(path.join(root, 'docs', 'alfred-code.html'), 'utf8').split('\n');
    const row = (name: string) => html.find((l) => l.startsWith(`  ["${name}", `)) || '';
    for (const [where, text] of [['the manifest note', note], ['the HTML row', row('guard-stop-contract')]] as const)
    {
        assert.doesNotMatch(text, /deletes the stamp|per stamp/, `${where} still tells a close to delete the stamp`);
        assert.match(text, /deletes the marker/, `${where} names the marker`);
    }
    assert.match(row('communication-reminder'), /Modes ON: /, 'the ON line is in the communication-reminder row');
    const mechanics = fs.readFileSync(path.join(root, 'stack', 'skills', 'task-solve', 'references', 'step-mechanics.md'), 'utf8');
    const lifetime = mechanics.split('\n').findIndex((l) => l.includes('**Lifetime.**'));
    assert.match(mechanics.split('\n').slice(lifetime, lifetime + 3).join(' '), /hook's session stamp is never deleted/, 'step-mechanics says which stamp a close deletes');
});

// ---------------------------------------------------------------------------------------------
// the mode minors R090-R096: one contract per prompt, honest banners, a takeover said to each taker, a marker per prompt id
// ---------------------------------------------------------------------------------------------
test('R090: an empty /mode-auto-run under this session\'s live stamp says auto-run is already ON, never that it did NOT start', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'r90');
    const r = typedRun(p, 'r90', '/mode-auto-run', t);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.doesNotMatch(contextOf(r), /did NOT start/);
    assert.match(contextOf(r), /auto-run is already ON for this session - no run started: type the request after \/mode-auto-run/);
    assert.match(bannerOf(r)?.[0] ?? '', /^\*\*Auto-run: ON\*\* for \/mode-auto-run/);
    assert.ok(!fs.existsSync(marker(p, 'r90')), 'no run opened');
    assert.match(bannerOf(typedRun(project(), 'r90b', '/mode-auto-run', t))?.[0] ?? '', /auto-run did NOT start: type the request after \/mode-auto-run/, 'with no stamp the refusal stands');
});

test('R091: each takeover of a session\'s mode tells it once, a second taker included', () =>
{
    const p = project();
    const t = transcript();
    const said = (sid: string) => contextOf(sub(p, sid, 'carry on', t));
    autoStamp(p, 'r91-bbbbbbbb', 'taken-from: r91-aaaaaaaa\n');
    assert.match(said('r91-aaaaaaaa'), /session r91-bbbb took it/);
    assert.doesNotMatch(said('r91-aaaaaaaa'), /took it/, 'once');
    autoStamp(p, 'r91-cccccccc', 'taken-from: r91-aaaaaaaa\n');
    assert.match(said('r91-aaaaaaaa'), /session r91-cccc took it/, 'a second taker is said too');
    assert.doesNotMatch(said('r91-aaaaaaaa'), /took it/, 'once');
});

test('R093: two expansions of one typed prompt get the contract and the banner once - keyed by prompt_id, else the prompt and session', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'r93', t);
    const line = '/mode-output-scoring /task-solve X';
    const first = contextOf(expand(p, 'r93', line, t, { prompt_id: 'pid-1' }));
    assert.match(first, /^auto-run is ON for this \/task-solve run/);
    assert.strictEqual(first.split(BANNER_HEAD).length, 2, 'the banner once');
    const again = contextOf(expand(p, 'r93', line, t, { prompt_id: 'pid-1', command_name: 'task-solve', command_args: 'X' }));
    assert.doesNotMatch(again, /auto-run is ON/, 'no second contract');
    assert.ok(!again.includes(BANNER_HEAD), 'no second banner');
    assert.match(contextOf(expand(p, 'r93', line, t, { prompt_id: 'pid-2' })), /^auto-run is ON for this \/task-solve run/, 'the line typed again is a new prompt');
    // no prompt_id (a Claude Code that sends none): the prompt and the session key it, for a few seconds
    const q = project();
    autoOn(q, 'r93b', t);
    assert.match(contextOf(expand(q, 'r93b', line, t, { prompt_id: undefined })), /^auto-run is ON/);
    assert.strictEqual(contextOf(expand(q, 'r93b', line, t, { prompt_id: undefined })), '', 'the same prompt expanded again at once');
});

// A folder's mode bits do not make it read-only on Windows, and root writes through them.
test('R095: a run marker that cannot be written is said in one !! line, and the contract promises no Stop hold',
    { skip: (process.platform === 'win32' && 'a mode bit does not make a Windows folder read-only') || (process.getuid?.() === 0 && 'root writes a mode-555 folder') }, () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'r95');
    const dir = path.dirname(marker(p, 'r95'));
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o555);
    try
    {
        const said = contextOf(typedRun(p, 'r95', '/loop-quality src/', t));
        assert.strictEqual(said.split('\n').filter((l) => l.startsWith('!!')).length, 1, said);
        assert.match(said, /^!! the run marker could not be written - each ask still takes its \(Recommended\) option or is parked,/m);
        assert.match(said, /auto-run is ON for this \/loop-quality run/);
        assert.doesNotMatch(said, /sends you back/);
        assert.ok(fs.existsSync(p.gate), 'the stamp stands');
    }
    finally { fs.chmodSync(dir, 0o755); }
});

test('R096: the run marker records prompt_id - the line typed again moves its mtime, one prompt expanded twice does not', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'r96', t);
    const line = '/loop-quality src/';
    expand(p, 'r96', line, t, { prompt_id: 'pid-a' });
    assert.match(fs.readFileSync(marker(p, 'r96'), 'utf8'), /^prompt-id: pid-a$/m);
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(marker(p, 'r96'), past, past);
    const was = fs.statSync(marker(p, 'r96')).mtimeMs;
    expand(p, 'r96', line, t, { prompt_id: 'pid-a' });
    assert.strictEqual(fs.statSync(marker(p, 'r96')).mtimeMs, was, 'one prompt expanded twice');
    expand(p, 'r96', line, t, { prompt_id: 'pid-b' });
    assert.notStrictEqual(fs.statSync(marker(p, 'r96')).mtimeMs, was, 'the line typed again');
});

test('a run started again with the same line and no prompt_id is held again after a typed stop', () =>
{
    const t = transcript();
    const p = project();
    autoOn(p, 'again', t);
    const line = '/task-solve X';
    expand(p, 'again', line, t, { prompt_id: undefined });
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(marker(p, 'again'), past, past);
    fs.appendFileSync(t, JSON.stringify(typedAt('stop auto run', -30000)) + '\n');
    expand(p, 'again', line, t, { prompt_id: undefined });
    const r = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'again', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(fs.existsSync(marker(p, 'again')), 'the new run keeps its marker');
});

// ---------------------------------------------------------------------------------------------
// the mode commands (the mode-commands spec, 2026-11-12, section 3): typed alone on their line, handled at UserPromptSubmit
// ---------------------------------------------------------------------------------------------
const AUTO_CMD = '/alfred-code:mode:auto-run';
const COMPACT_CMD = '/alfred-code:mode:auto-compact';
const modeLine = (p: Project, sid: string, line: string, t: string, env: Env = {}) => contextOf(run('guard-fresh-session-start.js',
    { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: p.root, transcript_path: t, prompt: line }, { CLAUDE_PROJECT_DIR: p.root, ...env }));
const AUTO_ON_LINE = '[mode] auto-run is ON until /alfred-code:mode:auto-run off, new sessions included: each ask takes its (Recommended) option, and an act that waits for you is parked and listed at the close. auto-compact is ON with it';
// A bare `on` names the two other forms after whatever the write had to say.
const AUTO_ON_HINT = ' - type auto-run on present to be asked, or auto-run on away for a run that finishes without you';
const AUTO_ON_BARE = `${AUTO_ON_LINE}${AUTO_ON_HINT}`;
const autoOn = (p: Project, sid: string, t: string, env?: Env) => { const said = modeLine(p, sid, `${AUTO_CMD} on`, t, env); assert.ok(said.startsWith(AUTO_ON_LINE), said); };   // a window note may follow
const TYPE_ALONE = '[mode] type the command alone on its line, then on or off';
const AUTO_EXTRA = '[mode] type the command alone on its line, then on, on present, on away or off';
const compactSwitch = (p: Project, sid: string) => path.join(p.root, '.alfred', 'state', 'sessions', `AUTO-COMPACT-${sid}`);
// A transcript with no typed row that turns auto-run on: the mode command's saved variable needs none, and a stamp file needs one (R5).
function bareTranscript()
{
    const p = path.join(TMP, `bare-${nextId()}.jsonl`);
    const at = new Date(Date.now() - 60000).toISOString();
    fs.writeFileSync(p, [{ type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: 'go' } },
        { type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${nextId()}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 30000 } } }]
        .map((r) => JSON.stringify(r)).join('\n') + '\n');
    return p;
}
const typedRow = (t: string, text: string) => fs.appendFileSync(t, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date().toISOString(), message: { role: 'user', content: text } })}\n`);

test('mode command: auto-run on writes the variable, no stamp, opens no run marker, says the ON line', () =>
{
    const p = project();
    const t = bareTranscript();
    assert.strictEqual(modeLine(p, 'm1', `${AUTO_CMD} on`, t), AUTO_ON_BARE);
    assert.ok(!fs.existsSync(p.gate), 'no stamp: the variable is the mode');
    assert.deepStrictEqual(modeOf(p).env, { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_COMPACT: '1' });
    assert.ok(!fs.existsSync(marker(p, 'm1')), 'no run marker: the next typed flow command opens it');
    assert.strictEqual(rows(p, 'm1').filter((r) => r.kind === 'auto-start').length, 1);
    const env = { CLAUDE_PROJECT_DIR: p.root };
    assert.strictEqual(approvalStamp({ session_id: 'm1', transcript_path: t }, env)?.live, true, 'the standing variable needs no typed row');
    assert.strictEqual(approvalStamp({ session_id: 'm2', transcript_path: t }, env)?.live, true, 'and holds for every named session');
});

test('mode command: the next typed flow command runs under the variable and opens the marker', () =>
{
    const p = project();
    const t = bareTranscript();
    modeLine(p, 'm3', `${AUTO_CMD} on`, t);
    const x = expand(p, 'm3', '/task-solve fix X', t);
    assert.match(contextOf(x), /^auto-run is ON for this \/task-solve run/);
    assert.match(contextOf(x), /only the user's \/alfred-code:mode:auto-run off ends auto-run/);
    assert.match(fs.readFileSync(marker(p, 'm3'), 'utf8'), /^skill: task-solve$/m);
    assert.ok(!fs.existsSync(p.gate), 'the run writes no stamp');
});

test('mode command: auto-run on typed again changes no byte and keeps an open run marker', () =>
{
    const p = project();
    const t = bareTranscript();
    modeLine(p, 'm4', `${AUTO_CMD} on`, t);
    expand(p, 'm4', '/task-solve fix X', t);
    const old = (Date.now() - 3600 * 1000) / 1000;
    fs.utimesSync(modePath(p), old, old);
    fs.utimesSync(marker(p, 'm4'), old, old);
    const before = [fs.statSync(modePath(p)).mtimeMs, fs.statSync(marker(p, 'm4')).mtimeMs, rawMode(p)];
    assert.strictEqual(modeLine(p, 'm4', `${AUTO_CMD} on`, t), AUTO_ON_BARE);
    assert.deepStrictEqual([fs.statSync(modePath(p)).mtimeMs, fs.statSync(marker(p, 'm4')).mtimeMs, rawMode(p)], before);
    assert.strictEqual(rows(p, 'm4').filter((r) => r.kind === 'auto-start').length >= 2, true, 'each start is a row');
});

test('mode command: auto-run off writes 0, deletes the checkout\'s hook-written stamp and this session\'s marker (D7)', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'm5');
    openRun(p, 'm5');
    assert.strictEqual(modeLine(p, 'm6', `${AUTO_CMD} off`, t), '[mode] auto-run is OFF');
    assert.ok(!fs.existsSync(p.gate) && fs.existsSync(marker(p, 'm5')), 'another session\'s off ends the stamp; the run marker is that session\'s');
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_RUN, '0');
    assert.strictEqual(rows(p, 'm6').filter((r) => r.kind === 'auto-end').length, 1, 'one auto-end row');
    autoStamp(p, 'm5');
    assert.strictEqual(modeLine(p, 'm5', `${AUTO_CMD} off`, t), '[mode] auto-run is OFF');
    assert.ok(!fs.existsSync(p.gate) && !fs.existsSync(marker(p, 'm5')), 'both files deleted');
    assert.strictEqual(rows(p, 'm5').filter((r) => r.kind === 'auto-end').length, 1, 'one auto-end row');
    assert.strictEqual(modeLine(p, 'm5', `${AUTO_CMD} off`, t), '[mode] auto-run is OFF', 'typed again: the same line');
    assert.strictEqual(rows(p, 'm5').filter((r) => r.kind === 'auto-end').length, 1, 'and no second row');
    // a stamp written by hand (a solve flow's no-stops waiver, no session line) is no auto-run of this hook's
    const h = project();
    fs.writeFileSync(h.gate, 'AUTO - "take every recommendation"\n');
    modeLine(h, 'm7', `${AUTO_CMD} off`, t);
    assert.ok(fs.existsSync(h.gate), 'a hand-written stamp stays');
});

test('mode command: auto-run on beside another session\'s live stamped run is not refused, and leaves that stamp (D4)', () =>
{
    const p = project();
    const t = bareTranscript();
    const other = `live-${nextId()}`;
    autoStamp(p, other);
    fs.writeFileSync(path.join(path.dirname(t), `${other}.jsonl`), '');
    const before = fs.readFileSync(p.gate, 'utf8');
    assert.strictEqual(modeLine(p, 'm8', `${AUTO_CMD} on`, t), AUTO_ON_BARE);
    assert.strictEqual(fs.readFileSync(p.gate, 'utf8'), before, 'the other session\'s stamp stands');
    assert.strictEqual(rows(p, 'm8').filter((r) => r.kind === 'auto-start').length, 1);
    assert.ok(!rows(p, 'm8').some((r) => r.kind === 'auto-start-refused'));
});

test('mode command: auto-compact on and off write the mode file, never a session file', () =>
{
    const p = project();
    const t = bareTranscript();
    assert.match(modeLine(p, 'c1', `${COMPACT_CMD} on`, t), /^\[mode\] auto-compact is ON: no fresh-session ask is made\. From the next launch of claude - a \/clear keeps the window this launch read - Claude Code compacts at /);
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '1');
    assert.match(modeLine(p, 'c1', `${COMPACT_CMD} off`, t), /^\[mode\] auto-compact is OFF: fresh-session asks are back\./);
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '0');
    assert.deepStrictEqual(rows(p, 'c1').filter((r) => r.kind === 'compact-flag').map((r) => r.reason), ['auto-compact on', 'auto-compact off']);
    assert.ok(!fs.existsSync(compactSwitch(p, 'c1')) && !fs.existsSync(p.gate), 'no session file, no auto-run stamp');
});

test('mode command: auto-compact with Claude Code left out says one line and writes nothing', () =>
{
    const p = project();
    const t = bareTranscript();
    fs.writeFileSync(path.join(p.root, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
    const COMPACT_NOT_SERVED = '[mode] auto-compact: Claude Code is not served here (ALFRED_CODE_AGENTS) - nothing written; /alfred-code:configure adds Claude Code';
    assert.strictEqual(modeLine(p, 'n1', `${COMPACT_CMD} on`, t), COMPACT_NOT_SERVED);
    assert.strictEqual(modeLine(p, 'n1', `${COMPACT_CMD} off`, t), COMPACT_NOT_SERVED);
    assert.ok(!fs.existsSync(path.join(p.root, '.claude', 'settings.local.json')), 'nothing written');
    assert.deepStrictEqual(rows(p, 'n1').filter((r) => r.kind === 'compact-flag'), []);
    assert.match(modeLine(p, 'n1', COMPACT_CMD, t), /^\[mode\] auto-compact is OFF/, 'the bare command still reports the state - the project has no mode file');
    assert.ok(!fs.existsSync(path.join(p.root, '.claude', 'settings.local.json')));
});
test('auto-compact on with ALFRED_CODE_AGENTS=cursor exported and nothing saved writes the tuning', () =>
{
    const p = project();
    const t = bareTranscript();
    assert.match(modeLine(p, 'x1', `${COMPACT_CMD} on`, t, { ALFRED_CODE_AGENTS: 'cursor' }), /^\[mode\] auto-compact is ON/);
    const data = modeOf(p);
    assert.strictEqual(data.env.ALFRED_CODE_AUTO_COMPACT, '1');
    assert.strictEqual(data.autoCompactEnabled, true, 'an exported value is no saved choice');
});
test('D3: on 400k turns auto-compact on and names the window\'s home', () =>
{
    const p = project();
    const t = bareTranscript();
    const home = ' The window is not set here: Claude Code reads autoCompactWindow from your account settings (~/.claude/settings.json).';
    const on = modeLine(p, 'w1', `${COMPACT_CMD} on 400k`, t);
    assert.match(on, /^\[mode\] auto-compact is ON: /);
    assert.ok(on.endsWith(home), on);
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '1');
    const off = modeLine(p, 'w1', `${COMPACT_CMD} off 400k`, t);
    assert.match(off, /^\[mode\] auto-compact is OFF: /);
    assert.ok(off.endsWith(home), off);
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '0');
    assert.ok(!modeLine(p, 'w1', `${COMPACT_CMD} on`, t).includes('is not set here'), 'no size word, no note');
    const before = rawMode(p);
    assert.strictEqual(modeLine(p, 'w2', `${COMPACT_CMD} on banana`, t), TYPE_ALONE);
    assert.strictEqual(rawMode(p), before, 'a bad size word writes nothing');
});

test('mode command: auto-compact off writes 0 over the launch variable; under auto-run it stays on and says why', () =>
{
    const p = project();
    const t = transcript();
    assert.match(modeLine(p, 'c2', `${COMPACT_CMD} off`, t, { ALFRED_CODE_AUTO_COMPACT: '1' }), /^\[mode\] auto-compact is OFF: /);
    assert.strictEqual(modeLine(p, 'c2', COMPACT_CMD, t, { ALFRED_CODE_AUTO_COMPACT: '1' }), '[mode] auto-compact is OFF', 'the file outranks the launch env');
    autoStamp(p, 'c2');
    const before = rawMode(p);
    assert.strictEqual(modeLine(p, 'c2', `${COMPACT_CMD} off`, t), '[mode] auto-compact stays ON: auto-run is on - type /alfred-code:mode:auto-run off first');
    assert.strictEqual(rawMode(p), before, 'nothing written');
    assert.strictEqual(modeLine(p, 'c2', COMPACT_CMD, t), '[mode] auto-compact is ON');
});

test('mode command: a bare command reports and changes nothing', () =>
{
    const p = project();
    const t = transcript();
    assert.strictEqual(modeLine(p, 'b1', AUTO_CMD, t), '[mode] auto-run is OFF');
    assert.strictEqual(modeLine(p, 'b1', COMPACT_CMD, t), '[mode] auto-compact is OFF');
    assert.ok(!fs.existsSync(p.gate) && rawMode(p) === null && !rows(p, 'b1').length, 'no file, no row');
    autoStamp(p, 'b1');
    fs.mkdirSync(path.dirname(compactSwitch(p, 'b2')), { recursive: true });
    fs.writeFileSync(compactSwitch(p, 'b2'), 'on\n');
    const before = [fs.readFileSync(p.gate, 'utf8'), fs.statSync(p.gate).mtimeMs, fs.statSync(compactSwitch(p, 'b2')).mtimeMs];
    assert.strictEqual(modeLine(p, 'b1', AUTO_CMD, t), '[mode] auto-run is ON', 'its own live stamp');
    assert.strictEqual(modeLine(p, 'b2', AUTO_CMD, t), '[mode] auto-run is OFF', 'another session\'s stamp');
    assert.strictEqual(modeLine(p, 'b2', COMPACT_CMD, t), '[mode] auto-compact is OFF', 'a v1 session file is not read');
    assert.deepStrictEqual([fs.readFileSync(p.gate, 'utf8'), fs.statSync(p.gate).mtimeMs, fs.statSync(compactSwitch(p, 'b2')).mtimeMs], before);
    assert.strictEqual(rawMode(p), null, 'and no mode file');
    assert.strictEqual(modeLine(p, 'b2', '/alfred-code:mode:scoring', t), '', 'scoring is the answer hook\'s to say');
});

test('mode command: anything but on or off changes nothing', () =>
{
    const p = project();
    const t = transcript();
    for (const line of [`${AUTO_CMD} on now`, `${AUTO_CMD} on off`, `${AUTO_CMD} on\nfix the login`, `${AUTO_CMD} on here`])
        assert.strictEqual(modeLine(p, 'x1', line, t), AUTO_EXTRA, line);
    for (const line of [`${COMPACT_CMD} 1`, '/alfred-code:mode:scoring /task-solve x']) assert.strictEqual(modeLine(p, 'x1', line, t), TYPE_ALONE, line);
    assert.ok(!fs.existsSync(p.gate) && rawMode(p) === null && !rows(p, 'x1').length);
});

// Who answers: each typed form saves its pair of keys and says its own line; the bare command names the word.
const AUTO_ON_PRESENT_LINE = '[mode] auto-run is ON with you present until /alfred-code:mode:auto-run off, new sessions included: each question about the project and each guard prompt comes to you, and nothing is parked. auto-compact is ON with it';
const AUTO_ON_AWAY_LINE = '[mode] auto-run is ON while you are away until /alfred-code:mode:auto-run off, new sessions included: each question takes its (Recommended) option and is logged, a harmless act is done and listed at the close, the rest waits for you - local commits included, nothing leaves this machine. auto-compact is ON with it';
test('mode command: on present, on away and a bare on each save their pair of keys and say their line, in both forms', () =>
{
    const t = transcript();
    for (const [typed, word] of [[`${AUTO_CMD} on present`, 'present'], ['auto-run on present', 'present'], [`${AUTO_CMD} on away`, 'away'], ['Auto run on AWAY.', 'away']] as const)
    {
        const p = project();
        const said = modeLine(p, 'who', typed, t);
        assert.ok(said.startsWith(word === 'present' ? AUTO_ON_PRESENT_LINE : AUTO_ON_AWAY_LINE), `${typed}: ${said}`);
        assert.deepStrictEqual([modeOf(p).env.ALFRED_CODE_AUTO_RUN, modeOf(p).env.ALFRED_CODE_AUTO_RUN_PRESENCE], ['1', word], typed);
        assert.strictEqual(modeLine(p, 'who', AUTO_CMD, t), `[mode] auto-run is ON (${word})`, typed);
        const bare = modeLine(p, 'who', `${AUTO_CMD} on`, t);
        assert.ok(bare.startsWith(AUTO_ON_LINE) && bare.endsWith(AUTO_ON_HINT), bare);
        assert.ok(!('ALFRED_CODE_AUTO_RUN_PRESENCE' in modeOf(p).env), 'a bare on takes the word out');
        assert.strictEqual(modeLine(p, 'who', AUTO_CMD, t), '[mode] auto-run is ON');
        modeLine(p, 'who', typed, t);
        assert.match(modeLine(p, 'who', 'auto-run off', t), /^\[mode\] auto-run is OFF/);
        assert.deepStrictEqual([modeOf(p).env.ALFRED_CODE_AUTO_RUN, modeOf(p).env.ALFRED_CODE_AUTO_RUN_PRESENCE], ['0', undefined]);
    }
});

// R7: a scoring command with a bad end - a missing number after round(s), an unknown word, a word where a number goes - says what the command takes
const SCORING_CMD = '/alfred-code:mode:scoring';
const SCORING_GRAMMAR = '[mode] scoring takes on or off, then a level from 60 to 100, then level [stall], stall <n>, rounds <n> or <n>, then floor last after on - nothing changed';
test('mode command: a scoring line with a bad end says the grammar and changes nothing', () =>
{
    const p = project();
    const t = transcript();
    for (const text of ['on 90 rounds', 'on 90 round x', 'on 90 level x', 'on 90 sideways', 'on 90 level 3 4', 'off 90 5 level', 'ON 90 stall x', 'on 90 floor floor', 'off floor', 'on floor 90'])
        assert.strictEqual(modeLine(p, 'x3', `${SCORING_CMD} ${text}`, t), SCORING_GRAMMAR, text);
    assert.strictEqual(modeLine(p, 'x3', `<command-name>${SCORING_CMD}</command-name>\n<command-args>on 90 rounds</command-args>`, t), SCORING_GRAMMAR, 'the tagged form too');
    assert.strictEqual(modeLine(p, 'x3', `${SCORING_CMD} /task-solve x`, t), TYPE_ALONE, 'a second command keeps the old line');
    assert.strictEqual(modeLine(p, 'x3', `${SCORING_CMD} on 90 level 3`, t), '', 'a good line is the answer hook\'s to say');
    assert.ok(rawMode(p) === null, 'nothing switched');
});

// session audit 2026-11-27, S06: '/alfred-code:mode:auto-run om' got 'type the command alone on its line', which says
// nothing of the typo. One mistyped word is named, with the two words the command takes.
test('mode command: a mistyped word is named and the command is told its on and off', () =>
{
    const p = project();
    const t = transcript();
    assert.strictEqual(modeLine(p, 'x2', `${AUTO_CMD} om`, t), `[mode] 'om' is not on or off - type \`${AUTO_CMD} on\` or \`off\``);
    assert.strictEqual(modeLine(p, 'x2', `${COMPACT_CMD} yes`, t), `[mode] 'yes' is not on or off - type \`${COMPACT_CMD} on\` or \`off\``, 'each mode names its own command');
    assert.strictEqual(modeLine(p, 'x2', `<command-name>${AUTO_CMD}</command-name>\n<command-args>Of</command-args>`, t), `[mode] 'Of' is not on or off - type \`${AUTO_CMD} on\` or \`off\``, 'the tagged form too');
    assert.strictEqual(modeLine(p, 'x2', `${COMPACT_CMD} 1`, t), TYPE_ALONE, 'not one plain word, so the old line');
    for (const line of [`${AUTO_CMD} on now`, `${AUTO_CMD} --mode-auto-run-on`]) assert.strictEqual(modeLine(p, 'x2', line, t), AUTO_EXTRA, `${line}: not one plain word`);
    assert.ok(!fs.existsSync(p.gate) && rawMode(p) === null && !rows(p, 'x2').length, 'nothing switched');
});

test('mode command: a seat\'s prompt and a harness prompt are never read', () =>
{
    const p = project();
    const t = transcript();
    const seat = run('guard-fresh-session-start.js', { hook_event_name: 'UserPromptSubmit', session_id: 's9', agent_id: 'a1', cwd: p.root, transcript_path: t, prompt: `${AUTO_CMD} on` }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(contextOf(seat), '');
    assert.strictEqual(modeLine(p, 's9', `<task-notification>\n<task-id>x</task-id>\n${AUTO_CMD} on`, t), '');
    assert.strictEqual(modeLine(p, 's9', `Another Claude session sent a message:\n<agent-message from="a1b2">\n${COMPACT_CMD} on\n</agent-message>`, t), '');
    assert.ok(!fs.existsSync(p.gate) && rawMode(p) === null);
});

test('mode command: a data root that cannot be written saves the mode; a .claude that cannot be written says so', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const p = project();
    const t = bareTranscript();
    const data = path.join(p.root, '.alfred');
    fs.rmSync(data, { recursive: true });
    fs.mkdirSync(data);
    fs.chmodSync(data, 0o500);
    try { assert.strictEqual(modeLine(p, 'r1', `${AUTO_CMD} on`, t), AUTO_ON_BARE, 'the mode file is not the data root'); }
    finally { fs.chmodSync(data, 0o700); }
    const q = project();
    const claude = path.join(q.root, '.claude');
    fs.mkdirSync(claude);
    fs.chmodSync(claude, 0o500);
    try
    {
        assert.strictEqual(modeLine(q, 'r2', `${AUTO_CMD} on`, t), '[mode] auto-run could not be saved: the file cannot be written - nothing changed');
        assert.strictEqual(modeLine(q, 'r2', `${COMPACT_CMD} on`, t), '[mode] auto-compact could not be saved: the file cannot be written - nothing changed');
    }
    finally { fs.chmodSync(claude, 0o700); }
    assert.ok(rawMode(q) === null && !fs.existsSync(q.gate));
    assert.strictEqual(rows(q, 'r2').filter((r) => r.kind === 'auto-start-refused').length, 1);
});

const GONE = (flag: string) => `'${flag}' is gone: type /alfred-code:mode:auto-run on|off or /alfred-code:mode:scoring on|off on its own line`;
const ATTENDED = ' - this run is attended: ask as usual and take no (Recommended) option unasked';
// a retired off flag typed under a live auto-run ends nothing, and the pointer says so (final review I1)
const STILL_ON = ' - auto-run is still ON: only /alfred-code:mode:auto-run off ends it';
test('old flag: after a flow command with auto-run off, the pointer says the run is attended', () =>
{
    const p = project();
    const t = transcript();
    assert.strictEqual(modeLine(p, 'o1', '/task-solve --mode-auto-run-on X', t), `${GONE('--mode-auto-run-on')}${ATTENDED}`);
    assert.strictEqual(modeLine(p, 'o1', '/task-solve --auto-mode --mode-output-scorer-on --mode-x X', t),
        ['--auto-mode', '--mode-output-scorer-on', '--mode-x'].map((f) => `${GONE(f)}${ATTENDED}`).join('\n'));
    assert.strictEqual(modeLine(p, 'o1', '/habits-explain-topic --score-on X', t), `${GONE('--score-on')}${ATTENDED}`, 'after any command');
    assert.ok(!fs.existsSync(p.gate), 'no stamp');
    assert.strictEqual(rows(p, 'o1').filter((r) => r.kind === 'mode-flag-old').length, 5);
    const x = expand(p, 'o1', '/task-solve --mode-auto-run-on X', t);
    assert.doesNotMatch(contextOf(x), /auto-run is ON for this/, 'and the expansion starts nothing');
    assert.match(bannerOf(x)?.[0] ?? '', /^\*\*Auto-run: OFF\*\* for \/task-solve - each question waits for your answer\.$/);
    assert.ok(!fs.existsSync(p.gate) && !fs.existsSync(marker(p, 'o1')));
    assert.strictEqual(modeLine(p, 'o1', '/task-solve X --mode-auto-run-on', t), '', 'past the leading run it is the request\'s text');
});

test('old flag: under a live auto-run, and on /mode-auto-run <request>, the pointer has no attended clause', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'o2');
    assert.strictEqual(modeLine(p, 'o2', '/task-solve --mode-auto-run-on X', t), GONE('--mode-auto-run-on'));
    assert.strictEqual(modeLine(p, 'o2', '/task-solve --mode-auto-run-off X', t), `${GONE('--mode-auto-run-off')}${STILL_ON}`);
    assert.strictEqual(modeLine(p, 'o2', '/task-solve --mode-output-scorer-off --mode-auto-run-off X', t),
        `${GONE('--mode-output-scorer-off')}\n${GONE('--mode-auto-run-off')}${STILL_ON}`, 'only the auto-run off flag carries it');
    assert.ok(fs.existsSync(p.gate), 'a retired off flag ends nothing');
    const q2 = project();
    assert.strictEqual(modeLine(q2, 'o3', '/mode-auto-run --mode-auto-run-on fix X', t), GONE('--mode-auto-run-on'));
});

test('old flag: typed with no command before it gets the same pointer', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'o4');
    assert.strictEqual(modeLine(p, 'o4', '--mode-auto-run-off', t), `${GONE('--mode-auto-run-off')}${STILL_ON}`);
    assert.ok(fs.existsSync(p.gate), 'and switches nothing');
    assert.strictEqual(modeLine(p, 'o5', '  --auto-mode fix it', t), `${GONE('--auto-mode')}${ATTENDED}`);
    assert.strictEqual(modeLine(p, 'o5', '--dry-run fix it', t), '');
    assert.strictEqual(modeLine(p, 'o5', 'pass --mode-auto-run-on to it', t), '');
});

test('old flag: a stamp whose only on-row is a retired flag is not live (R5)', () =>
{
    const p = project();
    const t = bareTranscript();
    typedRow(t, '/task-solve --mode-auto-run-on X');
    fs.writeFileSync(p.gate, 'AUTO - "/task-solve --mode-auto-run-on X"\nsession: o6\nskill: task-solve\ntranscript-size: 0\n');
    const env = { CLAUDE_PROJECT_DIR: p.root };
    assert.strictEqual(autoRunFor({ session_id: 'o6', transcript_path: t, cwd: p.root }, env, null), false);
    const said = JSON.parse(run('communication-reminder.js', { hook_event_name: 'UserPromptSubmit', session_id: 'o6', cwd: p.root, transcript_path: t, prompt: 'go on' }, env).stdout || '{}');
    assert.doesNotMatch(String(said.systemMessage || ''), /auto-run/, 'the ON line lists no auto-run');
    typedRow(t, `${AUTO_CMD} on`);
    assert.strictEqual(autoRunFor({ session_id: 'o6', transcript_path: t, cwd: p.root }, env, null), true, 'the mode command\'s row proves it');
});

test('old flag: the answer hook\'s scoring switch and ON line read no retired flag (AC7, AC9)', () =>
{
    const p = project();
    const t = transcript();
    const copy = path.join(p.root, '.claude', 'skills', 'mode-output-scoring');
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(copy, 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
    const answer = (sid: string, text: string, scoring: string) => JSON.parse(run('communication-reminder.js', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: p.root, transcript_path: t, prompt: text },
        { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_SCORING: scoring, ALFRED_CODE_GUARD_LEVEL: 'medium' }).stdout || '{}'); // medium: a level other than it adds a 'guard level' word to the Modes ON line
    const said = (sid: string, text: string, scoring: string) => String((answer(sid, text, scoring).hookSpecificOutput || {}).additionalContext || '');
    const switches = () => (rawMode(p) === null ? [] : ['the mode file']);   // v2: a scoring switch is the mode file's
    for (const text of ['go --mode-output-scorer-on', '/task-solve fix x --mode-output-scorer-on', '/task-solve --mode-output-scorer-on x', '/mode-output-scoring --mode-output-scorer-on',
        '/review-code --mode-output-scorer-on x', 'what does `/task-solve --mode-output-scorer-on` do', '--score-on', '/task-solve --score-on x'])
        assert.doesNotMatch(said('g1', text, '0'), /alfred-code: scoring \d|\[mode\]/, text);
    assert.deepStrictEqual(switches(), [], 'no scoring switch written');
    assert.match(said('g1', '/task-solve --mode-output-scorer-off x', '1'), /alfred-code: scoring 80 rounds 3 \(env\)/, 'a retired off flag leaves the scoring on');
    assert.doesNotMatch(said('g2', '/mode-output-scoring --mode-output-scorer-on', '0'), / - stacked for this request/, 'a retired flag alone is no stacked request');
    assert.match(said('g2', '/mode-output-scoring --mode-output-scorer-on explain x', '0'), / - stacked for this request/, 'a request behind it still is');
    for (const line of ['/review-code --mode-auto-run-on X', '/task-solve --mode-auto-run-on X', '/habits-explain-topic --mode-output-scorer-on X', '/task-solve --auto-mode --score-on X'])
        assert.strictEqual(answer('g3', line, '0').systemMessage, undefined, line);
    autoStamp(p, 'g4');
    assert.strictEqual(answer('g4', '/task-solve --mode-auto-run-off x', '0').systemMessage, 'Modes ON: auto-run, auto-compact', 'a retired off flag ends nothing');
    assert.deepStrictEqual(switches(), []);
});

test('a model\'s Skill call never starts auto-run', () =>
{
    const p = project();
    const t = transcript();
    const call = (sid: string, args: string) => run('guard-fresh-session-start.js', { hook_event_name: 'PreToolUse', tool_name: 'Skill', session_id: sid, cwd: p.root, transcript_path: t,
        tool_input: { skill: 'task-implement', args } }, { CLAUDE_PROJECT_DIR: p.root });
    const cold = call('k1', '--mode-auto-run-on X');
    assert.doesNotMatch(contextOf(cold), /auto-run is ON/);
    assert.ok(!fs.existsSync(p.gate), 'no stamp');
    autoStamp(p, 'k1');
    openRun(p, 'k1');
    const before = fs.readFileSync(p.gate, 'utf8');
    for (const args of ['--mode-auto-run-on X', 'X'])
    {
        const live = call('k1', args);
        assert.doesNotMatch(contextOf(live), /auto-run is ON for this/, `no contract under the live stamp (${args})`);
    }
    assert.strictEqual(fs.readFileSync(p.gate, 'utf8'), before);
    assert.ok(!rows(p, 'k1').some((r) => r.kind === 'auto-start' || r.kind === 'auto-start-refused'), 'no start row');
});

test('fresh-session offers: off under each cause, and each string names the cause', () =>
{
    const p = project();
    const big = transcript([], 'claude-opus-5-5', 450000);
    const log = fs.mkdtempSync(path.join(TMP, 'fc-'));
    const env = { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: log };
    const close = (sid: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: big,
        last_assistant_message: 'The loop is closed: four stages done, nothing pending on my side.' }, env);
    const start = (sid: string) => run('guard-fresh-session-start.js', { hook_event_name: 'UserPromptExpansion', session_id: sid, cwd: p.root, transcript_path: big,
        expansion_type: 'slash_command', command_name: 'loop-quality', command_args: 'src/', prompt: '/loop-quality src/', prompt_id: randomUUID() }, env);
    const asked = (sid: string, labels: string[]) => run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [q('Stage 1 is closed. Next?', labels)] },
        session_id: sid, cwd: p.root, transcript_path: big }, env);
    const MINE = 'ALFRED_CODE_AUTO_COMPACT=1';   // v2: the command saves the project's variable
    assert.strictEqual(modeLine(p, 'f1', `${COMPACT_CMD} on`, big, { ALFRED_CODE_HOOK_LOG_DIR: log }).startsWith('[mode] auto-compact is ON'), true);
    assert.strictEqual(close('f1').status, 0, 'the variable: the close ends the turn');
    const told = start('f1');
    assert.doesNotMatch(contextOf(told), /Do NOT start the run yet/);
    assert.match(contextOf(told), new RegExp(`^This session compacts instead of offering a fresh session \\(${MINE}\\): past its window's trigger`));
    assert.match(bannerOf(start('f1'))?.[1] ?? '', new RegExp(`^\\*\\*Context:\\*\\* auto-compact is on \\(${MINE}\\) - the session compacts `));
    const lone = asked('f1', ['Resume in a fresh session (Recommended)', 'Run stage 2 here']);
    assert.strictEqual(lone.status, 'ask');
    assert.match(lone.stderr, new RegExp(`a fresh-session option, while this session compacts instead \\(${MINE}\\)`));
    const dropped = asked('f1', ['Resume in a fresh session (Recommended)', 'Run stage 2 here', 'Stop here']);
    assert.match(JSON.parse(dropped.stdout).hookSpecificOutput.additionalContext, /fresh-session option dropped \(this session compacts instead\)/);
    // the project's variable keeps its own words
    const project1 = run('guard-stop-contract.js', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [q('Next?', ['Resume in a fresh session (Recommended)', 'Run stage 2 here'])] },
        session_id: 'f2', cwd: p.root, transcript_path: big }, { ...env, ALFRED_CODE_AUTO_COMPACT: '1' });
    assert.match(project1.stderr, /while this session compacts instead \(ALFRED_CODE_AUTO_COMPACT=1\)/);
    // every session in the checkout reads it; after the switch goes off, the offers are back for each
    assert.strictEqual(close('f3').status, 0, 'another session compacts too');
    modeLine(p, 'f1', `${COMPACT_CMD} off`, big, { ALFRED_CODE_HOOK_LOG_DIR: log });
    assert.match(contextOf(start('f1')), /Do NOT start the run yet/, 'switched off: the offer is back');
    assert.strictEqual(close('f4').status, 2, 'another session: the Stop offer holds the close');
});

// Mode v2 stage 3, Task 4 (done-2's unit half): the mode file's own ALFRED_CODE_AUTO_RUN=1 puts every session under
// auto-run through the installed readers, with no stamp file.
test('the standing auto-run: the mode file\'s 1 answers asks for every session, and one session\'s start is no refusal for another', () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    for (const sid of ['sess-a', 'sess-b'])
        assert.deepStrictEqual(answered(ask(p, sid, [q('Continue with the task?', ['Yes (Recommended)', 'No'])])), { 'Continue with the task?': 'Yes (Recommended)' }, sid);
    assert.ok(!fs.existsSync(p.gate), 'no stamp file');
    const t = transcript();
    fs.writeFileSync(path.join(path.dirname(t), 'sess-a.jsonl'), '');
    assert.doesNotMatch(contextOf(typedRun(p, 'sess-b', '/mode-auto-run fix X', t)), /did not start/);
});
// Task 10's final review, finding 7: under the standing variable the banner, the run contract and the Stop hold said the
// mode lasts the session, and the contract named a stamp file that does not exist.
test('the standing auto-run: the banner, the contract and the Stop hold say it carries into new sessions and name the settings file', () =>
{
    const p = project();
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1' } }));
    const t = transcript();
    const on = typedRun(p, 'st1', '/loop-quality src/', t);
    assert.strictEqual(on.status, 0, on.stderr);
    const said = contextOf(on);
    assert.match(bannerOf(on)?.[0] ?? '', /auto-run stays on, new sessions included, until you type `\/alfred-code:mode:auto-run off`\.$/);
    assert.match(said, /auto-run is on for this checkout, new sessions included \(\.claude\/settings\.local\.json holds ALFRED_CODE_AUTO_RUN=1\)/);
    assert.doesNotMatch(said, /holds the user's words/, 'no stamp file is named');
    assert.match(said, /auto-run stays on, new sessions included, until \/alfred-code:mode:auto-run off\./);
    const held = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'st1', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(held.status, 2, held.stderr);
    assert.match(held.stderr, /auto-run stays on, new sessions included, until\s+\/alfred-code:mode:auto-run off\./);
});

// ---------------------------------------------------------------------------------------------
// mode commands v2 (stage 3, Task 6): the three commands write the mode block of the project's local settings file
// and stay on until off; the session files go (spec 3.3)
// ---------------------------------------------------------------------------------------------
const GIT = spawnSync('git', ['--version']).status === 0;
const ENVS = WINDOW_SEEDS;
const ALL_FOUR_OFF = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '0', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '0' };
const modePath = (p: Project) => path.join(p.root, '.claude', 'settings.local.json');
const rawMode = (p: Project): string | null => { try { return fs.readFileSync(modePath(p), 'utf8'); } catch { return null; } };
const modeOf = (p: Project) => JSON.parse(String(rawMode(p)));
const line = contextOf;
const gitOf = (cwd: string, ...args: string[]) => spawnSync('git', ['-C', cwd, '-c', 'user.email=t@x', '-c', 'user.name=t', ...args], { encoding: 'utf8' });
const putModeIn = (dir: string, env: Env) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'settings.local.json'), JSON.stringify({ env })); };
// a repository whose local settings file git tracks (and holds `env`)
function trackedModeProject(env = {})
{
    const p = project();
    gitOf(p.root, 'init', '-q');
    putModeIn(path.join(p.root, '.claude'), env);
    gitOf(p.root, 'add', '-f', '.claude');
    gitOf(p.root, 'commit', '-qm', 'tracked');
    return p;
}
// a `.claude` that is a link to a folder elsewhere: git cannot vouch for the file
function linkedClaudeProject(env = {})
{
    const p = project();
    const real = fs.mkdtempSync(path.join(TMP, 'real-claude-'));
    putModeIn(real, env);
    fs.symlinkSync(real, path.join(p.root, '.claude'), 'dir');
    return p;
}
// a repository with no machine-wide ignore list: the run's HOME is a folder of its own
function gitProject()
{
    const p = project();
    gitOf(p.root, 'init', '-q');
    const home = fs.mkdtempSync(path.join(TMP, 'home-'));
    p.env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home };
    return p;
}
const liveTranscript = (p: Project, sid: string) => fs.writeFileSync(path.join(TMP, `${sid}.jsonl`), '');
const sessionFiles = (p: Project): string[] => { try { return fs.readdirSync(path.join(p.root, '.alfred', 'state', 'sessions')); } catch { return []; } };

test('v2 auto-run on: both keys, both Claude Code keys, no stamp file', () => { const p = project(); const r = sub(p, 'A', '/alfred-code:mode:auto-run on', transcript());
    assert.strictEqual(line(r), AUTO_ON_BARE); assert.deepStrictEqual(modeOf(p).env, { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_COMPACT: '1' });
    assert.strictEqual(modeOf(p).autoCompactEnabled, true); assert.ok(!fs.existsSync(p.gate)); assert.strictEqual(rows(p, 'A').filter((x) => x.kind === 'auto-start').length, 1); });
test('v2 the same command twice changes no byte and says the same line', () => { const p = project(); sub(p, 'A', '/alfred-code:mode:auto-run on', transcript()); const b = rawMode(p);
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run on', transcript())), AUTO_ON_BARE); assert.strictEqual(rawMode(p), b); });
test('v2 auto-run on while another session holds a live stamped run: not refused (D4)', () => { const p = project(); autoStamp(p, 'B'); liveTranscript(p, 'B');
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run on', transcript())), AUTO_ON_BARE); });
test('v2 auto-run off ends it for the checkout: the variable 0, another session\'s stamp gone, a hand-written stamp kept (D7)', () => { const p = project();
    sub(p, 'A', '/alfred-code:mode:auto-run on', transcript()); autoStamp(p, 'B');
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run off', transcript())), '[mode] auto-run is OFF - auto-compact stays ON until /alfred-code:mode:auto-compact off');
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_RUN, '0'); assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '1'); assert.ok(!fs.existsSync(p.gate));
    fs.writeFileSync(p.gate, 'AUTO - by hand\n'); sub(p, 'A', '/alfred-code:mode:auto-run off', transcript()); assert.ok(fs.existsSync(p.gate)); });
// The final review's finding 2 (a ruling over spec 3.3's 'deleted only after the save'): off is the safe direction, so a
// refused save still ends the run; with no run to end the line stays 'nothing changed'.
test('v2 auto-run off that cannot be saved still ends the run; with none, nothing changed', { skip: !GIT }, () => { const p = trackedModeProject(); autoStamp(p, 'B');
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run off', transcript())), '[mode] auto-run could not be saved: git tracks the file - this session\'s run is ended, the file is unchanged'); assert.ok(!fs.existsSync(p.gate));
    assert.strictEqual(line(sub(trackedModeProject(), 'A', '/alfred-code:mode:auto-run off', transcript())), '[mode] auto-run could not be saved: git tracks the file - nothing changed'); });
test('v2 auto-run on under an unknown trust: refused before any byte', { skip: !GIT }, () => { const p = linkedClaudeProject(); const b = rawMode(p);
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run on', transcript())), '[mode] auto-run could not be saved: git cannot say the file is yours alone - nothing changed');
    assert.strictEqual(rawMode(p), b); assert.strictEqual(rows(p, 'A').filter((x) => x.kind === 'auto-start-refused').length, 1); });
test('v2 bare auto-run: ON, OFF, and the reason when the file holds a 1 nobody vouches for', { skip: !GIT }, () => { const p = project();
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-run', transcript())), '[mode] auto-run is OFF'); sub(p, 'A', '/alfred-code:mode:auto-run on', transcript());
    assert.strictEqual(line(sub(p, 'B', '/alfred-code:mode:auto-run', transcript())), '[mode] auto-run is ON');
    assert.strictEqual(line(sub(trackedModeProject({ ALFRED_CODE_AUTO_RUN: '1' }), 'A', '/alfred-code:mode:auto-run', transcript())), '[mode] auto-run is OFF: the file holds it, but git tracks the file - asks stay with you');
    assert.strictEqual(line(sub(linkedClaudeProject({ ALFRED_CODE_AUTO_RUN: '1' }), 'A', '/alfred-code:mode:auto-run', transcript())), '[mode] auto-run is OFF: the file holds it, but git cannot say the file is yours alone - asks stay with you'); });
test('v2 auto-compact on: the window in the reply, at its own point for a tier of 0, the replaced note', () => { const p = project();
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-compact on', transcript([], 'claude-opus-5-5'), ENVS)), '[mode] auto-compact is ON: no fresh-session ask is made. From the next launch of claude - a /clear keeps the window this launch read - Claude Code compacts at 400k on claude-opus-5-5');
    assert.match(line(sub(project(), 'A', '/alfred-code:mode:auto-compact on', transcript([], 'claude-opus-5-5'), { ...ENVS, ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0' })), /Claude Code compacts at its own point$/);
    const q = project(); fs.mkdirSync(path.join(q.root, '.claude'), { recursive: true }); fs.writeFileSync(modePath(q), '{"autoCompactEnabled":false}');
    assert.match(line(sub(q, 'A', '/alfred-code:mode:auto-compact on', transcript(), ENVS)), / - replaced autoCompactEnabled false$/); });
test('v2 auto-compact off: 0 and false; refused under auto-run (D11); the all-four-off tail', () => { const p = project(); sub(p, 'A', '/alfred-code:mode:auto-compact on', transcript(), ENVS);
    assert.strictEqual(line(sub(p, 'A', '/alfred-code:mode:auto-compact off', transcript(), ENVS)), '[mode] auto-compact is OFF: fresh-session asks are back. From the next session Claude Code no longer compacts by itself here - /compact still works');
    assert.strictEqual(modeOf(p).env.ALFRED_CODE_AUTO_COMPACT, '0'); assert.strictEqual(modeOf(p).autoCompactEnabled, false);
    assert.match(line(sub(project(), 'A', '/alfred-code:mode:auto-compact off', transcript(), ALL_FOUR_OFF)), / - the fresh-session offer is off here too, so nothing else relieves a full context$/);
    const r = project(); sub(r, 'A', '/alfred-code:mode:auto-run on', transcript()); const b = rawMode(r);
    assert.strictEqual(line(sub(r, 'B', '/alfred-code:mode:auto-compact off', transcript())), '[mode] auto-compact stays ON: auto-run is on - type /alfred-code:mode:auto-run off first'); assert.strictEqual(rawMode(r), b); });
test('v2 the first command in a project with no local file creates it, and says the unignored line once in a repository', { skip: !GIT }, () => { const p = gitProject();
    assert.match(line(sub(p, 'A', '/alfred-code:mode:auto-compact on', transcript(), ENVS)), / - \.claude\/settings\.local\.json was created and git does not ignore it here: add it to \.gitignore$/);
    assert.doesNotMatch(line(sub(p, 'A', '/alfred-code:mode:auto-compact on', transcript(), ENVS)), /was created/); });
test('v2 no session file is written or read any more', () => { const p = project(); sub(p, 'A', '/alfred-code:mode:auto-compact on', transcript(), ENVS);
    assert.ok(!sessionFiles(p).some((f) => f.startsWith('AUTO-COMPACT-')));
    const q = project(); fs.mkdirSync(path.join(q.root, '.alfred', 'state', 'sessions'), { recursive: true }); fs.writeFileSync(path.join(q.root, '.alfred', 'state', 'sessions', 'AUTO-COMPACT-A'), 'on\n');
    assert.strictEqual(line(sub(q, 'A', '/alfred-code:mode:auto-compact', transcript())), '[mode] auto-compact is OFF'); });
test('v2 a seat\'s prompt and a harness prompt write nothing', () => { const p = project(); sub(p, 'A', '/alfred-code:mode:auto-run on', transcript(), {}, { agent_id: 'seat-1' });
    assert.ok(!fs.existsSync(modePath(p))); });
// Task 10's final review, finding 2: off returned on a refused save before it deleted the run's stamp and marker, so in a
// checkout whose settings file git tracks, holds broken JSON or cannot be written, the only off command ended nothing.
test('auto-run off ends a live run even when the mode file cannot be saved: the stamp and the marker go, the file is unchanged', { skip: !GIT }, () =>
{
    for (const make of [() => trackedModeProject({ MY_KEY: 'mine' }), () => { const p = project(); putModeIn(path.join(p.root, '.claude'), {}); fs.writeFileSync(modePath(p), '{ broken'); return p; }])
    {
        const p = make();
        const t = transcript();
        autoStamp(p, 'off1');
        openRun(p, 'off1');
        const before = rawMode(p);
        const r = sub(p, 'off1', `${AUTO_CMD} off`, t);
        assert.match(line(r), /^\[mode\] auto-run could not be saved: .+ - this session's run is ended, the file is unchanged$/, line(r));
        assert.ok(!fs.existsSync(p.gate), 'the stamp is gone');
        assert.ok(!fs.existsSync(marker(p, 'off1')), 'the run marker is gone');
        assert.strictEqual(rawMode(p), before, 'no byte of the file changed');
    }
});

// ---------------------------------------------------------------------------------------------
// the series rule: one ask covers a listed series of outward acts
// ---------------------------------------------------------------------------------------------
const SERIES = 'When the run holds a series of outward acts of one kind (N publishes, N ticket comments), put ONE ask before the first, its question naming them \'outward acts\' and listing each act by its target and kind (the page or ticket, and create / update / comment / upload), its recommended option the whole series as listed. The user\'s pick is the approval a plan or project rule asks for each listed act: each then runs without another ask, its body shown in chat with its dry run before it goes out and read back after; an act on another target or of another kind asks again. A project rule that says each write needs its OWN ask outranks the pick: then ask per act, as before.';
const folded = (text: string) => text.replace(/\s+/g, ' ');
const readRepo = (...parts: string[]) => fs.readFileSync(path.join(import.meta.dirname, '..', ...parts), 'utf8');

test('auto-run contract: one ask covers a listed series of outward acts', () =>
{
    const p = project();
    const t = transcript();
    autoOn(p, 'sr1', t);
    const said = contextOf(expand(p, 'sr1', '/loop-quality src/', t));
    assert.ok(said.includes(SERIES), 'clause (1) carries the series sentence');
    assert.ok(said.includes('never push, merge, deploy or send anything out, unless the user\'s own pick in this run approved that exact act (the series rule in (1))'), 'clause (3) names the pick');
});

test('auto-continue hold names an unapproved outward act and leaves it for the close', () =>
{
    const p = project();
    const t = transcript();
    autoStamp(p, 'sr2');
    openRun(p, 'sr2');
    const held = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'sr2', cwd: p.root, transcript_path: t,
        last_assistant_message: 'Stage 2 of 4 is done; stage 3 starts next.' }, { CLAUDE_PROJECT_DIR: p.root });
    assert.strictEqual(held.status, 2);
    assert.ok(folded(held.stderr).includes('an outward act (push, publish, post, send) they have not approved, whether its ask is open or was answered in words - leave it undone and list it under \'Left for you\' in the close (for a series, one line covering the rest of it), go on with the steps that do not depend on it, and never restate it in prose.'), held.stderr);
});

test('mode-auto-run skill and the mode command carry the series rule', () =>
{
    const skill = folded(readRepo('stack', 'skills', 'mode-auto-run', 'SKILL.md'));
    assert.ok(skill.includes(SERIES), 'the skill carries the series sentence');
    assert.ok(skill.includes('Never push, merge, deploy, publish, open a PR or pay unless the user\'s own pick in this run approved that exact act - each other one goes under `Left for you:`'));
    const command = folded(readRepo('setup-plugin', 'commands', 'mode', 'auto-run.md'));
    assert.ok(command.includes('nothing goes outward unless the user\'s own pick approved that act'));
    assert.ok(command.includes(SERIES), 'the command carries the series sentence');
});

// 'UTF-8', 'SHA-256', 'ISO-8601', 'RFC-9110' and 'X-1' are no ticket keys: the key shape needs two letters and no encoding
// or standard name. `\bcomment\s+on\b` holds an ask with or without a key, so the key's effect shows through the target
// word: 'Update PROJ-12 (Recommended)' is outward only because the key reads as 'ticket'.
test('auto-mode asks: UTF-8, SHA-256, ISO-8601, RFC-9110 and X-1 are no ticket keys, ABC-12 and AB2-7 are', () =>
{
    const p = project();
    autoStamp(p, 'key1');
    for (const token of ['UTF-8', 'SHA-256', 'ISO-8601', 'RFC-9110', 'X-1'])
        assert.ok(answered(ask(p, 'key1', [q('Next?', [`Update the ${token} handling in the parser (Recommended)`, 'Not now'])])), `answered, no key: ${token}`);
    for (const key of ['ABC-12', 'AB2-7'])
        assert.strictEqual(answered(ask(p, 'key1', [q('Next?', [`Update ${key} (Recommended)`, 'Not now'])])), null, `waits, a key: ${key}`);
    assert.strictEqual(answered(ask(p, 'key1', [q('Next?', ['Comment on ABC-12 (Recommended)', 'Not now'])])), null, 'waits: Comment on ABC-12');
});

test('pluginWalkOf: the newest typed slash command decides; a compaction, a meta row and a harness row never open a walk', () =>
{
    assert.strictEqual(pluginWalkOf([]), null, 'no row decides');
    assert.strictEqual(pluginWalkOf([walkCommand('validate')]), 'validate');
    assert.strictEqual(pluginWalkOf([walkRow('/alfred-code:configure skills')]), 'configure', 'the typed spelling');
    assert.strictEqual(pluginWalkOf([walkRow('/alfred-code:updates')]), '', 'a longer name is another command');
    assert.strictEqual(pluginWalkOf([walkCommand('init'), { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'summary' } }]), '', 'a compaction ends it');
    assert.ok(!pluginWalkOf([{ ...walkCommand('init'), isMeta: true }]), 'a meta row');
    assert.ok(!pluginWalkOf([walkRow('<task-notification>/alfred-code:update</task-notification>')]), 'a harness row');
    assert.strictEqual(pluginWalkOf([walkCommand('init'), { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'Apply it' }] } }]), 'init', 'an answer stays inside');
});

// Review fixes (2026-11-20): a compaction keeps a walk its summary names; a built-in command (its stdout row after it) and a
// mode command typed mid-walk do not end it; a reply typed after the walk's close - the assistant's last text, no question -
// ends it, one after an ask, a question or a cut-off tool call stays inside; a seat's row is no typed turn; an image beside
// the text still reads as typed.
test('pluginWalkOf: the walk keeps through a compaction, a built-in command and a mode command, and ends at its close', () =>
{
    const said = (blocks: Row[]) => ({ type: 'assistant', message: { role: 'assistant', content: blocks } });
    const text = (t: string) => said([{ type: 'text', text: t }]);
    const summary = (t: string) => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: t } });
    assert.strictEqual(pluginWalkOf([walkCommand('init'), summary('The user ran /alfred-code:init; the rules layer is done.')]), 'init', 'a summary naming the walk');
    assert.strictEqual(pluginWalkOf([walkCommand('init'), summary('The user fixed a bug.')]), '', 'a summary naming none');
    const builtIn = [walkRow('<command-name>/context</command-name>\n<command-message>context</command-message>'), walkRow('<local-command-stdout>ctx</local-command-stdout>')];
    assert.strictEqual(pluginWalkOf([walkCommand('init'), ...builtIn]), 'init', 'a built-in command with its output row');
    assert.strictEqual(pluginWalkOf([walkCommand('update'), walkRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>')]), 'update', 'a mode command');
    const reply = walkRow([{ type: 'text', text: 'now fix the parser' }]);
    assert.strictEqual(pluginWalkOf([walkCommand('update'), text('Done: both projects are on 3.14.1.'), reply]), '', 'a reply after the close');
    assert.strictEqual(pluginWalkOf([walkCommand('update'), text('Shall I apply it?'), reply]), 'update', 'a reply to a question');
    assert.strictEqual(pluginWalkOf([walkCommand('update'), said([{ type: 'tool_use', id: 'a1', name: 'AskUserQuestion', input: {} }]), reply]), 'update', 'a reply to an ask');
    assert.strictEqual(pluginWalkOf([walkCommand('update'), said([{ type: 'tool_use', id: 'b1', name: 'Bash', input: {} }]), reply]), 'update', 'a reply after a cut-off tool call');
    assert.strictEqual(pluginWalkOf([walkCommand('init'), { ...walkRow('/task-solve x'), isSidechain: true }]), 'init', 'a seat row');
    assert.strictEqual(pluginWalkOf([walkCommand('init'), walkRow([{ type: 'text', text: '/task-solve x' }, { type: 'image', source: {} }])]), '', 'an image beside the typed command');
    assert.ok(!pluginWalkOf([walkRow('alfred-code:update please')]), 'the bare name in prose');
    // the prompt being typed now is judged as a reply: after the close it ends the walk
    const t = path.join(TMP, `walk-${randomUUID()}.jsonl`);
    fs.writeFileSync(t, [walkCommand('update'), text('Done: updated.')].map((r) => JSON.stringify(r)).join('\n') + '\n');
    assert.strictEqual(pluginWalkNow({ transcript_path: t }, 'now fix the parser'), '', 'the typed prompt after the close');
    assert.strictEqual(pluginWalkNow({ transcript_path: t }), 'update', 'an ask with no prompt reads the rows alone');
    // a walk further back than the tail is read from the whole file
    const big = path.join(TMP, `walk-big-${randomUUID()}.jsonl`);
    const filler = JSON.stringify(said([{ type: 'tool_use', id: 'f', name: 'Bash', input: { command: 'x'.repeat(4000) } }]));
    fs.writeFileSync(big, [JSON.stringify(walkCommand('validate')), ...Array(700).fill(filler)].join('\n') + '\n');
    assert.ok(fs.statSync(big).size > 2 * 1024 * 1024);
    assert.strictEqual(pluginWalkNow({ transcript_path: big }), 'validate', 'a walk older than the tail');
});

// Card item 12 (A12, a field session): an ask after a compaction whose summary only MENTIONS /alfred-code:update, a walk that had
// closed hours before, went to the user as a walk ask. The one flow-end rule: the rows before the summary decide.
test('pluginWalkOf: a summary naming a walk that closed before the compaction keeps nothing (A12)', () =>
{
    const said = (blocks: Row[]) => ({ type: 'assistant', message: { role: 'assistant', content: blocks } });
    const text = (t: string) => said([{ type: 'text', text: t }]);
    const summary = (t: string) => ({ type: 'user', isCompactSummary: true, message: { role: 'user', content: t } });
    const closed = [walkCommand('update'), text('Done: both projects are on 3.17.0.'), walkRow([{ type: 'text', text: 'explain the band' }]), text('The band lists the rules a session loaded.')];
    assert.strictEqual(pluginWalkOf([...closed, summary('Earlier the user ran /alfred-code:update, then asked about the band.')]), '', 'a closed walk stays closed past the summary');
    const open = [walkCommand('update'), text('Shall I drop the two skills?'), walkRow([{ type: 'text', text: 'yes' }]), said([{ type: 'tool_use', id: 'b9', name: 'Bash', input: {} }])];
    assert.strictEqual(pluginWalkOf([...open, summary('The user is running /alfred-code:update.')]), 'update', 'a walk open at the compaction stays open');
    const t = path.join(TMP, `walk-a12-${randomUUID()}.jsonl`);
    fs.writeFileSync(t, [...closed, summary('Earlier the user ran /alfred-code:update.'), said([{ type: 'tool_use', id: 'k1', name: 'Bash', input: {} }])].map((r) => JSON.stringify(r)).join('\n') + '\n');
    assert.strictEqual(pluginWalkNow({ transcript_path: t }), '', 'the mid-turn ask after the compaction is no walk ask');
});

// Card item 7 (A7, a field session): the auto-fields hold fired on replies to plain questions long after the solve-task
// run had closed - a run with no plan stamped Completed: never ended. The one flow-end rule ends it at the typed question.
test('auto-mode Stop: a typed question after a solve-task close owes no fields, and a held close names only what it lacks (A7)', () =>
{
    const p = project();
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const said = (t: string, id: string) => ({ type: 'assistant', entrypoint: 'cli', message: { id, role: 'assistant', content: [{ type: 'text', text: t }] } });
    const t = transcript([typed('<command-name>/task-solve</command-name>'), said('Result: the parser fix is in. Progress: 3 of 3. Leftovers: none.', 'c1'), typed('What are know lmits?')]);
    autoStamp(p, 'a7');
    const stop = (sid: string, tp: string, msg: string) => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: tp,
        last_assistant_message: msg, background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root });
    const answer = stop('a7', t, 'Done - the known limits are listed above and verified against the code.');
    assert.strictEqual(answer.status, 0, `no fields owed past the close: ${answer.stderr}`);
    autoStamp(p, 'a7b');
    const open = transcript([typed('<command-name>/task-solve</command-name>')]);
    const held = stop('a7b', open, 'Result: the parser fix is built and verified.');
    assert.strictEqual(held.status, 2, 'the run\'s own close still owes its fields');
    assert.match(held.stderr, /missing: `Progress:`, `Leftovers:`/);
});


// W2.2 (field-fixes): the AUTO-waiver fields hold needs a solve-task step since the newest prompt the user typed. An open
// cycle whose typed non-question prompt got a reply of reads alone owes no Result / Progress / Leftovers; one step
// (a flow Skill call, a plan write, a seat dispatch) after that prompt keeps the hold.
const w22Rows = (steps: Row[]): Row[] =>
{
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
    return [typed('<command-name>/task-solve</command-name>'), call('w0', 'Skill', { skill: 'task-design' }), result('w0'),
        typed('Rename the wiki page title.'), call('w1', 'Bash', { command: 'ls docs' }), result('w1'), ...steps];
};
const w22Stop = (sid: string, rowsIn: Row[], extra: Row = {}) =>
{
    const p = project();
    const t = transcript(rowsIn);
    autoStamp(p, sid);
    const r = run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t,
        last_assistant_message: 'The page title is renamed and verified.', background_tasks: [], ...extra }, { CLAUDE_PROJECT_DIR: p.root });
    return { p, r };
};
test('auto-mode Stop: W2.2: an open cycle, a typed non-question prompt, a done reply with a Bash read and no step - passes', () =>
{
    const { p, r } = w22Stop('w22a', w22Rows([]));
    assert.strictEqual(r.status, 0, `no step since the typed prompt, no fields owed: ${r.stderr}`);
    assert.ok(!rows(p, 'w22a').some((x) => x.detail && x.detail.branch === 'auto-fields'), 'no auto-fields row');
});

test('auto-mode Stop: W2.2: the same with a flow step after the typed prompt - held', () =>
{
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const { p, r } = w22Stop('w22b', w22Rows([call('w2', 'Skill', { skill: 'task-verify-code' })]));
    assert.strictEqual(r.status, 2, 'a step ran since the typed prompt: the fields are owed');
    assert.ok(rows(p, 'w22b').some((x) => x.detail && x.detail.branch === 'auto-fields'), 'an auto-fields row');
});

test('auto-mode Stop: W2.2: a plan write or a seat dispatch after the typed prompt holds; the run\'s own first prompt with no step still holds', () =>
{
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const plan = w22Stop('w22c', w22Rows([call('w3', 'Edit', { file_path: path.join(TMP, '.alfred', 'docs', 'work', 'plans', 'x.md'), old_string: 'a', new_string: 'b' })]));
    assert.strictEqual(plan.r.status, 2, 'a plan write counts as a step');
    const seat = w22Stop('w22d', w22Rows([call('w4', 'Agent', { subagent_type: 'general-purpose', prompt: 'x' })]));
    assert.strictEqual(seat.r.status, 2, 'a seat dispatch counts as a step');
    // the prompt that started the run is no later prompt: the C02 case, with no step at all, keeps today's verdict
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const first = w22Stop('w22e', [typed('<command-name>/task-solve</command-name>')]);
    assert.strictEqual(first.r.status, 2, 'no typed prompt after the run started: today\'s verdict');
});

test('auto-mode Stop: W2.2: a prose edit or a shell write after the typed prompt is work - the waived close is held', () =>
{
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
    const prose = w22Stop('w22g', w22Rows([call('w5', 'Edit', { file_path: 'stack/rules/x.md', old_string: 'a', new_string: 'b' }), result('w5')]));
    assert.strictEqual(prose.r.status, 2, 'a prose edit is work: the fields are owed');
    assert.ok(rows(prose.p, 'w22g').some((x) => x.detail && x.detail.branch === 'auto-fields'), 'an auto-fields row');
    const shell = w22Stop('w22h', w22Rows([call('w6', 'Bash', { command: "sed -i '' 's/a/b/' src/index.ts && git commit -am x" }), result('w6')]));
    assert.strictEqual(shell.r.status, 2, 'a shell write is work: the fields are owed');
    // control: reads alone after the typed prompt still pass (the W2.2 aim)
    assert.strictEqual(w22Stop('w22i', w22Rows([call('w7', 'Read', { file_path: 'a.js' }), result('w7')])).r.status, 0, 'a Read is no work');
});

test('auto-mode Stop: W2.2: work, a not-done reply, a task notification, then reads and a done close - held; reads only then a notification - passes', () =>
{
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
    const said = (id: string, text: string) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'text', text }] } });
    const notice = [typed('<task-notification>\n<status>completed</status>\n</task-notification>'), call('n1', 'Read', { file_path: 'a.js' }), result('n1')];
    const prose = w22Stop('w22m', w22Rows([call('n0', 'Edit', { file_path: 'stack/rules/x.md', old_string: 'a', new_string: 'b' }), result('n0'), said('n0t', 'Waiting on the background run.'), ...notice]));
    assert.strictEqual(prose.r.status, 2, 'a prose edit, then a notification turn of reads: the fields are owed');
    const shell = w22Stop('w22n', w22Rows([call('n2', 'Bash', { command: "sed -i '' 's/a/b/' src/index.ts" }), result('n2'), said('n2t', 'Waiting on the background run.'), ...notice]));
    assert.strictEqual(shell.r.status, 2, 'a shell write, then a notification turn of reads: the fields are owed');
    const reads = w22Stop('w22o', w22Rows([call('n3', 'Read', { file_path: 'b.js' }), result('n3'), said('n3t', 'Waiting on the background run.'), ...notice]));
    assert.strictEqual(reads.r.status, 0, 'reads only, then a notification: no fields owed');
});

test('auto-mode Stop: W2.2: a bash line, an interrupt note and a Stop-hook feedback row are no typed prompt - a step before them still holds', () =>
{
    const typed = (c: unknown) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: c } });
    const call = (id: string, name: string, input: Row) => ({ type: 'assistant', entrypoint: 'cli', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string) => ({ type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
    const step = [call('w8', 'Skill', { skill: 'task-verify-code' }), result('w8')];
    const cases: Array<[string, string]> = [['w22j', '<bash-input>ls</bash-input>'], ['w22k', '[Request interrupted by user]'], ['w22l', 'Stop hook feedback:\nthree fields owed']];
    for (const [sid, text] of cases) {
        const { r } = w22Stop(sid, w22Rows([...step, typed(text)]));
        assert.strictEqual(r.status, 2, `${text.slice(0, 20)}: the step ran since the real typed prompt`);
    }
});

test('auto-mode Stop: W2.2: a v12 flow-state cache is read again whole, and the cache is rewritten as v13', () =>
{
    const p = project();
    const t = transcript(w22Rows([]));
    const logDir = fs.mkdtempSync(path.join(TMP, 'log-'));
    autoStamp(p, 'w22f');
    const stop = () => run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: 'w22f', cwd: p.root, transcript_path: t,
        last_assistant_message: 'The page title is renamed and verified.', background_tasks: [] }, { CLAUDE_PROJECT_DIR: p.root, ALFRED_CODE_HOOK_LOG_DIR: logDir });
    assert.strictEqual(stop().status, 0, 'first read');
    const cache = fs.readdirSync(logDir).filter((f) => f.startsWith('guard-stop-flow-'));
    assert.strictEqual(cache.length, 1, 'one flow-state cache');
    const file = path.join(logDir, cache[0] as string);
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(kept.v, 13, 'the cache carries the new version');
    // an older cache: v12, no typedAt, read up to the end of the file - the version check discards it
    const { typedAt: _gone, ...old } = kept;
    fs.writeFileSync(file, JSON.stringify({ ...old, v: 12 }));
    assert.strictEqual(stop().status, 0, 'the v12 cache is read again whole: the same verdict, no throw');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).v, 13, 'and rewritten as v13');
    // a v13 cache that lost its typedAt holds (fail closed), whatever the transcript shows
    const noField = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete noField.typedAt;
    fs.writeFileSync(file, JSON.stringify(noField));
    assert.strictEqual(stop().status, 2, 'no typedAt on record: the hold stays');
    fs.writeFileSync(file, JSON.stringify({ ...noField, typedAt: 1e12 }));
    assert.strictEqual(stop().status, 2, 'a typedAt past the end of the file: the hold stays');
    fs.writeFileSync(file, '{ not json');
    assert.strictEqual(stop().status, 0, 'a garbage cache is read again whole too');
});


// A command only the user can run, handed to them, is a wait the run cannot end itself: under a run marker it passes with an
// auto-wait row, since the hold's 'put the ask' meets the user-step check's denial (review 2026-12-07).
test('auto-mode Stop: a close handing the user a command for their own terminal passes under a run marker', () =>
{
    const t = transcript();
    // one project per session: the AUTO stamp names one session
    const p = project();
    const q = project();
    const stop = (text: string, sid: string) => { const at = sid === 'uw1' ? p : q; return run('guard-stop-contract.js', { hook_event_name: 'Stop', session_id: sid, cwd: at.root, transcript_path: t,
        last_assistant_message: text }, { CLAUDE_PROJECT_DIR: at.root }); };
    autoStamp(p, 'uw1');
    openRun(p, 'uw1');
    autoStamp(q, 'uw2');
    openRun(q, 'uw2');
    const handoff = 'Stage 2 of 4 is done.\n\nPlease run this in your own terminal, because it asks for your password:\n\n```bash\nnpm run user:add -- me\n```\n\nThen say \'done\', and I run stage 3.';
    assert.strictEqual(stop(handoff, 'uw1').status, 0, 'the hand-off passes');
    assert.ok(rows(p, 'uw1').some((r) => r.kind === 'auto-wait'), 'with an auto-wait row');
    assert.strictEqual(stop('Stage 2 of 4 is done; stage 3 starts next.', 'uw2').status, 2, 'control: an idle close is still sent back');
});

// A message that says auto-run is on, with no command, switches nothing: the hook says so where it is off.
test('auto-run said in words: one line where the mode is off, none for a question or under a live run', () =>
{
    const said = /^auto-run is OFF: a message turns nothing on/;
    const p = project();
    const t = transcript();
    for (const words of ['I enabled auto run, stop asking me questions', "I've turned on auto-run", 'i turned on the autorun', 'I\u2019ve turned on auto run.',
        'I switched on auto run for you', 'I enabled auto run for this session!', 'I enabled auto run now', 'I enabled auto run so you can fix the test', 'I enabled auto run so, fix it', 'I enabled auto run and I am going away', 'I enabled auto run - fix the test', 'I enabled auto run\nfix the test'])
        assert.match(modeLine(p, 'w1', words, t), said, words);
    assert.match(modeLine(p, 'w1', 'I enabled auto run', t), /say in one line that \/alfred-code:mode:auto-run on typed on its own line turns it on, or \/mode-auto-run <request> for one request/);
    assert.ok(!fs.existsSync(p.gate), 'and nothing is switched on');
    for (const words of ['have I enabled auto run?', 'why is auto run on', 'the docs say: I enabled auto run', 'I enabled auto-compact',
        'I enabled auto run in the other project', 'I enabled auto run yesterday', 'I enabled auto run for the docker service', 'I enabled auto run for this session yesterday', 'I enabled auto-runner', 'I enabled auto run so the docker service restarts'])
        assert.strictEqual(modeLine(p, 'w2', words, t), '', words);
    autoStamp(p, 'w3');
    assert.doesNotMatch(modeLine(p, 'w3', 'I enabled auto run', t), said);
});
