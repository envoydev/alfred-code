// away-acts-files-constants.mts - the tables and way texts of the data-file, query and discard rows (away-acts-files.mts).
// A flat hook module by contract (HOOK_MODULES).

export const DATA_WHOLE_MAX = 5 * 1024 * 1024;
export const DATA_CHUNK = 64 * 1024;
export const WAY_SIZE = 'Read a part with offset and limit, or count what you need with a script: the file is over 5 MB.';
export const wayQuery = (tokens: readonly string[]): string =>
    `Take out ${tokens.slice(0, 5).map((token) => `'${token}'`).join(', ') || 'the lines of code'} and send it again: the query holds this project's code. The docs page itself is another way.`;
export const DISCARD_VERBS: readonly string[] = ['checkout', 'restore', 'reset', 'clean'];
// The verbs both readers of a command count: the delete guard's and the judge's.
export const DISCARD_COUNTED: readonly string[] = [...DISCARD_VERBS, 'stash', 'branch', 'tag', 'worktree', 'switch'];
export const DISCARD_GLOBALS_OK: readonly string[] = ['-C', '--no-pager'];
// Whole words that pass, by verb: git takes `--har` for `--hard` and `--orph` for `--orphan`, so nothing is matched by its opening.
export const DISCARD_FLAGS: Readonly<Record<string, RegExp>> = {
    checkout: /^(?:-f|-q|--force|--quiet|--detach)$/,
    restore: /^(?:-[qSW]+|--(?:quiet|staged|worktree))$/,
    reset: /^(?:-q|--quiet|--hard)$/,
    clean: /^(?:-(?!.*f.*f)[fdxXqn]+|--(?:force|quiet|dry-run))$/,
};
// What may stand beside a discard: each is known to change no file, so what the judge looks at is what the discard meets, and no
// write passes unseen. `''` is a value given alone.
export const DISCARD_BESIDE:readonly string[] = ['', 'cd', 'echo', 'printf', 'pwd', 'true', 'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'diff', 'stat', 'du', 'test', '[', 'date'];
export const DISCARD_BESIDE_GIT:readonly string[] = ['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files'];
export const DISCARD_GIT_WRITES = /^(?:--out|-O)/;
