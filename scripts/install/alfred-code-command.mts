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
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { parseArgs, FLAG_LIST, ENUMS } from './args.mts';
import { createSource, compareVersions } from './source.mts';
import { loadManifest, stackNames, stackOwnName } from './manifest.mts';
import * as selection from './selection.mts';
import * as plugins from './plugins-command.mts';
import * as dataRoot from '../../stack/mcp/data-root.mts';
import * as mcp from './mcp.mts';
import * as copy from './copy.mts';
import * as settings from './settings.mts';
import * as docs from './docs.mts';
import { deriveState, writable, homeOf, splitPick, stackSeat } from '../derive-state-command.mts';
import { placement, readRetiredPlugins, CORE } from '../plugin-placement.mts';
import * as seeds from './seeds.mts';
import * as pinsLayer from './pins.mts';
import { seatsLine, countSeatFiles } from './seats-line.mts';
import * as stampLayer from './stamp-command.mts';
import { HOOKS_OFF_KEY } from './hooks-off-constants.mts';
import { withoutProtective } from './hooks-off-merge.mts';
import type { HooksOffInputs } from './hooks-off-types.mts';
import * as library from './library.mts';
import { recordView, recordOf, editedSince, carriedRows } from './records.mts';
import * as skillHeadings from './skill-headings.mts';
import * as ruleOpenings from './rule-openings.mts';
import * as nativeRules from './native-rules.mts';
import { CANARY_RULE } from './native-rules-constants.mts';
import { nvmPathWarning } from './node-path.mts';
import { createReport } from './report.mts';
import { NEW_SESSION_LINE, TOP_REL } from './report-constants.mts';
import { shippedText } from './retired-rules.mts';
import * as uninstallLayer from './uninstall-command.mts';
import * as toolIgnoresLayer from './tool-ignores.mts';
import { scanOldNameReferences } from './old-name-hold/effects.mts';
import { holdLines, holdsRename } from './old-name-hold/references.mts';
import { installedPaths } from './old-name-hold/installed.mts';
import { MAX_SCAN_FILES } from './old-name-hold/constants.mts';
import * as workspace from './workspace.mts';
import * as childKeep from './child-keep.mts';
import * as childHide from './child-hide.mts';
import { takeLock, sleepMs } from './file-lock.mts';
import * as links from './links.mts';
import * as fixedRoot from './fixed-root.mts';
import * as variables from './variables.mts';
import * as modes from './modes.mts';
import * as memoryDir from './memory-dir.mts';
import { effectiveVersioning, chainValueOf, ownVersioningLine } from './versioning/effects.mts';
import { normaliseValue } from './versioning/rank.mts';
import * as agentFolders from './agent-folders/effects.mts';
import { isStackText } from './agent-folders/plan.mts';
import { KEY as DOCS_VERSIONING_KEY, staleSeedNotice } from './versioning/constants.mts';
import * as runtime from './runtime.mts';
import { snapshotSessionError } from './run-session.mts';
import { RUN_SESSION_FILE, SESSION_ENV } from './run-session-constants.mts';
import { readJson, formatOf, stringifyLike } from './json-file.mts';
import { envMigrations } from './env-migrations.mts';
import { BRAND, marketOf, movedCatalog } from './brand.mts';
import { blockingStdio, envOf, hookDisabled, PROTECTIVE } from '../../stack/hooks/hook-prelude.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { computeClosure } from '../stack-select-command.mts';
import { projectDefaultSelection } from '../default-selection/effects.mts';
import { defaultPickedLine } from '../default-selection/apply.mts';
import { KEEP_EXISTING_LINE, NO_RECOMMENDATIONS_LINE, NOTHING_INSTALLED_LINE, SURFACE_LINE } from '../default-selection/constants.mts';
import { rewriteOwnLine } from '../git-hygiene-command.mts';
import { findFiles } from '../agents-md-check-command.mts';

const { nodeFloorLine } = nodeFloor;
const require = createRequire(import.meta.url);
const KINDS = links.KINDS;
const ENTRY_FILE = fileURLToPath(new URL('./alfred-code.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

type Log = (line: string) => void;
type Env = NodeJS.ProcessEnv;
type Kind = 'skills' | 'agents';
type LibRead = NonNullable<ReturnType<typeof stampLayer.readLibrary>>;
type CopyOptions = Parameters<typeof library.copyLibrary>[0];
/** copyLibrary types every folder as required; each call here copies one kind, and the callee reads only the folders of the lists it is given. */
const copyLibraryOf = (options: Partial<CopyOptions>) => library.copyLibrary(options as CopyOptions);
type SettleReadArgs = Parameters<typeof childKeep.settleLines>[0]['readArgs'];
/** The stamp readers capture mandatory regex groups, so their rows hold strings; the readers' own return types say `string | undefined`. */
type StoodDownRow = { scope: string, spec: string };
type McpDeniedRow = { scope: string, name: string };
type ManagedRows = NonNullable<Ctx['managedSettings']>;
type McpEntryArg = Parameters<typeof mcp.exactStack>[1];
type DroppedListing = Parameters<typeof selection.droppedEntries>[0]['listing'];
type Kept = boolean | string | { say?: string } | null | undefined;
/** The context type a callee declares for itself. The run's context holds more, and null where the callee's slice has no key, so each call below casts to it. */
type CtxFor<Fn> = Fn extends (ctx: infer C, ...rest: never[]) => unknown ? C : never;
type StampArgs = Parameters<typeof stampLayer.writeStamp>[0];
type PrepareArgs = Parameters<typeof workspace.prepare>[0];
type ReadBackListing = Parameters<typeof selection.readBack>[0]['listing'];
type SettingsDoc = { permissions?: { deny?: string[] }, hooks?: Parameters<typeof settings.wiringsOf>[0] };
/** parseArgs' own shape, with the three values a run blanks (`args.memory = undefined`) widened to say so. */
type Args = Omit<ReturnType<typeof parseArgs>, 'memory' | 'autoCompact' | 'docsVersioning'> & { memory: string | undefined, autoCompact: string | undefined, docsVersioning: string | undefined, dropApplied?: string[] };
type Manifest = ReturnType<typeof loadManifest>;
type Resolved = NonNullable<ReturnType<ReturnType<typeof createSource>['resolve']>>;
type Rt = typeof runtime;
type Routes = ReturnType<typeof plugins.committedRoutesAt>;
type Ledger = NonNullable<ReturnType<typeof stampLayer.readLedger>>;
type Records = ReturnType<typeof recordView>;
type Report = ReturnType<typeof createReport>;
type Lists = ReturnType<typeof selection.applySelection>;
type DataInfo = ReturnType<typeof dataRoot.dataRootOf> & { recorded: ReturnType<typeof stampLayer.readDataLines> };
type Homes = { skills: Home, agents: Home } & Record<string, Home | undefined>;
/** What the plugin layer calls the CLI with: the runtime's runner takes a narrower `expect`, so the one cast is where the runner is made. */
type Cli = (argv: string[], options?: { quiet?: boolean, expect?: string | RegExp } | undefined) => boolean;
type Library = ReturnType<typeof library.copyLibrary>;
type Versioning = ReturnType<typeof effectiveVersioning> | { value: null, source: string, advice: null, linked: false, chain: undefined };
type Held = { skills: string[], agents: string[], rules: string[], lines: string[], keepOnly: string[], keptRules: string[], rewrite: Parameters<typeof childKeep.writeBack>[0], was: { lines: string[], rules: Record<string, string> } | null };
type Child = { top: string | null, holders: string[], parentLines: string[], linked: Record<string, boolean | undefined> };
type ForgeCtx = Pick<Ctx, 'projectRoot' | 'env' | 'log' | 'note'> & { args: { forgeCli?: boolean }, rt: { platform?: string | undefined, which: (command: string, options: { env: Env }) => unknown, execCommand: (bin: string, argv: string[], options: { cwd: string, env: Env, stdio: 'ignore' }) => unknown } };
type SkillTest = { claims: (name: string) => boolean, foreign: (name: string) => boolean };
type Listing = ReturnType<typeof plugins.parsePluginList>;
type ListedRow = Listing[number];
type Effective = ReturnType<typeof plugins.withEffective>;
type LinkRow = ReturnType<typeof stampLayer.readLinks>[number];
type Home = ReturnType<typeof links.homeOf>;
type EnvRow = { key: string, default?: unknown, former_defaults?: unknown[], seed?: boolean };
type Ctx = {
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
    compactHeld?: boolean | undefined, dataIgnoreOk?: boolean | undefined, docsPath?: { keep: true } | { remove: true, why: string } | null | undefined, docsRoot?: string | undefined,
    docsRootPending?: boolean | undefined, docsVersioningCarry?: string | null | undefined, docsVersioningMode?: string | null | undefined, keptSaid?: Set<string> | undefined,
    localBad?: string | undefined, managedSettings?: ReturnType<typeof settings.writeSettings>['managed'] | null | undefined, mcpIdentities?: ReturnType<typeof mcp.stackIdentities> | undefined,
    pluginsAfter?: Listing | undefined, readPlugins?: (() => Listing) | undefined, respelledSeeds: Set<string>, rewrittenRows?: Set<string> | undefined,
    ruleOpenings?: ReturnType<typeof ruleOpenings.pastOpenings> | undefined, seedFile?: string | undefined, stackAgentsMd?: boolean | undefined, stackEntries?: string[] | undefined,
    variablesMoved?: number | undefined, memoryDirRow?: string | null | undefined, workspaceMcp?: { local: Record<string, string> } | null | undefined, workspaceRows?: Record<string, string> | undefined,
};
type MainIo = { out: (s: string) => unknown, err: (s: string) => unknown, nodeVersion?: string | undefined, cwd?: string | undefined, runtime?: Rt | undefined };
type PickLists = { skills: string[], agents: string[] };
type SecretsRecord = { by: string | null, fresh?: boolean };
type UnpickedKeepOptions = { picked: ReturnType<typeof stampLayer.readPicked>, records: Records, skillsDir: string, agentsDir: string, renamed: Manifest['renamed'], seat: Parameters<typeof ownSeatFile>[0] };
type UninstallStamp = { file: string, ledger: Ledger };
type UninstallOptions = { stamp: UninstallStamp, dataInfo: DataInfo, projectRoot: string, claudeDir: string, configDir: string, accountFile: string, accountUnread: boolean, backupDirs: string[], env: Env, hasClaude: boolean, claudeBroken: string | null, cli: Cli, readRaw: () => string, readMarkets: () => unknown[], instructionsSeed?: string | undefined, log: Log, note: Log, err: (s: string) => unknown, failures: () => number };
type DroppedByDropOptions = { kept: string[], closed: string[], stackListing: Effective, sourceDir: string, drop: string[], routes: Routes, market: string, log: Log };
type LiftOptions = { sourceDir: string, stampFile: string | null, legacyUnstamped?: boolean, claudeDir: string, scope: string, ledger?: Ledger | null, memory?: string | null, writerFollows?: boolean, log: Log, note: Log };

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

const { CORE_DEP_PLUGINS } = plugins;
// D1: the frozen twins are gone; the setting that chose them refuses.
const SHELL_SEED_RETIRED = 'the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer';
// permissions.deny, the Read-tool half of the credential gate. A bare name matches at any depth (gitignore semantics,
// code.claude.com/docs/en/permissions: 'Read(.env)' and 'Read(**/.env)' are equivalent) and reaches the Read tool, Grep and
// Glob best-effort, and the Bash file commands Claude Code recognizes (cat, head, tail, sed, tee) - never a command that
// reads a file without naming it, so guard-secret-value.js stays the shell's gate. `.secrets` is the project's own store
// under the data root (stack/mcp/data-root.mts), `.sensitive-data` its name before item 3 - both denied until 3.0, since an
// install keeps the old name until its second update. RETIRED_DENY are the four ACCOUNT-settings entries releases up to
// 0.2.62 wrote; they are dropped on every run, by exact string.
export const SECRET_DENY = ['Read(.env)', 'Read(.env.*)', 'Read(*.pem)', 'Read(*.pfx)', 'Read(*.p12)', 'Read(*.key)', 'Read(.secrets)', 'Read(.sensitive-data)'];
// The tool denies 2.5.0 to 2.10.0 wrote: the memory server's unused tools (audit 2026-10-14 PL8) and Playwright MCP's
// browser_run_code_unsafe (audit 2026-10-21 mcps T1-2), in both route spellings. The stack ships no MCP server since 2.10.1,
// so no run writes one; each stays a SHIPPED deny, so the ledger pass lifts a row an earlier run wrote (settings.mts).
const MEMORY_SERVER = 'alfred-memory';
function memoryToolsAtPin(dir: string): string[]
{
    const row = ((readJson(path.join(dir, 'meta', 'mcp-tools.json')) || {}).servers || {})[MEMORY_SERVER];
    return row && Array.isArray(row.tools) ? row.tools.filter((t: unknown) => typeof t === 'string' && /^[a-z0-9_]+$/.test(t)) : [];
}
const toolSpelling = (server: string, bare: boolean): string => (bare ? `mcp__${server}__` : `mcp__plugin_${server}_${server}__`); // mcp-fixture
const memoryDenyShipped = (dir: string): string[] => memoryToolsAtPin(dir).flatMap((t) => [`${toolSpelling(MEMORY_SERVER, false)}${t}`, `${toolSpelling(MEMORY_SERVER, true)}${t}`]);
const BROWSER_TOOLS_OFF = ['browser_run_code_unsafe'];
function browserToolsAtPin(dir: string): string[]
{
    const row = ((readJson(path.join(dir, 'meta', 'mcp-tools.json')) || {}).servers || {}).browser;
    return row && Array.isArray(row.tools) ? BROWSER_TOOLS_OFF.filter((t) => row.tools.includes(t)) : [];
}
// Each engine's server under its 2.4.0 name and its retired `browser-<engine>` alias.
const browserDenyShipped = (dir: string): string[] => ['chrome', 'msedge', 'firefox', 'webkit'].flatMap((e) => [`${e}-control`, `browser-${e}`])
    .flatMap((server) => browserToolsAtPin(dir).flatMap((t) => [`${toolSpelling(server, false)}${t}`, `${toolSpelling(server, true)}${t}`]));
// R10: every deny entry a release has written into a project's settings besides the seat denies - the
// ledger removes no other, since a stamp is project text. A release that stops writing one keeps it here.
export const SHIPPED_DENY = [...SECRET_DENY, ...memoryDenyShipped(path.join(import.meta.dirname, '..', '..')), ...browserDenyShipped(path.join(import.meta.dirname, '..', '..'))];
const RETIRED_DENY = [
    'Read(~/.claude/settings.json)', 'Read(~/.claude/settings.local.json)',
    'Read(~/.claude-*/settings.json)', 'Read(~/.claude-*/settings.local.json)',
];
// The hook ENGINES, the layout module they share and the window table are copied beside the hooks rather than wired: the
// skill and seat bodies run `node .claude/hooks/docs.js`, and the history start block
// points at `node .claude/hooks/history.js rulings`; the plan skills write a plan folder's status.json through
// `node .claude/hooks/plan-status.js` (PF1).
export const HOOK_ENGINES = ['docs.js', 'docs-command.mts', 'docs-base.mts', 'docs-sections.mts', 'history.js', 'history-command.mts', 'layout.mts', 'handoff.js', 'handoff-command.mts', 'plan-status.js', 'plan-status-command.mts', 'plan-status-model.mts', 'plan-status-store.mts', 'plan-status-plan.mts', 'plan-status-mutate.mts', 'plan-status-verbs.mts', 'plan-status-view.mts', 'plan-status-time.mts', 'secret-chain.mts', 'secrets-run.js', 'secrets-run-command.mts', 'workspace-file.mts', 'plan-status-wip.mts', 'plan-status-wip-store.mts', 'plan-time.js', 'plan-time-command.mts', 'plan-time-steps.mts', 'plan-time-constants.mts', 'plan-time-types.mts', 'model-windows.json', 'layout-plans.mts', 'layout-chain.mts', 'layout-variables.mts', 'layout-memory.mts', 'layout-docs-memory.mts', 'workspace-file-types.mts', 'workspace-file-checks.mts', 'workspace-file-legacy.mts', 'history-base.mts', 'history-start.mts'];
// I12: the serena context the full copy route copied into the project's .claude up to 2.10.0 - no run copies it now,
// so the ledger prunes an unchanged copy (pruneDroppedCopies).
const NAV_CONTEXT = 'navigation-context.yml';
// What only a COPIED hook loads - the engines inline their own helpers and a plugin hook loads these
// from its own root - so the copy route ships them and the plugin route removes them with the hooks.
// shell-guards.js and file-guards.js are the dispatchers the copy route wires for the picked shell and file guards (no catalog row).
export const HOOK_MODULES = ['hook-prelude.mts', 'hook-prelude-constants.mts', 'hook-prelude-layout.mts', 'hook-prelude-gates.mts', 'hook-prelude-twin.mts', 'hook-prelude-transcript.mts', 'hook-prelude-approval.mts', 'hook-prelude-modes.mts', 'hook-prelude-flow.mts', 'hook-prelude-host.mts', 'hook-prelude-park.mts', 'hook-prelude-verdict.mts', 'hook-prelude-stop.mts', 'hook-prelude-scoring.mts', 'hook-prelude-review.mts', 'asked-calls.mts', 'fresh-session.mts', 'fresh-session-types.mts', 'fresh-session-state.mts', 'fresh-session-window.mts', 'fresh-session-settle.mts', 'fresh-session-verdict.mts', 'shell-writes.mts', 'shell-writes-state.mts', 'shell-writes-constants.mts', 'shell-writes-lex.mts', 'shell-writes-quote.mts', 'shell-writes-walk.mts', 'shell-writes-words.mts', 'shell-writes-rules.mts', 'shell-writes-verbs.mts', 'shell-writes-interp.mts', 'shell-writes-carried.mts', 'shell-writes-scripts.mts', 'shell-writes-make.mts', 'shell-writes-vars.mts', 'shell-writes-alias.mts', 'shell-writes-git.mts', 'hidden-chars.mts', 'forge.mts', 'forge-types.mts', 'forge-vocab.mts', 'forge-api.mts', 'forge-shell.mts', 'forge-mcp.mts', 'forge-remote.mts', 'forge-lexicon.json', 'shell-guards.js', 'shell-guards-command.mts', 'shell-guards-types.mts', 'shell-guards-base.mts', 'shell-guards-merge.mts', 'shell-guards-runner.mts', 'shell-guards-wait.mts', 'shell-guards-checks.mts', 'shell-guards-runner-line.mts',
    'file-guards.js', 'file-guards-command.mts', 'agent-cap.mts', 'agent-models.mts', 'session-status.mts', 'session-status-types.mts', 'session-status-constants.mts', 'session-status-base.mts', 'session-status-managed.mts', 'session-status-remove.mts', 'mode-settings.mts', 'json-file.mts', 'reply-budget.mts', 'rules-summary.mts', 'rules-session-read.mts', 'cross-read.mts', 'discard-consent.mts', 'check-turn-build-command.mts', 'instrument-tool-usage-command.mts', 'forge-session-command.mts', 'history-session-command.mts', 'communication-reminder-command.mts', 'communication-reminder-types.mts', 'communication-reminder-state.mts', 'communication-reminder-turns.mts', 'communication-reminder-modes.mts', 'guard-unapproved-dispatch-command.mts', 'rules-session-command.mts', 'guard-data-class-command.mts', 'guard-data-class-types.mts', 'guard-data-class-pii.mts', 'guard-data-class-brief.mts', 'guard-protected-force-push-command.mts', 'guard-protected-force-push-types.mts', 'guard-protected-force-push-refs.mts', 'guard-protected-force-push-git.mts', 'guard-protected-force-push-head.mts', 'guard-protected-force-push-judge.mts', 'guard-catastrophic-rm-command.mts', 'guard-catastrophic-rm-types.mts', 'guard-catastrophic-rm-base.mts', 'guard-catastrophic-rm-target.mts', 'guard-catastrophic-rm-runtime.mts', 'guard-catastrophic-rm-loss.mts', 'guard-config-protection-command.mts', 'guard-config-protection-helpers.mts', 'guard-config-protection-base.mts', 'guard-config-protection-state.mts', 'guard-config-protection-types.mts', 'guard-config-protection-switches.mts', 'guard-config-protection-landed.mts', 'guard-cross-project-write-command.mts', 'guard-cross-project-write-helpers.mts', 'guard-cross-project-write-base.mts', 'guard-cross-project-write-state.mts', 'guard-cross-project-write-types.mts', 'guard-cross-project-write-roots.mts', 'guard-cross-project-write-plugin.mts', 'guard-cross-project-write-reads.mts', 'guard-read-whole-file-command.mts', 'guard-read-whole-file-types.mts', 'guard-read-whole-file-state.mts', 'guard-read-whole-file-base.mts', 'guard-read-whole-file-constants.mts', 'guard-read-whole-file-heredoc.mts', 'guard-read-whole-file-rules.mts', 'guard-read-whole-file-size.mts', 'guard-read-whole-file-verbs.mts', 'guard-read-whole-file-spans.mts', 'guard-fresh-session-start-command.mts', 'guard-fresh-session-start-state.mts', 'guard-fresh-session-start-types.mts', 'guard-fresh-session-start-base.mts', 'guard-fresh-session-start-ticks.mts', 'guard-fresh-session-start-hold.mts', 'guard-fresh-session-start-mode.mts', 'guard-fresh-session-start-flow.mts', 'guard-fresh-session-start-banner.mts', 'guard-fresh-session-start-block.mts', 'guard-secret-value-command.mts', 'guard-secret-value-types.mts', 'guard-secret-value-state.mts', 'guard-secret-value-base.mts', 'guard-secret-value-words.mts', 'guard-secret-value-pairs.mts', 'guard-secret-value-text.mts', 'guard-secret-value-paths.mts', 'guard-secret-value-mask.mts', 'guard-secret-value-stores.mts', 'guard-secret-value-collect.mts', 'guard-secret-value-scan.mts', 'preferences-session-command.mts', 'preferences-session-types.mts', 'preferences-session-base.mts', 'preferences-session-consts.mts', 'preferences-session-paths.mts', 'preferences-session-docs.mts', 'preferences-session-needs.mts', 'preferences-session-marks.mts', 'preferences-session-shell.mts', 'preferences-session-seats.mts', 'preferences-session-push.mts', 'guard-stop-contract-command.mts', 'guard-stop-contract-types.mts', 'guard-stop-contract-io.mts', 'guard-stop-contract-runs.mts', 'guard-stop-contract-closes.mts', 'guard-stop-contract-credentials.mts', 'guard-stop-contract-patterns.mts', 'guard-ungated-commit-command.mts', 'guard-ungated-commit-types.mts', 'guard-ungated-commit-receipts.mts', 'docs-session-command.mts', 'docs-session-types.mts', 'docs-session-state.mts', 'docs-session-base.mts', 'docs-session-constants.mts', 'docs-session-store.mts', 'docs-session-record.mts', 'docs-session-start.mts', 'docs-session-ledger.mts', 'docs-session-seats.mts', 'docs-session-writes.mts', 'docs-session-hold.mts', 'docs-session-pretool.mts', 'docs-session-finish.mts', 'guard-web-command-types.mts', 'guard-web-command-constants.mts', 'guard-web-command-critical.mts', 'guard-web-command-forms.mts', 'guard-web-command-powershell.mts', 'guard-web-command-lines.mts', 'guard-web-command-effects.mts', 'guard-web-command-screen.mts', 'guard-web-command-command.mts', 'permission-park-types.mts', 'permission-park-constants.mts', 'permission-park-paths.mts', 'permission-park-git.mts', 'permission-park-effects.mts', 'permission-park-command.mts', 'permission-park-decide.mts', 'permission-park-shell.mts', 'permission-park-runbook.mts', 'guard-fresh-session-start-permissions.mts', 'guard-fresh-session-start-permissions-constants.mts', 'guard-ungated-commit-wip.mts', 'guard-ungated-commit-wip-types.mts', 'guard-ungated-commit-wip-constants.mts'];
// The one rule copy.stampDocsRoot rewrites in place, after copyLibrary already hashed it - its
// bare name, matching a copyLibrary/stamp key (no .md).
const DOCS_ROOT_RULE = 'alfred-docs-root';
// The shipped rules that name the docs root by its literal path (a rule cannot resolve a setting at load), written with
// `__DOCS_ROOT__` substituted: the docs-root rule and the preferences pointer (2026-10-21).
const ROOTED_RULES = [DOCS_ROOT_RULE, 'alfred-preferences'];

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

// The shell's own order. Every step depends on what the one before it left on disk.
function runLayers(ctx: Ctx): void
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
    variablesStep(ctx);
    dropOldScoringState(ctx);
    installHooksAndRules(ctx);
    // Mode commands v2: one writeModes call refreshes Claude Code's own two keys from the mode block the settings pass left.
    if (!ctx.args.printPlan) modes.refresh({ projectRoot: ctx.projectRoot, configDir: ctx.configDir, dataRoot: ctx.dataInfo.root,
        autoCompact: ctx.args.autoCompact, held: ctx.compactHeld, log: ctx.log });
    if (workspace.workspaceStep(ctx as unknown as CtxFor<typeof workspace.workspaceStep>).created) warnUnignoredLocal(ctx.projectRoot, path.join(ctx.claudeDir, 'settings.local.json'), ctx);
    // Each project an older release would now misread, the records this run converted being workspace.json.
    for (const line of workspace.olderProjectLines({ conversions: workspace.takeConversions(), release: releaseVersion(ctx.source.dir), compare: compareVersions, env: ctx.env })) ctx.log(`  ${line}`);
    const docsPath = copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope);
    const dataIgnoreBefore = readOrNull(path.join(ctx.projectRoot, ...ctx.dataInfo.root.split('/'), '.gitignore'));
    // After the settings pass, so `docsPath` is the docs root that pass wrote; the versioning is the run's one ranked answer (`ctx.versioning`).
    ignoreStep(ctx, docsPath);
    // D4: the agent folders again with the final answer; it writes only on a change, and a link-home change waits for the next run.
    if (!ctx.args.printPlan) ctx.agentRecord = agentFolders.apply({ projectRoot: ctx.projectRoot, claudeDir: ctx.claudeDir, scope: ctx.args.scope, log: ctx.log, rt: ctx.rt,
        told: ctx.agentRecord.toldTracked, created: ctx.agentRecord.createdDirs }, { versioning: ctx.versioning.value, second: true, skip: ctx.agentRecord.failedWant });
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
    if (args.action === 'update' && ctx.instructionsKind === 'agents' && !args.instructionsFile)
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
            projectRoot: ctx.projectRoot, kind: args.instructionsFile,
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
    dataRootLayer(ctx, docsPath);
    // The language-server check writes into the data root, never the docs root, so a docs root still waiting on update's ask
    // skips nothing of it (final review M8): every run checks - after the data root layer, so an older root's leftovers
    // are pruned before the walk reads the project's files (R097: it counted them, and the next update rewrote the result).
    docs.lspCoverageLines(ctx.projectRoot, ctx.log);
    mcp.keepMcpOrder({ mcpFile: ctx.mcpFile, before: mcpBefore });
}

// The run book's old credentials file goes into the project's sensitive data (data-root.mts adoptCredentials): one line,
// keys by name and never a value; a clash or a store git would commit moves nothing and is said every run until fixed.
// Two docs roots are looked in: this run's (settings.json's at project scope, R98) and the one a session reads, where
// settings.local.json wins - a capture writes the run book under the latter.
function adoptCredentials(ctx: Ctx, root: string, docsPath: string): void
{
    const norm = (p: unknown) => String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    const session = dataRoot.settingFrom({ env: process.env, projectDir: ctx.projectRoot, suffix: 'DOCS_PATH' });
    for (const at of [...new Set([docsPath, session].map(norm).filter(Boolean))]) adoptCredentialsAt(ctx, root, at);
}
function adoptCredentialsAt(ctx: Ctx, root: string, docsPath: string): void
{
    const { projectRoot, log } = ctx;
    const r = dataRoot.adoptCredentials({ projectDir: projectRoot, root, docsPath });
    const { added = [], keys = [] } = r;
    if (r.state === 'moved')
        log(`  sensitive data: ${r.from} -> ${r.to} (${added.length ? `${added.join(', ')} added` : 'every key already there'}${added.length < keys.length ? `, ${keys.filter((k) => !added.includes(k)).join(', ')} already there` : ''})${r.repointed ? '; the run book names it now' : ''}`);
    else if (r.state === 'clash')
        log(`  !! sensitive data: ${r.from} not moved - ${r.to} holds ${keys.join(', ')} with another value; keep one value per key (drop it from one file), then run /alfred-code:update`);
    else if (r.state === 'exposed')
        log(`  !! sensitive data: ${r.from} not moved - git would commit ${r.to}; ignore it (the data root's .gitignore is the project's own), then run /alfred-code:update`);
    else if (r.state === 'empty') log(`  sensitive data: ${r.from} holds no KEY=value line - left as it is`);
    else if (r.state === 'blocked' || r.state === 'failed') log(`  !! sensitive data: ${r.from} not moved (${r.why}) - the next run tries again`);
}

const STACK_IGNORE: readonly (string | null)[] = ['written', 'replaced', 'current'];
// D2: the ONE ranked docs versioning answer of this run, computed once the carry is known (docsRootStep) and before the
// settings pass, the ignore step and the notices read it as `ctx.versioning`. `ctx.docsRoot` is the docs root the hooks read
// after this run; `ctx.docsPath` is only the settings decision about the old key.
function versioningStep(ctx: Ctx): void
{
    const { projectRoot, args } = ctx;
    // D3b: an answer this run is given - the flag, a carried `local` - is recorded, so no remover takes it for a seed.
    if (args.docsVersioning || ctx.docsVersioningCarry) ctx.answeredEnv = [...new Set([...stampLayer.readAnsweredEnv(ctx.stampFile), DOCS_VERSIONING_KEY])];
    try
    {
        ctx.versioning = effectiveVersioning({
            projectRoot, scope: args.scope, docsPath: ctx.docsRoot, dataRoot: ctx.dataInfo.root, env: ctx.env,
            flag: args.docsVersioning, carry: ctx.docsVersioningCarry, reseed: ctx.docsReseed,
            ledgerRows: ((ctx.ledger || {}).env || {})['.variables'] || {}, answeredEnv: Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile),
        });
        for (const rel of ctx.versioning.stale) ctx.log(`  ${staleSeedNotice(rel)}`);
    }
    catch (err)
    {
        ctx.note(`the docs versioning could not be read (${(err as Error).message}) - the .gitignore keeps the docs committed; no docs versioning is seeded this run, the next run seeds it`);
        ctx.versioning = { value: null, source: 'seed', advice: null, linked: false, chain: undefined };
    }
}

// This run's project is a child joined to a workspace (workspace.envPlan, set by variablesStep).
const isLinkedChild = (ctx: Ctx): boolean => Boolean(ctx.childEnv && ctx.childEnv.linked);

// D6b: a linked child says what an inherited or pulled docs versioning changed; each value once, on the told-tracked record.
function versioningNoticeStep(ctx: Ctx, dataIgnoreBefore: string | null): void
{
    const advice = ctx.versioning.advice;
    if (!isLinkedChild(ctx) || !advice) return;
    const { projectRoot, versioning } = ctx;
    const told = [...ctx.agentRecord.toldTracked];
    const lines = workspace.versioningNotices(projectRoot, {
        scope: ctx.args.scope, dataRoot: ctx.dataInfo.root, before: dataIgnoreBefore, after: readOrNull(path.join(projectRoot, ...ctx.dataInfo.root.split('/'), '.gitignore')),
        value: versioning.value, source: versioning.source, seed: advice.value, chain: versioning.chain,
        ownLine: ownVersioningLine({ projectRoot, dataRoot: ctx.dataInfo.root }), ledgerRow: (((ctx.ledger || {}).env || {})['.variables'] || {})[DOCS_VERSIONING_KEY],
        answered: (Array.isArray(ctx.answeredEnv) ? ctx.answeredEnv : stampLayer.readAnsweredEnv(ctx.stampFile)).includes(DOCS_VERSIONING_KEY), said: told,
    });
    for (const line of lines) ctx.log(`  ${line}`);
    ctx.agentRecord = { ...ctx.agentRecord, toldTracked: [...new Set(told)].sort() };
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
    let data: ReturnType<typeof docs.ensureDataIgnore> | null = null;
    try { data = docs.ensureDataIgnore({ projectRoot, root, docsPath, mode, scope: ctx.args.scope, linkedChild: isLinkedChild(ctx), log }); }
    catch (err) { note(`${root}/.gitignore could not be written (${(err as Error).message}) - add ${root}/ to the repo's own .gitignore, keeping its docs/ folder visible`); }
    ctx.dataIgnoreOk = data !== null;
    const dataCovered = STACK_IGNORE.includes(data);
    let own: ReturnType<typeof docs.ensureDocsIgnore> | null = null;
    try { own = docs.ensureDocsIgnore({ projectRoot, docsPath, mode, covered: dataCovered && Boolean(dataRoot.docsInsideRoot({ root, docsPath })), log }); }
    catch (err) { note(`${docsPath}/.gitignore could not be written (${(err as Error).message}) - add the docs root's machine state to the repo's own .gitignore`); }
    // A local install whose folder's own file now hides it whole needs no line in the clone's exclude file (git-hygiene.js).
    if (ctx.args.scope === 'local' && dataCovered && !/^!\//m.test(readOrNull(path.join(projectRoot, ...root.split('/'), '.gitignore')) || '!/'))
        for (const f of rewriteOwnLine({ projectRoot, root, drop: true })) log(`  ${path.basename(f)}: the data root's line removed - ${root}/.gitignore hides the folder now`);
    const docsCovered = (dataCovered && Boolean(dataRoot.docsInsideRoot({ root, docsPath }))) || STACK_IGNORE.includes(own);
    try { docs.pruneNestedIgnores({ projectRoot, root, docsPath, docsCovered, dataCovered, log }); }
    catch (err) { note(`the nested .gitignore files could not be checked (${(err as Error).message}) - they stay as they are`); }
}

// until 4.0.0: the session state the grader wrote under its old names (SCORER-*, the sweep stamp, the scorer/ folder) is dead.
function dropOldScoringState({ projectRoot, dataInfo, log, note }: Pick<Ctx, 'projectRoot' | 'dataInfo' | 'log' | 'note'>): void
{
    const dir = path.resolve(projectRoot, dataInfo.root, 'state', 'sessions');
    let names; try { names = fs.readdirSync(dir).filter((n) => /^(?:SCORER-|\.alfred-sweep-SCORER-$|scorer$)/.test(n)); } catch { return; }
    for (const n of names) try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch (e) { note(`state: ${n} could not be removed (${(e as Error).message})`); }
    if (names.length) log(`  state: scoring session entries from before the rename removed: ${names.length}`);
}
// THE STACK'S VARIABLES (workspace roles and variables, D5 / D6), before the settings pass: where this run keeps them.
// At project and user scope git must track `<data root>/.variables`: an earlier git-hygiene line becomes its pair, then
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
    const root = ctx.dataInfo.root;
    const file = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: root });
    if (ctx.args.scope === 'local')
    {
        if (!fs.existsSync(file) || !variables.tracked(file)) { ctx.variablesFile = file; return; }
        const held = variables.read(file).values;
        ctx.variablesHeld = held;
        const now = layout.variablesOf(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: root }).values;
        const catalog: EnvRow[] = readJson(path.join(ctx.source.dir, 'meta', 'environment.json')).env || [];
        // The docs versioning is held only against the tracked file's own valid line: the file the team shares answers for a key it holds.
        const current = (key: string) => (key === DOCS_VERSIONING_KEY
            ? (normaliseValue(held[key]) ?? ctx.args.docsVersioning)
            : (now[key] ?? String((catalog.find((r) => r.key === key) || {}).default ?? '')));
        const flagged: ['memory' | 'autoCompact' | 'docsVersioning', string, string | undefined][] = [['memory', 'ALFRED_CODE_MEMORY', ctx.args.memory], ['autoCompact', 'ALFRED_CODE_AUTO_COMPACT', ctx.args.autoCompact && (ctx.args.autoCompact === 'on' ? '1' : '0')],
            ['docsVersioning', 'ALFRED_CODE_DOCS_VERSIONING', ctx.args.docsVersioning]];
        for (const [flag, key, value] of flagged)
        {
            if (!value || value === current(key)) continue;
            ctx.log(`  !! variables: ${key} - .variables is tracked here; change it with the team (no .variables.local yet)`);
            ctx.args[flag] = undefined;
            if (flag === 'autoCompact') ctx.compactHeld = true;   // the mode file is left as it is (modes.mts refresh)
        }
        return;
    }
    try { for (const f of rewriteOwnLine({ projectRoot: ctx.projectRoot, root })) ctx.log(`  variables: ${path.relative(ctx.projectRoot, f).split(path.sep).join('/')} - /${root}/ rewritten as /${root}/* and !/${root}/.variables, so git tracks the stack's variables`); }
    catch (err) { ctx.note(`the earlier ${root}/ ignore line could not be rewritten (${(err as Error).message})`); }
    // The data root's own .gitignore is the stack's: the ignore pass after the settings writes re-includes the file there.
    const verdict = variables.ignoreVerdict(ctx.projectRoot, root);
    // Ignored by another rule, the keys stay in (or are seeded into) settings.json for the team (D6); a file already
    // there is this machine's own and reads over them, as a local-scope run left it.
    if (verdict.ignored && !verdict.own)
    {
        ctx.log(`  ${variables.ignoredLine(root, verdict)}`);
        return;
    }
    ctx.variablesFile = file;
}

// The project's sensitive data exists from the first install on (data-root.mts ensureSensitiveFile): one comment line,
// written only where git keeps it out; a store git would commit is said, never made.
function sensitiveFile(ctx: Ctx, root: string): void
{
    let r;
    try { r = dataRoot.ensureSensitiveFile({ projectDir: ctx.projectRoot, root }); }
    catch (err) { ctx.note(`${root}/${dataRoot.SECRETS_FILE} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - create it by hand, one KEY=value per line`); return; }
    if (r === 'written') ctx.log(`  sensitive data: ${root}/${dataRoot.SECRETS_FILE} written - empty, gitignored; put KEY=value lines in it by hand`);
    else if (r === 'exposed') ctx.log(`  !! sensitive data: ${root}/${dataRoot.SECRETS_FILE} not written - git would commit it (the data root's .gitignore is the project's own); ignore it, then run /alfred-code:update`);
    else if (r === 'blocked') ctx.log(`  !! sensitive data: ${root}/${dataRoot.SECRETS_FILE} is not a file - nothing written`);
}

// L1-26: a retired hook or rule copy that this same update prunes (the prunes run later, in the layers) is the stack's text on its
// way out, so it must not hold the rename. A copy the prune keeps as the project's own still holds it.
function retiredCopiesPruned(ctx: Ctx)
{
    const goes = (kind: 'skill' | 'agent' | 'rule' | 'hook', folder: string, names: string[]) =>
    {
        const dir = path.join(ctx.claudeDir, folder);
        const keep = retiredKeep(ctx, kind, dir);
        return names.filter((name: string) => fs.existsSync(path.join(dir, name)) && !keep(name));
    };
    return { hooks: goes('hook', 'hooks', ctx.manifest.retired.hooks), rules: goes('rule', 'rules', ctx.manifest.retired.rules) };
}

// THE STORE'S RENAME, in two phases (item 3, 2026-10-25): `.sensitive-data` becomes `.secrets`. The first run on this
// release only records `secrets: dual <by>` and says the rename is next; the rename runs once the stamp holds that line
// AND this run is another session's than the one that wrote it (an unset or empty session id differs from every `by`) - a
// session opened before the update may still run a guard that knows only the old name, so the session that updated never
// renames under it. Returns the stamp's { by }: as recorded, else this run's, marked `fresh` for secretsRecord.
function secretsStep({ projectRoot, info, log, stackFiles }: { projectRoot: string, info: DataInfo, log: Log, stackFiles: ReturnType<typeof installedPaths> })
{
    const sid = process.env.CLAUDE_CODE_SESSION_ID || '';
    const rec = info.recorded.secrets;
    const roots = [info.root];
    if (rec && (!sid || rec.by !== sid))
    {
        // B4: a file the user owns that still names the old store - or a scan cut at the file cap - holds the rename; the old
        // file stays and both names stay readable.
        const scan = legacyStoreAt(projectRoot, roots) ? scanOldNameReferences({ projectRoot, root: info.root, installed: stackFiles }) : null;
        const held = scan !== null && holdsRename(scan.files, scan.capped);
        if (held) for (const line of holdLines(info.root, scan.files, scan.capped, MAX_SCAN_FILES)) log(line);
        if (!held) for (const r of dataRoot.renameSecrets({ projectDir: projectRoot, roots }))
        {
            const at = (name: string) => `${r.root}/${name}`;
            if (r.state === 'renamed') log(`  sensitive: renamed .sensitive-data -> .secrets - restart any session opened before this update (${r.root})`);
            else if (r.state === 'both') log(`  !! sensitive: ${at('.sensitive-data')} and ${at('.secrets')} both exist - merge by hand, then delete the old`);
            else if (r.state === 'exposed') log(`  !! sensitive: ${at('.secrets')} would not be ignored - ${at('.sensitive-data')} kept`);
            else if (r.state === 'blocked') log(`  !! sensitive: ${at('.secrets')} is not a file - ${at('.sensitive-data')} kept`);
            else if (r.state === 'failed') log(`  !! sensitive: ${at('.sensitive-data')} not renamed (${r.why}) - the next update tries again`);
        }
    }
    else if (rec && legacyStoreAt(projectRoot, roots)) log('  sensitive: .sensitive-data becomes .secrets at the next update');
    return rec ? { by: rec.by } : { by: sid || null, fresh: true };
}

const legacyStoreAt = (projectRoot: string, roots: string[]): boolean => roots.some((root) =>
{
    try { return fs.lstatSync(path.join(projectRoot, ...root.split('/'), dataRoot.LEGACY_SECRETS_FILE)).isFile(); }
    catch { return false; }
});

// M9 (final review): a FIRST `secrets: dual` line is written only where the guard this project runs knows both names -
// hooks copied from this snapshot, or the core plugin read back after the plugin step at the snapshot's release or later.
// An update that left the core behind (a managed row, a failed update, no CLI) records nothing, or the next run would
// rename the store under a guard that knows only `.sensitive-data`. Returns the stamp's secrets value, or null.
function secretsRecord(ctx: Ctx, secrets: SecretsRecord)
{
    if (!secrets.fresh) return secrets;
    const want = releaseVersion(ctx.source.dir);
    const semver = (v: unknown) => /^\d+\.\d+\.\d+/.test(String(v || ''));
    let at = '';
    if (ctx.routes.hooks)
    {
        const listing = ctx.pluginsAfter || (ctx.readPlugins ? ctx.readPlugins() : []);
        at = plugins.fieldOf(listing, `${CORE}@${ctx.market}`, 'version') || '';
    }
    const ok = !ctx.routes.hooks || (semver(at) && semver(want) && compareVersions(at, want) >= 0);
    if (legacyStoreAt(ctx.projectRoot, [ctx.dataInfo.root]))
        ctx.log(ok ? '  sensitive: .sensitive-data becomes .secrets at the next update'
            : `  sensitive: .sensitive-data stays - the core plugin reads back at ${at || 'nothing'}, not ${want || 'this release'} or later; the rename waits for an update that finds it there`);
    return ok ? { by: secrets.by } : null;
}

// The data root's own files, once the docs root is settled: its `.gitignore` (written by ignoreStep - the
// docs follow their versioning, everything else is machine state), serena's project.yml seeded where serena
// reads it this run (the root, or a 2.0.0 .serena its launcher has not moved yet) and its home config
// pointing serena at the folder (the launcher writes it too - the installer's copy serves the copy route,
// which runs no launcher, and a `serena project index` run before any start). A 2.0.0 place still in use
// keeps its own `.gitignore`; a root the data left is removed once only its `.gitignore` remains.
function dataRootLayer(ctx: Ctx, docsPath: string): void
{
    const { projectRoot, log, note } = ctx;
    const root = ctx.dataInfo.root;
    if (ctx.dataIgnoreOk !== false)
    {
        adoptCredentials(ctx, root, docsPath);
        sensitiveFile(ctx, root);
        // a store renamed to `.secrets` (this run or an earlier one) is named so in the run book, wherever the docs root is
        let n = 0;
        try { n = dataRoot.repointRunBooks({ projectDir: projectRoot, docsPath, root }); }
        catch (err) { note(`the run book could not be re-pointed at ${root}/${dataRoot.SECRETS_FILE} (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - edit its credentials line by hand`); }
        if (n) log(`  sensitive: run book re-pointed at ${root}/${dataRoot.SECRETS_FILE} (${n})`);
    }
    // The project's own tree-walking tools skip the data root (tool-ignores.mts): one marked line per ignore file. A joined
    // child at local scope never edits a file its team tracks.
    const tracked = (file: string) => ctx.rt.spawnCommand('git', ['ls-files', '--error-unmatch', '--', path.relative(projectRoot, file)], { cwd: projectRoot, stdio: 'ignore' }).status === 0;
    ctx.toolIgnores = toolIgnoresLayer.ensureToolIgnores({ projectRoot, root, prior: stampLayer.readToolIgnores(ctx.stampFile), log, note,
        skipTracked: ctx.args.scope === 'local' && Boolean(ctx.workspace && ctx.workspace.members.length), tracked });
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

// Re-hash every currently-tracked library item of one kind after something OUTSIDE copyLibrary
// rewrote its file: the docs-root stamp, the copy-route MCP tool-name re-spelling, a restored
// --keep-pins value. A dozen files at most - cheap, and correctness here is what keeps `drift` from
// firing on content the installer itself just wrote.
function rehashKind(map: Record<string, string | null> | undefined, dir: string): void
{
    if (!map) return;
    for (const name of Object.keys(map)) map[name] = library.hashItem(links.agentDir(dir, name));
}

// Each part's own instruction file (`web/AGENTS.md`) the AGENTS.md check finds - git's tracked and unignored files, or a
// walk outside git; dependency folders and nested repositories are skipped. The root and .claude/ ones are not parts.
function instructionParts(ctx: Ctx): string[]
{
    try { return findFiles(ctx.projectRoot).filter((rel) => rel.includes('/') && !rel.startsWith('.claude/')); }
    catch { return []; }
}

// A copy git tracks is the project's own commit, not a stale stack copy - this repo keeps its
// plugin-authoring skill in .claude/skills after the catalog retired it. Outside a work tree, or with
// git missing, nothing counts as tracked.
function gitTracks(ctx: Ctx, target: string): boolean
{
    const r = ctx.rt.spawnCommand('git', ['ls-files', '-z', '--', target], { cwd: path.dirname(target), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 && String(r.stdout || '').length > 0;
}

// An untracked path a .gitignore line keeps out of git - `git check-ignore` reads a tracked file as not ignored. Outside a
// repository it is no ignore at all.
function gitIgnores(ctx: Ctx, target: string): boolean
{
    const r = ctx.rt.spawnCommand('git', ['check-ignore', '-q', '--', target], { cwd: path.dirname(target), stdio: 'ignore' });
    return r.status === 0;
}

// Remove each named copy the stack itself shipped. A file no list names is the project's own and is
// never touched.
function pruneCopies(ctx: Ctx, dir: string, names: string[], label: string, why: string, { keepTracked = false, keep = null }: { keepTracked?: boolean, keep?: ((name: string) => Kept) | null } = {}): void
{
    for (const name of names)
    {
        const target = label === 'agent' ? links.agentAt(dir, name) : path.join(dir, name);
        if (!fs.existsSync(target)) continue;
        if (keepTracked && gitTracks(ctx, target))
        {
            ctx.report.keep(label, name);
            ctx.log(`  ${label} kept (${why}, tracked in git): ${name}`);
            continue;
        }
        const kept = keep && keep(name);
        if (kept) ctx.report.keep(label, name);
        if (kept && typeof kept === 'object') { if (kept.say && !(ctx.keptSaid && ctx.keptSaid.has(kept.say))) ctx.log(kept.say); continue; }
        if (typeof kept === 'string') { ctx.log(`  !! ${label} kept: ${name} - ${why}, but ${kept}`); continue; }
        if (kept)
        {
            ctx.log(`  ${label} kept (${why}, but the project's own - the stamp does not record it): ${name}`);
            continue;
        }
        fs.rmSync(target, { recursive: true, force: true });
        ctx.report.remove(label, name);
        ctx.log(`  ${label} pruned (${why}): ${name}`);
    }
}

// A skill or seat copy edited since the stack recorded it is the project's: a prune keeps it and says so. `keep` answers with
// the line to log (pruneCopies logs it as is), or false.
function keepEdited(ctx: Ctx, kind: 'skill' | 'agent', dir: string)
{
    return (file: string) => (editedSince(ctx.records, kind, file.replace(/\.md$/, ''), kind === 'agent' ? links.agentAt(dir, file) : path.join(dir, file)) ? { say: keptEditedLine(kind, file) } : false);
}

// A seat file in `.claude/agents` named like a core seat that neither stamp line records, on a stamp that holds a ledger (a
// stamp from before the ledger refreshes as it always did) whose text is not the stack's render: the project's own seat. The
// plugin route's prune keeps it; one that is the stack's text is the stack's and goes as any carried copy.
function ownSeatKeep(ctx: Ctx)
{
    return (file: string) =>
    {
        const name = file.replace(/\.md$/, '');
        return projectSeat(ctx, file) ? { say: ownSeatLine.copy(name) } : false;
    };
}

// A copy a drop kept stays out of the read-back's picks: the stamp's picks line no longer names it (nor the name a release
// renamed it to) and either its record shows an edit since, or it is a seat file the project owns (`ownSeatFile`). A stamp
// with no picks line keeps the adoption of a disk copy.
function unpickedKeep({ picked, records, skillsDir, agentsDir, renamed, seat }: UnpickedKeepOptions)
{
    return (categoryName: string, name: string) =>
    {
        if (!picked) return false;
        // The one caller passes 'skill' or 'agent' only (readBack's keptUnpicked).
        const kind = categoryName as 'skill' | 'agent';
        const named = new Set([name, selection.renamedTo({ renamed, kind, name })]);
        if ((picked[`${kind}s`] || []).some((e: string) => named.has(splitPick(e).name))) return false;
        if (kind === 'skill') return editedSince(records, kind, name, path.join(skillsDir, name));
        return editedSince(records, kind, name, links.agentAt(agentsDir, name)) || ownSeatFile(seat, `${name}.md`);
    };
}

// A drop through configure's unpick removes only a copy the stack still owns: a skill the project wrote, or a skill or seat
// edited since its record, or a seat file the stamp never recorded, is kept and named. Rules and hooks keep today's removal.
// The plugin route's prunes below name an edited or own copy themselves, so there the drop keeps it without a second line.
function droppedKeep(ctx: Ctx, category: string, name: string)
{
    if (category === 'skill' && foreignSkill(ctx, name)) return true;
    const route = ctx.routes.skills ? 'plugin' : 'copy';
    const kept = category === 'skill' ? keepEdited(ctx, 'skill', ctx.skillsDir)(name)
        : category === 'agent' ? keepEdited(ctx, 'agent', ctx.agentsDir)(`${name}.md`) || ownSeatKeep(ctx)(`${name}.md`)
            : false;
    if (!kept || route === 'copy') return kept;
    // A seat's prune below always names it; a skill's may not (a member below still holds it), so the drop names it and the prune says nothing twice.
    if (category === 'agent') return {};   // copy.removeDropped reads only a truthy `say`, so no key reads the same as a null one
    (ctx.keptSaid ||= new Set()).add(kept.say);
    return kept;
}

// What the previous install recorded for each flat agent file (`hashes`: name -> hashes, from the library line, the ledger and
// the stamp's copy links), and the test `isStackText(name, file)`: the file holds the stack's own text, raw or with the copy route's
// respelled preloads. `ledgerHeld` says whether the stamp carries a ledger at all.
function flatSeatRecords({ stampFile, priorLedger, sourceDir }: { stampFile: string | null, priorLedger: Ledger | null, sourceDir: string })
{
    const view = recordView(stampFile, priorLedger);
    const hashes = Object.fromEntries(Object.entries(view.agents).map(([n, h]) => [n, [h]]));
    for (const e of stampFile ? stampLayer.readLinks(stampFile) : []) if (e.kind === 'copy' && e.path.startsWith('agents/')) (hashes[e.path.slice(7).replace(/\.md$/, '')] ||= []).push(e.hash);
    return { hashes, ledgerHeld: view.ledgerHeld, isStackText: (name: string, file: string) => isStackSeatText(sourceDir, name, file) };
}

// The file holds the stack's own text for the seat, raw or with the copy route's respelled preloads.
function isStackSeatText(sourceDir: string, name: string, file: string): boolean
{
    const [mine, stack] = [readOrNull(file), readOrNull(path.join(sourceDir, 'stack', 'agents', `${name}.md`))];
    return mine !== null && stack !== null && (mine === stack || mine === copy.respellPreloads(stack, CORE));
}

// A flat `<name>.md` in the agents folder beside no `<name>` folder is a file an older install left that nothing moved into
// a folder - the project's own: no folder is written beside it (one definition per seat), and a home git sees names it.
function flatSeatKept(ctx: Ctx, name: string): boolean
{
    const at = (rel: string) => fs.lstatSync(path.join(ctx.agentsDir, rel), { throwIfNoEntry: false });
    if (at(name) || !at(`${name}.md`)?.isFile()) return false;
    if (path.relative(ctx.projectRoot, ctx.agentsDir) === path.join('.claude', 'agents')) links.tell(ctx.log, ctx.said, links.kept(`agents/${name}.md`));
    ownFlatSeat(ctx, name);
    return true;
}

// On the plugin routes a project's own flat `.claude/agents/<name>.md` that no stamp line records and no migration moved is the
// seat's definition: no store folder and no link is written beside it (one definition per seat). In a store home
// `migrateFlatAgents` names it once, in a visible one the prune does.
function projectFlatSeat(ctx: Ctx, name: string): boolean
{
    const dir = path.join(ctx.projectRoot, '.claude', 'agents');
    if (fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }) || !fs.lstatSync(path.join(dir, `${name}.md`), { throwIfNoEntry: false })?.isFile()) return false;
    ownFlatSeat(ctx, name);
    return true;
}

// A flat seat file the project owns, named by the report as kept.
function ownFlatSeat(ctx: Ctx, name: string): void
{
    ctx.report.keep('agent', name);
}

// On the library route a seat this run skips for the user's flat file is no pick of this install: the stamp's picks leave it on this
// run, as they would on the next, when the read-back finds no folder for it.
function skipsOwnFlatSeat(ctx: Ctx, name: string): boolean
{
    const own = flatSeatKept(ctx, name) || projectFlatSeat(ctx, name);
    if (own) (ctx.flatOwnSeats ||= new Set()).add(name);
    return own;
}

// The copy route's twin of `projectFlatSeat`, for a stamp that holds a ledger: a flat `.claude/agents/<name>.md` neither stamp line
// records is the user's own seat, so a seat picked over it (`--add`) writes no store folder and no row. A stamp with no ledger keeps
// the older behaviour: the stack's own copy is stored, the user's file left beside it.
function unrecordedFlatSeat(ctx: Ctx, name: string)
{
    return ctx.records.ledgerHeld && recordOf(ctx.records, 'agent', name) === null && projectFlatSeat(ctx, name);
}

// A picked seat whose folder in the agents home holds the project's own text (no record on either stamp line, text other than the
// stack's): kept, named once, never taken over by the library copy.
function projectOwnSeat(ctx: Ctx, name: string): boolean
{
    if (!projectSeat(ctx, `${name}.md`)) return false;
    ctx.log(ownSeatLine.copy(name));
    ctx.report.keep('agent', name);
    ctx.foreignSeats.add(name);
    return true;
}

// The prune of a seat this run did not pick: what the stamp records goes unless edited since; a copy nothing records goes only
// when it holds the stack's own text. Anything else in that place is the project's, kept and named.
function unpickedSeatKeep(ctx: Ctx, dir: string)
{
    return (file: string) =>
    {
        const name = file.replace(/\.md$/, '');
        const edited = keepEdited(ctx, 'agent', dir)(file);
        if (edited || recordOf(ctx.records, 'agent', name) !== null || isStackSeatText(ctx.source.dir, name, links.agentFile(dir, name))) return edited;
        return { say: ownSeatLine.copy(name) };
    };
}

// The copy route's twin: a picked seat whose file sits in `.claude/agents` with no record and text other than the render.
function projectSeat(ctx: Ctx, file: string): boolean
{
    return ownSeatFile({ records: ctx.records, agentsDir: ctx.agentsDir, sourceDir: ctx.source.dir, render: copyRender(ctx, 'agent') }, file);
}

// The project's own seat file: no record on either stamp line (on a stamp that holds a ledger, or one whose core carried the
// seats - then no stack copy of a seat was ever on disk) and text other than the stack's render.
function ownSeatFile({ records, agentsDir, sourceDir, render, coreSeats = false }: { records: Records, agentsDir: string, sourceDir: string, render?: ((text: string) => string) | null, coreSeats?: boolean }, file: string): boolean
{
    const name = file.replace(/\.md$/, '');
    if (!(records.ledgerHeld || coreSeats) || recordOf(records, 'agent', name) !== null) return false;
    const mine = readOrNull(links.agentFile(agentsDir, file));
    if (mine === null) return false;
    const stack = readOrNull(path.join(sourceDir, 'stack', 'agents', file));
    return stack !== null && mine !== (render ? render(stack) : stack);
}

// A retired name is pruned only where the stack's own record holds it - a skill's or seat's record on either stamp line
// (`recordOf`), the stamp's library hash for a rule, the ledger's row for a hook - and only while the copy still hashes to
// it: a bare name is as often the project's own, and an edit since is the user's. A skill or seat the stamp does not
// record still goes when only the stack uses its name.
// Returns false to prune, else the reason it stays.
function retiredKeep(ctx: Ctx, kind: 'skill' | 'agent' | 'rule' | 'hook', dir: string)
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(ctx.stampFile) || {};
    const libByKind: Record<string, Record<string, string | null> | undefined> = { skills: lib.skills, agents: lib.agents, rules: lib.rules };
    const picked = stampLayer.readPicked(ctx.stampFile) || { agents: [] };
    const names = stackNames(ctx.manifest);
    const bare = (n: string) => n.replace(/\.md$/, '');
    return (name: string) =>
    {
        if (kind === 'rule' && nativeRules.hasMarker(readText(path.join(dir, name)))) return false;   // the stack's own native file
        const held = kind === 'hook' ? ctx.ledger && ctx.ledger.files && ctx.ledger.files[`hooks/${name}`]
            : kind === 'skill' || kind === 'agent' ? recordOf(ctx.records, kind, bare(name)) : (libByKind[`${kind}s`] || {})[bare(name)];
        if (held) return library.hashItem(kind === 'agent' ? links.agentAt(dir, name) : path.join(dir, name)) === held ? false : 'edited since the stack wrote it, so it is yours - merge what you need, then remove it by hand';
        const claimed = kind === 'skill' ? skillClaim(ctx)(name)
            : kind === 'agent' ? picked.agents.some((e) => e.split('@')[0] === bare(name)) || stackOwnName(names, 'agents', bare(name))
                : renamedRuleClaim(ctx, dir, bare(name), lib.rules || {});
        return claimed ? false : 'the stamp does not record it, so it is yours - remove it by hand if it is the stack\'s';
    };
}

// M3: a skill folder already in `.claude/skills` the stack may treat as its own copy (`claims`) - the stamp
// records it (a library hash, or a pick), only the stack uses the name (manifest.mts stackOwnName), or its
// SKILL.md carries a heading the stack has shipped under that name (the frontmatter `name` and `description`, the
// current one or a past one from meta/skill-headings.json: a copy whose body, references or tool spellings moved on
// is still the stack's, and so is one copied before the stamp recorded skills; a project's own skill has words of its
// own). Any other folder under a catalog name is the project's (`foreign`): never overwritten, pruned, dropped or read
// back as a pick - named, and left out of the stamp. Read once per run, from the stamp as the run found it.
function skillTest({ skillsDir, stampFile, manifest, sourceDir }: { skillsDir: string, stampFile: string | null, manifest: Manifest, sourceDir: string }): SkillTest
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(stampFile) || {};
    const picked = stampLayer.readPicked(stampFile) || { skills: [] };
    const recorded = new Set([...Object.keys(lib.skills || {}), ...picked.skills.map((e) => e.split('@')[0] ?? '')]);
    const names = stackNames(manifest);
    const past = skillHeadings.pastHeadings(sourceDir);
    const heading = (file: string) =>
    {
        try { return skillHeadings.headingOf(fs.readFileSync(file, 'utf8')); } catch { return null; }
    };
    const stackText = (name: string) =>
    {
        const theirs = heading(path.join(skillsDir, name, 'SKILL.md'));
        if (!theirs) return false;
        return theirs === heading(path.join(sourceDir, 'stack', 'skills', name, 'SKILL.md'))
            || Boolean(past.get(name)?.has(skillHeadings.headingHash(theirs)));
    };
    const claims = (name: string) => recorded.has(name) || stackOwnName(names, 'skills', name) || stackText(name);
    const foreign = (name: string) => fs.existsSync(path.join(skillsDir, name)) && !claims(name);
    return { claims, foreign };
}
const skillTestOf = (ctx: Ctx) => (ctx.skillTest ||= skillTest({ skillsDir: ctx.skillsDir, stampFile: ctx.stampFile, manifest: ctx.manifest, sourceDir: ctx.source.dir }));
const skillClaim = (ctx: Ctx) => skillTestOf(ctx).claims;
const foreignSkill = (ctx: Ctx, name: string): boolean => skillTestOf(ctx).foreign(name);
const keptEditedLine = (kind: string, file: string): string => `  ${kind} kept: ${file} - edited in the project since the stack copied it, so it is yours - delete it to drop it`;
const ownSeatLine = {
    copy: (name: string): string => `  !! agent kept: ${name}.md - a project seat of that name the stamp does not record, so it is yours; the stack's ${name} is not installed here - rename or remove yours to take it`,
};
const foreignLine = (name: string): string => `  !! skill kept: ${name} - a project skill of that name the stamp does not record, so it is yours; the stack's ${name} is not installed here - rename or remove yours, then /alfred-code:configure adds it`;
// The rule twin of the skill claim: a same-named rule file the stamp holds no hash for is the stack's when only the stack
// uses the name (`alfred-` prefix) or it opens with a first line the stack has shipped under that name - the current one,
// or a past one from meta/rule-openings.json: a pre-stamp copy of markdown-docs or devops-conventions opens with one of
// seven or six older sentences, and the current-line test alone kept every such copy as 'yours' (audit 2026-10-20 C23).
const ruleOpening = (file: string): string | null =>
{
    try { return fs.readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').split(/\r?\n/).find((l) => l.trim()) || null; }
    catch { return null; }
};
// Where a rule is read and written: the store, unless only .claude/rules holds it as the user's own file the move left there.
// A marked file there is the stack's native copy, never the library one: the store copy is written from the source.
const ruleHome = (ctx: Pick<Ctx, 'claudeDir' | 'rulesDir'>, name: string): string =>
{
    const native = path.join(ctx.claudeDir, 'rules', `${name}.md`);
    const inStore = path.join(ctx.rulesDir, `${name}.md`);
    return fs.existsSync(inStore) || !fs.existsSync(native) || nativeRules.hasMarker(readText(native)) ? inStore : native;
};
// Only a copy made before any stamp recorded rules can be claimed without a record: a legacy install with no stamp, or a stamp
// with no `library-rules:` line at all (an empty line is a record - no rule was picked then). Under a stamp that records rules, or
// on a fresh install, an unmarked file the stamp does not list is the user's - whatever its name or its first line.
const noRuleRecord = (ctx: Pick<Ctx, 'legacyUnstamped' | 'stampFile'>): boolean => Boolean(ctx.legacyUnstamped)
    || (ctx.stampFile ? !/^library-rules:/m.test(readText(ctx.stampFile) || '') : false);
const ruleClaim = (ctx: Pick<Ctx, 'manifest' | 'source' | 'claudeDir' | 'rulesDir' | 'legacyUnstamped' | 'stampFile'> & { ruleOpenings?: ReturnType<typeof ruleOpenings.pastOpenings> | undefined }) => (name: string): boolean =>
{
    if (nativeRules.hasMarker(readText(path.join(ctx.claudeDir, 'rules', `${name}.md`)))) return true;
    if (!noRuleRecord(ctx)) return false;
    if (stackOwnName(stackNames(ctx.manifest), 'rules', name)) return true;
    const past = (ctx.ruleOpenings ||= ruleOpenings.pastOpenings(ctx.source.dir));
    return ruleOpenings.stackOpening(name, readText(ruleHome(ctx, name)),
        readText(path.join(ctx.source.dir, 'stack', 'rules', `${name}.md`)), past);
};
// A RENAMED rule's old copy the stamp holds no hash for. Under a stamp that records no rule (a 0.2.x or 1.x stamp predates
// library-rules, or a garbled line) it is the stack's when it is byte for byte a text the stack shipped under the old name, or opens with its successor's
// first line: the baseline-* copies each open with their alfred-* heading. Under one that records rules it is the stack's only when the stamp records its
// SUCCESSOR and the copy is, byte for byte, a text the stack shipped under the old name (retired-rules.js): a 2.2.0 or
// 2.2.1 run kept all seven unjudged and recorded the alfred-* names (audit 2026-10-10 C10, 34,059 chars on every
// message), while a copy an earlier run kept as edited differs from every shipped text and stays. A retired name with no
// successor stays the user's - nothing shipped is left to compare it with.
function renamedRuleClaim(ctx: Ctx, dir: string, name: string, recorded: Record<string, string>): boolean
{
    const renamed = (ctx.manifest.renamed || {}).rules || {};
    const next = renamed[name];
    if (!next) return false;
    const file = path.join(dir, `${name}.md`);
    // A successor renamed since is still this copy's: `baseline-git` maps to `alfred-preferences` now, and a stamp from
    // before 2026-10-21 records `alfred-git`, whose own copy opens with the git heading the preferences rule lacks.
    const heirs = [next, ...Object.keys(renamed).filter((old) => renamed[old] === next && old !== name)];
    // A successor retired since leaves no heir a stamp will record again (`baseline-memory` -> the retired `alfred-memory`,
    // 2026-10-24): the shipped text alone decides.
    const retired = new Set(((ctx.manifest.retired || {}).rules || []).map((f) => f.replace(/\.md$/, '')));
    if (heirs.every((heir) => retired.has(heir))) return shippedText(name, readText(file));
    if (Object.keys(recorded).length) return heirs.some((heir) => Object.hasOwn(recorded, heir)) && shippedText(name, readText(file));
    if (shippedText(name, readText(file))) return true;
    const ours = ruleOpening(path.join(ctx.source.dir, 'stack', 'rules', `${next}.md`));
    return Boolean(ours) && ruleOpening(file) === ours;
}
function readText(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}

// The carry invariant, plugin route: a skill or seat the stamp (either line) records, still on disk at another hash and
// not in what this run copied, keeps its recorded hash in the library lines - a kept core seat, a kept unpicked item, a
// retired keep or a copy a switch moved - so no later run, on either route, finds an edited copy without its record.
function carryRecords(ctx: Ctx): void
{
    if (!ctx.records) return;
    ctx.library = ctx.library || { skills: {}, agents: {}, rules: {} };
    const carried: ['skill' | 'agent', string, (n: string) => string][] = [['skill', ctx.skillsDir, (n: string) => n], ['agent', ctx.agentsDir, (n: string) => path.relative(ctx.agentsDir, links.agentAt(ctx.agentsDir, n))]];
    for (const [kind, dir, fileOf] of carried)
    {
        const held = ctx.library[`${kind}s`];
        for (const name of Object.keys(ctx.records[`${kind}s`]))
            if (!Object.hasOwn(held, name) && editedSince(ctx.records, kind, name, path.join(dir, fileOf(name)))) held[name] = recordOf(ctx.records, kind, name) ?? null;
    }
}

// `flatOwnSeats`: a seat picked over the user's own flat file, which is the seat's definition - it is no pick (absence is off).
function withoutForeign(picked: PickLists, foreign: Set<string> | undefined, flatOwnSeats: Set<string> | undefined)
{
    const own = (entry: unknown) => String(entry).split('@')[0] ?? '';
    return {
        ...picked,
        skills: foreign && foreign.size ? (picked.skills || []).filter((e) => !foreign.has(own(e))) : picked.skills,
        agents: flatOwnSeats && flatOwnSeats.size ? (picked.agents || []).filter((e) => !flatOwnSeats.has(own(e))) : picked.agents,
    };
}

function installSkillsAndAgents(ctx: Ctx): void
{
    // What the stack recorded for each copy, read before this run rewrites any: the overwrite lines and the carry rule ask it.
    ctx.records ||= recordView(ctx.stampFile, ctx.ledger);
    const closure = plugins.resolveStackPlugins({
        routes: ctx.routes,
        selection: undefined,
        runSelection: () => runSelectionPlugins(ctx),
        log: ctx.log,
    });
    ctx.routes = closure.routes as Routes;   // the callee returns the routes it was given, or a copy of them
    ctx.stackEntries = closure.entries;
    // Workspace stage 3: a root holds its members' own picks, read and copied under its workspace lock.
    const lock = ctx.workspace && ctx.workspace.on && !ctx.workspace.parent ? workspace.locate(ctx.projectRoot).lock : null;
    let locked = false;
    try { if (lock) { fs.mkdirSync(path.dirname(lock), { recursive: true }); locked = takeLock(lock, { now: Date.now, sleep: sleepMs, retryMs: 500, staleMs: 30000 }); } }
    catch { locked = false; }
    try { ctx.held = membersHeld(ctx, lock ? locked : ctx.workspace && !ctx.workspace.on ? 'off' : null); copyKinds(ctx, closure); }
    finally { if (locked && lock) try { fs.unlinkSync(lock); } catch { /* already gone */ } }
}

// A joined child's names of a linked kind that are not copied here: each its parent holds (linked from the chain), and each
// own pick its top's store took (addToStore). A locked or not-linkable top leaves the pick to today's copy.
function childAway(ctx: Ctx, kind: string, names: string[], copyOne: (name: string, dir: string) => unknown): Set<string>
{
    const c = ctx.child;
    if (!c || !c.linked[kind]) return new Set();
    const route = ctx.routes.skills ? 'plugin' : 'copy';
    // A rule is sent from above only out of a member's store; one its root still holds natively stays the child's (4c review I2).
    const above = (n: string) => kind !== 'rules' || !c.holders.length || c.holders.some((r) => fs.existsSync(path.join(r, '.alfred', 'stack', 'rules', `${n}.md`)));
    return new Set(names.filter((n) => (c.parentLines.includes(`${kind.slice(0, -1)} ${n}`) ? above(n)
        : c.top && ['added', 'present'].includes(workspace.addToStore({ root: c.top, kind, name: n, copy: (dir) => copyOne(n, dir), route,
            from: ctx.projectRoot, log: ctx.log })))));
}

// The skills and seats in `.claude` that nothing of the stack accounts for - no link record, no stamp record, no copy or pick of this
// run: the user's own, left alone and named in the report as kept.
function nameUsersItems(ctx: Ctx, linkRecord: ReturnType<typeof links.syncLinks>): void
{
    const bare = (f: string) => f.replace(/\.md$/, '');
    const kindLabels: [Kind, string][] = [['skills', 'skill'], ['agents', 'agent']];
    for (const [kind, label] of kindLabels)
    {
        const stacks = new Set([
            ...linkRecord.filter((e) => e.path.startsWith(`${kind}/`)).map((e) => bare(e.path.slice(kind.length + 1))),
            ...Object.keys((ctx.records || {})[kind] || {}), ...Object.keys((ctx.library || {})[kind] || {}),
            ...ctx.lists[kind].map((e: string) => bare(e.split('|').pop() ?? '')), ...(ctx.held ? ctx.held[kind] : []),
        ]);
        let entries: string[] = [];
        try { entries = fs.readdirSync(path.join(ctx.claudeDir, kind)); } catch { continue; }
        for (const entry of entries.filter((e) => !e.startsWith('.') && !stacks.has(bare(e)))) ctx.report.keep(label, entry);
    }
}

// The child's own copies of what went away: an unchanged one goes, one edited since its record stays as the child's own.
function pruneAway(ctx: Ctx, away: Record<string, Set<string>>): void
{
    const lib: Partial<LibRead> = stampLayer.readLibrary(ctx.stampFile) || {};
    const rows = (ctx.ledger && ctx.ledger.files) || {};
    const kinds: ['skills' | 'agents' | 'rules', string, (n: string) => string][] = [['skills', ctx.skillsDir, (n: string) => n], ['agents', ctx.agentsDir, (n: string) => `${n}.md`], ['rules', ctx.rulesDir, (n: string) => `${n}.md`]];
    const EDITED_HERE = 'edited here since the stack copied it, so it stays this project\'s own';
    for (const [kind, dir, file] of kinds)
    {
        const going = away[kind];
        if (!going) continue;
        pruneCopies(ctx, dir, [...going].map(file), kind.slice(0, -1), 'linked from above', { keep: (f) =>
        {
            const name = f.replace(/\.md$/, '');
            if (kind !== 'rules')
            {
                const category = kind === 'skills' ? 'skill' : 'agent';
                return recordOf(ctx.records, category, name) === null || (editedSince(ctx.records, category, name, kind === 'agents' ? links.agentAt(dir, f) : path.join(dir, f)) && EDITED_HERE);
            }
            const was = (lib.rules || {})[name] || rows[`${kind}/${f}`];
            return !was || (library.hashItem(path.join(dir, f)) !== was && EDITED_HERE);
        } });
    }
}

// The items the joined members below picked themselves that this root's own selection does not name (`locked` null: no
// root here). A kind git sees holds none (ruling 8).
function membersHeld(ctx: Ctx, locked: boolean | 'off' | null): Held
{
    const held: Held = { skills: [], agents: [], rules: [], lines: [], keepOnly: [], keptRules: [], rewrite: [], was: null };
    if (locked === null) return held;
    const priorOnly = (ctx.stampFile && stampLayer.readKeptOnly(ctx.stampFile)) || [];
    let lines = (ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || [];
    // What the last run held and recorded, read here under the lock: a rule store copy is pruned from this view and no later one.
    if (locked === true) held.was = { lines: [...lines], rules: { ...((stampLayer.readLibrary(ctx.stampFile) || {}).rules || {}) } };
    if (locked === false) ctx.log('  !! workspace: the store is locked - member picks are read at the next run');
    else if (locked === true)
    {
        const got = workspace.memberPicks(ctx.projectRoot, { seatsRoute: ctx.routes.skills ? 'library' : 'copy' });
        for (const n of got.notes) ctx.log(`  ${n}`);
        lines = got.lines;
    }
    // What a root keeps for a set-aside child is read from the records whether the store lock is taken or not (a record read
    // needs no lock). A workspace switched off ('off') reads nothing: the last run's keep stays as it was.
    const settled = childKeep.settleLines({ locked, lines, priorOnly, readArgs: { projectRoot: ctx.projectRoot, dataRoot: ctx.dataInfo.root, env: ctx.env, log: (l) => ctx.log(`  ${l}`),
        ownLines: workspace.listLines(ctx.lists), priorOwn: ctx.installedBefore, renamed: ctx.manifest.renamed as unknown as SettleReadArgs['renamed'], retired: ctx.manifest.retired } });
    for (const n of settled.notes) ctx.log(`  ${n}`);
    held.rewrite = settled.rewrite;
    const { keptStore, memberOwn } = settled;
    lines = [...new Set([...settled.lines, ...keptStore])];
    const bare = (f: string) => f.replace(/\.md$/, '');
    const own = new Set([...ctx.lists.skills.map((e) => `skill ${e.split('|').pop()}`), ...ctx.lists.agents.map((a) => `agent ${bare(a)}`),
        ...ctx.lists.rules.map((r) => `rule ${bare(r)}`)]);
    const { catalogs, agents, rules } = ctx.manifest;
    const shipped: Record<string, string[]> = { skill: catalogs.skills.map((e) => e.split('|').pop() ?? ''), agent: agents.map(bare), rule: rules.map(bare) };
    const heldByKind: Record<string, string[] | undefined> = { skills: held.skills, agents: held.agents, rules: held.rules };
    for (const l of lines.filter((x) => !own.has(x)))
    {
        const [cat = '', name = ''] = l.split(' ');
        // An unknown category still throws here, as the untyped lookups did.
        if (!(shipped[cat] as string[]).includes(name)) continue;
        if (cat === 'rule' || (ctx.homes[`${cat}s`] as Home).store) (heldByKind[`${cat}s`] as string[]).push(name);
        else { ctx.log(`  member pick ${cat}s/${name} not held: .claude/${cat}s is not ignored here`); continue; }
        held.lines.push(l);
    }
    held.keepOnly = childKeep.keepOnlyLines(held.lines, keptStore, memberOwn);
    held.keptRules = childKeep.keptStoreRuleNames(keptStore);
    if (held.lines.length) ctx.log(`  kept for members below: ${held.lines.map((l) => l.split(' ')[1]).join(', ')}`);
    return held;
}

function copyKinds(ctx: Ctx, closure: ReturnType<typeof plugins.resolveStackPlugins>): void
{
    // On the plugin route every skill and every seat travels by copy into the store, linked from `.claude` (the core
    // carries neither). What a release retired goes on either route.
    const agentsDir = ctx.agentsDir;
    closure.extraSkills = [...new Set([...(closure.extraSkills || []), ...ctx.held.skills])];
    closure.extraAgents = [...new Set([...(closure.extraAgents || []), ...ctx.held.agents])];
    const plugin = ctx.routes.skills;
    const skillAt = (n: string, dir: string) => (plugin ? copyLibraryOf({ sourceDir: ctx.source.dir, skillsDir: dir, agentsDir: dir, skills: [n], agents: [], stamped: null, claims: () => true, log: () => {}, note: ctx.note })
        : copy.syncTree({ src: path.join(ctx.source.dir, 'stack', 'skills', n), dest: path.join(dir, n), render: copyRender(ctx, 'skill') }));
    const agentAt = (n: string, dir: string) => (plugin ? copyLibraryOf({ sourceDir: ctx.source.dir, skillsDir: dir, agentsDir: dir, skills: [], agents: [n], stamped: null, claims: () => true, log: () => {}, note: ctx.note })
        : copy.installFromSource({ sourceDir: ctx.source.dir, subdir: path.join('stack', 'agents'), label: 'agent', destDir: dir, files: [`${n}.md`], folder: true, render: copyRender(ctx, 'agent'), log: () => {}, note: ctx.note }));
    const away = { skills: childAway(ctx, 'skills', plugin ? closure.extraSkills : ctx.lists.skills.map((e) => e.split('|').pop() ?? ''), skillAt), agents: childAway(ctx, 'agents', plugin ? closure.extraAgents : ctx.lists.agents.map((a) => a.replace(/\.md$/, '')), agentAt) };
    const skillNames = [...new Set([...ctx.lists.skills.map((e) => e.split('|').pop() ?? ''), ...ctx.held.skills])].filter((n) => !away.skills.has(n));
    pruneCopies(ctx, ctx.skillsDir, ctx.manifest.retired.skills, 'skill', 'retired upstream', { keepTracked: true, keep: retiredKeep(ctx, 'skill', ctx.skillsDir) });
    pruneCopies(ctx, agentsDir, ctx.manifest.retired.agents, 'agent', 'retired upstream', { keepTracked: true, keep: retiredKeep(ctx, 'agent', agentsDir) });
    if (ctx.routes.skills)
    {
        // Every skill and every seat is a library copy on this route: a library item this run did not pick is
        // switched off, and its absence is how. A seat file the project wrote under a stack seat's name, one no stamp
        // line records, is the project's own and stays - named once (`keepEdited`, `ownSeatKeep`).
        // The record of a copy is read from either stamp line, so a copy a copy-route run recorded counts as recorded here too.
        const stamped = { ...stampLayer.readLibrary(ctx.stampFile), skills: ctx.records.skills, agents: ctx.records.agents } as unknown as CopyOptions['stamped'];
        const unpicked = (names: string[], picked: string[]) => names.filter((n: string) => !picked.includes(n));
        const skills = unpicked(ctx.manifest.skills.map((e) => e.split('|').pop() ?? ''), closure.extraSkills);
        const agents = unpicked(ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), closure.extraAgents);
        const keepSkill = (n: string) => foreignSkill(ctx, n) || keepEdited(ctx, 'skill', ctx.skillsDir)(n);
        pruneCopies(ctx, ctx.skillsDir, skills, 'skill', 'library item not picked', { keep: keepSkill });
        pruneCopies(ctx, agentsDir, agents.map((n: string) => `${n}.md`), 'agent', 'library item not picked', { keep: unpickedSeatKeep(ctx, agentsDir) });
        ctx.library = copyLibraryOf({
            sourceDir: ctx.source.dir, skillsDir: ctx.skillsDir, agentsDir,
            skills: closure.extraSkills.filter((n) => !away.skills.has(n)), agents: closure.extraAgents.filter((n) => !away.agents.has(n) && !skipsOwnFlatSeat(ctx, n) && !projectOwnSeat(ctx, n)),
            stamped, claims: (kind, name) => kind !== 'skills' || skillClaim(ctx)(name), log: ctx.log, note: ctx.note, report: ctx.report,
        });
        for (const n of ctx.library.foreign) ctx.foreignSkills.add(n);
        pruneAway(ctx, away);
        return;
    }
    pruneAway(ctx, away);

    // C17: each copy is written as the text it holds on this route (copyRender) and only when that
    // differs, so a re-run over unchanged skills and seats rewrites nothing.
    fs.mkdirSync(ctx.skillsDir, { recursive: true });
    const copiedSkills: string[] = [];
    for (const name of skillNames)
    {
        const src = path.join(ctx.source.dir, 'stack', 'skills', name);
        if (!fs.existsSync(src)) { ctx.note(`skill '${name}' not found in the stack source`); continue; }
        if (foreignSkill(ctx, name)) { ctx.log(foreignLine(name)); ctx.report.keep('skill', name); ctx.foreignSkills.add(name); continue; }
        copiedSkills.push(name);
        logOverwrite(ctx, 'skill', name, path.join(ctx.skillsDir, name));
        const existed = Boolean(fs.lstatSync(path.join(ctx.skillsDir, name), { throwIfNoEntry: false }));
        if (copy.syncTree({ src, dest: path.join(ctx.skillsDir, name), render: copyRender(ctx, 'skill') }))
        {
            (existed ? ctx.report.update : ctx.report.add)('skill', name);
            ctx.log(`skill [${ctx.args.scope}]: ${name}`);
        }
        else ctx.log(`  skill current: ${name}`);
    }

    const pickedSeats = [...new Set([...ctx.lists.agents, ...ctx.held.agents.map((n) => `${n}.md`)])].filter((f) => !away.agents.has(f.replace(/\.md$/, '')));
    // A seat file the project wrote under a core seat's name is its own: kept, named, and never recorded.
    const seatFiles = pickedSeats.filter((f) =>
    {
        const name = f.replace(/\.md$/, '');
        // a flat file of an older install beside no folder is one the project edited (the stack's own moved, migrateFlatAgents): kept, and no folder is written beside it
        if (flatSeatKept(ctx, name)) return false;
        if (unrecordedFlatSeat(ctx, name)) { (ctx.flatOwnSeats ||= new Set()).add(name); return false; }
        if (!projectSeat(ctx, f)) return true;
        ctx.log(ownSeatLine.copy(name));
        ctx.report.keep('agent', name);
        ctx.foreignSeats.add(name);
        return false;
    });
    const hadSeat = new Set(seatFiles.filter((f) => fs.lstatSync(links.agentAt(agentsDir, f), { throwIfNoEntry: false })));
    for (const f of seatFiles.filter((name) => fs.existsSync(path.join(ctx.source.dir, 'stack', 'agents', name)))) logOverwrite(ctx, 'agent', f.replace(/\.md$/, ''), links.agentAt(agentsDir, f));
    const seatRun = copy.installFromSource({
        sourceDir: ctx.source.dir, subdir: path.join('stack', 'agents'), label: 'agent',
        destDir: agentsDir, files: seatFiles, folder: true, render: copyRender(ctx, 'agent'), log: ctx.log, note: ctx.note,
    });
    for (const f of seatRun.copied) (hadSeat.has(f) ? ctx.report.update : ctx.report.add)('agent', f);
    // The ledger rows this run wrote itself: managedFiles carries the recorded hash of any other copy the project edited.
    ctx.rewrittenRows = new Set([...copiedSkills.map((n) => `skills/${n}`), ...seatFiles.filter((f) => !seatRun.missing.includes(f)).map((f) => `agents/${f}`)]);
    // A member-only item the last run held and no member picks now goes, unless edited since its ledger row.
    const was = (ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || [];
    const memberKinds: ['skill' | 'agent', string, (n: string) => string][] = [['skill', ctx.skillsDir, (n: string) => n], ['agent', agentsDir, (n: string) => `${n}.md`]];
    for (const [cat, dir, file] of memberKinds)
    {
        const gone = was.filter((l) => l.startsWith(`${cat} `) && !ctx.held.lines.includes(l)).map((l) => file(l.slice(cat.length + 1)))
            .filter((f) => !(cat === 'skill' ? skillNames : ctx.lists.agents).includes(f));
        pruneCopies(ctx, dir, gone, cat, 'no member below picks it now', { keep: (f) => (editedSince(ctx.records, cat, f.replace(/\.md$/, ''), cat === 'agent' ? links.agentAt(dir, f) : path.join(dir, f)) ? 'edited since the stack wrote it, so it is yours' : false) });
    }
}

// The copy route refreshes a picked copy whatever the project did to it; a copy the record says was edited is named first.
function logOverwrite(ctx: Ctx, kind: 'skill' | 'agent', name: string, file: string): void
{
    if (editedSince(ctx.records, kind, name, file)) ctx.log(`  overwriting a hand-edited copy: ${kind} ${name}`);
}

// C17 / B seam: what a copy-route copy holds - the shipped text, with a seat's `alfred-code:<skill>` preloads bare on the
// FULL copy route, since no core plugin serves that spelling there (null on every plugin route), and a skill's SKILL.md
// approval stamp path written back as `${CLAUDE_PROJECT_DIR}` on every route (library.renderSkillFile).
function copyRender(ctx: Pick<Ctx, 'routes'>, kind: 'skill'): (text: string, rel?: string | undefined) => string;
function copyRender(ctx: Pick<Ctx, 'routes'>, kind: string): ((text: string) => string) | null;
function copyRender(ctx: Pick<Ctx, 'routes'>, kind: string): ((text: string, rel?: string | undefined) => string) | ((text: string) => string) | null
{
    if (kind === 'skill') return (text: string, rel?: string | undefined) => library.renderSkillFile(rel ?? '', text);
    if (kind !== 'agent' || mcp.corePluginOn(ctx.routes)) return null;
    return (text: string) => copy.respellPreloads(text, CORE);
}

function installPlugins(ctx: Ctx): void
{
    if (!ctx.hasClaude) { if (!ctx.claudeBroken) ctx.note('the claude CLI is not on PATH - the plugin layer was skipped'); return; }
    // One row per name@marketplace: the set mixes official picks with stack entries, and the official
    // catalog ships names the stack uses too.
    const readRaw = () => ctx.rt.capture('claude', ['plugin', 'list', '--json'], { cwd: ctx.projectRoot, env: ctx.cliEnv });
    const readListing = () => plugins.parsePluginList(readRaw(), ctx.projectRoot, { byMarketplace: true });
    ctx.readPlugins = readListing;   // secretsRecord's read-back after the install branch, which reads none (M9)
    const raw = readRaw();
    const listing = plugins.parsePluginList(raw, ctx.projectRoot, { byMarketplace: true });
    const rows = plugins.parsePluginList(raw, ctx.projectRoot, { everyScope: true });
    const blind = !listingRead(raw);
    // The full copy route copies the core's hooks and seats into the project, so the core's own row goes off (R107) -
    // which rows are on is the settings file's word at each scope before the listing's (S22, S28). M4 (R132): a listing
    // that could not be read is no list of rows - one loud line names what could not be switched off.
    const isOn = engineOn(ctx);
    const copyRoute = !plugins.corePluginOn(ctx.routes);
    const stand = { rows, market: ctx.market, scope: ctx.cliScope, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    if (blind && copyRoute) ctx.note(blindStandDown(ctx));
    const standDown = () => { if (copyRoute && !blind) ctx.standDown.now = plugins.copyRouteStandDown(stand); };
    let set = plugins.pluginSet({
        routes: ctx.routes, thirdParty: ctx.lists.plugins,
        stackEntries: ctx.stackEntries || [], coreDeps: CORE_DEP_PLUGINS, market: ctx.market,
    });
    const marketplaces = plugins.extraMarketplaces(ctx.manifest.rows.plugins, set);
    // 2.2.0: each optional item at the scope the user chose for it (`--scope-of`); a required one follows the run.
    const scopes = ctx.args.scopeOf || {};
    // C12: an install moved off local scope takes its plugin rows along - installed at the new scope, the
    // local row uninstalled. What moved is installed this run (`fresh`); the listing reads each at its
    // new scope from here on.
    // The callee reads no `isOn`; the run's own object keeps passing it.
    const moveLocal = { plugins: set, rows, scope: ctx.cliScope, scopes, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    const relocated = ctx.leavingLocal && !blind
        ? plugins.moveLocalRows(moveLocal)
        : { moved: [], dropped: [] };
    for (const row of listing)
        if ([...relocated.moved, ...relocated.dropped].includes(`${row.name}@${row.marketplace}`)) row.scope = ctx.cliScope;
    // ... and the local rows that went are no scope the update pass refreshes.
    for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i]?.scope === 'local' && relocated.dropped.includes(`${rows[i]?.name}@${rows[i]?.marketplace}`)) rows.splice(i, 1);
    // An optional item the user gave another scope than the one it is installed at moves there first, so the passes
    // below find it where it now lives. A listing that could not be read moves nothing.
    const moveScopedOptions = { plugins: set, rows, scope: ctx.cliScope, scopes, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note };
    const rescoped = !blind
        ? plugins.moveScoped(moveScopedOptions)
        : [];
    for (const row of listing)
    {
        const hit = rescoped.find((m) => m.spec === `${row.name}@${row.marketplace}`);
        if (hit) row.scope = hit.scope;
    }
    // A-I4: said once, after the plugin pass on either action. Marked `!!`, like every line a user acts on.
    const hudLine = () =>
    {
        if (plugins.hudStatusLineMissing({ plugins: set, listing, settingsFiles: [path.join(ctx.configDir, 'settings.json'), ...['settings.json', 'settings.local.json'].map((f) => path.join(ctx.projectRoot, '.claude', f))] }))
            ctx.log('  !! claude-hud has no status line yet - run /alfred-code:init to set it up');
    };
    // The plugins a release cut (meta/retired-plugins.json) go the same way, each by its full spec and
    // with its add-back line - 2.0.0's five MCP entries and 2.10.1's server plugins among them.
    const retiredRows = readRetiredPlugins(ctx.source.dir);
    // A retired third-party pick goes on the first update past its retirement only (plugins.retirementDue):
    // after it, a row under that spec is the user's own, put back with the add-back line.
    const lastVersion = stampLayer.readVersion(ctx.stampFile);
    const retired = [...new Set([...ctx.manifest.retired.plugins, ...retiredRows.map((r) => r.name)])]
        .filter((name): name is string => typeof name === 'string')
        .filter((name) => plugins.retirementDue({ name, rows: retiredRows, lastVersion, compare: compareVersions }));
    const fresh = [...relocated.moved, ...rescoped.map((m) => m.spec)];
    // The switch back (R116, M9): what the full copy route switched off comes back on - the record only.
    const back = copyRoute ? { restored: [], owed: null }
        : plugins.restoreStoodDown({ record: ctx.standDown.prior, plugins: set, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note });
    ctx.standDown.owed = back.owed;
    // A stack row already at this snapshot's release is not updated again (plugins.atRelease): the source step
    // updated every stack entry before the snapshot was read (audit 2026-10-11, session 5e550052).
    const release = { market: ctx.market, version: releaseVersion(ctx.source.dir) };
    if (ctx.args.action === 'update')
    {
        plugins.prunedRetired({ rows, retired, retiredRows, market: ctx.market, scope: ctx.cliScope, cli: ctx.cli, backTo: (name, at, line) => retiredBack(ctx, name, at, line), log: ctx.log, note: ctx.note });
        plugins.dropStaleRetired({ rows, blind, retiredRows, market: ctx.market, claudeDir: ctx.claudeDir, log: ctx.log, note: ctx.note });
        standDown();
        plugins.updatePlugins({
            plugins: set, scope: ctx.cliScope, scopes, marketplaces, before: listing, rows, fresh, restored: back.restored, refreshed: ctx.refreshed, release, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note,
            after: () => (ctx.pluginsAfter = readListing()),
        });
        hudLine();
        // PL-04 of the 2026-11-03 plugins audit: a plugin the pass left under its safe floor (the manifest row's `floor` -
        // an offline refresh, a managed row) is said, `!!`, with its advisories and the update that moves it.
        for (const line of plugins.floorLines({ rows: ctx.pluginsAfter || [], floors: plugins.pluginFloors(ctx.source.dir) }))
            ctx.log(`  ${line}`);
        for (const row of ctx.dropEntries || [])
        {
            const spec = `${row.name}@${row.marketplace}`;
            // A drop switches the entry off where this run reaches it: at its own scope when that is the run's, and
            // over a BROADER row (user under a project run, project or user under a local one) as an override at the
            // run's scope - this project alone, every other project keeping it (plugins.overrideScope). A narrower
            // row outranks anything this run writes, and a managed one is the admin's: said, not done.
            const at = row.scope ? plugins.overrideScope(row.scope, ctx.cliScope) : ctx.cliScope;
            if (!at)
            {
                ctx.log(plugins.isManaged(row.scope) ? `  ${plugins.leftAt(spec, row.scope)} - not switched off`
                    : `  ${spec} is enabled at ${row.scope} scope, narrower than this run's ${ctx.cliScope} - it outranks anything written here; if nothing else needs it: claude plugin disable ${spec} --scope ${row.scope}`);
                continue;
            }
            if (isOn(spec, at) === false) continue;
            const here = at !== row.scope ? ` - this ${at === 'local' ? 'checkout' : 'project'} only, the ${row.scope}-scope install stays on ${row.scope === 'user' ? 'for every other project' : 'for everyone else'}` : '';
            if (ctx.cli(['plugin', 'disable', spec, '--scope', at], { quiet: true, expect: 'reported' })) ctx.log(`plugin disabled [${at}]: ${spec} (nothing kept needs it after --drop${here})`);
            else ctx.note(`plugin disable failed: ${spec} - disable it by hand: claude plugin disable ${spec} --scope ${at}`);
        }
        return;
    }
    standDown();
    plugins.installPlugins({
        plugins: set, scope: ctx.cliScope, scopes, marketplaces, before: listing, rows, fresh, refreshed: ctx.refreshed, release, isOn, cli: ctx.cli, log: ctx.log, note: ctx.note,
    });
    hudLine();
}

// --forge-cli (init's forge ask, answered 'Install'): the CLI the origin's forge needs (forge-session.js cliPlan). Homebrew
// installs it on macOS - az then gains its devops extension, which its repos and pipelines groups live in; anywhere else,
// or with no Homebrew, the run names what to install by hand. Without the flag nothing is installed.
export function forgeCliStep(ctx: ForgeCtx): void
{
    if (!ctx.args.forgeCli) return;
    let plan;
    try
    {
        // Loaded here, on the flag alone: importing forge-session-command.mts loads the forge engine.
        const fsn = (require('../../stack/hooks/forge-session-command.mts') as typeof import('../../stack/hooks/forge-session-command.mts'));
        plan = fsn.cliPlan(fsn.profile(ctx.projectRoot, { ...ctx.env, CLAUDE_PROJECT_DIR: ctx.projectRoot }), { platform: ctx.rt.platform || process.platform, hasBrew: Boolean(ctx.rt.which('brew', { env: ctx.env })), env: ctx.env });
    }
    catch (err) { ctx.note(`forge CLI: the forge could not be read (${(err as Error).message}) - nothing installed`); return; }
    if (plan.action === 'none') return ctx.log('  forge CLI: none known for this forge - nothing installed');
    if (plan.action === 'present') return ctx.log(`  forge CLI: ${plan.cli} already on PATH`);
    if (plan.action === 'manual') return ctx.note(`forge CLI: ${plan.how}`);
    try
    {
        ctx.rt.execCommand('brew', ['install', plan.formula as string], { cwd: ctx.projectRoot, env: ctx.env, stdio: 'ignore' });
        if (plan.after) ctx.rt.execCommand(plan.after[0] as string, plan.after.slice(1), { cwd: ctx.projectRoot, env: ctx.env, stdio: 'ignore' });
        ctx.log(`  forge CLI: ${plan.cli} installed (brew install ${plan.formula}${plan.after ? `, then ${plan.after.join(' ')}` : ''})`);
    }
    catch (err) { ctx.note(`forge CLI: brew install ${plan.formula} failed (${String((err as Error).message).split('\n')[0]}) - ${plan.how}`); }
}

// M4 (R132): the one line for a listing the run could not read on the full copy route - the core row that would have been
// switched off, with its command, so its hooks never run beside the copies unsaid.
function blindStandDown(ctx: Ctx): string
{
    const at = plugins.standDownScope(ctx.cliScope);
    return `the plugin listing could not be read, so the core was not switched off before the copies land - if it is still enabled its hooks run beside them; check /plugin, or: claude plugin disable ${BRAND.core}@${ctx.market} --scope ${at}`;
}

// M9 (R132): the stamp's `stood-down` record after this run. On the full copy route: the earlier record,
// less an entry the settings file there names on again (the user turned it back on), plus what this run
// switched off. On a plugin route: what the switch back still owes - or the whole record when it never
// ran (no claude CLI).
function stoodDownRecord(ctx: Ctx): StoodDownRow[]
{
    const { prior, now, owed } = ctx.standDown;
    if (plugins.corePluginOn(ctx.routes)) return owed || prior;
    const isOn = engineOn(ctx);
    const kept = prior.filter((e) => isOn(e.spec, e.scope) !== true);
    const key = (e: StoodDownRow) => `${e.scope}:${e.spec}`;
    return [...kept, ...now.filter((e) => !kept.some((k) => key(k) === key(e)))];
}

// The settings file's word on a plugin at one scope - true, false, or undefined when it says nothing.
// It is the file the CLI writes an enable or disable to, and the listing's own flag can be stale (S22).
const engineOn = ({ configDir, claudeDir }: Pick<Ctx, 'configDir' | 'claudeDir'>) => (spec: string, scope: string | undefined): boolean | undefined =>
{
    const file = scope === 'user' ? path.join(configDir, 'settings.json')
        : path.join(claudeDir, scope === 'local' ? 'settings.local.json' : 'settings.json');
    // A file holding the JSON `null` parses, and readJson hands it back: it names no plugin.
    const on = ((readJson(file) || {}).enabledPlugins || {})[spec];
    return typeof on === 'boolean' ? on : undefined;
};

// `claude plugin list --json` answered with a listing - an array, or `{installed: [...]}` - rather than
// nothing or garbage, which parsePluginList reads as an empty listing either way.
function listingRead(raw: string): boolean
{
    try { const data = JSON.parse(raw); return Array.isArray(data) || Boolean(data && Array.isArray(data.installed)); }
    catch { return false; }
}

// `claude mcp remove` of a server the scope does not hold exits 1 with this line - nothing to remove
// is nothing to report (measured on 2.1.282: '... in .mcp.json', '... in local scope', '... in user scope').
const MCP_ABSENT = /No MCP server named/;

// The registrations one scope holds, read once per run (mcp.registrationsAt).
function registrationsAt(ctx: Ctx, scope: string)
{
    ctx.mcpRegs[scope] ||= mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
    return ctx.mcpRegs[scope];
}

// Whether `entry` registered under `name` launches the package a retired stack server ran or calls its url (mcp.identityOf,
// against meta/retired-plugins.json's `registration` rows) - read without a word; registrationOf below names a mismatch.
function stackIdentitiesOf(ctx: Ctx)
{
    ctx.mcpIdentities ||= mcp.stackIdentities({ retiredRows: readRetiredPlugins(ctx.source.dir), renamed: ctx.manifest.renamed.mcps });
    return ctx.mcpIdentities;
}
// Whether `entry` under `name` is the stack's own shape: the release template's exact words for a name the record holds a
// template for (mcp.exactStack, an old name read as its successor's), else - the five 2.0.0 cut, whose registration rows are
// the only shape the stack wrote them in - the package it launches or the url it calls. The package alone is never proof for
// a templated server: the add-back line launches the same one (2026-10-24 - an update took a user's serena out).
function stackShape(ctx: Ctx, name: string, entry: McpEntryArg): boolean
{
    const current = mcp.currentMcp(name, ctx.manifest.renamed.mcps);
    if (mcp.hasShippedTemplate(current)) return mcp.exactStack(current, entry, { projectRoot: ctx.projectRoot });
    return (stackIdentitiesOf(ctx)[name] || new Set()).has(mcp.identityOf(entry));
}

// A-M2 / A-M3: 'stack' when `name` at `scope` is the stack's own - at local or user scope the ledger's row there at its
// hash, else (no row) the stack's own shape (stackShape) - 'absent' when the scope holds none under the name (no call to
// make), 'foreign' when it is another server the user registered under the same name, or the stack's changed since -
// kept and named once per run - and 'unreadable' when the file cannot be read, which removes nothing, said once.
function registrationOf(ctx: Ctx, name: string, scope: string): string
{
    const regs = registrationsAt(ctx, scope);
    const once = (key: string, line: string) => { if (!ctx.mcpSaid.has(key)) ctx.log(line); ctx.mcpSaid.add(key); };
    if (regs.state === 'unreadable')
    {
        once(`unreadable:${scope}`, `  !! mcp: ${regs.file} could not be read - no ${scope}-scope registration was removed; fix the file and re-run`);
        return 'unreadable';
    }
    const entry = regs.servers[name];
    if (!entry) return 'absent';
    const recorded = scope !== 'project' && ctx.ledger && ctx.ledger.mcpAt ? (ctx.ledger.mcpAt[scope] || {})[name] : undefined;
    if (recorded && recorded !== stampLayer.entryHash(entry))
    {
        once(`${scope}:${name}`, `  mcp ${name}: kept - the ${scope}-scope registration changed since the stack registered it, so it is yours; if it should go: claude mcp remove ${name} -s ${scope}`);
        ctx.mcpForeign.set(name, scope);
        return 'foreign';
    }
    if (recorded || stackShape(ctx, name, entry)) return 'stack';
    once(`${scope}:${name}`, `  mcp ${name}: the ${scope}-scope registration is not the stack's (another server under the same name) - kept; if it should go: claude mcp remove ${name} -s ${scope}`);
    ctx.mcpForeign.set(name, scope);
    return 'foreign';
}

// THE RETIRED SERVERS. The stack ships no MCP server since 2.10.1 and registers none; this step only takes out what an
// earlier release registered - a copy route's .mcp.json row, or its local- or user-scope one - at the run's own scope, on
// the first update past each retirement (mcp.dueRetired), and a name the 2.0.0 rename left behind on every run. Only the
// stack's own: at project scope the row the ledger recorded, unchanged; with no ledger, and at local and user scope, a
// registration launching the retired server's package or calling its url (A-M2). Anything else under the name is the
// user's - kept, named once with its remove command. The plugin rows go with the retired plugins (installPlugins).
function retireMcps(ctx: Ctx): void
{
    if (!ctx.hasClaude) return;
    const retired = mcp.retiredMcps({ authored: ctx.retiredMcpsDue, legacy: ctx.legacyMcpsDue });
    const rows = readRetiredPlugins(ctx.source.dir);
    const addBack = (name: string) => (rows.find((r) => r.name === name) || rows.find((r) => r.name === mcp.currentMcp(name, ctx.manifest.renamed.mcps)) || {}).addBack;
    const mayRemove = (name: string, scope: string) => registrationOf(ctx, name, scope) === 'stack';
    // R10: a .mcp.json entry goes only when the ledger recorded it and nobody changed it since - one it does not list, or
    // an edited one, is the user's, kept and said once. No ledger (an older stamp) or no entry: the rule above.
    const ledgerMcp = ctx.ledger && ctx.ledger.mcp;
    const mayPrune = (name: string, scope: string) =>
    {
        const ledgerHere = scope === 'project' ? ledgerMcp : null;
        const entry = ledgerHere ? registrationsAt(ctx, 'project').servers[name] : null;
        if (!entry || !ledgerHere) return mayRemove(name, scope);
        if (ledgerHere[name] === stampLayer.entryHash(entry)) return true;
        if (!ctx.mcpSaid.has(`ledger:${name}`))
            ctx.log(`  mcp ${name}: kept - the .mcp.json entry is not the one the stack wrote (${Object.hasOwn(ledgerHere, name) ? 'changed since' : 'the ledger does not list it'}), so it is yours; if it should go: claude mcp remove ${name} -s project`);
        ctx.mcpSaid.add(`ledger:${name}`);
        ctx.mcpForeign.set(name, 'project');
        return false;
    };
    const prune = (name: string, scope: string) =>
    {
        if (!ctx.cli(['mcp', 'remove', name, '-s', scope], { quiet: true, expect: MCP_ABSENT })) return;
        ctx.log(`  mcp pruned: ${name}`);
        if (scope === 'project') ctx.retiredServers.projectPruned = true;
        const back = addBack(name);
        if (back && !retiredBack(ctx, name, scope, back)) ctx.log(`    add it back: ${back.split('<scope>').join(scope)}`);
    };
    for (const name of retired)
        if (mayPrune(name, ctx.cliScope)) prune(name, ctx.cliScope);
    // F7 (R22g): a user-scope FULL copy route registered in THIS project's .mcp.json (C10), which the loop above never
    // reaches from a user-scope run - so the stack's own rows there go too. I-F7-1: never a bare `playwright` - its
    // identity is the package name only, so one in the file is the user's own (often a committed team file), and it keeps
    // its approval.
    if (ctx.cliScope === 'user')
    {
        const held = registrationsAt(ctx, 'project');
        if (held.servers.playwright) ctx.mcpForeign.set('playwright', 'project');
        const names = retired.filter((name) => name !== 'playwright');
        // An unreadable file is said once (registrationOf's line) and nothing in it is removed.
        if (held.state === 'unreadable') registrationOf(ctx, names[0] ?? '', 'project');
        for (const name of names)
            if (held.servers[name] && mayPrune(name, 'project')) prune(name, 'project');
    }
}

// A retired server's add-back line, taken into the run's ONE block when it registers the server (`claude mcp add-json`, the
// 2.10.1 retirements): true when taken. Any other add-back (a 2.0.0 cut, a third-party pick) prints beside its prune line.
function retiredBack(ctx: Ctx, name: string, scope: string, line: string): boolean
{
    if (!/^claude mcp add-json /.test(line)) return false;
    const block = ctx.retiredServers;
    if (!block.removed.includes(name)) block.removed.push(name);
    const resolved = line.split('<scope>').join(scope);
    if (!block.backs.has(resolved)) block.backs.set(resolved, { scope, server: (/^claude mcp add-json --scope \S+ (\S+) /.exec(resolved) || [])[1] });
    return true;
}

// The names whose approval leaves enabledMcpjsonServers / disabledMcpjsonServers: every name the stack ever registered,
// except one .mcp.json still holds after the retire step - the user's add-back, a row kept as theirs - and one kept as the
// user's own there (A-M3). A .mcp.json that cannot be read is no proof a name is gone: every approval stays.
function retiredApprovals(ctx: Ctx): string[]
{
    const held = mcp.registrationsAt({ scope: 'project', mcpFile: ctx.mcpFile, projectRoot: ctx.projectRoot });
    if (held.state === 'unreadable') return [];
    return [...new Set([...ctx.manifest.retired.mcps, ...mcp.PW_SERVERS, ...ctx.legacyMcps])]
        .filter((n) => ctx.mcpForeign.get(n) !== 'project' && !Object.hasOwn(held.servers, n));
}

// THE RETIRED SERVERS' REST (spec N4): what an earlier release wrote beside its servers, taken back on the first update past
// the retirement - Claude's own memory switch-off, the deniedMcpServers rows, a .mcp.json the prune left empty - then the one
// block that says what went, how to add each back and where its data stayed.
function retiredServersStep(ctx: Ctx, mcpBefore: ReturnType<typeof mcp.snapshotMcp>): void
{
    ctx.memoryLift = liftMemorySwitchOff({ sourceDir: ctx.source.dir, stampFile: ctx.stampFile, legacyUnstamped: ctx.legacyUnstamped, claudeDir: ctx.claudeDir, scope: ctx.args.scope, ledger: ctx.ledger, memory: ctx.args.memory || null, writerFollows: true, log: ctx.log, note: ctx.note });
    liftMcpDenied(ctx);
    dropEmptiedMcpJson(ctx, mcpBefore);
    sayRetiredServers(ctx);
}

// 2.0.0 to 2.10.0 switched Claude's own memory off (`autoMemoryEnabled: false`) once its memory server held the notes, in the
// run's own settings file (settingsTarget - never the account's). The server is gone, so the switch-off goes: on the first
// update or uninstall past the memory server's retirement (the stamp's release before its row's `retiredIn`, or a pre-stamp
// install whose installer wrote it too), from this run's file alone. A switch-off set after that is the user's and stays.
// E-batch mcp-A6: a file that cannot be read is retried - the answer is the settings file the stamp's `memory-lift: pending`
// line names ('' when nothing is left to lift), and a later run at the scope that writes that file lifts it whatever the
// stamp's release. A run at another scope carries the line as it was.
function liftMemorySwitchOff({ sourceDir, stampFile, legacyUnstamped = false, claudeDir, scope, ledger = null, memory = null, writerFollows = false, log, note }: LiftOptions): string
{
    const row = readRetiredPlugins(sourceDir).find((r) => r.name === 'alfred-memory');
    const last = stampLayer.readVersion(stampFile);
    const file = settings.settingsTarget(claudeDir, scope);
    const pending = stampLayer.readMemoryLift(stampFile);
    const retry = pending === path.basename(file);
    if (!row || !row.retiredIn || !((last && compareVersions(last, row.retiredIn) < 0) || legacyUnstamped || retry)) return pending;
    if (!fs.existsSync(file)) return '';
    // Custom memory's switch-off (the writer's memory pass) is ledgered; the old server's never was.
    if (Object.hasOwn(((ledger && ledger.settings) || {})[path.basename(file)] || {}, 'autoMemoryEnabled')) return '';
    let data;
    let fileText;
    try { ({ data, text: fileText } = settings.readSettings(file)); }
    catch (err) { note(`${(err as Error).message} - autoMemoryEnabled was not checked there; the next update checks it again`); return path.basename(file); }
    if (data.autoMemoryEnabled !== false) return '';
    delete data.autoMemoryEnabled;
    fs.writeFileSync(file, stringifyLike(data, formatOf(fileText)));
    // Custom memory chosen for this file: the writer pass after this puts the switch-off straight back, ledgered, with its own
    // 'written' line - a 'removed' line before it would contradict it (fix-pass review m4). The choice sits where the writer
    // reads it: settings.local.json over settings.json, a --memory answer over both.
    const envOf = (obj: { env?: unknown } | null | undefined) => (obj && obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env) ? obj.env as Record<string, string | undefined> : {});
    let beside: Record<string, string | undefined> = {};
    try { beside = envOf(settings.readSettings(path.join(claudeDir, scope === 'local' ? 'settings.json' : 'settings.local.json')).data); }
    catch { /* an unreadable sibling holds no choice the writer reads */ }
    const elsewhere = scope !== 'local' && Object.hasOwn(beside, 'ALFRED_CODE_MEMORY');
    // The merged view (D4): settings.local.json over .variables over settings.json.
    const own = variables.read(variables.fileOf(path.dirname(claudeDir), { env: {} })).values;
    const chosen = memory || (scope === 'local' ? { ...beside, ...own, ...envOf(data) } : { ...envOf(data), ...own, ...beside }).ALFRED_CODE_MEMORY;
    if (writerFollows && chosen === 'custom' && !elsewhere) return '';
    log(`  ${path.basename(file)}: autoMemoryEnabled: false removed - the stack switched Claude's own memory off for its memory server, which it ships no more; set it back to keep it off`);
    return '';
}

// The deniedMcpServers rows an earlier release wrote (the stamp's mcp-denied line) switched a broader-scope stack server off
// here. The stack ships none now, so each goes - unless a broader registration under the name is still there (a user-scope
// row the update at that scope has not taken yet), which the row keeps off in this project until it is gone. A file that
// cannot be read keeps its rows, as recorded.
function liftMcpDenied(ctx: Ctx): void
{
    const prior = ctx.mcpDenied.prior;
    if (!prior.length) return;
    const regs = (scope: string) => mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
    const holder = (row: { scope: string, name: string }) => (row.scope === 'local' ? ['project', 'user'] : ['user'])
        .find((scope) => { const r = regs(scope); return r.state === 'unreadable' || Object.hasOwn(r.servers, row.name); });
    const kept = [];
    for (const scope of ['project', 'local'])
    {
        const rows = prior.filter((row) => row.scope === scope);
        if (!rows.length) continue;
        const file = path.join(ctx.claudeDir, scope === 'local' ? 'settings.local.json' : 'settings.json');
        const lift: string[] = [];
        for (const row of rows)
        {
            const at = holder(row);
            if (!at) { lift.push(row.name); continue; }
            kept.push(row);
            ctx.log(`  ${path.basename(file)}: deniedMcpServers keeps ${row.name} - a ${at}-scope registration of it is still there, and this entry keeps it off in this project until it goes`);
        }
        if (lift.length && !settings.applyMcpDeny({ file, lift, why: `the stack ships no MCP server since ${retiredSince(ctx)}`, log: ctx.log, note: ctx.note }))
            kept.push(...rows.filter((row) => lift.includes(row.name)));
    }
    ctx.mcpDenied.now = kept;
}

// The release the servers were retired in - the core's retirement rows' `retiredIn` (2.10.1).
function retiredSince(ctx: Ctx): string
{
    return (readRetiredPlugins(ctx.source.dir).find((r) => r.name === 'alfred-navigation') || {}).retiredIn || 'this release';
}

// Whether this run is the first past the servers' retirement: the stamp's release before it, or a pre-stamp install whose
// installer wrote the same. What an earlier release left beside its servers is the stack's only then.
function serversRetireDue(ctx: Ctx): boolean
{
    const since = retiredSince(ctx);
    const last = stampLayer.readVersion(ctx.stampFile);
    return Boolean(ctx.legacyUnstamped) || Boolean(/^\d/.test(since) && last && compareVersions(last, since) < 0);
}

// A .mcp.json the prune just emptied held nothing but the stack's registrations - an earlier release made it: it goes, the
// way uninstall takes it. Another top-level key, or a server left in it, keeps the file - judged by the file as the run found
// it, since `claude mcp remove` writes back mcpServers alone and keepMcpOrder puts the rest back last (final review A1).
function dropEmptiedMcpJson(ctx: Ctx, before: ReturnType<typeof mcp.snapshotMcp>): void
{
    if (!ctx.retiredServers.projectPruned) return;
    if (!before || !before.data || typeof before.data !== 'object' || Object.keys(before.data).some((k) => k !== 'mcpServers')) return;
    const now = mcp.snapshotMcp(ctx.mcpFile);
    if (!now || !isDeepStrictEqual(now.data, { mcpServers: {} })) return;
    fs.rmSync(ctx.mcpFile, { force: true });
    ctx.log('  .mcp.json removed - it held nothing but the stack\'s registrations');
}

// What a retired server left in place, named in the block - never moved or deleted: the navigation index, the browser
// profiles and the mobile captures under the data root (or their 2.0.0 homes), and the memory database the install pointed
// at (ALFRED_CODE_MEMORY_DB, read before the env pass takes the key), else its folder.
function serverDataLeft(ctx: Ctx): string[]
{
    const root = ctx.dataInfo.root || '.alfred';
    const here = (rel: string) => fs.existsSync(path.join(ctx.projectRoot, rel));
    const out = [];
    const navigation = [`${root}/serena`, '.serena'].filter(here);
    if (navigation.length) out.push(`the navigation index ${navigation.map((d) => `${d}/`).join(', ')}`);
    const profiles = mcp.PW_ENGINES.flatMap((e) => [`${root}/${e}-control`, `${root}/browser/${e}`, `.playwright/${e}`]).filter(here);
    if (profiles.length) out.push(`the browser profile${profiles.length > 1 ? 's' : ''} ${profiles.map((d) => `${d}/`).join(', ')}`);
    if (here(`${root}/mobile-control`)) out.push(`the mobile-control captures ${root}/mobile-control/`);
    const home = (p: unknown) => String(p).replace(/^~(?=[\\/])/, ctx.home);
    const db = ['settings.local.json', 'settings.json'].map((n) => ((readJson(path.join(ctx.claudeDir, n)) || {}).env || {}).ALFRED_CODE_MEMORY_DB).find(Boolean);
    const folders = [`${root}/.alfred-memory`, '~/.alfred-memory', '~/.memory-mcp']
        .filter((d) => fs.existsSync(d.startsWith('~') ? home(d) : path.join(ctx.projectRoot, d)));
    if (db && fs.existsSync(path.resolve(ctx.projectRoot, home(db)))) out.push(`the memory database ${db}`);
    else if (folders.length) out.push(`the memory database folder ${folders.map((d) => `${d}/`).join(', ')}`);
    return out;
}

// THE ONE BLOCK: printed by the run that took a server out, never by a run with nothing to take - the names that went, the
// record that keeps each as it shipped, one add-back line per server (none for a name this scope already registers), and
// the data left in place. Its lines start with the markers update's log read carries (`mcp <word>: the|kept`, `add it back:`).
function sayRetiredServers(ctx: Ctx): void
{
    const block = ctx.retiredServers;
    if (!block.removed.length) return;
    const record = 'stack/mcp/original-mcps.json';
    ctx.log(`  mcp servers: the stack ships none since ${retiredSince(ctx)} - removed here: ${block.removed.join(', ')}; each as it shipped is in ${record} (https://github.com/${BRAND.slug}/blob/main/${record}), and its line below adds it back`);
    for (const [line, { scope, server }] of block.backs)
        if (!(server && Object.hasOwn(registrationsAt(ctx, scope).servers, server))) ctx.log(`    add it back: ${line}`);
    const data = serverDataLeft(ctx);
    if (data.length) ctx.log(`  mcp data: kept where it was - ${data.join(', ')}; the stack no longer reads it, but a server added back with its line above does, and so may another project still on an older release - delete it only once neither needs it`);
}

// Layered native rules: each rule this project picks is also a marked file in `.claude/rules`, which Claude Code loads itself.
// The store stays the source (the stamp's hashes are of it). Skipped on a plan run and on a run whose store was not made.
function writeNativeRules(ctx: Ctx): void
{
    if (ctx.args.printPlan || ctx.args.action === 'uninstall') return;
    const bare = (f: string) => f.replace(/\.md$/, '');
    const { view } = workspace.readWorkspace(ctx.projectRoot, { dataRoot: ctx.dataInfo.root });
    const done = nativeRules.syncNative({ projectRoot: ctx.projectRoot, rulesDir: ctx.rulesDir, child: ctx.child, listedRules: ctx.lists.rules.map(bare),
        heldRules: ctx.held ? childKeep.memberOnlyRules(ctx.held.rules, ctx.held.keptRules) : [], library: ctx.library, shippedRules: ctx.manifest.rules.map(bare), hasChildren: view.children.length > 0,
        generated: [...selection.GENERATED_FILES, CANARY_RULE], log: ctx.log });
    // writeNative names a file it keeps; one it never writes (a member's pick at a root, a rule a chain root holds) is named here.
    const heldHere = new Set([...ctx.lists.rules.map(bare), ...(ctx.held ? ctx.held.rules : [])]);
    for (const name of ctx.heldTwice.filter((n) => heldHere.has(n) && !done.names.includes(n)))
        ctx.log(`  !! rule ${name} is held in .claude/rules too: yours is kept and loads first`);
    const outcomes: ['add' | 'update' | 'remove' | 'keep', string[]][] = [['add', done.written], ['update', done.updated], ['remove', done.removed], ['keep', done.kept]];
    for (const [event, list] of outcomes) for (const name of list) ctx.report[event]('rule', name);
    for (const name of ctx.heldTwice.filter((n) => heldHere.has(n) && !done.names.includes(n))) ctx.report.keep('rule', name);
    if (done.written.length || done.updated.length || done.removed.length)
        ctx.log(`native rules: .claude/rules - written ${done.written.length}, updated ${done.updated.length}, removed ${done.removed.length}`);
}

// A rule the last run held for a member or a keep that nothing holds now: its store copy goes, unless edited since the stack wrote
// it. Judged only from what `membersHeld` read under the store lock - a run the lock refused saw a partial view, and a copy a child
// added after the lock was released is no leftover.
function pruneHeldRules(ctx: Ctx): void
{
    const { was } = ctx.held || {};
    if (!was) return;
    const gone = childKeep.goneRuleNames(was.lines, ctx.held.lines, ctx.lists.rules.map((f) => f.replace(/\.md$/, '')));
    pruneCopies(ctx, ctx.rulesDir, gone.map((n) => `${n}.md`), 'rule', 'no member below picks it now', { keep: (f) =>
    {
        const recorded = was.rules[f.replace(/\.md$/, '')];
        if (recorded === undefined) return 'it has no recorded hash, so it stays';
        return recorded !== library.hashItem(path.join(ctx.rulesDir, f)) && 'edited since the stack wrote it, so it is yours';
    } });
}

function installHooksAndRules(ctx: Ctx): void
{
    // NM1 (fix round 3): on the PLUGIN route the prune below deletes the copies, so the route line is
    // patched on the existing stamp FIRST - a run dying after the prune never leaves a stale 'copy'
    // over an emptied folder. N4: the copy route never marks here - 'copy' before a single copy has
    // landed reads back as the user's None; it marks once the copies are in (N7, below).
    // m9: and only when a stack hook copy is there to prune - with none (a copy-route None) the prune
    // destroys no evidence, and an early 'plugin' would read that None back as every hook on. The locked hooks are
    // copied on every selection, so their copies are no evidence either.
    const catalogHooks = [...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0] ?? ''))];
    const picksOnDisk = catalogHooks.filter((f) => !selection.LOCKED_HOOKS.includes(f.replace(/\.js$/, '')));
    if (ctx.routes.hooks && picksOnDisk.some((f) => fs.existsSync(path.join(ctx.claudeDir, 'hooks', f))))
        stampLayer.markHooksRoute(stampLayer.stampPath({ projectRoot: ctx.projectRoot }), 'plugin');
    // On the plugin route a copied hook is dead weight once unwired, so its file goes too; what a
    // release retired goes on either route, file and wiring together.
    pruneCopies(ctx, path.join(ctx.claudeDir, 'hooks'), ctx.manifest.retired.hooks, 'hook', 'retired upstream', { keep: retiredKeep(ctx, 'hook', path.join(ctx.claudeDir, 'hooks')) });
    if (ctx.routes.hooks) pruneCopies(ctx, path.join(ctx.claudeDir, 'hooks'), catalogHooks.concat(HOOK_MODULES), 'hook', 'now carried by a plugin');

    // On the plugin route only HOOK_ENGINES is copied; the hooks themselves ride their plugin.
    const hookFiles = ctx.routes.hooks
        ? HOOK_ENGINES
        : [...new Set(ctx.lists.hooks.map((e) => e.split('::')[0] ?? ''))].concat(HOOK_ENGINES, HOOK_MODULES);
    copy.installFromSource({
        sourceDir: ctx.source.dir, subdir: path.join('stack', 'hooks'), label: 'hook',
        destDir: path.join(ctx.claudeDir, 'hooks'), files: hookFiles, exec: true, render: copyRender(ctx, 'hook'), log: ctx.log, note: ctx.note,
    });
    // The copies are CommonJS; a `"type": "module"` project would load them as ESM (copy.commonJsScope).
    copy.commonJsScope({ dir: path.join(ctx.claudeDir, 'hooks'), stackFiles: catalogHooks.concat(HOOK_ENGINES, HOOK_MODULES), log: ctx.log, note: ctx.note });
    // N7: a copy error throws, so here every hook copy has landed - the copies are the record now, and
    // the line says so before the settings write below, which keeps the whole hook names the stored list holds on every copy route. A
    // 'plugin' line over stack copies then only ever means a copy run that died part way (m8).
    if (!ctx.routes.hooks) stampLayer.markHooksRoute(stampLayer.stampPath({ projectRoot: ctx.projectRoot }), 'copy');
    // No plugin ever carries a rule, so every rule is a LIBRARY copy on every route - the hash lands
    // in the stamp beside the skills and agents one. `ctx.library` may already carry skills/agents
    // from the plugin route above; on the copy route this is its first write.
    ctx.library = ctx.library || { skills: {}, agents: {} };
    // The docs-root rule is compared and written with its root already substituted, so an update
    // that changes nothing about it neither rewrites it nor says it did (Task 8a concern 7).
    const docsRoot = ctx.docsRoot || copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope);
    const render = Object.fromEntries(ROOTED_RULES.map((name) => [`rules/${name}`, (text: string) => text.split('__DOCS_ROOT__').join(docsRoot)]));
    // A joined child copies no rule a member above holds; the two rendered ones stay its own while its docs root differs (4c).
    const copyRule = (n: string, dir: string) => copyLibraryOf({ sourceDir: ctx.source.dir, rulesDir: dir, rules: [n], render, claims: () => true, note: ctx.note });
    const own = !ctx.child || !ctx.child.top || copy.stampedDocsRoot(ctx.child.top) !== docsRoot ? ROOTED_RULES : [];
    const named = [...new Set([...ctx.lists.rules.map((f) => f.replace(/\.md$/, '')), ...(ctx.held ? ctx.held.rules : [])])];
    const away = { rules: childAway(ctx, 'rules', named.filter((n) => !own.includes(n)), copyRule) };
    const ruleNames = named.filter((n) => !away.rules.has(n));
    const rulesLibrary = copyLibraryOf({
        sourceDir: ctx.source.dir, rulesDir: ctx.rulesDir, ruleAt: (n) => ruleHome(ctx, n),
        rules: ruleNames,
        render,
        stamped: stampLayer.readLibrary(ctx.stampFile) as CopyOptions['stamped'], claims: (kind, name) => kind !== 'rules' || ruleClaim(ctx)(name), log: ctx.log, note: ctx.note,
    });
    ctx.library.rules = rulesLibrary.rules;
    pruneAway(ctx, away);
    pruneHeldRules(ctx);
    // W3: a project every stamped folder above is cut from (the workspace ignores it) seeds its own - with the switch on.
    const above = workspace.stampedAncestors(ctx.projectRoot, { env: ctx.env });
    const cut = Boolean(ctx.workspace && ctx.workspace.on) && above.length === (above.cut as unknown[]).length;
    ctx.canary = seeds.seedCanary({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, ...(ctx.ledger?.files?.['rules/alfred-rules.md'] === undefined ? {} : { priorHash: ctx.ledger.files['rules/alfred-rules.md'] }),
        log: ctx.log, on: ctx.rulesDir === links.storeOf(ctx.projectRoot, 'rules') && (!above.length || cut) });
    // After the new copies landed: a throw before this point leaves the old rules loading, never none.
    // An old install's retired copies sit in .claude/rules whether or not this run moved the rest (workspace stage 4c).
    for (const dir of new Set([ctx.rulesDir, path.join(ctx.claudeDir, 'rules')]))
        pruneCopies(ctx, dir, ctx.manifest.retired.rules, 'rule', 'retired upstream', { keep: retiredKeep(ctx, 'rule', dir) });
    // A copy this run did not write may still hold the placeholder: stampDocsRoot substitutes it IN
    // PLACE, after copyLibrary already hashed it - re-hash the one file it touches, or `drift` fires
    // on every check from here on.
    copy.stampDocsRoot(ctx.projectRoot, { scope: ctx.args.scope, value: docsRoot, log: ctx.log, note: ctx.note });
    if (Object.hasOwn(ctx.library.rules, DOCS_ROOT_RULE))
        ctx.library.rules[DOCS_ROOT_RULE] = library.hashItem(copy.ruleAt(ctx.projectRoot, DOCS_ROOT_RULE));
    writeNativeRules(ctx);

    const catalog = readJson(path.join(ctx.source.dir, 'meta', 'environment.json')).env || [];
    const migrations = envMigrations(readJson(path.join(ctx.source.dir, 'meta', 'migrations.json')));
    const wired = ctx.routes.hooks ? [] : ctx.lists.hooks;
    // ONE derivation decides what this project does NOT take (Phase 8): the hooks named off and the
    // seats denied. It runs whenever the run holds a selection: one a walk answered, or the one
    // --installed-only read back from this very state (`selection.readBack`), which writes it back
    // as it was - and only for the surfaces the read found evidence of (`writable`). No selection
    // at all (a bare install) writes no off-state, with one exception: on the hooks copy route with
    // the core on, ALFRED_CODE_HOOKS_OFF is the complement of what the run wires and is written EVERY
    // run - a bare install wires every hook, so it writes an empty list over whatever was stored.
    const state = ctx.picked ? deriveState({ selectionText: [...ctx.picked].join('\n'), sourceDir: ctx.source.dir }) : null;
    const hookName = (e: string) => (e.split('::')[0] ?? '').replace(/\.js$/, '');
    const wiredNames = ctx.routes.hooks ? null : [...new Set(ctx.lists.hooks.map(hookName))];
    const shippedHooks = [...new Set(ctx.manifest.catalogs.hooks.map(hookName))];
    const written0 = writable(state, { routes: ctx.routes, answered: ctx.answered, wired: wiredNames, shipped: shippedHooks });
    // W5: on a copy route a hook the user named whole in ALFRED_CODE_HOOKS_OFF is dropped from this run's wiring, and the
    // whole name the stored list holds stays in the list - the full copy route has no derived name for it, so the write left the key empty.
    // With no install record a protective guard typed in settings.local.json is not kept off (the merge logs it back on); one typed in settings.json stays the user's.
    const noRecord = written0.besideCore && ctx.ledger === null;
    const typedIn = (h: string): ReturnType<typeof settings.readBackSettings>[] => [...(noRecord && PROTECTIVE.has(h) ? [] : [settings.readBackSettings(ctx.claudeDir, 'local')]), settings.readBackSettings(ctx.claudeDir, 'project')];
    const typedOff = wiredNames ? shippedHooks.filter((h) => !wiredNames.includes(h) && typedIn(h)
        .some((view) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: String(envOf(view.env || {}, 'HOOKS_OFF') ?? '') }))) : [];
    const hooksOff = [...new Set([...(written0.hooksOff || []), ...typedOff])];
    const hooksAnswered = written0.hooksAnswered;
    // No seat is denied: every seat is a copy. The rows an older install wrote for a seat this release ships, retired or renamed go.
    const seatNames = [...new Set([...ctx.manifest.agents.map((f) => f.replace(/\.md$/, '')), ...ctx.manifest.retired.agents.map((f) => f.replace(/\.md$/, '')),
        ...Object.keys((ctx.manifest.renamed && ctx.manifest.renamed.agents) || {})])];
    // Mode v2 stage 2: at every scope the stack's settings rows are this machine's - settings.local.json, never the shared
    // settings.json. The rows an older install ledgered there move first, so every read of it below sees it without them.
    const localSettings = path.join(ctx.claudeDir, 'settings.local.json');
    const hadLocal = fs.existsSync(localSettings);
    ctx.localBad = settings.localUnusable(localSettings);
    if (ctx.localBad) ctx.log(`  !! settings: .claude/settings.local.json is ${ctx.localBad} - no settings row was written or moved this run`);
    const shippedDeny = [...new Set([...SHIPPED_DENY, ...memoryDenyShipped(ctx.source.dir), ...browserDenyShipped(ctx.source.dir)])];
    const carried = ctx.localBad || !ctx.ledger ? {}
        : settings.moveToLocal({ claudeDir: ctx.claudeDir, ledger: ctx.ledger, shippedDeny, log: ctx.log, note: ctx.note });
    const shared = () => settings.readBackSettings(ctx.claudeDir, 'project');
    // O1: on the hooks copy route with the core on the merge keeps what the user typed beside the names this run derives.
    const ledgerRow = (file: string): string | null => ctx.ledger?.env?.[file]?.[HOOKS_OFF_KEY] ?? null;
    const hooksOffInputs: HooksOffInputs | null = !written0.besideCore || !wiredNames ? null : {
        ledger: ctx.ledger === null ? 'missing' : ctx.stampFile ? 'stamp' : 'none',
        rows: { local: ledgerRow('settings.local.json'), beneath: ledgerRow('settings.json') },
        derived: hooksOff, wired: wiredNames, added: ctx.userAdds.filter((line) => line.startsWith('hook ')).map((line) => line.slice(5)),
        walkAnswer: Boolean(ctx.picked && ctx.answered.hooks && !ctx.args.installedOnly && !ctx.defaultPicked),
        renamedHooks: ctx.manifest.renamed.hooks, protective: PROTECTIVE,
    };
    const written: { refused: boolean, managed?: ManagedRows | undefined, variablesMoved?: string[] | undefined } = ctx.localBad ? { refused: true } : settings.writeSettings({
        // R10: the last run's ledger, and the wirings the RELEASE writes (none on the plugin route) - a
        // hook this run did not select keeps its wiring, one the release dropped loses it.
        ledger: { prior: ctx.ledger, releaseHooks: ctx.routes.hooks ? [] : ctx.manifest.catalogs.hooks, shippedDeny },
        file: localSettings, keepOwn: ctx.args.scope !== 'local', carried, routeKey: ctx.routeKeyWrite,
        // The stack's stale wiring, 1.x keys and renamed skillOverrides keys in settings.json are taken out or re-keyed there.
        sharedFile: path.join(ctx.claudeDir, 'settings.json'),
        catalog, migrations, hookSpecs: wired,
        denySpecs: SECRET_DENY, retiredDeny: RETIRED_DENY, seatNames, report: ctx.report,
        // On the copy route a --drop'd hook is unwired like a retired one - the writer keeps a merely
        // unselected hook's entries on purpose, so the drop has to name it.
        retiredHooks: ctx.manifest.retired.hooks.concat(ctx.routes.hooks
            ? catalogHooks
            : (ctx.args.dropApplied || []).filter((l) => l.startsWith('hook ')).map((l) => `${l.slice(5)}.js`)),
        // `--auto-compact on|off`: setup's answer to 'offer a fresh session, or compact and go on?' (settings.mts applyEnv 3d).
        autoCompact: ctx.args.autoCompact ? { value: ctx.args.autoCompact === 'on' ? '1' : '0' } : null,
        // `--memory default|custom`: init's and configure's answer to 'which memory?' (settings.mts applyEnv 3e).
        memory: ctx.args.memory ? { value: ctx.args.memory } : null,
        docsVersioning: {
            value: ctx.args.docsVersioning || ctx.docsVersioningCarry || ctx.docsReseed || '',
            why: ctx.args.docsVersioning ? '--docs-versioning' : ctx.docsVersioningCarry ? 'the old root was kept out of git'
                : ctx.docsReseed ? `the local scope's own seed, reseeded for ${ctx.args.scope} scope` : '',
            ...(ctx.versioning.advice ? { seed: ctx.versioning.advice.value } : {}),
            firm: Boolean(ctx.versioning.advice && ctx.versioning.advice.firm),
            chain: ctx.versioning.linked ? ctx.versioning.chain : undefined,
            noRepo: Boolean(ctx.versioning.advice && ctx.versioning.advice.noRepo),
        },
        docsPath: ctx.docsPath,
        // The data root, still written until the key's writes go (the fixed root, Task 2).
        // No server is trusted: every name the stack ever registered leaves enabledMcpjsonServers - except one kept as the
        // user's own under that name, which keeps its approval (A-M3).
        mcpOff: retiredApprovals(ctx),
        dropEmptyApprovals: serversRetireDue(ctx),
        hooksOff, hooksAnswered, hooksOffInputs,
        // N6: settings.json still applies beneath the local file, so what it holds is no gap for a seed to fill - a local
        // default would hide it. A .variables this run may not write applies over settings.json all the same (D4 step 3).
        inheritedEnv: { ...(shared().env || {}), ...(ctx.variablesHeld || {}) },
        // C3: at local scope an old skillOverrides key in settings.json is set under its new name here.
        inheritedOverrides: ctx.args.scope === 'local' ? shared().skillOverrides : null,
        // the git preferences' no-attribution entry, enforced by the setting; settings.json's own value stays.
        attribution: { inherited: shared().attribution },
        // R6: isolated seats branch from this HEAD; settings.json's own value stays.
        worktreeBase: { inherited: shared().worktree },
        // The skill listing budget (skill-budget.mts): settings.json's own value and the account's stay.
        skillBudget: { inherited: shared(), account: readJson(path.join(ctx.configDir, 'settings.json')) },
        // The per-model auto-compact window (settings.mts compactWindowSeeds), in this project's own file at every scope, never
        // the account's. settings.json is the sibling it never hides; the account file's own window outranks no project file,
        // so a model it names is left to it.
        compactWindows: {
            models: readJson(path.join(ctx.source.dir, 'stack', 'hooks', 'model-windows.json')).models || {},
            inherited: shared(),
            account: readJson(path.join(ctx.configDir, 'settings.json')),
        },
        renamed: ctx.manifest.renamed,
        // Where the stack's variables live (variablesStep), and what a joined child seeds and drops (workspace.js envPlan).
        variablesFile: ctx.variablesFile, childEnv: ctx.childEnv,
        log: ctx.log, note: ctx.note,
    });
    if (!written.refused)
    {
        // The seats this run left in the agents folder (the store, linked, on the plugin routes), counted by real path.
        const copiedSeats = [...new Set([...ctx.lists.agents, ...(ctx.held ? ctx.held.agents : []).map((n) => `${n}.md`)])]
            .filter((file) => fs.existsSync(links.agentDir(ctx.agentsDir, file)));
        const seatNames = fs.readdirSync(path.join(ctx.source.dir, 'stack', 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
        const { picked, earlier } = countSeatFiles({ agentsDir: ctx.agentsDir, seatNames, pickedFiles: copiedSeats });
        ctx.log(seatsLine({ viaPlugin: ctx.routes.skills, picked, earlier }));
    }
    ctx.managedSettings = written.managed || null;
    ctx.variablesMoved = (written.variablesMoved || []).length;
    // C8: Claude Code keeps settings.local.json out of commits only when IT creates the file
    // (code.claude.com/docs/en/settings) - one this run created, and git does not ignore, is named. F7: it
    // is the user's to act on (a machine path would be committed), so it carries the `!!` marker the 1.x
    // update body's grep and every `warn:` pass read.
    if (!hadLocal && fs.existsSync(localSettings)) warnUnignoredLocal(ctx.projectRoot, localSettings, ctx);
}

// C8's line, for a settings.local.json this run created that git does not ignore - the settings pass, the workspace
// excludes (which hold this machine's absolute paths) and the refresh of a project below (`root` that project's) all
// call it, each only for a file it made.
function warnUnignoredLocal(root: string, file: string, { rt, log }: Pick<Ctx, 'rt' | 'log'>): void
{
    if (rt.spawnCommand('git', ['check-ignore', '-q', '--', path.relative(root, file)], { cwd: root, stdio: 'ignore' }).status === 1)
        log(`  !! settings.local.json: created for this machine's own values - git does not ignore it here; add ${path.relative(root, file).split(path.sep).join('/')} to .gitignore`);
}

// --- R10 THE LEDGER ------------------------------------------------------------------------------
// What this run leaves the stamp to record as MANAGED here (stamp.js `managed-*`). The settings half
// comes from the writer; a file it did not write this run keeps the keys the last run recorded that
// still hold the value it wrote. The .mcp.json half and the copies are read off disk at the end, so they
// are what the run actually left.
function ledgerOf(ctx: Ctx)
{
    const prior: Partial<Ledger> = ctx.ledger || {};
    // Review finding 5: a settings file this run could not read was not written either, so what the last
    // run recorded there still stands - read as {} it would drop every entry, and nothing restores them
    // once the file is fixed.
    const unreadable = (name: string) => { try { settings.readSettings(path.join(ctx.claudeDir, name)); return false; } catch { return true; } };
    // A .variables row the writer did not carry this run (no move: an ignored data root) is checked against the file.
    const envNow = (name: string) =>
    {
        if (name === variables.FILE) return variables.read(variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: ctx.dataInfo.root })).values;
        const env = (readJson(path.join(ctx.claudeDir, name)) || {}).env;
        return env && typeof env === 'object' ? env : {};
    };
    const still = (name: string, keys: Record<string, string> | null | undefined) => (name !== variables.FILE && unreadable(name) ? { ...keys }
        : Object.fromEntries(Object.entries(keys || {}).filter(([k, h]) => Object.hasOwn(envNow(name), k) && stampLayer.valueHash(envNow(name)[k]) === h)));
    const part: Omit<ManagedRows, 'file'> & { file?: string | undefined } = ctx.managedSettings || { env: {}, deny: prior.deny || [], hooks: prior.hooks || [], settings: {} };
    // A deny row or hook wiring the last run recorded in a file this run did not write (settings.json, whose rows the
    // move takes) is carried while that file still holds it or cannot be read - Ruling 9: the run after the fix moves it.
    const other = <Row extends { file: string }>(rows: Row[] | null | undefined, holds: (doc: SettingsDoc, row: Row) => boolean) => (ctx.managedSettings ? (rows || []).filter((r) => r.file !== part.file
        && (unreadable(r.file) || holds(readJson(path.join(ctx.claudeDir, r.file)) || {}, r))) : []);
    const deny = [...part.deny, ...other(prior.deny, (d: SettingsDoc, r) => ((d.permissions || {}).deny || []).includes(r.entry))];
    const hooks = [...part.hooks, ...other(prior.hooks, (d: SettingsDoc, r) => settings.wiringsOf(d.hooks).some((w) => w.id === r.id))];
    const env = { ...part.env };
    for (const [name, keys] of Object.entries(prior.env || {})) if (!env[name]) env[name] = still(name, keys);
    // A workspace array member (claudeMdExcludes[<hash>]) and a key of an object (skillOverrides{<hash>}) are carried apart from the keyed rows, below.
    const keyed = (keys: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(keys || {}).filter(([at]) => !settings.MEMBER_PATH.test(at) && !settings.KEY_PATH.test(at)));
    const settingsKeys = Object.fromEntries(Object.entries(part.settings || {}).map(([name, keys]) => [name, keyed(keys)]));
    // A row's path is read as the writer wrote it: one key (autoMemoryEnabled), two (attribution.commit) or three
    // (modelSettings.<id>.autoCompactWindow).
    for (const [name, keys] of Object.entries(prior.settings || {}))
        if (!settingsKeys[name]) settingsKeys[name] = unreadable(name) ? keyed(keys) : Object.fromEntries(Object.entries(keyed(keys)).filter(([at, h]) =>
        {
            const spot = settings.settingAt(readJson(path.join(ctx.claudeDir, name)), at);
            return spot ? Object.hasOwn(spot.holder, spot.key) && stampLayer.valueHash(JSON.stringify(spot.holder[spot.key])) === h : false;
        }));
    for (const [name, rows] of Object.entries(settings.carryMemberRows({ claudeDir: ctx.claudeDir, priorSettings: prior.settings, workspaceRows: ctx.workspaceRows })))
        settingsKeys[name] = { ...(settingsKeys[name] || {}), ...rows };
    // Docs memory's row (memory-dir.mts step) is decided there on every path, so it is set or dropped here, not carried.
    // Always last in its file: the carry puts a prior row before the workspace rows, so a kept place moved on a re-run.
    if (ctx.memoryDirRow !== undefined)
    {
        const rows = { ...(settingsKeys['settings.local.json'] || {}) };
        delete rows.autoMemoryDirectory;
        if (ctx.memoryDirRow) rows.autoMemoryDirectory = ctx.memoryDirRow;
        if (Object.keys(rows).length) settingsKeys['settings.local.json'] = rows;
        else delete settingsKeys['settings.local.json'];
    }
    // No run registers a server since 2.10.1: the .mcp.json and account rows are what an earlier run recorded and is still
    // there unchanged (retireMcps removes them on the first update past each retirement) - so a later run, or uninstall,
    // still knows them for the stack's.
    const servers = mcp.registrationsAt({ scope: 'project', mcpFile: ctx.mcpFile, projectRoot: ctx.projectRoot }).servers;
    const mcpAt: Record<string, ReturnType<typeof mcp.managedMcp>> = {};
    for (const scope of ['local', 'user'])
    {
        const regs = mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
        const was = (prior.mcpAt || {})[scope] || {};
        const now = regs.state === 'unreadable' ? { ...was } : mcp.managedMcp({ servers: regs.servers, prior: was, written: [] });
        if (Object.keys(now).length) mcpAt[scope] = now;
    }
    return {
        env, deny, hooks,
        // Delta F-UNREAD: a .mcp.json that cannot be read holds no evidence, so its ledger rows stand as the last run recorded them.
        mcp: registrationsAt(ctx, 'project').state === 'unreadable' && prior.mcp ? { ...prior.mcp } : mcp.managedMcp({ servers, prior: prior.mcp || null, written: [], adopt: (name, entry) => stackShaped(ctx, name, entry) }),
        mcpAt,
        files: managedFiles(ctx),
        settings: settingsKeys,
        // Workspace layering: the CLI records the D5 key (and release 2 the wraps) between runs, and the stamp is rebuilt
        // from these fields, so each is carried as recorded; the copied servers are what the workspace step left.
        ...(prior.account ? { account: prior.account } : {}),
        ...(ctx.workspaceMcp !== undefined ? (ctx.workspaceMcp ? { workspaceMcp: ctx.workspaceMcp } : {}) : prior.workspaceMcp ? { workspaceMcp: prior.workspaceMcp } : {}),
        ...(prior.workspaceWrap ? { workspaceWrap: prior.workspaceWrap } : {}),
    };
}

// The fallback's evidence for a .mcp.json entry with no ledger to read: a name the stack registered (every one is retired
// now, an add-back name never) in the stack's own shape (stackShape).
function stackShaped(ctx: Ctx, name: string, entry: unknown): boolean
{
    const names = new Set([...mcp.PW_SERVERS, ...ctx.manifest.retired.mcps, ...ctx.legacyMcps]);
    return names.has(name) && !mcp.ADD_BACK_NAMES.has(name) && stackShape(ctx, name, entry as McpEntryArg);
}

// Every copy outside the library this run made - the engines, and on the copy routes the hooks, their
// modules, the skills and the seats - hashed as they stand now, plus a copy the last run recorded that
// is still here unchanged (a hook, skill or seat this run did not select stays on disk, and stays ours).
function managedFiles(ctx: Ctx)
{
    const out: Record<string, string | null> = {};
    const put = (rel: string, at: string) => { const h = library.hashItem(at); if (h) out[rel] = h; };
    const hooks = ctx.routes.hooks ? HOOK_ENGINES : [...new Set(ctx.lists.hooks.map((e) => e.split('::')[0] ?? ''))].concat(HOOK_ENGINES, HOOK_MODULES);
    for (const f of hooks) put(`hooks/${f}`, path.join(ctx.claudeDir, 'hooks', f));
    if (!ctx.routes.skills)
    {
        for (const n of ctx.lists.skills.map((e) => e.split('|').pop() ?? '')) if (!ctx.foreignSkills.has(n)) put(`skills/${n}`, path.join(ctx.skillsDir, n));
        for (const a of ctx.lists.agents) if (!ctx.foreignSeats.has(a.replace(/\.md$/, ''))) put(`agents/${a}`, links.agentDir(ctx.agentsDir, a));
        for (const n of ctx.held ? ctx.held.skills : []) if (!ctx.foreignSkills.has(n)) put(`skills/${n}`, path.join(ctx.skillsDir, n));
        for (const n of ctx.held ? ctx.held.agents : []) if (!ctx.foreignSeats.has(n)) put(`agents/${n}.md`, links.agentDir(ctx.agentsDir, n));
    }
    // The carry invariant, copy route: a recorded skill or seat the project edited and this run did not rewrite keeps its record.
    if (!ctx.routes.skills) Object.assign(out, carriedRows(ctx.records, { skill: ctx.skillsDir, agent: ctx.agentsDir }, ctx.rewrittenRows || new Set(Object.keys(out))));
    // An AGENTS.md this run seeded (or moved from its 2.1.6 CLAUDE.md name) is the template's until init fills it in - from then on it is the project's.
    if (ctx.stackAgentsMd) put('AGENTS.md', ledgerPath(ctx, 'AGENTS.md'));
    // No ledger to read (an older stamp): an AGENTS.md still byte for byte the seed is the stack's.
    const agentsMd = path.join(ctx.claudeDir, 'AGENTS.md');
    if (!(ctx.ledger && ctx.ledger.files) && !out['AGENTS.md'] && fs.existsSync(agentsMd)
        && readOrNull(agentsMd) === seeds.agentsMdBody({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir })) put('AGENTS.md', agentsMd);
    // A recorded file this run cannot read holds no evidence either way, so its row stands as the last run recorded it -
    // the settings rule (an unreadable file keeps its rows); hashing it threw and failed the whole run at its last step.
    for (const [rel, h] of Object.entries((ctx.ledger && ctx.ledger.files) || {}))
    {
        if (out[rel] || (rel.startsWith('skills/') && ctx.foreignSkills.has(rel.slice('skills/'.length)))) continue;
        let now;
        try { now = library.hashItem(ledgerPath(ctx, rel)); }
        catch { out[rel] = h; continue; }
        if (now === h || (ctx.respelledSeeds && ctx.respelledSeeds.has(rel))) out[rel] = now;
    }
    if (ctx.canary) out['rules/alfred-rules.md'] = ctx.canary;
    if (isStackText(readOrNull(path.join(ctx.claudeDir, '.gitignore')))) put('.gitignore', path.join(ctx.claudeDir, '.gitignore'));
    return out;
}
function readOrNull(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}

// The AGENTS.md row is read where the seed sits, under the install's name - .claude/, or the root on --instructions-at root
// (seeds.seededAgentsMdPath).
const ledgerPath = (ctx: Ctx, rel: string): string => (rel === 'AGENTS.md' ? ctx.seedFile || seeds.seededAgentsMdPath(ctx.projectRoot, ctx.instructionsKind)
    : rel.startsWith('skills/') ? path.join(ctx.skillsDir, rel.slice(7)) : rel.startsWith('agents/') ? links.agentAt(ctx.agentsDir, rel.slice(7)) : path.join(ctx.claudeDir, ...rel.split('/')));

// R10: a copy the last run recorded that this RELEASE no longer ships at all goes - when it still holds
// what the stack wrote; an edited one is the user's and stays, said. The `retired` lists prune under the
// same record test (`retiredKeep`).
function pruneDroppedCopies(ctx: Ctx): void
{
    const files = (ctx.ledger && ctx.ledger.files) || {};
    if (!Object.keys(files).length) return;
    const shipped = new Set([
        ...[...new Set(ctx.manifest.catalogs.hooks.map((e) => e.split('::')[0]))].concat(HOOK_ENGINES, HOOK_MODULES).map((f) => `hooks/${f}`),
        ...ctx.manifest.catalogs.skills.map((e) => `skills/${e.split('|').pop()}`),
        ...ctx.manifest.agents.map((a) => `agents/${a}`), 'AGENTS.md', '.gitignore', 'rules/alfred-rules.md',   // the canary's own step removes it (4c)
    ]);
    for (const [rel, h] of Object.entries(files))
    {
        if (shipped.has(rel)) continue;
        // The 2.1.6 seed's name: the move step already said where it went, or why it stayed - it is never pruned.
        if (rel === 'CLAUDE.md') continue;
        const at = ledgerPath(ctx, rel);
        const now = library.hashItem(at);
        if (!now) continue;
        if (rel === NAV_CONTEXT)
        {
            // The stack ships no navigation server since 2.10.1, but a registration the retire step kept as the user's still
            // launches with the file (final review A3): read fresh, since the step's own reads predate its removals.
            const user = navContextUser(ctx);
            if (now !== h) ctx.log(`  ${rel}: kept - the stack copied it for a navigation registration no release writes now, but it was changed since, so it is yours`);
            else if (user) ctx.log(`  ${rel}: kept - ${user} still launches with it; it goes on the first update after that registration does`);
            else { fs.rmSync(at, { force: true }); ctx.report.remove('file', rel); ctx.log(`  ${rel} removed - no navigation registration names it now`); }
            continue;
        }
        const [fileKind, ...fileRest] = rel.split('/');
        const [kindName, itemName] = fileRest.length ? [(fileKind ?? '').replace(/s$/, ''), fileRest.join('/')] : ['file', rel];
        if (now !== h) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but it was changed since, so it is yours`); continue; }
        if (/^(skills|agents)\//.test(rel) && gitTracks(ctx, at)) { ctx.report.keep(kindName, itemName); ctx.log(`  ${rel}: kept - the stack copied it and this release no longer ships it, but git tracks it here, so it is yours`); continue; }
        fs.rmSync(at, { recursive: true, force: true });
        ctx.report.remove(kindName, itemName);
        ctx.log(`  ${rel} removed - the stack copied it and this release no longer ships it`);
    }
}

// The registration that still names the navigation context file, as '<scope>-scope registration <name>' - or one at a scope
// that cannot be read, which may - else null.
function navContextUser(ctx: Ctx)
{
    for (const scope of ['project', 'local', 'user'])
    {
        const regs = mcp.registrationsAt({ scope, mcpFile: ctx.mcpFile, accountFile: ctx.accountFile, projectRoot: ctx.projectRoot });
        if (regs.state === 'unreadable') return `a ${scope}-scope registration in ${regs.file}, which could not be read,`;
        const name = Object.keys(regs.servers).find((n) => JSON.stringify(regs.servers[n]).includes(NAV_CONTEXT));
        if (name) return `the ${scope}-scope registration ${name}`;
    }
    return null;
}

// THE UNINSTALL ORDER (uninstall.js holds the decisions): plugin rows, then .mcp.json and the local- and
// user-scope registrations, then the settings entries, then the copies, then the stamp - last, and only
// when nothing failed.
function runUninstall({ stamp, dataInfo, projectRoot, claudeDir, configDir, accountFile, accountUnread, backupDirs, env, hasClaude, claudeBroken, cli, readRaw, readMarkets, instructionsSeed = '', log, note, err, failures }: UninstallOptions): number
{
    const { file, ledger } = stamp;
    const raw = stampLayer.readStampScope(file).toLowerCase();
    const scope = raw === 'global' ? 'user' : ENUMS.scope.values.includes(raw) ? raw : 'project';
    log(`action: uninstall [scope=${scope}, account=${configDir}]`);
    // Review finding 3: a listing that did not answer is no empty list - acted on, it removes no plugin
    // row and then deletes the stamp that lists them. Refused before any change, so a retry finishes.
    const before = new Set(mcp.accountBackups(backupDirs).map((b) => b.file));
    const rawList = hasClaude ? readRaw() : '';
    // Review 2.1.6 m3: the stack's local- and user-scope registrations live in the account file, and a claude call that
    // met it corrupt - this listing read, or a command's source step before the installer - moved them into the CLI's
    // backup. Removing nothing and deleting the stamp would leave them with no record once a copy is put back, so the run
    // refuses before any change, naming the backup: the account file unreadable at its start, or replaced since the stamp
    // - and in both, only while it holds none of the registrations the ledger records (re-verify N1: a copy put back, as
    // the CLI's own notice advises, ends the refusal).
    const made = accountUnread ? mcp.accountBackups(backupDirs).filter((b) => !before.has(b.file)).pop() : null;
    const noneHeld = (at: string, rows: Record<string, unknown>) => { const held = mcp.registrationsAt({ scope: at, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }).servers; return !Object.keys(rows).some((n) => Object.hasOwn(held, n)); };
    const stamped = stampLayer.readInstalledAt(file);
    const lostAt = Object.entries(ledger.mcpAt || {}).filter(([at, rows]) => Object.keys(rows).length && noneHeld(at, rows))
        .map(([at, rows]) => [at, mcp.accountLoss({ backups: mcp.accountBackups(backupDirs), stamped, recorded: rows, held: {}, entry: false })] as const)
        .filter(([, loss]) => loss.backup);
    const backup = made ? made.file : lostAt[0]?.[1].backup ?? '';
    const lostLine = () =>
    {
        const at = Number((/\.(\d+)$/.exec(backup) || [])[1]);
        const good = mcp.accountBackups(backupDirs, 'good').filter((b) => b.ms < at).pop();
        err(`error: ${accountFile} ${made ? 'could not be read' : 'was replaced since the last run'} - the claude CLI kept the old one as ${backup}, and the stack's local- and user-scope registrations are in it; nothing was removed - put a whole copy back over ${accountFile} (that one fixed${good ? `, or the CLI's last good copy ${good.file}` : ''}), or run /alfred-code:update, which drops the record of the registrations it no longer holds, then run uninstall again\n`);
    };
    if (hasClaude && !listingRead(rawList))
    {
        err('error: `claude plugin list --json` did not answer with a plugin listing, so the stack\'s plugin rows cannot be told apart - nothing was removed; fix what that command prints, then run uninstall again\n');
        if (backup) lostLine();
        return 1;
    }
    if (backup) { lostLine(); return 1; }
    // workspace.json: a record the release below would write that reads garbage holds uninstall back before any change -
    // run past it, a garbage child would be filed as stale and a garbage parent fail after the files were removed.
    const garbled = workspace.garbageOnLeave({ projectRoot, env, dataRoot: dataInfo.root });
    if (garbled.length)
    {
        for (const rel of garbled) err(`error: ${rel} is not valid JSON - the workspace links it records cannot be released; nothing was removed - fix it by hand, then run uninstall again\n`);
        return 1;
    }
    if (hasClaude)
    {
        const market = marketOf({ listing: plugins.parsePluginList(rawList, projectRoot, { byMarketplace: true }), marketplaces: readMarkets(), env }).key;
        const manifest = loadManifest(path.join(import.meta.dirname, '..', '..'));
        uninstallLayer.removePlugins({
            rows: plugins.parsePluginList(rawList, projectRoot, { everyScope: true }), market, scope,
            thirdParty: [...manifest.catalogs.plugins, ...CORE_DEP_PLUGINS], foreign: plugins.foreignEntries(path.join(import.meta.dirname, '..', '..')), cli, log, note,
        });
        // Never the bare form: with no --scope the CLI removes the declaration from EVERY scope and uninstalls every
        // plugin installed from it (a session ran it and lost four plugins other projects used - 2026-10-06 report).
        log(`  the marketplace registration is the account's, kept for other projects: claude plugin marketplace remove ${market} --scope user (once no project uses it - without --scope it is removed at every scope and every plugin installed from it goes too)`);
    }
    else if (!claudeBroken) note('the claude CLI is not on PATH - no plugin row was removed; run uninstall again where it is');
    const { removed } = mcp.removeManagedMcp({ mcpFile: path.join(projectRoot, '.mcp.json'), managed: ledger.mcp || {}, log, note });
    uninstallLayer.removeScopedMcp({
        mcpAt: ledger.mcpAt || {}, cli, log, note,
        readAt: (scope) => mcp.registrationsAt({ scope, mcpFile: path.join(projectRoot, '.mcp.json'), accountFile, projectRoot }),
    });
    // The deniedMcpServers entries the stack wrote to switch a broader-scope server off here (the stamp's mcp-denied:
    // line) go with it - a row of the user's own shape stays.
    for (const at of ['local', 'project'])
    {
        const names = stampLayer.readMcpDenied(file).filter((e) => e.scope === at).map((e) => e.name);
        if (names.length) settings.applyMcpDeny({ file: path.join(claudeDir, at === 'local' ? 'settings.local.json' : 'settings.json'), lift: names, log, note });
    }
    // The folder the data is in, read before the settings pass removes the key that named it. Uninstall never moves the
    // user's data, and with the key and the stamp gone no later run would know a folder outside `.alfred`.
    const keptRoot = dataInfo.root;
    for (const r of dataInfo.sources) log(`data root: ${r} is left where it is - a later install uses .alfred`);
    // F26: the docs root the generated rules name - read before removeManagedFiles takes the docs-root rule it reads.
    const docsPath = copy.stampedDocsRoot(projectRoot) || `${keptRoot}/docs`;
    // An earlier release's D2 copies stay as the user's registrations (spec D8): only their record goes.
    const copied = Object.keys((ledger.workspaceMcp || {}).local || {}).sort();
    if (copied.length) log(`  ${workspace.keptCopiesLine(copied)}`);
    fs.rmSync(path.join(projectRoot, ...keptRoot.split('/'), 'state', 'workspace-mcp.json'), { force: true });
    liftMemorySwitchOff({ sourceDir: path.join(import.meta.dirname, '..', '..'), stampFile: file, claudeDir, scope, ledger, log, note });
    // Workspace layering (spec 2.6): a parent's children read as standalone, each keeping the values it read from here
    // (D5) - so before the settings pass below takes this project's seeds out of its `.variables`.
    workspace.releaseChildren({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    settings.removeManagedSettings({ claudeDir, ledger, shippedDeny: SHIPPED_DENY, mcpRemoved: removed, scope, log, note,
        variablesFile: variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot }) });
    modes.remove({ projectRoot, log });
    const homeDir = (k: Kind) => links.homeOf(projectRoot, k, { write: false }).dir;
    links.removeLinks({ projectRoot, record: stampLayer.readLinks(file), log });
    uninstallLayer.removeManagedFiles({ claudeDir, skillsDir: homeDir('skills'), agentsDir: homeDir('agents'), library: stampLayer.readLibrary(file) || {}, files: ledger.files || {}, instructionsKind: stampLayer.readInstructionsFile(file), seed: instructionsSeed, log });
    uninstallLayer.removeAgentFolders({ projectRoot, claudeDir, created: stampLayer.readCreatedDirs(file), log });
    nativeRules.removeNative({ projectRoot, log });
    uninstallLayer.removeGeneratedRules({ claudeDir, projectRoot, sourceDir: path.join(import.meta.dirname, '..', '..'), docsPath, log });
    toolIgnoresLayer.removeToolIgnores({ projectRoot, record: stampLayer.readToolIgnores(file), log, note });
    uninstallLayer.removeSessionStatus({ projectRoot, dataRoot: keptRoot, log, note });
    // A child leaves its parent, and D5's account key goes with the last project on the account that records it. This
    // project's own file sits under the root the reader found (`keptRoot`).
    workspace.leaveParent({ projectRoot, env, dataRoot: keptRoot, log: (m) => log(`  ${m}`), note });
    for (const line of workspace.olderProjectLines({ conversions: workspace.takeConversions(), release: releaseVersion(path.join(import.meta.dirname, '..', '..')), compare: compareVersions, env })) log(`  ${line}`);
    const accountHash = ((ledger.account || {})['settings.json'] || {})[workspace.INSTRUCTION_KEY];
    if (accountHash) dropAccountKey({ projectRoot, configDir, accountFile, hash: accountHash, log, note });
    const stillOff = ['settings.json', 'settings.local.json'].filter((n) => (readJson(path.join(claudeDir, n)) || {}).autoMemoryEnabled === false);
    // Docs memory (P3): the folder is the user's lessons, kept whole; with the row gone Claude Code reads its default place.
    const memoryAt = path.resolve(projectRoot, docsPath, 'memory');
    const memoryKept = layout.memoryFiles(memoryAt).length ? `, the docs memory ${path.relative(projectRoot, memoryAt).split(path.sep).join('/')}/ (Claude Code reads its default place again)` : '';
    // R169 (burn-down 2026-11-04): a .variables still holding the user's own values after the stack's rows went is named.
    const varsLeft = Object.keys((layout.readDotenv(variables.fileOf(projectRoot, { env: {}, dataRoot: keptRoot })) || {}).values || {}).length;
    const varsKept = varsLeft ? `, ${keptRoot}/.variables (${varsLeft} of your keys - nothing reads them once the stack is gone)` : '';
    log(`  kept, yours or your data: the instruction file (AGENTS.md or CLAUDE.md) if you filled it in or kept it, and the data root ${keptRoot}/ - the docs${memoryKept}${varsKept}, and whatever an earlier release's servers left there${stillOff.length ? `; autoMemoryEnabled: false stays in ${stillOff.join(' and ')} - yours, so Claude's own memory stays off until you remove it` : ''}`);
    if (failures()) { log(`  stamp kept - ${path.basename(file)} still lists what is left; run uninstall again to finish`); return 0; }
    fs.rmSync(file, { force: true });
    log(`  stamp removed: ${path.basename(file)} - every item the ledger listed is gone, or named above as kept`);
    try { if (!fs.readdirSync(claudeDir).length) fs.rmdirSync(claudeDir); } catch { /* the project's own .claude stays */ }
    return 0;
}

// D5's key at uninstall: removed at its hash only while no other project the account file lists records it. An account
// file that cannot be read tells no other holder apart, so the key stays and the line names the way to take it later.
function dropAccountKey({ projectRoot, configDir, accountFile, hash, log, note }: { projectRoot: string, configDir: string, accountFile: string, hash: string, log: Log, note: Log }): void
{
    const held = workspace.lastHolder({ accountFile, projectRoot });
    if (held.state === 'unreadable')
    {
        log(`  !! workspace: the account's instructionFiles key kept - ${accountFile} could not be read, so the other projects that record it cannot be told; once none does, remove ${workspace.INSTRUCTION_KEY} from ${path.join(configDir, 'settings.json')}, or run workspace.js account-instructions --root ${projectRoot} --remove --hash ${hash} from the Alfred Code snapshot`);
        return;
    }
    if (!held.last)
    {
        const roots = held.others.map((f) => path.dirname(path.dirname(f)));
        log(`  workspace: the account's instructionFiles key kept - ${roots.length} other project${roots.length === 1 ? ' still records' : 's still record'} it: ${roots.join(', ')}`);
        return;
    }
    const r = workspace.removeAccountInstructions({ configDir, hash });
    if (r.removed) log("  workspace: the account's instructionFiles key removed - no other project records it");
    else if (r.why !== undefined && /not valid JSON|could not be written/.test(r.why)) note(`workspace: the account's instructionFiles key was not removed - ${r.why}`);
    else if (r.why !== 'absent') log(`  workspace: the account's instructionFiles key kept - ${r.why}`);
}

function summarise(ctx: Ctx, failures: number): void
{
    const hookFiles = new Set(ctx.lists.hooks.map((e) => e.split('::')[0]));
    let line = `  installed/refreshed this run - skills=${ctx.lists.skills.length}, plugins=${ctx.lists.plugins.length}`
        + `, hooks=${hookFiles.size}, agents=${ctx.lists.agents.length}, rules=${ctx.lists.rules.length}`;
    line += ctx.args.keepPins ? '; keep-pins=on' : '; keep-pins=off (agent model/effort pins reset to catalog defaults)';
    ctx.log(line);
    // D5's skew line: a teammate's older core reads the settings env alone.
    if (ctx.variablesMoved && ctx.args.scope !== 'local')
        ctx.log(`  variables: ${ctx.variablesMoved} keys moved to ${ctx.dataInfo.root}/.variables - a teammate on 2.12.0 or older reads none of them until they update; a downgrade needs them put back in .claude/settings.json by hand`);
    if (failures) ctx.log(`  ${failures} step(s) reported a failure above - the rest of the run completed`);
}

// --- small readers ---------------------------------------------------------

// The stamp's picked lines, `name@home` - the home is what tells a later read-back that an item
// MOVED rather than left with an entry the user removed. An extra has no home and stays plain.
function stampPickLists(lists: Lists, picks: Set<string> | null, carried: PickLists | null = null): PickLists
{
    const place = placement();
    const pickLine = (kind: Kind, line: string): string[] => lists[kind].map(selection.CATEGORY[kind].name)
        .filter((name: string) => !picks || picks.has(`${line} ${name}`))
        .map((name: string) => { const home = homeOf(place, kind, name); return home ? `${name}@${home}` : name; })
        .concat(carried ? carried[kind] : []);
    return { skills: pickLine('skills', 'skill'), agents: pickLine('agents', 'agent') };
}

function readStampHooks(file: string | null | undefined)
{
    if (!file) return [];
    try { return ((/^shipped-hooks: (.*)$/m.exec(fs.readFileSync(file, 'utf8')) || [])[1] ?? '').split(',').filter(Boolean); }
    catch { return []; }
}

export function releaseVersion(sourceDir: string): string
{
    try { return JSON.parse(fs.readFileSync(path.join(sourceDir, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''; }
    catch { return ''; }
}

// What a --drop did to the plugin set: the entries it took out (disabled later, dependents first),
// and every dropped skill an entry the project still needs goes on carrying - reported, since no
// setting can unload a plugin skill (spike S2).
function droppedByDrop({ kept, closed, stackListing, sourceDir, drop, routes, market, log }: DroppedByDropOptions)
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

const pinFiles = (ctx: Ctx) => pinsLayer.pinFiles({
    projectRoot: ctx.projectRoot, skillsDir: ctx.skillsDir, agentsDir: ctx.agentsDir,
    agents: ctx.lists.agents, skills: ctx.lists.skills,
});

// The plugin route's closure, from the snapshot's selection-plugins.js over this run's picks; the selection file's temp folder goes on every path.
export function runSelectionPlugins(ctx: Pick<Ctx, 'routes' | 'market' | 'projectRoot' | 'env'> & { source: Pick<Resolved, 'dir'>, lists: Pick<Lists, 'skills' | 'agents'>, rt: Pick<Rt, 'runNode' | 'lines'> })
{
    const script = path.join(ctx.source.dir, 'scripts', 'selection-plugins.js');
    if (!fs.existsSync(script)) throw new Error('selection-plugins.js is not in this source');
    const lines = plugins.selectionLines({
        routes: ctx.routes, skills: ctx.lists.skills, agents: ctx.lists.agents,
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-sel-'));
    try
    {
        const file = path.join(dir, 'selection.txt');
        fs.writeFileSync(file, `${lines.join('\n')}\n`);
        const entries = ctx.rt.runNode(script, ['--selection', file, '--marketplace', ctx.market], { cwd: ctx.projectRoot, env: ctx.env });
        if (!entries.ok) throw new Error(`plugin set not computed (${entries.stderr.split('\n')[0]})`);
        const copyList = ctx.rt.runNode(script, ['--selection', file, '--copy', '--marketplace', ctx.market], { cwd: ctx.projectRoot, env: ctx.env });
        return { entries: ctx.rt.lines(entries.stdout), copy: ctx.rt.lines(copyList.stdout) };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (IS_MAIN) Promise.resolve().then(() =>
{
    blockingStdio();
    process.exitCode = main(process.argv.slice(2), process.env, {
        out: (s: string) => process.stdout.write(s),
        err: (s: string) => process.stderr.write(s),
    });
}).catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`); process.exit(1); });

