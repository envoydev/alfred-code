// away-acts-lex-constants.mts - the small part of the shell the away judge reads: the characters, the operators and the caps.
// A flat hook module by contract (HOOK_MODULES).

// Caps before any work: a call past one of them is not read.
export const COMMAND_MAX = 20_000;
export const WORDS_MAX = 500;
export const SIMPLE_MAX = 40;
export const WORD_CHARS_MAX = 2000;
export const DEPTH_MAX = 20;

// The characters a word may hold outside quotes, beside `*` and `?`.
export const BARE_CHARS = /[A-Za-z0-9_./:@%+,=~-]/;
export const COMMENT_TEXT = /^[\t -~]*$/;
export const LONE_WORD = /^(?:\{\}|\[|\]|!)(?=[ \t\n;&|()<>]|$)/;
export const FIND_ESCAPES = '();!';
// What a backslash inside double quotes takes away or joins; before anything else both shells keep it.
export const DOUBLE_ESCAPES = '$`"\\\n';
export const REDIRECT = /^(?:2>&1|>&2|<<<|<<|&>|2>>|2>|>>|>|<)/;
export const DELIMITER = /^(?:[A-Za-z_][\w.-]*|'[A-Za-z_][\w.-]*'|"[A-Za-z_][\w.-]*")$/;
