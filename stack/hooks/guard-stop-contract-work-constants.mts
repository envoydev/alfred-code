// guard-stop-contract-work-constants.mts - the tools, commands and files that count as a run, an edit or a read.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

export const PROSE_FILE_RE = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
export const REMOTE_READ_RE = /\bgh\s+(?:repo\s+view|api\s+user)\b|\bgit\s+(?:fetch|pull|ls-remote|remote\s+(?:update|show))\b|\bgit\s+(?:log|rev-list|branch|show|merge-base|diff|cherry)\b[^\n;|&]*\s(?:origin|upstream)\/|\bgit\s+branch\b[^\n;|&]*\s(?:-r|-a|--remotes|--all)\b/;
// --- build and test runs: one classifier for the two method triggers -----------------------------
// A command is a build or test run when one of its segments STARTS with a known runner, after env
// assignments and wrappers (npx, time, env). Quoted strings and heredoc bodies are arguments, never
// the command: `grep -rn "npm test" docs` is a search. The KIND names the runner; the KEY is the run
// as typed, less its wrappers and redirections - `npm test` piped to `tail` is the same run as
// `npm test`, and `npm test -- -t cart` is a scoped run of it. This list is NARROW on purpose: a
// runner it misses costs the rationalization probe one row. The done gate asks a wider question (RUN_WRAPPER_RE).
export const SHELL_TOOL_RE = /^(?:Bash|PowerShell)$/;
export const RUNNERS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^(jest|vitest|mocha|ava|karma|pytest|tsc|playwright\s+test|cypress\s+run)(?=\s|$)/, (m) => (m[1] ?? '').replace(/\s+/g, ' ')],
  [/^(npm|pnpm|yarn|bun)\s+(?:run\s+)?(?!lint)(t|test|build|[\w:.-]*(?:test|build|check|typecheck|compile)[\w:.-]*)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^node\s+(?:--[\w-]+(?:=\S+)?\s+)*--test(?=\s|$)/, () => 'node --test'],
  [/^(?:python3?|py)\s+-m\s+(pytest|unittest)(?=\s|$)/, (m) => m[1] ?? ''],
  [/^dotnet\s+(build|test)(?=\s|$)/, (m) => `dotnet ${m[1]}`],
  [/^(ng|nx)\s+(build|test)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^go\s+(build|test|vet)(?=\s|$)/, (m) => `go ${m[1]}`],
  [/^cargo\s+(build|test|check|clippy|nextest)(?=\s|$)/, (m) => `cargo ${m[1]}`],
  [/^(?:\.[\\/])?(mvnw?|gradlew?)(?:\.bat|\.cmd)?(?:\s+-[\w.=:-]+)*(?:\s+[\w:-]+)*?\s+(test|verify|package|install|compile|build|check|assemble)(?=\s|$)/, (m) => `${(m[1] ?? '').replace(/w$/, '')} ${m[2]}`],
];
export const WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx))\s+/;
// --- a red build or test run, as the runner reports it ------------------------------------------------
// Read by the rationalization probe of the Stop branch, in guard-stop-contract-probes.mts. A piped run (`npm test | tail`) exits 0 whatever the tests
// did, so the runner's own red summary is read too. Nx's own verdict joins the list (audit 2026-10-10 C02, 5e550019:
// 'Running target test for 25 projects failed' and 'Failed tasks:' were a real red run the probe never saw). The
// PostToolUse root-cause probe that also read it was dropped in the deep hooks review 2026-10-16 (27,380 async runs for
// 250 rows nobody read).
export const RED_SUMMARY_RE = /(?:^|\n)\s*(?:ℹ|#)\s*fail\s+[1-9]|\b[1-9]\d*\s+(?:failed|failing)\b|\bFailed:\s*[1-9]|\bBuild FAILED\b|\bBUILD (?:FAILED|FAILURE)\b|\berror (?:TS|CS|NG|MSB|NETSDK)\d+|(?:^|\n)npm (?:ERR!|error)\s|(?:^|\n)\s*FAIL\s|(?:^|\n)--- FAIL:|test result: FAILED|✘ \[ERROR\]|\berror\[E\d{4}\]|\berror: could not compile\b|\bRunning targets? \S+ for \d+ projects? failed\b|(?:^|\n)\s*Failed tasks:|(?:^|\n)\s*not ok \d+\b/;
// The Angular CLI's own verdict is a bare `Error:` line - too common in a passing run's logs to read
// as red for any other runner.
export const NG_RED_RE = /(?:^|\n)Error: /;
// A run that SKIPPED tests says so in its own summary (node --test, jest, vitest, pytest, mocha's
// 'pending', dotnet's 'Skipped:'); an edit that adds a skip marker skips one at the source. Both are
// what that rationalization probe counts as something to dismiss, beside a red run.
export const SKIPPED_RE = /(?:^|\n)\s*(?:ℹ|#)\s*(?:skipped|skip)\s+[1-9]|\b[1-9]\d*\s+(?:skipped|pending)\b|\bSkipped:\s*[1-9]/;
export const SKIP_MARKER_RE = /\b(?:it|test|describe|context)\.skip\s*\(|\bx(?:it|test|describe)\s*\(|\bSkip\s*=\s*["']|@pytest\.mark\.skip|\bt\.skip\s*\(|\[Ignore\b|@Disabled\b|\{\s*skip\s*:\s*true/;
// A forge READ - a change request's or a pipeline's state, through any CLI, API call or MCP tool - backs remote state.
export const FORGE_READ_RE = /\bgh\s+(?:pr|run|api|repo)\b/;
export const READ_ONLY_TOOL_RE = /^(?:Read|Grep|Glob|LS|LSP|WebFetch|WebSearch|ToolSearch|TodoWrite|TaskOutput|BashOutput|TaskList|TaskGet|ListMcpResourcesTool|ReadMcpResourceTool)$|^mcp__.+__(?:find|get|search|list|read|query|resolve|fetch)[\w-]*$/i;
// PowerShell's read verbs stand beside the POSIX heads, in the capitals its cmdlets carry: `test-all` is a project script.
export const READ_HEAD_RE = /^(?:ls|cat|head|tail|grep|egrep|fgrep|rg|wc|cut|sort|uniq|tr|column|echo|printf|pwd|cd|true|stat|file|du|df|which|whoami|date|uname|tree|jq|diff|cmp|realpath|basename|dirname|nl|awk|(?:Get|Select|Measure|Sort|Test|Resolve)-[A-Z][A-Za-z]+|Format-(?:Table|List|Wide|Hex)|Write-(?:Output|Host))$/;
export const GIT_SAFE_SUB = /^(?:status|log|show|diff|rev-parse|rev-list|ls-files|ls-tree|ls-remote|describe|blame|shortlog|merge-base|cat-file|for-each-ref|show-ref|grep|name-rev|check-ignore|cherry|fetch)$/;
export const GIT_LIST_FORM: Record<string, RegExp> = { branch: /^(?:--show-current|-[arvl]+|-vv|--all|--remotes|--list|--merged|--no-merged|--no-color)$/, tag: /^(?:-l|--list|-n\d*)$/, remote: /^-v$/ };
export const GIT_LIST_SUB = /^(?:stash (?:list|show)|worktree list|reflog(?: show)?|remote (?:show|get-url))(?:\s|$)/;
// A survey loop is a read too (audit 2026-10-20 C03, 5e550097: 'is there any unfinished tasks left?' was answered from
// four `for f in $(find ...); do s=$(grep ...); echo ...; done | sort` reads, every one judged a change, so the answer
// was held as a done-close and a manufactured ask followed, ~2.2M re-sent). A command substitution is judged as the
// command it runs and stands in as one word; `$((...))` is arithmetic; a `<(` / `>(` process substitution stays out.
// The shell's own grammar words (for ... in, do, done, if, then, fi, set -o, a bare assignment) change nothing.
export const SHELL_GRAMMAR_RE = /^(?:do|then|else|elif|if|while|until|!|\{|\()\s+/;
// --- Stop: the done-gate probe - a done claim over a turn's source edit, measured ---------------------
// 'Fixed' typed over a change nothing ran is the claim `habits-done-gate` exists to stop. LOG-ONLY
// since 2026-09-25: a close claiming the change done, fixed, passing, works or ready over a turn with a
// source edit writes one probe row per turn - `unrun` when the edit landed after the turn's last run, or
// none ran - and the analyzer counts the misses; it never holds the close.
// The CLAIM is a claim shape, never the word: 'how it works', 'a fixed trigger', 'the done gate', a
// second-person 'when you're ready' and a colour ('the header is green') pass, and a sentence saying
// it did not run disarms itself - only the skill's own 'not run - <why>' result line (a dash or colon
// after 'not run') disarms the close; 'Not tested on Windows.' is a caveat, never that line (C1).
// A source edit is a write that landed inside the project, outside `.claude/` and the docs root, on no
// prose file and none of git's own (`.gitignore`, `.gitattributes`, `.git/`): a file tool's, or a shell
// write (redirection, `tee`, in-place `sed`/`perl`, a copy or move destination, `rm`, an interpreter
// script's literal path) read through shell-writes.mts - under a Bash-first harness the shell IS the
// write route. What a rule-following close writes after its check is none either (C2): a path git
// ignores (one `git check-ignore`, at a Stop that holds a claim over edits past the last run), and a
// path this turn created and then deleted - the scratch the quality-gates baseline says to delete.
// A RUN is wider than the RUNNERS list,
// because here a miss counts an honest close as unrun: any shell command that is not a read, a write, git or a
// package install counts, and so does a dispatched agent (its own runs are in its own transcript).
// A run's own output file is no edit. A call a hook denied before it ran counts as neither.
export const EDIT_TOOL_RE = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
// A navigation server's two edit tools (the I12 ruling), by name under any registration: a rename or a safe
// delete changes source, credited to its declaring file (`relative_path`) - the references it rewrote elsewhere
// are not named in the call (2.1.5 final review R8/R9).
export const NAV_EDIT_RE = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
export const DONE_GATE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-done-gate$/;
export const DISPATCH_TOOL_RE = /^(?:Agent|Task)$/;
// git's own bookkeeping, never a build input: the install phase's git-hygiene write lands here (B-M5)
export const GIT_OWN_RE = /(?:^|[\\/])\.git(?:[\\/]|$|ignore$|attributes$)/i;
// a shell write that makes the whole file, so deleting that path later in the turn undoes it (C2)
export const MAKES_WHAT_RE = /^(?:a shell redirection|a `tee` write|a copy\/move destination|an interpreter write)$/;
// what a run leaves behind, never a source file: `make test > test.log`, `| tee run.out`
export const RUN_OUTPUT_RE = /\.(?:log|out|err|tmp|temp|bak|orig|rej|pid|trx)$/i;
// a shell write that changes no source content: a directory, a mode, an empty file
export const NO_CONTENT_VERB_RE = /^(?:mkdir|rmdir|touch|chmod|chown)$/;
// a package manager fetching or listing, never building or testing
export const NOT_A_RUN_CMD_RE = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|remove|rm|uninstall|un|view|info|ls|list|outdated|why|config|init|link|login|whoami|pack|publish|version)|pip3?\s+(?:install|uninstall|list|show|freeze|download)|(?:python3?|py)\s+-m\s+pip|dotnet\s+(?:restore|add|new|tool|nuget|remove|list|sln)|(?:uv|poetry|pdm)\s+(?:add|remove|sync|lock|install|pip|show)|cargo\s+(?:add|remove|install|update|fetch)|go\s+(?:get|mod)|brew|apt(?:-get)?)(?=\s|$)/i;
export const RUN_WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx)|(?:uv|poetry|pipenv|hatch|pdm|rye)\s+run|bundle\s+exec|xvfb-run|then|do|else|if|while|until|!)\s+/;
// the shell's null devices; `$null` is PowerShell's, in any letter case
export const NULL_DEVICE_RE = /^(?:\/dev\/null|\$[Nn][Uu][Ll][Ll])$/;
// a redirection that writes no file: a descriptor joined to another, or output sent to a null device
export const QUIET_REDIRECT_RE = /\d*[<>]&\d*-?|&>>?|[\d*]*>>?\s*(?:\/dev\/null|\$[Nn][Uu][Ll][Ll]\b)/g;
// what a shell segment is beside a command: a closing word, a `for` head, a `set`, assignments alone
export const SHELL_CLOSER_RE = /^(?:done|fi|esac|\}|\)|break|continue|true|false|:)?$/;
export const SHELL_FOR_RE = /^for\s+\w+(?:\s+in\b|$)/;
export const SHELL_SET_RE = /^set(?:\s+[-+](?:[a-zA-Z]+|o\s+\w+))*$/;
export const SHELL_ASSIGNS_RE = /^(?:\w+=\S*\s*)+$/;
export const SHELL_TESTS = new Set(['[', '[[', 'test', 'seq']);
export const SYSTEM_BIN_RE = /^\/(?:usr\/(?:local\/)?)?bin\/|^\/opt\/homebrew\/bin\//;
// git's own flags that take the next word
export const GIT_VALUE_FLAG_RE = /^(?:-C|-c|--git-dir|--work-tree)$/;
export const SED_IN_PLACE_RE = /^-[a-zA-Z]*i|^--in-place/;
export const FIND_ACTS_RE = /^-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)$/;
export const SUBSTITUTION_DEPTH_MAX = 3;
export const GIT_TIMEOUT_MS = 3000;
// a folder of the stack's state or of prose, and the temp tree by its fixed name: no source of the cycle
export const NO_SOURCE_FOLDER_RE = /(?:^|\/)(?:\.claude|\.alfred|docs|plans)\//;
export const TEMP_TREE_RE = /^(?:\/private)?\/tmp\//;
