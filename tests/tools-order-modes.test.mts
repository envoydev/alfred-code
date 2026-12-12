// tools-order suite, part 'modes' - the setup the parts share is in tools-order-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';
import { TOOLS, DOC_REL, STACK, sandbox, server, SERENA_ONLY, NO_PLUGINS, MEM_DEFAULT, settingsAt, type Sandbox } from './tools-order-fixture.mts';

// What navigation each actor gets, said plainly for init, configure and status (spec N1-N3); the memory lines lead.
const navLine = (s: Sandbox) => tools.modeLines({ projectRoot: s.root, env: s.env }).find((l: string) => l.startsWith('navigation: '));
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
