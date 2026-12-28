// Shapes of the ignore-file writer (ignore-file.mts). Nothing here runs.

// One line of the file: its text and the line ending it had ('' for a last line with none).
export interface Line { text: string; end: string }

// What an existing file is: the permission bits and the number of names it has.
export interface Stats { mode: number; links: number }

// What the file holds: its lines, the mode and link count it has (undefined when absent) and the line ending the writer's own lines take.
export interface Held { lines: Line[]; mode: number | undefined; links: number | undefined; eol: string }

// A file left as it is, with the reason. `refused`: the file is a link or not UTF-8 - a state of the file, not a failure to read it.
// `link`: the refusal is that the file is a link.
export interface Failed { fail: string; refused: boolean; link?: boolean }
