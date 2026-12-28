// The named values of the release notes reader (install/release-notes-command.mts).

// A section heading of update-history.md: its kind, then the release it names.
export const HEADING = /^## (in|after|table)\b(?:\s+(\d+\.\d+\.\d+))?/;

// The most characters of owed sections printed whole. Claude Code cuts a command's output at about 30,000, and the notes
// share the update's one command with the preflight and the workspace plan. The hop from 3.28.0 needs 16,654 to keep every
// section's first paragraph. The rest of the command, measured on that hop on 2026-12-28: 605 characters for a project
// alone, and 24,803 for a root with three children, 22,513 of them update-workspace.md.
export const NOTES_MAX = 18_000;
// The same limit at a workspace root, whose command also prints the cascade's text: 24,803 leaves about 3,200 under
// 28,000, less the header and the last line. The headings of the hop from 3.28.0 take about 1,700.
export const ROOT_NOTES_MAX = 2_700;
// The paragraph the short form of a section keeps beside its first one.
export const WHAT_YOU_DO = 'What you do after the update:';
export const BLANK_LINE = /^[ \t]*$/;
// The mark that opens or closes a code fence: no paragraph ends inside one.
export const FENCE = /^\s*(`{3,}|~{3,})/;
// A paragraph that ends in a colon, bold or not: the short form keeps the one after it too.
export const LEADS_ON = /:\**$/;
