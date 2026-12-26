// A selection against what is installed, and a child's selection with what it inherits. Pure.
import { effectiveLists, planLines } from '../install/workspace.mts';
import type { PlanOut } from '../install/workspace.mts';
import { HOOK_NONE, LINE_WORDS } from './constants.mts';
import type { Delta, Inventory } from './types.mts';

// F18: a child's preview over what it gets, not only what it picked - the parent plan's lines (less the child's ignores)
// the selection lacks are added, so an inherited seat reads on and an inherited hook wired. A hook line added retires
// the selection's `hook none`.
export function inheritedSelection(selectionText: string, plan: PlanOut, ignores: { category: string; name: string }[]): string
{
    const lines = selectionText.split('\n').map((l) => l.trim()).filter(Boolean);
    const have = new Set(lines);
    const added = effectiveLists({ parentLines: planLines(plan), ignores, own: [] }).filter((l) => !have.has(l));
    const kept = added.some((l) => l.startsWith('hook ')) ? lines.filter((l) => l !== HOOK_NONE) : lines;
    return [...kept, ...added].join('\n');
}

// An ignores file's `<category> <name>` lines; any other line is left out.
export const ignoresOf = (text: string): { category: string; name: string }[] => text.split('\n').map((line) => line.trim().split(/\s+/))
    .flatMap(([category, name, ...rest]) => (category && name && !rest.length ? [{ category, name }] : []));

// The `--delta` answer: one line per change, `add <line>` / `drop <line>`, each passed on as --add / --drop. `none` is the
// walk's no-op verdict: nothing to add or drop. The other two kinds are what the run leaves off, printed either way.
export function deltaLines({ add, drop, keptOff, keepParked }: Delta): string[]
{
    const lines = [...add.map((line) => `add ${line}`), ...drop.map((line) => `drop ${line}`)];
    return [...(lines.length ? lines : ['none']), ...keptOff.map((line) => `kept-off ${line}`), ...keepParked.map((line) => `keep-parked ${line}`)];
}

// configure and validate walk from the read-back inventory to a closed selection; what differs is
// what they APPLY, as the --add / --drop lines `update --installed-only` takes - never a whole
// --selection, which on the plugin route rebuilds the install from what is on disk. Hooks read as
// the installer reads them: no hook line at all means that layer was never answered, `hook none`
// means every hook off.
//
// What the user switched off stays off unless the walk PICKED it (`picked`, the walk's own running
// file in the inventory's shape): a seat denied, an item of a parked retired entry (`left_out`) or a parked
// catalog plugin (`parked_plugins`) that the closure merely re-requires is `keptOff`, never an add.
// And the read-back enables a parked catalog plugin like any other it finds, so every one the walk
// did not pick is `keepParked` - passed as a --drop whenever the installer runs, but no reason on
// its own to run it.
export function delta({ installed = {}, selectionText, picked = null }: { installed?: Inventory | undefined; selectionText: unknown; picked?: Inventory | null | undefined }): Delta
{
    const want = new Set(String(selectionText).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    const hooksAnswered = [...want].some((l) => l.startsWith('hook '));
    const nameOf = (e: string | { name: string }): string => (e && typeof e === 'object' ? e.name : String(e));
    const chose = new Set<string>();
    for (const [layer, cat] of Object.entries(LINE_WORDS))
        for (const e of (picked && picked[layer]) || []) chose.add(`${cat} ${nameOf(e)}`);
    const off = new Set([...(installed.left_out || []), ...(installed.parked_plugins || []).map((n) => `plugin ${n}`)]);
    const add: string[] = [];
    const drop: string[] = [];
    const keptOff: string[] = [];
    for (const [layer, cat] of Object.entries(LINE_WORDS))
    {
        const have = new Set((installed[layer] || []).map(nameOf));
        for (const line of want)
        {
            if (!line.startsWith(`${cat} `) || line === HOOK_NONE || have.has(line.slice(cat.length + 1))) continue;
            (off.has(line) && !chose.has(line) ? keptOff : add).push(line);
        }
        if (layer === 'hooks' && !hooksAnswered) continue;
        for (const name of have) if (!want.has(`${cat} ${name}`)) drop.push(`${cat} ${name}`);
    }
    const keepParked = (installed.parked_plugins || []).map((n) => `plugin ${n}`).filter((l) => !chose.has(l));
    return { add, drop, keptOff, keepParked };
}
