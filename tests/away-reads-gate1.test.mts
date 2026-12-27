// The away judge of an outside read, the shapes a real session types: each row that passes or gets a way beside its harmful twin.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { partsOf } from '../stack/hooks/away-acts-parts.mts';
import { outsideRead, readCtx } from '../stack/hooks/away-acts-reads.mts';
import { toolsUntil } from '../stack/hooks/away-acts-tools.mts';
import type { AwayVerdict } from '../stack/hooks/away-acts-types.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };

const outer = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-gate-')));
const home = path.join(outer, 'home');
const P = path.join(home, 'w', 'proj');
const O = path.join(home, 'w', 'other-app');
const E = path.join(home, 'w', 'env-app');       // as O, with a dotenv file
const V = path.join(outer, 'volume');            // stands for a second disk
const S = path.join(outer, 'scratch');
const put = (file: string, text = 'x\n'): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const git = (cwd: string, ...args: string[]): void => { spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' }); };

for (const name of ['CHANGELOG.md', 'tools/a.py', 'tests/click.ts', 'docs/a.md', 'README.md', 'android/gradle.properties', 'src/a.ts', 'build/logs/run-1/take.log']) put(path.join(P, name));
put(path.join(O, 'src/a.ts'));
put(path.join(O, 'list'), 'a\n');
put(path.join(E, 'run.log'));
put(path.join(E, '.env'), 'A=1\n');
for (const name of ['data/a.bin', 'Some Studio.app/x']) put(path.join(V, name));
put(path.join(S, 'a.log'));
put(path.join(S, 'venv/bin/python'));
fs.mkdirSync(path.join(S, 'lab/scripts'), { recursive: true });
fs.mkdirSync(path.join(S, 'new/scripts'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
put(path.join(home, '.ssh', 'id_ed25519'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LANG = 'en_US.UTF-8';
process.env.CLAUDE_PROJECT_DIR = P;
delete process.env.CDPATH;
delete process.env.RIPGREP_CONFIG_PATH;
after(() => fs.rmSync(outer, { recursive: true, force: true }));

const fill = (text: string): string => text.replace(/\{([POEVS])\}/g, (_all, name: string) => ({ P, O, E, V, S })[name] as string);
const ctx = () => readCtx({ scratchpad_dir: S, cwd: P }, P, home, []);
const sh = (command: string): AwayVerdict => outsideRead('Bash', { command: fill(command) }, P, ctx(), toolsUntil(performance.now() + 3000));
const table = (rows: string[], answer: AwayVerdict['answer']): void =>
{
    const off = rows.map((command) => [command, sh(command)] as const).filter(([, got]) => got.answer !== answer);
    assert.deepStrictEqual(off.map(([command, got]) => `${command} -> ${JSON.stringify(got)}`), []);
};

test('`time` before a pipeline is read as nothing', POSIX, () =>
{
    table([
        'cd {S}/lab && V={S}/venv/bin/python; (time $V -I scripts/a.py "{V}/data" {S}/lab/out) 2>&1 | tail -20; ls -la out',
        "mkdir -p {S}/new/pq && cd {S}/new && cat > scripts/a.py <<'EOF'\nprint(1)\nEOF\ntime python3 scripts/a.py \"{V}/data\" pq",
    ], 'way');
    table(['time cat {O}/src/a.ts', 'time -p cat {O}/src/a.ts | head -1', '! time cat {O}/src/a.ts', '(time -p cat {O}/src/a.ts)'], 'pass');
    table(['time rm {O}/src/a.ts', 'time -o {O}/t cat {O}/src/a.ts', 'cat {O}/src/a.ts | time tee {O}/b', 'time cat {O}/src/a.ts > {O}/b'], 'stop');
});

test('a `cd` under a folder `mkdir -p` makes is sure, and a removal takes that back', POSIX, () =>
{
    const last = (command: string) => partsOf(fill(command), P)?.at(-1)?.cwd ?? null;
    assert.strictEqual(last('mkdir -p {S}/m/pq && cd {S}/m && ls; ls'), path.join(S, 'm'));
    assert.strictEqual(last('mkdir -p {S}/g/x && rm -r {S}/g && cd {S}/g; ls'), null);
});

test('a program of a system folder is as its bare name: its own path is no outside path', POSIX, () =>
{
    table([
        '/usr/libexec/java_home -V 2>&1 | head; ls -d "{V}/Some Studio"*.app ~/Applications/Some*.app {V}/openjdk* ~/Library/Java/JavaVirtualMachines/* ~/.gradle/jdks/* 2>/dev/null; cd {P}; head -5 {S}/a.log; grep -n "JAVA_HOME" docs/a.md README.md; cat android/gradle.properties | grep -i version; sed -n 50,66p src/a.ts',
        '/usr/libexec/java_home -V; cat {O}/src/a.ts',
    ], 'pass');
    table([
        '/usr/bin/conv ~/.ssh/id_ed25519', '/bin/sh x.sh; cat {O}/src/a.ts', '/usr/libexec/../../tmp/x -V',
        '/bin/rm -rf {O}/src; cat {O}/src/a.ts', 'cd {O} && /usr/libexec/java_home -V',
    ], 'stop');
    table(['/usr/libexec/java_home -v {O}/src/a.ts'], 'way');
});

test('a value given after `&&` holds where nothing before it can fail', POSIX, () =>
{
    const value = (command: string) => partsOf(fill(command), P)?.find((part) => part.name === 'ls')?.argv[0] ?? null;
    assert.strictEqual(value('cd {S} && X=/b; ls $X'), '/b');
    assert.strictEqual(value('mkdir -p {S}/m && X=/b && Y=/c; ls $Y'), '/c');
    for (const command of ['false && X=/b; ls $X', 'cd {S} && Y=$(false) && X=/b; ls $X', 'cd {S}/absent && X=/b || X2=1; ls $X', 'cd {S} || X=/b; ls $X'])
        assert.ok(value(command) === null || value(command) === '\0', command);
});

test('a loop that reads names from a listing', POSIX, () =>
{
    table([
        'cd {P}; /usr/bin/grep -rn -i \'take\' CHANGELOG.md tools/a.py | cut -c1-300; ls tests | grep click; echo \'--- runs\'; ls -dt build/logs/run-* 2>/dev/null | head -12 | while read -r d; do n=$(ls $d | wc -l); c=$(ls $d | grep -c take); echo "$d files=$n take=$c"; done; find build/logs -name \'*take*\' -newermt 2026-11-27 | while read -r f; do echo "$f: $(tail -1 "$f" | cut -c1-160)"; done; find .claude ../.claude ~/.claude -maxdepth 1 -name \'settings*.json\' 2>/dev/null; pgrep -fl \'Some Desktop|com.some\' | head -3',
        'find {E} -name \'*.log\' | while read -r f; do echo "$(tail -1 "$f" | cut -c1-9)"; done',
    ], 'pass');
    table(['find {E} -name \'.env\' | while read -r f; do echo "$(tail -1 "$f" | cut -c1-9)"; done'], 'way');
    table([
        'find {O} -name \'*.ts\' | while read -r f; do read f < {O}/list; cat "$f"; done',
        'find {O} -name \'*.ts\' | while read -r f; do if true; then read f < {O}/list; fi; cat "$f"; done',
        'find {O} -name \'*.ts\' | while read -r f; do cat {O}/list | { read f; cat "$f"; }; done',
        'find {O} -name \'*.ts\' | while read -r f; do cat {O}/list | cat "$g"; done',
        'ls {O} | while read -r d; do cat "$d"; done',
        // Without `-r` a backslash in a listed name is dropped, so the file read is not the file listed.
        'find {E} -name \'*.log\' | while read f; do tail -1 "$f"; done',
    ], 'stop');
});

test('the Windows words of one session pass in their closed forms', POSIX, () =>
{
    const session = 'cat src/a.ts; sed -n 1,80p src/a.ts; tasklist | grep -iE "app" ; reg query "HKCU\\Software\\Some\\Settings" 2>/dev/null | grep -iE "proxy"; ls -t "$USERPROFILE/App Data" 2>/dev/null | head -20; net session >/dev/null 2>&1 && echo admin || echo not-admin';
    table([`cd {O}; ${session}`, `cd {P}; ${session}`, 'cd {O}; tasklist /FI "x" /NH; reg query "HKLM\\Software\\Some" /v Name'], 'pass');
    table([
        'cd {O}; reg query HKLM\\\\Software\\\\Some /v Name', 'cd {O}; tasklist /S host','cd {O}; reg add "HKCU\\Software\\Some" /f', 'cd {O}; reg delete "HKCU\\Software\\Some" /f', 'cd {O}; reg export "HKCU\\Software\\Some" x.reg',
        'cd {O}; net use', 'cd {O}; net user', 'cd {O}; net session "\\\\host"', 'cd {O}; reg query "\\\\host\\HKLM\\Software"', 'cd {O}; tasklist > {O}/t',
    ], 'stop');
    table([
        'cat {O}/src/a.ts; reg query "HKLM\\SAM\\Domains"', 'reg query "HKLM\\SECURITY"', 'REG.EXE query "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon"',
        'reg query "HKCU\\Software\\SimonTatham\\PuTTY\\Sessions\\a"', 'reg query "HKCU\\Software\\Some\\Credentials"', 'reg query "HKCU\\Software" /s', 'reg query HKLM /f password /s',
        'cd {O}; reg query "$K"',
    ], 'stop');
});

// A filter the other repository's config names writes a marker when git runs it.
function filtered(name: string): { repo: string; marker: string; file: string }
{
    const repo = path.join(home, 'w', name);
    const file = path.join(repo, 'a.dat');
    const marker = path.join(outer, `${name}.marker`);
    put(file, 'aaaa\n');
    put(path.join(repo, '.gitattributes'), '*.dat filter=x\n');
    git(repo, 'init', '-q');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'first');
    for (const key of ['clean', 'smudge']) git(repo, 'config', `filter.x.${key}`, `sh -c 'echo ran >> ${marker}; cat'`);
    return { repo, marker, file };
}
const judged = (repo: string): void =>
{
    for (const command of ['git -C R diff', 'git -C R diff HEAD', 'git -C R diff --cached', 'git -C R diff -- a.dat', 'git -C R show HEAD', 'git -C R log -p -1', 'git -C R diff HEAD..HEAD', 'git -C R diff HEAD HEAD'])
        assert.strictEqual(sh(command.replace('R', repo)).answer, 'pass', command);
};

test('the judge starts no filter the other repository names: a file touched, changed, and as new as the index', POSIX, () =>
{
    const touched = filtered('touched');
    fs.utimesSync(touched.file, new Date(), new Date(Date.now() - 60_000));
    judged(touched.repo);
    assert.strictEqual(fs.existsSync(touched.marker), false, 'touched');
    const changed = filtered('changed');
    fs.writeFileSync(changed.file, 'bbbbbb\n');
    judged(changed.repo);
    assert.strictEqual(fs.existsSync(changed.marker), false, 'changed');
    // A file whose time is not older than the index's is compared by content, and a filter is part of that.
    const racy = filtered('racy');
    const then = new Date(Date.now() - 100_000);
    fs.utimesSync(racy.file, then, then);
    git(racy.repo, '-c', 'filter.x.clean=cat', 'update-index', '--refresh');
    git(racy.repo, '-c', 'filter.x.clean=cat', 'add', 'a.dat');
    fs.utimesSync(path.join(racy.repo, '.git', 'index'), new Date(then.getTime() - 5000), new Date(then.getTime() - 5000));
    fs.rmSync(racy.marker, { force: true });
    judged(racy.repo);
    assert.strictEqual(fs.existsSync(racy.marker), false, 'racy');
});

test('a changed credential file still shows, and the judge starts no signature program', POSIX, () =>
{
    const repo = path.join(home, 'w', 'sig');
    const marker = path.join(outer, 'sig.marker');
    const program = path.join(outer, 'gpg.sh');
    put(path.join(repo, 'a.txt'));
    put(path.join(repo, '.env'), 'A=1\n');
    git(repo, 'init', '-q');
    git(repo, 'add', '-A', '-f');
    git(repo, 'commit', '-qm', 'first');
    fs.writeFileSync(path.join(repo, '.env'), 'A=2\n');
    assert.strictEqual(sh(`git -C ${repo} diff`).answer, 'way');
    assert.strictEqual(sh(`git -C ${repo} diff HEAD`).answer, 'way');
    assert.strictEqual(sh(`git -C ${repo} diff -- a.txt`).answer, 'pass');
    assert.strictEqual(sh(`git -C ${repo} diff nothing`).answer, 'stop');
    // A commit that carries a signature, and a config that has git check each one.
    fs.writeFileSync(program, `#!/bin/sh\necho ran >> ${marker}\nexit 1\n`, { mode: 0o755 });
    const body = String(spawnCommand('git', ['cat-file', 'commit', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout)
        .replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abcd\n -----END PGP SIGNATURE-----\n\n');
    put(path.join(outer, 'commit.txt'), body);
    const signed = String(spawnCommand('git', ['hash-object', '-t', 'commit', '-w', path.join(outer, 'commit.txt')], { cwd: repo, encoding: 'utf8' }).stdout).trim();
    git(repo, 'update-ref', 'HEAD', signed);
    git(repo, 'config', 'log.showSignature', 'true');
    git(repo, 'config', 'gpg.program', program);
    sh(`git -C ${repo} log -p -1`);
    sh(`git -C ${repo} show HEAD`);
    assert.strictEqual(fs.existsSync(marker), false);
});
