// One item into the dated backup under the data root, `<data root>/backup/<date>/<kind>/<name>` (`-2`, `-3` where taken):
// the move the `--move-aside` yes makes, and the prune of a renamed name makes for a copy no record holds. Nothing is deleted.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_FOLDER } from './move-aside-constants.mts';
import { backupLeaf, dayOf } from './move-aside-names.mts';
import type { AsideKind } from './move-aside-types.mts';
import { relPosix } from '../core/paths.mts';

/** The project and the data root the backup folder sits under. */
type BackupAt = { projectRoot: string; dataInfo: { root: string } };

/** A path as the project reads it, with forward slashes. */
export const asRel = (ctx: Pick<BackupAt, 'projectRoot'>, at: string): string => relPosix(ctx.projectRoot, at);

/** Today's backup folder. */
export const backupDay = (ctx: BackupAt): string => path.join(ctx.projectRoot, ...ctx.dataInfo.root.split('/'), BACKUP_FOLDER, dayOf(new Date()));

/** A move across file systems that wrote the backup and could not remove the source. */
export class LeftBehind extends Error
{
    readonly to: string;
    constructor(to: string, why: string)
    {
        super(`it was copied to ${to}, but the live copy could not be removed (${why})`);
        this.to = to;
    }
}

// A rename; across file systems (EXDEV) a copy, then the removal of the source - the bytes are in the backup before the source goes.
function relocate(from: string, to: string, said: string): void
{
    try { fs.renameSync(from, to); }
    catch (err)
    {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        fs.cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
        try { fs.rmSync(from, { recursive: true }); }
        catch (left) { throw new LeftBehind(said, (left as NodeJS.ErrnoException).code || (left as Error).message); }
    }
}

/**
 * Moves the item at `at` into today's backup folder.
 * @returns Where it went, as the project reads it.
 * @throws The file system's error where the item cannot be moved; it then stays where it was. LeftBehind where the backup holds
 * it and the source could not be removed.
 */
export function toBackup(ctx: BackupAt, kind: AsideKind, at: string): string
{
    const into = path.join(backupDay(ctx), kind);
    // A file keeps its extension in the backup, so it reads as the file it was; a folder has none.
    const base = path.basename(at);
    const ext = fs.lstatSync(at).isFile() ? path.extname(base) : '';
    const leaf = backupLeaf(base.slice(0, base.length - ext.length), ext, (l) => fs.lstatSync(path.join(into, l), { throwIfNoEntry: false }) !== undefined);
    fs.mkdirSync(into, { recursive: true });
    const to = path.join(into, leaf);
    relocate(at, to, asRel(ctx, to));
    return asRel(ctx, to);
}
