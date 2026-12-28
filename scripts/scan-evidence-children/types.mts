// scan-evidence --children: the shapes the child-root scan passes around.

/** The hits per layer: the item's name, and what in the project speaks for it. */
export type Found = Record<string, Record<string, string>>;
/** What one child's own scan found; `rel` is its folder from the parent's root. */
export interface ChildFound { rel: string; found: Found }
/** A row of `subtree()` (scripts/install/workspace.mts): a project joined at or below the root. */
export interface SubtreeRow { rel: string; depth: number; state: string; root: string }
/** One project to read as its own root, with the folders below it that are left out. */
interface ChildRead { rel: string; root: string; exclude: string[] }
/** What a `--children` value asks for: the root's left-out folders, the names no direct child has, and the reads. */
export interface ChildPlan { rootExclude: string[]; unknown: string[]; reads: ChildRead[] }
