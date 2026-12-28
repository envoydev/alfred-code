// quality-state-lines.mts - the call's flags, a doc's stamp and the state line it earns, worked out from what git says.
import path from 'node:path';
import type { Options, Stamp, StampReads } from './quality-state-types.mts';
import { FLAG, SHOWN_SHA_CHARS } from './quality-state-constants.mts';

export function optionsOf(argv: string[]): Options
{
    const at = argv.indexOf(FLAG.root);
    return {
        root: at < 0 ? undefined : argv[at + 1] ?? null,
        without: argv.flatMap((arg, i) => { const value = argv[i + 1]; return arg === FLAG.without && value ? [value] : []; }),
    };
}

// A path as git names it from the root, or null where it is the root itself or outside it.
export function insideOf(root: string, target: string): string | null
{
    const rel = path.relative(root, target).split(path.sep).join('/');
    return rel && rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel) ? rel : null;
}

// The stamp's branch, sha and +dirty from its first line under the label, markup around it allowed.
export function stampOf(text: string, label: string): Stamp | null
{
    const line = new RegExp(`^[ \\t>*_\`]*${label}:[ \\t*_\`]*([^\\s@\`*,]+)@([0-9a-f]{4,64})\\b(\\+dirty)?[^\\n]*`, 'm');
    const m = line.exec(text.replace(/\r\n/g, '\n'));
    return m ? { branch: m[1] ?? '', sha: m[2] ?? '', dirty: Boolean(m[3]) || m[0].includes('+dirty') } : null;
}

export function stateLine(part: string, stamp: Stamp, reads: StampReads): string
{
    const at = `${stamp.branch}@${stamp.sha.slice(0, SHOWN_SHA_CHARS)}`;
    const stale = (why: string): string => `${part}: stale ${at} (${why})`;
    if (!reads.hasGit) return stale('no git');
    if (!reads.isAncestor(stamp.sha)) return stale('not on this branch');
    // What cannot be judged is never current: a path that leaves nothing out of the root, or a git read that failed.
    if (!reads.isApartInside) return stale('--without names no folder inside the project');
    const behind = reads.commitsSince(stamp.sha);
    if (behind) return stale(`${behind} commits behind HEAD`);
    const isTreeDirty = reads.isTreeDirty();
    if (behind === null || isTreeDirty === null) return stale('git failed');
    return stamp.dirty || isTreeDirty ? stale('uncommitted changes') : `${part}: current ${at}`;
}
