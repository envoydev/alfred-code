// Named values of the ignore-file writer (ignore-file.mts): the error code of an absent file, the temp file's suffix, the line endings, the mode bits and the open flags.
import fs from 'node:fs';

export const ABSENT_CODE = 'ENOENT';

// How a file is opened: a read never blocks on a pipe, and an append never follows a link at its last name. A flag a platform lacks is 0
// (Windows has neither; there the checks before the open are what hold).
const { O_RDONLY, O_WRONLY, O_APPEND, O_CREAT, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = fs.constants;
export const OPEN_READ = O_RDONLY | O_NONBLOCK;
export const OPEN_APPEND = O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK;
export const LINK_LOOP_CODE = 'ELOOP';

// A temp file of a write sits beside its target and takes this suffix, so a killed run leaves no half file at the target.
export const TEMP_SUFFIX = '.alfred-tmp';

// What the refusal texts call the file where the caller names none.
export const DEFAULT_LABEL = 'the exclude file';

export const LF = '\n';
export const CRLF = '\r\n';
export const ENCODING = 'utf8';

// The permission bits a mode keeps, and the bits that let anyone write.
export const MODE_BITS = 0o7777;
export const WRITE_BITS = 0o222;
