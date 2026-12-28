// The discards the rm guard lets by because nothing of the user's is lost (guard-catastrophic-rm-loss.mts and
// guard-catastrophic-rm-discards.mts): `.` in a clean folder, and the session's own line in a file with an accent. Each row drives the hook as its own process; the command is
// read as text and never run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-catastrophic-rm.js');
type Row = Record<string, unknown>;

// A repository with two changed files (`a.txt`, `pkg/b.txt`) and a clean folder beside them.
function repo(): string
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-discards-')));
    const git = (...a: string[]) => assert.equal(spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
    const put = (rel: string, text: string) => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test'); git('config', 'core.autocrlf', 'false');
    for (const rel of ['a.txt', 'pkg/b.txt', 'my folder/x y.txt']) put(rel, 'one\ntwo\n');
    git('add', '-A'); git('commit', '-qm', 'seed');
    put('a.txt', 'one\nTWO\n'); put('pkg/b.txt', 'one\nTWO\n');
    return dir;
}
const DIR = repo();
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function judge(command: string, dir: string = DIR, extra: Row = {}): unknown
{
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'rm-discards', cwd: dir, ...extra }), encoding: 'utf8', cwd: dir, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    assert.equal(run.status, 0, `${command}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const PASS = 0;

test('`.` is judged in the folder git runs in', () =>
{
    for (const [command, want] of [
        ['cd "my folder" && git checkout -- .', PASS],
        ['git -C "my folder" restore .', PASS],
        ['cd pkg && git checkout -- .', 'ask'],
        ['git -C pkg restore .', 'ask'],
        ['git checkout -- .', 'ask'],
        ['git restore .', 'ask'],
    ] as Array<[string, unknown]>) assert.equal(judge(command), want, command);
});
test('`.` is the folder alone only where the move into it cannot be skipped', () =>
{
    for (const command of [
        '[ -n "$CI" ] && cd "my folder"; git checkout -- .',
        'if false; then cd "my folder"; fi; git checkout -- .',
        'cd "my folder" & git checkout -- .',
        'cd "my folder" | git checkout -- .',
        'false && cd "my folder"; git checkout -- .',
        'f(){ cd "my folder"; }; git checkout -- .',
        'cd "my folder"; git checkout -- .',
        'false && cd "my folder" || git checkout -- .',
        'cd nope; git checkout -- .',
        'false && cd "my folder"; git -C . checkout -- .',
        // xargs adds pathspecs nobody read
        'echo .. | xargs git -C "my folder" checkout -- .',
    ]) assert.equal(judge(command), 'ask', command);
    for (const command of ['cd "my folder" && git checkout -- .', "cd 'my folder' && cd . && git restore .", 'git -C "my folder" checkout -- .',
        // a folder an earlier step of the chain makes is not the shell's own
        'git clone u x && cd x && git checkout .', 'git worktree add ../wt2 feature && cd ../wt2 && git checkout -- .'])
        assert.equal(judge(command), PASS, command);
});
test('behind a `cd` to a missing folder a discard of a named path is judged where the shell stays', () =>
{
    for (const command of ['cd nope; git checkout -- a.txt', 'cd nope\ngit restore a.txt', 'cd nope; git reset --hard', 'cd nope || git checkout -- pkg/b.txt'])
        assert.equal(judge(command), 'ask', command);
    for (const command of ['cd nope && git checkout -- a.txt', 'git clone u x && cd x && git reset --hard', 'cd nope; git checkout -- clean.txt', 'cd nope; git status'])
        assert.equal(judge(command), PASS, command);
});
test('a `cd` that cannot move holds for its own `&&` chain alone', () =>
{
    // a loop or an `if` behind the `&&` is one command of the chain, its own `;` included
    for (const command of ['cd nope && for f in a b; do git checkout -- a.txt; done', 'cd nope && if true; then git reset --hard; fi', 'cd nope &&\n  while false; do ls; git reset --hard; done'])
        assert.equal(judge(command), PASS, command);
    assert.equal(judge('cd nope && for f in a b; do ls; done; git checkout -- a.txt'), 'ask', 'after the loop the chain has ended');
    for (const command of ['cd nope && ls; git checkout -- a.txt','cd nope && ls\ngit checkout -- a.txt', 'cd nope && ls || git checkout -- a.txt', 'cd nope && (ls; ls); git reset --hard'])
        assert.equal(judge(command), 'ask', command);
    for (const command of [
        'set -e; cd nope; git reset --hard', 'set -euo pipefail\ncd nope\ngit checkout -- a.txt', 'set -o errexit\ncd nope 2>/dev/null\ngit reset --hard',
        'cd nope && ls && git checkout -- a.txt', 'cd nope &&\n  git checkout -- a.txt', 'cd nope && git commit -m "a; b" && git reset --hard',
        'cd nope && (git fetch; git reset --hard)', 'cd nope && { ls; git reset --hard; }',
        'mkdir -p t; cd t; git init && git reset --hard', 'mkdir "t u"\ncd "t u"\ngit reset --hard', 'git init t2; cd t2; git reset --hard',
        'mkdir "nope"; cd "nope"; git reset --hard', 'git init nope; cd nope; git reset --hard',
    ]) assert.equal(judge(command), PASS, command);
});
test('`set -e` and a folder the text makes hold only where the shell surely does not go on in its own folder', () =>
{
    for (const command of [
        'set -e; cd nope || true; git checkout -- a.txt', 'set -euo pipefail\ncd nope 2>/dev/null || echo missing\ngit reset --hard', 'set -e; if cd nope; then ls; fi; git reset --hard',
        'set -e; set +e; cd nope; git reset --hard', 'set -E; cd nope; git reset --hard', 'set -e; cd nope && ls; git checkout -- a.txt', 'set -e; ! cd nope; git reset --hard',
        'git clone u x; cd x; git reset --hard', 'git worktree add w; cd w; git checkout -- .', 'echo "then mkdir nope"; cd nope; git reset --hard', 'mkdir other; cd nope; git reset --hard',
        'echo "a; mkdir nope"; cd nope; git reset --hard', "cat > s.sh <<'EOF'\nmkdir nope\nEOF\ncd nope; git reset --hard",
        'false && mkdir nope; cd nope; git reset --hard', '(cd sub && mkdir nope); cd nope; git reset --hard',
    ]) assert.equal(judge(command), 'ask', command);
});
test('nesting past the reader\'s rounds counts as a broken chain', () =>
{
    assert.equal(judge(`cd nope && ${'('.repeat(40)}ls${')'.repeat(40)} && git reset --hard`), 'ask');
    assert.equal(judge('cd nope && ((ls)) && git reset --hard'), PASS);
});
// git follows a link before the `..` behind it, so a path folded as text named a clean folder while a dirty one lost its changes.
test('a `-C` with `..` behind a link is judged where git really runs', { skip: process.platform === 'win32' }, () =>
{
    const root = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-link-')));
    try
    {
        const dirty = repo();
        const clean = repo();
        spawnSync('git', ['-C', clean, 'checkout', '-q', '--', '.']);
        const here = path.join(root, 'here');
        fs.mkdirSync(path.join(here, 'sub'), { recursive: true });
        spawnSync('git', ['-C', here, 'init', '-q']);
        fs.symlinkSync(path.join(dirty, 'pkg'), path.join(here, 'link'));
        fs.symlinkSync(clean, path.join(root, 'other'));
        for (const command of ['git -C link/.. reset --hard', `git -C ${here}/link/../pkg reset --hard`, 'cd link && git -C .. reset --hard'])
            assert.equal(judge(command, here), 'ask', command);
        // a folder that cannot be resolved is a missing one: git fails there and nothing runs
        for (const command of ['git -C ../other reset --hard', 'git -C sub/.. checkout -- a.txt', 'git -C sub/../newdir checkout main', 'git -C sub/../newdir switch -c y', 'git -C ../gone stash list', 'git -C gone/../sub reset --hard'])
            assert.equal(judge(command, here), PASS, command);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('the session\'s own line reverts unasked in a file with an accent, whatever the diff settings say', () =>
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-own-')));
    try
    {
        const git = (...a: string[]) => assert.equal(spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
        const file = path.join(dir, 'caf\u00e9.js');
        const log = path.join(dir, '..', `${path.basename(dir)}.jsonl`);
        git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test'); git('config', 'core.autocrlf', 'false');
        fs.writeFileSync(file, 'const a = 1;\n');
        git('add', '-A'); git('commit', '-qm', 'seed');
        const input = { file_path: file, old_string: 'const a = 1;', new_string: 'const a = 1;\nconsole.log("P");' };
        fs.writeFileSync(file, 'const a = 1;\nconsole.log("P");\n');
        fs.writeFileSync(log, `${[
            { type: 'user', message: { role: 'user', content: 'fix it' } },
            { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Edit', input }] } },
            { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok', is_error: false }] }, toolUseResult: {} },
        ].map((row) => JSON.stringify(row)).join('\n')}\n`);
        const revert = () => judge('git checkout -- caf\u00e9.js', dir, { transcript_path: log });
        assert.equal(revert(), PASS, 'an accent in the name');
        git('config', 'diff.noprefix', 'true');
        assert.equal(revert(), PASS, 'diff.noprefix');
        git('config', 'diff.noprefix', 'false'); git('config', 'diff.mnemonicPrefix', 'true');
        assert.equal(revert(), PASS, 'diff.mnemonicPrefix');
        fs.writeFileSync(file, 'const a = 2;\nconsole.log("P");\n');
        assert.equal(revert(), 'ask', "a line the session did not write is the user's");
        fs.rmSync(log, { force: true });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
