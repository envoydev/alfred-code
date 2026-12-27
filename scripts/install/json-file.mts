// The installer's JSON files: the one JSON reader lives beside the hooks, which read the mode file.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from '../../stack/hooks/json-file.mts';
export * from '../../stack/hooks/json-file.mts';

/** A JSON file's value, a byte order mark passed over, or null where it is absent or no JSON. */
export const readParsedOrNull = (file: string): unknown => { try { return parseJson(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** The line for a settings file a removal could not write. */
export const unwrittenLine = (file: string, err: unknown): string =>
    `${path.basename(file)} could not be changed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - the stack's entries stay in it; make it writable and run this again`;

/** Ends a file the stack's removal emptied: the file goes; a link of the user's stays, and the file behind it is left holding `empty`.
 * One that cannot be changed is named, never thrown. Returns whether the stack's entries are out of it. */
export function dropEmptied(file: string, held: string, { log, note, empty = '{}\n' }: { log: (line: string) => void, note: (line: string) => void, empty?: string }): boolean
{
    const name = path.basename(file);
    try
    {
        const link = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;
        if (!link) fs.rmSync(file, { force: true });
        else if (fs.readFileSync(file, 'utf8').trim() !== empty.trim()) fs.writeFileSync(file, empty); // already empty: no write
        log(link ? `  ${name} kept, emptied - it is a link of yours, and it held nothing but ${held}` : `  ${name} removed - it held nothing but ${held}`);
        return true;
    }
    catch (err) { note(unwrittenLine(file, err)); return false; }
}
