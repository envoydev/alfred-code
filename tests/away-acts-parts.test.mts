// The shell reader of the away judge: each word as the shell would hand it over, each command in its folder, and null wherever the
// text does not settle one.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import { partsOf } from '../stack/hooks/away-acts-parts.mts';
import type { Part } from '../stack/hooks/away-acts-types.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const dir = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-parts-')));
const at = (...names: string[]): string => path.join(dir, ...names);
for (const folder of ['a', 'p', 'sub', 'flags']) fs.mkdirSync(at(folder));
fs.writeFileSync(at('flags', '--pre=x'), '');
process.env.HOME = '/h';
process.env.LANG = 'en_US.UTF-8';
delete process.env.CDPATH;

const parts = (command: string, cwd = at('p')): Part[] | null => partsOf(command.replaceAll('{D}', dir), cwd);
const of = (command: string, cwd?: string): Part[] => { const got = parts(command, cwd); assert.ok(got, `read: ${command}`); return got; };
const words = (part: Part | undefined): string => [part?.name, ...(part?.argv ?? [])].join(' ');
const named = (command: string, name: string): Part => { const found = of(command).find((p) => p.name === name); assert.ok(found, `${name} in ${command}`); return found; };

test('literal values are filled in and each command keeps its folder', POSIX, () =>
{
    assert.deepStrictEqual(of('S={D}/a; ls $S/x').map(words), [`ls ${at('a')}/x`]);
    assert.strictEqual(of('cd {D}/a && ls')[1]?.cwd, at('a'));
    assert.strictEqual(words(of('X={D}/a; ls "${X:?}"')[0]), `ls ${at('a')}`);
    assert.strictEqual(words(of('ls "$HOME" "$PWD"')[0]), `ls /h ${at('p')}`);
    const moved = of('cd {D}/a; ls "$PWD" ~')[1];
    assert.strictEqual(words(moved), `ls ${at('a')} /h`);
    assert.strictEqual(moved?.cwd, at('a'));
    assert.strictEqual(of('mkdir -p {D}/q && cd {D}/q && ls').at(-1)?.cwd, at('q'));
    assert.strictEqual(of('cd {D}/none && ls').at(-1)?.cwd, at('none'));
    assert.strictEqual(of('cd {D}/a || exit 1; ls').at(-1)?.cwd, at('a'));
    assert.strictEqual(of('cd {D}/a; ls').at(-1)?.cwd, at('a'));
    assert.strictEqual(of('(cd {D}/a && ls); ls').at(-1)?.cwd, at('p'));
    assert.strictEqual(of('echo a # cat x\n').length, 1);
});

test('loops, substitutions, heredocs and unread words', POSIX, () =>
{
    const loop = of('for f in O/*; do cat $f; done');
    assert.deepStrictEqual(loop.map(words), ['cat O/*']);
    assert.strictEqual(loop[0]?.looped, true);
    assert.deepStrictEqual(of('for f in a b; do cat $f; done; for f in c; do cat $f; done; echo "$f"').map(words), ['cat a', 'cat b', 'cat c', 'echo \0']);
    assert.strictEqual(named('echo "$(date)"', 'echo').inner[0]?.name, 'date');
    assert.strictEqual(of("cat <<'EOF'\n$(rm x)\nEOF").length, 1);
    const unread = named('X=$(date); echo $X', 'echo');
    assert.deepStrictEqual([unread.argv, unread.bare], [['\0'], [true]]);
    const listed = named("find O -name '*.log' | while read -r f; do tail -1 \"$f\"; done", 'tail');
    assert.strictEqual(listed.names?.name, 'find');
    assert.strictEqual(listed.argv.at(-1), '\0');
    assert.strictEqual(named('if x; then S=/b; fi; ls $S', 'ls').argv[0], '\0');
    assert.strictEqual(named("S='/a /etc'; ls $S/x", 'ls').argv[0], '\0/x');
    assert.strictEqual(named("S='/a /etc'; ls \"$S/x\"", 'ls').argv[0], '/a /etc/x');
    const piped = of('cat a | head -1 | sort');
    assert.deepStrictEqual([piped[0]?.next.map(words), piped[1]?.piped, piped[0]?.piped], [['head -1', 'sort'], true, false]);
});

test('an assignment before a command spoils that command alone', POSIX, () =>
{
    for (const command of ['PATH=/x head O/a', 'LANG=C sort', 'PATH=$X head O/a']) assert.strictEqual(of(command)[0]?.spoiled, true, command);
    assert.strictEqual(of('PATH=$(x) head O/a')[0]?.inner[0]?.name, 'x');
    assert.strictEqual(of('FOO=1 head O/a')[0]?.spoiled, false);
    assert.strictEqual(of('IFS= read -r x')[0]?.spoiled, false);
});

test('a glob that can hand over a flag is marked', POSIX, () =>
{
    assert.strictEqual(of('cd {D}/flags; rg x *').at(-1)?.dash, true);
    assert.strictEqual(of('cd {D}/a; rg x *').at(-1)?.dash, false);
    assert.strictEqual(of('cd {D}/flags; for d in *; do head -1 "$d"; done').at(-1)?.dash, true);
});

test('a command the text does not settle is null', POSIX, () =>
{
    const none = [
        'S=/a; S=/b; ls $S', 'ls $X', 'cat "x', 'cat <<EOF\n$(x)\nEOF', `echo ${'x'.repeat(70_000)}`,
        'HOME=/x; ls $HOME/y', 'ls $HOME; HOME=/x', 'read HOME < f; ls $HOME', 'PATH=/x; head O/a', 'PATH=/x :', 'PATH=/x true; head O/a',
        'for f in a; do f=b; cat $f; done', 'for f in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21; do cat $f; done',
        'break', 'continue', 'return', 'shift', 'cd {D}/none; ls',
        'S=/a; read S; ls $S/x', 'S=/a; printf -v S x; ls $S', 'S=/a; for S in /b; do ls $S; done', 'export S=/b', 'local S=1', 'declare S=1', 'typeset S=1', 'readonly S=1', 'S=/a; unset S',
        'echo ${S:=/b}', 'S=/a; echo ${S#x}', 'S=/a; echo ${S/a/b}', 'S+=x', 'S=(a b)', 'let x=1', '((x++))', 'getopts a x', 'mapfile x',
        'cat() { echo; }; cat O/a', 'function cat { :; }', 'alias cat=x', 'hash -p /x cat', 'eval ls', 'source x', '. x', 'exec ls', 'enable -n x', 'command -p ls',
        'set -x', 'shopt -s x', 'setopt x', 'emulate sh', 'trap x EXIT',
        'cd -; ls', 'cd; ls', 'cd a b; ls', 'pushd a', 'popd', 'cd {D}/sub | cat; ls', 'if x; then cd {D}/sub; fi; ls', 'cd {D}/sub & ls', 'while x; do cd {D}/sub; done',
        "echo $'a'", 'echo $"a"', 'ls ~bob', 'ls ~+', 'ls =ls', 'cat <(ls)', 'tee >(cat)', 'ls *(e:x:)', '< O/a', 'coproc x', 'case x in a) ;; esac', 'echo $((1+1))', 'S=/a/b; ls $S:h', 'S=/a; ls "$S[1]"','cat x <> y', 'cat {a,b}',
    ];
    for (const command of none) assert.strictEqual(parts(command), null, command);
    // A group after `||` may not run, and a command before `&` changes nothing here.
    assert.strictEqual(parts('true || { cd {D}/a; }; ls'), null);
    for (const command of ['true || { S=/a; }; ls $S', 'S=/a & ls $S']) assert.strictEqual(named(command, 'ls').argv[0], '\0', command);
    process.env.CDPATH = '/x';
    assert.strictEqual(parts('cd sub; ls', dir), null);
    delete process.env.CDPATH;
});
