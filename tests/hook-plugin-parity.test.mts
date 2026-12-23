import { execFileSync } from 'node:child_process';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { loadManifest } from '../scripts/install/manifest.mts';

const require = createRequire(import.meta.url);

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();

interface HookPrelude { PROTECTIVE: Set<string> }
interface HookEvent { hook_event_name: string; tool_input?: { command?: string; file_path?: string }; [key: string]: unknown }
interface SpawnFailure { status?: number; stdout?: unknown; stderr?: unknown }

const HOOKS_DIR = path.join(import.meta.dirname, '..', 'stack', 'hooks');
// Every hook the manifest wires, read from the manifest itself - a hand list drifted twice (it once said
// 'fifteen' while the manifest held seventeen; no count is written here). The engines (docs.js, history.js,
// layout.mts, handoff.js) are copied beside them and never wired, so they carry no gate.
const WIRED = [...new Set(loadManifest(path.join(import.meta.dirname, '..')).catalogs.hooks.map((e) => (e.split('::')[0] ?? '').replace(/\.js$/, '')))];

// A payload every hook parses without acting: a benign Bash read in the project root.
const payload = (dir: string): string => JSON.stringify({
    session_id: 'parity-test',
    cwd: dir,
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'echo hello' },
});

function fixture(wiredHook: string): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-'));
    fs.mkdirSync(path.join(dir, '.claude'));
    // Set up: a project with no install record is gate 4's case (the last test here), not these.
    fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\n');
    fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({
        hooks: {
            PreToolUse: [{
                matcher: 'Bash',
                hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${wiredHook}.js"`, timeout: 10 }],
            }],
        },
    }));
    return dir;
}

function run(hook: string, dir: string, env?: Record<string, string>): { status: number; out: string }
{
    const file = path.join(HOOKS_DIR, hook + '.js');
    try
    {
        const out = execFileSync(process.execPath, [file], {
            input: payload(dir), encoding: 'utf8', timeout: 20000,
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env, CLAUDE_PROJECT_DIR: dir, ALFRED_CODE_HOOKS_OFF: '', ...env },
        });
        return { status: 0, out };
    }
    catch (err)
    {
        const failure = err as SpawnFailure;
        return { status: failure.status === undefined ? -1 : failure.status, out: String(failure.stdout || '') + String(failure.stderr || '') };
    }
}

test('every wired hook carries the gate block, and the engines do not', () => {
    assert.ok(WIRED.length >= 17, `the manifest read back ${WIRED.length} wired hooks`);
    for (const hook of WIRED)
    {
        const text = ((p: string) => [p, p.replace(/\.js$/, '-command.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(HOOKS_DIR, hook + '.js'));
        assert.ok(text.includes('STACK HOOK GATES'), `${hook} must carry the gate block`);
        // Options may follow the name (the dispatch guard's `{ setUp: false }`, M9); the name is what is held.
        assert.ok(text.includes(`standDown('${hook}')`) || text.includes(`standDown('${hook}',`), `${hook} must name ITSELF in standDown`);
        assert.ok(text.includes('require.main === module') || /\bif \(IS_MAIN\)|= IS_MAIN \? Promise\.resolve\(\)\.then\((?:main|\(\) => \(LOADED_WHOLE \? main\(\) : undefined\))\) : undefined;/.test(text), `${hook}'s gate must not fire when required by a test`);
    }
    for (const engine of ['docs.js', 'docs-command.mts', 'history.js', 'history-command.mts', 'layout.mts', 'handoff.js', 'handoff-command.mts'])
        assert.ok(!fs.readFileSync(path.join(HOOKS_DIR, engine), 'utf8').includes('STACK HOOK GATES'),
            `${engine} is an engine, never wired, so it carries no gate`);
});

test('every wired hook stands down when the project still wires its copied twin', () => {
    for (const hook of WIRED)
    {
        const dir = fixture(hook);
        const result = run(hook, dir, { CLAUDE_PLUGIN_ROOT: '/somewhere/plugin' });
        assert.strictEqual(result.status, 0, `${hook} must exit 0 when standing down, got ${result.status}: ${result.out}`);
        assert.strictEqual(result.out.trim(), '', `${hook} must print nothing when standing down, got: ${result.out}`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('every wired hook stands down when ALFRED_CODE_HOOKS_OFF names it', () => {
    for (const hook of WIRED)
    {
        const dir = fixture('some-other-hook');
        const result = run(hook, dir, { ALFRED_CODE_HOOKS_OFF: `something-else, ${hook}` });
        assert.strictEqual(result.status, 0, `${hook} must exit 0 when switched off, got ${result.status}: ${result.out}`);
        assert.strictEqual(result.out.trim(), '', `${hook} must print nothing when switched off`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a hook whose NEIGHBOUR is wired or switched off still runs', () => {
    for (const hook of WIRED)
    {
        const dir = fixture('guard-not-a-real-hook');
        const result = run(hook, dir, { CLAUDE_PLUGIN_ROOT: '/somewhere/plugin', ALFRED_CODE_HOOKS_OFF: 'guard-nothing' });
        assert.ok(result.status === 0 || result.status === 2,
            `${hook} must run normally (exit 0 or 2), got ${result.status}: ${result.out.slice(0, 200)}`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a missing prelude leaves every hook running - the gate is fail-open', () => {
    // Everything a real install carries EXCEPT the prelude: the engines and the window table are
    // copied beside the hooks, so their absence would be a different bug than the one under test.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noprelude-'));
    for (const hook of WIRED) for (const name of [hook + '.js', hook + '-command.mts']) if (fs.existsSync(path.join(HOOKS_DIR, name))) fs.copyFileSync(path.join(HOOKS_DIR, name), path.join(tmp, name));
    // The shared modules ride beside the hooks too (a plugin ships the whole hooks folder; the copy route copies
    // HOOK_MODULES): only the prelude is left out, since its absence is the case under test.
    const lists = require('../scripts/install/alfred-code-command.mts') as { HOOK_ENGINES: string[]; HOOK_MODULES: string[] };
    for (const extra of [...lists.HOOK_ENGINES, ...lists.HOOK_MODULES].filter((name) => name !== 'hook-prelude.mts'))
        if (fs.existsSync(path.join(HOOKS_DIR, extra)) && !fs.existsSync(path.join(tmp, extra))) fs.copyFileSync(path.join(HOOKS_DIR, extra), path.join(tmp, extra));
    const dir = fixture('guard-read-whole-file');
    for (const hook of WIRED)
    {
        const result = (() =>
        {
            try
            {
                const out = execFileSync(process.execPath, [path.join(tmp, hook + '.js')], {
                    input: payload(dir), encoding: 'utf8', timeout: 20000,
                    stdio: ['pipe', 'pipe', 'pipe'],
                    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: '/p', ALFRED_CODE_HOOKS_OFF: hook },
                });
                return { status: 0, out };
            }
            catch (err)
            {
                const failure = err as SpawnFailure;
                return { status: failure.status === undefined ? -1 : failure.status, out: String(failure.stderr || '') };
            }
        })();
        assert.ok(result.status === 0 || result.status === 2,
            `${hook} without a prelude must still run, got ${result.status}: ${result.out.slice(0, 200)}`);
        assert.ok(!/Cannot find module/.test(result.out), `${hook} must swallow the missing prelude, not report it`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
});

// R54 / Task 16 review M8: under a user-scope core every hook runs in every repo the user opens. A repo
// never set up gets nothing written - no .claude/docs/ ledger, history, state or compact file - from
// any of them, whatever the event. Each payload is one the hook acts on in a set-up project. R86: the
// PROTECTIVE guards stay live there (the rm guard still blocks `rm -rf /`), and skip their row. The
// cross-project guard keeps ONE check there too (the user's ruling of 2026-11-03): a change that reaches
// the installed plugins' code asks in every project, so `rm -rf /` - which takes ~/.claude/plugins with
// it - is its one block. HOME is a temp folder holding that tree, so the real one is never read.
test('in a never-set-up project every plugin-launched hook writes nothing, and only the protective guards speak', () => {
    const { PROTECTIVE } = require(path.join(HOOKS_DIR, 'hook-prelude.mts')) as HookPrelude;
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-unset-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-home-'));
    fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    fs.writeFileSync(path.join(repo, 'big.js'), 'x'.repeat(200000));
    const events: HookEvent[] = [
        { hook_event_name: 'SessionStart', source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', prompt: 'hello' },
        { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(repo, 'big.js') } },
        { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } },
        { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path.join(repo, 'a.ts') } },
        { hook_event_name: 'PreCompact', trigger: 'auto' },
        { hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done \u2014 all good.' },
    ];
    try
    {
        for (const hook of WIRED)
            for (const event of events)
            {
                let out = '';
                let status = 0;
                try
                {
                    out = execFileSync(process.execPath, [path.join(HOOKS_DIR, hook + '.js')], {
                        input: JSON.stringify({ session_id: 'unset-test', cwd: repo, ...event }), encoding: 'utf8', timeout: 20000,
                        stdio: ['pipe', 'pipe', 'pipe'],
                        env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: '/cfg/plugins/cache/envoydev/alfred-code/2.0.0', ALFRED_CODE_HOOKS_OFF: '', ALFRED_CODE_INSTRUMENT: '1', ALFRED_CODE_TURN_CHECK: '1' },
                    });
                }
                catch (err)
                {
                    const failure = err as SpawnFailure & { status: number };
                    status = failure.status;
                    out = String(failure.stdout || '') + String(failure.stderr || '');
                }
                const destructive = Boolean(event.tool_input && event.tool_input.command === 'rm -rf /');
                if (PROTECTIVE.has(hook))
                {
                    // the rm guard stays live and asks (exit 0, the ask on stdout; guards ask instead of block)
                    assert.strictEqual(status, 0, `${hook} on ${event.hook_event_name} stays live: ${out.slice(0, 200)}`);
                    if (hook === 'guard-catastrophic-rm' && destructive)
                        assert.match(out, /"permissionDecision":"ask"/, `${hook} asks on a recursive rm of the root: ${out.slice(0, 200)}`);
                }
                else if (hook === 'guard-cross-project-write' && destructive)
                {
                    // the installed-code check asks (exit 0, the ask on stdout; guards ask instead of block)
                    assert.strictEqual(status, 0, `the installed-code check stays live in a repo never set up: ${out.slice(0, 200)}`);
                    assert.match(out, /"permissionDecision":"ask"/, out.slice(0, 200));
                    assert.match(out, /installed plugins/, out.slice(0, 200));
                }
                else
                {
                    assert.strictEqual(status, 0, `${hook} on ${event.hook_event_name} must stand down, got ${status}: ${out.slice(0, 200)}`);
                    assert.strictEqual(out.trim(), '', `${hook} on ${event.hook_event_name} printed: ${out.slice(0, 200)}`);
                }
                assert.ok(!fs.existsSync(path.join(repo, '.claude')), `${hook} on ${event.hook_event_name} wrote .claude/ into a repo never set up`);
            }
    }
    finally
    {
        fs.rmSync(repo, { recursive: true, force: true });
        fs.rmSync(home, { recursive: true, force: true });
    }
});

test('no suite states the hook count as a number that went stale with the eighteenth hook (2.1.5 final review R12)', () => {
    // The counts written before the eighteenth hook outlived it; the comments now say what holds at any count.
    // The pattern is assembled, so this file does not match itself.
    for (const f of ['install-plugins.test.mts', 'install-selection.test.mts', 'hook-plugin-parity.test.mts', 'hook-prelude-gates.test.mts', 'hook-prelude-setup.test.mts', 'hook-prelude-sweep.test.mts', 'hook-prelude-process.test.mts', 'hook-prelude-review.test.mts', 'hook-prelude-events.test.mts', 'hook-prelude-twin.test.mts', 'hook-prelude-stand.test.mts'])
    {
        const src = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
        const stale = new RegExp([['16', '17'], ['1', '17']].map(([n, m]) => `\\b${n} of ${m}\\b`).concat(['over', 'seventeen', 'rows'].join(' '), ['seventeen', 'stale', 'lists'].join(' ')).join('|'));
        assert.doesNotMatch(src, stale, `${f} carries a stale hook count`);
    }
});

test('stage 1 B12: the desktop exec guard is retired', () => {
    const repo = path.join(import.meta.dirname, '..');
    const m: { hooks: { file: string }[]; retired: { hooks: string[] } } = JSON.parse(fs.readFileSync(path.join(repo, 'meta/stack-manifest.json'), 'utf8'));
    assert.equal(fs.existsSync(path.join(repo, 'stack/hooks/guard-desktop-exec.js')), false);
    assert.equal(m.hooks.some((h) => h.file === 'guard-desktop-exec.js'), false);
    assert.ok(m.retired.hooks.includes('guard-desktop-exec.js'));
    assert.equal((require('../stack/hooks/hook-prelude.mts') as HookPrelude).PROTECTIVE.has('guard-desktop-exec'), false);
    // The desktop skill no longer promises the guard or its receipt.
    const skill = path.join(repo, 'stack/skills/desktop-automation');
    const files = fs.readdirSync(skill, { recursive: true, encoding: 'utf8' }).map((f) => path.join(skill, f)).filter((f) => fs.statSync(f).isFile());
    assert.ok(files.length > 0, 'the desktop-automation skill is gone - this check reads nothing');
    for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /guard-desktop-exec|DESKTOP-EXEC-ALLOW/, `${path.relative(repo, f)} still names the desktop exec guard`);
});
