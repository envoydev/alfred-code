// The skill-comply command line's words: its flags, and the values the replay's flags take. Pure.
import { BUDGET, EFFORTS, ENV_NAME, KEYCHAIN_ITEM, VALUED_FLAGS, BARE_FLAGS } from './cli-constants.mts';
import { ENV_REFUSED, LEVELS } from './constants.mts';
import type { Flags } from './types.mts';

/** @throws Error on a flag that is unknown or lacks its value. */
export function parseFlags(argv: string[]): { flags: Flags; pos: string[] }
{
    const flags: Record<string, string | boolean> = {};
    const pos: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i];
        if (a === undefined) break;
        if (VALUED_FLAGS.has(a))
        {
            const value = argv[i + 1];
            if (value === undefined) throw new Error(`${a} needs a value`);
            flags[a.slice(2)] = value;
            i++;
        }
        else if (BARE_FLAGS.has(a)) flags[a.slice(2)] = true;
        else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
        else pos.push(a);
    }
    return { flags: flags as Flags, pos };
}

export const isEffort = (word: string): boolean => EFFORTS.includes(word);
export const isKeychainItem = (word: string): boolean => KEYCHAIN_ITEM.test(word);
/** A variable name the replay does not set itself. */
export const isTokenEnv = (word: string): boolean => ENV_NAME.test(word) && !ENV_REFUSED.has(word);

/** The names of a comma list, or `all` where the flag is not given. */
export const picked = (list: string | undefined, all: string[]): string[] => (list ? list.split(',').filter(Boolean) : all);

/** What is wrong with the picked levels, or null. */
export function levelProblem(levels: string[]): string | null
{
    const unknown = levels.find((l) => !LEVELS.includes(l));
    return unknown ? `unknown level '${unknown}' (${LEVELS.join(', ')})` : null;
}

/** What is wrong with a replay's budget, effort or login flags, or null. */
export function replayFlagProblem(flags: Flags, budget: string): string | null
{
    if (!BUDGET.test(budget) || Number(budget) <= 0) return '--max-budget-usd must be a positive number';
    if (flags.effort !== undefined && !isEffort(flags.effort)) return `--effort must be one of ${EFFORTS.join(', ')}`;
    if (flags['token-keychain'] !== undefined && !isKeychainItem(flags['token-keychain'])) return '--token-keychain names one keychain item ([A-Za-z0-9._-])';
    if (flags['token-env'] !== undefined && !isTokenEnv(flags['token-env'])) return '--token-env names one variable ([A-Za-z_][A-Za-z0-9_]*) the replay does not set itself';
    if (flags['token-env'] !== undefined && flags['token-keychain'] !== undefined) return 'give --token-env or --token-keychain, not both';
    return null;
}
