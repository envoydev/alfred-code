#!/usr/bin/env node
// scorecard-command.mts - the mode-output-scoring's arithmetic and its loop, run through scorecard.js, so no total, verdict or next move is left to the
// model. `grade` recomputes a sealed scorecard against its rubric's json block and never reads the seat's own sum: a yes
// with no quote is a no, an n/a counts only where the check allows one, a finding missing a field is discarded and named,
// a kept BLOCKER caps the total at 60 and a self grade one under the level, and the ceiling says how far the draft can still climb.
// `start` allocates each grade's id and paths, `next` reads rounds.log and prints the one move to make, `decide` records
// the user's answer to the continue ask.
// Dependencies: none - Node.js built-ins (git only to find the project root outside Claude Code).
// Usage:
//   node scorecard.js start [--root <dir>] --session <id> --slug <slug> --output <name> [--target <path>]
//        [--regrade-of <id> | --retry-of <id>] [--end rounds|level] [--rounds <n>]
//   node scorecard.js grade <score file> (--output <name> | --rubric <file>) [--level <n>] [--self]
//   node scorecard.js next [--root <dir>] --session <id> --slug <slug> [--level <n>] [--rounds <n>] [--end rounds|level] [--stall <n>] [--auto] [--floor] [--spend <tokens>]
//   node scorecard.js decide [--root <dir>] --session <id> --slug <slug> --choice accept|revise|answer|keep
//        [--rubric <file>] [--level <n>]
// A designer-plan run whose --target is a plan folder's <id>.md gets <plan folder>/scoring.json from next and decide
// (PF1 D11), written from the call that releases and at every step of a re-grade; a problem is one `!!` line, the exit
// code and the other lines unchanged.
// The slug folder is <root>/<data root>/state/sessions/scoring/<session>/<slug>/. --session self allocates a self-<hex>
// session for the SELF route; an empty or literal ${CLAUDE_SESSION_ID} session reads CLAUDE_CODE_SESSION_ID. The level is
// --level when it is a whole number 60..100, the run cap --rounds when it is one in 1..10, else ALFRED_CODE_SCORING_LEVEL /
// _ROUNDS (the environment, then the project's .claude/settings.local.json, then .claude/settings.json), else 80 and 3.
// --end is `rounds` (stop at the run cap) or `level` (grade until the output passes: the level or more with no BLOCKER and no
// MATERIAL open, or --stall graded rounds in a row, 1..10, with no progress); else ALFRED_CODE_SCORING_END / _STALL, else
// `rounds` and 3. An output that runs once (inline-plan) is always `rounds`.
// --floor (else ALFRED_CODE_SCORING_FLOOR=1) makes the level a minimum: below it `next` recommends revise while the ceiling reaches the level and
// the scores still move, then keep, never accept. --spend <tokens> (digits only) adds ` - grader <n> tokens` to the Scored line.
// A score file opens with the seal the hand-back hook wrote (`seal: sha256 <hex>` over the rest of the file), or
// `self: <reason>` for a self grade.
// Exit 0 = pass (grade) or done, 1 = fail (grade), 2 = malformed or refused (a missing, doubled or unknown row, no
// Findings section, an unknown output or slug, a closed slug, nothing asked), 3 = a missing or broken seal, a self grade
// read without --self, or --self with no self: line, 4 = no session id.
import path from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Args, Rubric } from './scorecard-types.mts';
import { FOLDER_FILE, OUTPUTS } from './scorecard-constants.mts';
import { fail, hasOwnKey, parseArgs, spendOf, Stop } from './scorecard-values.mts';
import { failed, grade, gradeLines } from './scorecard-grade.mts';
import { decisionOf } from './scorecard-decide.mts';
import { nextMove } from './scorecard-next.mts';
import { rubricNameOf } from './scorecard-scoring.mts';
import { refuseTakenSlug, startedGrade } from './scorecard-start.mts';
import {
    appendLog, endOf, floorOf, freeId, gradingOf, hasAnswers, isFile, joinAnswers, levelOf, openSlug, print, printError, projectRoot, readLog, readText,
    roundsOf, rubricFrom, rubricPath, slugContext, stallOf, writeScoring,
} from './scorecard-effects.mts';

// The exports other files read, kept here so no importer changes.
export { OUTPUTS } from './scorecard-constants.mts';
export { levelOf } from './scorecard-effects.mts';
export { grade, parseRubric, sealOf } from './scorecard-grade.mts';
export { scoringDoc } from './scorecard-scoring.mts';
export type { Rubric, ScoringDoc } from './scorecard-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./scorecard.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function runStart(args: Args): number
{
    const ctx = slugContext(args, process.env, true);
    const output = args.output || '';
    if (!hasOwnKey(OUTPUTS, output)) fail(2, `unknown output '${output}' - one of ${Object.keys(OUTPUTS).join(', ')}`);
    if (args['regrade-of'] && args['retry-of']) fail(2, 'one of --regrade-of and --retry-of, never both');
    const log = existsSync(ctx.logFile) ? readLog(ctx) : null;
    if (log) refuseTakenSlug(ctx.slug, output, log);
    const of = args['regrade-of'] || args['retry-of'] || null;
    const runsOnce = OUTPUTS[output].runs === 1;
    // `level` mode (R2) has no run cap; an output that runs once is always `rounds` mode
    const hasNoCap = !runsOnce && endOf(args.end, process.env, ctx.root) === 'level';
    const cap = runsOnce ? 1 : roundsOf(args.rounds, process.env, ctx.root);
    const { attempt, round, draftId } = startedGrade({ slug: ctx.slug, log, of, retry: Boolean(args['retry-of']), hasAnswers: hasAnswers(ctx), runCap: hasNoCap ? null : cap });
    const id = freeId(log);
    if (!log) openSlug(ctx, output, args.target);
    if (attempt === 2) joinAnswers(ctx);
    appendLog(ctx, `${attempt} ${round} ${id}${of ? ` ${args['regrade-of'] ? 'regrade-of' : 'retry-of'} ${of}` : ''}`);
    print([
        ...(ctx.self ? [`session: ${ctx.session}`] : []),
        `id: ${id}`,
        `draft: ${path.join(ctx.folder, `${draftId ?? id}.draft.md`)}`,
        `score-file: ${path.join(ctx.folder, `${id}.score.md`)}`,
        `task: ${path.join(ctx.folder, FOLDER_FILE.task)}`,
        `inputs: ${path.join(ctx.folder, FOLDER_FILE.inputs)}`,
        `rubric: ${rubricPath(output)}`,
        `attempt: ${attempt}`,
        `round: ${round}`,
        // a plan the user asked to have written is designer-plan; three of 18 A/B runs graded it as an inline plan and wrote no file
        ...(output === 'inline-plan' ? ["kind: inline-plan is the execution strategy's plan for work this session builds now - a request to write a plan is designer-plan, its plan file under <docs-path>/work/plans/"] : []),
    ]);
    return 0;
}

function runGrade(args: Args): number
{
    const file = args._[1];
    if (!file) fail(2, 'grade needs a score file');
    const rubric = rubricFrom(args);
    const scoreText = readText(file);
    if (scoreText === null) fail(2, `cannot read ${file}`);
    const result = grade({ scoreText, rubric, level: levelOf(args.level, process.env, projectRoot(args.root)), self: !!args.self });
    if (failed(result)) fail(result.exit, result.why);
    print(gradeLines(result));
    return result.exit;
}

function runNext(args: Args): number
{
    const ctx = slugContext(args);
    if (!isFile(ctx.logFile)) fail(2, `no rounds.log for slug ${ctx.slug} - run start first`);
    const log = readLog(ctx);
    const output = log.output || '';
    if (!hasOwnKey(OUTPUTS, output)) fail(2, `rounds.log names no known output (${log.output || 'none'})`);
    if (!log.grades.length) fail(2, `slug ${ctx.slug} has no grade line yet - run start first`);
    const rubric = rubricFrom({ rubric: args.rubric, output });
    const level = levelOf(args.level, process.env, ctx.root);
    const runsOnce = OUTPUTS[output].runs === 1;
    const { lines, named, mark } = nextMove({
        log,
        grading: gradingOf(ctx, rubric, level),
        runCap: runsOnce ? 1 : roundsOf(args.rounds, process.env, ctx.root),
        // `level` mode (R2): no run cap, it stops on a pass or a stall; an output that runs once (inline-plan) is always `rounds` mode.
        levelMode: !runsOnce && endOf(args.end, process.env, ctx.root) === 'level',
        stallAt: stallOf(args.stall, process.env, ctx.root),
        floor: floorOf(args.floor, process.env, ctx.root),
        auto: !!args.auto,
        spend: spendOf(args.spend),
    });
    if (mark !== null) appendLog(ctx, mark);
    const scoringLine = writeScoring(ctx, log, readLog(ctx), { rubric, level, rubricName: rubricNameOf(args, output) });
    print([...lines, ...(named?.discarded.length ? [`Discarded: ${named.discarded.join('; ')}`] : []), ...(scoringLine ? [scoringLine] : [])]);
    return 0;
}

// The rubric of a decide call, or why there is none: it only names the scoring.json written last, so a bad one stops nothing.
function rubricOrError(args: Args, output: string | null): { rubric: Rubric | null; rubricError: string | null }
{
    try { return { rubric: rubricFrom({ rubric: args.rubric, output }), rubricError: null }; }
    catch (e)
    {
        if (!(e instanceof Stop)) throw e;
        return { rubric: null, rubricError: e.message };
    }
}

// decide takes --rubric and --level as next does (PF1 R13), for the scoring.json it writes last.
function runDecide(args: Args): number
{
    const ctx = slugContext(args);
    if (!isFile(ctx.logFile)) fail(2, `no rounds.log for slug ${ctx.slug} - run start first`);
    const log = readLog(ctx);
    const { line, logged } = decisionOf(log, args.choice || '', ctx.folder);
    if (logged) appendLog(ctx, line);
    const scoringLine = writeScoring(ctx, log, readLog(ctx), { ...rubricOrError(args, log.output), level: levelOf(args.level, process.env, ctx.root), rubricName: rubricNameOf(args, log.output) });
    print([line, ...(scoringLine ? [scoringLine] : [])]);
    return 0;
}

const MODES = { start: runStart, grade: runGrade, next: runNext, decide: runDecide };

function main(argv: string[]): number
{
    const args = parseArgs(argv);
    try
    {
        const mode = args._[0] || '';
        if (!hasOwnKey(MODES, mode)) fail(2, `unknown mode: ${args._[0] || '(none)'} - start, grade, next or decide`);
        return MODES[mode](args);
    }
    catch (e)
    {
        if (!(e instanceof Stop)) throw e;
        printError(`scorecard: ${e.message}`);
        return e.code;
    }
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
