// guard-stop-contract-outward-constants.mts - the pattern parts of three outward acts: making a thing public, running on production, reading a credential.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// Rules G and J10. PUBLIC: a repository, gist, bucket or package and a verb that changes it, the thing itself the object.
// PRODUCTION: a migration, script, query, job, command, seed, backfill or server, only where the run is asked to run it.
// CREDENTIAL: a token or key the run is asked (with 'I', 'we' or 'OK to') to read or print; the keychain where the run
// reads, dumps, exports, opens or unlocks it.
const PUBLIC_VERB = String.raw`(?:mak(?:e|es|ing)|set(?:s|ting)?|chang(?:e|es|ing)|switch(?:es|ing)?|turn(?:s|ing)?|flip(?:s|ping)?|open(?:s|ing)?)`;
// 'the Repository class' and 'package-private' name code
const PUBLIC_THING = String.raw`(?:repo(?:sitor(?:y|ies))?|gists?|buckets?|packages?)\b(?!-|\s+(?:class(?:es)?|interfaces?|types?|methods?|patterns?)\b)`;
const PUBLIC_WORD = String.raw`public\b(?!\s+(?!(?:now|or|too|yet|today|again|on|for|so|and|instead)\b)\w)`;
export const OUTWARD_PUBLIC = [
    String.raw`\b${PUBLIC_VERB}\b[^.;?\n]{0,60}?\b${PUBLIC_THING}[^.;?\n]{0,60}?\b${PUBLIC_WORD}`,
    String.raw`\b${PUBLIC_THING}[\s\S]{0,80}?\bmak(?:e|es|ing)\s+it\s+public\b`,
];
const MAY_WE = String.raw`(?:\b(?:may|can|shall|should|do)\s+(?:i|we)\s+(?:\w+\s+){0,2}?|\bok(?:ay)?\s+to\s+)`;
// ... or the sentence opens with the verb
const ASKS_RUN = String.raw`(?:${MAY_WE}|\bwant\s+me\s+to\s+|(?:^|[.?!;:,\n][^\S\n]*)(?:(?:and|then|now|also|ok|okay|yes|please),?[^\S\n]+){0,2})`;
const RUNS = String.raw`(?:run|apply|execute|migrate|restart)`;
const RUN_THING = String.raw`(?:migrations?|scripts?|quer(?:y|ies)(?!\s+limit)|jobs?|commands?|seeds?|backfills?|servers?)\b`;
const ON_PROD = String.raw`(?:on|against|in|to)\s+(?:the\s+)?(?:live\s+)?prod(?:uction)?\b(?![- ](?:mode|build|config|like|ready|settings?|data|bundle|code|logs?)\b)`;
export const OUTWARD_PRODUCTION = [
    String.raw`${ASKS_RUN}\b${RUNS}\s+(?:(?:the|a|an|this|that|these|those|our|my|your|all)\s+)?(?:[\w.-]+\s+){0,2}?${RUN_THING}[^.;?\n]{0,40}?\b${ON_PROD}`,
    String.raw`${ASKS_RUN}\b${RUNS}\s+(?:the\s+)?prod(?:uction)?\s+${RUN_THING}`,
    String.raw`${ASKS_RUN}\b(?:migrate|seed|backfill|restart)\s+(?:the\s+)?prod(?:uction)?\b(?!\s+(?!(?:now|today|again)\b)\w)`,
];
// the token itself: not its expiry, count or place in the code
const SECRET_THING = String.raw`(?:token|(?:api|access|auth|secret)[ -]?keys?)\b(?!\s+(?:from|rotation|header|docs?|section|field|name|input|column|type|page|screen|expir\w*|count|length|lifetime|usage|limit)\b)`
  + String.raw`(?!\s+in\s+(?!(?:the\s+)?(?:keychain|terminal|console|logs?|chat|output|env(?:ironment)?)\b))(?![^.?!\n]*\bor\b)`;
const TAKES = String.raw`(?:read|print|cat|dump|export|open|unlock|get|fetch|look\s+up|use(?=[^.;?\n]{0,40}?\b(?:key|token|password|secret)s?\s+(?:in|from)\s+(?:the\s+)?keychain))`;
export const OUTWARD_CREDENTIAL = [
    String.raw`${ASKS_RUN}\b${TAKES}\b[^.;?\n]{0,60}?\bkeychains?\b`,
    String.raw`${MAY_WE}(?:read|print|echo|show|cat|dump)\s+(?:out\s+)?(?:(?:the|your|our|my|this|that|a)\s+)?(?:[\w-]+\s+){0,2}?${SECRET_THING}`,
];
