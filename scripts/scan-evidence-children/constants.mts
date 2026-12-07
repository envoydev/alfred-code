// scan-evidence --children: the named values of the child-root scan.

export const FLAG_CHILDREN = '--children';
// The value that names no child: the root is read alone. An empty value never passes the run-dir gate, so this word stands for it.
export const NONE = 'none';
// The `root:` block's line for each project read as a child, then the project's folder.
export const CHILD_LINE = 'child: ';
export const ROW_OK = 'ok';
// The `subtree()` depth of a direct child of the root.
export const DIRECT_DEPTH = 1;
export const LIST_SEPARATOR = ',';
export const PATH_SEPARATOR = '/';
export const HIT_PRESENT = ' present';
export const HIT_IN = ' in ';
