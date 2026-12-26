// Which words of the call name test files, and the arguments node gets. Pure.
import { PATTERNS, SCRIPT_FILE } from './constants.mts';

const isTarget = (word: string): boolean => !word.startsWith('-') && (SCRIPT_FILE.test(word) || word.includes('*'));

/** Does the call name a test file or a glob? Then it replaces the default patterns. */
export const namesTarget = (words: readonly string[]): boolean => words.some(isTarget);

/** Node's arguments: the caller's words first, since node ignores a flag that follows a pattern. */
export const nodeArguments = (words: readonly string[]): string[] => ['--test', ...words, ...(namesTarget(words) ? [] : PATTERNS)];
