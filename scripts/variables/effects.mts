// The variables command's one look at the disk of its own, and its printers.
import { EXIT } from './constants.mts';

/** Prints each line and answers the exit code of a call that did its work. */
export const say = (lines: readonly string[]): number => { for (const line of lines) console.log(line); return EXIT.ok; };
/** Prints each line of a refusal or a warning to stderr. */
export const complain = (lines: readonly string[]): void => { for (const line of lines) console.error(line); };
