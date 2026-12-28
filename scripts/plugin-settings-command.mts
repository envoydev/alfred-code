#!/usr/bin/env node
// plugin-settings.js - the guided walks' plugin-settings substep, made deterministic.
//
// A plugin the stack installs ships its own defaults; meta/plugin-settings.json holds only the
// keys THIS stack has a reason to change, each with a why. This tool reports the delta against
// what is on disk (`--check`) and applies it (`--apply`) - never more than the catalog names.
//
// Four rules the flow depends on:
//   1. ADD-ONLY by default. A key the user already set to something else is reported as a
//      difference and kept; `--replace` is the explicit opt-in that overwrites it. Same
//      discipline as the env step: a pinned choice is never silently overridden.
//   2. A target carrying `requires_path` is skipped when that path is absent - the statusLine
//      block belongs to the plugin's own setup, so a refresh interval never invents one.
//   3. A key named in the target's `chosen_by` counts as the user's when that other path is set,
//      and a target file that is not a JSON object is skipped, never written over.
//   4. The account settings.json is copied to `settings.json.bak.<YYYYMMDD-HHMMSS>` before its first
//      write of a run (claude-hud 0.8.0 setup.md:487-505) - never when nothing is written to it. A copy
//      that fails writes nothing at all, exit 1.
//
// /alfred-code:init applies the claude-hud row through hud-statusline.js, after writing the
// statusLine block it gates.
//
// Paths resolve against the ACCOUNT config dir, where a plugin's config lives whichever scope the plugin was installed at: the
// dir `--config-dir` names, which the walks always pass, else ~/.claude (CLAUDE_CONFIG_DIR is not read).
//
// The code is in scripts/plugin-settings/; this module runs its command and hands on what other scripts and the tests import.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { main } from './plugin-settings/command.mts';
export { readParsedOrNull as readJson } from './install/json-file.mts';
export { applyTargets, backupOnce, planFor, readDoc } from './plugin-settings/effects.mts';
export { atPath, leaves, setLeaf } from './plugin-settings/plan.mts';
export { report } from './plugin-settings/report.mts';
export { main };

const ENTRY_FILE = fileURLToPath(new URL('./plugin-settings.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

if (IS_MAIN)
{
    blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
