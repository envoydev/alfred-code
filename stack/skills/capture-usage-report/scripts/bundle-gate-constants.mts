// bundle-gate-constants.mts - the named values of bundle-gate-command.mts: the bundle bound, the SUMMARY's markers, the file names and the patterns.

export const BUNDLE_BOUND = 12;
export const BLOCK_BEGIN = '<!-- bundle-gate:bundles begin - rewritten by bundle-gate.js after each bundle; edit outside this block -->';
export const BLOCK_END = '<!-- bundle-gate:bundles end -->';
export const USAGE = 'usage: bundle-gate.js --done <bundles closed this run> [--summary <usage-report dir>] [--bundles <rel>=<dir>]... [--transcript <session.jsonl>]';
export const VALUE_FLAGS: Record<string, 'done' | 'summary' | 'transcript'> = { '--done': 'done', '--summary': 'summary', '--transcript': 'transcript' };
export const WHOLE_NUMBER = /^\d+$/;
export const EXIT_CODE = { ok: 0, usage: 2 } as const;
export const REPORT_FILE = 'report-usage.md';
export const SUMMARY_FILE = 'SUMMARY.md';
export const SUMMARY_TITLE = '# Usage audit - SUMMARY\n';
export const UNDATED = '?';
// This gate's own `next` line, as an earlier call left it in the transcript.
export const READING = /BUNDLE-GATE: next - context ([\d,]+) of the fresh-session trigger/g;
export const TRANSCRIPT_TAIL_BYTES = 16 * 1024 * 1024;
export const SESSION_ID = /^[A-Za-z0-9-]+$/;
export const WINDOW_ROW = /^\|\s*Session window\s*\|/;
export const WINDOW_START = /\|\s*Session window\s*\|\s*(\d{4}-\d{2}-\d{2})/;
export const VERDICT_HEADING = /^##\s+Verdict\b/;
export const SECTION_END = /^#{1,2}\s/;
export const TABLE_LINE = /^\s*\|/;
export const SEPARATOR_CELL = /^:?-{3,}:?$/;
export const UNFINISHED = /FILL IN/;
