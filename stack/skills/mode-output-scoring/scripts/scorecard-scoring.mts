// scorecard-scoring.mts - the scoring.json of a designer-plan run: its text from the runs graded so far, the check of one read from disk and the rubric it names.
import path from 'node:path';
import type { ScoringDoc, ScoringEntry, ScoringRound } from './scorecard-types.mts';
import { OUTPUTS } from './scorecard-constants.mts';
import { hasOwnKey } from './scorecard-values.mts';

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
export const isScoreFile = (doc: unknown): doc is ScoringDoc => {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  const candidate: { schema?: unknown; scale?: unknown; rounds?: unknown } = doc;
  return candidate.schema === 1 && candidate.scale === 100
    && Array.isArray(candidate.rounds) && candidate.rounds.every((e: { round?: unknown; id?: unknown } | null) => e && Number.isInteger(e.round) && typeof e.id === 'string');
};
