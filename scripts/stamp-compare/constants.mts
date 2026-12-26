// The named values of stamp-compare.js: the paths it prints, the call it makes and the exit codes its callers branch on.
export const STACK_PATHS = /^(stack|skills|agents|rules|hooks|templates)\//;
export const DEFAULT_REPO = 'envoydev/alfred-code';
export const RELEASE_SOURCE = 'RELEASE-SOURCE';
export const COMPARE_TIMEOUT_MS = 20_000;
/** The compare API lists at most this many files. */
export const FILE_CAP = 300;

/** 0 is a compare done; the refresh-only signals are `noStamp` and `unreachable`. */
export const EXIT = { usage: 1, noStamp: 2, unreachable: 3 } as const;
export const NO_STAMP = 'no-stamp';
export const UNREACHABLE = 'compare-unreachable';
export const USAGE = 'usage: stamp-compare.js --snapshot <extracted-repo-dir> [--stamp <stamp-file>] [--repo <owner/name>] [--fixture <compare.json>] [--summary]';
