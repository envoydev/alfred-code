// The forge reader and the commit gate on what they once misread: curl's `--data-ascii`, a URL that is not the call's, the forge words
// of a project's own list, and a list longer than one call takes.
import assert from 'node:assert';
import os from 'node:os';
import test from 'node:test';
import { apiCallOf } from '../stack/hooks/forge-api.mts';
import { baseLexicon } from '../stack/hooks/forge-lexicon.mts';
import { classifyMcp } from '../stack/hooks/forge-mcp.mts';
import { pushWouldMove } from '../stack/hooks/forge-remote.mts';
import { compile } from '../stack/hooks/forge-vocab.mts';
import type { UngatedCommitContext } from '../stack/hooks/guard-ungated-commit-context.mts';
import { withoutExclusions } from '../stack/hooks/guard-ungated-commit-exclusions.mts';
import { staleReviewRefusal } from '../stack/hooks/guard-ungated-commit-judge-review.mts';
import { realPathOr } from '../stack/hooks/guard-ungated-commit-places.mts';
import { pushNamesOtherRefs } from '../stack/hooks/guard-ungated-commit-push.mts';
import { lastCodeReviewMs } from '../stack/hooks/guard-ungated-commit-reviews.mts';
import { receiptMayOpen } from '../stack/hooks/guard-ungated-commit-turns.mts';
import { pushPositionals } from '../stack/hooks/guard-ungated-commit-wip.mts';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
isolateHookSuite();

const lexicon = compile(baseLexicon());
const URL_OF = 'https://api.github.com/repos/o/r/releases';
// Past the number of arguments one call can take
const LONG = Array.from({ length: 130_000 }, () => 'a');
const contextOf = (parts: object): UngatedCommitContext => parts as UngatedCommitContext;
// A commit that takes in `rels`, each with a staged version of its own, after one review that covers none of them
const unreviewed = (rels: string[]): UngatedCommitContext =>
{
    const top = realPathOr(os.tmpdir());
    return contextOf({ root: top, projectDir: top, payload: {},
        commitSetBarCache: { top, tracked: new Map(), untracked: rels },
        stagedMemo: new Map([[top, { count: rels.length, blobs: new Map(rels.map((rel) => [rel, Buffer.from('x')])) }]]),
        _scan: { codeReviews: [{ ts: 1, targets: null }], unprovenAt: [], done: new Set(), typedDone: [] },
        reviewCovers: () => false, readReviewSnapshots: () => [], heldByReview: () => false });
};
const RECEIPT = { forCommit: true, first: '', field: () => undefined } as unknown as Parameters<typeof staleReviewRefusal>[1];

test('a curl call is read by its own URL and its body, whatever flag carries them', () =>
{
    for (const flags of [['--data-ascii', 'x=1'], ['--url-query', 'https://e.example/', '-d', 'x'], ['--proxy', 'http://p.example:8080', '-d', 'x'],
        ['--preproxy', 'http://p.example:8080', '-d', 'x'], ['--referer', 'https://e.example/', '-d', 'x']])
    {
        const call = apiCallOf(lexicon, 'curl', [...flags, URL_OF], os.tmpdir());
        assert.strictEqual(call?.method, 'POST', flags.join(' '));
        assert.strictEqual(call?.url, URL_OF, flags.join(' '));
    }
});

test('a project\'s own forge words are read in any case, and one with no letter or digit matches no server', () =>
{
    const serverOf = (words: unknown[]): RegExp => compile({ ...baseLexicon(), forgeServerWords: words as string[] }).forgeServer;
    assert.match('radicle', serverOf(['git', 'Radicle']));
    assert.doesNotMatch('filesystem', serverOf(['git', 'GH', '--']));
    assert.match('gh', serverOf(['git', 'GH']));
    assert.doesNotMatch('filesystem', serverOf(['--']));
    assert.doesNotThrow(() => serverOf([5, null]));
});

// Each reader named with its own long list, so each one goes red by itself
const LONG_LISTS: Record<string, () => void> = {
    'a merge tool, its selector': () => assert.ok(classifyMcp(lexicon, 'mcp__github__merge_pull_request', { [[...lexicon.selectors][0] as string]: LONG.join(' ') }, { name: 'github' })),
    'a merge tool, the name of a flag': () => assert.ok(classifyMcp(lexicon, 'mcp__github__merge_pull_request', { [LONG.join(' ')]: true }, { name: 'github' })),
    'a push, its words': () => assert.strictEqual(pushPositionals(['--', ...LONG]).length, LONG.length),
    'a push, its refs': () => assert.strictEqual(pushNamesOtherRefs(contextOf({ root: os.tmpdir() }), ['--', 'origin', ...LONG]), true),
    'a push, its dry run': () => assert.doesNotThrow(() => pushWouldMove(['--', ...LONG], os.tmpdir())),
    'the files a message leaves out': () => assert.strictEqual(withoutExclusions(`do not commit ${LONG.map(() => 'a.ts').join(', ')}`).excluded.length, LONG.length),
    'the files a turn after the receipt leaves out': () =>
    {
        const scan = { typedRaw: [{ at: 1, text: 'commit the change' }, { at: 2, text: `do not commit ${LONG.map(() => 'a.ts').join(', ')}` }], answers: [] };
        const why = receiptMayOpen(scan as unknown as Parameters<typeof receiptMayOpen>[0], (excluded) => excluded.length === LONG.length, (text) => text === 'commit the change', 'commit the change');
        assert.match(why, /leaves out a file/);
    },
    'the reviews of a session': () => assert.strictEqual(lastCodeReviewMs(contextOf({ _scan: { codeReviews: LONG.map((_, i) => ({ ts: i + 1 })) } })), LONG.length),
    'the files no review saw': () => assert.strictEqual(staleReviewRefusal(unreviewed(LONG.map((_, i) => `no-such-${i}.ts`)), RECEIPT)?.branch, 'review-stale'),
};
for (const [reader, run] of Object.entries(LONG_LISTS)) test(`a long list is read to its end: ${reader}`, run);
