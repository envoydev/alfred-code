// shell-writes.mts - what a shell command WRITES, read from its literal text. Shared by every hook that reads a shell
// command - the shell guards and their dispatcher, the session hooks, and guard-stop-contract's done gate (which
// counts a target inside the project as a source edit). A module, copied beside the hooks on the copy route and never
// wired (the fresh-session.mts pattern): each reader loads it from its own directory, so the plugin cache and a copied
// install find it the same way.
// It only PARSES - it never resolves a path against a root or decides anything. The targets come
// back in the order the command runs them.
//
// EVERY PARSER HERE IS LINEAR (2.1.6 re-verify 3 R3-M3, R3-M4). The text is walked ONCE into words and operators
// (parseShell), and each rule reads the words of the command it belongs to - no regex scans from a command position,
// and no regex holds a quantified group with another unbounded quantifier inside it (tests/shell-writes-budget.test.mts
// checks every literal). The regexes this replaced were quadratic on shapes real scripts carry - a comment block, a
// `$((y<<shift))`, a heredoc opener with no terminator, nested `cd`s, a run of redirects - and the git option regexes
// backtracked exponentially: 36 x ' -c' before a push took 67s, 24 x ' --git-dir' timed out, and on a hook timeout
// the call is never judged. What is read is also bounded: the scan budget (hook-prelude.mts, the one home) caps the
// bytes a scan reads - a count of work, never time - and the depth of scripts nested in scripts; past it the rest is
// UNREAD, and every caller judges unread text conservatively - the cross-project guard asks, the commit guard gates.
import './hook-prelude.mts';
export type * from './shell-writes-types.mts';
export { SHELL_TOOLS, isShellTool, MOUNT_RE, nativePath, resolveOn, homeDir, TOO_MANY_TARGETS, FOLLOWS_AND_WRITES, PRINT_VERBS, UNKNOWN_WRITE } from './shell-writes-constants.mts';
export { heredocsOf, heredocBody, heredocVerbatim, heredocSubstitutions, blankHeredocs, blankComments, quotedSpans, unquote, isVar, shellWords, dequote } from './shell-writes-quote.mts';
export { WRAPPERS, RUN_TOOLS } from './shell-writes-words-constants.mts';
export { parseShell, groupsAsCuts } from './shell-writes-walk.mts';
export { commandIndex } from './shell-writes-command-index.mts';
export { anchorAt } from './shell-writes-anchor.mts';
export { callWords, splitsUnquoted } from './shell-writes-bodies.mts';
export { gitMutates, gitCalls, commandWords } from './shell-writes-rules.mts';
export { PS_COPY } from './shell-writes-verbs-constants.mts';
export { tarPlan, unzipPlan, copyPlan, psCopyPlan } from './shell-writes-verbs.mts';
export { codeStrings, runtimeScripts, printedFiles } from './shell-writes-interp.mts';
export { newRun } from './shell-writes-effects.mts';
export { shellVars } from './shell-writes-vars.mts';
export { expandGitAliases } from './shell-writes-alias.mts';
export { failedRead } from './shell-writes-git.mts';
export { sensitiveRuns, carriedScripts } from './shell-writes-carry.mts';
export { gitText } from './shell-writes-git-text.mts';
export { scanShell } from './shell-writes-scan.mts';
