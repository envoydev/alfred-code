// The walks below a project: its recorded children, the installed folders under it, and the ones an older release left.
import fs from 'node:fs';
import path from 'node:path';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import type { WorkspaceView } from '../../stack/hooks/workspace-file.mts';
import * as brand from './brand.mts';
import type { Log, Env, SubtreeRow } from './workspace-types.mts';
import { CHAIN_DEPTH, CURRENT_STOP_HOOK, RESCAN_SKIP, WALK_DEPTH } from './workspace-constants.mts';
import { relPosix } from '../core/paths.mts';
import { workspaceOn, readWorkspace, sayGarbage, printLine, realOf, realKey } from './workspace-record.mts';
import { isStamped } from './workspace-chain.mts';
import { ignoredBy, sameRepo } from './workspace-tree.mts';
import { isDirectory } from '../core/disk-reads.mts';

// The folders directly in `dir` a walk goes on into: RESCAN_SKIP left out, no link followed, so no walk can circle. A folder
// that cannot be listed holds none.
export function foldersIn(dir: string): string[]
{
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.isSymbolicLink() && !RESCAN_SKIP.has(d.name)).map((d) => path.join(dir, d.name)); }
    catch { return []; }
}

// The folder directly in `top` that holds its data root: no project sits in it, so a walk passes it over.
export const dataFolderOf = (top: string): string => path.join(top, dataRootMod.dataRootOf({ projectDir: top }).root.split('/')[0] ?? '');

// What a project below is read with: the account alone, since this run's launch values are not its own - but a launch `0`
// freezes its switch, as it would its own run.
export const childEnvOf = (env: Env): Env => ({ CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, ...(env.ALFRED_CODE_WORKSPACE !== undefined ? { ALFRED_CODE_WORKSPACE: env.ALFRED_CODE_WORKSPACE } : {}) });

// The project and every descendant its `child` lines reach, pre-order. A child folder that is missing or holds no
// stamp is `gone`, and nothing below it is read. `env` is accepted and not read.
export function subtree(projectRoot: string, { maxDepth = CHAIN_DEPTH, log = printLine }: { env?: Env | undefined, maxDepth?: number, log?: Log } = {}): SubtreeRow[]
{
    const top = realOf(projectRoot);
    const rows: SubtreeRow[] = [{ root: top, rel: '.', depth: 0, parentRel: null, state: 'ok' }];
    const seen = new Set([realKey(top)]);
    // A garbage record is named, and nothing below it is read.
    const viewAt = (dir: string): WorkspaceView | null => { const r = readWorkspace(dir); if (r.state !== 'garbage') return r.view; sayGarbage(r.file, top, log); return null; };
    const walk = (dir: string, rel: string, depth: number, view: WorkspaceView | null): void =>
    {
        if (depth >= maxDepth || !view) return;
        for (const c of view.children)
        {
            const child = path.join(dir, ...c.split('/'));
            const key = realKey(child);
            if (seen.has(key)) continue;
            seen.add(key);
            const childRel = rel === '.' ? c : `${rel}/${c}`;
            const ok = isDirectory(child) && isStamped(child);
            rows.push({ root: ok ? realOf(child) : child, rel: childRel, depth: depth + 1, parentRel: rel, state: ok ? 'ok' : 'gone' });
            if (ok) walk(child, childRel, depth + 1, viewAt(child));
        }
    };
    walk(top, '.', 0, viewAt(top));
    return rows;
}

// A folder an earlier release installed into: the stop-contract hook beside no current stamp, or a `.claude/*.stamp` that
// is not the current one. Only a read says so - a `.claude` that cannot be listed is no legacy folder.
function legacyInstall(folder: string): boolean
{
    if (!isStamped(folder) && fs.existsSync(path.join(folder, CURRENT_STOP_HOOK))) return true;
    try { return fs.readdirSync(path.join(folder, '.claude')).some((name) => name.endsWith('.stamp') && name !== brand.BRAND.stamp); }
    catch { return false; }
}

// The stamped projects at or below `folder` (3.12, ignore-child's closing lines), relative to `root`: a stamped folder ends
// the walk down its branch; RESCAN_SKIP, no link followed, depth `maxDepth`.
export function stampedUnder(root: string, folder: string, { maxDepth = WALK_DEPTH }: { maxDepth?: number } = {}): string[]
{
    if (isStamped(folder)) return [relPosix(realOf(root), realOf(folder))];
    const found: string[] = [];
    const walk = (dir: string, depth: number): void =>
    {
        for (const child of foldersIn(dir))
        {
            if (isStamped(child)) found.push(relPosix(realOf(root), realOf(child)));
            else if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(folder, 0);
    return found.sort();
}

// Stamped folders under the project with no `parent` in their record, nor a 2.11 `parent none` line still in the old
// file, no role or `above` recorded (an answer already given, a stay and a leave included), and a workspace switch that
// is not 0 - projects installed before their root, joined as children. A stamped folder ends the walk down that branch:
// what is below it is that project's.
// `legacy`, when given, is filled with the folders an earlier release left (`legacyInstall`): they are named, never joined
// or changed, and the walk goes no deeper into them.
export function rescan(projectRoot: string, { maxDepth = WALK_DEPTH, env = process.env, log = printLine, legacy }: { maxDepth?: number, env?: Env, log?: Log, legacy?: string[] } = {}): string[]
{
    const top = realOf(projectRoot);
    const ownData = dataFolderOf(top);
    const found: string[] = [];
    // A project's own switch is read with the account alone, as `refreshBelow` reads a child's; a launch `0` still freezes it.
    const childEnv = childEnvOf(env);
    const switchOn = (child: string): boolean => { try { return workspaceOn({ env: childEnv, projectRoot: child }); } catch { return false; } };
    const walk = (dir: string, depth: number): void =>
    {
        for (const child of foldersIn(dir))
        {
            if (child === ownData) continue;
            if (legacyInstall(child))
            {
                legacy?.push(relPosix(top, child));
                if (!isStamped(child)) continue;
            }
            if (isStamped(child))
            {
                // an install in a plain subfolder of this repository is no project of its own: nestedInstalls names it
                if (sameRepo(child, top)) continue;
                const read = readWorkspace(child);
                // a garbage record is no project to offer: named, and left to be fixed by hand
                if (read.state === 'garbage') sayGarbage(read.file, top, log);
                else if (!read.view.parent && !read.view.parentNone && !read.view.role && !read.view.above && switchOn(child) && !ignoredBy(child, { env })?.ignored) found.push(relPosix(top, child));
                continue;
            }
            if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(top, 0);
    legacy?.sort();
    return found.sort();
}

// The stamped folders below the project that are plain subfolders of its own git repository (rescan's walk, the same
// skips): the install an older release or a copied folder left, which the repository's own install already reaches.
// A stamped folder ends its branch. Sorted rel paths. `env` is accepted and not read.
export function nestedInstalls(projectRoot: string, { maxDepth = WALK_DEPTH }: { maxDepth?: number, env?: Env } = {}): string[]
{
    const top = realOf(projectRoot);
    const ownData = dataFolderOf(top);
    const found: string[] = [];
    const walk = (dir: string, depth: number): void =>
    {
        for (const child of foldersIn(dir))
        {
            if (child === ownData) continue;
            if (isStamped(child))
            {
                if (sameRepo(child, top)) found.push(relPosix(top, child));
                continue;
            }
            if (depth + 1 < maxDepth) walk(child, depth + 1);
        }
    };
    walk(top, 0);
    return found.sort();
}
