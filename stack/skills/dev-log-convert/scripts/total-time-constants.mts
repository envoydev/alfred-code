// total-time-constants.mts - the named values of total-time-command.mts: the unit pattern, the exit codes and the column widths.

// Only a letter closes a unit: a digit after it starts the next duration, so `1h15m` reads whole. The log prints `h` / `m`
// in every output language; a unit word of the notes' own language is normalised while drafting, so here it is unreadable.
export const UNIT = /(\d+(?:[.,]\d+)?)\s*(h|m)(?!\p{L})/giu;
export const FIRST_BRACKET = /\(([^)]*)\)/u;
// What parts a task's head from its summary.
export const SEPARATOR = ' - ';
export const MINUTES_PER_HOUR = 60;
export const EXIT_CODE = { ok: 0, noInput: 1, unreadable: 2 } as const;
export const ROW_NUMBER_WIDTH = 2;
export const TIME_WIDTH = 20;
