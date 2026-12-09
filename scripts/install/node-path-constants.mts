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
export const WARNING = (version: string, base: string = NVM_HOME_BASE): string => `node comes from one nvm version folder (${base}/versions/node/${version}). Removing that version stops every alfred-code hook, and every shell and file call is then refused. The fix, in your shell profile (zsh: ~/.zprofile): export NVM_SYMLINK_CURRENT=true, then run 'nvm alias default ${version}' and 'nvm use default', and put ${base}/current/bin on the PATH, after the line that loads nvm, in every profile that loads it (zsh: ~/.zshrc too). nvm makes the 'current' link only on 'nvm use' with NVM_SYMLINK_CURRENT=true.`;
