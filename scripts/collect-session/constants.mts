// The collector's named values (scripts/collect-session-command.mts).
export const USAGE = 'usage: node scripts/collect-session.js <transcript.jsonl> --out <session folder> [--project <root>] '
    + '[--data-root <dir>] [--tmp <dir>]... [--text copy|withhold] [--allow-tracked] [--move-tool-usage]';
export const RECEIPT_FILE = 'collected.json';
export const RECEIPT_VERSION = 1;
/** A file is written whole under this ending, then renamed. */
export const PART_SUFFIX = '.tmp';
/** A moved ledger waits under this ending until it is merged into the bundle's own. */
export const INCOMING_SUFFIX = '.incoming';
/** How long after a session's last row a store may still have been written for it. */
export const TAIL_MS = 120000;
/** The docs caps: a file past 1 MB, or one that would take the docs past 20 MB, is named in the receipt and not copied. */
export const DOC_CAP = 1048576;
export const DOCS_TOTAL = 20971520;
/** hook-prelude.mts sweepStale removes a per-session file untouched for 7 days. */
export const SWEEP_MS = 604800000;
export const TOOLS_USAGE = 'tools-usage';
/** The bundle's top-level second copies of the two ledgers, under the names audit.md and the analyzer read. */
export const SECOND_COPIES = [['hook-blocks', 'hook-blocks'], [TOOLS_USAGE, 'tool-usage']];
export const SECOND_COPY = /^(?:hook-blocks|tool-usage)-[^/]*\.jsonl$/;
export const WRITE_TOOLS: ReadonlySet<unknown> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const SEAT_TRANSCRIPT = /^agent-.*\.jsonl$/;
/** The status of a store whose every file was skipped: the first of these that one of them has. */
export const SKIPPED_ORDER = ['denied', 'capped', 'absent'];

/** Never copied by name, any letter case, whatever the store or flag. */
export const NEVER_COPIED = ['.secrets', '.sensitive-data', 'settings.json', 'settings.local.json', '.credentials.json', 'credentials.json',
    'installed_plugins.json', '.env', '.npmrc', '.netrc', '.git-credentials', '.pypirc', 'id_rsa', 'id_ecdsa', 'id_ed25519', 'id_dsa'];
export const NEVER_COPIED_SUFFIXES = ['.env', '.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx'];
export const ENV_FILE_PREFIX = '.env.';
/**
 * An env-style key (capitals, digits, underscores) right before '=', ':' or '": "', bound on the same line to one token of 4 or more characters. The key is
 * matched case-SENSITIVELY: lowercase prose ('key: value') and camelCase JSON keys are left to the credential shapes, since most of them are prose.
 */
export const BINDING = /(?:^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]*)(?:[ \t]*[=:]|"[ \t]*:)[ \t]*["']?([^\s"'`]{4,})/gm;
/**
 * A key ending in password, passwd or secret, in any letter case ('password: hunter2', '"db_password": ...'), bound the same way. 'key' and 'token' are left
 * out: in any letter case they are everyday prose.
 */
export const STRONG_BINDING = /(?:^|[^A-Za-z0-9_])((?:[A-Za-z][A-Za-z0-9_.-]*?)?(?:password|passwd|secret))(?:[ \t]*[=:]|["'][ \t]*:)[ \t]*["']?([^\s"'`]{4,})/im;
/** What `git check-ignore` may print: a bundle of many files is a long list. */
export const GIT_MAX_BYTES = 67108864;
