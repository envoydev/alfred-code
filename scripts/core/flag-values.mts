// The flags of a command line that take a value each, read strictly: a mistake read as absent would run on a default nobody asked for.
const FLAG_MARK = '--';

/**
 * The value of each flag given.
 * @param known - The flags the script takes.
 * @param unknownText - What an unknown argument is answered with; a script whose arguments can hold a path leaves the argument out.
 * @throws An Error on an unknown argument, the `--flag=value` form, a flag with no value and one given twice.
 */
export function flagValues(argv: readonly string[], known: readonly string[], unknownText: (argument: string) => string): Map<string, string>
{
    const values = new Map<string, string>();
    for (let at = 0; at < argv.length; at += 2)
    {
        const flag = argv[at] ?? '';
        const value = argv[at + 1];
        if (!known.includes(flag)) throw new Error(unknownText(flag));
        if (values.has(flag)) throw new Error(`${flag} is given twice`);
        if (value === undefined || value === '' || value.startsWith(FLAG_MARK)) throw new Error(`${flag} needs a value`);
        values.set(flag, value);
    }
    return values;
}
