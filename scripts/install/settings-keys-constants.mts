// The named values of the settings rows ledgered one by one: a key of an object the stack fills (install/settings-key-rows.mts) and a member of a list it adds to (install/settings-files.mts).

// The objects whose keys the stack writes, by the path in the settings file.
export const OBJECT_PATH = Object.freeze({ skillOverrides: 'skillOverrides' });
// The value a hidden skill's key holds (Claude Code's `skillOverrides`: off hides the skill from the session).
export const SKILL_HIDDEN = 'off';
// The value a trimmed skill's child-path key holds while the root's bare key is in effect: the child's copy shows in full (Claude Code's `skillOverrides`: on lists the skill in full, and a `<path>:<name>` key outranks the bare key for that copy).
export const SKILL_SHOWN = 'on';
// A ledger row of one key: `<object path>{<sha256 of the key>}`. The row's value is the hash of the JSON text of the key's value.
export const KEY_PATH = /^(skillOverrides)\{([0-9a-f]{64})\}$/;
// A ledger row of one list member: `<list path>[<sha256 of the member>]`, an `r` before the hash for a Read deny of the
// workspace read grant (READ_DENY_ROW).
export const MEMBER_PATH = /^(claudeMdExcludes|permissions\.additionalDirectories|permissions\.deny|permissions\.allow|disabledMcpjsonServers)\[r?([0-9a-f]{64})\]$/;
// The two labels of the grant's own rows. A release that wrote the Edit denies reads no `r` hash, so it drops these rows
// from its ledger and leaves the denies standing beside the allow row it also cannot read - never the row without them.
export const ALLOW_ROW = 'permissions.allow[';
export const READ_DENY_ROW = 'permissions.deny[r';
// The one row the ledger always writes last in settings.local.json (alfred-code-ledger.mts ledgerOf), so a re-rendered line keeps its order.
export const LAST_ROW = 'autoMemoryDirectory';
