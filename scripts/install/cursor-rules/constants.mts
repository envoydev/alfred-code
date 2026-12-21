// The named values of the Cursor rule files (install/cursor-rules/).

// The description a rule gets when its own frontmatter has none.
export const DESCRIPTION_FALLBACK = (name: string): string => `alfred-code rule ${name}`;

// Cursor reads `globs:` as one comma-separated line, so a pattern that holds a comma cannot be written.
export const GLOB_JOIN = ', ';
export const GLOB_SEPARATOR = ',';

export const BOM = '\ufeff';

// The stamp line that records each `.mdc` file the stack wrote: `cursor-rules: <name>=<sha256 hex>,...`.
export const RECORD_KEY = 'cursor-rules';
