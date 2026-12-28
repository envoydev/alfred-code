// THE OLD-NAME HOLD (B4): the named values of the scan that holds the `.sensitive-data` -> `.secrets` rename while a
// file the user owns still names the old store.

export const MAX_SCAN_FILES = 20000;
export const MAX_FILE_BYTES = 1024 * 1024;
// The whole scan reads at most this many bytes of text; past it the scan stops and the rename waits, as at the file cap.
export const MAX_SCAN_BYTES = 256 * 1024 * 1024;
// A file is binary when a NUL byte sits in its first bytes (git's own test), so only this much is read to tell.
export const NUL_PROBE_BYTES = 8192;
export const NUL = '\u0000';
// git's list of tracked files: the most text it may print and the longest it may run. Past either git is stopped, and the
// spawn reports one of STOPPED_CODES.
export const MAX_LIST_BYTES = 64 * 1024 * 1024;
export const LIST_TIMEOUT_MS = 20000;
export const STOPPED_CODES: readonly string[] = ['ENOBUFS', 'ETIMEDOUT'];

export const OLD_STORE_NAME = '.sensitive-data';
export const NEW_STORE_NAME = '.secrets';

// The old name as a whole name: not inside a longer one (`x.sensitive-data`, `.sensitive-data.bak`, `.sensitive-data-old`).
export const OLD_NAME_PATTERN = /(?<![\w.-])\.sensitive-data(?![\w-]|\.\w)/;

// The lines AGENTS.template.md carried in released versions, seeded verbatim into a project's AGENTS.md: the stack's text,
// not a reference. Each is compared to a trimmed line. First: 54b8ca43..before 1bc2b8d0; second: 1bc2b8d0..before 4fe8d23a;
// third: 4fe8d23a up to the reword that dropped the old name.
export const OLD_TEMPLATE_LINES = Object.freeze([
    'cert / .sensitive-data blocks.',
    'cert / .secrets / .sensitive-data blocks.',
    "cert / .secrets / .sensitive-data blocks, in each machine's .claude/settings.local.json.",
]);

// Always scanned, tracked or not: the files a tool reads a path from.
export const EXTRA_FILES = Object.freeze(['.mcp.json']);
export const SETTINGS_DIR = '.claude';
export const SETTINGS_FILE_PATTERN = /^settings[^/]*\.json$/;

// What the report says the scan covers.
export const SCAN_COVERS = 'tracked text files under 1 MB, .mcp.json and .claude/settings*.json';

// What the installer itself writes and replaces on each update under `.claude/`: the copies its own lists name (installed.mts),
// its stamp and `.gitignore`, and the `alfred-` prefix every rule the stack names or generates carries. The run books
// `repointRunBooks` edits are passed in by the effects layer, from the data root's own list.
export const STACK_OWN_FILES = Object.freeze(['alfred-code.stamp', '.gitignore']);
export const STACK_RULE_PREFIX = 'alfred-';
// The deny row the installer writes into a settings file (SECRET_DENY): the user's own row names a path.
export const INSTALLER_DENY_ROW = /"Read\(\.sensitive-data\)"/g;
