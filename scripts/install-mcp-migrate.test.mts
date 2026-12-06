// THE UPDATE OVER AN OLDER INSTALL - 2.10.1 ships no MCP server (the user's ruling of 2026-10-24, spec N4), so the first
// update past it takes out what an earlier release left: the server plugins at the scopes the stack put them, a copy-route
// registration of the stack's own shape (the user's own kept), the deniedMcpServers rows it wrote, Claude's own memory switch-off
// and the server keys - and says ONCE how to add each server back (stack/mcp/original-mcps.json) and where its data stayed.
// Each case installs from this tree, plants what a 2.10.0 install held, then updates; a re-run changes nothing and says nothing.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestOptions } from 'node:test';
import * as mcp from './install/mcp.mts';
import * as stampLib from './install/stamp-command.mts';
import SHIPPED from '../stack/mcp/shipped-mcps.json' with { type: 'json' };
import originalMcps from '../stack/mcp/original-mcps.json' with { type: 'json' };

// The JavaScript module whose inferred types do not hold here (a `() => null` default reads as the only shape of `each`, a default
// of `[]` as `never[]`): the members this file uses.
interface SeedRunOptions<Step>
{
    args?: string[][]; account?: boolean; tools?: Record<string, string | null>; each?: (repo: string, step: number) => Step;
}
interface SeedSandbox
{
    seedRun<Step = null>(action: string[], selection: string, options?: SeedRunOptions<Step>): { calls: string[]; outs: string[]; steps: Step[] };
    POSIX_ONLY: TestOptions;
}
// A server row as the CLI, the account file and `.mcp.json` hold it.
interface McpEntry { type?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string }
// A settings, account or `.mcp.json` file: the keys this file reads, whatever else it holds.
interface JsonFile
{
    mcpServers?: Record<string, McpEntry>;
    projects?: Record<string, JsonFile>;
    env?: Record<string, string>;
    enabledPlugins?: Record<string, boolean>;
    enabledMcpjsonServers?: string[];
    deniedMcpServers?: { serverName: string }[];
    autoMemoryEnabled?: boolean;
    [key: string]: unknown;
}
// One step's output or answer of a seeded run: a failure where the run has no such step.
const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
const stepAt = <Step,>(steps: readonly Step[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined, `step ${index} answered`);
    return step;
};

const require = createRequire(import.meta.url);
const { entryHash } = stampLib;
const { seedRun, POSIX_ONLY } = require('./seed-sandbox.mts') as SeedSandbox;
const RECORD: Record<string, McpEntry> = originalMcps.mcpServers;
// A server the record holds: a failure where it has none of that name.
const recordOf = (name: string): McpEntry =>
{
    const entry = RECORD[name];
    assert.ok(entry !== undefined, `the record holds ${name}`);
    return entry;
};

const SELECTION = 'skill markdown-style\nrule markdown-docs\n';

const jsonAt = (file: string): JsonFile | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const settingsOf = (repo: string, name = 'settings.json'): JsonFile => jsonAt(path.join(repo, '.claude', name)) || {};
// A JSON file the case wrote: a failure where it is missing or unreadable.
const readJson = (file: string): JsonFile =>
{
    const data = jsonAt(file);
    assert.ok(data !== null, `${file} reads as JSON`);
    return data;
};
// The capture groups a pattern always fills: a failure where it does not match.
const groupsOf = (match: RegExpExecArray | null): string[] =>
{
    assert.ok(match !== null, 'the pattern matches');
    return match.slice(1).map((group) =>
    {
        assert.ok(group !== undefined, 'the pattern fills every group');
        return group;
    });
};
const putJson = (file: string, data: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`); };
const editSettings = (repo: string, name: string, edit: (data: JsonFile) => void) => { const file = path.join(repo, '.claude', name); const data = jsonAt(file) || {}; edit(data); putJson(file, data); };

// A row exactly as 2.10.0's copy route registered it, from the record of how it shipped (stack/mcp/shipped-mcps.json).
const TOKENS: Record<string, string> = { SERENA_HOME: '.alfred/serena/home', ROOT_BOOT: SHIPPED.rootBoot, UV_PYTHON: '3.13', UV_EXCLUDE_FLAG: '--exclude-newer',
    UV_EXCLUDE_NEWER: '2026-10-20T23:59:59Z', SERENA_PIN: '@2.1.0', SERENA_CONTEXT: '.claude/navigation-context.yml', SERENA_PROJECT_FLAG: '--project-from-cwd',
    SERENA_PROJECT_DIR: '', MEMORY_BACKEND: 'sqlite_vec', MEMORY_DB_PATH: '~/.alfred-memory/memory.db', MEMORY_PIN: '==12.1.1', PW_PIN: '@0.0.83' };
const shippedRow = (name: string): McpEntry =>
{
    const engine = (/^(chrome|msedge|firefox|webkit)-control$/.exec(name) || [])[1];
    const copy: Record<string, { args: string }> = SHIPPED.copy;
    const row = copy[name];
    assert.ok(engine !== undefined || row !== undefined, `${name} is a shipped server`);
    const args = engine ? mcp.pwArgsFor(SHIPPED.copy.browser.args, engine) : row?.args;
    const tokens = engine ? { ...TOKENS, [`BROWSER_DIR_${engine.toUpperCase()}`]: `.alfred/${engine}-control` } : TOKENS;
    return mcp.wantFor(mcp.expectShape({ name, args, remotes: SHIPPED.remotes, tokens })) as McpEntry;
};

// The plugin listing the recording CLI answers with - a project or local row names this project by its real path.
const listing = (work: string, repo: string, rows: string[][]) => fs.writeFileSync(path.join(work, 'plugins.json'), JSON.stringify(rows.map(([id, scope]) =>
    ({ id, version: '2.10.0', scope, enabled: true, ...(scope === 'user' ? {} : { projectPath: fs.realpathSync(repo) }) }))));

// The stamp a 2.10.0 install left: its version, and the ledger and record lines it wrote.
const olderStamp = (repo: string, { version = '2.10.0', lines = {} }: { version?: string; lines?: Record<string, string> } = {}) =>
{
    const file = path.join(repo, '.claude', 'alfred-code.stamp');
    let text = fs.readFileSync(file, 'utf8').replace(/^version: .*$/m, `version: ${version}`);
    for (const [key, value] of Object.entries(lines))
        text = new RegExp(`^${key}:`, 'm').test(text) ? text.replace(new RegExp(`^${key}:.*$`, 'm'), `${key}: ${value}`) : `${text.replace(/\n?$/, '\n')}${key}: ${value}\n`;
    fs.writeFileSync(file, text);
};

// The account's own registrations (the account stub's file): top level at user scope, the project's entry at local.
const accountFile = (repo: string) => path.join(path.dirname(repo), 'acct', '.claude.json');
const register = (repo: string, scope: string, servers: Record<string, McpEntry>) =>
{
    const data = jsonAt(accountFile(repo)) || {};
    const holder = scope === 'user' ? data : ((data.projects ||= {})[fs.realpathSync(repo)] ||= {});
    holder.mcpServers = { ...(holder.mcpServers || {}), ...servers };
    putJson(accountFile(repo), data);
};
const registered = (repo: string, scope: string) =>
{
    const data = jsonAt(accountFile(repo)) || {};
    return Object.keys((scope === 'user' ? data : ((data.projects || {})[fs.realpathSync(repo)] || {})).mcpServers || {}).sort();
};

const callsSince = (calls: string[], from: number) => calls.slice(from);
const callCount = (repo: string) => { const log = path.join(path.dirname(repo), 'claude-calls.log'); return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0; };
const blockLines = (out: string) => out.split('\n').filter((l) => /mcp servers: |add it back: claude mcp add-json|mcp data: /.test(l));
const HEADER = /==> +mcp servers: the stack ships none since 2\.10\.1 - removed here: /g;

const SERVER_IDS = ['alfred-navigation', 'alfred-documentation', 'alfred-memory', 'chrome-control'];

test('update over a 2.10.0 plugin-route install: every server plugin goes at its scope, and ONE block names the record, each add-back line once and the data left in place', POSIX_ONLY, () =>
{
    const { calls, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [[], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            const work = path.dirname(repo);
            if (i === 0)
            {
                // The 2.2.0 ids beside today's (navigation@ carried the same server), and an engine a user-scope run installed.
                listing(work, repo, [['alfred-code@envoydev', 'project'], ...SERVER_IDS.map((n) => [`${n}@envoydev`, 'project']),
                    ['navigation@envoydev', 'project'], ['firefox-control@envoydev', 'user']]);
                olderStamp(repo);
                fs.mkdirSync(path.join(repo, '.alfred', 'serena', 'cache'), { recursive: true });
                fs.mkdirSync(path.join(repo, '.alfred', 'chrome-control', 'Default'), { recursive: true });
                putJson(path.join(work, '.alfred-memory', 'memory.db'), {});
                editSettings(repo, 'settings.local.json', (d) => { (d.env ||= {}).ALFRED_CODE_MEMORY_DB = '~/.alfred-memory/memory.db'; });
            }
            // The CLI took the project rows out; only the user-scope engine is left for the re-run to see.
            if (i === 1) listing(work, repo, [['alfred-code@envoydev', 'project'], ['firefox-control@envoydev', 'user']]);
            return { calls: callCount(repo), local: settingsOf(repo, 'settings.local.json') };
        },
    });
    const update = callsSince(calls, stepAt(steps, 0).calls).slice(0, stepAt(steps, 1).calls - stepAt(steps, 0).calls);
    const uninstalls = update.filter((c) => /^plugin uninstall /.test(c)).sort();
    assert.deepStrictEqual(uninstalls, [...SERVER_IDS, 'navigation'].map((n) => `plugin uninstall ${n}@envoydev --scope project -y`).sort(), outAt(outs, 1));
    assert.match(outAt(outs, 1), /firefox-control@envoydev is installed at user scope, not this run's - kept/, 'the user row serves every other project');
    // ONE block: the header once, each add-back line once (navigation@ and alfred-navigation share serena's), after the header.
    assert.strictEqual((outAt(outs, 1).match(HEADER) || []).length, 1, blockLines(outAt(outs, 1)).join('\n'));
    assert.match(outAt(outs, 1), /mcp servers: .*stack\/mcp\/original-mcps\.json \(https:\/\/github\.com\/envoydev\/alfred-code\/blob\/main\/stack\/mcp\/original-mcps\.json\)/);
    const backs = outAt(outs, 1).split('\n').filter((l) => /add it back: claude mcp add-json/.test(l));
    assert.deepStrictEqual(backs.map((l) => groupsOf(/add-json --scope (\S+) (\S+) /.exec(l)).join(' ')).sort(),
        ['project context7', 'project memory', 'project playwright-chrome', 'project serena'], backs.join('\n'));
    const lines = outAt(outs, 1).split('\n');
    const header = lines.findIndex((l) => HEADER.test(l) || /mcp servers: the stack ships none/.test(l));
    assert.ok(lines.every((l, i) => !/add it back: claude mcp add-json/.test(l) || i > header), 'an add-back line printed outside the block');
    for (const back of backs)
    {
        const [name = '', json = ''] = groupsOf(/add-json --scope project (\S+) '(.+)'$/.exec(back));
        assert.deepStrictEqual(JSON.parse(json), RECORD[name], `${name}: the line is the record's entry`);
    }
    assert.match(outAt(outs, 1), /mcp data: kept where it was - .*\.alfred\/serena\/.*\.alfred\/chrome-control\/.*~\/\.alfred-memory\/memory\.db/, blockLines(outAt(outs, 1)).join('\n'));
    // The memory add-back line above reads that database, and another project still on an older release may share it (final review A5).
    assert.doesNotMatch(outAt(outs, 1), /nothing reads it now/, blockLines(outAt(outs, 1)).join('\n'));
    assert.match(outAt(outs, 1), /mcp data: .*; the stack no longer reads it, but a server added back with its line above does, and so may another project still on an older release - delete it only once neither needs it/, blockLines(outAt(outs, 1)).join('\n'));
    assert.strictEqual((stepAt(steps, 1).local.env || {}).ALFRED_CODE_MEMORY_DB, undefined, 'the database path stayed in settings.local.json');
    // The re-run: nothing left to take out, so no uninstall and no block.
    const again = callsSince(calls, stepAt(steps, 1).calls);
    assert.deepStrictEqual(again.filter((c) => /^plugin uninstall /.test(c)), [], outAt(outs, 2));
    assert.deepStrictEqual(blockLines(outAt(outs, 2)), [], outAt(outs, 2));
});

// Mode v2 stage 2: at project and user scope the stack's rows now live in settings.local.json, so the file stays after the
// database path goes (the 'removed - it held nothing but the stack's entries' line is gone with it); what the 2.10.0 file
// held of the user's stays beside them, and no empty env is left.
test('update takes the database path out of settings.local.json, keeps the user\'s own keys beside the stack\'s rows and leaves no empty env', POSIX_ONLY, () =>
{
    const cases: [string, JsonFile][] = [
        ['alone', {}],
        ['beside a key of the user\'s', { mine: 1 }],
        ['beside an env value of the user\'s', { env: { MY_VAR: 'x' } }],
    ];
    for (const scope of ['project', 'user'])
        for (const [what, before] of cases)
        {
            const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
                args: [['--scope', scope], ['--installed-only', '--scope', scope], ['--installed-only', '--scope', scope]],
                each: (repo, i) =>
                {
                    const file = path.join(repo, '.claude', 'settings.local.json');
                    if (i === 0)
                    {
                        olderStamp(repo);
                        putJson(file, { ...before, env: { ...(before.env || {}), ALFRED_CODE_MEMORY_DB: '~/.alfred-memory/memory.db' } });
                    }
                    return { local: fs.existsSync(file) ? jsonAt(file) : null };
                },
            });
            const local = stepAt(steps, 1).local;
            assert.ok(local, `${scope}, ${what}: the stack's rows live in settings.local.json\n${outAt(outs, 1)}`);
            assert.strictEqual((local.env || {}).ALFRED_CODE_MEMORY_DB, undefined, `${scope}, ${what}: the database path stayed\n${outAt(outs, 1)}`);
            assert.ok(local.env === undefined || Object.keys(local.env).length, `${scope}, ${what}: an empty env was left\n${outAt(outs, 1)}`);
            for (const [key, value] of Object.entries(before))
            {
                if (key !== 'env') assert.deepStrictEqual(local[key], value, `${scope}, ${what}: the user's ${key} was lost`);
                else for (const [k, v] of Object.entries(before.env ?? {})) assert.strictEqual(local.env?.[k], v, `${scope}, ${what}: the user's ${k} was lost`);
            }
            assert.deepStrictEqual(stepAt(steps, 2).local, stepAt(steps, 1).local, `${scope}, ${what}: the re-run changed it\n${outAt(outs, 2)}`);
            assert.doesNotMatch(outAt(outs, 2), /settings\.local\.json/, outAt(outs, 2));
        }
});

test('update lifts Claude\'s own memory switch-off where a pre-2.10.1 stack wrote it - the run\'s own settings file only - and never after', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        const own = scope === 'local' ? 'settings.local.json' : 'settings.json';
        const other = scope === 'local' ? 'settings.json' : 'settings.local.json';
        const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            args: [['--scope', scope], ['--installed-only', '--scope', scope], ['--installed-only', '--scope', scope]],
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    olderStamp(repo);
                    editSettings(repo, own, (d) => { d.autoMemoryEnabled = false; d.mine = 1; });
                    editSettings(repo, other, (d) => { d.autoMemoryEnabled = false; });
                }
                const read = { own: settingsOf(repo, own), other: settingsOf(repo, other) };
                // After the lift, the user switches it off again on a 2.10.1 stamp: theirs from now on.
                if (i === 1) { olderStamp(repo, { version: '2.10.1' }); editSettings(repo, own, (d) => { d.autoMemoryEnabled = false; }); }
                return read;
            },
        });
        assert.strictEqual(stepAt(steps, 1).own.autoMemoryEnabled, undefined, `${scope}: the switch-off stayed\n${outAt(outs, 1)}`);
        assert.strictEqual(stepAt(steps, 1).own.mine, 1, `${scope}: another key of the file went with it`);
        assert.match(outAt(outs, 1), new RegExp(`${own.replace('.', '\\.')}: autoMemoryEnabled: false removed - `), outAt(outs, 1));
        assert.strictEqual(stepAt(steps, 1).other.autoMemoryEnabled, false, `${scope}: the file this scope never writes was edited`);
        assert.strictEqual(stepAt(steps, 2).own.autoMemoryEnabled, false, `${scope}: a switch-off set after the release was taken\n${outAt(outs, 2)}`);
        assert.doesNotMatch(outAt(outs, 2), /autoMemoryEnabled/, outAt(outs, 2));
    }
});

test('update lifts the deniedMcpServers rows an earlier release wrote, and keeps one while a broader registration of the name is still there', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        account: true,
        args: [[], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                olderStamp(repo, { lines: { 'mcp-denied': 'project:alfred-navigation,project:chrome-control' } });
                editSettings(repo, 'settings.json', (d) => { d.deniedMcpServers = [{ serverName: 'alfred-navigation' }, { serverName: 'chrome-control' }, { serverName: 'mine' }]; });
                register(repo, 'user', { 'chrome-control': shippedRow('chrome-control') });
            }
            return { denied: settingsOf(repo).deniedMcpServers, stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8') };
        },
    });
    assert.deepStrictEqual(stepAt(steps, 1).denied, [{ serverName: 'chrome-control' }, { serverName: 'mine' }], outAt(outs, 1));
    assert.match(outAt(outs, 1), /settings\.json: deniedMcpServers - alfred-navigation \(the stack ships no MCP server since 2\.10\.1\)/, outAt(outs, 1));
    assert.match(outAt(outs, 1), /deniedMcpServers keeps chrome-control - a user-scope registration of it is still there/, outAt(outs, 1));
    assert.match(stepAt(steps, 1).stamp, /^mcp-denied: project:chrome-control$/m, 'the kept row lost its record, so no later run lifts it');
    assert.deepStrictEqual(stepAt(steps, 2).denied, stepAt(steps, 1).denied, outAt(outs, 2));
});

test('update at local scope removes only the registrations the stack vouches for - the ledger at its hash, else the exact shipped shape - and a user\'s add-back stays, unnamed, now and after', POSIX_ONLY, () =>
{
    const userServe = { type: 'stdio', command: 'uvx', args: ['--from', 'serena-agent', 'serena', 'start-mcp-server'], env: {} };
    const { calls, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        account: true,
        args: [['--scope', 'local'], ['--installed-only', '--scope', 'local'], ['--installed-only', '--scope', 'local']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const changed = { ...shippedRow('alfred-memory'), args: ['mine.js'] };
                register(repo, 'local', {
                    'alfred-navigation': shippedRow('alfred-navigation'), 'alfred-memory': changed, 'chrome-control': shippedRow('chrome-control'),
                    // The package the stack ran, not its shape: the identity alone is no proof.
                    'alfred-documentation': { type: 'http', url: SHIPPED.remotes['alfred-documentation'].url },
                    'webkit-control': userServe,
                    // A 2.0.0 name an install never updated past would hold, in the shape its successor shipped.
                    navigation: shippedRow('alfred-navigation'),
                    serena: recordOf('serena'),
                });
                olderStamp(repo, { lines: { 'managed-mcp': [`local:alfred-navigation=${entryHash(shippedRow('alfred-navigation'))}`, `local:alfred-memory=${entryHash(shippedRow('alfred-memory'))}`].join(',') } });
            }
            if (i === 1) olderStamp(repo, { version: '2.10.1' });
            return { calls: callCount(repo), servers: registered(repo, 'local') };
        },
    });
    const removes = callsSince(calls, stepAt(steps, 0).calls).slice(0, stepAt(steps, 1).calls - stepAt(steps, 0).calls).filter((c) => /^mcp remove /.test(c)).sort();
    assert.deepStrictEqual(removes, ['mcp remove alfred-navigation -s local', 'mcp remove chrome-control -s local', 'mcp remove navigation -s local'], outAt(outs, 1));
    assert.deepStrictEqual(stepAt(steps, 1).servers, ['alfred-documentation', 'alfred-memory', 'serena', 'webkit-control'], outAt(outs, 1));
    assert.match(outAt(outs, 1), /mcp alfred-memory: kept - the local-scope registration changed since the stack registered it/, outAt(outs, 1));
    assert.match(outAt(outs, 1), /mcp alfred-documentation: the local-scope registration is not the stack's/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /mcp serena:/, 'the add-back name is the user\'s - never named as a leftover');
    assert.doesNotMatch(outAt(outs, 1), /add it back: claude mcp add-json --scope local serena /, 'the add-back of a name already registered here');
    assert.match(outAt(outs, 1), /add it back: claude mcp add-json --scope local playwright-chrome /, outAt(outs, 1));
    // After the release, nothing under any of the names is touched or named again.
    assert.deepStrictEqual(callsSince(calls, stepAt(steps, 1).calls).filter((c) => /^mcp remove /.test(c)), [], outAt(outs, 2));
    assert.deepStrictEqual(stepAt(steps, 2).servers, stepAt(steps, 1).servers);
    assert.doesNotMatch(outAt(outs, 2), /mcp (alfred-memory|alfred-documentation|webkit-control|serena):/, outAt(outs, 2));
});

test('update at project scope: the stack\'s .mcp.json rows go, a .mcp.json left with nothing goes too, and a user\'s add-back there keeps its approval', POSIX_ONLY, () =>
{
    for (const withOwn of [false, true])
    {
        const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            account: true,
            args: [[], ['--installed-only'], ['--installed-only']],
            each: (repo, i) =>
            {
                const mcpJson = path.join(repo, '.mcp.json');
                if (i === 0)
                {
                    const servers = { 'alfred-navigation': shippedRow('alfred-navigation'), 'alfred-memory': shippedRow('alfred-memory'), ...(withOwn ? { serena: recordOf('serena') } : {}) };
                    putJson(mcpJson, { mcpServers: servers });
                    editSettings(repo, 'settings.json', (d) => { d.enabledMcpjsonServers = Object.keys(servers); });
                    olderStamp(repo, { lines: { 'managed-mcp': ['alfred-navigation', 'alfred-memory'].map((n) => `${n}=${entryHash(shippedRow(n))}`).join(',') } });
                }
                return { mcp: fs.existsSync(mcpJson) ? Object.keys(readJson(mcpJson).mcpServers || {}) : null, approved: settingsOf(repo).enabledMcpjsonServers };
            },
        });
        if (withOwn)
        {
            assert.deepStrictEqual(stepAt(steps, 1).mcp, ['serena'], outAt(outs, 1));
            assert.deepStrictEqual(stepAt(steps, 1).approved, ['serena'], 'the user\'s add-back lost its approval');
            assert.doesNotMatch(outAt(outs, 1), /add it back: claude mcp add-json --scope project serena /, outAt(outs, 1));
            assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), outAt(outs, 2));
        }
        else
        {
            assert.strictEqual(stepAt(steps, 1).mcp, null, `a .mcp.json holding nothing stayed\n${outAt(outs, 1)}`);
            assert.match(outAt(outs, 1), /\.mcp\.json removed - it held nothing but the stack's registrations/, outAt(outs, 1));
            assert.strictEqual(stepAt(steps, 1).approved, undefined, outAt(outs, 1));
        }
    }
});

test('update at project scope names a ledgered .mcp.json row the user edited since, with its remove command, keeps it, and is quiet after', POSIX_ONLY, () =>
{
    const { calls, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        account: true,
        args: [[], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            const mcpJson = path.join(repo, '.mcp.json');
            if (i === 0)
            {
                putJson(mcpJson, { mcpServers: { 'alfred-navigation': shippedRow('alfred-navigation'), 'alfred-memory': { ...shippedRow('alfred-memory'), args: ['mine.js'] } } });
                olderStamp(repo, { lines: { 'managed-mcp': ['alfred-navigation', 'alfred-memory'].map((n) => `${n}=${entryHash(shippedRow(n))}`).join(',') } });
            }
            if (i === 1) olderStamp(repo, { version: '2.10.1' });
            return { calls: callCount(repo), mcp: fs.existsSync(mcpJson) ? Object.keys(readJson(mcpJson).mcpServers || {}) : null };
        },
    });
    const removes = callsSince(calls, stepAt(steps, 0).calls).slice(0, stepAt(steps, 1).calls - stepAt(steps, 0).calls).filter((c) => /^mcp remove /.test(c));
    assert.deepStrictEqual(removes, ['mcp remove alfred-navigation -s project'], outAt(outs, 1));
    assert.deepStrictEqual(stepAt(steps, 1).mcp, ['alfred-memory'], outAt(outs, 1));
    assert.match(outAt(outs, 1), /mcp alfred-memory: kept - the \.mcp\.json entry is not the one the stack wrote \(changed since\), so it is yours; if it should go: claude mcp remove alfred-memory -s project/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /add it back: claude mcp add-json --scope project alfred-memory /, 'the add-back of a name the file still holds');
    assert.deepStrictEqual(stepAt(steps, 2).mcp, stepAt(steps, 1).mcp, outAt(outs, 2));
    assert.doesNotMatch(outAt(outs, 2), /mcp alfred-memory:/, outAt(outs, 2));
});

test('update drops a retired server plugin\'s enabledPlugins key from the project\'s settings when no install of it reaches this project', POSIX_ONLY, () =>
{
    for (const blind of [false, true])
    {
        const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
            args: [[], ['--installed-only']],
            each: (repo, i) =>
            {
                const work = path.dirname(repo);
                if (i === 0)
                {
                    // A teammate committed the keys; this machine holds only the core.
                    if (blind) fs.writeFileSync(path.join(work, 'plugins.json'), 'not json');
                    else listing(work, repo, [['alfred-code@envoydev', 'project'], ['alfred-memory@envoydev', 'user']]);
                    olderStamp(repo);
                    editSettings(repo, 'settings.json', (d) => { d.enabledPlugins = { ...(d.enabledPlugins || {}), 'alfred-navigation@envoydev': true, 'alfred-memory@envoydev': true, 'theirs@x': true }; });
                }
                return settingsOf(repo).enabledPlugins || {};
            },
        });
        if (blind)
        {
            assert.strictEqual(stepAt(steps, 1)['alfred-navigation@envoydev'], true, `an unreadable listing is no proof nothing reaches this project\n${outAt(outs, 1)}`);
            continue;
        }
        assert.strictEqual(stepAt(steps, 1)['alfred-navigation@envoydev'], undefined, outAt(outs, 1));
        assert.match(outAt(outs, 1), /settings\.json: enabledPlugins entry alfred-navigation@envoydev removed - the stack retired that plugin in 2\.10\.1 and no install of it reaches this project/, outAt(outs, 1));
        assert.strictEqual(stepAt(steps, 1)['alfred-memory@envoydev'], true, 'a user-scope install still reaches this project - the update at that scope takes it');
        assert.strictEqual(stepAt(steps, 1)['theirs@x'], true);
    }
});

// The final review of 2026-10-24 (A1-A4): what the retire step must keep, and what it must retry.
// A CLI stub whose `mcp remove -s project` writes back mcpServers alone, as the real CLI does (mcp.keepMcpOrder's record).
const DROP_OTHER_KEYS = 'const fs=require("fs");const n=process.argv[1];let d={};try{d=JSON.parse(fs.readFileSync(".mcp.json","utf8"))}catch{}'
    + 'if(!d.mcpServers||!d.mcpServers[n]){console.error("No MCP server named "+n+" found");process.exit(1)}'
    + 'delete d.mcpServers[n];fs.writeFileSync(".mcp.json",JSON.stringify({mcpServers:d.mcpServers},null,2)+"\\n")';
const CLI_DROPS_KEYS = ['printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
    'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; exit 0; fi',
    `if [ "$1" = "mcp" ] && [ "$2" = "remove" ] && [ "$4" = "-s" ] && [ "$5" = "project" ]; then exec "${process.execPath}" -e '${DROP_OTHER_KEYS}' "$3"; fi`,
    'exit 0'].join('\n');

test('update at project scope keeps a .mcp.json the prune emptied while it held another top-level key - the CLI drops the key, the file gets it back', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
        tools: { claude: CLI_DROPS_KEYS },
        args: [[], ['--installed-only']],
        each: (repo, i) =>
        {
            const mcpJson = path.join(repo, '.mcp.json');
            if (i === 0)
            {
                putJson(mcpJson, { $schema: 'https://example.invalid/mcp.schema.json', mcpServers: { 'alfred-navigation': shippedRow('alfred-navigation') } });
                olderStamp(repo, { lines: { 'managed-mcp': `alfred-navigation=${entryHash(shippedRow('alfred-navigation'))}` } });
            }
            return jsonAt(mcpJson);
        },
    });
    assert.match(outAt(outs, 1), /mcp pruned: alfred-navigation/, outAt(outs, 1));
    assert.deepStrictEqual(stepAt(steps, 1), { $schema: 'https://example.invalid/mcp.schema.json', mcpServers: {} }, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /\.mcp\.json removed/, outAt(outs, 1));
});

// A `claude` that fails the first `mcp remove` it is asked for, then keeps the account file as the real CLI does.
const FAILS_ONCE = ['printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
    'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; exit 0; fi',
    'if [ "$1" = "mcp" ] && [ "$2" = "remove" ] && [ ! -e "$CLAUDE_STUB_LOG.failed" ]; then : > "$CLAUDE_STUB_LOG.failed"; echo "transient failure" >&2; exit 1; fi',
    `if [ "$1" = "mcp" ]; then exec "${process.execPath}" "$(dirname "$0")/account-stub.js" "$@"; fi`,
    'exit 0'].join('\n');

test('update at local scope retries a retired registration the first update could not remove - the ledger still holds it at its hash - and is quiet once it is gone', POSIX_ONLY, () =>
{
    const { calls, outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        account: true, tools: { claude: FAILS_ONCE },
        args: [['--scope', 'local'], ...Array(3).fill(['--installed-only', '--scope', 'local'])],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                register(repo, 'local', { 'alfred-navigation': shippedRow('alfred-navigation') });
                olderStamp(repo, { lines: { 'managed-mcp': `local:alfred-navigation=${entryHash(shippedRow('alfred-navigation'))}` } });
            }
            // The first update ran past the retirement: its stamp says so whatever the tree's own version.
            if (i >= 1) olderStamp(repo, { version: '2.10.1' });
            return { calls: callCount(repo), servers: registered(repo, 'local') };
        },
    });
    const removesIn = (step: number) => callsSince(calls, stepAt(steps, step - 1).calls).slice(0, stepAt(steps, step).calls - stepAt(steps, step - 1).calls).filter((c) => /^mcp remove /.test(c));
    assert.deepStrictEqual(removesIn(1), ['mcp remove alfred-navigation -s local'], outAt(outs, 1));
    assert.deepStrictEqual(stepAt(steps, 1).servers, ['alfred-navigation'], 'the failed remove left it');
    assert.deepStrictEqual(removesIn(2), ['mcp remove alfred-navigation -s local'], `the next update never retried it\n${outAt(outs, 2)}`);
    assert.deepStrictEqual(stepAt(steps, 2).servers, [], outAt(outs, 2));
    assert.match(outAt(outs, 2), /add it back: claude mcp add-json --scope local serena /, outAt(outs, 2));
    assert.deepStrictEqual(removesIn(3), [], outAt(outs, 3));
    assert.deepStrictEqual(blockLines(outAt(outs, 3)), [], outAt(outs, 3));
});

test('update keeps the navigation context file while a kept registration still launches with it, and takes it once none does', POSIX_ONLY, () =>
{
    const edited = { ...shippedRow('alfred-navigation'), env: { ...(shippedRow('alfred-navigation').env || {}), MY_FLAG: '1' } };
    const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        account: true,
        args: [[], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            const mcpJson = path.join(repo, '.mcp.json');
            const context = path.join(repo, '.claude', 'navigation-context.yml');
            if (i === 0)
            {
                putJson(mcpJson, { mcpServers: { 'alfred-navigation': edited } });
                fs.writeFileSync(context, SHIPPED.navigationContext);
                const { hashItem } = require('./install/library.mts') as typeof import('./install/library.mts');
                olderStamp(repo, { lines: { 'managed-mcp': `alfred-navigation=${entryHash(shippedRow('alfred-navigation'))}`, 'managed-files': `navigation-context.yml=${hashItem(context)}` } });
            }
            const state = { context: fs.existsSync(context), kept: Object.keys((jsonAt(mcpJson) || {}).mcpServers || {}) };
            // The user takes their kept row out; the next update finds nothing launching with the file.
            if (i === 1) putJson(mcpJson, { mcpServers: {} });
            return state;
        },
    });
    assert.deepStrictEqual(stepAt(steps, 1), { context: true, kept: ['alfred-navigation'] }, outAt(outs, 1));
    assert.match(outAt(outs, 1), /navigation-context\.yml: kept - the project-scope registration alfred-navigation still launches with it/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /navigation-context\.yml removed/, outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 2).context, false, outAt(outs, 2));
    assert.match(outAt(outs, 2), /navigation-context\.yml removed - no navigation registration names it now/, outAt(outs, 2));
});

test('the retire step never walks \'browser\' - a selection token, never a registration name: a user\'s own server under it is never pruned or named', POSIX_ONLY, () =>
{
    const theirs = { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'], env: {} };
    const { calls, outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        account: true,
        args: [[], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            const mcpJson = path.join(repo, '.mcp.json');
            if (i === 0)
            {
                putJson(mcpJson, { mcpServers: { browser: theirs } });
                olderStamp(repo, { lines: { 'managed-mcp': '' } });
            }
            if (i === 1) olderStamp(repo, { version: '2.10.1' });
            return { calls: callCount(repo), mcp: (jsonAt(mcpJson) || {}).mcpServers };
        },
    });
    for (const step of [1, 2])
    {
        assert.deepStrictEqual(stepAt(steps, step).mcp, { browser: theirs }, outAt(outs, step));
        assert.doesNotMatch(outAt(outs, step), /mcp browser:/, outAt(outs, step));
    }
    assert.deepStrictEqual(calls.filter((c) => /^mcp remove browser /.test(c)), [], outAt(outs, 1));
});

// Custom memory (spec P2) writes the same key, ledgered: the pre-2.10.1 lift is for the old server's switch-off alone.
test('the 2.10.1 lift leaves a switch-off this feature\'s ledger holds', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'project', '--memory', 'custom'], ['--installed-only', '--scope', 'project']],
        each: (repo, i) =>
        {
            if (i === 0) olderStamp(repo);
            // the writer's switch-off lands in settings.local.json at every scope (mode v2 stage 2)
            return settingsOf(repo, 'settings.local.json');
        },
    });
    assert.strictEqual(stepAt(steps, 0).autoMemoryEnabled, false, outAt(outs, 0));
    assert.strictEqual(stepAt(steps, 1).autoMemoryEnabled, false, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /autoMemoryEnabled: false (removed|written)/, outAt(outs, 1));
});

// Fix-pass review m4: the lift runs before the writer, so an old switch-off under --memory custom read 'removed' and then
// 'written' in one run. The writer puts it straight back, ledgered, and says so once - in settings.local.json at every scope
// since mode v2 stage 2; with the choice held in settings.local.json settings.json's removal is still said.
test('the 2.10.1 lift says nothing where custom memory writes the switch-off straight back', POSIX_ONLY, () =>
{
    for (const where of ['settings.json', 'settings.local.json'])
    {
        const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
            args: [['--scope', 'project'], ['--installed-only', '--scope', 'project', '--memory', 'custom']],
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    olderStamp(repo);
                    editSettings(repo, 'settings.json', (d) => { d.autoMemoryEnabled = false; });
                    if (where === 'settings.local.json') editSettings(repo, 'settings.local.json', (d) => { d.env = { ...(d.env || {}), ALFRED_CODE_MEMORY: 'default' }; });
                }
                return { shared: settingsOf(repo, 'settings.json'), local: settingsOf(repo, 'settings.local.json') };
            },
        });
        assert.strictEqual(stepAt(steps, 1).local.autoMemoryEnabled, false, `${where}\n${outAt(outs, 1)}`);
        assert.strictEqual(stepAt(steps, 1).shared.autoMemoryEnabled, undefined, outAt(outs, 1));
        assert.match(outAt(outs, 1), /settings\.local\.json: autoMemoryEnabled: false written - /, outAt(outs, 1));
        if (where === 'settings.json') assert.doesNotMatch(outAt(outs, 1), /autoMemoryEnabled: false removed/, outAt(outs, 1));
        else assert.match(outAt(outs, 1), /settings\.json: autoMemoryEnabled: false removed - the stack switched/, outAt(outs, 1));
    }
});

// E-batch mcp-A6: the first update past the retirement could not read the settings file, and the stamp moved past 2.10.1
// anyway, so the old switch-off stayed for good. The stamp now carries `memory-lift: pending <file>` until a run reads it.
test('A6: an unreadable settings file on the first update is lifted on the next', POSIX_ONLY, () =>
{
    const garbage = '{ "autoMemoryEnabled": false, "mine": 1,, }\n';
    for (const scope of ['project', 'local'])
    {
        const own = scope === 'local' ? 'settings.local.json' : 'settings.json';
        const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
            args: [['--scope', scope], ...Array(3).fill(['--installed-only', '--scope', scope])],
            each: (repo, i) =>
            {
                const file = path.join(repo, '.claude', own);
                if (i === 0) { olderStamp(repo); fs.writeFileSync(file, garbage); }
                const read = { stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8'), raw: fs.readFileSync(file, 'utf8') };
                if (i === 1) putJson(file, { autoMemoryEnabled: false, mine: 1 });
                // After the lift, the user switches it off again: theirs, and the next run keeps it.
                if (i === 2) editSettings(repo, own, (d) => { d.autoMemoryEnabled = false; });
                return read;
            },
        });
        const pending = new RegExp(`^memory-lift: pending ${own.replace(/\./g, '\\.')}$`, 'm');
        assert.strictEqual(stepAt(steps, 1).raw, garbage, `${scope}: the unreadable file was written\n${outAt(outs, 1)}`);
        assert.match(outAt(outs, 1), /autoMemoryEnabled was not checked there/, outAt(outs, 1));
        assert.match(stepAt(steps, 1).stamp, pending, `${scope}: no pending line\n${stepAt(steps, 1).stamp}`);
        assert.doesNotMatch(stepAt(steps, 1).stamp, /^version: 2\.10\.0$/m, 'the stamp moved past the retirement');
        assert.strictEqual(JSON.parse(stepAt(steps, 2).raw).autoMemoryEnabled, undefined, `${scope}: the retry left the switch-off\n${outAt(outs, 2)}`);
        assert.strictEqual(JSON.parse(stepAt(steps, 2).raw).mine, 1, `${scope}: another key went with it`);
        assert.match(outAt(outs, 2), new RegExp(`${own.replace(/\./g, '\\.')}: autoMemoryEnabled: false removed - `), outAt(outs, 2));
        assert.doesNotMatch(stepAt(steps, 2).stamp, /^memory-lift:/m, `${scope}: the pending line stayed\n${stepAt(steps, 2).stamp}`);
        assert.strictEqual(JSON.parse(stepAt(steps, 3).raw).autoMemoryEnabled, false, `${scope}: the user's own switch-off was taken\n${outAt(outs, 3)}`);
        assert.doesNotMatch(outAt(outs, 3), /autoMemoryEnabled/, outAt(outs, 3));
        assert.doesNotMatch(stepAt(steps, 3).stamp, /^memory-lift:/m);
    }
});

test('A6: the stamp writes, reads and drops the memory-lift line', () =>
{
    const stamp = require('./install/stamp-command.mts') as typeof import('./install/stamp-command.mts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-lift-'));
    try
    {
        const file = path.join(dir, 'alfred-code.stamp');
        const lines: [string, string][] = [['memory-lift: pending settings.json\n', 'settings.json'], ['memory-lift: pending settings.local.json\n', 'settings.local.json'],
            ['memory-lift: pending ../x.json\n', ''], ['memory-lift: done\n', ''], ['version: 3.0.0\n', '']];
        for (const [text, want] of lines)
        {
            fs.writeFileSync(file, text);
            assert.strictEqual(stamp.readMemoryLift(file), want, text);
        }
        assert.strictEqual(stamp.readMemoryLift(path.join(dir, 'none')), '');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// E-batch mcp-A7c: the browser servers left in 2.10.1, and nothing outside the installer reads the list.
test('A7c: BROWSER_TOOLS_OFF is not exported', () =>
{
    assert.strictEqual((require('./install/alfred-code-command.mts') as { BROWSER_TOOLS_OFF?: unknown }).BROWSER_TOOLS_OFF, undefined);
});

// E-batch mcp-A7e: the env pass drops ALFRED_CODE_MEMORY_DB at every scope, but the scope move runs before it - and the move
// judges only the stack's variables (mode v2 stage 2, Task 6), so it never calls the leftover 'your value' a line before the
// pass removes it.
test('A7e: ALFRED_CODE_MEMORY_DB leaves every scope\'s file through an update, and a scope move never calls it the user\'s', POSIX_ONLY, () =>
{
    const DB = '~/.alfred-memory/memory.db';
    const cases: [string, string, (repo: string) => string][] = [
        ['project', 'project', (repo) => path.join(repo, '.claude', 'settings.json')],
        ['local', 'local', (repo) => path.join(repo, '.claude', 'settings.local.json')],
        // At every scope the stack's settings live in the project's .claude/ (T16): never the account file.
        ['user', 'user', (repo) => path.join(repo, '.claude', 'settings.json')],
        ['local', 'project', (repo) => path.join(repo, '.claude', 'settings.local.json')],
    ];
    for (const [from, to, fileOf] of cases)
    {
        const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
            args: [['--scope', from], ['--installed-only', '--scope', to]],
            each: (repo, i) =>
            {
                const file = fileOf(repo);
                if (i === 0) { olderStamp(repo); const d = jsonAt(file) || {}; putJson(file, { ...d, env: { ...(d.env || {}), ALFRED_CODE_MEMORY_DB: DB } }); }
                return ((jsonAt(file) || {}).env || {}).ALFRED_CODE_MEMORY_DB;
            },
        });
        assert.strictEqual(stepAt(steps, 0), DB, 'the case did not set the key');
        assert.strictEqual(steps[1], undefined, `${from} -> ${to}: the key stayed\n${outAt(outs, 1)}`);
        assert.doesNotMatch(outAt(outs, 1), /ALFRED_CODE_MEMORY_DB stays here/, `${from} -> ${to}\n${outAt(outs, 1)}`);
    }
});

// E-batch mcp-A7b / B-m5: memory.js and memory-session.js left in 2.10.1; a comment naming either as a live reader points the
// next maintainer at a file that is not there.
test('A7b / B-m5: no installer or hook comment names a retired memory file as a live reader', () =>
{
    const root = path.join(import.meta.dirname, '..');
    const where = ['scripts/install', path.posix.join('stack', 'hooks')];
    const files = execFileSync('git', ['ls-files', '--', ...where], { cwd: root, encoding: 'utf8' })
        .split('\n').filter((f) => (f.endsWith('.js') || f.endsWith('.mts')) && !(f.endsWith('.test.js') || f.endsWith('.test.mts')));
    const live = files.flatMap((f) => fs.readFileSync(path.join(root, f), 'utf8').split('\n').map((l, i) => `${f}:${i + 1}: ${l.trim()}`))
        .filter((l) => /\bmemory(-session)?\.js\b/.test(l) && !/retired/i.test(l));
    assert.deepStrictEqual(live, []);
});
