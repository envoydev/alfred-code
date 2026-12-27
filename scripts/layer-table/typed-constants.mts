// typed-constants.mts - the named values of the typed walk (typed.mts): the commands it holds, the calls it reads and the words of uninstall's own ask.
/** A typed setup command that writes, and its name; the words after it follow. */
export const CONSENT_WALKS = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?(?:<command-name>)?\/alfred-code:(init|configure|update|validate|uninstall)(?![\w:-])(?:<\/command-name>)?/;
/** What ends a typed walk: `/clear`, and a setup command of this plugin - the five above open a walk of their own, so `status` is the one left. Any other slash command is passed over. */
export const WALK_END = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?(?:<command-name>)?\/(?:clear|alfred-code:status)(?![\w:-])/;
export const TYPED_CALL_RE = /typed-selection\.js\b/;
export const CONSENT_FLAG_RE = /--(agreed|refused)(?:=|\s+)["']?([a-z]+)/g;
export const WORDS_RE = /--words(?:=|\s+)(?:"([^"]*)"|'([^']*)'|(?=[^"'\s])([^\s;|&]+))/g;
/** What a call of the line carries, and the reader of one answer (`typed-selection.js answer`) does not. */
export const WORDS_FLAG = '--words';
export const ACCEPTED_FLAG = '--accepted';
export const SELECTION_FLAG = '--selection';
export const APPLY_PLAN_RE = /apply-plan\.js["']?\s+plan\b/;
export const APPLY_FINAL_RE = /apply-plan\.js["']?\s+final\b/;
/** The one confirmation of a typed uninstall (setup-plugin/commands/uninstall.md) and the option that agrees. */
export const REMOVE_ASK = /^\s*Remove \d+ items? from this project\? /;
export const REMOVE_PICK = /^Remove these\b/;
export const NO_VALVE = 'This hold does not give up. Only the user lifts it: an answer to the question, or `guard-layer-table` in ALFRED_CODE_HOOKS_OFF.';
