// The named values of lint check 48 (scripts/lint-hooks-entry/).

export const HOOKS_DIR = 'stack/hooks';
export const PLUGIN_MANIFEST = '.claude-plugin/plugin.json';
export const LAUNCHER = 'node';
export const ENTRY_SUFFIX = '.js';
export const COMMAND_SUFFIX = '-command.mts';

// A hook's launch argument, its file name in group 1.
export const HOOK_ARGUMENT = /^\$\{CLAUDE_PLUGIN_ROOT\}\/stack\/hooks\/([a-z-]+\.js)$/;
export const CODE_FILE = /\.(js|mts)$/;

// The text every wired hook holds above its two stand-down gates.
export const GATE_MARK = 'STACK HOOK GATES';
// The Stop hook whose process also runs the riders.
export const RIDER_HOST = 'history-session.js';
