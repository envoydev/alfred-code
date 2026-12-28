// preferences-session-tools-line.test.mts - the tools line a main session and a seat start carries, once per project.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOOK, HOOKS, PERSONAL, PERSONAL_PREFS, out, project, pushed, seatStart, sid, start, type HookRun, type Project, partsOf } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// ---- tool preferences, phase 1: the tool-order start line ----------------------------------------------------------
const NAV_LOAD = 'Load: ToolSearch select:mcp__plugin_alfred-navigation_alfred-navigation__find_symbol,'; // mcp-fixture
const seatText = (r: HookRun) => String(out(r).additionalContext || '');
const suggested = (p: Project) => p.exists('.alfred/state/tool-preferences/suggested');

// The personal doc leads: the tools line is the part a capped hook output can lose (the final review, I2).
test('the main session start carries the personal doc, then the tools line', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS }, tools: true });
    try
    {
        const r = p.hook(start(sid(), 'startup'));
        assert.strictEqual(r.status, 0, r.stderr);
        const text = pushed(r);
        assert.ok(text.includes('\n\nTool order - the stack\'s defaults (no TOOLS-PREFERENCES.md)'), text);
        assert.ok(text.includes(NAV_LOAD), text);
        assert.ok(text.includes('mcp__plugin_alfred-memory_alfred-memory__memory_store'), 'the memory load line rides here now'); // mcp-fixture
        assert.ok(text.indexOf('lead with the verdict') < text.indexOf('Tool order'), 'the personal doc comes first');
        assert.match(text, /lead with the verdict/);
    }
    finally { p.rm(); }
});

test('the suggestion is sent once per project, and never once a doc exists', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const first = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(first.endsWith('\nThe user can rank their own with /capture-preferences tools.'), first);
        assert.ok(suggested(p), 'the marker is written');
        for (const source of ['startup', 'compact'])
        {
            const again = pushed(p.hook(start(sid(), source)));
            assert.match(again, /^Tool order/, source);
            assert.ok(!again.includes('/capture-preferences'), source);
        }
    }
    finally { p.rm(); }
    const q = project({ docs: { 'TOOLS-PREFERENCES.md': '# Tools preferences\n\nUpdated: 2026-10-24\n\n## T1 - Code navigation\n<!-- id: t1 -->\n- Job: navigation\n- Order: LSP > Grep\n' }, tools: true });
    try
    {
        const text = pushed(q.hook(start(sid(), 'startup')));
        assert.match(text, /^Tool order - the user's, from \.alfred\/docs\/preferences\/TOOLS-PREFERENCES\.md/);
        assert.ok(text.includes('- navigation (locate symbols, callers and types before reading or editing code): LSP > Grep.'), text);
        assert.ok(!text.includes('/capture-preferences'));
        assert.ok(!suggested(q));
    }
    finally { q.rm(); }
});

test('an unwritable state folder still prints the line', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        p.write('blocked', 'a file where the data root would be\n');
        const r = p.hook(start(sid(), 'startup'), { ALFRED_CODE_DATA_PATH: 'blocked' });
        assert.strictEqual(r.status, 0, r.stderr);
        const text = pushed(r);
        assert.match(text, /^Tool order/);
        assert.ok(text.endsWith('/capture-preferences tools.'), 'the suggestion prints with no marker to keep');
    }
    finally { p.rm(); }
});

test('every seat start carries its tools line; a judge also gets its code docs', () =>
{
    const p = project({ tools: true });
    try
    {
        const v = seatText(p.hook(seatStart('alfred-code:aspnet-verifier')));
        assert.ok(v.includes('Tool order - the stack\'s defaults'), v);
        assert.ok(!v.includes('ToolSearch'), 'a stack seat calls what its tools grant');
        // built-in tools only since 2026-10-24: the LSP and grep navigate, WebFetch reads a library's docs
        assert.match(v, /- navigation \([^)]*\): LSP > Grep\./, v);
        assert.match(v, /- documentation \([^)]*\): WebFetch\./, v);
        assert.match(v, /put behaviour on the type/, 'the judge is still handed the code docs');
        assert.ok(v.indexOf('put behaviour') < v.indexOf('Tool order'), 'the code docs come first');
        const e = seatText(p.hook(seatStart('alfred-code:evidence-gatherer')));
        assert.match(e, /^Tool order/);
        assert.doesNotMatch(e, /put behaviour on the type/, 'a gatherer gets the tools line only');
        assert.ok(!e.includes('- documentation'), 'its tools grant no documentation rank');
        p.write('.claude/agents/my-seat.md', '---\nname: my-seat\ntools: Grep, Read\n---\nbody\n');
        const own = seatText(p.hook(seatStart('my-seat')));
        assert.ok(own.includes('- navigation (locate symbols, callers and types before reading or editing code): Grep.'), `a project seat reads its own file: ${own}`);
    }
    finally { p.rm(); }
});

test('a project seat held as a folder <seat>/<seat>.md reads its own file, and the folder wins over a flat file', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        p.write('.claude/agents/folder-seat/folder-seat.md', '---\nname: folder-seat\ntools: Grep, Read\n---\nbody\n');
        const own = seatText(p.hook(seatStart('folder-seat')));
        assert.ok(own.includes('- navigation (locate symbols, callers and types before reading or editing code): Grep.'), `a folder seat reads its own file: ${own}`);
        p.write('.claude/agents/both-seat.md', '---\nname: both-seat\ntools: LSP, Read\n---\nbody\n');
        p.write('.claude/agents/both-seat/both-seat.md', '---\nname: both-seat\ntools: Grep, Read\n---\nbody\n');
        assert.ok(seatText(p.hook(seatStart('both-seat'))).includes('locate symbols, callers and types before reading or editing code): Grep.'), 'the folder is read first');
    }
    finally { p.rm(); }
});

test('a built-in seat gets the main session\'s line without the suggestion; the guide seats get none', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const text = seatText(p.hook(seatStart('general-purpose')));
        assert.ok(text.includes('Load: ToolSearch select:'), text);
        assert.ok(!text.includes('/capture-preferences'), text);
        assert.ok(!suggested(p), 'a seat never spends the suggestion');
        assert.ok(seatText(p.hook(seatStart('other-plugin:helper'))).includes(NAV_LOAD), 'another plugin\'s seat');
        for (const type of ['claude-code-guide', 'statusline-setup']) assert.strictEqual(p.hook(seatStart(type)).stdout, '', type);
    }
    finally { p.rm(); }
});

// R040: another plugin's seat is resolved through installed_plugins.json to its own definition, so one whose tools grant
// LSP is told to call it, not to load it; a plugin the registry does not hold stays on the main session's line.
test('a foreign seat granting LSP gets no Load clause', () =>
{
    const p = project({ docs: {}, tools: true });
    try
    {
        const install = path.join(p.config, 'plugins', 'cache', 'mkt', 'other-plugin', '1.0.0');
        fs.mkdirSync(path.join(install, 'agents'), { recursive: true });
        fs.writeFileSync(path.join(install, 'agents', 'helper.md'), '---\nname: helper\ndescription: x\ntools: Read, Grep, LSP\n---\nbody\n');
        fs.writeFileSync(path.join(p.config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
            'other-plugin@mkt': [{ scope: 'user', installPath: install, version: '1.0.0' }],
            'elsewhere@mkt': [{ scope: 'project', projectPath: path.join(p.config, 'another-project'), installPath: install, version: '1.0.0' }],
        } }));
        const text = seatText(p.hook(seatStart('other-plugin:helper')));
        assert.match(text, /- navigation \([^)]*\): LSP > Grep\./, text);
        assert.ok(!text.includes('Load:'), text);
        assert.ok(seatText(p.hook(seatStart('elsewhere:helper'))).includes('Load: ToolSearch select:'), 'another project\'s install reaches nothing here');
        assert.ok(seatText(p.hook(seatStart('unknown-plugin:helper'))).includes('Load: ToolSearch select:'), 'an unknown plugin keeps the main line');
    }
    finally { p.rm(); }
});

// R043b: the one suggestion is spent only by a line that carries it - a start whose tools line came back empty keeps it.
test('the suggestion is marked only when the line holds it', () =>
{
    const p = project({ docs: {}, tools: true });
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-lone-'));
    try
    {
        fs.cpSync(HOOKS, path.join(lone, 'hooks'), { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', 'skills', 'capture-preferences'), path.join(lone, 'skills', 'capture-preferences'), { recursive: true });
        fs.writeFileSync(path.join(lone, 'skills', 'capture-preferences', 'scripts', 'tool-adapters.json'), 'not json');
        const r = p.hook(start(sid(), 'startup'), {}, path.join(lone, 'hooks', 'preferences-session.js'));
        assert.strictEqual(r.status, 0, r.stderr);
        assert.ok(!pushed(r).includes('/capture-preferences'), pushed(r));
        assert.ok(!suggested(p), 'an empty line leaves the suggestion unspent');
        const next = pushed(p.hook(start(sid(), 'startup')));
        assert.ok(next.endsWith('\nThe user can rank their own with /capture-preferences tools.'), next);
        assert.ok(suggested(p), 'the start that shows it spends it');
    }
    finally { p.rm(); fs.rmSync(lone, { recursive: true, force: true }); }
});

test('a seat\'s own compaction re-sends its tools line', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS }, tools: true });
    try
    {
        const text = pushed(p.hook({ ...start(sid(), 'compact'), agent_id: 'agent-t4', agent_type: 'alfred-code:evidence-gatherer' }));
        assert.match(text, /^Tool order/);
        assert.ok(!text.includes('lead with the verdict'), 'the personal doc stays the main session\'s');
        assert.ok(!text.includes('/capture-preferences'));
        assert.strictEqual(p.hook({ ...start(sid(), 'compact'), agent_id: 'agent-t4' }).stdout, '', 'no agent type: nothing to resolve');
    }
    finally { p.rm(); }
});

test('preferences-session:tools switches the line off and nothing else', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, tools: true });
    try
    {
        const off = { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' };
        const text = pushed(p.hook(start(sid(), 'startup'), off));
        assert.match(text, /^The user's personal preferences/);
        assert.ok(!suggested(p), 'nor is the suggestion spent');
        const v = seatText(p.hook(seatStart('alfred-code:aspnet-verifier'), off));
        assert.match(v, /^The user's code preferences/);
        assert.strictEqual(p.hook(seatStart('alfred-code:evidence-gatherer'), off).stdout, '');
    }
    finally { p.rm(); }
});

test('a missing tools.js leaves every other push as it was', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL }, tools: true });
    const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-lone-'));
    try
    {
        // the hook with no ../skills beside it: an install whose capture-preferences copy is gone
        const file = path.join(lone, 'hooks', 'preferences-session.js');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.copyFileSync(HOOK, file);
        for (const part of ['preferences-session-command.mts', 'hook-lock.mts', 'hook-lock-constants.mts', ...partsOf('preferences-session')]) fs.copyFileSync(path.join(HOOKS, part), path.join(path.dirname(file), part));
        const r = p.hook(start(sid(), 'startup'), {}, file);
        assert.strictEqual(r.status, 0, r.stderr);
        assert.match(pushed(r), /^The user's personal preferences/);
        assert.match(seatText(p.hook(seatStart('alfred-code:aspnet-verifier'), {}, file)), /^The user's code preferences/);
    }
    finally { p.rm(); fs.rmSync(lone, { recursive: true, force: true }); }
});
