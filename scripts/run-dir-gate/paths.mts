// Path logic for the form matcher: one canonical spelling per path, and the containment test. Pure string work. A path keeps
// its case; every comparison folds it, since a file system can ignore case and a case variant must name the same place.
import path from 'node:path';
import { SHELL, PATH } from './constants.mts';

const apiOf = (win: boolean) => (win ? path.win32 : path.posix);
export const sepOf = (win: boolean): string => (win ? PATH.sep.win : PATH.sep.posix);
export const fold = (text: unknown): string => String(text).toLowerCase();
export const sameFolded = (first: unknown, second: unknown): boolean => fold(first) === fold(second);

// A normalised path with no trailing separator. In Windows mode `/c/x` reads as `C:\x`.
export function canon(text: unknown, win: boolean): string
{
    let value = String(text);
    if (win)
    {
        const drive = SHELL.msysDrive.exec(value);
        if (drive) value = `${drive[1] as string}:${PATH.sep.win}${drive[2] || ''}`;
    }
    value = apiOf(win).normalize(value);
    if (value.length > 1 && PATH.endsWithSep.test(value) && !PATH.driveRoot.test(value)) value = value.replace(PATH.trailingSeps, '');
    return value;
}

export const isAbsoluteWord = (word: string, win: boolean): boolean => apiOf(win).isAbsolute(word) || (win && SHELL.msysDrive.test(word));

const hasParentSegment = (word: string): boolean => word.split(SHELL.segmentSplit).includes(SHELL.parentSegment);

// The canonical absolute path a word names, resolved against `base`; null for a word with a `..` segment or a home `~`.
export function resolveWord(word: string, base: string, win: boolean): string | null
{
    if (hasParentSegment(word) || word.startsWith(SHELL.home)) return null;
    return canon(isAbsoluteWord(word, win) ? word : apiOf(win).join(base, word), win);
}

export function isUnder(candidate: unknown, root: unknown, win: boolean): boolean
{
    const inside = fold(candidate);
    const outside = fold(root);
    if (inside === outside) return true;
    const sep = sepOf(win);
    return inside.startsWith(outside.endsWith(sep) ? outside : outside + sep);
}

// The folder a `..`-only word reaches from `base`.
export const ancestorOf = (word: string, base: string, win: boolean): string => canon(apiOf(win).join(base, word), win);

export const isStrictlyUnder = (candidate: unknown, root: unknown, win: boolean): boolean => !sameFolded(candidate, root) && isUnder(candidate, root, win);

// The segments of `candidate` below `root`, in the candidate's own case; call it for a candidate known to be under `root`.
export function segmentsBelow(candidate: string, root: string, win: boolean): string[]
{
    const split = (text: string): string[] => text.split(win ? SHELL.segmentSplit : PATH.sep.posix);
    return split(candidate).slice(split(root).length);
}
