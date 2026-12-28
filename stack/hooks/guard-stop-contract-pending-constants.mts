// guard-stop-contract-pending-constants.mts - the patterns of a close: its done word, its pending item, its hand-back, its claim.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// The tail of each auto-run hold text: a short second message would hide the answer the hold was about.
export const WHOLE_ANSWER = 'Send your whole last answer again with this fixed, as the last text of this turn: the user sees only the new message.';
// The tail of the parked list under a typed `present`, in place of PARKED_TAIL: somebody is there to answer the guard's prompt.
export const PARKED_TAIL_PRESENT = 'The user is present: run each act that is still needed again now, and the guard asks them with a prompt. Then print each at the end of that answer with what became of it: \'done\', \'you said no\' or \'not needed any more\'.';
// Where the hold asks for nothing to be fixed: a question was already answered, and that answer must still end the turn.
export const ANSWER_AGAIN = 'The last message of this turn holds that whole answer again, with the close where you print one: the user sees only the new message.';
// A hold whose next step is a question to the user: the question would be the last thing on screen.
export const ANSWER_BEFORE_ASK = 'Put your whole last answer again as text right before the question, in the same message: the user sees only the new message.';
// A 'Left for you' value that names nothing, read without its marks: it opens with a none word, and no 'but' or 'except' and
// no named act, an outward verb with its object, follows ('All done but the push' is no empty value). 'the push', 'nothing to
// push', 'nothing waiting' and 'no action needed from you' name no act.
export const LEFT_MARKS_RE = /[`'"\u2018\u2019\u201c\u201d()[\]{}*_.\u2013\u2014-]+/g;
export const LEFT_EMPTY_RE = /^(?:none|nothing|nada|n ?\/ ?a|not applicable|no (?:open )?(?:items?|points?|tasks?|steps?|acts?)|no decisions?(?: needed)?|no action(?: needed)?|0|all clear|all done)\b(?![\s\S]*?(?<!\b(?:the|this|a) )\b(?:but|except|apart from|besides|other than|wait(?:s|ing)? (?:on|for) (?!your?\b)|(?:push|merge|publish|release|deploy|set|add|approve|confirm|reply|say|type|sign(?: in)?|log in|choose|pick|decide|send|post|paste|run|rotate|create) (?!(?:is|are|was|were|needed|required|yet|to|from|for|on|here|now|by|of|or|and|in)\b)[\w~/]))/i;
export const LEFT_ADVICE = 'Write such a \'Left for you\' line as \'<act> - needs your OK: reply "<exact words>"\'.';
// A close with NO question of any shape: the named step is done and a next action sits
// un-taken, stated as fact. Measured in 4 projects - the user answers it with 'are you
// finished?' after 2-22 minutes, so the shape is a stop, not a status line. Both halves must
// hit: something finished, and something still pending on the user or on a running job.
// `pushed` (audit 2026-10-10 C15, 5e550032: 'I pushed the change to origin/develop ... Not run: the card's manual check'
// read no done word) - a negated or un- form is no report of one. A check that `passed` and the resume close's 'saved for a
// fresh session' (hooks review 2026-10-16): with negated done words read as negations (NEGATED_DONE_RE), 'The full gate
// passed ... Nothing is committed; the diff stays uncommitted for your review' and the resume close printed with no fresh
// pick had read as done only through their 'Nothing is committed'.
// `complete` inside 'auto-complete' names a feature, not a report (retune 3.7.1: a report about a merge's 'arm
// auto-complete' read as a done step and held a wait on three running reports). A first-person perfect or past of a work
// verb ('I've written the fix', 'I added the audit line') is the judge's 'a file written, a fix landed': with the when /
// once frame and a quoted label read for what they are (FUTURE_DONE_RE, QUOTED_SPAN_RE), the done half lost the accidental
// done words that had carried such closes - C15's measured stall (5e550038) among them. Over the whole corpus the verbs
// hold 24 closes the old reading passed, about 13 of them stalls by the judge's criteria.
export const DONE_RE = /\b(done|(?<!\bauto-)complete[d]?|finished|committed|landed|green|all tests pass|ready|(?:gate|checks?|suite|tests?|build|review|verification|lint|ci)\s+(?:(?:has|have|all)\s+)?passed|saved for a fresh session|(?<!\b(?:not|nothing|never)(?: (?:yet|is|was|been|has been|got))? )(?<!\bun-?)pushed|(?:I|we)(?:(?:'ve|\u2019ve| have)\s+(?:now\s+|just\s+|also\s+)?(?:written|fixed|added|updated|made|applied|implemented|changed|built|wired|created|rewritten)|\s+(?:just\s+|also\s+|then\s+)?(?:wrote|fixed|added|updated|applied|implemented|changed|built|wired|created|rewrote)))\b/i;
// `next steps?`: the plural is what a mandated close header actually reads ('Next steps:'), and the
// singular-only pattern let every card carrying it past the gate (measured: the doneClose check
// could not fire on the one shape it was written for). `when you say so` is the same hand-back the
// prose branch knows as 'just say so' - measured on 'everything is staged and ready to commit when
// you say so', which stalled 2h20m and then re-cached 146.8k.
// `remains` only in its pending forms ('what remains', 'remains to be done'): the bare verb read a status line as a
// stall - 'Done - `playwright-chrome` removed; only `sentry` remains.' was blocked (a 2.1.7 session audit).
// The audit 2026-10-10 additions (C15): a check that never ran - 'not run' as a LABEL only, since 'was not run (your
// call, ...)' records a decision already taken - and the open item a close names ('Not run: the card's
// manual check', 'The only open item ... never ran', 'closing public port 8080 is still put off', 'Your invite diff is
// still held for review' - each passed, and the user asked 'have you started?' or 'is everything finished?' after it,
// 5e550038, 5e550032), and the run-state words a close uses for its own seats ('Three agents are still building',
// 5e550039 - a wait like 'still running', see RUNNING_ITEM_RE).
// ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): the Ukrainian halves decided 4 things in 4 weeks, 2 of them
// false blocks. A close in any other language is not judged here - its neutral signals (the close labels, a closing '?',
// the ask rule, the background registry) still are - and the markers this hook reads stay English
// whatever language the answer is in (alfred-interaction.md).
// 'that / which remains' is pending only where it opens a clause ('- that remains before the PR') or follows a work noun
// ('the steps that remain'): after any other noun it is a relative clause describing a state (retune 3.7.1: 'the 4 GB limit
// that remains is marked' held an explainer page's close).
// Retune 3.7.1 widened the half with two owed items a finished-sounding close left (2 corpus closes held right, both
// passed): a found issue left 'not fixed' ('Review: one minor issue, not fixed'), and a check 'still red' after the work.
// 'it / this / they never ran' describes old code ('the condition was inverted, so it never ran'), never an open check.
export const PENDING_RE = /\b(not pushed|nothing pushed|awaiting|waiting (on|for)|still (?:running|building|working|going)|pending your|next steps?|(?:what|still) remains?|(?<=(?:^|[.;:!?\n]\s*|\s[-\u2013]\s))(?:that|which) remains?|(?:work|steps?|items?|tasks?|things?|parts?|pieces?|bits?|fix(?:es)?|changes?|todos?) (?:that|which) remains?|remains? (?:to|open|pending|outstanding|undone|unpushed|uncommitted)|left to do|yet to|whenever you|when you'?re ready|(when|whenever|once) you say so|un-?pushed|not (?:yet )?(?:run|verified)(?=\**\s*[:\u2013-])|(?<!\b(?:I|it|this|they) )never ran|still open|still held for (?:your )?review|(?<!\bno )(?<!\bzero )open items?|put off|(?:issues?|findings?|bugs?|problems?|defects?|gaps?)\b[^.\n;:]{0,40}?\b(?:not|never|left un|still un) ?fixed|(?:checks?|tests?|specs?|suites?|builds?|ci|gates?)\b[^.\n;:]{0,30}?\bstill (?:red|failing|broken))\b/i;
// A done word under a negation reports nothing done (hooks review 2026-10-16: 5 of 20 sampled done-close blocks read
// 'Nothing is committed', 'isn't committed', 'nothing gets pushed', 'Nothing is committed or pushed' as a done report -
// DONE_RE's own lookbehind guards only `pushed`, after a short list). Blanked on the DONE half alone (doneProse): the
// pending half keeps 'not pushed', which is its item ('Committed, not pushed' stays a stall).
const DONE_WORDS = 'committed|pushed|merged|landed|done|finished|complete[d]?|ready|green|passed';
export const NEGATED_DONE_RE = new RegExp(`\\b(?:not|nothing|never|neither|nor|(?:is|are|was|were|has|have|had|did|do|does|wo)n['\u2019]t|before anything)\\b(?:\\s+[\\w'\u2019]+){0,2}?\\s+(?:${DONE_WORDS})\\b(?:\\s+(?:or|nor|and)\\s+(?:${DONE_WORDS})\\b)?`, 'gi');
// The retune of 3.7.1 (the user's ruling: keep the regex, cover more; a labelled corpus of real closes, counts in
// docs/stop-done-regex-v2-evidence.md). A done word in a FUTURE or CONDITIONAL frame reports nothing done: a hand-off
// whose only done word sat in 'tell me when it's done', 'once the CI run is green', 'before stamping Completed' or 'I'll
// mark the task done' was held as a done close (5 corpus closes, each a wait or a hand-off with no step done). The frame
// runs to the clause's end - punctuation stops it, so 'after the fix, the suite passed' still reports.
export const FUTURE_DONE_RE = new RegExp(String.raw`\b(?:when(?:ever)?|once|after|until|till|before|if|as soon as)\s+(?:[\w'\u2019.-]+\s+){0,5}?(?:${DONE_WORDS})\b|\b(?:I(?:'ll|\u2019ll| will| would|'d)|we(?:'ll| will)|then)\s+(?:then\s+)?(?:mark|stamp|set|flag|move|call)\b[^.\n;]{0,60}?\b(?:${DONE_WORDS})\b`, 'gi');
// ...and one about work before this turn ('its run finished green long ago, so it needs nothing') reports nothing done here.
export const EARLIER_DONE_RE = new RegExp(String.raw`\b(?:${DONE_WORDS})\b(?:\s+[\w'\u2019-]+){0,2}?\s+(?:long ago|earlier(?: today| on)?|yesterday|last (?:night|week|time|session))\b`, 'gi');
// ...and a done word inside single quotes is a label or quoted output, not the close's own report (a picked option
// 'Wait for green, then push' read as a green report). An apostrophe inside a word opens no quote.
export const QUOTED_SPAN_RE = /(?<![\w'\u2019])'[^'\n]{1,200}'(?![\w'\u2019])/g;
// DONE_RE and PENDING_RE judge PROSE, and three measured false positives came from reading
// something else. A block costs the whole turn, so the two halves are tested against a SCRUBBED
// copy of the close:
//   - an inline code span is payload, not talk;
//   - a PATH is not a claim: '/health/ready' made DONE_RE read a readiness report into an endpoint
//     list;
//   - a NEGATION says the opposite of a pending item: 'Nothing I started is still running' was read
//     as a stall and blocked a genuinely clean close at ~505k context - one extra round trip, ~1.01M
//     tokens, the most expensive single false positive in the audited collection.
// Only the matched span is removed, so a real pending item later in the same sentence still counts. 'nothing is unpushed or
// uncommitted' is a negation too (hooks review 2026-10-16) - read only right after its 'nothing', so 'Nothing is committed;
// the diff stays uncommitted for your review' keeps its hold line.
export const NEGATED_PENDING_RE = /\b(?:nothing|none of (?:it|them|those|the \w+)|no (?:jobs?|tasks?|runs?|steps?|work|processes?|background work))\b[^.\n]{0,60}?\b(?:is|are|'s|remains?|stays?)\s+(?:still\s+|currently\s+)?(?:running|executing|pending|waiting|queued|in progress|outstanding|left|open)\b(?:\s+(?:on|from|for)\s+(?:you|your side|me|my side|my end|the user)\b)?|\bnothing(?: else)?(?: is| are|'s)? (?:left )?(?:un-?pushed|uncommitted)\b(?:\s+(?:or|nor|and)\s+(?:un-?pushed|uncommitted)\b)?|\bno longer (?:running|pending|waiting|queued|in progress)\b|\bno (?:open |further |more |other )?next steps?\b/gi;
// Output an earlier step printed, quoted in the close (doneBase's pending half, audit 2026-10-20 H9): a single-quoted span
// (an apostrophe inside a word opens none), and a parenthetical right after a sha or a code span.
export const QUOTED_OUTPUT_RE = /(?<![\w'])'[^'\n]{1,200}'(?![\w'])|`[^`\n]*`\s*\([^()\n]{0,80}\)|\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b\s*\([^()\n]{0,80}\)/g;
export const WAITER_RE = /\b(will notify|notify (on|when)|i'?ll (report back|update you|come back|merge|check)|report back|monitor is armed|watching (it|the run|for)|in the background|backgrounded|on completion|when it (finishes|completes|goes green|lands))\b/i;
export const NOTHING_PENDING_RE = /\bnothing(?: (?:else|more))?(?: is)? pending (?:on|from) (?:me|my side|my end|this run|the run|this turn)\b/i;
// ...and the disclaimer is no exit when the same close names an act the USER still owes: 'Nothing is pending on my side ...
// the two open items wait on the customer's ids and on your device run' stood, and the user came back 25 minutes later to
// ask why the device check was theirs (audit 2026-10-10 C15, 5e550071).
export const OWED_BY_YOU_RE = /\byour (?:own |manual |device |local )?(?:run|check|test|verification|device run)\b|\bon your side\b|\byou (?:need|have|still need) to\b/i;
export const DECISION_OFFER_RE = /\b(?:your call|up to you|over to you|say the word)\b/i;
// A close that hands the user a finished deliverable to send, post or paste ('copy below', 'ready to send', 'paste it into
// the thread') - field fixes W2.1. It is no pending decision: its clause may carry the next step ('Next step: paste it into
// the thread') and a send or post line ('Send it whenever you like'), and nothing else may stay pending beside it.
export const DELIVERABLE_HANDOFF_RE = /\b(?:copy (?:it |this |that )?below|ready to (?:send|post|paste)|paste (?:it|this|that) into|the (?:draft|text|reply|message|note) is below)\b/i;
export const HANDOFF_ACT_RE = /^\W*(?:then |and |now )?(?:send|post|paste|copy|share|forward) (?:it|this|that|them|the [\w-]+)\b/i;
export const HANDOFF_TIMING_RE = /\b(?:whenever|when|once) you(?:'re| are)? (?:ready|like|want|wish|please)\b/gi;
// The close is a status line over that work only when every pending item it states is a WAIT on running work -
// 'still running', 'waiting on / for', 'awaiting' - and none is a step (a next step, what remains, what is left, a
// hand-back). A wait whose object is the user ('awaiting your go-ahead', 'waiting on you') is a hand-back whatever
// else is running, and 'nothing reports' names no waiter (review B2: under any live work 21 of 27 true stalls passed,
// among them 'The refactor is done and the dev server is running. Next step: ...' and 'The review agent is queued;
// next step is task 5.', whose pending item is a step, not the running work).
// A WAIT is on the running work only when it names that work (review re-verify N-B2): of the first 6 words after
// 'awaiting' / 'waiting on / for', an approval-shaped noun makes it a hand-back
// ('awaiting approval to commit', 'waiting for the go-ahead'), and only a work noun makes it
// a wait ('waiting on its report', 'awaiting its verdict') - a wait the lists do not know blocks, the safe side.
// 'still running' stays a wait. A hand-back also says so outright: 'tell me', 'let me
// know', 'your call', 'up to you', or a wait on 'you' / 'your'.
// Re-verify 3 R3-m2 adds the hand-backs no list named ('over to you', 'the push is yours', 'your move'), and R3-m3 narrows 'tell me' / 'let me know' to the imperative -
// opening a clause or after 'please' / 'just' / 'and' - since 'the verifier will tell me if anything is off' reports.
export const HANDBACK_RE = /\b(?:awaiting|waiting (?:on|for)) (?:you|your|the user'?s?)\b|\bnothing reports\b|(?:^|[.!;:,(]\s*|\n\s*|\s[-\u2013]\s+|\b(?:please|just|and|so|then)\s+)(?:tell me|let me know)\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b))|\b(?:your call|up to you|over to you|on you|(?:is|are|'s) yours|yours to|your (?:move|court|signal|nod|turn)|ping me\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b)))\b/i;
export const APPROVAL_WORDS = /\b(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|call|choice|pick|permission|feedback|instructions?)\b/i;
// forks, subagents and workers are the async agents by another name ('Waiting on the other 3 forks', 5e550073); a
// seat's fixes and checks are its work too ('Still waiting on the libs/ui fixes and the cheat check', hooks review
// 2026-10-16, 5e550144); a seat set's checkers and a background poll's daemon too ('Still waiting on 5 of the 9
// checkers', 'waiting on the Docker daemon' over a running poll - audit 2026-10-20 C02, 5e550080, 5e550016)
export const WORK_WORDS = /\b(?:tracks?|forks?|subagents?|workers?|designers?|diagnosers?|analy[sz]ers?|resolvers?|gatherers?|plans?|findings|digests?|agents?|reviews?|reviewers?|implementers?|verifiers?|auditors?|seats?|jobs?|runs?|builds?|tests?|suites?|ci|pipelines?|workflows?|deploys?|reports?|verdicts?|results?|notices?|watchers?|monitors?|packages?|fix(?:es)?|checks?|checkers?|daemons?|it|its|them|their)\b/i;
export const RUNNING_ITEM_RE = /^(?:still (?:running|building|working|going))$/i;
// A hand-back needs no pending word (re-verify 2 R2-B1): 'Push when you approve', 'I need your go-ahead', 'awaiting a
// review from you', 'waiting for it to be approved', 'Confirm and I push' each hand the next act to a person. The
// real closes' own disclaimer ('Nothing needs your decision') is scrubbed first, and so is a negated one ('not your call').
// Retune 3.7.1: so is a FUTURE stop gated on work in flight ('Once the plan passes, I'll stop for your approval' over a
// running reviewer, 1 sampled close) - the ask is announced for a later turn, not handed over in this one.
export const NO_HANDBACK_RE = /\b(?:once|when|after|as soon as)\b[^.\n;]{1,80}?,?\s*I(?:'ll|\u2019ll| will) (?:stop|pause|come back|return|ask)(?: you)?(?: once)? (?:for|to ask for|with|to)\b[^.\n;]*|\b(?:nothing|no (?:[\w-]+ )?(?:decision|input|action|answer)s?)(?: (?:else|more))? (?:needs?|requires?|is (?:needed|required|pending|owed) (?:from|of|on)|(?:is |are )?wait(?:s|ing)? (?:on|for)) (?:you|your)\b[^.\n;]*|\b(?:not|never) (?:your|the user'?s) (?:call|decision|choice)\b/gi;
// A possessive is a hand-back only before an APPROVAL noun that heads its phrase (re-verify 3 R3-m3): 'your test
// suite', 'your input handling' and 'your review checklist' name the project's things, 'your approval to push' asks.
// 'by the user' asks only after an approval passive ('approved by the user', never 'requested by the user'), and a
// sentence-initial 'Confirm' / 'Pick' only as a word ('Pick-up of task 4' reports).
// Retune 3.7.1: 'your own <noun>' hands back only an act ('your own run / check / test'), never a thing ('your own login no
// longer plays the sound', 'Your own hooks ... survived' - 2 corpus closes held), and an approval noun heading a label
// ('**Your new instruction:** recorded') is a record, not an ask (1 close); so is one after 'following' / 'per' / 'given'
// ('Following your answer (...), managers and admins see the same list' held a finished run - 1 close).
// The leading look-ahead and the '\n' alternative's look-behind keep it linear over runs of spaces and of newlines.
export const PERSON_ASK_RE = /(?=[yt])(?<!\b(?:following|per|given|using|based on|according to)\s+)\b(?:your|the user'?s)\s+(?:[\w-]+\s+){0,2}?(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|choice|pick|permission|feedback|instructions?|say-?so|word|call|signal|nod|look|move|turn|court)\b(?!\s+(?!(?:to|before|on|for|and|or|so|then|is|was|are|were|first|here|now|please|in|at|from|with|by|if|when|once|after|of|i)\b)[a-z])(?![*_]*\s*:)|\byour manual\s+[\w-]+|\byour own\s+(?:[\w-]+\s+)?(?:runs?|checks?|tests?|testing|verification|reviews?|calls?|decisions?|steps?|actions?)\b(?![*_]*\s*:)|\b(?:for|after|pending|until) your (?:review|look|check|test(?:ing)?)\b|\bfrom (?:you|the user)\b|\b(?:approved|confirmed|signed off|reviewed|decided|authori[sz]ed|accepted|ok'?e?d) by (?:you|the user)\b|\b(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|review|sign|give|agree|check|test|ok|look|read|see)\w*|\bwhen(?:ever)? you(?:'re| are) ready\b|\bsay the word\b|(?:^|[.!;:]\s+|\n(?<!\n[^\S\n]*\n)\s*)(?:please\s+)?(?:confirm|approve|decide|choose|pick)(?![-\w])|\byou (?:need to|have to|should|can|may|must) (?:approve|confirm|decide|review|sign|check|test|run|merge|push)\b|\bto be (?:approved|reviewed|confirmed|signed off)\b|\b(?:them|it) to (?:approve|sign|confirm|review)\b|\bI need (?:your|you|a|an|the) (?:[\w-]+ )?(?:approval|go-?ahead|sign-?off|confirmation|decision|answer|ok|okay|input)\b/i;
// A pending act handed over in the imperative or the infinitive (re-verify 3 R3-m2): a clause that OPENS on the act
// verb, followed by what the act takes ('Push once you have looked it over', 'Merge when ready'), is the user's to do -
// the model's own future is 'I push'. A compound noun ('Merge
// conflicts resolved', 'Release notes updated') opens on no act.
export const OPEN_ACT_RE = /(?:^|[.!;:,]\s+|\n\s*|\s[-–]\s+)(?:please\s+|just\s+)?(?:push|merge|commit|deploy|release|ship|publish)\s+(?:it|this|that|them|the|to|when|whenever|once|after|if|on|now|as soon)\b/i;
// A past report is no hand-back ('Pushed after your approval.'): a clause opening on
// the act or a done verb in the past is blanked before the future-frame read (re-verify 3 R3-M2).
// A match starts at a whitespace run's head, or at its first newline after a match that took the spaces before it, never
// at each of its characters: that was quadratic. Group 1 is what stands before the clause and is kept.
export const PAST_REPORT_CLAUSE = /(?:(?<!\s)|(?=\n)(?<=\S[^\S\n]*))((?<=^|[.!?;:,])|(?<=\s[-–])\s|(?=\n)(?<=(?:[.!?;:,]|\s[-–]\s)[^\S\n]*)|[^\S\n]*\n)\s*(?:(?:I|we|it)\s+)?(?:(?:have|has|had|was|were)\s+)?(?:pushed|merged|committed|deployed|released|shipped|published|landed|opened|created|applied|finished|completed)\b[^.!?;\n]*/gi;
// A list of decisions already taken is a record, not a hand-off (hooks review 2026-10-16, 5e550145): an auto-mode close
// listed the options it picked - 'Decisions auto-mode made for you:' over '- Commit: commit now.' - and OPEN_ACT_RE read
// the picked label as a commit handed to the user. A line naming decisions AND a past verb opens the record, and the
// list items under it are blanked up to the first line that is not one. A heading still owing them ('Decisions to be
// made:', 'Decisions still open, made by you:') opens none.
// Retune 3.7.1: the auto-mode closes' own headings name the record without both words ('Auto-mode answers:', 'Picked
// automatically (auto-mode):', 'Questions taken on the recommended option while you were away:'), and a picked 'Next step ->
// close' under them held a finished run (2 corpus closes) - so an auto-answer word beside an auto marker opens one too.
export const DECISION_RECORD_RE = /^[ \t]*(?=[^\n]*(?:\b(?:decisions?|choices?|answers?|questions?)\b[^\n]*\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b|\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b[^\n]*\b(?:decisions?|choices?|answers?|questions?)\b|\b(?:auto-?mode|automatically|auto)\b[^\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^\n]*(?:\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b))[^\n]*\n(?:[ \t]*(?:[-*\u2022]|\d+[.)])[^\n]*(?:\n|$))+/gimu;
// ...and the same record held INLINE on one labelled line ('- **Answered automatically under auto-mode:** build in this
// session, ..., commit now', 1 corpus close): the label names the record, the picks follow its colon.
export const DECISION_RECORD_LINE_RE = /^[ \t]*(?:[-*+\u2022][ \t]+|\d+[.)][ \t]+)?(?:\*\*|__)?(?=[^:\n]*(?:\b(?:auto-?mode|automatically|auto)\b[^:\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^:\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^:\n]*\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b)[^:\n]{1,80}:[^\n]*/gim;
// What the pending half reads no further (retune 3.7.1, each from corpus closes the regex held and the labels release):
//   - open items carried over from before this turn ('Still open from earlier: ... not pushed', 'These remain open from
//     before:' over a list) - a record of a state this turn did not create (2 closes);
//   - an item the user chose to leave ('... are unpushed, as you asked', 'which is what you chose') (1 close);
//   - an open item set for a later session ('Still open: next session, read the log to confirm the nightly restart') (1);
//   - a list item another party owns ('Task 7, which waits for <name>'s numbers') or the user's own checks named as such
//     ('Your own checks: ...'), and a bare 'Still open:' heading left with no item under it (1);
//   - a 'Not run:' / 'Not verified:' line that says why the check cannot run here or need not ('with a live seat in a
//     real session', 'covered by tests instead', 'a billed A/B', 'no code changed') - a scope record, not a step the turn
//     could take now (2 closes; 'Not run: the card's manual check against the local backend' gives no such reason and
//     stays an item). A need-not reason is habits-done-gate's own 'not run - <why>' result line: a small close's
//     'review: task-verify-code not run - no code changed' was held as a stall (2026-11-17, one recorded session).
//   - the diff held for the user's review (DIFF_HOLD_RE) - the tree's standing state, the judge's own release (7
//     sampled closes held on it alone, each over a finished run).
export const NOT_RUN_SPAN_RE = /\bnot (?:yet )?(?:run|verified)\**\s*[:\u2013-][^\n]*/gi;
export const CANNOT_RUN_HERE_RE = /\b(?:real|live) (?:session|seat|device|phone|hardware)s?\b|\bon (?:a |the )?real (?:device|phone)\b|\bbilled\b|\bpaid\b|\bcovered by\b|\binstead\b|\bby design\b|\bon (?:Windows|Linux|macOS)\b|\bon this machine\b|\bcan(?:'|\u2019|no)t\b|\bunavailable\b|\bnot available\b|\bout of scope\b|\bno (?:code|source)(?: files?)? (?:was |were )?(?:changed|edited|touched)\b/i;
export const CARRIED_OPEN_RE = /^[^\n]*\b(?:still open|(?:remains?|stays?) open|open|left)\s+from\s+(?:earlier|before|an? (?:earlier|previous) \w+|the (?:last|previous|earlier) \w+)\b[^\n]*(?:\n[ \t]*(?:[-*+\u2022]|\d+[.)])[^\n]*)*/gim;
export const USER_CHOSE_RE = /[^.\n;]*\b(?:as you (?:asked|chose|wanted|said|decided|instructed|requested)|(?:which|that) is what you (?:chose|asked for|wanted|picked|decided)|per your (?:instruction|request|choice|answer)|at your request)\b[^.\n;]*/gi;
export const LATER_ITEM_RE = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?(?:still open|open|next|leftovers?|still to do|to do)(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*(?:in |at )?(?:the |a )?(?:next|later|following|tomorrow'?s?) session\b[^\n]*/gim;
export const OTHERS_ITEM_RE = /\bwaits? (?:on|for) (?!you\b|your\b|me\b|my\b|the user\b)(?:[a-z][\w.-]*'s\b|the (?:customer|client|vendor|owner|backend|designer|ops)\b)|^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*|__)?your own (?:[\w-]+ )?(?:checks?|tests?|runs?)(?:\*\*|__)?\s*:/i;
export const OPEN_HEADING_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:still open|open items?|still to do|left to do|remaining)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*$/i;
export const LIST_ITEM_RE = /^\s*(?:[-*+\u2022]|\d+[.)])\s+/;
// Two shapes of a status line over live work the lists missed (audit 2026-10-10 C15). The close's mandated hold line
// ('the diff stays uncommitted for your review') read as a hand-back and short-circuited this test (5e550102: blocked 3s
// after an async verifier launched) - it is the standing state of the tree, not the next act, so it is blanked here. And
// a step GATED on the running work ('Only tasks 4-5 remain to start, once the orders agent is done') is the model's own
// next move after that work reports, not one handed to anybody (5e550039: three implementer seats running); a step with no
// such condition ('The review agent is queued; next step is task 5.') stays a stall, as review B2 measured.
export const DIFF_HOLD_RE = /\b(?:the |this |that |your )?(?:diff|change|changes|work|tree)\b[^.\n;]{0,40}?\b(?:stays?|is|are|remains?|kept|left|held)\s+(?:\w+\s+)?(?:uncommitted\s+)?(?:for|pending) (?:your|the user'?s) review\b|\b(?:still )?held for (?:your |the user'?s )?review\b|\buncommitted for your review\b/gi;
export const GATED_STEP_RE = /\b(?:once|when|after|as soon as)\s+(?:the\s+|its\s+|their\s+)?(?:[\w-]+\s+){0,2}?(?:agents?|seats?|reviewers?|verifiers?|implementers?|builds?|runs?|suites?|jobs?|ci|pipelines?|workers?|forks?|it|they|each|both)\s+(?:is |are |has |have )?(?:done|finish(?:es|ed)?|complete[sd]?|reports?|reported|lands?|landed|returns?|returned|green)\b/i;
export const AFTER_WAIT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:after that|after this|after which|then|once (?:that|those|they|it)(?:'s| is| are)? (?:done|in))\b/i;
// An ANSWER to the user's own question is no stall when what it lists as open belongs to somebody else or was deferred
// by the user: 'Is there something we need to pass for backend?' got 'No ... Waiting on the customer: the Google client
// ids. Still open but deferred: item 7 ... You said that comes later.', and the done-close block forced a ~136k restate
// of the same facts (audit 2026-10-10 C15, 5e550037). Any hand-back, or an item that is the model's own step, still blocks.
export const THIRD_PARTY_RE = /^(?:the |a |an |our |their )?(?:customers?|clients?|vendors?|backend|ops|operations|designers?|design|product|legal|support|qa|apple|google|app store|play store|store review|app review|stripe|another team|other team|[\w-]+ team|third[- ]party)\b/i;
export const DEFERRED_RE = /\b(?:deferred|later|postponed|parked|out of scope)\b/i;
// ...unless the answer ends on an offer of the model's own next move ('I can start the plan for those 42 now.' - the
// corpus replay's one such answer, 5e550039), which is a decision whatever else the list says.
export const OFFER_TAIL_RE = /\bI (?:can|could) [^.\n]{0,120}\b(?:now|next|from here|for you|today)\b[^.\n]*\.?\s*$/i;
export const OWN_MOVE_RE = /\b(?:I(?:'ll| will| can| could| am going to| plan to|'d (?:suggest|recommend))|let me|shall I|want me to)\b/i;
// The hand-backs that put a decision to the user, as against those that only describe ('tell me when it's done', 'your own
// login', 'from you') - answersInfoRequest's veto when the close names nothing pending.
export const DECISION_HANDOFF_RE = /\b(?:your call|up to you|over to you|your (?:move|turn|court|decision|choice|pick|go-?ahead|approval|sign-?off|green light|say-?so)|say the word|(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|sign|give|agree|ok)\w*)\b/i;
export const STATE_ITEM_RE = /^(?:awaiting|waiting (?:on|for)|still (?:running|building|working|going)|not pushed|nothing pushed|un-?pushed|still open|still held for (?:your )?review)$/i;
export const DONE_NOISE_RE = /\bdone[- ](?:gate|word|claim)s?\b|\bdefinition of done\b/gi;
export const NOT_RUN_RE = /\b(?:could ?n[o']?t|can ?n[o']?t|cannot|unable to|did ?n[o']?t|was ?n[o']?t able to|ha(?:ve|s) ?n[o']?t)\s+(?:yet\s+)?(?:be(?:en)?\s+)?(?:run|ran|build|built|test|tested|verif(?:y|ied)|execut(?:e|ed))\b|\bnot (?:yet )?(?:run|built|tested|verified)\b|\b(?:untested|unverified)\b/i;
// the result line `habits-done-gate` asks for in place of a claim: 'not run - <why>' (C1)
export const NOT_RUN_LINE_RE = /^not (?:yet )?run\**\s*[-:\u2013\u2014]/i;
// 'when you're ready', 'once you are done reviewing' - the user's state, not the change's
export const YOU_CLAUSE_RE = /\byou(?:'re|\u2019re|\s+are|\s+were|'ve been|\s+have been)\b[^,;]*/gi;
// 'once the cache warms', 'if it works for you' - a condition, never a claim
export const COND_CLAUSE_RE = /\b(?:when|whenever|once|until|unless|if|as soon as)\b[^,;]*/gi;
export const CLAIM_RES = [
  /^(?:all |now |everything(?:'s| is) )?(done|fixed|ready|works|passing|resolved)\b/i,
  /\b(?:is|are|'s|'re|was|were|be|been|now|looks?|seems?)\s+(?:now\s+|all\s+|fully\s+|already\s+)?(done|fixed|ready|working|passing|resolved)\b(?!\s+(?:by|at|on)\b)/i,
  /(?<!\b(?:how|what|why|where|whether|if)\s)\b(?:tests?|suites?|specs?|builds?|checks?|it|this|that|everything|all)\s+(?:now\s+|all\s+|should\s+|will\s+)?(pass(?:es|ing)?|works?|succeeds?)\b/i,
  /\b(works|passes)\s+(?:now|again|fine|correctly|as expected)\b/i,
  /\bI(?:'ve| have)?\s+(?:now\s+|just\s+)?(fixed)\b/i,
  // green only over a build or test subject - 'the header is green' is a colour
  /\b(?:tests?|suites?|specs?|builds?|ci|checks?|pipelines?|runs?)\s+(?:(?:is|are|'s|'re|was|were|looks?|seems?|stays?|now)\s+)*(?:all\s+)?(green)\b/i,
  /^all\s+(green)\b/i,
  // the signs `habits-done-gate` names: 'this fixes it', 'should be good to go', 'all set'
  /(?<!\b(?:how|what|why|whether|if)\s)\b(?:this|that|it|which)\s+(?:should\s+|will\s+|now\s+)?(fix(?:es)?)\s+(?:it|this|that|the|a|an)\b/i,
  /\b(good to go)\b/i,
  /(?:^|\b(?:is|are|'s|'re)\s+)all\s+(set)\b/i,
];
// a pending item that is a wait, as against a step
export const WAIT_WORD_RE = /^(?:awaiting|waiting (?:on|for))$/i;
