// handoff-types.mts - the handoff bus's shapes. Nothing here runs.
// Part of the handoff bus, copied beside handoff-command.mts (HOOK_ENGINES).

// A note as the store holds it, and what a command hands back: an exit code and the text for stdout or stderr.
export interface Note { name: string; text: string; at?: string }
export interface Result { code: number; out?: string; err?: string }
export interface Options { cwd?: string | undefined }
// A note with its place in the store: a higher one was written later.
export interface PlacedNote extends Note { i: number }
