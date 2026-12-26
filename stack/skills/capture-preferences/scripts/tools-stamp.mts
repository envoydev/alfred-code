// tools-stamp.mts - the install stamp read as data: its fields, the hashes it keeps of the settings the stack wrote. Nothing here touches the file system.
import crypto from 'node:crypto';

export const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

// A `<key>: <value>` line of the stamp, '' when it has none.
export const stampField = (stamp: string | null, key: string): string => ((new RegExp(`^${key}: *(.*)$`, 'm').exec(stamp || '') || [])[1] || '').trim();

// The hash the stamp's ledger holds for one key the stack wrote in a settings file, or null. A row is `<file>:<key>=<hash>`.
export function managedHash(stamp: string | null, file: string, key: string): string | null
{
    const label = `${file}:${key}=`;
    const row = stampField(stamp, 'managed-settings').split(',').map((s) => s.trim()).find((s) => s.startsWith(label));
    return row === undefined ? null : row.slice(label.length);
}
