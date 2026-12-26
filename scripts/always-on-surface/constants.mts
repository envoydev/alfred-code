// The named values of the always-on measure (scripts/always-on-surface/).
export const MARKDOWN_EXT = '.md';
export const SKILL_FILE = 'SKILL.md';
export const AWARENESS_SKILL = 'capture-awareness';
export const AGENTS_REFERENCE: readonly string[] = ['references', 'agents.md'];
export const AWARENESS_SCRIPT: readonly string[] = ['scripts', 'awareness-state-command.mts'];
export const CANARY_FILE = 'alfred-rules.canary.md';
export const ABSENT_CODES: readonly unknown[] = ['ENOENT', 'MODULE_NOT_FOUND'];

export const PATHS_KEY = /^paths:/m;
export const IS_TRUE = /^true$/i;
export const LINE_END = /\r?\n/;
// A `tools:` key with a YAML list under it, and what stands before each item.
export const TOOLS_LIST = /^tools:[ \t]*\r?\n((?:[ \t]+-[ \t]+.*(?:\r?\n|$))+)/m;
export const LIST_MARK = /^\s*-\s*/;
export const ALL_TOOLS = '*';

export const POLICY_HEADING = '## Usage policy (fixed';
export const POLICY_END = /^(?:## |```)/;
export const COPY_TARGET = /COPY TARGET/;
export const BLOCK_START = /^```markdown\s*$/;
export const BLOCK_END = /^```\s*$/;
export const IMPORT_SLOT = /^<the script's import lines/;
export const MAP_SLOT = /^<the script's map line/;
