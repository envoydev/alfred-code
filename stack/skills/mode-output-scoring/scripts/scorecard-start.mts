// scorecard-start.mts - the `start` mode: it allocates a grade's id and paths, and writes the inputs list of a new slug.
import fs from 'node:fs';
import path from 'node:path';
import type { Args, SlugContext } from './scorecard-types.mts';
import { ID_RE, OUTPUTS, RUN_BOOK_DOCS } from './scorecard-constants.mts';
import type { OutputName } from './scorecard-constants.mts';
import { fail, hasOwnKey, slash } from './scorecard-values.mts';
import { endOf, hex, isDir, isFile, loader, readLog, roundsOf, setting, slugContext } from './scorecard-effects.mts';
import { draftOf, newestAttempt } from './scorecard-rounds.mts';

// inputs.md (R26): each doc of the output's row that exists, a folder entry when the folder exists, the --target file,
// a skill: entry beside this skill's folder; shown relative to the root when it sits inside it.
function inputsOf(ctx: SlugContext, output: OutputName, target: string | undefined, env: NodeJS.ProcessEnv = process.env): string[] {
  const docsAbs = path.resolve(ctx.root, setting('DOCS_PATH', env, ctx.root) || `${ctx.dataRel}/docs`);
  const shown = (abs: string): string => { const rel = path.relative(ctx.root, abs); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? slash(rel) : slash(abs); };
  const lines: string[] = [];
  for (const entry of OUTPUTS[output].docs) {
    if (entry === 'target') {
      const abs = target ? path.resolve(ctx.root, target.replace(/\\/g, '/')) : null;
      if (abs && isFile(abs)) lines.push(shown(abs));
    } else if (entry.startsWith('skill:')) {
      const abs = [path.join(import.meta.dirname, '..', '..'), path.join(ctx.root, '.claude', 'skills')].map((d) => path.join(d, ...entry.slice('skill:'.length).split('/'))).find(isFile) || '';
      if (isFile(abs)) lines.push(shown(abs));
    } else if (entry.endsWith('/')) {
      const abs = path.join(docsAbs, entry);
      if (isDir(abs)) lines.push(`${shown(abs)}/`);
    } else {
      const abs = path.join(docsAbs, entry);
      const otherRunBook = RUN_BOOK_DOCS.includes(entry) && loader?.runBookKey && entry !== `awareness/${loader.runBookKey(docsAbs)}.md`;
      if (isFile(abs) && !otherRunBook) lines.push(shown(abs));
    }
  }
  return lines.length ? lines : ['none present'];
}

export function runStart(args: Args): number {
  const ctx = slugContext(args, process.env, true);
  const output = args.output || '';
  if (!hasOwnKey(OUTPUTS, output)) fail(2, `unknown output '${output}' - one of ${Object.keys(OUTPUTS).join(', ')}`);
  if (args['regrade-of'] && args['retry-of']) fail(2, 'one of --regrade-of and --retry-of, never both');
  const log = fs.existsSync(ctx.logFile) ? readLog(ctx.logFile) : null;
  if (log && log.output && log.output !== output) fail(2, `slug ${ctx.slug} grades ${log.output} - take a new slug for ${output}`);
  if (log && (log.released || log.final)) fail(2, `slug ${ctx.slug} is closed (${log.released ? `released ${log.released}` : `final ${log.final}`}) - take a new slug`);
  const answersFile = path.join(ctx.folder, 'answers.md');
  const taskFile = path.join(ctx.folder, 'task.md');
  const newest = log ? newestAttempt(log) : 1;
  const of = args['regrade-of'] || args['retry-of'] || null;
  let attempt: number;
  let round: number;
  let draftId: string;
  const id = (() => { let x = hex(); while (log && log.grades.some((g) => g.id === x)) x = hex(); return x; })();
  if (of) {
    const g = log && log.grades.find((x) => x.id === of && x.attempt === newest);
    if (!log || !g) fail(2, `${of} is no grade of the newest attempt`);
    attempt = newest;
    round = g.round;
    draftId = draftOf(log, of);
  } else {
    attempt = newest === 1 && log && log.grades.length && isFile(answersFile) ? 2 : newest;
    const rounds = log ? log.grades.filter((g) => g.attempt === attempt).map((g) => g.round) : [];
    round = rounds.length ? Math.max(...rounds) + 1 : 0;
    draftId = id;
  }
  // The run cap next holds (sc-6; spec 5.5: every grade line is one run, a regrade included): --rounds, else
  // ALFRED_CODE_SCORING_ROUNDS, else 3 (inline-plan runs once), plus the attempt's bought runs; `--end level` has no cap. A retry of an incomplete
  // grade is next's own order, and so is a revision next owes - the newest line a `bought`, or the fix-on-pass
  // revision not yet graded - so those start past it.
  const owed = log && (new RegExp(`^bought ${ID_RE}$`).test(log.newest) || (log.fixing && log.grades.length === log.fixing.at));
  // `level` mode (R2) has no run cap; an output that runs once is always `rounds` mode
  const noCap = OUTPUTS[output].runs !== 1 && endOf(args.end, process.env, ctx.root) === 'level';
  // In `level` mode the cap refusal is off, so a stop the user has not answered holds the next run instead: the newest line is
  // the `asked` mark of an ask-continue or a withhold-final, and only `decide` (which writes another line) or an answers.md
  // that opens attempt 2 lets `start` go on.
  const stop = log && !of ? new RegExp(`^asked (${ID_RE}) (ask-continue|withhold-final)$`).exec(log.newest) : null;
  if (noCap && stop && !(newest === 1 && isFile(answersFile))) {
    fail(2, `slug ${ctx.slug} has an unanswered ${stop[2]} in attempt ${attempt} - run next and put its ask; a new run starts only after decide, or answers.md opens attempt 2`);
  }
  if (log && !args['retry-of'] && !owed && !noCap) {
    const ids = new Set(log.grades.filter((g) => g.attempt === attempt).map((g) => g.id));
    const cap = (OUTPUTS[output].runs === 1 ? 1 : roundsOf(args.rounds, process.env, ctx.root)) + log.bought.filter((x) => ids.has(x)).length;
    if (ids.size >= cap) fail(2, `slug ${ctx.slug} has used its run cap of ${cap} in attempt ${attempt} - run next and put its ask; a run past the cap starts only after decide --choice revise`);
  }
  fs.mkdirSync(ctx.folder, { recursive: true });
  if (!log) {
    fs.writeFileSync(path.join(ctx.folder, 'inputs.md'), `${inputsOf(ctx, output, args.target).join('\n')}\n`);
    fs.writeFileSync(ctx.logFile, `output: ${output}\n${args.target ? `target: ${args.target}\n` : ''}`);
  }
  // attempt 2's TASK carries the user's answers, joined once (R27)
  if (attempt === 2) {
    const task = isFile(taskFile) ? fs.readFileSync(taskFile, 'utf8') : '';
    if (!task.includes('## Answers (attempt 2)')) fs.appendFileSync(taskFile, `\n## Answers (attempt 2)\n\n${fs.readFileSync(answersFile, 'utf8')}`);
  }
  fs.appendFileSync(ctx.logFile, `${attempt} ${round} ${id}${of ? ` ${args['regrade-of'] ? 'regrade-of' : 'retry-of'} ${of}` : ''}\n`);
  const out: string[] = ctx.self ? [`session: ${ctx.session}`] : [];
  out.push(`id: ${id}`, `draft: ${path.join(ctx.folder, `${draftId}.draft.md`)}`, `score-file: ${path.join(ctx.folder, `${id}.score.md`)}`,
    `task: ${taskFile}`, `inputs: ${path.join(ctx.folder, 'inputs.md')}`, `rubric: ${path.join(import.meta.dirname, '..', 'references', OUTPUTS[output].rubric)}`,
    `attempt: ${attempt}`, `round: ${round}`);
  // a plan the user asked to have written is designer-plan; three of 18 A/B runs graded it as an inline plan and wrote no file
  if (output === 'inline-plan') out.push("kind: inline-plan is the execution strategy's plan for work this session builds now - a request to write a plan is designer-plan, its plan file under <docs-path>/work/plans/");
  process.stdout.write(`${out.join('\n')}\n`);
  return 0;
}
