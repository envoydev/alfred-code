// The CLAUDE.md files that keep an AGENTS.md from loading (scripts/agents-md-check/). Pure.
import path from 'node:path';
import { AGENTS_FILE, CLAUDE_DIR, KEEP_MARKER, SHADOWING, WHY } from './constants.mts';
import { posixPath } from './claims.mts';
import { importTargets } from './markdown.mts';
import type { ReportedFinding } from './types.mts';

export const isAgentsFile = (target: string): boolean => path.basename(target) === AGENTS_FILE;

// The files that would hide `target`, whether they exist or not. The root file (and .claude/'s) is read only while none of
// the three sits in the project or any folder above it; a part's only while its own folder holds none.
export function shadowingFiles(root: string, target: string): string[]
{
    const isRootFile = target === AGENTS_FILE || target === `${CLAUDE_DIR}/${AGENTS_FILE}`;
    const folders = [isRootFile ? root : path.dirname(path.join(root, target))];
    if (isRootFile) for (let folder = root; path.dirname(folder) !== folder; folder = path.dirname(folder)) folders.push(path.dirname(folder));
    return folders.flatMap((folder) => SHADOWING.map((segments) => path.join(folder, ...segments)));
}

// A CLAUDE.md that imports the AGENTS.md loads it, and one carrying the keep marker is a choice the user made.
export function letsAgentsLoad(text: string, file: string, agents: string): boolean
{
    return KEEP_MARKER.test(text) || importTargets(text).some((target) => path.resolve(path.dirname(file), target) === agents);
}

export function shadowedRow(root: string, target: string, file: string): ReportedFinding
{
    const agentsImport = posixPath(path.relative(path.dirname(file), path.join(root, target)));
    return {
        file: posixPath(path.relative(root, file)), line: 1, kind: 'shadowed', what: target,
        why: `${WHY.shadowed} - import it (\`@${agentsImport}\`) or set Project instructions to claude-md-and-agents-md in /config`,
    };
}
