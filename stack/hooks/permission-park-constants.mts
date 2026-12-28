// The permission-park hook's named values: the modes, the tool sets, the protected paths, the shell allow list and the text.
import type { FlagSpec } from './permission-park-types.mts';

export const HOOK = 'permission-park';

// A mode where the hook steps aside: the user's own choice already decides the call, or the call cannot run.
export const STEP_ASIDE_MODES: readonly string[] = ['dontAsk', 'plan', 'bypassPermissions'];
// A mode the hook answers in. A paused auto run reports `auto`, and is answered as `default`.
export const ANSWER_MODES: readonly string[] = ['default', 'acceptEdits', 'auto'];
export const DEFAULT_MODE = 'default';
// A prompt that waits for the user by design: the stop contract says an ask waits.
export const WAITING_TOOLS: readonly string[] = ['AskUserQuestion', 'ExitPlanMode'];
export const READ_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'LSP'];
export const WRITE_TOOLS: readonly string[] = ['Edit', 'Write', 'NotebookEdit'];
// PowerShell is not here: the shell reader drops a backslash, so its paths read wrong. Every PowerShell call parks until a reader exists.
export const SHELL_TOOLS: readonly string[] = ['Bash'];
// The members of a tool input that name a path. A read tool with none reads the working folder.
export const PATH_FIELDS: readonly string[] = ['file_path', 'filePath', 'path', 'notebook_path'];
// The members that hold a search pattern with a path part: a Glob `pattern` and a Grep `glob`.
export const GLOB_FIELDS: readonly string[] = ['pattern', 'glob'];

// Claude Code's protected paths, read from code.claude.com/docs/en/permission-modes ('Protected paths') on 2026-12-11.
// `.config/git` is a pair of parts. `.claude` is held whole here, the page's exceptions included.
export const PROTECTED_DIRS: readonly string[] = ['.git', '.config/git', '.vscode', '.idea', '.husky', '.cargo', '.devcontainer', '.yarn', '.mvn', '.claude'];
export const PROTECTED_FILES: readonly string[] = [
    '.gitconfig', '.gitmodules',
    '.bashrc', '.bash_profile', '.bash_login', '.bash_aliases', '.bash_logout', '.zshrc', '.zprofile', '.zshenv', '.zlogin', '.zlogout', '.profile', '.envrc',
    '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnp.cjs', '.pnp.loader.mjs', '.pnpmfile.cjs', 'bunfig.toml', '.bunfig.toml',
    '.bazelrc', '.bazelversion', '.bazeliskrc',
    '.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml', '.lefthook.yml', '.lefthook.yaml',
    'gradle-wrapper.properties', 'maven-wrapper.properties',
    '.devcontainer.json',
    '.ripgreprc', 'pyrightconfig.json',
    '.mcp.json', '.claude.json',
    'remote-settings.json',
    // Not on the page: the ignore files, which can un-ignore a dotenv for a later search.
    '.gitignore', '.rgignore', '.ignore',
];
// A name family the list holds by pattern: the lefthook files, a dotenv, a settings file anywhere.
export const LEFTHOOK_FILE = /^\.?lefthook/;
export const DOTENV_NAME = /^\.env/;
export const SETTINGS_FILE = /^settings.*\.json$/;
// The protected folders a path is held against as a disk reads it: the single names, and the pairs of parts.
export const PROTECTED_SINGLE: ReadonlySet<string> = new Set(PROTECTED_DIRS.filter((d) => !d.includes('/')).map((d) => d.toLowerCase()));
export const PROTECTED_PAIRS: ReadonlyArray<readonly string[]> = PROTECTED_DIRS.filter((d) => d.includes('/')).map((d) => d.toLowerCase().split('/'));
export const PROTECTED_NAMES: ReadonlySet<string> = new Set(PROTECTED_FILES.map((name) => name.toLowerCase()));
// The project's own places a read never reaches: git's folder, a settings file under `.claude`, and the MCP file.
export const GIT_DIR = '.git';
export const CLAUDE_DIR = '.claude';
export const MCP_FILE = '.mcp.json';
// A name inside the data root a read never reaches.
export const DATA_SECRETS = '.secrets';

// How a path is read. Windows and macOS disks fold case by default.
export const FOLD_DEFAULT: boolean = process.platform === 'darwin' || process.platform === 'win32';
export const PATH_SEPARATORS = /[\\/]+/;
// Windows drops the trailing dots and spaces of a name (`.env.` opens `.env`), and those of each part of a path.
export const TRAILING_DOTS = /[. ]+$/;
export const TRAILING_DOTS_OF_PARTS = /[. ]+(?=[\\/]|$)/g;
// A pattern that leaves the project: an absolute or drive path, a tilde. A `..` part is looked for apart.
export const PATTERN_ESCAPES = /^(?:[\\/~]|[A-Za-z]:)/;
// The most links the real path of a target is followed through.
export const LINK_DEPTH_MAX = 40;
export const GIT_TIMEOUT_MS = 3000;

// The shell allow list.
export const READ_VERBS: readonly string[] = ['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'diff', 'find'];
export const GIT_READS: readonly string[] = ['status', 'diff', 'log', 'show', 'rev-parse'];
export const SCRIPT_NAMES: readonly string[] = ['build', 'test', 'lint', 'typecheck', 'check', 'format:check'];
export const SCRIPT_PREFIXES: readonly string[] = ['test:', 'lint:'];
// A word that makes a package script outward: it publishes, installs or talks to a host.
export const OUTWARD_WORDS: readonly string[] = ['push', 'publish', 'deploy', 'release', 'install', 'curl', 'wget', 'ssh', 'scp'];
export const OUTWARD_RE = new RegExp(`\\b(?:${OUTWARD_WORDS.join('|')})\\b`, 'i');
// The build configuration named Release: the value of a configuration flag, or cargo's own switch. It is a way to compile, no act. A bare
// `-c` is a configuration for the build tools named here alone (`sh -c release` runs a program).
export const RELEASE_BUILD = /(?<=\b(?:dotnet|swift|ng|nx)\s[^&|;\n]*\s)-c(?:\s+|=)release(?=\s|$)|(?<=\s)--?configuration(?:\s+|=)release(?=\s|$)|(?<=\s)[-/]p(?:roperty)?:configuration=release(?=\s|$)|--release(?=\s|$)(?<=\bcargo\s+(?:build|test|check|clippy)\b[^&|;\n]*\s--release)/gi;
export const namesOutward = (text: string): boolean => OUTWARD_RE.test(text.replace(RELEASE_BUILD, ' '));
// A copy of capture-awareness's pair: the run book's names, newest first. A test holds the two equal.
export const RUN_BOOK_NAMES: readonly string[] = ['RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md'];   // the second is the legacy name
// Under the root, the stack's own helper scripts. The receipt helper lives in the commit checkpoint skill.
export const HELPERS: readonly string[] = ['.claude/hooks/plan-status.js', '.claude/hooks/handoff.js', '.claude/hooks/quality-run.js'];
export const RECEIPT_TAIL = 'habits-commit-checkpoint/scripts/receipt.js';
export const SKILLS_UNDER_ROOT = '.claude/skills';

// The flags that make a read verb run a command or write a file.
export const FIND_BAD_FLAGS = /^-(?:exec|execdir|ok|okdir|delete|fls|fprint\w*)$/;
// A read verb's flags are an allow list (a deny list of spellings lost to clusters, escapes and abbreviations): the exact
// long flags, a cluster of the short letters, and a value as its own word. Every other flag parks - a glob, a walk of a
// folder, an unrestricted search, a config, a type definition, a command to run.
const NUMBER = /^\d{1,6}$/;
const ANY_WORD = /^[\s\S]*$/;
export const RG_FLAGS: FlagSpec = {
    long: ['--line-number', '--ignore-case', '--smart-case', '--word-regexp', '--fixed-strings', '--files-with-matches', '--count', '--invert-match'],
    cluster: /^-[nisSwFlcvx]+$/,
    values: { '-A': NUMBER, '-B': NUMBER, '-C': NUMBER, '-t': /^[a-z][a-z0-9]{0,31}$/, '--type': /^[a-z][a-z0-9]{0,31}$/ },
};
// grep walks no folder: no `-r`, `-R`, `-d` or `--directories` in any spelling is on the list.
export const GREP_FLAGS: FlagSpec = {
    long: ['--line-number', '--ignore-case', '--word-regexp', '--invert-match', '--count', '--files-with-matches', '--files-without-match', '--fixed-strings', '--extended-regexp',
        '--basic-regexp', '--no-filename', '--with-filename', '--only-matching', '--quiet', '--no-messages', '--text', '--line-regexp', '--byte-offset'],
    cluster: /^-[nivclLHhsEFGxwobqaIU]+$/,
    values: { '-A': NUMBER, '-B': NUMBER, '-C': NUMBER, '-m': NUMBER, '-e': ANY_WORD, '-f': ANY_WORD },
};
// diff compares two files: no `-r`, `-N`, `-x`, `-X`, `--from-file` or `-l` (it pipes through pr) is on the list.
export const DIFF_FLAGS: FlagSpec = {
    long: ['--brief', '--report-identical-files', '--context', '--unified', '--ignore-case', '--ignore-space-change', '--ignore-all-space', '--ignore-blank-lines', '--ignore-trailing-space',
        '--ignore-tab-expansion', '--strip-trailing-cr', '--text', '--show-c-function', '--expand-tabs', '--initial-tab', '--side-by-side', '--minimal'],
    cluster: /^-[uqscbBiwEZtTap]+$/,
    values: { '-U': NUMBER, '-C': NUMBER },
};
// The flags of a helper call that name a place: the plan path, and the receipt's path list.
export const PLAN_FLAG = '--plan';
export const PATHS_FLAG = '--paths';
// A git flag that writes a file or runs a program. Git takes an unambiguous prefix of a long flag.
export const GIT_BAD_FLAGS: readonly string[] = ['--output', '--ext-diff', '--no-index'];
export const GIT_ABBREV_MIN = 3;
// A runner flag a node test run takes: the reporter is a bare name, never a module path.
export const NODE_TEST_NAME_FLAG = '--test-name-pattern=';
export const NODE_TEST_REPORTER_FLAG = /^--test-reporter=[a-z][a-z0-9-]*$/;
export const NODE_TEST_FLAG = '--test';

// The raw text of a shell call that is never on the list: a redirect, a substitution, a backtick, a variable, a prefix assignment, tee.
export const SHELL_BAD_CHARS = /[<>`$]/;
// A null redirect and the exit-status word, each only as a whole token: the shell writes nothing to a file and expands no name for them.
// The redirects must start at the text's start, after a space or after a digit fd, and end at its end, a space, `;`, `|`, `&&` or `)`;
// `$?` is blanked inside a double quote only, must follow a space there and end at a space or the closing quote.
export const NULL_REDIRECT = /(^|\s|(?<=\d))(?:2>\/dev\/null|&>\/dev\/null|>\/dev\/null|2>&1)(?=$|\s|;|\||&&|\))/g;
export const EXIT_STATUS = /(^|\s)\$\?(?=$|\s|["'])/g;
export const PREFIX_ASSIGN = /(?:^\s*|[;&|(\n][^\S\n]*)(?:[!{][^\S\n]+)*[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]\s]*\])?\+?=/;
export const TEE_WORD = /\btee\b/;
export const LINE_JOIN = /\\\r?\n/;
export const COMMAND_MAX = 64 * 1024;
export const NAME_PREFIX_OK = '!';
// A name a glob or a brace in an unquoted word can widen: the shell fills it in with names this hook never saw.
export const GLOB_CHARS = /[*?[{]/;
export const QUOTED_SPAN = /'[^']*'|"(?:[^"\\]|\\.)*"|\\./g;
// A mark that opens or closes a quote, or escapes: one left over once the quoted spans are gone has no pair.
export const QUOTE_MARK = /['"\\]/;
// In a flag word, a mark that makes it name a path; and a path word that ends as a folder does.
export const PATH_MARK = /[\\/~]/;
export const ENDS_AS_FOLDER = /[\\/]$/;
// What a test glob may not hold: a brace, or a parenthesis that opens an extended pattern.
export const TEST_GLOB_BAD_CHARS = /[{()]/;
// A prompt line a run book command may carry before it, and a heading that names a build, a test or a lint.
export const PROMPT_PREFIX = /^(?:\$|%|>|PS>)\s+/;
export const RUN_BOOK_HEADING = /\b(?:build|test|lint)\b/i;
export const RUN_BOOK_BAD_CHARS = /[|;&><$`]/;
// A program a run book line never starts: a shell, a wrapper, a program that deletes or moves.
export const RUN_BOOK_BAD_NAMES: ReadonlySet<string> = new Set(['rm', 'rmdir', 'mv', 'cp', 'dd', 'ln', 'chmod', 'chown', 'kill', 'pkill', 'sudo', 'su', 'sh', 'bash', 'zsh', 'dash', 'fish', 'eval', 'exec', 'source', 'xargs', 'env', 'timeout', 'nohup', 'time', 'command', 'builtin',
    'pwsh', 'powershell', 'cmd', 'gh', 'rsync', 'scp', 'docker', 'kubectl', 'terraform', 'helm', 'aws', 'gcloud', 'az',
    'npx', 'bunx', 'pnpx', 'uv', 'uvx', 'pipx', 'podman', 'nc', 'ncat', 'socat', 'telnet', 'sftp', 'ftp', 'psql', 'mysql', 'redis-cli', 'mongosh', 'truncate', 'shred']);
// A package manager's verb that runs a package it fetches.
export const RUN_BOOK_BAD_VERBS: Readonly<Record<string, readonly string[]>> = { npm: ['exec', 'x'], pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'] };
// An interpreter by its name in any case (the reader keeps `Rscript` as written on a case-keeping disk), with a version or none:
// `python3.12` and `pypy3`, never `phpunit` or `nodemon`.
export const INTERPRETER_NAME = /^(?:python|pythonw|pypy|nodejs|node|tsx|ts-node|deno|bun|ruby|perl|php|php-cgi|osascript|lua|luajit|rscript)[0-9.]*$/i;
// With one of these it runs the text it is handed.
export const EVAL_FLAG = /^-[A-Za-z]*[ceEprC][A-Za-z]*$|^--(?:eval|print|command|execute)(?:=|$)/;
export const EVAL_WORD = /^(?:eval|exec)$/;

// The answer for allow, as code.claude.com/docs/en/hooks gives it under 'PermissionRequest decision control'.
export const ALLOW_LINE = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
export const parkMessage = (act: string): string => `alfred-code permission-park: parked for the user - ${act}. Do the work that does not need it, and list it under Left for you.`;

// The PreToolUse commands the stack's copy route writes into a project's settings, string for string: the hook file in the project's
// hooks folder through the `$CLAUDE_PROJECT_DIR` placeholder, quoted (scripts/install/settings-hooks.mts hookCommand; every
// PreToolUse row of the full selection has no argument). A hand-kept list - the hook never reads the manifest at run time -
// held equal to what the installer's own writer writes by tests/permission-park-wiring.test.mts, so a new hook or a changed
// argument fails there. A dispatcher that runs a subset names its guards after the command (DISPATCHED_GUARDS). The older
// bare spelling and the `${CLAUDE_PROJECT_DIR}` form are not in it.
const STACK_PRETOOL_FILES: readonly string[] = [
    'shell-guards.js', 'file-guards.js', 'guard-secret-value.js', 'guard-data-class.js', 'guard-web-command.js', 'guard-unapproved-dispatch.js',
    'guard-ungated-commit.js', 'guard-stop-contract.js', 'guard-fresh-session-start.js', 'guard-config-protection.js', 'guard-cross-project-write.js',
    'docs-session.js', 'preferences-session.js', 'instrument-tool-usage.js',
];
export const STACK_PRETOOL_COMMANDS: readonly string[] = STACK_PRETOOL_FILES.map((file) => `"$CLAUDE_PROJECT_DIR/.claude/hooks/${file}"`);
// The guards each dispatcher may name, by its command: GUARDS of shell-guards-constants.mts and NAMES of
// file-guards-command.mts, held equal by the same test.
export const DISPATCHED_GUARDS: Readonly<Record<string, readonly string[]>> = {
    '"$CLAUDE_PROJECT_DIR/.claude/hooks/shell-guards.js"': [
        'guard-protected-force-push', 'guard-catastrophic-rm', 'guard-read-whole-file', 'guard-secret-value', 'guard-web-command', 'guard-ungated-commit',
        'guard-fresh-session-start', 'guard-config-protection', 'guard-cross-project-write', 'docs-session', 'preferences-session',
    ],
    '"$CLAUDE_PROJECT_DIR/.claude/hooks/file-guards.js"': [
        'guard-read-whole-file', 'guard-secret-value', 'guard-data-class', 'guard-fresh-session-start', 'guard-config-protection', 'guard-layout-edit',
        'guard-cross-project-write', 'docs-session', 'preferences-session', 'rules-session',
    ],
};
// The keys of a hook object the installer writes (hookEntry), and the keys of an entry around it. `type` and `command` are required, and
// `type` must be 'command'; no `args`, `shell` or other key is on either list.
export const STACK_HOOK_KEYS: readonly string[] = ['type', 'command', 'timeout', 'async', 'onFailure', 'statusMessage'];
export const STACK_ENTRY_KEYS: readonly string[] = ['matcher', 'hooks'];
