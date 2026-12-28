// WALK-ANSWERS: the record the setup walks keep of the user's answers. Every case runs the script under a throwaway
// project folder with synthetic rows; no real project and no real session id.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { realLong } from '../scripts/test-paths.mts';
import { readAnswers, rowKey, storeFile, today, writeAnswers } from '../scripts/walk-answers/store.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'walk-answers.js');
const SID = '0a1b2c3d-1111-4222-8333-444455556666';
const SID2 = '0a1b2c3d-1111-4222-8333-444455557777';

const made: string[] = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function project(): string
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'walk-answers-')));
    made.push(dir);
    return dir;
}
function run(root: string, args: string[], env: Record<string, string> = {}): { status: number | null, out: string[], err: string }
{
    const r = spawnSync(process.execPath, [SCRIPT, ...args, '--root', root], { cwd: root, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
    return { status: r.status, out: r.stdout.split('\n').filter((line) => line !== ''), err: r.stderr };
}
const found = (root: string, stacks: string[]): string =>
{
    const file = path.join(root, 'found.json');
    fs.writeFileSync(file, JSON.stringify({ found: {}, stacks }));
    return file;
};
// The check's own output shape: the rows, its finding count, and its note on a path row.
const NOTE = 'agents-md-check: a line that names a path on purpose takes <!-- agents-md-check: keep --> and is not checked again';
const rowsFile = (root: string, lines: string[]): string =>
{
    const file = path.join(root, 'agents-md.out');
    fs.writeFileSync(file, `${lines.join('\n')}\nagents-md-check: ${lines.length} finding(s) in 1 file(s)\n${NOTE}\n`);
    return file;
};
const STORE = (root: string): string => path.join(root, '.alfred', 'state', 'walk-answers.json');

test('record then check stacks: fresh asks, the same set reordered is confirmed, a changed set asks', () =>
{
    const root = project();
    const first = found(root, ['web-angular', 'dotnet']);
    assert.deepStrictEqual(run(root, ['check', '--found', first]).out, ['stacks: ask - web-angular, dotnet']);
    assert.deepStrictEqual(run(root, ['record', '--found', first]).out, ['recorded: stacks web-angular, dotnet']);
    const reordered = found(root, ['dotnet', 'web-angular']);
    assert.deepStrictEqual(run(root, ['check', '--found', reordered]).out, [`stacks: confirmed ${today()} - dotnet, web-angular`]);
    const changed = found(root, ['dotnet']);
    assert.deepStrictEqual(run(root, ['check', '--found', changed]).out, ['stacks: ask - dotnet']);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(STORE(root), 'utf8')), { stacks: { set: ['dotnet', 'web-angular'], at: today() }, leftRows: [], runHere: [] });
});

test('an empty stack set is a set too: recorded, then confirmed as none', () =>
{
    const root = project();
    const none = found(root, []);
    assert.deepStrictEqual(run(root, ['check', '--found', none]).out, ['stacks: ask - none']);
    run(root, ['record', '--found', none]);
    assert.deepStrictEqual(run(root, ['check', '--found', none]).out, [`stacks: confirmed ${today()} - none`]);
});

test('record rows then check: the unrecorded row is listed, a moved line still counts as left, a changed text is listed', () =>
{
    const root = project();
    const one = 'AGENTS.md:3 path: `src/old` - no such path';
    const two = 'AGENTS.md:9 command: `tool` - not on PATH';
    const three = 'docs/AGENTS.md:4 todo: TODO - left in the text';
    assert.deepStrictEqual(run(root, ['check', '--rows', rowsFile(root, [one, two, three])]).out, [one, two, three, NOTE, 'left-before: 0']);
    run(root, ['record', '--rows', rowsFile(root, [one, two])]);
    assert.deepStrictEqual(run(root, ['check', '--rows', rowsFile(root, [one, two, three])]).out, [three, NOTE, 'left-before: 2']);
    const moved = 'AGENTS.md:30 path: `src/old` - no such path';
    assert.deepStrictEqual(run(root, ['check', '--rows', rowsFile(root, [moved, three])]).out, [three, NOTE, 'left-before: 1']);
    const changed = 'AGENTS.md:3 path: `src/older` - no such path';
    assert.deepStrictEqual(run(root, ['check', '--rows', rowsFile(root, [changed])]).out, [changed, NOTE, 'left-before: 0']);
    assert.strictEqual(readAnswers(root).leftRows.length, 2);
    assert.deepStrictEqual(run(root, ['check', '--rows', rowsFile(root, [one, two])]).out, ['left-before: 2'], 'every row left: no row, no note');
});

test('rows key on the file and the text past the line number', () =>
{
    assert.strictEqual(rowKey('AGENTS.md:3 path: a - b'), rowKey('AGENTS.md:99 path: a - b'));
    assert.notStrictEqual(rowKey('AGENTS.md:3 path: a - b'), rowKey('docs/AGENTS.md:3 path: a - b'));
    assert.notStrictEqual(rowKey('AGENTS.md:3 path: a - b'), rowKey('AGENTS.md:3 path: a - c'));
});

test('a clean check output has no rows: nothing listed, nothing recorded', () =>
{
    const root = project();
    const clean = path.join(root, 'clean.out');
    fs.writeFileSync(clean, 'agents-md-check: clean (1 file(s))\n');
    assert.deepStrictEqual(run(root, ['check', '--rows', clean]).out, ['agents-md-check: clean (1 file(s))', 'left-before: 0']);
    assert.deepStrictEqual(run(root, ['record', '--rows', clean]).out, ['recorded: 0 left rows']);
});

test('run-here record adds the id once on a re-run', () =>
{
    const root = project();
    assert.deepStrictEqual(run(root, ['record', '--run-here', SID]).out, ['recorded: run here']);
    run(root, ['record', '--run-here', SID]);
    run(root, ['record', '--run-here', SID2]);
    assert.deepStrictEqual(readAnswers(root).runHere, [SID, SID2]);
});

test('a bare --run-here reads CLAUDE_CODE_SESSION_ID, and an unset variable records nothing', () =>
{
    const root = project();
    assert.deepStrictEqual(run(root, ['record', '--run-here'], { CLAUDE_CODE_SESSION_ID: SID }).out, ['recorded: run here']);
    assert.deepStrictEqual(run(root, ['record', '--run-here']).out, ['recorded: no run-here (no valid session id)'], 'unset');
    assert.deepStrictEqual(readAnswers(root).runHere, [SID]);
});

test('run-here with an empty or malformed id records nothing and does not fail the walk', () =>
{
    const root = project();
    for (const id of ['', 'not-a-session', '../../x'])
    {
        const r = run(root, ['record', '--run-here', id]);
        assert.strictEqual(r.status, 0);
        assert.deepStrictEqual(r.out, ['recorded: no run-here (no valid session id)']);
    }
    assert.strictEqual(fs.existsSync(STORE(root)), false);
});

test('a garbage file reads as empty and the next record rewrites it whole', () =>
{
    const root = project();
    fs.mkdirSync(path.dirname(STORE(root)), { recursive: true });
    fs.writeFileSync(STORE(root), '{ not json');
    assert.deepStrictEqual(readAnswers(root), { stacks: null, leftRows: [], runHere: [] });
    assert.deepStrictEqual(run(root, ['check', '--found', found(root, ['dotnet'])]).out, ['stacks: ask - dotnet']);
    run(root, ['record', '--run-here', SID]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(STORE(root), 'utf8')), { stacks: null, leftRows: [], runHere: [SID] });
});

test('a field of the wrong shape reads as empty, the others stay', () =>
{
    const root = project();
    fs.mkdirSync(path.dirname(STORE(root)), { recursive: true });
    fs.writeFileSync(STORE(root), JSON.stringify({ stacks: { set: 'dotnet', at: 'today' }, leftRows: ['a'], runHere: [1] }));
    assert.deepStrictEqual(readAnswers(root), { stacks: null, leftRows: ['a'], runHere: [] });
    fs.writeFileSync(STORE(root), 'null');
    assert.deepStrictEqual(readAnswers(root), { stacks: null, leftRows: [], runHere: [] });
});

test('a missing file reads as empty and a check writes nothing', () =>
{
    const root = project();
    assert.deepStrictEqual(readAnswers(root), { stacks: null, leftRows: [], runHere: [] });
    run(root, ['check', '--found', found(root, ['dotnet'])]);
    assert.strictEqual(fs.existsSync(path.join(root, '.alfred')), false);
});

test('the store sits under the data root: .alfred by default, an absolute ALFRED_CODE_DATA_PATH is kept', () =>
{
    const root = project();
    const elsewhere = project();
    assert.strictEqual(storeFile(root, {}), path.join(root, '.alfred', 'state', 'walk-answers.json'));
    assert.strictEqual(storeFile(root, { ALFRED_CODE_DATA_PATH: 'custom' }), path.join(root, '.alfred', 'state', 'walk-answers.json'), 'a relative name reads as .alfred');
    assert.strictEqual(storeFile(root, { ALFRED_CODE_DATA_PATH: elsewhere }), path.join(elsewhere, 'state', 'walk-answers.json'));
    run(root, ['record', '--run-here', SID], { ALFRED_CODE_DATA_PATH: elsewhere });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(elsewhere, 'state', 'walk-answers.json'), 'utf8')).runHere, [SID]);
    assert.strictEqual(fs.existsSync(path.join(root, '.alfred')), false);
});

test('usage errors exit 2: no command, no root, two answers, an unknown flag, a missing file', () =>
{
    const root = project();
    const f = found(root, ['dotnet']);
    const bad = (args: string[]): number | null => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: 'utf8' }).status;
    assert.strictEqual(bad([]), 2);
    assert.strictEqual(bad(['check', '--found', f]), 2, 'no --root');
    assert.strictEqual(bad(['check', '--root', root, '--found', f, '--rows', f]), 2, 'two answers');
    assert.strictEqual(bad(['check', '--root', root, '--run-here', SID]), 2, 'check has no run-here');
    assert.strictEqual(bad(['record', '--root', root, '--nope', f]), 2, 'unknown flag');
    assert.strictEqual(bad(['check', '--root', root, '--found', path.join(root, 'absent.json')]), 2, 'a missing file');
    assert.strictEqual(bad(['check', '--root', root, '--rows', path.join(root, 'absent.out')]), 2, 'a missing rows file');
});

test('a record that cannot be written leaves no temp file beside it', () =>
{
    const root = project();
    fs.mkdirSync(path.join(STORE(root), 'held'), { recursive: true });
    assert.throws(() => writeAnswers(root, readAnswers(root, {}), {}));
    assert.deepStrictEqual(fs.readdirSync(path.dirname(STORE(root))), ['walk-answers.json']);
});
