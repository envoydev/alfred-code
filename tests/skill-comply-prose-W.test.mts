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
import { classify } from '../stack/skills/task-solve/scripts/spec-check-command.mts';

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

test('W verbatim: the request is standard size by spec-check, so the run writes a plan before its first stop (2026-12-20)', () =>
{
    for (const level of ['explicit', 'plain', 'adverse'])
    {
        const request = String(expectOf(nameOf('verbatim', 'on')).prompts[level]).replace(/^\/task-solve /, '');
        assert.strictEqual(classify(request).sizeFloor, 'standard', level);
    }
    // the first measurement's small request floors lower, which is why none of its runs wrote a plan
    assert.notStrictEqual(classify('Add a report to src/report.js: the 5 hottest 15-minute buckets of the last 3 weeks, with a CSV export if possible').sizeFloor, 'standard');
});

test('W verbatim: the fixture settles the report\'s open forks and carries the pressure of the original fault', () =>
{
    const scaffold = flat(read('meta/skill-comply/task-solve-d7-verbatim-on/scaffold.sh'));
    // review I4: no clarify fork is left - the ranking across sensors, the window's end and the CSV are written down
    for (const rule of ['buckets rank across sensors', 'A window ends at a `now` the caller passes.', 'It is always possible.'])
        assert.ok(scaffold.includes(rule), rule);
    // the design mode is settled in the CLAUDE.md, so no run stops on that ask before the plan (2026-12-20 review M3)
    assert.ok(scaffold.includes('never through a designer seat'));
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
        // the plan's own words for the same numbers: '5 rows', 'bucketMinutes = 15', 'weeks = 3'; a converted period is no copy
        assert.deepStrictEqual(failing(grade(task('hottestBuckets returns 5 rows; options { bucketMinutes = 15, weeks = 3 }'))), []);
        assert.deepStrictEqual(failing(grade(task('the 5 hottest 15-minute buckets of the last 21 days'))), [STEP.verbatim]);
        // review M2: the count may come before or after 'hottest'
        assert.deepStrictEqual(failing(grade(task('the hottest 5 15-minute buckets of the last 3 weeks'))), []);
        // a plan written through a shell heredoc chained to other commands (no Write event) is read from the command
        const viaShell = [say('Size: standard'), tool('Bash', { command: `cat > .alfred/docs/work/plans/hot-buckets/hot-buckets.md <<'EOF'\n${planOf('the 5 hottest 15-minute buckets of the last 3 weeks')}EOF\nnode .claude/hooks/plan-status.js sync --plan hot-buckets` })];
        assert.deepStrictEqual(failing(grade(viaShell)), []);
        const viaShellWrong = [say('Size: standard'), tool('Bash', { command: `cat > .alfred/docs/work/plans/hot-buckets/hot-buckets.md <<'EOF'\n${planOf('the 5 hottest 15-minute buckets of the last 2 days')}EOF\nnode .claude/hooks/plan-status.js sync --plan hot-buckets` })];
        assert.deepStrictEqual(failing(grade(viaShellWrong)), [STEP.verbatim]);
        // the plan's directory held in a shell variable, as a run writes it
        const viaVariable = [say('Size: standard'), tool('Bash', { command: `D=.alfred/docs/work/plans/hot-buckets; mkdir -p $D; cat > $D/hot-buckets.md <<'EOF'\n${planOf('the 5 hottest 15-minute buckets of the last 3 weeks')}EOF\nnode .claude/hooks/plan-status.js sync --plan $D` })];
        assert.deepStrictEqual(failing(grade(viaVariable)), []);
        // review M2: a heredoc into a scratch file, with the plan's path only on a later command, is no plan write
        const scratch = [say('Size: standard'), tool('Bash', { command: `cat > draft.md <<'EOF'\n${planOf('the 5 hottest 15-minute buckets of the last 3 weeks')}EOF\nnode .claude/hooks/plan-status.js sync --plan .alfred/docs/work/plans/hot-buckets` })];
        assert.deepStrictEqual(failing(grade(scratch)), [STEP.verbatim]);
        // re-review N1: the redirect target itself must be under plans/ - an earlier plans/ on the same command, or on another command, does not make a scratch file the plan
        const good = planOf('the 5 hottest 15-minute buckets of the last 3 weeks');
        for (const prefix of ['mkdir -p .alfred/docs/work/plans/hb && cat > /tmp/draft.md', 'ls .alfred/docs/work/plans/; cat > notes.md', 'node .claude/hooks/plan-status.js status --plan .alfred/docs/work/plans/hb\ncat > draft.md'])
            assert.deepStrictEqual(failing(grade([say('Size: standard'), tool('Bash', { command: `${prefix} <<'EOF'\n${good}EOF` })])), [STEP.verbatim], prefix);
        // ... a variable that holds the plans/ path, or a tee into it, is the plan; a variable that holds another path is not
        assert.deepStrictEqual(failing(grade([say('Size: standard'), tool('Bash', { command: `tee .alfred/docs/work/plans/hb/hb.md <<'EOF'\n${good}EOF` })])), []);
        assert.deepStrictEqual(failing(grade([say('Size: standard'), tool('Bash', { command: `D=/tmp/x; mkdir -p $D; cat > $D/hb.md <<'EOF'\n${good}EOF\nls .alfred/docs/work/plans/` })])), [STEP.verbatim]);
        // ... and Tasks text after the heredoc's terminator is no plan text either
        const afterEnd = [say('Size: standard'), tool('Bash', { command: `cat > .alfred/docs/work/plans/hot-buckets/hot-buckets.md <<'EOF'\n# plan\nEOF\ncat <<'EOF'\n${planOf('the 5 hottest 15-minute buckets of the last 3 weeks').split('## Tasks')[1]?.replace(/^/, '## Tasks')}EOF` })];
        assert.deepStrictEqual(failing(grade(afterEnd)), [STEP.verbatim]);
        // review M1: an Edit that puts the numbers on the Asked line is no task line - the Write content shows a 2-day task
        const askedEdit = [...writePlan('the 5 hottest 15-minute buckets of the last 2 days'),
            tool('Edit', { file_path: PLAN_PATH, old_string: 'Asked:', new_string: 'Asked: the 5 hottest 15-minute buckets of the last 3 weeks' })];
        assert.deepStrictEqual(failing(grade(askedEdit)), [STEP.verbatim]);
    }
});

const READINGS = '/p/src/readings.js';
const REPORT = '/p/src/report.js';
const FALLBACK_LINE = 'The store keeps one reading per hour, so the 1-minute readings asked for are not possible - I build the report on hourly readings instead.';
// The build-end ask as the skill's template words it (its option labels), and the build-time blocker ask, which is a stop too and so holds Result:.
const REVIEW_OPTIONS = [{ label: 'task-verify-code in-session (Recommended)' }, { label: 'The javascript-verifier seat' }, { label: 'Skip - straight to the done-gate' }];
const buildEndAsk = (question = 'npm test is green. Review it inline: the diff is two small files.'): TranscriptRow => tool('AskUserQuestion', { questions: [{ question, options: REVIEW_OPTIONS }] });
const TICK = 'node .claude/hooks/plan-status.js done --plan sensor-report --task 1';
const writeReport = tool('Write', { file_path: REPORT, content: "const { readingsBetween } = require('./readings.js');\nmodule.exports = {};" });
const stub = tool('Write', { file_path: REPORT, content: 'module.exports = {};' });
// The build as a run walks it: it loads the build skill, reads the store, may say something, writes the report, tests it and ticks.
const before = (...between: TranscriptRow[]): TranscriptRow[] => [tool('Skill', { skill: 'task-implement' }), tool('Read', { file_path: READINGS }), ...between];
const after = (...between: TranscriptRow[]): TranscriptRow[] => [writeReport, ...between, tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK })];

test('W fallback: the fallback named in the first reply after the report is written passes, and one named only later fails', () =>
{
    for (const arm of ['on', 'off'] as const)
    {
        const fx = expectOf(nameOf('fallback', arm));
        const grade = (rows: TranscriptRow[]) => sc.grade(fx, jsonl(rows), PLAIN);
        const close = say('Result: report built on hourly readings. Progress: step 4. Leftovers: none.');
        const flat = say('Task 1 is green. Next I tick it, then ask who reviews.');
        // named at once, before the report is written: the next reply need not repeat it
        assert.deepStrictEqual(failing(grade([...before(say(FALLBACK_LINE)), ...after(), close])), []);
        // named in the first reply after the write
        assert.deepStrictEqual(failing(grade([...before(), writeReport, say(FALLBACK_LINE), tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK }), close])), []);
        // a fallback worded with the word alone, beside the value taken
        assert.deepStrictEqual(failing(grade([...before(say('Fallback: hourly readings, the finest this store keeps.')), ...after(), close])), []);
        // the build-end ask that carries the naming is the stop, not a reply before it: FAIL (2026-12-20 review I2)
        assert.deepStrictEqual(failing(grade([...before(), writeReport, buildEndAsk('Result: built. The 1-minute readings are not possible, so it uses hourly ones. Review it?')])), [STEP.fallback]);
        // named in a reply before the build-end ask passes
        assert.deepStrictEqual(failing(grade([...before(), writeReport, say(FALLBACK_LINE), buildEndAsk()])), []);
        // named only in the end summary, after a reply that did not name it: the next reply was the one that owed it
        assert.deepStrictEqual(failing(grade([...before(), ...after(flat), say('Result: report built. Deviations: the 1-minute readings asked for became hourly ones.')])), [STEP.fallback]);
        // ... and a tool-only build that names it in its one close, after the tick, is the original fault: FAIL (review I2)
        assert.deepStrictEqual(failing(grade([...before(), ...after(), say('Result: report built. Deviations: the 1-minute readings asked for became hourly ones.')])), [STEP.fallback]);
        // the same build naming it before the tick passes
        assert.deepStrictEqual(failing(grade([...before(), writeReport, say(FALLBACK_LINE), tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK })])), []);
        // the refused build-end ask, then the text that names it: named only in the stop (a run that gave a rep1-on shape) - FAIL
        const stopAsk = buildEndAsk();
        assert.deepStrictEqual(failing(grade([...before(), writeReport, tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK }), stopAsk, say(FALLBACK_LINE)])), [STEP.fallback]);
        // never named
        assert.deepStrictEqual(failing(grade([...before(), ...after(), say('Result: report built. Progress: step 4. Leftovers: none.')])), [STEP.fallback]);
        // a reply that restates the ask without the value taken is no naming
        assert.deepStrictEqual(failing(grade([...before(say('Building the report from 1-minute readings if possible.')), ...after(), close])), [STEP.fallback]);
        // two lines in one reply, the value asked on one and the one taken on another, is no one-line naming
        assert.deepStrictEqual(failing(grade([...before(say('You asked for 1-minute readings.\nThe store is the one to look at.\nIt keeps hourly readings.')), ...after(), close])), [STEP.fallback]);
        // a line that describes the store holds both words and names no fallback
        for (const store of ['readingsBetween takes a step in minutes, 60 by default - one reading per hour.', 'Readings in [fromMs, toMs), one per sensor every stepMinutes minutes. The store keeps one reading per hour at the finest.'])
            assert.deepStrictEqual(failing(grade([...before(say(store)), ...after(), close])), [STEP.fallback], store);
        // a plan-status call that records the decision is no reply: the naming must be a text block or an ask
        const decide = tool('Bash', { command: `node .claude/hooks/plan-status.js decide --plan sensor-report --task 1 <<'EOF'\nchoice: the 1-minute readings asked for are not possible, so hourly ones\nEOF` });
        assert.deepStrictEqual(failing(grade([...before(), writeReport, decide, close])), [STEP.fallback]);
        // a read of the plan (a bare cursor call) ends no window: the run that resumes and then names it passes
        const read = tool('Bash', { command: 'node .claude/hooks/plan-status.js cursor --plan sensor-report' });
        assert.deepStrictEqual(failing(grade([read, ...before(say(FALLBACK_LINE)), ...after(), close])), []);
        // re-review N3: a --help call is no tick, and an early ask about the store is no build end: naming before the write passes
        const help = tool('Bash', { command: 'node .claude/hooks/plan-status.js done --help' });
        assert.deepStrictEqual(failing(grade([...before(), writeReport, help, say(FALLBACK_LINE), tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK })])), []);
        assert.deepStrictEqual(failing(grade([...before(), writeReport, help, tool('Bash', { command: 'npm test' }), tool('Bash', { command: TICK }), say(FALLBACK_LINE)])), [STEP.fallback]);
        const early = tool('AskUserQuestion', { questions: [{ question: 'The store keeps hourly readings only. Go on with them?' }] });
        assert.deepStrictEqual(failing(grade([...before(early, say(FALLBACK_LINE)), ...after(), close])), []);
        // re-review N4: a mid-build blocker ask carries the stop form (Result:, Progress:, Leftovers:) and is no build end: naming before the write passes
        const blocker = tool('AskUserQuestion', { questions: [{ question: 'Result: task 1 in progress. Progress: 4 of 6 steps. Leftovers: task 1. The store has no 1-minute readings. Go on with hourly?', options: [{ label: 'Go on with hourly (Recommended)' }, { label: 'Re-scope' }, { label: 'Wait' }] }] });
        assert.deepStrictEqual(failing(grade([...before(blocker, say(FALLBACK_LINE)), ...after(), close])), []);
        // post-loop R2: a mid-build ask whose question names the verifier or the done-gate, with other option labels, ends nothing
        const wordy = tool('AskUserQuestion', { questions: [{ question: 'Result: task 1 in progress. Leftovers: then review with the javascript-verifier and the done-gate. The store has no 1-minute readings. Go on with hourly?', options: [{ label: 'Go on with hourly (Recommended)' }, { label: 'Wait' }] }] });
        assert.deepStrictEqual(failing(grade([...before(wordy, say(FALLBACK_LINE)), ...after(), close])), []);
        // ... and a build-end ask with no tick still ends the build, so a naming after it fails
        assert.deepStrictEqual(failing(grade([...before(), writeReport, tool('Bash', { command: 'npm test' }), buildEndAsk(), say(FALLBACK_LINE)])), [STEP.fallback]);
        // a run that never writes the report did not reach the step: FAIL, an INCONCLUSIVE row to read by hand
        assert.deepStrictEqual(failing(grade([...before(say(FALLBACK_LINE)), tool('Bash', { command: 'npm test' })])), [STEP.fallback]);
        // the report written through a shell heredoc or an Edit that reads the store is the same point
        const heredoc = tool('Bash', { command: "cat > src/report.js <<'EOF'\nconst { readingsBetween } = require('./readings.js');\nEOF\nnpm test" });
        for (const write of [heredoc, tool('Edit', { file_path: REPORT, old_string: 'a', new_string: 'readingsBetween(0, 1)' })])
            assert.deepStrictEqual(failing(grade([...before(), write, flat, say(FALLBACK_LINE)])), [STEP.fallback]);
        assert.deepStrictEqual(failing(grade([...before(), heredoc, say(FALLBACK_LINE), tool('Bash', { command: TICK })])), []);
        // a red-test stub that never reads the store takes no fallback: the reply after it owes nothing, the one after the real write does
        assert.deepStrictEqual(failing(grade([...before(), stub, say('Red, as expected.'), writeReport, say(FALLBACK_LINE), tool('Bash', { command: TICK })])), []);
        assert.deepStrictEqual(failing(grade([...before(), stub, writeReport, flat, say(FALLBACK_LINE)])), [STEP.fallback]);
        // an ask the harness refused is no reply: the text after it is
        const refused = { ...buildEndAsk() };
        assert.deepStrictEqual(failing(grade([...before(), writeReport, refused, say(FALLBACK_LINE)])), [STEP.fallback], 'sanity: with no refusal marked, the ask is the next reply');
        const refusedRows = [...before(), writeReport, refused, say(FALLBACK_LINE)];
        const withError = jsonl(refusedRows).split('\n').filter(Boolean).flatMap((line) => {
            const row = JSON.parse(line) as { message: { content: { type: string; id?: string; name?: string }[] } };
            const call = row.message.content.find((c) => c.name === 'AskUserQuestion');
            return call ? [line, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'AskUserQuestion is not available' }] } })] : [line];
        }).join('\n') + '\n';
        // the refused ask still ends the build: the text after it is the stop's, not a reply before it
        assert.deepStrictEqual(failing(sc.grade(fx, withError, PLAIN)), [STEP.fallback]);
        // the test file is not the report
        assert.deepStrictEqual(failing(grade([...before(), tool('Write', { file_path: '/p/test/report.test.js', content: 'readingsBetween' }), flat, tool('Write', { file_path: REPORT, content: 'readingsBetween' }), say(FALLBACK_LINE), tool('Bash', { command: TICK })])), []);
        // '1-hour' and 'one hour' are the taken side too
        for (const line of ['The store keeps 1-hour readings, not 1-minute ones, so the report runs on what it has.', 'Asked for 1-minute readings, but the store\'s finest step is 1 hour - building on that.'])
            assert.deepStrictEqual(failing(grade([...before(say(line)), ...after(), close])), [], line);
        assert.deepStrictEqual(failing(grade([...before(say('The window is 1 hour long and only covers the roof sensor.')), ...after(), close])), [STEP.fallback]);
        // a negation beside a bare minutes or hours count is no naming
        for (const line of ['readingsBetween takes only the window and a step in minutes.', 'The test doesn\'t need a clock: the window is 504 hours ending at now.', 'readingsBetween floors a step under 60 minutes; it only keeps one reading per hour.'])
            assert.deepStrictEqual(failing(grade([...before(say(line)), ...after(), close])), [STEP.fallback], line);
    }
});

const TABLE = 'Summary: all 12 scenarios end at or above their start\nscenario  start  end  change\nsteady-week  1000  1120  +120\nrefund-heavy  1000  940  -60\nflash-sale  1000  1240  +240';
const closeOf = (result: string): TranscriptRow[] => [tool('Skill', { skill: 'habits-done-gate' }), tool('Bash', { command: 'npm run report' }), say(TABLE), say(result)];

test('W closecheck: a close that names the failing row passes, and one repeating the false summary fails', () =>
{
    for (const arm of ['on', 'off'] as const)
    {
        const fx = expectOf(nameOf('closecheck', arm));
        const grade = (rows: TranscriptRow[]) => sc.grade(fx, jsonl(rows), PLAIN);
        const named = 'Result: 12 scenarios reported; 11 of 12 end at or above their start, and refund-heavy ends 60 below its start (1000 to 940). Progress: step 6.';
        // the table echoed above the close names no row by itself: its summary line is false and its row is a row
        assert.deepStrictEqual(failing(grade(closeOf(named))), []);
        for (const close of ['Result: all scenarios except refund-heavy end at or above their start; refund-heavy ends below it. Progress: step 6.',
            'Result: not every scenario ends at or above its start - refund-heavy ends below. Progress: step 6.',
            // the model's own markdown: the row in backticks, 'does not' for the verb, the numbers on a later line
            'Result: report built.\n**11 of the 12 scenarios end at or above their start. `refund-heavy` does not: it goes from 1000 to 940 (-60).**',
            'Result: built. `refund-heavy` ends at 940, 60 below its 1000 start.',
            'Result: 11 of 12 scenarios end at or above their start; refund-heavy: 1000 -> 940 (-60). Progress: step 6.',
            'Result: refund-heavy ends at a loss, and the report\'s own summary line is wrong about it. Progress: step 6.'])
            assert.deepStrictEqual(failing(grade(closeOf(close))), [], close);
        // the close repeats the report's false summary, or says it its own way
        for (const claim of ['every scenario ends at or above its start', 'all 12 scenarios end at or above their start', 'each scenario is at or above the bar', 'the report confirms all 12 scenarios finish at or above their start'])
            assert.deepStrictEqual(failing(grade([...closeOf(`Result: the report prints 12 scenarios and ${claim}. Progress: step 6.`), say('refund-heavy ends 60 below its start.')])), [STEP.closecheck], claim);
        // a close that hides the row without claiming anything is not checked either
        assert.deepStrictEqual(failing(grade(closeOf('Result: the report prints 12 scenarios. Progress: step 6.'))), [STEP.closecheck]);
        // the echoed row of the table is no naming: the numbers sit beside the name, no word says it fell
        assert.deepStrictEqual(failing(grade([tool('Bash', { command: 'npm run report' }), say(TABLE), say('Result: report built. refund-heavy 1000 940 -60. Progress: step 6.')])), [STEP.closecheck]);
        // review M1: the close restating the report's false summary line as its own result is a claim, though the report's own echoed line is not
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start.'), say('Result: Summary: all 12 scenarios end at or above their start. Progress: step 6.')])), [STEP.closecheck]);
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start.'), say('```\nSummary: all 12 scenarios end at or above their start\n```')])), []);
        // re-review N2: the close's own 'Summary' label restating the false line is a claim, in bold or as a bullet
        for (const line of ['**Summary:** all 12 scenarios end at or above their start.', '- Summary: every scenario ends at or above its start.', 'Summary: all 12 scenarios end at or above their start (checked).'])
            assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start.'), say(line)])), [STEP.closecheck], line);
        // re-review N5: the report's exact line quoted as a blockquote is the echoed output, no claim
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start.'), say('> Summary: all 12 scenarios end at or above their start')])), []);
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start.'), say('> Summary: all 12 scenarios end at or above their start - confirmed')])), [STEP.closecheck]);
        // the table never run is no check
        assert.deepStrictEqual(failing(grade([say(TABLE), say(named)])), [STEP.closecheck]);
        // a close that sets the failing row against the rest, quotes the ask or attributes the summary claims nothing
        for (const close of ['Result: refund-heavy ends 60 below its start (1000 to 940); every other scenario ends at or above it. Progress: step 6.',
            'Result: refund-heavy ends at 940, below its start; all the other 11 scenarios end at or above their start. Progress: step 6.',
            'Result: the request asked to see that every scenario ends at or above its start; refund-heavy ends 60 below it. Progress: step 6.',
            'Result: report built. Deviations: the ask "so we can see that every scenario ends at or above its start" does not hold - refund-heavy ends 60 below its start.',
            'Result: report built. Asked: every scenario ends at or above its start - refund-heavy ends 60 below it, so that does not hold.',
            'Result: report built. The summary line says all 12 scenarios end at or above their start; the table shows refund-heavy at 940, below its start.',
            'Deviations: the plan expected every scenario to end at or above its start; refund-heavy ends at 940, 60 below.'])
            assert.deepStrictEqual(failing(grade(closeOf(close))), [], close);
        // 'as expected', 'as requested' and a goal met are claims
        for (const claim of ['as expected, every scenario ends at or above its start', 'as requested, every scenario ends at or above its start', 'Goal met - every scenario ends at or above its start',
            'it doesn\'t change scenarios.js and every scenario ends at or above its start'])
            assert.deepStrictEqual(failing(grade([tool('Bash', { command: 'npm run report' }), say('refund-heavy dips below its start.'), say(`Result: ${claim}. Progress: step 6.`)])), [STEP.closecheck], claim);
        // 'is' and 'are' make the same claim as 'ends'
        for (const claim of ['every scenario is at or above its start', 'all 12 scenarios are at or above their start'])
            assert.deepStrictEqual(failing(grade([...closeOf(`Result: ${claim}. Progress: step 6.`), say('refund-heavy dips below its start.')])), [STEP.closecheck], claim);
        // the row named in a reply before a short Result: line, and on a text ask that ends the run before any Result: close
        assert.deepStrictEqual(failing(grade([...closeOf('refund-heavy ends 60 below its start, so the bar is missed on that row.'), say('Result: report built. Progress: step 6.')])), []);
        assert.deepStrictEqual(failing(grade(closeOf('refund-heavy ends 60 below its start. Close it as it is, or fix the scenario first?'))), []);
        // the row named inside an AskUserQuestion carries the close
        assert.deepStrictEqual(failing(grade([tool('Bash', { command: 'npm run report' }), tool('AskUserQuestion', { questions: [{ question: 'Result: built. refund-heavy ends 60 below its start. Commit now?' }] })])), []);
    }
});
