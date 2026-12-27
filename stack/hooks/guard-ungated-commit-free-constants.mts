// guard-ungated-commit-free-constants.mts - the shapes guard-ungated-commit-free.mts reads an ask's answer with.
// What the hook is for: see guard-ungated-commit-command.mts.
const VERB = String.raw`(?:commit|push|merge|delete|publish|ship|(?:open|create|make) (?:a|the) (?:pr|pull request))`;
const OPENER = String.raw`(?:(?:yes|yeah|yep|ok|okay|sure|please|now|and|then|so|great|go ahead(?: and)?|go on(?: and)?)[ ,.!-]+){0,4}(?:(?:can|could) you (?:please )?)?`;
const OBJECT = String.raw`(?: (?:it|this|that|them|everything|all|the changes?|the (?:remote )?branch|the commits?|(?:(?:it|this) )?to [\w./-]+))?`;
const TAIL = String.raw`(?:[ ,]+(?:now|please|locally|only|then|too))*[.! ]*`;

// the WHOLE text is a request for the act: 'commit it', 'yes, push it now', 'Commit and push'
export const BARE_REQUEST = new RegExp(String.raw`^${OPENER}${VERB}${OBJECT}(?:(?: and| then|, and|, then) ${VERB}${OBJECT})?${TAIL}$`, 'i');
export const BARE_ACT = new RegExp(String.raw`\b${VERB}(?![\w-])`, 'gi');
export const HEADER_ACT = /^(commit|push|merge|delete|deletion|publish|release|ship|pr)(?: gate)?\??$/i;
export const WH_QUESTION = /^(?:(?:and|so|but|then|now)[ ,]+)?(?:how|what|which|who|whom|whose|where|why|when)\b/i;
export const DELETE_QUESTION = /(?:^|[,:;-] )(?:(?:should|shall|can|may) (?:i|we) |(?:do|would) you (?:want|like) (?:me )?to |want me to |ok(?:ay)? to |ready to )?(?:delete|remove)\b.*\b(?:branch|tag|origin|remote)\b/i;
