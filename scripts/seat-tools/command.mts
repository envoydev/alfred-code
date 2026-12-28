// The command of scripts/seat-tools.mts: the drift report, and the rewrite under `--write`.
import { FLAG_WRITE } from './constants.mts';
import { drift, writeAll } from './effects.mts';

function report(): number
{
    const found = drift();
    for (const line of found) console.log(line);
    console.log(found.length ? `seat-tools: ${found.length} finding(s)` : 'seat-tools: every seat matches meta/seat-tools.json');
    return found.length ? 1 : 0;
}

function write(): number
{
    const { changed, errors } = writeAll();
    for (const error of errors) console.error(`seat-tools: ${error}`);
    console.log(`seat-tools: ${changed} seat file(s) rewritten`);
    return errors.length ? 1 : 0;
}

/**
 * Runs the command.
 * @param argv - The arguments after the script's name.
 * @returns The exit code: 1 on a finding, on a seat that could not be written and on a meta file that cannot be read.
 */
export function run(argv: readonly string[]): number
{
    try { return argv.includes(FLAG_WRITE) ? write() : report(); }
    catch (err)
    {
        console.error(`seat-tools: meta/seat-tools.json or meta/mcp-tools.json could not be read (${err instanceof Error ? err.message : String(err)})`);
        return 1;
    }
}
