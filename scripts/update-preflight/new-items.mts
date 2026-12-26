// The items a release added or renamed, from the compare's own lines, and their `new:` rows. Pure - the caller says whether an old copy is on disk.
import { COMPARE_LINE_RE, ITEM_FILE, ITEM_PATHS, RENAMED_KINDS } from './constants.mts';
import type { AddedItem, ItemCategory, NewItemRow, OldCopyProbe, Renamed } from './types.mts';

// A rename (`renamed\t<new>\t<- <old>`) keeps its old name as `from`, and whether the old COPY is on disk. A name the
// snapshot's `renamed` map (meta/stack-manifest.json) carries is the same item continuing even when the compare saw only
// an add - git reports a rewritten folder as added plus removed.
export function addedItems(compareLines: readonly string[], renamed: Renamed, hasOldCopy: OldCopyProbe): AddedItem[]
{
    // audit 2026-10-11, session 5e550051: the compare API caps at 300 files (`TRUNCATED`), so the renames past the cap
    // never reached the ask - it named 26 renamed skill copies and the installer pruned 34. The snapshot's `renamed` map
    // is the installer's own source of truth, so every old name whose copy is on disk is a rename row whatever the
    // compare listed; the compare still decides the content delta.
    const fromMap = RENAMED_KINDS.flatMap(([category, kind]) => Object.entries(renamed[kind] || {})
        .filter(([from]) => hasOldCopy(category, from))
        .map(([from, to]) => `renamed\t${ITEM_FILE[category](to)}\t<- ${ITEM_FILE[category](from)}`));
    const oldNameIn = (category: ItemCategory, name: string): string | undefined =>
    {
        const kind = RENAMED_KINDS.find(([of]) => of === category)?.[1];
        return kind === undefined ? undefined : Object.entries(renamed[kind] || {}).find(([, to]) => to === name)?.[0];
    };
    const found: AddedItem[] = [];
    for (const line of [...compareLines, ...fromMap])
    {
        const [, , file, oldFile] = COMPARE_LINE_RE.exec(line) ?? [];
        if (file === undefined) continue;
        for (const [category, re] of ITEM_PATHS)
        {
            const name = re.exec(file)?.[1];
            if (name === undefined || found.some((item) => item.category === category && item.name === name)) continue;
            const old = oldFile === undefined ? undefined : re.exec(oldFile)?.[1];
            const from = old !== undefined && old !== name ? old : oldNameIn(category, name);
            found.push(from ? { category, name, from, oldOnDisk: hasOldCopy(category, from) } : { category, name });
        }
    }
    return found;
}

// One `new:` row. A parent-held offer arrives from the parent either way, so it is marked take: an unattended run's 'Take the
// recommended' keeps it, and only a person's no ignores it here.
export function newItemLine(row: NewItemRow, isHeld: boolean): string
{
    return [
        `new: ${row.category} ${row.name}`, row.verdict, row.entry || '-',
        ...(isHeld ? ['take'] : row.recommend ? [row.recommend] : []),
        ...(row.enables?.length ? [`enables=${row.enables.join(',')}`] : []),
        ...(row.copies?.length ? [`copies=${row.copies.map((copy) => copy.split(' ')[1]).join(',')}`] : []),
        ...(row.from ? [`from=${row.from}`] : []),
        ...(row.oldOnDisk ? ['old-on-disk'] : []),
        ...(row.wasOff ? ['was-off'] : []),
        ...(isHeld ? ['parent-held'] : []),
    ].join('\t');
}
