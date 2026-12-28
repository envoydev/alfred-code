// guard-protected-force-push-constants.mts - every named value of guard-protected-force-push-command.mts and its parts: the protected
// branches, the options whose next word is a value, the patterns and the bounds. The missing-helper reader's own pattern stays in the
// command file, whose text the rm guard's copy repeats word for word.

export const PROTECTED = ['main', 'master', 'develop'];
export const FORCE_FLAG = /^(?:-f|--force|--force-with-lease|--force-if-includes)(?:=\S*)?$/;
// The options of `git push` whose value is the next word.
export const VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

// `git config`: the options with a value, and the flags and words that set nothing.
export const CONFIG_VALUE_OPTIONS = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment', '--value']);
export const CONFIG_READ_FLAGS = /^(?:--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|--unset|--unset-all|-l|--list|--remove-section|--rename-section|-e|--edit)$/;
export const CONFIG_READ_SUBS = new Set(['get', 'list', 'unset', 'remove-section', 'rename-section', 'edit', 'rename', 'remove']);

// `gh api`: the flags whose value is the next word.
export const GH_API_VALUE = new Set(['-H', '--header', '--input', '-q', '--jq', '-t', '--template', '--hostname', '-p', '--preview', '--cache']);
// A short flag's value joined with `=`, or the flag behind `-i` (gh api's only short flag with no value), as gh reads it.
export const GH_API_SHORT = /^-i*([FHXfpqt])=?([\s\S]*)$/;

// A substitution that asks git for the branch checked out: a whole value, then the same written into a longer word.
const CURRENT_CMD = String.raw`\s*git\s+(?:branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+(?:--short\s+)?HEAD)(?:\s+2>(?:&1|\s*/dev/null))?\s*`;
export const CURRENT_BRANCH = new RegExp(`^"?(?:\\$\\(${CURRENT_CMD}\\)|\`${CURRENT_CMD}\`)"?$`);
export const CURRENT_SUB = new RegExp(`\\$\\(${CURRENT_CMD}\\)|\`${CURRENT_CMD}\``, 'g');

// The words of `git switch` and `git checkout` that name a new branch next, and the options of `git rebase` with a value.
export const SWITCH_NEW = /^(?:-[cCbB]|--create|--force-create|--orphan)$/;
export const REBASE_VALUE = new Set(['--onto', '-s', '--strategy', '-X', '--strategy-option', '-x', '--exec', '-C', '--whitespace', '--empty', '--trailer']);
// The text between two commands where the second runs only once each before it passed, and what may skip a command: an `||` or a `!` before it.
export const ALL_PASSED = /^[^;&|\n]*(?:&&[^;&|\n]*)+$/;
export const MAY_SKIP = /\|\||(?:^|[\s(])!\s/;

export const GIT_TIMEOUT_MS = 5000;
// The most spellings one pushed word is read as, and the most folders walked up to a checkout's top.
export const SPELLINGS_MAX = 64;
export const PARENTS_MAX = 64;
