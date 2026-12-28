// The managed settings files Claude Code reads on this machine (https://code.claude.com/docs/en/managed-settings).
import fs from 'node:fs';
import path from 'node:path';
import { MANAGED_DROP_IN_DIR } from './managed-files-constants.mts';

/**
 * Lists the managed settings files, the one that wins first. Claude Code merges `managedFile` and then each drop-in in
 * name order, hidden files ignored, so the last drop-in outranks the rest.
 * @param managedFile - The machine's managed settings file, there or not.
 * @returns The visible drop-ins beside it, last name first, then `managedFile` itself.
 */
export function managedFiles(managedFile: string): string[]
{
    const dir = path.join(path.dirname(managedFile), MANAGED_DROP_IN_DIR);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); }
    catch { /* no drop-in folder */ }
    return [...names.filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().reverse().map((n) => path.join(dir, n)), managedFile];
}
