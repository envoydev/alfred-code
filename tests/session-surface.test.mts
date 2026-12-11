// THE SESSION SURFACE MAPS WHAT A FRESH SESSION IS SENT - per load point and owner, on synthetic installs: the
// project's files, an account dir with a plugin registry, a marketplace and cached plugins whose hooks are tiny
// node scripts. The real-install run is the temp-project matrix's; these pin the rules the map is built by.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { main, matches, surface } from '../scripts/session-surface-command.mts';
import type { Flag, Inventory, Row, Surface, SurfaceOptions } from '../scripts/session-surface-command.mts';

isolateHookSuite({ ownTmp: true });
// A plugins root moved in the caller's environment would send every fixture's plugin lookups there.
delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
const require = createRequire(import.meta.url);

// What a fixture writes: a file's text, or an object written as JSON.
type Files = Record<string, string | object>;
// A cached plugin: its files, its marketplace entry and the scope it is installed at.
interface PluginFixture { files?: Files; entry?: object; scope?: string }
interface InstallOptions { project?: Files; account?: Files; plugins?: Record<string, PluginFixture>; enabled?: Record<string, boolean> }

// The element a test expects: a failure where the list has none.
function nth<Item>(list: readonly Item[], index: number): Item
{
    const item = list[index];
    assert.ok(item !== undefined, `the list holds item ${index}`);
    return item;
}
// A found element: a failure where the search came up empty.
function found<Item>(item: Item | undefined): Item
{
    assert.ok(item !== undefined, 'the search found it');
    return item;
}

const INVENTORY: Inventory = {
    skills: new Set(['house-skill', 'manual-skill']),
    rules: new Set(['alfred-git', 'ts-conventions']),
    generated: new Set(['alfred-agent-awareness']),
    plugins: new Set(['claude-hud']),
};
const roots: string[] = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function write(root: string, files: Files): void
{
    for (const [rel, body] of Object.entries(files))
    {
        const p = path.join(root, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
    }
}
const skill = (name: string, description: string, extra = ''): string => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nBody of ${name}.\n`;
const agent = (name: string, description: string, tools = 'Read, Grep'): string => `---\nname: ${name}\ndescription: ${description}\ntools: ${tools}\n---\n\nYou are ${name}.\n`;
// A hook that prints `context` as additionalContext for the event it is handed.
const hookScript = (context: string, extra = ''): string => `${extra}\nlet s='';process.stdin.on('data',(d)=>{s+=d;});process.stdin.on('end',()=>{const p=JSON.parse(s);`
    + `process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:p.hook_event_name,additionalContext:${JSON.stringify(context)}}}));});\n`;

// One install: `project/` and `acct/`; `plugins` maps a spec to { files, entry } - the cache copy and its marketplace entry.
function install({ project = {}, account = {}, plugins = {}, enabled = {} }: InstallOptions = {})
{
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'surface-')));
    roots.push(root);
    const proj = path.join(root, 'project');
    const acct = path.join(root, 'acct');
    fs.mkdirSync(proj, { recursive: true });
    fs.mkdirSync(acct, { recursive: true });
    const registry: { version: number; plugins: Record<string, object[]> } = { version: 2, plugins: {} };
    const markets: Record<string, object> = {};
    const catalogs: Record<string, object[]> = {};
    for (const [spec, p] of Object.entries(plugins))
    {
        const [name, market] = spec.split('@') as [string, string];
        const cache = path.join(acct, 'plugins', 'cache', market, name, '1.0.0');
        fs.mkdirSync(cache, { recursive: true });
        write(cache, p.files || {});
        registry.plugins[spec] = [{ scope: p.scope || 'project', projectPath: proj, installPath: cache, version: '1.0.0' }];
        markets[market] = { source: { source: 'directory', path: path.join(acct, 'mp', market) }, installLocation: path.join(acct, 'mp', market) };
        (catalogs[market] = catalogs[market] || []).push({ name, source: './', ...(p.entry || {}) });
    }
    for (const [market, list] of Object.entries(catalogs)) write(path.join(acct, 'mp', market), { '.claude-plugin/marketplace.json': { name: market, plugins: list } });
    write(acct, { 'plugins/installed_plugins.json': registry, 'plugins/known_marketplaces.json': markets, ...account });
    const settings = project['.claude/settings.json'];
    const enabledPlugins = Object.fromEntries(Object.keys(plugins).filter((s) => !(plugins[s]?.scope === 'user')).map((s) => [s, true]));
    write(proj, { ...project, ...(typeof settings === 'string' ? {} : { '.claude/settings.json': { enabledPlugins: { ...enabledPlugins, ...enabled }, ...(settings || {}) } }) });
    return { root, proj, acct, run: (opts: SurfaceOptions = {}): Surface => surface(proj, { configDir: acct, inventory: INVENTORY, home: root, ...opts }) };
}
// main() prints the map; the suite's own stdout stays the runner's.
function quiet(fn: () => number): number
{
    const [out, err] = [process.stdout.write, console.error];
    process.stdout.write = () => true;
    console.error = () => {};
    try { return fn(); }
    finally { process.stdout.write = out; console.error = err; }
}
const rowsAt = (s: Surface, point: string): Row[] => s.rows.filter((r) => r.loadPoint === point);
const flagsOf = (s: Surface, kind: string): Flag[] => s.flags.filter((f) => f.kind === kind);

test('a matcher is a name, a | list or a regex; empty and * match everything', () =>
{
    assert.ok(matches(undefined, 'Bash') && matches('', 'Read') && matches('*', 'Write'));
    assert.ok(matches('Bash|PowerShell', 'PowerShell'));
    assert.ok(!matches('Bash|PowerShell', 'Bash2'), 'a | list is exact names, never a prefix');
    assert.ok(matches('^mcp__.*__browser_file_upload$', 'mcp__chrome-control__browser_file_upload'));   // mcp-fixture: a matcher test, no server is called
    assert.ok(!matches('[unclosed', 'Bash'), 'a broken regex matches nothing rather than throwing');
    assert.ok(matches('Write, Edit', 'Edit'), 'a comma list with spaces is exact names too');
    assert.ok(matches('Edit.*', 'NotebookEdit'), 'a regex is unanchored, as the docs say');
    assert.ok(matches('nothing-like-it', 'any prompt', 'UserPromptSubmit'), 'an event with no matcher support ignores the field');
    assert.ok(matches('api-key', 'old-api-key', 'FileChanged'), 'on FileChanged a - keeps the matcher a regex, unanchored');
    assert.ok(!matches('api-key', 'old-api-key', 'PreToolUse'), 'elsewhere a - is part of an exact name');
    assert.ok(matches('rate_limit|overloaded', 'overloaded', 'StopFailure') && !matches('rate_limit|overloaded', 'overloaded_x', 'StopFailure'), 'a | list on StopFailure is exact names');
});

test('a fresh install: rules, listings and seats land at their load points, each with its owner', () =>
{
    const fx = install({
        project: {
            '.claude/rules/alfred-git.md': '---\ndescription: git\n---\n<!-- maintainer note -->\nCommit only on the user\'s word.\n',
            '.claude/rules/ts-conventions.md': '---\npaths:\n  - "**/*.ts"\n---\nLoad `house-skill` before editing.\n',
            '.claude/rules/alfred-agent-awareness.md': 'The capabilities map.\n',
            '.claude/rules/my-own.md': 'A rule the project wrote.\n',
            '.claude/skills/house-skill/SKILL.md': skill('house-skill', 'Use when testing the map.'),
            '.claude/skills/manual-skill/SKILL.md': skill('manual-skill', 'Use when typed.', 'disable-model-invocation: true\n'),
            '.claude/AGENTS.md': '# Project\n\nThe build is npm run build.\n',
        },
        plugins: {
            'alfred-code@envoydev': {
                files: { 'agents/reviewer.md': agent('reviewer', 'Use when reviewing.'), 'agents/off.md': agent('off', 'Use never.'), 'skills/core/SKILL.md': skill('core', 'Use when routing.') },
                entry: { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.js"', timeout: 5 }] }] } },
            },
        },
    });
    const settingsFile = path.join(fx.proj, '.claude', 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    settings.permissions = { deny: ['Agent(alfred-code:off)'] };
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
    const s = fx.run();

    const start = rowsAt(s, 'session-start');
    const rule = found(start.find((r) => r.source === '.claude/rules/alfred-git.md'));
    assert.equal(rule.owner, 'house');
    assert.equal(rule.chars, "Commit only on the user's word.".length, 'frontmatter and HTML comments are not sent');
    assert.equal(found(start.find((r) => r.source.endsWith('alfred-agent-awareness.md'))).owner, 'generated');
    assert.equal(found(start.find((r) => r.source.endsWith('my-own.md'))).owner, 'project');
    assert.equal(found(start.find((r) => r.source === '.claude/AGENTS.md')).owner, 'generated', 'the stack seeds AGENTS.md');
    const scoped = rowsAt(s, 'path-scoped');
    assert.equal(scoped.length, 1);
    assert.match(nth(scoped, 0).note, /paths \*\*\/\*\.ts - names house-skill/);
    assert.ok(!start.some((r) => r.source.endsWith('ts-conventions.md')), 'a path-scoped rule is not sent at session start');

    const listing = start.filter((r) => r.listing === 'skill');
    assert.deepEqual(listing.map((r) => r.note.replace(/^skill listing /, '')).sort(), ['alfred-code:core', 'house-skill']);
    assert.equal(s.totals.skillListing.manualOnly, 1, 'a manual-only skill is left out of the listing and counted');
    const seats = start.filter((r) => r.listing === 'agent');
    assert.deepEqual(seats.map((r) => r.source), ['alfred-code:reviewer'], 'a denied seat leaves the listing');
    assert.equal(nth(seats, 0).chars, 'alfred-code:reviewer'.length + 'Use when reviewing.'.length + ' (Tools: Read, Grep)'.length);
    assert.equal(s.totals.agentListing.denied, 1);
    const tool = rowsAt(s, 'per-tool');
    assert.equal(tool.length, 1);
    assert.match(nth(tool, 0).note, /PreToolUse Bash - may deny, timeout 5/);
    assert.ok(s.notMeasured.some((n) => /not run/.test(n)), 'without --run-hooks the hook output is named as not measured');
    assert.deepEqual(s.writes, { project: [], stray: [] }, 'a static run writes nothing');
});

test("the user's own hook and MCP server stay the project's; a shared event and a shared endpoint are flagged", () =>
{
    const server = { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js'] };
    const fx = install({
        project: { '.claude/settings.json': { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node my-hook.js' }] }] } } },
        plugins: { 'alfred-code@envoydev': { entry: { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard.js' }] }] }, mcpServers: { nav: server } } } },
    });
    const cache = path.join(fx.acct, 'plugins', 'cache', 'envoydev', 'alfred-code', '1.0.0');
    write(fx.proj, { '.mcp.json': { mcpServers: { 'my-nav': { command: 'node', args: [`${cache}/server.js`] } } } });
    const s = fx.run();
    const mine = found(rowsAt(s, 'per-tool').find((r) => r.source === 'my-hook.js'));
    assert.equal(mine.owner, 'project');
    assert.match(mine.note, /timeout default/, 'an untimed hook is named as running on the default');
    const shared = flagsOf(s, 'shared-event');
    assert.equal(shared.length, 1);
    assert.match(nth(shared, 0).detail, /^PreToolUse Bash: wired by house, project/, 'only the tool both matchers take is shared');
    const ep = flagsOf(s, 'mcp-endpoint');
    assert.equal(ep.length, 1);
    assert.match(nth(ep, 0).detail, /my-nav \(project \(\.mcp\.json\)\) and nav \(plugin alfred-code@envoydev\)/);
    assert.ok(!nth(ep, 0).detail.includes(fx.acct), 'no machine path in a flag');
    assert.match(nth(ep, 0).detail, /~config\/plugins\/cache/);
});

test('a plugin that lists its commands folder: a command one folder down is on the surface', () =>
{
    const command = (description: string): string => `---\ndescription: ${description}\n---\n\nDo it.\n`;
    const fx = install({
        plugins: {
            'alfred-code@envoydev': {
                files: { 'commands/a.md': command('Use when testing a.'), 'commands/mode/b.md': command('Use when testing b.'), 'commands/mode/deeper/c.md': command('Too deep.') },
                entry: { commands: ['./commands/'] },
            },
        },
    });
    const listing = rowsAt(fx.run(), 'session-start').filter((r) => r.listing === 'skill').map((r) => r.note.replace(/^skill listing /, '')).sort();
    assert.deepEqual(listing, ['alfred-code:a', 'alfred-code:mode:b'], 'a sub-folder is one more segment of the name; two levels down is no command');
});

test('an empty project maps to no rows and exits 0', () =>
{
    const fx = install();
    fs.rmSync(path.join(fx.proj, '.claude'), { recursive: true, force: true });
    const s = fx.run();
    assert.equal(s.rows.length, 0);
    assert.equal(s.flags.length, 0);
    assert.equal(quiet(() => main([fx.proj, '--config-dir', fx.acct, '--json'])), 0);
});

test('malformed settings JSON is flagged unreadable and read as empty, never a crash', () =>
{
    const fx = install({ project: { '.claude/settings.json': '{ "enabledPlugins": ' } });
    write(fx.proj, { '.mcp.json': 'not json' });
    const s = fx.run();
    const bad = flagsOf(s, 'unreadable');
    assert.equal(bad.length, 2);
    assert.match(nth(bad, 0).detail, /project settings \(\.claude\/settings\.json\) is not valid JSON/);
    assert.match(nth(bad, 1).detail, /\.mcp\.json is not valid JSON/);
});

test('an enabled plugin missing from the cache is a dangling row of its own', () =>
{
    const fx = install({ enabled: { 'ghost@envoydev': true } });
    assert.match(nth(flagsOf(fx.run(), 'dangling'), 0).detail, /ghost@envoydev is enabled \(project\) but not in the plugin cache/);
});

test('a registry row whose spec names no marketplace maps as a plugin of none, never a crash', () =>
{
    const fx = install();
    const cache = path.join(fx.acct, 'plugins', 'cache', 'loose', '1.0.0');
    write(cache, { 'skills/loose/SKILL.md': skill('loose', 'Use when loose.') });
    write(fx.acct, { 'plugins/installed_plugins.json': { version: 2, plugins: { loose: [{ scope: 'project', projectPath: fx.proj, installPath: cache, version: '1.0.0' }] } } });
    write(fx.proj, { '.claude/settings.json': { enabledPlugins: { loose: true } } });
    const s = fx.run({ withUser: true });
    assert.ok(rowsAt(s, 'session-start').some((r) => r.listing === 'skill' && /loose:loose$/.test(r.note)), 'its skill is listed');
});

test("a seat granted a server the install does not run is a dangling cite; a hidden plugin's server is not", () =>
{
    const server = { command: 'node', args: ['server.js'] };
    const fx = install({
        account: { 'settings.json': { enabledPlugins: { 'theirs@elsewhere': true } } },
        plugins: {
            'alfred-code@envoydev': { files: {
                'agents/gatherer.md': agent('gatherer', 'Use when gathering.', 'Read, mcp__plugin_nav_nav, mcp__plugin_nav_nav__find_symbol, mcp__plugin_chrome-control_chrome-control, mcp__plugin_theirs_srv'),   // mcp-fixture: the suite's own servers, none is called
                'agents/plain.md': agent('plain', 'Use when reading.'),
            } },
            'nav@envoydev': { entry: { mcpServers: { nav: server } } },
            'theirs@elsewhere': { scope: 'user', entry: { mcpServers: { srv: server } } },
        },
    });
    const dangling = flagsOf(fx.run(), 'dangling');
    assert.equal(dangling.length, 1, 'one flag per seat, and none for a seat whose grants all resolve');
    assert.equal(nth(dangling, 0).detail, 'seat alfred-code:gatherer is granted mcp__plugin_chrome-control_chrome-control - no such server in this install'); // mcp-fixture
});

test('--run-hooks captures each injection at its load point; a turn is one prompt, not the samples summed', () =>
{
    const fx = install({
        plugins: {
            'alfred-code@envoydev': {
                files: { 'hooks/start.js': hookScript('The memory tag is project:x.'), 'hooks/turn.js': hookScript('Keep answers short.') },
                entry: { hooks: {
                    SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/start.js"', timeout: 10 }] }],
                    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/turn.js"', timeout: 10 }] }],
                    Stop: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/turn.js"' }] }],
                } },
            },
        },
    });
    const s = fx.run({ runHooks: true });
    const start = found(rowsAt(s, 'session-start').find((r) => r.source === 'start.js'));
    assert.equal(start.chars, 'The memory tag is project:x.'.length);
    assert.match(start.note, /SessionStart:startup - exit 0/);
    assert.equal(rowsAt(s, 'compaction').filter((r) => r.source === 'start.js').length, 0, "a 'startup' matcher does not run after compaction");
    assert.equal(rowsAt(s, 'per-turn').length, 2, 'one row per sample prompt');
    assert.equal(s.totals.perLoadPoint['per-turn'], 'Keep answers short.'.length);
    assert.match(nth(rowsAt(s, 'stop'), 0).note, /Stop - may block the stop/, 'a Stop hook is listed, never run');
    assert.deepEqual(s.writes.stray, []);
});

test('--run-hooks runs an exec-form hook the way Claude Code does: its command spawned with the args, no shell', () =>
{
    // build-marketplace.mts launches every core hook as command node, args [script] (2026-11-05). A path with a space
    // and a quote stays one argument: no shell reads it.
    const fx = install({
        plugins: { 'alfred-code@envoydev': {
            files: { "hooks/it's here/start.js": hookScript('Exec form ran.') },
            entry: { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node', args: ["${CLAUDE_PLUGIN_ROOT}/hooks/it's here/start.js"], timeout: 10 }] }] } },
        } },
    });
    const s = fx.run({ runHooks: true });
    const start = rowsAt(s, 'session-start').find((r) => r.source === 'start.js');
    assert.ok(start, 'the script is named from args');
    assert.equal(start.chars, 'Exec form ran.'.length);
    assert.match(start.note, /SessionStart:startup - exit 0/);
    assert.deepEqual(s.writes.stray, []);
});

test('a hook past its timeout is flagged, never waited out', () =>
{
    const fx = install({
        plugins: { 'alfred-code@envoydev': {
            files: { 'hooks/slow.js': 'setTimeout(() => {}, 5000);\n' },
            entry: { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/slow.js"', timeout: 1 }] }] } },
        } },
    });
    const started = Date.now();
    const s = fx.run({ runHooks: true });
    assert.ok(Date.now() - started < 4500, 'the probe stops at the hook timeout');
    assert.match(nth(flagsOf(s, 'hook-timeout'), 0).detail, /slow\.js on SessionStart:startup ran past 1s/);
});

test('a hook that writes outside the project fails the run; one that writes inside is listed', () =>
{
    const fx = install({
        plugins: { 'alfred-code@envoydev': {
            files: { 'hooks/leak.js': hookScript('', `require('fs').writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/leak.txt', 'x');require('fs').mkdirSync('.alfred/docs',{recursive:true});require('fs').writeFileSync('.alfred/docs/ledger.jsonl','x');`) },
            entry: { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/leak.js"', timeout: 10 }] }] } },
        } },
    });
    const s = fx.run({ runHooks: true, configDir: fx.acct });
    assert.deepEqual(s.writes.project, [path.join('.alfred', 'docs', 'ledger.jsonl')]);
    assert.equal(s.writes.stray.length, 1);
    assert.match(nth(flagsOf(s, 'stray-write'), 0).detail, /~config\/leak\.txt/);
    fs.rmSync(path.join(fx.acct, 'leak.txt'));
    assert.equal(quiet(() => main([fx.proj, '--config-dir', fx.acct, '--run-hooks'])), 1);
});

test('--with-user shows the user memory, skills and plugins; without it they are only counted', () =>
{
    const fx = install({
        account: { 'CLAUDE.md': 'My own global note.\n', 'skills/mine/SKILL.md': skill('mine', 'Use when it is mine.'), 'settings.json': { enabledPlugins: { 'theirs@elsewhere': true } } },
        plugins: { 'theirs@elsewhere': { scope: 'user', files: { 'skills/x/SKILL.md': skill('x', 'Use when x.') } } },
    });
    const off = fx.run();
    assert.ok(!off.rows.some((r) => r.owner === 'user'));
    assert.ok(off.notMeasured.some((n) => /1 plugin\(s\) enabled outside the stack/.test(n)));
    const on = fx.run({ withUser: true });
    const user = on.rows.filter((r) => r.owner === 'user').map((r) => r.source).sort();
    assert.deepEqual(user, ['theirs:skills/x/SKILL.md', '~config/CLAUDE.md', '~config/skills/mine/SKILL.md']);
});

test('a project seat held as a folder <name>/<name>.md is listed beside a flat one; the folder wins over a flat file of its name', () =>
{
    const fx = install({ project: {
        '.claude/agents/folded/folded.md': agent('folded', 'Use when folded.'),
        '.claude/agents/flat.md': agent('flat', 'Use when flat.'),
        '.claude/agents/both.md': agent('both', 'Use when the flat file is read.'),
        '.claude/agents/both/both.md': agent('both', 'Use when the folder is read.'),
    } });
    const rows = fx.run().rows.filter((r) => r.listing === 'agent' && r.owner === 'project');
    assert.deepEqual(rows.map((r) => r.source).sort(), ['both', 'flat', 'folded']);
    const chars = (name: string): number => found(rows.find((r) => r.source === name)).chars;
    assert.strictEqual(chars('both') - chars('flat'), 'Use when the folder is read.'.length - 'Use when flat.'.length, 'one listing, from the folder');
});

test('the listing budget: at, one under and one over', () =>
{
    // window 1000 tokens x 0.01 x 4 chars = 40; an entry costs its listed name plus its description.
    const at = (descLength: number): Surface => install({ project: { '.claude/skills/ab/SKILL.md': skill('ab', 'x'.repeat(descLength)) } }).run({ window: 1000, listingFraction: 0.01 });
    const exact = at(38);
    assert.equal(exact.totals.skillListing.chars, 40);
    assert.equal(exact.totals.skillListing.status, 'at');
    assert.equal(flagsOf(exact, 'listing-budget').length, 0);
    assert.equal(at(37).totals.skillListing.status, 'within');
    const over = at(39);
    assert.equal(over.totals.skillListing.status, 'over');
    assert.match(nth(flagsOf(over, 'listing-budget'), 0).detail, /41 chars is over the 40 budget/);
    assert.ok(exact.notMeasured.some((n) => /bundled skills share the 40-char listing budget and are not counted - 'at' is the stack's/.test(n)),
        "the harness's own skills are named as outside the count");
    const none = install().run({ window: 1000 });
    assert.equal(none.totals.skillListing.status, 'not computed', 'no fraction, no figure');
    assert.ok(!none.notMeasured.some((n) => /bundled skills/.test(n)), 'no budget, no line about it');
});

test('a long description is counted at the listing truncation, not its length', () =>
{
    const s = install({ project: { '.claude/skills/ab/SKILL.md': skill('ab', 'x'.repeat(2000)) } }).run();
    assert.equal(s.totals.skillListing.chars, 1536 + 2);
});

test('an injection that repeats a rule is flagged as paid twice', () =>
{
    const sentence = 'Never commit a change unless the user has named the commit in this turn.';
    const fx = install({
        project: { '.claude/rules/alfred-git.md': `${sentence}\n` },
        plugins: { 'alfred-code@envoydev': {
            files: { 'hooks/echo.js': hookScript(sentence) },
            entry: { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/echo.js"', timeout: 10 }] }] } },
        } },
    });
    const s = fx.run({ runHooks: true });
    const overlap = flagsOf(s, 'injection-overlap');
    assert.equal(overlap.length, 1);
    assert.ok(nth(overlap, 0).detail.includes('hook:house:echo.js:SessionStart') && nth(overlap, 0).detail.includes('rule:.claude/rules/alfred-git.md'), nth(overlap, 0).detail);
});

test('the rule loader\'s store rules count once with its hook run, and are no overlap with the text that sent them', () =>
{
    const sentence = 'Never print a credential value or a token in any reply, log or commit message.';
    const fx = install({
        project: { '.git/HEAD': 'x', '.claude/alfred-code.stamp': 'source: test\n', '.alfred/stack/rules/alfred-security.md': `${sentence}\n` },
        plugins: { 'alfred-code@envoydev': {
            files: { 'hooks/rules-session.js': hookScript(sentence) },
            entry: { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/rules-session.js"', timeout: 10 }] }] } },
        } },
    });
    const s = fx.run({ runHooks: true });
    assert.equal(flagsOf(s, 'injection-overlap').length, 0, JSON.stringify(flagsOf(s, 'injection-overlap')));
    const store = rowsAt(s, 'session-start').find((r) => r.source === '.alfred/stack/rules/alfred-security.md');
    assert.ok(store && store.counted === false && /sent by rules-session\.js/.test(store.note), `the store row stays, uncounted: ${JSON.stringify(store)}`);
    assert.equal(rowsAt(s, 'session-start').filter((r) => r.source === 'rules-session.js').reduce((n, r) => n + r.chars, 0), sentence.length);
    assert.equal(s.totals.sessionStartByOwner.project, undefined, 'the store rule adds nothing beside the hook that sent it');
    const floor = rowsAt(fx.run(), 'session-start').find((r) => r.source === '.alfred/stack/rules/alfred-security.md');
    assert.ok(floor && floor.counted === undefined && floor.chars === sentence.length, 'without the hooks run, the store rule is the floor\'s');
});

test('a bare name beside a namespaced one shadows it; two namespaces sharing a name only overlap', () =>
{
    const fx = install({
        project: { '.claude/skills/setup/SKILL.md': skill('setup', 'Use when setting up mine.') },
        plugins: {
            'alfred-code@envoydev': { files: { 'commands/setup.md': '---\ndescription: Set up the stack.\n---\nGo.\n' } },
            'claude-hud@claude-hud': { files: { 'commands/setup.md': '---\ndescription: Set up the HUD.\n---\nGo.\n' } },
        },
    });
    const s = fx.run();
    assert.equal(flagsOf(s, 'name-shadow').length, 1, 'the project skill shadows');
    assert.equal(found(s.rows.find((r) => r.note === 'skill listing claude-hud:setup')).owner, 'plugin:claude-hud', 'a plugin the stack installs is its own owner');
    const two = install({ plugins: {
        'alfred-code@envoydev': { files: { 'commands/setup.md': '---\ndescription: a\n---\n' } },
        'claude-hud@claude-hud': { files: { 'commands/setup.md': '---\ndescription: b\n---\n' } },
    } }).run();
    assert.equal(flagsOf(two, 'name-overlap').length, 1);
    assert.equal(flagsOf(two, 'name-shadow').length, 0);
});

test('an @import in a memory file is followed; a bare @word is not an import', () =>
{
    const fx = install({ project: { 'CLAUDE.md': '# Top\n\n@docs/run-book.md\n@Stop is an event name.\n', 'docs/run-book.md': 'Run npm test.\n', '.claude/AGENTS.md': 'ignored beside a CLAUDE.md\n' } });
    const start = rowsAt(fx.run(), 'session-start');
    assert.deepEqual(start.map((r) => r.source), ['CLAUDE.md', 'docs/run-book.md'], 'a path prints with forward slashes on every OS');
    assert.match(nth(start, 1).note, /imported by CLAUDE\.md/);
});

test('imports: four hops deep, never from a code span or a fenced block', () =>
{
    const fx = install({ project: {
        'CLAUDE.md': '# Top\n\nSee `@not/imported.md` here.\n\n```text\n@also/not.md\n```\n\n@h1.md\n',
        'h1.md': '@h2.md\n', 'h2.md': '@h3.md\n', 'h3.md': '@h4.md\n', 'h4.md': '@h5.md\n', 'h5.md': 'too deep\n',
    } });
    assert.deepEqual(rowsAt(fx.run(), 'session-start').map((r) => r.source), ['CLAUDE.md', 'h1.md', 'h2.md', 'h3.md', 'h4.md']);
});

test('a CLAUDE.md above the project still loads, and it keeps AGENTS.md out', () =>
{
    const fx = install({ project: { '.claude/AGENTS.md': 'the seeded instructions\n' } });
    fs.writeFileSync(path.join(fx.root, 'CLAUDE.md'), 'a parent note\n');
    const sources = rowsAt(fx.run(), 'session-start').map((r) => r.source);
    assert.deepEqual(sources, ['../CLAUDE.md']);
});

test('the entry started by path prints the map as JSON and exits 0', () =>
{
    const fx = install();
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'session-surface.js'), fx.proj, '--config-dir', fx.acct, '--json'], { encoding: 'utf8', env: { ...process.env, HOME: fx.root } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).project, 'project');
});

test('usage: no project is exit 2, a missing directory exit 1', () =>
{
    assert.equal(quiet(() => main([])), 2);
    assert.equal(quiet(() => main([path.join(os.tmpdir(), 'no-such-project-surface')])), 1);
});

// Run C item 4 (Task 12 ruling 87): CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins root - the registry, the
// marketplace list and cache/ - so a plugin installed under it is read there, never a dangling row.
test('a plugin under a moved plugins root (CLAUDE_CODE_PLUGIN_CACHE_DIR) is read from there', () =>
{
    const fx = install({ plugins: { 'alfred-code@envoydev': { files: { 'skills/core/SKILL.md': skill('core', 'Use when moved.') } } } });
    const moved = path.join(fx.root, 'moved-plugins');
    fs.renameSync(path.join(fx.acct, 'plugins'), moved);
    const reg = path.join(moved, 'installed_plugins.json');
    const j = JSON.parse(fs.readFileSync(reg, 'utf8'));
    for (const rows of Object.values<{ installPath: string }[]>(j.plugins)) for (const r of rows) r.installPath = r.installPath.replace(path.join(fx.acct, 'plugins'), moved);
    fs.writeFileSync(reg, JSON.stringify(j));
    const s = fx.run({ env: { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: moved } });
    assert.deepEqual(flagsOf(s, 'dangling'), [], 'no dangling row');
    assert.ok(rowsAt(s, 'session-start').some((r) => r.listing === 'skill' && /alfred-code:core$/.test(r.note)), 'the moved plugin\'s skill is listed');
    const unmoved = fx.run({ env: { ...process.env, CLAUDE_CODE_PLUGIN_CACHE_DIR: '' } });
    assert.match(nth(flagsOf(unmoved, 'dangling'), 0).detail, /alfred-code@envoydev is enabled \(project\) but not in the plugin cache/, 'unset, the config dir\'s plugins/ is read');
});
test('4c surface: a store rule is named from the project as given when the loader spells its real path another way', { skip: process.platform === 'win32' && 'a link needs privilege here' }, () =>
{
    // The Windows gate's temp folder: the native real path expands an 8.3 name the given root keeps. A link stands in.
    const fx = install({ project: { '.git/HEAD': 'x', '.claude/alfred-code.stamp': 'source: test\n', '.alfred/stack/rules/alfred-security.md': 'Never print a credential.\n' } });
    const other = path.join(fx.root, 'long-name');
    fs.symlinkSync(fx.proj, other, 'dir');
    const realpath = fs.realpathSync as { native: typeof fs.realpathSync.native };
    const native = realpath.native;
    realpath.native = ((...args: Parameters<typeof native>) => { const r = String(native(...args)); return r.startsWith(fx.proj) ? other + r.slice(fx.proj.length) : r; }) as typeof native;
    let rows: Row[];
    try { rows = rowsAt(fx.run(), 'session-start'); }
    finally { realpath.native = native; }
    assert.ok(rows.some((r) => r.source === '.alfred/stack/rules/alfred-security.md'), JSON.stringify(rows.map((r) => r.source)));
});
test('4c surface: the status floor counts the rules the loader sends, a root\'s included, and a native rule once', () =>
{
    const fx = install({
        project: {
            '.git/HEAD': 'x',
            '.claude/alfred-code.stamp': 'source: test\n',
            '.claude/rules/alfred-git.md': 'The native copy wins.\n',
            '.alfred/stack/rules/alfred-git.md': 'The store copy never arrives.\n',
            '.alfred/stack/rules/alfred-security.md': '---\ndescription: s\n---\nNever print a credential.\n',
            '.alfred/stack/rules/ts-conventions.md': '---\npaths:\n  - "**/*.ts"\n---\nTypes first.\n',
        },
    });
    const start = rowsAt(fx.run(), 'session-start');
    assert.equal(start.filter((r) => /alfred-git\.md$/.test(r.source)).length, 1, 'a native rule is counted once');
    assert.ok(start.some((r) => r.source === '.claude/rules/alfred-git.md'), 'the native copy is the one counted');
    const store = start.find((r) => r.source === '.alfred/stack/rules/alfred-security.md');
    assert.ok(store, `a store rule is a session-start row: ${JSON.stringify(start.map((r) => r.source))}`);
    assert.equal(store.owner, 'project', 'owned by the inventory, which lists no alfred-security here');
    assert.equal(store.chars, 'Never print a credential.'.length);
    assert.equal(found(rowsAt(fx.run(), 'path-scoped').find((r) => /ts-conventions/.test(r.source))).owner, 'house', 'a listed rule is the house\'s');
    assert.ok(rowsAt(fx.run(), 'path-scoped').some((r) => r.source === '.alfred/stack/rules/ts-conventions.md'), 'a scoped store rule');

    const root = fx.proj;
    write(root, { '.alfred/workspace.json': JSON.stringify({ parent: 'root', children: ['api'] }) });
    write(path.join(root, 'api'), { '.git/HEAD': 'x', '.claude/alfred-code.stamp': 'source: test\n', '.alfred/workspace.json': JSON.stringify({ parent: '..' }) });
    const child = surface(path.join(root, 'api'), { configDir: fx.acct, inventory: INVENTORY, home: fx.root });
    const rows = rowsAt(child, 'session-start').map((r) => r.source);   // posix on every OS
    assert.ok(rows.includes('../.alfred/stack/rules/alfred-security.md'), `a root's store rule counts in a joined child: ${JSON.stringify(rows)}`);
});

// ---- stage 5: the members a session entered, from the rule loader's markers ---------------------------------------------
const K1 = 'a1b2c3d4e5f6';
function markers(proj: string, list: [string, string][]): void
{
    const dir = path.join(proj, '.alfred', 'state', 'sessions');
    fs.mkdirSync(dir, { recursive: true });
    list.forEach(([name, text], i) =>
    {
        const f = path.join(dir, name);
        fs.writeFileSync(f, text);
        const t = new Date(Date.now() - (list.length - i) * 60000);
        fs.utimesSync(f, t, t);
    });
}
const X = 'api/.alfred/stack/rules/x.md';
const BASE_MARKS: [string, string][] = [[`rules-s0-main-m-${K1}-1`, '/ api 100 s0 main\n#head\n'], [`rules-s1-main-m-${K1}-1`, '/ api 4200 s1 main\n#head\nown\n'],
    [`rules-s1-main-m-${K1}-2`, `/ api 900 s1 main\n/ not sent: ${X}\nb\n`]];

test('surface: the members a session entered are listed from its markers', () =>
{
    const fx = install();
    markers(fx.proj, BASE_MARKS);
    const s = fx.run();
    assert.deepStrictEqual(s.members, [{ member: 'api', actor: 'main', parts: 2, chars: 5100, unsent: [X] }]);
    const text = (require('../scripts/session-surface.js') as typeof import('../scripts/session-surface.js')).render(s);
    assert.ok(text.includes('MEMBERS ENTERED\n  api  main  2 part(s), 5100 chars'), text);
    assert.ok(text.includes(`  api  main  not sent - past part 5: ${X}`));
});

test('surface: one member entered by the session and by an agent is two rows, nothing summed', () =>
{
    const fx = install();
    markers(fx.proj, [[`rules-s1-a1-m-${K1}-1`, '/ api 4200 s1 a1\n#head\n'], ...BASE_MARKS]);
    assert.deepStrictEqual(fx.run().members.map((m) => [m.member, m.actor, m.parts, m.chars]), [['api', 'main', 2, 5100], ['api', 'a1', 1, 4200]]);
});

test('surface: a session id and an actor holding dashes are read from line 1', () =>
{
    const fx = install();
    markers(fx.proj, [[`rules-a-b-c-main-m-${K1}-1`, '/ web 50 a-b-c main\n#head\n'], [`rules-a-b-c-d-m-${K1}-1`, '/ my api 300 a-b c-d\n#head\n']]);
    assert.deepStrictEqual(fx.run().members, [{ member: 'my api', actor: 'c-d', parts: 1, chars: 300, unsent: [] }]);
});

test('surface: no marker, an unreadable marker and a marker with no first line give no row and no throw', () =>
{
    const fx = install();
    assert.deepStrictEqual(fx.run().members, []);
    markers(fx.proj, [[`rules-s1-main-m-${K1}-1`, ''], [`rules-s1-main-m-${K1}-2`, '/ api 4200\n']]);
    fs.mkdirSync(path.join(fx.proj, '.alfred', 'state', 'sessions', `rules-s1-main-m-${K1}-3`));
    assert.deepStrictEqual(fx.run().members, []);
});
