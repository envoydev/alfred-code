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
} as const;

export const HASH_ALGORITHM = 'sha256';
export const HASH_ENCODING = 'hex';
