// shell-writes-constants.mts - the named values of shell-writes.mts and its parts, the shell route, the Git Bash mount path and the drive anchor.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import os from 'node:os';
import path from 'node:path';
import type { PrintSpec, PsRow } from './shell-writes-types.mts';
// Handed on for shell-writes-find.mts, which reads them here.
export type { Cmd, WritesOpts, WriteTarget } from './shell-writes-types.mts';

// The targets one simple command hands a scan that asks for `finds`, and all of its commands together: past either the
// rest is unread and judged as that, so the guard's time stays bounded (a `find` multiplies its start points by its `{}`
// targets). The total is two commands' worth, so a write after one capped command is still judged.
export const MAX_TARGETS = 5000;
export const MAX_ALL_TARGETS = 2 * MAX_TARGETS;
export const TOO_MANY_TARGETS = `more than ${MAX_TARGETS} write targets`;
// A `find` under `-L`, `-H` or `-follow` that deletes or edits: read whole, and asked about.
export const FOLLOWS_AND_WRITES = 'a find that follows links and deletes or edits can walk out of the folder it names';

// THE SHELL ROUTE - every tool whose payload carries a shell `tool_input.command`. The PowerShell tool is the
// same route under a second name (122 PowerShell calls measured in a 115-session corpus with no gate on any,
// 2026-09-12), and Monitor runs its `command` in the background under Bash's own permission rules
// (code.claude.com/docs/en/tools-reference, 'Monitor tool'; a `ws` watch carries no command and passes). One
// list, required by every shell guard (and matched by the manifest's shell rows and shell-guards-command.mts MATCHER),
// so the next command-running tool is one line here instead of five inline copies.
export const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
export const isShellTool = (name: unknown): boolean => SHELL_TOOLS.includes(String(name || ''));

// A GIT BASH MOUNT PATH. Git Bash / MSYS spell a Windows path in POSIX mount form (`/c/Users/...`,
// `/cygdrive/c/...`), which node on win32 resolves against the CURRENT drive - the falsehood that made the
// cross-project guard block a session cleaning its own temp scratch. Every guard that resolves a path off a
// command line translates it here, before any resolution; off Windows the spelling is a real POSIX path and is
// never touched. The one home (2.1.5 M8): it was inlined in five guards, pinned as a shared rule on the premise
// that no hook had a shared module. `platform` is for the tests.
export const MOUNT_RE = /^(?:\/cygdrive)?\/([A-Za-z])(?=\/|$)/;
export const nativePath = (p: unknown, platform: string = process.platform): string => (platform === 'win32'
  ? String(p).replace(MOUNT_RE, (m, d) => `${d.toUpperCase()}:\\`)
  : String(p));
// A path ROOTED WITHOUT A DRIVE (`/`, `\x`) on Windows: node resolves it on the hook process's own cwd drive, which
// need not be the project's - the runner checks out on D: beside a C: temp, so `rm -rf /` from a C: project read as D:\
// and missed the C: plugins tree it takes (3.7.1, the windows-2025 job). Every such path in a run lands on ONE drive, the
// anchor's, so a target and an allowance spelled alike (`/dev/null` against `/dev`) still meet. Anything else resolves
// as before. `P` and `platform` are for the tests.
const DRIVELESS_ROOT = /^[\\/](?![\\/])/;
export const resolveOn = (p: unknown, anchor: string | null | undefined, P: typeof path = path, platform: string = process.platform): string => {
  const n = nativePath(p, platform);
  return platform === 'win32' && anchor && DRIVELESS_ROOT.test(n) ? P.resolve(anchor, n) : P.resolve(n);
};
// os.homedir() THROWS on Windows when USERPROFILE is set but empty (uv_os_homedir ENOENT), and a hook calling it at
// load crashed with exit 1 - failing open (2.1.7, the windows-2025 job). HOME answers then: Git Bash expands `~` from it.
export const homeDir = () => { try { return os.homedir() || process.env.HOME || ''; } catch { return nativePath(process.env.HOME || ''); } };

export const present = (value: string | null | undefined): value is string => Boolean(value);

// ---- the lexer and the word readers ----
export const LEX_SPECIAL = new Uint8Array(128); // the characters the lexer reads; a run of any other is plain word text
for (const ch of '\\$()"\'`#<{}[]\n;&| \t') LEX_SPECIAL[ch.charCodeAt(0)] = 1;
export const COMMENT_AFTER = new Set([' ', '\t', '\r', '\n', '\f', '\v', ';', '&', '|', '(', '>']);
export const CMD_BEFORE = new Set([';', '&', '|', '(', '\n', '`']);
export const CMD_KEYWORD_BEFORE = /(?:^|[\s;&|(`])(?:then|do|else|elif|if|while|until|\{|!)$/;
export const WORD_END = /[\s;&|()<>]/;
// The letter escapes of `echo`, `printf` and `$'...'`.
export const LETTER_ESCAPES: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\' };
export const PLAIN_WORD = /^[^"'\\$]*$/;
// A Windows path written bare on Windows (`C:\Users\x\f.txt`, `\\server\share\f`, `if=C:\x`) is the path the session
// means, never bash's escape of each letter. Read as bash it collapsed to `C:Usersxf.txt`, a relative name, so every
// guard judged an out-of-project write, a `-C` into a sibling repo and a credential read as this project's own file
// (2.1.6 CI: the windows-2025 job red on 30 guard cases; the reader before the one-shell rewrite kept the backslashes).
export const WIN_PATH_WORD = /^(?:[\w.-]*=)?(?:[A-Za-z]:\\|\\\\)[^"'$`]*$/;
// A sed/perl SCRIPT is not a path: `sed -i '' '/^DIVIDER$/d' <file>` had its address form read as
// an absolute path and denied (replayed: exit 2, while `'s/a/b/'` exit 0 - it is not explicit, so
// it never reached the check). A leading-slash token whose body carries a regex metacharacter and
// which ends in sed command letters is a script; `/abs/path` has no metacharacter and stays a path.
export const SED_SCRIPT = /^\/(?=[^/]*[\^$*+?\[\]\\.])[^/]*\/[a-zA-Z]*$/;
// The narrow form above only recognizes an address carrying a REGEX metacharacter, so a LITERAL
// address (`/ApPermissionGuard/d`), a substitution (`s/a/b/`) and a line address (`1,$d`) were all
// judged as out-of-project PATHS - 3 of 8 cross-write blocks in the audited corpus were sed scripts
// read that way. This form covers them, and it is applied ONLY to the sed/perl route: on the
// rm/chmod route those same tokens really are paths. The trailing command letter set is kept to
// the address commands (`d p q =`) so `/etc/passwd` and `/tmp/file.txt` still read as paths.
// Audit 2026-10-10 C13: a substitution with another delimiter (`s#a#b#g`, `s|a|b|`) and an address's text command
// (`/^Build waves/a\ X`, `3i\ line`, `$a text`) are scripts too - read as paths, they blocked in-project edits as
// cross-project writes (5e550039, 5e550042) and filled COMPACT-STATE with sed scripts (5e550045). The other delimiters
// are the ones scripts use; a `.`, `-` or `_` stays out, so `s.a.b.ts` is still a file.
const SED_ADDR = String.raw`(?:\/(?:[^/\\]|\\.)*\/|\$|\d+)(?:,(?:\/(?:[^/\\]|\\.)*\/|\$|\d+))?`;
export const SED_SCRIPT_ARG = new RegExp(String.raw`^(?:${SED_ADDR}[dpq=]|[sy]([/#|:,@!~+%^;])(?:(?!\1)[^\\]|\\.)*\1(?:(?!\1)[^\\]|\\.)*\1[a-zA-Z0-9]*|(?:${SED_ADDR})?[aic](?:\\|\s)[\s\S]*)$`);

// ---- what is carried into a shell ----
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
// The command names whose script is the project's own: a Makefile target or a package.json script.
export const MAKES: ReadonlySet<string> = new Set(['make', 'gmake']);
export const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun']);
export const GLOB_CHARS = /[*?[]/;
// How a script file is read: a head to judge it by, then chunks.
export const SCRIPT_HEAD = 4096;
export const SCRIPT_CHUNK = 64 * 1024;
export const NAME_WORD = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/;
// Prints nested past this are unread.
export const PRINT_DEPTH = 8;
// A loop list, or a value bound to a name, is read to this many characters; a longer one is judged as naming git.
export const LIST_MAX = 1024;
export const ASSIGNING = new Set(['read', 'readarray', 'mapfile', 'getopts', 'declare', 'typeset', 'local', 'export', 'readonly', 'unset', 'let', 'vared', 'coproc', 'zparseopts', 'zstyle', 'zformat', 'strftime', 'sysread', 'getln', 'zregexparse', 'pcre_match']);
export const SOURCING = new Set(['eval', 'source', '.']);
export const DEEP_WHY = 'output printed through substitutions nested too deep to read, or inside a parameter expansion whose value decides where it lands';
export const ODD_WHY = 'a printf conversion the reader does not model (a * width, a float or an unknown one), printing text a shell then runs';
export const STDIN_FILE = /^\/(?:dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/;
export const PRINT_CAP = 1 << 20;
export const PRINTF_SPEC = /%([-+ #0]*)(\*|\d*)(?:\.(\*|\d*))?([A-Za-z%])/y;
// The passes of a printf format over its arguments, at most.
export const PRINTF_PASSES = 1000;
export const STDOUT_FILES = new Set(['/dev/stdout', '/dev/fd/1', '/proc/self/fd/1']);
export const STDERR_FILES = new Set(['/dev/stderr', '/dev/fd/2', '/proc/self/fd/2']);

// ---- make, blocks and loops ----
// How far a Makefile is followed: includes in includes, targets, prerequisites of prerequisites, and a variable in a variable's value.
export const MAKE_INCLUDES = 3;
export const MAKE_TARGETS = 1000;
export const MAKE_DEPTH = 1000;
export const MAKE_EXPANSIONS = 5;
export const MAKEFILES: readonly string[] = ['GNUmakefile', 'makefile', 'Makefile'];
// The words that open and close a block whose output is one stream: a group, a loop, an if, a case
export const BLOCK_OPEN = new Map([['{', '{'], ['for', 'loop'], ['while', 'loop'], ['until', 'loop'], ['select', 'loop'], ['if', 'if'], ['case', 'case']]);
export const BLOCK_CLOSE = new Map([['}', '{'], ['done', 'loop'], ['fi', 'if'], ['esac', 'case']]);
// What closes the delimited argument of a glob qualifier that opens with a bracket.
export const QUAL_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
export const QUAL_AFTER = /[^\s$<>=|&;()`{]/; // the character a qualifier list opens after: the end of a glob word
// zsh's `${(flags)name}`: the flags run matched once, never backtracked (the twelfth review: 30 s on an open run; the
// thirteenth: a bound of 32 missed a longer run)
export const PARAM_E = /\$\{\((?=([^()$]*))\1\)([A-Za-z_]\w*)/g;
// Loops binding one name past this are not read as its words.
export const HEADS_MAX = 1024;

// ---- git ----
export const NAMES_GIT = /g[\\'"]*i[\\'"]*t/i;
// A file past this is judged as naming git, unread.
export const NAMES_GIT_BYTES = 64 * 1024 * 1024;
// The characters of text gitWord keeps answers for.
export const GIT_WORDS_MAX = 4 * 1024 * 1024;
// A git call that prints a path or a ref, never git's name.
export const GIT_VALUE = /^\s*(?:\S*[\\/])?git(?:\.exe)?\s+(?:-C\s+\S+\s+)?(?:rev-parse|symbolic-ref|merge-base|ls-files|branch\s+--show-current)\b/i;
// Every git subcommand: git never lets an alias shadow one.
export const GIT_BUILTINS = new Set(('add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore '
  + 'check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph '
  + 'commit-tree config count-objects credential describe diagnose diff diff-files diff-index diff-tree difftool fast-export '
  + 'fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc '
  + 'get-tar-commit-id grep gui hash-object help hook index-pack init instaweb interpret-trailers log ls-files ls-remote '
  + 'ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mergetool mktag mktree '
  + 'multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull push range-diff read-tree '
  + 'rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm scalar send-email '
  + 'send-pack shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule '
  + 'switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit '
  + 'verify-pack verify-tag version whatchanged worktree write-tree').split(' '));
// The variables git finds its configuration by.
export const LOOKUP_ENV = /^(?:GIT_CONFIG\w*|HOME|XDG_CONFIG_HOME|GIT_DIR|GIT_WORK_TREE)$/;
// Alias tables read in one run, characters its expansions add, and passes for an alias of an alias.
export const ALIAS_TABLES = 32;
export const ALIAS_TEXT = 64 * 1024;
export const ALIAS_PASSES = 5;
export const GIT_LOOKUP_MS = 3000;
export const GIT_LOOKUP_BUFFER = 4 * 1024 * 1024;
// The stash subcommands that read.
export const GIT_READ_STASH = new Set<string | undefined>(['list', 'show']);
// Git's global options whose value is the next word.
export const GIT_VALUE_LONG = new Set(['--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source', '--shallow-file']);

// ---- the write rules ----
// Remove-Item's family deletes (the done gate counts it as a removal, like `rm`); the rest write.
export const PS_REMOVE = new Set(['remove-item', 'ri', 'del', 'erase', 'rd']);
export const PS_WRITE = new Set(['set-content', 'add-content', 'out-file', 'clear-content', 'new-item', 'ni', ...PS_REMOVE, 'move-item', 'mi', 'move',
  'copy-item', 'cpi', 'copy', 'rename-item', 'rni', 'ren']);
export const PS_PATH_PARAMS = new Set(['path', 'literalpath', 'lp', 'pspath', 'filepath', 'destination']);
export const PS_VALUE_PARAMS = new Set(['value', 'encoding', 'itemtype', 'type', 'filter', 'include', 'exclude', 'stream', 'credential',
  'delimiter', 'width', 'inputobject', 'newname', 'name', 'target', 'erroraction', 'ea', 'warningaction', 'wa', 'informationaction',
  'ia', 'errorvariable', 'ev', 'warningvariable', 'wv', 'outvariable', 'ov', 'outbuffer', 'ob', 'pipelinevariable', 'pv']);
// Move-Item and Rename-Item take their SOURCE away as `mv` does: the -Path-like value, else the first positional word (a destination or a new name is no source).
export const PS_MOVE = new Set(['move-item', 'mi', 'move', 'rename-item', 'rni', 'ren']);
// PowerShell's own twins of `tee`, `curl -o`, `unzip -d` and tar's created archive (hooks audit 2026-11-29
// B14-RG1: each passed every guard while its Bash twin was judged). Per cmdlet: `out`, the parameters and aliases
// naming what it writes; `values`, its other parameters that take a value; `at`, the position the written path
// takes when no parameter names it (-1: none), one lower for each parameter of `before` the call names - an
// earlier positional one, or Tee-Object's -Variable, whose parameter set writes no file (each cmdlet's page on
// learn.microsoft.com, read 2026-11-29). A parameter is matched by its full name or an alias, as psTargets does.
const PS_TEE = Object.freeze({ out: ['filepath', 'path', 'literalpath', 'pspath', 'lp'], values: ['variable'], at: 0,
  before: ['variable'], what: 'a `tee` write' });
const PS_FETCH = Object.freeze({ out: ['outfile'], values: [], at: -1, before: [],
  what: 'a download, extract or patch destination' });
const PS_COMPRESS = Object.freeze({ out: ['destinationpath'], values: ['path', 'literalpath', 'pspath', 'compressionlevel'],
  at: 1, before: ['path', 'literalpath', 'pspath'], what: 'a download, extract or patch destination' });
const PS_EXPAND = Object.freeze({ ...PS_COMPRESS, extracts: true });
export const PS_OUT = new Map<string, PsRow>([['tee-object', PS_TEE], ['invoke-webrequest', PS_FETCH], ['iwr', PS_FETCH],
  ['invoke-restmethod', PS_FETCH], ['irm', PS_FETCH], ['compress-archive', PS_COMPRESS], ['expand-archive', PS_EXPAND]]);
// unlink, shred and the trash CLIs remove a file like rm (E1-2c): each operand is a target. shred's -n / -s values are counts.
export const FS_CHANGE = new Set(['rm', 'rmdir', 'mkdir', 'touch', 'truncate', 'chmod', 'chown', 'rimraf', 'unlink', 'shred', 'trash', 'trash-put']);
// The options of these verbs that take the next word: a count, a size, a mode, a time or a file read only for its time.
export const FS_VALUE: Record<string, RegExp> = {
  shred: /^(?:-[ns]|--iterations|--size)$/,
  touch: /^(?:-[acfhm]*[drt]|--date|--reference|--time)$/,
  truncate: /^(?:-[co]*[rs]|--reference|--size)$/,
  mkdir: /^(?:-[pv]*m|--mode)$/,
};
export const COPY_VERBS = new Set(['cp', 'mv', 'ln', 'install', 'rsync']);
// perl's in-place flag, alone or ending a cluster.
export const IN_PLACE = /^-[A-Za-z]*i(?![A-Za-z0-9_])/;
// What BSD sed takes as the backup suffix of a bare `-i`.
export const SED_SUFFIX = /^(?:\.[\w.~-]*)?$/;
export const WRITE_REDIRS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);

// ---- interpreter scripts and the whole-file print verbs ----
// The runtimes a script is handed to, and the flags it follows.
export const INTERP = /^(?:python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|osascript|pwsh|powershell)$/;
export const SCRIPT_FLAG = /^(?:-[A-Za-z]*[eEcr]|-p|--eval|--print|-Command|-command)$/;
const LIT = String.raw`(["'])([^"'\n]+)\1`;
const DESTRUCTIVE = 'write_text|write_bytes|unlink|mkdir|rmdir|rename|replace|touch|chmod';
// a write verb whose FIRST argument is the path
export const WRITE_CALL = new RegExp(String.raw`\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile|unlinkSync|unlink|rmSync|rmdirSync|rmdir|mkdirSync|mkdir|makedirs|removedirs|renameSync|rename|copyFileSync|copyfile|copy2|truncateSync|truncate|chmodSync|chmod|remove|rmtree|move|touch)\s*\(\s*${LIT}`, 'g');
// `open(path, 'w')` - a bare `open(path)` is a READ; the mode is read as one quoted word, then tested
export const OPEN_CALL = new RegExp(String.raw`\b(?:open|fopen)\s*\(\s*(?:[fFrRbBuU]{1,2}(?=["']))?${LIT}\s*,\s*(["'])([^"'\n]*)\3`, 'g');
// pathlib, chained: `Path('…').write_text(…)`
export const PATH_CALL = new RegExp(String.raw`\bPath\s*\(\s*${LIT}\s*\)\s*\.\s*(?:${DESTRUCTIVE})\b`, 'g');
// `f = Path('…')` … `f.unlink()` - the literal and the destructive call are statements apart, so the binding is
// followed by NAME; every receiver of a destructive call is collected once, then each binding is looked up in it.
export const PATH_BIND = /(\w+)\s*=\s*(?:pathlib\.)?Path\s*\(\s*(["'])([^"'\n]+)\2/g;
export const DESTROYED = new RegExp(String.raw`(\w+)\s*\.\s*(?:${DESTRUCTIVE})\b`, 'g');
// A string bound to a name (`p = '...'`, `const f = "..."`), and the write calls that take a NAME as their path.
export const STR_BIND = /(?:^|[\s;{(,])(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*=\s*(["'])([^"'\n]+)\2\s*(?=[;,)\n]|$)/gm;
export const OPEN_NAME = /\b(?:open|fopen)\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*(?:mode\s*=\s*)?(["'])([^"'\n]*)\2/g;
export const WRITE_NAME = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*([A-Za-z_$][\w$]*)\s*[,)]/g;
export const PATH_NAME_CALL = new RegExp(String.raw`\bPath\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\.\s*(?:write_text|write_bytes)\b`, 'g');
// A write whose path is the script's own argument (`process.argv[1]`, `sys.argv[1]`) takes the shell word handed to it,
// and one whose path is any other expression (`path.join(...)`, a template) is computed (audit 2026-10-20, found beside
// C25: `node -e 'require("fs").writeFileSync(process.argv[1], ...)' <path>` registered no write at all).
export const WRITE_ARGV = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*(?:process|sys)\.argv\[(\d+)\]/g;
export const OPEN_ARGV = /\b(?:open|fopen)\s*\(\s*sys\.argv\[(\d+)\]\s*,\s*(?:mode\s*=\s*)?(["'])([^"'\n]*)\2/g;
export const WRITE_EXPR = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*(?!["']|[A-Za-z_$][\w$]*\s*[,)]|(?:process|sys)\.argv\[\d+\])(?=\S)/g;
// .NET's file API, called from PowerShell (the tool's own command, or a `pwsh -Command` / heredoc script): the path it
// writes, and a Copy / Move / Replace's destination - a Move's or Replace's source is removed too (audit 2026-10-30 HK-14:
// `[IO.File]::WriteAllText('<sibling>/f', ...)` passed). Literal paths only, like every runtime write here.
export const PS_FILE_CALL = /\[(?:System\.)?IO\.(?:File|Directory)\]::(WriteAllText|WriteAllLines|WriteAllBytes|AppendAllText|AppendAllLines|AppendText|CreateText|CreateDirectory|Create|Delete|OpenWrite|Copy|Move|Replace)\s*\(\s*(["'])([^"'\n]+)\2(?:\s*,\s*(["'])([^"'\n]+)\4)?/gi;
// The target a script's computed write reports: a variable spelling, so a guard that cannot judge `$NAME` skips it.
export const UNKNOWN_WRITE = '$UNKNOWN_INTERPRETER_WRITE';
// The whole-file print verbs: the ONE table (audit 2026-10-30 a0; HK-06, HK-19).
// The commands that print a file's whole content under another name than `cat` - each was found printing a credential
// file raw past the secret guard (`shuf .env`, `vis .env`, `join -t= -v1 .env /dev/null`, `gzip -c .env | gunzip`) or a
// 700-line source past the read guard (`shuf big.ts`). Per verb: `values` - the one-letter flags that take a value (its
// operand is no file; the long ones are LONG_VALUES), `needs` - flags without which it prints nothing (a compressor writes a
// file unless told `-c`), `none` - flags with which it reads no file (`shuf -e` echoes its words), `bounded` - flags that
// cap what it prints, `digits` - `-1` / `-2` are flags (join's fields), never operands, `levels` - a digit is a flag in
// any cluster (a compressor's `-9c`). printedFiles(verb, argv) names
// the files a call prints and whether it is bounded; null when the verb prints none. Both guards read this table.
export const LONG_VALUES = /^--(?:tabs|width|lines|key|output|separator|suffix|field-separator|head-count|input-range|random-source|read-bytes|bytes|skip-bytes|format|address-radix)$/;
// `levels`: a digit is a flag (a compression level), alone or in a cluster - `-9`, `-9c`, `-19` (final review 2026-10-30,
// FB: `gzip -9c <file>` read `-9c` as the file, and the secret guard kept a local workaround)
const COMPRESSOR: PrintSpec = { values: 'S', needs: ['-c', '--stdout', '--to-stdout'], levels: true };
export const PRINT_VERBS = Object.freeze(Object.fromEntries(Object.entries<PrintSpec>({
  cat: { values: '' }, tac: { values: 's' }, nl: { values: 'bdfhilnsvw' }, rev: { values: '' }, fmt: { values: 'wgpdlt' },
  expand: { values: 't' }, unexpand: { values: 't' }, fold: { values: 'w' }, pr: { values: 'hlowWsSNe' },
  od: { values: 'tjNAw', bounded: ['-N', '--read-bytes'] }, xxd: { values: 'lscgo', bounded: ['-l'] },
  hexdump: { values: 'efns', bounded: ['-n'] }, base64: { values: 'w' }, strings: { values: 'not' }, paste: { values: 'd' },
  column: { values: 'scNR' }, sort: { values: 'ktoST' }, uniq: { values: 'fsw' },
  zcat: { values: 'S' }, gzcat: { values: 'S' }, zmore: { values: '' }, zless: { values: '' }, bzcat: { values: '' },
  xzcat: { values: '' }, zstdcat: { values: '' }, lz4cat: { values: '' },
  shuf: { values: 'nio', bounded: ['-n', '--head-count'], none: ['-e', '--echo', '-i', '--input-range'] },
  vis: { values: 'Fe' },
  join: { values: 'aejot12v', digits: true },
  gzip: COMPRESSOR, gunzip: COMPRESSOR, bzip2: COMPRESSOR, bunzip2: COMPRESSOR, xz: COMPRESSOR, unxz: COMPRESSOR,
  lzma: COMPRESSOR, unlzma: COMPRESSOR, zstd: COMPRESSOR, unzstd: COMPRESSOR, lz4: COMPRESSOR, brotli: COMPRESSOR,
}).map(([k, v]): [string, Readonly<PrintSpec>] => [k, Object.freeze({ ...v })])));
