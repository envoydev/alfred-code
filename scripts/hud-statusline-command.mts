#!/usr/bin/env node
// Sets claude-hud's status line and compact layout up, the claude-hud item of /alfred-code:init, with no model walk through
// claude-hud's own setup.
//
//   node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]
//
// Two writes, both add-only, into the account folder (CLAUDE_CONFIG_DIR, else ~/.claude). Where claude-hud is installed for the
// `--project` alone, the first goes into that project's .claude/settings.local.json, since the line names this machine's node.
//   1. The settings file's `statusLine`: written where there is none. A claude-hud line in a shape claude-hud writes is left; one in
//      a stale shape has its command refreshed and its other keys kept. A line that is not claude-hud's is kept and reported.
//   2. The claude-hud row of meta/plugin-settings.json, after the line: the row's refresh interval needs that block.
// Exit 0 when done, and on a claude-hud that is absent or switched off: one skip line, nothing written. Exit 1 on a settings file
// that is no JSON object or a backup that fails, 2 on a command line it cannot use; both write nothing.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flagValues } from './core/flag-values.mts';
import { EXIT, FLAG, USAGE } from './hud-statusline/constants.mts';
import { applyHud, planHud, resolveConfigDir } from './hud-statusline/effects.mts';
import { catalogEntry } from './hud-statusline/json.mts';
import { readJson } from './plugin-settings-command.mts';
import type { JsonObject, PlanOptions } from './hud-statusline/types.mts';
import { isObjectOrArray } from './core/values.mts';

export { classify, expected } from './hud-statusline/classify.mts';
export { LAUNCHER, OWN_LAUNCHER_SHAS, SHAPES } from './hud-statusline/constants.mts';
export { applyHud, nodeOnPath, planHud, resolveConfigDir, versionOf } from './hud-statusline/effects.mts';
export { fill } from './hud-statusline/shapes.mts';
export type { PlanOptions } from './hud-statusline/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./hud-statusline.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

function readCatalog(file: string): JsonObject
{
    const catalog = readJson(file);
    if (!catalog) throw new Error(`${FLAG.catalog} ${file} is not readable JSON`);
    if (!isObjectOrArray(catalog) || catalogEntry(catalog) === null) throw new Error(`${FLAG.catalog} ${file} is not a plugin-settings catalog`);
    return catalog;
}

function optionsOf(argv: readonly string[]): PlanOptions
{
    const values = flagValues(argv, Object.values(FLAG), (argument) => `unknown argument '${argument}'`);
    const project = values.get(FLAG.project);
    const catalog = values.get(FLAG.catalog);
    return {
        configDir: resolveConfigDir({ flag: values.get(FLAG.configDir) }),
        project: project === undefined ? undefined : path.resolve(project),
        catalog: catalog === undefined ? null : readCatalog(catalog),
    };
}

function main(argv: readonly string[]): number
{
    let options: PlanOptions;
    try { options = optionsOf(argv); }
    catch (error)
    {
        process.stdout.write(`hud: ${error instanceof Error ? error.message : String(error)} - nothing written; ${USAGE}\n`);
        return EXIT.usage;
    }
    const { code, lines } = applyHud(planHud(options));
    for (const line of lines) process.stdout.write(`${line}\n`);
    return code;
}

if (IS_MAIN)
{
    // Required here, not imported: the prelude applies the project's variables and blocks stdio as it loads, which only the CLI wants.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
