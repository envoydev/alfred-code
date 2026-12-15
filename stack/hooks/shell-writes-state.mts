// shell-writes-state.mts - the state the parts of shell-writes.mts share, as one cell (Rule S of the file-splits plan).
// A `let` cannot be written from another module, and the writers of these two sit in different parts: the echo and printf
// readers, the quote reader and the carried-script reader. The cell is filled in shell-writes.mts, at the place each `let` stood.
export type ShellWritesState = { bashReading: boolean; readingsDiffer: boolean };
export const shellWritesState = {} as ShellWritesState;
