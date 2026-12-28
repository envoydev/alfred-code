// docs-session-types.mts - the types of docs-session-command.mts and of its parts: the hook's payload, the state files it keeps and the engine readers it takes.
// A part of docs-session-command.mts: types only, erased at load.
export type Docs = typeof import('./docs-command.mts');
export type Layout = typeof import('./layout.mts');
export type ShellReader = typeof import('./shell-writes.mts');
type GitOptions = import('child_process').ExecFileSyncOptionsWithBufferEncoding;
// The switchable parts of this hook.
export type Part = 'block' | 'gate' | 'ask';
type ToolEdit = { old_string?: string | undefined, new_string?: string | undefined, oldText?: string | undefined, newText?: string | undefined };
export type ToolInput = { command?: string | undefined, file_path?: string | undefined, path?: string | undefined, relative_path?: string | undefined, notebook_path?: string | undefined, content?: string | undefined, old_string?: string | undefined, new_string?: string | undefined, edits?: ToolEdit[] | undefined, message?: string | undefined, source?: string | undefined, destination?: string | undefined, dryRun?: boolean | undefined, run_in_background?: boolean | undefined, timeout?: unknown };
export type HookInput = { session_id?: string | undefined, agent_id?: string | undefined, agent_type?: string | undefined, hook_event_name?: string | undefined, tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, mcpTool?: string | undefined, cwd?: string | undefined, source?: string | undefined, transcript_path?: string | undefined, stop_hook_active?: boolean | undefined, last_assistant_message?: string | undefined, background_tasks?: ({ status?: unknown } | null)[] | undefined };
export type Snapshot = NonNullable<ReturnType<Docs['snapshot']>>;
// One write-capable shell run of an actor: when its call started, and when it ends (null: it outlives its call, so it lasts to the Stop).
export type RunSpan = { at: number, until: number | null };
// One actor's first-change record.
export type Gate = { consults: string[], holds: number, candidates: boolean, unmatched?: string[] };
export type SeatOut = { type: string, desc: string, agent?: string };
export type SeatScan = { at: number, out: Record<string, SeatOut> };
export type ScopeCache = { key: string, dead: number, witnesses: string[] };
// The session's own state file.
export type State = {
  consults: string[];
  holds: number;
  edits: number;
  asked: boolean;
  snapshot: Snapshot | null;
  gate?: Record<string, Gate>;
  candidates?: boolean;
  seatScan?: SeatScan;
  seatHeld?: string[];
  snapshotTries?: number;
  deferred?: number;
  scopes?: ScopeCache;
  memberHint?: boolean;
};
// One actor's state file, beside the session's.
export type AgentState = {
  snapshot: Snapshot | null;
  asked: string[];
  warned: string[];
  askedAt: string;
  blocked: boolean;
  answered: boolean;
  wrote?: string[];
  moved?: string[];
  root?: string;
  ran?: number;
  runs?: RunSpan[];
  sawBackground?: boolean;
  turnEnd?: number;
  via?: string;
};
export type Hit = { kind: string, files: string[], sections: string[], domain: string };
export type AskRow = { id: string, heading: string, file: string, first: string, hash?: string };
export type WarnRow = { id: string, heading: string, file: string, first: string };
export type Resolved = { warn: WarnRow, ask?: undefined } | { ask: AskRow, warn?: undefined } | null;
export type Owner = { member: { root: string, rel: string, key: string } | null, file: string, targets: string[], git: boolean } | null;
export type PreferencesSession = typeof import('./preferences-session-command.mts');
export type PlanStatusEngine = typeof import('./plan-status-command.mts');
export type DeadRow = { file: string, id: string, glob: string };
export type DeadScope = DeadRow & { matches: (file: string) => boolean };
export type PrefsReader = { deadScopes: (root: string) => { doc?: { file?: unknown } | null, id: string, glob: string }[], scopeOf: (glob: string) => { test: (file: string) => boolean }[], scopeWitnesses?: (root: string) => { file: string, id: string, glob: string, witness: string | null }[], scopeDocsKey?: (root: string) => string };
export type Prelude = typeof import('./hook-prelude.mts');
export type GitSafe = (argv: string[], opts?: GitOptions) => [string, string[], GitOptions];
