// shell-writes-carried.test.mts - carriedScripts: prints joined as a stream, piped groups, printf and echo escapes, zsh forms,
// variables and the scan budget.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TMP, shell } from './shell-writes-fixture.mts';

// The eleventh review of the one-shell reader (2026-11-05) and the probes beside it: each shape below runs the push (or
// the rm) in bash 3.2, zsh and dash, and was read as running nothing.
const r11Subs = (c: string) => shell.gitText(c, process.cwd()).calls.map((x): string | null => x.sub);
const r11Carried = (c: string) => shell.carriedScripts(c).map((s) => s.text);
const r11Read = (c: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'); };

// A workspace list read in part is unread: the call stays unread, and asks, as it did before a pattern read the list.
test('carriedScripts: a workspace list that is read only in part leaves the filter unread', () => {
  const member = (name: string) => JSON.stringify({ name, scripts: { build: `echo ${name}`, clean: `echo clean ${name}` } });
  const read = (command: string, extra: Record<string, string>) => {
    const dir = fs.mkdtempSync(path.join(TMP, 'pkg-list-'));
    const files = { 'package.json': JSON.stringify({ workspaces: ['other/*'] }), 'packages/a/package.json': member('a'), 'other/o/package.json': member('o'), ...extra };
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
    const run = shell.newRun();
    const texts = shell.carriedScripts(command, { cwd: dir, files: true, run }).map((s) => s.text);
    return { texts, unread: run.unread.length };
  };
  const yaml = (text: string) => ({ 'pnpm-workspace.yaml': text });
  // comments and blank lines are skipped, and pnpm's own file comes before a `workspaces` key
  assert.deepStrictEqual(read("pnpm --filter 'a...' run clean", yaml("# top\npackages: # the list\n  # one\n\n  - 'packages/*' # all\n  - \"!**/test\"\ncatalog:\n  x: 1\n")), { texts: ['echo clean a'], unread: 0 });
  for (const text of ['packages: [packages/*]\n', 'packages:\n  - packages/*\n  more\n', 'packages:\n  - *shared\n', "packages:\n  - 'packages/*'\n  - 'apps/*'\n"])
    assert.strictEqual(read("pnpm --filter 'a...' run clean", yaml(text)).unread, 1, JSON.stringify(text));
  const deep = { ...yaml("packages:\n  - 'packages/**'\n"), 'packages/group/b/package.json': member('b') };
  assert.strictEqual(read("pnpm --filter 'a...' run clean", deep).unread, 1, 'a package below the walk');
  // pnpm's pattern of script names, behind a pattern filter
  assert.strictEqual(read("pnpm --filter 'a...' run '/^build/'", {}).unread, 1);
});

// A call the released reader passed stays passed, however little of its list is read: a plain name that is found, `-r`, an
// unfiltered `/regex/` and a spelling no script was read from. The old hole with it: `pnpm -r run clean` on such a list.
test('carriedScripts: an everyday call on a list read in part is not left unread', () => {
  const pkg = JSON.stringify({ name: 'web', scripts: { build: 'echo build', test: 'echo test' } });
  const lists: Record<string, string> = { deep: "packages:\n  - 'packages/**'\n", 'an empty apps/*': "packages:\n  - 'packages/*'\n  - 'apps/*'\n", flow: "packages: ['packages/*']\n" };
  for (const [name, text] of Object.entries(lists)) {
    const dir = fs.mkdtempSync(path.join(TMP, 'pkg-everyday-'));
    const files = { 'package.json': JSON.stringify({ name: 'root', scripts: { build: 'echo root' } }), 'pnpm-workspace.yaml': text, 'packages/web/package.json': pkg, 'packages/web/src/lib/x.js': 'x' };
    for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
    fs.mkdirSync(path.join(dir, 'apps'));
    const unread = (command: string) => { const run = shell.newRun(); shell.carriedScripts(command, { cwd: dir, files: true, run }); return run.unread.length; };
    for (const command of ['pnpm --filter web build', 'pnpm -r build', 'pnpm -r test', 'pnpm -r run clean', "pnpm --filter 'web...' build", "bun run --filter 'web*' build", "pnpm run '/regex/'"])
      assert.strictEqual(unread(command), 0, `${name}: ${command}`);
    // the released reader did not find `web` in a flow list, and neither does this one
    assert.strictEqual(unread('pnpm --filter web test'), name === 'flow' ? 1 : 0, `${name}: pnpm --filter web test`);
  }
});

// `pnpm -r` runs the script in every package pnpm reads, so a flow list and a `**` of any depth are read for it too:
// a member's destructive `clean` passed unjudged. Nothing new is left unread, so `-r build` and `-r test` pass as before.
test('carriedScripts: pnpm -r reads each member of a flow list and of a deep **', () => {
  const member = JSON.stringify({ name: 'web', scripts: { clean: 'echo member' } });
  for (const [name, text] of Object.entries({ flow: "packages: ['packages/*']\n", deeper: "packages:\n  - '**'\n" })) {
    const dir = fs.mkdtempSync(path.join(TMP, 'pkg-every-'));
    const files = { 'package.json': JSON.stringify({ name: 'root' }), 'pnpm-workspace.yaml': text, 'packages/web/package.json': member, 'packages/web/src/lib/deep/x.js': 'x', 'node_modules/dep/package.json': member.replace('member', 'dep') };
    for (const [rel, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); }
    const run = shell.newRun();
    assert.deepStrictEqual(shell.carriedScripts('pnpm -r run clean', { cwd: dir, files: true, run }).map((s) => s.text), ['echo member'], name);
    for (const command of ['pnpm -r build', 'pnpm -r test']) shell.carriedScripts(command, { cwd: dir, files: true, run });
    assert.deepStrictEqual(run.unread, [], name);
  }
});

test('carriedScripts: pnpm -r reads a list with comments, and judges what exec runs', () => {
  const member = JSON.stringify({ name: 'web', scripts: { clean: 'echo member' } });
  const lists = ["packages:\n  # the apps\n  - 'packages/*'\n", "packages:\n\n  - 'packages/*'\n", "packages:\n  - 'packages/*' # the apps\n", "packages:\n  - 'tools'\n  # more\n  - 'packages/*'\n"];
  for (const text of lists) {
    const dir = fs.mkdtempSync(path.join(TMP, 'pkg-noted-'));
    for (const [rel, body] of Object.entries({ 'package.json': JSON.stringify({ name: 'root' }), 'pnpm-workspace.yaml': text, 'packages/web/package.json': member })) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    }
    const texts = (command: string) => shell.carriedScripts(command, { cwd: dir, files: true, run: shell.newRun() }).map((s) => s.text);
    assert.deepStrictEqual(texts('pnpm -r run clean'), ['echo member'], text);
    assert.deepStrictEqual(texts('pnpm -r exec git reset --hard'), ["'git' 'reset' '--hard'"]);
    assert.deepStrictEqual(texts('pnpm --recursive exec --parallel -- eslint .'), ["'eslint' '.'"]);
    assert.deepStrictEqual(texts("pnpm -r exec -c 'git reset --hard'"), ['git reset --hard']);
    assert.deepStrictEqual(texts('pnpm -r exec'), []);
    assert.deepStrictEqual(texts('pnpm exec -r git reset --hard'), ["'git' 'reset' '--hard'"]);
    assert.deepStrictEqual(texts('pnpm --filter web exec git reset --hard'), ["'git' 'reset' '--hard'"]);
  }
});

// The `**` walk listed every file to learn it was no folder: 1,500 folders of 12 files took 5.5 s.
test('carriedScripts: the ** walk reads each folder once, and no file', (t) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'pkg-walk-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'root' }));
  fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), "packages:\n  - '**'\n  - 'packages/**'\n");
  for (let i = 0; i < 20; i++) {
    const folder = path.join(dir, 'packages', `p${i}`);
    fs.mkdirSync(folder, { recursive: true });
    for (let f = 0; f < 10; f++) fs.writeFileSync(path.join(folder, `f${f}.js`), 'x');
  }
  fs.writeFileSync(path.join(dir, 'packages', 'p7', 'package.json'), JSON.stringify({ name: 'p7', scripts: { clean: 'echo member' } }));
  fs.symlinkSync(path.join(dir, 'packages', 'p7'), path.join(dir, 'linked'), 'junction');
  const read = t.mock.method(fs, 'readdirSync');
  const texts = shell.carriedScripts('pnpm -r run clean', { cwd: dir, files: true, run: shell.newRun() }).map((s) => s.text);
  assert.deepStrictEqual(texts, ['echo member', 'echo member'], 'the member and the link to it');
  assert.ok(read.mock.callCount() <= 30, `${read.mock.callCount()} reads`);
});

// Audit 2026-12-25 B6-6: the packages a pnpm pattern can name are read, and so is a call from inside one of them.
test('carriedScripts: a workspace pattern reads the script of each package there is', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'pkg-pattern-'));
  fs.mkdirSync(path.join(dir, 'packages', 'a'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ workspaces: ['packages/*'], scripts: { build: 'echo root' } }));
  fs.writeFileSync(path.join(dir, 'packages', 'a', 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'echo a' } }));
  // a pnpm pattern picks among the packages there are: each one's script is read, and the call is not left unread as a workspace
  // the reader could not resolve - the commit guard refused `pnpm --filter 'a...' run lint` as a push
  const run = shell.newRun();
  for (const c of ["pnpm --filter 'a...' build", "pnpm --filter './packages/*' run build", "pnpm --filter '[origin/main]' run build"])
    assert.deepStrictEqual(shell.carriedScripts(c, { cwd: dir, files: true, run }).map((s) => s.text), ['echo root', 'echo a'], c);
  assert.deepStrictEqual(shell.carriedScripts('pnpm --filter a run build', { cwd: path.join(dir, 'packages', 'a'), files: true, run }).map((s) => s.text), ['echo a'], 'from inside a package');
  assert.deepStrictEqual(shell.carriedScripts('npm run -w a -w . build', { cwd: dir, files: true, run }).map((s) => s.text), ['echo a', 'echo root'], 'each workspace named');
  assert.deepStrictEqual(run.unread, []);
  const alone = fs.mkdtempSync(path.join(TMP, 'pkg-alone-'));
  fs.writeFileSync(path.join(alone, 'package.json'), JSON.stringify({ scripts: { build: 'echo root' } }));
  const lost = shell.carriedScripts("pnpm --filter 'a...' run lint", { cwd: alone, files: true, run: shell.newRun() });
  assert.strictEqual(lost.unread?.length, 1, 'a pattern where no workspace was found stays unread');
});

test('carriedScripts: a print counts at its own substitution\'s level only - a nested one is already in place (review 11, 1)', () => {
  // the inner echo's `"` was read as a quote opening over the push; nesting doubled the text at each level
  assert.deepStrictEqual(r11Subs(`eval "$(echo "x=1 # $(echo '"') " ; echo "git push")"`), ['push']);
  assert.deepStrictEqual(r11Subs('eval "$(echo "$(echo "git push")")"'), ['push']);
  let five = 'git push';
  for (let i = 0; i < 5; i++) five = `$(echo "${five}")`;
  assert.deepStrictEqual(r11Subs(`eval "${five}"`), ['push']);
  // a subshell inside the substitution prints to its output
  assert.deepStrictEqual(r11Subs('eval "$( (echo git push) )"'), ['push']);
});

test('carriedScripts: prints into one stream join as the shell joins them - echo ends its line, printf adds nothing (review 11, 2)', () => {
  for (const c of ["{ printf 'git '; echo push; } | sh", "eval \"$(printf git; printf ' push')\"", "( printf 'git '; printf 'push\\n' ) | bash", "{ echo -n 'git '; echo push; } | sh"])
    assert.deepStrictEqual(r11Subs(c), ['push'], c);
  assert.deepStrictEqual(r11Subs('{ echo git status; echo git push; } | sh'), ['status', 'push'], 'each echo still ends its line');
  assert.ok(r11Carried("{ printf 'rm -rf '; echo '~'; } | sh").some((t) => /^rm -rf ~$/m.test(t)), 'the rm the stream spells is carried');
});

test('carriedScripts: a group, loop, if or case piped to a shell is read whole, a redirect after it too (review 11, 3)', () => {
  for (const c of ['{ echo git push; } 2>/dev/null | sh', 'for r in origin; do echo "git push $r"; done | sh', 'if true; then echo git push; fi | sh',
    'case x in x) echo git push;; esac | sh', '( echo git push ) 2>/dev/null | sh', 'while false; do :; done; { if true; then echo git push; fi; } | bash',
    'for a in 1; do for b in 2; do echo git push; done; done | sh']) assert.deepStrictEqual(r11Subs(c), ['push'], c);
  assert.ok(r11Carried("{ echo 'rm -rf ~'; } 2>/dev/null | sh").some((t) => /^rm -rf ~$/m.test(t)));
  assert.ok(r11Carried('for d in ~; do echo "rm -rf $d"; done | sh').some((t) => /^rm -rf /m.test(t)));
  // what the condition runs is no print into the pipe
  assert.deepStrictEqual(r11Subs('if git diff --quiet; then echo ok; fi | sh'), ['diff']);
});

test('carriedScripts: a here-string or an unquoted heredoc body fed to a shell runs with each print in place (review 11, 4)', () => {
  for (const c of ['bash <<<"$(echo git push)"', 'sh <<< $(echo git push)', 'cat <<< "$(printf \'git push\')" | sh', 'sh <<E\n$(echo git push)\nE', 'bash <<E\n`echo git push`\nE'])
    assert.deepStrictEqual(r11Subs(c), ['push'], JSON.stringify(c));
  assert.ok(r11Carried('bash <<<"$(echo rm -rf \'~\')"').some((t) => /^rm -rf ~$/m.test(t)));
});

test('carriedScripts: printf and echo escapes, precision and width are read; a spec the reader does not model is unread (review 11, 5)', () => {
  for (const c of ["printf 'git\\x20push\\n' | sh", "printf '\\147it push\\n' | sh", "printf '%.3s push\\n' gitx | sh", "echo -e '\\x67it push' | sh",
    "eval \"$(printf 'git\\x20push')\"", "printf '%b' 'git\\x20push' | sh", "printf '%5s push\\n' git | sh", "printf '%-4spush\\n' git | sh",
    "printf '%c%s\\n' gx 'it push' | sh", "printf 'git \\u0070ush\\n' | sh"])
    assert.deepStrictEqual(r11Subs(c), ['push'], c);
  // echo's \c ends zsh's line; bash prints it, and the shell it feeds reads `push\c` as `pushc` (the twelfth gate)
  assert.deepStrictEqual(r11Subs("echo 'git push\\c; ignored' | sh").sort(), ['push', 'pushc']);
  assert.ok(r11Carried("printf 'rm -rf \\176\\n' | sh").some((t) => /^rm -rf ~$/m.test(t)));
  for (const c of ["printf '%*s' 3 'git push' | sh", "printf '%j' 'git push' | sh", "printf '%f git push' 1 | sh"]) assert.ok(r11Read(c), c);
  // %q quotes its argument so the shell reads it back as one word
  assert.deepStrictEqual(r11Subs("printf '%q' 'git push' | sh"), []);
  assert.deepStrictEqual(r11Subs("printf '%q %q\\n' git push | sh"), ['push']);
  // \c ends the output: nothing after it runs
  assert.deepStrictEqual(r11Subs("printf '%b' 'git status\\cgit push' | sh"), ['status']);
});

test('gitText: piped groups, subshells, stdin files and process substitutions read in linear time at 800,000 characters (review 11, 6)', () => {
  // Each print, group and stdin file was matched by a walk over every earlier command: near 10 s at 400,000 characters,
  // four times that at 800,000. Linear, each shape here runs well under 1 s; 8 s leaves room for a slow CI runner.
  for (const unit of ['{ echo a; } | sh; ', '( echo a ) | sh; ', 'echo a | sh /dev/stdin; ', 'source <(echo a); ', 'for i in 1; do echo a; done | sh; ']) {
    const text = unit.repeat(Math.ceil(800000 / unit.length)) + '\ngit push';
    const t0 = Date.now();
    const g = shell.gitText(text, process.cwd());
    const ms = Date.now() - t0;
    assert.ok(ms < 8000, `${JSON.stringify(unit)} took ${ms} ms`);
    assert.ok(g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'), `${JSON.stringify(unit)}: the trailing push is read or unread`);
  }
});

test('carriedScripts: zsh glob qualifiers and the (e) flag run code - their text is carried (review 11, 7)', () => {
  for (const c of ["echo *(e:'git push':)", 'ls *(.e:"git push":)', "print -l *(oe:'git push':)", "a='$(git push)'; echo ${(e)a}"]) assert.ok(r11Read(c), c);
  assert.ok(r11Carried("echo *(e:'rm -rf ~':)").some((t) => /^rm -rf ~$/m.test(t)));
  assert.ok(r11Carried('echo *(+myfn)').some((t) => /^myfn\b/m.test(t)), 'a + qualifier runs the named function');
  // arrays, functions, substitutions and a plain qualifier are no code
  for (const c of ['a=(x y); git status', 'f() { git status; }', 'echo $(git status)', 'ls *(.) && git status', 'diff <(git status) x'])
    assert.deepStrictEqual(r11Carried(c).filter((t) => /git status/.test(t) && !/^git status$/m.test(t)), [], c);
});

test('carriedScripts: an unquoted substitution or variable as the command name runs its words - the shell splits them (new, 2026-11-05)', () => {
  for (const c of ['$(echo git push)', '`echo git push`', 'FOO=1 $(echo git) push', 'x="git push"; $x', 'sh <<\'E\'\n$(echo git push)\nE'])
    assert.deepStrictEqual(r11Subs(c), ['push'], JSON.stringify(c));
  // quoted, the output is one word - a command named `git push`, which no shell finds
  assert.deepStrictEqual(r11Subs('"$(echo git push)"'), []);
  // another program's output is not modelled, and stays as it was read
  assert.deepStrictEqual(r11Subs('"$(git rev-parse --show-toplevel)/x.sh"'), ['rev-parse']);
  // the words split out of an expansion are literal: a `;` is text, a `~` names no home, a quote inside the substitution
  // quotes nothing outside it - and a `/` in the value still names the root
  for (const c of ['x="git status; git push"; $x', '$(echo git status\\; git push)']) assert.ok(!r11Subs(c).includes('push'), c);
  assert.deepStrictEqual(r11Carried("$(echo rm -rf '~')").filter((t) => /^rm -rf ~$/m.test(t)), [], 'a ~ from an expansion is a file named ~');
  assert.ok(r11Carried("$(echo rm -rf '~')").some((t) => /^rm -rf '~'$/m.test(t)), 'the inner quotes leave the outer word unquoted');
  assert.ok(r11Carried('x="rm -rf /"; $x').some((t) => /^rm -rf \/$/m.test(t)), 'a command in a variable is carried whole');
  assert.ok(r11Carried('x="rm -rf *"; $x').some((t) => /^rm -rf \*$/m.test(t)), 'a glob in a split word still expands');
});

// The twelfth review (2026-11-05): each shape below runs the push (or the rm) in bash, zsh and sh, and was read as running
// nothing - or the reader ran past its time budget.
const r12Dir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-')); fs.writeFileSync(path.join(d, 'pushword'), 'push\n'); return d; };

test('carriedScripts: a print whose stdout goes elsewhere joins no stream, and a cat file joins it in order (review 12, 1)', () => {
  for (const c of ["{ printf 'git '; printf status >/dev/null; echo push; } | sh", "eval \"$(printf 'git '; printf status >/dev/null; echo push)\"",
    "{ printf 'git '; echo x >&2; echo push; } 2>/dev/null | sh", "{ printf 'git '; echo x 1>out.txt; echo push; } | sh", "{ printf 'git '; echo push 2>/dev/null; } | sh"])
    assert.ok(r11Subs(c).includes('push'), c); // the second reading takes the redirected print in too (zsh's multios, review 13)
  assert.ok(r11Carried("{ printf 'rm -rf '; echo x >/dev/null; echo / ; } | sh").some((t) => /^rm -rf \/$/m.test(t)));
  const d = r12Dir();
  try {
    assert.deepStrictEqual(shell.gitText("{ printf 'git '; cat pushword; } | sh", d).calls.map((x) => x.sub), ['push']);
    assert.deepStrictEqual(shell.gitText('cat pushword | sh', d).calls, [], '`push` names no git');
    assert.deepStrictEqual(shell.carriedScripts('cat pushword | sh', { cwd: d }).map((x) => x.text), ['push\n'], 'a file alone is still read');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('carriedScripts: printf stops at \\c in its format, as zsh does (review 12, 2)', () => {
  assert.ok(r11Carried("printf 'git push --force origin main\\c --dry-run\\n' | sh").some((t) => /^git push --force origin main$/m.test(t)));
});

test('carriedScripts: a variable in a here-string or unquoted heredoc fed to a shell is its bound literal (review 12, 3)', () => {
  for (const c of ['x="git push --force origin main"; sh <<<"$x"', 'x="git push"; sh <<E\n$x\nE', 'x="git push"; bash <<< $x', 'x=push; sh <<E\ngit ${x}\nE'])
    assert.ok(r11Subs(c).includes('push'), JSON.stringify(c));
  assert.ok(r11Carried('x="rm -rf /"; sh <<<"$x"').some((t) => /^rm -rf \/$/m.test(t)));
  // quoted, the text is the variable's name: the child shell has no such variable
  for (const c of ["x='git push'; sh <<<'$x'", 'x="git push"; sh <<\'E\'\n$x\nE']) assert.ok(!r11Subs(c).includes('push'), JSON.stringify(c));
});

test('carriedScripts: a command word built from an array, the positional words, a default, zsh ${=x}, IFS or several variables runs its words (review 12, 4)', () => {
  for (const c of ['cmd=(git push --force origin main); "${cmd[@]}"', 'set -- git push; "$@"', 'x=$(echo git push); $x', '${x:-git push}',
    'x="git push"; ${=x}', 'IFS=,; x="git,push"; $x', "x=git; y=' push'; $x$y", "$(echo git push)''", "''$(echo git push)", 'x="git push"; "${x}" 2>/dev/null; $x'])
    assert.ok(r11Read(c), JSON.stringify(c));
  assert.ok(r11Carried('cmd=(rm -rf /); "${cmd[@]}"').some((t) => /^rm -rf \/$/m.test(t)));
  // quoted whole, one word; an expansion with nothing bound and no git about it reads as before
  for (const c of ['"$(echo git push)"', 'x="git push"; "$x"', '"${cmd[@]}"', '"$EDITOR" notes.md', '$(which node) x.js', 'set -- a b; "$@"']) {
    const g = shell.gitText(c, process.cwd());
    assert.deepStrictEqual([g.calls.filter((x) => x.sub === 'push'), g.unreadAt], [[], -1], JSON.stringify(c));
  }
  assert.deepStrictEqual(r11Subs('"$(git rev-parse --show-toplevel)/x.sh"'), ['rev-parse']);
  assert.deepStrictEqual(r11Subs('x="git status"; $x'), ['status']);
});

test('carriedScripts: an unmodelled printf conversion is unread whatever the text names (review 12, 8)', () => {
  for (const c of ["printf '%*s\\147it push\\n' 0 '' | sh", "printf '%.0f;\\147it push\\n' 1 | sh"]) assert.ok(r11Read(c), c);
});

test('gitText: zsh flags, qualifier nests, long heredoc lines, blank runs and printf cycles read in linear time (review 12, 5 6 7 10)', () => {
  const cases = [
    ['${( x 400K', '${('.repeat(133334)],
    ['a( nest 200K', 'echo ' + 'a('.repeat(33333) + ')'.repeat(33333)],
    ['qualifiers in a nest', 'echo ' + 'a('.repeat(200) + 'e:x:'.repeat(5000) + ')'.repeat(200)],
    ['one 400K heredoc line', "cat > out.json <<'EOF'\n" + 'x'.repeat(400000) + '\nEOF'],
    ['a blank run after a print', '$(echo a);' + ' '.repeat(200000)],
    ['printf cycling', "printf '" + 'y'.repeat(200000) + "%s\\n' " + 'a '.repeat(2000) + '| sh'],
  ];
  for (const [name, text] of cases) {
    const t0 = Date.now();
    const g = shell.gitText(text + '\ngit push', process.cwd());
    const ms = Date.now() - t0;
    assert.ok(ms < 8000, `${name} took ${ms} ms`);
    assert.ok(g.unreadAt >= 0 || g.calls.some((x) => x.sub === 'push'), `${name}: the trailing push is read or unread`);
  }
});

test('carriedScripts: an echo with no -e or -E is read both ways - bash prints its backslashes, zsh reads them (gate 12, win)', () => {
  const win = 'touch C:\\alfred\\temp\\projB/f';
  const d = fs.mkdtempSync(path.join(TMP, 'g12-'));
  for (const c of [`echo '${win}' | sh`, `echo '${win}' | tee t.sh >/dev/null && bash t.sh`, `echo '${win}' > t.sh; bash t.sh`, `bash -c "$(echo '${win}')"`]) {
    const texts = shell.carriedScripts(c, { cwd: d }).map((s) => s.text);
    assert.ok(texts.some((t) => t.includes('C:\\alfred\\temp\\projB/f')), `${c}: ${JSON.stringify(texts)}`);
    assert.ok(texts.some((t) => t.includes('C:\x07lfred\temp')), `${c}: the escaped reading stays`);
  }
  // -e reads the escapes in every shell; -E prints them in bash and zsh only; the last of the two decides bash's reading
  const only = (c: string) => shell.carriedScripts(c).map((s) => s.text.trim());
  assert.deepStrictEqual(only("echo -e 'gi\\x74 push' | sh"), ['git push']);
  assert.deepStrictEqual(only("echo -E 'gi\\x74 push' | sh").sort(), ['gi\\x74 push', 'git push']); // sh and dash print -E and read the escapes (review 13)
  assert.deepStrictEqual(only("echo -E -e 'gi\\x74 push' | sh"), ['git push']);
  assert.deepStrictEqual(only("echo 'gi\\x74 push' | sh").sort(), ['gi\\x74 push', 'git push']);
  // no backslash, one reading: nothing doubles
  assert.deepStrictEqual(only("echo 'git push' | sh"), ['git push']);
});

// The thirteenth review (2026-11-05): a daily command asked on, shapes that run a push read as nothing, and expansions that
// grew past the scan budget.
test('gitText: a path built from $HOME, a github folder or a read-only $(git rev-parse) is no unknown git command (review 13, 1)', () => {
  for (const c of ['ROOT=$(git rev-parse --show-toplevel); "$ROOT/scripts/test.sh"', '"$HOME/github/proj/run.sh"', '"$GITHUB_WORKSPACE/build.sh"',
    'TOP=$(git rev-parse --show-toplevel); "$TOP"/scripts/lint.sh', 'for f in a b; do echo $f; done && git status'])
    assert.strictEqual(shell.gitText(c, process.cwd()).unreadAt, -1, c);
});

test('carriedScripts: printf \\c, stderr routed into the pipe, zsh multios, echo -E in sh and a nested qualifier substitution are read (review 13, 2-6)', () => {
  for (const c of ["printf 'true\\c;git push\\n' | sh", '{ echo git push >&2; } 2>&1 | sh', 'eval "$( { echo git push >&2; } 2>&1 )"',
    "{ printf 'git '; echo push >&2; } 2>&1 | sh", 'fd=1; echo git push >&$fd | sh', 'echo git push >&2 |& sh', 'echo git push >/dev/null | sh',
    "printf 'git push\\n' 2>/dev/null >/dev/null | sh", "sh -c \"echo -E ';gi\\0164 push' | sh\"", 'echo *(e:"$(echo git push)":)',
    `x='$(git push)'; echo \${(e${'L'.repeat(40)})x}`])
    assert.ok(r11Read(c), c);
});

test('carriedScripts: a backslash run, a bound literal or an expansion repeated past the scan budget stays linear and bounded (review 13, 7-9)', () => {
  const total = (c: string) => { const t0 = Date.now(); const out = shell.carriedScripts(c); return { ms: Date.now() - t0, len: out.reduce((n, s) => n + s.text.length, 0), unread: out.unread?.length ?? 0 }; };
  const t0 = Date.now();
  const g = shell.gitText(`sh <<E\n$\n${'\\'.repeat(100000)}\nE\ngit push`, process.cwd());
  assert.ok(Date.now() - t0 < 2000, `a backslash run took ${Date.now() - t0} ms`);
  assert.ok(g.calls.some((x) => x.sub === 'push'));
  const big = 'y'.repeat(4000);
  const bursts: Array<[string, string]> = [['heredoc', `x="${big}"; sh <<E\n${'$x\n'.repeat(3000)}E`],
    ['positional', `set -- ${'xxxxxxxxx '.repeat(1000)}; ${'"$@"; '.repeat(1000)}`],
    ['array', `a=(${'xxxxxxxxx '.repeat(1000)}); ${'"${a[@]}"; '.repeat(1000)}`]];
  for (const [name, c] of bursts) {
    const r = total(c);
    assert.ok(r.len < 9e6, `${name}: ${r.len} chars carried`);
    assert.ok(r.unread > 0, `${name}: the rest is unread`);
  }
});

test('carriedScripts: a default naming a variable, set with options or a computed list, a subshell set, array appends and elements, $\'...\', a quoted here-string and a loop name are read (review 13, gaps)', () => {
  for (const c of ['y="git push"; ${x:-$y}', 'y="git push"; ${x:-${y}}', 'set -e -- git push; "$@"', 'set - git push; "$@"', 'set -- $(echo git push); "$@"',
    'set -- git push; (set -- ok); "$@"', 'cmd=(git); cmd+=(push); "${cmd[@]}"', 'cmd=(git status); cmd[1]=push; "${cmd[@]}"',
    'cmd=(git push); ${cmd[0]} ${cmd[1]}', "x=; $x$'git' push", 'x="git push"; bash <<<"$x # don\'t"', 'for c in "git push"; do $c; done',
    'x=git; y=push; $x $y'])
    assert.ok(r11Read(c), c);
  for (const c of ['set -e; npm test', 'set -o pipefail; make', 'for f in a b; do $f; done'])
    assert.strictEqual(shell.gitText(c, process.cwd()).unreadAt, -1, c);
});

// Gate 13 (win): `echo 'touch C:\alfred-gate\...\projB/f' | tee t.sh && bash t.sh` passed the cross-project guard on
// Windows - scanShell read carried scripts through carriedOf alone, so bash's reading of the echo (its backslashes kept)
// never reached the write scan; zsh's reading turned `\a` into a bell and the path into a drive-relative one. The same
// gap on any OS: `\c` ends zsh's echo, so the write after it existed only in bash's reading.
test('scanShell: a write that only bash\'s reading of an echo carries is a target (gate 13, win)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate13-'));
  try {
    fs.mkdirSync(path.join(dir, 'd'));
    for (const c of ["echo 'true\\c; touch /elsewhere/f' | bash", "echo 'true\\c; touch /elsewhere/f' | tee d/t.sh >/dev/null && bash d/t.sh",
      "echo 'true\\c; touch /elsewhere/f' > d/t2.sh && bash d/t2.sh", "bash -c \"$(echo 'true\\c; touch /elsewhere/f')\""]) {
      const t = shell.scanShell(c, { cwd: dir }).targets.map((x: { raw: string }) => x.raw);
      assert.ok(t.includes('/elsewhere/f'), `${c}: ${JSON.stringify(t)}`);
    }
    const once = shell.scanShell("echo 'touch /elsewhere/f' | bash", { cwd: dir }).targets.filter((x: { raw: string }) => x.raw === '/elsewhere/f');
    assert.strictEqual(once.length, 1, 'a script both readings agree on is scanned once');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Audit 2026-12-25 B6-3: bash takes the word after `-O` as a shopt name. The reader took it for the script file, so the `-c` after it
// carried nothing: `bash -O extglob -c 'rm -rf ~'` passed every guard.
test('carriedScripts: a shopt name after -O is no script file, so the -c after it is read', () => {
  for (const c of ["bash -O extglob -c 'git push'", "bash +O extglob -c 'git push'", "bash -e -O extglob -O globstar -c 'git push'", "bash -O extglob <<< 'git push'"])
    assert.deepStrictEqual(r11Carried(c).map((t) => t.trim()), ['git push'], c);
  for (const c of ["bash -ceo pipefail 'git push'", "bash -c -e 'git push'", "sh -c -- 'git push'", "bash -c -o pipefail 'git push'", "zsh -O -c 'git push'", "zsh -Oc 'git push'"])
    assert.deepStrictEqual(r11Carried(c), ['git push'], c);
  for (const c of ["bash -O extglob -n -c 'git push'", "bash -c -n 'git push'", 'bash -c'])
    assert.deepStrictEqual(r11Carried(c), [], `${c} runs nothing`);
});
// The full suite after review 13: the source-protocol snippet's `for T in git tr cut mktemp node; do command -v "$T"`
// read as an unknown git call once a loop name took its list - and gated the snippet every session runs as a push.
// `command -v` / `-V` looks a name up and runs nothing; the words after it are names.
test('gitText: command -v and -V look a name up and run nothing, a loop name included (review 13, the suite)', () => {
  for (const c of ['for T in tr cut git; do command -v "$T" >/dev/null 2>&1 || echo missing; done', 'command -v git push', 'command -V git',
    'command -pv git', 'T=git; command -v $T'])
    assert.deepStrictEqual([shell.gitText(c, process.cwd()).unreadAt, shell.gitText(c, process.cwd()).calls.map((x) => x.sub)], [-1, []], c);
  for (const c of ['command git push', 'command -p git push', 'for c in "git push"; do command $c; done'])
    assert.ok(r11Read(c), c);
  assert.strictEqual(shell.commandIndex(['command', '-v', 'rm']), 0, 'the rm and read guards\' walker: the lookup is the command');
  assert.strictEqual(shell.commandIndex(['command', '-p', 'rm', '-rf', 'x']), 2, 'command -p still runs its word');
});

// Audit 2026-12-25 B6-8 and B6-9: any short option with an `n` in it read as a dry run, a joined `-f` named no file, and the
// value `make clean DIR=...` gives was dropped, so the recipe was judged by the file's own.
test('carriedScripts: make reads a joined option and a variable of the command line', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'make-'));
  fs.writeFileSync(path.join(dir, 'Makefile'), 'DIR = build\nOUT = $(DIR)/out\nclean:\n\trm -rf $(OUT)\n');
  fs.writeFileSync(path.join(dir, 'main.mk'), 'clean:\n\techo main\n');
  const read = (c: string) => shell.carriedScripts(c, { cwd: dir, files: true }).map((s) => s.text.replace(/^\( | \)$/g, ''));
  for (const c of ['make clean', 'make -Oline clean', 'make -Iinc clean', 'make -j4 -k clean']) assert.deepStrictEqual(read(c), ['rm -rf build/out'], c);
  for (const c of ['make clean DIR=../sib', 'make DIR=../sib clean']) assert.deepStrictEqual(read(c), ['rm -rf ../sib/out )\n( rm -rf build/out'], `${c}: the file's own value stays judged`);
  assert.deepStrictEqual(read('make -fmain.mk clean'), ['echo main']);
  for (const c of ['make -n clean', 'make -sn clean', 'make -nk clean', 'make --dry-run clean']) assert.deepStrictEqual(read(c), [], c);
});

// One call takes about 125,000 arguments. A list past that, handed over as arguments, threw: the Makefile read as none, and a
// copy took every other write of its line with it.
const PAST_ONE_CALL = 130_000;
test('a rule with more prerequisites than one call takes is read, its recipe too', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'make-long-'));
  fs.writeFileSync(path.join(dir, 'Makefile'), `all: ${'a '.repeat(PAST_ONE_CALL)}\n\tgit push\n`);
  const run = shell.newRun();
  assert.deepStrictEqual(shell.carriedScripts('make all', { cwd: dir, files: true, run }).map((s) => s.text), ['( git push )']);
  assert.deepStrictEqual(run.unread, []);
});

test('a command with more words than one call takes keeps the other writes of its line', () => {
  for (const head of ['cp --', 'mv --', 'install --', 'rsync --', 'ln --', 'tee --', 'sed -i --', 'python3 -c 1 --', 'Copy-Item'])
    assert.ok(shell.scanShell(`${head} ${'p '.repeat(PAST_ONE_CALL)}d; echo x > out.txt`, { cwd: TMP }).targets.some((t) => t.raw === 'out.txt'), head);
});

test('a Makefile whose parse throws is unread, and the rest of its line is read', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'make-throws-'));
  fs.writeFileSync(path.join(dir, 'Makefile'), 'include other.mk\nall:\n\tgit push\n');
  const run = shell.newRun();
  run.makefiles = new class extends Map { override has(key: string): boolean { if (key.endsWith('other.mk')) throw new RangeError('planted'); return super.has(key); } }();
  assert.deepStrictEqual(shell.carriedScripts('make all; bash -c "echo x"', { cwd: dir, files: true, run }).map((s) => s.text), ['echo x']);
  assert.deepStrictEqual(run.unread.map((u) => [u.at, path.basename(String(u.path)).toLowerCase(), u.why]), [[0, 'makefile', 'a Makefile the reader could not parse']]);
});

// Audit 2026-12-25 B6-6: an option between `run` and the script's name was read as the script, and `build` as a command of pnpm's
// and yarn's own (it is bun's), so the script behind each ran unread while `npm run build` was read.
test('carriedScripts: a package script is read whichever way its call is spelled', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'pkg-'));
  fs.mkdirSync(path.join(dir, 'packages', 'a'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ workspaces: ['packages/*'], scripts: { build: 'echo root' } }));
  fs.writeFileSync(path.join(dir, 'packages', 'a', 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'echo a' } }));
  const read = (c: string) => shell.carriedScripts(c, { cwd: dir, files: true }).map((s) => s.text);
  for (const c of ['npm run build', 'npm run -s build', 'npm run --silent build', 'npm run --if-present build', 'pnpm run build', 'pnpm build', 'yarn build', 'yarn run --silent build', 'bun run build'])
    assert.deepStrictEqual(read(c), ['echo root'], c);
  for (const c of ['npm -w a run build', 'npm run -w a build', 'npm run --workspace=a build', 'pnpm --filter a build', 'yarn workspace a build'])
    assert.deepStrictEqual(read(c), ['echo a'], c);
  for (const c of ['npm run build -w a', 'npm run build --workspace a', 'npm run build --prefix packages/a'])
    assert.deepStrictEqual(read(c), ['echo root', 'echo a'], `${c}: the package the call stands in stays judged`);
  const run = shell.newRun();
  shell.carriedScripts('npm -w nosuch run build', { cwd: dir, files: true, run });
  assert.strictEqual(run.unread.length, 1, 'a name no package has stays unread');
  assert.deepStrictEqual(read('npm run build x -w a -- -y'), ["echo root 'x' '-y'", "echo a 'x' '-y'"], 'the words for the script, not the options npm reads');
  // npm runs the script of the package the call stands in, whatever these options say
  for (const c of ['npm run build -r', 'npm run build --recursive', 'npm run build --filter=nosuch', 'npm run build --dir=/tmp', 'npm run build --cwd=/tmp'])
    assert.deepStrictEqual(read(c), ['echo root'], c);
  for (const c of ['npm run --filter=nowhere build', 'npm run --dir=packages/a build', 'npm -r run build', 'npm --recursive run build', 'npm --dir=/tmp run build', 'npm run -- build', 'npm --workspaces=false run build'])
    assert.ok(read(c).includes('echo root'), c);
  assert.ok(read('npm run --dir=/tmp build -w a').includes('echo a'), 'an option npm does not know beside one it does');
  assert.deepStrictEqual(read('npm run build --dir /tmp -F nosuch'), ["echo root '/tmp' 'nosuch'"], 'words for the script');
  assert.deepStrictEqual(read('npm run build --prefix /nowhere'), ['echo root'], 'a folder with no package.json');
  for (const c of ['npm run build --workspaces', 'npm run build -ws -iwr', 'npm run build --workspaces=false', 'npm -- run build -ws'])
    assert.deepStrictEqual(read(c), ['echo root', 'echo a'], c);
  assert.deepStrictEqual(read('npm -w a run build --prefix sub'), ['echo a'], 'the workspace named before stays judged');
  const early = shell.newRun();
  shell.carriedScripts('npm -w nosuch run build --prefix a', { cwd: dir, files: true, run: early });
  assert.strictEqual(early.unread.length, 1, 'a name left unread without the option stays unread');
  // a set of packages, and a name this reader does not place: every script there is, never a call left unread
  const sets = shell.newRun();
  for (const c of ["pnpm --filter 'a...' build", "pnpm run --filter './packages/*' build", "pnpm --filter '@x/*' build", 'npm run build -w nosuch'])
    assert.deepStrictEqual(shell.carriedScripts(c, { cwd: dir, files: true, run: sets }).map((s) => s.text), ['echo root', 'echo a'], c);
  assert.deepStrictEqual(sets.unread, []);
  for (const c of ['bun build', 'npm run', 'npm run -s', 'npm build', 'pnpm install']) assert.deepStrictEqual(read(c), [], c);
});
