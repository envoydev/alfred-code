// The named values of the walk-answers record (scripts/walk-answers/).

// The record's place below the data root, and the empty record a missing or garbage file reads as.
export const STORE_PARTS = ['state', 'walk-answers.json'] as const;
export const SHA = 'sha1';

// One row of the AGENTS.md check: `<file>:<line> <kind>: <what> - <why>`. The line number is left out of a row's key,
// so a row whose line moved still counts as the same row.
export const ROW_RE = /^(.+?):\d+ (\S.*)$/;
// The check's own count line (`agents-md-check: 3 finding(s) in 1 file(s)`), which a listing of fewer rows must not repeat.
export const COUNT_RE = /^agents-md-check: \d+ finding\(s\) in \d+ file\(s\)$/;
// The check's note under a path row, which says how to keep a line on purpose.
export const NOTE_RE = /^agents-md-check: a line that names a path on purpose/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const COMMANDS = ['check', 'record'] as const;
export const FLAG = { root: '--root', found: '--found', rows: '--rows', runHere: '--run-here' } as const;
export const USAGE = 'usage: node scripts/walk-answers.js check|record --root <dir> (--found <found.json> | --rows <agents-md.out> | --run-here [<session-id>]; check takes no --run-here)';

export const EXIT = Object.freeze({ ok: 0, usage: 2 });

// The output lines.
export const LINE_STACKS_CONFIRMED = 'stacks: confirmed';
export const LINE_STACKS_ASK = 'stacks: ask';
export const LINE_LEFT_BEFORE = 'left-before: ';
export const NONE_WORD = 'none';
