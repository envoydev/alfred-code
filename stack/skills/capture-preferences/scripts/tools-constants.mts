// tools-constants.mts - the named values of tools-command.mts: the doc name and its caps, the field and name patterns and the timeouts.
import type { Skipped } from './tools-types.mts';

export const TOOLS_DOC = 'TOOLS-PREFERENCES.md';
// The doc's cap. The main session gets every entry at every start, and each rank's Load clause spells its tools in full,
// so the line itself has a cap too: with the personal push beside it, one hook output stays well under Claude Code's.
export const TOOLS_CAP = 3000;
export const TOOLS_LINE_CAP = 4000;
// The account file (`.claude.json`) is the CLI's own and can run to megabytes, and the hook runs at every start: one over this size is not read.
export const ACCOUNT_FILE_MAX_BYTES = 4 * 1024 * 1024;
export const ACCOUNT_FILE_SKIPPED: Skipped = { label: 'account file', why: `over ${ACCOUNT_FILE_MAX_BYTES / (1024 * 1024)} MB, not read` };
// A launch word naming a package by its git source: `git+<scheme>://<host>/<path>`, the path with an optional `.git`, `@<ref>` (a ref may hold `/`) and `#<fragment>`.
export const GIT_SOURCE = /^git\+[a-z][a-z0-9+.-]*:\/\/[^/\s]*\/(.+?)(?:\.git)?(?:@[^@\s#]*)?(?:#.*)?$/i;
export const TOOLS_FIELD = /^- (Job|Order|Purpose|Held|Deny|Why):\s*(.*?)\s*$/;
export const TYPE = /^(?:own:[a-z0-9][\w-]*|[A-Za-z][\w-]*)$/;
export const TOOL = /^[\w.-]+$/;
export const PLUGIN_LIST_TIMEOUT_MS = 45000;
// The install scopes, narrowest first: a plugin installed at several is decided by its narrowest row.
export const PLUGIN_SCOPES = ['local', 'project', 'user', 'managed'];
// Why an LSP rank is skipped: no enabled plugin's language server, on PATH, maps a file type the project holds (lsp-coverage.mts).
export const NO_LSP = 'no language server covers this project';
// The doc problems the start line spells out; the rest are counted.
export const PROBLEM_LINES = 3;
export const SUGGEST_LINE = 'The user can rank their own with /capture-preferences tools.';
// The release that retired the memory server: an install older than it can hold that server's own switch-off.
export const MEMORY_SERVER_RETIRED_IN = '2.10.1';
// What a committed docs memory is read for: an absolute local path, a store value this long or longer, and the rows named.
export const LOCAL_PATH = /(?:^|[\s(`'"=:])(?:\/(?:Users|home)\/[^\s/`'")]+|[A-Za-z]:\\Users\\[^\s\\`'")]+)/;
export const SECRET_MIN = 8;
export const LEAK_ROWS = 10;
