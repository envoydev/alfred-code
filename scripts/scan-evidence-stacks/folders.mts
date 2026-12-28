// Folders as the stack detection names them: posix paths from the scanned root, the root itself `.`. Pure.
import { ROOT_DIR } from './constants.mts';

/** The folder a file sits in. */
export const dirOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ROOT_DIR);
/** Tells whether `dir` is `base` or a folder below it. */
export const isUnder = (dir: string, base: string): boolean => base === ROOT_DIR || dir === base || dir.startsWith(`${base}/`);
