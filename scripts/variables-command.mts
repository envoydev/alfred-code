#!/usr/bin/env node
// The stack's variables from the command line (workspace roles and variables, D5): the walks set values through this
// in place of a hand merge into settings, and show what each key reads as.
//
//   node scripts/variables.js set --root <dir> [--scope project|user|local] [--track-docs | --anyway] KEY=value ...   (KEY= removes the key)
//   node scripts/variables.js set --root <dir> ALFRED_CODE_AGENTS=value --mine   (one developer's own value, in settings.local.json)
//   node scripts/variables.js set --root <dir> [--scope ...] --from <file.json>   (the team's two experience values, free text and so never a word of the call)
//   node scripts/variables.js show --root <dir>
//   node scripts/variables.js recommend --root <dir> [--scope project|user|local] [--child]   (the docs-versioning answer)
//   node scripts/variables.js recommend --root <dir> [--scope project|user|local] --experience   (whether a team can get an experience value here)
//   node scripts/variables.js agents --root <dir>   (the saved agents choice as the installer reads it - yours and the team's where both
//                                                    exist - then whether a .cursor folder is there and whether the variables file is the team's)
//   node scripts/variables.js env --root <dir> --catalog <environment.json> --migrations <migrations.json> [--for validate|configure]   (each catalog row's state; --for prints a walk's rows)
//
// set exits 1 when a pair is refused (the key is named, never the value - a bad ALFRED_CODE_AGENTS shows as layout-variables.mts shownAgents
// gives it: letters, commas and spaces up to 40 characters quoted, any other value by its length), 2 on a bad call, 3 when git docs versioning
// meets docs git ignores and no way out was picked (--track-docs un-ignores the docs folder alone, --anyway sets as before).
// The parts live in variables/ (the call and its writes) and variables-env/ (the catalog's rows and their views): this file is the entry.
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layout from '../stack/hooks/layout.mts';
import * as variables from './install/variables.mts';
import { envRows, formatEnv } from './variables-env.mts';
import { configureView, validateView } from './variables-env/view.mts';
import { agentsListing } from './variables/agents.mts';
import { parse } from './variables/arguments.mts';
import { EXIT, USAGE } from './variables/constants.mts';
import { say } from './variables/effects.mts';
import { experienceLine } from './variables/experience.mts';
import { runSet } from './variables/set.mts';
import type { Args } from './variables/types.mts';

export { parse } from './variables/arguments.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./variables.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function showLines(args: Args, env: NodeJS.ProcessEnv): string[]
{
    const { notes } = layout.variablesOf(args.root, { env, dataRoot: variables.rootOf(path.resolve(args.root)) });
    const shown = (key: string, value: unknown): string => (layout.EXPERIENCE_KEYS.includes(key) ? layout.experienceShown(String(value)) : String(value));
    return [...variables.show(args.root, { env }).map((row) => `${row.key}=${shown(row.key, row.value)} (${row.source})`), ...notes];
}

function runEnv(args: Args, env: NodeJS.ProcessEnv): number
{
    try
    {
        const got = envRows({ root: args.root, catalog: args.catalog, migrations: args.migrations, env });
        if (args.view === 'validate') process.stdout.write(validateView(got));
        else if (args.view === 'configure') process.stdout.write(configureView(got));
        else console.log(formatEnv(got));
        return EXIT.ok;
    }
    catch (err)
    {
        console.error(`variables env: ${err instanceof Error ? err.message : String(err)}`);
        return EXIT.refused;
    }
}

// `env` is the launch env: the prelude the entry loads for its blocking stdio also applies the stack's variables to
// process.env, which would make show name every inherited value `env`.
export function main(env: NodeJS.ProcessEnv = process.env): number
{
    const args = parse(process.argv.slice(2));
    if (!args)
    {
        console.error(USAGE);
        return EXIT.usage;
    }
    switch (args.cmd)
    {
        // Loaded on use: its imports pull in hook-prelude, as set.mts says of its own gate.
        case 'recommend': if (args.experience) return say([experienceLine(args)]);
            return say([(require('./variables/recommend.mts') as typeof import('./variables/recommend.mts')).recommendLine(args, env)]);
        case 'agents': return say(agentsListing(args.root, env));
        case 'env': return runEnv(args, env);
        case 'show': return say(showLines(args, env));
        case 'set': return runSet(args, env);
    }
}

if (IS_MAIN)
{
    const launch = { ...process.env };
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(launch));
}
