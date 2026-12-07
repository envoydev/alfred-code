// scan-evidence --children: which projects the scan reads and how their finds merge. Pure - values in, values out.
import { NONE, ROW_OK, DIRECT_DEPTH, LIST_SEPARATOR, PATH_SEPARATOR, HIT_PRESENT, HIT_IN } from './constants.mts';

type Found = Record<string, Record<string, string>>;
interface ChildFound { rel: string; found: Found }
interface SubtreeRow { rel: string; depth: number; state: string; root: string }

// A hit is '<path> present' or '<name> in <path>'; the child's folder goes in front of the path.
export function prefixHit(hit: string, rel: string): string
{
    if (hit.endsWith(HIT_PRESENT)) return `${rel}${PATH_SEPARATOR}${hit}`;
    const at = hit.lastIndexOf(HIT_IN);
    if (at < 0) return hit;
    const cut = at + HIT_IN.length;
    return `${hit.slice(0, cut)}${rel}${PATH_SEPARATOR}${hit.slice(cut)}`;
}

// The root's own hits first, then each child's in the order given; the first hit per name stays.
export function mergeFound(own: Found, byChild: ChildFound[]): Found
{
    const merged: Found = Object.fromEntries(Object.entries(own).map(([layer, names]) => [layer, { ...names }]));
    for (const { rel, found } of byChild)
    {
        for (const [layer, names] of Object.entries(found))
        {
            const target = merged[layer] || {};
            merged[layer] = target;
            for (const [name, hit] of Object.entries(names))
            {
                if (!(name in target)) target[name] = prefixHit(hit, rel);
            }
        }
    }
    return merged;
}

export const underAny = (relPath: string, rels: string[]): boolean => rels.some((rel) => relPath === rel || relPath.startsWith(`${rel}${PATH_SEPARATOR}`));

export const childList = (value: string): string[] => (value === NONE ? [] : value.split(LIST_SEPARATOR).filter(Boolean));

// Each named child, then every row below it, in row order.
export function withBelow(named: string[], rows: SubtreeRow[]): string[]
{
    const out: string[] = [];
    for (const rel of named)
    {
        for (const found of [rel, ...rows.filter((row) => row.rel.startsWith(`${rel}${PATH_SEPARATOR}`)).map((row) => row.rel)])
        {
            if (!out.includes(found)) out.push(found);
        }
    }
    return out;
}

// What to read for a `--children` value over the `subtree()` rows: the root without any joined project, then each named
// direct child and every project below it as its own root, with the projects below that root left out of it.
export function planChildren(value: string, rows: SubtreeRow[])
{
    const direct = new Set(rows.filter((row) => row.depth === DIRECT_DEPTH && row.state === ROW_OK).map((row) => row.rel));
    const named = childList(value);
    const readable = rows.filter((row) => row.state === ROW_OK);
    const rootOf = new Map(readable.map((row) => [row.rel, row.root]));
    return {
        rootExclude: rows.filter((row) => row.depth >= DIRECT_DEPTH).map((row) => row.rel),
        unknown: named.filter((rel) => !direct.has(rel)),
        reads: withBelow(named.filter((rel) => direct.has(rel)), readable).map((rel) => ({
            rel,
            root: rootOf.get(rel),
            exclude: rows.filter((row) => row.rel.startsWith(`${rel}${PATH_SEPARATOR}`)).map((row) => row.rel.slice(rel.length + 1)),
        })),
    };
}
