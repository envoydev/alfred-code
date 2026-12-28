// A settings file the stack's removal emptied: it goes, a link of the user's stays with nothing left behind it, and one that cannot
// be written is named and never ends the run.
import assert from 'node:assert';
import childProcess, { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dropEmptiedMcpJson } from '../scripts/install/alfred-code-mcps.mts';
import * as jsonFile from '../scripts/install/json-file.mts';
import * as memoryDir from '../scripts/install/memory-dir.mts';
import { removeManagedMcp } from '../scripts/install/mcp.mts';
import { remove as removeModes } from '../scripts/install/modes.mts';
import { leaveLocalScope, removeManagedSettings } from '../scripts/install/settings.mts';
import { heldByGit } from '../scripts/install/variables-git.mts';
import { removeManagedVariables } from '../scripts/install/settings-variables.mts';
import { entryHash, valueHash } from '../scripts/install/stamp-command.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
isolateHookSuite();

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'emptied-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// A link needs a right on Windows, and a read-only file is written by root
const links = { skip: process.platform === 'win32' && 'links need a right on Windows' };
const readOnly = { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'a read-only file is written here' };

let seq = 0;
// A project whose file `rel` holds `text`; `linked` keeps it outside the project behind a link
function held(rel: string, text: string, linked = false): { root: string, file: string, target: string, lines: string[], notes: string[], log: (line: string) => void, note: (line: string) => void }
{
    const root = path.join(TMP, `p${seq += 1}`), file = path.join(root, rel), target = linked ? path.join(root, '..', `own${seq}`, path.basename(rel)) : file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    if (linked) fs.symlinkSync(target, file);
    const lines: string[] = [], notes: string[] = [];
    return { root, file, target, lines, notes, log: (line) => { lines.push(line); }, note: (line) => { notes.push(line); } };
}
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const VALUE = '1', KEY = 'ALFRED_CODE_TURN_CHECK';
const SERVER = { command: 'npx', args: ['x'] };
// Each remover over a file that holds nothing but the stack's own: the file, its text, and the run
const REMOVERS: Record<string, { rel: string, text: string, run: (p: ReturnType<typeof held>) => unknown }> = {
    'the settings rows': { rel: '.claude/settings.json', text: json({ env: { [KEY]: VALUE } }),
        run: (p) => removeManagedSettings({ claudeDir: path.dirname(p.file), ledger: { env: { 'settings.json': { [KEY]: valueHash(VALUE) } } }, log: p.log, note: p.note }) },
    'the mode block': { rel: '.claude/settings.local.json', text: json({ env: { ALFRED_CODE_AUTO_RUN: '1' } }), run: (p) => removeModes({ projectRoot: p.root, log: p.log }) },
    'the variables': { rel: '.alfred/variables.json', text: json({ [KEY]: VALUE }), run: (p) => removeManagedVariables({ file: p.file, rows: { [KEY]: valueHash(VALUE) }, scope: 'project', log: p.log, note: p.note }) },
    'the servers': { rel: '.mcp.json', text: json({ mcpServers: { one: SERVER } }), run: (p) => removeManagedMcp({ mcpFile: p.file, managed: { one: entryHash(SERVER) }, log: p.log, note: p.note }) },
};

for (const [what, { rel, text, run }] of Object.entries(REMOVERS))
{
    test(`${what}: a file left with nothing goes`, () =>
    {
        const p = held(rel, text);
        run(p);
        assert.strictEqual(fs.existsSync(p.file), false, p.lines.join('\n'));
    });
    test(`${what}: a link stays, and the file behind it holds nothing`, links, () =>
    {
        const p = held(rel, text, true);
        run(p);
        assert.strictEqual(fs.lstatSync(p.file).isSymbolicLink(), true, p.lines.join('\n'));
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(p.target, 'utf8')), {});
    });
}

test('a read-only file with other settings in it is named, and the run goes on', readOnly, () =>
{
    const p = held('.claude/settings.json', json({ env: { [KEY]: VALUE }, model: 'x' }));
    fs.chmodSync(p.file, 0o444);
    const settings = { claudeDir: path.dirname(p.file), ledger: { env: { 'settings.json': { [KEY]: valueHash(VALUE) } } }, log: p.log, note: p.note };
    assert.strictEqual(removeManagedSettings(settings), 0);
    assert.match(p.notes.join('\n'), /settings\.json could not be changed \(EACCES\)/);
    assert.throws(() => removeManagedSettings({ ...settings, only: 'settings.json' }), /EACCES/); // the move's caller names it itself

    const servers = held('.mcp.json', json({ mcpServers: { one: SERVER, mine: SERVER } }));
    fs.chmodSync(servers.file, 0o444);
    assert.deepStrictEqual(removeManagedMcp({ mcpFile: servers.file, managed: { one: entryHash(SERVER) }, log: servers.log, note: servers.note }), { removed: [] });
    assert.match(servers.notes.join('\n'), /\.mcp\.json could not be changed \(EACCES\)/);
    assert.deepStrictEqual(servers.lines, []);
});

test('a move off local scope over a read-only settings.local.json is refused and named', readOnly, () =>
{
    const p = held('.claude/settings.local.json', json({ env: { [KEY]: VALUE }, model: 'x' }));
    fs.chmodSync(p.file, 0o444);
    assert.throws(() => leaveLocalScope({ claudeDir: path.dirname(p.file), seeds: { [KEY]: VALUE }, log: p.log, note: p.note }), /scope move: settings\.local\.json could not be changed \(EACCES\)/);
    assert.deepStrictEqual(p.lines, [], 'nothing is said to be removed or moved before the write worked');
});

test('an emptied file that cannot be removed or written is named, never thrown', readOnly, () =>
{
    const p = held('a.json', json({ left: 1 }), true);
    fs.chmodSync(p.target, 0o444);
    assert.strictEqual(jsonFile.dropEmptied(p.file, 'the entries', p), false);
    assert.match(p.notes.join('\n'), /a\.json could not be changed \(EACCES\)/);
    assert.deepStrictEqual(p.lines, []);
});

test('a move says what it moved and removed only once the file is written', readOnly, () =>
{
    const p = held('.claude/settings.local.json', json({ env: { [KEY]: VALUE } }));
    const variablesFile = path.join(p.root, '.alfred', 'variables.json');
    fs.mkdirSync(path.dirname(variablesFile));
    fs.writeFileSync(variablesFile, json({ ALFRED_CODE_HISTORY: '7' }));
    const move = { claudeDir: path.dirname(p.file), seeds: { [KEY]: VALUE }, variablesFile, log: p.log, note: p.note };
    fs.chmodSync(p.file, 0o444);
    assert.throws(() => leaveLocalScope(move), /EACCES/);
    assert.deepStrictEqual(p.lines, []);
    fs.chmodSync(p.file, 0o644);
    assert.deepStrictEqual(leaveLocalScope(move), { moved: true });
    assert.match(p.lines.join('\n'), /ALFRED_CODE_HISTORY moved here/);
    assert.match(p.lines.join('\n'), /1 stack variable removed/);
});

test('a move off local scope that failed on a read-only file is finished by the next run', { skip: POSIX_ONLY.skip || readOnly.skip }, () =>
{
    const scopeOf = (repo: string): string => (/^scope: (\w+)$/m.exec(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8')) || [])[1] || '';
    const localFile = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
    const envOf = (repo: string): Record<string, string> => JSON.parse(fs.readFileSync(localFile(repo), 'utf8')).env || {};
    const r = seedRun(['install', 'install', 'install'], 'skill markdown-style\n', {
        args: [['--scope', 'local'], ['--scope', 'project'], ['--scope', 'project']], failOk: true,
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const vars = path.join(repo, '.alfred', 'variables.json');
                fs.writeFileSync(vars, json({ ...JSON.parse(fs.readFileSync(vars, 'utf8')), History: '7' }));
                fs.chmodSync(localFile(repo), 0o444);
            }
            const at = { scope: scopeOf(repo), env: envOf(repo) };
            if (i === 1) fs.chmodSync(localFile(repo), 0o644);
            return at;
        },
    });
    assert.deepStrictEqual(r.codes, [0, 1, 0], r.errs.join('\n'));
    assert.match(r.errs[1] as string, /scope move: settings\.local\.json could not be changed \(EACCES\)/);
    const [first, failed, done] = r.steps as unknown as { scope: string, env: Record<string, string> }[];
    assert.strictEqual(failed?.scope, 'local', 'the stamp stays at the scope the files are still in');
    assert.deepStrictEqual(failed?.env, first?.env);
    assert.strictEqual(done?.scope, 'project');
    assert.strictEqual(done?.env.ALFRED_CODE_HISTORY, '7', 'the user\'s value stays this machine\'s own');
    assert.match(r.out, /ALFRED_CODE_HISTORY moved here/);
});

test('a move whose variables file cannot be written fails, and the next run finishes it', { skip: links.skip || readOnly.skip }, () =>
{
    const scopeOf = (repo: string): string => (/^scope: (\w+)$/m.exec(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8')) || [])[1] || '';
    const read = (...at: string[]): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(...at), 'utf8'));
    const state = (repo: string) => ({
        scope: scopeOf(repo), vars: read(repo, '.alfred', 'variables.json'),
        env: (read(repo, '.claude', 'settings.local.json').env || {}) as Record<string, string>,
    });
    // `locked` puts variables.json behind a link to a read-only file for the second run, and frees it for the third
    const move = (locked: boolean) => seedRun(locked ? ['install', 'install', 'install'] : ['install', 'install'], 'skill markdown-style\n', {
        args: [['--scope', 'local'], ['--scope', 'project'], ['--scope', 'project']], failOk: true,
        each: (repo, i) =>
        {
            const vars = path.join(repo, '.alfred', 'variables.json');
            const target = path.join(repo, '..', 'variables-target.json');
            if (i === 0)
            {
                fs.writeFileSync(vars, json({ ...read(vars), History: '7' }));
                if (locked) { fs.renameSync(vars, target); fs.symlinkSync(target, vars); fs.chmodSync(target, 0o444); }
            }
            const at = state(repo);
            if (locked && i === 1) fs.chmodSync(target, 0o644);
            return at;
        },
    });
    type State = ReturnType<typeof state>;
    const r = move(true);
    assert.deepStrictEqual(r.codes, [0, 1, 0], r.errs.join('\n'));
    assert.match(r.errs[1] as string, /scope move: ALFRED_CODE_HISTORY could not be taken out of variables\.json \(unwritable\)/);
    const [, failed, done] = r.steps as unknown as State[];
    assert.strictEqual(failed?.scope, 'local');
    assert.strictEqual(done?.scope, 'project');
    assert.strictEqual(done?.env.ALFRED_CODE_HISTORY, '7');
    const control = (move(false).steps as unknown as State[])[1] as State;
    assert.deepStrictEqual(done?.vars, control.vars, 'the file the team commits is as a normal move leaves it');
    assert.strictEqual(done?.vars.History, '3', 'the seed, not the user\'s value');
    assert.strictEqual(done?.vars.DocsVersioning, 'git');
    assert.deepStrictEqual(done?.env, control.env);
});

test('a link to a read-only file that already holds nothing is kept, and no entry is said to stay', { skip: links.skip || readOnly.skip }, () =>
{
    const p = held('a.json', '{}\n', true);
    fs.chmodSync(p.target, 0o444);
    assert.strictEqual(jsonFile.dropEmptied(p.file, 'the entries', p), true, p.notes.join('\n'));
    assert.match(p.lines.join('\n'), /a\.json kept, emptied/);
    assert.deepStrictEqual(p.notes, []);

    const mode = held('.claude/settings.local.json', json({ env: { ALFRED_CODE_AUTO_RUN: '1' } }), true);
    fs.chmodSync(mode.target, 0o444);
    removeModes({ projectRoot: mode.root, log: mode.log });
    assert.doesNotMatch(mode.lines.join('\n'), /stay in it/);
    assert.match(mode.lines.join('\n'), /settings\.local\.json kept, emptied/);
});

test('the emptied .mcp.json of a prune: a link stays, and a read-only file is named', links, () =>
{
    const run = (p: ReturnType<typeof held>): void => dropEmptiedMcpJson(
        { retiredServers: { projectPruned: true }, mcpFile: p.file, log: p.log, note: p.note } as unknown as Parameters<typeof dropEmptiedMcpJson>[0],
        { data: { mcpServers: { one: SERVER } } } as unknown as Parameters<typeof dropEmptiedMcpJson>[1]);
    const linked = held('.mcp.json', json({ mcpServers: {} }), true);
    run(linked);
    assert.strictEqual(fs.lstatSync(linked.file).isSymbolicLink(), true);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(linked.target, 'utf8')), {});
    if (readOnly.skip) return;
    const closed = held('.mcp.json', json({ mcpServers: {} }), true);
    fs.chmodSync(closed.target, 0o444);
    run(closed);
    assert.match(closed.notes.join('\n'), /\.mcp\.json could not be changed \(EACCES\)/);
    assert.deepStrictEqual(closed.lines, []);
});

test('the emptied local file of the memory row: a link stays, and a read-only file keeps its row on record', links, () =>
{
    const run = (p: ReturnType<typeof held>, value: string): { row: unknown } =>
    {
        const ledger = { settings: { 'settings.local.json': { autoMemoryDirectory: memoryDir.rowHash(value, p.root) } } };
        const ctx = { configDir: path.join(p.root, 'account'), projectRoot: p.root, claudeDir: path.dirname(p.file), args: {}, ledger, log: p.log, note: p.note, memoryDirRow: undefined as unknown };
        memoryDir.step(ctx as unknown as Parameters<typeof memoryDir.step>[0], '.alfred/docs');
        return { row: ctx.memoryDirRow };
    };
    const value = path.join(TMP, 'memory');
    const linked = held('.claude/settings.local.json', json({ autoMemoryDirectory: value }), true);
    assert.deepStrictEqual(run(linked, value), { row: null });
    assert.strictEqual(fs.lstatSync(linked.file).isSymbolicLink(), true);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(linked.target, 'utf8')), {});
    if (readOnly.skip) return;
    const closed = held('.claude/settings.local.json', json({ autoMemoryDirectory: value }), true);
    fs.chmodSync(closed.target, 0o444);
    assert.deepStrictEqual(run(closed, value), { row: memoryDir.rowHash(value, closed.root) });
    assert.match(closed.notes.join('\n'), /settings\.local\.json could not be changed \(EACCES\)/);
    assert.doesNotMatch(closed.lines.join('\n'), /autoMemoryDirectory removed/);
});

test('a variables.json linked to a file git tracks is the team\'s: a local install leaves it, one linked outside git is written through', POSIX_ONLY, () =>
{
    for (const tracked of [true, false])
    {
        const at = (repo: string): string => path.join(repo, tracked ? 'team' : path.join('..', 'own'), 'vars.json');
        const r = seedRun('install', 'skill markdown-style\n', {
            args: ['--scope', 'local'],
            prepare: (repo) =>
            {
                fs.mkdirSync(path.dirname(at(repo)));
                fs.writeFileSync(at(repo), '{}\n');
                if (tracked) execFileSync('git', ['add', 'team/vars.json'], { cwd: repo });
                fs.mkdirSync(path.join(repo, '.alfred'));
                fs.symlinkSync(at(repo), path.join(repo, '.alfred', 'variables.json'));
            },
            inspect: (repo) => ({ target: fs.readFileSync(at(repo), 'utf8'), linked: fs.lstatSync(path.join(repo, '.alfred', 'variables.json')).isSymbolicLink(),
                local: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')) }),
        });
        assert.strictEqual(r.result.linked, true, r.out);
        if (tracked)
        {
            assert.strictEqual(r.result.target, '{}\n', r.out);
            assert.ok(Object.keys(r.result.local.env || {}).includes('ALFRED_CODE_HISTORY'), r.out);
        }
        else assert.ok(Object.keys(JSON.parse(r.result.target)).includes('History'), r.out);
    }
});

test('git is asked once for a file that is no link', (t) =>
{
    const file = path.join(fs.mkdtempSync(path.join(TMP, 'once-')), 'a.json');
    fs.writeFileSync(file, '{}\n');
    const spawn = t.mock.method(childProcess, 'spawnSync');
    syncBuiltinESMExports();
    heldByGit(file);
    const asked = spawn.mock.calls.filter((call) => (call.arguments[1] as string[]).includes('ls-files')).length;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.strictEqual(asked, 1);
});
