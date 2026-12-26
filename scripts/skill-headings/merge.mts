// The headings file from the hashes it holds and the ones history and the tree show. Pure.
import { FILE } from '../install/skill-headings-constants.mts';
import { ABOUT } from './constants.mts';
import type { Collected, Held } from './types.mts';

const isHashes = (list: unknown): list is string[] => Array.isArray(list) && list.every((hash) => typeof hash === 'string');

/**
 * The hashes the file already holds; none where the file is absent (`null`) or holds neither list.
 * @throws Error where the file is not JSON, or its `skills` is not an object of hash lists, or its `gone` not one list:
 * rewritten from history alone it would drop what a shallow clone cannot see.
 */
export function heldIn(text: string | null): Held
{
    if (text === null) return { skills: [], gone: [] };
    let data: unknown;
    try { data = JSON.parse(text); }
    catch (err) { throw new Error(`${FILE} is not valid JSON - fix or delete it, then run again`, { cause: err }); }
    const held = typeof data === 'object' && data !== null ? data : {};
    const gone = ('gone' in held ? held.gone : undefined) ?? [];
    if (!isHashes(gone)) throw new Error(`${FILE}: 'gone' is not a list of hashes - fix or delete it, then run again`);
    const skills = 'skills' in held ? held.skills : undefined;
    if (skills === undefined || skills === null) return { skills: [], gone };
    if (typeof skills !== 'object' || Array.isArray(skills)) throw new Error(`${FILE}: 'skills' is not an object of hash lists - fix or delete it, then run again`);
    const entries: [string, unknown][] = Object.entries(skills);
    return { gone, skills: entries.map(([name, list]): [string, string[]] =>
    {
        if (!isHashes(list)) throw new Error(`${FILE}: skills.${name} is not a list of hashes - fix or delete it, then run again`);
        return [name, list];
    }) };
}

/** The file's data, append-only: a hash held stays, under its skill while the skill ships and in `gone` after. */
export function merged(prior: Held, skills: Collected, seats: Collected): { about: string; skills: Record<string, string[]>; gone: string[] }
{
    const kept = new Map([...skills.found].map(([name, hashes]) => [name, new Set(hashes)]));
    const gone = new Set(prior.gone);
    const retire = (hashes: Iterable<string>): void => { for (const h of hashes) gone.add(h); };
    for (const [name, hashes] of seats.found) if (!seats.shipped.has(name)) retire(hashes);
    for (const [name, hashes] of skills.found) if (!skills.shipped.has(name)) { retire(hashes); kept.delete(name); }
    for (const [name, list] of prior.skills)
    {
        const hashes = kept.get(name);
        if (!hashes) { retire(list); continue; }   // no longer shipped
        for (const h of list) hashes.add(h);
    }
    const byName = [...kept].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, hashes]): [string, string[]] => [name, [...hashes].sort()]);
    return { about: ABOUT, skills: Object.fromEntries(byName), gone: [...gone].sort() };
}
