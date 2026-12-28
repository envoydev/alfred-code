// uninstall with a typed selection: the head, the one confirmation the gate knows, and the two steps of apply-selection.md it reads.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { NAMES_LIMIT, REMOVE_ASK, REMOVE_PICK } from '../scripts/layer-table/typed-constants.mts';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { call, result, runBash, typed } from './layer-table-gate-fixture.mts';
import { everySend } from './typed-walk-answers-fixture.mts';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

const file = body('commands/uninstall.md');
const section = file.slice(file.indexOf('## A line with items'), file.indexOf('## 2. Confirm once'));
const text = flat(section);
/** The `grep -E` of the read-back call: the installer prints a rename under its own `==> ` head. */
const RENAMED = /grep -E '([^']*renamed: )' "\$TMP\/plan\.out"/.exec(section)?.[1] ?? '';

test('uninstall: the head; a line with items never reaches the seed', () =>
{
    headOf('uninstall');
    assert.ok(section.length > 0, 'the section stands before step 2');
    assert.ok(!file.includes('NOT for dropping some items'));
    assert.ok(!/alfred-code\.js" uninstall/.test(section), 'no whole uninstall in it');
    for (const part of ['run its call as `--for uninstall`', 'steps 2 to 4 below are not run', 'Nothing was removed', 'library-check.js" --project . --source "$TMP/repo"', 'its pins ask takes \'Keep them\'', '\'What the installer call does not do\' of `typed-change.md`'])
        assert.ok(text.includes(part), part);
});

test('the sentences that keep a typed line from doing more than it says', () =>
{
    const whole = flat(file);
    for (const part of ['**A line with words never becomes a whole uninstall.**', 'stop the run before the first tool call'])
        assert.ok(whole.includes(part), part);
    for (const part of ['\'Keep them\' ends the run', 'with `--hooks-answered` where the line drops a hook', 'in a child with `--inherited "$TMP/parent.json"`', '`<n>` counts the `drop:` and `takes:` rows'])
        assert.ok(text.includes(part), part);
});

test('an older install: the items the refresh renames are read, named in the question and in the close', () =>
{
    assert.ok(section.includes('2>&1 ; grep -E \'^(==> )?renamed: \' "$TMP/plan.out" ; node "$TMP/repo/scripts/workspace.js" status'), 'the read-back call reads them');
    for (const part of ['A `renamed: <kind> <old> -> <new>` line: the refresh takes `<old>` away and brings `<new>`', 'the question and the close name each pair'])
        assert.ok(text.includes(part), part);
    assert.ok(askBlocks(section)[0]?.question.includes('<; renamed: <old> becomes <new>>'));
});

// The pattern against what the installer really prints: a v3.10.0 holds a skill a later release renamed.
test('the question\'s words for the rows are the ones the gate reads: each name, or the number past the bound', () =>
{
    assert.ok(flat(section).includes('`<the named items>` is each `drop:` and `takes:` row\'s name as the script prints it, and every one stands there'), 'uninstall');
    assert.ok(flat(section).includes(`With more than ${NAMES_LIMIT} rows, print the rows in your message first and write 'the <n> listed above' there`), 'uninstall, a long list');
    const change = flat(body('references/typed-change.md'));
    assert.ok(change.includes('`<each item>` is each `ask takes:` row\'s name as the script prints it, and every one stands there'), 'takes');
    assert.ok(change.includes(`With more than ${NAMES_LIMIT} rows, print the rows in your message first and write 'the <k> listed above' there`), 'takes, a long list');
});

test('the pattern of the read-back finds the renamed lines of a real 3.10.0 install', skipWithout('v3.10.0'), () =>
{
    const old = releaseExport('v3.10.0') ?? '';
    const now = path.join(import.meta.dirname, '..');
    const installer = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
    const { outs } = seedRun(['install', 'update'], 'skill markdown-style\nskill mode-output-scorer\n', { // legacy
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.10.0', scope: 'project', enabled: true }]),
        seed: [installer(old), installer(now)], source: [old, now], args: [['--scope', 'project'], ['--scope', 'project', '--installed-only', '--print-plan']],
    });
    const found = spawnSync('grep', ['-E', RENAMED], { input: outs[1], encoding: 'utf8' }).stdout;
    assert.match(found, /renamed: skill mode-output-scorer -> mode-output-scoring/, outs[1]); // legacy
});

test('the status read of a typed uninstall lets a warning line through', () =>
{
    const status = 'node "$TMP/repo/scripts/workspace.js" status --root . > "$TMP/workspace.out" 2>&1 ; grep -E \'^(workspace: parent |!!)\' "$TMP/workspace.out"';
    assert.ok(section.includes(status) && approved(status));
    assert.ok(!file.includes('grep \'^workspace: parent \''), 'the whole uninstall reads the status whole, its !! lines with it');
});

test('a removal adds no need: a blocker of an item that stays is listed, and the run goes on', () =>
{
    assert.ok(text.includes('A `blocker:` line there is a need of an item that stays, since a removal adds none: list it with its fix and go on, in place of that step\'s \'Never run past a blocker\'.'));
    assert.ok(!text.includes('A blocker ends the run'));
});

test('the confirmation is the ask the gate waits for, keeping marked first', () =>
{
    const [ask, ...more] = askBlocks(section);
    assert.strictEqual(more.length, 0);
    assert.match((ask?.question ?? '').replace('<n>', '5'), REMOVE_ASK);
    assert.deepStrictEqual(ask?.options.map((o) => [o.recommended, REMOVE_PICK.test(o.label)]), [[true, false], [false, true]]);
    assert.ok(ask?.question.includes('<version now> to <version of the snapshot>'));
});

test('the confirmation: only its whole option removes, for the text and for the gate', () =>
{
    const [ask] = askBlocks(section);
    assert.ok(ask && text.includes('Any answer but the label of an option is no yes'));
    everySend({ command: 'uninstall', words: 'dotnet-wpf', question: ask.question.replace('<n>', '1'), labels: ask.options.map((o) => o.label.replace('<n>', '1')), does: ['stop', 'step'] });
});

test('every call of the section runs with no prompt, the read of the two steps included', () =>
{
    const calls = section.split(/^\s*```.*$/m).filter((part, i) => i % 2 === 1 && !part.includes('Remove <n>'))
        .map((part) => part.trim().replace('<scope>', 'project').replace('<rel>', '..'));
    assert.deepStrictEqual(calls.filter((c) => !approved(c)), []);
    assert.ok(calls.includes('cat "$TMP/repo/setup-plugin/references/apply-selection.md"'), 'the read of the two steps');
    const headings = body('references/apply-selection.md').match(/^## 1[01]\. .*$/gm);
    assert.deepStrictEqual(headings, ['## 10. Prerequisite check', '## 11. Update + removals'], 'the two steps the text names');
});

test('a typed uninstall line still does its own work: the read-back, then the named drop once confirmed, from the installer\'s folder too', () =>
{
    const at = 'cd "$TMP/repo/scripts/install" && node alfred-code.js';
    const readBack = `${at} update --source "$TMP/repo" --scope project --installed-only --print-plan`;
    const drop = `${at} update --source "$TMP/repo" --scope project --installed-only --drop 'skill sqlite'`;
    const rows = [
        typed('<command-message>alfred-code:uninstall</command-message>\n<command-name>/alfred-code:uninstall</command-name>\n<command-args>sqlite</command-args>'),
        call('r', 'Bash', { command: 'node "$TMP/repo/scripts/typed-selection.js" --for uninstall --words "sqlite" --installed "$TMP/installed.json" --out "$TMP/typed.json"' }),
        result('r', 'settled: skills\ndrop: skill sqlite\nasks: 0'),
    ];
    const question = 'Remove 1 item from this project? Goes: skill sqlite.';
    const confirmed = [...rows, call('a', 'AskUserQuestion', { questions: [{ question, options: [{ label: 'Keep them (Recommended)', description: 'x' }, { label: 'Remove these 1', description: 'x' }] }] }),
        { ...result('a', 'x'), toolUseResult: { answers: { [question]: 'Remove these 1' } } }];
    assert.strictEqual(runBash(rows, readBack).status, 0, 'the read-back');
    assert.match(runBash(rows, drop).stderr, /the removal is not confirmed/);
    assert.strictEqual(runBash(confirmed, drop).status, 0, 'the drop after the confirmation');
    assert.match(runBash(confirmed, `${at} uninstall --scope project`).stderr, /a line with words never runs the whole uninstall/);
});
