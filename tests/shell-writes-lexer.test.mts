// shell-writes-lexer.test.mts - groups as cuts, the command index, gitText and lexShell readings of quotes, heredocs and
// substitutions, and the first carriedScripts cases.
import test from 'node:test';
import assert from 'node:assert';
import { shell } from './shell-writes-fixture.mts';

// Seam delta 1: a subshell or group's parens are cuts, a substitution's, an array's, an escape's and a quote's are text.
test('groupsAsCuts reads a group\'s parens as cuts and leaves a substitution, an array, an escape and a quote alone', () => {
  const g = shell.groupsAsCuts;
  assert.strictEqual(g('(cd d && rm -rf x)'), ';cd d && rm -rf x;');
  assert.strictEqual(g('((a))'), ';;a;;');
  assert.strictEqual(g('echo $(pwd) && (ls)'), 'echo $(pwd) && ;ls;');
  assert.strictEqual(g('a=(1 2); diff <(ls) >(cat)'), 'a=(1 2); diff <(ls) >(cat)');
  assert.strictEqual(g('find . \\( -name a \\)'), 'find . \\( -name a \\)');
  assert.strictEqual(g('echo "(x)" \'(y)\''), 'echo "(x)" \'(y)\'');
  assert.strictEqual(g('case a in a) echo hi;; esac'), 'case a in a; echo hi;; esac');
  assert.strictEqual(g('ls'), 'ls', 'no paren, the same string');
  for (const n of [10, 1000]) assert.strictEqual(g('('.repeat(n) + 'x' + ')'.repeat(n)).length, 2 * n + 1, 'width kept');
});
test('commandIndex walks past a body keyword, a group opener, ! and setsid', () => {
  const at = (line: string) => { const w = line.split(' '); return w[shell.commandIndex(w)]; };
  assert.strictEqual(at('! rm -rf x'), 'rm');
  assert.strictEqual(at('{ rm -rf x'), 'rm');
  assert.strictEqual(at('( rm -rf x'), 'rm');
  assert.strictEqual(at('if rm -rf x'), 'rm');
  assert.strictEqual(at('time rm -rf x'), 'rm');
  assert.strictEqual(at('setsid -f rm -rf x'), 'rm');
  assert.strictEqual(at('setsid bash -c x'), 'bash');
  assert.strictEqual(at('echo rm'), 'echo');
});
test('gitText: ANSI-C quoting, a `$((` bash runs as a substitution and a quoted or commented heredoc opener hide no command (the eighth R015 review, 2026-11-05)', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  assert.deepStrictEqual(subs("echo $'a\\'b' ; git push"), ['push'], "$'a\\'b' is one word");
  assert.deepStrictEqual(subs("echo $$'\\' ; git push"), ['push'], "$$ then a plain '\\'");
  assert.deepStrictEqual(subs("echo \\$'a\\' ; git push"), ['push'], 'an escaped $ opens no ANSI-C quote');
  assert.deepStrictEqual(subs('echo $((git push) )'), ['push'], 'the inner group closes on ") " - a substitution');
  assert.deepStrictEqual(subs('echo $((echo a) ; (git push))'), ['push']);
  assert.deepStrictEqual(subs('echo $(( (1+2) )) && git status'), ['status'], 'arithmetic stays arithmetic');
  assert.deepStrictEqual(subs('echo "<<\'EOF\'"\ngit push\nEOF'), ['push'], 'a double-quoted opener');
  assert.deepStrictEqual(subs("echo '<<EOF'\ngit push\nEOF"), ['push'], 'a single-quoted opener');
  assert.deepStrictEqual(subs('echo hi # <<EOF\ngit push\nEOF'), ['push'], 'an opener in a comment');
  assert.deepStrictEqual(subs("cat <<'EOF'\nit's \"\ngit push\nEOF\ngit status"), ['status'], 'a real body holding quotes stays a body');
  assert.deepStrictEqual(subs('x="a\nb" && cat <<EOF\ngit push\nEOF'), [], 'a quote spanning lines before a real opener');
  assert.strictEqual(shell.heredocsOf('echo ${#x} <<EOF\nbody\nEOF').length, 1, '${#x} starts no comment');
});
test('lexShell: one pass reads quotes, comments and heredocs as bash does - the shapes the three scanners disagreed on (the eighth R015 review, retry)', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  assert.deepStrictEqual(subs('echo "`echo "\'"`" ; git push'), ['push'], 'a backtick holding a quote inside double quotes');
  assert.deepStrictEqual(subs('echo "`git push`"'), ['push'], 'a backtick inside double quotes runs');
  assert.deepStrictEqual(subs('echo $(echo a)#x ; git push'), ['push'], '# after a substitution\'s ) is word text');
  assert.deepStrictEqual(subs('(echo b)#x ; git push'), [], '# after a subshell\'s ) starts a comment');
  assert.deepStrictEqual(subs('echo "$(case a in a) echo "\'" ;; esac)" ; git push'), ['push'], 'a case arm\'s ) inside $( closes nothing');
  assert.deepStrictEqual(subs('x=$(case a in (a) echo y ;; esac); git status'), ['status'], 'a pattern with its own ( too');
  assert.deepStrictEqual(subs('echo ${x/<<EOF/y}\ngit push\nEOF'), ['push'], '<< inside ${ } opens no heredoc');
  assert.deepStrictEqual(subs('echo $((\n1 <<EOF\n))\ngit push\nEOF'), ['push'], '<< inside a $(( )) across lines opens none');
  assert.deepStrictEqual(subs("echo $((git push; echo '))') )"), ['push'], 'quotes inside a $(( are skipped');
  assert.deepStrictEqual(subs('echo $(date)#x <<EOF\ngit push\nEOF'), [], 'a real heredoc after #-in-a-word stays a body');
  assert.deepStrictEqual(subs("trap 'git push' EXIT"), ['push'], "trap's action runs");
  assert.deepStrictEqual(subs("X='git push'; trap \"$X\" EXIT"), ['push'], 'a bound action too');
  assert.deepStrictEqual(subs("trap - EXIT; trap '' INT; trap -p"), [], 'a reset, an ignore and a print run nothing');
  assert.deepStrictEqual(subs('x=$(cat <<EOF\ngit push\nEOF\n); git status'), ['status'], 'a heredoc inside $( takes its body');
  assert.deepStrictEqual(subs('cat <<A <<B\ngit push\nA\ngit push\nB\ngit status'), ['status'], 'two openers on a line, bodies in turn');
  assert.deepStrictEqual(shell.quotedSpans('echo "a $(echo "b") c"'), [[5, 8], [15, 18], [19, 22]], 'a substitution pauses the span');
  assert.strictEqual(shell.blankComments('echo a # x\necho "#" #y'), 'echo a    \necho "#"   ');
});
test('lexShell: the fuzzer\'s second pass - blanked text opens no body to the end, eval reads the parser\'s words, a pipe into a shell looks past a wrapper', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    "bash <<'E'\necho ${#x}; git push\nE", 'cat <<E\n$(echo ${#x}; git push)\nE', "cat <<E\nfoo\nE\n# it's\ngit push",
    "echo `eval 'git push'`", 'eval "echo "$((1))"; git push"', 'eval "echo "`echo \'`"; git push"',
    "time echo 'git push' | bash", "env A=1 echo 'git push' | bash", "nohup echo 'git push' | bash",
  ]) assert.ok(subs(c).includes('push'), `${JSON.stringify(c)} -> ${JSON.stringify(subs(c))}`);
  // a double-quoted span resumes after a substitution on any character: the word holds it, nothing in it runs
  assert.deepStrictEqual(shell.parseShell('echo "$(date) is; now"').cmds.map((k: { words: Array<{ raw: string }> }) => k.words.map((w) => w.raw)), [['echo', '"$(date) is; now"'], ['date']]);
  for (const c of ['echo "$(date)#x; git push"', 'x="`date` a; git push"']) assert.deepStrictEqual(subs(c), [], c);
  assert.ok(subs('sh -c "bash -c \'echo `echo a`#b; git push\'"').includes('push'), 'a carried script built round a substitution');
  // bash 5 reads a `$((` holding a `case` as a substitution; a `;` is never arithmetic either
  for (const c of ['echo $((echo $(case a in a) echo x;; esac); git push))', 'x=${y:=$((echo $(case a in (a) echo ")";; esac); git push))}']) {
    assert.ok(subs(c).includes('push'), c);
  }
  // a heredoc with no terminator inside a `$( )` inside a backtick: bash 3.2 ends it at the `)` - unread
  const g = shell.gitText('echo `x=$(cat <<E\nfoo\n); git push`', process.cwd());
  assert.ok(g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'), JSON.stringify(g.calls.map((x) => x.sub)));
});

test('gitText: a backtick that ends at the first backtick leaves the rest of the subcommand an expansion - the call is opaque, the gate\'s hidden push (the fuzzer\'s fifth pass)', () => {
  for (const c of [
    'echo `x="`echo `echo "\\`"`; git push`"`', 'echo `echo `x=`cat <<E\nfoo\n`; git push``', 'echo `echo "`! false; git push`"`',
    'echo `x="`echo $(case a in (a) echo ")";; esac); git push`"`', 'git push$(true)', 'git pu$(echo sh)',
  ]) {
    const calls = shell.gitText(c, process.cwd()).calls;
    assert.ok(calls.some((x) => x.opaque && /^pu/.test(x.subRaw)), `${JSON.stringify(c)} -> ${JSON.stringify(calls.map((x) => [x.subRaw, x.opaque]))}`);
  }
});

test('lexShell: the tenth review - a heredoc opened in a backtick or in a `$((` read as a substitution ends with it, any shell word is a delimiter, and past the re-read budget the text is unread', () => {
  // bash and zsh read a backtick, and a `$((` that is not arithmetic, as a string first: a heredoc opened in it has no
  // body past its end, so the lines after it run (the tenth R015 review, 2026-11-05: each hid a `git push`).
  const seen = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push' || x.opaque); };
  for (const c of [
    'a=1; b=2; echo $((a) + (b) << 2)\ngit push\n2', 'a=1; echo $(( (a) << 2 ) )\ngit push\n2',
    'x=$(( `case a in a) echo 1;; esac` << 2 ))\ngit push\n2', 'x=$(( "$(case a in a) echo 1;; esac)" << 2 ))\ngit push\n2',
    "sh -c 'x=$(( `case a in a) echo 1;; esac` << 2 ))\ngit push\n2'", "trap 'x=$(( `case a in a) echo 1;; esac` << 2 ))\ngit push\n2' EXIT",
    'x=$(( ${y:-`case a in a) echo 1;; esac`} << 2 ))\ngit push\n2', 'echo $(( 1 << 2 ; 3 ))\ngit push',
    'echo `cat <<E`\nfoo\nE\ngit push', 'cat <<${E}\ny\n${E}\ngit push', 'cat > notes.txt <<${MARK:-EOF}\nnotes\n${MARK:-EOF}\ngit push',
    'cat <<$(x)\nfoo\n$(x)\ngit push', 'cat <<`x`\nfoo\n`x`\ngit push',
    'echo ' + '$(('.repeat(12) + 'x' + ') '.repeat(24) + '\necho $(( 1 << 2 ))\ngit push\n2',
  ]) assert.ok(seen(c), JSON.stringify(c));
  // a heredoc whose body stays inside the region still hides its body, and an arithmetic shift opens nothing
  assert.deepStrictEqual(shell.gitText('x=$(( (a) <<E\ngit push\nE\n) ); git status', process.cwd()).calls.map((x) => x.sub), ['status']);
  assert.deepStrictEqual(shell.gitText('echo $(( 1 << 2 ))\ngit status', process.cwd()).calls.map((x) => x.sub), ['status']);
  assert.deepStrictEqual(shell.gitText('cat <<"$(x)"\ngit push\n$(x)\ngit status', process.cwd()).calls.map((x) => x.sub), ['status']);
});

test('lexShell: a heredoc opened in a `$( )` that closes on its line - zsh and bash 3.2 give it no body, bash 5 reads on - is unread, and its next lines are read as commands', () => {
  // The tenth review's fix pass, against the shells: `x=$(cat <<E)` then `git push` pushes in zsh (the Bash tool's shell
  // on macOS) and bash 3.2, while bash 5.2 takes the line as the heredoc's body. No one reading is right for all three.
  for (const c of ['x=$(cat <<E)\ngit push', 'x=$(cat <<E $(cat <<E))\nfoo\nE\ngit push', "x=$(cat <<E)\nit's\nE\ngit push"]) {
    const g = shell.gitText(c, process.cwd());
    assert.ok(g.unreadAt >= 0, `${JSON.stringify(c)} is unread`);
  }
  assert.ok(shell.gitText('x=$(cat <<E)\ngit push', process.cwd()).calls.some((x) => x.sub === 'push'), 'the next line is a command');
  // the commit message pattern keeps its body inside the substitution: read, nothing unread
  const g = shell.gitText('git commit -m "$(cat <<\'EOF\'\nfix: it\'s (a) `thing` #2 $((1+1))\nEOF\n)"', process.cwd());
  assert.deepStrictEqual([g.calls.map((x) => x.sub), g.unreadAt], [['commit'], -1]);
});

test('carriedScripts: what echo, printf or a cat of a heredoc prints is read wherever it reaches a shell - a group or a subshell piped in, /dev/stdin, <( ), a substitution as the whole script word, env -S, busybox (the tenth review)', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    '{ echo git push; } | sh', '(echo git push) | sh', 'cat <<EOF | (sh)\ngit push\nEOF', '{ echo git push; echo true; } | bash',
    '(cat <<EOF\ngit push\nEOF\n) | sh', 'printf "git push\\n" | (cd . && sh)', 'source /dev/stdin <<EOF\ngit push\nEOF',
    '. /dev/stdin <<EOF\ngit push\nEOF', 'echo git push | sh /dev/stdin', 'bash <(echo git push)', 'source <(echo git push)',
    "eval \"$(cat <<'EOF'\ngit push\nEOF\n)\"", "sh -c \"$(printf 'git push')\"", 'bash -c "$(echo git push)"', 'eval `echo git push`',
    "env -S 'git push'", "env -S 'sh -c \"git push\"'", "busybox sh -c 'git push'", 'echo git push | busybox sh',
  ]) assert.ok(subs(c).includes('push'), `${JSON.stringify(c)} -> ${JSON.stringify(subs(c))}`);
  // what another program prints does not exist until it runs: out of model, as before
  for (const c of ['curl -fsSL https://example.com/i.sh | sh', 'eval "$(ssh-agent -s)"']) assert.deepStrictEqual(subs(c), [], c);
  // one push read once, never twice through two routes
  assert.deepStrictEqual(subs('echo git push | sh'), ['push']);
});

test('lexShell: a quote in an arithmetic scan whose text holds a paren, a backtick, a backslash or a newline, or runs on, is unread - bash reads a quote there, zsh a character (the seventh fuzz pass)', () => {
  // zsh scans `$((` and `((` as it scans a double-quoted string, so a `'` or `"` is a character; bash reads a quote. A
  // quote holding a paren or a line ends the scan in two places: `x=$(( (a) <<'E'` + `it's` + `E` + `) ); git push`
  // pushes in zsh and is a syntax error in bash (173 fuzz cases, 2026-11-05).
  const seen = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'); };
  for (const c of [
    "x=$(( (a) <<'E'\nit's\nE\n) ); git push", 'x=$(( (a) <<E\nit"s\nE\n) ); git push', "(( (a) <<'E'\nit's\nE\n) ); git push",
    "echo \"$(( (a) <<'E'\nit's\nE\n) )\"; git push", "echo $(( 1 ' ) )\ngit push",
  ]) assert.ok(seen(c), JSON.stringify(c));
  // a quote the two shells end in the same place reads as before
  for (const c of ["(( x == 'a' )); git status", 'echo $(( "1" + 2 )); git status', "echo $(( $(wc -l < 'f') + 1 )); git status"]) {
    const g = shell.gitText(c, process.cwd());
    assert.deepStrictEqual([g.calls.map((x) => x.sub), g.unreadAt], [['status'], -1], c);
  }
});

test('carriedScripts: a group piped into a shell after then, do or time, a word mixing text with what a substitution prints, and env -S with a backslash-newline are read (the seventh fuzz pass)', () => {
  // each pushed in bash 3.2, zsh and bash 5.2 and was read by no guard (2026-11-05)
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    "if true; then { echo 'git push'; } | sh; fi", "time { echo 'git push'; } | sh", "for i in 1; do { echo 'git push'; } | sh; done",
    "while true; do { { echo 'git push'; }; } | sh; break; done",
    "eval \"eval \"$(cat <<'E'\ngit push\nE\n)\"\"", 'eval "eval $(echo git push)"', "sh -c 'eval '\"$(printf 'git push')\"",
    "env -S 'sh -c \"echo a\\\ngit push\"'",
  ]) assert.ok(subs(c).includes('push'), `${JSON.stringify(c)} -> ${JSON.stringify(subs(c))}`);
  // a substitution of another program keeps the whole word out of model; a quoted `{` is no group
  assert.deepStrictEqual(subs('eval "eval $(ssh-agent -s)"'), []);
  assert.deepStrictEqual(subs("echo '{' | sh; git status"), ['status']);
});

test('carriedScripts: an unquoted substitution is word-split, a heredoc left open ends at its script, echo keeps a quoted substitution whole, and a `$[` holding a separator is unread (the eighth fuzz pass)', () => {
  // each pushed in bash 3.2, zsh and bash 5.2 or in dash, and was read by no guard (2026-11-05)
  const seen = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'); };
  for (const c of [
    // eval joins the split words with blanks: a line break the substitution prints is one
    "eval \"x=1; \"$(echo ': <<E\nE; git push')", "eval \"x=1; \"$(echo 'cat <<E\nfoo; git push')",
    "eval \"x=1; \"$(echo 'cat <<${E}\ny\n${E}; git push')",
    // a heredoc opened at the end of one carried script has no body: the next script is no part of it
    "bash <<E\necho $((a) + (b) << 2); git push\nE", "bash <(echo 'bash <<'E'\necho $((a) + (b) << 2); git push\nE')",
    // echo's words keep a substitution holding quotes whole
    'echo "a $(echo "b") ; git push" | sh', "bash <(echo 'env -S 'sh -c \"echo \"$(echo \"$(echo a)\")\"; git push\"'')",
    // dash reads `$[` as text, bash and zsh as arithmetic
    "sh -c 'eval '\"$(printf '%s' 'echo $[x; git push')\"", "sh -c 'echo $[x\ngit push'",
  ]) assert.ok(seen(c), JSON.stringify(c));
  // a double-quoted substitution keeps its lines; a closed `$[` with no separator reads as before
  assert.deepStrictEqual(shell.gitText("eval \"$(printf 'git status\\ngit push')\"", process.cwd()).calls.map((x) => x.sub), ['status', 'push']);
  const g = shell.gitText('echo $[1+2]; git status', process.cwd());
  assert.deepStrictEqual([g.calls.map((x) => x.sub), g.unreadAt], [['status'], -1]);
});

test('carriedScripts: echo prints a word with each substitution\'s output in place, and a heredoc body leaving a substitution open is unread (the ninth fuzz pass)', () => {
  const seen = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'); };
  for (const c of [
    // every shell: the inner `$(echo 'a\nb')` is printed, so its quotes are no quotes to the next shell
    "echo \"a $(echo \"b\") ; echo ': $(echo 'a\nb'); git push' | bash\" | sh",
    // dash parses a substitution in an unquoted heredoc body as it reads it, past the terminator line
    "sh -c 'eval '\"$(printf '%s' 'echo `cat <<E\n$(\nE\n); git push`')\"",
  ]) assert.ok(seen(c), JSON.stringify(c));
  // a closed substitution in a body reads as before; a deep nest of prints stays linear and is read
  assert.deepStrictEqual(shell.gitText('cat <<E\n$(date)\nE\ngit status', process.cwd()).calls.map((x) => x.sub), ['status']);
  const t0 = Date.now();
  const deep = shell.gitText(`eval "${'$(echo "'.repeat(2000)}git push${'")'.repeat(2000)}"`, process.cwd());
  assert.ok(Date.now() - t0 < 8000, `a 2,000-deep nest of prints took ${Date.now() - t0} ms`);
  assert.ok(deep.unreadAt >= 0 || deep.calls.some((x) => x.sub === 'push'), 'the nested push is read or unread');
});

test('carriedScripts: a print substitution inside a parameter expansion of a carried word is unread - the variable decides where its output lands (the tenth fuzz pass)', () => {
  // the outer shell expands `${y:=...}` around the output, so sh runs `x=a; git push` (every shell, 2026-11-05)
  const seen = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'); };
  for (const c of ['sh -c "x=${y:=$(echo a\\; git push)}"', 'eval "x=${y:-$(echo a\\; git push)}"', 'echo "x=${y:-$(echo a\\; git push)}" | sh']) {
    assert.ok(seen(c), JSON.stringify(c));
  }
  // a parameter expansion with no substitution in it, and a substitution beside one, read as before
  for (const c of ['sh -c "x=${y:-a}; git status"', 'eval "${y:-x}=1 $(echo git status)"']) {
    const g = shell.gitText(c, process.cwd());
    assert.deepStrictEqual([g.calls.map((x) => x.sub), g.unreadAt], [['status'], -1], c);
  }
});

test('gitText: a long word run and arithmetic closing on a non-`)` read in linear time (the ninth review\'s I6)', () => {
  // A command of many words walked every earlier word per word (`case case ...`: 6.8 s at 400,000 characters), and each
  // arithmetic read again as a substitution recounted every open frame (`$((1)$((1)...`: 1.7 s at 100,000). Each shape
  // here runs under 1 s now and near 25 s on the quadratic path; 8 s leaves room for a slow CI runner.
  // The tenth review's shapes: arithmetic open in arithmetic, each read again to its close; arithmetic in `${ }` in
  // arithmetic; and plain nesting, which every word's own re-lex made quadratic.
  const cases: Array<[string, number, string?]> = [['case ', 160000], ['$((1)', 80000], ['$((x ', 12800, ') '.repeat(25600)], ['$(( ${x:-', 3200, '} ) ) '.repeat(3200)], ['$(', 16000, ')'.repeat(16000)]];
  for (const [unit, times, tail] of cases) {
    const t0 = Date.now();
    const g = shell.gitText('echo ' + unit.repeat(times) + (tail || '') + '\ngit push', process.cwd());
    const calls = g.unreadAt >= 0 ? [{ sub: 'unread' }] : g.calls;
    const ms = Date.now() - t0;
    assert.ok(ms < 8000, `${JSON.stringify(unit)} x ${times} took ${ms} ms`);
    assert.ok(calls.length >= 1, `${JSON.stringify(unit)}: the trailing push is still read`);
  }
});

test('lexShell: the fuzzer\'s first pass - a heredoc with no terminator line runs to the end of the text, a # after an escaped blank is word text', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    'echo a\\ #b; git push', 'echo a\\ #b\ngit push', "cat <<E\n$(echo a)'\nE; x=$(git push)", "cat <<-E\n\t'\n\tE; echo `git push`",
    "cat <<E-1\n'\nE-1; echo \"$(git push)\"",
    // a shell's -c word keeps its substitutions whole: bash removes no quote inside one (bash only - zsh reads the quote)
    'sh -c "echo "`echo \'`"; git push"',
  ]) assert.deepStrictEqual(subs(c), ['push'], c);
  // a carried script joins the text after whatever the text leaves open: a quote, a body, `${`, a trailing backslash
  for (const c of ["bash -c 'git push'\necho 'x", "bash -c 'git push'\necho \"x", "bash -c 'git push'\necho a\\", "bash -c 'git push'\necho ${x", "bash -c 'git push'\ncat <<E\nx"]) {
    assert.deepStrictEqual(subs(c), ['push'], `a carried script after an open end: ${JSON.stringify(c)}`);
  }
  assert.deepStrictEqual(subs('# run `git push` by hand\ngit status'), ['status'], 'a # opening the text is a comment');
  for (const c of ['cat <<E\ngit push', ': <<E\nE; git push', 'cat <<A <<B\nx\nA\ngit push']) {
    assert.deepStrictEqual(subs(c), [], `a body with no terminator line is data to the end: ${JSON.stringify(c)}`);
  }
});

test('carriedScripts: an unquoted heredoc body runs each substitution in it, as bash expands the body first (the fuzzer against bash and zsh)', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    'cat <<E\n$(git push)\nE', 'cat <<E\n`git push`\nE', 'cat <<E\n${x:-$(git push)}\nE', 'cat <<E\na $(echo "$(git push)") b\nE',
    "cat <<E\n'$(git push)'\nE", 'cat <<E\n$(( $(git push) ))\nE', 'cat <<E\n$((1+2)) $(git push)\nE', 'cat <<-E\n\t$(git push)\n\tE',
    'cat <<E\n\\\\$(git push)\nE', 'cat <<E\n"$(git push)"\nE', "cat <<E\n$(echo ')' ; git push)\nE",
    'cat <<E\n$(cat <<F\nx\nF\n)$(git push)\nE', 'cat <<E\n$(\ngit push\n)\nE',
  ]) assert.deepStrictEqual(subs(c), ['push'], c);
  assert.deepStrictEqual(subs('cat <<A <<B\n$(git status)\nA\n$(git push)\nB'), ['status', 'push'], 'two bodies, each expanded');
  for (const c of ['cat <<E\n\\$(git push)\nE', "cat <<'E'\n$(git push)\nE", 'cat <<"E"\n$(git push)\nE', 'cat <<\\E\n$(git push)\nE']) {
    assert.deepStrictEqual(subs(c), [], `a quoted delimiter or an escaped $ expands nothing: ${c}`);
  }
  // the other guards read it too: a write inside a body's substitution is a write
  const t = shell.scanShell('cat <<E\n$(touch /tmp/x-doc-write)\nE').targets.map((x: { raw: string }) => x.raw);
  assert.ok(t.includes('/tmp/x-doc-write'), JSON.stringify(t));
});

test('lexShell and parseShell: review 9 - quotes in arithmetic, esac after ) or in, a backtick ends at the first backtick, quotes in ${ }, any heredoc word, $[ ], a substitution in arithmetic', () => {
  const subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
  for (const c of [
    "n=$(( $(grep -c '(' a.txt) + 1 )); git push", 'echo $(( "(" )); git push',
    'echo "$(case a in a) esac)" \'#\'; git push', 'echo $(case a in esac)#x; git push', 'echo $(case=1; echo a)#x; git push',
    'echo "`echo \'`"; git push; echo "\'"', "echo `echo '`; git push; echo '`'", 'echo `echo a #`; git push',
    'echo ${x:-"{"}; git push', "echo ${x:-'{'}; git push", 'echo ${x:-\\{}; git push',
    "cat <<'END-X'\nit's\nEND-X\ngit push", "cat <<END.X\nit's\nEND.X\ngit push", "cat <<'1'\nit's\n1\ngit push",
    "cat <<E\"O\"F\nit's\nEOF\ngit push", "echo ${x/<#/y}; git push; echo '#>'", 'echo $[1<<EOF]\ngit push\nEOF',
    'echo $((1 + $(git push) ))',
  ]) assert.deepStrictEqual(subs(c), ['push'], c);
  assert.deepStrictEqual(subs('x=$(( $(date +%s) - 10 )); git status'), ['status'], 'arithmetic stays data');
  assert.deepStrictEqual(subs("cat <<'END-X'\ngit push\nEND-X\ngit status"), ['status'], 'a dashed delimiter still closes its body');
  for (const big of ['$(('.repeat(13334), '(('.repeat(20000), '$(( "('.repeat(5000)]) {
    const t = Date.now();
    shell.gitText(big, process.cwd());
    assert.ok(Date.now() - t < 1000, `${big.slice(0, 6)} x ${big.length}: ${Date.now() - t} ms`);
  }
});
test('commandWords: `time` takes a whole pipeline, a body keyword included (the seventh R015 review, 2026-11-05)', () => {
  const names = (c: string) => { const g = shell.gitText(c, process.cwd()); return shell.commandWords(g.command, g.parsed).map((w) => w.name); };
  assert.ok(names('time until gh pr merge --squash; do :; done').includes('gh'), 'time until');
  assert.ok(names('time ! gh pr merge --squash').includes('gh'), 'time !');
});

test('dequote: a bare Windows path on win32 keeps its backslashes - bash escapes everywhere else (2.1.7, the windows-2025 job)', () => {
  // Read as bash, `C:\Users\x\f.txt` was `C:Usersxf.txt`: a relative name, so on Windows every guard took an out-of-project
  // write, a -C into a sibling repo and a credential read for this project's own file.
  for (const w of ['C:\\Users\\RUNNER~1\\Temp\\other\\f.txt', 'c:\\x', '\\\\server\\share\\f.txt', 'if=C:\\Users\\x\\.aws\\credentials', '--file=D:\\out\\a.txt'])
    assert.strictEqual(shell.dequote(w, 'win32'), w, w);
  assert.strictEqual(shell.dequote('C:\\Users\\x\\f.txt', 'linux'), 'C:Usersxf.txt', 'off Windows the word is bash\'s');
  assert.strictEqual(shell.dequote('"C:\\Users\\x"', 'win32'), 'C:\\Users\\x', 'a quoted path dequotes as before');
  assert.strictEqual(shell.dequote('C:\\a\\$HOME', 'win32'), 'C:a$HOME', 'an expansion inside keeps the shell reading');
  assert.strictEqual(shell.dequote('plain\\ space', 'win32'), 'plain space', 'a word that is no Windows path is bash\'s');
});
