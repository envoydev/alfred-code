// typed-constants.mts - the named values of the typed walk (typed.mts): the commands it holds, the calls it reads and the words of uninstall's own ask.
/** A typed setup command that writes, and its name; the words after it follow. */
export const CONSENT_WALKS = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?(?:<command-name>)?\/alfred-code:(init|configure|update|validate|uninstall)(?![\w:-])(?:<\/command-name>)?/;
/** What ends a typed walk: `/clear`, and a setup command of this plugin - the five above open a walk of their own, so `status` is the one left. Any other slash command is passed over. */
export const WALK_END = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?(?:<command-name>)?\/(?:clear|alfred-code:status)(?![\w:-])/;
/** The script's name in a command, with its closing quote; what follows it are the call's words. */
export const SELECTION_SCRIPT = /typed-selection\.js(?:\\?["'])?(?=[\s;|&)<>]|$)/g;
export const NODE_BEFORE = /\bnode\b[^;|&\n]*$/;
/** What starts the next command of a line. */
export const SEPARATOR = /[;|&()\n`]/;
export const ASSIGNMENT = /^[A-Za-z_]\w*=/;
export const NODE_WORD = /(?:^|\/)node$/;
/** A script named by its own written name: group 1 is the name, which holds no variable. */
export const OTHER_SCRIPT = /(?:^|\/)([A-Za-z0-9_-]+)\.[cm]?[jt]s$/;
/** A word the shell hands on as it stands: plain characters, or one quoted string with nothing to expand. */
export const LITERAL_WORD = /^(?:[A-Za-z0-9_@%+=:,./-]+|"[^"$`\\]*"|'[^']*')$/;
/** One double-quoted string: it may hold a variable, and stays one word. */
export const ONE_QUOTED = /^"(?:[^"\\]|\\[\s\S])*"$/;
/** The flags whose value the gate reads; the first four it also looks for outside a call. */
export const READ_FLAGS: ReadonlySet<string> = new Set(['--words', '--for', '--agreed', '--refused', '--asked', '--typed']);
export const CHECKED_FLAGS: ReadonlySet<string> = new Set(['--words', '--for', '--agreed', '--refused']);
/** The flags that name a file or a list: their value is not read, so one quoted variable stands. */
export const PATH_FLAGS: ReadonlySet<string> = new Set(['--installed', '--inherited', '--accepted', '--selection', '--out', '--recs', '--stacks', '--found', '--graph']);
/** What a call of the line carries, and the reader of one answer (`typed-selection.js answer`) does not. */
export const WORDS_FLAG = '--words';
export const FOR_FLAG = '--for';
export const ACCEPTED_FLAG = '--accepted';
export const SELECTION_FLAG = '--selection';
export const APPLY_PLAN_RE = /apply-plan\.js["']?\s+plan\b/;
export const APPLY_FINAL_RE = /apply-plan\.js["']?\s+final\b/;
/** The one confirmation of a typed uninstall (setup-plugin/commands/uninstall.md) and the option that agrees. */
export const REMOVE_ASK = /^\s*Remove \d+ items? from this project\? /;
export const REMOVE_PICK = /^Remove these\b/;
/** Past this many rows a question holds their number, not their names: typed-change.md and uninstall.md say the same. */
export const NAMES_LIMIT = 12;
/** The number a question gives for its rows. */
export const ASKED_COUNT_RE = /^\s*(?:Remove (\d+) items?|Dropping .+? takes (\d+) more)\b/;
export const NO_VALVE = 'This hold does not give up. Only the user lifts it: an answer to the question, or `guard-layer-table` in ALFRED_CODE_HOOKS_OFF.';
/** On a typed `uninstall` line: a command that names the installer and holds the word, however the call is written. */
export const NAMES_INSTALLER = /alfred-code\.js\b/;
export const UNINSTALL_WORD = /(?<![\w./:-])uninstall(?![\w./-])/;

/** The installer's removal of named items: on a typed line, a command that names the installer and holds it writes, however the call is written. */
export const DROP_WORD = /--drop\b/;
/** Each `--drop` of a command with the word behind it, its quotes included; empty where none follows. */
export const DROP_VALUE_RE = /--drop(?![\w-])(?:=|[^\S\n])*((?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'\\;|&<>()])*)/g;
/** One word of the shell, its quoted and escaped pieces joined: a flag spelled in pieces is read as the shell hands it on. */
export const SHELL_WORD_RE = /(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'\\;|&<>()])+/g;
/** A plugin the plan keeps switched off: the installer call passes it as a `--drop` of its own. */
export const KEEP_PARKED_RE = /^keep-parked (.+?)\s*$/gm;
/** The agreeing label with the number of rows it covers. */
export const REMOVE_COUNT_RE = /^Remove these (\d+)\b/;
/** Where the installer is named with no folder of its own, as from `cd .../scripts/install`; group 1 is what stands before. */
export const BARE_INSTALLER = /(^|[\s"'])(?:\.[\\/])?(?=alfred-code\.js)/g;
/** The second command a typed uninstall sometimes joins to the installer call. */
export const PLUGIN_UNINSTALL = /\bclaude\s+plugin\s+uninstall\b/g;
/** Past the read tail the typed row is looked for further back: this far at most, for this long at most. */
export const BACK_SCAN_BYTES = 256 * 1024 * 1024;
export const BACK_SCAN_MS = 2000;
export const BACK_CHUNK_BYTES = 4 * 1024 * 1024;
/** A walk whose rows since the typed one are more than this is not read: its steps count as never run, which holds every writing step. */
export const BACK_ROWS_MB = 32;
/** A line with neither of these is no typed row and no end of a walk. */
export const MARK_NEEDLES = ['alfred-code:', '/clear'] as const;
