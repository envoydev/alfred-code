// The named values of the transcript reads: the tail windows, the read limits, the needles and the shapes of a harness row.
// Read by hook-prelude-transcript.mts, a part of hook-prelude.mts.

// The tail of a transcript read first, and the wider one read where the first holds no whole answer.
export const WIDEST_WINDOW = 8 * 1024 * 1024;
export const TRANSCRIPT_WINDOWS = [256 * 1024, WIDEST_WINDOW];
// The bytes searched for the first whole row of the widest window.
export const FIRST_ROW_BYTES = 2 * 1024 * 1024;
// How long after the user's newest typed prompt a session under a live auto-run stamp counts as unattended (card item 11).
export const AWAY_AFTER_MS = 10 * 60 * 1000;
// The bytes linesWith reads at a time, and the longest row rowOf parses.
export const SCAN_CHUNK = 4 * 1024 * 1024;
export const ROW_PARSE_MAX = 4 * 1024 * 1024;
// A rejected call's error result: the user's own words follow the harness's.
export const REJECTED_RE = /^[\s\S]{0,400}?\btool use was rejected\b[\s\S]*?the user said:[ \t]*\n([\s\S]*)$/i;
// What a row that may hold an answered ask, an auto-run ask or an ask call holds, searched in the raw line.
export const ANSWER_NEEDLE = '"answers":';
// The spellings a switch of auto-run can hold, in lower case: the raw bytes are searched with letter case folded.
export const AUTO_SPELLINGS: readonly string[] = ['auto-run', 'auto run'];
export const AUTO_WORD_RE = /auto[- ]run/i;
// An AskUserQuestion call in an assistant row, as Claude Code serializes it (compact JSON, the needles above alike).
export const ASK_NEEDLE = '"name":"AskUserQuestion"';
// A user row that cannot start a model call: a compaction summary, a meta row (a local command's caveat, a reminder), a
// `!` line's rows and a local command's output. A command row (`<command-name>` / `<command-message>`) is judged by the
// caller: a local command's output row follows it, a prompt command's model call does not.
export const LOCAL_ONLY_RE = /^\s*<(?:bash-input|bash-stdout|bash-stderr|local-command-stdout|local-command-stderr|local-command-caveat)>/;
// The harness's own answer to an ask left idle past its timeout.
export const ASK_TIMEOUT_RE = /\bNo response after \d+\s*s\s*(?:\u2014|\u2013|-{1,2})\s*the user may be away from keyboard/i;
