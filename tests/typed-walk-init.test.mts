// init with a typed selection: the head, the two phases, each call of typed-init.md at the run-dir gate, and those calls after a
// typed line at the table gate.
import assert from 'node:assert/strict';
import test from 'node:test';
import { call, result, runBash, typed, walked, type Row } from './layer-table-gate-fixture.mts';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

test('init: words belong to the install phase; an installed project gets the configure line and nothing changes', () =>
{
    headOf('init');
    const text = flat(body('commands/init.md'));
    for (const part of [
        'print `/alfred-code:configure <the words>` ready to type, say that `init` installs and `configure` changes, and end the turn',
        '`${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/typed-change.md` and `${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/typed-init.md` in ONE more Bash `cat`',
        'name `/alfred-code:update <the words>`', 'the one-liner carries the words',
    ]) assert.ok(text.includes(part), part);
    const install = body('references/init-install.md');
    assert.ok(!install.includes('typed-'), 'init-install.md is at its size pin and stays as it is');
});

test('typed-init.md: where each call stands and what a settled layer prints', () =>
{
    const text = flat(body('references/typed-init.md'));
    for (const part of ['before step 4\'s banner', 'Before step 9', '`ignores.txt`', '`dropped.json`', 'its banner with one line, and no table and no ask', 'With all five layers settled there is no second call', '\'What the installer call does not do\' of `typed-change.md`'])
        assert.ok(text.includes(part), part);
    // The installer runs at step 10, and the time skill's ask is one of init's own steps: a settled layer does not take it away.
    assert.ok(text.includes('after step 10\'s installer call'), 'the installer call is step 10\'s');
    assert.ok(text.includes('with `habits-dev-time` among the picks'), 'the experience ask stands');
});

test('the run-dir gate runs each call of a typed init with no prompt', () =>
{
    const recs = ' --recs "$TMP/repo/meta/recommendations.json" --stacks aspnet,data';
    const first = `node "$TMP/repo/scripts/typed-selection.js" --for init --words "drop csharp skill"${recs} --found "$TMP/found.json"`;
    for (const ok of [
        'cat "/plug/setup-plugin/references/typed-change.md" "/plug/setup-plugin/references/typed-init.md"',
        `${first} --out "$TMP/typed.json"`, `${first} --inherited "$TMP/parent.json" --out "$TMP/typed.json"`,
        `${first.replace(' --recs', ' --agreed takes --recs')} --out "$TMP/typed.json"`,
        `${first} --selection "$TMP/raw.json" --out "$TMP/typed.json"`, `${first.replace(' --recs', ' --refused clash --recs')} --selection "$TMP/raw.json" --out "$TMP/typed.json"`,
        `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table rules${recs} --found "$TMP/found.json" --dropped "$TMP/dropped.json"`,
        `node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table rules${recs} --inherited "$TMP/parent.json" --dropped "$TMP/dropped.json"`,
    ]) assert.ok(approved(ok), ok);
});

// The calls as typed-init.md spells them, each optional part taken in and the placeholders filled.
const fenced = (): string[] => body('references/typed-init.md').split(/^\s*```.*$/m).filter((_, i) => i % 2 === 1).map((block) => block.trim()
    .replace(/\[([^\]\n]*--[^\]]*)\](?:\.\.\.)?/g, '$1').replace(/<the words after the name>/g, 'add sqlite skill').replace(/needs\|takes\|clash/g, 'needs')
    .replace(/<confirmed,csv>/g, 'data').replace(/<layer>/g, 'rules'));

test('the table gate takes the calls of typed-init.md after a typed line, and holds step 9 until the second call', () =>
{
    const [first = '', table = ''] = fenced();
    assert.ok(first.includes('typed-selection.js') && table.includes('--table rules'), 'the two calls of the reference');
    const bare = first.replace(/ --(?:agreed|refused) needs/g, '').replace(' --selection "$TMP/raw.json"', '');
    const again = first.replace(/ --(?:agreed|refused) needs/g, '');
    const ran = (id: string, command: string, out: string): Row[] => [call(id, 'Bash', { command }), result(id, out)];
    const line = typed('<command-message>alfred-code:init</command-message>\n<command-name>/alfred-code:init</command-name>\n<command-args>add sqlite skill</command-args>');
    const settled = 'settled: skills\nadd: skill sqlite\nasks: 0';
    const opened = [line, ...ran('a', bare, settled)];
    const emit = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --emit "$TMP/selection.txt" --hooks-answered --check --defer-init';
    assert.strictEqual(runBash([line], bare).status, 0, 'the first call');
    assert.strictEqual(runBash(opened, table).status, 0, 'a walked layer\'s table');
    // Skills is the settled layer: it owes no table, and each other layer is walked.
    const layers = [...opened, ...['rules', 'agents', 'hooks', 'plugins'].flatMap(walked)];
    assert.match(runBash(layers, emit).stderr, /the typed line is not settled[^]*--selection/, 'a walked layer owes the second call');
    assert.strictEqual(runBash(layers, again).status, 0, 'the second call');
    assert.strictEqual(runBash([...layers, ...ran('b', again, settled)], emit).status, 0, 'then step 9 runs');
});
