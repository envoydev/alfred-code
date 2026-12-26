// The named values of stamp-docs-root.js.
/** The stamp line of the rule, its value between the two groups. */
export const STAMP_RE = /(This install's root: `)[^`]*(`)/;
export const RULE_FILE = 'alfred-docs-root.md';
/** The rule's entry in the stamp's `library-rules:` line. */
export const LIBRARY_RULES = /^library-rules: (.*)$/m;
export const RULE_HASH = /(^|,)alfred-docs-root=[^,]*/;

export const CLAUDE_DIR_FLAG = '--claude-dir';
export const REPROBE_FLAG = '--reprobe-versioning';
export const SEED_FLAG = '--seed-versioning';

/** The domain that needs no watch.json. */
export const ARCHITECTURE = 'architecture';
