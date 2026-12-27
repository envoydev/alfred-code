import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
isolateHookSuite();

const require = createRequire(import.meta.url);
const build = require('../scripts/build-marketplace.mts') as typeof import('../scripts/build-marketplace.mts');
const { parseHookWirings, hooksBlock, coreEntry } = build;

const dispatcher = require('../stack/hooks/shell-guards-command.mts') as typeof import('../stack/hooks/shell-guards-command.mts');
const fileDispatcher = require('../stack/hooks/file-guards-command.mts') as typeof import('../stack/hooks/file-guards-command.mts');
const historySession = require('../stack/hooks/history-session-command.mts') as typeof import('../stack/hooks/history-session-command.mts');

type HookGroups = ReturnType<typeof hooksBlock>[string];
type Hook = HookGroups[number]['hooks'][number];
interface SettingsFile { hooks: Record<string, { matcher?: string; hooks: { command?: string; onFailure?: string; timeout?: number }[] }[]> }
const wirings = parseHookWirings();
const block = hooksBlock(wirings);
// A hook's launch line - exec form's command and args (build-marketplace/hooks-block.mts launch) - and the script it names under stack/hooks/.
const launchLine = (h: Hook): string => [h.command, ...(h.args || [])].join(' ');
const scriptOf = (h: Hook): string => launchLine(h).replace(/^node \$\{CLAUDE_PLUGIN_ROOT\}\/stack\/hooks\//, '');

test('the wirings come from the installer table, not a second list', () => {
    assert.ok(wirings.length >= 26, `expected the installer's whole HOOKS table, got ${wirings.length}`);
    // The shell guards launch as ONE dispatcher and the file guards as another, each running its guards in-process.
    const files = new Set(wirings.flatMap(w => (w.file === `${dispatcher.SELF}.js` ? dispatcher.GUARDS.map(g => `${g}.js`)
        : w.file === `${fileDispatcher.SELF}.js` ? fileDispatcher.NAMES.map(g => `${g}.js`)
        // The turn build check rides history-session's Stop process (2026-10-16): a hook, though it starts no process of its own.
        : w.file === 'history-session.js' && w.event === 'Stop' ? [w.file, ...historySession.RIDERS.map(g => `${g}.js`)] : [w.file])));
    // Seventeen since complexity stage 1 B12 retired guard-desktop-exec; eighteen since the rule loader joined (workspace stage 4a); nineteen with guard-data-class; twenty with guard-web-command; twenty-one with permission-park; twenty-two with guard-layout-edit.
    assert.strictEqual(files.size, 22, 'twenty-two hooks, however many wirings they take');
    for (const w of wirings) assert.ok(/^[a-z-]+\.js$/.test(w.file), `odd file name: ${w.file}`);
});

test('a bare matcher is a PreToolUse wiring; an @ prefix names its own event', () => {
    // The file tools' guards ride one dispatcher row since 2.1.5 (M3); it is a bare matcher list like any other.
    const read = wirings.find(w => w.file === 'file-guards.js' && w.matcher === fileDispatcher.MATCHER);
    assert.ok(read, 'the file-tool wiring must survive');
    assert.strictEqual(read.event, 'PreToolUse');

    const stop = wirings.find(w => w.file === 'guard-stop-contract.js' && w.event === 'Stop');
    assert.ok(stop, 'the Stop wiring must survive');
    assert.strictEqual(stop.matcher, undefined, 'Stop takes no matcher');

    const compact = wirings.find(w => w.file === 'communication-reminder.js' && w.event === 'SessionStart');
    assert.ok(compact, 'the SessionStart wiring must survive');
    assert.strictEqual(compact.matcher, 'compact', 'an @Event:matcher form keeps its matcher');
    // the fresh-session hook saves every start's model id (the user's ruling of 2026-10-21), so it takes the bare @Event form
    const start = wirings.find(w => w.file === 'guard-fresh-session-start.js' && w.event === 'SessionStart');
    assert.ok(start, 'its SessionStart wiring survives');
    assert.strictEqual(start.matcher, undefined, 'a bare @Event form carries no matcher');
    assert.ok(wirings.some(w => w.file === 'guard-fresh-session-start.js' && w.event === 'PostModelSwitch'), '... beside its @PostModelSwitch row');
});

// Exec form, `node` itself with the script its first argument - the spelling the docs give for a plugin
// script ('Exec form and shell form', code.claude.com/docs/en/hooks: 'the node plus script-path
// pattern works on every platform'). A bare script path needs the exec bit and a shebang the
// platform honours: five hooks were committed 100644, and Windows runs neither.
// Audit 2026-10-08 row 28: the plugin route spawned the tool-usage log on every tool call and waited on it; it runs async
// now (code.claude.com/docs/en/hooks, 'Run hooks in the background'), and nothing that must block or decide does.
// Audit 2026-10-14 HK12 made the stop contract's PostToolUse / PostToolUseFailure probe async; the deep hooks review
// 2026-10-16 dropped that probe, so the tool-usage log is the one async hook and the stop contract wires no shell result.
test('only the log-only hook runs async - the tool-usage log - so every guard can still block', () => {
    const async = Object.entries(block).flatMap(([event, groups]) => groups.flatMap((b) => b.hooks.filter((h) => h.async === true)
        .map((h) => `${event} ${scriptOf(h)}`))).sort();
    assert.deepStrictEqual(async, ['PreToolUse instrument-tool-usage.js']);
    for (const [event, groups] of Object.entries(block))
        for (const h of groups.flatMap((b) => b.hooks))
            if (/guard-stop-contract\.js/.test(launchLine(h))) assert.ok(!h.async && !/^PostToolUse/.test(event), `the stop contract's ${event} half must block, and no shell result is wired`);
    const core = JSON.stringify(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-entries.json'), 'utf8')));
    assert.match(core, /instrument-tool-usage\.js"\],"timeout":10,"async":true/, 'the generated entry carries it');
    assert.strictEqual((core.match(/guard-stop-contract\.js"\],"timeout":10,"async":true/g) || []).length, 0, 'and no stop-contract half');
    // the copy route writes the same table, and backfills it onto an older blocking entry
    const { asyncFor } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
    for (const event of ['Stop', 'SubagentStop', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure']) assert.ok(!asyncFor('guard-stop-contract.js', event), event);
    assert.ok(asyncFor('instrument-tool-usage.js', 'PreToolUse') && !asyncFor('shell-guards.js', 'PreToolUse'));
});

test('the block is a valid plugin hooks object: node launcher, timeout 10 (30 for the start, prompt and Stop events; 60, 30 and the dispatcher sums for the declared exceptions), plugin-root paths', () => {
    for (const [event, blocks] of Object.entries(block))
    {
        assert.ok(Array.isArray(blocks) && blocks.length, `${event} must hold at least one block`);
        for (const b of blocks)
            for (const h of b.hooks)
            {
                assert.strictEqual(h.type, 'command');
                // check-turn-build.js runs a real build at Stop - the one wiring allowed past 10s - and since 2026-10-16
                // it rides history-session's Stop process, which takes its 60 (history-session-command.mts wiringRows).
                // Each dispatcher runs its guards in one process: their 10s each, summed.
                const script = scriptOf(h).split(' ')[0] ?? '';
                const expected = event === 'Stop' && /^(check-turn-build|history-session)\.js$/.test(script) ? 60
                    : event === 'PreToolUse' && /^guard-(ungated-commit|cross-project-write|config-protection|data-class|unapproved-dispatch)\.js$/.test(script) ? 30   // the fail-closed rows
                    : event === 'PreToolUse' && script === 'guard-stop-contract.js' ? 20   // room for the 4 s blind-approval wait (ASK_ROW_WAIT_MS)
                    : script === 'shell-guards.js' ? 10 * dispatcher.GUARDS.length
                    : script === 'file-guards.js' ? 10 * fileDispatcher.GUARDS.length
                    : ['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'Stop'].includes(event) ? 30 : 10;   // W1.1: a loaded machine killed the start hooks at 10
                assert.strictEqual(h.timeout, expected, `${event} wiring must carry timeout ${expected}: ${launchLine(h)}`);
                // Exec form (2026-11-05, reversing 2.1.6 M3): no shell starts the hook, so Windows runs node alone, not Git
                // Bash's launcher, bash and node - three processes a hook, and the bash windows the user saw on every call.
                // M3's cost stands for the plugin route: Cursor's hook schema has only `command`
                // (cursor.com/docs/reference/third-party-hooks), so a Cursor bridge of these rows runs a bare node, which
                // exits 1 on the payload and fails open. The copy route's settings.json rows, which Cursor reads, stay shell form.
                assert.strictEqual(h.command, 'node', `${event} hook runs node itself: ${launchLine(h)}`);
                assert.ok(Array.isArray(h.args) && /^\$\{CLAUDE_PLUGIN_ROOT\}\/stack\/hooks\/[a-z-]+\.js$/.test(h.args[0] ?? ''),
                    `${event} hook's first argument is its script under the plugin root: ${launchLine(h)}`);
                for (const a of h.args) assert.doesNotMatch(a, /["'\s]/, `${event}: each argument is one word - no shell reads it, so nothing is quoted: ${a}`);
            }
    }
});

// The launcher may not depend on the file's MODE: git carries the bit into the plugin cache
// verbatim, and a 100644 hook run as a bare path died 'permission denied' (exit 126) before a line
// of it ran. So each generated launch runs here the way Claude Code runs exec form - node spawned
// directly, the placeholder substituted as plain text into each argument - against a stub that is
// NOT executable, under a root whose path holds a space.
test('every generated hook command runs a non-executable script, under a root with a space', { skip: process.platform === 'win32' && 'no mode bits on Windows' }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook launcher '));
    try
    {
        const commands = new Set<string>();
        for (const blocks of Object.values(coreEntry().hooks))
            for (const b of blocks) for (const h of b.hooks) commands.add(JSON.stringify(h.args));
        assert.ok(commands.size >= 14, `expected the seventeen hooks (the shell and file guards through their two dispatchers, the turn check through history-session's Stop) plus the core's own two, got ${commands.size}`);
        const env = { PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` };
        for (const command of commands)
        {
            const launchArgs: string[] = JSON.parse(command);
            const args = launchArgs.map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', root));
            const stub = args[0];
            assert.ok(stub !== undefined, `${command} names a script`);
            fs.mkdirSync(path.dirname(stub), { recursive: true });
            fs.writeFileSync(stub, '#!/usr/bin/env node\nprocess.exit(0);\n');
            fs.chmodSync(stub, 0o644);
            const run = spawnSync(process.execPath, args, { env, input: '{}', encoding: 'utf8' });
            assert.strictEqual(run.status, 0, `${command} -> exit ${run.status}: ${String(run.stderr).trim()}`);
        }
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('every event the stack wires is present, and each keeps its own matchers', () => {
    for (const event of ['PreToolUse', 'Stop', 'SubagentStop', 'SubagentStart', 'SessionStart', 'UserPromptSubmit'])
        assert.ok(block[event], `${event} must be wired`);
    const pre = (block.PreToolUse ?? []).map(b => b.matcher);
    assert.ok(pre.includes(fileDispatcher.MATCHER), 'the file-tool matcher survives');
    assert.ok(pre.includes('Task|Agent|SendMessage'), 'the dispatch matcher survives');
    assert.ok(pre.includes('.*'), 'the instrumentation catch-all survives');
    const session = (block.SessionStart ?? []).map(b => b.matcher);
    assert.ok(session.includes('compact'), 'the compact matcher survives');
    assert.ok(session.includes(undefined), 'and the bare SessionStart wiring beside it');
});

test('one matcher holding several hooks groups them, so the entry stays readable', () => {
    for (const [event, blocks] of [...Object.entries(block), ...Object.entries(coreEntry().hooks)])
    {
        const seen = new Set<string>();
        for (const b of blocks)
        {
            const key = String(b.matcher);
            assert.ok(!seen.has(key), `${event} repeats the matcher ${key} instead of grouping it`);
            seen.add(key);
        }
    }
});

// 2.0.0 folds the hooks into the core (user ruling 'Fold into core in 2.0.0'): there is no hooks
// entry to generate, and the core carries the stack hooks INLINE - still no hooks/hooks.json at the
// shared root, which every entry over it would auto-discover (spike S9).
test('the hooks ride the core: no hooks entry is generated, and the core declares them inline', () => {
    for (const gone of ['hooksPlugin', 'HOOKS_PLUGIN', 'applyHooksPlugin', 'applyRenames', 'MARKETPLACE_RENAMES'])
        assert.ok(!(gone in build), `${gone} is gone with the hooks entry and the renames map`);
    const core = coreEntry();
    assert.ok(!('source' in core) && !('strict' in core), 'the core is the root plugin.json: the catalog says where it comes from');
    const wired = JSON.stringify(core.hooks);
    for (const w of wirings) assert.ok(wired.includes(`stack/hooks/${w.file}`), `the core carries ${w.file}`);
    assert.ok(!fs.existsSync(path.join(import.meta.dirname, '..', 'hooks', 'hooks.json')), 'nothing sits at the shared root');
});

// I1 (2.1.4 audit): the Monitor tool runs a shell `command` under Bash's permission rules
// (code.claude.com/docs/en/tools-reference, 'Monitor tool'), so the shell guards judge it too. Replayed
// through the GENERATED core wiring, matched the way Claude Code matches (code.claude.com/docs/en/hooks,
// 'Matcher String Evaluation': only letters, digits, `_`, `-`, spaces, `,` and `|` is an exact list,
// anything else an unanchored regular expression).
const matches = (matcher: string | undefined, tool: string): boolean =>
{
    if (matcher === undefined || matcher === '' || matcher === '*') return true;
    if (/^[\w\s,|-]+$/.test(matcher)) return matcher.split(/[|,]/).map(s => s.trim()).includes(tool);
    return new RegExp(matcher).test(tool);
};
function replayPreToolUse(tool: string, toolInput: unknown, cwd: string): SpawnSyncReturns<string>[]
{
    const repo = path.join(import.meta.dirname, '..');
    const out: SpawnSyncReturns<string>[] = [];
    const preToolUse = coreEntry().hooks.PreToolUse;
    assert.ok(preToolUse, 'the core wires PreToolUse');
    for (const g of preToolUse.filter(b => matches(b.matcher, tool)))
        for (const h of g.hooks)
        {
            const args = (h.args || []).map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', repo));
            const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: cwd };
            delete env.ALFRED_CODE_DOCS_PATH;
            delete env.CLAUDE_CODE_ENTRYPOINT;
            out.push(spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8',
                input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'monitor-route', cwd, tool_name: tool, tool_input: toolInput }) }));
        }
    return out;
}
// A block is an exit 2, a deny or an ask (guards ask where a person can answer, and deny otherwise).
const denied = (runs: SpawnSyncReturns<string>[]): boolean => runs.some(r => r.status === 2 || /"permissionDecision":"(deny|ask)"/.test(r.stdout));
const rewrittenTo = (runs: SpawnSyncReturns<string>[]): string | null => runs.map(r => { try { return JSON.parse(r.stdout).hookSpecificOutput.updatedInput.command; } catch { return null; } }).find(Boolean) || null;

test('the Monitor route: the shell guards judge a Monitor command through the generated wiring', { skip: process.platform === 'win32' && 'replayed on POSIX only' }, () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-route-'));
    try
    {
        fs.writeFileSync(path.join(cwd, '.env'), 'API_KEY=abc123\n');
        assert.ok(denied(replayPreToolUse('Monitor', { command: 'rm -rf ~', description: 'x' }, cwd)), 'rm -rf ~ through Monitor');
        assert.ok(denied(replayPreToolUse('Monitor', { command: 'git push -f origin main', description: 'x' }, cwd)), 'a force-push through Monitor');
        // Swap 1 (2026-11-11): nothing is rewritten, and Monitor's output cannot be masked - a command naming a credential file is refused
        const core = replayPreToolUse('Monitor', { command: 'cat .env', description: 'x' }, cwd);
        assert.ok(denied(core) && !rewrittenTo(core), 'cat .env through Monitor is refused, never rewritten');
        assert.ok(core.some(r => /--presence/.test(`${r.stderr}${r.stdout}`)), 'the denial names the presence read');
        // a WebSocket watch carries no command, and passes untouched
        const ws = replayPreToolUse('Monitor', { ws: { url: 'wss://example.test/feed' }, description: 'x' }, cwd);
        assert.ok(!denied(ws) && !rewrittenTo(ws), 'a ws watch passes');
        // the Bash spelling agrees, so the route is the same gate
        assert.ok(denied(replayPreToolUse('Bash', { command: 'rm -rf ~' }, cwd)), 'and Bash still blocks');
    }
    finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('the slash route is UserPromptExpansion, its matcher naming every orchestration command and nothing else (2.1.5 M14)', () => {
    // UserPromptExpansion fires on a typed command and carries its name (code.claude.com/docs/en/hooks), so the
    // offer no longer spawns on every prompt. A matcher with any character past letters, digits, `_`, `-`,
    // spaces, `,` and `|` is an unanchored JavaScript regex - evaluated here the way Claude Code evaluates it.
    const file = 'guard-fresh-session-start.js';
    const slash = (block.UserPromptExpansion || []).filter((b) => b.hooks.some((h) => launchLine(h).includes(file)));
    assert.strictEqual(slash.length, 1, 'wired once on UserPromptExpansion');
    const slashMatcher = slash[0]?.matcher;
    assert.ok(slashMatcher !== undefined, 'the slash wiring carries a matcher');
    const matches = (name: string): boolean => new RegExp(slashMatcher).test(name);
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-fresh-session-start-command.mts'), 'utf8');
    // UserPromptSubmit carries ONLY the auto-mode end (2026-10-14) and the idle-gap route (audit 2026-10-10 C09): the
    // branch ends a session's own auto-mode or offers on a gap, and exits, so the slash offer never runs on an ordinary prompt.
    const submit = (block.UserPromptSubmit || []).filter((b) => b.hooks.some((h) => launchLine(h).includes(file)));
    assert.ok(submit.length <= 1, 'at most once on UserPromptSubmit');
    assert.match(src, /if \((?:guardFreshSessionStartState\.)?EVENT === 'UserPromptSubmit'\) \{\s*if \(!modePrompt\(\)\) idleGapOffer\(\);\s*process\.exit\(0\);\s*\}/, 'and that route is the mode prompt or the idle gap, then out');
    const orchestrationSource = src.match(/^const ORCHESTRATION = \/(.+)\/;$/m)?.[1];
    assert.ok(orchestrationSource !== undefined, 'the hook declares ORCHESTRATION on its own line');
    const orchestration = new RegExp(orchestrationSource);
    const names = ['loop-code-quality', 'loop-architecture-quality', 'loop-test-coverage-quality', 'capture-architecture', // legacy: an older copy's capture name
        'capture-awareness', 'task-solve', 'task-solve-cross', 'task-verify-code', 'issue-diagnoser',
        'security-review', 'mode-auto-run', 'alfred-code:init', 'alfred-code:update', 'alfred-code:configure', 'alfred-code:validate'];
    for (const n of names) {
        assert.ok(orchestration.test(n), `${n} is one the hook judges`);
        assert.ok(matches(n) && matches(n.replace(/^.*:/, '')), `${n} reaches the hook under either spelling`);
        if (!n.includes(':')) assert.ok(matches(`alfred-code:${n}`), `${n} reaches it plugin-scoped too`);
    }
    for (const n of ['help', 'clear', 'compact', 'dev-log-convert', 'my-setup', 'tasks', 'my-task-x', 'csharp', 'alfred-code:status', 'alfred-code:setup'])
        assert.ok(!matches(n), `${n} never spawns the hook`);
    // every task-*, loop-* and issue-* name reaches it, a project's own and a digit included: `auto-mode` opening any of them starts a
    // run, and the hook exits at once for one that is no orchestration run (audit 2026-10-14 HK06)
    for (const n of ['task-migrate-v2', 'task-solved', 'loop-perf', 'alfred-code:task-x2'])
        assert.ok(matches(n), `${n} reaches the hook`);
});

test('the retired tool names are kept evenly: every file-write matcher names MultiEdit, the dispatch one Task (2.1.5 M7)', () => {
    // The tools reference lists neither, but a matcher token no tool carries never matches, and the CLI still
    // spells both (MultiEdit among its edit-tool names, Task as the agent tool's old name) - so they stay, on
    // every sibling alike, and the manifest's note says why once.
    const manifest: { hooks: { file: string; matcher: string }[]; note: string } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'stack-manifest.json'), 'utf8'));
    const writers = manifest.hooks.filter((r) => /(^|[|:])(Write|Edit)(\||$)/.test(r.matcher));
    assert.ok(writers.length >= 4, writers.map((r) => r.file).join(', '));
    for (const r of writers) assert.match(r.matcher, /(^|[|:])MultiEdit(\||$)/, `${r.file} ${r.matcher}`);
    const dispatch = manifest.hooks.filter((r) => /(^|[|:])Agent(\||$)/.test(r.matcher));
    for (const r of dispatch) assert.match(r.matcher, /(^|[|:])Task(\||$)/, `${r.file} ${r.matcher}`);
    assert.match(manifest.note, /MultiEdit[\s\S]*Task/, 'the one note that says why');
});

test('the hooks audit\'s currency rows follow the hooks reference: DirectoryAdded takes a matcher, SessionStart has a fork source (2.1.5 M18)', () => {
    // hooks reference, 'Matcher patterns' (fetched 2026-09-29): DirectoryAdded matches on how the directory was
    // added (slash_command, register_repo_root); the no-matcher set is UserPromptSubmit, PostToolBatch, Stop,
    // TeammateIdle, TaskCreated, TaskCompleted, WorktreeCreate, WorktreeRemove, MessageDisplay and CwdChanged;
    // SessionStart's matcher values are startup, resume, clear, compact and fork.
    const dir = path.join(import.meta.dirname, '..', '.claude', 'skills', 'repo-audit-hooks', 'references');
    const currency = fs.readFileSync(path.join(dir, 'currency.md'), 'utf8');
    const rubric = fs.readFileSync(path.join(dir, 'rubric.md'), 'utf8');
    assert.doesNotMatch(currency, /the eleven events with no matcher/, 'the stale count is gone');
    assert.match(currency, /the ten events with no matcher/);
    assert.match(currency, /`DirectoryAdded` matches on how the directory was added \(`slash_command`, `register_repo_root`\)/);
    assert.match(currency, /`SessionStart` sources `startup` \/ `resume` \/ `clear` \/ `compact` \/ `fork`/);
    const noMatcher = rubric.match(/no matcher on the events that ignore one - ([^;)]*)[;)]/)?.[1];
    assert.ok(noMatcher !== undefined, 'the rubric lists the events that ignore a matcher');
    assert.doesNotMatch(noMatcher, /DirectoryAdded/, 'the rubric no longer lists DirectoryAdded among the events that ignore a matcher');
});

// Audit 2026-10-14 HK07 (the user's ruling): a hook that fails - cannot start, times out, exits other than 0 / 2 - lets the
// call through unless it sets `onFailure: "block"` (code.claude.com/docs/en/hooks, 'Block the action when a hook fails',
// 2.1.295+). Both dispatchers carry it: the shell-guard dispatcher on both routes - its rm, force-push and secret guards are the
// ones a crashed or stalled dispatcher would silently pass - and the file dispatcher, whose Read, Edit, Write and Grep guards
// (the credential read among them) a crash would pass the same way. The secret guard's read row, the MCP commit gate, the
// MCP file-tool rows of the write guard and the config guard, and the setup gates' Bash rows carry it since (below), and no other
// hook does. The copy route backfills it onto an older entry once, touches no hook of the user's, and a re-run changes nothing.
test('only the two dispatchers, the secret guard\'s read row, the MCP commit, write and config gates, the web-command screen row and the setup gates\' Bash rows block the call when they fail - backfilled once (HK07)', () => {
    const flagged = Object.entries(block).flatMap(([event, groups]) => groups.flatMap((b) => b.hooks.filter((h) => h.onFailure !== undefined)
        .map((h) => `${event} ${b.matcher} ${h.onFailure} ${scriptOf(h)}`)));
    // audit 2026-10-30 HK-21: the file dispatcher carries it too; hooks audit 2026-11-19 B6-S3: so does the secret guard's own
    // filesystem-server read row, the same read the file dispatcher refuses on failure
    const secretRead = block.PreToolUse?.find((b) => b.hooks.some((h) => scriptOf(h) === 'guard-secret-value.js'));
    // T4b: the secret guard's ReadMcpResourceTool row is its second block row - a resource read that cannot be judged is refused like a file-server read
    const secretResource = block.PreToolUse?.find((b) => b.matcher === 'ReadMcpResourceTool' && b.hooks.some((h) => scriptOf(h) === 'guard-secret-value.js'));
    // the run-dir, layer-table and MCP commit gates (the user's pick, 2026-12-09): the commit gate's own `^mcp__.*` row
    const commitGate = block.PreToolUse?.find((b) => b.hooks.some((h) => scriptOf(h) === 'guard-ungated-commit.js'));
    // the web-command guard's screen row (the plan's ruling): a crash would let a terminal paste through; its record row stays open
    const webRows = (block.PreToolUse ?? []).filter((b) => b.hooks.some((h) => scriptOf(h) === 'guard-web-command.js'));
    const webMcpShell = webRows.find((b) => /PowerShell\|Shell/.test(b.matcher ?? ''));
    const webScreen = webRows.find((b) => b !== webMcpShell);
    // the write guard's and the config guard's own MCP file-tool rows: a filesystem server's write that could not be judged would land
    const mcpRow = (file: string) => (block.PreToolUse ?? []).find((b) => b.matcher?.startsWith('^mcp__') && b.hooks.some((h) => scriptOf(h) === file));
    const [crossWrite, configGate] = [mcpRow('guard-cross-project-write.js'), mcpRow('guard-config-protection.js')];
    // the data-class and dispatch guards: no other hook matched a web call or a Task call, so a crash let it through
    const fellOpen = (block.PreToolUse ?? []).flatMap((b) => b.hooks.map(scriptOf).filter((s) => s === 'guard-data-class.js' || s === 'guard-unapproved-dispatch.js').map((s) => `PreToolUse ${b.matcher} ${s}`));
    assert.strictEqual(fellOpen.length, 3, fellOpen.join(' | '));
    assert.deepStrictEqual(flagged.sort(), [`PreToolUse ${crossWrite?.matcher} block guard-cross-project-write.js`, `PreToolUse ${configGate?.matcher} block guard-config-protection.js`,`PreToolUse ${dispatcher.MATCHER} block shell-guards.js`, `PreToolUse ${fileDispatcher.MATCHER} block file-guards.js`,
        `PreToolUse ${secretRead?.matcher} block guard-secret-value.js`, `PreToolUse ${secretResource?.matcher} block guard-secret-value.js`, `PreToolUse ${commitGate?.matcher} block guard-ungated-commit.js`,
        `PreToolUse ${webScreen?.matcher} block guard-web-command.js`, `PreToolUse ${webMcpShell?.matcher} block guard-web-command.js`, ...fellOpen.map((row) => row.replace(' guard', ' block guard'))].sort());
    const core = JSON.stringify(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'plugin-entries.json'), 'utf8')));
    // The generated entry carries it on fourteen rows: the data-class and dispatch rows, the two dispatchers, the secret guard's read row and its ReadMcpResourceTool row, the MCP rows of the
    // commit gate, the write guard and the config guard, the web-command guard's screen row and MCP shell row, and the two Bash rows of the setup-plugin
    // gates (run-dir-gate, guard-layer-table). The layer-table's AskUserQuestion rows keep none.
    assert.strictEqual((core.match(/"onFailure":"block"/g) || []).length, 14, 'the generated entry carries it on fourteen rows');
    const entry = (JSON.parse(core) as { entries: { hooks: Record<string, { matcher?: string; hooks: { args?: string[]; onFailure?: string; timeout?: number }[] }[]> }[] }).entries[0];
    const blocking = Object.entries(entry?.hooks ?? {}).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.filter((h) => h.onFailure === 'block')
        .map((h) => `${event} ${g.matcher} ${(h.args ?? []).join(' ').replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\/(stack|setup-plugin)\/hooks\//, '')}`)));
    assert.deepStrictEqual(blocking.sort(), [`PreToolUse ${crossWrite?.matcher} guard-cross-project-write.js`, `PreToolUse ${configGate?.matcher} guard-config-protection.js`,
        `PreToolUse ${dispatcher.MATCHER} shell-guards.js`, `PreToolUse ${fileDispatcher.MATCHER} file-guards.js`,
        `PreToolUse ${secretRead?.matcher} guard-secret-value.js`, `PreToolUse ${secretResource?.matcher} guard-secret-value.js`, 'PreToolUse ^mcp__.* guard-ungated-commit.js', 'PreToolUse Bash guard-layer-table.js', 'PreToolUse Bash run-dir-gate.js',
        `PreToolUse ${webScreen?.matcher} guard-web-command.js`, `PreToolUse ${webMcpShell?.matcher} guard-web-command.js`, ...fellOpen].sort());
    const askRows = (entry?.hooks.PreToolUse ?? []).filter((g) => g.matcher === 'AskUserQuestion').flatMap((g) => g.hooks);
    assert.ok(askRows.length > 0 && askRows.every((h) => h.onFailure === undefined), 'the layer-table AskUserQuestion rows keep the default');
    // A fail-closed row's bound is its host's: the setup gates' Bash rows take the shell dispatcher's (they run beside it on every Bash call) and the
    // MCP rows of the commit gate, the write guard and the config guard 30 s, so a slow cold start refuses no call the dispatcher would have let through.
    const timeouts = Object.entries(entry?.hooks ?? {}).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.filter((h) => h.onFailure === 'block')
        .map((h) => `${event} ${g.matcher} ${(h.args ?? []).join(' ').replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\/(stack|setup-plugin)\/hooks\//, '')} ${h.timeout}`)));
    const shellBound = (require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts')).timeoutFor('shell-guards.js', 'PreToolUse');
    assert.ok(timeouts.includes(`PreToolUse Bash run-dir-gate.js ${shellBound}`), `run-dir-gate takes the dispatcher's ${shellBound} s: ${timeouts.join(' | ')}`);
    assert.ok(timeouts.includes(`PreToolUse Bash guard-layer-table.js ${shellBound}`), `guard-layer-table's Bash row takes the dispatcher's ${shellBound} s: ${timeouts.join(' | ')}`);
    assert.ok(timeouts.includes('PreToolUse ^mcp__.* guard-ungated-commit.js 30'), `the MCP commit gate takes 30 s: ${timeouts.join(' | ')}`);
    for (const row of [`${crossWrite?.matcher} guard-cross-project-write.js`, `${configGate?.matcher} guard-config-protection.js`])
        assert.ok(timeouts.includes(`PreToolUse ${row} 30`), `${row} takes 30 s: ${timeouts.join(' | ')}`);
    assert.match(core, /shell-guards\.js"\],"timeout":\d+,"onFailure":"block"/, 'on the dispatcher');
    assert.match(core, /file-guards\.js"\],"timeout":\d+,"onFailure":"block"/, 'on the file dispatcher');
    assert.match(core, /guard-secret-value\.js"\],"timeout":\d+,"onFailure":"block"/, 'on the secret guard\'s read row');
    const { onFailureFor, writeSettings, hookCommand } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
    assert.strictEqual(onFailureFor('shell-guards.js', 'PreToolUse'), 'block');
    assert.strictEqual(onFailureFor('file-guards.js', 'PreToolUse'), 'block');
    assert.strictEqual(onFailureFor('guard-secret-value.js', 'PreToolUse'), 'block');
    assert.strictEqual(onFailureFor('guard-ungated-commit.js', 'PreToolUse'), 'block');
    assert.strictEqual(onFailureFor('guard-ungated-commit.js', 'PostToolUse'), undefined);
    for (const [file, event] of [['guard-stop-contract.js', 'Stop'], ['instrument-tool-usage.js', 'PreToolUse'], ['shell-guards.js', 'PostToolUse'], ['file-guards.js', 'PostToolUse'],
        ['guard-secret-value.js', 'PostToolUse'], ['guard-secret-value.js', 'PostToolUseFailure'], ['guard-secret-value.js', 'SessionStart']])
    {
        assert.ok(file !== undefined && event !== undefined);
        assert.strictEqual(onFailureFor(file, event), undefined, `${file} ${event}`);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-entry-onfailure-'));
    try {
        const file = path.join(dir, '.claude', 'settings.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const cmd = hookCommand('shell-guards.js', '').command;
        const mine = { type: 'command', command: 'node my-own-bash-hook.js', timeout: 5 };
        // an older install wired the dispatcher without it, beside the user's own Bash hook
        fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [{ matcher: dispatcher.MATCHER, hooks: [{ type: 'command', command: cmd, timeout: 90 }] },
            { matcher: 'Bash', hooks: [mine] }] } }));
        const specs = [...dispatcher.GUARDS.map((g) => ({ file: `${g}.js`, matcher: dispatcher.MATCHER })), { file: 'guard-stop-contract.js', matcher: '@Stop' }];
        const opts = { file, catalog: JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env, migrations: {}, log: () => {}, note: () => {}, hookSpecs: specs };
        writeSettings(opts);
        const data: SettingsFile = JSON.parse(fs.readFileSync(file, 'utf8'));
        const ours = (data.hooks.PreToolUse ?? []).flatMap((e) => e.hooks).filter((h) => h.command === cmd);
        assert.deepStrictEqual(ours.map((h) => h.onFailure), ['block'], 'backfilled onto the older entry, not doubled');
        assert.deepStrictEqual(data.hooks.PreToolUse?.find((e) => e.matcher === 'Bash')?.hooks, [mine], 'the user\'s own hook is untouched');
        assert.deepStrictEqual((data.hooks.Stop ?? []).flatMap((e) => e.hooks).map((h) => h.onFailure), [undefined], 'a Stop hook never carries it');
        const before = fs.readFileSync(file, 'utf8');
        writeSettings(opts);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'a re-run changes nothing');
        // a fresh file gets it written with the entry
        fs.rmSync(file);
        writeSettings(opts);
        assert.deepStrictEqual((JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile).hooks.PreToolUse?.flatMap((e) => e.hooks).map((h) => h.onFailure), ['block']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The MCP commit gate (the user's pick, 2026-12-09): an install from before the key keeps its `^mcp__.*` row unchanged on
// disk, and the installer's update run backfills the key onto it, once, beside the user's own hook on the same matcher.
test('the update run backfills onFailure onto an older commit-gate row and leaves the user\'s hook alone', () => {
    const { writeSettings, hookCommand } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-entry-commit-gate-'));
    try {
        const file = path.join(dir, '.claude', 'settings.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const cmd = hookCommand('guard-ungated-commit.js', '').command;
        const mine = { type: 'command', command: 'node my-own-mcp-hook.js', timeout: 5 };
        fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '^mcp__.*', hooks: [{ type: 'command', command: cmd, timeout: 10 }, mine] }] } }));
        const opts = { file, catalog: JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env, migrations: {}, log: () => {}, note: () => {},
            hookSpecs: [{ file: 'guard-ungated-commit.js', matcher: '^mcp__.*' }] };
        writeSettings(opts);
        const hooks = ((JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile).hooks.PreToolUse ?? []).flatMap((e) => e.hooks);
        assert.deepStrictEqual(hooks.filter((h) => h.command === cmd).map((h) => h.onFailure), ['block'], 'backfilled onto the older row, not doubled');
        // the 3.23.1 row carried 10 s: the fail-closed row now takes 30 s, and the backfill moves the old row there (the user's hook keeps its 5)
        assert.deepStrictEqual(hooks.filter((h) => h.command === cmd).map((h) => h.timeout), [30], 'the old 10 s row is raised to the gate\'s 30 s');
        assert.deepStrictEqual(hooks.filter((h) => h.command === mine.command), [mine], 'the user\'s own hook is untouched');
        const before = fs.readFileSync(file, 'utf8');
        writeSettings(opts);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'a re-run changes nothing');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The write guard's and the config guard's MCP file-tool rows: a 3.28.0 copy-route install holds them at 10 s with no key, so
// a guard that crashed or stalled let a filesystem server's write through. The update run puts both on, once.
test('the update run puts onFailure and 30 s on a 3.28.0 install\'s MCP write and config rows and leaves the user\'s hook alone', () => {
    const { writeSettings, hookCommand } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
    const MATCHERS: [string, string][] = [['guard-cross-project-write.js', '^mcp__.+__(write_file|edit_file|move_file|create_directory|append_file|copy_file)$'],
        ['guard-config-protection.js', '^mcp__.+__(write_file|edit_file|move_file|append_file|copy_file)$']];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-entry-mcp-write-'));
    try {
        const file = path.join(dir, '.claude', 'settings.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const mine = { type: 'command', command: 'node my-own-mcp-hook.js', timeout: 5 };
        fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: MATCHERS.map(([script, matcher]) =>
            ({ matcher, hooks: [{ type: 'command', command: hookCommand(script, '').command, timeout: 10 }, mine] })) } }));
        const opts = { file, catalog: JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env, migrations: {}, log: () => {}, note: () => {},
            hookSpecs: MATCHERS.map(([script, matcher]) => ({ file: script, matcher })) };
        writeSettings(opts);
        const rows = (JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile).hooks.PreToolUse ?? [];
        for (const [script, matcher] of MATCHERS) {
            const hooks = rows.filter((e) => e.matcher === matcher).flatMap((e) => e.hooks);
            const ours = hooks.filter((h) => h.command === hookCommand(script, '').command);
            assert.deepStrictEqual(ours.map((h) => [h.onFailure, h.timeout]), [['block', 30]], `${script}: once, not doubled`);
            assert.deepStrictEqual(hooks.filter((h) => h.command === mine.command), [mine], `${script}: the user's own hook is untouched`);
        }
        const before = fs.readFileSync(file, 'utf8');
        writeSettings(opts);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'a re-run changes nothing');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-10-30 HK-21 (the plan's ruling): the file dispatcher carries `onFailure: "block"` too, so a crashed or stalled
// file-guards.js no longer lets a Read of a credential file through. Claude Code counts a failure as: cannot start, an exit
// other than 0 / 2, unparseable JSON on stdout, or the timeout - plain text on exit 0 is no failure (code.claude.com/docs/en/
// hooks, 'Block the action when a hook fails'). So a HEALTHY dispatcher must answer every call with 0 or 2 and an empty or
// JSON stdout inside its budget, cold (no compile cache) included - a guard that throws inside it fails open alone and the
// dispatcher still returns - while a dispatcher that cannot run is the failure the key turns into a block. The rollback is
// dropping the table's row: an update then takes the key off an entry the table no longer flags.
test('HK-21: the file dispatcher blocks on failure; a healthy cold one never fails, a throwing guard inside it does not either', () => {
    const { onFailureFor, timeoutFor, writeSettings, hookCommand } = require('../scripts/install/settings.mts') as typeof import('../scripts/install/settings.mts');
    assert.strictEqual(onFailureFor('file-guards.js', 'PreToolUse'), 'block');
    const budget = timeoutFor('file-guards.js', 'PreToolUse') * 1000;
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-entry-hk21-')));
    try {
        const proj = path.join(work, 'proj');
        const cold = path.join(work, 'tmp'); // a fresh temp dir: no V8 code cache, the cold first call
        for (const d of [path.join(proj, '.claude'), cold]) fs.mkdirSync(d, { recursive: true });
        fs.writeFileSync(path.join(proj, '.claude', 'alfred-code.stamp'), 'stamp\n');
        fs.writeFileSync(path.join(proj, 'README.md'), '# readme\n');
        fs.writeFileSync(path.join(proj, 'note.ipynb'), '{"cells":[]}\n');
        spawnSync('git', ['init', '-q'], { cwd: proj });
        const copyOf = (name: string): string => { const d = path.join(work, name); fs.cpSync(path.join(import.meta.dirname, '..', 'stack', 'hooks'), d, { recursive: true }); return d; };
        const env = { ...process.env, CLAUDE_PROJECT_DIR: proj, TMPDIR: cold, TEMP: cold, TMP: cold, ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };
        const call = (dir: string, stdin: string) => {
            const t = Date.now();
            const r = spawnSync(process.execPath, [path.join(dir, 'file-guards.js')], { input: stdin, cwd: proj, env, encoding: 'utf8', timeout: budget });
            return { ...r, ms: Date.now() - t };
        };
        const healthy = (r: ReturnType<typeof call>, what: string): void => {
            assert.ok(r.status === 0 || r.status === 2, `${what}: exit ${r.status} ${r.signal || ''} ${String(r.stderr).slice(0, 300)}`);
            if (r.stdout.trim()) assert.doesNotThrow(() => JSON.parse(r.stdout), `${what}: stdout is no JSON - ${r.stdout.slice(0, 200)}`);
            assert.ok(r.ms < budget, `${what}: ${r.ms}ms past the ${budget}ms budget`);
        };
        const hooks = copyOf('hooks');
        const payload = (tool_name: string, tool_input: unknown): string => JSON.stringify({ session_id: 'hk21', cwd: proj, hook_event_name: 'PreToolUse', tool_name, tool_input });
        const calls: [string, object][] = [
            ['Read', { file_path: path.join(proj, 'README.md') }],
            ['Grep', { pattern: 'readme', path: proj, output_mode: 'content' }],
            ['Write', { file_path: path.join(proj, 'new.md'), content: 'x\n' }],
            ['Edit', { file_path: path.join(proj, 'README.md'), old_string: 'readme', new_string: 'README' }],
            ['MultiEdit', { file_path: path.join(proj, 'README.md'), edits: [{ old_string: 'readme', new_string: 'README' }] }],
            ['NotebookEdit', { notebook_path: path.join(proj, 'note.ipynb'), new_source: 'x' }],
        ];
        for (const [tool, input] of calls) healthy(call(hooks, payload(tool, input)), `cold ${tool}`);
        assert.strictEqual(call(hooks, payload('Read', { file_path: path.join(proj, 'README.md') })).status, 0, 'a clean Read passes');
        for (const stdin of ['', '{', 'null', '[]', '{"tool_name":"Read","tool_input":{"file_path":null}}', '{"tool_name":"Grep"}']) healthy(call(hooks, stdin), `malformed <${stdin}>`);
        // a guard that throws inside the dispatcher fails open alone: the dispatcher returns, no failure, no block
        const throwing = copyOf('throwing');
        fs.writeFileSync(path.join(throwing, 'guard-read-whole-file-command.mts'), "throw new Error('boom');\n");
        const t = call(throwing, payload('Read', { file_path: path.join(proj, 'README.md') }));
        healthy(t, 'a throwing guard inside');
        assert.strictEqual(t.status, 0, 'a throwing guard is not a block');
        // a dispatcher that cannot run exits other than 0 / 2 - the failure `onFailure: "block"` turns into a block
        const broken = copyOf('broken');
        fs.writeFileSync(path.join(broken, 'file-guards.js'), "throw new Error('broken install');\n");
        const b = call(broken, payload('Read', { file_path: path.join(proj, 'README.md') }));
        assert.ok(b.status !== 0 && b.status !== 2, `a broken dispatcher exits ${b.status}`);
        // the rollback lever on the copy route: a key the table no longer names is taken off our entry, the user's own kept
        const file = path.join(work, 'settings', '.claude', 'settings.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const fileCmd = hookCommand('file-guards.js', '').command;
        const dispatchCmd = hookCommand('guard-unapproved-dispatch.js', '').command;
        const stopCmd = hookCommand('guard-stop-contract.js', '').command;
        const mine ={ type: 'command', command: 'node my-own-read-hook.js', timeout: 5, onFailure: 'block' };
        fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [
            { matcher: fileDispatcher.MATCHER, hooks: [{ type: 'command', command: fileCmd, timeout: 80 }] },
            { matcher: 'Task|Agent|SendMessage', hooks: [{ type: 'command', command: dispatchCmd, timeout: 10 }] },
            { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: stopCmd, timeout: 20, onFailure: 'block' }] },
            { matcher: 'Read', hooks: [mine] }] } }));
        const specs = [...fileDispatcher.GUARDS.map(([g, tools]) => ({ file: `${g}.js`, matcher: tools.join('|') })),
            { file: 'guard-unapproved-dispatch.js', matcher: 'Task|Agent|SendMessage' }, { file: 'guard-stop-contract.js', matcher: 'AskUserQuestion' }];
        const opts = { file, catalog: JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env, migrations: {}, log: () => {}, note: () => {}, hookSpecs: specs };
        writeSettings(opts);
        const data: SettingsFile = JSON.parse(fs.readFileSync(file, 'utf8'));
        const entries = (data.hooks.PreToolUse ?? []).flatMap((e) => e.hooks);
        assert.deepStrictEqual(entries.filter((h) => h.command === fileCmd).map((h) => h.onFailure), ['block'], 'backfilled onto the file dispatcher');
        assert.deepStrictEqual(entries.filter((h) => h.command === dispatchCmd).map((h) => [h.onFailure, h.timeout]), [['block', 30]], 'an older install\'s dispatch guard takes it, with 30 s');
        assert.deepStrictEqual(entries.filter((h) => h.command === stopCmd).map((h) => h.onFailure), [undefined], 'taken off an entry the table no longer names');
        assert.deepStrictEqual(data.hooks.PreToolUse?.find((e) => e.matcher === 'Read')?.hooks, [mine], 'the user\'s own hook keeps its key');
        const before = fs.readFileSync(file, 'utf8');
        writeSettings(opts);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'a re-run changes nothing');
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
});

test('the lint names the two lists a stray hook module is missing from', (t) => {
    const { lintHooksEntry } = require('../scripts/lint-skills.mts') as typeof import('../scripts/lint-skills.mts');
    const real = fs.readdirSync;
    t.mock.method(fs, 'readdirSync', ((dir: string, ...rest: []) => (String(dir).endsWith(path.join('stack', 'hooks')) ? [...real(dir, ...rest), 'stray.mts'] : real(dir, ...rest))) as typeof fs.readdirSync);
    assert.match(lintHooksEntry().join('\n'), /^stack\/hooks\/stray\.mts is wired by nothing .* HOOK_ENGINES or HOOK_MODULES/);
});
