// guard-stop-contract-grade.mts - whether a question reports a draft graded under its pass level.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { SENTENCE_SPLIT_RE } from './guard-stop-contract-ask-constants.mts';
import { CLAUSE_SPLIT_RE, DRAFT_WORD_RE, GRADE_LEAD_RE, GRADE_LEVEL_RE, GRADE_OF_RE, GRADE_RE, OF_PASS_MIN, PASS_LEVEL_RE, PASS_MAX } from './guard-stop-contract-grade-constants.mts';

interface GradeEntry { grade: number, passes: number[], bare?: boolean }

const passLevelsIn = (text: unknown) => [...String(text).matchAll(PASS_LEVEL_RE)].map((hit) => Number(hit[1])).filter((level) => level >= OF_PASS_MIN && level <= PASS_MAX);

// `defaultLevel` answers the pass a grade meets when the question names none; it is asked only then.
export function gradeUnderLevel(question: unknown, defaultLevel: () => number): boolean
{
    const text = String(question || '');
    if (!DRAFT_WORD_RE.test(text)) return false;
    // each entry is one grade out of 100 and the passes its own clause (else its sentence) names; none -> the question's, then the default
    const entries: GradeEntry[] = [];
    for (const sentence of text.split(SENTENCE_SPLIT_RE))
    {
        const sentencePasses = passLevelsIn(sentence);
        for (const clause of sentence.split(CLAUSE_SPLIT_RE))
        {
            const clausePasses = passLevelsIn(clause);
            const passes = clausePasses.length ? clausePasses : sentencePasses;
            for (const hit of clause.matchAll(GRADE_RE)) entries.push({ grade: Number(hit[1]), passes, bare: !GRADE_LEAD_RE.test(clause.slice(0, hit.index)) });
            for (const hit of clause.matchAll(GRADE_LEVEL_RE)) entries.push({ grade: Number(hit[1]), passes });
            for (const [, word, got, of] of clause.matchAll(GRADE_OF_RE))
            {
                const grade = Number(got);
                const max = Number(of);
                if (/^cap/i.test(word ?? '') && max >= PASS_MAX) continue;
                // a pass the clause names is the pass level and M only the maximum - but only a pass of 50 or more and at most M: a round
                // ('pass 2') or a tree level ('level 3') is no pass
                const named = passes.filter((level) => level <= max);
                if (named.length) { if (max === PASS_MAX) entries.push({ grade, passes: named }); else if (named.some((level) => grade < level)) return true; }
                else if (max < PASS_MAX && max >= OF_PASS_MIN && grade < max && DRAFT_WORD_RE.test(sentence)) return true;
                else if (max === PASS_MAX) entries.push({ grade, passes: [] });
            }
        }
    }
    const questionPasses = passLevelsIn(text);
    const fallback = questionPasses.length ? questionPasses : [defaultLevel()];
    // against the default level alone, an N/100 counts only after a grade word or the draft word ('covers 25/100 services' is a count)
    return entries.some(({ grade, passes, bare }) => !(bare && !passes.length && !questionPasses.length)
        && (passes.length ? passes : fallback).some((level) => grade < level));
}
