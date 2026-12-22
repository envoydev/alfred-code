import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);

const SQLITE_VALUE_OPTIONS = new Set(['-cmd', '-init', '-separator', '-newline', '-nullvalue', '-vfs', '-mmap', '-pagecache', '-lookaside', '-maxsize', '-nonce', '-afl']);
const SQLITE_READ_ONLY_OPTION = /^--?readonly$/;
const SQLITE_MEMORY_DATABASE = /^(?::memory:|)$/;
const SQLITE_URI_PREFIX = /^file:/i;
const SQLITE_READ_ONLY_QUERY = /(?:^|&)(?:mode=ro|immutable=1)(?:&|$)/;
export const INTERPRETER_SHELL_FAMILY = 'shell';
// The options that take the next word as their value, per interpreter: `-e` is code to node, ruby and perl but errexit
// to a shell, and `-E` ignores the environment in python. A word after a switch is then still a script.
export const INTERPRETER_VALUE_OPTIONS = Object.freeze({
  python: new Set(['-c', '-m', '-W', '-X']),
  node: new Set(['-e', '-p', '-r', '--eval', '--print', '--require', '--import', '--input-type']),
  ruby: new Set(['-e', '-r', '-I']),
  perl: new Set(['-e', '-E', '-m', '-M', '-I']),
  [INTERPRETER_SHELL_FAMILY]: new Set(['-c', '-o']),
});

// The project root is CLAUDE_PROJECT_DIR (the harness sets it for every hook). Without it - a
// manual wiring, a test - the nearest ancestor of the session cwd holding a .git is the root,
// because the cwd itself may be a SUBDIRECTORY the session cd-ed into, and taking that as the
// root called the project's own sibling folder 'outside' (reproduced).
export function nearestRepoRoot(dir: string): string | null {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const parent = path.dirname(d);
    if (parent === d) return null;
    d = parent;
  }
  return null;
}
export const HOME = os.homedir() || '';
// macOS gives every path a second spelling through the data volume's firmlink: `/System/Volumes/Data/Users/x` is `/Users/x`, and realpath keeps the one it is given.
// One fixed prefix, no resolver (whole-branch review I2): the compare of a target with an allowed folder, and the refusal rule for a key entry (layout-variables-json.mts
// has the same three lines for its own pure rule), both read the plain spelling.
const DATA_ALIAS = '/System/Volumes/Data';
export const withoutDataAlias = (p: string): string => (process.platform === 'darwin' && (p === DATA_ALIAS || p.startsWith(`${DATA_ALIAS}/`)) ? p.slice(DATA_ALIAS.length) || '/' : p);
// `~\\x` is the Windows spelling of the same thing, and ALFRED_CODE_ALLOW_WRITE_OUTSIDE or the AllowWriteOutside key is
// where a user writes one by hand - unexpanded, the allowance stays a literal `~...` string,
// matches no path, and the tree the project genuinely owns is blocked (measured on windows-latest).
export const expandTilde = (p: string): string => (p === '~' || p.startsWith('~/') || (process.platform === 'win32' && p.startsWith('~\\')))
  && HOME ? path.join(HOME, p.slice(1)) : p;
// The memory folder the user's own settings name outside the account dir (the managed or account settings.json, or a
// settings.local.json git does not track - never a file a clone can carry), whatever the switch says - unless it holds
// the project or the home folder, which would swallow the gate (the containment rule above).
// Claude Code's own test (permissions docs, 'When your local settings file needs trust'): a file git tracks, or one under
// a symlinked `.claude`, is the repository's - and so is one in a repository nested at `.claude` (a submodule). Untracked
// = a plain file in a real `.claude` and git answering 'no match' (exit 1) with no inherited GIT_* variable steering it;
// a tracked or staged file, no git or a timeout trusts nothing. Asked only when that file holds a valid setting the
// managed ones do not override.
export function untrackedLocal(file: string): boolean {
  const dir = path.dirname(file);
  const claude = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!claude || !claude.isDirectory() || fs.existsSync(path.join(dir, '.git'))) return false;
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  try { return (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).localGitStatus(file) === 1; } catch { return false; }
}
// What a target does to a record: `remove` (rm, rmdir, a move's source, PowerShell's remove and move), `into` (a copy or
// move destination) or a plain write.
export const recordKind = (what: string, verb?: unknown): 'into' | 'remove' | null => (what === 'a copy/move destination' ? 'into'
  : what === 'a move OUT of another project' || /^(?:rm|rmdir|rimraf|move-item|mi|move)$/i.test(String(verb || '')) ? 'remove' : null);
// The descriptions and verbs of an act that only writes or copies content in. Every other kind - a removal, a move out, a
// truncate, a git, interpreter or database write - can discard work.
const CONTENT_WRITE_WHAT = /^(?:a shell redirection|a `(?:tee|sponge)` write|an in-place edit|a copy\/move destination|(?:Write|Edit|MultiEdit|NotebookEdit) of a file|(?:write_file|edit_file|append_file|create_directory) of a (?:file|folder)|(?:move_file|copy_file) to a destination)$/;
const CONTENT_WRITE_VERB = /^(?:mkdir|touch|set-content|add-content)$/i;
export const writesContent = (what: string, verb?: unknown): boolean => CONTENT_WRITE_WHAT.test(what) || CONTENT_WRITE_VERB.test(String(verb || ''));
// The database a `sqlite3` call opens: the first word that is no option (a value option takes the word after it). `{ path,
// readOnly }`, or null for `:memory:`, a temporary database and a call that names none. A `file:` URI is read down to its
// path; `-readonly`, `mode=ro` and `immutable=1` make the open a read, which this half leaves to the read half.
export function sqliteTarget(argv: string[]): { path: string, readOnly: boolean } | null {
  let readOnly = false;
  for (let at = 0; at < argv.length; at++) {
    const word = (argv[at] as string);
    if (word === '--') return databaseOf(argv[at + 1], readOnly);
    if (!word.startsWith('-')) return databaseOf(word, readOnly);
    if (SQLITE_READ_ONLY_OPTION.test(word)) readOnly = true;
    else if (SQLITE_VALUE_OPTIONS.has(word.replace(/^--/, '-'))) at++;
  }
  return null;
}
function databaseOf(word: unknown, readOnly: boolean): { path: string, readOnly: boolean } | null {
  if (typeof word !== 'string' || SQLITE_MEMORY_DATABASE.test(word)) return null;
  if (!SQLITE_URI_PREFIX.test(word)) return { path: word, readOnly };
  const [location, query = ''] = word.replace(SQLITE_URI_PREFIX, '').split('?', 2);
  const filePath = (location as string).replace(/^\/\/[^/]*(?=\/)/, '');
  let decoded = filePath;
  try { decoded = decodeURIComponent(filePath); } catch { /* the path as written */ }
  if (SQLITE_MEMORY_DATABASE.test(decoded)) return null;
  return { path: decoded, readOnly: readOnly || SQLITE_READ_ONLY_QUERY.test(query) };
}
