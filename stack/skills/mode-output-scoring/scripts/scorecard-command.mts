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
//        [--regrade-of <id> | --retry-of <id>]
//   node scorecard.js grade <score file> (--output <name> | --rubric <file>) [--level <n>] [--self]
//   node scorecard.js next [--root <dir>] --session <id> --slug <slug> [--level <n>] [--rounds <n>] [--auto]
//   node scorecard.js decide [--root <dir>] --session <id> --slug <slug> --choice accept|revise|answer|keep
//        [--rubric <file>] [--level <n>]
// A designer-plan run whose --target is a plan folder's <id>.md gets <plan folder>/scoring.json from next and decide
// (PF1 D11), written from the call that releases and at every step of a re-grade; a problem is one `!!` line, the exit
// code and the other lines unchanged.
// The slug folder is <root>/<data root>/state/sessions/scoring/<session>/<slug>/. --session self allocates a self-<hex>
// session for the SELF route; an empty or literal ${CLAUDE_SESSION_ID} session reads CLAUDE_CODE_SESSION_ID. The level is
// --level when it is a whole number 60..100, the run cap --rounds when it is one in 1..10, else ALFRED_CODE_SCORING_LEVEL /
// _ROUNDS (the environment, then the project's .claude/settings.local.json, then .claude/settings.json), else 80 and 3.
// A score file opens with the seal the hand-back hook wrote (`seal: sha256 <hex>` over the rest of the file), or
// `self: <reason>` for a self grade.
// Exit 0 = pass (grade) or done, 1 = fail (grade), 2 = malformed or refused (a missing, doubled or unknown row, no
// Findings section, an unknown output or slug, a closed slug, nothing asked), 3 = a missing or broken seal, a self grade
// read without --self, or --self with no self: line, 4 = no session id.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./scorecard.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

// The hook modules this script loads by a computed path - layout.mts and the plan-status.js entry - and the members it calls on them.
interface PlanOf
{
    shape: string;
    md: string;
    dir: string;
    id: string;
}
interface Loader
{
    applyVariables(projectRoot: string): void;
    projectRootOf(start: string): { checkout: string };
    variablesOf(projectRoot: string, options: { env: NodeJS.ProcessEnv }): { values: NodeJS.ProcessEnv };
    planOf?: (target: string) => PlanOf | null;
    runBookKey?: (docsAbs: string) => string;
}
interface PlanEngine
{
    writeWhole: (file: string, text: string) => void;
    stamp: (date: Date) => string;
}

// What the script reads from a call, a rubric, a score file, rounds.log and a scoring.json.
interface Args
{
    _: string[];
    self?: boolean;
    auto?: boolean;
    rubric?: string;
    output?: string;
    root?: string;
    session?: string;
    slug?: string;
    target?: string;
    level?: string;
    rounds?: string;
    choice?: string;
    'regrade-of'?: string;
    'retry-of'?: string;
    [flag: string]: string | boolean | string[] | undefined;
}
interface RubricCheck
{
    points: number;
    na: string | null;
}
export interface Rubric
{
    output: unknown;
    checks: Record<string, RubricCheck>;
}
interface CheckRow
{
    id: string;
    result: string;
    evidence: string;
}
interface Finding
{
    id: string;
    severity: string;
    title: string;
    missing: string[];
    needs: string[];
    closable: boolean;
}
interface FindingLine
{
    severity: string;
    title: string;
    disposition: string;
    needs: string[];
}
interface DiscardedFinding
{
    id: string;
    severity: string;
    missing: string[];
}
interface GradeBase
{
    exit: number;
    total: number | null;
    verdict: string | null;
    blockers: number;
    open: string[];
    fixable: string[];
    flipped: string[];
    ceiling: number | null;
    needs: string[];
    discarded: DiscardedFinding[];
    findings: FindingLine[];
}
interface BadGrade extends GradeBase
{
    exit: 2 | 3;
    why: string;
    total: null;
    verdict: null;
    ceiling: null;
}
interface OkGrade extends GradeBase
{
    exit: 0 | 1;
    total: number;
    verdict: 'pass' | 'fail';
    ceiling: number;
    blocked: string[];
    // a SELF grade whose uncapped total reached the level: it would have passed, and the cap holds it back
    selfHeld: boolean;
}
type GradeResult = BadGrade | OkGrade;
interface GradeInput
{
    scoreText: unknown;
    rubric: Rubric;
    level?: number;
    self?: boolean;
}
interface GradeLine
{
    attempt: number;
    round: number;
    id: string;
    kind: string | null;
    of: string | null;
}
interface RoundsLog
{
    output: string | null;
    target: string | null;
    grades: GradeLine[];
    released: string | null;
    accepted: boolean;
    final: string | null;
    bought: string[];
    offered: string[];
    fixing: { id: string; at: number } | null;
    newest: string;
}
interface SlugContext
{
    root: string;
    slug: string;
    session: string;
    self: boolean;
    folder: string;
    logFile: string;
    dataRel: string;
}
interface Round
{
    round: number;
    id: string;
    attempt: number;
    firstCounted: string | null;
    findings: FindingLine[];
    grades: GradeLine[];
    valid: OkGrade[];
    self: boolean;
    draft: string;
    value: number | null;
    ceiling: number | null;
    needs: string[];
    blocker: boolean;
    blocked: string[];
    open: string[];
    fixable: string[];
    discarded: string[];
    selfHeld: boolean;
}
type GradedRound = Round & { value: number; ceiling: number };
type FixOutcome = { incomplete: string; round?: never; line?: never } | { round: Round; line: string; incomplete?: never };
interface ScoringEntry
{
    round: number;
    at: string | null;
    total: number | null;
    severities: { BLOCKER: number; MATERIAL: number; MINOR: number };
    id: string;
    attempt: number;
    self: boolean;
    accepted: boolean;
    rubric: string;
    level: number;
    findings: FindingLine[];
}
interface ScoringRound
{
    id: string;
    attempt: number;
    self: boolean;
    value: number | null;
    findings: FindingLine[];
    at: string | null;
    rubric: string;
    level: number;
}
export interface ScoringDoc
{
    schema: number;
    scale: number;
    released: number | null;
    rounds: ScoringEntry[];
    output: string | null;
    releasedBefore: number | null;
    status: string;
}
interface OutputSpec
{
    rubric: string;
    runs: 'rounds' | 1;
    automatic: boolean;
    skills: string[];
    seats: string[];
    docs: string[];
}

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

// A key of an object the call named, by an own-property check: a name the object holds narrows to its key type.
function hasOwnKey<T extends object>(object: T, key: PropertyKey): key is keyof T { return Object.hasOwn(object, key); }
// A value a check earlier already proved there; a miss is a broken invariant, not an input.
function present<T>(value: T | null | undefined): T
{
    if (value === null || value === undefined) throw new Error('scorecard: a value an earlier check proved is missing');
    return value;
}
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// What a caught value says: its code, else its message, else the value itself.
function errorText(e: unknown): string
{
  if (typeof e === 'object' && e !== null)
  {
    if ('code' in e && e.code) return String(e.code);
    if ('message' in e && e.message) return String(e.message);
  }
  return String(e);
}

const BLOCKER_CAP = 60;
const SELF_HELD = "a SELF grade cannot pass: the draft waits for the user's approval or an independent grade";
// A pass this close over the level is inside grader noise, so a closable MATERIAL earns the fix-on-pass offer - the
// widest spread three Sonnet grades of one strong draft gave (one 15-point check flipping), docs/habits-scorer-evidence.md.
// A fail is revised at once: re-grading it first was followed by the revision anyway in 10 of 10 A/B runs.
const NOISE_BAND = 15;
// A revise has to gain this much over the round before it, or the loop asks instead.
const STALL = 5;
const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const ID_RE = '[0-9a-f]{8}';

// The docs each output's grader is handed (spec 5.13), as paths under the docs root: a folder ends with `/`, `target` is
// the --target file, `skill:<name>/<path>` sits beside this skill's folder. references/outputs.md is the same map for
// people, held equal by scripts/habits-scoring-card.test.mts.
const PREFERENCE_DOCS: string[] = ['preferences/PERSONAL-CODE-PREFERENCES.md', 'preferences/ARCHITECTURE-PREFERENCES.md', 'preferences/PROJECT-CODE-PREFERENCES.md'];
const ASSESSMENTS: string[] = ['quality/CODE-ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md'];
// The map under awareness/ since 2026-10-29, at its legacy home in an install not yet updated; the run book under its new
// name, or its legacy one - inputsOf hands the one layout.mts runBookKey picks, so a hand copy left at the old name is not.
const DESIGN_DOCS: string[] = ['awareness/ARCHITECTURE-AWARENESS.md', 'awareness/references/', 'architecture/ARCHITECTURE.md', 'architecture/references/',
  ...PREFERENCE_DOCS, 'decisions/', ...ASSESSMENTS];
const RUN_BOOK_DOCS: string[] = ['awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness/PROJECT-AWARENESS.md'];
// Each output: its rubric in ../references/ (R1, R10), its runs per attempt ('rounds' = the run cap, inline-plan one),
// whether it is graded without a typed stack, its producers (spec section 6) and its docs.
export const OUTPUTS = {
  'designer-plan': {
    rubric: 'rubric-designer-plan.md', runs: 'rounds', automatic: true,
    skills: ['task-design', 'habits-plan-writing', 'task-solve', 'task-solve-cross', 'task-build-from-scratch', 'loop-architecture-quality', 'loop-code-quality', 'loop-test-coverage-quality'],
    seats: ['<stack>-solution-designer'], docs: DESIGN_DOCS,
  },
  'root-cause': {
    rubric: 'rubric-root-cause.md', runs: 'rounds', automatic: true,
    skills: ['issue-diagnoser'], seats: ['issue-diagnoser-ci', 'issue-diagnoser-runtime'], docs: [...DESIGN_DOCS, ...RUN_BOOK_DOCS, 'work/diagnoses/'],
  },
  'inline-plan': { rubric: 'rubric-inline-plan.md', runs: 1, automatic: true, skills: ['habits-execution-strategy'], seats: [], docs: ['target'] },
  'topic-explainer': { rubric: 'rubric-topic-explainer.md', runs: 'rounds', automatic: false, skills: ['habits-explain-topic'], seats: [], docs: PREFERENCE_DOCS },
  ticket: { rubric: 'rubric-ticket.md', runs: 'rounds', automatic: false, skills: ['habits-create-ticket'], seats: [], docs: [] },
  'upgrade-plan': {
    rubric: 'rubric-upgrade-plan.md', runs: 'rounds', automatic: false, skills: ['task-version-upgrade'], seats: [],
    docs: ['skill:task-version-upgrade/references/upgrade-playbooks.md'],
  },
  pick: { rubric: 'rubric-pick.md', runs: 'rounds', automatic: false, skills: ['task-build-from-scratch'], seats: [], docs: [] },
  custom: {
    rubric: 'rubric-custom.md', runs: 'rounds', automatic: false, skills: [], seats: [],
    docs: [...PREFERENCE_DOCS, ...ASSESSMENTS, 'awareness/RELATED-PROJECTS-AWARENESS.md'],
  },
} satisfies Record<string, OutputSpec>;
type OutputName = keyof typeof OUTPUTS;

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

class Stop extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}
function fail(code: number, message: string): never { throw new Stop(code, message); }

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) continue;
    if (a === '--self' || a === '--auto') { out[a.slice(2)] = true; continue; }
    if (a.startsWith('--')) { out[a.slice(2)] = i + 1 < argv.length ? argv[++i] : ''; continue; }
    out._.push(a);
  }
  return out;
}

// A whole number in min..max, else `otherwise` - the runtime parse of the level and the run cap (the hooks' own copy
// sits in hook-prelude.mts; this script ships in a skill folder and loads no hook file).
function wholeIn<T>(value: unknown, min: number, max: number, otherwise: T): number | T {
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (!/^\d+$/.test(s)) return otherwise;
  const n = Number(s);
  return n >= min && n <= max ? n : otherwise;
}
const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// The project root: --root when it is an absolute folder that exists and no literal ${CLAUDE_PROJECT_DIR}, else
// CLAUDE_PROJECT_DIR, else the git top of the cwd, else the cwd.
function projectRoot(flag: string | undefined, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  if (flag && path.isAbsolute(flag) && !flag.includes('${') && isDir(flag)) return flag;
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || cwd; } catch { return cwd; }
}
// The stack's setting as the hooks read it at `root`: the loader's winner (settings.local.json, the project's .variables,
// settings.json, the account file, the env, then a linked workspace member's .variables - spec D4); without the loader,
// the env as it stands.
function setting(suffix: string, env: NodeJS.ProcessEnv = process.env, root: string = projectRoot(undefined, env)): string | undefined {
  if (!loader) return envOf(env, suffix);
  return envOf(loader.variablesOf(root, { env }).values, suffix);
}
export const levelOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): number => wholeIn(value, 60, 100, null) ?? wholeIn(setting('SCORING_LEVEL', env, root), 60, 100, 80);
const roundsOf = (value: unknown, env: NodeJS.ProcessEnv = process.env, root?: string): number => wholeIn(value, 1, 10, null) ?? wholeIn(setting('SCORING_ROUNDS', env, root), 1, 10, 3);

// The rubric's first fenced json block: { output, checks: { <id>: { points, na } } }, the points summing to 100 (within
// a double's rounding, so twelve checks of 8.34 and 8.33 pass).
export function parseRubric(text: unknown): Rubric {
  const m = /```json[^\n]*\n([\s\S]*?)\n```/.exec(String(text));
  if (!m) throw new Error('no fenced json block');
  const data: { output?: unknown; checks?: Record<string, { points?: unknown; na?: unknown } | null> } | null = JSON.parse(m[1] ?? '');
  if (!data || typeof data.checks !== 'object' || data.checks === null || !Object.keys(data.checks).length) throw new Error('no checks');
  const checks: Record<string, RubricCheck> = {};
  let sum = 0;
  for (const [id, c] of Object.entries(data.checks)) {
    if (!c || typeof c.points !== 'number' || !(c.points > 0)) throw new Error(`check ${id} has no points`);
    checks[id] = { points: c.points, na: typeof c.na === 'string' && c.na.trim() ? c.na : null };
    sum += c.points;
  }
  if (Math.abs(sum - 100) >= 1e-9) throw new Error(`the points sum to ${sum}, not 100`);
  return { output: data.output, checks };
}

export const sealOf = (body: unknown): string => crypto.createHash('sha256').update(String(body), 'utf8').digest('hex');

// Line 1 is the seal or the self line; the body is everything after line 1's newline, the bytes the seal covers.
function readScoreFile(text: unknown): { seal: string | null; self: string | null; body: string } {
  const s = String(text);
  const nl = s.indexOf('\n');
  const first = (nl < 0 ? s : s.slice(0, nl)).replace(/\r$/, '');
  const seal = /^seal: sha256 ([0-9a-f]{64})$/.exec(first);
  const self = /^self: (.*\S.*)$/.exec(first);
  return { seal: seal?.[1] ?? null, self: self?.[1]?.trim() ?? null, body: nl < 0 ? '' : s.slice(nl + 1) };
}

// The lines of the `## <name>` section, up to the next heading of level one or two; null when there is none.
function section(body: string, name: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const head = new RegExp(`^##\\s+${name}\\b`, 'i');
  const start = lines.findIndex((l) => head.test(l.trim()));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  return lines.slice(start + 1, end < 0 ? lines.length : end);
}

// The `## Checks` rows: the id (cell 1), the result (cell 2) and the evidence - the rest re-joined with `|`, the
// trailing pipe dropped - so a quote holding a pipe stays one cell.
function readRows(lines: string[] | null): CheckRow[] {
  const rows: CheckRow[] = [];
  for (const raw of lines || []) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.slice(1).replace(/\|$/, '').split('|');
    if (cells.length < 2 || cells.every((c) => /^\s*:?-+:?\s*$/.test(c))) continue;
    const [firstCell = '', secondCell = ''] = cells;
    const id = firstCell.replace(/[*`]/g, '').trim();
    if (/^id$/i.test(id)) continue;
    rows.push({ id, result: secondCell.replace(/[*`]/g, '').trim().toLowerCase(), evidence: cells.slice(2).join('|').trim() });
  }
  return rows;
}

const FIELDS = ['Failure', 'Trigger', 'Cost', 'Evidence', 'Fix'];
// An item opens on its tag after a bullet, a number or a heading mark, bold or not - `- **[BLOCKER]** B1`, `1. [BLOCKER]`,
// `### [BLOCKER] B1` (final review 1: each of those once read as no finding, and the draft passed at 100).
const ITEM_RE = /^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+(?:\*\*|__)?\[(BLOCKER|MATERIAL|MINOR)\](?:\*\*|__)?\s*(.*)$/i;
// A line that reads as a BLOCKER or MATERIAL finding no item took: the word leading the line, or its tag outside an item.
const LEAD_RE = /^\s*(?:[-*+]|\d+[.)]|#{1,6})?\s*(?:\*\*|__)?\s*(?:BLOCKER|MATERIAL)\b/;
const TAG_RE = /\[(?:BLOCKER|MATERIAL)\]/i;
// A label in any case, bold or not, followed by `:` - `Failure mode` read as Failure (R33).
const LABEL_RE = /(?<![A-Za-z])\*{0,2}(failure(?:\s+mode)?|trigger|cost|evidence|fix)\*{0,2}\s*:/gi;
const NEEDS_RE = /\[needs:\s*([^\]]*?)\s*\]/gi;
const fieldOf = (label: string): string => (/^failure/i.test(label) ? 'Failure' : label.charAt(0).toUpperCase() + label.slice(1).toLowerCase());

// The `## Findings` items: one runs from its `- [<SEVERITY>]` line to the next item or heading, so sub-bullets count.
// `stray` holds the lines that read as a BLOCKER or MATERIAL no item took, so the grade can refuse them (exit 2).
function readFindings(lines: string[]): { stray: string[]; items: Finding[] } {
  const items: { severity: string; head: string; text: string }[] = [];
  const stray: string[] = [];
  let current: { severity: string; head: string; text: string } | null = null;
  for (const line of lines) {
    const m = ITEM_RE.exec(line);
    if (m) { current = { severity: (m[1] ?? '').toUpperCase(), head: m[2] ?? '', text: m[2] ?? '' }; items.push(current); continue; }
    if (LEAD_RE.test(line) || (!current && TAG_RE.test(line))) stray.push(line.trim());
    if (/^#{1,6}\s/.test(line)) { current = null; continue; }
    if (current) current.text += `\n${line}`;
  }
  return { stray, items: items.map((item, i) => {
    const labels = [...item.text.matchAll(LABEL_RE)];
    const have = new Set(labels.map((l) => fieldOf(l[1] ?? '')));
    const idm = /^\**([A-Za-z]{1,3}\d+)\**[.:)]?\s*/.exec(item.head);
    const rest = idm ? item.head.slice(idm[0].length) : item.head;
    const cut = rest.search(LABEL_RE);
    const fix = labels.filter((l) => fieldOf(l[1] ?? '') === 'Fix').pop();
    return {
      id: idm?.[1] ?? `${item.severity.charAt(0)}${i + 1}`,
      severity: item.severity,
      title: (cut < 0 ? rest : rest.slice(0, cut)).replace(/\*\*/g, '').replace(/[\s.:;,-]+$/, '').trim(),
      missing: FIELDS.filter((f) => !have.has(f)),
      needs: fix ? [...item.text.slice(fix.index).matchAll(NEEDS_RE)].map((n) => n[1]).filter((n): n is string => Boolean(n)) : [],
      closable: fix ? /\[closable\]/i.test(item.text.slice(fix.index)) : false,
    };
  }) };
}

export function grade({ scoreText, rubric, level = 80, self = false }: GradeInput): GradeResult {
  const bad = (exit: 2 | 3, why: string): BadGrade => ({ exit, why, total: null, verdict: null, blockers: 0, open: [], fixable: [], flipped: [], ceiling: null, needs: [], discarded: [], findings: [] });
  const file = readScoreFile(scoreText);
  if (self) {
    if (file.self === null) return bad(3, '--self needs a score file whose first line is `self: <reason>`');
  } else if (file.self !== null) return bad(3, 'a self grade - grade it with --self');
  else if (file.seal === null) return bad(3, 'no seal line - the grade did not come through the seat\'s hand-back');
  else if (sealOf(file.body) !== file.seal) return bad(3, 'the seal does not match the body - the score file was edited after the seat returned it');

  const ids = Object.keys(rubric.checks);
  const rows = new Map<string, CheckRow>();
  for (const r of readRows(section(file.body, 'Checks'))) {
    if (!Object.hasOwn(rubric.checks, r.id)) return bad(2, `unknown check id ${r.id}`);
    if (rows.has(r.id)) return bad(2, `two rows for ${r.id}`);
    rows.set(r.id, r);
  }
  const absent = ids.filter((id) => !rows.has(id));
  if (absent.length) return bad(2, `no row for ${absent.join(', ')}`);
  const findingLines = section(file.body, 'Findings');
  if (findingLines === null) return bad(2, 'no ## Findings section');

  let met = 0;
  let closable = 0;
  const flipped: string[] = [];
  const rowNeeds: string[] = [];
  for (const id of ids) {
    const { result, evidence } = present(rows.get(id));
    const check = present(rubric.checks[id]);
    let ok = false;
    if (result === 'yes') { if (/[\p{L}\p{N}]/u.test(evidence)) ok = true; else flipped.push(id); }
    else if (result === 'n/a' || result === 'na') { if (check.na) ok = true; else flipped.push(id); }
    if (ok) { met += check.points; continue; }
    if (/\[closable\]/i.test(evidence)) closable += check.points;
    for (const n of evidence.matchAll(NEEDS_RE)) if (n[1]) rowNeeds.push(n[1]);
  }

  const { items: findings, stray } = readFindings(findingLines);
  if (stray.length) return bad(2, `a severity no finding item carries - write it as \`- [<SEVERITY>] <id> <title>. Failure: ...\`: ${stray[0]?.slice(0, 80)}`);
  const kept = findings.filter((f) => !f.missing.length);
  const blockers = kept.filter((f) => f.severity === 'BLOCKER');
  let total = Math.round(met);
  let ceiling = Math.round(met + closable);
  if (blockers.length) total = Math.min(total, BLOCKER_CAP);
  if (blockers.some((f) => f.needs.length)) ceiling = Math.min(ceiling, BLOCKER_CAP);
  // The user's pick of 2026-12-09: a SELF grade never passes. Its total stops at level - 1, so the verdict is always fail
  // and the draft waits for the user's approval or an independent grade. The ceiling stays as computed, so a low SELF
  // grade with room keeps its fix offer; only a held one (its uncapped total reached the level) has nothing to climb.
  const selfHeld = self && total >= level && !blockers.length;
  if (self) total = Math.min(total, level - 1);
  if (selfHeld) ceiling = Math.min(ceiling, level - 1);
  const verdict = total >= level && !blockers.length ? 'pass' : 'fail';
  return {
    exit: verdict === 'pass' ? 0 : 1,
    total,
    verdict,
    blockers: blockers.length,
    blocked: blockers.map((f) => f.title),
    open: kept.filter((f) => f.severity === 'MATERIAL').map((f) => f.title),
    // the MATERIALs whose Fix the author can close from what the seat had - what the fix-on-pass offer names
    fixable: kept.filter((f) => f.severity === 'MATERIAL' && f.closable).map((f) => f.title),
    flipped,
    ceiling,
    selfHeld,
    needs: [...new Set([...rowNeeds, ...kept.flatMap((f) => f.needs)])],
    discarded: findings.filter((f) => f.missing.length).map(({ id, severity, missing }) => ({ id, severity, missing })),
    // PF1 D2: every finding the score file lists, in file order, with its disposition - discarded (a field missing),
    // needs-human (only the user's answer closes it), closable, else open; `needs` only under needs-human
    findings: findings.map((f) => {
      const disposition = f.missing.length ? 'discarded' : f.needs.length ? 'needs-human' : f.closable ? 'closable' : 'open';
      return { severity: f.severity, title: f.title, disposition, needs: disposition === 'needs-human' ? f.needs : [] };
    }),
  };
}

const listed = (items: string[], sep: string): string => (items.length ? items.join(sep) : 'none');
const gradeLines = (r: GradeResult): string[] => [
  `total: ${r.total}`,
  `verdict: ${r.verdict}`,
  `blockers: ${r.blockers}`,
  `open: ${listed(r.open, '; ')}`,
  `flipped: ${listed(r.flipped, ', ')}`,
  `ceiling: ${r.ceiling}`,
  `needs: ${listed(r.needs, '; ')}`,
  `discarded: ${listed(r.discarded.map((d) => `${d.id} ${d.severity} (no ${d.missing.join(', ')})`), '; ')}`,
];

// The rubric of --rubric, else of the --output row beside this script.
function rubricFrom(args: { rubric?: string | undefined; output?: string | null | undefined }): Rubric {
  let file = args.rubric;
  if (!file) {
    const output = args.output || '';
    if (!hasOwnKey(OUTPUTS, output)) fail(2, `unknown output '${args.output || ''}' - one of ${Object.keys(OUTPUTS).join(', ')}`);
    file = path.join(import.meta.dirname, '..', 'references', OUTPUTS[output].rubric);
  }
  try { return parseRubric(fs.readFileSync(file, 'utf8')); } catch (e) { return fail(2, `rubric ${file}: ${messageOf(e)}`); }
}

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

// A session id as a folder name - hook-prelude.mts's safeSession, copied (R31): a separator, a space or any other
// character outside [\w.-] becomes `_`, and a whole `.` or `..` is `_`, so no id names a path outside scoring/.
function safeSession(id: unknown): string {
  const s = String(id === undefined || id === null ? '' : id).replace(/[^\w.-]/g, '_');
  return /^\.*$/.test(s) ? '_' : s;
}
// --session, else CLAUDE_CODE_SESSION_ID when the flag is empty or a literal the harness left unsubstituted (R29).
function sessionOf(flag: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const s = String(flag || '').trim();
  if (s && !s.includes('${')) return s;
  return env.CLAUDE_CODE_SESSION_ID || null;
}
const hex = () => crypto.randomBytes(4).toString('hex');
const slash = (p: string): string => p.split(path.sep).join('/');

// The slug folder, the project root it sits under and its files; only `start` turns --session self into a new self-<hex>.
function slugContext(args: Args, env: NodeJS.ProcessEnv = process.env, allocate = false): SlugContext {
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
function readLog(file: string): RoundsLog {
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
// A grade's draft: its own id, or for a regrade or a retry the draft of the grade it names.
function draftOf(log: RoundsLog, id: string, seen: Set<string> = new Set()): string {
  const g = log.grades.find((x) => x.id === id);
  if (!g || !g.of || seen.has(id)) return id;
  seen.add(id);
  return draftOf(log, g.of, seen);
}
const newestAttempt = (log: RoundsLog): number => (log.grades.length ? Math.max(...log.grades.map((g) => g.attempt)) : 1);
const unique = <T,>(items: T[]): T[] => [...new Set(items)];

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

function runStart(args: Args): number {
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
  // ALFRED_CODE_SCORING_ROUNDS, else 3 (inline-plan runs once), plus the attempt's bought runs. A retry of an incomplete
  // grade is next's own order, and so is a revision next owes - the newest line a `bought`, or the fix-on-pass
  // revision not yet graded - so those start past it.
  const owed = log && (new RegExp(`^bought ${ID_RE}$`).test(log.newest) || (log.fixing && log.grades.length === log.fixing.at));
  if (log && !args['retry-of'] && !owed) {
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

// The rounds of one attempt, in round order. A round is named by its first grade's id; a grade that fails `grade` with
// exit 2 or 3, or has no score file, is skipped (R9); the round's value is the rounded mean of its valid grades. A round that
// holds an independent grade is judged by the independent grades alone: a SELF grade never passes (the user, 2026-12-09), so
// beside one it adds nothing to the value, the ceiling or the findings.
function roundsIn(ctx: SlugContext, log: RoundsLog, attempt: number, rubric: Rubric, level: number): Round[] {
  const byRound = new Map<number, GradeLine[]>();
  for (const g of log.grades.filter((x) => x.attempt === attempt)) {
    let sameRound = byRound.get(g.round);
    if (!sameRound) { sameRound = []; byRound.set(g.round, sameRound); }
    sameRound.push(g);
  }
  const mean = (xs: number[]): number => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  return [...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, grades]) => {
    const valid: OkGrade[] = [];
    const independent: OkGrade[] = [];
    let self = false;
    // the grade files the round's value comes from: the first independent one, else the first SELF one (it sets the history time)
    let firstIndependent: string | null = null;
    let firstValid: string | null = null;
    for (const g of grades) {
      let text: string;
      try { text = fs.readFileSync(path.join(ctx.folder, `${g.id}.score.md`), 'utf8'); } catch { continue; }
      const isSelf = /^self:/.test(text);
      const r = grade({ scoreText: text, rubric, level, self: isSelf });
      if (failed(r)) continue;
      valid.push(r);
      if (!isSelf) { independent.push(r); firstIndependent = firstIndependent || g.id; }
      firstValid = firstValid || g.id;
      self = self || isSelf;
    }
    // the grades that decide the round: the independent ones when there are any, else the SELF grades alone
    const counted = independent.length ? independent : valid;
    if (independent.length) self = false;
    const first = present(grades[0]);
    // the round's findings, unique by title: the first valid grade's copy, then later grades' new titles (PF1 D2)
    const titles = new Set<string>();
    const findings = counted.flatMap((r) => r.findings).filter((f) => !titles.has(f.title) && titles.add(f.title));
    return {
      round, id: first.id, attempt, firstCounted: firstIndependent || firstValid, findings, grades, valid, self,
      draft: path.join(ctx.folder, `${draftOf(log, first.id)}.draft.md`),
      value: counted.length ? mean(counted.map((r) => r.total)) : null,
      ceiling: counted.length ? mean(counted.map((r) => r.ceiling)) : null,
      needs: unique(counted.flatMap((r) => r.needs)),
      blocker: counted.some((r) => r.blockers > 0),
      blocked: unique(counted.flatMap((r) => r.blocked)),
      open: unique(counted.flatMap((r) => r.open)),
      fixable: unique(counted.flatMap((r) => r.fixable)),
      discarded: unique(counted.flatMap((r) => r.discarded.map((d) => `${d.id} ${d.severity} (no ${d.missing.join(', ')})`))),
      selfHeld: counted.some((r) => r.selfHeld),
    };
  });
}
// The best of the rounds by value, a tie taking the later round.
const bestOf = (rounds: GradedRound[]): GradedRound | null => rounds.reduce<GradedRound | null>((best, r) => (best === null || r.value >= best.value ? r : best), null);
// A round with at least one valid grade, so its value and ceiling are numbers.
const hasGrade = (r: Round | null): r is GradedRound => r !== null && r.valid.length > 0;
// A grade the seal or the rubric refused (exit 2 or 3), never scored.
const failed = (r: GradeResult): r is BadGrade => r.exit > 1;

// scoring.json (PF1 D11): the plan folder's score file, docs/plan-folder-contract.md's shape, keys in its order. `prev`
// is the file on disk or null; `rounds` this run's graded rounds. Entries of earlier runs stay first and untouched; this
// run's keep the round number they already had, a new one takes one past the highest so far. `released` and `final` are
// the round ids rounds.log marks; with neither the run is in flight and the earlier release waits in releasedBefore.
export function scoringDoc({ prev, output, rounds, released, accepted, final, at }: { prev: ScoringDoc | null; output: string | null; rounds: ScoringRound[]; released: string | null; accepted: boolean; final: string | null; at: string }): ScoringDoc {
  const old = prev ? prev.rounds : [];
  const ids = new Set(rounds.map((r) => r.id));
  const before = new Map<string, ScoringEntry>(old.map((e): [string, ScoringEntry] => [e.id, e]));
  let top = old.reduce((n, e) => Math.max(n, e.round), 0);
  const fresh = rounds.map((r) => {
    const was = before.get(r.id);
    const severities = { BLOCKER: 0, MATERIAL: 0, MINOR: 0 };
    for (const f of r.findings) if (f.disposition !== 'discarded' && hasOwnKey(severities, f.severity)) severities[f.severity] += 1;
    return {
      round: was ? was.round : (top += 1), at: r.at || (was && was.at) || at, total: r.value, severities, id: r.id,
      attempt: r.attempt, self: r.self, accepted: !!(accepted && released === r.id), rubric: r.rubric, level: r.level, findings: r.findings,
    };
  });
  const all = [...old.filter((e) => !ids.has(e.id)), ...fresh];
  const earlier = !prev ? null : prev.status === 'grading' ? prev.releasedBefore : prev.released;
  const statusOf = (entry: ScoringEntry | undefined): string => (entry && entry.accepted ? 'accepted' : 'released');
  let head: { released: number | null; releasedBefore: number | null; status: string };
  if (released) {
    const entry = all.find((e) => e.id === released);
    head = { released: entry ? entry.round : null, releasedBefore: null, status: statusOf(entry) };
  } else if (final) {
    head = { released: earlier, releasedBefore: null, status: earlier === null ? 'withheld' : statusOf(all.find((e) => e.round === earlier)) };
  } else {
    head = { released: null, releasedBefore: earlier, status: 'grading' };
  }
  return { schema: 1, scale: 100, released: head.released, rounds: all, output, releasedBefore: head.releasedBefore, status: head.status };
}

const rubricNameOf = (args: { rubric?: string | undefined }, output: string | null | undefined): string => {
  if (args.rubric) return path.basename(args.rubric);
  const key = output || '';
  return hasOwnKey(OUTPUTS, key) ? OUTPUTS[key].rubric : '';
};
const PLAN_DIR_RE = /[\\/]plans[\\/]([^\\/]+)[\\/]\1\.md$/;
const notWritten = (why: string): string => `!! scoring.json not written: ${why}`;
// The plan-status engine beside the layout.mts the loader found: the same two folders, plan-status.js for layout.mts.
function planEngine(): PlanEngine | null {
  const file = [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.claude', 'hooks')]
    .map((d) => path.join(d, 'plan-status.js')).find((f) => fs.existsSync(f));
  return file ? require(file) : null;
}
const isScoreFile = (doc: unknown): doc is ScoringDoc => {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  const candidate: { schema?: unknown; scale?: unknown; rounds?: unknown } = doc;
  return candidate.schema === 1 && candidate.scale === 100
    && Array.isArray(candidate.rounds) && candidate.rounds.every((e: { round?: unknown; id?: unknown } | null) => e && Number.isInteger(e.round) && typeof e.id === 'string');
};

// Writes scoring.json into the plan folder of a designer-plan run (PF1 D11) and returns the `!!` line, or null when
// nothing is to be written. `was` is the log as the call began, `log` after its own appends; a run closed before this
// call is never written again, and a first grading writes nothing until its release makes the folder.
function writeScoring(ctx: SlugContext, was: RoundsLog, log: RoundsLog, { rubric, rubricError, level, rubricName }: { rubric: Rubric | null; rubricError?: string | null; level: number; rubricName: string }): string | null {
  if (log.output !== 'designer-plan' || !log.target) return null;
  const target = path.resolve(ctx.root, log.target.replace(/\\/g, '/'));
  if (!loader || typeof loader.planOf !== 'function') return PLAN_DIR_RE.test(target) ? notWritten('the plan-status engine was not found') : null;
  const plan = loader.planOf(target);
  if (!plan || plan.shape !== 'folder' || path.resolve(plan.md) !== target) return null;
  if (was.released || was.final) return null;
  if (!log.released && !isDir(plan.dir)) return null;
  if (isFile(path.join(path.dirname(plan.dir), `${plan.id}.md`))) return notWritten(`a flat ${plan.id}.md holds this id`);
  let loaded: PlanEngine | null;
  try { loaded = planEngine(); } catch { loaded = null; }
  if (!loaded || typeof loaded.writeWhole !== 'function' || typeof loaded.stamp !== 'function') return notWritten('the plan-status engine was not found');
  const engine = loaded;
  if (rubricError) return notWritten(rubricError);
  const file = path.join(plan.dir, 'scoring.json');
  try {
    let prev: ScoringDoc | null | undefined = null;
    if (fs.existsSync(file)) {
      try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { prev = undefined; }
      if (!isScoreFile(prev)) return notWritten('the file on disk is not a schema 1 score file');
    }
    fs.mkdirSync(plan.dir, { recursive: true });
    const attempts = unique(log.grades.map((g) => g.attempt)).sort((a, b) => a - b);
    const rounds = attempts.flatMap((attempt) => roundsIn(ctx, log, attempt, present(rubric), level)).filter((r) => r.valid.length).map((r) => {
      let at: string | null = null;
      try { at = engine.stamp(new Date(fs.statSync(path.join(ctx.folder, `${r.firstCounted}.score.md`)).mtimeMs)); } catch { /* the entry's earlier time, else the write's */ }
      return { id: r.id, attempt: r.attempt, self: r.self, value: r.value, findings: r.findings, at, rubric: rubricName, level };
    });
    const doc = scoringDoc({ prev, output: log.output, rounds, released: log.released, accepted: log.accepted, final: log.final, at: engine.stamp(new Date()) });
    engine.writeWhole(file, `${JSON.stringify(doc, null, 2)}\n`);
    return null;
  } catch (e) {
    return notWritten(errorText(e));
  }
}

function runNext(args: Args): number {
  const ctx = slugContext(args);
  if (!isFile(ctx.logFile)) fail(2, `no rounds.log for slug ${ctx.slug} - run start first`);
  const log = readLog(ctx.logFile);
  const outputName = log.output || '';
  if (!hasOwnKey(OUTPUTS, outputName)) fail(2, `rounds.log names no known output (${log.output || 'none'})`);
  if (!log.grades.length) fail(2, `slug ${ctx.slug} has no grade line yet - run start first`);
  const rubric = rubricFrom({ rubric: args.rubric, output: log.output });
  const level = levelOf(args.level, process.env, ctx.root);
  const cap0 = OUTPUTS[outputName].runs === 1 ? 1 : roundsOf(args.rounds, process.env, ctx.root);
  const runs = log.grades.length;
  const attemptOf = (id: string): number => (log.grades.find((g) => g.id === id) || { attempt: newestAttempt(log) }).attempt;
  const roundNamed = (id: string): Round | null => roundsIn(ctx, log, attemptOf(id), rubric, level).find((r) => r.id === id) || null;
  const scored = (r: Round, mark?: string): string => `Scored: ${r.value}/100 (level ${level}) - ${mark ? `${mark} - ` : ''}${runs} run(s) - ${r.self ? 'SELF' : 'independent'} - ${log.output}`;
  const openLine = (r: Round): string[] => (r.open.length ? [`Open: ${r.open.join('; ')}`] : []);
  const released = (r: Round): string[] => [scored(r, log.accepted ? 'accepted below the level' : ''), ...openLine(r)];
  // After a `fixing` mark (the user's ruling, 2026-10-25): the revision goes out only when it passes with fewer MATERIAL
  // findings than the draft it revised, else that draft does - so a fix never ships a worse output. Null until the
  // revision has a grade line; `incomplete` while none of its grades is valid.
  const fixOutcome = (fixing: { id: string; at: number }): FixOutcome | null => {
    const orig = roundNamed(fixing.id);
    const first = log.grades[fixing.at];
    if (!orig || !first) return null;
    const rev = present(roundsIn(ctx, log, first.attempt, rubric, level).find((r) => r.grades.some((g) => g.id === first.id)));
    if (!hasGrade(rev)) return { incomplete: rev.id };
    const why = rev.blocker ? 'the revision carries a BLOCKER'
      : rev.value < level ? `the revision scored ${rev.value}, under the level`
        : rev.open.length >= orig.open.length ? `the revision left ${rev.open.length} of ${orig.open.length} MATERIAL open` : null;
    const r = why ? orig : rev;
    return { round: r, line: `Fix: ${why ? `not kept - ${why}` : `kept - ${rev.open.length} of ${orig.open.length} MATERIAL left`} - release the draft at ${r.draft}` };
  };
  // A ceiling above the score with no decision capping it says why the loop stopped - the run cap (sc-7), a stall, a ceiling
  // under the level or too few points closable - never 'nothing closable left' (E-batch minor: a stall said it).
  const withheld = (r: GradedRound, stopped = ''): string[] => [
    `Ceiling: ${r.ceiling}/100 (level ${level}) - ${r.selfHeld ? [SELF_HELD, ...r.needs].join('; ') : r.needs.length ? r.needs.join('; ') : stopped && r.ceiling > r.value ? stopped : 'nothing closable left'}`,
    `Findings: ${r.blocked.length} BLOCKER, ${r.open.length} MATERIAL`,
    `Scored: ${r.value}/100 (level ${level}) - NOT PASSED after ${runs} run(s) - withheld at ${r.draft}`,
  ];
  const out: string[] = [];
  let named: Round | null = null;
  if (log.final) {
    named = roundNamed(log.final);
    out.push(`final ${log.final}`, ...(hasGrade(named) ? withheld(named) : []));
  } else if (log.released) {
    named = roundNamed(log.released);
    out.push(`release ${log.released}`, ...(hasGrade(named) ? released(named) : []));
    const fix = log.fixing && fixOutcome(log.fixing);
    if (fix && fix.line) out.push(fix.line);
  } else if (log.fixing) {
    const fix = fixOutcome(log.fixing);
    if (!fix) {
      named = roundNamed(log.fixing.id);
      out.push(`fix ${log.fixing.id}`, `Fixable: ${named ? named.fixable.join('; ') : 'none'}`);
    } else if (fix.incomplete !== undefined) {
      out.push(`incomplete ${fix.incomplete}`);
    } else {
      named = fix.round;
      fs.appendFileSync(ctx.logFile, `released ${fix.round.id}\n`);
      out.push(`release ${fix.round.id}`, ...released(fix.round), fix.line);
    }
  } else {
    const attempt = newestAttempt(log);
    const rounds = roundsIn(ctx, log, attempt, rubric, level);
    const graded = rounds.filter(hasGrade);
    const passing = bestOf(graded.filter((r) => r.value >= level && !r.blocker));
    const last = present(rounds[rounds.length - 1]);
    // A revision starts from the best graded draft, not a lower last one (the user, 2026-10-27: a revision can score lower).
    const top = bestOf(graded);
    const from = () => (top && top.id !== last.id ? [`From: ${top.draft} - round ${top.round}, the best so far; its findings: ${path.join(ctx.folder, `${top.id}.score.md`)}`] : []);
    const ids = new Set(log.grades.filter((g) => g.attempt === attempt).map((g) => g.id));
    const bought = log.bought.filter((id) => ids.has(id)).length;
    const used = ids.size;
    const cap = cap0 + bought;
    // The fix-on-pass offer (the user's three zones, 2026-10-25): a pass inside the noise band holding a MATERIAL whose Fix
    // is [closable] is offered one more revision - recommended while a run is left, the release otherwise; 95 and over at
    // the defaults, or nothing closable, releases at once. inline-plan runs once and is never offered.
    const offer = passing && OUTPUTS[outputName].runs !== 1 && passing.value < level + NOISE_BAND && passing.fixable.length > 0;
    const choice = used < cap ? 'fix' : 'release';
    if (offer && !args.auto) {
      named = passing;
      if (!log.offered.includes(passing.id)) fs.appendFileSync(ctx.logFile, `asked ${passing.id} offer-fix\n`);
      out.push(`offer-fix ${passing.id} recommend ${choice}`, `Fixable: ${passing.fixable.join('; ')}`, scored(passing, 'fix offered'), ...openLine(passing));
    } else if (offer && choice === 'fix') {
      // under --auto the script takes its own recommendation and puts no ask
      named = passing;
      fs.appendFileSync(ctx.logFile, `${log.offered.includes(passing.id) ? '' : `asked ${passing.id} offer-fix\n`}fixing ${passing.id}\n`);
      out.push(`fix ${passing.id}`, `Fixable: ${passing.fixable.join('; ')}`);
    } else if (passing) {
      named = passing;
      fs.appendFileSync(ctx.logFile, `released ${passing.id}\n`);
      out.push(`release ${passing.id}`, ...released(passing));
    } else if (!hasGrade(last)) {
      out.push(`incomplete ${last.id}`);
    } else if (new RegExp(`^bought ${ID_RE}$`).test(log.newest)) {
      named = last;
      out.push('revise', ...from());
    } else {
      named = last;
      const before = graded.filter((r) => r.round < last.round).pop();
      const gained = !before || last.value - before.value >= STALL;
      if (used < cap && gained && last.ceiling >= level && last.ceiling >= last.value + STALL) {
        out.push('revise', ...from());
      } else {
        const best = present(bestOf(graded));
        named = best;
        const action = attempt === 1 ? 'ask-continue' : 'withhold-final';
        // the recommendation is the script's, never the model's (R19)
        let choice: string;
        // under --auto no user answers, so a SELF draft is kept for the user: the accept would release it with no approval
        const hold = best.self && !!args.auto;
        if (action === 'withhold-final') choice = best.blocker || hold ? 'keep' : 'accept';
        else if (best.needs.length && !best.selfHeld && !args.auto) choice = 'answer';
        else if (!best.blocker) choice = hold ? 'keep' : 'accept';
        else choice = bought ? 'keep' : 'revise';
        const mark = `asked ${best.id} ${action}`;
        if (log.newest !== mark) fs.appendFileSync(ctx.logFile, `${mark}\n`);
        const stopped = used >= cap ? 'the run cap is reached' : !gained ? `the last revision rose by under ${STALL}`
          : last.ceiling < level ? 'the ceiling is under the level' : `under ${STALL} points closable`;
        out.push(`${action} ${best.id} recommend ${choice}`, ...withheld(best, stopped));
      }
    }
  }
  if (named && named.discarded.length) out.push(`Discarded: ${named.discarded.join('; ')}`);
  const scoringLine = writeScoring(ctx, log, readLog(ctx.logFile), { rubric, level, rubricName: rubricNameOf(args, log.output) });
  if (scoringLine) out.push(scoringLine);
  process.stdout.write(`${out.join('\n')}\n`);
  return 0;
}

// The user's answer to the newest `asked` line (R28): accept releases below the level, marked; revise buys one run;
// keep is final; answer writes nothing and leaves attempt 2 to `start` once answers.md exists. A fix-on-pass offer takes
// fix (the revision is owed, past the cap too) or release (the graded draft goes out).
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
