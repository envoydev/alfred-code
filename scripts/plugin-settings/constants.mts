// The named values of the plugin-settings script (scripts/plugin-settings/).

export const FLAG = {
    catalog: '--catalog', configDir: '--config-dir', plugin: '--plugin', installed: '--installed',
    apply: '--apply', replace: '--replace', check: '--check',
} as const;
export const VALUE_FLAGS = [FLAG.catalog, FLAG.configDir, FLAG.plugin, FLAG.installed] as const;
export const SWITCHES = [FLAG.apply, FLAG.replace, FLAG.check] as const;

export const STATUS = { missing: 'missing', match: 'match', differs: 'differs' } as const;
export const EXIT = { ok: 0, notBackedUp: 1, usage: 2 } as const;

export const CATALOG_FILE = 'plugin-settings.json';
export const ACCOUNT_DIR_NAME = '.claude';
// The one target that is a person's own settings file, so it is copied before a run's first write to it.
export const ACCOUNT_SETTINGS = 'settings.json';
// The `-<n>` a copy's name takes where its second is taken already.
export const LAST_BACKUP_SUFFIX = 99;
