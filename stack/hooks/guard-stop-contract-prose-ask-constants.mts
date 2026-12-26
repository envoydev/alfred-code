// guard-stop-contract-prose-ask-constants.mts - the patterns of a decision put in prose, of a fresh-session offer and of a command handed to the user.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// The CLOCK the same offer is judged against in the AskUserQuestion branch (never in the Stop
// branch, which blocks). Context is not the only thing that makes a resume worth it: 63.5% of the
// audited collection's cache-read was paid under the 1M window's own trigger, and the flows' stop
// contracts already say 'spans hours, or resumes after an idle gap' - as prose, which slipped in 3
// of 3 bundles that tested it. Hours, not tokens, and `0` switches this route off. Since the idle
// offer's wait follows the prompt cache (usage audit 2026-11-03 U16, fresh-session.mts idleWait), the
// knob's default is 'follow the cache' - and this route keeps its own 2h then: it judges how long the
// SESSION has been open as well as its longest gap, and a 5m cache life would put the note on nearly
// every ask. An explicit hour count still sets both routes.
export const CLOCK_HOURS = 2;
// `/clear` is NOT in this list. It matched the token quoted as report CONTENT - a turn merely
// describing session hygiene ('every <=130k session opened with `/clear` + resumed from a file')
// silenced the offer at PEAK context (A/B replay: with the token exit 0, with the same sentence in
// prose exit 2). A report about session hygiene will always contain the words; only an OFFER counts.
// ...and a close that MENTIONS a fresh session is not a close that OFFERS one. Measured: a turn
// recommending a future audit of ITSELF 'from a fresh session' silenced its own overdue offer at
// ~561k, which then fired 9 messages and 5,080,000 cache-read later. So the exemption needs the
// phrase AND a continuation cue in the same sentence - the mandated resume block, or the offer to
// carry THIS work on somewhere else. Cues that merely recommend something ('worth', 'recommend')
// are deliberately NOT in the list: they are what the missed close was made of.
const FRESH_PHRASE = '(?:fresh session|new session|fresh chat)';
// `run` only as the imperative opening a clause ('Run `/x` in a new session', 5e550124) - the noun ('a separate run
// from a fresh session') recommends, like 'worth'.
const FRESH_CUE = '(?:continu\\w+|resum\\w+|carry(?:ing)? (?:it|this|on)|pick(?:ing)? (?:it|this|the work) up'
  + '|restart\\w*|hand(?:ing)? (?:it|this) (?:off|over)|paste|plan file|resume block|move (?:it|this)|switch(?:ing)? to'
  + '|(?<=^|[.!?:;,\\n]\\s{0,3})(?:please\\s+|just\\s+)?run\\b)';
export const FRESH_RE = new RegExp(`${FRESH_CUE}[^.!?\\n]{0,80}${FRESH_PHRASE}|${FRESH_PHRASE}[^.!?\\n]{0,80}${FRESH_CUE}`, 'i');
// Decision-shaped prose endings measured in the corpus. Deliberately narrow: a plain
// clarifying question is not matched - only the offer-and-wait shapes that stalled sessions.
// The object class admits a dot that is NOT sentence-ending (`\.(?!\s|$)`): the plain
// `[^.?!\n]` excluded every dotted path, so 'Want me to update CLAUDE.md?' and the same offer
// naming `.gitignore` / `package.json` / `settings.json` / `SKILL.md` all escaped the gate - the
// offers most likely to be made in THIS repo were exactly the ones it could not see (measured
// across the audited corpus). A dot followed by space or end still terminates, so the match
// cannot span a sentence boundary.
// `your call` carries a negative lookbehind for `not `/`never `: the bare token matched inside a
// NEGATION, so 'the closure is held here, not your call' - a sentence stating that nothing is
// being asked - was blocked as an ask (measured: one step-12 post-check, 174,321 cache-read on the
// retried turn). A negated 'your call' is the opposite of an offer, and this hook's own denial
// texts prescribe that phrasing.
// The IMPERATIVE offer is the same stall without a question mark: 'Confirm you want that dropped,
// or I can stash it instead' held a real decision for 11.5 minutes and matched nothing here, since
// every shape above is either a question or a hand-back idiom (measured). An imperative addressed
// to the user, and an 'or I can X instead' alternative, are offers - they wait exactly like a '?'.
// The measured additions (7 findings, 7 bundles, each tested FALSE against the regex as it stood):
//   - the model QUOTES its own token, so the literal `say go` missed `say 'go'` and `Say 'allowed'`
//     five times in one session while the user's anger visibly escalated. The quoted form lives in
//     the CLAUSE-anchored pattern below, over the tokens the corpus actually asked for ('go',
//     'yes', 'allowed', 'proceed').
//   - 'if you say yes', 'Say yes and I'll build it' - the conditional hand-back; 52s later the user
//     asked 'Have you implemented?'.
//   - 'tell me to push and I'll run the push gate first' and a bare '...then tell me.' - the
//     imperative hand-back with no qualifier. Both live in the CLAUSE-anchored pattern below.
//   - 'Or let me do it: ...' - the bulleted two-path offer with no question mark; the 'or i can X
//     instead' alternative added earlier did not reach it.
// The audit 2026-10-10 additions (C15, each line tested FALSE against the regex as it stood, then replayed over every
// turn-ending close in the audited bundles before it went in): the quoted hand-back token followed by its condition
// ('Say 'commit' when you want them committed.' - the user asked 64 minutes later whether anything was left, 5e550037);
// the conditional offer either way round ('If you want a real confirmation, I can re-check...', 'I can do it if you
// want.', 'I can run that manual check now if you want;', 'I can start the M2 plan ... whenever you want' - 5e550040,
// 5e550032, 5e550118); the two-path offer with no question mark ('I can draft a plan for #9 and #10 next, or go
// through...') and the recommendation with its alternative ('My recommendation is to skip a full triage ... Otherwise
// this parity scope can stop here.' - the user typed 'Do recommendation' 2 minutes later, 5e550102).
// ...and the front-loaded offer 'Next I can drive the wizard in the browser, or pull the attachment first.' (audit 2026-10-20
// C45, 5e550123 L275: a decision left in prose, answered 18 s later with no ask).
// ...and 'May I <act>?' and 'If yes, type go' (the user's ruling, 2026-12-21). Both skip a match inside a quote opened on its line,
// right after a report's 'says:' / 'asked,' / 'prompt:', or on a line that opens with '>' or '|': printed output and another
// party's question ask the user nothing.
export const PROSE_ASK_RE = /\b(say the word|say go|if you say (?:yes|go|ok|so)\b|just say so|or let me [a-z]|want me to (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|shall i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|should i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|(?<!\bnot )(?<!\bnever )your call\b|let me know (?:when\b|(?:if|whether)\s+(?:(?:i|we)\s+(?:should(?!\s+have\b)|shall)\b|to\b|you(?:'d|\s+would)\s+rather\b|you(?:'re|\s+are)\s+(?:happy|ok|okay|fine)\s+(?:with|for)\b|you(?:'d|\s+would)?\s+(?:want|like|prefer)\b|[^.?!\n]{0,120}?(?:\b(?:and|then)\s+i'?ll\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bbefore\s+(?:i|we)\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bshould\s+go\s+out\b)))|give me the word|tell me (if|when|whether) you want|tell me which\b|(?:tell|let) me (?:know )?(?:if|whether) (?:i|we) (?:should(?!\s+have\b)|shall)\b|confirm (you want|whether|if|that you)\b|or i can [^.\n]{0,60}\binstead\b|paste (this|that|it) and i'?ll|run this to unblock|i'?ll [^.\n]{0,60}(the moment|as soon as|once) you\b|worth your decision|say ['"‘’“”][^'"‘’“”\n]{1,24}['"‘’“”],? (?:when|whenever|once|if|and i)\b|if you(?:'d)? (?:want|like|prefer)\b[^.\n]{0,100}, i (?:can|could)\b|i (?:can|could) [^.\n]{0,100}\b(?:if|whenever) you(?:'d)? (?:want|like|prefer)\b|i can [^.\n]{0,80}\bnext,? or\b|(?<=(?:^|[.!?\n])\s{0,3})next,? i (?:can|could) [^.\n]{0,160}\bor\b|my recommendation is to\b[^\n]{0,240}\botherwise\b|may i (?<!(?:^|[\s(\[:])['"‘“`][^'"’”`\n]{0,80}may i )(?<!\b(?:asks|asked|says|said|wrote|writes|reads|prompts|shows|prompt)(?: (?:me|us|them))?[,:] may i )(?<!(?:^|\n)[ \t]{0,20}[>|][^\n]{0,300}may i )(?:[^.?!\n]|\.(?!\s|$)){0,120}\?|if (?<!(?:^|[\s(\[:])['"‘“`][^'"’”`\n]{0,80}if )(?<!\b(?:asks|asked|says|said|wrote|writes|reads|prompts|shows|prompt)(?: (?:me|us|them))?[,:] if )(?<!(?:^|\n)[ \t]{0,20}[>|][^\n]{0,300}if )(?:yes|so),? (?:type|reply|say|send) ['"‘’“”]?(?:go|yes|ok)\b)/i;
// A RETROSPECTIVE '(your call)' is a note about a decision the user already took, not an offer of
// one: 'Requirement recorded: 90% line coverage after exclusions (your call).' was blocked as an
// ask on a close that held no question at all (measured). The discriminator is narrow on purpose -
// the parenthetical AND a record verb in the same sentence - so a genuine 'keep both or drop one
// (your call)' still blocks.
// The closed `(your call)` was too literal: '(your call, environment-sensitive)' - the same
// retrospective note with one clause inside the parenthesis - was blocked on a close holding no
// question mark at all, and the forced retry cost 298,289 cache-read and ~6 minutes. The paren may
// carry a trailing clause; it still has to be a parenthetical beside a record verb.
export const RETRO_YOUR_CALL_RE = /\b(record(ed)?|noted?|logged|captured|set|chosen|decided|kept|applied|confirmed|excluded?|skipped|ran|run)\b[^.\n]{0,120}\(your call[^)\n]{0,60}\)/i;
// The imperative hand-backs, both anchored to a CLAUSE START, which is what keeps them off ordinary
// narration. Measured unheld: '...then tell me. From there I drive Task 4' (the user asked 'Why you
// stopped?' five minutes later) and 'tell me to push and I'll run the push gate first'. An offline
// replay over 348 real turn-ending closes in this account's transcripts is what set the two
// exclusions: without the clause anchor 'Did anything tell me to change how I read?' and 'the docs
// say yes to both spellings' block, and without the if/when/whether lookahead the closing courtesy
// 'Tell me if it happens again on 0.2.80' does - three false blocks bought for nothing, since
// 'tell me if/when/whether you want' is already an alternative above.
// The quoted token is the other measured half: the model writes its own hand-back word in quotes,
// so the literal `say go` saw none of the five asks it made in one session.
export const PROSE_ASK_CLAUSE_RE = /(?:^|[\n.;:,!?)\]-]\s*|\b(?:then|and|or|so|when|otherwise)\s+)(?:(?:just |please )?tell me\b(?!\s+(?:if|when|whenever|whether|why|what|how)\b)|(?:just |then )?say\s+['"‘’“”]?(?:go|yes|ok|okay|allowed|proceed|approved?)['"‘’“”]?\b)/i;
// loop-quality's two structural pauses - the run-start mode ask and the stage-close
// fresh-session ask - live in its SKILL.md as sentences, so the loop can word them as a statement
// that ends on no '?' ('Continue in a fresh session from the loops folder (recommended), or
// continue here.') and the question shape never sees them (improvement plan 2.5). Each needs the
// alternative offered, or a clause start, so a RECORD of the answer ('Mode: DELEGATED - the user
// chose to dispatch...', 'continue: fresh') and narration ('I'll close this stage once...') pass.
export const LOOP_ASK_RES = [
  /(?:^|[\n.;:!?]\s*)which mode\b/i,
  /\brun (?:the pipeline |it |this )?(?:inline|here|in (?:this|the current) session)\b[^.\n?]{0,80}\bor\b[^.\n?]{0,40}\bdispatch\b/i,
  /\b(?:inline|in this session)\s+or\s+(?:delegated|dispatch(?:ed)?)\b/i,
  /(?:^|[\n.;:!?]\s*)(?:shall i |should i |do we |ok to )?close this stage\b[^.\n?]{0,80}\bor\b/i,
  /\b(?:continue|resume|start) (?:in )?a fresh session\b[^.\n?]{0,100}\bor\b[^.\n?]{0,40}\b(?:continue|stay|keep going|carry on)(?: \w+){0,2} here\b/i,
  /\b(?:continue|stay|keep going|carry on) here\b[^.\n?]{0,60}\bor\b[^.\n?]{0,40}\b(?:a )?fresh session\b/i,
];
export const TYPED_VALUE_RE = /^\s+(?:the |your |its |their )?(?:[\w-]+ ){0,3}?(?:ids?|urls?|links?|paths?|ports?|e-?mails?|(?:ip )?address(?:es)?|hosts?|hostnames?|usernames?|account names?|error (?:messages?|output|lines?)|log lines?)\b(?![^.\n]*\bor\b)/i;
// A report of what could not be confirmed ('I couldn't confirm whether the cache was warm') asks nothing: a confirm-ask
// match with a negation earlier in its own clause is skipped (usage audit 2026-11-03 U06). The C15 offer shapes are not.
export const NEGATED_CONFIRM_RE = /\b(?:couldn['’]?t|can['’]?t|cannot|could not|did not|didn['’]?t|wasn['’]?t able to|not able to|unable to)\b/i;
// Steps the user is to do, closing on 'then tell me', 'let me know when ...' or 'tell me when it is done' (session audit
// 2026-11-27 B13, S05), are instructions, not a prose ask: the close line is read only as the LAST line of a reply that lists
// steps (a numbered or bulleted line) before it. A decision, an offer or a 'say go' earlier in the reply still asks.
// Only the three closings the audit named: 'then tell me' (bare), and 'tell me' / 'let me know' + when/once/after with a short
// tail ('when it is deployed', 'once it is in'). A tail that asks ('when you want me to', 'when to push', 'which', 'if I should',
// 'I can') is a decision put to the user, and holds.
const INSTRUCTION_ASK_TAIL = String.raw`(?![^.\n?]*\b(?:you (?:want|would like|need|prefer|wish)|would you|need me|i (?:should|shall|can)|we (?:should|shall|can)|which|whether|if)\b)(?![ \t]+to\b)[^.\n?]{0,60}`;
export const INSTRUCTION_CLOSE_RE = new RegExp(String.raw`(?:^|[.!?\n])[ \t]*(?:(?:and )?then,? (?:just )?(?:tell me|let me know)(?:[ \t]+(?:when|once|after)${INSTRUCTION_ASK_TAIL})?|(?:just )?(?:tell me|let me know)[ \t]+(?:when|once|after|as soon as)${INSTRUCTION_ASK_TAIL})[ \t]*[.!]?\s*$`, 'i');
export const INSTRUCTION_STEP_RE = /^[ \t]*(?:\d+[.)]|[-*])[ \t]+\S/m;
// A STEP ONLY THE USER CAN DO (feedback 2026-12-07, a publish under auto-run): a command that asks for their password, a
// login or a code they hold is handed over, not decided - a fenced command they run with Claude Code's `!` prefix, or in
// their own terminal. Its 'then say done' is no decision either: the hold turned that hand-off into an AskUserQuestion, and
// the user was asked four times around one password prompt. A question mark in the prose beside it still holds the close.
// Only the LAST fenced block counts, closing the reply (at most 400 characters after it), and only as a hand-off: every
// line a `! ` command, or the paragraph that introduces it naming their own terminal. The '?' test reads that paragraph
// and the text after the block, with inline code and URLs blanked ('`$?`', '/?setup=1' ask nothing). Fences pair as the
// close's `prose` pairs them, so a '~~~' block reads the same as a '```' one.
export const HANDOFF_FENCE_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[^\n`~]*\n([\s\S]*?)\1/g;
export const USER_RUN_RE = /\b(?:run|create|type|enter|execute|log\s?in|sign\s+in)\b[^.\n]{0,80}\b(?:in your (?:own )?terminal|with (?:the |a )?`?!`? prefix)\b|\bin your (?:own )?terminal\b[^.\n]{0,40}\b(?:run|type|enter|execute)\b/i;
export const QUESTION_NOISE_RE = /`[^`\n]*`|\bhttps?:\/\/\S+/g;
// ...and only a step the model's tools cannot do: a password, a login, a code or an interactive terminal named in the lead
// or the block ('run the tests in your own terminal' is the model's own step, review 2026-12-07).
export const USER_ONLY_RE = /\b(?:password|passphrase|sudo|log-?in|log\s+in(?:to|\s+to)|sign\s+in|2fa|otp|one-time|verification code|interactive|tty)\b|(?:^|\s)-it\b/i;
// Bash's own negation opens a line with '! ' too ('! grep -q password config.yml'), so a `!` block is a hand-off only where
// its lead speaks to the user: 'you' / 'your', or a run, type, enter, paste, execute or sign-in verb opening a sentence
// (deferred round 3, 2026-12-08). 'Run this check:' over a negation stays ambiguous and passes.
export const BANG_LEAD_RE = /\byou(?:r|rs)?\b|(?:^|[.!:;]\s+|\n\s*)(?:please\s+)?(?:run|type|enter|paste|execute|sign\s+in|log\s?in)\b/i;
// The hand-off's own wait for the user's report ('Then say 'done', and I run the import', 'tell me when it is done') is
// blanked before the prose-ask read; every other ask in the close is still read ('or tell me which registry you want').
export const USER_DONE_RE = /\b(?:(?:then\s+)?say\s+['"‘’“”]?(?:done|finished|ready)['"‘’“”]?|(?:tell|let)\s+me\s+(?:know\s+)?(?:when|once)\s+(?:it(?:'s|\s+is|\s+has)?|that(?:'s|\s+is)?|you(?:'ve|\s+have)?)\s+(?:done|finished|ran|run|created)\b)(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*(?:,?\s+(?:and|then)\s+I\b(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*)?/gi;
// A sentence that offers another choice right after the wait ('or' first, 'which takes a minute or two' is no choice) ('..., or 'skip' and I stop here', '- or to the private registry if
// you prefer') is a decision: its wait is kept for the prose-ask read.
export const USER_CHOICE_RE = /^\s*(?:,\s*)?(?:-\s+)?or\b|\bif you (?:prefer|want|like|rather)\b/i;
// 'tell me when you are in', 'then tell me you ...': a report of the user's own act. A clause that names an act or a choice of
// either side ('when you want it pushed', 'when you have signed in and I'll push') is not one.
export const OWN_ACT_CLAUSE_RE = /\b(?:(?:then\s+)?(?:tell|let)\s+me\s+(?:know\s+)?(?:when|that|once)\s+you|then\s+(?:tell|let)\s+me\s+(?:know\s+)?you)\b(?![^.?!\n]*\b(?:pick(?:ed)?|accept(?:ed)?|ch(?:oose|osen)|select(?:ed)?|review(?:ed)?|whether|i|i'll|we|me|it|want|would|wish|like|prefer|need|ready|happy|ok|okay|fine|approve|agree|decide)\b)[^.?!\n]*/gi;
// the most text that may stand after the hand-off's block
export const HANDOFF_AFTER_MAX = 400;
export const PAIRED_FENCE_RE = /((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?\1/g;
