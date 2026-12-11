// tools-order suite, part 'memory-docs' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { TOOLS, DOC_REL, STACK, MEM_DEFAULT, settingsAt, OLD, shownAt, docsSandbox, CAN_GIT } from './tools-order-fixture.mts';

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
const OLD_SHOWN = OLD.split(path.sep).join('/');
const IN_GIT = "memory: docs - Claude Code's own memory, in .alfred/docs/memory/ (committed with the docs)";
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
