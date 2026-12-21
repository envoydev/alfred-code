// The named values of the Cursor rule files (install/cursor-rules/).

// The description a rule gets when its own frontmatter has none.
export const DESCRIPTION_FALLBACK = (name: string): string => `alfred-code rule ${name}`;

// Cursor reads `globs:` as one comma-separated line, so a pattern that holds a comma cannot be written.
export const GLOB_JOIN = ', ';
export const GLOB_SEPARATOR = ',';

export const BOM = '\ufeff';

// The stamp line that records each `.mdc` file the stack wrote: `cursor-rules: <name>=<sha256 hex>,...`.
export const RECORD_KEY = 'cursor-rules';

// The run's choice for the files: Cursor is picked, Cursor is not picked (`Agents` saved without it), or an uninstall.
export const MODE = { picked: 'picked', unpicked: 'unpicked', uninstall: 'uninstall' } as const;

// What the ownership plan says to do with one file.
export const ACTION = { none: 'none', write: 'write', keep: 'keep', claim: 'claim', remove: 'remove', drop: 'drop', tell: 'tell', unread: 'unread' } as const;

// The state of the file at a rule's name, as the effects module read it.
export const FILE_KIND = { absent: 'absent', link: 'link', other: 'other', unreadable: 'unreadable', file: 'file' } as const;

// The reason a removal gives in the run's log.
export const REMOVED_WHY = {
    unpicked: 'this project no longer holds the rule',
    comma: 'a paths pattern holds a comma, so the session start sends its text',
    notPicked: 'Cursor is not picked here (Agents)',
    rewriteFailed: 'its rewrite failed, so the session start sends the rule\'s text',
} as const;

export const HASH_ALGORITHM = 'sha256';
export const HASH_ENCODING = 'hex';

// The folders the pass makes, as the stamp's `created-dirs` names them (relative to the project, with '/').
export const FOLDER_CURSOR = '.cursor';
export const FOLDER_RULES = '.cursor/rules';

// The `told-tracked` entries of this pass: a rule file kept as the user's, and a link on the way to the folder.
export const TOLD = { kept: (name: string): string => `cursor-rule:${name}`, link: 'cursor-rules:link' } as const;

// A temp file of a write sits beside its target and takes this suffix, so a killed run leaves no half file at the target.
export const TEMP_SUFFIX = '.alfred-tmp';

// A name joins a path only when none of these is in it: a separator, a comma, an equals sign, a colon, a control character, '..', a leading dot.
export const UNSAFE_NAME = /[/\\,=:\u0000-\u001f\u007f]|\.\.|^\./;

// The shape of an item name in the stamp (ITEM_NAME in install/stamp-items.mts, kept here because that module reads the disk): lowercase
// letters, digits, dot, underscore and hyphen, starting with a letter or digit. A name outside it is never joined to a path.
export const ITEM_NAME = /^[a-z0-9][a-z0-9._-]*$/;

// A Windows device name, with or without an extension, in any case: a file of that name opens the device.
export const WINDOWS_DEVICE = /^(con|conin\$|conout\$|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export const ABSENT_CODE = 'ENOENT';
// A folder that still holds a file: left in place without a word.
export const NOT_EMPTY_CODES: readonly string[] = ['ENOTEMPTY', 'EEXIST'];

export const WHY_KEPT = {
    link: 'it is a link',
    other: 'it is not a regular file',
    unmarked: 'it has no alfred-code marker, so it is yours',
    edited: 'its text was edited, so it is yours',
} as const;

export const FILE_PATH = (name: string): string => `.cursor/rules/${name}.mdc`;

export const LOG = {
    written: (name: string): string => `cursor rule written: ${FILE_PATH(name)}`,
    updated: (name: string): string => `cursor rule updated: ${FILE_PATH(name)}`,
    removed: (name: string, why: string): string => `cursor rule removed: ${FILE_PATH(name)} - ${why}`,
    kept: (name: string, why: string): string => `  !! cursor rule kept, yours: ${FILE_PATH(name)} - ${why}`,
    link: (at: string): string => `  !! ${at} is a link - no Cursor rule file is written through it; the session start sends the rules' text`,
    badName: (name: string): string => `  !! cursor rule skipped: ${JSON.stringify(name)} is not a plain rule name`,
    unread: (name: string): string => `  !! cursor rule left: ${FILE_PATH(name)} - it could not be read; nothing changed`,
    storeUnread: (name: string): string => `  !! cursor rule left: ${FILE_PATH(name)} - its store rule could not be read; nothing changed`,
    writeFailed: (name: string, reason: string): string => `  !! cursor rule not written: ${FILE_PATH(name)} - ${reason}; the session start sends the rule's text`,
    rewriteFailed: (name: string, reason: string): string => `  !! cursor rule not rewritten: ${FILE_PATH(name)} - ${reason}`,
    removeFailed: (name: string, reason: string): string => `  !! cursor rule not removed: ${FILE_PATH(name)} - ${reason}; the next run tries again`,
    outside: (at: string): string => `  !! ${at} resolves outside the project - no Cursor rule file is written`,
    noRules: '  !! the rules this project holds could not be read - the Cursor rule files stay as they are',
    noRoot: '  !! the project folder could not be resolved - the Cursor rule files stay as they are',
    badFolder: (at: string, reason: string): string => `  !! ${at} could not be used (${reason}) - the Cursor rule files stay as they are`,
    folderKept: (at: string, reason: string): string => `  !! ${at} could not be removed: ${reason}`,
} as const;
