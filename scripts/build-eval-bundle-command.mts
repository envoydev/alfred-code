#!/usr/bin/env node
// The EVAL BUNDLE - the core plus the whole library, flattened into ONE plugin, for `claude plugin eval` only. Nothing installs it.
//
//   node scripts/build-eval-bundle.js [--core] <out>
//
// Library items are project copies, listed by no marketplace entry, so the eval CLI - which loads a plugin into an isolated session - cannot see
// them any other way. The bundle is named `alfred-code`, the core's own name, so a bundled agent's `alfred-code:<skill>` preload resolves; every
// agent is a library item, and its BARE preload (a project copy resolves it by name) is rewritten to that spelling here, in the copy, never in the
// source. `meta/evals/library/*` travel as the bundle's `evals/`: one case per stack profile, each graded on both arms so the with/without-plugin
// delta is measured, not assumed, plus the size-first cases of task-solve, a library skill that only the bundle carries.
//
// `--core` builds the core ALONE - its commands, router and the trees they name, no seat - with setup-plugin/evals/ as its evals/, so a path target
// to this folder loads what an install loads.
//
// The core's commands and router call `${CLAUDE_PLUGIN_ROOT}/scripts/...`, `.../setup-plugin/references/...` and `.../stack/hooks/...` - the core's
// plugin root is the repo root. The bundle copies those trees (and `meta/`, which the scripts read) to the same relative paths, so every path a
// bundled body names resolves inside the bundle as it does in the core.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CORE_FLAG, USAGE } from './build-eval-bundle/constants.mts';
import { build } from './build-eval-bundle/effects.mts';

export { build } from './build-eval-bundle/effects.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./build-eval-bundle.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

function main(argv: readonly string[]): number
{
    // One output folder and no other flag: a typo builds nothing rather than the wrong bundle.
    const [out, ...extra] = argv.filter((word) => word !== CORE_FLAG);
    if (out === undefined || extra.length > 0 || out.startsWith('-')) { console.error(USAGE); return 1; }
    try { console.log(JSON.stringify(build(path.resolve(out), { coreOnly: argv.includes(CORE_FLAG) }))); return 0; }
    catch (err) { console.error(err instanceof Error ? err.message : String(err)); return 1; }
}

if (IS_MAIN)
{
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
