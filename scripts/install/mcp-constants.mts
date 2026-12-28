// The named values of the retired MCP servers' reading (install/mcp.mts, install/mcp-account.mts).
import type { Matcher } from './mcp-types.mts';

// Where an anchored row starts its server: the words the anchor code takes before the command.
export const ANCHORS = ['checkout', 'project'];

// The two files the claude CLI leaves beside the account file, by the kind of each.
export const ACCOUNT_BACKUP = { corrupted: /^\.claude\.json\.corrupted\.(\d+)$/, good: /^\.claude\.json\.backup\.(\d+)$/ };

// The shape of a token that is a whole word, where 'one word that is no flag' does not say enough.
export const TOKEN_WORDS: Record<string, Matcher> = {
    UV_EXCLUDE_FLAG: { optional: true, re: /^--exclude-newer$/ },
    UV_EXCLUDE_NEWER: { optional: true, re: /^\d{4}-\d{2}-\d{2}\S*$/ },
    SERENA_PROJECT_FLAG: { optional: false, re: /^--project(-from-cwd)?$/ },
    SERENA_PROJECT_DIR: { optional: true, re: /^\.$/ },
};

// An env key a later release ADDED to a template: a registration an earlier release wrote lacks it and is still the
// stack's, while one that carries it must carry the template's value. Audit 2026-10-14: serena's usage ping off (PL1),
// mobile-control's npm cut-off (PL4).
export const ADDED_ENV_KEYS = new Set(['SERENA_USAGE_REPORTING', 'npm_config_before']);
// The same for the argument words a later release ADDED: absent from an earlier release's registration, still the stack's.
// Audit 2026-10-14 PL10: serena 2.0.0's interface pinned to tools.
export const ADDED_ARG_WORDS = [['--agent-interface', 'tools']];

// A placeholder of a shipped template.
export const TOKEN_RE = /@[A-Z][A-Z0-9_]*@/g;

// `browser` sits in the manifest's retired.mcps for the readers that lift approvals and denies, but it was the walk's
// selection token for the browser engines - each registered as `<engine>-control` - never a registration name, and it has
// no retirement row to close it: the retire step never walks it, so a user's own server under it is never pruned or named.
export const SELECTION_TOKENS = ['browser'];

// The launcher flags that take the next word as their value, so that word names no package.
export const VALUED_FLAGS = ['--python', '--with', '--from', '--package', '-p', '--index-url', '--extra-index-url', '--exclude-newer'];
