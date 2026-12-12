// The pure part of the permission-mode script: the call's words, the mode a settings value holds, the line `show` prints and
// the settings object `set` writes. No file, no process: effects.mts reads and writes.
import path from 'node:path';
import { LINE_SEPARATOR, MODES, ROOT_FLAG, SET, SHOW, UNSET } from './constants.mts';
import type { Command, JsonObject, Mode } from './types.mts';

export const isMode = (value: unknown): value is Mode => typeof value === 'string' && (MODES as readonly string[]).includes(value);
export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The call as a command, or null when it is malformed: no subcommand, no `--root`, no mode or a mode outside the set. */
export function parseCommand(argv: readonly string[]): Command | null
{
    const [kind, flag, root, ...rest] = argv;
    if ((kind !== SHOW && kind !== SET) || flag !== ROOT_FLAG || root === undefined) return null;
    if (kind === SHOW) return rest.length === 0 ? { kind, root } : null;
    const [mode, ...extra] = rest;
    return isMode(mode) && extra.length === 0 ? { kind, root, mode } : null;
}

/** The `permissions.defaultMode` of a parsed settings file, or `unset`: a value outside the closed set reads unset and is never echoed. */
export function modeOf(settings: unknown): string
{
    const permissions = isObject(settings) ? settings.permissions : undefined;
    const mode = isObject(permissions) ? permissions.defaultMode : undefined;
    return isMode(mode) ? mode : UNSET;
}

export const showLine = (account: unknown, project: unknown): string => `account: ${modeOf(account)}${LINE_SEPARATOR}project: ${modeOf(project)}`;

/** The settings with `permissions.defaultMode` set and nothing else changed, key order kept; null when `permissions` is present and no object. */
export function withMode(settings: JsonObject, mode: Mode): JsonObject | null
{
    const permissions = settings.permissions;
    if (permissions !== undefined && !isObject(permissions)) return null;
    return { ...settings, permissions: { ...permissions, defaultMode: mode } };
}

/** Whether `child` is `parent` or below it, both already real paths. */
export function isInside(parent: string, child: string): boolean
{
    const relative = path.relative(parent, child);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
