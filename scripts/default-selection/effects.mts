import fs from 'node:fs';
import path from 'node:path';
import { walk } from '../scan-evidence-command.mts';
import { enabledKeysFor } from '../recs-conditions/effects.mts';
import { defaultSelection } from './apply.mts';
import { detectStacks } from './detect.mts';
import { CSPROJ_SUFFIX, GRAPH_FILE, PACKAGE_JSON, RECS_FILE, TEXT_MANIFESTS } from './constants.mts';
import type { Graph } from '../stack-select-command.mts';
import type { DefaultSelection, ProjectFacts, Recs, TextFile } from './types.mts';

const posix = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

function readText(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}

function textOf(root: string, files: readonly string[], wanted: (file: string) => boolean): TextFile[]
{
    const out: TextFile[] = [];
    for (const file of files.filter(wanted))
    {
        const text = readText(file);
        if (text !== null) out.push({ rel: posix(root, file), text });
    }
    return out;
}

// What the detection reads of a project: its tracked-and-untracked files (the scan's own walk, which skips the tool and
// build folders) and the text of the project files whose content decides a stack. An unreadable file is left out.
export function readFacts(root: string): ProjectFacts
{
    let files: string[] = [];
    try { files = walk(root); }
    catch { files = []; }
    return {
        files: files.map((file) => posix(root, file)),
        csprojs: textOf(root, files, (file) => file.endsWith(CSPROJ_SUFFIX)),
        manifests: textOf(root, files, (file) => TEXT_MANIFESTS.includes(path.basename(file))),
        packageJsons: textOf(root, files, (file) => path.basename(file) === PACKAGE_JSON),
    };
}

function readMeta(sourceDir: string, file: string): Record<string, unknown> | null
{
    const text = readText(path.join(sourceDir, 'meta', file));
    if (text === null) return null;
    try
    {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    }
    catch { return null; }
}

// The selection a no-`--selection` install makes in a project with no install yet: `always` plus the detected stacks.
// Null where the snapshot's recommendations cannot be read - the caller then keeps the whole library, as before.
export function projectDefaultSelection({ sourceDir, projectRoot, env }: { sourceDir: string; projectRoot: string; env: NodeJS.ProcessEnv }): DefaultSelection | null
{
    const recs = readMeta(sourceDir, RECS_FILE) as Recs | null;
    if (!recs) return null;
    const graph = readMeta(sourceDir, GRAPH_FILE) as Graph | null;
    return defaultSelection(recs, graph, detectStacks(readFacts(projectRoot)), enabledKeysFor(projectRoot, env));
}
