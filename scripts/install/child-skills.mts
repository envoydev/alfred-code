// What a child below a workspace root holds, read from its stamp and its folder: shared by the root's hide keys
// (child-hide.mts) and its trim keys (children-only-read.mts), so neither requires the other.

import fs from 'node:fs';
import path from 'node:path';
import * as hide from '../workspace-include/hide.mts';
import * as stamp from './stamp-command.mts';
import { toPosix } from '../core/paths.mts';

const exists = (target: string) => { try { fs.lstatSync(target); return true; } catch { return false; } };

// The stack's skills in one child that sit in its own `.claude/skills`: what its stamp's links and library lines name.
export function stackSkillsOf(childRoot: string): string[]
{
    const file = stamp.stampFiles({ projectRoot: childRoot }).read;
    if (!file) return [];
    const named = hide.stackSkillNames(stamp.readLinks(file) as Parameters<typeof hide.stackSkillNames>[0], Object.keys((stamp.readLibrary(file) || {}).skills || {}));
    return named.filter((name) => exists(path.join(childRoot, '.claude', 'skills', name)));
}

// The child's path from the root as the disk spells it (a record may write another case on a disk that folds it). A child
// that is a link to a project outside the root has no path inside it: the record's own spelling stands.
export function relOnDisk(top: string, childRoot: string, recorded: string): string
{
    const rel = path.relative(top, childRoot);
    return !rel || path.isAbsolute(rel) || rel.split(path.sep)[0] === '..' ? toPosix(recorded) : toPosix(rel);
}
