// shell-writes-reviews.test.mts - the numbered review rounds 14 to 16, the dead exports and a prefix assignment.
import test from 'node:test';
import { verdictOf } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendedCopy } from '../scripts/seed-sandbox.mts';
import { spawnSync } from 'node:child_process';
import { G, TMP, shell } from './shell-writes-fixture.mts';

// Review 14 (fresh Opus review of 010935fa..2c0a6743), each shape checked against bash 3.2, zsh 5.9, sh and dash with a
// fake git that logs what ran. `ran(c, sub)`: gitText reads the sub, or marks the command unread (the gates' push).
const ran = (c: string, sub: string) => { const g = shell.gitText(c, process.cwd()); return g.unreadAt >= 0 || g.calls.some((x) => x.sub === sub); };
test('review 14, 1: a git resolved through command -v, which, echo or a nested default is a git command word', () => {
  const calls: Array<[string, string]> = [['G=$(command -v git); "$G" push origin main', 'push'], ['GIT_BIN=$(command -v git); "$GIT_BIN" commit -am wip', 'commit'],
    ['g=$(which git); $g checkout -- a.txt', 'checkout'], ['${x:-${y:-git}} reset --hard', 'reset'], ['${x:-$(echo git)} push', 'push']];
  for (const [c, sub] of calls)
    assert.ok(ran(c, sub), c);
});
test('review 14, 2: a chain of set -- "$@" sets is read without recursing per set, and a reader that throws fails closed', () => {
  const chain = `set -- a; ${'set -- "$@" a; '.repeat(5000)}"$@"; `;
  const t0 = Date.now();
  assert.ok(ran(`${chain}git push --force origin main`, 'push'));
  const s = shell.scanShell(`${chain}touch /elsewhere/f`, { cwd: process.cwd() });
  assert.ok(s.targets.some((x: { raw: string }) => x.raw === '/elsewhere/f') || s.unread.length > 0);
  assert.ok(Date.now() - t0 < 8000, `${Date.now() - t0} ms`);
  const bad = { toString() { throw new RangeError('the reader broke'); } };
  assert.strictEqual(shell.gitText(bad, process.cwd()).unreadAt, 0, 'gitText fails closed');
  assert.ok(shell.scanShell(bad, { cwd: process.cwd() }).unread.length > 0, 'scanShell fails closed');
});
test('review 14, 3: command read as a wrapper flag\'s value is no lookup (env -u command -v ...)', () => {
  assert.ok(ran('env -u command -v git push --force origin main', 'push'));
  assert.ok(ran("env -u command -v sh -c 'git push'", 'push'));
  assert.ok(shell.scanShell('env -u command -v touch /elsewhere/f', { cwd: process.cwd() }).targets.some((x: { raw: string }) => x.raw === '/elsewhere/f'));
});
test('review 14, 4: an unquoted here-string is read whole (zsh, bash 5) as well as split (bash 3.2)', () => {
  assert.ok(ran('x="true\ngit push --force origin main"; bash <<< $x', 'push'));
});
test('review 14, 5: a loop over literal words runs each word - a version check is no unknown git command', () => {
  for (const c of ['for t in git node; do $t --version; done', 'for t in git node; do "$t" --version; done'])
    assert.deepStrictEqual([shell.gitText(c, process.cwd()).unreadAt, shell.gitText(c, process.cwd()).calls.some((x) => x.sub === 'push')], [-1, false], c);
  assert.ok(ran('for t in node git; do $t push; done', 'push'));
  assert.ok(ran('for c in "git push"; do $c; done', 'push'));
});
test('review 14, 6: a name bound by many unclosed arrays costs linear work', () => {
  const c = `for a in x; do $a; done; echo '${'a=( '.repeat(50000)}'; npm test`;
  let t0 = Date.now();
  shell.gitText(c, process.cwd());
  assert.ok(Date.now() - t0 < 2000, `gitText ${Date.now() - t0} ms`);
  t0 = Date.now();
  shell.scanShell(c, { cwd: process.cwd() });
  assert.ok(Date.now() - t0 < 2000, `scanShell ${Date.now() - t0} ms`);
});
test('review 14, 7-8: set -euo takes its option value; a positional past the frame cap is unread', () => {
  assert.ok(ran('set -- git push --force origin main; set -euo pipefail; "$@"', 'push'));
  assert.ok(ran(`set -- git push; ${'(set -- x); '.repeat(64)}"$@"`, 'push'));
});
test('review 14, gap: $\'...\' reads hex, octal and unicode escapes', () => {
  for (const c of ["$'\\x67\\x69\\x74' push", "$'\\147it' push", "eval $'gi\\x74 push'", "$'\\u0067it' push"]) assert.ok(ran(c, 'push'), c);
});
test('review 15, 1: a loop word is read only inside its body, with no binding the reader cannot see', () => {
  for (const c of [
    'IFS=,; for t in git,push,--force; do $t; done',
    ': "${t:=git push --force}"; $t; for t in git; do :; done',
    'for t in git; do . ./vars.sh; $t; done',
    'for t in git; do :; done; eval "$(cat vars.sh)"; $t',
    't="git push --force origin main" bash -c \'$t; for t in git; do :; done\'',
    't="git push --force origin main" bash -c \'(for t in git; do :; done); $t\'',
    't="git push --force origin main" bash -c \'for t in git; do :; done | cat; $t\'',
  ]) assert.ok(ran(c, 'push'), c);
  assert.strictEqual(shell.gitText('for t in git node; do $t --version; done', process.cwd()).unreadAt, -1);
  assert.ok(ran('for t in node git; do for u in x; do :; done; $t push; done', 'push'));
});
test('review 15, 2: a default\'s operator keeps the name before it', () => {
  assert.ok(ran('GIT=git; t=${GIT:-true}; $t push --force origin main', 'push'));
  assert.ok(ran('export GIT=git; t="${GIT:=true}"; $t push --force origin main', 'push'));
});
test('review 15, 3: an assignment value cut at its cap is judged as naming git', () => {
  assert.ok(ran(`while read t; do :; done < /dev/null; t=${'$(:)'.repeat(260)}git; $t push --force origin main`, 'push'));
});
test('review 15, 4-5: an unclosed subscript run and many binder words beside loop names cost linear work', () => {
  const sub = `x=$(:)'${'${a['.repeat(100000)}'; $x push --force origin main`;
  let t0 = Date.now();
  shell.gitText(sub, process.cwd());
  assert.ok(Date.now() - t0 < 2000, `subscripts ${Date.now() - t0} ms`);
  const loops = Array.from({ length: 12 }, (_, i) => `for t${i} in git; do $t${i} --version; done; `).join('');
  t0 = Date.now();
  shell.gitText(`${loops}echo "${'let '.repeat(100000)}"`, process.cwd());
  assert.ok(Date.now() - t0 < 2000, `binder words ${Date.now() - t0} ms`);
});
test('review 15, 6: loop names cost the scan budget once', () => {
  const loops = Array.from({ length: 10 }, (_, i) => `for t${i} in git; do $t${i} --version; done; `).join('');
  const c = `${loops}echo "${'x'.repeat(400000 - loops.length)}"; git push --force origin main`;
  assert.ok(shell.gitText(c, process.cwd()).calls.some((x) => x.sub === 'push'));
});
test('review 15, 7: a reader failure reaches every consumer as unread', () => {
  const bad = { get cwd(): string { throw new RangeError('the reader broke'); } };
  const unread = shell.carriedScripts('bash -c "git push"', bad).unread ?? [];
  assert.ok(unread.length && unread.every((u) => u.force), 'the carried entry is forced');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r15-'));
  // an ES module's exports cannot be replaced from outside: the reassignment is appended to the module in a copy of the hooks
  const swapped = "\n;gitText = (raw, cwd) => failedRead(raw, cwd, new RangeError('x'));\n";
  const copy = path.join(appendedCopy(path.join(dir, 'copy'), 'stack/hooks/shell-writes-git-text.mts', swapped, ['stack/hooks']), 'stack', 'hooks');
  // run in a project of its own, so a block row lands in the temp dir, never the checkout's ledger
  const guard = (command: string) => verdictOf(spawnSync(process.execPath, [path.join(copy, 'guard-protected-force-push.js')], { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }), encoding: 'utf8' }));
  try {
    assert.strictEqual(guard('git push --force origin main'), 'ask', 'a failed read of a push blocks');
    assert.strictEqual(guard('npm test'), 0, 'a failed read naming no push passes');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('review 15, gaps: a NUL ends an ANSI-C word, zsh drops an unknown escape, a git substitution can print git', () => {
  for (const c of ["$'git\\0x' push --force origin main", "$'g\\it' push --force origin main", "x=$(git --version | cut -d' ' -f1); $x push --force origin main"]) assert.ok(ran(c, 'push'), c);
  assert.strictEqual(shell.gitText('cd "$(git rev-parse --show-toplevel)" && npm test', process.cwd()).unreadAt, -1);
});
test('review 15, gaps: an ANSI-C quoted value is a literal a nested shell or eval reads', () => {
  for (const c of ["x=$'git'; bash -c \"$x push --force origin main\"", "x=$'\\x67it'; eval \"$x push --force origin main\""]) assert.ok(ran(c, 'push'), c);
  assert.ok(!shell.gitText("x=$'a'$HOME; bash -c \"$x push\"", process.cwd()).calls.some((k) => k.sub === 'push'), 'a value with an expansion beside it stays unresolved');
});
test('review 16, 1: a git substitution asking for a path stays no git through a fallback, a filter, -C or ls-files', () => {
  for (const c of [
    'ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd); "$ROOT/scripts/test.sh"',
    "ROOT=$(git rev-parse --show-toplevel | tr -d '\\r'); \"$ROOT/scripts/test.sh\"",
    'ROOT=$(git -C "$PWD" rev-parse --show-toplevel); "$ROOT/scripts/test.sh"',
    'for s in $(git ls-files "scripts/*.sh"); do "./$s"; done',
  ]) assert.strictEqual(shell.gitText(c, process.cwd()).unreadAt, -1, c);
  assert.ok(ran('x=$(git rev-parse HEAD || echo git); $x push --force origin main', 'push'));
});
test('review 16, 2: a loop is read beside export, cd ., find . or source, and nested after do or then', () => {
  for (const c of [
    'export FOO=1; for t in git node; do $t --version; done',
    'cd . && for t in git node; do $t --version; done',
    'for d in a b; do for t in git node; do $t --version; done; done',
    'if true; then for t in git node; do $t --version; done; fi',
    'for t in git node npm; do $t --version; done; find . -name package.json | head -3',
    'source ./env.sh; for t in git node; do $t --version; done',
    "IFS=$'\\n'; for t in git node; do $t --version; done",
  ]) assert.strictEqual(shell.gitText(c, process.cwd()).unreadAt, -1, c);
  for (const c of ['for t in git; do read -r "$v"; $t push; done', 'for t in git; do eval "$x"; $t push; done']) assert.ok(ran(c, 'push'), c);
});
test('review 16, 3: repeated same-name loops cost linear work', () => {
  const t0 = Date.now();
  const g = shell.gitText('for t in git; do $t status; done; '.repeat(1000), process.cwd());
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  assert.ok(g.calls.length <= 1000, `${g.calls.length} calls`);
});
test('stage 1 A4: the dead exports are gone', () => {
  assert.deepEqual(['anchorer', 'joinContinuations', 'RUNNER_FILE', 'COPY_VERBS'].filter((n) => n in shell), []);
});

// A prefix assignment binds the command it leads, and bash expands that command's words BEFORE it: `WT=<dir> cd "$WT"`
// does not move to <dir>, and `D=<dir> node -e "... '$D/f' ..."` writes no file under <dir>. shellVars leaves a prefix
// assignment unknown; gitText's callDir and the runtime-script reader must too, or a commit in the project reads as one
// in a detached scratch checkout and passes ungated.
// Audit 2026-12-25 B7-6: these wrote into a sibling folder and named no target, where cp, tar and git clone named one.
test('ditto, zip, 7z and gh repo clone name their destination', () => {
  const raws = (c: string) => shell.scanShell(c, {}).targets.map((t: { raw: string }) => t.raw);
  for (const [c, want] of [
    ['ditto src ../sib/src', '../sib/src'], ['ditto -c -k src ../sib/a.zip', '../sib/a.zip'], ['ditto a b ../sib/all', '../sib/all'],
    ['zip -r ../sib/a.zip src', '../sib/a.zip'], ['zip -t 2026-01-01 -r ../sib/a.zip src', '../sib/a.zip'], ['zip --password pw --temp-path /x -r ../sib/a.zip src', '../sib/a.zip'],
    ['zip a.zip src --out ../sib/b.zip', '../sib/b.zip'], ['7z a -mx9 ../sib/a.7z src', '../sib/a.7z'], ['zip -r out.zip src', 'out.zip'], ['ditto -c -k src out.zip', 'out.zip'],
    ['zip ../sib/a.zip a b', '../sib/a.zip'],
    ['gh repo clone o/r ../sib/r', '../sib/r'], ['gh repo clone o/r ../sib/r -- --depth 1', '../sib/r'], ['gh repo clone -u up o/r ../sib/r', '../sib/r'],
  ] as const) assert.deepStrictEqual(raws(c), [want], c);
  for (const c of ['ditto --help', 'ditto src', 'zip -r - src', '7z l ../sib/a.7z', '7z x a.7z', 'gh repo clone o/r', 'gh repo clone o/r -- --depth 1', 'gh repo view o/r', 'gh pr list']) assert.deepStrictEqual(raws(c), [], c);
});

test('a prefix assignment is no literal for the words of its own command', () => {
  // by its long name: the guard resolves a directory natively, and CI's Windows temp is the 8.3 RUNNER~1
  const dir = realLong(fs.mkdtempSync(path.join(TMP, 'prefix-')));
  const scratch = path.join(dir, 'scratch');
  fs.mkdirSync(scratch);
  const dirsOf = (c: string) => { const g = shell.gitText(c, dir); return g.calls.map((call) => g.callDir(call)); };
  assert.deepEqual(dirsOf(`WT=${scratch} cd "$WT" && ${G} commit -m x`), [dir], 'the prefix value is not where the cd goes');
  assert.deepEqual(dirsOf(`WT=${scratch}; cd "$WT" && ${G} commit -m x`), [scratch], 'a statement assignment is still followed');
  const raws = (c: string) => shell.scanShell(c, { cwd: dir }).targets.map((t) => t.raw);
  assert.deepEqual(raws(`D=${scratch} node -e "require('fs').writeFileSync('$D/f', 'x')"`), ['$UNKNOWN_INTERPRETER_WRITE'], 'the prefix value is not the runtime path');
  // the raw target is the script's own text with $D read, so its separator is the script's '/' on every platform
  assert.deepEqual(raws(`D=${scratch}; node -e "require('fs').writeFileSync('$D/f', 'x')"`), [`${scratch}/f`], 'a statement assignment is still the runtime path');
});
