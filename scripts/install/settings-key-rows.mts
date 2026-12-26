// The keyed rows of a parsed settings file: the stack's keys of an object such as `skillOverrides`, each ledgered as
// `<object>{<sha256 of the key>}` at the hash of its value. The rows of list members (settings-shape.mts `memberRow`) are the twin.
import { KEY_PATH } from './settings-keys-constants.mts';
import type { Rows } from './settings-types.mts';
import { valueHash } from './stamp-command.mts';
import { isPlainObject } from '../core/values.mts';

export const keyRow = (objectPath: string, key: string): string => `${objectPath}{${valueHash(key)}}`;
export const valueRow = (value: unknown): string => valueHash(JSON.stringify(value));
export const keyByHash = (object: Record<string, unknown>, hash: string): string | undefined => Object.keys(object).find((key) => valueHash(key) === hash);
// The object path and the key hash a ledger row names. Every caller hands in a row KEY_PATH matches; any other is a
// bug, and throws.
export const rowPartsOf = (row: string): { objectPath: string, keyHash: string } =>
{
    const [, objectPath, keyHash] = KEY_PATH.exec(row) ?? [];
    if (objectPath === undefined || keyHash === undefined) throw new Error(`settings-key-rows: not a keyed row: ${row}`);
    return { objectPath, keyHash };
};

// The rows of `prior` that belong to one object.
export const rowsOf = (prior: Rows | null | undefined, objectPath: string): Rows => Object.fromEntries(Object.entries(prior || {}).filter(([row]) => KEY_PATH.exec(row)?.[1] === objectPath));

// The object a row names and the key in it that the row's hash names, or null where the object or the key is not in the file.
function holdingOf(data: Record<string, unknown>, objectPath: string, keyHash: string): { object: Record<string, unknown>, key: string } | null
{
    const object = data[objectPath];
    if (!isPlainObject(object)) return null;
    const key = keyByHash(object, keyHash);
    return key === undefined ? null : { object, key };
}

// How a ledgered key stands in the parsed file: 'ours' (the key holds the value the row hashes), 'changed' (it holds another
// value) or 'absent' (the key or its object is gone).
/** @param row - a ledger row KEY_PATH matches */
export function stateOfRow(data: Record<string, unknown>, row: string, hash: string): 'ours' | 'changed' | 'absent'
{
    const { objectPath, keyHash } = rowPartsOf(row);
    const held = holdingOf(data, objectPath, keyHash);
    if (!held) return 'absent';
    return valueRow(held.object[held.key]) === hash ? 'ours' : 'changed';
}

// Takes one ledgered key out of the parsed file while it still holds its value, and drops its object once it is empty.
// Returns 'removed', 'changed' (the user's value, kept) or 'absent'.
/** @param row - a ledger row KEY_PATH matches */
export function removeRowKey(data: Record<string, unknown>, row: string, hash: string): 'removed' | 'changed' | 'absent'
{
    const { objectPath, keyHash } = rowPartsOf(row);
    const held = holdingOf(data, objectPath, keyHash);
    if (!held) return 'absent';
    if (valueRow(held.object[held.key]) !== hash) return 'changed';
    delete held.object[held.key];
    if (!Object.keys(held.object).length) delete data[objectPath];
    return 'removed';
}
