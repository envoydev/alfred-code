// workspace-include: what a root hides from its own sessions that a child below it also loads - the child's copy of a
// skill the root lists, and the native rule file the root keeps for a set-aside child. Pure, like select.mts: the installer
// side (install/child-hide.mts) reads the stamps and the records and hands the values in.

import { ROW_GONE, TOP_RELS, SKILL_KEY_JOIN, SKILL_LINK_PREFIX, REL_JOIN, RULE_CATEGORY } from './constants.mts';

export interface StampLink
{
    path: string;
    kind?: string;
    hash?: string;
}
interface Keeper
{
    name: string;
    rel: string;
}

const unique = <Item,>(list: Item[]): Item[] => [...new Set(list)];
export const joinRel = (base: string, rel: string): string => (TOP_RELS.includes(base) ? rel : `${base}${REL_JOIN}${rel}`);

// The `subtree()` rows of the projects below the top that still hold an install. An ignored project is no row: the record's
// view leaves it out of `children`, so the walk never reaches it.
export const belowRows = <Row extends { rel: string; state: string }>(rows: Row[]): Row[] => rows.filter((row) => !TOP_RELS.includes(row.rel) && row.state !== ROW_GONE);

// The skill names the stack put in one child: each `skills/<name>` its stamp's `links:` line records, and each name its
// `library-skills:` line hashes (the copy route). A folder no record names is the child's own and is never listed here.
export function stackSkillNames(links: StampLink[], libraryNames: string[]): string[]
{
    const linked = links.filter((entry) => entry.path.startsWith(SKILL_LINK_PREFIX)).map((entry) => entry.path.slice(SKILL_LINK_PREFIX.length));
    return unique([...linked, ...libraryNames]).sort();
}

// The keys a root's `skillOverrides` wants: `<rel>:<name>` for each skill a child holds as the stack's that the root lists
// itself. `children` is `[{ rel, skills }]`, `listed` the bare names the root lists.
export function hiddenSkillKeys({ children, listed }: { children: { rel: string; skills: string[] }[]; listed: string[] }): string[]
{
    const mine = new Set(listed);
    return unique(children.flatMap(({ rel, skills }) => skills.filter((name) => mine.has(name)).map((name) => `${rel}${SKILL_KEY_JOIN}${name}`))).sort();
}

// The rule names among kept lines (`rule <name>`), less the rules the root lists itself.
export const keptRuleNames = (lines: string[], listedRules: string[]): string[] => unique(lines.filter((line) => line.startsWith(`${RULE_CATEGORY} `)).map((line) => line.slice(RULE_CATEGORY.length + 1))
    .filter((name) => !listedRules.includes(name))).sort();

// Who keeps each rule: one `{ name, rel }` for each `rule <name>` line of a record's `keptFor`, `rel` the child's path from the top.
export function ruleKeepers(records: { rel: string; view: { keptFor?: Record<string, string[]> } }[]): Keeper[]
{
    return records.flatMap(({ rel, view }) => Object.entries(view.keptFor || {}).flatMap(([child, lines]) => lines
        .filter((line) => line.startsWith(`${RULE_CATEGORY} `)).map((line) => ({ name: line.slice(RULE_CATEGORY.length + 1), rel: joinRel(rel, child) }))));
}

// Which kept rules the root hides: a rule goes only while at least one child keeps it and none of them shares the root's
// settings (`shares(rel)`: a same-repository child reads the root's settings, so the exclude would cut it off). A rule a
// sharing child keeps stays loading, and `stays` names it with that child. A rule no record names is left alone.
export function ruleVerdicts({ rules, keepers, shares }: { rules: string[]; keepers: Keeper[]; shares: (rel: string) => boolean }): { hide: string[]; stays: Keeper[] }
{
    const hide: string[] = [];
    const stays: Keeper[] = [];
    for (const name of rules)
    {
        const keeping = keepers.filter((keeper) => keeper.name === name);
        if (!keeping.length) continue;
        const sharing = keeping.find((keeper) => shares(keeper.rel));
        if (sharing) stays.push({ name, rel: sharing.rel }); else hide.push(name);
    }
    return { hide, stays };
}
