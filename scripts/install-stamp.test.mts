// THE INSTALL STAMP OF THE NODE SEED - Phase 7, T2.
//
// The stamp is read by two things that matter: `/alfred-code:configure`, which diffs its SHA
// against main to say what an update would bring, and `--installed-only`, which reads
// `shipped-hooks` and the `installed-always-rules` line to tell an item the user DROPPED from one
// that did not exist when the install was made. On disk those two look identical, so a wrong line
// here is a wrong adoption later.
import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import * as stampImport from './install/stamp-command.mts';

const require = createRequire(import.meta.url);

interface StampSource { dir: string; sha: string; ref: string; repoUrl: string }
interface HookEntry { file: string; matcher: string }
interface StampAt { scope: string; configDir: string; projectRoot: string }
interface WriteStampOptions
{
    source: StampSource | null; action: string; scope: string; configDir: string; projectRoot: string; mcpFile: string;
    hooksCatalog: HookEntry[]; picked: unknown; library: unknown; ledger: unknown; hooksRoute: string | undefined;
    ownPicks: readonly string[] | null | undefined; ownEnv: readonly string[] | null | undefined; instructionsBoth: string | undefined;
    answeredEnv: readonly string[] | undefined; toldTracked: readonly string[] | undefined; createdDirs: readonly string[] | undefined;
    version: string; now: Date; log: (message: string) => void; note: (message: string) => void;
}
type LedgerRecord = Record<string, unknown>;
type StampFile = string | null;

// The members of ./install/stamp.js this file uses, typed by hand: the module is plain JavaScript whose inferred types
// do not hold in a test that feeds it hostile and partial input.
interface StampModule
{
    writeStamp(options: WriteStampOptions): string | null;
    stampPath(at: StampAt): string;
    stampFiles(at: StampAt): { read: string | null; write: string };
    renderStamp(fields: Record<string, unknown>): string;
    shippedHooks(catalog: HookEntry[]): string[];
    installedAlways(options: { recommendations: string; rulesDir: string | string[] }): { rules: string[] };
    readPicked(file: StampFile): { skills: string[]; agents: string[] } | null;
    readLibrary(file: StampFile): { version: string; skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string>; invalid: number } | null;
    readLedger(file: StampFile): LedgerRecord | null;
    emptyLedger(): LedgerRecord;
    valueHash(value: unknown): string;
    readStampScope(file: StampFile): string;
    readHooksRoute(file: StampFile): string | null;
    markHooksRoute(file: StampFile, route: string): boolean;
    validItemName(name: string, dir: string): boolean;
    readInstalledAt(file: StampFile): { ms: number; precise: boolean };
    readDataLines(file: StampFile): { root: string; pending: unknown[]; secrets: { by: string } | null };
    installState(projectRoot: string, env?: Record<string, string>): string;
    installScope(projectRoot: string, env?: Record<string, string>): string;
    legacySignature(projectRoot: string): boolean;
    legacyUnstamped(projectRoot: string): boolean;
    worktreeMain(projectRoot: string): string | null;
    initialisedValue(options: { claudeDir: string; now?: Date }): string;
    markInitialised(claudeDir: string, now?: Date): boolean;
    readKeptOnly(file: StampFile): string[] | null;
    readMemberPicks(file: StampFile): string[] | null;
    readOwnPicks(file: StampFile): string[] | null;
    readOwnEnv(file: StampFile): string[] | null;
    readInstructionsBoth(file: StampFile): string;
    markLine(file: string, key: string, value: string | null): boolean;
    readAnsweredEnv(file: string): string[];
    readToldTracked(file: string): string[];
    readCreatedDirs(file: string): string[];
}

const stampLib = stampImport as StampModule;

const { writeStamp, shippedHooks, installedAlways, readPicked, readLibrary, readHooksRoute, markHooksRoute, stampPath, stampFiles, readStampScope, validItemName, readLedger, valueHash, emptyLedger } = stampLib;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-stamp-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
interface Project { base: string; src: string; mcpFile: string }
interface ProjectOptions { rules?: string[]; servers?: Record<string, unknown>; plugins?: Record<string, unknown>; always?: { rules: string[]; mcps: string[] } }

function project({ rules = [], servers = {}, plugins = {}, always }: ProjectOptions = {}): Project
{
    const base = path.join(TMP, `p-${seq++}`);
    const claude = path.join(base, '.claude');
    fs.mkdirSync(path.join(claude, 'rules'), { recursive: true });
    for (const r of rules) fs.writeFileSync(path.join(claude, 'rules', `${r}.md`), '# rule\n');
    fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: plugins }));
    fs.writeFileSync(path.join(base, '.mcp.json'), JSON.stringify({ mcpServers: servers }));

    const src = path.join(base, 'src');
    fs.mkdirSync(path.join(src, 'meta'), { recursive: true });
    fs.writeFileSync(path.join(src, 'meta', 'recommendations.json'), JSON.stringify({
        always: always || { rules: ['alfred-interaction', 'alfred-security'], mcps: ['alfred-navigation', 'alfred-documentation', 'alfred-memory'] },
    }));
    return { base, src, mcpFile: path.join(base, '.mcp.json') };
}

const SOURCE = (dir: string): StampSource => ({ dir, sha: 'f'.repeat(40), ref: 'main', repoUrl: 'https://example.invalid/envoydev/alfred-code' });

interface WriteOptions
{
    source?: StampSource | null; action?: string; scope?: string; configDir?: string; hooksCatalog?: HookEntry[];
    picked?: unknown; library?: unknown; ledger?: unknown; hooksRoute?: string | undefined;
    ownPicks?: readonly string[] | null; ownEnv?: readonly string[] | null; instructionsBoth?: string;
    answeredEnv?: readonly string[]; toldTracked?: readonly string[]; createdDirs?: readonly string[]; version?: string;
}
interface WriteResult<Dest> { dest: Dest; logs: string[]; text: string }

function ledgerAt(file: string): LedgerRecord
{
    const ledger = readLedger(file);
    assert.ok(ledger, `no ledger in ${file}`);
    return ledger;
}

function write(p: Project, opts: WriteOptions & { source: null }): WriteResult<null>;
function write(p: Project, opts?: WriteOptions): WriteResult<string>;
function write(p: Project, opts: WriteOptions = {}): WriteResult<string | null>
{
    const logs: string[] = [];
    const dest = writeStamp({
        source: opts.source === undefined ? SOURCE(p.src) : opts.source,
        action: opts.action || 'install',
        scope: opts.scope || 'project',
        configDir: opts.configDir || path.join(p.base, 'acct'),
        projectRoot: p.base,
        mcpFile: p.mcpFile,
        hooksCatalog: opts.hooksCatalog || [],
        picked: opts.picked,
        library: opts.library,
        ledger: opts.ledger,
        hooksRoute: opts.hooksRoute,
        ownPicks: opts.ownPicks, ownEnv: opts.ownEnv, instructionsBoth: opts.instructionsBoth,
        answeredEnv: opts.answeredEnv, toldTracked: opts.toldTracked, createdDirs: opts.createdDirs,
        version: opts.version || '1.0.0',
        now: new Date('2026-09-22T10:00:00.000Z'),
        log: (m) => logs.push(m), note: (m) => logs.push(m),
    });
    return { dest, logs, text: dest ? fs.readFileSync(dest, 'utf8') : '' };
}

test('install-stamp: NO SHA means NO STAMP - a run that resolved nothing claims nothing', () =>
{
    const p = project();
    const { dest, logs } = write(p, { source: null });
    assert.strictEqual(dest, null);
    assert.ok(logs.some((m) => /no source revision resolved/.test(m)), logs.join(' | '));
});

test('install-stamp: a failed run leaves the PREVIOUS stamp untouched', () =>
{
    const p = project();
    write(p);
    const before = fs.readFileSync(path.join(p.base, '.claude', 'alfred-code.stamp'), 'utf8');
    write(p, { source: { dir: p.src, sha: '', ref: '', repoUrl: 'x' } });
    assert.strictEqual(fs.readFileSync(path.join(p.base, '.claude', 'alfred-code.stamp'), 'utf8'), before,
        'a run with no revision overwrote a good stamp - configure would then report the wrong diff');
});

test('install-stamp: the stamp carries the revision, the action and the scope', () =>
{
    const p = project();
    const { text } = write(p, { action: 'update' });
    assert.match(text, /^sha: f{40}$/m);
    assert.match(text, /^ref: main$/m);
    assert.match(text, /^action: update$/m);
    assert.match(text, /^scope: project$/m);
    assert.match(text, /^version: 1\.0\.0$/m);
    assert.match(text, /^installed: 2026-09-22T10:00:00Z$/m);
    assert.match(text, /compare\/f{40}\.\.\.main/, 'the compare line is what configure tells a user to open');
});

// Review 2.1.6 (the user's ruling, no ceilings): the account-file loss check compares a CLI backup's millisecond stamp
// with the time the stamp was written, so the stamp records that time to the millisecond; an older stamp, with only
// its whole-second `installed:` line, reads as that second and says so.
test('install-stamp: installed-ms records the write to the millisecond; an older stamp reads its whole second, not precise', () =>
{
    const p = project();
    const { dest, text } = write(p);
    assert.match(text, /^installed: 2026-09-22T10:00:00Z\ninstalled-ms: 1790071200000$/m);
    const { readInstalledAt } = require('./install/stamp-command.mts') as StampModule;
    assert.deepStrictEqual(readInstalledAt(dest), { ms: Date.parse('2026-09-22T10:00:00.000Z'), precise: true });
    fs.writeFileSync(dest, text.replace(/^installed-ms: .*\n/m, ''));
    assert.deepStrictEqual(readInstalledAt(dest), { ms: Date.parse('2026-09-22T10:00:00Z'), precise: false });
    assert.deepStrictEqual(readInstalledAt(path.join(p.base, 'absent.stamp')), { ms: NaN, precise: false });
});

// The stack ships no MCP server since 2.10.1: the lines its server layer wrote - the held picks, the engines, the denied
// servers, the always servers - are no part of a stamp this release writes, so an older stamp loses them on its next write.
test('install-stamp: the server layer\'s lines leave an older stamp on its next write', () =>
{
    const p = project();
    const dest = path.join(p.base, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(dest, ['sha: abc', 'version: 2.10.0', 'mcp-held: local:macos-control', 'control-engines: chrome', 'control-enabled: chrome',
        'browser-engines: chrome', 'playwright-browsers: chrome', 'mcp-denied: user:alfred-memory', 'installed-always-mcps: alfred-navigation', ''].join('\n'));
    const { text } = write(p);
    for (const key of ['mcp-held', 'control-engines', 'control-enabled', 'browser-engines', 'playwright-browsers', 'mcp-denied', 'installed-always-mcps'])
        assert.doesNotMatch(text, new RegExp(`^${key}:`, 'm'), key);
    assert.match(text, /^installed-always-rules: $/m);
});

test('install-stamp: every scope writes the stamp into the project - T16, R29', () =>
{
    const p = project();
    const acct = path.join(p.base, 'acct');
    assert.strictEqual(write(p, { scope: 'project' }).dest, path.join(p.base, '.claude', 'alfred-code.stamp'));
    assert.strictEqual(write(p, { scope: 'user', configDir: acct }).dest, path.join(p.base, '.claude', 'alfred-code.stamp'));
    assert.strictEqual(write(p, { scope: 'local', configDir: acct }).dest, path.join(p.base, '.claude', 'alfred-code.stamp'));
    assert.ok(!fs.existsSync(path.join(acct, 'alfred-code.stamp')), 'a user/local-scope write never touches the account dir');
});

test('install-stamp: shipped-hooks is one entry per FILE, not per matcher', () =>
{
    // The catalog wires guard-read-whole-file on both Read and Bash. That is one hook file, and a
    // stamp that listed it twice would make --installed-only compare against a list that does not
    // match anything on disk.
    const catalog = [
        { file: 'guard-read-whole-file.js', matcher: 'Read' },
        { file: 'guard-read-whole-file.js', matcher: 'Bash' },
        { file: 'docs-session.js', matcher: 'SessionStart' },
    ];
    assert.deepStrictEqual(shippedHooks(catalog), ['guard-read-whole-file', 'docs-session']);
    const { text } = write(project(), { hooksCatalog: catalog });
    assert.match(text, /^shipped-hooks: guard-read-whole-file,docs-session$/m);
});

test('install-stamp: installed-always records what is CARRIED, not what shipped - and no server since 2.10.1', () =>
{
    const p = project({
        rules: ['alfred-interaction'],                 // security shipped but is not on disk
        servers: { 'alfred-navigation': {} },           // an older release's registration: no line of its own
    });
    const { text } = write(p);
    assert.match(text, /^installed-always-rules: alfred-interaction$/m);
    assert.doesNotMatch(text, /^installed-always-mcps:/m);
});

test('install-stamp: a missing or malformed input is empty, never a crash', () =>
{
    const p = project();
    fs.writeFileSync(path.join(p.base, '.mcp.json'), '{ not json');
    fs.writeFileSync(path.join(p.base, '.claude', 'settings.json'), '');
    fs.rmSync(path.join(p.src, 'meta', 'recommendations.json'));
    const { text } = write(p);
    assert.match(text, /^installed-always-rules: $/m);
    assert.match(text, /^sha: f{40}$/m, 'the rest of the stamp was lost with the unreadable inputs');
});

test('install-stamp: installedAlways reads the always rules on disk, and nothing of a server', () =>
{
    const p = project({ rules: ['alfred-security'], servers: { 'alfred-memory': {} } });
    const got = installedAlways({
        recommendations: path.join(p.src, 'meta', 'recommendations.json'),
        rulesDir: path.join(p.base, '.claude', 'rules'),
    });
    assert.deepStrictEqual(got, { rules: ['alfred-security'] });
});

test('install-stamp: installedAlways lists the always-on rules found in the store after the move', () =>
{
    const p = project({ rules: [] });
    const store = path.join(p.base, '.alfred', 'stack', 'rules');
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(store, 'alfred-security.md'), 'x');
    const got = installedAlways({ recommendations: path.join(p.src, 'meta', 'recommendations.json'), rulesDir: [store, path.join(p.base, '.claude', 'rules')] });
    assert.deepStrictEqual(got, { rules: ['alfred-security'] });
});

// T3: the skills and seats this run installed, so the next --installed-only can read back an item a
// release MOVED into an entry this project has not enabled - the new placement alone loses it.
test('install-stamp: picked-skills / picked-agents record what this run installed, and read back', () =>
{
    const p = project();
    const { dest, text } = write(p, { picked: { skills: ['csharp', 'dotnet'], agents: ['evidence-gatherer'] } });
    assert.match(text, /^picked-skills: csharp,dotnet$/m);
    assert.match(text, /^picked-agents: evidence-gatherer$/m);
    assert.deepStrictEqual(readPicked(dest), { skills: ['csharp', 'dotnet'], agents: ['evidence-gatherer'] });
});

// Ruling R55: the copy route's None is read back only when the LAST run was the copy route, and the
// stamp is the one record of that - a leftover prelude on disk is not.
test('install-stamp: hooks-route records the route the hooks took, and a stamp without it reads as unknown', () =>
{
    for (const route of ['copy', 'plugin'])
    {
        const { dest, text } = write(project(), { hooksRoute: route });
        assert.match(text, new RegExp(`^hooks-route: ${route}$`, 'm'));
        assert.strictEqual(readHooksRoute(dest), route);
    }
    const p = project();
    const file = path.join(p.base, 'old.stamp');
    for (const body of ['sha: abc\nshipped-hooks: a,b\n', 'hooks-route: \n', 'hooks-route: both\n', 'hooks-route: copyish\n'])
    {
        fs.writeFileSync(file, body);
        assert.strictEqual(readHooksRoute(file), null, JSON.stringify(body));
    }
    assert.strictEqual(readHooksRoute(path.join(p.base, 'absent.stamp')), null);
    assert.doesNotMatch(write(project()).text, /^hooks-route:/m, 'no route given records none - never a guess');
});

// NM1 (fix round 3): markHooksRoute patches ONLY the route line, in place, before the hooks layer
// prunes anything - so a run that dies right after never leaves a stale value behind.
test('install-stamp: markHooksRoute patches only the hooks-route line, leaving every other line untouched', () =>
{
    const p = project();
    const { dest, text: original } = write(p, { hooksRoute: 'copy', action: 'update' });
    assert.ok(markHooksRoute(dest, 'plugin'));
    const patched = fs.readFileSync(dest, 'utf8');
    assert.match(patched, /^hooks-route: plugin$/m);
    assert.strictEqual(patched.replace(/^hooks-route: .*$/m, ''), original.replace(/^hooks-route: .*$/m, ''),
        'every other line must be byte-identical - this is a targeted patch, never a re-render');

    // No existing hooks-route line: one is appended right after shipped-hooks, never guessed at a
    // second position, and never invented when there is no stamp to patch at all.
    const p2 = project();
    const { dest: dest2 } = write(p2, { hooksRoute: undefined });
    assert.doesNotMatch(fs.readFileSync(dest2, 'utf8'), /^hooks-route:/m);
    assert.ok(markHooksRoute(dest2, 'copy'));
    assert.match(fs.readFileSync(dest2, 'utf8'), /^shipped-hooks: .*\nhooks-route: copy$/m);

    assert.strictEqual(markHooksRoute(null, 'copy'), false, 'no file to patch - a fresh install with no prior stamp');
    assert.strictEqual(markHooksRoute(path.join(p.base, 'absent.stamp'), 'copy'), false, 'a missing file is reported, never crashed on');
});

test('install-stamp: a stamp without the picked lines (an older install, the shell twin) reads as null - never as an empty pick', () =>
{
    const p = project();
    const file = path.join(p.base, 'old.stamp');
    fs.writeFileSync(file, 'sha: abc\nshipped-hooks: a,b\n');
    assert.strictEqual(readPicked(file), null);
    assert.strictEqual(readPicked(path.join(p.base, 'absent.stamp')), null);
    fs.writeFileSync(file, 'sha: abc\npicked-skills: \npicked-agents: \n');
    assert.deepStrictEqual(readPicked(file), { skills: [], agents: [] }, 'recorded empty is an answer');
    const { text } = write(project());
    assert.match(text, /^picked-skills: $/m, 'no picks given is an empty line, never a crash');
});

// Library route: the hash of every library copy this run wrote, so validate and status can tell a
// hand edit from a stale copy, and the next update can say it overwrote one.
test('install-stamp: the stamp records library hashes and reads them back', () =>
{
    const p = project();
    const { dest, text } = write(p, { library: { skills: { demo: 'aa', other: 'cc' }, agents: { seat: 'bb' } } });
    assert.match(text, /^library-skills: demo=aa,other=cc$/m);
    assert.match(text, /^library-agents: seat=bb$/m);
    assert.match(text, /^library-rules: $/m, 'no rules given is an empty line, like the other two');
    assert.deepStrictEqual(readLibrary(dest), { version: '1.0.0', skills: { demo: 'aa', other: 'cc' }, agents: { seat: 'bb' }, rules: {}, invalid: 0 });
});

// Review finding 4: the N1 rule for the library lines too - a name that is not one path segment of the
// installer's own shape is dropped on read, before it can reach a path join or a removal.
test('install-stamp: readLibrary drops every library name the installer never writes', () =>
{
    const p = project();
    const file = path.join(p.base, 'hostile.stamp');
    const h = '1'.repeat(64);
    fs.writeFileSync(file, `version: 2.0.0\nlibrary-skills: ../../src=${h},csharp=${h},..=${h},a/b=${h},Bad=${h}\nlibrary-agents: ../x=${h},seat=${h}\nlibrary-rules: ..\\..\\win=${h},alfred-git=${h}\n`);
    assert.deepStrictEqual(readLibrary(file), { version: '2.0.0', skills: { csharp: h }, agents: { seat: h }, rules: { 'alfred-git': h }, invalid: 6 }, 'dropped, and counted for library-check\'s finding');
});

test('install-stamp: a stamp without library lines, or no stamp, reads as null; recorded empty is an answer', () =>
{
    const p = project();
    const file = path.join(p.base, 'old.stamp');
    fs.writeFileSync(file, 'sha: abc\nversion: 1.2.0\npicked-skills: csharp\n');
    assert.strictEqual(readLibrary(file), null);
    assert.strictEqual(readLibrary(path.join(p.base, 'absent.stamp')), null);
    fs.writeFileSync(file, 'sha: abc\nversion: 1.3.0\nlibrary-skills: \nlibrary-agents: garbage,x=\n');
    assert.deepStrictEqual(readLibrary(file), { version: '1.3.0', skills: {}, agents: { x: '' }, rules: {}, invalid: 0 }, 'a malformed pair is skipped, never a crash');
    const { text } = write(project());
    assert.match(text, /^library-skills: $/m, 'no library given is an empty line');
});

// R29: rules are a third `library` kind, same as skills and agents.
test('install-stamp: the stamp records rule hashes alongside skills and agents', () =>
{
    const p = project();
    const { dest, text } = write(p, { library: { skills: { demo: 'aa' }, agents: { seat: 'bb' }, rules: { 'alfred-git': 'cc' } } });
    assert.match(text, /^library-rules: alfred-git=cc$/m);
    assert.deepStrictEqual(readLibrary(dest), { version: '1.0.0', skills: { demo: 'aa' }, agents: { seat: 'bb' }, rules: { 'alfred-git': 'cc' }, invalid: 0 });
});

// R29: a stamp a 1.x (pre-rules) release wrote carries library-skills/library-agents but no
// library-rules line at all. It must read as a STAMP (skills/agents drift checking must keep
// working), with an empty rules map - never null, and never a crash - so the first update after
// this release records fresh hashes instead of reporting every rule as drift.
test('install-stamp: a stamp with library-skills/agents but no library-rules line reads rules as empty, not null', () =>
{
    const p = project();
    const file = path.join(p.base, 'old.stamp');
    fs.writeFileSync(file, 'sha: abc\nversion: 1.4.0\nlibrary-skills: demo=aa\nlibrary-agents: seat=bb\n');
    assert.deepStrictEqual(readLibrary(file), { version: '1.4.0', skills: { demo: 'aa' }, agents: { seat: 'bb' }, rules: {}, invalid: 0 });
});

// R10 THE LEDGER: what the run MANAGES beyond the copies - the env keys it wrote (a hash of the value,
// per settings file), the deny entries, the copy route's hook wirings and .mcp.json entries, and every
// copy outside the library, and the other settings keys it seeded (`attribution`). Update removes what
// the prior stamp lists and this release no longer writes; uninstall removes it all; a value changed
// since it was written is the user's.
const LEDGER = {
    env: { 'settings.json': { ALFRED_CODE_INSTRUMENT: valueHash('0') }, 'settings.local.json': { ALFRED_CODE_MEMORY_DB: valueHash('/x/memory.db') } },
    deny: [{ file: 'settings.json', entry: 'Read(.env)' }, { file: 'settings.json', entry: 'Agent(alfred-code:angular-verifier)' }],
    hooks: [{ file: 'settings.json', hook: 'guard-secret-value.js', id: 'a'.repeat(64) }],
    mcp: { navigation: 'b'.repeat(64) },
    // Review finding 7: a local- or user-scope registration (the MCP copy route) is recorded with its scope.
    mcpAt: { local: { memory: '9'.repeat(64) }, user: { 'chrome-control': '8'.repeat(64) } },
    files: { 'hooks/docs.js': 'c'.repeat(64), 'skills/csharp': 'd'.repeat(64), 'agents/angular-verifier.md': 'e'.repeat(64), 'CLAUDE.md': 'f'.repeat(64) },
    settings: { 'settings.json': { 'attribution.commit': valueHash('""'), 'attribution.sessionUrl': valueHash('false') } },
};

test('install-stamp: the ledger lines record what the run manages and read back exactly (R10)', () =>
{
    const p = project();
    const { dest, text } = write(p, { ledger: LEDGER });
    assert.match(text, /^managed-env: settings\.json:ALFRED_CODE_INSTRUMENT=[0-9a-f]{64},settings\.local\.json:ALFRED_CODE_MEMORY_DB=[0-9a-f]{64}$/m);
    assert.match(text, /^managed-deny: settings\.json:Read\(\.env\),settings\.json:Agent\(alfred-code:angular-verifier\)$/m);
    assert.match(text, /^managed-hooks: settings\.json:guard-secret-value\.js:a{64}$/m);
    assert.match(text, /^managed-mcp: navigation=b{64},local:memory=9{64},user:chrome-control=8{64}$/m);
    assert.match(text, /^managed-files: hooks\/docs\.js=c{64},skills\/csharp=d{64},agents\/angular-verifier\.md=e{64},CLAUDE\.md=f{64}$/m);
    assert.match(text, /^managed-settings: settings\.json:attribution\.commit=[0-9a-f]{64},settings\.json:attribution\.sessionUrl=[0-9a-f]{64}$/m);
    assert.deepStrictEqual(readLedger(dest), LEDGER);
    assert.strictEqual(valueHash('0'), crypto.createHash('sha256').update('0').digest('hex'), 'a value hash is the sha256 of the value itself');
});

test('install-stamp: a stamp with no ledger line reads as null - the fallback; an empty line is an answer (R10)', () =>
{
    const p = project();
    const { dest, text } = write(p);
    assert.doesNotMatch(text, /^managed-/m, 'a caller that hands no ledger claims none');
    assert.strictEqual(readLedger(dest), null);
    assert.strictEqual(readLedger(path.join(p.base, 'absent.stamp')), null);
    const empty = write(project(), { ledger: emptyLedger() });
    assert.match(empty.text, /^managed-env: $/m);
    assert.deepStrictEqual(readLedger(empty.dest), { env: {}, deny: [], hooks: [], mcp: {}, mcpAt: {}, files: {}, settings: {} }, 'recorded none is not the same answer as no ledger');
    const partial = path.join(p.base, 'partial.stamp');
    fs.writeFileSync(partial, 'sha: abc\nmanaged-env: settings.json:ALFRED_CODE_X=' + 'f'.repeat(64) + '\n');
    assert.deepStrictEqual(readLedger(partial), { env: { 'settings.json': { ALFRED_CODE_X: 'f'.repeat(64) } }, deny: null, hooks: null, mcp: null, mcpAt: null, files: null, settings: null }, 'a kind with no line reads null');
});

// N1's rule for the ledger: a stamp is a project file a clone can fill with any text, and every name it
// records reaches a path join or a settings write - so an entry of any other shape is dropped on read.
test('install-stamp: readLedger drops every entry of a shape the installer never writes (R10, N1)', () =>
{
    const p = project();
    const file = path.join(p.base, 'hostile.stamp');
    const h = '1'.repeat(64);
    fs.writeFileSync(file, [
        `managed-env: settings.json:ALFRED_CODE_OK=${h},../x.json:ALFRED_CODE_A=${h},settings.json:lower=${h},settings.json:ALFRED_CODE_B=nothex`,
        'managed-deny: settings.json:Read(.env),other.json:Read(*.pem),settings.json:',
        `managed-hooks: settings.json:guard-x.js:${h},settings.json:../../evil.js:${h},settings.json:guard-y.js:short`,
        `managed-mcp: navigation=${h},../evil=${h},Bad Name=${h},local:memory=${h},local:../evil=${h},global:navigation=${h},user:x=short`,
        `managed-files: hooks/docs.js=${h},hooks/../../etc=${h},../outside=${h},rules/x.md=${h},skills/a/b=${h},skills/..=${h},../CLAUDE.md=${h}`,
        `managed-settings: settings.json:attribution.pr=${h},settings.json:attribution.__proto__=${h},settings.json:attribution.constructor=${h},settings.json:model=${h},x.json:attribution.pr=${h}`,
        '',
    ].join('\n'));
    assert.deepStrictEqual(readLedger(file), {
        env: { 'settings.json': { ALFRED_CODE_OK: h } },
        deny: [{ file: 'settings.json', entry: 'Read(.env)' }],
        hooks: [{ file: 'settings.json', hook: 'guard-x.js', id: h }],
        mcp: { navigation: h },
        mcpAt: { local: { memory: h } },
        files: { 'hooks/docs.js': h },
        settings: { 'settings.json': { 'attribution.pr': h } },
    });
});

test('install-stamp: stampPath is where writeStamp writes - the project, whatever scope or configDir is handed in', () =>
{
    const p = project();
    const acct = path.join(p.base, 'acct');
    const want = path.join(p.base, '.claude', 'alfred-code.stamp');
    assert.strictEqual(stampPath({ scope: 'project', configDir: acct, projectRoot: p.base }), want);
    assert.strictEqual(stampPath({ scope: 'user', configDir: acct, projectRoot: p.base }), want);
    assert.strictEqual(stampPath({ scope: 'local', configDir: acct, projectRoot: p.base }), want);
    assert.strictEqual(write(p).dest, want);
});

test('install-stamp: stampFiles reads the stamp from the PROJECT whatever scope/configDir is handed in', () =>
{
    const p = project();
    const acct = path.join(p.base, 'acct');
    const at = { scope: 'user', configDir: acct, projectRoot: p.base };
    assert.deepStrictEqual(stampFiles(at), { read: null, write: stampPath(at) });
    write(p, { scope: 'user', configDir: acct });
    assert.strictEqual(stampFiles(at).read, stampPath(at));
});

// I3 (R47): the stamp's own `scope:` line, read back verbatim (the resolution of '' into that value
// is args.js/alfred-code.js's job, not this reader's).
test('readStampScope: reads the scope line back, and empty when the file is absent or has none', () =>
{
    const p = project();
    const file = path.join(p.base, '.claude', 'x.stamp');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'sha: abc\nscope: local\nversion: 2.0.0\n');
    assert.strictEqual(readStampScope(file), 'local');
    assert.strictEqual(readStampScope(path.join(p.base, 'does-not-exist.stamp')), '');
    fs.writeFileSync(file, 'sha: abc\nversion: 2.0.0\n');
    assert.strictEqual(readStampScope(file), '');
});

// N1 (R58 fix round 2, security): a name a stamp records is validated before it ever reaches a path
// join, a copy, or a printed 'rm -rf' - one path segment, the installer's own skill-name shape.
test('validItemName: rejects an empty name, .., ../.., ../plugins, an absolute path, and a name with a slash', () =>
{
    const dir = path.join(TMP, 'skills-dir');
    fs.mkdirSync(dir, { recursive: true });
    for (const bad of ['', '.', '..', '../..', '../plugins', '/etc', 'foo/bar', 'a\\b'])
        assert.strictEqual(validItemName(bad, dir), false, `'${bad}' must be rejected`);
    assert.strictEqual(validItemName('csharp', dir), true);
    assert.strictEqual(validItemName('dotnet-data-access', dir), true);
});

// I1 (Task 18a review): 'initialised' is a line only /alfred-code:init writes (its memory step,
// `memory.js init`, on success). Every other run carries it forward. A fresh install writes
// `pending`, and so does a stamp from before the line: Claude's own memory switch says nothing since the stack ships no
// memory server (2.10.1), and every stamp since 2.0.0 carries the line.
test('initialised: fresh is pending, the line is carried, a pre-line stamp is pending whatever the memory switch, init marks it (I1)', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const root = path.join(TMP, `init-${seq++}`);
    const claude = path.join(root, '.claude');
    fs.mkdirSync(claude, { recursive: true });
    const file = path.join(claude, 'alfred-code.stamp');
    const now = new Date('2026-09-25T10:00:00Z');
    const setMemory = (value: boolean | undefined, name = 'settings.json') => fs.writeFileSync(path.join(claude, name), JSON.stringify(value === undefined ? {} : { autoMemoryEnabled: value }));

    assert.strictEqual(stamp.installState(root), 'not-installed');
    assert.strictEqual(stamp.initialisedValue({ claudeDir: claude, now }), 'pending', 'no stamp yet - a fresh install');

    fs.writeFileSync(file, 'version: 2.0.0\ninitialised: pending\n');
    setMemory(false);   // the user's own switch-off, before any init
    assert.strictEqual(stamp.installState(root), 'installed', 'pending wins over a switch the user set themselves');
    assert.strictEqual(stamp.initialisedValue({ claudeDir: claude, now }), 'pending', 'carried');

    fs.writeFileSync(file, 'version: 1.3.0\nscope: project\n');   // a stamp from before the line
    assert.strictEqual(stamp.installState(root), 'installed', 'a pre-line install whose memory is off still owes init');
    assert.strictEqual(stamp.initialisedValue({ claudeDir: claude, now }), 'pending');
    setMemory(undefined);
    setMemory(false, 'settings.local.json');
    assert.strictEqual(stamp.installState(root), 'installed', 'the local file says nothing either');
    fs.rmSync(path.join(claude, 'settings.local.json'));

    assert.strictEqual(stamp.markInitialised(claude, now), true);
    assert.match(fs.readFileSync(file, 'utf8'), /^initialised: 2026-09-25T10:00:00Z$/m);
    assert.strictEqual(stamp.installState(root), 'initialised');
    fs.writeFileSync(file, 'version: 2.0.0\ninitialised: pending\nlibrary-rules: \n');
    stamp.markInitialised(claude, now);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'version: 2.0.0\ninitialised: 2026-09-25T10:00:00Z\nlibrary-rules: \n', 'replaced in place');
    assert.strictEqual(stamp.initialisedValue({ claudeDir: claude, now: new Date() }), '2026-09-25T10:00:00Z', 'a later run carries the date');

    fs.rmSync(file);
    fs.mkdirSync(path.join(claude, 'hooks'));
    fs.writeFileSync(path.join(claude, 'hooks', 'docs.js'), '');
    assert.strictEqual(stamp.markInitialised(claude, now), false, 'no stamp to mark - nothing written');
    assert.ok(!fs.existsSync(file));
    assert.strictEqual(stamp.installState(root), 'installed', 'a copied engine is an install; no stamp, memory on');

    // The CLI the router runs: one word on stdout.
    const cli = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'state', root], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'no-account') } });
    assert.strictEqual(cli.status, 0, cli.stderr);
    assert.strictEqual(cli.stdout, 'installed\n');

    // init's close: `mark` dates the line in the checkout that holds the record, and says so; no stamp, nothing written.
    fs.writeFileSync(file, 'version: 2.10.1\ninitialised: pending\n');
    const mark = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'mark', root], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'no-account') } });
    assert.strictEqual(mark.status, 0, mark.stderr);
    assert.match(mark.stdout, /^initialised: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n$/);
    assert.strictEqual(stamp.installState(root), 'initialised');
    fs.rmSync(file);
    const none = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'mark', root], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(root, 'no-account') } });
    assert.strictEqual(none.status, 1);
    assert.match(none.stdout, /^initialised: not written - no stamp here/);
    assert.ok(!fs.existsSync(file));
});

// A legacy COPY-route install that never wrote a stamp, and copied no `hooks/docs.js`, holds no install
// record - so it read `not-installed`, setup took the fresh ladder and update sent it back to setup. Two
// INDEPENDENT signatures of the stack make it `legacy-unstamped`, update's to take: the stack's hook files in
// `.claude/hooks`, a stack env key in settings, three or more stack skill, seat or rule names. One is never
// enough - skills alone are a project's own as often as the stack's - and the hooks' record list is not
// extended, so they stay down until the update writes the stamp.
interface LegacyTreeOptions
{
    names?: string[]; own?: string[]; hooks?: string[]; agents?: string[]; rules?: string[];
    env?: Record<string, string> | null; local?: Record<string, string> | null; raw?: string | null;
}
const legacyTree = ({ names = [], own = [], hooks = [], agents = [], rules = [], env = null, local = null, raw = null }: LegacyTreeOptions = {}): string =>
{
    const root = path.join(TMP, `legacy-unstamped-${seq++}`);
    const claude = path.join(root, '.claude');
    fs.mkdirSync(claude, { recursive: true });
    for (const n of [...names, ...own])
    {
        fs.mkdirSync(path.join(claude, 'skills', n), { recursive: true });
        fs.writeFileSync(path.join(claude, 'skills', n, 'SKILL.md'), `---\nname: ${n}\n---\n`);
    }
    for (const [dir, list] of [['hooks', hooks], ['agents', agents], ['rules', rules]] as [string, string[]][])
        for (const f of list) { fs.mkdirSync(path.join(claude, dir), { recursive: true }); fs.writeFileSync(path.join(claude, dir, f), 'x\n'); }
    if (env) fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ env }));
    if (raw !== null) fs.writeFileSync(path.join(claude, 'settings.json'), raw);
    if (local) fs.writeFileSync(path.join(claude, 'settings.local.json'), JSON.stringify({ env: local }));
    return root;
};
test('installState: an unstamped legacy copy-route install reads legacy-unstamped on two signatures, never on one', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const { neverSetUp } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    const { renamed } = (require('./install/manifest.mts') as typeof import('./install/manifest.mts')).loadManifest(path.join(import.meta.dirname, '..'));
    const oldSkills = Object.keys(renamed.skills).slice(0, 3);
    const oldSeat = `${Object.keys(renamed.agents)[0]}.md`;
    const legacyKey = { ALFRED_CODE_DOCS_PATH: '.claude/docs' };
    const env = { CLAUDE_CONFIG_DIR: path.join(TMP, 'no-account') };
    const state = (root: string) => stamp.installState(root, env);

    const full = legacyTree({ names: oldSkills, own: ['my-own-helper'], hooks: ['guard-catastrophic-rm.js', 'hook-prelude.mts'], agents: [oldSeat], rules: ['alfred-security.md'], env: { ...legacyKey, MY_OWN_VAR: '1' } });
    assert.strictEqual(state(full), 'legacy-unstamped');
    assert.strictEqual(neverSetUp({ CLAUDE_PLUGIN_ROOT: '/x', CLAUDE_PROJECT_DIR: full }), true, 'no install record - the hooks stay down until the update writes one');
    const cli = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'state', full], { encoding: 'utf8', env: { ...process.env, ...env } });
    assert.strictEqual(cli.stdout, 'legacy-unstamped\n', cli.stderr);

    // One signature is none: the stack's names alone (plus the project's own skill), its hooks alone, its env alone.
    assert.strictEqual(state(legacyTree({ names: [...oldSkills, 'markdown-style', 'docs-as-code'], own: ['my-own-helper'], agents: [oldSeat], rules: ['alfred-security.md'] })), 'not-installed', 'skills, seats and rules are ONE signature');
    assert.strictEqual(state(legacyTree({ hooks: ['guard-catastrophic-rm.js', 'guard-read-whole-file.js'] })), 'not-installed');
    assert.strictEqual(state(legacyTree({ env: legacyKey })), 'not-installed');
    // Any two are enough; the local settings file counts as the shared one does.
    assert.strictEqual(state(legacyTree({ hooks: ['guard-catastrophic-rm.js'], env: legacyKey })), 'legacy-unstamped');
    assert.strictEqual(state(legacyTree({ hooks: ['docs-session.js'], local: { ALFRED_CODE_HOOKS_OFF: 'x' } })), 'legacy-unstamped');
    assert.strictEqual(state(legacyTree({ names: oldSkills, env: legacyKey })), 'legacy-unstamped');
    // Under three names is no signature - a single common name is the project's as often as ours.
    assert.strictEqual(state(legacyTree({ names: oldSkills.slice(0, 2), env: legacyKey })), 'not-installed');
    // The project's own files and keys are no signature at all.
    assert.strictEqual(state(legacyTree({ own: ['a', 'b', 'c', 'd'], hooks: ['my-check.js', 'hook-prelude.mts'], agents: ['mine.md'], rules: ['mine.md'], env: { MY_OWN_VAR: '1', STACK_X: '2' } })), 'not-installed');
    // A settings file that does not parse is no signature, and never a throw.
    assert.strictEqual(state(legacyTree({ hooks: ['guard-catastrophic-rm.js'], raw: '{ not json' })), 'not-installed');
    assert.strictEqual(state(legacyTree({ hooks: ['guard-catastrophic-rm.js'], raw: '["x"]' })), 'not-installed');

    // An install record wins: the update's stamp makes it an ordinary install.
    fs.writeFileSync(path.join(full, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: pending\n');
    assert.strictEqual(state(full), 'installed');
    assert.strictEqual(stamp.legacyUnstamped(full), false, 'recorded - no longer unstamped');

    // Read where a run started in it would install: the git top level, from a subdirectory.
    const repo = legacyTree({ hooks: ['guard-catastrophic-rm.js'], env: legacyKey });
    execFileSync('git', ['init', '-q', repo]);
    fs.mkdirSync(path.join(repo, 'src'));
    assert.strictEqual(state(path.join(repo, 'src')), 'legacy-unstamped');
});

// M3: the skill, seat and rule names count only when a project could not plausibly have them of its own - the
// stack's `alfred-` / `project-` prefixes and a renamed item's old name. A catalog name like `typescript`, `npm`
// or `javascript` is a project's own as often as the stack's, so a tree left after an uninstall (a changed stack
// env key kept) beside the project's own such skills is no install for update to take over.
test('M3 installState: generic catalog names are no signature - one stack env key beside the project\'s own typescript, javascript and npm reads not-installed', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const env = { CLAUDE_CONFIG_DIR: path.join(TMP, 'no-account') };
    const state = (root: string) => stamp.installState(root, env);
    const leftover = { ALFRED_CODE_DOCS_PATH: 'docs' };
    const own = legacyTree({ own: ['typescript', 'javascript', 'npm', 'markdown-style', 'devops'], agents: ['security-auditor.md'], rules: ['markdown-docs.md'], env: leftover });
    for (const n of ['typescript', 'javascript', 'npm']) fs.writeFileSync(path.join(own, '.claude', 'skills', n, 'SKILL.md'), `---\nname: ${n}\ndescription: our team's ${n} notes\n---\nOurs.\n`);
    assert.strictEqual(state(own), 'not-installed');
    assert.strictEqual(stamp.legacySignature(own), false);
    // Positive control: names only the stack uses - its prefixes, a renamed item's old name - still count.
    const { renamed } = (require('./install/manifest.mts') as typeof import('./install/manifest.mts')).loadManifest(path.join(import.meta.dirname, '..'));
    const olds = Object.keys(renamed.skills);
    const prefixed = olds.find((n) => /^project-/.test(n));
    const bareOld = olds.find((n) => !/^(alfred|project)-/.test(n));
    const alfredOld = olds.find((n) => /^alfred-/.test(n));
    assert.ok(prefixed && bareOld && alfredOld, 'the manifest renames a prefixed and an unprefixed skill');
    assert.strictEqual(state(legacyTree({ names: [alfredOld, prefixed, bareOld], env: leftover })), 'legacy-unstamped');
    assert.strictEqual(state(legacyTree({ names: [alfredOld, 'typescript', 'npm'], env: leftover })), 'not-installed', 'one stack name and two generic ones are under three');
});

// N2 (Task 18a re-review, R90): a git worktree carries no `.claude/` record of its own (ignored), so the
// hooks read the main checkout's record and count the worktree set up.
// R95 (Task 18b fix round 1): the COMMANDS must not - every reader after their gate reads the worktree's
// own `.claude`, and the review measured the loop that made (update names setup, setup names update).
// So the state is its own: 'worktree-of-installed', with the main checkout's path beside it.
const worktreeOf = () =>
{
    const main = path.join(TMP, `wt-main-${seq++}`);
    fs.mkdirSync(main, { recursive: true });
    const git = (...a: string[]) => execFileSync('git', ['-C', main, ...a], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    fs.writeFileSync(path.join(main, 'README.md'), 'x\n');
    git('add', 'README.md');
    git('commit', '-q', '-m', 'init');
    fs.mkdirSync(path.join(main, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(main, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: 2026-09-25T10:00:00Z\n');
    const wt = path.join(main, '.claude', 'worktrees', 'feat');
    git('worktree', 'add', '-q', wt);
    return { main, wt };
};
test('installState: a worktree with no record of its own is a worktree of the installed checkout - the hooks still count it set up (N2, R95)', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const { neverSetUp } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    const { main, wt } = worktreeOf();
    const env = { CLAUDE_CONFIG_DIR: path.join(main, 'no-account') };
    const real = (p: string | null | undefined) => fs.realpathSync.native(p as string);      // the file system's own letter case, as git names it
    assert.strictEqual(stamp.installState(wt, env), 'worktree-of-installed', 'never the main checkout\'s own state');
    assert.strictEqual(real(stamp.worktreeMain(wt)), real(main), 'the main checkout is named');
    assert.strictEqual(stamp.installState(path.join(wt), env), 'worktree-of-installed');
    assert.strictEqual(neverSetUp({ CLAUDE_PLUGIN_ROOT: '/x', CLAUDE_PROJECT_DIR: wt }), false, 'the hooks keep counting it set up');
    const cli = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'state', wt], { encoding: 'utf8', env: { ...process.env, ...env } });
    const [word, at] = cli.stdout.trim().split(' ');
    assert.strictEqual(word, 'worktree-of-installed', cli.stderr);
    assert.strictEqual(real(at), real(main), 'the CLI carries the main path');
    fs.writeFileSync(path.join(main, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: pending\n');
    assert.strictEqual(stamp.installState(wt, env), 'worktree-of-installed', 'initialised or not, the install is the main checkout\'s');
    assert.strictEqual(stamp.installState(main, env), 'installed', 'the main checkout reads its own state');
    assert.strictEqual(stamp.worktreeMain(main), null);
    fs.rmSync(path.join(main, '.claude', 'alfred-code.stamp'));
    assert.strictEqual(stamp.installState(wt, env), 'not-installed');
    assert.strictEqual(stamp.worktreeMain(wt), null);
    assert.strictEqual(neverSetUp({ CLAUDE_PLUGIN_ROOT: '/x', CLAUDE_PROJECT_DIR: wt }), true, 'and agree again');
    // A worktree that holds its OWN record is an install of its own.
    fs.writeFileSync(path.join(main, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: pending\n');
    fs.mkdirSync(path.join(wt, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(wt, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: 2026-09-25T10:00:00Z\n');
    assert.strictEqual(stamp.installState(wt, env), 'initialised');
    assert.strictEqual(stamp.worktreeMain(wt), null);
});

// Seam delta 2: an install record in a folder BETWEEN the launch folder and the git top (a package of a monorepo) is the
// tree's own, not a worktree's main checkout - `checkoutsOf` returns those folders, so `ownCheckouts` must include them.
test('installState: a record in a folder between the launch folder and the git top is the tree\'s own, never a worktree of an install', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const top = path.join(TMP, `between-${seq++}`);
    const pkg = path.join(top, 'packages', 'app');
    const launch = path.join(pkg, 'src');
    fs.mkdirSync(launch, { recursive: true });
    execFileSync('git', ['-C', top, 'init', '-q'], { stdio: 'ignore' });
    fs.mkdirSync(path.join(pkg, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(pkg, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\ninitialised: 2026-09-25T10:00:00Z\n');
    const env = { CLAUDE_CONFIG_DIR: path.join(top, 'no-account') };
    assert.strictEqual(stamp.worktreeMain(launch), null, 'no worktree main is named');
    assert.strictEqual(stamp.installState(launch, env), 'initialised');
});

// M5 (Task 18b fix round 1): the scope validate passes to every installer call is read by the same
// script as the state - a `global` line read as `user`, anything else (absent, hand-edited) as `project` -
// never a grep of the file.
test('installScope: the stamp\'s scope, `global` as user, anything else as project (M5)', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const root = path.join(TMP, `scope-${seq++}`);
    const claude = path.join(root, '.claude');
    fs.mkdirSync(claude, { recursive: true });
    assert.strictEqual(stamp.installScope(root), 'project', 'no stamp at all');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 1.3.0\nscope: global\n');
    assert.strictEqual(stamp.installScope(root), 'user', 'a `global` line reads as user');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 2.0.0\nscope: local\n');
    assert.strictEqual(stamp.installScope(root), 'local');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 2.0.0\nscope: ../bogus\n');
    assert.strictEqual(stamp.installScope(root), 'project', 'a value that is no scope');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 2.0.0\n');
    assert.strictEqual(stamp.installScope(root), 'project', 'no scope line');
    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 2.0.0\nscope: user\n');
    const cli = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'scope', root], { encoding: 'utf8' });
    assert.strictEqual(cli.stdout, 'user\n', cli.stderr);
});

// A-I1 / N1: the state and the scope read the PROJECT's own record only. A stamp in the account dir is no
// project's install - a project holding only a copied engine reads an ordinary pending install at project
// scope beside it, and a repo never set up stays not-installed.
test('installState / installScope: an account-dir stamp is never read as this project\'s (A-I1, N1)', () => {
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const root = path.join(TMP, `acct-scope-${seq++}`);
    const claude = path.join(root, '.claude');
    const acct = path.join(root, 'acct');
    fs.mkdirSync(path.join(claude, 'hooks'), { recursive: true });
    fs.mkdirSync(acct, { recursive: true });
    fs.writeFileSync(path.join(claude, 'hooks', 'docs.js'), '');
    fs.writeFileSync(path.join(acct, 'alfred-code.stamp'), 'sha: abc\nversion: 1.3.0\nscope: global\n');
    const env = { CLAUDE_CONFIG_DIR: acct };
    assert.strictEqual(stamp.installState(root, env), 'installed', 'a copied engine is an ordinary pending install');
    assert.strictEqual(stamp.installScope(root, env), 'project', 'the account stamp\'s scope is not this project\'s');
    const cli = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install', 'stamp.js'), 'scope', root], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: acct } });
    assert.strictEqual(cli.stdout, 'project\n', cli.stderr);

    const bare = path.join(TMP, `acct-scope-bare-${seq++}`);
    fs.mkdirSync(bare, { recursive: true });
    assert.strictEqual(stamp.installState(bare, env), 'not-installed');
    assert.strictEqual(stamp.installScope(bare, env), 'project');

    fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'version: 2.0.0\nscope: local\n');
    assert.strictEqual(stamp.installScope(root, env), 'local', 'the project\'s own stamp is the one read');
});
// Matrix FAIL F-BOM (2.1.6): ONE reader for every JSON file a person may have edited. A leading BOM is stripped; a BOM
// plus garbage is still unreadable.
test('json-file: a leading BOM is stripped before the parse, and a BOM plus garbage is still unreadable (matrix F-BOM)', () =>
{
    const { parseJson, readJson, stripBom } = require('./install/json-file.mts') as typeof import('./install/json-file.mts');
    const dir = fs.mkdtempSync(path.join(TMP, 'jf-'));
    const write = (name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
    assert.deepStrictEqual(parseJson('\uFEFF{"a":1}'), { a: 1 });
    assert.deepStrictEqual(parseJson('{"a":1}'), { a: 1 });
    assert.throws(() => parseJson('\uFEFF{"a":'), SyntaxError, 'a BOM plus garbage is not JSON');
    assert.throws(() => parseJson('\uFEFF\uFEFF{"a":1}'), SyntaxError, 'only ONE leading BOM is the encoding mark');
    assert.strictEqual(stripBom('x\uFEFF'), 'x\uFEFF', 'a BOM past byte 0 is content');
    assert.deepStrictEqual(readJson(write('ok.json', '\uFEFF{"mcpServers":{"a":{}}}')), { mcpServers: { a: {} } });
    assert.deepStrictEqual(readJson(write('bad.json', '\uFEFF{"mcpServers":')), {}, 'unreadable reads as empty, like before');
    assert.deepStrictEqual(readJson(path.join(dir, 'absent.json')), {});
});

// Matrix F-BOM follow-up (2.1.6, V1): the legacy signature's settings read goes through the shared reader too - a BOM'd
// settings.json holding a stack env key is a signature hit, not an empty file.
test('legacySignature: a stack env key in a BOM\'d settings.json counts, and a BOM plus garbage still claims nothing (V1)', () =>
{
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const raw = `\uFEFF${JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } })}`;
    assert.strictEqual(stamp.legacySignature(legacyTree({ hooks: ['guard-catastrophic-rm.js'], raw })), true, 'hooks + a BOM\'d env key are two hits');
    assert.strictEqual(stamp.legacySignature(legacyTree({ hooks: ['guard-catastrophic-rm.js'], raw: '\uFEFF{"env": {' })), false, 'BOM plus garbage is no hit');
    assert.strictEqual(stamp.legacySignature(legacyTree({ hooks: ['guard-catastrophic-rm.js'], raw: '' })), false, 'an empty file is no hit');
});

test('install-stamp: the ledger round-trips settings.local.json:autoMemoryEnabled', () =>
{
    const p = project();
    const ledger = { ...LEDGER, settings: { ...LEDGER.settings, 'settings.local.json': { autoMemoryEnabled: valueHash('false') } } };
    const { dest, text } = write(p, { ledger });
    assert.match(text, /^managed-settings: .*settings\.local\.json:autoMemoryEnabled=[0-9a-f]{64}$/m);
    assert.deepStrictEqual(readLedger(dest), ledger);
});

// Memory P3: docs mode's row (memory-dir.mts) is one more top-level key the ledger must read back, or no update, switch or
// uninstall could take it back.
test('stamp: settings.local.json:autoMemoryDirectory=<hash> survives a render and read', () =>
{
    const p = project();
    const ledger = { ...LEDGER, settings: { ...LEDGER.settings, 'settings.local.json': { autoMemoryDirectory: valueHash(JSON.stringify('/p/.alfred/docs/memory')) } } };
    const { dest, text } = write(p, { ledger });
    assert.match(text, /^managed-settings: .*settings\.local\.json:autoMemoryDirectory=[0-9a-f]{64}$/m);
    assert.deepStrictEqual(readLedger(dest), ledger);
});

test('readDataLines reads secrets: dual <by>, a bare line as by \'\', and any other value as none (item 3)', () =>
{
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-secrets-')), 'alfred-code.stamp');
    for (const [text, want] of [['secrets: dual S1\n', { by: 'S1' }], ['secrets: dual run-1730000000000\n', { by: 'run-1730000000000' }], ['secrets: dual\n', { by: '' }], ['secrets: maybe\n', null], ['', null]])
    {
        fs.writeFileSync(file, `data-root: .alfred\n${text}`);
        assert.deepStrictEqual(stamp.readDataLines(file).secrets, want, JSON.stringify(text));
    }
});

// ------------------------------------------------------------------ workspace layering (spec 2.2)

const stampMod = stampLib;
const HASH = (c: string) => c.repeat(64);

test('install-stamp: own-picks and own-env round-trip; an empty line differs from no line', () =>
{
    const { dest, text } = write(project(), { ownPicks: ['skill typescript', 'agent planner'], ownEnv: ['ALFRED_CODE_SCORING'], instructionsBoth: 'declined' });
    assert.match(text, /^own-picks: agent\/planner,skill\/typescript$/m, 'the stamp spells a line category/name, sorted');
    assert.match(text, /^own-env: ALFRED_CODE_SCORING$/m);
    assert.match(text, /^instructions-both: declined$/m);
    assert.ok(text.indexOf('own-picks:') < text.indexOf('library-skills:'), 'the own lines sit before the library lines');
    assert.deepStrictEqual(stampMod.readOwnPicks(dest), ['agent planner', 'skill typescript']);
    assert.deepStrictEqual(stampMod.readOwnEnv(dest), ['ALFRED_CODE_SCORING']);
    assert.strictEqual(stampMod.readInstructionsBoth(dest), 'declined');
    const empty = write(project(), { ownPicks: [], ownEnv: [] });
    assert.match(empty.text, /^own-picks: $/m);
    assert.deepStrictEqual(stampMod.readOwnPicks(empty.dest), []);
    assert.deepStrictEqual(stampMod.readOwnEnv(empty.dest), []);
    const none = write(project());
    assert.strictEqual(stampMod.readOwnPicks(none.dest), null);
    assert.strictEqual(stampMod.readOwnEnv(none.dest), null);
    assert.strictEqual(stampMod.readInstructionsBoth(none.dest), '');
});

test('install-stamp: an own-picks entry of any other shape is dropped (the N1 rule)', () =>
{
    const file = path.join(project().base, 'odd.stamp');
    fs.writeFileSync(file, 'sha: x\nown-picks: skill/ok,skill/../x,colour/red,agent/a b\nown-env: ALFRED_CODE_A,not-a-key\n');
    assert.deepStrictEqual(stampMod.readOwnPicks(file), ['skill ok']);
    assert.deepStrictEqual(stampMod.readOwnEnv(file), ['ALFRED_CODE_A']);
});

test('install-stamp: readLedger keeps a stamp holding only managed-account or workspace-mcp rows and validates their keys', () =>
{
    const key = 'pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles';
    const file = path.join(project().base, 'acct.stamp');
    fs.writeFileSync(file, `sha: x\nmanaged-account: settings.json:${key}=${HASH('a')},settings.json:theme=${HASH('b')},other.json:${key}=${HASH('c')}\n`);
    assert.deepStrictEqual(ledgerAt(file).account, { 'settings.json': { [key]: HASH('a') } });
    const mcp = path.join(project().base, 'mcp.stamp');
    fs.writeFileSync(mcp, `sha: x\nworkspace-mcp: local:github=${HASH('d')},project:x=${HASH('e')},user:y=${HASH('f')}\nworkspace-wrap: local:github=${HASH('1')},project:z=${HASH('2')},global:q=${HASH('3')}\n`);
    const got = ledgerAt(mcp);
    assert.deepStrictEqual(got.workspaceMcp, { local: { github: HASH('d') }, user: { y: HASH('f') } });
    assert.deepStrictEqual(got.workspaceWrap, { local: { github: HASH('1') }, project: { z: HASH('2') } });
});

test('install-stamp: a workspace server row takes Claude Code\'s name rule, an item\'s lowercase rule never (R5)', () =>
{
    const file = path.join(project().base, 'names.stamp');
    fs.writeFileSync(file, `sha: x\nworkspace-mcp: local:GitHub_x=${HASH('a')},local:my-srv2=${HASH('b')},local:bad.name=${HASH('c')},local:a b=${HASH('d')}\nworkspace-wrap: user:Linear=${HASH('e')},local:x/y=${HASH('f')}\n`);
    const got = ledgerAt(file);
    assert.deepStrictEqual(got.workspaceMcp, { local: { GitHub_x: HASH('a'), 'my-srv2': HASH('b') } });
    assert.deepStrictEqual(got.workspaceWrap, { user: { Linear: HASH('e') } });
});

test('install-stamp: the workspace ledger kinds render only when non-empty and read back exactly', () =>
{
    const key = 'pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles';
    const ledger = { ...emptyLedger(), account: { 'settings.json': { [key]: HASH('a') } }, workspaceMcp: { local: { github: HASH('b') } }, workspaceWrap: {} };
    const { dest, text } = write(project(), { ledger });
    assert.match(text, new RegExp(`^managed-account: settings\\.json:${key.replace(/[.@-]/g, '\\$&')}=a{64}$`, 'm'));
    assert.match(text, /^workspace-mcp: local:github=b{64}$/m);
    assert.doesNotMatch(text, /^workspace-wrap:/m, 'an empty kind writes no line');
    const back = ledgerAt(dest);
    assert.deepStrictEqual(back.account, ledger.account);
    assert.deepStrictEqual(back.workspaceMcp, ledger.workspaceMcp);
    assert.strictEqual(Object.hasOwn(back, 'workspaceWrap'), false, 'a kind with no line is not in the read');
});

test('install-stamp: SETTINGS_PATH reads array-member rows', () =>
{
    const file = path.join(project().base, 'members.stamp');
    fs.writeFileSync(file, `sha: x\nmanaged-settings: settings.local.json:claudeMdExcludes[${HASH('a')}]=${HASH('a')},settings.json:permissions.additionalDirectories[${HASH('b')}]=${HASH('b')},settings.local.json:disabledMcpjsonServers[${HASH('c')}]=${HASH('c')},settings.local.json:claudeMdExcludes[zz]=${HASH('d')}\n`);
    assert.deepStrictEqual(ledgerAt(file).settings, {
        'settings.local.json': { [`claudeMdExcludes[${HASH('a')}]`]: HASH('a'), [`disabledMcpjsonServers[${HASH('c')}]`]: HASH('c') },
        'settings.json': { [`permissions.additionalDirectories[${HASH('b')}]`]: HASH('b') },
    });
});

test('install-stamp: a standalone stamp renders byte-identical to today\'s', () =>
{
    const before = write(project(), { ledger: emptyLedger(), picked: { skills: ['a'], agents: [] } }).text;
    const after = write(project(), { ledger: emptyLedger(), picked: { skills: ['a'], agents: [] }, ownPicks: null, ownEnv: null, instructionsBoth: '' }).text;
    assert.strictEqual(after.replace(/p-\d+/g, ''), before.replace(/p-\d+/g, ''));
    assert.doesNotMatch(after, /^(own-picks|own-env|instructions-both|managed-account|workspace-mcp|workspace-wrap):/m);
});

test('install-stamp: markLine adds, replaces and removes one line and leaves the rest', () =>
{
    const { dest } = write(project(), { ledger: emptyLedger() });
    const original = fs.readFileSync(dest, 'utf8');
    assert.strictEqual(stampMod.markLine(dest, 'instructions-both', 'declined'), true);
    const added = fs.readFileSync(dest, 'utf8');
    assert.ok(added.indexOf('instructions-both: declined\n') < added.indexOf('library-skills:'));
    assert.strictEqual(added.replace('instructions-both: declined\n', ''), original, 'nothing else moved');
    assert.strictEqual(stampMod.markLine(dest, 'instructions-both', 'declined'), false, 'the same value changes nothing');
    stampMod.markLine(dest, 'managed-account', `settings.json:k=${HASH('a')}`);
    stampMod.markLine(dest, 'managed-account', `settings.json:k=${HASH('b')}`);
    assert.strictEqual((fs.readFileSync(dest, 'utf8').match(/^managed-account:/gm) || []).length, 1);
    stampMod.markLine(dest, 'instructions-both', null);
    stampMod.markLine(dest, 'managed-account', null);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), original);
    assert.strictEqual(stampMod.markLine(path.join(TMP, 'no-such.stamp'), 'x', 'y'), false);
});

interface RecordLine { field: 'answeredEnv' | 'toldTracked' | 'createdDirs'; key: string; read: 'readAnsweredEnv' | 'readToldTracked' | 'readCreatedDirs'; raw: string[]; line: string }
const RECORD_LINES: [RecordLine, RecordLine, RecordLine] = [
    { field: 'answeredEnv', key: 'answered-env', read: 'readAnsweredEnv', raw: ['ALFRED_CODE_Z', 'ALFRED_CODE_A', 'ALFRED_CODE_A'], line: 'answered-env: ALFRED_CODE_A,ALFRED_CODE_Z' },
    { field: 'toldTracked', key: 'told-tracked', read: 'readToldTracked', raw: ['.cursor', '.claude', '.claude'], line: 'told-tracked: .claude,.cursor' },
    { field: 'createdDirs', key: 'created-dirs', read: 'readCreatedDirs', raw: ['.cursor', '.claude', '.claude'], line: 'created-dirs: .claude,.cursor' },
];

test('install-stamp: the three lines render sorted and deduped, none when empty', () =>
{
    const base = { repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'abc', version: '1.0.0', installed: 'now', action: 'update', scope: 'project', hooks: [], alwaysRules: [] };
    for (const { field, key, raw, line } of RECORD_LINES)
    {
        assert.ok(stampMod.renderStamp({ ...base, [field]: raw }).split('\n').includes(line), `${key}: sorted and unique`);
        assert.doesNotMatch(stampMod.renderStamp({ ...base, [field]: [] }), new RegExp(`^${key}:`, 'm'), `${key}: no line when empty`);
        assert.doesNotMatch(stampMod.renderStamp(base), new RegExp(`^${key}:`, 'm'), `${key}: no line when absent`);
    }
});

test('install-stamp: a set holding only unwritable values writes no line, not an empty one', () =>
{
    const base = { repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'abc', version: '1.0.0', installed: 'now', action: 'update', scope: 'project', hooks: [], alwaysRules: [] };
    for (const { field, key } of RECORD_LINES)
        for (const values of [[''], [null, ''], ['a,b'], ['a\nb']])
            assert.doesNotMatch(stampMod.renderStamp({ ...base, [field]: values }), new RegExp(`^${key}:`, 'm'), `${key}: ${JSON.stringify(values)}`);
});

test('install-stamp: each reader returns [] with no line', () =>
{
    const p = project();
    const { dest } = write(p);
    for (const { read } of RECORD_LINES)
    {
        assert.deepStrictEqual(stampMod[read](dest), [], `${read}: a stamp with no line`);
        assert.deepStrictEqual(stampMod[read](path.join(TMP, 'no-such.stamp')), [], `${read}: no stamp file`);
    }
});

test('install-stamp: a second writeStamp with no new values keeps the lines', () =>
{
    const p = project();
    const first = write(p, { answeredEnv: RECORD_LINES[0].raw, toldTracked: RECORD_LINES[1].raw, createdDirs: RECORD_LINES[2].raw });
    for (const { line } of RECORD_LINES) assert.ok(first.text.split('\n').includes(line), line);
    const carried = Object.fromEntries(RECORD_LINES.map(({ field, read }) => [field, stampMod[read](first.dest)]));
    assert.deepStrictEqual(carried.answeredEnv, ['ALFRED_CODE_A', 'ALFRED_CODE_Z']);
    assert.deepStrictEqual(carried.toldTracked, ['.claude', '.cursor']);
    assert.deepStrictEqual(carried.createdDirs, ['.claude', '.cursor']);
    const second = write(p, carried);
    assert.strictEqual(second.text, first.text, 'the text is byte for byte the same');
});

test('kept-only: the items a root holds only for a set-aside child read back as lines, and an entry of another shape is dropped', () =>
{
    const stamp = require('./install/stamp-command.mts') as StampModule;
    const file = path.join(TMP, `kept-${seq++}.stamp`);
    fs.writeFileSync(file, 'kept-only: skill/csharp,rule/x,hook/y,agent,skill/../up\nmember-picks: skill/csharp\n');
    assert.deepStrictEqual(stamp.readKeptOnly(file), ['skill csharp', 'rule x']);
    assert.deepStrictEqual(stamp.readMemberPicks(file), ['skill csharp']);
    assert.strictEqual(stamp.readKeptOnly(path.join(TMP, 'no-such.stamp')), null);
    fs.writeFileSync(file, 'member-picks: skill/csharp\n');
    assert.strictEqual(stamp.readKeptOnly(file), null);
});
