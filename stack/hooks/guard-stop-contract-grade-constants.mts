// guard-stop-contract-grade-constants.mts - the patterns of a draft's grade and its pass level.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// A GRADE UNDER ITS PASS LEVEL waits (B10, T12): the `plan-approval` rule says a plan, spec or design under the pass score waits for
// the user, and an ask to accept it at 60 is that wait. Both numbers are read from the question: 'N/100' and 'level M' or 'pass M'.
// Only a question naming such a draft counts ('inline-plan scored 60/100'): another output's grade ('report scored 70/100 (level 80)')
// is answered as before. The exemption for 'designer-plan' (ruling of the controller, 2026-11-27) is withdrawn: the user's floor
// covers designer grades (A2), so a designer-plan under its level waits, its continue ask included.
// C7 (N06, 2026-11-27) adds two forms of the same grade: 'scored N (level M)', and 'scored N of M' - M of 100 is the maximum and
// the pass level comes from the question as above; an M under 100 is the pass level itself, read only where M is 50 or more and
// the same sentence names a draft ('cap' and 'capped' count only there). 'step 2 of 5' and 'scored 3 of 4 checks' stay no grade.
export const DRAFT_WORD_RE = /(?<!\w)(?:inline-plan|plan|spec|design|draft)\b/i;
export const GRADE_RE = /\b(\d{1,3})\s*\/\s*100\b/g;
// what a grade follows in its clause: a grade word ('scored', 'graded', 'rated', 'score of') or the draft word itself
export const GRADE_LEAD_RE = new RegExp(String.raw`(?:\b(?:scor(?:e|es|ed)|grade[sd]?|rated?)(?:\s+(?:of|at|is|was))?|(?<!\w)(?:inline-plan|plan|spec|design|draft))\s*:?\s*$`, 'i');
const GRADE_WORD = '(?:scor(?:e|es|ed)|grade[sd]?)';
// a count of other things ('45 of 50 tests') is no grade: one closed set of count nouns, checked right after M
// one word may stand before the noun ('45 of 50 unit tests'); a connector there is no filler ('45 of 50 and tests pass' is a grade)
const COUNT_NOUNS = 'tests|tasks|checks|retries|steps|files|items|workers|rounds|findings|cases|assertions';
const COUNT_FILLER = String.raw`(?:(?!(?:and|or|but|then|with|while|so)\b)[\w-]+\s+)?`;
const GRADE_LEAD = '(?::\\s*|\\s+)(?:(?:is|was|at|of)\\s+)?';
export const GRADE_LEVEL_RE = new RegExp(`\\b${GRADE_WORD}${GRADE_LEAD}(\\d{1,3})\\s*\\(\\s*(?:pass(?:ing)?|level)\\b`, 'gi');
export const GRADE_OF_RE = new RegExp(`\\b(${GRADE_WORD}|cap(?:ped)?)${GRADE_LEAD}(\\d{1,3})\\s+(?:out\\s+)?of\\s+(\\d{1,3})\\b(?!\\s+${COUNT_FILLER}(?:${COUNT_NOUNS})\\b)`, 'gi');
export const PASS_LEVEL_RE = /\b(?:pass(?:ing)?|level)(?:\s+(?:level|score|mark))?\s*[:=]?\s*(?:(?:is|was|of|at)\s+)?(\d{1,3})\b/gi;
// A grade is paired with the pass in its own clause: a clause ends at a ';', at a comma outside parentheses and at 'and' before the
// next draft ('spec 95/100 (pass 90), plan 60/100 (pass 50)').
export const CLAUSE_SPLIT_RE = /\s*;\s*|,(?![^()\n]{0,200}\))\s*|\s+and\s+(?=(?:the\s+)?(?:inline-plan|plan|spec|design|draft)\b)/i;
export const PASS_MAX = 100;
export const SCORING_LEVEL_FALLBACK = 90;
export const OF_PASS_MIN = 50;
