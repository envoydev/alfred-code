// A typed line against a set of rows (scripts/typed-selection/resolve.mts): over a small graph for each kind of line, and over the shipped one
// for the closure, which must be the one stack-select.js works with.
import assert from 'node:assert/strict';
import test from 'node:test';
import shipped from '../meta/stack-graph.json' with { type: 'json' };
import recs from '../meta/recommendations.json' with { type: 'json' };
import { computeClosure, withAlways } from '../scripts/stack-select/closure.mts';
import type { Graph, Selection } from '../scripts/stack-select/types.mts';
import { catalogOf, closest, place } from '../scripts/typed-selection/catalog.mts';
import { parse } from '../scripts/typed-selection/parse.mts';
import { emptyMemory, resolve, rowsOf, said, selectionOf, within } from '../scripts/typed-selection/resolve.mts';
import type { Command, Placed, ResolveInput, Resolved, Row } from '../scripts/typed-selection/types.mts';

const none = { mcps: [], plugins: [] };
const node = (skills: string[], agents: string[] = []) => ({ skills, agents, ...none });
const GRAPH: Graph = {
    rules: { 'sharp-rule': node(['sharp', 'testing']), 'base-rule': node(['base']), twin: node([]) },
    agents: { builder: node(['sharp', 'web']), checker: node(['sharp', 'quality']) },
    skills: Object.fromEntries(['sharp', 'testing', 'web', 'quality', 'base', 'store', 'twin'].map((n) => [n, none])),
    catalog: { mcps: [], plugins: ['sharp-lsp'], hooks: ['rules-session', 'guard-x'] },
} as unknown as Graph;
const ALWAYS = { rules: ['base-rule'] };
const EMPTY: Selection = {};

type Over = Partial<Omit<ResolveInput, 'typed' | 'graph'>> & { graph?: Graph };
function run(command: Exclude<Command, 'status'>, text: string, base: Selection, over: Over = {}): Resolved
{
    const parsed = parse(text, command);
    assert.ok(parsed.kind === 'change', text);
    return resolve({ graph: GRAPH, always: ALWAYS, memory: emptyMemory(command), agreed: [], refused: [], marks: null, inherited: null, ignored: [], later: null, ...over, command, typed: parsed.typed, base });
}

test('place: the layer word, the one layer that holds a name, a wrong word, two layers, no row', () =>
{
    const c = catalogOf(GRAPH);
    assert.deepStrictEqual(place({ verb: 'add', name: 'sharp', layer: null }, c), { placed: { verb: 'add', name: 'sharp', layer: 'skills' }, moved: false });
    assert.deepStrictEqual(place({ verb: 'add', name: 'builder', layer: 'skills' }, c), { placed: { verb: 'add', name: 'builder', layer: 'agents' }, moved: true });
    assert.deepStrictEqual(place({ verb: 'add', name: 'twin', layer: 'rules' }, c), { placed: { verb: 'add', name: 'twin', layer: 'rules' }, moved: false });
    assert.deepStrictEqual(place({ verb: 'add', name: 'twin', layer: null }, c), { layers: ['rules', 'skills'] });
    assert.deepStrictEqual(place({ verb: 'add', name: 'sharpp', layer: 'skills' }, c), { unknown: true });
    assert.deepStrictEqual(closest({ verb: 'add', name: 'sharpp', layer: 'skills' }, c).map(said), ['skill sharp', 'plugin sharp-lsp']);
    assert.deepStrictEqual(closest({ verb: 'add', name: 'zzzzzz', layer: null }, c), []);
});

const HELD: Selection = { rules: ['sharp-rule'], agents: ['builder'], skills: ['sharp', 'testing', 'web'], hooks: ['guard-x', 'rules-session'] };
const LINES: [Exclude<Command, 'status'>, string, Selection, string[]][] = [
    ['configure', 'add store skill', EMPTY, ['settled: skills', 'add: skill store', 'asks: 0']],
    ['configure', 'add sharp skill', HELD, ['settled: skills', 'already: skill sharp', 'asks: 0']],
    ['configure', 'drop store skill', HELD, ['settled: skills', 'already: skill store', 'asks: 0']],
    ['configure', 'add checker skill', HELD, ['moved: checker - agent, not skill', 'settled: agents', 'add: agent checker', 'ask needs: skill quality - agent checker', 'asks: 1']],
    ['configure', 'add sharpp skill', HELD, ['ask unknown: sharpp (add) - closest: sharp (skill), sharp-lsp (plugin)', 'asks: 1']],
    ['configure', 'drop sharpp skill', HELD, ['ask unknown: sharpp (drop) - closest: sharp (skill), sharp-lsp (plugin)', 'asks: 1']],
    ['uninstall', 'sharpp', HELD, ['ask unknown: sharpp (drop) - closest: sharp (skill), sharp-lsp (plugin)', 'asks: 1']],
    ['configure', 'add zzzzzz', HELD, ['ask unknown: zzzzzz (add) - closest: none', 'asks: 1']],
    ['configure', 'add twin', HELD, ['ask two-layers: twin - rules, skills', 'asks: 1']],
    ['configure', 'drop web skill', HELD, ['settled: skills', 'drop: skill web', 'ask takes: agent builder - requires skill web', 'asks: 1']],
    ['configure', 'drop base-rule', HELD, ['settled: rules', 'locked: rule base-rule - every install carries it', 'asks: 0']],
    ['configure', 'drop base skill', HELD, ['settled: skills', 'locked: skill base - required by the always-on rule base-rule', 'asks: 0']],
    ['configure', 'drop rules-session', HELD, ['settled: hooks', 'locked: hook rules-session - every install carries it', 'asks: 0']],
    ['configure', 'drop builder agent', HELD, ['settled: agents', 'drop: agent builder', 'orphan: skill web - required by agent builder', 'asks: 0']],
    ['uninstall', 'web skill', HELD, ['settled: skills', 'drop: skill web', 'takes: agent builder - requires skill web', 'asks: 0']],
];
for (const [command, text, base, expected] of LINES) test(`${command} ${text}`, () => assert.deepStrictEqual(run(command, text, base).lines, expected));

test('a drop whose layer word does not hold the name asks, and drops nothing', () =>
{
    const made = run('configure', 'drop sharp rule', HELD);
    assert.match(made.lines[0] ?? '', /^ask unknown: sharp \(drop\) - closest: sharp \(skill\)/);
    assert.deepStrictEqual([made.lines.at(-1), made.asks, made.drops], ['asks: 1', 1, []]);
    assert.deepStrictEqual(place({ verb: 'drop', name: 'sharp', layer: 'rules' }, catalogOf(GRAPH)), { unknown: true });
    assert.deepStrictEqual(place({ verb: 'drop', name: 'sharp', layer: 'skills' }, catalogOf(GRAPH)), { placed: { verb: 'drop', name: 'sharp', layer: 'skills' }, moved: false });
});
test('two letters swapped are one edit', () =>
{
    assert.deepStrictEqual(closest({ verb: 'add', name: 'nmp', layer: null }, new Map([['npm', ['skills' as const]]])), [{ layer: 'skills', name: 'npm' }]);
});
test('a hook drop on an install whose hooks layer was not read is told and not made', () =>
{
    const made = run('configure', 'drop guard-x hook', HELD, { hooksUnread: true });
    assert.deepStrictEqual(made.lines, ['settled: hooks', 'plan answered: hooks=no - the hooks layer is not walked, so hook guard-x stays', 'asks: 0']);
    assert.deepStrictEqual(made.drops, []);
    assert.deepStrictEqual(run('configure', 'drop guard-x hook', HELD).drops.map(said), ['hook guard-x']);
});

test('an agreed kind joins or goes; a refused one leaves out the rows it hangs on', () =>
{
    const needs = run('configure', 'add checker agent store skill', HELD);
    assert.strictEqual(needs.asks, 1);
    const agreed = run('configure', 'add checker agent store skill', HELD, { memory: needs.memory, agreed: ['needs'] });
    assert.deepStrictEqual([agreed.asks, agreed.adds.map(said)], [0, ['agent checker', 'skill store', 'skill quality']]);
    const refused = run('configure', 'add checker agent store skill', HELD, { memory: needs.memory, refused: ['needs'] });
    assert.deepStrictEqual([refused.asks, refused.adds.map(said)], [0, ['skill store']]);

    const takes = run('configure', 'drop web skill', HELD);
    const goes = run('configure', 'drop web skill', HELD, { memory: takes.memory, agreed: ['takes'] });
    assert.deepStrictEqual([goes.asks, goes.drops.map(said)], [0, ['skill web', 'agent builder']]);
    const kept = run('configure', 'drop web skill', HELD, { memory: takes.memory, refused: ['takes'] });
    assert.deepStrictEqual(kept.lines, ['settled: none', 'out: drop skill web - your answer left it out', 'asks: 0'], 'a line that refusals empty');
});

test('an agreement covers the rows it was asked about: a row that comes up later asks again', () =>
{
    const first = run('configure', 'drop web skill', HELD);
    const more = run('configure', 'drop web skill', { ...HELD, agents: ['builder', 'checker'], rules: [] }, { memory: { ...first.memory, agreed: [], open: { needs: [], takes: [], clash: [] } }, agreed: ['takes'] });
    assert.strictEqual(more.asks, 1, 'nothing was open, so the flag agrees to nothing');
});

// validate and update: the second call reads the later answers.
test('a later add that needs a dropped row is a clash, and so are a removal a typed add needs and an add of a dropped row', () =>
{
    const base: Selection = { skills: ['testing', 'sharp'] };
    const first = run('validate', 'drop testing skill', base);
    const later = [{ verb: 'add' as const, layer: 'rules' as const, name: 'sharp-rule', text: '+ rule sharp-rule' }];
    const clash = run('validate', 'drop testing skill', base, { memory: first.memory, later });
    assert.deepStrictEqual(clash.lines, ['settled: skills', 'drop: skill testing', 'ask clash: rule sharp-rule - needs skill testing, which your line drops', 'asks: 1']);
    const mine = run('validate', 'drop testing skill', base, { memory: clash.memory, later, refused: ['clash'] });
    assert.deepStrictEqual([mine.asks, mine.drops.map(said), mine.later], [0, ['skill testing'], []]);
    const theirs = run('validate', 'drop testing skill', base, { memory: clash.memory, later, agreed: ['clash'] });
    assert.deepStrictEqual([theirs.asks, theirs.drops, theirs.later.map(said)], [0, [], ['rule sharp-rule']]);
    assert.deepStrictEqual(theirs.lines, ['settled: skills', 'out: drop skill testing - your answer left it out', 'asks: 0'], 'at a second call a settled layer stays settled');

    const removal = run('validate', 'add builder agent', HELD, { later: [{ verb: 'drop', layer: 'skills', name: 'web' }] });
    assert.ok(removal.lines.includes('ask clash: skill web - needed by agent builder of your line'), removal.lines.join('\n'));
    const back = run('validate', 'drop testing skill', base, { later: [{ verb: 'add', layer: 'skills', name: 'testing' }] });
    assert.ok(back.lines.includes('ask clash: skill testing - your line drops it'), back.lines.join('\n'));
});

// init: the marked rows stand in for the layers the line does not name, and the second call reads the walk's picks.
test('init: a marked row that needs a drop asks at once; picked again it clashes; an untouched walk asks nothing', () =>
{
    const marks: Selection = { rules: ['sharp-rule'], skills: ['store'] };
    const first = run('init', 'drop sharp skill', marks, { marks });
    assert.deepStrictEqual(first.lines, ['settled: skills', 'drop: skill sharp', 'ask takes: rule sharp-rule - requires skill sharp', 'asks: 1']);
    const agreed = run('init', 'drop sharp skill', marks, { marks, memory: first.memory, agreed: ['takes'] });
    assert.deepStrictEqual([agreed.asks, agreed.drops.map(said)], [0, ['skill sharp', 'rule sharp-rule']]);
    const quiet = run('init', 'drop sharp skill', { skills: ['store'] }, { marks, memory: agreed.memory, later: [] });
    assert.strictEqual(quiet.asks, 0);
    assert.deepStrictEqual(quiet.drops.map(said), ['skill sharp', 'rule sharp-rule']);
    const picked = run('init', 'drop sharp skill', { rules: ['sharp-rule'], skills: ['store'] }, { marks, memory: agreed.memory, later: [] });
    assert.deepStrictEqual(picked.lines.slice(-2), ['ask clash: rule sharp-rule - needs skill sharp, which your line drops', 'asks: 1']);
});
test('init: a need of a layer still to be walked is not asked, and a later pick that needs a row of a settled one is', () =>
{
    assert.strictEqual(run('init', 'add checker agent', EMPTY, { marks: EMPTY }).asks, 0, 'the skills layer is still to be walked');
    const settled = run('init', 'add store skill', EMPTY, { marks: EMPTY });
    const picked = run('init', 'add store skill', { agents: ['checker'], skills: ['store'] }, { marks: EMPTY, memory: settled.memory, later: [] });
    assert.deepStrictEqual(picked.lines.slice(-3), ['ask needs: skill quality - agent checker', 'ask needs: skill sharp - agent checker', 'asks: 2']);
});
test('init in a child: a parent rule that needs a dropped skill clashes while no ignore line names it', () =>
{
    const inherited: Selection = { rules: ['sharp-rule'], skills: ['sharp', 'testing'] };
    const first = run('init', 'drop sharp skill', EMPTY, { marks: EMPTY, inherited });
    assert.deepStrictEqual(first.lines, ['settled: skills', 'drop: skill sharp - from root', 'ask takes: rule sharp-rule - requires skill sharp', 'asks: 1']);
    const agreed = run('init', 'drop sharp skill', EMPTY, { marks: EMPTY, inherited, memory: first.memory, agreed: ['takes'] });
    const ignored = agreed.drops.map(({ layer, name }) => ({ layer, name }));
    assert.strictEqual(run('init', 'drop sharp skill', EMPTY, { marks: EMPTY, inherited, memory: agreed.memory, ignored, later: [] }).asks, 0);
    const kept = run('init', 'drop sharp skill', EMPTY, { marks: EMPTY, inherited, memory: agreed.memory, ignored: ignored.filter((r) => r.layer !== 'rules'), later: [] });
    assert.ok(kept.lines.includes('ask clash: rule sharp-rule - needs skill sharp, which your line drops'), kept.lines.join('\n'));
});

// The user's own line over the shipped graph: with every need agreed, the set is what the closure of the same picks gives.
test('the closure equals the one stack-select.js works with, on an empty and on an ASP.NET set', () =>
{
    const graph = shipped as unknown as Graph;
    const always = recs.always as Record<string, string[] | undefined>;
    const stacks = recs.stacks as Record<string, Selection>;
    const line = 'add csharp dotnet dotnet-project-setup dotnet-web-backend dotnet-minimal-api dotnet-web-error-handling dotnet-data-access dotnet-authentication dotnet-security '
        + 'dotnet-console-apps dotnet-testing skills and add aspnet-solution-designer aspnet-implementer aspnet-verifier dotnet-build-error-resolver dotnet-test-failure-resolver agents';
    for (const seed of [always, selectionOf([...rowsOf(always as Selection), ...rowsOf(stacks.aspnet ?? {})])])
    {
        const { reasons: _reasons, ...base } = computeClosure(graph, withAlways(seed as Selection, always));
        const first = run('configure', line, base as unknown as Selection, { graph, always });
        const done = first.asks === 0 ? first : run('configure', line, base as unknown as Selection, { graph, always, memory: first.memory, agreed: ['needs'] });
        assert.strictEqual(done.asks, 0);
        assert.deepStrictEqual(done.settled, ['agents', 'skills']);
        const made = selectionOf([...rowsOf(base as unknown as Selection), ...done.adds]);
        const closed = computeClosure(graph, withAlways(made, always));
        const named = parse(line, 'configure');
        assert.ok(named.kind === 'change');
        const direct = selectionOf([...rowsOf(base as unknown as Selection), ...named.typed.map((t) => ({ layer: t.layer ?? 'skills', name: t.name }))]);
        const expected = computeClosure(graph, withAlways(direct, always));
        for (const layer of ['rules', 'agents', 'skills', 'hooks', 'plugins'] as const)
        {
            assert.deepStrictEqual([...closed[layer]].sort(), [...expected[layer]].sort(), layer);
            assert.deepStrictEqual([...new Set(made[layer])].sort(), [...expected[layer]].sort(), `${layer}: nothing is left for the closure to add unseen`);
        }
    }
});

test('a joined child: the parent\'s rules load from the parent, and a row it still lacks can be dropped before it arrives', () =>
{
    const inherited: Selection = { rules: ['sharp-rule'], skills: ['sharp', 'testing', 'store'] };
    const base: Selection = { skills: ['sharp', 'testing'] };
    const lines = (text: string, ignored: Row[] = []): string[] => run('update', text, base, { inherited, ignored }).lines.slice(1);
    assert.deepStrictEqual(lines('drop sharp-rule rule'), ['drop: rule sharp-rule - from root', 'orphan: skill sharp - required by rule sharp-rule', 'orphan: skill testing - required by rule sharp-rule', 'asks: 0']);
    assert.deepStrictEqual(lines('add sharp-rule rule'), ['already: rule sharp-rule', 'asks: 0']);
    assert.deepStrictEqual(lines('drop store skill'), ['drop: skill store - from root', 'asks: 0']);
    assert.deepStrictEqual(lines('drop sharp skill'), ['drop: skill sharp - from root', 'ask takes: rule sharp-rule - requires skill sharp', 'asks: 1']);
    const off: Row[] = [{ layer: 'rules', name: 'sharp-rule' }, { layer: 'skills', name: 'store' }];
    assert.deepStrictEqual(lines('drop sharp-rule rule store skill', off), ['already: rule sharp-rule', 'already: skill store', 'asks: 0'], 'what the child ignores is gone already');
    assert.deepStrictEqual(lines('add sharp-rule rule', off), ['add: rule sharp-rule - ignored here', 'asks: 0']);
});

// No row is in both lists, whatever the answers: every item another one needs is dropped, each item that needs it is added, and every
// answer is given, over a set that holds both, the dropped one alone, or neither.
test('no pair of a drop and an add that needs it ends with a row added and dropped, whatever the answers', () =>
{
    const graph = shipped as unknown as Graph;
    const always = recs.always as Selection;
    const closed = (rows: Row[]): Row[] => rowsOf(computeClosure(graph, withAlways(selectionOf(rows), always)) as unknown as Selection);
    const same = (a: Row) => (b: Row): boolean => a.layer === b.layer && a.name === b.name;
    const items = (['rules', 'agents', 'skills'] as const).flatMap((layer) => Object.keys(graph[layer]).map((name): Row => ({ layer, name })));
    const pairs = items.flatMap((add) => rowsOf(computeClosure(graph, selectionOf([add])) as unknown as Selection).filter((r) => !same(add)(r)).map((drop) => ({ drop, add })));
    let runs = 0;
    const check = (label: string, base: Selection, r: Resolved): void =>
    {
        const printed = r.lines.filter((l) => /^(?:add|drop|already|locked): /.test(l)).map((l) => (l.split(': ')[1] ?? '').split(' - ')[0]);
        assert.deepStrictEqual([r.adds.filter((a) => within(r.drops, a)).map(said), printed.filter((l, i) => printed.indexOf(l) !== i)], [[], []], `${label}: ${r.lines.join(' | ')}`);
        const cut = [...r.drops, ...r.later.filter((l) => l.verb === 'drop')];
        const left = [...rowsOf(base), ...r.adds, ...r.later.filter((l) => l.verb === 'add')].filter((x) => !within(cut, x));
        assert.deepStrictEqual(closed(left).filter((x) => within(r.drops, x)).map(said), [], `${label}: the closure brings a dropped row back - ${r.lines.join(' | ')}`);
    };
    // Every way to answer what a call opens, to the end of the line
    const walk = (label: string, input: ResolveInput, done: (r: Resolved) => void = () => {}, depth = 0): void =>
    {
        runs++;
        const r = resolve(input);
        if (r.asks === 0) { check(label, input.base, r); return done(r); }
        assert.ok(depth < 5, `${label}: the asks end`);
        const kinds = (['needs', 'takes', 'clash'] as const).filter((k) => r.memory.open[k].length > 0);
        assert.ok(kinds.length > 0, `${label}: ${r.lines.join(' | ')}`);
        for (let n = 0; n < 2 ** kinds.length; n++)
        {
            const agreed = kinds.filter((_, i) => (n >> i) % 2 === 1);
            const refused = kinds.filter((k) => !agreed.includes(k));
            walk(`${label} [+${agreed.join('+')} -${refused.join('-')}]`, { ...input, memory: r.memory, agreed, refused }, done, depth + 1);
        }
    };
    for (const { drop, add } of pairs)
        for (const [held, rows] of Object.entries({ both: [drop, add], 'the dropped one': [drop], neither: [] }))
        {
            const base = selectionOf(closed(rows));
            const typed: Placed[] = [{ verb: 'drop', ...drop }, { verb: 'add', ...add }];
            const input = (command: Exclude<Command, 'status'>, over: Partial<ResolveInput> = {}): ResolveInput =>
                ({ graph, command, typed, memory: emptyMemory(command), agreed: [], refused: [], always, base, marks: null, inherited: null, ignored: [], later: null, ...over });
            const label = `drop ${said(drop)} add ${said(add)}, held: ${held}`;
            walk(`configure ${label}`, input('configure'));
            for (const command of ['update', 'validate'] as const)
                // The whole line, then one half of it typed and the other half a later answer
                for (const [lineOf, later] of [[typed, []], [typed.slice(0, 1), typed.slice(1)], [typed.slice(1), typed.slice(0, 1)]] as const)
                    walk(`${command} ${label}`, input(command, { typed: [...lineOf] }), (r) => walk(`${command} ${label}, second call`, input(command, { typed: [...lineOf], memory: r.memory, later: [...later] })));
            walk(`init ${label}`, input('init', { marks: base }), (r) =>
            {
                const raw = selectionOf([...rowsOf(base).filter((x) => !within([...r.drops, ...r.memory.left], x)), ...r.adds]);
                const again = resolve(input('init', { marks: base, base: raw, memory: r.memory, later: [] }));
                runs++;
                assert.strictEqual(again.asks, 0, `init ${label}: a second call with nothing changed asks nothing - ${again.lines.join(' | ')}`);
                check(`init ${label}, second call`, raw, again);
            });
        }
    assert.ok(pairs.length > 150 && runs > pairs.length * 60, `${pairs.length} pairs, ${runs} runs`);
});
