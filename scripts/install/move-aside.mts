// A user's own copy of a stack name (D5.2): found as the installer's own skips find it, and moved to a dated backup under the
// data root only on a `--move-aside` yes. Nothing is deleted, and nothing the flag does not name is touched.
import fs from 'node:fs';
import path from 'node:path';
import { copyRender, flatSeatRecords, gitTracks, ownSeatFile, retiredKeep, UNRECORDED_RETIRED } from './alfred-code-copy.mts';
import * as links from './links.mts';
import type { Ctx } from './alfred-code-types.mts';
import { log, note } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { ASIDE_KIND, BACKUP_FOLDER, FLAT_SEAT_SUFFIX, OWN_COPY_KINDS, SAY } from './move-aside-constants.mts';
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

// The retired prune's own test, run from the installer's context: `retiredKeep` reads the layers' field names for the ledger, the source and the skill test.
const layerView = (ctx: InstallerContext): Ctx => ({ ...ctx, ledger: ctx.priorLedger, source: ctx.resolved, skillTest: ctx.skillCheck }) as unknown as Ctx;

/** Each copy under a retired name that the retired prune keeps as the project's own: it exists, git does not track it and no record of the stamp vouches for it. */
function findRetired(ctx: InstallerContext): OwnFind[]
{
    const view = layerView(ctx);
    const { retired } = ctx.manifest;
    const where: [AsideItem['kind'], string[], string[]][] = [
        [ASIDE_KIND.skill, retired.skills, [ctx.skillsDir]],
        [ASIDE_KIND.agent, retired.agents, [ctx.agentsDir]],
        [ASIDE_KIND.rule, retired.rules, [...new Set([ctx.rulesDir, path.join(ctx.claudeDir, 'rules')])]],
        [ASIDE_KIND.hook, retired.hooks, [path.join(ctx.claudeDir, 'hooks')]],
    ];
    const found: OwnFind[] = [];
    for (const [kind, names, dirs] of where)
    {
        for (const dir of dirs)
        {
            // A folder this run cannot judge is not known to be the project's: it counts as no kept copy, so nothing moves.
            try
            {
                const keep = retiredKeep(view, kind, dir);
                for (const name of names)
                {
                    const at = kind === ASIDE_KIND.agent ? links.agentAt(dir, name) : path.join(dir, name);
                    if (lstat(at) !== null && !gitTracks(view, at) && keep(name) === UNRECORDED_RETIRED) found.push({ item: { kind, name }, at });
                }
            }
            catch { /* left alone */ }
        }
    }
    return found;
}

/** The copies under a retired name that a plain run keeps as the project's own, for the close's offer to move them aside. */
export const retiredKept = (ctx: InstallerContext): AsideItem[] =>
    findRetired(ctx).map((f) => f.item).filter((item, i, all) => all.findIndex((o) => o.kind === item.kind && o.name === item.name) === i);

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
 * Moves each `wanted` item (`<kind> <name>`) to `<data root>/backup/<date>/<kind>/<name>` (`-2`, `-3` where taken). It is
 * either an own copy right now that this run installs, or a retired copy the stamp does not record (`retiredKept`, which
 * nothing replaces, so this run need not install it). Anything else is named and left. Returns the items it moved.
 */
export function moveAside(ctx: InstallerContext, wanted: string[]): AsideItem[]
{
    const parsed = wanted.map(parseAside).filter((item): item is AsideItem => item !== null);
    const items = parsed.filter((item, i) => parsed.findIndex((o) => o.kind === item.kind && o.name === item.name) === i);
    if (items.length === 0) return [];
    const own = findOwn(ctx);
    const retired = findRetired(ctx);
    const day = path.join(ctx.projectRoot, ...ctx.dataInfo.root.split('/'), BACKUP_FOLDER, dayOf(new Date()));
    const moved: AsideItem[] = [];
    for (const item of items)
    {
        const same = (f: OwnFind): boolean => f.item.kind === item.kind && f.item.name === item.name;
        const ownHit = own.find(same);
        const hits = ownHit ? [ownHit] : retired.filter(same);
        if (hits.length === 0) { log(ctx, SAY.notOwn(item.kind, item.name)); continue; }
        if (ownHit && !installsThisRun(ctx, item)) { log(ctx, SAY.notInstalled(item.kind, item.name)); continue; }
        const into = path.join(day, item.kind);
        let movedAny = false;
        for (const hit of hits)
        {
            // A file keeps its extension in the backup, so it reads as the file it was; a folder has none.
            const base = path.basename(hit.at);
            const ext = realFile(hit.at) ? path.extname(base) : '';
            const leaf = backupLeaf(base.slice(0, base.length - ext.length), ext, (l) => lstat(path.join(into, l)) !== null);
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
            movedAny = true;
        }
        if (!movedAny) continue;
        ctx.report.unkeep(item.kind, item.name);
        moved.push(item);
    }
    if (moved.length > 0) log(ctx, SAY.backup(asRel(ctx, day)));
    return moved;
}
