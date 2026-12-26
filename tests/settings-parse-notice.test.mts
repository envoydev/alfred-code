// Behavior tests for stack/hooks/communication-reminder-settings.mts: the prompt hook names a settings file that stopped
// parsing mid-session, once per change, by line and column only - never the parser's text, which can hold raw file text.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { settingsParseNotes } from '../stack/hooks/communication-reminder-settings.mts';
isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'communication-reminder.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-parse-'));
let n = 0;
// A fresh project root with .claude/, plus its own state dir.
function fixture(files: Record<string, string | Buffer>): { root: string; state: string } {
    const dir = fs.mkdtempSync(path.join(TMP, `c${n++}-`));
    const root = path.join(dir, 'proj');
    const state = path.join(dir, 'state');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.mkdirSync(state);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, '.claude', name), text);
    return { root, state };
}
const BROKEN = '{\n  "a": 1\n  "b": 2\n}';

test('a broken file adds the line with its line and column', () => {
    const { root, state } = fixture({ 'settings.json': BROKEN });
    const notes = settingsParseNotes(root, state);
    assert.strictEqual(notes.length, 1);
    assert.ok(String(notes[0]).startsWith('!! .claude/settings.json does not parse (line 3, column 3): '), notes[0]);
    assert.ok(String(notes[0]).endsWith('Fix the file now.'));
    assert.ok(String(notes[0]).includes('Settings Error'));
});

// Audit 2026-12-25 B11-3: the parser names no position for an unexpected token, and the notice gave the last line of the file.
test('a lost quote, a comma too many and a comment are named at their own line', () => {
    const at = (text: string) => {
        const { root, state } = fixture({ 'settings.json': text });
        return /\(line \d+, column \d+\)/.exec(String(settingsParseNotes(root, state)[0]))?.[0];
    };
    const rest = '  "b": 1,\n  "c": 2,\n  "d": 3\n}\n';
    assert.strictEqual(at(`{\n  "a": foo,\n${rest}`), '(line 2, column 8)');
    assert.strictEqual(at(`{\n  "a": 'x',\n${rest}`), '(line 2, column 8)');
    assert.strictEqual(at(`{\n  "a": [1, 2,],\n${rest}`), '(line 2, column 14)');
    assert.strictEqual(at(`// note\n{\n${rest}`), '(line 1, column 1)');
    assert.strictEqual(at('{\n  "a": 1,\n  "b": 2,\n}\n'), '(line 4, column 1)');
    assert.strictEqual(at('{\n  "a": 1'), '(line 2, column 9)');
});

test('an env value that lost its quotes leaks nothing', () => {
    const { root, state } = fixture({ 'settings.json': '{"env":{"TOKEN":sk-abcdef1}}' });
    const notes = settingsParseNotes(root, state);
    assert.strictEqual(notes.length, 1);
    assert.ok(!String(notes[0]).includes('sk-'), notes[0]);
    assert.ok(!String(notes[0]).includes('abcdef'), notes[0]);
    assert.ok(!String(notes[0]).includes('TOKEN'), notes[0]);
});

test('the next prompt with the same file adds nothing', () => {
    const { root, state } = fixture({ 'settings.json': BROKEN });
    assert.strictEqual(settingsParseNotes(root, state).length, 1);
    assert.deepStrictEqual(settingsParseNotes(root, state), []);
});

test('the file edited and still broken adds it again', () => {
    const { root, state } = fixture({ 'settings.json': BROKEN });
    assert.strictEqual(settingsParseNotes(root, state).length, 1);
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), BROKEN + '\n\n');
    assert.strictEqual(settingsParseNotes(root, state).length, 1);
});

test('a valid file, a missing file add nothing', () => {
    const { root, state } = fixture({ 'settings.json': '{"a":1}' });
    assert.deepStrictEqual(settingsParseNotes(root, state), []);
    const none = fixture({});
    assert.deepStrictEqual(settingsParseNotes(none.root, none.state), []);
});

test('a // comment is broken', () => {
    const { root, state } = fixture({ 'settings.local.json': '{\n  // note\n  "a": 1\n}' });
    const notes = settingsParseNotes(root, state);
    assert.strictEqual(notes.length, 1);
    assert.ok(String(notes[0]).includes('.claude/settings.local.json does not parse'), notes[0]);
});

test('a BOM-led valid file adds nothing', () => {
    const { root, state } = fixture({ 'settings.json': String.fromCharCode(0xfeff) + '{"a":1}\r\n' });
    assert.deepStrictEqual(settingsParseNotes(root, state), []);
});

test('both files broken add two lines', () => {
    const { root, state } = fixture({ 'settings.json': BROKEN, 'settings.local.json': BROKEN });
    const notes = settingsParseNotes(root, state);
    assert.strictEqual(notes.length, 2);
    assert.ok(String(notes[0]).includes('.claude/settings.json '));
    assert.ok(String(notes[1]).includes('.claude/settings.local.json '));
});

test('a throw reading the file adds nothing', () => {
    const { root, state } = fixture({});
    fs.mkdirSync(path.join(root, '.claude', 'settings.json'));
    assert.deepStrictEqual(settingsParseNotes(root, state), []);
});

test('an unwritable state dir still reports and never throws', () => {
    const { root } = fixture({ 'settings.json': BROKEN });
    assert.strictEqual(settingsParseNotes(root, path.join(TMP, 'no', 'such', 'dir', 'x')).length, 1);
});

test('the prompt hook carries the line', () => {
    const { root } = fixture({ 'settings.json': BROKEN });
    const r = spawnSync(process.execPath, [HOOK], {
        input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'what changed?', session_id: 'spn-1' }),
        encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    assert.strictEqual(r.status, 0, r.stderr);
    const ctx: string = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes('does not parse'), ctx);
    assert.ok(ctx.includes('(line 3, column 3)'), ctx);
});
