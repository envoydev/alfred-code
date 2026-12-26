// The named values of the AGENTS.md check (scripts/agents-md-check/).
export const EXIT = { clean: 0, findings: 1, usage: 2 } as const;
export const FLAG = { root: '--root', file: '--file', template: '--template', list: '--list', outline: '--outline' } as const;
export const REPORT = 'agents-md-check';
export const NOTHING_TO_CHECK = `${REPORT}: no AGENTS.md or CLAUDE.md in this project`;
export const KEEP_HINT = `${REPORT}: a line that names a path on purpose takes <!-- agents-md-check: keep --> and is not checked again`;
export const USAGE = 'usage: node agents-md-check.js [--root <dir>] [--file <path> ...] [--template <file>] | --list [--root <dir>] | --outline [--root <dir>] [--file <path> ...]';

// What each row kind says where the row gives no reason of its own.
export const WHY = {
    path: 'does not exist',
    command: 'not on PATH',
    placeholder: "the template's placeholder was never filled",
    todo: 'a TODO left in the live text',
    template: "still the template's own authoring text - replace it with this project's",
    'stack-rules': "the stack's rules list - every rule loads itself, so this section only repeats them; remove it",
    shadowed: 'is not loaded while this file sits on its path',
} as const;
export const NEVER_FILLED = 'never filled: no section of the project\'s own';

// The seeded file is AGENTS.md; a project that already keeps a CLAUDE.md keeps it checked all the same.
export const INSTRUCTION_FILES: readonly string[] = ['AGENTS.md', 'CLAUDE.md'];
export const AGENTS_FILE = 'AGENTS.md';
export const CLAUDE_DIR = '.claude';
export const USER_MEMORY_FILE = 'CLAUDE.md';
// The files that make Claude Code read the CLAUDE.md files instead of an AGENTS.md on their path
// (code.claude.com/docs/en/memory, 'When Claude Code reads AGENTS.md'), as path segments.
export const SHADOWING: readonly (readonly string[])[] = [['CLAUDE.md'], [CLAUDE_DIR, 'CLAUDE.md'], ['CLAUDE.local.md']];

// Folders that hold someone else's files or a build's output - never an AGENTS.md or CLAUDE.md of the project's own. The
// data root's default (`.alfred`: the stack's docs and its servers' data) and the 2.0.0 server folders too.
export const SKIP_DIRS = new Set(['.git', 'node_modules', 'bin', 'obj', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.serena', '.playwright', '.memory-mcp', '.alfred', '.alfred-memory']);

export const PACKAGE_FILE = 'package.json';
export const TOOL_MANIFEST = 'dotnet-tools.json';
export const LINKED_BINS: readonly string[] = ['node_modules', '.bin'];
export const WINDOWS_SHIM = /\.(cmd|ps1)$/i;
export const GIT_OUTPUT_MAX = 256 * 1024 * 1024;
export const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

// The template's fill-in block, which the installer leaves in a file it seeded, and the import it writes under the H1.
export const FILL_IN = '<!-- Fill-in block - delete once done.';
export const SEED_IMPORT = '@../AGENTS.md';
export const PLACEHOLDER_TITLE = /^#\s+__PROJECT_NAME__\s*$/m;

export const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
export const FENCE_LINE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/;
export const COMMENT = /<!--([\s\S]*?)-->/g;
export const CODE_SPAN = /`([^`\n]+)`/g;
export const IMPORT_REF = /(^|\s)@([^\s`]+)/g;
export const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
export const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
export const TRAILING_STOPS = /[.,;:)]+$/;
export const LINE_CONTINUED = /\\\s*$/;
export const PLACEHOLDER = /__[A-Z][A-Z0-9_]*__/g;
export const TODO_MARK = /\bTODO\b/g;
// A line the user kept on purpose carries this marker in a comment, and no row is raised on it again.
export const KEEP_MARKER = /<!--\s*agents-md-check:\s*keep\s*-->/;

// The extensions a code span must end in to count as a FILE name without a '/' in it. Lowercase only:
// `System.Text.Json` is a namespace, `appsettings.json` is a file.
export const FILE_EXT = /\.(md|mdc|json|jsonc|ya?ml|toml|xml|ini|cfg|conf|config|lock|txt|csv|cs|csx|csproj|fsproj|vbproj|sln|slnx|props|targets|ruleset|ts|tsx|js|jsx|mjs|cjs|mts|cts|html?|css|scss|sass|less|vue|svelte|py|rb|go|rs|java|kt|kts|gradle|swift|sh|bash|zsh|ps1|psm1|bat|cmd|sql|proto|graphql|dockerfile|tf|bicep|http|resx|xaml|axaml|razor|cshtml|plist|pem)$/;
// A member access that looks like a file name: `this.props`, `console.log`, `process.env`.
export const RECEIVER = /^(this|self|window|document|process|console|module|exports|globalThis|req|res|ctx|app|props|state)\./;
export const DOCS_PLACEHOLDER = '<docs-path>/';
export const LINE_SUFFIX = /:\d+(:\d+)?$/;
export const NOT_A_PATH = /[*?{}<>$%()[\]=|,;"'`!&^~#]/;
export const RELATIVE_PATH = /^\.{1,2}\//;
export const DOT_EXTENSION = /^\.[a-z0-9]+$/;
export const DOTFILE = /^\.[a-z0-9][a-z0-9._-]*$/;
// A one-dot word that names a kind of copy or a reserved domain (`.template`, `.example`, `.invalid`),
// never a dotfile of its own.
export const SUFFIX_WORDS = new Set(['template', 'tmpl', 'example', 'sample', 'dist', 'default', 'local', 'orig', 'bak', 'invalid', 'test', 'localhost']);

// Code spans joined only by list separators - `a`, `b` or `c` - are one list.
export const LIST_SEP = /^\s*(?:[,/]\s*)?(?:(?:or|and)\s+)?$/i;
// A line that places what it names in the parent directory ('exists at the parent directory', 'one level up').
export const PARENT_DIR = /\bparent\s+(?:directory|folder|dir)\b|\b(?:one|a)\s+(?:level|folder|directory)\s+(?:up|above)\b/i;
// A clause that denies what it names - 'No `x`', 'there is no `x`', 'NOT used here: `x`' - claims nothing exists. A clause
// ends at a sentence stop, a ` - ` aside or a table cell.
export const NEGATION = /\b(no|not|never|none|nor|without)\b|n't\b/i;
export const CLAUSE_END = /[.;!?](?=\s|$)|\s-\s|\|/g;
// An absence word denies only the path that is its SUBJECT - '`x` is absent', '`x` and `y` are missing from this
// checkout', 'the `x` folder is absent' - read from the text right after the path's span. Never a path it governs
// as an object ('the tests missing from `x`', '`x` when the var is absent'), nor 'is missing nothing'.
// The code spans are blanked to spaces, so a list's other paths are whitespace between its separators. The separators are one
// alternation of single steps: a nested repeat here took minutes on a line that lists eight paths.
export const SUBJECT_ABSENT = /^(?:[\s,]|\band\b|\bor\b)*(?:(?:folder|directory|dir|file|path)s?\s+|(?:folders|directories)\s+)?(?:is|are)\s+(?:absent|missing)\b(?!\s+nothing\b)/i;

export const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'fish', 'console', 'terminal', 'powershell', 'pwsh', 'ps1', 'ps', 'cmd', 'bat', 'batch']);
export const PROMPT_ONLY_LANGS = new Set(['console', 'terminal']);
export const PROMPT = /^\s*(\$|>|PS [^>]*>)\s+/;
export const SHELL_COMMENT_LINE = /^\s*(#|::|REM\b)/i;
export const TRAILING_COMMENT = /(^|\s)#.*$/;
// `<<` opens a heredoc; the `<<<` of a here-string opens none.
export const HEREDOC = /(?<!<)<<(?!<)-?\s*['"]?(\w+)['"]?/;
export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
export const COMMAND_PREFIXES = new Set(['sudo', 'env']);
// A heading whose section holds commands; its inline code spans of two words or more are read as ones.
export const COMMAND_HEADING = /\b(commands?|setup|build(ing)?|run(ning)?|scripts?)\b/i;
// Shell and cmd.exe builtins and keywords - part of the shell, never a program on PATH.
export const BUILTINS = new Set(['cd', 'export', 'set', 'unset', 'source', '.', 'echo', 'printf', 'exit', 'return', 'if', 'then', 'else',
    'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', 'alias', 'unalias', 'eval', 'exec', 'read',
    'pushd', 'popd', 'true', 'false', 'test', '[', '[[', 'local', 'shift', 'trap', 'wait', 'time', 'type', 'command', 'builtin',
    'ulimit', 'umask', 'cls', 'rem', 'call', 'start', 'setlocal', 'endlocal', 'copy', 'del', 'dir', 'md', 'rd', 'ren', 'move']);
export const PROGRAM = /^(?:\.{1,2}\/|\/)?[A-Za-z0-9_][A-Za-z0-9._+/-]*$/;
export const PROGRAM_PATH = /^(\.{1,2}\/|\/)/;
export const CMDLET = /^[A-Z][a-z]+-[A-Z][A-Za-z]+$/;
// Where a shell starts a new command: `&&`, `||`, `;` and a whitespace-delimited `|` - never the `&` of a
// redirect (`2>&1`) or a `|` inside an argument (`gulp build:local|develop`).
export const COMMAND_SPLIT = /&&|\|\||;|(?<=\s)\|(?=\s|$)/;

// The rules a capture writes, the names older installs still hold included; every other `alfred-*` stem is the shipped
// baseline's. agents-md-check.test.mts holds this to the rules the capture skills write.
export const GENERATED_STEM = '(?:alfred-(?:architecture|awareness|related-context|agent-awareness)|(?:alfred-)?project-[a-z0-9-]+)';
export const GENERATED_RULE_REF = new RegExp(`(?:^|[\\s\`/])${GENERATED_STEM}\\.md\\b`);
export const RULES_HEADING = /^Rules\b/i;
export const STACK_RULE_REF = /(?:\.claude|\.alfred\/stack)\/rules\/(?:alfred|baseline)-|`(?:\.claude\/rules\/)?alfred-\*/;

// Eight words in a row shared with the template's comments are no accident.
export const SHINGLE = 8;
export const SHOWN_CHARS = 80;
export const LIST_OR_HEADING_MARK = /^\s*(\d+\.|[-*]|#{1,6})\s+/gm;
export const WORD_END_STOPS = /[.,;:!?]+$/;

export const OUTLINE_BLOCK = /Authoring outline/;
export const OUTLINE_ROW = /^\s*(\d+)\.\s+(.+?)\s+-\s/gm;
export const INTRO_SECTION = 1;
export const INTRO_WORDS: readonly string[] = ['overview', 'about', 'purpose', 'introduction'];
export const OUTLINE_STOP = new Set(['what', 'this', 'project', 'is', 'key', 'by', 'the', 'and', 'a', 'of', 'code', 'approach', 'cross', 'cutting']);
export const OUTLINE_ALIASES: Readonly<Record<string, readonly string[]>> = {
    stack: ['tech', 'technology', 'dependency', 'dependencies'], setup: ['prerequisite', 'requirement', 'install', 'installation', 'environment', 'env', 'getting'],
    commands: ['build', 'run', 'script', 'usage'], files: ['entry', 'entrypoint'], architecture: ['layer', 'module', 'structure', 'design'],
    patterns: ['idiom'], operational: ['gotcha', 'pitfall', 'caveat', 'runtime'], secrets: ['credential', 'configuration'],
    conventions: ['style'], testing: ['test'], artifact: ['skill'],
};
export const WORD_SPLIT = /[^A-Za-z]+/;
// A shorter shared prefix lies: `run` is no `runtime`.
export const STEM_PREFIX_MIN = 4;
