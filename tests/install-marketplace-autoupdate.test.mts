// scripts/install/marketplace-autoupdate.js - Claude Code's auto-update for the stack's marketplace, offered once by
// /alfred-code:init (U01 of the 2026-11-03 usage audit). Where the flag lives is the docs' order
// (https://code.claude.com/docs/en/plugins/loading.md, 'When auto-update runs'): `autoUpdate` on the marketplace's
// `extraKnownMarketplaces` entry in a settings file, then on its known_marketplaces.json entry, then off. A yes or a
// no is written to the account settings.json's entry alone - never another marketplace's, never another key.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as au from '../scripts/install/marketplace-autoupdate-command.mts';

// What a JSON file read from disk holds: the shape is the file's, not the type's.
type Json = ReturnType<typeof JSON.parse>;
// What a case plants in each file of its world: an object, the text of a file, or nothing.
interface WorldSpec { known?: unknown; user?: unknown; project?: unknown; local?: unknown; managed?: unknown }
interface World { acct: string; root: string; managedFile: string; userFile: string; env: Record<string, string> }

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'install', 'marketplace-autoupdate.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-autoupdate-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const STACK = { source: 'github', repo: 'envoydev/plugins-marketplaces' };
const OTHER = { source: 'github', repo: 'someone/else' };
let seq = 0;
// A throwaway account dir, a project and a managed file path that does not exist - never the real ones.
function world({ known, user, project, local, managed }: WorldSpec = {}): World
{
    const top = path.join(TMP, `w-${seq++}`);
    const acct = path.join(top, 'acct');
    const root = path.join(top, 'proj');
    fs.mkdirSync(path.join(acct, 'plugins'), { recursive: true });
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    const put = (file: string, v: unknown): void => { if (v !== undefined) fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
    put(path.join(acct, 'plugins', 'known_marketplaces.json'), known);
    put(path.join(acct, 'settings.json'), user);
    put(path.join(root, '.claude', 'settings.json'), project);
    put(path.join(root, '.claude', 'settings.local.json'), local);
    const managedFile = path.join(top, 'managed', 'managed-settings.json');
    if (managed !== undefined) { fs.mkdirSync(path.dirname(managedFile), { recursive: true }); put(managedFile, managed); }
    return { acct, root, managedFile, userFile: path.join(acct, 'settings.json'), env: { CLAUDE_CONFIG_DIR: acct, HOME: path.join(top, 'home') } };
}
const KNOWN = (extra: Record<string, unknown> = {}) => ({ envoydev: { source: STACK, installLocation: '/x', lastUpdated: '2026-11-01T00:00:00.000Z', ...extra } });
const opts = (w: World, env: Record<string, string> = {}) => ({ projectRoot: w.root, env: { ...w.env, ...env }, managedFile: w.managedFile });
const read = (f: string): string => fs.readFileSync(f, 'utf8');
const json = (f: string): Json => JSON.parse(read(f));

test('not registered: no marketplace of the stack on this account - not asked', () =>
{
    const w = world({ known: { other: { source: OTHER } } });
    const s = au.autoUpdateState(opts(w));
    assert.strictEqual(s.state, 'not-asked');
    assert.match(au.stateLine(s), /^auto-update: not asked - the stack's marketplace is not registered on this account/);
    const missing = world();
    assert.strictEqual(au.autoUpdateState(opts(missing)).state, 'not-asked', 'no known_marketplaces.json at all');
});

test('Claude Code left out (ALFRED_CODE_AGENTS=cursor): not asked with the shared wording; the write is refused too; claude or both asks as before', () =>
{
    const w = world({ known: KNOWN(), user: { theme: 'dark' } });
    fs.mkdirSync(path.join(w.root, '.alfred'), { recursive: true });
    const variables = path.join(w.root, '.alfred', '.variables');
    fs.writeFileSync(variables, 'ALFRED_CODE_AGENTS=cursor\n');
    const s = au.autoUpdateState(opts(w));
    assert.deepStrictEqual(s, { state: 'not-asked', why: 'Claude Code is not served here (ALFRED_CODE_AGENTS)' });
    assert.strictEqual(au.stateLine(s), 'auto-update: not asked - Claude Code is not served here (ALFRED_CODE_AGENTS)');
    const before = read(w.userFile);
    const applied = au.applyAutoUpdate({ ...opts(w), value: true });
    assert.strictEqual(applied.written, false);
    assert.strictEqual(read(w.userFile), before, 'the account file is untouched');
    for (const served of ['claude', 'claude,cursor', ''])
    {
        fs.writeFileSync(variables, `ALFRED_CODE_AGENTS=${served}\n`);
        assert.strictEqual(au.autoUpdateState(opts(w)).state, 'ask', `asked for '${served}'`);
    }
});

// The data folder is the one the project's stamp names (an older install's moved root), as status and the library check read it - not the default `.alfred`.
test('Claude Code left out in the data root the stamp names: not asked, and a malformed value there is named', () =>
{
    const w = world({ known: KNOWN(), user: { theme: 'dark' } });
    fs.mkdirSync(path.join(w.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(w.root, '.claude', 'alfred-code.stamp'), 'sha: abc\ndata-root: var/data\n');
    fs.mkdirSync(path.join(w.root, 'var', 'data'), { recursive: true });
    const variables = path.join(w.root, 'var', 'data', '.variables');
    fs.writeFileSync(variables, 'ALFRED_CODE_AGENTS=cursor\n');
    assert.deepStrictEqual(au.autoUpdateState(opts(w)), { state: 'not-asked', why: 'Claude Code is not served here (ALFRED_CODE_AGENTS)' });
    fs.writeFileSync(variables, 'ALFRED_CODE_AGENTS=Cursor\n');
    assert.match(au.agentsNote({ projectRoot: w.root, env: opts(w).env }), /^!! agents: invalid - /);
});

test('Claude Code gate: an exported ALFRED_CODE_AGENTS=cursor with nothing saved still asks', () =>
{
    const w = world({ known: KNOWN(), user: { theme: 'dark' } });
    assert.strictEqual(au.autoUpdateState(opts(w, { ALFRED_CODE_AGENTS: 'cursor' })).state, 'ask');
});

test('Claude Code gate: a malformed saved ALFRED_CODE_AGENTS asks as both and names the value', () =>
{
    const w = world({ known: KNOWN(), user: { theme: 'dark' } });
    fs.mkdirSync(path.join(w.root, '.alfred'), { recursive: true });
    const variables = path.join(w.root, '.alfred', '.variables');
    fs.writeFileSync(variables, 'ALFRED_CODE_AGENTS=Cursor\n');
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'ask', 'read as both');
    const note = "!! agents: invalid - ALFRED_CODE_AGENTS is 'Cursor' - it takes claude, cursor or claude,cursor; read as claude,cursor until fixed";
    assert.strictEqual(au.agentsNote(opts(w)), note);
    const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args, '--root', w.root, '--managed-file', w.managedFile], { env: { ...process.env, ...w.env }, encoding: 'utf8' });
    assert.strictEqual(run().stdout, `${note}\nauto-update: ask envoydev\n`);
    assert.strictEqual(run('--apply').stdout.split('\n')[0], note);
    fs.writeFileSync(variables, 'ALFRED_CODE_AGENTS=claude\n');
    assert.strictEqual(au.agentsNote(opts(w)), '');
    assert.match(run().stdout, /^auto-update: on for envoydev \(/, 'a readable value adds no line');
});

test('registered with no choice anywhere: ask; a yes adds the entry with the known source verbatim, and a re-run writes nothing', () =>
{
    const w = world({ known: KNOWN(), user: { theme: 'dark', enabledPlugins: { 'alfred-code@envoydev': true } } });
    const s = au.autoUpdateState(opts(w));
    assert.ok(s.state !== 'not-asked', 'a marketplace is named');
    assert.deepStrictEqual([s.state, s.key], ['ask', 'envoydev']);
    assert.strictEqual(au.stateLine(s), 'auto-update: ask envoydev');
    const r = au.applyAutoUpdate({ ...opts(w), value: true });
    assert.strictEqual(r.written, true, r.line);
    assert.match(r.line, /^auto-update: on for envoydev - autoUpdate true written to /);
    const data = json(w.userFile);
    assert.deepStrictEqual(data, { theme: 'dark', enabledPlugins: { 'alfred-code@envoydev': true }, extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } });
    const before = read(w.userFile);
    const again = au.applyAutoUpdate({ ...opts(w), value: true });
    assert.strictEqual(again.written, false);
    assert.match(again.line, /^auto-update: already on for envoydev/);
    assert.strictEqual(read(w.userFile), before, 'idempotent');
    const now = au.autoUpdateState(opts(w));
    assert.strictEqual(now.state, 'on');
    assert.match(au.stateLine(now), /^auto-update: on for envoydev \(/);
});

test('the entry marketplace add wrote: only its autoUpdate changes - another marketplace, every other key and the file shape stay', () =>
{
    const user = '{\r\n    "extraKnownMarketplaces": {\r\n        "other": {\r\n            "source": {\r\n                "source": "github",\r\n                "repo": "someone/else"\r\n            }\r\n        },\r\n        "envoydev": {\r\n            "source": {\r\n                "source": "github",\r\n                "repo": "envoydev/plugins-marketplaces"\r\n            }\r\n        }\r\n    },\r\n    "model": "x"\r\n}\r\n';
    const w = world({ known: { ...KNOWN(), other: { source: OTHER, autoUpdate: false } }, user });
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'ask');
    assert.strictEqual(au.applyAutoUpdate({ ...opts(w), value: true }).written, true);
    const text = read(w.userFile);
    assert.ok(text.includes('\r\n') && !/[^\r]\n/.test(text), 'CRLF kept');
    assert.match(text, /^ {4}"extraKnownMarketplaces"/m, 'the 4-space indent kept');
    const data = json(w.userFile);
    assert.deepStrictEqual(data.extraKnownMarketplaces.other, { source: OTHER }, 'another marketplace untouched');
    assert.deepStrictEqual(data.extraKnownMarketplaces.envoydev, { source: STACK, autoUpdate: true });
    assert.strictEqual(data.model, 'x');
    assert.deepStrictEqual(Object.keys(data), ['extraKnownMarketplaces', 'model'], 'key order kept');
    assert.deepStrictEqual(json(path.join(w.acct, 'plugins', 'known_marketplaces.json')).other, { source: OTHER, autoUpdate: false }, 'the CLI record is only read');
    // an editor's BOM is read through and kept
    const BOM = String.fromCharCode(0xFEFF);
    const bom = world({ known: KNOWN(), user: `${BOM}{\n  "a": 1\n}\n` });
    assert.strictEqual(au.autoUpdateState(opts(bom)).state, 'ask');
    assert.strictEqual(au.applyAutoUpdate({ ...opts(bom), value: true }).written, true);
    assert.ok(read(bom.userFile).startsWith(BOM));
    assert.deepStrictEqual(JSON.parse(read(bom.userFile).slice(1)), { a: 1, extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } });
});

test('a no writes autoUpdate false, so no later init asks; the user can still say yes later', () =>
{
    const w = world({ known: KNOWN(), user: { extraKnownMarketplaces: { envoydev: { source: STACK } } } });
    const r = au.applyAutoUpdate({ ...opts(w), value: false });
    assert.strictEqual(r.written, true);
    assert.match(r.line, /^auto-update: off for envoydev - autoUpdate false written to .*no project of this account asks again/);
    assert.strictEqual(json(w.userFile).extraKnownMarketplaces.envoydev.autoUpdate, false);
    const s = au.autoUpdateState(opts(w));
    assert.strictEqual(s.state, 'off');
    assert.match(au.stateLine(s), /^auto-update: off for envoydev \(/);
    assert.strictEqual(au.applyAutoUpdate({ ...opts(w), value: true }).written, true, 'an explicit yes later still writes');
    assert.strictEqual(json(w.userFile).extraKnownMarketplaces.envoydev.autoUpdate, true);
});

test('garbage, empty or a wrong shape is never written over: the line names the file', () =>
{
    const specs: [string, WorldSpec][] = [
        ['garbage settings', { known: KNOWN(), user: '{ not json' }],
        ['empty settings', { known: KNOWN(), user: '' }],
        ['garbage known', { known: '[[[', user: { a: 1 } }],
        ['settings an array', { known: KNOWN(), user: [] }],
        ['extraKnownMarketplaces a string', { known: KNOWN(), user: { extraKnownMarketplaces: 'x' } }],
        ['the entry a string', { known: KNOWN(), user: { extraKnownMarketplaces: { envoydev: 'x' } } }],
    ];
    for (const [label, spec] of specs)
    {
        const w = world(spec);
        const before = fs.existsSync(w.userFile) ? read(w.userFile) : null;
        const s = au.autoUpdateState(opts(w));
        const r = au.applyAutoUpdate({ ...opts(w), value: true });
        assert.strictEqual(r.written, false, `${label}: ${r.line}`);
        assert.match(r.line, /^auto-update: not written - /, label);
        assert.strictEqual(fs.existsSync(w.userFile) ? read(w.userFile) : null, before, `${label}: the file changed`);
        assert.strictEqual(s.state, 'not-asked', `${label}: init must not ask what it cannot write`);
    }
    // registered in a settings file only, with no record to copy a source from: still not asked
    const noSource = world({ known: { envoydev: { installLocation: '/x' } } });
    assert.strictEqual(au.autoUpdateState(opts(noSource)).state, 'not-asked');
});

test('no account settings.json yet: a yes makes one holding only the entry', () =>
{
    const w = world({ known: KNOWN() });
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'ask');
    assert.strictEqual(au.applyAutoUpdate({ ...opts(w), value: true }).written, true);
    assert.deepStrictEqual(json(w.userFile), { extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } });
});

// Review fix pass, run B (m7): a dotfiles setup links the account settings.json to a file it tracks, and the temp file
// renamed over the link replaced it with a plain file - the account cut loose from the dotfiles. The write lands on the
// link's real file now, still a temp file and a rename, in that file's own folder; the link stays as it was.
test('a symlinked account settings.json stays a link: its real file gets the entry, every other byte of it kept', { skip: process.platform === 'win32' && 'links need privileges on Windows' }, () =>
{
    const w = world({ known: KNOWN() });
    const dots = path.join(path.dirname(w.acct), 'dotfiles', 'claude');
    fs.mkdirSync(dots, { recursive: true });
    const real = path.join(dots, 'settings.json');
    fs.writeFileSync(real, '{\n    "theme": "dark",\n    "model": "x"\n}\n');
    fs.symlinkSync(real, w.userFile);
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'ask');
    const r = au.applyAutoUpdate({ ...opts(w), value: true });
    assert.strictEqual(r.written, true, r.line);
    assert.ok(fs.lstatSync(w.userFile).isSymbolicLink(), 'the link is still a link');
    assert.strictEqual(fs.readlinkSync(w.userFile), real, 'pointing where it did');
    assert.strictEqual(read(real), '{\n    "theme": "dark",\n    "model": "x",\n    "extraKnownMarketplaces": {\n        "envoydev": {\n            "source": {\n'
        + '                "source": "github",\n                "repo": "envoydev/plugins-marketplaces"\n            },\n            "autoUpdate": true\n        }\n    }\n}\n',
        'the real file holds the entry, its keys, indent and line ending as they were');
    assert.deepStrictEqual([...fs.readdirSync(dots), ...fs.readdirSync(w.acct)].filter((n) => n.includes('.tmp')), [], 'no temp file left');
    assert.strictEqual(au.applyAutoUpdate({ ...opts(w), value: true }).written, false, 'a re-run writes nothing');
    assert.ok(fs.lstatSync(w.userFile).isSymbolicLink());
    // a relative link, and a no on top of the yes
    const rel = world({ known: KNOWN() });
    const relDots = path.join(path.dirname(rel.acct), 'dots');
    fs.mkdirSync(relDots, { recursive: true });
    fs.writeFileSync(path.join(relDots, 'settings.json'), '{\n  "a": 1\n}\n');
    fs.symlinkSync(path.join('..', 'dots', 'settings.json'), rel.userFile);
    assert.strictEqual(au.applyAutoUpdate({ ...opts(rel), value: false }).written, true);
    assert.strictEqual(fs.readlinkSync(rel.userFile), path.join('..', 'dots', 'settings.json'), 'the relative link is kept as written');
    assert.deepStrictEqual(json(path.join(relDots, 'settings.json')), { a: 1, extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: false } } });
});

test('the update switches off the whole pass: not asked unless FORCE_AUTOUPDATE_PLUGINS=1', () =>
{
    const w = world({ known: KNOWN() });
    for (const key of ['DISABLE_UPDATES', 'DISABLE_AUTOUPDATER', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'])
    {
        const s = au.autoUpdateState(opts(w, { [key]: '1' }));
        assert.strictEqual(s.state, 'not-asked', key);
        assert.match(au.stateLine(s), new RegExp(`${key} is set.*FORCE_AUTOUPDATE_PLUGINS=1`), key);
        assert.strictEqual(au.autoUpdateState(opts(w, { [key]: '1', FORCE_AUTOUPDATE_PLUGINS: '1' })).state, 'ask', `${key} forced`);
        assert.strictEqual(au.autoUpdateState(opts(w, { [key]: '0' })).state, 'ask', `${key}=0 is not set`);
    }
    const viaSettings = world({ known: KNOWN(), user: { env: { DISABLE_AUTOUPDATER: '1' } } });
    assert.strictEqual(au.autoUpdateState(opts(viaSettings)).state, 'not-asked', 'a settings env block counts too');
});

test('a higher settings file decides: managed and this project\'s files are never written, and a project entry wins whole', () =>
{
    const managed = world({ known: KNOWN(), managed: { extraKnownMarketplaces: { envoydev: { source: STACK } } } });
    const m = au.autoUpdateState(opts(managed));
    assert.strictEqual(m.state, 'not-asked');
    assert.match(au.stateLine(m), /managed settings declare envoydev/);
    assert.strictEqual(au.applyAutoUpdate({ ...opts(managed), value: true }).written, false);
    const managedOn = world({ known: KNOWN(), managed: { extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } } });
    assert.strictEqual(au.autoUpdateState(opts(managedOn)).state, 'on');

    // Claude Code reads every visible *.json in managed-settings.d after the file, in name order, and ignores hidden files.
    const hidden = world({ known: KNOWN() });
    const hiddenDir = path.join(path.dirname(hidden.managedFile), 'managed-settings.d');
    fs.mkdirSync(hiddenDir, { recursive: true });
    fs.writeFileSync(path.join(hiddenDir, '.10-old.json'), JSON.stringify({ extraKnownMarketplaces: { envoydev: { source: STACK } } }));
    assert.strictEqual(au.autoUpdateState(opts(hidden)).state, 'ask', 'a hidden drop-in is not read');
    const dropIns = world({ known: KNOWN(), managed: { extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } } });
    const dropDir = path.join(path.dirname(dropIns.managedFile), 'managed-settings.d');
    fs.mkdirSync(dropDir, { recursive: true });
    fs.writeFileSync(path.join(dropDir, '10-a.json'), JSON.stringify({ extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } }));
    fs.writeFileSync(path.join(dropDir, '20-b.json'), JSON.stringify({ extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: false } } }));
    assert.strictEqual(au.autoUpdateState(opts(dropIns)).state, 'off', 'the last drop-in in name order outranks the file and the earlier drop-ins');

    const proj = world({ known: KNOWN(), user: { extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: true } } }, project: { extraKnownMarketplaces: { envoydev: { source: STACK } } } });
    const p = au.autoUpdateState(opts(proj));
    assert.strictEqual(p.state, 'not-asked', 'the project entry, without autoUpdate, replaces the account one whole');
    assert.match(au.stateLine(p), /\.claude\/settings\.json declares envoydev/);
    const projBefore = read(path.join(proj.root, '.claude', 'settings.json'));
    assert.strictEqual(au.applyAutoUpdate({ ...opts(proj), value: true }).written, false);
    assert.strictEqual(read(path.join(proj.root, '.claude', 'settings.json')), projBefore);
    const local = world({ known: KNOWN(), local: { extraKnownMarketplaces: { envoydev: { source: STACK, autoUpdate: false } } } });
    const l = au.autoUpdateState(opts(local));
    assert.strictEqual(l.state, 'off');
    assert.match(au.stateLine(l), /settings\.local\.json/);
});

test('the /plugin toggle\'s record: on in known_marketplaces.json reads on, and an explicit no is written over it in the account file', () =>
{
    const w = world({ known: KNOWN({ autoUpdate: true }) });
    const s = au.autoUpdateState(opts(w));
    assert.strictEqual(s.state, 'on');
    assert.match(au.stateLine(s), /known_marketplaces\.json/);
    assert.strictEqual(au.applyAutoUpdate({ ...opts(w), value: false }).written, true);
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'off', 'a settings entry outranks the CLI record');
});

test('the stack under another key (a fork, a renamed registration) and the alias spelling', () =>
{
    const fork = world({ known: { mine: { source: STACK } } });
    const s = au.autoUpdateState(opts(fork));
    assert.ok(s.state !== 'not-asked', 'a marketplace is named');
    assert.deepStrictEqual([s.state, s.key], ['ask', 'mine']);
    au.applyAutoUpdate({ ...opts(fork), value: true });
    assert.deepStrictEqual(json(fork.userFile).extraKnownMarketplaces.mine, { source: STACK, autoUpdate: true });

    const alias = world({ known: KNOWN(), user: { additionalMarketplaces: { envoydev: { source: STACK } } } });
    assert.strictEqual(au.applyAutoUpdate({ ...opts(alias), value: true }).written, true);
    const data = json(alias.userFile);
    assert.deepStrictEqual(data.additionalMarketplaces.envoydev, { source: STACK, autoUpdate: true }, 'written where the entry is');
    assert.ok(!Object.hasOwn(data, 'extraKnownMarketplaces'));
});

test('CLI: --check by default, --apply and --decline print one line, two modes refuse', () =>
{
    const w = world({ known: KNOWN() });
    const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args, '--root', w.root, '--managed-file', w.managedFile], { env: { ...process.env, ...w.env, DISABLE_UPDATES: '', DISABLE_AUTOUPDATER: '', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '' }, encoding: 'utf8' });
    const check = run();
    assert.strictEqual(check.status, 0, check.stderr);
    assert.strictEqual(check.stdout.trim(), 'auto-update: ask envoydev');
    const yes = run('--apply');
    assert.strictEqual(yes.status, 0, yes.stderr);
    assert.match(yes.stdout, /^auto-update: on for envoydev - /);
    assert.strictEqual(json(w.userFile).extraKnownMarketplaces.envoydev.autoUpdate, true);
    const no = run('--decline');
    assert.match(no.stdout, /^auto-update: off for envoydev - /);
    const both = run('--apply', '--decline');
    assert.strictEqual(both.status, 2);
    assert.match(both.stderr, /one of --check, --apply or --decline/);
});

// D10 (the U01 live check, 2026-11-03; the user's design): a stack installed from a LOCAL FOLDER marketplace was 'not
// registered' unless ALFRED_CODE_MARKETPLACE named the folder. The account's installed_plugins.json says which marketplace
// the core came from, whatever its source - this project's record first, then the user-scope one, then any - and only a
// marketplace the account still registers counts.
test('D10: the marketplace the core is installed from is the stack\'s, whatever its source - read from installed_plugins.json', () =>
{
    const dir = path.join(TMP, 'local-clone');
    const LOCAL = { 'alfred-dev': { source: { source: 'directory', path: dir }, installLocation: dir, lastUpdated: '2026-11-01T00:00:00.000Z' } };
    const reg = (w: World, plugins: unknown): void => fs.writeFileSync(path.join(w.acct, 'plugins', 'installed_plugins.json'), typeof plugins === 'string' ? plugins : JSON.stringify({ version: 2, plugins }, null, 2));
    const keyOf = (w: World, env?: Record<string, string>): string | undefined => { const s = au.autoUpdateState(opts(w, env)); return s.state === 'not-asked' ? 'not-asked' : s.key; };

    const w = world({ known: LOCAL });
    assert.strictEqual(keyOf(w), 'not-asked', 'no install record and no ALFRED_CODE_MARKETPLACE: as before');
    reg(w, { 'alfred-code@alfred-dev': [{ scope: 'user', installPath: '/x', version: '3.7.0' }] });
    assert.strictEqual(keyOf(w), 'alfred-dev', 'the user-scope install names the folder marketplace');
    assert.strictEqual(au.stateLine(au.autoUpdateState(opts(w))), 'auto-update: ask alfred-dev');
    const applied = spawnSync(process.execPath, [SCRIPT, '--apply', '--root', w.root], { encoding: 'utf8', env: { ...process.env, ...w.env, DISABLE_UPDATES: '', DISABLE_AUTOUPDATER: '', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '' } });
    assert.strictEqual(applied.status, 0, applied.stderr);
    assert.deepStrictEqual(json(w.userFile).extraKnownMarketplaces['alfred-dev'], { source: LOCAL['alfred-dev'].source, autoUpdate: true }, 'a yes writes the folder source verbatim');
    assert.strictEqual(au.autoUpdateState(opts(w)).state, 'on', 'and a re-run reads it on, asking nothing');

    const both = world({ known: { ...KNOWN(), ...LOCAL } });
    reg(both, { 'alfred-code@envoydev': [{ scope: 'user', installPath: '/x' }], 'alfred-code@alfred-dev': [{ scope: 'project', projectPath: both.root, installPath: '/y' }] });
    assert.strictEqual(keyOf(both), 'alfred-dev', "this project's record outranks the user-scope one");
    if (process.platform === 'win32')
    {
        // the same folder in another letter case is this project (the fresh review of 2026-11-03)
        const flipped = both.root.replace(/^[a-z]/i, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).toUpperCase();
        reg(both, { 'alfred-code@envoydev': [{ scope: 'user', installPath: '/x' }], 'alfred-code@alfred-dev': [{ scope: 'project', projectPath: flipped, installPath: '/y' }] });
        assert.strictEqual(keyOf(both), 'alfred-dev', 'a projectPath in another case is still this project on Windows');
    }
    reg(both, { 'alfred-code@alfred-dev': [{ scope: 'project', projectPath: path.join(TMP, 'elsewhere'), installPath: '/y' }], 'alfred-code@envoydev': [{ scope: 'user', installPath: '/x' }] });
    assert.strictEqual(keyOf(both), 'envoydev', "the user-scope record outranks another project's");
    reg(both, { 'alfred-code@alfred-dev': [{ scope: 'project', projectPath: path.join(TMP, 'elsewhere'), installPath: '/y' }] });
    assert.strictEqual(keyOf(both), 'alfred-dev', "another project's record still names the stack's marketplace");

    const gone = world({ known: LOCAL });
    reg(gone, { 'alfred-code@removed-market': [{ scope: 'user', installPath: '/x' }] });
    assert.strictEqual(keyOf(gone), 'not-asked', 'a record whose marketplace is no longer registered is skipped');
    reg(gone, { 'alfred-code-extras@alfred-dev': [{ scope: 'user', installPath: '/x' }] });
    assert.strictEqual(keyOf(gone), 'not-asked', 'a plugin whose name only starts with the core\'s is no core');
    for (const bad of ['{ not json', '', '[]', JSON.stringify({ version: 2, plugins: [] }), JSON.stringify({ version: 2, plugins: { 'alfred-code@alfred-dev': 'x' } })])
    {
        reg(gone, bad);
        assert.strictEqual(keyOf(gone), 'not-asked', `a garbage registry reads as no record: ${JSON.stringify(bad)}`);
    }
    reg(gone, '{ not json');
    assert.strictEqual(keyOf(gone, { ALFRED_CODE_MARKETPLACE: dir }), 'alfred-dev', 'the env setting still names the folder');
    const github = world({ known: KNOWN() });
    reg(github, '{ not json');
    assert.strictEqual(keyOf(github), 'envoydev', 'a GitHub-source install is unaffected by a garbage registry');
});

// E-batch READER-3: known_marketplaces.json and installed_plugins.json live under the plugins root, which
// CLAUDE_CODE_PLUGIN_CACHE_DIR moves; both were read under <config>/plugins whatever it said.
test('READER-3: a moved plugins root holds known_marketplaces.json and installed_plugins.json', () =>
{
    const VAR = 'CLAUDE_CODE_PLUGIN_CACHE_DIR';
    const w = world();
    const moved = path.join(TMP, `moved-${seq++}`);
    fs.mkdirSync(moved, { recursive: true });
    fs.writeFileSync(path.join(moved, 'known_marketplaces.json'), JSON.stringify(KNOWN({ autoUpdate: true })));
    const s = au.autoUpdateState(opts(w, { [VAR]: moved }));
    assert.ok(s.state === 'on', 'set: the moved root');
    assert.deepStrictEqual([s.state, s.key], ['on', 'envoydev'], 'set: the moved root');
    assert.match(s.where, new RegExp(moved.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    for (const v of [undefined, '', '  ']) assert.strictEqual(au.autoUpdateState(opts(w, v === undefined ? {} : { [VAR]: v })).state, 'not-asked', `${JSON.stringify(v)}: <config>/plugins, which holds nothing`);
    // installed_plugins.json under the moved root names a local-folder marketplace (D10)
    const local = { source: 'directory', path: '/some/folder' };
    fs.writeFileSync(path.join(moved, 'known_marketplaces.json'), JSON.stringify({ mine: { source: local } }));
    assert.strictEqual(au.autoUpdateState(opts(w, { [VAR]: moved })).state, 'not-asked', 'no record yet');
    fs.writeFileSync(path.join(moved, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'alfred-code@mine': [{ scope: 'user' }] } }));
    const named = au.autoUpdateState(opts(w, { [VAR]: moved }));
    assert.ok(named.state !== 'not-asked', 'a marketplace is named');
    assert.deepStrictEqual([named.key], ['mine'], 'the record under the moved root names the marketplace');
});
