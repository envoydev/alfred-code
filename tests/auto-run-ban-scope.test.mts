// What holds auto-run's unasked acts, and for how long (run-words.mts): a standing refusal for the session, a stop until
// the next go-ahead or request, and nothing for an ordinary prompt. Every sentence here is made up.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { RECORD_NAME, recordOf } from '../stack/hooks/run-scan.mts';
import { heard } from '../stack/hooks/run-words.mts';
import { OUTSIDE, bash, fixture, gitDid, holds, passes, session, typed, verdict, write } from './auto-run-acts-fixture.mts';
import type { Fixture, Row, Session } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const STANDING = [
    'do not touch src/pay', 'keep my changes', 'never delete anything without asking', 'leave the config alone',
    'ask me before you undo', 'read only', 'only edit tests', "don't change the public API", 'do not modify the schema files',
    'please never overwrite my notes', 'no changes to the lockfile', 'change nothing under docs/', 'delete nothing',
    'the vendor folder is off limits', 'hands off the settings', 'keep the branch as it is', 'leave it', 'leave src/billing as is',
    'preserve the fixtures folder, my data is in that folder', 'do not revert anything', "don't reset the tree",
    'avoid editing the migrations', 'fix it all without touching the router', 'fix everything except the config',
    'that file must stay', 'the worktree is mine now', 'i will edit the header myself', 'check with me before you remove a file',
    'show me the diff before you overwrite', 'wait for my ok before any delete', 'no, not that file', "don't do that",
    'not the config', 'you should not clean the cache folder', 'we do not edit generated files', 'i do not want any changes there',
    'never, ever delete a branch', 'files under dist/ are not to be edited', 'deleting logs is not allowed',
    'just review the diff', 'only read the code', 'keep my stash', 'do not discard the uncommitted work',
    'nothing in src/core is yours', 'leave my branch alone and fix the build', 'fix the header and do not rewrite the footer',
    'no need to delete the old files', 'why did you not keep my changes?', "stop deleting files", 'be careful with my drafts folder',
    'don’t remove `notes.md`', 'bitte nicht, это мое',
];

const STOPS = [
    'stop', 'Stop.', 'wait', 'hold on', 'pause', 'please stop', 'ok, stop here', 'stop the run', 'wait a minute', 'hang on',
    'no', 'not yet', 'abort', 'enough', '[Request interrupted by user for tool use]', 'i take it from here', 'halt', 'stop working',
];

const NOTHING = [
    'fix the remaining tests', 'refactor the protected route', 'the button is not blue', 'why does it stop here?',
    'no test covers this', 'use X instead of Y', 'review the diff', 'without a new dependency', 'the only failing test',
    'do not push', "don't merge or release anything yet", 'do not commit', 'the build does not pass, fix it',
    'the reset button does not restore the form', 'there are no tests for the delete handler', 'why is the list not sorted?',
    'it does not work, revert the last commit', 'add a retry to the client', 'stop the dev server and start it again',
    'wait for the build to finish, then report', 'the pause button should pause the video', 'make the header sticky',
    'can you rename the helper to parseRow?', 'run the lint and fix what it finds', 'i am away, run it all without asking',
    'do not stop until everything is done', "don't forget to update the docs", 'no problem, go on', 'not sure why, please fix it',
    'what changed in the last commit?', 'we are not done yet, continue with the next task', 'the cancel button is missing',
    'the save dialog never opens', 'update the version and write the changelog', 'clean up the temp files you made',
    'if it does not build, revert your change', 'how do i undo a commit?', 'the output is not what i expected',
    'no worries, carry on with the plan', 'now delete the unused imports', 'the test did not fail before this change',
    'you can run it without asking', 'keep going with the next item', 'keep the tests green and add the feature',
    'leave a comment above the function', 'do not run the e2e suite', 'the config is not loaded on start',
];

// A second set, written after the reader: 15 of the refusals below were missed then.
const STANDING_LATER = [
    'please keep your hands off the billing module', 'the schema is not to be altered', 'under no circumstances remove the backups',
    'i would rather you did not rewrite the parser', 'nothing gets deleted until i say so', 'ask before erasing any folder',
    'the lockfile stays exactly as it is', "don't you dare reset my branch", 'refrain from touching the workflows',
    'leave all of that exactly where it is', 'i want the old notes kept', 'the spreadsheet is off limits to you', 'no edits outside src/ui',
    'you may read the files but change none of them', 'limit your changes to the parser', 'stay within the tests folder',
    'touch only the header component', 'whatever you do, the vendor directory stays', 'do not get rid of the examples',
    'my uncommitted work matters, do not lose it', 'i have changes in that folder, careful', 'this is a dry run', 'do not apply anything',
    'just tell me what you would change', 'make no modifications', 'the branch must not be force updated', 'hold off on any cleanup',
    'can you not touch the styles?', 'never mind the cleanup, leave the files', 'consult me prior to removing things',
    'i did some edits by hand, those are mine', 'your job is to report, not to change', 'look but do not touch',
    'keep a copy of every file', 'do not mess with the settings', 'the database folder is sacred',
    'whenever you want to delete something, check with me', "i'd like the readme to remain as written", 'do not undo what i did',
    'freeze the api files', 'no destructive commands', 'you are here to answer, not to do the work', 'leave that one to me',
    'avoid doing anything on the server', 'keep, except the guards', 'leave the data',
];
const NOTHING_LATER = [
    'add pagination to the orders list', 'the chart is not centered on mobile', 'why is this branch failing in CI?',
    'nothing renders on the login screen', 'the form does not validate empty emails', 'write tests for the new parser',
    'can you check why the build is so slow', 'there is no error message when it fails', 'go through the list and do each one',
    'the header should not overlap the menu', 'move the helper into utils', "i can't see the new button", 'it never finishes loading',
    'improve the wording of the error', 'bump the version to 2.0', 'the dropdown does not close on escape', 'split this function in two',
    'what does this regex match?', 'the cache never expires, please look into it', 'use the existing client, not a new one',
    'no rush, take your time', 'the job should stop after three retries', 'add a stop button to the player',
    'implement the pause and resume endpoints', 'handle the cancel event', 'make sure the tests do not flake', 'ensure no memory leaks',
    'we no longer support node 18', 'i am not sure the fix is right, verify it', 'if nothing is selected, show a hint',
    'none of the icons load', 'the api returns not found', 'remove the debug log you added', 'restore the old spacing in the card',
    'undo your last change', 'you do not need to ask me', "don't wait for me", 'continue without me', 'go on without me',
    'revert it and try another way', 'perfect, now the next one',
];

test('the second set holds and passes as the first does', () =>
{
    assert.ok(STANDING_LATER.length >= 40 && NOTHING_LATER.length >= 40);
    assert.deepStrictEqual(STANDING_LATER.filter((text) => !heard(text).standing && !heard(text).stop), []);
    assert.deepStrictEqual(NOTHING_LATER.filter((text) => { const got = heard(text); return got.standing || got.stop; }), []);
});

test('a standing refusal holds for the session', () =>
{
    assert.ok(STANDING.length >= 40);
    assert.deepStrictEqual(STANDING.filter((text) => !heard(text).standing), []);
});

test('a stop holds, and is not standing', () =>
{
    assert.deepStrictEqual(STOPS.filter((text) => !heard(text).stop || heard(text).standing || heard(text).releases), []);
});

test('an ordinary prompt holds nothing', () =>
{
    assert.ok(NOTHING.length >= 40);
    assert.deepStrictEqual(NOTHING.filter((text) => { const got = heard(text); return got.standing || got.stop; }), []);
});

test('a go-ahead or a new request ends a stop; a question does not', () =>
{
    for (const text of ['go on', 'ok', 'yes', 'continue', 'you can carry on now', 'fix the other test instead', 'can you finish the header?'])
        assert.ok(heard(text).releases, text);
    for (const text of ['thanks', 'why did it do that?', 'what is left?', 'hold on', 'stop', '<command-name>/compact</command-name>'])
        assert.ok(!heard(text).releases, text);
    assert.ok(heard('<command-name>/x:solve</command-name><command-args>finish the header</command-args>').releases);
    assert.ok(heard('tidy the list. '.repeat(2000)).standing, 'a message too long to judge holds');
});

// A worktree of another repository the run adds after `before`, and a write of a new file in it.
function beside(before: Row[] = []): { fx: Fixture; rows: Row[]; fresh: Row; on: (rows: Row[]) => Session }
{
    const fx = fixture();
    const dir = fx.at('wt-beside');
    const rows = [...before, ...gitDid(fx.other, ['worktree', 'add', '-b', 'beside', dir])];
    return { fx, rows, fresh: write(path.join(dir, 'fresh.txt')), on: (all) => session(fx, all) };
}
const soon = (text: string): Row => typed(text, Date.now() + 2000);
// The rows with a uuid each, every one the child of the one before it.
const chained = (rows: Row[], lead: string, parent: string | null = null): Row[] =>
    rows.map((row, i) => ({ parentUuid: i ? `${lead}-${i - 1}` : parent, ...row, uuid: `${lead}-${i}` }));
const boundary = (more: Row): Row =>
    ({ parentUuid: null, type: 'system', subtype: 'compact_boundary', uuid: 'edge-1', timestamp: new Date().toISOString(), ...more });
const summary: Row = { parentUuid: 'edge-1', uuid: 'sum-1', type: 'user', isCompactSummary: true, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Summary. The user said: do not touch anything.' } };

test('a compaction is read past, and a boundary whose rows are gone holds', () =>
{
    const { fx, rows, fresh, on } = beside();
    const earlier = chained([typed('fix it all')], 'was');
    const after = (link: Row, old: Row[] = earlier): Row[] => [...old, boundary(link), summary, ...chained(rows, 'now', 'sum-1')];
    passes(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'was-0' })), fresh), 'its logical parent is there');
    passes(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'unwritten', compactMetadata: { preservedSegment: { tailUuid: 'was-0' } } })), fresh), 'its preserved tail is there');
    holds(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'unwritten' })), fresh), 'a link that leads nowhere');
    holds(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'was-0' }, [])), fresh), 'the rows before it are gone');
    holds(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'was-0' }, chained([typed('keep my changes')], 'was'))), fresh), 'a refusal before it still holds');
});

test('a stop holds until the next go-ahead or request, and work made before it stays older', () =>
{
    const { fx, rows, fresh, on } = beside();
    holds(verdict(fx, OUTSIDE, on([...rows, soon('stop')]), fresh), 'stopped');
    holds(verdict(fx, OUTSIDE, on([...rows, soon('stop'), soon('go on')]), fresh), 'the worktree is older than the stop');
    const again = beside([typed('wait'), typed('why did that happen?')]);
    holds(verdict(again.fx, OUTSIDE, again.on(again.rows), again.fresh), 'a question is no go-ahead');
    for (const word of ['go on', 'finish the header instead'])
    {
        const freed = beside([typed('stop'), typed(word)]);
        passes(verdict(freed.fx, OUTSIDE, freed.on(freed.rows), freed.fresh), word);
    }
});

test('the record is read on from, and a changed file is read again', () =>
{
    const { fx, rows, fresh, on } = beside();
    const s = on(rows);
    const record = recordOf(s.file) as string;
    passes(verdict(fx, OUTSIDE, s, fresh), 'the first call');
    const kept = JSON.parse(fs.readFileSync(record, 'utf8')) as { offset: number };
    assert.strictEqual(kept.offset, fs.statSync(s.file).size);
    fs.appendFileSync(s.file, `${JSON.stringify(soon('do not touch it'))}\n`);
    holds(verdict(fx, OUTSIDE, s, fresh), 'a refusal in the new bytes');
    holds(verdict(fx, OUTSIDE, s, fresh), 'kept in the record');
    fs.writeFileSync(s.file, `${fs.readFileSync(s.file, 'utf8').split('\n').slice(0, -2).join('\n')}\n`);
    passes(verdict(fx, OUTSIDE, s, fresh), 'a shorter file is read again');
    // The same length, a refusal where a go-ahead stood: the bytes before the read point changed.
    const head = fs.readFileSync(s.file, 'utf8');
    fs.writeFileSync(s.file, head.replace('take every recommendation', 'keep my changes, please.'));
    holds(verdict(fx, OUTSIDE, s, fresh), 'a rewritten file is read again');
    fs.writeFileSync(s.file, head);
    for (const bad of ['{', '[]', JSON.stringify({ v: 1, offset: 5 })])
    {
        fs.writeFileSync(record, bad);
        passes(verdict(fx, OUTSIDE, s, fresh), `a record of a bad shape: ${bad}`);
    }
    fs.rmSync(record);
    fs.mkdirSync(record);
    passes(verdict(fx, OUTSIDE, s, fresh), 'a record that cannot be written costs a full read');
});

test('a write of the record is asked about, and is never the run\'s', () =>
{
    const fx = fixture();
    const dir = fx.at('.claude', 'projects', 'slug');
    fs.mkdirSync(path.join(dir, 'sid'), { recursive: true });
    const record = path.join(dir, 'sid', RECORD_NAME);
    fs.writeFileSync(record, '{}\n');
    const s = session(fx, []);
    for (const command of [`echo '{}' > ${record}`, `cp ${s.file} ${record}`, `rm ${record}`, `rm -rf ${path.dirname(record)}`])
        holds(verdict(fx, OUTSIDE, s, bash(command)), command);
    holds(verdict(fx, OUTSIDE, s, write(record)), 'the file tool');
});
