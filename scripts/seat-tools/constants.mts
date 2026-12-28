// The named values of the seats' generated tool lines.

export const FLAG_WRITE = '--write';
// A browser engine's plugin serves the one pinned browser server (lint-mcp-tools.mts judges it the same way).
export const BROWSER_ENGINE = /^(?:chrome|msedge|firefox|webkit)-control$/;
export const BROWSER_ROLE = 'browser';

// THE ONE LIFT of the 2.10.1 ruling (the user, 2026-12-10, 'Read-only grant'): a seat may hold serena's navigation tools,
// the tools of `jobs.navigation` in meta/tool-adapters.json, as exact names in the registered-name spelling, `mcp__<server>__<tool>`, the spelling of a
// server the user registered under its own name. The grant is a no-op where serena is absent or registered otherwise.
// Serena is never granted whole, and no other server or serena tool is.
export const REGISTERED_SERVER = 'serena';

export const EVERY_TOOL = '*';
export const EXCEPT_SIGN = '!';
export const SERVER_GRANT = /^mcp__plugin_([A-Za-z0-9.-]+)_([A-Za-z0-9.-]+)(?:__(\*))?$/;
export const OUTER_QUOTE = /^['"]|['"]$/g;
export const TOOLS_KEY = /^tools:/;
export const DISALLOWED_KEY = /^disallowedTools:/;
