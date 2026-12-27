// profile-constants.mts - the named values of profile.js: the two settings, their bounds, git's call and the exit codes.
/** The person's own experience, one for every project of a workspace. */
export const DEVELOPMENT = 'ALFRED_CODE_DEVELOPMENT_EXPERIENCE';
/** The person's time with one project, never a parent's. */
export const PROJECT = 'ALFRED_CODE_PROJECT_EXPERIENCE';
export const KEYS = [DEVELOPMENT, PROJECT] as const;
export const NAMES: Readonly<Record<string, string>> = { [DEVELOPMENT]: 'development', [PROJECT]: 'project' };
export const EXPERIENCE_MAX = 200;
// C0, DEL, C1, the line breaks LS and PS and the bidirectional controls: CONTROL_CHAR of layout-variables-constants.mts.
export const CONTROL_CHAR = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/;
/** The word a skip is saved as. */
export const UNKNOWN = 'unknown';
export const LOCAL_FILE = ['.claude', 'settings.local.json'] as const;
export const SETTINGS_FILE = ['.claude', 'settings.json'] as const;
/** The project's variables file, read here only where no hook engine is found, and the name each value has in it. */
export const VARIABLES_FILE = ['.alfred', 'variables.json'] as const;
export const JSON_NAMES: Readonly<Record<string, string>> = { [DEVELOPMENT]: 'DevelopmentExperience', [PROJECT]: 'ProjectExperience' };
/** Whose value a file holds, as a `held:` line says it. `remove` changes the own ones; `variables.js set <KEY>=` changes `team` alone. */
export const LAYER = Object.freeze({
    own: 'yours',
    ownMain: 'yours, in the main checkout',
    ownWorktree: 'yours, in this worktree - not read',
    ownParent: 'yours, in a parent folder - its other projects read it too',
    team: 'team, this project',
    teamMain: 'team, in the main checkout - not removed from here',
    teamSettings: 'team, this project - removed by hand alone',
    teamParent: 'team, in a parent folder - not removed from here',
});
export const OWN_LAYERS: readonly string[] = [LAYER.own, LAYER.ownMain, LAYER.ownWorktree, LAYER.ownParent];
export const GIT_MS = 3000;
export const TRACKED_CALL = ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', ':(icase).claude/settings.local.json'] as const;
export const IGNORED_CALL = ['-c', 'core.fsmonitor=false', 'check-ignore', '-q', '--', '.claude/settings.local.json'] as const;
export const UNIGNORED_NOTE = 'note: git does not ignore this file here';
export const HISTORY_NOTE = 'note: git tracks this file, so the old text can still be in its history, and the file was laid out again';
export const EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2 });
export const NO_ENGINE = 'note: the hook engine was not found - no parent folder was looked at';
export const USAGE = [
    'usage: node profile.js show --root <dir>',
    `       node profile.js save --root <dir> --from <file | -> (${DEVELOPMENT} and ${PROJECT}, one or both: a JSON object, or <KEY>=<text> lines)`,
    '       node profile.js remove --root <dir>',
].join('\n');
