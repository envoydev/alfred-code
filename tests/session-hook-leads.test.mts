// The session hooks on what they once let through or misread: a source root written './src' or '.', a Stop hold whose reason reads as a
// missing script, a settings file with a byte order mark, a linked settings file, a registry read with no answer, a lost guard
// runtime, a history record that goes while it is read, and a list longer than one call takes.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { docsSessionState } from '../stack/hooks/docs-session-state.mts';
import { interpreterPathWords } from '../stack/hooks/docs-session-targets.mts';
import { guardReadWholeFileState } from '../stack/hooks/guard-read-whole-file-state.mts';
import { wholeFiles } from '../stack/hooks/guard-read-whole-file-verbs.mts';
import { historyDir } from '../stack/hooks/history-base.mts';
import { lastForBranch } from '../stack/hooks/history-start.mts';
import * as prelude from '../stack/hooks/hook-prelude.mts';
import * as layout from '../stack/hooks/layout.mts';
import { gatherFacts } from '../stack/hooks/permission-park-effects.mts';
import { writeTargetOk } from '../stack/hooks/permission-park-paths.mts';
import { shellMarks } from '../stack/hooks/preferences-session-shell.mts';
import * as shellWrites from '../stack/hooks/shell-writes.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite();

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'session-leads-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const posix = process.platform !== 'win32';
const BOM = '\uFEFF';

let seq = 0;
// A git project holding `files`, with an account folder of its own
function project(files: Record<string, string>): { root: string, home: string, run: (hook: string, payload: object, env?: NodeJS.ProcessEnv, flags?: string[]) => ReturnType<typeof spawnSync> }
{
    const root = path.join(TMP, `p${seq += 1}`), home = path.join(TMP, `h${seq}`);
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    spawnSync('git', ['init', '-q', '-b', 'main', root]);
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: root, ALFRED_CODE_HOOK_LOG_DIR: root };
    const run = (hook: string, payload: object, more: NodeJS.ProcessEnv = {}, flags: string[] = []) =>
        spawnSync(process.execPath, [...flags, path.join(HOOKS, hook)], { cwd: root, input: JSON.stringify({ session_id: `${path.basename(TMP)}-${seq}`, cwd: root, ...payload }), encoding: 'utf8', env: { ...env, ...more } });
    return { root, home, run };
}
const decisionOf = (out: unknown): string => (String(out).trim() ? String(JSON.parse(String(out)).hookSpecificOutput?.permissionDecision ?? 'pass') : 'pass');

test('a source root is read however it is written: src, ./src, . and ./', () =>
{
    const doc = '# Patterns\n\n## Orders\n<!-- id: orders -->\n<!-- covers: src/Api/** -->\n\nOrders rule.\n';
    for (const sourceRoot of ['src', './src', './src/', '.', './'])
    {
        const p = project({ 'src/Api/A.cs': 'x\n', '.alfred/docs/architecture/references/patterns.md': doc, '.alfred/docs/architecture/watch.json': JSON.stringify({ sourceRoots: [sourceRoot] }) });
        const edit = { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.root, 'src/Api/A.cs'), old_string: 'x', new_string: 'y' } };
        assert.strictEqual(decisionOf(p.run('docs-session.js', edit).stdout), 'deny', sourceRoot);
    }
});

test('a Stop hold whose reason reads as a missing script carries a JSON object, any other none', () =>
{
    for (const reason of ['sh: x: No such file or directory', 'CAN\'T OPEN a.ts']) assert.strictEqual(prelude.stopHoldOut(reason), '{}\n', reason);
    assert.strictEqual(prelude.stopHoldOut('src/a.ts(1,1): error TS2322: problem'), '');
});

test('the turn check holds with that object, alone and behind history-session', { skip: !posix && 'the stub compiler is a shell script' }, () =>
{
    for (const hook of ['check-turn-build.js', 'history-session.js'])
        for (const [message, stdout] of [['No such file', '{}\n'], ['problem', '']] as const)
        {
            const p = project({ 'tsconfig.json': '{}', 'src/a.ts': 'x', 'node_modules/.bin/tsc': `#!/bin/sh\necho "src/a.ts(1,1): error TS2322: Type '\\"${message}\\"' is not assignable"\nexit 2\n` });
            fs.chmodSync(path.join(p.root, 'node_modules/.bin/tsc'), 0o755);
            const transcript = path.join(p.home, 't.jsonl');
            fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 60000).toISOString() })}\n`);
            const r = p.run(hook, { hook_event_name: 'Stop', transcript_path: transcript }, { ALFRED_CODE_TURN_CHECK: '1' });
            assert.strictEqual(r.status, 2, `${hook}: ${r.stderr}`);
            assert.strictEqual(r.stdout, stdout, `${hook}: ${message}`);
        }
});

test('a settings file saved with a byte order mark is read as one without', () =>
{
    for (const mark of ['', BOM])
    {
        const p = project({ '.claude/skills/mode-output-scoring/SKILL.md': 'x', '.claude/settings.json': `${mark}${JSON.stringify({ skillOverrides: { 'mode-output-scoring': 'off' } })}` });
        fs.writeFileSync(path.join(p.home, '.claude', 'settings.json'), `${mark}${JSON.stringify({ autoMemoryDirectory: '~/mem' })}`);
        const env = { HOME: p.home, USERPROFILE: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude') };
        assert.strictEqual(prelude.skillCopyState(p.root, 'mode-output-scoring', env), 'off', `mark: ${mark !== ''}`);
        assert.strictEqual(layout.trustedMemoryDir(p.root, { env, home: p.home, untracked: () => true }), path.join(p.home, 'mem'), `mark: ${mark !== ''}`);
    }
});

test('the file a linked settings file points to is no write target', { skip: !posix && 'a link needs a right on Windows' }, () =>
{
    const p = project({ 'claude/user-settings.json': '{}', 'src/a.ts': 'x' });
    fs.symlinkSync(path.join(p.root, 'claude/user-settings.json'), path.join(p.home, '.claude/settings.json'));
    const facts = gatherFacts({ tool_name: 'Edit', cwd: p.root }, { HOME: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude'), CLAUDE_PROJECT_DIR: p.root }, () => [], () => { throw Object.assign(new Error('no key'), { status: 1 }); });
    assert.strictEqual(writeTargetOk(path.join(p.root, 'claude/user-settings.json'), facts), false);
    assert.strictEqual(writeTargetOk(path.join(p.root, 'src/a.ts'), facts), true);
});

test('a registry read with no answer counts as an ask rule, a missing key does not', () =>
{
    const p = project({ 'a.ts': 'x' });
    const real = process.platform;
    const factsWith = (failure: object) => gatherFacts({ tool_name: 'Edit', cwd: p.root }, { HOME: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude'), CLAUDE_PROJECT_DIR: p.root, ProgramFiles: p.home }, () => [], () => { throw Object.assign(new Error('reg'), failure); });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try
    {
        assert.strictEqual(factsWith({ status: 1 }).askRule, false);
        assert.strictEqual(factsWith({ status: null, signal: 'SIGTERM' }).askRule, true);
        assert.strictEqual(factsWith({ code: 'ENOENT' }).askRule, true);
    }
    finally { Object.defineProperty(process, 'platform', { value: real }); }
});

test('with the guard runtime lost, an edit that can switch a guard off asks, and a source edit passes', () =>
{
    const p = project({ 'src/a.ts': 'x' });
    const preload = path.join(p.home, 'lost.mjs');
    fs.writeFileSync(preload, 'import { registerHooks } from \'node:module\';\nregisterHooks({ resolve(name, context, next) { if (/shell-guards-command\\.mts$/.test(name)) throw new Error(\'lost\'); return next(name, context); } });\n');
    const write = (rel: string) => decisionOf(p.run('file-guards.js', { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(p.root, rel), content: '{}' } }, {}, ['--import', `file://${preload}`]).stdout);
    for (const rel of ['.claude/settings.json', '.claude/settings.local.json', '.alfred/variables.json']) assert.strictEqual(write(rel), 'ask', rel);
    assert.strictEqual(write('src/a.ts'), 'pass');
});

test('a history record that goes while the folder is read leaves the others standing', { skip: !posix && 'the lost record is a dead link' }, () =>
{
    const p = project({ 'a.ts': 'x' });
    const dir = historyDir(p.root);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'one.json'), JSON.stringify({ session: 'one', branch: 'main', offset: 5, startedAt: '2026-01-01T00:00:00Z' }));
    fs.symlinkSync(path.join(dir, 'gone'), path.join(dir, 'two.json'));
    assert.deepStrictEqual(lastForBranch(p.root, 'main', 3).map((entry) => entry.session), ['one']);
});

// Each reader named with its own long list, past the number of arguments one call can take, so each one goes red by itself
const LONG = Array.from({ length: 130_000 }, () => 'a');
const LONG_LISTS: Record<string, () => void> = {
    'the paths a command names': () =>
    {
        docsSessionState.shellReader = shellWrites as unknown as typeof docsSessionState.shellReader;
        assert.strictEqual(interpreterPathWords(`node ${LONG.map(() => '/').join(' ')}`).length, LONG.length);
    },
    'the files a print verb takes': () =>
    {
        guardReadWholeFileState.commandIndex = shellWrites.commandIndex;
        for (const command of [`nl ${LONG.join(' ')}`, `nl -- ${LONG.join(' ')}`]) assert.strictEqual(wholeFiles(command, command).length, LONG.length);
    },
    'the words of a range reader': () => assert.deepStrictEqual(shellMarks({ root: TMP, home: TMP } as unknown as Parameters<typeof shellMarks>[0], `sed -n 1,5p -- ${LONG.join(' ')}`, [], TMP), []),
};
for (const [reader, run] of Object.entries(LONG_LISTS)) test(`a long list is read to its end: ${reader}`, run);

test('a settings path that cannot be followed leaves the facts read, never thrown', { skip: (!posix || process.getuid?.() === 0) && 'a link and a closed folder need posix, without root' }, () =>
{
    // Each shape with the answer the facts gave before the settings targets were read
    const shapes: [string, boolean, (claude: string) => void][] = [
        ['a settings link that loops', true, (claude) => { fs.mkdirSync(claude); fs.symlinkSync('settings.json', path.join(claude, 'settings.json')); }],
        ['.claude is a file', false, (claude) => { fs.writeFileSync(claude, 'x'); }],
        ['.claude cannot be read', true, (claude) => { fs.mkdirSync(claude); fs.chmodSync(claude, 0); }],
    ];
    for (const [shape, askRule, lay] of shapes)
    {
        const p = project({ 'a.ts': 'x' });
        const claude = path.join(p.root, '.claude');
        lay(claude);
        try
        {
            const facts = gatherFacts({ tool_name: 'Edit', cwd: p.root }, { HOME: p.home, CLAUDE_CONFIG_DIR: path.join(p.home, '.claude'), CLAUDE_PROJECT_DIR: p.root }, () => [], () => { throw Object.assign(new Error('no key'), { status: 1 }); });
            assert.strictEqual(facts.askRule, askRule, shape);
        }
        finally { if (fs.statSync(claude).isDirectory()) fs.chmodSync(claude, 0o755); }
    }
});

test('with the root \'.\', the agent folders are no source and the sources still are', () =>
{
    const doc = '# Patterns\n\n## Orders\n<!-- id: orders -->\n<!-- covers: ** -->\n\nOrders rule.\n';
    const edited = (rel: string): string =>
    {
        const p = project({ [rel]: 'x\n', '.alfred/docs/architecture/references/patterns.md': doc, '.alfred/docs/architecture/watch.json': JSON.stringify({ sourceRoots: ['.'] }) });
        return decisionOf(p.run('docs-session.js', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.root, rel), old_string: 'x', new_string: 'y' } }).stdout);
    };
    assert.strictEqual(edited('src/a.ts'), 'deny');
    for (const rel of ['.alfred/notes.ts', '.claude/hooks/a.ts', '.cursor/a.ts']) assert.strictEqual(edited(rel), 'pass', rel);
});
