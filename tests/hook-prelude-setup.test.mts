// hook-prelude-setup.test.mts - a repo that was never set up (worktrees, the protective guards that stay live), the Cursor
// stand-down, the layer-table gate, a hook run as a process and the containment every hook suite takes.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, scrubbed } from '../scripts/hook-test-env.mts';
import { HOOKS_DIR, dispatch, legacyRun, unsetEnv, type Env } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = prelude;
const dispatcher = await import('../stack/hooks/shell-guards-command.mts');
const fileDispatcher = await import('../stack/hooks/file-guards-command.mts');
const historySession = await import('../stack/hooks/history-session-command.mts');
const { loadManifest } = await import('../scripts/install/manifest.mts');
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
        const { PROTECTIVE } = prelude;
        assert.deepStrictEqual([...PROTECTIVE].sort(), ['guard-catastrophic-rm', 'guard-protected-force-push', 'guard-secret-value', 'guard-web-command']);
        for (const hook of ['guard-catastrophic-rm', 'guard-secret-value.js', 'guard-protected-force-push', 'guard-web-command'])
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
    const dispatched = [...dispatcher.GUARDS, ...fileDispatcher.NAMES, ...historySession.RIDERS].map((g) => `stack/hooks/${g}.js`);
    for (const f of [...new Set([...files, ...dispatched])])
    {
        const src = ((p: string) => [p, p.replace(/\.js$/, '-command.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(import.meta.dirname, '..', f));
        const name = path.basename(f, '.js');
        if (name === 'shell-guards' || name === 'file-guards') continue;   // a dispatcher runs each guard's own gates in-process
        const has = /cursorStandDown\([\w.]+, (?:__filename|[\w.]*ENTRY_FILE)\)/.test(src);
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
        const rows: { hook?: unknown; mode?: unknown }[] = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.deepStrictEqual([rows.length, rows[0]?.hook, rows[0]?.mode], [1, 'guard-layer-table.js', undefined], 'one block row, counted as a block');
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
        child.on('exit', (code) =>
        {
            clearTimeout(timer);
            if (code !== 0) reject(new Error(`history-session exited ${code} on an open stdin, where it gives up and exits 0`));
            else if (Date.now() - started >= 6000) reject(new Error('history-session exited, but past its 6s bound'));
            else resolve();
        });
        // stdin is left open: never ended, never written
    });
});

test('every hook suite takes the containment helper, and no suite hands a hook the temp root as its project (2.1.5 M5)', () => {
    // The hook-prelude suite's runHook spawned hooks with CLAUDE_PROJECT_DIR = os.tmpdir(), so every run appended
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
    for (const control of ['guard-hooks', 'shell-guards-dispatch', 'check-turn-build', 'hooks-entry', 'install-plugins'])
        assert.ok(discovered.includes(control), `the discovery finds the ${control} suite (found: ${discovered.join(', ')})`);
    for (const s of discovered)
    {
        const suiteFile = [`${s}.test.mts`, `${s}.test.js`].find((n) => fs.existsSync(path.join(import.meta.dirname, n)));
        assert.ok(suiteFile !== undefined, `${s} has a test file`);
        // A split suite takes the helper through the fixture it imports (`./<name>-fixture.mts`), once per file as before.
        const own = fs.readFileSync(path.join(import.meta.dirname, suiteFile), 'utf8');
        const fixtures = [...own.matchAll(/from '\.\/([\w-]+-fixture\.mts)'/g)].map((m) => fs.readFileSync(path.join(import.meta.dirname, m[1] as string), 'utf8'));
        assert.match([own, ...fixtures].join('\n'), /require\('\.\.\/scripts\/hook-test-env\.mts'\)\.isolateHookSuite\((?:\{[^()]*\})?\)|import \{[^}]*\bisolateHookSuite\b[^}]*\} from '\.\.\/scripts\/hook-test-env\.mts';[\s\S]*?\bisolateHookSuite\((?:\{[^()]*\})?\)/, `${s} spawns a hook and takes no helper`);
    }
    for (const f of fs.readdirSync(import.meta.dirname).filter((n) => (n.endsWith('.test.js') || n.endsWith('.test.mts'))))
        assert.doesNotMatch(fs.readFileSync(path.join(import.meta.dirname, f), 'utf8'), /CLAUDE_PROJECT_DIR:\s*os\.tmpdir\(\)/, `${f} hands a hook the temp root as its project`);
    assert.deepStrictEqual(Object.keys(scrubbed({ ALFRED_CODE_DOCS_PATH: 'x', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_PROJECT_DIR: '/p', PATH: '/bin' })), ['PATH'],
        'a runner\'s stack key, entrypoint and project dir never reach a hook');
    assert.ok(!('ALFRED_CODE_DOCS_PATH' in process.env) && !('CLAUDE_CODE_ENTRYPOINT' in process.env), 'and this suite runs without them');
});
