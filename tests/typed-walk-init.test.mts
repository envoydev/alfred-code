// init with a typed selection: the head, the two phases, each call of typed-init.md at the run-dir gate, and those calls after a
// typed line at the table gate.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { call, result, runBash, typed, walked, type Row } from './layer-table-gate-fixture.mts';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');
const made: string[] = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// One init run folder: each call of the script for the same line, and the walk's own writes to raw.json.
function initRun(words: string, parent?: Record<string, string[]>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-init-'));
    made.push(dir);
    const file = (name: string): string => path.join(dir, name);
    if (parent) fs.writeFileSync(file('parent.json'), JSON.stringify(parent));
    const script = (...extra: string[]): string[] =>
    {
        const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'typed-selection.js'), '--for', 'init', '--words', words, '--recs', path.join(ROOT, 'meta', 'recommendations.json'),
            '--stacks', 'aspnet', ...(parent ? ['--inherited', file('parent.json')] : []), ...extra, '--out', file('typed.json')], { encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr);
        return r.stdout.trimEnd().split('\n');
    };
    const sel = (name: string): Record<string, string[]> => JSON.parse(fs.readFileSync(file(name), 'utf8'));
    const ignores = (): string[] => (fs.existsSync(file('ignores.txt')) ? fs.readFileSync(file('ignores.txt'), 'utf8').trimEnd().split('\n') : []);
    return {
        first: script, sel, ignores,
        second: (...extra: string[]): string[] => script('--selection', file('raw.json'), ...extra),
        // What a table does to the walk's running file: a row taken out of a layer, or picked into it.
        table: (layer: string, row: string, keep: boolean): void =>
        {
            const raw = sel('raw.json');
            raw[layer] = [...(raw[layer] ?? []).filter((n) => n !== row), ...(keep ? [row] : [])];
            fs.writeFileSync(file('raw.json'), JSON.stringify(raw));
        },
        unignore: (): void => fs.rmSync(file('ignores.txt'), { force: true }),
        ignore: (line: string): void => fs.appendFileSync(file('ignores.txt'), `${line}\n`),
    };
}
const has = (set: Record<string, string[]>, layer: string, name: string): boolean => (set[layer] ?? []).includes(name);
const TOOK_OUT = 'you took it out in a table; your line adds it';
const PICKED = 'you picked it in a table; your line drops it';

test('a typed add the user takes out in a reopened table is asked about, and either answer ends it', () =>
{
    for (const [answer, stays] of [['--agreed', false], ['--refused', true]] as const)
    {
        const run = initRun('add dotnet-wpf skill');
        run.first();
        assert.strictEqual(run.second().at(-1), 'asks: 0', 'no change in a settled layer asks nothing');
        run.table('skills', 'dotnet-wpf', false);
        assert.deepStrictEqual(run.second().slice(-2), [`ask clash: skill dotnet-wpf - ${TOOK_OUT}`, 'asks: 1']);
        assert.ok(!has(run.sel('raw.json'), 'skills', 'dotnet-wpf'), 'nothing is put back while the ask is open');
        assert.strictEqual(run.second(answer, 'clash').at(-1), 'asks: 0');
        assert.strictEqual(has(run.sel('raw.json'), 'skills', 'dotnet-wpf'), stays, answer);
        assert.strictEqual(run.second().at(-1), 'asks: 0', `${answer}: the answer stands`);
        assert.strictEqual(has(run.sel('raw.json'), 'skills', 'dotnet-wpf'), stays, `${answer}, again`);
        if (!stays) continue;
        run.table('skills', 'dotnet-wpf', false);
        assert.strictEqual(run.second().at(-1), 'asks: 1', 'taken out once more, it is asked once more');
    }
});

test('a typed add the line finds marked already is asked about the same way, and Your line puts it back', () =>
{
    const run = initRun('add dotnet skill');
    assert.ok(run.first().includes('already: skill dotnet'));
    run.table('skills', 'dotnet', false);
    assert.strictEqual(run.second()[run.second().length - 1], 'asks: 1');
    assert.strictEqual(run.second('--refused', 'clash').at(-1), 'asks: 0');
    assert.ok(has(run.sel('raw.json'), 'skills', 'dotnet'));
});

test('a typed drop the user picks again in a reopened table is asked about, never removed in silence', () =>
{
    for (const [answer, stays] of [['--agreed', true], ['--refused', false]] as const)
    {
        const run = initRun('drop docs-session hook');
        run.first();
        run.table('hooks', 'docs-session', true);
        assert.deepStrictEqual(run.second().slice(-2), [`ask clash: hook docs-session - ${PICKED}`, 'asks: 1']);
        assert.strictEqual(run.second(answer, 'clash').at(-1), 'asks: 0');
        assert.deepStrictEqual([has(run.sel('raw.json'), 'hooks', 'docs-session'), has(run.sel('dropped.json'), 'hooks', 'docs-session')], [stays, !stays], answer);
        assert.strictEqual(run.second().at(-1), 'asks: 0', `${answer}: the answer stands`);
    }
});

test('an answer to a table change is kept while another ask is open', () =>
{
    const run = initRun('add dotnet-wpf skill');
    run.first();
    run.table('skills', 'dotnet-wpf', false);
    // A rule picked in its table needs a skill of the settled layer.
    run.table('rules', 'sql-conventions', true);
    const both = run.second();
    assert.ok(both.some((l) => l.startsWith('ask needs: ')) && both.some((l) => l.startsWith('ask clash: ')), both.join('\n'));
    assert.strictEqual(run.second('--refused', 'clash').at(-1), 'asks: 1', 'the need is still open');
    assert.strictEqual(run.second('--agreed', 'needs').at(-1), 'asks: 0', 'the clash is not put again');
    assert.ok(has(run.sel('raw.json'), 'skills', 'dotnet-wpf'));
});

// wpf-verifier needs the skill dotnet-wpf, which the aspnet set does not carry; the rule wpf-conventions needs it too.
const NEEDS = 'add sqlite skill and wpf-verifier agent';
const NEEDED_OUT = 'ask clash: skill dotnet-wpf - you took it out in a table; your line adds agent wpf-verifier, which needs it';
function needsRun()
{
    const run = initRun(NEEDS);
    run.first();
    assert.strictEqual(run.first('--agreed', 'needs').at(-1), 'asks: 0');
    assert.strictEqual(run.second().at(-1), 'asks: 0', 'untouched, nothing is asked');
    return run;
}
const pair = (run: ReturnType<typeof initRun>): boolean[] => [has(run.sel('raw.json'), 'skills', 'dotnet-wpf'), has(run.sel('raw.json'), 'agents', 'wpf-verifier')];

test('a needed row taken out in a reopened table is asked about with the item that needs it', () =>
{
    for (const [answer, stays] of [['--agreed', false], ['--refused', true]] as const)
    {
        const run = needsRun();
        run.table('skills', 'dotnet-wpf', false);
        assert.deepStrictEqual(run.second().slice(-2), [NEEDED_OUT, 'asks: 1']);
        assert.deepStrictEqual(pair(run), [false, true], 'nothing moves while the ask is open');
        assert.strictEqual(run.second(answer, 'clash').at(-1), 'asks: 0');
        assert.deepStrictEqual(pair(run), [stays, stays], answer);
        assert.strictEqual(run.second().at(-1), 'asks: 0', `${answer}: the answer stands`);
        assert.deepStrictEqual(pair(run), [stays, stays], `${answer}, again`);
    }
});

test('a needed row and the typed item that needs it, both taken out: nothing is asked and nothing comes back', () =>
{
    const run = needsRun();
    run.table('skills', 'dotnet-wpf', false);
    run.table('agents', 'wpf-verifier', false);
    const lines = run.second();
    assert.strictEqual(lines.at(-1), 'asks: 0', lines.join('\n'));
    assert.ok(lines.includes('out: add agent wpf-verifier - your answer left it out'));
    assert.deepStrictEqual(pair(run), [false, false]);
    run.second();
    assert.deepStrictEqual(pair(run), [false, false], 'and stays so');
});

test('a needed row another picked item needs too: the typed pair goes, then the need is asked for that item', () =>
{
    for (const [answer, kept] of [['--agreed', true], ['--refused', false]] as const)
    {
        const run = needsRun();
        run.table('rules', 'wpf-conventions', true);
        run.table('skills', 'dotnet-wpf', false);
        assert.deepStrictEqual(run.second().slice(-2), [NEEDED_OUT, 'asks: 1']);
        assert.deepStrictEqual(run.second('--agreed', 'clash').slice(-2), ['ask needs: skill dotnet-wpf - rule wpf-conventions', 'asks: 1']);
        assert.strictEqual(run.second(answer, 'needs').at(-1), 'asks: 0');
        assert.deepStrictEqual([...pair(run), has(run.sel('raw.json'), 'rules', 'wpf-conventions')], [kept, false, kept], answer);
    }
});

test('in a child the change to a parent row is read from ignores.txt', () =>
{
    const parent = { skills: ['dotnet-diagnostics', 'sqlite'], agents: [], rules: [], hooks: [], plugins: [] };
    const run = initRun('add sqlite skill drop dotnet-diagnostics skill', parent);
    run.first();
    assert.strictEqual(run.second().at(-1), 'asks: 0', 'a parent row is in no selection, and that asks nothing');
    // The table takes dotnet-diagnostics back (its line goes) and ignores sqlite.
    run.unignore();
    run.ignore('skill sqlite');
    assert.deepStrictEqual(run.second().slice(-3), [`ask clash: skill dotnet-diagnostics - ${PICKED}`, `ask clash: skill sqlite - ${TOOK_OUT}`, 'asks: 2']);
    assert.strictEqual(run.second('--agreed', 'clash').at(-1), 'asks: 0');
    assert.deepStrictEqual(run.ignores(), ['skill sqlite']);
});

test('the turning words and a bare verb stop init before the first call, and each part of typed-init.md is held', () =>
{
    const head = flat(body('commands/init.md')).split('## Which phase')[0] ?? '';
    for (const part of ['`keep`, `not`, `no`, `without`, `except`, `but`, `instead`', 'a verb with no name', 'stop the run before the first tool call'])
        assert.ok(head.includes(part), part);
    const [first = '', table = ''] = fenced();
    assert.ok(body('references/typed-init.md').includes('[--inherited "$TMP/parent.json"]') && first.includes('--inherited'), 'the parent\'s set on the first call');
    assert.ok(table.includes('--dropped "$TMP/dropped.json"'), 'the dropped rows on the table call');
    const text = flat(body('references/typed-init.md'));
    for (const part of [
        'Leave `--selection` out here', 'On `settled: none` it writes no selection',
        'run the call again with `--selection "$TMP/raw.json"`, after the last layer\'s answer', 'and again after each reopened table',
        'With all five layers settled and no table reopened there is no second call',
        '`<n>` its rows in `raw.json` less `<k>`', '` - <d> dropped`',
    ]) assert.ok(text.includes(part), part);
    assert.ok(flat(body('references/typed-change.md')).includes('Where every `ask clash:` line says `in a table`, \'The later answer (Recommended)\' comes first'));
    assert.ok(flat(body('references/typed-change.md')).includes('\'Walk the areas instead\': remove nothing'));
});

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
    for (const part of ['before step 4\'s banner', 'Before step 9', '`ignores.txt`', '`dropped.json`', 'its banner with one line, and no table and no ask', 'With all five layers settled and no table reopened there is no second call', '\'What the installer call does not do\' of `typed-change.md`'])
        assert.ok(text.includes(part), part);
    // The installer runs at step 10, and the time skill's ask is one of init's own steps: a settled layer does not take it away.
    assert.ok(text.includes('after step 10\'s installer call'), 'the installer call is step 10\'s');
    assert.ok(text.includes('with `habits-dev-time` among the picks'), 'the experience ask stands');
    assert.ok(text.includes('and ` - <d> dropped` only where the line drops in that layer'), 'the dropped count of a settled layer');
    assert.ok(flat(body('references/typed-change.md')).includes('\'The later answer\' drops both'), 'a row the needing one names');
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
