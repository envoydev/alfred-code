// alfred-code-steps-2.mts - the statement runs of the installer's main that no step needs a return from, lifted to module scope (Rule L2 of the file-splits plan, task H8).
// Each takes the context of one main call first; this part holds no state of its own, and the context lives for one call.

import fs from 'node:fs';
import path from 'node:path';
import { compareVersions } from './source.mts';
import { hookName } from './manifest.mts';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import { stackSeat } from '../derive-state-command.mts';
import { readRetiredPlugins } from '../plugin-placement.mts';
import * as pinsLayer from './pins.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { recordView } from './records.mts';
import * as nativeRules from './native-rules.mts';
import { nvmPathWarning } from './node-path.mts';
import { createReport } from './report.mts';
import { NEW_CURSOR_SESSION_LINE, NEW_SESSION_LINE, TOP_REL } from './report-constants.mts';
import { REPORT_KIND as CURSOR_REPORT_KIND } from './cursor-rules/constants.mts';
import { installedPaths } from './old-name-hold/installed.mts';
import * as workspace from './workspace.mts';
import * as childKeep from './child-keep.mts';
import * as childHide from './child-hide.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import { chainValueOf, effectiveVersioning } from './versioning/effects.mts';
import * as agentFolders from './agent-folders/effects.mts';
import { HELD_SOURCES, KEY as DOCS_VERSIONING_KEY } from './versioning/constants.mts';
import { readJson } from './json-file.mts';
import { BRAND } from './brand.mts';
import { envOf, hookDisabled } from '../../stack/hooks/hook-prelude.mts';
import { computeClosure } from '../stack-select-command.mts';
import { KEEP_EXISTING_LINE } from '../default-selection/constants.mts';
import { droppedByDrop } from './alfred-code-types.mts';
import type { Ctx, CtxFor, Effective, Home, LinkRow, PickLists, PrepareArgs, StampArgs } from './alfred-code-types.mts';
import { HOOK_ENGINES, HOOK_MODULES } from './alfred-code-lists.mts';
import { isLinkedChild, runLayers } from './alfred-code-layers.mts';
import { secretsRecord, secretsStep } from './alfred-code-secrets.mts';
import { droppedKeep, flatSeatRecords, gitTracks, readText, rehashKind, retiredCopiesPruned, ruleClaim, skillTest } from './alfred-code-copy.mts';
import { carryRecords, nameUsersItems, withoutForeign } from './alfred-code-copy-2.mts';
import { stoodDownRecord } from './alfred-code-mcps.mts';
import { warnUnignoredLocal } from './alfred-code-hooks.mts';
import { ledgerOf, pinFiles, pruneDroppedCopies, releaseVersion, stampPickLists, summarise } from './alfred-code-ledger.mts';
import { close, copied, flatHere, KINDS, lineOfLink, log, note, plain, readMarkets, stillHeld, storeList, takeDefault, unmarked, unseen } from './alfred-code-steps.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { moveAside } from './move-aside.mts';
import { AGENTS_ASKED } from './agents-read.mts';
import * as layout from '../../stack/hooks/layout.mts';

// the six lists, the selection answers, the workspace and link homes, the rules store and the default-selection inputs.
export function listsStep(ctx: InstallerContext): void
{
    // --- the six lists, narrowed to this project -------------------------------
    ctx.lists = {
        skills: ctx.manifest.skills, agents: ctx.manifest.agents, rules: ctx.manifest.rules,
        hooks: ctx.manifest.hooks, plugins: ctx.manifest.plugins, mcps: ctx.manifest.mcps,
    };
    ctx.picked = null;
    // On --installed-only, what the user PICKED (disk, the stamp's picks, --add, what those
    // require) - the stamp records that, never everything the enabled entries carry, or the next
    // closure would run over items no one picked.
    ctx.stampPicks = null;
    ctx.carriedPicks = null;
    // The whole listing, read once: the read-back, --plan-out and a --drop's disable all use it.
    ctx.listing = null;
    // The stack entries a --drop took out of the plugin set - disabled by the plugins layer, or
    // the dropped skill keeps loading through them.
    ctx.dropEntries = [];
    ctx.leftOut = [];
    ctx.always = readJson(path.join(ctx.resolved.dir, 'meta', 'recommendations.json')).always || {};
    // The off-state surfaces this run may write back: a walk's selection answers the agents
    // layer, and the hooks layer when it carries hook lines (none = every hook, as on disk); a
    // read-back answers only what it found evidence of.
    ctx.answered = { hooks: true, agents: true };
    // R109: a former stack pick is dropped here, once per run, and never touched on the machine.
    ctx.formerSaid = new Set<string>();
    // Task 22: a skill or seat a release renamed is read under its new name wherever an older
    // install or a caller names it the old way - the stamp's picks, a disk copy, a seat deny (in
    // readBack) and these selection lines - with one line per rename per run.
    // `owed`: a rename is recorded where it is met and said once - by the prune of its old file, else by the flush after the layers.
    ctx.renaming = { renamed: ctx.manifest.renamed, log: (m: string) => log(ctx, m), said: new Set<string>(), owed: new Map<string, string>() };
    ctx.args.add = selection.renameLines(selection.dropFormerPicks({ lines: ctx.args.add, log: (m: string) => log(ctx, m), said: ctx.formerSaid }), ctx.renaming);
    ctx.args.drop = selection.renameLines(ctx.args.drop, ctx.renaming);
    // workspace.json (2026-11-10): the run's own old record converts before the workspace pass reads it, whatever the
    // switch says - the conversion carries every value; --print-plan writes nothing.
    if (!ctx.args.printPlan && ctx.args.action !== 'uninstall') workspace.convertOwn({ projectRoot: ctx.projectRoot, env: ctx.env, dataRoot: ctx.dataInfo.root, log: (m) => log(ctx, `  ${m}`) });
    // Workspace layering (workspace.js prepare): the chain, this project's ignores and own lines, and the parent's set.
    ctx.wsPrep = workspace.prepare({ projectRoot: ctx.projectRoot, env: ctx.env, args: ctx.args, sourceDir: ctx.resolved.dir, rt: ctx.rt, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m), dataRoot: ctx.dataInfo.root, manifest: ctx.manifest as unknown as NonNullable<PrepareArgs['manifest']> });
    // D2 rank 2: a linked child whose chain holds a docs versioning is not reseeded - the stack's own local seed leaves through the remover.
    if (ctx.wsPrep.on && ctx.wsPrep.members.length && chainValueOf(ctx.projectRoot, ctx.env, []) !== undefined) ctx.docsReseed = null;
    // Workspace stage 3 (links.mts): each kind's home - the store where git cannot commit a link, else .claude/<kind>. A local
    // install hides .claude first, and the stamped copies (either record, ruling 3) move in before the read-back.
    const writes = !ctx.args.printPlan && ctx.args.action !== 'uninstall';
    // D4: the agent-folder pass, with the docs versioning every rank but the carry gives (the carry exists after docsRootStep).
    ctx.agentRecord = { toldTracked: [], createdDirs: [], failed: [], failedWant: {} };
    if (writes)
    {
        let early = null;
        try
        {
            const got = effectiveVersioning({ projectRoot: ctx.projectRoot, scope: ctx.args.scope, docsPath: copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope), dataRoot: ctx.dataInfo.root, env: ctx.env, flag: ctx.args.docsVersioning,
                reseed: ctx.docsReseed, ledgerRows: ((ctx.priorLedger || {}).env || {})[layout.VARIABLES_LEDGER] || {}, answeredEnv: null });
            // Unread, only an answer the run holds itself stands, as in the second pass (versioningStep).
            early = ctx.heldUnread && !HELD_SOURCES.includes(got.source) ? null : got.value;
        }
        catch (err) { note(ctx, `the docs versioning could not be read for the agent folders (${(err as Error).message}) - they stay as they are`); }
        ctx.agentRecord = agentFolders.apply({ projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, scope: ctx.args.scope, log: (m: string) => log(ctx, m), rt: ctx.rt,
            told: ctx.stampFile ? stampLayer.readToldTracked(ctx.stampFile) : [], created: ctx.stampFile ? stampLayer.readCreatedDirs(ctx.stampFile) : [] }, { versioning: ctx.agentsDoubt === 'git' ? null : early, cursor: ctx.agents.cursor,
            cursorDirLater: Object.keys(stampLayer.readCursorRules(ctx.stampFile || null)).length > 0 });
    }
    ctx.homes = { skills: links.homeOf(ctx.projectRoot, 'skills', { rt: ctx.rt, write: writes }), agents: links.homeOf(ctx.projectRoot, 'agents', { rt: ctx.rt, write: writes }) };
    // What this run's writers add, update, remove or keep as the user's own (report.mts), and the user's-file lines already said.
    ctx.report = createReport();
    ctx.said = new Set<string>();
    if (writes) links.syncLinks({ projectRoot: ctx.projectRoot, prior: (ctx.stampFile ? stampLayer.readLinks(ctx.stampFile) : []).filter((e) => (ctx.homes[e.path.split('/')[0] ?? ''] as Home).state === 'visible'), rt: ctx.rt, log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report });   // a scope move: links become copies before any write follows one
    const stampedLib: Partial<NonNullable<ReturnType<typeof stampLayer.readLibrary>>> = (ctx.stampFile && stampLayer.readLibrary(ctx.stampFile)) || {};
    // An older install held each agent as a flat `<name>.md`: at a recorded hash, or holding the stack's own text, it moves into a
    // folder; any other is the user's. A second pass, once the selection is known, takes a seat this run picks where git sees the folder.
    ctx.flatSeats = writes ? flatSeatRecords({ stampFile: ctx.stampFile, priorLedger: ctx.priorLedger, sourceDir: ctx.resolved.dir }) : null;
    if (ctx.flatSeats) links.migrateFlatAgents({ projectRoot: ctx.projectRoot, home: ctx.homes.agents, hashes: ctx.flatSeats.hashes, names: ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), isStacks: ctx.flatSeats.isStackText, log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report });
    for (const k of writes ? KINDS : [])
    {
        const rows = Object.keys((ctx.priorLedger && ctx.priorLedger.files) || {}).filter((r) => r.startsWith(`${k}/`)).map((r) => r.slice(k.length + 1).replace(/\.md$/, ''));
        if (links.moveIn({ projectRoot: ctx.projectRoot, kind: k, names: [...Object.keys(stampedLib[k] || {}), ...rows], home: ctx.homes[k], log: (m: string) => log(ctx, m) }).failed.length) ctx.homes[k] = { ...ctx.homes[k], dir: path.join(ctx.claudeDir, k), store: false };
    }
    [ctx.skillsDir, ctx.agentsDir] = [ctx.homes.skills.dir, ctx.homes.agents.dir];
    // Workspace stage 4c: the library rules live in the store, sent by the loader - native this run when it fails.
    ctx.rulesDir = links.storeOf(ctx.projectRoot, 'rules');
    ctx.heldTwice = [];   // stamped rules whose edited, unmarked .claude copy stays beside the store's
    if (writes)
    {
        let made = true;
        try { fs.mkdirSync(ctx.rulesDir, { recursive: true }); } catch (err) { made = false; log(ctx, `  !! rules stay in .claude this run: ${(err as NodeJS.ErrnoException).code}`); }
        const claimed = ruleClaim({ manifest: ctx.manifest, source: ctx.resolved, claudeDir: ctx.claudeDir, rulesDir: path.join(ctx.claudeDir, 'rules'), stampFile: ctx.stampFile, legacyUnstamped: ctx.legacyUnstamped });
        const names = [...new Set([...Object.keys(stampedLib.rules || {}), ...ctx.manifest.rules.map((f) => f.replace(/\.md$/, '')).filter(claimed)])].filter((n: string) => unmarked(ctx, n));
        if (!made || links.moveIn({ projectRoot: ctx.projectRoot, kind: 'rules', names, home: { store: true, dir: ctx.rulesDir }, log: (m: string) => log(ctx, m) }).failed.length)
            ctx.rulesDir = path.join(ctx.claudeDir, 'rules');
        else for (const [n, h] of Object.entries(stampedLib.rules || {}))   // held twice: at its stamped hash the .claude copy goes; an edited one stays - writeNativeRules names it
        {
            const at = path.join(ctx.claudeDir, 'rules', `${n}.md`);
            if (!fs.existsSync(path.join(ctx.rulesDir, `${n}.md`)) || !fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() || nativeRules.hasMarker(readText(at))) continue;
            if (library.hashItem(at) === h) { fs.unlinkSync(at); ctx.report.remove('rule', n); }
            else ctx.heldTwice.push(n);
        }
    }
    else if (!fs.statSync(ctx.rulesDir, { throwIfNoEntry: false })?.isDirectory()) ctx.rulesDir = path.join(ctx.claudeDir, 'rules');
    // A joined child: what its parent holds of a linked kind is linked from the chain, never copied here. Its parent's set in
    // doubt, or the workspace switched off over links into a chain, what it links (links.inherited) stands in for that set.
    ctx.recorded = ctx.stampFile ? stampLayer.readLinks(ctx.stampFile) : [];
    const top = ctx.wsPrep.members.length ? ctx.wsPrep.members[ctx.wsPrep.members.length - 1]?.root ?? null : null;
    ctx.child = top || (!ctx.wsPrep.on && links.inherited(ctx.projectRoot, ctx.recorded).length) ? { top, holders: ctx.wsPrep.members.map((m) => m.root),
        parentLines: ctx.wsPrep.parentLines || links.inherited(ctx.projectRoot, ctx.recorded).map((e: LinkRow) => lineOfLink(ctx, e)),
        linked: { skills: ctx.homes.skills.store, agents: ctx.homes.agents.store && !ctx.routes.skills, rules: true } } : null;
    // What the stack recorded for each copy, read once before any run step rewrites one: the read-back, the drop and the copy step ask it.
    // A ledger row for a skill the project wrote under a catalog name (an earlier build recorded one) is no record of the stack's.
    ctx.skillCheck = skillTest({ skillsDir: ctx.skillsDir, projectSkills: path.join(ctx.claudeDir, 'skills'), stampFile: ctx.stampFile, manifest: ctx.manifest, sourceDir: ctx.resolved.dir });
    ctx.records = recordView(ctx.stampFile, ctx.priorLedger);
    const catalog = new Set(ctx.manifest.skills.map((e) => e.split('|').pop()));
    for (const name of Object.keys(ctx.records.skills)) if (catalog.has(name) && ctx.skillCheck.foreign(name)) delete ctx.records.skills[name];
    ctx.userAdds = [...ctx.args.add];
    ctx.userDrops = [...ctx.args.drop];
    // This run's own read-back could not see the stack's plugin rows (selection.readBack `blind`).
    ctx.readBlind = false;
    ctx.installedBefore = null;
    // H4: no --selection, no --installed-only and no --all. A project with no install yet gets what init would recommend (the
    // baseline plus its detected stacks); one that already holds an install is refreshed as it is, never widened to the library.
    ctx.defaultText = null;
    ctx.defaultStacks = [];
    ctx.defaultEvidence = [];
    ctx.defaultSurface = false;
    const noSelectionGiven = !ctx.args.installedOnly && !ctx.args.selection && !ctx.args.all && ctx.args.action !== 'uninstall';
    // A stamp whose read-back then finds nothing installed (below) is no install to keep: it takes the default too.
    ctx.keptByDefault = noSelectionGiven && Boolean(ctx.stampFile || ctx.legacyUnstamped);
    if (ctx.keptByDefault)
    {
        ctx.args.installedOnly = true;
    }
    else if (noSelectionGiven) takeDefault(ctx);
}

// an --installed-only read-back that found an install: linked picks, the parent delta, the drop and the closure.
export function dropAndClosure(ctx: InstallerContext, stackListing: Effective, lastPicked: PickLists | null, backView: settings.Settings, back: selection.ReadBack): void
{
    if (ctx.keptByDefault) log(ctx, KEEP_EXISTING_LINE);
    // Ruling 6: a joined child's linked items are installed as its links record lists them; a project with no chain (an
    // unlisted child) keeps what it linked from one as its own picks.
    for (const e of ctx.child ? ctx.recorded : ctx.wsPrep.on ? links.inherited(ctx.projectRoot, ctx.recorded) : [])
        for (const k of (ctx.child ? (ctx.child.linked as Record<string, boolean | undefined>)[e.path.split('/')[0] ?? ''] : (ctx.homes[e.path.split('/')[0] ?? ''] as Home).store) ? (['lines', 'closeFrom'] as const) : []) if (!back[k].includes(lineOfLink(ctx, e))) back[k].push(lineOfLink(ctx, e));
    // 4c: a joined child's inherited rules are sent by the loader from above, so each is installed here with no copy.
    const ignored = new Set((ctx.wsPrep.ignores || []).map((i) => `${i.category} ${i.name}`));
    for (const l of ctx.child ? ctx.child.parentLines.filter((x) => x.startsWith('rule ') && !ignored.has(x)) : [])
        for (const k of (['lines', 'closeFrom'] as const)) if (!back[k].includes(l)) back[k].push(l);
    ctx.leftOut = selection.leftOut({ parked: back.parked, deny: back.deny, seats: [...ctx.manifest.agents, ...ctx.manifest.retired.agents].map((f) => f.replace(/\.md$/, '')).concat(Object.keys((ctx.manifest.renamed || {}).agents || {})) });
    ctx.readBlind = Boolean(back.blind);
    ctx.installedBefore = back.lines;
    // A joined child follows its parent: what the parent holds minus what this project ignores, plus its own picks.
    if (ctx.wsPrep.parentLines && back.blind)
        log(ctx, "  !! workspace: this project's plugin listing could not be read - nothing inherited is added or dropped this run");
    else if (ctx.wsPrep.parentLines)
    {
        const parentLines = ctx.wsPrep.parentLines;
        if (!ctx.args.printPlan)
            ctx.wsPrep.ignores = workspace.recordWord({ projectRoot: ctx.projectRoot, env: ctx.env, dataRoot: ctx.wsPrep.fileRoot, parentLines: ctx.wsPrep.parentLines, ignores: ctx.wsPrep.ignores, drops: ctx.userDrops, adds: ctx.userAdds, log: (m: string) => log(ctx, m) });
        const own = ctx.wsPrep.ownPrior ?? back.lines.filter((l) => !parentLines.includes(l));
        const d = workspace.delta({ effective: workspace.effectiveLists({ parentLines: ctx.wsPrep.parentLines, ignores: ctx.wsPrep.ignores, own }), installed: back.lines });
        // Stage 6 M6 (3.12): a whole hook this project's own ALFRED_CODE_HOOKS_OFF names (typed by hand - a walk's
        // drop writes an `ignore` line) stays off: the parent's set no longer adds it back, so the off-list keeps it.
        // A walk's --add of the hook is the user's newer word and turns it on.
        // With no install record on the hooks copy route with the core on, and an off-list in settings.local.json,
        // `backView` has the protective guards taken out of that off-list (`offListReset`; else it is `readView`),
        // so a guard the merge turns back on is not filtered out of the parent's add.
        const offHere = { ALFRED_CODE_HOOKS_OFF: String(envOf(backView.env || {}, 'HOOKS_OFF') ?? '') };
        d.add = d.add.filter((l) =>
        {
            if (!l.startsWith('hook ') || ctx.userAdds.includes(l) || !hookDisabled(l.slice(5), offHere)) return true;
            log(ctx, `  workspace: hook ${l.slice(5)} stays off here - this project's ALFRED_CODE_HOOKS_OFF names it`);
            return false;
        });
        for (const l of d.add) if (!ctx.args.add.includes(l)) ctx.args.add.push(l);
        for (const l of d.drop) if (!ctx.args.drop.includes(l) && !ctx.userAdds.includes(l)) ctx.args.drop.push(l);
        log(ctx, `  workspace: from ${ctx.wsPrep.parent!.rel} - ${d.add.length} added, ${d.drop.length} dropped`);
    }
    const withAdds = selection.addLines(back.lines, ctx.args.add, (m: string) => log(ctx, m));
    const graph = readJson(path.join(ctx.resolved.dir, 'meta', 'stack-graph.json'));
    // The always-on rules and skills are locked: the read-back adopts them whatever the
    // disk says, so a drop of one would come straight back on the next update. (A skill's own
    // per-project lever is `skillOverrides`, which leaves the copy in place.)
    const locked = selection.lockedLines(ctx.always);
    for (const l of ctx.args.drop.filter((d) => locked.has(d)))
        log(ctx, `installed-only: --drop ${l} not applied - locked, every install carries it`);
    // A hook copied here that the stored ALFRED_CODE_HOOKS_OFF names whole (readBack, a copy route) is dropped like
    // `--drop 'hook <name>'`: its copy and wiring go, and the off-list keeps the whole name
    // the stored list holds on every copy route (W5). A walk's --add of it is newer.
    const offDrops = back.offCopies.map((n) => `hook ${n}`).filter((l) => !ctx.args.add.includes(l));
    const drops = [...new Set([...ctx.args.drop, ...offDrops])].filter((d) => !locked.has(d));
    // A drop runs BEFORE the closure, so an item something kept still requires comes straight
    // back and is reported - the walk's own closure would have kept it, and a drop the next
    // update's closure undoes is no drop at all.
    const withDrops = selection.dropLines(withAdds, drops, (m: string) => log(ctx, m));
    // A deny row an older install left stands for 'never picked' until this run removes it - a seat an --add
    // REQUIRES is taken with it (the add is the user's newest word); the closure over the kept
    // picks still leaves a denied seat out.
    const addSeats = new Set<string | null>(graph.catalog && ctx.args.add.length ? computeClosure(graph, {
        skills: ctx.args.add.filter((l) => l.startsWith('skill ')).map((l) => l.slice(6)), agents: ctx.args.add.filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)),
        rules: ctx.args.add.filter((l) => l.startsWith('rule ')).map((l) => l.slice(5)), mcps: [], plugins: [],
    }).agents : []);
    const closeDeny = back.deny.filter((d) => !addSeats.has(stackSeat(d)));
    const from = [...back.closeFrom, ...ctx.args.add].filter((l) => !drops.includes(l));
    let closed = close(ctx, back, graph, closeDeny, withDrops, from, (m: string) => log(ctx, m));
    // A layer the closure brought in is carried now, so the locked set joins it in THIS run - adopted only by the
    // next update, one update was not the fixed point.
    // An always seat this run's --drop switched off is not adopted back (its deny lands only now).
    const adopted = selection.adoptAlways({ lines: closed, always: ctx.always, log: (m: string) => log(ctx, m), deny: back.deny, coreOn: plugins.corePluginOn(ctx.routes) && [null, 'plugin'].includes(stampLayer.readSeatsRoute(ctx.stampFile)), foreignSkill: ctx.skillCheck.own })
        .filter((l) => closed.includes(l) || !drops.includes(l));
    if (adopted.length > closed.length)
        closed = close(ctx, back, graph, closeDeny, adopted, [...from, ...adopted.filter((l) => !closed.includes(l))], (m: string) => log(ctx, m));
    ctx.args.dropApplied = drops.filter((l) => !closed.includes(l));
    for (const l of drops.filter((d) => closed.includes(d)))
        log(ctx, `installed-only: --drop ${l} not applied - something kept requires it (named in the required line above)`);
    if (ctx.args.dropApplied.length)
        ctx.dropEntries = droppedByDrop({ kept: close(ctx, back, graph, closeDeny, withAdds, [...back.closeFrom, ...ctx.args.add], () => {}), closed, stackListing, sourceDir: ctx.resolved.dir, drop: ctx.args.dropApplied, routes: ctx.routes, market: ctx.market, log: (m: string) => log(ctx, m) });
    ctx.stampPicks = new Set(closed.filter((l) => back.closeFrom.includes(l) || ctx.args.add.includes(l) || !withDrops.includes(l)));
    // A blind read keeps every pick the last stamp recorded and this run cannot see, verbatim
    // with its home, so the next update with a readable listing still carries it across.
    if (back.blind && lastPicked)
    {
        const picks = ctx.stampPicks;
        const applied = ctx.args.dropApplied;
        ctx.carriedPicks = { skills: lastPicked.skills.filter(unseen(ctx, picks, applied, 'skill')), agents: lastPicked.agents.filter(unseen(ctx, picks, applied, 'agent')) };
    }
    ctx.picked = selection.parseSelection(closed.join('\n'));
    ctx.answered = back.answered;
}

// the run: flat seats, retired MCP names, the layers context, the layers, the links and the stamp, then the tail.
export function layersAndStamp(ctx: InstallerContext): void
{
    // A seat this run picks whose flat file in `.claude/agents` nothing recorded, on a stamp with no ledger and in a folder git sees:
    // the copy the stack wrote before the ledger existed, so it moves to its folder and the run's own write takes its place. A
    // stamp whose core carried the seats never had a stack copy on disk, so a flat file there is the user's.
    if (ctx.flatSeats && !ctx.homes.agents.store && !ctx.flatSeats.ledgerHeld && stampLayer.readSeatsRoute(ctx.stampFile) !== 'plugin')
    {
        links.migrateFlatAgents({ projectRoot: ctx.projectRoot, home: ctx.homes.agents, hashes: ctx.flatSeats.hashes, names: ctx.lists.agents.map((f) => f.replace(/\.md$/, '')), isStacks: (name, file) => file === flatHere(ctx, name), log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report });
    }

    // D5.2: an own copy the user said yes to take over goes to the backup before any layer reads the folder, so the run installs the stack's.
    moveAside(ctx, ctx.args.moveAside);

    // --- the run ---------------------------------------------------------------
    // What a release retired from the MCP catalog and this run still prunes: the first update past
    // a retirement only (mcp.dueRetired) - after it, the name is the user's add-back registration.
    const versionDue = mcp.dueRetired({
        names: ctx.manifest.retired.mcps, rows: readRetiredPlugins(ctx.resolved.dir),
        lastVersion: stampLayer.readVersion(ctx.stampFile), compare: compareVersions,
    });
    // ... and the names the renames left behind, on the first update past their successor's retirement (mcp.dueLegacy).
    const legacyDue = mcp.dueLegacy({
        renamed: ctx.manifest.renamed.mcps, rows: readRetiredPlugins(ctx.resolved.dir),
        lastVersion: stampLayer.readVersion(ctx.stampFile), compare: compareVersions,
    });
    // R10: at project scope the ledger answers exactly - a retired name's .mcp.json entry is pruned only
    // when the last run recorded it and nobody changed it since; the version gate is the fallback
    // for a stamp with no ledger, and for a name the file does not hold. An edited entry stays due on
    // the version gate, so retireMcps names it once with its remove command instead of keeping it silently.
    // At local and user scope the account file answers the same way (final review A2): a name the ledger records there stays
    // due while the file holds it at that hash, or cannot be read - so a remove that failed, an unreadable file or a missing
    // CLI on the first update past the retirement is retried by the next, as its '!!' line says.
    const heldMcp = mcp.registrationsAt({ scope: 'project', mcpFile: ctx.mcpFile, projectRoot: ctx.projectRoot }).servers;
    const recordedAt = ctx.cliScope !== 'project' && ctx.priorLedger && ctx.priorLedger.mcpAt ? ctx.priorLedger.mcpAt[ctx.cliScope] || {} : {};
    const atScope = Object.keys(recordedAt).length ? mcp.registrationsAt({ scope: ctx.cliScope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot }) : null;
    const walked = ctx.manifest.retired.mcps.filter((n) => !mcp.SELECTION_TOKENS.includes(n));
    const ledgerMcp = ctx.priorLedger && ctx.priorLedger.mcp;
    const retiredMcpsDue = ledgerMcp && ctx.cliScope === 'project'
        ? walked.filter((n) => (heldMcp[n] && ledgerMcp[n] === stampLayer.entryHash(heldMcp[n])) || versionDue.includes(n))
        : walked.filter((n) => versionDue.includes(n) || stillHeld(ctx, recordedAt, atScope, n));
    // The fields the steps fill in (library, held, versioning, respelledSeeds) are set before the step that reads them; the one cast is here.
    const ctxInit: Omit<Ctx, 'library' | 'held' | 'versioning' | 'respelledSeeds'> = {
        args: ctx.args, compactHeld: ctx.compactHeld, env: ctx.env, cliEnv: ctx.cliEnv, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m), plain: (m: string) => plain(ctx, m), cli: ctx.cli, rt: ctx.rt, source: ctx.resolved, manifest: ctx.manifest, lists: ctx.lists, routes: ctx.routes,
        projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, skillsDir: ctx.skillsDir, agentsDir: ctx.agentsDir, rulesDir: ctx.rulesDir, homes: ctx.homes, child: ctx.child, configDir: ctx.configDir, mcpFile: ctx.mcpFile, home: ctx.home, stampFile: ctx.stampFile,
        hasClaude: ctx.hasClaude, claudeBroken: ctx.claudeBroken, picked: ctx.picked, defaultPicked: ctx.defaultText !== null, answered: ctx.answered, dropEntries: ctx.dropEntries, cliScope: ctx.cliScope, refreshed: ctx.refreshed, routeKeyWrite: ctx.routeKeyWrite,
        market: ctx.market, marketSeen: ctx.marketSeen, readMarkets: () => readMarkets(ctx), retiredMcpsDue, leavingLocal: ctx.leavingLocal, docsReseed: ctx.docsReseed, ledger: ctx.priorLedger, legacyUnstamped: ctx.legacyUnstamped,
        dataInfo: ctx.dataInfo, heldTwice: ctx.heldTwice, report: ctx.report, said: ctx.said, agentRecord: ctx.agentRecord, renaming: ctx.renaming,
        // The MCP plugin and server names the renames left behind (manifest `renamed.mcps`), and the ones this run prunes.
        legacyMcps: mcp.renamedFrom(ctx.manifest.renamed.mcps), legacyMcpsDue: legacyDue,
        // What this run took out of the servers an earlier release shipped, said once at the end of the retire step.
        retiredServers: { removed: [], backs: new Map(), projectPruned: false },
        // A-M2/M3: the account file a user- or local-scope registration lives in, the registrations
        // read from each scope (once per run), and the names kept as another server's.
        accountFile: ctx.accountFile, backupDirs: ctx.backupDirs,
        mcpRegs: {}, mcpForeign: new Map(), mcpSaid: new Set(),
        // The deniedMcpServers entries an earlier release wrote (the stamp's mcp-denied: line).
        mcpDenied: { prior: stampLayer.readMcpDenied(ctx.stampFile), now: null },
        // M9 (R132): what the full copy route switched off here - the stamp's record, this run's
        // own stand-down, and what a switch back could not enable yet.
        standDown: { prior: stampLayer.readStoodDown(ctx.stampFile), now: [], owed: null },
        // M3: the skills a same-named project folder kept from this run - never recorded as the stack's picks.
        foreignSkills: new Set(),
        foreignSeats: new Set(),
        records: ctx.records, skillTest: ctx.skillCheck,
        // The instruction file's name: this run's answer (--instructions-file), else the stamp's, else AGENTS.md.
        instructionsAnswer: ctx.args.instructionsFile || stampLayer.readInstructionsAnswer(ctx.stampFile),
        instructionsKind: ctx.args.instructionsFile || stampLayer.readInstructionsFile(ctx.stampFile),
        // Workspace layering: prepare's answer, this run's own --add lines, and whether its read-back was blind.
        workspace: ctx.wsPrep, userAdds: ctx.userAdds, workspaceBlind: ctx.readBlind, installedBefore: ctx.installedBefore,
        // The run's choice of agents, and the answered keys it already holds (agents-step.mts).
        agents: ctx.agents, agentsTeam: ctx.agentsTeam, agentsMine: ctx.agentsMine, agentsServed: ctx.agentsServed, agentsOwnHeld: ctx.agentsOwnHeld, agentsUnread: ctx.agentsUnread, nameHold: ctx.nameHold, agentsDoubt: ctx.agentsDoubt, heldUnread: ctx.heldUnread, ...(ctx.answeredEnv ? { answeredEnv: ctx.answeredEnv } : {}),
    };
    const layerCtx = ctxInit as Ctx;
    // The store's rename (item 3), after the context: the retired copies this same update prunes are judged by its own prune test.
    const pruned = retiredCopiesPruned(layerCtx);
    const stackFiles = installedPaths({
        hooks: [...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0] ?? '')), ...pruned.hooks], engines: HOOK_ENGINES, modules: HOOK_MODULES,
        skills: ctx.manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''), agents: ctx.manifest.agents, rules: [...ctx.manifest.rules, ...pruned.rules],
    });
    const secrets = secretsStep({ projectRoot: ctx.projectRoot, info: ctx.dataInfo, log: (m: string) => log(ctx, m), stackFiles });
    const pinSnapshot = ctx.args.keepPins
        ? pinsLayer.snapshotPins({ files: pinFiles(layerCtx), log: (m: string) => log(ctx, m) })
        : null;

    copy.removeDropped({
        drop: ctx.args.dropApplied || [], log: (m: string) => log(ctx, m), report: ctx.report, keep: (category, name) => droppedKeep(layerCtx, category, name),
        dirs: { skill: ctx.skillsDir, agent: ctx.agentsDir, rule: ctx.rulesDir, hook: path.join(ctx.claudeDir, 'hooks') },
        shipped: {
            skill: ctx.manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''),
            agent: ctx.manifest.agents.map((e) => e.replace(/\.md$/, '')),
            rule: ctx.manifest.rules.map((e) => e.replace(/\.md$/, '')),
            hook: ctx.manifest.catalogs.hooks.map(hookName),
        },
    });
    runLayers(layerCtx);

    if (pinSnapshot)
    {
        pinsLayer.restorePins({ snapshot: pinSnapshot, files: pinFiles(layerCtx), log: (m: string) => log(ctx, m) });
        // A restored pin value lands AFTER copyLibrary already hashed the agent it edited, so the
        // recorded hash is stale - re-hash what --keep-pins just touched, or the next check reads
        // a kept pin as drift.
        rehashKind(layerCtx.library && layerCtx.library.agents, ctx.agentsDir);
    }
    if (layerCtx.routes.skills) carryRecords(layerCtx);

    pruneDroppedCopies(layerCtx);
    const secretsAt = secretsRecord(layerCtx, secrets);
    // The links: every item in a store is wanted; a kind git sees is wanted by what this run copied, so its line is said.
    const keptOnly = new Set(layerCtx.held ? layerCtx.held.keepOnly : []);
    const want = KINDS.flatMap((k) => (ctx.homes[k].store ? [...new Set([...storeList(ctx, k), ...(ctx.child && ctx.child.linked[k] ? copied(ctx, layerCtx, k) : [])])] : ['visible', 'unknown'].includes(ctx.homes[k].state) ? copied(ctx, layerCtx, k) : []).filter((name) => !keptOnly.has(`${k.slice(0, -1)} ${name}`)).map((name) => ({ kind: k, name })));
    // What the run links into the root's own .claude/skills: the skills a child may also list, which the root then hides (child-hide.mts).
    layerCtx.linkedSkills = want.filter((w) => w.kind === 'skills').map((w) => w.name);
    const linkRecord = links.syncLinks({ projectRoot: ctx.projectRoot, members: ctx.child ? ctx.wsPrep.members : [], want, prior: ctx.recorded, keep: !ctx.wsPrep.on, rt: ctx.rt, log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report, pruneDangling: true });
    nameUsersItems(layerCtx, linkRecord);
    stampLayer.writeStamp({
        source: ctx.resolved as unknown as StampArgs['source'], action: ctx.args.action, scope: ctx.args.scope, configDir: ctx.configDir, projectRoot: ctx.projectRoot,
        hooksCatalog: ctx.manifest.catalogs.hooks, hooksRoute: layerCtx.routes.hooks ? 'plugin' : 'copy', seatsRoute: layerCtx.routes.skills ? 'library' : 'copy',
        version: releaseVersion(ctx.resolved.dir), log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m),
        picked: withoutForeign(stampPickLists(ctx.lists, ctx.stampPicks, ctx.carriedPicks), layerCtx.foreignSkills, layerCtx.flatOwnSeats),
        stoodDown: stoodDownRecord(layerCtx),
        mcpDenied: layerCtx.mcpDenied.now || layerCtx.mcpDenied.prior,
        toolIgnores: layerCtx.toolIgnores || stampLayer.readToolIgnores(ctx.stampFile),
        library: layerCtx.library || { skills: {}, agents: {}, rules: {} },
        ledger: ledgerOf(layerCtx) as unknown as StampArgs['ledger'],
        data: { secrets: secretsAt },
        instructionsFile: layerCtx.instructionsAnswer,
        ownPicks: layerCtx.ownPicks, ownEnv: layerCtx.variablesFile ? null : stampLayer.readOwnEnv(ctx.stampFile), instructionsBoth: stampLayer.readInstructionsBoth(ctx.stampFile),
        memoryLift: layerCtx.memoryLift === undefined ? stampLayer.readMemoryLift(ctx.stampFile) : layerCtx.memoryLift,
        untrackTold: Array.isArray(layerCtx.untrackTold) ? layerCtx.untrackTold : stampLayer.readUntrackTold(ctx.stampFile), links: linkRecord, memberPicks: layerCtx.held ? layerCtx.held.lines : [], keptOnly: layerCtx.held ? layerCtx.held.keepOnly : [],
        answeredEnv: Array.isArray(layerCtx.answeredEnv) ? layerCtx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile),
        toldTracked: ctx.agentsAsked ? [...new Set([...layerCtx.agentRecord.toldTracked, AGENTS_ASKED])].sort() : layerCtx.agentRecord.toldTracked,
        createdDirs: layerCtx.agentRecord.createdDirs,
        cursorRules: layerCtx.cursorRules ?? stampLayer.readCursorRules(ctx.stampFile),
    });
    // W1: after the stamp, which this run writes whole from its own ledger - a row dropped before it would come back.
    // A variables.json git tracks that this run does not write (variablesStep: a local-scope run) is the team's: each equal
    // value is named, none removed (3.12).
    const linkedChild = isLinkedChild(layerCtx);
    const noRepo = Boolean(layerCtx.versioning.advice && layerCtx.versioning.advice.noRepo);
    if (linkedChild || noRepo)
    {
        const own = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: layerCtx.dataInfo.root });
        if (linkedChild && (layerCtx.variablesFile || (fs.existsSync(own) && variables.tracked(own))))
            workspace.pruneChained(ctx.projectRoot, { env: ctx.env, log: (l) => log(ctx, `  ${l}`), write: Boolean(layerCtx.variablesFile), refuseTracked: ctx.args.scope === 'local' });
        // D3: the stack's own seed of the docs versioning, once the workspace answers it - or, outside any git repository, never
        // seeded (only a chosen value chains) - the same write rule.
        // No advice (the read failed) has no firm mark to judge the seed by: the remover waits for the next run.
        if (layerCtx.versioning.advice) workspace.pruneVersioningSeed(ctx.projectRoot, { env: ctx.env, advice: layerCtx.versioning.advice, log: (l) => log(ctx, `  ${l}`), write: Boolean(layerCtx.variablesFile), refuseTracked: ctx.args.scope === 'local',
            answeredEnv: Array.isArray(layerCtx.answeredEnv) ? layerCtx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile) });
        else if (variables.read(own).values[DOCS_VERSIONING_KEY] !== undefined) log(ctx, `  workspace: ${DOCS_VERSIONING_KEY} in ${path.relative(ctx.projectRoot, own).split(path.sep).join('/')} is left as it is - the docs versioning advice could not be read this run`);
    }

    if (ctx.args.action === 'install' || ctx.args.action === 'update') for (const l of workspace.ruleNotes({ projectRoot: ctx.projectRoot, env: ctx.env })) log(ctx, `  ${l}`);
    // The projects below take this run's excludes now, not at their own next run (workspace.js refreshBelow, 2026-11-10).
    // --print-plan returned before the stamp; a project with its switch off is left alone.
    if ((ctx.args.action === 'install' || ctx.args.action === 'update') && layerCtx.workspace && layerCtx.workspace.on && fs.existsSync(path.join(ctx.claudeDir, BRAND.stamp)))
    {
        try
        {
            // The keep's record writes wait for the run's lock to be released; the rows a parent sets aside are read after them.
            childKeep.writeBack(layerCtx.held ? layerCtx.held.rewrite : [], { top: ctx.projectRoot, log: (m: string) => log(ctx, m) });
            const aside = childKeep.asideRows(ctx.projectRoot, { env: ctx.env, dataRoot: ctx.dataInfo.root });
            workspace.refreshBelow({ projectRoot: ctx.projectRoot, env: ctx.env, log: (m: string) => log(ctx, m), warnUnignored: (root, file) => warnUnignoredLocal(root, file, { rt: ctx.rt, log: (m: string) => log(ctx, m) }), release: ctx.args.action === 'update' ? releaseVersion(ctx.resolved.dir) : '', compare: compareVersions, aside });
        }
        catch (e) { note(ctx, `workspace: the refresh of the projects below stopped - ${(e as Error).message}`); }
        // After the re-link: the keys that hide each child's copy of a skill this root links are read as the run leaves the children.
        try { if (childHide.syncSkillKeys(layerCtx as unknown as CtxFor<typeof childHide.syncSkillKeys>).created) warnUnignoredLocal(ctx.projectRoot, path.join(ctx.claudeDir, 'settings.local.json'), layerCtx); }
        catch (e) { note(ctx, `workspace: the skillOverrides keys for the projects below could not be written - ${(e as Error).message}`); }
    }

    // After every settings write of the run: an update from an older release leaves the shared settings.json as `{}`.
    settings.dropEmptySharedSettings({ file: path.join(ctx.claudeDir, 'settings.json'), tracked: (at) => gitTracks(layerCtx, at), log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m) });

    summarise(layerCtx, ctx.failures);
    // A1 (R10): the same line the SessionStart hook says, from the same pure function - a node that one `nvm uninstall` removes.
    if (ctx.args.action === 'install' || ctx.args.action === 'update')
    {
        const nvmLine = nvmPathWarning({ execPath: process.execPath, pathEnv: ctx.env.PATH, home: ctx.home, platform: process.platform, exists: fs.existsSync });
        if (nvmLine) log(ctx, `  ${nvmLine}`);
    }
    if (ctx.args.action === 'install' || ctx.args.action === 'update') for (const line of [layerCtx.report.line(TOP_REL), ...(layerCtx.report.changedSessionItems() ? [layerCtx.report.changedOnly(CURSOR_REPORT_KIND) ? NEW_CURSOR_SESSION_LINE : NEW_SESSION_LINE] : [])]) log(ctx, line);
}
