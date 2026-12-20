// Pure helpers of the move-aside step: a flag line read into an item, and the free name in a backup folder.
import { ASIDE_LINE, FIRST_TAKEN_NUMBER } from './move-aside-constants.mts';
import type { AsideItem, AsideKind } from './move-aside-types.mts';

/** `<kind> <name>` into its item; null for any other text. */
export function parseAside(line: string): AsideItem | null
{
    const m = ASIDE_LINE.exec(line.trim());
    return m ? { kind: m[1] as AsideKind, name: m[2] as string } : null;
}

/** The first name in the backup folder `taken` does not hold: `<name><ext>`, then `<name>-2<ext>`, `<name>-3<ext>` and on. */
export function backupLeaf(name: string, ext: string, taken: (leaf: string) => boolean): string
{
    let leaf = `${name}${ext}`;
    for (let n = FIRST_TAKEN_NUMBER; taken(leaf); n++) leaf = `${name}-${n}${ext}`;
    return leaf;
}

/** The calendar day of a clock reading, `YYYY-MM-DD`. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);
