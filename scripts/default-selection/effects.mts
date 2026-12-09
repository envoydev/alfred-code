import fs from 'node:fs';
import path from 'node:path';
import { detectedStacks, scan, walk } from '../scan-evidence-command.mts';
import { computeClosure } from '../stack-select-command.mts';
import type { Graph } from '../stack-select-command.mts';
import { enabledKeysFor } from '../recs-conditions/effects.mts';
import { stampedUnder } from '../install/workspace.mts';
import { underAny } from '../scan-evidence-children/merge.mts';
import { defaultPicks, selectionText } from './apply.mts';
import { EVIDENCE_FILE, GRAPH_FILE, RECS_FILE } from './constants.mts';
import type { DefaultSelection, EvidenceFound, Picks, Recs } from './types.mts';

function readText(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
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

// The picks closed over the graph, so the install's own closure finds nothing to add and says nothing. No graph, no closure.
function closedPicks(graph: Graph | null, picks: Picks): Picks
{
    if (!graph) return picks;
    const closure = computeClosure(graph, picks);
    return { ...picks, skills: closure.skills, agents: closure.agents, rules: closure.rules, plugins: closure.plugins, mcps: closure.mcps, hooks: closure.hooks };
}

const relPosix = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

// The projects installed below the root: each is its own project, so its files are no evidence for the root (review-h4 M5).
function installedBelow(projectRoot: string): string[]
{
    try { return stampedUnder(projectRoot, projectRoot).filter((rel) => rel !== '.'); }
    catch { return []; }
}

// The scan's own reading of a project, one walk for both: the stacks its files show and the evidence rows. Nothing readable, nothing found.
function readScan(sourceDir: string, projectRoot: string): { stacks: string[]; libraries: boolean; found: EvidenceFound | null }
{
    const exclude = installedBelow(projectRoot);
    let files: string[] = [];
    try { files = walk(projectRoot, null, { exclude }).filter((file) => !underAny(relPosix(projectRoot, file), exclude)); }
    catch { files = []; }
    const report = detectedStacks(projectRoot, { files });
    const catalog = readMeta(sourceDir, EVIDENCE_FILE);
    let found: EvidenceFound | null = null;
    try { found = catalog ? scan(projectRoot, catalog, null, { files }) : null; }
    catch { found = null; }
    return { stacks: report.stacks, libraries: report.dotnetLibrariesOnly, found };
}

// The selection a no-`--selection` install makes in a project with no install yet: `always`, the stacks the scan detects and the
// evidence rows it finds, as init's walk would pre-select them. Null where the snapshot's recommendations cannot be read - the
// caller then keeps the whole library, as before.
export function projectDefaultSelection({ sourceDir, projectRoot, env }: { sourceDir: string; projectRoot: string; env: NodeJS.ProcessEnv }): DefaultSelection | null
{
    const recs = readMeta(sourceDir, RECS_FILE) as Recs | null;
    if (!recs) return null;
    const graph = readMeta(sourceDir, GRAPH_FILE) as Graph | null;
    const seen = readScan(sourceDir, projectRoot);
    const chosen = defaultPicks(recs, seen.stacks, enabledKeysFor(projectRoot, env), seen.found);
    return { text: selectionText(closedPicks(graph, chosen.picks)), stacks: chosen.stacks, evidence: chosen.evidence, leftOut: chosen.leftOut, needsSurface: seen.libraries };
}
