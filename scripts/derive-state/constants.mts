// The named values of the derivation.
import { BRAND } from '../install/brand.mts';

// The seat a stack deny names, under ANY stack entry's spelling - null for a user's own entry.
export const SEAT_DENY = new RegExp(`^Agent\\(${BRAND.core}[a-z0-9-]*:([A-Za-z0-9_-]+)\\)$`);
// The entry the hooks ride - the core, since 2.0.0 folded the hooks entry into it.
export const HOOKS_HOME = BRAND.core;
// The walk's None: every hook off.
export const HOOK_NONE = 'hook none';
// The layers of a selection or an inventory, each with the word its selection lines start with.
export const LINE_WORDS = { skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' };
export const DESCRIPTION_LINE = /^description:\s*(.*)$/m;
export const MANUAL_ONLY_LINE = /^disable-model-invocation:\s*true\s*$/m;
export const EXIT = Object.freeze({ clean: 0, failed: 1 });
export const USAGE = `usage: derive-state.js --selection <file> [--source <dir>] [--marketplace <name>] [--root <project>] [--scope project|user|local] [--inherited <parent plan json> [--ignores <file>]]\n       derive-state.js --floor --plugins <enabled entries, csv> [--skills-dir <.claude/skills>] [--agents-dir <.claude/agents>] [--settings <settings.json>]...\n       derive-state.js --delta --installed <inventory.json> --selection <file> [--picked <walk file>]`;
