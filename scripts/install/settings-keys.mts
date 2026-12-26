// The sync of the stack's keys of one object in a settings file, and the rows a run that does not sync them keeps. What a row
// says of the parsed file is settings-key-rows.mts; the sync of list members (settings-files.mts `syncMembers`) is the twin.
// A key already in the file with no row is the user's and is never claimed; a key whose value the user changed is theirs
// too, kept, and its row leaves.
import fs from 'node:fs';
import path from 'node:path';
import { formatOf, stringifyLike } from './json-file.mts';
import { keyByHash, keyRow, rowPartsOf, rowsOf, stateOfRow, valueRow } from './settings-key-rows.mts';
import { readSettings, putFile } from './settings-files.mts';
import { KEY_PATH } from './settings-keys-constants.mts';
import type { Log, Report, Rows } from './settings-types.mts';
import { valueHash } from './stamp-command.mts';
import { isPlainObject } from '../core/values.mts';

// Brings the stack's keys of one object to `want` (`{ key: value }`): a wanted key the file lacks is added and ledgered, a
// ledgered key still at the stack's value but wanted at another is rewritten (its row follows), a row whose key is no longer
// wanted takes its key out while the value is still the stack's, and a row whose key is gone or changed just leaves. The
// file is written only when something changed. Returns { rows, changed, created, refused }.
export function syncKeys({ file, objectPath, want, prior = {}, log = () => {}, note = () => {}, report = null }: { file: string, objectPath: string, want: Record<string, unknown>, prior?: Rows | undefined, log?: Log | undefined, note?: Log | undefined, report?: Report | null | undefined }): { rows: Rows, changed: boolean, created: boolean, refused?: boolean }
{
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
    const object: Record<string, unknown> = isPlainObject(data[objectPath]) ? { ...data[objectPath] } : {};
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
// file, or every one where the file cannot be read (the carry of settings-files.mts `carryMemberRows`, for the rows of this file alone).
export function carriedRows(file: string, prior: Rows | null | undefined): Rows
{
    const mine = Object.fromEntries(Object.entries(prior || {}).filter(([row]) => KEY_PATH.test(row)));
    let data;
    try { ({ data } = readSettings(file)); }
    catch { return mine; }
    return Object.fromEntries(Object.entries(mine).filter(([row, hash]) => stateOfRow(data, row, hash) === 'ours'));
}
