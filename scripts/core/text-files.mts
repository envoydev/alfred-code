// The text of a project's file, read with a size cap.
import fs from 'node:fs';
import { BYTE_ORDER_MARK, MAX_TEXT_BYTES } from './text-files-constants.mts';

/**
 * Reads a file's text without its byte order mark: npm and the .NET tools accept a manifest that opens with one, `JSON.parse` does not.
 * @param file - Path of the file.
 * @returns The text, or null where the file is over the cap or cannot be read.
 */
export function readCapped(file: string): string | null
{
    try
    {
        if (fs.statSync(file).size > MAX_TEXT_BYTES) return null;
        return fs.readFileSync(file, 'utf8').replace(BYTE_ORDER_MARK, '');
    }
    catch { return null; }
}
