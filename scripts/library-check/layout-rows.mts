// The layout rows as decisions on gathered facts: values in, rows out. effects.mts gathers the facts from the project.
import { ROW, NOTE_ROWS, KIND, FILE, WHY, rulePath, linkPath, settingsPath } from './constants.mts';
import type { DenyFact, ExcludeFacts, LayoutFacts, LayoutRow, LinkFacts, RuleFacts } from './types.mts';

const row = (name: string, path: string, why: string): LayoutRow => ({ row: name, path, why, note: NOTE_ROWS.has(name) });

// facts.rules: null where the rules are not judged (a fallback `.claude/rules` store), else
//   { picked: names this level writes natively, hasText: those with text in a store, onDisk: { name: 'marked' | 'unmarked' }, exempt }.
function ruleRows(rules: RuleFacts | null): LayoutRow[]
{
    if (!rules) return [];
    const picked = new Set(rules.picked);
    const hasText = new Set(rules.hasText);
    const exempt = new Set(rules.exempt);
    const rows: LayoutRow[] = [];
    for (const name of rules.picked)
    {
        const state = rules.onDisk[name];
        if (!state && hasText.has(name)) rows.push(row(ROW.nativeMissing, rulePath(name), WHY.nativeMissing));
        else if (state === 'unmarked' && !exempt.has(name)) rows.push(row(ROW.nativeUnmarked, rulePath(name), WHY.nativeUnmarked));
    }
    for (const [name, state] of Object.entries(rules.onDisk))
        if (state === 'marked' && !picked.has(name)) rows.push(row(ROW.nativeUnpicked, rulePath(name), rules.claudeServed === false ? WHY.nativeUnserved : WHY.nativeUnpicked));
    return rows;
}

// links: { expected: names that need a link or copy, picked: names this level picks, onDisk: { name: { link, live, intoStore, listed } } }.
function linkRows(kind: string, links: LinkFacts | null): LayoutRow[]
{
    if (!links) return [];
    const picked = new Set(links.picked);
    const rows: LayoutRow[] = [];
    for (const name of links.expected)
        if (!links.onDisk[name]) rows.push(row(ROW.linkMissing, linkPath(kind, name), WHY.linkMissing));
    for (const [name, entry] of Object.entries(links.onDisk))
    {
        if (!entry.link || (!entry.intoStore && !entry.listed)) continue;
        if (!entry.live) rows.push(row(ROW.linkDangling, linkPath(kind, name), WHY.linkDangling));
        else if (entry.intoStore && !picked.has(name))
            rows.push(entry.listed ? row(ROW.linkUnpicked, linkPath(kind, name), WHY.linkUnpicked) : row(ROW.linkYours, linkPath(kind, name), WHY.linkYours));
    }
    return rows;
}

const denyRows = (denies: DenyFact[]): LayoutRow[] => denies.map(({ file, seat }) => row(ROW.seatDenyLeft, settingsPath(file), WHY.seatDenyLeft(seat, file)));
const excludeRows = (excludes: ExcludeFacts | null): LayoutRow[] => (excludes && (excludes.missing || excludes.stale)
    ? [row(ROW.excludeDrift, settingsPath(FILE.local), WHY.excludeDrift(excludes.missing, excludes.stale))] : []);
const sharedRows = (root: string | null): LayoutRow[] => (root ? [row(ROW.agentsSharedRepo, `.claude/${KIND.agents}`, WHY.agentsSharedRepo(root))] : []);

export function layoutRows(facts: LayoutFacts): LayoutRow[]
{
    return [...ruleRows(facts.rules), ...linkRows(KIND.skills, facts.links.skills), ...linkRows(KIND.agents, facts.links.agents),
        ...denyRows(facts.denies), ...excludeRows(facts.excludes), ...sharedRows(facts.sharedRepo)];
}
