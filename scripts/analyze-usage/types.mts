// the shapes the analyzer reads and builds: the transcript rows, the ledgers, and the stats made from them.

import type { ClaimResult } from '../conformance.mts';
import type { UsageScope } from '../usage-scope.mts';

export type Dict<T> = Record<string, T>;
export interface TimeWindow { from: number | null; to: number | null; fromStr: string | null | undefined; toStr: string | null | undefined }
export interface Pending { name: string; chars: number; images?: number }
export interface ToolInfo { name: string; readTarget?: string; buildDir?: boolean; reread?: boolean; skill?: string; check?: CheckKind; scoped?: boolean | undefined; rmVerifyTail?: boolean; label?: string; questions?: AskQuestion[] }
export interface DocTouchState { r: boolean; w: boolean; c: boolean; p: string }
export type CheckKind = 'test' | 'build' | 'lint' | 'ci';
export interface CheckHit { kind: CheckKind; scoped?: boolean | undefined }
export interface CommandHead { code: string; shell: string; sepBefore: string }
export type Bindings = Map<string, string>;
export interface PriceRates { input: number; cache_write_5m: number; cache_write_1h: number; cache_read: number; output: number; fast?: { input: number; output: number } }
export interface PriceRow extends PriceRates { id: string; long_prompt?: PriceRates & { over: number } }
export interface PriceFile { models: PriceRow[]; fetched?: string; source?: string }
export type PriceTableState = { table: PriceFile; byId: Map<string, PriceRow>; error?: undefined } | { error: string };
export interface MsgRec { model: string | undefined; skill: string | null; carried: boolean; foreign: boolean; u: { in: number; cc: number; cr: number; out: number }; split: boolean; c1h: number; fast: boolean }
export interface Tally { input: number; cacheCreate: number; cacheRead: number; output: number; msgs: number }
export interface Usage { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number } | null; speed?: string }
export interface AskQuestion { question?: string; options?: { label?: string }[]; multiSelect?: boolean }
export interface ToolInput {
  file_path?: string; notebook_path?: string; command?: string; skill?: string; name?: string; description?: string; subagent_type?: string; subagentType?: string;
  pattern?: string; query?: string; new_string?: string; content?: string; edits?: ({ new_string?: string } | null)[]; questions?: AskQuestion[];
}
export interface Block {
  type?: string; text?: string; id?: string; name?: string; input?: ToolInput; tool_use_id?: string; content?: string | Block[]; is_error?: boolean;
}
export type ToolUseBlock = Block & { name: string; id: string };
interface Message { id?: string; model?: string; usage?: Usage; content?: string | Block[]; stop_reason?: string }
interface AttachmentFile { path?: string; type?: string; content?: string; uri?: string }
export interface Attachment {
  type?: string; timestamp?: string; commandMode?: string; humanTurn?: boolean; origin?: { kind?: string }; prompt?: string | Block[]; files?: AttachmentFile[];
  names?: string[]; content?: string | string[]; addedTypes?: string[]; removedTypes?: string[]; skills?: { name?: string; content?: string; path?: string }[];
  command?: string; blockingError?: { command?: string } | string; timedOut?: boolean; durationMs?: number | string; timeoutMs?: number | string | null;
  hookEvent?: string; hookName?: string; toolUseID?: string; stdout?: string; displayPath?: string; path?: string;
}
export interface ModelUsage { thinkingTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; inputTokens?: number; outputTokens?: number }
interface CompactMetadata { preTokens?: number; preCompactTokens?: number; postTokens?: number; postCompactTokens?: number; durationMs?: number; duration?: number; trigger?: string }
export type Row = {
  type?: string; session_id?: string; sessionId?: string; message?: Message; timestamp?: string; attachments?: (Attachment | string | null)[]; attachment?: Attachment;
  cwd?: string; version?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; isApiErrorMessage?: boolean;
  compactMetadata?: CompactMetadata; modelUsage?: Dict<ModelUsage | null>; totalCostUSD?: number; attributionSkill?: string; sourceToolUseID?: string;
  toolUseResult?: { answers?: Dict<unknown> | null } | null; toolDenialKind?: string; origin?: { kind?: string }; parentUuid?: string;
};

export interface DirEntry { name: string; isDirectory(): boolean; isFile(): boolean }
export interface SkillItem { name: string; file: string | null }
export interface AgentItem { name: string; file: string | null; skills: string[] }
export interface RuleItem { name: string; file: string | null; globs: string[]; alwaysOn: boolean; fromSession?: boolean }
export interface Stamp { version: string | null; sha: string | null; installed: string | null; file: string | null; fromBundle?: boolean }
export interface Inventory {
  dir: string | null; kind: string; why: string; skills: SkillItem[]; agents: AgentItem[]; rules: RuleItem[];
  plugins?: string[]; pluginNote?: string; stamp?: Stamp | null; drifted?: boolean;
}
export interface PluginLayers { skills: SkillItem[]; agents: AgentItem[]; from: string[] }
export type PluginEntry = { name?: string; skills?: string[]; agents?: string[]; commands?: unknown };

export interface InstallRecord { scope?: string; projectPath?: string; installedAt?: string; installPath?: string }
export interface PluginRow { name: string; agents: string[]; hookKeys: string[]; exts: string[]; records: { key: string; scope: string | null; projectPath: string | null; installedAt: string | null }[] }
export interface PluginReg { list: PluginRow[] | null; source: string; configDir: string | null; settings: Map<string, Dict<unknown> | null> }
export interface McpInv { names: string[] | null; source: string }
export interface UseRow { name: string; source: string; used: string; how: Dict<number>; firstTs: string | null; sessionsUsed: number; installedIn: number; alwaysOn?: boolean; globs?: string[]; onDisk?: boolean }
export interface UseShape { name: string; source: string; used: string; how: string[]; firstUse: string | null; installedIn: number; sessionsUsed: number; ofSessions: number; onDisk?: boolean }
export interface VintageRow { name: string; how: string; loadedChars: number | null; currentChars: number | null; file: string | null; verdict: string; ts: string | null }
export interface Vintage { stamp: Stamp | null; drifted: boolean; inventoryWhy: string; rows: VintageRow[] }
export interface InventoryAcc {
  plugins: PluginReg; sessions: number; invCache: Map<string, { inv: Inventory; mcp: McpInv }>; sources: Set<string>; mcpSources: Set<string>; vintage: Vintage | null;
  skills: Map<string, UseRow>; agents: Map<string, UseRow>; rules: Map<string, UseRow>; plugins_: Map<string, UseRow>; mcps: Map<string, UseRow>;
}
export interface NTs { n: number; firstTs: string | null }
interface LoadedBody { chars: number; headings: string; paras: string[]; path: string | null; ts: string | null; via: string | undefined }
export interface ToolCallIx { ts: string; tool: string | undefined; id: string | null; detail: string | null; resultTs: string | null }
export interface ToolStat {
  calls: number; resultChars: number; errors: number; firstTs: string | null; images?: number; rewrites?: number; hookBlocks?: number; declines?: number;
  rmVerifyTails?: number; errorTs?: string[]; rewriteErrors?: { ts: string | null; hooks: string[] }[];
}
interface McpStat { calls: number; resultChars: number; errors: number; tools: Dict<number>; firstTs: string | null; rejected?: number }
interface DocTouch { reads: number; writes: number; bashWrites?: number; bashWritesDenied?: number; cleared?: number; bashReads?: number; docsJs?: number }
interface CompactionEvent { ts: string | null; pre: number | null; post: number | null; dropped: number | null; durationMs: number | null; trigger: string | null; idle: boolean }
interface Spike { ts: string | undefined; delta: number; ctx: number; causes: string; kind?: string }
export interface Efficiency {
  cacheMisses: number; cacheMissTokens: number; expectedRebuilds: number; expectedRebuildTokens: number; cacheMissAt: { ts: string | null; reprocessed: number; recached: number }[];
  compactionRereads: { ts: string | null; candidates: number; files: number; chars: number }[];
  buildDirReads: { calls: number; chars: number; paths: Dict<number> };
  checks: { test: { calls: number; chars: number; scoped: number; whole: number }; build: { calls: number; chars: number }; lint: { calls: number; chars: number }; ci: { calls: number; chars: number } };
  commitsChecked: number; commitsUnchecked: (string | null)[]; greenClaims: number; unverifiedGreenClaims: (string | null)[]; greenClaimsInAsks: number;
  correctionStreaks: (string | null)[]; correctionTurns: number; correctionsSaved: number; correctionsUnsaved: (string | null)[]; longAnswered: number;
  finalAnswers: number; overBudget: number; longAnswers: number;
  navigation: { reads: number; located: number; symbolLocated: number; grepLocated: number; symbolCalls: number; grepCalls: number };
  checkLogReads?: number;
}
export type CostBlock = { usd: number; prefixUsd: number; byModel: Dict<number>; unpriced: Dict<number>; noSplitMsgs: number; fastMsgs: number; error?: undefined };
export type CostError = { error: string; usd?: undefined; prefixUsd?: undefined; byModel?: undefined; unpriced?: undefined; noSplitMsgs?: undefined; fastMsgs?: undefined };
export interface Stats {
  file: string; cwd: string | null; fileTouches: Dict<NTs>;
  ruleAttachments: Dict<{ records: number; shellNotices: number; loaderBlocks: number; firstTs: string | null }>;
  commandFirstTs: Dict<string | null>; availableSkills: string[] | null; availableAgents: string[] | null; loadedSkillBodies: Dict<LoadedBody>;
  slashSkillRuns: Dict<boolean>; forkPrefix: { rows: number; msgs: number; cacheRead: number; cacheCreate: number; output: number; toolCalls: number; sessionIds: string[] };
  costState: { cacheRead: number; cacheCreate: number; input: number; output: number } | null; toolCallIdx: ToolCallIx[]; total: Tally; byModel: Dict<Tally>;
  toolCalls: Dict<ToolStat>; skillInvocations: Dict<{ calls: number; injectedChars: number; firstTs: string | null }>;
  skillAttribution: Dict<{ msgs: number; output: number; cacheRead: number; carriedMsgs: number; companionMsgs?: number; companionOut?: number; maxCarryRun?: number }>;
  mcp: Dict<McpStat>; pluginMcp: Dict<{ calls: number; servers: Dict<number>; firstTs: string | null }>; hookCommands: Dict<NTs>; diagnostics: Dict<NTs>;
  agentDispatches: { id: string | undefined; desc: string | null; subagentType: string | null; ts: string | null }[]; docTouches: Dict<DocTouch>;
  styleRuleAttaches: number; styleInjections: number; userPrompts: number; compactions: number; compactionEvents: CompactionEvent[]; stopHookBlocks: number;
  harnessDenials: number; denialsByHook: Dict<number>; rewritesByHook: Dict<number>;
  hookTimeouts: Dict<{ timedOut: number; cancelled: number; maxMs: number; timeoutMs: number | null; events: Dict<number> }>;
  hookCancelsByCall: Dict<{ hook: string; ms: number | null; timedOut: boolean }[]>; topResults: { name: string; label: string; chars: number; ts: string | null; error: boolean }[];
  peakCtx: number; peakCtxAt: string | null; floorCtx: number; preloadedSkills: Dict<string | null>; firstMsgCtx: number; floorPromptChars: number;
  modelIdsFull: string[]; modelIdReminder: string | null; userInterrupts: number; lastInterruptTs: string | null; totalCostUSD: number | null; thinkingTokens: number;
  commandInvocations: Dict<number>; apiErrors: number; apiErrorEvents: { ts: string | null; ctx: number | null }[]; firstTs: string | null; lastTs: string | null;
  spikes: Spike[]; toolCallTs: string[]; skillTimeline: { ts: string | null; skill: string | null }[]; efficiency: Efficiency;
  gitCommits: number; prMerges: number; clearTs: string | null; ccVersion: string | null; unheldStopCandidates: { stopTs: string; userTs: string | null }[];
  unattributedDenials?: string[]; queuedPrompts?: number; instructionFiles?: { path: string; type: string | null; chars: number }[];
  anyFirstTs?: string; anyLastTs?: string; anyLastType?: string | null; imageCarryTok?: number; imageTok?: number; imagesMeasured?: number; imageResults?: number;
  cost: CostBlock | CostError; companionOf: Dict<string>; untranscribed?: { cacheRead: number; contexts: number | null; seatsCacheRead?: number };
  idleTail?: { from: string; to: string; rowType: string | null | undefined };
}
export type StatsBuilding = Omit<Stats, 'cost' | 'companionOf'>;
export interface EvidenceRow { id: string; status: string; count: unknown; why: string }
export interface Evidence { rows: EvidenceRow[]; collectedAt: string | null; error?: string; file?: string }
export type LedgerKind = 'tool-usage' | 'hook-blocks';
export interface LedgerRef { file: string; from: string }
export interface RunTally { ask: number; park: number; deny: number; unknown: number }
export interface LedgerDetail { branch?: string; outcome?: string; rule?: unknown; tests?: string; skill?: unknown; tool_use_id?: string; agent_type?: string; evidence?: string; phrase?: string }
export interface LedgerRow { hook?: string; mode?: string; kind?: string; detail?: LedgerDetail | null; ts?: string; run?: string; decision?: string; injected?: boolean; agent?: unknown; event?: string; tool?: string; reason?: string }
export type DoneGateRow = LedgerDetail & { ts: string | null };
export type DoneGate = { claims: number; ran: number; unrun: number; byRule: number; noTests: number; skillLoaded: number; inContext: number; missed: number };
export type RootCause = { streaks: number; beforeFix: number; inContext: number; preloaded: number; afterFix: number; missed: number; noFix: number; unmatched: number; intended: number; testFirstRed: number };
export type Correction = { turns: number; injected: number };
export type Rationalization = { closes: number; red: number; skipped: number; skipEdit: number; preExisting: number; unrelated: number; flaky: number; deferred: number };
export interface Probes { doneGate: DoneGate; rootCause: RootCause; correction: Correction; rationalization: Rationalization }
export interface HookBlockStat { blocks: number; reasons: Map<string, number>; events: Set<string>; tools: Set<string>; seat?: number }
export interface BlockLedger {
  rows: number; byHook: Dict<HookBlockStat>; firstTs: string | null; lastTs: string | null; rowTs: { ts: number; hook: string }[]; given: boolean;
  missing?: string; byRun?: Dict<RunTally>; decisionRows?: number; probes?: number; probeKinds?: Dict<number>; doneGateRows?: DoneGateRow[]; rootCauseRows?: LedgerDetail[];
  correction?: Correction; rationalization?: Rationalization; shellProbes?: Dict<{ rows: number }>; seatRows?: number; mainRows?: number; doneGate?: DoneGate; rootCause?: RootCause;
}
export type SettingsFile = { env?: Dict<unknown>; pluginConfigs?: Dict<{ options?: { hook_profile?: unknown } } | null> };
// One transcript of a session's seats, and the folder below the seats' own that holds it (a workflow's fan-out).
export interface SeatFile { file: string; group: string | null }
// What a run over a folder of sessions was asked for.
export interface RollupOptions {
  scope: UsageScope | null; target: string; window: TimeWindow | null; asJson: boolean; excludeWhy: ReadonlyMap<string, string>;
  blockDir: string | null | undefined; inventoryDir: string | null | undefined; pluginsFile: string | null | undefined;
}
export interface SeqStep { id: string | undefined; name: string; input: ToolInput; cwd: string | null; ts: string | null; error?: boolean }
export type CallRef = { ts: string; id?: string | null; tool?: string | undefined; detail?: string | null; resultTs?: string | null };
export interface JoinRow { ts: string; tool: string; id: string | null; detail: string | null; ms: number; used: boolean }
export interface AgentMeta { agentType?: string; description?: string; toolUseId?: string }
export interface AgentStats { id: string; group: string | null; meta: AgentMeta; stats: Stats }
export interface HookLogRow { tool?: string; ts?: string; tool_use_id?: string; detail?: string; version?: string }
export interface HookLog {
  rows: number; byTool: Dict<{ calls: number; details: Dict<number> }>; firstTs: string | null; lastTs: string | null;
  rowsIdx: { ts: string; tool: string; id: string | null; detail: string | null }[]; versions: Dict<{ rows: number; firstTs: string | null; lastTs: string | null }>;
}
export interface TypeGroup { n: number; tally: Tally; tools: Dict<number>; descs: string[]; wall: number; span: number; seatMs: number; intervals: [number, number][]; firstTs: string | null; lastTs: string | null; cost: number }

export type JoinMain = Pick<Stats, 'clearTs' | 'firstTs' | 'lastTs' | 'toolCallTs'> & Partial<Pick<Stats, 'toolCallIdx' | 'hookCancelsByCall'>>;
export type JoinLog = Pick<HookLog, 'rows' | 'firstTs' | 'lastTs'> & Partial<Pick<HookLog, 'rowsIdx'>>;
export interface ScoreRow { practice: string; measured: string; tests: string }

export type ReportSources = { evidence?: Evidence | null } & ({ ledgers: Dict<LedgerRef | null>; dir: string } | { ledgers?: undefined; dir?: string });
type ConformanceRow = ClaimResult & { claim: string; source: string; evidence: string[] | 'trace' };
type ConformanceDone = {
  rows: ConformanceRow[]; steps: { skill: string; step: string; windows: number; pass: number; fail: number; skip: number }[]; dataRoot: string | null | undefined;
  hookBlocks: string | null; window?: { from: string | null; to: string | null }; ms: number; error?: undefined;
};
export type Conformance = ConformanceDone | { error: string; ms: number };

export interface CheckResult {
  file: string; rows: { section: string; line: number; tok: string; text: string }[]; badLocators: { line: number; locator: string; text: string }[];
  verdicts: { line: number; text: string }[]; emptyClaims: { line: number; name: string; rows: number; at: number; text: string }[]; transcript: string | null; transcriptLines: number | null;
}
