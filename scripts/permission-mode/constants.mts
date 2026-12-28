// The named values of the permission-mode script (scripts/permission-mode/).

// The closed set of modes `permissions.defaultMode` takes; a value outside it is never written, and never printed.
export const MODES = ['default', 'plan', 'acceptEdits', 'bypassPermissions', 'auto', 'dontAsk'] as const;
// Another name a settings file may hold for a mode, and the mode it is (code.claude.com/docs/en/permission-modes).
export const MODE_ALIASES: ReadonlyMap<string, (typeof MODES)[number]> = new Map([['manual', 'default']]);

// The modes a project or local file never gives (code.claude.com/docs/en/permission-modes, 'Which mode a session starts in'):
// `show` still names a stored one, `set` writes neither.
export const ACCOUNT_ONLY_MODES: readonly string[] = ['bypassPermissions', 'auto'];
const SET_MODES = MODES.filter((mode) => !ACCOUNT_ONLY_MODES.includes(mode));

export const SHOW = 'show';
export const SET = 'set';
export const ROOT_FLAG = '--root';

// The account's settings file sits in `CLAUDE_CONFIG_DIR`, else in `~/.claude`; the project's own scope file is the stack's
// settings file at every scope.
export const CONFIG_DIR_ENV = 'CLAUDE_CONFIG_DIR';
export const ACCOUNT_DIR_NAME = '.claude';
export const ACCOUNT_FILE = 'settings.json';
export const PROJECT_DIR_NAME = '.claude';
export const PROJECT_FILE = 'settings.local.json';

export const UNSET = 'unset';
export const LINE_SEPARATOR = ' · ';

export const USAGE = `usage: node scripts/permission-mode.js show --root <project>
       node scripts/permission-mode.js set --root <project> <${SET_MODES.join('|')}>`;
