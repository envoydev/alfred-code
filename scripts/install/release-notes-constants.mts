// The named values of the release notes reader (install/release-notes-command.mts).

// A section heading of update-history.md: its kind, then the release it names.
export const HEADING = /^## (in|after|table)\b(?:\s+(\d+\.\d+\.\d+))?/;

// The most characters of owed sections printed whole. Claude Code cuts a command's output at about 30,000, and the notes
// share the update's one command with the workspace plan.
export const NOTES_MAX = 16_000;
// The paragraph the short form of a section keeps beside its first one.
export const WHAT_YOU_DO = 'What you do after the update:';
export const BLANK_LINE = /\n[ \t]*\n/;
