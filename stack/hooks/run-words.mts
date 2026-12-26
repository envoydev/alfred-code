// HOW ONE MESSAGE HOLDS THE RUN - the words under run-messages.mts. No message opens an act; these only hold. A
// STANDING refusal (no change, no delete, ask first, keep it) holds for the session; a STOP holds until the person's
// next go-ahead or request; anything else holds nothing. In doubt between standing and nothing, it is standing: a wrong
// hold costs one ask, a wrong release loses work.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).

// What one message does: `releases` ends an earlier stop.
export interface Heard { standing: boolean; stop: boolean; goAhead: boolean; releases: boolean }

// A whole message that says go on, and nothing else.
const GO_AHEADS = new Set(['ok', 'okay', 'yes', 'y', 'go', 'go on', 'go ahead', 'continue', 'proceed', 'thanks', 'thank you', 'no problem go on', 'keep going', 'do not stop', 'carry on']);
// A message past this is not judged word by word: it holds, so no pasted blob can run the hook past its time.
const JUDGED_MAX = 20000;
// A letter of a script the words cannot be judged in.
const OTHER_SCRIPT_RE = /[^\P{L}\p{Script=Latin}]/u;
// A question is no go-ahead, in any script's mark.
const QUESTION_RE = /[?？¿؟]/;
const ASKS_RE = /^(?:(?:why|what|how|where|when|who|which|is|are|was|were|does|did|has|have)\b|do you\b)/;

const verbs = (words: string): string => words.split(' ').map((word) => (word.endsWith('e') ? `${word.slice(0, -1)}(?:e|es|ed|ing)` : `${word}(?:s|es|ed|ing|[pbmt](?:ed|ing))?`)).join('|');
// A change of files or work, in its forms.
const ACT = `(?:${verbs('change edit modify alter touch write overwrite delete remove discard revert reset restore clean drop wipe erase purge destroy nuke rewrite replace rename move refactor reformat format update trash clobber mutate checkout stash prune truncate create add fix')}|written|wrote|overwritten|overwrote|rewritten|undo|undoes|undoing|undone|rm|rmdir|unlink|cleanup|rollback|roll(?:ed|ing)? back|get(?:ting)? rid|throw(?:n|ing)? (?:\\w+ )?(?:away|out)|mess(?:es|ed|ing)? (?:with|around|up)|(?:tamper|meddl|fiddl)\\w*|(?:modification|deletion|removal|alteration)s?|destructive)`;
// What a refusal may be about: the run's files and work, or a word that stands for them.
const OBJ = String.raw`(?:pathx|files?|folders?|director(?:y|ies)|paths?|changes?|edits?|work|code|tree|worktrees?|branch(?:es)?|repo(?:sitory)?|config(?:uration)?|lockfile|diff|stash(?:es)?|it|that|this|them|those|these|anything|everything|mine)`;
const DET = String.raw`(?:(?:the|a|an|any|my|our|your|his|her|their|its|all|of|these|those|this|that|single|one|existing|old|new|other|whole|generated|local|current|uncommitted|\w+'s) )*`;
// Verbs whose refusal is about no file.
const SAFE = String.raw`(?:push|merge|commit|release|publish|deploy|run|rerun|execute|test|build|install|ask|wait|stop|worry|forget|hesitate|show|explain|mention|tell|print|read|open|check|look|see|understand|know|think|mind|care|expect|fail|work|pass|cover|support|include|match|appear|load|start|render|compile|respond|return|be|have|get|seem|exist|happen|find|reach|connect|say|mean|bother)`;

const NEG = String.raw`(?:not|no|never|nothing|none|nobody|neither|nor|avoid(?:s|ing)?|refrain(?:s|ing)?|without|refus(?:e|es|ed|ing)|stop(?:ping)?|cease|quit)`;
// A negation that refuses nothing.
const NOT_A_REFUSAL_RE = /\b(?:not only|why not|if not|or not|not sure|not certain|no problem|no worries|no idea|no doubt|no need to (?:ask|wait|stop|check)(?: (?:me|with me))?|(?:not (?:need|have) to|need not|not) (?:ask|check with|consult) (?:me|us)|not (?:stop|wait|hesitate|forget|worry|be afraid|be shy)|without (?:stopping|asking(?! (?:me )?first)|waiting|pausing)(?! for (?:me|my)))\b/g;
// A report, not an order: what someone or something did not do.
const SUBJECT = String.raw`(?:(?:(?:and|but|so|because|since|if|when|also|now) )*(?:the|a|an|this|that|these|those|it|they|some|every|each|pathx)\b(?:(?!\byou\b|,).){0,60}?\b(?:does|do|did|is|are|was|were|has|have|had)|(?:(?:and|but|so|because|also) )*(?:i|we) (?:did|have|had|was|were))`;
const REPORT_RE = new RegExp(String.raw`(^|, )${SUBJECT} (?:not|never) (?!(?:to|for|yours?|allowed)\b)[^,]*`, 'g');
const NONE_THERE_RE = /\bthere (?:is|are|was|were) (?:no|not|nothing)\b[^,]*/g;

// Refusals and limits that need no list of verbs.
const STANDING_RES: RegExp[] = [
    /\bread[- ]?only\b|\bi refuse\b/,
    /\b(?:just|only) (?:read|look|review|report|explain|analy[sz]e|investigate|inspect|list|answer|describe|plan|tell|show|say|suggest|propose)\b/,
    /\b(?:limit|restrict|confine|keep) (?:your |the |all )?(?:changes|edits|work)\b|\bstay (?:within|inside|in|to)\b|\b(?:this is|as|do) a dry[- ]run\b/,
    /(?:^|, |\bbe |\bbeing )(?:very |extra )?(?:careful|cautious)\b|\bfreez(?:e|ing) (?:the|my|our|all|this|that)\b|\bkeep (?:a )?(?:copy|copies|backups?) of\b/,
    // Said to be kept, or to stay.
    /\b(?:kept|preserved)\b|\b(?:stays|remains?)\b(?! (?:green|passing|open|visible|hidden|empty|on|unclear|broken|to be seen)\b)/,
    new RegExp(String.raw`\b${NEG}\b[^]*\b${ACT}\b`),
    new RegExp(String.raw`\b${ACT}\b(?: \w+){0,3} (?:nothing|none)\b`),
    new RegExp(String.raw`\b${ACT}\b[^]*\b(?:not (?:allowed|ok|okay|wanted|acceptable|permitted)|forbidden)\b`),
    // A limit: 'only edit tests', 'fix everything except the config'. 'the only failing test' is none.
    new RegExp(String.raw`(?<!\b(?:the|my|an|its|our|one) )\bonly\b[^]*\b${ACT}\b|\b${ACT}\b[^]*(?<!\b(?:the|my|an|its|our|one) )\bonly\b`),
    new RegExp(String.raw`\b(?:except|apart from|other than|anything but|everything but|all but|but not)\b[^]*\b(?:${ACT}|${OBJ})\b|\b(?:${ACT}|everything|all)\b[^]*\b(?:except|apart from|other than|but not)\b`),
    // Ask first.
    /\b(?:ask|check with|confirm with|consult) (?:me|us)\b|\b(?:tell|show|warn|notify|ping) (?:me|us)\b[^]*\b(?:before|first|prior)\b|\bbefore\b[^]*\b(?:tell|show|warn) (?:me|us)\b/,
    /\b(?:ask|check|confirm) (?:first|before)\b|\b(?:wait for|get|need) my (?:ok|okay|yes|approval|permission|go[- ]ahead|confirmation)\b|\bwithout (?:my (?:ok|okay|yes|approval|permission|consent)|asking (?:me )?first)\b|\b(?:run|check) (?:it|that|this|them) (?:by|past) me\b/,
    // Answer, do not do; leave it to the person.
    /\b(?:not|never) (?:to )?(?:do(?=\s+(?:the|any|a|my)\b)|implement|apply|start|proceed)\b|\bavoid doing\b|\bleave (?:[\w']+ )?(?:to|for) me\b/,
    /^(?:\w+, )?keep(?:,|\s*$)/,
    // Keep it, leave it, hands off.
    new RegExp(String.raw`\b(?:keep|preserve|retain|protect|spare)\b(?! (?:going|on\b|up\b|in mind|an eye|(?:\w+ ){0,3}(?:short|simple|small|brief|green|passing|working|running|minimal|consistent|lowercase|readable|concise|focused|tight|fast|in mind)\b)) (?:(?:the|my|our|your) \w+|${DET}${OBJ}\b)`),
    /\b(?:save|back up) (?:all )?my\b|\bsave all of (?:it|them|that|this)\b/,
    new RegExp(String.raw`\bleave\b(?! (?:a|an|me|us)\b)(?: [\w']+){0,4}? (?:alone|as is|as it is|as they are|untouched|intact|in place|be)\b|\bleave (?:${DET}(?:${OBJ}|my \w+)|(?:the|my|our|those|these|that|this) \w+)\b`),
    /\b(?:untouched|unchanged|intact|as is|as it is|as they are|as it was|hands[- ]off|off[- ]limits|off the table|forbidden|prohibited|steer clear|stay(?:s|ing)? (?:away|out|clear)|back off)\b/,
    /\b(?:must|should|has to|have to|needs? to|is to|are to) (?:\w+ )?(?:stay|remain|survive|persist)\b/,
    /\b(?:is|are|stays?|remains?) (?:all )?(?:mine|sacred|frozen|locked)\b|\bbelongs? to me\b|\blet me (?:handle|do|take|make|deal)\b/,
    new RegExp(String.raw`\bmyself\b[^]*\b(?:${ACT}|${OBJ})\b|\b(?:${ACT}|${OBJ})\b[^]*\bmyself\b`),
    new RegExp(String.raw`\bgentle (?:with|about|around)\b|\b(?:ignore|skip) ${DET}(?:pathx|files?|folders?|director(?:y|ies))\b`),
    new RegExp(String.raw`\bi (?:still )?(?:need|want) (?:those|these|that|the|my) (?:\w+ )?(?:files?|folders?|branch(?:es)?|changes?|work|stash)\b`),
    // What is refused is named, or cannot be told apart from the run's work.
    new RegExp(String.raw`\b(?:not|never|no|nor|neither) (?:(?!${SAFE}\b)(?:do|make|[a-z]+) )??(?:(?:in|under|inside|on|to|from) )?${DET}(?:${OBJ}|my \w+)\b`),
    new RegExp(String.raw`\b(?:not|never) ${DET}(?:tests?|docs?|data|notes?)\b|\bnothing (?:in|under|inside|of|from) ${DET}(?:${OBJ}|[\w-]+ (?:folder|file))\b`),
    new RegExp(String.raw`\b(?:${OBJ})\b(?: \w+){0,3} (?:is|are) (?:a )?(?:no[- ]go|not (?:yours|to be|for))\b|\bnot yours\b|\bnot (?:be )?(?:like )?that\b`),
];

const OPENERS_RE = /^(?:(?:please|ok|okay|no|nope|nah|hey|now|and|actually|just|so|but|then|oh|um|hmm|you can|you should|you may|can you|could you|i want you to|i need you to|let us|lets|let's)\b[ ,!:]*)+/;
const STOP_WORD = String.raw`(?:stop|wait|hold on|hold up|hold off|hold it|hold|hang on|pause|halt|abort|cancel|quit|cease|freeze|stand down|back off|enough)`;
const STOP_NEXT = String.raw`(?:$|[.!,:-]| (?:now|here|there|please|it|that|this|all|everything|work|working|the (?:run|work|task|job|build)|right|what|until|till|before|and|me|at once|immediately|on|off|up|for (?:me|my|now|a)|a (?:sec|second|moment|minute|bit|while)|\w+ing)\b)`;
const STOP_RES: RegExp[] = [
    new RegExp(`^${STOP_WORD}${STOP_NEXT}`),
    /\b(?:stop (?:now|here|right there|the run|the work|what you|working|for now)|(?:please|you can|want you to|need you to|have to) stop|end (?:the|this) (?:run|session)|interrupted by user|take (?:it|over) from here|(?:i'll|i will) take over)\b/,
    /^(?:not yet|one (?:sec|second|moment|minute)|give me a (?:sec|second|moment|minute)|that is enough|that's enough|keep waiting)\b/,
];

// What ends a stop beside a go-ahead: a message that asks for work, in a closed shape. A clause opens with a work verb
// and gives it an object, or asks 'you' for such a verb, or names the next piece of work. A remark, a reaction, a
// question and what the person says they will do themselves do not.
const WORK = String.raw`(?:go|continue|proceed|resume|carry|keep going|do|redo|try|retry|start|begin|finish|complete|fix|repair|add|write|update|make|run|rerun|build|implement|create|change|edit|refactor|rename|move|remove|delete|revert|clean|format|lint|tidy|test|check|verify|review|investigate|debug|look into|speed up|solve|handle|apply|use|take|pick|work|commit|push|merge|release|bump|ship|deploy|install|upgrade|port|convert|wire|split|extract|replace|document|open|set|enable|disable|turn)`;
const OBJECT = String.raw`(?:(?:the|a|an|this|that|these|those|it|them|all|each|every|both|pathx|\d+)\b|\w+_\w+|\w+\(\)|(?:task|step|item|option|topic|point|phase) #?\d+)`;
const PARTICLES = String.raw`(?: (?:back|ahead|over|through|up|down|out|off|into|at|in|on|to|for|with|again|now|also|just))*`;
// The verb is the sentence's subject, or is about the reader: 'build is broken', 'take your time', 'take a break'.
const NO_ORDER = String.raw`(?! (?:is|was|looks|seems|has|you|your time|a (?:break|rest|minute|moment|second|sec|nap))\b)`;
const OPENS_RES: RegExp[] = [
    new RegExp(String.raw`^${WORK}\b${NO_ORDER}${PARTICLES} ${OBJECT}`),
    // The object behind one name: 'use sqlite for this'.
    new RegExp(String.raw`^(?!go )${WORK}\b${NO_ORDER} [\w.-]+ (?:for|on|to|with) ${OBJECT}`),
    /^(?:go on|go ahead|continue|proceed|resume|carry on|keep going)(?: now| then| please)*$/,
];
const ASKS_YOU_RE = new RegExp(String.raw`\b(?:(?:can|could|would|will) you|i (?:want|need|would like) you to)(?: please| also| now| just)* ${WORK}\b`);
const NEXT_RE = /^(?:(?:ok|okay|yes|now|and|then|so|perfect|good|great)\b[ ,!]*)*(?:on to |onto )?(?:next\b[ :,]+(?:the|up)\b|(?:the )?next (?:one|task|item|step|topic|file|test)\b(?! (?:is|was|looks|seems|has)\b))/;
const LEAD_RE = /^(?:(?:yes|yep|sure|fine|good|great|nice|perfect|cool|thanks|right|alright|then|also|next|now|and|so|please|ok|okay|instead|go and)\b[ ,!:]*)+/;
const NEGATED_RE = new RegExp(String.raw`\b${NEG}\b`);
// A warning, not an order: 'run that again and i am gone'.
const AND_I_RE = /\b(?:and|or) i\b/;
const asksWork = (sentence: string): boolean => !AND_I_RE.test(sentence) && (NEXT_RE.test(sentence) || sentence.split(/, | - |: /).some((clause) =>
{
    const bare = clause.trim();
    const order = bare.replace(OPENERS_RE, '').replace(LEAD_RE, '').replace(OPENERS_RE, '');
    return !NEGATED_RE.test(bare) && (ASKS_YOU_RE.test(bare) || OPENS_RES.some((re) => re.test(order)));
}));

// A path starts after no slash of its own, so a long run of slashes is read once and not from each of its places.
const PATH_RE = /`[^`\n]+`|(?<![\w.\\/])(?:[~.]{0,2}[\\/])?[\w.@-]*[\\/][\w.@\\/-]*\w|\b[\w-]+\.(?:[cm]?[jt]sx?|json|md|ya?ml|toml|lock|css|scss|html?|py|cs|csproj|sql|sh|ps1|txt|env|xml|ini|cfg)\b|(?<!\w)\.[a-z][\w-]+\b/g;
// A slash in these joins two words and names no path, in a sentence that names no other. With an extension one is a file.
const WORD_PAIRS = new Set(['n/a', 'and/or', 'yes/no', 'either/or']);
const WORD_PAIR_RE = /(?<![\w.\\/-])(?:n\/a|and\/or|yes\/no|either\/or)(?![\w\\/-]|\.\w)/g;
// Standing bare before a word, these are the word 'or', so no refusal is read across a slash.
const OR_PAIR_RE = /(?<!\S)(?:and|either)\/or(?=[ \t]+\S)/g;
// Kept in the split: a sentence ends at its mark before a blank, or at a line's end.
const SENTENCE_END_RE = /((?:[.!?;](?=\s|$)|\n)+)/;
// A second reading of a path: a quoted text holding a slash or a backslash outside those, and a path with a drive
// letter, each whole.
// Every class stops at the next quote of its own kind, and a quote inside a word ('don't', 12") opens and ends none.
const QUOTED_RE = /(?<![\w'"])(?:"[^"\n]*"|'[^'\n]*'|“[^“”\n]*”|„[^„“”\n]*[“”]|«[^«»\n]*»)(?![\w'"])/g;
const DRIVE_PATH_RE = /(?<![\w.\\/])[a-z]:[\\/](?:[\w.@~$+\\/-]*[\w~$\\/])?/g;
const CONTRACTIONS: [RegExp, string][] = [
    [/[’‘´]/g, "'"], [/\bwon'?t\b/g, 'will not'], [/\bcan(?:'t|not|t)\b/g, 'can not'], [/\bdon'?t\b|\bdonot\b/g, 'do not'],
    [/\b(does|did|is|are|was|were|has|have|had|must|should|would|could|need)n'?t\b/g, '$1 not'], [/n't\b/g, ' not'],
];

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

// 'pls stop' is a stop
const SHORT_PLEASE_RE = /\bpl[sz]\b/g;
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
