// The JSON claude-hud's plan reads and did not write: what each member holds is checked before it is used.
import { HUD } from './constants.mts';
import type { CatalogEntry, JsonObject, RegisteredIds, Scope } from './types.mts';
import { isObjectOrArray } from '../core/values.mts';

const isTarget = (target: unknown): boolean => isObjectOrArray(target) && typeof target.file === 'string';
const isEntry = (row: unknown): row is CatalogEntry =>
    isObjectOrArray(row) && (row.targets === undefined || (Array.isArray(row.targets) && row.targets.every(isTarget)));

/** The claude-hud row of a catalog: null for a catalog of another shape, undefined for one with no claude-hud row. */
export function catalogEntry(catalog: unknown): CatalogEntry | null | undefined
{
    const plugins = isObjectOrArray(catalog) ? catalog.plugins : undefined;
    if (!isObjectOrArray(plugins)) return null;
    const row = plugins[HUD];
    if (row === undefined) return undefined;
    return isEntry(row) ? row : null;
}

/** The `enabledPlugins` of a settings file; empty where it holds none. */
export function enabledIn(settings: unknown): JsonObject
{
    const enabled = isObjectOrArray(settings) ? settings.enabledPlugins : undefined;
    return isObjectOrArray(enabled) ? enabled : {};
}

/**
 * The claude-hud ids an account's installed_plugins.json registers, by whom they serve.
 * @param registry - The file, as parsed.
 * @param servesProject - Whether a row's `projectPath` is the project the run is for. A row of another project serves nothing here.
 */
export function registeredIds(registry: unknown, servesProject: (projectPath: string) => boolean): RegisteredIds
{
    const plugins = isObjectOrArray(registry) ? registry.plugins : undefined;
    const rows = Object.entries(isObjectOrArray(plugins) ? plugins : {})
        .filter(([id]) => id.split('@')[0] === HUD)
        // a row that is no object names no scope, and a row with no scope is the user's
        .map(([id, list]): [string, JsonObject[]] => [id, Array.isArray(list) ? list.filter(Boolean).map((row: unknown) => (isObjectOrArray(row) ? row : {})) : []]);
    const idsWith = (serves: (row: JsonObject) => boolean): string[] => rows.filter(([, list]) => list.some(serves)).map(([id]) => id);
    return {
        userIds: idsWith((row) => (row.scope || 'user') === 'user'),
        projectIds: idsWith((row) => (row.scope === 'project' || row.scope === 'local') && typeof row.projectPath === 'string' && row.projectPath !== '' && servesProject(row.projectPath)),
    };
}

/**
 * Where claude-hud's status line goes: `user` serves every project, `project` the one the run is for. The user's off wins, so it is
 * null where every id is switched off.
 */
export function scopeOf({ userIds, projectIds }: RegisteredIds, enabled: JsonObject, isOffInProject: (id: string) => boolean): Scope | null
{
    if (userIds.some((id) => enabled[id] !== false)) return 'user';
    return projectIds.some((id) => !isOffInProject(id)) ? 'project' : null;
}
