// away-acts-windows.mts - the Windows words that only read, in closed forms: `tasklist`, `reg query` and a bare `net session`.
// A flat hook module by contract (HOOK_MODULES).

import { REG_DEEP, REG_HIVE, REG_SECRET, REG_SECRET_KEYS, TASKLIST_REMOTE, WINDOWS_WORDS } from './away-acts-reads-constants.mts';
import type { Part } from './away-acts-types.mts';

// A key by its short hive, upper case; a user's hive under HKU reads as HKCU, and the 32-bit view as the key itself.
const shortKey = (key: string): string => key.replace(/\\+$/, '').toUpperCase()
    .replace(/^HKEY_LOCAL_MACHINE/, 'HKLM').replace(/^HKEY_CURRENT_USER/, 'HKCU').replace(/^(?:HKU|HKEY_USERS)\\[^\\]+/, 'HKCU').replace(/\\WOW6432NODE/, '');

// Whether a `reg query` shows a place where passwords are saved, however the program is spelled.
export function regSecret(part: Part): boolean
{
    if (part.name.toLowerCase().replace(/\.exe$/, '') !== 'reg' || part.argv[0]?.toLowerCase() !== 'query') return false;
    const key = shortKey(part.argv[1] ?? '');
    if (REG_SECRET.test(key)) return true;
    return part.argv.slice(2).some((word) => REG_DEEP.test(word)) && (key === 'HKU' || REG_SECRET_KEYS.some((secret) => secret.startsWith(`${key}\\`)));
}

export const windowsWord = (name: string): boolean => WINDOWS_WORDS.includes(name);

export function windowsReads(part: Part): boolean
{
    const { name, argv } = part;
    if (name === 'net') return argv.length === 1 && argv[0] === 'session';
    if (name === 'tasklist') return !argv.some((word) => TASKLIST_REMOTE.test(word));
    return argv[0]?.toLowerCase() === 'query' && REG_HIVE.test(argv[1] ?? '') && !regSecret(part);
}
