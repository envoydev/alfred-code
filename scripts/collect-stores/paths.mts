// Where a path lies: under a root as given, or by its real spelling on the disk.
import path from 'node:path';
import type { RealpathFs } from './types.mts';
import { isInside, relPosix } from '../core/paths.mts';

/** `file`'s path under `root`, '/'-separated, judged on the paths as given; null when it is `root` itself or lies outside. */
export function relUnder(root: string, file: string): string | null
{
    const rel = relPosix(root, file);
    return rel !== '' && isInside(root, file) ? rel : null;
}

const realpath = (fsx: RealpathFs, file: string): string => (fsx.realpathSync.native || fsx.realpathSync)(file);
export function realOrSelf(fsx: RealpathFs, file: string): string
{
    try { return realpath(fsx, file); }
    catch { return path.resolve(file); }
}
/** True when `file`'s real path is `root`'s or lies in it: a parent folder that is a link out of the root resolves outside it. */
export function realInside(fsx: RealpathFs, file: string, root: string): boolean
{
    try { return isInside(realpath(fsx, root), realpath(fsx, file)); }
    catch { return false; }
}
/** A path's real spelling when part of it does not exist yet: the nearest existing ancestor's real path plus the rest. */
export function realOf(fsx: RealpathFs, file: string): string
{
    let head = path.resolve(file);
    const rest: string[] = [];
    for (;;)
    {
        try { return path.join(realpath(fsx, head), ...rest.reverse()); }
        catch
        {
            const up = path.dirname(head);
            if (up === head) return path.resolve(file);
            rest.push(path.basename(head));
            head = up;
        }
    }
}
