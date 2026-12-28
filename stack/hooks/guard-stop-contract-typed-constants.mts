// guard-stop-contract-typed-constants.mts - the patterns of a typed prompt: its quoted and pasted parts, a question, a request.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// A typed prompt's own words: a command's arguments, without pasted, quoted and fenced text, space runs joined. Each pattern
// here stops at its own opener, and a fence opens with its whole run of marks, so a long run of openers is linear.
export const PASTED_RE = /<pasted_content\b[\s\S]*?(?:<\/pasted_content\b[^>]*>|$)/g;
export const PASTE_BODY_RE = /<pasted_content\b[^>]*>([\s\S]*?)(?:<\/pasted_content\b[^>]*>|$)/g;
export const QUOTED_TYPED_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?(?:\1|$)|`[^`\n]*`|"[^"\n]*"|\u201c[^\u201c\u201d\n]*\u201d|\u2018[^\u2018\u2019\n]*\u2019|(?<!\p{L})'[^'\n]*'(?!\p{L})/gu;
// Long text in pieces that overlap, for a pattern whose cost grows faster than the text: every word stays read.
export const PIECE = 20000;
export const OVERLAP = 500;
// The user's own status or time question ('How much time is left?', 'Any ETA?') - read by the done-close's status-question release.
export const STATUS_QUESTION_RE = /\b(?:how (?:long|much (?:longer|time))|time (?:is )?left|eta|status|still (?:running|going|working)|done yet|how far)\b[^?\n]*\?\s*$/i;
// The user's own typed QUESTION, and nothing but one (session audit 2026-11-27 B12; the review of 2026-12-23): past a lead word
// ('so', 'but', 'well') each sentence opens with a wh-word, an auxiliary or 'can we' / 'could we', ends on '?' and orders no work.
// A request in question form ('could you fix the build?'), 'please ...' and 'Fix it, ok?' are the user's word for the work
// (the `communication` rule's section 3), so what is in doubt is no question.
export const TYPED_LEAD_RE = /^(?:\W*(?:so|but|and|ok|okay|well)\b)+\W*/i;
export const TYPED_OPEN_RE = /^\W*(?:what|why|how|where|when|which|who|is|are|was|were|do|does|did|have|has|(?:can|could|should|shall) we)\b/i;
// One sentence of a wh-word alone, or one whose verb follows it, asks without its '?' ('why does it fail').
export const TYPED_BARE_RE = /^\W*(?:what|why|how|where|when|which|who)(?:['\u2019]s)?(?:\W*$|\s+(?:is|are|was|were|do|does|did|has|have|can|could|should|would|will)\b)/i;
export const TYPED_ASKS_RE = /\?[^\p{L}\p{N}?]*$/u;
export const TYPED_ORDER_RE = /\b(?:can|could|would|will) you\b|\bplease\b|(?:[,;:]|\b(?:and|then)\b) ?(?:go|fix|run|add|build|write|make|update|remove|delete|push|commit|continue|check|show|tell|change|use|create|load|start|finish|apply|merge|test)\b|(?<!\b(?:to|i|we|you|they|should|would|can|could|does|did) )\bdo it[\s.!]*$/i;
export const TYPED_WH_RE = /^\W*(?:what|why|how|where|when|which|who)\b/i;
export const TYPED_REQUEST_RE = /^\W*(?:please\b|(?:can|could|would|will)\s+you\b|do\s+it\b)/i;
// A question in another script holds none of the English words below: a letter of that script before the closing mark says it.
// Every caller asks for a read-only turn too, so a request worded as a question keeps a turn that changed something judged.
export const OTHER_SCRIPT_QUESTION_RE = /(?!\p{Script=Latin})\p{L}["')\]\u300d\u300f\uff09]*\s*[?\uff1f\u061f]["')\]\u300d\u300f\uff09]*\s*$/u;
// The narrow reading, for the one release that asks for no read-only turn (the done close's 'typed-question'): the prompt's
// first word opens the question. A bare '?' at the end ('Anything left?') releases no done close that names a pending step.
export const TYPED_AUX_RE = /^\W*(?:is|are|do|does|did|have|has)\b/i;
// An ANSWER to a request for information, from a turn that changed nothing, reports the state and the steps the user
// asked for (audit 2026-10-11 SD10, session 5e550009: 'Show me the merge order as sentences' got a read-only git survey
// and a list opening on a ticket 'committed ... waiting for its PR'; the done-close block forced a 'Nothing is waiting
// on me' retry at 338k). The model's own next move, an approval hand-back or any changing call keeps the close judged.
export const INFO_PROMPT_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who|whose|is|are|was|were|does|do|did|has|have)\b|\?\s*$/i;
// A typed QUESTION is answered, whatever the turn wrote on the way (the user's ruling of 2026-10-20 on audit C03: 5e550084
// asked whether one task was the only one left for a sibling app, the turn sed-edited two card statuses, and the held
// answer became a 'What next?' ask answered 'Stop here', ~100k re-sent; 5e550012 drew 'I haven't understood what you want
// from me'). A request worded as a question ('can you fix it?') is an instruction and keeps the turn judged.
export const REQUEST_QUESTION_RE = /^\s*(?:please\s+)?(?:can|could|would|will)\s+you\b/i;
// THE OPEN DECISION MET WITH A QUESTION (2026-11-10, the user's report on 2.9.0, task-solve): a stop's ask answered through
// Other with 'Tell me what issues you have found here?', then rejected with 'Tell me about issues', then a typed 'why do
// you keep asking' - and each answer came back with the same ask attached, the last close held as a prose decision. The
// newest ask the USER settled (an answer or their rejection; a hook's denial decided nothing) is read: an option label
// picked closes it; Other text, the text given with a rejection, or the one typed message after it is the input, and a
// question there means the turn answers it and ends - the ask comes back when a later message picks, approves or says go
// on. Returns { text, fromRow (rows back from the newest), kind: 'other' | 'rejected' | 'typed', askText } or null.
// `guard-stop-contract:question` in ALFRED_CODE_HOOKS_OFF switches it off.
export const INFO_OPEN_RE = /^\s*(?:(?:please\s+)?(?:can|could)\s+you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who)\b/i;
