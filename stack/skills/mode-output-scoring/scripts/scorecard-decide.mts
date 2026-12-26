// scorecard-decide.mts - the user's answer to the newest `asked` line of rounds.log, as the line `decide` prints and logs.
import path from 'node:path';
import type { Decision, DecisionLine, RoundsLog } from './scorecard-types.mts';
import { DECISIONS, FOLDER_FILE, LOG_LINE } from './scorecard-constants.mts';
import { fail } from './scorecard-values.mts';
import { attemptOf } from './scorecard-log.mts';

const isDecision = (choice: string): choice is Decision => DECISIONS.some((decision) => decision === choice);

// accept releases below the level, marked; revise buys one run; keep is final; answer writes nothing and leaves attempt 2
// to `start` once answers.md exists (R28). `next` puts no fix-on-pass offer any more; a rounds.log that still ends on one
// takes fix (the revision is owed, past the cap too) or release.
export function decisionOf(log: RoundsLog, choice: string, folder: string): DecisionLine
{
    const asked = LOG_LINE.asked.exec(log.newest);
    if (!asked) return fail(2, 'nothing is asked - run next first');
    const [, id = '', action = ''] = asked;
    if (action === 'offer-fix')
    {
        if (choice !== 'fix' && choice !== 'release') fail(2, `offer-fix takes fix or release, not '${choice}'`);
        return { line: choice === 'fix' ? `fixing ${id}` : `released ${id}`, logged: true };
    }
    if (!isDecision(choice)) return fail(2, `--choice '${choice}' is not accept, revise, answer or keep`);
    if (action === 'withhold-final' && (choice === 'revise' || choice === 'answer')) fail(2, `withhold-final takes accept or keep, not ${choice}`);
    if (choice === 'answer')
    {
        if (attemptOf(log, id) !== 1) fail(2, 'answer opens attempt 2 and there is no third attempt');
        return { line: `answer ${id} - write ${path.join(folder, FOLDER_FILE.answers)}, then start`, logged: false };
    }
    const lines: Record<Exclude<Decision, 'answer'>, string> = { accept: `released ${id} accepted below the level`, revise: `bought ${id}`, keep: `final ${id}` };
    return { line: lines[choice], logged: true };
}
