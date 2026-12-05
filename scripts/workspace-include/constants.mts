// workspace-include: the named values of `workspace.js include`.

export const STATE = Object.freeze({ included: 'included', setAside: 'set-aside', unasked: 'unasked' });
// The `subtree()` row state of a listed child whose folder is gone.
export const ROW_GONE = 'gone';
export const FLAG = Object.freeze({ include: '--include', setAside: '--set-aside', keep: '--keep' });
export const NONE = 'none';
export const STORE_KINDS = Object.freeze(['skill', 'agent', 'rule']);

export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2, locked: 3 });
export const READ = Object.freeze({ off: 'off', notRoot: 'not-a-root', noChildren: 'no-children', garbage: 'garbage', ok: 'ok' });
export const WRITE_WHY = Object.freeze({ locked: 'locked', garbage: 'garbage' });

export const ERROR_PREFIX = '!! workspace: ';
export const LINE = Object.freeze({
    off: 'include: off - ALFRED_CODE_WORKSPACE is 0',
    notRoot: 'include: not a root',
    noChildren: 'include: no children',
    noneAside: 'include: no child set aside',
    unattended: 'unattended: on',
    below: 'below',
});

// The one child path `subtree()` gives the top row, and the one the lists use for it.
export const TOP_RELS = Object.freeze(['', '.']);
export const MIN_BELOW_DEPTH = 2;
// The `subtree()` depth of a joined child of the root.
export const CHILD_DEPTH = 1;

// A kept line: two words, one space. The category and the name are judged by the record's own ignore-entry rule.
export const KEPT_LINE_RE = /^\S+ \S+$/;
export const MARKDOWN_SUFFIX_RE = /\.md$/;
export const MARKDOWN_KINDS = Object.freeze(['agent', 'rule']);

// A root hides a child's copy of a skill under `<child path>:<name>` (the name Claude Code lists it by), and names a link
// in the child's stamp `skills/<name>`.
export const SKILL_KEY_JOIN = ':';
export const SKILL_LINK_PREFIX = 'skills/';
export const REL_JOIN = '/';
export const RULE_CATEGORY = 'rule';
