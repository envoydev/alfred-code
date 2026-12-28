// hook-prelude-gates.test.mts - the prelude's gates: ALFRED_CODE_HOOKS_OFF and its part switches, the plugin copy that steps aside
// for a copied twin, the profiles, the core entry's header and the plugin-launched stand-down.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { PRELUDE, legacyRun, project, tempDir, type Env } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = prelude;
const { coreEntry } = await import('../scripts/build-marketplace.mts');
const dispatcher = await import('../stack/hooks/shell-guards-command.mts');
const { BRAND } = await import('../scripts/install/brand.mts');

// A copied twin's wiring as the copy route writes it (HK-02): every row the core's own entry wires the file on, under the
// copied command - quoted, or the bare spelling earlier installs wrote.
const wiring = (file: string, { quoted = true }: { quoted?: boolean } = {}) =>
{
    const command = quoted ? `"$CLAUDE_PROJECT_DIR/.claude/hooks/${file}"` : `$CLAUDE_PROJECT_DIR/.claude/hooks/${file}`;
    const hooks: Record<string, unknown[]> = {};
    for (const [event, blocks] of Object.entries(coreEntry().hooks))
        for (const block of blocks)
            if (block.hooks.some((h) => [h.command, ...(h.args || [])].join(' ').split(/\s+/).some((w) => w.replace(/"/g, '').endsWith(`/${file}`))))
                (hooks[event] = hooks[event] || []).push({ ...(block.matcher ? { matcher: block.matcher } : {}), hooks: [{ type: 'command', command, timeout: 10 }] });
    return JSON.stringify({ hooks });
};

test('ALFRED_CODE_HOOKS_OFF names hooks exactly, with or without the .js suffix', () => {
    const env = { ALFRED_CODE_HOOKS_OFF: 'guard-secret-value, docs-session.js' };
    assert.strictEqual(hookDisabled('guard-secret-value', env), true);
    assert.strictEqual(hookDisabled('guard-secret-value.js', env), true);
    assert.strictEqual(hookDisabled('docs-session', env), true);
    assert.strictEqual(hookDisabled('GUARD-SECRET-VALUE', env), true, 'case is not a way to miss');
    assert.strictEqual(hookDisabled('guard-secret', env), false, 'a prefix is NOT a match');
    assert.strictEqual(hookDisabled('guard-secret-value-extra', env), false);
    assert.strictEqual(hookDisabled('guard-stop-contract', env), false);
});

// The env audit of 2026-10-21: a hook's PART is switched off as `<hook>:<part>` in the same csv. The old per-part key at
// `0` still turns it off for the 2.x line - an update folds it into the csv, and a plugin update can land first.
test('partOff reads <hook>:<part> from ALFRED_CODE_HOOKS_OFF, exactly, and the old key at 0', () => {
    const on = (env: Env) => partOff('docs-session', 'gate', env);
    assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: 'docs-session:gate' }), true);
    assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: 'communication-reminder, Docs-Session.js:GATE ' }), true, 'case, space and .js are not a way to miss');
    assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: 'docs-session:ga' }), false, 'a prefix is NOT a match');
    assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: 'docs-session:block' }), false, 'another part');
    assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: 'other-hook:gate' }), false, 'another hook');
    assert.strictEqual(on({ ALFRED_CODE_DOCS_GATE: '0' }), true, 'the old key at 0, read for the 2.x line');
    assert.strictEqual(on({ ALFRED_CODE_DOCS_GATE: '1' }), false);
    for (const value of [undefined, '', ' , '])
        assert.strictEqual(on({ ALFRED_CODE_HOOKS_OFF: value }), false, `HOOKS_OFF ${JSON.stringify(value)}`);
    assert.strictEqual(hookDisabled('docs-session', { ALFRED_CODE_HOOKS_OFF: 'docs-session:gate' }), false, 'a part entry never switches the whole hook off');
    assert.deepStrictEqual(Object.keys(PART_SWITCHES).sort(), ['docs-session:ask', 'docs-session:block', 'docs-session:gate',
        'guard-stop-contract:done', 'guard-stop-contract:rotate', 'guard-ungated-commit:push']);
    assert.strictEqual(PART_SWITCHES['guard-ungated-commit:push'], 'PUSH_GATE');
});

test('an empty, absent or junk ALFRED_CODE_HOOKS_OFF disables nothing', () => {
    for (const value of [undefined, '', '   ', ',', ' , , '])
        assert.strictEqual(hookDisabled('guard-secret-value', { ALFRED_CODE_HOOKS_OFF: value }), false,
            `value ${JSON.stringify(value)} must disable nothing`);
});

test('a COPIED hook never yields - only the plugin copy steps aside', () => {
    const dir = project(wiring('guard-secret-value.js'));
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', { CLAUDE_PROJECT_DIR: dir }), false,
        'no CLAUDE_PLUGIN_ROOT means this IS the copied hook');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('the plugin copy yields when the project still wires its own twin, and only then', () => {
    const dir = project(wiring('guard-secret-value.js'), ['guard-secret-value.js']);
    const env = { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: '/somewhere/plugin' };
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', env), true);
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value', env), true, 'the suffix is optional');
    assert.strictEqual(yieldToCopiedTwin('guard-stop-contract.js', env), false,
        'a different hook being wired is not this hook being wired');
    fs.rmSync(dir, { recursive: true, force: true });
});

// M4 (Task 16 review, R54): a LOCAL-scope copy-route install wires its hooks in settings.local.json -
// a plugin copy beside it that read settings.json alone fired every guard twice.
test('the plugin copy yields to a twin wired in settings.local.json too (M4)', () => {
    const dir = project(JSON.stringify({ env: {} }), ['guard-secret-value.js']);
    fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), wiring('guard-secret-value.js'));
    const env = { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: '/somewhere/plugin' };
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', env), true);
    assert.strictEqual(yieldToCopiedTwin('guard-stop-contract.js', env), false);
    fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{ not json');
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', env), false, 'a malformed local file fails open');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('an unquoted legacy wiring counts too - both spellings shipped', () => {
    const dir = project(wiring('guard-stop-contract.js', { quoted: false }), ['guard-stop-contract.js']);
    assert.strictEqual(yieldToCopiedTwin('guard-stop-contract.js', { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: '/p' }), true);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('a hook wired from somewhere else is not a twin', () => {
    const dir = project(JSON.stringify({
        hooks: { Stop: [{ hooks: [{ type: 'command', command: '/Users/someone/own-hooks/guard-stop-contract.js' }] }] },
    }));
    assert.strictEqual(yieldToCopiedTwin('guard-stop-contract.js', { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: '/p' }), false,
        'the user may run their own copy of a same-named hook, and the plugin must not go silent for it');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('both gates FAIL OPEN - a missing, empty or malformed settings file yields nothing and throws nothing', () => {
    const plugin = '/somewhere/plugin';
    for (const body of [null, '', '{', '{"hooks": null}', '[]', 'null'])
    {
        const dir = project(body);
        assert.doesNotThrow(() => yieldToCopiedTwin('guard-secret-value.js', { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: plugin }),
            `body ${JSON.stringify(body)} must not throw`);
        assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', { CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: plugin }), false,
            `body ${JSON.stringify(body)} must not silence the plugin hook`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.strictEqual(yieldToCopiedTwin('guard-secret-value.js', { CLAUDE_PLUGIN_ROOT: plugin }), false,
        'no project dir at all is not a reason to go silent');
});

// GATE 5 - the hook profile. The core's `hook_profile` userConfig reaches every plugin hook as
// CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; the project's csv still wins over it.
const PROFILE = 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE';
const EVERY_HOOK = ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-web-command', 'guard-read-whole-file', 'guard-ungated-commit',
    'guard-stop-contract', 'guard-cross-project-write', 'docs-session', 'history-session', 'check-turn-build', 'rules-session'];

test('profile minimal keeps only the four protective guards (rm, secret, force-push, web-command); every other hook stands down', () => {
    const { PROTECTIVE } = prelude;
    for (const hook of EVERY_HOOK)
        assert.strictEqual(standDown(hook, { [PROFILE]: 'minimal' }, ['node', 'x.js']), !PROTECTIVE.has(hook) && hook !== 'rules-session', hook);
    assert.strictEqual(standDown('guard-catastrophic-rm.js', { [PROFILE]: ' Minimal ' }, ['node', 'x.js']), false, 'case, space and the suffix are read like the csv');
    assert.strictEqual(standDown('docs-session', { [PROFILE]: ' Minimal ' }, ['node', 'x.js']), true);
    assert.strictEqual(standDown('guard-read-whole-file', { [PROFILE]: 'minimal' }, ['node', 'guard-read-whole-file.js', '--flag']), false, 'a CLI is never gated');
});

test('profile standard, absent, empty or unknown changes nothing - today\'s set', () => {
    for (const value of [undefined, '', 'standard', 'STANDARD', 'maximal', 'off', '0'])
        for (const hook of EVERY_HOOK)
            assert.strictEqual(standDown(hook, { [PROFILE]: value }, ['node', 'x.js']), false, `${hook} under ${JSON.stringify(value)}`);
});

test('profile strict turns the seeded-off Stop build check on, and nothing else changes', () => {
    const { switchOn } = prelude;
    assert.strictEqual(switchOn('TURN_CHECK', { [PROFILE]: 'strict', ALFRED_CODE_TURN_CHECK: '0' }), true, 'the seeded 0 is overridden');
    assert.strictEqual(switchOn('TURN_CHECK', { [PROFILE]: 'strict' }), true);
    assert.strictEqual(switchOn('TURN_CHECK', { ALFRED_CODE_TURN_CHECK: '0' }), false, 'standard reads the setting');
    assert.strictEqual(switchOn('TURN_CHECK', { ALFRED_CODE_TURN_CHECK: '1' }), true);
    assert.strictEqual(switchOn('TURN_CHECK', { [PROFILE]: 'minimal', ALFRED_CODE_TURN_CHECK: '0' }), false);
    assert.strictEqual(switchOn('INSTRUMENT', { [PROFILE]: 'strict', ALFRED_CODE_INSTRUMENT: '0' }), false, 'instrumentation is measurement, not a check - strict leaves it');
    for (const hook of EVERY_HOOK) assert.strictEqual(standDown(hook, { [PROFILE]: 'strict' }, ['node', 'x.js']), false, hook);
});

test('the project csv still wins over every profile', () => {
    assert.strictEqual(standDown('check-turn-build', { [PROFILE]: 'strict', ALFRED_CODE_HOOKS_OFF: 'check-turn-build' }, ['node', 'x.js']), true, 'strict cannot turn a csv-off hook back on');
    assert.strictEqual(standDown('guard-catastrophic-rm', { [PROFILE]: 'minimal', ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' }, ['node', 'x.js']), true, 'minimal keeps no guard the csv switched off');
    assert.strictEqual(standDown('guard-secret-value', { [PROFILE]: 'minimal', ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' }, ['node', 'x.js']), false);
    assert.strictEqual(standDown('docs-session', { [PROFILE]: 'standard', ALFRED_CODE_HOOKS_OFF: 'docs-session' }, ['node', 'x.js']), true);
});

test('the profile the prelude reads is the userConfig key the core entry declares, with the same three options', () => {
    const { HOOK_PROFILES } = prelude;
    const field = coreEntry().userConfig && coreEntry().userConfig.hook_profile;
    assert.ok(field, 'the core entry declares hook_profile');
    // Review finding 2: no `options` picker (an older CLI cannot load a plugin declaring one) - the
    // description names the three values the prelude knows instead.
    assert.ok(!Object.hasOwn(field, 'options'));
    for (const value of HOOK_PROFILES) assert.match(field.description, new RegExp(`\\b${value}\\b`));
    assert.strictEqual(field.default, 'standard');
    assert.strictEqual(field.type, 'string');
    assert.strictEqual(`CLAUDE_PLUGIN_OPTION_${'hook_profile'.toUpperCase()}`, PROFILE, 'the docs export <KEY> uppercased');
});

test('envOf: the ALFRED_CODE_ value answers, and an empty one reads as unset', () => {
    const { envOf } = prelude;
    assert.strictEqual(envOf({ ALFRED_CODE_CORRECTION_NUDGE: 'inject' }, 'CORRECTION_NUDGE'), 'inject');
    assert.strictEqual(envOf({ ALFRED_CODE_CORRECTION_NUDGE: '' }, 'CORRECTION_NUDGE'), undefined);
    assert.strictEqual(envOf({}, 'CORRECTION_NUDGE'), undefined);
    assert.strictEqual(envOf({ CORRECTION_NUDGE: 'log' }, 'CORRECTION_NUDGE'), undefined, 'only the prefixed key answers');
});

test('the prelude reads process.env when no env is handed in', () => {
    const before = process.env.ALFRED_CODE_HOOKS_OFF;
    process.env.ALFRED_CODE_HOOKS_OFF = 'communication-reminder';
    try { assert.strictEqual(hookDisabled('communication-reminder'), true); }
    finally { if (before === undefined) delete process.env.ALFRED_CODE_HOOKS_OFF; else process.env.ALFRED_CODE_HOOKS_OFF = before; }
});

// guard-secret-value.js is also the sanctioned CLI for reading a credential's PRESENCE, and
// docs.js / memory.js are run by path from 22 shared bodies. Switching a guard off must not take
// its CLI away - a hook invocation never carries an argument, so a leading flag means CLI.
test('a --flag invocation is never gated, however the env reads', () => {
    const env = { ALFRED_CODE_HOOKS_OFF: 'guard-secret-value', CLAUDE_PLUGIN_ROOT: '/p', CLAUDE_PROJECT_DIR: '/x' };
    assert.strictEqual(standDown('guard-secret-value', env, ['node', 'guard-secret-value.js', '--presence', '/tmp/f']), false);
    assert.strictEqual(standDown('guard-secret-value', env, ['node', 'guard-secret-value.js', '--redacted-env']), false);
    assert.strictEqual(standDown('guard-secret-value', env, ['node', 'guard-secret-value.js']), true, 'the hook route is still gated');
});

// The core's plugin root, as the CLI caches it, and a set-up project (its stamp written) holding the
// project settings a case hands it.
const CORE_ROOT = path.join('/cfg', 'plugins', 'cache', 'envoydev', 'alfred-code', '2.0.0');
function scopes({ project }: { project?: string } = {})
{
    const dir = tempDir('prelude-scope-');
    const repo = path.join(dir, 'repo');
    const acct = path.join(dir, 'acct');
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    // A project the stack was set up in - the never-set-up gate is its own case below.
    fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
    fs.mkdirSync(acct);
    if (project !== undefined) fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), project);
    return { dir, repo, acct, env: (root = CORE_ROOT) => ({ CLAUDE_PLUGIN_ROOT: root, CLAUDE_PROJECT_DIR: repo, CLAUDE_CONFIG_DIR: acct }) };
}

// A real hook, run the way the entry launches it: the file the core's command names, under a plugin
// root. guard-protected-force-push denies (exit 2) a force-push to main.
function coreCommand(file: string)
{
    // Exec form: the line is node plus its args - the script, then the dispatcher's guard names.
    const all = Object.values(coreEntry().hooks).flat().flatMap((g) => g.hooks).map((h) => [h.command, ...(h.args || [])].join(' '));
    const own = all.find((c) => c.includes(`/stack/hooks/${file}`));
    if (own) return own;
    // A shell guard with no launch of its own runs inside the dispatcher: fire it there, alone.
    const name = file.replace(/\.js$/, '');
    const via = dispatcher.GUARDS.includes(name) && all.find((c) => c.includes(`/stack/hooks/${dispatcher.SELF}.js`));
    return via ? `${via} ${name}` : undefined;
}
function fire(file: string, env: Env)
{
    const command = coreCommand(file);
    assert.ok(command !== undefined, `${file} has no launch line in the core entry`);
    const [, script, ...args] = command.split(/\s+/).filter(Boolean);
    assert.ok(script !== undefined, `${file}'s launch line names no script`);
    const rel = script.replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\//, '');
    const clean = { PATH: process.env.PATH, HOME: env.CLAUDE_CONFIG_DIR || os.tmpdir(), ...env };
    return legacyRun(spawnSync(process.execPath, [path.join(import.meta.dirname, '..', rel), ...args], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push --force origin main' }, session_id: 's' }), env: clean, encoding: 'utf8',
    }));
}

// Review M4: the prelude runs from `.claude/hooks/` with no `scripts/install/` beside it, so it retypes
// the core's name - this is what keeps it the installer's.
test('the plugin name the prelude retypes is the one brand.mts owns', () => {
    const { CORE_PLUGIN } = prelude;
    assert.strictEqual(CORE_PLUGIN, BRAND.core);
});

// Review M2: a hook's header points at the prelude's, so a new gate cannot leave one stale list per hook.
test('every hook points at the prelude header for its gates instead of listing them', () => {
    const dir = path.dirname(PRELUDE);
    assert.ok((fs.readFileSync(PRELUDE, 'utf8').match(/^\/\/ GATE \d+ - /gm) || []).length >= 3, 'the prelude header lists the gates');
    const hooks = fs.readdirSync(dir).filter((f) => /\.(js|mts)$/.test(f) && fs.readFileSync(path.join(dir, f), 'utf8').includes('STACK HOOK GATES'));
    assert.ok(hooks.length >= 17, `every wired hook carries the marker: ${hooks.length}`);
    for (const file of hooks)
    {
        const text = fs.readFileSync(path.join(dir, file), 'utf8');
        assert.match(text, /STACK HOOK GATES - they live in hook-prelude\.mts, whose header lists them/, file);
        // A part's own switch is named where the hook says how to turn that part off (`<hook>:<part> in
        // ALFRED_CODE_HOOKS_OFF`, hook-prelude.mts partOff) - that is no gate list, so the phrase is taken out first.
        const own = text.replace(/`?[\w<>-]+:[\w<>-]+`? in ALFRED_CODE_HOOKS_OFF/g, '');
        assert.doesNotMatch(own, /both live in hook-prelude|migration window|ALFRED_CODE_HOOKS_OFF/, `${file} lists the gates itself`);
    }
});

// The copy route (ALFRED_CODE_HOOKS_VIA_PLUGIN=false) keeps copying and wiring the hooks while the
// core, on for the skills, now carries them too - both would fire (S15). The core's copy stands down
// through the existing migration-window gate.
test('a core-carried hook stands down while the project wires its copied twin (the copy route)', () => {
    // the copy route wires the copied dispatcher, which runs the force-push guard (HK-02: its file on disk, its own row)
    const s = scopes({ project: wiring('shell-guards.js') });
    fs.mkdirSync(path.join(s.repo, '.claude', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(s.repo, '.claude', 'hooks', 'shell-guards.js'), '// copied\n');
    const twin = fire('guard-protected-force-push.js', s.env(CORE_ROOT));
    assert.strictEqual(twin.status, 0, twin.stderr);
    // Node 23.6.0 to 24.2 says type stripping is experimental on stderr: that text is Node's, not the hook's
    const said = twin.stderr.replace(/^\(node:\d+\) ExperimentalWarning: Type Stripping [^\n]*\n(\(Use `node --trace-warnings[^\n]*\n)?/gm, '');
    assert.strictEqual(twin.stdout + said, '', 'the core copy says nothing - the project copy is the one that denies');
    const plugin = scopes({});
    assert.strictEqual(fire('guard-protected-force-push.js', plugin.env(CORE_ROOT)).status, 2, 'the plugin route: the core copy is the guard');
});

// GATE 4 - a project never set up. A user-scope core enables every hook in EVERY repo the user
// opens; one with no install record gets nothing written and nothing enforced (R54, Task 16 review
// M8). A copied hook (no plugin root) is set up by definition - the project wired it.
test('a plugin-launched hook stands down in a project with no install record, and only there', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-unset-'));
    const env = { CLAUDE_PLUGIN_ROOT: '/cfg/plugins/cache/envoydev/alfred-code/2.0.0', CLAUDE_PROJECT_DIR: dir };
    try
    {
        assert.strictEqual(neverSetUp(env), true, 'no .claude at all');
        assert.strictEqual(standDown('history-session', env, ['node', 'x.js']), true, 'standDown carries the gate');
        fs.mkdirSync(path.join(dir, '.alfred', 'docs'), { recursive: true });
        assert.strictEqual(neverSetUp(env), true, 'a .claude/ of the user\'s own is no install record');
        for (const record of [['alfred-code.stamp'], ['hooks', 'docs.js']])
        {
            const file = path.join(dir, '.claude', ...record);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, '');
            assert.strictEqual(neverSetUp(env), false, `${record.join('/')} marks the project set up`);
            assert.strictEqual(standDown('history-session', env, ['node', 'x.js']), false);
            fs.rmSync(file);
        }
        assert.strictEqual(neverSetUp({ CLAUDE_PROJECT_DIR: dir }), false, 'a copied hook is set up by definition');
        assert.strictEqual(neverSetUp({ CLAUDE_PLUGIN_ROOT: env.CLAUDE_PLUGIN_ROOT }), false, 'no project dir - run');
        assert.strictEqual(standDown('guard-secret-value', env, ['node', 'guard-secret-value.js', '--presence', '/tmp/f']), false, 'a CLI is never gated');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
