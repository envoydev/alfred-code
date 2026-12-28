// guard-read-whole-file-constants.mts - the named values of guard-read-whole-file-command.mts and its parts.
// Values only: nothing here reads the environment, a file or the clock.

// Matched in any case: `BIG.TS` read whole is gated too.
export const GATED_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|go|razor|cshtml|xaml|html)$/i;
// The SWEEP branch adds `md`. A loop over every SKILL.md in an install is the single most measured
// dump shape in the collection - 84.1KB from 35 files in one call, 120KB from 46 in another, and
// the only thing that stopped either was the harness's own persisted-output cap. Markdown is not
// symbol-navigable, so the single-file size check deliberately still ignores it: one named
// `.md` file is a fine read, thirty-five of them in a loop is not.
export const SWEEP_EXT_ANY = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|go|razor|cshtml|xaml|html|md)\b/i;
// Small files are cheap to read whole. 200, not 100: measured across four real
// sessions (315 blocks), ~71% of blocks hit 100-200-line files where the forced
// navigation-server detour costs about what the whole-file read would - the guard only pays above 200.
// 400, not 200 (deep hooks review 2026-10-16, the user's ruling): 485 of 590 sized blocks (82%) in two weeks hit 200-400-line
// files, and after a block the model read about 80% of the file anyway, one request later. The range cap and every shell
// span rule bind only above this line count too.
export const THRESHOLD = 400;
// The Read-tool half's size cap for a file with no line count to judge; the shell route's size and glob checks read it too.
export const BIG_BYTES = 60 * 1024;
// A range this short always passes the range cap, whatever share of the file it is (session audit B9): 40 lines cost
// about what the navigation detour would. A range of 41 lines or more is judged as before.
export const SMALL_RANGE_LINES = 40;
// The hint must be EXECUTABLE, not just correct. The navigation tools can be deferred behind tool search in this
// harness, so naming them is not having them: measured, two sessions carried the rule text saying exactly that and still
// made 100 Bash calls and 0 navigation calls. The stack ships no server (2026-10-24), so the denial points at the one
// place that names this session's loader - the navigation line of the session-start tool order.
export const LOAD_NAV = `  the navigation line of your session-start tool order - its ToolSearch select: loads them\n`
  + `  (a seat whose tools grant them calls them directly; the LSP tool needs no server but the language server\n`
  + `  its language's code intelligence plugin starts)\n`;

// ---- the judging budget
// The judging budget (review M3 of 2.1.6), its thresholds in this one place. It counts WORK, never time, so a
// command gets the same verdict on any machine under any load: each judging step charges the characters it reads,
// past JUDGE_MAX_WORK the command is blocked - judged the conservative way, never let through. The credential guard
// carries the same budget. The count is `global.JUDGE_WORK`; a test preload lowers the ceiling through
// `global.JUDGE_WORK_MAX`.
// 20x the most any of 54,503 recorded commands cost (99,197), and about a second of judging
export const JUDGE_MAX_WORK = 2000000;

// ---- the Read half
// The image formats the Read tool renders for the model (the vision page's supported formats), costed in visual tokens by
// their pixel dimensions, not by their bytes.
export const RENDERED_IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
// The harness's own output files, read back by the model and never project code: tool results under
// <config dir>/projects/<project>/<session>/tool-results/, and a session's background task output under
// <tmp>/claude-<uid>/<project>/<session>/tasks/<id>.output.
export const HARNESS_TOOL_RESULTS_DIR = 'tool-results';
export const HARNESS_TASK_OUTPUT = /\/claude-\d+\/[^/]+\/[^/]+\/tasks\/[^/]+\.output$/;
// A PDF is read by page: the Read tool takes one of 10 pages or fewer whole. Its page objects are counted in the first 8MB.
export const PDF_WHOLE_PAGES = 10;
export const PDF_HEAD_BYTES = 8 * 1024 * 1024;
// The first bytes that tell a file with lines from a binary or minified one, and the line length past which it has none.
export const SNIFF_BYTES = 4096;
export const UNLINED_CHARS = 1000;

// ---- the shell half: where the shell stands
// A `cd <dir> &&` at the head of the command moves the anchor for everything after it, and a
// relative target then resolves nowhere - which failed CLOSED and denied the call. Add every
// literal `cd` target as one more candidate anchor; a variable or `-` target is unfollowable and
// simply contributes nothing. The sibling cross-project guard tracks the same thing positionally.
const CD_VERB = 'set-location|push-location|chdir|pushd|cd|sl';
export const CD_RE = new RegExp(`(?:^|&&|\\|\\||;|\\n|\\(|\\|)\\s*(?:${CD_VERB})\\s+(?:-(?:literal)?path\\s+)?("[^"]+"|'[^']+'|[^\\s;|&()]+)`, 'gi');
// A segment that is one `cd` and nothing else, which moves the shell for the segments after it.
export const CD_ALONE = new RegExp(`^\\s*(?:${CD_VERB})\\s+(?:-(?:literal)?path\\s+)?((?:"[^"]+"|'[^']+'|\\\\\\s|[^\\s"'\\\\])+)\\s*$`, 'i');
// The words that move a shell: one the scan did not count as a move (in an `eval`, quotes, a heredoc) hides the folder.
export const MOVE_WORD = /(?:^|[\s;&|({'"])(?:cd|pushd|popd|chdir|set-location|sl)(?=$|[\s;&|)'"])/gi;
// A `cd` with no folder goes home, which the scan's anchor does not follow.
export const BARE_CD = /(?:^|[;&|\n(])[ \t]*cd[ \t]*(?=$|[;&|\n)])/;
// What opens a block whose body may not run (an `if`, a loop, a `case`, a group or a function's `{`), wherever the word
// stands, and what closes one, at the start of a command alone: a doubt leaves the block open.
export const BLOCK_OPENERS = /(?<=^|[\s;&|()])(?:if|for|while|until|select|case|repeat|foreach|\{)(?=\s|\(|$)/g;
// the lookbehind stands after the word, so it reads back only where a closer is, never from every blank of a long run
export const BLOCK_CLOSERS = /(?:fi|done|esac|\})(?<=(?:^|[;&\n])[ \t]*(?:fi|done|esac|\}))(?=$|[\s;&|)])/g;
export const ARRAY = /=\(([^()]*)\)/g;
// The most entries a find walk judges, the most a glob reads, and the size past which a file is over any line count unread.
export const NAMED_FIND_CAP = 20000;
export const GLOB_SIZE_CAP = 2000;
export const UNCOUNTED_BYTES = 8 * 1024 * 1024;
// The tests a find for one literal name may carry (soleNamedFind), and a start point that is a plain path.
export const FIND_TESTS = new Set(['-name', '-iname', '-type', '-maxdepth', '-mindepth', '-path', '-ipath', '-newer', '-size', '-mtime', '-mmin']);
export const PLAIN_PATH = /^[^$`'"~*?[\]{}\\]+$/;

// ---- the shell half: the sweeps
// `xargs` and its flags up to the `cat` it runs: a flag's value may be glued to it (`-n1`, `-I{}`) or the next word.
const XARGS_CAT = String.raw`xargs\s+(?:-(?:[ILnPdEs]\s+(?:"[^"]*"|'[^']*'|[^\s"'-]\S*)|\S+)\s+)*cat\b`;
export const XARGS_CAT_RE = new RegExp(String.raw`\|\s*${XARGS_CAT}`, 'i');
export const SWEEP_CAT_RE = new RegExp(String.raw`-exec(?:dir)?\s+cat\b|\b${XARGS_CAT}`, 'i');
// A `cat` / `nl` / `tac` handed a substitution that lists files (`cat $(find src -name '*.ts')`, `` cat `git ls-files` ``)
// prints every one it lists: the glob sweep spelled as a command.
export const SUBST_SWEEP = /\b(?:cat|nl|tac|bat)\s+(?:-\w+\s+)*["']?(?:\$\(|`)\s*(?:find|fd|ls|git\s+ls-files|rg\s+--files)\b[^)`]*[)`]/;
// A `for <name> in <list>; do <body>; done`: the name, the list and the body, with their places.
export const LOOP_RE = /\bfor\s+([A-Za-z_]\w*)\s+in\b((?:(?!\bdo\b)[\s\S])*?)\bdo\b((?:(?!\bdone\b)[\s\S])*)/dgi;

// ---- the shell half: the verbs
// Every verb the shell half looks for: a command that names none of them is judged no further, so a verb missing here is a
// branch that never runs. Get-Content / gc / type are PowerShell's cat; perl's handle reads and php's stand here too (2.1.6).
export const DUMP_VERBS = /\bcat\b|\bsed\b|\bhead\b|\btail\b|\bless\b|\bmore\b|\bawk\b|\bopen\(|\breadFileSync\b|\breadTextFile(?:Sync)?\b|File\.read|\bget-content\b|\bgc\b|\btype\b|\b(?:nl|tac|rev|fmt|expand|unexpand|fold|pr|od|xxd|hexdump|base64|strings|paste|column|sort|uniq|bat|batcat|cut|iconv|zcat|gzcat|zmore|zless|dd|cp|curl|vim?|nvim|gvim|ex|view|look|tee|done|split|diff|comm|sqlite3|[ef]?grep|rg|perl|ruby|php|open|readline|read_file|slurp|file_get_contents|readfile)\b|\b(?:shuf|vis|join|bzcat|xzcat|zstdcat|lz4cat|gzip|gunzip|bzip2|bunzip2|xz|unxz|lzma|unlzma|zstd|unzstd|lz4|brotli)\b|\bgit\b(?=[^\n;&|]*\b(?:show|diff)\b)/i;
export const SHELL_RUNS = /\b(?:bash|sh|zsh|dash|ksh|fish|su|script|pwsh|powershell)\b/i;
// A segment piped into a shell: its strings run, so it is read as written.
export const PIPED_TO_SHELL = /\|[ \t]*(?:(?:sudo|env|exec|command)[ \t]+)*(?:\S*\/)?(?:bash|sh|zsh|dash|ksh|fish|pwsh|powershell)\b/i;
// What follows a group whose output goes into a file, and a last stage that writes one.
// PowerShell writes the same copy with a last stage: `(Get-Content a.cs) -replace 'x','y' | Set-Content a.cs`.
export const GROUP_TO_FILE = /^[ \t]*(?:1|&)?>>?[ \t]*(?!&)([^\s;&|<>()]+)|^[^;&\n]{0,400}\|\s*(?:set-content|add-content|out-file|out-null)\b/i;
export const STAGE_TO_FILE = /\|\s*(?:set-content|add-content|out-file|out-null)\b[^|]*$/i;
// A redirect of stdout into a path; the path is its first group.
export const STDOUT_TARGET = /(?:^|[^\d&<>])(?:1|&)?>>?\|?\s*([^&\s>|][^\s;|&<>()]*)/;
// The terminal as a redirect target, and as the operand a copy verb writes to (dd, cp, curl, iconv, sort, base64):
// that one reads `/proc/self/fd/1` as a file.
export const TERMINAL_OUT = /^\/dev\/(?:std(?:out|err)|tty|fd\/[12])$|^\/proc\/self\/fd\/[12]$/;
export const TERMINAL_FILE = /^\/dev\/(?:std(?:out|err)|tty|fd\/[12])$/;
// The verbs that print their operands whole, each with its one-letter flags that take a value.
export const SIMPLE_VERBS: Record<string, string> = { nl: 'bdfhilnsvw', tac: 's', rev: '', fmt: 'wgpdlt', expand: 't', unexpand: 't', fold: 'w', pr: 'hlowWsSNe', od: 'tjNAw', xxd: 'lscgo',
  hexdump: 'efns', base64: 'w', strings: 'not', paste: 'd', column: 'scNR', sort: 'ktoST', uniq: 'fsw', zcat: 'S', gzcat: 'S', zmore: '', zless: '' };
// The ex commands that print lines of the buffer.
export const PRINTS = /(?:^|[\s|%$.,;\d/])(?:p|pr|print|P|Print|nu|number|#|l|list|z|echo|redir|w\s*!|w(?:rite)?\s+(?:>>\s*)?\/dev\/(?:stdout|stderr|tty|fd\/[12]))(?=$|[\s|!])/;
// The filter verbs that bound what a pipe prints: as a stage's own word, and after a pipe.
const FILTER_VERBS = String.raw`(?:head|tail|sed|grep|rg|wc|awk|cut|select-object|select|select-string|sls|measure-object|measure|findstr)\b`;
export const FILTER_STAGE = new RegExp(String.raw`^\s*${FILTER_VERBS}`, 'i');
export const FILTER_PIPE = new RegExp(String.raw`\|\s*${FILTER_VERBS}`, 'i');
// PowerShell's bounded reads, the head / tail twins of the shell route: Get-Content's -TotalCount (alias -Head, -First) and
// -Tail (alias -Last), and a piped Select-Object -First N, -Last N or -Skip K (hooks audit 2026-11-29 B7-RG1: with a count
// past the file each printed a 1,000-line file whole and passed, while `head -n 99999` and `| head -n 99999` asked).
export const GC_BOUND = /^-(?:totalcount|head|first|tail|last)$/i;
export const SELECT_COUNT = /^-(first|last|skip)$/i;

// ---- the shell half: a heredoc and the program it feeds
export const POSIX_SHELL = /^(?:bash|sh|zsh|dash|ksh)$/i;
export const SHELL_RUNNER = /^(?:bash|sh|zsh|dash|ksh|pwsh|powershell)$/i; // a body they read is commands
export const RUNTIME_RUNNER = /^(?:node|nodejs|python(?:\d+(?:\.\d+)?)?|ruby|perl|php|deno|bun)$/i; // a body they read is a script
// A shell body nested past this many levels is judged out of budget.
export const HEREDOC_DEPTH_MAX = 3;
export const INTO_FILE = /(?:^|\s)1?>>?\s*[^&\s>]/;
// Each interpreter's options, read the way its own parser does (review B1 of 2.1.6): a `script` letter takes the rest
// of its bundle or else the next word as the script, a `stdin` letter reads it from stdin, a `value` letter takes the
// rest of its bundle or else the next word, a `next` letter (a shell's o / O) takes the next word and lets the bundle
// go on (`-euo pipefail`), a `rest` letter takes only the rest of its bundle, a `digits` letter takes the digits
// after it and lets the bundle go on (`perl -lne`, `-0777ne`), a `flag` letter takes nothing. Long options:
// `longScript`, `longValue`, then `longFlag`. An option the table does not know is read as taking the next
// word, so a value is never mistaken for a script file - the body stays judged. A script option with no script
// word after it leaves the body judged too (`perl -we <<EOF`).
export const STDIN_FLAGS = {
  shell: { script: 'c', stdin: 's', next: 'oO', value: '', rest: '', digits: '', flag: 'abBCDeEfhHiklmnpPrtTuvx',
    longScript: null, longValue: /^--(?:rcfile|init-file)$/,
    longFlag: /^--(?:debugger|dump-po-strings|dump-strings|help|login|noediting|noprofile|norc|posix|pretty-print|protected|restricted|verbose|version)$/ },
  node: { script: 'epc', stdin: '', next: '', value: 'rC', rest: '', digits: '', flag: 'ivh',
    longScript: /^--(?:eval|print|check)$/,
    longValue: /^--(?:experimental-(?:loader|default-type|config-file|sea-config|policy)|trace-event-(?:categories|file-pattern)|trace-require-module|inspect-port|allow-fs-(?:read|write))$/,
    longFlag: /^--(?:no-[\w-]+|experimental-[\w-]+|trace-[\w-]+|inspect(?:-brk|-wait)?|harmony[\w-]*|allow-[\w-]+|watch(?:-preserve-output)?|test(?:-only|-update-snapshots|-force-exit)?|enable-source-maps|abort-on-uncaught-exception|preserve-symlinks(?:-main)?|pending-deprecation|throw-deprecation|expose-gc|expose-internals|frozen-intrinsics|heap-prof|cpu-prof|insecure-http-parser|jitless|force-fips|enable-fips|interactive|prof|prof-process|report-on-signal|report-uncaught-exception|report-on-fatalerror|report-compact|zero-fill-buffers|permission|use-openssl-ca|use-bundled-ca|use-system-ca|openssl-legacy-provider|openssl-shared-config|build-snapshot|entry-url|strip-types|v8-options|version|help|completion-bash)$/ },
  python: { script: 'cm', stdin: '', next: '', value: 'WXQ', rest: '', digits: '', flag: 'bBdEhiIOPqRsSuvVx?',
    longScript: null, longValue: /^--check-hash-based-pycs$/, longFlag: /^--(?:help(?:-[\w-]+)?|version)$/ },
  ruby: { script: 'e', stdin: '', next: '', value: 'rICE', rest: 'FiKTWx', digits: '0', flag: 'acdlnpsSvwyUh',
    longScript: null, longValue: /^--(?:encoding|external-encoding|internal-encoding|dump|enable|disable)$/,
    longFlag: /^--(?:verbose|version|copyright|help|yydebug|jit|yjit|rjit)$/ },
  perl: { script: 'eE', stdin: '', next: '', value: 'IMm', rest: 'CdDFiVx', digits: '0l', flag: 'acfgnpsStTuUvwWXh',
    longScript: null, longValue: null, longFlag: null },
  php: { script: 'rfRF', stdin: '', next: '', value: 'BEcdzSt', rest: '', digits: '', flag: 'aCehHilmnqsvw?',
    longScript: /^--(?:run|file|process-code|process-file)$/, longValue: null,
    longFlag: /^--(?:interactive|no-chdir|profile-info|help|info|syntax-check|modules|no-php-ini|no-header|hide-args|syntax-highlight(?:ing)?|strip|usage|version|ini)$/ },
};

// The last stage of a format check (pipedIntoCheck): prettier, bare or by its package runner, and its own words.
export const PRETTIER_STAGE = /^(?:(?:npx|bunx)(?:\s+(?:--no-install|--yes|-y))*\s+|(?:pnpm|yarn)(?:\s+exec)?\s+)?(?:(?:\.\/)?node_modules\/\.bin\/)?prettier((?:\s+(?:"[^"$`]*"|'[^']*'|[^\s"'$`<>&|;()]+))+)$/;

// The find smallNamedFind sizes: literal folders, then only `-type f`, `-maxdepth` and a `-name` with no glob character, then
// one `-exec cat {}` and the end of the command or of its stage.
export const CAT_FIND = /(?:^|[;&|\n])[ \t]*find\s+((?:(?!-)[^\s;&|<>()$`"'*?\\{}[\]]+\s+)+)((?:(?:-type\s+f|-maxdepth\s+\d+|-i?name\s+(?:"[^"$`\\*?[\]]+"|'[^'*?[\]]+'|[^\s"'$`*?[\]\\;&|<>()]+))\s+)+)(?:2>\/dev\/null\s+)?-exec\s+cat\s+\{\}\s+(?:\\;|';'|\+)(?=[ \t]*(?:2>\/dev\/null[ \t]*)?(?:$|[;|&\n]))/;
export const FIND_NAME = /-(i?)name\s+("[^"]*"|'[^']*'|\S+)/g;
export const EXEC_OR_XARGS = /-(?:exec|execdir|ok|okdir|delete|fprint\w*)\b|\bxargs\b/g;

// ---- git
export const GIT_GLOBAL_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
export const DIFF_SUMMARY = /^--(?:stat|numstat|shortstat|dirstat[\w-]*|compact-summary|summary|name-only|name-status|raw|check|quiet|no-patch)(?:=|$)|^-s$/;
// A git read of a guard ends after 3 s, and holds a blob of 64MB at most.
export const GIT_TIMEOUT_MS = 3000;
export const GIT_MAX_BYTES = 64 * 1024 * 1024;

// ---- the hint a denial carries
// Trees no symbol lookup indexes: the data root (.alfred - the docs, the state, an old
// server's data), `.claude`, and the 2.0.0 `.serena` / `.playwright` folders. Naming a symbol lookup for a path under one
// of them hands the model a remedy that errors - measured twice, when the stack's navigation server skipped them: the
// denial named it for a `.claude/...` path and the redirect the model made from it failed. The ranged read is the remedy.
export const UNINDEXED = /(?:^|[\\/])\.(?:claude|serena|playwright)(?:[\\/]|$)/;
// A markup template has no symbols a navigation tool indexes: get_symbols_overview on a 326-line Angular template
// was the remedy a denial named, and the session read the lines through `sed -n` instead (audit 2026-10-10, 5e550066).
export const MARKUP_EXT = /\.(?:html|razor|cshtml|xaml)$/i;

// ---- the range cap
// The share of a file its ranges may cover in one session.
export const CAP = 0.6;
// Seats the cap does not bind (audit 2026-10-14 HK16, the user's ruling): code-quality-analyzer reads code to judge it,
// and over 2026-10-07..14 its 85 runs made 143 of the 277 range-cap blocks (and 290 of all 588 read-guard blocks), while
// the verifiers made 9. The size and sweep gates still bind it. Bare or the house's own prefix - another plugin's seat
// of that name is not ours.
export const RANGE_CAP_EXEMPT_SEATS = new Set(['code-quality-analyzer']);

// ---- the convention rules
export const CONVENTION_RULES: Array<[RegExp, string]> = [
  // Twin of the rule's paths (Designer + *Form.cs + *Form.*.cs); case-SENSITIVE so Platform.cs / Transform.cs stay plain C#.
  // An EF migration's `*.Designer.cs` under Migrations/ is schema work, never a form (audit 2026-10-14 RU12).
  [/^(?!.*(?:^|\/)Migrations\/).*(?:\.Designer\.cs\b|\w*Form(\.[^\s\/]+)?\.cs\b)/, 'winforms-conventions.md'],
  // Twin of sql-conventions.md's `**/Migrations/**/*.cs`: an EF migration is schema work (audit 2026-10-14 RU12).
  [/(?:^|\/)Migrations\/(?:[^\s\/]+\/)*[^\s\/]+\.cs$/, 'sql-conventions.md'],
  [/\.cs\b/i, 'csharp-conventions.md'],
  [/\.xaml\b/i, 'wpf-conventions.md'],
  // Twin of the rule's own `paths:`. The suffixes are the pre-v20 spelling; the directory shapes are
  // the current one - the Angular style guide now recommends suffix-less names, and the rule matches
  // `**/src/app/**/*.ts` for exactly that reason, so a write to `src/app/user-profile.ts` was being
  // announced as typescript-conventions.md alone.
  // Audit 2026-10-30 RU-03: both rows widened to every glob of the two rules - a template (`*.component.html`, an Ionic
  // `home.page.html` under src/app), `angular.json`, `src/global.scss`, `src/theme/**/*.scss` and the src/app / src/lib
  // stylesheets were never named on the shell route.
  [/\.(component|service|directive|pipe|guard|resolver|module|routes)\.ts\b|\.component\.html\b|(?:^|[\s"'=\/])angular\.json$|(?:^|[\s"'=\/])src\/(?:app|lib)\/[^\s"';|&]*\.(?:tsx?|html)\b/i, 'angular-conventions.md'],
  [/\.(component|global)\.(scss|css)\b|\bstyles\.(scss|css)\b|(?:^|[\s"'=\/])src\/(?:global\.scss|theme\/[^\s"';|&]*\.scss|(?:app|lib)\/[^\s"';|&]*\.(?:scss|css))\b/i, 'angular-styling-conventions.md'],
  [/\.tsx?\b/i, 'typescript-conventions.md'],
  [/\.(jsx?|mjs|cjs)\b/i, 'javascript-conventions.md'],
  [/\.sql\b/i, 'sql-conventions.md'],
  // Twin of the rule's own `paths:` - containers, compose, the three pipeline families, deploy scripts and env templates.
  [/\bDockerfile\b|\b(docker-)?compose[^\s]*\.ya?ml\b|\.github\/workflows\/[^\s]+\.ya?ml\b|\.github\/actions\/(?:\S+\/)?action\.ya?ml$|(?:^|\/)azure-pipelines[^\s\/]*\.ya?ml$|(?:^|\/)\.gitlab-ci\.yml$|(?:^|\/)deploy[^\s\/]*\.(?:sh|ps1)$|(?:^|\/)[^\s\/]*\.env\.(?:example|template)$/i, 'devops-conventions.md'],
  [/\.md\b/i, 'markdown-docs.md'],
];
// A sed/perl SCRIPT is an argument, not a path - `sed -i '' 's/a/b/' f.cs` names ONE target.
export const SED_SCRIPT_ARG = /^(?:[sy]\/|\/.*\/[a-z]*$|\d*,?\$?[dpq=]$)/;
// The rest of one simple command.
export const RUN = '[^|;&\\n]*';
