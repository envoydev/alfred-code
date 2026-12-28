// The permission-park hook's wiring: the manifest row, the modules, the count, and every case through the hook's real entry
// (a PermissionRequest payload on stdin, the answer line on stdout). The pure decision has its own file (permission-park.test.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { answerRows, appendRows, queuedRow } from './presence-rows-fixture.mts';
isolateHookSuite();
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;
delete process.env.CLAUDE_PROJECT_DIR;

const ROOT = path.join(import.meta.dirname, '..');
const HOOK = path.join(ROOT, 'stack', 'hooks', 'permission-park.js');
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { HOOK_MODULES } = await import('../scripts/install/alfred-code-command.mts');
const build = await import('../scripts/build-marketplace.mts');

interface Row { file: string; matcher: string; event: string; note: string }
const manifest = JSON.parse(read('meta/stack-manifest.json')) as { hooks: Row[] };

const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'perm-park-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let seq = 0;

type Payload = Record<string, unknown>;
interface Project { root: string; acct: string; log: string; sid: string }

// A project with the auto-run stamp for its session, an account folder and a ledger folder of its own.
function project(sid = 's-away'): Project
{
    const root = path.join(TMP, `proj-${++seq}`);
    fs.mkdirSync(path.join(root, '.alfred', 'state', 'approvals'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL'), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    return { root, acct: fs.mkdtempSync(path.join(TMP, 'acct-')), log: fs.mkdtempSync(path.join(TMP, 'log-')), sid };
}

// A transcript whose newest typed row is `minutes` old: the typed auto-run command the stamp needs.
function transcript(minutes: number): string
{
    const file = path.join(TMP, `t-${++seq}.jsonl`);
    const at = new Date(Date.now() - minutes * 60000).toISOString();
    const rows = [
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } },
        { type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${seq}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 30000 } } },
    ];
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return file;
}

const payloadOf = (p: Project, tool: string, input: Payload, extra: Payload = {}, minutes = 11): Payload => ({
    hook_event_name: 'PermissionRequest', session_id: p.sid, cwd: p.root, transcript_path: transcript(minutes), permission_mode: 'default', tool_name: tool, tool_input: input, ...extra,
});
const envOf = (p: Project, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...process.env, CLAUDE_PROJECT_DIR: p.root, CLAUDE_CONFIG_DIR: p.acct, ALFRED_CODE_HOOK_LOG_DIR: p.log, ...extra });
const runRaw = (input: string, env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env });
const run = (p: Project, payload: Payload, extra: Record<string, string> = {}) => runRaw(JSON.stringify(payload), envOf(p, extra));

interface Answer { hookSpecificOutput: { hookEventName: string; decision: { behavior: string; message?: string } } }
const answerOf = (stdout: string): Answer => JSON.parse(stdout) as Answer;
const ALLOW = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';
const parkedFile = (p: Project, sid = p.sid): string => path.join(p.root, '.alfred', 'state', 'sessions', `PARKED-${sid}.jsonl`);
const rowsOf = (p: Project, sid = p.sid): Payload[] => (fs.existsSync(parkedFile(p, sid)) ? fs.readFileSync(parkedFile(p, sid), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Payload) : []);
const readSrc = (p: Project): Payload => payloadOf(p, 'Read', { file_path: 'src/a.ts' });
const writeSettings = (dir: string, text: string): void => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'settings.json'), text); };

test('the manifest row', () =>
{
    const rows = manifest.hooks.filter((row) => row.file === 'permission-park.js');
    assert.strictEqual(rows.length, 1, 'exactly one row');
    assert.deepStrictEqual(rows[0], { file: 'permission-park.js', matcher: '@PermissionRequest', event: '', note: 'while the user is away under a live auto-run, a permission prompt on the build allow list is answered and any other is parked for the close; nothing outside that window' });
});

test('the modules', () =>
{
    const parkModules = HOOK_MODULES.filter((name: string) => /^permission-park-.*\.mts$/.test(name)).sort();
    assert.deepStrictEqual(parkModules, ['permission-park-command.mts', 'permission-park-constants.mts', 'permission-park-decide.mts', 'permission-park-effects.mts', 'permission-park-git.mts', 'permission-park-paths.mts', 'permission-park-runbook.mts', 'permission-park-settings.mts', 'permission-park-shell.mts', 'permission-park-types.mts']);
    for (const name of parkModules) assert.ok(fs.existsSync(path.join(ROOT, 'stack', 'hooks', name)), `${name} is on disk`);
    type Groups = Record<string, { matcher?: string; hooks: { args?: string[]; timeout?: number }[] }[]>;
    const entries = (JSON.parse(read('meta/plugin-entries.json')) as { entries: { name: string; hooks?: Groups }[] }).entries;
    const core = entries.find((e) => e.name === 'alfred-code');
    const groups = core?.hooks?.PermissionRequest ?? [];
    assert.strictEqual(groups.length, 1, 'one PermissionRequest group');
    const hook = groups[0]?.hooks[0];
    assert.ok((hook?.args ?? []).some((arg) => arg.endsWith('/permission-park.js')), 'it runs permission-park.js');
    assert.strictEqual(hook?.timeout, 10);
    const wired = build.hooksBlock(build.parseHookWirings());
    assert.ok((wired.PermissionRequest ?? []).length === 1, 'the generated block has the group');
});

test('the count', () =>
{
    assert.strictEqual(new Set(manifest.hooks.map((row) => row.file)).size, 22, 'twenty-two hook files');
    assert.match(read('AGENTS.md'), /`stack\/hooks\/` - twenty-two hooks/);
    assert.match(read('.claude/rules/repo-hooks.md'), /The twenty-two hooks folded into the core plugin/);
    assert.match(read('.claude/rules/repo-hooks.md'), /^ *- `permission-park\.js`/m, 'its bullet');
});

test('a live away window answers', () =>
{
    const p = project();
    const allowed = run(p, readSrc(p));
    assert.strictEqual(allowed.status, 0, allowed.stderr);
    assert.strictEqual(allowed.stdout.trim(), ALLOW, 'a Read inside the project is answered');
    assert.deepStrictEqual(rowsOf(p), [], 'an allow writes no row');

    const first = run(p, payloadOf(p, 'WebFetch', { url: 'https://example.com/a' }));
    assert.strictEqual(first.status, 0, first.stderr);
    const deny = answerOf(first.stdout).hookSpecificOutput;
    assert.strictEqual(deny.hookEventName, 'PermissionRequest');
    assert.strictEqual(deny.decision.behavior, 'deny');
    assert.ok(deny.decision.message?.startsWith('alfred-code permission-park: parked for the user - WebFetch'), deny.decision.message);
    assert.ok(deny.decision.message?.includes('Auto-run parked:'), 'the first park carries the push line');
    const rows = rowsOf(p);
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual({ guard: rows[0]?.guard, cls: rows[0]?.cls, tool: rows[0]?.tool, tool_use_id: rows[0]?.tool_use_id }, { guard: 'permission-park', cls: 'routine', tool: 'WebFetch', tool_use_id: '' });

    const second = run(p, payloadOf(p, 'WebSearch', { query: 'demo' }));
    const again = answerOf(second.stdout).hookSpecificOutput.decision;
    assert.strictEqual(again.behavior, 'deny');
    assert.ok(!again.message?.includes('Auto-run parked:'), 'the second park carries no push line');
    assert.strictEqual(rowsOf(p).length, 2);

    const shell = run(p, payloadOf(p, 'PowerShell', { command: 'Get-ChildItem' }));
    assert.strictEqual(answerOf(shell.stdout).hookSpecificOutput.decision.behavior, 'deny', 'a PowerShell call always parks');
});

test('a delete in the session\'s scratchpad beside a read is allowed, and one outside it parks', { skip: process.platform === 'win32' && 'POSIX paths' }, () =>
{
    const p = project();
    const scratch = fs.mkdtempSync(path.join(TMP, 'pad-'));
    const said = (command: string): string => run(p, payloadOf(p, 'Bash', { command }, { scratchpad_dir: scratch })).stdout;
    for (const command of [`rm -r ${scratch}/run1 && ls src`, `ls src; rm -rf "${scratch}/a b"`, `rm -r ${scratch}/run1`])
        assert.strictEqual(said(command), ALLOW, command);
    for (const command of ['rm -r /private/tmp/other && ls src', `rm -r ${scratch} && ls src`, `rm -r ${scratch}/../x && ls src`, `rm -r ${scratch}/run1 /etc/hosts && ls src`])
        assert.strictEqual(answerOf(said(command)).hookSpecificOutput.decision.behavior, 'deny', command);
});

test('the user present', () =>
{
    const p = project();
    const r = run(p, payloadOf(p, 'WebFetch', { url: 'https://example.com/a' }, {}, 2));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', 'a typed prompt 2 minutes ago: the prompt shows');
    assert.deepStrictEqual(rowsOf(p), []);
    const read2 = run(p, payloadOf(p, 'Read', { file_path: 'src/a.ts' }, {}, 2));
    assert.strictEqual(read2.stdout, '');
});

test('an answer of the user keeps the prompt on screen', () =>
{
    const fetch = { url: 'https://example.com/a' };
    const timedOut = { answers: { 'Go on?': 'x' }, afkTimeoutMs: 60000 };
    const table: ReadonlyArray<readonly [string, object[], boolean]> = [
        ['the user answered a minute ago', answerRows(60000), true],
        ['the user typed a message mid-run a minute ago', [queuedRow(60000)], true],
        ['a hook answered', answerRows(60000, { source: 'hook' }), false],
        ['Claude Code closed the ask', answerRows(60000, { source: 'user', result: timedOut }), false],
        ['the answer is 11 minutes old', answerRows(11 * 60000), false],
    ];
    for (const [name, rows, here] of table)
    {
        for (const [tool, input] of [['WebFetch', fetch], ['Read', { file_path: 'src/a.ts' }]] as const)
        {
            const p = project();
            const payload = payloadOf(p, tool, input, {}, 30);
            appendRows(String(payload.transcript_path), rows);
            const r = run(p, payload);
            assert.strictEqual(r.status, 0, `${name}: ${r.stderr}`);
            if (here) assert.strictEqual(r.stdout, '', `${name}, ${tool}: the prompt stays, nothing is allowed`);
            else if (tool === 'Read') assert.strictEqual(r.stdout.trim(), ALLOW, `${name}: answered as before`);
            else assert.strictEqual(answerOf(r.stdout).hookSpecificOutput.decision.behavior, 'deny', `${name}: parked as before`);
        }
    }
});

test('a seat', () =>
{
    const p = project();
    const r = run(p, payloadOf(p, 'WebFetch', { url: 'https://example.com/a' }, { agent_id: 'a1' }));
    assert.strictEqual(r.status, 0, r.stderr);
    const deny = answerOf(r.stdout).hookSpecificOutput.decision;
    assert.strictEqual(deny.behavior, 'deny');
    assert.ok(!deny.message?.includes('Auto-run parked:'), 'no push line for a seat');
    const rows = rowsOf(p);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0]?.agent, 'a1');
});

test('settings scopes', () =>
{
    const ask = '{"permissions":{"ask":["Bash(npm *)"]}}';
    const parked = (r: ReturnType<typeof run>) => answerOf(r.stdout).hookSpecificOutput.decision.behavior === 'deny';

    const absent = project();
    assert.strictEqual(run(absent, readSrc(absent)).stdout.trim(), ALLOW, 'no settings files: allowed');

    const withAsk = project();
    writeSettings(path.join(withAsk.root, '.claude'), ask);
    assert.ok(parked(run(withAsk, readSrc(withAsk))), 'a project ask rule parks a Read');

    const noAsk = project();
    writeSettings(path.join(noAsk.root, '.claude'), '{"permissions":{"allow":["Read"]}}');
    assert.strictEqual(run(noAsk, readSrc(noAsk)).stdout.trim(), ALLOW, 'a file with no ask rule: allowed');

    const dir = project();
    fs.mkdirSync(path.join(dir.root, '.claude', 'settings.json'), { recursive: true });
    assert.ok(parked(run(dir, readSrc(dir))), 'a settings file that is a folder parks');

    const bad = project();
    writeSettings(path.join(bad.root, '.claude'), '{oops');
    assert.ok(parked(run(bad, readSrc(bad))), 'an unparseable file parks');

    const local = project();
    fs.mkdirSync(path.join(local.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(local.root, '.claude', 'settings.local.json'), ask);
    assert.ok(parked(run(local, readSrc(local))), 'a local file ask rule parks');

    const account = project();
    writeSettings(account.acct, ask);
    assert.ok(parked(run(account, readSrc(account))), 'an account ask rule parks');
});

test('fails open', () =>
{
    const p = project();
    for (const text of ['not json', '[]', '', 'null', '"x"'])
    {
        const r = runRaw(text, envOf(p));
        assert.strictEqual(r.status, 0, `${JSON.stringify(text)}: ${r.stderr}`);
        assert.strictEqual(r.stdout, '', `${JSON.stringify(text)}: no output`);
    }
    const off = run(p, payloadOf(p, 'WebFetch', { url: 'https://example.com/a' }), { ALFRED_CODE_HOOKS_OFF: 'permission-park' });
    assert.strictEqual(off.stdout, '', 'the csv opt-out');
    const cursor = run(p, payloadOf(p, 'WebFetch', { url: 'https://example.com/a' }, { cursor_version: '1.0.0' }));
    assert.strictEqual(cursor.stdout, '', 'a Cursor payload');
    assert.deepStrictEqual(rowsOf(p), [], 'none of these wrote a row');

    const noRoot = envOf(p);
    delete noRoot.CLAUDE_PROJECT_DIR;
    const bare = runRaw(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's-away', tool_name: 'Read', tool_input: { file_path: 'x' } }), noRoot);
    assert.strictEqual(bare.status, 0);
    assert.strictEqual(bare.stdout, '', 'no project root and no cwd: no output, never an allow');

    const broken = project();
    fs.mkdirSync(path.join(broken.root, '.alfred', 'state'), { recursive: true });
    fs.writeFileSync(path.join(broken.root, '.alfred', 'state', 'sessions'), 'a plain file where the folder goes');
    const r = run(broken, payloadOf(broken, 'WebFetch', { url: 'https://example.com/a' }));
    assert.strictEqual(r.status, 0, r.stderr);
    const deny = answerOf(r.stdout).hookSpecificOutput.decision;
    assert.strictEqual(deny.behavior, 'deny', 'a list that cannot be written still denies');
    assert.ok(deny.message?.startsWith('alfred-code permission-park: parked for the user - WebFetch'), deny.message);
    assert.ok(!deny.message?.includes('Auto-run parked:'), 'with no row there is no push line');
});

// The facts the effects file gathers, seen through the answer: each one is read from the world, so each has an allowed and a parked end.
const verdict = (p: Project, tool: string, input: Payload): string =>
{
    const r = run(p, payloadOf(p, tool, input));
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout === '' ? 'none' : answerOf(r.stdout).hookSpecificOutput.decision.behavior;
};
const shell = (p: Project, command: string): string => verdict(p, 'Bash', { command });

test('facts: package scripts and the run book', () =>
{
    const p = project();
    assert.strictEqual(shell(p, 'npm test'), 'deny', 'no package.json: no script is on the list');
    fs.writeFileSync(path.join(p.root, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', ship: 'npm publish' } }));
    assert.strictEqual(shell(p, 'npm test'), 'allow');
    assert.strictEqual(shell(p, 'npm run ship'), 'deny', 'a script outside the build names');
    fs.writeFileSync(path.join(p.root, 'package.json'), '{oops');
    assert.strictEqual(shell(p, 'npm test'), 'deny', 'an unparseable package.json lists no script');

    assert.strictEqual(shell(p, 'dotnet build'), 'deny', 'no run book');
    const awareness = path.join(p.root, '.alfred', 'docs', 'awareness');
    fs.mkdirSync(awareness, { recursive: true });
    fs.writeFileSync(path.join(awareness, 'RUN-AND-DEBUG-AWARENESS.md'), '## Build\n\n```\ndotnet build\n```\n');
    assert.strictEqual(shell(p, 'dotnet build'), 'allow', 'a run book command');
    assert.strictEqual(shell(p, 'dotnet publish'), 'deny', 'a command the run book does not name');
});

test('facts: git, folders and real paths', () =>
{
    const p = project();
    assert.strictEqual(shell(p, 'git add -- src/a.ts'), 'allow', 'a file operand');
    assert.strictEqual(shell(p, 'git add -- src'), 'deny', 'a folder operand: isDir reads the disk');
    assert.strictEqual(shell(p, 'git add -- src/absent.ts'), 'allow', 'a missing path is no folder');

    assert.strictEqual(shell(p, 'git switch develop'), 'deny', 'no repo: the branch fact cannot be read, so the call parks');
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: p.root, encoding: 'utf8' });
    assert.strictEqual(git('init', '-q', '-b', 'develop').status, 0);
    assert.strictEqual(git('commit', '-q', '--allow-empty', '-m', 'start').status, 0);
    assert.strictEqual(git('branch', 'wip/demo-t1').status, 0);
    assert.strictEqual(shell(p, 'git switch wip/demo-t1'), 'allow', 'a local branch');
    assert.strictEqual(shell(p, 'git switch wip/absent'), 'deny', 'a branch that is not there');

    fs.mkdirSync(path.join(p.root, '.claude', 'hooks'), { recursive: true });
    fs.symlinkSync(path.join(p.root, '.claude', 'hooks'), path.join(p.root, 'links'), 'dir');
    assert.strictEqual(verdict(p, 'Write', { file_path: 'src/new.ts', content: 'x' }), 'allow', 'a new file in the project');
    assert.strictEqual(verdict(p, 'Write', { file_path: 'links/new.js', content: 'x' }), 'deny', 'a new file under a link into .claude/hooks');
    fs.symlinkSync(path.join(p.root, '.claude', 'hooks', 'later.js'), path.join(p.root, 'src', 'dangling.js'));
    assert.strictEqual(verdict(p, 'Write', { file_path: 'src/dangling.js', content: 'x' }), 'deny', 'a dangling link into .claude/hooks');

    fs.mkdirSync(path.join(p.root, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude-plugin', 'plugin.json'), '{}');
    assert.strictEqual(verdict(p, 'Write', { file_path: 'src/new.ts', content: 'x' }), 'deny', 'a plugin folder parks every write');
});

test('facts: a data root and a docs root elsewhere', () =>
{
    const p = project();
    const data = fs.mkdtempSync(path.join(TMP, 'data-'));
    assert.strictEqual(verdict(p, 'Write', { file_path: path.join(data, 'x.txt'), content: 'x' }), 'deny', 'outside the project root');
    fs.mkdirSync(path.join(p.root, 'docs', 'awareness'), { recursive: true });
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs' } }));
    assert.strictEqual(verdict(p, 'Write', { file_path: 'docs/awareness/RUN-AND-DEBUG-AWARENESS.md', content: 'x' }), 'deny', 'the run book is no place a write lands while away');
    assert.strictEqual(verdict(p, 'Write', { file_path: 'docs/notes.md', content: 'x' }), 'allow', 'another docs file is');
});

// Fix round 1 of Task 2.
const denied = (p: Project, extra: Record<string, string> = {}): boolean =>
{
    const r = run(p, readSrc(p), extra);
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout !== '' && answerOf(r.stdout).hookSpecificOutput.decision.behavior === 'deny';
};
const aged = (file: string, hours: number): void => { const t = new Date(Date.now() - hours * 3600000); fs.utimesSync(file, t, t); };

test('the remote settings cache is read at any age, and a bad one parks', () =>
{
    const ask = '{"permissions":{"ask":["Read"]}}';
    const file = (p: Project) => path.join(p.acct, 'remote-settings.json');
    const fresh = project();
    fs.writeFileSync(file(fresh), ask);
    assert.ok(denied(fresh), 'a fresh cache with an ask rule');
    const stale = project();
    fs.writeFileSync(file(stale), ask);
    aged(file(stale), 30);
    assert.ok(denied(stale), 'a cache 30 hours old with an ask rule: an overnight run reads a stale one');
    const bad = project();
    fs.writeFileSync(file(bad), '{oops');
    aged(file(bad), 30);
    assert.ok(denied(bad), 'an unparseable stale cache');
    const folder = project();
    fs.mkdirSync(file(folder));
    assert.ok(denied(folder), 'a cache that is a folder');
    const plain = project();
    fs.writeFileSync(file(plain), '{"model":"demo"}');
    aged(file(plain), 30);
    assert.ok(!denied(plain), 'a stale cache with no ask rule holds nothing');
});

test('an MDM plist that exists and did not read counts as an ask rule', async () =>
{
    const { mdmGaps } = await import('../stack/hooks/permission-park-effects.mts');
    assert.deepStrictEqual(mdmGaps(null, ['/m/a.plist'], () => true), [{ file: '/m/a.plist', text: false }], 'exists, tier null');
    assert.deepStrictEqual(mdmGaps(null, ['/m/a.plist'], () => false), [], 'no plist');
    assert.deepStrictEqual(mdmGaps({}, ['/m/a.plist'], () => true), [], 'read');
});

test('a PreToolUse hook in any settings scope parks the window', () =>
{
    const hook = '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node demo.js"}]}]}}';
    const project1 = project();
    writeSettings(path.join(project1.root, '.claude'), hook);
    assert.ok(denied(project1), 'a project hook');
    const account = project();
    writeSettings(account.acct, hook);
    assert.ok(denied(account), 'an account hook');
    const local = project();
    fs.mkdirSync(path.join(local.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(local.root, '.claude', 'settings.local.json'), hook);
    assert.ok(denied(local), 'a local hook');
    const other = project();
    writeSettings(path.join(other.root, '.claude'), '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node demo.js"}]}]}}');
    assert.ok(!denied(other), 'a hook on another event holds nothing');
    const empty = project();
    writeSettings(path.join(empty.root, '.claude'), '{"hooks":{"PreToolUse":[]}}');
    assert.ok(!denied(empty), 'an empty PreToolUse list holds nothing');
});

test('a transcript that is missing, a folder or unreadable means the user is not away', () =>
{
    const p = project();
    const url = { url: 'https://example.com/a' };
    const quiet = (transcriptPath: unknown): string => run(p, { ...payloadOf(p, 'WebFetch', url), transcript_path: transcriptPath }).stdout;
    assert.strictEqual(quiet(path.join(TMP, 'absent.jsonl')), '', 'a missing file');
    assert.strictEqual(quiet(fs.mkdtempSync(path.join(TMP, 'tdir-'))), '', 'a folder');
    assert.strictEqual(quiet(undefined), '', 'no path');
    assert.strictEqual(quiet(7), '', 'a path that is no string');
    if (process.platform !== 'win32' && process.getuid?.() !== 0)
    {
        const locked = path.join(TMP, `locked-${++seq}.jsonl`);
        fs.copyFileSync(transcript(11), locked);
        fs.chmodSync(locked, 0o000);
        assert.strictEqual(quiet(locked), '', 'a file that cannot be opened');
        fs.chmodSync(locked, 0o600);
    }
    assert.notStrictEqual(run(p, payloadOf(p, 'WebFetch', url)).stdout, '', 'a readable old transcript still parks');
    assert.deepStrictEqual(rowsOf(p).length, 1, 'only that park wrote a row');
});

test('a relative CLAUDE_CONFIG_DIR parks, it is never read against the hook folder', () =>
{
    const p = project();
    assert.ok(denied(p, { CLAUDE_CONFIG_DIR: 'relative-acct' }));
    assert.ok(!denied(p), 'the absolute one allows');
});

// Fix round 1, add-on: the copy route writes the stack's own guards into settings.local.json as PreToolUse rows; they are no
// other hook's ask, so they do not park the window.
const { writeSettings: installSettings } = await import('../scripts/install/settings-write.mts');
const { DISPATCHED_GUARDS, STACK_PRETOOL_COMMANDS } = await import('../stack/hooks/permission-park-constants.mts');
const shellGuards = await import('../stack/hooks/shell-guards-command.mts');
const fileGuards = await import('../stack/hooks/file-guards-command.mts');
interface HookRow { matcher?: string; hooks: { type: string; command?: string; args?: string[]; shell?: string; timeout?: number; onFailure?: string; async?: boolean; statusMessage?: string }[] }

// The copy route's own rows for the whole manifest, written by the installer's settings writer into <root>/.claude/settings.local.json.
function copyRoute(p: Project): HookRow[]
{
    const file = path.join(p.root, '.claude', 'settings.local.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const specs = manifest.hooks.map((row) => `${row.file}::${row.matcher}::${row.event}`);
    const catalog = (JSON.parse(read('meta/environment.json')) as { env: Record<string, unknown> }).env;
    installSettings({ file, catalog, migrations: {}, log: () => {}, note: () => {}, hookSpecs: specs } as never);
    return ((JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks: { PreToolUse?: HookRow[] } }).hooks.PreToolUse) ?? [];
}
const addHooks = (p: Project, rows: HookRow[]): void =>
{
    const file = path.join(p.root, '.claude', 'settings.local.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks: { PreToolUse?: HookRow[] } };
    data.hooks.PreToolUse = [...(data.hooks.PreToolUse ?? []), ...rows];
    fs.writeFileSync(file, JSON.stringify(data));
};
const cmd = (command: string): HookRow => ({ matcher: 'Bash', hooks: [{ type: 'command', command }] });

test('the stack command constant is what the installer writes for PreToolUse, string for string', () =>
{
    const written = copyRoute(project());
    const commands = new Set(written.flatMap((r) => r.hooks.map((h) => h.command)));
    assert.deepStrictEqual([...STACK_PRETOOL_COMMANDS].sort(), [...commands].sort(), 'a new hook or a changed argument fails here');
    assert.deepStrictEqual(Object.values(DISPATCHED_GUARDS), [shellGuards.GUARDS, fileGuards.NAMES], 'the dispatchers\' own guard lists');
    for (const row of written)
    {
        assert.deepStrictEqual(Object.keys(row).sort(), ['hooks', 'matcher'], 'the entry keys the installer writes');
        for (const h of row.hooks) for (const key of Object.keys(h)) assert.ok(['type', 'command', 'timeout', 'async', 'onFailure', 'statusMessage'].includes(key), `a hook key: ${key}`);
    }
});

test('the copy route\'s own PreToolUse rows do not park; any other row does', () =>
{
    const route = project();
    const rows = copyRoute(route);
    assert.ok(rows.length >= 5 && rows.every((r) => r.hooks.every((h) => (h.command ?? '').includes('$CLAUDE_PROJECT_DIR/.claude/hooks/'))), 'the writer wrote its rows');
    assert.ok(!denied(route), 'the stack\'s own rows only: allowed');

    const mixed = project();
    copyRoute(mixed);
    addHooks(mixed, [cmd('node my-hook.js')]);
    assert.ok(denied(mixed), 'plus a user row');

    const sameRow = project();
    copyRoute(sameRow);
    addHooks(sameRow, [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js"' }, { type: 'command', command: 'node my-hook.js' }] }]);
    assert.ok(denied(sameRow), 'a user command inside a stack entry');

    for (const [name, command] of Object.entries({
        outside: '/tmp/x/permission-park.js', outsideQuoted: '"/tmp/x/permission-park.js"', otherFolder: '"$CLAUDE_PROJECT_DIR/src/permission-park.js"',
        up: '"$CLAUDE_PROJECT_DIR/.claude/hooks/../../x/permission-park.js"', chained: '"$CLAUDE_PROJECT_DIR/.claude/hooks/permission-park.js"; node my-hook.js',
        subst: '"$CLAUDE_PROJECT_DIR/.claude/hooks/permission-park.js" $(id)', unknownFile: '"$CLAUDE_PROJECT_DIR/.claude/hooks/my-hook.js"',
        node: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/permission-park.js"',
        withArgs: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js" --with-sensitive -- node my-hook.js', bare: '$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js',
        braces: '"${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-secret-value.js"', stackNotPreTool: '"$CLAUDE_PROJECT_DIR/.claude/hooks/history-session.js"', plainArg: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js" x', redirect: '"$CLAUDE_PROJECT_DIR/.claude/hooks/permission-park.js" > x',
    }))
    {
        const p = project();
        copyRoute(p);
        addHooks(p, [cmd(command)]);
        assert.ok(denied(p), `${name}: ${command}`);
    }
    const other = project();
    copyRoute(other);
    addHooks(other, [{ matcher: 'Bash', hooks: [{ type: 'http' }] }]);
    assert.ok(denied(other), 'a hook that is no command');
    const bare = project();
    copyRoute(bare);
    addHooks(bare, [{ matcher: 'Bash', hooks: [] }]);
    assert.ok(denied(bare), 'an entry with no hooks');
});

// A copy install that leaves a guard out names the guards its dispatcher runs.
test('a dispatcher row that names a subset of the stack\'s guards does not park; any other word on it does', () =>
{
    const left = ['guard-read-whole-file', 'guard-data-class'];
    const route = project();
    const file = path.join(route.root, '.claude', 'settings.local.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const specs = manifest.hooks.filter((row) => !left.includes(row.file.replace(/\.js$/, ''))).map((row) => `${row.file}::${row.matcher}::${row.event}`);
    const catalog = (JSON.parse(read('meta/environment.json')) as { env: Record<string, unknown> }).env;
    installSettings({ file, catalog, migrations: {}, log: () => {}, note: () => {}, hookSpecs: specs } as never);
    const rows = (JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks: { PreToolUse: HookRow[] } }).hooks.PreToolUse;
    const written = rows.flatMap((r) => r.hooks.map((h) => h.command ?? ''));
    assert.strictEqual(written.filter((c) => /(?:shell|file)-guards\.js" \S+ \S+/.test(c)).length, 2, written.join('\n'));
    assert.ok(!denied(route), 'the rows the installer writes for a subset');

    const at = '"$CLAUDE_PROJECT_DIR/.claude/hooks/';
    for (const command of [`${at}shell-guards.js" ${shellGuards.GUARDS.join(' ')}`, `${at}file-guards.js" ${fileGuards.NAMES.join(' ')}`, `${at}file-guards.js" guard-secret-value`])
    {
        const p = project();
        copyRoute(p);
        addHooks(p, [cmd(command)]);
        assert.ok(!denied(p), command);
    }
    for (const command of [`${at}shell-guards.js" guard-secret-value my-guard`, `${at}shell-guards.js" guard-secret-value; node my-hook.js`, `${at}shell-guards.js" guard-secret-value ; x`,
        `${at}shell-guards.js" guard-secret-value && x`, `${at}shell-guards.js" guard-secret-value\nx`, `${at}shell-guards.js"  guard-secret-value`, `${at}shell-guards.js" `,
        `${at}shell-guards.js" guard-data-class`, `${at}guard-secret-value.js" guard-catastrophic-rm`, '"/tmp/x/shell-guards.js" guard-secret-value',
        '"$CLAUDE_PROJECT_DIR/src/shell-guards.js" guard-secret-value', '$CLAUDE_PROJECT_DIR/.claude/hooks/shell-guards.js guard-secret-value'])
    {
        const p = project();
        copyRoute(p);
        addHooks(p, [cmd(command)]);
        assert.ok(denied(p), JSON.stringify(command));
    }
});

test('a hook object other than the installer\'s shape parks, even with an exact stack command', () =>
{
    const exact = '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js"';
    const cases: Record<string, Record<string, unknown>> = {
        args: { type: 'command', command: exact, args: ['--with-sensitive', '--', 'node', 'my-hook.js'] },
        shell: { type: 'command', command: exact, shell: 'bash' },
        http: { type: 'http', command: exact },
        noType: { command: exact },
        otherKey: { type: 'command', command: exact, env: { A: '1' } },
        badTimeout: { type: 'command', command: exact, timeout: 'x' },
        asyncFalse: { type: 'command', command: exact, async: false },
        onFailureAsk: { type: 'command', command: exact, onFailure: 'ask' },
        onFailureOther: { type: 'command', command: exact, onFailure: 'continue' },
        statusObject: { type: 'command', command: exact, statusMessage: { text: 'x' } },
    };
    for (const [name, hook] of Object.entries(cases))
    {
        const p = project();
        copyRoute(p);
        addHooks(p, [{ matcher: 'Bash', hooks: [hook as never] }]);
        assert.ok(denied(p), name);
    }
    const entryKey = project();
    copyRoute(entryKey);
    addHooks(entryKey, [{ matcher: 'Bash', hooks: [{ type: 'command', command: exact }], if: 'x' } as never]);
    assert.ok(denied(entryKey), 'an entry with a key the installer does not write');
    const ok = project();
    copyRoute(ok);
    addHooks(ok, [{ matcher: 'Bash', hooks: [{ type: 'command', command: exact, timeout: 10, onFailure: 'block', statusMessage: 'Checking the command' }] }]);
    assert.ok(!denied(ok), 'the installer\'s own keys');
    const asyncOn = project();
    copyRoute(asyncOn);
    addHooks(asyncOn, [{ matcher: 'Bash', hooks: [{ type: 'command', command: exact, async: true }] }]);
    assert.ok(!denied(asyncOn), 'async true is the installer\'s own value');
});

// A settings text with one key twice: JSON.parse keeps the last, and the reader Claude Code uses is not read here, so the text is
// no reading at all - the call parks.
test('a settings file with a key twice counts as unreadable', async () =>
{
    const { askRuleIn, preToolHookIn } = await import('../stack/hooks/permission-park-settings.mts');
    const exact = '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-secret-value.js"';
    const twice = `{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node my-hook.js","command":${JSON.stringify(exact)}}]}]}}`;
    assert.deepStrictEqual(JSON.parse(twice).hooks.PreToolUse[0].hooks[0].command, exact, 'JSON.parse keeps the last, which reads as the stack\'s own');
    assert.strictEqual(preToolHookIn([{ file: 'f', text: twice }]), true, 'a command key twice parks');
    assert.strictEqual(askRuleIn([{ file: 'f', text: '{"permissions":{"ask":["Bash(x)"],"ask":[]}}' }]), true, 'an ask key twice parks');
    assert.strictEqual(askRuleIn([{ file: 'f', text: '{"a":{"x":1},"b":{"x":2},"c":[{"x":1},{"x":2}]}' }]), false, 'the same key in different objects is no repeat');
    assert.strictEqual(askRuleIn([{ file: 'f', text: '{"a":"x","b":"{\\"a\\":1,\\"a\\":2}"}' }]), false, 'a string that holds keys twice is no repeat');
    assert.strictEqual(askRuleIn([{ file: 'f', text: '{"ab":1,"a\\u0062":2}' }]), true, 'an escaped spelling of the same key');
    assert.strictEqual(preToolHookIn([{ file: 'f', text: '{"env":{"A":"1","A":"2"}}' }]), true, 'any repeated key parks');
});

test('a parsed tier with a text key is read as a tier, not as a raw file', async () =>
{
    const { preToolHookIn } = await import('../stack/hooks/permission-park-settings.mts');
    const hook = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node my-hook.js' }] }] };
    assert.strictEqual(preToolHookIn([{ text: '{}', hooks: hook }]), true);
    assert.strictEqual(preToolHookIn([{ file: 'f', text: '{}' }]), false, 'a read file with no hook');
});

test('a null MDM tier for a plist that exists parks through gatherFacts', async (t) =>
{
    if (process.platform !== 'darwin') { t.skip('the MDM tier is macOS only'); return; }
    const { gatherFacts } = await import('../stack/hooks/permission-park-effects.mts');
    const p = project();
    const plist = path.join(TMP, `mdm-${++seq}.plist`);
    fs.writeFileSync(plist, 'not a plist');
    const payload = payloadOf(p, 'Read', { file_path: 'src/a.ts' });
    // The exec seam keeps the case off the machine's own profile: an empty profile, and a read that fails.
    const empty = () => '{}';
    const failing = () => { throw new Error('plutil failed'); };
    assert.strictEqual(gatherFacts(payload, envOf(p), () => [], empty).askRule, false, 'no plist');
    assert.strictEqual(gatherFacts(payload, envOf(p), () => [plist], failing).askRule, true, 'a plist that exists and was not read');
    assert.strictEqual(gatherFacts(payload, envOf(p), () => [path.join(TMP, 'absent.plist')], empty).askRule, false, 'a plist that is not there');
});

test('the park hook reads the registry tier while the test switch is on', { skip: process.platform === 'win32' && 'the stub reg is a shell script' }, async (t) =>
{
    const { gatherFacts } = await import('../stack/hooks/permission-park-effects.mts');
    const bin = fs.mkdtempSync(path.join(TMP, 'reg-bin-'));
    const marker = path.join(bin, 'marker');
    fs.writeFileSync(path.join(bin, 'reg'), `#!/bin/sh\necho "$@" >> '${marker}'\n`, { mode: 0o755 });
    const oldPath = process.env.PATH;
    const oldKey = process.env.ALFRED_TEST_NO_POLICY;
    const oldPlatform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    t.after(() =>
    {
        process.env.PATH = oldPath;
        if (oldKey === undefined) delete process.env.ALFRED_TEST_NO_POLICY; else process.env.ALFRED_TEST_NO_POLICY = oldKey;
        Object.defineProperty(process, 'platform', oldPlatform);
    });
    process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
    process.env.ALFRED_TEST_NO_POLICY = '1';
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const p = project();
    gatherFacts(payloadOf(p, 'Read', { file_path: 'src/a.ts' }), envOf(p), () => []);
    assert.strictEqual(fs.readFileSync(marker, 'utf8').trim().split('\n').length, 2, 'the machine and user keys are read with the switch on');
});
