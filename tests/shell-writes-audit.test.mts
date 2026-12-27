// shell-writes-audit.test.mts - the 2026-10 audit cases: interpreter writes, sed operands, shellVars, printedFiles, the
// --with-sensitive runner, runtimeScripts and the delete verbs.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { G, TMP, shell } from './shell-writes-fixture.mts';

// audit 2026-10-10 C13: what a shell write names, read the way the shell and the runtime run it
test('audit 2026-10-10 C13: an interpreter write through a bound name, a computed path and the shell spellings that are no path', () => {
  const targets = (c: string, cwd?: string) => shell.scanShell(c, cwd ? { cwd } : {}).targets.map((t: { raw: string; unknown?: boolean }) => (t.unknown ? '<unknown>' : t.raw));
  // python's `p = '<literal>'` then `open(p, 'w')`, node's `const f = '...'` then writeFileSync(f): the literal
  assert.deepStrictEqual(targets("python3 - <<'EOF'\np='libs/ui/src/lib/x.ts'\ns=open(p).read()\nopen(p,'w').write(s.replace('a','b'))\nEOF"), ['libs/ui/src/lib/x.ts']);
  assert.deepStrictEqual(targets("node -e \"const f='src/a.js'; require('fs').writeFileSync(f, 'x')\""), ['src/a.js']);
  assert.deepStrictEqual(targets("python3 - <<'EOF'\np='apps/a.ts'\nPath(p).write_text('x')\nEOF"), ['apps/a.ts']);
  // a path the script computes is still a write - one unknown row
  assert.deepStrictEqual(targets("python3 - <<'EOF'\nfor p in files:\n  open(p,'w').write('x')\nEOF"), ['<unknown>']);
  assert.deepStrictEqual(targets("python3 - <<'EOF'\nopen(f'{root}/a.ts','w').write('x')\nEOF"), ['<unknown>']);
  assert.ok(shell.isVar(shell.UNKNOWN_WRITE), 'the unknown row is spelled as a variable, so a guard that skips $NAME skips it');
  // a read is no write
  assert.deepStrictEqual(targets("python3 - <<'EOF'\np='a.ts'\nprint(open(p).read().count('x'))\nEOF"), []);
  // sed scripts with another delimiter and an address's text command are scripts, not paths
  assert.deepStrictEqual(targets("sed -i '' 's#a#b#g' src/a.ts"), ['src/a.ts']);
  assert.deepStrictEqual(targets("sed -i '' 's|a|b|' src/a.ts"), ['src/a.ts']);
  assert.deepStrictEqual(targets("sed -i '' '/^Build waves/a\\\n X' plan.md"), ['plan.md'], 'a\\ with the text on the next line (5e550039)');
  assert.deepStrictEqual(targets("sed -i '' '/^    \"order_not_in_process\": /a\\    \"x\": 1,' apps/consumer/public/i18n/en.json"), ['apps/consumer/public/i18n/en.json'], 'one-line a\\ (5e550042)');
  assert.deepStrictEqual(targets("sed -i '' '3i\\\nnew line' f.txt"), ['f.txt']);
  assert.deepStrictEqual(targets("sed -i '' 's/a/b/' /tmp/s.a.b.ts"), ['/tmp/s.a.b.ts'], 'a dotted file name stays a path');
  assert.deepStrictEqual(targets("sed -i '' 's/x/y/' /tmp/a"), ['/tmp/a'], 'a one-letter file stays a path');
  // chmod's mode and chown's owner are no path
  assert.deepStrictEqual(targets('chmod +x pw.sh'), ['pw.sh'], '5e550101');
  assert.deepStrictEqual(targets('chmod -R 755 dist'), ['dist']);
  assert.deepStrictEqual(targets('chmod u+x,g-w a b'), ['a', 'b']);
  assert.deepStrictEqual(targets('chmod --reference=a.sh b.sh'), ['b.sh']);
  assert.deepStrictEqual(targets('chown me:staff f'), ['f']);
  // an array assignment is no subshell running the file (5e550036)
  const dir = fs.mkdtempSync(path.join(TMP, 'arr-'));
  fs.writeFileSync(path.join(dir, 'checklist.md'), 'build > out.txt\nrm -rf /\n');
  assert.deepStrictEqual(targets('LIVE=(checklist.md); echo ok', dir), [], 'NAME=(file) is an array');
  assert.deepStrictEqual(targets('arr+=(a "b c)" d); (cd x && rm -f y)', dir), ['y'], 'a quoted ) inside it, then a real subshell');
});

// audit 2026-10-20 C31 (5e550129): a write verb inside a string literal is text the script writes, never a write it makes;
// C25 (5e550138): a `$NAME` the shell expands in a runtime's script takes the literal the same command assigned it.
test('audit 2026-10-20 C31 / C25: a write verb in a string is text; a shell-expanded $NAME in a runtime script resolves', () => {
  const targets = (c: string) => shell.scanShell(c, {}).targets.map((t: { raw: string; unknown?: boolean }) => (t.unknown ? '<unknown>' : t.raw));
  // the audited shape: python edits a scratch .mjs, the node call it inserts is a string argument
  assert.deepStrictEqual(targets("python3 - <<'EOF'\ns=open('scratch/r.mjs').read()\ns=s.replace(\"const a=1\", \"fs.mkdirSync('/work/out/dumps', {recursive:true})\")\nopen('scratch/r.mjs','w').write(s)\nEOF"), ['scratch/r.mjs']);
  assert.deepStrictEqual(targets("python3 - <<'EOF'\n\"\"\"doc: open('/a/b','w')\"\"\"\nopen('/real/x','w').write('y')\nEOF"), ['/real/x'], 'a docstring is text, the call after it is code');
  assert.deepStrictEqual(targets("python3 - <<'EOF'\nx = \"p = '/q'\"\nopen(p,'w')\nEOF"), ['<unknown>'], 'a binding inside a string binds nothing');
  // what the guard exists for still reads
  assert.deepStrictEqual(targets("python3 - <<'EOF'\nimport os\nos.makedirs('/elsewhere/out')\nEOF"), ['/elsewhere/out']);
  assert.deepStrictEqual(targets("python3 - <<'EOF'\n# don't touch\nopen('/out/x','w').write('y')\nEOF"), ['/out/x'], 'a comment apostrophe ends with its line');
  assert.deepStrictEqual(targets("node -e \"require('fs').writeFileSync('/out/y', 'x')\""), ['/out/y']);
  // C25: the shell expands $D in a double-quoted -e and an unquoted heredoc - never in a single-quoted -e or a quoted tag
  assert.deepStrictEqual(targets("D=/p/.alfred/docs/usage-report; node -e \"require('fs').writeFileSync('$D/SUMMARY.md', 'x')\""), ['/p/.alfred/docs/usage-report/SUMMARY.md']);
  assert.deepStrictEqual(targets("D=/x/y; python3 - <<EOF\nopen('${D}/a.md','w').write('x')\nEOF"), ['/x/y/a.md']);
  assert.deepStrictEqual(targets("D=/x/y; node -e 'require(\"fs\").writeFileSync(\"$D/a.md\", \"x\")'"), ['<unknown>'], 'single-quoted: $D is the script\'s own text');
  assert.deepStrictEqual(targets("D=/x/y; python3 - <<'EOF'\nopen('$D/a.md','w').write('x')\nEOF"), ['<unknown>'], 'a quoted tag hands $D over verbatim');
  assert.deepStrictEqual(targets("D=$(pwd); node -e \"require('fs').writeFileSync('$D/a.md','x')\""), ['<unknown>'], 'a computed value stays computed');
  assert.deepStrictEqual(targets("node -e \"require('fs').writeFileSync('$D/a.md','x')\"; D=/x"), ['<unknown>'], 'an assignment after the runtime is no value for it');
  // the script's own argument is its path; any other expression is computed - none registered a write before
  assert.deepStrictEqual(targets("node -e 'require(\"fs\").writeFileSync(process.argv[1], \"x\")' /out/a.txt"), ['/out/a.txt']);
  assert.deepStrictEqual(targets("python3 -c 'import sys; open(sys.argv[1], \"w\").write(\"x\")' /out/b.txt"), ['/out/b.txt']);
  assert.deepStrictEqual(targets("python3 -c 'import sys; print(open(sys.argv[1]).read())' /out/b.txt"), [], 'a read of the argument is no write');
  assert.deepStrictEqual(targets("node -e 'require(\"fs\").writeFileSync(process.argv[2], \"x\")' /out/a.txt"), ['<unknown>'], 'an argument not given is computed');
  assert.deepStrictEqual(targets("node -e 'require(\"fs\").writeFileSync(require(\"path\").join(\"/out\", \"c\"), \"x\")'"), ['<unknown>'], 'a built path is computed');
});

test('audit 2026-10-10 C13: a git tag listing reads; a new or deleted tag writes', () => {
  const writes = (c: string) => shell.scanShell(c, {}).gitWrites.length;
  for (const c of [`${G} tag --contains abc123`, `${G} tag -l 'v*'`, `${G} tag --points-at HEAD`, `${G} tag --merged main`, `${G} tag -n5`, `${G} tag`, `${G} tag --sort=-creatordate`])
    assert.equal(writes(c), 0, c);
  for (const c of [`${G} tag v1.2.3`, `${G} tag -a v1 -m x`, `${G} tag -d v1`, `${G} tag --delete v1 --contains x`]) assert.equal(writes(c), 1, c);
});

// Hooks review 2026-10-16: the in-place targets come from sed's own argument grammar, not the script's shape - 27 of 47
// cross-project blocks were a sed script read as an out-of-project path (`/a/d;/b/d`, `/x/s/a/b/`).
test('sed: the script is the first operand unless -e / -f name it, and every other operand is an in-place target', () => {
  const targets = (c: string) => shell.scanShell(c, {}).targets.map((t: { raw: string }) => t.raw);
  assert.deepStrictEqual(targets("sed -i '/a/d;/b/d' f"), ['f'], 'two commands joined by ;');
  assert.deepStrictEqual(targets(`sed -i "" -E '/x/s/a/b/' f`), ['f'], 'an address then a substitution');
  assert.deepStrictEqual(targets("sed -i '' -e '/a/d' -e '/b/d' f g"), ['f', 'g'], 'every -e value is a script, every operand a file');
  assert.deepStrictEqual(targets("sed -i -e '/a/d' f"), ['f']);
  assert.deepStrictEqual(targets("sed -ne '/a/p' -i f"), ['f'], '-e at the end of a flag cluster takes the next word');
  assert.deepStrictEqual(targets("sed -i -es/a/b/ f"), ['f'], 'an attached -e value');
  assert.deepStrictEqual(targets("sed --in-place --expression='/a/d' f"), ['f']);
  assert.deepStrictEqual(targets("sed --in-place=.bak --expression '/a/d' f"), ['f']);
  assert.deepStrictEqual(targets("sed -i -f /tmp/edits.sed f"), ['f'], 'a -f script file is read, never written');
  assert.deepStrictEqual(targets("sed -i.bak '/a/d' f"), ['f'], 'an attached suffix');
  assert.deepStrictEqual(targets("sed -i .bak '/a/d' f"), ['f'], "BSD's separate suffix");
  assert.deepStrictEqual(targets("sed -ie '/a/d' f"), ['f'], '-ie is in-place with the suffix e');
  assert.deepStrictEqual(targets("sed -Ei '' '/a/{N;d;}' f"), ['f'], 'i at the end of a cluster');
  assert.deepStrictEqual(targets("sed -I '' '/a/d' f"), ['f'], "BSD's -I");
  assert.deepStrictEqual(targets("sed -i '' -- '/a/d' -f"), ['-f'], 'after -- a dash word is an operand');
  assert.deepStrictEqual(targets("sed -i 's/a/b/' /abs/other/f.ts x"), ['/abs/other/f.ts', 'x'], 'GNU spelling: no suffix word');
  // no in-place flag: sed writes nothing, whatever its operands look like
  assert.deepStrictEqual(targets("sed -n '/a/p' /abs/other/f"), []);
  assert.deepStrictEqual(targets("sed -e 's/i/x/' f"), [], 'an i inside a script is no flag');
  assert.deepStrictEqual(targets("sed -n -e '/a/d' -- -i"), [], 'an operand spelled -i after -- is a file, not the flag');
});

// ---- audit 2026-10-30 a0: the shared contracts every shell guard reads (T1; T2 consumes them) ----------------------
test('audit 2026-10-30 a0: shellVars expands $NAME / ${NAME} / $HOME / $PWD / ~ the way the shell will at that word', () => {
  const home = path.join(TMP, 'home-a0');
  const cwd = path.join(home, 'code', 'proj');
  const at = (cmd: string, word: string, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) i = cmd.indexOf(word, i + 1); return i; };
  const ex = (cmd: string, word: string, opts = {}, n = 0) => {
    const P = shell.parseShell(cmd);
    return shell.shellVars(P, { cwd, home, ...opts }).expand(shell.dequote(word), at(cmd, word, n));
  };
  assert.strictEqual(ex('rm -rf "$HOME"', '"$HOME"'), home, '$HOME is the home directory');
  assert.strictEqual(ex('rm -rf ${HOME}/x', '${HOME}/x'), `${home}/x`, '${HOME}');
  assert.strictEqual(ex('rm -rf ~', '~'), home, 'a leading tilde');
  assert.strictEqual(ex('rm -rf ~/x', '~/x'), `${home}/x`);
  assert.strictEqual(ex('echo a~b', 'a~b'), 'a~b', 'a tilde inside a word is a name (RUNNER~1)');
  assert.strictEqual(ex('cat $PWD/.env', '$PWD/.env'), `${cwd}/.env`, '$PWD is where the shell stands');
  assert.strictEqual(ex('cat "$PWD"/.env', '"$PWD"/.env'), `${cwd}/.env`);
  assert.strictEqual(ex('cd .. && cat $PWD/x', '$PWD/x'), `${path.dirname(cwd)}/x`, 'a followed cd moves $PWD');
  assert.strictEqual(ex('cd /tmp && cd sub && echo $PWD', '$PWD'), path.resolve('/tmp/sub'));
  assert.strictEqual(ex('(cd /tmp); echo $PWD', '$PWD'), cwd, 'a subshell cd ends with it');
  assert.strictEqual(ex('H=$HOME; rm -rf "$H"', '"$H"'), home, 'an assignment followed within the command, its value expanded too');
  assert.strictEqual(ex('D=/srv/x; E=$D/y; rm -rf $E', '$E'), '/srv/x/y', 'a chain of assignments');
  assert.strictEqual(ex('rm -rf $(echo ~)', '$(echo ~)'), home, '$(echo <literal>) is its literal, tilde-expanded');
  assert.strictEqual(ex('rm -rf `echo $HOME`', '`echo $HOME`'), home);
  assert.strictEqual(ex('rm -rf "$(pwd)"', '"$(pwd)"'), cwd, '$(pwd) is $PWD');
  assert.strictEqual(ex('rm -rf "${HOME:?}"', '"${HOME:?}"'), home, 'a default / error form names the variable');
  assert.strictEqual(ex('echo $USERPROFILE/x', '$USERPROFILE/x'), `${home}/x`, 'USERPROFILE is the home directory');
  assert.strictEqual(ex('Remove-Item $env:USERPROFILE', '$env:USERPROFILE'), home, "PowerShell's $env:");
  assert.strictEqual(ex('rd /s /q %USERPROFILE%', '%USERPROFILE%'), home, "cmd's %NAME%");
  assert.strictEqual(ex('echo x > $CLAUDE_PROJECT_DIR/f', '$CLAUDE_PROJECT_DIR/f', { project: cwd }), `${cwd}/f`);
  assert.strictEqual(ex('cd /tmp && rm -rf x', 'x'), 'x', 'a plain word is itself');
  // what is never guessed: an unset name, a loop or read variable, a computed value, a name assigned AFTER the word
  assert.strictEqual(ex('rm -rf $OTHER/x', '$OTHER/x'), '$OTHER/x', 'an unset name stays');
  assert.strictEqual(ex('for H in a b; do rm -rf $H; done', '$H'), '$H', 'a loop variable stays');
  assert.strictEqual(ex('H=/x; read H; rm -rf $H', '$H'), '$H', 'a read variable stays');
  assert.strictEqual(ex('H=$(date); rm -rf $H', '$H'), '$H', 'a computed value stays');
  assert.strictEqual(ex('rm -rf $H; H=/x', '$H'), '$H', 'an assignment after the word does not reach back');
  assert.strictEqual(ex('H=/x rm -rf $H', '$H'), '$H', "a prefix assignment is the command's environment, not its arguments");
  assert.strictEqual(ex('HOME=/elsewhere; rm -rf ~', '~'), '/elsewhere', 'a reassigned HOME moves the tilde');
  assert.strictEqual(ex('cd $UNSET && cat $PWD/x', '$PWD/x'), '$PWD/x', 'a cd that cannot be followed leaves $PWD unknown');
  assert.strictEqual(ex('cd ~/code && echo $PWD', '$PWD'), path.join(home, 'code'), 'a cd target is expanded too - a resolved anchor, native separators');
  const v = shell.shellVars(shell.parseShell('cd .. && x'), { cwd, home });
  assert.strictEqual(v.pwdAt(9), path.dirname(cwd), 'pwdAt is exported for a caller resolving a relative path');
});

test('audit 2026-10-30 a0: printedFiles - the ONE whole-file print verb table (HK-06, HK-19)', () => {
  const pf = (cmd: string) => { const [verb = '', ...argv] = cmd.split(' '); const r = shell.printedFiles(verb, argv); return r && (r.bounded ? ['bounded', ...r.files] : r.files); };
  for (const v of ['cat', 'tac', 'nl', 'rev', 'shuf', 'vis', 'sort', 'uniq', 'od', 'xxd', 'hexdump', 'base64', 'strings', 'paste', 'fold', 'fmt',
    'expand', 'unexpand', 'pr', 'column', 'zcat', 'gzcat', 'bzcat', 'xzcat', 'zstdcat'])
    assert.deepStrictEqual(pf(`${v} .env`), ['.env'], `${v} prints its operand whole`);
  assert.deepStrictEqual(pf('shuf -n 3 big.ts'), ['bounded', 'big.ts'], 'shuf -n is bounded');
  assert.strictEqual(pf('shuf -e a b'), null, 'shuf -e echoes its arguments, no file');
  assert.strictEqual(pf('shuf -i 1-9'), null, 'shuf -i is a range, no file');
  assert.deepStrictEqual(pf('join -t= -v1 .env /dev/null'), ['.env', '/dev/null'], 'join prints its files');
  assert.deepStrictEqual(pf('join -1 2 -2 1 a b'), ['a', 'b'], "join's -1 / -2 take a field");
  assert.deepStrictEqual(pf('vis -F 80 .env'), ['.env'], "vis's -F takes a width");
  assert.deepStrictEqual(pf('gzip -c .env'), ['.env'], 'gzip -c prints the file (compressed) to stdout');
  assert.deepStrictEqual(pf('gzip -dc f.gz'), ['f.gz'], 'a cluster holding c');
  assert.deepStrictEqual(pf('gunzip --stdout f.gz'), ['f.gz']);
  assert.deepStrictEqual(pf('xz -c f'), ['f']);
  assert.deepStrictEqual(pf('bzip2 -kc f'), ['f']);
  assert.strictEqual(pf('gzip .env'), null, 'gzip without -c writes a file, prints nothing');
  assert.deepStrictEqual(pf('sort -k 2 -o out.txt a'), ['a'], "sort's -k and -o take a value");
  assert.deepStrictEqual(pf('cat -- -x'), ['-x'], 'after -- a dash word is a file');
  assert.deepStrictEqual(pf('cat - f'), ['f'], 'stdin is no file');
  assert.strictEqual(pf('grep x f'), null, 'grep is no whole-file print');
  assert.ok(Object.isFrozen(shell.PRINT_VERBS), 'the table is frozen: one home, read-only for every guard');
});

test('audit 2026-10-30 HK-01: the --with-sensitive runner is a carrier - its line is shell text like sh -c', () => {
  const g = '/x/stack/hooks/guard-secret-value.js';
  const texts = (c: string) => shell.carriedScripts(c).filter((s) => s.runner).map((s) => s.text);
  assert.deepStrictEqual(texts(`node "${g}" --with-sensitive -- "rm -rf ~"`), ['rm -rf ~'], 'one word after -- is the line');
  assert.deepStrictEqual(texts(`node ${g} --with-sensitive -- 'cat .env'`), ['cat .env']);
  assert.deepStrictEqual(texts(`node ${g} --with-sensitive -- rm -rf "a b"`), ["rm -rf 'a b'"], 'several words are one argv line, quoted');
  assert.deepStrictEqual(texts(`node ${g} --with-sensitive "git push -f"`), ['git push -f'], 'no -- before the line');
  assert.deepStrictEqual(texts(`/usr/local/bin/node --no-warnings ${g} --with-sensitive -- x`), ['x'], 'node by path, its own options first');
  assert.deepStrictEqual(texts(`env A=1 nodejs ${g} --with-sensitive -- y`), ['y'], 'past a wrapper');
  assert.deepStrictEqual(texts(`node ${g} --presence .env KEY`), [], 'the presence view carries nothing');
  assert.deepStrictEqual(texts(`node ${g} --with-sensitive --`), [], 'an empty runner carries nothing');
  // final review FB: the script word before the flag is never matched by name - `node "$G"` and `--disable-warning X <G>`
  // passed a basename test - so another script given the flag is judged too (a false block, never a line run unread)
  assert.deepStrictEqual(texts(`node other.js --with-sensitive -- "rm -rf ~"`), ['rm -rf ~'], 'any script given the flag is judged as the runner');
  assert.deepStrictEqual(texts(`echo node ${g} --with-sensitive -- "rm -rf ~"`), [], 'a printed runner runs nothing');
  // the shared readers see the line
  assert.match(shell.gitText(`node ${g} --with-sensitive -- "git push --force origin main"`, TMP).command, /git push --force origin main/);
  assert.deepStrictEqual(shell.scanShell(`node ${g} --with-sensitive -- "echo x > /elsewhere/f"`, {}).targets.map((t: { raw: string }) => t.raw), ['/elsewhere/f']);
  assert.deepStrictEqual(shell.sensitiveRuns(`bash -c 'node ${g} --with-sensitive -- "cat .env"'`).map((s) => s.text), ['cat .env'], 'nested in a carried script');
});

// Audit 2026-12-25 B6-12: `truncate -s 0 f` named `0` as a file it writes, and `mkdir -m 700 d` named `700`.
test('the value of an option is no file a filesystem verb changes', () => {
  const targets = (c: string) => shell.scanShell(c).targets.map((t) => t.raw);
  assert.deepStrictEqual(targets('truncate -s 0 ../sib/f'), ['../sib/f']);
  assert.deepStrictEqual(targets('truncate --size 0 f g'), ['f', 'g']);
  assert.deepStrictEqual(targets('mkdir -p -m 700 d'), ['d']);
  assert.deepStrictEqual(targets('mkdir --mode 700 d'), ['d']);
  assert.deepStrictEqual(targets('touch -r /etc/hosts f'), ['f'], 'a file read for its time is not written');
  assert.deepStrictEqual(targets('touch -t 202601010000 f'), ['f']);
  assert.deepStrictEqual(targets('shred -n 3 f'), ['f']);
  assert.deepStrictEqual(targets('touch -a f'), ['f']);
  for (const c of ['touch -- -d ../sib/f', 'mkdir -- -m ../sib/f', 'truncate -s 0 -- -r ../sib/f', 'touch -d now -- ../sib/f']) assert.deepStrictEqual(targets(c), ['../sib/f'], `${c}: past -- no word is an option`);
  assert.deepStrictEqual(targets('mkdir -p a b'), ['a', 'b']);
  // past the first operand a BSD tool reads no option, so each word is a file
  for (const c of ['truncate -s 0 b.txt -s ../sib/f', 'touch b.txt -d ../sib/f', 'mkdir d -m ../sib/f', 'touch - -d ../sib/f', "truncate -s 0 '' -s ../sib/f"]) assert.ok(targets(c).includes('../sib/f'), c);
});
// The 2026-10-30 gate's Windows leg: bash keeps a backslash inside double quotes unless it escapes `$`, a backtick, `"`,
// `\` or a newline, so `pwsh -Command "[IO.File]::WriteAllText('C:\x\sib\f.txt', 'x')"` hands PowerShell the path as
// written. The script reader dropped every backslash there and read a relative name inside the project (HK-14 passed).
test('runtimeScripts: a double-quoted script keeps each backslash bash keeps, and loses each one bash undoes', () => {
  const [ps] = shell.runtimeScripts(`pwsh -Command "[IO.File]::WriteAllText('C:\\a\\sib\\f.txt', 'x')"`);
  assert.strictEqual(ps?.body, "[IO.File]::WriteAllText('C:\\a\\sib\\f.txt', 'x')", 'a backslash before a plain letter stays');
  const [js] = shell.runtimeScripts('node -e "console.log(\\"a\\\\b\\$c\\")"');
  assert.strictEqual(js?.body, 'console.log("a\\b$c")', 'an escaped quote, backslash and dollar are undone');
});

// Audit 2026-12-25 B6-4: the reader knew nine switches after a destination, so an rsync that ends in `--delete` named no target
// and one that ends in `--exclude x` named x - a write into another project passed with no ask.
test('a copy names its destination whatever options stand after it', () => {
  const targets = (c: string) => shell.scanShell(c).targets.map((t) => t.raw);
  for (const c of ['rsync -a src/ ../sib/dst --delete', 'rsync -a src/ ../sib/dst -z', 'rsync -a src/ ../sib/dst --exclude node_modules',
    'cp -R a ../sib/dst --preserve=mode', 'install a ../sib/dst -m 755'])
    assert.ok(targets(c).includes('../sib/dst'), c);
  assert.deepStrictEqual(targets('rsync -a --delete src/ ../sib/dst'), ['../sib/dst'], 'the options in front read as before');
  assert.deepStrictEqual(targets('mv a ../sib/dst -v'), ['../sib/dst', 'a']);
  assert.deepStrictEqual(targets('cp -t ../sib/dst a'), ['a', '../sib/dst'], 'a folder -t names is a target once');
});
// Audit 2026-12-25 B6-14: `git branch --delete x` read as a listing, where `-d` read as the write it is.
test('gitMutates: a branch deleted, moved, copied or forced is a write however the flag is spelled', () => {
  for (const argv of [['-d', 'x'], ['-D', 'x'], ['-m', 'y'], ['-M', 'y'], ['-rd', 'origin/x'], ['--delete', 'x'], ['--move', 'x', 'y'], ['-C', 'x', 'y'], ['-f', 'x', 'main'], ['--force', 'x', 'main'], ['-q', '-D', 'x']])
    assert.strictEqual(shell.gitMutates('branch', argv), true, argv.join(' '));
  for (const argv of [[], ['-a'], ['-r'], ['-vv'], ['-avv'], ['--list', 'feat/*'], ['--merged', 'main'], ['--show-current'], ['--format=%(refname)'], ['--contains', 'abc1234']])
    assert.strictEqual(shell.gitMutates('branch', argv), false, argv.join(' '));
});
// E1-2c (inventory A): unlink, shred, trash and trash-put remove files like rm, so each operand is a write target;
// shred's -n / -s values are counts, never paths.
test('E1-2c: unlink, shred and trash name their operands as writes', () => {
  const targets = (c: string) => shell.scanShell(c, {}).targets.map((t: { raw: string }) => t.raw);
  for (const cmd of ['unlink a/f', 'shred -u a/f', 'trash a/f', 'trash-put a/f'])
    assert.deepStrictEqual(targets(cmd), ['a/f'], cmd);
  assert.deepStrictEqual(targets('shred -n 3 -u a/f'), ['a/f'], "shred's -n value is no path");
  assert.deepStrictEqual(targets('shred --iterations 3 -s 1K a/f'), ['a/f'], "shred's --iterations and -s values are no paths");
});
