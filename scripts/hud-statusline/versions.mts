// claude-hud's versions: which is newer, how that version sets itself up, and the node it needs.
import { FLOOR_RANGE, HUD, HUD_SKILL_SINCE, ROUTE } from './constants.mts';
import type { CachedVersion, RuntimeMiss } from './types.mts';
import { isObjectOrArray } from '../core/values.mts';

const parts = (version: string): number[] => version.split(/[.+-]/).slice(0, 3).map(Number);

function isBelow(a: number[], b: number[]): boolean
{
    for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return (a[i] ?? NaN) < (b[i] ?? NaN);
    return false;
}

/** The newest cached version, the one every launcher picks; undefined for an empty cache. */
export const newestOf = (versions: CachedVersion[]): CachedVersion | undefined =>
    versions.reduce<CachedVersion | undefined>((best, next) => (best && !isBelow(parts(best.version), parts(next.version)) ? best : next), undefined);

/** claude-hud's own setup route in `newest`. */
export const setupRoute = (newest: CachedVersion): string => (isBelow(parts(newest.version), HUD_SKILL_SINCE) ? ROUTE.setup : ROUTE.skill);

/**
 * The runtime a run writes, against the floor claude-hud states: on an older node its status line prints an upgrade line.
 * @param manifest - The cached version's package.json, as parsed.
 * @param askVersion - Asked only where there is a floor to check; null where the runtime names no version.
 * @returns null where the floor holds or none is stated, else what to say.
 */
export function runtimeMiss({ runtime, newest, manifest, askVersion }: { runtime: string; newest: CachedVersion; manifest: unknown; askVersion: (runtime: string) => string | null }): RuntimeMiss | null
{
    const engines = isObjectOrArray(manifest) ? manifest.engines : undefined;
    const range = isObjectOrArray(engines) && typeof engines.node === 'string' ? engines.node.trim() : '';
    if (!range) return null;
    const who = `${HUD} ${newest.version}`;
    const floor = FLOOR_RANGE.exec(range);
    if (!floor) return { line: `hud: runtime not checked - ${who} asks for node '${range}', a range this script does not read`, note: `${who}'s node range '${range}' not checked` };
    const version = askVersion(runtime);
    if (!version) return { line: `hud: runtime not checked - ${runtime} --version printed no version; ${who} needs node ${range}`, note: `node version unknown; ${who} needs ${range}` };
    if (!isBelow(parts(version), floor.slice(1, 4).map((part) => Number(part || 0)))) return null;
    // The skill points the line at a newer node it finds; the setup before it writes the node it runs on.
    const orSkill = setupRoute(newest) === ROUTE.skill ? `, or let ${ROUTE.skill} point the line at one` : '';
    return {
        line: `hud: runtime too old - ${runtime} is node ${version}; ${who} needs node ${range} (its package.json engines), so its status line prints an upgrade line instead of the HUD - put a newer node first on PATH and run this again${orSkill}`,
        note: `node ${version} is under ${who}'s ${range}`,
    };
}
