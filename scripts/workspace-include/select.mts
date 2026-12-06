// workspace-include: which joined children a root includes, which it has set aside and which it has not asked about.
// Pure: values in, values out. The installer requires this file, so it requires nothing but its own constants.

import { STATE, ROW_GONE, FLAG, TOP_RELS, CHILD_DEPTH } from './constants.mts';

export type Fold = (text: string) => string;
type RowKey = string | null | undefined;
export interface ChildView
{
    children: string[];
    includedChildren?: string[];
    includeAsked?: string[];
    keptFor?: Record<string, string[]>;
}
export interface IncludeRecord
{
    children: string[];
    includedChildren: string[];
    includeAsked: string[];
    keptFor?: Record<string, string[]>;
}
export interface ChildState
{
    rel: string;
    state: string;
}
export interface SubtreeRow
{
    rel: string;
    state: string;
    depth?: number;
    parentRel?: RowKey;
}
export interface Answer
{
    include: string[];
    setAside: string[];
}

// A map read as an own key only: a child named `constructor` or `toString` is an ordinary child, never an inherited member.
export const ownValue = <Value,>(map: Record<string, Value> | null | undefined, key: string): Value | undefined => (map && Object.hasOwn(map, key) ? map[key] : undefined);
const unique = <Item,>(list: Item[]): Item[] => [...new Set(list)];
// How a key is compared with a child: the caller passes the platform's rule (`workspace-file.mts low`); the default compares as written.
export const asWritten: Fold = (text) => text;

function stateOf(view: ChildView, rel: string): string
{
    if ((view.includedChildren || []).includes(rel)) return STATE.included;
    return (view.includeAsked || []).includes(rel) ? STATE.setAside : STATE.unasked;
}

export const childStates = (view: ChildView): ChildState[] => view.children.map((rel) => ({ rel, state: stateOf(view, rel) }));
// The states less each child whose `subtree()` row is gone (its folder holds no install), compared with `fold`: nothing is asked about it.
export function liveStates(states: ChildState[], rows: SubtreeRow[], fold: Fold = asWritten): ChildState[]
{
    const gone = new Set(rows.filter((row) => row.state === ROW_GONE && row.depth === CHILD_DEPTH).map((row) => fold(row.rel)));
    return states.filter((child) => !gone.has(fold(child.rel)));
}
export const setAsideRels = (view: ChildView): string[] => childStates(view).filter((child) => child.state === STATE.setAside).map((child) => child.rel);

// The text of the first thing wrong with an answer, or null. `joined` is the root's joined children.
export function answerError(answer: Answer, joined: string[]): string | null
{
    const named = [...answer.include, ...answer.setAside];
    if (!named.length) return `include takes ${FLAG.include}, ${FLAG.setAside} or ${FLAG.keep}`;
    const stranger = named.find((rel) => !joined.includes(rel));
    if (stranger !== undefined) return `'${stranger}' is no joined child`;
    const both = answer.include.find((rel) => answer.setAside.includes(rel));
    if (both !== undefined) return `'${both}' is named by both ${FLAG.include} and ${FLAG.setAside}`;
    const twice = named.find((rel, at) => named.indexOf(rel) !== at);
    return twice === undefined ? null : `'${twice}' is named twice`;
}

// The kept lines of the children that are still joined, a key matched to a child through `low`; an entry is built as an own key.
export const keptForJoined = (keptFor: Record<string, string[]> | undefined, children: string[], low: Fold = asWritten): Record<string, string[]> => Object.fromEntries(Object.entries(keptFor || {}).filter(([rel]) => children.some((child) => low(child) === low(rel))));

// Merges an answer into the record: a child the answer does not name keeps its state.
export function applyAnswer(record: IncludeRecord, answer: Answer, low: Fold = asWritten): void
{
    const included = record.includedChildren.filter((rel) => !answer.setAside.includes(rel));
    for (const rel of answer.include) if (!included.includes(rel)) included.push(rel);
    record.includedChildren = included;
    record.includeAsked = unique([...record.includeAsked, ...answer.setAside, ...answer.include]);
    record.keptFor = keptForJoined(record.keptFor, record.children, low);
}

const relativeTo = (rel: string, parentRel: string): string => (TOP_RELS.includes(parentRel) ? rel : rel.slice(parentRel.length + 1));

// The `subtree()` rows a parent's record sets aside, and every row below one. `viewsByParent` maps a parent row's rel to its view.
export function asideRows(rows: SubtreeRow[], viewsByParent: Record<string, ChildView>): Set<string>
{
    const aside = new Set<string>();
    for (const row of rows)
    {
        if (row.parentRel === null || row.parentRel === undefined) continue;
        const view = ownValue(viewsByParent, row.parentRel);
        const direct = view ? setAsideRels(view).includes(relativeTo(row.rel, row.parentRel)) : false;
        if (direct || aside.has(row.parentRel)) aside.add(row.rel);
    }
    return aside;
}

// The aside rows `plan` and `cascade` run nothing in. A gone row whose parent row is not aside is left out: its line is the
// root's own to remove. A gone row below a set-aside row is skipped with the rest of that subtree.
export const skippedRows = (rows: SubtreeRow[], aside: ReadonlySet<RowKey>): Set<string> => new Set(rows.filter((row) => aside.has(row.rel) && (row.state !== ROW_GONE || aside.has(row.parentRel))).map((row) => row.rel));

// The skipped rows whose parent row is not skipped, in row order: the ones `plan` names, each standing for its subtree.
export const asideHeads = (rows: SubtreeRow[], skipped: ReadonlySet<RowKey>): string[] => rows.filter((row) => skipped.has(row.rel) && !skipped.has(row.parentRel)).map((row) => row.rel);

// `rels` less each one a skipped row names, compared with `fold` (the platform's case rule: a disk path against a record's name).
export const withoutSkipped = (rels: string[], skipped: ReadonlySet<string>, fold: Fold): string[] =>
{
    const folded = new Set([...skipped].map(fold));
    return rels.filter((rel) => !folded.has(fold(rel)));
};

// The verb's lines: one a child, the count, then each project below.
export function lines(states: ChildState[], below: string[], saved = false): string[]
{
    const count = (state: string): number => states.filter((child) => child.state === state).length;
    const counts = `${count(STATE.included)} included, ${count(STATE.setAside)} set aside, ${count(STATE.unasked)} unasked`;
    return [...states.map(({ rel, state }) => `${state}: ${rel}`), `include: ${saved ? 'saved ' : ''}${counts}`, ...below.map((rel) => `below: ${rel}`)];
}

export const csvOf = (text: unknown): string[] => String(text ?? '').split(',').map((word) => word.trim()).filter(Boolean);

// `values` holds each flag the run named: a flag with no value, or --keep beside a list flag, is refused.
export function flagError(values: Record<string, string | undefined>): string | null
{
    const given = Object.keys(values);
    const empty = given.find((flag) => values[flag] === undefined);
    if (empty !== undefined) return `'${empty}' needs a value`;
    if (given.includes(FLAG.keep) && (given.includes(FLAG.include) || given.includes(FLAG.setAside))) return `${FLAG.keep} cannot be combined with ${FLAG.include} or ${FLAG.setAside}`;
    return null;
}
