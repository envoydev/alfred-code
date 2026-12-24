// The shapes the installer command's steps pass between its parts, and droppedByDrop, which Ctx's dropEntries is typed from.
import type { parseArgs } from './args.mts';
import type { createSource } from './source.mts';
import type { loadManifest } from './manifest.mts';
import * as selection from './selection.mts';
import type * as plugins from './plugins-command.mts';
import type * as dataRoot from '../../stack/mcp/data-root.mts';
import type * as mcp from './mcp.mts';
import type * as settings from './settings.mts';
import { deriveState, homeOf } from '../derive-state-command.mts';
import { placement } from '../plugin-placement.mts';
import type * as stampLayer from './stamp-command.mts';
import type * as library from './library.mts';
import type { recordView } from './records.mts';
import type * as ruleOpenings from './rule-openings.mts';
import type { createReport } from './report.mts';
import type * as workspace from './workspace.mts';
import type * as childKeep from './child-keep.mts';
import type * as links from './links.mts';
import type { effectiveVersioning } from './versioning/effects.mts';
import type * as agentFolders from './agent-folders/effects.mts';
import type * as runtime from './runtime.mts';
import type { AgentsChoice } from './agents-step.mts';

export type Log = (line: string) => void;
export type Env = NodeJS.ProcessEnv;
export type Kind = 'skills' | 'agents';
export type LibRead = NonNullable<ReturnType<typeof stampLayer.readLibrary>>;
export type CopyOptions = Parameters<typeof library.copyLibrary>[0];
export type SettleReadArgs = Parameters<typeof childKeep.settleLines>[0]['readArgs'];
/** The stamp readers capture mandatory regex groups, so their rows hold strings; the readers' own return types say `string | undefined`. */
export type StoodDownRow = { scope: string, spec: string };
type McpDeniedRow = { scope: string, name: string };
export type ManagedRows = NonNullable<Ctx['managedSettings']>;
export type McpEntryArg = Parameters<typeof mcp.exactStack>[1];
type DroppedListing = Parameters<typeof selection.droppedEntries>[0]['listing'];
export type Kept = boolean | string | { say?: string } | null | undefined;
/** The context type a callee declares for itself. The run's context holds more, and null where the callee's slice has no key, so each call below casts to it. */
export type CtxFor<Fn> = Fn extends (ctx: infer C, ...rest: never[]) => unknown ? C : never;
export type StampArgs = Parameters<typeof stampLayer.writeStamp>[0];
export type PrepareArgs = Parameters<typeof workspace.prepare>[0];
export type ReadBackListing = Parameters<typeof selection.readBack>[0]['listing'];
export type SettingsDoc = { permissions?: { deny?: string[] }, hooks?: Parameters<typeof settings.wiringsOf>[0] };
/** parseArgs' own shape, with the three values a run blanks (`args.memory = undefined`) widened to say so. */
export type Args = Omit<ReturnType<typeof parseArgs>, 'memory' | 'autoCompact' | 'docsVersioning'> & { memory: string | undefined, autoCompact: string | undefined, docsVersioning: string | undefined, dropApplied?: string[] };
export type Manifest = ReturnType<typeof loadManifest>;
export type Resolved = NonNullable<ReturnType<ReturnType<typeof createSource>['resolve']>>;
export type Rt = typeof runtime;
export type Routes = ReturnType<typeof plugins.committedRoutesAt>;
export type Ledger = NonNullable<ReturnType<typeof stampLayer.readLedger>>;
export type Records = ReturnType<typeof recordView>;
type Report = ReturnType<typeof createReport>;
export type Lists = ReturnType<typeof selection.applySelection>;
export type DataInfo = ReturnType<typeof dataRoot.dataRootOf> & { recorded: ReturnType<typeof stampLayer.readDataLines> };
export type Homes = { skills: Home, agents: Home } & Record<string, Home | undefined>;
/** What the plugin layer calls the CLI with: the runtime's runner takes a narrower `expect`, so the one cast is where the runner is made. */
export type Cli = (argv: string[], options?: { quiet?: boolean, expect?: string | RegExp } | undefined) => boolean;
type Library = ReturnType<typeof library.copyLibrary>;
type Versioning = (Omit<ReturnType<typeof effectiveVersioning>, 'value'> & { value: string | null }) | { value: null, source: string, advice: null, linked: false, chain: undefined };
export type Held = { skills: string[], agents: string[], rules: string[], lines: string[], keepOnly: string[], keptRules: string[], rewrite: Parameters<typeof childKeep.writeBack>[0], was: { lines: string[], rules: Record<string, string> } | null };
type Child = { top: string | null, holders: string[], parentLines: string[], linked: Record<string, boolean | undefined> };
export type ForgeCtx = Pick<Ctx, 'projectRoot' | 'env' | 'log' | 'note'> & { args: { forgeCli?: boolean }, rt: { platform?: string | undefined, which: (command: string, options: { env: Env }) => unknown, execCommand: (bin: string, argv: string[], options: { cwd: string, env: Env, stdio: 'ignore' }) => unknown } };
// `own`: the project's own skill at any scope. `holds`: the skill answers in this project. `recorded`: the stamp the run found lists it.
export type SkillTest = { claims: (name: string) => boolean, foreign: (name: string) => boolean, own: (name: string) => boolean, holds: (name: string) => boolean, recorded: (name: string) => boolean };
type Listing = ReturnType<typeof plugins.parsePluginList>;
export type ListedRow = Listing[number];
export type Effective = ReturnType<typeof plugins.withEffective>;
export type LinkRow = ReturnType<typeof stampLayer.readLinks>[number];
export type Home = ReturnType<typeof links.homeOf>;
export type EnvRow = { key: string, default?: unknown, former_defaults?: unknown[], seed?: boolean };
export type Ctx = {
    args: Args, env: Env, cliEnv: Env, log: Log, note: Log, plain: Log, cli: Cli, rt: Rt, source: Resolved, manifest: Manifest, lists: Lists, routes: Routes,
    projectRoot: string, claudeDir: string, skillsDir: string, agentsDir: string, rulesDir: string, homes: Homes, child: Child | null, configDir: string, mcpFile: string, home: string,
    stampFile: string | null, hasClaude: boolean, claudeBroken: string | null, picked: Set<string> | null, defaultPicked: boolean, answered: { hooks: boolean, agents: boolean }, dropEntries: ReturnType<typeof droppedByDrop>,
    cliScope: string, refreshed: Set<string>, routeKeyWrite: string | null, market: string, marketSeen: { listing: Listing, marketplaces: ReturnType<typeof plugins.parseMarketplaces> } | null, readMarkets: () => ReturnType<typeof plugins.parseMarketplaces>,
    retiredMcpsDue: string[], leavingLocal: boolean, docsReseed: string | null, ledger: Ledger | null, legacyUnstamped: boolean, dataInfo: DataInfo, heldTwice: string[], report: Report, said: Set<string>,
    agentRecord: ReturnType<typeof agentFolders.apply>,
    legacyMcps: ReturnType<typeof mcp.renamedFrom>, legacyMcpsDue: string[], retiredServers: { removed: string[], backs: Map<string, { scope: string, server: string | undefined }>, projectPruned: boolean },
    accountFile: string, backupDirs: string[], mcpRegs: Record<string, ReturnType<typeof mcp.registrationsAt>>, mcpForeign: Map<string, string>, mcpSaid: Set<string>,
    mcpDenied: { prior: McpDeniedRow[], now: McpDeniedRow[] | null },
    standDown: { prior: StoodDownRow[], now: StoodDownRow[], owed: StoodDownRow[] | null },
    foreignSkills: Set<string>, foreignSeats: Set<string>, records: Records, skillTest: SkillTest | undefined,
    instructionsAnswer: string, instructionsKind: string, workspace: ReturnType<typeof workspace.prepare>, userAdds: string[], workspaceBlind: boolean, installedBefore: string[] | null,
    library: Library, held: Held, linkedSkills?: string[] | undefined, flatOwnSeats?: Set<string> | undefined, toolIgnores?: Record<string, string> | undefined,
    ownPicks?: string[] | null | undefined, variablesFile?: string | null | undefined, variablesHeld?: Record<string, string> | null | undefined, memoryLift?: string | undefined,
    untrackTold?: string[] | undefined, versioning: Versioning, answeredEnv?: string[] | undefined, canary?: string | null | undefined, childEnv?: ReturnType<typeof workspace.envPlan> | undefined,
    compactHeld?: boolean | undefined, ignoreRefusalsTold?: Set<string> | undefined, dataIgnoreOk?: boolean | undefined, docsPath?: { keep: true } | { remove: true, why: string } | null | undefined, docsRoot?: string | undefined,
    docsRootPending?: boolean | undefined, docsVersioningCarry?: string | null | undefined, docsVersioningMode?: string | null | undefined, keptSaid?: Set<string> | undefined, renaming?: { renamed: Manifest['renamed'], log: Log, said: Set<string>, owed: Map<string, string> } | undefined,
    localBad?: string | undefined, managedSettings?: ReturnType<typeof settings.writeSettings>['managed'] | null | undefined, mcpIdentities?: ReturnType<typeof mcp.stackIdentities> | undefined,
    pluginsAfter?: Listing | undefined, readPlugins?: (() => Listing) | undefined, respelledSeeds: Set<string>, rewrittenRows?: Set<string> | undefined,
    ruleOpenings?: ReturnType<typeof ruleOpenings.pastOpenings> | undefined, seedFile?: string | undefined, stackAgentsMd?: boolean | undefined, stackEntries?: string[] | undefined,
    agents: AgentsChoice, agentsTeam: boolean, agentsMine: string | null, agentsServed: AgentsChoice, agentsOwnHeld: boolean, agentsUnread: boolean, nameHold: import('./agents-mine.mts').NameHold, agentsDoubt: import('./agents-mine.mts').AgentsDoubt, heldUnread?: import('../../stack/hooks/layout-variables.mts').UnreadVariables | null | undefined, cursorRules?: Record<string, string> | undefined,
    variablesMoved?: number | undefined, memoryDirRow?: string | null | undefined, workspaceMcp?: { local: Record<string, string> } | null | undefined, workspaceRows?: Record<string, string> | undefined,
};
export type MainIo = { out: (s: string) => unknown, err: (s: string) => unknown, nodeVersion?: string | undefined, cwd?: string | undefined, runtime?: Rt | undefined };
export type PickLists = { skills: string[], agents: string[] };
export type SecretsRecord = { by: string | null, fresh?: boolean };
export type UninstallStamp = { file: string, ledger: Ledger };
export type UninstallOptions = { stamp: UninstallStamp, dataInfo: DataInfo, projectRoot: string, claudeDir: string, configDir: string, accountFile: string, accountUnread: boolean, backupDirs: string[], env: Env, hasClaude: boolean, claudeBroken: string | null, cli: Cli, readRaw: () => string, readMarkets: () => unknown[], instructionsSeed?: string | undefined, log: Log, note: Log, err: (s: string) => unknown, failures: () => number };
type DroppedByDropOptions = { kept: string[], closed: string[], stackListing: Effective, sourceDir: string, drop: string[], routes: Routes, market: string, log: Log };
export type LiftOptions = { sourceDir: string, stampFile: string | null, legacyUnstamped?: boolean, claudeDir: string, scope: string, ledger?: Ledger | null, memory?: string | null, writerFollows?: boolean, log: Log, note: Log };

// What a --drop did to the plugin set: the entries it took out (disabled later, dependents first),
// and every dropped skill an entry the project still needs goes on carrying - reported, since no
// setting can unload a plugin skill (spike S2).
export function droppedByDrop({ kept, closed, stackListing, sourceDir, drop, routes, market, log }: DroppedByDropOptions)
{
    const place = placement();
    // Only the entries a PLUGIN route put there: on the skills copy route no stack entry carries this
    // project's items - another install's are not ours.
    const ours = (name: string) => Boolean(place.plugins[name]) && routes.skills;
    const setOf = (lines: string[]) => deriveState({ selectionText: lines.join('\n'), sourceDir }).plugins.map((p) => p.split('@')[0] ?? '').filter(ours);
    const deps = Object.fromEntries(Object.entries(place.plugins).map(([name, p]) => [name, p.dependencies || []]));
    const after = deriveState({ selectionText: closed.join('\n'), sourceDir });
    for (const line of drop)
    {
        const [category, name = ''] = line.split(' ');
        if (routes.skills && category === 'skill' && after.skills.carried.includes(name))
            log(`installed-only: skill ${name} stays loaded - ${homeOf(place, 'skills', name)} carries it and a kept item needs that entry`);
    }
    return selection.droppedEntries({ before: setOf(kept), after: setOf(closed), listing: stackListing as unknown as DroppedListing, deps, marketplace: market });
}
