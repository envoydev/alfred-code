// The commit gate's wip pass: its named values (stack-auto-run plan, task 4).

// The ledger row a pass leaves: a probe, never a block.
export const WIP_PASS_KIND = 'wip-pass';
export const WIP_PASS_REASON = 'probe: a wip commit passed on a recorded wip branch';
// A wip commit opens with this, and carries its message in `-m <value>` pairs alone.
export const WIP_SUBJECT_PREFIX = 'wip:';
export const MESSAGE_FLAG = '-m';
// The one call that may stand beside the commit, and what a word of it may not hold: a glob or backslash, a pathspec with magic
// (it opens with a colon), a flag, or a folder spelling (it ends in a slash).
export const ADD_SUB = 'add';
export const ADD_PATH_BAD = /[*?[\\]|^[:-]|[\\/]$/;
export const END_OF_OPTIONS = '--';
// Every command word of the command is this one.
export const GIT_WORD = 'git';
// Text that moves git to another repository or another config: a GIT_ variable anywhere in the command.
export const GIT_ENV_RE = /\bGIT_[A-Z_]+/;
// The text from a call's `git` word to its verb: the word and spaces, no global option.
export const DIRECT_VERB_RE = /^git\s+$/;
