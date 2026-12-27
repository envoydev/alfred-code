// away-acts-reads-constants.mts - the tables and way texts of the outside-read and program rows: the shell reader of
// away-acts-parts.mts, one part's judgement (away-acts-part.mts) and the whole call's (away-acts-reads.mts).
// A flat hook module by contract (HOOK_MODULES).

import type { FlagRow } from './away-acts-types.mts';

export const PARTS_MAX = 300;
export const LOOP_VALUES_MAX = 20;
export const GLOB_MATCHES_MAX = 200;
// The `glob` and `pattern` of the Grep and Glob tools.
export const SEARCH_PATTERN_MAX = 2000;

// Names alone: any place.
export const LIST_READERS: readonly string[] = ['ls', 'stat', 'du', 'df', 'lsof'];
// Each operand by credentialPlace, a folder by lookThrough.
export const CONTENT_READERS: readonly string[] = ['cat', 'head', 'tail', 'wc', 'cmp', 'grep', 'rg', 'diff', 'sed', 'cut', 'sort', 'uniq', 'nl', 'column'];
// No flag of these writes, runs a program or opens a file named in a list (each manual read, macOS and GNU), so any flag passes.
export const FLAGS_FREE: readonly string[] = ['ls', 'stat', 'df', 'cat', 'cmp'];
// Every other reader by a list of what passes: a whole word of `bare`, or a flag of `values` with the next word.
const COUNT = /^[+-]?\d+[a-zA-Z]{0,2}$/;
export const READ_FLAGS: Readonly<Record<string, FlagRow>> = {
    head: { bare: /^-(?:\d+|[qv]+|[nc][+-]?\d+[a-zA-Z]{0,2})$/, values: { '-n': COUNT, '-c': COUNT } },
    tail: { bare: /^(?:-(?:\d+|[qvr]+|[nc][+-]?\d+[a-zA-Z]{0,2})|\+\d+)$/, values: { '-n': COUNT, '-c': COUNT } },
    wc: { bare: /^-[clmwL]+$/, values: {} },
    du: { bare: /^(?:-[achkmsxgHLP]+|-d\d+|--(?:all|total|summarize|human-readable|apparent-size|max-depth=\d+))$/, values: { '-d': /^\d+$/ } },
    lsof: { bare: /^-(?:[aPnlRtw]+|F\w*|i\S*|s\w+:\w+)$/, values: { '-c': /^[\w.-]+$/, '-d': /^[\w,^-]+$/, '-p': /^[\d,]+$/, '-u': /^[\w,^-]+$/ } },
    sort: { bare: /^(?:-[bdfghiMnRrVcCmsuz]+|-t.|-k[\d.,bdfghiMnRrV]+|--(?:reverse|unique|numeric-sort|human-numeric-sort|version-sort|ignore-case|stable))$/, values: { '-t': /^.$/, '-k': /^[\d.,bdfghiMnRrV]+$/ } },
    uniq: { bare: /^-[cdiu]+$/, values: { '-f': /^\d+$/, '-s': /^\d+$/ } },
    cut: { bare: /^-(?:[bcf][\d,-]+|d.|s|n)$/, values: { '-b': /^[\d,-]+$/, '-c': /^[\d,-]+$/, '-f': /^[\d,-]+$/, '-d': /^.$/ } },
    tr: { bare: /^-[cCdsu]+$/, values: {} },
    nl: { bare: /^-(?:[bhfn][a-z]{1,2}|[ilvw]\d+|p)$/, values: { '-b': /^[atn]$/, '-n': /^(?:ln|rn|rz)$/, '-w': /^\d+$/, '-s': /^[^\0]{0,8}$/ } },
    column: { bare: /^-[tx]+$/, values: { '-s': /^[^\0]{1,8}$/, '-c': /^\d+$/ } },
    date: { bare: /^(?:-[uR]+|-I\w*|--(?:utc|iso-8601(?:=\w+)?|rfc-3339=\w+)|\+[^\0]*)$/, values: {} },
    pgrep: { bare: /^-[aflinovx]+$/, values: { '-u': /^\w+$/, '-P': /^\d+$/ } },
    read: { bare: /^-r$/, values: {} },
};
export const FIND_BARE = /^(?:-(?:[HLPEXdsx]+|print0?|ls|prune|empty|not|and|or|a|o|depth|xdev|mount|quit|true|false|nouser|nogroup)|[()!,])$/;
export const FIND_VALUE = /^-(?:i?name|i?path|i?regex|x?type|maxdepth|mindepth|size|user|group|perm|links|inum|newer\w{0,2}|anewer|cnewer|[acmB](?:time|min)|printf)$/;
// What makes a find's `-name` words say less than the whole of what it lists.
export const FIND_NAME_FLAG = /^-i?name$/;
export const FIND_WIDENS = /^(?:-(?:not|or|o|prune|i?path|i?regex)|[!,])$/;
// The options each git verb takes, a closed list per verb. What a format of `log` or `show` may hold is formatSafe's.
const SHOWN = String.raw`-[psu]|-U\d+|--(?:stat|shortstat|numstat|name-only|name-status|summary|patch|no-patch|no-color|no-ext-diff|no-textconv|no-renames|unified=\d+|diff-filter=\w+)`;
const gitFlags = (more: string): RegExp => new RegExp(`^(?:${more})$`);
export const GIT_VERB_FLAGS: Readonly<Record<string, RegExp>> = {
    log: gitFlags(String.raw`${SHOWN}|-\d+|-n\d+|--(?:graph|decorate|all|branches|tags|merges|no-merges|first-parent|reverse|follow)|--(?:date|since|until|after|before|author|grep|max-count|abbrev)=.*`),
    show: gitFlags(String.raw`${SHOWN}|--(?:date|abbrev)=.*`),
    diff: gitFlags(String.raw`${SHOWN}|-w|--cached|--staged`),
    status: gitFlags(String.raw`-[sbz]+|-u(?:all|no|normal)?|--(?:short|branch|porcelain(?:=v[12])?|untracked-files(?:=(?:all|no|normal))?)`),
    'ls-files': gitFlags(String.raw`-[omdz]+|--(?:others|exclude-standard|modified|deleted|cached)`),
    'rev-parse': gitFlags(String.raw`--(?:show-toplevel|abbrev-ref|is-inside-work-tree|verify|quiet|short(?:=\d+)?)`),
};
// A format or a `pretty` that is built in or written out, with no `%G`: that one checks a signature with the program the config names,
// and any other name is an alias the config fills in.
export const GIT_FORMAT_VALUE = /^(?:oneline|short|medium|full|fuller|reference|raw|t?format:.*|[^%]*%(?!G).*)$/s;
// `%G`, with one of the signs git takes between the `%` and the letter or none.
export const GIT_SIGNATURE = /%[-+ ]?G/;
export const GIT_OUTSIDE: readonly string[] = ['log', 'show', 'status', 'diff', 'ls-files', 'rev-parse'];
export const GIT_PATCH_FLAG = /^(?:-[a-zA-Z]*[pu][a-zA-Z]*|-U\d*|--patch|--unified(?:=.*)?)$/;
export const GIT_NAMES_ONLY_FLAG = /^(?:-s|--(?:stat|shortstat|numstat|name-only|name-status|summary|no-patch))$/;
// The judge's own git call runs nothing the other repository names: no pager, no diff program, no textconv, no file monitor (gitSafe
// sets that one), no signature check, no hook and no fetch of a missing object. Its filters are emptied by name (away-acts-git.mts).
export const GIT_QUIET: readonly string[] = ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false', '-c', 'protocol.allow=never', '-c', 'protocol.ext.allow=never',
    '-c', 'protocol.ssh.allow=never', '-c', 'protocol.file.allow=never', '-c', 'protocol.http.allow=never', '-c', 'protocol.https.allow=never', '-c', 'protocol.git.allow=never'];
// Both names of a renamed file, so no old name hides behind a new one.
export const GIT_QUIET_VERB: readonly string[] = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--name-only', '--format=', '-z'];
export const GIT_NAMES_PLUMBING: readonly string[] = ['--no-renames', '--ignore-submodules=all', '--name-only', '-z'];
export const GIT_FORMAT_FLAG = /^--(?:oneline|format=.*|pretty(?:=.*)?)$/s;
// Windows words that only read, in these forms alone. `tasklist` with a remote host or a login is none of them.
export const TASKLIST_REMOTE = /^(?:\/{1,2}|-)[sup]$/i;
export const REG_HIVE = /^(?:HKLM|HKCU|HKCR|HKU|HKCC|HKEY_[A-Z_]+)(?:\\|$)/i;
export const REG_DEEP = /^(?:\/{1,2}|-)s$/i;
export const REG_SECRET = /\\(?:SAM|SECURITY|Winlogon|Credentials|PuTTY\\Sessions)(?:\\|$)/i;
// A `/s` on a key above one of these prints it.
export const REG_SECRET_KEYS: readonly string[] = ['HKLM\\SAM', 'HKLM\\SECURITY', 'HKLM\\SOFTWARE\\MICROSOFT\\WINDOWS NT\\CURRENTVERSION\\WINLOGON',
    'HKCU\\SOFTWARE\\MICROSOFT\\WINDOWS NT\\CURRENTVERSION\\WINLOGON', 'HKCU\\SOFTWARE\\MICROSOFT\\CREDENTIALS', 'HKCU\\SOFTWARE\\SIMONTATHAM\\PUTTY\\SESSIONS'];
export const WINDOWS_WORDS: readonly string[] = ['tasklist', 'reg', 'net'];
export const GREP_WALK_CLUSTER = /^-[nivclLHhsEFGxwobqaIUrR]+$/;
export const GREP_WALK_LONG = /^--(?:include|exclude|exclude-dir)(?:=.+)?$/;
export const GREP_GLUED = /^-[ABCm]\d{1,6}$/;
export const DIFF_WALK_CLUSTER = /^-[uqscbBiwEZtTapr]+$/;
export const SED_FLAGS: readonly string[] = ['-n', '-E', '-r', '-e', '--quiet', '--silent', '--regexp-extended', '--expression'];
// The whole of a script that passes, one command between two `;`: a print of lines or of a match, and a substitution of plain text.
const SED_WORD = String.raw`[^\/\\\[\];\n]*`;
export const SED_STEP = new RegExp(String.raw`^(?:(?:(?:\d+|\$)(?:,(?:\d+|\$))?)?p|\/${SED_WORD}\/p|s\/${SED_WORD}\/${SED_WORD}\/[gip]*)?$`);
export const COPY_FLAGS = /^-[aprRfnvL]+$/;
export const COPY_RECURSES = /[rRa]/;
export const COPY_FOLLOWS = /[rLH]/;
// The system's own program folders: `/usr/bin/grep` is `grep`. Exactly `<folder>/<name>` as typed, so `/usr/bin/../../tmp/x/grep` is not.
export const SYSTEM_DIRS: readonly string[] = ['/bin', '/usr/bin', '/sbin', '/usr/sbin', '/usr/libexec'];
// Filled in from the hook's own environment, `PWD` from the folder the part runs in; only where the command assigns the name nowhere.
export const KNOWN_VARS: readonly string[] = ['HOME', 'USERPROFILE', 'PWD', 'TEMP', 'TMP', 'TMPDIR'];
// Names the shell, the loader or a reader's program takes by itself. A name of the hook's own environment counts too.
export const ENV_NAMES = /^(?:PATH|HOME|IFS|ENV|BASH_ENV|CDPATH|SHELLOPTS|BASHOPTS|ZDOTDIR|TMPDIR|PAGER|EDITOR|LESS\w*|LD_\w+|DYLD_\w+|GIT_\w+|GREP_\w+|RIPGREP_\w+|TAR_\w+|TAR|CURL_\w+|WGETRC|SYSTEM_WGETRC|XDG_\w+|DOCKER_\w+|COMPOSE_\w+|NODE_\w+|PYTHON\w*|\w+_proxy|\w+_PROXY|path|cdpath|fpath|mailpath|manpath|module_path)$/;
export const REMOVES: ReadonlySet<string> = new Set(['rm', 'mv', 'rmdir']);
export const SHELL_NAMES: readonly string[] = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'];
// Names with a rule of their own beside the readers: such a part with a path outside stops where that rule says no, and never goes to the program rule.
export const OWN_RULE: readonly string[] = ['find', 'git', 'cp', 'rm', 'mv', 'mkdir', 'touch', 'rmdir', 'tar', 'ln', 'curl', 'wget'];
export const TEST_SIGNS = /^(?:=|==|!=|-(?:eq|ne|lt|le|gt|ge|nt|ot|ef))$/;
export const PATHLESS_OK: readonly string[] = ['date', 'echo', 'printf', 'pwd', 'true', 'false', ':', 'read', 'test', '[', 'pgrep'];   // and `docker ps`
export const PIPE_OK: readonly string[] = ['echo', 'printf', 'test', '[', 'true', 'false', ':', 'read', 'tr', 'which', 'command'];    // and every reader
// What reads no file, so no folder a copy brought in can hide one from it.
export const NAMES_NOTHING: readonly string[] = ['echo', 'printf', 'test', '[', 'true', 'false', ':', 'read', 'pwd', 'date', 'pgrep', 'tr', 'cd', 'export', 'which', 'command'];
// The flags of a `grep` that `find -exec` runs: none that names a file or walks by itself.
export const EXEC_GREP_FLAGS = /^-[nivclLHhsEFGxwoqaI]+$/;
// A `find` whose lines are not the paths it finds.
export const FIND_PRINTS = /^-(?:printf|fprint\w*|fls|ls|print0|exec\w*|ok\w*)$/;
export const STREAMS: readonly string[] = ['/dev/null', '/dev/stdout', '/dev/stderr'];
// An interpreter's flags whose next word is code, and a path as code or a heredoc names it.
export const CODE_FLAGS = /^(?:-[ceEp]|--(?:eval|print))$/;
export const CODE_QUOTED = /(['"])([^'"\n\0]{1,400})\1/g;
export const CODE_PATH = /(?<![\w.~/-])(?:~\/|\.{1,2}\/|\/)[^\s'"`;,)(<>|&]+/g;
export const INTERPRETER_NAMES = /^(?:python[\d.]*|node|ruby|perl|bash|sh)$/;
export const PROGRAM_KEY = 'program:';
export const WAY_PATCH = (name: string): string => `The patch shows ${name}: name the files you need after --, or ask for --stat.`;
export const WAY_FOLDER = 'Name the folder: a content search from the home folder or the disk root opens every file under it. Run the same search on the one folder you need.';
export const wayEntry = (name: string): string => `Exclude ${name}, or name a narrower folder: the search or the copy would open it.`;
export const WAY_DASH = 'Put ./ in front of the glob sign: a name there opens with -, and the program reads it as a flag.';
export const WAY_LOOK = 'Name a narrower folder: this one could not be looked through in time, so nobody knows what the command would open.';
export const wayProgram = (scratch: string): string => `Copy what you need into the scratchpad (${scratch}) with cp, and run the program on the copy. Write a text file with the Write tool.`;
