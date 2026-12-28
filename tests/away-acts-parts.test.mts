// The shell reader of the away judge: each word as the shell would hand it over, each command in its folder, and null wherever the
// text does not settle one.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';
import { partsOf } from '../stack/hooks/away-acts-parts.mts';
import { BASH_BUILTINS, BASH_KEYWORDS, ZSH_BUILTINS, ZSH_PARAMETERS, ZSH_RESERVED } from '../stack/hooks/away-acts-shell-constants.mts';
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
    assert.strictEqual(words(of('X={D}/a; ls "${X}"')[0]), `ls ${at('a')}`);
    assert.strictEqual(words(of('export X={D}/a Y=$X; ls "$Y"')[0]), `ls ${at('a')}`);
    assert.strictEqual(words(of('ls "$HOME" "$PWD"')[0]), `ls /h ${at('p')}`);
    const moved = of('cd {D}/a; ls "$PWD" ~')[1];
    assert.strictEqual(words(moved), `ls ${at('a')} /h`);
    assert.strictEqual(moved?.cwd, at('a'));
    assert.strictEqual(of('cd {D}/a; ls').at(-1)?.cwd, at('a'));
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
    assert.strictEqual(named('x || S=/b; ls $S', 'ls').argv[0], '\0');
    assert.strictEqual(named("S='/a /etc'; ls $S/x", 'ls').argv[0], '\0/x');
    assert.strictEqual(named("S='/a /etc'; ls \"$S/x\"", 'ls').argv[0], '/a /etc/x');
    const piped = of('cat a | head -1 | sort');
    assert.deepStrictEqual([piped[0]?.next.map(words), piped[1]?.piped, piped[0]?.piped], [['head -1', 'sort'], true, false]);
});

test('a locale, a time zone and NO_COLOR alone may stand before a command', POSIX, () =>
{
    for (const command of ['LANG=C sort', 'LC_ALL=C sort', 'TZ=UTC date', 'NO_COLOR=1 ls']) assert.strictEqual(of(command).length, 1, command);
    assert.strictEqual(of('LANG=$(x) head O/a')[0]?.inner[0]?.name, 'x');
    for (const command of ['PATH=/x head O/a', 'FOO=1 head O/a', 'IFS= head O/a', 'POSIXLY_CORRECT=1 grep x a'])
    {
        assert.strictEqual(parts(command), null, command);
    }
});

test('`$?` is a number, and `IFS=` may stand before the `read` of a loop', POSIX, () =>
{
    assert.deepStrictEqual(of('ls; echo $? "exit=$?" "$? left"').map(words), ['ls', 'echo 0 exit=0 0 left']);
    assert.strictEqual(of('[ $? -eq 0 ] && echo ok')[0]?.name, '[');
    assert.strictEqual(words(of('rc=$?; echo "$rc"')[0]), 'echo \0');
    for (const command of ["printf '%d\\n' $?", 'test "$?" = 0', 'ls | while IFS= read -r f; do ls "$f"; done', "find O | while IFS= read -r f; do cat \"$f\"; done"]) assert.ok(parts(command), command);
    const none = [
        'echo $?x', 'echo $?1', 'echo $?_', 'echo $?:h', 'echo $?[1]', 'echo ${?}', 'echo $#', 'echo $!', 'cat $?', 'cat "log$?"', 'ls > "$?"', 'cat <<< $?', 'cd $?; ls', 'for f in $?; do ls; done',
        'C=ls; $C $?', '$? a',
        'IFS=x read -r f', 'IFS= cat a', 'IFS=; ls', 'IFS= read -r f', 'ls | while IFS=x read -r f; do ls; done', 'ls | while IFS="" read -r f; do ls; done',
        'ls | while IFS= IFS= read -r f; do ls; done', 'ls | while LANG=C IFS= read -r f; do ls; done', 'ls | while IFS= read f; do ls; done',
        'ls | while IFS= read -r a b; do ls; done', 'ls | while IFS= read -r -d x f; do ls; done', 'while ls; do IFS= read -r f; done',
    ];
    for (const command of none) assert.strictEqual(parts(command), null, command);
});

test('a plain sequence and two loops are read, and every other form stops', POSIX, () =>
{
    fs.mkdirSync(at('a', 'deep'), { recursive: true });
    fs.symlinkSync(at('a', 'deep'), at('p', 'es'));
    for (const command of ['ls; ls && ls || ls\nls | head -1', 'for f in a b; do cat "$f"; done; ls', 'cat a | while read -r f; do ls; done', 'cd {D}/a && ls', 'x=1 && cd {D}/a; ls'])
    {
        if (command.startsWith('cat a |')) assert.strictEqual(parts(command), null, command);
        else assert.ok(parts(command), command);
    }
    for (const command of ['find O | while read -r f; do cat "$f"; done', 'ls | while read -r f; do ls; done', 'git ls-files | while read -r f; do ls; done',
        'echo "$(cd)"', 'which node', 'command -v git > /dev/null', 'ls \\\n-l', 'grep x a.txt \\\n  b.txt'])
    {
        if (command === 'echo "$(cd)"') assert.strictEqual(parts(command), null, command);
        else assert.ok(parts(command), command);
    }
    const none = [
        'if cd {D}/a; then make; fi', 'if [ -d {D}/a ] && cd {D}/a; then npm run build; fi', 'if ls; then ls; fi', 'until ls; do ls; done', 'while true; do ls; done',
        'while true; do make -C S; cp O/Makefile S/; done', '! ls', 'ls; ! cd {D}/none && make', '! mkdir -p S/q && cd S/q; make', 'time ls', 'ls &', 'sleep 1 && make -C S & cp O/Makefile S/',
        '(ls)', '(sleep 1; make -C S) & cat O/Makefile > S/Makefile', '{ ls; }', 'case x in a) ls;; esac',
        // a loop inside a loop, a pipe or a `$(...)`, and a loop that no listing feeds
        'for f in a; do for g in b; do ls; done; done', 'for f in a; do ls | while read -r g; do ls; done; done', 'for f in a; do ls; done | head', 'ls | head | while read -r f; do ls; done',
        'ls | while read -r f; do ls; done | sort', 'ls | while read -r f; do ls; done < a', 'for f in a; do ls; done > a', 'echo "$(for f in a; do ls; done)"', 'while read -r f; do ls; done',
        // a `cd` anywhere but alone at the top
        'for d in a; do cd {D}/a; done', 'ls | cd {D}/a', 'ls || cd {D}/a', 'echo "$(cd {D}/a && ls)"', 'cd {D}/a || ls', 'cd {D}/none && ls', 'mkdir -p {D}/q && cd {D}/q && ls',
        'cd {D}/p/es/.. && ls',
        // a glob outside the operands of a reader that takes many files and writes none
        'cd {D}/a; uniq *.txt', 'uniq O/?.txt', 'for f in *.txt; do uniq $f; done', 'cp O/a.txt S/z*', 'for f in S/z*; do cat O/a.txt > $f; done', 'for f in S/z*; do cp O/a.txt $f; done',
        'rm S/*', 'mv S/* T', 'mkdir S/a*', 'touch S/*', 'ls | tee S/*', 'sort O/*', 'sed -n p O/*', 'git add *', 'rg x *', 'echo *', 'cat -* a', 'grep x --include=*.ts a',

        // a heredoc inside `$(...)`
        "echo \"$(cat <<'EOF'\nx\nEOF\n)\"", "x=$(cat <<EOF\nx\nEOF\n)",
        // a line that goes on into a comment, or with no blank before its backslash
        'ls \\\n# x', 'ls\\\n-l', 'ls a\\\nb',
    ];
    for (const command of none) assert.strictEqual(parts(command), null, JSON.stringify(command));
    // A value that may stand for names nobody wrote down is unread, which each writer stops at.
    for (const command of ['x=*; cp "$x" S/', 'for f in *; do g=$f; cp "$g" S/; done']) assert.strictEqual(named(command, 'cp').argv[0], '\0', command);
});

test('the reader knows a small part of the shell and stops at the rest', POSIX, () =>
{
    const known = ['ls -t "a b" | head -1', "grep -E 'a|b\\.c' f", 'grep "a\\.b" f', 'find . \\( -name a -o -name b \\) ! -name c', 'echo a # note', 'echo {} [ ]',
        'echo HEAD~1 a=b 100% x@y +1,2', 'cat ~/a ~', 'for f in a; do echo "$f"; done', 'printf "%s\\n" a', "printf '%d\\n' 3", '/usr/bin/grep x f',
        "cat <<'EOF'\n$x \\ `y`\nEOF", 'cat <<EOF\nplain text\nEOF', 'ls > /dev/null 2>&1', 'ls &> log', 'ls >&2', 'cat <<< "$HOME"'];
    for (const command of known) assert.ok(parts(command), command);
    const unknown = [
        // characters
        'ls\r', 'ls a\u0000', 'ls \u00e9', 'ls a\u00a0b', 'ls \u0007',
        // a backslash
        '\\ls', 'ls a\\ b', 'ls "a\\$b"', 'ls "a\\"b"', 'ls "a\\\\b"', 'ls a\\(', "find . -name \\*",
        // words
        'cat {a,b}', 'cat {x,"$HOME/.n"}', 'cat a}', 'ls a[1]', 'ls [ab]', 'ls a!b', 'ls a#b', 'ls a^b', 'cat $=HOME/a', 'cat $^HOME', 'cat $~HOME', 'echo $1',
        'echo $$', 'echo "${HOME:-x}"', 'echo ${#HOME}', 'echo =ls', 'echo ==', 'ls --x=~/a', 'ls a:~', 'echo `date`', 'echo "`date`"',
        // a command name
        "'cd' a", '"ls"', 'c""d a', 'C=cd; $C a', './cd', 'bin/tool','/tmp/ls', 'chdir; ls', 'repeat 1 ls', 'exit', 'command ls', 'type ls', 'builtin ls', 'noglob ls',
        'print x', 'where ls', 'kill 1', 'wait', 'unset x', '[[ -f a ]]', 'case a in a) ;; esac', 'foreach f (a) ls', 'nocorrect ls', '%1', 'local x=1', 'integer x=1', 'float x=1',
        // the builtins that run what a word holds
        "printf '%d' 'a[$(id)]'", "printf '%*s' x y", 'printf "$(cat f)" x','printf -v x y', "[ -v 'a[1]' ]", 'test -R x',
        // names
        'PATH=1', 'path=1', 'IFS=x', 'status=1', 'options=1', 'BASH_ENV=1', 'FPATH=1', 'PWD=/x', 'export PATH=/x', 'export -f x', 'export x', 'for path in a; do ls; done',
        'while read -r path; do ls; done', 'read -r x', 'read x', 'while read x; do ls; done', 'while read -r x y; do ls; done', 'while read -r x < f; do ls; done',
        'while read -r x; do read -r x < f; done', 'x=1; while read -r x; do ls; done',
        // heredocs
        'cat <<EOF\na\\\nEOF', 'cat <<EOF\n$HOME\nEOF', 'cat <<EOF\n`x`\nEOF', "cat <<'a\\\\b'\nx\na\\b", "cat <<-EOF\nx\nEOF", 'cat <<E"O"F\nx\nEOF',
        // redirects
        'cat a >! b', 'cat a >>! b', 'cat a >| b', 'cat a >& b', 'cat a > b*', 'cat a > !b', 'cat a > &b', 'cat a > (b)', 'cat a 1> b', 'cat a 3< b', 'cat <1-9>', 'cat a &>> b',
        // globs
        'ls .*', 'ls a/.?', 'ls .e*',
    ];
    for (const command of unknown) assert.strictEqual(parts(command), null, JSON.stringify(command));
});

// A shell that lists a word these lists lack could run it in a command the reader takes for a program.
test('the lists hold every builtin, reserved word and special parameter the shells here name', POSIX, (t) =>
{
    const asks: [string, string[], readonly string[]][] = [
        ['bash', ['-c', 'compgen -b'], BASH_BUILTINS],
        ['bash', ['-c', 'compgen -k'], BASH_KEYWORDS],
        ['zsh', ['-f', '-c', 'zmodload zsh/parameter; print -rl -- ${(k)builtins}'], ZSH_BUILTINS],
        ['zsh', ['-f', '-c', 'zmodload zsh/parameter; print -rl -- ${reswords}'], ZSH_RESERVED],
        ['zsh', ['-f', '-c', 'zmodload zsh/parameter; print -rl -- ${(k)parameters[(R)*special*]}'], ZSH_PARAMETERS.concat(['!', '#', '$', '*', '-', '0', '?', '@'])],
    ];
    for (const [shell, args, list] of asks)
    {
        const got = spawnCommand(shell, args, { encoding: 'utf8' });
        if (got.status !== 0) { t.diagnostic(`${shell} is not here`); continue; }
        const lacking = String(got.stdout).split('\n').filter((word) => word && !list.includes(word));
        assert.deepStrictEqual(lacking, [], `${shell} ${args.at(-1)}`);
    }
});

test('a glob that can hand over a flag is marked', POSIX, () =>
{
    assert.strictEqual(of('cd {D}/flags; grep x *').at(-1)?.dash, true);
    assert.strictEqual(of('cd {D}/a; grep x *').at(-1)?.dash, false);
    assert.strictEqual(of('cd {D}/flags; for d in *; do head -1 "$d"; done').at(-1)?.dash, true);
});

test('a command the text does not settle is null', POSIX, () =>
{
    const none = [
        'S=/a; S=/b; ls $S', 'ls $X', 'cat "x', 'cat <<EOF\n$(x)\nEOF', `echo ${'x'.repeat(70_000)}`,
        'HOME=/x; ls $HOME/y', 'ls $HOME; HOME=/x', 'read HOME < f; ls $HOME', 'PATH=/x; head O/a', 'PATH=/x :', 'PATH=/x true; head O/a',
        'for f in a; do f=b; cat $f; done', 'for f in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21; do cat $f; done',
        'break', 'continue', 'return', 'shift', 'cd {D}/none; ls',
        'S=/a; read S; ls $S/x', 'S=/a; printf -v S x; ls $S', 'S=/a; for S in /b; do ls $S; done', 'export S=/b; export S=/c','local S=1', 'declare S=1', 'typeset S=1', 'readonly S=1', 'S=/a; unset S',
        'echo ${S:=/b}', 'S=/a; echo ${S#x}', 'S=/a; echo ${S/a/b}', 'S+=x', 'S=(a b)', 'let x=1', '((x++))', 'getopts a x', 'mapfile x',
        'cat() { echo; }; cat O/a', 'function cat { :; }', 'alias cat=x', 'hash -p /x cat', 'eval ls', 'source x', '. x', 'exec ls', 'enable -n x', 'command -p ls',
        'set -x', 'shopt -s x', 'setopt x', 'emulate sh', 'trap x EXIT',
        'cd -; ls', 'cd; ls', 'cd a b; ls', 'pushd a', 'popd', 'cd {D}/sub | cat; ls', 'if x; then cd {D}/sub; fi; ls', 'cd {D}/sub & ls', 'while x; do cd {D}/sub; done',
        "echo $'a'", 'echo $"a"', 'ls ~bob', 'ls ~+', 'ls =ls', 'cat <(ls)', 'tee >(cat)', 'ls *(e:x:)', '< O/a', 'coproc x', 'case x in a) ;; esac', 'echo $((1+1))', 'S=/a/b; ls $S:h', 'S=/a; ls "$S[1]"','cat x <> y', 'cat {a,b}',
    ];
    for (const command of none) assert.strictEqual(parts(command), null, command);
    process.env.CDPATH = '/x';
    assert.strictEqual(parts('cd sub; ls', dir), null);
    delete process.env.CDPATH;
});
