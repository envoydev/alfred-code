import { type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';

export type Env = NodeJS.ProcessEnv;
export type Payload = Record<string, unknown>;
export type Exec = (cmd: string, argv: string[], opts: ExecFileSyncOptionsWithStringEncoding) => string | Buffer;
export type Gate = () => unknown;
export type GitCall = [string, string[], ExecFileSyncOptionsWithStringEncoding];
export type WriteResult = 'skipped' | 'unchanged' | 'written';
// The members of each engine this file reads, and all a test's fake engine (`deps`) has to give.
export interface Layout
{
  dirKey: (p: string) => string;
  gitTopOf: (from: string) => string | null;
  worktreeMain: (top: string) => string | null;
  managedSettingsFile: () => string;
  modeFile: (root: string) => string;
  dataRoot: (env?: Env) => string;
  statsPath: (root: string, parts: string[], env?: Env) => string;
  statePath: (root: string, kind: string, name: string, env?: Env) => string;
  planOf: (file: string) => { shape: 'folder'; dir: string } | { shape: 'flat'; dir: null } | null;
  realpathOrSelf: (p: string) => string;
}
interface Prelude
{
  envOf?: (env: Env, suffix: string) => string | undefined;
  compactCause?: (p: Payload, env: Env) => unknown;
  autoRunFor?: (p: Payload, env: Env, flags: null) => unknown;
  unattended?: (p: Payload, env: Env) => unknown;
  scoringState?: (root: string, id: string, env: Env) => unknown;
  gitSafe?: (argv: string[], opts: ExecFileSyncOptionsWithStringEncoding) => GitCall;
  guardLevel?: (env: Env) => string;
  presenceOf?: (p: Payload, env: Env) => string;
}
interface Fresh
{
  use: (p: Payload) => void;
  sessionModelId: () => unknown;
  ctxThreshold: () => unknown;
  knownWindow: () => unknown;
  autoCompactWindow: () => unknown;
  COMPACT_INSTEAD: unknown;
  FRESH_OFF: unknown;
}
export interface HistoryEntry { branch?: unknown; plan?: unknown }
export interface OpenPlan { dir?: string; plan?: string; resume?: string }
interface History
{
  openPlan?: (root: string, branch: string, count: number) => unknown;
  historyCount: (value: string | undefined) => number;
  entryFor?: (root: string, id: string) => HistoryEntry | null;
}
interface PlanStatus { readStatus?: (dir: string) => { ok?: boolean; status?: { completedAt?: unknown } } | null }
export interface Engines { fresh: Fresh; prelude: Prelude; history: History; layout: Layout; planStatus: PlanStatus }
export type EngineName = keyof Engines;
// `deps` names what a test injects: any engine, the env, the clock, the uptime, the exec and the data root.
export interface DepsInput
{
  resolved?: boolean | undefined;
  env?: Env | undefined;
  clock?: (() => number) | undefined;
  uptime?: (() => number) | undefined;
  exec?: Exec | undefined;
  dataRoot?: string | undefined;
  fresh?: Fresh | null | undefined;
  prelude?: Prelude | null | undefined;
  history?: History | null | undefined;
  layout?: Layout | null | undefined;
  planStatus?: PlanStatus | null | undefined;
}
export interface Deps
{
  resolved: true;
  env: Env;
  clock: () => number;
  uptime: (() => number) | undefined;
  exec: Exec | undefined;
  dataRoot: string | undefined;
  readonly fresh: Fresh | null;
  readonly prelude: Prelude | null;
  readonly history: History | null;
  readonly layout: Layout | null;
  readonly planStatus: PlanStatus | null;
}
// `end` and `stall` ride along only in `level` mode (2026-12-13), so the default shape is the one the plan folder contract names.
export type ScorerField = { on: boolean; level: unknown; rounds: unknown; end?: 'level'; stall?: unknown };
export interface StatusFile
{
  schema: 1;
  session: string;
  fullContext: string;
  updatedAt: string;
  model: string | null;
  window: number | null;
  resumeAt: number | null;
  autoRun: boolean;
  scorer: Record<string, unknown> | null;
  autoCompact: { on: boolean; at: number | null } | null;
  handoffPrompt: string | null;
  plan: string | null;
}
export interface Fields { autoRun?: unknown; scorer?: unknown; handoffPrompt?: unknown; entry?: HistoryEntry | null | undefined; plan?: unknown }
export interface WriteOptions { when?: string; deps?: DepsInput | null; gate?: Gate | undefined; on?: unknown }
// One write: the payload, the file and what it holds, the fields so far and the gate. `upgrade`: the file is from before the
// `plan` key.
export interface Writing
{
  p: Payload;
  d: Deps;
  root: string | null;
  id: string;
  file: string;
  current: StatusFile | null;
  upgrade: boolean;
  fields: Fields;
  gate: Gate | undefined;
}
export interface RemoveOptions { except?: string; rootMinAgeMs?: number }
export interface RemoveResult { files: number; folders: string[]; lines: number; bases?: number; late?: number }
export interface ModesSource { autoRun?: unknown; scorer?: unknown; autoCompact?: unknown; guardLevel?: unknown; presence?: unknown }
// The bases of one git common dir, by their keys: the lines to drop from its exclude file and the ones a base still needs.
export interface ExcludeGroup { top: string; drop: Set<string>; keep: Set<string>; bases: string[] }
// One run of removeStatus: what it was asked, the clock it reads and what it took so far.
export interface Removal
{
  d: Deps;
  L: Layout;
  root: string;
  sweeping: boolean;
  except: string | null;
  minAge: number;
  uptime: () => number;
  out: RemoveResult;
}
// `managedFile` replaces the whole managed tier with that file and its drop-ins (a test's seam). `policy` also reads the
// MDM domain and the registry, which start a process: the installer asks for it, while a hook's gate keeps to files.
// `unread`: takes the name of each registry key whose read gave no answer (a timeout, no start), for a caller that must not read it as absent.
export type ManagedOptions = { managedFile?: string | undefined; policy?: boolean | undefined; unread?: string[] | undefined };
