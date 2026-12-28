// The named values of the manifest builder (scripts/build-marketplace/): its files, flags and usage, and what the core entry states as it is.
import path from 'node:path';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
export const ENTRIES_FILE = path.join(REPO, 'meta/plugin-entries.json');
export const MANIFEST = path.join(REPO, '.claude-plugin/plugin.json');
export const SETUP_MANIFEST = path.join(REPO, 'setup-plugin/.claude-plugin/plugin.json');

export const FLAG = {
    write: '--write', check: '--check', writeManifest: '--write-manifest', hooksEntry: '--hooks-entry',
    entries: '--entries', manifestFile: '--manifest-file', graph: '--graph', recs: '--recs',
} as const;
export const USAGE = 'usage: build-marketplace.mts --write | --write-manifest | --check | --hooks-entry';

export const AUTHOR = { name: 'envoydev', url: 'https://github.com/envoydev' };
export const LICENSE = 'MIT';
export const KEYWORDS = ['setup', 'installer', 'skills', 'agents', 'hooks', 'bootstrap'];
export const NO_VERSION = '0.0.0';
export const ROUTER_SKILL = './setup-plugin/skills/alfred-code';

/** The core's own hooks, by their path under the plugin root. */
export const LAYER_TABLE_HOOK = 'setup-plugin/hooks/guard-layer-table.js';
export const RUN_DIR_HOOK = 'setup-plugin/hooks/run-dir-gate.js';
export const LIBRARY_STAMP_HOOK = 'setup-plugin/hooks/library-stamp.js';
export const LAYER_TABLE_TIMEOUT_S = 10;
// The limit of the two setup gates on Bash, which fail closed.
export const SETUP_GATE_TIMEOUT_S = 110;
/** The scripts that make a decision table: the set of the layer-table hook's own TABLE_SCRIPT line (build-marketplace.test.mts holds the two equal). */
export const TABLE_SCRIPTS = ['stack-select', 'workspace', 'plugin-settings', 'audit-install', 'update-preflight'];

/** The rules-session rows for Cursor's start parts 2 to 5: the plugin entry leaves them out, the copy route keeps them. */
export const CURSOR_ONLY_PARTS = /^rules-session\.js --part [2-5]$/;
/** The event of a wiring row whose matcher names none. */
export const DEFAULT_EVENT = 'PreToolUse';
