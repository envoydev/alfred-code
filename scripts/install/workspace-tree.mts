// The stamped folder above a project, and whether the project may join it or be ignored by it.
import os from 'node:os';
import path from 'node:path';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import * as runtime from './runtime.mts';
import * as stamp from './stamp-command.mts';
import { isAbove, isStamped } from './workspace-chain.mts';
import { relPosix } from '../core/paths.mts';
import { readWorkspace, realOf, realKey } from './workspace-record.mts';
import type { Env, Exec, JoinVerdict, Parent } from './workspace-types.mts';
import { isDirectory } from '../core/disk-reads.mts';

// The nearest stamped folder above the project, as { root, rel } - never the account dir, whose `.claude/` may hold
// a stamp of its own. Walked from the real path, so a link's spelling never picks another tree.
export function findParent(projectRoot: string, { env = process.env }: { env?: Env } = {}): Parent | null
{
    const start = realOf(projectRoot);
    const accounts = new Set([realKey(stamp.accountDir(env)), realKey(path.join(os.homedir(), '.claude'))]);
    for (let dir = path.dirname(start); ; dir = path.dirname(dir))
    {
        if (dir === start) return null;
        if (!accounts.has(realKey(path.join(dir, '.claude'))) && isStamped(dir)) return { root: dir, rel: relPosix(start, dir) };
        if (path.dirname(dir) === dir) return null;
    }
}

// The real top level of the checkout holding `dir`, or null outside one.
function topOf(dir: string, exec: Exec): string | null
{
    try { return realKey(String(exec('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })).trim()); }
    catch { return null; }
}

export function sameRepo(childRoot: string, parentRoot: string, { exec = runtime.execCommand }: { exec?: Exec } = {}): boolean
{
    const child = topOf(childRoot, exec);
    return child !== null && child === topOf(parentRoot, exec);
}

export const isCheckout = (projectRoot: string, { exec = runtime.execCommand }: { exec?: Exec } = {}): boolean => topOf(projectRoot, exec) === realKey(projectRoot);

// W3: the workspace above that ignores this folder - the holders, in order: the folder the record names as `parent` (or,
// with none, as `above` - a released between-tree project's root) when it is a stamped strict ancestor, then the nearest. The first whose record reads and whose ignoredChildren
// covers the folder answers { root, rel, ignored: true }, or { ..., ignored: false, why: 'same-repo' } for a folder of
// its own repository; null when none does. A garbage holder answers nothing; git is asked only once a list covers it.
export function ignoredBy(projectRoot: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): { root: string, rel: string, ignored: boolean, why?: string } | null
{
    const start = realOf(projectRoot);
    const own = readWorkspace(start, { env });
    const word = own.state !== 'ok' ? null : own.view.parent || (own.view.above && own.view.above !== 'none' ? own.view.above : null);
    const named = word ? path.resolve(start, ...word.split('/')) : null;
    const nearest = findParent(start, { env });
    const holders = [...(named && isStamped(named) && isAbove(named, start) ? [named] : []), ...(nearest ? [nearest.root] : [])];
    for (const holder of new Set(holders.map((h) => realOf(h))))
    {
        const read = readWorkspace(holder);
        if (read.state !== 'ok' || !workspaceFile.covered(read.view.ignoredChildren, realKey(holder), realKey(start))) continue;
        const rel = relPosix(start, holder);
        return sameRepo(start, holder, { exec }) ? { root: holder, rel, ignored: false, why: 'same-repo' } : { root: holder, rel, ignored: true };
    }
    return null;
}

// W3 Task 7: why `rel` cannot be marked ignored at `projectRoot` (the root), or null. In order: no project path below the
// root (outside it, `.claude`, the data root); a spelling other than the real path read from the root (another case on a
// folding disk, a link); a folder of the root's repository, or a project that is no checkout under a root that is none
// (both read the root's skills, agents and local settings, so nothing isolates it); a folder another stamped folder holds
// (D20). A path with no folder yet is marked.
export function markRefusal(projectRoot: string, rel: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): string | null
{
    const root = realOf(projectRoot);
    const first = String(rel).split('/')[0];
    const data = dataRootMod.dataRootOf({ projectDir: root }).root.split('/')[0];
    if (!workspaceFile.isChildPath(rel) || first === '.claude' || first === data) return `${rel} is not a project path below this folder`;
    const folder = path.join(root, ...rel.split('/'));
    if (!isDirectory(folder)) return null;
    const real = relPosix(root, realOf(folder));
    if (real !== rel) return `${rel} is ${real} on disk - a mark names the real path`;
    if (sameRepo(folder, root, { exec })) return `${rel} is part of this folder's git repository, not a project of its own - it cannot be isolated: this repository's skills, agents and local settings reach it`;
    if (isStamped(folder) && topOf(folder, exec) === null && topOf(root, exec) === null)
        return `${rel} is no git checkout of its own, and neither is this folder - it cannot be isolated: this folder's skills, agents and local settings reach it`;
    const nearest = findParent(folder, { env });
    const own = readWorkspace(folder, { env });
    const named = own.state === 'ok' && own.view.parent && realKey(path.resolve(folder, ...own.view.parent.split('/'))) === realKey(root);
    if (nearest && realKey(nearest.root) !== realKey(root) && !named)
    {
        const holder = relPosix(root, nearest.root);
        return `${rel} is held by ${holder} - mark it in ${holder}`;
    }
    return null;
}

// Whether this project may join the stamped folder above it: a project inside the parent's own repo is that repo's
// folder, not a child, a folder the workspace ignores takes nothing from it (W3), and a plain folder has no install
// record of its own to keep apart.
export function joinVerdict(projectRoot: string, { env = process.env, exec = runtime.execCommand }: { env?: Env, exec?: Exec } = {}): JoinVerdict
{
    const parent = findParent(projectRoot, { env });
    if (!parent) return { parent: null, ok: false };
    if (sameRepo(projectRoot, parent.root, { exec })) return { parent, ok: false, why: 'same-repo' };
    const by = ignoredBy(projectRoot, { env, exec });
    if (by && by.ignored) return { parent, ok: false, why: 'ignored', by: by.rel };
    if (!isCheckout(projectRoot, { exec })) return { parent, ok: false, why: 'not-a-checkout' };
    return { parent, ok: true };
}
