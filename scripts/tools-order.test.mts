// The order each actor is told at its start: the tools doc's ranks - or the adapter table's defaults - resolved against
// what this machine reaches (the enabled stack plugins, the project's registrations, the inventory) and, for a seat,
// against what its tools grant. A rank that cannot be reached is named once and left out.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { putWorkspace } from './workspace-fixture.mts';

const TOOLS = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js');

// The data root and docs root are read from the process env as the hooks read them; this machine's own must not leak in.
delete process.env.ALFRED_CODE_DATA_PATH;
delete process.env.ALFRED_CODE_DOCS_PATH;
// So is its docs versioning, which the memory-docs plan line reads (memory P3).
delete process.env.ALFRED_CODE_DOCS_VERSIONING;
// And the workspace switch, whose 0 turns off the chain the workspace cases read.
delete process.env.ALFRED_CODE_WORKSPACE;

const NAV = 'mcp__plugin_alfred-navigation_alfred-navigation__'; // mcp-fixture
const MEMORY_LINE = 'ToolSearch select:mcp__plugin_alfred-memory_alfred-memory__memory_store,mcp__plugin_alfred-memory_alfred-memory__memory_search,mcp__plugin_alfred-memory_alfred-memory__memory_list'; // mcp-fixture
const DOC_REL = '.alfred/docs/preferences/TOOLS-PREFERENCES.md';
const STACK = { 'alfred-navigation@envoydev': true, 'alfred-documentation@envoydev': true, 'alfred-memory@envoydev': true };

interface Sandbox
{
    work: string;
    root: string;
    config: string;
    env: NodeJS.ProcessEnv;
    write: (file: string, value: unknown) => void;
    doc: (lines: string[]) => void;
    inventory: (servers: Record<string, unknown>) => void;
    line: (extra?: Record<string, unknown>) => string;
    done: () => void;
}
interface DocsSandbox extends Sandbox
{
    vars: (text: string) => void;
    want: string;
    local: (value: unknown) => void;
    stampRow: (value: unknown) => void;
    defaultPlace: string;
    memory: (dir: string, files: Record<string, string>) => void;
    lines: (memory?: string | null) => string[];
    rows: () => string[];
}
interface DocsWorktree extends DocsSandbox
{
    wt: string;
}

function sandbox(): Sandbox
{
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-order-')));
    const root = path.join(work, 'repo');
    const config = path.join(work, 'config');
    fs.mkdirSync(config, { recursive: true });
    const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
    write(path.join(root, '.claude', 'settings.json'), { enabledPlugins: STACK });
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: config };
    // A session that exported the stack's own keys would steer the memory mode and the data root (fix-pass review).
    delete env.ALFRED_CODE_MEMORY;
    delete env.ALFRED_CODE_DATA_PATH;
    const s: Sandbox = {
        work, root, config, env, write,
        doc: (lines: string[]) => write(path.join(root, DOC_REL), ['# Tools preferences', '', 'Updated: 2026-10-24', '', ...lines, ''].join('\n')),
        inventory: (servers: Record<string, unknown>) => write(path.join(root, '.alfred', 'state', 'tools-inventory.json'), { version: 1, captured: '2026-10-24', servers }),
        line: (extra: Record<string, unknown> = {}) => tools.toolsLine({ projectRoot: root, env, seat: null, suggest: false, ...extra }),
        done: () => fs.rmSync(work, { recursive: true, force: true }),
    };
    return s;
}
const validInventory = (root: string) =>
{
    const inventory = tools.readInventory(root);
    assert.ok(inventory !== 'garbage', 'the sandbox inventory parses');
    return inventory;
};
const server = (prefix: string, type: string, names: string[], extra: Record<string, unknown> = {}) => ({ [prefix]: { name: prefix.slice(5, -2), prefix, scope: 'user', type, version: null, registration: null, listed: 'exchange',
    tools: Object.fromEntries(names.map((n: string) => [n, { readOnly: true, destructive: null, target: null }])), ...extra } });
const JETBRAINS = server('mcp__jetbrains__', 'own:jetbrains', ['find_usages', 'get_symbol_info', 'execute_terminal_command']);
const NAV_ENTRY = ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: own:jetbrains find_usages > serena find_symbol > LSP > Grep'];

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

// R041: a job name is read in any case - `Navigation` is the default's own job, `Deny` the deny entry.
test('Job: Navigation replaces the default, Job: Deny is the deny entry', () =>
{
    const s = sandbox();
    try
    {
        const body = ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: Navigation', '- Order: Grep', '',
            '## T2 - Not for agents', '<!-- id: t2 -->', '- Job: Deny', '- Deny: own:jetbrains', '- Why: kept with the main session'];
        s.doc(body);
        const text = ['# Tools preferences', '', 'Updated: 2026-10-24', '', ...body, ''].join('\n');
        assert.deepStrictEqual(tools.parseToolsDoc(text).entries.map((e) => e.job), ['navigation', 'deny']);
        assert.deepStrictEqual(tools.lintToolsDoc(text).problems, []);
        const line = s.line();
        assert.strictEqual(line.split('\n').filter((l) => /^- navigation\b/i.test(l)).length, 1, line);
        assert.ok(line.includes('): Grep.'), line);
        assert.ok(!/^- Deny\b/m.test(line), line);
    }
    finally { s.done(); }
});

// R042: a doc that is a link, or not a regular file, is named and never read - a FIFO would block the read.
test('a symlinked tools doc is named, a FIFO doc skipped', { skip: process.platform === 'win32' && 'a symlink needs elevation, mkfifo is POSIX' }, () =>
{
    const s = sandbox();
    try
    {
        const doc = path.join(s.root, DOC_REL);
        fs.mkdirSync(path.dirname(doc), { recursive: true });
        fs.writeFileSync(path.join(s.work, 'elsewhere.md'), '## T1 - Code navigation\n<!-- id: t1 -->\n- Job: navigation\n- Order: Grep\n');
        fs.symlinkSync(path.join(s.work, 'elsewhere.md'), doc);
        assert.match(s.line(), new RegExp(`^Tool order - the stack's defaults \\(${DOC_REL.replace(/\./g, '\\.')} is a link - not read\\)`));
        const lint = spawnSync(process.execPath, [TOOLS, 'lint', '--project', s.root], { encoding: 'utf8', env: s.env, timeout: 10000 });
        assert.ok(lint.stdout.includes(`${DOC_REL} is a link - not read`), lint.stdout);
        fs.rmSync(doc);
        assert.strictEqual(spawnSync('mkfifo', [doc]).status, 0, 'mkfifo');
        const r = spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(TOOLS)}).toolsLine({ projectRoot: ${JSON.stringify(s.root)}, env: process.env }))`],
            { encoding: 'utf8', env: s.env, timeout: 5000 });
        assert.strictEqual(r.signal, null, 'the line never blocks on the FIFO');
        assert.match(r.stdout, /is not a regular file - not read\)/, r.stdout);
    }
    finally { s.done(); }
});

test('toolsLine never throws', () =>
{
    const project = sandbox();
    try
    {
        const unreadableSeat = { get frontmatter(): string { throw new Error('a seat file that cannot be read'); } };
        assert.strictEqual(tools.toolsLine({ projectRoot: project.root, env: project.env, seat: unreadableSeat, suggest: false }), '');
    }
    finally { project.done(); }
});

test('validateRows', () =>
{
    const s = sandbox();
    try
    {
        assert.deepStrictEqual(tools.validateRows(s.root, s.env), [], 'a clean project prints nothing');
        s.doc([...NAV_ENTRY, '', '## T2 - Browser', '<!-- id: t2 -->', '- Job: browser', '- Order: playwright browser_navigate']);
        const jira = { command: 'npx', args: ['-y', 'jira-mcp@1.0.0'] };
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { jira } });
        const hash = tools.registrationHash(jira);
        s.inventory(server('mcp__jira__', 'own:jira', ['search'], { scope: 'project', registration: hash }));
        assert.deepStrictEqual(tools.validateRows(s.root, s.env), [
            '!! tools: T1 ranks own:jetbrains, which has no inventory entry on this machine - run /capture-preferences tools',
            '!! tools: T2 ranks playwright, which this machine does not reach - add the server or change the rank through /capture-preferences tools']);
        s.write(path.join(s.root, '.mcp.json'), { mcpServers: { jira: { ...jira, args: ['-y', 'jira-mcp@2.0.0'] } } });
        assert.ok(tools.validateRows(s.root, s.env).includes('!! tools: mcp__jira__ changed since the inventory was taken - run /alfred-code:update or /capture-preferences tools'));
        s.write(path.join(s.root, '.alfred', 'state', 'tools-inventory.json'), 'garbage{');
        assert.strictEqual(tools.validateRows(s.root, s.env)[0], '!! tools: tools-inventory.json is not valid JSON - re-run /capture-preferences tools');
    }
    finally { s.done(); }
});

test('the order and validate commands', () =>
{
    const s = sandbox();
    try
    {
        const run = (...args: string[]) => spawnSync(process.execPath, [TOOLS, ...args, '--project', s.root], { encoding: 'utf8', env: { ...s.env, ALFRED_CODE_DATA_PATH: '', ALFRED_CODE_DOCS_PATH: '' } });
        let r = run('order');
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(r.stdout, /^Tool order - the stack's defaults/);
        const seat = path.join(s.work, 'seat.md');
        fs.writeFileSync(seat, '---\nname: x\ntools: Grep\n---\nbody\n');
        r = run('order', '--seat', seat);
        assert.ok(r.stdout.includes('- navigation (locate symbols, callers and types before reading or editing code): Grep.'), r.stdout);
        r = run('validate');
        assert.strictEqual(r.status, 0);
        assert.strictEqual(r.stdout, '');
        s.doc(NAV_ENTRY);
        r = run('validate');
        assert.match(r.stdout, /^!! tools: T1 ranks own:jetbrains/);
    }
    finally { s.done(); }
});

// A doc that holds no entry - an empty file, or text that is not the shape - is broken, not a doc ranking nothing: read as
// valid it would fill every job with the defaults the user may have meant to outrank (matrix M6).
test('an empty or entry-less doc names its problem and states no default', () =>
{
    for (const body of ['', 'garbage{{ not a doc\n'])
    {
        const s = sandbox();
        try
        {
            s.write(path.join(s.root, '.alfred', 'docs', 'preferences', 'TOOLS-PREFERENCES.md'), body);
            const text = s.line();
            assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md: /, JSON.stringify(body));
            assert.ok(!/^- /m.test(text), `no job is stated: ${text}`);
            assert.ok(text.includes('\nDoc problem: TOOLS-PREFERENCES.md holds no `## T<n>` entry - rank a job through /capture-preferences tools, or remove the file for the stack\'s defaults'), text);
        }
        finally { s.done(); }
    }
});

// A fact true of this machine (its server lacks a ranked tool) or of this release (the pin dropped one) is no shape
// problem: the rank is skipped and named, and the doc keeps the defaults for the jobs it leaves out (the final review, I3).
test('a ranked tool this machine or this pin lacks skips its rank, never the defaults', () =>
{
    const s = sandbox();
    try
    {
        s.inventory(server('mcp__jb__', 'own:jb', ['find_usages']));
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: own:jb find_usages, get_symbol_info > serena find_symbol_v9 > LSP > Grep']);
        const text = s.line();
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md \(the stack's defaults for the jobs it leaves out\): /, text);
        assert.ok(text.includes('- navigation (locate symbols, callers and types before reading or editing code): LSP > Grep.'), text);
        assert.ok(text.includes(MEMORY_LINE), 'the memory default stays');
        assert.ok(text.includes('- documentation ('), 'the documentation default stays');
        assert.ok(/Skipped here: [^\n]*own:jb get_symbol_info \(gone from mcp__jb__\)/.test(text), text);
        assert.ok(/Skipped here: [^\n]*serena find_symbol_v9 \(gone from /.test(text), text);
        assert.ok(!text.includes('Doc problem'), text);
        assert.ok(tools.lintToolsDoc(fs.readFileSync(path.join(s.root, DOC_REL), 'utf8'), { inventory: validInventory(s.root) }).problems.length === 2, 'lint still names both');
    }
    finally { s.done(); }
});

// The line rides every start beside the personal push, inside one hook output Claude Code caps: an over-cap doc states
// nothing but its problem, and a long valid order loses its Load clauses, then its tail, before it passes the line's own
// cap (the final review, I2).
test('an over-cap doc states no entry', () =>
{
    const s = sandbox();
    try
    {
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: serena find_symbol > LSP > Grep', `- Purpose: ${'x'.repeat(3100)}`]);
        const text = s.line();
        assert.ok(/\nDoc problem: TOOLS-PREFERENCES\.md is \d+ chars - the cap is 3000/.test(text), text.slice(0, 300));
        assert.ok(!/^- /m.test(text), 'no entry is stated');
        assert.ok(text.length < 400, `${text.length} chars`);
    }
    finally { s.done(); }
});

test('a long valid order drops its Load clauses to stay under the line cap', () =>
{
    const s = sandbox();
    try
    {
        const names = (n: string) => Array.from({ length: 10 }, (_, i) => `a_rather_long_tool_name_${n}_${String(i).padStart(2, '0')}`);
        const jobs = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
        s.inventory(Object.assign({}, ...jobs.map((j) => server(`mcp__${j}__`, `own:${j}`, names(j)))));
        s.doc(jobs.flatMap((j, i) => [`## T${i + 1} - ${j}`, `<!-- id: t${i + 1} -->`, `- Job: ${j}`, `- Order: own:${j} ${names(j).join(', ')}`, '']));
        assert.deepStrictEqual(tools.lintToolsDoc(fs.readFileSync(path.join(s.root, DOC_REL), 'utf8'), { inventory: validInventory(s.root) }).problems, [], 'the doc is valid');
        const text = s.line();
        assert.ok(text.length <= tools.TOOLS_LINE_CAP, `${text.length} chars`);
        for (const j of jobs) assert.ok(text.includes(`\n- ${j}: own:${j} a_rather_long_tool_name_${j}_00`), j);
        assert.ok(!text.includes('Load: ToolSearch'), 'the Load clauses go first');
        assert.ok(text.includes('\nLoad clauses cut for size: load a rank\'s tools with ToolSearch by name before its first call.'), text.slice(-300));
    }
    finally { s.done(); }
});

test('a line still over the cap keeps its head and says where the rest is', () =>
{
    const rank = (i: number) => ({ label: `own:s${i} ${'t'.repeat(400)}`, names: [] });
    const jobs = Array.from({ length: 20 }, (_, i) => ({ job: `job${i}`, purpose: '', ranks: [rank(i)], skipped: [], isDefault: false, fellBack: false }));
    const text = tools.startLine({ jobs, docRel: 'TOOLS-PREFERENCES.md', load: true });
    assert.ok(text.length <= tools.TOOLS_LINE_CAP, `${text.length} chars`);
    assert.ok(text.startsWith('Tool order - the user\'s, from TOOLS-PREFERENCES.md: '), text.slice(0, 80));
    assert.ok(text.endsWith(`\n... cut at ${tools.TOOLS_LINE_CAP} chars - run tools.js order for the whole order`), text.slice(-120));
});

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

// The stack's order fills in a job whose own ranks reach nothing (spec N1, N3): a seat keeps the job's line, the main
// session is told the stack's order stands in and why.
const SERENA_ONLY = ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: serena find_symbol'];
const NO_PLUGINS = (s: Sandbox) => s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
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

// What navigation each actor gets, said plainly for init, configure and status (spec N1-N3); the memory lines lead.
const navLine = (s: Sandbox) => tools.modeLines({ projectRoot: s.root, env: s.env }).find((l: string) => l.startsWith('navigation: '));
const MEM_DEFAULT = "memory: default - Claude Code's own memory, at its default place";
// The plan line after the memory lines (memory P3): whether docs mode could be written here.
const PLAN_DOCS = 'memory-docs: can be written - .alfred/docs/memory/, committed with the docs';
test('modes: the stack\'s order, then the lsp line', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        assert.deepStrictEqual(tools.modeLines({ projectRoot: s.root, env: s.env }), [MEM_DEFAULT, PLAN_DOCS, "navigation: the stack's order - LSP > Grep", 'lsp: not checked yet - the next update or /alfred-code:init checks it']);
    }
    finally { s.done(); }
});

test('modes: a user\'s server rank is the main session\'s alone', () =>
{
    const s = sandbox();
    try
    {
        s.doc(['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: serena find_symbol > Grep']);
        assert.strictEqual(navLine(s), `navigation: yours, from ${DOC_REL} - main session: serena find_symbol > Grep; agents: Grep`);
    }
    finally { s.done(); }
});

test('modes: a ranking that reaches nothing says the stack\'s order stands in', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.doc(SERENA_ONLY);
        assert.strictEqual(navLine(s), `navigation: yours, from ${DOC_REL}, reaches nothing here - the stack's order stands in: LSP > Grep`);
    }
    finally { s.done(); }
});

test('modes: a server rank only the main session reaches leaves the agents on the stack\'s order, said so', () =>
{
    const s = sandbox();
    try
    {
        s.doc(SERENA_ONLY);
        assert.strictEqual(navLine(s), `navigation: yours, from ${DOC_REL} - main session: serena find_symbol; agents: LSP > Grep (the stack's order)`);
    }
    finally { s.done(); }
});

test('the modes command prints the lines and --lsp refreshes the file', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        const run = (...args: string[]) => spawnSync(process.execPath, [TOOLS, ...args, '--project', s.root], { encoding: 'utf8', env: { ...s.env, ALFRED_CODE_DATA_PATH: '', ALFRED_CODE_DOCS_PATH: '', CLAUDE_PROJECT_DIR: s.root } });
        const file = path.join(s.root, '.alfred', 'state', 'lsp-coverage.json');
        let r = run('modes');
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(r.stdout, `${MEM_DEFAULT}\n${PLAN_DOCS}\nnavigation: the stack's order - LSP > Grep\nlsp: not checked yet - the next update or /alfred-code:init checks it\n`);
        assert.ok(!fs.existsSync(file), 'without --lsp nothing is written');
        r = run('modes', '--lsp');
        assert.strictEqual(r.status, 0, r.stderr);
        assert.ok(fs.existsSync(file), 'the check ran');
        assert.match(r.stdout.split('\n')[3] ?? '', /^lsp: (none covers|covers |not settled - the project holds no files yet)/);
    }
    finally { s.done(); }
});

test('modes: a doc with problems states no navigation order, and the line says why', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.write(path.join(s.root, DOC_REL), 'garbage\n');
        assert.strictEqual(navLine(s), `navigation: none stated - ${DOC_REL} has problems the start line names; fix them with /capture-preferences tools`);
        s.doc(['## T1 - Docs', '<!-- id: t1 -->', '- Job: documentation', '- Order: WebFetch']);
        assert.strictEqual(navLine(s), "navigation: the stack's order - LSP > Grep", 'a valid doc that ranks no navigation keeps the defaults for it');
    }
    finally { s.done(); }
});

// The memory mode (spec P2): ALFRED_CODE_MEMORY default or custom, and Claude's own memory switch in effect here.
const MEM_TOOLS = 'memory-service memory_store, memory_search, memory_list';
const settingsAt = (s: Sandbox, value: unknown, name = 'settings.json') => s.write(path.join(s.root, '.claude', name), value);

test('modes: memory default, custom with a rank, custom with none', () =>
{
    const s = sandbox();
    try
    {
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[0], "memory: default - Claude Code's own memory, at its default place");
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[0], `memory: custom - ${MEM_TOOLS}; Claude's own memory is off`);
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' } });
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[0], `memory: custom - ${MEM_TOOLS}; Claude's own memory is still on (autoMemoryEnabled is not false here)`, 'before the update writes the switch-off');
        settingsAt(s, { enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        const lines = tools.modeLines({ projectRoot: s.root, env: s.env });
        assert.strictEqual(lines[0], 'memory: custom - no memory tool is reachable here, so nothing is stored; rank one with /capture-preferences tools');
        assert.strictEqual(lines[1], PLAN_DOCS, 'then the plan line');
        assert.match(lines[2] ?? '', /^navigation: /, 'then navigation, then lsp');
        assert.match(lines[3] ?? '', /^lsp: /);
    }
    finally { s.done(); }
});

test('modes: under default, the switch-off in effect is named, a shadowed one is not', () =>
{
    const s = sandbox();
    try
    {
        settingsAt(s, { enabledPlugins: STACK, autoMemoryEnabled: false });
        const lines = tools.modeLines({ projectRoot: s.root, env: s.env });
        assert.deepStrictEqual(lines.slice(0, 2), ["memory: default - Claude Code's own memory, at its default place", 'memory: autoMemoryEnabled is false in .claude/settings.json - yours; native memory stays off until you remove it']);
        settingsAt(s, { autoMemoryEnabled: true }, 'settings.local.json');
        assert.deepStrictEqual(tools.memoryOffIn({ projectRoot: s.root, env: s.env }), [], 'settings.local.json outranks settings.json');
        fs.rmSync(path.join(s.root, '.claude', 'settings.local.json'));
        settingsAt(s, { enabledPlugins: STACK });
        s.write(path.join(s.config, 'settings.json'), { autoMemoryEnabled: false });
        assert.deepStrictEqual(tools.memoryOffIn({ projectRoot: s.root, env: s.env }), [path.join(s.config, 'settings.json')], 'the account file, shown in full outside the home folder');
        assert.deepStrictEqual(tools.memoryOffIn({ projectRoot: s.root, env: { ...s.env, CLAUDE_CONFIG_DIR: '' }, home: s.work }), [], 'no account file under that home');
    }
    finally { s.done(); }
});

// T12c (AC22): the mode is one of the stack's variables, read through the loader - the project's .variables included.
test('configure\'s memory area reports custom from .variables', () =>
{
    const s = sandbox();
    try
    {
        const vars = (text: string) => s.write(path.join(s.root, '.alfred', '.variables'), text);
        vars('ALFRED_CODE_MEMORY=custom\n');
        settingsAt(s, { enabledPlugins: STACK, autoMemoryEnabled: false });
        assert.strictEqual(tools.memoryMode({ projectRoot: s.root, env: s.env }), 'custom');
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[0], `memory: custom - ${MEM_TOOLS}; Claude's own memory is off`);
        // The team's custom in .variables keeps its switch-off for a developer whose settings.local.json answers default.
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'default' } }, 'settings.local.json');
        const lines = tools.modeLines({ projectRoot: s.root, env: s.env });
        assert.match(lines[1] ?? '', /^memory: autoMemoryEnabled is false in \.claude\/settings\.json - the team's custom memory switch-off/, lines.join('\n'));
    }
    finally { s.done(); }
});

test('memoryMode: docs is its own mode; Docs and bogus read as default', () =>
{
    const s = sandbox();
    try
    {
        const mode = () => tools.memoryMode({ projectRoot: s.root, env: s.env });
        assert.strictEqual(mode(), 'default');
        for (const v of ['Custom', 'Docs', 'bogus', '']) { settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: v } }); assert.strictEqual(mode(), 'default', v); }
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'docs' } });
        assert.strictEqual(mode(), 'docs');
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' } });
        assert.strictEqual(mode(), 'custom');
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'default' } }, 'settings.local.json');
        assert.strictEqual(mode(), 'default', 'settings.local.json first');
        fs.rmSync(path.join(s.root, '.claude', 'settings.local.json'));
        settingsAt(s, { enabledPlugins: STACK });
        assert.strictEqual(tools.memoryMode({ projectRoot: s.root, env: { ...s.env, ALFRED_CODE_MEMORY: 'custom' } }), 'custom', 'then the process env');
        settingsAt(s, '{ not json');
        assert.strictEqual(tools.memoryMode({ projectRoot: s.root, env: s.env }), 'default', 'a garbage file reads as unset');
    }
    finally { s.done(); }
});

test('validate names custom memory with no reachable rank, and a switch-off under native', () =>
{
    const s = sandbox();
    try
    {
        settingsAt(s, { enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        assert.ok(tools.validateRows(s.root, s.env).includes('!! memory: ALFRED_CODE_MEMORY is custom, but the tool order ranks no memory tool this machine reaches - rank one with /capture-preferences tools, or switch to native in /alfred-code:configure'), tools.validateRows(s.root, s.env).join('\n'));
        settingsAt(s, { enabledPlugins: {}, autoMemoryEnabled: false });
        const rows = tools.validateRows(s.root, s.env);
        assert.ok(rows.includes("!! memory: native memory is chosen, but autoMemoryEnabled is false in .claude/settings.json - Claude's own memory stays off until you remove it"), rows.join('\n'));
        assert.ok(!rows.some((r: string) => r.includes('is custom')), rows.join('\n'));
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        assert.deepStrictEqual(tools.validateRows(s.root, s.env).filter((r: string) => r.startsWith('!! memory')), [], 'custom with a reachable rank is fine');
    }
    finally { s.done(); }
});

// Final review C1: init and configure ask 'custom memory?' before the installer writes the mode, so the check that falls
// back to native must preview custom's lines - the mode on disk still reads default then.
test('modes: --memory custom previews the custom lines while the mode on disk is still default', () =>
{
    const s = sandbox();
    try
    {
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env, memory: 'custom' })[0], `memory: custom (preview) - ${MEM_TOOLS}; Claude's own memory goes off`);
        NO_PLUGINS(s);
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env, memory: 'custom' })[0], 'memory: custom (preview) - no memory tool is reachable here, so nothing would be stored; rank one with /capture-preferences tools');
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[0], MEM_DEFAULT, 'without the preview the mode on disk is said');
        const r = spawnSync(process.execPath, [TOOLS, 'modes', '--memory', 'custom', '--project', s.root], { encoding: 'utf8', env: { ...s.env, ALFRED_CODE_DATA_PATH: '', ALFRED_CODE_DOCS_PATH: '' } });
        assert.match(r.stdout, /^memory: custom \(preview\) - no memory tool is reachable here/, r.stdout + r.stderr);
        settingsAt(s, { enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env, memory: 'custom' })[0], 'memory: custom - no memory tool is reachable here, so nothing is stored; rank one with /capture-preferences tools', 'the mode already custom is no preview');
    }
    finally { s.done(); }
});

// Final review M4: a data root the check cannot write to is one line in init's step 4, never a stack trace and no lines.
test('modes --lsp and lsp over an unwritable data root: one line, the modes lines after it, exit 0', () =>
{
    const s = sandbox();
    try
    {
        NO_PLUGINS(s);
        s.write(path.join(s.root, '.alfred', 'state'), 'a file where the folder goes');
        const run = (...args: string[]) => spawnSync(process.execPath, [TOOLS, ...args, '--project', s.root], { encoding: 'utf8', env: { ...s.env, ALFRED_CODE_DATA_PATH: '', ALFRED_CODE_DOCS_PATH: '' } });
        const r = run('modes', '--lsp');
        assert.strictEqual(r.status, 0, r.stderr);
        const lines = r.stdout.trim().split('\n');
        assert.match(lines[0] ?? '', /^!! lsp: the language-server check could not write lsp-coverage\.json \([A-Z]+\) - the last result stands; the next run checks again$/, r.stdout);
        assert.strictEqual(lines[1], MEM_DEFAULT, r.stdout);
        assert.strictEqual(r.stderr, '');
        const l = run('lsp', '--changed-only');
        assert.strictEqual(l.status, 0, l.stderr);
        assert.match(l.stdout, /^!! lsp: the language-server check could not write lsp-coverage\.json/);
    }
    finally { s.done(); }
});

// Final review M5: the user's own true in a project file stands under custom - every update keeps it - so validate names it.
// One in the account file is outranked by the switch-off the next update writes into the project's file: no row.
test('validate names custom memory beside the user\'s own autoMemoryEnabled true in a project file', () =>
{
    const s = sandbox();
    try
    {
        const own = (rows: string[]) => rows.filter((r) => r.includes('autoMemoryEnabled is true'));
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: true });
        assert.deepStrictEqual(own(tools.validateRows(s.root, s.env)), ["!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in .claude/settings.json - Claude's own memory stays on beside your memory tool; remove the key from .claude/settings.json and /alfred-code:update switches it off"]);
        // Fix-pass review m3: the choice in settings.local.json - the next update's switch-off there outranks settings.json's true.
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'custom' } }, 'settings.local.json');
        assert.deepStrictEqual(own(tools.validateRows(s.root, s.env)), ["!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in .claude/settings.json - Claude's own memory stays on beside your memory tool until /alfred-code:update writes the switch-off into .claude/settings.local.json"]);
        // The true in settings.local.json outranks the switch-off written into settings.json: it stays until taken out.
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' } });
        settingsAt(s, { autoMemoryEnabled: true }, 'settings.local.json');
        assert.deepStrictEqual(own(tools.validateRows(s.root, s.env)), ["!! memory: ALFRED_CODE_MEMORY is custom, but autoMemoryEnabled is true in .claude/settings.local.json - Claude's own memory stays on beside your memory tool; remove the key from .claude/settings.local.json and /alfred-code:update switches it off"]);
        fs.rmSync(path.join(s.root, '.claude', 'settings.local.json'));
        settingsAt(s, { enabledPlugins: STACK, env: { ALFRED_CODE_MEMORY: 'custom' } });
        s.write(path.join(s.config, 'settings.json'), { autoMemoryEnabled: true });
        assert.deepStrictEqual(own(tools.validateRows(s.root, s.env)), [], 'the account file\'s true');
        settingsAt(s, { enabledPlugins: STACK, autoMemoryEnabled: true });
        assert.deepStrictEqual(own(tools.validateRows(s.root, s.env)), [], 'native memory with true is fine');
    }
    finally { s.done(); }
});

// Final review M6: a switch-off the stamp records as the stack's (custom memory's, the mode hand-edited back to default
// before the next update) is not the user's - it is named as the stack's, which that update removes.
test('a switch-off the stamp records as the stack\'s is named as custom memory\'s, not yours', () =>
{
    const s = sandbox();
    try
    {
        const hash = crypto.createHash('sha256').update('false').digest('hex');
        const stamp = (file: string) => s.write(path.join(s.root, '.claude', 'alfred-code.stamp'), `commit: x\nmanaged-settings: ${file}:attribution.commit=abc,${file}:autoMemoryEnabled=${hash}\n`);
        settingsAt(s, { enabledPlugins: {}, autoMemoryEnabled: false });
        stamp('settings.json');
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[1], "memory: autoMemoryEnabled is false in .claude/settings.json - custom memory's switch-off, which the next /alfred-code:update removes");
        assert.ok(tools.validateRows(s.root, s.env).includes("!! memory: native memory is chosen, but custom memory's switch-off is still in .claude/settings.json - run /alfred-code:update to remove it"));
        stamp('settings.local.json');
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[1], 'memory: autoMemoryEnabled is false in .claude/settings.json - yours; native memory stays off until you remove it', 'a row for the other file is not this one');
    }
    finally { s.done(); }
});

// A developer answering default in settings.local.json under a team on custom: every update keeps the team's switch-off in
// settings.json, so 'the next update removes it' would be wrong - the lines name the developer's own way out.
test('the team\'s custom switch-off under a personal default names settings.local.json as the way out', () =>
{
    const s = sandbox();
    try
    {
        const hash = crypto.createHash('sha256').update('false').digest('hex');
        s.write(path.join(s.root, '.claude', 'alfred-code.stamp'), `commit: x\nversion: 2.10.1\nscope: project\nmanaged-settings: settings.json:autoMemoryEnabled=${hash}\n`);
        settingsAt(s, { enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'custom' }, autoMemoryEnabled: false });
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'default' } }, 'settings.local.json');
        assert.strictEqual(tools.memoryMode({ projectRoot: s.root, env: s.env }), 'default');
        assert.strictEqual(tools.modeLines({ projectRoot: s.root, env: s.env })[1], "memory: autoMemoryEnabled is false in .claude/settings.json - the team's custom memory switch-off, which every update keeps; set autoMemoryEnabled: true in .claude/settings.local.json to turn it on for you");
        const rows = tools.validateRows(s.root, s.env).filter((r: string) => r.startsWith('!! memory:'));
        assert.deepStrictEqual(rows, ["!! memory: native memory is chosen in .claude/settings.local.json, but the team's .claude/settings.json is on custom memory and its switch-off keeps Claude's own memory off for you - set autoMemoryEnabled: true in .claude/settings.local.json, or remove ALFRED_CODE_MEMORY there to follow the team"]);
        // The way out taken: the local true outranks it, and nothing is named.
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'default' }, autoMemoryEnabled: true }, 'settings.local.json');
        assert.deepStrictEqual(tools.validateRows(s.root, s.env).filter((r: string) => r.startsWith('!! memory:')), []);
        // The team back on default: the ledgered false is the stack's again, which the next update removes.
        settingsAt(s, { env: { ALFRED_CODE_MEMORY: 'default' } }, 'settings.local.json');
        settingsAt(s, { enabledPlugins: {}, env: { ALFRED_CODE_MEMORY: 'default' }, autoMemoryEnabled: false });
        assert.match(tools.modeLines({ projectRoot: s.root, env: s.env })[1] ?? '', /custom memory's switch-off, which the next \/alfred-code:update removes$/);
    }
    finally { s.done(); }
});

// Fix-pass review m5: an install from before 2.10.1 never ledgered the old memory server's switch-off, and the first update
// past it lifts the false from the run's own file - so it is the stack's too, never 'yours'. A 2.10.1 stamp's is the user's.
test('a pre-2.10.1 stamp\'s switch-off in the run\'s own file is named as the old memory server\'s', () =>
{
    const s = sandbox();
    try
    {
        const stamp = (version: string, scope: string) => s.write(path.join(s.root, '.claude', 'alfred-code.stamp'), `commit: x\nversion: ${version}\nscope: ${scope}\n`);
        const line = () => tools.modeLines({ projectRoot: s.root, env: s.env })[1] ?? '';
        settingsAt(s, { enabledPlugins: {}, autoMemoryEnabled: false });
        stamp('2.10.0', 'project');
        assert.strictEqual(line(), "memory: autoMemoryEnabled is false in .claude/settings.json - the old memory server's switch-off, which the next /alfred-code:update removes");
        assert.ok(tools.validateRows(s.root, s.env).includes("!! memory: native memory is chosen, but the old memory server's switch-off is still in .claude/settings.json - run /alfred-code:update to remove it"));
        stamp('2.9.4', 'project');
        assert.match(line(), /the old memory server's switch-off/, 'any release before it');
        const stampCases: [string, string, string][] = [['2.10.1', 'project', 'the retirement release itself'], ['2.11.0', 'project', 'a later one'], ['2.10.0', 'local', 'the lift reads settings.local.json at local scope']];
        for (const [version, scope, why] of stampCases)
        {
            stamp(version, scope);
            assert.strictEqual(line(), 'memory: autoMemoryEnabled is false in .claude/settings.json - yours; native memory stays off until you remove it', why);
        }
    }
    finally { s.done(); }
});

// Release 3, T4 (R3): a child reads its workspace root's TOOLS-PREFERENCES.md where it has none; no capture verb does.
function wsTools({ childRecord = { parent: '..' } as { parent: string; ignore?: Record<string, string[]> } } = {})
{
    // .native: Windows CI's temp is an 8.3 name (RUNNER~1) and the readers report the long one.
    const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-ws-')));
    const put = (rel: string, text: string) => { const f = path.join(work, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
    put('ws/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(path.join(work, 'ws'), { children: ['api'] });
    put('ws/api/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(path.join(work, 'ws', 'api'), childRecord);
    put('ws/api/.claude/settings.json', JSON.stringify({ enabledPlugins: STACK }));
    put(`ws/${DOC_REL}`, ['# Tools preferences', '', 'Updated: 2026-10-24', '', '## T7 - Code navigation', '<!-- id: t7 -->', '- Job: navigation', '- Order: LSP > Grep', ''].join('\n'));
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(work, 'config') };
    delete env.ALFRED_CODE_MEMORY; delete env.ALFRED_CODE_DATA_PATH; delete env.ALFRED_CODE_WORKSPACE;
    return { work, api: path.join(work, 'ws', 'api'), rootDoc: path.join(work, 'ws', ...DOC_REL.split('/')), env, put, done: () => fs.rmSync(work, { recursive: true, force: true }) };
}

test('the tools order reads the root\'s TOOLS-PREFERENCES.md when the child has none; ignore doc gives it none', () =>
{
    const s = wsTools();
    const ig = wsTools({ childRecord: { parent: '..', ignore: { doc: ['TOOLS-PREFERENCES.md'] } } });
    try
    {
        assert.strictEqual(tools.orderFor({ projectRoot: s.api, env: s.env }).doc?.abs, s.rootDoc);
        assert.strictEqual(tools.suggestOnce(s.api), false, 'an inherited doc is a doc: no suggestion');
        assert.strictEqual(tools.orderFor({ projectRoot: ig.api, env: ig.env }).doc, null);
        assert.strictEqual(tools.orderFor({ projectRoot: s.api, env: { ...s.env, ALFRED_CODE_WORKSPACE: '0' } }).doc, null, 'the kill switch reads only the child\'s own');
    }
    finally { s.done(); ig.done(); }
});

test('capture lint, validate and tools.js next never read an ancestor\'s doc - next numbers from the child\'s own', () =>
{
    const s = wsTools();
    try
    {
        assert.strictEqual(tools.readToolsDoc(s.api), null, 'the default list is the child\'s own');
        const next = spawnSync(process.execPath, [TOOLS, 'next', '--project', s.api], { cwd: s.api, env: s.env, encoding: 'utf8' });
        assert.match(next.stdout, /^Next: T1$/m, next.stdout + next.stderr);
        const lint = spawnSync(process.execPath, [TOOLS, 'lint', '--project', s.api], { cwd: s.api, env: s.env, encoding: 'utf8' });
        assert.doesNotMatch(lint.stdout + lint.stderr, /T7/);
    }
    finally { s.done(); }
});

// ---- memory P3: docs mode's lines, plan lines and validate rows (Task 5) -----------------------------------------------
const REFUSAL = layoutLib.DOCS_MEMORY_REFUSAL;
// An absolute place outside the project on every OS, and the 8.3-free spelling Claude Code's default place is named from.
const OLD = path.resolve('/old/place/memory');
const OLD_SHOWN = OLD.split(path.sep).join('/');
// A place as the lines show it: resolved natively (an 8.3 temp parent long, windows-2025), its missing tail re-attached.
const nativeOf = (p: string): string => { try { return fs.realpathSync.native(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(nativeOf(up), path.basename(p)); } };
const shownAt = (p: string) =>
{
    const at = nativeOf(p);
    const rel = path.relative(fs.realpathSync.native(os.homedir()), at);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel.split(path.sep).join('/')}` : at.split(path.sep).join('/');
};
const rowHashOf = (value: unknown) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// The sandbox's env without any stack key the runner carries, so the mode and versioning are the sandbox's own.
const bareEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('ALFRED_CODE_')));
// A git repo on docs (or another mode), with the stack's row in place unless `row` is false.
function docsSandbox({ mode = 'docs', row = true, versioning = null }: { mode?: string; row?: boolean; versioning?: string | null } = {}): DocsSandbox
{
    const base = sandbox();
    spawnSync('git', ['init', '-q', base.root]);
    base.env = bareEnv(base.env);
    const vars = (text: string) => base.write(path.join(base.root, '.alfred', '.variables'), text);
    vars(`ALFRED_CODE_MEMORY=${mode}\n${versioning ? `ALFRED_CODE_DOCS_VERSIONING=${versioning}\n` : ''}`);
    const want = layoutLib.docsMemoryDir(base.root, { env: base.env });
    const local = (value: unknown) => settingsAt(base, value, 'settings.local.json');
    const stampRow = (value: unknown) => base.write(path.join(base.root, '.claude', 'alfred-code.stamp'), `managed-settings: settings.local.json:autoMemoryDirectory=${rowHashOf(value)}\n`);
    const defaultPlace = path.join(base.config, 'projects', fs.realpathSync.native(base.root).replace(/[^A-Za-z0-9]/g, '-'), 'memory');
    const memory = (dir: string, files: Record<string, string>) => { for (const [name, text] of Object.entries(files)) base.write(path.join(dir, name), text); };
    const lines = (memoryArg: string | null = null): string[] => tools.modeLines({ projectRoot: base.root, env: base.env, memory: memoryArg });
    const rows = (): string[] => tools.validateRows(base.root, base.env).filter((r: string) => r.startsWith('!! memory'));
    if (row) { local({ autoMemoryDirectory: want }); stampRow(want); }
    return Object.assign(base, { vars, want, local, stampRow, defaultPlace, memory, lines, rows });
}
const IN_GIT = "memory: docs - Claude Code's own memory, in .alfred/docs/memory/ (committed with the docs)";
const CAN_GIT = 'memory-docs: can be written - .alfred/docs/memory/, committed with the docs';

test('memory lines: docs in place, under git and under local', () =>
{
    const s = docsSandbox();
    try
    {
        assert.deepStrictEqual(s.lines().slice(0, 2), [IN_GIT, CAN_GIT], s.lines().join('\n'));
        assert.deepStrictEqual(s.rows(), [], 'in place: no validate row');
        s.vars('ALFRED_CODE_MEMORY=docs\nALFRED_CODE_DOCS_VERSIONING=local\n');
        assert.deepStrictEqual(s.lines().slice(0, 2), ["memory: docs - Claude Code's own memory, in .alfred/docs/memory/ (kept out of git)", 'memory-docs: can be written - .alfred/docs/memory/, kept out of git']);
        // P2's switch-off line follows for docs as for default.
        settingsAt(s, { enabledPlugins: STACK, autoMemoryEnabled: false });
        assert.strictEqual(s.lines()[1], 'memory: autoMemoryEnabled is false in .claude/settings.json - yours; native memory stays off until you remove it', s.lines().join('\n'));
    }
    finally { s.done(); }
});

test('memory lines: docs refused, unset and stale each say what to run', () =>
{
    const s = docsSandbox({ row: false });
    try
    {
        assert.strictEqual(s.lines()[0], 'memory: docs, but no autoMemoryDirectory is set here - /alfred-code:update writes it');
        s.local({ autoMemoryDirectory: OLD });
        s.stampRow(OLD);
        assert.strictEqual(s.lines()[0], `memory: docs, but autoMemoryDirectory points at ${OLD_SHOWN}, not .alfred/docs/memory/ - /alfred-code:update re-points it`);
        // The same value with no stamp row is the user's own: refused, and kept.
        fs.rmSync(path.join(s.root, '.claude', 'alfred-code.stamp'));
        assert.strictEqual(s.lines()[0], `memory: docs, but ${REFUSAL.own} - Claude's own memory stays at its default place`);
        assert.strictEqual(s.lines()[1], `memory-docs: cannot be written - ${REFUSAL.own}`);
        s.local({});
        spawnSync('git', ['add', '-f', '.claude/settings.local.json'], { cwd: s.root });
        assert.strictEqual(s.lines()[0], `memory: docs, but ${REFUSAL.tracked} - Claude's own memory stays at its default place`);
    }
    finally { s.done(); }
});

test('memory lines: --memory docs previews, refusal included; --memory default previews while docs', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        assert.strictEqual(s.lines('docs')[0], "memory: docs (preview) - Claude Code's own memory, in .alfred/docs/memory/ (committed with the docs)");
        assert.strictEqual(s.lines()[0], MEM_DEFAULT, 'without the preview the mode on disk is said');
        s.local({ autoMemoryDirectory: '/somewhere/else' });
        assert.strictEqual(s.lines('docs')[0], `memory: docs (preview) - cannot be written here: ${REFUSAL.own}`);
        const d = docsSandbox();
        try
        {
            assert.strictEqual(d.lines('default')[0], "memory: default (preview) - Claude Code's own memory, at its default place");
            assert.strictEqual(d.lines('docs')[0], IN_GIT, 'the mode already docs is no preview');
        }
        finally { d.done(); }
    }
    finally { s.done(); }
});

test('plan lines: memory-docs can or cannot be written; memory-copy only for an empty new place', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        const plan = (target: string | null) => tools.memoryPlanLines({ projectRoot: s.root, env: s.env, target });
        assert.deepStrictEqual(plan(null), [CAN_GIT]);
        assert.deepStrictEqual(plan('docs'), [CAN_GIT], 'no old memory: no copy line');
        s.memory(s.defaultPlace, { 'MEMORY.md': '# m\n', 'debugging.md': 'd\n' });
        assert.deepStrictEqual(plan('docs'), [CAN_GIT, `memory-copy: 2 memory files at ${shownAt(s.defaultPlace)}/, none at .alfred/docs/memory/`]);
        assert.deepStrictEqual(plan('custom'), [CAN_GIT], 'custom has no place to copy into');
        assert.deepStrictEqual(plan('default'), [CAN_GIT], 'the current place is no new place');
        s.memory(s.want, { 'MEMORY.md': '# already\n' });
        assert.deepStrictEqual(plan('docs'), [CAN_GIT], 'the new place has a MEMORY.md');
        fs.rmSync(s.want, { recursive: true, force: true });
        s.local({ autoMemoryDirectory: '/somewhere/else' });
        assert.deepStrictEqual(plan('docs'), [`memory-docs: cannot be written - ${REFUSAL.own}`], 'refused: no copy line');
    }
    finally { s.done(); }
    // docs -> default: the docs folder holds the index, the default place none.
    const d = docsSandbox();
    try
    {
        d.memory(d.want, { 'MEMORY.md': '# docs\n' });
        assert.deepStrictEqual(tools.memoryPlanLines({ projectRoot: d.root, env: d.env, target: 'default' }), [CAN_GIT, `memory-copy: 1 memory files at .alfred/docs/memory/, none at ${shownAt(d.defaultPlace)}/`]);
    }
    finally { d.done(); }
});

test('validate: docs rows - refused, unset, stale, and a stack row left under default', () =>
{
    const s = docsSandbox({ row: false });
    try
    {
        assert.deepStrictEqual(s.rows(), ['!! memory: ALFRED_CODE_MEMORY is docs, but no autoMemoryDirectory is set here - run /alfred-code:update to write it']);
        s.local({ autoMemoryDirectory: OLD });
        s.stampRow(OLD);
        assert.deepStrictEqual(s.rows(), [`!! memory: ALFRED_CODE_MEMORY is docs, but autoMemoryDirectory points at ${OLD_SHOWN}, not .alfred/docs/memory/ - run /alfred-code:update to re-point it`]);
        fs.rmSync(path.join(s.root, '.claude', 'alfred-code.stamp'));
        assert.deepStrictEqual(s.rows(), [`!! memory: ALFRED_CODE_MEMORY is docs, but ${REFUSAL.own} - Claude's own memory stays at its default place`]);
    }
    finally { s.done(); }
    for (const mode of ['default', 'custom'])
    {
        const d = docsSandbox({ mode });
        try
        {
            if (mode === 'custom') settingsAt(d, { enabledPlugins: STACK, autoMemoryEnabled: false });
            assert.ok(d.rows().includes(`!! memory: ALFRED_CODE_MEMORY is ${mode}, but the stack's autoMemoryDirectory is still in .claude/settings.local.json - run /alfred-code:update to remove it`), d.rows().join('\n'));
            d.local({ autoMemoryDirectory: '/the/users/own' });
            assert.ok(!d.rows().some((r) => r.includes("the stack's autoMemoryDirectory")), 'a value changed since is the user\'s');
        }
        finally { d.done(); }
    }
});

// POSIX only: on Windows Claude Code reads the start folder's settings.local.json, so a same-repo child takes its own row.
test('memory lines: a same-repo child sharing its member\'s docs memory - the shares line and plan line, no validate row', { skip: process.platform === 'win32' && 'win32 reads the start folder\'s file - no sharing' }, () =>
{
    const s = docsSandbox();
    try
    {
        const child = path.join(s.root, 'api');
        s.write(path.join(child, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        putWorkspace(child, { parent: '..' });
        putWorkspace(s.root, { children: ['api'] });
        const lines = () => tools.modeLines({ projectRoot: child, env: s.env });
        assert.deepStrictEqual(lines().slice(0, 2), [`memory: docs - shares ..'s docs memory, in ${shownAt(s.want)}/`, "memory-docs: shares ..'s docs memory - nothing to write here"], lines().join('\n'));
        assert.deepStrictEqual(tools.validateRows(child, s.env).filter((r: string) => r.startsWith('!! memory')), []);
        // With the member's row gone the child is refused as before: it sits below its repository root.
        s.local({});
        assert.deepStrictEqual(lines().slice(0, 2), [`memory: docs, but ${REFUSAL.elsewhere} - Claude's own memory stays at its default place`, `memory-docs: cannot be written - ${REFUSAL.elsewhere}`], lines().join('\n'));
    }
    finally { s.done(); }
});

// R6: a linked worktree reads the main checkout's settings.local.json on darwin and linux, and its own on win32.
function docsWorktree(): DocsWorktree
{
    const s = docsSandbox();
    const git = (...args: string[]) => spawnSync('git', args, { cwd: s.root, encoding: 'utf8' });
    s.write(path.join(s.root, 'README.md'), 'x\n');
    git('add', 'README.md');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
    const wt = path.join(s.work, 'wt');
    git('worktree', 'add', '-q', wt);
    return Object.assign(s, { wt });
}

test('start: a linked worktree reading the main checkout\'s row (darwin/linux) - no line', () =>
{
    const s = docsWorktree();
    try
    {
        assert.ok(fs.statSync(path.join(s.wt, '.git')).isFile(), 'a linked worktree');
        for (const platform of ['darwin', 'linux']) assert.strictEqual(tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform }), '', platform);
        assert.strictEqual(tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' }), '', 'the main checkout itself');
    }
    finally { s.done(); }
});

test('start: a linked worktree with no row on win32 gets the R6 line', (t) =>
{
    const s = docsWorktree();
    try
    {
        const line = tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform: 'win32' });
        assert.strictEqual(line, "Memory: this worktree has no autoMemoryDirectory, so Claude's own memory reads and saves at its default place this session, not .alfred/docs/memory/.");
        t.diagnostic(`R6 line: ${line.length} chars`);
        // The worktree's own row in place: nothing to say.
        s.write(path.join(s.wt, '.claude', 'settings.local.json'), { autoMemoryDirectory: s.want });
        assert.strictEqual(tools.memoryStartLine({ projectRoot: s.wt, env: s.env, platform: 'win32' }), '');
    }
    finally { s.done(); }
});

test('start: a same-repo child sharing its member\'s docs memory - no line', { skip: process.platform === 'win32' && 'win32 reads the start folder\'s file - no sharing' }, () =>
{
    const s = docsSandbox();
    try
    {
        const child = path.join(s.root, 'api');
        s.write(path.join(child, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        putWorkspace(child, { parent: '..' });
        putWorkspace(s.root, { children: ['api'] });
        assert.strictEqual(tools.memoryStartLine({ projectRoot: child, env: s.env, platform: 'linux' }), '');
        // The member's row gone: the child shares nothing, and is told its memory is not in place - by the cause an update in
        // the child would print (docs mode is written at the repository root), never a promise that it re-points it.
        s.local({});
        const line = tools.memoryStartLine({ projectRoot: child, env: s.env, platform: 'linux' });
        assert.match(line, /^Memory: docs mode, but Claude's own memory is not in .*this session: this project is below its repository root/);
        assert.doesNotMatch(line, /alfred-code:update re-points/);
    }
    finally { s.done(); }
});

test('validate R7: a home path and a secret value are named by file:line and key, the value never printed', () =>
{
    const s = docsSandbox();
    try
    {
        s.write(path.join(s.root, '.alfred', '.secrets'), 'API_TOKEN=abcdefghijkl\n');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- notes kept in ${path.join(os.homedir(), 'x')}\n- the token abcdefghijkl worked\n` });
        const rows = s.rows();
        assert.deepStrictEqual(rows, [
            '!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative',
            '!! memory: .alfred/docs/memory/MEMORY.md:3 holds the value of API_TOKEN from the secrets store - it is committed with the docs; remove it',
        ]);
        assert.ok(!tools.validateRows(s.root, s.env).some((r: string) => r.includes('abcdefghijkl')), 'the value is never printed');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- the project at ${s.root}/src\n` });
        assert.deepStrictEqual(s.rows(), ['!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative'], 'the project root too');
    }
    finally { s.done(); }
});

test('validate R7: the 8-character floor - 7 not matched, 8 and 9 matched', () =>
{
    const s = docsSandbox();
    try
    {
        s.write(path.join(s.root, '.alfred', '.secrets'), 'KEY_SEVEN=sevench\nKEY_EIGHT=eightchr\nKEY_NINE=ninechars\n');
        s.memory(s.want, { 'MEMORY.md': '# Memory\n- a sevench\n- a eightchr\n- a ninechars\n' });
        assert.deepStrictEqual(s.rows(), [
            '!! memory: .alfred/docs/memory/MEMORY.md:3 holds the value of KEY_EIGHT from the secrets store - it is committed with the docs; remove it',
            '!! memory: .alfred/docs/memory/MEMORY.md:4 holds the value of KEY_NINE from the secrets store - it is committed with the docs; remove it',
        ]);
    }
    finally { s.done(); }
});

test('validate R7: the 10-row cap - 9 and 10 findings print every row, 11 prints 10 plus a count', () =>
{
    const s = docsSandbox();
    try
    {
        const COUNT = '!! memory: 1 more in .alfred/docs/memory/ - fix the ten above, then run /alfred-code:validate again';
        const countCases: [number, number, boolean][] = [[9, 9, false], [10, 10, false], [11, 10, true]];
        for (const [n, rows, count] of countCases)
        {
            s.memory(s.want, { 'MEMORY.md': Array.from({ length: n }, (_, i) => `- /Users/someone/note${i}`).join('\n') + '\n' });
            const got = s.rows();
            assert.strictEqual(got.filter((r) => r.includes('holds an absolute local path')).length, rows, `${n}: ${got.join('\n')}`);
            assert.strictEqual(got.includes(COUNT), count, `${n}: ${got.join('\n')}`);
            assert.strictEqual(got.length, rows + (count ? 1 : 0));
        }
    }
    finally { s.done(); }
});

test('validate R7: off under local versioning', () =>
{
    const s = docsSandbox({ versioning: 'local' });
    try
    {
        s.memory(s.want, { 'MEMORY.md': '- /Users/someone/x\n' });
        assert.deepStrictEqual(s.rows(), []);
    }
    finally { s.done(); }
});

test('modes CLI: --memory docs prints the preview and the plan lines', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        NO_PLUGINS(s);
        s.memory(s.defaultPlace, { 'MEMORY.md': '# m\n' });
        const r = spawnSync(process.execPath, [TOOLS, 'modes', '--memory', 'docs', '--project', s.root], { cwd: s.root, encoding: 'utf8', env: { ...s.env, CLAUDE_PROJECT_DIR: s.root } });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.deepStrictEqual(r.stdout.trim().split('\n').slice(0, 3), [
            "memory: docs (preview) - Claude Code's own memory, in .alfred/docs/memory/ (committed with the docs)",
            CAN_GIT,
            `memory-copy: 1 memory files at ${shownAt(s.defaultPlace)}/, none at .alfred/docs/memory/`,
        ], r.stdout);
        assert.strictEqual(r.stderr, '');
    }
    finally { s.done(); }
});

// ---- P3 review fix pass -------------------------------------------------------------------------------------------
// Finding 1: a teammate's stamp records the row by its place under the project, and validate still finds the stack's
// leftover row after a switch away from docs.
test('validate: a teammate\'s stamp row names the stack\'s leftover docs row after a switch to default', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        s.local({ autoMemoryDirectory: s.want });
        const rel = path.relative(fs.realpathSync.native(s.root), s.want).split(path.sep).join('/');
        const other = path.join('/elsewhere', 'teammate', 'shop');
        s.write(path.join(s.root, '.claude', 'alfred-code.stamp'), `managed-settings: settings.local.json:autoMemoryDirectory=${layoutLib.memoryRowHash(path.join(other, rel), other)}\n`);
        assert.deepStrictEqual(s.rows(), ["!! memory: ALFRED_CODE_MEMORY is default, but the stack's autoMemoryDirectory is still in .claude/settings.local.json - run /alfred-code:update to remove it"]);
    }
    finally { s.done(); }
});

// Finding 4: the start line promises '/alfred-code:update re-points it' only where the update can - never for a value
// that is the user's own, nor for one a higher setting (managed) puts over the stack's row.
test('start: the user\'s own value, or a managed one over the stack\'s row, names the cause and promises no update', () =>
{
    const s = docsSandbox({ row: false });
    try
    {
        s.local({ autoMemoryDirectory: '/mine/notes/memory' });
        const own = tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' });
        assert.match(own, /^Memory: docs mode, but Claude's own memory is not in \.alfred\/docs\/memory\/ this session: .*yours, so it stays\.$/, own);
        assert.doesNotMatch(own, /alfred-code:update/);
        // The stack's row in place, a managed value over it.
        s.local({ autoMemoryDirectory: s.want });
        s.stampRow(s.want);
        const managed = path.join(s.root, '..', 'managed-' + path.basename(s.root), 'managed-settings.json');
        const policy = path.resolve('/srv/policy/memory');
        s.write(managed, { autoMemoryDirectory: policy });
        const over = tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux', managed });
        assert.ok(over.startsWith(`Memory: docs mode, but autoMemoryDirectory points at ${policy.split(path.sep).join('/')} from`), over);
        assert.match(over, /from a setting that outranks \.claude\/settings\.local\.json, so Claude's own memory is not in \.alfred\/docs\/memory\/ this session\.$/, over);
        // A stale row of the stack's own still names the update.
        s.local({ autoMemoryDirectory: OLD });
        s.stampRow(OLD);
        assert.match(tools.memoryStartLine({ projectRoot: s.root, env: s.env, platform: 'linux' }), /\/alfred-code:update re-points it\.$/);
    }
    finally { s.done(); }
});

// R160 (burn-down 2026-11-04): the leak scan ran only while the mode was docs; a docs memory still committed after a
// switch away went unread.
test('validate R7: a leaked path in a docs memory left after a switch to default is still named', () =>
{
    const s = docsSandbox({ mode: 'default', row: false });
    try
    {
        assert.deepStrictEqual(s.rows(), [], 'no memory files: nothing');
        s.memory(s.want, { 'MEMORY.md': `# Memory\n- notes kept in ${path.join(os.homedir(), 'x')}\n` });
        assert.deepStrictEqual(s.rows(), ['!! memory: .alfred/docs/memory/MEMORY.md:2 holds an absolute local path - it is committed with the docs; make it project-relative']);
        s.vars('ALFRED_CODE_MEMORY=default\nALFRED_CODE_DOCS_VERSIONING=local\n');
        assert.deepStrictEqual(s.rows(), [], 'kept out of git: nothing to name');
    }
    finally { s.done(); }
});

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
