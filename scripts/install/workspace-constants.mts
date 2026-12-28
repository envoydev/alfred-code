// The named values of the workspace layer.
import path from 'node:path';

// ------------------------------------------------------------------ the record
// The first release that reads workspace.json - the version bump that ships it sets this (review I3, 2026-11-10).
export const JSON_SINCE = '3.10.0';
export const PLURAL_SINCE = '3.11.0';   // the first release that reads the plural ignore keys (workspace-file.mts PLURAL)

// ------------------------------------------------------------------ the role
// What an answer to the role ask, a join and a leave end on.
export const ROLE_CODE = Object.freeze({ failed: 1, usage: 2, locked: 3 });
// Why the folder above takes no child here, as a sentence.
export const WHY: Record<'same-repo' | 'not-a-checkout' | 'ignored', (rel: string) => string> = {
    'same-repo': (rel) => `${rel} is the same git repository - this folder is part of it, not a project of its own`,
    'not-a-checkout': (rel) => `this folder is no git checkout of its own, so it keeps no install record apart from ${rel}`,
    ignored: (rel) => `${rel} ignores this folder - nothing of that workspace reaches it; taking this folder out of ignoredChildren in its workspace.json lifts it`,
};

// ------------------------------------------------------------------ the walks below a project
// The folders no walk goes into.
export const RESCAN_SKIP = new Set(['.git', 'node_modules', '.claude']);
// The stop-contract hook of the copy route, beside no current stamp the sign of an earlier release (legacyInstall).
export const CURRENT_STOP_HOOK = path.join('.claude', 'hooks', 'guard-stop-contract.js');
// How deep a walk looks for an installed folder, and how deep a chain of members goes: a member past it is not read.
export const WALK_DEPTH = 5;
export const CHAIN_DEPTH = 8;

// ------------------------------------------------------------------ what a child inherits
// How long the parent's own read-back may run.
export const PARENT_PLAN_TIMEOUT_MS = 120000;
// A plan's list -> the category word of its lines; its plugins are objects and are read apart.
export const PLAN_KEYS = Object.freeze({ skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', mcps: 'mcp' });
// Probed 2026-10-27 on Claude Code 2.1.311 with no model call: `claude mcp list` in a child under an ancestor's .mcp.json
// server never approved there lists it 'Pending approval', so sharing through the root's .mcp.json is approved once in
// each folder.
export const APPROVE_ONCE = true;

// ------------------------------------------------------------------ the excludes
// D16: an ignored project shuts out the whole instruction surface of each folder of the range - the six names whether
// the file exists or not, the rules entry a folder (its trailing separator).
export const WIDE = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md', '.claude/AGENTS.md', '.claude/rules/'];
// The characters a `claudeMdExcludes` glob reads as its own.
export const GLOB_META = new Set(['*', '?', '[', '{', '}', '(', ')']);

// ------------------------------------------------------------------ the account instruction key
export const INSTRUCTION_KEY = 'pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles';
export const INSTRUCTION_IDS: [string, string] = ['cc-plugin-agents-md@builtin', 'agents-md@builtin'];   // the second is the id before 2.1.285, read only
export const INSTRUCTION_VALUE = 'claude-md-and-agents-md';

// ------------------------------------------------------------------ the mode file
export const FOREIGN_FILE = 'the mode file is another checkout\'s';

// ------------------------------------------------------------------ the exclude check's probe
// The process gets these names from the caller's env and nothing else (the probes' method,
// docs/workspace-layering-evidence.md); CLAUDE_CONFIG_DIR, HOME and USERPROFILE are the throwaway ones.
export const PROBE_ENV = ['PATH', 'TMPDIR', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA'];
export const AUTH_KEYS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport'];
export const AUTH_ENV = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_(OAUTH_TOKEN|USE_BEDROCK|USE_VERTEX|USE_FOUNDRY)|AWS_\w+|GOOGLE_APPLICATION_CREDENTIALS)$/;
// The debug-log strings the probes recorded verbatim (Claude Code 2.1.309 / 2.1.310).
export const NO_CREDENTIALS = 'Skipped: no usable OAuth, WIF, or API key';
// The default mode names what it loaded as one ', '-separated list; with the account's instructionFiles key set (both
// files) it names no file, only how many the scan kept after the excludes.
export const AGENTS_LOADED = /AGENTS\.md loaded: (.+?)\s*$/gm;
export const AGENTS_FOUND = /\(cc-plugin-agents-md\): AGENTS\.md, \.claude[\\/]AGENTS\.md found (\d+) of \d+ directories/;
// A logged-out `claude` under a throwaway HOME on macOS opens the 'Keychain Not Found' dialog on the user's screen, and
// its 'Reset To Defaults' can replace a keychain: a `security` that answers 'not found' goes first on the probe's PATH.
export const KEYCHAIN_STUB = '#!/bin/sh\ncase "$1" in find-*) exit 44;; esac\nexit 1\n';
// The probe's own limit: one CLI start, logged out.
export const PROBE_TIMEOUT_MS = 90000;
// The characters a permission rule reads as a pattern (a backslash escapes one): a root holding one gets no read row.
export const READ_PATTERN_CHARS = /[*?[\]{}()!\\]/;
// A `Read(...)` rule, its pattern captured; the tool's name; the two lists of a settings file that bound a read.
export const READ_RULE = /^Read\((.+)\)$/s;
export const READ_TOOL = 'Read';
export const ROOT_DENIES_KEY = 'deny';
export const ROOT_ASKS_KEY = 'ask';
// The patterns that are every path under a folder: a deny of one is a deny of Read, and nothing carries it.
export const EVERY_PATH = new Set(['*', '**', '**/*', '**/**']);
// A project's settings files.
export const SETTINGS_FILES = Object.freeze(['settings.json', 'settings.local.json']);
// Windows keeps a probe folder locked a moment after claude exits, so its removal is tried again.
export const PROBE_REMOVE = Object.freeze({ recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
