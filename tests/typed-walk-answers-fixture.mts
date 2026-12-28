// TEST HELPER (not shipped): what the user can send to an ask of a typed walk, read by the rule of typed-change.md on one side and by the gate on the other.
import assert from 'node:assert/strict';
import graph from '../meta/stack-graph.json' with { type: 'json' };
import { layerTableState } from '../scripts/layer-table/state.mts';
import { typedState, typedStep, typedWalk } from '../scripts/layer-table/typed.mts';
import type { Graph } from '../scripts/stack-select/types.mts';
import { catalogOf } from '../scripts/typed-selection/catalog.mts';
import { call } from '../scripts/typed-selection/effects.mts';

Object.assign(layerTableState, { ownId: 'own', harnessPrompt: () => false, askTimedOut: () => false });
const CATALOG = catalogOf(graph as unknown as Graph);
const SCRIPT = 'node "$TMP/repo/scripts/typed-selection.js"';
const PLAN = 'node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo"';

/** One ask of the walk, its template filled: the line it follows, the name a naming ask is for, and the words or the step each option leads to. */
export interface Walked
{
    command: string; words: string; question: string; labels: string[]; asked?: string;
    /** What the walk does on option `i`: the new words, a flag, 'step' for the writing step, 'end' where the typed walk ends, 'stop' where the run does. */
    does: string[];
    /** The words with a picked row in the place of the asked name. */
    put?: (row: string) => string;
}
/** An answer: a text or a label, SKIP for a question left open, REFUSED for a question sent back. */
const SKIP = Symbol('skipped');
const REFUSED = Symbol('refused');
type Answer = string | typeof SKIP | typeof REFUSED;

// The walk's side: the text's rule, with the script's word on a text typed beside the options.
function walkReads(ask: Walked, answers: Answer[]): string | null
{
    const one = (answer: Answer): string | null =>
    {
        if (typeof answer !== 'string') return null;
        const bare = (s: string): string => s.replace(' (Recommended)', '').toLowerCase();
        const at = ask.labels.findIndex((l) => bare(l) === bare(answer));
        if (at >= 0) return ask.does[at] ?? null;
        if (!ask.asked || !ask.put || /[^\w.:@,=+ -]/.test(answer)) return null;
        const pick = /^pick: (.*)$/.exec(call(['answer', '--asked', ask.asked, '--typed', answer])[0] ?? '')?.[1];
        return pick ? ask.put(pick) : null;
    };
    return answers.map(one).findLast((r) => r !== null) ?? null;
}

let n = 0;
const step = (name: string, input: unknown, result: object, more: object = {}): object[] =>
{
    const id = `w${++n}`;
    return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, ...result }] }, ...more }];
};

/** Puts `answers` to the ask one after the other, reads them on both sides, and gives the one reading; it fails where the two differ. */
function reading(ask: Walked, answers: Answer[]): string | null
{
    const walk = walkReads(ask, answers);
    // An uninstall's confirmation covers the rows of the result, so it prints one.
    const open = ask.does.includes('step') ? `settled: skills\n${ask.command === 'uninstall' ? 'drop: skill dotnet-wpf\n' : ''}asks: 0` : 'asks: 1';
    // The walk fills the template's own words for the rows before it puts the question.
    const question = ask.question.replace('<the named items>', 'dotnet-wpf');
    const rows = [
        { type: 'user', message: { content: `/alfred-code:${ask.command} ${ask.words}` } },
        ...step('Bash', { command: `${SCRIPT} --for ${ask.command} --words "${ask.words}"` }, { content: open }),
        ...answers.flatMap((answer) => step('AskUserQuestion', { questions: [{ question, options: ask.labels.map((label) => ({ label, description: 'x' })) }] },
            { content: 'x', is_error: answer === REFUSED }, answer === REFUSED ? {} : { toolUseResult: { answers: typeof answer === 'string' ? { [question]: answer } : {} } })),
    ];
    const typed = typedWalk(rows.map((r) => JSON.stringify(r)));
    assert.ok(typed);
    const state = typedState(typed, CATALOG);
    const runs = (does: string): boolean => typedStep(state, does === 'step' ? PLAN : does.startsWith('--') ? `${SCRIPT} --for ${ask.command} --words "${ask.words}" ${does}` : `${SCRIPT} --for ${ask.command} --words "${does}"`) === null;
    const label = `${ask.question} <- ${answers.map(String).join(' | ')}`;
    assert.strictEqual(state.ended, walk === 'end', `${label}: the end of the typed walk`);
    if (walk === 'end') return walk;
    if (walk !== 'step') assert.ok(!runs('step'), `${label}: a writing step runs`);
    // The gate lets the walk's own next act run, and no other act an option leads to; with no answer or 'Stop here', none but the line as typed.
    const now = walk === null || walk === 'stop' ? ask.words : walk;
    for (const does of new Set([...ask.does.filter((d) => !['end', 'stop'].includes(d)), ...(ask.asked ? [ask.words] : [])]))
        assert.strictEqual(runs(does), does === now, `${label}: '${does}' where the walk reads '${walk}'`);
    if (now !== ask.words) assert.ok(runs(now), `${label}: the walk's own '${walk}'`);
    return walk;
}

/** Each thing a user can send, with the answer it must read as: what an option leads to, a picked row, or null for no answer. */
export function everySend(ask: Walked): void
{
    const { labels, does } = ask;
    const [first = '', second = ''] = labels;
    const named = ask.put ? ask.put('npm skill') : null;
    const rows: [string, Answer[], string | null][] = [
        ...labels.map((l, i): [string, Answer[], string | null] => [`option ${i}`, [l], does[i] ?? null]),
        ['an option typed by hand', [first.replace(' (Recommended)', '').toUpperCase()], does[0] ?? null],
        ['two options', [`${first}, ${second}`], null], ['an option and more', [`${second} but not npm`], null],
        ['a text that names an item', ['npm'], named], ['a text around a name', ['the npm one'], null], ['a text that names none', ['not sure'], null], ['a strange text', ['what $x?'], null],
        ['a skip', [SKIP], null], ['a refused ask', [REFUSED], null],
        ['a text, then an option', ['not sure', first], does[0] ?? null], ['an option, then another', [first, second], does[1] ?? null], ['an option, then a text', [second, 'not sure'], does[1] ?? null],
        ['a refused ask, then an option', [REFUSED, second], does[1] ?? null], ['a name, then an option', ['npm', second], does[1] ?? null],
    ];
    for (const [what, answers, expected] of rows) assert.strictEqual(reading(ask, answers), expected, `${ask.question} ${what}`);
}
