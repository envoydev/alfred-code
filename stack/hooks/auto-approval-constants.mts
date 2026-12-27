// auto-approval-constants.mts - the words auto-approval-words.mts and auto-approval.mts read a message, a question and an answer by, and the labels of the flows' plan asks.
// Values only: it imports nothing and reads nothing at load.
export const PLAN_SPAN_RE = /\bPlan: `([^`\s]+)`/g;
// an answer that is a no, however it goes on
export const NO_ANSWER_RE = /^\s*(?:hold|no|not yet|not now|cancel|wait|later|stop|don'?t|do not)(?![\w-])/i;
// a question that asks for the build itself
export const ASKS_BUILD_RE = /^\s*(?:(?:shall|should|can|may)\s+(?:i|we)\s+)?(?:(?:now|also)\s+)?(?:start|build|dispatch|implement|begin|launch|approve|send\s+(?:the\s+)?(?:seats|agents))\b/i;
// The labels of the flows' plan asks that approve building through seats (a test reads them out of the skill files).
export const SEAT_LABELS: ReadonlySet<string> = new Set(['Approve - dispatch the agent seats', 'Approve - dispatch the seats one at a time', 'Approve and build',
  'Build as planned - dispatch the agent seats', 'Build as planned - dispatch the seats one at a time']);

// A message takes an approval back only where it takes back the plan or the build (auto-approval-words.mts).
const CLAUSE = String.raw`(?:^|[.!?;:,\n]| - |\b(?:and|but|then)\b)[^\S\n]*(?:(?:no|nope|ok|okay|yes|please|actually|just|now|so|let['\u2019]?s|can you|could you)\b[ \t,]*){0,4}`;
export const STOP_WORD_RE = new RegExp(`${CLAUSE}(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off)\\b`, 'gi');
// what may stand between the word and its object, then the words that leave it with no object or name the build's own
export const STOP_FILL_RE = /^(?:(?:right|now|here|there|please|immediately|today|tonight|tomorrow|on|off|all|of|for|a|an|sec|second|moment|minute|bit|the|these|those|my|our|current|whole|entire|running|remaining|other)\b[ \t]*|(?:this|that)\b[ \t]*(?=\w))+/i;
export const STOP_OWN_RE = /^(?:and|but|then|until|till|before|i|we|what|with|because|so|while|plan|build|builds|building|seat|seats|agent|agents|work|working|it|this|that|everything|implementation|implementing|dispatch|dispatching)$/i;
export const STOP_RES = [
  new RegExp(`${CLAUSE}(?:not yet|not now)\\b`, 'i'),
  // the run itself, with nothing after it that names another thing
  new RegExp(`${CLAUSE}(?:stop|hold|halt|pause|cancel|abort|end)\\s+(?:the|this)\\s+(?:(?:whole|current|entire)\\s+)?(?:run|task)(?=\\s*(?:[.!,;\\n]|$|(?:now|please|here|for now)\\b))`, 'i'),
  /^\s*(?:(?:no|nope)[ ,]+)?(?:no|nope|later|don['\u2019]?t|do not)\s*[.!]*\s*$/i,
  /\b(?:do not|don['\u2019]?t|never|not)\s+(?:\w+\s+)?(?:build|start|implement|dispatch|proceed|continue|begin|go ahead|run (?:it|that|the (?:plan|build|seats)))\b/i,
  /\b(?:go(?:ing)? back|tak(?:e|ing) (?:(?:it|that|my [\w-]+) )?back|back to the drawing board|scratch that|interrupted by user)\b/i,
  // 'never mind' or a changed mind about the approval, the build or the plan
  /\b(?:never ?mind|chang(?:e|ed|ing) (?:my|our) mind)(?: (?:about|on))? (?:(?:the|my|that|this) )?(?:approval|go[- ]ahead|yes|ok|okay|seats?|agents?|build(?:ing)?|plan|one)\b/i,
  /\b(?:undo|withdraw|revoke|retract)(?:ing)? (?:my|the|that|this) (?:approval|go[- ]ahead|ok|okay|yes)\b/i,
  /\b(?:drop|scrap)\s+(?:the|this|that|my)\s+plan\b|\bnot\s+(?:this|that)\s+(?:plan|one)\b/i,
  // a refusal of the approval or of the seats
  /\b(?:never|did not|didn['\u2019]?t|have not|haven['\u2019]?t)\s+approved?\b|\b(?:don['\u2019]?t|do not)\s+(?:use|send|spawn|launch)\s+(?:any\s+|the\s+)?(?:sub)?(?:seats?|agents?)\b/i,
  /\b(?:without(?:\s+(?:the|any))?|no)\s+(?:sub)?(?:seats?|agents?)\b|\bbuild (?:it|this) (?:yourself|in this session)\b/i,
];
export const CHANGE_RE = /\b(?:change|revise|redo|rewrite|rework|update|edit|amend|split)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:is wrong|needs)\b|\binstead\b[^.!?\n]{0,120}\bplan\b|\bplan\b[^.!?\n]{0,120}\binstead\b|\bchanges? needed\b|\b(?:add|put|include|append)\b[^.!?\n]{0,120}\b(?:to|in|into)\s+(?:the|this|that|my)\s+plan\b|\bplan\s+(?:misses|is missing|lacks)\b/i;
// 'never mind' takes nothing back only before a small named thing (branch re-review, rule F). A changed mind stops with no
// object or the build's own, and about another thing it is a change (branch review G3).
export const NEVER_MIND_RE = /\bnever ?mind\b/gi;
export const SMALL_THING_RE = /^(?:\s+about)?\s+(?:(?:the|that|this|those|these|my|your|a|an)\s+)?(?:(?:one|last|first|other|little|minor|small)\s+)?(?:lint(?:er)?(?:\s+warnings?)?|warnings?|typos?|colou?rs?|comments?|tests?|log lines?|format(?:ting)?)(?=\s*(?:[.,;:!?)\n-]|$|(?:for now|then|please)\b))/i;
export const CHANGED_MIND_RE = /\bchang(?:e|ed|ing) (?:my|our) mind\b/i;
// a message that only praises the plan, says it was read or asks to see it: the whole message, nothing beside it
export const ONLY_LOOKS_RE = /^\s*(?:(?:ok|okay|so|great|thanks|cool)\b[\s,.!-]*)*(?:(?:(?:that['’]?s )?(?:a )?(?:nice|good|great|solid|clear|excellent) plan|the plan (?:looks|is|seems|reads) (?:(?:very|really) )?(?:good|great|solid|fine|nice|clear)|i(?:['’]ve| have)? (?:just )?(?:read|seen|checked|reviewed) (?:the|your|this|that) plan|(?:(?:can|could) (?:you|i) )?(?:show|send|open|link|give|see)(?: me)? (?:the|your|this|that) plan(?: (?:page|file|link))?))(?:[\s,.!-]*\b(?:thanks|thank you|please))?[\s.!?]*$/i;
// a whole message that approves the plan
export const ONLY_APPROVES_RE = /^\s*(?:(?:ok|okay|yes|yeah|yep|great|good|perfect|thanks)\b[\s,.!-]*)*(?:(?:the |this |that |your )?plan(?: is|['\u2019]s)? approved|(?:i )?approved? (?:the|this|that|your) plan)(?:[\s,.!-]*\b(?:thanks|thank you|please))?[\s.!]*$/i;
// 'wait, what is in task 3?' is a question, as the ask gate reads it: the word that opens it is no stop. Behind that word
// only a question that opens with a question word holds nothing: 'wait, did I say yes?' is a stop.
export const ASKING_LEAD_RE = /^\s*(?:(?:wait|hold on|hang on)\b[\s,.!-]*)+(?=\S)/i;
export const LED_QUESTION_RE = /^\s*(?:what|which|where|when|how|why)\b(?:[^.!?;\n]|\.(?!\s))*\?\s*$/i;
// one plain question holds nothing; a stop or a change word makes it more than a question
export const QUESTION_RE = /^\s*(?:how|what|where|when|which|who|is|are|did|does|has)\b(?:[^.!?;\n]|\.(?!\s))*\?\s*$/i;
export const NOT_ASKING_RE = /\b(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off|drop|scrap|undo|withdraw|revoke|retract|back|mind|no|not|never|don['\u2019]?t|change|revise|redo|rewrite|rework|update|edit|amend|split|instead|wrong|add|put|miss(?:es|ing)?)\b/i;
// a go-ahead or an ask for the build; a question is neither
export const GO_RE = new RegExp(`${CLAUSE}(?:go(?: ahead)?(?=\\s*(?:[.!,]|$|(?:with|and|now|please)\\b))|(?:build|implement|dispatch|start)\\s+(?:it|this|them|plan|now|the (?:plan|build|seats|agents))\\b|build(?=\\s*(?:[.!]|$)))`, 'i');
// a word that resumes counts only with no object or the build's own: 'continue with the docs' is about the docs
export const RESUME_RE = new RegExp(`${CLAUSE}(?:go on|continue|carry on|resume|proceed)\\b`, 'gi');
// what may follow 'changed my mind' and a resume word before its object
export const ABOUT_LEAD_RE = /^(?:about|on)\b[ \t]*/i;
export const WITH_LEAD_RE = /^with\b[ \t]*/i;
export const PUTS_OFF_RE = /\b(?:tomorrow|later|tonight|next (?:week|time|session)|not now|not yet|when|after|once|until|till|before|if|unless)\b/i;
export const HALT_WORD_RE = /\b(?:stop|hold|wait|halt|pause|cancel|abort|kill|hang on|call off)\b/i;
export const NEGATED_HALT_RE = /\b(?:do not|don['\u2019]?t|no need to) (?:stop|wait)(?: now)?(?=\s*(?:[.!,;]|$))/gi;
// 'never mind' takes back the stop word before it
export const TAKEN_BACK_RE = /^[\s\S]*\bnever ?mind\b/i;
const FILLER = String.raw`(?:ok|okay|yes|yeah|yep|sure|please|pls|now|then|so|and|great|thanks|thank you|cool|fine|alright|good|nice|perfect|lgtm|looks good|sounds good|all good|do it|as planned|can you|you can|let['\u2019]?s|just)`;
const GO_VERB = String.raw`(?:go on|go ahead|go|continue|carry on|resume|proceed|keep (?:going|on(?: going)?)|build|implement|dispatch|start)`
  + String.raw`(?:\s+(?:it|this|them|that|working|building|where (?:you|we) left off|the work|the run|plan|the plan|the build|the seats|the agents))?(?:\s+with\s+[\w.'-]+(?:\s+[\w.'-]+){0,5}?)?`;
export const GO_CLAUSE_RE = new RegExp(String.raw`^(?:(?:${FILLER}|${GO_VERB})(?:\s+|$))+$`, 'i');
export const ONLY_FILLER_RE = new RegExp(String.raw`^(?:${FILLER}(?:\s+|$))+$`, 'i');
export const FILLER_ALL_RE = new RegExp(String.raw`\b${FILLER}\b`, 'gi');
// Rule J9b's restarts, a closed list: a stop reads them, a held plan never does.
const RESTART = String.raw`(?:pick it up (?:again|where (?:you|we) left off)|(?:get )?back to work|go for it|go on from there|go ahead and finish|start (?:again|over)|do task \d+ next|do the next task)`;
export const RESTART_CLAUSE_RE = new RegExp(String.raw`^(?:${FILLER}\s+)*${RESTART}(?:\s+${FILLER})*$`, 'i');
// beside the filler, a go verb stands somewhere: 'ok' or 'looks good' alone lifts nothing
export const GO_WORD_RE = /\b(?:go|continue|carry on|resume|proceed|keep|build|implement|dispatch|start)\b/i;
// a whole typed message that only says yes; an answer to an ask never counts by it
export const BARE_GO_RE = /^\s*(?:(?:ok|okay)[\s,]+)?(?:yes|approved|(?:yes[\s,]+)?do it)(?:[\s,]+please)?\s*[.!]*\s*$/i;
export const GO_WORDS: ReadonlySet<string> = new Set(['ok', 'okay', 'yes', 'go', 'on', 'ahead', 'continue', 'proceed', 'build', 'start', 'the', 'this', 'plan', 'with', 'it', 'now', 'please', 'looks', 'good']);
// the plan's page, file or ticks are not the plan as a thing to build
export const PLAN_PART_RE = /\bplan(?:['\u2019]s)?[ -](?:page|file|ticks?|status|progress|estimates?)\b/gi;
// 'pls stop' is a stop
export const SHORT_PLEASE_RE = /\bpl[sz]\b/gi;
// The last two of a person's words count by themselves only where the ask or the call was about the plan or the build.
export const BUILD_RE = /\b(?:plan|build(?:s|ing)?|seats?|agents?|implement(?:s|ed|ing|ation)?)\b/i;
// A bare stop word as the whole message names every act, whichever call it was typed against.
export const BARE_STOP_RE = /^\W*(?:stop|wait|hold(?: on)?|not yet)\W*$/i;
