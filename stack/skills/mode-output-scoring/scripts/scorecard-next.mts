// scorecard-next.mts - the `next` mode: it reads rounds.log and prints the one move to make.
import fs from 'node:fs';
import path from 'node:path';
import type { Args, FixOutcome, GradedRound, Round } from './scorecard-types.mts';
import { ID_RE, NOISE_BAND, OUTPUTS, SELF_HELD, STALL } from './scorecard-constants.mts';
import { fail, hasOwnKey, present } from './scorecard-values.mts';
import { isFile, levelOf, readLog, roundsOf, rubricFrom, slugContext } from './scorecard-effects.mts';
import { bestOf, hasGrade, newestAttempt, roundsIn, rubricNameOf, writeScoring } from './scorecard-rounds.mts';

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
