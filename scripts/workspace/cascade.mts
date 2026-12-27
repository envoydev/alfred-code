// `workspace.js cascade`: the update itself, every child top-down from its parent's read-back; with a hold, only the names.
import path from 'node:path';
import { INSTRUCTIONS_LINES, REPORT_LINE_AT_TOP } from '../install/report-constants.mts';
import * as ws from '../install/workspace.mts';
import { ROW_GONE, STATE } from '../workspace-include/constants.mts';
import * as includeFx from '../workspace-include/effects.mts';
import { answersRefused, isStringList } from './answers.mts';
import { arg, field, has } from './arguments.mts';
import { HOLD, TOP } from './constants.mts';
import { env, isSameRepoChild, readAnswers, readBack, rootArg, runUpdate, sourceArg, treeHash, withTempFolder } from './effects.mts';
import { failureLines, hasFailed } from './run-report.mts';
import type { CascadeRun, Out, RowResult, TreeRow } from './types.mts';

// The user answered 'only this project': no read-back, no run, and a gone child keeps its line until a real cascade.
function holdAll(top: string, out: Out): void
{
    const rows = ws.subtree(top, { env });
    const { skipped } = includeFx.readSkipped(top, rows, { env });
    // A gone row is no project to update later, only its line: it is named apart and left out of the count.
    const states = rows.filter((r) => r.depth > 0).map((r) => ({ rel: r.rel, state: skipped.has(r.rel) ? STATE.setAside : r.state === ROW_GONE ? 'gone-kept' : 'held' }));
    for (const { rel, state } of states) out(`cascade: ${field(rel)}\t${state}`);
    const count = (state: string): number => states.filter((row) => row.state === state).length;
    const setAside = count(STATE.setAside);
    out(`cascade: done 0 updated, 0 failed, 0 skipped, ${count('held')} held${setAside ? `, ${setAside} set aside` : ''}`);
}

function removeGone(row: TreeRow, parentRel: string, parentRoot: string, { top, out }: CascadeRun): RowResult
{
    const line = parentRel === TOP ? row.rel : row.rel.slice(parentRel.length + 1);
    const removed = ws.writeWorkspace(parentRoot, (record) => ws.removeChild(record, line), { runRoot: top, log: out });
    return { state: ROW_GONE,
        before: removed.ok ? [] : [`!! cascade: ${row.rel} is gone, but ${parentRel}'s workspace file could not be written (${removed.why}) - its child line stays until the next cascade`] };
}

const quoted = (value: string): string => (/^[A-Za-z0-9_./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);

// A child's line says what to type inside the child, or names its file there; here it is read at the parent, so it names the child.
function fromHere(said: string, rel: string): string
{
    const at = rel.startsWith('-') ? `./${rel}` : rel;
    const shown = /^git shows (\S+)/.exec(said);
    if (shown) return said.replace(shown[0], () => `git shows ${quoted(`${at}/${shown[1]}`)}`);
    const moved = said.replace(/\b(git mv|mv) (CLAUDE\.md|\.claude\/CLAUDE\.md) AGENTS\.md/, (_all, verb: string, file: string) => (verb === 'mv'
        ? `mv ${quoted(`${at}/${file}`)} ${quoted(`${at}/AGENTS.md`)}` : `git -C ${quoted(at)} mv ${file} AGENTS.md`));
    return moved === said && /--instructions-|alfred-code:configure/.test(said) ? `${said} (in ${quoted(at)})` : moved;
}

// The child's own update, then its read-back where a project below it needs one.
function updateChild(row: TreeRow, parentPlan: string, given: string[], planFile: string, { source, parents, plans }: CascadeRun): RowResult
{
    const before = treeHash(row.root);
    const run = runUpdate(row.root, source, ['--parent-plan', parentPlan, ...given]);
    if (hasFailed(run)) return { state: 'failed', after: failureLines(run), blocks: true };
    if (parents.has(row.rel))
    {
        const back = readBack(row.root, source, planFile, parentPlan);
        if (!back.plan) return { state: 'failed', after: [`  !! the read-back after the run failed (${back.why})`], blocks: true };
        plans.set(row.rel, back.file);
    }
    // the child's own run names itself `.`; below this top it is named by its path
    const reported = REPORT_LINE_AT_TOP.exec(run.said);
    const said = [...run.said.matchAll(INSTRUCTIONS_LINES)].map((line) => `instructions: ${field(row.rel)}: ${fromHere(line[1] as string, field(row.rel))}`);
    const after = [...said, ...(reported ? [`report: ${field(row.rel)}: ${reported[1]}`] : [])];
    return { state: treeHash(row.root) === before ? 'unchanged' : 'updated', after };
}

function cascadeRow(row: TreeRow, parentRel: string, planFile: string, run: CascadeRun): RowResult
{
    const skippedFor = (line: string): RowResult => ({ state: 'skipped', before: [line], blocks: true });
    if (run.skipped.has(row.rel)) return { state: STATE.setAside };
    if (run.blocked.has(parentRel)) return { state: 'skipped', blocks: true };
    const parent = run.byRel.get(parentRel);
    if (parent === undefined) throw new Error(`cascade: ${row.rel} names ${parentRel}, which is no row of the tree`);
    if (row.state === ROW_GONE) return removeGone(row, parentRel, parent.root, run);
    if (isSameRepoChild(row, run.top))
        return { state: 'nested', before: [`cascade: ${row.rel} is part of this repository now - not updated; /alfred-code:update offers to remove its install`], blocks: true };
    const first = ws.chain(row.root, { maxDepth: 1 }).members[0];
    if (!first || ws.realKey(first.root) !== ws.realKey(parent.root))
        return skippedFor(`!! cascade: ${row.rel} does not name ${parentRel} as its parent - skipped; join it again or run workspace.js unregister there`);
    // The map's own entry alone: a child folder may carry the name of an object's inherited member.
    const given = Object.hasOwn(run.answers, row.rel) ? run.answers[row.rel] : [];
    const refused = answersRefused(given);
    if (refused || !isStringList(given)) return skippedFor(`!! cascade: the answers for ${row.rel} ${refused}; skipped`);
    const parentPlan = run.plans.get(parentRel);
    if (parentPlan === undefined) throw new Error(`cascade: ${row.rel} runs before its parent ${parentRel} has a read-back`);
    return updateChild(row, parentPlan, given, planFile, run);
}

// Runs every row in tree order, each printed as it finishes, and returns how many ended in each state.
function runRows(rows: TreeRow[], run: CascadeRun): Map<string, number>
{
    const { out, blocked, plans } = run;
    const count = new Map<string, number>();
    // The top project ran before the cascade (update's own run): its read-back is taken once, here.
    const topBack = readBack(run.top, run.source, path.join(run.folder, '0.json'), null);
    if (topBack.plan) plans.set(TOP, topBack.file);
    else
    {
        out(`!! cascade: the read-back of . failed (${topBack.why}) - every child is skipped`);
        blocked.add(TOP);
    }
    for (const [i, row] of rows.entries())
    {
        if (row.parentRel === null) continue;
        const result = cascadeRow(row, row.parentRel, path.join(run.folder, `${i}.json`), run);
        if (result.blocks) blocked.add(row.rel);
        for (const line of result.before ?? []) out(line);
        out(`cascade: ${field(row.rel)}\t${result.state}`);
        for (const line of result.after ?? []) out(line);
        count.set(result.state, (count.get(result.state) ?? 0) + 1);
    }
    return count;
}

export function cascade(out: Out): void
{
    const top = rootArg();
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('cascade: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    const file = arg('--answers');
    // An absent file is a walk that answered nothing: each offer stays an offer. An explicit --hold reads none.
    const answers = file && !has('--hold') ? readAnswers(file) : {};
    if (has('--hold') || answers[TOP] === HOLD) { holdAll(top, out); return; }
    const source = sourceArg();
    const rows = ws.subtree(top, { env });
    const { skipped } = includeFx.readSkipped(top, rows, { env });
    withTempFolder('workspace-cascade-', (folder) =>
    {
        const count = runRows(rows, { top, source, folder, out, answers, skipped, byRel: new Map(rows.map((r) => [r.rel, r])), parents: new Set(rows.map((r) => r.parentRel)), plans: new Map(), blocked: new Set() });
        const n = (state: string): number => count.get(state) ?? 0;
        // A nested row is no failure and no skipped one: it follows `skipped`, so a reader of the line up to there keeps matching.
        out(`cascade: done ${n('updated')} updated, ${n('failed')} failed, ${n('skipped')} skipped${n('nested') ? `, ${n('nested')} nested` : ''}${n(STATE.setAside) ? `, ${n(STATE.setAside)} set aside` : ''}`);
    });
}
