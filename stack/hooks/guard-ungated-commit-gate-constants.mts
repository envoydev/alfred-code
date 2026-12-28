// guard-ungated-commit-gate-constants.mts - the named values of the commit gate's readers: the limits, the row words, the patterns and the refusal texts that more than one
// reader or test names. What the hook is for: see guard-ungated-commit-command.mts. The values of the consent reader stand in its own files, the wip pass's in guard-ungated-commit-wip-constants.mts.

// A file's time and a receipt's or a review's are compared with this slack.
export const CLOCK_SLACK_MS = 2000;
// A receipt call's window reaches this far past its call row and its result row.
export const RECEIPT_WINDOW_MS = 2000;
// A review the user typed and its snapshot belong together when they started this close.
export const TYPED_SNAPSHOT_MS = 120_000;
// The gate's own git reads of a push's destination stop after this long.
export const DESTINATION_TIMEOUT_MS = 2000;
export const COMMIT_GATE = 'COMMIT-GATE';
export const PUSH_GATE = 'PUSH-GATE';
export const COMMIT_FINDINGS = 'COMMIT-FINDINGS';

const MB = 1024 * 1024;
// The output a git read may hold before it fails (ENOBUFS), by what it reads.
export const GIT_OUTPUT_MAX = Object.freeze({ list: 16 * MB, names: 64 * MB, blobs: 256 * MB });

// ---- the transcript scan ------------------------------------------------------------------------------------------------------
export const READ_CHUNK = 4 * MB;
// A row this long is not parsed, save a turn the user typed.
export const LONG_ROW = MB;
// Each row takes this many places, so a block has a place inside its row.
export const PLACES_PER_ROW = 1000;
export const CALL_ROW = /"name"\s*:\s*"(?:Skill|Agent|Task|AskUserQuestion)"/;
export const ASSISTANT_ROW = /"type"\s*:\s*"assistant"/;
export const PROOF_WORDS = /Findings|Outcome|receipt\.js/;
export const USER_ROW = /"type"\s*:\s*"user"/;
export const TOOL_RESULT_ROW = /"type"\s*:\s*"tool_result"/;
export const ERROR_ROW = /"is_error"\s*:\s*true/;
export const TOOL_USE_ID = /"tool_use_id"\s*:\s*"([^"]+)"/g;
export const LABEL_FIELD = /"label"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
export const SEAT_TOOL = /^(?:Agent|Task)$/;
export const LAUNCHED = 'async_launched';
export const LAUNCH_NOTICE = /^\s*Async agent launched/;
export const TASK_NOTICE = /<task-notification>[\s\S]*?(?:<\/task-notification>|$)/g;
export const NOTICE_CALL_ID = /<tool-use-id>([^<]+)<\/tool-use-id>/;
export const NOTICE_STATUS = /<status>([a-z_]+)<\/status>/;
export const COMMAND_NAME = /<command-name>\/?([\w:-]+)<\/command-name>/;
export const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
export const HARNESS_OPENER = /^\s*(?:<(?:local-command|bash-|task-notification)|Stop hook feedback:)/;
// The words that make a rejected call's text a refusal are read for each of these acts.
export const REFUSABLE_ACTS = ['push', 'force', 'merge', 'release', 'pr', 'commit'] as const;

// The checkpoint's receipt writer: `node <receipt.js> commit`, the script by its path or by a variable the same command sets to that path.
export const RECEIPT_RUN = /(?:^|[;&|(\n])[ \t]*(?:[A-Za-z_]\w*=(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|]*)[ \t]+)*(?:[^\s;&|"']*[\\/])?node(?:\.exe)?(?:[ \t]+-[^\s;&|]*)*[ \t]+("[^"\n]*"|'[^'\n]*'|[^\s;&|"']+)(?:[ \t]|\\\r?\n)+commit(?=[\s;&|]|$)/g;
export const RECEIPT_SCRIPT = /(?:^|[\\/])receipt\.js$/;
export const SHELL_VARIABLE = /^\$(?:\{(\w+)\}|(\w+))$/;
export const FINDINGS_FLAG = /(?:^|\s)--findings(?:=|\s+)\S/;
export const DRY_RUN_FLAG = /(?:^|\s)--dry-run\b/;
export const SECURITY_FLAG = /(?:^|\s)--security(?:=|\s+)\S/;
export const WROTE_LINE = /^\s*wrote\s[^\n]*COMMIT-GATE/m;

// ---- the reviews --------------------------------------------------------------------------------------------------------------
// The code loop's spelling before 2.2.0: with words no run took, it proves by its result line, as the other older loops do.
export const OLD_CODE_LOOP = /(?:^|:)alfred-loop-quality$/i; // legacy
export const REVIEW = Object.freeze({ verifyPlan: 'verify-plan', verifyCode: 'verify-code', reviewCode: 'review-code', security: 'review-security', loop: 'loop-quality' });
export const PROOF = Object.freeze({ findings: 'findings', outcome: 'outcome' });
export const TESTS_PART = 'test-coverage-quality';
// Each unit type of a loop-quality run, with the word a VERIFIED line names it by.
export const LOOP_PARTS: Readonly<Record<string, string>> = Object.freeze({ 'architecture-quality': 'architecture', 'code-quality': 'code', [TESTS_PART]: 'tests' });
export const TYPE_LOOP = /^loop-(?!quality$)/;

// ---- the newest word of the user ----------------------------------------------------------------------------------------------
// Past this many characters read, only a message that can refuse is read on.
export const YES_SEARCH_MAX = 400_000;
// The stop contract's file that reads a pick. It is loaded when a pick is read, and a copy without it says so.
export const PICK_ROUTE_FILE = 'guard-stop-contract-steps-4.mts';

// ---- the command and the push -------------------------------------------------------------------------------------------------
export const FORGE_CLI = /^(?:gh|glab)$/;
export const RELEASE_CHANGES: readonly string[] = ['create', 'delete', 'upload', 'edit'];
export const TAGS_PREFIX = 'refs/tags/';
export const EVERY_TAG_FLAGS: readonly string[] = ['--tags', '--mirror'];
// A push that names every branch or another remote word, and the settings that move a push's destination.
export const DESTINATION_FLAG = /^--(?:all|branches|mirror|repo)(?:=|$)/;
export const DESTINATION_CONFIG = /^(?:push\.|remote\.|branch\.)/i;
export const DESTINATION_SETTINGS = '^(push\\.default|remote\\..*\\.(push|mirror))$';
export const PLAIN_REF = /^[\w./-]+$/;
// a push that only deletes: its delete flag, and every flag it may carry beside that
export const DELETE_FLAG = /^(?:--delete|-d)$/;
export const DELETE_PUSH_FLAG = /^(?:--delete|-d|-q|--quiet|-v|--verbose|--porcelain|--progress)$/;
export const ORIGIN_REFS = 'refs/remotes/origin/';
export const DEV_NULL = '/dev/null';
export const HEAD = 'HEAD';
// git prints a path as it stands, never quoted and escaped.
export const PLAIN_PATHS: readonly string[] = ['-c', 'core.quotePath=false'];

// ---- the repository -----------------------------------------------------------------------------------------------------------
export const START_RECORD_PREFIX = 'untracked-at-start-';
export const START_POINTER_PREFIX = 'untracked-session-';
export const BLOCK_LEDGER_KIND = 'hook-blocks';
export const NO_SESSION = 'nosession';
// The folders a workspace keeps its projects in, and the project files known by their ending.
export const PROJECT_CONTAINER = /^(apps|libs|packages|projects|services|modules)$/i;
export const PROJECT_FILE = /\.(csproj|sln|fsproj|vbproj)$/i;

// ---- what the commit takes in -------------------------------------------------------------------------------------------------
// `git add` flags: a survey stages nothing, a set the command does not spell out cannot be read, the last two take the tree.
export const ADD_SURVEY = /^(-N|--intent-to-add|-n|--dry-run)$/;
export const ADD_UNREAD = /^(--patch|--interactive|--edit|--pathspec-from-file(=.*)?)$/;
export const ADD_UNREAD_LETTER = /[pie]/;
export const ADD_UPDATE = /^(-u|--update)$/;
export const ADD_ALL = /^(-A|--all)$/;
export const ADD_FORCED = /^(?:--forc?e?$|-[A-Za-z]*f)/;
export const SHORT_FLAGS = /^-[^-]/;
export const SHELL_EXPANDS = /[$`]/;
export const WHOLE_TREE = ':/';
export const TOP_PATHSPEC = ':(top)';
export const UNLISTED = '(unlisted)';
// One row of `git diff --numstat -z`: the lines added, the lines removed ('-' for a binary file) and the path.
export const NUMSTAT_LINE = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/;
// A path that a line-fed git batch cannot carry.
export const BREAKS_LINE = /[\r\n]/;
export const BATCH_HEADER = /^[0-9a-f]{40,64} (\w+) (\d+)$/;
export const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
// A NUL in this many first bytes marks a file binary.
export const BINARY_PROBE = 8192;

// ---- the content scan's findings ----------------------------------------------------------------------------------------------
export const CONFLICT_MARKER = /^(<{7}|>{7}) /;
export const PROSE_ENDING = /\.(md|mdx|txt|rst)$/i;
export const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|#)/;
export const SCRIPT_ENDING = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const DEBUGGER_STATEMENT = /(?:^|[;{}]|\)|\belse\b)\s*debugger\s*;?\s*\}?\s*$/;
export const CSHARP_ENDING = /\.cs$/;
export const CSHARP_BREAK = /\bDebugger\.(Break|Launch)\s*\(/;
export const FOCUSED_TEST = /(?:^|[;{])\s*(?:(?:fdescribe|fit)\s*\(|(?:test\.)?(?:describe|it|test)\.only\s*\()/;

// ---- the receipt's lines ------------------------------------------------------------------------------------------------------
export const VERDICT_LINE = /\b(VERIFIED|WAIVED)\b[^\n]*/i;
export const HEAD_SHA = /\b[0-9a-f]{7,64}\b/i;
export const FILE_COUNT = /(\d+)\s*files?\b/i;
export const PROBE_WORDS = /live[-\s_]?probe/i;
export const PROBE_LINE = /^\s*live[-\s_]?probe\s*:?[ \t]*(.*)$/im;
export const NOT_RUN = /\bNOT RUN\b/i;
export const PENDING = /\bPENDING\b/i;
export const ANSWERED_WORDS = /\banswered:\s*(.+)$/i;
export const OPTION_NUMBER = /^option\s+\d+\s*/i;
export const QUOTE_MARKS = /["'\u201c\u2018\u201d\u2019]/g;
export const CLEAN = /\bclean\b/i;
export const SKIPPED_REVIEW = /\b(?:skip(?:s|ped)?|waived?|not\s+run)\b/i;
export const FILES_OVER = /\bover\s+(\d+)\s*files?\b/i;
export const WHOLE_REPO = /\b(workspace|whole\s+repo|entire\s+repo|monorepo|all\s+projects?)\b/i;
export const SECURITY_WORD = /\bsecurity\b/i;
export const EMPTY_SECURITY = /^(no findings?|none|n\/a|clean|ok|0 findings?)\.?$/i;
export const MADE_PR = /\b(?:make|produce)\s+(?:(?:a|an|the)\s+)?(?:pr|pull[ -]request)\b/i;
export const ENGLISH_ACT = /\b(?:commit|push|publish|merge|ship|PR)\b/i;
// How much of a quote or a label a refusal shows, and of a user's own words.
export const SHOWN_QUOTE = 60;
export const SHOWN_ANSWER = 80;

// how many commits of this branch a staged tree is looked for in, and the subject that lets such a commit skip the review
export const HELD_TREE_DEPTH = 2000;
export const REVERT_SUBJECT = /^\s*(?:revert|restore)(?![\w-])/i;
// the flag whose next word is the commit's message
export const MESSAGE_FLAG = /^(?:-[a-zA-Z]*m|--message)$/;
export const MESSAGE_JOINED = /^--message=([\s\S]*)$/;
// for an amend that stages nothing the user asked to change
export const AMEND_ONLY_HINT = '\nTo change the message of the last commit alone, with other work staged: `git commit --amend --only -F -`.';

// The way out where a git read failed.
export const RUN_AGAIN = 'run the commit again, and if this refusal repeats, check that git runs in this repository';
export const NOT_MEASURED = 'the files this commit takes in could not be measured here - git failed, so';
