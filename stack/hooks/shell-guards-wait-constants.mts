// shell-guards-wait-constants.mts - the words of a poll loop and of a PowerShell wait.
// A part of the dispatcher shell-guards-command.mts: named values only. Each pattern with a `g` or a `y` is run from a `lastIndex` its reader sets.

// ---- the poll loop of a shell ----
export const LOOP_KEYWORD = /(?:until|while)(\s+)/g;
export const READ_LOOP = /(?:IFS=\S*\s+)?read\b/y;
export const DO_WORD = /\bdo\b/g;
export const SLEEP_WORD = /\bsleep\s+[\d.]+[smh]?\b/g;
export const DONE_WORD = /\bdone\b/g;

// ---- a job the command puts in the background ----
// A lone `&`: no half of `&&`, `>&`, `<&`, `&>` or `|&`, and not escaped.
export const BACKGROUND_AMP = /(?<![&<>|\\])&(?![&>])/g;
// A redirect before the `&` is read backwards: its target, then its operator within OPERATOR_MAX characters.
export const BLANK = /\s/;
export const TARGET_CHAR = /[^\s;&|<>(){}]/;
export const REDIRECT_OPERATOR = /(?:(?:(?<!\d)\d+)?(?:>>?|<)&?|&>>?)$/;
export const OPERATOR_MAX = 8;
// How far behind a group a pipe is looked for.
export const PIPE_REACH = 1024;
// The commands that are a wait, or hand one to a shell, written alone before the `&`.
export const BACKGROUND_SIMPLE = /^[ \t]*(?:nohup|(?:ba|z|da|k)?sh|tail)[ \t]/;
// What ends one command before the next.
export const COMMAND_EDGE = ';\n&|(){}';
export const BRACKET = /[(){}]/g;
// One redirect behind a group, and the pipe that follows the last of them: skipped one at a time, since one pattern over
// all of them never ends on a run of `>`.
export const PIPE_REDIRECT = /^[ \t]*(?:\d*(?:>>?|<)&?|&>>?)[ \t]*[^\s;&|<>(){}]*/;
export const PIPE_NEXT = /^[ \t]*\|(?!\|)/;
export const LOOP_TOKEN = /(?<![\w$./-])(?:do|done|while|until|for|select)(?![\w./=-])/g;
// What takes a background job back into the foreground, the quoted word as a command of its own.
export const REJOIN_WORD = /(?<![\w$./-])(?:wait|fg)(?![\w./=-])/g;
export const QUOTED_REJOIN = /(["'])(?:wait|fg)\1(?![\w./=-])(?<=(?:^|[;\n&|({])[ \t]*["'](?:wait|fg)["'])/g;

// ---- the PowerShell wait ----
export const PS_TOKEN = /[(){};|]|[^\s(){};|]+/g;
export const PS_FOLLOW = /^[\s(&.]*(?:get-content|gc|cat|type)(?=\s)[\s\S]*\s-wait(?=$|[\s)])/i;
export const PS_COMMENT_AT = /[\s;|(){}]/;
