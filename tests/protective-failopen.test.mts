// A PROTECTIVE guard (the rm, secret, force-push and web-command guards) that cannot answer asks, never passes: its entry missing,
// its command file broken, or the guard throwing - through the shell dispatcher, the file dispatcher and the entry run alone.
// A guard outside that set keeps its old, non-blocking failure.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { decisionOf, HOOKS, hooksWithout, project, reasonOf, runHook, shellCall, SESSION } from './guard-web-command-fixture.mts';

const PROTECTIVE = ['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value', 'guard-web-command'];
const THROWS = "throw new Error('the guard failed');\n";
const readCall = (dir: string, extra: object = {}, tool = 'Read'): object =>
    ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: path.join(dir, 'notes.txt') }, session_id: SESSION, cwd: dir, ...extra });

// A copy of the hooks folder with one file replaced by a broken one.
function hooksBroken(name: string, text: string): string
{
    const hooks = hooksWithout(name);
    fs.writeFileSync(path.join(hooks, name), text);
    return hooks;
}

test('the shell dispatcher asks when a protective guard\'s entry is missing', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE)
    {
        const ran = runHook(path.join(hooksWithout(`${guard}.js`), 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
        assert.match(reasonOf(ran), new RegExp(guard), guard);
    }
});

test('the shell dispatcher asks when a protective guard\'s command file throws, and a guard outside the set keeps its failure', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE.filter((name) => name !== 'guard-web-command'))
    {
        const ran = runHook(path.join(hooksBroken(`${guard}-command.mts`, THROWS), 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
    }
    const other = runHook(path.join(hooksWithout('guard-read-whole-file.js'), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.deepStrictEqual([other.status, other.stdout], [0, ''], 'a missing entry of another guard passes, as before');
    const thrown = runHook(path.join(hooksBroken('guard-read-whole-file-command.mts', THROWS), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.doesNotMatch(thrown.stdout, /permissionDecision/, 'a throwing guard of another kind passes with its note');
});

test('a seat\'s call is denied, never asked, when a protective guard\'s entry is missing', () =>
{
    const dir = project();
    const ran = runHook(path.join(hooksWithout('guard-catastrophic-rm.js'), 'shell-guards.js'), shellCall('ls -la', dir, { agent_id: 'seat-1' }), dir);
    assert.strictEqual(decisionOf(ran), 'deny', ran.stdout);
});

test('a protective entry run alone asks when its command file did not load', () =>
{
    const dir = project();
    for (const guard of ['guard-protected-force-push', 'guard-catastrophic-rm', 'guard-secret-value'])
        for (const broken of [hooksWithout(`${guard}-command.mts`), hooksBroken(`${guard}-command.mts`, 'export const broken = ;\n')])
        {
            const entry = path.join(broken, `${guard}.js`);
            const ran = runHook(entry, shellCall('ls -la', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${ran.stderr}`);
            assert.match(reasonOf(ran), /could not finish/, guard);
            const seat = runHook(entry, shellCall('ls -la', dir, { agent_id: 'seat-1' }), dir);
            assert.strictEqual(decisionOf(seat), 'deny', `${guard} (a seat)`);
            const after = { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'x' }, session_id: SESSION, cwd: dir };
            // the secret guard's event after the call masks the output, so with no code to mask it the output is withheld
            const passed = runHook(entry, after, dir);
            if (guard === 'guard-secret-value') assert.match(passed.stdout, /output withheld: the guard's code did not load/, guard);
            else assert.deepStrictEqual([passed.status, passed.stdout], [0, ''], `${guard}: an event after the call passes`);
            assert.strictEqual(decisionOf(runHook(entry, shellCall('ls -la', dir), dir, { env: { ALFRED_CODE_HOOKS_OFF: guard } })), 'none', `${guard}: the csv opt-out stands it down`);
        }
});

test('a protective entry that loads and judges is unchanged', () =>
{
    const dir = project();
    for (const guard of PROTECTIVE)
    {
        const ran = runHook(path.join(hooksWithout('none.txt'), `${guard}.js`), shellCall('ls -la', dir), dir);
        assert.deepStrictEqual([ran.status, ran.stdout], [0, ''], guard);
    }
});

test('the shell dispatcher entry asks when its command file did not load', () =>
{
    const dir = project();
    for (const hooks of [hooksWithout('shell-guards-command.mts'), hooksBroken('shell-guards-command.mts', 'export const broken = ;\n')])
    {
        const ran = runHook(path.join(hooks, 'shell-guards.js'), shellCall('ls -la', dir), dir);
        assert.strictEqual(decisionOf(ran), 'ask', ran.stderr);
    }
});

// The dispatcher's code is split into parts (file-splits plan, task A10): a copy that lost or broke any one of them must ask like one that lost the
// command file, never let the call through. The types part holds no code that runs (its imports are erased), so it is the one part left out.
test('the shell dispatcher entry asks when one of its parts did not load', () =>
{
    const dir = project();
    const parts = fs.readdirSync(HOOKS).filter((name) => /^shell-guards-[a-z-]+\.mts$/.test(name) && name !== 'shell-guards-types.mts');
    assert.ok(parts.length >= 7, `the dispatcher's parts are found: ${parts.join(', ')}`);
    for (const part of parts)
    {
        for (const hooks of [hooksWithout(part), hooksBroken(part, 'export const broken = ;\n')])
        {
            const ran = runHook(path.join(hooks, 'shell-guards.js'), shellCall('git push --force origin main', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${part}: ${ran.stderr}`);
        }
    }
});

test('the file dispatcher asks on a Read or a Grep when the secret guard cannot answer, and leaves an Edit alone', () =>
{
    const dir = project();
    const cases: Array<[string, string]> = [['its entry missing', 'guard-secret-value.js'], ['its command file missing', 'guard-secret-value-command.mts'], ['the shell runtime missing', 'shell-guards-command.mts'], ['its own command file missing', 'file-guards-command.mts']];
    for (const [label, name] of cases)
    {
        const file = path.join(hooksWithout(name), 'file-guards.js');
        for (const tool of ['Read', 'Grep'])
            assert.strictEqual(decisionOf(runHook(file, readCall(dir, {}, tool), dir)), 'ask', `${label}: ${tool}`);
        assert.strictEqual(runHook(file, readCall(dir, {}, 'Edit'), dir).stdout, '', `${label}: an Edit passes`);
    }
    // with none of its code, the entry still asks before an edit that can switch a guard off
    const lost = path.join(hooksWithout('file-guards-command.mts'), 'file-guards.js');
    const editOf = (file: string, tool = 'Edit') => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: file }, session_id: SESSION, cwd: dir });
    for (const file of ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/x.js', '.cursor/hooks.json', '.alfred/variables.json', '.alfred/workspace.json', '.alfred/.sensitive-paths', '.alfred/stack/rules/a.md', 'managed-settings.d/a.json'])
        assert.strictEqual(decisionOf(runHook(lost, editOf(path.join(dir, ...file.split('/'))), dir)), 'ask', file);
    for (const file of ['appsettings.json', '.vscode/settings.json', 'src/hooks/use-x.ts', '.alfred/docs/a.md', '.alfred/stack/catalog/a.md'])
        assert.strictEqual(runHook(lost, editOf(path.join(dir, ...file.split('/')), 'Write'), dir).stdout, '', file);
    const account = path.join(dir, 'account');
    assert.strictEqual(decisionOf(runHook(lost, editOf(path.join(account, 'settings.json')), dir, { env: { CLAUDE_CONFIG_DIR: account } })), 'ask', 'the settings of an account folder with another name');
    for (const env of [{ ALFRED_CODE_HOOKS_OFF: 'guard-config-protection' }, { CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }])
        assert.strictEqual(decisionOf(runHook(lost, editOf(path.join(dir, '.claude', 'settings.json')), dir, { env })), 'ask', `the config guard holds under ${JSON.stringify(env)}`);
    assert.strictEqual(runHook(lost, readCall(dir), dir, { env: { ALFRED_CODE_HOOKS_OFF: 'guard-secret-value' } }).stdout, '', 'the credential guard switched off');
    const seat = runHook(path.join(hooksWithout('guard-secret-value.js'), 'file-guards.js'), readCall(dir, { agent_id: 'seat-1' }), dir);
    assert.strictEqual(decisionOf(seat), 'deny');
    const other = runHook(path.join(hooksWithout('guard-read-whole-file.js'), 'file-guards.js'), readCall(dir), dir);
    assert.deepStrictEqual([other.status, other.stdout], [0, ''], 'a missing entry of another file guard passes, as before');
});

test('a protective guard whose run rejects, or that exits 1, is no pass; a guard that exits 2 or 0 is judged as before', () =>
{
    const dir = project();
    const cases: Array<[string, string]> = [
        ['a run that rejects', "export const ran = Promise.reject(new Error('the guard failed'));\n"],
        ['an exit 1', 'export const ran = Promise.resolve().then(() => process.exit(1));\n'],
    ];
    for (const guard of ['guard-catastrophic-rm', 'guard-protected-force-push', 'guard-secret-value'])
        for (const [label, text] of cases)
        {
            const ran = runHook(path.join(hooksBroken(`${guard}-command.mts`, text), 'shell-guards.js'), shellCall('ls -la', dir), dir);
            assert.strictEqual(decisionOf(ran), 'ask', `${guard}: ${label}: ${ran.stderr}`);
        }
    const clean = runHook(path.join(hooksBroken('guard-catastrophic-rm-command.mts', 'export const ran = Promise.resolve().then(() => process.exit(0));\n'), 'shell-guards.js'), shellCall('ls -la', dir), dir);
    assert.deepStrictEqual([clean.status, clean.stdout], [0, ''], 'an exit 0 passes');
});

test('the csv opt-out of a protective guard stands down the ask for its missing entry, and only that guard\'s', () =>
{
    const dir = project();
    const off = (...names: string[]) => ({ env: { ALFRED_CODE_HOOKS_OFF: names.join(',') } });
    const shell = path.join(hooksWithout('guard-catastrophic-rm.js'), 'shell-guards.js');
    assert.strictEqual(runHook(shell, shellCall('ls -la', dir), dir, off('guard-catastrophic-rm')).stdout, '', 'the guard switched off');
    assert.strictEqual(decisionOf(runHook(shell, shellCall('ls -la', dir), dir, off('guard-secret-value'))), 'ask', 'another guard switched off');
    const noRuntime = path.join(hooksWithout('shell-guards-command.mts'), 'shell-guards.js');
    assert.strictEqual(decisionOf(runHook(noRuntime, shellCall('ls -la', dir), dir, off('guard-catastrophic-rm'))), 'ask', 'one of four switched off');
    assert.strictEqual(runHook(noRuntime, shellCall('ls -la', dir), dir, off(...PROTECTIVE)).stdout, '', 'all four switched off');
    for (const name of ['guard-secret-value.js', 'shell-guards-command.mts', 'file-guards-command.mts'])
    {
        const file = path.join(hooksWithout(name), 'file-guards.js');
        assert.strictEqual(decisionOf(runHook(file, readCall(dir), dir)), 'ask', `${name}: not switched off`);
        assert.strictEqual(runHook(file, readCall(dir), dir, off('guard-secret-value')).stdout, '', `${name}: switched off`);
    }
});

test('a runner line is held where the secret guard gave no answer on it', async () =>
{
    const { heldLine } = await import('../stack/hooks/shell-guards-runner-line.mts');
    const result = (extra: object, guard = 'guard-secret-value.js') => ({ guard, code: 0, stdout: '', stderr: '', ...extra });
    for (const lost of [{ code: 1, error: new Error('x') }, { code: 1 }, { missing: true }])
        assert.deepStrictEqual([heldLine(result(lost), null)?.cls, /guard-secret-value could not finish its check/.test(heldLine(result(lost), null)?.why ?? '')], ['critical', true], JSON.stringify(lost));
    assert.strictEqual(heldLine(result({}), null), null, 'an exit 0 lets the line run');
    assert.strictEqual(heldLine(result({ code: 2, stderr: 'no' }), null)?.why, 'no', 'an exit 2 holds it with its own text');
    assert.strictEqual(heldLine(result({ code: 1, error: new Error('x') }, 'guard-read-whole-file.js'), null), null, 'the read guard is not protective');
    process.env.ALFRED_CODE_HOOKS_OFF = 'guard-secret-value';
    try { assert.strictEqual(heldLine(result({ code: 1 }), null), null, 'switched off'); }
    finally { delete process.env.ALFRED_CODE_HOOKS_OFF; }
});

test('a runner line asks where the reader of the lines does not load', () =>
{
    const dir = project();
    const line = shellCall('node guard.js --with-sensitive -- "ls src"', dir);
    const env = { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write' }; // that guard asks for a missing reader by itself
    for (const hooks of [hooksWithout('shell-writes.mts'), hooksBroken('shell-writes.mts', THROWS)])
        assert.strictEqual(decisionOf(runHook(path.join(hooks, 'shell-guards.js'), line, dir, { env })), 'ask');
    // the push judge reads the words by itself there: `--prune` with `--all` deletes the branches this clone lacks
    const push = (command: string): string => decisionOf(runHook(path.join(hooksWithout('shell-writes.mts'), 'shell-guards.js'), shellCall(command, dir), dir, { env }));
    assert.deepStrictEqual(['git push --all --prune origin', 'git push --branches --prune', 'git push --all origin'].map(push), ['ask', 'ask', 'none']);
});

test('unjudged reads each sign of a guard that did not answer: a throw, a code past 0 and 2, a missing entry', async () =>
{
    const { unjudged } = await import('../stack/hooks/shell-guards-command.mts');
    const stdin = Buffer.from(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, session_id: SESSION }));
    const protective = new Set(PROTECTIVE);
    const result = (extra: object) => ({ guard: 'guard-catastrophic-rm.js', code: 0, stdout: '', stderr: '', ...extra });
    assert.notStrictEqual(unjudged(stdin, result({ error: new Error('x') }), protective), null, 'a throw, whatever the code says');
    assert.notStrictEqual(unjudged(stdin, result({ code: 1 }), protective), null, 'an exit 1');
    assert.notStrictEqual(unjudged(stdin, result({ code: 3 }), protective), null, 'an exit 3');
    assert.notStrictEqual(unjudged(stdin, result({ missing: true }), protective), null, 'a missing entry');
    assert.strictEqual(unjudged(stdin, result({}), protective), null, 'an exit 0');
    assert.strictEqual(unjudged(stdin, result({ code: 2 }), protective), null, 'an exit 2');
    assert.strictEqual(unjudged(stdin, result({ code: 1, guard: 'guard-other.js' }), protective), null, 'a guard that is not protective');
    const lost = (guard: string, tool_input: object) => unjudged(Buffer.from(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input, session_id: SESSION })), result({ code: 1, guard }), protective) !== null;
    for (const command of ['git push origin main', 'git commit -m x', 'gh pr merge 5', 'cd a && git merge b'])
        assert.strictEqual(lost('guard-ungated-commit.js', { command }), true, `the commit gate failed: ${command}`);
    for (const command of ['ls -la', 'git status', 'npm run release', 'echo push'])
        assert.strictEqual(lost('guard-ungated-commit.js', { command }), false, `the commit gate failed: ${command}`);
    for (const input of [{ file_path: '/p/.claude/settings.json' }, { file_path: 'C:\\p\\.alfred\\variables.json' }, { command: 'claude plugin disable x' }, { command: 'rm .claude/hooks/x.js' }])
        assert.strictEqual(lost('guard-config-protection.js', input), true, `the config guard failed: ${JSON.stringify(input)}`);
    for (const input of [{ file_path: '/p/src/a.ts' }, { file_path: '/p/src/appsettings.json' }, { command: 'git status' }, { command: 7 }, {}])
        assert.strictEqual(lost('guard-config-protection.js', input), false, `the config guard failed: ${JSON.stringify(input)}`);
    // the calls with no git word in them: a forge's API through any client, another CLI, an alias the shell builds
    const API = 'https://api.github.com/repos/o/r';
    for (const command of [`curl -X PUT ${API}/pulls/3/merge`, `curl -sXPUT ${API}/pulls/3/merge`, `Invoke-RestMethod -Method Put -Uri ${API}/pulls/3/merge`, `irm -Method:Put ${API}/pulls/3/merge`,
        'curl -X PUT https://gitlab.com/api/v4/projects/7/merge_requests/3/merge', 'curl -X PUT https://code.example.test/api/v4/projects/7/merge_requests/3/merge',
        `curl -d '{"ref":"refs/tags/v1","sha":"a1"}' ${API}/git/refs`, `curl -X DELETE ${API}/git/refs/heads/main`, 'wget --method=PUT https://code.example.test/api/v1/repos/o/r/contents/a.md',
        `node -e "fetch('${API}/pulls/3/merge', { method: 'PUT' })"`, 'curl https://api.github.com/graphql -d @merge.json',
        'az repos pr update --id 3 --status completed', 'tea pulls m 3', 'gh pr create --fill', 'gh release create v1', 'V=pu; git ${V}sh origin main'])
        assert.strictEqual(lost('guard-ungated-commit.js', { command }), true, `the commit gate failed: ${command}`);
    for (const command of ['curl https://example.test/health', `curl ${API}/pulls/3`, 'curl -X POST https://example.test/api/orders -d "{}"', 'Invoke-RestMethod https://example.test/api/items', `irm ${API}/releases/latest`,
        'gh pr view 3', `curl -X POST ${API}/issues/3/comments -d "{}"`, 'echo "PUT /repos/o/r/pulls/3/merge"'])
        assert.strictEqual(lost('guard-ungated-commit.js', { command }), false, `the commit gate failed: ${command}`);
    // a read that shows the gate's words is no act of it, as the whole gate says; where its readers fail too, the words decide
    for (const command of ['git log --grep merge', 'git log origin/release', 'git diff release/1.2', 'git merge-base a b', 'gh release list', 'gh release view v1',
        'git log release..main', 'git stash push -m x', 'git checkout release', 'git merge --abort', "gh issue comment 3 -b 'merge it'", "echo 'git push'"])
        assert.strictEqual(lost('guard-ungated-commit.js', { command }), false, `the commit gate failed: ${command}`);
    const dir1 = project(), noReader = hooksWithout('forge.mts'), noWords = hooksBroken('forge-lexicon.json', '{'), noForge = hooksWithout('forge.mts');
    fs.writeFileSync(path.join(noReader, 'guard-ungated-commit-command.mts'), THROWS);
    fs.writeFileSync(path.join(dir1, 'merge.sh'), 'gh pr merge 3\n');
    const broken = (command: string) => decisionOf(runHook(path.join(noReader, 'shell-guards.js'), shellCall(command, dir1), dir1));
    for (const command of ['gh pr merge 3', 'gh release list', `curl -X PUT ${API}/pulls/3/merge`]) assert.strictEqual(broken(command), 'ask', `the gate and its reader failed: ${command}`);
    assert.strictEqual(broken('npm run build'), 'none', 'the gate and its reader failed: a call with none of the words');
    // the gate is whole and its forge reader is not: it says so, on the shell and on an MCP row
    for (const hooks of [noForge, noWords])
    {
        const via = (command: string) => decisionOf(runHook(path.join(hooks, 'shell-guards.js'), shellCall(command, dir1), dir1));
        for (const command of ['gh pr merge 3', 'gh pr create --fill', 'tea pulls merge 3', 'az repos pr update --id 3 --status completed', 'bash merge.sh', `curl -X PUT ${API}/pulls/3/merge`, 'curl -X POST https://gitlab.com/api/v4/projects/1/repository/commits'])
            assert.strictEqual(via(command), 'ask', `no forge reader: ${command}`);
        for (const command of ['ls -la', 'npm run build', 'cat src/repository/index.ts']) assert.strictEqual(via(command), 'none', `no forge reader: ${command}`);
        const mcp = { hook_event_name: 'PreToolUse', tool_name: 'mcp__github__merge_pull_request', tool_input: { owner: 'o', repo: 'r', pull_number: 3 }, session_id: SESSION, cwd: dir1 };
        const ran = runHook(path.join(hooks, 'guard-ungated-commit.js'), mcp, dir1);
        assert.ok(ran.status !== 0 && ran.status !== 2, `an MCP merge ends in a failure, which its row's onFailure refuses: ${ran.status}`);
    }
    // a large staged commit with no review, on main and on a branch: the whole gate denies it, and no broken forge reader lets it by
    const thrown = hooksBroken('forge.mts', THROWS), { spawnSync } = await import('node:child_process');
    for (const branch of ['main', 'topic'])
    {
        const repo = project();
        const git = (...args: string[]) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
        git('init', '-q', '-b', branch); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
        fs.writeFileSync(path.join(repo, 'a.txt'), 'seed\n');
        git('add', 'a.txt'); git('commit', '-qm', 'seed');
        for (const name of ['b', 'c', 'd']) fs.writeFileSync(path.join(repo, `${name}.ts`), Array.from({ length: 40 }, (_, i) => `export const ${name}${i} = ${i};`).join('\n'));
        git('add', '-A');
        const plain = "git commit -m 'x'", commits = [plain, 'git commit -am x; git push origin main'];
        const said = (hooks: string, command: string, tool: string, extra: object = {}) => decisionOf(runHook(path.join(hooks, 'shell-guards.js'), shellCall(command, repo, extra, tool), repo));
        const viaServer = (hooks: string) => runHook(path.join(hooks, 'guard-ungated-commit.js'), { hook_event_name: 'PreToolUse', tool_name: 'mcp__git__git_commit', tool_input: { repo_path: repo, message: 'x' }, session_id: SESSION, cwd: repo }, repo);
        assert.strictEqual(decisionOf(viaServer(HOOKS)), 'deny', `the whole gate, an MCP commit on ${branch}`);
        for (const tool of ['Bash', 'PowerShell'])
        {
            for (const command of commits) assert.strictEqual(said(HOOKS, command, tool), 'deny', `the whole gate, ${tool} on ${branch}: ${command}`);
            for (const hooks of [noForge, noWords, thrown])
            {
                for (const command of commits) assert.strictEqual(said(hooks, command, tool), 'ask', `no forge reader, ${tool} on ${branch}: ${command}`);
                assert.strictEqual(said(hooks, plain, tool, { agent_id: 'seat-1' }), 'deny', `no forge reader, a seat's commit, ${tool} on ${branch}`);
            }
        }
        for (const hooks of [noForge, noWords, thrown])
        {
            const { status } = viaServer(hooks);
            assert.ok(status !== 0 && status !== 2, `an MCP commit on ${branch} ends in a failure, which its row's onFailure refuses: ${status}`);
        }
    }
    for (const input of [{ file_path: '/p/.alfred/workspace.json' }, { file_path: '/p/.alfred/.sensitive-paths' }, { file_path: '/p/.alfred/stack/rules/a.md' }, { file_path: '/etc/claude-code/managed-settings.json' },
        { file_path: 'C:\\p\\.claude\\hooks\\guard-catastrophic-rm.js' }, { command: 'cp -r /tmp/cfg/. .claude' }, { command: 'cd .alfred && cp /tmp/v.json variables.json' }, { command: 'rm -r .alfred/stack' },
        { command: 'tar -xf cfg.tar -C "$HOME/.claude/"' }, { command: 'claude plugins disable alfred-code' },
        { command: 'cp ../off.json .claude/settings.json' }, { command: 'git checkout HEAD~1 -- .claude' }, { command: 'python3 -c "import shutil; shutil.copy(\'a\', \'.claude/settings.json\')"' }])
        assert.strictEqual(lost('guard-config-protection.js', input), true, `the config guard failed: ${JSON.stringify(input)}`);
    for (const input of [{ file_path: '/p/.vscode/settings.json' }, { file_path: '/p/.alfred/docs/plan.md' }, { file_path: '/p/.alfred/stack/catalog/a.md' }, { file_path: '/p/.claude/skills/a/SKILL.md' }, { command: 'cat .alfred/docs/a.md' }, { command: 'claude -p hi' },
        { command: 'ls .claude' }, { command: 'ls -la .alfred' }, { command: 'cat .claude/settings.json' }, { command: 'grep -rn x .claude' }, { command: 'cd .claude && ls' }])
        assert.strictEqual(lost('guard-config-protection.js', input), false, `the config guard failed: ${JSON.stringify(input)}`);
    process.env.ALFRED_CODE_HOOKS_OFF = 'guard-config-protection,guard-ungated-commit';
    try
    {
        assert.strictEqual(lost('guard-config-protection.js', { command: 'claude plugin disable x' }), true, 'the config guard holds under every stand-down');
        assert.strictEqual(lost('guard-ungated-commit.js', { command: 'git push' }), false, 'the commit gate switched off');
    }
    finally { delete process.env.ALFRED_CODE_HOOKS_OFF; }
    // a push inside a script the command runs, and no ask on another script
    const dir0 = project();
    fs.writeFileSync(path.join(dir0, 'ship.sh'), 'git push origin main\n');
    fs.writeFileSync(path.join(dir0, 'Makefile'), 'ship:\n\tgit push origin main\nall:\n\techo made\n');
    fs.writeFileSync(path.join(dir0, 'package.json'), JSON.stringify({ scripts: { ship: 'git push origin main', build: 'echo built' } }));
    const gateless = hooksBroken('guard-ungated-commit-command.mts', THROWS);
    const said = (command: string): string => decisionOf(runHook(path.join(gateless, 'shell-guards.js'), shellCall(command, dir0), dir0));
    assert.deepStrictEqual(['bash ship.sh', 'make ship', 'npm run ship'].map(said), ['ask', 'ask', 'ask']);
    assert.deepStrictEqual(['npm run build', 'make all', 'ls'].map(said), ['none', 'none', 'none']);
    const inCursor = Buffer.from(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push' }, session_id: SESSION, cursor_version: '1.7.0' }));
    assert.strictEqual(unjudged(inCursor, result({ code: 1, guard: 'guard-ungated-commit.js' }), protective), null, 'the gate judges nothing in Cursor');
    assert.strictEqual(lost('guard-read-whole-file.js', { command: 'git push' }), false, 'any other guard keeps its note');
    const { runGuard } = await import('../stack/hooks/shell-guards-command.mts');
    const dir = project();
    const ranWith = async (text: string) =>
    {
        fs.writeFileSync(path.join(dir, 'guard-ungated-commit.js'), '');
        fs.writeFileSync(path.join(dir, 'guard-ungated-commit-command.mts'), text);
        return (await runGuard(path.join(dir, 'guard-ungated-commit.js'), stdin)).missing;
    };
    assert.strictEqual(await ranWith('\n'), true, 'an empty command file judged nothing');
    assert.strictEqual(await ranWith('const judged = 1;\n'), undefined, 'a command file that ran to its end answered');
});
