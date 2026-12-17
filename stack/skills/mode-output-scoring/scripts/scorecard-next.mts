// scorecard-next.mts - the `next` mode: it reads rounds.log and prints the one move to make.
import fs from 'node:fs';
import path from 'node:path';
import type { Args, FixOutcome, GradedRound, Round } from './scorecard-types.mts';
import { ID_RE, MIN_RISE, OUTPUTS, SELF_HELD } from './scorecard-constants.mts';
import { fail, hasOwnKey, present, spendOf } from './scorecard-values.mts';
import { endOf, floorOf, isFile, levelOf, readLog, roundsOf, rubricFrom, slugContext, stallOf } from './scorecard-effects.mts';
import { bestOf, fixBeforeRelease, flatRun, hasGrade, newestAttempt, roundsIn, rubricNameOf, writeScoring } from './scorecard-rounds.mts';

export function runNext(args: Args): number {
  const ctx = slugContext(args);
  if (!isFile(ctx.logFile)) fail(2, `no rounds.log for slug ${ctx.slug} - run start first`);
  const log = readLog(ctx.logFile);
  const outputName = log.output || '';
  if (!hasOwnKey(OUTPUTS, outputName)) fail(2, `rounds.log names no known output (${log.output || 'none'})`);
  if (!log.grades.length) fail(2, `slug ${ctx.slug} has no grade line yet - run start first`);
  const rubric = rubricFrom({ rubric: args.rubric, output: log.output });
  const level = levelOf(args.level, process.env, ctx.root);
  const cap0 = OUTPUTS[outputName].runs === 1 ? 1 : roundsOf(args.rounds, process.env, ctx.root);
  // `level` mode (R2): no run cap, it stops on a pass or a stall; an output that runs once (inline-plan) is always `rounds` mode.
  const levelMode = OUTPUTS[outputName].runs !== 1 && endOf(args.end, process.env, ctx.root) === 'level';
  const stallAt = stallOf(args.stall, process.env, ctx.root);
  const floor = floorOf(args.floor, process.env, ctx.root);
  // the grader's spend (W3.7), shown on each Scored line when the call passes it as a whole number of tokens
  const spend = spendOf(args.spend);
  const spent = spend === null ? '' : ` - grader ${spend} tokens`;
  const runs = log.grades.length;
  const attemptOf = (id: string): number => (log.grades.find((g) => g.id === id) || { attempt: newestAttempt(log) }).attempt;
  const roundNamed = (id: string): Round | null => roundsIn(ctx, log, attemptOf(id), rubric, level).find((r) => r.id === id) || null;
  const scored = (r: Round, mark?: string): string => `Scored: ${r.value}/100 (level ${level}) - ${mark ? `${mark} - ` : ''}${runs} run(s) - ${r.self ? 'SELF' : 'independent'} - ${log.output}${spent}`;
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
  // under the level or too few points closable - never 'nothing closable left' (E-batch minor: a stall said it). In `level`
  // mode the stall is the only way the loop stops, so it is said whatever the ceiling.
  const withheld = (r: GradedRound, stopped = ''): string[] => [
    `Ceiling: ${r.ceiling}/100 (level ${level}) - ${r.selfHeld ? [SELF_HELD, ...r.needs].join('; ') : r.needs.length ? r.needs.join('; ') : stopped && (levelMode || r.ceiling > r.value) ? stopped : 'nothing closable left'}`,
    `Findings: ${r.blocked.length} BLOCKER, ${r.open.length} MATERIAL`,
    `Scored: ${r.value}/100 (level ${level}) - NOT PASSED after ${runs} run(s) - withheld at ${r.draft}${spent}`,
  ];
  const out: string[] = [];
  let named: Round | null = null;
  if (log.final) {
    named = roundNamed(log.final);
    out.push(`final ${log.final}`, ...(hasGrade(named) ? withheld(named) : []));
  } else if (log.released) {
    named = roundNamed(log.released);
    // a pass names what the ungraded fix pass covers again on a repeat call, unless the user accepted below the level or answered an old offer
    const again = hasGrade(named) && !log.accepted && !log.fixing && !log.offered.includes(log.released) ? fixBeforeRelease(named, ['MATERIAL', 'MINOR']) : [];
    out.push(`release ${log.released}`, ...(hasGrade(named) ? released(named) : []), ...again);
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
    // `level` mode releases only a full pass: the level or more with no BLOCKER and no MATERIAL open (R3)
    const passing = bestOf(graded.filter((r) => r.value >= level && !r.blocker && (!levelMode || r.open.length === 0)));
    const last = present(rounds[rounds.length - 1]);
    // A revision starts from the best graded draft, not a lower last one (the user, 2026-10-27: a revision can score lower).
    const top = bestOf(graded);
    const from = () => (top && top.id !== last.id ? [`From: ${top.draft} - round ${top.round}, the best so far; its findings: ${path.join(ctx.folder, `${top.id}.score.md`)}`] : []);
    const ids = new Set(log.grades.filter((g) => g.attempt === attempt).map((g) => g.id));
    const bought = log.bought.filter((id) => ids.has(id)).length;
    const used = ids.size;
    const cap = cap0 + bought;
    if (passing) {
      // A pass goes out after one ungraded fix pass over what is still open - MATERIAL and MINOR, whatever the score (R1).
      named = passing;
      fs.appendFileSync(ctx.logFile, `released ${passing.id}\n`);
      out.push(`release ${passing.id}`, ...released(passing), ...fixBeforeRelease(passing, ['MATERIAL', 'MINOR']));
    } else if (!hasGrade(last)) {
      out.push(`incomplete ${last.id}`);
    } else if (new RegExp(`^bought ${ID_RE}$`).test(log.newest)) {
      named = last;
      out.push('revise', ...from());
    } else {
      named = last;
      const before = graded.filter((r) => r.round < last.round).pop();
      const gained = !before || last.value - before.value >= MIN_RISE;
      const stalled = levelMode && flatRun(graded, level) >= stallAt;
      const goOn = levelMode ? !stalled : used < cap && gained && last.ceiling >= level && last.ceiling >= last.value + MIN_RISE;
      if (goOn) {
        out.push('revise', ...from());
      } else {
        const best = present(bestOf(graded));
        named = best;
        const action = attempt === 1 ? 'ask-continue' : 'withhold-final';
        // the recommendation is the script's, never the model's (R19); under --auto the user is away, so it is always accept (R4):
        // the skill applies one ungraded fix pass over every finding, then releases marked
        // the floor (W3.2) never recommends accept below the level: revise while the ceiling reaches it and the scores still move, then keep
        const floorKeep = floor && !(action === 'ask-continue' && best.ceiling >= level && flatRun(graded, level) < stallAt);
        let choice: string;
        if (floor) choice = floorKeep ? 'keep' : 'revise';
        else if (args.auto) choice = 'accept';
        else if (action === 'withhold-final') choice = best.blocker ? 'keep' : 'accept';
        else if (best.needs.length && !best.selfHeld) choice = 'answer';
        else if (!best.blocker) choice = 'accept';
        else choice = bought ? 'keep' : 'revise';
        const mark = `asked ${best.id} ${action}`;
        if (log.newest !== mark) fs.appendFileSync(ctx.logFile, `${mark}\n`);
        const stopped = levelMode ? `the score did not improve for ${stallAt} rounds` : used >= cap ? 'the run cap is reached' : !gained ? `the last revision rose by under ${MIN_RISE}`
          : last.ceiling < level ? 'the ceiling is under the level' : `under ${MIN_RISE} points closable`;
        out.push(`${action} ${best.id} recommend ${choice}`, ...withheld(best, stopped), ...(floorKeep ? [`Floor: ${best.value}/100 is under the floor of ${level} - keep: the output is withheld, failed work`] : []), ...(args.auto && !floor ? fixBeforeRelease(best, ['BLOCKER', 'MATERIAL', 'MINOR']) : []));
      }
    }
  }
  if (named && named.discarded.length) out.push(`Discarded: ${named.discarded.join('; ')}`);
  const scoringLine = writeScoring(ctx, log, readLog(ctx.logFile), { rubric, level, rubricName: rubricNameOf(args, log.output) });
  if (scoringLine) out.push(scoringLine);
  process.stdout.write(`${out.join('\n')}\n`);
  return 0;
}
