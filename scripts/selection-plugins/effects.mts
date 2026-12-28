// The selection file as it lies on disk.
import fs from 'node:fs';
import { parseSelectionText } from './plugins.mts';
import type { Picked } from './types.mts';

/**
 * Reads a selection file's picks.
 * @param file - Path of the selection file; one that cannot be read throws with its name.
 * @returns The picks by kind.
 */
export function readSelection(file: string): Picked
{
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new Error(`selection-plugins: cannot read ${file} - ${err instanceof Error ? err.message : String(err)}`); }
    return parseSelectionText(raw);
}
