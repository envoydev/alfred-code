// guard-data-class-types.mts - the type aliases of the data-class guard.
export type PiiCounts = { emails: number, cards: number, ibans: number, phones: number, total: number };
export type { SensitiveLists } from './layout-sensitive.mts';
export type SessionStores = { configDir: string, root: string, dataRoot: string };
export type DumpVerdict = { branch: string, why: string };
export type DocumentVerdict = { branch: string, kind: string };
export type EgressFindings = { paths: string[], names: string[], codeLines: number, any: boolean };
export type Alias = { token: string, rel: string };
export type RepoFound = { paths: string[], names: string[], aliases: Alias[], unjudged: boolean };
// `done`: git ran and ended with `status`; `norepo`: git's fatal exit; `absent`: no git, or no such folder.
export type GitResult = { kind: 'done' | 'norepo' | 'absent' | 'timeout' | 'fail', stdout: string, status?: number | null };
type ToolInput = { file_path?: unknown, query?: unknown, url?: unknown, [field: string]: unknown };
type Payload = { tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined };
export type Prelude = typeof import('./hook-prelude.mts');
export type Ctx = { prelude: Prelude, payload: Payload, root: string };
// What the judges read of the prelude: the part switch and the mode a block gets. The ledger and the verdict take the whole Ctx.
export type JudgeCtx = Omit<Ctx, 'prelude'> & { prelude: Pick<Prelude, 'partOff' | 'guardMode'> };
// `file` is a dump whose text can be judged, `tokens` what a query holds of this project: each opens the judge of a harmless act.
export type Outcome = { mode: 'ask' | 'deny', text: string, branch: string, base: string, counts: Record<string, number>, file?: string | undefined, tokens?: string[] | undefined }
  | { mode: 'unjudged', branch: string, base: string, counts: Record<string, number> };
export type DumpFacts = { base?: unknown, ext?: unknown, bytes: number, tracked: boolean, head?: unknown };
