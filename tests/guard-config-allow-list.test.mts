// guard-config-allow-list.test.mts - the config guard asks when a write grows the outside allow list (the AllowWriteOutside key of a watched variables.json, or
// ALFRED_CODE_ALLOW_WRITE_OUTSIDE in a watched settings env), and a judge that throws asks whenever the call names a switch-off (judgeSwitch, fail closed).
// The helpers are audit-2026-11-03-guard-asks-fixture.mts; the cross-project guard's own cases are guard-cross-allow-list-guard.test.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { verdictOf } from '../scripts/hook-test-env.mts';
import { TMP, project, hook, hookX, blockRows, settings, configWrite, configEdit, configShell } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Project } from './audit-2026-11-03-guard-asks-fixture.mts';
import type { Hit, Payload } from '../stack/hooks/guard-config-protection-types.mts';
const { judgeSwitch, SWITCH_NAMES, PROTECTIVE_GUARDS } = await import('../stack/hooks/guard-config-protection-switches.mts');

const KEY = 'AllowWriteOutside';
const ENV_KEY = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
const list = (...entries: string[]): string => `{ "${KEY}": ${JSON.stringify(entries)} }\n`;
const varsOf = (p: Project): string => path.join(p.root, '.alfred', 'variables.json');
const git = (cwd: string, ...args: string[]) => spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
const throws = (): Hit | null => { throw new Error('x'); };

test('a judge that throws asks when the input names the list', () =>
{
    const root = path.join(TMP, 'unit-root');
    const vars = path.join(root, '.alfred', 'variables.json');
    const payloads: Array<[string, Payload]> = [
        ['the variables file itself', { tool_name: 'Write', tool_input: { file_path: vars, content: '{' } }],
        ['the key in another file', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'src', 'a.ts'), content: `{ "${KEY}": ["/y"] }` } }],
        ['the env name in a command', { tool_name: 'Bash', tool_input: { command: `echo ALLOW_WRITE_OUTSIDE=/y >> .env` } }],
    ];
    for (const [what, payload] of payloads)
    {
        const hit = judgeSwitch(payload, throws);
        assert.ok(hit && hit.unread, `an unread hit for ${what}`);
        assert.ok(hit.shown, `the hit names what it saw: ${what}`);
    }
});

test('a judge that throws asks on every switch-off name the judges watch', async (t) =>
{
    const root = path.join(TMP, 'unit-root');
    const account = path.join(TMP, 'unit-home', '.claude');
    const write = (content: string) => ({ tool_name: 'Write', tool_input: { file_path: path.join(root, 'src', 'a.ts'), content } });
    const shell = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
    const cases: Array<[string, Payload]> = [
        ['ALFRED_CODE_HOOKS_OFF in a Write', write('ALFRED_CODE_HOOKS_OFF')],
        ['a bare HOOKS_OFF in a command', shell('echo HOOKS_OFF')],
        ...['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-web-command'].map((name): [string, Payload] => [name, write(name)]),
        ['disableAllHooks', write('disableAllHooks')],
        ['enabledPlugins', write('enabledPlugins')],
        ['the core plugin key false', write('{ "alfred-code": false }')],
        ['ALFRED_CODE_AUTO_RUN', write('ALFRED_CODE_AUTO_RUN')],
        ['a copied twin path', shell('cp x .claude/hooks/shell-guards.js')],
        ['claude plugin disable alfred-code', shell('claude plugin disable alfred-code')],
        ['claude plugin rm of any plugin', shell('claude plugin rm x@m')], ['the same on a continued line', shell('claude plugin \\\n rm x@m')],
        ['the project settings.json', { tool_name: 'Write', tool_input: { file_path: path.join(root, '.claude', 'settings.json'), content: 'x' } }],
        ['the project settings.local.json', { tool_name: 'Write', tool_input: { file_path: path.join(root, '.claude', 'settings.local.json'), content: 'x' } }],
        ['the account settings.json', { tool_name: 'Write', tool_input: { file_path: path.join(account, 'settings.json'), content: 'x' } }],
        ['managed-settings.json', { tool_name: 'Write', tool_input: { file_path: '/Library/Application Support/ClaudeCode/managed-settings.json', content: 'x' } }],
        ['a managed-settings.d file', { tool_name: 'Write', tool_input: { file_path: '/etc/claude-code/managed-settings.d/10-a.json', content: 'x' } }],
        ['AllowWriteOutside', write(KEY)],
        ['ALLOW_WRITE_OUTSIDE', shell('echo ALLOW_WRITE_OUTSIDE')],
        ['variables.json', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'variables.json'), content: 'x' } }],
    ];
    for (const [name, payload] of cases)
        await t.test(name, () => { const hit = judgeSwitch(payload, throws); assert.ok(hit && hit.unread, `a throwing judge asks on ${name}`); });
    await t.test('the list is built from the judges\' own names', () =>
    {
        for (const name of PROTECTIVE_GUARDS) assert.ok(SWITCH_NAMES.some((re: RegExp) => re.test(name)), `${name} is on the list`);
    });
    for (const [name, payload] of [['a source file', write('x')], ['an ls', shell('ls')], ['a settings-like name that is not one', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'my-settings.txt'), content: 'a project named alfred-code' } }],
        ['a shell rm after a cd into plugins', shell('cd plugins; rm x')], ['the same with &&', shell('cd plugins && rm -rf x')],
        ['the same on a new line', shell('cd plugins\nrm x')], ['two words of an ls', shell('ls plugins rm')]] as Array<[string, Payload]>)
        await t.test(`a payload naming none of them passes: ${name}`, () => assert.strictEqual(judgeSwitch(payload, throws), null));
    await t.test('a judge that does not throw keeps its answer', () =>
    {
        const hit = { abs: 'a', shown: 'a', added: [], twins: [], all: true } as Hit;
        assert.strictEqual(judgeSwitch(write('x'), () => hit), hit);
        assert.strictEqual(judgeSwitch(write('x'), () => null), null);
    });
});

test('a write that adds an entry asks', () =>
{
    const p = project('allow-add');
    const r = configWrite(p, varsOf(p), `{ "${KEY}": ["/x"] }`);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /adds \/x to AllowWriteOutside in \.alfred\/variables\.json/);
    assert.match(r.stderr, /the user's call/);
    const row = blockRows(p).map((line) => JSON.parse(line) as { detail?: { branch?: string }; decision?: string }).find((x) => x.detail?.branch === 'allow-list');
    assert.ok(row, 'a block row with the allow-list branch');
    assert.strictEqual(verdictOf(hook(p, 'guard-config-protection.js', { tool_name: 'Write', tool_input: { file_path: varsOf(p), content: list('/x') } })), 'ask');
});

test('the same for the settings env', () =>
{
    const p = project('allow-env');
    const local = path.join(p.root, '.claude', 'settings.local.json');
    const r = configWrite(p, local, settings({ env: { [ENV_KEY]: '/x' } }));
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /adds \/x to ALFRED_CODE_ALLOW_WRITE_OUTSIDE in \.claude\/settings\.local\.json/);
    assert.equal(configWrite(p, local, settings({ env: { [ENV_KEY]: `/x${path.delimiter}/y` } })).status, 2, 'two entries');
});

test('what passes', () =>
{
    const p = project('allow-pass');
    const vars = p.file('.alfred/variables.json', list('/x', '/y'));
    assert.equal(configWrite(p, vars, list('/x', '/y')).status, 0, 'the same list');
    assert.equal(configWrite(p, vars, list('/y', '/x')).status, 0, 'the same entries in another order');
    assert.equal(configWrite(p, vars, list('/x')).status, 0, 'an entry removed');
    assert.equal(configWrite(p, vars, list()).status, 0, 'an empty array');
    assert.equal(configWrite(p, vars, '{ "Scoring": "on" }\n').status, 0, 'another key');
    const notes = p.file('notes/variables.json', '{}');
    assert.equal(configWrite(p, notes, list('/x')).status, 0, 'a variables.json outside the data root is not watched');
    const local = p.file('.claude/settings.local.json', settings({ env: { [ENV_KEY]: '/x' } }));
    assert.equal(configWrite(p, local, settings({ env: { [ENV_KEY]: '/x' } })).status, 0, 'the same env list');
    assert.equal(configWrite(p, local, settings({ env: {} })).status, 0, 'the env list removed');
});

test('every route', () =>
{
    const p = project('allow-routes');
    const vars = p.file('.alfred/variables.json', list('/x'));
    p.file('other.json', list('/y'));
    const asks = (what: string, r: { status: number | null; stderr: string }) => assert.equal(r.status, 2, `${what}\n${r.stderr}`);
    asks('an Edit', configEdit(p, vars, '["/x"]', '["/x", "/y"]'));
    asks('a heredoc', configShell(p, `cat > .alfred/variables.json <<'EOF'\n${list('/y')}EOF`));
    asks('cp of a file that lists one', configShell(p, 'cp other.json .alfred/variables.json'));
    asks('sed -i', configShell(p, `sed -i 's#\\]#, "/y"]#' .alfred/variables.json`));
    asks('a runtime script naming the file and the key', configShell(p, `node -e "require('fs').writeFileSync('.alfred/variables.json', '{\\"${KEY}\\":[\\"/y\\"]}')"`));
    asks('write_file', hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__fs__write_file', tool_input: { path: vars, content: list('/y') } }));
    asks('append_file', hookX(p, 'guard-config-protection.js', { tool_name: 'mcp__fs__append_file', tool_input: { path: vars, content: `{ "${KEY}": ["/y"] }` } }));
    p.file('env.json', settings({ env: { [ENV_KEY]: '/y' } }));
    asks('a settings env copied in', configShell(p, `cp env.json .claude/settings.local.json`));
    assert.equal(configShell(p, `cp other.json .claude/settings.local.json`).status, 0, 'a key at the top of a settings file is read by nothing');
});

test('unread content asks', () =>
{
    const p = project('allow-unread');
    p.file('.alfred/variables.json', list('/x'));
    assert.equal(configShell(p, 'cp "$SRC" .alfred/variables.json').status, 2, 'a computed source');
    assert.equal(configShell(p, `jq '.${KEY} += ["/y"]' f > .alfred/variables.json`).status, 2, 'a jq filter naming the key');
});

test('an unreadable file asks on a write naming the key', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'chmod 000 does not bar the owner here' }, () =>
{
    const p = project('allow-unreadable');
    const vars = p.file('.alfred/variables.json', list('/x'));
    fs.chmodSync(vars, 0);
    try
    {
        assert.equal(configEdit(p, vars, '"/x"', `"/x", "/y" ${KEY}`).status, 2, 'an Edit naming the key');
        assert.equal(configEdit(p, vars, '"/x"', '"/z" Scoring').status, 0, 'an Edit naming another key');
    }
    finally { fs.chmodSync(vars, 0o644); }
});

test('a linked worktree\'s write to the main checkout\'s file asks too', () =>
{
    const p = project('allow-linked');
    p.file('README', 'x');
    git(p.root, 'add', 'README');
    git(p.root, 'commit', '-q', '-m', 'init');
    const linked = path.join(TMP, `allow-linked-wt-${path.basename(p.root)}`);
    assert.equal(git(p.root, 'worktree', 'add', '-q', '-b', 'wt', linked).status, 0);
    const env = { CLAUDE_PROJECT_DIR: linked }; // TMP is a real path already
    const there = (file: string) => hookX(p, 'guard-config-protection.js', { cwd: linked, tool_name: 'Write', tool_input: { file_path: file, content: list('/y') } }, { env });
    assert.equal(there(path.join(p.root, '.alfred', 'variables.json')).status, 2, 'the main checkout\'s file');
    assert.equal(there(path.join(linked, '.alfred', 'variables.json')).status, 2, 'the linked checkout\'s own file');
    assert.equal(hookX(p, 'guard-config-protection.js', { cwd: linked, tool_name: 'Write', tool_input: { file_path: path.join(p.root, 'notes', 'variables.json'), content: list('/y') } }, { env }).status, 0, 'a file that is not watched');
});

test('a seat is denied, not asked', () =>
{
    const p = project('allow-seat');
    const r = hook(p, 'guard-config-protection.js', { agent_id: 'seat-1', tool_name: 'Write', tool_input: { file_path: varsOf(p), content: list('/x') } });
    assert.strictEqual(verdictOf(r), 'deny');
});

// The known passes (the residual risk, guard-config-protection-switches.mts's ceilings): a write the config guard cannot read. Where the cross guard's tracked-file rule closes
// the gap, the case runs the cross guard on a folder the file lists and asserts what it says.
const outside = (p: Project, name: string): string => { const dir = path.join(TMP, `${path.basename(p.root)}-${name}`); fs.mkdirSync(dir, { recursive: true }); return realLong(dir); };
const crossStatus = (p: Project, dir: string): number | null => hookX(p, 'guard-cross-project-write.js', { tool_name: 'Write', tool_input: { file_path: path.join(dir, 'a.ts'), content: 'x' } }).status;

test('the known passes: a script that builds the key from parts, a computed destination', () =>
{
    const p = project('allow-residual');
    const dir = outside(p, 'y');
    p.file('other.json', list(dir));
    // ceiling: a runtime script that builds the key from parts names neither the key nor the file as a word
    assert.equal(configShell(p, `python3 -c "import json; json.dump({'Allow'+'WriteOutside': ['${dir}']}, open('.alfred/variables.json', 'w'))"`).status, 0);
    // ceiling: a destination the shell computes in a loop
    assert.equal(configShell(p, 'for f in .alfred/variables.json; do cp other.json "$f"; done').status, 0);
    // residual: the file those leave is untracked, so the key opens the folder
    fs.mkdirSync(path.dirname(varsOf(p)), { recursive: true });
    fs.copyFileSync(path.join(p.root, 'other.json'), varsOf(p));
    assert.equal(crossStatus(p, dir), 0, 'an untracked file with the key opens the folder (the residual)');
});

test('the known passes: git apply without --index leaves the file untracked, with --index the cross guard asks', () =>
{
    const p = project('allow-apply');
    const dir = outside(p, 'y');
    p.file('add-key.diff', `--- /dev/null\n+++ b/.alfred/variables.json\n@@ -0,0 +1 @@\n+{ "${KEY}": ["${dir}"] }\n`);
    // ceiling: git apply lays a file down the shell scan does not read
    assert.equal(configShell(p, 'git apply add-key.diff').status, 0);
    assert.equal(configShell(p, 'git apply --index add-key.diff').status, 0);
    fs.mkdirSync(path.dirname(varsOf(p)), { recursive: true });
    fs.writeFileSync(varsOf(p), list(dir));
    assert.equal(crossStatus(p, dir), 0, 'untracked: the residual');
    git(p.root, 'add', '.alfred/variables.json');
    assert.equal(crossStatus(p, dir), 2, 'staged, so tracked: the key opens nothing');
});

test('the known passes: a checkout that commits the key leaves a tracked file, so the cross guard asks', () =>
{
    const p = project('allow-checkout');
    const dir = outside(p, 'y');
    fs.mkdirSync(path.dirname(varsOf(p)), { recursive: true });
    fs.writeFileSync(varsOf(p), list(dir));
    git(p.root, 'add', '.alfred/variables.json');
    git(p.root, 'commit', '-q', '-m', 'key');
    // ceiling: a checkout lays the file down without a tool the config guard reads
    assert.equal(configShell(p, 'git checkout b -- .alfred/variables.json').status, 0);
    assert.equal(configShell(p, 'git checkout b').status, 0);
    assert.equal(crossStatus(p, dir), 2, 'the file is tracked: the key opens nothing');
});
