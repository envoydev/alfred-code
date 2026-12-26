// The named values of the test runner (scripts/run-tests/).

export const PATTERNS: readonly string[] = ['scripts/**/*.test.js', 'scripts/**/*.test.mts', 'tests/**/*.test.mts'];
export const TEST_ROOTS: readonly string[] = ['scripts', 'tests'];
export const SCRIPT_FILE = /\.[cm]?[jt]s$/;
// Short, since a few tests bound a message that quotes a temp path.
export const TEMP_PREFIX = 'at-';
export const TEMP_REMOVE_RETRIES = 3;
