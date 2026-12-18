#!/usr/bin/env node
// scorecard.js - the mode-output-scoring's arithmetic and its loop, so no total, verdict or next move is left to the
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
import fs from 'node:fs';
import path from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Args, Rubric } from './scorecard-types.mts';
import { ID_RE } from './scorecard-constants.mts';
import { Stop, fail, hasOwnKey, parseArgs } from './scorecard-values.mts';
import { gradeLines, failed, grade } from './scorecard-grade.mts';
import { isFile, levelOf, projectRoot, readLog, rubricFrom, slugContext } from './scorecard-effects.mts';
import { newestAttempt, rubricNameOf, writeScoring } from './scorecard-rounds.mts';
import { runStart } from './scorecard-start.mts';
import { runNext } from './scorecard-next.mts';

// The exports other files read, kept here so no importer changes.
export { OUTPUTS } from './scorecard-constants.mts';
export { levelOf } from './scorecard-effects.mts';
export { grade, parseRubric, sealOf } from './scorecard-grade.mts';
export { scoringDoc } from './scorecard-rounds.mts';
export type { Rubric, ScoringDoc } from './scorecard-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./scorecard.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);


function runGrade(args: Args): number {
  const file = args._[1];
  if (!file) fail(2, 'grade needs a score file');
  const rubric = rubricFrom(args);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { fail(2, `cannot read ${file}`); }
  const r = grade({ scoreText: text, rubric, level: levelOf(args.level, process.env, projectRoot(args.root)), self: !!args.self });
  if (failed(r)) fail(r.exit, r.why);
  process.stdout.write(`${gradeLines(r).join('\n')}\n`);
  return r.exit;
}

// The user's answer to the newest `asked` line (R28): accept releases below the level, marked; revise buys one run;
// keep is final; answer writes nothing and leaves attempt 2 to `start` once answers.md exists. `next` puts no fix-on-pass
// offer any more; a rounds.log that still ends on one takes fix (the revision is owed, past the cap too) or release.
function runDecide(args: Args): number {
  const ctx = slugContext(args);
  if (!isFile(ctx.logFile)) fail(2, `no rounds.log for slug ${ctx.slug} - run start first`);
  const log = readLog(ctx.logFile);
  const m = new RegExp(`^asked (${ID_RE}) (ask-continue|withhold-final|offer-fix)$`).exec(log.newest);
  if (!m) fail(2, 'nothing is asked - run next first');
  const [, id = '', action = ''] = m;
  const choice = args.choice || '';
  // decide takes --rubric and --level as next does (PF1 R13), for the scoring.json it writes last
  const said = (line: string): number => {
    let rubric: Rubric | null = null;
    let rubricError: string | null = null;
    try { rubric = rubricFrom({ rubric: args.rubric, output: log.output }); } catch (e) { if (!(e instanceof Stop)) throw e; rubricError = e.message; }
    const scoringLine = writeScoring(ctx, log, readLog(ctx.logFile), { rubric, rubricError, level: levelOf(args.level, process.env, ctx.root), rubricName: rubricNameOf(args, log.output) });
    process.stdout.write(`${line}\n${scoringLine ? `${scoringLine}\n` : ''}`);
    return 0;
  };
  if (action === 'offer-fix') {
    if (choice !== 'fix' && choice !== 'release') fail(2, `offer-fix takes fix or release, not '${choice}'`);
    const line = choice === 'fix' ? `fixing ${id}` : `released ${id}`;
    fs.appendFileSync(ctx.logFile, `${line}\n`);
    return said(line);
  }
  if (!['accept', 'revise', 'answer', 'keep'].includes(choice)) fail(2, `--choice '${choice}' is not accept, revise, answer or keep`);
  if (action === 'withhold-final' && (choice === 'revise' || choice === 'answer')) fail(2, `withhold-final takes accept or keep, not ${choice}`);
  const attempt = (log.grades.find((g) => g.id === id) || { attempt: newestAttempt(log) }).attempt;
  if (choice === 'answer' && attempt !== 1) fail(2, 'answer opens attempt 2 and there is no third attempt');
  if (choice === 'answer') return said(`answer ${id} - write ${path.join(ctx.folder, 'answers.md')}, then start`);
  const line = choice === 'accept' ? `released ${id} accepted below the level` : choice === 'revise' ? `bought ${id}` : `final ${id}`;
  fs.appendFileSync(ctx.logFile, `${line}\n`);
  return said(line);
}

const MODES = { start: runStart, grade: runGrade, next: runNext, decide: runDecide };

function main(argv: string[]): number {
  const args = parseArgs(argv);
  try {
    const mode = args._[0] || '';
    if (!hasOwnKey(MODES, mode)) fail(2, `unknown mode: ${args._[0] || '(none)'} - start, grade, next or decide`);
    return MODES[mode](args);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    process.stderr.write(`scorecard: ${e.message}\n`);
    return e.code;
  }
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
