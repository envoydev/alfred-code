// What the settings layers of an install say together. Pure.
import { DENIED_AGENT, LISTING_MAX_DESC } from './constants.mts';
import type { Json, Layer, Settings } from './types.mts';

/**
 * Merges the layers, lowest first.
 * @param layers - The settings files, each read or reported unreadable.
 * @returns The denied seats, the skill overrides, the length a listing entry is cut at and the approved project servers.
 */
export function settingsOf(layers: readonly Layer[]): Settings
{
    const values = (key: string): Json[] => layers.map((layer) => layer.value && layer.value[key]).filter((value) => value !== undefined && value !== null);
    const deny: string[] = values('permissions').flatMap((permissions) => (Array.isArray(permissions.deny) ? permissions.deny : []));
    return {
        deniedAgents: new Set(deny.map((rule) => DENIED_AGENT.exec(rule)?.[1]).filter((name) => name !== undefined)),
        overrides: Object.assign({}, ...values('skillOverrides').filter((value) => typeof value === 'object')),
        maxDesc: Number(values('skillListingMaxDescChars').pop()) || LISTING_MAX_DESC,
        approvedServers: new Set(values('enabledMcpjsonServers').flat()),
    };
}
