// The named values of `variables.js env`.
import { fileURLToPath } from 'node:url';
import { ALLOW_OUTSIDE_KEY } from '../../stack/hooks/layout.mts';
import { CURSOR_NOT_SERVED } from '../../stack/hooks/layout-variables.mts';
import { FOLDER, IGNORE_FILE } from '../install/agent-folders/constants.mts';

export const PROBE_MS = 20_000;
export const LEFTOVER_KEYS = ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_DATA_PATH'];
/** The key shapes that hold a credential, where the catalog names none. */
export const SECRET_KEY_PATTERN = '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$';
export const STACK_KEY_RE = /^ALFRED_CODE_[A-Za-z0-9_]+$/;
export const ASKED_BY_AGENTS_ROW = 'asked by the agents row';
export const ASKED_BY_EXPERIENCE_ASK = 'asked by the experience ask';
export const UPDATE_COMMAND = '/alfred-code:update';

/** The mode each mode key belongs to (`/alfred-code:mode:<command>`), and what the user types after it to set that key. */
export const MODES: Readonly<Record<string, { command: string; typed: string }>> = {
    ALFRED_CODE_AUTO_RUN: { command: 'auto-run', typed: 'on|off' },
    ALFRED_CODE_AUTO_RUN_PRESENCE: { command: 'auto-run', typed: 'on present|on away' },
    ALFRED_CODE_AUTO_COMPACT: { command: 'auto-compact', typed: 'on|off' },
    ALFRED_CODE_SCORING: { command: 'scoring', typed: 'on|off' },
    ALFRED_CODE_SCORING_LEVEL: { command: 'scoring', typed: 'on|off <level>' },
    ALFRED_CODE_SCORING_ROUNDS: { command: 'scoring', typed: 'on|off <level> <rounds>' },
    ALFRED_CODE_SCORING_END: { command: 'scoring', typed: 'on|off <level> level [stall]' },
    ALFRED_CODE_SCORING_STALL: { command: 'scoring', typed: 'on|off <level> level <stall>' },
    ALFRED_CODE_SCORING_FLOOR: { command: 'scoring', typed: 'on <level> floor' },
    ALFRED_CODE_GUARD_LEVEL: { command: 'guard-level', typed: 'high|medium|low' },
};
/** Each mode's whole usage, as the two views show it. */
export const MODE_USAGE: Readonly<Record<string, string>> = {
    'auto-run': 'on [present|away]|off', 'auto-compact': 'on|off', scoring: 'on|off [level] [level [stall] | stall <n> | rounds <n> | <n>]', 'guard-level': 'high|medium|low',
};

export const STALE_CURSOR_NOTE = `!! agents: ${FOLDER.cursor}/${IGNORE_FILE} is the stack's and ${CURSOR_NOT_SERVED} - ${UPDATE_COMMAND} removes it`;
export const GUARD = fileURLToPath(new URL('../../stack/hooks/guard-secret-value.js', import.meta.url));

// ---- AllowWriteOutside ----
/** The one clause both rows carry: the env key and the variables.json key are one merged list. */
export const ALLOW_WHAT = `folders outside the workspace opened without an ask - merged with ${ALLOW_OUTSIDE_KEY} in variables.json`;
export const VARIABLES_UNREAD = 'variables.json could not be read';
/** What the guard's setup gives its cell for a session, saved and put back round a status read. */
export const FACT_FIELDS = ['ROOT', 'nativePath', 'resolveOn', 'realishSeen', 'realExisting', 'linkHere', 'PLUGIN_TREES', 'PLUGIN_ROOT'] as const;

/** How the source of a value names the workspace folder it comes from. */
export const FROM_WORKSPACE = 'from ';
