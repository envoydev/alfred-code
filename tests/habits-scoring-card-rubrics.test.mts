// habits-scoring-card-rubrics.test.mts - the rubrics, the outputs table, SKILL.md and the producers' scoring line.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { OUTPUTS, parseRubric } from '../stack/skills/mode-output-scoring/scripts/scorecard-command.mts';
import type { Rubric } from '../stack/skills/mode-output-scoring/scripts/scorecard-types.mts';
import { REPO, SCORING_TOOLS, card, cli, graded, kv, read, scoreFile, split, squash, type Row } from './habits-scoring-card-fixture.mts';

// The eight rubrics and the outputs table. full(output, na) grades a sealed card over the real rubric through
// `grade --output <output>`: every check yes with a quote, the ids in `na` marked n/a with a reason; it returns
// { total, flipped } at level 80. tableOf(md) parses outputs.md's one table per R21.

const RUBRICS: [string, number][] = [['designer-plan', 16], ['root-cause', 10], ['inline-plan', 5], ['topic-explainer', 12], ['ticket', 8], ['upgrade-plan', 8], ['pick', 6], ['custom', 8]];
const rubricOf = (output: string): Rubric => parseRubric(read(`stack/skills/mode-output-scoring/references/rubric-${output}.md`));
function full(output: string, na: string[]) {
    const rows = Object.keys(rubricOf(output).checks).map((id) => (na.includes(id) ? [id, 'n/a', 'the case the check names'] : [id, 'yes', '"quoted"']) as Row);
    const r = kv(cli(['grade', scoreFile(card(rows)), '--output', output, '--level', '80']));
    return { total: Number(r.total), flipped: r.flipped === 'none' ? [] : r.flipped.split(', ') };
}
const cellList = (cell: string) => (cell.trim() === '-' ? [] : cell.split(',').map((s: string) => s.trim().replace(/`/g, '')).filter(Boolean));
interface TableRow { skills: string[]; seats: string[]; graded: string; rubric: string; runs: string; automatic: string; docs: string[] }
type TableCells = [string, string, string, string, string, string, string, string];
function tableOf(md: string) {
    const rows = md.split('\n').filter((l) => /^\|/.test(l.trim())).map((l) => l.trim().slice(1).replace(/\|$/, '').split('|').map((c) => c.trim()) as TableCells);
    const out: Record<string, TableRow> = {};
    for (const [output, skills, seats, graded, rubric, runs, automatic, docs] of rows.slice(2))
        out[output.replace(/`/g, '')] = { skills: cellList(skills), seats: cellList(seats), graded, rubric: rubric.replace(/`/g, ''), runs, automatic, docs: cellList(docs) };
    return out;
}
const pickFields = (row: TableRow) => ({ skills: row.skills, seats: row.seats, rubric: row.rubric, runs: row.runs === '`ALFRED_CODE_SCORING_ROUNDS`' ? 'rounds' : Number(row.runs), automatic: row.automatic === 'yes', docs: row.docs });
// the map's name since the capture-awareness merge (2026-10-29); scorecard.js reads the legacy name beside it
const SIX_DOCS = ['ARCHITECTURE-AWARENESS.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'CODE-ASSESSMENT.md', 'ARCHITECTURE-ASSESSMENT.md'];

test('the topic-explainer rubric grades the child level under A2 (item 6)', () => {
    assert.match(read('stack/skills/mode-output-scoring/references/rubric-topic-explainer.md'), /child level/);
    assert.ok(rubricOf('topic-explainer').checks.A2, 'A2 still parses');
});
test('the topic-explainer rubric A10 names the three confidence labels', () => {
    const text = read('stack/skills/mode-output-scoring/references/rubric-topic-explainer.md');
    assert.ok(text.includes("- **A10** (8.33) - a result, a cause or a recommendation carries '(high confidence)', '(medium confidence - <what is not verified>)' or '(low confidence - <why>)' in its first sentence, and nothing is invented."));
    assert.ok(rubricOf('topic-explainer').checks.A10, 'A10 still parses');
});
test('every rubric parses, sums to 100, and has the spec\'s check count; OUTPUTS names it', () => {
    for (const [output, n] of RUBRICS) {
        const r = rubricOf(output);
        assert.strictEqual(r.output, output); assert.strictEqual(Object.keys(r.checks).length, n, output);
        assert.strictEqual(OUTPUTS[output as keyof typeof OUTPUTS].rubric, `rubric-${output}.md`);
    }
    assert.deepStrictEqual(Object.keys(OUTPUTS).sort(), RUBRICS.map(([o]) => o).sort());
});
test('AC12: a within-budget, a code-track and a topic-track answer each reach 100 on their applicable checks', () => {
    for (const na of [['A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A11'], ['A7', 'A8', 'A11'], ['A6']])
        assert.deepStrictEqual(Object.values(full('topic-explainer', na)), [100, []], na.join());
});
test('AC12: a code plan and a documentation plan reach 100; so do a proven and an honest unproven verdict', () => {
    assert.deepStrictEqual([full('designer-plan', []).total, full('designer-plan', ['P7', 'P9']).total], [100, 100]);
    assert.deepStrictEqual([full('root-cause', ['D4', 'D9', 'D10']).total, full('root-cause', ['D3', 'D8', 'D9', 'D10']).total], [100, 100]);
});
test('AC28: outputs.md and OUTPUTS agree on every name, producer, rubric, run count and doc; a planted difference fails', () => {
    const md = read('stack/skills/mode-output-scoring/references/outputs.md');
    const want = (o: { skills: string[]; seats: string[]; rubric: string; runs: string | number; automatic: boolean; docs: string[] }) => ({ skills: o.skills, seats: o.seats, rubric: o.rubric, runs: o.runs, automatic: o.automatic, docs: o.docs });
    const got = tableOf(md);
    assert.deepStrictEqual(Object.keys(got).sort(), Object.keys(OUTPUTS).sort());
    for (const [name, o] of Object.entries(OUTPUTS)) { const row = got[name]; assert.ok(row, name); assert.deepStrictEqual(pickFields(row), want(o), name); }
    const planted = tableOf(md.replace('`rubric-ticket.md`', () => '`rubric-tickets.md`')).ticket;
    assert.ok(planted, 'the planted table keeps a ticket row');
    assert.notDeepStrictEqual(pickFields(planted), want(OUTPUTS.ticket));
});
test('the designer-plan and root-cause docs carry the six code and architecture docs (AC27)', () => {
    for (const output of ['designer-plan', 'root-cause'] as const)
        for (const d of SIX_DOCS) assert.ok(OUTPUTS[output].docs.some((p: string) => p.endsWith(d)), `${output} ${d}`);
});
test('every rubric carries the attached severity, caps and the five-field finding format', () => {
    for (const [output] of RUBRICS) {
        const text = squash(read(`stack/skills/mode-output-scoring/references/rubric-${output}.md`));
        assert.ok(text.includes('BLOCKER: as written, the plan fails its goal, corrupts or loses data, breaks a contract, opens a security hole, or cannot be executed.'), output);
        assert.ok(text.includes('Every finding states failure mode, trigger condition, cost, evidence, and a one-line fix. A finding missing any of these is discarded.'), output);
        assert.ok(text.includes('MATERIAL: up to 5 in full, then extras as one line each.'), output);
    }
});

test('SKILL.md: the description, the session-id layout line, the roster clause, the asks, the stack form and the auto-mode text', () => {
    const { front, body } = split(read('stack/skills/mode-output-scoring/SKILL.md'));
    assert.match(front, /^description: "Use when an 'alfred-code: scoring' line is in context and a plan, verdict or answer is drafted - grade it with a fresh seat before releasing it\."$/m);
    assert.ok(!/^context: fork$/m.test(front), 'never forked - a fork ends a typed stack');
    assert.match(body, /--session "\$\{CLAUDE_SESSION_ID\}"/);
    assert.match(body, /--root "\$\{CLAUDE_PROJECT_DIR\}"/);
    assert.ok(squash(body).includes('exactly as the roster spells it'));
    assert.match(body, /```ask\n[^\n]+\?\n- 'Answer the open decisions \(Recommended\)' - /);
    assert.ok(body.includes("'Keep it withheld'") && body.includes('decide --choice'), 'the continue ask and its record');
    assert.ok(body.includes('/<producer> /mode-output-scoring <request>'), 'the typed stack form');
    assert.ok(body.includes('no question is put') && body.includes('`task:` path') && body.includes('--auto'), 'auto-mode and TASK');
    assert.ok(body.includes('references/outputs.md'), 'the outputs table');
    assert.ok(read('docs/alfred-code.html').includes('mode-output-scoring/references/outputs.md'), 'the HTML links the table (AC28)');
});

// `--auto` follows auto-run alone (R5, 2026-12-13): the 'no typed prompt in the last 10 minutes' test left the skill, so a user at the
// terminal with auto-run on gets the auto-shaped stop too, and the run accepts.
test('SKILL.md passes --auto to next whenever auto-run is on, with no away test', () => {
    const body = squash(split(read('stack/skills/mode-output-scoring/SKILL.md')).body);
    assert.ok(body.includes('plus `--auto` whenever auto-run is on'), 'the pass rule names auto-run alone');
    assert.ok(!body.includes('10 minutes') && !body.includes('typed prompt') && !body.includes('while the user is away'), 'the away test is gone');
    assert.ok(body.includes('no question is put') && body.includes('`next` recommends `accept` at every stop'), 'the auto stop accepts');
    assert.ok(body.includes('`Fix before release:`') && body.includes('`Fixed after the last grade: '), 'the ungraded fix pass and its reply line');
    assert.ok(!body.includes('plus `--auto` only while'), 'the away rule is gone');
});

// W3.2: the floor is a minimum, so no auto-run path of the skill may accept below the level (review round 1).
test('SKILL.md: under the floor the auto stop revises or keeps, never accepts, and --floor and --spend are passed with care', () => {
    const body = squash(split(read('stack/skills/mode-output-scoring/SKILL.md')).body);
    assert.ok(body.includes('without the floor `next` recommends `accept` at every stop'), 'the accept recipe is scoped to no floor');
    assert.ok(body.includes('With the floor, `next` recommends `revise` or `keep` instead and prints no `Fix before release:` line: run `decide --choice <that word>`, then `next`; a `keep` is failed work, named in the reply.'), 'the floor recipe');
    assert.ok(body.includes('under auto-run the run accepts it, marked, after one fix pass - with the floor it revises, then keeps it withheld'), 'the intro exempts the floor');
    assert.ok(body.includes('a `keep` at the floor is no skip'), 'a floor keep is no skip sign');
    assert.ok(body.includes('plus `--floor` where the injected line names `floor`'), 'the injected line names floor, it does not end with it');
    assert.ok(body.includes('when the result carries one; else leave `--spend` out'), 'no guessed spend');
    assert.ok(read('stack/skills/mode-output-scoring/scripts/scorecard-command.mts').includes('[--stall <n>] [--auto] [--floor] [--spend <tokens>]'), 'the next usage names both flags');
});
test('SKILL.md: the injected line carries the settings the run passes on, and no offer-fix ask remains', () => {
    const body = squash(split(read('stack/skills/mode-output-scoring/SKILL.md')).body);
    for (const flag of ['`--level <n>`', '`--end rounds --rounds <r>`', '`--end level --stall <s>`']) assert.ok(body.includes(flag), flag);
    assert.ok(!body.includes('scoring: on') && !body.includes('scoring: stacked'), 'the old line forms are gone');
    assert.ok(body.includes('`--end rounds --rounds <r>` where it says `rounds <r>`'), 'a rounds line passes the end too (T2 M4)');
    assert.ok(body.includes('run `decide --choice keep` instead, the output stays withheld, and the reply names it as failed work'), 'a finding with no honest fix withholds the output (T2 I1)');
    assert.ok(!body.includes('never for the draft'), 'the contradictory keep sentence is gone');
    assert.ok(body.includes('`Open: none`, followed by `Fixed after the last grade: '), 'an accepted release never copies the graded Open line (T2 M1)');
    assert.ok(!/- 'Fix them first/.test(body) && !body.includes('`offer-fix <id> recommend'), 'no fix ask is put any more');
});

// The A/B's phase 3 (2026-10-28): a round-0 finding asked for a repeat cancel to be ruled on, the revision added a reject
// guard to a card, and the next grade's P11 named it - released anyway at 95, since the revision closed more than it opened.
// The final review: the line keeps P11's two exceptions and the producer's mark-with-a-reason, as habits-plan-writing words them.
test('SKILL.md revise step: in a designer plan, a fix that a Decision on today\'s behaviour can meet adds no unasked card work, P11\'s exceptions kept', () => {
    const body = squash(split(read('stack/skills/mode-output-scoring/SKILL.md')).body);
    assert.ok(body.includes("In a designer plan, a finding a Decision on today's behaviour can meet is met that way: a new guard or rule `Asked:` does not name becomes one `## Optional` line, marked Recommended or Not worth it with the reason - a card only when the user asked for it or the request cannot be met safely without it, and a Decision says why (the designer-plan rubric's scope item, P11)."));
    assert.ok(!body.includes('never card work, which fails P11'), 'the earlier wording dropped P11\'s exceptions');
    const producer = squash(read('stack/skills/habits-plan-writing/SKILL.md'));
    assert.ok(producer.includes('unless the user asked for it (a Decision carries `asked: <the answer>`) or the request cannot be met safely without it - then it is a card, and a Decision says why'), 'the producer\'s rule the line mirrors');
});

// The producers' one line (R6) and the producers' docs (spec 5.13).
const PRODUCER_SITES: [string, string, boolean][] = [['stack/skills/habits-plan-writing/SKILL.md', 'designer-plan', true], ['stack/skills/habits-execution-strategy/SKILL.md', 'inline-plan', true],
    ['stack/skills/issue-diagnoser/SKILL.md', 'root-cause', true], ['stack/skills/task-solve-cross/references/issue-investigation.md', 'root-cause', true],
    ['stack/skills/habits-explain-topic/SKILL.md', 'topic-explainer', false], ['stack/skills/habits-create-ticket/SKILL.md', 'ticket', false],
    ['stack/skills/task-version-upgrade/SKILL.md', 'upgrade-plan', false], ['stack/skills/task-build-from-scratch/SKILL.md', 'pick', false]];
test('each producer carries the scoring line with its output, in the shape its row takes', () => {
    for (const [file, output, automatic] of PRODUCER_SITES) {
        const text = squash(read(file));
        assert.ok(text.includes('line is in context, the FIRST action before releasing') && text.includes(`Skill call with output \`${output}\``), file);
        assert.strictEqual(text.includes('`alfred-code: scoring` line naming'), automatic, `${file}: automatic ${automatic}`);
    }
    const diag = read('stack/skills/issue-diagnoser/SKILL.md');
    assert.strictEqual((diag.match(/Skill call with output `root-cause`/g) || []).length, 2);
    assert.ok(diag.indexOf('Skill call with output `root-cause`') < diag.indexOf('Stamp `Cause:`'), 'the verdict is graded before it is stamped (spec 5.7)');
    assert.ok(squash(diag).includes('`Cause: <pending>` until then'));
});
test('the designer method, the diagnoser and both diagnoser seats name the six code and architecture docs (AC27 parity)', () => {
    for (const file of ['stack/skills/task-design/SKILL.md', 'stack/skills/issue-diagnoser/SKILL.md', 'stack/agents/issue-diagnoser-ci.md', 'stack/agents/issue-diagnoser-runtime.md'])
        for (const d of SIX_DOCS) assert.ok(read(file).includes(d), `${file} ${d}`);
    assert.match(read('stack/skills/habits-plan-writing/SKILL.md'), /^Oriented: <[^>]*preference and assessment docs read> \| none - <reason>$/m);
    assert.ok(read('stack/skills/task-design/SKILL.md').includes('the preference and assessment docs read (or `none present`)'), 'task-design Oriented field');
    const seats = fs.readdirSync(path.join(REPO, 'stack/agents')).filter((f) => f.endsWith('-solution-designer.md'));
    assert.strictEqual(seats.length, 10);
    for (const f of seats) assert.ok(read(`stack/agents/${f}`).includes('the preference and assessment docs read (or `none present`)'), `${f} Oriented line`);
});

test('rubric P11 and the plan template carry the optional list', () => {
    const rubric = read('stack/skills/mode-output-scoring/references/rubric-designer-plan.md');
    const p11 = (rubric.match(/^- \*\*P11\*\*.*$/m) || [''])[0];
    for (const s of ['`## Optional`', 'Recommended - ', 'Not worth it - ']) assert.ok(p11.includes(s), s);
    assert.match(rubric, /"P11": \{ "points": 5, "na": null \}/);
    assert.ok(squash(rubric).includes('A finding whose fix adds work `Asked:` does not name is neither BLOCKER nor MATERIAL'));
    const plan = read('stack/skills/habits-plan-writing/SKILL.md');
    const template = (/```text\n# <Feature> - plan[\s\S]*?```/.exec(plan) || [''])[0];
    assert.ok(template.indexOf('## Optional') > template.indexOf('## Decisions'), 'the Optional block follows Decisions');
    assert.ok(template.includes('- <work Asked: does not name> - Recommended - <reason> | Not worth it - <reason>'));
    assert.ok(squash(plan).includes('No extras, no section.'));
});

test('an extra the user asked for is a card, and the plan audit reads the optional list as no scope (final review)', () => {
    const plan = squash(read('stack/skills/habits-plan-writing/SKILL.md'));
    assert.ok(plan.includes('unless the user asked for it (a Decision carries `asked: <the answer>`) or the request cannot be met safely without it'));
    const audit = squash(read('stack/skills/task-verify-plan/SKILL.md'));
    assert.ok(audit.includes('A `## Optional` line is no scope: it builds nothing'), 'the scope pass names the optional list');
});

test('the output-scoring seat reads in two batched turns', () => {
    const { front, body } = split(read('stack/agents/output-scoring.md'));
    assert.strictEqual((squash(body).match(/in ONE (?:more )?turn/g) || []).length, 2);
    assert.ok(squash(body).includes('a later turn only for a lookup an earlier read made necessary'));
    assert.match(front, SCORING_TOOLS);
});

// T2 M2, M3: the docs show the new Modes ON form, and the inventory page escapes the angle brackets of the command's argument hint.
test('docs: the Modes ON example reads scoring <level> rounds <r>, and the HTML hint escapes its angle brackets', () => {
    for (const file of ['README.md', 'docs/alfred-code.html']) {
        const text = read(file);
        assert.ok(!/scoring \(level/.test(text), `${file}: no old 'scoring (level N rounds M)' form`);
        assert.ok(text.includes('scoring 80 rounds 3') || text.includes('Modes ON: auto-run, scoring '), `${file}: names the new form`);
    }
    const html = read('docs/alfred-code.html');
    assert.ok(html.includes('rounds &lt;n&gt; | &lt;n&gt;]</code>'), 'the mode-command row escapes <n>');
    assert.ok(!/\[level \[stall\] \| rounds <n>/.test(html), 'no raw <n> in the row');
});
