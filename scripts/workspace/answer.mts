// `workspace.js answer`: one project's answers to the asks `plan` prints, merged into the file the cascade reads.
import { arg, answerWords, bad, has } from './arguments.mts';
import { answersRefused, isProjectRel, mergeAnswers } from './answers.mts';
import { HOLD, TOP } from './constants.mts';
import { readAnswers, writeAnswers } from './effects.mts';
import type { Out } from './types.mts';

export function answer(out: Out): void
{
    const file = arg('--file');
    if (has('--hold'))
    {
        if (!file) throw bad('answer --hold takes --file <json>');
        writeAnswers(file, { ...readAnswers(file), [TOP]: HOLD });
        out('answer: . hold - the cascade runs nothing below');
        return;
    }
    const rel = arg('--project');
    if (!file || !rel) throw bad('answer takes --file <json> --project <rel> -- <flag> <value>...');
    if (!isProjectRel(rel)) throw bad(`--project ${rel} is not a path inside the top project`);
    if (!answerWords.length) throw bad('answer takes at least one <flag> <value> after --');
    const refusedGiven = answersRefused(answerWords);
    if (refusedGiven) throw bad(`the given answers ${refusedGiven}`);
    const answers = readAnswers(file);
    const merged = mergeAnswers(answers[rel], answerWords);
    const refused = answersRefused(merged);
    if (refused) throw bad(`the answers for ${rel} ${refused} - the file is left as it was`);
    writeAnswers(file, { ...answers, [rel]: merged });
    out(`answer: ${rel} ${merged.join(' ')}`);
}
