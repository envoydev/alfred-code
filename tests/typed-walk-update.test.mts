// update with a typed selection: the head, the reader before the offers and again before the installer, and the calls at the run-dir gate.
import assert from 'node:assert/strict';
import test from 'node:test';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

test('update: the head, and the docs request in words stays its own line', () =>
{
    headOf('update');
    const text = flat(body('commands/update.md'));
    assert.ok(text.includes('words that ask for it (\'switch docs versioning to git\')'));
    assert.ok(text.includes('The flag may stand beside it, the request in words may not'));
});

test('typed-update.md: the first call before the offers, the second one always, and a parent-held offer kept', () =>
{
    const text = flat(body('references/typed-update.md'));
    for (const part of [
        'before step 2 of the walk', 'as `--for update`, in a joined child after that file\'s read of the parent and with `--inherited "$TMP/parent.json"`', 'An offer of a layer on the `settled:` line is not asked and not taken', 'with no `--drop` and no ignore line',
        'an empty file where none was taken', 'The second call is always made', 'in place of the taken offers\' own `--add`',
        '\'What the installer call does not do\' of `typed-change.md`',
    ]) assert.ok(text.includes(part), part);
    const router = flat(body('commands/update.md'));
    assert.ok(router.includes('`cat "${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/typed-change.md" "${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/typed-update.md"`'));
    const walk = flat(body('references/update-walk.md'));
    assert.ok(walk.includes('Typed items -> `typed-update.md` first'));
    assert.ok(!walk.includes('The user names items to add or drop -> that is the sibling'));
});

test('a was-off row that the line adds passes no drop, and the read-back before the first call writes nothing to the project', () =>
{
    const text = flat(body('references/typed-update.md'));
    assert.ok(text.includes('A `was-off` row that the line adds passes no `--drop`: the drop would win over your add.'));
    assert.ok(text.includes('The flags of `renamed` and `was-off` rows'));
    assert.match(body('references/typed-update.md'), /^node "\$TMP\/repo\/scripts\/install\/alfred-code\.js" update [^\n]*--installed-only --print-plan --plan-out "\$TMP\/installed\.json" > "\$TMP\/plan\.out" 2>&1$/m);
});

test('the lines the script wrote are kept at both places of validate that write them', () =>
{
    const text = flat(body('commands/validate.md'));
    assert.ok(text.includes('adds the later answers under the lines the script wrote, never over them'));
    assert.ok(text.includes('On a line with items keep the lines the script wrote there, and make the second call of \'A line with items\' now.'));
    assert.ok(text.includes('A judgment row of such a layer is reported and not offered.'));
});

test('the run-dir gate runs each call of a typed update with no prompt', () =>
{
    const call = (more: string): string => `node "$TMP/repo/scripts/typed-selection.js" --for update --words "add sqlite skill"${more} --installed "$TMP/installed.json"`;
    const installer = 'node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope project --installed-only';
    for (const ok of [
        'cat "/plug/setup-plugin/references/typed-change.md" "/plug/setup-plugin/references/typed-update.md"',
        `${call('')} --out "$TMP/typed.json"`, `${call('')} --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`, `${call(' --refused clash')} --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`,
        `${call('')} --inherited "$TMP/parent.json" --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`,
        `${installer} --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1`,
        `set -o pipefail; ${installer} --add "skill sqlite" --drop "rule csharp-conventions" --keep-pins 2>&1 | tee "$TMP/install.log" ; echo "install exit: $?"`,
    ]) assert.ok(approved(ok), ok);
});
