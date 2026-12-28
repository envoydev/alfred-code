// shell-writes-words-constants.mts - the named values of the walker, its command words, function bodies, anchors and scan.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Redir, WrapperFlags } from './shell-writes-types.mts';

// ---- the walker
export const WRAPPERS = new Set(['sudo', 'doas', 'env', 'xargs', 'time', 'nohup', 'nice', 'ionice', 'stdbuf', 'timeout', 'gtimeout', 'caffeinate',
  'command', 'exec', 'builtin', 'eval', 'coproc', 'npx', 'bunx', 'chronic', 'unbuffer', 'setsid', 'busybox', 'toybox']);
export const RUN_TOOLS = new Set(['uv', 'poetry', 'pipenv', 'pdm', 'hatch', 'rye']);
// Heads whose later words are data or files, never a command they run: `echo git push`, `grep git log`, `man git x`.
export const DATA_HEADS = new Set(['echo', 'printf', 'cat', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'ls', 'll', 'man', 'which', 'whereis', 'type',
  'sed', 'awk', 'gawk', 'head', 'tail', 'less', 'more', 'diff', 'wc', 'tee', 'touch', 'mkdir', 'rm', 'cp', 'mv', 'ln', 'open', 'code', 'vim', 'vi',
  'nano', 'emacs', 'jq', 'gh', 'node', 'python', 'python3', 'ruby', 'perl', 'curl', 'wget', 'cd', 'pushd', 'test', 'true', 'false', 'read', 'set',
  'unset', 'alias', 'source', 'sort', 'uniq', 'cut', 'tr', 'stat', 'file', 'basename', 'dirname', 'realpath', 'readlink', 'chmod', 'chown',
  'tig', 'lazygit', 'make', 'cmake', 'tar', 'zip', 'unzip', 'ssh', 'scp', 'rsync', 'docker', 'kubectl', 'dotnet', 'cargo', 'go']);
export const PACKAGE_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
export const PACKAGE_VERBS = new Set(['run', 'exec', 'dlx', 'x']);
export const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'fi', 'done', 'esac']);
export const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
export const EXEC_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir']);
export const VAR_WORD = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;
export const NO_CHAIN: readonly string[] = Object.freeze([]);
export const NO_REDIRS = Object.freeze([]) as unknown as Redir[];
// The walker's character classes: 0 a plain word character, 1 a blank (never a newline, which ends a list element),
// 2 a character the walker reads one at a time (quotes, escapes, operators, parens, `$`, backtick, redirections).
export const CHAR_CLASS = new Uint8Array(128);
for (const ch of ' \t\r\f\v') CHAR_CLASS[ch.charCodeAt(0)] = 1;
for (const ch of '\n;&|()`$<>"\'\\') CHAR_CLASS[ch.charCodeAt(0)] = 2;
export const MAX_NEST = 256; // subshells nested deeper than this are unread - no real command opens 256 parens

// ---- the readings
export const PARENS = /\([ \t\r\n\\]*\)/;
export const HEADED = /(?<![\w-])(?:function|filter)(?=[ \t\\])|(?<![\w-])(?:begin|process|end)[ \t\r\n]*\{|(?:^|[;&|(\n]|(?<![\w-])(?:then|do|else))[ \t]*\{[^ \t\r\n}]/i;
// Each command word holds the words after it, so a long run of wrappers costs their square, and a second reading
// would hold all of it again: past this it is not read, and its caller says so.
export const HEAVY = 10_000_000;
// Not plain: a part of the body may not run, or what it sets may not outlive it.
export const NOT_PLAIN = /(?<![\w./-])(?:local|declare|typeset|integer|float|private|set|exec|alias|return|exit|if|case|while|until|for|select)(?![\w./-])|\||(?<!&)&(?!&)|[({]|&&[^;\n]*(?:=|\b(?:cd|pushd|popd)\b)/;
// a command word that is quoted or an expansion may be any of those (`$r`, `ret"urn"`)
export const HIDDEN_WORD = /(?:^|[;\n]|&&)[ \t\r]*[^\s;=&]*["'$`\\]/;
// The definition stands at the start or right behind `;` or a newline. No frame is tracked: one in an open `if`, loop,
// group or heredoc, or behind `&&` on the line before, is believed too, as 3.28.0 believes every body.
export const PLAIN_HEADER = /(?:^|[;\n])[ \t\r\n]*(?:function[ \t]+)?[\w-]+[ \t]*(?:\([ \t]*\))?[ \t\r\n]*$/;
export const HEADER_SPAN = 200;
export const RESERVED = /^(?:time|if|then|else|elif|fi|do|done|case|esac|for|select|while|until|function|coproc|command|builtin|eval|exec|exit|return|test)$/;
export const PLAIN_SPAN = 500; // a longer body is not looked through: nested ones would cost their square
export const NEXT_COMMAND = /[ \t\r]*[;\n][ \t\r\n]*/y;
export const PLAIN_ARG = /[ \t]+[\w./-]+/y;
export const COMMAND_END = /[ \t\r]*(?:;|\n|&&|$)/y;

// ---- the command words
export const DECLARERS = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);
export const ASSIGN_NAME = /^([A-Za-z_][A-Za-z0-9_]*)=/;
export const FINDS = new Set(['find', 'gfind']);
export const CHAIN_MAX = 100;
export const CHAIN_TAIL = 20;
export const CHAIN_HEAD = 4;
export const LOOKUP_FLAG = /^-[pvV]*[vV][pvV]*$/; // `command -v`, `-V`, `-pv`: a lookup, no run

// ---- function bodies
// Every spelling of a header: `name() {`, `name () (`, `function name [name ...] [()] {`, zsh's `name() cmd` and
// `() {`, and PowerShell's `filter name {`; the brace may stand on a later line.
export const BODY_HEADER = /(?<![^\s;&|(){}])(?:function|filter)(?=[ \t\\])|\([ \t\r\n\\]*\)/gi;
export const BEFORE_KEYWORD = /(?:^|[;&|(){}\n]|(?<![\w-])(?:then|do|else|!|time|coproc))[ \t]*$/;
export const NAME_STOP = ' \t\r\n;&|(){}<>';
export const POSITIONAL = /\$\{?([@*]|[1-9])(?::?[-?=][^}]*)?\}?|\$args(?:\[(\d+)\])?/i;
export const QUOTED = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]/g;
// The work one command's body calls may cost: past it the rest is unread.
export const CALL_WORK = 200_000;

// ---- the command word of a split list
// The one-letter flags of a wrapper that take a value (`value`), its long ones, and how many operands stand before the command.
export const WRAPPER_FLAGS: Record<string, WrapperFlags> = {
  timeout: { value: 'sk', long: /^--(?:signal|kill-after)$/, operands: 1 },
  gtimeout: { value: 'sk', long: /^--(?:signal|kill-after)$/, operands: 1 },
  env: { value: 'uCS', long: /^--(?:unset|chdir|split-string)$/, assigns: true, split: 'S' },
  nice: { value: 'n', long: /^--adjustment$/ },
  sudo: { value: 'ugCDhprtTU', long: /^--(?:user|group|close-from|chdir|host|prompt|role|type|command-timeout|other-user)$/, assigns: true },
  doas: { value: 'uC' },
  stdbuf: { value: 'ioe', long: /^--(?:input|output|error)$/ },
  ionice: { value: 'cnp', long: /^--(?:class|classdata|pid)$/ },
  time: { value: 'fo', long: /^--(?:format|output)$/ },
  exec: { value: 'a' },
  caffeinate: { value: 'tw' },
  xargs: { value: 'adEIiLnPsJ', long: /^--(?:arg-file|delimiter|eof|replace|max-lines|max-args|max-procs|max-chars)$/ },
  npx: { value: 'p', long: /^--(?:package|call)$/ },
};
export const NOT_A_PREFIX = new Set(['eval', 'coproc']);
// The words that open a body or a group and run the command after them: a compound command's keywords, `!`, `{`, `(`.
export const OPENERS = /^(?:if|then|elif|else|do|while|until|!|[({]+)$/;
export const MAX_WRAPPERS = 16;

// ---- cd, pushd, popd
export const CD_VERB = 'set-location|push-location|chdir|pushd|cd|sl';
export const CD_VERBS = new Set(CD_VERB.split('|'));
export const POPD_VERBS = new Set(['popd', 'pop-location']);
// A directory past this is no place a write can land: the kernel refuses the path.
export const MAX_PATH = 4096;
export const SIMPLE_DIR = /^[A-Za-z0-9_][A-Za-z0-9_.@+-]*$/; // one plain path component: joined without a resolve

// ---- the scan
// How deep a runner's line is followed.
export const RUNNER_DEPTH = 3;
export const ARRAY_WORD = /^\$\{([A-Za-z_]\w*)\[([@*]|\d+)\]\}$|^\$\{?([A-Za-z_]\w*)\}?$/;
// `$(git rev-parse --show-toplevel)`, alone in a `cd` or a `-C`.
export const GIT_TOP = /^(?:\$\(\s*git\s+rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*\)|`\s*git\s+rev-parse\s+--show-toplevel(?:\s+2>\s*\/dev\/null)?\s*`)$/;
