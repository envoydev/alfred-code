// The safe way to read and rewrite a `.gitignore` or `info/exclude`: the file is never followed through a link, never decoded
// lossily, and a write never truncates it first. Shared by the Cursor rules' exclude lines and the git-hygiene writers.
// Nothing here throws except `writeAtomically`, which the caller wraps.
import fs from 'node:fs';
import path from 'node:path';
import { ABSENT_CODE, DEFAULT_LABEL, ENCODING, LF, MODE_BITS, TEMP_SUFFIX, WRITE_BITS } from './ignore-file-constants.mts';
import type { Failed, Held, Stats } from './ignore-file-types.mts';
import { mainEol, splitLines } from './ignore-lines.mts';

export const reasonOf = (err: unknown): string => (err instanceof Error && 'code' in err && typeof err.code === 'string' && err.code) || (err instanceof Error ? err.message : String(err));

const isAbsent = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === ABSENT_CODE;

// What the file is, with no link followed: null where it is absent; a Failed for a link, a folder or a file that cannot be looked at.
export function statIgnoreFile(file: string, label: string = DEFAULT_LABEL): Stats | null | Failed
{
    try
    {
        const stats = fs.lstatSync(file);
        if (stats.isSymbolicLink()) return { fail: `${label} is a link, so it is left as it is`, refused: true };
        if (!stats.isFile()) return { fail: `${label} is not a regular file, so it is left as it is`, refused: false };
        return { mode: stats.mode & MODE_BITS, links: stats.nlink };
    }
    catch (err)
    {
        if (isAbsent(err)) return null;
        return { fail: `${label} could not be read: ${reasonOf(err)}`, refused: false };
    }
}

// The file, never followed through a link and never decoded lossily. Absent is empty; anything else that cannot be held
// byte for byte (a link, a folder, an unreadable file, bytes that are not UTF-8) gives its reason.
export function readIgnoreFile(file: string, label: string = DEFAULT_LABEL): Held | Failed
{
    const stats = statIgnoreFile(file, label);
    if (stats === null) return { lines: [], mode: undefined, links: undefined, eol: LF };
    if ('fail' in stats) return stats;
    try
    {
        const bytes = fs.readFileSync(file);
        const text = bytes.toString(ENCODING);
        if (!Buffer.from(text, ENCODING).equals(bytes)) return { fail: `${label} is not UTF-8, so it is left as it is`, refused: true };
        const lines = splitLines(text);
        return { lines, mode: stats.mode, links: stats.links, eol: mainEol(lines) };
    }
    catch (err) { return { fail: `${label} could not be read: ${reasonOf(err)}`, refused: false }; }
}

// A temp file beside the target, then a rename over it: a failed write keeps the old file. The temp file goes on any failure.
export function writeAtomically(file: string, text: string, mode: number | undefined): void
{
    const temp = path.join(path.dirname(file), `.${path.basename(file)}${TEMP_SUFFIX}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try
    {
        if (fs.lstatSync(temp, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(temp);
        fs.writeFileSync(temp, text, { flag: 'wx', ...(mode === undefined ? {} : { mode }) });
        // The write takes the umask; the user's own mode (0664, say) is put back before the rename.
        if (mode !== undefined) fs.chmodSync(temp, mode);
        fs.renameSync(temp, file);
    }
    catch (err)
    {
        try { if (fs.lstatSync(temp, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(temp); } catch { /* the first failure is the one reported */ }
        throw err;
    }
}

// Why a write must not happen: a rename would reach a file the user guarded or share a name's bytes with another name.
// null: the write may go on.
export function writeBlocked(file: string, held: { mode: number | undefined; links: number | undefined }, label: string = DEFAULT_LABEL): string | null
{
    try
    {
        const folder = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
        if (folder !== undefined && !folder.isDirectory()) return `the folder of ${label} is ${folder.isSymbolicLink() ? 'a link' : 'not a folder'}, so it is left as it is`;
    }
    catch (err) { return `the folder of ${label} could not be read: ${reasonOf(err)}`; }
    if (held.mode !== undefined && (held.mode & WRITE_BITS) === 0) return `${label} is read-only, so it is left as it is`;
    if (held.links !== undefined && held.links > 1) return `${label} is a hard link, so it is left as it is`;
    return null;
}
