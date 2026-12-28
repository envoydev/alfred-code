// The named values of docs memory (install/memory-dir.mts, install/memory-dir-steps.mts).

/** The settings file the row is written to: this machine's own, never the committed one. */
export const LOCAL = 'settings.local.json';
/** Claude Code's setting for the folder its own memory lives in. */
export const KEY = 'autoMemoryDirectory';
/** The index file of a memory folder. */
export const MEMORY_INDEX = 'MEMORY.md';
/** How long the one git call of `staleTracked` may run before the file counts as tracked. */
export const TRACKED_TIMEOUT_MS = 5000;

// The stack's own .gitattributes, known by its text (OD4).
export const ATTRIBUTES_TEXT = '# alfred-code: lessons added to the memory index on two branches merge by union (docs memory, R10)\nMEMORY.md merge=union\n';
