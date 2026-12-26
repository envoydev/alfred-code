// lsp-coverage-constants.mts - the named values of the language-server check: its file, the folders it never reads and its limits.
export const FILE = 'lsp-coverage.json';
export const WALK_CAP = 20000;
export const GIT_TIMEOUT_MS = 20000;
export const SKIP_DIRS = new Set(['.git', 'node_modules', '.claude']);
