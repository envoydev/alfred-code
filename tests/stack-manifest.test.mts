// THE MANIFEST IS ONE FILE - and, since Phase 7b deleted the frozen shell twins, the ONLY file.
//
// Until Phase 7 the six lists the installers work from - skills, agents, rules, hooks, plugins and
// MCPs - were declared inline in both frozen shell twins (sh and ps1), about 273 lines each, and
// `build-manifest.js` extracted `meta/stack-manifest.json` out of the sh twin while refusing to
// write when the ps1 twin disagreed. Phase 7b deleted both twins (R33): there is nothing left to
// extract from or check agreement against, so `meta/stack-manifest.json` is now hand-edited
// directly, and this file stops being a twin-parity gate and becomes a plain SHAPE validator plus a
// sweep that keeps a deleted path from creeping back into a test or a script.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadManifest } from '../scripts/install/manifest.mts';

interface Floor { version: string; advisories: string[]; why: string }
interface PlanRow { id: string; active?: boolean; note?: string; marketplace?: string; floor?: Floor }
type FlooredRow = PlanRow & { floor: Floor };
interface ListedFile { [list: string]: unknown; retired?: Record<string, unknown> }
interface ManifestFile
{
    skills: { repo: unknown; name: unknown }[];
    agents: { file: unknown }[];
    rules: { file: unknown }[];
    hooks: { file: unknown; matcher: unknown }[];
    plugins: PlanRow[];
    mcps: { name: unknown; args: unknown }[];
    retired?: Record<string, unknown>;
}

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST = path.join(ROOT, 'meta', 'stack-manifest.json');

const SIX_LISTS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'mcps'] as const;
// The stack ships no MCP server since 2.10.1: the list is kept, and empty (lint check 53 holds it there).
const mayBeEmpty = (key: string): boolean => key === 'mcps';

test('stack-manifest: the file exists and carries the six lists', () =>
{
    assert.ok(fs.existsSync(MANIFEST), 'meta/stack-manifest.json is missing');
    const parsed: ListedFile = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    for (const key of SIX_LISTS)
    {
        const list = parsed[key];
        assert.ok(Array.isArray(list) && (list.length > 0 || mayBeEmpty(key)), `stack-manifest: the '${key}' list is missing or empty`);
    }
    assert.deepStrictEqual(parsed.mcps, [], 'no shipped server');
    assert.ok(parsed.retired && typeof parsed.retired === 'object', 'stack-manifest: no `retired` block');
    for (const key of SIX_LISTS)
        assert.ok(Array.isArray(parsed.retired[key]), `stack-manifest: retired.${key} is missing`);
});

test('stack-manifest: every row a list carries has the fields its own block needs', () =>
{
    const m: ManifestFile = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    for (const row of m.skills) { assert.strictEqual(typeof row.repo, 'string'); assert.strictEqual(typeof row.name, 'string'); }
    for (const row of m.agents) assert.strictEqual(typeof row.file, 'string');
    for (const row of m.rules) assert.strictEqual(typeof row.file, 'string');
    for (const row of m.hooks) { assert.strictEqual(typeof row.file, 'string'); assert.strictEqual(typeof row.matcher, 'string'); }
    for (const row of m.plugins) assert.strictEqual(typeof row.id, 'string');
    for (const row of m.mcps) { assert.strictEqual(typeof row.name, 'string'); assert.strictEqual(typeof row.args, 'string'); }
});

// 'shipped but not seeded' is a real state - an MCP server no stack seeds, a plugin parked because
// the installer adds it beside the core on every run (CORE_DEP_PLUGINS) rather than as a pick.
// Flattening it to 'absent' would silently drop the item from the catalog the guided walk offers,
// which is a different install, not a smaller file. The manifest's own convention - `active: false`
// survives, never dropped - is pinned here so a hand-edit cannot un-park a row by deleting it and
// losing the note, and a parked plugin row is exactly a companion the seed installs, nothing else.
test('stack-manifest: a parked row keeps its note, and the parked plugins are exactly the core companions', () =>
{
    const m: ManifestFile = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    const parked = m.plugins.filter((r) => r.active === false);
    const { CORE_DEP_PLUGINS } = require('../scripts/install/plugins-command.mts') as { CORE_DEP_PLUGINS: string[] };
    assert.deepStrictEqual(parked.map((r) => r.id).sort(), [...CORE_DEP_PLUGINS].sort(),
        'a parked plugin row is a companion the seed installs on every run - an optional pick is an ordinary row');
    for (const row of parked)
    {
        assert.ok(row.note && row.note.trim(), `parked plugin '${row.id}' has no note explaining why it is shipped but not seeded`);
    }
});

// R109: superpowers left the stack's picks in 2.0.0, so the manifest carries no row for it. It is no
// retirement: the installer names it in FORMER_PLUGINS, drops an old pick with one log line, and never
// uninstalls, disables or refreshes an installed copy - that copy is the user's own now.
test('stack-manifest: superpowers has no row, and the installer knows it as a former pick', () =>
{
    const m: ManifestFile = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    assert.ok(!m.plugins.some((r) => /^superpowers@/.test(r.id)), 'no manifest row - it is no stack pick');
    assert.ok(!(m.retired && JSON.stringify(m.retired).includes('superpowers')), 'and no retirement - an installed copy is never pruned');
    const { FORMER_PLUGINS } = require('../scripts/install/selection.mts') as typeof import('../scripts/install/selection.mts');
    assert.strictEqual(FORMER_PLUGINS.superpowers, '2.0.0', 'the release it left in');
});

// A plugin from a marketplace that is neither the official one nor this repo installs only once
// that marketplace is registered. The seed reads the manifest, so the source rides on the plugin
// row it serves - measured on the 1.0.0 release check, where a fresh account failed claude-hud with
// 'not found in marketplace'.
test('stack-manifest: a plugin from a third-party marketplace names the source it is registered from', () =>
{
    const m: ManifestFile = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    const claudeHud = m.plugins.find((r) => r.id === 'claude-hud@claude-hud');
    assert.ok(claudeHud, 'the claude-hud plugin row is missing');
    assert.strictEqual(claudeHud.marketplace, 'jarrodwatts/claude-hud');
    // 2.2.0: an optional pick (the user's ruling of 2026-10-06), so an active catalog row - no longer parked.
    assert.notStrictEqual(claudeHud.active, false, 'claude-hud is a pick, not a parked core companion');
    // PL-04 of the 2026-11-03 plugins audit: the safe floor is data on the row - status and update flag a row under it.
    assert.ok(claudeHud.floor, 'the claude-hud row carries a floor');
    assert.deepStrictEqual(claudeHud.floor && claudeHud.floor.version, '0.15.0');
    assert.deepStrictEqual(claudeHud.floor.advisories, ['GHSA-f7gq-pcm8-rxr4', 'GHSA-25hg-g83m-4w35']);
    assert.ok(typeof claudeHud.floor.why === 'string' && claudeHud.floor.why.length > 20, 'the floor says why');
    for (const r of m.plugins.filter((x): x is FlooredRow => Boolean(x.floor)))
    {
        assert.match(r.floor.version, /^\d+\.\d+\.\d+$/, `${r.id}: a floor is an x.y.z version`);
        assert.ok(Array.isArray(r.floor.advisories) && r.floor.advisories.every((a) => /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/.test(a)), `${r.id}: each advisory is a GHSA id`);
    }
});

// The seed (scripts/install/manifest.mts) is the ONE Node reader of the six lists - this proves it
// actually reads every one of them, in the spellings the rest of the install code depends on, off
// the manifest committed on disk (not a fixture).
test('stack-manifest: the seed (install/manifest.mts) reads every list off this file', () =>
{
    const m = loadManifest(ROOT);
    for (const key of SIX_LISTS) assert.ok(Array.isArray(m[key]) && (m[key].length > 0 || mayBeEmpty(key)), `install/manifest.mts loaded no '${key}'`);
    for (const key of SIX_LISTS) assert.ok(Array.isArray(m.retired[key]), `install/manifest.mts loaded no retired.${key}`);
    assert.ok(m.hooks.every((h) => h.includes('::')), 'hooks render as file::matcher::args');
    assert.ok(m.skills.every((s) => s.includes('|')), 'skills render as repo|name');
    assert.ok(m.mcps.every((s) => s.includes('|')), 'mcps render as name|args');
});

// Phase 7b (R33) deleted the frozen shell twins and their folder for good - they are not coming back
// for one more release the way Phase 7 froze them. Nothing shipped may point at that path again: a
// revived reference is either a leftover or a regression re-introducing it.
test('stack-manifest: the twins folder is gone, and no script or test names it', () =>
{
    assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'os')), 'the twins folder still exists - the frozen twins were supposed to be deleted');

    const SCAN_DIRS = ['scripts', 'tests', 'stack', 'setup-plugin', 'meta'];
    // The repo root is never walked (only its named directories are), so a root file - the instruction file's
    // own installer-layout prose named the deleted twins unmarked and the sweep missed it - is
    // checked explicitly by name instead.
    const SCAN_FILES = [...(require('../scripts/claude-docs.mts') as typeof import('../scripts/claude-docs.mts')).claudeDocFiles(), 'README.md', 'docs/install-footprint.md'];
    const TWIN_PATTERN = /scripts\/os\//;
    const offenders: string[] = [];
    const check = (full: string): void =>
    {
        const text = fs.readFileSync(full, 'utf8');
        if (TWIN_PATTERN.test(text)) offenders.push(path.relative(ROOT, full));
    };
    const walk = (dir: string): void =>
    {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { walk(full); continue; }
            // Every code and text kind the tree holds: a script, a test or a doc of any of them can name the deleted path.
            if (!/\.(js|cjs|mjs|ts|cts|mts|md|json|ps1)$/.test(entry.name)) continue;
            check(full);
        }
    };
    for (const d of SCAN_DIRS) walk(path.join(ROOT, d));
    for (const f of SCAN_FILES) check(path.join(ROOT, f));
    assert.deepStrictEqual(offenders, [], `these files name the deleted twins: ${offenders.join(', ')}`);
});
