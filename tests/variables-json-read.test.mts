// The hooks' reader of `<data root>/variables.json`: PascalCase keys from a fixed table, lists as arrays, other values as
// strings (spec 2026-12-21-variables-json-design.md). One temp dir per test, removed after; an unconverted `.variables`
// still reads through the dotenv reader.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import * as layout from '../stack/hooks/layout.mts';
import { leftoverIn } from '../stack/hooks/layout-variables-json.mts';
import * as variablesPart from '../stack/hooks/layout-variables.mts';
import { HOOK_ENGINES } from '../scripts/install/alfred-code-lists.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

isolateHookSuite();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'variables-json-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ACCT = path.join(TMP, 'acct');
fs.mkdirSync(ACCT, { recursive: true });
const ENV: Record<string, string> = { CLAUDE_CONFIG_DIR: ACCT };
const K = (s: string): string => `ALFRED_CODE_${s}`;

let n = 0;
// A fresh folder with `.alfred/` made; `files` maps a name in it to its text (or bytes).
function dataDir(files: Record<string, string | Buffer> = {}): string
{
    const dir = path.join(TMP, `d${n++}`, '.alfred');
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
}
const jsonAt = (text: string | Buffer): string => path.join(dataDir({ 'variables.json': text }), 'variables.json');
const readJson = (value: unknown) => layout.readVariables(jsonAt(JSON.stringify(value))) as layout.VariablesRead;
// A project folder whose `.alfred` holds `files`, stamped so the loader treats it as a set-up project.
function project(files: Record<string, string | Buffer> = {}, name: string = `p${n++}`): string
{
    const root = path.join(TMP, name);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, '.alfred', file), text);
    return fs.realpathSync.native(root);
}
const load = (root: string, env: Record<string, string> = ENV) => layout.variablesOf(root, { env: { ...env }, layers: 'files' });

test('strings, arrays, a number and a boolean read as text', () =>
{
    const read = readJson({ ScoringRounds: '3', Agents: ['claude', 'cursor'], ScoringFloor: 70, Instrument: false });
    assert.deepStrictEqual(read.values, { [K('SCORING_ROUNDS')]: '3', [K('AGENTS')]: 'claude,cursor', [K('SCORING_FLOOR')]: '70', [K('INSTRUMENT')]: 'false' });
    assert.deepStrictEqual(read.bad, []);
    assert.strictEqual(read.malformed, null);
});

test('an object, a null, a nested array, a line break and a non-string item are bad', () =>
{
    const read = readJson({ Memory: { a: 1 }, History: null, ScoringOutputs: [['x']], DocsVersioning: 'a\nb', Agents: ['claude', 3] });
    assert.deepStrictEqual([...read.bad].sort(), ['Agents', 'DocsVersioning', 'History', 'Memory', 'ScoringOutputs']);
    assert.deepStrictEqual(read.values, {});
});

test('an env-name spelling reads as its key; both spellings - PascalCase wins', () =>
{
    const only = readJson({ ALFRED_CODE_GUARD_LEVEL: 'high' });
    assert.strictEqual(only.values[K('GUARD_LEVEL')], 'high');
    assert.deepStrictEqual(only.envSpelled, [K('GUARD_LEVEL')]);
    const both = readJson({ ALFRED_CODE_GUARD_LEVEL: 'high', GuardLevel: 'low' });
    assert.strictEqual(both.values[K('GUARD_LEVEL')], 'low');
    assert.deepStrictEqual(both.envSpelled, [K('GUARD_LEVEL')], 'the env spelling beside its PascalCase key is still named');
    const reversed = readJson({ GuardLevel: 'low', ALFRED_CODE_GUARD_LEVEL: 'high' });
    assert.strictEqual(reversed.values[K('GUARD_LEVEL')], 'low');
    assert.deepStrictEqual(reversed.envSpelled, [K('GUARD_LEVEL')]);
    const bad = readJson({ GuardLevel: { a: 1 }, ALFRED_CODE_GUARD_LEVEL: 'high' });
    assert.deepStrictEqual([bad.bad, bad.envSpelled, bad.values[K('GUARD_LEVEL')]], [['GuardLevel'], [K('GUARD_LEVEL')], undefined], 'a bad PascalCase value still wins');
});

test('malformed text names the line and column', () =>
{
    const read = layout.readVariables(jsonAt('{\n "a": 1,\n}')) as layout.VariablesRead;
    assert.deepStrictEqual(read.malformed, { line: 3, column: 1 });
    assert.deepStrictEqual(read.values, {});
    assert.deepStrictEqual((layout.readVariables(jsonAt('[1]')) as layout.VariablesRead).malformed, { line: 1, column: 1 });
    assert.deepStrictEqual((layout.readVariables(jsonAt('"x"')) as layout.VariablesRead).malformed, { line: 1, column: 1 });
    assert.notStrictEqual(layout.parseVariablesJson('{').malformed, null);
});

test('a BOM and UTF-16 read', () =>
{
    const text = JSON.stringify({ ScoringRounds: '4', Agents: ['claude'] });
    const plain = layout.readVariables(jsonAt(text)) as layout.VariablesRead;
    const bom = layout.readVariables(jsonAt(`\uFEFF${text}`)) as layout.VariablesRead;
    const utf16 = layout.readVariables(jsonAt(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))) as layout.VariablesRead;
    assert.deepStrictEqual(bom, plain);
    assert.deepStrictEqual(utf16, plain);
    assert.strictEqual(plain.values[K('SCORING_ROUNDS')], '4');
});

test('an empty or whitespace-only file is no values and not malformed', () =>
{
    for (const text of ['', '  \r\n\t\n'])
    {
        const read = layout.readVariables(jsonAt(text)) as layout.VariablesRead;
        assert.deepStrictEqual([read.values, read.bad, read.malformed], [{}, [], null], JSON.stringify(text));
    }
    assert.deepStrictEqual(layout.parseVariablesJson('  '), { data: {}, malformed: null });
});

test('an absent file and a folder are null', () =>
{
    const dir = dataDir();
    assert.strictEqual(layout.readVariables(path.join(dir, 'variables.json')), null, 'absent');
    fs.mkdirSync(path.join(dir, 'variables.json'));
    assert.strictEqual(layout.readVariables(path.join(dir, 'variables.json')), null, 'a folder');
});

test('an unreadable file is null', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const locked = path.join(dataDir({ 'variables.json': '{"History":"3"}' }), 'variables.json');
    fs.chmodSync(locked, 0o000);
    try { assert.strictEqual(layout.readVariables(locked), null); }
    finally { fs.chmodSync(locked, 0o600); }
});

test('jsonPosition reads V8\'s line and column, else counts to its position, else 1:1', () =>
{
    assert.deepStrictEqual(variablesPart.jsonPosition('x', 'Expected a name in JSON at position 1 (line 4 column 7)'), { line: 4, column: 7 });
    assert.deepStrictEqual(variablesPart.jsonPosition('ab\ncd\r\nef', 'Unexpected token in JSON at position 8'), { line: 3, column: 2 });
    assert.deepStrictEqual(variablesPart.jsonPosition('abc', 'Unexpected token in JSON at position 0'), { line: 1, column: 1 });
    assert.deepStrictEqual(variablesPart.jsonPosition('abc', 'something else'), { line: 1, column: 1 });
});

// Task 19 matrix M9: V8's 'Unexpected token' and 'Unexpected end' messages carry no position, so the reader finds the first error itself.
// The real parser's own message is what the file got, so the cases run JSON.parse and name where the reader puts the error.
test('a parse error whose message has no position is located by the reader, never put at 1:1', () =>
{
    const at = (text: string) => layout.parseVariablesJson(text).malformed;
    assert.deepStrictEqual(at('{ "Agents": [ "claude", }'), { line: 1, column: 25 }, 'a stray comma in an array');
    assert.deepStrictEqual(at('{\n  "a": 1,\n  "b": [1,\n}'), { line: 4, column: 1 }, 'a bracket closed with a brace, on line 4');
    assert.deepStrictEqual(at('{"a":'), { line: 1, column: 6 }, 'the end of the text');
    assert.deepStrictEqual(at('{\r\n"a": 1\r\n"b": 2}'), { line: 3, column: 1 }, 'a missing comma, CRLF line ends');
    assert.deepStrictEqual(at('{"a": tru}'), { line: 1, column: 7 }, 'a broken literal');
    assert.deepStrictEqual(at('{"a": 01}'), { line: 1, column: 8 }, 'a number with a leading zero');
    assert.deepStrictEqual(at('{"a": "x\ty"}'), { line: 1, column: 9 }, 'a raw tab in a string');
    assert.deepStrictEqual(at('{"a": 1} x'), { line: 1, column: 10 }, 'text after the object');
    assert.deepStrictEqual(at('[1, 2]'), { line: 1, column: 1 }, 'a non-object root');
    assert.strictEqual(at('{"a": [1, {"b": "\\u00e9\\n"}], "c": -1.5e3}'), null, 'valid text is no error');
    assert.deepStrictEqual(at('{ "a": 1,\n}'), { line: 2, column: 1 }, 'a position V8 gives is kept');
    assert.doesNotThrow(() => at(`{"a": ${'['.repeat(400000)}`), 'a text nested past the stack never throws out of the reader');
});

test('an old .variables reads through the dotenv reader', () =>
{
    const dir = dataDir({ '.variables': `${K('SCORING_ROUNDS')}=5\nnot a pair\n` });
    const read = layout.readVariables(path.join(dir, '.variables')) as layout.VariablesRead;
    assert.deepStrictEqual(read.values, { [K('SCORING_ROUNDS')]: '5' });
    assert.deepStrictEqual(read.bad, [2]);
    assert.deepStrictEqual([read.malformed, read.envSpelled, read.caseOff], [null, [], []]);
});

test('a list key written as a string reads as its text', () =>
{
    assert.strictEqual(readJson({ Agents: 'claude,cursor' }).values[K('AGENTS')], 'claude,cursor');
});

test('a key off the table by case is named in caseOff and never read', () =>
{
    const read = readJson({ agents: 'claude', scoringRounds: '2' });
    assert.deepStrictEqual(read.caseOff, [['agents', 'Agents'], ['scoringRounds', 'ScoringRounds']]);
    assert.deepStrictEqual(read.values, {});
});

test('an env spelling in the wrong case is named in caseOff with the PascalCase key and never read', () =>
{
    const read = readJson({ alfred_code_guard_level: 'high', Alfred_Code_History: '3' });
    assert.deepStrictEqual(read.caseOff, [['alfred_code_guard_level', 'GuardLevel'], ['Alfred_Code_History', 'History']]);
    assert.deepStrictEqual(read.values, {});
    assert.deepStrictEqual(read.envSpelled, []);
});

test('a key the table does not know is kept under its own name', () =>
{
    assert.deepStrictEqual(readJson({ ALFRED_CODE_HOOKS_OFF: 'x', Whatever: 'y' }).values, { ALFRED_CODE_HOOKS_OFF: 'x', Whatever: 'y' });
});

test('variablesFileOf: json, else an existing .variables, else json', () =>
{
    const both = dataDir({ 'variables.json': '{}', '.variables': '' });
    const old = dataDir({ '.variables': '' });
    const none = dataDir();
    assert.strictEqual(path.basename(layout.variablesFileOf(both)), 'variables.json');
    assert.strictEqual(path.basename(layout.variablesFileOf(old)), '.variables');
    assert.strictEqual(path.basename(layout.variablesFileOf(none)), 'variables.json');
    assert.strictEqual(layout.variablesName(old), '.variables');
    assert.strictEqual(layout.variablesName(both), 'variables.json');
    assert.strictEqual(path.dirname(layout.variablesFileOf(none)), none);
});

test('variablesFileOf: a folder named variables.json is no held file - an existing .variables stands', () =>
{
    const dir = dataDir({ '.variables': `${K('HISTORY')}=7\n` });
    fs.mkdirSync(path.join(dir, 'variables.json'));
    assert.strictEqual(path.basename(layout.variablesFileOf(dir)), '.variables');
    assert.deepStrictEqual(heldValues(dir), { [K('HISTORY')]: '7' });
    const lone = dataDir();
    fs.mkdirSync(path.join(lone, 'variables.json'));
    assert.strictEqual(path.basename(layout.variablesFileOf(lone)), 'variables.json');
});

test('the fixture reads whichever file a run left', () =>
{
    const old = dataDir({ '.variables': `${K('HISTORY')}=7\n` });
    assert.strictEqual(path.basename(heldFile(old)), '.variables');
    assert.deepStrictEqual(heldValues(old), { [K('HISTORY')]: '7' });
    assert.deepStrictEqual(heldValues(dataDir()), {});
    assert.deepStrictEqual(heldValues(dataDir({ 'variables.json': '{"History":"8"}' })), { [K('HISTORY')]: '8' });
});

test('the fixture throws on a malformed held file, naming it, so an absent-key assertion cannot pass on garbage', () =>
{
    const bad = dataDir({ 'variables.json': '{ "History": ' });
    assert.throws(() => heldValues(bad), (e: Error) => e.message.includes('variables.json') && /line \d+, column \d+/.test(e.message));
    assert.throws(() => heldValues(dataDir({ 'variables.json': '[1]' })), /malformed/);
    assert.deepStrictEqual(heldValues(dataDir({ 'variables.json': '  \n' })), {}, 'an empty file is no values, not malformed');
});

test('the loader reads the own variables.json; a .variables alone through the fallback; both - json wins and the leftover is named', () =>
{
    const json = load(project({ 'variables.json': '{"ScoringRounds":"6"}' }));
    assert.strictEqual(json.values[K('SCORING_ROUNDS')], '6');
    assert.strictEqual(json.from[K('SCORING_ROUNDS')], 'own');
    assert.ok(!json.notes.some((l) => l.includes('left beside')), 'no leftover note without a .variables');
    const old = load(project({ '.variables': `${K('SCORING_ROUNDS')}=4\n` }));
    assert.strictEqual(old.values[K('SCORING_ROUNDS')], '4');
    const both = load(project({ 'variables.json': '{"ScoringRounds":"6"}', '.variables': `${K('SCORING_ROUNDS')}=4\n` }));
    assert.strictEqual(both.values[K('SCORING_ROUNDS')], '6');
    assert.ok(both.notes.some((l) => l.includes('.variables is left beside variables.json')), both.notes.join('\n'));
});

test('the loader names a case-off key and its spelling', () =>
{
    const got = load(project({ 'variables.json': '{"agents":"claude"}' }));
    assert.strictEqual(got.values[K('AGENTS')], undefined);
    assert.ok(got.notes.some((l) => l.includes('agents') && l.includes('Agents')), got.notes.join('\n'));
});

test('the loader names malformed json, a bad value and an env spelling', () =>
{
    const bad = load(project({ 'variables.json': '{\n "a": 1,\n}' }));
    assert.ok(bad.notes.some((l) => l.includes('variables.json is not valid JSON (line 3, column 1) - not read')), bad.notes.join('\n'));
    const odd = load(project({ 'variables.json': '{"Memory":{"a":1},"ALFRED_CODE_HISTORY":"3"}' }));
    assert.ok(odd.notes.some((l) => l.includes('Memory in variables.json holds a value that is not a string or a list of strings - not read')), odd.notes.join('\n'));
    assert.ok(odd.notes.some((l) => l.includes('ALFRED_CODE_HISTORY') && l.includes('History')), odd.notes.join('\n'));
    assert.strictEqual(odd.values[K('HISTORY')], '3');
});

test('a credential-shaped key and a stray ALFRED_CODE_ key are named even when their value is bad', () =>
{
    const got = load(project({ 'variables.json': '{"ApiKey":{"a":1},"ALFRED_CODE_FOO":null,"Memory":{"a":1}}' }));
    assert.ok(got.notes.some((l) => l.includes('ApiKey in variables.json looks like a credential')), got.notes.join('\n'));
    assert.ok(got.notes.some((l) => l.includes('ALFRED_CODE_FOO in variables.json is not read')), got.notes.join('\n'));
    assert.ok(got.notes.some((l) => l.includes('Memory in variables.json holds a value that is not a string')), got.notes.join('\n'));
    assert.ok(!got.notes.some((l) => l.includes('Memory') && l.includes('credential')), 'a table key is no stray key');
});

// The hook switch-off lives in the settings env, so a HooksOff key in variables.json switches nothing off; the loader names it in any letter case.
test('a HooksOff key is named beside the ALFRED_CODE_HOOKS_OFF note, in any letter case, and switches nothing off', () =>
{
    for (const key of ['HooksOff', 'hooksoff', 'HOOKSOFF', 'hooksOff'])
    {
        const root = project({ 'variables.json': JSON.stringify({ [key]: 'guard-catastrophic-rm', ScoringRounds: '3' }) });
        const got = load(root);
        assert.ok(got.notes.some((l) => l.includes(`${key} in variables.json is not read`) && l.includes('ALFRED_CODE_HOOKS_OFF') && l.includes('settings env')), `${key}: ${got.notes.join('\n')}`);
        assert.strictEqual(layout.hooksOffOf(root, { env: { ...ENV } }), '', `${key} switches nothing off`);
        assert.strictEqual(got.values[K('SCORING_ROUNDS')], '3');
    }
    const odd = load(project({ 'variables.json': '{"HooksOff":{"a":1},"Memory":"on"}' }));
    assert.ok(!odd.notes.some((l) => l.includes('credential')), odd.notes.join('\n'));
});

test('an env spelling beside its PascalCase key is named by the loader', () =>
{
    const got = load(project({ 'variables.json': '{"GuardLevel":"low","ALFRED_CODE_GUARD_LEVEL":"high"}' }));
    assert.strictEqual(got.values[K('GUARD_LEVEL')], 'low');
    assert.ok(got.notes.some((l) => l.includes('ALFRED_CODE_GUARD_LEVEL') && l.includes('GuardLevel')), got.notes.join('\n'));
});

test('a .variables beside variables.json is named as left over, once, and json still wins', () =>
{
    const got = load(project({ 'variables.json': '{"GuardLevel":"low"}', '.variables': `${K('GUARD_LEVEL')}=high\n` }));
    assert.strictEqual(got.values[K('GUARD_LEVEL')], 'low');
    assert.strictEqual(got.notes.filter((l) => l.includes('is left beside variables.json')).length, 1, got.notes.join('\n'));
});

// A `.variables` that is a symlink to itself: stat fails with ELOOP, which must never throw out of the reader (a throw there
// makes the hook prelude run with no file values, a fail-open).
function loopLink(dir: string): boolean
{
    try { fs.symlinkSync('.variables', path.join(dir, '.variables')); return true; }
    catch { return false; }
}
test('a symlink-loop .variables beside variables.json throws nowhere and the JSON values stand', (t) =>
{
    const root = project({ 'variables.json': '{"GuardLevel":"low"}' });
    if (!loopLink(path.join(root, '.alfred'))) { t.skip('symlinks cannot be made here'); return; }
    const dir = path.join(root, '.alfred');
    assert.strictEqual(path.basename(layout.variablesFileOf(dir)), 'variables.json');
    assert.strictEqual(leftoverIn(dir, layout.variablesFileOf(dir)), false);
    const got = load(root);
    assert.strictEqual(got.values[K('GUARD_LEVEL')], 'low');
    assert.ok(!got.notes.some((l) => l.includes('left beside')), got.notes.join('\n'));
    const env: Record<string, string | undefined> = { ...ENV };
    layout.applyVariables(root, env);
    assert.strictEqual(env[K('GUARD_LEVEL')], 'low');
});
test('a symlink-loop .variables alone is no held file; json is named', (t) =>
{
    const root = project();
    if (!loopLink(path.join(root, '.alfred'))) { t.skip('symlinks cannot be made here'); return; }
    assert.strictEqual(path.basename(layout.variablesFileOf(path.join(root, '.alfred'))), 'variables.json');
    assert.doesNotThrow(() => load(root));
});

test('a linked member\'s variables.json is read', () =>
{
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP, 'ws-')));
    for (const rel of ['.', 'api'])
    {
        const dir = path.join(top, rel);
        fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    }
    putWorkspace(top, { children: ['api'] });
    putWorkspace(path.join(top, 'api'), { parent: '..' });
    fs.writeFileSync(path.join(top, '.alfred', 'variables.json'), '{"DocsVersioning":"local"}');
    const got = layout.variablesOf(path.join(top, 'api'), { env: { ...ENV, ALFRED_CODE_WORKSPACE: '1' } });
    assert.strictEqual(got.values[K('DOCS_VERSIONING')], 'local');
    assert.strictEqual(got.from[K('DOCS_VERSIONING')], '..', 'from names the member (its path from the child)');
});

test('each layer still wins over the next with the own file as JSON', () =>
{
    const root = project({ 'variables.json': '{"GuardLevel":"own"}' });
    const put = (name: string, env: Record<string, string>) => fs.writeFileSync(path.join(root, '.claude', name), JSON.stringify({ env }));
    put('settings.json', { [K('GUARD_LEVEL')]: 'shared' });
    assert.strictEqual(load(root).values[K('GUARD_LEVEL')], 'own', 'the own file beats settings.json env');
    put('settings.local.json', { [K('GUARD_LEVEL')]: 'local' });
    const got = load(root);
    assert.deepStrictEqual([got.values[K('GUARD_LEVEL')], got.from[K('GUARD_LEVEL')]], ['local', 'settings.local.json'], 'settings.local.json beats the own file');
});

test('splitList trims and drops empties', () =>
{
    assert.deepStrictEqual(layout.splitList('designer-plan, root-cause,'), ['designer-plan', 'root-cause']);
    assert.deepStrictEqual(layout.splitList(undefined), []);
    assert.deepStrictEqual(layout.splitList(null), []);
    assert.deepStrictEqual(layout.listOf('ALFRED_CODE_AGENTS', { ALFRED_CODE_AGENTS: 'claude, cursor' }), ['claude', 'cursor']);
    assert.deepStrictEqual(layout.listOf('ALFRED_CODE_AGENTS', {}), []);
});

test('the file names and ledger labels', () =>
{
    assert.deepStrictEqual([layout.VARIABLES_FILE, layout.OLD_VARIABLES_FILE, layout.VARIABLES_LEDGER, layout.OLD_VARIABLES_LEDGER],
        ['variables.json', '.variables', 'variables.json', '.variables']);
});

test('every sibling the layout engine imports is copied with it', () =>
{
    const hooks = path.join(import.meta.dirname, '..', 'stack', 'hooks');
    assert.ok(HOOK_ENGINES.includes('layout-variables-json.mts'));
    for (const file of fs.readdirSync(hooks).filter((f) => /^layout.*\.mts$/.test(f)))
        for (const m of fs.readFileSync(path.join(hooks, file), 'utf8').matchAll(/from '\.\/(layout[\w-]*\.mts)'/g))
            assert.ok(HOOK_ENGINES.includes(m[1] as string), `${file} imports ${m[1]}, which HOOK_ENGINES does not copy`);
});
