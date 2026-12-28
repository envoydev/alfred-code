// The names the repo's scripts know a file or a folder by.

/** The folder of a project that holds the stack's own files, where no setting moves it. */
export const DATA_ROOT = '.alfred';
/** The retired setting that named another folder for it; an older settings file can still hold it. */
export const DATA_ROOT_KEY = 'ALFRED_CODE_DATA_PATH';

/** What the file of a session transcript ends on. */
export const TRANSCRIPT_EXT = '.jsonl';

/** The manifest of an npm package. */
export const PACKAGE_FILE = 'package.json';

/** What the file of a seat ends on, as its name is read off it. */
export const SEAT_SUFFIX = /\.md$/;
