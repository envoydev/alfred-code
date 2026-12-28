// guard-stop-contract-auto-ask-constants.mts - the patterns an ask's text, options and pick are judged by, and what the denial of an auto-run ask says.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { AUTO_ACT_SERIES, AUTO_ACT_WORD, AUTO_FILING_RE, AUTO_HELD_TAIL, AUTO_SECRET_WORD, AUTO_SERIES_ACTS, AUTO_TARGET, AUTO_UPLOADS_VERB } from './guard-stop-contract-ask-constants.mts';
import { OUTWARD_CREDENTIAL, OUTWARD_PRODUCTION, OUTWARD_PUBLIC } from './guard-stop-contract-outward-constants.mts';

/** an outward act: the ask waits for the user, whoever is at the terminal unless the user typed `present` */
export const AUTO_OUTWARD_RE = new RegExp([
  // A negated act is the opposite statement ('Commit locally (no push)', 'without pushing'): session 5e550003,
  // 2026-11-25..27 - 11 local commit asks waited for an away user on such a line. AUTO_PICK_SCOPE_RE takes the pick's own.
  String.raw`(?<!\b(?:no|never|without)\s+)\b(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|release[sd]?|ship(?:s|ped|ping)?)\b`,
  String.raw`\b(?:pull requests?|merge requests?|PRs?|MRs?)\b`,
  String.raw`\b(?:open|create|raise|submit|file|report)\b[^.;?\n]{0,40}\b(?:issues?|tickets?|bugs?|incidents?)\b`,
  AUTO_FILING_RE.source,
  // Opening a thing to the public, running on production, reading a credential (branch review O4; rules G and J10).
  ...OUTWARD_PUBLIC, ...OUTWARD_PRODUCTION, ...OUTWARD_CREDENTIAL,
  // The series ask the auto-run contract asks for (one ask for N outward writes, its question naming 'outward acts') waits for
  // the user whatever verb its label uses: a pick made here would read as the user's approval of N writes (final review 2026-11-18).
  // 'no / not / without outward acts' is the opposite statement ('Commit locally - no outward acts') and runs on.
  AUTO_SERIES_ACTS,
  // A comment or a page, ticket or post write holds only with an outward TARGET: a comment on a ticket, a page update aimed at
  // Confluence. The bare words ('Add a comment to the function', 'Update the docs pages', 'Comment out the test', the
  // 'post-install' script) are local work and run on. A ticket key is rewritten to 'ticket' first (`outwardAsk`, guard-stop-contract-steps-4.mts), because
  // this pattern is case-insensitive and a key shape would read 'post-1' as one. Known false hold: 'Add a comment in the
  // issue parser'.
  String.raw`\bcomment(?:s|ed|ing)?\b(?![- ]out\b)[^.;?\n]{0,40}\b(?:on|to|in)\b[^.;?\n]{0,30}\b${AUTO_TARGET}\b|\bcomment\s+on\b`,
  String.raw`\b(?:update|create|edit|post|add)\b[^.;?\n]{0,40}\b(?:${AUTO_TARGET}\b(?!\s+files?\b)|(?:pages?|comments?|posts?)\b(?!-)[^.;?\n]{0,30}\b(?:on|to|in)\b[^.;?\n]{0,20}\b${AUTO_TARGET}\b)`,
  // ... but not the fresh-session cost line ('this chat sends about 226k tokens with every message', '~254k tokens re-sent
  // per message'), so auto-mode can step past a fresh-session ask. Measured over the 2,656 real recommended questions to
  // 2026-10-16: this and the money-word narrowing below drop 91 of 955 hits, every one a cost line, the pay idiom or a URL
  // path, and add none.
  String.raw`(?<!\btokens\s(?:re-)?)\b(?:post(?:s|ed|ing)?|send(?:s|ing)?|sent|e-?mail(?:s|ed|ing)?|upload(?:ed|ing)?|${AUTO_UPLOADS_VERB}|announc(?:e|es|ed|ing)|notif(?:y|ies|ied))\b(?!-)(?!\s+(?:about\s+|roughly\s+|~)?\d[\d.,]*\s?k?\s+tokens\b)`,
  String.raw`\b(?:delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|prun(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:remote|origin|upstream|branch(?:es)?|tags?|releases?|repo(?:sitor(?:y|ies))?|environments?)\b`,
  String.raw`\breset\b[^.;?\n]{0,40}(?:--hard|\bhard\b|\borigin\b|\bupstream\b|\bbranch\b)`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing)|wip(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:database|db|tables?|schemas?|collections?|data)\b`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing))\b[^.;?\n]{0,10}\b(?:it|them)\b[^\n]{0,80}\b(?:database|db|tables?|schemas?)\b`,
  String.raw`\b(?:databases?|db|tables?|schemas?)\b[^\n]{0,80}\bdrop(?:s|ped|ping)?\b`,
  String.raw`\bforce[- ]?push|--force\b|\brotat(?:e|es|ed|ing|ion)\b(?=[\s\S]*${AUTO_SECRET_WORD})|${AUTO_SECRET_WORD}[\s\S]*\brotat(?:e|es|ed|ing|ion)\b|\brevok(?:e|es|ed|ing)\b|(?<![/\w.-])(?:pay(?!\s+for\s+(?:itself|themselves|(?:the\s+|its\s+|their\s+)?(?:agent\s+)?seats?)\b)|purchas(?:e|es|ed|ing)|buy|charg(?:e|ed|ing))\b`,
].join('|'), 'i');
export const CREDENTIAL_READ_RE = new RegExp(OUTWARD_CREDENTIAL.join('|'), 'i');
export const AUTO_HELD_CLAUSE_RE = new RegExp([
  String.raw`${AUTO_ACT_SERIES}${AUTO_HELD_TAIL}`,
  String.raw`\bfor\s+you\s+to\s+${AUTO_ACT_WORD}`,
].join('|'), 'gi');

export const LOSS_WHY = 'a loss - discarded work, a guard off or deleted data';
export const COMMIT_CONSENT_WHY = 'a commit or push consent - it needs the user\'s own OK';
export const GENERIC_WORDS_RE = /\b(?:go ahead|do it|approve[ds]?|yes)\b/gi;
// The same words without the g flag: `.test` on a g regex keeps lastIndex between calls.
export const HAS_GENERIC_WORD_RE = new RegExp(GENERIC_WORDS_RE.source, 'i');

// A question that puts the commit act ahead in the passive ('It will be committed now.', 'It is ready to be committed now.'): the commit gate's reader
// finds no consent verb in 'committed', so the question is read here. Only a modal or 'ready to' before 'be' counts - 'is committed' and 'has been
// committed' describe a past act - and the park is the safe side of a doubt: it holds the pick for the user, the gate's own reader stays as it is.
export const PASSIVE_COMMIT_AHEAD_RE = /\b(?:will|would|can|could|shall|should|must|may|going to|ready to|about to|to)\s+be\s+(?:committed|pushed|merged|published|released|shipped|landed)\b/i;

/** the project ask of a workspace run, as isProjectAsk says it: the skill's question, a count, and the words of the script's `own:` line */
const OWN_FILES = String.raw`type '\.' for this folder's own files\.?`;
const COUNT = String.raw`\(\d+ of \d+\)`;
export const PROJECT_ASK_RE = new RegExp(String.raw`^\s*waits for you:\s*which projects should this run on\?(?:(?:\s+${COUNT})?(?:\s+${OWN_FILES})?|\s+${OWN_FILES}\s+${COUNT})\s*$`, 'i');

// The calls of the time-estimate skill (habits-dev-time): the header of the first question, and how that question opens, both as SKILL.md
// words them. A header alone is a word any ask may carry.
export const DEV_TIME_ASKS: ReadonlyMap<string, readonly string[]> = new Map([
  ['Dev time', ['Which work should the estimate cover?', 'Do you need a commit message for this work?',
    'Git has no name for you in this repository. Which of the listed authors are you? Several go in as free text, by number.']],
  ['Profile', ['What is your development experience?', 'How long have you worked on this project?']],
]);

export const PARK_TEXT = (why: string): string => `Not asked - auto-run is on and this act waits for the user (${why}). Leave it undone, list it under 'Left for you' with what it needs, and go on with the work that does not need it. First look for another honest way to finish the task; a way never reaches this effect by another route.`;
export const DECIDE_TEXT = 'Not asked - auto-run is on. Decide it yourself: take the option you would recommend (for a multi-select, the set you would recommend), log it in the close as auto: <question> -> <choice>, and go on.';
export const REPEAT_TEXT = 'Not asked again - stop asking: write the park line for this act under Left for you (or take your own pick for a decide ask) and go on.';
export const COVERED_TEXT = 'Not asked - the user already gave the OK for it: do it without an ask.';
export const HOLD_TEXT = "Not answered - only the user can hold work. Take the working option where their request covers it; else leave the step out and list it under 'Left for you:'. Write 'Deferred by you' only for a pick a person made.";
export const AWAY_COMMIT_TEXT = 'Not asked - the user typed auto-run on away, which covers local commits: finish the review, write the receipt with --authorized "auto-run on away", and commit on the current branch. Never amend a pushed commit, push, merge or tag on it.';
export const AWAY_COMMIT_REST = ' Send the other questions of this ask again without the commit one: they are answered there.';

/** an option that names a fresh session: by its label, or by a description that opens with the act */
export const FRESH_OPT_RE = /\b(?:fresh session|new session|fresh chat)\b/i;
export const FRESH_DESC_RE = /^\s*(?:resume|start|continue|run|open|move|hand)\b[^.]{0,40}\b(?:fresh session|new session|fresh chat)\b/i;
/** a typed prompt that asks for a fresh session itself */
export const FRESH_ASKED_RE = /\b(?:fresh|new) (?:session|chat|conversation)\b|\/clear\b|\bclear (?:the |this )?(?:context|chat|conversation)\b|\bstart over\b/i;
/** a backticked span or a fenced block: code, which keeps its own quotes */
export const CODE_SPAN = /```[\s\S]*?```|`[^`\n]*`/g;
/** words that carry no content where a question's 'Recommended:' text is matched to an option */
export const STOP_WORDS = new Set(['recommended', 'after', 'before', 'with', 'this', 'that', 'then', 'your', 'from', 'into', 'first', 'them', 'they', 'there', 'will', 'would', 'should', 'which', 'what', 'when', 'here', 'more', 'only', 'just', 'than']);
/** an ask that opens new work: a plan, a task command, an approval or a new scope */
export const NEW_CYCLE_ASK_RE = /\b(?:plans?|task-solve|task-design|approve|new (?:scope|cycle))\b/i;
// A stale figure the ask already states ('Last measured: ~157k ...') is REPLACED by the fresh one, never left beside
// it (usage audit 2026-11-03 U12, 5e550127: two contradicting figures in one ask).
// A token figure only - after a colon, or one with its k (final review M3: 'measured 3 suites' is a count) - and up to its
// sentence's end, a '.' before a space or the end (a '.' inside '1.5x' cut the question there).
export const MEASURED_RE = /\b(?:last )?measured(?::\s*~?\d[\d.,]*k?|\s+~?\d[\d.,]*k)\b[^\n]*?\.(?=\s|$)/i;
/** the repository state an ask names; a push counts in a git shape only (GIT_PUSH_RE) */
export const GIT_STATE_RE = /\b(commit|branch|pull request|\bPRs?\b|merge|rebase|stash|staged|unstaged|uncommitted|untracked|deploy(ed|ment)?|pipeline|\bCI\b|workflow run|job)\b/i;
export const GIT_PUSH_RE = /\bgit push\b|\bunpushed\b|\bpush(?:ed|ing)?\s+(?:it|them|this|that|now|develop|main|master|origin|upstream|the\s+(?:branch|commits?|tags?|diff|changes?|fix))\b|\bpush(?:ed|ing)?\s+(?:\S+\s+){0,2}?to\s+(?:origin|the remote|remote|upstream|develop|main|master|github|gitlab)\b|\borigin\//i;
