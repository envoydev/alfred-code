// The named values of the profile fixture (scripts/profile-fixture/).

// The profile with no stack marker, so it takes the always seed alone.
export const BARE = 'bare';

export const HOME_DIR = 'home';
export const EXPORT_DIR = 'export';
export const LOG_FILE = 'install.log';
// What a fixture writes in its profile folder, and nothing else.
export const FIXTURE_PARTS: readonly string[] = ['project', 'account', LOG_FILE, 'raw.json', 'selection.txt'];

export const STEP_TIMEOUT_MS = 15 * 60 * 1000;
export const STACK_VARIABLE = /^ALFRED_CODE_/;
// What a session exports to its children; a fixture's commands run as no session's child.
export const SESSION_VARIABLES: readonly string[] = ['CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'];

export const FLAG = { clean: '--clean', export: '--export', scope: '--scope', dryRun: '--dry-run' } as const;
export const VALUE_FLAGS: readonly string[] = [FLAG.export, FLAG.scope];
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;
export const CLEAN_USAGE = 'usage: profile-fixture.mts --clean <workdir>';
export const FIXTURE_USAGE = 'usage: profile-fixture.mts <profile> <workdir> [--export <dir>] [--scope project|user|local] [--dry-run] | --clean <workdir>';
