// the named values, patterns and closed sets of the analyzer.

import { PEM_PRIVATE, SECRET_SHAPE } from '../credential-shapes.mts';
import type { CheckKind, LedgerKind } from './types.mts';

export const ACTIVITY_ROW_TYPES = new Set<string | undefined>(['user', 'assistant', 'system', 'attachment']);

// A plan's close stamp (U03): `Completed: <date>` opening a line, a list marker or bold allowed.
// PF1 flat plan - until 4.0.0: a single-file plan closes on its own Completed: line
export const COMPLETED_STAMP_RE = /(?:^|\n)[ \t]*(?:[-*][ \t]+)?\**Completed:\**[ \t]*\S/;
// A COMMIT-GATE receipt with a probe of what ran (U03): habits-commit-checkpoint's `receipt.js commit ... --probe '<what
// ran>'`, run as `node "$R" commit` with R bound to it), or a hand-written receipt naming COMMIT-GATE beside a `--probe` /
// `probe:` value.
export const RECEIPT_RE = /\bCOMMIT-GATE\b|\breceipt\.js\b|(?:^|[\s;&|(])node\s+\S+\s+commit\s/;
export const RECEIPT_PROBE_RE = /--probe\s+(?:'([^']*)'|"([^"]*)"|(\S+))|(?:^|\\n|\n)probe:\s*([^\\\n]*)/;
// An MCP tool's own error body may say 'Blocked' or 'Do NOT retry' (usage audit 2026-11-19, 5e550001: five 422 answers of
// one page-update tool counted as guard blocks, none with a ledger row): on an `mcp__` call only a hook's shape counts.
export const MCP_TOOL_RE = /^mcp__/;
export const HOOK_DENIAL_SHAPE_RE = /^\s*(?:\[[^\]]*\]\s*)?PreToolUse:[\w-]+ hook error:|hooks[\\/][\w.-]+\.js\b/;
// The stack's orchestration flows and their phases (guard-fresh-session-start.js ORCHESTRATION, skills half): a Skill
// call of one of these opens a phase; any other skill loaded while one is open serves it.
export const FLOW_SKILL_RE = /^(?:task-(?:solve|solve-cross|build-from-scratch|version-upgrade|design|verify-plan|implement|verify-code)|loop-[a-z-]+|capture-[a-z-]+|issue-diagnoser)$/;

// ---------- credential masking on every printed ARGUMENT ----------
// The report prints what a call ASKED FOR - the Bash command, a Grep pattern, a query - and a
// pattern that was a live token therefore reached the report, and through it the bundle written
// under the project's docs path (measured: one Grep pattern, one token). The shapes are the ones
// guard-secret-value.js judges by, read from scripts/credential-shapes.mts: the value is never printed,
// only its length, so a masked row still says a credential was in the argument.
export const SECRET_SHAPE_G = new RegExp(SECRET_SHAPE.source, 'g');
export const PEM_PRIVATE_G = new RegExp(PEM_PRIVATE.source, 'g');
// The answer budget as alfred-interaction states it (shared-rules.json `answer-budget`): at most 900 chars of prose, code,
// tables and command output exempt - proseOf strips them, as the rule counts. No hook enforces it, so this count is
// its one observable; the 1,800 count stays beside it for comparison with reports from before 2026-10-20.
export const ANSWER_BUDGET = 900;
export const LONG_ANSWER = 1800;   // twice the 900-char budget - the cap the answer hook's Stop half held until 2026-10-20
export const STREAK_TURNS = 3, STREAK_SHORT = 200, STREAK_LONG = 1500;   // its correction-streak detector
// A correction counts as saved when a memory store follows within this many replies - the plugin
// route's name or a registration's (history plan, Gate G2).
export const SAVE_WINDOW = 3;
export const MEMORY_STORE_RE = /^mcp__(?:plugin_(?:alfred-)?memory_)?(?:alfred-)?memory__memory_store$/;
export const CHECK_WINDOW = 40;    // tool calls a check may sit before a commit and still count as its check
// Build output, package trees, caches and lockfiles - a read there is a read of nothing the session
// wrote. `bin/` catches a script dir too, so the report prints the paths and the reader judges. The data
// root's server folders count (the default `.alfred`: serena's index and language servers, the browser
// profiles, a project memory database) - its docs do not.
export const BUILD_DIR_RE = /(?:^|[\/\\])(?:node_modules|bin|obj|dist|coverage|TestResults|target|__pycache__|\.venv|venv|vendor|\.git|\.angular|\.nuget|\.serena|\.playwright|\.alfred-memory|\.alfred[\/\\](?:serena|browser)|\.next|\.nuxt|\.gradle|\.idea|\.vs)(?:[\/\\]|$)|(?:^|[\/\\])(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|packages\.lock\.json|Cargo\.lock|poetry\.lock|composer\.lock)$|\.(?:log|min\.js|min\.css|map)$/;
// A SCRIPT a project keeps under such a folder is its source, not build output: `dist/register_service.bat`, run by two
// project files' PostBuild steps and named in the run book, scored a build-dir read and fed the avoidable share (audit
// 2026-10-11, session 5e550058). A dependency tree's own scripts are still the dependency's.
export const SCRIPT_EXT_RE = /\.(?:bat|cmd|ps1|psm1|sh|bash)$/i;
export const DEPENDENCY_TREE_RE = /(?:^|[\/\\])(?:node_modules|vendor|\.venv|venv|\.nuget|__pycache__|\.git)(?:[\/\\]|$)/;
// A CHECK is something that returns a pass/fail the session can read: a test run, a build, a lint,
// a CI status read. A test run is SCOPED when it names one project, one file, one filter.
// Each kind is read at the COMMAND WORD of a segment (`commandHeads`, classify-checks.mts), past env assignments, shell keywords and
// the wrappers a runner rides (`CI=1 npx jest`, `timeout 300 dotnet test`). A path prefix is allowed
// (`./node_modules/.bin/jest`) and the trailing boundary keeps a FILE NAME out (`jest.config.js`, `pytest.ini`): a
// config file named on a command line is not a run. Matching anywhere in the segment scored `grep -rn jest
// node_modules/@nx/jest/...` as a whole-suite test run (audit 2026-10-10, session 5e550034) - a runner named as an
// argument is not a run.
const RUNNER_PATH = String.raw`(?:[\w.@~$/\\-]*[/\\])?`;
// A suite file run straight under node is a test run: a consuming project's 66 `node <suite>.test.cjs` runs read as 0
// and 7 backed green claims as unverified (usage audit 2026-11-03 U02). Node's own flags may come first (`node
// --test-concurrency=1 --test`), except a syntax check or an eval, which runs no suite. A flag whose value is the NEXT word
// (`-r ts-node/register`, `--env-file .env`) takes that word with it (audit 2026-11-03 m1: the suite after it read as no run).
const NODE_FLAGS = String.raw`(?:(?:-r|--require|--import|--env-file|--loader|--experimental-loader|-C|--conditions)\s+\S+\s+|(?!(?:-c|--check|-e|--eval|-p|--print)(?![\w-]))-[\w-]+(?:=\S+)?\s+)*`;
export const CHECK_RES: Record<CheckKind, RegExp> = {
  test: new RegExp(String.raw`^${RUNNER_PATH}(?:dotnet\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test\S*|jest|vitest|mocha|playwright\s+test|ng\s+test|pytest|python3?\s+-m\s+pytest|go\s+test|cargo\s+test|node\s+${NODE_FLAGS}(?:--test|[\w.@~$/\\-]+\.test\.[cm]?[jt]s)|mvn\s+test|gradlew?\s+test|phpunit)(?![\w.-])`),
  build: new RegExp(String.raw`^${RUNNER_PATH}(?:dotnet\s+(?:build|publish)|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|typecheck|type-check)\S*|ng\s+build|tsc|vue-tsc|msbuild|cargo\s+build|go\s+build|mvn\s+(?:package|compile|install)|gradlew?\s+(?:build|assemble))(?![\w.-])`),
  // A formatter CHECK is a lint (`prettier --check` reads, `--write` rewrites), and so is one of the stack's own
  // read-only checkers: `agents-md-check: clean` was a claim the scorecard could not see (audit 2026-10-10, 5e550068).
  // A shell / CI / config linter and a shell syntax pass are a DevOps session's own check: without them a commit after
  // `bash -n`, shellcheck and actionlint scored unchecked (audit 2026-10-20 C41, 5e550069).
  lint: new RegExp(String.raw`^${RUNNER_PATH}(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:lint|format:check)\S*|eslint|shellcheck|actionlint|hadolint|yamllint|markdownlint(?:-cli2)?|(?:ba|z|da)?sh\s+-n|ng\s+lint|dotnet\s+format|ruff|flake8|golangci-lint|cargo\s+clippy|stylelint|biome\s+(?:check|lint|ci)|prettier\s+(?:\S+\s+)*?(?:--check|-c|--list-different|-l)(?=\s|$)|node\s+${RUNNER_PATH}(?:agents-md-check\.js|library-check\.js|lint-skills\.mts))(?![\w.-])`),
  ci: /^gh\s+(?:run\s+(?:view|watch|list)|pr\s+checks)(?![\w.-])/,
};
export const SCOPED_RE = /--filter[= ]|--test-name-pattern|--testNamePattern|--testPathPattern|\s-t\s|\s-k\s|--grep[= ]|--include[= ]|--run\s+\S|[\w./-]+\.(?:spec|test)\.[cm]?[jt]sx?\b|[\w./-]+_test\.go\b|\btest_\w+\.py\b|::\w|[\w./-]+\.csproj\b|node\s+--test\s+[\w./-]+\.[cm]?js\b|cargo\s+test\s+[\w:]+|go\s+test\s+(?!\.\/\.\.\.)[\w./-]+/;
// Nx: a monorepo runs every check through one launcher, and with no arm for it every Nx session scored 'test 0 /
// build 0 / lint 0' and its checked commits as unchecked (audit 2026-10-10: 18 sessions, e.g. 5e550019 ~70 nx runs).
// `nx <target> [project]`, `nx run <project>:<target>`, and `nx run-many | affected -t <targets>` - one call can be
// several kinds (`-t test,lint,typecheck`). A typecheck is a build (`tsc` already is). Scoped: a test file
// (`--testFile`), or one named project; `affected` and `run-many` over many projects are whole-suite.
export const NX_RE = new RegExp(String.raw`^${RUNNER_PATH}(?:(?:yarn|pnpm)\s+)?nx\s+(.*)$`, 's');
export const NX_OWN_COMMANDS = new Set(['run', 'run-many', 'affected', 'serve', 'graph', 'dep-graph', 'show', 'reset', 'daemon', 'migrate', 'generate', 'g', 'add', 'release', 'init', 'list', 'report', 'format', 'format:write', 'sync', 'sync:check', 'watch', 'exec', 'connect', 'view-logs', 'repair', 'import']);
export const NX_SCOPED_RE = /--testFile[= ]|--test-file[= ]|--testPathPattern|--testNamePattern|--test-name-pattern|[\w./-]+\.(?:spec|test)\.[cm]?[jt]sx?\b/;
// The command word of each segment: split at the shell's own separators (a lone `&` too, never the `&` of `2>&1` /
// `&>`), then past env assignments, keywords and wrappers. The input is the QUOTE-MASKED command - masking is
// length-preserving, so the offsets also cut the unmasked spelling the scope markers are read from.
export const SEGMENT_SEP_G = /&&|\|\||[;|\n(){}`]|(?<![<>&])&(?![>&])/g;
export const HEAD_PREFIX_RE = /^(?:\s+|!\s*|(?:if|then|else|elif|do|while|until|time|exec|command|builtin|nohup)\s+|[A-Za-z_]\w*=\S*\s+|timeout(?:\s+-{1,2}[\w-]+(?:=\S+)?)*\s+\d\S*\s+|env(?:\s+-u\s+\S+|\s+-\S+)*\s+|nice(?:\s+-n\s*-?\d+|\s+-\d+)?\s+|stdbuf(?:\s+-\S+)+\s+|(?:caffeinate|unbuffer|xvfb-run|sudo|chronic|setsid)(?:\s+-\S+)*\s+|(?:npx|pnpx|bunx)(?:\s+-[\w-]+)*\s+|(?:pnpm|yarn)\s+(?:exec|dlx)\s+|(?:uv|poetry|pipenv|hatch|pdm|rye)\s+run\s+|bundle\s+exec\s+)/;
// The most prefixes one segment is read past.
export const HEAD_PREFIX_ROUNDS = 16;

// NAVIGATION, as alfred-navigation words it: locate with the navigation server or the LSP, then read the range. A
// read of a SOURCE file is LOCATED when a locate step sits in the NAV_WINDOW tool calls before it, or
// in the same call (`rg -n x src && sed -n '10,40p' src/a.ts`). A symbol step in the window wins
// over a grep, so 'grep-then-read' is a read that only a name-match located. Glob and find locate a
// FILE, not a place in it, and a grep that FILTERS a pipe (`git log | grep x`) locates nothing - so
// a shell grep counts only when it opens a command segment. Doc and config reads carry no symbol to
// locate and stay out of the denominator; build-dir reads have their own row.
export const NAV_WINDOW = 3;
export const WHOLE_FILE_HOOK = 'guard-read-whole-file.js';
export const SOURCE_EXT_RE = /\.(?:cs|fs|vb|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|scala|rb|php|swift|dart|c|h|cc|cpp|cxx|hpp|hh|m|mm|lua)$/i;
// serena 1.7.0's locate tools: the three symbol tools plus find_declaration and find_implementations (M36).
export const SERENA_SYMBOL_TOOLS = new Set(['find_symbol', 'find_referencing_symbols', 'get_symbols_overview', 'find_declaration', 'find_implementations']);
// The navigation server's name, and the one it went by before 2.0.0 - an older transcript still says serena.
export const NAVIGATION_SERVERS = new Set(['alfred-navigation', 'navigation', 'serena']);
export const SHELL_GREP_RE = /^\s*(?:\w+=\S*\s+)*(?:grep|egrep|fgrep|rg|ag|ack|git\s+grep)\b/;

// The scorecard's order.
export const CHECK_KINDS: CheckKind[] = ['test', 'build', 'lint', 'ci'];
export const REDIRECT_TARGET_G = /(?:^|[^<>&\d])(?:\d?>>?|&>>?)\s*([^\s<>&;|]+)/g;
// Usage audit 2026-11-03 U02: a suite run as `for f in <...>.test.cjs; do node "$f"; done` - the variable is a suite file
// only when the same command's `for` loop lists one. A loop over a glob runs the suite (unscoped).
export const LOOP_TEST_G = /(?:^|[\s;&|(])for\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*)/g;
// A suite file by the name a runner or `node` takes, TypeScript included: Node runs it by type stripping.
export const SUITE_FILE_RE = /\.test\.[cm]?[jt]s\b/;
export const NODE_VAR_RE = new RegExp(String.raw`^${RUNNER_PATH}node\s+${NODE_FLAGS}("?)\$\{?([A-Za-z_]\w*)\}?\1(?![\w.-])`);
// ssh's options that take a value.
export const SSH_VALUE_OPTS = new Set('bcDEeFIiJLlmOopQRSWw');
// A check run in the BACKGROUND writes its verdict to a log the session reads later, often in another turn: that read
// is the check's result reaching the session (audit 2026-10-10, 5e550008: `cat $S/format.log; tail -5 $S/suite.log`
// carried 'format_exit=0' and 'Passed 1650', and the green claim beside it was scored unchecked).
export const LOG_READ_HEAD_RE = /^(?:cat|tail|head|less|more|bat|grep|egrep|rg|awk|sed|wc|jq)\s/;
// `NAME=value` bindings the command makes for itself, so `P=<path>; cat > $P` and `S=<dir>; ... > $S/x.log` read the
// literal they stand for. Only a binding made in the same command is expanded; anything else stays as written.
export const BINDING_G = /(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"\n]*"|'[^'\n]*'|[^\s;&|()<>"']+)/g;
// A GREEN CLAIM: prose saying a check passed. The turn it lands in either ran a check or it did not.
export const GREEN_RE = /\b(?:all\s+(?:\d[\d,]*\s+)?tests?|tests?|test\s+suite|suite|build|lint|linter|typecheck|type-check|checks?|ci)\b[^.!?\n]{0,60}?\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?|clean|ok)\b|\b\d[\d,]*\s*\/\s*\d[\d,]*\s+(?:tests?\s+)?pass(?:ed|ing)?\b/gi;
// A suite or test NAMED with its count: 'Parser 716 green', 'Exporter 707 pass', 'Redo passes in full-suite order' -
// the shapes a stop's `Result:` line takes, which GREEN_RE's keyword list never reads (audit 2026-10-11, session
// 5e550007: 0 of 9 ask results matched). Case-sensitive on purpose: the name is a capitalised word. A pronoun or article
// is no name, a transitive 'passes the value' is no result, and a failure count in the same clause makes it no green.
export const GREEN_NAMED_RE = /\b(?!(?:It|This|That|These|Those|The|A|An|He|She|They|We|You|I|Which|Who|What|Where|When|Then|If|And|But|Or|So)\b)[A-Z][A-Za-z0-9_.-]*(?:\s+\d[\d,]*(?:\s*\/\s*\d[\d,]*)?)?\s+(?:pass(?:es|ed)?|green)\b(?!\s+(?:the|a|an|it|its|them|this|that|these|those|through|to|into|along|over|down|back)\b)/g;
export const FAILED_AFTER_RE = /^[^.!?\n;]{0,80}?\b(?:[1-9][\d,]*\s+(?:tests?\s+)?(?:failed|failing|failures?|errors?|red)\b|still\s+(?:red|failing))/i;
// The default root, then the one it replaced (2.0.0): a session recorded before the move wrote there.
export const docsPrefixes = ['/.alfred/docs/', '/.claude/docs/'];
export const DOC_PROBE_HEAD_RE = /^(?:test|\[\[?|ls|stat|realpath|readlink|du|file|dirname|basename)(?=\s|$)/;
export const IN_PLACE_HEAD_RE = /^(?:g?sed\s+(?:\S+\s+)*?(?:-[a-zA-Z]*i\S*|--in-place\S*)(?=\s|$)|perl\s+(?:\S+\s+)*?-[a-zA-Z0-9]*i[a-zA-Z0-9]*(?=\s|$)|ruby\s+(?:\S+\s+)*?-[a-zA-Z]*i\S*(?=\s|$))/;
export const DOC_READ_VERB = '(?:cat|head|tail|sed|awk|grep|egrep|rg|less|more|bat|nl|wc|diff|jq|python3?|node)';
// A grep-family command at a command word; the group is the tool, absent for `git grep`.
export const GREP_HEAD_RE = /^(?:(?:\S*[/\\])?(grep|egrep|fgrep|rg|ag|ack)(?:\.exe)?|git\s+(?:-[Cc]\s+\S+\s+|-\S+\s+)*grep)(?=\s|$)/;
export const GREP_VALUE_SHORT = { grep: 'efmABCdD', rg: 'efgtTABCmjMrEd', git: 'efABCmO' };
export const GREP_VALUE_LONG = /^--(?:regexp|file|max-count|after-context|before-context|context|devices|directories|label|include|exclude|exclude-dir|exclude-from|glob|iglob|type|type-not|type-add|type-clear|threads|max-columns|replace|encoding|max-depth|pre|pre-glob|sort|sortr|max-filesize|path-separator|colors?|context-separator|field-match-separator|field-context-separator|ignore-file|engine|binary-files|open-files-in-pager)$/;
// A runtime handed a doc path as an argument, with a script that reads its argv and writes a file.
export const RUNTIME_HEAD_RE = /^(?:python[\d.]*|node|perl|ruby|deno|bun)(?=\s|$)/;
export const ARGV_READ_RE = /\bsys\.argv\b|\bprocess\.argv\b|\bARGV\b|\$ARGV\b/;
export const SCRIPT_WRITE_RE = /\bopen\([^)]*,\s*(?:mode\s*=\s*)?["'][wa]\+?b?["']|\.write_(?:text|bytes)\(|\bwriteFileSync\(|\bFile\.write\(|\bopen\s*\(\s*my\s+\$\w+\s*,\s*["']>/;
// `node <path>/docs.js <verb> ...` at a command word.
export const DOCS_JS_HEAD_RE = /^node\s+["']?(?:\S*[/\\])?docs\.js["']?\s+(show|toc|set|where|seed-ids|promote|adr)(?=\s|$)/;
// The rows of a docs.js call that names no file.
export const DOCS_WHERE_ROW = '(docs.js where - section lookup)';
export const DOCS_SEED_ROW = '(docs.js seed-ids - section ids added, files not named)';
export const DOCS_PROMOTE_ROW = '(docs.js promote - sections folded into mainline)';

// The folders of a corpus that hold no session: a dispatched seat's transcripts, counted under their parent, and the
// two ledger families, which are JSONL of the same shape.
export const NON_SESSION_DIRS = new Set(['subagents', 'tools-usage', 'tool-usage', 'hook-blocks']);
// The same two families as files beside a bundle's transcript: `tool-usage-<sid>`, `hook-blocks-<sid>`.
export const LEDGER_FILE_RE = /^(?:tools?-usage|hook-blocks)-/;
// A folder the collector wrote (`collected.json` beside the transcript) carries the session's stores as JSONL of
// other shapes - docs-log, hook temp files, a copied plan - under these names; none of them is a session.
export const BUNDLE_DIRS = new Set(['data', 'tmp', 'docs', 'context', 'tool-results']);
// How many folders below the named one the walk reads.
export const SESSION_WALK_DEPTH = 6;
// The start folder is read from the first MB of a transcript alone, in steps of 64 KB.
export const HEAD_BYTES = 1048576;
export const HEAD_STEP = 65536;

// The interpreter a hook command may lead with, which its transcript row can leave out.
export const HOOK_INTERPRETER_RE = /^(?:node|bash|sh|zsh|python3?|pwsh|powershell)(?:\.exe)?\s+/i;

// The interpreters that run a heredoc body as code.
export const INTERP_RE = /\b(?:python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|osascript|pwsh|powershell)\b/;

// ---------- is this file a FORK, and of which parent? ----------
// A FORK's transcript opens as a copy of its parent's rows, each copied row keeping the parent's
// snake-case `session_id` while `sessionId` is rewritten to the fork's own id - two forks of one
// conversation shared 90-92 assistant ids with their parent and the rollup counted that run three
// times. But a `/clear` does the same thing to the id and is NOT a fork: it starts a new session
// whose rows keep the previous id (verified against the current Claude Code docs - `/clear` starts
// a new session, a fork is `--fork-session` / `/fork`; and measured on 9 local transcripts, 51 to
// 2,300 foreign rows apiece, every one opening on `/clear`, ZERO assistant message ids shared with
// the named parent). Reading the id alone as 'already billed elsewhere' labelled 21 of 115 audited
// sessions that way - 329.4M tokens - and blanked their efficiency scorecards.
//
// So the id only NAMES a candidate parent; the proof is the MESSAGE. A row is prefix when its
// assistant `message.id` is in that parent's own transcript, and a file whose first `/clear`
// marker precedes its first assistant row is never a fork at all.
export const ORIGIN_ID_RE = /"session_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f-]{27})"/;
export const CLEAR_MARKER_RE = /<command-name>\s*\/?\s*clear\s*<\/command-name>/;

export const CTX_WARN = 120000; // avg ctx/msg above this = the conversation, not the tools, is the cost

// The log-only rows shell-guards.js writes, each a table of its own in the Probes section: what the row marks.
export const SHELL_PROBES = {
  'bg-note': "an actor's first background shell call - the note on how to watch it was sent",
  'monitor-note': "an actor's first Monitor call - the one-start-line note was sent",
  'sed-multi-match': 'an unaddressed sed -i whose pattern matched more than one line - the lines were named',
};
// The folder of the collector's `data/statistics/` that holds each ledger.
export const LEDGER_DATA_DIRS: Record<LedgerKind, string> = { 'tool-usage': 'tools-usage', 'hook-blocks': 'hook-blocks' };
// The switch an absent tool-usage ledger waits on (AC-9, 2026-11-10: 'none found' read as a broken collector).
export const INSTRUMENT_NOTE = 'records only with ALFRED_CODE_INSTRUMENT=1, default 0';

// Guard prompt classes: a tool-call block row carries `decision` ('ask' | 'deny' | 'park') and `run` (a run marker's
// `at:` value, else `session:<id>`). A row from an older release, or a Stop hold, carries neither: it is `unknown`
// and grouped under its session, never counted as a deny.
export const RUN_DECISIONS: readonly string[] = Object.freeze(['ask', 'park', 'deny']);

// The Stop build check (check-turn-build.js) ships off and turns on per project 'after a measured
// week'; the done-gate probe (probes.mts) is that measurement. An UNCHECKED claim is an unrun one the user's
// two named exceptions do not excuse (a rule against running tests, no tests found) - the split's
// skill-loaded, loaded-earlier and missed buckets. At TURN_CHECK_THRESHOLD of them in the newest
// TURN_CHECK_WINDOW sessions - one session in three - validate and status paste ONE advisory row. The
// switch is the user's: nothing here writes it, and a project that already set it, or runs the strict
// hook profile (which runs the check anyway) or the minimal one (which switches it off), gets no row.
export const TURN_CHECK_WINDOW = 10;
export const TURN_CHECK_THRESHOLD = 3;
// The probe tallies a rollup sums.
export const PROBE_KEYS = ['doneGate', 'rootCause', 'correction', 'rationalization'] as const;
export const ROOT_CAUSE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-root-cause$/;
export const TEST_FIRST_SKILL_RE = /(?:^|:)(?:alfred-)?habits-test-first$/;
export const EXPECTS_RED_RE = /\bexpect(?:s|ed|ing)?\b(?!\s+(?:no|zero|0|none)\b)[^.;\n]*?\b(?:red|fail|fails|failing|failure)\b/i;
export const FIX_EDIT_TOOL_RE = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
export const FIX_SKIP_RE = /\.(?:md|mdx|markdown|txt|rst|adoc|log|out|err|tmp|bak)$|(?:^|[\\/])\.claude[\\/]/i;
export const TEMP_PATH_RE = /^\/(?:tmp|dev|private\/tmp)\//;
export const FIX_SHELL_WHAT_RE = /^(?:an in-place edit|an interpreter write|a shell redirection|a `tee` write|a copy\/move destination)$/;

// The transcript names the TOOL a denial hit and, when the harness prints the bracket, the hook
// file. The JSON permission-decision route prints no bracket at all, so those land in
// '(unattributed)' - and a reader then goes looking for a guard that was never missing. Every guard
// writes a block-ledger row at the moment it denies, so the two join by TIME: nearest row inside
// the window, each row consumed once. Measured on the case that filed this: 0.3s apart.
export const DENIAL_JOIN_MS = 5000;

// ---------- the hook-log join ----------
// One hook's own spawn time, the tolerance on both ends of the ledger's window. The latencies measured in the audit corpus
// ran 183 to 497 ms, so 250 left half of them outside and printed a false 'ledger wired mid-session'. Do NOT widen it: a
// row written before the ledger gained `tool_use_id` joins by tool name and timestamp, and every extra millisecond buys
// matches that are guesses.
export const HOOK_LATENCY_MS = 750;
// Two rows of one tool this close cannot be told apart by time.
export const JOIN_TIE_MS = 100;
// The span a call with no result on record is given.
export const OPEN_CALL_SPAN_MS = 60000;
// The leftovers of each side the report lists.
export const JOIN_LEFTOVERS_SHOWN = 8;
// The hook that writes the tool-usage ledger.
export const INSTRUMENT_HOOK = 'instrument-tool-usage.js';

// ---------- the report's tables, one number for both renderers ----------
// A seat over this share of its input re-sent its own first-message context.
export const HEAVY_PRELOAD_SHARE = 0.6;
export const HEAVY_SEATS_KEPT = 8;
// An unbroken run of this many carried messages is likely a frozen skill stamp.
export const STALE_CARRY_RUN = 30;
// A group whose outer span is this many times its wall was dispatched in waves.
export const WAVE_SPAN_RATIO = 1.5;
export const TOOL_ROWS = 15;
export const TOP_RESULT_ROWS = 8;
export const LAYER_LABEL = { skills: 'skills', agents: 'agents', rules: 'rules', plugins: 'plugins', mcps: 'MCP servers' } as const;

// ---------- --check-report: the judgment sections against the machine tables ----------
// The judgment sections of a filled report carried numbers that contradicted the machine tables
// three lines above them - 49 findings across the audited set, the largest single cluster. Every
// number a judgment section states must come from a machine row of the SAME report, or carry its
// own locator (`L<n>`, a line of the transcript the bundle ships). This prints one row per number
// that has neither, and the run is not done while it prints a row.
export const JUDGMENT_HEAD_RE = /FILL IN|per skill run|waste analysis|protocol check|efficiency verdict|^#+\s*verdict|guard blocks/i;
// The Guard blocks section is BOTH: the skeleton writes its per-hook TABLE and the author answers
// underneath it, so the table's own numbers are machine rows, not claims to be sourced.
export const MACHINE_TABLE_SECTION_RE = /guard blocks/i;
// A locator in any spelling the skill's own sections prescribe: the protocol check cites `turn N`,
// the waste rows cite `L<n>`. Both are a row of the transcript the bundle ships, and both are
// range-checked against it in check-report.mts.
export const LOCATOR_RE = /\b(?:L\d+|turns?\s+\d+|lines?\s+\d+|rows?\s+\d+)\b/i;
// The guard after the digits keeps a date or a clock time from reading as one ('row 2026-10-05T10:55' named row 2026);
// a range end ('L12-14') still reads its start.
export const LOCATOR_G = /\b(?:L(\d+)|turns?\s+(\d+)|lines?\s+(\d+)|rows?\s+(\d+))\b(?!:\d|-\d{1,2}-\d)/gi;
// A number token, with the units the tables print: `8.0k`, `~12`, `1,204`, `53%`, `$0.42`. The
// magnitude suffix binds to the digits with no space - `1 block(s)` is the number 1, not '1 b'.
// A digit glued to a letter, a digit or a dot on its left is part of a name (`af39`, `x86`, `v2.11.0`), never a count.
export const NUMBER_TOKEN_RE = /(?<![A-Za-z0-9_.])\d[\d,]*(?:\.\d+)?(?:[kKmMbB](?![A-Za-z]))?%?/g;
// A judgment line that says a machine table printed nothing ('none printed', 'no rows', 'nothing flagged') while this
// report's own table of that name has rows (audit 2026-10-20 C40, 5e550062: 'Sweep 1 - unheld-stop candidates: none
// printed in the Environment table' over an Environment row printing 6). The name is a key row's label in a key-value
// table (`| | |` header - the row is printed only when it has something, so an absent label is never judged), or the
// heading of a machine section holding a column table ('Guard blocks', 'Skills').
export const EMPTY_CLAIM_RE = /\b(?:none (?:printed|listed|flagged|shown)|(?:printed|listed|flagged|shows?) (?:none|nothing)|nothing (?:printed|listed|flagged)|no rows?|zero rows|0 rows)\b/i;
// `<N> of <M>`: two measured amounts, each a number with an optional unit (`~4.8M of 16.5M`, `672k of 40.2M tok`).
export const AVOIDABLE_SHARE_RE = /~?\$?\d[\d.,]*\s*[kKmMbB]?\s*(?:tok(?:ens)?\s*)?of\s+~?\$?\d[\d.,]*/;
