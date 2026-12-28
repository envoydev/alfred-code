// The one door to the settings files: every other file of the installer imports from here. Its parts are the settings-*.mts
// files named below.
//
// THE SETTINGS.JSON WRITER - the env block, the hook wirings, the secret deny-list and the MCP
// pre-approvals an older release left, all of it idempotent because it runs on install AND update.
//
// The rule that governs everything here: A SETTINGS.JSON THAT DOES NOT PARSE IS LEFT UNTOUCHED.
// Falling back to `{}` would REPLACE the project's whole file - their permissions, their statusLine,
// their env - with just the stack's entries. A run that cannot read the file changes nothing and
// says so.
//
// The env pass (settings-env.mts) has a fixed ORDER, and the order is load-bearing:
//   1. RENAMES first - carry the user's VALUE to the new key, then drop the old one. Seeding first
//      would write a default over a value the user had set under the old name.
//   2. RETIREMENTS - a key nothing reads any more is DROPPED, never carried, because a dead key in
//      the env block reads like a knob that still works. One that still means something outside
//      this stack goes only when its value is still exactly the seed it was given.
//   3. BAD SEEDS - a key whose shipped default turned out wrong is corrected only while it still
//      holds that default. A value the user set by hand is theirs.
//   4. SEEDS - absent-only, from meta/environment.json, so the catalog is the one list.
//   A flag's answer (`--auto-compact`, `--memory`, `--agents`, `--docs-versioning`) is written over a value already there.
//
// Two keys are not catalog-simple. ALFRED_CODE_DOCS_VERSIONING is a DECISION with a four-home
// seeding rule, so the caller resolves it and hands the answer in. ALFRED_CODE_HOOKS_OFF is the
// one exception to absent-only: when a walk answered the hooks layer THIS run, that answer wins,
// because the user is looking at the question as it is asked.

export { HOOK_TIMEOUT, HOOK_TIMEOUTS } from './settings-hook-table.mts';
export { timeoutFor, asyncFor, onFailureFor, statusFor } from './settings-hook-rows.mts';
export { KEY_PATH, MEMBER_PATH } from './settings-keys-constants.mts';
export { settingAt, memberRow } from './settings-shape.mts';
export { beginRun, syncMembers, carryMemberRows, readSettings } from './settings-files.mts';
export { hookCommand } from './settings-hooks.mts';
export { isStackKey, applyEnv } from './settings-env.mts';
export { mergedOverride } from './settings-overrides.mts';
export { wiringsOf } from './settings-ledger.mts';
export { seatOfDenyRow, applyMcpDeny } from './settings-deny.mts';
export { writeSettings } from './settings-write.mts';
export { settingsTarget, localUnusable, unreadableSettings, readBackSettings, sharedOnlyDeny } from './settings-targets.mts';
export { leaveLocalScope, removeManagedSettings, dropEmptySharedSettings, moveToLocal } from './settings-leave.mts';
export type { Settings } from './settings-types.mts';
