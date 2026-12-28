// The shapes of the mode block's three steps (install/modes.mts).
export type Plain = Record<string, unknown>;
// A settings file as the settings pass holds it: only its `env` block is read here.
export interface SettingsFile { env?: unknown }
export type PutBack = (after: SettingsFile, ledgerRows?: Record<string, unknown>) => boolean;
