// scorecard-effects.mts - what scorecard-command.mts touches outside: the hooks' loader and its variables, the project root, the slug folder and its files, the rubric file, the plan folder's scoring.json and the streams.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Args, Grading, Loader, PlanEngine, RoundsLog, Rubric, ScoringDoc, ScoringRound, SlugContext } from './scorecard-types.mts';
import { FOLDER_FILE, OUTPUTS, PLAN_DIR_RE, RUN_BOOK_DOCS, SLUG_RE } from './scorecard-constants.mts';
import type { OutputName } from './scorecard-constants.mts';
import { errorText, fail, hasOwnKey, messageOf, present, safeSession, slash, unique, wholeIn } from './scorecard-values.mts';
import { parseRubric } from './scorecard-grade.mts';
import { parseLog } from './scorecard-log.mts';
import { roundsIn } from './scorecard-rounds.mts';
import { isScoreFile, scoringDoc } from './scorecard-scoring.mts';

const require = createRequire(import.meta.url);

// The stack's variables (D4) set on the process env before the first read: the hooks' loader, at ../../../hooks/ in the
// plugin and a real copy, else in the project's .claude/hooks (a linked copy runs from the store); none, the env as it is.
let loader: Loader | null = null;
try
{
    const layoutFile = [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.claude', 'hooks')].map((d) => path.join(d, 'layout.mts')).find((f) => fs.existsSync(f));
    if (layoutFile === undefined) throw new Error('no layout.mts beside the hooks');
    const layout: Loader = require(layoutFile);
    loader = layout;
    layout.applyVariables(process.env.CLAUDE_PROJECT_DIR || layout.projectRootOf(process.cwd()).checkout);
}
catch { /* the process env as it stands */ }

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// The project root: --root when it is an absolute folder that exists and no literal ${CLAUDE_PROJECT_DIR}, else
// CLAUDE_PROJECT_DIR, else the git top of the cwd, else the cwd.
export function projectRoot(flag: string | undefined, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  if (flag && path.isAbsolute(flag) && !flag.includes('${') && isDir(flag)) return flag;
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || cwd; } catch { return cwd; }
}
// The stack's setting as the hooks read it at `root`: the loader's winner (settings.local.json, the project's variables.json,
// settings.json, the account file, the env, then a linked workspace member's variables.json - spec D4); without the loader,
// the env as it stands.
function setting(suffix: string, env: NodeJS.ProcessEnv = process.env, root: string = projectRoot(undefined, env)): string | undefined {
  if (!loader) return envOf(env, suffix);
  return envOf(loader.variablesOf(root, { env }).values, suffix);
}
export const levelOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): number => wholeIn(value, 60, 100, null) ?? wholeIn(setting('SCORING_LEVEL', env, root), 60, 100, 80);
export const roundsOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): number => wholeIn(value, 1, 10, null) ?? wholeIn(setting('SCORING_ROUNDS', env, root), 1, 10, 3);
// How the loop ends (R2): --end, else ALFRED_CODE_SCORING_END, else `rounds`; a word that is neither reads as the next source.
const endWord = (value: unknown): 'rounds' | 'level' | null => { const s = String(value === undefined || value === null ? '' : value).trim().toLowerCase(); return s === 'rounds' || s === 'level' ? s : null; };
export const endOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): 'rounds' | 'level' => endWord(value) ?? endWord(setting('SCORING_END', env, root)) ?? 'rounds';
// The rounds in a row with no new best that stop a `level` loop: --stall, else ALFRED_CODE_SCORING_STALL, else 3.
export const stallOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): number => wholeIn(value, 1, 10, null) ?? wholeIn(setting('SCORING_STALL', env, root), 1, 10, 3);
// The opt-in floor (W3.2): --floor, else ALFRED_CODE_SCORING_FLOOR=1. Unset, or any other value, is no floor.
export const floorOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): boolean => value === true || setting('SCORING_FLOOR', env, root)?.trim() === '1';

// The rubric of --rubric, else of the --output row beside this script.
export function rubricFrom(args: { rubric?: string | undefined; output?: string | null | undefined }): Rubric {
  let file = args.rubric;
  if (!file) {
    const output = args.output || '';
    if (!hasOwnKey(OUTPUTS, output)) fail(2, `unknown output '${args.output || ''}' - one of ${Object.keys(OUTPUTS).join(', ')}`);
    file = rubricPath(output);
  }
  try { return parseRubric(fs.readFileSync(file, 'utf8')); } catch (e) { return fail(2, `rubric ${file}: ${messageOf(e)}`); }
}
export const rubricPath = (output: OutputName): string => path.join(import.meta.dirname, '..', 'references', OUTPUTS[output].rubric);

// --session, else CLAUDE_CODE_SESSION_ID when the flag is empty or a literal the harness left unsubstituted (R29).
function sessionOf(flag: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const s = String(flag || '').trim();
  if (s && !s.includes('${')) return s;
  return env.CLAUDE_CODE_SESSION_ID || null;
}
const hex = () => crypto.randomBytes(4).toString('hex');
// The slug folder, the project root it sits under and its files; only `start` turns --session self into a new self-<hex>.
export function slugContext(args: Args, env: NodeJS.ProcessEnv = process.env, allocate = false): SlugContext {
  const slug = args.slug || '';
  if (!SLUG_RE.test(slug)) fail(2, `slug '${slug}' is not [a-z0-9-]{1,64}`);
  const session = sessionOf(args.session, env);
  if (!session) fail(4, 'no session id - rerun with --session self and grade with --self');
  const root = projectRoot(args.root, env);
  const dataRel = dataRoot(env);
  const self = allocate && session === 'self';
  const sessionId = self ? `self-${hex()}` : session;
  const folder = path.resolve(root, dataRel, 'state', 'sessions', 'scoring', safeSession(sessionId), slug);
  return { root, slug, session: sessionId, self, folder, logFile: path.join(folder, 'rounds.log'), dataRel };
}

// The plan-status engine beside the layout.mts the loader found: the same two folders, plan-status.js for layout.mts.
function planEngine(): PlanEngine | null {
  const file = [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.claude', 'hooks')]
    .map((d) => path.join(d, 'plan-status.js')).find((f) => fs.existsSync(f));
  return file ? require(file) : null;
}

export const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
export const readLog = (ctx: SlugContext): RoundsLog => parseLog(fs.readFileSync(ctx.logFile, 'utf8'));
export const appendLog = (ctx: SlugContext, line: string): void => { fs.appendFileSync(ctx.logFile, `${line}\n`); };
export const hasAnswers = (ctx: SlugContext): boolean => isFile(path.join(ctx.folder, FOLDER_FILE.answers));

const scoreFile = (ctx: SlugContext, id: string | null): string => path.join(ctx.folder, `${id}.score.md`);
export const gradingOf = (ctx: SlugContext, rubric: Rubric, level: number): Grading => ({ folder: ctx.folder, rubric, level, scoreText: (id) => readText(scoreFile(ctx, id)) });

// An id no grade of the log holds.
export function freeId(log: RoundsLog | null): string
{
    let id = hex();
    while (log?.grades.some((g) => g.id === id)) id = hex();
    return id;
}

// inputs.md (R26): each doc of the output's row that exists, a folder entry when the folder exists, the --target file,
// a skill: entry beside this skill's folder; shown relative to the root when it sits inside it.
function inputsOf(ctx: SlugContext, output: OutputName, target: string | undefined): string[]
{
    const docsAbs = path.resolve(ctx.root, setting('DOCS_PATH', process.env, ctx.root) || `${ctx.dataRel}/docs`);
    const shown = (abs: string): string => { const rel = path.relative(ctx.root, abs); return rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? slash(rel) : slash(abs); };
    const skillFile = (entry: string): string | undefined => [path.join(import.meta.dirname, '..', '..'), path.join(ctx.root, '.claude', 'skills')].map((d) => path.join(d, ...entry.split('/'))).find(isFile);
    const isOtherRunBook = (entry: string): boolean => Boolean(RUN_BOOK_DOCS.includes(entry) && loader?.runBookKey && entry !== `awareness/${loader.runBookKey(docsAbs)}.md`);
    const lines = OUTPUTS[output].docs.flatMap((entry) =>
    {
        const abs = path.join(docsAbs, entry);
        if (entry.endsWith('/')) return isDir(abs) ? [`${shown(abs)}/`] : [];
        if (entry === 'target') { const named = target ? path.resolve(ctx.root, target.replace(/\\/g, '/')) : null; return named && isFile(named) ? [shown(named)] : []; }
        if (entry.startsWith('skill:')) { const file = skillFile(entry.slice('skill:'.length)); return file ? [shown(file)] : []; }
        return isFile(abs) && !isOtherRunBook(entry) ? [shown(abs)] : [];
    });
    return lines.length ? lines : ['none present'];
}

// The folder of a slug with no rounds.log yet: its inputs list, then the log's header lines.
export function openSlug(ctx: SlugContext, output: OutputName, target: string | undefined): void
{
    fs.mkdirSync(ctx.folder, { recursive: true });
    fs.writeFileSync(path.join(ctx.folder, FOLDER_FILE.inputs), `${inputsOf(ctx, output, target).join('\n')}\n`);
    fs.writeFileSync(ctx.logFile, `output: ${output}\n${target ? `target: ${target}\n` : ''}`);
}

// Attempt 2's TASK carries the user's answers, joined once (R27).
export function joinAnswers(ctx: SlugContext): void
{
    const taskFile = path.join(ctx.folder, FOLDER_FILE.task);
    const task = isFile(taskFile) ? fs.readFileSync(taskFile, 'utf8') : '';
    if (!task.includes('## Answers (attempt 2)')) fs.appendFileSync(taskFile, `\n## Answers (attempt 2)\n\n${fs.readFileSync(path.join(ctx.folder, FOLDER_FILE.answers), 'utf8')}`);
}

const notWritten = (why: string): string => `!! scoring.json not written: ${why}`;

// The plan folder's score file as it stands: null where there is none, undefined where it is no schema 1 score file.
function scoringOnDisk(file: string): ScoringDoc | null | undefined
{
    if (!fs.existsSync(file)) return null;
    try { const doc: unknown = JSON.parse(fs.readFileSync(file, 'utf8')); return isScoreFile(doc) ? doc : undefined; } catch { return undefined; }
}

function scoringRounds(ctx: SlugContext, log: RoundsLog, grading: Grading, { engine, rubricName }: { engine: PlanEngine; rubricName: string }): ScoringRound[]
{
    const timeOf = (id: string | null): string | null => { try { return engine.stamp(new Date(fs.statSync(scoreFile(ctx, id)).mtimeMs)); } catch { return null; /* the entry's earlier time, else the write's */ } };
    const attempts = unique(log.grades.map((g) => g.attempt)).sort((a, b) => a - b);
    return attempts.flatMap((attempt) => roundsIn(log, attempt, grading)).filter((r) => r.valid.length)
        .map((r) => ({ id: r.id, attempt: r.attempt, self: r.self, value: r.value, findings: r.findings, at: timeOf(r.firstCounted), rubric: rubricName, level: grading.level }));
}

// Writes scoring.json into the plan folder of a designer-plan run (PF1 D11) and returns the `!!` line, or null when
// nothing is to be written. `was` is the log as the call began, `log` after its own appends; a run closed before this
// call is never written again, and a first grading writes nothing until its release makes the folder.
export function writeScoring(ctx: SlugContext, was: RoundsLog, log: RoundsLog, { rubric, rubricError, level, rubricName }: { rubric: Rubric | null; rubricError?: string | null; level: number; rubricName: string }): string | null
{
    if (log.output !== 'designer-plan' || !log.target) return null;
    const target = path.resolve(ctx.root, log.target.replace(/\\/g, '/'));
    if (!loader || typeof loader.planOf !== 'function') return PLAN_DIR_RE.test(target) ? notWritten('the plan-status engine was not found') : null;
    const plan = loader.planOf(target);
    if (!plan || plan.shape !== 'folder' || path.resolve(plan.md) !== target || was.released || was.final) return null;
    if (!log.released && !isDir(plan.dir)) return null;
    if (isFile(path.join(path.dirname(plan.dir), `${plan.id}.md`))) return notWritten(`a flat ${plan.id}.md holds this id`);
    let engine: PlanEngine | null;
    try { engine = planEngine(); } catch { engine = null; }
    if (!engine || typeof engine.writeWhole !== 'function' || typeof engine.stamp !== 'function') return notWritten('the plan-status engine was not found');
    if (rubricError) return notWritten(rubricError);
    try
    {
        const file = path.join(plan.dir, 'scoring.json');
        const prev = scoringOnDisk(file);
        if (prev === undefined) return notWritten('the file on disk is not a schema 1 score file');
        fs.mkdirSync(plan.dir, { recursive: true });
        const rounds = scoringRounds(ctx, log, gradingOf(ctx, present(rubric), level), { engine, rubricName });
        const doc = scoringDoc({ prev, output: log.output, rounds, released: log.released, accepted: log.accepted, final: log.final, at: engine.stamp(new Date()) });
        engine.writeWhole(file, `${JSON.stringify(doc, null, 2)}\n`);
        return null;
    }
    catch (e) { return notWritten(errorText(e)); }
}

export const print = (lines: string[]): void => { process.stdout.write(`${lines.join('\n')}\n`); };
export const printError = (line: string): void => { process.stderr.write(`${line}\n`); };
