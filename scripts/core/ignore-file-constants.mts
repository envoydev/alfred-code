// Named values of the ignore-file writer (ignore-file.mts): the error code of an absent file, the temp file's suffix, the line endings and the mode bits.

export const ABSENT_CODE = 'ENOENT';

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
