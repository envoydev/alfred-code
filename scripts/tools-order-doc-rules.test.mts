// tools-order suite, part 'doc-rules' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { TOOLS, MEMORY_LINE, DOC_REL, sandbox, server, NAV_ENTRY } from './tools-order-fixture.mts';

const validInventory = (root: string) =>
{
    const inventory = tools.readInventory(root);
    assert.ok(inventory !== 'garbage', 'the sandbox inventory parses');
    return inventory;
};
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
