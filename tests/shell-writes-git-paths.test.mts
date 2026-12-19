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
