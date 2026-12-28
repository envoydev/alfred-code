// handoff-constants.mts - the handoff bus's named values: its caps, the note-name pattern and the help texts.
// Part of the handoff bus, copied beside handoff-command.mts (HOOK_ENGINES).

// A note is cut here: a handoff is a resume brief, never a dump of the diff.
export const NOTE_CAP = 4000;
// A run's whole list is cut at LIST_CAP, the oldest notes first (E-batch mcp-B-m4c: twelve full notes printed 48k).
export const LIST_CAP = 40000;
export const TEXT_FLAG = '--text';
export const NO_TEXT = `handoff: no note text - pass it as ${TEXT_FLAG} '<the note>'`;
export const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const NAME_HELP = 'handoff: a note name is <feature>/<contract_version>/<seat>[/<task>], each part letters, digits, . _ -';
// A feature's store is one file of this kind, a note on each line.
export const STORE_ENDING = '.jsonl';
