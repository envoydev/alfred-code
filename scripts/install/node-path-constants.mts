// The named values of the nvm path warning (install/node-path.mts).

export const WIN32 = 'win32';
export const PATH_DELIMITER = ':';
export const NVM_DIR_REL = '.nvm';
export const NVM_VERSIONS_REL = 'versions/node';
export const NVM_CURRENT_BIN_REL = 'current/bin';
export const NODE_BIN = 'node';
// One folder of nvm's versions directory, as nvm names it ('v24.11.0'); the folder name is echoed into the session.
export const VERSION_FOLDER = /^[\w.-]+$/;
export const NVM_HOME_BASE = '~/.nvm';
// nvm's alias files: `<nvm dir>/alias/<name>`, followed from 'default'. 'node' names the newest installed version.
export const NVM_ALIAS_REL = 'alias';
export const NVM_DEFAULT_ALIAS = 'default';
export const NVM_NEWEST_ALIAS = 'node';
export const NVM_ALIAS_STEPS = 10;
export const NO_SUCH_FILE = 'ENOENT';
export const INSTALLED_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;
export const VERSION_PREFIX = /^v?(\d+(?:\.\d+){0,2})$/;
const bare = (version: string): string => version.replace(/^v/, '');
export const WARNING = (version: string, base: string = NVM_HOME_BASE): string => `node comes from one nvm version folder (${base}/versions/node/${version}). Removing that version stops every alfred-code hook, and every shell and file call is then refused. The fix: run 'nvm alias default ${bare(version)}', and keep that version until a newer Node 26 is the default.`;
export const CURRENT_LINK_WARNING = (version: string, base: string = NVM_HOME_BASE): string => `node comes from nvm's current link (${base}/current/bin). Each 'nvm use' moves that link for every shell, so a switch to an older Node in one terminal stops every alfred-code hook. The fix, in your shell profile: take out NVM_SYMLINK_CURRENT and ${base}/current/bin, then run 'nvm alias default ${bare(version)}'.`;
