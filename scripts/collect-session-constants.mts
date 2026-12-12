// The collector's named values.
export const USAGE = 'usage: node scripts/collect-session.js <transcript.jsonl> --out <session folder> [--project <root>] '
    + '[--data-root <dir>] [--tmp <dir>]... [--text copy|withhold] [--allow-tracked] [--move-tool-usage]';
export const TAIL_MS = 120000;
// The docs caps (spec 4.3): a file past 1 MB, or one that would take the docs past 20 MB, is capped - named, not copied.
export const DOC_CAP = 1048576;
export const DOCS_TOTAL = 20971520;
// hook-prelude.mts sweepStale removes a per-session file untouched for 7 days.
export const SWEEP_MS = 604800000;
// The bundle's top-level second copies of the two ledgers (spec 4.2), under the names audit.md and the analyzer read.
export const SECOND_COPIES = [['hook-blocks', 'hook-blocks'], ['tools-usage', 'tool-usage']];
export const SECOND_COPY = /^(?:hook-blocks|tool-usage)-[^/]*\.jsonl$/;
export const WRITE_TOOLS = new Set<unknown>(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
