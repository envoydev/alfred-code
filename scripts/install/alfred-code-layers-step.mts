// The step that runs: the retired names due, the layers, the links and the stamp, then what follows the stamp.
// Each function takes the context of one main call; nothing here outlives the call.
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions } from './source.mts';
import { hookName } from './manifest.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import { readRetiredPlugins } from '../plugin-placement.mts';
import * as pinsLayer from './pins.mts';
import * as stampLayer from './stamp-command.mts';
import { nvmPathWarning } from './node-path.mts';
import { NEW_CURSOR_SESSION_LINE, NEW_SESSION_LINE, TOP_REL } from './report-constants.mts';
import { REPORT_KIND as CURSOR_REPORT_KIND } from './cursor-rules/constants.mts';
import { installedPaths } from './old-name-hold/installed.mts';
import * as workspace from './workspace.mts';
import * as childKeep from './child-keep.mts';
import * as childHide from './child-hide.mts';
import * as links from './links.mts';
import * as variables from './variables.mts';
import { KEY as DOCS_VERSIONING_KEY } from './versioning/constants.mts';
import { BRAND } from './brand.mts';
import type { Ctx, CtxFor, LinkRow, StampArgs } from './alfred-code-types.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { HOOK_ENGINES, HOOK_MODULES } from './alfred-code-lists.mts';
import { runLayers } from './alfred-code-layers.mts';
import { isLinkedChild } from './alfred-code-variables.mts';
import { secretsRecord, secretsStep } from './alfred-code-secrets.mts';
import { droppedKeep, gitTracks, rehashKind, retiredCopiesPruned } from './alfred-code-copy.mts';
import { carryRecords, nameUsersItems, withoutForeign } from './alfred-code-copy-2.mts';
import { stoodDownRecord } from './alfred-code-mcps.mts';
import { warnUnignoredLocal } from './alfred-code-hooks.mts';
import { ledgerOf, pinFiles, pruneDroppedCopies, stampPickLists, summarise } from './alfred-code-ledger.mts';
import { releaseVersion } from './release-version.mts';
import { copied, flatHere, KINDS, log, note, plain, readMarkets, stillHeld, storeList } from './alfred-code-steps.mts';
import { moveAside } from './move-aside.mts';
import { AGENTS_ASKED } from './agents-read.mts';
import { relPosix } from '../core/paths.mts';

/** Runs the layers over the settled context, links and stamps the result, then prints the closing lines. */
export function layersAndStamp(ctx: InstallerContext): void
{
    const say = (m: string) => log(ctx, m);
    takeOwnFlatSeats(ctx);
    // An own copy the user said yes to take over goes to the backup before any layer reads the folder, so the run installs the stack's.
    moveAside(ctx, ctx.args.moveAside);
    const layerCtx = layersContext(ctx, retiredDue(ctx));
    // The store's rename: the retired copies this same update prunes are judged by its own prune test.
    const pruned = retiredCopiesPruned(layerCtx);
    const stackFiles = installedPaths({
        hooks: [...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0] ?? '')), ...pruned.hooks], engines: HOOK_ENGINES, modules: HOOK_MODULES,
        skills: ctx.manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''), agents: ctx.manifest.agents, rules: [...ctx.manifest.rules, ...pruned.rules],
    });
    const secrets = secretsStep({ projectRoot: ctx.projectRoot, info: ctx.dataInfo, log: say, stackFiles });
    const pinSnapshot = ctx.args.keepPins
        ? pinsLayer.snapshotPins({ files: pinFiles(layerCtx), log: say })
        : null;
    removeDroppedCopies(ctx, layerCtx);
    runLayers(layerCtx);

    if (pinSnapshot)
    {
        pinsLayer.restorePins({ snapshot: pinSnapshot, files: pinFiles(layerCtx), log: say });
        // A restored pin lands after copyLibrary hashed the agent, so the next check would read a kept pin as drift.
        rehashKind(layerCtx.library && layerCtx.library.agents, ctx.agentsDir);
    }
    if (layerCtx.routes.skills) carryRecords(layerCtx);

    pruneDroppedCopies(layerCtx);
    const secretsAt = secretsRecord(layerCtx, secrets);
    const linkRecord = linkItems(ctx, layerCtx);
    nameUsersItems(layerCtx, linkRecord);
    stampRun(ctx, layerCtx, linkRecord, secretsAt);
    pruneChainValues(ctx, layerCtx);

    const installs = ctx.args.action === 'install' || ctx.args.action === 'update';
    if (installs)
    {
        for (const l of workspace.ruleNotes({ projectRoot: ctx.projectRoot, env: ctx.env })) log(ctx, `  ${l}`);
        refreshProjectsBelow(ctx, layerCtx);
    }

    // After every settings write of the run: an update from an older release leaves the shared settings.json as `{}`.
    settings.dropEmptySharedSettings({ file: path.join(ctx.claudeDir, 'settings.json'), tracked: (at) => gitTracks(layerCtx, at), log: say, note: (m: string) => note(ctx, m) });

    summarise(layerCtx, ctx.failures);
    if (installs) closingLines(ctx, layerCtx);
}

// A seat this run picks whose flat file in `.claude/agents` nothing recorded, on a stamp with no ledger and in a folder git sees:
// the copy the stack wrote before the ledger existed, so it moves to its folder and the run's own write takes its place. A
// stamp whose core carried the seats never had a stack copy on disk, so a flat file there is the user's.
function takeOwnFlatSeats(ctx: InstallerContext): void
{
    if (!ctx.flatSeats || ctx.homes.agents.store || ctx.flatSeats.ledgerHeld || stampLayer.readSeatsRoute(ctx.stampFile) === 'plugin') return;
    links.migrateFlatAgents({ projectRoot: ctx.projectRoot, home: ctx.homes.agents, hashes: ctx.flatSeats.hashes, names: ctx.lists.agents.map((f) => f.replace(/\.md$/, '')), isStacks: (name, file) => file === flatHere(ctx, name), log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report });
}

interface RetiredDue { retiredMcpsDue: string[]; legacyMcpsDue: string[] }

// The server names this run prunes: what a release retired, and the old names a rename left behind.
function retiredDue(ctx: InstallerContext): RetiredDue
{
    // What a release retired from the MCP catalog and this run still prunes: the first update past
    // a retirement only (mcp.dueRetired) - after it, the name is the user's add-back registration.
    const versionDue = mcp.dueRetired({
        names: ctx.manifest.retired.mcps, rows: readRetiredPlugins(ctx.resolved.dir),
        lastVersion: stampLayer.readVersion(ctx.stampFile), compare: compareVersions,
    });
    // ... and the names the renames left behind, on the first update past their successor's retirement (mcp.dueLegacy).
    const legacyMcpsDue = mcp.dueLegacy({
        renamed: ctx.manifest.renamed.mcps, rows: readRetiredPlugins(ctx.resolved.dir),
        lastVersion: stampLayer.readVersion(ctx.stampFile), compare: compareVersions,
    });
    // At project scope the ledger answers exactly - a retired name's .mcp.json entry is pruned only
    // when the last run recorded it and nobody changed it since; the version gate is the fallback
    // for a stamp with no ledger, and for a name the file does not hold. An edited entry stays due on
    // the version gate, so retireMcps names it once with its remove command instead of keeping it silently.
    // At local and user scope the account file answers the same way: a name the ledger records there stays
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
    return { retiredMcpsDue, legacyMcpsDue };
}

// The context the layers run on, out of the one main settled.
function layersContext(ctx: InstallerContext, { retiredMcpsDue, legacyMcpsDue }: RetiredDue): Ctx
{
    const {
        args, compactHeld, env, cliEnv, cli, rt, manifest, lists, routes, projectRoot, claudeDir, skillsDir, agentsDir, rulesDir, homes, child,
        configDir, mcpFile, home, stampFile, hasClaude, claudeBroken, picked, answered, dropEntries, cliScope, refreshed, routeKeyWrite, market,
        marketSeen, leavingLocal, docsReseed, legacyUnstamped, dataInfo, heldTwice, report, said, agentRecord, renaming, accountFile, backupDirs,
        records, userAdds, installedBefore, agents, agentsTeam, agentsMine, agentsServed, agentsOwnHeld, agentsUnread, nameHold, agentsDoubt,
        heldUnread, answeredEnv,
    } = ctx;
    // The fields the steps fill in (library, held, versioning, respelledSeeds) are set before the step that reads them; the one cast is here.
    const ctxInit: Omit<Ctx, 'library' | 'held' | 'versioning' | 'respelledSeeds'> = {
        args, compactHeld, env, cliEnv, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m), plain: (m: string) => plain(ctx, m), cli, rt, source: ctx.resolved, manifest, lists, routes,
        projectRoot, claudeDir, skillsDir, agentsDir, rulesDir, homes, child, configDir, mcpFile, home, stampFile,
        hasClaude, claudeBroken, picked, defaultPicked: ctx.defaultText !== null, answered, dropEntries, cliScope, refreshed, routeKeyWrite,
        market, marketSeen, readMarkets: () => readMarkets(ctx), retiredMcpsDue, leavingLocal, docsReseed, ledger: ctx.priorLedger, legacyUnstamped,
        dataInfo, heldTwice, report, said, agentRecord, renaming,
        // The MCP plugin and server names the renames left behind (manifest `renamed.mcps`), and the ones this run prunes.
        legacyMcps: mcp.renamedFrom(ctx.manifest.renamed.mcps), legacyMcpsDue,
        // What this run took out of the servers an earlier release shipped, said once at the end of the retire step.
        retiredServers: { removed: [], backs: new Map(), projectPruned: false },
        // The account file a user- or local-scope registration lives in, the registrations
        // read from each scope (once per run), and the names kept as another server's.
        accountFile, backupDirs,
        mcpRegs: {}, mcpForeign: new Map(), mcpSaid: new Set(),
        // The deniedMcpServers entries an earlier release wrote (the stamp's mcp-denied: line).
        mcpDenied: { prior: stampLayer.readMcpDenied(ctx.stampFile), now: null },
        // What the full copy route switched off here - the stamp's record, this run's
        // own stand-down, and what a switch back could not enable yet.
        standDown: { prior: stampLayer.readStoodDown(ctx.stampFile), now: [], owed: null },
        // The skills a same-named project folder kept from this run - never recorded as the stack's picks.
        foreignSkills: new Set(),
        foreignSeats: new Set(),
        records, skillTest: ctx.skillCheck,
        // The instruction file's name: this run's answer (--instructions-file), else the stamp's, else AGENTS.md.
        instructionsAnswer: ctx.args.instructionsFile || stampLayer.readInstructionsAnswer(ctx.stampFile),
        instructionsKind: ctx.args.instructionsFile || stampLayer.readInstructionsFile(ctx.stampFile),
        // Workspace layering: prepare's answer, this run's own --add lines, and whether its read-back was blind.
        workspace: ctx.wsPrep, userAdds, workspaceBlind: ctx.readBlind, installedBefore,
        // The run's choice of agents, and the answered keys it already holds (agents-step.mts).
        agents, agentsTeam, agentsMine, agentsServed, agentsOwnHeld, agentsUnread, nameHold, agentsDoubt, heldUnread, ...(ctx.answeredEnv ? { answeredEnv } : {}),
    };
    return ctxInit as Ctx;
}

// The copies of the items this run's --drop took out.
function removeDroppedCopies(ctx: InstallerContext, layerCtx: Ctx): void
{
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
}

// The links of the run's items, in the shape the stamp records.
function linkItems(ctx: InstallerContext, layerCtx: Ctx): LinkRow[]
{
    // Every item in a store is wanted; a kind git sees is wanted by what this run copied, so its line is said.
    const keptOnly = new Set(layerCtx.held ? layerCtx.held.keepOnly : []);
    const want = KINDS.flatMap((k) => (ctx.homes[k].store ? [...new Set([...storeList(ctx, k), ...(ctx.child && ctx.child.linked[k] ? copied(ctx, layerCtx, k) : [])])] : ['visible', 'unknown'].includes(ctx.homes[k].state) ? copied(ctx, layerCtx, k) : []).filter((name) => !keptOnly.has(`${k.slice(0, -1)} ${name}`)).map((name) => ({ kind: k, name })));
    // What the run links into the root's own .claude/skills: the skills a child may also list, which the root then hides (child-hide.mts).
    layerCtx.linkedSkills = want.filter((w) => w.kind === 'skills').map((w) => w.name);
    return links.syncLinks({ projectRoot: ctx.projectRoot, members: ctx.child ? ctx.wsPrep.members : [], want, prior: ctx.recorded, keep: !ctx.wsPrep.on, rt: ctx.rt, log: (m: string) => log(ctx, m), said: ctx.said, report: ctx.report, pruneDangling: true });
}

// The stamp of this run: what it installed, what it manages, and each record of the last stamp no step of this run replaced.
function stampRun(ctx: InstallerContext, layerCtx: Ctx, linkRecord: LinkRow[], secretsAt: ReturnType<typeof secretsRecord>): void
{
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
}

// Takes out of this project's variables what the workspace above answers. It runs after the stamp, which is written whole from
// the run's own ledger: a row dropped before it would come back.
function pruneChainValues(ctx: InstallerContext, layerCtx: Ctx): void
{
    // A variables.json git tracks that this run does not write (variablesStep: a local-scope run) is the team's: each equal
    // value is named, none removed.
    const linkedChild = isLinkedChild(layerCtx);
    const noRepo = Boolean(layerCtx.versioning.advice && layerCtx.versioning.advice.noRepo);
    if (!linkedChild && !noRepo) return;
    const own = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: layerCtx.dataInfo.root });
    if (linkedChild && (layerCtx.variablesFile || (fs.existsSync(own) && variables.tracked(own))))
        workspace.pruneChained(ctx.projectRoot, { env: ctx.env, log: (l) => log(ctx, `  ${l}`), write: Boolean(layerCtx.variablesFile), refuseTracked: ctx.args.scope === 'local' });
    // The stack's own seed of the docs versioning, once the workspace answers it - or, outside any git repository, never
    // seeded (only a chosen value chains) - the same write rule.
    // No advice (the read failed) has no firm mark to judge the seed by: the remover waits for the next run.
    if (layerCtx.versioning.advice) workspace.pruneVersioningSeed(ctx.projectRoot, { env: ctx.env, advice: layerCtx.versioning.advice, log: (l) => log(ctx, `  ${l}`), write: Boolean(layerCtx.variablesFile), refuseTracked: ctx.args.scope === 'local',
        answeredEnv: Array.isArray(layerCtx.answeredEnv) ? layerCtx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile) });
    else if (variables.read(own).values[DOCS_VERSIONING_KEY] !== undefined) log(ctx, `  workspace: ${DOCS_VERSIONING_KEY} in ${relPosix(ctx.projectRoot, own)} is left as it is - the docs versioning advice could not be read this run`);
}

// The projects below take this run's excludes, links and skill keys now, not at their own next run. A project whose workspace
// switch is off is left alone.
function refreshProjectsBelow(ctx: InstallerContext, layerCtx: Ctx): void
{
    const say = (m: string) => log(ctx, m);
    if (!layerCtx.workspace || !layerCtx.workspace.on || !fs.existsSync(path.join(ctx.claudeDir, BRAND.stamp))) return;
    try
    {
        // The keep's record writes wait for the run's lock to be released; the rows a parent sets aside are read after them.
        childKeep.writeBack(layerCtx.held ? layerCtx.held.rewrite : [], { top: ctx.projectRoot, log: say });
        const aside = childKeep.asideRows(ctx.projectRoot, { env: ctx.env, dataRoot: ctx.dataInfo.root });
        workspace.refreshBelow({ projectRoot: ctx.projectRoot, env: ctx.env, log: say, warnUnignored: (root, file) => warnUnignoredLocal(root, file, { rt: ctx.rt, log: say }), release: ctx.args.action === 'update' ? releaseVersion(ctx.resolved.dir) : '', compare: compareVersions, aside });
    }
    catch (e) { note(ctx, `workspace: the refresh of the projects below stopped - ${(e as Error).message}`); }
    // After the re-link: the keys that hide each child's copy of a skill this root links are read as the run leaves the children.
    try { if (childHide.syncSkillKeys(layerCtx as unknown as CtxFor<typeof childHide.syncSkillKeys>).created) warnUnignoredLocal(ctx.projectRoot, path.join(ctx.claudeDir, 'settings.local.json'), layerCtx); }
    catch (e) { note(ctx, `workspace: the skillOverrides keys for the projects below could not be written - ${(e as Error).message}`); }
}

// The last lines of an install or update: the node path warning, then the report. The SessionStart hook says the same warning
// from the same function.
function closingLines(ctx: InstallerContext, layerCtx: Ctx): void
{
    const nvmLine = nvmPathWarning({ execPath: process.execPath, pathEnv: ctx.env.PATH, home: ctx.home, platform: process.platform, exists: fs.existsSync });
    if (nvmLine) log(ctx, `  ${nvmLine}`);
    log(ctx, layerCtx.report.line(TOP_REL));
    if (layerCtx.report.changedSessionItems()) log(ctx, layerCtx.report.changedOnly(CURSOR_REPORT_KIND) ? NEW_CURSOR_SESSION_LINE : NEW_SESSION_LINE);
}
