// guard-stop-contract-left-constants.mts - the patterns that find a close's 'Left for you' section and the next step it names.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

/** what opens the section, its label included */
export const LEFT_HEAD_RE = /^\s*(?:[-*+]\s+|#{1,6}\s+)?\**Left for you\**(?:\s*\(\d+\))?\**\s*:/i;
export const NEXT_LABEL_RE = /^(?:\**[A-Z][\w' -]{0,30}?\**\s*:|\s*(?:[-*+]\s+)?\**(?:Done|Result|Progress|Leftovers|Not run|Deferred by you)\**\s*:)/;
export const ITEM_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+\S/;
/** a note in brackets that an act is over: filler ('none (git push origin main is done)') */
export const DONE_NOTE_RE = /\([^()]*\b(?:is|are|was|were|already|got) (?:done|fixed|finished|pushed|merged|released|landed)\)/gi;

const LEFT_NAME = String.raw`(?:Left for you|Leftovers)(?:[ \t]*\(\d+\))?`;
export const LEFT_LINE_RE = new RegExp(String.raw`^[ \t]*(?:#{1,6}[ \t]+\**${LEFT_NAME}\**[ \t]*:?|(?:[-*+][ \t]+)?\**${LEFT_NAME}\**[ \t]*:)(.*)$`, 'i');
export const NO_VALUE_RE = /^[*_ \t]*(?:(?:none|nothing|n\/a)\b|-[*_. \t]*$)/i;
export const LIST_LINE_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/;
// 'next step(s)' before is, are, a colon or a dash, 'Next:', 'Next, I'll', 'Still to do:', and a 'Next steps' heading.
export const NEXT_STEP_RE = /(?:^|[.!?;,]|\band\b)[ \t]*(?:[-*+][ \t]+)?\**(?:(?:(?:the|my)[ \t]+)?next steps?(?:[ \t]+(?:is|are)\b|\**[ \t]*(?::|[-\u2013\u2014](?=[ \t])))|next\**[ \t]*:|next,? i(?:'ll| will)\b|still to do\**[ \t]*:)/gi;
export const STEP_HEADING_RE = /^[ \t]*#{1,6}[ \t]+\**next steps?\b\**(?:[ \t]*\(\d+\))?\**[ \t]*:?/i;
// The user's step, not the run's: the sentence names them (the request they made aside), or the step opens with an act of theirs or 'no'.
export const USERS_WORD_RE = /\b(?:you(?:rs?|rself|rselves)?|the user)\b/i;
// A hand-off step is the user's only with its object: a pronoun, or a written thing - 'share the parser' is the run's own.
export const NOT_THE_RUNS_RE = /^(?:(?:none|nothing|n\/a|no|push|merge|publish|release|deploy)\b|(?:send|post|paste|share|forward)[ \t]+(?:(?:it|them|this|these)\b|(?:the|this|your)[ \t]+(?:draft|message|text|reply|report|summary|link|email|mail|note|post|update|announcement|letter)(?![\w-])))/i;
export const APPROVAL_WAIT_RE = /\b(?:wait(?:s|ing)?[ \t]+(?:for|on)|await(?:s|ing)?|needs?|pending)[ \t]+(?:your[ \t]+)?approval\b/i;
// How an item of the section opens when it is the run's own act: 'I'll fix', 'next I run', 'then stage 4', 'stage 4 comes next'.
export const NONE_LEAD_RE = /^(?:none|nothing|nada|n\/a)\b[^.;!?\n]{0,60}?(?:[.;!?]\s+|\s[-\u2013\u2014]\s+)/i;
export const OWN_OPEN_RE = /^(?:(?:and|so|now|then|after that),? )*(?:I(?:['\u2019]ll| will| am| still (?:have|need) to| (?:have|need) to| go on| continue| run| fix)\b(?! (?:wait\w*|blocked|stuck|not|hold|stop|leave|never)\b)|I (?!(?:need|have|want|can|could|would|will|am|don|did|was|do not)\b)[\w'\u2019]+\b[^.\n]{0,60}\bnext\b|next,? I\b|mine to do\b|still (?:to (?:do|run)|mine)\b|(?:stage|step|phase) [\w.]+,? (?:next|is mine)\b|(?:stages?|steps?|tasks?|phases?|parts?|batch(?:es)?) [\w.]+(?:(?: and | ?, ?| ?- ?)[\w.]+)*(?: (?:starts?|begins?|follows?|runs?|comes?|is|are) [^,;\n]{0,20}?\bnext\b| ?[.!]?$))/i;
// 'the tests, I run them now', 'the tests are mine to do'
export const OWN_TAIL_RE = /^[^,;\n]{0,40}(?:, I [\w'\u2019]+ (?:it|them) (?:now|next)\b|\b(?:is|are) (?:still )?mine to do\b)/i;
/** 'reply', 'say' or 'type' with a quote is the user's, whatever follows */
export const SAID_WORD_RE = /\b(?:reply|say|type)\b[^\n]{0,20}?["'`\u2018\u201c]/i;
// The bare 'stage 4' of 'then stage 4' needs its lead.
export const THEN_STAGE_RE = /^(?:and |so )?then (?:on to )?(?:stage|step|phase) /i;
// An act of the run's that waits for the user's ('I will watch the CI run after it') is no step of its own.
export const AFTER_USERS_RE = /\b(?:after (?:it|that|this|you)|once (?:you|it is|that is)|when you|until you)\b/i;
