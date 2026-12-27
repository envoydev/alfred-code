// The values of the read half of guard-cross-project-write.js: the tools, texts and limits it answers with, the verbs and flags of a
// shell command, and the patterns a path is found by. A part of cross-read.mts.
import type { FlagSpec } from './cross-read-types.mts';

export const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
export const READ_PATHS_SHOWN = 3;
export const READ_BRANCH = Object.freeze({ read: 'read-outside', search: 'search-outside' });
export const READ_NEXT_STEP = 'Stay inside the workspace, or ask the user in chat why the files past it are needed before trying again - do not reach them by another command. The user can join that project to the workspace, or list the folder in AllowWriteOutside in an untracked variables.json, or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings.local.json; permissions.additionalDirectories there lifts Claude Code\'s own prompt. `/add-dir` does not open this guard.';
export const READ_SEAT_STEP = "A subagent does not read outside its session's workspace: stop this step and say in your result which files past it you needed - the main session asks the user.";
export const READ_GLOB_CHAR = /[*?[{]/;
export const BARE_DRIVE = /^[A-Za-z]:$/;
// Folders under HOME that hold tools, not projects.
export const TOOLCHAIN_SEGMENTS = Object.freeze(['go/pkg', 'miniconda3', 'anaconda3', 'miniforge3', 'snap', 'Android', 'flutter', 'sdk', 'development/flutter']);
// The folders the OS keeps apart from user work, by platform.
export const OS_FOLDER: Readonly<Record<string, string>> = Object.freeze({ darwin: 'library', win32: 'appdata' });

// The shell route: at most 64 existing paths are judged per command, 512 words looked at and 8 carried scripts read (work,
// never time).
export const SHELL_PATHS_MAX = 64;
export const SHELL_WORDS_MAX = 512;
export const SHELL_SCRIPTS_MAX = 8;
export const PROSE_VERBS = new Set(['echo', 'printf']);
// The verbs that move the shell's folder (shell-writes-words-constants.mts CD_VERB). Their operand is judged at the verb's own index, so it
// resolves from the folder before that move: `cd sub; cd ..` reads `..` from `sub`, once.
export const CD_VERBS = new Set(['cd', 'pushd', 'chdir', 'sl', 'set-location', 'push-location']);
// A step back up from a folder the guard does not know (stepsBack): the whole word of a `cd` into a plain variable, the
// variables that name a known place, what counts as giving a variable a value, and the commands that may follow the step.
export const PLAIN_VAR = /^("?)\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})\1$/;
export const KNOWN_PLACE_VARS = ['PWD', 'OLDPWD', 'HOME', 'CLAUDE_PROJECT_DIR'];
export const STEP_UP = /^\.\.\/?$/;
export const ASSIGNS_NAME = /^([A-Za-z_]\w*)\+?=/;
export const ASSIGNING_VERBS = new Set(['read', 'mapfile', 'readarray', 'getopts']);
export const LOOPS_OUT = /\.\.|^["']?[/~$`]/;
export const QUIET_VERBS = new Set(['echo', 'printf', 'pwd', 'true', ':']);
export const QUOTED_WORD = /^(?:'[^']*'|"[^"]*")$/;
// A word `echo` prints as it stands: no glob, variable, redirect or substitution in it.
export const PLAIN_TEXT = /^[^*?[\]{}()$`<>\\'"~]+$/;
// A step back up from a folder the command named (namedFolders). Text that can nest a command or assign:
export const SUBSTITUTION = /[$<>]\(|`|\$\{\w+(?:\[[^\]]*\])?:{0,2}=|\$\[/;
export const QUOTED_SPANS = /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g;
// a `&` that is no part of `&&`, a redirect or `|&`
export const LONE_AMP = /(?<![&<>|])&(?![&>])/;
export const BRACED_NAME = /\$\{[A-Za-z_]\w*\}/g;
// The closed set a named folder is followed past (namedFolders, isKnown). The verbs that only read:
export const READING_VERBS = new Set(['cd', 'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'stat', 'diff', 'cmp', 'cut', 'tr', 'echo', 'printf', 'pwd', 'true', ':', 'test', '[']);
// a `..` segment anywhere in a word, and the flag a path may be attached to (`-C..`, `--work-tree=../x`)
export const CLIMBS = /(?:^|[\\/\s=;'"]|^-\w)\.\.(?:$|[\\/\s;'"])/;
export const LEADING_FLAG = /^(?:--?[\w-]+=|-[A-Za-z](?=\.))/;
// the programs a recorded act or an everyday call beside it runs: what each does by itself is read nowhere else either
export const KNOWN_PROGRAMS = new Set(['npm', 'npx', 'node', 'python', 'python3', 'pip', 'dotnet', 'pytest', 'tsc', 'eslint', 'go', 'cargo', 'make']);
export const GIT_KNOWN = new Set(['status', 'log', 'diff', 'show', 'ls-files', 'rev-parse', 'blame', 'grep', 'add', 'commit']);
// programs whose words name the script they run
export const SCRIPTED = new Set(['node', 'python', 'python3']);
// for each name, the options that move it or run something elsewhere (`git` takes none before its verb but `--no-pager`)
export const MOVING_OPTIONS = new Map<string, RegExp>([
  ['git', /^(?:-C|--git-dir|--work-tree|--output|-O|--open-files-in-pager)/], ['npm', /^(?:--prefix|-C|-c$|--call|explore$)/], ['npx', /^(?:--prefix|-c$|--call)/],
  ['make', /^(?:-\w*[Cf]|--directory|--file|--makefile)/], ['go', /^-C/], ['cargo', /^(?:-C|--manifest-path)/], ['rg', /^--pre/], ['printf', /^-v/],
]);
// the only `NAME=value` prefixes a known command may carry, and the variables the step may not be named by
export const PLAIN_PREFIX = /^(?:LANG|LC_\w+|TZ|NO_COLOR|CI|NODE_ENV|FORCE_COLOR)=[\w.\/:-]*$/;
export const SHELL_OWN_NAMES = /^(?:(?:PATH|CDPATH|HOME|IFS|PWD|OLDPWD|SHELL|ENV|BASH_ENV)$|GIT_|LD_|DYLD_|NODE_|PYTHON|npm_)/;
// a `cd` operand written out: no expansion, no option, no `~`
export const CD_LITERAL = /^(?:'[^'$`]*'|"[^"$`\\]*"|(?![-~+])[\w.\/@:+-]+)$/;
export const INPUT_REDIRECT = /^<(?!>)/;
export const FD_WORD = /^[12-]$/;
export const NO_LINE_END = /[&|\\]$/;
export const ENDS_ALONE = /^[ \t]*(?:$|[;\r\n]|&&)/;
export const PWD_WORD = /^("?)\$(?:PWD|\{PWD\})\1$/;
// a single-quoted word, a double-quoted one with no expansion or escape, or a bare one with nothing the shell reads
export const LITERAL_VALUE = /^(?:'([^']*)'|"((?:[^"$`\\]|\\(?![$`"\\\n]))*)"|([^\s$`'"\\*?[\]{}~;&|<>()]+))$/;
export const ABSOLUTE_VALUE = /^(?:\/|[A-Za-z]:[\\/])/;
// `cd "$L/sub"`, `cd $L/sub`, `cd "${L}/sub"`: the quote, the name and the literal rest
export const CD_NAMED = /^("?)\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})((?:\/[^"'$`\\*?[\]{}\s]*|\/[^"$`\\*?[\]{}]*(?="))?)\1$/;
// what an unquoted expansion would split or glob
export const SPLITS = /[\s*?[\]]/;
// `${name=word}` and `${name:=word}`, which give the name a value.
export const DEFAULT_ASSIGNS = /\$\{([A-Za-z_]\w*):?=/g;
// `-F<file>`, the file attached to the flag, of `git commit` and `git tag`: only the boolean short flags of those verbs may stand
// before the `F` in a cluster (`-aF<file>`), so `-mFoo` stays a message. `-F-` is stdin, and a `~` right after the flag is no home
// (see LONG_FLAG_TILDE for `--file=~`).
export const GIT_FILE_ATTACHED = /^-[aeinopqsvz]*F(.+)$/;
export const GIT_FILE_VERBS = new Set(['commit', 'tag']);
export const STDIN_WORD = '-';
// A `~` right after `--name=` in one word stays literal in bash and zsh (they expand it at the start of a word, and after `=` in
// an assignment only), so the program gets `~/x`. That names no place under HOME only for a verb that opens the word as written:
// git, rg, ls, cat, sed and tar (measured: `tar --file=~/x` and GNU tar 1.35 / sed 4.9 open a file called `~`). npm expands `~/`
// itself in a path option (`npm --prefix=~/x prefix` printed the home path), and so does the grep the Bash tool runs - Claude
// Code's bundled ugrep reads `--file=~/x` from HOME - so grep, npm, pnpm and every verb not listed ask as before.
export const LONG_FLAG_TILDE = /^--[^=]+=~/;
export const LITERAL_TILDE_VERBS = Object.freeze(['git', 'rg', 'ls', 'cat', 'sed', 'tar']);
// The flags whose value is a sentence for a person: a commit message, a PR title or body. `-F` is no sentence flag: git
// commit and tag read the file it names, so its value is a plain word, judged like any other (`-F -` is stdin, a flag).
export const PROSE_FLAGS = new Set(['-m', '--message', '--body', '--title', '--notes', '--description', '--subject']);
// The verbs whose `-m` is a unit, a merge or a layout and takes no value.
export const BARE_M_VERBS = new Set(['du', 'df', 'wc', 'sort', 'ls']);
// A verb whose first plain word is its pattern, never a root, unless a flag gives the pattern (`pattern`: its value is the
// pattern) or means there is none (`none`). `file` names a file of patterns, read like any file. `values` are the flags
// that take the next word, one set for each verb.
const EQ_PATTERN = /^(?:-e|--regexp)$/;
const EQ_FILE = /^(?:-f|--file)$/;
const GREP_FLAGS: FlagSpec = Object.freeze({ pattern: EQ_PATTERN, file: EQ_FILE, none: null, values: new Set(['-A', '-B', '-C', '-m', '-d', '-D', '--include', '--exclude', '--exclude-dir',
  '--exclude-from', '--max-count', '--context', '--after-context', '--before-context', '--label', '--binary-files', '--devices', '--directories']) });
const RG_FLAGS: FlagSpec = Object.freeze({ attached: true, pattern: EQ_PATTERN, file: EQ_FILE, none: /^--(?:files|type-list)$/, values: new Set(['-A', '-B', '-C', '-m', '-g', '-t', '-T', '-j', '-d', '-M', '-E', '-r',
  '--glob', '--iglob', '--type', '--type-not', '--max-filesize', '--color', '--threads', '--context', '--max-depth', '--max-count', '--after-context', '--before-context', '--replace',
  '--engine', '--encoding', '--path-separator', '--pre', '--pre-glob', '--sort', '--sortr', '--max-columns', '--ignore-file', '--type-add', '--type-clear', '--colors']) });
// ag and ack: `-g` takes a file-name pattern in place of the search pattern, and `-f` is no file flag - ack's `-f` lists the
// files it would search, with no pattern at all.
const AG_FLAGS: FlagSpec = Object.freeze({ pattern: /^-g$/, file: null, none: null, values: new Set(['-A', '-B', '-C', '-G', '-m', '-p', '-W', '--depth', '--ignore', '--ignore-dir',
  '--file-search-regex', '--path-to-ignore', '--workers', '--pager', '--max-count']) });
const ACK_FLAGS: FlagSpec = Object.freeze({ pattern: /^-g$/, file: null, none: /^-f$/, values: new Set(['-A', '-B', '-C', '-m', '-t', '--ignore-dir', '--ignore-file', '--type', '--max-count',
  '--after-context', '--before-context', '--context', '--pager']) });
export const PATTERN_VERBS = new Map<string, FlagSpec>([['grep', GREP_FLAGS], ['egrep', GREP_FLAGS], ['fgrep', GREP_FLAGS], ['rg', RG_FLAGS], ['ag', AG_FLAGS], ['ack', ACK_FLAGS]]);
export const SHORT_CLUSTER = /^-[A-Za-z]{2,}$/;
export const SHORT_FLAG = /^-[A-Za-z]/;
// A verb whose every plain word is a root it walks, and the ones that walk only with a recursion flag.
export const ROOT_VERBS = new Set(['fd', 'fdfind', 'tree', 'du', 'locate', 'plocate']);
export const LISTING_VERB = /^(?:ls|dir|gci|get-childitem)$/i;
// `-R` and `--recursive` are case-sensitive (`ls -r` reverses the sort). PowerShell's own `-Recurse` and `-r` fold case: for
// `gci` and `Get-ChildItem` anywhere, and for `ls` and `dir` (its aliases) when the call runs under the PowerShell tool.
export const RECURSE_FLAG = /^(?:-(?!ReadOnly$)[A-Za-z1]*R[A-Za-z1]*|--recursive)$/;
export const POWERSHELL_RECURSE_FLAG = /^-(?:r|recurse)$/i;
export const POWERSHELL_LISTING_VERB = /^(?:gci|get-childitem)$/i;
export const FIND_VERBS = new Set(['find', 'gfind']);
// find's own leading options, which come before its roots.
export const FIND_OPTION = /^-(?:[EHLPXdsx]+|O\d)$/;
// Where find's roots end: its first test, action or group.
export const FIND_EXPRESSION = /^(?:-.*|\(|\\\(|!)$/;
// A runtime or shell whose script words are searched for a path, and a database client whose every argument is.
export const SCRIPT_VERB = /^(?:node(?:js)?|deno|bun|python[\d.]*|py|ruby|perl|php|pwsh|powershell|sh|bash|zsh|dash|ksh|eval)$/;
// A word of a script, not a file name: it holds a blank, a quote or a paren.
export const SCRIPT_TEXT = /[\s'"(]/;
export const DATABASE_VERB = /^(?:sqlite3?|duckdb|psql)$/;
export const QUOTED_TILDE = /^["']/;
export const EXPLICIT_PATH = /^(?:[~/]|\.\.[/\\])/;
export const WIN_ABS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;
export const PATH_IN_TEXT = /(?<![\w.~/\\:-])(?:~[\\/]|\$\{?(?:HOME|USERPROFILE)\}?[\\/]|[A-Za-z]:[\\/]|\/)[^\s'"`;,)<>|&]+/g;
// A path that is the whole of a quoted text, so a blank in it is part of the name; the caller asks the disk whether it is one.
export const QUOTED_PATH = /(['"`])((?:~[\\/]|\$\{?(?:HOME|USERPROFILE)\}?[\\/]|[A-Za-z]:[\\/]|\/)[^'"`\n]*)\1/g;
export const POWERSHELL_TOOL = /^PowerShell$/i;
export const READ_ALSO = 'Blocked: this call also reads outside this workspace (No keeps the work workspace only) - ';
