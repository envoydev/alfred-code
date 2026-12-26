// The paths a git restore, `checkout --` or reset writes, as `scanShell` hands them to the guards (the cross-project guard's deny-rule ask,
// docs-session and the done gate read the same targets). A reset's tree-ish is a revision, never a path.
import assert from 'node:assert';
import test from 'node:test';
import { shell, TMP } from './shell-writes-fixture.mts';

const targets = (command: string) => shell.scanShell(command, {}).targets.filter((t) => t.verb === 'git').map((t) => t.raw.replace(/\\/g, '/'));

// The ruling of the final fix wave: `git reset` (any form) and `git restore --staged` with no --worktree write the index only, so they name no file.
// Counting them made the docs-session hold fire on `git reset HEAD src/a.cs` and the config guard's rule-store ask on `git reset HEAD <rule>`.
test('reset names no path, whatever its words are', () => {
  for (const call of ['reset HEAD p', 'reset HEAD~2 -- p q', 'reset -- p', 'reset 1234abc p', 'reset src/x.ts', 'reset x', 'reset --soft HEAD~1', 'reset --hard origin/main', 'reset --mixed HEAD^',
    'reset HEAD', 'reset ORIG_HEAD', 'reset HEAD@{1}', 'reset HEAD{1}', 'reset origin/main', 'reset -- .'])
    assert.deepStrictEqual(targets(`git -C d ${call}`), ['d'], call);
  assert.deepStrictEqual(targets('git reset HEAD src/a.cs'), [], 'a bare reset with a path');
});
test('restore --staged alone names no path; --worktree or -W brings them back', () => {
  for (const call of ['restore --staged p', 'restore -S p', 'restore -S -- p', 'restore --staged --source HEAD~1 p']) assert.deepStrictEqual(targets(`git -C d ${call}`), ['d'], call);
  for (const call of ['restore --staged --worktree p', 'restore -SW p', 'restore -S -W p', 'restore --worktree --staged p', 'restore p']) assert.deepStrictEqual(targets(`git -C d ${call}`), ['d', 'd/p'], call);
  assert.deepStrictEqual(targets('git restore --staged src/a.cs'), []);
});
// `-s<rev>` is the source with its value attached: its letters are a revision, never the -S / -W flags (`-sRELEASE` read as `--staged` let a rule-store restore pass).
test('restore: an attached -s value is no --staged or --worktree flag', () => {
  assert.deepStrictEqual(targets('git restore -sRELEASE .claude/rules/x.md'), ['.claude/rules/x.md']);
  assert.deepStrictEqual(targets('git restore -sHEAD~1 src/a.cs'), ['src/a.cs']);
  assert.deepStrictEqual(targets('git restore --source=RELEASE src/a.cs'), ['src/a.cs']);
  assert.deepStrictEqual(targets('git restore -Ss main src/a.cs'), []);
  assert.deepStrictEqual(targets('git restore -SWs main src/a.cs'), ['src/a.cs']);
  assert.deepStrictEqual(targets('git restore -SsWIP src/a.cs'), []);
  assert.deepStrictEqual(targets('git restore -WsS src/a.cs'), ['src/a.cs']);
  // an attached value that ends in `s` is no bare `-s`: it takes no next word, so the first path stays a path (`-sdocs` is --source=docs)
  assert.deepStrictEqual(targets('git restore -sdocs ../other/a.cs'), ['../other/a.cs']);
  assert.deepStrictEqual(targets('git restore -sfeatures .claude/rules/x.md'), ['.claude/rules/x.md']);
  assert.deepStrictEqual(targets('git restore -Wsdocs src/a.cs'), ['src/a.cs']);
  assert.deepStrictEqual(targets('git restore -qsdocs src/a.cs'), ['src/a.cs']);
  // a bare -s (its first `s` is its last letter) still takes the next word as its value
  assert.deepStrictEqual(targets('git restore -qs main src/a.cs'), ['src/a.cs']);
  assert.deepStrictEqual(targets('git restore -Ss main src/a.cs'), []);
});
test('restore: --source and its value are no path; a bare call with no -C names its paths plain', () => {
  assert.deepStrictEqual(targets('git -C d restore --source HEAD~1 -- p'), ['d', 'd/p']);
  assert.deepStrictEqual(targets('git restore a b'), ['a', 'b']);
  assert.deepStrictEqual(targets('git checkout -- a'), ['a']);
  assert.deepStrictEqual(targets('git checkout main'), []);
});
test('--work-tree is the base folder of the paths', () => {
  assert.deepStrictEqual(targets('git --work-tree=w restore p'), ['w', 'w/p']);
  assert.deepStrictEqual(targets('git -C d --work-tree=w restore p'), ['d', 'd/w', 'd/w/p']);
  assert.deepStrictEqual(targets('git -C d --work-tree=/abs restore p'), ['d', '/abs', '/abs/p']);
});
test('a variable base is joined like any other', () => {
  assert.deepStrictEqual(targets('git -C $R restore p'), ['$R', '$R/p']);
  assert.deepStrictEqual(targets('git --work-tree=$W restore p'), ['$W', '$W/p']);
});
// git takes an unambiguous abbreviation of a long option, and `--w` is only --worktree: it brings the tree back as `--worktree` does.
test('an abbreviated --worktree writes the tree', () => {
  for (const flag of ['--w', '--wo', '--wor', '--worktre', '--worktree']) assert.deepStrictEqual(targets(`git restore --staged ${flag} p`), ['p'], flag);
  assert.deepStrictEqual(targets('git restore --staged --wor p q'), ['p', 'q']);
  assert.deepStrictEqual(targets('git restore --staged p'), []);
  // a word that only starts alike is no abbreviation
  assert.deepStrictEqual(targets('git restore --staged --wx p'), []);
});
// `cd <root> && git restore src/a.cs` gives a plain target (no -C, so judged where the shell stands); the two read-only judges read it as a write.
test('a cd then a bare restore is a write to the read-only judges', async () => {
  const ticks = await import('../stack/hooks/guard-fresh-session-start-ticks.mts');
  const steps = await import('../stack/hooks/guard-stop-contract-steps-1.mts');
  const command = `cd ${TMP} && git restore src/a.cs`;
  assert.deepStrictEqual(targets(command), ['src/a.cs']);
  assert.strictEqual(ticks.writesNothing(command), false);
  assert.strictEqual(steps.readOnlyCommand({ shellWrites: shell } as never, command), false);
  assert.strictEqual(ticks.writesNothing(`cd ${TMP} && git status`), true);
  // audit 2026-12-25 B11-8: a print to nothing or to the terminal writes no file
  for (const reading of ['Get-Content a.md 2>$null', 'Get-ChildItem *> $null', 'cat a.md 2>/dev/null', 'cat a.md | tee /dev/stderr']) assert.strictEqual(ticks.writesNothing(reading), true, reading);
  for (const writing of ['Get-Content a.md > null.txt', 'cat a.md | tee b.md', 'cat a.md > $nullable']) assert.strictEqual(ticks.writesNothing(writing), false, writing);
  assert.strictEqual(steps.readOnlyCommand({ shellWrites: shell } as never, `cd ${TMP} && git status`), true);
});
// Audit 2026-12-25 B7-6: an archive written into another folder named no file.
test('git archive names the file its -o writes', () => {
  for (const call of ['archive -o ../sib/a.tar HEAD', 'archive -o../sib/a.tar HEAD', 'archive --output=../sib/a.tar HEAD', 'archive --format=tar --output ../sib/a.tar HEAD'])
    assert.deepStrictEqual(targets(`git ${call}`), ['../sib/a.tar'], call);
  for (const call of ['archive HEAD', 'archive --list', 'archive --format=zip HEAD src']) assert.deepStrictEqual(targets(`git ${call}`), [], call);
});
// `git rm` deletes the paths it names from the tree and the index; `git mv` takes every source but the last word away. Both name their paths, so the
// docs-session stop and the cross-project guard judge them as they judge a restore. `rm --cached` and a dry run touch no file.
test('git rm names its paths, git mv its sources', () => {
  assert.deepStrictEqual(targets('git rm -r src'), ['src']);
  assert.deepStrictEqual(targets('git rm src/a.cs src/b.cs'), ['src/a.cs', 'src/b.cs']);
  assert.deepStrictEqual(targets('git rm -rf -- src'), ['src']);
  assert.deepStrictEqual(targets('git -C d rm -r p'), ['d', 'd/p']);
  assert.deepStrictEqual(targets('git mv src src2'), ['src']);
  assert.deepStrictEqual(targets('git mv src/Api src/Api2'), ['src/Api']);
  assert.deepStrictEqual(targets('git mv a.cs b.cs dir/'), ['a.cs', 'b.cs']);
  assert.deepStrictEqual(targets('git -C d mv p q'), ['d', 'd/p']);
  assert.deepStrictEqual(targets('git mv -f -- a b'), ['a']);
  for (const call of ['rm --cached -r src', 'rm -r --cached src', 'rm -n src', 'rm --dry-run src', 'rm --pathspec-from-file=list', 'mv -n a b', 'mv --dry-run a b', 'mv a']) assert.deepStrictEqual(targets(`git ${call}`), [], call);
  const covered = shell.scanShell('git mv src src2', {}).targets.filter((t) => t.verb === 'git');
  assert.ok(covered.every((t) => t.covers === true), 'a path of git rm or git mv covers its tree, as a restore pathspec does');
});
