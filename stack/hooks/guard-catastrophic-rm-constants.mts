// The named values of the rm guard: what it reads in a command, in git's answers and in a worktree, and how long and how much it reads.
import type { GitSpec } from './guard-catastrophic-rm-types.mts';

// ---- the recursive rm -------------------------------------------------------------------------------------------
// The command words that delete: rm, and the PowerShell cmdlet with its aliases.
export const REMOVE_VERBS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
// How a target names a folder's CONTENT and not the entry itself: a trailing separator, `/*`, `/.` or `/..` (a climb
// back from inside a link's target).
export const CONTENT_NAMED = /[\\/](?:[*.]|\.\.)?$/;
// find's leading option that follows links, alone or in a cluster.
export const FIND_FOLLOWS = /^-[EPXdsx]*[HL][EHLPXdsx]*$/;
// macOS spells every path a second time under the data volume's firmlink.
export const DATA_ALIAS_PREFIX = /^\/System\/Volumes\/Data(?=\/|$)/;
// PowerShell parameters whose VALUE is a pattern or a name, never a target: `-Include *` narrows the
// delete to what matches under the path, so the `*` is not the cwd.
export const VALUE_PARAMS = /^-(?:filter|include|exclude|credential|stream)$/i;
// PowerShell's list items: `a, b` and `a,b` are one argument of two items.
export const LIST_ITEM_RE = /(?:"[^"]*"|'[^']*'|[^,])+/g;
// A PowerShell listing piped into a remove: `Get-ChildItem <target> | Remove-Item -Recurse`.
export const LISTERS = new Set(['get-childitem', 'gci', 'ls', 'dir', 'get-item', 'gi']);
// A commit message is data: git never runs it. The text before a quoted span ends in a `git commit`-like call's message flag (`-m`, `-am`, `--message=`),
// so the span is that message. A span of any other command is shell for this guard - a script a wrapper runs (`ssh host "cd /; rm -rf /"`, `docker exec c sh -c
// "..."`, `su -c`, `powershell -Command`) keeps being split at its separators, as it always was.
export const MESSAGE_HEAD_RE = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:\S*\/)?git\s+(?:-C\s+\S+\s+)*(?:commit|tag|merge|revert|cherry-pick|notes\s+(?:add|append))\b/;
export const MESSAGE_FLAG_RE = /^\s(?:-[A-Za-z]*m\s*|--message(?:=|\s+))$/;
export const MESSAGE_SPAN_PREFIX = new RegExp(`${MESSAGE_HEAD_RE.source}[\\s\\S]*?${MESSAGE_FLAG_RE.source.slice(1)}`);
// How much of the command's own opening the prompt names.
export const TARGET_NAME_MAX = 80;
// The end of a sentence with more text after it. A `.` ends one only after a character that is no space and no dot: a `.` or
// `..` path word (`cd ..`, `. ./env.sh`) is no stop.
export const OPENING_SENTENCE_END = /(?:(?<=[^\s.])\.|[!?])(?=\s)/;

// ---- a `find` that deletes --------------------------------------------------------------------------------------
// find's own leading options, before the start points (`-D` takes a value; -E, -X, -s and a cluster with -d or -x are BSD's;
// a lone -d or -x is left to the filters below, which ask).
export const FIND_LEAD = /^-(?:(?![dx]$)[EHLPXdsx]+|O\d*)$/;
// Expression words that do not narrow what find walks - traversal and depth options, the type test (every
// file of a kind is still the tree's content), the print actions and `-prune` / `-quit` (actions, not tests;
// `-delete` turns on `-depth`, under which `-prune` does nothing). `-mindepth 1` keeps the start point itself
// and still empties it.
export const FIND_WIDE = new Set(['-mindepth', '-maxdepth', '-depth', '-d', '-xdev', '-mount', '-x', '-type', '-xtype', '-follow',
    '-noleaf', '-ignore_readdir_race', '-noignore_readdir_race', '-daystart', '-warn', '-nowarn', '-print', '-print0',
    '-ls', '-true', '-a', '-and', '!', '\\!', '-not', '-prune', '-quit']);
export const FIND_WIDE_VALUE = new Set(['-mindepth', '-maxdepth', '-type', '-xtype']);
// The filter tests that take a value: it is consumed, so `-name "("` names a file and never opens a group.
export const FIND_TEST_VALUE = /^-(?:i?name|i?path|i?wholename|i?regex|i?lname|[ac]?newer|newer[aBcmt][aBcmt]|[acm](?:time|min)|size|perm|user|group|uid|gid|links|inum|samefile|used|fstype|context)$/;
export const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
export const FIND_EXEC_END = new Set([';', '\\;', '+', '\\']);

// ---- what stands in `.git` and is no history --------------------------------------------------------------------
// What a stuck operation leaves in `.git` - `rebase-merge`, `rebase-apply`, `sequencer`, a `*.lock`, the `*_HEAD` markers -
// is no history, and removing it is the documented way out.
export const GIT_TRANSIENT = /^(?:rebase-merge|rebase-apply|sequencer|[^/]*\.lock|MERGE_[A-Z_]+|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_[A-Z_]+|AUTO_MERGE)(?:\/|$)/;
// What git regenerates or keeps only as a leftover is no history either (final review 2026-10-30, FB - the lead's ruling):
// `refs/original` (filter-branch's backup refs, removed by hand by its own docs), one linked worktree's admin dir
// `worktrees/<name>` (what `git worktree prune` removes) and `lfs/tmp`. A submodule's repository `modules/<path>` (its
// unpushed commits) and `hooks` stay blocked; the denial names the submodule's safe route.
export const GIT_REGENERABLE = /^(?:refs\/original|worktrees\/[^/]+|lfs\/tmp)(?:\/|$)/;

// ---- the raw text, where the shared reader is missing -----------------------------------------------------------
export const RM_TARGETS = new Set(['/', '/*', '~', '~/', '~/*', '$HOME', '${HOME}', '$HOME/', '${HOME}/', '$HOME/*', '${HOME}/*',
    '.', './', './*', '..', '../', '../*', '*', '$PWD', '${PWD}', '$PWD/', '$PWD/*', '${PWD}/*']);
export const PIPED_SCRIPT = /\|\s*(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?=\s*(?:$|[;&|)]|-[a-zA-Z]*s\b))/;
// git takes any prefix of `--force`.
export const FORCED_RE = /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/;

// ---- a runtime's delete -----------------------------------------------------------------------------------------
// How a script names the home directory and the cwd.
export const RT_HOME = [
    /^os\.path\.expanduser\(\s*(['"])~\1\s*\)$/, /^(?:pathlib\.)?Path\.home\(\s*\)$/, /^os\.environ\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/,
    /^os\.(?:environ\.get|getenv)\(\s*(['"])(?:HOME|USERPROFILE)\1\s*\)$/, /^(?:require\(\s*(['"])(?:node:)?os\1\s*\)|os)\.homedir\(\s*\)$/,
    /^process\.env(?:\.(?:HOME|USERPROFILE)|\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\])$/, /^\$ENV\{\s*(['"]?)(?:HOME|USERPROFILE)\1\s*\}$/,
    /^glob\(\s*(['"])~\1\s*\)$/, /^Dir\.home$/, /^ENV\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/, /^\$(?:HOME|env:(?:HOME|USERPROFILE))$/i,
    /^\[(?:System\.)?Environment\]::GetFolderPath\(\s*(['"]?)UserProfile\1\s*\)$/i,
];
export const RT_CWD = [/^os\.getcwd\(\s*\)$/, /^process\.cwd\(\s*\)$/, /^Dir\.pwd$/, /^\$PWD$/, /^\(?\s*Get-Location\s*\)?$/i, /^(?:pathlib\.)?Path\.cwd\(\s*\)$/];
// The calls that delete a tree: the first group recurses on its own, the others only where their options say so - node's
// `rm` / `rmdir` on any receiver (`fs.`, `require('fs').`, `fsp.`), and .NET's `Delete`.
export const RT_DELETE = /(?:\b(shutil\.rmtree|File::Path::rmtree|rmtree|remove_tree|rimraf(?:\.sync)?|(?:fse|fsExtra|fs)\.(?:removeSync|remove|emptyDirSync|emptyDir)|FileUtils\.(?:rm_rf|rm_r|remove_dir|remove_entry(?:_secure)?|rmtree))|((?<=[\w$)\]])\.(?:rmSync|rmdirSync|rm|rmdir))|(\[(?:System\.)?IO\.Directory\]::Delete|\bDirectory\.Delete))(\s*\(|[ \t]+(?=\S))/g;
// The words one of those calls holds: a script with none of them is not read.
export const RT_WORDS_RE = /rmtree|remove_tree|rimraf|rm_r|remove_dir|remove_entry|\brm(?:Sync|dir|dirSync)?\s*\(|remove(?:Sync)?\s*\(|emptyDir|Delete\s*\(/;

// ---- a discard, as git reads its argv ---------------------------------------------------------------------------
// A git read cut by its timeout is no clean tree (the commit guard's gap before cda4d57a): the discard is refused with a
// retry. A git that answered - not a repository, git absent - still reads as no loss.
export const GIT_TIMEOUT_MS = 5000;
export const GIT_MAX_BUFFER = 256 * 1024 * 1024; // the scan's own listing buffer: a large dirty tree is read, not cut
export const GIT_OVERFLOW = 'ENOBUFS';
export const GIT_TIMEOUT_BLOCK = `Blocked: git did not answer within ${GIT_TIMEOUT_MS / 1000}s, so the guard could not read what this command discards. A busy machine does this; nothing is wrong with the command itself. Run the same command again.`;
export const GIT_TIMEOUT_ROUTE = 'run the same command again';
// The only text before a git call that surely moves it: `cd <plain folder> &&`, once or more, from the start of the
// command; and any word that may move the shell at all.
export const CD_CHAIN = /^\s*(?:cd[ \t]+(?:"[^"$`\\\n]*"|'[^'\n]*'|(?!-)[^\s;&|()<>"'$`\\{}]+)[ \t]*&&\s*)+$/;
// The last `cd` of the text and its folder, and what tells whether it holds for the text after it: a leading
// `set -e` over a `cd` that is a plain statement, an `&&` right behind it, the quoted words, joined lines and whole
// groups that end no chain, and the separators that do. A folder `mkdir` or `git init` makes there is filled in for `%`.
// Every `cd` with its folder, read in one pass: one pattern that also looks for a later one reads the rest once per `cd`.
export const CD_WORD_FOLDER = /(?<![\w-])cd(?=([ \t]+)("[^"\n]*"|'[^'\n]*'|[^\s;&|]+))/g;
export const CD_AGAIN = /(?<![\w-])cd[ \t]/;
export const ERREXIT = /^\s*set[ \t]+(?:-[A-Za-df-z]*e[A-Za-z]*|-o[ \t]+errexit)\b/; // `-E` is another option
export const ERREXIT_OFF = /(?<![\w-])set[ \t]+(?:\+[A-Za-df-z]*e|\+o[ \t]+errexit)/;
export const STATEMENT_START = /[;\n][ \t]*$/;
export const CONDITION_OPEN = /(?<![\w-])(?:if|elif|while|until|!)[ \t\n;]*$/;
export const STATEMENT_END = /^(?:[^;\n&|]|>&|&>)*[;\n]/;
export const CHAINED = /^[ \t]*&&/;
// A quote nobody closed is matched to the end too, so the next one is not read again from there; it is left as it is.
export const QUOTED_WORD = /"(?:\\[\s\S]|[^"\\])*("|\\?$)|'[^']*('|$)/g;
export const NEST_ROUNDS = 16; // groups nested deeper than this are not read: the chain counts as broken
export const JOINED_LINE = /\\\n|(?<=&&|\|)[ \t]*\n/g;
export const WHOLE_GROUP = /\([^()]*\)|\{[^{}]*\}/g;
export const OPEN_GROUP = /[({][\s\S]*$/;
// A loop, an `if` or a `case` where a command starts is one command of the chain: whole, or still open at the end.
export const WHOLE_COMPOUND = /(?<![\w$./-])(?:for|while|until|if|case|select)(?![\w./=-])(?:(?!(?<![\w$./-])(?:for|while|until|if|case|select|done|fi|esac)(?![\w./=-]))[\s\S])*(?<![\w$./-])(?:done|fi|esac)(?![\w./=-])/g;
export const OPEN_COMPOUND = /(?:for|while|until|if|case|select)(?<=(?:^|&&|[;|({\n])[ \t]*(?:for|while|until|if|case|select))(?![\w./=-])[\s\S]*$/;
export const CHAIN_BREAK =/;|\n|\|\||(?<![&<>])&(?![&>])/;
export const MADE_FOLDER = '(?:^|[;\\n])[ \\t]*(?:mkdir|git[ \\t]+init)(?:[ \\t]+[^\\s;&|]+)*?[ \\t]+(?:"%"|\'%\'|%(?!["\']))(?![\\w./-])';
export const MOVES_RE =/(?:^|[\s;&|({`"'])(?:cd|pushd|popd)(?![\w-])/;
// The verbs `gitPlan` can find a loss in - any other git call has nothing to lose and spawns nothing.
export const LOSS_VERBS = new Set(['checkout', 'restore', 'reset', 'switch', 'clean', 'stash']);
// A `git stash list` or `show` beside the drop reads and moves nothing, so it is no second call: Claude checks the list
// in the same command (the user's session of 2026-11-27, `git stash list && git stash drop`).
export const STASH_READ_SUBS = new Set(['list', 'show']);
// A command that may run a call more than once: a shell loop (zsh's repeat too), xargs, find -exec, fd --exec / -x,
// parallel or watch, `for((` and zsh `foreach` too (fifth review R5-3). The word is read anywhere, an echo's or a comment's included: a false ask is the safe side
// (fourth review N7: a command-position reading missed `{ for`, `time for` and `! for`).
export const LOOPED_RE = /(?:^|[\s;&|(`{!])(?:for|foreach|while|until|select|repeat|xargs|parallel|watch)(?=[\s;(]|$)|\s--?exec(?:dir)?\b|\s-x\s/;
// Per verb: the short letters and long names that take a VALUE, and the long names this guard reads. A
// long option may be cut to any unique prefix, as git's own parser allows (`git reset --har` is --hard).
export const GIT_OPTS: Record<string, GitSpec> = {
    checkout: { short: 'bB', value: ['orphan', 'conflict', 'pathspec-from-file'], flags: ['force', 'patch', 'ours', 'theirs'] },
    restore: { short: 's', value: ['source', 'conflict', 'pathspec-from-file'], flags: ['staged', 'worktree', 'patch', 'ours', 'theirs'] },
    switch: { short: 'cC', value: ['create', 'force-create', 'orphan', 'conflict'], flags: ['force', 'discard-changes'] },
    reset: { short: '', value: ['pathspec-from-file'], flags: ['hard'] },
    clean: { short: 'e', value: ['exclude'], flags: ['force', 'dry-run', 'quiet', 'interactive'] },
};

// ---- the words of a discard, as git gets them -------------------------------------------------------------------
// The verbs whose words can be paths.
export const PATH_VERBS: ReadonlySet<unknown> = new Set(['checkout', 'restore', 'clean']);
// gitPlan and readLoss read a word with a `$` as the whole tree.
export const UNKNOWN_WORD = '$';
// A word whose every `$` is a character: in single quotes, or behind a backslash.
export const LITERAL_DOLLAR_RE = /^(?:'[^']*'|"(?:[^"\\$`]|\\\$)*"|(?:[^\\$'"`]|\\\$)*)$/;
// What git reads in a path as more than a character.
export const PATHSPEC_SPECIAL_RE = /^:|[*?[\]\\]/;
export const WHOLE_USE_RE = /^\$(?:\{([A-Za-z_]\w*)(?:\[[@*]\])?\}|([A-Za-z_]\w*))$/;
export const VAR_NAME_RE = /\$\{?([A-Za-z_]\w*)/g;
// An array item with a key of its own, or with anything the shell runs or cuts at.
export const INDEXED_ITEM_RE = /^#|^~|^\[[^\]]*\]=|[()`<>;&|]/;
// A step that sources a file, which may set the array again; and a loop or `read` that sets `PWD`.
// A line end in the class of what starts a step: the blanks behind a start cross none (`[^\S\n]*`), or a long run of blank
// lines is read again from each of its lines.
export const SOURCES_RE = /(?:^|[;&|\n({]|(?<![\w-])(?:then|do|else))[^\S\n]*(?:\.|source)\s/;
export const PWD_SET_RE = /\bfor\s+PWD\b|\bread\b[^;&|\n]*\bPWD\b/;
export const OWN_FOLDER_RE = /^(?:\$PWD|\$\{PWD\}|\$\(pwd\)|`pwd`)(?=\/)/;
export const BRACE_LIST_RE = /^([\s\S]*?)(?<!\$)\{([^{}]*,[^{}]*)\}([\s\S]*)$/;
export const BRACE_RANGE_RE = /(?<!\$)\{[^{},]*\.\.[^{},]*\}/g;
export const QUOTED_RE = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;
// git's own lists of files, by the flags that leave them a plain list. Any other flag leaves the list unread.
export const GIT_LISTERS: ReadonlyMap<string | null, RegExp> = new Map([
    ['diff', /^(?:--name-only|-z|--cached|--staged|--relative|--no-renames|--merge-base|--diff-filter=[A-Za-z]+)$/],
    ['ls-files', /^(?:-[mdocz]+|--modified|--deleted|--others|--cached|--exclude-standard|--full-name)$/],
]);
export const GIT_FILE_VERBS: ReadonlySet<string | null> = new Set(['diff', 'ls-files', 'status']);
// The git steps that leave the files of a later list as they are.
export const GIT_READS: ReadonlySet<string | null> = new Set(['status', 'log', 'show', 'diff', 'ls-files', 'rev-parse', 'grep', 'fetch', 'branch']);
// A list of unmerged files (`U`), or of deleted ones (`D`), by its filter; and the words of an `ls-files` of deleted files alone.
export const DIFF_FILTER_RE = /^--diff-filter=/;
export const UNMERGED_FILTER_RE = /^--diff-filter=[UD]+$/;
export const DELETED_FILTER_RE = /^--diff-filter=D+$/;
export const DELETED_LIST_RE = /^(?:-d|-dz|-zd|--deleted)$/;
export const DELETED_BESIDE_RE = /^(?:-z|--full-name|--exclude-standard)$/;
export const SIDE_FLAGS: ReadonlySet<string> = new Set(['--ours', '--theirs']);
// A printf format that hands on each word as it is given: `%s` with a separator behind it, or alone for one word.
export const BARE_FORMAT_RE = /^(?:\\[n0]|\s)*(?:%s(?:\\[n0]|\s)+)+$|^%s$/;
export const FILE_LISTERS: ReadonlySet<string> = new Set(['find', 'gfind', 'fd', 'fdfind']);
// The runners beside xargs and find that put a file name into the command they are given.
export const CARRIES_FILES: ReadonlySet<string> = new Set(['parallel', 'fd', 'fdfind']);
// How many characters of names a carrier hands a call are asked about one by one; past it the call is the whole tree.
export const FED_MAX = 16000;
export const PRINT_SPLIT_RE = /\s+|\\[nt0]/;
export const XARGS_HOLE_RE = /^-[0rtpox]*[IJ](.*)$/;
export const XARGS_VALUE_RE = /^(?:-[0rtpox]*[adELnPs]|--(?:arg-file|delimiter|eof|max-args|max-chars|max-lines|max-procs))$/;
export const XARGS_FILE_RE = /^(?:-[0rtpox]*a|--arg-file)/;
// The carriers whose words were read, taken out before LOOPED_RE looks for a loop.
export const CARRIER_WORDS_RE = /(?<![\w-])xargs(?![\w-])|\s-exec(?:dir)?(?![\w-])/g;
// The find words that run, print or read something else than the paths it found, those that join tests, and a plain name.
export const FIND_RUNS_RE = /^-(?:exec(?:dir)?|ok(?:dir)?|f?printf|files0-from|f)$/;
export const FIND_MIXED: ReadonlySet<string> = new Set(['-o', '-or', '!', '-not', '(', ')', ',']);
export const FIND_NAME_RE = /^(?=.*\w)[\w.*? +@-]+$/;

// ---- the texts nothing runs --------------------------------------------------------------------------------------
// The text before a quoted span that a search takes as its pattern (rg's --pre and git grep's -O take a command), and
// before one that `gh` sends to a pull request, an issue or a release.
// git takes a long option cut short (`--op` is --open-files-in-pager); rg does not.
export const SEARCH_SPAN_PREFIX = /^\s*(?:[ef]?grep|rg|git\s+(?:-C\s+\S+\s+)*(?:grep|log))\s(?![\s\S]*(?:--pre|--hostname-bin|--op|-[A-Za-z]*O))[\s\S]*$/;
export const GH_SPAN_PREFIX = /^\s*gh\s+(?:pr|issue|release)\s[\s\S]*\s(?:--(?:body|title|notes|comment)(?:=|\s+)|-[btnc]\s*)$/;
export const PRINT_SPAN_PREFIX = /^\s*(?:echo|printf)\s/;
// A search's text is its pattern only as a word of its own, or behind `=` of one of these options, and never an option.
export const PATTERN_WORD_RE = /(?:\s|(?:^|\s)(?:-e|--regexp|--grep|--format)=)$/;
export const OPTION_TEXT_RE = /^(?:'-|"[-$])/;
// A printed or a searched text is data only where every step of the command is one of this set, by its first words, with no
// word before it but a locale, a time zone or `PAGER=cat`. `rm` and `rmdir` run no text, and their step is judged as it stands.
export const SPAN_STEP_RE = /^\s*(?:(?:(?:LC_\w+|LANG|TZ)=[\w./:-]*|PAGER=cat)\s+)*(?:(?:cd|echo|printf|true|ls|wc|cat|head|tail|sort|uniq|cut|grep|egrep|fgrep|rg|rm|rmdir)(?!\S)|git\s+(?:-C\s+\S+\s+)*(?:grep|log|show|diff|status|add|commit|push|branch|rev-parse|ls-files)(?!\S)|gh\s+(?:pr|issue|release)(?!\S))/;
// A step of the set that keeps, hands on or runs a text after all: it takes it into a variable, writes a file or starts a program.
export const SPAN_STEP_KEEPS_RE = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:printf\s+-v|sort\s(?:[\s\S]*\s)?(?:-[A-Za-z]*o|--(?:o|co))|uniq(?!(?:\s+-[cdDiu]+)*\s*$)|git\s(?:[\s\S]*\s)?(?:--ou|--op|-[A-Za-z]*O)|rg\s(?:[\s\S]*\s)?--(?:pre|hostname-bin))/;
// A brace list, which makes words this reader does not see.
export const BRACE_WORDS_RE = /\{[^{}\s]*(?:,|\.\.)/;
// The redirects that lead to no file.
export const NO_FILE_REDIRECT_RE = /(?:&|\d)?>{1,2}\s*\/dev\/null(?![^\s;&|])|\d?>&[12](?![^\s;&|])/g;
// A group, a substitution or a function's parentheses; and the word that hands on the text of the step before.
export const GROUPS_RE = /[()`]/;
export const LAST_WORD_RE = /\$\{?_(?!\w)/;
export const DEFINES_RE = /\(\s*\)|(?:^|[;&|\n({]|(?<![\w-])(?:then|do|else))[^\S\n]*(?:(?:builtin|command)\s+)*\\?(?:alias|function)\s/;
// What runs a text it is handed: a shell (`ssh` and `crontab` start one), `eval`, `source` or `xargs`, an interpreter or `make`
// behind a pipe, and a file, a variable or `at` run as a step.
export const FEEDS_SHELL_RE =/(?<![\w.-])(?:(?:ba|z|da|k|a|c|tc|fi)?sh|pwsh|powershell|eval|source|xargs|ssh|crontab)(?:\.exe)?(?![\w.-])|\|\s*(?:sudo\s+)?(?:\S*\/)?(?:python[\d.]*|node|ruby|perl|make)(?![\w.-])|(?:^|[;&|\n])[^\S\n]*(?:\$|\/|\.{1,2}[\s/]|(?:at|batch)(?![\w.-]))/;
// An editor named for git, which is handed the message; and what may run a step before the commit after it: a loop or `&`.
export const EDITOR_NAMED_RE = /(?<!\w)(?:GIT_\w*EDITOR|EDITOR|VISUAL)=|(?<![\w-])core\.editor(?![\w-])/i;
export const RUNS_LATER_RE = /(?:^|[;&|\n({!])[^\S\n]*(?:(?:do|then|else|time)\s+)*(?:for|foreach|while|until|select|repeat)(?=[\s;(])|(?<![&<>|])&(?![&>])/;
export const PIPE_RE = /(?<!\|)\|(?!\|)/;
export const SPAN_PREFIX_MAX = 2000;
// The text before a heredoc that is only printed, to the screen or to a file, with no substitution open before it; and before one that is a message.
export const PRINTED_DOC_RE = /^(?:[^(`]*[;&|\n])?[^\S\n]*(?:cat|tee|git\s+commit)\b[^;&|(`\n]*$/;
export const MESSAGE_DOC_RE = /(?:^|[;&|\n])[^\S\n]*(?:git\s+(?:commit|tag|merge)|gh\s+(?:pr|issue|release))(?:\s[^;&|(`\n]*)?\s(?:-[A-Za-z]*m|--message|--body|--notes|-[bn])(?:=|\s+)"?\$\(\s*cat\s*$/;
// A step behind a printed heredoc that surely runs none of its text: any other step may read the file it went to.
export const LATER_STEP_RE = /^\s*(?:(?:git\s+(?:add|commit|status|diff|log|push)|gh\s+(?:pr|issue|release)|cat|ls|wc)\b[^$`<>(]*)?$/;
export const OPENER_REST_RE = /^[^$`<(]*$/;
// Where a printed heredoc goes: each redirect's word, and each word of a `tee`. A file is prose by its ending alone, and
// none in a folder git or husky runs from.
export const DOC_STEP_CUT_RE = /[;\n]|&&|\|\||(?<!>)\|/;
// A step before a printed heredoc, beside the later set: one that changes nothing about where the text goes.
export const EARLIER_STEP_RE = /^\s*(?:(?:cd|mkdir|echo)(?!\S)[^$`<>(]*)?$/;
export const REDIRECT_TO_RE = />{1,2}[|&]?\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g;
export const NO_FILE_RE = /^(?:\d+|-|\/dev\/null)$/;
export const TEE_RE = /^\s*tee(?!\S)/;
export const TEXT_FILE_RE = /\.(?:md|txt|csv)$/i;
export const RUN_FOLDER_RE = /(?:^|[\\/])(?:hooks|\.husky|\.git)(?:[\\/]|$)/i;
// PowerShell's block comment.
export const PS_COMMENT_RE = /<#[\s\S]*?#>/g;
// A delete that is the segment's own command: `eval rm "a / b"` reads its words twice.
export const OWN_REMOVE_RE = /^\s*(?:sudo\s+)?(?:\S*\/)?(?:rm|remove-item|ri|del|erase|rd|rmdir)\s/i;
export const COMPUTED_WORD_RE = /[$<>]\(|`|\$['"]/;
// One word as written, quotes and all: a quoted or an escaped space ends none.
export const WHOLE_WORD_RE = /(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|\S)+/g;

// The state files that say an operation is in progress, by the verb whose `--abort` ends it.
export const ABORTS: Record<string, string[]> = { merge: ['MERGE_HEAD'], 'cherry-pick': ['CHERRY_PICK_HEAD'], revert: ['REVERT_HEAD'], rebase: ['rebase-merge', 'rebase-apply'], am: ['rebase-apply'] };
// How many of a loss's rows the ask lists.
export const ROWS_SHOWN = 10;
// How many distinct calls past the scan budget are still read.
export const OVER_CAP_READS = 16;
// The settings that keep a diff's file names as own-lines.mts reads them, whatever the user's git config says.
export const DIFF_AS_READ = ['-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false'];
export const OVERFLOW_ROW = 'git printed more than the guard reads - not judged';
// A git call with more words than the system starts a program with: E2BIG, and ENAMETOOLONG on Windows. Past about 125,000
// words Node throws a RangeError of its own before it asks the system.
export const TOO_LONG_CODES: ReadonlySet<unknown> = new Set(['E2BIG', 'ENAMETOOLONG']);
export const TOO_LONG_ROW = 'more paths than git can be started with - not judged';

// ---- a removed worktree -----------------------------------------------------------------------------------------
export const RECURSIVE_RE = /^(?:--r(?:e(?:c(?:u(?:r(?:s(?:i(?:ve?)?)?)?)?)?)?)?$|-[a-zA-Z]*[rR])/;
// A word the shell only fills at run time, and one that names several paths.
export const UNREADABLE_RE = /[$`]/;
export const SPECIAL_RE = /[*?[{]/;
export const NOT_AN_OPERAND_RE = /^(?:-.*|\{\}|\+|;|\\;)$/;
// What a glob matcher may read wrong: a negated class, an extended glob, an escape and a step up out of the folder.
export const UNJUDGED_RE = /\[[!^]|[()\\]|(?:^|\/)\.\.(?:\/|$)/;
// A last part that names every entry of its folder: `*`, `.*`, `{*,.*}`.
export const EVERY_ENTRY_RE = /^(?:\*+|\.\*|\{[*?.,]+\})$/;
export const LISTING_RE = /\bworktree[ \t]+list\b/;
// A value that is one `mktemp` call and nothing else.
export const MKTEMP_RE = /^("?)(?:\$\(\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?\)|`\s*mktemp(?:\s[^()`$;&|<>\\\n'"]*)?`)\1$/;
// `-u` and `--dry-run` make nothing: the answer may be a folder that is already there.
export const MAKES_NOTHING_RE = /\s(?:-[a-zA-Z]*u|--dr[a-z-]*)/;
// The variables that can be put into a word: `$x`, `${x}`, `${x[..]}`, `${x:?..}`, and `${x:-default}`, whose default
// is a value too. Any other operator leaves a `$` behind, and the word cannot be read.
export const USE_RE = /\$(?:\{([A-Za-z_]\w*|[0-9@*])(?:\[[^\]}]*\]|:?[-=]([^}$`]*)|:?\?[^}]*)?\}|([A-Za-z_]\w*|[0-9@*]))/g;
export const PLAIN_VAR_RE = /\$\{(?:[A-Za-z_]\w*|[0-9@*])(?:\[[^\]}]*\])?(?::?\?[^}]*)?\}|\$(?:[A-Za-z_]\w*|[0-9@*])/g;
export const POSITIONAL_RE = /^(?:[0-9@*]|args)$/;
// A pipeline or the shell fills these with no word of the command.
export const SHELL_FILLED_RE = /^(?:_|PSItem|input)$/i;
// What hands a script positionals no call shows: `set` with words, `shift`, and a shell given a script and arguments.
export const SETS_POSITIONALS_RE = /(?:^|[;&|({\n])[ \t]*(?:shift(?![\w-])|set[ \t]+(?:[-+][A-Za-z]+[ \t]+)*--|set[ \t]+(?![-+])[^\s;&|#<>])/;
export const INLINE_SHELL_RE = /(?<![\w.-])(?:ba|z|da|k)?sh(?:\.exe)?[ \t]+(?:-[\w-]+[ \t]+)*?-[A-Za-z]*[cs](?![\w-])/;
export const DEFAULT_OPENER_RE = /\$\{\w+:?[-=]/g;
// One word of a `for` list as written, quotes and all.
export const RAW_WORD_RE = /(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\])+/g;
// A variable a word starts with, a `..` step, and what a shell fills with digits or a flag.
export const HEAD_USE_RE = /^\$(?:\{([A-Za-z_]\w*|[1-9@*])\}|([A-Za-z_]\w*|[1-9@*]))/;
export const UP_RE = /(?<![\w.-])\.\.(?![\w.-])/;
export const SPECIAL_VAR_RE = /\$[$?!#]/g;
export const SUBSTITUTION_RE = /\$\(|`/;
// Past this many variables, or values of them, a word cannot be read; past this depth neither.
export const WORDS_MAX = 50;
export const DEPTH_MAX = 20;
export const UNREAD_ROW = 'git cannot say what this worktree holds';
// What a tool makes again. The one list: a dependency or build output folder, skipped only where git ignores that folder
// as a whole (its row ends in '/'), and a generated file by its ending. `bin/` is not one: people keep scripts there.
export const REBUILT_DIR_RE = /(?:^|\/)(?:node_modules|dist|build|out|obj|target|coverage|TestResults|\.angular|\.next|\.nuxt|\.cache|\.turbo|\.vite|\.gradle|\.nuget|__pycache__|\.pytest_cache|\.venv|venv)\/$/;
export const REBUILT_FILE_RE = /(?:\.log\.tmp|\.tsbuildinfo|\.pyc|(?:^|\/)\.DS_Store)$/;
// How many ignored or hidden files the ask names.
export const UNSEEN_NAMED = 3;
export const SHOWN_MAX = 70;
// The index of a large repository, with each entry's mode.
export const INDEX_BUFFER = 64 * 1024 * 1024;
// What `find` takes before its start points, and the only words after them that leave a `-delete` deleting everything.
export const FIND_OPTION_RE = /^-(?:[HLPEXxs]+|O\d*)$/;
export const FIND_NO_TEST_RE = /^-(?:delete|depth|d|xdev|mount|follow|print0?|noleaf|ignore_readdir_race)$/;
export const DEADLINE_MS = 10000;
// What git may print for one worktree.
export const TREE_BUFFER = 8 * 1024 * 1024;
