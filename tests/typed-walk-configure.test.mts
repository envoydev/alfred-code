// typed-change.md and configure's 'A typed change': the words the gate and the script read, and the calls they lead to at the run-dir gate.
import assert from 'node:assert/strict';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { SETUP_SIZE_PINS } from '../scripts/lint-skills/constants.mts';
import { ANSWER, LEAVE_OUT, TYPED_ASK, WALK_INSTEAD } from '../scripts/typed-selection/constants.mts';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

const LINE = 'node "$TMP/repo/scripts/typed-selection.js"';
const change = body('references/typed-change.md');

test('the five asks open with the words the gate reads, and their options are the ones it frees', () =>
{
    const asks = askBlocks(change);
    const kinds = ['unknown', 'twoLayers', 'needs', 'takes', 'clash'] as const;
    assert.strictEqual(asks.length, kinds.length);
    kinds.forEach((kind, i) => assert.match((asks[i]?.question ?? '').replace(/<k>/g, '3').replace(/<(?:name|layer)>/g, 'word'), TYPED_ASK[kind], kind));
    const labels = (i: number): string[] => (asks[i]?.options ?? []).map((o) => o.label.replace('<name>', 'csharp'));
    for (const [kind, i] of [['needs', 2], ['takes', 3], ['clash', 4]] as const)
    {
        assert.strictEqual(labels(i).filter((l) => ANSWER[kind].agreed.test(l)).length, 1, kind);
        assert.strictEqual(labels(i).filter((l) => ANSWER[kind].refused.test(l)).length, 1, kind);
    }
    assert.ok(labels(0).some((l) => LEAVE_OUT.test(l)));
    assert.ok(WALK_INSTEAD.test('Walk the areas instead') && change.includes('\'Walk the areas instead\''));
});

test('a parent that cannot be read: one text for every command, a drop stops and adds go on', () =>
{
    const text = flat(change);
    for (const part of [
        '**A parent that cannot be read** - for every command that reads it, `configure` and `uninstall` included.',
        'a `parent-read:` other than 0', 'a `!!` line of the status call that ends in `is not valid JSON`',
        'With a `drop` or `remove` in the line, stop: print \'The parent at <rel> could not be read, so a drop cannot be settled here - nothing was changed\' with the last line of `"$TMP/parent.out"`',
        'With adds alone, go on without `--inherited` and say that the parent\'s rows could not be marked.',
        'an exit 1 why a file could not be read or why a drop is not settled',
        'name `/alfred-code:validate` with nothing typed',
    ]) assert.ok(text.includes(part), part);
    const status = 'node "$TMP/repo/scripts/workspace.js" status --root . > "$TMP/workspace.out" 2>&1 ; grep -E \'^(workspace: parent |!!)\' "$TMP/workspace.out"';
    assert.ok(change.includes(`${status}\n`) && approved(status));
    for (const file of ['commands/configure.md', 'commands/uninstall.md'])
        assert.ok(flat(body(file)).includes('\'A parent that cannot be read\' in `typed-change.md`'), file);
});

test('the line that names what an earlier answer left behind is in the table of printed lines', () =>
{
    assert.ok(change.includes('| `still out:` / `still in:` | `init` alone: an earlier answer moved it for an item a later one took out - name it in the close |'));
});

test('this project\'s own record that cannot be parsed is not a parent: the call is made and says so itself', () =>
{
    const text = flat(body('references/typed-change.md'));
    assert.ok(text.includes('A `!!` line that names `.alfred/workspace.json` with no folder before it is this project\'s own record, not a parent: run the call below without `--inherited`. It stops a drop with its own sentence, which names the file'));
});

test('configure: the status read lets a warning line through,and a line of drops alone runs past a blocker of what stays', () =>
{
    const file = body('commands/configure.md');
    assert.ok(file.includes('grep -E \'^(workspace: parent |role: |!!)\' "$TMP/workspace.out"'));
    assert.ok(flat(file).includes('Where the line holds drops alone, a `blocker:` line is a need of an item that stays, since a removal adds none: list it with its fix and go on, in place of that step\'s \'Never run past a blocker\'; with an add in the line a blocker still stops the run'));
    assert.ok(!flat(file).includes('step 10\'s check runs - a blocker still stops the run -'));
});

test('the parent of a joined child is read in three calls, for the commands that have not read it', () =>
{
    const at = change.indexOf('## The parent of a joined child - `update` and `validate`');
    assert.ok(at > 0 && at < change.indexOf('## The call'));
    assert.strictEqual([...change.matchAll(/^(?:node "\$TMP\/repo\/scripts\/workspace\.js" status|\(cd "<rel>").*$/gm)].length, 3);
    assert.ok(flat(change).includes('On `workspace: parent none` there is no parent: leave `--inherited` out below'));
});

test('what the installer leaves on - a plugin, a parent\'s row - is carried out by the run, in one text for the five commands', () =>
{
    const text = flat(change.slice(change.indexOf('## What the installer call does not do')));
    for (const part of [
        'claude plugin uninstall <name> --scope <its scope>', 'claude plugin disable <name> --scope <scope>', 'with `local` where `<scope>` is `user`', 'printed for the user and not run',
        'Managed scope', '--other-changes <their number>', 'never \'dropped\' for a row that is still on', 'Then read the list again',
    ]) assert.ok(text.includes(part), part);
    assert.ok(approved('node "$TMP/repo/scripts/workspace.js" ignore --root . --add \'rule csharp-conventions\''));
});

test('each file one cat prints stays under what one print shows', () =>
{
    for (const file of ['walk', 'typed-change', 'typed-init'])
        assert.strictEqual((SETUP_SIZE_PINS as Record<string, number>)[`setup-plugin/references/${file}.md`], 29999, file);
});

test('configure: the head, and what a typed change does with each step', () =>
{
    headOf('configure');
    const text = flat(body('commands/configure.md'));
    for (const part of [
        'Its closing ask is not put: \'Adjust the selection\' is the answer', 'the context gate\'s', '--for configure', '--inherited "$TMP/parent.json"',
        'its pins ask takes \'Keep them\'', 'The git hygiene offer of the post-check is not taken', '`own_copies`', 'On `answer=none`',
        '\'What the installer call does not do\' of `typed-change.md`',
    ]) assert.ok(text.includes(part), part);
    assert.ok(!text.includes('against the rows of the `stack-select.js --table` call'), 'the names are the script\'s to resolve');
    assert.ok(body('references/walk.md').includes('`references/typed-change.md`'));
    // An unknown name of a drop group: the marked option stops, so no close row is removed that nobody named.
    for (const part of ['`ask unknown: <name> (drop) - closest: ...`', '\'Stop here (Recommended)\' comes first, with a close row or with none, and the close rows follow unmarked','usage: /alfred-code:<command> [add|drop <names> [<layer>] ...]'])
        assert.ok(flat(body('references/typed-change.md')).includes(part), part);
    // A typed line puts no experience ask: the close names the two keys instead, in the text every command takes over.
    const shared = flat(body('references/typed-change.md'));
    for (const part of ['skill habits-dev-time', 'profile.js" show --root .', 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE', 'ALFRED_CODE_PROJECT_EXPERIENCE']) assert.ok(shared.includes(part), part);
});

test('the run-dir gate runs each typed call of configure with no prompt, 60 names too, and no other text', () =>
{
    const call = (words: string, more = ''): string => `${LINE} --for configure --words "${words}"${more} --installed "$TMP/installed.json" --out "$TMP/typed.json"`;
    const sixty = Array.from({ length: 60 }, (_, i) => `item-${i}`).join(' ');
    for (const ok of ['cat "$TMP/repo/setup-plugin/references/typed-change.md"', 'node "$TMP/repo/stack/skills/habits-dev-time/scripts/profile.js" show --root .',call('add csharp skill'), call('add a, b and c skills', ' --agreed needs --refused takes'), call(`add ${sixty} skills`),
        `${LINE} --for configure --words "drop csharp skill" --installed "$TMP/installed.json" --inherited "$TMP/parent.json" --out "$TMP/typed.json"`,
        ...[...change.matchAll(/^(?:node "\$TMP\/repo\/scripts\/workspace\.js" status|\(cd "<rel>").*$/gm)].map((m) => m[0].replace('<rel>', '..').replace('<scope>', 'project'))])
        assert.ok(approved(ok), ok.slice(0, 160));
    for (const no of [call('add $(id)'), call('add `id`'), call('add a; id'), call('add a').replace('--out "$TMP/typed.json"', '--out /p/typed.json'), `${call('add a')} && id`])
        assert.ok(!approved(no), no);
});
