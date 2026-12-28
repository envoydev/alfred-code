// The named values of the marketplace auto-update answer (install/marketplace-autoupdate-command.mts).

// Claude Code's own switches: any one of these turns every plugin auto-update off, unless FORCE_ENV is set.
export const OFF_ENV = ['DISABLE_UPDATES', 'DISABLE_AUTOUPDATER', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'];
export const FORCE_ENV = 'FORCE_AUTOUPDATE_PLUGINS';
// The canonical key and its alias (Claude Code 2.1.232+); a file holding both is read by the canonical one alone
// (settings-reference, 'Marketplace key aliases').
export const CANONICAL = 'extraKnownMarketplaces';
export const ALIAS = 'additionalMarketplaces';

// The CLI's own records in the plugins root: read, never written.
export const KNOWN_FILE = 'known_marketplaces.json';
export const INSTALLED_FILE = 'installed_plugins.json';

export const FLAG = { check: '--check', apply: '--apply', decline: '--decline', root: '--root', managedFile: '--managed-file' } as const;
export const EXIT_USAGE = 2;
