// guard-ungated-commit-free-constants.mts - the closed shapes guard-ungated-commit-free.mts reads an ask and a typed answer with.
// What the hook is for: see guard-ungated-commit-command.mts.
const VERB = String.raw`(?:commit|push|merge|publish|ship|release|land|(?:open|create|make) (?:a|the) (?:pr|pull request))`;
// paths listed behind 'the N files': each token holds a '.' or a '/', and only a space splits two, so it cannot backtrack
const PATH = String.raw`[\w@-]*[./][\w.@/-]*`;
const PATHS = String.raw`(?:(?: -|:| \()\s*${PATH}(?:(?:,| and)? ${PATH})*\)?)?`;
// what may follow the verb: nothing, or one of these
const OBJECT = String.raw`(?: (?:it|this|that|them|everything|all(?: (?:the )?changes)?|(?:the|these|those|this) (?:changes?|fix(?:es)?)|(?:all )?(?:the )?(?:\d+ )?(?:staged )?(?:files?|commits?|changes)${PATHS}|the (?:remote )?branch|(?:the )?(?:pr|pull request)|each finished type|with the findings named|(?:the )?(?:release )?(?:version )?v?\d+\.\d+\.\d+|(?:the )?version numbers))?`;
// a deletion names a branch or a tag; which one is checked against the command
const DELETION = String.raw`(?:delete|remove)(?: (?:it|them|(?:the )?(?:(?:remote|local|merged) )?(?:branch|tag)(?: [\w./-]+)?|(?:the )?[\w./-]+(?: branch)?)(?: and [\w./-]+)*(?: (?:on|from) [\w./-]+)?)?`;
const TAIL = String.raw`(?:,? (?:locally|now|too|only|then|please|on this machine|(?:on|to) [\w./-]+|with the findings named))*`;
// the one branch a push or a merge names: any name but these words; the command reader then asks git whether it stands
const BRANCH = String.raw`(?!(?:the|branch|it|them|this|that|these|those|everything|all|each|to|into|now|locally|on|only|too|then|please|with|version|back|rules|button|messages?|notifications?|commits?|changes?|files?|fix(?:es)?|pr|pull|v?\d+(?:\.\d+)*)(?![\w./-]))[\w./-]+`;
const NAMED = String.raw`(?:the )?(?:branch )?(?<BRANCH_GROUP>${BRANCH})(?: branch)?`;
const unnamed = (pattern: string) => pattern.replace('(?<BRANCH_GROUP>', '(?:');
const PUSHED = String.raw`push ${unnamed(NAMED)}`;
const MERGED = String.raw`merge ${unnamed(NAMED)} into (?:the )?${BRANCH}(?: branch)?`;
const ONE = String.raw`(?:${DELETION}|${VERB}${OBJECT}|${PUSHED}|${MERGED})${TAIL}`;

// the branch one part of a phrase names, and the branch it goes into
export const PUSH_PART = new RegExp(String.raw`^push ${NAMED.replace('BRANCH_GROUP', 'name')}`, 'i');
export const MERGE_PART = new RegExp(String.raw`^merge ${NAMED.replace('BRANCH_GROUP', 'name')}(?: into (?:the )?(?<into>${BRANCH}))?`, 'i');
export const TO_TARGET = / to (?:the )?([\w./-]+)/gi;
const PHRASE = String.raw`(?<phrase>${ONE}(?:(?:,? and|,? then) ${ONE})?)`;
// a sentence may open on a clause of its own ('Tests pass - ', 'Build green: ') and a filler word
const LEAD = String.raw`^(?:[^?]*?(?:: | - |; ))?(?:(?:and|so|now|then|ok|okay|also)[ ,]+)?`;
const PERMIT = String.raw`(?:(?:should|shall|may|can) (?:i|we)(?: (?:now|also|then|just))?|(?:do|would) you want me to|want me to|would you like me to|(?:is (?:it|that) )?(?:ok|okay|fine)(?: for me)? to|ready to|do you allow me to)`;

// the permission questions, the whole asked sentence: 'Should I commit this?', 'Commit and push?', 'Release 3.29.0?'
export const PERMISSION_QUESTIONS: readonly RegExp[] = [
  new RegExp(String.raw`${LEAD}(?:${PERMIT} )?${PHRASE}\??$`, 'i'),
  new RegExp(String.raw`${LEAD}do (?:you allow|i have your (?:ok|okay|permission|approval) for) (?:this|the) (?<phrase>commit|push|merge|deletion|release)(?: now)?\??$`, 'i'),
  new RegExp(String.raw`${LEAD}i(?: will|'ll| am going to) ${PHRASE}[,.]? (?:is that )?(?:fine|ok|okay)\??$`, 'i'),
];
// the WHOLE typed answer is a request for the act: 'commit it', 'no, commit and push'
export const BARE_REQUEST = new RegExp(String.raw`^(?:(?:yes|yeah|yep|ok|okay|sure|no|please|now|and|then|so|great|just|looks good|lgtm|go ahead(?: and)?|go on(?: and)?)[ ,.!-]+){0,4}(?:(?:can|could) you (?:please )?)?${PHRASE}[.! ]*$`, 'i');
export const PHRASE_SPLIT = /,? (?:and|then) /i;
export const FIRST_VERB = /^(?:commit|push|merge|delete|remove|deletion|publish|ship|release|land|(?:open|create|make) (?:a|the) (?:pr|pull request))(?![\w-])/i;
export const ANY_VERB = /\b(?:commit|push|merge|delete|publish|ship|release)(?![\w-])/g;
// a picked label that names its own act is judged by the pick readers alone; one that names none needs the question too
export const NAMES_ACT = /\b(?:commit|push|merge|delete|remove|publish|ship|release|land|pr|pull request)(?![\w-])/i;
// verbs with no object and no other word: 'commit', 'Commit and push'
export const LONE_VERBS = /^(?:commit|push|publish|ship)(?:(?: and|,) (?:commit|push))?[.! ]*$/i;
export const HEADER_ACT = /^(commit|push|merge|delete|deletion|publish|release|ship|pr)(?: gate)?\??$/i;
export const WH_QUESTION = /^(?:(?:and|so|but|then|now)[ ,]+)?(?:how|what|which|who|whom|whose|where|why|when)\b/i;
export const NEXT_STEP = /\bwhat(?:'s| is)? (?:next|now)\b|\bwhat (?:should|shall|do) (?:i|we) do (?:now|first|next)\b/i;
// typed words that hang the act on a condition or take it back ('yes but only the tests' is none)
export const CONDITION = /\b(?:not (?:now|yet|sure|certain)|unsure|after|once|until|unless|when|if)\b/i;
