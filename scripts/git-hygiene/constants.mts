// Named values of the data root's git line.

// What a refusal text calls each file the writers may rewrite.
export const LABEL = { gitignore: 'the .gitignore', exclude: 'the exclude file' } as const;
export const HOMES = ['gitignore', 'exclude'];
export const GITIGNORE = '.gitignore';
export const PRETTIER_IGNORE = '.prettierignore';
export const GIT_TIMEOUT_MS = 5000;
// A git that timed out neither ignores nor tracks anything: no offer is made on a guess.
export const NO_ANSWER = 'git did not answer';
export const NO_REPOSITORY = 'not a git repository';
const MARK = '# alfred-code: ';
// git-hygiene's own comment above the data root's line - the mark that the line is the stack's, so an update may rewrite it.
export const OWN_COMMENT = `${MARK}the data root (ALFRED_CODE_DATA_PATH) is machine-local`;
export const PRETTIER_COMMENT = `${MARK}the .prettierignore this local install created`;
export const EXIT = Object.freeze({ clean: 0, failed: 1 });
export const USAGE = 'usage: git-hygiene.js --root <project> [--apply gitignore|exclude] [--local-child]';
