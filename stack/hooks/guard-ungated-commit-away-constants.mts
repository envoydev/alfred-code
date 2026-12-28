// guard-ungated-commit-away-constants.mts - the words of the typed `auto-run on away` route and the closed shape a call may take under it.
// What the hook is for: see guard-ungated-commit-command.mts.

// The receipt's word for local commits under a typed `auto-run on away`: the switch as the user can type it, nothing around it.
export const AWAY_WORDS = /^\/?(?:alfred-code:mode:)?auto[- ]run on away\.?$/i;
// A no to commits as a noun, which the act readers do not take for a refusal: it holds under the word until a later consent.
export const AWAY_NO_COMMITS = /\bno\s+(?:more\s+)?commits?\b|\bcommit\s+nothing\b|\bhold\s+(?:off\s+(?:on\s+)?)?(?:the\s+|all\s+|any\s+)?commit(?:s|ting)?\b|\bstop\s+committing\b/i;

// A character a shell takes as itself outside quotes. `~` is read so only past a word's start.
export const PLAIN_CHAR = /[\p{L}\p{N}_./:=,@%+^~-]/u;
// PowerShell ends a quoted string at a typographic quote too.
export const SMART_QUOTE = /[‘-‟]/;
export const HEREDOC_OPEN = /^<<[ \t]*(?:'([A-Za-z_]\w*)'|"([A-Za-z_]\w*)")/;
export const HEREDOC_MESSAGE = /^"\$\(cat <<[ \t]*'([A-Za-z_]\w*)'\n/;
export const HEREDOC_MESSAGE_END = /^[ \t]*\)"/;

// What may stand beside the commit: reads that change nothing, `cd`, `git add` and `git commit`.
export const READ_PROGRAMS: ReadonlySet<string> = new Set(['echo', 'cat', 'ls', 'grep', 'head', 'tail', 'wc']);
export const READ_SUBCOMMANDS: ReadonlySet<string> = new Set(['status', 'diff', 'log', 'show', 'rev-parse']);
// git's options of those reads that write a file or run a program, by any spelling git takes for them
export const READ_WRITES = /^--(?:ou|ex|op)/;
export const ADD_FLAGS: ReadonlySet<string> = new Set(['-A', '--all', '-u', '--update', '-v', '--verbose', '-f', '--force']);
// `git commit`'s options by their whole names: an abbreviation, `--no-verify` and `-n` are not among them.
export const COMMIT_LONG_FLAGS: ReadonlySet<string> = new Set(['--all', '--amend', '--no-edit', '--quiet', '--verbose', '--signoff', '--only', '--include', '--allow-empty']);
export const COMMIT_LONG_VALUES: ReadonlySet<string> = new Set(['--message', '--file', '--author', '--date']);
export const COMMIT_SHORT_FLAGS = /^[aqvsoi]*/;
