// The wip branch name shape. Task 4 of the stack auto-run plan fills this engine file; the permission-park shell
// rules and the commit gate import it from here, never the reverse, since the plugin route copies only the engines.

// A branch the stack makes for a failed step's work: `wip/` and one or more name parts of letters, digits, dot, dash.
export const WIP_BRANCH_RE = /^wip\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
