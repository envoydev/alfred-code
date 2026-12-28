// THE NAMED VALUES OF WHAT THE RUN MADE - the patterns, limits and names run-made.mts and its readers judge by; the words of a
// message are in run-words-constants.mts.
// A flat hook module by contract (the installer copies it by name, HOOK_MODULES).

// One literal shell word: single quoted, double quoted with nothing the shell expands, or bare with no operator, glob,
// variable, `~` or escape, and no leading `-`.
const WORD = String.raw`(?:'[^'\n]*'|"[^"$\x60\\\n]*"|[^\s;&|<>$\x60*?\[\]{}()'"\\~#!-][^\s;&|<>$\x60*?\[\]{}()'"\\~#!]*)`;
const CD_LEAD = String.raw`(?:cd[ \t]+(${WORD})[ \t]*&&[ \t]*)?`;
export const CD_LEAD_RE = new RegExp(`^${CD_LEAD}`);
// The options that keep the add plain: a new branch, detached, quiet - before or after the path, never a force or `-B`.
const ADD_OPTION = String.raw`(?:[ \t]+-b[ \t]+[\w./][\w./-]*|[ \t]+(?:--detach|--quiet|-q))*`;
export const TREE_ADD_RE = new RegExp(`^${CD_LEAD}git[ \\t]+worktree[ \\t]+add${ADD_OPTION}[ \\t]+(${WORD})${ADD_OPTION}(?:[ \\t]+[\\w./@^~][\\w./@^~-]*)?${ADD_OPTION}$`);
export const TREE_REMOVE_RE = new RegExp(`^${CD_LEAD}git(?:[ \\t]+-C[ \\t]+(${WORD}))?[ \\t]+worktree[ \\t]+remove(?:[ \\t]+(?:--force|-f))*[ \\t]+(${WORD})$`);
// Any text that may take a worktree away: what is not the plain form above takes every recorded one with it.
export const TREE_UNMADE_RE = /\bworktree\b[\s\S]*\b(?:remove|move)\b/;
// A command that removes, moves or records a file: one that names a created file ends the run's claim on it.
export const TAKER_RE = /(?:^|[\s;&|(`/])(?:rm|mv|git|rmdir|unlink|del|Remove-Item|Move-Item)(?=[\s;)`]|$)/i;
// The tools whose whole content stands in the call: the only ones whose write goes on.
export const WRITER_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;

// The result row follows what the call wrote; this covers a coarse file system clock.
export const CLOCK_SLACK_MS = 1000;
// One deadline for every git call of one judged act, and the most one call takes of it.
export const DEADLINE_MS = 10000;
export const GIT_TIMEOUT_MS = 5000;
// A discard that would lose more files than this is not read file by file: it asks.
export const LOST_MAX = 200;
export const DIFF_MAX_BYTES = 2 * 1024 * 1024;
// What makes a command more than one plain call: a second command, a pipe, a redirect, a substitution or a group.
export const MORE_THAN_ONE_RE = /[;&|<>\n\r`$()]/;
// A submodule may be told to show no change (`ignore=all`), so a discard that goes into submodules is not judged.
export const SUBMODULES_RE = /(?:^|[ \t])--rec[\w-]*|submodule\.recurse/;
// A discard the run goes on with is a plain git or rm call: nothing may move the work tree it names, no doubled force.
export const PLAIN_DISCARD_RE = /^(?:git|rm)[ \t]/;
export const MOVED_TREE_RE = /--(?:git-dir|work-tree)|core\.worktree|GIT_[A-Z_]+=/;
export const DOUBLE_FORCE_RE = /(?:^|[ \t])-[a-zA-Z]*f[a-zA-Z]*f|(?:^|[ \t])(?:-[a-zA-Z]*f[a-zA-Z]*|--force)[ \t].*(?:^|[ \t])(?:-[a-zA-Z]*f|--force)/;
export const CLEAN_ROW = 'clean removes ';
// A tracked file changed in the tree alone, or an untracked one: a staged version is a copy of its own.
export const TRACKED_XY = ' M';
export const UNTRACKED_XY = '??';
export const PATH_KEYS = ['file_path', 'notebook_path'];
// A secret, a file that switches a guard or one that steers an agent: always an ask, whoever made the folder.
export const ALWAYS_ASK_RE = /(?:^|\/)(?:\.git(?:\/|$)|\.husky(?:\/|$)|\.mcp\.json$|\.claude\/(?:settings[^/]*\.json$|(?:hooks|plugins)(?:\/|$))|\.claude\.json$|(?:CLAUDE|CLAUDE\.local|AGENTS)\.md$|\.cursorrules$|\.alfred(?:\/|$)|\.(?:ssh|aws|gnupg|azure|kube|docker)(?:\/|$)|\.env(?:\.[^/]*)?$|[^/]*(?:secret|credential)[^/]*)/iu;
// A file name that carries a key, a token, a password or a history.
export const CREDENTIAL_NAME_RE = /(?:(?:^|[._-])(?:tokens?|passwords?|passwd)(?:[._-]|$)|^auth\.json$|^hosts\.ya?ml$|\.tfstate(?:\.backup)?$|kubeconfig|keychain|history$|\.(?:pem|key|p12|pfx|jks|keystore|ppk)$|^id_(?:rsa|dsa|ecdsa|ed25519))/iu;
// What runs by itself or steers an agent, in a run worktree and outside one.
export const TREE_ALWAYS_ASK_RE = /(?:^|\/)(?:\.git|\.cursor|\.claude|\.vscode|\.codex|\.gemini|\.githooks|\.circleci|\.github\/(?:workflows|actions|copilot-instructions\.md)|\.?lefthook(?:-local)?\.ya?ml|\.pre-commit-config\.yaml|\.gitlab-ci\.yml|Jenkinsfile|GEMINI\.md|\.windsurfrules)(?:\/|$)/iu;
// Outside a worktree also: a shell or login file, and a folder the machine starts things from.
export const HOME_STARTS_RE = /(?:^|\/)(?:\.(?:zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|bash_login|profile|gitconfig)$|[^/]*profile\.ps1$|(?:\.config\/(?:git|systemd|fish)|Library\/Launch(?:Agents|Daemons)|\.local\/bin|Start Menu\/Programs\/Startup|crontabs?|cron(?:\.[a-z]+)?)(?:\/|$))/iu;
export const RUN_MADE_OFF = 'guard-run-made';
// git prints `unspecified` and `unset` both for no filter and for a driver a project gave that name, so no program is
// left to a driver of either name. An empty command is no filter.
export const NO_DRIVER = ['unspecified', 'unset'].flatMap((name) => ['clean', 'smudge', 'process'].flatMap((key) => ['-c', `filter.${name}.${key}=`]));
// These change what a pathspec matches: with one set, the status and diff reads here would list nothing or another set.
export const PATHSPEC_ENV_RE = /^GIT_(?:LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS$/i;
export const ATTRIBUTES_FILE = '.gitattributes';
// The attributes file of any folder, by any case.
export const ATTRIBUTES_SPEC = ':(top,glob,icase)**/.gitattributes';

// Claude Code's own rejection of a permission prompt, and the kind its row names one by. An interrupted call is a stop.
export const DECLINED_RE = /^The user doesn't want to proceed with/;
export const DECLINED_KIND = 'user-rejected';
export const INTERRUPTED_KIND = 'interrupted';
export const INTERRUPTED_SAID = '[Request interrupted by user]';
// An ask's result as text, and the answers in it.
export const ANSWER_RE = /^\s*(?:Your questions have been answered:|User has answered your questions:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
export const ANSWER_PAIR_RE = /="([^"]*)"/g;
// Rows another program wrote: never a person's.
export const NOT_A_PERSON = new Set(['task-notification', 'peer', 'coordinator']);

export const SCAN_MS = 20000;
// The row kinds a person's words can stand in.
export const PERSON_TYPES = new Set(['user', 'queue-operation', 'attachment']);
