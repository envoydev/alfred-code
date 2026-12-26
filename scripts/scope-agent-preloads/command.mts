// The command of scripts/scope-agent-preloads.mts: the check the lint runs, and the rewrite.
import { FLAG, USAGE } from './constants.mts';
import { scopedFor, writeRow } from './effects.mts';

function commandCode(argv: readonly string[]): number
{
    const rows = scopedFor();
    const broken = rows.filter(row => row.problem);
    const stale = rows.filter(row => !row.problem && row.block !== row.wanted);
    const isCheck = argv.includes(FLAG.check);
    if (!isCheck && !argv.includes(FLAG.write))
    {
        console.error(USAGE);
        return 1;
    }
    for (const row of broken) console.error(`agent preload: ${row.file} - ${row.problem}`);
    if (isCheck)
    {
        for (const row of stale) console.error(`agent preload: ${row.file} is not scoped to the placement - run \`npm run scope-preloads\``);
        if (broken.length || stale.length) return 1;
        console.log(`agent preloads current: ${rows.length} agent(s) with a skills: list`);
        return 0;
    }
    if (broken.length) return 1;
    stale.forEach(writeRow);
    console.log(`agent preloads written: ${stale.length} of ${rows.length} agent(s) rescoped`);
    return 0;
}

/**
 * Runs the command.
 * @param argv - The arguments after the script's name.
 * @returns The exit code: 1 on a seat that is broken or stale, on no mode and on a file that cannot be read.
 */
export function run(argv: readonly string[]): number
{
    try { return commandCode(argv); }
    catch (err)
    {
        console.error(err instanceof Error ? err.message : String(err));
        return 1;
    }
}
