// The command line of hud-statusline.js, read strictly: a mistake read as absent would fall back to the environment's account.
import { FLAG, FLAG_MARK } from './constants.mts';

const KNOWN: readonly string[] = Object.values(FLAG);

/**
 * The value of each flag given.
 * @throws An Error on a flag this script does not know, the `--flag=value` form, a flag with no value and one given twice.
 */
export function argumentsOf(argv: readonly string[]): Map<string, string>
{
    const values = new Map<string, string>();
    for (let at = 0; at < argv.length; at += 2)
    {
        const flag = argv[at] ?? '';
        const value = argv[at + 1];
        if (!KNOWN.includes(flag)) throw new Error(`unknown argument '${flag}'`);
        if (values.has(flag)) throw new Error(`${flag} is given twice`);
        if (value === undefined || value === '' || value.startsWith(FLAG_MARK)) throw new Error(`${flag} needs a value`);
        values.set(flag, value);
    }
    return values;
}
