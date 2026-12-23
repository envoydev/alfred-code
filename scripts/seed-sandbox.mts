// scripts/seed-sandbox.mts - one throwaway project per case, for the tests that run the Node seed END TO
// END against a recording `claude`: every CLI call is logged, `plugin list --json` answers from a
// fixture, and the tools the seed once reached for (uvx for the notes import and npx for the browser download until
// 2.10.1, npm and curl until its pins became the release's) answer 'no' - so no run reaches registry.npmjs.org or
// pypi.org unless a case hands in its own stub. The unit tests prove what each layer does with what it
// is handed; these prove the seed hands it. The default stubs (the recording `claude`, and `uvx`, `npx`, `npm` and `curl`
// answering 'no') run on Windows too: a Node script with a `.cmd` shim beside it, as `layStubs` lays them. A shell-script
// stub of a case's own (`tools`, or a `claude` written in `prepare`) cannot be spawned without a shell there, so such a
// case passes POSIX_ONLY as its test options.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn

// What a step's `env` entry adds to the run's environment: a name set to a value, or to undefined to remove it.
type EnvOverrides = Record<string, string | undefined>;
// A step's flags: a list, or a function of (repo, work) for flags built from an earlier step.
type StepArgs = string[] | ((repo: string, work: string) => string[]);
export interface SeedRunOptions<Result, Step>
{
    plugins?: string;
    env?: EnvOverrides | EnvOverrides[];
    tools?: Record<string, string | null>;
    source?: string | null | (string | null)[];
    seed?: string | string[];
    args?: string[] | StepArgs[];
    cwds?: string[];
    prepare?: (repo: string, work: string) => void;
    inspect?: (repo: string) => Result;
    each?: (repo: string, step: number) => Step;
    failOk?: boolean;
    account?: boolean;
    scopeDefault?: string;
}
interface SeedRunResult<Result, Step>
{
    calls: string[]; out: string; outs: string[]; steps: Step[]; codes: number[]; errs: string[]; result: Result; code: number; err: string;
}
// What a failed `execFileSync` carries.
interface ExecFailure { stdout?: unknown; stderr?: unknown; status?: number | null }

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const SEED = path.join(import.meta.dirname, 'install', 'alfred-code.js');
export const POSIX_ONLY = { skip: process.platform === 'win32' && 'the case writes its own sh stub, which Windows cannot start' };

// A copy of this tree's `parts` under `into`, with `appended` written at the end of the copy's `file` - the instrument of
// a case that replaces a module's own function, run from the copy. Not a load hook: on Node 22.18 and 24.0 a registered
// one breaks the `require` of an `.mts`.
export function appendedCopy(into: string, file: string, appended: string, parts: string[] = ['.claude-plugin', 'meta', 'scripts', 'setup-plugin', 'stack', 'package.json']): string
{
    for (const part of parts) fs.cpSync(path.join(ROOT, part), path.join(into, part), { recursive: true });
    fs.appendFileSync(path.join(into, file), appended);
    return into;
}

// The stack's ALFRED_CODE_* names are stripped so none reaches the sandbox, in place, returning the same object.
export function scrubStackEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv
{
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    return env;
}

// `account: true` swaps the recording claude stub for one that keeps the account file as the real CLI does: `mcp add`
// writes the registration (its `-e` pairs as env) and says 'already exists' over a held name, `mcp add-json` writes the
// entry it is handed (a stdio one gaining `type`, as the CLI stores it), `mcp remove` deletes it (a
// miss exits 1), `mcp get` prints a held one and exits 1 on a miss - so the ledger each run writes is the one the next reads.
const ACCOUNT_STUB = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
const [verb, ...rest] = process.argv.slice(3);
// Project scope is the project's .mcp.json, written as the CLI writes it (an add appends the name).
const mcpJson = path.join(process.cwd(), '.mcp.json');
let project = {};
try { project = JSON.parse(fs.readFileSync(mcpJson, 'utf8')); } catch { /* none yet */ }
const holder = (scope) => (scope === 'project' ? project : scope === 'user' ? data : ((data.projects ||= {})[process.cwd()] ||= {}));
const write = (scope) =>
{
    if (scope === 'project') { fs.writeFileSync(mcpJson, JSON.stringify(project, null, 2) + '\\n'); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
};
if (verb === 'add')
{
    let scope = 'local';
    let transport = 'stdio';
    const words = [...rest];
    const at = words.indexOf('--scope');
    if (at >= 0) { scope = words[at + 1]; words.splice(at, 2); }
    if (words[0] === '--transport') { transport = words[1]; words.splice(0, 2); }
    const name = words.shift();
    const env = {};
    while (words[0] === '-e') { const kv = words[1]; env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1); words.splice(0, 2); }
    if (words[0] === '--') words.shift();
    const servers = (holder(scope).mcpServers ||= {});
    if (servers[name]) { process.stderr.write('MCP server ' + name + ' already exists\\n'); process.exit(0); }
    if (transport === 'http')
    {
        servers[name] = { type: 'http', url: words[0] };
        const h = words.indexOf('--header');
        if (h >= 0) { const kv = words[h + 1]; servers[name].headers = { [kv.slice(0, kv.indexOf(':')).trim()]: kv.slice(kv.indexOf(':') + 1).trim() }; }
    }
    else servers[name] = { type: 'stdio', command: words[0], args: words.slice(1), env };
    write(scope);
}
else if (verb === 'add-json')
{
    // \`mcp add-json -s <scope> <name> <json>\`: stored in the CLI's own shape - a stdio entry gains its type - so a suite
    // never meets a CLI that keeps the JSON as sent. CLAUDE_STUB_ADDJSON_FAIL echoes the JSON on stderr and exits 1.
    const words = [...rest];
    let scope = 'local';
    for (const flag of ['-s', '--scope']) { const at = words.indexOf(flag); if (at >= 0) { scope = words[at + 1]; words.splice(at, 2); } }
    const [name, json] = words;
    if (process.env.CLAUDE_STUB_ADDJSON_FAIL) { process.stderr.write('Invalid configuration: ' + json + '\\n'); process.exit(1); }
    let entry;
    try { entry = JSON.parse(json); } catch { process.stderr.write('Invalid JSON\\n'); process.exit(1); }
    const servers = (holder(scope).mcpServers ||= {});
    if (servers[name]) { process.stderr.write('MCP server ' + name + ' already exists in ' + scope + ' config\\n'); process.exit(1); }
    servers[name] = entry.type ? entry : { type: 'stdio', ...entry };
    write(scope);
}
else if (verb === 'remove')
{
    const scope = rest[rest.indexOf('-s') + 1];
    const servers = holder(scope).mcpServers || {};
    if (!servers[rest[0]]) { process.stderr.write('No MCP server named ' + rest[0] + '\\n'); process.exit(1); }
    delete servers[rest[0]];
    write(scope);
}
else if (verb === 'get')
{
    const e = ((holder('local').mcpServers || {})[rest[0]]) || ((data.mcpServers || {})[rest[0]]);
    if (!e) process.exit(1);
    process.stdout.write(rest[0] + ':\\n  Type: stdio\\n  Command: ' + e.command + '\\n  Args: ' + (e.args || []).join(' ') + '\\n');
}
else process.exit(1);
`;

// The recording `claude` as a Node script, the form Windows can start (through its `.cmd` shim). It does what the sh stub
// does: logs its arguments, answers `plugin list` from the fixture file, and with `account` hands `mcp` to the account stub.
export const CLAUDE_STUB = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CLAUDE_STUB_LOG, args.join(' ') + '\\n');
if (args[0] === 'plugin' && args[1] === 'list') { process.stdout.write(fs.readFileSync(process.env.CLAUDE_STUB_PLUGINS)); process.exit(0); }
const account = path.join(__dirname, 'account-stub.js');
if (args[0] === 'mcp' && fs.existsSync(account)) process.exit(spawnSync(process.execPath, [account, ...args], { stdio: 'inherit' }).status ?? 1);
process.exit(0);
`;

// Lays the sandbox's stubs into `bin`: the recording `claude`, and `uvx`, `npx`, `npm` and `curl` answering 'no', each
// replaced by a `tools` body (sh) or, mapped to null, left out. On Windows the stubs are `claude.cmd` over `claude-stub.js`
// and one-line `.cmd` files; a `tools` body is sh and is not laid there.
export function layStubs(bin: string, account: boolean, tools: Record<string, string | null> = {}, win = process.platform === 'win32'): void
{
    if (account) fs.writeFileSync(path.join(bin, 'account-stub.js'), ACCOUNT_STUB);
    if (win)
    {
        fs.writeFileSync(path.join(bin, 'claude-stub.js'), CLAUDE_STUB);
        fs.writeFileSync(path.join(bin, 'claude.cmd'), `@echo off\r\n"${process.execPath}" "${path.join(bin, 'claude-stub.js')}" %*\r\n`);
        for (const tool of ['uvx', 'npx', 'npm', 'curl']) fs.writeFileSync(path.join(bin, `${tool}.cmd`), '@exit /b 1\r\n');
        for (const [tool, body] of Object.entries(tools)) if (body === null) fs.rmSync(path.join(bin, `${tool}.cmd`), { force: true });
        return;
    }
    fs.writeFileSync(path.join(bin, 'claude'), ['#!/bin/sh', 'printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
        'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; exit 0; fi',
        ...(account ? [`if [ "$1" = "mcp" ]; then exec "${process.execPath}" "${path.join(bin, 'account-stub.js')}" "$@"; fi`] : []), 'exit 0', ''].join('\n'), { mode: 0o755 });
    for (const tool of ['uvx', 'npx', 'npm', 'curl']) fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    for (const [tool, body] of Object.entries(tools))
    {
        if (body === null) fs.rmSync(path.join(bin, tool), { force: true });
        else fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
}

// `prepare(repo)` lays the project out before the run; `inspect(repo)` reads it after, before the
// sandbox is removed. `env` adds to (or, with undefined, removes from) the run's environment -
// one object for every step, or an array with one PER STEP (a route flip between two runs).
// A tool mapped to `null` in `tools` is ABSENT: no stub, and PATH is cut to the sandbox bin, node's own dir
// and the system dirs, so a real copy on this machine cannot answer instead.
// `source: null` runs with no --source, so the seed resolves its own snapshot (the plugin cache under the
// sandbox account, which `prepare(repo, work)` can lay out). `tools` puts a stub on PATH per name (`{ npm: '<sh body>' }`), replacing the default 'no', for a case
// that needs a registry lookup to answer one fixed way. `action` may be a list - the runs share one sandbox, in order, and
// `each(repo, i)` reads (or, like the 1.2.0-stamp prune test above, mutates) the tree after run `i`
// (its answers come back as `steps`); `out` is the last run's output, `outs` every run's. `args` are
// appended to every run's command line. `source` and `args` are each either ONE value shared by
// every step (the common case - a bare array of flag strings for `args` still means that), or an
// array with one entry PER STEP, for a case whose steps need different `--source` snapshots or
// different flags (only an array of arrays switches `args` to per-step). A per-step entry may be a
// function of (repo, work), called just before its step runs - for flags built from an earlier step.
// `seed` is the installer each step runs - this tree's by default, or one per step, so an update over an older
// install runs that install with the older tree's own installer, as a real one was.
// `failOk` keeps a run that exits non-zero (a refusal) from throwing: the tree still reaches `inspect`,
// and the last run's exit status and stderr come back as `code` and `err`.
// `cwds` names each step's folder under the sandbox (`'ws/api'`), `repo` where it names none - for a tree of projects
// that `prepare(repo, work)` lays out beside the repo. `scopeDefault` is the `--scope` an install step naming none runs at; `''` leaves it out.
export function seedRun<Result = null, Step = null>(action: string | string[], selection: string, { plugins = '[]', env: extra = {}, tools = {}, source = ROOT, seed = SEED, args = [], cwds = [], prepare = () => {}, inspect = (() => null) as unknown as (repo: string) => Result, each = (() => null) as unknown as (repo: string, step: number) => Step, failOk = false, account = false, scopeDefault = 'project' }: SeedRunOptions<Result, Step> = {}): SeedRunResult<Result, Step>
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-sandbox-'));
    const repo = path.join(work, 'repo');
    fs.mkdirSync(repo);
    rt.execCommand('git', ['init', '-q', repo]);
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(work, 'claude-calls.log');
    fs.writeFileSync(path.join(work, 'plugins.json'), plugins);
    layStubs(bin, account, tools);
    const absent = Object.values(tools).some((body) => body === null);
    // A case that removes a tool runs on the system folders and node alone. node's own folder can hold a global `claude`
    // (an `npm i -g` beside node, as nvm lays it out), which would then run under this throwaway HOME with no `security`
    // stub - the keychain dialog of B48-IW-5 - so off Windows node is reached through a folder of the sandbox's own.
    const nodeDir = process.platform === 'win32' ? path.dirname(process.execPath) : path.join(work, 'node-only');
    if (absent && process.platform !== 'win32') { fs.mkdirSync(nodeDir); fs.symlinkSync(process.execPath, path.join(nodeDir, 'node')); }
    const searchPath = absent ? [bin, nodeDir, '/usr/bin', '/bin'].join(path.delimiter) : bin + path.delimiter + process.env.PATH;
    fs.writeFileSync(path.join(work, 'sel.txt'), selection);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: searchPath,
        CLAUDE_STUB_LOG: log, CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json') };
    // This runner may sit in a session whose account env carries real keys and stack settings - none
    // of them may reach the run, or land in the sandbox.
    for (const k of ['SENTRY_SLUG', 'SENTRY_ACCESS_TOKEN', 'CONTEXT7_API_KEY']) delete env[k];
    // uv's own cut-off variable changes what the copy route registers (M24) - a case sets it through `env`.
    delete env.UV_EXCLUDE_NEWER;
    // So do the SDK paths mobile-control's notes read, the shell's over a settings file's - and GitHub's ubuntu and macOS
    // runner images set ANDROID_HOME and JAVA_HOME (the 2.4.0 release CI: a settings-file case read the runner's SDK).
    for (const k of ['ANDROID_HOME', 'ANDROID_SDK_ROOT', 'JAVA_HOME']) delete env[k];
    scrubStackEnv(env);
    const envAt = (i: number): NodeJS.ProcessEnv =>
    {
        const out: NodeJS.ProcessEnv = { ...env };
        for (const [k, v] of Object.entries((Array.isArray(extra) ? extra[i] : extra) || {})) { if (v === undefined) delete out[k]; else out[k] = v; }
        return out;
    };
    try
    {
        prepare(repo, work);
        const outs: string[] = [];
        const steps: Step[] = [];
        const codes: number[] = [];
        const errs: string[] = [];
        let code = 0;
        let err = '';
        const actions = [action].flat();
        const sourceAt = (i: number): string | null | undefined => (Array.isArray(source) ? source[i] : source);
        // A step's args may be a function of (repo, work) - a later step built from an earlier one's output.
        const perStep = Array.isArray(args) && (Array.isArray(args[0]) || typeof args[0] === 'function');
        const argsAt = (i: number): string[] => { const a = (perStep ? args[i] : args) as StepArgs; return typeof a === 'function' ? a(repo, work) : a; };
        for (const [i, act] of actions.entries())
        {
            const src = sourceAt(i);
            try
            {
                outs.push(execFileSync(process.execPath, [(Array.isArray(seed) ? seed[i] : seed) as string, act, '--selection', path.join(work, 'sel.txt'), ...(src ? ['--source', src] : []), ...((a: string[]) => (scopeDefault && act === 'install' && !a.includes('--scope') ? [...a, '--scope', scopeDefault] : a))(argsAt(i))],
                    { cwd: path.join(work, cwds[i] || 'repo'), env: envAt(i), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
                code = 0;
                err = '';
            }
            catch (e)
            {
                if (!failOk) throw e;
                const failure = e as ExecFailure;
                outs.push(String(failure.stdout || ''));
                code = failure.status ?? 1;
                err = String(failure.stderr || '');
            }
            codes.push(code);
            errs.push(err);
            steps.push(each(repo, steps.length));
        }
        const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
        return { calls, out: outs[outs.length - 1] as string, outs, steps, codes, errs, result: inspect(repo), code, err };
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
}

// A release's own tree, for an update over an older install: one `git archive` of `tag` per test file, removed at exit;
// null where the checkout has no such tag (a shallow CI clone), which `skipWithout` turns into a skip.
const EXPORTS = new Map<string, string | null>();
export function releaseExport(tag: string): string | null
{
    if (EXPORTS.has(tag)) return EXPORTS.get(tag) ?? null;
    if (!EXPORTS.size) process.on('exit', () => { for (const dir of EXPORTS.values()) if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
    let dir: string | null = null;
    try
    {
        rt.execCommand('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: ROOT, stdio: 'ignore' });
        dir = fs.mkdtempSync(path.join(os.tmpdir(), `alfred-export-${tag}-`));
        const tar = path.join(dir, 'export.tar');
        rt.execCommand('git', ['archive', '--format=tar', '-o', tar, tag], { cwd: ROOT, stdio: 'ignore' });
        rt.execCommand('tar', ['-xf', tar, '-C', dir], { stdio: 'ignore' });
        fs.rmSync(tar, { force: true });
    }
    catch { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; }
    EXPORTS.set(tag, dir);
    return dir;
}
// An older release's installer refuses a Node under that release's OWN floor (3.28.0 asks for 26.13.1, this tree for
// 22.18), so a case that installs it is skipped there, the floor named. Read from the export; a release with no floor runs.
export function floorSkip(tag: string, dir: string, running: string = process.versions.node): string | false
{
    let text: string;
    try { text = fs.readFileSync(path.join(dir, 'scripts', 'install', 'node-floor-constants.js'), 'utf8'); }
    catch { return false; }
    const floor = /NODE_FLOOR_RANGE = '>=(\d+\.\d+\.\d+)'/.exec(text)?.[1];
    return floor && running.localeCompare(floor, 'en', { numeric: true }) < 0 ? `${tag} needs Node ${floor} or newer` : false;
}
export function skipWithout(tag: string): { skip: string | false }
{
    const dir = releaseExport(tag);
    return { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (dir ? floorSkip(tag, dir) : `no ${tag} tag in this checkout`) };
}

// An older install whose data sits under R (a custom root, retired for the fixed `.alfred`): this seed's own install
// with its folder renamed to R, the key in settings.json and the stamp's `data-root:` line and ledger row naming it -
// what a 3.10.0 run with a custom root left. The next run carries R into `.alfred`.
export function plantOlderRoot(repo: string, R = 'var/data'): string
{
    const { valueHash } = require('./install/stamp-command.mts') as typeof import('./install/stamp-command.mts');
    const to = path.join(repo, ...R.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // An older release kept its copies in `.claude`: each stored item goes back over its link, and the store goes.
    for (const kind of ['skills', 'agents', 'rules'])
    {
        const store = path.join(repo, '.alfred', 'stack', kind);
        for (const n of fs.existsSync(store) ? fs.readdirSync(store) : [])
        {
            try { fs.unlinkSync(path.join(repo, '.claude', kind, n)); } catch { fs.mkdirSync(path.join(repo, '.claude', kind), { recursive: true }); }
            fs.renameSync(path.join(store, n), path.join(repo, '.claude', kind, n));
        }
    }
    fs.rmSync(path.join(repo, '.alfred', 'stack'), { recursive: true, force: true });
    fs.renameSync(path.join(repo, '.alfred'), to);
    const file = path.join(repo, '.claude', 'settings.json');
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    settings.env = { ...(settings.env || {}), ALFRED_CODE_DATA_PATH: R };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    const lines = fs.readFileSync(stampFile, 'utf8').split('\n').filter((l) => !/^(data-root|links):/.test(l)).join('\n').replace(/\n*$/, '');
    fs.writeFileSync(stampFile, `${lines.replace(/settings\.json:ALFRED_CODE_DATA_PATH=[0-9a-f]{64}/, `settings.json:ALFRED_CODE_DATA_PATH=${valueHash(R)}`)}\ndata-root: ${R}\n`);
    return to;
}

// A 3.10.0 project-scope install, from this tree's own: the stack's rows sat in settings.json and the stamp's ledger named
// that file. The local file is laid over settings.json and removed. Not for a project with member rows.
export function plantSharedInstall(repo: string): string
{
    const local = path.join(repo, '.claude', 'settings.local.json');
    const file = path.join(repo, '.claude', 'settings.json');
    const read = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
    fs.writeFileSync(file, JSON.stringify({ ...read(file), ...read(local) }, null, 2));
    fs.rmSync(local, { force: true });
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    const text = fs.readFileSync(stampFile, 'utf8').split('\n')
        .map((l) => (/^managed-(env|deny|hooks|settings):/.test(l) ? l.split('settings.local.json:').join('settings.json:') : l)).join('\n');
    fs.writeFileSync(stampFile, text);
    return file;
}

// What /alfred-code:update runs in a project a seedRun installed (call it from `inspect`): this tree's installer
// `update --installed-only` with NO --selection file, in the same sandbox account and stub `claude`. The stack's
// ALFRED_CODE_* names are scrubbed FIRST, then `extra` (a route switch) is added - scrubbing after would drop it.
// Returns the run's stdout.
export function updateInstalled(repo: string, { env: extra = {}, source = ROOT, seed = SEED, args = [] }: { env?: EnvOverrides; source?: string; seed?: string; args?: string[] } = {}): string
{
    const work = path.dirname(repo);
    const env = { ...scrubStackEnv({ ...process.env }), HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'),
        PATH: path.join(work, 'bin') + path.delimiter + process.env.PATH, CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'),
        CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json'), ...extra };
    return execFileSync(process.execPath, [seed, 'update', '--installed-only', '--source', source, ...args], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// Helpers the seeded-run suites share (S15-1, S38-1 and S47-1 of the 2026-12-04 code audit: each suite kept its own copy).
// One step's answer of a seeded run, or any list a case reads by index: a failure where there is no such step or it
// answered nothing. A tuple keeps each index's own type.
export const stepAt = <Steps extends readonly unknown[], Index extends number>(steps: Steps, index: Index): NonNullable<Steps[Index]> =>
{
    const step = steps[index];
    assert.ok(step !== undefined && step !== null, `step ${index} answered`);
    return step;
};
// One step's output of a seeded run: a failure where the run has no such step.
export const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
// A value the case needs: a failure where it is missing.
export const present = <Value,>(value: Value, what = 'the value'): NonNullable<Value> =>
{
    assert.ok(value !== null && value !== undefined, `${what} is there`);
    return value;
};
// Every file under `dir` with its size and sha256, a stamp read without its two run times.
export function treeHash(dir: string, skip: string[] = []): string
{
    const rows: string[] = [];
    const walk = (d: string): void =>
    {
        for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(d, e.name);
            if (e.name === '.git' || skip.includes(p)) continue;
            if (e.isDirectory()) { walk(p); continue; }
            // A link (a skill or agent in the store, workspace stage 3) is its target, never read as a file.
            if (e.isSymbolicLink()) { rows.push(`${path.relative(dir, p)} -> ${fs.readlinkSync(p)}`); continue; }
            let body = fs.readFileSync(p);
            if (e.name === 'alfred-code.stamp') body = Buffer.from(String(body).replace(/^installed(-ms)?: .*$/gm, ''));
            rows.push(`${path.relative(dir, p)} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
        }
    };
    walk(dir);
    return rows.join('\n');
}
