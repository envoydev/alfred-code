// guard-ungated-commit-free-constants.mts - the closed sets guard-ungated-commit-free.mts reads an ask and its answer with.
// What a set does not hold opens nothing. What the hook is for: see guard-ungated-commit-command.mts.
const VERB = String.raw`(?:commit|(?:force[- ])?push|merge|publish|ship|release|land|(?:open|create|make) (?:a|the) (?:pr|pull request))`;
// paths listed behind 'the N files': each token holds a '.' or a '/', and only a space splits two, so it cannot backtrack
const PATH = String.raw`[\w@-]*[./][\w.@/-]*`;
const PATHS = String.raw`(?:(?: -|:| \()\s*${PATH}(?:(?:,| and)? ${PATH})*\)?)?`;
// what may follow the verb: nothing, or one of these
const OBJECT = String.raw`(?: (?:it|this|that|them|everything|all(?: (?:the )?(?:changes|branches|tags))?|(?:the )?tags|(?:the|these|those|this) (?:changes?|fix(?:es)?)|(?:all )?(?:the )?(?:\d+ )?(?:staged )?(?:files?|commits?|changes)${PATHS}|the (?:remote )?branch|(?:the )?(?:pr|pull request)(?: #?\d+)?|#\d+|each finished type|with the findings named|(?:the )?(?:release )?(?:version )?v?\d+\.\d+\.\d+|(?:the )?version numbers))?`;
// a deletion names a branch or a tag; which one is checked against the command
const DELETION = String.raw`(?:delete|remove)(?: (?:it|them|(?:the )?(?:(?:remote|local|merged) )?(?:branch|tag)(?: [\w./-]+)?|(?:the )?[\w./-]+(?: branch)?)(?: and [\w./-]+)*)?`;
// where an act goes is read by its verb (TARGET below): the shape only lets the words stand
const TAIL = String.raw`(?:,? (?:locally|now|too|only|then|please|on this machine|(?:on|to|from|into) (?:the )?[\w./-]+(?: branch)?|with the findings named|(?:with|and) (?:the )?tags))*`;
// the one branch a push or a merge names: any name but these words; the command reader then asks git whether it stands
const BRANCH = String.raw`(?!(?:the|branch|it|them|this|that|these|those|everything|all|tags|each|to|into|now|locally|on|only|too|then|please|with|version|back|rules|button|messages?|notifications?|commits?|changes?|files?|fix(?:es)?|pr|pull|v?\d+(?:\.\d+)*)(?![\w./-]))[\w./-]+`;
const NAMED = String.raw`(?:the )?(?:branch )?(?<BRANCH_GROUP>${BRANCH})(?: branch)?`;
const unnamed = (pattern: string) => pattern.replace('(?<BRANCH_GROUP>', '(?:');
const PUSHED = String.raw`(?:force[- ])?push ${unnamed(NAMED)}`;
const MERGED = String.raw`merge ${unnamed(NAMED)} into (?:the )?${BRANCH}(?: branch)?`;
const ONE = String.raw`(?:${DELETION}|${VERB}${OBJECT}|${PUSHED}|${MERGED})${TAIL}`;
const PHRASE = String.raw`(?<phrase>${ONE}(?:(?:,? and|,? then) ${ONE})?)`;
// nothing stands before the question in its sentence but a filler word: a clause before ':' or ' - ' makes it none
const LEAD = String.raw`^(?:(?:and|so|now|then|ok|okay|also)[ ,]+)?`;
const PERMIT = String.raw`(?:(?:should|shall|may|can) (?:i|we)(?: (?:now|also|then|just))?|(?:do|would) you want me to|want me to|would you like me to|(?:is (?:it|that) )?(?:ok|okay|fine)(?: for me)? to|ready to|do you allow me to)`;

// the permission questions, the whole asked sentence: 'Should I commit this?', 'Commit and push?', 'Release 3.29.0?'
export const PERMISSION_QUESTIONS: readonly RegExp[] = [
  new RegExp(String.raw`${LEAD}(?:${PERMIT} )?${PHRASE}\?$`, 'i'),
  new RegExp(String.raw`${LEAD}do (?:you allow|i have your (?:ok|okay|permission|approval) for) (?:this|the) (?<phrase>commit|push|merge|deletion|release)(?: now)?\?$`, 'i'),
  new RegExp(String.raw`${LEAD}i(?: will|'ll| am going to) ${PHRASE}[,.]? (?:is that )?(?:fine|ok|okay)\?$`, 'i'),
];
// a sentence before the asked one is context only where it hangs nothing on a condition
export const HANGING = /\b(?:if|when|once|after|unless|until)\b/i;

// the WHOLE typed answer is a request for the act: 'commit it', 'yes, push it now'
export const BARE_REQUEST = new RegExp(String.raw`^(?:(?:yes|yeah|yep|ok|okay|sure|please|now|and|then|just|go ahead(?: and)?)[ ,.!-]+){0,4}(?:(?:can|could) you (?:please )?)?${PHRASE}[.! ]*$`, 'i');
// an answer whose whole text is no request is these words alone, or a pull request number its question names
export const YES_WORDS: ReadonlySet<string> = new Set([
  'yes', 'y', 'yep', 'yeah', 'ok', 'okay', 'sure', 'agreed', 'approved', 'confirmed', 'fine', 'good', 'go', 'ahead', 'proceed',
  'do', 'it', 'this', 'that', 'all', 'both', 'everything', 'please', 'now', 'just', 'and', 'you', 'may', 'can',
]);
// the flags of a push the gate reads; any other holds it, since git also takes a long flag cut short ('--mirr')
export const KNOWN_PUSH_FLAG = /^(?:-[a-z]+|--(?:set-upstream|quiet|verbose|progress|no-progress|porcelain|dry-run|atomic|thin|no-thin|no-verify|force|force-with-lease|force-if-includes|delete|mirror|prune|all|branches|tags|follow-tags|repo|push-option|receive-pack|exec)(?:=.*)?)$/;
// the only git calls that may stand beside a push the question names: none of them moves what the push sends
export const BESIDE_PUSH = /^(?:push|commit|add|fetch|status|log|diff|show|rev-parse|rev-list|ls-files|describe|ls-remote)$/;
// a merge of a pull request that passes its branch's rules, and one in a repository written on the call
export const ADMIN_MERGE = /\bgh\b[^;&|\n]*\s--admin\b/;
export const MERGE_REPO = /\bgh\b[^;&|\n]*?\s(?:--repo|-R)[ =]?["']?([\w.-]+(?:\/[\w.-]+)+)/;
// what a deletion's question or its picked label holds, unless the words deny it
export const DELETION_WORD = /(?<!\b(?:not|no|never|don't|without)[ \t]+)\b(?:delete|remove)\b/i;
// 'push all', 'push all the branches to origin': what '--all' needs
export const PUSH_ALL = /\bpush all(?: (?:the )?branches)?(?= to |[.?! ]*$)/im;
// EVERY word of a typed request is one of these, or a branch, a remote or a pull request number that its question names
export const ANSWER_WORDS: ReadonlySet<string> = new Set([
  'to', 'yes','y', 'yep', 'yeah', 'ok', 'okay', 'sure', 'agreed', 'approved', 'confirmed', 'fine', 'good', 'go', 'ahead', 'proceed',
  'commit', 'commits', 'push', 'pushes', 'force', 'publish', 'merge', 'merges', 'delete', 'deletes',
  'do', 'it', 'this', 'that', 'them', 'both', 'all', 'everything', 'the', 'changes', 'fix', 'please', 'now', 'just', 'and', 'then', 'with', 'you', 'may', 'can',
  'locally', 'local',
]);

// the branch one part of a phrase names, and the branch it goes into
export const PUSH_PART = new RegExp(String.raw`^(?:force[- ])?push ${NAMED.replace('BRANCH_GROUP', 'name')}`, 'i');
export const MERGE_PART = new RegExp(String.raw`^merge ${NAMED.replace('BRANCH_GROUP', 'name')}(?: into (?:the )?(?<into>${BRANCH}))?`, 'i');
export const TARGET = / (?<prep>on|to|from|into) (?:the )?(?<to>this machine|[\w./-]+)/gi;
export const PULL_NUMBER = /(?:\b(?:pr|pull request) #?|#)(\d+)/gi;
export const PHRASE_SPLIT = /,? (?:and|then) /i;
// 'push develop and the tags to origin' is one part: the tags are no act of their own
export const TAGS_TOO = / (?:with|and) (?:the )?tags\b/g;
export const FIRST_VERB = /^(?:commit|(?:force[- ])?push|merge|delete|remove|deletion|publish|ship|release|land|(?:open|create|make) (?:a|the) (?:pr|pull request))(?![\w-])/i;
// a picked label that names its own act is judged by the pick readers; one that names none needs the question too
export const NAMES_ACT = /\b(?:commit|push|merge|delete|remove|publish|ship|release|land|pr|pull request)(?![\w-])/i;
export const NAMES_PUBLISH = /\b(?:push|merge|delete|remove|publish|ship|release|pr|pull request)(?![\w-])/i;
// verbs with no object, after filler words at most: 'commit', 'yes, commit', 'Commit and push'
export const LONE_VERBS = /^(?:(?:yes|yeah|yep|ok|okay|sure|please|now|just)[ ,.!-]+){0,4}(?:commit|push|publish|ship)(?:(?: and|,) (?:commit|push))?[.! ]*$/i;
export const WH_QUESTION = /^(?:(?:and|so|but|then|now)[ ,]+)?(?:how|what|which|who|whom|whose|where|why|when)\b/i;
export const NEXT_STEP = /\bwhat(?:'s| is)? (?:next|now)\b|\bwhat (?:should|shall|do) (?:i|we) do (?:now|first|next)\b/i;
// the flags of a push that do more than send one branch
export const FORCE_FLAG = /^(?:--force(?:-with-lease|-if-includes)?(?:=.*)?|-[a-z]*f[a-z]*)$/i;
export const DELETING_FLAG = /^--(?:mirror|prune)$/;
export const EVERY_BRANCH_FLAG = /^--(?:all|branches|mirror)$/;
export const TAGS_FLAG = /^--(?:tags|follow-tags|mirror)$/;
export const VALUE_FLAG = /^(?:-o|--push-option|--receive-pack|--exec)$/;
