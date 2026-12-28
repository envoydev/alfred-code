// What the layer-table gate reads from a typed line (scripts/layer-table/typed.mts), on transcript rows; the hook's entry is tests/layer-table-gate-typed.test.mts.
import assert from 'node:assert/strict';
import test from 'node:test';
import graph from '../meta/stack-graph.json' with { type: 'json' };
import { installerCalls } from '../scripts/layer-table/installer-call.mts';
import { layerTableState } from '../scripts/layer-table/state.mts';
import { typedState, typedStep, typedWalk, wholeUninstall, type TypedState } from '../scripts/layer-table/typed.mts';
import type { Graph } from '../scripts/stack-select/types.mts';
import { catalogOf } from '../scripts/typed-selection/catalog.mts';

Object.assign(layerTableState, { ownId: 'own', harnessPrompt: (p: string) => p.startsWith('<task-notification>'), askTimedOut: (r: string) => r.includes('No response after') });
const CATALOG = catalogOf(graph as unknown as Graph);
type Row = Record<string, unknown>;
const user = (content: unknown, more: Row = {}): Row => ({ type: 'user', message: { content }, ...more });
const head = (command: string, words: string): Row => user(`<command-message>alfred-code:${command}</command-message>\n<command-name>/alfred-code:${command}</command-name>\n<command-args>${words}</command-args>`);
let n = 0;
const bash = (command: string, out: string, is_error = false): Row[] =>
{
    const id = `b${++n}`;
    return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }, user([{ type: 'tool_result', tool_use_id: id, content: out, is_error }])];
};
const sel = (words: string, out: string, command = 'configure'): Row[] => bash(`node "$TMP/repo/scripts/typed-selection.js" --for ${command} --words "${words}"`, out);
const ask = (question: string, answer: string, options: [string, string][] = [['One', 'x'], ['Other', 'y']], record = true): Row[] =>
{
    const id = `a${++n}`;
    return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question, options: options.map(([label, description]) => ({ label, description })) }] } }] } },
        user([{ type: 'tool_result', tool_use_id: id, content: 'answered' }], record ? { toolUseResult: { answers: { [question]: answer } } } : {})];
};
const walkOf = (...rows: Row[]) => typedWalk(rows.map((r) => JSON.stringify(r)));
function state(...rows: Row[]): TypedState { const w = walkOf(...rows); assert.ok(w); return typedState(w, CATALOG); }
const settled = (s: TypedState): string => [...s.settled].join(',');

test('the walk passes over every slash command but /clear and the six setup commands, and its settled layers stay', () =>
{
    const rows = [head('configure', 'add sqlite skill'), ...sel('add sqlite skill', 'settled: skills\nasks: 0')];
    const tagged = (name: string): Row => user(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>on</command-args>`);
    const builtIn = (name: string): Row => user(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args></command-args>`);
    for (const row of [builtIn('compact'), builtIn('model'), builtIn('context'), user('/model opus'), tagged('csharp'), tagged('other-plugin:status'), tagged('alfred-code:mode:auto-run'), user('/alfred-code:mode:auto-run on')])
    {
        const s = state(...rows, row, user('go on'));
        assert.deepStrictEqual([s.command, settled(s)], ['configure', 'skills'], JSON.stringify(row));
    }
    for (const row of [builtIn('clear'), user('/clear'), tagged('alfred-code:status'), user('/alfred-code:status skills')]) assert.strictEqual(walkOf(...rows, row, user('go on')), null, JSON.stringify(row));
    assert.strictEqual(walkOf(...rows, tagged('alfred-code:uninstall'))?.command, 'uninstall', 'another writing command opens its own walk');
});

test('the installer\'s verb: before, between and after options, and never an option\'s value', () =>
{
    const script = 'node "$TMP/repo/scripts/install/alfred-code.js"';
    const read = (more: string): string => installerCalls(`${script}${more}`).map((c) => `${c.verb ?? 'none'}${c.printPlan ? ' print' : ''}`).join(', ');
    for (const more of [
        ' uninstall --source "$TMP/repo" --scope project', ' --source "$TMP/repo" uninstall --scope project', ' --source "$TMP/repo" --scope project uninstall', ' --source x uninstall',
        ' --scope=project uninstall', ' --keep-pins uninstall', ' --add "skill npm" uninstall', ' --browsers chrome uninstall', ' \'uninstall\'', ' --source \\\n  x \\\n  uninstall', ' 2>&1 uninstall', ' > "$TMP/x.log" uninstall',
        ' --scope "$(node "$TMP/repo/scripts/install/stamp.js" scope .)" uninstall', ' --scope $(node "$TMP/repo/scripts/install/stamp.js" scope .) uninstall',
    ]) assert.strictEqual(read(more), 'uninstall', more);
    for (const more of [' --source uninstall update', ' --source=uninstall update', ' --plan-out uninstall update', ' --memory-level uninstall update', ' --drop "skill uninstall" update', ' update ; echo uninstall', ' update --plan-out --print-plan'])
        assert.strictEqual(read(more), 'update', more);
    for (const more of [' update --installed-only --print-plan --plan-out x', ' --print-plan --source x update', ' update --scope $(cat s) --print-plan']) assert.strictEqual(read(more), 'update print', more);
    for (const more of ['', ' --source uninstall', ' --scope project ; echo uninstall', ' --scope project && uninstall', ' --help\nuninstall']) assert.strictEqual(read(more), 'none', more);
    assert.deepStrictEqual(installerCalls(`bash -c '${script} --source x uninstall' ; ${script} update`).map((c) => c.verb), ['uninstall', 'update']);
    assert.deepStrictEqual(installerCalls(`${script} --source ${script} uninstall`).map((c) => c.verb), [null, 'uninstall']);
    assert.deepStrictEqual(installerCalls('npm install && git status'), []);
    const from = performance.now();
    installerCalls(' install/alfred-code.js'.repeat(5000));
    assert.ok(performance.now() - from < 2000, 'a long command is read once');
});

test('the typed row: tagged or bare, past a compaction, a shell row and a harness prompt; /clear ends it', () =>
{
    const summary = user('ran /alfred-code:configure', { isCompactSummary: true });
    assert.deepStrictEqual([walkOf(head('configure', 'add npm skill'))?.words, walkOf(user('/alfred-code:init drop npm'))?.command], ['add npm skill', 'init']);
    assert.strictEqual(walkOf(head('update', 'add npm'), summary, user('<bash-input>ls</bash-input>'), user('<task-notification>x</task-notification>'), user('go on'))?.words, 'add npm');
    assert.strictEqual(walkOf(head('update', 'add npm'), user('/clear')), null);
    assert.strictEqual(walkOf(user('hello')), null);
    assert.strictEqual(walkOf(user('/alfred-code:status skills')), null);
    assert.ok(walkOf(head('configure', 'add npm'), user({ odd: true })), 'a row of another shape is passed over');
});

test('settled: from the first asks: 0, by the line and never past what the script says', () =>
{
    const line = head('init', 'add sqlite skill and wpf-verifier agent');
    assert.strictEqual(settled(state(line)), '');
    const read = (out: string): TypedState => state(line, ...sel('x', out, 'init'));
    assert.strictEqual(settled(read('settled: agents, skills\nasks: 0')), 'agents,skills');
    assert.strictEqual(settled(read('settled: rules, agents, skills\nasks: 0')), 'agents,skills', 'the script cannot add a layer');
    assert.strictEqual(settled(read('settled: skills\nasks: 0')), 'skills');
    assert.strictEqual(settled(read('settled: agents, skills\nask takes: x\nasks: 1')), '');
    assert.strictEqual(read('settled: none\nasks: 0').ended, true);
});

const UNKNOWN = 'No item is named csharpp. Which one did you mean?';
const TWO = 'Two layers hold angular-conventions: rule and skill. Which one?';
const names = (s: TypedState): string => (s.line ?? []).map((t) => `${t.verb} ${t.name} ${t.layer}`).join('; ');
const NAMED: [string, string][] = [['csharp (Recommended)', 'skill'], ['Leave it out', 'x'], ['Walk the areas instead', 'x']];
const LAYERS: [string, string][] = [['rule (Recommended)', 'x'], ['skill', 'x'], ['Both', 'x']];
test('the naming answers change the line: an option, a typed name, Both, and Leave it out', () =>
{
    const line = head('init', 'add dotnet-testing csharpp skills');
    assert.strictEqual(names(state(line, ...ask(UNKNOWN, 'csharp (Recommended)', [['csharp (Recommended)', 'skill']]))), 'add dotnet-testing skills; add csharp skills');
    assert.strictEqual(names(state(line, ...ask(UNKNOWN, 'npm', NAMED))), 'add dotnet-testing skills; add npm skills');
    assert.strictEqual(names(state(line, ...ask(UNKNOWN, 'Leave it out', NAMED))), 'add dotnet-testing skills');
    assert.strictEqual(names(state(line, ...ask(UNKNOWN, 'csharp', undefined, false))), 'add dotnet-testing skills; add csharpp skills', 'no record, no answer');
    assert.strictEqual(names(state(head('configure', 'add angular-conventions'), ...ask(TWO, 'Both', LAYERS))), 'add angular-conventions rules; add angular-conventions skills');
    assert.ok(state(line, ...ask(UNKNOWN, 'Walk the areas instead', NAMED)).ended);
    assert.ok(state(head('init', 'add csharpp'), ...ask(UNKNOWN, 'Leave it out', NAMED)).ended, 'no name is left');
});
test('a naming ask put twice: a text is no answer, and the newest answer that counts stands', () =>
{
    const line = head('init', 'add dotnet-testing csharpp skills');
    const after = (...answers: string[]): string => names(state(line, ...answers.flatMap((a) => ask(UNKNOWN, a, NAMED))));
    const [none, csharp, npm] = ['csharpp skills', 'csharp skills', 'npm skills'].map((n) => `add dotnet-testing skills; add ${n}`);
    assert.deepStrictEqual([after('not sure'), after('csharp skill'), after('csharp (Recommended), Leave it out')], [none, none, none]);
    assert.deepStrictEqual([after('not sure', 'csharp (Recommended)'), after('csharp (Recommended)', 'npm'), after('npm', 'not sure')], [csharp, npm, npm]);
    assert.strictEqual(after('Leave it out', 'csharp (Recommended)'), csharp);
    assert.ok(!state(line, ...ask(UNKNOWN, 'Walk the areas instead', NAMED), ...ask(UNKNOWN, 'npm', NAMED)).ended);
    const both = state(line, ...sel('x', 'settled: skills\nasks: 0', 'init'),...bash('node "$TMP/repo/scripts/typed-selection.js" answer --asked csharpp --typed "npm"', 'pick: npm skill'));
    assert.strictEqual(settled(both), 'skills', 'the reader of one answer is no call of the line');
    assert.strictEqual(both.newest?.asks, 0);
});

const PLAN = 'node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo"';
test('a line that parses holds the writing steps; one that does not, and no catalog, settle nothing', () =>
{
    const line = head('configure', 'add sqlite skill');
    assert.match(typedStep(state(line), PLAN)?.text ?? '', /the typed line is not settled/);
    assert.strictEqual(typedStep(state(line, ...sel('add sqlite skill', 'settled: skills\nasks: 0')), PLAN), null);
    const bad = state(head('configure', 'add'));
    assert.deepStrictEqual([bad.line, bad.owesNoAsk, typedStep(bad, PLAN)], [null, false, null]);
    const w = walkOf(line, ...sel('add sqlite skill', 'settled: skills\nasks: 0'));
    assert.ok(w);
    assert.strictEqual(typedState(w, null).settled.size, 0);
    assert.ok(typedStep(typedState({ ...w, steps: [] }, null), PLAN), 'the fail-closed state of the hook holds the step');
});
test('the whole uninstall: denied with words that do not parse, free for the bare command', () =>
{
    const whole = 'node "$TMP/repo/scripts/install/alfred-code.js" uninstall --scope project';
    const of = (words: string) => { const w = walkOf(head('uninstall', words)); assert.ok(w); return wholeUninstall(w, whole); };
    assert.deepStrictEqual([of('all of it $x')?.branch, of('')], ['whole uninstall', null]);
});

// Each field the reader takes from an ask, a call and their results, broken in each way a file can hold it.
const BROKEN: unknown[] = ['x', null, 7, true, [], ['x'], [null], {}, { toString: null }, undefined];
const FIELDS: [string, (ask: Row, answer: Row, value: unknown) => void][] = [
    ['message', (a, _r, v) => { a.message = v; }], ['content', (a, _r, v) => { (a.message as Row).content = v; }], ['the block', (a, _r, v) => { (a.message as Row).content = [v]; }],
    ['input', (a, _r, v) => { blockOf(a).input = v; }], ['questions', (a, _r, v) => { (blockOf(a).input as Row).questions = v; }], ['a question', (a, _r, v) => { (blockOf(a).input as Row).questions = [v]; }],
    ['its text', (a, _r, v) => { questionOf(a).question = v; }], ['its options', (a, _r, v) => { questionOf(a).options = v; }], ['an option', (a, _r, v) => { questionOf(a).options = [v]; }],
    ['the result row\'s message', (_a, r, v) => { r.message = v; }], ['its content', (_a, r, v) => { (r.message as Row).content = v; }], ['the result block', (_a, r, v) => { (r.message as Row).content = [v]; }],
    ['the result\'s id', (_a, r, v) => { blockOf(r).tool_use_id = v; }], ['the result\'s text', (_a, r, v) => { blockOf(r).content = v === 'x' ? 7 : v; }],
    ['toolUseResult', (_a, r, v) => { r.toolUseResult = v; }], ['answers', (_a, r, v) => { (r.toolUseResult as Row).answers = v; }],
    ['an answer', (_a, r, v) => { const q = r.toolUseResult as { answers: Row }; for (const k of Object.keys(q.answers)) q.answers[k] = v; }],
];
const blockOf = (row: Row): Row => ((row.message as Row).content as Row[])[0] ?? {};
const questionOf = (row: Row): Row => ((blockOf(row).input as Row).questions as Row[])[0] ?? {};
const verdictOf = (line: string[], cmd: string): string | null =>
{
    const w = typedWalk(line);
    assert.ok(w, 'the command and its words stay');
    return wholeUninstall(w, cmd)?.branch ?? typedStep(typedState(w, CATALOG), cmd)?.branch ?? null;
};
const jsonOf = (...rows: Row[]): string[] => rows.map((r) => JSON.stringify(r));
test('a malformed row of any kind frees nothing and stops nothing', () =>
{
    const REMOVE = 'Remove 1 item from this project? Goes: dotnet-wpf, and with them nothing more.';
    const TAKES = 'Dropping csharp takes 1 more with it: rule csharp-conventions - requires csharp. Go on?';
    const agreed = 'node "$TMP/repo/scripts/typed-selection.js" --for init --words "drop csharp skill" --agreed takes';
    const cases: [string, () => Row[], () => Row[], string][] = [
        [PLAN, () => [head('uninstall', 'drop dotnet-wpf skill'), ...sel('drop dotnet-wpf skill', 'settled: skills\ndrop: skill dotnet-wpf\nasks: 0', 'uninstall')], () => ask(REMOVE, 'Remove these 1', [['Keep them (Recommended)', 'x'], ['Remove these 1', 'y']]), 'typed uninstall'],
        [agreed, () => [head('init', 'drop csharp skill'), ...sel('drop csharp skill', 'settled: skills\nasks: 1', 'init')], () => ask(TAKES, 'Drop them all together', [['Keep csharp (Recommended)', 'x'], ['Drop them all together', 'y']]), 'typed takes'],
        [PLAN, () => [head('configure', 'add sqlite skill')], () => sel('add sqlite skill', 'settled: skills\nasks: 0'), 'typed line'],
    ];
    let count = 0;
    for (const [cmd, before, frees, branch] of cases)
    {
        assert.strictEqual(verdictOf(jsonOf(...before(), ...frees()), cmd), null, `${branch}: well formed, it frees`);
        for (const [field, breaks] of FIELDS)
            for (const value of BROKEN)
            {
                const [a, r] = frees();
                assert.ok(a && r);
                // The third case is a call: it has no question and no answer to break.
                if (branch === 'typed line' && /question|options?$|text$|toolUseResult|answers?$/.test(field) && field !== 'the result\'s text') continue;
                breaks(a, r, value);
                assert.strictEqual(verdictOf(jsonOf(...before(), a, r), cmd), branch, `${branch}: ${field} = ${JSON.stringify(value)}`);
                count++;
            }
        const [a, r] = jsonOf(...frees());
        assert.ok(a && r);
        const half = (line: string): string => line.slice(0, Math.floor(line.length / 2));
        for (const lines of [[half(a), r], [a, half(r)], ['7', 'null', '"x"', '[]', '{}', '']]) assert.strictEqual(verdictOf([...jsonOf(...before()), ...lines], cmd), branch, `${branch}: half a line`);
    }
    assert.ok(count > 400, String(count));
});
