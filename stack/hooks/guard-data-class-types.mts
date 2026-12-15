// guard-data-class-types.mts - the type aliases of the data-class guard.
// Moved out of guard-data-class-command.mts unchanged (file-splits plan, task A8); it holds only types.
export type PiiCounts = { emails: number, cards: number, ibans: number, phones: number, total: number };
export type SensitiveLists = { listed: string[], cleared: string[] };
export type SessionStores = { configDir: string, root: string, dataRoot: string };
export type DumpVerdict = { branch: string, why: string };
export type DocumentVerdict = { branch: string, kind: string };
export type EgressFindings = { paths: string[], names: string[], codeLines: number, any: boolean };
export type Alias = { token: string, rel: string };
export type RepoFound = { paths: string[], names: string[], aliases: Alias[], unjudged: boolean };
export type GitResult = { kind: string, stdout: string, status?: number | null };
type ToolInput = { file_path?: unknown, query?: unknown, url?: unknown, [field: string]: unknown };
type Payload = { tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined };
export type Prelude = typeof import('./hook-prelude.mts');
export type Ctx = { prelude: Prelude, payload: Payload, root: string };
// What the judges read of the prelude: the part switch and whether a person can answer. The ledger and the verdict take the whole Ctx.
export type JudgeCtx = Omit<Ctx, 'prelude'> & { prelude: Pick<Prelude, 'partOff' | 'canAsk'> };
export type Outcome = { mode: 'ask' | 'deny', text: string, branch: string, base: string, counts: Record<string, number> }
  | { mode: 'unjudged', branch: string, base: string, counts: Record<string, number> };
export type DumpFacts = { base?: unknown, ext?: unknown, bytes: number, tracked: boolean, head?: unknown };
