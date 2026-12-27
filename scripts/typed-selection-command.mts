#!/usr/bin/env node
// The one reader of a selection typed after a setup command's name (scripts/typed-selection/): it prints what the line adds, drops,
// needs and takes, and writes the files the command's next step reads once no ask is open. `status` gets the areas it names.
//   node scripts/typed-selection.js --for <command> --words "<the words>" [--agreed needs|takes|clash]... [--refused needs|takes|clash]...
//     configure, uninstall, validate, update  --installed <read-back> [--inherited <parent read-back>] [--accepted <file>] --out <typed.json>
//     init                                    --recs <file> --stacks <csv> [--found <file>] [--inherited <file>] [--selection <raw.json>] --out <typed.json>
//   node scripts/typed-selection.js answer --asked <name> --typed "<text>"   whether a text typed beside the options of a naming ask is a pick
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AcceptedLineError } from './apply-plan/final.mts';
import { Stop } from './stack-select/inputs.mts';
import { EXIT } from './typed-selection/constants.mts';
import { call } from './typed-selection/effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./typed-selection.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    try { for (const line of call(process.argv.slice(2))) console.log(line); }
    catch (err)
    {
        if (!(err instanceof Stop) && !(err instanceof AcceptedLineError)) throw err;
        console.error(err.message);
        process.exit(err instanceof Stop ? err.code : EXIT.failed);
    }
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });
