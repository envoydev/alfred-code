// One run's report: the items the run's writers added, updated, removed or kept as the user's own. The writers feed one
// collector; `line` renders it. Nothing here reads the disk.
import { EVENT, SESSION_KINDS, NAME_CAP, NAME_JOIN, NAME_OVERFLOW, DENY_KIND, DENY_ITEM, REPORT_PREFIX } from './report-constants.mts';
import type { EventName } from './report-types.mts';

// A seat is named without its `.md`; any other name is as the writer gave it (an exclude glob ends in `.md` and keeps it).
const itemName = (kind: string, name: unknown): string => `${kind} ${kind === 'agent' ? String(name).replace(/\.md$/, '') : name}`;

// One run's collector: the writers' `add`, `update`, `remove`, `keep` and `unkeep`, and the readers a close asks.
export function createReport()
{
    const events = Object.fromEntries(Object.values(EVENT).map((event) => [event, new Set<string>()])) as Record<EventName, Set<string>>;
    const denies = Object.fromEntries(Object.values(EVENT).map((event) => [event, new Set<string>()])) as Record<EventName, Set<string>>;
    const feed = (event: EventName) => (kind: string, name: unknown): void => { (kind === DENY_KIND ? denies : events)[event].add(kind === DENY_KIND ? String(name) : itemName(kind, name)); };
    // An item the run removed, added or re-pointed and then met again is one item that changed: updated, in neither of the
    // other two lists. `before` are the lists whose entry for it is moved.
    const again = (event: EventName, before: EventName[]) => (kind: string, name: unknown): void =>
    {
        const item = itemName(kind, name);
        if (kind !== DENY_KIND && before.some((list) => events[list].delete(item))) events[EVENT.updated].add(item);
        else if (kind !== DENY_KIND && event === EVENT.added && events[EVENT.updated].has(item)) return;
        else feed(event)(kind, name);
    };
    const add = again(EVENT.added, [EVENT.removed]);
    // The deny rows count as one item, listed after the others.
    const names = (event: EventName): string[] => [...events[event], ...(denies[event].size ? [DENY_ITEM(denies[event].size)] : [])];
    const listed = (event: EventName): string =>
    {
        const all = names(event);
        if (!all.length) return '';
        return ` (${[...all.slice(0, NAME_CAP), ...(all.length > NAME_CAP ? [NAME_OVERFLOW] : [])].join(NAME_JOIN)})`;
    };
    return {
        add, update: again(EVENT.updated, [EVENT.removed, EVENT.added]), remove: feed(EVENT.removed), keep: feed(EVENT.kept),
        // An own copy the run moved aside is no longer kept as the user's: the stack's copy took its place.
        unkeep: (kind: string, name: unknown): void => { events[EVENT.kept].delete(itemName(kind, name)); },
        names,
        // True when the run changed at least one item a session loads and every such item is of `kind`.
        changedOnly: (kind: string): boolean =>
        {
            const kinds = [EVENT.added, EVENT.updated, EVENT.removed].flatMap((event) => [...events[event]].map((item) => item.split(' ')[0] ?? '')).filter((k) => SESSION_KINDS.includes(k));
            return kinds.length > 0 && kinds.every((k) => k === kind);
        },
        // True when the run added, updated or removed an item a session loads at its start (a rule or an agent).
        changedSessionItems: (): boolean => [EVENT.added, EVENT.updated, EVENT.removed].some((event) => [...events[event]].some((item) => SESSION_KINDS.includes(item.split(' ')[0] ?? ''))),
        // `rel` is the level's path below the run's top, `.` for the top itself.
        line: (rel: string): string => `${REPORT_PREFIX} ${rel}: added ${names(EVENT.added).length}${listed(EVENT.added)}, updated ${names(EVENT.updated).length}, removed ${names(EVENT.removed).length}${listed(EVENT.removed)}, kept, yours ${names(EVENT.kept).length}${listed(EVENT.kept)}`,
    };
}
