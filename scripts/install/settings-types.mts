// The shapes the settings writer passes around.
import type { DenyRow, HookRow } from './stamp-command.mts';
import type { HooksOffInputs } from './hooks-off-types.mts';

export type Log = (line: string) => void;
/** an `env` block, or the values of a variables.json file */
export type Env = Record<string, unknown>;
export type HookCommand = { type?: string, command?: string, timeout?: number, async?: boolean | undefined, onFailure?: string | undefined, [key: string]: unknown };
export type HookGroup = { matcher?: string, hooks?: HookCommand[], [key: string]: unknown };
type Permissions = { deny?: string[], [key: string]: unknown };
/** a parsed settings file */
export type Settings = { env?: Env, hooks?: Record<string, HookGroup[]>, permissions?: Permissions, attribution?: Record<string, unknown>, worktree?: Record<string, unknown>, modelSettings?: Record<string, Record<string, unknown>>, skillOverrides?: Record<string, unknown>, deniedMcpServers?: unknown[], autoMemoryEnabled?: unknown, [key: string]: unknown };
export type SettingsRead = { data: Settings, existed: boolean, text: string | null };
/** `file::matcher::args`, or its parts */
export type HookSpecParts = { file?: string, matcher?: string, args?: string };
export type HookSpecRow = string | HookSpecParts;
export type HookCommandText = { command: string, legacy: string, older: string[] };
/** a hook spec as wireHooks reads it */
export type HookWire = HookCommandText & { matcher: string };
/** ledger rows, a key at the hash of its value */
export type Rows = Record<string, string>;
/** what the stamp records of the settings files */
export type LedgerRows = { env?: Record<string, Rows> | null | undefined, deny?: DenyRow[] | null | undefined, hooks?: HookRow[] | null | undefined, settings?: Record<string, Rows> | null | undefined };
export type Report = { remove(objectPath: string, key: unknown): void };
export type CatalogRow = { key: string, default?: unknown, written?: boolean, seed?: boolean, former_defaults?: unknown[] };
export type Migrations = { renames?: [string, string][], retired?: [string, string | null | undefined][], reseed?: [string, string, string][], offWith?: [string, string[], unknown[], string][], folds?: [string, string, string, string][] };
export type Renamed = { skills?: Record<string, string>, topics?: Record<string, string>, parts?: Record<string, string[]>, hooks?: Record<string, string>, agents?: Record<string, string> };
/** a flag's answer, or the docs-versioning decision */
export type Decision = { value?: string | null, why?: string, seed?: string | null, noRepo?: boolean, firm?: boolean, chain?: string | undefined };
export type DocsPathStep = { remove?: boolean, keep?: boolean, why?: string };
/** applyEnv's merge inputs: the installer's, plus the hash the ledger rows are made with */
export type HooksOffMergeInputs = HooksOffInputs & { hashOf: (value: string) => string };
export type Chain = { values: Env, ignored?: string[] };
export type Landing = { into: Env, lab: string, mine: boolean };
/** workspace-env.mts envPlan's answer for a joined child */
type ChildEnv = { memberEnv?: Env, copies?: string[], seeds?: string[], hooksOffDrop?: string[], ignored?: string[], linked?: boolean };
type WriteLedger = LedgerRows & { prior?: LedgerRows | null | undefined, shippedDeny?: string[] | undefined, releaseHooks?: HookSpecRow[] | undefined };
/** the settings files whose own value the skill listing budget's seed must not hide */
export type SkillBudgetHolders = { inherited?: unknown, account?: unknown };
/**
 * What the project's skills folder says about a name, once the run's prunes are done. `own`: the skill there is the
 * project's own, so the stack writes no key for it. `stays`: the skill is still on disk, so its key still switches it.
 * `had`: an earlier run installed the new skill, so an old value is not carried to it: a key the person deleted stays deleted.
 */
export type OnDisk = { own: (name: string) => boolean, stays: (name: string) => boolean, had?: (name: string) => boolean };
/** the rows a write leaves for the ledger */
type Managed = { file: string, env: Record<string, Rows>, deny: DenyRow[], hooks: HookRow[], settings: Record<string, Rows> };
export type WriteOptions = {
    file: string,
    hookSpecs?: HookSpecRow[],
    retiredHooks?: string[],
    denySpecs?: string[],
    retiredDeny?: string[],
    seatNames?: string[],
    mcpOff?: string[],
    dropEmptyApprovals?: boolean,
    catalog?: CatalogRow[],
    migrations?: Migrations,
    docsVersioning?: Decision | null | undefined,
    docsPath?: DocsPathStep | null | undefined,
    autoCompact?: Decision | null | undefined,
    memory?: Decision | null | undefined,
    agents?: Decision | null | undefined,
    agentsMine?: string | null | undefined,
    agentsTeam?: boolean | undefined,
    heldUnread?: boolean | undefined,
    hooksOff?: string[] | undefined,
    hooksAnswered?: boolean,
    hooksOffInputs?: HooksOffInputs | null | undefined,
    inheritedEnv?: Env | null | undefined,
    renamed?: Renamed | null | undefined,
    inheritedOverrides?: Record<string, unknown> | null | undefined,
    onDisk?: OnDisk | undefined,
    sharedFile?: string | null | undefined,
    attribution?: { inherited?: Record<string, unknown> | undefined } | null | undefined,
    worktreeBase?: { inherited?: unknown } | null | undefined,
    skillBudget?: SkillBudgetHolders | null | undefined,
    compactWindows?: unknown,
    ledger?: WriteLedger,
    variablesFile?: string | null | undefined,
    childEnv?: ChildEnv | null | undefined,
    keepOwn?: boolean,
    carried?: Env | undefined,
    routeKey?: string | null | undefined,
    log?: Log,
    note?: Log,
    report?: Report | null | undefined,
};
/** what writeSettings answers */
export type WriteResult = { written: boolean, refused: boolean, managed?: Managed, variablesMoved?: string[] };
