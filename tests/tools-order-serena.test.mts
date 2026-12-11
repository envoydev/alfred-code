// tools-order suite, part 'serena' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { sandbox, server, type Sandbox } from './tools-order-fixture.mts';

// A serena registered by its git source (session analysis 2026-12-09, the user's pick): `classify` typed a registration by
// plugin, host or the `serena-agent` package word only, so a launch `uvx --from git+<url>/<owner>/serena` was no known
// type and the order read `LSP > Grep`. The row's `sources` list now names the source path as data. These fixtures enable
// no navigation plugin, which already reaches serena.
const SERENA_RANK = 'serena find_symbol, find_referencing_symbols, get_symbols_overview > LSP > Grep.';
const GIT_SERENA = { command: 'uvx', args: ['--from', 'git+https://github.com/oraios/serena', 'serena', 'start-mcp-server', '--context', 'claude-code'] };
const bare = (s: Sandbox): void => s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
const navOf = (text: string): string => text.split('\n').find((l) => l.startsWith('- navigation')) || '';
const accountPath = (s: Sandbox): string => path.join(s.config, '.claude.json');
const padTo = (value: Record<string, unknown>, bytes: number): string =>
{
    const base = JSON.stringify({ ...value, pad: '' });
    return JSON.stringify({ ...value, pad: 'x'.repeat(bytes - Buffer.byteLength(base)) });
};
test('serena by its git source in .mcp.json leads navigation; the serena-agent package still does; no serena stays LSP > Grep', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'no serena: LSP > Grep as before');
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: GIT_SERENA } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), navOf(s.line()));
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: { command: 'uvx', args: ['--from', 'serena-agent==2.1.0', 'serena', 'start-mcp-server'] } } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'the package word still types it');
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { other: { command: 'uvx', args: ['--from', 'git+https://example.com/example/tool', 'tool'] } } });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'a git source that is no row\'s source types nothing');
    }
    finally { s.done(); }
});
test('a git source is read with an optional .git or @ref, from any host, and only when its path ends in the row\'s source', () =>
{
    const adapters = tools.readAdapters();
    const typeOfArgs = (word: string) => tools.classify({ command: 'uvx', args: ['--from', word, 'serena'] }, { adapters });
    for (const word of ['git+https://github.com/oraios/serena', 'git+https://github.com/oraios/serena.git', 'git+https://github.com/oraios/serena@v1.2.3',
        'git+https://github.com/oraios/serena.git@main', 'git+ssh://git@example.com/mirror/oraios/serena.git', 'git+https://example.com/oraios/serena#subdirectory=x'])
        assert.deepStrictEqual(typeOfArgs(word), { type: 'serena', version: null, atPin: false }, word);
    for (const word of ['git+https://github.com/oraios/serena-extras', 'git+https://github.com/other/serena', 'git+https://github.com/xoraios/serena',
        'https://github.com/oraios/serena', 'github.com/oraios/serena', 'git+https://github.com/oraios'])
        assert.strictEqual(typeOfArgs(word).type, null, word);
});
// A ref after `@` may hold a slash (`feature/x`, `release/1.2`), and the owner and name of a git host read in any letter case.
test('a git source with a ref holding a slash, or an owner and name in another letter case, is still the row\'s source', () =>
{
    const adapters = tools.readAdapters();
    const typeOfArgs = (word: string) => tools.classify({ command: 'uvx', args: ['--from', word, 'serena'] }, { adapters });
    for (const word of ['git+https://github.com/oraios/serena@feature/x', 'git+https://github.com/oraios/serena.git@release/1.2/rc',
        'git+https://github.com/Oraios/Serena', 'git+https://github.com/ORAIOS/SERENA.git@v1', 'git+ssh://git@example.com/Mirror/Oraios/Serena@feature/x#subdirectory=y'])
        assert.deepStrictEqual(typeOfArgs(word), { type: 'serena', version: null, atPin: false }, word);
    // a longer name or owner stays another source, whatever the case or the ref
    for (const word of ['git+https://github.com/oraios/Serena-Extras@feature/x', 'git+https://github.com/Other/serena@feature/x', 'git+https://github.com/xOraios/serena'])
        assert.strictEqual(typeOfArgs(word).type, null, word);
});
test('the account file adds this project\'s local-scope and the user-scope registrations, taken only from those two keys', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        s.write(accountPath(s), { projects: { [s.root]: { mcpServers: { serena: GIT_SERENA } } } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'local scope');
        s.write(accountPath(s), { projects: { [path.join(s.work, 'elsewhere')]: { mcpServers: { serena: GIT_SERENA } } } });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'another project\'s local scope adds nothing');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'user scope');
        s.write(accountPath(s), { someOtherKey: { mcpServers: { serena: GIT_SERENA } }, projects: { [s.root]: { other: { serena: GIT_SERENA } } } });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'no other key is read');
    }
    finally { s.done(); }
});
// code.claude.com/docs/en/mcp, 'Disable a server without removing it': a toggle is recorded per project in ~/.claude.json, and
// `disabledMcpServers` is the opt-out list of servers Claude Code does not connect to. A server off for this project is not reached.
test('a serena listed in this project\'s disabledMcpServers in the account file does not lead navigation; another project\'s list does not matter', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [s.root]: { disabledMcpServers: ['serena'] } } });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), `user scope, off here: ${navOf(s.line())}`);
        s.write(accountPath(s), { projects: { [s.root]: { mcpServers: { serena: GIT_SERENA }, disabledMcpServers: ['serena'] } } });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'local scope, off here');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [path.join(s.work, 'elsewhere')]: { disabledMcpServers: ['serena'] } } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'off in another project only: still reached');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [s.root]: { disabledMcpServers: ['other', 7, null] } } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'a list that names another server, or holds a non-name, switches nothing off');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [s.root]: { disabledMcpServers: 'serena' } } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'a value that is no list is not read');
    }
    finally { s.done(); }
});
// An inventory row of an earlier `/capture-preferences tools` run must not bring back a server this project switched off.
test('an inventory serena at user scope, listed in this project\'s disabledMcpServers, is not reached; one not listed still is', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        s.inventory(server('mcp__serena__', 'serena', ['find_symbol'], { scope: 'user' })); // mcp-fixture
        const reached = (): string[] => [...tools.mainReach({ projectRoot: s.root, env: s.env, inventory: tools.readInventory(s.root) }).servers.keys()];
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [s.root]: { disabledMcpServers: ['serena'] } } });
        assert.deepStrictEqual(reached(), [], 'off here: the inventory row adds nothing');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [s.root]: { disabledMcpServers: ['other'] } } });
        assert.deepStrictEqual(reached(), ['serena'], 'not in the list: still reached');
        s.write(accountPath(s), { mcpServers: { serena: GIT_SERENA }, projects: { [path.join(s.work, 'elsewhere')]: { disabledMcpServers: ['serena'] } } });
        assert.deepStrictEqual(reached(), ['serena'], 'off in another project only: still reached');
    }
    finally { s.done(); }
});
// code.claude.com/docs/en/mcp (read 2026-12-10): 'A `disabledMcpjsonServers` entry in any settings file still rejects the server.'
// A project `.mcp.json` server named there is not reached, whichever settings file names it.
test('a project .mcp.json serena named in disabledMcpjsonServers, in any settings file, does not lead navigation', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: GIT_SERENA } });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'listed nowhere: reached');
        s.write(path.join(s.root, '.claude', 'settings.local.json'), { disabledMcpjsonServers: ['serena'] });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), `project settings.local.json: ${navOf(s.line())}`);
        fs.rmSync(path.join(s.root, '.claude', 'settings.local.json'));
        s.write(path.join(s.config, 'settings.json'), { disabledMcpjsonServers: ['serena'] });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'account settings.json');
        fs.rmSync(path.join(s.config, 'settings.json'));
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {}, disabledMcpjsonServers: ['serena'] });
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), 'project settings.json');
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {}, disabledMcpjsonServers: ['other', 7, null] });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'a list that names another server, or holds a non-name, switches nothing off');
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {}, disabledMcpjsonServers: 'serena' });
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'a value that is no list is not read');
    }
    finally { s.done(); }
});
test('an inventory serena of project scope, named in disabledMcpjsonServers, is not reached; garbage in a settings file changes nothing', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: GIT_SERENA } });
        s.inventory(server('mcp__serena__', 'serena', ['find_symbol'], { scope: 'project' })); // mcp-fixture
        const reached = (): string[] => [...tools.mainReach({ projectRoot: s.root, env: s.env, inventory: tools.readInventory(s.root) }).servers.keys()];
        assert.deepStrictEqual(reached(), ['serena'], 'not listed: reached');
        s.write(path.join(s.root, '.claude', 'settings.local.json'), '{ not json');
        assert.deepStrictEqual(reached(), ['serena'], 'garbage JSON in a settings file changes nothing');
        s.write(path.join(s.root, '.claude', 'settings.local.json'), { disabledMcpjsonServers: ['serena'] });
        assert.deepStrictEqual(reached(), [], 'listed: neither the registration nor the inventory row adds it');
    }
    finally { s.done(); }
});
test('every settings file garbage, a project .mcp.json serena is ranked as with no settings at all', () =>
{
    const s = sandbox();
    try
    {
        fs.rmSync(path.join(s.root, '.claude', 'settings.json'));
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: GIT_SERENA } });
        const reached = (): string[] => [...tools.mainReach({ projectRoot: s.root, env: s.env, inventory: tools.readInventory(s.root) }).servers.keys()];
        const none = navOf(s.line());
        assert.ok(none.includes(`: ${SERENA_RANK}`), `no settings file: ${none}`);
        assert.deepStrictEqual(reached(), ['serena']);
        // The account file, the project's two files, a managed file and a managed drop-in: all garbage.
        const managed = path.join(s.work, 'managed', 'managed-settings.json');
        const drop = path.join(s.work, 'managed', 'managed-settings.d', '10-policy.json');
        for (const file of [path.join(s.config, 'settings.json'), path.join(s.root, '.claude', 'settings.json'), path.join(s.root, '.claude', 'settings.local.json'), managed, drop])
            s.write(file, '{not json');
        assert.doesNotThrow(() => s.line());
        assert.strictEqual(navOf(s.line()), none, 'the order is as with no settings');
        assert.deepStrictEqual(reached(), ['serena']);
        assert.deepStrictEqual([...tools.disabledMcpjsonServers(s.root, s.env, managed)], [], 'the managed file and its drop-in add nothing');
    }
    finally { s.done(); }
});
// code.claude.com/docs/en/mcp (read 2026-12-10): 'The server itself registers under the scoped name `plugin:<plugin-name>:<server-name>`'.
// A stack plugin's server is switched off by that string in the project's `disabledMcpServers`.
test('a stack plugin server whose plugin:<plugin>:<server> name is in disabledMcpServers is not reached; with the list empty it is', () =>
{
    const s = sandbox();
    try
    {
        const navKey = 'plugin:alfred-navigation:alfred-navigation';
        const reached = (): string[] => [...tools.mainReach({ projectRoot: s.root, env: s.env, inventory: tools.readInventory(s.root) }).servers.keys()];
        s.write(accountPath(s), { projects: { [s.root]: { disabledMcpServers: [] } } });
        assert.ok(reached().includes('serena'), 'empty list: ranked as before');
        s.write(accountPath(s), { projects: { [s.root]: { disabledMcpServers: [navKey] } } });
        assert.ok(!reached().includes('serena'), 'the scoped name is listed: not ranked');
        assert.ok(navOf(s.line()).includes(': LSP > Grep.'), navOf(s.line()));
        s.write(accountPath(s), { projects: { [s.root]: { disabledMcpServers: ['alfred-navigation'] } } });
        assert.ok(reached().includes('serena'), 'the bare plugin name is no match: ranked as before');
        s.write(accountPath(s), '{ not json');
        assert.ok(reached().includes('serena'), 'garbage in the account file changes nothing');
        // an inventory row that carries its plugin follows the same name
        s.inventory(server('mcp__plugin_alfred-navigation_alfred-navigation__', 'serena', ['find_symbol'], { scope: 'user', plugin: 'alfred-navigation', name: 'alfred-navigation' })); // mcp-fixture
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: { 'alfred-navigation@envoydev': true } });
        s.write(accountPath(s), { projects: { [s.root]: { disabledMcpServers: [navKey] } } });
        assert.ok(!reached().includes('serena'), 'the inventory row of that plugin server is skipped too');
    }
    finally { s.done(); }
});
test('the account file is read at 4 MB, skipped with one note over it, and garbage changes nothing', () =>
{
    const s = sandbox();
    try
    {
        bare(s);
        const cap = 4 * 1024 * 1024;
        const value = { mcpServers: { serena: GIT_SERENA } };
        fs.writeFileSync(accountPath(s), padTo(value, cap - 1));
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'one byte under the cap is read');
        fs.writeFileSync(accountPath(s), padTo(value, cap));
        assert.strictEqual(fs.statSync(accountPath(s)).size, cap);
        assert.ok(navOf(s.line()).includes(`: ${SERENA_RANK}`), 'at the cap is read');
        fs.writeFileSync(accountPath(s), padTo(value, cap + 1));
        const over = s.line();
        assert.ok(navOf(over).includes(': LSP > Grep.'), 'one byte over adds nothing');
        assert.strictEqual(over.split('\n').filter((l) => l.startsWith('Skipped here:')).length, 1, over);
        assert.ok(over.includes('Skipped here: account file (over 4 MB, not read).'), over);
        for (const garbage of ['{ not json', '[1,2]', '', 'null'])
        {
            fs.writeFileSync(accountPath(s), garbage);
            const text = s.line();
            assert.ok(navOf(text).includes(': LSP > Grep.'), `garbage ${JSON.stringify(garbage)} adds nothing`);
            assert.ok(!text.includes('Skipped here'), text);
        }
        fs.rmSync(accountPath(s));
        assert.ok(!s.line().includes('Skipped here'), 'a missing file adds nothing');
    }
    finally { s.done(); }
});
