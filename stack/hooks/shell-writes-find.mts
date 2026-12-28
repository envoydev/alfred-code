// shell-writes-find.mts - what a `find` deletes or edits under its start points, what a script it runs writes, and what
// a loop or a pipe hands a write, for the scan that asks for it (`finds`). A part of shell-writes.mts, loaded once beside
// it: `writesOf` (shell-writes-rules.mts) calls `findTargets` after its own rules and hands itself in, so the two files
// import each other in one direction.
import path from 'node:path';
import { DOTENV_NAME, PROTECTED_DIRS, PROTECTED_FILES, SETTINGS_FILE } from './permission-park-constants.mts';
import { type Cmd, FOLLOWS_AND_WRITES, MAX_ALL_TARGETS, MAX_TARGETS, TOO_MANY_TARGETS, type WritesOpts, type WriteTarget } from './shell-writes-constants.mts';
import { SHELLS } from './shell-writes-carried.mts';
import { dequote, shellWords } from './shell-writes-quote.mts';
import { normCmd, parseShell, type Tok, WRAPPERS } from './shell-writes-walk.mts';
import { Cand, commandIndex } from './shell-writes-words.mts';

type Writes = (cmd: Cmd, c: Cand, out: WriteTarget[], opts?: WritesOpts) => void;

const FIND_VERBS = new Set(['find', 'gfind']);
// The options GNU and BSD `find` take before the start points, BSD's grouped (`-EX`); `-D` and BSD's `-f` take the next
// word, which for `-f` is a start point.
const FIND_LEADING = /^(?:-[HLPEXdsx]+|-O\d*|--)$/;
const FOLLOWS = /^-[HLPEXdsx]*[HL]/;
// The primaries whose value is the next word, so a value is never read as an action or a test (`-fprintf` takes two).
const TAKES_WORD = /^-(?:i?name|i?path|i?wholename|i?regex|i?lname|[acm]?newer|newer[aBcm][aBcmt]|user|group|uid|gid|perm|size|x?type|[acmB](?:time|min)|used|links|inum|samefile|(?:max|min)depth|printf|fprint0?|fls|fstype|context|flags|regextype|files0-from|D|f)$/;
const ACTION = /^-(?:exec|execdir|ok|okdir)$/;
const IN_FOLDER = /^-(?:execdir|okdir)$/;
const CLIMBS = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
// A start point the reader cannot know: a variable or a substitution.
const UNREADABLE = /[$`]/;
const SCRIPT_FLAG = /^-[a-zA-Z]*c$/;
const WRITE_OPERATORS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/;
const IDENTIFIER = /^[A-Za-z_]\w*$/;
const EVERY_ELEMENT = /^\$\{([A-Za-z_]\w*)\[[@*]\]\}$/;
const ELEMENT =/^([A-Za-z_]\w*)\[[^\]]*\]\+?=([\s\S]*)$/;
const VARIABLE = /^\$\{?([A-Za-z_]\w*)\}?/;
// A word that starts with a positional parameter: whole (`$1`, `${1}`, `$@`, fish's `$argv`), or opening an expansion (`${1%.md}`).
const POSITION = /^\$(?:\{(\d+|[@*])\}|(\d)|([@*]|argv\b))/;
const PARTIAL = /^\$\{(\d+|[@*])/;
const SUBSTITUTION = /^(?:\$\(|`)\s*([\w.-]*)/;
// `$(pwd)` is `$PWD` spelled as a call: the folder the script stands in, not a name made from the match.
const PWD_CALL = /^(?:\$\(\s*pwd\s*\)|`\s*pwd\s*`)(?=\/|$)/;
// A start point that is the folder the shell stands in, and nothing under it.
const PWD_ROOT = /^(?:\$PWD|\$\{PWD\}|\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`)$/;
// What may stand before such a `find` for `$PWD` to be surely the project root: these commands, with no word the shell
// expands and no redirect, and a `cd` to the root itself. A closed list: whatever is not on it may move the shell or give
// `$PWD` or `pwd` another meaning.
const STAYS_PUT = /^(?:echo|ls|mkdir|pwd|true|:)(?![^ \t])[^;&|<>()$`'"{}\\#\n]*$/;
// `set` with plain option words alone: zsh's `set -A PWD <folder>` sets the name.
const SET_STEP = /^set(?:[ \t]+[-+]?[a-z]+)*$/;
// A quoted word the shell takes as written, set aside before the step is read.
const LITERAL_QUOTED = /'[^'\n]*'|"[^"$`\\\n]*"/g;
const CD_STEP = /^cd[ \t]+("[^"\n]*"|'[^'\n]*'|[^\s;&|<>()`'"{}\\#]+)$/;
// In quotes alone: unset and with none, it leaves a bare `cd`, which goes to the home folder.
const PROJECT_VARIABLE = /^"\$(?:CLAUDE_PROJECT_DIR|\{CLAUDE_PROJECT_DIR\})"$/;
const STEP_END = /&&|;|\n/;
// A function a script defines, and the head of an array it sets: `name=(` or `name+=(`.
const FUNCTION = /(?:^|[\s;&|({}])(?:function[ \t]|[^\s;&|(){}<>$="'`]+[ \t]*\([ \t\r\n]*\))/;
const ARRAY = /(?<!\w)([A-Za-z_]\w*)\+?=\(/g;
// An array longer than this, or never closed, is taken to hold the match: its words are not read again for each head.
const ARRAY_SPAN = 4000;
// What a match stands as, and what its `basename` does: a name in the folder the script runs in.
export const MATCH = '{}';
const NAME = 'matched-name';
const CD_NAMES = new Set(['cd', 'pushd']);
// The verbs that take away or change what a pipe feeds them, and those that write it anywhere (read inside a find's script).
const REMOVES = new Set(['rm', 'rmdir', 'unlink', 'shred', 'truncate', 'chmod', 'chown', 'trash', 'trash-put', 'rimraf', 'mv']);
const FED_WRITES = new Set([...REMOVES, 'cp', 'ln', 'tee', 'touch', 'dd', 'install', 'rsync']);
const PIPED = /^[ \t]*(?:\d?>[ \t]*\/dev\/null[ \t]*)?\|&?[ \t\n]*$/;
const SPLIT_STRING = 'an `env -S` string inside a find action';
const TOO_DEEP = 'a script nested too deep inside a find action';

// Whether a target is a path of its own, so no folder goes in front of it: `C:/x`, `C:\x` and `\\server\share` are
// such on Windows and names in a folder on POSIX.
export const ownPath = (raw: string, flavour: typeof path.posix = path): boolean => /^[/~]/.test(raw) || flavour.isAbsolute(raw);
// What a target of `-execdir` is judged as: as written, and as a name under each start point (`{}`). The folder that holds
// a start point is not judged: with the project root written out it is the project's parent, and every everyday name asked.
// So `{}.bak`, a name beside a match, is taken as beside a match under the start point. Stated limit: the first run of
// `find <absolute start> -execdir` stands in the folder that holds the start point, and a write there is not seen.
// A `..` in such a word climbs from there (`{}.d/../../x`), so it is judged as written too.
export function underStarts(raw: string, flavour: typeof path.posix = path): string[] {
  if (/^\{\}[^\\/]/.test(raw)) {
    const beside = `${MATCH}/${NAME}${raw.slice(MATCH.length)}`;
    return CLIMBS.test(raw) ? [beside, raw] : [beside];
  }
  if (!raw || /^[$`{]/.test(raw) || ownPath(raw, flavour)) return [raw];
  return [raw, `${MATCH}/${raw}`];
}

// A backup name beside a match: `{}.bak`, `{}.orig`, `{}~`. No separator, variable or substitution can stand in it, and
// none of these endings makes a match's name into a file a guard protects.
const BACKUP_BESIDE = /^\{\}(?:~|[._-](?:bak|orig|old|backup|save|tmp)(?:\.\d+)?~?)$/i;
const COPY_FLAGS = /^-[finvpaRr]+$/;
// The protected things a name test can name: Claude Code's own (the park hook's lists), and the stack's and the agents'
// (those inside the run-made patterns are compared with them by a test).
const HELD_NAMES: ReadonlySet<string> = new Set([...PROTECTED_DIRS, ...PROTECTED_FILES, '.alfred', '.cursor', '.github', '.githooks', '.cursorrules',
  '.windsurfrules', '.codex', '.gemini', '.circleci', '.env', '.stamp', 'alfred-code.stamp', 'variables.json', 'settings.json', 'settings.local.json',
  'agents.md', 'claude.md', 'claude.local.md'].map((name) => name.toLowerCase()));
// Whether a name test names a protected thing itself: the name written out, or `*` in front of a whole protected dot name
// (`*.gitignore` matches `.gitignore`). A plain extension a protected file happens to carry (`*.json`, `*.md`) does not.
function namesHeld(value: string): boolean {
  const glob = value.toLowerCase();
  if (glob.startsWith('*.')) return HELD_NAMES.has(glob.slice(1));
  return !/[*?]/.test(glob) && (HELD_NAMES.has(glob) || DOTENV_NAME.test(glob) || SETTINGS_FILE.test(glob));
}

// Whether a command only renames or copies the match to a backup name beside it: `mv {} {}.bak`, `cp -p {} {}.orig`.
function backsUp(c: Cand): boolean {
  if (c.name !== 'mv' && c.name !== 'cp') return false;
  const words = c.argv.filter((a) => a !== ';' && a !== '+' && !COPY_FLAGS.test(a));
  return words.length === 2 && words[0] === MATCH && BACKUP_BESIDE.test(words[1] as string);
}
// Whether a start point is the project root written out. Only there is the neighbour of the start point outside the project.
function isProjectRoot(start: string): boolean {
  const root = process.env.CLAUDE_PROJECT_DIR;
  return !!root && path.isAbsolute(start) && !CLIMBS.test(start) && path.relative(root, start) === '';
}
// The tests a `find` puts in front of its first action, each with its value.
function testsBeforeAction(argv: string[]): { test: string; value: string }[] {
  const out: { test: string; value: string }[] = [];
  for (let i = 0; i < argv.length && !ACTION.test(argv[i] as string); i++) if (TAKES_WORD.test(argv[i] as string)) out.push({ test: argv[i] as string, value: argv[++i] ?? '' });
  return out;
}
const NAME_TEST = /^-i?name$/;
// Whether the tests a `find` puts in front of its first action can never match the start point, a folder, itself: `-type f`,
// or a name pattern its own name does not match. A test that is not read (`-o`, `!`, a bracket, a variable) proves nothing.
function skipsStart(owner: Cand, start: string): boolean {
  if (expression(owner.argv).some((w) => /^(?:-o|-or|-not|!|\(|\)|,)$/.test(w))) return false;
  const own = path.basename(start);
  const tests = testsBeforeAction(owner.argv);
  if (tests.some(({ test, value }) => NAME_TEST.test(test) && /[$`]/.test(value))) {
    // a name from a variable says nothing about what is picked, so `-type f` beside it is no proof either
    return tests.some(({ test, value }) => NAME_TEST.test(test) && missesName(value, own));
  }
  return tests.some(({ test, value }) => (test === '-type' && value === 'f') || (NAME_TEST.test(test) && missesName(value, own)));
}
function missesName(value: string, own: string): boolean {
  if (!value || /[[\]\\$`]/.test(value)) return false;
  const glob = value.replace(/[.+^${}()|]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return !new RegExp(`^${glob}$`, 'is').test(own);
}
// The protected name a move's tests pick by, where one does.
const heldName = (owner: Cand): string | undefined => testsBeforeAction(owner.argv).find(({ test, value }) => NAME_TEST.test(test) && namesHeld(value))?.value;

const startsOf = new WeakMap<Cand, { starts: string[]; follows: boolean }>();
const pushed = new WeakMap<Cmd, Set<string>>();

// The words of a `find` that are its own: no primary's value and nothing inside an exec action.
function expression(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    out.push(a);
    if (ACTION.test(a)) { while (i + 1 < argv.length && argv[i + 1] !== ';' && argv[i + 1] !== '+') i++; }
    else if (a === '-fprintf') i += 2;
    else if (TAKES_WORD.test(a)) i++;
  }
  return out;
}
// The folders a `find` searches: the words after its leading options up to the first expression word, `.` when none. A `.`
// is written `./` and, under `-L`, `-H` or `-follow`, every start takes a trailing slash: a guard then follows a link it
// names.
function findStarts(c: Cand): { starts: string[]; follows: boolean } {
  const known = startsOf.get(c);
  if (known) return known;
  const argv = c.argv;
  const starts: string[] = [];
  let follows = expression(argv).includes('-follow');
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-D') { i++; continue; }
    if (a === '-f') { if (i + 1 < argv.length) starts.push(argv[++i] as string); continue; }
    if (!FIND_LEADING.test(a)) break;
    if (FOLLOWS.test(a)) follows = true;
  }
  for (; i < argv.length && !/^[-()!]/.test(argv[i] as string); i++) starts.push(argv[i] as string);
  const all = [...new Set((starts.length ? starts : ['.']).map((start) => (start === '.' ? './' : start)))];
  const out = { starts: follows ? all.map((start) => (start.endsWith('/') ? start : `${start}/`)) : all, follows };
  startsOf.set(c, out);
  return out;
}
const keyOf = (target: WriteTarget): string => `${target.verb}\0${target.what}\0${target.covers ? 1 : 0}\0${target.raw}\0${target.unread ?? ''}\0${target.beside ?? ''}`;
// Whether this command has already had `key`: however many exec actions name one path, it is judged once.
function seenIn(cmd: Cmd, key: string): boolean {
  let seen = pushed.get(cmd);
  if (!seen) pushed.set(cmd, (seen = new Set()));
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}
function pushOnce(cmd: Cmd, out: WriteTarget[], target: WriteTarget): void {
  if (!seenIn(cmd, keyOf(target))) out.push(target);
}
// What this file cannot read, carried among the targets to the scan, which reports it as unread.
const unreadMark = (index: number, why: string): WriteTarget => ({ raw: '', index, what: '', verb: '', unread: why });
// Whether the targets are past the cap: whoever stops here leaves a mark, so what was left is never taken for read.
function full(out: WriteTarget[], index: number): boolean {
  if (out.length <= MAX_TARGETS) return false;
  out.push(unreadMark(index, TOO_MANY_TARGETS));
  return true;
}
// Pushed as they are, never once per command: the caller of an inner `find` takes these back out and judges them again.
function deleteTargets(c: Cand, index: number, out: WriteTarget[]): void {
  if (!FIND_VERBS.has(c.name) || !expression(c.argv).includes('-delete')) return;
  const { starts, follows } = findStarts(c);
  if (follows) out.push(unreadMark(index, FOLLOWS_AND_WRITES));
  for (const raw of starts) out.push({ raw, index, what: 'a filesystem change', verb: 'rm', argv: c.argv });
}
// Whether the words run `env` with `-S`, or with any spelling of `--split-string` GNU env takes (`--s` on).
const splitFlag = (word: string): boolean => /^-[A-Za-z0-9]*S/.test(word) || (word.startsWith('--s') && '--split-string'.startsWith(word.split('=')[0] as string));
const splitsString = (words: string[]): boolean => words.some((w) => normCmd(w) === 'env') && words.some(splitFlag);
// The command an exec action runs, past its wrappers, and what that command writes.
function unwrapped(cmd: Cmd, c: Cand, writes: Writes, out: WriteTarget[]): Cand {
  if (!WRAPPERS.has(c.name)) return c;
  const words = [c.word, ...c.argv];
  const index = (cmd.words[c.at] as Tok).s;
  if (splitsString(words)) {
    out.push(unreadMark(index, SPLIT_STRING));
    return c;
  }
  const at = commandIndex(words);
  if (at <= 0 || at >= words.length) return c;
  const word = words[at] as string;
  const inner = new Cand(cmd, c.at + at, word, normCmd(word), 'find', c.chain);
  inner.args = c.args.slice(at);
  writes(cmd, inner, out, {});
  deleteTargets(inner, index, out);
  return inner;
}
// The script of a shell's `-c` and the words after it (`$0` on, fish's from `$argv[1]`), or none.
function scriptOf(c: Cand): { script: string; params: string[] } | undefined {
  if (!SHELLS.has(c.name)) return undefined;
  const flag = c.argv.findIndex((a) => SCRIPT_FLAG.test(a));
  const script = flag < 0 ? undefined : c.argv[flag + 1];
  if (script === undefined) return undefined;
  const params = c.argv.slice(flag + 2).filter((a) => a !== ';' && a !== '+');
  return { script, params: c.name === 'fish' ? ['_', ...params] : params };
}

// What a script of a find knows: its parameters, and what each name it sets stands for (null: a `mktemp` file).
interface Script { params: string[]; names: Map<string, string | null>; shifted: boolean }
// What `word` stands for as a target: `{}` where it is the match under another name - a parameter that holds one, a name
// set from anything that is no literal and no `mktemp`, a substitution - else the word the normal rule judges. A name the
// script never sets is the environment's and stays as written.
function standsFor(word: string, s: Script): string {
  if (word.includes(MATCH)) return word;
  const sub = SUBSTITUTION.exec(word);
  if (sub) return sub[1] === 'mktemp' ? word : sub[1] === 'basename' ? NAME : MATCH;
  const whole = POSITION.exec(word);
  const part = whole ? null : PARTIAL.exec(word);
  if (whole || part) {
    const key = (whole ? whole[1] ?? whole[2] ?? whole[3] : part?.[1]) as string;
    const matched = s.params.slice(1).some((p) => p.includes(MATCH));
    if (!/^\d+$/.test(key)) return matched ? MATCH : word;
    const value = s.shifted && matched ? MATCH : s.params[Number(key)];
    if (value === undefined) return word;
    if (value.includes(MATCH)) return MATCH;
    return whole ? value + word.slice(whole[0].length) : word;
  }
  const named = VARIABLE.exec(word);
  const value = named ? s.names.get(named[1] as string) : undefined;
  if (!named || value === undefined || value === null) return word;
  return value === MATCH ? MATCH : value + word.slice(named[0].length);
}
// Each array of a script with its words, up to the bracket that closes it, found in one pass.
export function arraysOf(script: string): { name: string; words: string; at: number; long?: boolean }[] {
  const open: number[] = [];
  const closes = new Map<number, number>();
  let quote = '';
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    // a `)` quoted, escaped or in a comment closes nothing
    if (c === '\\' && quote !== "'") { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || ' \t\n;('.includes(script[i - 1] as string))) { const end = script.indexOf('\n', i); i = end < 0 ? script.length : end; }
    else if (c === '(') open.push(i);
    else if (c === ')' && open.length) closes.set(open.pop() as number, i);
  }
  return [...script.matchAll(ARRAY)].map((m) => {
    const from = m.index + m[0].length;
    const to = closes.get(from - 1);
    // `long`: closed, and past what is read (a bracket that closes nowhere in the text is no array of this command)
    const long = to !== undefined && to - from > ARRAY_SPAN;
    return { name: m[1] as string, words: to === undefined || long ? MATCH : script.slice(from, to), at: m.index, long };
  });
}
// Whether any part of a word is the match.
const refers = (word: string, s: Script): boolean => word.includes(MATCH) || word.split(/(?=\$|`)/).some((piece) => standsFor(piece, s).startsWith(MATCH));
// What a name set to `value` stands for.
function valueOf(value: string, s: Script): string | null {
  if (SUBSTITUTION.exec(value)?.[1] === 'mktemp') return null;
  const stands = standsFor(value, s);
  // an environment name in front of the match (`"$PWD/$1"`)
  return stands.startsWith(MATCH) || (stands.startsWith('$') && refers(value, s)) ? MATCH : stands;
}
// A name that was the match anywhere in the script stays it.
const bind = (s: Script, name: string, value: string | null): void => { if (s.names.get(name) !== MATCH) s.names.set(name, value); };
// What a command word of the script binds, before its writes are read.
function bindings(inner: Cand, s: Script): void {
  const argv = inner.argv;
  if (inner.name === 'for') { if (argv[1] !== 'in' || argv.slice(2).some((a) => refers(a, s))) bind(s, argv[0] ?? '', MATCH); }
  // `read -a`, `mapfile`, `readarray` and `a[0]=...` fill an array with words that are not read here: it keeps the doubt
  else if (inner.name === 'read' || inner.name === 'mapfile' || inner.name === 'readarray') { for (const word of argv) if (IDENTIFIER.test(word)) bind(s, word, MATCH); }
  else if (inner.name === 'printf' && argv[0] === '-v') bind(s, argv[1] ?? '', MATCH);
  else if (inner.name === 'shift' || (inner.name === 'set' && argv.includes('--'))) s.shifted = true;
}
// What a script run for a `find`'s matches writes. A target that is the match under any name (`standsFor`), or any
// relative path after a `cd` into it, is `{}`; every other is judged as written. `eval` and `xargs` handed the match are a
// delete of it. A script inside it is read once more (`nest`); deeper is unread.
// `inMatch`: the script runs in the match's folder (`-execdir`), so its own `$(pwd)` stays the match.
function scriptTargets(run: { script: string; params: string[] }, writes: Writes, index: number, nest: number, inMatch = false): WriteTarget[] {
  if (nest > 1) return [unreadMark(index, TOO_DEEP)];
  const out: WriteTarget[] = [];
  // in a script that defines a function, `$1` may be the function's own, so it may be the match
  const s: Script = { params: run.params, names: new Map(), shifted: FUNCTION.test(run.script) };
  const arrays = arraysOf(run.script);
  const fed: WriteTarget = { raw: MATCH, index, what: 'a filesystem change', verb: 'rm' };
  let moved = false;
  let next = 0;
  for (const cmd of parseShell(run.script).cmds) {
    if (splitsString(cmd.words.map((w) => dequote(w.raw)))) out.push(unreadMark(index, SPLIT_STRING));
    for (const word of cmd.words) {
      const set = ASSIGNMENT.exec(word.raw);
      if (set) bind(s, set[1] as string, valueOf(dequote(set[2] as string), s));
      const element = set ? null : ELEMENT.exec(word.raw);
      if (element && refers(dequote(element[2] as string), s)) bind(s, element[1] as string, MATCH);
    }
    // every array set up to here whose words refer to the match
    const end = cmd.words.at(-1)?.e ?? run.script.length;
    for (; next < arrays.length && (arrays[next] as { at: number }).at < end; next++) {
      const { name, words } = arrays[next] as { name: string; words: string };
      if (refers(words, s)) bind(s, name, MATCH);
    }
    const found: WriteTarget[] = [];
    for (const r of cmd.redirs) if (r.target && WRITE_OPERATORS.has(r.op)) found.push({ raw: dequote(r.target.raw), index, what: 'a shell redirection', verb: '>' });
    for (const inner of cmd.cands) {
      const argv = inner.argv;
      bindings(inner, s);
      if (CD_NAMES.has(inner.name)) {
        const to = argv.find((a) => !a.startsWith('-')) ?? '';
        if (standsFor(to, s).startsWith(MATCH)) moved = true; else if (/^[/~]/.test(to)) moved = false;
      }
      if (inner.name === 'eval' && argv.some((a) => refers(a, s))) found.push(fed);
      if (inner.chain.includes('xargs') && (FED_WRITES.has(inner.name) || (inner.name === 'sed' && argv.some((a) => a.startsWith('-i'))))) found.push(fed);
      writes(cmd, inner, found, { finds: true, nest: nest + 1 });
      const nested = inner.via === 'find' ? undefined : scriptOf(inner);
      if (nested) for (const t of scriptTargets({ script: nested.script, params: nested.params.map((p) => standsFor(p, s)) }, writes, index, nest + 1, inMatch)) found.push(t);
    }
    for (const t of found) {
      if (t.unread) { out.push({ ...t, index }); continue; }
      delete t.beside; // a script's own `cd` moves what its `$PWD` is, so it keeps the word as written
      const temporary = s.names.get(VARIABLE.exec(t.raw)?.[1] ?? '') === null || SUBSTITUTION.exec(t.raw)?.[1] === 'mktemp';
      out.push({ ...t, index, raw: moved && !temporary && !ownPath(t.raw) ? MATCH : standsFor(inMatch ? t.raw : t.raw.replace(PWD_CALL, '$PWD'), s) });
    }
    if (full(out, index)) break;
  }
  return out;
}
// The actions of a `find` that another `find` runs: they are no command words of their own, so each is read here. `{}`
// there is the inner find's match, or the outer one's where the shell's `find` put it first, so both stand.
function innerActions(cmd: Cmd, c: Cand, writes: Writes, out: WriteTarget[], index: number, depth: number): void {
  if (!FIND_VERBS.has(c.name)) return;
  for (let i = 0; i < c.argv.length; i++) {
    if (!ACTION.test(c.argv[i] as string)) continue;
    let end = i + 1;
    while (end < c.argv.length && c.argv[end] !== ';' && c.argv[end] !== '+') end++;
    const word = c.argv[i + 1];
    if (word === undefined || end === i + 1) continue;
    if (depth > 1) { out.push(unreadMark(index, TOO_DEEP)); return; }
    const inner = new Cand(cmd, c.at + i + 2, word, normCmd(word), 'find', c.chain);
    inner.args = c.args.slice(i + 2, end);
    const got: WriteTarget[] = [];
    writes(cmd, inner, got, {});
    const run = unwrapped(cmd, inner, writes, got);
    innerActions(cmd, run, writes, got, index, depth + 1);
    const script = run.argv.some((a) => a.includes(MATCH)) ? scriptOf(run) : undefined;
    if (script) for (const t of scriptTargets(script, writes, index, 1, true)) got.push(t);
    for (const t of got) {
      if (full(out, index)) return;
      out.push(t);
      if (t.raw.includes(MATCH)) for (const start of findStarts(c).starts) out.push({ ...t, raw: t.raw.split(MATCH).join(start) });
    }
    i = end;
  }
}
// What a `find` writes that its command words do not name: `-delete` removes under each start point, and a `{}` in the
// targets of an exec action's command (from `first` on) is a path under one, so it is judged once per start point. Under
// `-execdir` a relative target is judged as `underStarts` says. Where a start point cannot be read, the `{}` target stays beside them,
// judged where the shell stands.
export function findTargets(cmd: Cmd, c: Cand, out: WriteTarget[], first: number, writes: Writes, nest = 0): void {
  const index = (cmd.words[c.at] as Tok).s;
  deleteTargets(c, index, out);
  if (c.via !== 'find') return;
  let owner: Cand | undefined;
  for (const other of cmd.cands) {
    if (other.at >= c.at) break;
    if (FIND_VERBS.has(other.name)) owner = other;
  }
  if (!owner) return;
  const { starts, follows } = findStarts(owner);
  const mine = out.splice(first);
  const run = unwrapped(cmd, c, writes, mine);
  innerActions(cmd, run, writes, mine, index, 0);
  const inFolder = IN_FOLDER.test(dequote(cmd.words[c.at - 1]?.raw ?? ''));
  // only a script that was handed a match, or that runs in the match's folder
  const script = inFolder || run.argv.some((a) => a.includes(MATCH)) ? scriptOf(run) : undefined;
  if (script) for (const t of scriptTargets(script, writes, index, nest, inFolder)) mine.push(t);
  const unknown = starts.some((start) => UNREADABLE.test(start));
  const judged = inFolder ? mine.flatMap((each) => (each.unread ? [each] : underStarts(each.raw).map((raw) => (raw === each.raw ? each : { ...each, raw })))) : mine;
  for (const target of judged) {
    if (full(out, index)) return;
    if (!target.raw.includes(MATCH)) { pushOnce(cmd, out, target); continue; }
    // the plain command alone: behind a wrapper (`sudo mv`) it keeps its ask
    const beside = !inFolder && run === c && BACKUP_BESIDE.test(target.raw) && backsUp(run);
    // the same word of another command is judged again: a backup is read apart from a wrapped or a protected move
    if (seenIn(cmd, `template\0${owner.at}\0${beside ? run.name : ''}\0${keyOf(target)}`)) continue;
    if (follows) pushOnce(cmd, out, unreadMark(index, FOLLOWS_AND_WRITES));
    if (unknown) pushOnce(cmd, out, target);
    for (const start of starts) {
      if (full(out, index)) return;
      // the root is never a match here, so the name beside each match is a name under the root
      const here = beside && PWD_ROOT.test(start);
      // `$PWD` is read as the root only where it surely is (readPwdRoots), so the root's name is the one tested
      const root = here ? process.env.CLAUDE_PROJECT_DIR ?? '' : start;
      let under = beside && (here ? !!root : isProjectRoot(start)) && skipsStart(owner, root);
      // A move of a protected thing still asks. Only a target outside the project asks, so it keeps the root's neighbour
      // and names the protected thing in the words this file writes.
      const held = under && run.name === 'mv' ? heldName(owner) : undefined;
      if (held !== undefined) under = false;
      // the guard's sentence goes on 'targets <the root's neighbour>, outside this session's project'
      const what = held === undefined ? target.what : `a rename of the protected name '${held}' asks as a write beside the searched folder, which`;
      const written = target.raw.split(MATCH).join(start);
      const within = `${here ? '$PWD' : start}/${NAME}${target.raw.slice(MATCH.length)}`;
      pushOnce(cmd, out, { ...target, what, ...(under && here ? { raw: written, beside: within, from: (cmd.words[owner.at] as Tok).s } : { raw: under ? within : written }) });
    }
  }
}

// What a name holds once a loop or a pipe has set it: the words of `for d in a b`, the start points of a `find` piped
// into `read`.
interface Feed { name: string; words: string[]; at: number }
// Whether a command fed by a pipe takes away what it is fed, and names nothing of its own.
function takesAway(w: Cand): boolean {
  if (w.name === 'sed') return w.argv.some((a) => a.startsWith('-i'));
  if (!REMOVES.has(w.name)) return false;
  const operands = w.argv.filter((a) => !a.startsWith('-'));
  if (w.name === 'mv') return operands.length === 0 || operands[0] === MATCH;
  return operands.slice(w.name === 'chmod' || w.name === 'chown' ? 1 : 0).every((a) => a === MATCH);
}
// The loops and pipes of a command: each name they set, and the start points a `find` pipes into a command that takes
// them away (`find x | xargs rm`), which are targets of their own.
function feedsOf(cmds: Cmd[], command: string, targets: WriteTarget[]): Feed[] {
  const feeds: Feed[] = [];
  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i] as Cmd;
    for (const c of cmd.cands) {
      const argv = c.name === 'for' ? c.argv : [];
      // `for f in "${a[@]}"` loops over the words the command gave the array
      const words = argv.slice(2).flatMap((w) => {
        const name = EVERY_ELEMENT.exec(w)?.[1];
        const held = name && command.includes('=(') ? arraysOf(command).filter((a) => a.name === name && a.words !== MATCH).flatMap((a) => shellWords(a.words)) : [];
        return held.length ? held.slice(0, MAX_TARGETS) : [w];
      });
      if (argv[1] === 'in' && words.every((w) => !UNREADABLE.test(w))) feeds.push({ name: argv[0] as string, words, at: (cmd.words[c.at] as Tok).s });
    }
    const find = cmd.cands.find((c) => FIND_VERBS.has(c.name));
    const next = cmds[i + 1];
    if (!find || !next?.words.length || !PIPED.test(command.slice((cmd.words[cmd.words.length - 1] as Tok).e, (next.words[0] as Tok).s))) continue;
    const { starts, follows } = findStarts(find);
    for (const w of next.cands) {
      const index = (next.words[w.at] as Tok).s;
      if (w.name === 'read') for (const name of w.argv) if (IDENTIFIER.test(name)) feeds.push({ name, words: starts, at: index });
      if (!w.chain.includes('xargs') || !takesAway(w)) continue;
      if (follows) targets.push(unreadMark(index, FOLLOWS_AND_WRITES));
      for (const raw of starts) targets.push({ raw, index, what: 'a filesystem change', verb: 'rm', argv: w.argv });
    }
  }
  return feeds;
}
// Whether everything before a `find` leaves the shell in the folder it started in, `$PWD` and `pwd` as they were.
function staysPut(before: string): boolean {
  const steps = before.split(STEP_END).map((step) => step.trim());
  // the last piece is what stands between a separator and the `find`: a wrapper or an assignment in front of it
  if (steps.pop() !== '') return false;
  return steps.every((step) => {
    const to = CD_STEP.exec(step)?.[1];
    if (to === undefined) return step === '' || SET_STEP.test(step) || STAYS_PUT.test(step.replace(LITERAL_QUOTED, 'q'));
    return PROJECT_VARIABLE.test(to) || isProjectRoot(to.replace(/^["']|["']$/g, ''));
  });
}
// A backup from `find $PWD` is read as under that folder only where the shell surely stands in the project root there: the
// call starts in it (`cwd`) and nothing before the `find` can have moved it. A script a command carries is given no `cwd`
// and keeps the word as written, since the command around it is not seen from inside.
export function readPwdRoots(command: string, targets: WriteTarget[], cwd: string | null): void {
  const inRoot = !!cwd && isProjectRoot(cwd);
  for (const t of targets) {
    if (inRoot && t.beside !== undefined && staysPut(command.slice(0, t.from))) t.raw = t.beside;
    delete t.beside;
  }
}
// Every target that starts with a name a loop or a pipe set before it is judged once for each word the name can hold. A
// name the command also assigns is left to the variable reader.
export function followFeeds(cmds: Cmd[], command: string, targets: WriteTarget[], assigns: Map<string, string>): void {
  const feeds = feedsOf(cmds, command, targets);
  if (!feeds.length) return;
  const out: WriteTarget[] = [];
  for (const t of targets) {
    const named = VARIABLE.exec(t.raw);
    const feed = named && !assigns.has(named[1] as string) ? feeds.findLast((f) => f.name === named[1] && f.at < t.index) : undefined;
    // the word as written stays, since what a loop feeds only adds: the name may hold what the command inherited
    out.push(t);
    if (named && feed) for (const word of feed.words) { if (out.length > MAX_ALL_TARGETS) break; out.push({ ...t, raw: word + t.raw.slice(named[0].length) }); }
    if (out.length > MAX_ALL_TARGETS) break;
  }
  targets.length = 0;
  for (const t of out) targets.push(t);
}
