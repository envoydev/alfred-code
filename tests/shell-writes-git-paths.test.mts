// The paths a git restore, `checkout --` or reset writes, as `scanShell` hands them to the guards (the cross-project guard's deny-rule ask,
// docs-session and the done gate read the same targets). A reset's tree-ish is a revision, never a path.
import assert from 'node:assert';
import test from 'node:test';
import { shell } from './shell-writes-fixture.mts';

const targets = (command: string) => shell.scanShell(command, {}).targets.filter((t) => t.verb === 'git').map((t) => t.raw.replace(/\\/g, '/'));

test('reset: a tree-ish before the paths is no path', () => {
  assert.deepStrictEqual(targets('git -C d reset HEAD p'), ['d', 'd/p']);
  assert.deepStrictEqual(targets('git -C d reset HEAD~2 -- p q'), ['d', 'd/p', 'd/q']);
  assert.deepStrictEqual(targets('git -C d reset -- p'), ['d', 'd/p']);
  assert.deepStrictEqual(targets('git -C d reset 1234abc p'), ['d', 'd/p']);
});
test('reset: a mode with a revision names no path', () => {
  assert.deepStrictEqual(targets('git -C d reset --soft HEAD~1'), ['d']);
  assert.deepStrictEqual(targets('git -C d reset --hard origin/main'), ['d']);
  assert.deepStrictEqual(targets('git -C d reset --mixed HEAD^'), ['d']);
});
test('reset: a lone word that is a revision is no path, a lone word that is a file is', () => {
  assert.deepStrictEqual(targets('git -C d reset HEAD'), ['d']);
  assert.deepStrictEqual(targets('git -C d reset HEAD~3'), ['d']);
  assert.deepStrictEqual(targets('git -C d reset origin/main'), ['d']);
  assert.deepStrictEqual(targets('git -C d reset src/x.ts'), ['d', 'd/src/x.ts']);
  assert.deepStrictEqual(targets('git -C d reset x'), ['d', 'd/x']);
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
// Deferred minor (prompt-closable, task 4): a lone word that is a revision by shape was read as a path when it was one of git's other
// pseudo-refs (ORIG_HEAD, FETCH_HEAD, MERGE_HEAD) or carried a reflog or upstream suffix (HEAD@{1}, @{u}, @{-1}).
test('reset: a lone pseudo-ref or a reflog / upstream suffix is a revision, no path', () => {
  for (const rev of ['ORIG_HEAD', 'FETCH_HEAD', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'HEAD@{1}', '@{u}', '@{-1}', '@{upstream}', 'ORIG_HEAD~2', 'HEAD@{1}~1'])
    assert.deepStrictEqual(targets(`git -C d reset ${rev}`), ['d'], rev);
  assert.deepStrictEqual(targets('git -C d reset ORIG_HEAD p'), ['d', 'd/p'], 'a tree-ish before a path still goes');
  assert.deepStrictEqual(targets('git -C d reset HEAD_NOTES'), ['d', 'd/HEAD_NOTES'], 'a file named like one is still a path');
  assert.deepStrictEqual(targets('git -C d reset readme'), ['d', 'd/readme']);
});
// Fix round 1 (task 4 review, M2): `HEAD{1}` is no git syntax - the reflog suffix needs its `@`.
test('reset: HEAD{1} with no @ is a path, not a revision', () => {
  assert.deepStrictEqual(targets('git -C d reset HEAD{1}'), ['d', 'd/HEAD{1}']);
  assert.deepStrictEqual(targets('git -C d reset {u}'), ['d', 'd/{u}']);
});
