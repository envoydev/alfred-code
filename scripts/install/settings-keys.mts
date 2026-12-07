// The keyed rows of a settings file: the stack's keys of an object such as `skillOverrides`, each ledgered as
// `<object>{<sha256 of the key>}` at the hash of its value. The array members of settings.mts (`syncMembers`) are the twin.
// A key already in the file with no row is the user's and is never claimed; a key whose value the user changed is theirs
// too, kept, and its row leaves. settings.mts is past its size limit, so this sits beside it. settings.mts imports this
// module (`import * as settingsKeys`), so this one loads settings.mts only inside a function: a static import back
// would be an import cycle.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { KEY_PATH } from './settings-keys-constants.mts';
import { valueHash } from './stamp-command.mts';

const require = createRequire(import.meta.url);
export { KEY_PATH };

type Log = (line: string) => void;
/** ledger rows, `<object>{<hash of the key>}` at the hash of the value */
type Rows = Record<string, string>;
/** the parsed settings file, read here only at the objects it keys */
type Settings = Record<string, unknown>;
export type Report = { remove: (objectPath: string, key: string) => void };

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const keyRow = (objectPath: string, key: string): string => `${objectPath}{${valueHash(key)}}`;
export const valueRow = (value: unknown): string => valueHash(JSON.stringify(value));
const keyByHash = (object: Record<string, unknown>, hash: string): string | undefined => Object.keys(object).find((key) => valueHash(key) === hash);
// The object path and the key hash a ledger row names. Every caller hands in a row KEY_PATH matches; any other is a
// bug, and throws.
const rowPartsOf = (row: string): { objectPath: string, keyHash: string } =>
{
    const [, objectPath, keyHash] = KEY_PATH.exec(row) ?? [];
    if (objectPath === undefined || keyHash === undefined) throw new Error(`settings-keys: not a keyed row: ${row}`);
    return { objectPath, keyHash };
};

// The rows of `prior` that belong to one object.
export const rowsOf = (prior: Rows | null | undefined, objectPath: string): Rows => Object.fromEntries(Object.entries(prior || {}).filter(([row]) => KEY_PATH.exec(row)?.[1] === objectPath));

// The object a row names and the key in it that the row's hash names, or null where the object or the key is not in the file.
function holdingOf(data: Settings, objectPath: string, keyHash: string): { object: Record<string, unknown>, key: string } | null
{
    const object = data[objectPath];
    if (!isPlainObject(object)) return null;
    const key = keyByHash(object, keyHash);
    return key === undefined ? null : { object, key };
}

// How a ledgered key stands in the parsed file: 'ours' (the key holds the value the row hashes), 'changed' (it holds another
// value) or 'absent' (the key or its object is gone).
/** @param row - a ledger row KEY_PATH matches */
export function stateOfRow(data: Settings, row: string, hash: string): 'ours' | 'changed' | 'absent'
{
    const { objectPath, keyHash } = rowPartsOf(row);
    const held = holdingOf(data, objectPath, keyHash);
    if (!held) return 'absent';
    return valueRow(held.object[held.key]) === hash ? 'ours' : 'changed';
}

// Takes one ledgered key out of the parsed file while it still holds its value, and drops its object once it is empty.
// Returns 'removed', 'changed' (the user's value, kept) or 'absent'.
/** @param row - a ledger row KEY_PATH matches */
export function removeRowKey(data: Settings, row: string, hash: string): 'removed' | 'changed' | 'absent'
{
    const { objectPath, keyHash } = rowPartsOf(row);
    const held = holdingOf(data, objectPath, keyHash);
    if (!held) return 'absent';
    if (valueRow(held.object[held.key]) !== hash) return 'changed';
    delete held.object[held.key];
    if (!Object.keys(held.object).length) delete data[objectPath];
    return 'removed';
}

// Brings the stack's keys of one object to `want` (`{ key: value }`): a wanted key the file lacks is added and ledgered, a
// ledgered key still at the stack's value but wanted at another is rewritten (its row follows), a row whose key is no longer
// wanted takes its key out while the value is still the stack's, and a row whose key is gone or changed just leaves. The
// file is written only when something changed. Returns { rows, changed, created, refused }.
export function syncKeys({ file, objectPath, want, prior = {}, log = () => {}, note = () => {}, report = null }: { file: string, objectPath: string, want: Record<string, unknown>, prior?: Rows | undefined, log?: Log | undefined, note?: Log | undefined, report?: Report | null | undefined }): { rows: Rows, changed: boolean, created: boolean, refused?: boolean }
{
    const { readSettings, putFile } = require('./settings.mts') as typeof import('./settings.mts');
    const mine = rowsOf(prior, objectPath);
    let data;
    let existed;
    let fileText;
    try { ({ data, existed, text: fileText } = readSettings(file)); }
    catch (err) { note(`${(err as Error).message} - its ${objectPath} rows are kept as recorded`); return { rows: mine, changed: false, created: false, refused: true }; }
    if (Object.hasOwn(data, objectPath) && !isPlainObject(data[objectPath]))
    {
        note(`${path.basename(file)}: ${objectPath} is not an object - left as it is`);
        return { rows: mine, changed: false, created: false, refused: true };
    }
    const object = isPlainObject(data[objectPath]) ? { ...data[objectPath] } : {};
    const wanted = new Set(Object.keys(want).map(valueHash));
    const rows: Rows = {};
    let changed = false;
    for (const [row, hash] of Object.entries(mine))
    {
        const key = keyByHash(object, rowPartsOf(row).keyHash);
        if (key === undefined || valueRow(object[key]) !== hash) continue;
        if (wanted.has(valueHash(key)))
        {
            // The stack's own key at a new wanted value is rewritten, and its row follows; the file's one summary line counts it.
            if (valueRow(want[key]) !== hash) { object[key] = want[key]; changed = true; }
            rows[row] = valueRow(want[key]);
            continue;
        }
        delete object[key];
        changed = true;
        if (report) report.remove(objectPath, key);
    }
    for (const [key, value] of Object.entries(want))
    {
        if (Object.hasOwn(object, key)) continue;
        object[key] = value;
        rows[keyRow(objectPath, key)] = valueRow(value);
        changed = true;
    }
    if (!changed) return { rows, changed: false, created: false };
    if (Object.keys(object).length) data[objectPath] = object; else delete data[objectPath];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    putFile(file, stringifyLike(data, formatOf(fileText)));
    log(`  ${path.basename(file)}: ${objectPath} - ${Object.keys(rows).length} of the stack's keys`);
    return { rows, changed: true, created: !existed };
}

// The key rows of `prior` that a run which does not sync the keys still keeps: those whose key holds the stack's value in the
// file, or every one where the file cannot be read (the carry of settings.mts `carryMemberRows`, for the rows of this file alone).
export function carriedRows(file: string, prior: Rows | null | undefined): Rows
{
    const { readSettings } = require('./settings.mts') as typeof import('./settings.mts');
    const mine = Object.fromEntries(Object.entries(prior || {}).filter(([row]) => KEY_PATH.test(row)));
    let data;
    try { ({ data } = readSettings(file)); }
    catch { return mine; }
    return Object.fromEntries(Object.entries(mine).filter(([row, hash]) => stateOfRow(data, row, hash) === 'ours'));
}
