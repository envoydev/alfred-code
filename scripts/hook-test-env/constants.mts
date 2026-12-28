// The named values of the suite helper. No test-runner import here: hook-env-scrub.mts reads this file too.

/** The keys a runner's session hands down: every stack setting, and the client's own. */
export const STACK_KEY = /^ALFRED_CODE_/;
export const SESSION_KEYS: readonly string[] = ['CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE', 'CLAUDE_PROJECT_DIR'];
export const TEMP_KEYS: readonly string[] = ['TMPDIR', 'TEMP', 'TMP'];

/** A live session's own ledger file, named after its session id, a UUID, which no test spells. */
export const LIVE_SESSION_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;

/** What a caller's git hands to a child's: the repository it runs in, and its config pins. */
export const GIT_REPO_KEYS: ReadonlySet<string> = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT']);
export const GIT_CONFIG_PIN = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/;
export const NO_SIGNING = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false' };

/** A coarse filesystem clock never hides a write made in the second a suite starts. */
export const CLOCK_SLACK_MS = 1000;
/** Windows refuses to remove a folder a hook's child still holds open, so the removal is tried again. */
export const REMOVE_RETRY = { maxRetries: 10, retryDelay: 100 };

/** The settings.json that opens the status-file gate (stack/hooks/session-status.mts `readerOn`). */
export const STATUS_ACCOUNT_SETTINGS = { enabledPlugins: { 'alfred-mods@test': true } };

/**
 * A review run the commit guard reads: the model's Skill call of review-code, then the `Findings:` line that makes it count. A
 * suite that judges another line of a commit receipt hands the guard a transcript holding it. No timestamp: the guard's
 * answered-before-review check reads it as no time at all.
 */
export const REVIEW_ROW = JSON.stringify({ type: 'assistant', message: { id: 'm-review', content: [{ type: 'tool_use', id: 't-review', name: 'Skill', input: { skill: 'review-code' } },
    { type: 'text', text: 'Findings: none\nReviewed: 1 files, 1 changed lines, depth standard' }] } });

/** Where an ask's additionalContext turns from the question to the guard's own reason. */
export const ASK_REASON_MARK = 'If the user declined: ';

/** What a copy of a hooks folder holds. */
export const HOOK_FILE = /\.(?:js|mts|json)$/;
/** The folders whose files the hook sweeps read, from the repo root. */
export const HOOK_DIRS = ['stack/hooks', 'setup-plugin/hooks', 'scripts/run-dir-gate', 'scripts/layer-table'];
