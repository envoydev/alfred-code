#!/usr/bin/env node
// Generates the core plugin's MANIFEST from the computed placement. Nothing here creates a folder: the manifest sits at the repo root and lists the
// commands, the skill folders and the hooks the core ships. `stack/` stays the one home per piece.
//
//   node scripts/build-marketplace.mts --write             regenerate meta/plugin-entries.json
//   node scripts/build-marketplace.mts --check             exit 1 when that file is stale
//   node scripts/build-marketplace.mts --write-manifest    write the core entry as .claude-plugin/plugin.json
//   node scripts/build-marketplace.mts --hooks-entry       print the core's hooks block (lint 48)
//
// The `envoydev` marketplace is served from envoydev/plugins-marketplaces, which lists the core from this repo by its GitHub source. So the entry is
// a plugin manifest without the catalog's own fields (`source`, `strict`, `category`, `tags`). The plugin cache holds the whole repo, so every
// `${CLAUDE_PLUGIN_ROOT}/...` path is a path of this tree. Nothing under setup-plugin/ is auto-discovered from the root, so the entry names every
// path itself, and it carries its own hooks and every stack hook inline: a project that has the core has the guards.
import fs from 'node:fs';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { runCommand } from './build-marketplace/command.mts';

export { ENTRIES_FILE, MANIFEST } from './build-marketplace/constants.mts';
export { serialize } from './build-marketplace/core-entry.mts';
export { buildEntries, coreEntry, hooksBlock, parseHookWirings } from './build-marketplace/effects.mts';
export { mergeHooks } from './build-marketplace/hooks-block.mts';
export type { CoreEntry } from './build-marketplace/types.mts';

if (process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === import.meta.filename)
{
    blockingStdio();
    try { process.exit(runCommand(process.argv.slice(2))); }
    catch (err) { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); }
}
