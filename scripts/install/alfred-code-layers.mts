// The installer command's run steps, called in order by runLayers: versioning, ignores, variables and the docs root.
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions } from './source.mts';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as dataRoot from '../../stack/mcp/data-root.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as docs from './docs.mts';
import { CORE } from '../plugin-placement.mts';
import * as seeds from './seeds.mts';
import * as stampLayer from './stamp-command.mts';
import * as library from './library.mts';
import { removePath } from './remove-path.mts';
import * as uninstallLayer from './uninstall-command.mts';
import * as workspace from './workspace.mts';
import * as variables from './variables.mts';
import { convertVariables } from './variables-convert-step.mts';
import { renamedRows } from './variables-convert.mts';
import * as modes from './modes.mts';
import * as memoryDir from './memory-dir.mts';
import { effectiveVersioning, ownVersioningLine } from './versioning/effects.mts';
import { normaliseValue } from './versioning/rank.mts';
import * as agentFolders from './agent-folders/effects.mts';
import { TUNING_LEFT } from './agents-step.mts';
import { passDiffers } from './agents-mine.mts';
import { HELD_SOURCES, KEY as DOCS_VERSIONING_KEY, staleSeedNotice } from './versioning/constants.mts';
import { readJson } from './json-file.mts';
import { BRAND } from './brand.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { rewriteOwnLine } from '../git-hygiene-command.mts';
import { findFiles } from '../agents-md-check-command.mts';
import type { Ctx, CtxFor, EnvRow } from './alfred-code-types.mts';
import { dataRootLayer } from './alfred-code-secrets.mts';
import { readOrNull, gitTracks, gitIgnores } from './alfred-code-copy.mts';
import { installSkillsAndAgents, installPlugins } from './alfred-code-copy-2.mts';
import { retireMcps, retiredServersStep } from './alfred-code-mcps.mts';
import { forgeCliStep, installHooksAndRules, warnUnignoredLocal } from './alfred-code-hooks.mts';
import { releaseVersion, ledgerPath } from './alfred-code-ledger.mts';

// The clone's own exclude file, when the project is a git checkout - a re-include there follows a rename too.
function excludeFileOf(ctx: Ctx): string[]
{
    try
    {
        const rel = String(ctx.rt.execCommand('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: ctx.projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        return rel ? [path.resolve(ctx.projectRoot, rel)] : [];
    }
    catch { return []; }
}

// Claude Code's own tuning (the modes refresh) is written only where Claude Code is served. Left out, the keys an earlier run
// wrote stay as they are and are named once, through the `tuning-left:claude` told-tracked entry; served again, the entry goes.
// The refresh follows what this machine is served; the entry is the team's, so a developer's own differing value neither reads nor
// changes it, and names the tuning on each run. Over an unread team file the entry is kept too.
function modesStep(ctx: Ctx): void
{
    const told = ctx.agentRecord.toldTracked;
    const differ = passDiffers(ctx).claude;
    const setTold = (next: string[]): void => { ctx.agentRecord = { ...ctx.agentRecord, toldTracked: [...new Set(next)].sort() }; };
    const dropTold = (): void => { if (!differ && !ctx.agentsUnread && told.includes(TUNING_LEFT)) setTold(told.filter((entry) => entry !== TUNING_LEFT)); };
    if (ctx.agentsServed.claude)
    {
        dropTold();
        // The window triggers live in the variables file: unread, only a --auto-compact answer is applied.
        if (!ctx.heldUnread || ctx.args.autoCompact) modes.refresh({ projectRoot: ctx.projectRoot, configDir: ctx.configDir, dataRoot: ctx.dataInfo.root, autoCompact: ctx.args.autoCompact, held: ctx.compactHeld, log: ctx.log });
        return;
    }
    const line = modes.tuningLeftLine(ctx.projectRoot);
    if (line === null) { dropTold(); return; }
    if (!differ && told.includes(TUNING_LEFT)) return;
    ctx.plain(`  ${line}`);
    if (!differ) setTold([...told, TUNING_LEFT]);
}

// An unedited `.claude/CLAUDE.md` seed: the file still holds what the ledger's CLAUDE.md row recorded (moveSeededClaudeMd's own test).
function isSeededClaudeMd(ctx: Ctx): boolean
{
    const row = (ctx.ledger && ctx.ledger.files && ctx.ledger.files['CLAUDE.md']) || '';
    return row !== '' && library.hashItem(path.join(ctx.projectRoot, '.claude', 'CLAUDE.md')) === row;
}

// The shell's own order. Every step depends on what the one before it left on disk.
export function runLayers(ctx: Ctx): void
{
    const { args } = ctx;
    // The tracked .mcp.json as the run found it: a retired registration's removal below keeps the rest in its order.
    const mcpBefore = mcp.snapshotMcp(ctx.mcpFile);
    bootstrapSource(ctx);
    installSkillsAndAgents(ctx);
    installPlugins(ctx);
    retireMcps(ctx);
    retiredServersStep(ctx, mcpBefore);
    forgeCliStep(ctx);
    // The generated rules moved off the `baseline-` prefix in 2.1.6: before anything re-stamps or reads them.
    selection.moveGeneratedRules({ projectRoot: ctx.projectRoot, log: ctx.log, note: ctx.note });
    docsRootStep(ctx);
    versioningStep(ctx);
    // Memory P3: a `--memory docs` that cannot be written here is unset before the settings pass writes the mode.
    try { memoryDir.gate(ctx as unknown as CtxFor<typeof memoryDir.gate>); }
    catch (err) { ctx.note(`docs memory could not be checked (${(err as Error).message}) - --memory docs is not applied this run`); if (ctx.args.memory === 'docs') ctx.args.memory = undefined; ctx.args.memoryCopy = false; }
    convertVariablesStep(ctx);
    variablesStep(ctx);
    dropOldScoringState(ctx);
    installHooksAndRules(ctx);
    // D5.3: each rename a read-back met whose old file no prune said is said here, once; a pick with no old file on disk gets its line now.
    if (ctx.renaming) selection.flushOwed({ owed: ctx.renaming.owed, said: ctx.renaming.said, log: ctx.log });
    // Mode commands v2: one writeModes call refreshes Claude Code's own two keys from the mode block the settings pass left.
    if (!ctx.args.printPlan) modesStep(ctx);
    if (workspace.workspaceStep(ctx as unknown as CtxFor<typeof workspace.workspaceStep>).created) warnUnignoredLocal(ctx.projectRoot, path.join(ctx.claudeDir, 'settings.local.json'), ctx);
    // Each project an older release would now misread, the records this run converted being workspace.json.
    for (const line of workspace.olderProjectLines({ conversions: workspace.takeConversions(), release: releaseVersion(ctx.source.dir), compare: compareVersions, env: ctx.env })) ctx.log(`  ${line}`);
    const docsPath = copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope);
    const dataIgnoreBefore = readOrNull(path.join(ctx.projectRoot, ...ctx.dataInfo.root.split('/'), '.gitignore'));
    // After the settings pass, so `docsPath` is the docs root that pass wrote; the versioning is the run's one ranked answer (`ctx.versioning`).
    ignoreStep(ctx, docsPath);
    // D4: the agent folders again with the final answer; it writes only on a change, and a link-home change waits for the next run.
    // Where git cannot say whose value `ctx.agents` holds, the folders are left as they are.
    if (!ctx.args.printPlan) ctx.agentRecord = agentFolders.apply({ projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, scope: ctx.args.scope, log: ctx.log, rt: ctx.rt,
        told: ctx.agentRecord.toldTracked, created: ctx.agentRecord.createdDirs }, { versioning: ctx.agentsDoubt === 'git' ? null : ctx.versioning.value, second: true, skip: ctx.agentRecord.failedWant, cursor: ctx.agents.cursor });
    if (!ctx.args.printPlan)
    {
        try { versioningNoticeStep(ctx, dataIgnoreBefore); }
        catch (err) { ctx.note(`the docs versioning notices could not be worked out (${(err as Error).message}) - none is said this run`); }
    }
    // Memory P3: docs mode's autoMemoryDirectory row, once the docs root and its versioning are final.
    try { memoryDir.step(ctx as unknown as CtxFor<typeof memoryDir.step>, docsPath, { warnUnignoredLocal: (c, file) => warnUnignoredLocal(c.projectRoot, file, ctx) }); }
    catch (err) { ctx.note(`the docs memory row in .claude/settings.local.json could not be checked (${(err as Error).message}) - the last run's row stands; re-run /alfred-code:update`); }
    memoryDir.staleLocalStep(ctx as unknown as CtxFor<typeof memoryDir.staleLocalStep>);
    // A hand-set root still waiting on update's ask moves nothing yet - its folders are re-laid out only once it is
    // the data root's (final review 2026-10-20b: the layout pass moved a team's flow/ and history/ by name).
    if (!ctx.docsRootPending)
    {
        // The engine this run copies (HOOK_ENGINES, from the snapshot - never this installer's own tree, which --source can
        // differ from): its text decides whether the docs-watch way back runs (docs.revertRecomputed). No text, no run.
        let engineText = null;
        try { engineText = fs.readFileSync(path.join(ctx.source.dir, 'stack', 'hooks', 'docs-command.mts'), 'utf8'); }
        catch { /* an unreadable engine keeps the way back dormant */ }
        docs.migrateDocsDomains({ projectRoot: ctx.projectRoot, docsPath, rules: selection.generatedRules(ctx.projectRoot), instructions: selection.instructionFiles(ctx.projectRoot), engineText, log: ctx.log });
        // After the .gitignore names the new folder, so a raw transcript copy never lands unignored.
        try { docs.migrateUsageReport({ projectRoot: ctx.projectRoot, docsPath, dataPath: ctx.dataInfo.root, log: ctx.log }); }
        catch (err) { ctx.note(`the usage report folder could not be renamed under ${docsPath} (${(err as Error).message}) - it stays as alfred-code-usage-report/`); }
        try { docs.migratePlans({ projectRoot: ctx.projectRoot, docsPath, rules: selection.generatedRules(ctx.projectRoot), instructions: selection.instructionFiles(ctx.projectRoot), log: ctx.log }); }
        catch (err) { ctx.note(`the folders under ${docsPath}/superpowers could not be moved up (${(err as Error).message}) - move each one to ${docsPath}/ by hand`); }
        // After migratePlans, so superpowers/plans/ reaches plans/ first; after the .gitignore step, so a nested history/
        // .gitignore of the stack's is gone before history/ moves into the data root's state/.
        // ab-C5: the tracked state files it names once go back into the stamp; a throw keeps the earlier record.
        try { ctx.untrackTold = docs.migrateLayout({ projectRoot: ctx.projectRoot, docsPath, dataPath: ctx.dataInfo.root, log: ctx.log, told: stampLayer.readUntrackTold(ctx.stampFile) }).untrackTold; }
        catch (err) { ctx.note(`the 2.8.0 folder layout could not be applied under ${docsPath} (${(err as Error).message}) - every file is back where it was; re-run /alfred-code:update`); }
        // After migrateLayout, whose general rows it reuses; a throw past its first step leaves a marker the next update
        // reads to finish the move (docs.migrateArchitecture, D9).
        try { docs.migrateArchitecture({ projectRoot: ctx.projectRoot, docsPath, dataPath: ctx.dataInfo.root, rules: selection.generatedRules(ctx.projectRoot), log: ctx.log }); }
        catch (err)
        {
            const failure = err as Error & { step?: number, cause?: Error };
            if (failure.step === 1) ctx.note(`the architecture docs could not be moved under ${docsPath}/awareness (${failure.message}) - every file is back where it was; re-run /alfred-code:update`);
            else ctx.note(`the architecture docs moved under ${docsPath}/awareness, but step ${failure.step || '?'} (${(failure.cause && failure.cause.message) || failure.message}) did not finish - re-run /alfred-code:update to finish it`);
        }
        // After migrateLayout, so the coverage doc already sits in quality/ when its watch learns it is not owned.
        try { docs.ensureQualityNotOwned({ projectRoot: ctx.projectRoot, docsPath, log: ctx.log }); }
        catch (err) { ctx.note(`quality/watch.json under ${docsPath} could not be updated (${(err as Error).message}) - add COVERAGE-QUALITY.md to its notOwned list by hand`); }
    }
    // The folders an older release wrote the session status to go now, not at the next session start; a root file under 25 h old stays for it.
    if (!ctx.args.printPlan) uninstallLayer.sweepSessionStatus({ projectRoot: ctx.projectRoot, dataRoot: ctx.dataInfo.root, log: ctx.log, note: ctx.note });
    // An update moves the seed an earlier release wrote as .claude/CLAUDE.md - only while it is still unedited, only while
    // the install works with AGENTS.md (on a CLAUDE.md answer that file already has the name the user picked), and only
    // when no name answer came this run: an answer renames through renameInstructionFiles below.
    const moveSeed = args.action === 'update' && ctx.instructionsKind === 'agents' && !args.instructionsFile;
    // A CLAUDE.md is git-tracked team content: what leaves Claude Code out for one developer, or leaves it unknown, renames none
    // of it (agents-step.mts).
    if (ctx.nameHold && (ctx.nameHold.answered || (moveSeed && isSeededClaudeMd(ctx)))) ctx.log(ctx.nameHold.line);
    if (moveSeed && !ctx.nameHold)
        ctx.stackAgentsMd = seeds.moveSeededClaudeMd({
            projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, ledgerHash: (ctx.ledger && ctx.ledger.files && ctx.ledger.files['CLAUDE.md']) || '',
            hash: library.hashItem, tracked: (at) => gitTracks(ctx, at),
            gitMv: (from, to) => ctx.rt.execCommand('git', ['mv', '--', from, to], { cwd: path.dirname(from), stdio: 'ignore' }),
            log: ctx.log, note: ctx.note,
        }) === 'moved';
    // The name question's answer (init's, configure's and update's --instructions-file): each file of the other name is
    // renamed, a part's own included (seeds.mts says why), unless a root or .claude/ file already carries the answer - before
    // the place move below, so a renamed file travels too.
    if (args.instructionsFile)
    {
        const renamed = seeds.renameInstructionFiles({
            // Over an unread team file, or one git cannot speak for, Claude Code may be left out, so no CLAUDE.md moves.
            projectRoot: ctx.projectRoot, kind: args.instructionsFile, keepClaude: ctx.agentsUnread || ctx.agentsDoubt === 'git' || !ctx.agents.claude,
            seedClaude: !ctx.agentsUnread && ctx.agentsDoubt !== 'git' && isSeededClaudeMd(ctx),
            tracked: (at) => gitTracks(ctx, at), ignoreFiles: excludeFileOf(ctx), parts: instructionParts(ctx),
            gitMv: (from, to) => ctx.rt.execCommand('git', ['mv', '--', from, to], { cwd: path.dirname(from), stdio: 'ignore' }),
            log: ctx.log, note: ctx.note,
        });
        // The renamed seed stays the stack's: its ledger row follows the new name (seeds.seedRowAfterRename says why).
        const files = ctx.ledger && ctx.ledger.files;
        if (renamed.length && files && files['AGENTS.md'])
            files['AGENTS.md'] = seeds.seedRowAfterRename(files['AGENTS.md'], ledgerPath(ctx, 'AGENTS.md'));
        // A 2.1.6 seed under its CLAUDE.md row, renamed on an `agents` answer, is the seed under its new name - taken over
        // as moveSeededClaudeMd's move takes it while unedited, so it is refreshed, ledgered and uninstalled; without this
        // the answer skipped that move and the seed passed to the project unsaid (review 2026-10-23).
        else if (files && files['CLAUDE.md'] && args.instructionsFile === 'agents' && renamed.includes('.claude/CLAUDE.md -> .claude/AGENTS.md'))
        {
            const row = seeds.seedRowAfterRename(files['CLAUDE.md'], path.join(ctx.projectRoot, '.claude', 'AGENTS.md'));
            if (row !== files['CLAUDE.md']) { files['AGENTS.md'] = row; delete files['CLAUDE.md']; ctx.stackAgentsMd = true; }
        }
    }
    // The place question's answer (init's and configure's --instructions-at): each instruction file at the other place
    // moves - after the renames above, so a renamed seed travels too, and before a seed is laid down there.
    if (args.instructionsAt)
        seeds.placeInstructionFiles({
            projectRoot: ctx.projectRoot, at: args.instructionsAt,
            tracked: (at) => gitTracks(ctx, at), ignored: (at) => gitIgnores(ctx, at),
            gitMv: (from, to) => ctx.rt.execCommand('git', ['mv', '--', from, to], { cwd: path.dirname(from), stdio: 'ignore' }),
            log: ctx.log, note: ctx.note,
        });
    if (args.action === 'install') ctx.stackAgentsMd = seeds.seedAgentsMd({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, at: args.instructionsAt, kind: ctx.instructionsKind, log: ctx.log, note: ctx.note });
    // Every move above done: where the seed the ledger records sits now, under either name (seeds.locateSeed) - read for its
    // refresh, its re-spelling, its ledger row and nothing else.
    ctx.seedFile = seeds.locateSeed(ctx.projectRoot, ctx.instructionsKind, (ctx.ledger && ctx.ledger.files && ctx.ledger.files['AGENTS.md']) || '');
    // An update brings a seed the stack still owns - just moved, or held by the ledger at its hash - onto this release's
    // template, so a template change reaches it; an edited one is the project's and only re-spelled below.
    if (args.action === 'update')
    {
        const held = ctx.ledger && ctx.ledger.files && ctx.ledger.files['AGENTS.md'];
        let unedited = false;
        try { unedited = Boolean(held) && library.hashItem(ledgerPath(ctx, 'AGENTS.md')) === held; } catch { /* unreadable: not ours to judge */ }
        if (ctx.stackAgentsMd || unedited)
            ctx.stackAgentsMd = seeds.refreshSeededAgentsMd({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, kind: ctx.instructionsKind, file: ctx.seedFile, log: ctx.log, note: ctx.note }) || ctx.stackAgentsMd;
    }
    // Only a seed the ledger still holds at its hash is the stack's to re-spell; a re-spelled one keeps its ledger row. The
    // AGENTS.md row is the seed under the install's name at the seed's place (the root on --instructions-at root), never
    // another file; the CLAUDE.md row is the 2.1.6 seed's.
    const seedRow = (rel: string) =>
    {
        const at = path.join(ctx.projectRoot, ...rel.split('/'));
        if (at === ledgerPath(ctx, 'AGENTS.md')) return 'AGENTS.md';
        return rel === '.claude/CLAUDE.md' && at === ledgerPath(ctx, 'CLAUDE.md') ? 'CLAUDE.md' : '';
    };
    ctx.respelledSeeds = new Set();
    selection.respellRenamed({
        // No MCP server ships since 2.10.1, so an old server spelling has no current one to take: skills and seats only.
        projectRoot: ctx.projectRoot, renamed: { ...ctx.manifest.renamed, mcps: {} }, docsPath,
        owned: (rel) =>
        {
            const row = seedRow(rel);
            if (!row) return false;
            if (row === 'AGENTS.md' && ctx.stackAgentsMd) return true;
            const held = ctx.ledger && ctx.ledger.files && ctx.ledger.files[row];
            return Boolean(held) && library.hashItem(ledgerPath(ctx, row)) === held;
        },
        onWrite: (rel) => ctx.respelledSeeds.add(seedRow(rel)),
        log: ctx.log, note: ctx.note,
    });
    // On every route: a roster written while the core carried the seats names them `<core>:<seat>`, and none resolves there now.
    selection.respellRosterSeats({ projectRoot: ctx.projectRoot, core: CORE, docsPath, log: ctx.log, note: ctx.note });
    // The two desktop rows of the same doc said 'no guard' up to 3.28.0.
    selection.respellDesktopRows({ projectRoot: ctx.projectRoot, docsPath, log: ctx.log, note: ctx.note });
    dataRootLayer(ctx, docsPath);
    // The language-server check writes into the data root, never the docs root, so a docs root still waiting on update's ask
    // skips nothing of it (final review M8): every run checks - after the data root layer, so an older root's leftovers
    // are pruned before the walk reads the project's files (R097: it counted them, and the next update rewrote the result).
    docs.lspCoverageLines(ctx.projectRoot, ctx.log);
    mcp.keepMcpOrder({ mcpFile: ctx.mcpFile, before: mcpBefore });
}

const STACK_IGNORE: readonly (string | null)[] = ['written', 'replaced', 'current'];
// D2: the ONE ranked docs versioning answer of this run, computed once the carry is known (docsRootStep) and before the
// settings pass, the ignore step and the notices read it as `ctx.versioning`. `ctx.docsRoot` is the docs root the hooks read
// after this run; `ctx.docsPath` is only the settings decision about the old key.
function versioningStep(ctx: Ctx): void
{
    const { projectRoot, args } = ctx;
    // D3b: an answer this run is given - the flag, a carried `local` - is recorded, so no remover takes it for a seed.
    if (args.docsVersioning || ctx.docsVersioningCarry) ctx.answeredEnv = [...new Set([...(Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile)), DOCS_VERSIONING_KEY])];
    try
    {
        ctx.versioning = effectiveVersioning({
            projectRoot, scope: args.scope, docsPath: ctx.docsRoot, dataRoot: ctx.dataInfo.root, env: ctx.env,
            flag: args.docsVersioning, carry: ctx.docsVersioningCarry, reseed: ctx.docsReseed,
            ledgerRows: ((ctx.ledger || {}).env || {})[layout.VARIABLES_LEDGER] || {}, answeredEnv: Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile),
        });
        for (const rel of ctx.versioning.stale) ctx.log(`  ${staleSeedNotice(rel)}`);
        // Unread, the project's own answer is unknown: only one the run holds itself stands, and no consumer takes a default.
        if (ctx.heldUnread && !HELD_SOURCES.includes(ctx.versioning.source)) ctx.versioning = { ...ctx.versioning, value: null };
    }
    catch (err)
    {
        ctx.note(`the docs versioning could not be read (${(err as Error).message}) - the .gitignore keeps the docs committed; no docs versioning is seeded this run, the next run seeds it`);
        ctx.versioning = { value: null, source: 'seed', advice: null, linked: false, chain: undefined };
    }
}

// This run's project is a child joined to a workspace (workspace.envPlan, set by variablesStep).
export const isLinkedChild = (ctx: Ctx): boolean => Boolean(ctx.childEnv && ctx.childEnv.linked);

// D6b: a linked child says what an inherited or pulled docs versioning changed; each value once, on the told-tracked record.
function versioningNoticeStep(ctx: Ctx, dataIgnoreBefore: string | null): void
{
    const advice = ctx.versioning.advice;
    if (!isLinkedChild(ctx) || !advice || ctx.versioning.value === null) return;
    const { projectRoot, versioning } = ctx;
    const told = [...ctx.agentRecord.toldTracked];
    const lines = workspace.versioningNotices(projectRoot, {
        scope: ctx.args.scope, dataRoot: ctx.dataInfo.root, before: dataIgnoreBefore, after: readOrNull(path.join(projectRoot, ...ctx.dataInfo.root.split('/'), '.gitignore')),
        value: versioning.value as string, source: versioning.source, seed: advice.value, chain: versioning.chain,
        ownLine: ownVersioningLine({ projectRoot, dataRoot: ctx.dataInfo.root }), ledgerRow: (((ctx.ledger || {}).env || {})[layout.VARIABLES_LEDGER] || {})[DOCS_VERSIONING_KEY],
        answered: (Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile)).includes(DOCS_VERSIONING_KEY), said: told,
    });
    for (const line of lines) ctx.log(`  ${line}`);
    ctx.agentRecord = { ...ctx.agentRecord, toldTracked: [...new Set(told)].sort() };
}

/** Whether what lands at `rel` stays out of git: git says 'ignored', or there is no repository. Anything else is no. */
export function dataKeptOut(projectRoot: string, rel: string, ignores: (projectRoot: string, rel: string) => boolean | null = dataRoot.gitIgnores): boolean
{
    try { return !variables.hasGitEntry(projectRoot) || ignores(projectRoot, rel) === true; }
    catch { return false; }
}

// The unread run leaves the data root's ignore file as it is, so git says whether the credentials file may be made; a no is said.
function secretsKeptOut({ projectRoot, dataInfo, log }: Pick<Ctx, 'projectRoot' | 'dataInfo' | 'log'>): boolean
{
    const rel = `${dataInfo.root}/${dataRoot.SECRETS_FILE}`;
    if (dataKeptOut(projectRoot, rel)) return true;
    if (!fs.existsSync(path.join(projectRoot, ...rel.split('/'))))
        log(`  !! sensitive data: ${rel} not written - git would not ignore it, or did not say; ignore it, then run /alfred-code:update`);
    return false;
}

// THE ONE .gitignore (the user's ruling of 2026-10-13): the data root's file carries the docs rules too
// (docs.ensureDataIgnore), so the docs root's own file goes when it is the stack's text, and so do the nested ones an
// earlier release wrote (docs.pruneNestedIgnores). A docs root outside the data root, or a data root whose file is the
// project's own, keeps the docs root's own file (docs.ensureDocsIgnore). ctx.dataIgnoreOk gates what may land under
// the root only once git keeps it out (the sensitive data).
function ignoreStep(ctx: Ctx, docsPath: string): void
{
    const { projectRoot, log, note } = ctx;
    const root = ctx.dataInfo.root;
    // The failure fallback holds null here; docs.mts types `mode` as a string and its own guard reads any value but 'local' and 'git' as 'skipped'.
    const mode = ctx.versioning.value as string;
    // The docs memory's union-merge attributes follow the versioning (memory-dir.mts, R10).
    ctx.docsVersioningMode = mode;
    // With no answer to shape them (the held file is unread), the ignore files already there stay as they are.
    if (ctx.heldUnread && !mode && readOrNull(path.join(projectRoot, ...root.split('/'), '.gitignore')) !== null) { ctx.dataIgnoreOk = secretsKeptOut(ctx); return; }
    let data: ReturnType<typeof docs.ensureDataIgnore> | null = null;
    try { data = docs.ensureDataIgnore({ projectRoot, root, docsPath, mode, scope: ctx.args.scope, linkedChild: isLinkedChild(ctx), log }); }
    catch (err) { note(`${root}/.gitignore could not be written (${(err as Error).message}) - add ${root}/ to the repo's own .gitignore, keeping its docs/ folder visible`); }
    ctx.dataIgnoreOk = data !== null;
    const dataCovered = STACK_IGNORE.includes(data);
    let own: ReturnType<typeof docs.ensureDocsIgnore> | null = null;
    try { own = docs.ensureDocsIgnore({ projectRoot, docsPath, mode, covered: dataCovered && Boolean(dataRoot.docsInsideRoot({ root, docsPath })), log }); }
    catch (err) { note(`${docsPath}/.gitignore could not be written (${(err as Error).message}) - add the docs root's machine state to the repo's own .gitignore`); }
    // A local install whose folder's own file now hides it whole needs no line in the clone's exclude file (git-hygiene.js).
    // The drop is a tidy-up: a file git cannot be asked about, or the exclude file unreadable, leaves the line in place and says so.
    if (ctx.args.scope === 'local' && dataCovered && !/^!\//m.test(readOrNull(path.join(projectRoot, ...root.split('/'), '.gitignore')) || '!/'))
    {
        const left = (f: string, why: string): void => note(`${path.relative(projectRoot, f).split(path.sep).join('/')}: the data root's line was not removed (${why}) - it stays`);
        try { for (const f of rewriteOwnLine({ projectRoot, root, drop: true, onRefused: left })) log(`  ${path.basename(f)}: the data root's line removed - ${root}/.gitignore hides the folder now`); }
        catch (err)
        {
            const file = (err as { file?: unknown }).file;
            note(`${typeof file === 'string' ? path.relative(projectRoot, file).split(path.sep).join('/') : 'the exclude file'}: the data root's line could not be ${(err as { op?: unknown }).op === 'read' ? 'read' : 'removed'} (${(err as Error).message}) - it stays`);
        }
    }
    const docsCovered = (dataCovered && Boolean(dataRoot.docsInsideRoot({ root, docsPath }))) || STACK_IGNORE.includes(own);
    try { docs.pruneNestedIgnores({ projectRoot, root, docsPath, docsCovered, dataCovered, log }); }
    catch (err) { note(`the nested .gitignore files could not be checked (${(err as Error).message}) - they stay as they are`); }
}

// until 4.0.0: the session state the grader wrote under its old names (SCORER-*, the sweep stamp, the scorer/ folder) is dead.
function dropOldScoringState({ projectRoot, dataInfo, log, note }: Pick<Ctx, 'projectRoot' | 'dataInfo' | 'log' | 'note'>): void
{
    const dir = path.resolve(projectRoot, dataInfo.root, 'state', 'sessions');
    let names; try { names = fs.readdirSync(dir).filter((n) => /^(?:SCORER-|\.alfred-sweep-SCORER-$|scorer$)/.test(n)); } catch { return; }
    for (const n of names) try { removePath(path.join(dir, n)); } catch (e) { note(`state: ${n} could not be removed (${(e as Error).message})`); }
    if (names.length) log(`  state: scoring session entries from before the rename removed: ${names.length}`);
}
// An earlier git-hygiene line becomes its pair, with the re-include of the variables file(s) the root holds (git-hygiene-command.mts rewriteOwnLine).
// Returns why it could not and the file that failed (spelled from the project root, null where the error names none), else null (a caller that
// must not go on without the lines stops on it, and names that file). A file the writer refuses (a link, a read-only file) is a failure the same way:
// its lines are not written, so a caller that needs them stops. One refusal is no stop: a link at the project's own .gitignore, which git does not read,
// so its old line hides nothing and the missing re-include changes nothing (a linked info/exclude is read by git, and stops). Each refused file is
// noted once per run, whichever step asks first.
function rewriteOwnLines(ctx: Ctx, root: string): { why: string, file: string | null, op: 'read' | 'write' } | null
{
    const refused: { why: string, file: string | null, op: 'write' }[] = [];
    const left = (f: string, why: string, link: boolean): void =>
    {
        const rel = path.relative(ctx.projectRoot, f).split(path.sep).join('/');
        if (!(link && f === path.join(ctx.projectRoot, '.gitignore'))) refused.push({ why, file: rel, op: 'write' });
        const told = ctx.ignoreRefusalsTold ??= new Set<string>();
        if (told.has(f)) return;
        told.add(f);
        ctx.note(`${rel}: the earlier ${root}/ ignore line was not rewritten (${why}) - it stays`);
    };
    try { for (const f of rewriteOwnLine({ projectRoot: ctx.projectRoot, root, onRefused: left })) ctx.log(`  variables: ${path.relative(ctx.projectRoot, f).split(path.sep).join('/')} - the /${root}/ lines now ignore /${root}/* and re-include the variables file, so git tracks the stack's variables`); }
    catch (err)
    {
        ctx.note(`the earlier ${root}/ ignore line could not be rewritten (${(err as Error).message})`);
        const file = (err as { file?: unknown }).file;
        return { why: (err as Error).message, file: typeof file === 'string' ? path.relative(ctx.projectRoot, file).split(path.sep).join('/') : null, op: (err as { op?: unknown }).op === 'read' ? 'read' : 'write' };
    }
    return refused[0] ?? null;
}

// The line a user adds to let git see the new variables file: where the rule that hides it lives decides the file and the spelling. `source` is
// the rule's file from the repository's top, so the target is spelled from the top too (`prefix`: the project's folder in the repo, '' at the top).
// Null where the prefix cannot be read (git missing, an error, a timeout after 5 s): the caller then gives no advice.
export function reincludeAdvice(ctx: Ctx, root: string, source: string | undefined): { line: string, file: string } | null
{
    let prefix = '';
    try { prefix = String(ctx.rt.execCommand('git', ['rev-parse', '--show-prefix'], { cwd: ctx.projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })).trim(); }
    catch { return null; }
    const target = `${prefix}${root}/${layout.VARIABLES_FILE}`;
    const src = String(source || '').replace(/\\/g, '/');
    const dir = src === '.gitignore' ? '' : src.endsWith('/.gitignore') ? src.slice(0, -'/.gitignore'.length) : null;
    return { line: dir && target.startsWith(`${dir}/`) ? `!/${target.slice(dir.length + 1)}` : `!/${target}`, file: src || 'the .gitignore that holds the rule' };
}

// The ledger rows of keys the conversion renamed move to the new spelling, by the state on disk (renamedRows): the settings pass matches a row by its
// key, so a seed the stack wrote under the old name would else read as the user's own. It runs on any run that holds variables.json, so a stamp
// left behind by a crash or a failed rename is mended later, and a run with nothing to move changes nothing.
function moveRenamedRows(ctx: Ctx, json: string): void
{
    const rows = ctx.ledger?.env?.[layout.VARIABLES_LEDGER];
    const held = layout.readVariables(json);
    if (!rows || !held || held.malformed) return;
    for (const [next, old] of renamedRows(rows, held.values, layout.OLD_KEYS)) { rows[next] = rows[old] as string; delete rows[old]; }
}

// THE UPDATE STEP OF THE VARIABLES FILE'S MOVE (variables-json spec, 'The update step'), right before variablesStep: this checkout's old
// dotenv file becomes variables.json, or merges into the one beside it (variables-convert-step.mts), so variablesStep and every later pass see the converted file. At project and
// user scope git must see the new file, so the stack's re-include lines are written FIRST (rewriteOwnLine, then the data root's own
// .gitignore with both names while the old file stands) and `git check-ignore` decides. At those scopes the stack's own text always re-includes
// variables.json, so any ignored verdict - or a lines write that failed, or a git that cannot answer - leaves the old file for this run (fail
// closed) and the next run tries again. A main worktree's file is converted only by a run in that worktree: this looks at
// <project root>/<data root> alone. Skipped on --print-plan and uninstall.
function convertVariablesStep(ctx: Ctx): void
{
    if (ctx.args.printPlan || ctx.args.action === 'uninstall') return;
    const root = ctx.dataInfo.root;
    const dataDir = path.join(ctx.projectRoot, ...root.split('/'));
    const isFile = (name: string): boolean => { try { return fs.statSync(path.join(dataDir, name)).isFile(); } catch { return false; } };
    const json = path.join(dataDir, layout.VARIABLES_FILE);
    // An old file with no variables.json beside it converts; one with a variables.json beside it (a teammate on 3.28.0 re-created it, or a crash fell
    // between the write and the rename) merges into it. Both run under the same guards, so a merge never moves the team's values into a file git hides.
    // A held file that gives no values: nothing converts into or out of it, and the ignore pre-write below would shape the
    // data root's file from a default.
    if (isFile(layout.OLD_VARIABLES_FILE) && !ctx.heldUnread)
    {
        // The pre-write's own lines wait: after a conversion or a merge the ignore pass rewrites the data root's file once more (the old re-include goes) and says it, so
        // a run that moved the file says it once; a run that did not says what the pre-write did.
        const pre: string[] = [];
        const done = convertible(ctx, root, pre)
            ? convertVariables({ dataDir, scope: ctx.args.scope as 'project' | 'user' | 'local', projectRoot: ctx.projectRoot, log: (line) => ctx.log(`  ${line}`), ledgerRows: ctx.ledger?.env?.[layout.VARIABLES_LEDGER] ?? {} })
            : null;
        if (done?.state !== 'converted' && done?.state !== 'merged') for (const line of pre) ctx.log(line);
    }
    if (isFile(layout.VARIABLES_FILE)) moveRenamedRows(ctx, json);
}

// Whether git will see variables.json once the old file is converted - the writes and the verdict of the update step's guard (project and user scope).
function convertible(ctx: Ctx, root: string, pre: string[]): boolean
{
    if (ctx.args.scope === 'local') return true;
    const say = (line: string): void => ctx.log(`  ${line}`);
    const target = `${root}/${layout.VARIABLES_FILE}`;
    let failed = rewriteOwnLines(ctx, root);
    ctx.childEnv = workspace.envPlan(ctx as unknown as CtxFor<typeof workspace.envPlan>);
    try { docs.ensureDataIgnore({ projectRoot: ctx.projectRoot, root, docsPath: ctx.docsRoot ?? copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope), mode: ctx.versioning.value as string, scope: ctx.args.scope, linkedChild: isLinkedChild(ctx), log: (line) => pre.push(line) }); }
    catch (err) { ctx.note(`${root}/.gitignore could not be written (${(err as Error).message}) - add !/${layout.VARIABLES_FILE} to it`); failed ??= { why: (err as Error).message, file: `${root}/.gitignore`, op: 'write' }; }
    if (failed !== null)
    {
        say(`!! variables: ${failed.file ?? 'the ignore lines'} could not be ${failed.op === 'read' ? 'read' : 'written'} (${failed.why}) - ${layout.OLD_VARIABLES_FILE} left; the next update tries again`);
        return false;
    }
    const verdict = variables.ignoreVerdict(ctx.projectRoot, root, target);
    if (verdict.unknown)
    {
        say(`!! variables: git could not say whether ${target} would be ignored (${verdict.reason || 'no reason given'}) - ${layout.OLD_VARIABLES_FILE} left; the next update tries again`);
        return false;
    }
    if (verdict.ignored)
    {
        const advice = reincludeAdvice(ctx, root, verdict.source);
        const by = verdict.source ? `${verdict.source}:${verdict.line}` : 'a git rule';
        say(`!! variables: ${target} is ignored by ${by} - ${advice ? `add ${advice.line} to ${advice.file}, then update` : `${layout.OLD_VARIABLES_FILE} left; re-include it there, then update`}`);
        return false;
    }
    return true;
}

// THE STACK'S VARIABLES (workspace roles and variables, D5 / D6), before the settings pass: where this run keeps them.
// At project and user scope git must track the variables file (`<data root>/variables.json`, or the old variables file of an
// unconverted install): an earlier git-hygiene line becomes its pair, then
// `git check-ignore -q` decides - ignored by any rule but the data root's own .gitignore (which ignoreStep re-includes
// the file in), the keys stay in settings.json and one line names the rule. At local scope the file stays under the data root's ignore, and
// one git tracks (a teammate's project-scope install committed it) is never written: its values count as set, and a flag
// that differs is named and not written. Sets ctx.variablesFile (null: no move) and ctx.variablesHeld (values the settings
// pass must not seed over), and the child's env plan (workspace.js envPlan).
function variablesStep(ctx: Ctx): void
{
    ctx.variablesFile = null;
    ctx.variablesHeld = null;
    ctx.childEnv = workspace.envPlan(ctx as unknown as CtxFor<typeof workspace.envPlan>);
    if (ctx.heldUnread) ctx.log(`  !! variables: ${ctx.dataInfo.root}/${ctx.heldUnread.name} cannot be read (${ctx.heldUnread.why}) - no variable is taken from the defaults this run; fix the file and update again`);
    const root = ctx.dataInfo.root;
    const file = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: root });
    const dataDir = path.dirname(file);
    const heldName = layout.variablesName(dataDir); // the file the values are in, for each message
    if (ctx.args.scope === 'local')
    {
        // A git that does not answer holds the file as the team's: a write over it is never made on a guess.
        const gitName = variables.heldNameByGit(dataDir, heldName); // the file git holds, a tracked one the tree lost included
        if (!gitName) { ctx.variablesFile = file; return; }
        const heldValues = variables.read(path.join(dataDir, gitName)).values;
        ctx.variablesHeld = heldValues;
        const now = layout.variablesOf(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: root }).values;
        const catalog: EnvRow[] = readJson(path.join(ctx.source.dir, 'meta', 'environment.json')).env || [];
        // The docs versioning is held only against the tracked file's own valid line: the file the team shares answers for a key it holds.
        const current = (key: string) => (key === DOCS_VERSIONING_KEY
            ? (normaliseValue(heldValues[key]) ?? ctx.args.docsVersioning)
            : (now[key] ?? String((catalog.find((r) => r.key === key) || {}).default ?? '')));
        const flagged: ['memory' | 'autoCompact' | 'docsVersioning', string, string | undefined][] = [['memory', 'ALFRED_CODE_MEMORY', ctx.args.memory], ['autoCompact', 'ALFRED_CODE_AUTO_COMPACT', ctx.args.autoCompact && (ctx.args.autoCompact === 'on' ? '1' : '0')],
            ['docsVersioning', 'ALFRED_CODE_DOCS_VERSIONING', ctx.args.docsVersioning]];
        for (const [flag, key, value] of flagged)
        {
            if (!value || value === current(key)) continue;
            ctx.log(`  !! variables: ${key} - ${gitName} is tracked here; change it with the team`);
            ctx.args[flag] = undefined;
            if (flag === 'autoCompact') ctx.compactHeld = true;   // the mode file is left as it is (modes.mts refresh)
        }
        return;
    }
    rewriteOwnLines(ctx, root);
    // The data root's own .gitignore is the stack's: the ignore pass after the settings writes re-includes the file there.
    const verdict = variables.ignoreVerdict(ctx.projectRoot, root, `${root}/${heldName}`);
    // Ignored by another rule, the keys stay in (or are seeded into) settings.json for the team (D6); a file already
    // there is this machine's own and reads over them, as a local-scope run left it.
    if (verdict.ignored && !verdict.own)
    {
        ctx.log(`  ${variables.ignoredLine(root, verdict, heldName)}`);
        return;
    }
    ctx.variablesFile = file;
}

// THE DOCS ROOT this run leaves in effect: <data root>/docs (2.8.0, the user's ruling of 2026-10-20 - docs.docsMovePlan).
// A leftover ALFRED_CODE_DOCS_PATH is drained: the stack's docs move from the root it names, then the key goes from both
// settings files (applyEnv 3b); a clash or a key a local-scope run cannot write moves nothing and keeps it, so the hooks
// keep reading where the docs are. A HAND-SET root (docs.docsMovePlan `handSet`) holding the stack's docs moves only on
// `--docs-root-move move`, the answer to update's ask: it may be the team's own `docs/`, and the stack's entries are
// picked by name, so the answer names the team's own (`--docs-root-leave`), which stay. No keep (the user's answers of
// 2026-10-20): with no answer nothing moves yet, and the next update asks again. `ctx.docsPath` is the settings decision (remove or keep),
// `ctx.docsRoot` the root the rules are stamped with.
function docsRootStep(ctx: Ctx): void
{
    const { args, log, note } = ctx;
    const stamped = (ctx.stampFile ? fs.existsSync(ctx.stampFile) : false) || Boolean(ctx.legacyUnstamped);
    const to = `${ctx.dataInfo.root}/docs`;
    const ledgered = Object.values((ctx.ledger && ctx.ledger.env) || {}).map((m) => m && m.ALFRED_CODE_DOCS_PATH).filter((value): value is string => Boolean(value));
    // The one-time move carried an older root's docs to `to`: the generated pointer rules still name them there (M11).
    for (const r of ctx.dataInfo.sources) selection.respellDocsRoot({ projectRoot: ctx.projectRoot, from: `${r.replace(/^\.\//, '').replace(/\/+$/, '')}/docs`, to, log, note });
    const plan = docs.docsMovePlan({ projectRoot: ctx.projectRoot, ...docs.docsMoveViews({ claudeDir: ctx.claudeDir }), scope: args.scope, stamped, to, moved: ctx.dataInfo.sources, ledgered, leave: args.docsRootLeave || [] });
    ctx.docsPath = null;
    ctx.docsVersioningCarry = null;
    ctx.docsRootPending = false;
    const keep = { keep: true as const };
    for (const root of plan.shadowed) log(`docs root: ${root} (settings.json) was hidden by settings.local.json's root - not moved; take what you need from it by hand`);
    // A leave name that is none of the stack's entries: a typo must never move the folder it meant to keep.
    if (plan.unknown.length)
    {
        ctx.docsPath = plan.keys.length ? keep : null;
        ctx.docsRootPending = true;
        note(`docs root: --docs-root-leave names ${plan.unknown.join(', ')}, not one of the stack's entries at ${plan.from} (${plan.moves.join(', ') || 'none'}) - nothing moved; ALFRED_CODE_DOCS_PATH stays; run /alfred-code:update again`);
    }
    else if (plan.state === 'drop')
    {
        ctx.docsPath = { remove: true, why: `the docs root is ${to}` };
        if (plan.from && plan.from !== to) selection.respellDocsRoot({ projectRoot: ctx.projectRoot, from: plan.from, to, log, note });
    }
    else if (plan.state === 'blocked')
    {
        ctx.docsPath = keep;
        note(`docs root: ${plan.why} - nothing moved; take the key out of settings.json (the docs root is ${to}), then run /alfred-code:update`);
    }
    else if (plan.state === 'clash')
    {
        ctx.docsPath = keep;
        note(`docs root: ${plan.from} not moved - ${plan.conflicts.length} file(s) already at ${to}: ${plan.conflicts.slice(0, 5).join(', ')} - ALFRED_CODE_DOCS_PATH stays, so the hooks keep reading ${plan.from}; move or remove one side, then run /alfred-code:update`);
    }
    else if (plan.state === 'move' && plan.handSet && args.docsRootMove !== 'move')
    {
        ctx.docsPath = keep;
        ctx.docsRootPending = true;
        note(`docs root: ${plan.from} was set by hand - nothing moved yet; /alfred-code:update asks which of ${plan.moves.join(', ')} are the team's own - those stay, the rest move to ${to} (${plan.tracked.length + plan.untracked.length} file(s); ${plan.left.length ? `${plan.left.join(', ')} stay` : 'nothing else there'})`);
    }
    else if (plan.state === 'move')
    {
        const moved = docs.moveDocsRoot({ projectRoot: ctx.projectRoot, plan: plan as typeof plan & { from: string } });   // docs.mts documents `from` as set in a 'move' plan
        if (moved.ok)
        {
            ctx.docsPath = { remove: true, why: `the docs moved to ${to}` };
            selection.respellDocsRoot({ projectRoot: ctx.projectRoot, from: plan.from, to, log, note });
            // A move keeps what git saw: an old root git ignored, with nothing tracked, stays out of git as a `local`
            // root - unless this run names a versioning itself.
            if (plan.ignored && !args.docsVersioning) ctx.docsVersioningCarry = 'local';
            log(`docs root: moved ${plan.from} -> ${to} (${moved.moved} file(s), ${moved.gitMoved} through git mv${moved.gitMoved ? ' - staged as renames, commit them' : ''})`
                + ' - the rule is re-stamped; a session started before this still holds the old root in its loaded rule, so restart it');
            if (plan.left.length) log(`docs root: ${plan.from} keeps ${plan.left.join(', ')} - not the stack's, left in place`);
        }
        else
        {
            ctx.docsPath = plan.keys.length ? keep : null;
            note(`docs root: not moved - ${moved.error}; every file is back under ${plan.from}`);
        }
    }
    // The root the hooks read after this run: the data root's, unless a key stays. A settings file that cannot be read
    // says nothing about the root, so the rule keeps the root it was stamped with.
    const kept = plan.keys.length && !(ctx.docsPath && 'remove' in ctx.docsPath && ctx.docsPath.remove) ? plan.keys[plan.keys.length - 1]?.value ?? null : null;
    const unreadable = plan.state === 'none' && plan.why !== undefined && /cannot be read$/.test(plan.why);
    ctx.docsRoot = unreadable ? copy.stampedDocsRoot(ctx.projectRoot) || copy.resolveDocsRoot(ctx.projectRoot, args.scope) : kept || to;
}

// A first run with no plugin cache installs the core entry FIRST, so its cache can serve the same
// run - which is what makes the common run download nothing at all.
//
// The registration goes through the plugin layer's one rule: a 1.x key is registered already (a second
// registration of the new slug would list the stack twice), and a fresh account's key is whatever the
// add produced - read back here, before the first spec is spelled with it.
function bootstrapSource(ctx: Ctx): void
{
    if (!ctx.hasClaude || !plugins.corePluginOn(ctx.routes)) return;
    if (ctx.marketSeen)
        ctx.market = plugins.stackMarket({ ...ctx.marketSeen, readMarketplaces: ctx.readMarkets, cli: ctx.cli, env: ctx.env });
    plugins.refreshMarketplaces({ plugins: [`${BRAND.core}@${ctx.market}`], cli: ctx.cli, refreshed: ctx.refreshed });
}

// Each part's own instruction file (`web/AGENTS.md`) the AGENTS.md check finds - git's tracked and unignored files, or a
// walk outside git; dependency folders and nested repositories are skipped. The root and .claude/ ones are not parts.
function instructionParts(ctx: Ctx): string[]
{
    try { return findFiles(ctx.projectRoot).filter((rel) => rel.includes('/') && !rel.startsWith('.claude/')); }
    catch { return []; }
}
