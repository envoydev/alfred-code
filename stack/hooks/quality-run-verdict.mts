// quality-run-verdict.mts - the verdict of a unit: which unit is in work, and the record the commit gate reads.
import { VERDICTS } from './quality-run-constants.mts';
import { VERDICT_WORDS, setCall } from './quality-run-output.mts';
import type { Run, Unit } from './quality-run-types.mts';

// The unit in work: the first open one, a runner that goes first before the rest.
export const inWork = (units: readonly Unit[]): Unit | undefined => [...units].sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first))).find((u) => u.state === 'open');
// A verdict is of the work as it stood, so a new start takes it away.
export const unsaid = (unit: Unit): void => { delete unit.verdict; delete unit.verdictAt; delete unit.verdictBy; };
// Records a verdict on the unit in work of a loop that has started; returns why not, '' where it did. One verdict for one start: a second would
// move the time the commit gate judges the edits by.
export function recordVerdict(run: Run, unit: Unit, word: string): string
{
    if (run.skill !== 'loop') return '--verdict is a loop\'s: a capture run has none';
    if (!VERDICTS.includes(word)) return `--verdict takes ${VERDICT_WORDS}`;
    if (unit.state !== 'open') return `unit ${unit.n} is ${unit.state}: a verdict is recorded on the unit in work`;
    if (unit !== inWork(run.units)) return `unit ${unit.n} is not the unit in work: unit ${inWork(run.units)?.n} is`;
    if (!unit.baseline && !unit.round) return `unit ${unit.n} has not started: set --baseline or --round first`;
    if (unit.verdict) return `unit ${unit.n} has its verdict (${unit.verdict}) already: a new round takes it away - ${setCall(run, unit.n)} --round ${Math.max(unit.round, 1)}`;
    Object.assign(unit, { verdict: word, verdictAt: new Date().toISOString(), verdictBy: run.session });
    return '';
}
