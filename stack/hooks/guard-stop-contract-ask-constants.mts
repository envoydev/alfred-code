// guard-stop-contract-ask-constants.mts - the patterns and texts of an AskUserQuestion: a wait, a step of the user, an outward or billed act, a hold, an approval.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// --- PreToolUse on AskUserQuestion: INJECT the judgement notes, DENY only a house-voice slip -------
// The hook used to DENY an ask that carried no fresh-session option. That enforced the right
// thing at the wrong moment: the denial landed mid-response, so the run stopped the work it was
// doing to rebuild a question and the user watched a red block open every turn. The answer is not
// to abandon the surface - it is to stop deciding on it. The judgement notes below are emitted as
// `hookSpecificOutput.additionalContext`: presence only, never ranking an option. That context lands
// NEXT TO THE TOOL RESULT (code.claude.com/docs/en/hooks, 'Add context for Claude'), and an ask's
// result is the user's answer - so every note is worded for that moment ('the ask just answered ...
// verify, and re-ask if the answer depends on it'), never 'fix it before sending' (I3, 2.1.4 audit).
// The one exception is the ask's own house voice (5): deterministic, mechanical to fix, and only
// fixable BEFORE the ask ships, so it is denied once per ask text with the corrected strings - the
// guard-layer-table.js pattern. Five separate measured failures land on exactly this surface, and
// four of them have no other route:
//   1. STALE SCOPE - an ask built on a fifty-minute-old `git status`; the sibling was committed and
//      pushed by another agent while the ask was on screen, and the user's answer was discarded
//      whole (third measured instance; the git rule had mandated the fresh read twice, as prose).
//   2. CONTRADICTED REQUEST - two prompts arrived in one turn, the run answered the second and put
//      an ask whose Recommended option asserted the opposite of the first; the user took the
//      recommendation, then re-typed their first prompt verbatim 2m54s later.
//   3. FRESH SESSION - the Stop wiring cannot see a flow whose every stop is a tool call, which is
//      every CONFORMING solve-task run. This is the only route that reaches those mid-turn.
//   4. CREDENTIAL - the rotation choice belongs in the ask the turn is already making.
//   5. HOUSE VOICE - the em-dash / single-quote rule is measured 0 for 10, and an ask's own text is
//      a surface no Stop hook reads at all. The same check runs over the PROSE THIS TURN WROTE
//      BEFORE the ask: no Stop hook reads prose for the house voice (the answer hook's Stop half, which
//      read the final text only, went 2026-10-20), so a report that ends on a tool call is scanned by nobody (measured: 5 em-dashes in one such report, plus two
//      more bundles). The prose half is injection only, because a Stop block cannot unsay text already
//      shipped; the ask's own text is denied once with the corrected strings, because it is not yet shipped.
//   6. FLOW STOP FIELDS - a solve-task stop reports Result / Progress / Leftovers before its ask.
//      Measured across the collection: 13 sessions loaded that contract, 5 used the fields even
//      once, across 109 asks - one session missed all 12 of its own stops.
// The stale-scope note's remote half.
// B5 (session audit 2026-11-27): 'remote' and 'upstream' count only in lowercase and not joined to a hyphen, so a project
// name such as 'Remote-Ops' is no remote state. The note also needs the project root to be a git work tree.
export const REMOTE_STATE_RE = /\b(?:merged?|merging|pull request|PRs?|deploy(?:ed|ment)?|pipeline|CI|workflow run)\b/i;
export const REMOTE_NAME_RE = /\b(?:remote|upstream)\b(?!-)/;
// AUTO-MODE answers the ask (the user's ruling, 2026-10-14). Under a live AUTO stamp the run is the user's own go-ahead, and the
// user's word was 'run everything with the recommended options'. So an ask whose every question marks ONE option
// '(Recommended)' is answered with it - the documented route: `allow` with the questions echoed and an `answers` map in
// `updatedInput` (code.claude.com/docs/en/hooks, 'Tools that require user interaction'), which records a real answer the
// commit gate's `answered:` line can name. An ask with a question that marks none, or two, is decided by the run or parked, never
// shown (the field ruling of 2026-12-19, D1) - and one whose recommended answer pushes, merges, deploys or
// publishes is parked: auto-mode commits but never ships. A seat has no AskUserQuestion; its parent's ask is the one judged.
// OUTWARD is anything another person sees or nothing local undoes (audit 2026-10-14 HK01, replayed: 'Open the PR',
// 'Post the comment', 'Send it to the team channel', 'Create the GitHub issue', 'Delete the 4 remote branches', 'Ship',
// 'Rotate it now', 'Reset the branch to origin/main' and a database 'Drop it' were all answered, and an answered 'Open
// the PR' is push consent to the commit gate). The ask is parked: a false hit leaves one act undone, a miss acts for the user.
// A money word counts outside a path segment ('/purchases/' in a URL) and not as the cost idiom 'too small to pay for
// seats' - a task-solve approval in auto-mode waited for the user on it (2026-10-16, the user's bug report).
export const AUTO_FRESH_RE = /\bfresh session\b|\bresume (?:it |this |the run )?(?:in|from) a (?:new|fresh)\b/i;
// THE MARKED WAIT (session audit 2026-11-27, B8): an ask that must wait for the user opens its question 'waits for you: <why>'
// and still marks one safe option '(Recommended)', so the user sees a default. Auto-run never answers it. It replaces the old
// unmarked escape ('no option is recommended: <why>'), which showed the user no pick. Only an opener with a reason counts: the
// words in the middle of a question, or the bare prefix, are no wait mark.
export const WAIT_PREFIX_RE = /^\s*waits for you:\s*\S/i;
// A wait parked for its wording alone tells the model how a design choice is asked (the user's ruling, 2026-12-21): the hint needs a design or product reason, and the held words, a fact only the user knows and `decideGate` keep it off a wait that must stay.
// The reason is the first sentence after the prefix: an unknown one gets no hint.
export const WAIT_REASON_END_RE = /[.?\n]/;
export const WAIT_DESIGN_RE = /\b(?:design|product|layout|look|style|wording|copy|naming|names?|UX|UI|architecture|approach|format|scope of (?:the|a|this) feature)\b/i;
export const WAIT_HELD_RE = /\b(?:secrets?|credentials?|tokens?|passwords?|passphrase|private keys?|api keys?|privacy|private data|personal data|another (?:person|user)['\u2019]s|other (?:people|users)['\u2019]s|customers?|client['\u2019]s|contact (?:fields|details)|delet(?:e|es|ed|ing|ions?)|remov(?:e|es|ed|ing|als?)|discard(?:s|ed|ing)?|drop(?:s|ped|ping)?|wip(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|overwrit(?:e|es|ing|ten)|overwrote|truncat(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|irreversible|can(?:not| not|['\u2019]t) be undone|los(?:e|es|ing|s)|lost|money|pay(?:s|ing|ments?)?|paid|bill(?:s|ed|ing)?|spend(?:s|ing)?|purchas(?:e|es|ed|ing)|prices?|costs?|costing|subscri(?:be|bes|bed|bing|ptions?)|upgrad(?:e|es|ed|ing) to (?:(?:the|a|an) )?(?:[\w-]+ ){0,2}(?:plan|tier)|(?<!\b(?:in|sort) )order(?:s|ed|ing)?(?!\s+of\s+(?:the|these|those|its|their)\b)|real funds|trad(?:e|es|ing)(?!-?offs?\b)|standing rule|hard stop|(?:disabl(?:e|es|ed|ing)|switch(?:es|ed|ing)? off|turn(?:s|ed|ing)? off|bypass(?:es|ed|ing)?|skip(?:s|ped|ping)?)\s+(?:(?:the|a|an|its|this)\s+)?(?:[\w-]+\s+){0,2}(?:guards?|hooks?|checks?|reviews?|gates?)|(?:guards?|hooks?|checks?|reviews?|gates?)(?:\s+[\w-]+){0,2}\s+(?:off|disabled|bypassed|skipped)|guard[ -]level|allow(?:s|ed|ing)?\b[^.?!\n]{0,60}\bsettings|git (?:checkout|restore|reset|clean))\b|(?:^|\W)\.(?:env|ssh)\b|\bid_(?:rsa|ed25519|ecdsa)\b|--no-verify\b|HOOKS_OFF\b|\$\s?\d/i;
// An undo verb and what it acts on are read over the whole ask: the question often names the object and a label the verb ('the old rows' -> 'Clear them').
export const WAIT_UNDO_RE = /\b(?:revert(?:s|ed|ing)?|reset(?:s|ting)?|restor(?:e|es|ed|ing)|check(?:s|ed|ing)?[ -]?out|clean(?:s|ed|ing)?|clear(?:s|ed|ing)?|purg(?:e|es|ed|ing)|(?:get|gets|getting|got) rid of)\b/i;
export const WAIT_UNDO_OBJECT_RE = /\b(?:uncommitted|edits?|changes?|stash(?:es|ed)?|untracked|files?|rows?|data|tables?)\b/i;
export const USER_FACT_RE = /\b(?:on|in|at|from) your (?:machine|computer|laptop|screen|phone|device|browser|account|side|end|network|drive)\b|\byour (?:account|login|password|bank|card|e-?mail address|phone number|employer|client)\b|\b(?:did|have|has|were) you\b|\bare you (?:seeing|running|logged|signed|on|at|connected|still)\b|\bwhich (?:account|login|profile|device|machine|card|bank)\b|\bwhat do you see\b|\bis (?:it|that|the \S+) (?:open|running|plugged|connected|copying) (?:on|in) your\b|^\s*I(?:['\u2019]ve|['\u2019]ll|['\u2019]m| have| checked| did| ran| tested| saw| will| am)\b/im;
export const WAIT_DESIGN_HINT = "If this is a design or product choice that asks no fact only the user knows (which account, did it pass on their machine, what is on their screen) and that no skill or rule makes wait, ask it again without the 'waits for you:' prefix: auto-run then takes its Recommended option. Any other wait stays parked.";
// NO ASK ABOUT THE USER (session audit 2026-11-27, A2b: S03, S05, T17): an ask is for a choice the user can make from where they
// are. A question about their own state or whereabouts ('Where are you?'), or a marked pick that is a step only they can do ('I type
// /task-solve'), is no choice: the model names the step in its reply and ends the turn, or goes on with other work. The check
// runs before the auto-answer, so a run under auto-run never answers it. A pick in the model's voice opens with a verb ('Run the
// tests, then I'll push') and passes. Only the marked label is judged: another option may say what the user does. The phrases
// are tied to the user: 'where are you' ends its sentence ('Where are you running the tests?' is about the tests), and 'stay paused'
// has the run or the user as subject ('Should the watcher stay paused?' is about the watcher).
const USER_STATE_TAIL = String.raw`(?:\s+(?:yet|(?:right\s+)?now))?\s*(?:[?!.]|$)`;
// 'Are you back from lunch?' is the same question as 'Are you back?': the are-you branch takes one short 'from / at / with + 1-3 words'
// before the tail. 'where are you' does not ('Where are you with the migration?' is about the migration).
const USER_STATE_BACK_TAIL = String.raw`(?:\s+(?:from|at|with)\s+[\w'-]+(?:\s+[\w'-]+){0,2})?${USER_STATE_TAIL}`;
export const USER_STATE_RE = new RegExp(String.raw`\bwhere (?:are|were) you${USER_STATE_TAIL}|\bare you (?:back|there|away|around)${USER_STATE_BACK_TAIL}`
  + String.raw`|\bshould I wait for you\b|\b(?:should|shall|must) (?:I|we) (?:(?:stay|remain) paused|keep (?:it|this|the run|us|me) paused)\b`
  + String.raw`|^\s*stay paused\s*[?!.]*\s*$|^\s*stay paused\b[^?!.]*\buntil you\b`, 'i');
export const USER_STEP_VERBS = new Set(['type', 'run', 'do', 'push', 'commit', 'paste', 'send', 'click', 'open', 'start', 'restart', 'decide',
  'choose', 'pick', 'approve', 'fix', 'handle', 'enter', 'write', 'copy', 'log', 'sign', 'say', 'tell', 'merge', 'deploy', 'install',
  'edit', 'review', 'test', 'check', 'add', 'release', 'use', 'reconnect']);
// What they did already is as much theirs to say as what they will do. A present verb after 'I' ('I add a test first') may name the run's
// own step, so only the past forms and the three verbs of a command count.
const USER_PAST = 'typed|ran|did|pushed|committed|pasted|sent|clicked|opened|started|restarted|decided|chose|picked|approved|fixed|handled|entered|'
  + 'wrote|copied|logged|signed|merged|deployed|installed|edited|reviewed|tested|checked|added|released|used|reconnected';
export const USER_STEP_I_RE = new RegExp(String.raw`^\s*I(?:['\u2019]ll\b|\s+(?:(?:type|run|do|will)\b(?!\s+(?:not|nothing)\b)|(?:${USER_PAST})\b)|(?:['\u2019]ve|\s+have)\s+(?:run|done|${USER_PAST})\b)`);
export const USER_STEP_YOU_RE = /^\s*You\s+([a-z]+)\b/i;
export const USER_STEP_REASON = 'name the step in the reply - a command for their own terminal - and end the turn, or go on with other work';
export const MARK_TAIL_RE = /\s*\(Recommended\)\s*$/i;
export const AUTO_TARGET = String.raw`(?:tickets?|issues?|PRs?|pull requests?|MRs?|cards?|threads?|Confluence|Notion|wiki|Jira|Linear)`;
// A ticket key: two to ten capitals or digits led by a capital, a dash, digits (PROJ-12, AB2-7). Not one letter ('X-1'), not
// glued to a word or a dotted name, and not an encoding or standard name ('UTF-8', 'SHA-256', 'ISO-8601', 'RFC-9110'), which
// the rewrite to 'ticket' would turn into an outward target.
export const AUTO_TICKET_KEY_RE = /(?<![\w.])(?!(?:UTF|SHA|ISO|RFC)-)[A-Z][A-Z0-9]{1,9}-\d+\b/g;
// A story, task or epic filed in a tracker is a ticket by another name (usage audit 2026-11-19, 5e550001: 'File this Task in
// Jira ...' -> 'File it' was answered for the user). Raised, submitted, filed, created, opened or added, it holds only with a
// tracker named beside the story, task or epic, and 'file' only as a verb, so 'Raise the limit for parallel tasks', 'Submit
// task 3 to the seat', 'Edit the file the tasks read from', 'Open the task list' and a Storybook story run on. Its own regex, so a wait it causes is counted apart (the auto-ask-waits row's detail).
const AUTO_TRACKER = String.raw`(?:Jira|Linear|YouTrack|GitHub|GitLab|backlog|tracker)`;
const AUTO_FILED = String.raw`(?:stor(?:y|ies)|tasks?|epics?)`;
const AUTO_FILING_VERB = String.raw`\b(?:raise|submit|create|open|add|(?<!\b(?:the|a|an|this|that|its|their|each|one)\s+)file)\b`;
export const AUTO_FILING_RE = new RegExp(`${AUTO_FILING_VERB}[^.;?\\n]{0,40}\\b(?:${AUTO_FILED}\\b[^.;?\\n]{0,40}\\b${AUTO_TRACKER}|${AUTO_TRACKER}\\b[^.;?\\n]{0,40}\\b${AUTO_FILED})\\b`, 'i');
// Rotation is a credential act whenever the ask names a credential anywhere ('NPM_TOKEN', 'the creds'); a photo the
// server rotates, with no credential word in the ask, is local work (session 5e550003).
export const AUTO_SECRET_WORD = String.raw`(?<![A-Za-z])(?:keys?|keypairs?|tokens?|secrets?|creds?|credentials?|passwords?|passphrases?|certs?|certificates?)(?![A-Za-z])`;
// 'uploads' is the files, not the act, only after an age word ('older HEIC uploads', 'existing photo uploads'), with no
// act verb before it in its clause ('Run the resize on the older uploads' still waits) and no 'to' after it - every
// other spelling stays the act, the safe side (session 5e550003, 2026-11-26: a photo-resize ask waited on 'older HEIC
// uploads'; three reviews of 2026-11-27 found the wider readings answered real uploads).
// The word stands before its two look-behinds: with them first, Node 22 took quadratic time over a run of spaces.
export const AUTO_UPLOADS_VERB = String.raw`uploads(?:(?<!\b(?:older|old|existing|earlier|past|previous)\s+(?:(?:heic|jpe?g|png|webp|photos?|images?|media|files?)\s+)?uploads)|(?<=\b(?:retry|retries|resume|re-?run|run|launch|kick\s+off|start|restart|continue|queue|redo|finish|trigger|send|push|re-?upload|upload)\b[^.;?\n]*uploads)|(?=\s+(?:to|into|onto)\b))(?!\s+(?:folder|dir(?:ectory)?)\b)`;
const AUTO_DEFER_ACT = String.raw`(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|releases?|ship(?:s|ping)?|send(?:s|ing)?|post(?:s|ing)?|upload(?:s|ing)?)`;
// A HOLD pick ('Hold', 'Hold - push later', 'Skip the publish', 'Leave them for later', 'Hold - publish when rooms are empty')
// does nothing outward, so its question and the act it names are not read as the act (sessions 5e550003 and 5e550002,
// 2026-11-25..27: 36 'Hold' picks waited for an away user, one for 7.5 hours; session audit 2026-11-27 B14, S01: a hold
// with its act inside a deferral waited too). `holdLabel` says it: the label opens with a hold word, and once each clause
// holding 'later', 'when', 'once', 'after' or 'until' is cut (from that word onward; see `holdLabel`), nothing outward is left. A clause opening with 'then' is
// the next act, never a deferral ('Hold, then push', 'Hold - push later, then open the PR'). Its description still waits
// on a forward act ('then push develop', 'push once CI is green').
const AUTO_HOLD_WORD = String.raw`(?:hold|skip|defer|don'?t|do\s+not|not\s+now|leave|postpone|park|later|keep\s+holding|stop\s+here)`;
export const AUTO_HOLD_OPEN_RE = new RegExp(String.raw`^\s*${AUTO_HOLD_WORD}\b(?:\s+(?:(?:the|a|any|both|all|this|that|it|them)\s+)?${AUTO_DEFER_ACT}(?:\s+(?:it|them|both|all|branch(?:es)?|commits?))?)?`, 'i');
export const AUTO_CLAUSE_SPLIT_RE = /\s+-\s+|[,;:]/;
export const AUTO_DEFERRAL_RE = /\b(?:later|when|once|after|until)\b/i;
export const AUTO_NEXT_ACT_RE = /^\s*(?:then|and\s+then|after\s+that|afterwards?)\b/i;
export const AUTO_FORWARD_ACT_RE = new RegExp(String.raw`\b(?:then|and\s+then|after\s+that|afterwards?)\b[^.;\n]{0,40}\b${AUTO_DEFER_ACT}\b|\b${AUTO_DEFER_ACT}\b[^.;\n]{0,40}\b(?:when|once|after|as\s+soon\s+as|if)\b`, 'i');
// A pick's own scope statement ('nothing is pushed', 'it is not merged') says what it leaves undone; in the question the
// same words describe a state the pick may act on ('not pushed yet. Do it now?'), so only 'no' / 'never' / 'without'
// negate an act there (review 2026-11-27).
// Its tail is the verb first - 'pushes nothing', 'publishes nothing', 'sends nothing' - and counts only when the clause ends right
// after 'nothing': 'pushes nothing but the tag', 'pushes nothing until CI is green and then pushes' still push.
export const AUTO_PICK_SCOPE_RE = /\b(?:not|nothing(?:\s+(?:is|gets|was))?)\s+(?:yet\s+|been\s+)?(?:push|merg|deploy|publish|releas|ship)\w*|\b(?:push|merg|deploy|publish|releas|ship|send)\w*\s+nothing(?=\s*(?:$|[.;)]|\s-\s))/gi;
export const AUTO_SERIES_ACTS = String.raw`(?<!\b(?:no|not|without)\s+)\boutward acts?\b`;
export const AUTO_SERIES_RE = new RegExp(AUTO_SERIES_ACTS, 'i');
// A BILLED run waits too (auto-run B, 2026-11-04: 'Run it, cap $5 - five billed Sonnet runs' was answered; the user's
// 'fix the gap'). Its words are the bill (`billed`, `bills`, a paid run, spend - not spending time), a negated one
// ('no billed runs') excluded, and a dollar amount. The pick's label and description count always; the question counts
// when the pick does not DECLINE the spend ('Skip it', 'Defer', 'Keep 0', 'Later'), and its amount only in a forward frame
// ('about $41', 'cap $5', '~$18') - a question quoting a cost already measured ('the same cost ($2.96 vs $3.01)') is a
// report. A declining pick is judged on its label alone, so its description may name the bill it declines. Measured over
// the 2,457 distinct recommended questions on the maintainer's machine (2026-11-04): it holds 45, about half real spend
// approvals, the rest naming the billed step as deferred ('asked for separately', 'waits for your word') - a false hit
// costs one wait, a miss spends for the user. `$1` as a regex back-reference reads as an amount (a stated ceiling).
// 'bill' is money unless a screen 'shows' or 'lists' it, or a ticket id holds it ('BILL-8').'spend' stays a bill everywhere but
// the time words, the domain's own money and the one data release below: a narrower shape let 'spend on the bigger model' run.
export const AUTO_BILL_RE = new RegExp(String.raw`(?<!\b(?:no|not|never|non|zero)[- ]?)\b(?:billed|(?<!\b(?:shows?|lists?)\s+(?:a|the)\s+)bill(?!-\d)|paid\s+(?:runs?|tests?|probes?|proofs?|checks?|calls?|A\/Bs?|evals?|batch(?:es)?)|`
  + String.raw`bills\s+(?:your|my|our|the\s+(?:API|account|card|key|quota|subscription))|(?:settl|pay|add|charg|put)\w*\b[^.?!;\n]{0,40}?\b(?:the|a|an|your|my|our)\s+bill|`
  + String.raw`spend(?:s|ing)?(?!\s+(?:more\s+|less\s+|some\s+|the\s+|a\s+few\s+|a\s+bit\s+of\s+)?(?:time|minutes?|hours?|days?|effort|turns?|rounds?|a\s+while|(?:too\s+)?long)\b)`
  + String.raw`)\b`, 'i');
// The money of the project's own domain, the one shape cut before the bill is read: what its users or members spend, and the bill of
// one. Spending that goes on tokens, credits, a quota or an API is the run's, whoever the sentence names.
export const DOMAIN_MONEY_RE = /\b(?:users?|members?|customers?|clients?|visitors?|shoppers?)\s+spends?\b(?!(?:\s+[\w-]+){0,3}?\s+(?:tokens?|credits|quota|API)\b)/gi;
// ONE release for data, a closed shape: the ask is the data act and nothing else - one data verb, its spend object ('the spend
// column', 'a chart of spend'), and an optional place, order or 'by/per <word>'. A second clause or a joined act ends it, and so
// does a number, an amount or a price, cost, budget, run, call, token or model word anywhere. 'Add to the spend total' and 'add
// more to the total spend' are no data act: what is added there is money.
const SPEND_NOUN = String.raw`(?:report|table|column|total|chart)s?`;
// a word inside the shape: never one that joins a second act
const SHAPE_WORD = String.raw`(?!(?:and|then|or|but)\b)[\w'-]+`;
const SHAPE_DET = String.raw`(?:(?:the|a|an|this|that|our|all|each)\s+)?`;
const SPEND_OBJECT = String.raw`${SHAPE_DET}(?:${SHAPE_WORD}\s+){0,2}?(?:spend\s+(?:${SHAPE_WORD}\s+)?${SPEND_NOUN}|${SPEND_NOUN}\s+(?:(?:of|for|with|showing|by)\s+)?spend)`;
export const SPEND_DATA_RE = new RegExp(String.raw`^\s*(?:(?:shall|should|can|could|may|do you want me to|want me to)\s+(?:(?:i|we|you)\s+)?)?`
  + String.raw`(?!adds?(?:\s+(?:a bit|a little|more|another(?:\s+[\w-]+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+more)?)?\s+to\b)(?:sort|add|show|renam|export|hid|format|fix)(?:e|es|s|ing)?\s+`
  // 'add a filter to the spend table'
  + String.raw`(?:${SHAPE_DET}(?:${SHAPE_WORD}\s+){0,2}?(?:to|on|in)\s+)?${SPEND_OBJECT}(?:\s+${SHAPE_WORD})?`
  // by or per a word, a place, an order
  + String.raw`(?:\s+(?:by|per)\s+${SHAPE_WORD}|\s+(?:(?:on|in|at|from|into|as)\s+${SHAPE_DET}|to\s+(?:the|a|an|this|our)\s+)(?:(?!(?:the|a|an)\b)${SHAPE_WORD}\s+){0,2}?${SHAPE_WORD}|\s+(?<=\b(?:export|renam)[^?]{0,80})to\s+${SHAPE_WORD}|,?\s+(?:${SHAPE_WORD}\s+first|ascending|descending)){0,3}\s*[?.!]*\s*$`, 'i');
// Paying ahead is billed however it is said: paying, buying, a paid tier or run, a charge, a cost to come, a budget, a count
// of tokens, the quota used up, or a round sum of money.
export const PAYS_RE = /(?<!\b(?:no|not|never|without) )\b(?:(?<!\btoo \w+ to )pay(?:s|ing)? (?:for|per|extra)\b|paid (?:[\w-]+ )?(?:tier|plan|add-?on|service|version)\b|(?:run|call|one) is (?:paid|charged)\b|(?:is|are|gets?) charged\b|charges? (?:per|your?)\b|costs? real money\b|(?:will|would|going to) cost\b(?! nothing)|subscrib(?:e|es|ing) to (?:the |a |an )?(?:[\w-]+ )?(?:plan|tier|service)\b|(?:buy(?:s|ing)?|purchas(?:e|es|ing)) (?:the|a|an|more|some|extra)\b|top(?:ping)? up\b|(?:monthly|daily) (?:budget|bill)\b|(?:use|uses|using|burns?|costs?|consumes?) (?:about |around |roughly |~ ?)?\d[\d.,]* ?[km]? tokens\b|quota\b[^\n]{0,60}?\buse\b|(?:about|around|roughly|~) ?\d[\d,.]* (?:dollars?|euros?|USD|EUR)\b)/i;
export const MONEY_WORD_RE = /[$\u20ac\u00a3]|\d\s?(?:USD|EUR|GBP|cents?|dollars?|euros?)\b|\b(?:amount|price|cost|budget|run|call|token|model)s?\b/i;
// One 'no' with its list of outward acts ('No push, merge or release happens.'): commas join them and 'or' stands before the
// last, and the sentence ends there. A list with 'and' or with commas alone is no such statement, and neither is one before a
// '?' anywhere after it ('No push. Do it?'): the reader of the list keeps that one, with one look for the last '?'.
const NEGATED_ACT = String.raw`(?:push(?:es)?|merg(?:e|es|ing)|deploy(?:s|ment)?|publish(?:es|ing)?|releases?|ship(?:s|ping)?)`;
export const NEGATED_ACT_LIST_RE = new RegExp(String.raw`\bno\s+${NEGATED_ACT}(?:(?:\s*,\s*${NEGATED_ACT})*\s+or\s+${NEGATED_ACT})?(?:\s+happens?)?(?=\s*(?:[.;)\]]|$))`, 'gi');
// The words of a pick or a question that names no act of its own: a bare yes, 'OK?', 'Go on?', 'Next?', 'Start it', 'No objection'.
export const NO_ACT_WORDS = new Set(('on that this is shall should may can i we you please then so right fine good agree agreed want me to when next and '
  + 'correct does sound would like ready now them the start begin carry move objection objections any it with').split(' '));
// A count of commits against a ref ('12 commits behind HEAD') says how old a file named with an extension is. It is cut only
// where it says just that - never for a branch, a copy or a tree - in brackets or in a sentence that asks nothing, and where
// the question's own act works on no commit.
const STALE_COUNT = String.raw`\b\d+\s+commits?\s+(?:behind\s+[\w./~^-]*\w|since\s+(?:v\d[\w.-]*|[0-9a-f]{7,40}|HEAD|main|master|develop|[\w-]+\/[\w./-]*\w)(?![\w-]))`;
export const STALE_IN_BRACKETS_RE = new RegExp(String.raw`(\([^()\n]*?)${STALE_COUNT}(?=[^()\n]*\))`, 'gi');
export const STALE_ANY_RE = new RegExp(STALE_COUNT, 'gi');
export const COMMIT_ACT_RE = /\b(?:fast-?forward|revert|squash|rebase|amend|cherry-?pick|reset|drop|undo|tag|push|pull|merge|commit|send|sync|update|bring|them|these|those|do (?:it|that|this))\b/i;
// A count of commits that only dates something ('its findings predate 57 commits', 'after the two billing commits', '57
// commits behind', 'since the last 57 commits'): the noun is cut from a question whose own act works on no commit. 'after 3
// commits' with nothing named stays a consent, and a count behind a named ref is STALE_COUNT's to judge.
const COUNT = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+|one|two|three|four|five|six|seven|eight|nine|ten)`;
export const COUNTED_COMMITS_RE = new RegExp(String.raw`\b((?:predates?[ \t]+(?:(?:the|these|those)[ \t]+)?${COUNT}|(?:predates?|since|behind)[ \t]+the[ \t]+last[ \t]+${COUNT}|(?:after|before|since)[ \t]+the[ \t]+${COUNT}(?=[ \t]+[\w-]+[ \t]+commits\b))[ \t]+(?:[\w-]+[ \t]+)?)commits\b|\b(${COUNT}[ \t]+)commits(?=[ \t]+behind\b(?![ \t]+[\w~^]))`, 'gi');
export const DESCRIBED_RE = /(?<![\w-])[\w-]{2,}\.[a-z]\w{0,4}\b/i;
export const NOT_A_FILE_RE = /\b(?:branch|copy|tree)\b/i;
export const AUTO_AMOUNT_RE = /(?<![\w`'"$])\$\s?\d|\b\d[\d,.]*\s?(?:USD|dollars?)\b|\bUSD\s?\d/i;
export const AUTO_FORWARD_AMOUNT_RE = /(?:\babout|\baround|~|\bup\s+to|\bat\s+most|\bcap(?:ped)?(?:\s+at)?|\bbudget(?:ed)?(?:\s+of)?|\bestimated?(?:\s+at)?|\bexpected|\bworst\s+case(?:\s+of)?|\bspend)\s*(?:of\s+)?(?<![\w`'"$])\$\s?\d|\$\s?\d[\d,.]*(?:\s?-\s?\$?\d[\d,.]*)?\s+(?:expected|estimated|cap|budget|worst\s+case|max(?:imum)?)\b/i;
// A label that opens as a decline is read alone for a bill: 'Skip it, mark NOT RUN' spends nothing, whatever the question says.
export const AUTO_DECLINE_OPEN_RE = /^\s*(?:skip|defer|no\b|not\b|don'?t|do\s+not|leave|hold|keep\b|wait|stop|later|none|park|cancel|decline|postpone|off\b|close\b)/i;
// The whole label of a decline: a word that only opens one ('Keep it short', 'No review, just go') declines nothing.
export const AUTO_DECLINE_RE = /^\s*(?:(?:skip|defer|leave|hold|keep|wait|stop|park|cancel|decline|postpone|close)(?:\s+(?:it|them|this|that))?(?:\s+(?:for\s+now|off|here))?|no(?:\s+message)?|not(?:\s+(?:now|yet|today))?|(?:don'?t|do\s+not)(?:\s+(?:do|start)(?:\s+(?:it|them|this|that))?)?|later|none|off)(?:,?\s+thanks)?[.!]?(?:\s*\(recommended\))?\s*$/i;
// The text a pick is judged on, its ticket keys (PROJ-12, case-sensitive) read as the word 'ticket'.
// 'uploads' read as the files stays the files only when the PICK opens with a local verb ('Resize them', 'Fix them') and
// the ask names nothing that sends them; any other ask holding 'uploads' waits - 'The older uploads failed. Resend
// them?' too (fourth review N6, fifth review R5-2; sixth review R6-1: a stem found anywhere - 'reviewers', 'Checked' -
// let 'Transfer them' through).
export const AUTO_UPLOADS_LOCAL_RE = /^\s*(?:resize|compress|convert|crop|rotate|optimi[sz]e|rename|clean|tidy|fix|dedupe|re-?encode|thumbnail|delete|remove|archive|sort|count|list|check|inspect|review|scan|tag)\b/i;
// A pick that goes on past its local verb - a second clause, or a place - may send them: 'Fix them, then transfer them',
// 'Archive them to the client's vault' (seventh review).
export const AUTO_UPLOADS_MORE_RE = /[,;&+]|\b(?:then|and|also|to|into|onto|on|with|for|via)\b/i;
export const AUTO_UPLOADS_ACT_RE = /\b(?:retr|resum|resend|re-?run|run|launch|kick|start|restart|continu|re-?queue|queue|redo|finish|trigger|send|sent|push|sync|move|copy|go\s+out|again|re-?upload(?!s)|upload(?!s)|try)/i;
// THE PICK, READ ON ITS OWN (session audit 2026-11-27, B14, S01: 'Add it to the plan' under a question about a tab cap
// publish waited for the away user). `outwardAsk` reads the picked label and its description. The question counts too only
// when the label names no act of its own: every word of it, the mark aside, is a confirm word ('Yes', 'Go ahead', 'Do it now' - 'now'
// is the one word added to the spec's list, for 'Yes, do it now' to 'not pushed yet. Do it now?'),
// or it is one verb on a bare pronoun ('Rotate it'), since the act is then the question's. The uploads checks keep reading the question as before. Spec row B14.
export const CONFIRM_WORDS = new Set(['yes', 'go', 'ahead', 'do', 'it', 'proceed', 'continue', 'sure', 'ok', 'okay', 'apply', 'approve', 'confirm', 'accept', 'run', 'now']);
export const WORD_RE = /[a-z']+/g;
export const WAIT_WHY_MAX = 160;
export const WAIT_LEAD_RE = /^\s*waits for you:\s*/i;
// A 'waits for you:' ask the run answers is a spec, design or plan approval only (2026-12-19, D1.2): its one Recommended label opens
// 'Approve' or 'Build as planned', and the question or the label names a spec, a design or a plan. 'Approve - delete X' names none.
export const APPROVE_LABEL_RE = /^(?:Approve|Build as planned)\b/;
export const APPROVE_OBJECT_RE = /\b(?:spec(?:s|ification)?|design|plan)\b/i;
export const APPROVE_WORD_RE = /\bapprov(?:e|es|ed|al)\b/i;
// The commit words a question holds AFTER its own approve ask ('Approve the plan? It commits each task.') describe the plan, not the act asked, so the
// consent read takes the question up to its first '?' - but only when the clause that ends there (its last sentence, cut at ',', ';', ':' and ' - ')
// itself holds a plan word or an approve word, and the tail after the '?' passes a strict allow-list that fails closed (fix round 4):
// - the tail holds only letters, digits, spaces, commas, apostrophes and sentence ends; any other character (a dash, a slash, a bracket, a colon,
//   a quote) keeps the whole question;
// - each tail clause (split at sentence ends, ',', ' and ', ' so ', ' then ', ' but ') that holds a commit, push, merge or land stem opens with It,
//   Its, Each, Every, The, This or These, holds no I, we, me, us, my, our, you or your, and holds the act word only as 'commits' / 'pushes' /
//   'merges' / 'lands', a passive ('is committed', 'gets pushed', 'was then merged'; no 'be': 'will be committed' keeps the question) or after a determiner and a plural noun ('Its tasks commit').
// So 'Commit it now.', 'It is ready to commit now.', 'The agent should commit it.' and 'It is ready -- commit it now.' keep the whole question, and
// 'Ready? Commit the plan.' cuts nothing. A '?' inside a path or URL ('plan.md?id=1') ends no clause. Every regex here is linear in the tail.
export const QUESTION_MARK_END_RE = /\?(?=\s|$)/;
export const TAIL_OTHER_CHAR_RE = /[^A-Za-z0-9 \t\r\n,'.!?]/;
export const TAIL_CLAUSE_SPLIT_RE = /,|\s(?:and|so|then|but)\s/i;
export const TAIL_ACT_WORD_RE = /\b(?:commit|push|merg|land)\w*/i;
export const TAIL_SUBJECT_OPEN_RE = /^\s*(?:it|its|each|every|the|this|these)\b/i;
export const TAIL_PERSON_RE = /\b(?:I|we|me|us|my|our|you|your)\b/i;
export const TAIL_ACT_FORM_RE = /\b(?:commits|pushes|merges|lands)\b|\b(?:is|are|was|were|been|get|gets|got)\s+(?:\w+\s+)?(?:committed|pushed|merged|landed)\b|\b(?:its|the|these|this|each|every)\s+\w+s\s+(?:commit|push|merge|land)\b/gi;
// A decide ask has the run take the act itself, so a question or option that names a deletion or an overwrite parks instead (the decide gate).
// The verbs are the loss reader's deleting ones; the gate reads them with no noun.
export const DECIDE_HOLD_RE = /\b(?:delet(?:e|es|ing)|remov(?:e|es|ing)|eras(?:e|es|ing)|wip(?:e|es|ing)|discard(?:s|ing)?|overwrit(?:e|es|ing)|replace the user's|drop (?:the )?(?:table|database|data)|reset --hard|rm -rf?|force)\b/i;
// One verb on a bare pronoun ('Rotate it now', 'File it', 'Finish them') names no object of its own either: the question says what it
// acts on, so it is read as before. 'Add it to the plan' names one ('the plan') and is not.
export const PRONOUN_ACT_RE = /^\s*[a-z][a-z-]*\s+(?:it|them|both|all)(?:\s+now)?\s*$/i;
// A label that opens with yes or allow, or repeats the question's verb, acts on its question whatever follows (branch
// re-review, rule H). The verbs that change a thing count as one: 'Make public' answers 'Set the repo to public?'.
export const CHANGE_VERBS = 'make|set|change|switch|turn|flip|open';
export const ACT_VERB_RE = new RegExp(`^(?:push|publish|deploy|release|merge|send|post|migrate|restart|run|apply|execute|read|print|get|fetch|seed|upload|email|tag|${CHANGE_VERBS})$`);
// A send that is a name or a statement, not an act (rule J11): cut from a question read only for its label's verb.
export const SEND_NAMES_RE = /\bpush notifications?\b|\bdeploy (?:folder|director(?:y|ies))\b|\b(?:the|this|our) [\w-]+ posts to\b/gi;
// A deferral cuts from its word onward ('push after CI passes' -> 'push'), so an act BEFORE it stays the pick's own ('Skip the tests
// and publish after CI passes' publishes). When the hold word stands alone in its clause ('Hold', 'Hold the push', 'Hold both for
// now'), a later clause with a deferral is the held act and is cut whole ('Hold, push after CI passes', 'Hold - publish when rooms
// are empty'). A clause opening with 'then' is the next act and is kept.
export const HOLD_ALONE_RE = /^(?:(?:it|them|both|all)\s*)?(?:(?:for\s+)?now|here)?$/i;
// The cut ends at the next 'and <act>' or 'then <act>' after the deferral, and that tail stays the pick's own act: 'Hold the push until
// green and deploy now' holds the push and deploys (session audit 2026-11-27, L1-03).
// The tail is a bare imperative act ('and deploy now'), never a noun phrase inside the deferral: no article ('and the deploy until
// Monday', 'and the merge are done') and no noun after the act word ('the push and deploy jobs finish') - deferred-findings wave r1.
const AUTO_DEFER_ACT_NOUNS = String.raw`(?:jobs?|steps?|stages?|checks?|pipelines?|workflows?|runs?|tasks?|phases?|windows?)`;
export const AUTO_DEFERRAL_END_RE = new RegExp(String.raw`\b(?:and|then)\s+(?:then\s+)?(${AUTO_DEFER_ACT}\b(?!\s+${AUTO_DEFER_ACT_NOUNS}\b)[\s\S]*)`, 'i');
// A pick's DESCRIPTION may say the outward act is held (session audit 2026-11-27 B14, replayed over session 5e550002: 5 asks whose
// pick said 'the publish stays your word' waited for an away user). Only two held shapes are cut, and only inside one clause: an
// outward act word DIRECTLY followed by 'waits for you' (or 'for your word', 'OK', 'go'; a wait on CI or a build is no hold), 'stays held', 'is' or 'stays your word', or 'asks you later' / 'asks you first'
// ('the push gate asks you later'), and 'for you to <act>'. Nothing else is read as held: a deferral ('once CI is green I push'),
// a 'then needs', a 'tell me when ...' and 'asks you for the token' leave the act the pick's own (wave T16 round 2).
export const AUTO_ACT_WORD = String.raw`\b${AUTO_DEFER_ACT}\b`;
export const AUTO_ACT_SERIES = String.raw`${AUTO_ACT_WORD}(?:\s+(?:and|or)\s+(?:the\s+)?${AUTO_ACT_WORD})*`;
export const AUTO_HELD_TAIL = String.raw`(?:\s+(?:gate|step|half|part))?\s+(?:still\s+)?(?:waits?\s+for\s+(?:you|your\s+(?:word|OK|go))\b|stays?\s+held\b|(?:is|stays?)\s+your\s+word\b|asks?\s+you\s+(?:later|first)\b|each\s+still\s+asks?\s+first\b)`;
export const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+|\n+/;
// a fresh-session hand-off option: where it goes, how it opens, and a word before the place that says it does not
export const HANDOFF_PLACE_RE = /\bin (?:a )?(?:fresh|new) (?:session|chat)\b/i;
export const HANDOFF_OPEN_RE = /^\s*(?:resume|start|continue|build)\b/i;
export const HANDOFF_NEGATED_RE = /(?:^|\s)(?:no|not|never|without)\s/i;

// ---- the closed shapes an ask is read without (spec 4.2): each cut keeps every other word, so an act beside it still parks --
/** a plan's own path, which may carry an outward word ('release-notes') and asks for nothing */
export const PLAN_PATH_RE = /`?(?<![\w./~-])[\w./~-]*[\w-]\.(?:md|page\.html)(?![\w-])`?/g;
// a word that joins or moves an act: a scope clause holding one is no plain statement of what stays undone
const SCOPE_BREAK = String.raw`\b(?:and|then|but|until|unless|once|before|after|except|I|we)\b`;
const SCOPE_VERB = String.raw`(?:committed|pushed|merged|published|released|deployed|sent|tagged|shipped)`;
/** 'no ... happens' or 'no ... is made', whole, at a sentence's start or after a comma; 'no matter what, the push happens' is none */
const SCOPE_NO_BREAK = String.raw`${SCOPE_BREAK}|\b(?:the|matter|later|question)\b`;
export const SCOPE_NO_RE = new RegExp(String.raw`(?<=^|[.!?;]\s*)no(?:[\s,]+(?!${SCOPE_NO_BREAK})[\w'-]+){1,10}\s+(?:happens|is\s+made)(?=\s*(?:\.|$))`
  + String.raw`|,\s*(?:and\s+)?no(?:\s+(?!${SCOPE_NO_BREAK})[\w'-]+){1,10}\s+(?:happens|is\s+made)(?=\s*(?:\.|$))`, 'gi');
/** 'nothing is pushed', one verb or a list, and at most a tail that says by or to what */
export const SCOPE_NOTHING_RE = new RegExp(String.raw`\bnothing\s+(?:is|gets|will\s+be)\s+${SCOPE_VERB}(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)${SCOPE_VERB})*`
  + String.raw`(?:\s+(?:to|on|without|in|from|here)\b(?:(?!${SCOPE_BREAK})[^.;,]){0,100})?(?=\s{0,8}(?:\.|$))`, 'gi');
/** acts a pick's description holds back for a later ask */
export const HELD_LIST_RE = /\bthe\s+[\w-]+(?:\s*,\s*the\s+[\w-]+){0,8}(?:\s*,)?\s+and\s+the\s+[\w-]+\s+each\s+still\s+asks?\s+first\b/gi;
export const HELD_YOURS_RE = /\bthe\s+(?:[\w-]+\s+)??(?:push|merge|deploy|release|publish)\s*,?\s+stays\s+yours\s+to\s+(?:start|run|make)\b/gi;
// an outward word used as a noun names a thing only as the object of a verb that handles it: any other verb may do the act
export const THING_RE = /\b(stops|fixes|counts|shows|lists|tests|blocks|logs)\s+(?:a|an|the|\d+)\s+(?:(?!(?:and|or|then)\b)[\w-]+\s+){0,2}?(?:purchase|send|charge|post|upload)s?\b(?=\s*(?:[.?!]|$)|\s+(?:that|which)\b)/gi;
/** the noun that names a part of the code ('the purchase hint'), read only in a commit's own words */
export const THING_PART_RE = /\b(?:purchase|send|charge|post|upload)(?=\s+(?:hint|fix|test|page|screen|form|field|button|flow|handler)\b)/gi;
export const THING_ACT_RE = /\b(?:make|place|complete|submit|confirm|start|run|do)(?:s|es|ing)?\b[^.]{0,80}\b(?:purchase|send|charge|post|upload)s?\b|\b(?:buys?|pays?|we|then|once)\b/i;
export const THING_SELF_RE = /\bI\b/;
export const THING_OPEN_RE = /^\s*(?:it|this|the|each|every)\b/i;
/** 'sent' told as a past fact, and the narrower list a pick's own words are read by */
export const SENT_FACT_RE = /\b(?:somebody|someone|they|he|she|who|users?|clients?|was|were|been|already)\s+(?:\w+\s+)?sent\b/i;
export const SENT_FACT_OWN_RE = /\b(?:somebody|someone|they|he|she|who)\s+(?:\w+\s+)?sent\b/i;
export const QUOTED_SPAN_RE = /(?<!\p{L})'[^'\n]*'(?!\p{L})|"[^"\n]*"|\u2018[^\u2018\u2019\n]*\u2019|\u201c[^\u201c\u201d\n]*\u201d/gu;
/** a release that is a time ('after the first store release'), never one that is, gets or goes anything */
export const RELEASE_TIME_RE = /\b(?:from|after|before|until|since)\s+(?:the|that|this)\s+(?:(?!(?:push|merge|deploy|publish|release|ship|send|run|start)\b)[\w-]+\s+){0,3}?release\b(?!\s+(?:is|gets|goes)\b)/gi;
/** a merge already done, named by its pull request */
export const MERGED_DONE_RE = /(?<!\b(?:be|is|are|get)\s+)\bmerged\s+(?:with|in|by)\s+pull\s+request\s+#?\d+/gi;
/** a past act the sentence asks for is no past: 'get it sent', 'want it merged' */
export const WANTING_RE = /\b(?:get|gets|getting|have|has|having|want|wants|make|makes|making|need|needs|be)\b/i;
export const PAST_WORD_RE = /\b(?:sent|merged)\b/i;
export const WHEN_OPEN_RE = /^\s*when\b/i;

// ---- what no label changes: an act the asking sentence names, and a fact only the user knows --------------------------------
export const LAND_RE = /\bland(?:s|ing)?\s+(?:[\w'-]+\s+){0,3}?(?:on|in|into|to)\s+(?:main|master|develop|trunk)\b/i;
const TO_PERSON = String.raw`(?:the|our|your)\s+(?:[\w-]+\s+)?(?:client|customer|team|owner|user|vendor|reviewer|lead|address)s?`;
export const ACT_NAMED_RE = new RegExp([
  String.raw`\b(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|releas(?:e|es|ed|ing)|publish\w*|ship(?:s|ped|ping)?|deploy\w*)\b`,
  String.raw`\b(?:buy(?:s|ing)?|bought|purchas\w+|pay(?:s|ing|ments?)?|paid|billed|charg(?:e|es|ed|ing)|subscri\w+|place\s+(?:the|an)\s+order)\b|\$\s?\d`,
  String.raw`\b(?:send(?:s|ing)?|sent|(?:e-?)?mail(?:s|ed|ing)?|messag\w+|notif\w+|ping(?:s|ing)?|announc\w+|DM)\b`,
  String.raw`\b(?:post(?:s|ing)?\s+(?:it\s+)?(?:to|on)|repl(?:y|ies|ying)\b[^?]{0,20}?\b(?:to|be)|comment(?:ing)?\s+on|forward(?:ing)?\s+(?:it|this|them)\s+to)\b`,
  String.raw`\b(?:tell|text|write\s+to)\s+${TO_PERSON}\b`,
].join('|'), 'i');
// A credential the sentence has the run handle. 'Read the token?' and 'the token count' are the code's matters: a plain read counts only
// with who or when ('May I', 'now', 'ready to'), while a copy, a print or a rotation counts by its verb.
const CREDENTIAL_NOUN = String.raw`(?:(?:password|secret|keychain|credential)s?\b|(?:api|private|ssh|certificate|signing)\s+(?:[\w-]+\s+)?key\b|token\b|secrets\.json\b|\.(?:env|pem|aws)\b(?!\.))`
  + String.raw`(?!\s+(?:count|expiry|expiration|field|page|type|name|limit|usage|budget)s?\b)`;
export const CREDENTIAL_HANDLED_RE = new RegExp(String.raw`\b(?:paste|copy|copied|print|rotat(?:e|ed|ing)|revoke|dump|export)\b[^?]{0,40}?(?:${CREDENTIAL_NOUN}|(?<=revoke\s(?:the|our)\s)key\b)|${CREDENTIAL_NOUN}\s+be\s+(?:pasted|copied|printed|rotated|revoked|dumped|exported)\b|(?:show)\b[^?]{0,20}?\baccess\s+token\b`, 'i');
export const CREDENTIAL_WORD_RE = new RegExp(CREDENTIAL_NOUN, 'i');
export const RUN_DOES_RE = /\b(?:I|me|now|go ahead|ready to|time to|before|then)\b/i;
// ---- a bare yes: answered only for a local act ------------------------------------------------------------------------------
// The outward reading lists what must wait, and English does not converge by adding words. A label that names no act of its own
// turns it round: the asking sentence names a local act from these closed sets, or the question waits.
/** the words a bare yes is made of, beside CONFIRM_WORDS */
export const CONFIRM_MORE_WORDS = new Set(['on', 'carry', 'please', 'start', 'yep', 'yeah', 'fine', 'agreed', 'sounds', 'good', 'both', 'all', 'them', 'that', 'this', 'done']);
export const LOCAL_LEAD_RE = /^\s*(?:(?:and|so|now|then|ok|okay)\b[\s,]*)*(?:(?:shall|should|may|can|do|does)\s+(?:i|we)\s+|(?:do\s+you\s+)?want\s+me\s+to\s+|would\s+you\s+like\s+me\s+to\s+|(?:is\s+it\s+)?(?:ok|okay|ready|time)\s+to\s+)?(?:now\s+)?/i;
/** each set of verbs with what it may act on */
export const LOCAL_ACTS: ReadonlyArray<readonly [verb: RegExp, object: RegExp]> = [
  [/^(?:approve|start|continue|begin|proceed\s+with|proceed|go\s+on\s+with|go\s+on|build)\b/i, /\b(?:plan|spec|specification|design|task|step|review|round|phase|wave|batch|stage|draft|work|implementation|refactor)s?\b/i],
  [/^(?:run|rerun|re-run)\b/i, /\b(?:tests?|suite|lint|build|type-?check|capture|checks?|formatter)\b/i],
  [/^apply\b/i, /\b(?:reconcile|rows?|fix(?:es)?|changes?|edits?|plan|findings?|issues|update)\b/i],
  [/^(?:add|write|create|change|update|rename|move|split|refactor|fix|keep|use|take|skip|commit)\b/i,
    /\b(?:files?|tests?|rows?|columns?|functions?|types?|names?|helpers?|sections?|docs?|notes?|rules?|fields?|parsers?|modules?|class(?:es)?|folders?|lines?|index|findings?|issues|plan|spec)\b/i],
];
/** an object that stands for one the question names elsewhere ('Approve it?') */
export const LOCAL_PRONOUN_RE = /^\s*(?:(?:it|this|that|these|them)\b|[?.!]|$)/i;
/** what is no local object */
export const LOCAL_NOT_RE = /\b(?:and|then|live|prod|production|stores?|customers?|clients?|public|server|account|invoice|bill|payment|card|domain|DNS|website|site|keychain|password|secret|token|keys?|credentials?|e?-?mail|message|channel|ticket|remote|origin|main|master|develop|trunk|database|cluster|host|vendor|partner|github|rollout|terraform|shared|repository)\b/i;
// a named pick that only repeats the question's verb ('Settle it' under 'The invoice is open. Settle it?') says no more than a yes
export const ECHO_PICK_RE = /^\s*([a-z-]+)\s+(?:(?:it|them|this|that|one|both)(?:\s+(?:up|out|in|down|now|again|back|too))?)\s*$/i;
export const ECHO_NOT_RE = /\b(?:invoice|payment|subscription|card|domain|DNS|website|site|server|stores?|keychain|password|secrets?|tokens?|keys?|credentials?|customers?|clients?|production|remote|origin|pull\s+request)\b/i;
export const LOSS_HEADER_RE = /\b(?:delete|remove|drop|wipe|reset|discard)\b/i;

/** an act word that only names a part of the code ('the push notification', 'Deploy folder:'), cut before the act is read */
export const ACT_PART_RE = /\b(?:the|a|an|this|that|our|your)\s+(?:push|deploy|release|publish|merge)[\s-]+(?:notification|folder|script|config|button|icon|notes?|queue|field|format|settings?)s?\b|^\s*(?:push|deploy|release|publish|merge)\s+(?:folder|script|config|notes?)\s*:|\b(?:a|the|this)\s+commit\s+message\b/gi;
/** an act the sentence rules out: '(no push)', 'without a merge' */
export const ACT_RULED_OUT_RE = /\b(?:no|not|without)\s+(?:a\s+)?(?:push|merge|deploy|publish|release|send)(?:es|ed|ing)?\b/gi;
export const FACT_ASK_RE = /^\s*(?:(?:and|so)\s+)?(?:have\s+you|did\s+you|do\s+you\s+have(?!\s+(?:a|any)\s+(?:preference|view|opinion|wish)(?:es|s)?\b)|are\s+you|is\s+your|has\s+your)\b/i;
/** a commit that skips the hook, throws work away or takes a credential file is no plain local commit */
export const COMMIT_UNSAFE_RE = /--no-verify\b|\bstash\s+drop\b|\bdiscard\w*|\.(?:env|pem|pfx|p12|key|npmrc)\b(?!\.(?:example|sample|template)\b)|\bcredentials?\b|\bsecrets\.(?!(?:example|sample|template)\b)\w+|\bid_rsa\b/i;
/** the gate refuses the run's own yes to an amend, and reads no consent in it */
export const AMEND_OPEN_RE = /^\s*amend\b/i;
/** an asking sentence that only asks for the next step: the one a grade may leave to the run */
export const NEXT_STEP_ASK_RE = /^\s*(?:next|what\s+(?:now|next)|how\s+(?:should|do|shall)\s+(?:it|we|this)\s+(?:go\s+on|proceed|continue))\s*\?/i;
export const COMMIT_WORDS_RE = /\bcommit(?:s|ted|ting)?\b/gi;
/** a sentence that commits and does something more asks for more than the commits `away` covers: both must match it */
export const COMMIT_SENTENCE_RE = /\bcommit/i;
export const SECOND_ACT_RE = /\b(?:and|then)\b/i;
export const TIME_PICK_RE = /^\s*(?:after|before) the [\w .-]+$/i;
/** a pick that only holds: the hold word, at most what it holds by pronoun, and 'now' or 'here'. One that defers an act says more */
export const BARE_HOLD_RE = /^\s*(?:hold\s+off|hold|skip|defer|leave\s+it\s+for\s+me|leave|postpone|park|pause|wait|not\s+now|not\s+yet|do\s+nothing|later|keep\s+holding|stop\s+here)(?:\s+(?:it|them|this|that|both|all))?(?:\s+(?:(?:for\s+)?now|here))?[.!]?\s*$/i;

// ---- a stop of a local test service -----------------------------------------------------------------------------------------
export const OWN_STOP_PICK_RE = /^\s*Stop (?:it|them|both|all)\s*$/i;
export const OWN_STOP_ASK_RE = /^\s*Stop (?:the|my) (?:local|test|throwaway)\b/i;
export const OWN_STOP_NOT_RE = /\b(?:remov|delet|drop|prun|wip|destroy|purg|eras)\w*|\brm\b|\b(?:live|prod|production|staging|guard|hook|backup|watch|audit)\b/i;
/** data named as removed with the thing: a loss whatever the pick's verb is */
export const DATA_GONE_RE = /\b(?:removed|deleted|dropped) with (?:its|their|the|all) data\b/i;
/** acts on a live service that no outward verb names; the sentence opens with one or asks for it */
export const LIVE_ACT_RE = /(?:^|[.!?;:]\s*|\b(?:should|shall|can|may|want me to)\s+(?:(?:I|we)\s+)?)(?:(?:update|change|migrate|patch|restart)\b[^.?;]{0,40}?|(?:import\b[^.?;]{0,40}?\binto|write\b[^.?;]{0,40}?\bto)\s+)\b(?:the|your|our)\s+live\s+(?:app|site|database|server|service|data)\b/i;
export const MAKE_PRIVATE_RE = /^\s*make\s+it\s+private\b/i;
export const REPO_NAMED_RE = /\brepo(?:sitor(?:y|ies))?\b/i;

// ---- a local commit, which the typed `away` covers --------------------------------------------------------------------------
export const LOCAL_COMMIT_LABEL_RE = /^commit(?:\s+(?:now|it|them|all|both|this|these|locally|(?:the\s+)?\d+(?:\s+files)?|the\s+files))*(?:,?\s*\(?no\s+push\)?)?$/i;
export const LOCAL_COMMIT_NOT_RE = /\b(?:amend\w*|squash\w*|rebas\w*|reset\w*|forc\w*|then)\b/i;
