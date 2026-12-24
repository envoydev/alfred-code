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
import * as settings from './settings.mts';
import { stackSeat } from '../derive-state-command.mts';
import * as stampLayer from './stamp-command.mts';
import { HOOKS_OFF_KEY } from './hooks-off-constants.mts';
import { withoutProtective } from './hooks-off-merge.mts';
import * as workspace from './workspace.mts';
import { hasMarker } from './native-rules.mts';
import * as fixedRoot from './fixed-root.mts';
import * as runtime from './runtime.mts';
import { snapshotSessionError } from './run-session.mts';
import { RUN_SESSION_FILE, SESSION_ENV } from './run-session-constants.mts';
import { readJson } from './json-file.mts';
import { BRAND, marketOf, movedCatalog } from './brand.mts';
import { blockingStdio, envOf, PROTECTIVE } from '../../stack/hooks/hook-prelude.mts';
import { defaultPickedLine } from '../default-selection/apply.mts';
import { NOTHING_INSTALLED_LINE, SURFACE_LINE } from '../default-selection/constants.mts';
import type { Env, MainIo, UninstallStamp, Cli, PickLists, LinkRow, ReadBackListing } from './alfred-code-types.mts';
import { unpickedKeep, copyRender } from './alfred-code-copy.mts';
import { engineOn } from './alfred-code-mcps.mts';
import { runUninstall, readStampHooks } from './alfred-code-ledger.mts';
import type { InstallerContext } from './alfred-code-context.mts';
import { denyOf, effective, lineOfLink, log, note, plain, readMarkets, readRaw, takeDefault } from './alfred-code-steps.mts';
import { leavingLocalReseed } from './alfred-code-steps.mts';
import { dropAndClosure, layersAndStamp, listsStep } from './alfred-code-steps-2.mts';
import { ownCopies } from './move-aside.mts';
import { agentsStep, malformedRefusal } from './agents-step.mts';
import { heldUnread } from '../../stack/hooks/layout-variables.mts';
export { SECRET_DENY, SHIPPED_DENY, HOOK_ENGINES, HOOK_MODULES } from './alfred-code-lists.mts';
export { forgeCliStep } from './alfred-code-hooks.mts';
export { releaseVersion, runSelectionPlugins } from './alfred-code-ledger.mts';

const { nodeFloorLine } = nodeFloor;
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
// A stamp's `scope:` line as the CLI names scopes (a 1.x `global` is `user`), not yet checked against them.
const stampedScope = (raw: string): string => (raw.toLowerCase() === 'global' ? 'user' : raw.toLowerCase());
/**
 * The scope a run takes: the flag, else the stamp's when it is one of the three, else `local` for an install with nothing before
 * it and `project` otherwise. The one rule for the run itself and for the check that runs before the scope is settled.
 */
function runScope(args: { scope: string; action: string }, stampScope: string, firstInstall: boolean): string
{
    if (args.scope) return args.scope;
    const stamped = stampedScope(stampScope);
    return stamped && ENUMS.scope.values.includes(stamped) ? stamped : args.action === 'install' && firstInstall ? 'local' : 'project';
}
/**
 * What a workspace's top root holds as its own, and the line to say where it held none of the always-on rules; null where this
 * project is no such root. A root is one with a joined child, the answered role, or a rule held for members, and no parent -
 * a root whose last child left, or with the workspace switched off, is one still.
 *
 * Its own: the locked always-on rules, a rule its store records that is not held for members (the test `addToStore` uses), and
 * one with a marked native copy that no child's keep asks for - a root writes none for a rule a member alone picked. A release
 * that marked the root's own rules as held for a member pruned them.
 */
function rootRules(ctx: InstallerContext): { own: Set<string>; notice: string | null } | null
{
    if (ctx.wsPrep.parent) return null;
    const { view, record } = workspace.readWorkspace(ctx.projectRoot, { dataRoot: ctx.dataInfo.root });
    const held = ((ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || []).filter((line) => line.startsWith('rule ')).map((line) => line.slice(5));
    if (view.parent || !(view.children.length || record.role === 'root' || held.length)) return null;
    const marked = (name: string): boolean =>
    {
        const file = path.join(ctx.claudeDir, 'rules', `${name}.md`);
        try { return fs.lstatSync(file).isFile() && hasMarker(fs.readFileSync(file, 'utf8')); }
        catch { return false; }
    };
    const always = (ctx.always.rules || []) as string[];
    const recorded = Object.keys(((ctx.stampFile && stampLayer.readLibrary(ctx.stampFile)) || {}).rules || {});
    const strayed = held.filter((name) => !marked(name));
    // A rule kept for a set-aside child has a marked copy too, and is not the root's for that.
    const kept = new Set([...((ctx.stampFile && stampLayer.readKeptOnly(ctx.stampFile)) || []), ...Object.values(view.keptFor || {}).flat()]);
    const own = new Set([...always, ...recorded.filter((name) => !held.includes(name)), ...held.filter((name) => marked(name) && !kept.has(`rule ${name}`))].map((name) => `rule ${name}`));
    // Read from the stamp, not from the run's lines: a selection that names no rule says nothing about what the root holds.
    if (!ctx.stampFile || !always.length || !always.every((name) => !recorded.includes(name) || strayed.includes(name))) return { own, notice: null };
    const named = strayed.filter((name) => !always.includes(name)).join(', ');
    const beyond = named ? `${named} stands for members only, and the root may have picked ${named}` : 'A stack rule the root picked beyond these may be recorded nowhere';
    return { own, notice: `  !! workspace: this root did not hold the always-on rules as its own - they are added now. ${beyond}: add it with /alfred-code:configure` };
}
// D1: the frozen twins are gone; the setting that chose them refuses.
const SHELL_SEED_RETIRED = 'the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer';

export function main(argv: string[], env: Env = process.env, io: MainIo = { out: (s: string) => process.stdout.write(s), err: (s: string) => process.stderr.write(s) }): number
{
    const ctx = {} as InstallerContext;
    ctx.env = env;
    const { err } = io;
    ctx.out = io.out;
    const floorLine = nodeFloorLine(io.nodeVersion || process.versions.node);
    if (floorLine) { err(`${floorLine}\n`); return 1; }
    if (envOf(ctx.env, 'SEED') === 'shell') { err(`${SHELL_SEED_RETIRED}\n`); return 1; }
    const cwd = io.cwd || process.cwd();
    ctx.rt = io.runtime || runtime;
    settings.beginRun();

    ctx.failures = 0;

    try { ctx.args = parseArgs(argv); }
    catch (e) { err(`${USAGE}\nerror: ${(e as Error).message}\n`); return 1; }
    // A flag 2.10.1 retired with its server, passed by a command body an older session still runs.
    for (const line of [...ctx.args.ignored, ...(ctx.args.notes || [])]) log(ctx, line);
    if (ctx.args.source)
    {
        const runSessionFile = path.join(path.dirname(path.resolve(ctx.args.source)), RUN_SESSION_FILE);
        let recorded = null;
        try { recorded = fs.readFileSync(runSessionFile, 'utf8'); } catch { recorded = null; }
        const refusal = snapshotSessionError(ctx.args.source, recorded, ctx.env[SESSION_ENV]);
        if (refusal) { err(`${refusal}\n`); return 1; }
    }

    ctx.home = ctx.env.HOME || ctx.env.USERPROFILE || '';
    // With no home and no CLAUDE_CONFIG_DIR the account dir would be a RELATIVE `.claude` - the
    // project's own, against the cwd - and an account key would land in its tracked settings.json.
    if (!ctx.home && !ctx.env.CLAUDE_CONFIG_DIR)
    {
        err('error: no account directory - HOME, USERPROFILE and CLAUDE_CONFIG_DIR are all unset; set one and run again\n');
        return 1;
    }
    // The account is the one the run's own env names - CLAUDE_CONFIG_DIR, else ~/.claude - for the installer's writes
    // and every `claude` it spawns alike (the --space profile flag is gone, the user's ruling of 2026-10-23).
    ctx.configDir = ctx.env.CLAUDE_CONFIG_DIR || path.join(ctx.home, '.claude');
    ctx.cliEnv = ctx.env;
    // The account file the CLI keeps its user- and local-scope MCP registrations in (mcp.registrationsAt).
    ctx.accountFile = path.join(ctx.cliEnv.CLAUDE_CONFIG_DIR || ctx.home, '.claude.json');
    ctx.projectRoot = ctx.rt.gitRoot(cwd, ctx.home) || cwd; // a repo at the home directory is no project's top (seam m3)
    // T16, R29: args.js already normalised 'global' to 'user', so the flag (once resolved, below) IS
    // the CLI scope - project|user|local pass straight through to every `claude plugin` / `claude
    // mcp` call. Only the plugins follow the scope now (an optional item - claude-hud, the LSP pair, an engine - at
    // the scope its `--scope-of` names, 2.2.0):
    // the library copies, the rules, the hook engines, settings.json and the stamp live in the
    // project's `.claude/` at EVERY scope - the bodies run `node .claude/hooks/docs.js` from the
    // project, and the docs-root rule is stamped there.
    ctx.claudeDir = path.join(ctx.projectRoot, '.claude');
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
    if (ctx.args.action === 'uninstall')
    {
        const stamped = stampLayer.stampFiles({ projectRoot: ctx.projectRoot }).read;
        if (!stamped) { err(`error: no alfred-code install here - ${ctx.claudeDir} holds no stamp, so there is nothing to uninstall\n`); return 1; }
        const ledger = stampLayer.readLedger(stamped);
        if (!ledger)
        {
            err('error: this install\'s stamp predates the install ledger, so what the stack wrote here cannot be told apart from what you did - run /alfred-code:update once (it records the ledger), then uninstall\n');
            return 1;
        }
        uninstallStamp = { file: stamped, ledger };
    }
    ctx.mcpFile = path.join(ctx.projectRoot, '.mcp.json');
    // THE DATA ROOT (stack/mcp/data-root.mts): the one folder this run lays the project's data under - the docs, the hooks'
    // state and statistics, the project's sensitive data.
    // It is always `.alfred` (2026-11-11): the reader only finds a folder an earlier release left elsewhere, which the run
    // moves once (fixed-root.mts). `recorded` is the stamp's own data lines.
    const dataStamp = stampLayer.stampFiles({ projectRoot: ctx.projectRoot }).read;
    ctx.dataInfo = {
        ...dataRoot.dataRootOf({ projectDir: ctx.projectRoot, stampFile: dataStamp ?? undefined }),
        recorded: dataStamp ? stampLayer.readDataLines(dataStamp) : { root: '', pending: [], secrets: null },
    };
    for (const r of ctx.dataInfo.refused) log(ctx, `data root: ALFRED_CODE_DATA_PATH '${r.raw}' in ${r.file} refused (${r.why}) - not read; remove the value`);
    // A saved ALFRED_CODE_AGENTS the reader cannot take stops the run here, before its first write (the account-file recovery
    // and the core plugin refresh below); a flag that writes over it lifts that, and a read-only run reads both agents (agentsStep).
    // The scope is not settled yet, so the line takes it as the run will: the flag, else the stamp's, else `local` for a first install.
    const scopeSoFar = runScope(ctx.args, dataStamp ? stampLayer.readStampScope(dataStamp) : '', !dataStamp);
    const agentsRefusal = malformedRefusal({ projectRoot: ctx.projectRoot, dataRoot: ctx.dataInfo.root, configDir: ctx.configDir, args: { ...ctx.args, scope: scopeSoFar } });
    if (agentsRefusal) { err(`${agentsRefusal}\n`); return 1; }
    // F1 (matrix 2.1.5 7e): the claude CLI replaces an account file it cannot parse (a 0-byte one too) at its first plugin
    // or mcp call and keeps the old one under backups/ in its config folder (measured on 2.1.284; `--version` leaves it
    // alone). Read here, before this run's own first call - uninstall reads it for the registrations an earlier release's
    // ledger recorded there.
    let accountUnread = mcp.registrationsAt({ scope: 'user', mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot }).state === 'unreadable';
    ctx.backupDirs = [path.join(path.dirname(ctx.accountFile), 'backups'), path.join(ctx.configDir, 'backups')];
    // R105: a `claude` found on PATH that cannot be STARTED (a batch file spawned without cmd.exe, a
    // missing interpreter) is said once, here, and the run goes on as without one - never a failure
    // line per plugin, and never a call that fails with no line at all.
    ctx.claudeBroken = ctx.rt.which('claude', { env: ctx.cliEnv }) ? ctx.rt.unrunnable('claude', { cwd: ctx.projectRoot, env: ctx.cliEnv }) : null;
    ctx.hasClaude = ctx.claudeBroken === '';
    if (ctx.claudeBroken) note(ctx, `${ctx.claudeBroken} - the plugin layer was skipped`);
    // Uninstall makes no such call: its own listing read meets the file and refuses (m3, runUninstall).
    if (accountUnread && ctx.hasClaude && ctx.args.action !== 'uninstall')
    {
        // The call that meets the corrupt file answers with the CLI's notice and none of its own output (measured on
        // 2.1.284: `plugin list --json` printed no listing), so the recovery is met here, by a read nothing uses.
        const before = new Set(mcp.accountBackups(ctx.backupDirs).map((b) => b.file));
        ctx.rt.capture('claude', ['plugin', 'marketplace', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv });
        const made = mcp.accountBackups(ctx.backupDirs).filter((b) => !before.has(b.file)).pop();
        // m4: no new backup - the CLI replaced nothing (a torn read of a file another session was writing, or a shape it
        // rewrites in place), so the file is read again and the run goes on as it finds it.
        if (!made) accountUnread = mcp.registrationsAt({ scope: 'user', mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot }).state === 'unreadable';
        const good = made ? mcp.accountBackups(ctx.backupDirs, 'good').filter((b) => b.ms < made.ms).pop() : null;
        if (made) log(ctx, `  !! ${ctx.accountFile} could not be read - the claude CLI replaced it with a fresh file and kept the old one as ${made.file}${good ? ` (its last good copy: ${good.file})` : ''}; anything the old file held is in that backup`);
        else if (accountUnread) log(ctx, `  !! ${ctx.accountFile} could not be read, and the claude CLI did not replace it - fix the file and re-run`);
    }

    const repoUrl = ctx.env.ALFRED_CODE_REPO_URL || 'https://github.com/envoydev/alfred-code';
    const source = createSource({
        configDir: ctx.configDir,
        sourceDir: ctx.args.source,
        repoUrl,
        log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m),
        gitRevision: ctx.rt.gitRevision,
        // The two outward routes: reached only when neither --source nor the plugin cache answered,
        // which is a machine with no `claude` CLI, or a first run before the core plugin lands.
        fetchArchive: () => ctx.rt.fetchArchive({ repoUrl }),
        clone: () => ctx.rt.cloneMain({ repoUrl }),
    });

    ctx.cli = ctx.hasClaude
        ? ctx.rt.cliRunner('claude', { cwd: ctx.projectRoot, env: ctx.cliEnv, out: (m: string) => plain(ctx, m), fail: (m: string) => note(ctx, m) }) as Cli
        : () => false;
    // The marketplaces this run already refreshed, so no later pass pays the round trip twice.
    ctx.refreshed = new Set<string>();

    // THE MARKETPLACE KEY every stack spec of this run is spelled with: the key whose core is installed,
    // else a registration of the stack's repo, else the current name - read from the listings, never
    // assumed (brand.mts marketOf).
    ctx.market = BRAND.marketplace;
    ctx.marketSeen = { listing: [], marketplaces: [] };
    let rawListing: string | null = null;

    if (uninstallStamp)
        return runUninstall({ stamp: uninstallStamp, dataInfo: ctx.dataInfo, projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, configDir: ctx.configDir, accountFile: ctx.accountFile, accountUnread, backupDirs: ctx.backupDirs, env: ctx.env, hasClaude: ctx.hasClaude, claudeBroken: ctx.claudeBroken, cli: ctx.cli, readRaw: () => readRaw(ctx), readMarkets: () => readMarkets(ctx), instructionsSeed: ctx.args.instructionsSeed, log: (m: string) => log(ctx, m), note: (m: string) => note(ctx, m), err, failures: () => ctx.failures });

    try
    {
        // With no --source the snapshot is the newest core entry in the plugin cache - so the core is
        // updated FIRST, or the run installs the release it is replacing. A handed --source was
        // resolved by a command that already did this (setup-plugin/references/source-protocol.md).
        // A plan is read-only: it changes no plugin, so it reads the cache as it stands.
        if (!ctx.args.source && !ctx.args.printPlan && ctx.hasClaude && plugins.corePluginOn(plugins.pluginRoutes(ctx.env)))
        {
            ctx.market = plugins.refreshStackSource({
                // Every scope's rows: an entry installed at several is refreshed at each of them.
                listing: () => plugins.parsePluginList(readRaw(ctx), ctx.projectRoot, { everyScope: true }),
                marketplaces: readMarkets(ctx), readMarketplaces: () => readMarkets(ctx),
                cli: ctx.cli, refreshed: ctx.refreshed, log: (m: string) => log(ctx, m), env: ctx.env,
            });
            ctx.marketSeen = null;          // registered and refreshed already - bootstrapSource has nothing to add
        }
        else if (ctx.hasClaude)
        {
            rawListing = readRaw(ctx);
            ctx.marketSeen = { listing: plugins.parsePluginList(rawListing, ctx.projectRoot, { byMarketplace: true }), marketplaces: readMarkets(ctx) };
            ctx.market = marketOf({ ...ctx.marketSeen, env: ctx.env }).key;
        }
        if (ctx.market !== BRAND.marketplace) log(ctx, `marketplace: ${ctx.market} (the key this install was registered under)`);
        const moved = ctx.hasClaude ? movedCatalog(readMarkets(ctx), ctx.market) : null;
        if (moved) log(ctx, moved);
        ctx.resolved = source.resolve()!;
        if (!ctx.resolved) return 1;
        // What this run READS of the last install: the project's stamp.
        ctx.stampFile = stampLayer.stampFiles({ scope: ctx.args.scope, configDir: ctx.configDir, projectRoot: ctx.projectRoot }).read;
        ctx.manifest = loadManifest(ctx.resolved.dir);
        // Task 3 (2.1.0): a legacy copy-route install that never wrote a stamp - the router's own test
        // (stamp.js legacyUnstamped), read BEFORE any layer prunes the old copies it is recognised by. Its
        // picks come off disk, and it is an install from before the ledger, like an older stamp's (below).
        ctx.legacyUnstamped = !ctx.stampFile && stampLayer.legacyUnstamped(ctx.projectRoot, { manifest: ctx.manifest });
        // R10: the last run's ledger - what it wrote and manages here. Null for a stamp from before it
        // (and an unstamped legacy install): each layer then falls back to its old
        // evidence. No stamp at all is otherwise a project the stack has managed nothing in yet, so whatever
        // is already there is the user's.
        ctx.priorLedger = ctx.stampFile ? stampLayer.readLedger(ctx.stampFile) : ctx.legacyUnstamped ? null : stampLayer.emptyLedger();
        // I3 (R47): args.js left '' when --scope was not given. `update` takes the
        // scope the LAST install actually used, from the stamp's own `scope:` line (a 1.x `global`
        // line maps to `user`, same as the CLI flag does), and so does an `install` over a stamp; with
        // no stamp an `install` is `local` (the default scope), an `update` `project` as it always was.
        if (!ctx.args.scope)
        {
            const rawStamped = ctx.stampFile ? stampLayer.readStampScope(ctx.stampFile) : '';
            const stamped = stampedScope(rawStamped);
            // m2 (I3 minor): the stamp's `scope:` line reaches the CLI unvalidated otherwise - a
            // hand-edited or corrupted stamp (`scope: bogus`, or un-lowercased `scope: Global`) must
            // never flow straight into `claude plugin install ... --scope <value>`. m3: nor into this
            // log, which the model reads as tool output - named by its length only, the N1 rule.
            if (stamped && !ENUMS.scope.values.includes(stamped))
            { log(ctx, `  scope: the stamp's scope line (${rawStamped.length} chars) is not project|user|local - falling back to project`); }
            ctx.args.scope = runScope(ctx.args, rawStamped, !ctx.stampFile && !ctx.legacyUnstamped);
        }
        ctx.cliScope = ctx.args.scope;
        // THE ONE-TIME MOVE (fixed-root.mts), before the run's first write into the project and AFTER the scope is
        // known (the update routes pass none, and a local-scope run leaves a team's folder): every stack entry of a folder an
        // earlier release left elsewhere goes under `.alfred`. A plan writes nothing and reads the folder where it is.
        if (ctx.args.printPlan) { for (const r of ctx.dataInfo.sources) log(ctx, `data root: ${r} moves to .alfred at the next update`); }
        else
        {
            if (!fixedRoot.moveToFixedRoot({ projectRoot: ctx.projectRoot, info: ctx.dataInfo, scope: ctx.args.scope, rt: ctx.rt, log: (m: string) => log(ctx, m) }).ok) return 1;
            ctx.dataInfo.root = dataRoot.DATA_ROOT_DEFAULT;
        }

        log(ctx, `action: ${ctx.args.action} [scope=${ctx.args.scope}, account=${ctx.configDir}]`);
        agentsStep(ctx);
        // A held variables file that gives no values: no later step takes a default in its place.
        ctx.heldUnread = heldUnread(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: ctx.dataInfo.root });
        if (ctx.legacyUnstamped) log(ctx, 'no stamp: an unstamped legacy install - its picks are read from disk, an old name under its new one');

        // --seats-route: the switch. A local settings file the stack cannot write refuses it, and the run goes on as if the flag
        // were absent - so the refusal comes before the read-back, which takes the flag only when it survived.
        const seatsRouteWhy = ctx.args.seatsRoute ? settings.localUnusable(path.join(ctx.claudeDir, 'settings.local.json')) : '';
        if (seatsRouteWhy) { log(ctx, `!! seats route: .claude/settings.local.json is ${seatsRouteWhy} - not switched`); ctx.args.seatsRoute = ''; }
        // A workspace's seats route is its top's and members' together: a member-held seat is left out of the top's deny and a store
        // record follows the route, so switching one project would list a seat twice.
        const inWorkspace = Boolean(ctx.args.seatsRoute || ctx.args.printPlan) && workspace.inWorkspace({ projectRoot: ctx.projectRoot, stampFile: ctx.stampFile, dataRoot: ctx.dataInfo.root });
        if (ctx.args.seatsRoute && inWorkspace)
        { log(ctx, "!! seats route: a workspace's seats route is its top's and members' together - not switched here"); ctx.args.seatsRoute = ''; }
        // C5: at project and user scope a route switch only settings.local.json holds is personal, and
        // never decides what this run commits (plugins.js committedRoutes). The skills key reads the flag, settings.json's
        // value, the stack's own ledgered local value, then the env, in that order; the settings pass re-records the key's
        // ledger row when the flag or the ledgered value decided.
        ctx.routes = plugins.committedRoutesAt({
            env: ctx.env, claudeDir: ctx.claudeDir, scope: ctx.args.scope, flag: ctx.args.seatsRoute,
            ledgerEnv: ctx.priorLedger && ctx.priorLedger.env ? ctx.priorLedger.env['settings.local.json'] || {} : null, log: (m: string) => log(ctx, m),
        });
        ctx.routeKeyWrite = ctx.routes.skillsFrom === 'flag' || ctx.routes.skillsFrom === 'ledgered' ? String(ctx.routes.skills) : null;
        // R78, mode v2 stage 2: an install moved off `local` scope keeps the stack's rows in settings.local.json; only a
        // variable seed the stack wrote there goes, or it would read as this machine's override. `seeds` is what THIS run
        // would seed (the catalog default, the docs-versioning rule's answer), every seed the stack SHIPPED included (N2).
        ctx.leavingLocal = Boolean(ctx.stampFile) && stampLayer.readStampScope(ctx.stampFile) === 'local' && ctx.args.scope !== 'local';
        // Stage 1 I2 (3.12): the stack's own `local` docs seed takes the new scope's default (docs.js
        // docsVersioningOnLeavingLocal) - read before leaveLocalScope moves anything; an answered --docs-versioning wins.
        leavingLocalReseed(ctx);

        listsStep(ctx);
        if (ctx.args.installedOnly)
        {
            const raw = rawListing ?? readRaw(ctx);
            ctx.listing = effective(ctx, plugins.parsePluginList(raw, ctx.projectRoot));
            selection.dropFormerPicks({ listing: ctx.listing, lastVersion: stampLayer.readVersion(ctx.stampFile), compare: compareVersions, log: (m: string) => log(ctx, m), said: ctx.formerSaid });
            const foreign = plugins.foreignEntries(ctx.resolved.dir);
            const stackListing = effective(ctx, plugins.parsePluginList(raw, ctx.projectRoot, { marketplace: ctx.market })).filter((r) => !foreign.has(r.name));
            const lastPicked = selection.renamePicked(stampLayer.readPicked(ctx.stampFile), ctx.renaming) as PickLists | null;
            // A9: a file holding none of its ledgered deny rows (a clone's; Claude Code makes it at the first approval) reads as the ledger.
            const ledgerDeny = (ctx.priorLedger && ctx.priorLedger.deny) || [], seen: Record<string, string[]> = {};
            const vouched = new Set(ledgerDeny.filter((d) => denyOf(ctx, seen, d.file).includes(d.entry)).map((d) => d.file));
            const ghost = ledgerDeny.filter((d) => !vouched.has(d.file)).map((d) => d.entry);
            const readView = settings.readBackSettings(ctx.claudeDir, 'local');
            // With no install record on the hooks copy route with the core on, the merge takes the protective guards out of the off-list
            // settings.local.json holds, so the read-back does not read them as the hooks' off-switch either: a guard that comes back on is
            // wired this run, not dropped and named off again. The other names stay, and so does a value only settings.json holds - the user's.
            const localOffValue = ((readJson(path.join(ctx.claudeDir, 'settings.local.json')) || {}).env || {})[HOOKS_OFF_KEY];
            const localOff = typeof localOffValue === 'string' ? localOffValue : null;
            const offListReset = ctx.priorLedger === null && !ctx.routes.hooks && plugins.corePluginOn(ctx.routes);
            const backView = offListReset && localOff !== null ? { ...readView, env: { ...(readView.env || {}), [HOOKS_OFF_KEY]: withoutProtective(localOff, PROTECTIVE) } } : readView;
            const atRoot = rootRules(ctx);
            if (atRoot?.notice) log(ctx, atRoot.notice);
            const back = selection.readBack({
                workspaceRoot: atRoot !== null,
                claudeDir: ctx.claudeDir, skillsDir: ctx.skillsDir, agentsDir: ctx.agentsDir, linked: ctx.recorded.map((e: LinkRow) => lineOfLink(ctx, e)),
                foreignSkill: ctx.skillCheck.foreign, ownSkill: ctx.skillCheck.own,
                keptUnpicked: unpickedKeep({ picked: lastPicked, records: ctx.records, skillsDir: ctx.skillsDir, agentsDir: ctx.agentsDir, renamed: ctx.manifest.renamed, seat: { records: ctx.records, agentsDir: ctx.agentsDir, sourceDir: ctx.resolved.dir, render: copyRender({ routes: ctx.routes }, 'agent'), coreSeats: stampLayer.readSeatsRoute(ctx.stampFile) === 'plugin' } }),
                listing: ctx.listing as unknown as ReadBackListing, stackListing: stackListing as unknown as ReadBackListing,
                // I2 / N5: the file this run writes, or at local scope settings.local.json laid over
                // settings.json for `env` and `permissions.deny` (settings.mts readBackSettings).
                settings: { ...backView, permissions: { ...readView.permissions, deny: [...([] as unknown[]).concat((readView.permissions || {}).deny || []), ...ghost] } },
                routes: ctx.routes, manifest: ctx.manifest, sourceDir: ctx.resolved.dir,
                stampHooks: readStampHooks(ctx.stampFile),
                lastHooksRoute: stampLayer.readHooksRoute(ctx.stampFile),
                stampPicked: lastPicked,
                // 2.1.0: how the last run delivered the seats (null before 2.1.0 - its core carried the
                // always closure), and the seats whose deny the stack itself wrote (a deny gone from
                // one of those since is the user's hand-allow).
                seatsRoute: stampLayer.readSeatsRoute(ctx.stampFile),
                ledgerSeats: [...new Set(ledgerDeny.map((d) => stackSeat(d.entry)).filter((seat): seat is string => Boolean(seat)))],
                // A member's own pick held here is never the root's - a fresh walk too, for an add its last stamp write lost.
                held: [...((ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || []), ...(ctx.wsPrep.on && !ctx.wsPrep.parent ? workspace.memberPicks(ctx.projectRoot, { seatsRoute: stampLayer.readSeatsRoute(ctx.stampFile) || 'library' }).lines
                    .filter((l) => !(((lastPicked as Record<string, string[] | undefined> | null) || {})[`${l.split(' ')[0]}s`] || []).some((e: string) => e.split('@')[0] === l.split(' ')[1])) : [])].filter((l) => !atRoot?.own.has(l)),
                always: ctx.always, marketplace: ctx.market, said: ctx.renaming.said, owed: ctx.renaming.owed, scope: ctx.cliScope, isOn: engineOn({ configDir: ctx.configDir, claudeDir: ctx.claudeDir }), log: (m: string) => log(ctx, m),
                sharedOnlyDeny: (ctx.leavingLocal && ctx.args.printPlan ? 'local' : ctx.args.scope) === 'local' ? settings.sharedOnlyDeny(ctx.claudeDir) : [],
                inertSeats: [...ctx.manifest.agents, ...ctx.manifest.retired.agents].map((f) => f.replace(/\.md$/, '')).concat(Object.keys((ctx.manifest.renamed || {}).agents || {})),
            });
            if (!back.installed && ctx.keptByDefault)
            {
                // The stamp is there, the install is not (its folders were removed by hand): the fresh-install default, said once.
                ctx.args.installedOnly = false;
                log(ctx, NOTHING_INSTALLED_LINE);
                takeDefault(ctx);
            }
            else if (!back.installed)
            {
                err(`error: --installed-only found nothing installed under ${ctx.claudeDir} - run 'install' (or /alfred-code:init) first\n`);
                return 1;
            }
            else
            {
                dropAndClosure(ctx, stackListing, lastPicked, backView, back);
            }
        }
        if (!ctx.args.installedOnly && (ctx.args.selection || ctx.defaultText !== null))
        {
            let text = ctx.defaultText ?? '';
            if (ctx.defaultText === null)
            {
                try { text = fs.readFileSync(ctx.args.selection, 'utf8'); }
                catch { err(`selection file not found: ${ctx.args.selection}\n`); return 1; }
            }
            const given = selection.renameLines(selection.dropFormerPicks({ lines: text.split('\n'), log: (m: string) => log(ctx, m), said: ctx.formerSaid }), ctx.renaming);
            // O4: a hand-written partial selection is closed now, not at the next update; the walk's own adds nothing.
            const selGraph = readJson(path.join(ctx.resolved.dir, 'meta', 'stack-graph.json'));
            let closedSel = selection.closeSelection(given, { graph: selGraph, log: (m: string) => log(ctx, m) });
            // The locked always-on rules and skills join it now too: the first update adopts them whatever the file
            // said, so leaving them to it made the install and its first update disagree (burn-down Task 5's finding).
            // An always seat stays the selection's word - its off-switch is the deny the walk's answer writes.
            const atRoot = rootRules(ctx);
            if (atRoot?.notice) log(ctx, atRoot.notice);
            const adoptedSel = selection.adoptAlways({ lines: closedSel, always: ctx.always, log: (m: string) => log(ctx, m), coreOn: false, label: 'selection', workspaceRoot: atRoot !== null, foreignSkill: ctx.skillCheck.own });
            if (adoptedSel.length > closedSel.length) closedSel = selection.closeSelection(adoptedSel, { graph: selGraph, log: (m: string) => log(ctx, m) });
            const chosen = selection.parseSelection(closedSel.join('\n'));
            ctx.picked = chosen;
            // A joined child installs its parent's set minus its ignores whatever rows the walk's selection kept.
            if (ctx.wsPrep.parentLines)
            {
                const inherited = workspace.effectiveLists({ parentLines: ctx.wsPrep.parentLines, ignores: ctx.wsPrep.ignores }).filter((l) => !chosen.has(l));
                for (const l of inherited) chosen.add(l);
                if (inherited.length) log(ctx, `  workspace: from ${ctx.wsPrep.parent!.rel} - ${inherited.length} row(s) the selection left out taken from the parent`);
            }
            ctx.answered = { hooks: [...ctx.picked].some((l) => l.startsWith('hook ')), agents: true };
        }
        if (ctx.picked) ctx.lists = selection.applySelection(ctx.lists, ctx.picked);
        if (ctx.defaultText !== null)
        {
            log(ctx, defaultPickedLine(ctx.defaultStacks, ctx.defaultEvidence, ctx.lists.skills.length, ctx.lists.agents.length));
            if (ctx.defaultSurface) log(ctx, SURFACE_LINE);
        }
        for (const line of ctx.args.add)
        {
            const [category, name] = line.split(' ');
            const key = (Object.keys(selection.CATEGORY) as (keyof typeof selection.CATEGORY)[]).find((k) => selection.CATEGORY[k].line === category);
            if (key === undefined || !(ctx.lists[key] || []).some((e) => selection.CATEGORY[key].name(e) === name))
                note(ctx, `--add ${line} names nothing this release ships - ignored`);
        }

        if (ctx.args.printPlan)
        {
            // A plan run prunes nothing, so each rename a read-back met is said here (D5.3).
            selection.flushOwed({ owed: ctx.renaming.owed, said: ctx.renaming.said, log: (m: string) => log(ctx, m) });
            for (const line of selection.renderPlan(ctx.lists)) plain(ctx, line);
            plain(ctx, `plan answered: hooks=${ctx.answered.hooks ? 'yes' : 'no'} agents=${ctx.answered.agents ? 'yes' : 'no'}`);
            const seatsSwitch = plugins.seatsSwitch({ inWorkspace, sharedKey: plugins.sharedSkillsKeyAt({ claudeDir: ctx.claudeDir, scope: ctx.args.scope }), localUnusable: settings.localUnusable(path.join(ctx.claudeDir, 'settings.local.json')) });
            plain(ctx, `plan routes: skills=${ctx.routes.skills ? 'plugin' : 'copy'} hooks=${ctx.routes.hooks ? 'plugin' : 'copy'} skills-from=${ctx.routes.skillsFrom} seats-switch=${seatsSwitch}`);
            if (ctx.args.planOut)
            {
                if (!ctx.listing) ctx.listing = ctx.hasClaude ? plugins.parsePluginList(ctx.rt.capture('claude', ['plugin', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv }), ctx.projectRoot) : [];
                const inv = selection.planInventory({
                    lists: ctx.lists, listing: ctx.listing as unknown as ReadBackListing, answered: ctx.answered, leftOut: ctx.leftOut, pluginCatalog: ctx.manifest.catalogs.plugins.map((id) => id.split('@')[0] ?? ''),
                });
                // What a child's read-back checks before it trusts this set (workspace.js readPlan): which folder it is
                // from, whether its listing was seen, the failures so far, and a settings file read as {} without a word.
                // `before`, the set this run read back, is what workspace.js plan diffs the projection against.
                Object.assign(inv, { root: workspace.realKey(ctx.projectRoot), blind: !ctx.hasClaude || ctx.readBlind, failures: ctx.failures, unreadable: settings.unreadableSettings(ctx.claudeDir), before: ctx.installedBefore, own_copies: ownCopies(ctx) });
                fs.writeFileSync(ctx.args.planOut, JSON.stringify(inv, null, 2) + '\n');
            }
            return 0;
        }

        layersAndStamp(ctx);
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

