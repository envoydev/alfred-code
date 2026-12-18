// tools-order suite, part 'navigation' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { DOC_REL, sandbox, server, NAV_ENTRY, SERENA_ONLY, NO_PLUGINS, type Sandbox } from './tools-order-fixture.mts';

// Task 11 of the no-MCP plan (2026-10-24): the stack ships no server, so a known type absent from the machine is the
// normal state. A DEFAULT rank the actor cannot reach is left out silently - the line named two or three servers the user
// never had at every main and seat start; a rank the user's doc chose is still named when it cannot be served.
test('no server registered: the defaults name no absent server, at the main start and a stack seat\'s', () =>
{
    const s = sandbox();
    try
    {
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
        const seat = { frontmatter: fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'agents', 'aspnet-verifier.md'), 'utf8') };
        for (const text of [s.line(), s.line({ seat })])
        {
            assert.ok(text.includes(': LSP > Grep.'), text);
            assert.ok(text.includes('- documentation (check a library\'s API or version before using it): WebFetch.'), text);
            assert.ok(!text.includes('Skipped here'), text);
            assert.ok(!/serena|context7|memory-service/.test(text), text);
        }
        s.doc([...NAV_ENTRY.slice(0, 3), '- Order: serena find_symbol > LSP > Grep']);
        assert.ok(s.line().includes('Skipped here: serena (not on this machine).'), 'a rank the user chose is still named');
    }
    finally { s.done(); }
});
// The final review of 2026-10-24 (B2): LSP and WebFetch are deferred tools in Claude Code (2.1.310 lists both behind
// ToolSearch), and the navigation rule points at the order's select line - a default line without one left the rule text
// and no way to load the tool.
test('a deferred built-in rank carries its own load clause at the main start; a seat whose tools grant it is not told to load it', () =>
{
    const s = sandbox();
    try
    {
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
        const main = s.line();
        assert.ok(main.includes(': LSP > Grep. Load: ToolSearch select:LSP\n'), main);
        assert.ok(main.includes(': WebFetch. Load: ToolSearch select:WebFetch'), main);
        const seat = s.line({ seat: { frontmatter: fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'agents', 'aspnet-verifier.md'), 'utf8') } });
        assert.ok(seat.includes(': LSP > Grep.'), seat);
        assert.ok(!seat.includes('Load:') && !seat.includes('Call them directly'), seat);
    }
    finally { s.done(); }
});
test('the record\'s servers under their original names: the main session ranks them by type; a seat holding the navigation grants ranks serena first, and is told of no other server', () =>
{
    const s = sandbox();
    try
    {
        const record = JSON.parse(fs.readFileSync(new URL('../stack/mcp/original-mcps.json', import.meta.url), 'utf8')).mcpServers;
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: record.serena, context7: record.context7 } });
        const main = s.line();
        assert.ok(main.includes(`: serena find_symbol, find_referencing_symbols, get_symbols_overview > LSP > Grep. Load: ToolSearch select:${'mcp__serena__'}find_symbol,`), main); // mcp-fixture
        assert.ok(main.includes(`: context7 resolve-library-id, query-docs > WebFetch. Load: ToolSearch select:${'mcp__context7__'}resolve-library-id,`), main); // mcp-fixture
        assert.ok(!main.includes('Skipped here'), main);
        const seat = s.line({ seat: { frontmatter: fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'agents', 'aspnet-verifier.md'), 'utf8') } });
        assert.ok(seat.includes(': serena find_symbol, find_referencing_symbols, get_symbols_overview > LSP > Grep.') && !/context7|Skipped here|Load:/.test(seat), seat);
    }
    finally { s.done(); }
});
// The 2026-12-10 lift: a shipped seat's `tools:` line carries serena's three navigation tools as exact names. Where the
// user registered serena under its own name the seat ranks it first; where none is registered the grant is a no-op.
test('a shipped seat with the serena grants ranks serena first where serena is registered, and falls back to LSP > Grep where it is not', () =>
{
    const s = sandbox();
    try
    {
        const record = JSON.parse(fs.readFileSync(new URL('../stack/mcp/original-mcps.json', import.meta.url), 'utf8')).mcpServers;
        const frontmatter = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'agents', 'aspnet-verifier.md'), 'utf8');
        s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
        assert.ok(s.line({ seat: { frontmatter } }).includes(': LSP > Grep.'), 'no serena registered: the grant names nothing');
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: record.serena } });
        const seat = s.line({ seat: { frontmatter } });
        assert.ok(seat.includes(': serena find_symbol, find_referencing_symbols, get_symbols_overview > LSP > Grep.'), seat);
        assert.ok(!seat.includes('Load:') && seat.endsWith('\nCall them directly - your tools grant them.'), `a granted tool is called directly\n${seat}`);
        const edit = frontmatter.replace(/^tools:.*$/m, 'tools: LSP, Read, Grep');
        assert.ok(s.line({ seat: { frontmatter: edit } }).includes(': LSP > Grep.'), 'a seat without the grants is not told of serena');
    }
    finally { s.done(); }
});
const FILL_NAV = 'Filled in: navigation - your ranks reach nothing here, so the stack\'s order stands in; fix them with /capture-preferences tools.';
test('a seat whose tools reach none of the user\'s navigation ranks is told the stack\'s order for it', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.doc(SERENA_ONLY);
        const text = s.line({ seat: { frontmatter: '---\ntools: LSP, Read, Grep\n---\n' } });
        assert.ok(text.includes(': LSP > Grep.'), text);
        assert.ok(!text.includes('Skipped here') && !text.includes('Filled in'), text);
    }
    finally { s.done(); }
});
test('the main session is told the stack\'s order stands in when the user\'s navigation ranks reach nothing', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.doc(SERENA_ONLY);
        const main = s.line();
        assert.ok(main.includes(': LSP > Grep. Load: ToolSearch select:LSP\n'), main);
        assert.ok(main.includes('Skipped here: serena (not on this machine)'), main);
        assert.ok(main.split('\n').includes(FILL_NAV), main);
    }
    finally { s.done(); }
});
test('a user\'s navigation entry ranking a server and a built-in: the main session is told both, a seat the built-in', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { serena: JSON.parse(fs.readFileSync(new URL('../stack/mcp/original-mcps.json', import.meta.url), 'utf8')).mcpServers.serena } });
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: serena find_symbol > Grep']);
        const main = s.line();
        assert.ok(main.includes(': serena find_symbol > Grep.'), main);
        const seat = s.line({ seat: { frontmatter: '---\ntools: LSP, Read, Grep\n---\n' } });
        assert.ok(seat.includes(': Grep.') && !seat.includes('Filled in'), seat);
    }
    finally { s.done(); }
});
test('the fill-in holds for every job with stack defaults: documentation', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.doc(['## T2 - Library docs', '<!-- id: t2 -->', '- Job: documentation', '- Order: own:docs fetch_docs']);
        const main = s.line();
        assert.ok(main.includes(': WebFetch.'), main);
        assert.ok(main.includes('own:docs (no inventory entry here)'), main);
        assert.ok(main.includes('Filled in: documentation - '), main);
    }
    finally { s.done(); }
});
test('jobOrder: the ranks one job resolves to, whose they are and whether the stack\'s order stood in', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        assert.deepStrictEqual(tools.jobOrder({ projectRoot: s.root, env: s.env, job: 'navigation' }), { ranks: ['LSP', 'Grep'], own: false, fellBack: false, docRel: null });
        s.doc(SERENA_ONLY);
        assert.deepStrictEqual(tools.jobOrder({ projectRoot: s.root, env: s.env, job: 'navigation' }), { ranks: ['LSP', 'Grep'], own: true, fellBack: true, docRel: DOC_REL });
    }
    finally { s.done(); }
});
// LSP only where a language server covers the project (spec N2): the install-time check's file, read at the start.
const NO_LSP = (s: Sandbox) => s.write(path.join(s.root, '.alfred', 'state', 'lsp-coverage.json'), { version: 1, checked: '2026-10-24', servers: [], covered: [], missing: [] });
test('no language server covers the project: the default navigation order starts at the grep, silently', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        NO_LSP(s);
        const main = s.line();
        assert.ok(main.includes('): Grep.\n'), main);
        assert.ok(!main.includes('Skipped here') && !main.includes('LSP'), main);
    }
    finally { s.done(); }
});
test('a user\'s LSP rank no language server covers is named', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        NO_LSP(s);
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: LSP > Grep']);
        const main = s.line();
        assert.ok(main.includes('Skipped here: LSP (no language server covers this project)'), main);
        assert.ok(main.includes('): Grep.'), main);
        assert.ok(tools.validateRows(s.root, s.env).includes("!! tools: T1 ranks LSP, but no language server covers this project's files - install the language's *-lsp plugin and its server, then /alfred-code:update checks again, or change the rank through /capture-preferences tools"));
    }
    finally { s.done(); }
});
// Final review I3: a check that could not settle (an empty project, a capped walk) keeps LSP in the order.
test('a coverage file that is not settled keeps LSP in the order', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.write(path.join(s.root, '.alfred', 'state', 'lsp-coverage.json'), { version: 1, checked: '2026-10-24', servers: [], covered: [], missing: [], settled: false, why: 'empty' });
        const main = s.line();
        assert.ok(main.includes('LSP > Grep') && !main.includes('Skipped here'), main);
    }
    finally { s.done(); }
});
test('no coverage file, or one with a covering server, keeps LSP as today', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        const before = s.line();
        assert.ok(before.includes(': LSP > Grep. Load: ToolSearch select:LSP\n'), before);
        s.write(path.join(s.root, '.alfred', 'state', 'lsp-coverage.json'), { version: 1, checked: '2026-10-24', servers: [{ plugin: 'typescript-lsp', command: 'typescript-language-server', onPath: true, exts: ['.ts'] }], covered: ['.ts'], missing: [] });
        assert.strictEqual(s.line(), before);
        assert.deepStrictEqual(tools.validateRows(s.root, s.env), []);
    }
    finally { s.done(); }
});
// W3.6 (2026-12-17): a shell grep over code is the grep rank, so a symbol, caller or type question takes a ranked
// navigation tool first however the grep is reached.
test('the navigation rule names a shell grep, git grep and rg over code as the grep rank', () =>
{
    const rule = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', 'alfred-navigation.md'), 'utf8').replace(/\s+/g, ' ');
    assert.ok(rule.includes('A shell grep, git grep or rg over code is the grep rank: a symbol, caller or type question takes a ranked navigation tool first.'), 'the W3.6 sentence');
});
// W3.4 review (2026-12-17): the session-pick default never reaches the step-3 approval ask, and a reused reviewer pick is never 'skip'.
test('step-mechanics: the approval ask is never defaulted and a reused reviewer pick is never skip', () =>
{
    const text = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'task-solve', 'references', 'step-mechanics.md'), 'utf8').replace(/\s+/g, ' ');
    assert.ok(text.includes('The step-3 approval ask is never defaulted: a reused build mode never answers it, the mark stays the mode-fit verdict\'s, and the user still answers.'), 'approval ask');
    assert.ok(text.includes('a reused pick is never `skip`'), 'skip');
    assert.ok(text.includes('the same stop - design mode, reviewer; the stop is'), 'the list names no gate');
    assert.ok(!/design mode, reviewer, gate/.test(text), 'gate is not a defaulted stop');
});
test('design-mode: the session-pick default names no gate and never reaches the approval ask', () =>
{
    const text = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'task-design', 'references', 'design-mode.md'), 'utf8').replace(/\s+/g, ' ');
    assert.ok(text.includes('the same stop - design mode, reviewer; the stop is'), 'the list names no gate');
    assert.ok(!/design mode, reviewer, gate/.test(text), 'gate is not a defaulted stop');
    assert.ok(text.includes('The step-3 approval ask is never defaulted: an earlier pick never answers it, and the user still answers.'), 'approval ask');
});
