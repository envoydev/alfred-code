// The shapes of the usage scope.

/** One row of the installer's walk (`subtree`): a project at or below the start's. */
export interface WalkRow { root: string; rel: string; parentRel: string | null; state: string }
export interface UsageScope
{
    projects: { rel: string; root: string; dirs: string[] }[];
    leftOut: { rel: string; why: string }[];
    notes: string[];
}
