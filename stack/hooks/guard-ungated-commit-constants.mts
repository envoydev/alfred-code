// guard-ungated-commit-constants.mts - the fixed values of the commit and push gate that are no reading of the user's words: git's and a forge's
// command words, file classes, bounds and time budgets, and the texts of a broken install and of a git read cut off.
// A part of guard-ungated-commit-command.mts. The patterns of the user's words are in guard-ungated-commit-consent-constants.mts and guard-ungated-commit-refusal-constants.mts.
export const LOOP_WORDS = new Set(['for', 'while', 'until', 'select', 'coproc']);
// B7 (session audit 2026-11-27): a substitution whose whole body is one git read - `$(git diff --name-only)`, `$(git ls-files)`,
// `$(git status --porcelain)` - only prints text for the command around it, so it is no hidden publish. A plain test of the
// body, never a shell reader: it starts with `git` and a read subcommand, and holds no separator, redirect, nesting or
// `--output`, so `$(git log; git push)` and `$(git diff | xargs git push)` stay gated.
// A quote only as a closed pair, `${` only with its `}`, a backslash only before `*`, `.`, a quote or a space, no `#` or
// `$'`: a `)` inside any of those ends the body early, and what the shell runs behind it would be read as part of the one
// git call.
export const GIT_READ_SUBSTITUTION = /^git\s+(?:log|show|rev-parse|describe|diff|status|ls-files|branch\s+--show-current|config\s+--get)(?=\s|$)(?:[^;&|<>`\n()'"\\#$]|\\[*. '"]|\$(?!['{])|\$\{[^;&|<>`\n()'"\\#${}]*\}|'[^;&|<>`\n()']*'|"(?:[^;&|<>`\n()"\\$]|\\["*. ]|\$(?!\{)|\$\{[^;&|<>`\n()'"\\{}$]*\})*")*$/;
export const GIT_OUTPUT_OPTION = /(?:^|\s)--output(?:[=\s]|$)/;
// A substitution body of several reads: git reads joined by `;` or `|`, a filter only after a `|`. A word is plain
// characters and quoted text, a double-quoted one with no `$` or backtick; a backslash stands only before `*`, `.`, a
// quote or a space; `2>/dev/null` is the one redirect.
const READ_WORD = String.raw`(?:2>/dev/null|(?:[\w./:=,@%^+*{}~\[\]!-]|\\[*. '"]|'[^'\n]*'|"(?:[^"$\x60\\\n]|\\["*. ])*")+)`;
const READ_GIT = String.raw`git[ \t]+(?:log|show|rev-parse|describe|diff|status|ls-files)(?:[ \t]+${READ_WORD})*`;
const READ_FILTER = String.raw`(?:(?:/usr)?/bin/)?(?:grep|head|tail|wc|cat)(?:[ \t]+${READ_WORD})*`;
export const GIT_READ_LIST = new RegExp(String.raw`^${READ_GIT}(?:[ \t]*(?:;[ \t]*${READ_GIT}|\|[ \t]*(?:${READ_GIT}|${READ_FILTER})))*$`);
// what a dry run's output may be cut with
export const DRY_RUN_READERS = new Set(['tail', 'head']);

// The git subcommands that only read - no ref, config or index write - so a command made only of them may run before a push
// the gate lets out ungated (audit 2026-10-08: `git status && git push` on a level branch moves nothing): a literal call
// with no prefix, no call-level setting or other checkout, no `--output` and no redirect but a dup or /dev/null.
export const GIT_READS = new Set((['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'describe', 'shortlog', 'rev-list', 'cat-file', 'show-ref', 'for-each-ref', 'blame'] as Array<string | null | undefined>));

export const MERGE_TEXT_TOOLS = new Set(['cat', 'echo', 'printf']);
export const MERGE_PIPE_TOOLS = new Set(['tail', 'head', 'cat', 'grep', 'wc']);

// `git commit`'s own argv: the options whose value is the next word (short letters, long names -
// a long one may be cut to a unique prefix, as git's parser allows), the flags this scan reads, and
// the paths it names, with or without `--`. `-u` and `-S` take an attached value only.
export const COMMIT_VALUE_SHORT = 'mFCct';
export const COMMIT_VALUE_LONG = ['message', 'file', 'author', 'date', 'cleanup', 'fixup', 'squash', 'template', 'reuse-message', 'reedit-message', 'trailer', 'pathspec-from-file'];
export const COMMIT_FLAGS = ['all', 'only', 'include', 'dry-run', 'interactive', 'amend'];

// A git server's own commit tool (`git_commit {repo_path, message}`) commits the index of the repo it names, and it passed
// with nothing judged while the shell's `git commit` asked (hooks audit 2026-11-29 B10-RG1): it is judged as a plain
// `git commit` run in that repo. One naming no repo is left to forge.mts, which asks about it as a forge call it cannot read.
export const MCP_COMMIT_TOOL = /^mcp__.+__git_commit$/;
export const MCP_REPO_KEYS = Object.freeze(['repo_path', 'repoPath', 'path']);

// The verb a publish block names (B7): a fixed word for the act, picked by what made it a publish.
export const PUBLISH_VERB = Object.freeze({
  push: 'git push', unreadGit: 'a git call that may push', openRequest: 'open a change request', other: 'publish',
  merge: 'merge', branch: 'branch write', release: 'release',
});
export const HISTORY_MOVER = new Set((['commit', 'merge', 'cherry-pick', 'am', 'rebase', 'revert', 'pull', 'reset'] as Array<string | null>));
export const MANIFESTS = ['package.json', 'pom.xml', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'build.gradle', 'build.gradle.kts'];
export const MAX_RECEIPT_AGE_MS = 2 * 60 * 60 * 1000; // 2h - the gate runs right before the act; re-stamping is one Write

export const TRANSCRIPT_SCAN_MAX = 64 * 1024 * 1024;
export const NEVER = /(?!)/;

export const REVIEW_NAMED_RE = /(?<![\w-])[\w-]*?(?:verify-(?:code|plan)|quality-loop|coverage-loop|loop-(?:quality|code-quality|architecture-quality|test-coverage(?:-quality)?)|review-(?:code|security))(?![\w-])/gi;   // older copy: the coverage loop's first name

// B15 (session audit 2026-11-27): prose is a closed list. An edit to prose files only after the review, or after the receipt,
// leaves the review standing - a README or a changelog holds no code to review. Prose is a file with a prose extension, a
// CHANGELOG file with no extension or a prose one (`scripts/changelog.js` is code), and a file under `docs/` whose extension is
// not code (a page in html, css, vue or sql is). A code or test file still voids it,
// and so does a dependency or build list that only looks like text (`requirements*.txt`, `constraints*.txt`, `CMakeLists.txt`).
export const PROSE_EXTENSIONS = Object.freeze(['.md', '.mdx', '.txt', '.rst', '.adoc']);
export const DOCS_CODE_EXTENSIONS = Object.freeze(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.cs', '.sh', '.ps1', '.json', '.yml', '.yaml', '.toml', '.html', '.css', '.vue', '.sql']);
export const CODE_SHAPED_TEXT = /^(?:requirements|constraints)[^/]*\.txt$|^CMakeLists\.txt$/i;
export const CHANGELOG_NAME = /^CHANGELOG/i;

// The receipt's word for local commits under a typed `auto-run on away`: the switch as the user can type it, nothing around it.
export const AWAY_WORDS = /^\/?(?:alfred-code:mode:)?auto[- ]run on away\.?$/i;

export const PUSH_SET_FLAG = /^--(?:all|branches|tags|mirror|follow-tags)$/;
export const PUSH_VALUE_OPT = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
export const SCAN_LIMIT = 2 * 1024 * 1024;
export const TEST_FILE = /(^|\/)(__tests__|e2e|cypress)\/|\.(spec|test|cy|e2e)\.[cm]?[jt]sx?$/;

export const INDEX_MOVER = new Set((['rm', 'mv', 'apply', 'am', 'stash', 'checkout', 'restore', 'reset', 'read-tree', 'update-index', 'merge', 'pull',
  'rebase', 'cherry-pick', 'revert'] as Array<string | null>));
export const SHA_RE = /^[0-9a-f]{7,64}$/;
// The refusal for a copy of the gate with no layout.mts beside it (a broken install: every route ships the module), and its route.
export const LAYOUT_MISSING_TEXT = "Blocked: the commit gate's layout module is missing beside it - run /alfred-code:update";
export const LAYOUT_MISSING_ROUTE = 'run /alfred-code:update';
// The block row's branch for that refusal (`BLOCK_DETAIL.branch`).
export const LAYOUT_MISSING_BRANCH = 'layout-missing';
// The empty tree's id in each object format (sha1, then sha256): what a session that began on an unborn HEAD measures from.
// Source: `git hash-object -t tree --stdin </dev/null`, run in a repository of each format.
export const EMPTY_TREE_IDS: ReadonlySet<string> = new Set([
  '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
]);

// The release a call makes with a forge CLI (J8), read per parsed command; the whole text where the parse fails.
export const RELEASE_RE = /^(?:\w+=\S* )*(?:\S*[\\/])?(?:gh|glab)(?:\.exe)? (?:(?:-R|--repo)[ =]\S+ )?release create(?![\w-])/;

// Each git call this guard runs stops after this long. At 5 s a Windows VM under load cut the commit set's `git diff`, and
// the commit passed unread (gate 2026-12-08).
export const GIT_TIMEOUT_MS = 15000;
// All the git calls of one run share this budget: about a dozen calls in series, each allowed 15 s, ran a slow machine past the
// host's hook timeout, and the host then blocks the call with no reason. A call with no time left is a timeout, and the retry
// refusal (guard-ungated-commit-block.mts) answers it. The shell dispatcher runs this guard in-process and sets `GUARD_START`, so there the budget counts from
// the gate's own start, not from a process start its boot and the guards ahead of it have spent; as its own process (the MCP
// route) it counts from the process start.
export const GIT_BUDGET_MS = 8000;
export const GIT_TIMEOUT_BLOCK = `Blocked: git commit - the guard's git reads ran past their ${GIT_BUDGET_MS / 1000}s budget, so the guard could not read what this commit takes in. A busy machine does this; nothing is wrong with the commit itself. Run the same commit again.`;
export const GIT_TIMEOUT_ROUTE = 'run the same commit again';
// The publish half names the act the gate refused (`shown`: `git push`, `merge`, `release` ...), so a forge merge is not
// called a push.
export const gitTimeoutPublishBlock = (verb: string) => `Blocked: ${verb} - the guard's git reads ran past their ${GIT_BUDGET_MS / 1000}s budget, so the guard could not read what this publishes. A busy machine does this; nothing is wrong with the call itself. Run the same command again.`;
export const GIT_TIMEOUT_PUBLISH_ROUTE = 'run the same command again';
