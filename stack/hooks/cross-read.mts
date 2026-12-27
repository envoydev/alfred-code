// The pure parts of the read half of guard-cross-project-write.js (plan outside-workspace-reads): the named values, the
// glob prefix, the first-segment test of the project zone, the words of a shell command that can name a path and the text
// of the prompt. A copied hook module (HOOK_MODULES):
// the guard requires it inside a try and reads nothing past the boundary without it. Nothing here touches the disk, the
// process or the environment - the guard hands in what it knows.
import {
    ASSIGNING_VERBS, ASSIGNS_NAME, BARE_DRIVE, BARE_M_VERBS, CD_VERBS, DATABASE_VERB, DEFAULT_ASSIGNS, EXPLICIT_PATH, FIND_EXPRESSION, FIND_OPTION, FIND_VERBS,
    GIT_FILE_ATTACHED, GIT_FILE_VERBS, KNOWN_PLACE_VARS, LISTING_VERB, LITERAL_TILDE_VERBS, LONG_FLAG_TILDE, LOOPS_OUT, OS_FOLDER, PATH_IN_TEXT, PATTERN_VERBS,
    PLAIN_TEXT, PLAIN_VAR, POWERSHELL_LISTING_VERB, POWERSHELL_RECURSE_FLAG, POWERSHELL_TOOL, PROSE_FLAGS, PROSE_VERBS, QUIET_VERBS, QUOTED_PATH, QUOTED_TILDE,
    QUOTED_WORD, READ_ALSO, READ_GLOB_CHAR, READ_NEXT_STEP, READ_PATHS_SHOWN, READ_SEAT_STEP, RECURSE_FLAG, ROOT_VERBS, SCRIPT_TEXT, SCRIPT_VERB, SHELL_PATHS_MAX,
    SHELL_SCRIPTS_MAX, SHELL_WORDS_MAX, SHORT_CLUSTER, SHORT_FLAG, STDIN_WORD, STEP_UP, TOOLCHAIN_SEGMENTS, WIN_ABS_PATH,
    ABSOLUTE_VALUE, BLOCK_WORDS, CLIMBS, DECLARING_VERBS, FED_VERBS, FOLDER_WORD, PHYSICAL, LEADING_FLAG, LONE_AMP, NAMES_VAR, REMOVERS, SCRIPT_RUNNERS, SHELL_FILE, PLAIN_DIR, QUOTED_SPANS, SUBSTITUTION, BRACED_NAME, CD_NAMED, ENDS_ALONE, FD_WORD, INPUT_REDIRECT, LITERAL_VALUE, NO_LINE_END, PWD_WORD, READING_VERBS, SPLITS, UNSEEN_VERBS,
} from './cross-read-constants.mts';
import type {
    ArgEntry, CarryingUnit, Dequote, FlagSpec, PathCandidate, ReadEnv, ReadHit, ReadTextOptions, ScanUnit, ShellCommand, ShellWord, StepWrites,
} from './cross-read-types.mts';

export { READ_BRANCH, READ_PATHS_SHOWN, READ_TOOLS, SHELL_SCRIPTS_MAX } from './cross-read-constants.mts';

const pathsIn = (text: string): string[] => [...(text.match(PATH_IN_TEXT) || []), ...[...text.matchAll(QUOTED_PATH)].map((found) => found[2] as string).filter((found) => /\s/.test(found))];
const foldsCase = (platform: string) => platform === 'win32' || platform === 'darwin';
const foldFor = (platform: string): ((text: string) => string) => (foldsCase(platform) ? (text) => String(text).toLowerCase() : (text) => String(text));

// The segments of a glob pattern before its first glob character, as a path ('' when none leads it). A bare drive
// (`C:/**/*.db`) is the drive's root: `C:` alone names the drive's own working folder.
export function globPrefix(pattern: string): string {
  const segments = pattern.split(/[\\/]/);
  const fixed: string[] = [];
  for (const segment of segments) { if (READ_GLOB_CHAR.test(segment)) break; fixed.push(segment); }
  const prefix = fixed.join('/');
  if (BARE_DRIVE.test(prefix)) return `${prefix}\\`;
  return prefix || (segments[0] === '' ? '/' : '');
}

// Whether the first folders of a path under HOME (its segments, home-relative) are a dot-folder, the OS folder or a
// toolchain folder: not a project's work.
export function firstSegmentApart(segments: readonly string[], platform: string): boolean {
  const fold = foldFor(platform);
  const first = fold(segments[0] || '');
  if (first.startsWith('.') || first === OS_FOLDER[platform]) return true;
  const firstTwo = segments.slice(0, 2).map(fold).join('/');
  return TOOLCHAIN_SEGMENTS.map(fold).some((seg) => seg === first || seg === firstTwo);
}

// ~/... in a shown path, whichever spelling of HOME it starts with.
function shownPath(target: string, homes: readonly (string | null | undefined)[], platform: string): string {
  const fold = platform === 'win32' ? (text: string) => text.toLowerCase() : (text: string) => text;
  const sep = platform === 'win32' ? '\\' : '/';
  for (const home of homes) {
    if (home && fold(target) === fold(home)) return '~';
    if (home && fold(target).startsWith(fold(home) + sep)) return `~${target.slice(home.length)}`;
  }
  return target;
}

// The prompt text: the first three paths with a count of the rest, then the next step for a session or a subagent. The
// words the user must see come before the paths (askOrBlock shows the first sentence).
export function readText(hits: readonly [ReadHit, ...ReadHit[]], { boundary, homes, seat, platform }: ReadTextOptions): string {
  const names = hits.slice(0, READ_PATHS_SHOWN).map((hit) => shownPath(hit.path, homes, platform)).join(', ');
  const more = hits.length > READ_PATHS_SHOWN ? ` and ${hits.length - READ_PATHS_SHOWN} more` : '';
  return `${hits[0].tool} reads outside this workspace (it ends at ${shownPath(boundary, homes, platform)}) - No keeps the work workspace only: ${names}${more}. ` +
    `Approve only if you meant to look there.\n${seat ? READ_SEAT_STEP : READ_NEXT_STEP}`;
}

// Whether a word names a place by itself: absolute, `~`-rooted, reaching up with `..`, or a drive path on win32.
function isExplicitPath(raw: string, platform: string): boolean {
  return EXPLICIT_PATH.test(raw) || raw === '..' || raw.includes('/../') || raw.endsWith('/..') || (platform === 'win32' && WIN_ABS_PATH.test(raw));
}

// The flag a word stands for, and whether its value is the next word: `--file=x` is `--file` with its value, and in a short cluster the
// first letter that takes a value ends it (`-rne` is `-e`, `-tmd` is `-t` with `md`).
function flagOf(text: string, spec: FlagSpec | null): { flag: string; next: boolean } {
  if (text.startsWith('--')) return { flag: text.split('=')[0] as string, next: !text.includes('=') };
  if (!spec || !SHORT_FLAG.test(text)) return { flag: text, next: true };
  // `rg -rf <file>` reads as `-r f` and as `-r -f <file>`: the word after a cluster that ends in a file flag stays a file
  const last = `-${text.slice(-1)}`;
  if (!spec.attached && SHORT_CLUSTER.test(text) && (spec.file?.test(last) || spec.none?.test(last))) return { flag: last, next: true };
  const known = (flag: string) => spec.values.has(flag) || [spec.pattern, spec.file, spec.none].some((re) => re?.test(flag));
  for (let at = 1; at < text.length; at++) if (known(`-${text[at]}`)) return { flag: `-${text[at]}`, next: at === text.length - 1 };
  return { flag: text, next: true };
}

// The words of one command word's own arguments that can name a path, as { word, text, search } - `search` marks a root a
// search verb walks. A pattern, a sentence flag's value and a quoted `~` (a literal name to the shell) are no path.
function argEntries(name: string, words: readonly ShellWord[], dequote: Dequote, powershell: boolean): ArgEntry[] {
  const out: ArgEntry[] = [];
  const texts = words.map((word) => dequote(word.raw));
  const keep = (at: number, text: string, search: boolean) => { const word = words[at] as ShellWord; if (!(QUOTED_TILDE.test(word.raw) && text.startsWith('~'))) out.push({ word, text, search }); };
  const finds = FIND_VERBS.has(name);
  const gitFile = name === 'git' && texts.some((text) => GIT_FILE_VERBS.has(text));
  const spec = PATTERN_VERBS.get(name) || null;
  const recurses = (text: string) => RECURSE_FLAG.test(text) || ((powershell || POWERSHELL_LISTING_VERB.test(name)) && POWERSHELL_RECURSE_FLAG.test(text));
  const walks = ROOT_VERBS.has(name) || (LISTING_VERB.test(name) && texts.some(recurses));
  const patternGiven = (given: FlagSpec, text: string) => { const { flag } = flagOf(text, given); return given.pattern.test(flag) || (given.file && given.file.test(flag)) || (given.none && given.none.test(flag)); };
  let needsPattern = spec !== null && !texts.some((text) => patternGiven(spec, text));
  let rootsEnded = false;
  let flagsEnded = false;
  for (let at = 0; at < words.length; at++) {
    const text = texts[at] as string;
    const word = words[at] as ShellWord;
    const { flag, next } = flagOf(text, spec);
    if (!flagsEnded && text === '--') { flagsEnded = true; continue; }
    if (!flagsEnded && spec && spec.pattern.test(flag) && next) { at++; continue; }
    if (!flagsEnded && spec && spec.file && spec.file.test(flag) && next) { if (at + 1 < words.length) keep(at + 1, texts[at + 1] as string, false); at++; continue; }
    if (!flagsEnded && spec && spec.values.has(flag) && next) { at++; continue; }
    if (!flagsEnded && !spec && PROSE_FLAGS.has(text) && !(text === '-m' && BARE_M_VERBS.has(name))) { at++; continue; }
    if (!flagsEnded && text.startsWith('-')) {
      const attached = gitFile ? GIT_FILE_ATTACHED.exec(text) : null;
      if (attached) {
        const attachedFile = attached[1] as string;
        if (attachedFile !== STDIN_WORD && !attachedFile.startsWith('~')) out.push({ word, text: attachedFile, search: false });
        continue;
      }
      const eq = text.indexOf('=');
      if (finds && !FIND_OPTION.test(text)) rootsEnded = true;
      const literalTilde = LITERAL_TILDE_VERBS.includes(name) && LONG_FLAG_TILDE.test(text);
      if (eq > 0 && spec && spec.file && spec.file.test(flag)) { if (!literalTilde) keep(at, text.slice(eq + 1), false); }
      else if (eq > 0 && !spec && !PROSE_FLAGS.has(text.slice(0, eq)) && !literalTilde) out.push({ word, text: text.slice(eq + 1), search: false });
      continue;
    }
    if (needsPattern) { needsPattern = false; continue; }
    if (finds && !rootsEnded && FIND_EXPRESSION.test(text)) rootsEnded = true;
    keep(at, text, (finds && !rootsEnded) || spec !== null || walks);
  }
  return out;
}

// The variables a command gives a value to, which a `cd` into them therefore does not leave unknown in the same way: an
// assignment, `${r:=..}`, `read` and its like, `printf -v`, and a loop over words that can leave the folder (`for r in ..`).
function assignedNames(cmds: readonly ShellCommand[], dequote: Dequote): Set<string> {
  const names = new Set(KNOWN_PLACE_VARS);
  for (const cmd of cmds) {
    for (const word of cmd.words) {
      const found = ASSIGNS_NAME.exec(word.raw);
      if (found) names.add(found[1] as string);
      for (const set of word.raw.matchAll(DEFAULT_ASSIGNS)) names.add(set[1] as string);
    }
    for (const cand of cmd.cands) {
      const own = cmd.words.slice(cand.at + 1).map((w) => w.raw);
      if (ASSIGNING_VERBS.has(cand.name)) for (const raw of own) names.add(dequote(raw));
      // `eval "X=.."` assigns where the shell stands
      if (cand.name === 'eval') for (const piece of own.map((raw) => dequote(raw)).join(' ').split(/[\s;&|]+/)) { const set = ASSIGNS_NAME.exec(piece); if (set) names.add(set[1] as string); }
      if (cand.name === 'printf' && own[0] === '-v' && own[1]) names.add(dequote(own[1]));
      if (cand.name === 'for' && own[1] === 'in' && own.slice(2).some((raw) => LOOPS_OUT.test(raw))) names.add(dequote(own[0] as string));
    }
  }
  return names;
}
// The one `( ... )` group the reading of a named folder knows: not nested, at the start of a command, ended by `;`, a line end or
// `&&`. Its positions, null for a text with no block syntax, false for any other block syntax.
function oneGroup(src: string): { open: number; close: number } | null | false {
  // CDPATH sends a relative `cd` elsewhere
  if (BLOCK_WORDS.test(src.replace(BRACED_NAME, '')) || SUBSTITUTION.test(src) || /cdpath/i.test(src)) return false;
  const bare = src.replace(QUOTED_SPANS, (quoted) => '_'.repeat(quoted.length));
  // a lone `&` sends what stands before it into another shell
  if (/[{}]/.test(bare.replace(BRACED_NAME, '')) || LONE_AMP.test(bare)) return false;
  const parens = [...bare.matchAll(/[()]/g)];
  if (!parens.length) return null;
  const [open, close] = parens as [RegExpMatchArray, RegExpMatchArray?];
  if (parens.length !== 2 || open[0] !== '(' || close?.[0] !== ')') return false;
  const said = bare.slice(0, open.index).trimEnd();
  const opens = said === '' || said.endsWith(';') || said.endsWith('&&') || (bare.slice(said.length, open.index).includes('\n') && !NO_LINE_END.test(said));
  return opens && ENDS_ALONE.test(bare.slice((close.index as number) + 1)) ? { open: open.index as number, close: close.index as number } : false;
}
// Whether a command from `from` to `to` of its source surely runs, and moves this shell: it starts the text or the group or
// follows `;` or a line end (never `&&`, `||`, `|` or `&`), and ends the text or is followed by `;`, a line end or `&&`.
function runsAlone(src: string, from: number, to: number, group: number | undefined): boolean {
  const before = src.slice(0, from);
  const said = before.trimEnd();
  const opens = said === '' || said.endsWith(';') || (group !== undefined && said.length - 1 === group) || (before.slice(said.length).includes('\n') && !NO_LINE_END.test(said));
  return opens && ENDS_ALONE.test(src.slice(to));
}
// The value a plain `L=<literal>` gives, `cwd` for `L="$PWD"` with no `cd` before it, or null where the word is anything else.
function namedValue(value: string, cwd: string, moved: boolean): string | null {
  if (PWD_WORD.test(value)) return moved ? null : cwd;
  const literal = LITERAL_VALUE.exec(value);
  const text = literal ? literal[1] ?? literal[2] ?? literal[3] ?? '' : '';
  return ABSOLUTE_VALUE.test(text) ? text : null;
}
// Whether a command only reads: all that may stand behind the step in a script whose writes are not handed in.
function onlyReads(cmd: ShellCommand): boolean {
  const kept = (redir: ShellCommand['redirs'][number]) => INPUT_REDIRECT.test(redir.op) || redir.target.raw === '/dev/null'
    || (redir.op.endsWith('>&') && FD_WORD.test(redir.target.raw));
  // `rg --pre` runs a program
  const acts = cmd.words.some((word) => word.raw.startsWith('--pre'));
  return cmd.redirs.every(kept) && cmd.cands.every((cand) => READING_VERBS.has(cand.name)) && !acts;
}
// Whether a command that does more than read names a way out by `..` from the folder it stands in (`env -C .. touch a`, `tar -C
// ../x`, `bash -c 'cd ..; ...'`): the write reader does not move every target by such a word, so it is judged here.
function climbsOut(cmd: ShellCommand, folder: string, env: ReadEnv, expand: (word: ShellWord) => string): boolean {
  if (onlyReads(cmd)) return false;
  return cmd.words.map(expand).some((word) => CLIMBS.test(word) && (/\s/.test(word) || !env.writable?.(env.resolve(word.replace(LEADING_FLAG, ''), folder))));
}
// Whether what the write reader names behind the first step leaves the write half nothing it cannot place (it places no relative
// target there). From a folder where a write passes: a relative word that stays in such a place, and what no one can know. From
// any other: an absolute path alone, no git write and no script it could not read.
function writesPlaced(writes: StepWrites, stands: ReadonlyArray<{ at: number; folder: string | null }>, env: ReadEnv): boolean {
  const from = (stands[0] as { at: number }).at;
  const folderAt = (at: number) => (stands.findLast((stand) => stand.at <= at) as { folder: string | null }).folder;
  const open = (folder: string | null): folder is string => folder !== null && Boolean(env.writable?.(folder));
  const placed = writes.targets.every(({ at, path }) => {
    if (at < from) return true;
    const unknown = /[$`]/.test(path);
    if (!unknown && ABSOLUTE_VALUE.test(path)) return true;
    const folder = folderAt(at);
    if (!open(folder)) return false;
    return unknown ? !path.split(/[\\/]/).includes('..') : open(env.resolve(path, folder));
  });
  return placed && writes.moves.every((at) => at < from) && [...writes.git, ...writes.unread].every((at) => at < from || open(folderAt(at)));
}
const baseName = (word: string) => word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1);
// Whether a command behind the step may run a script the write reader did not read from there: a shell or a task runner by any
// of its words, a `.sh` word, a command named by what no one knows, or a text file run by its own path. From a folder no one
// knows, a relative path says nothing, so it counts.
function runsScript(cmd: ShellCommand, folder: string | null, env: ReadEnv, expand: (word: ShellWord) => string): boolean {
  if (!onlyReads(cmd) && cmd.words.map(expand).some((word) => SCRIPT_RUNNERS.has(baseName(word)) || SHELL_FILE.test(word))) return true;
  return cmd.cands.some((cand) => {
    const word = cmd.words[cand.at];
    const run = word ? expand(word) : '';
    if (/[$`]/.test(run)) return true;
    if (!/[\\/]/.test(run)) return false;
    return (folder === null && !ABSOLUTE_VALUE.test(run)) || !env.runsText || env.runsText(env.resolve(run, folder ?? env.cwd));
  });
}
// Whether a command behind the step moves the shell, or works elsewhere, by a word this reading does not follow: a command word
// that is a variable, a `cd` behind a prefix no one lists, a new link, a shell set to follow links physically, or, on a command
// that does more than read, a flag or variable that names another folder for it.
function movesUnseen(cmd: ShellCommand, expand: (word: ShellWord) => string): boolean {
  const names = cmd.cands.map((cand) => cand.name.toLowerCase());
  if (cmd.cands.some((cand) => { const raw = cmd.words[cand.at]?.raw ?? ''; return /[$`]/.test(raw) && !raw.includes('/'); })) return true;
  const words = cmd.words.map(expand);
  if (names.includes('set') && words.some((word) => PHYSICAL.test(word))) return true;
  if (onlyReads(cmd)) return false;
  return (!names.some((name) => CD_VERBS.has(name)) && words.includes('cd'))
    || words.some((word) => baseName(word) === 'ln' || FOLDER_WORD.test(word) || (word === '-D' && words.includes('sudo')) || (/^(?:-S|--split-string)/.test(word) && words.includes('env')));
}
// Whether an earlier command removes, moves, locks or links over `folder` or one above it, so the `cd` may land elsewhere. A word no
// one can place counts.
function replaced(folder: string, earlier: readonly ShellCommand[], env: ReadEnv, expand: (word: ShellWord) => string): boolean {
  const target = env.key(folder);
  let moved = false;
  return earlier.some((cmd) => {
    const words = cmd.words.map(expand);
    const at = words.findIndex((word) => REMOVERS.has(baseName(word)));
    // git and find take folders away with no path to compare
    const names = new Set(words.map(baseName));
    if ((names.has('git') && (names.has('clean') || names.has('stash'))) || (names.has('find') && names.has('-delete'))) return true;
    const hit = at >= 0 && words.slice(at + 1).some((word) => {
      if (word.startsWith('-')) return false;
      if (/[$`*?[\]{}]/.test(word) || (moved && !ABSOLUTE_VALUE.test(word))) return true;
      const gone = env.key(env.resolve(word, env.cwd));
      return target === gone || (target.startsWith(gone) && /[\\/]/.test(target.charAt(gone.length) || gone.slice(-1)));
    });
    moved ||= cmd.cands.some((cand) => CD_VERBS.has(cand.name.toLowerCase()));
    return hit;
  });
}
// How often a command names each variable where it could give it a value: `L=`, `L+=`, `L[0]=`, the bare name (`read L`,
// `printf -v L`), its quotes taken off, and `${L:=`.
function namings(cmds: readonly ShellCommand[], env: ReadEnv): Map<string, number> {
  const out = new Map<string, number>();
  const count = (name: string) => out.set(name, (out.get(name) ?? 0) + 1);
  for (const cmd of cmds) {
    for (const word of cmd.words) {
      const named = NAMES_VAR.exec(env.dequote(word.raw));
      if (named) count(named[1] as string);
      for (const set of word.raw.matchAll(DEFAULT_ASSIGNS)) count(set[1] as string);
    }
  }
  return out;
}
// Whether a command can give a variable a value or move the shell where this reading does not see it: its verb, `printf -v`, or
// a declaration that makes a second name for a variable or builds the name from one.
function unseen(cmd: ShellCommand, env: ReadEnv): boolean {
  const names = cmd.cands.map((cand) => cand.name.toLowerCase());
  if (names.some((name) => UNSEEN_VERBS.has(name))) return true;
  if (names.includes('printf') && cmd.words.some((word) => word.raw.startsWith('-v'))) return true;
  return names.some((name) => DECLARING_VERBS.has(name)) && cmd.words.map((word) => env.dequote(word.raw)).some((word) => /^-\w*n|^[^=]*\$/.test(word));
}
// The folders a unit stands in after `cd "$L/sub"`, where the command itself set L once, to a literal folder, before it (A8: a
// later `cd ..` was read from the project folder, so it named the project's parent). Each entry holds from the position `at`; a
// null folder hands the rest back to the unit's own anchor. A command with other block syntax than one group, or a verb that can
// set a variable or move the shell unseen, follows nothing; so does one whose writes behind the step are not all placed.
function namedFolders(cmds: readonly ShellCommand[], env: ReadEnv, writes: StepWrites | undefined, expandVars: ScanUnit['expandVars']): Array<{ at: number; folder: string | null }> {
  const out: Array<{ at: number; folder: string | null }> = [];
  const src = cmds.find((cmd) => cmd.words.length)?.words[0]?.src;
  if (src === undefined || !env.isDir) return out;
  const group = oneGroup(src);
  if (group === false) return out;
  if (cmds.some((cmd) => unseen(cmd, env))) return out;
  const sets = namings(cmds, env);
  const expand = (word: ShellWord) => expandVars(env.dequote(word.raw), word.s);
  const startOf = (cmd: ShellCommand) => Math.min(...cmd.words.slice(0, 1).map((word) => word.s), ...cmd.redirs.map((redir) => redir.at ?? redir.target.s));
  let values = new Map<string, string>();
  let stand: string | null = null;
  let moved = false;
  let outer: { values: Map<string, string>; stand: string | null; moved: boolean } | null = null;
  // the folder each command behind the first step stands in, for its writes
  const stands: Array<{ at: number; folder: string | null }> = [];
  const order = cmds.filter((c) => c.words.length || c.redirs.length).sort((a, b) => startOf(a) - startOf(b));
  for (const [index, cmd] of order.entries()) {
    const at = startOf(cmd);
    const inGroup = group !== null && at > group.open && at < group.close;
    if (inGroup) outer ??= { values: new Map(values), stand, moved };
    else if (outer) {
      ({ values, stand, moved } = outer);
      outer = null;
      if (out.length) out.push({ at: (group as { close: number }).close, folder: stand });
    }
    if (out.length) {
      if (!writes && !onlyReads(cmd)) return [];
      const folder = stand ?? (moved ? null : env.cwd);
      // a command fed its words from input names no target to place, so it stands where a write passes or nowhere
      const open = folder !== null && Boolean(env.writable?.(folder));
      const fed = cmd.cands.some((cand) => FED_VERBS.has(cand.name));
      if (fed && !(open && cmd.cands.every((cand) => FED_VERBS.has(cand.name) || READING_VERBS.has(cand.name)))) return [];
      if (open && climbsOut(cmd, folder as string, env, expand)) return [];
      if (writes && (runsScript(cmd, folder, env, expand) || movesUnseen(cmd, expand))) return [];
      stands.push({ at, folder });
    }
    const [head, operand] = cmd.words as [ShellWord?, ShellWord?];
    if (!head) continue;
    const alone = (cmd.end === undefined || inGroup) && cmd.redirs.length === 0
      && runsAlone(src, head.s, (cmd.words[cmd.words.length - 1] as ShellWord).e ?? src.length, inGroup ? group.open : undefined);
    const move = cmd.cands.find((cand) => CD_VERBS.has(cand.name.toLowerCase()));
    if (!move) {
      const set = ASSIGNS_NAME.exec(head.raw);
      const value = set && alone && cmd.words.length === 1 && cmd.cands.length === 0 && sets.get(set[1] as string) === 1
        ? namedValue(head.raw.slice(set[0].length), env.cwd, moved) : null;
      if (set && value !== null && !head.raw.startsWith(`${set[1]}+`)) values.set(set[1] as string, value);
      continue;
    }
    moved = true;
    let folder: string | null = null;
    if (alone && cmd.words.length === 2 && operand && head.raw === 'cd') {
      const into = CD_NAMED.exec(operand.raw);
      const value = into ? values.get((into[2] || into[3]) as string) : undefined;
      const suffix = into?.[4] ?? '';
      if (value !== undefined && !suffix.split('/').includes('..') && (into?.[1] || !SPLITS.test(value))) folder = env.resolve(value + suffix, env.cwd);
      else if (stand !== null && (STEP_UP.test(operand.raw) || PLAIN_DIR.test(operand.raw))) folder = env.resolve(env.dequote(operand.raw), stand);
      if (folder !== null && !env.isDir(folder)) folder = null;
      if (folder !== null && replaced(folder, order.slice(0, index), env, expand)) return [];
    }
    stand = folder;
    const verb = (cmd.words[move.at] as ShellWord).s;
    out.push({ at: verb, folder });
    stands.push({ at: verb + 1, folder });
  }
  return writes && out.length && !writesPlaced(writes, stands, env) ? [] : out;
}
// Where each `cd ..` that only steps back out stands (the position of its verb): it undoes one earlier `cd` into a plain
// variable in the same subshell, and after it the unit holds nothing that could use the folder it lands in - loop words,
// further such pairs, `echo` and its like with options and quoted text (`echo` and `printf` with plain words too), `ls`
// with options alone, and no redirect.
function stepsBack(cmds: readonly ShellCommand[], dequote: Dequote): Set<number> {
  const assigned = assignedNames(cmds, dequote);
  const entries: Array<{ at: number; name: string | null; operands: string[]; end: number | undefined }> = [];
  for (const cmd of cmds) {
    for (const redir of cmd.redirs) entries.push({ at: redir.target.s, name: null, operands: [], end: cmd.end });
    for (const [k, cand] of cmd.cands.entries()) {
      const next = cmd.cands[k + 1];
      const operands = cmd.words.slice(cand.at + 1, next ? next.at : cmd.words.length).map((w) => w.raw);
      entries.push({ at: (cmd.words[cand.at] as ShellWord).s, name: cand.name.toLowerCase(), operands, end: cmd.end });
    }
  }
  entries.sort((a, b) => a.at - b.at);
  const open: Array<{ at: number; end: number | undefined }> = [];
  const steps: number[] = [];
  // the position of the last thing a step may not come before: any command that could use the folder, and a `cd` into a
  // variable that is never stepped back out of
  let last = -1;
  for (const { at, name, operands, end } of entries) {
    while (open.length && open[open.length - 1]?.end !== undefined && (open[open.length - 1]?.end as number) < at) last = Math.max(last, (open.pop() as { at: number }).at);
    if (name !== null && CD_VERBS.has(name)) {
      const only = operands.length === 1 ? (operands[0] as string) : '';
      const variable = name === 'cd' ? PLAIN_VAR.exec(only) : null;
      if (variable && !assigned.has((variable[2] || variable[3]) as string)) { open.push({ at, end }); continue; }
      if (name === 'cd' && STEP_UP.test(only) && open.length && open[open.length - 1]?.end === end) { open.pop(); steps.push(at); continue; }
      for (const left of open.splice(0)) last = Math.max(last, left.at);
      last = Math.max(last, at);
      continue;
    }
    const quiet = name === 'for' || (name === 'ls' && operands.every((raw) => raw.startsWith('-')))
      || (name !== null && QUIET_VERBS.has(name) && operands.every((raw) => raw.startsWith('-') || QUOTED_WORD.test(raw) || (PROSE_VERBS.has(name) && PLAIN_TEXT.test(raw))));
    if (!quiet) last = Math.max(last, at);
  }
  for (const left of open) last = Math.max(last, left.at);
  return new Set(steps.filter((at) => at > last));
}

// The words of a parsed shell command (shell-writes.mts parseShell's `cmds`) that can name a path to read, in order, each
// { text, index, search, scanned }: the arguments of every command word - a wrapper's own options left out, so find's roots
// count when it runs another command with `-exec` - an input redirect's target, a here-string's text and each absolute,
// `~` or `$HOME` stretch inside a script word of a runtime or a database client's argument. `echo` and `printf` are
// skipped. `dequote` gives a word as the shell hands it on; `powershell` says the call runs under the PowerShell tool.
function shellCandidates(cmds: readonly ShellCommand[], dequote: Dequote, powershell = false): PathCandidate[] {
  const out: PathCandidate[] = [];
  const push = (text: string, index: number, search: boolean, scanned: boolean, moves = false) => { if (out.length < SHELL_WORDS_MAX) out.push({ text, index, search, scanned, moves }); };
  const scanText = (text: string, index: number) => { for (const found of pathsIn(text)) push(found, index, false, true); };
  for (const cmd of cmds) {
    for (const redir of cmd.redirs) {
      const text = dequote(redir.target.raw);
      if (redir.op === '<' && !(QUOTED_TILDE.test(redir.target.raw) && text.startsWith('~'))) push(text, redir.target.s, false, false);
      else if (redir.op === '<<<') scanText(text, redir.target.s);
    }
    const { cands, words } = cmd;
    for (const [k, cand] of cands.entries()) {
      const next = cands[k + 1];
      if (PROSE_VERBS.has(cand.name) || (next && next.chain.includes(cand.name))) continue; // a wrapper's own words are no paths
      const own = words.slice(cand.at + 1, next ? next.at : words.length);
      const scripted = SCRIPT_VERB.test(cand.name);
      const database = DATABASE_VERB.test(cand.name);
      const moves = CD_VERBS.has(cand.name.toLowerCase());
      for (const entry of argEntries(cand.name, own, dequote, powershell)) {
        push(entry.text, moves ? (words[cand.at] as ShellWord).s : entry.word.s, entry.search, false, moves);
        if (database || (scripted && SCRIPT_TEXT.test(entry.text))) scanText(entry.text, entry.word.s);
      }
    }
  }
  return out;
}

// What a shell command reads past the boundary: [{ tool, path, search }]. `units` are the command and each script it
// carries, each { cmds, expandVars(text, at), anchorAt(at), texts } - `texts` the bodies a runtime is handed. `env` is
// what the guard knows: dequote, isVar, platform, tool, root (the project's), cwd, resolve(word, base), exists,
// key (the case fold), inZone(path) and searchZone(path). A word is a path by its own shape or, once a `cd` moved the
// anchor, by being any word; a glob is judged by the folder it starts in. Cheap tests first, the zone test last.
export function shellReadHits(units: readonly ScanUnit[], env: ReadEnv): ReadHit[] {
  const hits: ReadHit[] = [];
  const seen = new Set();
  let existing = 0;
  for (const unit of units) {
    const cands: PathCandidate[] = shellCandidates(unit.cmds, env.dequote, POWERSHELL_TOOL.test(String(env.tool || '')));
    for (const body of unit.texts || []) for (const found of pathsIn(body.text)) cands.push({ text: found, index: body.index, search: false, scanned: true });
    const back = stepsBack(unit.cmds, env.dequote);
    const followed = namedFolders(unit.cmds, env, unit.writes, unit.expandVars);
    for (const cand of cands) {
      if (existing >= SHELL_PATHS_MAX) return hits;
      const word = unit.expandVars(cand.text, cand.index);
      if (env.isVar(word)) continue;
      // a `cd`'s own operand is read from the folder before it, so the entry at its verb does not hold for it yet
      const base = followed.findLast((step) => step.at < cand.index)?.folder ?? unit.anchorAt(cand.index);
      // A step back up from a folder nobody knows (`cd $r; ls; cd ..`) moves the shell and reads nothing.
      if (!base && cand.moves && back.has(cand.index)) continue;
      if (!cand.scanned && !isExplicitPath(word, env.platform) && (!base || base === env.root)) continue;
      const fixed = READ_GLOB_CHAR.test(word) ? globPrefix(word) || '.' : word;
      const abs = env.resolve(fixed, base || env.cwd);
      if (seen.has(env.key(abs)) || !env.exists(abs)) continue;
      seen.add(env.key(abs));
      existing++;
      const search = cand.search && env.searchZone(abs);
      if (search || env.inZone(abs)) hits.push({ tool: env.tool, path: abs, search });
    }
  }
  return hits;
}

// The units a scan reads, breadth first: `top` and each script it carries, then the scripts those carry, down every level the
// shared reader scanned (SCAN_LIMITS.depth). At most `max` scripts in all, so a deep chain shares the cap with a wide one,
// and a script run again from the same folder (`unit.key`, its path and where it starts) only once, so a cycle ends. The
// scripts a unit carries are its `carried`, in the shape scanShell hands back; `childOf(parent, entry)` builds each unit.
export function scriptUnits<Unit extends CarryingUnit<Entry>, Entry>(top: Unit, childOf: (parent: Unit, entry: Entry) => Unit, max = SHELL_SCRIPTS_MAX): Unit[] {
  const units: Unit[] = [top];
  const seen = new Set();
  let taken = 0;
  for (let at = 0; at < units.length; at++) {
    const parent = units[at] as Unit;
    for (const entry of parent.carried || []) {
      if (taken >= max) return units;
      const unit = childOf(parent, entry);
      if (unit.key) { if (seen.has(unit.key)) continue; seen.add(unit.key); }
      taken++;
      units.push(unit);
    }
  }
  return units;
}

// The text of a call whose own block also reads past the boundary: the clause that says so first, before any path, so
// the prompt's first sentence keeps it, and the read verdict after it for the model.
export const joinRead = (text: string, readVerdict: string): string => `${READ_ALSO}${text.replace(/^Blocked: /, '')}\nAlso: ${readVerdict}`;
