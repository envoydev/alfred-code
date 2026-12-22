// Under a live auto-run stamp the prose-ask and done-close holds reach an away user too (the user's ruling, 2026-12-21): the hold asks no person, it tells
// the model to decide or park. A printed run close and a read-only answer to a typed question stay unheld. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOOK, TMP, live, project, rowsOf, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { transcript as fixtureTranscript } from './auto-run-fixture.mts';
import { proseAskMatch } from '../stack/hooks/guard-stop-contract-runs.mts';

const MAY_I = 'The report folder sits outside the project. May I read it? If yes, type go.';
const DONE_REPLY = 'Step 3 is done. The next step is the docs pass.';
const DONE_AUTO = 'Auto-run is on: decide the next action and do it in this turn. An act that waits for the user (a commit or push their rules reserve, an outward act) goes under \'Left for you\' in the close - never into an ask.';
const PROSE_AUTO = 'Auto-run is on: this turn ends on a question. Decide it and go on with the work, or leave the act that needs the user\'s word undone and list it under \'Left for you\' in the close - never put it as an ask.';
const AWAY_OFF = { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:away-hold' };

// Every row reads as typed 20 minutes ago: the user is away.
function typedLongAgo(extra: Row[] = []): string
{
    const t = fixtureTranscript(TMP, extra);
    const at = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const rows = fs.readFileSync(t, 'utf8').trim().split('\n').map((l) => ({ ...(JSON.parse(l) as Row), timestamp: at }));
    fs.writeFileSync(t, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return t;
}

function stop(p: Project, sid: string, t: string, reply: string, env: NodeJS.ProcessEnv = {}, extra: Row = {}): { stderr: string; status: number | null }
{
    return spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply, ...extra }),
        env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root, ...env } });
}

const rows = (p: Project, sid: string): Row[] => rowsOf(p, sid) as unknown as Row[];
const unattendedRows = (p: Project, sid: string): Row[] => rows(p, sid).filter((x) => x.mode === 'unattended');

function assertLogged(p: Project, sid: string, r: { stderr: string; status: number | null }, kind: string): void
{
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(unattendedRows(p, sid).map((x) => x.kind), [kind]);
}

test('a may-I close under auto-run, user away, is held with the auto text', () =>
{
    const p = live('away-may');
    const r = stop(p, 'away-may', typedLongAgo(), MAY_I);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), PROSE_AUTO);
    assert.strictEqual(rows(p, 'away-may').filter((x) => x.verdict !== 'allow' && /prose-ask/.test(JSON.stringify(x))).length, 1, JSON.stringify(rows(p, 'away-may')));
    assert.strictEqual(unattendedRows(p, 'away-may').length, 0, 'held, so not logged as passed');
});

test('a done close under auto-run, user away, is held with the auto text', () =>
{
    const p = live('away-done');
    const r = stop(p, 'away-done', typedLongAgo(), DONE_REPLY);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.strictEqual(r.stderr.trim(), DONE_AUTO);
});

test('the away hold fires once per cycle', () =>
{
    for (const [sid, reply] of [['away-once-may', MAY_I], ['away-once-done', DONE_REPLY]] as const)
    {
        const p = live(sid);
        const t = typedLongAgo();
        assert.strictEqual(stop(p, sid, t, reply).status, 2, sid);
        const second = stop(p, sid, t, reply, {}, { stop_hook_active: true });
        assert.strictEqual(second.status, 0, second.stderr);
    }
});

// Where the once-per-cycle mark cannot be written, the continuation stands down: never a hold that loops.
test('an unwritable temp folder never loops the away hold', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const p = live('away-ro');
    const sealed = fs.mkdtempSync(path.join(TMP, 'ro-'));
    fs.chmodSync(sealed, 0o500);
    try
    {
        const t = typedLongAgo();
        assert.strictEqual(stop(p, 'away-ro', t, MAY_I, { TMPDIR: sealed }).status, 2);
        const second = stop(p, 'away-ro', t, MAY_I, { TMPDIR: sealed }, { stop_hook_active: true });
        assert.strictEqual(second.status, 0, second.stderr);
    }
    finally { fs.chmodSync(sealed, 0o700); }
});

test('the away-hold part off logs and passes', () =>
{
    const p = live('away-off');
    assertLogged(p, 'away-off', stop(p, 'away-off', typedLongAgo(), MAY_I, AWAY_OFF), 'prose-ask');
});

test('without auto-run an away print-mode close is logged, not held', () =>
{
    const p = project();
    assertLogged(p, 'away-print', stop(p, 'away-print', typedLongAgo(), MAY_I, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), 'prose-ask');
});

// The auto-run skill's close lists what waits for the user: holding it again would only keep an away run going.
test('a printed run close is logged, not held', () =>
{
    const closes: [string, string, string][] = [
        ['away-close-done', 'Done: step 3 is finished. The branch is not pushed.\nLeft for you: push develop.', 'done-close'],
        ['away-close-result', 'Result: done, not pushed.\nLeftovers: may I push develop? If yes, type go.', 'prose-ask'],
    ];
    for (const [sid, reply, kind] of closes)
    {
        const p = live(sid);
        assertLogged(p, sid, stop(p, sid, typedLongAgo(), reply), kind);
    }
});

test('a run close short of its progress total is still held', () =>
{
    const p = live('away-short');
    const r = stop(p, 'away-short', typedLongAgo(), 'Progress: 2 of 5 steps\nDone: step 2.\nLeft for you: nothing. The next step is task 3.');
    assert.strictEqual(r.status, 2, r.stderr);
});

// A question gets an answer, not the work: 'decide it and go on' would start work nobody asked for.
test('a read-only answer to a typed question is logged, not held', () =>
{
    const p = live('away-q');
    const t = typedLongAgo([typedRow('why does the lint step fail?'), { type: 'assistant', entrypoint: 'cli', message: { id: 'mq', role: 'assistant', content: [{ type: 'text', text: 'It fails.' }] } }]);
    assertLogged(p, 'away-q', stop(p, 'away-q', t, 'The lint step reads tracked files only. Want me to stage the new file?'), 'prose-ask');
});

test('an attended may-I close is held with the ask text', () =>
{
    const p = project();
    const r = stop(p, 'away-att', typedAgo(), MAY_I);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes('Re-emit the pending decision as ONE AskUserQuestion call'), r.stderr);
});

test('if-yes-type-go alone is a prose ask', () =>
{
    assert.notStrictEqual(proseAskMatch('Ready. If yes, type go.'), null);
    assert.notStrictEqual(proseAskMatch('If so, reply \'ok\' and the rest follows.'), null);
    assert.strictEqual(proseAskMatch('The CLI asked me to type go and I did.'), null);
    assert.strictEqual(proseAskMatch('Mayan dates parse now.'), null);
});

test('a may-I question is a prose ask', () =>
{
    assert.notStrictEqual(proseAskMatch('May I read the v2.1 notes?'), null);
    assert.notStrictEqual(proseAskMatch('It\'s outside the project. May I read it?'), null);
    assert.notStrictEqual(proseAskMatch('The \'report\' folder is outside. May I read it?'), null);
});

test('a quoted or reported may-I is no prose ask', () =>
{
    for (const text of [
        'The installer prints \'May I overwrite the file?\' and stops.',
        'The log line read "Ready. May I continue?" before the crash.',
        'The reviewer asked: may I see the log? I sent it.',
    ]) assert.strictEqual(proseAskMatch(text), null, text);
});

test('a quoted or reported if-yes-type-go is no prose ask', () =>
{
    for (const text of [
        'The installer printed \'Ready. If yes, type go.\' and stopped.',
        'The prompt says: if yes, type go. I typed it.',
    ]) assert.strictEqual(proseAskMatch(text), null, text);
});
