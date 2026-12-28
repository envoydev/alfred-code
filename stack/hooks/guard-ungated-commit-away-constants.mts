// guard-ungated-commit-away-constants.mts - the words of the typed `auto-run on away` route and the closed shape a call may take under it.
// What the hook is for: see guard-ungated-commit-command.mts.

// The receipt's word for local commits under a typed `auto-run on away`: the switch as the user can type it, nothing around it.
export const AWAY_WORDS = /^\/?(?:alfred-code:mode:)?auto[- ]run on away\.?$/i;
// A no to commits as a noun, which the act readers do not take for a refusal: it holds under the word until a later consent. The noun counts where it
// ends its sentence or a time word follows ('no commits for now'), so 'no commit message needs a ticket' is no refusal.
const NOUN_END = String.raw`(?=[ \t]*(?:$|[.!?;:,)\n]|- |(?:for\s+now|yet|please|today|until)\b))`;
const HELD_BACK = String.raw`no\s+(?:more\s+)?commits?|commit\s+nothing|stop\s+committing|(?:hold\s+(?:off\s+(?:on\s+)?)?|skip\s+|avoid\s+(?:making\s+)?)(?:(?:the|all|any)\s+)?commit(?:s|ting)?`;
const PUT_OFF = String.raw`commits?\s+(?:can|should|must)\s+wait\b|leave\s+(?:(?:the|all)\s+)?commit(?:s|ting)\s+(?:to|for)\s+me\b`;
export const AWAY_NO_COMMITS = new RegExp(String.raw`\b(?:(?:${HELD_BACK})${NOUN_END}|${PUT_OFF})`, 'i');

// The line behind a refusal of the shape: what to write instead.
export const AWAY_WRITE_THIS = "Write: git add <paths> && git commit -m '<message>' (or -F - <<'E'), single quotes, no redirect, pipe, variable or glob; run tests in a call of their own";
// bash 3.2 ends a `"$(cat <<'E'` at a `)` in the body, so a quote, `$` or backtick behind one would run
export const PAREN_THEN_LIVE = /\)[\s\S]*["$`]/;
// a `cd` target the shell looks up in CDPATH: a relative one not led by `.` or `..`
export const CDPATH_SEARCHED = /^(?!\.\.?(?:[\\/]|$))/;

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
