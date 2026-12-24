// A renamed skill keeps its skillOverrides value.
import { isDeepStrictEqual } from 'node:util';
import type { Renamed, Settings, Log } from './settings-types.mts';

// A skill a release RENAMED keeps the user's `skillOverrides` value under its new name - a value
// already set under the new name wins, and the old key goes either way.
// A MERGE (spec 5.2, 2026-10-29): several old skills became the parts of one, so first-wins would let one part's 'off'
// switch off all of them. The value crosses only when every part has a spelling present in `o` and every present
// spelling holds the same value; `olds` are the present spellings, removed either way. Only a spelling with a topic row
// is a part's old name: one with none is an older name of the merged skill itself and keeps the plain re-key.
const mergedNames = (renamed: Renamed | null | undefined): Set<string> => new Set(Object.keys((renamed && renamed.topics) || {}).map((old) => ((renamed && renamed.skills) || {})[old]).filter(Boolean) as string[]);
// The parts an old name had, by topic row - and the merged skill's own list (`umbrellaParts`), which may name more.
const topicParts = (newName: string, renamed: Renamed | null | undefined): Set<string> => new Set(Object.entries((renamed && renamed.topics) || {}).filter(([old]) => ((renamed && renamed.skills) || {})[old] === newName).map(([, part]) => part));
const partsOf = (newName: string, renamed: Renamed | null | undefined): Set<string> => { const listed = renamed && renamed.parts && renamed.parts[newName]; return Array.isArray(listed) ? new Set(listed) : topicParts(newName, renamed); };
// A part no old name had: no set of old values can ever cover it, so nothing carries.
export const noPartSwitch = (newName: string, renamed: Renamed | null | undefined): boolean => { const had = topicParts(newName, renamed); return [...partsOf(newName, renamed)].some((part) => !had.has(part)); };
export function mergedOverride(o: Record<string, unknown>, newName: string, renamed: Renamed | null | undefined): { carry: boolean, value?: unknown, olds: string[] }
{
    const skills = (renamed && renamed.skills) || {};
    const topics = (renamed && renamed.topics) || {};
    const olds = Object.keys(skills).filter((old) => skills[old] === newName && Object.hasOwn(topics, old) && Object.hasOwn(o, old));
    const parts = partsOf(newName, renamed);
    const present = new Set(olds.map((old) => topics[old]));
    const first = olds[0] ?? '';
    const same = olds.every((old) => isDeepStrictEqual(o[old], o[first]));
    const carry = olds.length > 0 && same && [...parts].every((part) => present.has(part));
    return carry ? { carry, value: o[first], olds } : { carry, olds };
}
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export const partsWord = (newName: string, renamed: Renamed | null | undefined): string =>
{
    const n = partsOf(newName, renamed).size;
    return NUMBER_WORDS[n] || String(n);
};
export const quoted = (v: unknown): string | undefined => (typeof v === 'string' ? `'${v}'` : JSON.stringify(v));
// An older plain spelling of `to` that `o` holds - the plain-spelling loop's own condition, so a merge line names the value
// that loop is about to set instead of 'unset' (the 3.5.0 review, M1).
export const plainSpelling = (o: Record<string, unknown>, to: string, renamed: Renamed | null | undefined): string | undefined =>
{
    const skills = (renamed && renamed.skills) || {};
    return Object.keys(skills).find((from) => skills[from] === to && !Object.hasOwn((renamed && renamed.topics) || {}, from) && Object.hasOwn(o, from));
};

// What the project's skills folder says about a name, once the run's prunes are done. `own`: the skill there is the
// project's own, so the stack writes no key for it. `stays`: the skill is still on disk, so its key still switches it.
// `had`: an earlier run installed the new skill, so an old value is not carried to it: a key the person deleted stays deleted.
export type OnDisk = { own: (name: string) => boolean, stays: (name: string) => boolean, had?: (name: string) => boolean };
const NOTHING_ON_DISK: OnDisk = { own: () => false, stays: () => false };

const lateLine = (label: string, from: string, value: unknown, to: string): string =>
    `  ${label}: skillOverrides ${from} (${quoted(value)}) dropped - ${to} was installed by an earlier run, so its key is yours`;

export function rekeyOverrides(data: Settings, renamed: Renamed | null | undefined, log: Log, label: string, onDisk: OnDisk = NOTHING_ON_DISK): boolean
{
    const o = data && data.skillOverrides;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    let changed = false;
    const topics = (renamed && renamed.topics) || {};
    // An old key goes with its skill; one whose skill stays on disk keeps it, or that skill would come back on.
    const drop = (from: string): void => { if (!onDisk.stays(from)) { delete o[from]; changed = true; } };
    const forOwn = (from: string, to: string): void =>
    {
        if (onDisk.stays(from)) return;
        log(`  ${label}: skillOverrides ${from} (${quoted(o[from])}) dropped - ${to} is the project's own skill, so the stack writes no key for it`);
        drop(from);
    };
    for (const to of mergedNames(renamed))
    {
        const m = mergedOverride(o, to, renamed);
        if (!m.olds.length) continue;
        if (onDisk.own(to)) { for (const from of m.olds) forOwn(from, to); continue; }
        const kept = Object.hasOwn(o, to);
        const never = noPartSwitch(to, renamed);
        const late = onDisk.had?.(to) === true;
        if (!kept && m.carry && !late) { o[to] = m.value; changed = true; }
        const spelling = kept ? undefined : plainSpelling(o, to, renamed);
        const takes = spelling && `it takes ${quoted(o[spelling])} from ${spelling}`;
        for (const from of m.olds)
        {
            const stays = onDisk.stays(from);
            const also = stays ? `; ${from} keeps its key, its skill is still here` : '';
            // A kept key that the new one already covers has nothing to say.
            if (stays && kept) continue;
            if (late && !kept && m.carry)
            {
                if (!stays) { log(lateLine(label, from, o[from], to)); drop(from); }
                continue;
            }
            if (never) log(`  !! ${label}: skillOverrides ${from}: ${quoted(o[from])} has no key after the merge - ${to} has no per-part switch; ${kept ? `it stays ${quoted(o[to])}` : takes || 'it stays unset'}${also}`);
            // R129 (burn-down 2026-11-04): a held new key keeps its value - the old one is dropped, never re-keyed
            else if (kept) log(`  ${label}: skillOverrides ${from} (${quoted(o[from])}) dropped - ${to} already holds ${quoted(o[to])}`);
            else if (m.carry) log(stays ? `  ${label}: skillOverrides ${from} (${quoted(o[from])}) set for ${to} too${also}` : `  ${label}: skillOverrides ${from} re-keyed ${to} (the skill was renamed)`);
            else log(`  ${label}: skillOverrides ${from} (${quoted(o[from])}) not carried - ${to} holds ${partsWord(to, renamed)} parts; ${takes || `set ${to} yourself to switch them all`}${also}`);
            drop(from);
        }
    }
    // the merge loop ran first: an older plain spelling of a merged skill carries now, unless a part's value got there
    for (const [from, to] of Object.entries((renamed && renamed.skills) || {}))
    {
        if (Object.hasOwn(topics, from) || !Object.hasOwn(o, from)) continue;
        if (onDisk.own(to)) { forOwn(from, to); continue; }
        const stays = onDisk.stays(from);
        if (Object.hasOwn(o, to))
        {
            if (stays) continue;
            log(`  ${label}: skillOverrides ${from} (${quoted(o[from])}) dropped - ${to} already holds ${quoted(o[to])}`);
        }
        else if (onDisk.had?.(to))
        {
            if (stays) continue;
            log(lateLine(label, from, o[from], to));
        }
        else
        {
            o[to] = o[from];
            changed = true;
            log(stays ? `  ${label}: skillOverrides ${from} (${quoted(o[from])}) set for ${to} too; ${from} keeps its key, its skill is still here` : `  ${label}: skillOverrides ${from} re-keyed ${to} (the skill was renamed)`);
        }
        drop(from);
    }
    return changed;
}

// A `permissions` row that names an old merged skill guards nothing under the new name. It is the person's row: named
// with its new spelling, never changed.
const SKILL_ROW = /^Skill\(([\w-]+:(?!\*))?([a-z0-9-]+)((?::\*| [^)]*)?)\)$/;
export function nameSkillRows(data: Settings, renamed: Renamed | null | undefined, log: Log, label: string, onDisk: OnDisk = NOTHING_ON_DISK): void
{
    const held: unknown = data && data.permissions;
    if (!held || typeof held !== 'object') return;
    for (const key of ['allow', 'ask', 'deny'])
    {
        const rows: unknown = (held as Record<string, unknown>)[key];
        for (const row of Array.isArray(rows) ? rows : [])
        {
            const [, plugin = '', name = '', rest = ''] = (typeof row === 'string' && SKILL_ROW.exec(row)) || [];
            const to = renamed && Object.hasOwn((renamed.topics) || {}, name) ? renamed.skills?.[name] : undefined;
            // A skill that stays on disk is still what its row guards.
            if (!to || onDisk.own(to) || onDisk.stays(name)) continue;
            log(`  !! ${label}: permissions.${key} holds ${String(row)}, a skill this release renamed - the new spelling is Skill(${plugin}${to}${rest}); the row is left as it is`);
        }
    }
}
