// The named values of the settings writer (install/settings-write.mts and the settings-*.mts parts it calls).

// What tells a hook command the copy route wired from any other: the folder it runs from.
export const HOOKS_DIR_MARK = '/.claude/hooks/';
// The `attribution` keys the seed writes when absent (code.claude.com settings reference).
export const ATTRIBUTION_OFF: ReadonlyArray<readonly [string, string | boolean]> = [['commit', ''], ['pr', ''], ['sessionUrl', false]];
// The two lists of a settings file that approve or refuse the servers of .mcp.json.
export const ENABLED_SERVERS_KEY = 'enabledMcpjsonServers';
export const APPROVAL_KEYS = [ENABLED_SERVERS_KEY, 'disabledMcpjsonServers'] as const;
