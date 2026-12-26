// shell-writes-git.mts - the git word reader and its cache, and the failed-read answer the git guards judge.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import fs from 'node:fs';
import { shellWritesState } from './shell-writes-state.mts';
import type { GitText, Parsed } from './shell-writes-constants.mts';
import { parseShell, type Tok } from './shell-writes-walk.mts';

// ---- the git text the git guards judge (2.1.6 seam review M3) -----------------------------------------------------
// `gitText` in shell-writes.mts is the ONE reader of a command for every guard that judges a git call (commit, push, force-push, the rm guard's git half):
// git aliases expanded in place, every script the command hands a shell (`sh -c`, `eval`, a heredoc, a here-string, a script
// FILE, an `if` / `for` body already parsed as ordinary commands) appended after a newline with its aliases expanded, all
// inside ONE scan budget, then parsed once. `calls` are its git calls; `callDir(call)` is the directory a call runs in (its
// piece's cwd moved by every cd before it there, then its own `-C` chain; a cd it cannot follow leaves the piece's cwd);
// `unreadAt` is the first place the read stopped short (an alias git could not answer, text past the budget or the depth
// that still names git) or -1, which each caller judges its own conservative way. A script `curl` prints does not exist
// when a guard runs, so the call is judged on what it names.
export const NAMES_GIT = /g[\\'"]*i[\\'"]*t/i;
// A text that names git as a word - a command or a path ending in one - once its substitutions, quotes and backslashes
// are taken out: a read-only `$(git rev-parse ...)` in it, a `github` or a `.git` folder is no git word (the thirteenth
// review: `"$HOME/github/x.sh"` and `ROOT=$(git rev-parse --show-toplevel); "$ROOT/t.sh"` were asked on).
const GIT_WORDS = new Map<string, boolean>();
let gitWordsHeld = 0;
const GIT_VALUE = /^\s*(?:\S*[\\/])?git(?:\.exe)?\s+(?:-C\s+\S+\s+)?(?:rev-parse|symbolic-ref|merge-base|ls-files|branch\s+--show-current)\b/i;
export function gitWord(text: unknown): boolean {
  const key = String(text);
  if (GIT_WORDS.has(key)) return GIT_WORDS.get(key) as boolean;
  // a parameter's operator (`${x:-`, `${y:=`) is no part of the word after it (review 14, 1: `${x:-${y:-git}} reset`)
  // ... and the name before it stays (review 15, 2: `${GIT:-true}`), the subscript bounded (review 15, 4: an unclosed
  // `${a[` rescanned the rest of the text)
  let t = key.replace(/\$\{([A-Za-z_]\w*)(?:\[[^\]\n]{0,64}\])?:?[-=+?]/g, ' $1 ');
  // a substitution that asks git for a path or a ref alone (`$(git rev-parse --show-toplevel)`) prints a value, never
  // git's name; any other keeps its words, so `$(command -v git)`, `$(which git)`, `$(echo git)` (review 14, 1) and
  // `$(git --version | cut -d' ' -f1)` (review 15) name git
  // - judged one pipeline segment at a time, its redirections to /dev/null or a descriptor dropped, so a fallback or a
  // filter beside it (`|| pwd`, `| tr -d '\r'`) keeps its own words and drops none of git's (review 16, 1)
  const inner = (m: string, a: string | undefined, b: string | undefined): string => {
    const body = ((a !== undefined ? a : b) as string).replace(/\d*>&\d+|\d*>>?[ \t]*\/dev\/null/g, ' ');
    return ` ${body.split(/\|\|?|&&?|;|\n/).map((sg) => (GIT_VALUE.test(sg) && !/--(?:sq-quote|parseopt|format|pretty)|\sgit\b/i.test(sg.replace(GIT_VALUE, '')) ? ' ' : sg)).join(' ')} `;
  };
  for (let n = 0; n < 8 && /\$\(|`/.test(t); n++) t = t.replace(/\$\(([^()]*)\)|`([^`]*)`/g, inner);
  t = t.replace(/[\\'"]/g, '');
  // a git program by its path (`$(git --exec-path)/git-push`) too
  const v = /(?:^|[^\w.-])git(?:$|[^\w.-])/i.test(t) || /(?:^|[\/\s])git-[a-z]/i.test(t);
  if (gitWordsHeld + key.length > 4194304) { GIT_WORDS.clear(); gitWordsHeld = 0; } // a cache of at most 4 MB of keys
  GIT_WORDS.set(key, v);
  gitWordsHeld += key.length;
  return v;
}
export const namesGit = (file: string): boolean => {
  try { return fs.statSync(file).size > 64 * 1024 * 1024 || NAMES_GIT.test(fs.readFileSync(file, 'latin1')); } catch { return true; }
};
// The read a failure leaves: every word unread, `failed` naming the error - the force-push guard, which leaves unread text
// alone by design, blocks on it when the text names a push (review 15, 7)
export function failedRead(raw: unknown, cwd: string, e: unknown): GitText {
  shellWritesState.bashReading = false;
  shellWritesState.readingsDiffer = false;
  let command = '';
  try { command = String(raw || ''); } catch { /* an unprintable value */ }
  return { command, parsed: parseShell(''), calls: [], regions: [], unreadAt: 0, callDir: () => cwd || null, literalAt: () => null, vars: null, orderOf: () => 0, failed: String((e && (e as { message?: unknown }).message) || e) };
}
// Where the subshell holding the command at `at` closes (undefined at the top level).
export function enclosingEnd(P: Parsed, at: number, closesOf: Map<number, number | undefined>): number | undefined {
  if (closesOf.has(at)) return closesOf.get(at);
  for (const cmd of P.cmds) for (const c of cmd.cands) if ((cmd.words[c.at] as Tok).s === at) return cmd.end;
  return undefined;
}
