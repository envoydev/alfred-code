import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ws from '../install/workspace.mts';
import * as stamp from '../install/stamp-command.mts';
import { STATE, ROW_GONE } from '../workspace-include/constants.mts';
import * as includeFx from '../workspace-include/effects.mts';
import * as rt from '../install/runtime.mts';
import { REPORT_LINE_AT_TOP } from '../install/report-constants.mts';
import { HOLD, answersRefused, failureLines, FAILED_LINE, isStringList, readAnswers, treeHash } from './children.mts';
import { arg, bad, env, exec, field, has, rootArg } from './verbs.mts';
import type { Out, TreeRow } from './verbs.mts';

const { setAside: ASIDE_STATE } = STATE;
// How long each spawned run may take: a read-back of the plan, the preflight's asks, a whole update.
const PLAN_TIMEOUT_MS = 120000;
const PREFLIGHT_TIMEOUT_MS = 60000;
export const UPDATE_TIMEOUT_MS = 600000;

type Plan = NonNullable<ReturnType<typeof ws.readPlan>['plan']>;

interface PlanEntry { rel: string; scope: string; version: string; add: string; drop: string; asks: string[] }
type BackRead = { file: string; plan: Plan; why?: undefined } | { why: string | undefined; file?: undefined; plan?: undefined };

// ------------------------------------------------------------------ the cascade

export function sourceArg()
{
    const source = arg('--source');
    if (!source) throw bad('--source <repo> is required');
    if (!fs.existsSync(path.join(source, 'scripts', 'install', 'alfred-code.js'))) throw bad(`--source ${source} holds no scripts/install/alfred-code.js`);
    return path.resolve(source);
}

const csv = (lines: string[]) => (lines.length ? lines.join(',') : '-');
export const installer = (source: string) => path.join(source, 'scripts', 'install', 'alfred-code.js');

// A project's read-back through the installer's own --print-plan, from `parentPlan` when it is a child: { file, plan }
// or { why } - Task 9's checks (failures, an unreadable settings file, a blind listing) included.
function readBack(root: string, source: string, file: string, parentPlan: string | null | undefined): BackRead
{
    const r = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(root), '--installed-only',
        '--print-plan', '--plan-out', file, ...(parentPlan ? ['--parent-plan', parentPlan] : [])], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: PLAN_TIMEOUT_MS });
    if (r.error || r.status !== 0) return { why: r.error ? r.error.message : `the read-back exited ${r.status}` };
    const read = ws.readPlan(file);
    return read.plan ? { file, plan: read.plan } : { why: read.why };
}

const ASK = [/^docs-move: offer /, /^instructions-file: .*\bupdate=ask/, /^instructions-both: ask$/, /^workspace: role-ask /, /^policy-rev: stale /];

// The project's own asks, as update-preflight prints them for it.
function asksOf(root: string)
{
    const r = rt.spawnCommand(process.execPath, [path.join(import.meta.dirname, '..', 'update-preflight.js'), '--asks', '--root', root], { cwd: root, encoding: 'utf8', stdio: 'pipe', timeout: PREFLIGHT_TIMEOUT_MS });
    return String(r.stdout || '').split('\n').filter((l) => ASK.some((re) => re.test(l)));
}

// F24 (the 2026-10-28 workspace run): update-workspace.md asked for the project rows as one table and the model built it
// by hand. The plan prints it, ending on a `total:` line the paste gate (guard-layer-table.js) proves before update asks.
export function renderPlanTable(entries: PlanEntry[]): string[]
{
    const head = ['project', 'scope', 'version', 'adds', 'drops', 'asks'];
    const rows = entries.map((e) => [e.rel, e.scope, e.version, e.add, e.drop, e.asks.length ? e.asks.join('; ') : '-']);
    const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
    const line = (cells: unknown[]) => cells.map((c, i) => String(c).padEnd(width[i] ?? 0)).join(' | ').trimEnd();
    return [line(head), ...rows.map(line), `total: ${entries.length} projects`];
}

export function planVerb(out: Out)
{
    const top = rootArg();
    const source = sourceArg();
    // Off, update reads no cascade text: no tree, no projection, nothing cascades.
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('workspace-plan: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    let snapshot = '?';
    try { snapshot = JSON.parse(fs.readFileSync(path.join(source, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || '?'; }
    catch { /* a snapshot with no plugin.json names no version */ }
    const rows = ws.subtree(top, { env });
    // A listed child that lost its own `.git` is part of this repository now: no project row, only a `nested:` one.
    // A child the root set aside, and every row below it, runs nothing: it is named once, as `set-aside:`, and never as `nested:`.
    const aside = includeFx.readSkipped(top, rows, { env });
    const joinedNested = new Set(rows.filter((r) => isSameRepoChild(r, top) && !aside.skipped.has(r.rel)).map((r) => r.rel));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-plan-'));
    try
    {
        out(`workspace-plan: ${rows.filter((r) => r.state === 'ok' && !joinedNested.has(r.rel) && !aside.skipped.has(r.rel)).length} projects`);
        const entries: PlanEntry[] = [];
        const plans = new Map<string, string>();
        const parents = new Set(rows.map((r) => r.parentRel).filter((r) => r !== null));
        for (const [i, row] of rows.entries())
        {
            if (row.state !== 'ok' || joinedNested.has(row.rel) || aside.skipped.has(row.rel)) continue;
            // The top project's own changes and asks are its walk's (the preflight printed them): its read-back is taken
            // only to project its children, so a standalone update spawns nothing here.
            if (row.parentRel === null)
            {
                if (parents.has(row.rel))
                {
                    const got = readBack(row.root, source, path.join(tmp, `${i}.json`), null);
                    if (got.plan) plans.set(row.rel, got.file);
                    else out(`!! workspace-plan: the read-back of . failed (${got.why}) - no child is projected`);
                }
                const entry: PlanEntry = { rel: '.', scope: stamp.installScope(row.root), version: `${stamp.readVersion(stamp.stampFiles({ projectRoot: row.root }).read) || '?'}->${snapshot}`, add: '-', drop: '-', asks: [] };
                entries.push(entry);
                out(`project: .\tscope=${entry.scope}\tversion=${entry.version}\tadd=-\tdrop=-`);
                continue;
            }
            const version = stamp.readVersion(stamp.stampFiles({ projectRoot: row.root }).read) || '?';
            const parentPlan = plans.get(row.parentRel);
            let add = '?';
            let drop = '?';
            let why = !parentPlan ? `no projection - ${row.parentRel} could not be read` : null;
            if (!why)
            {
                const got = readBack(row.root, source, path.join(tmp, `${i}.json`), parentPlan);
                if (got.plan)
                {
                    plans.set(row.rel, got.file);
                    const after = ws.planLines(got.plan);
                    const before = Array.isArray(got.plan.before) ? got.plan.before : after;
                    add = csv(after.filter((l) => !before.includes(l)));
                    drop = csv(before.filter((l) => !after.includes(l)));
                }
                else why = `no projection - ${got.why}`;
            }
            const entry: PlanEntry = { rel: row.rel, scope: stamp.installScope(row.root), version: `${version}->${snapshot}`, add, drop, asks: [] };
            entries.push(entry);
            out(`project: ${field(row.rel)}\tscope=${entry.scope}\tversion=${entry.version}\tadd=${add}\tdrop=${drop}`);
            if (why) out(`  !! ${why}`);
            for (const l of asksOf(row.root)) { out(`  ${l}`); entry.asks.push(l.trim()); }
        }
        for (const rel of aside.heads) out(`${ASIDE_STATE}: ${field(rel)}`);
        for (const row of rows.filter((r) => r.state === ROW_GONE && !aside.skipped.has(r.rel))) out(`gone: ${field(row.rel)}`);
        let rescanned = 0;
        if (has('--rescan'))
        {
            const legacy: string[] = [];
            for (const rel of ws.rescan(top, { env, legacy })) { out(`rescan: ${rel}`); rescanned += 1; }
            for (const rel of legacy) out(`!! legacy install: ${field(rel)} - run /alfred-code:init there`);
        }
        for (const rel of aside.without([...new Set([...(has('--rescan') ? ws.nestedInstalls(top, { env }) : []), ...joinedNested])].sort())) { out(`nested: ${field(rel)}`); rescanned += 1; }
        if (entries.length >= 2 || rescanned) for (const l of renderPlanTable(entries)) out(l);
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// A project row below the top that sits in the top's own git repository: the cascade would resolve it to the top.
const isSameRepoChild = (row: TreeRow, top: string) => row.depth > 0 && row.state === 'ok' && ws.sameRepo(row.root, top, { exec });

export function cascade(out: Out)
{
    const top = rootArg();
    if (!ws.workspaceOn({ env, projectRoot: top }))
    {
        out('cascade: off - ALFRED_CODE_WORKSPACE is 0');
        return;
    }
    const file = arg('--answers');
    // An absent file is a walk that answered nothing: each offer stays an offer. An explicit --hold reads none.
    const answers = file && !has('--hold') ? readAnswers(file, { absentOk: true }) : {};
    // The user answered 'only this project': no read-back, no run, and a gone child keeps its line until a real cascade.
    if (has('--hold') || answers['.'] === HOLD)
    {
        // A gone row is no project to update later, only its line: it is named apart and left out of the count.
        const all = ws.subtree(top, { env });
        const { skipped } = includeFx.readSkipped(top, all, { env });
        const below = all.filter((r) => r.depth > 0);
        const heldState = (r: TreeRow) => (skipped.has(r.rel) ? ASIDE_STATE : r.state === ROW_GONE ? 'gone-kept' : 'held');
        for (const r of below) out(`cascade: ${field(r.rel)}\t${heldState(r)}`);
        const setAside = below.filter((r) => skipped.has(r.rel)).length;
        out(`cascade: done 0 updated, 0 failed, 0 skipped, ${below.filter((r) => r.state !== ROW_GONE && !skipped.has(r.rel)).length} held${setAside ? `, ${setAside} set aside` : ''}`);
        return;
    }
    const source = sourceArg();
    const rows = ws.subtree(top, { env });
    const { skipped } = includeFx.readSkipped(top, rows, { env });
    const byRel = new Map<string | null, TreeRow>(rows.map((r) => [r.rel, r]));
    const hasChildren = new Set(rows.map((r) => r.parentRel).filter((r) => r !== null));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-cascade-'));
    const plans = new Map<string, string>();
    const blocked = new Set<string>();
    const count: Record<string, number> = { updated: 0, failed: 0, skipped: 0, nested: 0, [ASIDE_STATE]: 0 };
    const row = (rel: string, state: string) => { out(`cascade: ${field(rel)}\t${state}`); if (state in count) count[state] = (count[state] ?? 0) + 1; };
    try
    {
        // The top project ran before the cascade (update's own run): its read-back is taken once, here.
        const topBack = readBack(top, source, path.join(tmp, '0.json'), null);
        if (topBack.plan) plans.set('.', topBack.file);
        else
        {
            out(`!! cascade: the read-back of . failed (${topBack.why}) - every child is skipped`);
            blocked.add('.');
        }
        for (const [i, r] of rows.entries())
        {
            if (r.parentRel === null) continue;
            if (skipped.has(r.rel)) { row(r.rel, ASIDE_STATE); continue; }
            if (blocked.has(r.parentRel)) { blocked.add(r.rel); row(r.rel, 'skipped'); continue; }
            const parent = byRel.get(r.parentRel);
            if (parent === undefined) throw new Error(`cascade: ${r.rel} names ${r.parentRel}, which is no row of the tree`);
            if (r.state === ROW_GONE)
            {
                const line = r.parentRel === '.' ? r.rel : r.rel.slice(r.parentRel.length + 1);
                const removed = ws.writeWorkspace(parent.root, (m) => ws.removeChild(m, line), { runRoot: top, log: out });
                if (!removed.ok) out(`!! cascade: ${r.rel} is gone, but ${r.parentRel}'s workspace file could not be written (${removed.why}) - its child line stays until the next cascade`);
                row(r.rel, ROW_GONE);
                continue;
            }
            if (isSameRepoChild(r, top))
            {
                out(`cascade: ${r.rel} is part of this repository now - not updated; /alfred-code:update offers to remove its install`);
                blocked.add(r.rel);
                row(r.rel, 'nested');
                continue;
            }
            const first = ws.chain(r.root, { maxDepth: 1 }).members[0];
            if (!first || ws.realKey(first.root) !== ws.realKey(parent.root))
            {
                out(`!! cascade: ${r.rel} does not name ${r.parentRel} as its parent - skipped; join it again or run workspace.js unregister there`);
                blocked.add(r.rel);
                row(r.rel, 'skipped');
                continue;
            }
            const given = answers[r.rel] === undefined ? [] : answers[r.rel];
            const refused = answersRefused(given);
            if (refused || !isStringList(given))
            {
                out(`!! cascade: the answers for ${r.rel} ${refused}; skipped`);
                blocked.add(r.rel);
                row(r.rel, 'skipped');
                continue;
            }
            const parentPlan = plans.get(r.parentRel);
            if (parentPlan === undefined) throw new Error(`cascade: ${r.rel} runs before its parent ${r.parentRel} has a read-back`);
            const before = treeHash(r.root);
            const run = rt.spawnCommand(process.execPath, [installer(source), 'update', '--source', source, '--scope', stamp.installScope(r.root), '--installed-only', '--keep-pins',
                '--parent-plan', parentPlan, ...given], { cwd: r.root, encoding: 'utf8', stdio: 'pipe', timeout: UPDATE_TIMEOUT_MS });
            const said = String(run.stdout || '');
            let failed = Boolean(run.error) || run.status !== 0 || FAILED_LINE.test(said);
            let why: string[] = [];
            if (failed) why = failureLines(run, said);
            if (!failed && hasChildren.has(r.rel))
            {
                const back = readBack(r.root, source, path.join(tmp, `${i}.json`), parentPlan);
                if (back.plan) plans.set(r.rel, back.file);
                else { failed = true; why = [`  !! the read-back after the run failed (${back.why})`]; }
            }
            if (failed)
            {
                blocked.add(r.rel);
                row(r.rel, 'failed');
                for (const l of why.slice(0, 5)) out(l);
                continue;
            }
            row(r.rel, treeHash(r.root) === before ? 'unchanged' : 'updated');
            // the child's own run names itself `.`; below this top it is named by its path
            const reported = REPORT_LINE_AT_TOP.exec(said);
            if (reported) out(`report: ${field(r.rel)}: ${reported[1]}`);
        }
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    // A nested row is no failure and no skipped one: it follows `skipped`, so a reader of the line up to there keeps matching.
    out(`cascade: done ${count.updated} updated, ${count.failed} failed, ${count.skipped} skipped${count.nested ? `, ${count.nested} nested` : ''}${count[ASIDE_STATE] ? `, ${count[ASIDE_STATE]} set aside` : ''}`);
}
