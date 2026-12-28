// HOW ONE MESSAGE HOLDS THE RUN - the words under run-messages.mts. No message opens an act; these only hold. A
// STANDING refusal (no change, no delete, ask first, keep it) holds for the session; a STOP holds until the person's
// next go-ahead or request; anything else holds nothing. In doubt between standing and nothing, it is standing: a wrong
// hold costs one ask, a wrong release loses work.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
import { AND_I_RE, ASKS_RE, ASKS_YOU_RE, CONTRACTIONS, DRIVE_PATH_RE, GO_AHEADS, JUDGED_MAX, LEAD_RE, NEGATED_RE, NEXT_RE, NONE_THERE_RE, NOT_A_REFUSAL_RE, OPENERS_RE, OPENS_RES, OR_PAIR_RE, OTHER_SCRIPT_RE, PATH_RE, QUESTION_RE, QUOTED_RE, REPORT_RE, SENTENCE_END_RE, SHORT_PLEASE_RE, STANDING_RES, STOP_RES, WORD_PAIRS, WORD_PAIR_RE } from './run-words-constants.mts';
import type { Heard } from './run-made-types.mts';

const asksWork = (sentence: string): boolean => !AND_I_RE.test(sentence) && (NEXT_RE.test(sentence) || sentence.split(/, | - |: /).some((clause) =>
{
    const bare = clause.trim();
    const order = bare.replace(OPENERS_RE, '').replace(LEAD_RE, '').replace(OPENERS_RE, '');
    return !NEGATED_RE.test(bare) && (ASKS_YOU_RE.test(bare) || OPENS_RES.some((re) => re.test(order)));
}));

// Lower case, one spelling per negation, every path or code span as 'pathx', markup as a sentence break.
function plain(text: string, wide: boolean): string
{
    const lower = CONTRACTIONS.reduce((now, [from, to]) => now.replace(from, to), text.toLowerCase());
    const bare = lower.replace(/<\/?[a-z][^<>\n]*>/g, '. ').replace(OR_PAIR_RE, 'or');
    const named = wide ? bare.replace(QUOTED_RE, (quoted) => (/[\\/]/.test(quoted.replace(WORD_PAIR_RE, '')) ? ' pathx ' : quoted)).replace(DRIVE_PATH_RE, ' pathx ') : bare;
    const isPair = (found: string) => WORD_PAIRS.has(found.replace(/^`|`$/g, ''));
    // every other path first, so a code span is whole before the sentences are cut
    const marked = named.replace(PATH_RE, (found) => (isPair(found) ? found : ' pathx '));
    const pairs = (sentence: string) => (sentence.includes('pathx') ? sentence.replace(PATH_RE, ' pathx ') : sentence);
    return marked.split(SENTENCE_END_RE).map(pairs).join('').replace(/[ \t]+/g, ' ');
}

const stops = (sentence: string): boolean => sentence.replace(SHORT_PLEASE_RE, 'please')
    .split(/, | - /).some((clause) => { const bare = clause.trim().replace(OPENERS_RE, ''); return STOP_RES.some((re) => re.test(bare)); });

// The sentence with what refuses nothing taken out.
const orders = (sentence: string): string => sentence.replace(NOT_A_REFUSAL_RE, ' ').replace(REPORT_RE, '$1').replace(NONE_THERE_RE, ' ')
    .replace(/^(?:no|nope|nah)[,!:]/, ' ');

// What one reading of a message says.
function read(text: string): { standing: boolean; stop: boolean; asked: boolean }
{
    let standing = false;
    let stop = /^\W*(?:no|nope|nah|stop)\W*$/.test(text);
    let asked = false;
    for (const [sentence] of text.matchAll(/[^.!?;\n]+(?:[.!?;]+(?!\w)|$)?/gm))
    {
        const bare = sentence.trim().replace(OPENERS_RE, '');
        if (!/\w/.test(bare)) continue;
        const question = QUESTION_RE.test(sentence) && ASKS_RE.test(bare);
        asked ||= !question && asksWork(sentence.trim().replace(/[.!?;]+$/, ''));
        // 'why does it delete nothing?' asks; 'why did you not keep my changes?' complains.
        if (question && !/\byou\b/.test(bare)) continue;
        const rest = orders(sentence.trim());
        standing ||= rest.split(/ but (?!not\b)/).some((part) => STANDING_RES.some((re) => re.test(part)));
        stop ||= !question && stops(sentence.trim());
    }
    return { standing, stop, asked };
}

export function heard(message: string): Heard
{
    const goAhead = !QUESTION_RE.test(message) && GO_AHEADS.has(message.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
    if (goAhead) return { standing: false, stop: false, goAhead, releases: !/thank/i.test(message) };
    if (message.length > JUDGED_MAX || OTHER_SCRIPT_RE.test(message)) return { standing: true, stop: false, goAhead, releases: false };
    // Two readings, a hold from either: the second names more paths whole. What ends a stop is read the first way alone.
    const text = plain(message, false);
    const wider = plain(message, true);
    const first = read(text);
    const second = wider === text ? first : read(wider);
    const standing = first.standing || second.standing;
    const stop = first.stop || second.stop;
    // A slash command is a request where it carries words, and only there: '/compact' or '/model x' ends no stop.
    const releases = message.includes('<command-name>') ? /<command-args>[^<]*\S\s+\S/.test(message) : first.asked;
    return { standing, stop, goAhead, releases: !stop && releases };
}
