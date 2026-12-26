// awareness-source-constants.mts - the named values of what the awareness scripts read: the settings keys, the stamp, the watched folders, the plugin scopes, the slots and the time limits.
import { RULE_REL, SUPERSEDED_RULES } from './awareness-constants.mts';

// The docs root is <data root>/docs (2.8.0, the user's ruling of 2026-10-20); a leftover ALFRED_CODE_DOCS_PATH, which an
// update moves and removes, is still read first, for an install not updated since.
export const DOCS_PATH_KEYS = ['ALFRED_CODE_DOCS_PATH'];
// This script ships inside a skill with no installer module beside it, so it names the stamp itself.
export const STAMPS = ['.claude/alfred-code.stamp'];
// Where a file newer than the doc is drift: the layers the inventory counts, the registrations and the stamp.
export const WATCHED = ['.claude/skills', '.claude/agents', '.claude/rules', '.alfred/stack/rules', '.mcp.json', ...STAMPS];
export const WATCH_DEPTH = 6;
// The rules a capture generates, the ones it superseded included: a rewrite of one is the capture's own, never drift.
export const GENERATED_RULE = /^(alfred|baseline)-project-/;
export const GENERATED_RULES = new Set(['project-code-style.md', RULE_REL.slice(RULE_REL.lastIndexOf('/') + 1), ...SUPERSEDED_RULES.map(([name]) => name)]);
// The install scopes, narrowest first: a plugin at several is decided by its narrowest row here, as enabledPlugins
// precedence decides it (local over project over user).
export const PLUGIN_SCOPES = ['local', 'project', 'user', 'managed'];
export const PLUGIN_LIST_TIMEOUT_MS = 30000;
export const GIT_TIMEOUT_MS = 5000;
// A slot of the reference's rows that no literal replaced.
export const UNRESOLVED_SLOT = /<(data root|docs-path|server)>/g;
