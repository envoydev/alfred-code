// A typed line at the layer-table gate, through the hook's entry with a real payload: which steps it holds, what frees them, and what has no valve.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EMIT, FIRST4, audit, call, result, run, runBash, runPost, tbl, typed, voided, walked, type AskInput, type Row } from './layer-table-gate-fixture.mts';

const head = (command: string, words: string): Row => typed(`<command-message>alfred-code:${command}</command-message>\n<command-name>/alfred-code:${command}</command-name>\n<command-args>${words}</command-args>`);
let n = 0;
const reader = (command: string, words: string, extra = ''): string => `node "$TMP/repo/scripts/typed-selection.js" --for ${command} --words "${words}"${extra} --installed "$TMP/installed.json" --out "$TMP/typed.json"`;
const read = (command: string, words: string, out: string, extra = '', failed = false): Row[] => { const id = `s${++n}`; return [call(id, 'Bash', { command: reader(command, words, extra) }), result(id, out, failed)]; };
const ask = (question: string, answer: string, options: [string, string][] = [[answer, 'x'], ['Other', 'y']]): Row[] =>
{
    const id = `k${++n}`;
    return [call(id, 'AskUserQuestion', { questions: [{ question, header: 'h', options: options.map(([label, description]) => ({ label, description })) }] }),
        { ...result(id, `User has answered your questions: "${question}"="${answer}"`), toolUseResult: { answers: { [question]: answer } } }];
};
const deny = (command: string, text: string): Row[] => { const id = `d${++n}`; return [call(id, 'Bash', { command }), result(id, `alfred-code layer-table gate: ${text} - x`, true)]; };
const thrice = (command: string, text: string): Row[] => [1, 2, 3].flatMap(() => deny(command, text));

const PLAN = 'node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo" --installed "$TMP/installed.json"';
const FINAL = 'node "$TMP/repo/scripts/apply-plan.js" final --installed "$TMP/installed.json" --accepted "$TMP/accepted.txt" --out "$TMP/final.json"';
const installer = (verb: string, more = ''): string => `set -o pipefail; node "$TMP/repo/scripts/install/alfred-code.js" ${verb} --source "$TMP/repo" --scope project${more} 2>&1 | tee "$TMP/install.log"`;
const TABLE = 'node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table plugins';
const ACCEPTED = ' --accepted "$TMP/accepted.txt"';

const UNKNOWN = 'No item is named csharpp. Which one did you mean?';
const TAKES = 'Dropping csharp takes 3 more with it: rule csharp-conventions - requires csharp. Go on?';
const NEEDS = 'Your items need 1 more: dotnet-code-quality - aspnet-verifier. Add them too?';
const CLASH = 'Your line and a later answer do not fit: rule csharp-conventions and skill dotnet-testing. Which one stands?';
const REMOVE = 'Remove 1 item from this project? Goes: dotnet-wpf, and with them nothing more. The rest of the stack stays and is refreshed: the same version.';

// 'ok' for a step that runs, else the first words of the denial.
const verdict = (rows: Row[], command: string): string =>
{
    const r = runBash(rows, command);
    if (r.status === 0) return 'ok';
    return /(the typed line is not settled|no answer for --\w+ \w+|the typed words changed|the removal is not confirmed|a line with words never runs the whole uninstall|the \w+ ask never happened|layers never walked[^.]*)/.exec(r.stderr)?.[1] ?? r.stderr;
};
const UNSETTLED = 'the typed line is not settled';
const is = (rows: Row[], command: string, expected: string, why?: string): void => assert.strictEqual(verdict(rows, command), expected, why);

test('a typed configure: a writing step waits for a readable asks: 0', () =>
{
    const line = head('configure', 'add sqlite skill');
    const done = read('configure', 'add sqlite skill', 'settled: skills\nadd: skill sqlite\nasks: 0');
    is([line], PLAN, UNSETTLED, 'the script never ran');
    is([line, ...read('configure', 'add sqlite skill', '')], PLAN, UNSETTLED, 'its output went to a file');
    is([line, ...read('configure', 'add sqlite skill', 'asks: 0', '', true)], PLAN, UNSETTLED, 'it failed');
    is([line, ...read('configure', 'add sqlite skill', 'settled: skills\nasks: 1')], PLAN, UNSETTLED, 'an ask is open');
    is([line, ...done], PLAN, 'ok');
    is([line], installer('update', ' --installed-only --print-plan'), 'ok', 'the read-back writes nothing');
    is([line, ...thrice(PLAN, UNSETTLED)], PLAN, 'ok', 'its valve');
});

test('a line that settles nothing is judged as an untyped walk', () =>
{
    const table = [tbl('skills'), result('t-skills', 'total: 80 skills')];
    for (const words of ['add', 'add zzz', '--docs-versioning local', '']) is([head('configure', words), ...table], TABLE, 'the skills ask never happened', words);
    is([head('configure', 'add sqlite'), ...table], TABLE, 'ok');
    is([head('configure', 'add zzz skill'), ...table], TABLE, 'ok', 'a layer word settles its layer where this catalog has no such row');
});

test('init: the settled layers owe nothing, the others do, and the second call counts', () =>
{
    const words = 'add sqlite skill and wpf-verifier agent';
    const rows = [head('init', words), ...read('init', words, 'settled: agents, skills\nasks: 0')];
    const second = read('init', words, 'settled: agents, skills\nasks: 0', ' --selection "$TMP/raw.json"');
    assert.match(verdict(rows, EMIT), /^layers never walked/);
    assert.match(runBash(rows, EMIT).stderr, /and the rules, hooks, plugins tables/);
    assert.match(verdict([...rows, ...walked('rules'), ...walked('hooks'), ...second], EMIT), /^layers never walked/, 'the plugins layer is still owed');
    const all = [...rows, ...walked('rules'), ...walked('hooks'), ...walked('plugins')];
    is(all, EMIT, UNSETTLED, 'a layer was walked after the first call');
    is([...all, ...second], EMIT, 'ok');
    const five = 'add sqlite skill wpf-verifier agent markdown-docs rule rules-session hook csharp-lsp plugin';
    is([head('init', five), ...read('init', five, 'settled: rules, agents, skills, hooks, plugins\nasks: 0')], EMIT, 'ok', 'all five named');
});

test('a corrected name settles its layer; --words changes by the naming answers alone', () =>
{
    const rows = [head('init', 'add csharpp skills'), ...read('init', 'add csharpp skills', 'ask unknown: csharpp - closest: csharp (skill)\nasks: 1'), ...ask(UNKNOWN, 'csharp (Recommended)', [['csharp (Recommended)', 'skill'], ['Leave it out', 'x']])];
    is(rows, reader('init', 'add csharp skill'), 'ok');
    is(rows, reader('init', 'add csharpp skills'), 'the typed words changed', 'the answer is not in them');
    is(rows, reader('init', 'add csharp skill drop npm'), 'the typed words changed');
    is([head('init', 'add csharpp skills')], reader('init', 'add csharpp skills'), 'ok');
    const fixed = (extra = ''): Row[] => read('init', 'add csharp skill', 'settled: skills\nasks: 0', extra);
    assert.match(runBash([...rows, ...fixed(), ...walked('rules'), ...fixed(' --selection "$TMP/raw.json"')], EMIT).stderr, /and the agents, hooks, plugins tables/, 'no skills table is owed');
});

test('a naming ask put twice, and a text alone: --words follows the newest answer that counts', () =>
{
    const options: [string, string][] = [['csharp (Recommended)', 'skill'], ['Leave it out', 'x']];
    const after = (...answers: string[]): Row[] => [head('configure', 'add csharpp skill'), ...read('configure', 'add csharpp skill', 'ask unknown: csharpp - closest: csharp (skill)\nasks: 1'), ...answers.flatMap((a) => ask(UNKNOWN, a, options))];
    const [asTyped, csharp, npm] = ['csharpp', 'csharp', 'npm'].map((name) => reader('configure', `add ${name} skill`)) as [string, string, string];
    is(after('not sure'), asTyped, 'ok', 'a text alone is no answer');
    is(after('not sure'), reader('configure', 'add not sure'), 'the typed words changed');
    for (const [answers, runs, held] of [[['not sure', 'csharp (Recommended)'], csharp, asTyped], [['csharp (Recommended)', 'npm'], npm, csharp], [['npm', 'not sure'], npm, asTyped]] as const)
    {
        is(after(...answers), runs, 'ok', answers.join(' then '));
        is(after(...answers), held, 'the typed words changed', answers.join(' then '));
    }
    const settledBy = [...after('not sure', 'csharp (Recommended)'), ...read('configure', 'add csharp skill', 'settled: skills\nasks: 0')];
    is(settledBy, PLAN, 'ok');
    const inInit = [head('init', 'add csharpp'), ...read('init', 'add csharpp', 'asks: 1'), ...ask(UNKNOWN, 'not sure', options), ...ask(UNKNOWN, 'csharp (Recommended)', options), ...read('init', 'add csharp skill', 'settled: skills\nasks: 0')];
    assert.match(runBash(inInit, EMIT).stderr, /and the rules, agents, hooks, plugins tables/, 'the layer of the pick stays settled in init');
});

test('a consent is a whole option, and the newest one: a text that opens like it frees nothing', () =>
{
    const words = 'drop csharp skill';
    const rows = [head('init', words), ...read('init', words, 'asks: 1')];
    const agreed = reader('init', words, ' --agreed takes');
    const options: [string, string][] = [['Keep csharp (Recommended)', 'x'], ['Drop them all together', 'y']];
    const after = (...answers: string[]): Row[] => [...rows, ...answers.flatMap((a) => ask(TAKES, a, options))];
    const held = 'no answer for --agreed takes';
    is(after('Drop them all together, but keep the rule'), agreed, held);
    is(after('Drop them all together', 'Keep csharp (Recommended)'), agreed, held, 'the user changed it');
    is(after('Keep csharp (Recommended)', 'Drop them all together'), agreed, 'ok');
    is(after('Drop them all together', 'not sure'), agreed, 'ok');
    const goes = [head('uninstall', 'dotnet-wpf'), ...read('uninstall', 'dotnet-wpf', 'settled: skills\ndrop: skill dotnet-wpf\nasks: 0')];
    const remove: [string, string][] = [['Keep them (Recommended)', 'x'], ['Remove these 1', 'y']];
    const then = (...answers: string[]): Row[] => [...goes, ...answers.flatMap((a) => ask(REMOVE, a, remove))];
    is(then('Remove these 1 but not the skill'), PLAN, 'the removal is not confirmed');
    is(then('Remove these 1', 'Keep them (Recommended)'), PLAN, 'the removal is not confirmed');
    is(then('not sure', 'Remove these 1'), PLAN, 'ok');
});

test('--agreed takes: only the agreeing option frees it, and it has no valve', () =>
{
    const words = 'drop csharp skill';
    const rows = [head('init', words), ...read('init', words, 'settled: skills\nask takes: rule csharp-conventions - x\nasks: 1')];
    const agreed = reader('init', words, ' --agreed takes');
    const held = 'no answer for --agreed takes';
    is(rows, agreed, held);
    is([...rows, ...ask(TAKES, 'Keep csharp (Recommended)')], agreed, held);
    is([...rows, ...ask(TAKES, 'hm, yes?')], agreed, held, 'a free text');
    is([...rows, ...ask('Skills: keep the marked rows?', 'Drop them all together')], agreed, held, 'an answer to another question');
    is([...rows, ...thrice(agreed, held)], agreed, held, 'the fourth try');
    is([...rows, ...ask(TAKES, 'Drop them all together')], agreed, 'ok');
    is([...rows, ...ask(TAKES, 'Drop them all together')], reader('init', words, ' --refused takes'), 'no answer for --refused takes');
    is([...rows, ...ask(TAKES, 'Keep csharp (Recommended)')], reader('init', words, ' --refused takes'), 'ok');
    const kept = [...rows, ...ask(TAKES, 'Keep csharp'), ...read('init', words, 'settled: none\nasks: 0', ' --refused takes')];
    assert.match(runBash(kept, EMIT).stderr, /and the rules, agents, skills, hooks, plugins tables/, 'the line is empty: all five layers are owed');
    is([...kept, ...FIRST4, ...walked('hooks'), ...walked('plugins')], EMIT, 'ok', 'and no writing step is held');
});

test('--agreed needs has a valve; two open kinds need two answers', () =>
{
    const words = 'add aspnet-verifier';
    const rows = [head('configure', words), ...read('configure', words, 'asks: 1')];
    const agreed = reader('configure', words, ' --agreed needs');
    is(rows, agreed, 'no answer for --agreed needs');
    is([...rows, ...ask(NEEDS, 'Leave out what needs them')], agreed, 'no answer for --agreed needs');
    is([...rows, ...thrice(agreed, 'no answer for --agreed needs')], agreed, 'ok');
    is([...rows, ...ask(NEEDS, 'Add them too (Recommended)')], reader('configure', words, ' --agreed needs --agreed takes'), 'no answer for --agreed takes');
});

test('validate and update: the asks: 0 that counts comes from a call with --accepted', () =>
{
    const words = 'drop dotnet-testing skill';
    const first = [head('validate', words), ...read('validate', words, 'settled: skills\nasks: 0')];
    for (const step of [FINAL, PLAN, installer('update', ' --installed-only')]) is(first, step, UNSETTLED);
    is([...first, ...read('validate', words, 'settled: skills\nasks: 0', ACCEPTED)], FINAL, 'ok');
    const clash = [...first, ...read('validate', words, 'ask clash: rule csharp-conventions - x\nasks: 1', ACCEPTED)];
    for (const [answer, side] of [['Your line (Recommended)', 'refused'], ['The later answer', 'agreed']] as const)
    {
        const next = [...clash, ...ask(CLASH, answer)];
        is(next, reader('validate', words, ` --${side} clash${ACCEPTED}`), 'ok', answer);
        is([...next, ...read('validate', words, 'settled: skills\nasks: 0', ` --${side} clash${ACCEPTED}`)], installer('update', ' --installed-only'), 'ok', answer);
    }
    const update = [head('update', 'add sqlite skill'), ...read('update', 'add sqlite skill', 'settled: skills\nflags: --add "skill sqlite"\nasks: 0')];
    is(update, installer('update', ' --installed-only --add "skill sqlite"'), UNSETTLED);
    is([...update, ...read('update', 'add sqlite skill', 'settled: skills\nasks: 0', ACCEPTED)], installer('update', ' --installed-only --add "skill sqlite"'), 'ok');
    for (const words2 of ['', 'switch docs versioning to git', '--docs-versioning git']) is([head('update', words2)], installer('update', ' --installed-only'), 'ok', `untyped: ${words2}`);
});

test('a typed uninstall waits for its own confirmation, with no valve', () =>
{
    const words = 'drop dotnet-wpf skill';
    const rows = [head('uninstall', words), ...read('uninstall', words, 'settled: skills\ndrop: skill dotnet-wpf\nasks: 0')];
    const held = 'the removal is not confirmed';
    is(rows, PLAN, held);
    is([...rows, ...ask(REMOVE, 'Keep them (Recommended)')], PLAN, held);
    is([...rows, ...ask(REMOVE, 'fine')], PLAN, held);
    is([...rows, ...thrice(PLAN, held)], PLAN, held, 'the fourth try');
    is([...rows, ...ask(REMOVE, 'Remove these 1')], PLAN, 'ok');
    is([...rows, ...ask(REMOVE, 'Remove these 1'), ...read('uninstall', words, 'settled: skills\nasks: 0')], PLAN, held, 'a new result needs a new answer');
    is([head('uninstall', words), ...thrice(PLAN, UNSETTLED)], PLAN, held, 'past the first valve the confirmation still holds');
});

test('a line with words never runs the whole uninstall', () =>
{
    const whole = installer('uninstall');
    const held = 'a line with words never runs the whole uninstall';
    is([head('uninstall', 'drop dotnet-wpf skill'), ...read('uninstall', 'drop dotnet-wpf skill', 'asks: 0'), ...ask(REMOVE, 'Remove these 1')], whole, held);
    is([head('uninstall', 'everything please $x')], whole, held, 'a line that does not parse');
    is([head('uninstall', 'dotnet-wpf'), ...thrice(whole, held)], whole, held, 'the fourth try');
    is([head('uninstall', '')], whole, 'ok');
});

test('the uninstall verb is read before, between and after the options; an option\'s value is no verb', () =>
{
    const rows = [head('uninstall', 'dotnet-wpf')];
    const held = 'a line with words never runs the whole uninstall';
    const script = 'node "$TMP/repo/scripts/install/alfred-code.js"';
    for (const more of ['uninstall --source x --scope project', '--source x uninstall --scope project', '--source x --scope project uninstall', '--source x uninstall', '--scope=project uninstall']) is(rows, `${script} ${more}`, held, more);
    const other = [head('configure', 'drop sqlite skill')];
    is(other, `${script} --source uninstall update --installed-only`, UNSETTLED, 'an update, held as one');
    is(other, `${script} --source uninstall update --installed-only --print-plan`, 'ok', 'a read-back');
    is(rows, `${script} --source uninstall update --installed-only`, held, 'on a typed uninstall line the word alone holds');
    is([head('update', 'add sqlite skill')], `${script} --source "$TMP/repo" --installed-only update`, UNSETTLED, 'the verb of an update too');
});

// The rows a slash command leaves: the command, the skill's own body as a meta row, or its printed output.
const slash = (name: string, args = ''): Row => typed(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const builtIn = (name: string, out = 'done'): Row[] => [typed(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args></command-args>`), typed(`<local-command-stdout>${out}</local-command-stdout>`)];
const summary = (command: string): Row => ({ ...typed(`This session is being continued. The user ran /alfred-code:${command}.`), isCompactSummary: true });
const BETWEEN: [string, (command: string) => Row[]][] = [
    ['a summary', (command) => [summary(command)]],
    ['/compact', (command) => [summary(command), ...builtIn('compact', 'Compacted')]],
    ['/model', () => builtIn('model')],
    ['/model, bare', () => [typed('/model opus')]],
    ['/context', () => builtIn('context')],
    ['/alfred-code:mode:auto-run on', () => [slash('alfred-code:mode:auto-run', 'on')]],
    ['a skill\'s command', () => [slash('csharp'), { ...typed('the skill\'s body'), isMeta: true }]],
];
test('a slash command in the middle of a walk ends no hold, and the settled layers stay settled', () =>
{
    const goes = 'drop dotnet-wpf skill';
    const removal = [head('uninstall', goes), ...read('uninstall', goes, 'settled: skills\ndrop: skill dotnet-wpf\nasks: 0')];
    const dropped = [head('init', 'drop csharp skill'), ...read('init', 'drop csharp skill', 'settled: skills\nask takes: rule csharp-conventions - x\nasks: 1')];
    const agreed = reader('init', 'drop csharp skill', ' --agreed takes');
    const five = 'add sqlite skill wpf-verifier agent markdown-docs rule rules-session hook csharp-lsp plugin';
    for (const [name, rows] of BETWEEN)
    {
        is([...removal, ...rows('uninstall')], installer('uninstall'), 'a line with words never runs the whole uninstall', name);
        is([...removal, ...rows('uninstall')], PLAN, 'the removal is not confirmed', name);
        is([...removal, ...thrice(PLAN, 'the removal is not confirmed'), ...rows('uninstall')], PLAN, 'the removal is not confirmed', `${name}: past three`);
        is([...removal, ...rows('uninstall'), ...ask(REMOVE, 'Remove these 1')], PLAN, 'ok', name);
        is([...dropped, ...rows('init')], agreed, 'no answer for --agreed takes', name);
        is([...dropped, ...ask(TAKES, 'Drop them all together'), ...rows('init')], agreed, 'ok', name);
        is([head('configure', 'add sqlite skill'), ...rows('configure')], PLAN, UNSETTLED, name);
        is([head('init', five), ...read('init', five, 'settled: rules, agents, skills, hooks, plugins\nasks: 0'), ...rows('init')], EMIT, 'ok', name);
    }
    // After a summary the layers are judged too: a settled one owes no ask for its table, another one does.
    const init = [head('init', 'add sqlite skill'), ...read('init', 'add sqlite skill', 'settled: skills\nasks: 0'), summary('init')];
    is([...init, tbl('skills'), result('t-skills', 'total: 80 skills')], TABLE, 'ok');
    is([...init, tbl('rules'), result('t-rules', 'total: 9 rules')], TABLE, 'the rules ask never happened');
});

test('/clear and another setup command end the walk', () =>
{
    for (const [name, end] of [['/clear', builtIn('clear')], ['/clear, bare', [typed('/clear')]], ['/alfred-code:status', [slash('alfred-code:status')]]] as [string, Row[]][])
    {
        is([head('uninstall', 'dotnet-wpf'), ...end], installer('uninstall'), 'ok', name);
        is([head('configure', 'add sqlite skill'), ...end], PLAN, 'ok', name);
    }
    is([head('uninstall', 'dotnet-wpf'), head('uninstall', '')], installer('uninstall'), 'ok', 'the bare command after the typed one');
});

test('an abandoned walk holds the stack\'s own setup calls alone', () =>
{
    for (const command of ['configure', 'uninstall'])
    {
        const rows = [head(command, 'add sqlite skill'.replace('add', command === 'uninstall' ? 'drop' : 'add')), typed('leave that - fix the build'), ...builtIn('model')];
        for (const other of ['node build.js', 'node scripts/release.js install', 'npm test', 'git commit -m "uninstall the old hook"', 'node scripts/install.js uninstall', 'node "$TMP/repo/scripts/apply-plan.js" check --repo x',
            'node "$TMP/repo/scripts/stack-select.js" --redundant --installed i.json', installer('update', ' --installed-only --print-plan')]) is(rows, other, 'ok', `${command}: ${other}`);
        assert.strictEqual(run(rows, { questions: [{ question: 'Which test first?', header: 'x', options: [{ label: 'A', description: 'x' }, { label: 'B', description: 'y' }] }] }).status, 0, command);
        is(rows, PLAN, UNSETTLED, command);
    }
});

test('Walk the areas instead ends the typed state in configure, init and validate', () =>
{
    const before = (command: string): Row[] => [head(command, 'add csharpp'), ...read(command, 'add csharpp', 'ask unknown: csharpp - closest: csharp (skill)\nasks: 1'), ...ask(UNKNOWN, 'Walk the areas instead')];
    is(before('configure'), PLAN, 'ok');
    is([...before('configure'), tbl('skills'), result('t-skills', 'total: 80 skills')], TABLE, 'the skills ask never happened');
    assert.match(runBash(before('init'), EMIT).stderr, /and the rules, agents, skills, hooks, plugins tables/);
    is(before('validate'), FINAL, 'ok');
});

const input = (question: string): AskInput => ({ questions: [{ question, header: 'x', options: [{ label: 'A (Recommended)', description: 'x' }, { label: 'B', description: 'y' }] }] });
test('a typed ask right after an audit call is no ask without its table; any other ask there is', () =>
{
    for (const [command, flag] of [['init', 'missing'], ['validate', 'redundant']] as const)
    {
        const rows = [head(command, 'drop csharp skill'), audit(flag), result('t1', '')];
        for (const question of [UNKNOWN, TAKES, NEEDS, CLASH, 'Two layers hold angular-conventions: rule and skill. Which one?'])
        {
            assert.strictEqual(run(rows, input(question)).status, 0, `${command}: ${question}`);
            assert.ok(!voided(runPost(rows, { questions: input(question).questions, answers: { [question]: 'A (Recommended)' }, annotations: {} }, {}, input(question))), `${command}: ${question}`);
        }
        assert.ok(voided(runPost(rows, { questions: input('Pick?').questions, answers: { 'Pick?': 'A (Recommended)' }, annotations: {} }, {}, input('Pick?'))), command);
    }
});

test('malformed rows in the transcript keep every hold, through the entry', () =>
{
    const broken = (questions: unknown, answers: unknown): Row[] => { const id = `m${++n}`; return [call(id, 'AskUserQuestion', { questions }), { ...result(id, 'User has answered'), toolUseResult: { answers } }]; };
    const values: unknown[] = ['x', null, 7, [], ['x'], [null], {}, undefined];
    const junk: Row[] = [
        ...values.flatMap((v) => [...broken(v, { [REMOVE]: 'Remove these 1' }), ...broken([{ question: REMOVE, options: v }], { [REMOVE]: 'Remove these 1' }), ...broken([{ question: v, options: [] }], v)]),
        ...values.flatMap((v) => [call(`m${++n}`, 'AskUserQuestion', v), call(`m${++n}`, 'Bash', v), call(`m${++n}`, 'Bash', { command: v }), { type: 'assistant', message: v }, { type: 'assistant', message: { content: v } }, { type: 'user', message: { content: [v] } }]),
        ...values.map((v) => ({ ...result(`m${n}`, 'x'), toolUseResult: v })), ...values.map((v) => v as Row),
    ].filter((r) => r !== undefined);
    const goes = 'drop dotnet-wpf skill';
    const removal = [head('uninstall', goes), ...read('uninstall', goes, 'settled: skills\ndrop: skill dotnet-wpf\nasks: 0')];
    is([head('uninstall', 'dotnet-wpf'), ...junk], installer('uninstall'), 'a line with words never runs the whole uninstall');
    is([...removal, ...junk], PLAN, 'the removal is not confirmed');
    is([head('init', 'drop csharp skill'), ...read('init', 'drop csharp skill', 'asks: 1'), ...junk], reader('init', 'drop csharp skill', ' --agreed takes'), 'no answer for --agreed takes');
    is([head('configure', 'add sqlite skill'), ...junk], PLAN, UNSETTLED);
    // One at a time too, so no row hides behind another one's throw.
    for (const row of junk) is([...removal, row], PLAN, 'the removal is not confirmed', JSON.stringify(row));
    is([...removal, ...junk, ...ask(REMOVE, 'Remove these 1')], PLAN, 'ok', 'and a true answer after them still frees');
    for (const question of values) assert.strictEqual(run(removal, { questions: question } as unknown as AskInput).status, 0, 'an ask of another shape is no denial');
});
