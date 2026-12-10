// tools-constants.mts - the named values of tools-command.mts: the doc name and its caps, the field and name patterns and the timeouts.
import path from 'node:path';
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
export const ADAPTERS = path.join(import.meta.dirname, 'tool-adapters.json');
export const PREFS_DIR = 'preferences';
export const TYPE = /^(?:own:[a-z0-9][\w-]*|[A-Za-z][\w-]*)$/;
export const TOOL = /^[\w.-]+$/;
// One server's listing; the capture runs them in parallel, so a capture takes about this long whatever it finds.
export const LIST_TIMEOUT_MS = 30000;
export const PLUGIN_LIST_TIMEOUT_MS = 45000;
