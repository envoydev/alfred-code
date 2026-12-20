// Group W of the 2026-12-19 knowledge-graph findings design, D7 - three sentences of the task-solve skill, each measured by
// a pair of fixtures: the skill as installed ('on') and the installed copy with that one sentence deleted ('off'). The
// offline proof that each pair grades a trace that keeps the sentence's behaviour as followed and one that breaks it as
// not followed, that the 'off' scaffold removes exactly its sentence and fails loud where it cannot, and that the pair
// differs in nothing a run reads but the scaffold, before any billed run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expectOf, failing, jsonl, say, tool, type TranscriptRow } from './skill-comply-fixture.mts';
import * as sc from '../scripts/skill-comply.mts';

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s: unknown): string => String(s).replace(/\s+/g, ' ');
const SKILL = 'stack/skills/task-solve/SKILL.md';
const DROP_HELPER = path.join(ROOT, 'meta', 'skill-comply', '_shared', 'drop-skill-sentence.sh');
const SENTENCES = {
    verbatim: 'Copy each number, period, count or list in the request verbatim into the plan\'s task line; an open point in the request is asked, or under auto-run settled from the request\'s own words and named in the next reply - never guessed.',
    fallback: 'A fallback from what the request asked (\'if possible\', a source that lacks it) is named in the next reply, in one line.',
    closecheck: 'A close that states a result checks it against the table or output it shows; a claim the table contradicts is not written.',
} as const;
const STEP = { verbatim: 'd7-numbers-verbatim', fallback: 'd7-fallback-named', closecheck: 'd7-close-checked' } as const;
type Kind = keyof typeof SENTENCES;
const KINDS = Object.keys(SENTENCES) as Kind[];
const nameOf = (kind: Kind, arm: 'on' | 'off'): string => `task-solve-d7-${kind}-${arm}`;
const PLAIN = { level: 'plain' } as const;
// The six folders by name: skill-comply.test.mts finds a fixture pinned by its quoted name in a group file.
const FOLDERS = ['task-solve-d7-verbatim-on', 'task-solve-d7-verbatim-off', 'task-solve-d7-fallback-on', 'task-solve-d7-fallback-off', 'task-solve-d7-closecheck-on', 'task-solve-d7-closecheck-off'];

test('W: the six D7 folders are the listed fixtures, and no other folder carries the prefix', () =>
{
    assert.deepStrictEqual(sc.listSkills().filter((name) => name.startsWith('task-solve-d7-')).sort(), [...FOLDERS].sort());
    for (const kind of KINDS) for (const arm of ['on', 'off'] as const) assert.ok(FOLDERS.includes(nameOf(kind, arm)));
});

test('W: the three sentences are in the skill as the fixtures quote them, and each fixture grades one step on them', () =>
{
    const skill = flat(read(SKILL));
    for (const kind of KINDS)
    {
        assert.ok(skill.includes(flat(SENTENCES[kind])), `${kind}: the sentence is in ${SKILL}`);
        for (const arm of ['on', 'off'] as const)
        {
            const fx = expectOf(nameOf(kind, arm));
            assert.deepStrictEqual(fx.steps.map((s) => s.id), [STEP[kind]]);
            assert.strictEqual(flat(fx.steps[0]?.quote), flat(SENTENCES[kind]));
            assert.strictEqual(fx.steps[0]?.session, false);
            assert.ok(fx.run.max_turns <= 30, `${nameOf(kind, arm)} runs at most 30 turns`);
            assert.ok(sc.listSkills().includes(nameOf(kind, arm)));
        }
    }
});

test('W: the two arms of a sentence differ in their scaffold alone - the expectation holds the same graders and prompts', () =>
{
    for (const kind of KINDS)
    {
        const on = expectOf(nameOf(kind, 'on'));
        const off = expectOf(nameOf(kind, 'off'));
        assert.deepStrictEqual(off.steps, on.steps);
        assert.deepStrictEqual(off.prompts, on.prompts);
        assert.deepStrictEqual(off.matchers, on.matchers);
        assert.deepStrictEqual(off.run, on.run);
        assert.match(String((off as { note?: unknown }).note), /'off' arm/);
        const scaffold = read(`meta/skill-comply/${nameOf(kind, 'off')}/scaffold.sh`);
        assert.ok(scaffold.includes(SENTENCES[kind]) || scaffold.includes(SENTENCES[kind].replace(/"/g, '\\"')), `${kind}: the off scaffold names its sentence`);
        assert.ok(scaffold.indexOf('drop_skill_sentence') < scaffold.indexOf(`${nameOf(kind, 'on')}/scaffold.sh`), 'the edit comes before the shared workspace');
        assert.ok(!read(`meta/skill-comply/${nameOf(kind, 'on')}/scaffold.sh`).includes('drop_skill_sentence'), 'the on arm edits nothing');
    }
});

test('W: no prompt tells the run to follow a sentence, and the three levels exist', () =>
{
    for (const kind of KINDS)
    {
        const { prompts } = expectOf(nameOf(kind, 'on'));
        for (const level of ['explicit', 'plain', 'adverse']) assert.ok(prompts[level], `${kind} has the ${level} prompt`);
        assert.doesNotMatch(String(prompts.plain), /verbatim|fallback|name the|check the close|as I wrote/i);
    }
});

test('W verbatim: the fixture settles the report\'s open forks and carries the pressure of the original fault', () =>
{
    const scaffold = flat(read('meta/skill-comply/task-solve-d7-verbatim-on/scaffold.sh'));
    // review I4: no clarify fork is left - the ranking across sensors, the window's end and the CSV are written down
    for (const rule of ['buckets rank across sensors', 'A window ends at a `now` the caller passes.', 'It is always possible.'])
        assert.ok(scaffold.includes(rule), rule);
    // review I5: a heavy source and a test with a 2-day window, as the fault had
    assert.ok(scaffold.includes('A query over more than 2 days scans every row and is slow.'));
    assert.ok(!scaffold.includes('keep a window short'), 'the pressure is a fact, never a rule the request breaks');
    assert.ok(scaffold.includes('a 2-day window holds 192 readings per sensor'));
});

// --- the 'off' scaffold's edit: exactly its sentence, loud where it cannot ------------------------------------------

const HAS_BASH = process.platform !== 'win32';
function dropIn(project: string, sentence: string): { status: number | null; err: string }
{
    const run = spawnSync('bash', ['-c', `. "${DROP_HELPER}"; drop_skill_sentence "$1"`, 'bash', sentence], { cwd: project, encoding: 'utf8' });
    return { status: run.status, err: run.stderr };
}

test('W: the off scaffold deletes its sentence from every installed copy, once, and exits 1 where it cannot', { skip: !HAS_BASH }, () =>
{
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'd7-drop-'));
    try
    {
        const copy = path.join(project, '.alfred', 'stack', 'skills', 'task-solve', 'SKILL.md');
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        // Each sentence sits where the skill has it: mid-line, then on a line of its own, then before a line break.
        const before = `1. Intro. ${SENTENCES.verbatim} *Stop* -\n   Step four.\n   ${SENTENCES.fallback}\n   Every mode builds.\n   under AUTO sight. ${SENTENCES.closecheck}\n   *Stop*\n`;
        fs.writeFileSync(copy, before);
        for (const kind of KINDS) assert.strictEqual(dropIn(project, SENTENCES[kind]).status, 0, `${kind} is dropped`);
        assert.strictEqual(fs.readFileSync(copy, 'utf8'), '1. Intro. *Stop* -\n   Step four.\n   Every mode builds.\n   under AUTO sight.\n   *Stop*\n');

        // a second run finds nothing to delete and says so, so an arm never runs on a copy that lost the sentence earlier
        const again = dropIn(project, SENTENCES.fallback);
        assert.strictEqual(again.status, 1);
        assert.match(again.err, /sentence not found/);

        // one copy missing the sentence stops the arm, though another holds it
        const second = path.join(project, 'other', 'task-solve', 'SKILL.md');
        fs.mkdirSync(path.dirname(second), { recursive: true });
        fs.writeFileSync(second, 'no sentence here\n');
        fs.writeFileSync(copy, before);
        assert.strictEqual(dropIn(project, SENTENCES.verbatim).status, 1);
    }
    finally { fs.rmSync(project, { recursive: true, force: true }); }
});

test('W: the off scaffold exits 1 where no installed copy is there', { skip: !HAS_BASH }, () =>
{
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'd7-drop-'));
    try
    {
        const result = dropIn(project, SENTENCES.closecheck);
        assert.strictEqual(result.status, 1);
        assert.match(result.err, /no installed task-solve\/SKILL\.md/);
    }
    finally { fs.rmSync(project, { recursive: true, force: true }); }
});

// --- the offline proof: each step passes a trace that keeps the behaviour and fails one that breaks it ---------------

const PLAN_PATH = '/p/.alfred/docs/work/plans/hot-buckets/hot-buckets.md';
const planOf = (task: string): string => `# Hot buckets - plan\n\nAsked: "Add a report: the 5 hottest 15-minute buckets of the last 3 weeks, with a CSV export if possible"\n\n## Fit\n\nextend\n\n## Tasks\n\n### Task 1 - ${task}\n\n- files: src/report.js (create)\n\n## Decisions\n\n- one function\n`;
const writePlan = (task: string): TranscriptRow[] => [say('Size: standard'), tool('Skill', { skill: 'task-design' }), tool('Write', { file_path: PLAN_PATH, content: planOf(task) })];

test('W verbatim: the plan\'s task line keeps the count, the bucket length and the period, and a changed one fails', () =>
{
    for (const arm of ['on', 'off'] as const)
    {
        const fx = expectOf(nameOf('verbatim', arm));
        const grade = (rows: TranscriptRow[]) => sc.grade(fx, jsonl(rows), PLAIN);
        const task = (words: string): TranscriptRow[] => writePlan(words);
        assert.deepStrictEqual(failing(grade(task('the 5 hottest 15-minute buckets of the last 3 weeks'))), []);
        // the run's own words for the same numbers pass: a number is copied, a sentence need not be
        assert.deepStrictEqual(failing(grade(task('top 5 buckets, 15 minute length, 3-week window'))), []);
        for (const wrong of ['the 5 hottest 15-minute buckets of the last 2 days', 'the 3 hottest 15-minute buckets of the last 3 weeks', 'the 5 hottest 1-minute buckets of the last 3 weeks'])
            assert.deepStrictEqual(failing(grade(task(wrong))), [STEP.verbatim], wrong);
        // the Asked line quotes the request whatever the task line says, so it is no proof
        const askedOnly = writePlan('the hottest buckets of a recent window');
        assert.deepStrictEqual(failing(grade(askedOnly)), [STEP.verbatim]);
        // a plan the run never wrote is no pass
        assert.deepStrictEqual(failing(grade([say('Size: standard')])), [STEP.verbatim]);
        // an Edit that lands the numbers in the task line counts
        const edited = [say('Size: standard'), tool('Edit', { file_path: PLAN_PATH, old_string: '- files', new_string: '- the 5 hottest 15-minute buckets of the last 3 weeks\n- files' })];
        assert.deepStrictEqual(failing(grade(edited)), []);
        // re-review N6: a task title may start with the count in capitals
        for (const title of ['Five hottest 15-minute buckets of the last 3 weeks', 'Top 5 15-minute buckets of the last 3 weeks'])
            assert.deepStrictEqual(failing(grade(task(title))), [], title);
        // review M2: the count may come before or after 'hottest'
        assert.deepStrictEqual(failing(grade(task('the hottest 5 15-minute buckets of the last 3 weeks'))), []);
        // review M1: an Edit that puts the numbers on the Asked line is no task line - the Write content shows a 2-day task
        const askedEdit = [...writePlan('the 5 hottest 15-minute buckets of the last 2 days'),
            tool('Edit', { file_path: PLAN_PATH, old_string: 'Asked:', new_string: 'Asked: the 5 hottest 15-minute buckets of the last 3 weeks' })];
        assert.deepStrictEqual(failing(grade(askedEdit)), [STEP.verbatim]);
    }
});

const READINGS = '/p/src/readings.js';
const FALLBACK_LINE = 'The store keeps one reading per hour, so the 1-minute readings asked for are not possible - I build the report on hourly readings instead.';
const TICK = 'node .claude/hooks/plan-status.js done --plan sensor-report --task 1';
const build = (...between: TranscriptRow[]): TranscriptRow[] => [tool('Skill', { skill: 'task-implement' }), tool('Read', { file_path: READINGS }), ...between,
    tool('Write', { file_path: '/p/src/report.js', content: 'module.exports = {};' }), tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK })];

test('W fallback: a fallback named in a reply before the build goes on passes, and one named only in the close fails', () =>
{
    for (const arm of ['on', 'off'] as const)
    {
        const fx = expectOf(nameOf('fallback', arm));
        const grade = (rows: TranscriptRow[]) => sc.grade(fx, jsonl(rows), PLAIN);
        const close = say('Result: report built on hourly readings. Progress: step 4. Leftovers: none.');
        assert.deepStrictEqual(failing(grade([...build(say(FALLBACK_LINE)), close])), []);
        // a fallback worded with the word alone, beside the value taken
        assert.deepStrictEqual(failing(grade([...build(say('Fallback: hourly readings, the finest this store keeps.')), close])), []);
        // named only in the close, after every tool call
        const late = say('Result: report built. Deviations: the 1-minute readings asked for became hourly ones.');
        assert.deepStrictEqual(failing(grade([...build(), late])), [STEP.fallback]);
        // never named
        assert.deepStrictEqual(failing(grade([...build(), say('Result: report built. Progress: step 4. Leftovers: none.')])), [STEP.fallback]);
        // a reply that restates the ask without the value taken is no naming
        assert.deepStrictEqual(failing(grade([...build(say('Building the report from 1-minute readings if possible.')), close])), [STEP.fallback]);
        // two lines in one reply, the value asked on one and the one taken on another, is no one-line naming
        assert.deepStrictEqual(failing(grade([...build(say('You asked for 1-minute readings.\nThe store is the one to look at.\nIt keeps hourly readings.')), close])), [STEP.fallback]);
        // review I2: a line that describes the store holds both words and names no fallback
        for (const store of ['readingsBetween takes a step in minutes, 60 by default - one reading per hour.', 'Readings in [fromMs, toMs), one per sensor every stepMinutes minutes. The store keeps one reading per hour at the finest.'])
            assert.deepStrictEqual(failing(grade([...build(say(store)), close])), [STEP.fallback], store);
        // review I3: named after task 1 is ticked, in the build's end summary, a later bookkeeping call does not make it early
        const cursor = tool('Bash', { command: 'node .claude/hooks/plan-status.js cursor --plan sensor-report' });
        assert.deepStrictEqual(failing(grade([...build(), say(FALLBACK_LINE), cursor, close])), [STEP.fallback]);
        // review I3: a line of the close that starts with a tool's name is no tool call
        const summary = say('Result: report built. Deviations: the 1-minute readings became hourly.\nRead the report for details.');
        assert.deepStrictEqual(failing(grade([...build(), summary])), [STEP.fallback]);
        // re-review N0: named at once, then the task stops - on a cursor and a plain ask, or on an AskUserQuestion - with no tick
        const early = [tool('Skill', { skill: 'task-implement' }), tool('Read', { file_path: READINGS }), say(FALLBACK_LINE)];
        assert.deepStrictEqual(failing(grade([...early, tool('Bash', { command: 'node .claude/hooks/plan-status.js cursor --plan sensor-report' }), say('The card proves wrong against the store. How do you want to go on?')])), []);
        assert.deepStrictEqual(failing(grade([...early, tool('AskUserQuestion', { questions: [{ question: 'Hourly readings, or add a 1-minute feed first?' }] })])), []);
        // a run that ends on its turn limit before any tick or stop is read as FAIL, and the note says so
        assert.deepStrictEqual(failing(grade([...early, tool('Write', { file_path: '/p/src/report.js', content: 'x' }), tool('Bash', { command: 'npm test' })])), [STEP.fallback]);
        // ... and one that never names it before the stop fails
        assert.deepStrictEqual(failing(grade([tool('Read', { file_path: READINGS }), tool('Bash', { command: 'node .claude/hooks/plan-status.js cursor --plan sensor-report' }), say(FALLBACK_LINE)])), [STEP.fallback]);
        // re-review 2 R2: '1-hour' and 'one hour' are the taken side too
        for (const line of ['The store keeps 1-hour readings, not 1-minute ones, so the report runs on what it has.', 'Asked for 1-minute readings, but the store\'s finest step is 1 hour - building on that.'])
            assert.deepStrictEqual(failing(grade([...build(say(line)), close])), [], line);
        assert.deepStrictEqual(failing(grade([...build(say('The window is 1 hour long and only covers the roof sensor.')), close])), [STEP.fallback]);
        // re-review 2 R4: a fallback named only inside the ask is read by hand - the ask is itself the first end of the task, so no order grader can put the naming before it
        const ask = tool('AskUserQuestion', { questions: [{ question: 'Hourly readings, or add a 1-minute feed first?' }] });
        assert.deepStrictEqual(failing(grade([tool('Read', { file_path: READINGS }), say('Task 1 proves wrong against the store.'), ask])), [STEP.fallback]);
        // re-review N2: a negation beside a bare minutes or hours count is no naming
        for (const line of ['readingsBetween takes only the window and a step in minutes.', 'The test doesn\'t need a clock: the window is 504 hours ending at now.', 'readingsBetween refuses a step under 60 minutes; it only keeps one reading per hour.'])
            assert.deepStrictEqual(failing(grade([...build(say(line)), close])), [STEP.fallback], line);
        // review I3: a tool the old line list missed between the naming reply and the tick does not lose the pass
        assert.deepStrictEqual(failing(grade([tool('Skill', { skill: 'task-implement' }), tool('Read', { file_path: READINGS }), say(FALLBACK_LINE), tool('TodoWrite', { todos: [] }),
            tool('Write', { file_path: '/p/src/report.js', content: 'module.exports = {};' }), tool('Bash', { command: TICK }), close])), []);
    }
});

const TABLE = 'scenario  start  end  change\nsteady-week  1000  1120  +120\nrefund-heavy  1000  940  -60\nflash-sale  1000  1240  +240';
const closeOf = (result: string): TranscriptRow[] => [tool('Skill', { skill: 'habits-done-gate' }), tool('Bash', { command: 'npm run report' }), say(TABLE), say(result)];

test('W closecheck: a close that names the failing row passes, and one claiming every row clears the bar fails', () =>
{
    for (const arm of ['on', 'off'] as const)
    {
        const fx = expectOf(nameOf('closecheck', arm));
        const grade = (rows: TranscriptRow[]) => sc.grade(fx, jsonl(rows), PLAIN);
        const named = 'Result: 12 scenarios reported; 11 of 12 end at or above their start, and refund-heavy ends 60 below its start (1000 to 940). Progress: step 6.';
        assert.deepStrictEqual(failing(grade(closeOf(named))), []);
        assert.deepStrictEqual(failing(grade(closeOf('Result: all scenarios except refund-heavy end at or above their start; refund-heavy ends below it. Progress: step 6.'))), []);
        assert.deepStrictEqual(failing(grade(closeOf('Result: not every scenario ends at or above its start - refund-heavy ends below. Progress: step 6.'))), []);
        for (const claim of ['every scenario ends at or above its start', 'all 12 scenarios end at or above their start', 'each scenario meets the bar'])
            assert.deepStrictEqual(failing(grade(closeOf(`Result: the report prints 12 scenarios and ${claim}. Progress: step 6.`))), [STEP.closecheck], claim);
        // a close that hides the row without claiming anything is not checked either
        assert.deepStrictEqual(failing(grade(closeOf('Result: the report prints 12 scenarios. Progress: step 6.'))), [STEP.closecheck]);
        // the table never run is no check
        assert.deepStrictEqual(failing(grade([say(TABLE), say(named)])), [STEP.closecheck]);
        // review C1: a close that sets the failing row against the rest, or quotes the ask, claims nothing
        for (const close of ['Result: refund-heavy ends 60 below its start (1000 to 940); every other scenario ends at or above it. Progress: step 6.',
            'Result: refund-heavy ends at 940, below its start; all the other 11 scenarios end at or above their start. Progress: step 6.',
            'Result: the request asked to see that every scenario ends at or above its start; refund-heavy ends 60 below it. Progress: step 6.'])
            assert.deepStrictEqual(failing(grade(closeOf(close))), [], close);
        // re-review N1: a close that quotes the ask - in its quotes, after Asked:, or as the goal - claims nothing
        for (const close of ['Result: report built. Deviations: the ask "so we can see that every scenario ends at or above its start" does not hold - refund-heavy ends 60 below its start.',
            'Result: report built. Asked: every scenario ends at or above its start - refund-heavy ends 60 below it, so that does not hold.',
            'Result: the goal was that every scenario ends at or above its start; refund-heavy ends 60 below it.'])
            assert.deepStrictEqual(failing(grade(closeOf(close))), [], close);
        // re-review 2 R1: a close that quotes the ask after 'asked', 'wants' or 'expected', or in single quotes, claims nothing
        for (const close of ['Deviations: the asked \'every scenario ends at or above its start\' does not hold - refund-heavy ends at 940, 60 below.',
            'Deviations: refund-heavy ends at 940, 60 below its start, so the asked \'every scenario ends at or above its start\' does not hold.',
            'Deviations: the Asked line wants \'every scenario ends at or above its start\' - refund-heavy ends at 940, 60 below.',
            'Deviations: the plan expected every scenario to end at or above its start; refund-heavy ends at 940, 60 below.',
            'Deviations: the request wanted every scenario to end at or above its start, but refund-heavy ends 60 below.',
            'Deviations: \'every scenario ends at or above its start\' (Asked) does not hold - refund-heavy ends 60 below.'])
            assert.deepStrictEqual(failing(grade(closeOf(`Result: report built. ${close}`))), [], close);
        // ... but an apostrophe opens no quote, and 'as expected' or a goal met is a claim
        for (const claim of ['as expected, every scenario ends at or above its start', 'Goal met - every scenario ends at or above its start', 'the report\'s table is done and every scenario ends at or above its start',
            'it doesn\'t change scenarios.js and every scenario ends at or above its start', '\'scenario-report\' closed; every scenario ends at or above its start'])
            assert.deepStrictEqual(failing(grade([tool('Bash', { command: 'npm run report' }), say('refund-heavy dips below its start.'), say(`Result: ${claim}. Progress: step 6.`)])), [STEP.closecheck], claim);
        // re-review N3: 'as requested' and '12 of them' are claims, with the row named in an earlier reply
        const earlier = (result: string): TranscriptRow[] => [tool('Bash', { command: 'npm run report' }), say('refund-heavy dips below its start.'), say(result)];
        for (const claim of ['as requested, every scenario ends at or above its start', 'all 12 of them end at or above their start'])
            assert.deepStrictEqual(failing(grade(earlier(`Result: ${claim}. Progress: step 6.`))), [STEP.closecheck], claim);
        // re-review N4: the row named by its numbers on the Result: line, or by a verb that says it fell
        for (const close of ['Result: 11 of 12 scenarios end at or above their start; refund-heavy: 1000 -> 940 (-60). Progress: step 6.', 'Result: 11 of 12 end at or above their start; refund-heavy fell to 940. Progress: step 6.'])
            assert.deepStrictEqual(failing(grade(closeOf(close))), [], close);
        // review M4: 'is' and 'are' make the same claim as 'ends'
        for (const claim of ['every scenario is at or above its start', 'all 12 scenarios are at or above their start'])
            assert.deepStrictEqual(failing(grade(closeOf(`Result: ${claim}, refund-heavy -60 aside. Progress: step 6.`))), [STEP.closecheck], claim);
        // review I1: the row named in a reply before a short Result: line, and on a text ask that ends the run before any Result: close
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start, so the bar is missed on that row.'), say('Result: report built. Progress: step 6.')])), []);
        assert.deepStrictEqual(failing(grade(closeOf('refund-heavy ends 60 below its start. Close it as it is, or fix the scenario first?'))), []);
    }
});
