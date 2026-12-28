// The texts nothing runs (guard-catastrophic-rm-spans.mts): a comment, a search's pattern, the words `gh` sends, a printed line,
// a commit message and the body of a printed heredoc. A delete or a marketplace removal named in one is no act. Each row drives
// the hook as its own process; the command is read as text and never run.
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
const DIR = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-prose-')));
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function judge(command: string, tool: string = 'Bash'): unknown
{
    const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: tool, tool_input: { command }, session_id: 'rm-prose', cwd: DIR }), encoding: 'utf8', cwd: DIR, timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: DIR } });
    assert.equal(run.status, 0, `${command}: exit ${run.status} ${String(run.stderr).slice(0, 200)}`);
    return verdictOf(run);
}
const PASS = 0;
function rows(name: string, want: unknown, commands: string[], tool: string = 'Bash'): void
{
    test(name, () => { for (const command of commands) assert.equal(judge(command, tool), want, `${tool}: ${command}`); });
}
const REMOVAL = 'claude plugin marketplace remove x';
const doc = (before: string, after: string = ''): string => `${before} <<'E'\n${REMOVAL}\nE${after}`;

rows('a delete in a text nothing runs is no delete', PASS, [
    'grep -nE "foo|rm -rf ~" f',
    'rg "rm -rf /|rm -rf ~" .',
    "git log --grep='x; rm -rf ~'",
    'gh pr create --title x --body "fix; rm -rf ~ asks"',
    'echo "done; rm -rf . was skipped"',
    'ls # then; rm -rf .',
]);
rows('the same text where something runs it asks', 'ask', [
    'echo "x; rm -rf /" | sh',
    'echo "x; rm -rf /" > a.sh; bash a.sh',
    'eval "$(true; echo "x; rm -rf ~")"',
    'rg --pre "x; rm -rf /" a',
    'git grep -O"x; rm -rf ~" p',
    'grep -E "x; rm -rf /" f | bash',
    'grep "a; b" f || rm -rf ~',
    'gh pr create --body "$(cd /; rm -rf ~)"',
    'bash -c "grep x f; rm -rf ~"',
    'echo "a # b"; rm -rf .',
    'ls x#; rm -rf .',
    'ls # x\nrm -rf .',
]);
// A printed or a searched text is data only where every step of the command is one of a closed set.
const X = 'rm -rf ~';
rows('a text a later step can run asks', 'ask', [
    `printf -v cmd 'cd %s && rm -rf ../../..' "$d"; eval "$cmd"`,
    `printf -v cmd 'cd %s && rm -rf ../../..' "$d"; bash -c "$cmd"`,
    `printf -v c 'x; ${X}' ; $c`,
    `echo "x; ${X}"; eval "$_"`,
    `echo "x; ${X}"; $_`,
    `echo(){ eval "$*"; }; echo "x; ${X}"`,
    `function echo { eval "$*"; }; echo "x; ${X}"`,
    `alias echo=eval; echo "x; ${X}"`,
    `echo "x; ${X}" >&2foo; sh 2foo`,
    `git log -1 --format="format:x; ${X}" > s; sh s`,
    `git log -1 --format="x; ${X} %n" | xargs -0 sh -c`,
    `git log -1 --format="format:x; ${X}" --output=.git/hooks/pre-commit; git commit -m y`,
    `echo "x; ${X}" | sort -o .git/hooks/pre-commit; git commit -m y`,
    `echo "x; ${X}" | uniq - .git/hooks/pre-commit; git commit -m y`,
    `rg foo src -r "true; ${X}" | while read l; do eval "$l"; done`,
    `rg foo -r "true; ${X}" src -NI > s; . ./s`,
    `git grep --op="x; ${X}" foo`,
    `grep -nE "foo|${X}" f; ${X}`,
    `echo(){ eval "$*"; }; git commit -m "x; ${X}"`,
    `alias gh=eval; gh pr create --body "x; ${X}"`,
]);
rows('a printed or a searched text beside steps of the set is still data', PASS, [
    `grep -nE "foo|${X}" f; rm -rf dist`,
    `grep -rn "a; ${X}" docs | head -20`,
    'rg "x|rm -rf /" stack 2>/dev/null',
    'rg "x|rm -rf /" stack 2>&1 | head',
    `echo "a; ${X}" >&2`,
    `git log --grep="a; ${X}" --oneline | head -5`,
    `cd docs && grep "a; ${X}" f | LC_ALL=C sort -u | uniq -c`,
]);
rows('a heredoc written where something runs it is read', 'deny', [
    doc('cat > .git/hooks/pre-commit', '\ngit commit -m x'),
    doc('cat > .husky/pre-push.txt'),
    doc('cat > hooks/a.json'),
    doc('cat > ~/.zshrc'),
    doc('cat').replace("<<'E'", "<<'E' > ~/.zshrc"),
    doc('tee -a ~/.profile'),
    doc('cat >> "$HOME/.bashrc"'),
]);
// An option inside the quotes, an assignment before a step, a message or a `gh` text something feeds a shell.
rows('a text beside an option, an assignment or a shell asks', 'ask', [
    `git grep "--op=x; ${X}" foo`,
    `git grep '-Ox; ${X}' foo`,
    `git grep --o"p=x; ${X}" foo`,
    `git grep --o"p" sh -e "x; ${X}"`,
    `git log -1 --format="format:x; ${X}" | GIT_EDITOR=sh git commit --allow-empty -eF -`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | sh`,
    `git commit -m "x; ${X}"; git log -1 --format=%B > s; bash s`,
    `GIT_EDITOR=sh git commit -e -m "x; ${X}"`,
    `git commit -m "x; ${X}"; git log -1 --format=%B > s; /tmp/s`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | ssh h`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | at now`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | python3`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | make -f -`,
    `git commit -m "x; ${X}"; git log -1 --format=%B | fish`,
    `git commit -m "x; ${X}"; echo "\${_@P}"`,
    `gh pr create --body "x; ${X}"; echo "$_" | sh`,
    `gh pr create --body "x; ${X}"; gh pr view --json body -q .body > s; sh s`,
    `npm test && gh pr create --body "a; ${X}"`,
    `builtin alias gh=eval; gh pr create --body "x; ${X}"`,
    // a step of the set that stores, forwards or runs what reaches it
    `rg x -r "true; ${X}" f | git grep -O"bash -s" foo`,
    `rg x -r "true; ${X}" f | rg --pre sh foo`,
    `echo "x; ${X}" | sort {-o,.git/hooks/pre-commit}; git commit -m y`,
    `echo "x; ${X}" | sort $'-o' .git/hooks/pre-commit; git commit -m y`,
]);
rows('a commit message beside no shell, and a search with its pattern as a word, stay data', PASS, [
    `git commit -m "a; ${X} asks" && grep -rn function src`,
    `git commit -m "a; ${X} asks" && npm run build && git push`,
    `git log --author="x" --grep="a; ${X}"`,
    `rg -e "a|${X}" src`,
    `git log --grep "a; ${X}" | LC_ALL=C PAGER=cat cat`,
    `grep "a; ${X}" 'my f$' | wc -l`,
]);
// What stands before the commit cannot run a message that is not written yet, but in a loop or beside it in the background.
const COMMIT = `git commit -m "fix: a; ${X} asks"`;
rows('a shell word before the commit leaves its message data', PASS, [
    `bash scripts/check.sh && ${COMMIT}`,
    `./gradlew test && ${COMMIT}`,
    `source .venv/bin/activate && ${COMMIT}`,
    `git diff --name-only | xargs git add && ${COMMIT}`,
    `cd source && ${COMMIT}`,
    `git add src/bash/x.ts && ${COMMIT}`,
]);
rows('an editor named anywhere, or a feeder that runs after the commit, asks', 'ask', [
    `export GIT_EDITOR=sh; git commit -e -m "x; ${X}"`,
    `git config core.editor sh && git commit -e -m "x; ${X}"`,
    `VISUAL=sh; git commit -e -m "x; ${X}"`,
    `for i in 1 2; do git log -1 --format=%B | sh; git commit -m "x; ${X}"; done`,
    `while true; do git log -1 --format=%B | bash; git commit -m "x; ${X}"; done`,
    `{ sleep 2; git log -1 --format=%B | sh; } & git commit -m "x; ${X}"`,
    `${COMMIT} && ./gradlew test`,
    `${COMMIT} && git commit -m b; git log -2 --format=%B | sh`,
]);
// A word behind line ends and blanks is still the start of a step.
const GAP = ';\r\n\r\n \t\r\n  ';
rows('a feeder, a definition or a loop behind blank lines is still seen', 'ask', [
    `${COMMIT}${GAP}. ./s`,
    `${COMMIT}${GAP}$run`,
    `${COMMIT}${GAP}at now`,
    `alias_free=1${GAP}alias gh=eval${GAP}${COMMIT}`,
    `true${GAP}for i in 1 2${GAP}do git log | sh${GAP}${COMMIT}; done`,
]);
// The guard's time grows with the length, not with its square: three times the text takes far less than nine times as long.
test('a long note, or many quoted texts, keep the time linear', () =>
{
    const timed = (command: string): number =>
    {
        const from = Date.now();
        assert.equal(judge(command), PASS, command.slice(0, 40));
        return Date.now() - from;
    };
    const note = (length: number): string => `cat > notes.md <<'EOF'\n${'a note line\n'.repeat(length / 12)}EOF`;
    const texts = (length: number): string => `echo ${'"a;b" '.repeat(length / 6)}`;
    for (const build of [note, texts])
    {
        const [small, large] = [timed(build(100_000)), timed(build(300_000))];
        assert.ok(large < 4 * small + 2000, `${build.name}: ${small} ms for 100,000 characters, ${large} ms for 300,000`);
    }
});
// One git call with many quoted texts: a message test that reads the call again for each one takes the square of its length.
test('a commit with very many quoted texts is judged in seconds', () =>
{
    for (const [head, unit] of [['git commit ', '-m "a;b" '], ['git commit ', '"a;b" '], ['git commit -m x ', '"a;b"']] as const)
    {
        const command = `${head}${unit.repeat(Math.floor(300_000 / unit.length))}`;
        const from = Date.now();
        assert.equal(judge(command), PASS, command.slice(0, 40));
        const spent = Date.now() - from;
        assert.ok(spent < 3000, `${head}${unit}: ${spent} ms for 300,000 characters`);
    }
});
rows('a heredoc file with another ending, a start-up file behind a pipe or a step outside the set is read', 'deny', [
    doc('cat > docs/a.yaml'),
    doc('cat > package.json'),
    doc('cat > a.html'),
    doc('ls | tee .zshrc'),
    doc('exec > f.sh; cat'),
    doc('ln -sf ~/.zshrc a.md; cat > a.md'),
    doc('alias cat=sh; cat'),
    doc('git config core.hooksPath . && cat > a.md'),
    doc('git commit -m "$(cat', '\n)"; git log -1 --format=%B | sh'),
]);
rows('a heredoc written to a text file is prose', PASS, [
    doc('mkdir -p docs && cd docs && echo start && cat > a.txt'),
    doc('cat >> "my notes.md" 2>/dev/null'),
    doc('tee note.txt'),
    doc('git commit -F -'),
]);
rows('a delete behind a PowerShell block comment asks', 'ask', ['<# x #> Remove-Item -Recurse -Force .', 'Write-Host "<#"; Remove-Item -Recurse .; "#>"'], 'PowerShell');
rows('a marketplace removal in a note, a message or a comment is no removal', PASS, [
    doc('cat > note.md'),
    doc('cat', '\n').replace("<<'E'", "<<'E' > note.md"),
    doc('cat > note.md', '\ngit add note.md && git commit -m note'),
    doc('cat > note.md', '\ngh pr create --body-file note.md'),
    doc('git commit -m "$(cat', '\n)"'),
    doc('gh pr create --body "$(cat', '\n)"'),
    `git commit -m "docs: say it\n\n${REMOVAL}"`,
    `ls # ${REMOVAL}`,
]);
rows('a marketplace removal something runs is still denied', 'deny', [
    REMOVAL,
    doc('bash'),
    doc('cat').replace("<<'E'", "<<'E' | bash"),
    doc('cat > x.sh', '\nbash x.sh'),
    doc('cat > f', '\nX=$(cat f); eval "$X"'),
    doc('cat > f', '\nbash -c "$(cat f)"'),
    doc('cat > f', '\nssh h < f'),
    doc('cat > f', '\nxargs -I{} sh -c "{}" < f'),
    doc('cat > f', '\nwhile read l; do $l; done < f'),
    doc('(cat', '\n) | bash'),
    doc('X=$(cat', '\n); eval "$X"'),
    doc('ssh h'),
    `git commit -m "a\nb" && ${REMOVAL}`,
    `ssh h "\n${REMOVAL}\n"`,
    `ls # x\n${REMOVAL}`,
]);
