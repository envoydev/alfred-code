// Steps 10 and 11 are one file of the snapshot: configure.md and uninstall.md read it with one `cat`, and neither states them again.
import assert from 'node:assert/strict';
import test from 'node:test';
import { approved, body, flat } from './typed-walk-fixture.mts';

const CAT = 'cat "$TMP/repo/setup-plugin/references/apply-selection.md"';
const HEADINGS = ['## 10. Prerequisite check', '## 11. Update + removals'];
const command = body('commands/configure.md');
const pointers = command.slice(command.indexOf(HEADINGS[0] as string), command.indexOf('## 12. '));

test('the two steps are in their own file, under the headings configure.md keeps in place', () =>
{
    const steps = body('references/apply-selection.md');
    assert.deepStrictEqual(steps.match(/^## .*$/gm), HEADINGS);
    assert.deepStrictEqual(pointers.match(/^## .*$/gm), HEADINGS);
    assert.ok(steps.includes('### 11a. Plugin settings'), 'the sub-step goes with step 11');
    assert.ok(Buffer.byteLength(steps) < 30000, 'one cat prints it whole');
});

test('configure.md holds a pointer alone: one call, no step text, nothing twice', () =>
{
    assert.ok(pointers.length < 800, `${pointers.length} characters`);
    assert.strictEqual(command.split(CAT).length, 2, 'one call');
    const stated = new Set(body('references/apply-selection.md').split('\n').filter((line) => line.length > 60));
    assert.deepStrictEqual(command.split('\n').filter((line) => stated.has(line)), []);
    // The plugin root is filled in a command's text alone, so the one call from it stays here; as a snapshot call it would widen the run-dir gate.
    assert.ok(pointers.includes('`node "${CLAUDE_PLUGIN_ROOT}/scripts/permission-mode.js" set --root . acceptEdits|plan`: it prompts by design'));
    const steps = body('references/apply-selection.md');
    assert.ok(!/\$TMP\/repo\/scripts\/permission-mode\.js" set --root \. acceptEdits/.test(steps));
    assert.ok(steps.includes('`configure.md`\'s step 11 holds the call'));
});

test('a snapshot without the file stops both commands before anything is written, with what to run', () =>
{
    const check = 'head -1 "$TMP/repo/setup-plugin/references/apply-selection.md"';
    for (const [file, name, before] of [['commands/configure.md', 'configure', '- **Which joined children this run includes**'], ['commands/uninstall.md', 'uninstall', '2. **Read the install back.**']] as const)
    {
        const text = body(file);
        const at = text.indexOf(check);
        assert.ok(at > 0 && at < text.indexOf(before), `${name}: the check stands before the run goes on`);
        assert.ok(flat(text).includes(`'The downloaded copy is older than the plugin - nothing was changed. Update the alfred-code plugin under /plugin, restart Claude Code and type /alfred-code:${name} again'`), name);
    }
    assert.ok(approved(check));
});

test('both commands read the file with the one call, and the run-dir gate takes it', () =>
{
    assert.ok(body('commands/uninstall.md').includes(CAT));
    assert.ok(!body('commands/uninstall.md').includes('cat "$TMP/repo/setup-plugin/commands/configure.md"'));
    assert.ok(approved(CAT));
});
