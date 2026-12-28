// Phase 7b (R33) deleted the frozen shell twins (.sh, .ps1): this file used to drive
// them directly (--print-plan / --installed-only selection filtering, hook adoption on update, the
// empty-.claude guard, a Hidden .claude tree under pwsh) as a real subprocess for both. That logic is
// unit-tested against the Node seed's own selection module in install-selection.test.mts (filter, plan,
// derive, adopt-hooks, adopt-always, read-back, addLines/closeLines/dropLines - all already green,
// seed-only, no subprocess). What remains here is the environment catalog - meta/environment.json -
// which was never twin-specific: it is read directly, with no installer subprocess in the loop.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

const require = createRequire(import.meta.url);

interface EnvValidate
{
    type: string;
    min?: number;
    max?: number;
    off?: string;
    values?: string[];
    follow?: string;
}
interface EnvRow
{
    key: string;
    default: string;
    what: string;
    validate: EnvValidate;
    written?: boolean;
    ask?: boolean;
    seed?: boolean;
    flag?: string;
    asked_with?: string;
    group_off?: string;
    renamed_from?: string;
}
interface EnvCatalog { env: EnvRow[] }
interface EnvMigration
{
    id: string;
    detect: { settings_env_key?: string };
    rename_settings_env?: { from: string; to: string };
}

// --- the environment catalog (meta/environment.json) ------------------------------------------
// One list for the settings.json env block: setup asks its rows, configure changes them, validate
// reconciles them, the installers seed them. The lint pins catalog <-> installer parity; these
// pin the catalog's own shape and the rename wiring, so a bad row fails here with a name.
test('environment catalog: every row is askable, seeded and shaped', () =>
{
    const cat: EnvCatalog = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8'));
    // 'tokens' is an absolute per-message token count with 0 meaning off - the fresh-session
    // triggers, which replaced a percentage that the clamps made inert at its own default.
    // 'window' is a context-window SIZE in tokens: no off value, since a window of 0 is not a window.
    // 'csv' is a comma-separated name list whose EMPTY default means 'nothing switched off' -
    // ALFRED_CODE_HOOKS_OFF, which replaced the walk's hooks layer once the set stopped being copied.
    // 'absolute-path' is a resolved filesystem path the install WRITES rather than asks -
    // ALFRED_CODE_MEMORY_DB, the channel a plugin MCP entry cannot expand and its launcher reads.
    // 'hours' is a duration the idle-gap offer reads with parseFloat: decimals allowed, 0 meaning off.
    // 'int' is a whole number in min..max - a count, never a percent (ALFRED_CODE_SCORING_ROUNDS).
    // 'text' is one line of free text up to max characters, empty by default (the two experience values).
    const TYPES = new Set(['percent', 'enum', 'relative-path', 'absolute-path', 'int-or-auto', 'tokens', 'window', 'csv', 'hours', 'int', 'text']);
    assert.ok(cat.env.length >= 5, 'the catalog carries the stack env values');
    for (const row of cat.env)
    {
        assert.match(row.key, /^ALFRED_CODE_[A-Z0-9_]+$/, `${row.key} is an env key`);
        assert.strictEqual(typeof row.default, 'string', `${row.key} has a string default`);
        assert.ok(row.what && row.what.length > 20, `${row.key} explains itself in plain words`);
        assert.ok(TYPES.has(row.validate.type), `${row.key} has a validate shape the walks can check`);
        // A WRITTEN row mirrors a choice the run just made into the file a plugin launcher reads, so
        // it is never asked on the environment screen - the question that owns it is elsewhere
        // (--memory-level), and asking twice would let the two answers disagree.
        if (row.written) { assert.strictEqual(row.ask, false, `${row.key} is written by the install, so it is not asked`); }
        // A seed:false row is never written into a project, so an answer to it would land nowhere.
        // A row with a `flag` (ALFRED_CODE_AUTO_COMPACT since 3.11.0) is the installer's own: the answer goes to that flag,
        // never a seed (lint check 3626 reads it the same way). A never-seeded row's empty default is 'not set' - the
        // mode keys (3.11.0), which only a typed command writes.
        if (row.seed === false && !row.flag) { assert.strictEqual(row.ask, false, `${row.key} is never written, so it is not asked`); }
        if (row.validate.type === 'enum' && !(row.seed === false && row.default === '')) { assert.ok(row.validate.values?.includes(row.default), `${row.key} default is one of its own values`); }
        if (row.validate.type === 'percent')
        {
            const n = Number(row.default);
            const { min, max } = row.validate;
            assert.ok(min !== undefined && max !== undefined, `${row.key} has a percent range`);
            const inRange = n >= min && n <= max;
            assert.ok(inRange || row.default === row.validate.off, `${row.key} default is inside its own range (or is its off value)`);
        }
        if (row.validate.type === 'int')
        {
            const n = Number(row.default);
            const { min, max } = row.validate;
            assert.ok(min !== undefined && max !== undefined, `${row.key} has an int range`);
            assert.ok(Number.isInteger(n) && n >= min && n <= max, `${row.key} default is a whole number in its own range`);
        }
        if (row.validate.type === 'csv' && row.validate.values)
        {
            for (const item of row.default.split(',').map((s) => s.trim()).filter(Boolean))
                assert.ok(row.validate.values?.includes(item), `${row.key} default item ${item} is one of its own values`);
        }
        // a token count is an absolute trigger the hook reads with parseInt: anything negative or
        // unparseable falls back to the default, and 0 is the real answer 'this tier is off' - so
        // the catalog must accept 0 and never declare a floor the runtime would not honour
        if (row.validate.type === 'tokens')
        {
            const n = Number(row.default);
            assert.ok(Number.isInteger(n) && n >= 0, `${row.key} default is a whole token count`);
            assert.strictEqual(row.validate.min, 0, `${row.key} accepts 0 - the hook reads it as off, not as invalid`);
            assert.strictEqual(row.validate.off, '0', `${row.key} documents 0 as its off switch`);
        }
        // an hour count (the idle-gap offer) takes decimals; 0 is its off switch. Its default may be the word the row's
        // `follow` names instead (usage audit 2026-11-03 U16: `cache`, the wait the prompt cache's own life sets) - the
        // one word the hook reads as no hour count, which the engine's AFTER_HOURS_FOLLOW spells
        if (row.validate.type === 'hours')
        {
            const n = Number(row.default);
            assert.ok((Number.isFinite(n) && n >= 0) || (row.validate.follow && row.default === row.validate.follow),
                `${row.key} default is a non-negative hour count, or the follow word its validate names`);
            assert.strictEqual(row.validate.off, '0', `${row.key} documents 0 as its off switch`);
            if (row.validate.follow)
            {
                const eng = require('../stack/hooks/fresh-session.mts') as typeof import('../stack/hooks/fresh-session.mts');
                assert.strictEqual(row.validate.follow, eng.AFTER_HOURS_FOLLOW, `${row.key} follows the word the engine spells`);
                assert.strictEqual(eng.afterHoursOf({ [row.key]: row.validate.follow }), null, `${row.key}: the follow word reads as no hour count`);
            }
        }
        if (row.validate.type === 'window')
        {
            const n = Number(row.default);
            const { min } = row.validate;
            assert.ok(min !== undefined, `${row.key} has a window floor`);
            assert.ok(Number.isInteger(n) && n >= min, `${row.key} default is a whole window size at or above its floor`);
            assert.ok(!('off' in row.validate), `${row.key} has no off value - removing the key is how it stops applying`);
        }
        if (row.asked_with) { assert.ok(cat.env.some(r => r.key === row.asked_with), `${row.key} rides along with a row that exists`); }
        // `group_off` makes a row the OWNER of a whole feature: setup and configure ask it as one
        // question with a 'do not use it' answer that writes this value to the row AND to every
        // row riding with it, so an off answer can never leave half a feature switched on.
        if (row.group_off)
        {
            assert.ok(row.ask && !row.asked_with, `${row.key} owns its question - a group_off row is asked, never a rider`);
            const riders = cat.env.filter(r => r.asked_with === row.key);
            assert.ok(riders.length > 0, `${row.key} carries group_off but nothing rides with it`);
            for (const r of riders) { assert.ok(!r.validate || r.validate.off === row.group_off, `${r.key} reads ${row.group_off} as off, like the row it rides with`); }
        }
    }
});

test('catalog: the scoring rows carry the validate shapes the walks check', () =>
{
    const cat: EnvCatalog = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8'));
    const v = (k: string) =>
    {
        const row = cat.env.find((r) => r.key === k);
        assert.ok(row !== undefined, `${k} is a catalog row`);
        return row.validate;
    };
    assert.deepStrictEqual(v('ALFRED_CODE_SCORING'), { type: 'enum', values: ['0', '1'] });
    assert.deepStrictEqual(v('ALFRED_CODE_SCORING_LEVEL'), { type: 'percent', min: 60, max: 100 });
    assert.deepStrictEqual(v('ALFRED_CODE_SCORING_OUTPUTS'), { type: 'csv', values: ['designer-plan', 'root-cause', 'inline-plan'] });
    assert.deepStrictEqual(v('ALFRED_CODE_SCORING_ROUNDS'), { type: 'int', min: 1, max: 10 });
    assert.ok(!('values' in v('ALFRED_CODE_HOOKS_OFF')), 'the one csv row of today is unchanged');
});

test('environment catalog: a renamed key is declared on both sides', () =>
{
    const cat: EnvCatalog = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8'));
    const migrations: { migrations: EnvMigration[] } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'migrations.json'), 'utf8'));
    const renames = migrations.migrations.filter((m): m is EnvMigration & { rename_settings_env: { from: string; to: string } } => Boolean(m.rename_settings_env));
    for (const m of renames)
    {
        const row = cat.env.find(r => r.key === m.rename_settings_env.to);
        assert.ok(row, `${m.id} renames into a key the catalog owns`);
        assert.strictEqual(row.renamed_from, m.rename_settings_env.from, `${row.key} records the old spelling validate looks for`);
        assert.strictEqual(m.detect.settings_env_key, m.rename_settings_env.from, `${m.id} detects the key it renames`);
    }
    // the other side: a catalog row naming an old spelling has the rename that moves it
    for (const row of cat.env.filter(r => r.renamed_from))
        assert.ok(renames.some(m => m.rename_settings_env.to === row.key && m.rename_settings_env.from === row.renamed_from), `${row.key} names renamed_from with no rename entry`);
});

// The project split (spec 2026-10-29 section 3): an update re-spells every awareness doc the capture wrote - the run book
// under its new name and its old one, and the two new docs beside it; never the user's own file.
test('awarenessDocs: the split docs and the run book under either name', () =>
{
    const { awarenessDocs } = require('../scripts/install/selection.mts') as typeof import('../scripts/install/selection.mts');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selection-aware-'));
    try
    {
        const names = ['AGENTS-AWARENESS.md', 'PROJECT-INFO-AWARENESS.md', 'RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md', 'RESOURCES-AWARENESS.md', 'RELATED-PROJECTS-AWARENESS.md', 'USER-AWARENESS.md'];
        fs.mkdirSync(path.join(root, 'docs', 'awareness'), { recursive: true });
        for (const n of names) fs.writeFileSync(path.join(root, 'docs', 'awareness', n), 'x\n');
        assert.deepStrictEqual(awarenessDocs(root, 'docs').map((f) => path.basename(f)), names.filter((n) => n !== 'USER-AWARENESS.md'));
        assert.deepStrictEqual(awarenessDocs(root, 'docs', { agentsOnly: true }).map((f) => path.basename(f)), ['AGENTS-AWARENESS.md']);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Workspace stage 4c, Task 4: the rule loader and the config guard are locked hooks - no selection leaves them out.
test('selection: applySelection keeps both locked hooks when the picked set names other hooks only', () =>
{
    const { applySelection, LOCKED_HOOKS, lockedLines } = require('../scripts/install/selection.mts') as typeof import('../scripts/install/selection.mts');
    assert.deepStrictEqual(LOCKED_HOOKS, ['rules-session', 'guard-config-protection']);
    const lists = { hooks: ['guard-ungated-commit.js::Bash', 'rules-session.js::SessionStart', 'rules-session.js::Read', 'guard-config-protection.js::Write', 'guard-secret-value.js::Bash'] };
    assert.deepStrictEqual(applySelection(lists, new Set(['hook guard-ungated-commit'])).hooks, lists.hooks.filter((e) => !e.startsWith('guard-secret-value')));
    assert.deepStrictEqual(applySelection(lists, new Set(['hook none'])).hooks, lists.hooks.filter((e) => /^(rules-session|guard-config-protection)\./.test(e)));
    assert.deepStrictEqual(applySelection(lists, new Set(['skill x'])).hooks, lists.hooks, 'an unanswered hooks layer keeps every hook');
    assert.ok(lockedLines({}).has('hook rules-session') && lockedLines({}).has('hook guard-config-protection'));
});

const HOOKS_COPY = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };
const settingsText = (repo: string) => ['settings.json', 'settings.local.json'].map((f) => { try { return fs.readFileSync(path.join(repo, '.claude', f), 'utf8'); } catch { return ''; } }).join('\n');

test('install: a selection file whose hooks layer leaves both locked hooks out still copies and wires them on the copy route', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', 'skill markdown-style\nhook guard-ungated-commit\n', { env: HOOKS_COPY,
        inspect: (repo) => ({ files: ['rules-session.js', 'guard-config-protection.js', 'guard-secret-value.js'].map((f) => fs.existsSync(path.join(repo, '.claude', 'hooks', f))), wired: settingsText(repo) }) });
    assert.deepStrictEqual(result.files, [true, true, false]);
    assert.match(result.wired, /rules-session\.js/);
    assert.match(result.wired, /guard-config-protection\.js/);
});

test('selection: a drop of hook rules-session or hook guard-config-protection is refused like a locked rule', POSIX_ONLY, () =>
{
    for (const env of [{}, HOOKS_COPY])
    {
        const { outs, result } = seedRun(['install', 'update'], 'skill markdown-style\n', { env,
            args: [[], ['--installed-only', '--drop', 'hook rules-session', '--drop', 'hook guard-config-protection']], inspect: (repo) => settingsText(repo) });
        const dropOut = outs[1];
        assert.ok(dropOut !== undefined, 'the update step ran');
        for (const h of ['rules-session', 'guard-config-protection']) assert.match(dropOut, new RegExp(`--drop hook ${h} not applied - locked`));
        if (env === HOOKS_COPY) for (const f of ['rules-session.js', 'guard-config-protection.js']) assert.ok(result.includes(f), f);
        else assert.doesNotMatch(result, /ALFRED_CODE_HOOKS_OFF[^\n]*(rules-session|guard-config-protection)/);
    }
});

test('install: rules-session named in the off-list is reported in one line, and a disableAllHooks true in each settings file the session reads is named', POSIX_ONLY, () =>
{
    const put = (file: string, body: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(body)); };
    const { outs } = seedRun(['install', 'update'], 'skill markdown-style\n', {
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            // Mode v2 stage 2: the install wrote its rows to settings.local.json and no settings.json - both are laid over.
            const read = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
            const localFile = path.join(repo, '.claude', 'settings.local.json');
            const local = read(localFile);
            put(localFile, { ...local, disableAllHooks: true, env: { ...(local.env || {}), ALFRED_CODE_HOOKS_OFF: 'rules-session' } });
            const project = read(path.join(repo, '.claude', 'settings.json'));
            put(path.join(repo, '.claude', 'settings.json'), { ...project, disableAllHooks: true });
            put(path.join(path.dirname(repo), 'acct', 'settings.json'), { disableAllHooks: true });
            return null;
        } });
    const updateOut = outs[1];
    assert.ok(updateOut !== undefined, 'the update step ran');
    assert.match(updateOut, /rules: rules-session is named in the off-list - it carries the project's rules and still runs; leave a rule out with ignore rule/);
    for (const f of ['\\.claude/settings\\.json', '\\.claude/settings\\.local\\.json', 'acct/settings\\.json']) assert.match(updateOut, new RegExp(`rules: disableAllHooks is true in \\S*${f}`), f);
});

// Stage 3's final review, finding 9: the compact key's description said a `0` lets Claude Code compact at its own point,
// when the mode writer turns a typed `0` into `autoCompactEnabled: false`; the start hook's manifest note still told the
// v1 story (a session stamp and a per-session switch file).
test('the compact key and the start hook describe the mode block as it works', () =>
{
    const root = path.join(import.meta.dirname, '..');
    const cat: EnvCatalog = JSON.parse(fs.readFileSync(path.join(root, 'meta', 'environment.json'), 'utf8'));
    const compactRow = cat.env.find((r) => r.key === 'ALFRED_CODE_AUTO_COMPACT');
    assert.ok(compactRow !== undefined, 'the compact key is a catalog row');
    const what = compactRow.what;
    assert.doesNotMatch(what, /Unset or `0`/, 'unset and 0 are not the same');
    assert.match(what, /`0`[^.]*`autoCompactEnabled: false`/, 'a typed 0 turns Claude Code\'s own compaction off');
    const manifest = fs.readFileSync(path.join(root, 'meta', 'stack-manifest.json'), 'utf8');
    assert.doesNotMatch(manifest, /AUTO-COMPACT-<session>|writes or deletes the session's AUTO stamp/);
});
