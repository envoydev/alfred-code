// Paths as the scripts print and compare them. Pure: strings in, values out.
import path from 'node:path';

/** Writes a path with forward slashes, whatever separator the platform uses. */
export const toPosix = (file: string): string => file.split(path.sep).join('/');

/**
 * Names a file from a folder with forward slashes on every platform. The separator is presentation: `path.relative` answers
 * with the native one, so a reported path would read `src\Api` on Windows and `src/Api` everywhere else.
 * @param root - The folder the name starts from.
 * @param file - The file or folder to name.
 * @returns The relative path, '' for `root` itself.
 */
export const relPosix = (root: string, file: string): string => toPosix(path.relative(root, file));

/**
 * Tells whether a path is a folder itself or lies below it. On Windows a path on another drive has no relative form and
 * `path.relative` answers with the absolute path, so a leading `..` alone does not tell.
 * @param root - The folder.
 * @param file - The path asked about.
 * @param flavour - The platform's path rules; a test hands in the other platform's.
 * @returns True for `root` and for everything below it.
 */
export function isInside(root: string, file: string, flavour: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'> = path): boolean
{
    const rel = flavour.relative(root, file);
    return rel !== '..' && !rel.startsWith(`..${flavour.sep}`) && !flavour.isAbsolute(rel);
}
