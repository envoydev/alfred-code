// The shapes the workspace layer passes between its parts.
import type fs from 'node:fs';
import type { WorkspaceRecord, WorkspaceView } from '../../stack/hooks/workspace-file.mts';
import type { inheritKept } from '../workspace-include/keep.mts';
import type * as runtime from './runtime.mts';
import type * as stamp from './stamp-command.mts';

export type Log = (line: string) => void;
export type Env = NodeJS.ProcessEnv;
export type Exec = typeof runtime.execCommand;
export type Ignore = { category: string, name: string };
// one folder of a chain, nearest first
export type Member = { root: string, rel: string, dataRoot: string, view: WorkspaceView };
// the chain above a project: its members nearest first, the line of a refused hop, the folder that ignores it
export type Chain = { members: Member[], notes: string[], ignoredBy: string | null };
export type LocatedOk = { root: string, dir: string, file: string, legacy: string, lock: string, why?: undefined };
// the record's places, or why a handed data root is refused
export type Located = LocatedOk | { why: string, root?: undefined, dir?: undefined, file?: undefined, legacy?: undefined, lock?: undefined };
// what the account settings hold under either instruction id
export type AccountSettings = { state: 'ok', values: unknown[], data?: Record<string, unknown> | null | undefined, text?: string | undefined } | { state: 'unreadable', values?: undefined, data?: undefined, text?: undefined };
export type WorkspaceRead = { file: string, state: 'ok' | 'absent' | 'garbage', source: 'json' | 'both' | 'legacy' | null, singular: boolean, record: WorkspaceRecord, view: WorkspaceView, problems: string[], why?: undefined } | { file: null, state: 'unreadable', source: null, singular?: undefined, record: WorkspaceRecord, view: WorkspaceView, problems: string[], why?: string | undefined };
export type SubtreeRow = { root: string, rel: string, depth: number, parentRel: string | null, state: 'ok' | 'gone' };
export type RefreshOptions = { projectRoot: string, env?: Env, log?: Log, warnUnignored?: (child: string, file: string) => void, maxDepth?: number, retryMs?: number, release?: string, compare?: (a: string, b: string) => number, aside?: Set<string> };
export type CheckLoadsOptions = { projectRoot: string, env?: Env, configDir?: string | undefined, claudeBin?: string, rt?: typeof runtime, now?: () => Date, managedFile?: string, platform?: NodeJS.Platform, rmTree?: (dir: string, options: fs.RmOptions) => void };
export type CheckLoadsResult = { state: string, misses: string[], why?: string, left?: string };
export type NoticeOptions = { scope: string, dataRoot?: string, before: unknown, after: unknown, value: string, source: string, seed: string, ownLine?: string | undefined, ledgerRow?: unknown, answered?: boolean | undefined, chain?: string | undefined, said?: string[], exec?: Exec };
export type WriteResult = { ok: true, view: WorkspaceView, wrote: boolean, changed: boolean, converted: boolean, why?: undefined } | { ok: false, why: string, view: WorkspaceView, wrote: false, changed: false, converted: false };
export type WriteOptions = { dataRoot?: string | null | undefined, runRoot?: string | undefined, plural?: boolean, log?: Log, now?: () => number, sleep?: (ms: number) => unknown, retryMs?: number, staleMs?: number };
export type Mutate = (record: WorkspaceRecord) => WorkspaceRecord | void;
// a record this process converted
export type Conversion = { root: string, record: WorkspaceRecord, own: boolean, runRoot: string };
// a stamped folder above the project
export type Parent = { root: string, rel: string };
export type JoinVerdict = { parent: null, ok: false, why?: undefined, by?: undefined } | { parent: Parent, ok: false, why: 'same-repo' | 'ignored' | 'not-a-checkout', by?: string } | { parent: Parent, ok: true, why?: undefined, by?: undefined };
export type RoleAnswer = { kind: 'unknown', asked: boolean } | { kind: 'child', rel: string, name: string | null, children: number, asked: boolean } | { kind: 'root', children: number, asked: boolean } | { kind: 'standalone', asked: boolean };
export type RoleQuestion = { case: string, rel: string | null, options: string[], answers: string[], why?: string };
// a parent's `--plan-out` JSON
export type PlanOut = { [key: string]: unknown, skills?: string[], agents?: string[], rules?: string[], hooks?: string[], mcps?: string[], plugins?: { name?: string, [key: string]: unknown }[], failures?: unknown, unreadable?: string[], blind?: boolean, root?: string };
// a plan file read, or why nothing can be inherited from it
export type PlanRead = { why: string, plan?: undefined } | { plan: PlanOut, why?: undefined };
export type EnvPlan = { linked: boolean, ignored: string[], copies: string[], seeds: string[], hooksOffDrop: string[], memberEnv: Record<string, string> };
// stamped folders above a project, nearest first
export type Ancestors = string[] & { ignored?: string | null, cut?: string[] };
// what `prepare` reads of the workspace
export type Prepared = { on: boolean, parent: Member | null, members: Member[], ignores: Ignore[], parentLines: string[] | null, ownPrior: string[] | null | undefined, fileRoot?: string | null | undefined, garbage?: boolean };
export type PrepareOptions = { projectRoot: string, env?: Env, args: { action?: string, printPlan?: boolean, parentPlan?: string }, sourceDir: string, rt?: typeof runtime, log?: Log, note?: Log, tmpDir?: string, dataRoot?: string | null | undefined, manifest?: { renamed?: Parameters<typeof inheritKept>[2], retired?: Parameters<typeof inheritKept>[3] } };
export type RecordWordOptions = { projectRoot: string, dataRoot?: string | null | undefined, parentLines: string[], ignores?: Ignore[], drops?: string[], adds?: string[], log?: Log };
// the workspace root's read row and the secret denies that go with it
// `why`: the settings file and rule above the child that left no read row
export type ReadRules = { allow: string[], deny: string[], why?: string };
// one settings file of a folder above the child (`dir`), parsed; null where it is there and cannot be read or parsed
export type RootSettings = { file: string, data: Record<string, unknown> | null, dir?: string };
// the child folder the read rows are built for, and what a `~/` rule starts at
export type ReadPlace = { child: string, home: string, platform: NodeJS.Platform };
// what the access rows read of the workspace
export type AccessView = { ignores?: Ignore[] | undefined, members?: (Pick<Member, 'root' | 'dataRoot'> & { view?: { ignores?: Ignore[] | undefined } | undefined })[] | undefined };
// the account file's local-scope entry of one folder, and its user-scope servers
export type LocalRegistrations = { state: 'ok' | 'unreadable' | 'ambiguous' | 'nokey', servers: Record<string, unknown>, keys: string[], user: Record<string, unknown> };
// the installer run's context, as far as this file reads it
export type Ctx = { projectRoot: string, claudeDir: string, env: Env, args: { action?: string, scope?: string }, configDir: string, source: { dir: string }, dataInfo: { root: string }, workspace?: Prepared | null | undefined, ledger?: Partial<NonNullable<ReturnType<typeof stamp.readLedger>>> | null | undefined, lists: Record<string, string[] | undefined> & { rules: string[] }, userAdds?: string[] | undefined, workspaceBlind?: boolean | undefined, localBad?: boolean | undefined, accountFile?: string | undefined, log: Log, note: Log, report?: import('./settings-types.mts').Report | null | undefined, ownPicks?: string[] | null | undefined, workspaceRows?: Record<string, string> | undefined, workspaceMcp?: { local: Record<string, string> } | null | undefined };
