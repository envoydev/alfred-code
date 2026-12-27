// The prelude's named values: the names, limits, texts and patterns its parts read, the global a block leaves, and the three small
// helpers more than one part reads.
// A part of hook-prelude.mts - read the header there; nothing here reads the environment, a file or the clock at load.

import type { BlockRecord, Payload } from './hook-prelude-types.mts';

// What the dispatchers and guards leave on the process: the block verdict, and the acts a dispatcher lists once per call.
export const hookGlobal = globalThis as unknown as { PARK_ONCE?: unknown; BLOCK_VERDICT?: BlockRecord | undefined };
export const CORE_PLUGIN = 'alfred-code';
// R86: what these stop cannot be undone, so GATE 4 never stands them down - each reads neverSetUp()
// itself and skips its block row there instead. The desktop exec gate that joined them (final review IM2) left in
// complexity stage 1 (B12): 0 fires in 442 sessions, and the stack ships no desktop server since 2.10.1. The web-command guard
// joined them (2026-12-11): a command that runs a download, the clipboard or encoded text as code cannot be undone, and a
// guard a minimal profile or a repo never set up dropped would leave that open exactly where nothing else is installed.
export const PROTECTIVE = new Set<string>(['guard-catastrophic-rm', 'guard-secret-value', 'guard-protected-force-push', 'guard-web-command']);
// The grader's skill names, the shipped one first: a copy, a typed stack or a run under the old name acts until 4.0.0.
export const SCORING_SKILLS = Object.freeze(['mode-output-scoring', 'mode-output-scorer']);   // legacy name, until 4.0.0
export const MODE_LIKE_RE = /^--(?:mode-[a-z][a-z0-9-]*|auto-mode|score-(?:on|off))$/;
export const WALK_TAIL_BYTES = 2 * 1024 * 1024;
export const isPlainObject = (value: unknown): value is Payload => value !== null && typeof value === 'object' && !Array.isArray(value);
// A read that failed because the file is not there - the one failure a strict presence read still counts as absent.
export const fileMissing = (error: unknown): boolean => isPlainObject(error) && (error as { code?: unknown }).code === 'ENOENT';
// A session id as a file or folder name: a separator, a space or any other character outside [\w.-] becomes `_`, and a
// whole `.` or `..` is `_`, so no id names a path outside the scoring's folder (R31).
export function safeSession(id: unknown): string
{
    const s = String(id === undefined || id === null ? '' : id).replace(/[^\w.-]/g, '_');
    return /^\.*$/.test(s) ? '_' : s;
}

// ---- the switches (hook-prelude-gates.mts) and the matcher reader (hook-prelude-matcher.mts)

// GATE 5. The core's `hook_profile` userConfig is a plain string, default `standard`: these are the
// three values it reads, and any other value is read as `standard`.
export const HOOK_PROFILES: string[] = ['minimal', 'standard', 'strict'];
// The rule loader carries the project's rules: no off-list or profile stands it down (workspace stage 4c).
export const UNSWITCHABLE = new Set(['rules-session']);
// A hook's OLD name in the csv still switches it off (audit 2026-10-20, the hooks track's minor list: the csv is the
// user's own text, and an update never rewrites it). Old name -> new, the manifest's `renamed.hooks`, copied here so the
// prelude stays standalone; tests/hook-prelude-review.test.mts holds the two equal. A value may name a PART (`<hook>:<part>`, E-batch B-m6:
// the retired memory-session.js's host traps live on as preferences-session's `host`): it switches that part off in partOff, never a hook.
export const HOOK_RENAMED: Readonly<Record<string, string>> = Object.freeze({ 'guard-answer-length': 'communication-reminder', 'guard-answer': 'communication-reminder', 'memory-session': 'preferences-session:host',
    'guard-answer:scorer': 'communication-reminder:scoring', 'guard-answer:scoring': 'communication-reminder:scoring',
    'guard-stop-contract:scorer': 'guard-stop-contract:scoring' });   // until 4.0.0
// A hook's PART is switched off as `<hook>:<part>` in the same csv (the env audit of 2026-10-21 folded six per-part keys
// into it). The old key at `0` still turns the part off for the 2.x line: an update folds it into the csv, and a plugin
// update can land before that update runs. Matching is exact like hookDisabled's; a part entry never stands the whole
// hook down. Part -> its old key suffix; meta/migrations.json's fold entries carry the same pairs.
export const PART_SWITCHES: Readonly<Record<string, string>> = Object.freeze({
    'docs-session:block': 'DOCS_BLOCK', 'docs-session:gate': 'DOCS_GATE', 'docs-session:ask': 'DOCS_ASK',
    'guard-ungated-commit:push': 'PUSH_GATE', 'guard-stop-contract:rotate': 'ROTATE_ASK', 'guard-stop-contract:done': 'DONE_GATE',
});
// A matcher of these characters alone is a list of exact names, split on `|` or `,`.
export const NAME_LIST_RE = /^[A-Za-z0-9_\- ,|]+$/;

// ---- the mode commands (hook-prelude-flags.mts, hook-prelude-modes.mts)

export const FLOW_FAMILY_RE = /^(?:alfred-code:)?(?:alfred-)?(?:task|capture|loop|issue|mode)-[a-z][a-z0-9-]*$/;
export const MODE_COMMAND_RE = /^\/alfred-code:mode:(scoring|auto-run|auto-compact|guard-level)$/i;
export const MODE_FIELD: Readonly<Record<string, string>> = { scoring: 'scoring', 'auto-run': 'autoRun', 'auto-compact': 'compact', 'guard-level': 'guardLevel' };
export const GUARD_LEVEL_WORDS = Object.freeze(['high', 'medium', 'low']);   // the one word guard-level takes, where the others take on or off
// The switch typed as a plain message (route A): the mode's name, then only words its command takes, on one line. Read as the command,
// or as no switch.
export const PLAIN_SWITCH_RE = /^\s*(auto[- ]run|auto-compact|scoring|guard-level)((?:[ \t]+[\w-]+)+)[ \t]*\.?\s*$/i;
// A typed command's row is its own tags and nothing else; tags with words around them are text the user pasted.
// Limit: a paste of the bare row alone reads as the command.
export const WHOLE_COMMAND_RE = /^(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>[^<]*<\/command-name>\s*(?:<command-message>[^<]*<\/command-message>\s*)?(?:<command-args>(?:(?!<\/command-args>)[\s\S])*<\/command-args>\s*)?$/;
export const PRESENCE_WORDS: readonly string[] = Object.freeze(['present', 'away']);   // the word auto-run takes after `on`
export const WINDOW_WORD_RE = /^\d+[km]?$/i;   // auto-compact's one extra word after on or off: a window size, as 400k, 1m or 400000
export const COMMAND_TOKEN_RE = /^\/[A-Za-z0-9:_-]+$/;
export const COMMAND_GROUP_MAX = 6;
// Another session is RUNNING when its own transcript, beside this one, was written within the last ten minutes - the
// same idle span the docs hook reads as the user being away. A stamp left by a finished run, or by the session a
// fresh-session hand-off came from, is no live run, so a new start replaces it.
export const OTHER_LIVE_MS = 10 * 60 * 1000;

// ---- the plugin walk and the run marker (hook-prelude-walk.mts, hook-prelude-flow.mts)

export const PLUGIN_WALK_RE = /(?:<command-name>|^\s*)\/[a-z0-9-]+:(init|update|configure|validate|install|setup)(?=<\/command-name>|\s|$)/;
export const SUMMARY_WALK_RE = /(?<![\w/.-])\/[a-z0-9-]+:(init|update|configure|validate|install|setup)\b/;
export const WALK_MODE_COMMAND_RE = /(?:<command-name>|^\s*)\/alfred-code:mode:/;
export const SLASH_PROMPT_RE = /^\s*(?:<command-(?:message|name)>|\/[A-Za-z][\w:-]*(?:\s|$))/;
export const NOT_TYPED_RE = /^\s*<(?:bash-(?:input|stdout|stderr)|local-command-(?:stdout|stderr|caveat))\b/;
export const LOCAL_OUTPUT_RE = /^\s*<local-command-(?:stdout|stderr)>/;
// What the no-ask line says for each cause compactCause (hook-prelude.mts) gives.
export const COMPACT_SAID: Readonly<Record<string, string>> = { project: 'ALFRED_CODE_AUTO_COMPACT=1', 'auto-run': 'auto-run is on' };

// ---- the AUTO stamp's proof (hook-prelude-proof.mts): the bytes read near the stamp's own offset, then the wider span, and the
// shortest quote that names one turn

export const AUTO_NEAR = 64 * 1024;
export const AUTO_WINDOW = 5 * 1024 * 1024;
export const AUTO_WORDS_MIN = 8;

// ---- the idle compaction (hook-prelude-idle.mts) and the short-lived links (hook-prelude-links.mts)

export const IDLE_NOTICE_RE = /^Compacted (?:while idle\b|using a summary written while you were away\b)/;
export const IDLE_GAP_MS = 50 * 60000;
// The context an idle compaction starts at, and the lowest value the setting takes.
export const IDLE_MIN_TOKENS = 200000;
export const IDLE_MIN_TOKENS_FLOOR = 100000;
// A session id a points row may join into a path: Claude Code's are UUIDs; a separator or a leading dot never steers a read.
export const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const SHORT_LIVED_MAX_S = 60 * 60;
export const LINK_RE = /https?:\/\/[^\s'"`<>\\]+/gi;
export const LINK_JWT_RE = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;

// ---- the guard ask and the parked acts (hook-prelude-host.mts, -park.mts, -verdict.mts)

// The hooks that answer a Cursor payload in Cursor's own shape, so GATE 6 lets them through (the rule loader, workspace stage 4a).
export const CURSOR_RUNS = new Set<string>(['rules-session']);
// Guards ask instead of block (2026-11-25). A guard that stops a PreToolUse call hands its reason to askOrBlock: where a
// person can answer, Claude Code's own permission prompt shows the guard's first sentence (Yes runs the call; No refuses it
// and ends the turn, and the model gets the full reason at the user's next message - asked-calls.mts); where nobody can, the
// call is denied with the full reason, as before.
export const ASKED_PREFIX = 'A guard asked the user about this call: ';
// After a No, Claude Code ends the turn and the model writes nothing until the user does (live, 2026-11-27, 2.1.332).
export const ASK_RECOMMENDATION = 'Recommended: No, unless you meant this call - after a No, Claude stops until you write.';
// The texts of a deny that is no prompt (guard prompt classes, 2026-12-03): a route's lead line, a park's second line and the
// two lines a park may carry - the push line for the main session's first park of a run, the report line for a seat.
export const ROUTE_LEAD = 'Not asked - take this route instead: ';
export const PARK_GO_ON = "Auto-run goes on: do the work that does not need this act, and list it under 'Left for you' in the close. Do not reach this act by another command. First look for another honest way to finish the task; a way never reaches this effect by another route. When the user's next message comes, run an act that is still needed again yourself: the guard then asks them with a prompt. Never hand them a '! ' command.";
// The same park where the guard can ask no one later: level low, or the prompt switched off.
export const PARK_NO_PROMPT = "Auto-run goes on: do the work that does not need this act, and list it under 'Left for you' in the close. Do not reach this act by another command. No prompt can come for it in this session: list the act and what would allow it under 'Left for you'. Never hand the user a '! ' command.";
// Under the typed `present` nothing is parked, so a deny that is no prompt says how the user is reached instead.
export const PRESENT_NO_PROMPT = "The user is present, but this permission mode shows no prompt, so nobody was asked and nothing is parked. Put it to them now through the question tool: name this act and offer 'Leave it out' and 'I switch the mode' (Shift+Tab). After the switch run the same act again: the guard then asks them.";
export const PRESENT_PROMPTS_OFF = 'The user is present, but guard prompts are switched off (ALFRED_CODE_GUARD_ASK=0), so nobody was asked and nothing is parked. Leave the act out, and say so in the close.';
export const PRESENT_SEAT = "The main session asks the user: hand this act back in your report as 'Ask the user: <the act>' and go on with the rest. The main session then runs it, and the guard asks there.";
// `dontAsk` refuses the question tool too and is no stop of Shift+Tab, so nothing is left to put to the user in this session.
export const PRESENT_DONT_ASK = "The user is present, but the dontAsk mode refuses every prompt and the question tool, so nobody was asked and nothing is parked. Leave the act out, list it under 'Left for you', and say that it needs a session in a mode that prompts.";
// The env value a dispatcher sets for a guard it runs inside its own block (the --with-sensitive runner's line): that guard
// reports its class and route, and the dispatcher parks once.
export const GUARD_NESTED_ENV = 'ALFRED_CODE_GUARD_NESTED';
export const PARK_ACT_MAX = 300;
export const PARK_REASON_MAX = 200;
export const PARK_SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'Monitor', 'Shell']);
export const PARKED_FILE_PREFIX = 'PARKED-';
export const PARKED_FILE_SUFFIX = '.jsonl';
export const PUSH_MARKER_SUFFIX = '.push';
export const HELD_MARKER_SUFFIX = '.held';
// The keys of every act parked in the session, kept past the close: a parked act run again after the user's next message
// is asked (guardMode).
export const SEEN_SUFFIX = '.seen';
export const SEEN_ROWS_MAX = 200;
export const RUN_AT_RE = /^at:[ \t]*(\S+)/m;
export const ASK_CONTEXT_MIDDLE = '. If the result shows the call ran, the user approved it - do not redo it. If the user declined: ';
export const ASK_SENTENCE_MAX = 400;
export const BLOCK_LEAD_RE = /^(?:Blocked|Held once): /;
// The three stops, in the order holdNames numbers its private-use characters.
export const STOPS = '.!?';
export const SENTENCE_END_RE = /^[\s\S]*?[.!?](?=\s|$)/;
// A code span (`...`) is read whole first, so a `.` or `..` path word inside one (`cd ..`) is no sentence stop; text with an
// unpaired backtick takes the plain read above.
export const SPAN_SENTENCE_END_RE = /^(?:`[^`]*`|[^`])*?[.!?](?=\s|$)/;

// ---- the scan budget, the git spawn, the tool result and the review words (hook-prelude-scan.mts, -git.mts, -results.mts, -words.mts)

// The three limits of the scan budget; scanBudget says what each one counts.
export const SCAN_LIMITS = Object.freeze({ bytes: 8 * 1024 * 1024, depth: 3, gitJudged: 48 });
export const GIT_SAFE_CONFIG = Object.freeze(['-c', 'core.fsmonitor=false']);
export const DECLINED_OPENING_RE = /^\s*The user doesn['\u2019]t want to proceed with this tool use\. The tool use was rejected/;
// The dashes the house voice replaces with a single dash - the em-dash, the en-dash and the horizontal bar - ONE class for
// the stop contract's ask deny (the answer hook's Stop block shared it until 2026-10-20; they disagreed before audit 2026-10-08).
export const HOUSE_DASH = /[\u2014\u2013\u2015]/;
// An older copy's name runs its part for the update's skew window (spec A4), read from the words every rename kept - a
// capture's `capture-` word or the 2.0.0 `project-<part>-analyzer` shape, then the part's own words - never from a list
// of old names, which only the manifest's renamed map holds (its renamedTopics).
export const OLD_CAPTURE = /^capture-|^project-[\w-]+-analyzer$/;
export const OLD_PART: Array<[string, RegExp]> = [
    ['architecture-quality', /(?:^|-)architecture-quality(?:-|$)/],
    ['test-coverage-quality', /(?:^|-)test-coverage(?:-|$)/],
    ['code-quality', /(?:^|-)code-quality(?:-|$)/],
];
// A type has ended only where a result line reads `<one type> <verdict>` right behind its label: a unit of loop-quality opens its report
// that way. The verdicts that end a type are the loop skills' own; BLOCKED ends none, and a line that offers two is a template.
const ENDING = 'SATISFIED|PLATEAU|CAPPED';
export const OUTCOME_LINES = /^[ \t>|*_-]*Outcome(?:\*\*|__)?[ \t]*(?::|\||-[ \t])(.*)$/gm;
// Between the two: a project in brackets, then ':' or ' -'. A line that holds a placeholder is a template too.
export const ENDED = new RegExp(`^[\\s*_|\`]*([A-Za-z-]+)[*_\`]*(?:[ \\t]*\\([^)\\n]*\\))?(?:[ \\t]*:|[ \\t]+-)?[ \\t]+[*_\`]*(?:${ENDING})\\b(?![*_\`]*[ \\t]*(?:/|\\||,|or\\b)[ \\t]*[*_\`]*(?:${ENDING}|BLOCKED))`);
export const PLACEHOLDER = /<(?:k|n|type|verdict|round|unit|project)>/i;
// A test RESULT names no type: a test command or a kind of test, and 'tests green' or 'tests: 40/40'. An outcome is a claim all the
// same where it stands right behind the name, or joined to another type ('code and tests passed').
export const TEST_RUN = /\b(?:npm|pnpm|yarn|bun|dotnet|cargo|go|node[ \t]+--)[ \t]*(?:run[ \t]+)?tests?\b|\btest[ \t]+suites?\b|\b(?:unit|integration|e2e|full)[ \t]+tests?\b|\b\d+[ \t]+(?:new[ \t]+)?tests?\b/gi;
export const TEST_OUTCOME = /\btests?\b[ \t]*:?[ \t]*(?:\d+|(?:(?:are|all|now|still)[ \t]+)*(?:green|pass(?:es|ed|ing)?|ok|added)\b)/gi;
// a comma between two type words joins them as 'and' does; a word between it and the first ('code passed, tests') parts them
export const JOINED = /(?:architecture|code|tests?)[*_`]*[ \t]*(?:,[ \t]*(?:and\b|&)?|and|&|\+|\/)[ \t*_`]*$/i;
export const RIGHT_BEHIND = /^(?:['\u2019]s)?[^A-Za-z,|]*(?:(?:on|for)[^A-Za-z,|]+)?$/;
// A review the checkpoint names: the house verify skills and loops, review-code and review-security, or a verifier /
// reviewer seat - never Claude Code's built-in reviews (2026-10-22, the user's ruling 'use ours').
export const REVIEW_SKILL = /(?:^|:)(?:(?:project-|task-)?verify-(?:code|plan)|quality-loop|(?:alfred-)?loop-(?:quality|code-quality|architecture-quality|test-coverage(?:-quality)?)|review-(?:code|security))$/i;
export const REVIEW_SEAT = /verifier|reviewer/i;
// The line a review's RESULT opens with (2026-10-22, the user's 'Fix ALL left gaps': a Skill review counted once it
// launched): `Findings:` for the reviews whose report carries that field - review-code, review-security, task-verify-code,
// task-verify-plan - and `Outcome:` for a loop's final report; bold, a list marker or a table cell around the word,
// and a ` - ` after it, count. A review counts once the session's text after its call - the model's own, or a seat's
// report - holds the line.
export const REVIEW_PROOF = Object.freeze({ findings: /^[ \t>|*_-]*Findings(?:\*\*|__)?[ \t]*(?::|\||-[ \t])/m, outcome: /^[ \t>|*_-]*Outcome(?:\*\*|__)?[ \t]*(?::|\||-[ \t])/m });
