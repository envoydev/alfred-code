// layout-variables-constants.mts - the named values of the stack's variables: the catalog keys, the key table, the mode keys, the agents, the
// dotenv lines and AllowWriteOutside's words. The file names stay in layout-variables-json.mts, where lint check 74 reads them. Part of the
// layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports what others read.

// The catalog keys the variables file may set: meta/environment.json's rows but the hook switch-offs (D7: they stay in
// the settings Claude Code protects). Inline because meta/ never ships into a project; layout-variables.test.mts holds
// it to the catalog, in the catalog's order (the writer's default order, so a converted file reads like a fresh one).
export const VARIABLE_KEYS = Object.freeze([
    'ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_INSTRUMENT', 'ALFRED_CODE_CORRECTION_NUDGE', 'ALFRED_CODE_TURN_CHECK',
    'ALFRED_CODE_SCORING', 'ALFRED_CODE_GUARD_LEVEL', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_OUTPUTS', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR',
    'ALFRED_CODE_HISTORY', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K',
    'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', 'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', 'ALFRED_CODE_AUTO_COMPACT',
    'ALFRED_CODE_MAXIMUM_RUN_AGENTS', 'ALFRED_CODE_MEMORY', 'ALFRED_CODE_AGENTS', 'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS',
    'ALFRED_CODE_FRESH_SESSION_PAYBACK', 'ALFRED_CODE_WORKSPACE', 'ALFRED_CODE_ROOT_SKILLS', 'ALFRED_CODE_GUARD_ASK',
    'ALFRED_CODE_PLAN_PAGE', 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE', 'ALFRED_CODE_PROJECT_EXPERIENCE',
]);
// Env name -> JSON key, written out. The rule: drop ALFRED_CODE_, split at `_`, capitalise each part's first letter and lower the
// rest; a part that starts with a digit stays as written (`1M`, `300K`). layout-variables.test.mts holds this to jsonNameOf and the catalog.
export const VARIABLE_JSON_NAMES: Readonly<Record<string, string>> = Object.freeze({
    ALFRED_CODE_AGENTS: 'Agents', ALFRED_CODE_SCORING_OUTPUTS: 'ScoringOutputs', ALFRED_CODE_DOCS_VERSIONING: 'DocsVersioning',
    ALFRED_CODE_INSTRUMENT: 'Instrument', ALFRED_CODE_CORRECTION_NUDGE: 'CorrectionNudge', ALFRED_CODE_TURN_CHECK: 'TurnCheck',
    ALFRED_CODE_SCORING: 'Scoring', ALFRED_CODE_SCORING_LEVEL: 'ScoringLevel', ALFRED_CODE_SCORING_ROUNDS: 'ScoringRounds',
    ALFRED_CODE_SCORING_END: 'ScoringEnd', ALFRED_CODE_SCORING_STALL: 'ScoringStall', ALFRED_CODE_SCORING_FLOOR: 'ScoringFloor',
    ALFRED_CODE_HISTORY: 'History', ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: 'ContextWindowFor1M',
    ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: 'ContextWindowFor300K', ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: 'ContextWindowFor200K',
    ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: 'ContextWindowDefault', ALFRED_CODE_AUTO_COMPACT: 'AutoCompact',
    ALFRED_CODE_MAXIMUM_RUN_AGENTS: 'MaximumRunAgents', ALFRED_CODE_MEMORY: 'Memory',
    ALFRED_CODE_FRESH_SESSION_AFTER_HOURS: 'FreshSessionAfterHours', ALFRED_CODE_FRESH_SESSION_PAYBACK: 'FreshSessionPayback',
    ALFRED_CODE_WORKSPACE: 'Workspace', ALFRED_CODE_ROOT_SKILLS: 'RootSkills', ALFRED_CODE_GUARD_ASK: 'GuardAsk',
    ALFRED_CODE_GUARD_LEVEL: 'GuardLevel', ALFRED_CODE_PLAN_PAGE: 'PlanPage',
    ALFRED_CODE_DEVELOPMENT_EXPERIENCE: 'DevelopmentExperience', ALFRED_CODE_PROJECT_EXPERIENCE: 'ProjectExperience',
});
// The keys stored as arrays; layout-variables.test.mts holds them to the `"list": true` rows of meta/environment.json.
export const LIST_KEYS: readonly string[] = Object.freeze(['ALFRED_CODE_AGENTS', 'ALFRED_CODE_SCORING_OUTPUTS']);
// until 4.0.0: the four keys 3.11.0 renamed are read as their new key wherever that key has no value in the same file
// (a tracked file a teammate has not updated yet); new key -> old key.
export const OLD_KEYS: Readonly<Record<string, string>> = Object.freeze({
    ALFRED_CODE_SCORING: 'ALFRED_CODE_SCORER', ALFRED_CODE_SCORING_LEVEL: 'ALFRED_CODE_SCORER_LEVEL',
    ALFRED_CODE_SCORING_OUTPUTS: 'ALFRED_CODE_SCORER_OUTPUTS', ALFRED_CODE_SCORING_ROUNDS: 'ALFRED_CODE_SCORER_ROUNDS',
});
// ---- the two experience values (habits-dev-time) ----
// Free text about one developer. Its own value stands in settings.local.json at every scope, a team's in the variables file, and a report shows its length alone.
export const PROJECT_EXPERIENCE_KEY = 'ALFRED_CODE_PROJECT_EXPERIENCE';
export const EXPERIENCE_KEYS: readonly string[] = Object.freeze(['ALFRED_CODE_DEVELOPMENT_EXPERIENCE', PROJECT_EXPERIENCE_KEY]);
export const EXPERIENCE_MAX = 200;
/** The word a developer's skip is saved as. */
export const EXPERIENCE_UNKNOWN = 'unknown';
// Never taken from a member: the chain cannot decide the switch that gates it, and the time with one project says nothing of another. The docs
// mode left this set when a child began to inherit it from its workspace root (workspace versioning, D1).
export const MEMBER_NEVER = new Set(['ALFRED_CODE_WORKSPACE', PROJECT_EXPERIENCE_KEY]);
// Read through the chain like any key, yet no join or W1 prune removes a child's own value of it (D3): the value decides
// whether the child's docs files are tracked, so only an `ignore env` line may take the inheritance away.
export const CHAIN_PRUNE_NEVER = new Set(['ALFRED_CODE_DOCS_VERSIONING']);
export const HOOKS_OFF_KEY = 'ALFRED_CODE_HOOKS_OFF';
export const HOOKS_OFF_JSON_KEY = 'hooksoff';
export const SWITCH_KEY = 'ALFRED_CODE_WORKSPACE';
// The auto-run mode key, no variable (the loader never reads it) - the one home of its name.
export const AUTO_RUN_KEY = 'ALFRED_CODE_AUTO_RUN';
// Who answers under auto-run, `present` or `away`: a mode key as AUTO_RUN is, so no variable either.
export const AUTO_RUN_PRESENCE_KEY = 'ALFRED_CODE_AUTO_RUN_PRESENCE';
// The ten keys the mode commands switch, kept in the mode file (modeFile).
export const MODE_KEYS = Object.freeze([AUTO_RUN_KEY, AUTO_RUN_PRESENCE_KEY, 'ALFRED_CODE_AUTO_COMPACT', 'ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORING_LEVEL', 'ALFRED_CODE_SCORING_ROUNDS',
    'ALFRED_CODE_SCORING_END', 'ALFRED_CODE_SCORING_STALL', 'ALFRED_CODE_SCORING_FLOOR', 'ALFRED_CODE_GUARD_LEVEL']);
// ---- the agents the stack serves (agent targets) ----
// ALFRED_CODE_AGENTS: `claude`, `cursor` or `claude,cursor` - canonical spellings only, so the catalog enum, this reader, the
// installer's flag and validate agree. Absent or empty reads both. The one reader for the installer, the mode hook and the scripts.
export const AGENTS_KEY = 'ALFRED_CODE_AGENTS';
export const AGENTS_DEFAULT = 'claude,cursor';
export const CLAUDE_NOT_SERVED = 'Claude Code is not served here (ALFRED_CODE_AGENTS)';
export const CURSOR_NOT_SERVED = 'Cursor is not served here (ALFRED_CODE_AGENTS)';
export const AGENTS_VALUES = Object.freeze(['claude', 'cursor', AGENTS_DEFAULT]);
export const AGENTS_SHOWN = /^[A-Za-z, ]{0,40}$/;
// An old dotenv line that sets the agents key and is no KEY=value line.
export const AGENTS_LINE = new RegExp(`^\\s*(?:export\\s+)?${AGENTS_KEY}(?![A-Za-z0-9_])`);
// The dotenv reader of the `.secrets` grammar (secret-chain.mts reads its stores through it; guard-sensitive-data.test.mts
// holds the guard, data-root.mts and this to one fixture): optional `export`, quotes stripped, `#` / `;` comments.
export const DOTENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export const DOTENV_LINES = /\r?\n/;
// A blank or commented dotenv line.
export const COMMENT_LINE = /^\s*(?:[#;]|$)/;
// ---- AllowWriteOutside: the folders outside the workspace the user lists ----
// The key of variables.json, the env variable it extends, and the most folders it holds. Past the most, or with one bad item, the whole key opens nothing.
export const ALLOW_OUTSIDE_KEY = 'AllowWriteOutside';
export const ALLOW_OUTSIDE_ENV = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
export const ALLOW_OUTSIDE_MAX = 64;
// What status and validate say when git's answer closes the key (variables-trust.mts gives the verdict).
export const ALLOW_OUTSIDE_TRACKED_NOTE = 'AllowWriteOutside is ignored: variables.json is tracked - list the folders in ALFRED_CODE_ALLOW_WRITE_OUTSIDE (settings.local.json) or use a local install';
export const ALLOW_OUTSIDE_NOREPO_NOTE = 'AllowWriteOutside is ignored: the project is in no git repository - list the folders in ALFRED_CODE_ALLOW_WRITE_OUTSIDE (settings.local.json)';
export const ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE = 'AllowWriteOutside is ignored: git cannot say variables.json is untracked';
// An item is absolute or `~`-rooted on some platform: a `~`, `/`, a drive letter or a UNC prefix. The guard narrows it by platform.
export const ALLOW_OUTSIDE_ITEM = /^(?:~(?:[\\/]|$)|\/|[A-Za-z]:[\\/]|\\\\)/;
export const ALLOW_OUTSIDE_SHOWN = 80;
// C0 (NUL and a tab included), DEL, C1, the Unicode line breaks LS and PS, and the bidirectional controls, which turn the text a reader
// sees: none stands in a one-line folder path or experience text.
export const CONTROL_CHAR = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/;
export const ALLOW_REFUSED_ROOT = 'a filesystem root';
export const ALLOW_REFUSED_HOME = 'the home folder or a folder above it';
export const ALLOW_REFUSED_ACCOUNT = 'a Claude account folder or a folder that holds one';
export const ALLOW_REFUSED_PLUGINS = 'the installed plugins\' code (a plugins folder of an account, or CLAUDE_PLUGIN_ROOT)';
export const ALLOW_REFUSED_PROJECT = 'a folder that holds this project';
export const ALLOW_REFUSED_FORM = 'a path in the other system\'s form (Windows or POSIX) than this project\'s';
// An entry in the Windows form (a drive letter or a leading `\\`) is judged as a Windows path on any host: both separators, case folded.
export const WINDOWS_FORM = /^(?:[A-Za-z]:|\\\\)/;
export const DATA_VOLUME_ALIAS = '/System/Volumes/Data';
