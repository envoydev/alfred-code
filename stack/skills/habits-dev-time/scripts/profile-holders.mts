// profile-holders.mts - which files hold a setting: the one list that `show`, `save` and `remove` read.
import path from 'node:path';
import { DEVELOPMENT, JSON_NAMES, LAYER, LOCAL_FILE, PROJECT, SETTINGS_FILE, VARIABLES_FILE } from './profile-constants.mts';
import { readSettings } from './profile-effects.mts';
import type { Holder, Loader, Place } from './profile-types.mts';

interface Parent { root: string; dataRoot: string }

export const localFile = (folder: string): string => path.join(folder, ...LOCAL_FILE);
export const shown = (place: Place, file: string): string => path.relative(place.base, file).split(path.sep).join('/');

// The workspace parents `key` is read from, nearest first, until an `ignore env` line stops it. The project experience has none.
function parentsOf(place: Place, key: string): Parent[]
{
    const { loader, env } = place;
    if (key === PROJECT || loader === null || !loader.workspaceOn({ env, projectRoot: place.checkout })) return [];
    const chain = loader.workspaceChain(place.base, { env });
    const stops = (ignores: { category: string; name: string }[]): boolean => ignores.some((line) => line.category === 'env' && line.name === key);
    if (stops(chain.ignores)) return [];
    const last = chain.members.findIndex((member) => stops(member.ignores));
    return last === -1 ? chain.members : chain.members.slice(0, last + 1);
}

/** The files a person's own value of `key` is read from and saved in, in reading order: the main checkout's, then each parent's. */
export const ownFiles = (place: Place, key: string): string[] => [place.base, ...parentsOf(place, key).map((parent) => parent.root)].map(localFile);

function settingsHolder(file: string, key: string, layer: string): Holder[]
{
    const read = readSettings(file);
    if (!read.ok) return [{ file, layer, why: read.why }];
    const env = read.data.env ?? {};
    return Object.hasOwn(env, key) ? [{ file, layer, value: env[key] }] : [];
}

// A variables file as the hook engine reads it; null where there is none. A value of the wrong type is held all the same.
function variablesHolder(loader: Loader, folder: string, dataRoot: string, key: string, layer: string): Holder[] | null
{
    const file = loader.variablesFileOf(path.join(folder, ...dataRoot.split('/')));
    const read = loader.readVariables(file);
    if (read === null) return null;
    if (read.malformed !== null) return [{ file, layer, why: 'the file is not valid JSON' }];
    const isBad = read.bad.some((name) => name === key || name === JSON_NAMES[key]);
    return isBad || Object.hasOwn(read.values, key) ? [{ file, layer, value: read.values[key] }] : [];
}

function projectVariables(place: Place, key: string): Holder[]
{
    const { loader, checkout, base, env } = place;
    if (loader === null)
    {
        const file = path.join(checkout, ...VARIABLES_FILE);
        const read = readSettings(file);
        if (!read.ok) return [{ file, layer: LAYER.team, why: read.why }];
        const name = JSON_NAMES[key] ?? '';
        return Object.hasOwn(read.data, name) ? [{ file, layer: LAYER.team, value: read.data[name] }] : [];
    }
    const own = variablesHolder(loader, checkout, loader.dataRootOf(checkout, { env }), key, LAYER.team);
    if (own !== null || base === checkout) return own ?? [];
    // A linked worktree with no file of its own reads the main checkout's.
    return variablesHolder(loader, base, loader.dataRootOf(base, { env }), key, LAYER.teamMain) ?? [];
}

/**
 * Every file that holds `key`, in reading order: the person's own files, this project's shared ones, then each parent's variables file. An
 * entry with `why` is a file that does not read, so nobody can say what it holds.
 */
export function holdersOf(place: Place, key: string): Holder[]
{
    const { base, checkout, loader } = place;
    const [first = localFile(base), ...above] = ownFiles(place, key);
    return [
        ...settingsHolder(first, key, base === checkout ? LAYER.own : LAYER.ownMain),
        ...above.flatMap((file) => settingsHolder(file, key, LAYER.ownParent)),
        ...(base === checkout ? [] : settingsHolder(localFile(checkout), key, LAYER.ownWorktree)),
        ...projectVariables(place, key),
        ...settingsHolder(path.join(checkout, ...SETTINGS_FILE), key, LAYER.teamSettings),
        ...(loader === null || key !== DEVELOPMENT ? [] : parentsOf(place, key).flatMap((parent) => variablesHolder(loader, parent.root, parent.dataRoot, key, LAYER.teamParent) ?? [])),
    ];
}
