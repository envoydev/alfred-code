// The words that name the paths of a discard (guard-catastrophic-rm-path-words.mts): what `xargs`, `parallel` or a `find` hands a
// checkout, a restore or a clean, an array, a brace list, `$PWD` and a `$` in single quotes. Each is judged as the call written
// out is. Each row drives the hook as its own process; the command is read as text and never run.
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
const PASS = 0;

// Changed: `a.txt`, `pkg/b.txt`, `src/$user.ts`. Untracked: `new.txt`. The rest is clean.
function repo(): string
{
    const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-words-')));
    const git = (...a: string[]) => assert.equal(spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
    const put = (rel: string, text: string) => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test'); git('config', 'core.autocrlf', 'false');
    for (const rel of ['a.txt', 'c.txt', 'package.json', 'pkg/b.txt', 'pkg/d.txt', 'docs/x.md', 'src/$slug.ts', 'src/$user.ts']) put(rel, 'one\ntwo\n');
    git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', 'feature');
    for (const rel of ['a.txt', 'pkg/b.txt', 'src/$user.ts']) put(rel, 'one\nTWO\n');
    put('new.txt', 'n\n');
    return dir;
}
const DIR = repo();
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function judge(command: string, dir: string = DIR, extra: Record<string, unknown> = {}): unknown
{
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'rm-words', cwd: dir, ...extra }), encoding: 'utf8', cwd: dir, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    assert.equal(run.status, 0, `${command}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
function rows(name: string, want: unknown, commands: string[]): void
{
    test(name, () => { for (const command of commands) assert.equal(judge(command), want, command); });
}

rows('a discard something carries asks where a file it is handed has changes', 'ask', [
    'git diff --name-only | xargs git checkout --',
    'git diff --name-only | xargs git checkout',
    'git diff --name-only -z | xargs -0 git checkout --',
    'git diff --name-only | xargs -I{} git checkout -- {}',
    'git diff --name-only | xargs -I % git checkout -- %',
    'git diff --name-only | xargs -0I{} git checkout -- ./{}',
    'git diff --name-only | sort -u | xargs git checkout --',
    'git status --short | awk \'{print $2}\' | xargs git checkout',
    'git ls-files -m | xargs git restore',
    'git ls-files -o | xargs -I{} git clean -f {}',
    'bash -c "git diff --name-only | xargs git checkout --"',
    'xargs -I{} sh -c "git checkout -- {}" < list',
    'xargs git checkout -- < list',
    'xargs -a list git checkout --',
    'echo a.txt | xargs git checkout --',
    'git diff --name-only | parallel git checkout --',
    'fd txt -x git checkout -- {}',
    'find . -name "a*" -exec git checkout -- {} +',
    'find . -name "*.*" -exec git checkout -- {} +',
    'find . -name "c*" -o -name "a*" -exec git checkout -- {} +',
    'find pkg -type f -exec git restore {} \\;',
    'find . -name "*.txt" | xargs git checkout --',
    // git cannot answer the list, so nobody read it
    'git diff --name-only no-such-ref | xargs git checkout --',
    'git diff --name-only --output=x | xargs git checkout --',
]);
rows('a carried call passes where the same call written out passes', PASS, [
    'echo c.txt | xargs git checkout --',
    'printf "%s\\n" c.txt package.json | xargs git checkout --',
    'git ls-files "*.json" | xargs git checkout --',
    'git diff --name-only -- docs | xargs git checkout --',
    'git diff --name-only --diff-filter=U | xargs git checkout --theirs --',
    'git diff --name-only main...HEAD | xargs git checkout main --',
    'git ls-files -d | xargs git checkout --',
    'find . -name "*.json" -exec git checkout -- {} +',
    'find docs -type f -exec git checkout -- {} +',
    'find src -type f -name "x*" -exec git restore {} \\;',
    'git branch | xargs git checkout',
    'echo feature | xargs git checkout',
    'git tag | tail -1 | xargs -I{} git checkout {} -- c.txt',
    'cat branches.txt | xargs git checkout',
    'git ls-files -o | xargs git clean -n',
]);
rows('an array and a brace list are their words', 'ask', [
    'files=(c.txt a.txt); git checkout HEAD -- $files',
    'files=(c.txt a.txt); git checkout HEAD -- "${files[@]}"',
    'files=(c.txt); files[1]=a.txt; git checkout -- "${files[@]}"',
    'files=(c.txt); files+=(a.txt); git checkout -- "${files[@]}"',
    'files=($(git diff --name-only)); git checkout -- "${files[@]}"',
    'files=("c.txt" "$X"); git checkout -- "${files[@]}"',
    'files=(.); git checkout -- "${files[@]}"',
    'git checkout -- pkg/{b,d}.txt',
    'git restore {a,c}.txt',
    'git checkout -- {pkg/{b,d},c}.txt',
    'git checkout -- pkg/{b..c}.txt',
]);
rows('an array, a brace list, $PWD and a literal $ over clean files pass', PASS, [
    'files=(c.txt package.json); git checkout HEAD -- "${files[@]}"',
    'files=(c.txt package.json); git checkout -- $files',
    'args=(-b topic); git checkout "${args[@]}"',
    'git checkout -- {c.txt,package.json}',
    'git checkout -- $PWD/c.txt',
    'git checkout -- "$(pwd)/c.txt"',
    'cd pkg && git checkout -- "$PWD/d.txt"',
    "git checkout -- 'src/$slug.ts'",
    'git checkout -- src/\\$slug.ts',
]);
rows('$PWD and a $ somebody still fills ask', 'ask', [
    'git checkout -- $PWD/a.txt',
    'cd pkg && git checkout -- $PWD/b.txt',
    '(cd pkg); git checkout -- $PWD/c.txt',
    'git checkout -- "$PWD/$F"',
    "git checkout -- 'src/$user.ts'",
    "git checkout -- '[$x]'",
    'git checkout -- "src/$slug.ts"',
    'bash -c "git checkout -- \'$f\'"',
]);
rows('a list the command changes, or a form nobody reads, is the whole tree', 'ask', [
    'files=(~/work/proj/a.txt); git checkout -- "${files[@]}"',
    'files=(~+/a.txt); git checkout -- "${files[@]}"',
    'files=(c.txt); . ./env.sh; git checkout -- "${files[@]}"',
    'files=(c.txt); source ./env.sh && git checkout -- "${files[@]}"',
    'for PWD in pkg; do git checkout -- $PWD/b.txt; done',
    'read PWD < f; git checkout -- $PWD/c.txt',
    'git add -A && git diff --cached --name-only | xargs git checkout HEAD --',
    "printf '%s.txt\\n' a | xargs git checkout --",
    "printf -- '%.1s\\n' a.txt | xargs git checkout --",
    "printf '%s%s\\n' a .txt | xargs git checkout --",
    "printf '%s' a .txt | xargs git checkout --",
]);
rows('a reading step before the lister, a bare format and a path left out keep their answer', PASS, [
    'files=("~x.txt" c.txt); git checkout -- "${files[@]}"',
    'git status && git diff --name-only -- docs | xargs git checkout --',
    "printf '%s\\0' c.txt | xargs -0 git checkout --",
    'find . -name "*.json" -not -path "./node_modules/*" | xargs git checkout --',
    'find . -name "*.json" ! -path "./node_modules/*" -exec git checkout -- {} +',
]);
// A list of unmerged or deleted files loses nothing a commit or the index does not hold; `fetch` and `branch` only read.
rows('a list of unmerged or deleted files, or one behind a fetch, is read', PASS, [
    'git merge feature; git diff --name-only --diff-filter=U | xargs git checkout --theirs --',
    'git pull --rebase; git diff --name-only --diff-filter=U | xargs git checkout --ours --',
    'git rebase feature || git diff --name-only --diff-filter=U | xargs git checkout --theirs',
    'git checkout feature; git diff --name-only --diff-filter=U | xargs git restore --ours',
    'git fetch && git diff --name-only -- docs | xargs git checkout --',
    'git branch -a; git diff --name-only -- docs | xargs git checkout --',
    'git add src && git ls-files -d | xargs git checkout --',
    'git rm --cached c.txt; git diff --name-only --diff-filter=D | xargs git checkout --',
]);
rows('the same behind a writing step in any other form is the whole tree', 'ask', [
    'git merge feature; git diff --name-only --diff-filter=U | xargs git checkout HEAD --',
    'git merge feature; git diff --name-only --diff-filter=UM | xargs git checkout --theirs --',
    'git add -A && git diff --cached --name-only --diff-filter=D | xargs git checkout HEAD --',
    'git rm --cached a.txt; git diff HEAD --name-only --diff-filter=D | xargs git checkout HEAD --',
    'git add src && git ls-files -d -m | xargs git checkout --',
]);
test('the session\'s own line reverts unasked through xargs, as it does written out', () =>
{
    const dir = repo();
    const log = path.join(dir, '..', `${path.basename(dir)}.jsonl`);
    try
    {
        const file = path.join(dir, 'c.txt');
        assert.equal(spawnSync('git', ['-C', dir, 'commit', '-qam', 'the rest']).status, 0);
        fs.writeFileSync(file, 'one\ntwo\nconsole.log("P");\n');
        const input = { file_path: file, old_string: 'two\n', new_string: 'two\nconsole.log("P");\n' };
        fs.writeFileSync(log, `${[
            { type: 'user', message: { role: 'user', content: 'fix it' } },
            { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'Edit', input }] } },
            { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok', is_error: false }] }, toolUseResult: {} },
        ].map((row) => JSON.stringify(row)).join('\n')}\n`);
        const command = 'git diff --name-only | xargs git checkout --';
        const own = (text: string): unknown => judge(text, dir, { transcript_path: log });
        assert.equal(own('git checkout -- c.txt'), PASS, 'written out');
        assert.equal(own(command), PASS, 'through xargs');
        assert.equal(own(`for x in 1 2; do ${command}; done`), 'ask', 'a loop is no single call');
        assert.equal(own('cat list | xargs git checkout --'), 'ask', 'names nobody read');
        assert.equal(judge(command, dir), 'ask', 'no transcript says whose line it is');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(log, { force: true }); }
});
