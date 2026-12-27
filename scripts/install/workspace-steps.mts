// The workspace part of an installer run: what it reads before its own set, and what it writes after the settings pass.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as workspaceFile from '../../stack/hooks/workspace-file.mts';
import { inheritKept } from '../workspace-include/keep.mts';
import * as links from './links.mts';
import * as runtime from './runtime.mts';
import { syncMembers } from './settings-files.mts';
import { ALLOW_ROW, MEMBER_PATH } from './settings-keys-constants.mts';
import { carriedRows } from './settings-keys.mts';
import * as stamp from './stamp-command.mts';
import { ancestorAccess } from './workspace-access.mts';
import { dropReadGrant, unrecordedGrant } from './workspace-read-grant.mts';
import { releaseChildren } from './workspace-account.mts';
import { chain } from './workspace-chain.mts';
import { stampedAncestors, chainExcludes, excludeGlobs } from './workspace-excludes.mts';
import { PARENT_PLAN_TIMEOUT_MS } from './workspace-constants.mts';
import { ownPicksAfter, planDoubt, planLines, uniqSorted } from './workspace-lists.mts';
import { mcpHint, mcpJsonIgnores } from './workspace-mcp.mts';
import { relPosix } from '../core/paths.mts';
import { addIgnore, removeIgnore, workspaceOn, readWorkspace, sayGarbage, writeWorkspace, realOf, realKey } from './workspace-record.mts';
import { ignoredBy } from './workspace-tree.mts';
import type { Ctx, Ignore, PlanRead, Prepared, PrepareOptions, RecordWordOptions } from './workspace-types.mts';

// child-hide.mts and selection.mts load at the call: each imports workspace.mts back, and loading either lays the
// project's variables over process.env.
const require = createRequire(import.meta.url);

const { isIgnoreName, PLURAL } = workspaceFile;

// The parent's plan-out as JSON, or { why } - absent, unparseable, or one whose run could not see the parent's set.
export function readPlan(file: string | null | undefined): PlanRead
{
    let plan;
    try { plan = JSON.parse(fs.readFileSync((file as string), 'utf8')); }
    catch (e) { return { why: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no plan was written' : 'the plan does not parse' }; }
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { why: 'the plan does not parse' };
    const doubt = planDoubt(plan);
    return doubt ? { why: doubt } : { plan };
}

// What a run needs from the workspace before it reads its own set: whether the workspace is on, the chain, this
// project's ignores and own lines, and the parent's lines - read from `--parent-plan`, or from the parent's own
// `update --installed-only --print-plan` (never inside a plan run, which reads nothing it would not print).
// `parentLines` stays null whenever the parent's set cannot be trusted, so nothing inherited is added or dropped.
export function prepare({ projectRoot, env = process.env, args, sourceDir, rt = runtime, log = () => {}, note = () => {}, tmpDir = os.tmpdir(), dataRoot: ownDataRoot, manifest = { renamed: {}, retired: {} } }: PrepareOptions): Prepared
{
    const read = stamp.stampFiles({ projectRoot }).read;
    const base: Prepared = { on: true, parent: null, members: [], ignores: [], parentLines: null, ownPrior: read ? stamp.readOwnPicks(read) : null };
    if (args.action === 'uninstall' || !workspaceOn({ env, projectRoot })) return { ...base, on: false };
    let own = readWorkspace(projectRoot, { env, dataRoot: ownDataRoot });
    // The run's own record is garbage: the workspace part is frozen, as at the switch's 0 - no members, nothing inherited
    // added or dropped, the own lines carried.
    if (own.state === 'garbage') { sayGarbage(own.file, realOf(projectRoot), (l) => log(`  ${l}`)); return { ...base, on: false, garbage: true }; }
    // W3: a folder the workspace ignores, still holding a parent, its own-picks or a link from above, releases itself first;
    // a release that cannot finish freezes the workspace part of this run (Review Focus 4), and the next run retries.
    const by = args.printPlan ? null : ignoredBy(projectRoot, { env });
    if (by && by.ignored && (own.view.parent || base.ownPrior !== null || (read && links.inherited(projectRoot, stamp.readLinks(read)).length)))
    {
        if (!releaseChildren({ projectRoot: by.root, only: projectRoot, keepRules: true, env, log, note }).length) return { ...base, on: false };
        own = readWorkspace(projectRoot, { env, dataRoot: ownDataRoot });
        base.ownPrior = null;
    }
    const where = own.file ? relPosix(realOf(projectRoot), own.file) : 'the workspace file';
    for (const problem of own.problems) log(`  !! workspace: ${where}: ${problem}`);
    const { members, notes } = chain(projectRoot, { ownDataRoot });
    for (const n of notes) log(`  ${n}`);
    const at: Prepared = { ...base, members, ignores: own.view.ignores, fileRoot: ownDataRoot };
    const [parent] = members;
    if (!parent)
    {
        if (args.parentPlan) log('  !! workspace: --parent-plan ignored - this project is not a joined child');
        return at;
    }
    at.parent = parent;
    const failed = (why: string) => { note(`workspace: the read-back of ${parent.rel} failed (${why}) - nothing inherited is added or dropped this run`); return at; };
    let got;
    if (args.parentPlan)
    {
        got = readPlan(args.parentPlan);
        if (got.plan && got.plan.root !== realKey(parent.root)) return failed(`the plan is from ${got.plan.root}`);
    }
    else if (args.printPlan) return at;
    else
    {
        const dir = fs.mkdtempSync(path.join(tmpDir, 'alfred-code-parent-'));
        const out = path.join(dir, 'plan.json');
        try
        {
            const r = rt.spawnCommand(process.execPath, [path.join(sourceDir, 'scripts', 'install', 'alfred-code.js'), 'update', '--source', sourceDir,
                '--scope', stamp.installScope(parent.root), '--installed-only', '--print-plan', '--plan-out', out],
            { cwd: parent.root, env, timeout: PARENT_PLAN_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            if (r.error) return failed(r.error.message);
            if (r.status !== 0) return failed(`the parent's run exited ${r.status}`);
            got = readPlan(out);
        }
        finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    if (!got.plan) return failed(got.why);
    // What the parent kept for this child joins what it inherits; the child's own ignores subtract it like any inherited line.
    const inherited = inheritKept(planLines(got.plan), workspaceFile.keptLinesFor(parent.view, relPosix(parent.root, realOf(projectRoot))), manifest.renamed, manifest.retired);
    for (const line of inherited.notes) log(`  ${line}`);
    at.parentLines = inherited.lines;
    return at;
}

// A child's own word on what it inherits, kept in its workspace file so the next run's delta keeps it: a --drop of a
// line the parent holds becomes an `ignore` line, an --add of an ignored line lifts it (configure writes them first;
// validate and a hand-run update never did). Returns the ignores this run reads.
export function recordWord({ projectRoot, dataRoot, parentLines, ignores = [], drops = [], adds = [], log = () => {} }: RecordWordOptions): Ignore[]
{
    const lineOf = (i: Ignore) => `${i.category} ${i.name}`;
    const has = new Set(ignores.map(lineOf));
    const split = (l: string): Ignore => { const [category = '', name = ''] = String(l).split(' '); return { category, name }; };
    const known = (l: string) => { const { category, name } = split(l); return Object.hasOwn(PLURAL, category) && isIgnoreName(category, name); };
    const ignore = uniqSorted(drops.filter((l) => known(l) && parentLines.includes(l) && !has.has(l)));
    const lift = uniqSorted(adds.filter((l) => has.has(l)));
    if (!ignore.length && !lift.length) return ignores;
    const r = writeWorkspace(projectRoot, (m) =>
    {
        for (const l of ignore) addIgnore(m, split(l).category, split(l).name);
        for (const l of lift) removeIgnore(m, split(l).category, split(l).name);
        return m;
    }, { dataRoot, log: (l) => log(`  ${l}`) });
    if (!r.ok)
    {
        log(`  !! workspace: the ignore lines could not be written (${r.why}) - the next update takes ${[...ignore, ...lift].join(', ')} from the parent as before`);
        return ignores;
    }
    for (const l of ignore) log(`  workspace: ignore ${l} written - the parent's ${l} stays out of this project`);
    for (const l of lift) log(`  workspace: ignore ${l} removed - this project takes it from its parent again`);
    return [...ignores.filter((i) => !lift.includes(lineOf(i))), ...ignore.map(split)];
}

// The run's set as `<category> <name>` lines, from the lists it installs.
export function listLines(lists: Record<string, string[] | undefined>): string[]
{
    const { CATEGORY } = require('./selection.mts') as typeof import('./selection.mts');
    return uniqSorted(Object.entries(CATEGORY).flatMap(([key, c]) => (lists[key] || []).map((e) => `${c.line} ${c.name(e)}`)));
}

// After the settings pass: the excludes for every stamped folder above (joined or not), then the own lines. It never
// writes a `child` line into a parent - the back-reference is the consent record. Frozen, it touches nothing: the
// member rows still present are carried by the ledger, and so are the own lines. Returns { created } - true when the
// excludes made settings.local.json, which the caller names when git does not ignore it.
export function workspaceStep(ctx: Ctx): { created: boolean }
{
    const w = ctx.workspace;
    ctx.ownPicks = w ? w.ownPrior : null;
    if (!w || !w.on) { mcpHint(ctx); return { created: false }; }
    const ancestors = stampedAncestors(ctx.projectRoot, { env: ctx.env });
    // What this root hides of its children's here: the globs of the rules it keeps for a set-aside child. The skill keys are synced at the end of the run (child-hide.mts syncSkillKeys).
    const hidden = (require('./child-hide.mts') as typeof import('./child-hide.mts')).wantedRules(ctx);
    for (const { name, rel } of hidden.stays) ctx.log(`  workspace: rule ${name} stays loading here - ${rel} keeps it and shares this repository's settings`);
    const want = uniqSorted([...excludeGlobs(chainExcludes(ancestors, ctx.projectRoot, w.ignores), process.platform), ...hidden.ruleGlobs]);
    const local = path.join(ctx.claudeDir, 'settings.local.json');
    const access = ancestorAccess(ctx, w);
    const recordedRows = ((ctx.ledger && ctx.ledger.settings) || {})['settings.local.json'] || {};
    // A read grant standing with no record (an older release ran here, or a run was killed) is this run's again.
    const prior = { ...recordedRows, ...(ctx.localBad ? {} : unrecordedGrant(local, recordedRows, access.allow, access.reads)) };
    // A standalone project - nothing stamped above, nothing recorded - leaves settings.local.json alone.
    const recorded = (arrayPath: string) => Object.keys(prior).some((row) => MEMBER_PATH.exec(row)?.[1] === arrayPath);
    // An unusable local file (installHooksAndRules' localBad) gets no row; carryMemberRows keeps what the ledger named.
    const sync = (arrayPath: string, list: string[], grant?: string[]) => (!ctx.localBad && (list.length || recorded(arrayPath))
        ? syncMembers({ file: local, arrayPath, want: uniqSorted(list), prior, grant: new Set(grant), log: ctx.log, note: ctx.note, report: ctx.report })
        : { rows: {}, created: false, refused: false });
    const r = sync('claudeMdExcludes', want);
    // The `skillOverrides` rows of the last run still in the file ride in this stamp; the run's last step (child-hide.mts syncSkillKeys) brings the keys themselves up to date.
    const k = { rows: ctx.localBad ? {} : carriedRows(path.join(ctx.claudeDir, 'settings.local.json'), prior) };
    // `ignore mcp <name>` for a server in an ancestor's .mcp.json, which reaches this project natively (probe P2): the
    // entry that hides it here. Every stamped folder above counts, linked or not, as for the excludes.
    const d = sync('disabledMcpjsonServers', mcpJsonIgnores(ancestors, w.ignores, ctx.projectRoot));
    const a = sync('permissions.additionalDirectories', access.dirs);
    if (access.why) ctx.log(`  !! workspace: no read row for the workspace root - ${access.why}; Claude Code asks before a read there`);
    // On the way out the row goes first, with its denies in one write: a recorded allow row this run no longer wants - the
    // project left, the root moved, the root's settings end the grant - never stands while its denies change.
    const wanted = new Set(access.allow.map((row) => stamp.valueHash(row)));
    if (!ctx.localBad && Object.entries(recordedRows).some(([row, hash]) => row.startsWith(ALLOW_ROW) && !wanted.has(hash))) dropReadGrant(ctx.projectRoot, { log: ctx.log });
    const n = sync('permissions.deny', access.deny, access.reads);
    // Written after the denies, and only beside them: a deny list the run could not write leaves the child its prompt.
    const g = sync('permissions.allow', n.refused ? [] : access.allow);
    if (!ctx.localBad) ctx.workspaceRows = { ...r.rows, ...d.rows, ...a.rows, ...n.rows, ...g.rows, ...k.rows };
    mcpHint(ctx);
    if (w.members.length)
    {
        const final = listLines(ctx.lists);
        ctx.ownPicks = w.parentLines || w.ownPrior !== null
            ? ownPicksAfter({ prior: w.ownPrior, final, parentLines: w.parentLines, added: ctx.userAdds || [], blind: Boolean(ctx.workspaceBlind) })
            : null;
    }
    return { created: Boolean(r.created || d.created || a.created || n.created || g.created) };
}
