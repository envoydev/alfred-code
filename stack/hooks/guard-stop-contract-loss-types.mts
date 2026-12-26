// guard-stop-contract-loss-types.mts - the shapes the loss reader works on; nothing here runs.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

export type Thing = { words: string[], head: string, identifier: boolean, name?: string, call?: boolean };
// What the whole text holds, read once however many verbs it has.
export type Facts = { exposed: boolean, guarded: boolean, home: boolean, shell: boolean, ticked: Set<string>, paged: boolean, table: boolean, column: boolean };
export type Sentence = { text: string, asks: boolean };
