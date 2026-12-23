// The named values of the nvm path warning (install/node-path.mts).
import nodeFloor from './node-floor.js';
import floorValues from './node-floor-constants.js';

export const WIN32 = 'win32';
export const PATH_DELIMITER = ':';
export const NVM_DIR_REL = '.nvm';
export const NVM_VERSIONS_REL = 'versions/node';
export const NVM_CURRENT_BIN_REL = 'current/bin';
export const NODE_BIN = 'node';
// One folder of nvm's versions directory, as nvm names it ('v24.11.0'); the folder name is echoed into the session.
export const VERSION_FOLDER = /^[\w.-]+$/;
export const NVM_HOME_BASE = '~/.nvm';
// nvm's alias files: `<nvm dir>/alias/<name>`, followed from 'default'. 'node' names the newest installed version, and so
// does 'stable', nvm's older built-in name for it.
export const NVM_ALIAS_REL = 'alias';
export const NVM_DEFAULT_ALIAS = 'default';
export const NVM_NEWEST_ALIAS = 'node';
export const NVM_STABLE_ALIAS = 'stable';
export const NVM_ALIAS_STEPS = 10;
export const NO_SUCH_FILE = 'ENOENT';
export const INSTALLED_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;
export const VERSION_PREFIX = /^v?(\d+(?:\.\d+){0,2})$/;
const bare = (version: string): string => version.replace(/^v/, '');
// A Node under the floor is never advised as the default: its line installs the advised major and names that. A Node
// that serves is kept, and is never told to move to another major.
const ADVISED = floorValues.ADVISED_MAJOR;
const underFloor = (version: string): boolean => nodeFloor.nodeFloorLine(version) !== null;
const toAdvised = `'nvm install ${ADVISED}', then 'nvm alias default ${ADVISED}'`;
const versionFix = (version: string): string => (underFloor(version) ? `run ${toAdvised}.` : `run 'nvm alias default ${bare(version)}', and keep that version until a newer Node ${bare(version).split('.')[0]} is the default.`);
const linkFix = (version: string): string => (underFloor(version) ? toAdvised : `'nvm alias default ${bare(version)}'`);
export const WARNING = (version: string, base: string = NVM_HOME_BASE): string => `node comes from one nvm version folder (${base}/versions/node/${version}). Removing that version stops every alfred-code hook, and every shell and file call is then refused. The fix: ${versionFix(version)}`;
export const CURRENT_LINK_WARNING = (version: string, base: string = NVM_HOME_BASE): string => `node comes from nvm's current link (${base}/current/bin). Each 'nvm use' moves that link for every shell, so a switch in one terminal to a Node that is not ${floorValues.FLOOR_WORDS} stops every alfred-code hook. The fix, in your shell profile: take out NVM_SYMLINK_CURRENT and ${base}/current/bin, then run ${linkFix(version)}. Keep the line that loads nvm, then start Claude Code from a new terminal.`;
