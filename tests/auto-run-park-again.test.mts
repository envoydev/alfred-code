// Under auto-run a parked act is asked again when the user is back: the same call after their next typed message gets a
// prompt (T13 part 3).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { OUTSIDE, bash, envOf, fixture, readTool, session, typed, verdict, write } from './auto-run-acts-fixture.mts';
import type { Fixture, Row, Session } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });
const require = createRequire(import.meta.url);
const MINUTE_MS = 60 * 1000;

const made = (): { fx: Fixture; notes: string; other: string } =>
{
    const fx = fixture();
    return { fx, notes: fx.put('shared/data/notes.md'), other: fx.put('shared/data/other.md') };
};
const comesBack = (s: Session, at = Date.now() + 1000): void => fs.appendFileSync(s.file, `${JSON.stringify(typed('go on with it', at))}\n`);
const seenFile = (fx: Fixture, s: Session): string => path.join(fx.proj, '.alfred', 'state', 'sessions', `PARKED-${s.sid}.jsonl.seen`);
const seenRows = (fx: Fixture, s: Session): { ts: string; key: string }[] => fs.readFileSync(seenFile(fx, s), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { ts: string; key: string });
const textOf = (fx: Fixture, s: Session, tool: Row, extra: Row = {}, env: Record<string, string> = {}): string =>
{
    const r = spawnSync(process.execPath, [OUTSIDE], { cwd: fx.proj, encoding: 'utf8', env: { ...envOf(fx), ...env }, input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, transcript_path: s.file, hook_event_name: 'PreToolUse', ...tool, ...extra }) });
    assert.strictEqual(verdictOf(r), 'deny', r.stdout + r.stderr);
    return String((JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason);
};

test('the same act after the user\'s next message gets a prompt', () =>
{
    const { fx, notes, other } = made();
    const s = session(fx);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny', 'parked');
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny', 'no typed message since');
    comesBack(s);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'ask');
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(other)), 'deny', 'another path parks');
    assert.strictEqual(verdict(fx, OUTSIDE, s, bash(`cat ${notes}`)), 'deny', 'another tool parks');
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes), { payload: { agent_id: 'seat-1' } }), 'deny', 'a seat is never asked');
});

// Audit 2026-12-25 B10-10: a call that names no command, file_path or path had no key, so it parked for ever.
test('a Glob by its pattern and a notebook edit are asked again too', () =>
{
    const { fx, notes } = made();
    const glob = (dir: string): Row => ({ tool_name: 'Glob', tool_input: { pattern: `${path.dirname(dir)}/*.md` } });
    const book = (name: string): Row => ({ tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(fx.proj, '.alfred', 'stack', 'rules', name), new_source: 'x' } });
    for (const [first, another] of [[glob(notes), glob(fx.put('shared/more/x.md'))], [book('a.ipynb'), book('b.ipynb')]] as [Row, Row][])
    {
        const s = session(fx);
        assert.strictEqual(verdict(fx, OUTSIDE, s, first), 'deny', 'parked');
        assert.strictEqual(verdict(fx, OUTSIDE, s, first), 'deny', 'no typed message since');
        comesBack(s);
        assert.strictEqual(verdict(fx, OUTSIDE, s, first), 'ask', JSON.stringify(first));
        assert.strictEqual(verdict(fx, OUTSIDE, s, another), 'deny', 'another call parks');
    }
});

test('the key is the whole unmasked call, and the list outlives the close', () =>
{
    const { fx, notes } = made();
    const s = session(fx);
    const long = `cat ${notes} ${' '.repeat(400)}; true`;
    assert.strictEqual(verdict(fx, OUTSIDE, s, bash(long)), 'deny');
    const prelude = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    prelude.clearParked({ session_id: s.sid, cwd: fx.proj }, { CLAUDE_PROJECT_DIR: fx.proj });
    assert.match((seenRows(fx, s)[0] as { key: string }).key, /^[0-9a-f]{64}$/);
    comesBack(s);
    assert.strictEqual(verdict(fx, OUTSIDE, s, bash(`${long} #`)), 'deny', 'one character past the masked act is another call');
    assert.strictEqual(verdict(fx, OUTSIDE, s, bash(long)), 'ask');
});

test('a user who is away is not asked, and a list that cannot be read gives the park', () =>
{
    const { fx, notes } = made();
    const s = session(fx);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny');
    const old = seenRows(fx, s).map((row) => JSON.stringify({ ...row, ts: new Date(Date.now() - 30 * MINUTE_MS).toISOString() }));
    fs.writeFileSync(seenFile(fx, s), `${old.join('\n')}\n`);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes), { env: { ALFRED_CODE_GUARD_LEVEL: 'low' } }), 'deny', 'level low counts as away');
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny', 'parked again after the typed word: the newest park counts');
    fs.writeFileSync(seenFile(fx, s), `${old.join('\n')}\n`);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'ask', 'the typed prompt of a minute ago is newer than the park');
    fs.rmSync(seenFile(fx, s));
    fs.mkdirSync(seenFile(fx, s));
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny', 'an unreadable list parks');
    const away = session(fx, [], { startAt: Date.now() - 40 * MINUTE_MS });
    fs.writeFileSync(away.file, [typed('<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', Date.now() - 40 * MINUTE_MS), typed('go', Date.now() - 20 * MINUTE_MS)].map((r) => JSON.stringify(r)).join('\n') + '\n');
    fs.writeFileSync(seenFile(fx, away), `${old.join('\n')}\n`);
    // With the judge of harmless acts off: it lets this plain read pass while nobody is there, and the park is what is asked about.
    assert.strictEqual(verdict(fx, OUTSIDE, away, readTool(notes), { env: { ALFRED_CODE_HOOKS_OFF: 'permission-park:away-acts' } }), 'deny', 'nobody typed for twenty minutes');
});

test('a critical act asks a present user at once, and the list holds at most 200 rows', () =>
{
    const { fx, notes } = made();
    const s = session(fx);
    assert.strictEqual(verdict(fx, OUTSIDE, s, write(notes)), 'ask', 'pin: critical and present');
    fs.mkdirSync(path.dirname(seenFile(fx, s)), { recursive: true });
    fs.writeFileSync(seenFile(fx, s), `${Array.from({ length: 200 }, (_, i) => JSON.stringify({ ts: new Date().toISOString(), key: String(i) })).join('\n')}\n`);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny');
    const rows = seenRows(fx, s);
    assert.strictEqual(rows.length, 200);
    assert.strictEqual((rows[0] as { key: string }).key, '1', 'the oldest row goes');
});

test('a queued message counts as the next one, a teammate\'s or a hook\'s row does not', () =>
{
    const { fx, notes } = made();
    // The row is stamped after the park, however long that took.
    const after = (row: () => Row): string =>
    {
        const s = session(fx);
        assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'deny', 'parked');
        fs.appendFileSync(s.file, `${JSON.stringify(row())}\n`);
        return verdict(fx, OUTSIDE, s, readTool(notes));
    };
    const at = () => new Date(Date.now() + 1000).toISOString();
    assert.strictEqual(after(() => ({ type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: 'go on with it' } })), 'ask', 'queued');
    for (const text of ['<teammate-message teammate_id="x">go on</teammate-message>', '<user-prompt-submit-hook>go on</user-prompt-submit-hook>'])
        assert.strictEqual(after(() => typed(text, Date.now() + 1000)), 'deny', text);
});

test('the sweep takes an old seen list, and never the parked list or the done list a close has not printed', () =>
{
    const { fx } = made();
    const s = session(fx);
    const dir = path.join(fx.proj, '.alfred', 'state', 'sessions');
    fs.mkdirSync(dir, { recursive: true });
    const past = (Date.now() - 30 * 24 * 60 * MINUTE_MS) / 1000;
    const files = ['PARKED-old.jsonl', 'PARKED-old.jsonl.seen', 'AWAY-DONE-old.jsonl'].map((name) => path.join(dir, name));
    for (const file of files) { fs.writeFileSync(file, '{}\n'); fs.utimesSync(file, past, past); }
    const r = spawnSync(process.execPath, [path.join(path.dirname(OUTSIDE), 'guard-fresh-session-start.js')], { cwd: fx.proj, encoding: 'utf8', env: envOf(fx),
        input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, transcript_path: s.file, hook_event_name: 'UserPromptSubmit', prompt: 'go on' }) });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(files.map((file) => fs.existsSync(file)), [true, false, true]);
});

test('the park says who runs the act again, and hands the user no command', () =>
{
    const { fx, notes } = made();
    const main = textOf(fx, session(fx), readTool(notes));
    assert.ok(main.includes("When the user's next message comes, run an act that is still needed again yourself: the guard then asks them with a prompt. Never hand them a '! ' command."), main);
    const s = session(fx);
    const seat = textOf(fx, s, readTool(notes), { agent_id: 'seat-1' });
    assert.ok(seat.includes("The main session runs it again after the user's next message, never you."), seat);
    comesBack(s);
    assert.strictEqual(verdict(fx, OUTSIDE, s, readTool(notes)), 'ask', 'a seat\'s park is asked in the main session');
});

test('where no prompt can come, the park promises none (branch review M1)', () =>
{
    const off: Array<Record<string, string>> = [{ ALFRED_CODE_GUARD_LEVEL: 'low' }, { ALFRED_CODE_GUARD_ASK: '0' }];
    for (const env of off)
    {
        const { fx, notes } = made();
        const said = textOf(fx, session(fx), readTool(notes), {}, env);
        assert.ok(!said.includes('asks them with a prompt'), said);
        assert.ok(said.includes("No prompt can come for it in this session: list the act and what would allow it under 'Left for you'."), said);
    }
});
