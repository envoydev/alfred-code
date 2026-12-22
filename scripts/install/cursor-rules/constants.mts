// The named values of the Cursor rule files (install/cursor-rules/).
import type { AgentsChoice } from '../agents-step.mts';
import { OUTSIDE_WHY } from '../nested-constants.mts';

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
    comma: 'a paths pattern holds a comma or the text is over 64 KiB, so no file can carry it and the session start sends its text',
    notPicked: 'Cursor is not picked here (Agents)',
    rewriteFailed: 'its rewrite failed, so the session start sends the rule\'s text',
    uninstall: 'the install is removed',
} as const;

export const HASH_ALGORITHM = 'sha256';
export const HASH_ENCODING = 'hex';

// The folders the pass makes, as the stamp's `created-dirs` names them (relative to the project, with '/').
export const FOLDER_CURSOR = '.cursor';
export const FOLDER_RULES = '.cursor/rules';

// The `told-tracked` entries of this pass: a rule file kept as the user's, and a link on the way to the folder.
// `linkUnpicked`: the link line of a run that leaves Cursor out, its own entry so a switch of mode never hides the other line.
// `dir`: the `.cursor` folder that stays because it holds the user's files, said once.
export const TOLD = { kept: (name: string): string => `cursor-rule:${name}`, link: 'cursor-rules:link', linkUnpicked: 'cursor-rules:link-unpicked', dir: 'cursor-rules:dir' } as const;

// A temp file of a write sits beside its target and takes this suffix, so a killed run leaves no half file at the target.
// One value for every writer: the shared ignore-file module's.
export { TEMP_SUFFIX, ABSENT_CODE } from '../../core/ignore-file-constants.mts';

// A name joins a path only when none of these is in it: a separator, a comma, an equals sign, a colon, a control character, '..', a leading dot.
export const UNSAFE_NAME = /[/\\,=:\u0000-\u001f\u007f]|\.\.|^\./;

// The shape of an item name in the stamp (ITEM_NAME in install/stamp-items.mts, kept here because that module reads the disk): lowercase
// letters, digits, dot, underscore and hyphen, starting with a letter or digit. A name outside it is never joined to a path.
export const ITEM_NAME = /^[a-z0-9][a-z0-9._-]*$/;

// A Windows device name, with or without an extension, in any case: a file of that name opens the device.
export const WINDOWS_DEVICE = /^(con|conin\$|conout\$|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

// A folder that still holds a file: left in place without a word.
export const NOT_EMPTY_CODES: readonly string[] = ['ENOTEMPTY', 'EEXIST'];

export const WHY_KEPT = {
    link: 'it is a link',
    other: 'it is not a regular file',
    unmarked: 'it has no alfred-code marker, so it is yours',
    edited: 'its text was edited, so it is yours',
    unrecorded: 'the stamp does not record it, so it stays',
    differs: 'its text differs from the stamp\'s recorded hash (an edit, or a record gone stale), so it stays',
    folderLink: 'it is a link, so nothing is removed through it',
    folderOutside: 'it resolves outside the project, so nothing is removed through it',
    folderOther: 'it is not a folder, so nothing is removed through it',
    folderUnread: 'it could not be looked at, so nothing is removed through it',
} as const;

export const FILE_PATH = (name: string): string => `.cursor/rules/${name}.mdc`;

// A local install's `.git/info/exclude` lines: the comment that marks a pair, and the git calls' time limit.
export const EXCLUDE_COMMENT = '# alfred-code: a local install\'s Cursor rule file';
export const GIT_TIMEOUT_MS = 10000;
export const GIT_ARGS = {
    inside: ['rev-parse', '--is-inside-work-tree'],
    exclude: ['rev-parse', '--git-path', 'info/exclude'],
    prefix: ['rev-parse', '--show-prefix'],
    dirs: ['rev-parse', '--git-dir', '--git-common-dir'],
} as const;
// A character that cannot sit in one exclude line.
export const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
// A character a gitignore pattern reads as a glob or an escape: it gets a backslash in the project's prefix.
export const GLOB_CHARACTERS = /[\\*?[]/g;

// The kind a report names these files by, and the run's `--agents` source that can fail to be saved.
export const REPORT_KIND = 'cursor-rule';
export const AGENTS_FLAG_SOURCE = '--agents' satisfies AgentsChoice['source'];
export const AGENTS_DEFAULT_SOURCE = 'default - both' satisfies AgentsChoice['source'];

// A developer's own Cursor choice writes only past an untracked stamp: the record of what it wrote must not land in the team's file.
export const TRACKED_STAMP = Object.freeze({
    written: 'agents: cursor is yours here, but .claude/alfred-code.stamp is tracked, so no Cursor rule file is written for it',
    removed: 'agents: cursor is left out for you here, but .claude/alfred-code.stamp is tracked, so no Cursor rule file is removed for it',
});
// The developer's served value is unknown (agents-mine.mts AgentsDoubt), so the pass is skipped whole.
export const DOUBT_LINE = Object.freeze({
    git: 'agents: git could not say whether variables.json is the team\'s here, so the Cursor rule files stay as they are',
    local: 'agents: .claude/settings.local.json cannot be read, so your own choice is unknown and the Cursor rule files stay as they are',
});
// A git index lookup of one path: status 0 tracked, 1 untracked, any other answer is read as tracked.
export const GIT_TRACKED_ARGS = (rel: string): readonly string[] => ['ls-files', '--error-unmatch', '--', rel];
export const UNTRACKED_STATUS = 1;
// What git says, in the C locale, where the folder is no repository: the one failure of the repository probe read as 'not tracked'.
export const NOT_A_REPOSITORY = /not a git repository/i;
export const C_LOCALE = { LC_ALL: 'C', LANGUAGE: 'C' } as const;
export const LOCAL_SCOPE = 'local';

export const LOG = {
    notSaved: (flag: string): string => `cursor rules: ${flag} was not saved this run - the Cursor rule files stay as they are`,
    summary: (written: number, updated: number, removed: number): string => `cursor rules: .cursor/rules - written ${written}, updated ${updated}, removed ${removed}`,
    written: (name: string): string => `cursor rule written: ${FILE_PATH(name)}`,
    updated: (name: string): string => `cursor rule updated: ${FILE_PATH(name)}`,
    removed: (name: string, why: string): string => `cursor rule removed: ${FILE_PATH(name)} - ${why}`,
    kept: (name: string, why: string): string => `  !! cursor rule kept, yours: ${FILE_PATH(name)} - ${why}`,
    link: (at: string): string => `  !! ${at} is a link - no Cursor rule file is written through it; the session start sends the rules' text`,
    linkUnpicked: (at: string): string => `  !! ${at} is a link - the stack's Cursor rule copies behind it stay; nothing is removed through it`,
    badName: (name: string): string => `  !! cursor rule skipped: ${JSON.stringify(name)} is not a plain rule name`,
    unread: (name: string): string => `  !! cursor rule left: ${FILE_PATH(name)} - it could not be read; nothing changed`,
    trackedUnknown: (name: string): string => `  !! cursor rule left: ${FILE_PATH(name)} - git could not say whether it is tracked; nothing changed`,
    storeUnread:(name: string): string => `  !! cursor rule left: ${FILE_PATH(name)} - its store rule could not be read; nothing changed`,
    writeFailed: (name: string, reason: string): string => `  !! cursor rule not written: ${FILE_PATH(name)} - ${reason}; the session start sends the rule's text`,
    rewriteFailed: (name: string, reason: string): string => `  !! cursor rule not rewritten: ${FILE_PATH(name)} - ${reason}`,
    removeFailed: (name: string, reason: string): string => `  !! cursor rule not removed: ${FILE_PATH(name)} - ${reason}; the next run tries again`,
    outside: (at: string): string => `  !! ${at} resolves outside the project - no Cursor rule file is written`,
    noRules: '  !! the rules this project holds could not be read - the Cursor rule files stay as they are',
    noRoot: '  !! the project folder could not be resolved - the Cursor rule files stay as they are',
    badFolder: (at: string, reason: string): string => `  !! ${at} could not be used (${reason}) - the Cursor rule files stay as they are`,
    excludeFailed: (reason: string): string => `  !! the exclude lines could not be written (${reason}) - git status may show .cursor/rules`,
    folderKept: (at: string, reason: string): string => `  !! ${at} could not be removed: ${reason}`,
    // The lines of uninstall and remove-nested: a kept copy or folder is a plain line, not a `!!` problem.
    keptAt: (name: string, why: string): string => `cursor rule kept: ${FILE_PATH(name)} - ${why}`,
    keptFolder: (at: string, why: string): string => `cursor rule kept: ${at} - ${why}`,
    keptOutside: (at: string): string => `  kept: ${at} - ${OUTSIDE_WHY}`,
    // remove-nested names a local install's exclude line it does not remove (the file is the repository's).
    // An uninstall in a linked worktree: its exclude file is the main checkout's, so the pairs of the copies it removed stay there.
    excludeShared: (lines: string[]): string => `exclude lines left: ${lines.join(', ')} in .git/info/exclude - a linked worktree shares the main checkout's file, so none is taken out; remove them by hand where the main checkout holds no such copy`,
    excludeLeft: (line: string): string => `exclude line left: ${line} in .git/info/exclude - the file is gone; remove the line by hand`,
} as const;
