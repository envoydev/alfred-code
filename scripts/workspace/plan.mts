// `workspace.js plan`: update's cascade before it runs - each project's row, its projected add and drop, and its own asks.
import path from 'node:path';
import * as stamp from '../install/stamp-command.mts';
import * as ws from '../install/workspace.mts';
import { ROW_GONE, STATE } from '../workspace-include/constants.mts';
import * as includeFx from '../workspace-include/effects.mts';
import { field, has } from './arguments.mts';
import { TOP } from './constants.mts';
import { asksOf, env, isSameRepoChild, readBack, rootArg, sourceArg, versionOf, withTempFolder } from './effects.mts';
import { csv, entryLine, renderPlanTable } from './plan-table.mts';
import type { Out, PlanEntry, Projection, TreeRow } from './types.mts';

const versionLine = (root: string, snapshot: string): string => `${stamp.readVersion(stamp.stampFiles({ projectRoot: root }).read) || '?'}->${snapshot}`;

// The top project's own changes and asks are its walk's (the preflight printed them): its read-back is taken
// only to project its children, so a standalone update spawns nothing here.
function topEntry(row: TreeRow, planFile: string, { source, snapshot, plans, parents, out }: Projection): PlanEntry
{
    if (parents.has(row.rel))
    {
        const got = readBack(row.root, source, planFile, null);
        if (got.plan) plans.set(row.rel, got.file);
        else out(`!! workspace-plan: the read-back of . failed (${got.why}) - no child is projected`);
    }
    const entry: PlanEntry = { rel: TOP, scope: stamp.installScope(row.root), version: versionLine(row.root, snapshot), add: '-', drop: '-', asks: [] };
    out(entryLine(entry));
    return entry;
}

// What the update would add to and drop from a child, from its parent's own projection; `why` in place of an answer.
function projectedChanges(row: TreeRow, parentRel: string, planFile: string, { source, plans }: Projection): { add: string; drop: string; why: string }
{
    const unknown = (why: string) => ({ add: '?', drop: '?', why: `no projection - ${why}` });
    const parentPlan = plans.get(parentRel);
    if (!parentPlan) return unknown(`${parentRel} could not be read`);
    const got = readBack(row.root, source, planFile, parentPlan);
    if (!got.plan) return unknown(String(got.why));
    plans.set(row.rel, got.file);
    const after = ws.planLines(got.plan);
    const before = Array.isArray(got.plan.before) ? got.plan.before : after;
    return { add: csv(after.filter((line) => !before.includes(line))), drop: csv(before.filter((line) => !after.includes(line))), why: '' };
}

function childEntry(row: TreeRow, parentRel: string, planFile: string, projection: Projection): PlanEntry
{
    const { snapshot, out } = projection;
    const { add, drop, why } = projectedChanges(row, parentRel, planFile, projection);
    const entry: PlanEntry = { rel: row.rel, scope: stamp.installScope(row.root), version: versionLine(row.root, snapshot), add, drop, asks: [] };
    out(entryLine(entry));
    if (why) out(`  !! ${why}`);
    for (const ask of asksOf(row.root)) { out(`  ${ask}`); entry.asks.push(ask.trim()); }
    return entry;
}

export function planVerb(out: Out): void
{
    const top = rootArg();
    const source = sourceArg();
    // Off, update reads no cascade text: no tree, no projection, nothing cascades.
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('workspace-plan: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    const rows = ws.subtree(top, { env });
    // A listed child that lost its own `.git` is part of this repository now: no project row, only a `nested:` one.
    // A child the root set aside, and every row below it, runs nothing: it is named once, as `set-aside:`, and never as `nested:`.
    const aside = includeFx.readSkipped(top, rows, { env });
    const joinedNested = new Set(rows.filter((r) => isSameRepoChild(r, top) && !aside.skipped.has(r.rel)).map((r) => r.rel));
    const projects = rows.filter((r) => r.state === 'ok' && !joinedNested.has(r.rel) && !aside.skipped.has(r.rel));
    const parents = new Set(rows.map((r) => r.parentRel).filter((r) => r !== null));
    withTempFolder('workspace-plan-', (folder) =>
    {
        out(`workspace-plan: ${projects.length} projects`);
        const projection: Projection = { source, snapshot: versionOf(source), plans: new Map(), parents, out };
        const entries = projects.map((row, i) =>
        {
            const planFile = path.join(folder, `${i}.json`);
            return row.parentRel === null ? topEntry(row, planFile, projection) : childEntry(row, row.parentRel, planFile, projection);
        });
        for (const rel of aside.heads) out(`${STATE.setAside}: ${field(rel)}`);
        for (const row of rows.filter((r) => r.state === ROW_GONE && !aside.skipped.has(r.rel))) out(`gone: ${field(row.rel)}`);
        const legacy: string[] = [];
        const rescanned = has('--rescan') ? [...ws.rescan(top, { env, legacy })] : [];
        for (const rel of rescanned) out(`rescan: ${rel}`);
        for (const rel of legacy) out(`!! legacy install: ${field(rel)} - run /alfred-code:init there`);
        const nested = aside.without([...new Set([...(has('--rescan') ? ws.nestedInstalls(top, { env }) : []), ...joinedNested])].sort());
        for (const rel of nested) out(`nested: ${field(rel)}`);
        if (entries.length >= 2 || rescanned.length || nested.length) for (const line of renderPlanTable(entries)) out(line);
    });
}
