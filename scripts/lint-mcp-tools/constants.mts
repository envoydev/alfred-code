// The named values of the MCP name checks: the folders and files they read, and the patterns of a tool spelling. Values only.

// The folders 54 and 59 read, and the two 67 finds the shipped bodies in.
export const ROOTS = ['stack', 'setup-plugin', 'meta', 'scripts', 'tests'];
export const BODY_ROOTS = ['stack', 'setup-plugin'];
export const SKIPPED_FOLDER = /(^|\/)(node_modules|\.git)(\/|$)/;
export const TEXT_FILE = /\.(md|mdc|js|mts|ts|json|sh|ps1|html|txt)$/;
export const MCP_FIXTURE_MARKER = /(?:\/\/|#|<!--)[^\n]*?(?<![\w-])mcp-fixture(?![\w-])/;
// A tool (`mcp__plugin_<p>_<s>__<tool>`), a wildcard (`__*`, no tool group) or a whole-server grant ending the word
// (`mcp__plugin_<p>_<s>`, the seats' generated lines - scripts/seat-tools.mts); a sentence's period is not the server's.
export const PLUGIN_TOOL_SPELLING = /mcp__plugin_([A-Za-z0-9][A-Za-z0-9.-]*)_([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?:__([A-Za-z0-9][A-Za-z0-9_-]*)?|(?![A-Za-z0-9_-]))/g;

// A stack seat's file, its generated `tools:` line, and either of its two grant lines.
export const SEAT_FILE = /^stack\/agents\/[^/]+\.md$/;
export const TOOLS_LINE = /^tools:/;
export const GRANT_LINE = /^(tools|disallowedTools):/;

// The shipped bodies 67 reads. update-history.md is the release record and names what each release changed, so it is not read.
export const BODY_FILE = /^(?:stack\/(?:skills|rules|agents)|setup-plugin\/(?:commands|references|skills))\/.*\.md$/;
export const RELEASE_RECORD = 'setup-plugin/references/update-history.md';
// Any concrete spelling, `mcp__<name>` or `mcp__plugin_<name>`; a placeholder (`<server>`, `*`, a pattern's `.`) names no server.
export const CONCRETE_SPELLING = /mcp__(?!plugin_[^A-Za-z0-9])(?=[A-Za-z0-9])[A-Za-z0-9][A-Za-z0-9._-]*/g;
