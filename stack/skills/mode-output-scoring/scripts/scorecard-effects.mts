// scorecard-effects.mts - what scorecard-command.mts reads from outside: the hooks' loader and its variables, the project root, the slug folder, rounds.log, the rubric file and the plan-status engine.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Args, Loader, PlanEngine, RoundsLog, Rubric, SlugContext } from './scorecard-types.mts';
import { ID_RE, OUTPUTS, SLUG_RE } from './scorecard-constants.mts';
import { fail, hasOwnKey, messageOf, safeSession, wholeIn } from './scorecard-values.mts';
import { parseRubric } from './scorecard-grade.mts';

const require = createRequire(import.meta.url);

// The stack's variables (D4) set on the process env before the first read: the hooks' loader, at ../../../hooks/ in the
// plugin and a real copy, else in the project's .claude/hooks (a linked copy runs from the store); none, the env as it is.
export let loader: Loader | null = null;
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
export const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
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
export function setting(suffix: string, env: NodeJS.ProcessEnv = process.env, root: string = projectRoot(undefined, env)): string | undefined {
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
    file = path.join(import.meta.dirname, '..', 'references', OUTPUTS[output].rubric);
  }
  try { return parseRubric(fs.readFileSync(file, 'utf8')); } catch (e) { return fail(2, `rubric ${file}: ${messageOf(e)}`); }
}

// --session, else CLAUDE_CODE_SESSION_ID when the flag is empty or a literal the harness left unsubstituted (R29).
export function sessionOf(flag: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const s = String(flag || '').trim();
  if (s && !s.includes('${')) return s;
  return env.CLAUDE_CODE_SESSION_ID || null;
}
export const hex = () => crypto.randomBytes(4).toString('hex');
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

// rounds.log: the header lines, one grade line per grade (`<attempt> <round> <id>[ regrade-of|retry-of <id>]`), and the
// loop's marks - `released`, `asked`, `bought`, `final`, `fixing` (with the count of grades before it, so the revision
// is the first grade after it).
export function readLog(file: string): RoundsLog {
  const log: RoundsLog = { output: null, target: null, grades: [], released: null, accepted: false, final: null, bought: [], offered: [], fixing: null, newest: '' };
  const gradeRe = new RegExp(`^(\\d+) (\\d+) (${ID_RE})(?: (regrade-of|retry-of) (${ID_RE}))?$`);
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    log.newest = line;
    let m: RegExpExecArray | null;
    if ((m = /^output: (\S+)$/.exec(line))) log.output = log.output || (m[1] ?? '');
    else if ((m = /^target: (.+)$/.exec(line))) log.target = log.target || (m[1] ?? '');
    else if ((m = gradeRe.exec(line))) log.grades.push({ attempt: Number(m[1]), round: Number(m[2]), id: m[3] ?? '', kind: m[4] || null, of: m[5] || null });
    else if ((m = new RegExp(`^released (${ID_RE})( accepted below the level)?$`).exec(line))) { log.released = log.released || (m[1] ?? ''); log.accepted = log.accepted || !!m[2]; }
    else if ((m = new RegExp(`^final (${ID_RE})$`).exec(line))) log.final = log.final || (m[1] ?? '');
    else if ((m = new RegExp(`^bought (${ID_RE})$`).exec(line))) log.bought.push(m[1] ?? '');
    else if ((m = new RegExp(`^asked (${ID_RE}) offer-fix$`).exec(line))) log.offered.push(m[1] ?? '');
    else if ((m = new RegExp(`^fixing (${ID_RE})$`).exec(line))) log.fixing = log.fixing || { id: m[1] ?? '', at: log.grades.length };
  }
  return log;
}
// The plan-status engine beside the layout.mts the loader found: the same two folders, plan-status.js for layout.mts.
export function planEngine(): PlanEngine | null {
  const file = [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.claude', 'hooks')]
    .map((d) => path.join(d, 'plan-status.js')).find((f) => fs.existsSync(f));
  return file ? require(file) : null;
}
