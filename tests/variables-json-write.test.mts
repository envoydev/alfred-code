// The writer's JSON path (spec 2026-12-21-variables-json-design.md): `write` to a variables.json keeps the file's own shape,
// stores lists as arrays, never writes over a malformed file, and lands a waiting write in the held file. The dotenv path of an
// unconverted `.variables` stays as it was. One temp dir per test, removed after.
import test, { mock } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { write as writeFile, type WriteOptions } from '../scripts/install/variables.mts';

// The result without `file` (the path written, held by its own test), so a case states { changed, why } alone.
const write = (file: string, updates: Record<string, string | null>, options?: WriteOptions) =>
{
    const { file: _written, ...rest } = writeFile(file, updates, options);
    return rest;
};
const variables = { write };
const CANT_CHMOD = process.platform === 'win32' || process.getuid?.() === 0;

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'variables-json-write-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const K = (s: string): string => `ALFRED_CODE_${s}`;

let n = 0;
function dataDir(files: Record<string, string> = {}): string
{
    const dir = path.join(TMP, `d${n++}`, '.alfred');
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
}
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const json = (file: string): unknown => JSON.parse(read(file));
const exists = (file: string): boolean => fs.existsSync(file);

test('a scalar, a list from a,b, a removal', () =>
{
    const file = path.join(dataDir(), 'variables.json');
    assert.deepStrictEqual(variables.write(file, { [K('SCORING_ROUNDS')]: '3', [K('AGENTS')]: 'claude,cursor' }), { changed: true });
    assert.deepStrictEqual(json(file), { Agents: ['claude', 'cursor'], ScoringRounds: '3' });
    assert.deepStrictEqual(variables.write(file, { [K('SCORING_ROUNDS')]: null }), { changed: true });
    assert.deepStrictEqual(json(file), { Agents: ['claude', 'cursor'] });
    assert.ok(read(file).endsWith('\n'));
    assert.deepStrictEqual(variables.write(file, { [K('SCORING_ROUNDS')]: null }), { changed: false });
});

test('a spaced list with a trailing comma writes the clean array', () =>
{
    const file = path.join(dataDir(), 'variables.json');
    variables.write(file, { [K('SCORING_OUTPUTS')]: 'designer-plan, root-cause,' });
    assert.deepStrictEqual(json(file), { ScoringOutputs: ['designer-plan', 'root-cause'] });
});

test('catalog order, then unknown keys in read order', () =>
{
    const file = path.join(dataDir({ 'variables.json': '{"Zed":"1","Agents":["claude"],"DocsVersioning":"git"}' }), 'variables.json');
    variables.write(file, { [K('HISTORY')]: '5' });
    assert.deepStrictEqual(Object.keys(json(file) as object), ['DocsVersioning', 'History', 'Agents', 'Zed']);
});

test('an env spelling is replaced', () =>
{
    const file = path.join(dataDir({ 'variables.json': '{"ALFRED_CODE_GUARD_LEVEL":"high"}' }), 'variables.json');
    variables.write(file, { [K('GUARD_LEVEL')]: 'low' });
    assert.deepStrictEqual(json(file), { GuardLevel: 'low' });
});

test('a malformed file is refused and kept byte for byte', () =>
{
    const text = '{"History": "5",\n  "Agents": [\n';
    const file = path.join(dataDir({ 'variables.json': text }), 'variables.json');
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '4' }), { changed: false, why: 'malformed' });
    assert.strictEqual(read(file), text);
    assert.ok(!exists(`${file}.lock`), 'the lock is released');
});

test('an empty file takes a write', () =>
{
    for (const text of ['', ' \r\n\t\n'])
    {
        const file = path.join(dataDir({ 'variables.json': text }), 'variables.json');
        assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '5' }), { changed: true }, JSON.stringify(text));
        assert.deepStrictEqual(json(file), { History: '5' });
    }
});

test('a BOM, CRLF and 4-space indent survive', () =>
{
    const text = '\uFEFF{\r\n    "History": "5"\r\n}\r\n';
    const file = path.join(dataDir({ 'variables.json': text }), 'variables.json');
    variables.write(file, { [K('SCORING_ROUNDS')]: '3' });
    const after = read(file);
    assert.ok(after.startsWith('\uFEFF'), 'the BOM stays');
    assert.ok(!/(^|[^\r])\n/.test(after), 'every line end is CRLF');
    assert.ok(after.split('\r\n')[1]?.startsWith('    "'), 'the first key line opens with four spaces');
    assert.deepStrictEqual(JSON.parse(after.slice(1)), { History: '5', ScoringRounds: '3' });
});

test('a list key written as a string becomes an array on its next set', () =>
{
    const file = path.join(dataDir({ 'variables.json': '{"Agents":"claude,cursor"}' }), 'variables.json');
    variables.write(file, { [K('AGENTS')]: 'claude,cursor' });
    assert.deepStrictEqual(json(file), { Agents: ['claude', 'cursor'] }, 'the same text still stores an array');
});

test('the dotenv path is kept for an unconverted .variables', () =>
{
    const file = path.join(dataDir({ '.variables': '# mine\nALFRED_CODE_MEMORY=docs\n' }), '.variables');
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: 'off' }), { changed: true });
    assert.strictEqual(read(file), '# mine\nALFRED_CODE_MEMORY=docs\nALFRED_CODE_HISTORY=off\n');
});

test('a write to variables.json while only .variables stands is refused', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_HISTORY=off\n' });
    const file = path.join(dir, 'variables.json');
    assert.deepStrictEqual(variables.write(file, { [K('MEMORY')]: 'docs' }), { changed: false, why: 'held-elsewhere' });
    assert.ok(!exists(file), 'no variables.json');
    assert.strictEqual(read(path.join(dir, '.variables')), 'ALFRED_CODE_HISTORY=off\n');
    assert.ok(!exists(`${file}.lock`), 'the lock is released');
    assert.deepStrictEqual(variables.write(file, { [K('MEMORY')]: 'docs' }, { held: true }), { changed: true }, 'the conversion\'s path');
    assert.deepStrictEqual(json(file), { Memory: 'docs' });
});

test('another file name is written as given', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_HISTORY=off\n' });
    const file = path.join(dir, 'other.json');
    assert.deepStrictEqual(variables.write(file, { [K('MEMORY')]: 'docs' }), { changed: true });
    assert.deepStrictEqual(json(file), { Memory: 'docs' });
    assert.strictEqual(read(path.join(dir, '.variables')), 'ALFRED_CODE_HISTORY=off\n');
});

test('held: true takes no lock', () =>
{
    const file = path.join(dataDir(), 'variables.json');
    fs.writeFileSync(`${file}.lock`, '');
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '5' }, { held: true }), { changed: true });
    assert.ok(exists(`${file}.lock`), 'the caller\'s lock is left');
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '4' }, { retryMs: 10 }), { changed: false, why: 'locked' });
    assert.deepStrictEqual(json(file), { History: '5' });
});

test('a write that resolved .variables lands in variables.json after a conversion', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_AGENTS=claude\n' });
    const old = path.join(dir, '.variables');
    fs.writeFileSync(`${old}.lock`, '');
    let ran = false;
    const sleep = () =>
    {
        if (ran) return;
        ran = true;
        fs.writeFileSync(path.join(dir, 'variables.json'), '{"Agents":["claude"]}\n');
        fs.renameSync(old, `${old}.bak`);
        fs.unlinkSync(`${old}.lock`);
    };
    assert.deepStrictEqual(variables.write(old, { [K('HISTORY')]: 'off' }, { sleep }), { changed: true });
    assert.ok(!exists(old), 'no .variables is made again');
    assert.deepStrictEqual(json(path.join(dir, 'variables.json')), { History: 'off', Agents: ['claude'] });
    assert.ok(!exists(`${old}.lock`) && !exists(path.join(dir, 'variables.json.lock')), 'both locks are released');
});

test('a write names the path it wrote only after a re-route, to variables.json', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_AGENTS=claude\n' });
    const old = path.join(dir, '.variables');
    assert.deepStrictEqual(writeFile(old, { [K('HISTORY')]: 'off' }), { changed: true }, 'the file asked for: no path named');
    fs.writeFileSync(path.join(dir, 'variables.json'), '{"Agents":["claude"]}\n');
    assert.strictEqual(writeFile(old, { [K('HISTORY')]: 'on' }).file, path.join(dir, 'variables.json'), 'a conversion happened: variables.json took the write');
});

test('an unreadable file is never written over, in either format', { skip: CANT_CHMOD }, () =>
{
    for (const [name, text, update] of [['variables.json', '{"Agents":["claude"],"History":"5"}\n', { [K('SCORING_ROUNDS')]: '3' }], ['.variables', 'ALFRED_CODE_HISTORY=5\n# mine\n', { [K('SCORING_ROUNDS')]: '3' }]] as const)
    {
        const file = path.join(dataDir({ [name]: text }), name);
        fs.chmodSync(file, 0o000);
        try { assert.deepStrictEqual(variables.write(file, update), { changed: false, why: 'unreadable' }, name); }
        finally { fs.chmodSync(file, 0o600); }
        assert.strictEqual(read(file), text, `${name} is kept byte for byte`);
        assert.ok(!exists(`${file}.lock`), 'the lock is released');
    }
});

test('a case-only spelling of an updated key is dropped with its value', () =>
{
    const file = path.join(dataDir({ 'variables.json': '{"agents":["cursor"],"HISTORY":"1","Scoringrounds":"9"}' }), 'variables.json');
    variables.write(file, { [K('AGENTS')]: 'claude', [K('HISTORY')]: '5' });
    assert.deepStrictEqual(json(file), { History: '5', Agents: ['claude'], Scoringrounds: '9' }, 'only the updated keys\' spellings go');
});

test('a write that changes no value but reorders the keys rewrites the file', () =>
{
    const file = path.join(dataDir({ 'variables.json': '{"Agents":["claude"],"DocsVersioning":"git"}' }), 'variables.json');
    assert.deepStrictEqual(variables.write(file, { [K('DOCS_VERSIONING')]: 'git' }), { changed: true });
    assert.deepStrictEqual(Object.keys(json(file) as object), ['DocsVersioning', 'Agents']);
    assert.deepStrictEqual(variables.write(file, { [K('DOCS_VERSIONING')]: 'git' }), { changed: false }, 'then it stands in order');
});

test('an old lock that cannot be removed after a conversion stops the write', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_AGENTS=claude\n' });
    const old = path.join(dir, '.variables');
    fs.writeFileSync(`${old}.lock`, '');
    const unlink = fs.unlinkSync;
    let armed = false;
    mock.method(fs, 'unlinkSync', (target: fs.PathLike) =>
    {
        if (armed && String(target).endsWith('.variables.lock')) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
        return unlink(target);
    });
    let ran = false;
    const sleep = () =>
    {
        if (ran) return;
        ran = true;
        fs.writeFileSync(path.join(dir, 'variables.json'), '{"Agents":["claude"]}\n');
        fs.renameSync(old, `${old}.bak`);
        unlink(`${old}.lock`);
        armed = true;
    };
    try { assert.deepStrictEqual(variables.write(old, { [K('HISTORY')]: 'off' }, { sleep }), { changed: false, why: 'unwritable' }); }
    finally { mock.restoreAll(); fs.rmSync(`${old}.lock`, { force: true }); }
    assert.deepStrictEqual(json(path.join(dir, 'variables.json')), { Agents: ['claude'] }, 'variables.json is untouched');
});

test('a re-route whose new lock is held returns locked and leaves both locks as they were', () =>
{
    const dir = dataDir({ '.variables': 'ALFRED_CODE_AGENTS=claude\n' });
    const old = path.join(dir, '.variables');
    const next = path.join(dir, 'variables.json');
    fs.writeFileSync(`${old}.lock`, '');
    let ran = false;
    const sleep = () =>
    {
        if (ran) return;
        ran = true;
        fs.writeFileSync(next, '{"Agents":["claude"]}\n');
        fs.renameSync(old, `${old}.bak`);
        fs.unlinkSync(`${old}.lock`);
        fs.writeFileSync(`${next}.lock`, ''); // another run holds the new file's lock
    };
    assert.deepStrictEqual(variables.write(old, { [K('HISTORY')]: 'off' }, { sleep, retryMs: 10 }), { changed: false, why: 'locked' });
    assert.ok(!exists(`${old}.lock`), 'the old lock this write took is released');
    assert.ok(exists(`${next}.lock`), 'the other run\'s lock stays');
    assert.deepStrictEqual(json(next), { Agents: ['claude'] }, 'nothing was written');
});

test('a linked variables file keeps its target\'s mode, and a read-only target is left and named', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'links and modes need posix, without root' }, () =>
{
    const root = fs.mkdtempSync(path.join(TMP, 'linked-'));
    const file = path.join(root, '.alfred', 'variables.json'), target = path.join(root, 'own.json');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(target, '{}\n');
    fs.chmodSync(target, 0o600);
    fs.symlinkSync(target, file);
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '5' }), { changed: true });
    assert.strictEqual(fs.statSync(target).mode & 0o777, 0o600);
    fs.chmodSync(target, 0o444);
    const before = fs.readFileSync(target, 'utf8');
    assert.deepStrictEqual(variables.write(file, { [K('HISTORY')]: '4' }), { changed: false, why: 'unwritable' });
    assert.strictEqual(fs.readFileSync(target, 'utf8'), before);
    assert.strictEqual(fs.lstatSync(file).isSymbolicLink(), true);
});
