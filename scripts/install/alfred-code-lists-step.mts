// The step that settles what a run works on: the lists, the workspace above, each kind's home, the records and the selection.
// Each function takes the context of one main call; nothing here outlives the call.
import fs from 'node:fs';
import path from 'node:path';
import * as selection from './selection.mts';
import * as copy from './copy.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { recordView } from './records.mts';
import * as nativeRules from './native-rules.mts';
import { createReport } from './report.mts';
import * as workspace from './workspace.mts';
import * as links from './links.mts';
import { chainValueOf, effectiveVersioning } from './versioning/effects.mts';
import { HELD_SOURCES } from './versioning/constants.mts';
import * as agentFolders from './agent-folders/effects.mts';
import { readJson } from './json-file.mts';
import type { Home, LinkRow, PrepareArgs } from './alfred-code-types.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { flatSeatRecords, ruleClaim, skillTest } from './alfred-code-copy.mts';
import { KINDS, lineOfLink, log, note, takeDefault, unmarked } from './alfred-code-steps.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { readTextOrNull } from '../core/disk-reads.mts';

type StampedLibrary = Partial<NonNullable<ReturnType<typeof stampLayer.readLibrary>>>;

/** Fills the context with the lists, the homes, the records and the selection the later steps read. */
export function listsStep(ctx: InstallerContext): void
{
    const writes = !ctx.args.printPlan && ctx.args.action !== 'uninstall';
    startLists(ctx);
    joinWorkspace(ctx, writes);
    ctx.agentRecord = writes ? agentFolderPass(ctx) : { toldTracked: [], createdDirs: [], failed: [], failedWant: {} };
    const stamped: StampedLibrary = (ctx.stampFile && stampLayer.readLibrary(ctx.stampFile)) || {};
    settleHomes(ctx, writes, stamped);
    settleRules(ctx, writes, stamped);
    readRecords(ctx);
    settleSelection(ctx);
}

// The lists as the manifest ships them, with the answers and the --add and --drop lines the later steps narrow them by.
function startLists(ctx: InstallerContext): void
{
    ctx.lists = {
        skills: ctx.manifest.skills, agents: ctx.manifest.agents, rules: ctx.manifest.rules,
        hooks: ctx.manifest.hooks, plugins: ctx.manifest.plugins, mcps: ctx.manifest.mcps,
    };
    ctx.picked = null;
    // On --installed-only, what the user PICKED: the stamp records that, never everything the enabled entries carry, or the
    // next closure would run over items no one picked.
    ctx.stampPicks = null;
    ctx.carriedPicks = null;
    // The whole listing, read once: the read-back, --plan-out and a --drop's disable all use it.
    ctx.listing = null;
    // The stack entries a --drop took out of the plugin set, which the plugins layer disables.
    ctx.dropEntries = [];
    ctx.leftOut = [];
    ctx.always = readJson(path.join(ctx.resolved.dir, 'meta', 'recommendations.json')).always || {};
    // The off-state surfaces this run may write back; a read-back answers only what it found evidence of.
    ctx.answered = { hooks: true, agents: true };
    // A former stack pick is dropped here, once per run, and never touched on the machine.
    ctx.formerSaid = new Set<string>();
    // A skill or seat a release renamed is read under its new name wherever an older
    // install or a caller names it the old way - the stamp's picks, a disk copy, a seat deny (in
    // readBack) and these selection lines - with one line per rename per run.
    // `owed`: a rename is recorded where it is met and said once - by the prune of its old file, else by the flush after the layers.
    ctx.renaming = { renamed: ctx.manifest.renamed, log: (m: string) => log(ctx, m), said: new Set<string>(), owed: new Map<string, string>() };
    ctx.args.add = selection.renameLines(selection.dropFormerPicks({ lines: ctx.args.add, log: (m: string) => log(ctx, m), said: ctx.formerSaid }), ctx.renaming);
    ctx.args.drop = selection.renameLines(ctx.args.drop, ctx.renaming);
}

// The workspace chain above the project, this project's ignores and own lines, and the parent's set.
function joinWorkspace(ctx: InstallerContext, writes: boolean): void
{
    // The run's own old record converts before the workspace pass reads it, whatever the switch says: the conversion carries
    // every value.
    if (writes) workspace.convertOwn({ projectRoot: ctx.projectRoot, env: ctx.env, dataRoot: ctx.dataInfo.root, log: (m) => log(ctx, `  ${m}`) });
    ctx.wsPrep = workspace.prepare({ projectRoot: ctx.projectRoot, env: ctx.env, args: ctx.args, sourceDir: ctx.resolved.dir, rt: ctx.rt, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m), dataRoot: ctx.dataInfo.root, manifest: ctx.manifest as unknown as NonNullable<PrepareArgs['manifest']> });
    // A linked child whose chain holds a docs versioning is not reseeded - the stack's own local seed leaves through the remover.
    if (ctx.wsPrep.on && ctx.wsPrep.members.length && chainValueOf(ctx.projectRoot, ctx.env, []) !== undefined) ctx.docsReseed = null;
}

// The agent-folder pass, with the docs versioning every rank but the carry gives: the carry exists only after docsRootStep.
function agentFolderPass(ctx: InstallerContext): ReturnType<typeof agentFolders.apply>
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
    return agentFolders.apply({ projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, scope: ctx.args.scope, log: (m: string) => log(ctx, m), rt: ctx.rt,
        told: ctx.stampFile ? stampLayer.readToldTracked(ctx.stampFile) : [], created: ctx.stampFile ? stampLayer.readCreatedDirs(ctx.stampFile) : [] }, { versioning: ctx.agentsDoubt === 'git' ? null : early, cursor: ctx.agents.cursor,
        cursorDirLater: Object.keys(stampLayer.readCursorRules(ctx.stampFile || null)).length > 0 });
}

// Each kind's home: the store where git cannot commit a link, else .claude/<kind>. The stamped copies move in here, before
// the read-back looks for them.
function settleHomes(ctx: InstallerContext, writes: boolean, stamped: StampedLibrary): void
{
    const say = (m: string) => log(ctx, m);
    ctx.homes = { skills: links.homeOf(ctx.projectRoot, 'skills', { rt: ctx.rt, write: writes }), agents: links.homeOf(ctx.projectRoot, 'agents', { rt: ctx.rt, write: writes }) };
    // What this run's writers add, update, remove or keep as the user's own (report.mts), and the user's-file lines already said.
    ctx.report = createReport();
    ctx.said = new Set<string>();
    if (writes) links.syncLinks({ projectRoot: ctx.projectRoot, prior: (ctx.stampFile ? stampLayer.readLinks(ctx.stampFile) : []).filter((e) => (ctx.homes[e.path.split('/')[0] ?? ''] as Home).state === 'visible'), rt: ctx.rt, log: say, said: ctx.said, report: ctx.report });   // a scope move: links become copies before any write follows one
    // An older install held each agent as a flat `<name>.md`: at a recorded hash, or holding the stack's own text, it moves into a
    // folder; any other is the user's. A second pass, once the selection is known, takes a seat this run picks where git sees the folder.
    ctx.flatSeats = writes ? flatSeatRecords({ stampFile: ctx.stampFile, priorLedger: ctx.priorLedger, sourceDir: ctx.resolved.dir }) : null;
    if (ctx.flatSeats) links.migrateFlatAgents({ projectRoot: ctx.projectRoot, home: ctx.homes.agents, hashes: ctx.flatSeats.hashes, names: ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), isStacks: ctx.flatSeats.isStackText, log: say, said: ctx.said, report: ctx.report });
    for (const k of writes ? KINDS : [])
    {
        const rows = Object.keys((ctx.priorLedger && ctx.priorLedger.files) || {}).filter((r) => r.startsWith(`${k}/`)).map((r) => r.slice(k.length + 1).replace(/\.md$/, ''));
        if (links.moveIn({ projectRoot: ctx.projectRoot, kind: k, names: [...Object.keys(stamped[k] || {}), ...rows], home: ctx.homes[k], log: say }).failed.length) ctx.homes[k] = { ...ctx.homes[k], dir: path.join(ctx.claudeDir, k), store: false };
    }
    [ctx.skillsDir, ctx.agentsDir] = [ctx.homes.skills.dir, ctx.homes.agents.dir];
}

// The library rules' folder: the store, which the loader sends, or .claude/rules this run where the store cannot be used.
function settleRules(ctx: InstallerContext, writes: boolean, stamped: StampedLibrary): void
{
    ctx.rulesDir = links.storeOf(ctx.projectRoot, 'rules');
    ctx.heldTwice = [];   // stamped rules whose edited, unmarked .claude copy stays beside the store's
    if (!writes)
    {
        if (!fs.statSync(ctx.rulesDir, { throwIfNoEntry: false })?.isDirectory()) ctx.rulesDir = path.join(ctx.claudeDir, 'rules');
        return;
    }
    let made = true;
    try { fs.mkdirSync(ctx.rulesDir, { recursive: true }); } catch (err) { made = false; log(ctx, `  !! rules stay in .claude this run: ${(err as NodeJS.ErrnoException).code}`); }
    const claimed = ruleClaim({ manifest: ctx.manifest, source: ctx.resolved, claudeDir: ctx.claudeDir, rulesDir: path.join(ctx.claudeDir, 'rules'), stampFile: ctx.stampFile, legacyUnstamped: ctx.legacyUnstamped });
    const names = [...new Set([...Object.keys(stamped.rules || {}), ...ctx.manifest.rules.map((f) => f.replace(/\.md$/, '')).filter(claimed)])].filter((n: string) => unmarked(ctx, n));
    if (!made || links.moveIn({ projectRoot: ctx.projectRoot, kind: 'rules', names, home: { store: true, dir: ctx.rulesDir }, log: (m: string) => log(ctx, m) }).failed.length)
        ctx.rulesDir = path.join(ctx.claudeDir, 'rules');
    // Held twice: at its stamped hash the .claude copy goes; an edited one stays - writeNativeRules names it.
    else for (const [n, h] of Object.entries(stamped.rules || {}))
    {
        const at = path.join(ctx.claudeDir, 'rules', `${n}.md`);
        if (!fs.existsSync(path.join(ctx.rulesDir, `${n}.md`)) || !fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() || nativeRules.hasMarker(readTextOrNull(at))) continue;
        if (library.hashItem(at) === h) { fs.unlinkSync(at); ctx.report.remove('rule', n); }
        else ctx.heldTwice.push(n);
    }
}

// What the last run recorded: its links, the parent a joined child links from, and the stack's own copies.
function readRecords(ctx: InstallerContext): void
{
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
}

// Where the selection comes from: the --selection file, the read-back of this install, or the recommended default.
function settleSelection(ctx: InstallerContext): void
{
    ctx.userAdds = [...ctx.args.add];
    ctx.userDrops = [...ctx.args.drop];
    // This run's own read-back could not see the stack's plugin rows (selection.readBack `blind`).
    ctx.readBlind = false;
    ctx.installedBefore = null;
    // No --selection, no --installed-only and no --all: a project with no install yet gets what init would recommend (the
    // baseline plus its detected stacks); one that already holds an install is refreshed as it is, never widened to the library.
    ctx.defaultText = null;
    ctx.defaultStacks = [];
    ctx.defaultEvidence = [];
    ctx.defaultSurface = false;
    const noSelectionGiven = !ctx.args.installedOnly && !ctx.args.selection && !ctx.args.all && ctx.args.action !== 'uninstall';
    // A stamp whose read-back then finds nothing installed (alfred-code-command.mts) is no install to keep: it takes the default too.
    ctx.keptByDefault = noSelectionGiven && Boolean(ctx.stampFile || ctx.legacyUnstamped);
    if (ctx.keptByDefault) ctx.args.installedOnly = true;
    else if (noSelectionGiven) takeDefault(ctx);
}
