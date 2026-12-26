// The named values of the variables writer, its git half and the update step's conversion.
import { VARIABLES_FILE } from '../../stack/hooks/layout.mts';

// The file a fresh project's values are written to (`<data root>/variables.json`); an existing old variables file stays the held file until the update step converts it.
export const FILE = VARIABLES_FILE;
export const LOCAL_SETTINGS = 'settings.local.json';
export const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// The keys that live in settings.local.json, each with its refusal for the file the values are in (`name`, variablesName's answer).
export const SETTINGS_KEYS: Record<string, (name: string) => string> = { ALFRED_CODE_HOOKS_OFF: (name) => `lives in .claude/${LOCAL_SETTINGS} - not written to ${name}` };
/** The reason for a settings.local.json whose `env` the writer would replace whole. */
export const ENV_UNUSABLE = 'not usable (its env is not an object)';

// The rename budgets a lock's wait holds: a live holder may spend one whole budget on its own rename before it lets go.
export const LOCK_WAIT_BUDGETS = 3;

export const GIT_TIMEOUT_MS = 5000;
export const GIT_CODE = Object.freeze({ yes: 0, no: 1 });

export const SKEW = 'commit both; a teammate on 3.28.0 or older reads none of them until they update';
export const RESTART = 'restart open sessions: they read the old file until then';
