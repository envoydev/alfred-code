// hud-statusline.js on input it did not write: a registry row of another shape, a statusLine that is not an object, and
// a catalog named on the command line. Every case runs against a throwaway account dir (hud-statusline-fixture.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applyHud, planHud } from '../scripts/hud-statusline-command.mts';
import { hudAccount } from './hud-statusline-fixture.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'hud-statusline.js');
// A moved plugins root in the developer's shell would move every throwaway account's cache.
delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-statusline-input-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
// A JSON file read back as an object; a file that holds anything else fails the case.
function readObject(file: string): Record<string, unknown>
{
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isObject(value)) assert.fail(`${file} holds no JSON object`);
    return value;
}

test('a registry row whose projectPath is not a string serves no project: the plan skips, and the CLI says so', () =>
{
    const project = path.join(TMP, `proj-${seq++}`);
    fs.mkdirSync(project, { recursive: true });
    const dir = hudAccount(TMP, { rows: [{ scope: 'project', projectPath: 5 }, { scope: 'local', projectPath: { at: project } }] });
    const plan = planHud({ configDir: dir, project, platform: 'darwin', runtime: process.execPath });
    assert.deepStrictEqual(plan.item, { state: 'skip', detail: 'claude-hud is not installed for this project or this account' });
    const run = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir, '--project', project], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP } });
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.strictEqual(run.stdout, 'hud: skipped - claude-hud is not installed for this project or this account\n');
});

test('a registry row that is a bare string counts as an install for the account', () =>
{
    const plan = planHud({ configDir: hudAccount(TMP, { rows: ['0.8.0'] }), platform: 'darwin', runtime: process.execPath });
    assert.strictEqual(plan.install.ok, true);
    assert.notStrictEqual(plan.item.state, 'skip');
});

test('a statusLine that is not an object is the user\'s own: labelled custom and kept as it was', () =>
{
    for (const statusLine of ['~/bin/line.sh', ['claude-hud'], null])
    {
        const dir = hudAccount(TMP, { settings: { statusLine } });
        const plan = planHud({ configDir: dir, platform: 'darwin', runtime: process.execPath });
        assert.strictEqual(plan.statusLine.state, 'foreign', JSON.stringify(statusLine));
        assert.strictEqual(plan.statusLine.label, 'custom');
        applyHud(plan);
        assert.deepStrictEqual(readObject(path.join(dir, 'settings.json')).statusLine, statusLine, 'kept as it was');
    }
});

test('CLI: a readable --catalog is the row the run applies', () =>
{
    const dir = hudAccount(TMP);
    const catalog = path.join(TMP, `catalog-${seq++}.json`);
    fs.writeFileSync(catalog, JSON.stringify({ plugins: { 'claude-hud': { targets: [{ file: 'plugins/claude-hud/config.json', settings: { lineLayout: 'expanded' } }] } } }));
    const run = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir, '--catalog', catalog], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP } });
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.strictEqual(readObject(path.join(dir, 'plugins', 'claude-hud', 'config.json')).lineLayout, 'expanded', 'the named catalog\'s value, not the compact one of meta/plugin-settings.json');
    const statusLine = readObject(path.join(dir, 'settings.json')).statusLine;
    assert.ok(isObject(statusLine) && !('refreshInterval' in statusLine), 'the named catalog has no settings.json target, so no refresh interval');
});

// B29-HC-13 (audit 2026-12-04): a --catalog of another JSON shape reached a cast and crashed the CLI with a stack.
test('CLI: a --catalog of another shape exits 2 with the usage line and writes nothing', () =>
{
    const shapes: Record<string, unknown> = { empty: {}, 'plugins is a string': { plugins: 'x' }, 'the row is a number': { plugins: { 'claude-hud': 5 } }, 'targets is not an array': { plugins: { 'claude-hud': { targets: 'x' } } }, 'a target is null': { plugins: { 'claude-hud': { targets: [null] } } }, 'a target is a number': { plugins: { 'claude-hud': { targets: [5] } } }, 'a target has no file': { plugins: { 'claude-hud': { targets: [{}] } } }, 'a target file is not a string': { plugins: { 'claude-hud': { targets: [{ file: 5 }] } } }, 'an array': [] };
    for (const [name, doc] of Object.entries(shapes))
    {
        const dir = hudAccount(TMP);
        const listing = (): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();
        const before = listing();
        const catalog = path.join(TMP, `catalog-${seq++}.json`);
        fs.writeFileSync(catalog, JSON.stringify(doc));
        const run = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir, '--catalog', catalog], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP } });
        assert.strictEqual(run.status, 2, `${name}: ${run.stdout}${run.stderr}`);
        assert.match(run.stdout, /^hud: --catalog .* is not a plugin-settings catalog - nothing written; usage: /, name);
        assert.doesNotMatch(run.stderr, /TypeError|\n\s+at /, `${name}: no stack`);
        assert.deepStrictEqual(listing(), before, `${name}: no file written`);
    }
});

test('CLI: a --catalog with no claude-hud row is read as a row with no targets', () =>
{
    const dir = hudAccount(TMP);
    const catalog = path.join(TMP, `catalog-${seq++}.json`);
    fs.writeFileSync(catalog, JSON.stringify({ plugins: {} }));
    const run = spawnSync(process.execPath, [SCRIPT, '--config-dir', dir, '--catalog', catalog], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP } });
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
});
