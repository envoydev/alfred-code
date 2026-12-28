// The pure parts of the read half of guard-cross-project-write.js (plan outside-workspace-reads): the named values, the
// glob prefix, the first-segment test of the project zone, the words of a shell command that can name a path and the text
// of the prompt. A copied hook module (HOOK_MODULES):
// the guard requires it inside a try and reads nothing past the boundary without it. Nothing here touches the disk, the
// process or the environment - the guard hands in what it knows.
import {
    ASSIGNING_VERBS, ASSIGNS_NAME, BARE_DRIVE, BARE_M_VERBS, CD_VERBS, DATABASE_VERB, DEFAULT_ASSIGNS, EXPLICIT_PATH, FIND_EXPRESSION, FIND_OPTION, FIND_VERBS,
    GIT_FILE_ATTACHED, GIT_FILE_VERBS, KNOWN_PLACE_VARS, LISTING_VERB, LITERAL_TILDE_VERBS, LONG_FLAG_TILDE, LOOPS_OUT, OS_FOLDER, PATH_IN_TEXT, PATTERN_VERBS,
    CP_KEEPS_LINK, FOLLOWS_LINKS, GIT_FOLDER_FLAGS, GIT_READING_FLAGS, GIT_READING_VERBS, LINK_TEST_FLAG, LINK_TEST_VERBS, LINK_UNLESS_FOLLOWED, LINK_VERBS, LS_SHOWS_LINK,
    NAME_VERBS, PATH_FLAGS, PATH_SEPARATOR, RSYNC_FOLLOWS, RSYNC_KEEPS_LINK, STRING_COMPARE, TAR_CREATES, TAR_FOLLOWS, TAR_OLD_STYLE, TAR_PATH_FLAGS, TRAILING_SEPARATOR, ZIP_KEEPS_LINK,
    PLAIN_TEXT, PLAIN_VAR, POWERSHELL_LISTING_VERB, POWERSHELL_RECURSE_FLAG, POWERSHELL_TOOL, PROSE_FLAGS, PROSE_VERBS, QUIET_VERBS, QUOTED_PATH, QUOTED_TILDE,
    QUOTED_WORD, READ_ALSO, READ_GLOB_CHAR, READ_NEXT_STEP, READ_PATHS_SHOWN, READ_SEAT_STEP, RECURSE_FLAG, ROOT_VERBS, SCRIPT_TEXT, SCRIPT_VERB, SHELL_PATHS_MAX,
    SHELL_SCRIPTS_MAX, SHELL_WORDS_MAX, SHORT_CLUSTER, SHORT_FLAG, STDIN_WORD, STEP_UP, TOOLCHAIN_SEGMENTS, WIN_ABS_PATH,
} from './cross-read-constants.mts';
import type {
    ArgEntry, CarryingUnit, Dequote, FlagSpec, PathCandidate, ReadEnv, ReadHit, ReadTextOptions, ScanUnit, ShellCommand, ShellWord,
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
  const named = (hit: ReadHit) => shownPath(hit.path, homes, platform) + (hit.lands ? ` (a link to ${shownPath(hit.lands, homes, platform)})` : '');
  const names = hits.slice(0, READ_PATHS_SHOWN).map(named).join(', ');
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

// Whether git, with the word at `at`, takes a link as a link: not where it runs in that folder or reads that file.
function gitKeepsLink(texts: readonly string[], at: number): boolean {
  const before = texts[at - 1] ?? '';
  const verb = texts.find((text, i) => !text.startsWith('-') && !GIT_FOLDER_FLAGS.has(texts[i - 1] ?? '') && texts[i - 1] !== '-c') ?? '';
  return !(texts[at] ?? '').startsWith('-') && !GIT_FOLDER_FLAGS.has(before) && !GIT_READING_FLAGS.has(before) && !GIT_READING_VERBS.has(verb)
    && !(verb === 'config' && before === '-f') && !texts.includes('--no-index');
}

// Whether the command `name`, with its own words `texts`, takes the word at `at` as a link or as a name and reads nothing
// behind a link there. `type` prints a file under PowerShell.
function actsOnLink(name: string, texts: readonly string[], at: number, powershell: boolean): boolean {
  const verb = name.toLowerCase();
  const before = texts[at - 1] ?? '';
  const some = (pattern: RegExp) => texts.some((text) => pattern.test(text));
  if (LINK_VERBS.has(verb)) return !((verb === 'stat' || verb === 'file') && some(FOLLOWS_LINKS));
  if (LINK_UNLESS_FOLLOWED.has(verb)) return !some(FOLLOWS_LINKS);
  if (verb === 'ls') return some(LS_SHOWS_LINK) && !some(FOLLOWS_LINKS);
  if (verb === 'cp') return some(CP_KEEPS_LINK) && !some(FOLLOWS_LINKS);
  if (verb === 'rsync') return some(RSYNC_KEEPS_LINK) && !some(RSYNC_FOLLOWS);
  if (verb === 'zip') return some(ZIP_KEEPS_LINK);
  if (verb === 'tar') return (some(TAR_CREATES) || TAR_OLD_STYLE.test(texts[0] ?? '')) && !some(TAR_FOLLOWS) && !TAR_PATH_FLAGS.has(before);
  if (verb === 'git') return gitKeepsLink(texts, at);
  const text = texts[at] ?? '';
  const bare = !text.startsWith('-') && !PATH_SEPARATOR.test(text);
  if (LINK_TEST_VERBS.has(verb)) return LINK_TEST_FLAG.test(before) || (bare && (STRING_COMPARE.test(before) || STRING_COMPARE.test(texts[at + 1] ?? '')));
  const paths = NAME_VERBS.get(verb);
  if (!paths || !bare || PATH_FLAGS.has(before) || (verb === 'type' && powershell)) return false;
  return !paths.test(texts.find((word) => !word.startsWith('-')) ?? '');
}

// The words of a parsed shell command (shell-writes.mts parseShell's `cmds`) that can name a path to read, in order, each
// { text, index, search, scanned }: the arguments of every command word - a wrapper's own options left out, so find's roots
// count when it runs another command with `-exec` - an input redirect's target, a here-string's text and each absolute,
// `~` or `$HOME` stretch inside a script word of a runtime or a database client's argument. `echo` and `printf` are
// skipped. `dequote` gives a word as the shell hands it on; `powershell` says the call runs under the PowerShell tool.
function shellCandidates(cmds: readonly ShellCommand[], dequote: Dequote, powershell = false): PathCandidate[] {
  const out: PathCandidate[] = [];
  const push = (text: string, index: number, search: boolean, scanned: boolean, moves = false, itself = false) => { if (out.length < SHELL_WORDS_MAX) out.push({ text, index, search, scanned, moves, itself }); };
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
      const texts = own.map((word) => dequote(word.raw));
      for (const entry of argEntries(cand.name, own, dequote, powershell)) {
        push(entry.text, moves ? (words[cand.at] as ShellWord).s : entry.word.s, entry.search, false, moves, actsOnLink(cand.name, texts, own.indexOf(entry.word), powershell));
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
    for (const cand of cands) {
      if (existing >= SHELL_PATHS_MAX) return hits;
      const word = unit.expandVars(cand.text, cand.index);
      if (env.isVar(word)) continue;
      const base = unit.anchorAt(cand.index);
      // A step back up from a folder nobody knows (`cd $r; ls; cd ..`) moves the shell and reads nothing.
      if (!base && cand.moves && back.has(cand.index)) continue;
      // A plain word from the project's own folder names a place in the project, unless a link there leads out of it.
      const plain = !cand.scanned && !isExplicitPath(word, env.platform) && (!base || base === env.root);
      if (plain && !base) continue;
      const fixed = READ_GLOB_CHAR.test(word) ? globPrefix(word) || '.' : word;
      const abs = env.resolve(fixed, base || env.cwd, Boolean(cand.moves));
      if (seen.has(env.key(abs)) || !env.exists(abs)) continue;
      const follow = !(cand.itself && !TRAILING_SEPARATOR.test(word) && env.isLink(abs));
      const lands = follow ? env.linkedOut(abs) : null;
      if (plain && !lands) continue;
      existing++;
      const search = cand.search && env.searchZone(abs, follow);
      const hit = search || env.inZone(abs, follow);
      if (hit) hits.push({ tool: env.tool, path: abs, search, ...(lands ? { lands } : {}) });
      // a word judged as the link itself and let through says nothing about a later read of the same path
      if (follow || hit) seen.add(env.key(abs));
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
