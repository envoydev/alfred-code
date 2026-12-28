// guard-ungated-commit-consent-constants.mts - the patterns and caps the consent reader matches the user's words with: the act verbs, the clause
// and sentence cuts, the negations and deferrals, the paths a message leaves out. A part of guard-ungated-commit-command.mts.

// The RECEIPT CONTRACT. Every clause here was bought with a receipt that passed the gate and
// recorded nothing: `authorized: "what time is it?"` exit 0, `authorized: ""` exit 0 - the only
// discriminator the first version applied was the presence of a quote character.
//   auth   - the quoted span must be non-empty AND carry a consent verb. A question, a filename or
//            an empty pair of quotes is not somebody asking for this commit.
//   label  - a span CHARACTER-IDENTICAL to an option label in this transcript is the MODEL's own
//            words, not the user's (measured: `authorized: "Commit now (Recommended)"`, marker and
//            all, prescribed by a skill while the denial text demanded 'their words, verbatim').
//            Consent given by picking an option has its own spelling: `answered: <label>`.
//   head   - the review covered a TREE. Without the sha, a receipt written before three more edits
//            landed still reads as this diff's review.
//   spec   - and it covered a SET of files: one measured receipt asserted a review of a 17-file diff
//            in which 9 files had been read.
//   probe  - a VERIFIED line that names a review must carry its live-probe result: one receipt
//            asserted a passing review with no build/test output and no probe at all. Spelled
//            case-insensitively with an optional hyphen or space - `live probe = ...` is conformant.
//   scope  - and a PUSH whose probe ran something must say what it covered: `workspace` (or the
//            project list it ran). One project's narrow test run passed both gates once, CI broke
//            right after the push, and 6.4M tokens of triage followed. Required only when the
//            commit set going out touches more than one identifiable project - a docs-only or
//            single-project push names nothing extra.
//   security- a VERIFIED line that claims a security review must carry a `security:` line naming
//            the categories checked (auth, secrets, injection, data-access, ...) - the honesty rule
//            alfred-security.md sets. Twice measured: a receipt read 'inline security review (0
//            findings)' with zero category text anywhere in the turn.
//   carried- a stamp minted from a carried resume block says so, or the freshness check is
//            silently satisfied by a re-mint of a 9h30m-old answer.
// A PENDING draft placeholder matches the bare prefix, so the prefix alone is never the test
// (measured: a PENDING draft sat gate-passing for ~2 minutes).
export const CONSENT_VERB = /\b(commit|commits|committing|push|pushes|pushing|land|lands|landing|ship|ships|shipping|merge|merges|merging|publish|publishes|publishing|release|releases|releasing|go ahead|do it|approve[ds]?|yes)\b/i;
// A WAIVED quote names the review it skips (audit 2026-10-08): skip / waive, without or no review / check / tests, 'just
// <act>', 'anyway', 'as is'.
export const WAIVER_WORDS = /\b(?:skip|skips|skipping|skipped|waive[sd]?|waiving|anyway|regardless|as[\s-]is|without\s+(?:the\s+|a\s+|any\s+)?(?:review|check|verification|verify|tests?|testing|probe)|no\s+(?:review|check|verification|tests?|probe)|(?:don'?t|do\s+not|no\s+need\s+to)\s+(?:review|check|verify|test)|just\s+(?:commit|push|merge|ship|land|publish|release|do\s+it|go))\b/i;
// Opening a pull request asks for the publish under it (2.1.6 H3): the checkpoint skill fires on 'open the PR', and the
// user's own words were refused as consent. The verb and the PR noun count only together - a bare 'PR' or 'look at the
// PR' asks for nothing - and only as an ask (review m1 / m2): the verb opens, creates, raises or submits the PR ('make'
// and 'file' edit one), 'up' may follow it and one word may sit before the noun ('open up a draft PR'), no question or
// negation leads it ('did you', 'never'), and the noun is not followed by what is ABOUT the PR (its description,
// template, comment, review, title, body, link or page) or by 'in the browser'.
// 'produce' and 'make' ask too (a user's 'produce a PR' was refused for seven hours), in one closed shape (madePrAsk).
// 'prepare a PR' asks for its text alone.
const PR_NOUN = String.raw`(?:PR|pull[\s-]?request)s?\b`;
const PR_OPENED_VERBS = String.raw`(?:open|opens|opening|create|creates|creating|raise|raises|raising|submit|submits|submitting)(?:\s+up)?\s+(?:(?:a|an|the)\s+)?(?:[\w-]+\s+)?${PR_NOUN}(?!\s+(?:description|template|comment|review|title|body|link|page)s?\b|\s+in\s+(?:the\s+)?browser\b)`;
const PR_SIZING = String.raw`(?:smaller|shorter|bigger|longer|larger|easier|clearer|better|simpler|tidier|more|less|readable|reviewable|ready|green|pass)`;
const PR_ARTICLE = String.raw`(?:(?:a|an|the)\s+)?`;
export const CONSENT_PR = new RegExp(String.raw`(?<!\b(?:did|didn't|do|does|don't|never|not|no)\s+(?:you\s+|we\s+|i\s+)?)\b(?:${PR_OPENED_VERBS})`, 'i');
// The made pull request: one closed shape the WHOLE message holds, never a pattern searched for in running text. One sentence
// is the request (a filler word or 'can you' may lead it), alone or behind one short imperative clause, with a listed tail
// behind the noun; every other sentence is filler. A comma, a colon, a quote, an indented or quoted line, a letter of
// another script, or a question other than 'can you ...?' leaves the shape.
// The request, with what asks it as a question ('can you') and the object of the clause it may stand behind.
export const MADE_PR_SHAPE = new RegExp(String.raw`^(?:(?:ok|okay|yes|please|now|then|great)[ \t]+){0,3}((?:can|could)[ \t]+you[ \t]+(?:please[ \t]+)?)?`
  + String.raw`(?:(?:commit|push|stage|add|fix|finish|update)(?![\w-])((?:[ \t]+[\w./-]+){0,4})[ \t]+and[ \t]+(?:then[ \t]+)?)?`
  + String.raw`(?:make|produce)[ \t]+(?:(?:a|an|the)[ \t]+)?(?:pr|pull[ -]request)`
  + String.raw`(?:[ \t]+(?:about (?:it|this)|for (?:it|this|these changes|this branch)|with (?:these changes|it)|please|now|(?:to|into|against)[ \t]+(?!(?:the|a|an|be|review)(?![\w-]))[\w./-]+))*[ \t]*$`, 'i');
// what that object never holds: another act, a second purpose, a condition or a negation
export const MADE_OBJECT_STOP = /(?<![\w-])(?:(?:commit|push|merge|release|deploy|publish)\w*|prs?|for|to|that|which|who|so|how|if|when|once|after|before|unless|until|not|no|never|or|dont)(?!\w)/i;
const FILLER_WORD = '(?:ok|okay|yes|great|thanks|thank you|perfect|looks good|nice|please)';
export const MADE_FILLER = new RegExp(`^(?:${FILLER_WORD}(?:[ ,]+|$))+$`, 'i');
// a block the editor adds beside a message is no text of the user's
export const IDE_BLOCK = /<(ide_opened_file|ide_selection)>[\s\S]*?<\/\1>/g;
export const NOT_PLAIN = /["'`:~\u2018\u2019\u201c\u201d]|(?![\x00-\x7f])\p{L}|^[ \t]*>|^(?: {2}|\t)[ \t]*\S/mu;
// sentence ends, line ends, and a comma beside a filler word ('ok, make a PR', 'make a PR, please')
export const MADE_SPLIT = new RegExp(String.raw`((?:[.!?]+(?=\s|$)|\n|(?<=(?:^|[.!?,\n])[ \t]*${FILLER_WORD}),|,(?=[ \t]*${FILLER_WORD}[ \t]*(?:[.!?]|$)))+)`, 'im');
// a message past this holds more than a request and its filler
export const MADE_CAP = 400;
export const SENTENCE_PARTS = /((?:[!?\n]|\.{2,}|\.(?![\p{L}\\/]))+)/u;

// The user's approval in words that hold no act verb: 'I allow this push.', 'This message is my approval for the commit and
// the push below.'. One closed shape that the message OPENS with, so a question, a negation, a quoted or pasted line and words
// attributed to another person never match; 'push' and 'commit' stand as nouns here, and no other reader takes them. A line
// break does not end the sentence: what stands on the next line may belong to it.
export const ALLOWED_ACT = /^(?:(?:ok|okay|yes)[,.]?[ \t]+)?(?:i[ \t]+(?:hereby[ \t]+)?(?:allow|approve)|(?:this(?:[ \t]+message)?[ \t]+is[ \t]+)?my[ \t]+approval[ \t]+for)[ \t]+(?:this|the)[ \t]+(commit|push)(?:[ \t]+and[ \t]+(?:(?:the|this)[ \t]+)?(commit|push))?(?:[ \t]+(?:(below)|now|too))?[ \t]*(?:[.!](?=\s|$)|$)/i;
// What may stand behind that sentence: nothing, or, where it says 'below', a list of lines. A list that holds a condition,
// a wait, an ask, a no or another repository takes the approval back.
export const LISTED_BEHIND = /^(?:[ \t]*\r?\n)*(?:[ \t]*(?:[-*]|\d+[.)])[ \t]+[^\n]*(?:\r?\n|$))+$/;
export const TAKES_BACK = /\?|n['\u2019]t\b|\b(?:not|no|never|if|when|once|after|before|until|unless|wait|hold|ask|later|first|only|except|but|without|yet|stop|skip|other|another|repo|repository|project|pending|soon|provided|assuming|subject|tomorrow|tonight|then)\b/i;

// The deletion of a branch on the remote, asked for: the WHOLE message is this one request. It names the branch, or says
// 'the remote branch' for the one branch the push deletes.
const BRANCH_NAME = String.raw`(?!(?:too|please|now|on|from|as)(?![\w./-]))[\w./-]+`;
export const DELETE_ASK = new RegExp(String.raw`^(?:(?:ok|okay|yes|please|now|then|great|and)[ ,]+){0,3}(?<ask>(?:can|could)[ \t]+you[ \t]+(?:please[ \t]+)?)?(?:delete|remove)[ \t]+(?:the[ \t]+)?(?:old[ \t]+)?`
  + String.raw`(?:(?<far>remote)[ \t]+branch(?:[ \t]+(?<after>${BRANCH_NAME}))?|(?<before>${BRANCH_NAME})[ \t]+branch|branch[ \t]+(?<only>${BRANCH_NAME}))`
  + String.raw`(?<where>[ \t]+(?:on|from)[ \t]+(?:origin|github|gitlab|the[ \t]+remote))?(?:[ \t]+(?:too|as well|please|now))*[ \t]*(?<end>[.!?])?$`, 'i');
// the branches 'the remote branch' never stands for
export const KEPT_BRANCH = /^(?:main|master|develop|development|trunk|release(?:[/-].*)?)$/i;
// a picked answer after the request that takes it back
export const KEEP_PICK = /^\s*(?:hold|no|not yet|not now|cancel|keep|don'?t|do not)(?![\w-])/i;

// A typed turn past twice this is judged for a consent at its head and its tail alone, a whole sentence at either; a refusal
// is read through the whole of it. What the middle holds consents to nothing.
export const CONSENT_WINDOW = 20000;

// The pull request refused: 'do not produce a PR', 'make no PR'. It takes the push's consent, never the commit's.
export const PR_REFUSED = new RegExp(String.raw`\b(?:not|never|don'?t)\s+(?:open|create|raise|submit|produce|make)(?:\s+up)?\s+(?:(?:a|an|the|any)\s+)?(?:[\w-]+\s+)?${PR_NOUN}(?![^.!?;,:\n]*\b${PR_SIZING}\b|\s+(?:description|template|comment|review|title|body|link|page)s?\b)|\b(?:open|create|raise|submit|produce|make)(?:\s+up)?\s+no\s+(?:[\w-]+\s+)?${PR_NOUN}`, 'i');
export const PREPARED_PR = new RegExp(String.raw`\bprepar(?:e|es|ing)\s+${PR_ARTICLE}(?:[\w-]+\s+)?${PR_NOUN}`, 'i');
export const PREPARE_HINT = 'preparing a pull request asks for its text, not the publish - to open the gate, say \'open the PR\'';
// A quote is read to its OWN closing mark: an apostrophe inside double quotes ("let's open a PR", "don't push") is text,
// not the end (review re-verify N3). Consent is then read per CLAUSE and per GATE (re-verify 2 R2-M3: a deferral
// anywhere refused 'commit now, push later', a clause ran across ' - ' and 'but', and 'push is not needed', 'stop
// committing', 'why did you push?' and 'hold the commit' read as consent):
//   - a clause ends at . ! ? ; , :, a spaced dash, or 'but / then';
//   - positive idioms are blanked first ('don't forget to', 'no need to', 'no problem', 'never mind');
//   - a consent verb is refused by a negation before it in its clause, 'stop / hold / wait with' right before it, a
//     negation right after it ('is not needed'), a deferral in its own clause ('later', 'tomorrow', 'after I'), a next
//     clause that only answers no ('open a PR? not yet'), or the user keeping the act ('I will push it myself');
//   - a verb after an article or a possessive is a noun ('the commit message') unless an act verb leads it ('do the
//     commit'), a noun followed by a state is a statement ('commit is broken'), a why / who / 'did you' clause asks
//     nothing;
//   - a bare answer word closing the verb's clause refuses it ('commit yes, push no' - re-verify 3 R3-M1);
//   - a publish conditioned on CI ('push after CI', 'when CI is green') consents to nothing now: CI runs on the push;
//   - a refused verb of the gate's OWN class refuses that gate ('commit it, don't push' opens the commit, not the
//     push);
//   - each gate consents on its OWN act (re-verify 3 R3-M1: 'commit it' in a PUSH-GATE receipt published): the
//     COMMIT-GATE on any act verb left standing (a push takes the commit with it), the PUSH-GATE on a publish verb or
//     a PR opened, and a generic yes ('go ahead', 'yes') counts for a gate only when the quote names no act
//     of the other class ('go ahead and commit' consents to no push);
//   - a quote past 1,000 characters is no answer (R3-m10), and each clause is found by a binary search over the
//     sorted clause bounds, so the reader stays linear in the quote;
//   - ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): a quote holding any letter outside ASCII is no
//     consent - the Ukrainian lists it replaced read 'committed it, don't push' and 'I committed the changes, check them'
//     (written in Ukrainian) as consent. A picked option is `answered: <label>`, and its label is read in English too: the
//     refusal of one with no English act word says so and how to word it ('Commit now - Jetzt committen'). A foreign label
//     never counts by itself, since 'Nicht committen' cannot be told from a yes (branch review G1).
export const QUOTED = /"([^"\n]*)"|“([^”\n]*)”|'([^'\n]*)'|‘([^’\n]*)’/;
export const CLAUSE_END = /[!?;,:]|\.(?![\\/])|\s[-\u2013\u2014]\s|\s(?:but|then)\s/gi;
export const POSITIVE_IDIOM = /\b(?:don'?t forget(?: to)?|no (?:need|problem|issues?|worries|rush)(?: to \w+)?|never mind|not sure [^,.;]*? but|(?:i )?don'?t mind)\b/gi;
export const NEGATION_BEFORE = /\b(?:not|no|never|don'?t|doesn'?t|didn'?t|won'?t|shouldn'?t|can'?t|cannot|without)\b/i;
export const STOP_BEFORE = /\b(?:stop|quit|hold off(?: on)?|hold|wait with|wait on)\s+(?:(?:the|with the)\s+)?$/i;
export const BARE_NO_AFTER = /^[^\p{L}\p{N}]*(?:no|nope)[^\p{L}\p{N}]*$/iu;
export const NEGATION_AFTER = /^[^\p{L}\p{N}]*(?:[\p{L}'-]+\s+){0,2}?(?:is(?:n'?t| not)|are(?:n'?t| not)|was(?:n'?t| not)|not (?:needed|necessary|required|now|yet|today)|would be a mistake)(?!\p{L})/iu;
export const STATEMENT_AFTER = /^\s+(?:is|was|are|were|has been|looks|seems)\s+(?!(?:fine|ok|okay|good|allowed|approved|welcome|alright|all right|safe)\b)/i;
export const DEFERRAL_CLAUSE = /\b(?:not yet|not now|later|hold off|tomorrow|after (?:i|you|we)\b|once (?:i|you)\b|when i\b|(?:waits?|waiting|awaits?|awaiting)\s+(?:for\s+)?(?:your|my|the user'?s?)\s+(?:word|go|ok|okay|approval|say|answer|green light))/i;
// A wait on CI defers a push, a publish, a release or a ship, but not a MERGE: 'merge it once CI is green' is the ordinary
// way to ask for the merge CI gates (2.1.6 re-verify 4 R4-m1).
export const CI_DEFERRAL = /\b(?:after|once|when|until|till|as soon as) (?:the )?(?:ci|checks?|pipeline)\b/i;
export const MERGE_VERB = /^merge/i;
// A wait on a review, an approval, a sign-off, QA or testing defers a publish verb too, a merge included ('We land the PR after review').
export const REVIEW_DEFERRAL = /\bafter (?:the )?(?:review|approval|sign-?off|QA|testing)\b/i;
export const USER_KEEPS = /\bmyself\b/i;
export const NOUN_BEFORE = /\b(?:the|a|an|this|that|my|your|its|our|last|first|previous|next)\s+$/i;
// U26b (usage audit 2026-11-03): 'commit' leading a noun ('commit messages', 'at commit description') is the noun, never the act -
// a 'not' earlier in its clause refused 'Commit now but edit commit messages not to have ... at commit description'.
export const NOUN_AFTER = /^\s+(?:messages?|descriptions?|titles?|subjects?|bod(?:y|ies)|hash(?:es)?|histor(?:y|ies)|logs?|ids?|shas?|summar(?:y|ies)|texts?|lines?|lists?|graph|range|author)\b/i;
export const ACT_BEFORE = /\b(?:do|make|create|go ahead with|proceed with|run|finish|approve)\s+(?:the|a|an|this|that|your)\s+$/i;
export const WHY_CLAUSE = /^\s*(?:why|who|did you|have you|what)\b/i;
export const ANSWERED_NO = /^[^\p{L}\p{N}]*(?:no|nope|not yet|not now|later)[^\p{L}\p{N}]*$/iu;
export const CLASS_COMMIT = /^(?:commit|land)/i;
export const CLASS_PUSH = /^(?:push|publish|release|ship|merge|land)|\bPR\b|pull|^(?:open|create|raise|submit)/i;
// L2-05: a 'land' whose object is a PR, MR, pull request or branch publishes, so it is a push-class verb and its deferral ('land the PR later') refuses the push only.
export const LAND_VERB = /^land/i;
export const LAND_PUBLISH_OBJECT = /^\s+(?:(?:the|a|an|this|that|my|our|your)\s+)?(?:[\w-]+\s+)?(?:PRs?|MRs?|pull[\s-]?requests?|merge[\s-]?requests?|branch(?:es)?)\b/i;

export const GENERIC_CONSENT = /^(?:go ahead|do it|approve[ds]?|yes)/i;
export const CONSENT_QUOTE_CAP = 1000;
export const LINE_BREAKS = / ?[\r\n][\r\n ]*/g;
export const SPACE_RUN = /[^\S\r\n]+/g;
// A typed turn is judged one sentence at a time, so the cap above bounds a sentence and not a long message (N01, 2026-11-27).
// A dot followed by a letter ends no sentence: it is the dot of a file name ('commit.ts').
export const SENTENCE_END = /(?:[!?\n]|\.{2,}|\.(?![\p{L}\\/]))+/u;

// One reading of a message for consent, typed or queued, for the gate and the stop hook alike. `words` may consent. A slash
// command, tagged or raw, consents by its arguments alone ('' with none, and '' where the command read whole refuses): the
// first word that opens with '/' is its name, never the user's word. `said` is what the refusal readers take instead of the
// words - a command whole, its name included. A `notice` is a harness row that refuses: it never consents and only ends an
// older word. Only a row that may be the user's own makes one: it opens with a `REFUSING_OPENER_RE` opener and its origin is
// absent or `human`. Null is every other harness row, passed over whole - a side agent's note says 'do not commit' of its own
// work, and nobody refused anything.
export const RAW_COMMAND_RE = /^\s*\/\S*/;
export const REFUSING_OPENER_RE = /^\s*(?:<cross-session-message\b|\[SYSTEM NOTIFICATION\b)/;

// The match key of a quote and of a typed turn (C3): curly quotes straight, the ellipsis sign as three dots, every non-word
// character a space. A quote cut at '...' is held when each part is, in order, whole words of one typed turn.
export const CURLY_APOSTROPHE = /[\u2018\u2019\u201B]/g;
export const CURLY_QUOTE = /[\u201C\u201D]/g;
export const ELLIPSIS_SIGN = /\u2026/g;
export const ELLIPSIS_GAP = /\.{3,}/;
export const NON_WORD = /[^\p{L}\p{N}]+/gu;

export const FOREIGN_HINT = ' - the gate reads a quote in English only; ask with AskUserQuestion (English labels) and write the picked option as `answered: <the chosen label>`';

// An act verb whose object is nothing ('commit nothing', 'push none of it', 'merge no branch') refuses the act it names, like
// 'do not push', and only that act. 'nothing else' and 'nothing more' say what the act leaves out, not that it takes nothing;
// 'no matter what' and 'no questions asked' are no object.
export const NOTHING_OBJECT = /^\s+(?:(?:absolutely|literally|exactly|strictly|precisely)\s+)?(?:nothing\b(?!\s+(?:else|more|but|except|other\s+than)\b)|none\b|neither\b|no\s+(?!matter\b|questions?\s+asked\b|push(?:es|ing)?\b|PRs?\b|pull[\s-]?requests?\b)\p{L}|not\s+an?\s+\p{L})/iu;

// The tests that read the text right before an act word ('the ', 'stop ') look this far back, and no further.
export const BEFORE_REACH = 300;

// Is this act word part of a name? A file or a compound ('fix src/commit.ts', 'hooks/commit-gate', 'commit-api') asks for
// nothing and refuses nothing. 'name': it touches '/', '\', a hyphen or a dot followed by a letter, or stands in a quoted
// path. 'tail': a hyphen compound it ends ('auto-commit'), which asks for nothing while 'never auto-commit' still refuses.
// 'word': a word of its own, 're-commit' and act words joined to each other ('commit/push') included.
export const JOINED_ACTS = /^(?:(?:commit(?:s|ting)?|push(?:es|ing)?|land|ship|merge|publish|release|pr|and|or|then|re|auto|force|squash|add|stage|build|test|fix|bump|rebase|review)(?:[\\/-]|$))+$/i;
export const QUOTED_SPAN = /(?<![\p{L}\p{N}])(["'`])((?:(?!\1)[^\n])*)\1(?![\p{L}\p{N}])/gu;
// The text round a match is read through this many characters either side, so a long unbroken run costs no more per match.
export const TOKEN_REACH = 200;

// an act word with a space or an end either side: no name rule but the quoted path reaches it
export const BARE_EDGE = /^[\s,;!?]?$/;

// A negated act word is a no, whatever stands round it, but for a clear file: the name carries a file extension, starts with
// './' or '../', or stands in quotes as a path. So 'do not touch src/commit' refuses and 'do not touch src/commit.ts' does not.
// The rule holds only where another word stands between: an act word right behind its negation is refused whatever is glued
// to it ('do not commit.go on', 'never push.ts').
export const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|json|md|mdx|txt|ya?ml|toml|sh|ps1|py|rb|go|rs|java|cs|html|css|vue|sql|xml|lock|cfg|ini)(?![\p{L}\p{N}_])/u;
export const NEGATION_DIRECT = /(?:(?<![\w-])(?:not|never|don'?t|no|stop|hold off(?: on)?(?: the)?)|\bcannot|\bcan'?t)[ \t]+(?:ever[ \t]+)?[("'`*_[]*(?:[\w.-]*\/[\w./-]*[ \t]+)?(?:[\w.\\/-]*[\\/.-])?$/i;

// A drive letter and its colon: the colon ends a clause, so a no before such a path would not reach its act word.
export const DRIVE_COLON = /(?<![\w.\\/])[a-z]:(?=[\\/])/gi;

// A sentence past the cap read in pieces that overlap, so a negation and its verb share one.
export const PIECE = 900;

// A refusal that names WHAT to leave out is no refusal of the commit (a real run stopped on a prompt that consented and said
// 'Do not commit .alfred/. No AI attribution in commits or PR text'). The lists are CLOSED and read before the sentence
// split, so a path is not cut at its dots; any form not listed stays in the text and cancels as before. An excluded path
// covers that path and everything under it (the caller holds the commit's files to it); an exclusion never gives consent.
const EXCLUSION_PATH_ITEM = String.raw`[\x60'"]?[^\s,;!?'"\x60()]*[^\s,;!?'"\x60().:][\x60'"]?`;
const EXCLUSION_ITEM = String.raw`(?:generated files|build output|${EXCLUSION_PATH_ITEM})`;
// in the two 'in the commit' forms an item may also read 'the <path> file'
const EXCLUSION_PLACED_ITEM = String.raw`(?:the[ \t]+${EXCLUSION_PATH_ITEM}[ \t]+file\b|${EXCLUSION_ITEM})`;
const exclusionList = (item: string) => String.raw`${item}(?:(?:[ \t]*,[ \t]*(?:(?:and|or)[ \t]+)?|[ \t]+(?:and|or)[ \t]+)${item})*`;
const EXCLUSION_LIST = exclusionList(EXCLUSION_ITEM);
const EXCLUSION_PLACED_LIST = exclusionList(EXCLUSION_PLACED_ITEM);
const EXCLUSION_VERB = String.raw`(?:do not|don'?t|never)`;
const EXCLUSION_PLACE = String.raw`(?:(?:the|any|this|a)[ \t]+)?commits?\b`;
// Three forms, one item list: 'do not commit <items>', 'no <items> in the commit', 'do not include <items> in the commit'.
// The leading look-ahead is the first letter of 'please', 'do', "don't", 'never' and 'no': Node 22 and 23 otherwise walk
// the look-behind back over a run of spaces from every position of it, and the hook passed its time limit.
export const EXCLUSION = new RegExp(String.raw`(?=[pdn])(?<=(?:^|[.!?;,\n]|\b(?:and|but))[ \t]*(?:[-*\u2022][ \t]+)?)(?:please[ \t]+)?(?:${EXCLUSION_VERB}[ \t]+commit[ \t]+(${EXCLUSION_LIST})|no[ \t]+(${EXCLUSION_PLACED_LIST})[ \t]+in[ \t]+${EXCLUSION_PLACE}|${EXCLUSION_VERB}[ \t]+(?:include|add|put)[ \t]+(${EXCLUSION_PLACED_LIST})[ \t]+(?:in|to)[ \t]+${EXCLUSION_PLACE})`, 'gi');
// the list ends its sentence or its line: a next line that reads as the same sentence ('...\nor anything') is no end
export const EXCLUSION_END = /^[ \t]*(?:$|[.!?;](?=\s|$)|\n(?=\s*(?:$|\n|[-*\u2022]\s|\d+[.)]\s|[A-Z])))/;
export const EXCLUSION_SPLIT = /[ \t]*,[ \t]*(?:(?:and|or)[ \t]+)?|[ \t]+(?:and|or)[ \t]+/i;
export const EXCLUSION_CLASS = /^(?:secrets|credentials|keys|tokens|passwords|generated files|build output|node_modules)$/i;
export const EXCLUSION_NOT_A_PATH = new Set(['it', 'this', 'that', 'these', 'those', 'anything', 'everything', 'the', 'change', 'changes', 'yet', 'now', 'and', 'or', 'all', 'any', 'today', 'tomorrow', 'later']);
// The words of a sentence about the message's text ('no attribution in commits'); only there is 'commits' read as a noun
// after 'in' or 'of' ('to': the plural alone, since 'not to commit' is the act), with no path and no listed class in it.
export const MESSAGE_TEXT_WORD = /\b(?:attributions?|co-authors?|co-authored-by|trailers?|signatures?|signed-off|mentions?|footers?|emojis?|session links?)\b/i;
export const CLASS_WORD_IN = /\b(?:secrets|credentials|keys|tokens|passwords|generated files|build output|node_modules)\b/i;
export const SENTENCE_KEEP = /((?<=[.!?])[ \t]+|\n)/;

export const COMMIT_NOUN = /\b(?:(in(?:\s+(?:the|any))?|of)(\s+)(commits?)|(to)(\s+)(commits))\b/gi;

// a 'Hold', 'No' or 'Not yet' picked on a question that names the act refuses it, whatever question the yes answered
export const NO_PICK = /^\s*(?:hold|no|not yet|not now|cancel)(?![\w-])/i;
export const QUESTION_LEAD = String.raw`^\s*(?:(?:and|also|so|ok|now|then)[\s,]+)*(?:(?:shall|should|can|may)\s+(?:i|we)\s+|(?:do you want|want|would you like)\s+(?:me\s+)?to\s+)?(?:(?:also|now|then)\s+)?`;
// 'create the commit', 'add a new commit': the object is the commit itself, so making, creating or adding it is the commit
export const COMMIT_MADE = String.raw`(?!\s+(?:(?:a|an|the|this|that|one|another|new|single)\s+){0,2}commits?(?![\w-]|${NOUN_AFTER.source.slice(1)}))`;

// The paths a quote names as what to commit ('commit .env too', 'commit a.txt and .env'): a whole item list right after
// 'commit', paths and classes alone, ending its sentence or line.
export const QUOTE_OBJECT = new RegExp(String.raw`\bcommit[ \t]+(${EXCLUSION_LIST})(?=[ \t]*(?:(?:too|also|as well)\b)?[ \t]*(?:$|[.!?;](?=\s|$)|\n))`, 'gi');
