// check-turn-build-constants.mts - the named values of the turn's build check: its budgets and the shapes it reads a file name, a config and a compiler line by.
// Values only: it imports nothing.
export const MAX_LINES = 20;
export const BUDGET_MS = 50000;
export const GIT_TIMEOUT_MS = 10000;
// Past Node's default of 1 MiB a child is killed and its status reads null: one changed shared type prints more than that.
export const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
export const TRANSCRIPT_HEAD_BYTES = 65536;
export const TIMESTAMP_FIELD = /"timestamp"\s*:\s*"([^"]+)"/;
export const TS_ERROR_LINE = /error TS\d+/;
export const CS_ERROR_LINE = /: error [A-Z]+\d+/;
export const NOT_RESTORED_LINE = /error NETSDK1004\b/;
export const TS_FILE = /\.(ts|tsx|mts|cts)$/i;
export const CS_FILE = /\.cs$/i;
export const NO_OWN_FILES = /"files"\s*:\s*\[\s*\]/;
export const OWN_INCLUDE = /"include"\s*:\s*\[\s*[^\]\s]/;
export const OWN_REFERENCES = /"references"\s*:\s*\[\s*[^\]\s]/;
export const NOT_BUILT_LINE = /error TS6305\b/;
export const REFERENCE_FILE = /"path"\s*:\s*"(?:\.\/)?([^"/\\]+\.json)"/g;
export const WIN = process.platform === 'win32';
