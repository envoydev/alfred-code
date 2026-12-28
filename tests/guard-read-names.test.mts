// Behavior tests for the names guard-read-whole-file.js reads out of a shell command: a path with a space, a route file
// named `[id].tsx`, a home path, the folder a `cd` left the shell in, PowerShell's lists and separators, and the copies,
// comments and small files that are no dump (hooks audit 2026-12-25). Both directions are pinned.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });

const READ = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-read-whole-file.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-read-names-')));
const ROOT = path.join(TMP, 'project');
const HOME = path.join(TMP, 'home');
const BIG = 1000;
const SMALL = 20;
const PASS = 0;
const BLOCK = 2;
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const linesOf = (n: number) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
const put = (root: string, name: string, lineCount: number) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, linesOf(lineCount));
  return file;
};
for (const name of ['src/big.ts', 'src/A.cs', 'src/B.cs', 'src/my big.ts', 'my folder/big.ts', 'app/[id].tsx', 'app/$slug.tsx', 'index.ts', 'pkg/main.ts']) put(ROOT, name, BIG);
for (const name of ['src/small.ts', 'src/C.cs', 'src/my small.ts', 'my folder/small.ts', 'pkg/index.ts', 'main.ts']) put(ROOT, name, SMALL);
fs.writeFileSync(path.join(ROOT, 'words.txt'), 'word\n'.repeat(20000));
put(HOME, 'app/big.ts', BIG);

const env = { ...process.env, CLAUDE_PROJECT_DIR: ROOT, ALFRED_CODE_DOCS_PATH: path.join(TMP, 'ledger'), HOME, USERPROFILE: HOME };
let session = 0;
const run = (tool_name: string, tool_input: unknown, session_id: string, cwd = ROOT) => legacyBlock(spawnSync(process.execPath, [READ],
  { input: JSON.stringify({ tool_name, tool_input, session_id, cwd }), encoding: 'utf8', cwd, env })).status;
const shell = (command: string, { tool = 'Bash', cwd = ROOT } = {}) => run(tool, { command }, `names-${session++}`, cwd);
const pins = (rows: Array<[number, string]>, tool = 'Bash') => { for (const [status, command] of rows) assert.equal(shell(command, { tool }), status, `${tool}: ${command}`); };

test('a path with a space is one file, quoted or escaped', () => {
  pins([[BLOCK, 'cat "src/my big.ts"'], [BLOCK, "cat 'my folder/big.ts'"], [BLOCK, 'cat "my folder"/big.ts'], [BLOCK, 'cat src/my\\ big.ts'], [BLOCK, 'nl my\\ folder/big.ts'],
    [BLOCK, 'sed -n 1,900p my\\ folder/big.ts'], [BLOCK, 'less "my folder/big.ts"'], [BLOCK, `bash -c 'cat "src/my big.ts"'`], [PASS, 'cat "my folder/small.ts"'], [PASS, 'cat "src/my big.ts" | head -40']]);
  pins([[BLOCK, "find 'my folder' -name big.ts -exec cat {} \\;"], [BLOCK, "find src -name 'my big.ts' -exec cat {} \\;"], [PASS, "find src -name 'my small.ts' -exec cat {} \\;"]]);
});

test('a file whose own name holds a bracket or a dollar is that file, and a glob stays a glob', () => {
  pins([[BLOCK, "cat 'app/[id].tsx'"], [BLOCK, "head -n 9999 'app/[id].tsx'"], [BLOCK, "cat 'app/$slug.tsx'"], [PASS, "sed -n 1,60p 'app/[id].tsx'"], [PASS, 'cat $UNSET/src/big.ts'],
    [BLOCK, 'cat src/*.cs'], [PASS, 'cat pkg/i*.ts'], [BLOCK, 'cat src/{A,B}.cs'], [PASS, 'cat src/{C,C}.cs']]);
});

test('a home path and $PWD are the folders the shell puts there', () => {
  pins([[BLOCK, 'cat ~/app/big.ts'], [BLOCK, 'cat "$HOME/app/big.ts"'], [BLOCK, 'sed -n 1,900p ${HOME}/app/big.ts'], [BLOCK, 'cd ~/app && cat big.ts'], [BLOCK, 'cat $PWD/src/big.ts'], [PASS, 'head -40 ~/app/big.ts']]);
});

test('a relative name is read where the shell stands, not at the project root first', () => {
  pins([[PASS, 'cd pkg && cat index.ts'], [BLOCK, 'cd pkg && cat main.ts'], [PASS, 'cd pkg && for f in index.ts; do cat "$f"; done'], [BLOCK, '(cd pkg && cat index.ts); cat index.ts'],
    [PASS, '(cd pkg && cat index.ts); cat main.ts'], [PASS, 'cd pkg && cat index.ts && cd .. && cat main.ts'], [BLOCK, 'pushd pkg; cat main.ts; popd'], [BLOCK, 'pushd pkg && popd && cat index.ts'],
    [BLOCK, 'cd "$UNSET" && cat index.ts']]);
  const cwd = path.join(ROOT, 'pkg');
  assert.equal(shell('cat index.ts', { cwd }), PASS, 'the shell stood in pkg already: 20 lines there');
  assert.equal(shell('cat main.ts', { cwd }), BLOCK, 'and 1,000 lines of main.ts there');
});

test('PowerShell: a list, a backslash and the cat alias name the same files', () => {
  pins([[BLOCK, 'Get-Content src/A.cs,src/B.cs'], [BLOCK, 'Get-Content src/A.cs, src/C.cs'], [BLOCK, "Get-Content 'src/C.cs','src/A.cs'"], [BLOCK, 'Get-Content src\\A.cs'], [BLOCK, 'Get-Content src\\*.cs'],
    [BLOCK, "cat 'src/my big.ts'"], [BLOCK, 'cat src\\A.cs'], [PASS, 'cat src/A.cs -TotalCount 30'], [PASS, 'Get-Content src\\C.cs, src/C.cs']], 'PowerShell');
});

test('output that goes into a file is a copy, however the redirect is spelled', () => {
  pins([[PASS, 'cat src/big.ts>copy.txt'], [PASS, 'cat src/big.ts 1> copy.txt'], [PASS, 'cat src/big.ts &> copy.txt'], [BLOCK, 'cat src/big.ts 2>err.txt'], [BLOCK, 'cat src/big.ts 2>&1'], [BLOCK, 'cat src/big.ts >&2'], [BLOCK, 'cat src/big.ts > /dev/stdout'],
    [PASS, 'sort -u words.txt -o words.txt'], [PASS, 'base64 -i words.txt -o words.b64'], [BLOCK, 'sort -u words.txt'], [BLOCK, 'base64 -i words.txt']]);
  pins([[PASS, 'Get-Content src/A.cs | Set-Content copy.txt'], [PASS, "(Get-Content src/A.cs -Raw) -replace 'a','b' | Set-Content src/A.cs"], [PASS, 'Get-Content src/A.cs | Out-File copy.txt'],
    [BLOCK, 'Get-Content src/A.cs | Out-String'], [BLOCK, "(Get-Content src/A.cs -Raw) -replace 'a','b'"]], 'PowerShell');
});

test('a comment runs nothing, and a small file prints whole under every verb', () => {
  pins([[PASS, '# cat src/big.ts is too long\ngrep -n v1 src/big.ts'], [PASS, 'grep -n v1 src/big.ts # not cat src/big.ts'], [BLOCK, 'cat src/big.ts # the whole file'], [BLOCK, "echo '# text'; cat src/big.ts"]]);
  pins([[PASS, 'less src/small.ts'], [PASS, 'tail -n +1 src/small.ts src/C.cs'], [PASS, "awk '1' src/small.ts"], [PASS, 'head -n 10000 src/small.ts'], [BLOCK, 'less src/big.ts'], [BLOCK, 'tail -n +1 src/small.ts src/big.ts'],
    [BLOCK, "awk '1' src/big.ts"]]);
});

test('a print verb that is only a word of another command runs nothing', () => {
  pins([[PASS, 'grep -n more src/big.ts'], [PASS, 'grep -n cat src/big.ts'], [PASS, 'git log --grep less -- src/big.ts'], [PASS, 'PAGER=cat git log src/big.ts'], [BLOCK, 'sudo less src/big.ts'],
    [BLOCK, 'ls | less src/big.ts'], [BLOCK, 'watch cat src/big.ts'], [BLOCK, 'if cat src/big.ts; then echo; fi'], [BLOCK, 'bash -c "sudo cat src/big.ts"'], [BLOCK, 'echo "$(cat src/big.ts)"'], [BLOCK, '/bin/cat src/big.ts']]);
});

test('xargs and find run the same cat with a flag written the long way', () => {
  const list = "find src -name '*.cs'";
  pins([[BLOCK, `${list} | xargs -I{} cat {}`], [BLOCK, `${list} | xargs -I {} cat {}`], [BLOCK, `${list} | xargs -n 1 cat`], [BLOCK, `${list} | xargs -0 -P 4 -n1 cat`], [BLOCK, `${list} -execdir cat {} \\;`],
    [PASS, `${list} | xargs -n 1 cat | wc -l`], [PASS, `${list} | xargs -n 1 wc -l`]]);
});

test('a Read that starts past the last line reads nothing and frees no later range', () => {
  const file_path = path.join(ROOT, 'src', 'big.ts');
  const read = (session_id: string, offset: number, limit: number) => run('Read', { file_path, offset, limit }, session_id);
  assert.equal(read('past-end', 5000, 100), PASS, 'the Read tool answers that one itself');
  assert.equal(read('past-end', 1, 600), PASS, 'the first 60%');
  assert.equal(read('past-end', 601, 400), BLOCK, 'the rest is still past the cap');
});
