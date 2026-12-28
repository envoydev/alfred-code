// The verdict on each item a release added. Pure.
import { hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import { computeClosure } from '../stack-select-command.mts';
import type { Graph } from '../stack-select-command.mts';
import { HOOKS_HOME } from './constants.mts';
import { homeOf } from './items.mts';
import type { Added, Copied, ItemKind, Kind, Place, ProjectFacts, ReleaseFacts, Row } from './types.mts';
import { HOOKS_OFF_KEY } from '../../stack/hooks/layout-variables-constants.mts';

const isHookOff = (hook: string, hooksOff: unknown): boolean => hookDisabled(hook, { [HOOKS_OFF_KEY]: String(hooksOff || '') });

// What taking ONE item would add beyond itself - the item's closure (a rule pulls the skills and
// seats it attaches) split into the entries it would enable that are not enabled now, and the
// library items it would copy that the project has not copied yet. An offer is cheap only when
// both are empty.
function costOfTaking({ category, name, place, graph, enabled, copied }: { category: Kind; name: string; place: Place; graph: Graph | null; enabled: Set<string> | null; copied: Copied | null }): { enables: string[]; copies: string[] }
{
    if (!graph) return { enables: [], copies: [] };
    const closure = computeClosure(graph, { [`${category}s`]: [name] });
    const items: [ItemKind, string][] = [...closure.skills.map((s): [ItemKind, string] => ['skills', s]), ...closure.agents.map((a): [ItemKind, string] => ['agents', a])];
    const homes = new Set(items.map(([kind, n]) => homeOf(place, kind, n)).filter(Boolean)) as Set<string>;
    const have = { skills: new Set((copied && copied.skills) || []), agents: new Set((copied && copied.agents) || []) };
    const copies = items
        .filter(([kind, n]) => !homeOf(place, kind, n) && !have[kind].has(n) && !(`${category}s` === kind && n === name))
        .map(([kind, n]) => `${kind === 'skills' ? 'skill' : 'agent'} ${n}`)
        .sort();
    return { enables: [...homes].filter((h) => !enabled || !enabled.has(h)).sort(), copies };
}

// The verdict a name gets before its old name and its cost are looked at, and the entry that carries it.
function firstVerdict({ category, name }: Added, always: { rules: string[]; skills: string[]; agents: string[] }, place: Place, project: ProjectFacts): { verdict: string; entry: string | null }
{
    const { enabled, parked, denied, hooksOff, noneBefore, routes, hasHooks } = project;
    if (category === 'rule') return { verdict: always.rules.includes(name) ? 'arrives' : 'offer', entry: null };
    // A locked skill is copied into every install (install/selection.mts adoptAlways), whatever the route.
    if (category === 'skill' && always.skills.includes(name)) return { verdict: 'arrives', entry: null };
    if (category === 'hook')
    {
        if (routes.hooks) return { verdict: isHookOff(name, hooksOff) || noneBefore ? 'off' : 'arrives', entry: HOOKS_HOME };
        return { verdict: hasHooks && !noneBefore ? 'arrives' : 'offer', entry: null };
    }
    const entry = routes.skills ? homeOf(place, `${category}s`, name) : null;
    const isDenied = category === 'agent' && denied.has(name);
    // A seat is a library copy, carried by no entry, so a new one is always offered (absence on disk is its off-state,
    // and an update adopts none) - except where a deny row an older install left still names it: the update drops
    // that row and the seat stays off.
    if (!entry) return { verdict: isDenied ? 'off' : 'offer', entry };
    const adopted = category !== 'agent' || always.agents.includes(name);
    if (enabled === null) return { verdict: adopted ? 'unknown' : 'offer', entry };
    if (parked.has(entry) || isDenied) return { verdict: 'off', entry };
    return { verdict: enabled.has(entry) && adopted ? 'arrives' : 'offer', entry };
}

// Puts what the old name says on a renamed item's row; false where the user declined it under that name.
function carryOldName(row: Row, from: string, oldOnDisk: boolean, { denied, hooksOff, picked }: ProjectFacts): boolean
{
    const { category } = row;
    if (row.verdict === 'offer' && !oldOnDisk && picked && picked[category] && !picked[category].has(from)) return false;
    row.from = from;
    // The old copy is pruned whatever the new name's verdict - an arriving rename leaves it too.
    if (oldOnDisk) row.oldOnDisk = true;
    // A seat has no copy on disk to go by (it rides the core): the stamp's pick of the old name is
    // what says the install carries it.
    if (row.verdict === 'offer' && (oldOnDisk || (category === 'agent' && picked?.agent?.has(from)))) row.verdict = 'renamed';
    const deniedBefore = category === 'agent' && denied.has(from);
    if (deniedBefore || (category === 'hook' && isHookOff(from, hooksOff))) row.wasOff = true;
    // A seat denied under its old name by a row an older install left stays off under the new one.
    if (deniedBefore && row.verdict === 'offer') row.verdict = 'off';
    return true;
}

// THE NEW-ITEM VERDICT, one row per item a release added:
//   arrives  - this refresh brings it, on (a hook on the plugin route always does: the installer
//              enables the core that carries it whatever the listing says, so only HOOKS_OFF can say no);
//   renamed  - a copied item under a new name whose OLD copy is on disk: the update carries it;
//   offer    - only the user's yes brings it; `recommend` is `take` only for a rule whose closure
//              enables no entry and copies no library item the project lacks (`copied`, the
//              project's own copies), and `enables` / `copies` name what a yes would add;
//   off      - the user's own off-state names it: a denied seat, a hook in HOOKS_OFF, every hook
//              switched off before (`noneBefore` - the walk's None), a parked entry;
//   unknown  - the plugin listing could not be read (`plugins` null); never offered on a guess.
// A renamed item carries `from`, and `wasOff` when the OLD name was switched off - the installer
// matches the off-state by name, so the new name comes on and the report must say so. M8: an offer
// whose OLD name is neither on disk nor in `picked` (the stamp's picks by kind, null when it records
// none) was declined under that name, so it is left out - never offered as new.
export function classifyItems(added: Added[], { place, graph, always, ships }: ReleaseFacts, project: ProjectFacts): Row[]
{
    // A skill a server brings arrives with that server (the graph's `mcps` block) - offered alone, it is
    // a skill with nothing to drive.
    const brought = new Set(Object.values(graph?.mcps || {}).flatMap((n) => n.skills || []));
    // The always CLOSURE arrives on its own: the locked rules and skills are adopted, the always seats
    // too unless denied, and the installer's closure pulls in what those require.
    const closed = graph?.catalog ? computeClosure(graph, always) : { skills: always.skills || [], agents: always.agents || [] };
    const alwaysClosed = { rules: always.rules || [], skills: closed.skills, agents: closed.agents };
    const rows: Row[] = [];
    for (const item of added)
    {
        const { category, name, from, oldOnDisk } = item;
        if (!ships[category]?.has(name) || (category === 'skill' && brought.has(name))) continue;
        const row: Row = { category, name, ...firstVerdict(item, alwaysClosed, place, project) };
        if (from && !carryOldName(row, from, Boolean(oldOnDisk), project)) continue;
        if (row.verdict === 'offer')
        {
            const cost = costOfTaking({ category, name, place, graph, enabled: project.enabled, copied: project.copied });
            Object.assign(row, cost);
            row.recommend = category === 'rule' && !cost.enables.length && !cost.copies.length ? 'take' : 'leave';
        }
        rows.push(row);
    }
    return rows;
}
