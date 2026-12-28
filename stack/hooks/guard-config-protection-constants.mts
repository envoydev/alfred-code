// guard-config-protection-constants.mts - the names, the verb sets, the limits and the patterns guard-config-protection-command.mts and its parts key on.
// A name the layout engine or the prelude supplies is no constant: it is worked out at load in guard-config-protection-switches.mts.

// A filesystem server the user registers (audit 2026-11-03 SYS-02; HK-26 gave the secret guard its read route): the
// reference server's schemas (@modelcontextprotocol/server-filesystem, src/filesystem/server.ts in
// github.com/modelcontextprotocol/servers, read 2026-11-03) - `write_file` { path, content } is judged as a Write,
// `edit_file` { path, edits: [{ oldText, newText }], dryRun } as an edit (each first exact match replaced, lib.ts
// applyFileEdits; a dry run writes nothing, and an oldText the file does not hold falls back to the fragments, the file
// tool's rule), `move_file` { source, destination } by what it removes and what it lands, `append_file` { path, content }
// on the file's current text plus `content` (the whole text it leaves, never `content` alone), and `copy_file` { source,
// destination } by what it lands (a copy removes nothing, so a source that is a settings file is no removal). Matched by
// the tool's name under any registration; a relative path is read at the project root and a leading `~` expanded, as the
// server does (lib.ts validatePath). A field that is no string names no file.
export const FS_WRITE_TOOL = /^mcp__.+__(?:write_file|edit_file|move_file|append_file|copy_file)$/;

// The names of the files settingsAt watches (judgeSwitch reads them too).
export const WATCHED_NAMES = { settings: 'settings.json', local: 'settings.local.json', managed: 'managed-settings.json', dropIns: 'managed-settings.d' } as const;
export const CLAUDE_DIR = '.claude';
// The key as envOf spells every stack setting: the prefix, then the suffix.
export const HOOKS_OFF_SUFFIX = 'HOOKS_OFF';
export const HOOKS_OFF_KEY = `ALFRED_CODE_${HOOKS_OFF_SUFFIX}`;

export const CORE_PLUGIN = 'alfred-code';
// The verbs of `claude plugin <verb>` that switch a plugin off (pluginCliOff, in -landed.mts, reads them).
// `rm` is the alias that is a shell command too, so SWITCH_NAMES (-switches.mts) reads it apart.
export const PLUGIN_RM_VERB = 'rm';
export const PLUGIN_OFF_VERBS = new Set(['disable', 'uninstall', 'remove', PLUGIN_RM_VERB]);
export const DISABLE_ALL_KEY = 'disableAllHooks';
export const ENABLED_PLUGINS_KEY = 'enabledPlugins';
// The core's key named `false`, by text: `"alfred-code@envoydev": false`, `["alfred-code@envoydev"] = false`, PowerShell's `$false`.
export const CORE_FALSE_RE = new RegExp(`(?<![\\w-])${CORE_PLUGIN}(?:@[\\w.-]+)?["'\\]\\s]*[:=]\\s*["'$]?false\\b`, 'i');
export const AUTO_RUN_DENY = 'auto-run is turned on by typing /alfred-code:mode:auto-run on, never by a write';
export const PRESENCE_DENY = 'it says who answers under auto-run, and only the user sets it, by typing auto-run on present or auto-run on away';

export const COPY_FAMILY = new Set(['cp', 'mv', 'ln', 'install', 'rsync']);
export const EXTRACTS = new Set(['tar', 'bsdtar', 'gtar', 'unzip']);
// PowerShell's fetch cmdlets write -OutFile as `curl -o` does, and Expand-Archive lands a zip's entries as `unzip` does
// (hooks audit 2026-11-29 B14-RG1, replayed by the set planner: each passed while its Bash twin was judged).
export const DOWNLOADS = new Set(['curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm']);
export const PS_EXPANDS = new Set(['expand-archive']);
export const EXPAND_ARCHIVE_PARAMS = new Set(['path', 'literalpath', 'pspath', 'lp']);
export const EXPAND_VALUE_PARAMS = new Set(['destinationpath']);
// robocopy: the two switches that delete what the source lacks, the one that only lists, and the shells whose own command
// text follows a switch. A folder spelled as the shell's own variable is the folder it stands in.
// A switch is spelled `/x`, and `//x` in Git Bash, which would turn a single slash into a path.
export const ROBOCOPY_REMOVES = /^\/\/?(?:mir|purge)$/i;
export const ROBOCOPY_LISTS = /^\/\/?l$/i;
export const ROBOCOPY_SWITCH = /^\/\/?[a-z0-9]+(?::.*)?$/i;
export const COMMAND_SWITCH: Record<string, RegExp> = { cmd: /^\/\/?[ck]$/i, powershell: /^-(?:c|command)$/i, pwsh: /^-(?:c|command)$/i };
// The current folder at the head of a longer path.
export const HERE_HEAD = /^(?:\$PWD|\$\{PWD\}|%CD%)(?=$|[\\/])/i;
export const HERE_WORD = /^(?:\$PWD|\$\{PWD\}|%CD%)$/i;
// The names a `find` pattern may spell that are protected files themselves, each with where it stands in a project.
export const FIND_HOMES: ReadonlyMap<string, string> = new Map([
  [WATCHED_NAMES.settings, `${CLAUDE_DIR}/${WATCHED_NAMES.settings}`], [WATCHED_NAMES.local, `${CLAUDE_DIR}/${WATCHED_NAMES.local}`],
  ['.mcp.json', '.mcp.json'], ['variables.json', '.alfred/variables.json'], [CLAUDE_DIR, CLAUDE_DIR],
]);
export const STORE_DIR = '.alfred';
// The words of a `find`: the actions that run a command, the two commands that take a file away, the tests on a name or a
// path, and where its start folders end.
export const FIND_EXEC = /^-(?:exec|execdir|ok|okdir)$/;
export const MOVE_COMMAND = /(?:^|\/)mv$/;
export const REMOVE_COMMAND = /(?:^|\/)rm$/;
export const FIND_NAME = /^-i?name$/;
export const FIND_PATH = /^-i?(?:path|wholename)$/;
export const FIND_NOT = /^(?:!|-not)$/;
export const FIND_OPTION = /^-[HLP]$/;
export const FIND_OR = /^(?:-o|-or)$/;
// A start folder's trailing slashes, taken from the first of the run: from each one in turn is slow on a long run.
export const TRAILING_SLASHES = /(?<=[^/])\/+$/;
export const FIND_EXPRESSION = /^(?:-(?![HLP]$)|!|\()/;

// What the archive readers and the source readers take at most; past a limit the content counts as unread.
export const ARCHIVE_MAX = 32 * 1024 * 1024;
export const ARCHIVE_ENTRIES_MAX = 100000;
export const GLOB_SOURCES_MAX = 256;
export const DROP_INS_MAX = 64;
export const CARRIED_FILES_MAX = 16;
export const CARRIED_FILE_MAX = 1024 * 1024;

export const CLAUDE_BIN = /^claude(?:\.exe|\.cmd)?$/i;
export const PLUGIN_ON_VERBS = new Set(['install', 'i', 'enable']);
// A part of a command line that changes the folder, in bash (`A=1 cd`, `\cd`) and in PowerShell (`cd..`): a plugin
// act after it reads another project's settings.
export const FOLDER_CHANGE = /^[\s({&!]*(?:(?:if|then|else|do|while|until|builtin|command)\s+|\w+=\S*\s+)*\\?(?:cd|chdir|sl|set-location|pushd|push-location|popd|pop-location)(?=$|[\s)}\\/]|\.\.)/i;
// Claude Code's precedence, the highest scope first.
export const PLUGIN_SCOPE_ORDER: readonly string[] = Object.freeze(['local', 'project', 'user']);

export const SCRIPT_DEPTH = 3; // the depth the reader reads nested scripts to
// The git subcommands that can lay no other content at a file (laysNothing in the command file).
export const LAYS_NOTHING = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'add', 'commit', 'push', 'fetch', 'rm']);
// A path of the rule store: a rule file, the rules or stack folder itself, the workspace file and the data-class guard's list.
export const STORE_RE = /[\\/]\.alfred[\\/](?:stack(?:[\\/]rules(?:[\\/][^\\/]+)?)?|workspace\.json|\.sensitive-paths)$/i;
