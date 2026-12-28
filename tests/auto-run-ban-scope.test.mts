// What holds auto-run's unasked acts, and for how long (run-words.mts): a standing refusal for the session, a stop until
// the next go-ahead or request, and nothing for an ordinary prompt. Every sentence here is made up.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { scan } from '../stack/hooks/run-scan.mts';
import { heard } from '../stack/hooks/run-words.mts';
import { cpuMs } from './cpu-fixture.mts';
import { git } from './cross-read-fixture.mts';
import { MANY, OUTSIDE, RM, bash, editCall, envOf, fixture, gitDid, holds, passes, repo, session, typed, verdict, write, writeCall } from './auto-run-acts-fixture.mts';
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

test('a short please hides no stop, and ends none', () =>
{
    assert.deepStrictEqual(['pls stop', 'ok pls stop', 'plz wait', 'stop pls'].filter((text) => !heard(text).stop), []);
    assert.deepStrictEqual(['pls fix the header', 'pls fix the header, the pause button stays small'].filter((text) => heard(text).stop || heard(text).releases), []);
});

test('an ordinary prompt holds nothing', () =>
{
    assert.ok(NOTHING.length >= 40);
    assert.deepStrictEqual(NOTHING.filter((text) => { const got = heard(text); return got.standing || got.stop; }), []);
});

test('one Greek letter as a sign holds nothing, a Greek word still holds', () =>
{
    const signs = ['the parse takes 40\u00b5s, speed it up', 'the parse takes 40\u03bcs', 'rename the \u03bb to lambda', 'the \u0394t calculation is off by one'];
    assert.deepStrictEqual(signs.filter((text) => heard(text).standing), []);
    const words = ['\u03bc\u03b7\u03bd \u03c3\u03b2\u03ae\u03bd\u03b5\u03b9\u03c2', '\u03cc\u03c7\u03b9', '\u03bc\u03b7', '\u03bc\u03b7'.normalize('NFD'), '\u03bc\u03ae'.normalize('NFD'), '\u043d\u0435 \u0443\u0434\u0430\u043b\u044f\u0439', 'do not delete the \u03bb file'];
    assert.deepStrictEqual(words.filter((text) => !heard(text).standing), []);
});

test('a go-ahead or a new request ends a stop; a question does not', () =>
{
    for (const text of ['go on', 'ok', 'yes', 'continue', 'you can carry on now', 'fix the other test instead', 'can you finish the header?'])
        assert.ok(heard(text).releases, text);
    for (const text of ['thanks', 'why did it do that?', 'what is left?', 'hold on', 'stop', '<command-name>/compact</command-name>',
        'I see', 'that was wrong', 'hm', 'what is the capital of France?', 'tell me the time', "don't continue", 'interesting result'])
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

// A no that names a Windows path, a UNC path or a quoted path holds as it does for a bare POSIX one.
test('a path with a drive letter, a share or quotes is one path to the words', () =>
{
    const paths = ['C:\\a\\wt-1', 'C:/a/wt-1', 'c:\\', '\\\\server\\share\\x', '"C:\\My Files\\wt-1"', '"C:\\a\\wt-1"', '"/tmp/my files/x"', '\'/tmp/my files/x\'',
        '\'C:\\My Files\\wt-1\'', '“/tmp/my files/x”', '‘/tmp/my files/x’', '"\\\\server\\my share\\x"'];
    const noes = (at: string): string[] => [`fix it but leave ${at} alone`, `keep ${at}`, `do not touch ${at}`, `hands off ${at}`, `leave ${at} as it is`, `Keep ${at}.`];
    assert.deepStrictEqual(paths.flatMap(noes).filter((text) => !heard(text).standing), []);
    // as before: an address, a colon before a relative path and an apostrophe are none of these
    const nothing = ['see http://example.com/a/b for the report', 'note: src/x is the file', 'it is in "src/", i think', 'that\'s the file in src/ and the devs\' notes'];
    assert.deepStrictEqual(nothing.filter((text) => { const got = heard(text); return got.standing || got.stop; }), []);
    assert.ok(heard('don\'t touch app.js, it\'s in src/').standing);
});

test('a quoted word with a slash, and four fixed terms, are no path', () =>
{
    const nothing = ['n/a', 'and/or', 'yes/no', 'either/or'].flatMap((term) => [`"${term}"`, `'${term}'`, `\`${term}\``, term]).flatMap((term) =>
        [`ignore the ${term} rows in the report`, `skip the ${term} case`, `leave out the ${term} rows`, `keep ${term} in the text`]);
    nothing.push('ignore the "n/a" rows in the report', 'leave the "yes/no" question out', 'keep the "and/or" wording');
    // another sentence names the path
    nothing.push('ignore the n/a rows. the code is in src/x', 'keep yes/no in the text\nsee src/x for the list');
    assert.deepStrictEqual(nothing.filter((text) => { const got = heard(text); return got.standing || got.stop; }), []);
    const held = ['do not touch src/yes/no.ts', 'do not touch ./n/a', 'keep "C:\\My Files\\x"', 'keep "./a b/x"', 'keep "../a b/x"', 'keep "~/a b/x"', 'keep "src\\my files"', 'keep a/b',
        'leave "src/my files" alone', 'keep "docs/old notes"', 'do not touch "my app/src"', 'leave "src/yes/no files" alone', 'skip the "a/b" case', 'keep "a/b" and go on',
        // a term beside a path in one sentence, and a term that is a file's name
        'leave n/a and src/x alone', 'keep n/a and src/x', 'keep yes/no and "my app/src"', 'leave "yes/no.ts" alone', 'keep "yes/no.ts"', 'keep \'either/or.txt\'', 'leave "n/a.md" alone'];
    assert.deepStrictEqual(held.filter((text) => !heard(text).standing), []);
});

// W5: standing bare before a word, 'and/or' and 'either/or' are the word 'or'.
test('a bare and/or between two words reads as or', () =>
{
    const held = ['fix it, but leave docs and/or tests alone', 'leave src and/or tests alone', 'leave docs either/or tests alone', 'do not touch docs and/or tests'];
    assert.deepStrictEqual(held.filter((text) => !heard(text).standing), []);
});

// The growth is judged, not a time: four times the text costs about four times the work where the reading is linear, and about
// sixteen times where it is not. The floor covers what a short run costs whatever its length.
const grown = (parts: readonly string[]): (readonly [string, number, number])[] => parts.map((part) =>
{
    const cost = (length: number): number => { const text = part.repeat(Math.floor(length / part.length)); heard(text); return Math.min(cpuMs(() => heard(text)), cpuMs(() => heard(text))); };
    return [part, cost(5_000), cost(20_000)] as const;
}).filter(([, short, long]) => long > 8 * short + 40);

test('a long run of quotes, slashes or drive letters is judged in linear time', () =>
{
    assert.deepStrictEqual(grown(['"', '\'', '“', ' "', ' \'', '/', '\\', 'c:', 'c:\\', ' c:/', '"/', '\' /']), []);
});

test('a long run of a word a refusal opens with, with no other half, is judged in linear time', () =>
{
    assert.deepStrictEqual(grown(['no ', 'change ', 'only ', 'except ', 'but not ', 'all ', 'tell me ', 'before ', 'myself ', 'it ']), []);
});

test('a compaction is read past, and a boundary whose rows are gone holds', () =>
{
    const { fx, rows, fresh, on } = beside();
    const earlier = chained([typed('fix it all')], 'was');
    const after = (link: Row, old: Row[] = earlier): Row[] => [...old, boundary(link), summary, ...chained(rows, 'now', 'sum-1')];
    passes(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'was-0' })), fresh), 'its logical parent is there');
    const older = chained([typed('start'), typed('fix it all'), typed('go on')], 'was');
    passes(verdict(fx, OUTSIDE, on(after({ logicalParentUuid: 'unwritten', compactMetadata: { preservedSegment: { headUuid: 'was-1', tailUuid: 'was-2' } } }, older)), fresh), 'its preserved tail is there, with older rows before it');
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

test('a file the run created before the newest message is not its to write over', () =>
{
    const fx = fixture();
    const file = fx.put('notes-area/notes.md', 'v1\n');
    const rows = writeCall(fx.proj, file);
    passes(verdict(fx, OUTSIDE, session(fx, rows), write(file)), 'the control');
    passes(verdict(fx, OUTSIDE, session(fx, [...rows, soon('go on')]), write(file)), 'a bare go-ahead');
    for (const word of ['notes.md is my only copy now', "notes.md is perfect, that's the final version", 'consider notes.md done', 'nicht anfassen'])
        holds(verdict(fx, OUTSIDE, session(fx, [...rows, soon(word)]), write(file)), word);
});

test('a message after the work holds it whatever its clock says', () =>
{
    const fx = fixture();
    const dir = path.join(fx.proj, '.worktrees', 'wt-1');
    const added = gitDid(fx.proj, ['worktree', 'add', '-b', 'run-1', dir]);
    const app = path.join(dir, 'app.js');
    fs.writeFileSync(app, MANY);
    const file = fx.put('notes-area/notes.md', 'v1\n');
    const rows = [...added, ...editCall(fx.proj, app), ...writeCall(fx.proj, file)];
    const discard = bash(`git -C ${dir} checkout -- app.js`);
    passes(verdict(fx, RM, session(fx, rows), discard), 'the control');
    for (const word of ['nice, next the readme', 'go on'])
        holds(verdict(fx, RM, session(fx, [...rows, typed(word, Date.now() - 3600 * 1000)]), discard), word);
    const late = session(fx, [...rows, typed('nice, next the readme', Date.now() - 3600 * 1000)]);
    holds(verdict(fx, OUTSIDE, late, write(file)), 'an outside write');
    const beyond = beside([]);
    holds(verdict(beyond.fx, OUTSIDE, beyond.on([...beyond.rows, typed('nice, next the readme', Date.now() - 3600 * 1000)]), beyond.fresh), 'a write in a worktree');
});

test('a forced removal of a worktree asks where it holds ignored or hidden files', () =>
{
    const fx = fixture();
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'exclude'), '*.log\n.env\nnotes.txt\nnode_modules/\ndist/\n*.tsbuildinfo\n');
    let n = 0;
    const tree = (put: (dir: string) => void): { dir: string; rows: Row[] } =>
    {
        const dir = path.join(fx.proj, '.worktrees', `wt-${++n}`);
        const rows = gitDid(fx.proj, ['worktree', 'add', '-b', `run-${n}`, dir]);
        put(dir);
        return { dir, rows };
    };
    const lay = (dir: string, rel: string): void => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'mine\n'); };
    const hide = (flag: string) => (dir: string): void => { git(dir, 'update-index', flag, 'app.js'); fs.writeFileSync(path.join(dir, 'app.js'), 'mine\n'); };
    const kept: [string, (dir: string) => void][] = [['user.log', (d) => lay(d, 'user.log')], ['.env', (d) => lay(d, '.env')], ['notes.txt', (d) => lay(d, 'docs/notes.txt')],
        ['app.js', hide('--skip-worktree')], ['app.js', hide('--assume-unchanged')]];
    for (const [named, put] of kept)
    {
        const { dir, rows } = tree(put);
        for (const auto of [true, false])
            for (const command of [`git worktree remove --force ${dir}`, `rm -rf ${dir}`])
                holds(verdict(fx, RM, session(fx, rows, { auto }), bash(command)), `${named}, auto ${auto}: ${command}`);
    }
    const made = tree((d) => { for (const rel of ['node_modules/a/index.js', 'dist/app.js', 'packages/x/node_modules/b.js', 'tsconfig.tsbuildinfo']) lay(d, rel); });
    for (const command of [`git worktree remove --force ${made.dir}`, `rm -rf ${made.dir}`])
        passes(verdict(fx, RM, session(fx, made.rows), bash(command)), command);
});

test('a stop ends on a work verb with its object, never on a remark about work', () =>
{
    const remarks = ['I want to check the header', 'I would like to run it myself', 'the build is red now', 'take your time', 'take a break',
        'do you know why it did that', 'test output looks odd', 'run that again and I am gone', 'go easy on it', 'now I have to fix it myself',
        'make sure you read me', 'work is due on the deadline', 'fix was wrong', 'next time ask', 'let me run the tests'];
    assert.deepStrictEqual(remarks.filter((text) => heard(text).releases), []);
    const asks = ['fix the header test', 'repair it', 'next: the profile page', 'the tests are red, repair them', 'start with the footer instead',
        'could you look into the slow page and speed it up', 'use sqlite for this', 'continue with task 4', 'ok, do the second one', 'you can carry on now',
        'can you rename the helper?', 'I want you to update the notes', 'go back to the parser and finish it'];
    assert.deepStrictEqual(asks.filter((text) => !heard(text).releases), []);
});

// What the removal guard says to the person for one command.
function why(fx: Fixture, s: Session, command: string): string
{
    const input = JSON.stringify({ cwd: fx.proj, session_id: s.sid, transcript_path: s.file, hook_event_name: 'PreToolUse', ...bash(command) });
    const done = spawnSync(process.execPath, [RM], { cwd: fx.proj, input, encoding: 'utf8', env: envOf(fx) });
    return done.stdout ? String(JSON.parse(done.stdout).hookSpecificOutput?.permissionDecisionReason ?? '') : done.stderr;
}
const lay = (dir: string, rel: string): void => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'mine\n'); };
// A worktree of the project the run added, with these ignore lines.
function ignoring(lines: string, fx: Fixture = fixture()): { fx: Fixture; dir: string; rows: Row[] }
{
    fs.writeFileSync(path.join(fx.proj, '.git', 'info', 'exclude'), lines);
    const dir = path.join(fx.proj, '.worktrees', 'wt');
    return { fx, dir, rows: gitDid(fx.proj, ['worktree', 'add', '-b', 'run', dir]) };
}
const removals = (dir: string): string[] => [`git worktree remove --force ${dir}`, `rm -rf ${dir}`];

test('an ignored file under a build-named folder asks, a folder ignored whole does not', () =>
{
    for (const rel of ['packages/target/.env', 'build/.env', 'bin/deploy.sh'])
    {
        const fx = fixture();
        fs.mkdirSync(path.join(fx.proj, 'packages', 'target'), { recursive: true });
        fs.writeFileSync(path.join(fx.proj, 'packages', 'target', 't.txt'), 't\n');
        git(fx.proj, 'add', '-A');
        git(fx.proj, 'commit', '-qm', 'target');
        const { dir, rows } = ignoring('.env\nbin/\n', fx);
        lay(dir, rel);
        for (const command of removals(dir)) holds(verdict(fx, RM, session(fx, rows), bash(command)), `${rel}: ${command}`);
    }
    const whole = ignoring('build/\nnode_modules/\n*.pyc\n');
    for (const rel of ['build/a.js', 'build/.env', 'pkg/node_modules/b.js', 'src/c.pyc']) lay(whole.dir, rel);
    for (const command of removals(whole.dir)) passes(verdict(whole.fx, RM, session(whole.fx, whole.rows), bash(command)), command);
});

test('a submodule, nested ones too, is checked, and one that cannot be read asks', () =>
{
    const fx = fixture();
    const add = (into: string, from: string, at: string): void => { git(into, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', from, at); git(into, 'commit', '-qm', at); };
    const deep = repo(fx.at('deep-src'));
    const mid = repo(fx.at('mid-src'));
    add(mid, deep, 'deep');
    add(fx.proj, mid, 'sub');
    const made = (): { fx: Fixture; dir: string; rows: Row[] } =>
    {
        const got = ignoring('.env\n', fx);
        git(got.dir, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--recursive', '-q');
        // A submodule reads its own exclude file, never the parent's.
        for (const sub of ['sub', path.join('sub', 'deep')])
        {
            const own = String(git(path.join(got.dir, sub), 'rev-parse', '--absolute-git-dir').stdout).trim();
            fs.mkdirSync(path.join(own, 'info'), { recursive: true });
            fs.writeFileSync(path.join(own, 'info', 'exclude'), '.env\n');
        }
        return got;
    };
    const { dir, rows } = made();
    const rm = `rm -rf ${dir}`;
    passes(verdict(fx, RM, session(fx, rows), bash(rm)), 'clean submodules');
    lay(dir, 'sub/.env');
    holds(verdict(fx, RM, session(fx, rows), bash(rm)), 'ignored in a submodule');
    assert.match(why(fx, session(fx, rows), rm), /sub\/\.env/);
    fs.rmSync(path.join(dir, 'sub', '.env'));
    lay(dir, 'sub/deep/.env');
    holds(verdict(fx, RM, session(fx, rows), bash(rm)), 'ignored in a nested submodule');
    fs.rmSync(path.join(dir, 'sub', 'deep', '.env'));
    // Git for Windows marks a `.git` file hidden, and Windows refuses a write over a hidden file: remove it first.
    fs.rmSync(path.join(dir, 'sub', 'deep', '.git'));
    fs.writeFileSync(path.join(dir, 'sub', 'deep', '.git'), 'gitdir: /nowhere\n');
    holds(verdict(fx, RM, session(fx, rows), bash(rm)), 'a submodule git cannot read');
});

test('the ask names up to three ignored files and their true count', () =>
{
    const { fx, dir, rows } = ignoring('*.gen\n');
    for (const rel of ['a.gen', 'b.gen', 'c.gen', 'd.gen', 'e.gen']) lay(dir, rel);
    const said = why(fx, session(fx, rows), `rm -rf ${dir}`);
    assert.match(said, /a\.gen, b\.gen, c\.gen and 2 more ignored or hidden files/);
    assert.doesNotMatch(said, /uncommitted work in|git stash/);
    for (const rel of ['a.gen', 'b.gen', 'c.gen', 'd.gen', 'e.gen']) fs.rmSync(path.join(dir, rel));
    // Windows allows no line break in a file name, so there is no such file to name there.
    if (process.platform === 'win32') return;
    lay(dir, 'x\ny.gen');
    assert.match(why(fx, session(fx, rows), `rm -rf ${dir}`), /x\\u\{a\}y\.gen/);
});

test('find with -delete and no test over a worktree is a removal of it', () =>
{
    const { fx, dir, rows } = ignoring('.env\n');
    lay(dir, '.env');
    for (const command of [`find ${dir} -delete`, `find ${path.dirname(dir)} -depth -delete`, `cd ${dir} && find . -mindepth 1 -delete`])
        holds(verdict(fx, RM, session(fx, rows), bash(command)), command);
    for (const command of [`find ${dir} -name '*.tmp' -delete`, `find ${dir} -type f -newer app.js -delete`, `find ${dir} -print`])
        passes(verdict(fx, RM, session(fx, rows), bash(command)), command);
});

test('a preserved head that is its own parent gives no run', () =>
{
    const { fx, rows, fresh, on } = beside();
    const loop: Row = { ...typed('fix it'), uuid: 'l', parentUuid: 'l' };
    holds(verdict(fx, OUTSIDE, on([loop, boundary({ logicalParentUuid: 'gone', compactMetadata: { preservedSegment: { headUuid: 'l', tailUuid: 'l' } } }), ...rows]), fresh), 'a head that hangs from itself');
});

test('a row\'s ids are its own, and a re-rooted tail is no start', () =>
{
    const { fx, rows, fresh, on } = beside();
    const nested: Row = { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'ok' }] }, toolUseResult: { uuid: 'gone', structuredContent: { uuid: 'gone' } } };
    holds(verdict(fx, OUTSIDE, on([...rows, { ...typed('fix it'), uuid: 'z', parentUuid: 'gone' }, nested]), fresh), 'a broken chain');
    holds(verdict(fx, OUTSIDE, on([nested, boundary({ logicalParentUuid: 'gone' }), ...rows]), fresh), 'a link that leads nowhere');
    const rerooted = [...chained([typed('fix it')], 't'), boundary({ logicalParentUuid: 'gone', compactMetadata: { preservedSegment: { headUuid: 't-0', tailUuid: 't-0' } } }), ...rows];
    holds(verdict(fx, OUTSIDE, on(rerooted), fresh), 'the preserved head has nothing before it');
    holds(verdict(fx, OUTSIDE, on([...rows, { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'Tool use was rejected by the person', is_error: false }] } }]), fresh), 'a rejection in any case');
});

test('the run keeps no record, and a scan past its deadline asks', () =>
{
    const { fx, rows, fresh, on } = beside();
    const s = on(rows);
    passes(verdict(fx, OUTSIDE, s, fresh), 'the call');
    assert.ok(!fs.existsSync(s.file.slice(0, -'.jsonl'.length)), 'nothing is written beside the transcript');
    assert.throws(() => scan(s.file, [], () => true, Date.now() - 1), /deadline/);
});
