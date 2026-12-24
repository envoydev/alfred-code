// hook-prelude-twin.test.mts - HK-02 and E1-3: a copied twin must exist and cover the plugin row, and the session snapshot that
// decides whether a twin counts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { PRELUDE, dispatch, legacyRun, twinProject, type TwinProject } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = prelude;
const dispatcher = await import('../stack/hooks/shell-guards-command.mts');
const { hookCommand, timeoutFor } = await import('../scripts/install/settings.mts');
const copied = (file: string, args = '') => ({ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${file}"${args ? ` ${args}` : ''}`, timeout: 10 });
const onEvent = (event: string, matcher: string | undefined, ...hooks: unknown[]) => ({ hooks: { [event]: [{ ...(matcher === undefined ? {} : { matcher }), hooks }] } });
// the prelude and its parts: a copied dispatcher loads the prelude beside it, and a missing part throws ERR_MODULE_NOT_FOUND
const preludeFiles = fs.readdirSync(new URL('../stack/hooks/', import.meta.url)).filter((name) => /^(?:hook-prelude(-[a-z]+)?|quality-args)\.mts$/.test(name));
// the secret guard's command file and every part split out of it: a copy missing one fails to load
const secretValueFiles = fs.readdirSync(new URL('../stack/hooks/', import.meta.url)).filter((name) => /^guard-secret-value-[a-z0-9-]+\.mts$/.test(name));
// the shell dispatcher's command file and every part split out of it (names may carry a hyphen: shell-guards-runner-line.mts)
const shellGuardsFiles = fs.readdirSync(new URL('../stack/hooks/', import.meta.url)).filter((name) => /^shell-guards-[a-z-]+\.mts$/.test(name));
// A guard's entry and every part split out of it, as the copy route copies them: a copy missing one fails to load, and the dispatcher answers 'could not finish its check'.
const guardFiles = (name: string) => fs.readdirSync(new URL('../stack/hooks/', import.meta.url)).filter((file) => file === `${name}.js` || new RegExp(`^${name}-[a-z0-9-]+\\.mts$`).test(file));
const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
const DOTENV = 'API_KEY=sk-live-abcdef1234567890abcdef12\n';
// The manifest rows of `file` the copy route wires on its own events (@Event) and on every MCP server (^mcp__), as <file>::<matcher>.
type ManifestHook = { file: string; matcher: string };
function ownRows(file: string): string[]
{
    const manifest: { hooks: ManifestHook[] } = JSON.parse(fs.readFileSync(new URL('../meta/stack-manifest.json', import.meta.url), 'utf8'));
    return manifest.hooks.filter((h) => h.file === file && /^(?:@|\^mcp__|ReadMcpResourceTool$)/.test(h.matcher)).map((h) => `${file}::${h.matcher}`);
}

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
    const hooks: Record<string, unknown[]> = {};
    for (const spec of specs)
    {
        const [file, matcher] = spec.split('::');
        assert.ok(file !== undefined && matcher !== undefined, `${spec} is <file>::<matcher>`);
        const [event = '', key] = matcher.startsWith('@') ? [matcher.slice(1).split(':')[0], matcher.split(':')[1]] : ['PreToolUse', matcher];
        (hooks[event] = hooks[event] || []).push({ ...(key === undefined ? {} : { matcher: key }),
            hooks: [{ type: 'command', command: hookCommand(file, '').command, timeout: timeoutFor(file, event) }] });
    }
    return { hooks };
}

test('HK-02 legitimate twin: the copy route\'s own wiring and files still stand the plugin copy down (no double run)', () => {
    const wired = copyRouteSettings(['shell-guards.js::Bash|PowerShell|Monitor', 'file-guards.js::Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob', ...ownRows('guard-secret-value.js')]);
    const p = twinProject({ settings: wired, files: ['shell-guards.js', ...shellGuardsFiles, 'file-guards.js', 'guard-secret-value.js', ...secretValueFiles, ...guardFiles('guard-catastrophic-rm'), ...guardFiles('guard-protected-force-push'), ...guardFiles('guard-web-command'), 
        ...preludeFiles, 'shell-writes.mts', 'shell-writes-state.mts', 'shell-writes-constants.mts', 'shell-writes-lex.mts', 'shell-writes-quote.mts', 'shell-writes-walk.mts', 'shell-writes-words.mts', 'shell-writes-rules.mts', 'shell-writes-find.mts', 'shell-writes-verbs.mts', 'shell-writes-interp.mts', 'shell-writes-carried.mts', 'shell-writes-scripts.mts', 'shell-writes-make.mts', 'shell-writes-vars.mts', 'shell-writes-alias.mts', 'shell-writes-git.mts', 'shell-writes-carried-context.mts', 'shell-writes-carried-steps.mts', 'shell-writes-carried-steps-2.mts', 'shell-writes-carried-of.mts'] });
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
        // a copy whose prelude part is missing also exits 2, through the dispatcher's own 'could not finish' fallback: no block by the gates
        assert.doesNotMatch(copy.stderr, /could not finish its check/, 'the copy loaded its dispatcher, its prelude, its parts and every protective guard');
        assert.match(copy.stderr, /recursively deletes/, 'the copy\'s rm guard judged the call');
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
const twinFile = (p: TwinProject, id: string) => path.join(p.repo, '.alfred', 'state', 'sessions', `twins-${id}.json`);
const shellTwin = (p: TwinProject) => {
    fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(copyRouteSettings(['shell-guards.js::Bash|PowerShell|Monitor'])));
    fs.writeFileSync(path.join(p.repo, '.claude', 'hooks', 'shell-guards.js'), '// copied\n');
};

test('E1-3: a twin entry written after the session began is not yielded to', () => {
    const { writeTwinSnapshot } = prelude;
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
        prelude.useSession('S');
        try { assert.strictEqual(prelude.yieldToCopiedTwin('shell-guards', p.env), false, 'the dispatcher\'s session narrows a bare call'); }
        finally { prelude.useSession(undefined); }
        assert.strictEqual(prelude.yieldToCopiedTwin('shell-guards', p.env), true, 'the session cleared');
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
            const keys: unknown = JSON.parse(fs.readFileSync(twinFile(p, id), 'utf8'));
            assert.ok(Array.isArray(keys) && keys.some((k: unknown) => typeof k === 'string' && k.startsWith('PreToolUse|Bash|PowerShell|Monitor|') && k.includes('shell-guards.js')), `${source}: ${JSON.stringify(keys)}`);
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-share-'));
    try
    {
        const fixture = path.join(dir, 'guard-share.js');
        fs.writeFileSync(fixture, `process.stdout.write(String(require(${JSON.stringify(PRELUDE)}) === global.__E13_PRELUDE)); process.exit(0);\n`);
        Reflect.set(globalThis, '__E13_PRELUDE', prelude);
        const r = await dispatcher.runGuard(fixture, Buffer.from('{}'));
        assert.strictEqual(r.stdout, 'true', JSON.stringify(r));
    }
    finally { Reflect.deleteProperty(globalThis, '__E13_PRELUDE'); fs.rmSync(dir, { recursive: true, force: true }); }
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
        const p = twinProject({ settings, files: ['guard-catastrophic-rm.js', 'guard-secret-value.js', ...secretValueFiles] });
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
    const p = twinProject({ settings: onEvent('PreToolUse', 'Nothing', copied('guard-secret-value.js')), files: ['guard-secret-value.js', ...secretValueFiles] });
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
    const p = twinProject();
    try
    {
        assert.strictEqual(dispatch(p, 'guard-fresh-session-start.js', { session_id: 'S', hook_event_name: 'SessionStart', source: 'startup' }).status, 0);
        fs.writeFileSync(path.join(p.repo, '.claude', 'settings.local.json'), JSON.stringify(copyRouteSettings(ownRows('guard-secret-value.js'))));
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
