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
export const TRAILING_REDIRECT = /(?:\d*(?:>>?|<)&?|&>>?)[ \t]*[^\s;&|<>(){}]*[ \t]*$/;
// The commands that are a wait, or hand one to a shell, written alone before the `&`.
export const BACKGROUND_SIMPLE = /(?:^|[;\n&|({])([ \t]*(?:nohup|(?:ba|z|da|k)?sh|tail)[ \t][^;\n&|(){}]*)$/;
export const LOOP_TOKEN = /(?<![\w$./-])(?:do|done|while|until|for|select)(?![\w./=-])/g;
// What takes a background job back into the foreground.
export const REJOIN_WORD = /(?<![\w$./-])(?:wait|fg)(?![\w./=-])/;

// ---- the PowerShell wait ----
export const PS_TOKEN = /[(){};|]|[^\s(){};|]+/g;
export const PS_FOLLOW = /^[\s(&.]*(?:get-content|gc|cat|type)(?=\s)[\s\S]*\s-wait(?=$|[\s)])/i;
export const PS_COMMENT_AT = /[\s;|(){}]/;
