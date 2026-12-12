import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { planFor, applyTargets, report, leaves, atPath, setLeaf, main } from '../scripts/plugin-settings-command.mts';

interface HudTarget
{
    file: string;
    requires_path?: string;
    settings: Record<string, unknown>;
    on_platform?: Record<string, Record<string, unknown>>;
    chosen_by?: Record<string, string>;
    why: Record<string, string>;
}
interface HudRow
{
    verified: string;
    scope: string;
    targets: HudTarget[];
}
type Planned = ReturnType<typeof planFor>[number];

const require = createRequire(import.meta.url);
const CATALOG = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-settings.json'), 'utf8')) as { plugins: Record<string, HudRow> };

// A looked-up item that must be there: the test fails at the lookup, never on a value read from nothing.
function present<T>(value: T | undefined, what = 'the item'): T
{
    assert.ok(value !== undefined, `${what} exists`);
    return value;
}
const skipReason = (target: Planned): string =>
{
    assert.ok(target.skipped !== null, 'the target was skipped');
    return target.skipped;
};
const hudRow = (): HudRow => present(CATALOG.plugins['claude-hud'], 'the claude-hud row');

// Every case's dir lives under ONE root, removed when the file's tests end.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-settings-'));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let seq = 0;
function tmp(): string
{
    const dir = path.join(ROOT, `case-${seq++}`);
    fs.mkdirSync(dir);
    return dir;
}
const baks = (dir: string): string[] => fs.readdirSync(dir).filter((n) => n.startsWith('settings.json.bak.')).sort();

const ENTRY = {
    targets: [
        { file: 'plugins/x/config.json', settings: { display: { a: true, b: true }, top: 1 } },
        { file: 'settings.json', requires_path: 'statusLine', settings: { statusLine: { refreshInterval: 5 } } },
    ],
};

test('leaves flattens to dotted keys; atPath/setLeaf address them', () => {
    assert.deepStrictEqual(leaves({ a: { b: 1 }, c: [1, 2] }), [['a.b', 1], ['c', [1, 2]]]);
    assert.strictEqual(atPath({ a: { b: 2 } }, 'a.b'), 2);
    assert.strictEqual(atPath({ a: {} }, 'a.b.c'), undefined, 'a missing path is undefined, never a throw');
    const doc = {};
    setLeaf(doc, 'a.b.c', true);
    assert.deepStrictEqual(doc, { a: { b: { c: true } } });
});

test('a missing target file is planned as create-and-add; requires_path gates the other', () => {
    const dir = tmp();
    const plan = planFor(ENTRY, dir);
    assert.strictEqual(present(plan[0]).exists, false);
    assert.deepStrictEqual(present(plan[0]).rows.map(r => r.status), ['missing', 'missing', 'missing']);
    // the statusLine block belongs to the plugin's own setup - never invented here
    assert.match(skipReason(present(plan[1])), /no `statusLine`/);
    assert.strictEqual(applyTargets(plan, false).written, 1, 'only the un-gated target is written');
    assert.ok(!fs.existsSync(path.join(dir, 'settings.json')), 'the gated file is not created');
});

test('apply is ADD-ONLY: a value the user already chose is kept and reported, not overwritten', () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'plugins', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugins', 'x', 'config.json'), JSON.stringify({ display: { a: false, mine: 'keep' }, other: 1 }));
    applyTargets(planFor(ENTRY, dir), false);

    const doc = JSON.parse(fs.readFileSync(path.join(dir, 'plugins', 'x', 'config.json'), 'utf8'));
    assert.strictEqual(doc.display.a, false, 'the differing value survives an apply');
    assert.strictEqual(doc.display.b, true, 'the missing one is added');
    assert.strictEqual(doc.display.mine, 'keep', 'a key outside the catalog is never touched');
    assert.strictEqual(doc.other, 1);

    // --replace is the explicit opt-in
    applyTargets(planFor(ENTRY, dir), true);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'plugins', 'x', 'config.json'), 'utf8')).display.a, true);
});

test('a gated target with the block present is patched in place', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'hud' }, model: 'opus' }));
    applyTargets(planFor(ENTRY, dir), false);

    const doc = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.deepStrictEqual(doc.statusLine, { type: 'command', command: 'hud', refreshInterval: 5 });
    assert.strictEqual(doc.model, 'opus', 'the rest of settings.json is untouched');
});

test('the claude-hud row carries the compact single-line layout: lineLayout compact, showSeparators false, each with a why', () => {
    const hud = hudRow();
    const config = present(hud.targets[0]);
    // claude-hud 0.15.0 src/schema.ts: lineLayout "compact" is the single line, showSeparators its rule (0.8.0-0.14's
    // commands/configure.md called the pair the Compact preset).
    assert.strictEqual(config.settings.lineLayout, 'compact');
    assert.strictEqual(config.settings.showSeparators, false);
    assert.match(hud.verified, /src\/schema\.ts/, 'the layout is cited where it was read');
    assert.match(hud.verified, /mergeConfig/, 'and the keys where the plugin reads them');
    // src/config.ts migrateLegacyLayout: a legacy `layout` key is migrated only while `lineLayout` is absent,
    // so adding lineLayout would silently override that older choice.
    assert.deepStrictEqual(config.chosen_by, { lineLayout: 'layout', showSeparators: 'layout' });
});

test('a layout the user already chose is kept: an expanded lineLayout, or the legacy layout key', () => {
    const hud = hudRow();
    const onlyConfig = { targets: [present(hud.targets[0])] };
    const file = (dir: string): string => path.join(dir, 'plugins', 'claude-hud', 'config.json');
    const seed = (doc: unknown): string => { const dir = tmp(); fs.mkdirSync(path.dirname(file(dir)), { recursive: true }); fs.writeFileSync(file(dir), JSON.stringify(doc)); return dir; };

    const expanded = seed({ lineLayout: 'expanded' });
    const rows = present(planFor(onlyConfig, expanded)[0]).rows;
    assert.strictEqual(present(rows.find((r) => r.key === 'lineLayout')).status, 'differs');
    applyTargets(planFor(onlyConfig, expanded), false);
    assert.strictEqual(JSON.parse(fs.readFileSync(file(expanded), 'utf8')).lineLayout, 'expanded');

    const legacy = seed({ layout: 'separators' });
    const plan = planFor(onlyConfig, legacy);
    for (const key of ['lineLayout', 'showSeparators'])
    {
        const row = present(present(plan[0]).rows.find((r) => r.key === key));
        assert.strictEqual(row.status, 'differs', `${key}: the legacy layout counts as chosen`);
        assert.strictEqual(row.via, 'layout');
    }
    applyTargets(plan, false);
    const doc = JSON.parse(fs.readFileSync(file(legacy), 'utf8'));
    assert.ok(!('lineLayout' in doc) && !('showSeparators' in doc), 'neither key is added over the legacy choice');
    assert.strictEqual(doc.layout, 'separators');
    assert.strictEqual(doc.display.showCost, true, 'the rest of the row still lands');
    assert.match(report(['claude-hud'], { 'claude-hud': plan }, {}).text, /differs\s+lineLayout -> "compact" \(now: layout "separators"\)/);
});

test('an unreadable target file is skipped and left as it is, never overwritten', () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'plugins', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugins', 'x', 'config.json'), '{ broken');
    const plan = planFor(ENTRY, dir);
    assert.match(skipReason(present(plan[0])), /plugins\/x\/config\.json is not valid JSON - left as it is/);
    applyTargets(plan, true);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'plugins', 'x', 'config.json'), 'utf8'), '{ broken');
});

test('the shipped catalog only recommends keys the plugin actually reads', () => {
    // Not a guess: every row names the version and file its keys were read from, and the guided
    // substep offers exactly these - a key the plugin does not read is a silent no-op.
    const hud = hudRow();
    assert.ok(hud, 'claude-hud has a row');
    assert.match(hud.verified, /claude-hud \d+\.\d+\.\d+/, 'the row names the verified version');
    assert.strictEqual(hud.scope, 'account');
    const files = hud.targets.map(t => t.file);
    assert.deepStrictEqual(files, ['plugins/claude-hud/config.json', 'settings.json']);
    assert.strictEqual(present(hud.targets[1]).requires_path, 'statusLine', 'the settings.json patch is gated');
    for (const t of hud.targets)
    {
        for (const group of Object.keys(t.settings)) assert.ok(t.why[group], `${t.file}: the '${group}' group carries a why`);
    }
});

test('a file that breaks between plan and apply is left as it is', () => {
    const dir = tmp();
    const file = path.join(dir, 'plugins', 'x', 'config.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ display: { a: false } }));
    const plan = planFor(ENTRY, dir);
    const first = present(plan[0]);
    assert.ok(!first.skipped && first.rows.some((r) => r.status === 'missing'), 'planned while the file was fine');
    fs.writeFileSync(file, '{ broken');
    assert.strictEqual(applyTargets(plan, true).written, 0);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ broken');
});

test('the account settings.json is copied to settings.json.bak.<time> before it is patched, once per run - never when it is not written', () => {
    const dir = tmp();
    const file = path.join(dir, 'settings.json');
    const before = JSON.stringify({ statusLine: { type: 'command', command: 'hud' } });
    fs.writeFileSync(file, before);
    const applied = applyTargets(planFor(ENTRY, dir), false, { now: new Date(2026, 0, 2, 3, 4, 5) });
    const backupFile = `${file}.bak.20260102-030405`;
    assert.strictEqual(applied.backup, backupFile);
    assert.strictEqual(fs.readFileSync(backupFile, 'utf8'), before);
    assert.match(report(['x'], { x: planFor(ENTRY, dir) }, { applied }).text, new RegExp(`\\nbackup: ${backupFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    // A re-run: nothing to write, nothing copied.
    assert.strictEqual(applyTargets(planFor(ENTRY, dir), false, { now: new Date(2026, 0, 2, 3, 9, 0) }).backup, null);
    assert.deepStrictEqual(baks(dir), ['settings.json.bak.20260102-030405']);
    // A run that already copied it (hud-statusline.js, before its statusLine write) copies nothing more.
    fs.writeFileSync(file, before);
    assert.strictEqual(applyTargets(planFor(ENTRY, dir), false, { done: true }).backup, null);
    assert.deepStrictEqual(baks(dir), ['settings.json.bak.20260102-030405']);
});

test('a backup that cannot be made throws before ANY target is written', () => {
    const dir = tmp();
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ statusLine: { type: 'command', command: 'hud' } }));
    const copy = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
    assert.throws(() => applyTargets(planFor(ENTRY, dir), false, { copy }), (e: unknown) => (e as { backup?: boolean }).backup === true && /could not back up .*settings\.json \(EACCES\)/.test((e as Error).message));
    assert.ok(!fs.existsSync(path.join(dir, 'plugins', 'x', 'config.json')), 'the earlier target is not written either');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).statusLine.refreshInterval, undefined);
});

test('CLI --apply: the account settings.json is backed up before the patch and the report names the copy', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'hud' } }));
    const lines: string[] = [];
    const log = console.log;
    console.log = (s: unknown) => lines.push(String(s));
    let code: number;
    try { code = main(['--config-dir', dir, '--plugin', 'claude-hud', '--apply']); }
    finally { console.log = log; }
    assert.strictEqual(code, 0);
    assert.strictEqual(baks(dir).length, 1);
    assert.match(lines.join('\n'), /\nbackup: .*settings\.json\.bak\.\d{8}-\d{6}$/);
});

// R134, the I-4 class: a --config-dir that names no directory exits 2 - never a fallback to ~/.claude,
// never a relative dir made of the next flag.
const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'plugin-settings.js');
const NO_DIRECTORY_CASES: [string, (dir: string) => string[]][] = [
    ['--config-dir with no value', () => ['--plugin', 'claude-hud', '--apply', '--config-dir']],
    ['--config-dir with an empty value', () => ['--config-dir', '', '--plugin', 'claude-hud', '--apply']],
    ['the --config-dir=<dir> form', (dir) => [`--config-dir=${dir}`, '--plugin', 'claude-hud', '--apply']],
    ['--config-dir followed by another flag', () => ['--config-dir', '--apply', '--plugin', 'claude-hud']],
];
for (const [name, args] of NO_DIRECTORY_CASES)
{
    test(`CLI: ${name} exits 2 and writes nothing`, () => {
        const home = tmp();
        const cwd = tmp();
        const target = tmp();
        const r = spawnSync(process.execPath, [SCRIPT, ...args(target)], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home } });
        assert.strictEqual(r.status, 2, r.stdout + r.stderr);
        assert.match(r.stderr, /^plugin-settings: --config-dir needs a directory, as --config-dir <dir> - nothing written$/m);
        for (const dir of [home, cwd, target]) assert.deepStrictEqual(fs.readdirSync(dir), [], `${dir} stays empty`);
    });
}

// C16 (R135 N-3): an argument the script does not know, a value flag with no value, or a flag given
// twice is refused with ONE line and exit 2 - never read as absent, which applies to ~/.claude or to
// every catalog row.
const BAD_ARGUMENT_CASES: [string, (dir: string) => string[], string][] = [
    ['a misspelt --configdir', (dir) => ['--configdir', dir, '--plugin', 'claude-hud', '--apply'], "unknown argument '--configdir'"],
    ['a stray positional', (dir) => ['--config-dir', dir, 'claude-hud', '--apply'], "unknown argument 'claude-hud'"],
    ['the --plugin=<name> form', (dir) => ['--config-dir', dir, '--plugin=claude-hud', '--apply'], "unknown argument '--plugin=claude-hud'"],
    ['--plugin with no value', (dir) => ['--config-dir', dir, '--apply', '--plugin'], '--plugin needs a value'],
    ['--installed followed by another flag', (dir) => ['--config-dir', dir, '--installed', '--apply'], '--installed needs a value'],
    ['--config-dir given twice', (dir) => ['--config-dir', dir, '--config-dir', dir, '--apply'], '--config-dir is given twice'],
];
for (const [name, args, msg] of BAD_ARGUMENT_CASES)
{
    test(`CLI: ${name} exits 2 with one line and writes nothing`, () => {
        const home = tmp();
        const cwd = tmp();
        const target = tmp();
        const r = spawnSync(process.execPath, [SCRIPT, ...args(target)], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home } });
        assert.strictEqual(r.status, 2, r.stdout + r.stderr);
        assert.strictEqual(r.stderr, `plugin-settings: ${msg} - nothing written\n`);
        assert.strictEqual(r.stdout, '');
        for (const dir of [home, cwd, target]) assert.deepStrictEqual(fs.readdirSync(dir), [], `${dir} stays empty`);
    });
}

test('CLI: every flag the walks pass still parses', () => {
    const dir = tmp();
    const lines: string[] = [];
    const log = console.log;
    console.log = (s: unknown) => lines.push(String(s));
    let code: number;
    try { code = main(['--catalog', path.join(import.meta.dirname, '..', 'meta', 'plugin-settings.json'), '--config-dir', dir, '--installed', 'claude-hud', '--check', '--replace']); }
    finally { console.log = log; }
    assert.strictEqual(code, 0, lines.join('\n'));
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'no --apply, nothing written');
});

test('CLI: an unreadable catalog exits 2, and a catalog with no row for the installed plugins offers nothing', () =>
{
    const dir = tmp();
    const absent = path.join(dir, 'absent.json');
    const errors: string[] = [];
    const lines: string[] = [];
    const error = console.error;
    const log = console.log;
    console.error = (s: unknown) => errors.push(String(s));
    console.log = (s: unknown) => lines.push(String(s));
    let unreadable: number;
    let unlisted: number;
    try
    {
        unreadable = main(['--catalog', absent, '--config-dir', dir, '--apply']);
        unlisted = main(['--config-dir', dir, '--installed', 'not-in-the-catalog', '--apply']);
    }
    finally
    {
        console.error = error;
        console.log = log;
    }
    assert.strictEqual(unreadable, 2);
    assert.deepStrictEqual(errors, [`plugin-settings: unreadable catalog ${absent}`]);
    assert.strictEqual(unlisted, 0);
    assert.deepStrictEqual(lines, ['plugin-settings: nothing to offer (no catalog row for the installed plugins)']);
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'nothing written');
});

// The account folder takes no new file, so the copy is refused before the first write.
test('CLI --apply: a backup that cannot be made exits 1 with one line, and nothing is written', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    const dir = tmp();
    const settings = path.join(dir, 'settings.json');
    const before = JSON.stringify({ statusLine: { type: 'command', command: 'hud' } });
    fs.writeFileSync(settings, before);
    const errors: string[] = [];
    const error = console.error;
    console.error = (s: unknown) => errors.push(String(s));
    fs.chmodSync(dir, 0o555);
    let code: number;
    try { code = main(['--config-dir', dir, '--plugin', 'claude-hud', '--apply']); }
    finally
    {
        console.error = error;
        fs.chmodSync(dir, 0o755);
    }
    assert.strictEqual(code, 1);
    assert.match(errors.join('\n'), /^plugin-settings: could not back up .*settings\.json \(E(ACCES|PERM)\) - nothing written$/);
    assert.strictEqual(fs.readFileSync(settings, 'utf8'), before);
    assert.deepStrictEqual(fs.readdirSync(dir), ['settings.json'], 'no copy and no plugin config');
});

// Matrix F-BOM follow-up (2.1.6, V1): the target-file and catalog readers go through the shared BOM-stripping reader,
// keeping their answers for a missing, blank and garbage file.
test('readDoc / readJson: a BOM\'d file reads like one without, and a BOM plus garbage stays bad (V1)', () => {
    const { readDoc: readDocWithText, readJson } = require('../scripts/plugin-settings-command.mts') as typeof import('../scripts/plugin-settings-command.mts');
    // readDoc also hands back the text it read, so its writer keeps that file's shape (bug 4); the answer alone is pinned here.
    const readDoc = (f: string) => { const { text, ...rest } = readDocWithText(f); return rest; };
    const dir = fs.mkdtempSync(path.join(ROOT, 'bom-'));
    const put = (name: string, text: string): string => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
    assert.strictEqual(readDocWithText(put('shape.json', '{\r\n    "a": 1\r\n}\r\n')).text, '{\r\n    "a": 1\r\n}\r\n');
    assert.deepStrictEqual(readDoc(put('ok.json', '\uFEFF{"a": 1}')), { exists: true, doc: { a: 1 } });
    assert.deepStrictEqual(readDoc(put('plain.json', '{"a": 1}')), { exists: true, doc: { a: 1 } });
    assert.deepStrictEqual(readDoc(put('bad.json', '\uFEFF{"a": ')), { exists: true, bad: true });
    assert.deepStrictEqual(readDoc(put('arr.json', '\uFEFF[1]')), { exists: true, bad: true });
    assert.deepStrictEqual(readDoc(put('blank.json', '\uFEFF  \n')), { exists: true, doc: {} });
    assert.deepStrictEqual(readDoc(path.join(dir, 'absent.json')), { exists: false, doc: null });
    assert.deepStrictEqual(readJson(put('cat.json', '\uFEFF{"plugins": []}')), { plugins: [] });
    assert.strictEqual(readJson(put('cat-bad.json', '\uFEFF{"plugins": ')), null);
    assert.strictEqual(readJson(path.join(dir, 'absent.json')), null);
});

// F16 (the 2026-10-28 workspace run): every row already matched, yet the summary read like an offer ('0 to add ... 3
// already match') and the walk asked about nothing. The summary says there is nothing to offer.
test('all rows match: nothing to offer', () =>
{
    const rows = ['a', 'b', 'c'].map((key) => ({ key, status: 'match' as const, want: 1, have: 1 }));
    const out = report(['x'], { x: [{ file: 'settings.json', exists: true, rows }] }, {});
    assert.strictEqual(out.text.split('\n').pop(), 'plugin-settings: nothing to offer - 3 already match');
    const one = report(['x'], { x: [{ file: 'settings.json', exists: true, rows: [...rows, { key: 'd', status: 'missing' as const, want: 1 }] }] }, {});
    assert.match(present(one.text.split('\n').pop()), /^plugin-settings: 1 to add, 0 already set differently/);
});

// PL-06 of the 2026-11-03 plugins audit: claude-hud 0.15.0's own refresh note (src/schema.ts NOTES, 'refresh') says short
// intervals with several sessions fail on Windows Git Bash (`add_item ... failed, errno 1`) - 'use 30 s or more'. A
// target's `on_platform` row is merged over its `settings` on that platform only, so the catalog states 30 on win32 and
// 5 everywhere else, and a platform no row names takes the plain settings.
test('on_platform: a value is merged over the settings on that platform only', () =>
{
    const entry = { targets: [{ file: 'settings.json', requires_path: 'statusLine', settings: { statusLine: { refreshInterval: 5 } }, on_platform: { win32: { statusLine: { refreshInterval: 30 } } } }] };
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'hud' } }));
    const want = (platform: string) => present(planFor(entry, dir, {}, platform)[0]).rows.map((r) => [r.key, r.want, r.status]);
    assert.deepStrictEqual(want('win32'), [['statusLine.refreshInterval', 30, 'missing']]);
    assert.deepStrictEqual(want('darwin'), [['statusLine.refreshInterval', 5, 'missing']]);
    assert.deepStrictEqual(want('linux'), [['statusLine.refreshInterval', 5, 'missing']]);
    assert.deepStrictEqual(present(present(planFor(entry, dir)[0]).rows[0]).want, process.platform === 'win32' ? 30 : 5, 'the default is the machine the plan runs on');
    // Applied on win32: 30 lands; a user's own value is still theirs (add-only), reported as a difference.
    applyTargets(planFor(entry, dir, {}, 'win32'), false);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).statusLine.refreshInterval, 30);
    assert.deepStrictEqual(want('darwin'), [['statusLine.refreshInterval', 5, 'differs']], 'a 30 already there is kept off Windows too');
    assert.deepStrictEqual(want('win32'), [['statusLine.refreshInterval', 30, 'match']], 'a re-run on Windows changes nothing');
    // The settings object itself is never changed by a plan - the next platform reads the plain value.
    assert.deepStrictEqual(present(entry.targets[0]).settings, { statusLine: { refreshInterval: 5 } });
});

test('the shipped claude-hud row: refreshInterval 30 on win32, 5 elsewhere, its why citing 0.15.0 src/schema.ts', () =>
{
    const t = present(hudRow().targets.find((x) => x.file === 'settings.json'), 'the settings.json target');
    const statusLineWhy = present(t.why.statusLine, 'the statusLine why');
    assert.deepStrictEqual(t.settings, { statusLine: { refreshInterval: 5 } });
    assert.deepStrictEqual(t.on_platform, { win32: { statusLine: { refreshInterval: 30 } } });
    assert.match(statusLineWhy, /0\.15\.0/);
    assert.match(statusLineWhy, /src\/schema\.ts/);
    assert.match(statusLineWhy, /Git Bash/);
    assert.doesNotMatch(statusLineWhy, /README/, 'the README Auto-Refresh section is gone in 0.15.0');
});
