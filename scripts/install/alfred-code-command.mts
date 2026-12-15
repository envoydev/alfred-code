#!/usr/bin/env node
// THE NODE SEED - one installer instead of the sh / ps1 twins (Phase 7).
//
// Node is already a hard prerequisite (every hook runs on it), so this adds no runtime dependency
// and removes the twin-parity tax: a bug gets fixed once, a flag gets added once, and a Windows
// path is the same code path as a macOS one rather than a second implementation of it.
//
// This file holds the ORDER: the sequence below is the shell's own - the one
// property a rewrite must not quietly change, because each step depends on what the previous one
// left on disk (the plugins are enabled before the copied files they replace are pruned; the stamp
// is written after every copy step, so it only ever names a revision that fully landed).
//
// The frozen sh/ps1 twins were removed in 2.0.0 (Phase 7b, R33): `ALFRED_CODE_SEED=shell` no longer
// routes anywhere - it refuses with one line and exit 1, before this file does anything else (the D1
// check, below).
// The Node floor comes first: the modules below are TypeScript, which a Node without type stripping cannot load, so the
// entry checks the version before it requires any of them - for every action, uninstall included.
import nodeFloor from './node-floor.js';
import fs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, FLAG_LIST, ENUMS } from './args.mts';
import { createSource, compareVersions } from './source.mts';
import { loadManifest } from './manifest.mts';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as dataRoot from '../../stack/mcp/data-root.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import * as docs from './docs.mts';
import { splitPick, stackSeat } from '../derive-state-command.mts';
import { readRetiredPlugins } from '../plugin-placement.mts';
import * as pinsLayer from './pins.mts';
import * as stampLayer from './stamp-command.mts';
import { HOOKS_OFF_KEY } from './hooks-off-constants.mts';
import { withoutProtective } from './hooks-off-merge.mts';
import * as library from './library.mts';
import { recordView } from './records.mts';
import * as nativeRules from './native-rules.mts';
import { nvmPathWarning } from './node-path.mts';
import { createReport } from './report.mts';
import { NEW_SESSION_LINE, TOP_REL } from './report-constants.mts';
import { installedPaths } from './old-name-hold/installed.mts';
import * as workspace from './workspace.mts';
import * as childKeep from './child-keep.mts';
import * as childHide from './child-hide.mts';
import * as links from './links.mts';
import * as fixedRoot from './fixed-root.mts';
import * as variables from './variables.mts';
import { effectiveVersioning, chainValueOf } from './versioning/effects.mts';
import * as agentFolders from './agent-folders/effects.mts';
import { KEY as DOCS_VERSIONING_KEY } from './versioning/constants.mts';
import * as runtime from './runtime.mts';
import { snapshotSessionError } from './run-session.mts';
import { RUN_SESSION_FILE, SESSION_ENV } from './run-session-constants.mts';
import { readJson } from './json-file.mts';
import { envMigrations } from './env-migrations.mts';
import { BRAND, marketOf, movedCatalog } from './brand.mts';
import { blockingStdio, envOf, hookDisabled, PROTECTIVE } from '../../stack/hooks/hook-prelude.mts';
import { computeClosure } from '../stack-select-command.mts';
import { projectDefaultSelection } from '../default-selection/effects.mts';
import { defaultPickedLine } from '../default-selection/apply.mts';
import { KEEP_EXISTING_LINE, NO_RECOMMENDATIONS_LINE, NOTHING_INSTALLED_LINE, SURFACE_LINE } from '../default-selection/constants.mts';
import { droppedByDrop } from './alfred-code-types.mts';
import type { Env, MainIo, Args, UninstallStamp, Cli, Ctx, EnvRow, Lists, PickLists, Effective, PrepareArgs, Homes, Home, LinkRow, ListedRow, ReadBackListing, Log, Kind, StampArgs, CtxFor } from './alfred-code-types.mts';
import { HOOK_ENGINES, HOOK_MODULES } from './alfred-code-lists.mts';
import { runLayers, isLinkedChild } from './alfred-code-layers.mts';
import { secretsStep, secretsRecord } from './alfred-code-secrets.mts';
import { flatSeatRecords, ruleClaim, readText, skillTest, unpickedKeep, copyRender, retiredCopiesPruned, droppedKeep, rehashKind, gitTracks } from './alfred-code-copy.mts';
import { carryRecords, nameUsersItems, withoutForeign } from './alfred-code-copy-2.mts';
import { engineOn, stoodDownRecord } from './alfred-code-mcps.mts';
import { warnUnignoredLocal } from './alfred-code-hooks.mts';
import { runUninstall, ledgerOf, readStampHooks, pinFiles, pruneDroppedCopies, releaseVersion, stampPickLists, summarise } from './alfred-code-ledger.mts';
export { SECRET_DENY, SHIPPED_DENY, HOOK_ENGINES, HOOK_MODULES } from './alfred-code-lists.mts';
export { forgeCliStep } from './alfred-code-hooks.mts';
export { releaseVersion, runSelectionPlugins } from './alfred-code-ledger.mts';

const { nodeFloorLine } = nodeFloor;
const KINDS = links.KINDS;
const ENTRY_FILE = fileURLToPath(new URL('./alfred-code.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const USAGE = `alfred-code - install or update the Claude Code stack into a project.

Usage: node ${path.basename(ENTRY_FILE)} <install|update|uninstall> [flags]

Action (one is REQUIRED, positional):
  install   first-time provision; wires .claude/settings.json
  update    refresh the skills, seats, rules and hooks to the release; idempotent
  uninstall remove what the stamp's ledger says the stack manages here, and nothing else

Named flags (any order, each optional): ${FLAG_LIST}

What each flag does is documented where it is set: the guided /alfred-code:init, :update,
:configure and :validate commands (setup-plugin/commands/) name every flag they pass inline, and
the repo's AGENTS.md covers the install surface end to end.`;
// D1: the frozen twins are gone; the setting that chose them refuses.
const SHELL_SEED_RETIRED = 'the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer';

export function main(argv: string[], env: Env = process.env, io: MainIo = { out: (s: string) => process.stdout.write(s), err: (s: string) => process.stderr.write(s) }): number
{
    const { out, err } = io;
    const floorLine = nodeFloorLine(io.nodeVersion || process.versions.node);
    if (floorLine) { err(`${floorLine}\n`); return 1; }
    if (envOf(env, 'SEED') === 'shell') { err(`${SHELL_SEED_RETIRED}\n`); return 1; }
    const cwd = io.cwd || process.cwd();
    const rt = io.runtime || runtime;
    settings.beginRun();

    let failures = 0;
    const log = (m: string) => out(`==> ${m}\n`);
    const plain = (m: string) => out(`${m}\n`);
    const note = (m: string) => { failures += 1; out(`==>   !! ${m}\n`); };

    let args: Args;
    try { args = parseArgs(argv); }
    catch (e) { err(`${USAGE}\nerror: ${(e as Error).message}\n`); return 1; }
    // A flag 2.10.1 retired with its server, passed by a command body an older session still runs.
    for (const line of [...args.ignored, ...(args.notes || [])]) log(line);
    if (args.source)
    {
        const runSessionFile = path.join(path.dirname(path.resolve(args.source)), RUN_SESSION_FILE);
        let recorded = null;
        try { recorded = fs.readFileSync(runSessionFile, 'utf8'); } catch { recorded = null; }
        const refusal = snapshotSessionError(args.source, recorded, env[SESSION_ENV]);
        if (refusal) { err(`${refusal}\n`); return 1; }
    }

    const home = env.HOME || env.USERPROFILE || '';
    // With no home and no CLAUDE_CONFIG_DIR the account dir would be a RELATIVE `.claude` - the
    // project's own, against the cwd - and an account key would land in its tracked settings.json.
    if (!home && !env.CLAUDE_CONFIG_DIR)
    {
        err('error: no account directory - HOME, USERPROFILE and CLAUDE_CONFIG_DIR are all unset; set one and run again\n');
        return 1;
    }
    // The account is the one the run's own env names - CLAUDE_CONFIG_DIR, else ~/.claude - for the installer's writes
    // and every `claude` it spawns alike (the --space profile flag is gone, the user's ruling of 2026-10-23).
    const configDir = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    const cliEnv = env;
    // The account file the CLI keeps its user- and local-scope MCP registrations in (mcp.registrationsAt).
    const accountFile = path.join(cliEnv.CLAUDE_CONFIG_DIR || home, '.claude.json');
    const projectRoot = rt.gitRoot(cwd, home) || cwd; // a repo at the home directory is no project's top (seam m3)
    // T16, R29: args.js already normalised 'global' to 'user', so the flag (once resolved, below) IS
    // the CLI scope - project|user|local pass straight through to every `claude plugin` / `claude
    // mcp` call. Only the plugins follow the scope now (an optional item - claude-hud, the LSP pair, an engine - at
    // the scope its `--scope-of` names, 2.2.0):
    // the library copies, the rules, the hook engines, settings.json and the stamp live in the
    // project's `.claude/` at EVERY scope - the bodies run `node .claude/hooks/docs.js` from the
    // project, and the docs-root rule is stamped there.
    const claudeDir = path.join(projectRoot, '.claude');
    // R95: a git worktree whose own `.claude` holds no install record shares its main checkout's
    // install (the hooks count it set up). Every layer below reads and writes the tree the run is in,
    // so an install would lay a second one here and an update would find nothing and name setup -
    // stopped before anything is resolved, called or written, naming the checkout to run from.
    const worktreeOf = stampLayer.worktreeMain(cwd);
    if (worktreeOf)
    {
        err(`error: this is a git worktree of ${worktreeOf}, which holds the install - run the installer from there\n`);
        return 1;
    }
    // R10: uninstall reads the stamp's ledger and nothing else - no stamp, or one from before the
    // ledger, is refused here, before any call is made or anything is written.
    let uninstallStamp: UninstallStamp | null = null;
    if (args.action === 'uninstall')
    {
        const stamped = stampLayer.stampFiles({ projectRoot }).read;
        if (!stamped) { err(`error: no alfred-code install here - ${claudeDir} holds no stamp, so there is nothing to uninstall\n`); return 1; }
        const ledger = stampLayer.readLedger(stamped);
        if (!ledger)
        {
            err('error: this install\'s stamp predates the install ledger, so what the stack wrote here cannot be told apart from what you did - run /alfred-code:update once (it records the ledger), then uninstall\n');
            return 1;
        }
        uninstallStamp = { file: stamped, ledger };
    }
    const mcpFile = path.join(projectRoot, '.mcp.json');
    // THE DATA ROOT (stack/mcp/data-root.mts): the one folder this run lays the project's data under - the docs, the hooks'
    // state and statistics, the project's sensitive data.
    // It is always `.alfred` (2026-11-11): the reader only finds a folder an earlier release left elsewhere, which the run
    // moves once (fixed-root.mts). `recorded` is the stamp's own data lines.
    const dataStamp = stampLayer.stampFiles({ projectRoot }).read;
    const dataInfo = {
        ...dataRoot.dataRootOf({ projectDir: projectRoot, stampFile: dataStamp ?? undefined }),
        recorded: dataStamp ? stampLayer.readDataLines(dataStamp) : { root: '', pending: [], secrets: null },
    };
    for (const r of dataInfo.refused) log(`data root: ALFRED_CODE_DATA_PATH '${r.raw}' in ${r.file} refused (${r.why}) - not read; remove the value`);
    // F1 (matrix 2.1.5 7e): the claude CLI replaces an account file it cannot parse (a 0-byte one too) at its first plugin
    // or mcp call and keeps the old one under backups/ in its config folder (measured on 2.1.284; `--version` leaves it
    // alone). Read here, before this run's own first call - uninstall reads it for the registrations an earlier release's
    // ledger recorded there.
    let accountUnread = mcp.registrationsAt({ scope: 'user', mcpFile, accountFile, projectRoot }).state === 'unreadable';
    const backupDirs = [path.join(path.dirname(accountFile), 'backups'), path.join(configDir, 'backups')];
    // R105: a `claude` found on PATH that cannot be STARTED (a batch file spawned without cmd.exe, a
    // missing interpreter) is said once, here, and the run goes on as without one - never a failure
    // line per plugin, and never a call that fails with no line at all.
    const claudeBroken = rt.which('claude', { env: cliEnv }) ? rt.unrunnable('claude', { cwd: projectRoot, env: cliEnv }) : null;
    const hasClaude = claudeBroken === '';
    if (claudeBroken) note(`${claudeBroken} - the plugin layer was skipped`);
    // Uninstall makes no such call: its own listing read meets the file and refuses (m3, runUninstall).
    if (accountUnread && hasClaude && args.action !== 'uninstall')
    {
        // The call that meets the corrupt file answers with the CLI's notice and none of its own output (measured on
        // 2.1.284: `plugin list --json` printed no listing), so the recovery is met here, by a read nothing uses.
        const before = new Set(mcp.accountBackups(backupDirs).map((b) => b.file));
        rt.capture('claude', ['plugin', 'marketplace', 'list', '--json'], { cwd: projectRoot, env: cliEnv });
        const made = mcp.accountBackups(backupDirs).filter((b) => !before.has(b.file)).pop();
        // m4: no new backup - the CLI replaced nothing (a torn read of a file another session was writing, or a shape it
        // rewrites in place), so the file is read again and the run goes on as it finds it.
        if (!made) accountUnread = mcp.registrationsAt({ scope: 'user', mcpFile, accountFile, projectRoot }).state === 'unreadable';
        const good = made ? mcp.accountBackups(backupDirs, 'good').filter((b) => b.ms < made.ms).pop() : null;
        if (made) log(`  !! ${accountFile} could not be read - the claude CLI replaced it with a fresh file and kept the old one as ${made.file}${good ? ` (its last good copy: ${good.file})` : ''}; anything the old file held is in that backup`);
        else if (accountUnread) log(`  !! ${accountFile} could not be read, and the claude CLI did not replace it - fix the file and re-run`);
    }

    const repoUrl = env.ALFRED_CODE_REPO_URL || 'https://github.com/envoydev/alfred-code';
    const source = createSource({
        configDir,
        sourceDir: args.source,
        repoUrl,
        log, note,
        gitRevision: rt.gitRevision,
        // The two outward routes: reached only when neither --source nor the plugin cache answered,
        // which is a machine with no `claude` CLI, or a first run before the core plugin lands.
        fetchArchive: () => rt.fetchArchive({ repoUrl }),
        clone: () => rt.cloneMain({ repoUrl }),
    });

    const cli: Cli = hasClaude
        ? rt.cliRunner('claude', { cwd: projectRoot, env: cliEnv, out: plain, fail: note }) as Cli
        : () => false;
    // The marketplaces this run already refreshed, so no later pass pays the round trip twice.
    const refreshed = new Set<string>();

    // THE MARKETPLACE KEY every stack spec of this run is spelled with: the key whose core is installed,
    // else a registration of the stack's repo, else the current name - read from the listings, never
    // assumed (brand.mts marketOf).
    const readRaw = () => (hasClaude ? rt.capture('claude', ['plugin', 'list', '--json'], { cwd: projectRoot, env: cliEnv }) : '');
    const readMarkets = () => (hasClaude ? plugins.parseMarketplaces(rt.capture('claude', ['plugin', 'marketplace', 'list', '--json'], { cwd: projectRoot, env: cliEnv })) : []);
    let market = BRAND.marketplace;
    let marketSeen: Ctx['marketSeen'] = { listing: [], marketplaces: [] };
    let rawListing: string | null = null;

    if (uninstallStamp)
        return runUninstall({ stamp: uninstallStamp, dataInfo, projectRoot, claudeDir, configDir, accountFile, accountUnread, backupDirs, env, hasClaude, claudeBroken, cli, readRaw, readMarkets, instructionsSeed: args.instructionsSeed, log, note, err, failures: () => failures });

    try
    {
        // With no --source the snapshot is the newest core entry in the plugin cache - so the core is
        // updated FIRST, or the run installs the release it is replacing. A handed --source was
        // resolved by a command that already did this (setup-plugin/references/source-protocol.md).
        // A plan is read-only: it changes no plugin, so it reads the cache as it stands.
        if (!args.source && !args.printPlan && hasClaude && plugins.corePluginOn(plugins.pluginRoutes(env)))
        {
            market = plugins.refreshStackSource({
                // Every scope's rows: an entry installed at several is refreshed at each of them.
                listing: () => plugins.parsePluginList(readRaw(), projectRoot, { everyScope: true }),
                marketplaces: readMarkets(), readMarketplaces: readMarkets,
                cli, refreshed, log, env,
            });
            marketSeen = null;          // registered and refreshed already - bootstrapSource has nothing to add
        }
        else if (hasClaude)
        {
            rawListing = readRaw();
            marketSeen = { listing: plugins.parsePluginList(rawListing, projectRoot, { byMarketplace: true }), marketplaces: readMarkets() };
            market = marketOf({ ...marketSeen, env }).key;
        }
        if (market !== BRAND.marketplace) log(`marketplace: ${market} (the key this install was registered under)`);
        const moved = hasClaude ? movedCatalog(readMarkets(), market) : null;
        if (moved) log(moved);
        const resolved = source.resolve();
        if (!resolved) return 1;
        // What this run READS of the last install: the project's stamp.
        const stampFile = stampLayer.stampFiles({ scope: args.scope, configDir, projectRoot }).read;
        const manifest = loadManifest(resolved.dir);
        // Task 3 (2.1.0): a legacy copy-route install that never wrote a stamp - the router's own test
        // (stamp.js legacyUnstamped), read BEFORE any layer prunes the old copies it is recognised by. Its
        // picks come off disk, and it is an install from before the ledger, like an older stamp's (below).
        const legacyUnstamped = !stampFile && stampLayer.legacyUnstamped(projectRoot, { manifest });
        // R10: the last run's ledger - what it wrote and manages here. Null for a stamp from before it
        // (and an unstamped legacy install): each layer then falls back to its old
        // evidence. No stamp at all is otherwise a project the stack has managed nothing in yet, so whatever
        // is already there is the user's.
        const priorLedger = stampFile ? stampLayer.readLedger(stampFile) : legacyUnstamped ? null : stampLayer.emptyLedger();
        // I3 (R47): args.js left '' when --scope was not given. `update` takes the
        // scope the LAST install actually used, from the stamp's own `scope:` line (a 1.x `global`
        // line maps to `user`, same as the CLI flag does), and so does an `install` over a stamp; with
        // no stamp an `install` is `local` (the default scope), an `update` `project` as it always was.
        if (!args.scope)
        {
            const rawStamped = stampFile ? stampLayer.readStampScope(stampFile) : '';
            const stamped = rawStamped.toLowerCase() === 'global' ? 'user' : rawStamped.toLowerCase();
            // m2 (I3 minor): the stamp's `scope:` line reaches the CLI unvalidated otherwise - a
            // hand-edited or corrupted stamp (`scope: bogus`, or un-lowercased `scope: Global`) must
            // never flow straight into `claude plugin install ... --scope <value>`. m3: nor into this
            // log, which the model reads as tool output - named by its length only, the N1 rule.
            if (stamped && !ENUMS.scope.values.includes(stamped))
            { log(`  scope: the stamp's scope line (${rawStamped.length} chars) is not project|user|local - falling back to project`); }
            args.scope = stamped && ENUMS.scope.values.includes(stamped) ? stamped : args.action === 'install' && !stampFile && !legacyUnstamped ? 'local' : 'project';
        }
        const cliScope = args.scope;
        // THE ONE-TIME MOVE (fixed-root.mts), before the run's first write into the project and AFTER the scope is
        // known (the update routes pass none, and a local-scope run leaves a team's folder): every stack entry of a folder an
        // earlier release left elsewhere goes under `.alfred`. A plan writes nothing and reads the folder where it is.
        if (args.printPlan) { for (const r of dataInfo.sources) log(`data root: ${r} moves to .alfred at the next update`); }
        else
        {
            if (!fixedRoot.moveToFixedRoot({ projectRoot, info: dataInfo, scope: args.scope, rt, log }).ok) return 1;
            dataInfo.root = dataRoot.DATA_ROOT_DEFAULT;
        }

        log(`action: ${args.action} [scope=${args.scope}, account=${configDir}]`);
        if (legacyUnstamped) log('no stamp: an unstamped legacy install - its picks are read from disk, an old name under its new one');

        // --seats-route: the switch. A local settings file the stack cannot write refuses it, and the run goes on as if the flag
        // were absent - so the refusal comes before the read-back, which takes the flag only when it survived.
        const seatsRouteWhy = args.seatsRoute ? settings.localUnusable(path.join(claudeDir, 'settings.local.json')) : '';
        if (seatsRouteWhy) { log(`!! seats route: .claude/settings.local.json is ${seatsRouteWhy} - not switched`); args.seatsRoute = ''; }
        // A workspace's seats route is its top's and members' together: a member-held seat is left out of the top's deny and a store
        // record follows the route, so switching one project would list a seat twice.
        const inWorkspace = Boolean(args.seatsRoute || args.printPlan) && workspace.inWorkspace({ projectRoot, stampFile, dataRoot: dataInfo.root });
        if (args.seatsRoute && inWorkspace)
        { log("!! seats route: a workspace's seats route is its top's and members' together - not switched here"); args.seatsRoute = ''; }
        // C5: at project and user scope a route switch only settings.local.json holds is personal, and
        // never decides what this run commits (plugins.js committedRoutes). The skills key reads the flag, settings.json's
        // value, the stack's own ledgered local value, then the env, in that order; the settings pass re-records the key's
        // ledger row when the flag or the ledgered value decided.
        const routes = plugins.committedRoutesAt({
            env, claudeDir, scope: args.scope, flag: args.seatsRoute,
            ledgerEnv: priorLedger && priorLedger.env ? priorLedger.env['settings.local.json'] || {} : null, log,
        });
        const routeKeyWrite = routes.skillsFrom === 'flag' || routes.skillsFrom === 'ledgered' ? String(routes.skills) : null;
        // R78, mode v2 stage 2: an install moved off `local` scope keeps the stack's rows in settings.local.json; only a
        // variable seed the stack wrote there goes, or it would read as this machine's override. `seeds` is what THIS run
        // would seed (the catalog default, the docs-versioning rule's answer), every seed the stack SHIPPED included (N2).
        const leavingLocal = Boolean(stampFile) && stampLayer.readStampScope(stampFile) === 'local' && args.scope !== 'local';
        // Stage 1 I2 (3.12): the stack's own `local` docs seed takes the new scope's default (docs.js
        // docsVersioningOnLeavingLocal) - read before leaveLocalScope moves anything; an answered --docs-versioning wins.
        let docsReseed: string | null = null;
        if (leavingLocal && !args.printPlan)
        {
            const rows: EnvRow[] = readJson(path.join(resolved.dir, 'meta', 'environment.json')).env || [];
            const seeds = Object.fromEntries(rows.filter((r: EnvRow) => r.seed !== false).map((r: EnvRow) => [r.key, [r.default, ...(r.former_defaults || [])]]));
            const docsAt = copy.resolveDocsRoot(projectRoot, args.scope);
            const ledgerOf = (f: string) => (priorLedger ? (priorLedger.env || {})[f] || {} : null);
            const varsFile = variables.fileOf(projectRoot, { env: {}, dataRoot: dataInfo.root });
            if (!args.docsVersioning)
            {
                try
                {
                    // An unreadable settings.local.json throws here: leaveLocalScope names it, and nothing is reseeded.
                    const localEnv = ((readJson(path.join(claudeDir, 'settings.local.json')) || {}).env) || {};
                    docsReseed = docs.docsVersioningOnLeavingLocal({ projectRoot, dataRoot: dataInfo.root, docsPath: docsAt, held: [
                        { value: variables.read(varsFile).values.ALFRED_CODE_DOCS_VERSIONING, rows: ledgerOf('.variables') },
                        { value: typeof localEnv === 'object' && !Array.isArray(localEnv) ? localEnv.ALFRED_CODE_DOCS_VERSIONING : undefined, rows: ledgerOf('settings.local.json') }] });
                }
                catch (e) { note(`the docs versioning could not be read for the scope move (${(e as Error).message}) - it stays as it is`); }
            }
            // The local scope's own seed is `local` whatever the rule answers now: it never reads as the user's value.
            seeds.ALFRED_CODE_DOCS_VERSIONING = [docs.docsVersioningSeed({ projectRoot, docsPath: docsAt }), 'local'];
            const migrations = envMigrations(readJson(path.join(resolved.dir, 'meta', 'migrations.json')));
            for (const [key, shippedSeed] of migrations.reseed) (seeds[key] ??= []).push(shippedSeed);
            settings.leaveLocalScope({
                claudeDir, seeds, renames: migrations.renames, log, note,
                // R10: the ledger says exactly which local keys the stack wrote; the seeds are the fallback.
                ledgerEnv: priorLedger && priorLedger.env ? priorLedger.env['settings.local.json'] || {} : null,
                variablesFile: variables.fileOf(projectRoot, { env: {}, dataRoot: dataInfo.root }),
                ledgerVariables: priorLedger && priorLedger.env ? priorLedger.env['.variables'] || {} : null,
            });
        }

        // --- the six lists, narrowed to this project -------------------------------
        let lists: Lists = {
            skills: manifest.skills, agents: manifest.agents, rules: manifest.rules,
            hooks: manifest.hooks, plugins: manifest.plugins, mcps: manifest.mcps,
        };
        let picked: Set<string> | null = null;
        // On --installed-only, what the user PICKED (disk, the stamp's picks, --add, what those
        // require) - the stamp records that, never everything the enabled entries carry, or the next
        // closure would run over items no one picked.
        let stampPicks: Set<string> | null = null;
        let carriedPicks: PickLists | null = null;
        // The whole listing, read once: the read-back, --plan-out and a --drop's disable all use it.
        let listing: Effective | null = null;
        // The stack entries a --drop took out of the plugin set - disabled by the plugins layer, or
        // the dropped skill keeps loading through them.
        let dropEntries: ReturnType<typeof droppedByDrop> = [];
        let leftOut: ReturnType<typeof selection.leftOut> = [];
        const always = readJson(path.join(resolved.dir, 'meta', 'recommendations.json')).always || {};
        // The off-state surfaces this run may write back: a walk's selection answers the agents
        // layer, and the hooks layer when it carries hook lines (none = every hook, as on disk); a
        // read-back answers only what it found evidence of.
        let answered = { hooks: true, agents: true };
        // R109: a former stack pick is dropped here, once per run, and never touched on the machine.
        const formerSaid = new Set<string>();
        // Task 22: a skill or seat a release renamed is read under its new name wherever an older
        // install or a caller names it the old way - the stamp's picks, a disk copy, a seat deny (in
        // readBack) and these selection lines - with one line per rename per run.
        const renaming = { renamed: manifest.renamed, log, said: new Set<string>() };
        args.add = selection.renameLines(selection.dropFormerPicks({ lines: args.add, log, said: formerSaid }), renaming);
        args.drop = selection.renameLines(args.drop, renaming);
        // workspace.json (2026-11-10): the run's own old record converts before the workspace pass reads it, whatever the
        // switch says - the conversion carries every value; --print-plan writes nothing.
        if (!args.printPlan && args.action !== 'uninstall') workspace.convertOwn({ projectRoot, env, dataRoot: dataInfo.root, log: (m) => log(`  ${m}`) });
        // Workspace layering (workspace.js prepare): the chain, this project's ignores and own lines, and the parent's set.
        const wsPrep = workspace.prepare({ projectRoot, env, args, sourceDir: resolved.dir, rt, log, note, dataRoot: dataInfo.root, manifest: manifest as unknown as NonNullable<PrepareArgs['manifest']> });
        // D2 rank 2: a linked child whose chain holds a docs versioning is not reseeded - the stack's own local seed leaves through the remover.
        if (wsPrep.on && wsPrep.members.length && chainValueOf(projectRoot, env, []) !== undefined) docsReseed = null;
        // Workspace stage 3 (links.mts): each kind's home - the store where git cannot commit a link, else .claude/<kind>. A local
        // install hides .claude first, and the stamped copies (either record, ruling 3) move in before the read-back.
        const writes = !args.printPlan && args.action !== 'uninstall';
        // D4: the agent-folder pass, with the docs versioning every rank but the carry gives (the carry exists after docsRootStep).
        let agentRecord: Ctx['agentRecord'] = { toldTracked: [], createdDirs: [], failed: [], failedWant: {} };
        if (writes)
        {
            let early = null;
            try
            {
                early = effectiveVersioning({ projectRoot, scope: args.scope, docsPath: copy.resolveDocsRoot(projectRoot, args.scope), dataRoot: dataInfo.root, env, flag: args.docsVersioning,
                    reseed: docsReseed, ledgerRows: ((priorLedger || {}).env || {})['.variables'] || {}, answeredEnv: null }).value;
            }
            catch (err) { note(`the docs versioning could not be read for the agent folders (${(err as Error).message}) - they stay as they are`); }
            agentRecord = agentFolders.apply({ projectRoot, claudeDir, scope: args.scope, log, rt,
                told: stampFile ? stampLayer.readToldTracked(stampFile) : [], created: stampFile ? stampLayer.readCreatedDirs(stampFile) : [] }, { versioning: early });
        }
        const homes: Homes = { skills: links.homeOf(projectRoot, 'skills', { rt, write: writes }), agents: links.homeOf(projectRoot, 'agents', { rt, write: writes }) };
        // What this run's writers add, update, remove or keep as the user's own (report.mts), and the user's-file lines already said.
        const report = createReport();
        const said = new Set<string>();
        if (writes) links.syncLinks({ projectRoot, prior: (stampFile ? stampLayer.readLinks(stampFile) : []).filter((e) => (homes[e.path.split('/')[0] ?? ''] as Home).state === 'visible'), rt, log, said, report });   // a scope move: links become copies before any write follows one
        const stampedLib: Partial<NonNullable<ReturnType<typeof stampLayer.readLibrary>>> = (stampFile && stampLayer.readLibrary(stampFile)) || {};
        // An older install held each agent as a flat `<name>.md`: at a recorded hash, or holding the stack's own text, it moves into a
        // folder; any other is the user's. A second pass, once the selection is known, takes a seat this run picks where git sees the folder.
        const flatSeats = writes ? flatSeatRecords({ stampFile, priorLedger, sourceDir: resolved.dir }) : null;
        if (flatSeats) links.migrateFlatAgents({ projectRoot, home: homes.agents, hashes: flatSeats.hashes, names: manifest.agents.map((f) => f.replace(/\.md$/, '')), isStacks: flatSeats.isStackText, log, said, report });
        for (const k of writes ? KINDS : [])
        {
            const rows = Object.keys((priorLedger && priorLedger.files) || {}).filter((r) => r.startsWith(`${k}/`)).map((r) => r.slice(k.length + 1).replace(/\.md$/, ''));
            if (links.moveIn({ projectRoot, kind: k, names: [...Object.keys(stampedLib[k] || {}), ...rows], home: homes[k], log }).failed.length) homes[k] = { ...homes[k], dir: path.join(claudeDir, k), store: false };
        }
        const [skillsDir, agentsDir] = [homes.skills.dir, homes.agents.dir];
        // Workspace stage 4c: the library rules live in the store, sent by the loader - native this run when it fails.
        let rulesDir = links.storeOf(projectRoot, 'rules');
        const heldTwice: string[] = [];   // stamped rules whose edited, unmarked .claude copy stays beside the store's
        if (writes)
        {
            let made = true;
            try { fs.mkdirSync(rulesDir, { recursive: true }); } catch (err) { made = false; log(`  !! rules stay in .claude this run: ${(err as NodeJS.ErrnoException).code}`); }
            const claimed = ruleClaim({ manifest, source: resolved, claudeDir, rulesDir: path.join(claudeDir, 'rules'), stampFile, legacyUnstamped });
            const unmarked = (n: string) => !nativeRules.hasMarker(readText(path.join(claudeDir, 'rules', `${n}.md`)));   // a marked file is the stack's native copy, never moved into the store
            const names = [...new Set([...Object.keys(stampedLib.rules || {}), ...manifest.rules.map((f) => f.replace(/\.md$/, '')).filter(claimed)])].filter(unmarked);
            if (!made || links.moveIn({ projectRoot, kind: 'rules', names, home: { store: true, dir: rulesDir }, log }).failed.length)
                rulesDir = path.join(claudeDir, 'rules');
            else for (const [n, h] of Object.entries(stampedLib.rules || {}))   // held twice: at its stamped hash the .claude copy goes; an edited one stays - writeNativeRules names it
            {
                const at = path.join(claudeDir, 'rules', `${n}.md`);
                if (!fs.existsSync(path.join(rulesDir, `${n}.md`)) || !fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() || nativeRules.hasMarker(readText(at))) continue;
                if (library.hashItem(at) === h) { fs.unlinkSync(at); report.remove('rule', n); }
                else heldTwice.push(n);
            }
        }
        else if (!fs.statSync(rulesDir, { throwIfNoEntry: false })?.isDirectory()) rulesDir = path.join(claudeDir, 'rules');
        // A joined child: what its parent holds of a linked kind is linked from the chain, never copied here. Its parent's set in
        // doubt, or the workspace switched off over links into a chain, what it links (links.inherited) stands in for that set.
        const recorded = stampFile ? stampLayer.readLinks(stampFile) : [];
        const lineOfLink = (e: LinkRow) => `${(e.path.split('/')[0] ?? '').slice(0, -1)} ${(e.path.split('/')[1] ?? '').replace(/\.md$/, '')}`;
        const top = wsPrep.members.length ? wsPrep.members[wsPrep.members.length - 1]?.root ?? null : null;
        const child = top || (!wsPrep.on && links.inherited(projectRoot, recorded).length) ? { top, holders: wsPrep.members.map((m) => m.root),
            parentLines: wsPrep.parentLines || links.inherited(projectRoot, recorded).map(lineOfLink),
            linked: { skills: homes.skills.store, agents: homes.agents.store && !routes.skills, rules: true } } : null;
        // What the stack recorded for each copy, read once before any run step rewrites one: the read-back, the drop and the copy step ask it.
        // A ledger row for a skill the project wrote under a catalog name (an earlier build recorded one) is no record of the stack's.
        const skillCheck = skillTest({ skillsDir, stampFile, manifest, sourceDir: resolved.dir });
        const records = recordView(stampFile, priorLedger);
        const catalog = new Set(manifest.skills.map((e) => e.split('|').pop()));
        for (const name of Object.keys(records.skills)) if (catalog.has(name) && skillCheck.foreign(name)) delete records.skills[name];
        const userAdds = [...args.add];
        const userDrops = [...args.drop];
        // This run's own read-back could not see the stack's plugin rows (selection.readBack `blind`).
        let readBlind = false;
        let installedBefore: string[] | null = null;
        // H4: no --selection, no --installed-only and no --all. A project with no install yet gets what init would recommend (the
        // baseline plus its detected stacks); one that already holds an install is refreshed as it is, never widened to the library.
        let defaultText: string | null = null;
        let defaultStacks: string[] = [];
        let defaultEvidence: string[] = [];
        let defaultSurface = false;
        const takeDefault = (): void =>
        {
            const chosen = projectDefaultSelection({ sourceDir: resolved.dir, projectRoot, env });
            if (chosen) { defaultText = chosen.text; defaultStacks = chosen.stacks; defaultEvidence = chosen.evidence; defaultSurface = chosen.needsSurface; }
            else log(NO_RECOMMENDATIONS_LINE);
        };
        const noSelectionGiven = !args.installedOnly && !args.selection && !args.all && args.action !== 'uninstall';
        // A stamp whose read-back then finds nothing installed (below) is no install to keep: it takes the default too.
        const keptByDefault = noSelectionGiven && Boolean(stampFile || legacyUnstamped);
        if (keptByDefault)
        {
            args.installedOnly = true;
        }
        else if (noSelectionGiven) takeDefault();
        if (args.installedOnly)
        {
            const raw = rawListing ?? readRaw();
            // Each row's on/off as this project loads it - a narrower scope's off over a broader row (a configure
            // drop at this scope) reads off, so the entry stays parked rather than coming back on.
            const effective = (rows: ListedRow[]) => plugins.withEffective(rows, engineOn({ configDir, claudeDir }));
            listing = effective(plugins.parsePluginList(raw, projectRoot));
            selection.dropFormerPicks({ listing, lastVersion: stampLayer.readVersion(stampFile), compare: compareVersions, log, said: formerSaid });
            const foreign = plugins.foreignEntries(resolved.dir);
            const stackListing = effective(plugins.parsePluginList(raw, projectRoot, { marketplace: market })).filter((r) => !foreign.has(r.name));
            const lastPicked = selection.renamePicked(stampLayer.readPicked(stampFile), renaming) as PickLists | null;
            // A9: a file holding none of its ledgered deny rows (a clone's; Claude Code makes it at the first approval) reads as the ledger.
            const ledgerDeny = (priorLedger && priorLedger.deny) || [], seen: Record<string, string[]> = {};
            const denyOf = (f: string) => (seen[f] ??= ([] as string[]).concat(((readJson(path.join(claudeDir, f)) || {}).permissions || {}).deny || []));
            const vouched = new Set(ledgerDeny.filter((d) => denyOf(d.file).includes(d.entry)).map((d) => d.file));
            const ghost = ledgerDeny.filter((d) => !vouched.has(d.file)).map((d) => d.entry);
            const readView = settings.readBackSettings(claudeDir, 'local');
            // With no install record on the hooks copy route with the core on, the merge takes the protective guards out of the off-list
            // settings.local.json holds, so the read-back does not read them as the hooks' off-switch either: a guard that comes back on is
            // wired this run, not dropped and named off again. The other names stay, and so does a value only settings.json holds - the user's.
            const localOffValue = ((readJson(path.join(claudeDir, 'settings.local.json')) || {}).env || {})[HOOKS_OFF_KEY];
            const localOff = typeof localOffValue === 'string' ? localOffValue : null;
            const offListReset = priorLedger === null && !routes.hooks && plugins.corePluginOn(routes);
            const backView = offListReset && localOff !== null ? { ...readView, env: { ...(readView.env || {}), [HOOKS_OFF_KEY]: withoutProtective(localOff, PROTECTIVE) } } : readView;
            const back = selection.readBack({
                claudeDir, skillsDir, agentsDir, linked: recorded.map(lineOfLink),
                foreignSkill: skillCheck.foreign,
                keptUnpicked: unpickedKeep({ picked: lastPicked, records, skillsDir, agentsDir, renamed: manifest.renamed, seat: { records, agentsDir, sourceDir: resolved.dir, render: copyRender({ routes }, 'agent'), coreSeats: stampLayer.readSeatsRoute(stampFile) === 'plugin' } }),
                listing: listing as unknown as ReadBackListing, stackListing: stackListing as unknown as ReadBackListing,
                // I2 / N5: the file this run writes, or at local scope settings.local.json laid over
                // settings.json for `env` and `permissions.deny` (settings.mts readBackSettings).
                settings: { ...backView, permissions: { ...readView.permissions, deny: [...([] as unknown[]).concat((readView.permissions || {}).deny || []), ...ghost] } },
                routes, manifest, sourceDir: resolved.dir,
                stampHooks: readStampHooks(stampFile),
                lastHooksRoute: stampLayer.readHooksRoute(stampFile),
                stampPicked: lastPicked,
                // 2.1.0: how the last run delivered the seats (null before 2.1.0 - its core carried the
                // always closure), and the seats whose deny the stack itself wrote (a deny gone from
                // one of those since is the user's hand-allow).
                seatsRoute: stampLayer.readSeatsRoute(stampFile),
                ledgerSeats: [...new Set(ledgerDeny.map((d) => stackSeat(d.entry)).filter((seat): seat is string => Boolean(seat)))],
                // A member's own pick held here is never the root's - a fresh walk too, for an add its last stamp write lost.
                held: [...((stampFile && stampLayer.readMemberPicks(stampFile)) || []), ...(wsPrep.on && !wsPrep.parent ? workspace.memberPicks(projectRoot, { seatsRoute: stampLayer.readSeatsRoute(stampFile) || 'library' }).lines
                    .filter((l) => !(((lastPicked as Record<string, string[] | undefined> | null) || {})[`${l.split(' ')[0]}s`] || []).some((e: string) => e.split('@')[0] === l.split(' ')[1])) : [])],
                always, marketplace: market, said: renaming.said, scope: cliScope, isOn: engineOn({ configDir, claudeDir }), log,
                sharedOnlyDeny: (leavingLocal && args.printPlan ? 'local' : args.scope) === 'local' ? settings.sharedOnlyDeny(claudeDir) : [],
                inertSeats: [...manifest.agents, ...manifest.retired.agents].map((f) => f.replace(/\.md$/, '')).concat(Object.keys((manifest.renamed || {}).agents || {})),
            });
            if (!back.installed && keptByDefault)
            {
                // The stamp is there, the install is not (its folders were removed by hand): the fresh-install default, said once.
                args.installedOnly = false;
                log(NOTHING_INSTALLED_LINE);
                takeDefault();
            }
            else if (!back.installed)
            {
                err(`error: --installed-only found nothing installed under ${claudeDir} - run 'install' (or /alfred-code:init) first\n`);
                return 1;
            }
            else
            {
                if (keptByDefault) log(KEEP_EXISTING_LINE);
                // Ruling 6: a joined child's linked items are installed as its links record lists them; a project with no chain (an
                // unlisted child) keeps what it linked from one as its own picks.
                for (const e of child ? recorded : wsPrep.on ? links.inherited(projectRoot, recorded) : [])
                    for (const k of (child ? (child.linked as Record<string, boolean | undefined>)[e.path.split('/')[0] ?? ''] : (homes[e.path.split('/')[0] ?? ''] as Home).store) ? (['lines', 'closeFrom'] as const) : []) if (!back[k].includes(lineOfLink(e))) back[k].push(lineOfLink(e));
                // 4c: a joined child's inherited rules are sent by the loader from above, so each is installed here with no copy.
                const ignored = new Set((wsPrep.ignores || []).map((i) => `${i.category} ${i.name}`));
                for (const l of child ? child.parentLines.filter((x) => x.startsWith('rule ') && !ignored.has(x)) : [])
                    for (const k of (['lines', 'closeFrom'] as const)) if (!back[k].includes(l)) back[k].push(l);
                leftOut = selection.leftOut({ parked: back.parked, deny: back.deny, seats: [...manifest.agents, ...manifest.retired.agents].map((f) => f.replace(/\.md$/, '')).concat(Object.keys((manifest.renamed || {}).agents || {})) });
                readBlind = Boolean(back.blind);
                installedBefore = back.lines;
                // A joined child follows its parent: what the parent holds minus what this project ignores, plus its own picks.
                if (wsPrep.parentLines && back.blind)
                    log("  !! workspace: this project's plugin listing could not be read - nothing inherited is added or dropped this run");
                else if (wsPrep.parentLines)
                {
                    const parentLines = wsPrep.parentLines;
                    if (!args.printPlan)
                        wsPrep.ignores = workspace.recordWord({ projectRoot, env, dataRoot: wsPrep.fileRoot, parentLines: wsPrep.parentLines, ignores: wsPrep.ignores, drops: userDrops, adds: userAdds, log });
                    const own = wsPrep.ownPrior ?? back.lines.filter((l) => !parentLines.includes(l));
                    const d = workspace.delta({ effective: workspace.effectiveLists({ parentLines: wsPrep.parentLines, ignores: wsPrep.ignores, own }), installed: back.lines });
                    // Stage 6 M6 (3.12): a whole hook this project's own ALFRED_CODE_HOOKS_OFF names (typed by hand - a walk's
                    // drop writes an `ignore` line) stays off: the parent's set no longer adds it back, so the off-list keeps it.
                    // A walk's --add of the hook is the user's newer word and turns it on.
                    // With no install record on the hooks copy route with the core on, and an off-list in settings.local.json,
                    // `backView` has the protective guards taken out of that off-list (`offListReset`; else it is `readView`),
                    // so a guard the merge turns back on is not filtered out of the parent's add.
                    const offHere = { ALFRED_CODE_HOOKS_OFF: String(envOf(backView.env || {}, 'HOOKS_OFF') ?? '') };
                    d.add = d.add.filter((l) =>
                    {
                        if (!l.startsWith('hook ') || userAdds.includes(l) || !hookDisabled(l.slice(5), offHere)) return true;
                        log(`  workspace: hook ${l.slice(5)} stays off here - this project's ALFRED_CODE_HOOKS_OFF names it`);
                        return false;
                    });
                    for (const l of d.add) if (!args.add.includes(l)) args.add.push(l);
                    for (const l of d.drop) if (!args.drop.includes(l) && !userAdds.includes(l)) args.drop.push(l);
                    log(`  workspace: from ${wsPrep.parent!.rel} - ${d.add.length} added, ${d.drop.length} dropped`);
                }
                const withAdds = selection.addLines(back.lines, args.add, log);
                const graph = readJson(path.join(resolved.dir, 'meta', 'stack-graph.json'));
                // The always-on rules and skills are locked: the read-back adopts them whatever the
                // disk says, so a drop of one would come straight back on the next update. (A skill's own
                // per-project lever is `skillOverrides`, which leaves the copy in place.)
                const locked = selection.lockedLines(always);
                for (const l of args.drop.filter((d) => locked.has(d)))
                    log(`installed-only: --drop ${l} not applied - locked, every install carries it`);
                // A hook copied here that the stored ALFRED_CODE_HOOKS_OFF names whole (readBack, a copy route) is dropped like
                // `--drop 'hook <name>'`: its copy and wiring go, and the off-list keeps the whole name
                // the stored list holds on every copy route (W5). A walk's --add of it is newer.
                const offDrops = back.offCopies.map((n) => `hook ${n}`).filter((l) => !args.add.includes(l));
                const drops = [...new Set([...args.drop, ...offDrops])].filter((d) => !locked.has(d));
                // A drop runs BEFORE the closure, so an item something kept still requires comes straight
                // back and is reported - the walk's own closure would have kept it, and a drop the next
                // update's closure undoes is no drop at all.
                const withDrops = selection.dropLines(withAdds, drops, log);
                // A deny row an older install left stands for 'never picked' until this run removes it - a seat an --add
                // REQUIRES is taken with it (the add is the user's newest word); the closure over the kept
                // picks still leaves a denied seat out.
                const addSeats = new Set<string | null>(graph.catalog && args.add.length ? computeClosure(graph, {
                    skills: args.add.filter((l) => l.startsWith('skill ')).map((l) => l.slice(6)), agents: args.add.filter((l) => l.startsWith('agent ')).map((l) => l.slice(6)),
                    rules: args.add.filter((l) => l.startsWith('rule ')).map((l) => l.slice(5)), mcps: [], plugins: [],
                }).agents : []);
                const closeDeny = back.deny.filter((d) => !addSeats.has(stackSeat(d)));
                const close = (lines: string[], from: string[], say: Log) => selection.closeLines(lines, { from, graph: graph.catalog ? graph : null, parked: back.parked, deny: closeDeny, log: say });
                const from = [...back.closeFrom, ...args.add].filter((l) => !drops.includes(l));
                let closed = close(withDrops, from, log);
                // A layer the closure brought in is carried now, so the locked set joins it in THIS run - adopted only by the
                // next update, one update was not the fixed point.
                // An always seat this run's --drop switched off is not adopted back (its deny lands only now).
                const adopted = selection.adoptAlways({ lines: closed, always, log, deny: back.deny, coreOn: plugins.corePluginOn(routes) && [null, 'plugin'].includes(stampLayer.readSeatsRoute(stampFile)) })
                    .filter((l) => closed.includes(l) || !drops.includes(l));
                if (adopted.length > closed.length)
                    closed = close(adopted, [...from, ...adopted.filter((l) => !closed.includes(l))], log);
                args.dropApplied = drops.filter((l) => !closed.includes(l));
                for (const l of drops.filter((d) => closed.includes(d)))
                    log(`installed-only: --drop ${l} not applied - something kept requires it (named in the required line above)`);
                if (args.dropApplied.length)
                    dropEntries = droppedByDrop({ kept: close(withAdds, [...back.closeFrom, ...args.add], () => {}), closed, stackListing, sourceDir: resolved.dir, drop: args.dropApplied, routes, market, log });
                stampPicks = new Set(closed.filter((l) => back.closeFrom.includes(l) || args.add.includes(l) || !withDrops.includes(l)));
                // A blind read keeps every pick the last stamp recorded and this run cannot see, verbatim
                // with its home, so the next update with a readable listing still carries it across.
                if (back.blind && lastPicked)
                {
                    const picks = stampPicks;
                    const applied = args.dropApplied;
                    const unseen = (line: string) => (e: string) => !picks.has(`${line} ${splitPick(e).name}`) && !applied.includes(`${line} ${splitPick(e).name}`);
                    carriedPicks = { skills: lastPicked.skills.filter(unseen('skill')), agents: lastPicked.agents.filter(unseen('agent')) };
                }
                picked = selection.parseSelection(closed.join('\n'));
                answered = back.answered;
            }
        }
        if (!args.installedOnly && (args.selection || defaultText !== null))
        {
            let text = defaultText ?? '';
            if (defaultText === null)
            {
                try { text = fs.readFileSync(args.selection, 'utf8'); }
                catch { err(`selection file not found: ${args.selection}\n`); return 1; }
            }
            const given = selection.renameLines(selection.dropFormerPicks({ lines: text.split('\n'), log, said: formerSaid }), renaming);
            // O4: a hand-written partial selection is closed now, not at the next update; the walk's own adds nothing.
            const selGraph = readJson(path.join(resolved.dir, 'meta', 'stack-graph.json'));
            let closedSel = selection.closeSelection(given, { graph: selGraph, log });
            // The locked always-on rules and skills join it now too: the first update adopts them whatever the file
            // said, so leaving them to it made the install and its first update disagree (burn-down Task 5's finding).
            // An always seat stays the selection's word - its off-switch is the deny the walk's answer writes.
            const adoptedSel = selection.adoptAlways({ lines: closedSel, always, log, coreOn: false, label: 'selection' });
            if (adoptedSel.length > closedSel.length) closedSel = selection.closeSelection(adoptedSel, { graph: selGraph, log });
            const chosen = selection.parseSelection(closedSel.join('\n'));
            picked = chosen;
            // A joined child installs its parent's set minus its ignores whatever rows the walk's selection kept.
            if (wsPrep.parentLines)
            {
                const inherited = workspace.effectiveLists({ parentLines: wsPrep.parentLines, ignores: wsPrep.ignores }).filter((l) => !chosen.has(l));
                for (const l of inherited) chosen.add(l);
                if (inherited.length) log(`  workspace: from ${wsPrep.parent!.rel} - ${inherited.length} row(s) the selection left out taken from the parent`);
            }
            answered = { hooks: [...picked].some((l) => l.startsWith('hook ')), agents: true };
        }
        if (picked) lists = selection.applySelection(lists, picked);
        if (defaultText !== null)
        {
            log(defaultPickedLine(defaultStacks, defaultEvidence, lists.skills.length, lists.agents.length));
            if (defaultSurface) log(SURFACE_LINE);
        }
        for (const line of args.add)
        {
            const [category, name] = line.split(' ');
            const key = (Object.keys(selection.CATEGORY) as (keyof typeof selection.CATEGORY)[]).find((k) => selection.CATEGORY[k].line === category);
            if (key === undefined || !(lists[key] || []).some((e) => selection.CATEGORY[key].name(e) === name))
                note(`--add ${line} names nothing this release ships - ignored`);
        }

        if (args.printPlan)
        {
            for (const line of selection.renderPlan(lists)) plain(line);
            plain(`plan answered: hooks=${answered.hooks ? 'yes' : 'no'} agents=${answered.agents ? 'yes' : 'no'}`);
            const seatsSwitch = plugins.seatsSwitch({ inWorkspace, sharedKey: plugins.sharedSkillsKeyAt({ claudeDir, scope: args.scope }), localUnusable: settings.localUnusable(path.join(claudeDir, 'settings.local.json')) });
            plain(`plan routes: skills=${routes.skills ? 'plugin' : 'copy'} hooks=${routes.hooks ? 'plugin' : 'copy'} skills-from=${routes.skillsFrom} seats-switch=${seatsSwitch}`);
            if (args.planOut)
            {
                if (!listing) listing = hasClaude ? plugins.parsePluginList(rt.capture('claude', ['plugin', 'list', '--json'], { cwd: projectRoot, env: cliEnv }), projectRoot) : [];
                const inv = selection.planInventory({
                    lists, listing: listing as unknown as ReadBackListing, answered, leftOut, pluginCatalog: manifest.catalogs.plugins.map((id) => id.split('@')[0] ?? ''),
                });
                // What a child's read-back checks before it trusts this set (workspace.js readPlan): which folder it is
                // from, whether its listing was seen, the failures so far, and a settings file read as {} without a word.
                // `before`, the set this run read back, is what workspace.js plan diffs the projection against.
                Object.assign(inv, { root: workspace.realKey(projectRoot), blind: !hasClaude || readBlind, failures, unreadable: settings.unreadableSettings(claudeDir), before: installedBefore });
                fs.writeFileSync(args.planOut, JSON.stringify(inv, null, 2) + '\n');
            }
            return 0;
        }

        // A seat this run picks whose flat file in `.claude/agents` nothing recorded, on a stamp with no ledger and in a folder git sees:
        // the copy the stack wrote before the ledger existed, so it moves to its folder and the run's own write takes its place. A
        // stamp whose core carried the seats never had a stack copy on disk, so a flat file there is the user's.
        if (flatSeats && !homes.agents.store && !flatSeats.ledgerHeld && stampLayer.readSeatsRoute(stampFile) !== 'plugin')
        {
            const flatHere = (name: string) => path.join(projectRoot, '.claude', 'agents', `${name}.md`);
            links.migrateFlatAgents({ projectRoot, home: homes.agents, hashes: flatSeats.hashes, names: lists.agents.map((f) => f.replace(/\.md$/, '')), isStacks: (name, file) => file === flatHere(name), log, said, report });
        }

        // --- the run ---------------------------------------------------------------
        // What a release retired from the MCP catalog and this run still prunes: the first update past
        // a retirement only (mcp.dueRetired) - after it, the name is the user's add-back registration.
        const versionDue = mcp.dueRetired({
            names: manifest.retired.mcps, rows: readRetiredPlugins(resolved.dir),
            lastVersion: stampLayer.readVersion(stampFile), compare: compareVersions,
        });
        // ... and the names the renames left behind, on the first update past their successor's retirement (mcp.dueLegacy).
        const legacyDue = mcp.dueLegacy({
            renamed: manifest.renamed.mcps, rows: readRetiredPlugins(resolved.dir),
            lastVersion: stampLayer.readVersion(stampFile), compare: compareVersions,
        });
        // R10: at project scope the ledger answers exactly - a retired name's .mcp.json entry is pruned only
        // when the last run recorded it and nobody changed it since; the version gate is the fallback
        // for a stamp with no ledger, and for a name the file does not hold. An edited entry stays due on
        // the version gate, so retireMcps names it once with its remove command instead of keeping it silently.
        // At local and user scope the account file answers the same way (final review A2): a name the ledger records there stays
        // due while the file holds it at that hash, or cannot be read - so a remove that failed, an unreadable file or a missing
        // CLI on the first update past the retirement is retried by the next, as its '!!' line says.
        const heldMcp = mcp.registrationsAt({ scope: 'project', mcpFile, projectRoot }).servers;
        const recordedAt = cliScope !== 'project' && priorLedger && priorLedger.mcpAt ? priorLedger.mcpAt[cliScope] || {} : {};
        const atScope = Object.keys(recordedAt).length ? mcp.registrationsAt({ scope: cliScope, mcpFile, accountFile, projectRoot }) : null;
        const stillHeld = (n: string) => Boolean(recordedAt[n]) && atScope !== null && (atScope.state === 'unreadable' || (Boolean(atScope.servers[n]) && recordedAt[n] === stampLayer.entryHash(atScope.servers[n])));
        const walked = manifest.retired.mcps.filter((n) => !mcp.SELECTION_TOKENS.includes(n));
        const ledgerMcp = priorLedger && priorLedger.mcp;
        const retiredMcpsDue = ledgerMcp && cliScope === 'project'
            ? walked.filter((n) => (heldMcp[n] && ledgerMcp[n] === stampLayer.entryHash(heldMcp[n])) || versionDue.includes(n))
            : walked.filter((n) => versionDue.includes(n) || stillHeld(n));
        // The fields the steps fill in (library, held, versioning, respelledSeeds) are set before the step that reads them; the one cast is here.
        const ctxInit: Omit<Ctx, 'library' | 'held' | 'versioning' | 'respelledSeeds'> = {
            args, env, cliEnv, log, note, plain, cli, rt, source: resolved, manifest, lists, routes,
            projectRoot, claudeDir, skillsDir, agentsDir, rulesDir, homes, child, configDir, mcpFile, home, stampFile,
            hasClaude, claudeBroken, picked, defaultPicked: defaultText !== null, answered, dropEntries, cliScope, refreshed, routeKeyWrite,
            market, marketSeen, readMarkets, retiredMcpsDue, leavingLocal, docsReseed, ledger: priorLedger, legacyUnstamped,
            dataInfo, heldTwice, report, said, agentRecord,
            // The MCP plugin and server names the renames left behind (manifest `renamed.mcps`), and the ones this run prunes.
            legacyMcps: mcp.renamedFrom(manifest.renamed.mcps), legacyMcpsDue: legacyDue,
            // What this run took out of the servers an earlier release shipped, said once at the end of the retire step.
            retiredServers: { removed: [], backs: new Map(), projectPruned: false },
            // A-M2/M3: the account file a user- or local-scope registration lives in, the registrations
            // read from each scope (once per run), and the names kept as another server's.
            accountFile, backupDirs,
            mcpRegs: {}, mcpForeign: new Map(), mcpSaid: new Set(),
            // The deniedMcpServers entries an earlier release wrote (the stamp's mcp-denied: line).
            mcpDenied: { prior: stampLayer.readMcpDenied(stampFile), now: null },
            // M9 (R132): what the full copy route switched off here - the stamp's record, this run's
            // own stand-down, and what a switch back could not enable yet.
            standDown: { prior: stampLayer.readStoodDown(stampFile), now: [], owed: null },
            // M3: the skills a same-named project folder kept from this run - never recorded as the stack's picks.
            foreignSkills: new Set(),
            foreignSeats: new Set(),
            records, skillTest: skillCheck,
            // The instruction file's name: this run's answer (--instructions-file), else the stamp's, else AGENTS.md.
            instructionsAnswer: args.instructionsFile || stampLayer.readInstructionsAnswer(stampFile),
            instructionsKind: args.instructionsFile || stampLayer.readInstructionsFile(stampFile),
            // Workspace layering: prepare's answer, this run's own --add lines, and whether its read-back was blind.
            workspace: wsPrep, userAdds, workspaceBlind: readBlind, installedBefore,
        };
        const ctx = ctxInit as Ctx;
        // The store's rename (item 3), after the context: the retired copies this same update prunes are judged by its own prune test.
        const pruned = retiredCopiesPruned(ctx);
        const stackFiles = installedPaths({
            hooks: [...new Set(manifest.catalogs.hooks.map((e) => e.split('::')[0] ?? '')), ...pruned.hooks], engines: HOOK_ENGINES, modules: HOOK_MODULES,
            skills: manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''), agents: manifest.agents, rules: [...manifest.rules, ...pruned.rules],
        });
        const secrets = secretsStep({ projectRoot, info: dataInfo, log, stackFiles });
        const pinSnapshot = args.keepPins
            ? pinsLayer.snapshotPins({ files: pinFiles(ctx), log })
            : null;

        copy.removeDropped({
            drop: args.dropApplied || [], log, report, keep: (category, name) => droppedKeep(ctx, category, name),
            dirs: { skill: skillsDir, agent: agentsDir, rule: rulesDir, hook: path.join(claudeDir, 'hooks') },
            shipped: {
                skill: manifest.catalogs.skills.map((e) => e.split('|').pop() ?? ''),
                agent: manifest.agents.map((e) => e.replace(/\.md$/, '')),
                rule: manifest.rules.map((e) => e.replace(/\.md$/, '')),
                hook: manifest.catalogs.hooks.map((e) => (e.split('::')[0] ?? '').replace(/\.js$/, '')),
            },
        });
        runLayers(ctx);

        if (pinSnapshot)
        {
            pinsLayer.restorePins({ snapshot: pinSnapshot, files: pinFiles(ctx), log });
            // A restored pin value lands AFTER copyLibrary already hashed the agent it edited, so the
            // recorded hash is stale - re-hash what --keep-pins just touched, or the next check reads
            // a kept pin as drift.
            rehashKind(ctx.library && ctx.library.agents, agentsDir);
        }
        if (ctx.routes.skills) carryRecords(ctx);

        pruneDroppedCopies(ctx);
        const secretsAt = secretsRecord(ctx, secrets);
        // The links: every item in a store is wanted; a kind git sees is wanted by what this run copied, so its line is said.
        const storeList = (k: Kind) => { try { return fs.readdirSync(homes[k].dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } };
        const copied = (k: Kind) => (k === 'skills' ? lists.skills.map((e) => e.split('|').pop() ?? '') : ctx.routes.skills ? Object.keys((ctx.library && ctx.library.agents) || {}) : lists.agents.map((a) => a.replace(/\.md$/, '')));
        const keptOnly = new Set(ctx.held ? ctx.held.keepOnly : []);
        const want = KINDS.flatMap((k) => (homes[k].store ? [...new Set([...storeList(k), ...(child && child.linked[k] ? copied(k) : [])])] : ['visible', 'unknown'].includes(homes[k].state) ? copied(k) : []).filter((name) => !keptOnly.has(`${k.slice(0, -1)} ${name}`)).map((name) => ({ kind: k, name })));
        // What the run links into the root's own .claude/skills: the skills a child may also list, which the root then hides (child-hide.mts).
        ctx.linkedSkills = want.filter((w) => w.kind === 'skills').map((w) => w.name);
        const linkRecord = links.syncLinks({ projectRoot, members: child ? wsPrep.members : [], want, prior: recorded, keep: !wsPrep.on, rt, log, said, report, pruneDangling: true });
        nameUsersItems(ctx, linkRecord);
        stampLayer.writeStamp({
            source: resolved as unknown as StampArgs['source'], action: args.action, scope: args.scope, configDir, projectRoot,
            hooksCatalog: manifest.catalogs.hooks, hooksRoute: ctx.routes.hooks ? 'plugin' : 'copy', seatsRoute: ctx.routes.skills ? 'library' : 'copy',
            version: releaseVersion(resolved.dir), log, note,
            picked: withoutForeign(stampPickLists(lists, stampPicks, carriedPicks), ctx.foreignSkills, ctx.flatOwnSeats),
            stoodDown: stoodDownRecord(ctx),
            mcpDenied: ctx.mcpDenied.now || ctx.mcpDenied.prior,
            toolIgnores: ctx.toolIgnores || stampLayer.readToolIgnores(stampFile),
            library: ctx.library || { skills: {}, agents: {}, rules: {} },
            ledger: ledgerOf(ctx) as unknown as StampArgs['ledger'],
            data: { secrets: secretsAt },
            instructionsFile: ctx.instructionsAnswer,
            ownPicks: ctx.ownPicks, ownEnv: ctx.variablesFile ? null : stampLayer.readOwnEnv(stampFile), instructionsBoth: stampLayer.readInstructionsBoth(stampFile),
            memoryLift: ctx.memoryLift === undefined ? stampLayer.readMemoryLift(stampFile) : ctx.memoryLift,
            untrackTold: Array.isArray(ctx.untrackTold) ? ctx.untrackTold : stampLayer.readUntrackTold(stampFile), links: linkRecord, memberPicks: ctx.held ? ctx.held.lines : [], keptOnly: ctx.held ? ctx.held.keepOnly : [],
            answeredEnv: Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(stampFile),
            toldTracked: ctx.agentRecord.toldTracked,
            createdDirs: ctx.agentRecord.createdDirs,
        });
        // W1: after the stamp, which this run writes whole from its own ledger - a row dropped before it would come back.
        // A .variables git tracks that this run does not write (variablesStep: a local-scope run) is the team's: each equal
        // value is named, none removed (3.12).
        const linkedChild = isLinkedChild(ctx);
        const noRepo = Boolean(ctx.versioning.advice && ctx.versioning.advice.noRepo);
        if (linkedChild || noRepo)
        {
            const own = variables.fileOf(projectRoot, { env: {}, dataRoot: ctx.dataInfo.root });
            if (linkedChild && (ctx.variablesFile || (fs.existsSync(own) && variables.tracked(own))))
                workspace.pruneChained(projectRoot, { env, log: (l) => log(`  ${l}`), write: Boolean(ctx.variablesFile) });
            // D3: the stack's own seed of the docs versioning, once the workspace answers it - or, outside any git repository, never
            // seeded (only a chosen value chains) - the same write rule.
            // No advice (the read failed) has no firm mark to judge the seed by: the remover waits for the next run.
            if (ctx.versioning.advice) workspace.pruneVersioningSeed(projectRoot, { env, advice: ctx.versioning.advice, log: (l) => log(`  ${l}`), write: Boolean(ctx.variablesFile),
                answeredEnv: Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(stampFile) });
            else if (variables.read(own).values[DOCS_VERSIONING_KEY] !== undefined) log(`  workspace: ${DOCS_VERSIONING_KEY} in ${path.relative(projectRoot, own).split(path.sep).join('/')} is left as it is - the docs versioning advice could not be read this run`);
        }

        if (args.action === 'install' || args.action === 'update') for (const l of workspace.ruleNotes({ projectRoot, env })) log(`  ${l}`);
        // The projects below take this run's excludes now, not at their own next run (workspace.js refreshBelow, 2026-11-10).
        // --print-plan returned before the stamp; a project with its switch off is left alone.
        if ((args.action === 'install' || args.action === 'update') && ctx.workspace && ctx.workspace.on && fs.existsSync(path.join(claudeDir, BRAND.stamp)))
        {
            try
            {
                // The keep's record writes wait for the run's lock to be released; the rows a parent sets aside are read after them.
                childKeep.writeBack(ctx.held ? ctx.held.rewrite : [], { top: projectRoot, log });
                const aside = childKeep.asideRows(projectRoot, { env, dataRoot: dataInfo.root });
                workspace.refreshBelow({ projectRoot, env, log, warnUnignored: (root, file) => warnUnignoredLocal(root, file, { rt, log }), release: args.action === 'update' ? releaseVersion(resolved.dir) : '', compare: compareVersions, aside });
            }
            catch (e) { note(`workspace: the refresh of the projects below stopped - ${(e as Error).message}`); }
            // After the re-link: the keys that hide each child's copy of a skill this root links are read as the run leaves the children.
            try { if (childHide.syncSkillKeys(ctx as unknown as CtxFor<typeof childHide.syncSkillKeys>).created) warnUnignoredLocal(projectRoot, path.join(claudeDir, 'settings.local.json'), ctx); }
            catch (e) { note(`workspace: the skillOverrides keys for the projects below could not be written - ${(e as Error).message}`); }
        }

        // After every settings write of the run: an update from an older release leaves the shared settings.json as `{}`.
        settings.dropEmptySharedSettings({ file: path.join(claudeDir, 'settings.json'), tracked: (at) => gitTracks(ctx, at), log, note });

        summarise(ctx, failures);
        // A1 (R10): the same line the SessionStart hook says, from the same pure function - a node that one `nvm uninstall` removes.
        if (args.action === 'install' || args.action === 'update')
        {
            const nvmLine = nvmPathWarning({ execPath: process.execPath, pathEnv: env.PATH, home, platform: process.platform, exists: fs.existsSync });
            if (nvmLine) log(`  ${nvmLine}`);
        }
        if (args.action === 'install' || args.action === 'update') for (const line of [ctx.report.line(TOP_REL), ...(ctx.report.changedSessionItems() ? [NEW_SESSION_LINE] : [])]) log(line);
        return 0;   // fail-soft by design: a step that failed is REPORTED, never fatal
    }
    catch (e)
    {
        err(`error: ${(e as Error).message}\n`);
        return 1;
    }
    finally { source.cleanup(); }
}

if (IS_MAIN) Promise.resolve().then(() =>
{
    blockingStdio();
    process.exitCode = main(process.argv.slice(2), process.env, {
        out: (s: string) => process.stdout.write(s),
        err: (s: string) => process.stderr.write(s),
    });
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });

