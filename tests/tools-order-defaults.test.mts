// tools-order suite, part 'defaults' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { TOOLS, MEMORY_LINE, DOC_REL, sandbox, server, NAV_ENTRY } from './tools-order-fixture.mts';

const NAV = 'mcp__plugin_alfred-navigation_alfred-navigation__'; // mcp-fixture
const JETBRAINS = server('mcp__jetbrains__', 'own:jetbrains', ['find_usages', 'get_symbol_info', 'execute_terminal_command']);
test('no doc: the defaults, each with its load line', () =>
{
    const s = sandbox();
    try
    {
        const text = s.line();
        assert.match(text, /^Tool order - the stack's defaults \(no TOOLS-PREFERENCES\.md\)/);
        assert.ok(text.includes(`- navigation (locate symbols, callers and types before reading or editing code): serena find_symbol, find_referencing_symbols, get_symbols_overview > LSP > Grep. Load: ToolSearch select:${NAV}find_symbol,${NAV}find_referencing_symbols,${NAV}get_symbols_overview`), text);
        assert.ok(text.includes('- documentation (check a library\'s API or version before using it): context7 resolve-library-id, query-docs > WebFetch. Load: ToolSearch select:mcp__plugin_alfred-documentation_alfred-documentation__resolve-library-id,'), text); // mcp-fixture
        assert.ok(text.includes(MEMORY_LINE), text);
        assert.ok(!text.includes('Skipped here'), text);
        assert.ok(text.length <= 1200, `${text.length} chars`);
    }
    finally { s.done(); }
});
test('the suggestion rides only when asked, and never to a seat', () =>
{
    const s = sandbox();
    try
    {
        assert.ok(s.line({ suggest: true }).endsWith('\nThe user can rank their own with /capture-preferences tools.'));
        assert.ok(!s.line({ suggest: false }).includes('/capture-preferences'));
        const other = s.line({ seat: 'other', suggest: true });
        assert.ok(!other.includes('/capture-preferences'), other);
        assert.ok(other.includes(MEMORY_LINE), 'a built-in seat loads its MCP tools as the main session does');
    }
    finally { s.done(); }
});
test('a ranked own server comes first with its own names; the jobs the doc leaves out keep the defaults', () =>
{
    const s = sandbox();
    try
    {
        s.doc(NAV_ENTRY);
        s.inventory(JETBRAINS);
        const text = s.line();
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md \(the stack's defaults for the jobs it leaves out\): /);
        assert.ok(text.includes(`- navigation (locate symbols, callers and types before reading or editing code): own:jetbrains find_usages > serena find_symbol > LSP > Grep. Load: ToolSearch select:mcp__jetbrains__find_usages,${NAV}find_symbol,LSP\n`), text);
        assert.ok(text.includes(MEMORY_LINE), 'the memory default stays');
        assert.ok(text.includes('- documentation ('), 'the documentation default stays');
    }
    finally { s.done(); }
});
test('a doc that ranks every default job states no defaults', () =>
{
    const s = sandbox();
    try
    {
        s.doc([...NAV_ENTRY, '', '## T2 - Docs', '<!-- id: t2 -->', '- Job: documentation', '- Order: WebFetch', '', '## T3 - Memory', '<!-- id: t3 -->', '- Job: memory', '- Order: memory-service memory_search']);
        s.inventory(JETBRAINS);
        const text = s.line();
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md: /);
        assert.ok(text.includes('- documentation (check a library\'s API or version before using it): WebFetch. Load: ToolSearch select:WebFetch\n'), text);
        assert.ok(text.includes('- memory (store and search what this project learned): memory-service memory_search. Load: ToolSearch select:mcp__plugin_alfred-memory_alfred-memory__memory_search'), text); // mcp-fixture
    }
    finally { s.done(); }
});
test('own rank with no inventory entry is skipped and named', () =>
{
    const s = sandbox();
    try
    {
        s.doc(NAV_ENTRY);
        const text = s.line();
        assert.ok(text.includes(': serena find_symbol > LSP > Grep. Load: '), text);
        assert.ok(text.includes('\nSkipped here: own:jetbrains (no inventory entry here).'), text);
    }
    finally { s.done(); }
});
test('a stack seat is told only what its tools grant, with no load clause', () =>
{
    const s = sandbox();
    try
    {
        s.doc(NAV_ENTRY);
        s.inventory(JETBRAINS);
        const fm = '---\nname: x\ntools: mcp__plugin_alfred-navigation_alfred-navigation, LSP, Read, Grep\n---\n'; // mcp-fixture
        const text = s.line({ seat: { frontmatter: fm }, suggest: true });
        assert.ok(!text.includes('ToolSearch'), text);
        assert.ok(!text.includes('/capture-preferences'), text);
        assert.match(text, /- navigation .*: serena find_symbol > LSP > Grep\./);
        assert.ok(text.includes('own:jetbrains (not in your tools)'), text);
        assert.ok(!text.includes('documentation'), 'a job with no reachable rank is left out');
        assert.ok(!text.includes('memory'), text);
        assert.ok(text.endsWith('\nCall them directly - your tools grant them.'), text);
        assert.ok(text.length <= 700, `${text.length} chars`);
    }
    finally { s.done(); }
});
test('a seat with no tools line reaches what the main session does and loads it', () =>
{
    const s = sandbox();
    try
    {
        const text = s.line({ seat: { frontmatter: '---\nname: x\nmodel: sonnet\n---\n' } });
        assert.ok(text.includes(MEMORY_LINE), text);
        assert.ok(!text.includes('Call them directly'), text);
    }
    finally { s.done(); }
});
test('disallowedTools narrows a rank; an emptied default rank is left out silently', () =>
{
    const s = sandbox();
    try
    {
        let fm = `---\ntools: mcp__plugin_alfred-navigation_alfred-navigation, LSP, Grep\ndisallowedTools: ${NAV}find_referencing_symbols\n---\n`; // mcp-fixture
        let text = s.line({ seat: { frontmatter: fm } });
        assert.ok(text.includes(': serena find_symbol, get_symbols_overview > LSP > Grep.'), text);
        fm = `---\ntools: mcp__plugin_alfred-navigation_alfred-navigation, LSP, Grep\ndisallowedTools: ${NAV}find_symbol, ${NAV}find_referencing_symbols, ${NAV}get_symbols_overview, LSP\n---\n`; // mcp-fixture
        text = s.line({ seat: { frontmatter: fm } });
        assert.ok(text.includes(': Grep.'), text);
        assert.ok(!text.includes('Skipped here'), `a default rank the seat's tools do not grant is no news to it\n${text}`);
        fm = `---\ntools:\n  - ${NAV}find_symbol\n  - Grep\n---\n`;
        text = s.line({ seat: { frontmatter: fm } });
        assert.ok(text.includes(': serena find_symbol > Grep.'), `a YAML list grant: ${text}`);
    }
    finally { s.done(); }
});
test('a denied ranked tool is skipped for a seat, kept for the main session', () =>
{
    const s = sandbox();
    try
    {
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: own:jetbrains find_usages > serena find_symbol, find_referencing_symbols > Grep', '',
            '## T4 - Not for agents', '<!-- id: t4 -->', '- Job: deny', '- Deny: own:jetbrains, serena find_symbol', '- Why: the IDE stays with the main session']);
        s.inventory(JETBRAINS);
        const main = s.line();
        assert.ok(main.includes(': own:jetbrains find_usages > serena find_symbol, find_referencing_symbols > Grep.'), main);
        const seat = s.line({ seat: 'other' });
        assert.ok(seat.includes(': serena find_referencing_symbols > Grep.'), seat);
        assert.ok(seat.includes('Skipped here: own:jetbrains (denied to agents).'), seat);
    }
    finally { s.done(); }
});
test('a malformed doc names its problems and never states the defaults', () =>
{
    const s = sandbox();
    try
    {
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: jetbrains find_usages > serena find_symbol > LSP', '',
            '## T2 - Browser', '<!-- id: t2 -->', '- Job: browser', '- Order: chrome x', '',
            '## T3 - Database', '<!-- id: t3 -->', '- Job: database', '',
            '## T5 - Shell', '<!-- id: t5 -->', '- Job: shell', '- Order: own:sh run, > Bash', '',
            '## Untitled', '- Job: other', '- Order: Grep']);
        const text = s.line();
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md: /);
        assert.ok(!text.includes('stack\'s defaults'), text);
        assert.ok(!text.includes('- memory'), 'no default fills a malformed doc');
        assert.ok(text.includes(': serena find_symbol > LSP.'), 'the entries that resolve are stated');
        assert.strictEqual((text.match(/^Doc problem: /gm) || []).length, 3, text);
        assert.ok(text.includes('\nDoc problem: T1: jetbrains is neither a known type nor own:<label>\n'), text);
        assert.ok(text.includes('\n... and 2 more - run tools.js lint'), text);
        const seat = s.line({ seat: 'other' });
        assert.ok(!seat.includes('Doc problem'), 'a seat cannot fix the doc');
    }
    finally { s.done(); }
});
test('a plugin server whose plugin was switched off is not reached; a project registration of a known type is', () =>
{
    const s = sandbox();
    try
    {
        s.write(path.join(s.root, '.claude', 'settings.local.json'), { enabledPlugins: { 'alfred-navigation@envoydev': false, 'alfred-documentation@envoydev': false } });
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { docs: { type: 'http', url: 'https://mcp.context7.com/mcp' } } });
        s.inventory({ ...server('mcp__gone__', 'own:gone', ['a'], { scope: 'project' }), ...server('mcp__plugin_jb_idea__', 'own:idea', ['b'], { scope: 'plugin', plugin: 'jb' }) }); // mcp-fixture
        const main = tools.mainReach({ projectRoot: s.root, env: s.env, inventory: tools.readInventory(s.root) });
        assert.ok(!main.servers.has('serena'));
        assert.strictEqual(main.servers.get('context7')?.prefix, 'mcp__docs__'); // mcp-fixture
        assert.ok(!main.servers.has('own:gone'), 'a project server .mcp.json no longer holds');
        assert.ok(!main.servers.has('own:idea'), 'a plugin server whose plugin is not enabled');
        const text = s.line();
        assert.ok(text.includes(': LSP > Grep.'), text);
        assert.ok(!text.includes('Skipped here'), `an absent default type is the normal state since 2.10.1\n${text}`);
        assert.ok(text.includes('Load: ToolSearch select:mcp__docs__resolve-library-id,mcp__docs__query-docs'), text); // mcp-fixture
    }
    finally { s.done(); }
});
test('a ranked tool the server no longer has is skipped and named', () =>
{
    const s = sandbox();
    try
    {
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: own:jetbrains find_usages, find_old > LSP']);
        s.inventory(JETBRAINS);
        const text = s.line();
        assert.ok(text.includes(': LSP.'), text);
        assert.ok(text.includes('Skipped here: own:jetbrains find_old (gone from mcp__jetbrains__).'), text);
    }
    finally { s.done(); }
});
test('a doc that is a link is never read', { skip: process.platform === 'win32' && 'a symlink needs elevation' }, () =>
{
    const s = sandbox();
    try
    {
        const target = path.join(s.work, 'elsewhere.md');
        fs.writeFileSync(target, ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: Grep', '- Purpose: SECRET'].join('\n'));
        fs.mkdirSync(path.dirname(path.join(s.root, DOC_REL)), { recursive: true });
        fs.symlinkSync(target, path.join(s.root, DOC_REL));
        const text = s.line();
        assert.ok(!text.includes('SECRET'), text);
        assert.match(text, /^Tool order - the stack's defaults/);
    }
    finally { s.done(); }
});
