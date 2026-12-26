// The chain of linked folders above a project, read from the records. Its hook-side twin is stack/hooks/layout-chain.mts.
import fs from 'node:fs';
import path from 'node:path';
import * as dataRootMod from '../../stack/mcp/data-root.mts';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import * as brand from './brand.mts';
import { CHAIN_DEPTH } from './workspace-constants.mts';
import { relPosix } from '../core/paths.mts';
import { readWorkspace, realOf, realKey } from './workspace-record.mts';
import type { Chain, Env, Member } from './workspace-types.mts';
import { isDirectory } from '../core/disk-reads.mts';

export const isStamped = (dir: string): boolean => fs.existsSync(path.join(dir, '.claude', brand.BRAND.stamp));

// Whether `dir` is a strict ancestor of `folder`, both by their real place.
export function isAbove(dir: string, folder: string): boolean
{
    const rel = path.relative(realKey(dir), realKey(folder));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// The project's ancestors through its `parent` lines, nearest first. A hop counts only to a real strict ancestor that
// holds a stamp and whose own file lists this folder as `child` (the N1 rule): project text alone can never pull an
// unrelated folder - or its secrets - into the chain. The first refused hop ends it with one `!!` note, returned for
// the caller to log (never through the installer's `note`, which counts a failure).
export function chain(projectRoot: string, { maxDepth = CHAIN_DEPTH, ownDataRoot }: { maxDepth?: number, ownDataRoot?: string | null | undefined, env?: Env } = {}): Chain
{
    const start = realOf(projectRoot);
    const members: Member[] = [];
    const notes: string[] = [];
    const seen = new Set([realKey(start)]);
    let current = start;
    let read = readWorkspace(start, { dataRoot: ownDataRoot });
    let ignoredBy: string | null = null;
    while (members.length < maxDepth && read.view.parent)
    {
        const value = read.view.parent;
        const where = read.file ? relPosix(start, read.file) : 'the workspace file';
        const refuse = (why: string) => notes.push(`!! workspace: parent ${value} in ${where} ignored - ${why}`);
        const parent = path.resolve(current, ...value.split('/'));
        const label = relPosix(start, parent) || '.';
        if (!isDirectory(parent)) { refuse(`${label} is missing`); break; }
        if (!isAbove(parent, current)) { refuse(`${label} is not a folder above this one`); break; }
        if (!isStamped(parent)) { refuse(`${label} holds no Alfred install`); break; }
        const parentRead = readWorkspace(parent);
        if (parentRead.state === 'garbage') { refuse(`${relPosix(start, parentRead.file)} is not valid JSON`); break; }
        // W3: layout.workspaceChain's cut - a folder the parent ignores takes nothing from it, unsaid.
        if (workspaceFile.covered(parentRead.view.ignoredChildren, realKey(parent), realKey(current))) { ignoredBy = label; break; }
        if (!parentRead.view.children.some((c) => realKey(path.join(parent, ...c.split('/'))) === realKey(current)))
        {
            refuse(`${label} does not list this folder as a child`);
            break;
        }
        const key = realKey(parent);
        if (seen.has(key)) { refuse(`${label} is already in the chain`); break; }
        seen.add(key);
        const dataRoot = dataRootMod.dataRootOf({ projectDir: parent }).root;
        members.push({ root: realOf(parent), rel: label, dataRoot, view: parentRead.view });
        current = parent;
        read = parentRead;
    }
    return { members, notes, ignoredBy };
}
