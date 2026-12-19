// A user's own copy of a stack name (D5.2): found as the installer's own skips find it, and moved to a dated backup under the
// data root only on a `--move-aside` yes. Nothing is deleted, and nothing the flag does not name is touched.
import fs from 'node:fs';
import path from 'node:path';
import { copyRender, flatSeatRecords, ownSeatFile } from './alfred-code-copy.mts';
import { log, note } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { BACKUP_FOLDER, FLAT_SEAT_SUFFIX, OWN_COPY_KINDS, SAY } from './move-aside-constants.mts';
import { backupLeaf, dayOf, parseAside } from './move-aside-names.mts';
import type { AsideItem, OwnFind } from './move-aside-types.mts';
import { hashItem } from './library.mts';
import { recordOf } from './records.mts';

const lstat = (p: string): fs.Stats | null => fs.lstatSync(p, { throwIfNoEntry: false }) ?? null;
const realFolder = (p: string): boolean => { const st = lstat(p); return st !== null && st.isDirectory() && !st.isSymbolicLink(); };
const realFile = (p: string): boolean => { const st = lstat(p); return st !== null && st.isFile() && !st.isSymbolicLink(); };
const claudeItem = (ctx: InstallerContext, folder: 'skills' | 'agents', leaf: string): string => path.join(ctx.projectRoot, '.claude', folder, leaf);
const asRel = (ctx: InstallerContext, at: string): string => path.relative(ctx.projectRoot, at).split(path.sep).join('/');

// The store holds the stack's item, or the stamp records the name and the run's own step still moves its copy in: the real
// folder in `.claude` is then the stack's or a user's replacement of its link. Only the second is a user's own.
const copyRow = (ctx: InstallerContext, folder: 'skills' | 'agents', name: string): boolean => ctx.recorded.some((e) => e.path === `${folder}/${name}` && e.kind === 'copy');
const waitsForStore = (ctx: InstallerContext, kind: 'skill' | 'agent', folder: 'skills' | 'agents', name: string): boolean =>
    recordOf(ctx.records, kind, name) !== null && lstat(path.join(ctx.homes[folder].dir, name)) === null;

/** The user's skill folder under a catalog name, as the three skips see it: the copy route's foreign test, the library store's unrecorded copy (the same test) and the link step's real path. */
function ownSkillAt(ctx: InstallerContext, name: string): string | null
{
    const at = claudeItem(ctx, 'skills', name);
    if (!realFolder(at)) return null;
    if (ctx.homes.skills.store) return copyRow(ctx, 'skills', name) || waitsForStore(ctx, 'skill', 'skills', name) ? null : at;
    return ctx.skillCheck.foreign(name) ? at : null;
}

/** The user's seat under a catalog name: a folder, or a flat `<name>.md` beside no folder. */
function ownSeatAt(ctx: InstallerContext, name: string, flat: ReturnType<typeof flatSeatRecords>): string | null
{
    const folder = claudeItem(ctx, 'agents', name);
    if (realFolder(folder))
    {
        if (ctx.homes.agents.store) return copyRow(ctx, 'agents', name) || waitsForStore(ctx, 'agent', 'agents', name) ? null : folder;
        return ownSeatFile({ records: ctx.records, agentsDir: ctx.agentsDir, sourceDir: ctx.resolved.dir, render: copyRender(ctx, 'agent') }, `${name}.md`) ? folder : null;
    }
    const file = claudeItem(ctx, 'agents', `${name}${FLAT_SEAT_SUFFIX}`);
    if (lstat(folder) !== null || !realFile(file)) return null;
    const hash = hashItem(file);
    if ((flat.hashes[name] ?? []).includes(hash ?? '')) return null;
    return Object.hasOwn(flat.hashes, name) || !flat.isStackText(name, file) ? file : null;
}

const namesOf = (ctx: InstallerContext): { skills: string[]; agents: string[] } => ({
    skills: ctx.manifest.skills.map((e) => e.split('|').pop() ?? '').filter(Boolean),
    agents: ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')),
});

function findOwn(ctx: InstallerContext): OwnFind[]
{
    const found: OwnFind[] = [];
    const names = namesOf(ctx);
    const flat = ctx.flatSeats ?? flatSeatRecords({ stampFile: ctx.stampFile, priorLedger: ctx.priorLedger, sourceDir: ctx.resolved.dir });
    for (const kind of OWN_COPY_KINDS)
    {
        for (const name of kind === 'skill' ? names.skills : names.agents)
        {
            // A folder this run cannot read is not known to be the user's: it counts as no own copy, so nothing moves.
            let at: string | null = null;
            try { at = kind === 'skill' ? ownSkillAt(ctx, name) : ownSeatAt(ctx, name, flat); } catch { at = null; }
            if (at !== null) found.push({ item: { kind, name }, at });
        }
    }
    return found;
}

/** The user's own copies of a catalog skill or seat that the installer keeps as they are: each one a plain run skips. */
export const ownCopies = (ctx: InstallerContext): AsideItem[] => findOwn(ctx).map((f) => f.item);

// A run takes over only what it installs: a flag for a name nothing picked would move the user's copy and put nothing in its place.
const installsThisRun = (ctx: InstallerContext, { kind, name }: AsideItem): boolean =>
    (kind === 'skill' ? ctx.lists.skills.map((e) => e.split('|').pop()) : ctx.lists.agents.map((f) => f.replace(/\.md$/, ''))).includes(name);

// A rename; across file systems (EXDEV) a copy, then the removal of the source - the bytes are in the backup before the source goes.
function relocate(from: string, to: string): void
{
    try { fs.renameSync(from, to); }
    catch (err)
    {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        fs.cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
        fs.rmSync(from, { recursive: true });
    }
}

/**
 * Moves each `wanted` item (`<kind> <name>`) that is an own copy right now, and that this run installs, to
 * `<data root>/backup/<date>/<kind>/<name>` (`-2`, `-3` where taken). Anything else is named and left.
 * Returns the items it moved.
 */
export function moveAside(ctx: InstallerContext, wanted: string[]): AsideItem[]
{
    const parsed = wanted.map(parseAside).filter((item): item is AsideItem => item !== null);
    const items = parsed.filter((item, i) => parsed.findIndex((o) => o.kind === item.kind && o.name === item.name) === i);
    if (items.length === 0) return [];
    const own = findOwn(ctx);
    const day = path.join(ctx.projectRoot, ...ctx.dataInfo.root.split('/'), BACKUP_FOLDER, dayOf(new Date()));
    const moved: AsideItem[] = [];
    for (const item of items)
    {
        const hit = own.find((f) => f.item.kind === item.kind && f.item.name === item.name);
        if (!hit) { log(ctx, SAY.notOwn(item.kind, item.name)); continue; }
        if (!installsThisRun(ctx, item)) { log(ctx, SAY.notInstalled(item.kind, item.name)); continue; }
        const into = path.join(day, item.kind);
        const leaf = backupLeaf(item.name, realFile(hit.at) ? FLAT_SEAT_SUFFIX : '', (l) => lstat(path.join(into, l)) !== null);
        try
        {
            fs.mkdirSync(into, { recursive: true });
            relocate(hit.at, path.join(into, leaf));
        }
        catch (err)
        {
            note(ctx, SAY.failed(item.kind, item.name, (err as NodeJS.ErrnoException).code || (err as Error).message));
            continue;
        }
        log(ctx, SAY.moved(item.kind, item.name, asRel(ctx, path.join(into, leaf))));
        ctx.report.unkeep(item.kind, item.name);
        moved.push(item);
    }
    if (moved.length > 0) log(ctx, SAY.backup(asRel(ctx, day)));
    return moved;
}
