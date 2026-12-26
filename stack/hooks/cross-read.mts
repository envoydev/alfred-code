// The pure parts of the read half of guard-cross-project-write.js (plan outside-workspace-reads): the named values, the
// glob prefix, the first-segment test of the project zone, the words of a shell command that can name a path and the text
// of the prompt. A copied hook module (HOOK_MODULES):
// the guard requires it inside a try and reads nothing past the boundary without it. Nothing here touches the disk, the
// process or the environment - the guard hands in what it knows.
interface ShellWord { raw: string; s: number }
interface ShellRedirect { op: string; target: ShellWord }
interface ShellCandidateWord { name: string; at: number; chain: readonly string[] }
interface ShellCommand { redirs: readonly ShellRedirect[]; cands: readonly ShellCandidateWord[]; words: readonly ShellWord[]; end?: number | undefined }
interface ArgEntry { word: ShellWord; text: string; search: boolean }
interface PathCandidate { text: string; index: number; search: boolean; scanned: boolean; moves?: boolean }
interface FlagSpec { pattern: RegExp; file: RegExp | null; none: RegExp | null; values: Set<string>; attached?: boolean }
interface ReadHit { tool: string | undefined; path: string; search: boolean }
interface ScanUnit { cmds: readonly ShellCommand[]; expandVars: (text: string, at: number) => string; anchorAt: (at: number) => string | undefined; texts?: readonly { text: string; index: number }[] }
interface ReadEnv {
  dequote: (raw: string) => string;
  isVar: (word: string) => boolean;
  platform: string;
  tool?: string | undefined;
  root: string;
  cwd: string;
  resolve: (word: string, base: string) => string;
  exists: (path: string) => boolean;
  key: (path: string) => string;
  inZone: (path: string) => boolean;
  searchZone: (path: string) => boolean;
}
interface ReadTextOptions { boundary: string; homes: readonly (string | null | undefined)[]; seat?: boolean | undefined; platform: string }
interface CarryingUnit<Entry> { carried?: readonly Entry[] | undefined; key?: string | undefined }
type Dequote = (raw: string) => string;

export const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
export const READ_PATHS_SHOWN = 3;
export const READ_BRANCH = Object.freeze({ read: 'read-outside', search: 'search-outside' });
const READ_NEXT_STEP = 'Stay inside the workspace, or ask the user in chat why the files past it are needed before trying again - do not reach them by another command. The user can join that project to the workspace, or list the folder in AllowWriteOutside in an untracked variables.json, or ALFRED_CODE_ALLOW_WRITE_OUTSIDE in settings.local.json; permissions.additionalDirectories there lifts Claude Code\'s own prompt. `/add-dir` does not open this guard.';
const READ_SEAT_STEP = "A subagent does not read outside its session's workspace: stop this step and say in your result which files past it you needed - the main session asks the user.";
const READ_GLOB_CHAR = /[*?[{]/;
const BARE_DRIVE = /^[A-Za-z]:$/;
// Folders under HOME that hold tools, not projects.
const TOOLCHAIN_SEGMENTS = Object.freeze(['go/pkg', 'miniconda3', 'anaconda3', 'miniforge3', 'snap', 'Android', 'flutter', 'sdk', 'development/flutter']);
// The folders the OS keeps apart from user work, by platform.
const OS_FOLDER: Readonly<Record<string, string>> = Object.freeze({ darwin: 'library', win32: 'appdata' });

// The shell route: at most 64 existing paths are judged per command, 512 words looked at and 8 carried scripts read (work,
// never time).
const SHELL_PATHS_MAX = 64;
const SHELL_WORDS_MAX = 512;
export const SHELL_SCRIPTS_MAX = 8;
const PROSE_VERBS = new Set(['echo', 'printf']);
// The verbs that move the shell's folder (shell-writes.mts CD_VERBS). Their operand is judged at the verb's own index, so it
// resolves from the folder before that move: `cd sub; cd ..` reads `..` from `sub`, once.
const CD_VERBS = new Set(['cd', 'pushd', 'chdir', 'sl', 'set-location', 'push-location']);
// A step back up from a folder the guard does not know (stepsBack): the whole word of a `cd` into a plain variable, the
// variables that name a known place, what counts as giving a variable a value, and the commands that may follow the step.
const PLAIN_VAR = /^("?)\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})\1$/;
const KNOWN_PLACE_VARS = ['PWD', 'OLDPWD', 'HOME', 'CLAUDE_PROJECT_DIR'];
const STEP_UP = /^\.\.\/?$/;
const ASSIGNS_NAME = /^([A-Za-z_]\w*)\+?=/;
const ASSIGNING_VERBS = new Set(['read', 'mapfile', 'readarray', 'getopts']);
const LOOPS_OUT = /\.\.|^["']?[/~$`]/;
const QUIET_VERBS = new Set(['echo', 'printf', 'pwd', 'true', ':']);
const QUOTED_WORD = /^(?:'[^']*'|"[^"]*")$/;
// A word `echo` prints as it stands: no glob, variable, redirect or substitution in it.
const PLAIN_TEXT = /^[^*?[\]{}()$`<>\\'"~]+$/;
const PRINTS = new Set(['echo', 'printf']);
// `${name=word}` and `${name:=word}`, which give the name a value.
const DEFAULT_ASSIGNS = /\$\{([A-Za-z_]\w*):?=/g;
// `-F<file>`, the file attached to the flag, of `git commit` and `git tag`: only the boolean short flags of those verbs may stand
// before the `F` in a cluster (`-aF<file>`), so `-mFoo` stays a message. `-F-` is stdin, and a `~` right after the flag is no home
// (see LONG_FLAG_TILDE for `--file=~`).
const GIT_FILE_ATTACHED = /^-[aeinopqsvz]*F(.+)$/;
const GIT_FILE_VERBS = new Set(['commit', 'tag']);
const STDIN_WORD = '-';
// A `~` right after `--name=` in one word stays literal in bash and zsh (they expand it at the start of a word, and after `=` in
// an assignment only), so the program gets `~/x`. That names no place under HOME only for a verb that opens the word as written:
// git, rg, ls, cat, sed and tar (measured: `tar --file=~/x` and GNU tar 1.35 / sed 4.9 open a file called `~`). npm expands `~/`
// itself in a path option (`npm --prefix=~/x prefix` printed the home path), and so does the grep the Bash tool runs - Claude
// Code's bundled ugrep reads `--file=~/x` from HOME - so grep, npm, pnpm and every verb not listed ask as before.
const LONG_FLAG_TILDE = /^--[^=]+=~/;
const LITERAL_TILDE_VERBS = Object.freeze(['git', 'rg', 'ls', 'cat', 'sed', 'tar']);
// The flags whose value is a sentence for a person: a commit message, a PR title or body. `-F` is no sentence flag: git
// commit and tag read the file it names, so its value is a plain word, judged like any other (`-F -` is stdin, a flag).
const PROSE_FLAGS = new Set(['-m', '--message', '--body', '--title', '--notes', '--description', '--subject']);
// The verbs whose `-m` is a unit, a merge or a layout and takes no value.
const BARE_M_VERBS = new Set(['du', 'df', 'wc', 'sort', 'ls']);
// A verb whose first plain word is its pattern, never a root, unless a flag gives the pattern (`pattern`: its value is the
// pattern) or means there is none (`none`). `file` names a file of patterns, read like any file. `values` are the flags
// that take the next word, one set for each verb.
const EQ_PATTERN = /^(?:-e|--regexp)$/;
const EQ_FILE = /^(?:-f|--file)$/;
const GREP_FLAGS: FlagSpec = Object.freeze({ pattern: EQ_PATTERN, file: EQ_FILE, none: null, values: new Set(['-A', '-B', '-C', '-m', '-d', '-D', '--include', '--exclude', '--exclude-dir',
  '--exclude-from', '--max-count', '--context', '--after-context', '--before-context', '--label', '--binary-files', '--devices', '--directories']) });
const RG_FLAGS: FlagSpec = Object.freeze({ pattern: EQ_PATTERN, file: EQ_FILE, none: /^--(?:files|type-list)$/, values: new Set(['-A', '-B', '-C', '-m', '-g', '-t', '-T', '-j', '-d', '-M', '-E', '-r',
  '--glob', '--iglob', '--type', '--type-not', '--max-filesize', '--color', '--threads', '--context', '--max-depth', '--max-count', '--after-context', '--before-context', '--replace',
  '--engine', '--encoding', '--path-separator', '--pre', '--pre-glob', '--sort', '--sortr', '--max-columns', '--ignore-file', '--type-add', '--type-clear', '--colors']) });
// ag and ack: `-g` takes a file-name pattern in place of the search pattern, and `-f` is no file flag - ack's `-f` lists the
// files it would search, with no pattern at all.
const AG_FLAGS: FlagSpec = Object.freeze({ pattern: /^-g$/, file: null, none: null, values: new Set(['-A', '-B', '-C', '-G', '-m', '-p', '-W', '--depth', '--ignore', '--ignore-dir',
  '--file-search-regex', '--path-to-ignore', '--workers', '--pager', '--max-count']) });
const ACK_FLAGS: FlagSpec = Object.freeze({ pattern: /^-g$/, file: null, none: /^-f$/, values: new Set(['-A', '-B', '-C', '-m', '-t', '--ignore-dir', '--ignore-file', '--type', '--max-count',
  '--after-context', '--before-context', '--context', '--pager']) });
const PATTERN_VERBS = new Map<string, FlagSpec>([['grep', GREP_FLAGS], ['egrep', GREP_FLAGS], ['fgrep', GREP_FLAGS], ['rg', RG_FLAGS], ['ag', AG_FLAGS], ['ack', ACK_FLAGS]]);
const SHORT_CLUSTER = /^-[A-Za-z]{2,}$/;
const SHORT_FLAG = /^-[A-Za-z]/;
// A verb whose every plain word is a root it walks, and the ones that walk only with a recursion flag.
const ROOT_VERBS = new Set(['fd', 'fdfind', 'tree', 'du', 'locate', 'plocate']);
const LISTING_VERB = /^(?:ls|dir|gci|get-childitem)$/i;
// `-R` and `--recursive` are case-sensitive (`ls -r` reverses the sort). PowerShell's own `-Recurse` and `-r` fold case: for
// `gci` and `Get-ChildItem` anywhere, and for `ls` and `dir` (its aliases) when the call runs under the PowerShell tool.
const RECURSE_FLAG = /^(?:-(?!ReadOnly$)[A-Za-z1]*R[A-Za-z1]*|--recursive)$/;
const POWERSHELL_RECURSE_FLAG = /^-(?:r|recurse)$/i;
const POWERSHELL_LISTING_VERB = /^(?:gci|get-childitem)$/i;
const FIND_VERBS = new Set(['find', 'gfind']);
// find's own leading options, which come before its roots.
const FIND_OPTION = /^-(?:[EHLPXdsx]+|O\d)$/;
// Where find's roots end: its first test, action or group.
const FIND_EXPRESSION = /^(?:-.*|\(|\\\(|!)$/;
// A runtime or shell whose script words are searched for a path, and a database client whose every argument is.
const SCRIPT_VERB = /^(?:node(?:js)?|deno|bun|python[\d.]*|py|ruby|perl|php|pwsh|powershell|sh|bash|zsh|dash|ksh|eval)$/;
// A word of a script, not a file name: it holds a blank, a quote or a paren.
const SCRIPT_TEXT = /[\s'"(]/;
const DATABASE_VERB = /^(?:sqlite3?|duckdb|psql)$/;
const QUOTED_TILDE = /^["']/;
const EXPLICIT_PATH = /^(?:[~/]|\.\.[/\\])/;
const WIN_ABS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const PATH_IN_TEXT = /(?<![\w.~/\\:-])(?:~[\\/]|\$\{?(?:HOME|USERPROFILE)\}?[\\/]|[A-Za-z]:[\\/]|\/)[^\s'"`;,)<>|&]+/g;
// A path that is the whole of a quoted text, so a blank in it is part of the name; the caller asks the disk whether it is one.
const QUOTED_PATH = /(['"`])((?:~[\\/]|\$\{?(?:HOME|USERPROFILE)\}?[\\/]|[A-Za-z]:[\\/]|\/)[^'"`\n]*)\1/g;
const pathsIn = (text: string): string[] => [...(text.match(PATH_IN_TEXT) || []), ...[...text.matchAll(QUOTED_PATH)].map((found) => found[2] as string).filter((found) => /\s/.test(found))];
const POWERSHELL_TOOL = /^PowerShell$/i;
const READ_ALSO = 'Blocked: this call also reads outside this workspace (No keeps the work workspace only) - ';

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
      || (name !== null && QUIET_VERBS.has(name) && operands.every((raw) => raw.startsWith('-') || QUOTED_WORD.test(raw) || (PRINTS.has(name) && PLAIN_TEXT.test(raw))));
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
    for (const cand of cands) {
      if (existing >= SHELL_PATHS_MAX) return hits;
      const word = unit.expandVars(cand.text, cand.index);
      if (env.isVar(word)) continue;
      const base = unit.anchorAt(cand.index);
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
