// layout-constants.mts - the named values of the layout engine, but for the variables' own (layout-variables-constants.mts) and the move map
// (layout-plans.mts, the one file lint lets name the old folders). Copied beside layout.mts (HOOK_ENGINES).
// A receipt the user's yes writes (the approval, the commit and push gates, every *-ALLOW) is an approval; every
// other file the hooks kept in the old flow/ is session scratch.
export const APPROVAL_NAME = /^(?:APPROVAL|COMMIT-GATE|PUSH-GATE|[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-ALLOW)$/;
// PER-PLAN APPROVALS (2026-10-20): an implementer brief names its plan on a `plan: <id>` line, and only that plan's
// stamp, <data root>/state/approvals/<id>/APPROVAL, passes it - one APPROVAL for the project let a second session's plan
// dispatch on the first one's yes. The id is the plan file's name without `.md`, or a run's own id.
export const PLAN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A plan folder of one of these names cannot be made on Windows.
export const PLAN_DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i;
// The most folders sessionRoot climbs.
export const CLIMB_MAX = 64;
// The characters of a memory folder's name Claude Code keeps before it adds a hash.
export const MEMORY_NAME_MAX = 200;
// What Claude Code takes as CLAUDE_CODE_PROJECT_DIR_NAME, a Windows device name aside.
export const PROJECT_DIR_NAME = /^[A-Za-z0-9_-]{1,64}$/;
export const WIN_DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
// What Claude Code's link checks drop from a name before the compare, and the most links they follow.
export const LINK_INVISIBLE = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
export const LINK_LINKS_MAX = 40;
// Why docs mode cannot be written here, verbatim in the installer's `!!` line, the plan line and the validate row.
export const DOCS_MEMORY_REFUSAL = Object.freeze({
    symlink: '.claude is a symlink, so Claude Code reads its settings.local.json as the repository\'s',
    elsewhere: 'this project is below its repository root: Claude Code reads this project\'s .claude/settings.local.json only as a leftover beside the root\'s, for sessions started here, and the root\'s value wins - docs mode is written at a repository root only',
    tracked: '.claude/settings.local.json is tracked in git, so Claude Code reads it as the repository\'s - untrack it (git rm --cached .claude/settings.local.json, then add it to .gitignore) to allow docs mode',
    garbage: '.claude/settings.local.json is not valid JSON - fix it, then run /alfred-code:update again',
    unreadable: '.claude/settings.local.json cannot be read - give it read access, then run /alfred-code:update again',
    own: '.claude/settings.local.json sets its own autoMemoryDirectory - yours, so it stays',
});
// The most trailing parts of a memory folder memoryRowMatches tries as a place under the project.
export const MEMORY_ROW_DEPTH = 12;
