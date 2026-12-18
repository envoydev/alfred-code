// scorecard-rounds.mts - the rounds of an attempt read from their score files, the best of them, and the scoring.json a designer-plan run writes into its plan folder.
import fs from 'node:fs';
import path from 'node:path';
import type { GradedRound, GradeLine, OkGrade, PlanEngine, Round, RoundsLog, Rubric, ScoringDoc, ScoringEntry, ScoringRound, SlugContext } from './scorecard-types.mts';
import { MIN_BEST, OUTPUTS, PLAN_DIR_RE } from './scorecard-constants.mts';
import { errorText, hasOwnKey, present, unique } from './scorecard-values.mts';
import { failed, grade } from './scorecard-grade.mts';
import { isDir, isFile, loader, planEngine } from './scorecard-effects.mts';

// A grade's draft: its own id, or for a regrade or a retry the draft of the grade it names.
export function draftOf(log: RoundsLog, id: string, seen: Set<string> = new Set()): string {
  const g = log.grades.find((x) => x.id === id);
  if (!g || !g.of || seen.has(id)) return id;
  seen.add(id);
  return draftOf(log, g.of, seen);
}
export const newestAttempt = (log: RoundsLog): number => (log.grades.length ? Math.max(...log.grades.map((g) => g.attempt)) : 1);

// The rounds of one attempt, in round order. A round is named by its first grade's id; a grade that fails `grade` with
// exit 2 or 3, or has no score file, is skipped (R9); the round's value is the rounded mean of its valid grades. A round that
// holds an independent grade is judged by the independent grades alone: a SELF grade never passes (the user, 2026-12-09), so
// beside one it adds nothing to the value, the ceiling or the findings.
export function roundsIn(ctx: SlugContext, log: RoundsLog, attempt: number, rubric: Rubric, level: number): Round[] {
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
export const bestOf = (rounds: GradedRound[]): GradedRound | null => rounds.reduce<GradedRound | null>((best, r) => (best === null || r.value >= best.value ? r : best), null);
// A round with at least one valid grade, so its value and ceiling are numbers.
export const hasGrade = (r: Round | null): r is GradedRound => r !== null && r.valid.length > 0;

// The `Fix before release:` line (R1, R4): the findings of a round with the given severities, as '<severity> <title>', joined
// by '; ' (BLOCKERs first, then MATERIALs, then MINORs, each in file order) - none when the round has none, so no line is printed.
export function fixBeforeRelease(r: Round, severities: string[]): string[] {
  const items = severities.flatMap((severity) => r.findings.filter((f) => f.disposition !== 'discarded' && f.severity === severity).map((f) => `${f.severity} ${f.title}`));
  return items.length ? [`Fix before release: ${items.join('; ')}`] : [];
}
// `level` mode's stall (R3, W5.1): the length of the trailing run of graded rounds that made no progress. The first graded
// round is progress. A later one is progress when it holds fewer open MATERIALs or fewer BLOCKERs than the fewest any earlier
// round held, or - only while the best value before it is under the level - beats that best by MIN_BEST or more. Once the best
// value reaches the level, a higher score alone is no progress (the user, 2026-12-17). A round with no BLOCKER and no MATERIAL
// open, under the level, whose ceiling is under the level too cannot get better, so it never counts as progress.
export function flatRun(graded: GradedRound[], level: number): number {
  let run = 0;
  graded.forEach((r, i) => {
    const before = graded.slice(0, i);
    const unreachable = !r.blocker && r.open.length === 0 && r.value < level && r.ceiling < level;
    const best = Math.max(...before.map((e) => e.value));
    const progress = !unreachable && (i === 0
      || (best < level && r.value - best >= MIN_BEST)
      || r.open.length < Math.min(...before.map((e) => e.open.length))
      || r.blocked.length < Math.min(...before.map((e) => e.blocked.length)));
    run = progress ? 0 : run + 1;
  });
  return run;
}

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

export const rubricNameOf = (args: { rubric?: string | undefined }, output: string | null | undefined): string => {
  if (args.rubric) return path.basename(args.rubric);
  const key = output || '';
  return hasOwnKey(OUTPUTS, key) ? OUTPUTS[key].rubric : '';
};
const notWritten = (why: string): string => `!! scoring.json not written: ${why}`;
const isScoreFile = (doc: unknown): doc is ScoringDoc => {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  const candidate: { schema?: unknown; scale?: unknown; rounds?: unknown } = doc;
  return candidate.schema === 1 && candidate.scale === 100
    && Array.isArray(candidate.rounds) && candidate.rounds.every((e: { round?: unknown; id?: unknown } | null) => e && Number.isInteger(e.round) && typeof e.id === 'string');
};

// Writes scoring.json into the plan folder of a designer-plan run (PF1 D11) and returns the `!!` line, or null when
// nothing is to be written. `was` is the log as the call began, `log` after its own appends; a run closed before this
// call is never written again, and a first grading writes nothing until its release makes the folder.
export function writeScoring(ctx: SlugContext, was: RoundsLog, log: RoundsLog, { rubric, rubricError, level, rubricName }: { rubric: Rubric | null; rubricError?: string | null; level: number; rubricName: string }): string | null {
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
