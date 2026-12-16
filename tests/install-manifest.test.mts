// THE MANIFEST LOADER - Phase 7, T4b; twin comparison removed in Phase 7b (R33).
//
// Until Phase 7b, one assertion here proved the loader rendered character-for-character what the sh
// twin declared. The twins are deleted now (`tests/stack-manifest.test.mts` covers that), so
// `meta/stack-manifest.json` is the only copy of the six lists left - there is nothing left to drift
// FROM. What remains here is the loader's own contract: the rendered spellings every later layer of
// the install depends on, active-vs-parked filtering, and the retired-block defaults.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { hookName, loadManifest } from '../scripts/install/manifest.mts';

const ROOT = path.join(import.meta.dirname, '..');

// A fixture, not the shipped manifest: which plugin is parked changes with the release (R72 took
// superpowers out of it), the loader's contract does not.
test('manifest: an active:false row is SHIPPED but not seeded', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-parked-'));
    try
    {
        fs.mkdirSync(path.join(dir, 'meta'));
        fs.writeFileSync(path.join(dir, 'meta', 'stack-manifest.json'), JSON.stringify({
            plugins: [{ id: 'companion@elsewhere', active: false, note: 'installed beside the core' }, { id: 'pick@elsewhere' }],
        }));
        const m = loadManifest(dir);
        assert.deepStrictEqual(m.plugins, ['pick@elsewhere'], 'the parked row is not seeded');
        assert.deepStrictEqual(m.catalogs.plugins, ['companion@elsewhere', 'pick@elsewhere'], 'and it stays in the catalog - the stamp and --installed-only both read it');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('manifest: the hook and mcp CATALOGS are never narrowed', () =>
{
    const m = loadManifest(ROOT);
    assert.deepStrictEqual(m.catalogs.hooks, m.hooks, 'no hook is parked today, so the two lists must match exactly');
    assert.strictEqual(m.catalogs.mcps.length, (m.rows.mcps || []).length);
});

test('manifest: a hook wired on two events is two entries and one file', () =>
{
    const m = loadManifest(ROOT);
    const stop = m.hooks.filter((h) => h.startsWith('guard-stop-contract.js::'));
    assert.ok(stop.length >= 2, stop.join(' | '));
    assert.ok(stop.some((h) => h.includes('::@Stop::')), stop.join(' | '));
    assert.ok(stop.some((h) => /::AskUserQuestion::/.test(h)), stop.join(' | '));
});

test('manifest: a manifest with no retired block, or a partial one, prunes nothing it does not name', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-retired-'));
    try
    {
        fs.mkdirSync(path.join(dir, 'meta'));
        const file = path.join(dir, 'meta', 'stack-manifest.json');
        fs.writeFileSync(file, JSON.stringify({ skills: [], agents: [], rules: [], hooks: [], plugins: [], mcps: [] }));
        assert.deepStrictEqual(loadManifest(dir).retired, { skills: [], agents: [], rules: [], hooks: [], mcps: [], plugins: [] });
        fs.writeFileSync(file, JSON.stringify({ skills: [], agents: [], rules: [], hooks: [], plugins: [], mcps: [], retired: { plugins: ['ponytail'] } }));
        const r = loadManifest(dir).retired;
        assert.deepStrictEqual(r.plugins, ['ponytail']);
        assert.deepStrictEqual(r.agents, []);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// S13-4: one hookName for the installer and derive-state - the file name of a catalog row, without its `.js`.
test('hookName: the file of a `<file>::<matcher>::<event>` row without .js, and a bare name unchanged', () =>
{
    assert.strictEqual(hookName('guard-secret-value.js::Bash::PreToolUse'), 'guard-secret-value');
    assert.strictEqual(hookName('docs.js'), 'docs');
    assert.strictEqual(hookName('layout-memory'), 'layout-memory');
    assert.strictEqual(hookName(''), '');
});
