// The rows a name can mean: the five layers of the stack graph, the layer of a typed name and the rows close to one no layer holds. Pure.
import type { Graph } from '../stack-select/types.mts';
import { CLOSE_EDITS, CLOSE_ROWS, INSIDE_LENGTH, LAYER_ORDER } from './constants.mts';
import type { Layer, Placed, Row, Typed } from './types.mts';

/** Each row's name to the layers that hold it, in the walk's order. */
export type Catalog = ReadonlyMap<string, readonly Layer[]>;

export function catalogOf(graph: Graph): Catalog
{
    const names: Record<Layer, string[]> = {
        rules: Object.keys(graph.rules), agents: Object.keys(graph.agents), skills: Object.keys(graph.skills),
        hooks: graph.catalog.hooks ?? [], plugins: graph.catalog.plugins,
    };
    const out = new Map<string, Layer[]>();
    for (const layer of LAYER_ORDER) for (const name of names[layer]) out.set(name, [...(out.get(name) ?? []), layer]);
    return out;
}

export type Place = { placed: Placed; moved: boolean } | { unknown: true } | { layers: readonly Layer[] };

/** The layer of a typed name: its word's, else the one layer that holds it - under a wrong word too, for an add alone: a drop whose
 *  layer word does not hold the name is no row, and is asked about. */
export function place(typed: Typed, catalog: Catalog): Place
{
    const layers = catalog.get(typed.name) ?? [];
    if (layers.length === 0) return { unknown: true };
    const { verb, name } = typed;
    if (typed.layer !== null && layers.includes(typed.layer)) return { placed: { verb, name, layer: typed.layer }, moved: false };
    if (layers.length > 1) return { layers };
    if (verb === 'drop' && typed.layer !== null) return { unknown: true };
    return { placed: { verb, name, layer: layers[0] as Layer }, moved: typed.layer !== null };
}

function edits(a: string, b: string): number
{
    let before: number[] = [];
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++)
    {
        const next = [i];
        for (let j = 1; j <= b.length; j++)
        {
            let far = Math.min((next[j - 1] as number) + 1, (row[j] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
            // Two letters swapped are one edit.
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) far = Math.min(far, (before[j - 2] as number) + 1);
            next.push(far);
        }
        before = row;
        row = next;
    }
    return row[b.length] as number;
}

/** The rows close to a name no layer holds, the closest first; a row of the typed layer word wins a tie. */
export function closest(typed: Typed, catalog: Catalog): Row[]
{
    const limit = Math.min(CLOSE_EDITS, Math.floor(typed.name.length / 2));
    const found: { row: Row; far: number; other: number }[] = [];
    for (const [name, layers] of catalog)
    {
        const inside = typed.name.length >= INSIDE_LENGTH && name.includes(typed.name);
        const far = Math.min(edits(typed.name, name), inside ? limit : Infinity);
        if (far > limit) continue;
        const layer = typed.layer !== null && layers.includes(typed.layer) ? typed.layer : layers[0] as Layer;
        found.push({ row: { layer, name }, far, other: layer === typed.layer ? 0 : 1 });
    }
    return found.sort((a, b) => a.far - b.far || a.other - b.other || a.row.name.localeCompare(b.row.name)).slice(0, CLOSE_ROWS).map((f) => f.row);
}
