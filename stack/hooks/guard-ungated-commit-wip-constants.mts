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

// The push check: a push that carries a wip commit onto a branch that is not wip/ (wip-push-gate design, 2026-12-12).
// The git verbs that make or move a branch, besides the history movers the command file already lists.
export const BRANCH_MAKERS = ['checkout', 'switch', 'branch'];
export const REF_MOVERS = ['update-ref'];
// A switch or checkout moves HEAD to another branch unless it makes a branch from HEAD or checks out paths: these flags make a branch, and a `--` starts paths.
export const HEAD_SWITCHERS = ['checkout', 'switch'];
export const BRANCH_CREATE_FLAG = /^(?:-[bBcC]|--create|--force-create|--orphan)$/;
export const PREVIOUS_BRANCH = '-';
// `-` is the previous branch, and `@{-N}` is the Nth one back; a checkout of `.` takes the paths under the current folder.
export const PREVIOUS_BRANCH_REF = /^@\{-\d+\}$/;
export const PREVIOUS_BRANCH_AS_REF = '@{-1}';
export const CURRENT_FOLDER = '.';
// The words of a push's own argv: the flags that name every branch (a tag set is no branch), the flags that delete, the flags that take a value.
export const PUSH_ALL_FLAG = /^--(?:all|branches|mirror)$/;
export const PUSH_DELETE_LONG = '--delete';
// A single-dash word is a cluster of short options, read letter by letter: of git push's short options only `-o` takes a value, and `-d` deletes.
export const SHORT_CLUSTER_RE = /^-[^-]/;
export const SHORT_VALUE_LETTER = 'o';
export const SHORT_DELETE_LETTER = 'd';
export const REPO_FLAG_RE = /^--repo(?:=|$)/;
export const REPO_FLAG = '--repo';
export const REPO_FLAG_EQUALS = '--repo=';
export const PUSH_VALUE_FLAGS = ['-o', '--push-option', '--repo', '--receive-pack', '--exec'];
// The forms a ref word takes: `refs/heads/<name>`, `refs/remotes/<remote>/<name>`, a revision suffix (`~2`, `^`), a tag ref.
export const HEADS_PREFIX = 'refs/heads/';
export const REMOTES_PREFIX_RE = /^refs\/remotes\/[^/]+\//;
export const TAGS_PREFIX = 'refs/tags/';
export const REVISION_SUFFIX_RE = /[~^].*$/;
// A pushed source that names the current commit.
export const HEAD_WORDS = ['HEAD', '@'];
export const HEAD_REF = 'HEAD';
// What the refusal shows of a subject, and the block row's branch names.
export const SUBJECT_SHOWN_MAX = 72;
export const WIP_ONTO_BRANCH = 'wip-onto-non-wip';
export const WIP_MOVER_BRANCH = 'wip-mover-chained';
export const WIP_ONTO_ROUTE = 'push it to a wip/ branch, or reword or squash the wip: commit, then push again';
export const WIP_UNREAD_ROUTE = 'run the push again; where git is older than 2.24, update it';
export const WIP_UNREAD_TEXT = 'Blocked: git push - git cannot read the pushed range, so the guard cannot tell whether it carries a wip: commit onto a branch that is not wip/ (this check needs git 2.24 or later).';
