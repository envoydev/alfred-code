// The exclude check (plan Task 13): checkLoads runs a logged-out `claude -p` in a child and names every ancestor file
// that loaded a second time. The `claude` here is a stand-in written in Node: it writes the debug log the probes
// recorded (docs/workspace-layering-evidence.md), runs each InstructionsLoaded hook from --settings with a payload per
// file the case names, and dumps its env and its --settings file for the case to read.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as ws from '../scripts/install/workspace.mts';
import { putWorkspace, type WorkspaceRecord } from './workspace-fixture.mts';
import * as library from '../scripts/install/library.mts';

const { hashItem } = library;

interface CheckLoadsOptions
{
    projectRoot: string;
    env: Record<string, string | undefined>;
    configDir: string;
    claudeBin?: string;
    managedFile: string;
    now?: () => Date;
    platform?: NodeJS.Platform;
    rmTree?: (dir: string, options: fs.RmOptions) => void;
}
interface LoadsCheck
{
    state: string;
    misses: string[];
    why?: string;
    left?: string;
}
const checkLoads = ws.checkLoads as (options: CheckLoadsOptions) => LoadsCheck;

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'workspace.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'checkloads-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const NO_CREDS = '[Bootstrap] Skipped: no usable OAuth, WIF, or API key';
const FAKE = `#!${process.execPath}
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const cfg = JSON.parse(fs.readFileSync(__filename + '.json', 'utf8'));
const a = process.argv.slice(2);
const at = (flag) => a[a.indexOf(flag) + 1];
fs.mkdirSync(cfg.dump, { recursive: true });
fs.writeFileSync(path.join(cfg.dump, 'env.json'), JSON.stringify(process.env));
fs.writeFileSync(path.join(cfg.dump, 'argv.json'), JSON.stringify(a));
const first = (process.env.PATH || '').split(path.delimiter)[0];
try { fs.writeFileSync(path.join(cfg.dump, 'security.json'), JSON.stringify({ text: fs.readFileSync(path.join(first, 'security'), 'utf8'), mode: fs.statSync(path.join(first, 'security')).mode & 0o777 })); } catch {}
const settings = JSON.parse(fs.readFileSync(at('--settings'), 'utf8'));
fs.writeFileSync(path.join(cfg.dump, 'settings.json'), JSON.stringify(settings));
const log = [];
for (const file of cfg.events)
{
    for (const group of (settings.hooks || {}).InstructionsLoaded || [])
        for (const h of group.hooks || [])
        {
            execSync(h.command, { input: JSON.stringify({ hook_event_name: 'InstructionsLoaded', file_path: file, load_reason: 'session_start' }), stdio: ['pipe', 'ignore', 'inherit'] });
            log.push('InstructionsLoaded:session_start [' + h.command + '] completed with status 0');
        }
}
if (cfg.found !== null) log.push('$.fs.ancestors (cc-plugin-agents-md): AGENTS.md, .claude/AGENTS.md found ' + cfg.found + ' of 9 directories');
if (cfg.agents) log.push('[cc-plugin-agents-md] $.ui.log (to debug): no CLAUDE.md found; AGENTS.md loaded: ' + cfg.agents);
if (cfg.noCreds) log.push('${NO_CREDS}');
fs.writeFileSync(at('--debug-file'), log.join('\\n') + '\\n');
process.exit(1);
`;

// ws (stamped, one library rule copy and a seeded AGENTS.md) with the git child ws/api joined below it.
interface RealPaths
{
    root: string;
    child: string;
}
interface SetupOptions
{
    events?: (real: RealPaths) => string[];
    agents?: ((real: RealPaths) => string) | null;
    noCreds?: boolean;
    found?: number | null;
}
type Setup = ReturnType<typeof setup>;

function setup({ events = () => [], agents = null, noCreds = true, found = null }: SetupOptions = {})
{
    const top = fs.mkdtempSync(path.join(TMP, 't-'));
    const root = path.join(top, 'ws');
    const child = path.join(root, 'api');
    fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'rules', 'alfred-security.md'), '# security\n');
    fs.writeFileSync(path.join(root, '.claude', 'AGENTS.md'), '# seed\n');
    const seedHash = hashItem(path.join(root, '.claude', 'AGENTS.md'));
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), `sha: x\nlibrary-rules: alfred-security=${'a'.repeat(64)}\nmanaged-files: AGENTS.md=${seedHash}\n`);
    fs.mkdirSync(path.join(child, '.claude', 'rules'), { recursive: true });
    execFileSync('git', ['init', '-q', child]);
    fs.writeFileSync(path.join(child, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    fs.writeFileSync(path.join(child, '.claude', 'rules', 'own.md'), '# own\n');
    // The child holds its own alfred-security in its store, so the root's native copy is one it must not load (4c, Section 4).
    fs.mkdirSync(path.join(child, '.alfred', 'stack', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(child, '.alfred', 'stack', 'rules', 'alfred-security.md'), '# security, the child\'s\n');
    const records: [string, Partial<WorkspaceRecord>][] = [[root, { children: ['api'] }], [child, { parent: '..' }]];
    for (const [dir, record] of records)
    {
        putWorkspace(dir, record);
    }
    const real = { root: fs.realpathSync.native(root), child: fs.realpathSync.native(child) };
    const dump = path.join(top, 'dump');
    const fake = path.join(top, 'claude-fake.js');
    fs.writeFileSync(fake, FAKE, { mode: 0o755 });
    // Windows starts no .js: the fake goes behind a .cmd shim that hands on %*, the way npm ships claude there.
    const bin = process.platform === 'win32' ? path.join(top, 'claude-fake.cmd') : fake;
    if (bin !== fake) fs.writeFileSync(bin, `@"${process.execPath}" "${fake}" %*\r\n`);
    const agentsPath = agents ? agents(real) : null;
    fs.writeFileSync(`${fake}.json`, JSON.stringify({ dump, events: events(real), agents: agentsPath, noCreds, found }));
    const configDir = path.join(top, 'acct');
    const managedFile = path.join(top, 'managed', 'managed-settings.json');
    const env = { PATH: process.env.PATH, HOME: path.join(top, 'caller-home'), CLAUDE_CONFIG_DIR: configDir, TMPDIR: process.env.TMPDIR };
    const check = (extra: Record<string, string> = {}, platform: NodeJS.Platform = 'linux') => checkLoads({ projectRoot: child, env: { ...env, ...extra }, configDir, claudeBin: bin, managedFile, now: () => new Date('2026-10-26T12:00:00Z'), platform });
    const ran = () => fs.existsSync(path.join(dump, 'env.json'));
    const dumped = <T,>(name: string): T => JSON.parse(fs.readFileSync(path.join(dump, name), 'utf8'));
    const record = (): { at: string; state: string; misses: string[] } => JSON.parse(fs.readFileSync(path.join(child, '.alfred', 'state', 'workspace-check.json'), 'utf8'));
    const cli = () => spawnSync(process.execPath, [CLI, 'check-loads', '--root', child, '--claude', bin, '--managed-file', managedFile], { encoding: 'utf8', env: { ...process.env, ...env } }).stdout;
    return { top, root, child, real, bin, configDir, managedFile, check, ran, dumped, record, cli };
}
const put = (file: string, data: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };

test('clean when nothing excluded fires', () =>
{
    const s = setup({ events: (r) => [path.join(r.child, '.claude', 'rules', 'own.md')] });
    assert.deepStrictEqual(s.check(), { state: 'clean', misses: [] });
    assert.deepStrictEqual(s.record(), { at: '2026-10-26T12:00:00.000Z', state: 'clean', misses: [] });
    assert.match(s.cli(), /^check-loads: clean$/m);
});

test('a miss is named when an excluded path fires', () =>
{
    const s = setup({ events: (r) => [path.join(r.child, '.claude', 'rules', 'own.md'), path.join(r.root, '.claude', 'rules', 'alfred-security.md')] });
    const got = s.check();
    assert.strictEqual(got.state, 'misses');
    assert.deepStrictEqual(got.misses, [path.join(s.real.root, '.claude', 'rules', 'alfred-security.md')]);
    assert.strictEqual(s.record().state, 'misses');
    assert.match(s.cli(), new RegExp(`^!! check-loads: ${path.join(s.real.root, '.claude', 'rules', 'alfred-security.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} loaded twice - run /alfred-code:update$`, 'm'));
});

// W3 Task 1, P2 (F13): an excluded FOLDER (the `ignore instructions` route puts one among the paths) - a file loaded from
// below it is a miss named by the file.
test('a file loaded from below an excluded folder is a miss named by the file', () =>
{
    const s = setup({ events: (r) => [path.join(r.root, '.claude', 'rules', 'hand.md')] });
    fs.writeFileSync(path.join(s.root, '.claude', 'rules', 'hand.md'), '# hand\n');
    putWorkspace(s.child, { parent: '..', ignore: { instructions: ['.claude/rules'] } });
    assert.deepStrictEqual(s.check(), { state: 'misses', misses: [path.join(s.real.root, '.claude', 'rules', 'hand.md')] });
});

// W3 Task 5: a folder row matches below its separator only - a sibling sharing the prefix, or a file beside it, is no miss.
test('a file beside an excluded folder is no miss', () =>
{
    const s = setup({ events: (r) => [path.join(r.root, '.claude', 'rules-old', 'x.md'), path.join(r.root, '.claude', 'other.md')] });
    put(path.join(s.root, '.claude', 'rules-old', 'x.md'), '# old\n');
    put(path.join(s.root, '.claude', 'other.md'), '# other\n');
    putWorkspace(s.child, { parent: '..', ignore: { instructions: ['.claude/rules'] } });
    assert.deepStrictEqual(s.check(), { state: 'clean', misses: [] });
});

test('an ignored project: a root rule loaded from the wide folder row is a miss', () =>
{
    const s = setup({ events: (r) => [path.join(r.root, '.claude', 'rules', 'hand.md'), path.join(r.child, '.claude', 'rules', 'own.md')] });
    put(path.join(s.root, '.claude', 'rules', 'hand.md'), '# hand\n');
    putWorkspace(s.child, {});
    putWorkspace(s.root, { role: 'root', ignoredChildren: ['api'] });
    assert.deepStrictEqual(s.check(), { state: 'misses', misses: [path.join(s.real.root, '.claude', 'rules', 'hand.md')] });
});

test('an ancestor seed AGENTS.md named by the debug load line is a miss', () =>
{
    const s = setup({ agents: (r) => path.join(r.root, '.claude', 'AGENTS.md') });
    assert.deepStrictEqual(s.check(), { state: 'misses', misses: [path.join(s.real.root, '.claude', 'AGENTS.md')] });
    const own = setup({ agents: (r) => path.join(r.child, 'AGENTS.md') });
    assert.strictEqual(own.check().state, 'clean', 'the project\'s own AGENTS.md is no miss');
});

test('a seed AGENTS.md inside the comma-separated loaded list is a miss (the line Claude Code 2.1.310 writes)', () =>
{
    const s = setup({ agents: (r) => `${path.join(r.child, '.claude', 'AGENTS.md')}, ${path.join(r.root, '.claude', 'AGENTS.md')}` });
    assert.deepStrictEqual(s.check(), { state: 'misses', misses: [path.join(s.real.root, '.claude', 'AGENTS.md')] });
});

test('with the instructionFiles key the log names no file: a found count past the files left after the excludes names the excluded ones (AC30)', () =>
{
    // On disk: the child's own AGENTS.md, the root's filled AGENTS.md, the root's seed (excluded) - two load when clean.
    const key = { pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } } };
    const lay = (s: Setup) => { put(path.join(s.child, 'AGENTS.md'), '# own\n'); put(path.join(s.root, 'AGENTS.md'), '# the team\n'); put(path.join(s.configDir, 'settings.json'), key); return s; };
    assert.deepStrictEqual(lay(setup({ found: 2 })).check(), { state: 'clean', misses: [] });
    const twice = lay(setup({ found: 3 }));
    assert.deepStrictEqual(twice.check(), { state: 'misses', misses: [path.join(twice.real.root, '.claude', 'AGENTS.md')] });
    const listed = lay(setup({ found: 3, agents: (r) => `${path.join(r.child, 'AGENTS.md')}, ${path.join(r.root, 'AGENTS.md')}` }));
    assert.strictEqual(listed.check().state, 'clean', 'a loaded list, when the log has one, is read over the count');
    // The count-only line is the keyed mode's shape: with no key passed, a count is never read as loads.
    const bare = setup({ found: 3 });
    put(path.join(bare.child, 'AGENTS.md'), '# own\n');
    put(path.join(bare.root, 'AGENTS.md'), '# the team\n');
    assert.deepStrictEqual(bare.check(), { state: 'clean', misses: [] });
});

test('no no-credentials line means authenticated and nothing else (AC30)', () =>
{
    const s = setup({ noCreds: false, events: (r) => [path.join(r.root, '.claude', 'rules', 'alfred-security.md')] });
    assert.deepStrictEqual(s.check(), { state: 'authenticated', misses: [] });
    assert.strictEqual(s.cli().split('\n').filter((l) => l.startsWith('!!') || /^check-loads: (clean|skipped)/.test(l)).join('\n'), '!! check-loads: the probe authenticated');
});

test('the probe\'s environment is the allow-list: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN and CLAUDE_CODE_OAUTH_TOKEN are absent (AC30)', () =>
{
    const s = setup();
    s.check({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'o', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'p', SOMETHING_ELSE: 'x' });
    const env = s.dumped<Record<string, string>>('env.json');
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'AWS_PROFILE', 'SOMETHING_ELSE']) assert.ok(!(k in env), `${k} reached the probe`);
    assert.strictEqual(env.PATH, process.env.PATH);
    assert.notStrictEqual(env.CLAUDE_CONFIG_DIR, s.configDir, 'the probe runs in a throwaway account, never the caller\'s');
    assert.match(s.dumped<string[]>('argv.json').join(' '), /^-p hi --debug --debug-file \S+ --settings \S+$/);
});

test('on macOS the probe finds a security stub first on its PATH, so its throwaway HOME opens no keychain dialog', () =>
{
    const s = setup();
    s.check({}, 'darwin');
    const [first, ...rest] = String(s.dumped<Record<string, string>>('env.json').PATH).split(path.delimiter);
    assert.strictEqual(rest.join(path.delimiter), process.env.PATH, 'the caller\'s PATH follows the stub folder');
    assert.match(path.basename(path.dirname(String(first))), /^alfred-check-loads-/);
    const stub = s.dumped<{ text: string; mode: number }>('security.json');
    assert.strictEqual(stub.text, '#!/bin/sh\ncase "$1" in find-*) exit 44;; esac\nexit 1\n');
    if (process.platform !== 'win32') assert.strictEqual(stub.mode & 0o111, 0o111, 'the stub is executable');
});

test('a project apiKeyHelper is skipped without a run (AC30)', () =>
{
    const s = setup();
    put(path.join(s.child, '.claude', 'settings.json'), { apiKeyHelper: '/bin/echo key' });
    assert.deepStrictEqual(s.check(), { state: 'skipped', misses: [], why: '.claude/settings.json sets apiKeyHelper' });
    assert.ok(!s.ran());
    assert.match(s.cli(), /^check-loads: skipped - \.claude\/settings\.json sets apiKeyHelper$/m);
});

test('a child settings.local.json env with ANTHROPIC_API_KEY, or CLAUDE_CODE_USE_BEDROCK, or a managed settings file (test seam: managedFile) with awsAuthRefresh, is skipped without a run, naming the file and the key (AC30)', () =>
{
    const local = setup();
    put(path.join(local.child, '.claude', 'settings.local.json'), { env: { ANTHROPIC_API_KEY: 'k' } });
    assert.strictEqual(local.check().why, '.claude/settings.local.json sets env.ANTHROPIC_API_KEY');
    assert.ok(!local.ran());
    const bedrock = setup();
    put(path.join(bedrock.child, '.claude', 'settings.json'), { env: { CLAUDE_CODE_USE_BEDROCK: '1', ALFRED_CODE_SCORING: '1' } });
    assert.strictEqual(bedrock.check().why, '.claude/settings.json sets env.CLAUDE_CODE_USE_BEDROCK');
    const managed = setup();
    put(managed.managedFile, { awsAuthRefresh: 'aws sso login' });
    assert.deepStrictEqual(managed.check(), { state: 'skipped', misses: [], why: `${managed.managedFile} sets awsAuthRefresh` });
    const dropIn = setup();
    put(path.join(path.dirname(dropIn.managedFile), 'managed-settings.d', '10-team.json'), { env: { GOOGLE_APPLICATION_CREDENTIALS: '/k.json' } });
    const { why } = dropIn.check();
    assert.ok(why !== undefined, 'the managed drop-in names a skip');
    assert.match(why, /managed-settings\.d.10-team\.json sets env\.GOOGLE_APPLICATION_CREDENTIALS$/);
    for (const s of [bedrock, managed, dropIn]) assert.ok(!s.ran());
    // Claude Code ignores a hidden drop-in, so a key in one is no reason to skip.
    const hidden = setup();
    put(path.join(path.dirname(hidden.managedFile), 'managed-settings.d', '.10-team.json'), { env: { GOOGLE_APPLICATION_CREDENTIALS: '/k.json' } });
    assert.strictEqual(hidden.check().state, 'clean', 'a hidden drop-in is not read');
    const fine = setup();
    put(path.join(fine.child, '.claude', 'settings.json'), { env: { ALFRED_CODE_SCORING: '1', ANTHROPIC_MODEL: 'x' } });
    assert.strictEqual(fine.check().state, 'clean', 'a key that neither authenticates nor picks a provider is no skip');
});

test('HOME and USERPROFILE point at a throwaway folder, never the caller\'s', () =>
{
    const s = setup();
    s.check({ USERPROFILE: path.join(s.top, 'caller-profile') });
    const env = s.dumped<Record<string, string>>('env.json');
    assert.ok(env.HOME && env.HOME === env.USERPROFILE, JSON.stringify(env));
    assert.ok(![path.join(s.top, 'caller-home'), path.join(s.top, 'caller-profile'), os.homedir()].includes(env.HOME));
    assert.ok(!fs.existsSync(env.HOME), 'the throwaway home is removed after the run');
});

test('the account\'s pluginConfigs agents-md entry is carried into --settings, and only that key', () =>
{
    const s = setup();
    put(path.join(s.configDir, 'settings.json'), { model: 'opus', apiKeyHelper: '/bin/false', pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } }, 'other@x': { options: { a: 1 } } } });
    s.check();
    const settings = s.dumped<Record<string, unknown>>('settings.json');
    assert.deepStrictEqual(Object.keys(settings).sort(), ['hooks', 'pluginConfigs']);
    assert.deepStrictEqual(settings.pluginConfigs, { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } });
    const bare = setup();
    bare.check();
    assert.deepStrictEqual(Object.keys(bare.dumped<Record<string, unknown>>('settings.json')), ['hooks']);
});

test('a project with no installed folder above it, or no claude, is not probed', () =>
{
    const alone = fs.mkdtempSync(path.join(TMP, 'alone-'));
    fs.mkdirSync(path.join(alone, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(alone, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    assert.deepStrictEqual(checkLoads({ projectRoot: alone, env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: path.join(alone, 'acct') }, configDir: path.join(alone, 'acct'), managedFile: path.join(alone, 'none.json') }),
        { state: 'skipped', misses: [], why: 'no installed folder above this project' });
    const s = setup();
    const got = checkLoads({ projectRoot: s.child, env: { PATH: '/nowhere', CLAUDE_CONFIG_DIR: s.configDir }, configDir: s.configDir, claudeBin: path.join(s.top, 'no-claude'), managedFile: s.managedFile });
    assert.strictEqual(got.state, 'error', JSON.stringify(got));
    assert.strictEqual(s.record().state, 'error');
});

// T16 W4.6: a probe folder Windows keeps locked (EPERM) is a notice beside the result, never the result's loss.
test('a probe folder that cannot be removed keeps the result and names the folder left behind', () =>
{
    const s = setup();
    const calls: { dir: string; options: fs.RmOptions }[] = [];
    const rmTree = (dir: string, options: fs.RmOptions): void =>
    {
        calls.push({ dir, options });
        throw Object.assign(new Error('EPERM: operation not permitted, rmdir'), { code: 'EPERM' });
    };
    const r = checkLoads({ projectRoot: s.child, env: { PATH: process.env.PATH, HOME: path.join(s.top, 'caller-home'), CLAUDE_CONFIG_DIR: s.configDir, TMPDIR: process.env.TMPDIR }, configDir: s.configDir, claudeBin: s.bin, managedFile: s.managedFile, platform: 'linux', rmTree });
    assert.strictEqual(r.state, 'clean', 'the result survives the failed removal');
    assert.deepStrictEqual(r.misses, []);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0]?.options, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    assert.strictEqual(r.left, `check-loads: probe folder left at ${calls[0]?.dir} - EPERM`);
    fs.rmSync(String(calls[0]?.dir), { recursive: true, force: true });
});

test('a probe folder that is removed leaves no notice, and a skipped run makes none', () =>
{
    const s = setup();
    const r = s.check();
    assert.strictEqual(r.state, 'clean');
    assert.strictEqual(r.left, undefined);
    assert.strictEqual(checkLoads({ projectRoot: s.top, env: {}, configDir: s.configDir, claudeBin: s.bin, managedFile: s.managedFile }).left, undefined);
});
