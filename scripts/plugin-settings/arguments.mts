// The command line of plugin-settings.js. Pure.
import { FLAG, SWITCHES, VALUE_FLAGS } from './constants.mts';
import type { ParsedArguments, Switch, ValueFlag } from './types.mts';

const isValueFlag = (word: string): word is ValueFlag => (VALUE_FLAGS as readonly string[]).includes(word);
const isSwitch = (word: string): word is Switch => (SWITCHES as readonly string[]).includes(word);
const isValue = (word: string | undefined): word is string => word !== undefined && word !== '' && !word.startsWith('--');

// The account a write lands in is never guessed: `--config-dir` with no value, an empty one, a flag
// in its place or the `--config-dir=<dir>` form would read as absent and fall back to ~/.claude.
function namesNoConfigDir(argv: readonly string[]): boolean
{
    const at = argv.indexOf(FLAG.configDir);
    return argv.some((word) => word.startsWith(`${FLAG.configDir}=`)) || (at >= 0 && !isValue(argv[at + 1]));
}

/**
 * The call's flags. Strict, like hud-statusline.js: an argument this script does not know, a value flag with no value or a flag
 * given twice is an error - never read as absent, which would apply to ~/.claude or to every catalog row.
 */
export function parseArguments(argv: readonly string[]): ParsedArguments
{
    if (namesNoConfigDir(argv)) return { ok: false, error: `${FLAG.configDir} needs a directory, as ${FLAG.configDir} <dir>` };
    const values: Partial<Record<ValueFlag, string>> = {};
    const switches = new Set<Switch>();
    for (let at = 0; at < argv.length; at += 1)
    {
        const word = argv[at] as string;
        if (Object.hasOwn(values, word) || (switches as ReadonlySet<string>).has(word)) return { ok: false, error: `${word} is given twice` };
        if (isSwitch(word)) { switches.add(word); continue; }
        if (!isValueFlag(word)) return { ok: false, error: `unknown argument '${word}'` };
        const value = argv[at + 1];
        if (!isValue(value)) return { ok: false, error: `${word} needs a value` };
        values[word] = value;
        at += 1;
    }
    return { ok: true, values, switches };
}
