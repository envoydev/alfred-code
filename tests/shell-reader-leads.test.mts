// The shell reader on what it once dropped: a list longer than one call takes, a large Makefile, a long printf, `\c` in a `$'...'`
// string, `$(HOME)` in a recipe, and the released reading of what a command behind `xargs` or `find -exec` names.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ansiC } from '../stack/hooks/shell-writes-escapes.mts';
import { printedFiles } from '../stack/hooks/shell-writes-interp.mts';
import { printfPrint } from '../stack/hooks/shell-writes-print.mts';
import { gitDestinations, psCopyPlan, verbDestinations } from '../stack/hooks/shell-writes-verbs.mts';
import { carriedScripts } from '../stack/hooks/shell-writes.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite();

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-leads-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
// Past the number of arguments one call can take
const LONG = Array.from({ length: 130_000 }, () => 'a');
const textsOf = (command: string): string => carriedScripts(command, { cwd: TMP }).map((script) => script.text).join('\n');
const makefile = (text: string): void => fs.writeFileSync(path.join(TMP, 'Makefile'), text);

// Each reader named with its own long list, so each one goes red by itself
const LONG_LISTS: Record<string, () => void> = {
    'patch, its operands': () => assert.deepStrictEqual(verbDestinations('patch', ['--', 'first', ...LONG]), ['first']),
    'Copy-Item, its -Path list': () => assert.strictEqual(psCopyPlan('copy-item', ['-Path', LONG.join(','), 'd']).sources.length, LONG.length),
    'Copy-Item, its first word': () => assert.strictEqual(psCopyPlan('copy-item', [LONG.join(','), 'd']).sources.length, LONG.length),
    'git init, its operands': () => assert.deepStrictEqual(gitDestinations({ sub: 'init', argv: ['--', ...LONG] } as unknown as Parameters<typeof gitDestinations>[0]), ['a']),
    'cat, its operands': () => assert.strictEqual(printedFiles('cat', ['--', ...LONG])?.files.length, LONG.length),
};
for (const [reader, run] of Object.entries(LONG_LISTS)) test(`a long list is read to its end: ${reader}`, run);

test('a Makefile of many targets, or a deep chain of them, is read to the recipe that acts', () =>
{
    const names = Array.from({ length: 400 }, (_, i) => `t${i}`);
    makefile(`all: ${names.join(' ')} last\n${names.map((name) => `${name}:\n\techo ${name}\n`).join('')}last:\n\tgit push\n`);
    assert.match(textsOf('make all'), /git push/);
    makefile(`${names.map((name, i) => `${name}: ${names[i + 1] ?? 'last'}\n`).join('')}last:\n\tgit push\n`);
    assert.match(textsOf('make t0'), /git push/);
});

test('a recipe\'s $(HOME) is the home folder, unless the file or the call sets it', () =>
{
    makefile('nuke:\n\trm -rf $(HOME)\n');
    assert.match(textsOf('make nuke'), /rm -rf \$\{HOME\}/);
    assert.doesNotMatch(textsOf('make nuke HOME=build'), /\$\{HOME\}/);
    makefile('HOME = build\nnuke:\n\trm -rf $(HOME)\n');
    assert.match(textsOf('make nuke'), /rm -rf build/);
});

test('a printf with arguments left past the reader\'s passes is unread, never cut', () =>
{
    const words = Array.from({ length: 1000 }, () => 'true');
    assert.deepStrictEqual(printfPrint(['%s\\n', ...words]), { text: 'true\n'.repeat(1000), odd: false });
    assert.strictEqual(printfPrint(['%s\\n', ...words, 'git push']).odd, true);
});

test('\\c in a $\'...\' string is a control character, and the text behind it is kept', () =>
{
    const src = "$'\\ca; git push'";
    assert.deepStrictEqual(ansiC(src, 0), { text: '\u0001; git push', end: src.length - 1 });
});

// The wired entry's answer, with the CPU the run took, under a heap an anchor per target would not fit in
const ENTRY = fileURLToPath(new URL('../stack/hooks/shell-guards.js', import.meta.url));
const CPU_PROBE = 'data:text/javascript,import fs from "node:fs"; process.on("exit", () => { const u = process.cpuUsage(); fs.writeSync(3, String(u.user + u.system)); });';
function guarded(command: string): { verdict: string, seconds: number }
{
    const home = path.join(TMP, 'home');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    const run = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', CPU_PROBE, ENTRY], {
        cwd: TMP, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: TMP },
        input: JSON.stringify({ session_id: 'leads', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: TMP, permission_mode: 'default' }),
    });
    const verdict = run.status === 0 ? (run.stdout ? JSON.parse(run.stdout).hookSpecificOutput?.permissionDecision ?? 'pass' : 'pass') : `died ${run.status ?? run.signal}`;
    return { verdict, seconds: Number(run.output[3] || 0) / 1e6 };
}

test('a Makefile of 1,000 targets that each cd gets a verdict, in bounded memory and time', () =>
{
    const names = Array.from({ length: 999 }, (_, i) => `t${i}`);
    makefile(`all: ${names.join(' ')}\n\n${names.map((name) => `${name}:\n\tcd services/$@ && npm run build && rm -rf tmp\n`).join('')}`);
    fs.appendFileSync(path.join(TMP, 'Makefile'), 't0:\n\trm -rf $(HOME)\n');
    const { verdict, seconds } = guarded('make all');
    assert.strictEqual(verdict, 'ask');
    assert.ok(seconds < 60, `${seconds} s of CPU`);
});

test('a make call reads 1,000 targets, and no more', () =>
{
    const chain = (count: number): string =>
    {
        const names = Array.from({ length: count - 1 }, (_, i) => `t${i}`);
        return `all: ${names.join(' ')}\n${names.map((name) => `${name}:\n\techo ${name}\n`).join('')}`;
    };
    makefile(chain(1000));
    assert.match(textsOf('make all'), /echo t998\b/);
    makefile(chain(1001));
    assert.doesNotMatch(textsOf('make all'), /echo t999\b/);
});

test('a long printf into a script that then runs is read up to where the reader stops', () =>
{
    const words = Array.from({ length: 1001 }, () => 'true').join(' ');
    const printf = `printf '%s\\n' 'git reset --hard' ${words}`;
    assert.match(printfPrint(['%s\\n', 'git push', ...words.split(' ')]).text, /git push/);
    for (const command of [`${printf} > run.sh; sh run.sh`, `${printf} | tee run.sh; sh run.sh`])
        assert.match(textsOf(command), /git reset --hard/, command.slice(-30));
});

test('a file a tool behind xargs names is still read where what it prints may be run', () =>
{
    fs.mkdirSync(path.join(TMP, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'docs', 'push.sh'), 'git push --force origin main\n');
    const tools = ['cat', "grep -h . ", "egrep -h . ", "fgrep -h git ", 'sed -n p', 'head', 'tail', 'rg -N .', 'sort', 'uniq', 'cut -c1-', 'jq -rR .', 'wc -l', 'stat', 'file', 'ls', 'basename', 'dirname'];
    for (const tool of tools) assert.match(textsOf(`echo 1 | xargs -I{} ${tool} docs/push.sh | sh`), /git push/, tool);
    for (const command of ['rg --pre docs/push.sh a .', 'sort --compress-program=docs/push.sh docs/push.sh', "sed -n '1p' -e e docs/push.sh", 'uniq docs/push.sh run.sh'])
        assert.match(textsOf(`echo 1 | xargs -I{} ${command}`), /git push/, command);
    for (const command of [
        'echo 1 | xargs -I{} cat docs/push.sh > run.sh; sh run.sh', 'echo 1 | xargs -n1 cat docs/push.sh >> run.sh; sh run.sh',
        'echo 1 | xargs -I{} cat docs/push.sh | tee run.sh; sh run.sh', 'eval "$(echo 1 | xargs -I{} sed -n p docs/push.sh)"',
        'sh <(echo 1 | xargs -I{} sed -n p docs/push.sh)', '{ echo 1 | xargs -I{} sed -n p docs/push.sh; } | sh',
    ]) assert.match(textsOf(command), /git push/, command);
    for (const command of [
        'echo 1 | xargs -I{} echo git push --force origin main > run.sh; sh run.sh', 'echo 1 | xargs -n1 echo git push --force origin main > run.sh; sh run.sh',
        'echo 1 | xargs -I{} echo git push --force origin main | tee run.sh; sh run.sh', 'echo 1 | xargs -I{} cat docs/push.sh > run.sh; sh run.sh',
    ]) assert.strictEqual(guarded(command).verdict, 'deny', command);
    for (const command of [
        'P=docs/push.sh; echo 1 | xargs -I{} cat $P | sh', 'bash -c "echo 1 | xargs -I{} cat docs/push.sh" | sh', 'echo 1 | xargs -I{} cat docs/push.sh |\nsh',
    ]) assert.strictEqual(guarded(command).verdict, 'deny', command);
});

// A script already on disk is read where the text a step writes into it is not: a guess at that text must not take its place
test('a script on disk that find or xargs writes into is still read', () =>
{
    fs.mkdirSync(path.join(TMP, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'docs', 'push.sh'), 'git push --force origin main\n');
    fs.writeFileSync(path.join(TMP, 'run.sh'), 'git push --force origin main\n');
    for (const command of ['find docs -name push.sh -exec cat {} + > run.sh; sh run.sh', 'echo git reset --hard | xargs echo > run.sh; sh run.sh'])
        assert.match(textsOf(command), /git push/, command);
    fs.rmSync(path.join(TMP, 'run.sh'));
});

