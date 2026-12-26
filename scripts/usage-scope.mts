// THE USAGE SCOPE (workspace W2, D7 to D13): which projects a usage audit reads from where it is invoked, the
// transcript folders that hold their sessions, and what is left out. At a workspace root: the root and every project
// joined below it; in a joined child, a standalone project or with the switch off: that project alone. Built on the
// installer's own walkers (`chain`, `subtree`) and W3's one rule for an ignored project (`ignoredBy`) - no walker here.
//
// This file is the module's public face; its parts live in usage-scope/.
import os from 'node:os';
import path from 'node:path';
import * as layout from '../stack/hooks/layout.mts';
import * as ws from './install/workspace.mts';
import { LEFT } from './usage-scope/constants.mts';
import { dirsOf } from './usage-scope/transcripts.mts';
import type { UsageScope, WalkRow } from './usage-scope/types.mts';
import { nativeRealPath } from './core/disk-reads.mts';
import { toPosix } from './core/paths.mts';

export { sessionsDirOf } from './usage-scope/transcripts.mts';
export type { UsageScope } from './usage-scope/types.mts';

// A walked row whose own record reads and whose chain's first member is not the row above it in the walk.
function namesAnother(row: WalkRow, parentRow: WalkRow | undefined): boolean
{
    if (ws.readWorkspace(row.root).state === 'garbage') return false;
    const first = ws.chain(row.root, { maxDepth: 1 }).members[0];
    if (!first) return true;
    if (!parentRow) throw new Error(`usage scope: the walk names ${row.parentRel} as the parent of ${row.rel} and lists no such row`);
    return ws.realKey(first.root) !== ws.realKey(parentRow.root);
}

// The project a start belongs to. In a repository, layout.projectRootOf's; in none (where it answers the start alone), the
// nearest folder at or above the start holding the install record (3.12 #2) - the climb memberOf makes - stopping
// below the home folder, whose .claude is the account's; with no record, the start.
function projectOf(given: string, env: NodeJS.ProcessEnv): string
{
    const own = layout.projectRootOf(given).project;
    if (layout.gitTopOf(given)) return own;
    const homes = new Set([env.HOME, env.USERPROFILE, os.homedir()].filter((h): h is string => Boolean(h)).map((h) => layout.dirKey(h)));
    for (let at = given; !homes.has(layout.dirKey(at)); at = path.dirname(at))
    {
        if (layout.holdsRecord(at)) return at;
        if (path.dirname(at) === at) break;
    }
    return own;
}

// Whether `p` holds `folder` and its mark there stands (W3's one rule: ignoredBy names that holder, `ignored` true).
function ignoredHere(folder: string, p: WalkRow, env: NodeJS.ProcessEnv): boolean
{
    const by = ws.ignoredBy(folder, { env });
    return Boolean(by && by.ignored && ws.realKey(by.root) === ws.realKey(p.root));
}

// The walked rows a usage audit counts; each row left out goes into `left` with why, a row below a left-out one with it.
function countedRows(rows: WalkRow[], left: Map<string, string>, env: NodeJS.ProcessEnv): WalkRow[]
{
    const byRel = new Map(rows.map((row) => [row.rel, row]));
    const whyLeft = (row: WalkRow, parentRel: string): string | null =>
    {
        if (left.has(parentRel)) return `under ${parentRel}`;
        if (row.state === LEFT.gone) return LEFT.gone;
        if (ws.ignoredBy(row.root, { env })?.ignored) return LEFT.ignored;
        return namesAnother(row, byRel.get(parentRel)) ? LEFT.otherParent : null;
    };
    return rows.filter((row) =>
    {
        const why = row.parentRel === null ? null : whyLeft(row, row.parentRel);
        if (why !== null) left.set(row.rel, why);
        return why === null;
    });
}

// What the walk could not see: an ignored path is out of `children` already (W3), so each project's own list names it
// - only where that project is the entry's holder and the mark stands (a folder of its own repository is no mark).
function addIgnored(projects: WalkRow[], left: Map<string, string>, env: NodeJS.ProcessEnv): void
{
    for (const project of projects)
    {
        const read = ws.readWorkspace(project.root);
        if (read.state === 'garbage') continue;
        for (const entry of read.view.ignoredChildren)
        {
            const rel = project.rel === '.' ? entry : `${project.rel}/${entry}`;
            if (left.has(rel) || projects.some((other) => other.rel === rel)) continue;
            if (ignoredHere(path.join(project.root, ...entry.split('/')), project, env)) left.set(rel, LEFT.ignored);
        }
    }
}

// { projects: [{ rel, root, dirs }], leftOut: [{ rel, why }], notes: [string] } - `rel` from the start project, `.` for
// it, always first. A left-out row is named once and never beside a counted project (D20 through `ignoredBy`).
export function usageScope(start: string, { env = process.env }: { env?: NodeJS.ProcessEnv } = {}): UsageScope
{
    const notes: string[] = [];
    const given = path.resolve(start);
    const top = projectOf(given, env);
    if (layout.pathKey(top) !== layout.pathKey(given))
        notes.push(`scope: started in ${toPosix(path.relative(top, given))} - the sessions read are those started at the project root`);
    const whole = ws.workspaceOn({ env, projectRoot: top }) && ws.chain(top).members.length === 0;
    const rows: WalkRow[] = whole ? ws.subtree(top, { env, log: (line) => notes.push(line) }) : [{ root: nativeRealPath(top), rel: '.', parentRel: null, state: 'ok' }];
    const left = new Map<string, string>();
    const projects = countedRows(rows, left, env);
    if (whole) addIgnored(projects, left, env);
    const configDir = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), '.claude');
    return {
        projects: projects.map((project) => ({
            rel: project.rel, root: project.root,
            dirs: dirsOf(project.root, project.rel === '.' ? [top, project.root] : [project.root], { env, configDir, rel: project.rel, notes }),
        })),
        leftOut: [...left].map(([rel, why]) => ({ rel, why })),
        notes,
    };
}
