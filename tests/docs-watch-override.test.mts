import assert from 'node:assert';
import test from 'node:test';
import { repo, section } from './docs-fixture.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

isolateHookSuite({ ownTmp: true });

test('a branch section of a file its domain has since declared notOwned is never folded: promote names the file, the domain and the way out', () => {
  const r = repo({ docs: { 'NOTES.md': section('note', '', 'The mainline text.') } });
  try {
    r.git('switch', '-qc', 'feature/notes');
    const set = r.cli(['set', 'architecture/NOTES#note'], 'The text of the branch.\n');
    assert.strictEqual(set.status, 0, set.stdout + set.stderr);
    const override = '.claude/docs/.branches/feature-notes/architecture/NOTES/note.md';
    assert.ok(r.exists(override), 'the branch keeps its own version of the section');
    r.git('switch', '-q', 'develop');
    r.write('.claude/docs/architecture/watch.json', JSON.stringify({ notOwned: ['NOTES.md'] }));
    const out = r.cli(['promote', 'feature/notes']);
    assert.match(out.stdout, /NOTES\.md is declared notOwned by architecture\/watch\.json/);
    assert.match(out.stdout, /recover its text by hand from \.claude\/docs\/\.branches\/feature-notes\/architecture\/NOTES\/note\.md/);
    assert.match(r.read('.claude/docs/architecture/NOTES.md'), /The mainline text\./, 'the file the domain gave away is not written');
    assert.match(r.read(override), /The text of the branch\./, 'the text of the branch is still there to recover');
  } finally { r.rm(); }
});
