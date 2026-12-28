// The named values of the usage scope.

/** What Claude Code turns into a '-' in the name of a project's transcripts folder. */
export const NOT_NAME_CHAR_RE = /[^a-zA-Z0-9]/g;
/** Why a walked row is left out. */
export const LEFT = Object.freeze({ gone: 'gone', ignored: 'ignored', otherParent: 'names another parent' });
