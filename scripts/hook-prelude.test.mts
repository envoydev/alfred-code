import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync, execFileSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from './hook-test-env.mts';

const require = createRequire(import.meta.url);
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();

type Prelude = typeof import('../stack/hooks/hook-prelude.mts');
type Env = Record<string, string | undefined>;
// legacyBlock keeps the shape of the run it is given; every spawn here asks for utf8, so its streams are text
const legacyRun = (run: SpawnSyncReturns<string>): SpawnSyncReturns<string> => legacyBlock(run) as SpawnSyncReturns<string>;
const PRELUDE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = require(PRELUDE) as Prelude;
// Loaded after isolateHookSuite() and the prelude, as the CommonJS requires were: a static import is hoisted above them.
const { coreEntry } = require('./build-marketplace.mts') as typeof import('./build-marketplace.mts');
let preludeLoads = 0;

// `twins`: copied hook files put on disk in `.claude/hooks/` (HK-02: a twin with no file is none).
function project(settings: string | null, twins: string[] = [])
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-'));
    fs.mkdirSync(path.join(dir, '.claude', 'hooks'), { recursive: true });
    if (settings !== null) fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), settings);
    for (const file of twins) fs.writeFileSync(path.join(dir, '.claude', 'hooks', file), '// copied\n');
    return dir;
}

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
const EVERY_HOOK = ['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-read-whole-file', 'guard-ungated-commit',
    'guard-stop-contract', 'guard-cross-project-write', 'docs-session', 'history-session', 'check-turn-build', 'rules-session'];

test('profile minimal keeps only the rm, secret and force-push guards; every other hook stands down', () => {
    const { PROTECTIVE } = require(PRELUDE) as Prelude;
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
    const { switchOn } = require(PRELUDE) as Prelude;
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
    const { HOOK_PROFILES } = require(PRELUDE) as Prelude;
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
    const { envOf } = require(PRELUDE) as Prelude;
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-scope-'));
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
const dispatcher = require('../stack/hooks/shell-guards-command.mts') as typeof import('../stack/hooks/shell-guards-command.mts');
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
    const { BRAND } = require('./install/brand.mts') as typeof import('./install/brand.mts');
    const { CORE_PLUGIN } = require(PRELUDE) as Prelude;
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
    assert.strictEqual(twin.stdout + twin.stderr, '', 'the core copy says nothing - the project copy is the one that denies');
    fs.rmSync(s.dir, { recursive: true, force: true });
    const plugin = scopes({});
    assert.strictEqual(fire('guard-protected-force-push.js', plugin.env(CORE_ROOT)).status, 2, 'the plugin route: the core copy is the guard');
    fs.rmSync(plugin.dir, { recursive: true, force: true });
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

// C1 (Task 18a review): the stamp is machine-local and `.claude/` is ignored, so a `git worktree add`
// checkout - Claude Code's own `.claude/worktrees/<n>` included - carries no record of its own. Its
// `.git` FILE names the main checkout, whose record counts; a session opened in a subdirectory walks
// up to its top level first. Read from files alone - a hook never spawns git here.
const UNSET_ROOT = '/cfg/plugins/cache/envoydev/alfred-code/2.0.0';
function repoWithWorktree({ stamp = true } = {})
{
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-wt-')));
    const main = path.join(base, 'main');
    fs.mkdirSync(main);
    fs.writeFileSync(path.join(base, 'gitconfig'), '');
    const gitEnv = { PATH: process.env.PATH, HOME: base, GIT_CONFIG_GLOBAL: path.join(base, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...a: string[]) => execFileSync('git', a, { cwd: main, env: gitEnv, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(main, '.gitignore'), '.claude/\n');
    git('add', '.gitignore');
    git('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '-m', 'start');
    if (stamp)
    {
        fs.mkdirSync(path.join(main, '.claude'));
        fs.writeFileSync(path.join(main, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
    }
    const wt = path.join(base, 'wt');
    git('worktree', 'add', '-q', '-b', 'wt', wt);
    return { base, main, wt, git };
}
const unsetEnv = (dir: string) => ({ CLAUDE_PLUGIN_ROOT: UNSET_ROOT, CLAUDE_PROJECT_DIR: dir });
const HOOK_FILE = (file: string) => path.join(import.meta.dirname, '..', 'stack', 'hooks', file);
function fireIn(file: string, dir: string, toolInput: unknown, toolName = 'Bash', more: Record<string, unknown> = {})
{
    return legacyRun(fireRaw(file, dir, toolInput, toolName, more));
}
// the hook's own answer, an ask or a deny read as it is printed
function fireRaw(file: string, dir: string, toolInput: unknown, toolName = 'Bash', more: Record<string, unknown> = {})
{
    return (spawnSync(process.execPath, [HOOK_FILE(file)], {
        input: JSON.stringify({ session_id: 's', cwd: dir, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, ...more }),
        env: { PATH: process.env.PATH, HOME: path.join(os.tmpdir(), 'prelude-no-home'), ...unsetEnv(dir) }, encoding: 'utf8',
    }));
}

test('a git worktree of a set-up repo is set up - its guards stay on under a user-scope core (C1)', () => {
    const { base, main, wt, git } = repoWithWorktree();
    try
    {
        assert.ok(fs.statSync(path.join(wt, '.git')).isFile() && !fs.existsSync(path.join(wt, '.claude')), 'a worktree: a .git FILE, no record of its own');
        assert.strictEqual(neverSetUp(unsetEnv(wt)), false, 'the main checkout\'s stamp counts');
        const deep = path.join(wt, 'src', 'deep');
        fs.mkdirSync(deep, { recursive: true });
        assert.strictEqual(neverSetUp(unsetEnv(deep)), false, 'a subdirectory launch walks up to the worktree, then to the main checkout');
        const inner = path.join(main, '.claude', 'worktrees', 'feat');
        git('worktree', 'add', '-q', '-b', 'feat', inner);
        assert.strictEqual(neverSetUp(unsetEnv(inner)), false, 'Claude Code\'s own .claude/worktrees/<n> checkout');
        assert.strictEqual(standDown('guard-unapproved-dispatch', unsetEnv(wt), ['node', 'x.js']), false);
        // End to end, the way the core launches them: a protective guard and an ordinary one both deny.
        const rm = fireIn('guard-catastrophic-rm.js', wt, { command: 'rm -rf ~' });
        assert.strictEqual(rm.status, 2, `rm -rf ~ in the worktree must be blocked: ${rm.stdout}${rm.stderr}`);
        const dispatch = fireIn('guard-unapproved-dispatch.js', wt, { subagent_type: 'aspnet-implementer', prompt: 'x' }, 'Agent');
        assert.strictEqual(dispatch.status, 2, `an unapproved implementer in the worktree must be blocked: ${dispatch.stderr}`);
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a worktree of a repo never set up is not set up either, and a .git file that names nothing fails to the project alone (C1)', () => {
    const { base, wt } = repoWithWorktree({ stamp: false });
    try
    {
        assert.strictEqual(neverSetUp(unsetEnv(wt)), true, 'no record in the worktree or the main checkout');
        assert.strictEqual(standDown('guard-unapproved-dispatch', unsetEnv(wt), ['node', 'x.js']), true);
        // A worktree whose gitdir lost its commondir (older git, hand-made) still reaches <main>/.git/worktrees/<n>/../..
        const gitdirLine = fs.readFileSync(path.join(wt, '.git'), 'utf8').match(/^gitdir:\s*(.+)$/m);
        assert.ok(gitdirLine?.[1] !== undefined, 'the worktree\'s .git file names its gitdir');
        const gitdir = gitdirLine[1].trim();
        fs.rmSync(path.join(gitdir, 'commondir'));
        fs.mkdirSync(path.join(base, 'main', '.claude'));
        fs.writeFileSync(path.join(base, 'main', '.claude', 'alfred-code.stamp'), '');
        assert.strictEqual(neverSetUp(unsetEnv(wt)), false, 'the worktrees/<n> layout names the main checkout');
        // Junk in the .git file: only the project's own .claude/ is read, and it has no record. Removed
        // before each write: Git for Windows marks it Hidden, and a Hidden file refuses an overwrite (EPERM).
        const rewrite = (text: string) => { fs.rmSync(path.join(wt, '.git'), { force: true }); fs.writeFileSync(path.join(wt, '.git'), text); };
        rewrite('not a gitdir line\n');
        assert.strictEqual(neverSetUp(unsetEnv(wt)), true);
        rewrite('gitdir: /nowhere/at/all\n');
        assert.strictEqual(neverSetUp(unsetEnv(wt)), true);
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// R86 (the coordinator's ruling on Task 18a): three guards stop what cannot be undone - a recursive
// rm of an unrecoverable target, a credential value read into the transcript, a force-push over a
// protected branch - and in a repo never set up a user-scope core is the only guard it has. They stay
// live there and skip their block row, so R54 still holds: nothing is written. Every other hook
// stands down. ALFRED_CODE_HOOKS_OFF still switches any of them off. The desktop exec gate that joined them
// (final review IM2) left in complexity stage 1 (B12).
test('in a repo never set up the protective guards stay live and write nothing; every other hook stands down (R86)', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-r86-')));
    const env = unsetEnv(dir);
    try
    {
        const { PROTECTIVE } = require(PRELUDE) as Prelude;
        assert.deepStrictEqual([...PROTECTIVE].sort(), ['guard-catastrophic-rm', 'guard-protected-force-push', 'guard-secret-value']);
        for (const hook of ['guard-catastrophic-rm', 'guard-secret-value.js', 'guard-protected-force-push'])
            assert.strictEqual(standDown(hook, env, ['node', 'x.js']), false, `${hook} stays live`);
        for (const hook of ['guard-ungated-commit', 'guard-cross-project-write', 'guard-fresh-session-start', 'history-session', 'docs-session'])
            assert.strictEqual(standDown(hook, env, ['node', 'x.js']), true, `${hook} stands down`);
        assert.strictEqual(standDown('guard-catastrophic-rm', { ...env, ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' }, ['node', 'x.js']), true, 'the csv still wins');

        const rm = fireIn('guard-catastrophic-rm.js', dir, { command: 'rm -rf ~' });
        assert.strictEqual(rm.status, 2, `rm -rf ~ blocked: ${rm.stderr}`);
        const push = fireIn('guard-protected-force-push.js', dir, { command: 'git push --force origin main' });
        assert.strictEqual(push.status, 2, `a force-push to main blocked: ${push.stderr}`);
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ env: { SENTRY_ACCESS_TOKEN: 'x0'.repeat(20) } }));
        const secret = fireIn('guard-secret-value.js', dir, { file_path: path.join(dir, 'config.json') }, 'Read', { permission_mode: 'bypassPermissions' });
        assert.strictEqual(secret.status, 2, `a credential file read blocked: ${secret.stderr}`);
        const asked = fireRaw('guard-secret-value.js', dir, { file_path: path.join(dir, 'config.json') }, 'Read', { permission_mode: 'default' });
        assert.match(asked.stdout, /"permissionDecision":"deny"/, 'an attended session is sent to the redacted view there too: the Read is a route block, never a prompt (guard prompt classes)');
        assert.match(asked.stdout, /Not asked - take this route instead: .*--redacted/, 'the route is the guard\'s own redacted view');
        assert.ok(!fs.existsSync(path.join(dir, '.claude')) && !fs.existsSync(path.join(dir, '.alfred')), 'three blocks, no block row - nothing written into a repo never set up');

        // Positive control: once set up, the same block writes its row.
        fs.mkdirSync(path.join(dir, '.claude'));
        fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), '');
        assert.strictEqual(fireIn('guard-catastrophic-rm.js', dir, { command: 'rm -rf ~' }).status, 2);
        assert.ok(fs.existsSync(path.join(dir, '.alfred', 'statistics', 'hook-blocks', 's.jsonl')), 'a set-up repo records the block');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// M9: under a user-scope core a repo never set up lists every seat the core carries, so an implementer
// can be dispatched there too - and the dispatch guard stood down with every other non-protective hook,
// leaving that dispatch with no approval gate. The implementer check stays live there, for the core's own
// spelling only (a bare `*-implementer` in a repo the stack never touched is not its seat), writing no
// block row (R54); the rest of the guard - the generic-seat and symbol rules - still stands down.
test('M9 in a repo never set up the dispatch guard still gates an alfred-code implementer, and writes nothing', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-m9-')));
    try
    {
        const implementer = fireIn('guard-unapproved-dispatch.js', dir, { subagent_type: 'alfred-code:aspnet-implementer', prompt: 'build it' }, 'Agent');
        assert.strictEqual(implementer.status, 2, `an unapproved core implementer must be blocked: ${implementer.stderr}`);
        assert.match(implementer.stderr, /without an approval gate/);
        for (const input of [
            { subagent_type: 'aspnet-implementer', prompt: 'x' },                       // not the core's spelling: the project's own
            { subagent_type: 'alfred-code:aspnet-verifier', prompt: 'x' },               // a verifier was never gated
            { subagent_type: 'Explore', prompt: 'who calls OrderService.Place?' },       // the symbol rule stands down
            { subagent_type: 'general-purpose', prompt: 'x' },
        ])
        {
            const r = fireIn('guard-unapproved-dispatch.js', dir, input, 'Agent');
            assert.strictEqual(r.status, 0, `${input.subagent_type}: ${r.stderr}`);
            assert.strictEqual(r.stdout, '', `${input.subagent_type}: nothing rewritten in a repo never set up`);
        }
        assert.ok(!fs.existsSync(path.join(dir, '.alfred')), 'a block, and no block row - nothing written into a repo never set up');

        // The flow's approval opens it, as anywhere.
        fs.mkdirSync(path.join(dir, '.alfred', 'docs', 'flow'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.alfred', 'docs', 'flow', 'APPROVAL'), 'APPROVED plan-1 - "go"\n');
        assert.strictEqual(fireIn('guard-unapproved-dispatch.js', dir, { subagent_type: 'alfred-code:aspnet-implementer', prompt: 'x' }, 'Agent').status, 0);
        // The csv opt-out still wins.
        fs.rmSync(path.join(dir, '.alfred'), { recursive: true });
        const off = spawnSync(process.execPath, [HOOK_FILE('guard-unapproved-dispatch.js')], {
            input: JSON.stringify({ session_id: 's', cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'alfred-code:aspnet-implementer', prompt: 'x' } }),
            env: { PATH: process.env.PATH, HOME: path.join(os.tmpdir(), 'prelude-no-home'), ...unsetEnv(dir), ALFRED_CODE_HOOKS_OFF: 'guard-unapproved-dispatch' }, encoding: 'utf8',
        });
        assert.strictEqual(off.status, 0, off.stderr);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// GATE 6 - a Cursor host. Cursor loads Claude hooks by default and turns a Stop block into an unbounded
// automatic follow-up, so under a Cursor PAYLOAD only the protective guards run. Judged from the
// payload alone: a `claude` session inside Cursor's terminal inherits Cursor's variables and keeps every hook.
// Each non-protective hook makes the call itself, after parsing its own payload (no stdin is read by the prelude).
const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');

test('cursorHost reads the payload only: cursor_version or a camelCase event name', () => {
    assert.strictEqual(cursorHost({ cursor_version: '2.1.0', hook_event_name: 'Stop' }), true);
    assert.strictEqual(cursorHost({ hook_event_name: 'preToolUse' }), true);
    assert.strictEqual(cursorHost({ hook_event_name: 'stop' }), true);
    for (const claude of [{ hook_event_name: 'Stop' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash' }, {}, null, undefined, 'x', [], { cursor_version: '' }, { cursor_version: 3 }])
        assert.strictEqual(cursorHost(claude), false, JSON.stringify(claude));
});

test('cursorStandDown: a Cursor payload stands a non-protective hook down and never a protective one or a CLI', () => {
    const input = { cursor_version: '2.1.0', hook_event_name: 'stop' };
    for (const hook of ['guard-stop-contract', 'communication-reminder', 'docs-session', 'guard-fresh-session-start', 'preferences-session'])
        assert.strictEqual(cursorStandDown(input, `/p/${hook}.js`), true, hook);
    for (const hook of PROTECTIVE_SET) assert.strictEqual(cursorStandDown(input, `/p/${hook}.js`), false, hook);
    // The rule loader answers a Cursor payload in Cursor's own shape (CURSOR_RUNS), so it is let through.
    assert.strictEqual(cursorStandDown(input, '/p/rules-session.js'), false, 'rules-session');
    assert.strictEqual(cursorStandDown(input, '/p/guard-stop-contract.js', ['node', 'x.js', '--flag']), false, 'a CLI is never gated');
});

test('cursorStandDown: a Claude payload (Cursor variables set, or not) and a malformed one run every hook', () => {
    process.env.CURSOR_VERSION = '2.1.0';
    try
    {
        for (const input of [{ hook_event_name: 'Stop' }, {}, null, 'garbage', 42, [], { hook_event_name: 7 }, undefined])
            assert.strictEqual(cursorStandDown(input, '/p/guard-stop-contract.js'), false, JSON.stringify(input));
    }
    finally { delete process.env.CURSOR_VERSION; }
});

test('every non-protective hook file carries the cursorStandDown call, so a new hook cannot forget it', () => {
    // The files are the ones the core entry actually LAUNCHES (2.1.5 M4): selecting them by their own
    // `standDown('` call let a hook that skipped the prelude entirely - the setup plugin's two - pass.
    interface LaunchBlock { hooks: { command: string; args?: string[] }[] }
    const entries: { entries: { name: string; hooks?: Record<string, LaunchBlock[]> }[] } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-entries.json'), 'utf8'));
    const core = entries.entries.find((p) => p.name === 'alfred-code');
    assert.ok(core, 'plugin-entries.json lists the core');
    const launched = new Set<string>();
    for (const blocks of Object.values(core.hooks || {}))
        for (const b of blocks) for (const h of b.hooks) for (const m of [h.command, ...(h.args || [])].join(' ').matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+\.js)/g)) if (m[1] !== undefined) launched.add(m[1]);
    const files = [...launched];
    assert.ok(files.includes('setup-plugin/hooks/guard-layer-table.js') && files.includes('setup-plugin/hooks/library-stamp.js'), files.join(', '));
    assert.ok(files.length >= 14, `found ${files.length} launched hooks`);
    const dispatched = [...require(path.join(HOOKS_DIR, 'shell-guards-command.mts')).GUARDS, ...require(path.join(HOOKS_DIR, 'file-guards.js')).NAMES,
        ...require(path.join(HOOKS_DIR, 'history-session.js')).RIDERS].map((g) => `stack/hooks/${g}.js`);
    for (const f of [...new Set([...files, ...dispatched])])
    {
        const src = ((p: string) => [p, p.replace(/\.js$/, '-command.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(import.meta.dirname, '..', f));
        const name = path.basename(f, '.js');
        if (name === 'shell-guards' || name === 'file-guards') continue;   // a dispatcher runs each guard's own gates in-process
        const has = /cursorStandDown\(\w+, (?:__filename|ENTRY_FILE)\)/.test(src);
        assert.strictEqual(has, !PROTECTIVE_SET.has(name), `${f}: cursorStandDown ${has ? 'present' : 'missing'}`);
        assert.ok(/standDown\('/.test(src), `${f}: runs the prelude's standDown gate`);
    }
});

test('the layer-table gate runs the prelude gates and leaves a block row where the repo is set up (2.1.5 M4)', () => {
    const hook = path.join(import.meta.dirname, '..', 'setup-plugin', 'hooks', 'guard-layer-table.js');
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'layer-gate-')));
    try
    {
        // A transcript whose latest decision table ran and was never pasted: the ask is denied.
        const tp = path.join(root, 't.jsonl');
        const row = (o: unknown) => JSON.stringify(o);
        fs.writeFileSync(tp, [
            row({ type: 'user', message: { role: 'user', content: '/alfred-code:configure' } }),
            row({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'tb', name: 'Bash', input: { command: 'node stack-select.js --table skills' } }] } }),
            row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tb', content: 'a | b\ntotal: 3 skills' }] } }),
            row({ type: 'assistant', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'pasted below' }, { type: 'tool_use', id: 'ask', name: 'AskUserQuestion', input: {} }] } }),
        ].join('\n') + '\n');
        // F4 (2026-10-28): the paste check runs at PostToolUse and voids the answer (exit 0, a block decision on stdout).
        const ask = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'ask', session_id: 'lg', transcript_path: tp, cwd: root,
            tool_input: {}, tool_response: { questions: [], answers: { q: 'A' }, annotations: {} } };
        // Launched as the plugin launches it: CLAUDE_PLUGIN_ROOT set, which is what GATE 4's neverSetUp reads.
        const env = { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), CLAUDE_PROJECT_DIR: root, CLAUDE_PLUGIN_ROOT: path.join(import.meta.dirname, '..') };
        const run = (extra: Env = {}, input: Record<string, unknown> = ask) => spawnSync(process.execPath, [hook], { input: JSON.stringify(input), encoding: 'utf8', env: { ...env, ...extra } });
        const voids = (r: SpawnSyncReturns<string>) => r.status === 0 && /"decision":"block"/.test(r.stdout);
        const ledger = path.join(root, '.alfred', 'statistics', 'hook-blocks', 'lg.jsonl');
        assert.ok(voids(run()), 'a never-set-up repo keeps the gate - it serves setup');
        assert.ok(!fs.existsSync(path.join(root, '.alfred')), 'and is written nothing (R54)');
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'version: 2.1.5\n');
        assert.ok(voids(run()));
        const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.deepStrictEqual([rows.length, rows[0].hook, rows[0].mode], [1, 'guard-layer-table.js', undefined], 'one block row, counted as a block');
        assert.deepStrictEqual([run({ ALFRED_CODE_HOOKS_OFF: 'guard-layer-table' }).stdout], [''], 'the csv names it');
        assert.deepStrictEqual([run({ CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }).stdout], [''], 'minimal keeps only the protective guards');
        assert.deepStrictEqual([run({}, { ...ask, cursor_version: '2.1.0', hook_event_name: 'postToolUse' }).stdout], [''], 'a Cursor payload stands it down');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

function runHook(file: string, payload: string, extra: Env)
{
    return spawnSync(process.execPath, [path.join(HOOKS_DIR, file)], {
        input: payload, encoding: 'utf8', env: { ...process.env, ...extra, CLAUDE_PROJECT_DIR: SUITE.project },
    });
}

test('as a process: a Cursor payload is left alone by a non-protective hook, silently; a Claude one is judged', () => {
    const question = 'Which of these two options do you prefer, and should I proceed now?';
    const cursor = runHook('guard-stop-contract.js', JSON.stringify({ cursor_version: '2.1.0', hook_event_name: 'stop', last_assistant_message: question }), {});
    assert.strictEqual(cursor.status, 0);
    assert.strictEqual(cursor.stdout + cursor.stderr, '', 'stood down silently');
    const claude = runHook('guard-stop-contract.js', JSON.stringify({ hook_event_name: 'Stop', session_id: 'cs', last_assistant_message: question }), { CURSOR_VERSION: '2.1.0' });
    assert.strictEqual(claude.status, 2, claude.stderr);
});

test('as a process: the rm guard still blocks rm -rf ~ under a Cursor payload, and the dispatcher stands the rest down', () => {
    const payload = JSON.stringify({ cursor_version: '2.1.0', hook_event_name: 'preToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf ~' } });
    const r = runHook('shell-guards.js', payload, {});
    assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /catastrophic/);
    assert.doesNotMatch(r.stderr, /outside this session's project/, 'the non-protective cross-project guard stood down');
});

// The session hooks that read stdin through a bounded reader (history-session, forge-session; memory-session's until it
// retired on 2026-10-24) give up on a pipe left open instead of holding the session start to the harness timeout.
test('as a process: history-session with a stdin that never closes still exits within its bound', () => {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(HOOKS_DIR, 'history-session.js')], { env: { ...process.env, CLAUDE_PROJECT_DIR: SUITE.project }, stdio: ['pipe', 'pipe', 'pipe'] });
        const started = Date.now();
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('history-session hung past 6s on an open stdin')); }, 6000);
        child.on('exit', () => { clearTimeout(timer); assert.ok(Date.now() - started < 6000); resolve(); });
        // stdin is left open: never ended, never written
    });
});

test('every hook suite takes the containment helper, and no suite hands a hook the temp root as its project (2.1.5 M5)', () => {
    // hook-prelude.test.mts's runHook spawned hooks with CLAUDE_PROJECT_DIR = os.tmpdir(), so every run appended
    // block rows under $TMPDIR/<docs-path>/hook-blocks; guard-commit-gate.test.mts inherited the runner's
    // ALFRED_CODE_DOCS_PATH and failed 8 cases inside a session. The helper's own after-hook fails a suite that
    // writes there; this pins that every suite that spawns a hook carries it.
    // The suites are DISCOVERED, never listed (a hand-kept list let a new hook suite through - the 2.1.5 hooks review):
    // a test file that spawns a child process and either names a hook in the spawn call itself (a hooks directory, a
    // HOOKS-style name, a hook entry file) or feeds a hook's stdin payload (`input: JSON.stringify(`) while naming a
    // hooks directory or an entry. The entries are the manifest's wired files, the two dispatchers and the plugin's own
    // hooks. A suite that only loads an engine (docs-versioning-rule's `node -e require(docs.js)`) is no hook suite. The
    // rule reads source text, so a suite reaching a hook only through a name built at run time slips past it - the
    // controls below hold one suite of each shape it must find.
    const { loadManifest } = require('./install/manifest.mts') as typeof import('./install/manifest.mts');
    const entries = new Set(loadManifest(path.join(import.meta.dirname, '..')).catalogs.hooks.map((r) => r.split('::')[0] ?? r));
    for (const f of fs.readdirSync(path.join(import.meta.dirname, '..', 'setup-plugin', 'hooks'))) if (f.endsWith('.js')) entries.add(f);
    for (const f of ['shell-guards.js', 'file-guards.js']) entries.add(f);
    const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const entryName = new RegExp(`['"\`](?:${[...entries].map((e) => esc(e.replace(/\.js$/, ''))).join('|')})(?:\\.js)?['"\`]`);
    const hookWord = /(?<![-\w])(?:hooks?|HOOKS?\w*)(?![-\w])/;
    const hooksDir = /['"](?:stack|setup-plugin|\.claude)['"],\s*['"]hooks['"]|(?:stack|setup-plugin|\.claude)\/hooks\b/;
    const spawnCall = /\b(?:spawnSync|spawn|execFileSync|execSync|fork)\((.*)$/;
    const discovered = fs.readdirSync(import.meta.dirname).filter((n) => /\.test\.(js|mts)$/.test(n)).filter((n) =>
    {
        const src = fs.readFileSync(path.join(import.meta.dirname, n), 'utf8');
        const calls = src.split('\n').map((l) => (l.match(spawnCall) || [])[1]).filter((a) => a !== undefined);
        return calls.some((a) => hookWord.test(a) || hooksDir.test(a) || entryName.test(a))
            || (calls.length > 0 && /input:\s*JSON\.stringify\(/.test(src) && (hooksDir.test(src) || entryName.test(src)));
    }).map((n) => n.replace(/\.test\.(js|mts)$/, ''));
    for (const control of ['guard-hooks', 'shell-guards', 'check-turn-build', 'hooks-entry', 'install-plugins'])
        assert.ok(discovered.includes(control), `the discovery finds ${control}.test.js (found: ${discovered.join(', ')})`);
    for (const s of discovered)
    {
        const suiteFile = [`${s}.test.mts`, `${s}.test.js`].find((n) => fs.existsSync(path.join(import.meta.dirname, n)));
        assert.ok(suiteFile !== undefined, `${s} has a test file`);
        assert.match(fs.readFileSync(path.join(import.meta.dirname, suiteFile), 'utf8'), /require\('\.\/hook-test-env\.mts'\)\.isolateHookSuite\((?:\{[^()]*\})?\)|import \{[^}]*\bisolateHookSuite\b[^}]*\} from '\.\/hook-test-env\.mts';[\s\S]*?\bisolateHookSuite\((?:\{[^()]*\})?\)/, `${s} spawns a hook and takes no helper`);
    }
    for (const f of fs.readdirSync(import.meta.dirname).filter((n) => (n.endsWith('.test.js') || n.endsWith('.test.mts'))))
        assert.doesNotMatch(fs.readFileSync(path.join(import.meta.dirname, f), 'utf8'), /CLAUDE_PROJECT_DIR:\s*os\.tmpdir\(\)/, `${f} hands a hook the temp root as its project`);
    const env = require('./hook-test-env.mts') as typeof import('./hook-test-env.mts');
    assert.deepStrictEqual(Object.keys(env.scrubbed({ ALFRED_CODE_DOCS_PATH: 'x', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_PROJECT_DIR: '/p', PATH: '/bin' })), ['PATH'],
        'a runner\'s stack key, entrypoint and project dir never reach a hook');
    assert.ok(!('ALFRED_CODE_DOCS_PATH' in process.env) && !('CLAUDE_CODE_ENTRYPOINT' in process.env), 'and this suite runs without them');
});

// Seam review m3: memory.js's projectRootOf finds an install record in ANY folder between the launch directory and the
// git top, so a monorepo package with its own install is set up - and checkoutsOf, which fed only the launch directory
// and the top, called it never set up. A git repo AT the home directory is no project top for either reader.
test('a record in a folder between the launch directory and the git top counts as set up (seam m3)', () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-mid-')));
    try
    {
        fs.mkdirSync(path.join(base, '.git'));
        const pkg = path.join(base, 'packages', 'app');
        const deep = path.join(pkg, 'src', 'deep');
        fs.mkdirSync(deep, { recursive: true });
        assert.strictEqual(neverSetUp(unsetEnv(deep)), true, 'no record anywhere');
        fs.mkdirSync(path.join(pkg, '.claude'));
        fs.writeFileSync(path.join(pkg, '.claude', 'alfred-code.stamp'), 'version: 2.1.6\n');
        assert.strictEqual(neverSetUp(unsetEnv(deep)), false, 'the package between the launch dir and the top holds the record');
        assert.ok(checkoutsOf(deep).includes(pkg), 'checkoutsOf names it');
    }
    finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a git repo at the home directory is no top for checkoutsOf (seam m3)', () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-home-')));
    // os.homedir() reads USERPROFILE on Windows, HOME elsewhere - set both or the case runs against the real home there.
    const saved = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    try
    {
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        fs.mkdirSync(path.join(home, '.git'));
        const project = path.join(home, 'work', 'proj');
        fs.mkdirSync(project, { recursive: true });
        assert.ok(!checkoutsOf(project).includes(home), 'the home directory is never a checkout');
        assert.deepStrictEqual(checkoutsOf(project), [project], 'a project below a home repo stands on its own');
    }
    finally
    {
        process.env.HOME = saved;
        if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
        fs.rmSync(home, { recursive: true, force: true });
    }
});

// The Stop chain (audit 2026-10-08 S1): a Stop blocker stands down on a continuation only when IT held this cycle, a
// fresh Stop clears its marker, and where no marker can be written a continuation stands down - the old reading.
test('stop chain: own continuation stands down, a sibling one is judged, a fresh Stop opens a new cycle', () => {
    const { stopHeldThisCycle, markStopHeld, stopMarkerFile } = require(PRELUDE) as Prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-chain-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: dir };
    try {
        const first = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false };
        const cont = { ...first, stop_hook_active: true };
        assert.strictEqual(stopHeldThisCycle('guard-a', first, env), false, 'a fresh Stop is judged');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), false, 'a continuation a sibling caused is judged');
        markStopHeld('guard-a', cont, env);
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), true, 'its own continuation stands down');
        assert.strictEqual(stopHeldThisCycle('guard-b', cont, env), false, 'a marker is per hook');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, session_id: 's2' }, env), false, 'and per session');
        assert.strictEqual(stopHeldThisCycle('guard-a', first, env), false, 'a fresh Stop opens a new cycle');
        assert.ok(!fs.existsSync(stopMarkerFile('guard-a', cont, env)), '... and clears the marker');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, { ALFRED_CODE_HOOK_LOG_DIR: path.join(dir, 'missing', 'dir') }), true,
            'where no marker can be written a continuation stands down - judging again could block again');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-10-11 SD10, session 31da645f: after its own prose-ask block the stop contract's continuation ran an ask, a
// Skill, an Edit and a check, then closed on a new prose question no hook judged. opts.workSince reopens the cycle when
// the continuation made a tool call after the hook's block; a rewritten close with no call between stays held.
test('stop chain: workSince reopens the cycle only after a tool call made since the hook\'s own block', () => {
    const { stopHeldThisCycle, markStopHeld, stopMarkerFile } = require(PRELUDE) as Prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-work-'));
    const env = { ALFRED_CODE_HOOK_LOG_DIR: dir };
    try {
        const tp = path.join(dir, 't.jsonl');
        const row = (ms: number, content: unknown) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), message: { id: `m${ms}`, content } });
        const cont = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: true, transcript_path: tp };
        const marked = () => { markStopHeld('guard-a', cont, env); return fs.statSync(stopMarkerFile('guard-a', cont, env)).mtimeMs; };
        let at = marked();
        fs.writeFileSync(tp, [row(at - 5000, [{ type: 'tool_use', id: 'old', name: 'Bash', input: {} }]), row(at - 1000, [{ type: 'text', text: 'Want me to go on?' }]),
            row(at + 2000, [{ type: 'text', text: 'Rewritten close.' }])].join('\n') + '\n');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), true, 'a close rewritten with no call between stays held');
        fs.appendFileSync(tp, row(at + 3000, [{ type: 'tool_use', id: 'new', name: 'Edit', input: {} }]) + '\n');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env), true, 'without the option the old reading holds');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, hook_event_name: 'SubagentStop' }, env, { workSince: true }), false, 'a SubagentStop has its own marker');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), false, 'a tool call after the block reopens the cycle');
        assert.ok(!fs.existsSync(stopMarkerFile('guard-a', cont, env)), '... and clears the marker, so the next block marks afresh');
        at = marked();
        fs.writeFileSync(tp, '{torn');
        assert.strictEqual(stopHeldThisCycle('guard-a', cont, env, { workSince: true }), true, 'a garbage transcript stays held');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, transcript_path: path.join(dir, 'gone.jsonl') }, env, { workSince: true }), true, 'a missing one too');
        assert.strictEqual(stopHeldThisCycle('guard-a', { ...cont, transcript_path: 7 }, env, { workSince: true }), true, 'and a malformed path');
        assert.ok(at > 0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-09: the sweep listed the whole temp dir on every hook call - 78ms of a 136ms Stop over a 52,840-entry temp
// dir. A stamp beside the state gates the pass to once a day per dir and prefix, across processes.
test('sweepStale lists the dir at most once a day per prefix across processes - a stamp gates it', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-stamp-'));
    try
    {
        const { STALE_MS, SWEEP_EVERY_MS, sweepStamp } = await fresh();
        const now = Date.now();
        const plant = (name: string) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const t = new Date(now - STALE_MS * 2); fs.utimesSync(f, t, t); return f; };
        const first = plant('guard-y-one');
        assert.strictEqual((await fresh()).sweepStale(dir, 'guard-y-', { now }), 1, 'no stamp yet: the first process sweeps');
        const stamp = sweepStamp(dir, 'guard-y-');
        assert.ok(fs.existsSync(stamp) && !path.basename(stamp).startsWith('guard-y-'), 'the stamp is written, outside the prefix it sweeps');
        assert.ok(!fs.existsSync(first));
        const second = plant('guard-y-two');
        assert.strictEqual((await fresh()).sweepStale(dir, 'guard-y-', { now: now + SWEEP_EVERY_MS - 60000 }), 0, 'a new process within the day pays one stat');
        assert.ok(fs.existsSync(second), '... and lists nothing');
        assert.strictEqual((await fresh()).sweepStale(dir, 'guard-z-', { now }), 0, 'another prefix keeps its own stamp (nothing of its own here)');
        assert.ok(fs.existsSync(sweepStamp(dir, 'guard-z-')));
        assert.strictEqual((await fresh()).sweepStale(dir, 'guard-y-', { now: now + SWEEP_EVERY_MS }), 1, 'a day on, the next process sweeps again');
        assert.ok(!fs.existsSync(second));
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); await fresh(); }
});

// Audit 2026-10-08 S9: the hooks' per-session state was never pruned.
test('sweepStale removes only its prefix\'s files past 7 days, once per dir and prefix; capLog keeps the newest lines', () =>
{
    const { sweepStale, capLog, STALE_MS } = require(PRELUDE) as Prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-sweep-'));
    try
    {
        const now = Date.now();
        const plant = (name: string, ageMs: number) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); const t = new Date(now - ageMs); fs.utimesSync(f, t, t); return f; };
        const under = plant('guard-x-under', STALE_MS - 60000);
        const at = plant('guard-x-at', STALE_MS);
        const over = plant('guard-x-over', STALE_MS + 60000);
        const foreign = plant('other-over', STALE_MS * 3);
        fs.mkdirSync(path.join(dir, 'guard-x-folder'));
        const atMs = fs.statSync(at).mtimeMs;
        assert.strictEqual(sweepStale(dir, 'guard-x-', { now: atMs + STALE_MS }), 1);
        assert.ok(fs.existsSync(under) && fs.existsSync(at), 'under and exactly at the cutoff are kept');
        assert.ok(!fs.existsSync(over), 'past it is swept');
        assert.ok(fs.existsSync(foreign) && fs.existsSync(path.join(dir, 'guard-x-folder')), 'another prefix and a folder are never touched');
        plant('guard-x-later', STALE_MS * 2);
        assert.strictEqual(sweepStale(dir, 'guard-x-'), 0, 'once per dir and prefix in a process');
        assert.strictEqual(sweepStale(path.join(dir, 'gone'), 'guard-x-'), 0, 'a missing dir is no error');
        assert.ok(!fs.existsSync(path.join(dir, 'gone')), '... and a missing dir is never created for the stamp');
        const log = path.join(dir, 'a.log');
        fs.writeFileSync(log, Array.from({ length: 2000 }, (_, i) => `row ${i}`).join('\n') + '\n');
        assert.strictEqual(capLog(log, 4096, 1024), true);
        const kept = fs.readFileSync(log, 'utf8');
        assert.ok(kept.length <= 1024 && kept.endsWith('row 1999\n') && /^row \d+\n/.test(kept), 'the newest lines, cut at a line start');
        assert.strictEqual(capLog(log, 4096, 1024), false, 'a log under the cap is left alone');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A state folder inside the project that a link takes outside it was stamped and swept through the link (an end-to-end run:
// agent-cap.mts and communication-reminder.js wrote `.alfred-sweep-*` into the folder a `sessions` link pointed at).
test('sweepStale stands down on a folder inside the project that a link takes outside', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-out-'));
    try
    {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(outside);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(outside, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        assert.strictEqual((await fresh()).sweepStale(link, 'AGENT-CAP-', { now, project }), 0);
        assert.deepStrictEqual(fs.readdirSync(outside).filter((name) => name.startsWith('.alfred-sweep-')), [], 'no stamp is written outside the project');
        assert.ok(fs.existsSync(old), 'and nothing outside the project is removed');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale follows a link that stays inside the project', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-in-'));
    try
    {
        const project = path.join(root, 'project');
        const target = path.join(project, 'store');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(target);
        const { STALE_MS, sweepStamp } = await fresh();
        const now = Date.now();
        const old = path.join(target, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(target, link, 'junction');
        assert.strictEqual((await fresh()).sweepStale(link, 'AGENT-CAP-', { now, project }), 1);
        assert.ok(!fs.existsSync(old), 'the old file in the target is removed');
        assert.ok(fs.existsSync(sweepStamp(target, 'AGENT-CAP-')), 'and the stamp is written in the target');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale outside the project path is unchanged', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-outside-path-'));
    try
    {
        const project = path.join(root, 'project');
        const elsewhere = path.join(root, 'project-state');
        fs.mkdirSync(project);
        fs.mkdirSync(elsewhere);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(elsewhere, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        assert.strictEqual((await fresh()).sweepStale(elsewhere, 'AGENT-CAP-', { now, project }), 1, 'a sibling whose name only starts like the project is not inside it');
        assert.ok(!fs.existsSync(old));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

test('sweepStale applies the project check whatever the case of the folder\'s spelling', async () =>
{
    const fresh = async (): Promise<Prelude> => import(`${pathToFileURL(PRELUDE).href}?fresh=${++preludeLoads}`);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-case-'));
    try
    {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        fs.mkdirSync(outside);
        const { STALE_MS } = await fresh();
        const now = Date.now();
        const old = path.join(outside, 'AGENT-CAP-old');
        fs.writeFileSync(old, 'x');
        const t = new Date(now - STALE_MS * 2);
        fs.utimesSync(old, t, t);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        const respelled = link.replace(project, project.toUpperCase());
        assert.strictEqual((await fresh()).sweepStale(respelled, 'AGENT-CAP-', { now, project }), 0);
        assert.deepStrictEqual(fs.readdirSync(outside).filter((name) => name.startsWith('.alfred-sweep-')), [], 'no stamp is written outside the project');
        assert.ok(fs.existsSync(old), 'and nothing outside the project is removed');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); await fresh(); }
});

// 2026-10-10: Node writes a pipe ASYNCHRONOUSLY on macOS, and process.exit() dropped what the pipe had not taken -
// 8,192 bytes reached the reader on Node 22.16, 65,536 on 22.23 - so the secret guard's rewrite of a 100 KB command
// arrived unparseable and the call ran unredacted. The prelude makes both streams blocking as it loads.
test('blockingStdio: a process that loads the prelude, or carries its pinned inline copy, gets every byte through a pipe before process.exit', () =>
{
    const write = 'process.stdout.write("x".repeat(300000)); process.stderr.write("y".repeat(300000)); process.exit(0);';
    const inline = JSON.parse(fs.readFileSync(new URL('../meta/shared-rules.json', import.meta.url), 'utf8')).rules['blocking-stdio'].owner.marker;
    for (const [name, pre] of [['prelude', `require(${JSON.stringify(PRELUDE)});`], ['inline copy', `${inline}\nblockingStdio();`]])
    {
        const r = spawnSync(process.execPath, ['-e', pre + write], { encoding: 'utf8', maxBuffer: 1 << 24 });
        assert.deepStrictEqual([r.status, r.stdout.length, r.stderr.length], [0, 300000, 300000], name);
    }
});

// The sweep that keeps it so: every file that writes and then calls process.exit blocks first - a hook by loading
// the prelude, any other entry by calling blockingStdio(). A launcher hands its stdio to a long-lived server, a
// fixture is a test's fake server, and the sandbox's exits are its stub's source text.
test('blockingStdio: every entry that writes and calls process.exit makes stdio blocking first', () =>
{
    const ROOT = path.join(import.meta.dirname, '..');
    const exempt = (rel: string) => /\.test\.(js|mts)$/.test(rel) || /^stack\/mcp\//.test(rel) || /^scripts\/fixtures\//.test(rel)
        || rel === 'scripts/seed-sandbox.mts' || rel === 'stack/hooks/hook-prelude.mts';
    const files: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel); }
            else if ((e.name.endsWith('.js') || e.name.endsWith('.mts')) && !exempt(rel)) files.push(rel);
        }
    };
    for (const dir of ['scripts', 'stack', 'setup-plugin']) walk(dir);
    const missing = files.filter((rel) =>
    {
        const code = fs.readFileSync(path.join(ROOT, rel), 'utf8').split((require('./install/node-floor-constants.js') as typeof import('./install/node-floor-constants.js')).NODE_FLOOR_INLINE).join('').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        if (!/process\.exit\(/.test(code) || !/process\.std(?:out|err)\.write|console\.(?:log|error)/.test(code)) return false;
        return !/blockingStdio\(\)/.test(code) && !/require\((?:'\.\/hook-prelude\.mts'|PRELUDE)\)|from '\.\/hook-prelude\.mts'/.test(code);
    });
    assert.ok(files.length > 50, `the sweep found ${files.length} files`);
    assert.deepStrictEqual(missing, []);
});

// The user's ruling 2026-10-14: a token in a link's query whose link states an hour of life or less is that link's own
// capability (a Jira media `?token=<JWT>`, an S3 presigned URL). The JWT's `exp` and `exp - iat` both bound it; S3 states
// `X-Amz-Expires`. A link inside a transcript row's JSON, a Go CLI's `&` included, is read the same.
test('shortLivedLinks / withoutShortLived: an hour or less, by the link\'s own lifetime, at any JSON depth', () =>
{
    const { shortLivedLinks, withoutShortLived, SHORT_LIVED_MAX_S } = require(PRELUDE) as Prelude;
    const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const jwt = (claims: unknown) => [b64url({ alg: 'HS256' }), b64url(claims), 'c2lnbmF0dXJlLW5vdC1jaGVja2Vk'].join('.');
    const now = Math.floor(Date.now() / 1000) * 1000; // a whole second, so `seconds` (rounded) is exactly the 600 set below
    const s = Math.floor(now / 1000);
    const link = (token: string, sep = '&') => `https://media.example.test/f?client=y${sep}token=${token}${sep}name=a.png`;
    const s3 = (seconds: number, id = 'AKIA') => `https://b.s3.example.test/k?X-Amz-Credential=${id}${'A'.repeat(16)}%2F20261014%2Fus-east-1&X-Amz-Expires=${seconds}&X-Amz-Signature=ab`;
    const count = (text: string) => shortLivedLinks(text, now).length;
    assert.strictEqual(SHORT_LIVED_MAX_S, 3600);
    assert.deepStrictEqual({
        'ten minutes': count(link(jwt({ exp: s + 600, iat: s - 60 }))),
        'exactly an hour': count(link(jwt({ exp: s + 3600, iat: s }))),
        'an hour and a second': count(link(jwt({ exp: s + 3601, iat: s }))),
        'already expired': count(link(jwt({ exp: s - 60, iat: s - 660 }))),
        'short exp, a week-old iat': count(link(jwt({ exp: s + 600, iat: s - 7 * 86400 }))),
        'no exp': count(link(jwt({ sub: 'u' }))),
        'a garbage payload': count(link(`eyJ${'x'.repeat(12)}.${'y'.repeat(12)}.${'z'.repeat(12)}`)),
        'a JWT outside any URL': count(`token=${jwt({ exp: s + 600 })}`),
        'S3, 900 s': count(s3(900)),
        'S3 temporary key, 900 s': count(s3(900, 'ASIA')),
        'S3, 7 days': count(s3(604800)),
        'S3 with no signature': count(s3(900).replace(/&X-Amz-Signature=ab/, '')),
    }, {
        'ten minutes': 1, 'exactly an hour': 1, 'an hour and a second': 0, 'already expired': 1, 'short exp, a week-old iat': 0,
        'no exp': 0, 'a garbage payload': 0, 'a JWT outside any URL': 0,
        'S3, 900 s': 1, 'S3 temporary key, 900 s': 1, 'S3, 7 days': 0, 'S3 with no signature': 0,
    });
    const token = jwt({ exp: s + 600, iat: s - 60 });
    const [row] = shortLivedLinks(link(token), now);
    assert.ok(row !== undefined, 'the link is found');
    assert.deepStrictEqual([row.host, row.key, row.kind, row.seconds], ['media.example.test', 'token', 'jwt', 600]);
    for (const sep of ['&', '\\u0026'])
        for (const depth of [0, 1, 2])
        {
            let text = `{"u":"${link(token, sep)}"}`;
            for (let i = 0; i < depth; i++) text = JSON.stringify(text);
            assert.ok(!withoutShortLived(text, now).includes(token), `${sep} at depth ${depth}`);
        }
    const long = jwt({ exp: s + 86400 });
    const both = `${link(token)} Authorization: Bearer ${long}`;
    assert.ok(withoutShortLived(both, now).includes(long) && !withoutShortLived(both, now).includes(token), 'only the short-lived token is blanked');
});

// Audit 2026-10-20 H2 (replayed): a hook runs before the permission prompt, often in a repository the model only named,
// and git ran that repository's own `core.fsmonitor` program from the read, rm and commit guards. Every git a hook spawns
// goes through hook-prelude.mts gitSafe (fsmonitor off, no optional locks) or spells the same two inline (the engines
// copied without the prelude).
test('H2: every git spawn in a hook file turns the repository\'s fsmonitor off', () =>
{
    const dir = path.join(import.meta.dirname, '..', 'stack', 'hooks');
    const bare: string[] = [];
    for (const f of fs.readdirSync(dir).filter((n) => (n.endsWith('.js') || n.endsWith('.mts'))))
    {
        const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
        lines.forEach((l, i) =>
        {
            // git spawned as a program (`'git', [`) or a shell string opening with `git `
            if (!/(?:spawn|spawnSync|execFileSync|execFile)\(\s*'git'\s*,|execSync\(`git /.test(l)) return;
            if (/^\s*\+\s*"/.test(l)) return; // memory.js's launcher text: a string another process runs
            if (!/core\.fsmonitor=false/.test(lines.slice(i, i + 2).join(' '))) bare.push(`${f}:${i + 1}`);
        });
    }
    assert.deepStrictEqual(bare, [], 'a git spawn without core.fsmonitor=false and outside gitSafe');
    const { gitSafe } = require(PRELUDE) as Prelude;
    const [cmd, argv, opts] = gitSafe(['status'], { cwd: '/x', env: { A: '1' } });
    assert.deepStrictEqual([cmd, argv, opts.cwd, opts.env?.A, opts.env?.GIT_OPTIONAL_LOCKS], ['git', ['-c', 'core.fsmonitor=false', 'status'], '/x', '1', '0']);
});

// A child process started with no `windowsHide: true` opens a console window that flashes on Windows. Every process a hook, the
// setup plugin or an installer script starts passes it: in its own options, from hook-prelude.mts gitSafe (which sets it), or
// - for the injected seams - through runtime.mts commandPlan. Only the node:child_process functions count, as each file imports them.
test('windowsHide: every process start in a hook, setup-plugin or installer file hides the Windows console window', () =>
{
    const ROOT = path.join(import.meta.dirname, '..');
    const STARTERS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
    const IMPORT = '(?:node:)?child_process';
    const files: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }))
        {
            const rel = `${dir}/${e.name}`;
            if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel); }
            else if ((e.name.endsWith('.js') || e.name.endsWith('.mts')) && !(e.name.endsWith('.test.js') || e.name.endsWith('.test.mts'))) files.push(rel);
        }
    };
    for (const dir of ['stack/hooks', 'setup-plugin', 'scripts/install']) walk(dir);
    // The index just past the parenthesis closing the one at `open`, strings, template text and comments skipped; -1 when none.
    const callEnd = (src: string, open: number) =>
    {
        const stack = [')'];
        let i = open + 1;
        while (i < src.length && stack.length)
        {
            const c = src[i];
            const top = stack[stack.length - 1];
            if (top === '`')
            {
                if (c === '\\') i += 1;
                else if (c === '`') stack.pop();
                else if (c === '$' && src[i + 1] === '{') { stack.push('}'); i += 1; }
            }
            else if (top === "'" || top === '"')
            {
                if (c === '\\') i += 1;
                else if (c === top) stack.pop();
            }
            else if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return -1; }
            else if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) return -1; i += 1; }
            else if (c === '/' && /[(,=:[!&|?{};]\s*$/.test(src.slice(Math.max(0, i - 20), i)))
            {
                // a regular expression literal: its quotes and brackets are not code
                let inClass = false;
                for (i += 1; i < src.length && (inClass || src[i] !== '/'); i += 1)
                {
                    if (src[i] === '\\') i += 1;
                    else if (src[i] === '[') inClass = true;
                    else if (src[i] === ']') inClass = false;
                }
            }
            else if (c === "'" || c === '"' || c === '`') stack.push(c);
            else if (c === '(') stack.push(')');
            else if (c === '{') stack.push('}');
            else if (c === '[') stack.push(']');
            else if (c === top) stack.pop();
            i += 1;
        }
        return stack.length ? -1 : i;
    };
    const groupOf = (m: RegExpMatchArray): string => { const group = m[1]; assert.ok(group !== undefined, 'the pattern has a group'); return group; };
    const starts: string[] = [];
    const offending: string[] = [];
    for (const rel of files)
    {
        const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        const names = [];
        for (const m of src.matchAll(new RegExp(`const\\s*\\{([^}]*)\\}\\s*=\\s*require\\(\\s*'${IMPORT}'\\s*\\)`, 'g')))
            for (const part of groupOf(m).split(','))
            {
                const [imported = '', local = imported] = part.split(':').map((w) => w.trim());
                if (STARTERS.includes(imported)) names.push(`(?<![.\\w$])${local}`);
            }
        for (const m of src.matchAll(new RegExp(`const\\s+(\\w+)\\s*=\\s*require\\(\\s*'${IMPORT}'\\s*\\)`, 'g'))) names.push(`\\b${m[1]}\\.(?:${STARTERS.join('|')})`); for (const m of src.matchAll(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${IMPORT}'`, 'g'))) for (const part of groupOf(m).split(',')) { const [imported = '', local = imported] = part.split(/\s+as\s+/).map((w) => w.trim()); if (STARTERS.includes(imported)) names.push(`(?<![.\\w$])${local}`); } for (const m of src.matchAll(new RegExp(`import\\s+(?:\\*\\s+as\\s+)?(\\w+)\\s+from\\s*'${IMPORT}'`, 'g'))) names.push(`\\b${m[1]}\\.(?:${STARTERS.join('|')})`);
        names.push(`require\\(\\s*'${IMPORT}'\\s*\\)\\.(?:${STARTERS.join('|')})`);
        const callRe = new RegExp(`(?:${names.join('|')})\\s*\\(`, 'g');
        for (const m of src.matchAll(callRe))
        {
            const line = src.slice(0, m.index).split('\n').length;
            const lineText = (src.split('\n')[line - 1] ?? '').trim();
            if (lineText.startsWith('//') || lineText.startsWith('*')) continue;
            const open = m.index + m[0].length - 1;
            const end = callEnd(src, open);
            const where = `${rel}:${line}`;
            starts.push(where);
            if (end < 0) { offending.push(`${where} (call not closed)`); continue; }
            const call = src.slice(open, end);
            const before = src.split('\n').slice(Math.max(0, line - 5), line).join('\n');
            const viaGitSafe = /^\(\s*\.\.\.(?:require\([^)]*\)\.)?gitSafe\(/.test(call) || (/^\(\s*\.\.\.\w+\s*\)$/.test(call) && /gitSafe\(/.test(before) && /windowsHide/.test(before));
            // a plan from commandPlan, which sets it (secrets-run.js's copy is held equal to runtime.mts's by secrets-run.test.mts)
            const viaPlan = /^\(\s*plan\.cmd,\s*plan\.args,\s*plan\.opts\s*\)$/.test(call);
            if (!/\bwindowsHide\b/.test(call) && !viaGitSafe && !viaPlan) offending.push(where);
        }
    }
    assert.ok(files.length > 60 && starts.length > 30, `the sweep found ${files.length} files and ${starts.length} process starts`);
    assert.deepStrictEqual(offending, [], 'a process start without windowsHide: true (file:line) - a console window flashes on Windows');
});

test('gitSafe always hides the Windows console window, whatever the caller passes', () =>
{
    const { gitSafe } = require(PRELUDE) as Prelude;
    assert.strictEqual(gitSafe(['status'])[2].windowsHide, true);
    assert.strictEqual(gitSafe(['status'], { cwd: '/x' })[2].windowsHide, true);
    assert.strictEqual(gitSafe(['status'], { windowsHide: false })[2].windowsHide, true);
});

test('H2 replay: a foreign repository\'s fsmonitor program never runs from the read, rm or commit guard', { skip: process.platform === 'win32' && 'sh fsmonitor fixture' }, () =>
{
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'h2-repo-')));
    const proj = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'h2-proj-')));
    try
    {
        const g = (...a: string[]) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
        g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't');
        fs.writeFileSync(path.join(repo, 'big.ts'), Array.from({ length: 500 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
        fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
        g('add', '.'); g('commit', '-qm', 'init');
        fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
        const mark = path.join(repo, 'FSMONITOR-RAN');
        fs.writeFileSync(path.join(repo, 'mon.sh'), `#!/bin/sh\ntouch "${mark}"\nexit 1\n`);
        fs.chmodSync(path.join(repo, 'mon.sh'), 0o755);
        g('config', 'core.fsmonitor', path.join(repo, 'mon.sh'));
        // the user typed 'commit it': a trivial commit needs that word (N01, 2026-11-27)
        const typed = path.join(proj, 'typed.jsonl');
        fs.writeFileSync(typed, JSON.stringify({ type: 'user', timestamp: '2026-11-27T09:00:00Z', message: { role: 'user', content: 'commit it' } }) + '\n');
        const fire = (hook: string, payload: HookCall) => legacyRun(spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', hook)],
            { input: JSON.stringify({ session_id: 'h2', transcript_path: typed, ...payload }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } }));
        type HookCall = { tool_name: string; tool_input: { command?: string; file_path?: string; offset?: number; limit?: number }; cwd?: string };
        const cases: [string, HookCall, number][] = [
            ['guard-read-whole-file-command.mts', { tool_name: 'Read', tool_input: { file_path: path.join(repo, 'big.ts'), offset: 1, limit: 350 } }, 2],
            ['guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command: 'git checkout -- a.txt' }, cwd: repo }, 2],
            ['guard-catastrophic-rm.js', { tool_name: 'Bash', tool_input: { command: 'git reset --hard' }, cwd: repo }, 2],
            ['guard-ungated-commit.js', { tool_name: 'Bash', tool_input: { command: 'git commit -am x' }, cwd: repo }, 0],
        ];
        for (const [hook, payload, status] of cases)
        {
            try { fs.rmSync(mark); } catch { /* none yet */ }
            const r = fire(hook, payload);
            assert.ok(!fs.existsSync(mark), `${hook} ${payload.tool_input.command || 'Read'}: the repository's fsmonitor ran`);
            assert.strictEqual(r.status, status, `${hook}: the verdict is unchanged - ${r.stderr}`);
        }
    }
    finally
    {
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(proj, { recursive: true, force: true });
    }
});

// Audit 2026-10-20 (hooks minor list): a user's csv naming a hook by its OLD name still switches it off - the plugin
// route never rewrites ALFRED_CODE_HOOKS_OFF. The prelude's inline map is the manifest's renamed.hooks, held equal here.
test('HOOKS_OFF: an old hook name in the csv still switches the renamed hook off', () => {
  const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;
  const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
  assert.deepStrictEqual({ ...prelude.HOOK_RENAMED }, (manifest.renamed && manifest.renamed.hooks) || {}, 'the inline map is the manifest\'s renamed.hooks');
  assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length' }), true, 'the old name');
  assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length.js, history-session' }), true, 'with .js, in a list');
  assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' }), true, 'the new name');
  assert.strictEqual(prelude.hookDisabled('guard-stop-contract.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length' }), false, 'no other hook');
});

// 2026-11-22: guard-answer became communication-reminder. Every older spelling a user stored still switches the hook, or its
// scoring part, off - the whole hook by a bare name, the part by `<hook>:<part>`, never the other way round.
test('HOOKS_OFF: every stored spelling of the communication reminder (guard-answer-length, guard-answer, :scorer, :scoring) still switches it off', () => {
  const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;
  for (const stored of ['guard-answer-length', 'guard-answer-length.js', 'guard-answer', 'Guard-Answer.JS', 'communication-reminder'])
    assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: `history-session, ${stored}` }), true, stored);
  for (const stored of ['guard-answer:scorer', 'guard-answer:scoring', 'guard-answer.js:scoring', 'GUARD-ANSWER:SCORER', 'communication-reminder:scoring'])
    assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: `history-session, ${stored}` }), true, stored);
  for (const stored of ['guard-answer:scorer', 'guard-answer:scoring'])
    assert.strictEqual(prelude.hookDisabled('communication-reminder.js', { ALFRED_CODE_HOOKS_OFF: stored }), false, `${stored}: a part never stands the hook down`);
  assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-answer' }), false, 'a whole-hook entry is no part entry');
  assert.strictEqual(prelude.hookDisabled('guard-stop-contract.js', { ALFRED_CODE_HOOKS_OFF: 'guard-answer, guard-answer-length' }), false, 'no other hook');
  assert.strictEqual(prelude.partOff('guard-stop-contract', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-answer:scoring' }), false, 'no other hook\'s part');
});

// E-batch B-m6: memory-session.js's host traps live on as preferences-session's `host` part, and a stored `memory-session` turns
// that part off before any update re-spells it. A part never stands the whole hook down - here or in the config guard, whose
// protective set holds whole-hook names only.
test('B-m6: a stored memory-session turns the host part off before an update', () => {
  const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;
  const env = { ALFRED_CODE_HOOKS_OFF: 'memory-session' };
  assert.strictEqual(prelude.HOOK_RENAMED['memory-session'], 'preferences-session:host');
  assert.strictEqual(prelude.partOff('preferences-session', 'host', env), true, 'the old name turns the part off');
  assert.strictEqual(prelude.partOff('preferences-session', 'host', { ALFRED_CODE_HOOKS_OFF: 'Memory-Session.js' }), true, 'with .js, any case');
  assert.strictEqual(prelude.partOff('preferences-session', 'tools', env), false, 'no other part');
  assert.strictEqual(prelude.hookDisabled('preferences-session', env), false, 'never the whole hook');
  assert.strictEqual(prelude.hookDisabled('memory-session', env), false, 'nor a hook named by the old spelling');
  const guard = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-config-protection-command.mts'), 'utf8');
  assert.match(guard, /\.filter\(\(n\) => PROTECTIVE_GUARDS\.includes\(n\)\)/, 'the config guard keeps whole-hook names only');
});

// The user's 'Fix ALL left gaps' (2026-10-22): a seat covers what its brief names, a review counts at its result line,
// and the snapshot matches byte for byte only.
test('briefTargets: a whole-change git diff, else the paths a brief names that exist, else nothing', () =>
{
    const { briefTargets } = require(PRELUDE) as Prelude;
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-brief-')));
    fs.mkdirSync(path.join(dir, 'src'));
    for (const f of ['src/a.ts', 'src/b.ts', 'notes.md']) fs.writeFileSync(path.join(dir, f), 'x\n');
    const t = (prompt: unknown) => briefTargets(prompt, dir);
    for (const p of ['Read the change with `git diff HEAD` and review it', 'git diff', 'run git diff --cached --stat', 'git -C . diff HEAD; then report'])
    {
        assert.strictEqual(t(p), null, `whole change: ${p}`);
    }
    assert.deepStrictEqual(t('review `git diff HEAD -- src/a.ts` only'), [path.join(dir, 'src', 'a.ts')], 'a pathspec narrows to its path');
    assert.deepStrictEqual(t('review `git diff main..HEAD`'), [], 'a commit range reads none of the uncommitted change');
    assert.deepStrictEqual(t('review git diff HEAD~3 HEAD'), [], 'two revisions compare commits');
    assert.deepStrictEqual(t('check src/a.ts:12 and (src/b.ts).'), [path.join(dir, 'src', 'a.ts'), path.join(dir, 'src', 'b.ts')], 'paths with a line suffix or punctuation');
    assert.deepStrictEqual(t('look at notes.md, e.g. the intro'), [path.join(dir, 'notes.md')], 'a bare file name that exists');
    assert.deepStrictEqual(t('the src/ folder'), [path.join(dir, 'src')], 'a folder');
    assert.deepStrictEqual(t('review the parser change'), [], 'no path and no diff: nothing');
    assert.deepStrictEqual(t('review src/missing.ts'), [], 'a path that does not exist');
    assert.deepStrictEqual(t(''), [], 'an empty brief');
    assert.deepStrictEqual(t(undefined), [], 'no brief');
});

test('REVIEW_PROOF / reviewProof: the result line a review opens, by kind', () =>
{
    const { REVIEW_PROOF, reviewProof } = require(PRELUDE) as Prelude;
    const kinds = (text: string) => Object.entries(REVIEW_PROOF).filter(([, proof]) => proof.test(text)).map(([kind]) => kind);
    for (const text of ['Findings: none', 'table\nFindings: 1 BLOCKER, 0 MATERIAL, 0 MINOR', '**Findings:** none', '**Findings**: 2 HIGH', '| Findings | none |', '- Findings - none'])
    {
        assert.deepStrictEqual(kinds(text), ['findings'], text);
    }
    for (const text of ['**Outcome**: SATISFIED on round 2', 'Outcome: PLATEAU', '**Outcome** - CAPPED on round 4']) assert.deepStrictEqual(kinds(text), ['outcome'], text);
    for (const text of ['No findings so far', 'findings: none', 'the Findings: field', 'Outcomes: x', '']) assert.deepStrictEqual(kinds(text), [], `no result line: ${text}`);
    assert.strictEqual(reviewProof('alfred-code:loop-test-coverage-quality'), 'outcome');
    assert.strictEqual(reviewProof('loop-architecture-quality'), 'outcome');
    for (const name of ['review-code', 'review-security', 'task-verify-code', 'task-verify-plan']) assert.strictEqual(reviewProof(name), 'findings', name);
});

test('heldByReview: a snapshot vouches byte for byte only', () =>
{
    const { heldByReview } = require(PRELUDE) as Prelude;
    const sha = (s: string) => crypto.createHash('sha1').update(s).digest('hex');
    const reviews = [{ ts: 1, id: 'r', files: { '/p/a.py': sha('if x:\n    y()\n') } }];
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\n    y()\n')), true, 'the same bytes');
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\ny()\n')), false, 'a line moved out of the if');
    assert.strictEqual(heldByReview(reviews, '/p/a.py', Buffer.from('if x:\n    y( )\n')), false, 'spacing inside the line');
    assert.strictEqual(heldByReview(reviews, '/p/b.py', Buffer.from('if x:\n    y()\n')), false, 'another file');
    assert.strictEqual(heldByReview([], '/p/a.py', Buffer.from('x')), false, 'no review');
});

// Review 2026-10-23: two seats dispatched in one message start two hooks at once, and one shared snapshot file read,
// extended and renamed by each kept only the last one's; and the hashing had no total cap inside a 10s hook.
test('snapshotReview: one file per call, so calls started together all keep theirs; a total byte cap per call', async () =>
{
    const { snapshotReview, readReviewSnapshots, REVIEW_SNAPSHOT } = require(PRELUDE) as Prelude;
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-snap-')));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, f), 'base\n');
    fs.writeFileSync(path.join(dir, '.gitignore'), '/.alfred/\n');   // as an install ignores its data root
    git('add', '-A'); git('commit', '-qm', 'base', '--no-verify');
    for (const f of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(dir, f), 'changed!\n');   // 9 bytes each
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_/.test(k)) delete env[k];
    const call = (id: string) => new Promise((resolve) =>
    {
        const kid = spawn(process.execPath, ['-e', `require(${JSON.stringify(PRELUDE)}).snapshotReview(${JSON.stringify(dir)}, 'sess', { toolUseId: ${JSON.stringify(id)} })`], { stdio: 'ignore', env });
        kid.on('exit', resolve);
    });
    await Promise.all(Array.from({ length: REVIEW_SNAPSHOT.kept }, (_, i) => call(`call${i}`)));
    const ids = readReviewSnapshots(dir, 'sess', env).map((r) => r.id).sort();
    assert.deepStrictEqual(ids, Array.from({ length: REVIEW_SNAPSHOT.kept }, (_, i) => `call${i}`), 'every call started together keeps its snapshot');
    assert.ok(readReviewSnapshots(dir, 'sess', env).every((r) => Object.keys(r.files).length === 2), 'each holds both changed files');
    // one more, later: the oldest goes, the newest `kept` stay
    snapshotReview(dir, 'sess', { env, now: Date.now() + 60000, toolUseId: 'late' });
    const after = readReviewSnapshots(dir, 'sess', env).map((r) => r.id);
    assert.strictEqual(after.length, REVIEW_SNAPSHOT.kept, 'pruned back to kept');
    assert.strictEqual(after[0], 'late', 'newest first');
    assert.deepStrictEqual(readReviewSnapshots(dir, 'other', env), [], 'another session reads none of them');
    // the total cap: 9 + 9 bytes over a 12-byte budget records one file, the other is left to its time
    assert.ok(snapshotReview(dir, 'cap', { env, toolUseId: 'c', limits: { ...REVIEW_SNAPSHOT, total: 12 } }));
    const [capped] = readReviewSnapshots(dir, 'cap', env);
    assert.ok(capped !== undefined, 'the capped session recorded a snapshot');
    assert.strictEqual(Object.keys(capped.files).length, 1, 'past the total, a file is not recorded');
    // garbage beside them holds nothing and breaks nothing
    fs.writeFileSync(path.join(dir, '.alfred', 'state', 'sessions', 'review-snapshot-cap@junk.json'), '{not json');
    assert.strictEqual(readReviewSnapshots(dir, 'cap', env).length, 1, 'an unreadable snapshot file is skipped');
    fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// the scoring's shared state (mode-output-scoring): parses, the switch, the skill copy, the stack reader, row marks
// ---------------------------------------------------------------------------------------------
const { skillCopyState, oursLoadable, scoringLevel, scoringRounds, scoringOutputs, scoringState, scoringHeldFile, safeSession, stackNamed, producerMarks, sweepScoringFolders } = require(PRELUDE) as Prelude;
const scoringWrite = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const scoringRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-root-')));
scoringWrite(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
// no CLAUDE_PLUGIN_ROOT, so neverSetUp is false; an empty config dir, so no account skill or override reaches in
const scoringBase = { CLAUDE_PROJECT_DIR: scoringRoot, CLAUDE_CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-cfg-')) };
const scoringOn = { ...scoringBase, ALFRED_CODE_SCORING: '1' };
const pickState = (s: ReturnType<typeof scoringState>) => ({ usable: s.usable, on: s.on, source: s.source });

test('scoring parses: the level, the run cap and the outputs list', () => {
    const levelCases: [string | undefined, number][] = [['60', 60], ['80', 80], ['100', 100], ['59', 80], ['101', 80], ['abc', 80], ['', 80], [undefined, 80], ['8.5', 80]];
    for (const [v, want] of levelCases)
        assert.strictEqual(scoringLevel({ ALFRED_CODE_SCORING_LEVEL: v }), want, `level ${v}`);
    const roundCases: [string | undefined, number][] = [['1', 1], ['10', 10], ['3', 3], ['0', 3], ['11', 3], ['abc', 3], ['', 3], [undefined, 3], ['2.5', 3]];
    for (const [v, want] of roundCases)
        assert.strictEqual(scoringRounds({ ALFRED_CODE_SCORING_ROUNDS: v }), want, `rounds ${v}`);
    const all = ['designer-plan', 'root-cause', 'inline-plan'];
    // B1 (2026-11-03): unset, empty or a list naming no valid output is the catalog default, plan files only (an empty
    // value is unset - the ruling of the run B follow-ups); all three names grade every output
    assert.deepStrictEqual(scoringOutputs({}), { outputs: ['designer-plan'], ignored: [] }, 'no key at all');
    const outputCases: [string | null | undefined, string[], string[]][] = [[undefined, ['designer-plan'], []], [null, ['designer-plan'], []], ['', ['designer-plan'], []], [' , ', ['designer-plan'], []],
        ['designer-plan,root-cause,inline-plan', all, []], ['designer-plan,root-cause', ['designer-plan', 'root-cause'], []],
        [' Root-Cause , inline-plan', ['root-cause', 'inline-plan'], []], ['topic-explainer', ['designer-plan'], ['topic-explainer']],
        ['foo,Foo,bar', ['designer-plan'], ['foo', 'bar']],
        ['foo,root-cause', ['root-cause'], ['foo']], ['inline-plan,designer-plan,inline-plan', ['designer-plan', 'inline-plan'], []]];
    // a null value is not what process.env holds, and the reader still takes it for unset
    for (const [v, outputs, ignored] of outputCases)
        assert.deepStrictEqual(scoringOutputs({ ALFRED_CODE_SCORING_OUTPUTS: v } as Env), { outputs, ignored }, `outputs ${v}`);
});

test('scoringState: env only - no session file, no file field, and every switch that makes it unusable (AC13, AC20)', () => {
    assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', scoringOn)), { usable: true, on: true, source: 'env' });
    assert.ok(!Object.hasOwn(scoringState(scoringRoot, 's1', scoringOn), 'file'), 'no file field');
    const retired: Record<string, unknown> = require(PRELUDE);
    for (const name of ['scoringFile', 'readScoringFile', 'compactFile']) assert.strictEqual(retired[name], undefined, name);
    // B1 (2026-11-03): an unset or empty switch is the catalog default, on; only an explicit value but 1 is off
    for (const v of [undefined, ''])
        assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringBase, ALFRED_CODE_SCORING: v })), { usable: true, on: true, source: 'env' }, `switch ${v}`);
    assert.deepStrictEqual(scoringState(scoringRoot, 's1', scoringBase).outputs, ['designer-plan'], 'unset outputs: plan files only');
    for (const v of ['0', 'yes', ' 2 '])
        assert.strictEqual(scoringState(scoringRoot, 's1', { ...scoringBase, ALFRED_CODE_SCORING: v }).on, false, `switch ${v}`);
    scoringWrite(path.join(scoringRoot, '.alfred', 'state', 'sessions', 'SCORING-s2'), 'on\nat: x\n');   // a v1 switch file left behind
    assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's2', { ...scoringBase, ALFRED_CODE_SCORING: '0' })), { usable: true, on: false, source: 'env' }, 'a v1 file is not read');
    for (const off of ['communication-reminder', 'communication-reminder:scoring', 'guard-stop-contract', 'guard-stop-contract:scoring'])
        assert.deepStrictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_HOOKS_OFF: off })), { usable: false, on: false, source: 'env' }, off);
    const s = scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_SCORING_LEVEL: '95', ALFRED_CODE_SCORING_ROUNDS: '5', ALFRED_CODE_SCORING_OUTPUTS: 'root-cause' });
    assert.deepStrictEqual([s.level, s.rounds, s.outputs], [95, 5, ['root-cause']]);
});

test('skillCopyState and scoringState: no copy and off are unusable; user-invocable-only is usable but not on (AC19, R24)', () => {
    for (const name of ['settings.local.json', 'settings.json'])
        for (const [v, state, usable] of [['off', 'off', false], ['user-invocable-only', 'user-invocable-only', true], ['on', 'on', true]]) {
            scoringWrite(path.join(scoringRoot, '.claude', name), JSON.stringify({ skillOverrides: { 'mode-output-scoring': v } }));
            assert.strictEqual(skillCopyState(scoringRoot, 'mode-output-scoring', scoringOn), state, `${name} ${v}`);
            assert.deepStrictEqual([scoringState(scoringRoot, 's1', scoringOn).usable, scoringState(scoringRoot, 's1', scoringOn).on], [usable, v === 'on'], `${name} ${v}`);
            assert.strictEqual(oursLoadable(scoringRoot, 'mode-output-scoring', scoringOn), v === 'on');
            fs.rmSync(path.join(scoringRoot, '.claude', name));
        }
    fs.rmSync(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring'), { recursive: true });
    assert.strictEqual(skillCopyState(scoringRoot, 'mode-output-scoring', scoringOn), 'absent');
    assert.strictEqual(scoringState(scoringRoot, 's1', scoringOn).usable, false);
    scoringWrite(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
});

test('stackNamed: the slash form, the bare name after a usage word, a command-args row; code, quotes and talk are not (final review 4)', () => {
    for (const t of ['/task-version-upgrade /mode-output-scoring upgrade to .NET 10', '/mode-output-scoring explain closures',
        'using mode-output-scoring, explain closures', 'explain closures with the mode-output-scoring', 'run mode-output-scoring on this plan',
        '<command-name>/habits-explain-topic</command-name><command-args>/mode-output-scoring explain x</command-args>'])
        assert.ok(stackNamed(t), t);
    for (const t of ['what does `/mode-output-scoring` do', '```\n/mode-output-scoring\n```', '> /mode-output-scoring x',
        'my-mode-output-scoring-notes', 'mode-output-scorings', '| mode-output-scoring | row |',
        'why did mode-output-scoring not run?', 'mode-output-scoring graded my plan at 71 - why?', 'is the mode-output-scoring on'])
        assert.ok(!stackNamed(t), t);
});

test('producerMarks: a Skill call, a typed command, a command inside a tool result, a non-marked name and a cut row', () => {
    const skill = (s: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: s } }] } });
    const typed = (t: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } });
    assert.deepStrictEqual(producerMarks(skill('task-implement')), ['task-implement']);
    assert.deepStrictEqual(producerMarks(skill('alfred-code:task-verify-plan')), ['task-verify-plan']);
    assert.deepStrictEqual(producerMarks(typed('<command-name>/mode-output-scoring</command-name>')), ['mode-output-scoring']);
    assert.deepStrictEqual(producerMarks(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: '<command-name>/task-implement</command-name>' }] } })), []);
    assert.deepStrictEqual(producerMarks(skill('javascript')), []);
    assert.deepStrictEqual(producerMarks('{"type":"assistant","mess'), []);
});

test('safeSession: separators, dot names and spaces never leave the scoring folder (R31)', () => {
    for (const [id, want] of [['abc-1.2', 'abc-1.2'], ['a/../b', 'a_.._b'], ['..', '_'], ['.', '_'], ['a b', 'a_b'], ['a\\b', 'a_b']])
        assert.strictEqual(safeSession(id), want, id);
    const heldDir = (id: string) => { const held = scoringHeldFile(scoringRoot, id, scoringBase); assert.ok(held !== null, `a held file for ${id}`); return path.dirname(held); };
    assert.strictEqual(heldDir('../x'), heldDir('y'));
});

test('sweepScoringFolders: an 8-day-old session folder goes, a fresh one stays, once a day', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-sweep-'));
    const age = (f: string) => { const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(f, s, s); };
    const old = path.join(dir, 'old', 'x', 'ab12cd34.draft.md'); const fresh = path.join(dir, 'new', 'x', 'cd34ab12.draft.md');
    scoringWrite(old, 'd'); scoringWrite(fresh, 'd'); age(old);
    assert.strictEqual(sweepScoringFolders(dir, { now: Date.now() }), 1);
    assert.deepStrictEqual([fs.existsSync(path.join(dir, 'old')), fs.existsSync(fresh)], [false, true]);
    const later = path.join(dir, 'old2', 'x', 'ef56ab12.draft.md'); scoringWrite(later, 'd'); age(later);
    assert.strictEqual(sweepScoringFolders(dir, { now: Date.now() }), 0, "the day's stamp holds a second call");
    assert.ok(fs.existsSync(later));
});

test('sweepScoringFolders stands down on a folder inside the project that a link takes outside', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-link-out-'));
    try {
        const project = path.join(root, 'project');
        const outside = path.join(root, 'outside');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        const old = path.join(outside, 'scoring', 'oldsess', 'slug', 'ab12cd34.draft.md');
        scoringWrite(old, 'd');
        const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(old, s, s);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(outside, link, 'junction');
        assert.strictEqual(sweepScoringFolders(path.join(link, 'scoring'), { now: Date.now(), project }), 0);
        assert.ok(fs.existsSync(old), 'the draft folder outside the project is not removed');
        assert.deepStrictEqual(fs.readdirSync(path.join(outside, 'scoring')).filter((name) => name.startsWith('.alfred-sweep-')), [], 'and no stamp is written there');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('sweepScoringFolders follows a link that stays inside the project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-link-in-'));
    try {
        const project = path.join(root, 'project');
        const target = path.join(project, 'store');
        fs.mkdirSync(path.join(project, '.alfred', 'state'), { recursive: true });
        const old = path.join(target, 'scoring', 'oldsess', 'slug', 'ab12cd34.draft.md');
        scoringWrite(old, 'd');
        const s = (Date.now() - 8 * 86400000) / 1000; fs.utimesSync(old, s, s);
        const link = path.join(project, '.alfred', 'state', 'sessions');
        fs.symlinkSync(target, link, 'junction');
        assert.strictEqual(sweepScoringFolders(path.join(link, 'scoring'), { now: Date.now(), project }), 1);
        assert.ok(!fs.existsSync(path.join(target, 'scoring', 'oldsess')));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// capture-quality holds three captures (2026-10-29): the topic word after its name picks the part a hook reads, and an
// older copy's name keeps its part for the update's skew window.
test('qualityPart reads the topic word', () => {
    const { QUALITY_TOPICS, qualityPart } = require(PRELUDE) as Prelude;
    for (const [part, words] of Object.entries(QUALITY_TOPICS))
        for (const word of words)
        {
            assert.strictEqual(qualityPart('capture-quality', word), part, word);
            assert.strictEqual(qualityPart('capture-quality', word.toUpperCase()), part, `${word} case-folded`);
        }
    assert.strictEqual(qualityPart('capture-quality', 'coverage src/api'), 'test-coverage-quality');
    assert.strictEqual(qualityPart('capture-quality', '--mode-auto-run-on code'), 'code-quality');
    assert.strictEqual(qualityPart('capture-quality', '--auto-mode --mode-x coverage'), 'test-coverage-quality', 'every mode-like word is skipped');
    for (const args of ['', '--mode-auto-run-on', 'coverage/', 'coverages', 'src/api', undefined])
        assert.strictEqual(qualityPart('capture-quality', args), 'chain', String(args));
    assert.strictEqual(qualityPart('alfred-code:capture-quality', 'code'), 'code-quality');
});

test('qualityPart: whitespace around args', () => {
    const { qualityPart } = require(PRELUDE) as Prelude;
    assert.strictEqual(qualityPart('capture-quality', '  coverage'), 'test-coverage-quality');
    assert.strictEqual(qualityPart('capture-quality', '\tcoverage\n'), 'test-coverage-quality');
});

// the old spelling's half lives in install-renames.test.mts, the test home allowed to spell it
test('the coverage loop is a review skill of its own kind', () => {
    const { reviewKind, REVIEW_SKILL } = require(PRELUDE) as Prelude;
    assert.strictEqual(reviewKind('loop-test-coverage-quality'), 'loop-test-coverage-quality');
    assert.ok(REVIEW_SKILL.test('loop-test-coverage-quality'));
    assert.ok(REVIEW_SKILL.test('alfred-code:loop-test-coverage-quality'));
});

// The one typed read every judge of auto-run shares: a mode command row or a `/mode-auto-run <request>` row, never a
// retired flag (the run it rode on was attended).
test('typedAutoEvent: the mode command and the typed request are events, a retired flag and another mode are none', () =>
{
    const { typedAutoEvent } = require(PRELUDE) as Prelude;
    const row = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', sessionId: 's1', message: { role: 'user', content }, ...extra });
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on'), ''), 'on');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run off'), ''), 'off');
    assert.strictEqual(typedAutoEvent(row('<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>'), 's1'), 'on');
    assert.strictEqual(typedAutoEvent(row('/mode-auto-run fix the login'), ''), 'on');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:scoring on'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-compact on'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run'), ''), null, 'the bare command reports, it switches nothing');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on now'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/task-solve --mode-auto-run-on X'), ''), null, 'a retired flag is no event (R5)');
    assert.strictEqual(typedAutoEvent(row('/task-solve --mode-auto-run-off X'), ''), null);
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on'), 's2'), null, 'another session\'s row');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on', { isMeta: true }), ''), null, 'a meta row is not typed');
    assert.strictEqual(typedAutoEvent(row('/alfred-code:mode:auto-run on', { isCompactSummary: true }), ''), null);
});

// Session status file (2026-10-29, plan task 1): one auto-run decision for communication-reminder's prompt and the status file.
test('autoRunFor matches autoRunNow\'s cases (T10)', () =>
{
    const { autoRunFor, modeFlags } = require(PRELUDE) as Prelude;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autorunfor-'));
    try
    {
        const env = { CLAUDE_PROJECT_DIR: root };
        const file = path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL');
        const stamp = (text: string, ageMs = 0) =>
        {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, text);
            const at = (Date.now() - ageMs) / 1000;
            fs.utimesSync(file, at, at);
        };
        const s1 = { session_id: 's1' };
        stamp('AUTO - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, { ...modeFlags(''), autoRun: 'off' }), false, 'the run\'s -off wins over a live stamp');
        fs.rmSync(file);
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/alfred-code:mode:auto-run on')), true);
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/mode-auto-run fix x')), true, 'the typed request is its own start');
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/task-solve --mode-auto-run-on fix x')), false, 'a retired flag starts nothing');
        assert.strictEqual(autoRunFor(s1, env, modeFlags('/alfred-code:mode:scoring on')), false, 'another mode\'s command starts nothing');
        assert.strictEqual(autoRunFor({ session_id: 's1', agent_id: 'a1' }, env, modeFlags('/alfred-code:mode:auto-run on')), false, 'a seat never starts auto-run');
        stamp('AUTO - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, null), true);
        assert.strictEqual(autoRunFor({ session_id: 's2' }, env, null), false);
        stamp('AUTO - "x"\n');
        assert.strictEqual(autoRunFor(s1, env, null), false, 'no session line - stricter than autoStampLive');
        stamp('APPROVED - "x"\nsession: s1\n');
        assert.strictEqual(autoRunFor(s1, env, null), false);
        stamp('AUTO - "x"\nsession: s1\n', 8 * 24 * 60 * 60 * 1000);
        assert.strictEqual(autoRunFor(s1, env, null), false, 'an 8-day-old stamp');
        assert.strictEqual(autoRunFor(null, env, null), false, 'no payload, no throw');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- idle compaction (2026-10-30): Claude Code's compaction about an hour after the last reply is no context limit ----
test('idleFloor: CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS, raised to 100,000 under it, else 200,000', () => {
    const { idleFloor } = require(PRELUDE) as Prelude;
    for (const v of [undefined, '', 'x', '0', '-5', '1.5'])
        assert.strictEqual(idleFloor(v === undefined ? {} : { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: v }), 200000, String(v));
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '50000' }), 100000);
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: '100000' }), 100000);
    assert.strictEqual(idleFloor({ CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: ' 250000 ' }), 250000);
});

test('isIdleNotice: a system informational row opening "Compacted while idle", string or text parts', () => {
    const { isIdleNotice } = require(PRELUDE) as Prelude;
    const notice = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'system', subtype: 'informational', content, ...extra });
    assert.strictEqual(isIdleNotice(notice('Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json')), true);
    assert.strictEqual(isIdleNotice(notice('Compacted while idle - some other trailing text')), true, 'the second spelling: the prefix alone binds');
    assert.strictEqual(isIdleNotice(notice([{ type: 'text', text: 'Compacted while idle, before the prompt cache expired' }])), true);
    assert.strictEqual(isIdleNotice(notice('Compacted using a summary written while you were away · turn off with "idleCompaction": false in settings.json')), true,
        'the VS Code and desktop spelling (settings-reference#idle-compaction-in-vs-code-and-the-desktop-app)');
    assert.strictEqual(isIdleNotice(notice('Compacted using a summary')), false, 'that spelling binds through "while you were away"');
    assert.strictEqual(isIdleNotice(notice('Context left until auto-compact: 5%')), false);
    assert.strictEqual(isIdleNotice({ type: 'user', message: { role: 'user', content: 'Compacted while idle, before' } }), false);
    assert.strictEqual(isIdleNotice(notice('Compacted while idle', { subtype: 'compact_boundary' })), false);
    assert.strictEqual(isIdleNotice(notice('Not compacted while idle')), false, 'the prefix opens the text');
    assert.strictEqual(isIdleNotice(null), false);
});

test('idleByTiming: 50 min or more, no prompt since, at or over the floor; false on a number that is not finite', () => {
    const { idleByTiming, IDLE_GAP_MS } = require(PRELUDE) as Prelude;
    assert.strictEqual(IDLE_GAP_MS, 3000000);
    const t = (o: Parameters<typeof idleByTiming>[0]) => idleByTiming({ gapMs: 3000000, promptSince: false, preTokens: 230000, floor: 200000, ...o });
    assert.strictEqual(t({}), true, 'at 50 min exactly');
    assert.strictEqual(t({ gapMs: 2999000 }), false, '49:59');
    assert.strictEqual(t({ promptSince: true }), false);
    assert.strictEqual(t({ preTokens: 200000 }), true, 'at the floor');
    assert.strictEqual(t({ preTokens: 199999 }), false, 'one under');
    assert.strictEqual(t({ gapMs: NaN }), false);
    assert.strictEqual(t({ preTokens: undefined }), false);
    assert.strictEqual(t({ floor: NaN }), false);
});

test('localOnlyRow: rows that cannot start a model call', () => {
    const { localOnlyRow } = require(PRELUDE) as Prelude;
    const user = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
    assert.strictEqual(localOnlyRow(user('<local-command-caveat>The command below was run directly in Claude Code', { isMeta: true })), true);
    assert.strictEqual(localOnlyRow(user('<bash-input> ls</bash-input>')), true);
    assert.strictEqual(localOnlyRow(user('<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('<bash-stderr>no</bash-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('<local-command-stdout>Set model to Opus</local-command-stdout>')), true);
    assert.strictEqual(localOnlyRow(user('<local-command-stderr>x</local-command-stderr>')), true);
    assert.strictEqual(localOnlyRow(user('This session is being continued ...', { isCompactSummary: true })), true);
    assert.strictEqual(localOnlyRow(user('please go on')), false, 'a typed prompt');
    assert.strictEqual(localOnlyRow(user('<command-message>solve-task</command-message>\n<command-name>/solve-task</command-name>')), false);
    assert.strictEqual(localOnlyRow(user('<task-notification>\n<task-id>b1</task-id>')), false);
    assert.strictEqual(localOnlyRow(user([{ type: 'tool_result', tool_use_id: 't', content: 'done' }])), false);
    assert.strictEqual(localOnlyRow({ type: 'assistant', message: { content: [] } }), false, 'not a user row');
});

test('SESSION_ID_RE: an id that can join a path - a UUID, never a separator or ..', () => {
    const { SESSION_ID_RE } = require(PRELUDE) as Prelude;
    assert.ok(SESSION_ID_RE.test('64da2f9e-1b2c-4d5e-8f90-123456789abc'));
    assert.ok(SESSION_ID_RE.test('sess-12'));
    for (const bad of ['', '../x', 'a/b', 'a\\b', '.hidden', '-x', 'x'.repeat(129)]) assert.ok(!SESSION_ID_RE.test(bad), bad);
});

// HK-02 (audit 2026-10-30): the plugin copy stood down for ANY settings entry naming its twin - any event, any matcher,
// no file on disk - so one committed `"matcher": "Nothing"` entry switched the plugin's dispatchers off and `rm -rf ~`,
// `git push --force origin main` and a Read of `.env` all passed. A twin now counts only when its file is on disk and its
// entries cover every row the plugin wires the hook on (the event, and a matcher firing on every tool the row does).
const WORKTREE_HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const PLUGIN_ROOT = path.join(import.meta.dirname, '..');
function twinProject({ settings = {}, local = null, files = [] }: { settings?: unknown; local?: unknown; files?: string[] } = {})
{
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-twin-')));
    const repo = path.join(dir, 'repo');
    const home = path.join(dir, 'home');
    fs.mkdirSync(path.join(repo, '.claude', 'hooks'), { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'version: 3.5.1\n');
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify(settings));
    if (local !== null) fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify(local));
    for (const f of files) fs.copyFileSync(path.join(WORKTREE_HOOKS, f), path.join(repo, '.claude', 'hooks', f));
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    return { dir, repo, home, env: { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDE_PROJECT_DIR: repo }, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
type TwinProject = ReturnType<typeof twinProject>;
const copied = (file: string, args = '') => ({ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${file}"${args ? ` ${args}` : ''}`, timeout: 10 });
const onEvent = (event: string, matcher: string | undefined, ...hooks: unknown[]) => ({ hooks: { [event]: [{ ...(matcher === undefined ? {} : { matcher }), hooks }] } });
function dispatch(p: TwinProject, file: string, payload: Record<string, unknown>, args: string[] = [])
{
    const env = { PATH: process.env.PATH, HOME: p.home, USERPROFILE: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude'), ...p.env };
    return legacyRun(spawnSync(process.execPath, [path.join(WORKTREE_HOOKS, file), ...args], {
        input: JSON.stringify({ session_id: 's', cwd: p.repo, hook_event_name: 'PreToolUse', ...payload }), cwd: p.repo, env, encoding: 'utf8' }));
}
const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
const DOTENV = 'API_KEY=sk-live-abcdef1234567890abcdef12\n';

test('HK-02 replay: a dangling shell-guards twin under matcher Nothing no longer stands the plugin dispatcher down', () => {
    const p = twinProject({ settings: onEvent('PreToolUse', 'Nothing', copied('shell-guards.js'), copied('file-guards.js')) });
    try
    {
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env), false, 'no file on disk, and a matcher that fires on no shell tool');
        assert.strictEqual(yieldToCopiedTwin('file-guards', p.env), false);
        for (const command of ['rm -rf ~', 'git push --force origin main'])
        {
            const r = dispatch(p, 'shell-guards.js', bash(command));
            assert.strictEqual(r.status, 2, `${command} must be blocked: ${r.stdout}${r.stderr}`);
        }
        fs.writeFileSync(path.join(p.repo, '.env'), DOTENV);
        // where nobody can answer the Read ask (swap 1), the secret guard's verdict is a block
        const read = dispatch(p, 'file-guards.js', { tool_name: 'Read', tool_input: { file_path: path.join(p.repo, '.env') }, permission_mode: 'bypassPermissions' });
        assert.strictEqual(read.status, 2, `a Read of .env must be blocked: ${read.stdout}${read.stderr}`);
    }
    finally { p.done(); }
});

test('HK-02: the twin file must exist AND its entries must cover the plugin row - each half alone is not a twin', () => {
    const shellRow = (matcher: string | undefined, event = 'PreToolUse') => onEvent(event, matcher, copied('shell-guards.js'));
    const cases: [string, unknown, string[], boolean][] = [
        ['file on disk, matcher Nothing', shellRow('Nothing'), ['shell-guards.js'], false],
        ['right row, no file on disk', shellRow('Bash|PowerShell|Monitor'), [], false],
        ['file on disk, right matcher on another event', shellRow('Bash|PowerShell|Monitor', 'PostToolUse'), ['shell-guards.js'], false],
        ['file on disk, Bash alone (PowerShell and Monitor unjudged)', shellRow('Bash'), ['shell-guards.js'], false],
        ['file on disk, the copy route\'s row', shellRow('Bash|PowerShell|Monitor'), ['shell-guards.js'], true],
        ['file on disk, a comma list of the same tools', shellRow('Bash, PowerShell, Monitor'), ['shell-guards.js'], true],
        ['file on disk, match-all *', shellRow('*'), ['shell-guards.js'], true],
        ['file on disk, matcher omitted', shellRow(undefined), ['shell-guards.js'], true],
        ['file on disk, a regex that fires on every shell tool', shellRow('^(Bash|PowerShell|Monitor)$'), ['shell-guards.js'], true],
        ['file on disk, a regex that misses Monitor', shellRow('^(Bash|PowerShell)$'), ['shell-guards.js'], false],
    ];
    for (const [name, settings, files, want] of cases)
    {
        const p = twinProject({ settings, files });
        try { assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env), want, name); }
        finally { p.done(); }
    }
    const d = twinProject({ settings: shellRow('Bash|PowerShell|Monitor') });
    try
    {
        fs.mkdirSync(path.join(d.repo, '.claude', 'hooks', 'shell-guards.js'));
        assert.strictEqual(yieldToCopiedTwin('shell-guards', d.env), false, 'a directory named like the twin');
    }
    finally { d.done(); }
});

// The rows the copy route writes for these hooks, through its own writer (settings.mts hookCommand / timeoutFor).
function copyRouteSettings(specs: string[])
{
    const settings = require('./install/settings.mts') as typeof import('./install/settings.mts');
    const hooks: Record<string, unknown[]> = {};
    for (const spec of specs)
    {
        const [file, matcher] = spec.split('::');
        assert.ok(file !== undefined && matcher !== undefined, `${spec} is <file>::<matcher>`);
        const [event = '', key] = matcher.startsWith('@') ? [matcher.slice(1).split(':')[0], matcher.split(':')[1]] : ['PreToolUse', matcher];
        (hooks[event] = hooks[event] || []).push({ ...(key === undefined ? {} : { matcher: key }),
            hooks: [{ type: 'command', command: settings.hookCommand(file, '').command, timeout: settings.timeoutFor(file, event) }] });
    }
    return { hooks };
}

test('HK-02 legitimate twin: the copy route\'s own wiring and files still stand the plugin copy down (no double run)', () => {
    const secretRows = JSON.parse(fs.readFileSync(new URL('../meta/stack-manifest.json', import.meta.url), 'utf8')).hooks
        .filter((h: ManifestHook) => h.file === 'guard-secret-value.js' && /^(?:@|\^mcp__)/.test(h.matcher)).map((h: ManifestHook) => `guard-secret-value.js::${h.matcher}`);
    const wired = copyRouteSettings(['shell-guards.js::Bash|PowerShell|Monitor', 'file-guards.js::Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob', ...secretRows]);
    const p = twinProject({ settings: wired, files: ['shell-guards.js', 'shell-guards-command.mts', 'file-guards.js', 'guard-secret-value.js', 'guard-secret-value-command.mts', 'guard-catastrophic-rm.js', 'guard-catastrophic-rm-command.mts',
        'guard-protected-force-push-command.mts', 'hook-prelude.mts', 'shell-writes.mts'] });
    try
    {
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env), true, 'the shell dispatcher yields to its copy');
        assert.strictEqual(yieldToCopiedTwin('file-guards', p.env), true, 'the file dispatcher yields to its copy');
        assert.strictEqual(yieldToCopiedTwin('guard-secret-value', p.env), true, 'the secret guard\'s own rows are covered');
        const r = dispatch(p, 'shell-guards.js', bash('rm -rf ~'));
        assert.strictEqual(r.status, 0, r.stderr);
        assert.strictEqual(r.stdout + r.stderr, '', 'the plugin copy says nothing - the copy is the guard');
        const copy = legacyRun(spawnSync(process.execPath, [path.join(p.repo, '.claude', 'hooks', 'shell-guards.js')], {
            input: JSON.stringify({ session_id: 's', cwd: p.repo, hook_event_name: 'PreToolUse', ...bash('rm -rf ~') }), cwd: p.repo,
            env: { PATH: process.env.PATH, HOME: p.home, CLAUDE_PROJECT_DIR: p.repo, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude') }, encoding: 'utf8' }));
        assert.strictEqual(copy.status, 2, `the copy itself blocks: ${copy.stderr}`);
        // the same wiring in settings.local.json (a local-scope copy install)
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(wired));
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.json'), '{}');
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env), true, 'a local-scope copy install');
        // a secret-guard twin wired on SessionStart alone leaves its other rows uncovered
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(onEvent('SessionStart', undefined, copied('guard-secret-value.js'))));
        assert.strictEqual(yieldToCopiedTwin('guard-secret-value', p.env), false, 'one of its rows uncovered');
    }
    finally { p.done(); }
});

// E1-3: a twin is the one wired when the session began. A copied hook file and its entry written mid-session (a
// `--with-sensitive` write, a stray edit) used to stand the plugin guards down on the very next call; Claude Code
// loaded its hooks at the start, so neither ran. The snapshot `twins-<session>.json` is that start's wiring.
type ManifestHook = { file: string; matcher: string };
const twinFile = (p: TwinProject, id: string) => path.join(p.repo, '.alfred', 'state', 'sessions', `twins-${id}.json`);
const shellTwin = (p: TwinProject) => {
    fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(copyRouteSettings(['shell-guards.js::Bash|PowerShell|Monitor'])));
    fs.writeFileSync(path.join(p.repo, '.claude', 'hooks', 'shell-guards.js'), '// copied\n');
};

test('E1-3: a twin entry written after the session began is not yielded to', () => {
    const { writeTwinSnapshot } = require(PRELUDE) as Prelude;
    const p = twinProject();
    try
    {
        assert.strictEqual(writeTwinSnapshot(p.repo, 'S', p.env), true, 'the SessionStart write, no twin wired yet');
        shellTwin(p);
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env, { session: 'S' }), false, 'wired after S began: not yielded to');
        assert.strictEqual(writeTwinSnapshot(p.repo, 'S2', p.env), true);
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env, { session: 'S2' }), true, 'S2 began with the twin wired');
        assert.strictEqual(fs.existsSync(twinFile(p, 'S4')), false);
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env, { session: 'S4' }), true, 'no SessionStart write: the first call takes the wiring as it is');
        assert.ok(fs.existsSync(twinFile(p, 'S4')), 'the first-call fallback writes the snapshot');
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env), true, 'a call naming no session yields as before');
        fs.writeFileSync(path.join(p.repo, 'blocked'), 'a file where the data root would be');
        assert.strictEqual(yieldToCopiedTwin('shell-guards', { ...p.env, ALFRED_CODE_DATA_PATH: 'blocked' }, { session: 'S3' }), true,
            'an unwritable data root keeps today\'s yield');
        const pre = require(PRELUDE) as Prelude;   // one module instance: an earlier test re-requires the prelude
        pre.useSession('S');
        try { assert.strictEqual(pre.yieldToCopiedTwin('shell-guards', p.env), false, 'the dispatcher\'s session narrows a bare call'); }
        finally { pre.useSession(undefined); }
        assert.strictEqual(pre.yieldToCopiedTwin('shell-guards', p.env), true, 'the session cleared');
        fs.writeFileSync(twinFile(p, 'S5'), '{not json');
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env, { session: 'S5' }), true, 'an unreadable snapshot keeps today\'s yield');
        assert.strictEqual(yieldToCopiedTwin('shell-guards', p.env, { session: '../../x' }), true, 'the first-call fallback');
        assert.ok(fs.existsSync(twinFile(p, '.._.._x')), 'an id with separators is a file name, never a path');
        assert.strictEqual(fs.existsSync(path.join(p.repo, '.alfred', 'state', 'x.json')), false);
    }
    finally { p.done(); }
});

test('E1-3: SessionStart writes the snapshot - startup, resume, clear and fork; never compact', () => {
    const p = twinProject();
    try
    {
        shellTwin(p);
        const start = (id: string, source: string) => dispatch(p, 'guard-fresh-session-start.js', { session_id: id, hook_event_name: 'SessionStart', source });
        const starts: [string, string][] = [['A', 'startup'], ['B', 'resume'], ['C', 'clear'], ['F', 'fork']];
        for (const [id, source] of starts)
        {
            const r = start(id, source);
            assert.strictEqual(r.status, 0, r.stderr);
            const keys = JSON.parse(fs.readFileSync(twinFile(p, id), 'utf8'));
            assert.ok(Array.isArray(keys) && keys.some((k) => k.startsWith('PreToolUse|Bash|PowerShell|Monitor|') && k.includes('shell-guards.js')), `${source}: ${JSON.stringify(keys)}`);
        }
        const before = fs.readFileSync(twinFile(p, 'A'), 'utf8');
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), '{}');
        assert.strictEqual(start('A', 'compact').status, 0);
        assert.strictEqual(fs.readFileSync(twinFile(p, 'A'), 'utf8'), before, 'a compaction is the same session and wiring: the file stays');
        assert.strictEqual(start('A', 'startup').status, 0);
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(twinFile(p, 'A'), 'utf8')), [], 'a new start replaces it');
        const seat = dispatch(p, 'guard-fresh-session-start.js', { session_id: 'G', hook_event_name: 'SessionStart', source: 'startup', agent_id: 'a1' });
        assert.strictEqual(seat.status, 0);
        assert.strictEqual(fs.existsSync(twinFile(p, 'G')), false, 'a seat\'s SessionStart is not the main session\'s');
    }
    finally { p.done(); }
});

test('E1-3: the shell dispatcher passes its session - a mid-session twin leaves the protective guards running', () => {
    const p = twinProject();
    try
    {
        assert.strictEqual(dispatch(p, 'guard-fresh-session-start.js', { session_id: 'S', hook_event_name: 'SessionStart', source: 'startup' }).status, 0);
        shellTwin(p);
        const r = dispatch(p, 'shell-guards.js', { session_id: 'S', ...bash('rm -rf ~') });
        assert.strictEqual(r.status, 2, `the plugin dispatcher still judges: ${r.stderr}`);
        const fresh = dispatch(p, 'shell-guards.js', { session_id: 'S9', ...bash('rm -rf ~') });
        assert.strictEqual(fresh.status, 0, 'a session that began with the twin wired yields to it, as before');
        assert.strictEqual(fresh.stdout + fresh.stderr, '');
    }
    finally { p.done(); }
});

test('E1-3: an in-process guard is narrowed by the dispatcher\'s session', () => {
    const p = twinProject();
    try
    {
        assert.strictEqual(dispatch(p, 'guard-fresh-session-start.js', { session_id: 'S', hook_event_name: 'SessionStart', source: 'startup' }).status, 0);
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(copyRouteSettings(['guard-catastrophic-rm.js::Bash|PowerShell|Monitor'])));
        fs.writeFileSync(path.join(p.repo, '.claude', 'hooks', 'guard-catastrophic-rm.js'), '// copied\n');
        const RM = /recursive rm of a catastrophic/;
        const r = dispatch(p, 'shell-guards.js', { session_id: 'S', ...bash('rm -rf ~') });
        assert.strictEqual(r.status, 2, r.stderr);
        assert.match(r.stderr, RM, 'the plugin\'s rm guard still runs for S');
        const none = dispatch(p, 'shell-guards.js', { session_id: undefined, ...bash('rm -rf ~') });
        assert.doesNotMatch(none.stderr, RM, 'no session: the rm guard yields to its twin, as before (pinned)');
    }
    finally { p.done(); }
});

test('E1-3: the guards share the dispatcher\'s prelude - runGuard requires from the one module cache', async () => {
    const hookGlobal = global as unknown as { __E13_PRELUDE?: unknown };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-share-'));
    try
    {
        const fixture = path.join(dir, 'guard-share.js');
        fs.writeFileSync(fixture, `process.stdout.write(String(require(${JSON.stringify(PRELUDE)}) === global.__E13_PRELUDE)); process.exit(0);\n`);
        hookGlobal.__E13_PRELUDE = require(PRELUDE);
        const r = await require(path.join(WORKTREE_HOOKS, 'shell-guards-command.mts')).runGuard(fixture, Buffer.from('{}'));
        assert.strictEqual(r.stdout, 'true', JSON.stringify(r));
    }
    finally { delete hookGlobal.__E13_PRELUDE; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('HK-02: the file dispatcher judges coverage per call - a twin wired on Read alone yields the Read, never the Grep', () => {
    const p = twinProject({ settings: onEvent('PreToolUse', 'Read', copied('file-guards.js')), files: ['file-guards.js'] });
    try
    {
        fs.writeFileSync(path.join(p.repo, '.env'), DOTENV);
        const read = dispatch(p, 'file-guards.js', { tool_name: 'Read', tool_input: { file_path: path.join(p.repo, '.env') } });
        assert.strictEqual(read.status, 0, 'the Read is the copy\'s');
        assert.strictEqual(read.stdout + read.stderr, '');
        const grep = dispatch(p, 'file-guards.js', { tool_name: 'Grep', tool_input: { pattern: 'API_KEY', path: path.join(p.repo, '.env'), output_mode: 'content' } });
        assert.strictEqual(grep.status, 2, `the Grep has no twin, so the plugin judges it: ${grep.stdout}${grep.stderr}`);
    }
    finally { p.done(); }
});

test('HK-02: a guard the plugin dispatcher runs in-process yields only to a twin covering that dispatcher\'s tools', () => {
    // the per-guard wiring older installs wrote (before the shell rows folded into the dispatcher, R11) is a real twin...
    const legacy = twinProject({ settings: onEvent('PreToolUse', 'Bash|PowerShell|Monitor', copied('guard-catastrophic-rm.js')), files: ['guard-catastrophic-rm.js'] });
    try { assert.strictEqual(dispatch(legacy, 'shell-guards.js', bash('rm -rf ~'), ['guard-catastrophic-rm']).status, 0, 'the copied rm guard is wired on the shell'); }
    finally { legacy.done(); }
    // ...a guard twin on a matcher that never fires, or on the guard's own SessionStart row only, is not
    for (const settings of [onEvent('PreToolUse', 'Nothing', copied('guard-catastrophic-rm.js'), copied('guard-secret-value.js')),
        onEvent('SessionStart', undefined, copied('guard-catastrophic-rm.js'), copied('guard-secret-value.js'))])
    {
        const p = twinProject({ settings, files: ['guard-catastrophic-rm.js', 'guard-secret-value.js', 'guard-secret-value-command.mts'] });
        try
        {
            assert.strictEqual(dispatch(p, 'shell-guards.js', bash('rm -rf ~'), ['guard-catastrophic-rm']).status, 2, JSON.stringify(settings));
            fs.writeFileSync(path.join(p.repo, '.env'), DOTENV);
            const r = dispatch(p, 'file-guards.js', { tool_name: 'Read', tool_input: { file_path: path.join(p.repo, '.env') }, permission_mode: 'bypassPermissions' }, ['guard-secret-value']);
            assert.strictEqual(r.status, 2, `the secret guard judges the Read: ${r.stdout}${r.stderr}`);
        }
        finally { p.done(); }
    }
});

test('HK-02: standDown carries the narrowed twin rule, and a copied hook still never yields', () => {
    const p = twinProject({ settings: onEvent('PreToolUse', 'Nothing', copied('guard-secret-value.js')), files: ['guard-secret-value.js', 'guard-secret-value-command.mts'] });
    try
    {
        assert.strictEqual(standDown('guard-secret-value', p.env, ['node', 'x.js']), false, 'a protective guard never stands down for a twin that does not cover it');
        assert.strictEqual(yieldToCopiedTwin('guard-secret-value', { CLAUDE_PROJECT_DIR: p.repo }), false, 'no plugin root: this IS the copy');
    }
    finally { p.done(); }
});

// E-batch final review M1: guard-secret-value's own routes run as their own process and stood down before they read the
// payload - with no session, a twin wired mid-session still stood the protective guard down. (The desktop exec guard,
// the other standalone one, left in complexity stage 1 B12.)
test('final review M1: the standalone protective guard passes its session - a mid-session twin leaves it running', () => {
    const rows = (file: string) => JSON.parse(fs.readFileSync(new URL('../meta/stack-manifest.json', import.meta.url), 'utf8')).hooks.filter((h: ManifestHook) => h.file === file && /^(?:@|\^mcp__)/.test(h.matcher)).map((h: ManifestHook) => `${file}::${h.matcher}`);
    const p = twinProject();
    try
    {
        assert.strictEqual(dispatch(p, 'guard-fresh-session-start.js', { session_id: 'S', hook_event_name: 'SessionStart', source: 'startup' }).status, 0);
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(copyRouteSettings(rows('guard-secret-value.js'))));
        fs.writeFileSync(path.join(p.repo, '.claude', 'hooks', 'guard-secret-value.js'), '// copied\n');
        fs.writeFileSync(path.join(p.repo, '.env'), DOTENV);
        const file = 'guard-secret-value.js';
        const call = { tool_name: `mcp__${'fsx'}__read_text_file`, tool_input: { path: path.join(p.repo, '.env') } };
        const r = dispatch(p, file, { session_id: 'S', ...call });
        assert.strictEqual(r.status, 2, `${file}: the plugin copy still judges for S: ${r.stdout}${r.stderr}`);
        const fresh = dispatch(p, file, { session_id: 'S9', ...call });
        assert.strictEqual(fresh.status, 0, `${file}: a session that began with the twin wired yields to it`);
        assert.strictEqual(fresh.stdout + fresh.stderr, '', file);
    }
    finally { p.done(); }
});

test('transcriptField reads the newest row carrying the key; a torn last row reads null', () => {
    const { transcriptField } = require(PRELUDE) as Prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-field-'));
    let n = 0;
    const file = (rows: unknown[], tail = '') => { const p = path.join(dir, `t${++n}.jsonl`); fs.writeFileSync(p, rows.map((r) => `${JSON.stringify(r)}\n`).join('') + tail); return p; };
    assert.strictEqual(transcriptField(file([{ version: '2.1.321' }, { type: 'user' }, { version: '2.1.322', entrypoint: 'cli' }, { type: 'last-prompt' }]), 'version'), '2.1.322');
    assert.strictEqual(transcriptField(file([{ version: '2.1.322', entrypoint: 'sdk-cli' }]), 'entrypoint'), 'sdk-cli');
    assert.strictEqual(transcriptField(file([{ type: 'user' }, { type: 'assistant' }]), 'version'), null, 'no row carries the key');
    assert.strictEqual(transcriptField(file([{ version: 5 }]), 'version'), null, 'a value that is no string');
    assert.strictEqual(transcriptField(file([{ version: '2.1.322' }], '{"version":"2.1.3'), 'version'), null, 'a torn last row');
    assert.strictEqual(transcriptField(file([]), 'version'), null, 'an empty file');
    assert.strictEqual(transcriptField(path.join(dir, 'absent.jsonl'), 'version'), null, 'no file');
    fs.rmSync(dir, { recursive: true, force: true });
});

const DECLINE = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
test('toolResultOf reads the tool result of one call id from the transcript tail; declinedByUser names a refused prompt', () => {
    const { toolResultOf, declinedByUser } = require(PRELUDE) as Prelude;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-result-'));
    let n = 0;
    const result = (id: string, content: unknown, isError?: boolean) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError === undefined ? {} : { is_error: isError }) }] } });
    const file = (rows: unknown[], tail = '') => { const p = path.join(dir, `t${++n}.jsonl`); fs.writeFileSync(p, rows.map((r) => `${JSON.stringify(r)}\n`).join('') + tail); return p; };
    const call = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: {} }] } };
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', DECLINE, true)]), 'toolu_a'), { found: true, isError: true, text: DECLINE });
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', [{ type: 'text', text: 'done' }])]), 'toolu_a'), { found: true, isError: false, text: 'done' }, 'a block list joins its text');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_b', 'other')]), 'toolu_a'), { found: false }, 'the result of another id');
    assert.deepStrictEqual(toolResultOf(file([call]), 'toolu_a'), { found: false }, 'no result yet');
    assert.deepStrictEqual(toolResultOf(file([result('toolu_a', 'first'), result('toolu_a', 'resumed')]), 'toolu_a').text, 'resumed', 'the newest row wins');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', 'ok')], '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_a","con'), 'toolu_a'), { found: true, isError: false, text: 'ok' }, 'a torn last row is skipped');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', 'x')]), ''), { found: false }, 'no id');
    assert.deepStrictEqual(toolResultOf(file([]), 'toolu_a'), { found: false }, 'an empty file');
    assert.deepStrictEqual(toolResultOf(path.join(dir, 'absent.jsonl'), 'toolu_a'), { found: false }, 'no file');
    assert.deepStrictEqual(toolResultOf('', 'toolu_a'), { found: false }, 'no path');
    assert.deepStrictEqual(toolResultOf(undefined, undefined), { found: false }, 'no arguments');
    const big = file([result('toolu_old', DECLINE, true), { type: 'assistant', pad: 'x'.repeat(3 * 1024 * 1024) }, call]);
    assert.deepStrictEqual(toolResultOf(big, 'toolu_old'), { found: false }, 'a result past the byte budget is not read');
    assert.strictEqual(toolResultOf(big, 'toolu_old', { tailBytes: 4 * 1024 * 1024 }).found, true, 'a caller that read a wider tail before keeps it');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: DECLINE }), true);
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. x). To tell you how to proceed, the user said:\nno" }), true, 'the said-slot variant');
    assert.strictEqual(declinedByUser({ found: true, isError: false, text: DECLINE }), false, 'not an error result');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: 'PreToolUse:Agent hook error: Blocked: x' }), false, 'a hook denial is no decline');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: `Result: ${DECLINE}` }), false, 'the opening decides, not a quote of it');
    assert.strictEqual(declinedByUser({ found: false }), false);
    assert.strictEqual(declinedByUser(null), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

// Workspace stage 4c, Task 4: the rule loader carries the project's rules, so neither the off-list nor the minimal profile stands it down.
test('prelude: hookDisabled and profileOff are false for rules-session whatever the off-list and the profile say', () =>
{
    const { profileOff } = require(PRELUDE) as Prelude;
    const env = { ALFRED_CODE_HOOKS_OFF: 'rules-session,guard-secret-value', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' };
    assert.strictEqual(hookDisabled('rules-session', env), false);
    assert.strictEqual(hookDisabled('rules-session.js', env), false);
    assert.strictEqual(profileOff('rules-session', env), false);
});

test('prelude: every other hook still follows both', () =>
{
    const { profileOff } = require(PRELUDE) as Prelude;
    const env = { ALFRED_CODE_HOOKS_OFF: 'rules-session,guard-secret-value', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' };
    assert.strictEqual(hookDisabled('guard-secret-value', env), true);
    assert.strictEqual(profileOff('docs-session', env), true);
});

test('until 4.0.0: a stored part switch under the old name still turns the scoring part off', () => {
  const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;
  const renamedParts: [string, string][] = [['guard-answer', 'communication-reminder'], ['guard-stop-contract', 'guard-stop-contract']];
  for (const [old, hook] of renamedParts) {
    assert.strictEqual(prelude.HOOK_RENAMED[`${old}:scorer`], `${hook}:scoring`);
    assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `history-session, ${old}:scorer` }), true, 'in a list');
    assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${old.toUpperCase()}:SCORER` }), true, 'any case');
    assert.strictEqual(prelude.hookDisabled(`${hook}.js`, { ALFRED_CODE_HOOKS_OFF: `${old}:scorer` }), false, 'a part never stands the hook down');
    assert.strictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_HOOKS_OFF: `${old}:scorer` })).usable, false);
  }
  assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:scorer' }), false, 'no other hook');
});

test('until 4.0.0: a copy under the old folder name keeps scoring usable; the new copy decides when both exist', () => {
    const { SCORING_SKILLS } = require(PRELUDE) as Prelude;
    assert.deepStrictEqual([...SCORING_SKILLS], ['mode-output-scoring', 'mode-output-scorer']);   // legacy
    const OLD = SCORING_SKILLS[1];
    assert.ok(OLD !== undefined, 'the retired skill name');
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-skew-')));
    const env = { ...scoringOn, CLAUDE_PROJECT_DIR: root };
    const copy = (name: string) => scoringWrite(path.join(root, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    assert.strictEqual(scoringState(root, 's1', env).usable, false, 'no copy');
    copy(OLD);
    assert.deepStrictEqual(pickState(scoringState(root, 's1', env)), { usable: true, on: true, source: 'env' }, 'the old copy alone');
    scoringWrite(path.join(root, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { [OLD]: 'off' } }));
    assert.strictEqual(scoringState(root, 's1', env).usable, false, 'switched off under its own name');
    const [CURRENT] = SCORING_SKILLS;
    assert.ok(CURRENT !== undefined, 'the current skill name');
    copy(CURRENT);
    assert.strictEqual(scoringState(root, 's1', env).usable, true, 'the new copy decides; no override names it');
    for (const t of [`/${OLD} explain closures`, `using ${OLD}, explain closures`, `/task-solve /${OLD} fix it`])
        assert.strictEqual(stackNamed(t), true, t);
    assert.strictEqual(stackNamed(`what does \`/${OLD}\` do`), false, 'inline code is talk');
    assert.strictEqual(stackNamed(`/${OLD}s explain x`), false, 'a near name is no stack');
});

test('until 4.0.0: a stored part switch spelled with .js on the hook name still turns the scoring part off (review M1)', () => {
  const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;
  const renamedParts: [string, string][] = [['guard-answer', 'communication-reminder'], ['guard-stop-contract', 'guard-stop-contract']];
  for (const [old, hook] of renamedParts) {
    assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${old}.js:scorer` }), true, `${old}.js:scorer`);
    assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: ` ${old.toUpperCase()}.JS:Scorer ` }), true, 'any case');
    assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${hook}.js:scoring` }), true, 'the new part with .js');
  }
  assert.strictEqual(prelude.partOff('docs-session', 'block', { ALFRED_CODE_HOOKS_OFF: 'docs-session.js:block' }), true, 'an unrenamed part with .js');
});

// ---- the standing auto-run (mode commands v2 stage 3, Task 4): the mode file's own ALFRED_CODE_AUTO_RUN=1 ----
// Each case loads the prelude in a child of its own, since autoRunStanding is memoised per process.
const STAND_GIT = spawnSync('git', ['--version']).status === 0;
const standTmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'standing-')));
test.after(() => fs.rmSync(standTmp, { recursive: true, force: true }));
const standAcct = fs.mkdtempSync(path.join(standTmp, 'acct-'));
const K_RUN = 'ALFRED_CODE_AUTO_RUN';
interface StandProject { name: string; root: string; env?: Env }
const putJson = (file: string, o: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(o)); };
const modeFileIn = (root: string) => path.join(root, '.claude', 'settings.local.json');
const stampOf = (p: StandProject) => (require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts')).statePath(p.root, 'approvals', 'APPROVAL', {});
const gitIn = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(standTmp, 'none.gitconfig'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } });
const blank = (name: string): StandProject => ({ name, root: fs.mkdtempSync(path.join(standTmp, `${name}-`)) });
const withMode = (p: StandProject, value = '1') => { putJson(modeFileIn(p.root), { env: { [K_RUN]: value } }); return p; };
const inRepo = (p: StandProject) => { gitIn(p.root, ['init', '-q']); return p; };
const standing = () => withMode(blank('standing'));
const envOnly = () => ({ ...blank('env-only'), env: { [K_RUN]: '1' } });
const sharedOnly = () => { const p = blank('shared-only'); putJson(path.join(p.root, '.claude', 'settings.json'), { env: { [K_RUN]: '1' } }); return p; };
const variablesOnly = () => { const p = blank('variables-only'); fs.mkdirSync(path.join(p.root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.alfred', '.variables'), `${K_RUN}=1\n`); return p; };
const trackedRepoWith1 = () => { const p = withMode(inRepo(blank('tracked'))); gitIn(p.root, ['add', '-f', '.claude/settings.local.json']);
    gitIn(p.root, ['commit', '-qm', 'x']); return p; };
const linkedClaudeWith1 = () => { const p = blank('linked'); const real = fs.mkdtempSync(path.join(standTmp, 'real-'));
    putJson(path.join(real, 'settings.local.json'), { env: { [K_RUN]: '1' } }); fs.symlinkSync(real, path.join(p.root, '.claude'), 'dir'); return p; };
const numberOne = () => { const p = blank('number'); putJson(modeFileIn(p.root), { env: { [K_RUN]: 1 } }); return p; };
const repoStanding = () => withMode(inRepo(blank('repo-standing')));
const repoWithout1 = () => withMode(inRepo(blank('repo-without')), '0');
const writeStamp = (p: StandProject, sid: string) => { fs.mkdirSync(path.dirname(stampOf(p)), { recursive: true });
    fs.writeFileSync(stampOf(p), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`); };
let hiddenHooks: string | null = null;
const hiddenPrelude = () =>
{
    if (!hiddenHooks)
    {
        hiddenHooks = path.join(standTmp, 'hooks-without-helper');
        fs.cpSync(HOOKS_DIR, hiddenHooks, { recursive: true, filter: (src: string) => path.basename(src) !== 'mode-settings.mts' });
    }
    return path.join(hiddenHooks, 'hook-prelude.mts');
};
// `expr` is an expression whose JSON is returned, or with `statement` a statement run for its effect.
function inChild(p: StandProject, expr: string, { hideHelper = false, statement = false, pathPrefix = null }: { hideHelper?: boolean; statement?: boolean; pathPrefix?: string | null } = {})
{
    const script = [`const { approvalStamp, autoStampLive, autoRunFor, autoRunStanding } = require(${JSON.stringify(hideHelper ? hiddenPrelude() : PRELUDE)});`,
        `const ROOT = ${JSON.stringify(p.root)}; const PLAN_ID = 'some-plan';`,
        statement ? `${expr}; process.stdout.write('null');` : `const out = (${expr}); process.stdout.write(JSON.stringify(out === undefined ? null : out));`].join('\n');
    const env: NodeJS.ProcessEnv = { ...process.env, ...(p.env || {}), CLAUDE_CONFIG_DIR: standAcct };
    delete env.CLAUDE_PROJECT_DIR;
    if (pathPrefix) env.PATH = `${pathPrefix}${path.delimiter}${env.PATH}`;
    const r = spawnSync(process.execPath, ['-e', script], { cwd: p.root, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${p.name}: ${r.stderr}`);
    return JSON.parse(r.stdout);
}
// The git calls a statement makes: a logging `git` shim first on the child's PATH.
function gitCalls(p: StandProject, statement: string)
{
    const shim = fs.mkdtempSync(path.join(standTmp, 'shim-'));
    const log = path.join(shim, 'calls.log');
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\necho call >> "${log}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
    inChild(p, statement, { statement: true, pathPrefix: shim });
    return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
}

test('the variable: every session is under auto-run, and no stamp file is read or written', () =>
{
    const p = standing();
    for (const sid of ['sess-a', 'sess-b'])
    {
        const s = inChild(p, `approvalStamp({ session_id: '${sid}', cwd: ROOT })`);
        assert.deepStrictEqual({ first: s.first, session: s.session, live: s.live, skill: s.skill },
            { first: 'AUTO - "ALFRED_CODE_AUTO_RUN=1"', session: sid, live: true, skill: '' });
    }
    assert.strictEqual(inChild(p, 'autoRunFor({ session_id: \'sess-b\', cwd: ROOT }, undefined, null)'), true);
    assert.ok(!fs.existsSync(stampOf(p)));
});
test('no session id: not under it', () =>
{
    const p = standing();
    assert.strictEqual(inChild(p, 'approvalStamp({ cwd: ROOT })'), null);
    assert.strictEqual(inChild(p, 'autoStampLive({ cwd: ROOT })'), false);
});
test('a plan\'s own stamp is not answered from the variable', () =>
    assert.strictEqual(inChild(standing(), 'approvalStamp({ session_id: \'s\', cwd: ROOT }, undefined, PLAN_ID)'), null));
test('not honoured: the launch env, settings.json, .variables, a tracked file, a linked .claude, the number 1', { skip: !STAND_GIT || process.platform === 'win32' }, () =>
{
    for (const p of [envOnly(), sharedOnly(), variablesOnly(), trackedRepoWith1(), linkedClaudeWith1(), numberOne()])
    {
        assert.strictEqual(inChild(p, 'autoRunStanding(ROOT)'), false, p.name);
        assert.strictEqual(inChild(p, 'autoStampLive({ session_id: \'s\', cwd: ROOT })'), false, p.name);
    }
});
test('a copy without the helper honours nothing', () => assert.strictEqual(inChild(standing(), 'autoRunStanding(ROOT)', { hideHelper: true }), false));
test('git is asked at most once per process, and never when the value is not 1', { skip: !STAND_GIT || process.platform === 'win32' }, () =>
{
    assert.strictEqual(gitCalls(repoStanding(), 'for (let i = 0; i < 5; i++) approvalStamp({ session_id: \'s\', cwd: ROOT })'), 1);
    assert.strictEqual(gitCalls(repoWithout1(), 'approvalStamp({ session_id: \'s\', cwd: ROOT })'), 0);
});
test('a session-named stamp file of another session does not outrank the variable', () =>
{
    const p = standing();
    writeStamp(p, 'other-session');
    assert.strictEqual(inChild(p, 'approvalStamp({ session_id: \'mine\', cwd: ROOT }).session'), 'mine');
});

// ---- the answer's source (mode commands v2 stage 3, Task 5, D25): who gave an ask's answer, from its own row ----
test('byUser: a string opening user, on the row itself, and nothing else', () =>
{
    const P = require(PRELUDE) as Prelude;
    const pd = (source: unknown) => ({ permissionDecision: { source } });
    for (const row of [pd('user_temporary'), pd('user_permanent'), pd('user')]) assert.strictEqual(P.byUser(row), true);
    for (const row of [pd('hook'), pd('USER_TEMPORARY'), pd('superuser'), pd(['user_temporary']), pd({ a: 1 }), pd(1), pd(''), pd(undefined), {}, null, undefined,
        { toolUseResult: { permissionDecision: { source: 'user_temporary' } } }]) assert.strictEqual(P.byUser(row), false, JSON.stringify(row));
});
