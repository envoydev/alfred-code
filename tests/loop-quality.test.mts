// loop-quality.test.mts - the one quality loop: what a part loads, the rules that moved, and what the files may not say.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { outcomeParts, reviewsAsked } from '../stack/hooks/hook-prelude-review.mts';
import { PARTS } from '../stack/hooks/quality-args.mts';
const SKILL = path.join(import.meta.dirname, '..', 'stack', 'skills', 'loop-quality');
const read = (rel: string): string => fs.readFileSync(path.join(SKILL, rel), 'utf8');
const bytes = (...files: string[]): number => files.reduce((sum, f) => sum + Buffer.byteLength(read(f)), 0);
const SHARED = ['SKILL.md', 'references/loop-mechanics.md', 'references/anti-gaming-sweep.md'];
// The old skill's body and the references its every run read, in bytes at v3.28.0.
const OLD: Record<string, number> = { 'architecture-quality': 30456, 'code-quality': 27755, 'test-coverage-quality': 20349 };

// The bar counts what a run of one part always reads. It leaves out `references/workspace-run.md`, which a run of several units, of a
// project below the folder, with a `current` architecture or `absent` tests unit, or resumed, reads too.
test('one part loads at most 110% of what its old skill loaded', () =>
{
    for (const [part, old] of Object.entries(OLD))
    {
        const now = bytes(...SHARED, `references/${part}.md`);
        assert.ok(now <= Math.floor(old * 1.1), `${part}: ${now} bytes, at most ${Math.floor(old * 1.1)}`);
    }
});
// The stamp's path, its owner and the refused write stand in the reference, which a run of small fixes alone would not read.
test('a DELEGATED run reads how the stamp is written before its first one', () =>
{
    const [, modes = ''] = read('SKILL.md').split('## Execution modes');
    const said = modes.indexOf('Before the first stamp, Read step 4 of `references/substantial-tier.md`.');
    assert.ok(said >= 0 && said < modes.indexOf('APPROVAL` stamp'), 'named before the stamp is');
    assert.match(read('references/substantial-tier.md'), /4\. \*\*Stamp the approval\*\*, in four parts:/);
});
test('the stops are templates, and the references hold theirs', () =>
{
    assert.strictEqual(askBlocks(read('SKILL.md')).length, 6);
    assert.strictEqual(askBlocks(read('references/substantial-tier.md')).length, 4);
    assert.strictEqual(askBlocks(read('references/workspace-run.md')).length, 2);
    assert.strictEqual(askBlocks(read('references/architecture-quality.md')).length, 1);
});
test('no file names an old loop, a fixed plan id, or a push', () =>
{
    const files = fs.readdirSync(SKILL, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.md'));
    assert.strictEqual(files.length, 22, 'the body, fifteen references and six prompts');
    for (const file of files)
    {
        const text = read(file.split(path.sep).join('/'));
        assert.doesNotMatch(text, /loop-(?:code|architecture|test-coverage)-quality/, file);
        assert.doesNotMatch(text, /git push|approvals\/loop-/, file);
    }
});
// A live APPROVED stamp of a plan refuses every generic seat, the checkpoint's own included, so it goes with its unit.
test('the verdict is recorded, then the approval stamp goes with its unit, before the checkpoint and before `set`', () =>
{
    const [, close = ''] = read('SKILL.md').split('### 3. LOOP or STOP');
    const at = ['`**Outcome**` first', 'set <run id> <n> --verdict', 'whatever the commit answer, delete the unit\'s APPROVED stamp, before its checkpoint and before `set <run id> <n> done`', 'blocked, skipped or handed off deletes its own too', 'the commit decision is the ask below'].map((s) => close.indexOf(s));
    assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), String(at));
    assert.strictEqual(close.match(/APPROVED stamp/g)?.length, 1, 'no second time, no condition on uncommitted work');
    assert.match(read('references/workspace-run.md'), /its APPROVED stamp deleted, and the next one starts/);
    assert.match(read('references/stage-close.md'), /Delete this session's APPROVED stamp, run `node/);
    assert.match(read('references/code-quality.md'), /then `SKILL\.md`'s stamp and commit lines apply/);
    for (const file of ['SKILL.md', ...fs.readdirSync(path.join(SKILL, '..', 'capture-quality', 'references')).map((f) => `references/${f}`)])
        assert.doesNotMatch(read(`../capture-quality/${file}`), /APPROVED|state\/approvals/, `a capture writes no stamp: ${file}`);
});
// The engine refuses a verdict on a unit with no baseline and no round, so the run that skips steps 1 to 3 records one itself.
test('a verdict covers what the text says, and the staged run records what a verdict needs', () =>
{
    assert.match(read('SKILL.md'), /A later edit is not covered: record it again after a new `--round <k>`/);
    assert.match(read('references/test-coverage-quality.md'), /covers test files alone/);
    assert.match(read('references/code-quality.md'), /set <run id> <n> --baseline <sha>/);
});
// The commit gate covers a unit's files only where the receipt's line names its type.
test('the example of a commit receipt names every type, as the commit gate reads it', () =>
{
    const [, after = ''] = /'loop-quality ([^'\n]* passed)'/.exec(read('SKILL.md')) ?? [];
    assert.deepStrictEqual(reviewsAsked('loop-quality', ` ${after}`), PARTS.map((part) => `loop-${part}`));
});
// A project with no test runner: whose unit the early work is, what it opens and closes with, and where the next baseline is taken.
test('the runner of a project that has none is early work of its tests unit, before any other baseline', () =>
{
    const rule = /^- \*\*A project with no test runner[^\n]*$/m.exec(read('references/workspace-run.md'))?.[0] ?? '';
    const at = ['under the tests unit\'s `n` and id', '`set <run id> <n> --first`', 'Its baseline', 'no capture and no `--round`', 'approval and stamp', 'the four commands of the sweep', 'a commit of its own', '`set <run id> <n> --first done`', 'stays `open` with no baseline', 'The next unit\'s baseline is taken after that'].map((words) => rule.indexOf(words));
    assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), String(at));
    assert.match(read('references/test-coverage-quality.md'), /'No test infrastructure' goes FIRST, early under this unit's `n` and id \(`references\/workspace-run\.md`\)/);
});
test('every reference is read by name from the body or from a file the body names', () =>
{
    const names = fs.readdirSync(path.join(SKILL, 'references')).filter((f) => f !== 'evidence.md');
    const first = ['SKILL.md', 'references/architecture-quality.md', 'references/code-quality.md', 'references/test-coverage-quality.md'];
    const said = [...first, 'references/loop-mechanics.md', 'references/substantial-tier.md'].map(read).join('\n');
    for (const name of names) assert.ok(said.includes(name), name);
});
// The commit gate takes a type as run from the line a unit's report opens on, so the line the text gives must name it.
test('the report\'s first line names the type of its unit, as the commit gate reads it', () =>
{
    const [, line = '', words = ''] = /^- `(\*\*Outcome\*\*: <([^>]+)> <SATISFIED[^`]*)`/m.exec(read('references/loop-mechanics.md')) ?? [];
    // As a report fills it: a line with a placeholder left is the template, and ends nothing.
    const filled = (word: string): string => line.replace(`<${words}>`, word).replace(/<SATISFIED[^>]*>/, 'SATISFIED').replace('<n>', '1');
    assert.deepStrictEqual(words.split(' | ').map((word) => outcomeParts(filled(word))), PARTS.map((part) => [part]));
    assert.deepStrictEqual(outcomeParts(line), []);
    assert.match(read('references/code-quality.md'), /with `code` as its type/);
    assert.match(read('references/workspace-run.md'), /each unit's report, on its own `\*\*Outcome\*\*` line with its type/);
});
// A run of one unit reads the body and its part's file alone, so the body explains every line such a run can print.
test('each line quality-run.js prints is explained in the text its reader has read', () =>
{
    const both = ['`note:`', '`mode:`', '`done`', '`left:', '`blocked:`', '`ended:`', '`unit:`', '`ask: projects`', '`leave out`', '`target`', '`map due', '`seats: inline`', '`set` prints back'];
    for (const word of [...both, '`commit: typed yes`', '`typed no`', '`none`', '`ask`', '`staged`', '`baseline`', '`round`']) assert.ok(read('SKILL.md').includes(word), word);
    const capture = read('../capture-quality/SKILL.md');
    for (const word of [...both, '`opening: done`', '`opening: due`', '`answers`', '`run: <id>`', '`question:`', '`own:`', '`leave out <paths>`', '`unknown`', '`unit: -`']) assert.ok(capture.includes(word), `capture: ${word}`);
    for (const word of ['`opening: done`', '`opening: due`', '`answers`', '`question:`', '`own:`', '`leave out <paths>`', '`commit: ask`', '`commit: asked yes`', '`asked no`', '`runner first`']) assert.ok(read('references/workspace-run.md').includes(word), `several units: ${word}`);
    // A skill's own call after a compaction names no other form, and each reader has the rule for a run without its file.
    assert.match(read('SKILL.md'), /a compaction: resume --skill loop --own/);
    assert.match(read('SKILL.md'), /a `run file` note[^\n]*first Read `references\/workspace-run\.md`/);
    for (const [text, skill] of [[capture, 'capture'], [read('references/workspace-run.md'), 'loop']] as const)
    {
        assert.ok(text.includes(`resume --skill ${skill} --own`), skill);
        assert.match(text, /that names the run file\W[^\n]*Work the `unit:` lines[^\n]*Call no `next`, `set`, `resume` or `release` again/, skill);
    }
});

test('the architecture and code parts end on a run with coverage where the project sets limits', () =>
{
    for (const part of ['architecture-quality', 'code-quality'])
    {
        const text = read(`references/${part}.md`);
        assert.match(text, /\*\*A coverage limit\.\*\*/, part);
        // Review T7-T8 M1: the verdict and the sweep stand before the commit too, so tests added later than them were in neither.
        assert.match(text, /once, as the final build \+ tests, before the sweep/, part);
    }
    assert.doesNotMatch(read('references/test-coverage-quality.md'), /\*\*A coverage limit\.\*\*/, 'its own capture measures');
});
// Review T7-T8: the stops a run may not answer, and what a unit keeps over a round, a hand-off and a compaction.
test('no run answers a commit question or takes over another session\'s run by itself', () =>
{
    const body = read('SKILL.md');
    assert.match(body, /`resume anyway` in any line is the person's word to type, never yours/);
    assert.match(read('references/workspace-run.md'), /belongs to, or is held by, another session/);
    assert.match(body, /`typed no` or `asked no`: no commit and no close ask/);
    assert.match(body, /No run answers a commit question for the user/);
    assert.match(body, /uncommitted work and no typed or asked no, the commit decision is the ask below/);
    assert.match(body, /in a call of its own/);
});
test('a deferred item ends no unit blocked, and a hand-off keeps what is open', () =>
{
    const body = read('SKILL.md');
    assert.match(body, /only recorded tradeoffs and declined or deferred items are left/);
    assert.match(body, /\*\*BLOCKED\*\* - the unit cannot go on[^\n]*`review-code` over them, then the checkpoint/);
    assert.match(read('references/loop-mechanics.md'), /set <run id> <n> --note '<the open sweep findings and deferred items, each file:line>'[^\n]*release <run id>/);
    assert.match(body, /Call `next` before each unit and after each `set`; `done` is the close/);
    assert.match(body, /any entry declined this run/);
    // Round 2, R1: only the tests part ends a round on a capture, so only it may reuse the last one.
    assert.doesNotMatch(body, /takes the last capture as its list/);
    assert.match(read('references/test-coverage-quality.md'), /A later round here takes the last capture as its list/);
    assert.match(body, /a `note` is what was left open, its fixable ones work to do/);
    assert.match(body, /its receipt `VERIFIED review-code passed`/);
    assert.match(read('references/workspace-run.md'), /one with a `verdict` has ended its loop/);
    assert.match(body, /in `--said` or `--note`: `'\\''`/);
    assert.match(read('references/code-quality.md'), /SATISFIED only where every stage was, CAPPED where one capped, else PLATEAU/);
    assert.match(read('references/workspace-run.md'), /no decision record is newer/);
    assert.match(read('references/workspace-run.md'), /`multiSelect: true` on every question/);
    assert.match(body, /^description: "[^\n]*code has a staged mode/m);
});
