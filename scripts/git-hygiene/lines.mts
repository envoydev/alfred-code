// The ignore lines: which ones the data root needs, and an own line an earlier version wrote brought to that shape. Pure.
import path from 'node:path';
import { OLD_VARIABLES_FILE, VARIABLES_FILE } from '../../stack/hooks/layout-variables.mts';
import type { Line } from '../core/ignore-file-types.mts';
import { isInside } from '../core/paths.mts';
import { OWN_COMMENT } from './constants.mts';
import type { DocsFacts, OwnShape, Verdict } from './types.mts';

export const trimmedLines = (text: string): Set<string> => new Set(text.split(/\r?\n/).map((line) => line.trim()));

// Whether the data root is offered, once git neither ignores nor tracks it: what its docs are decides.
export function docsVerdict({ root, docsPath, versioning, fromWorkspace, child }: DocsFacts): Verdict
{
    const docs = docsPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const docsInside = path.posix.relative(root, docs) !== '' && isInside(root, docs, path.posix);
    // A value the workspace hands on is no choice of this project: hiding the root would hide `variables.json` and pin the project to it.
    if (fromWorkspace) return { offer: false, why: 'the docs versioning comes from the workspace - the root stays as the install wrote it' };
    if (!docsInside) return { offer: true, why: `the docs root is ${docsPath}, outside it - everything under ${root}/ is machine state` };
    if (versioning === 'local') return { offer: true, why: 'its docs are machine-local (ALFRED_CODE_DOCS_VERSIONING=local) and the rest is machine state' };
    if (child()) return { offer: true, why: 'a local install in a workspace - nothing it writes is meant to reach the repo' };
    return { offer: false, why: `the docs under ${root}/ are committed (ALFRED_CODE_DOCS_VERSIONING=${versioning || 'git'})` };
}

// `shared`: at project and user scope the stack's variables file is committed (workspace roles and variables, D6), and git cannot
// re-include a file under an ignored folder: the root's contents are ignored instead, the file re-included.
// `old`: the root's re-include of the old dotenv name stays beside variables.json's (variables.reincludesOld).
export const rootLines = (line: string, shared: boolean | undefined, old: boolean): string[] => (shared ? [`${line}*`, `!${line}${VARIABLES_FILE}`, ...(old ? [`!${line}${OLD_VARIABLES_FILE}`] : [])] : [line]);

const trimmedAt = (lines: Line[], at: number): string => lines[at]?.text.trim() ?? '';

// How many own re-include lines stand right below a `/<root>/*` line, either name, in either order.
function reincludesBelow(lines: Line[], at: number): number
{
    const line = trimmedAt(lines, at);
    const reincludes = new Set(line.endsWith('*') ? [OLD_VARIABLES_FILE, VARIABLES_FILE].map((name) => `!${line.slice(0, -1)}${name}`) : []);
    let below = 0;
    while (reincludes.has(trimmedAt(lines, at + 1 + below))) below++;
    return below;
}

// Takes every own comment out of `lines` with the `own` line or block right below it; true where one left.
export function dropOwnLines(lines: Line[], own: string): boolean
{
    let changed = false;
    for (let i = lines.length - 1; i > 0; i--)
    {
        if (trimmedAt(lines, i - 1) !== OWN_COMMENT) continue;
        const line = trimmedAt(lines, i);
        const below = reincludesBelow(lines, i);
        const gone = line === own ? 2 : line === `${own}*` && below ? 2 + below : 0;
        if (!gone) continue;
        lines.splice(i - 1, gone);
        changed = true;
        i--;   // the next line to read is the one above the comment
    }
    return changed;
}

// Brings an own `/<root>/` line, pair or block to the shape `rootLines` gives; true where a line changed. A line of the
// user's own, and one beside the block, stays as it is.
export function reshapeOwnLines(lines: Line[], { root, anchor, old, eol }: OwnShape): boolean
{
    const made = (texts: string[]): Line[] => texts.map((text) => ({ text, end: eol }));
    let changed = false;
    for (let i = lines.length - 1; i > 0; i--)
    {
        const line = trimmedAt(lines, i);
        if (trimmedAt(lines, i - 1) !== OWN_COMMENT || !line.startsWith('/')) continue;
        if (line.endsWith(`/${root}/`)) { lines.splice(i, 1, ...made(rootLines(line, true, old))); changed = true; continue; }
        if (line !== `${anchor}${root}/*`) continue;   // this project's block: a sibling's re-includes are its own
        const want = rootLines(line.slice(0, -1), true, old).slice(1);
        const below = reincludesBelow(lines, i);
        if (below === want.length && want.every((text, k) => trimmedAt(lines, i + 1 + k) === text)) continue;
        lines.splice(i + 1, below, ...made(want));
        changed = true;
    }
    return changed;
}
