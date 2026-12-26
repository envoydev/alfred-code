// The rows of meta/stack-manifest.json as name lists. A row's `active: false` is a real state - shipped but not seeded - never an absence. Pure.
import type { FileRow, NameRows, SkillRow } from './types.mts';

// SKILLS rows -> {active: Map(name -> repo), commented: Map(name -> repo)}.
export function manifestSkillMap(rows?: SkillRow[]): { active: Map<string, string>; commented: Map<string, string> }
{
    const active = new Map<string, string>();
    const commented = new Map<string, string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).set(row.name, row.repo);
    return { active, commented };
}

// AGENTS / RULES / HOOKS rows -> the ordered list of active `file` names (a hook wired on two
// matchers is two rows, one file - callers that want unique files de-dupe with a Set).
export function manifestFileList(rows?: FileRow[]): string[]
{
    return (rows || []).filter((r) => r.active !== false).map((r) => r.file);
}

// PLUGINS / MCPS rows -> {active: Set(name), commented: Set(name)}. `idOf` picks the row's own name
// field: a plugin's `id` is `name@marketplace` (split on `@`), an MCP row's `name` is already bare.
export function manifestFlatSet<Row extends { active?: boolean }>(rows: Row[] | undefined, idOf: (row: Row) => string): NameRows
{
    const active = new Set<string>();
    const commented = new Set<string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).add(idOf(row));
    return { active, commented };
}
