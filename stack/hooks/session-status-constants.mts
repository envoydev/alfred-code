import type { EngineName, StatusFile } from './session-status-types.mts';

// `plan` came last in 3.12 (PF1 D12): a file without it is still read, and upgraded in place at its next write.
export const FIELDS: readonly (keyof StatusFile)[] = Object.freeze(['schema', 'session', 'fullContext', 'updatedAt', 'model', 'window', 'resumeAt', 'autoRun', 'scorer', 'autoCompact',
  'handoffPrompt', 'plan']);
export const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const PRUNE_MS = 7 * 86400000;
export const SLOW_MS = 200;
export const PROMPT_MAX = 1000;
export const EXCLUDE_COMMENT = '# alfred-code: session-inspector status files';
// history-session's SessionStart timeout is 10s, and a timed-out hook's output - the history start block with it - is
// discarded: no exclude spawn starts past 8s of the process's life.
export const EXCLUDE_DEADLINE_MS = 8000;
export const DAY_MS = 86400000;
export const PRUNE_NAME = /^[A-Za-z0-9_-]{1,128}\.json(?:\.\d+\.tmp)?$/;
// The status folder an older release wrote, from its base.
export const STATUS_PARTS = ['.claude', 'session-inspector', 'status'];
// The status folder in the data root.
export const STATUS_FOLDER_PARTS = Object.freeze(['state', 'sessions', 'status']);
// The reader gate (status-file-root design, Part 2): the mod that reads the file, under either name, in any marketplace.
export const READER_PLUGIN_RE = /^(alfred-mods|session-inspector)@/;
export const SETTINGS_FILE = 'settings.json';
export const MANAGED_DROPIN_DIR = 'managed-settings.d';
// The managed sources besides the file tier (code.claude.com/docs/en/managed-settings, 'How Claude Code combines managed
// sources', read 2026-12-09): the server-managed cache in the account folder, kept for 24 hours after its fetch
// (server-managed-settings, 'Fetch and caching behavior'); the macOS MDM domain; the Windows registry's `Settings` value.
export const REMOTE_SETTINGS_FILE = 'remote-settings.json';
export const REMOTE_CACHE_MAX_MS = 24 * 3600 * 1000;
export const MDM_DOMAIN = 'com.anthropic.claudecode';
export const MDM_DIR = '/Library/Managed Preferences';
export const POLICY_KEYS = { machine: 'HKLM\\SOFTWARE\\Policies\\ClaudeCode', user: 'HKCU\\SOFTWARE\\Policies\\ClaudeCode' } as const;
export const POLICY_VALUE = 'Settings';
export const REG_VALUE_RE = /^\s*Settings\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/mi;
export const MANAGED_MERGE = 'merge';
// The control keys: they say how the sources combine, and a source holding only these is no policy source.
export const MANAGED_CONTROL_KEYS: ReadonlySet<string> = new Set(['managedSourcesBehavior', 'wslInheritsWindowsSettings']);
export const POLICY_TIMEOUT_MS = 5000;
// The test switch: `npm test` sets it to '1' (scripts/hook-test-env.mts), and the plugin-list reader then skips the MDM and
// registry reads for a read with no injected exec. It carries no ALFRED_CODE_ prefix, so the suite's env scrub keeps it. No
// default sets it, and the permission-park hook never reads it.
export const POLICY_OFF_KEY = 'ALFRED_TEST_NO_POLICY';
export const POLICY_OFF_VALUE = '1';
// The sweep (Part 3): a status file at the root younger than this may belong to a live session - the first age no
// session leaves one (an unchanged file only has its time moved once past 24 hours) - and the root's exclude line.
export const SWEEP_ROOT_MIN_AGE_MS = 25 * 3600 * 1000;
export const ROOT_FORM_LINE = '/.claude/session-inspector/status/';
// The exclude line of a base below the top of its work tree, that base captured.
export const BASE_FORM_RE = /^\/(.+)\/\.claude\/session-inspector\/status\/$/;
// The most one git call of the exclude check takes, and what opens a work tree's line in `git worktree list --porcelain`.
export const EXCLUDE_GIT_MS = 1500;
export const WORKTREE_LEAD = 'worktree ';
// The list of the bases an older release wrote under, and the most of it that is read: 32 entries are a few KB.
export const LIST_FILE = 'status-folders.json';
export const LIST_MAX = 64 * 1024;
// A control character in a path would break the exclude line apart, and a file the exclude cannot cover is never written.
export const CONTROL_RE = /[\u0000-\u001f\u007f]/;
// The starts that print the modes line: a compaction prints none.
export const MODES_SOURCES: readonly unknown[] = Object.freeze(['startup', 'resume', 'clear']);

// The engines, each loaded on first use: an unchanged prompt pays one small file read, never fresh-session's load.
export const ENGINE_FILES: Record<EngineName, string> = { fresh: './fresh-session.mts', prelude: './hook-prelude.mts', history: './history-command.mts', layout: './layout.mts', planStatus: './plan-status-command.mts' };
