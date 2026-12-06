#!/usr/bin/env node

// analyze-usage.js - offline token/tool consumption report for a Claude Code session.
//
// Why: hooks see WHO fired (instrument-tool-usage.js) but can never see tokens - token
// accounting lives per API message in the transcript JSONL Claude Code already writes.
// This script mines that transcript (plus the session's subagents/ directory) and emits
// the consumption report an agent-flow tuning pass needs: tokens by scope and model,
// exact per-dispatch subagent cost, skill/MCP/tool call+result volume, context-growth
// spikes, and an optional join against an instrument-tool-usage.js hook log.
//
// Usage:
//   node scripts/analyze-usage.js <session.jsonl>                  # full report for one session
//   node scripts/analyze-usage.js <projects-dir>                   # one-line rollup per session
//   node scripts/analyze-usage.js <session.jsonl> --hook-log <f>   # join a <data root>/statistics/tools-usage/<sid>.jsonl ledger
//   node scripts/analyze-usage.js <session.jsonl> --hook-blocks <d> # per-HOOK block counts from <data root>/statistics/hook-blocks/
//   node scripts/analyze-usage.js <session.jsonl> --json           # machine-readable dump
//   node scripts/analyze-usage.js <session.jsonl> --report-md      # markdown report skeleton (machine tables + FILL IN sections)
//   node scripts/analyze-usage.js <s.jsonl> --from <ISO> --to <ISO> # window one run inside a long session
//   node scripts/analyze-usage.js <s.jsonl> --docs-root <path>     # extra docs prefix when the docs sit outside <data root>/docs
//   node scripts/analyze-usage.js <s.jsonl> --inventory <.claude>  # the installed set the INVENTORY vs USE block scores
//   node scripts/analyze-usage.js <s.jsonl> --plugins <installed_plugins.json>  # the plugin inventory, when not this machine's
//   node scripts/analyze-usage.js <projects-dir> --exclude-session <id>  # leave a session out (the live one is left out already)
//   node scripts/analyze-usage.js <projects-dir> --turn-check-advice <root>  # ONE row when unchecked done claims pass 3 per 10 sessions
//   node scripts/analyze-usage.js --turn-check-advice .           # no folder: this project's own, derived from the cwd
//   node scripts/analyze-usage.js --scope                         # no folder: the projects and sessions a run here reads
//   node scripts/analyze-usage.js <s.jsonl> --report-md --out <file>  # write it, no shell redirect (the classifier denies those)
//   node scripts/analyze-usage.js --check-report <report-usage.md>  # every judgment number against this report's own machine tables
//   node scripts/analyze-usage.js <s.jsonl> --prices <file>        # price the cost row from another table than meta/model-prices.json
//   node scripts/analyze-usage.js <s.jsonl> --report-md --data-root <d>  # the state the Conformance claims read, when not data/ beside it
//   node scripts/analyze-usage.js <s.jsonl> --report-md --no-conformance  # leave the Conformance section out
//   node scripts/analyze-usage.js <s.jsonl> --report-md --receipt <collected.json>  # the bundle's receipt, not the one beside the transcript
//
// INVENTORY vs USE answers the complement of every consumption table: which installed skill,
// agent, rule, plugin and MCP server the session (or, in directory mode, the corpus) never
// touched. The installed set is read off disk - `--inventory`, else the transcript's own cwd's
// `.claude` when this machine has it, else the stack catalog beside this script, labeled as such.
//
// The headline health signal is ctx/msg (avg context re-sent per API call = input +
// cache-write + cache-read over msgs): high tool-result volume means noisy tools, but a
// high ctx/msg means carried-forward conversation - the cost driver windowing isolates.
//
// Transcripts live under ~/.claude/projects/<encoded-project-path>/: the main session is
// <session-id>.jsonl, its dispatched subagents under <session-id>/subagents/agent-*.jsonl
// (+ .meta.json with agentType/description/toolUseId). Facts this parser relies on,
// verified against real transcripts: one API response is split across several assistant
// lines that each repeat the same message.id with usage that is IDENTICAL (main session)
// or a PROGRESSIVE streaming snapshot (subagent files: output_tokens grows 4 -> 9579
// across lines) - so usage is folded as an elementwise max per message.id, never summed
// per line and never first-wins; tool_use ids are globally unique; assistant lines carry
// attributionSkill/attributionPlugin while a skill is active; result sizes are measured
// in chars and reported as ~tokens (chars/4) - approximate, oversized results may be
// offloaded to tool-results/ and undercount.

import fs, { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadManifest } from './install/manifest.mts';
import { parseJson } from './install/json-file.mts';
import { pluginsRoot } from '../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { usageScope, sessionsDirOf } from './usage-scope.mts';
import type { UsageScope } from './usage-scope.mts';

const ENTRY_FILE = fileURLToPath(new URL('./analyze-usage.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// ---------- the shapes of the transcript rows and of the stats the analyzer builds from them ----------

type Dict<T> = Record<string, T>;
interface TimeWindow { from: number | null; to: number | null; fromStr: string | null | undefined; toStr: string | null | undefined }
interface Pending { name: string; chars: number; images?: number }
interface ToolInfo { name: string; readTarget?: string; buildDir?: boolean; reread?: boolean; skill?: string; check?: CheckKind; scoped?: boolean | undefined; rmVerifyTail?: boolean; label?: string; questions?: AskQuestion[] }
interface DocTouchState { r: boolean; w: boolean; c: boolean; p: string }
type CheckKind = 'test' | 'build' | 'lint' | 'ci';
interface CheckHit { kind: CheckKind; scoped?: boolean | undefined }
interface CommandHead { code: string; shell: string; sepBefore: string }
type Bindings = Map<string, string>;
interface PriceRates { input: number; cache_write_5m: number; cache_write_1h: number; cache_read: number; output: number; fast?: { input: number; output: number } }
interface PriceRow extends PriceRates { id: string; long_prompt?: PriceRates & { over: number } }
interface PriceFile { models: PriceRow[]; fetched?: string; source?: string }
type PriceTableState = { table: PriceFile; byId: Map<string, PriceRow>; error?: undefined } | { error: string };
interface MsgRec { model: string | undefined; skill: string | null; carried: boolean; foreign: boolean; u: { in: number; cc: number; cr: number; out: number }; split: boolean; c1h: number; fast: boolean }
const errOf = (e: unknown): NodeJS.ErrnoException => e as NodeJS.ErrnoException;
interface Tally { input: number; cacheCreate: number; cacheRead: number; output: number; msgs: number }
interface Usage { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number; cache_creation?: { ephemeral_1h_input_tokens?: number } | null; speed?: string }
interface AskQuestion { question?: string; options?: { label?: string }[]; multiSelect?: boolean }
interface ToolInput {
  file_path?: string; notebook_path?: string; command?: string; skill?: string; name?: string; description?: string; subagent_type?: string; subagentType?: string;
  pattern?: string; query?: string; new_string?: string; content?: string; edits?: ({ new_string?: string } | null)[]; questions?: AskQuestion[];
}
interface Block {
  type?: string; text?: string; id?: string; name?: string; input?: ToolInput; tool_use_id?: string; content?: string | Block[]; is_error?: boolean;
}
type ToolUseBlock = Block & { name: string; id: string };
const isToolUse = (c: Block): c is ToolUseBlock => c.type === 'tool_use';
interface Message { id?: string; model?: string; usage?: Usage; content?: string | Block[]; stop_reason?: string }
interface AttachmentFile { path?: string; type?: string; content?: string; uri?: string }
interface Attachment {
  type?: string; timestamp?: string; commandMode?: string; humanTurn?: boolean; origin?: { kind?: string }; prompt?: string | Block[]; files?: AttachmentFile[];
  names?: string[]; content?: string | string[]; addedTypes?: string[]; removedTypes?: string[]; skills?: { name?: string; content?: string; path?: string }[];
  command?: string; blockingError?: { command?: string } | string; timedOut?: boolean; durationMs?: number | string; timeoutMs?: number | string | null;
  hookEvent?: string; hookName?: string; toolUseID?: string; stdout?: string; displayPath?: string; path?: string;
}
interface ModelUsage { thinkingTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; inputTokens?: number; outputTokens?: number }
interface CompactMetadata { preTokens?: number; preCompactTokens?: number; postTokens?: number; postCompactTokens?: number; durationMs?: number; duration?: number; trigger?: string }
type Row = {
  type?: string; session_id?: string; sessionId?: string; message?: Message; timestamp?: string; attachments?: (Attachment | string | null)[]; attachment?: Attachment;
  cwd?: string; version?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; isApiErrorMessage?: boolean;
  compactMetadata?: CompactMetadata; modelUsage?: Dict<ModelUsage | null>; totalCostUSD?: number; attributionSkill?: string; sourceToolUseID?: string;
  toolUseResult?: { answers?: Dict<unknown> | null } | null; toolDenialKind?: string; origin?: { kind?: string }; parentUuid?: string;
};

interface DirEntry { name: string; isDirectory(): boolean; isFile(): boolean }
interface SkillItem { name: string; file: string | null }
interface AgentItem { name: string; file: string | null; skills: string[] }
interface RuleItem { name: string; file: string | null; globs: string[]; alwaysOn: boolean; fromSession?: boolean }
interface Stamp { version: string | null; sha: string | null; installed: string | null; file: string | null; fromBundle?: boolean }
interface Inventory {
  dir: string | null; kind: string; why: string; skills: SkillItem[]; agents: AgentItem[]; rules: RuleItem[];
  plugins?: string[]; pluginNote?: string; stamp?: Stamp | null; drifted?: boolean;
}
interface PluginLayers { skills: SkillItem[]; agents: AgentItem[]; from: string[] }
type PluginEntry = { name?: string; skills?: string[]; agents?: string[]; commands?: unknown };
interface HookDef { command?: string; args?: unknown[]; statusMessage?: string }
interface HookGroup { hooks?: HookDef[] }
interface InstallRecord { scope?: string; projectPath?: string; installedAt?: string; installPath?: string }
interface PluginRow { name: string; agents: string[]; hookKeys: string[]; exts: string[]; records: { key: string; scope: string | null; projectPath: string | null; installedAt: string | null }[] }
interface PluginReg { list: PluginRow[] | null; source: string; configDir: string | null; settings: Map<string, Dict<unknown> | null> }
interface McpInv { names: string[] | null; source: string }
interface UseRow { name: string; source: string; used: string; how: Dict<number>; firstTs: string | null; sessionsUsed: number; installedIn: number; alwaysOn?: boolean; globs?: string[] }
interface UseShape { name: string; source: string; used: string; how: string[]; firstUse: string | null; installedIn: number; sessionsUsed: number; ofSessions: number }
interface VintageRow { name: string; how: string; loadedChars: number | null; currentChars: number | null; file: string | null; verdict: string; ts: string | null }
interface Vintage { stamp: Stamp | null; drifted: boolean; inventoryWhy: string; rows: VintageRow[] }
interface InventoryAcc {
  plugins: PluginReg; sessions: number; invCache: Map<string, { inv: Inventory; mcp: McpInv }>; sources: Set<string>; mcpSources: Set<string>; vintage: Vintage | null;
  skills: Map<string, UseRow>; agents: Map<string, UseRow>; rules: Map<string, UseRow>; plugins_: Map<string, UseRow>; mcps: Map<string, UseRow>;
}
type InventoryUse = ReturnType<typeof finishInventoryUse>;
interface NTs { n: number; firstTs: string | null }
interface TsCount { n: number; firstTs: string | null }
interface LoadedBody { chars: number; headings: string; paras: string[]; path: string | null; ts: string | null; via: string | undefined }
interface ToolCallIx { ts: string; tool: string | undefined; id: string | null; detail: string | null; resultTs: string | null }
interface ToolStat {
  calls: number; resultChars: number; errors: number; firstTs: string | null; images?: number; rewrites?: number; hookBlocks?: number; declines?: number;
  rmVerifyTails?: number; errorTs?: string[]; rewriteErrors?: { ts: string | null; hooks: string[] }[];
}
interface McpStat { calls: number; resultChars: number; errors: number; tools: Dict<number>; firstTs: string | null; rejected?: number }
interface DocTouch { reads: number; writes: number; bashWrites?: number; bashWritesDenied?: number; cleared?: number; bashReads?: number; docsJs?: number }
interface CompactionEvent { ts: string | null; pre: number | null; post: number | null; dropped: number | null; durationMs: number | null; trigger: string | null; idle: boolean }
interface Spike { ts: string | undefined; delta: number; ctx: number; causes: unknown; kind?: string }
interface Efficiency {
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
type CostBlock = { usd: number; prefixUsd: number; byModel: Dict<number>; unpriced: Dict<number>; noSplitMsgs: number; fastMsgs: number; error?: undefined };
type CostError = { error: string; usd?: undefined; prefixUsd?: undefined; byModel?: undefined; unpriced?: undefined; noSplitMsgs?: undefined; fastMsgs?: undefined };
interface Stats {
  file: string; cwd: string | null; fileTouches: Dict<TsCount>;
  ruleAttachments: Dict<{ records: number; shellNotices: number; loaderBlocks: number; firstTs: string | null }>;
  commandFirstTs: Dict<string | null>; availableSkills: string[] | null; availableAgents: string[] | null; loadedSkillBodies: Dict<LoadedBody>;
  slashSkillRuns: Dict<boolean>; forkPrefix: { rows: number; msgs: number; cacheRead: number; cacheCreate: number; output: number; toolCalls: number; sessionIds: string[] };
  costState: { cacheRead: number; cacheCreate: number; input: number; output: number } | null; toolCallIdx: ToolCallIx[]; total: Tally; byModel: Dict<Tally>;
  toolCalls: Dict<ToolStat>; skillInvocations: Dict<{ calls: number; injectedChars: number; firstTs: string | null }>;
  skillAttribution: Dict<{ msgs: number; output: number; cacheRead: number; carriedMsgs: number; companionMsgs?: number; companionOut?: number; maxCarryRun?: number }>;
  mcp: Dict<McpStat>; pluginMcp: Dict<{ calls: number; servers: Dict<number>; firstTs: string | null }>; hookCommands: Dict<TsCount>; diagnostics: Dict<TsCount>;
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
type StatsBuilding = Omit<Stats, 'cost' | 'companionOf'> & Partial<Pick<Stats, 'cost' | 'companionOf'>>;
interface EvidenceRow { id: string; status: string; count: unknown; why: string }
interface Evidence { rows: EvidenceRow[]; collectedAt: string | null; error?: string; file?: string }
type LedgerKind = 'tool-usage' | 'hook-blocks';
interface LedgerRef { file: string; from: string }
interface RunTally { ask: number; park: number; deny: number; unknown: number }
interface LedgerDetail { branch?: string; outcome?: string; rule?: unknown; tests?: string; skill?: unknown; tool_use_id?: string; agent_type?: string; evidence?: string; phrase?: string }
interface LedgerRow { hook?: string; mode?: string; kind?: string; detail?: LedgerDetail | null; ts?: string; run?: string; decision?: string; injected?: boolean; agent?: unknown; event?: string; tool?: string; reason?: string }
type DoneGateRow = LedgerDetail & { ts: string | null };
type DoneGate = { claims: number; ran: number; unrun: number; byRule: number; noTests: number; skillLoaded: number; inContext: number; missed: number };
type RootCause = { streaks: number; beforeFix: number; inContext: number; preloaded: number; afterFix: number; missed: number; noFix: number; unmatched: number; intended: number; testFirstRed: number };
type Correction = { turns: number; injected: number };
type Rationalization = { closes: number; red: number; skipped: number; skipEdit: number; preExisting: number; unrelated: number; flaky: number; deferred: number };
interface Probes { doneGate: DoneGate; rootCause: RootCause; correction: Correction; rationalization: Rationalization }
interface HookBlockStat { blocks: number; reasons: Map<string, number>; events: Set<string>; tools: Set<string>; seat?: number }
interface BlockLedger {
  rows: number; byHook: Dict<HookBlockStat>; firstTs: string | null; lastTs: string | null; rowTs: { ts: number; hook: string }[]; given: boolean;
  missing?: string; byRun?: Dict<RunTally>; decisionRows?: number; probes?: number; probeKinds?: Dict<number>; doneGateRows?: DoneGateRow[]; rootCauseRows?: LedgerDetail[];
  correction?: Correction; rationalization?: Rationalization; shellProbes?: Dict<{ rows: number }>; seatRows?: number; mainRows?: number; doneGate?: DoneGate; rootCause?: RootCause;
}
type SettingsFile = { env?: Dict<unknown>; pluginConfigs?: Dict<{ options?: { hook_profile?: unknown } } | null> };
interface SeqStep { id: string | undefined; name: string; input: ToolInput; cwd: string | null; ts: string | null; error?: boolean }
type CallRef = { ts: string; id?: string | null; tool?: string | undefined; detail?: string | null; resultTs?: string | null };
interface JoinRow { ts: string; tool: string; id: string | null; detail: string | null; ms: number; used: boolean }
interface AgentMeta { agentType?: string; description?: string; toolUseId?: string }
interface AgentStats { id: string; group: string | null; meta: AgentMeta; stats: Stats }
interface HookLogRow { tool?: string; ts?: string; tool_use_id?: string; detail?: string; version?: string }
interface HookLog {
  rows: number; byTool: Dict<{ calls: number; details: Dict<number> }>; firstTs: string | null; lastTs: string | null;
  rowsIdx: { ts: string; tool: string; id: string | null; detail: string | null }[]; versions: Dict<{ rows: number; firstTs: string | null; lastTs: string | null }>;
}
interface TypeGroup { n: number; tally: Tally; tools: Dict<number>; descs: string[]; wall: number; span: number; seatMs: number; intervals: [number, number][]; firstTs: string | null; lastTs: string | null; cost: number }

// ---------- small helpers ----------

const fmt = (n: number | null | undefined): string => {
  if (n == null) return '-';
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
};
const approxTok = (chars: number): number => Math.round(chars / 4);
const sharePct = (part: number, whole: number): string => `${((100 * part) / whole).toFixed(1)}%`;
const ACTIVITY_ROW_TYPES = new Set<string | undefined>(['user', 'assistant', 'system', 'attachment']);
// Claude Code's idle compaction (hook-prelude.mts idleByTiming): about an hour after the last reply, before the prompt
// cache expires - no context limit, so the report labels it and keeps it out of the session span.
const { idleByTiming, idleFloor, isIdleNotice, localOnlyRow } = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts')) as typeof import('../stack/hooks/hook-prelude.mts');
// The stack's orchestration flows and their phases (guard-fresh-session-start.js ORCHESTRATION, skills half): a Skill
// call of one of these opens a phase; any other skill loaded while one is open serves it.
// A plan's close stamp (U03): `Completed: <date>` opening a line, a list marker or bold allowed.
// PF1 flat plan - until 4.0.0: a single-file plan closes on its own Completed: line
const COMPLETED_STAMP_RE = /(?:^|\n)[ \t]*(?:[-*][ \t]+)?\**Completed:\**[ \t]*\S/;
// A COMMIT-GATE receipt with a probe of what ran (U03): habits-commit-checkpoint's `receipt.js commit ... --probe '<what
// ran>'`, run as `node "$R" commit` with R bound to it), or a hand-written receipt naming COMMIT-GATE beside a `--probe` /
// `probe:` value.
const RECEIPT_RE = /\bCOMMIT-GATE\b|\breceipt\.js\b|(?:^|[\s;&|(])node\s+\S+\s+commit\s/;
const RECEIPT_PROBE_RE = /--probe\s+(?:'([^']*)'|"([^"]*)"|(\S+))|(?:^|\\n|\n)probe:\s*([^\\\n]*)/;
// An MCP tool's own error body may say 'Blocked' or 'Do NOT retry' (usage audit 2026-11-19, bcb7d392: five 422 answers of
// one page-update tool counted as guard blocks, none with a ledger row): on an `mcp__` call only a hook's shape counts.
const MCP_TOOL_RE = /^mcp__/;
const HOOK_DENIAL_SHAPE_RE = /^\s*(?:\[[^\]]*\]\s*)?PreToolUse:[\w-]+ hook error:|hooks[\\/][\w.-]+\.js\b/;
const FLOW_SKILL_RE = /^(?:task-(?:solve|solve-cross|build-from-scratch|version-upgrade|design|verify-plan|implement|verify-code)|loop-[a-z-]+|capture-[a-z-]+|issue-diagnoser)$/;
const idleTailLine = (main: Stats): string => (main.idleTail ? `idle tail ${dur(Date.parse(main.idleTail.to) - Date.parse(main.idleTail.from))} after the last turn, to a \`${main.idleTail.rowType || '?'}\` row at ${main.idleTail.to} - not session time` : '');
// The session-start instruction files, largest first, and any rule loaded under both the old and the new name of a
// manifest rename (`renamed.rules`), which the session paid for twice.
function instructionsBreakdown(main: Stats) {
  const files = main.instructionFiles;
  if (!files || !files.length) return null;
  const name = (p: string): string => { const m = /\/\.claude\/rules\/(.+)$/.exec(p); return m ? m[1] ?? '' : p.split('/').slice(-2).join('/'); };
  const total = files.reduce((n, f) => n + f.chars, 0);
  const rows = files.slice().sort((a, b) => b.chars - a.chars).map((f) => ({ file: name(f.path), chars: f.chars }));
  let renamed: Record<string, string> = {};
  try { renamed = (loadManifest(path.join(import.meta.dirname, '..')).renamed || {}).rules || {}; } catch { renamed = {}; }
  const have = new Map(rows.map((r) => [r.file.replace(/\.md$/, ''), r]));
  const twice = Object.entries(renamed).filter(([o, n]) => have.has(o) && have.has(n)).map(([o, n]) => ({ old: `${o}.md`, now: `${n}.md`, chars: have.get(o)?.chars ?? 0 }));
  return { files: rows.length, chars: total, rows, twice, twiceChars: twice.reduce((n, t) => n + t.chars, 0) };
}
// The part of the floor that is the session's own opening prompt, when the floor is the first message (a later,
// smaller message - after a compaction - carries no such prompt). Null when it is not, or is under 1k tokens.
// The standing floor's share of the context the session SENT: floor x messages against every input-side token - cache
// read, cache write and uncached input, which is what each message's context is made of. Against cache-read alone, a
// short run whose first floor copy was a cache WRITE printed an impossible '~113% of cache-read' (audit 2026-10-11,
// session 11b595da: 76.3k x 4 msgs = 305.2k over 269.5k cache-read, with 55.9k of cache-write beside it).
function floorShare(main: Stats): number | null {
  const t: Partial<Tally> = main.total || {};
  const sent = (t.cacheRead || 0) + (t.cacheCreate || 0) + (t.input || 0);
  return sent && main.floorCtx ? Math.min(100, Math.round((100 * main.floorCtx * (t.msgs || 0)) / sent)) : null;
}

function floorPromptTok(main: Stats): number | null {
  if (!main.floorCtx || main.floorCtx !== main.firstMsgCtx) return null;
  const tok = approxTok(main.floorPromptChars || 0);
  return tok >= 1000 && tok < main.floorCtx ? tok : null;
}
const dur = (ms: number | null | undefined): string => {
  if (!ms || ms < 0) return '-';
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};
const pad = (s: unknown, w: number): string => String(s).length >= w ? String(s) : String(s) + ' '.repeat(w - String(s).length);
const rpad = (s: unknown, w: number): string => String(s).length >= w ? String(s) : ' '.repeat(w - String(s).length) + String(s);

// ---------- credential masking on every printed ARGUMENT ----------
// The report prints what a call ASKED FOR - the Bash command, a Grep pattern, a query - and a
// pattern that was a live token therefore reached the report, and through it the bundle written
// under the project's docs path (measured: one Grep pattern, one token). The shapes are the ones
// guard-secret-value.js judges by (kept identical), plus `glpat-`: the value is never printed,
// only its length, so a masked row still says a credential was in the argument.
const SECRET_SHAPE_G = /(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;
const PEM_PRIVATE_G = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g;
// The `detail` instrument-tool-usage.js writes for a call, derived from the call's own input the same way, so a ledger
// row that carries no tool_use_id (every row before the field) still joins by what it names: the skill, the server,
// the seat, the file's basename, the pattern, the Bash description or its verb. Masked the hook's way, cut at its cap.
function ledgerDetailOf(tool: string, input: ToolInput | null | undefined): string | null {
  const i: ToolInput = input || {};
  const hint = (v: unknown, cap = 60): string => String(v).replace(SECRET_SHAPE_G, '[redacted]').slice(0, cap);
  let d: string | null = null;
  if (tool === 'Skill') d = i.skill || i.name || null;
  else if (String(tool).startsWith('mcp__')) {
    const seg = String(tool).split('__')[1] || null;
    d = seg && seg.startsWith('plugin_') ? (seg.slice(7).split('_').slice(1).join('_') || seg) : seg;
  } else if (tool === 'Task' || tool === 'Agent') d = i.subagent_type || i.subagentType || (i.description ? hint(i.description) : null);
  else if (i.file_path) d = String(i.file_path).split(/[/\\]/).pop() ?? null;
  else if (i.pattern) d = hint(i.pattern);
  else if (tool === 'Bash') {
    if (i.description) d = hint(i.description);
    else {
      const tok = String(i.command || '').trim().split(/\s+/).filter(Boolean);
      const verb = tok[0] && /^[A-Za-z][\w.-]*$/.test(tok[0]) ? tok[0] : null;
      const sub = verb && tok[1] && /^[a-z][a-z0-9:._-]*$/.test(tok[1]) ? tok[1] : null;
      d = verb ? (sub ? `${verb} ${sub}` : verb) : null;
    }
  }
  return d == null ? null : hint(d, 200);
}
export const maskSecrets = (s: unknown): string => String(s == null ? '' : s)
  .replace(SECRET_SHAPE_G, (m) => `<redacted credential (${m.length} chars)>`)
  .replace(PEM_PRIVATE_G, '<redacted PEM private key>');

// ---------- the efficiency scorecard's classifiers ----------
// The scorecard measures each session against the practices the official Claude Code guidance and
// the stack's own audits agree on, as NUMBERS with denominators - the report judges them. Every
// classifier here is a measurement, never a gate: a hook grows a class only after these rows have
// shown its rate for a week.
// Prose as communication-reminder.js defines it (fences, tables, quotes, inline code stripped), so
// the analyzer counts what the hook would see.
// A PLUGIN server's tools are `mcp__plugin_<plugin>_<server>__<tool>`, so the segment between the
// double underscores is `plugin_<plugin>_<server>`. Server names carry no underscore, so dropping
// `plugin_<plugin>_` is one split; a bare `mcp__<server>__` row from a pre-1.0.0 transcript reads
// the same way, which is what keeps an old session comparable with a new one.
function mcpServerOf(toolName: string): string
{
    const seg = String(toolName).split('__')[1] || '?';
    return seg.startsWith('plugin_') ? (seg.slice(7).split('_').slice(1).join('_') || seg) : seg;
}

function proseOf(text: unknown): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s*>.*$/gm, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/\]\([^)\s]*\)/g, ']')
    .replace(/\s+/g, ' ')
    .trim();
}
// The answer budget as alfred-interaction states it (shared-rules.json `answer-budget`): at most 900 chars of prose, code,
// tables and command output exempt - proseOf strips them, as the rule counts. No hook enforces it, so this count is
// its one observable; the 1,800 count stays beside it for comparison with reports from before 2026-10-20.
const ANSWER_BUDGET = 900;
const LONG_ANSWER = 1800;   // twice the 900-char budget - the cap the answer hook's Stop half held until 2026-10-20
const STREAK_TURNS = 3, STREAK_SHORT = 200, STREAK_LONG = 1500;   // its correction-streak detector
// Its single-turn correction test, copied verbatim (shared-rules.json `correction-turn-test`): a
// short typed turn that follows an answer of any length and carries a correction marker - the
// turns the corrections-saved row counts.
// --- correction-turn test
const CORRECTION_STRONG_RE = /^\W*(?:no|nope|nah|wrong|incorrect|not (?:that|this|what|quite|like that|right|correct)|undo|revert|roll ?back)\b|(?:^|[.,;:!?]\s*|\b(?:but|and|please|pls|so|then|also|just)\s+)(?:do not|don'?t|dont|never|stop \w+ing)\b|\byou (?:did not|didn'?t|didnt|have not|haven'?t|havent|should not|shouldn'?t|forgot|missed|ignored|broke|skipped|removed|deleted|dropped|lost|said|told)\b|(?<!\b(?:explain|describe|tell me|show me|clarify|walk me through)\b[^.!?\n]{0,40})\bwhy (?:did |do |are |have |haven'?t |didn'?t |would |were )?you\b(?! (?:cannot|can'?t|can not|couldn'?t)\b)|\bi (?:said|asked|told you|meant|wanted|did not ask|didn'?t ask|never asked|already (?:said|told|asked))\b|\b(?:still|again) (?:there|broken|fail\w*|wrong|the same|red|happen\w*|error\w*|doesn'?t|does not|isn'?t|is not|not)\b|\bsame (?:error|issue|problem|bug)\b|\b(?:that'?s|that is|this is|it'?s|it is) (?:wrong|incorrect|not (?:right|correct|what|how|it))\b|\bnot what i\b|\bi (?:do not|don'?t|dont|did not|didn'?t) (?:want|need|like)\b|(?<!\b(?:because|cause|coz|cuz)\b[^.,!?\n]{0,40})(?:\b(?:does not|doesn'?t|did not|didn'?t) (?:fit|work|help|make sense)\b|\bnot working\b)|\b(?:too (?:long|much text|verbose|many words|complicated|complex)|a lot of text|less text|shorter|simpler|more concise)\b/i;
const CORRECTION_WEAK_RE = /^\W*but\b|^\W*(?:ok(?:ay)?|yes|yeah|fine|sure|good|right)\b\W*but\b|^\W*stop\b|\binstead\b|(?<!\b(?:what|which|how|whether|where|when|who|why)\b[^.,;:!?\n]{0,60})\b(?:it|this|that|they|these|those|there) should(?:n'?t| not| have| be| stay| use| go)\b/i;
function correctionMarker(text: unknown): string | null {
  const t = String(text || '').replace(/[‘’]/g, "'").trim();
  const m = t.match(CORRECTION_STRONG_RE) || (!t.includes('?') && t.match(CORRECTION_WEAK_RE));
  return m ? m[0].trim().slice(0, 40) : null;
}
// --- end correction-turn test
// The answers an AskUserQuestion result carries that match none of the offered labels - typed into the Other field.
// The structured toolUseResult first, else the text form `"Q"="A"`; a multi-select answer is its labels joined by ', '.
function typedAskAnswers(questions: AskQuestion[] | undefined, result: Row['toolUseResult'], text: string): string[] {
  let answers: Dict<unknown> | null = result && typeof result === 'object' && result.answers && typeof result.answers === 'object' ? result.answers : null;
  if (!answers) {
    answers = {};
    for (const m of String(text || '').replace(/\\"/g, '"').matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) answers[m[1] ?? ''] = m[2];
  }
  const out: string[] = [];
  for (const [q, a] of Object.entries(answers)) {
    const answer = String(a || '').trim();
    if (!answer) continue;
    const spec = (questions || []).find((x) => x && String(x.question || '').trim() === q.trim());
    const labels = new Set(((spec && spec.options) || []).map((x) => String((x && x.label) || '').trim()));
    const parts = spec && spec.multiSelect ? answer.split(/,\s*/) : [answer];
    if (labels.size && parts.every((x) => labels.has(x.trim()))) continue;
    out.push(answer);
  }
  return out;
}
// A correction counts as saved when a memory store follows within this many replies - the plugin
// route's name or a registration's (history plan, Gate G2).
const SAVE_WINDOW = 3;
const MEMORY_STORE_RE = /^mcp__(?:plugin_(?:alfred-)?memory_)?(?:alfred-)?memory__memory_store$/;
const CHECK_WINDOW = 40;    // tool calls a check may sit before a commit and still count as its check
// Build output, package trees, caches and lockfiles - a read there is a read of nothing the session
// wrote. `bin/` catches a script dir too, so the report prints the paths and the reader judges. The data
// root's server folders count (the default `.alfred`: serena's index and language servers, the browser
// profiles, a project memory database) - its docs do not.
const BUILD_DIR_RE = /(?:^|[\/\\])(?:node_modules|bin|obj|dist|coverage|TestResults|target|__pycache__|\.venv|venv|vendor|\.git|\.angular|\.nuget|\.serena|\.playwright|\.alfred-memory|\.alfred[\/\\](?:serena|browser)|\.next|\.nuxt|\.gradle|\.idea|\.vs)(?:[\/\\]|$)|(?:^|[\/\\])(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|packages\.lock\.json|Cargo\.lock|poetry\.lock|composer\.lock)$|\.(?:log|min\.js|min\.css|map)$/;
// A SCRIPT a project keeps under such a folder is its source, not build output: `dist/register_service.bat`, run by two
// project files' PostBuild steps and named in the run book, scored a build-dir read and fed the avoidable share (audit
// 2026-10-11, session d56562c7). A dependency tree's own scripts are still the dependency's.
const SCRIPT_EXT_RE = /\.(?:bat|cmd|ps1|psm1|sh|bash)$/i;
const DEPENDENCY_TREE_RE = /(?:^|[\/\\])(?:node_modules|vendor|\.venv|venv|\.nuget|__pycache__|\.git)(?:[\/\\]|$)/;
const isBuildDirRead = (p: string): boolean => BUILD_DIR_RE.test(p) && !(SCRIPT_EXT_RE.test(p) && !DEPENDENCY_TREE_RE.test(p));
// The first file a dump verb names - the same read routed through the shell.
// The shell route: Bash, PowerShell and Monitor (shell-writes.mts SHELL_TOOLS - Monitor runs its command under Bash's rules; 2.1.5 final review R8).
const isShellTool = (name: string): boolean => name === 'Bash' || name === 'PowerShell' || name === 'Monitor';
// A pipe's `| tail -40` or `| head -n +5` names no file: the option itself was taken as the path, and one compaction
// re-read row printed '7 file(s)' for 1 (audit 2026-10-10, 516e653d: `-30`, `-20`, `-40` keyed as files). An option
// value may be signed, and a capture that is still an option is no target - the next reading verb is tried.
function shellReadTarget(cmd: string): string | null {
  const res = [/(?:^|[;&|(]\s*)(?:cat|head|tail|less|more|bat)\s+(?:-[\w-]+(?:\s+[+-]?\d+)?\s+)*["']?([^\s"'|;&<>)]+)/g,
    /(?:^|[;&|(]\s*)sed\s+-n\s+(?:-e\s+)?["']?[\d,$p;]+["']?\s+["']?([^\s"'|;&<>)]+)/g];
  for (const re of res) {
    for (const m of String(cmd).matchAll(re)) {
      const p = m[1] ?? '';
      if (/^[-+]/.test(p) || p.includes('$') || /[*?\[]/.test(p)) continue;
      return p;
    }
  }
  return null;
}
// A CHECK is something that returns a pass/fail the session can read: a test run, a build, a lint,
// a CI status read. A test run is SCOPED when it names one project, one file, one filter.
// Each kind is read at the COMMAND WORD of a segment (`commandHeads` below), past env assignments, shell keywords and
// the wrappers a runner rides (`CI=1 npx jest`, `timeout 300 dotnet test`). A path prefix is allowed
// (`./node_modules/.bin/jest`) and the trailing boundary keeps a FILE NAME out (`jest.config.js`, `pytest.ini`): a
// config file named on a command line is not a run. Matching anywhere in the segment scored `grep -rn jest
// node_modules/@nx/jest/...` as a whole-suite test run (audit 2026-10-10, session f10cb06a) - a runner named as an
// argument is not a run.
const RUNNER_PATH = String.raw`(?:[\w.@~$/\\-]*[/\\])?`;
// A suite file run straight under node is a test run: a consuming project's 66 `node <suite>.test.cjs` runs read as 0
// and 7 backed green claims as unverified (usage audit 2026-11-03 U02). Node's own flags may come first (`node
// --test-concurrency=1 --test`), except a syntax check or an eval, which runs no suite. A flag whose value is the NEXT word
// (`-r ts-node/register`, `--env-file .env`) takes that word with it (audit 2026-11-03 m1: the suite after it read as no run).
const NODE_FLAGS = String.raw`(?:(?:-r|--require|--import|--env-file|--loader|--experimental-loader|-C|--conditions)\s+\S+\s+|(?!(?:-c|--check|-e|--eval|-p|--print)(?![\w-]))-[\w-]+(?:=\S+)?\s+)*`;
const CHECK_RES: Record<CheckKind, RegExp> = {
  test: new RegExp(String.raw`^${RUNNER_PATH}(?:dotnet\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test\S*|jest|vitest|mocha|playwright\s+test|ng\s+test|pytest|python3?\s+-m\s+pytest|go\s+test|cargo\s+test|node\s+${NODE_FLAGS}(?:--test|[\w.@~$/\\-]+\.test\.[cm]?js)|mvn\s+test|gradlew?\s+test|phpunit)(?![\w.-])`),
  build: new RegExp(String.raw`^${RUNNER_PATH}(?:dotnet\s+(?:build|publish)|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|typecheck|type-check)\S*|ng\s+build|tsc|vue-tsc|msbuild|cargo\s+build|go\s+build|mvn\s+(?:package|compile|install)|gradlew?\s+(?:build|assemble))(?![\w.-])`),
  // A formatter CHECK is a lint (`prettier --check` reads, `--write` rewrites), and so is one of the stack's own
  // read-only checkers: `agents-md-check: clean` was a claim the scorecard could not see (audit 2026-10-10, 65abb00a).
  // A shell / CI / config linter and a shell syntax pass are a DevOps session's own check: without them a commit after
  // `bash -n`, shellcheck and actionlint scored unchecked (audit 2026-10-20 C41, 685c2f93).
  lint: new RegExp(String.raw`^${RUNNER_PATH}(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:lint|format:check)\S*|eslint|shellcheck|actionlint|hadolint|yamllint|markdownlint(?:-cli2)?|(?:ba|z|da)?sh\s+-n|ng\s+lint|dotnet\s+format|ruff|flake8|golangci-lint|cargo\s+clippy|stylelint|biome\s+(?:check|lint|ci)|prettier\s+(?:\S+\s+)*?(?:--check|-c|--list-different|-l)(?=\s|$)|node\s+${RUNNER_PATH}(?:agents-md-check|library-check|lint-skills)\.js)(?![\w.-])`),
  ci: /^gh\s+(?:run\s+(?:view|watch|list)|pr\s+checks)(?![\w.-])/,
};
const SCOPED_RE = /--filter[= ]|--test-name-pattern|--testNamePattern|--testPathPattern|\s-t\s|\s-k\s|--grep[= ]|--include[= ]|--run\s+\S|[\w./-]+\.(?:spec|test)\.[cm]?[jt]sx?\b|[\w./-]+_test\.go\b|\btest_\w+\.py\b|::\w|[\w./-]+\.csproj\b|node\s+--test\s+[\w./-]+\.[cm]?js\b|cargo\s+test\s+[\w:]+|go\s+test\s+(?!\.\/\.\.\.)[\w./-]+/;
// Nx: a monorepo runs every check through one launcher, and with no arm for it every Nx session scored 'test 0 /
// build 0 / lint 0' and its checked commits as unchecked (audit 2026-10-10: 18 sessions, e.g. 0d070bcc ~70 nx runs).
// `nx <target> [project]`, `nx run <project>:<target>`, and `nx run-many | affected -t <targets>` - one call can be
// several kinds (`-t test,lint,typecheck`). A typecheck is a build (`tsc` already is). Scoped: a test file
// (`--testFile`), or one named project; `affected` and `run-many` over many projects are whole-suite.
const NX_RE = new RegExp(String.raw`^${RUNNER_PATH}(?:(?:yarn|pnpm)\s+)?nx\s+(.*)$`, 's');
const NX_OWN_COMMANDS = new Set(['run', 'run-many', 'affected', 'serve', 'graph', 'dep-graph', 'show', 'reset', 'daemon', 'migrate', 'generate', 'g', 'add', 'release', 'init', 'list', 'report', 'format', 'format:write', 'sync', 'sync:check', 'watch', 'exec', 'connect', 'view-logs', 'repair', 'import']);
function nxTargetKind(target: unknown): CheckKind | null {
  const t = String(target || '').toLowerCase();
  if (/^(?:test|e2e|component-test|unit|unit-test|jest|vitest|test[:-][\w:-]+|[\w-]+[:-]test)$/.test(t)) return 'test';
  if (/^(?:build|typecheck|type-check|tsc|compile|build[:-][\w:-]+)$/.test(t)) return 'build';
  if (/^(?:lint|stylelint|format-check|format:check|lint[:-][\w:-]+)$/.test(t)) return 'lint';
  return null;
}
const NX_SCOPED_RE = /--testFile[= ]|--test-file[= ]|--testPathPattern|--testNamePattern|--test-name-pattern|[\w./-]+\.(?:spec|test)\.[cm]?[jt]sx?\b/;
// -> [{ kind, scoped }] for one Nx command head (code spelling for the words, shell spelling for the scope markers).
function nxChecks(head: string, shellHead: string): CheckHit[] | null {
  const m = NX_RE.exec(head);
  if (!m) return null;
  const arg = m[1] ?? '';
  const words = arg.trim().split(/\s+/).filter(Boolean);
  const out: CheckHit[] = [];
  const projectsOf = (): string[] => {
    const pm = /(?:^|\s)(?:-p|--projects?)(?:=|\s+)(\S+)/.exec(arg);
    return pm ? (pm[1] ?? '').split(',').filter(Boolean) : [];
  };
  const fileScoped = NX_SCOPED_RE.test(shellHead || head);
  if (arg.trim() === 'format:check' || words[0] === 'format:check') return [{ kind: 'lint' }];
  if (words[0] === 'run-many' || words[0] === 'affected' || /^affected:/.test(words[0] || '')) {
    let targets: string[] = [];
    if (/^affected:/.test(words[0] ?? '')) targets = [(words[0] ?? '').slice('affected:'.length)];
    const tm = /(?:^|\s)(?:-t|--targets?)(?:=|\s+)((?:[^\s-][^\s]*)(?:\s+(?![-\d]|\S*[<>&])[^\s]+)*)/.exec(arg);
    if (tm) targets = targets.concat((tm[1] ?? '').split(/[\s,]+/).filter((t) => /^[\w:-]+$/.test(t)));
    const one = projectsOf().length === 1 && !/[*!]/.test(projectsOf()[0] ?? '');
    for (const t of targets) {
      const kind = nxTargetKind(t);
      if (kind && !out.some((x) => x.kind === kind)) out.push({ kind, scoped: kind === 'test' ? (fileScoped || one) : undefined });
    }
    return out;
  }
  if (words[0] === 'run') {
    const parts = String(words[1] || '').split(':');
    const kind = parts.length >= 2 ? nxTargetKind(parts[1]) : null;
    return kind ? [{ kind, scoped: kind === 'test' ? true : undefined }] : [];
  }
  if (!words[0] || words[0].startsWith('-') || NX_OWN_COMMANDS.has(words[0])) return [];
  const kind = nxTargetKind(words[0]);
  if (!kind) return [];
  const project = words[1] && !words[1].startsWith('-') && /^[\w@./:-]+$/.test(words[1]);
  return [{ kind, scoped: kind === 'test' ? (fileScoped || !!project) : undefined }];
}
// The command word of each segment: split at the shell's own separators (a lone `&` too, never the `&` of `2>&1` /
// `&>`), then past env assignments, keywords and wrappers. The input is the QUOTE-MASKED command - masking is
// length-preserving, so the offsets also cut the unmasked spelling the scope markers are read from.
const SEGMENT_SEP_G = /&&|\|\||[;|\n(){}`]|(?<![<>&])&(?![>&])/g;
const HEAD_PREFIX_RE = /^(?:\s+|!\s*|(?:if|then|else|elif|do|while|until|time|exec|command|builtin|nohup)\s+|[A-Za-z_]\w*=\S*\s+|timeout(?:\s+-{1,2}[\w-]+(?:=\S+)?)*\s+\d\S*\s+|env(?:\s+-u\s+\S+|\s+-\S+)*\s+|nice(?:\s+-n\s*-?\d+|\s+-\d+)?\s+|stdbuf(?:\s+-\S+)+\s+|(?:caffeinate|unbuffer|xvfb-run|sudo|chronic|setsid)(?:\s+-\S+)*\s+|(?:npx|pnpx|bunx)(?:\s+-[\w-]+)*\s+|(?:pnpm|yarn)\s+(?:exec|dlx)\s+|(?:uv|poetry|pipenv|hatch|pdm|rye)\s+run\s+|bundle\s+exec\s+)/;
export function commandHeads(cmdCode: string, cmdShell?: string | null): CommandHead[] {
  const code = String(cmdCode);
  const shell = String(cmdShell == null ? cmdCode : cmdShell);
  const out: CommandHead[] = [];
  let start = 0;
  let sep = '';
  const take = (end: number, nextSep: string): void => {
    let off = start;
    for (let i = 0; i < 16; i += 1) {
      const m = HEAD_PREFIX_RE.exec(code.slice(off, end));
      if (!m || !m[0]) break;
      off += m[0].length;
    }
    const head = code.slice(off, end).trimEnd();
    if (head) out.push({ code: head, shell: shell.slice(off, off + head.length), sepBefore: sep });
    sep = nextSep;
  };
  SEGMENT_SEP_G.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SEGMENT_SEP_G.exec(code))) { take(m.index, m[0]); start = m.index + m[0].length; }
  take(code.length, '');
  return out;
}
// A removal's own VERIFICATION tail: `rm -rf "$TMP" && ls "$TMP"`, `rm x; test -f x` - the tail
// exits non-zero BECAUSE the removal worked, and the whole call's result then arrives as
// `is_error`. Counting that as a tool error put a clean cleanup step in the errors column, where a
// report then had to explain a failure that never happened (measured in 2 bundles). The tail must
// name something the `rm` named: an unrelated trailing `ls` is a real failure.
export function rmVerifyTail(cmd: unknown): boolean {
  const segs = String(cmd).split(/&&|\|\||;|\n/).map((x) => x.trim()).filter(Boolean);
  if (segs.length < 2) return false;
  const tail = segs[segs.length - 1] ?? '';
  if (!/^!?\s*(?:ls|test|\[)\s/.test(tail)) return false;
  const targets: string[] = [];
  for (const seg of segs.slice(0, -1)) {
    const m = /^rm\s+((?:-[\w-]+\s+)*)(.+)$/.exec(seg);
    if (!m) continue;
    for (const tok of (m[2] ?? '').split(/\s+/)) {
      const t = tok.replace(/^["']|["']$/g, '').replace(/[;&|)]+$/, '');
      if (t && !t.startsWith('-')) targets.push(t);
    }
  }
  return targets.some((t) => tail.includes(t));
}

// NAVIGATION, as alfred-navigation words it: locate with the navigation server or the LSP, then read the range. A
// read of a SOURCE file is LOCATED when a locate step sits in the NAV_WINDOW tool calls before it, or
// in the same call (`rg -n x src && sed -n '10,40p' src/a.ts`). A symbol step in the window wins
// over a grep, so 'grep-then-read' is a read that only a name-match located. Glob and find locate a
// FILE, not a place in it, and a grep that FILTERS a pipe (`git log | grep x`) locates nothing - so
// a shell grep counts only when it opens a command segment. Doc and config reads carry no symbol to
// locate and stay out of the denominator; build-dir reads have their own row.
const NAV_WINDOW = 3;
const WHOLE_FILE_HOOK = 'guard-read-whole-file.js';
const SOURCE_EXT_RE = /\.(?:cs|fs|vb|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|scala|rb|php|swift|dart|c|h|cc|cpp|cxx|hpp|hh|m|mm|lua)$/i;
// serena 1.7.0's locate tools: the three symbol tools plus find_declaration and find_implementations (M36).
const SERENA_SYMBOL_TOOLS = new Set(['find_symbol', 'find_referencing_symbols', 'get_symbols_overview', 'find_declaration', 'find_implementations']);
// The navigation server's name, and the one it went by before 2.0.0 - an older transcript still says serena.
const NAVIGATION_SERVERS = new Set(['alfred-navigation', 'navigation', 'serena']);
const SHELL_GREP_RE = /^\s*(?:\w+=\S*\s+)*(?:grep|egrep|fgrep|rg|ag|ack|git\s+grep)\b/;
function locateClass(name: string, input: ToolInput | null | undefined): 'symbol' | 'grep' | null {
  if (name === 'LSP') return 'symbol';
  if (name === 'Grep') return 'grep';
  if (String(name).startsWith('mcp__') && NAVIGATION_SERVERS.has(mcpServerOf(name))) {
    const tool = String(name).split('__').slice(2).join('__');
    if (SERENA_SYMBOL_TOOLS.has(tool)) return 'symbol';
    return tool === 'search_for_pattern' ? 'grep' : null;
  }
  if (isShellTool(name) && input && typeof input.command === 'string') {
    const code = maskQuoted(maskHeredocs(input.command));
    if (code.split(/&&|\|\||;|\n/).some((seg) => SHELL_GREP_RE.test(seg))) return 'grep';
  }
  return null;
}

// Every check kind one shell call ran, in the scorecard's order (test, build, lint, ci), each once. A test call is
// scoped when every test head in it is. `logs` are the files a check head redirected its output into - read later,
// they are that check's result (below).
const CHECK_KINDS: CheckKind[] = ['test', 'build', 'lint', 'ci'];
const REDIRECT_TARGET_G = /(?:^|[^<>&\d])(?:\d?>>?|&>>?)\s*([^\s<>&;|]+)/g;
// Usage audit 2026-11-03 U02: a suite run as `for f in <...>.test.cjs; do node "$f"; done` - the variable is a suite file
// only when the same command's `for` loop lists one - and `ssh <host> '<cmd>'`, whose quoted remote command is read as a
// command of its own. A loop over a glob runs the suite (unscoped).
const LOOP_TEST_G = /(?:^|[\s;&|(])for\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*)/g;
const NODE_VAR_RE = new RegExp(String.raw`^${RUNNER_PATH}node\s+${NODE_FLAGS}("?)\$\{?([A-Za-z_]\w*)\}?\1(?![\w.-])`);
// O4 (burn-down 2026-11-04): ssh joins unquoted words into the remote command too. Read as ssh's own getopt does (final
// review m4 - two regexes misread an option's value as the host and backtracked exponentially on a long failing line):
// a value option (`-p 2222`, `-p2222`, `-vp 2222`) takes the rest of its word or the next word, other letters are flags,
// `--` ends the options, the first other word is the host, and what follows it is the remote command - a wholly quoted
// one unwrapped. A word may hold quoted spaces (`-o 'ProxyJump a b'`). No remote command, or a quote the line leaves open,
// reads as none.
const SSH_VALUE_OPTS = new Set('bcDEeFIiJLlmOopQRSWw');
function sshRemote(shell: string): string | null {
  const s = String(shell);
  if (!/^ssh\s/.test(s)) return null;
  let i = 3;
  const word = (): string | null => {
    while (i < s.length && /\s/.test(s.charAt(i))) i++;
    const start = i;
    while (i < s.length && !/\s/.test(s.charAt(i))) {
      if (s[i] === '"' || s[i] === "'") { const end = s.indexOf(s.charAt(i), i + 1); if (end < 0) return null; i = end + 1; } else i++;
    }
    return i > start ? s.slice(start, i) : null;
  };
  for (;;) {
    const w = word();
    if (w === null) return null;
    if (w === '--') { const host = word(); if (host === null || /^["']/.test(host)) return null; break; }
    if (!w.startsWith('-') || w === '-') { if (/^["']/.test(w)) return null; break; }
    for (let k = 1; k < w.length; k++) {
      if (!SSH_VALUE_OPTS.has(w.charAt(k))) continue;
      if (k === w.length - 1 && word() === null) return null;
      break;
    }
  }
  const rest = s.slice(i).trim();
  if (!rest) return null;
  const quoted = /^("|')([\s\S]*)\1$/.exec(rest);
  if (quoted) return quoted[2] ?? '';
  return /^["']/.test(rest) ? null : rest;
}
export function classifyChecks(cmdCode: string, cmdShell?: string | null, bindings?: Bindings | null): { kinds: CheckHit[]; logs: string[] } {
  const found = new Map<CheckKind, CheckHit>();
  const logs: string[] = [];
  let checkBefore = false;
  const loopTests = new Set<string>();
  for (const m of String(cmdShell == null ? cmdCode : cmdShell).matchAll(LOOP_TEST_G)) if (/\.test\.[cm]?js\b/.test(m[2] ?? '')) loopTests.add(m[1] ?? '');
  for (const h of commandHeads(cmdCode, cmdShell)) {
    const hits: CheckHit[] = [];
    const nx = nxChecks(h.code, h.shell);
    if (nx) hits.push(...nx);
    else {
      for (const kind of CHECK_KINDS) {
        if (CHECK_RES[kind].test(h.code)) hits.push({ kind, scoped: kind === 'test' ? SCOPED_RE.test(` ${h.shell} `) : undefined });
      }
      const nv = !hits.length && loopTests.size ? NODE_VAR_RE.exec(h.shell) : null;
      if (nv && loopTests.has(nv[2] ?? '')) hits.push({ kind: 'test', scoped: false });
      const remote = !hits.length ? sshRemote(h.shell) : null;
      if (remote) hits.push(...classifyChecks(maskQuotedShell(remote), remote, bindings).kinds);
    }
    if (hits.length) {
      for (const x of hits) {
        const cur = found.get(x.kind);
        if (!cur) found.set(x.kind, { kind: x.kind, scoped: x.scoped });
        else if (x.kind === 'test') cur.scoped = cur.scoped && x.scoped;
      }
      for (const r of h.shell.matchAll(REDIRECT_TARGET_G)) logs.push(expandBound(r[1] ?? '', bindings));
      checkBefore = true;
    } else if (checkBefore && h.sepBefore === '|' && /^tee\s/.test(h.code)) {
      for (const w of h.shell.split(/\s+/).slice(1)) if (w && !w.startsWith('-')) logs.push(expandBound(w, bindings));
    } else checkBefore = false;
  }
  return {
    kinds: CHECK_KINDS.flatMap((k) => { const hit = found.get(k); return hit ? [hit] : []; }),
    logs: logs.map(unquoteWord).filter((p) => p && p !== '/dev/null' && !p.startsWith('&')),
  };
}
// A check run in the BACKGROUND writes its verdict to a log the session reads later, often in another turn: that read
// is the check's result reaching the session (audit 2026-10-10, f24eb967: `cat $S/format.log; tail -5 $S/suite.log`
// carried 'format_exit=0' and 'Passed 1650', and the green claim beside it was scored unchecked).
const LOG_READ_HEAD_RE = /^(?:cat|tail|head|less|more|bat|grep|egrep|rg|awk|sed|wc|jq)\s/;
function readsCheckLog(cmdCode: string, cmdShell: string | null | undefined, bindings: Bindings | null | undefined, checkLogs: Set<string>): boolean {
  if (!checkLogs.size) return false;
  for (const h of commandHeads(cmdCode, cmdShell)) {
    if (!LOG_READ_HEAD_RE.test(h.code)) continue;
    for (const w of h.shell.split(/\s+/).slice(1)) {
      const p = unquoteWord(expandBound(w, bindings));
      if (p && checkLogs.has(p)) return true;
    }
  }
  return false;
}
const unquoteWord = (w: unknown): string => String(w || '').replace(/^["']|["']$/g, '').replace(/[;,)]+$/, '');
// `NAME=value` bindings the command makes for itself, so `P=<path>; cat > $P` and `S=<dir>; ... > $S/x.log` read the
// literal they stand for. Only a binding made in the same command is expanded; anything else stays as written.
const BINDING_G = /(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"\n]*"|'[^'\n]*'|[^\s;&|()<>"']+)/g;
function bindingsOf(cmd: string): Bindings {
  const out: Bindings = new Map();
  for (const m of String(cmd).matchAll(BINDING_G)) out.set(m[1] ?? '', expandBound(unquoteWord(m[2]), out));
  return out;
}
function expandBound(text: unknown, bindings: Bindings | null | undefined): string {
  if (!bindings || !bindings.size) return String(text);
  return String(text).replace(/\$\{?([A-Za-z_]\w*)\}?/g, (all: string, name: string) => (bindings.has(name) ? bindings.get(name) ?? all : all));
}
// A GREEN CLAIM: prose saying a check passed. The turn it lands in either ran a check or it did not.
const GREEN_RE = /\b(?:all\s+(?:\d[\d,]*\s+)?tests?|tests?|test\s+suite|suite|build|lint|linter|typecheck|type-check|checks?|ci)\b[^.!?\n]{0,60}?\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?|clean|ok)\b|\b\d[\d,]*\s*\/\s*\d[\d,]*\s+(?:tests?\s+)?pass(?:ed|ing)?\b/gi;
// A suite or test NAMED with its count: 'Parser 716 green', 'Exporter 707 pass', 'Redo passes in full-suite order' -
// the shapes a stop's `Result:` line takes, which GREEN_RE's keyword list never reads (audit 2026-10-11, session
// 5984019e: 0 of 9 ask results matched). Case-sensitive on purpose: the name is a capitalised word. A pronoun or article
// is no name, a transitive 'passes the value' is no result, and a failure count in the same clause makes it no green.
const GREEN_NAMED_RE = /\b(?!(?:It|This|That|These|Those|The|A|An|He|She|They|We|You|I|Which|Who|What|Where|When|Then|If|And|But|Or|So)\b)[A-Z][A-Za-z0-9_.-]*(?:\s+\d[\d,]*(?:\s*\/\s*\d[\d,]*)?)?\s+(?:pass(?:es|ed)?|green)\b(?!\s+(?:the|a|an|it|its|them|this|that|these|those|through|to|into|along|over|down|back)\b)/g;
const FAILED_AFTER_RE = /^[^.!?\n;]{0,80}?\b(?:[1-9][\d,]*\s+(?:tests?\s+)?(?:failed|failing|failures?|errors?|red)\b|still\s+(?:red|failing))/i;
function claimsGreen(prose: string): boolean {
  const negated = (m: RegExpExecArray, re: RegExp): boolean => {
    const before = prose.slice(Math.max(0, m.index - 24), m.index);
    if (/\b(?:not|no|never|n't|until|if|when|once|should|will|would|must|before|fail\w*)\b[^.]{0,20}$/i.test(before)) return true;
    if (/\b(?:not|n't|never|fail)/i.test(m[0])) return true;
    return re === GREEN_NAMED_RE && FAILED_AFTER_RE.test(prose.slice(m.index + m[0].length));
  };
  for (const re of [GREEN_RE, GREEN_NAMED_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(prose))) if (!negated(m, re)) return true;
  }
  return false;
}

function newTally(): Tally { return { input: 0, cacheCreate: 0, cacheRead: 0, output: 0, msgs: 0 }; }
const ctxOf = (t: Tally): number => (t.msgs ? Math.round((t.input + t.cacheCreate + t.cacheRead) / t.msgs) : 0);
function addUsage(t: Tally, u: Usage): void {
  t.input += u.input_tokens || 0;
  t.cacheCreate += u.cache_creation_input_tokens || 0;
  t.cacheRead += u.cache_read_input_tokens || 0;
  t.output += u.output_tokens || 0;
  t.msgs += 1;
}
function mergeTally(a: Tally, b: Tally): void {
  a.input += b.input; a.cacheCreate += b.cacheCreate; a.cacheRead += b.cacheRead;
  a.output += b.output; a.msgs += b.msgs;
}

// ---------- list prices ----------
// The cost row prices every API message at LIST price from one dated table - meta/model-prices.json,
// which names its source page and fetch date - so a dollar figure always says what it was priced
// against. Priced from the FOLDED usage per message.id: one response arrives as several rows (1.99
// rows per id across 842 local transcripts, 12,526 ids with output growing row to row), and a
// per-row sum would have billed cache-read 1.92x and output 1.80x (measured 2026-09-23; the folded
// totals sit at a median 1.000 (cache-read) and 0.999 (output) of cost-state's own, 177 sessions).
let priceFile = path.join(import.meta.dirname, '..', 'meta', 'model-prices.json');
let priceCache: PriceTableState | null = null;
function priceTable(): PriceTableState {
  if (priceCache) return priceCache;
  try {
    const t: PriceFile = JSON.parse(fs.readFileSync(priceFile, 'utf8'));
    if (!Array.isArray(t.models)) throw new Error('no models array');
    priceCache = { table: t, byId: new Map(t.models.map((m): [string, PriceRow] => [m.id, m])) };
  } catch (e) {
    priceCache = { error: errOf(e).code === 'ENOENT' ? 'not found' : errOf(e).message };
  }
  return priceCache;
}
// The dated IDs of models before the 4.6 generation carry a snapshot date, and the harness can add a
// window suffix (`[1m]`); the table keys the dateless id.
const priceId = (model: unknown): string => String(model || '').toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
// usage.cache_creation splits a write by TTL, and the two bill differently (1.25x and 2x input) -
// measured locally at 56% 5-minute and 44% 1-hour writes by tokens, so one rate would misprice both.
// Fast mode scales every input column by the row's fast/standard input ratio and bills its own output.
// A row priced by prompt length (`long_prompt`, Claude Haiku 5.5) bills a message whose whole prompt - input, cache
// reads and writes - is over its threshold at the block's rates, every column (the source page, 2026-10-14).
function messageUsd(row: PriceRow, r: MsgRec): number {
  const p: PriceRates = row.long_prompt && r.u.in + r.u.cr + r.u.cc > row.long_prompt.over ? { ...row, ...row.long_prompt } : row;
  const fast = r.fast && p.fast;
  const f = fast ? fast.input / p.input : 1;
  const w1h = r.split ? Math.min(r.c1h, r.u.cc) : 0;
  const w5 = r.u.cc - w1h;
  return (r.u.in * p.input * f + w5 * p.cache_write_5m * f + w1h * p.cache_write_1h * f
    + r.u.cr * p.cache_read * f + r.u.out * (fast ? fast.output : p.output)) / 1e6;
}
const fmtUsd = (n: number | null | undefined): string => {
  if (n == null) return '-';
  if (n === 0) return '$0';
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
};

function readJsonl<T>(file: string, onObj: (o: T, raw: string) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => { try { onObj(JSON.parse(l), l); } catch { /* skip broken line */ } });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
}

// ---------- generated-docs consumption ----------
// The capture skills' whole value claim is that seats READ these docs instead of
// re-deriving the project - so consumption is a first-class signal, not a grep afterthought.
// Style delivery is counted via stable marker phrases: the generated project-code-style
// rule's heading (current mechanism - see the skill's code-style-rule template) and the
// retired inject-code-style hook's injected preamble (legacy sessions).

// A rule or preamble names the skill the capture ran under then: every name the manifest's `renamedTopics` maps to the
// project-code-style part (capture-awareness took the capture in as that part, 2026-10-29), read rather than spelled
// here - and capture-awareness itself, which an update's respell writes over an old name.
const STYLE_SKILL_NAMES = [...new Set([...Object.entries(loadManifest(path.join(import.meta.dirname, '..')).renamed.topics)
  .filter(([, part]) => part === 'project-code-style').map(([old]) => old)]), 'capture-awareness'];
const STYLE_RULE_MARKERS = STYLE_SKILL_NAMES.map((n) => `the ${n} skill owns this rule`);
const STYLE_INJECT_MARKERS = STYLE_SKILL_NAMES.map((n) => `maintained by the ${n}`);
// The default root, then the one it replaced (2.0.0): a session recorded before the move wrote there.
const docsPrefixes = ['/.alfred/docs/', '/.claude/docs/'];
// The same roots, spelled for the BASH route: no leading separator, because a command names the
// path relative or absolute and the match anchors on a shell boundary instead. `--docs-root` used
// to reach only the Read/Write route, so a project with a remapped docs root had its heredocs,
// redirects and `rm`s invisible in the same table that showed its Read/Write touches - one table
// answering two ways.
const bashDocRoots = () => docsPrefixes.map((p) => p.replace(/^\//, ''));

// The prefix is spelled with forward slashes while a Windows session writes a backslash path,
// so the generated-docs table scored 0 writes for every document a Windows run demonstrably wrote
// (measured: five Write calls, three docs, all reported as untouched). Normalize the separator
// before matching - the prefix list stays in one spelling.
export function docRelPath(filePath: unknown): string | null {
  const norm = String(filePath).replace(/\\/g, '/');
  for (const p of docsPrefixes) {
    const i = norm.indexOf(p);
    if (i >= 0) return norm.slice(i + p.length);
  }
  return null;
}
// A docs path that belongs to ANOTHER project: one that climbs out of the cwd (`../<sibling>/.alfred/docs/...`), or an
// absolute one whose project folder is neither the session's cwd, an ancestor of it (a worktree under the project
// still reads its own project's docs) nor under it (a worktree or package the session reached by `cd`).
function foreignDocPath(p: unknown, cwd: unknown): boolean {
  const norm = String(p).replace(/\\/g, '/');
  if (!/^(?:\/|[A-Za-z]:\/)/.test(norm)) return path.posix.normalize(norm).startsWith('../');
  if (!cwd) return false;
  let owner = null;
  for (const pre of docsPrefixes) { const i = norm.indexOf(pre.startsWith('/') ? pre : `/${pre}`); if (i >= 0) { owner = norm.slice(0, i); break; } }
  if (owner == null) return false;
  const c = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '');
  const fold = (x: string): string => (/^[A-Za-z]:\//.test(x) ? x.toLowerCase() : x);
  const [a, b] = [fold(c), fold(owner)];
  return !(a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`));
}
// A touched path as the project sees it: relative to the session's cwd, or null when it sits OUTSIDE the project (the
// plugin cache, the temp dir, a sibling repo). A path-scoped rule's glob is the project's, so a file outside it attaches
// nothing - the proxy scored `markdown-docs.md` used from two plugin-cache Reads (audit 2026-10-11, sessions a9e06780
// and 5b9ce9c5). Windows spellings compare as one: backslashes, a drive letter in any case, Git Bash's `/c/...`. With no
// cwd on record an absolute path is judged as written, the reading before this check.
function projectRelPath(p: unknown, cwd: unknown): string | null {
  const winRoot = /^[A-Za-z]:[\\/]/.test(String(cwd || ''));
  const norm = (x: unknown): string => {
    let q = String(x || '').replace(/\\/g, '/');
    if (winRoot) { const gb = /^\/([A-Za-z])(?=\/|$)/.exec(q); if (gb) q = `${gb[1]}:${q.slice(2) || '/'}`; }
    return q;
  };
  const q = path.posix.normalize(norm(p));
  if (!/^(?:\/|[A-Za-z]:\/)/.test(q)) return q === '..' || q.startsWith('../') ? null : q.replace(/^\.\//, '');
  if (!cwd) return q;
  const root = path.posix.normalize(norm(cwd)).replace(/\/+$/, '');
  const fold = (x: string): string => (winRoot ? x.toLowerCase() : x);
  if (fold(q) === fold(root)) return '';
  return fold(q).startsWith(`${fold(root)}/`) ? q.slice(root.length + 1) : null;
}
// The command word of one segment, past the same env assignments, keywords and wrappers the check classifier strips.
function segmentHead(seg: unknown): string {
  let s = String(seg);
  for (let i = 0; i < 16; i += 1) {
    const m = HEAD_PREFIX_RE.exec(s);
    if (!m || !m[0]) break;
    s = s.slice(m[0].length);
  }
  return s;
}
const DOC_PROBE_HEAD_RE = /^(?:test|\[\[?|ls|stat|realpath|readlink|du|file|dirname|basename)(?=\s|$)/;
const IN_PLACE_HEAD_RE = /^(?:g?sed\s+(?:\S+\s+)*?(?:-[a-zA-Z]*i\S*|--in-place\S*)(?=\s|$)|perl\s+(?:\S+\s+)*?-[a-zA-Z0-9]*i[a-zA-Z0-9]*(?=\s|$)|ruby\s+(?:\S+\s+)*?-[a-zA-Z]*i\S*(?=\s|$))/;
const DOC_READ_VERB = '(?:cat|head|tail|sed|awk|grep|egrep|rg|less|more|bat|nl|wc|diff|jq|python3?|node)';
// `for p in <paths>; do [ -e "$p" ] ...; done` names each path and reads none: a loop whose body never hands its
// variable to a reading verb is a probe list.
function loopOnlyProbes(seg: string, cmd: string): boolean {
  const m = /^\s*for\s+([A-Za-z_]\w*)\s+in\s/.exec(seg);
  if (!m) return false;
  const at = String(cmd).indexOf(seg);
  const rest = at >= 0 ? String(cmd).slice(at + seg.length) : String(cmd);
  const body = (/\bdo\b([\s\S]*?)\bdone\b/.exec(rest) || [])[1] || '';
  const v = m[1];
  return !new RegExp(`\\b${DOC_READ_VERB}\\b[^;&|\\n]*\\$\\{?${v}\\b`).test(body);
}
// Where a grep-family command's PATTERN operands sit in its text, as [start, end) offsets: every `-e` / `--regexp`
// value, else the first operand that is no option and no option's value. A `-f FILE` value is a file the command reads,
// so it is no pattern. Words are read quote-aware, up to the first unquoted pipe or separator.
const GREP_HEAD_RE = /^(?:(?:\S*[/\\])?(grep|egrep|fgrep|rg|ag|ack)(?:\.exe)?|git\s+(?:-[Cc]\s+\S+\s+|-\S+\s+)*grep)(?=\s|$)/;
const GREP_VALUE_SHORT = { grep: 'efmABCdD', rg: 'efgtTABCmjMrEd', git: 'efABCmO' };
const GREP_VALUE_LONG = /^--(?:regexp|file|max-count|after-context|before-context|context|devices|directories|label|include|exclude|exclude-dir|exclude-from|glob|iglob|type|type-not|type-add|type-clear|threads|max-columns|replace|encoding|max-depth|pre|pre-glob|sort|sortr|max-filesize|path-separator|colors?|context-separator|field-match-separator|field-context-separator|ignore-file|engine|binary-files|open-files-in-pager)$/;
function grepPatternSpans(head: unknown): [number, number][] {
  const h = String(head || '');
  const hm = GREP_HEAD_RE.exec(h);
  if (!hm) return [];
  const valueShort = GREP_VALUE_SHORT[hm[1] === 'rg' ? 'rg' : hm[1] ? 'grep' : 'git'];
  const words: { start: number; end: number; val: string }[] = [];
  let i = hm[0].length;
  while (i < h.length) {
    while (i < h.length && /\s/.test(h.charAt(i))) i += 1;
    if (i >= h.length || /[|;&]/.test(h.charAt(i))) break;
    const start = i;
    let val = '';
    while (i < h.length && !/[\s|;&]/.test(h.charAt(i))) {
      const c = h.charAt(i);
      if (c === "'") { const j = h.indexOf("'", i + 1); const e = j < 0 ? h.length : j; val += h.slice(i + 1, e); i = e + 1; }
      else if (c === '"') { let j = i + 1; while (j < h.length && h[j] !== '"') j += h[j] === '\\' ? 2 : 1; val += h.slice(i + 1, Math.min(j, h.length)); i = j + 1; }
      else if (c === '\\') { val += h[i + 1] || ''; i += 2; }
      else { val += c; i += 1; }
    }
    words.push({ start, end: Math.min(i, h.length), val });
  }
  const spans: [number, number][] = [];
  const take = (k: number): void => { const w = words[k]; if (w) spans.push([w.start, w.end]); };
  let positional: { start: number; end: number; val: string } | null = null, endOpts = false, explicit = false;
  for (let k = 0; k < words.length; k += 1) {
    const v = words[k]?.val ?? '';
    if (/^\d*[<>]/.test(v)) { if (/^\d*(?:[<>]+|>&)$/.test(v)) k += 1; continue; }   // a redirection and its target
    if (!endOpts && v === '--') { endOpts = true; continue; }
    if (!endOpts && v.startsWith('--')) {
      const eq = v.indexOf('=');
      const name = eq >= 0 ? v.slice(0, eq) : v;
      if (name === '--regexp') { explicit = true; if (eq >= 0) take(k); else { take(k + 1); k += 1; } }
      else if (eq < 0 && GREP_VALUE_LONG.test(name)) k += 1;
      continue;
    }
    if (!endOpts && v.length > 1 && v.startsWith('-')) {
      const letters = v.slice(1);
      for (let x = 0; x < letters.length; x += 1) {
        if (!valueShort.includes(letters.charAt(x))) continue;
        const attached = x + 1 < letters.length;
        if (letters[x] === 'e') { explicit = true; if (attached) take(k); else { take(k + 1); k += 1; } }
        else if (!attached) k += 1;
        break;
      }
      continue;
    }
    if (!positional) positional = words[k] ?? null;
  }
  if (!explicit && positional) spans.push([positional.start, positional.end]);
  return spans;
}
// The pipe stages of one segment, quote-aware, each as [offset, text].
function pipeStages(seg: unknown): [number, string][] {
  const s = String(seg || '');
  const out: [number, string][] = [];
  let from = 0, q: string | null = null;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charAt(i);
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') i += 1; continue; }
    if (c === "'" || c === '"') q = c;
    else if (c === '\\') i += 1;
    else if (c === '|' && s[i + 1] !== '|' && s[i - 1] !== '|') { out.push([from, s.slice(from, i)]); from = i + 1; }
  }
  out.push([from, s.slice(from)]);
  return out;
}
// A runtime handed a doc path as an argument, with a script that reads its argv and writes a file.
const RUNTIME_HEAD_RE = /^(?:python[\d.]*|node|perl|ruby|deno|bun)(?=\s|$)/;
const ARGV_READ_RE = /\bsys\.argv\b|\bprocess\.argv\b|\bARGV\b|\$ARGV\b/;
const SCRIPT_WRITE_RE = /\bopen\([^)]*,\s*(?:mode\s*=\s*)?["'][wa]\+?b?["']|\.write_(?:text|bytes)\(|\bwriteFileSync\(|\bFile\.write\(|\bopen\s*\(\s*my\s+\$\w+\s*,\s*["']>/;
// `node <path>/docs.js <verb> ...` at a command word.
const DOCS_JS_HEAD_RE = /^node\s+["']?(?:\S*[/\\])?docs\.js["']?\s+(show|toc|set|where|seed-ids|promote|adr)(?=\s|$)/;
// A tool result as the text the model read: a string, or the text blocks of a block array.
function plainResult(c: Block | null | undefined): string {
  if (!c) return '';
  if (typeof c.content === 'string') return c.content;
  if (Array.isArray(c.content)) return c.content.filter((b) => b && b.type === 'text').map((b) => String(b.text || '')).join('\n');
  return '';
}
// A read whose result says the file - or a folder above it, down to the docs root - is not there read nothing:
// `ls .alfred/docs/<dir>/ 2>&1; grep ... <dir>/<doc>.md 2>/dev/null` names only the missing folder (audit 2026-10-10,
// 49cb4b82).
function missingInResult(text: string | null | undefined, p: unknown): boolean {
  if (!text || !p) return false;
  const parts = String(p).replace(/\\/g, '/').split('/');
  const rootDepth = parts.findIndex((x, i) => docsPrefixes.some((pre) => parts.slice(0, i + 1).join('/').endsWith(pre.replace(/\/+$/, ''))));
  for (let n = parts.length; n > Math.max(rootDepth, 0); n -= 1) {
    const esc = parts.slice(0, n).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tail = n < parts.length ? '/?' : '';
    if (new RegExp(`${esc}${tail}['"\`]?:?\\s*(?:No such file|not found|does not exist)|(?:cannot access|cannot open|can't open|No such file or directory:?)\\s*['"\`]?${esc}${tail}['"\`]?(?![\\w./-])`, 'i').test(text)) return true;
  }
  return false;
}
// A path as seen from where a segment runs: an absolute one as written, a relative one joined to the anchor (a
// POSIX or a drive-letter cwd). With no anchor, or a `cd` the analyzer cannot follow (`~`, `-`), there is none.
function resolveAt(anchor: string | null | undefined, p: unknown): string | null {
  const q = String(p).replace(/\\/g, '/');
  if (/^(?:\/|[A-Za-z]:\/)/.test(q)) return q;
  if (!anchor || /^[~-]/.test(q)) return null;
  if (/^[A-Za-z]:\//.test(anchor)) return path.win32.resolve(anchor, q).replace(/\\/g, '/');
  return anchor.startsWith('/') ? path.posix.resolve(anchor, q) : null;
}
// What a docs.js call read or wrote, from its own output: `show` / `toc` print `<docs path>.md line N` (or a branch
// version's path) above each section, `set` prints `wrote <ref> into <path>` or `wrote <path> (base kept ...)`, and
// `where` lists the covering sections - one orientation lookup row. A show of a ref that resolves to nothing prints no
// path and counts nothing, as docs-session.js reads it.
const DOCS_WHERE_ROW = '(docs.js where - section lookup)';
const DOCS_SEED_ROW = '(docs.js seed-ids - section ids added, files not named)';
const DOCS_PROMOTE_ROW = '(docs.js promote - sections folded into mainline)';
function docsJsTouches(text: unknown, verbs: Set<string>): [string, 'bashReads' | 'bashWrites'][] {
  const out: [string, 'bashReads' | 'bashWrites'][] = [];
  const seen = new Set<string>();
  const rel = (p: unknown): string | null => docRelPath(`/${String(p).replace(/^\.?\//, '')}`) || docRelPath(p);
  if (verbs.has('show') || verbs.has('toc')) {
    for (const m of String(text).matchAll(/(?:^|\n)\s*(\S+\.md) (?:line \d+|\(this branch)/g)) {
      const r = rel(m[1]);
      if (r && !seen.has(`r:${r}`)) { seen.add(`r:${r}`); out.push([r, 'bashReads']); }
    }
  }
  if (verbs.has('set')) {
    for (const m of String(text).matchAll(/\bwrote \S+ into (\S+\.md)|\bwrote (\S+\.md) \(base kept/g)) {
      const r = rel(m[1] || m[2]);
      if (r && !seen.has(`w:${r}`)) { seen.add(`w:${r}`); out.push([r, 'bashWrites']); }
    }
  }
  if (verbs.has('where') && /^\S+#\S+ - /m.test(String(text))) out.push([DOCS_WHERE_ROW, 'bashReads']);
  // The verbs that REWRITE docs without a `set` (audit 2026-10-11, session d9035363: `seed-ids` added 13 section ids to
  // two docs and the table printed 0 writes). `adr new` names each file it created or rewrote; `seed-ids` names a file
  // only on a per-file `ids added: <path> (+N)` line, else the run is one row of its own, as a `promote` that folded
  // sections into mainline is (its result lines name a section, never a path).
  const write = (r: string | null): void => { if (r && !seen.has(`w:${r}`)) { seen.add(`w:${r}`); out.push([r, 'bashWrites']); } };
  if (verbs.has('adr')) for (const m of String(text).matchAll(/^(?:created|index rewritten:|seeded) (\S+\.md)\b/gm)) write(rel(m[1]));
  if (verbs.has('seed-ids')) {
    const named = [...String(text).matchAll(/^ids added: (\S+\.md) \(\+\d+\)/gm)];
    for (const m of named) write(rel(m[1]));
    if (!named.length && /^([1-9]\d*) ids added$/m.test(String(text))) write(DOCS_SEED_ROW);
  }
  if (verbs.has('promote') && /^\S+#\S+: (?:added|merged)\b/m.test(String(text))) write(DOCS_PROMOTE_ROW);
  return out;
}

// ---------- installed inventory: what the project HAS, against what a session USED ----------
// The report measured consumption and never its complement: a 79-skill install could show three
// skills used and say nothing at all about the other 76, so 'unused in this corpus' was an ad-hoc
// script every time it was asked. The inventory side is read off DISK - the project's own
// `.claude` directory when this machine has it, the stack's own catalog otherwise, and a catalog
// row is labeled as such because it proves the stack SHIPS the artifact, never that this project
// installed it.

// `paths:` takes globs and brace expansion only - no negation form, and an invalid pattern matches
// nothing (the maintainer note in markdown-docs.md records the same reading of the Claude Code
// memory docs). This is that subset, so the proxy matches what the harness would have attached.
export function globToRe(glob: unknown): RegExp {
  const g = String(glob).replace(/\\/g, '/');
  let re = '';
  let depth = 0;
  for (let i = 0; i < g.length; i += 1) {
    const c = g.charAt(i);
    if (c === '*') {
      if (g[i + 1] === '*') {
        i += 1;
        if (g[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { depth += 1; re += '(?:'; }
    else if (c === '}' && depth) { depth -= 1; re += ')'; }
    else if (c === ',' && depth) re += '|';
    else re += c.replace(/[.+^$()|[\]\\/{},]/g, '\\$&');
  }
  while (depth > 0) { re += ')'; depth -= 1; }   // a malformed pattern must not kill the run
  try { return new RegExp(`^${re}$`); } catch { return /$^/; }
}

// A frontmatter subset - `key: value`, an inline `["a", "b"]` array, and the indented `- item`
// block list the agent seats write their `skills:` preload as. Enough for `paths:`, `skills:` and
// `name:`; a full YAML parser is a dependency this repo does not carry for three keys.
export function parseFrontmatter(text: unknown): Dict<string | string[]> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!m) return {};
  const out: Dict<string | string[]> = {};
  const lines = (m[1] ?? '').split(/\r?\n/);
  const unquote = (v: string): string => v.trim().replace(/^['"]|['"]$/g, '');
  for (let i = 0; i < lines.length; i += 1) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv) continue;
    const key = kv[1] ?? '';
    const val = (kv[2] ?? '').trim();
    if (val === '') {
      const items: string[] = [];
      while (i + 1 < lines.length && /^\s+-\s+/.test(lines[i + 1] ?? '')) { items.push(unquote((lines[i + 1] ?? '').replace(/^\s+-\s+/, ''))); i += 1; }
      out[key] = items;
    } else if (val.startsWith('[')) {
      // Quoted items first: `paths: ["**/*.{ts,tsx}"]` carries a comma INSIDE a brace group, and
      // a plain split on commas tore that glob in half (which then threw on the RegExp).
      const inner = val.replace(/^\[|\]$/g, '');
      const quoted = [...inner.matchAll(/'([^']*)'|"([^"]*)"/g)].map((q) => (q[1] !== undefined ? q[1] : (q[2] ?? '')));
      out[key] = quoted.length ? quoted : inner.split(',').map(unquote).filter(Boolean);
    } else {
      out[key] = unquote(val);
    }
  }
  return out;
}

// A skill BODY as the two sides spell it: the transcript's copy opens with the harness's own
// `Base directory` line and carries no frontmatter, the file on disk carries frontmatter and no
// such line. The HEADING sequence is the part that survives both - the loaded copy has its
// `${CLAUDE_PROJECT_DIR}`-style placeholders already expanded, so a byte compare reports a
// difference that is only the expansion (measured: 22 chars over 12k against the same file).
const skillBodyOf = (text: unknown): string => String(text || '')
  .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  .replace(/^Base directory for this skill:.*\r?\n/, '')
  .trim();
// The copy a session LOADED: the harness appends the run's arguments as `\n\nARGUMENTS: ...` after the body, and a
// heading in them (a pasted brief) read as a section the source lacks (audit 2026-10-10, ca65b406: a false 'DIFFERS -
// same sections, -4977 chars' for task-solve). No stack body spells that line, so the first one ends the body.
const loadedBodyOf = (text: unknown): string => skillBodyOf(String(text || '').replace(/\n\nARGUMENTS: [\s\S]*$/, ''));
const headingFingerprint = (text: unknown): string => String(text || '').split('\n')
  .filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.trim().replace(/\s+/g, ' ')).join(' | ');
// One short hash per PARAGRAPH, with what the harness expands read as one token on both sides: a `${VAR}` placeholder
// and any absolute path (the expansion of one) become `<P>`, so only an edit moves a hash. The heading list and the
// char count missed offsetting edits - a body that lost a sentence, gained a clause and had a line rewritten, 50 chars
// net, read 'same' (audit 2026-10-11, session d56562c7).
const EXPANDED_RE = /\$\{[A-Za-z_][A-Za-z0-9_]*\}[^\s`'"()<>\]]*|(?<![\w.~-])(?:[A-Za-z]:)?[\\/][^\s`'"()<>\]]*/g;
const paraFingerprint = (text: unknown): string[] => String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
  .map((p) => p.replace(EXPANDED_RE, '<P>').replace(/\s+/g, ' ').trim()).filter(Boolean)
  .map((p) => createHash('sha1').update(p).digest('hex').slice(0, 12));
// Paragraphs one side has and the other lacks, counted as a multiset.
function paraDelta(a: string[] | null | undefined, b: string[] | null | undefined): { onlyA: number; onlyB: number } {
  const left = new Map<string, number>();
  for (const h of a || []) left.set(h, (left.get(h) || 0) + 1);
  let onlyB = 0;
  for (const h of b || []) { const n = left.get(h) || 0; if (n) left.set(h, n - 1); else onlyB += 1; }
  const onlyA = [...left.values()].reduce((n, k) => n + k, 0);
  return { onlyA, onlyB };
}

// A link (a store item linked into .claude) reads as what it points at; a dangling one as neither a folder nor a file.
function dirEntries(dir: string): DirEntry[] {
  const follow = (e: fs.Dirent): DirEntry => { let st: fs.Stats | null = null; try { st = fs.statSync(path.join(dir, e.name)); } catch { /* dangling */ } return { name: e.name, isDirectory: () => Boolean(st && st.isDirectory()), isFile: () => Boolean(st && st.isFile()) }; };
  try { return fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isSymbolicLink() ? follow(e) : e)); } catch { return []; }
}
function readHead(file: string): string {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}
const byName = (a: { name: unknown }, b: { name: unknown }): number => String(a.name).localeCompare(String(b.name));

// A skill is a DIRECTORY carrying SKILL.md (both the catalog and an installed `.claude/skills`
// use that shape); a loose `.md` beside them is read too, so a hand-rolled install still lists.
function loadSkillsDir(dir: string): SkillItem[] {
  const out: SkillItem[] = [];
  for (const e of dirEntries(dir)) {
    if (e.isDirectory()) {
      const f = path.join(dir, e.name, 'SKILL.md');
      if (fs.existsSync(f)) out.push({ name: e.name, file: f });
    } else if (e.isFile() && /\.md$/.test(e.name) && e.name !== 'README.md') {
      out.push({ name: e.name.replace(/\.md$/, ''), file: path.join(dir, e.name) });
    }
  }
  return out.sort(byName);
}

// An agent's `skills:` frontmatter is the PRELOAD list - those skills enter the seat's context on
// dispatch without a Skill call of their own, so a skill can be paid for in full and show zero
// calls. That is a different column, never the same one.
function loadAgentsDir(dir: string): AgentItem[] {
  const out: AgentItem[] = [];
  for (const e of dirEntries(dir)) {
    if (!e.isFile() || !/\.md$/.test(e.name)) continue;
    const file = path.join(dir, e.name);
    const fm = parseFrontmatter(readHead(file));
    out.push({ name: String(fm.name || e.name.replace(/\.md$/, '')), file, skills: Array.isArray(fm.skills) ? fm.skills : [] });
  }
  return out.sort(byName);
}

// A rule with no `paths:` is always-on: it is in every prompt of every session, so 'used' is not a
// question a transcript can answer. Say that rather than scoring it 0.
function loadRulesDir(dir: string): RuleItem[] {
  const out: RuleItem[] = [];
  for (const e of dirEntries(dir)) {
    if (!e.isFile() || !/\.md$/.test(e.name)) continue;
    const file = path.join(dir, e.name);
    const fm = parseFrontmatter(readHead(file));
    const globs = Array.isArray(fm.paths) ? fm.paths : (fm.paths ? [String(fm.paths)] : []);
    out.push({ name: e.name, file, globs, alwaysOn: globs.length === 0 });
  }
  return out.sort(byName);
}

// Directory mode used to read only the `.jsonl` files sitting directly inside the folder it was
// given, so the collected-bundle layout - `<corpus>/<project>/<session-id>/<session-id>.jsonl`
// with `subagents/` beside it - printed an empty TOTAL and no inventory at all, and the corpus
// answer needed a throwaway script. The walk is recursive, and it excludes what is NOT a session:
// a dispatched seat's own transcript (its cost is already counted under its parent, and counting
// it again as a session would double the corpus), and the two ledger families, which are JSONL of
// the same shape and would otherwise open a row per file with a '?' start - measured on the local
// corpus: 313 real transcripts against 198 ledger files under `tools-usage/` and `hook-blocks/`
// plus 147 more named `tool-usage-<sid>` / `hook-blocks-<sid>` inside the bundles.
const NON_SESSION_DIRS = new Set(['subagents', 'tools-usage', 'tool-usage', 'hook-blocks']);
const LEDGER_FILE_RE = /^(?:tools?-usage|hook-blocks)-/;
// A folder the collector wrote (`collected.json` beside the transcript) carries the session's stores as JSONL of
// other shapes - docs-log, hook temp files, a copied plan - under these names; none of them is a session.
const BUNDLE_DIRS = new Set(['data', 'tmp', 'docs', 'context', 'tool-results']);
export function findSessionFiles(root: string, depth = 0, out: string[] = []): string[] {
  const entries = dirEntries(root);
  const collected = entries.some((e) => e.isFile() && e.name === 'collected.json');
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      if (NON_SESSION_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      if (collected && BUNDLE_DIRS.has(e.name)) continue;
      if (depth < 6) findSessionFiles(full, depth + 1, out);
    } else if (e.isFile() && e.name.endsWith('.jsonl') && !LEDGER_FILE_RE.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

// W2: the folder a session was started in - the `cwd` of its first row carrying one, read from the first MB alone (a
// line that ends past it is not read), else null. Never throws. 3.12 #9: read in 64 KB steps, each whole line parsed as
// it arrives, so a transcript whose first rows are short costs one small read; only a longer row grows what is held.
const HEAD_BYTES = 1048576;
const HEAD_STEP = 65536;
export function startFolderOf(file: string): string | null {
  const cwdOf = (l: string): string | null => { try { const row = JSON.parse(l); return row && typeof row.cwd === 'string' && row.cwd ? row.cwd : null; } catch { return null; } };
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const step = Buffer.alloc(HEAD_STEP);
    let held = Buffer.alloc(0);
    for (let pos = 0; pos <= HEAD_BYTES;) {
      const n = fs.readSync(fd, step, 0, Math.min(HEAD_STEP, HEAD_BYTES + 1 - pos), pos);
      if (n === 0) return cwdOf(held.toString('utf8'));
      pos += n;
      held = Buffer.concat([held, step.subarray(0, n)]);
      for (let nl = held.indexOf(10); nl >= 0; nl = held.indexOf(10)) {
        const cwd = cwdOf(held.subarray(0, nl).toString('utf8'));
        if (cwd) return cwd;
        held = held.subarray(nl + 1);
      }
    }
  } catch { /* missing or unreadable */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}
// Each transcript of the scope's folders, read once, to the member it was started in (by layout.pathKey); one started
// elsewhere counts in `other`; one with no start folder goes to the first member, by rel, whose folder holds it.
export function sessionsOf(scope: UsageScope): { members: { rel: string; root: string; files: string[] }[]; other: number } {
  const { pathKey } = require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts');
  const members = scope.projects.map((p) => ({ rel: p.rel, root: p.root, files: [] as string[], key: pathKey(p.root), dirs: p.dirs.map((d) => pathKey(d)) }));
  const seen = new Set<string>();
  let other = 0;
  for (const dir of scope.projects.flatMap((p) => p.dirs)) for (const f of findSessionFiles(dir).sort()) {
    if (seen.has(f)) continue;
    seen.add(f);
    const start = startFolderOf(f);
    const own = start ? members.find((m) => m.key === pathKey(start))
      : [...members].sort((a, b) => (a.rel < b.rel ? -1 : 1)).find((m) => m.dirs.includes(pathKey(dir)));
    if (own) own.files.push(f); else other++;
  }
  return { members: members.map(({ rel, root, files }) => ({ rel, root, files })), other };
}

const CATALOG_DIR = path.join(import.meta.dirname, '..', 'stack');

// The transcript's `cwd` is the path on the machine that RAN the session - usually not this one,
// which is exactly why the catalog fallback exists and why it says so in its own label.
// The install's own vintage, from the stamp every installer run writes. A directory whose stamp
// POSTDATES the session is not the set that session had: measured, a session that ran with NO
// `.claude` at all (`test -d .claude` -> no, in its own transcript) was reported as 44 skills /
// 22 agents / 15 rules installed, because a later install on the same path was read back as if it
// had been there. Two more bundles carried a rule and an MCP name the session's own listing did
// not have.
function readInstallStamp(claudeDir: string): Stamp | null {
  return readStampFile((require('./install/brand.mts') as typeof import('./install/brand.mts')).stampFile(claudeDir).read);
}
// The same read of one stamp FILE: a bundle's `context/alfred-code.stamp`, which the collector copied at collect time.
function readStampFile(file: string | null): Stamp | null {
  let txt: string;
  if (file == null) return null;
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const val = (k: string): string | null => { const m = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(txt); return m ? (m[1] ?? '').trim() : null; };
  return { version: val('version'), sha: val('sha'), installed: val('installed'), file };
}

// The install's skills and agents have TWO homes: copied under `.claude/`, or served by the
// enabled plugins. Reading only the directory reported a plugin-native install as '1 skill, 1
// agent installed' and scored every unused-but-paid-for row against a set the session never had.
// The cache is the same layout every Claude Code install uses; when it is not readable (a bundle
// analysed on another machine) the directory stands alone and the `why` line says so.
// The entry's OWN item lists, from the plugin's own manifest at its root when it names the plugin (the core since the
// catalog left its repo, 2026-11-14), else from a marketplace manifest shipped there (an older core). Null when the root
// carries neither (a plugin with no lists of its own), so the caller scans.
function pluginEntryItems(root: string, plugin: string): { skills: SkillItem[]; agents: AgentItem[] } | null {
  let entry: PluginEntry | undefined;
  try {
    const own: PluginEntry | null = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    if (own && own.name === plugin && (own.skills || own.agents || own.commands)) entry = own;
  } catch { /* none of its own: the marketplace manifest below */ }
  if (!entry) try {
    const mk: { plugins?: (PluginEntry | null)[] } = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
    entry = (mk.plugins || []).find((x) => x && x.name === plugin) ?? undefined;
  } catch { return null; }
  if (!entry) return null;
  const abs = (rel: unknown): string => path.join(root, String(rel).replace(/^\.\//, ''));
  const skills: SkillItem[] = [];
  for (const rel of entry.skills || []) {
    const file = path.join(abs(rel), 'SKILL.md');
    if (fs.existsSync(file)) skills.push({ name: path.basename(abs(rel)), file });
  }
  const agents: AgentItem[] = [];
  for (const rel of entry.agents || []) {
    const file = abs(rel);
    const fm = parseFrontmatter(readHead(file));
    agents.push({ name: String(fm.name || path.basename(file).replace(/\.md$/, '')), file, skills: Array.isArray(fm.skills) ? fm.skills : [] });
  }
  return { skills: skills.sort(byName), agents: agents.sort(byName) };
}

export function loadPluginLayers(claudeDir: string): PluginLayers {
  const out: PluginLayers = { skills: [], agents: [], from: [] };
  let enabled: string[] = [];
  try
  {
    const s: { enabledPlugins?: Dict<unknown> } = parseJson(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    enabled = Object.keys(s.enabledPlugins || {}).filter((k) => (s.enabledPlugins || {})[k] !== false);
  }
  catch { return out; }
  // The cache sits under the plugins root, which CLAUDE_CODE_PLUGIN_CACHE_DIR moves (plugins-root.mts).
  const plugins = pluginsRoot(process.env, process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME || process.env.USERPROFILE || '', '.claude'));
  for (const id of enabled) {
    const [plugin, market] = String(id).split('@');
    if (!plugin || !market) continue;
    const base = path.join(plugins, 'cache', market, plugin);
    for (const e of dirEntries(base)) {
      if (!e.isDirectory()) continue;
      const root = path.join(base, e.name);
      // A plugin that SHARES a repo root with its siblings has the whole repo in its cache, so a
      // directory scan credits it with every sibling's items - and a hooks-only entry with all of
      // them. The marketplace manifest in that root lists what the entry actually ships, so it
      // wins; the scan is the fallback for a plugin with a root of its own.
      const listed = pluginEntryItems(root, plugin);
      const sk = listed ? listed.skills : [...loadSkillsDir(path.join(root, 'stack', 'skills')), ...loadSkillsDir(path.join(root, 'skills'))];
      const ag = listed ? listed.agents : [...loadAgentsDir(path.join(root, 'stack', 'agents')), ...loadAgentsDir(path.join(root, 'agents'))];
      if (!sk.length && !ag.length) continue;
      out.skills.push(...sk);
      out.agents.push(...ag);
      out.from.push(id);
    }
  }
  const dedupe = <T extends { name: string }>(rows: T[]): T[] => [...new Map(rows.map((r): [string, T] => [r.name, r])).values()].sort(byName);
  out.skills = dedupe(out.skills);
  out.agents = dedupe(out.agents);
  out.from = [...new Set(out.from)].sort();
  return out;
}

// A stamp written between the session's first and last rows: the session's own update (or one beside it) wrote it,
// so rows before it ran on the prior install (audit 2026-10-10, 229e2715: a mid-session update read as 'installed
// before this session ran'). Compared as instants - a stamp carries no milliseconds, a transcript row does.
function installedDuring(installed: string | null, firstTs: string | null | undefined, lastTs: string | null | undefined): boolean {
  const [i, a, b] = [Date.parse(installed ?? ''), Date.parse(firstTs ?? ''), Date.parse(lastTs ?? '')];
  return Number.isFinite(i) && Number.isFinite(a) && Number.isFinite(b) && a < i && i <= b;
}
// `bundleDir` holds the transcript: when no stamp is reachable on this machine (the project is gone, or the bundle was
// analysed elsewhere), the copy the collector took into `<bundleDir>/context/` stands in, labelled as read at collect time.
function resolveInventory(explicitDir: string | null | undefined, cwd: string | null | undefined, sessionLastTs: string | null | undefined, sessionFirstTs: string | null | undefined, bundleDir: string | null | undefined): Inventory {
  const copy = bundleDir ? readStampFile(path.join(bundleDir, 'context', (require('./install/brand.mts') as typeof import('./install/brand.mts')).BRAND.stamp)) : null;
  const stampOf = (d: string): Stamp | null => readInstallStamp(d) || (copy && { ...copy, fromBundle: true });
  const inv = inventoryOnDisk(explicitDir, cwd, sessionLastTs, sessionFirstTs, stampOf);
  if (!inv.stamp && copy) inv.stamp = { ...copy, fromBundle: true };
  if (inv.stamp && inv.stamp.fromBundle) inv.why += "; stamp from the bundle's context/ copy, read at collect time";
  return inv;
}
// W2: the rules a joined child is sent from the projects above it (rules-session.js rulesFor - its ignores and picks
// applied), as loadRulesDir rows; the project's own store and native rules of the same name sit over them. No loader: none.
function chainRules(project: string): RuleItem[] {
  try {
    const { pathKey } = require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts');
    const got = (require('../stack/hooks/rules-session-command.mts') as typeof import('../stack/hooks/rules-session-command.mts')).rulesFor(project);
    return [...got.always, ...got.scoped].filter((r) => pathKey(r.root) !== pathKey(project))
      .map((r) => ({ name: `${r.name}.md`, file: r.file, globs: r.globs, alwaysOn: r.globs.length === 0 }));
  } catch { return []; }
}
function inventoryOnDisk(explicitDir: string | null | undefined, cwd: string | null | undefined, sessionLastTs: string | null | undefined, sessionFirstTs: string | null | undefined, stampOf: (d: string) => Stamp | null): Inventory {
  const tryDir = (d: string | null | undefined, kind: string, why: string): Inventory | null => {
    if (!d) return null;
    const plug = loadPluginLayers(d);
    const merge = <T extends { name: string }>(dirRows: T[], plugRows: T[]): T[] => [...new Map([...plugRows, ...dirRows].map((r): [string, T] => [r.name, r])).values()].sort(byName);
    const skills = merge(loadSkillsDir(path.join(d, 'skills')), plug.skills);
    const agents = merge(loadAgentsDir(path.join(d, 'agents')), plug.agents);
    // The rule loader's store beside the native folder, a native file of the same name winning (it is what loads).
    const store = path.basename(d) === '.claude' ? loadRulesDir(path.join(path.dirname(d), '.alfred', 'stack', 'rules')) : [];
    const chained = path.basename(d) === '.claude' ? chainRules(path.dirname(d)) : [];
    const rules = [...new Map([...chained, ...store, ...loadRulesDir(path.join(d, 'rules'))].map((r): [string, RuleItem] => [r.name, r])).values()].sort(byName);
    if (!skills.length && !agents.length && !rules.length) return null;
    const note = plug.from.length ? ` (${plug.skills.length} skill(s) and ${plug.agents.length} agent(s) served by ${plug.from.join(', ')})` : '';
    // The cwd branch below REWRITES `why` from the stamp, so the note travels as its own field and
    // is appended at the end - an earlier draft put it in `why` and the stamp line silently ate it.
    return { dir: d, kind, why, skills, agents, rules, plugins: plug.from, pluginNote: note };
  };
  const withNote = <T extends Inventory | null>(inv: T): T => { if (inv && inv.pluginNote) inv.why += inv.pluginNote; return inv; };
  if (explicitDir) {
    // Named by the caller: they said which install this bundle belongs to, so it is not guessed at.
    const inv = tryDir(explicitDir, 'project', `project ${explicitDir}`);
    if (inv) inv.stamp = stampOf(explicitDir);
    return withNote(inv)
      || { dir: explicitDir, kind: 'project', why: `project ${explicitDir} (no skills/, agents/ or rules/ under it)`, skills: [], agents: [], rules: [] };
  }
  if (cwd) {
    const d = path.join(String(cwd).replace(/\\/g, '/'), '.claude');
    const inv = fs.existsSync(d) ? tryDir(d, 'project', `project ${d} (the transcript's own cwd)`) : null;
    if (inv) {
      const stamp = stampOf(d);
      inv.stamp = stamp;
      // Only a stamp that PREDATES the session makes the directory the session's own set.
      if (stamp && stamp.installed && sessionLastTs && stamp.installed > sessionLastTs) {
        inv.drifted = true;
        inv.why = `project ${d} - INSTALLED ${stamp.installed} (v${stamp.version || '?'}), AFTER this session's last row ${sessionLastTs}: read at analysis time, not the set the session had`;
      } else if (stamp && installedDuring(stamp.installed, sessionFirstTs, sessionLastTs)) {
        inv.why = `project ${d} (the transcript's own cwd) - INSTALLED DURING this session at ${stamp.installed} (v${stamp.version || '?'}): rows before it ran on the prior install`;
      } else if (!stamp) {
        inv.why = `project ${d} (the transcript's own cwd; no alfred-code.stamp - install vintage unknown, the directory is read at ANALYSIS time)`;
      } else {
        inv.why = `project ${d} (the transcript's own cwd; installed ${stamp.installed || '?'} v${stamp.version || '?'}, before this session ran)`;
      }
      return withNote(inv);
    }
  }
  return withNote(tryDir(CATALOG_DIR, 'catalog', 'catalog (installed set unknown)'))
    || { dir: null, kind: 'none', why: 'none reachable on this machine', skills: [], agents: [], rules: [] };
}

// The session's OWN roster wins over any directory for skills and agents: the harness told this
// session what it had (`skill_listing.names`, `agent_listing_delta.addedTypes`) and that record is
// in the transcript, dated. A name the roster lists and the disk does not is installed all the
// same - only the name is needed to score use; a name on disk the roster never listed was not
// there at the time, and reporting it 'installed and never used' is exactly the drift.
function applySessionRoster(inv: Inventory, main: Stats): Inventory {
  const skills = main.availableSkills, agents = main.availableAgents;
  if ((!skills || !skills.length) && (!agents || !agents.length)) return inv;
  const out = { ...inv };
  const from: string[] = [];
  // The roster spells a plugin item with its scope (`alfred-code:aspnet-verifier`) or under an older release's name
  // (a pre-2.2.0 spelling), while every use is keyed through houseBare - so a dispatched seat read unused beside its own
  // 'observed' row, and its preloads read as slash commands (audit 2026-10-10 C06: 9a4ef375, bc2fa83e, 69dbed46).
  // Both sides go through the one function, once.
  const canon = (names: Iterable<string>): string[] => [...new Set([...names].map(houseBare))];
  if (skills && skills.length) {
    const onDisk = new Map(inv.skills.map((x): [string, SkillItem] => [x.name, x]));
    const names = canon(skills);
    out.skills = names.map((n): SkillItem => onDisk.get(n) || { name: n, file: null }).sort(byName);
    from.push(`${names.length} skills`);
  }
  if (agents && agents.length) {
    const onDisk = new Map(inv.agents.map((x): [string, AgentItem] => [x.name, x]));
    const names = canon(agents);
    out.agents = names.map((n): AgentItem => onDisk.get(n) || { name: n, file: null, skills: [] }).sort(byName);
    from.push(`${names.length} agent types`);
  }
  out.why = `${from.join(' and ')} from the session's own roster (the harness's skill / agent listing in this transcript), the rest from ${inv.why}`;
  return out;
}
// The always-on rules the session was GIVEN (its `instructions` attachment) join the disk's rules, so a rule since
// renamed or removed is still in the session's inventory (f10cb06a: seven `baseline-*` rules invisible).
function applySessionRules(inv: Inventory, main: Stats): Inventory {
  const files = main.instructionFiles || [];
  const given = files.map((f) => (/\/\.claude\/rules\/(.+\.md)$/.exec(f.path) || [])[1]).filter((n): n is string => Boolean(n));
  if (!given.length) return inv;
  const have = new Set(inv.rules.map((r) => r.name));
  const extra = given.filter((n) => !have.has(n)).map((n): RuleItem => ({ name: n, file: null, globs: [], alwaysOn: true, fromSession: true }));
  if (!extra.length) return inv;
  return { ...inv, rules: [...inv.rules, ...extra].sort(byName), why: `${inv.why}; ${extra.length} always-on rule(s) from the session's own instructions record` };
}

const readJsonOr = <T,>(f: string, dflt: T): T => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };

// A plugin hook's transcript row names it by its `command` - or by its `statusMessage`, which the
// harness writes into the same field when the hook has one (measured: `command: "Loading ponytail
// mode..."`). The spelling drifts between a release and the transcript (`node "${CLAUDE_PLUGIN_ROOT}
// /x.js"` declared, `${CLAUDE_PLUGIN_ROOT}/x.js` recorded by an older one), so both sides are
// compared without quotes, without a leading interpreter, and with `${VAR}` read as `$VAR`.
const HOOK_INTERPRETER_RE = /^(?:node|bash|sh|zsh|python3?|pwsh|powershell)(?:\.exe)?\s+/i;
export function hookCommandKey(cmd: unknown): string {
  return String(cmd || '').replace(/["']/g, '').replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, '$$$1')
    .replace(/\s+/g, ' ').trim().replace(HOOK_INTERPRETER_RE, '');
}
// The hook a `hook_*` attachment ran, by its script's file name (`shell-guards.js`), else the row's own `hookName`.
function hookFileOf(at: Attachment | null | undefined): string {
  const files = [...String((at && at.command) || '').matchAll(/([A-Za-z0-9._-]+\.(?:[cm]?js|sh|py|ps1))\b/g)];
  return files.length ? files[files.length - 1]?.[1] ?? '' : String((at && at.hookName) || '(unnamed hook)');
}
// A hook's stdout as the harness parsed it: one JSON object, or the object a line of text wraps.
function hookJsonOf(text: unknown): { hookSpecificOutput?: { updatedInput?: unknown } } | null {
  const s = String(text || '').trim();
  if (!s.includes('{')) return null;
  try { return JSON.parse(s); } catch { /* text around it */ }
  try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; }
}

// What one install of a plugin declares, read the three ways Claude Code reads it: the plugin's own
// `plugin.json`, its entry in a marketplace manifest (the one its root ships - every stack entry
// shares the repo root - and the one its marketplace was cloned to, where the official `*-lsp`
// entries keep their `lspServers`), and the default files in its root. `hooks` and `lspServers`
// are each an inline object, a path, or a list of either
// (https://code.claude.com/docs/en/plugins-reference, 'Component path fields'). MCP servers are not
// read here at all: a plugin server's tools carry the plugin's name (`mcp__plugin_<p>_<s>__*`), which
// is the whole attribution - matching DECLARED server names instead read only `<root>/.mcp.json`,
// so every inline server (navigation, documentation, memory, the browser engines) scored never used, and
// it credited a bare registration of the same server name to the plugin.
function pluginDeclarations(root: string, name: string, marketDir: string | null | undefined): { hookKeys: Set<string>; exts: Set<string> } {
  const out = { hookKeys: new Set<string>(), exts: new Set<string>() };
  const entryIn = (mkFile: string): Dict<unknown> | null => ((readJsonOr<{ plugins?: (PluginEntry | null)[] } | null>(mkFile, {}) || {}).plugins || []).find((x) => x && x.name === name) as Dict<unknown> | null | undefined ?? null;
  const manifests: (Dict<unknown> | null)[] = [readJsonOr<Dict<unknown> | null>(path.join(root, '.claude-plugin', 'plugin.json'), null), entryIn(path.join(root, '.claude-plugin', 'marketplace.json'))];
  if (marketDir) manifests.push(entryIn(path.join(marketDir, '.claude-plugin', 'marketplace.json')));
  // A file config may wrap its map (`{ "hooks": {...} }`, `{ "mcpServers": {...} }`); inline, it is the map.
  const configs = (v: unknown, key: string): Dict<unknown>[] => {
    if (Array.isArray(v)) return v.flatMap((x: unknown) => configs(x, key));
    const o: Dict<unknown> | null = typeof v === 'string' ? readJsonOr<Dict<unknown> | null>(path.join(root, v), null) : v as Dict<unknown> | null;
    if (!o || typeof o !== 'object') return [];
    const inner = o[key];
    return [inner && typeof inner === 'object' ? inner as Dict<unknown> : o];
  };
  const of = (key: string, dflt: string): Dict<unknown>[] => [...manifests.flatMap((m) => (m ? configs(m[key], key) : [])), ...configs(dflt, key)];
  for (const map of of('hooks', 'hooks/hooks.json')) {
    for (const groups of Object.values(map) as unknown[]) for (const g of Array.isArray(groups) ? groups as HookGroup[] : []) {
      for (const h of g && Array.isArray(g.hooks) ? g.hooks : []) {
        if (h && h.command) out.hookKeys.add(hookCommandKey([h.command, ...(Array.isArray(h.args) ? h.args : [])].join(' ')));
        if (h && h.statusMessage) out.hookKeys.add(hookCommandKey(h.statusMessage));
      }
    }
  }
  for (const map of of('lspServers', '.lsp.json')) {
    for (const srv of Object.values(map) as ({ extensionToLanguage?: Dict<unknown> } | null)[]) for (const ext of Object.keys((srv && srv.extensionToLanguage) || {})) out.exts.add(ext);
  }
  return out;
}

// installed_plugins.json keys are `<plugin>@<marketplace>`; each value is the per-scope install
// records - `scope`, a `projectPath` for a project- or local-scope one, `installedAt`, and the
// `installPath` its agents, hooks and language servers are read from. The records are
// KEPT, because a plugin is installed in a session only where one of them reaches it: counting
// every registry plugin in every session reported `installed in 532/532` for a plugin one project
// had. The config dir (the registry's grandparent, when it sits in `plugins/`) gives the user
// settings and the marketplace list beside it.
function loadPlugins(explicit: string | null | undefined): PluginReg {
  // Each candidate carries the config dir its user settings sit in: the registry sits in the plugins root, which
  // CLAUDE_CODE_PLUGIN_CACHE_DIR moves away from the config dir (plugins-root.mts); a registry handed in names it by place.
  const cands: { f: string; configDir: string | null }[] = [];
  if (explicit) cands.push({ f: explicit, configDir: path.basename(path.dirname(explicit)) === 'plugins' ? path.dirname(path.dirname(explicit)) : null });
  else {
    const home = path.join(os.homedir(), '.claude');
    for (const cfg of process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR, home] : [home]) {
      const f = path.join(pluginsRoot(process.env, cfg), 'installed_plugins.json');
      if (!cands.some((c) => c.f === f)) cands.push({ f, configDir: cfg });
    }
  }
  for (const { f, configDir } of cands) {
    const j = readJsonOr<{ plugins?: Dict<InstallRecord[]> } | null>(f, null);
    if (!j) continue;
    const markets = readJsonOr<Dict<{ installLocation?: string } | null>>(path.join(path.dirname(f), 'known_marketplaces.json'), {}) || {};
    const byPlugin = new Map<string, PluginRow>();
    for (const [key, recs] of Object.entries(j.plugins || {})) {
      const [name = '', market] = key.split('@');
      const e: PluginRow = byPlugin.get(name) || { name, agents: [], hookKeys: [], exts: [], records: [] };
      const marketDir = market && markets[market] && markets[market]?.installLocation;
      for (const r of Array.isArray(recs) ? recs : []) {
        if (!r || typeof r !== 'object') continue;
        e.records.push({ key, scope: r.scope || null, projectPath: r.projectPath || null, installedAt: r.installedAt || null });
        const root = r.installPath;
        if (!root) continue;
        for (const a of loadAgentsDir(path.join(root, 'agents'))) if (!e.agents.includes(a.name)) e.agents.push(a.name);
        const d = pluginDeclarations(root, name, marketDir);
        const pairs: [string[], Set<string>][] = [[e.hookKeys, d.hookKeys], [e.exts, d.exts]];
        for (const [list, set] of pairs) for (const x of set) if (!list.includes(x)) list.push(x);
      }
      byPlugin.set(name, e);
    }
    return { list: [...byPlugin.values()].sort(byName), source: f, configDir, settings: new Map() };
  }
  return { list: null, source: 'unknown', configDir: null, settings: new Map() };
}

// One spelling per path, so a registry and a transcript written on the same machine compare equal.
export function samePath(a: unknown, b: unknown): boolean {
  const norm = (p: unknown): string => {
    const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[A-Za-z]:\//.test(s) ? s.toLowerCase() : s;
  };
  return !!a && !!b && norm(a) === norm(b);
}

// The enable a session saw: `enabledPlugins` in the project's `settings.local.json`, then its
// `settings.json`, then the user settings - the first file that names the plugin decides. Read NOW,
// not as it stood when the session ran; a plugin no reachable file names counts as enabled, because
// a registry copied off another machine travels without the settings that would say otherwise.
function pluginEnabled(reg: PluginReg, key: string, cwd: string | null | undefined): boolean {
  const files = cwd ? [path.join(cwd, '.claude', 'settings.local.json'), path.join(cwd, '.claude', 'settings.json')] : [];
  if (reg.configDir) files.push(path.join(reg.configDir, 'settings.json'));
  for (const f of files) {
    if (!reg.settings.has(f)) {
      const s = readJsonOr<{ enabledPlugins?: Dict<unknown> } | null>(f, null);
      reg.settings.set(f, s && s.enabledPlugins && typeof s.enabledPlugins === 'object' ? s.enabledPlugins : null);
    }
    const on = reg.settings.get(f);
    if (on && Object.prototype.hasOwnProperty.call(on, key)) return on[key] !== false;
  }
  return true;
}

// A record reaches a session when its scope covers the session's cwd (user scope covers every one,
// a project or local one only its own `projectPath` - exact, since that is the directory the
// install ran in and the one whose settings file enables it), it existed before the session ended,
// and the settings chain does not switch it off.
function pluginReaches(reg: PluginReg, p: PluginRow, session: { lastTs: string | null; cwd: string | null }): boolean {
  return (p.records || []).some((r) => {
    if (r.installedAt && session.lastTs && session.lastTs < r.installedAt) return false;
    const projectScoped = !!r.projectPath || r.scope === 'project' || r.scope === 'local';
    if (projectScoped && !samePath(r.projectPath, session.cwd)) return false;
    return pluginEnabled(reg, r.key, session.cwd);
  });
}

// `.mcp.json` sits beside `.claude` at the project root. Only a PROJECT inventory has one that
// means anything - the catalog fallback would read this repo's own file and call it the install.
function loadMcpInventory(inv: Inventory | null): McpInv {
  if (!inv || inv.kind !== 'project' || !inv.dir) return { names: null, source: 'the servers seen in tool names' };
  const f = path.join(path.dirname(inv.dir), '.mcp.json');
  try {
    const j: { mcpServers?: Dict<unknown> } = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { names: Object.keys(j.mcpServers || {}).sort(), source: f };
  } catch { return { names: null, source: 'the servers seen in tool names' }; }
}

// One accumulator, fed one session at a time, so the rollup over a whole corpus never holds every
// session's stats in memory at once - `used in N of M sessions` is the corpus answer, and the
// never-used set per layer is the question that filed this block.
//
// The installed set is resolved PER SESSION, from that session's own cwd: a corpus spans projects
// that installed different things, and seeding one project's inventory over all of them reports a
// name as unused in projects that never had it. Every name therefore carries `installedIn` beside
// `sessionsUsed`, the unused line names only what was installed somewhere, and the resolution is
// cached by cwd - so the single-project folder, where every session shares one cwd, still resolves
// exactly once.
function newInventoryUse(plugins: PluginReg): InventoryAcc {
  return {
    plugins, sessions: 0, invCache: new Map(), sources: new Set(), mcpSources: new Set(), vintage: null,
    skills: new Map(), agents: new Map(), rules: new Map(), plugins_: new Map(), mcps: new Map(),
  };
}

// ---------- session VINTAGE: what this session actually loaded ----------
// A report is written days or weeks after the session it grades, and it graded that session
// against TODAY's skill text - 136 of 154 audited reports were built after the rule they cite had
// landed. Two facts settle it, both machine-readable: the install stamp (the version on disk and
// WHEN it was installed, against the session's own window) and the skill BODY the transcript
// carries (`invoked_skills`), compared with the source that same body would be read from now.
// The heading sequence is the comparison, with the char delta beside it: the loaded copy has its
// placeholders expanded, so bytes differ where the document does not.
function buildVintage(inv: Inventory, main: Stats): Vintage {
  const bySkill = new Map((inv.skills || []).map((s): [string, SkillItem] => [s.name, s]));
  const rows: VintageRow[] = [];
  const loaded = main.loadedSkillBodies || {};
  // A name the session ran under a scope or an older release's spelling is looked up as the install keys it now
  // (audit 2026-10-10, e499fc94: three pre-rename skills read 'current source unreachable' beside their renamed files).
  const sourceOf = (name: string): SkillItem | undefined => {
    const hits = [name, String(name).split(':').pop() ?? '', houseBare(name)].map((n) => bySkill.get(n)).filter((e): e is SkillItem => e !== undefined);
    return hits.find((e) => e.file) || hits[0];
  };
  for (const [name, l] of Object.entries(loaded)) {
    // `/init`, `/review` - a harness prompt command expands like a plugin command; only a stack item is graded.
    if (l.via === 'command' && !sourceOf(name) && !name.includes(':')) continue;
    const entry = sourceOf(name);
    const file = entry && entry.file ? entry.file : null;
    const body = file ? skillBodyOf(readHead(file)) : '';
    const cur = body ? { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body) } : null;
    const delta = cur ? cur.chars - l.chars : 0;
    // Paragraphs decide when both sides carry them; a body recorded without them falls back to the char tolerance.
    const pd = cur && l.paras ? paraDelta(l.paras, cur.paras) : null;
    const changed = pd ? Math.max(pd.onlyA, pd.onlyB) : 0;
    const verdict = !cur ? 'current source unreachable - the loaded body is the only copy'
      : cur.headings !== l.headings ? 'DIFFERS - the current source has different sections'
        : pd ? (changed ? `DIFFERS - same sections, ${changed} of ${l.paras.length} paragraph(s) changed (${delta > 0 ? '+' : ''}${delta} chars) in the current source` : 'same')
          : Math.abs(delta) > Math.max(64, Math.round(0.01 * l.chars)) ? `DIFFERS - same sections, ${delta > 0 ? '+' : ''}${delta} chars in the current source`
            : 'same';
    rows.push({ name, how: l.via === 'slash' || l.via === 'command' ? 'slash command' : 'Skill call', loadedChars: l.chars, currentChars: cur ? cur.chars : null, file, verdict, ts: l.ts });
  }
  // A run whose body never reached the transcript is NOT a match - say so rather than comparing
  // against a source nothing proves the session saw.
  const ran = new Set([...Object.keys(main.skillInvocations || {}), ...Object.keys(main.commandInvocations || {})]);
  for (const name of ran) {
    if (loaded[name]) continue;
    const how = main.skillInvocations && main.skillInvocations[name] ? 'Skill call' : 'slash command';
    // `/clear`, `/model`, `/exit` are the harness's own commands, not a skill body anything could
    // be graded against - the same discriminator the SKILLS rows use.
    if (how === 'slash command' && !sourceOf(name) && !name.includes(':')) continue;
    rows.push({ name, how, loadedChars: null, currentChars: null, file: (sourceOf(name) || {}).file || null, verdict: 'body not captured - this transcript carries no loaded copy, so no comparison is possible', ts: null });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { stamp: inv.stamp || null, drifted: !!inv.drifted, inventoryWhy: inv.why, rows };
}

// The DISK side is cached per cwd and per session vintage (the stamp comparison depends on the
// session's own last timestamp); the session roster is layered on top per session, never cached -
// two sessions sharing a cwd can have been offered different sets.
function inventoryFor(acc: InventoryAcc, inventoryDir: string | null | undefined, main: Stats, bundleDir: string | null | undefined): { inv: Inventory; mcp: McpInv } {
  const cwd = main.cwd;
  // A folder only joins the key when it carries a stamp copy, so a native projects folder still resolves once per cwd.
  const stampDir = bundleDir && fs.existsSync(path.join(bundleDir, 'context', (require('./install/brand.mts') as typeof import('./install/brand.mts')).BRAND.stamp)) ? bundleDir : '';
  const key = `${inventoryDir || ''}|${cwd || ''}|${main.firstTs || ''}|${main.lastTs || ''}|${stampDir}`;
  let hit = acc.invCache.get(key);
  if (!hit) {
    const inv = resolveInventory(inventoryDir, cwd, main.lastTs, main.firstTs, stampDir || null);
    hit = { inv, mcp: loadMcpInventory(inv) };
    acc.invCache.set(key, hit);
  }
  return { inv: applySessionRules(applySessionRoster(hit.inv, main), main), mcp: hit.mcp };
}

// A stack item's name as the inventory keys it: the house plugin scope stripped (`alfred-code:task-solve`), and an
// old name a release renamed read as its new one (manifest `renamed`).
let houseRenamed: Record<string, string> | null = null;
export function houseBare(name: unknown): string {
  const { BRAND } = require('./install/brand.mts') as typeof import('./install/brand.mts');
  if (!houseRenamed) { const { renamed } = loadManifest(path.join(import.meta.dirname, '..')); houseRenamed = { ...renamed.skills, ...renamed.agents }; }
  const bare = String(name || '').replace(new RegExp(`^${BRAND.core}(?:-[a-z0-9-]+)?:`), '');
  return Object.hasOwn(houseRenamed, bare) ? houseRenamed[bare] ?? bare : bare;
}

// 3.12 #5: a member of the scope no session was started in still has an install - read from its own `.claude` (the
// flag's folder for the start project), never the catalog, its every name installed in 0 of 0 sessions.
function addInventoryOnly(acc: InventoryAcc, dir: string): void {
  const inv = resolveInventory(dir, null, null, null, null);
  installRows(acc, inv, loadMcpInventory(inv), {});
}

function addSessionUse(acc: InventoryAcc, main: Stats, agents: AgentStats[], inventoryDir: string | null | undefined, bundleDir: string | null | undefined): void {
  acc.sessions += 1;
  const { inv, mcp } = inventoryFor(acc, inventoryDir, main, bundleDir);
  if (!acc.vintage) acc.vintage = buildVintage(inv, main);
  installRows(acc, inv, mcp, main);
  sessionUseRows(acc, inv, main, agents);
}

// One name counted installed once more in `map`.
function installRow(map: Map<string, UseRow>, name: string, source: string, extra?: Partial<UseRow>): UseRow {
  let r = map.get(name);
  if (!r) { r = { name, source, used: 'no', how: {}, firstTs: null, sessionsUsed: 0, installedIn: 0 }; map.set(name, r); }
  r.installedIn += 1;
  // a real project inventory outranks a catalog label, and both outrank 'observed'
  if (source === 'installed' || r.source === 'observed') r.source = source;
  Object.assign(r, extra || {});
  return r;
}

// The installed side of one inventory: each name it holds counted installed once more, the sources it was read from.
function installRows(acc: InventoryAcc, inv: Inventory, mcp: McpInv, main: Pick<Partial<Stats>, 'availableSkills' | 'availableAgents'>): void {
  acc.sources.add(inv.why);
  acc.mcpSources.add(mcp.source);
  const invSource = inv.kind === 'catalog' ? 'catalog' : 'installed';
  // A roster-sourced name is INSTALLED by the session's own record, whatever the disk side is.
  const rostered = (list: string[] | null | undefined): string => (list && list.length ? 'installed' : invSource);
  for (const s of inv.skills) installRow(acc.skills, s.name, rostered(main.availableSkills));
  for (const a of inv.agents) installRow(acc.agents, a.name, rostered(main.availableAgents));
  for (const r of inv.rules) {
    const row = installRow(acc.rules, r.name, invSource);
    // A rule path-scoped in ANY install is observable; only one that is always-on everywhere is not.
    if (!r.alwaysOn) row.alwaysOn = false;
    else if (row.alwaysOn !== false) row.alwaysOn = true;
    if (row.used === 'no' && row.alwaysOn) row.used = 'not observable';
    if (row.used === 'not observable' && row.alwaysOn === false) row.used = 'no';
  }
  for (const m of mcp.names || []) installRow(acc.mcps, m, 'installed');
}

// The used side of one session: every skill, seat, rule, plugin and server it reached.
function sessionUseRows(acc: InventoryAcc, inv: Inventory, main: Stats, agents: AgentStats[]): void {
  const srcs = [main, ...agents.map((a) => a.stats)];
  const seen = new Set<UseRow>();
  const ensure = (map: Map<string, UseRow>, name: string, extra?: Partial<UseRow>): UseRow => {
    let r = map.get(name);
    if (!r) { r = { name, source: 'observed', used: 'no', how: {}, firstTs: null, sessionsUsed: 0, installedIn: 0, ...(extra || {}) }; map.set(name, r); }
    return r;
  };
  const mark = (row: UseRow, how: string, count: number, ts: string | null | undefined): void => {
    if (!count) return;
    row.used = 'yes';
    row.how[how] = (row.how[how] || 0) + count;
    if (ts && (!row.firstTs || ts < row.firstTs)) row.firstTs = ts;
    seen.add(row);
  };

  // The stack's own skills and agents ship as plugins, so a call or a dispatch arrives under the
  // plugin-scoped name (`alfred-code:task-solve-cross`)
  // while the INVENTORY keys everything bare. Joining the two without this strips nothing and the
  // row silently splits in two - one 'installed, never used' and one 'used, not installed'. A
  // FOREIGN namespace (`superpowers:...`) is left whole: it is not this stack's item. A session
  // recorded before 2.0.0 names the same items under the 1.x plugin names, and one recorded before a rename
  // (2.2.0 dropped the `alfred-` prefix) under the old item name - read under the new one (houseBare).

  // --- skills: the Skill tool, the slash route, and the seats' frontmatter preload
  const namespaced = new Map<string, NTs>();   // `<plugin>:<x>` called or typed - the plugin layer's evidence
  const nsPreload = new Map<string, NTs>();    // `<plugin>:<x>` named in a dispatched seat's `skills:` list
  const noteNs = (map: Map<string, NTs>, name: string, n: number, ts: string | null | undefined): void => {
    if (!name.includes(':')) return;
    const ns = name.split(':')[0] ?? '';
    const e = map.get(ns) || { n: 0, firstTs: null };
    e.n += n;
    if (ts && (!e.firstTs || ts < e.firstTs)) e.firstTs = ts;
    map.set(ns, e);
  };
  for (const src of srcs) {
    for (const [name, v] of Object.entries(src.skillInvocations || {})) {
      mark(ensure(acc.skills, houseBare(name)), 'Skill call', v.calls, v.firstTs);
      noteNs(namespaced, name, v.calls, v.firstTs);
    }
    for (const [name, n] of Object.entries(src.commandInvocations || {})) {
      const ts = (src.commandFirstTs || {})[name] || null;
      noteNs(namespaced, name, n, ts);
      // `/clear`, `/model`, `/effort` are the harness's own commands, not skills - a slash turn
      // only counts against the skills layer when a skill of that name is installed, or when its
      // expansion carried a skill body (a manual-only skill is in no roster).
      const isSkill = (src.slashSkillRuns || {})[name];
      if (!acc.skills.has(houseBare(name)) && !isSkill) continue;
      mark(ensure(acc.skills, houseBare(name)), 'slash command', n, ts);
    }
  }

  // --- agents: every dispatch, main session and nested
  const dispatched = new Map<string, NTs>();
  for (const src of srcs) for (const d of src.agentDispatches || []) {
    if (!d.subagentType) continue;
    const e = dispatched.get(d.subagentType) || { n: 0, firstTs: null };
    e.n += 1;
    if (d.ts && (!e.firstTs || d.ts < e.firstTs)) e.firstTs = d.ts;
    dispatched.set(d.subagentType, e);
  }
  for (const [type, e] of dispatched) mark(ensure(acc.agents, houseBare(type)), 'dispatched', e.n, e.firstTs);
  // A seat transcript whose dispatch row sits outside the window (or in another file) is still
  // proof the seat ran - counted apart so the two numbers never merge into a wrong dispatch count.
  for (const a of agents) {
    const t = a.meta && a.meta.agentType;
    if (!t || dispatched.has(t)) continue;
    mark(ensure(acc.agents, houseBare(t)), 'seat transcript', 1, a.stats.firstTs);
  }
  for (const [type, e] of dispatched) {
    const meta = inv.agents.find((x) => x.name === houseBare(type));
    if (!meta) continue;
    for (const sk of meta.skills) {
      mark(ensure(acc.skills, houseBare(sk)), `preloaded via ${type}`, e.n, e.firstTs);
      // A PLUGIN skill named in a seat's preload list is that plugin's body entering the seat's
      // context - plugin use, on a different evidence line from a call the session made itself.
      noteNs(nsPreload, sk, e.n, e.firstTs);
    }
  }
  // A seat whose definition is not on disk here (a plugin-served seat, a bundle read on another machine) still proves
  // its preloads in its own transcript; a seat the frontmatter route above already credited is not counted twice.
  for (const a of agents) {
    const t = a.meta && a.meta.agentType;
    const pre = Object.entries((a.stats && a.stats.preloadedSkills) || {});
    if (!pre.length) continue;
    const fm = t && inv.agents.find((x) => x.name === houseBare(t));
    if (fm && fm.skills && fm.skills.length && dispatched.has(t)) continue;
    for (const [sk, ts] of pre) {
      mark(ensure(acc.skills, houseBare(sk)), `preloaded via ${t || 'a seat'}`, 1, ts);
      noteNs(nsPreload, sk, 1, ts);
    }
  }

  // --- rules: two direct records, then the glob proxy as the floor under them
  for (const src of srcs) for (const [file, e] of Object.entries(src.ruleAttachments || {})) {
    const row = ensure(acc.rules, file, { alwaysOn: false, globs: [] });
    mark(row, 'attached (transcript record)', e.records || 0, e.firstTs);
    mark(row, 'shell-route notice', e.shellNotices || 0, e.firstTs);
    mark(row, 'rule loader block', e.loaderBlocks || 0, e.firstTs);
  }
  for (const r of inv.rules) {
    if (r.alwaysOn || !r.globs.length) continue;
    const res = r.globs.map(globToRe);
    let n = 0;
    let first: string | null = null;
    for (const src of srcs) for (const [p, t] of Object.entries(src.fileTouches || {})) {
      const rel = projectRelPath(p, src.cwd || main.cwd);
      if (rel == null || !res.some((re) => re.test(rel))) continue;
      n += t.n;
      if (t.firstTs && (!first || t.firstTs < first)) first = t.firstTs;
    }
    const globRow = acc.rules.get(r.name);
    if (globRow) mark(globRow, 'glob proxy', n, first);
  }

  // --- MCP servers
  for (const src of srcs) for (const [server, m] of Object.entries(src.mcp || {})) mark(ensure(acc.mcps, server), 'calls', m.calls, m.firstTs);

  // --- plugins: which ones this session HAD, then what it did with them. Had = a registry record
  // reaches the session (`pluginReaches`), or the session's own roster lists a skill or agent under
  // the plugin's namespace. Used = a namespaced skill or command, one of its agents dispatched, a
  // `mcp__plugin_<p>_...` call, one of its hooks on record, or, for a language server, a
  // diagnostics attachment for an extension it maps (else an `LSP` call, which names no file).
  // A use the registry never placed there still proves the plugin was loaded, so it counts as
  // installed in that session too - `used` can never outrun `installed`.
  const plugins = acc.plugins.list || [];
  const rosterNs = new Set([...(main.availableSkills || []), ...(main.availableAgents || [])]
    .filter((n) => String(n).includes(':')).map((n) => String(n).split(':')[0]));
  const loadedHere = new Set(plugins.filter((p) => rosterNs.has(p.name) || pluginReaches(acc.plugins, p, main)).map((p) => p.name));
  // One hook command or file extension several plugins declare goes to the ones this session had,
  // and to every claimant only when it had none of them.
  const owners = <T extends { name: string }>(cands: T[]): T[] => {
    const here = cands.filter((p) => loadedHere.has(p.name));
    return here.length ? here : cands;
  };
  const tally = (key: 'hookCommands' | 'diagnostics'): Map<string, NTs> => {
    const m = new Map<string, NTs>();
    for (const src of srcs) for (const [k, e] of Object.entries(src[key] || {})) {
      const t = m.get(k) || { n: 0, firstTs: null };
      t.n += e.n;
      if (e.firstTs && (!t.firstTs || e.firstTs < t.firstTs)) t.firstTs = e.firstTs;
      m.set(k, t);
    }
    return m;
  };
  const lsp: NTs = { n: 0, firstTs: null };
  for (const src of srcs) {
    const t = (src.toolCalls || {}).LSP;
    if (!t) continue;
    lsp.n += t.calls;
    if (t.firstTs && (!lsp.firstTs || t.firstTs < lsp.firstTs)) lsp.firstTs = t.firstTs;
  }
  const pluginRow = (p: { name: string }): UseRow => ensure(acc.plugins_, p.name);
  for (const p of plugins) {
    const ns = namespaced.get(p.name);
    if (ns) mark(pluginRow(p), 'namespaced skill/command', ns.n, ns.firstTs);
    const pre = nsPreload.get(p.name);
    if (pre) mark(pluginRow(p), 'preloaded skill', pre.n, pre.firstTs);
    for (const ag of p.agents) { const dp = dispatched.get(ag); if (dp) mark(pluginRow(p), `agent ${ag}`, dp.n, dp.firstTs); }
    for (const src of srcs) {
      const pm = (src.pluginMcp || {})[p.name];
      if (pm) for (const [sv, n] of Object.entries(pm.servers)) mark(pluginRow(p), `mcp ${sv}`, n, pm.firstTs);
    }
    if (/-lsp$/.test(p.name) && lsp.n) mark(pluginRow(p), 'LSP call', lsp.n, lsp.firstTs);
  }
  for (const [k, e] of tally('hookCommands')) {
    for (const p of owners(plugins.filter((x) => (x.hookKeys || []).includes(k)))) mark(pluginRow(p), 'hook', e.n, e.firstTs);
  }
  for (const [ext, e] of tally('diagnostics')) {
    // A language server whose extension map could not be read claims only what no known map does.
    let cands = plugins.filter((x) => (x.exts || []).includes(ext));
    if (!cands.length) cands = plugins.filter((x) => /-lsp$/.test(x.name) && !(x.exts || []).length);
    for (const p of owners(cands)) mark(pluginRow(p), `diagnostics ${ext}`, e.n, e.firstTs);
  }
  for (const p of plugins) {
    const row = acc.plugins_.get(p.name);
    if (loadedHere.has(p.name) || (row && seen.has(row))) installRow(acc.plugins_, p.name, 'installed');
  }
  // A namespace no registry lists is scored here - in EVERY session that used it. Skipping a name
  // whose row already existed scored it only in the first session, so it never read above 1.
  const registered = new Set(plugins.map((p) => p.name));
  for (const [ns, e] of namespaced) if (!registered.has(ns)) mark(ensure(acc.plugins_, ns), 'namespaced skill/command', e.n, e.firstTs);
  for (const [ns, e] of nsPreload) if (!registered.has(ns)) mark(ensure(acc.plugins_, ns), 'preloaded skill', e.n, e.firstTs);

  for (const row of seen) row.sessionsUsed += 1;
}

const LAYER_LABEL = { skills: 'skills', agents: 'agents', rules: 'rules', plugins: 'plugins', mcps: 'MCP servers' };

function finishInventoryUse(acc: InventoryAcc) {
  const shape = (row: UseRow): UseShape => ({
    name: row.name,
    source: row.source,
    used: row.used,
    how: Object.entries(row.how).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`),
    firstUse: row.firstTs,
    installedIn: row.installedIn,
    sessionsUsed: row.sessionsUsed,
    ofSessions: acc.sessions,
  });
  const layer = (map: Map<string, UseRow>): UseShape[] => [...map.values()].sort(byName).map(shape);
  // A run spanning several projects has several inventories; name them all when they are few and
  // say how many when they are not - the label is what tells a reader whether a denominator is
  // this project's or the stack catalog's.
  const srcLine = (set: Set<string>): string => {
    const list = [...set];
    if (!list.length) return 'none reachable on this machine';
    return list.length <= 3 ? list.join('; ') : `${list.length} inventories across the run: ${list.slice(0, 3).join('; ')}, …`;
  };
  return {
    source: {
      skills_agents_rules: srcLine(acc.sources),
      plugins: acc.plugins.source,
      mcps: srcLine(acc.mcpSources),
      sessions: acc.sessions,
      inventories: acc.sources.size,
    },
    vintage: acc.vintage,
    skills: layer(acc.skills),
    agents: layer(acc.agents),
    rules: layer(acc.rules),
    plugins: layer(acc.plugins_),
    mcps: layer(acc.mcps),
  };
}

// One split, two renderers - the text block and the markdown section can never disagree.
// A name is UNUSED only when something installed it: a skill this corpus never installed anywhere
// cannot be a non-use finding, and listing it as one is the exact mistake the per-session
// inventory exists to prevent.
function inventoryLayers(invUse: InventoryUse) {
  const label = (r: UseShape): string => (r.installedIn && r.installedIn < r.ofSessions ? `${r.name} (installed in ${r.installedIn}/${r.ofSessions})` : r.name);
  return (['skills', 'agents', 'rules', 'plugins', 'mcps'] as const).map((key) => {
    const rows = invUse[key] || [];
    const installed = rows.filter((r) => r.installedIn > 0);
    return {
      key,
      label: LAYER_LABEL[key],
      used: rows.filter((r) => r.used === 'yes'),
      usedInstalled: rows.filter((r) => r.used === 'yes' && r.installedIn > 0).length,
      unused: rows.filter((r) => r.used === 'no' && r.installedIn > 0).map(label),
      notObservable: rows.filter((r) => r.used === 'not observable').map(label),
      observedOnly: rows.filter((r) => r.installedIn === 0 && r.used === 'yes').length,
      total: installed.length,
      rows: rows.length,
    };
  });
}

const usedCell = (r: UseShape): string => (r.ofSessions > 1 ? `yes (${r.sessionsUsed}/${r.ofSessions})` : 'yes');
const installedCell = (r: UseShape): string => (r.installedIn ? `${r.installedIn}/${r.ofSessions}` : '-');

// ---------- transcript analysis (main session or one subagent) ----------

// ---------- one quoted-span-and-heredoc discipline, four consumers ----------
// The same root defect appeared in the commit guard, the publish guard, this script's commit
// counter and this script's doc matcher: a literal sitting inside PROSE - a heredoc body, a quoted
// string - read as an invocation. Here it manufactured `git commits 12` for a session that made
// ZERO, and phantom `flow/COMMIT-GATE` writes, which is the exact fact a protocol check turns on
// (patched replay of the doc table: 61 rows -> 24).
//
// A heredoc body is DATA when it goes to `cat > file` and CODE when it is fed to an interpreter,
// so only the first kind is masked - blanking both would erase the python doc writes that reach a
// file from inside a heredoc, which is how this script sees batched doc I/O at all.
const INTERP_RE = /\b(?:python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|osascript|pwsh|powershell)\b/;
function maskHeredocs(cmd: unknown): string {
  return String(cmd).replace(
    /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?^[ \t]*\2[ \t\r]*$/gm,
    (m: string, _q: string, _tag: string, off: number, whole: string) => {
      const header = whole.slice(whole.lastIndexOf('\n', off) + 1, off);
      if (INTERP_RE.test(header)) return m;               // an inline script - real code
      const nl = m.indexOf('\n');
      return nl === -1 ? m : m.slice(0, nl) + m.slice(nl).replace(/[^\n]/g, ' ');
    },
  );
}
// Length-preserving and NON-space, so a masked span stays one opaque argument token rather than
// dissolving the command around it (that is what un-gated `git -C "<dir>" commit` in the guard).
const maskQuoted = (cmd: unknown): string => String(cmd)
  .replace(/'[^'\n]*'/g, (m) => m.replace(/[^\n]/g, 'x'))
  .replace(/"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, 'x'));
// The check classifier's masker: a quote-state walk, so a quoted span that crosses lines (a `perl -0pi -e '...'`
// script whose replacement text says `npx nx test <project>`) is text, and a `#` comment is text too - an apostrophe
// in it never opens a quote. Same length, newlines kept. An unterminated quote leaves the rest as written.
export function maskQuotedShell(cmd: unknown): string {
  const s = String(cmd);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '\\' && i + 1 < s.length) { out += s.slice(i, i + 2); i += 2; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(s.charAt(i - 1)))) {
      const nl = s.indexOf('\n', i);
      const end = nl < 0 ? s.length : nl;
      out += 'x'.repeat(end - i);
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
      if (j >= s.length) { out += s.slice(i); break; }
      out += s.slice(i, j + 1).replace(/[^\n]/g, 'x');
      i = j + 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

// ---------- is this file a FORK, and of which parent? ----------
// A FORK's transcript opens as a copy of its parent's rows, each copied row keeping the parent's
// snake-case `session_id` while `sessionId` is rewritten to the fork's own id - two forks of one
// conversation shared 90-92 assistant ids with their parent and the rollup counted that run three
// times. But a `/clear` does the same thing to the id and is NOT a fork: it starts a new session
// whose rows keep the previous id (verified against the current Claude Code docs - `/clear` starts
// a new session, a fork is `--fork-session` / `/fork`; and measured on 9 local transcripts, 51 to
// 2,300 foreign rows apiece, every one opening on `/clear`, ZERO assistant message ids shared with
// the named parent). Reading the id alone as 'already billed elsewhere' labelled 21 of 115 audited
// sessions that way - 329.4M tokens - and blanked their efficiency scorecards.
//
// So the id only NAMES a candidate parent; the proof is the MESSAGE. A row is prefix when its
// assistant `message.id` is in that parent's own transcript, and a file whose first `/clear`
// marker precedes its first assistant row is never a fork at all.
const ORIGIN_ID_RE = /"session_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f-]{27})"/;
const CLEAR_MARKER_RE = /<command-name>\s*\/?\s*clear\s*<\/command-name>/;
export async function forkParents(file: string, ownId: string, isSessionId: (x: string) => boolean): Promise<{ ids: Set<string>; origins: Set<string> }> {
  const out = { ids: new Set<string>(), origins: new Set<string>() };
  if (!isSessionId(ownId)) return out;
  // Pass 1, regex only - no JSON.parse, so naming the candidate parents costs one cheap scan.
  const candidates = new Set<string>();
  let sawAssistant = false;
  let clearOpened = false;
  await new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => {
      if (!sawAssistant) {
        if (CLEAR_MARKER_RE.test(l)) clearOpened = true;
        if (/"type"\s*:\s*"assistant"/.test(l)) sawAssistant = true;
      }
      const m = ORIGIN_ID_RE.exec(l);
      if (m && m[1] !== ownId) candidates.add(m[1] ?? '');
    });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
  if (clearOpened || !candidates.size) return out;
  // Pass 2: the named parent's own assistant message ids. A parent this machine cannot reach
  // proves nothing, so its rows stay this file's own - an undercount of the prefix is recoverable,
  // a whole session billed to someone else is not.
  const parentIds = new Map<string, Set<string>>();
  for (const origin of candidates) {
    const parent = path.join(path.dirname(file), `${origin}.jsonl`);
    if (!fs.existsSync(parent)) continue;
    const ids = new Set<string>();
    await readJsonl(parent, (o: Row) => { if (o.type === 'assistant' && o.message && o.message.id) ids.add(o.message.id); });
    if (ids.size) parentIds.set(origin, ids);
  }
  if (!parentIds.size) return out;
  // Pass 3: confirm the copy. Only foreign assistant rows are parsed, and the scan stops at the
  // first shared message id per parent - in a real fork that lands within the first rows.
  await new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => {
      if (parentIds.size === out.origins.size) return;
      const m = ORIGIN_ID_RE.exec(l);
      const origin = m ? m[1] ?? '' : '';
      if (!m || origin === ownId || out.origins.has(origin) || !parentIds.has(origin)) return;
      if (!/"type"\s*:\s*"assistant"/.test(l)) return;
      let o: Row;
      try { o = JSON.parse(l); } catch { return; }
      const id = o.type === 'assistant' && o.message ? o.message.id : null;
      if (id && parentIds.get(origin)?.has(id)) out.origins.add(origin);
    });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
  for (const origin of out.origins) for (const id of parentIds.get(origin) ?? []) out.ids.add(id);
  return out;
}

async function analyzeTranscript(file: string, window: TimeWindow | null | undefined): Promise<Stats> {
  // Rows proven to be a copied prefix are counted apart, and the ledger join runs over the tail.
  const ownId = path.basename(file, '.jsonl');
  const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
  const ownIsSession = SESSION_ID.test(ownId);
  const fork = await forkParents(file, ownId, (x) => SESSION_ID.test(x));
  const s: StatsBuilding = {
    file,
    cwd: null,                   // the project path on the machine that RAN this session
    fileTouches: {},             // path as the call named it -> { n, firstTs } - the rule glob proxy
    ruleAttachments: {},         // rule file name -> { records, shellNotices, firstTs }
    commandFirstTs: {},          // slash-command name -> first invocation ts
    availableSkills: null,       // the roster the harness gave THIS session (Set) - the installed set at the time
    availableAgents: null,       // the agent types it registered (Set)
    loadedSkillBodies: {},       // skill -> { chars, headings, path, ts, via } - the body the session really loaded
    slashSkillRuns: {},          // slash command -> true when its expansion carried a skill body: a skill run, roster or not
    forkPrefix: { rows: 0, msgs: 0, cacheRead: 0, cacheCreate: 0, output: 0, toolCalls: 0, sessionIds: [] },
    costState: null,             // the cost-state record's own totals - the only side that sees the harness's recap calls
    toolCallIdx: [],             // { ts, tool } per tool_use outside the fork prefix - the per-side ledger join
    total: newTally(),
    byModel: {},                 // model -> tally
    toolCalls: {},               // tool name -> { calls, resultChars, errors }
    skillInvocations: {},        // skill slug -> { calls, injectedChars }
    skillAttribution: {},        // skill slug -> { msgs, output }
    mcp: {},                     // server -> { calls, resultChars, errors, tools: {tool: n} }
    pluginMcp: {},               // plugin -> { calls, servers: {server: n}, firstTs } - `mcp__plugin_<p>_<s>__*` only
    hookCommands: {},            // hookCommandKey of a hook row's command -> { n, firstTs }
    diagnostics: {},             // file extension -> { n, firstTs } - one per diagnostics attachment naming it
    agentDispatches: [],      // Agent/Task tool_use in THIS transcript: {id, desc, subagentType}
    docTouches: {},              // <docs-root>-relative path -> { reads, writes }
    styleRuleAttaches: 0,        // generated project-code-style rule attachments seen in this transcript
    styleInjections: 0,          // legacy inject-code-style hook firings seen in this transcript
    userPrompts: 0,
    compactions: 0,
    compactionEvents: [],        // { ts, pre, post, dropped, durationMs } - one row per compaction
    stopHookBlocks: 0,           // Stop-hook denials: an isMeta user STRING, invisible to is_error
    harnessDenials: 0,           // denials that are the HARNESS's, not a stack hook's - kept out of hook-blk
    denialsByHook: {},           // hook file name (or '(unattributed)') -> denials attributed to it
    rewritesByHook: {},          // hook file name -> calls whose input it REWROTE (`updatedInput`)
    hookTimeouts: {},            // hook file name -> { timedOut, cancelled, maxMs, timeoutMs, events } - `hook_cancelled` rows
    hookCancelsByCall: {},       // tool_use id -> [{ hook, ms, timedOut }] - the cancels a call's own hooks took
    topResults: [],              // the N biggest tool results, each with the call's own label
    peakCtx: 0,                  // largest per-message context carried, and where
    peakCtxAt: null,
    floorCtx: 0,                 // smallest per-message context = the standing inventory
    preloadedSkills: {},         // skill -> first ts: a seat's frontmatter preload, written as an isMeta command row
    firstMsgCtx: 0,              // the first message's context, and the user / meta text sent ahead of it - when the
    floorPromptChars: 0,         // floor IS that first message, the session's own opening prompt is inside it
    modelIdsFull: [],            // model ids WITH their window suffix, from cost-state
    modelIdReminder: null,       // the id the SESSION was told it is running, from its own reminder
    userInterrupts: 0,           // '[Request interrupted by user]' markers - a stop, never an error
    lastInterruptTs: null,
    totalCostUSD: null,
    thinkingTokens: 0,           // from cost-state.modelUsage - unattributable to any one message
    commandInvocations: {},      // slash-command name -> count (from <command-name> markers)
    apiErrors: 0,
    apiErrorEvents: [],          // { ts, ctx } - the context level each API error fired at
    firstTs: null,
    lastTs: null,
    spikes: [],                  // top context jumps: {ts, delta, ctx, causes}
    toolCallTs: [],              // one timestamp per tool_use - lets the hook-log join count only in-window calls
    skillTimeline: [],           // { ts, skill|null } - stamp changes in THIS transcript; lets
                                 // the report suggest (never charge) a skill for seats whose
                                 // own transcripts carry no stamp, from their dispatch window
    efficiency: {                // the practice scorecard - measured here, judged in the report
      cacheMisses: 0, cacheMissTokens: 0, expectedRebuilds: 0, expectedRebuildTokens: 0, cacheMissAt: [],
      compactionRereads: [],     // one per compaction: { ts, candidates, files, chars }
      buildDirReads: { calls: 0, chars: 0, paths: {} },
      checks: { test: { calls: 0, chars: 0, scoped: 0, whole: 0 }, build: { calls: 0, chars: 0 }, lint: { calls: 0, chars: 0 }, ci: { calls: 0, chars: 0 } },
      commitsChecked: 0, commitsUnchecked: [],
      greenClaims: 0, unverifiedGreenClaims: [], greenClaimsInAsks: 0,
      correctionStreaks: [],     // the hook's strict detector: timestamps where it would fire
      correctionTurns: 0,        // short user turns right after a 1,500+ char answer (assistant rows merged)
      correctionsSaved: 0,       // correction turns (the hook's marker test) followed by a memory store within SAVE_WINDOW replies
      correctionsUnsaved: [],    // timestamps of the ones that were not
      longAnswered: 0,           // 1,500+ char answers a user turn followed
      finalAnswers: 0, overBudget: 0, longAnswers: 0,   // final answers over ANSWER_BUDGET / over LONG_ANSWER chars of prose
      navigation: { reads: 0, located: 0, symbolLocated: 0, grepLocated: 0, symbolCalls: 0, grepCalls: 0 },
    },
    gitCommits: 0, prMerges: 0, clearTs: null, ccVersion: null,
    unheldStopCandidates: [],    // { stopTs, userTs } - free-text user turn right after a no-tool end_turn: candidate unheld gate for the report's protocol sweep (measured: 5 reports stamped PASS over these)
  };
  const msgReg = new Map<string, MsgRec>();       // message.id -> {model, skill, carried, u:{in,cc,cr,out}} folded max per field
  const seenToolUse = new Set<string | undefined>();  // tool_use id dedup across duplicated assistant lines
  const toolById = new Map<string | undefined, ToolInfo>();
  // doc writes seen in a Bash command, tallied only once the result shows it executed
  const pendingDocTouch = new Map<string | undefined, [string, DocTouchState][]>();     // tool_use id -> { name, skill }
  const pendingDocsJs = new Map<string | undefined, Set<string>>();       // tool_use id -> Set of docs.js verbs the call ran (show, toc, set, where)
  const pendingGitActs = new Map<string | undefined, { commits: number; merges: number; checked: boolean; ts: string | null }>();      // tool_use id -> { commits, merges } - released on a non-error result
  const promptParents = new Set<string>();       // parentUuid of a counted user turn - siblings are the same turn
  // The ["…/hooks/<file>.js"] bracket is an ATTRIBUTION signal, never the test for a denial: the
  // JSON permission-decision route carries no bracket at all. An unattributable denial still counts,
  // it just lands in its own bucket - the transcript alone records which TOOL was denied, never
  // which hook, and that is the whole reason the hook-block ledger exists.
  const attributeDenial = (text: string, ts: string | undefined): void => {
    // The bracket the harness prints is `[node "<path>/hooks/<file>.js"]` - the interpreter, a
    // SPACE, then the quoted path. The first shape of this pattern allowed no space before the
    // quote and required the quote to sit right after `[`, so it matched none of the 90 real stack
    // denials in the audit corpus and every one of them landed in `(unattributed)` - the bucket
    // meant for the JSON permission-decision route, which made a working attribution look absent.
    // Windows paths arrive backslashed, so both separators are accepted.
    const m = /\[[^\]]*[\/\\]hooks[\/\\]([A-Za-z0-9._-]+\.js)/.exec(text);
    const key = m ? m[1] ?? '' : '(unattributed)';
    s.denialsByHook = s.denialsByHook || {};
    s.denialsByHook[key] = (s.denialsByHook[key] || 0) + 1;
    // A denial the bracket cannot name is still attributable from the OUTSIDE: every guard writes
    // its own block-ledger row within milliseconds of denying (measured: 0.3s on the case that
    // filed this). Keep the timestamp so the report can join it instead of naming a phantom guard.
    if (!m && ts) (s.unattributedDenials = s.unattributedDenials || []).push(ts);
  };
  let prevCtx: number | null = null;
  let prevMsgReg: MsgRec | null = null;           // the previous API message's folded usage - its output is in the next context too
  let liveImgTok = 0;              // measured image tokens still in context - re-sent on every message until a reset
  let pending: Pending[] = [];               // tool results since the previous counted assistant msg
  // One real compaction emits TWO lines (a system compactMetadata + a user isCompactSummary,
  // ms apart) - counting both doubled the number in four audited bundles. Count boundaries;
  // fall back to summaries only for a transcript that carries no boundary lines at all.
  let compactMeta = 0, compactSummary = 0;
  // The idle-compaction timing: the last main-thread reply and whether anything since it could start a model call (a
  // command row is a prompt command unless a local command's output row follows it); the span before each boundary.
  let idleReplyTs: string | null = null, idlePrompt = false, idleCommand = false, replySinceBoundary = true, spanBeforeBoundary: string | null = null;
  // attributionSkill drops to undefined at an async task-notification and never recovers for
  // the rest of a run (measured: ~2h of one skill's session unattributed). Carry the last
  // stamp forward - reset at a compaction or a new slash command - and count carried msgs
  // separately so the report can say how much attribution is inferred vs stamped.
  let lastSkill: string | null = null;
  // A skill invoked within a few messages of another skill's own invocation is that skill's
  // in-protocol reference load (a reviewer loading the house style skill), not a new phase.
  // Without this the stamp switches to the companion and the parent's whole run is
  // misattributed (measured: a review that caught 2 MATERIAL findings shipped in a report
  // as '1 msg - not a review pass of substance').
  const companionOf: Dict<string> = {};          // skill -> the parent skill it was loaded in service of
  let activeInvoke: { skill: string; msgs: number } | null = null;         // { skill, msgs } - last non-companion Skill call + msgs since
  let askSinceInvoke = false;      // an AskUserQuestion between the parent invoke and a Skill
  // --- the scorecard's per-transcript trackers ---
  let prevCache: { cr: number; cc: number } | null = null;            // { cr, cc } of the previous first-sighted API message
  let afterCompaction = false;     // the next API message is an EXPECTED rebuild, not a miss
  const rereadTrackers: { ts: string | null; before: Set<string>; seen: Set<string>; files: number; chars: number }[] = [];
  const rosters: { skills: Set<string> | null; agents: Set<string> | null } = { skills: null, agents: null };   // the roster Sets, sorted into s.availableSkills / s.availableAgents at the end
  const readPaths = new Set<string>();     // every file read so far, by the path the call named
  let toolSeq = 0;                 // tool_use ordinal in this transcript
  const navRecent: (string | null)[] = [];            // locate class of the last NAV_WINDOW own tool calls
  let lastCheckSeq = -1;           // ordinal of the last test / build / lint / ci-status call
  const checkLogs = new Set<string>();     // files a check redirected its output into - a later read of one is its result
  let turnHadCheck = false;        // a check ran, or a seat was dispatched, since the last human turn
  const msgText = new Map<string | undefined, string>();       // message.id -> text so far (one message arrives as several rows)
  const turns: { role: string; len: number; interrupt?: boolean }[] = [];                // { role, len } - the correction-streak view, as the hook builds it
  let pendingSaves: { ts: string | null; left: number }[] = [];           // corrections still inside their save window: { ts, left }
  let lastAsstId: string | null = null;
  // A carried stamp ends at the next HUMAN turn that does not CONTINUE the run, not only at the
  // next Skill call: a new request is a new phase, and the carry otherwise charged that phase to
  // whatever skill was last active (measured: one run's later phases billed to a skill that had
  // stopped). A continuation says only 'keep going' - it opens nothing, so the stamp survives it.
  const CONTINUATION_RE = /^(?:y|yes|yep|yeah|ok|okay|k|sure|go|go on|go ahead|continue|proceed|next|do it|carry on|again)\b[\s.!,]*$/i;
  const continuesRun = (t: string): boolean => t.length <= 60 && CONTINUATION_RE.test(t);
  const onHumanTurn = (typed: unknown, ts: string | null | undefined): void => {
    turnHadCheck = false;
    const t = String(typed || '').trim();
    if (!t || /^</.test(t)) return;
    // A human turn closes one reply for every correction still waiting on a memory store.
    pendingSaves = pendingSaves.filter((p) => {
      p.left -= 1;
      if (p.left > 0) return true;
      s.efficiency.correctionsUnsaved.push(p.ts);
      return false;
    });
    if (!continuesRun(t)) {
      if (lastSkill) s.skillTimeline.push({ ts: ts || null, skill: null });
      lastSkill = null;
    }
    const interrupt = /^\[Request interrupted by user/.test(t);
    turns.push({ role: 'user', len: t.length, interrupt });
    // the loose pair first: the answer before this turn, consecutive assistant rows merged
    {
      let j = turns.length - 2, alen = 0;
      while (j >= 0 && turns[j]?.role === 'assistant') { alen += turns[j]?.len ?? 0; j -= 1; }
      if (alen >= STREAK_LONG) {
        s.efficiency.longAnswered += 1;
        if (t.length <= STREAK_SHORT) s.efficiency.correctionTurns += 1;
      }
    }
    // A correction waiting on a save: the hook's single-turn test - an answer before it (an
    // interruption row between them does not count), at most STREAK_SHORT chars, a marker.
    if (!interrupt && t.length <= STREAK_SHORT && correctionMarker(t)) {
      let k = turns.length - 2;
      while (k >= 0 && turns[k]?.role === 'user' && turns[k]?.interrupt) k -= 1;
      if (k >= 0 && turns[k]?.role === 'assistant') pendingSaves.push({ ts: ts || null, left: SAVE_WINDOW });
    }
    let streak = 0;
    for (let i = turns.length - 1; i >= 1; i -= 2) {
      const u = turns[i], a = turns[i - 1];
      if (!u || !a) break;
      if (u.role !== 'user' || a.role !== 'assistant' || u.len === 0 || u.len > STREAK_SHORT || a.len < STREAK_LONG) break;
      streak += 1;
    }
    if (streak === STREAK_TURNS) s.efficiency.correctionStreaks.push(ts || null);
  };
  const openCompactionTracker = (ts: string | undefined): void => {
    afterCompaction = true;
    liveImgTok = 0;                // the summary carries no image
    rereadTrackers.push({ ts: ts || null, before: new Set(readPaths), seen: new Set<string>(), files: 0, chars: 0 });
  };
                                   // call means the user gated a NEW phase - never fold it as
                                   // a companion (measured: a post-gate flow folded into the
                                   // ask-side skill and reported as its cost)
  let lastToolName: string | null | undefined = null;         // attributes isMeta skill-body injections to spike causes
  let slashPending: { name: string } | null = null;         // { name } - a slash command whose expansion row has not arrived yet
  const skillCallIds = new Map<string | undefined, string>();  // Skill tool_use id -> skill: its body arrives as an isMeta row naming that id
  const callIdxById = new Map<string | undefined, ToolCallIx>();   // tool_use id -> its toolCallIdx entry, which takes the result's timestamp
  const rewriteOf = new Map<string | undefined, string[]>();     // tool_use id -> the hooks that rewrote its input before it ran
  let lastSkillResult: string | null | undefined = null;      // the Skill call whose result came last, for a body row that names no id
  let prevAssistantNoTool: string | null = null;  // ts of an end_turn assistant msg with no tool_use
  // Usage audit 2026-11-03 U03: a candidate counts only while a FLOW is open - a typed flow command or a flow skill's
  // Skill call opens it, a tool call writing a `Completed:` stamp or a /clear closes it - since a stop contract binds only
  // inside a flow; and a COMMIT-GATE receipt carrying a probe of what ran checks the next commit (the receipt quotes checks
  // from earlier turns; 'NOT RUN' checks nothing).
  let stopFlowOpen = false;
  // PF1: a plan folder closes on the engine's `complete ok` line in the result of the call that ran `complete`
  const planCompleteCalls = new Set<string | undefined>();
  let receiptProbed = false;
  const stopCandidate = (ts: string | undefined): void => { if (prevAssistantNoTool) { if (stopFlowOpen) s.unheldStopCandidates.push({ stopTs: prevAssistantNoTool, userTs: ts || null }); prevAssistantNoTool = null; } };
  await readJsonl(file, (o: Row, raw: string) => {
    const origin = typeof o.session_id === 'string' ? o.session_id : typeof o.sessionId === 'string' ? o.sessionId : null;
    // The id alone is a candidate, never the verdict: an assistant row is prefix only when the
    // parent's transcript holds its message id, and the other row types only inside a file some
    // assistant row already proved to be a copy of that parent.
    const foreignOrigin = ownIsSession && !!origin && origin !== ownId && fork.origins.has(origin);
    const rowMsgId = o.type === 'assistant' && o.message && typeof o.message.id === 'string' ? o.message.id : null;
    const foreign = foreignOrigin && (rowMsgId ? fork.ids.has(rowMsgId) : true);
    if (foreign) {
      s.forkPrefix.rows += 1;
      if (!s.forkPrefix.sessionIds.includes(origin)) s.forkPrefix.sessionIds.push(origin);
    }
    // What the session sent before its first answer - the typed prompt and a slash run's expansion - is the session's
    // own, not the install's: a /task-solve opening of ~112k chars sat inside a '139.4k standing inventory' that the
    // report charged to the install (audit 2026-10-10 C06, 8f44a003).
    if (!foreign && !s.firstMsgCtx && o.type === 'user' && o.message) {
      const c = o.message.content;
      s.floorPromptChars += typeof c === 'string' ? c.length
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').reduce((n, b) => n + String(b.text || '').length, 0) : 0;
    }
    if (window && o.timestamp) {
      const ts = Date.parse(o.timestamp);
      if ((window.from != null && ts < window.from) || (window.to != null && ts > window.to)) return;
    }
    // An ATTACHMENT is context the session paid for and the accumulator never saw: the largest
    // spike in one bundle printed as '(prompt/attachment only)' with no cause at all, because
    // attachment records never entered `pending`. A file the session itself edited comes back as
    // an attachment too (`edited_text_file`), which an install RUN generates by the dozen.
    if (o.type === 'user' && Array.isArray(o.attachments)) {
      for (const at of o.attachments) {
        const body = typeof at === 'string' ? at : JSON.stringify(at || '');
        pending.push({ name: `attachment:${(at && typeof at === 'object' && at.type) || 'text'}`, chars: body.length });
      }
    }
    if (!s.cwd && typeof o.cwd === 'string' && o.cwd) s.cwd = o.cwd;
    // A path-scoped rule ATTACH is observable after all, on two records, both measured in the
    // audit corpus: the harness writes a row whose `attachment.type` is `nested_memory` naming the
    // rule file it just loaded (190 rows across the collection, 11 distinct rules), and
    // guard-read-whole-file's shell-route reminder arrives as a `hook_additional_context`
    // attachment naming the governing rule (157 rows, 10 distinct rules). Neither is inferred, so
    // the glob proxy the report also prints is a FLOOR under them, never the only signal.
    {
      const ats = [];
      if (o.attachment && typeof o.attachment === 'object') ats.push(o.attachment);
      if (Array.isArray(o.attachments)) for (const a of o.attachments) if (a && typeof a === 'object') ats.push(a);
      for (const at of ats) {
        const bump = (ruleFile: string, key: 'records' | 'shellNotices' | 'loaderBlocks'): void => {
          const e = s.ruleAttachments[ruleFile] || (s.ruleAttachments[ruleFile] = { records: 0, shellNotices: 0, loaderBlocks: 0, firstTs: null });
          e[key] += 1;
          if (o.timestamp && (!e.firstTs || o.timestamp < e.firstTs)) e.firstTs = o.timestamp;
        };
        // The session's OWN statement of what it had: the harness writes the skill roster it gave
        // the model (`skill_listing`, carrying `names`) and the agent types it registered
        // (`agent_listing_delta`). That is the installed set AT THE TIME, which the project
        // directory on disk stops being the moment the install moves - the drift that had reports
        // scoring a session against skills it never had.
        // A prompt the person typed while the model was busy arrives as a `queued_command` attachment, never as a user
        // row - one authorized a seat dispatch, and the header read 'user prompts 3' over 5 (audit 2026-10-10, bda299a8
        // and a6a24815). A task notification rides the same attachment and is no person.
        if (at.type === 'queued_command' && !foreign && at.commandMode !== 'task-notification'
          && (at.humanTurn === true || (at.origin && at.origin.kind === 'human'))) {
          const p = at.prompt;
          const typed = typeof p === 'string' ? p : Array.isArray(p) ? p.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '';
          s.userPrompts++;
          s.queuedPrompts = (s.queuedPrompts || 0) + 1;
          onHumanTurn(typed, o.timestamp || at.timestamp);
          stopCandidate(o.timestamp);
        }
        // What the session was GIVEN as standing instructions - each CLAUDE.md / AGENTS.md / always-on rule with its
        // text - is the session-start `instructions` attachment. The analyzer never read it, so the floor was one number
        // and a rule loaded under its old and new name was invisible (audit 2026-10-10, d37841e9: 34,059 chars twice).
        if (at.type === 'instructions' && Array.isArray(at.files) && !foreign && !s.instructionFiles) {
          s.instructionFiles = at.files.filter((x) => x && typeof x.path === 'string').map((x) => ({
            path: (x.path ?? '').replace(/\\/g, '/'), type: x.type || null, chars: typeof x.content === 'string' ? x.content.length : 0,
          }));
        }
        if (at.type === 'skill_listing') {
          const names = Array.isArray(at.names) && at.names.length ? at.names
            : [...String(at.content || '').matchAll(/^- ([A-Za-z0-9_:.-]+):/gm)].map((m) => m[1] ?? '');
          if (names.length) { rosters.skills = rosters.skills || new Set<string>(); for (const n of names) rosters.skills.add(n); }
        } else if (at.type === 'agent_listing_delta') {
          if (Array.isArray(at.addedTypes) && at.addedTypes.length) {
            rosters.agents = rosters.agents || new Set<string>();
            for (const n of at.addedTypes) rosters.agents.add(n);
          }
          if (Array.isArray(at.removedTypes) && rosters.agents) for (const n of at.removedTypes) rosters.agents.delete(n);
        } else if (at.type === 'invoked_skills') {
          // The BODY the session actually loaded, verbatim. It is the only reference a 'the session
          // broke rule X' claim can be checked against - today's SKILL.md is a different document.
          for (const sk of Array.isArray(at.skills) ? at.skills : []) {
            if (!sk || !sk.name) continue;
            const body = loadedBodyOf(sk.content);
            if (!body) continue;
            s.loadedSkillBodies[sk.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: sk.path || null, ts: o.timestamp || null, via: (s.loadedSkillBodies[sk.name] || {}).via };
          }
        }
        // A hook's run is on record when the row names its command: `hook_success`, the error and
        // cancel rows, and a blocking error's inner object. A `hook_additional_context` row names
        // none (measured: 3,470 UserPromptSubmit rows, no command on any), so it proves no owner.
        if (typeof at.type === 'string' && at.type.startsWith('hook_')) {
          const cmd = at.command || (at.blockingError && typeof at.blockingError === 'object' ? at.blockingError.command : null);
          if (cmd) {
            const k = hookCommandKey(cmd);
            const e = s.hookCommands[k] || (s.hookCommands[k] = { n: 0, firstTs: o.timestamp || null });
            e.n += 1;
          }
          // A hook the harness CANCELLED - at its timeout (`timedOut`) or otherwise - gave no verdict: a PreToolUse gate that
          // times out does not gate, and the instrumentation hook writes no ledger row, so its call reads UNJOINED (audit
          // 2026-10-11, session 2ca8e8ee: 5 timeouts against the 10s cap, one the stop contract's ask-shape gate).
          if (at.type === 'hook_cancelled' && !foreign) {
            const hook = hookFileOf(at);
            const e = s.hookTimeouts[hook] || (s.hookTimeouts[hook] = { timedOut: 0, cancelled: 0, maxMs: 0, timeoutMs: null, events: {} });
            if (at.timedOut) e.timedOut += 1; else e.cancelled += 1;
            if (Number(at.durationMs) > e.maxMs) e.maxMs = Number(at.durationMs);
            if (at.timeoutMs != null) e.timeoutMs = Number(at.timeoutMs);
            const ev = [at.hookEvent || String(at.hookName || '').split(':')[0] || '?', String(at.hookName || '').split(':')[1] || ''].filter(Boolean).join(' ');
            e.events[ev] = (e.events[ev] || 0) + 1;
            if (at.toolUseID) (s.hookCancelsByCall[at.toolUseID] = s.hookCancelsByCall[at.toolUseID] || []).push({ hook, ms: Number(at.durationMs) || null, timedOut: !!at.timedOut });
          }
          // A PreToolUse hook that answers `hookSpecificOutput.updatedInput` REWROTE the call: what ran is not what the
          // model wrote, so an error on that call is the rewrite's first suspect (audit 2026-10-11, session ae38c08f: a
          // guard's rewrite of 1 of 149 Bash calls caused its error, and the report blamed the model's heredoc).
          if (at.type === 'hook_success' && !foreign && at.toolUseID && String(at.stdout || '').includes('updatedInput')) {
            const hso = (hookJsonOf(at.stdout) || {}).hookSpecificOutput;
            if (hso && hso.updatedInput && typeof hso.updatedInput === 'object') {
              const hook = hookFileOf(at);
              const list = rewriteOf.get(at.toolUseID) || [];
              if (!list.includes(hook)) {
                if (!list.length) {
                  const name = (toolById.get(at.toolUseID) || {}).name || String(at.hookName || '').split(':')[1] || null;
                  const t = name && s.toolCalls[name];
                  if (t) t.rewrites = (t.rewrites || 0) + 1;
                }
                list.push(hook);
                rewriteOf.set(at.toolUseID, list);
                s.rewritesByHook[hook] = (s.rewritesByHook[hook] || 0) + 1;
              }
            }
          }
        } else if (at.type === 'diagnostics' && Array.isArray(at.files)) {
          // A language server's findings for the files it watched - the `*-lsp` plugins' use, which
          // no tool call shows. One count per attachment per extension it names.
          const exts = new Set<string>();
          for (const fl of at.files) {
            const m = /(\.[A-Za-z0-9]+)$/.exec(String((fl && fl.uri) || ''));
            if (m) exts.add(m[1] ?? '');
          }
          for (const x of exts) {
            const e = s.diagnostics[x] || (s.diagnostics[x] = { n: 0, firstTs: o.timestamp || null });
            e.n += 1;
          }
        }
        if (at.type === 'nested_memory') {
          const p = String(at.displayPath || at.path || '').replace(/\\/g, '/');
          const m = /(?:^|\/)\.claude\/rules\/([^/]+\.md)$/.exec(p);
          if (m) bump(m[1] ?? '', 'records');
        } else if (at.type === 'hook_additional_context') {
          const txt = Array.isArray(at.content) ? at.content.join('\n') : String(at.content || '');
          // one notice can name its rule twice - the notice is the event, not each mention
          const named = new Set([...txt.matchAll(/(?:\.claude|\.alfred[\\/]stack)[\\/]rules[\\/]([A-Za-z0-9._-]+\.md)/g)].map((x) => x[1] ?? ''));
          // the rule loader's block: one `## <name> (<path>)` heading per rule sent, a continued chunk not counted again
          const sent = new Set([...txt.matchAll(/^## ([A-Za-z0-9._-]+) \([^)\n]+\.md\)$/gm)].map((x) => `${x[1]}.md`));
          for (const r of named) if (!sent.has(r)) bump(r, 'shellNotices');
          for (const r of sent) bump(r, 'loaderBlocks');
        }
      }
    }
    if (STYLE_RULE_MARKERS.some((m) => raw.includes(m))) s.styleRuleAttaches++;
    if (STYLE_INJECT_MARKERS.some((m) => raw.includes(m))) s.styleInjections++;
    // The session's window is its ACTIVITY - a user, assistant, system or attachment row. A queued `/clear` 3h41m after
    // the last turn (a `queue-operation` row) stretched 'Session 5h 17m' and read the ledger as covering ~30% of it
    // (audit 2026-10-10, bc2fa83e); such a tail is kept apart and printed as idle.
    const lastBefore = s.lastTs;
    if (o.timestamp) {
      if (!s.anyFirstTs) s.anyFirstTs = o.timestamp;
      if (!s.anyLastTs || o.timestamp >= s.anyLastTs) { s.anyLastTs = o.timestamp; s.anyLastType = o.type || null; }
      if (ACTIVITY_ROW_TYPES.has(o.type)) { if (!s.firstTs) s.firstTs = o.timestamp; s.lastTs = o.timestamp; }
    }
    if (o.type === 'assistant' && !o.isSidechain && o.message && o.message.model !== '<synthetic>') {
      idleReplyTs = o.timestamp || null; idlePrompt = false; idleCommand = false; replySinceBoundary = true;
    } else if (o.type === 'user' && o.message) {
      const c = o.message.content;
      const first = typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
      if (localOnlyRow(o)) { if (/^\s*<local-command-std(?:out|err)>/.test(first)) idleCommand = false; }
      else if (/^\s*<command-(?:name|message)>/.test(first)) idleCommand = true;
      else idlePrompt = true;
    }
    if (isIdleNotice(o)) {
      const last = s.compactionEvents[s.compactionEvents.length - 1];
      if (last && last.ts && Math.abs(Date.parse(o.timestamp || '') - Date.parse(last.ts)) <= 30000) last.idle = true;
    }
    if (!s.ccVersion && o.version) s.ccVersion = o.version;
    // TWO records name the model, and they can DISAGREE: `cost-state.modelUsage` keys off the id
    // the billing rows carry, while the session's own reminder names the id it was STARTED on
    // (measured: a bundle whose cost-state said one tier and whose reminder said another - the
    // report picked the wrong window and judged the fresh-session gate against the wrong number).
    // Keep both and say which answered; the reminder is the session's own statement about itself.
    if (!s.modelIdReminder) {
      const mid = raw.match(/exact model ID is ([A-Za-z0-9._:@[\]-]+)/);
      if (mid) s.modelIdReminder = (mid[1] ?? '').replace(/[.,'"`]+$/, '');
    }
    // An interrupt is the USER stopping the turn - it is not a tool error and not a hook block,
    // and a session that ENDS on one ended by hand. Neither fact had a home in the report, so an
    // abandoned run read as a completed one (measured: two rejected approvals, then the marker,
    // then nothing - reported as a clean close).
    // Counted on the PARSED row's own text, never on the raw line: the same marker travels inside
    // a tool_result payload (a grep of a transcript prints it), a queued-command attachment and a
    // queue-operation record, and those outnumbered the real thing - measured across one project's
    // transcripts: 6 genuine interrupts against 7 raw-line hits, none of the 7 an interrupt.
    if (o.type === 'user' && o.message) {
      const c = o.message.content;
      const ownText = typeof c === 'string' ? c
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '';
      if (ownText.includes('[Request interrupted by user')) {
        s.userInterrupts += 1;
        if (o.timestamp) s.lastInterruptTs = o.timestamp;
      }
    }
    // `cost-state` is a record in this same file, and it is the ONLY place two facts survive:
    // the THINKING tokens (billed, attributable to no single message - 86,346 in one session, with
    // all 116 thinking blocks empty, so spike residuals could never be closed), and the model id
    // WITH its window suffix (`claude-opus-5[1m]`) - every assistant message strips it, and the
    // fresh-session threshold is chosen by exactly that suffix.
    if (o.type === 'cost-state' && o.modelUsage) {
      // the record is CUMULATIVE and written more than once per session - take the largest,
      // so a resume that restarts the counter cannot shrink the total
      const think = Object.values(o.modelUsage).reduce((n, v) => n + ((v && v.thinkingTokens) || 0), 0);
      if (think > s.thinkingTokens) s.thinkingTokens = think;
      for (const id of Object.keys(o.modelUsage)) if (!s.modelIdsFull.includes(id)) s.modelIdsFull.push(id);
      if (o.totalCostUSD != null && (s.totalCostUSD == null || o.totalCostUSD > s.totalCostUSD)) s.totalCostUSD = o.totalCostUSD;
      // The bill's own totals: the harness's post-turn recap call (`away_summary`) is billed and
      // written to no transcript row, so this is the only side that sees it.
      const sum = (k: keyof ModelUsage): number => Object.values(o.modelUsage ?? {}).reduce((n, v) => n + ((v && v[k]) || 0), 0);
      const cr = sum('cacheReadInputTokens');
      if (!s.costState || cr > s.costState.cacheRead) s.costState = { cacheRead: cr, cacheCreate: sum('cacheCreationInputTokens'), input: sum('inputTokens'), output: sum('outputTokens') };
    }
    if (o.compactMetadata) {
      compactMeta++;
      // The metadata was read and only a COUNT was printed - 738,247 dropped tokens and 4m02s of
      // wall clock discarded across one session's compactions, the single largest unexplained
      // number in several reports.
      const cm = o.compactMetadata;
      const pre = cm.preTokens ?? cm.preCompactTokens ?? null;
      const post = cm.postTokens ?? cm.postCompactTokens ?? null;
      s.compactionEvents.push({
        ts: o.timestamp || null,
        pre,
        post,
        dropped: pre != null && post != null ? pre - post : null,
        durationMs: cm.durationMs ?? cm.duration ?? null,
        trigger: cm.trigger || null,
        idle: cm.trigger === 'auto' && idleByTiming({ gapMs: Date.parse(o.timestamp || '') - (Number(cm.durationMs ?? cm.duration) || 0) - Date.parse(idleReplyTs || ''),
          promptSince: idlePrompt || idleCommand, preTokens: Number(pre), floor: idleFloor(process.env) }),
      });
      spanBeforeBoundary = lastBefore;
      replySinceBoundary = false;
      if (lastSkill) s.skillTimeline.push({ ts: o.timestamp || null, skill: null });
      lastSkill = null;
      openCompactionTracker(o.timestamp);
    }
    if (o.isCompactSummary) {
      compactSummary++;
      // a transcript generation with no boundary line: the summary is the only marker
      if (compactMeta === 0) openCompactionTracker(o.timestamp);
    }
    // Record the context level each API error fired at - reports guessed at causes when
    // errors clustered at high ctx (measured: 22 errors at ~200k ctx read as flakiness).
    if (o.isApiErrorMessage) { s.apiErrors++; s.apiErrorEvents.push({ ts: o.timestamp || null, ctx: prevCtx }); }
    // Count slash commands only from the session's OWN user turns - the old whole-line scan
    // also matched markers quoted inside tool_result payloads (measured: a foreign session's
    // /exit surfaced as this session's own invocation in two bundles), and a non-global
    // match dropped every marker after the first on a line.
    // A slash run's body is the isMeta row the expansion writes right after the command (`Base directory for this
    // skill: ...`), never an `invoked_skills` attachment - and a manual-only skill is in no roster, so without it the
    // run read as a harness command (11b595da: 'No skill or slash-command run', 'used 0 of 72').
    // A Skill CALL's body is the same isMeta row, written after the call's result and naming the call in
    // `sourceToolUseID` - read only from `invoked_skills` (a compaction's copy), 12 of 14 vintage rows of an
    // uncompacted session said 'body not captured' over a body the transcript held (audit 2026-10-10 C04).
    const metaText = (o.type === 'user' && o.isMeta && o.message) ? (() => {
      const c = o.message.content;
      return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '';
    })() : '';
    const callSkill = metaText && /^Base directory for this skill:/.test(metaText)
      ? (o.sourceToolUseID ? skillCallIds.get(o.sourceToolUseID) : (!slashPending && lastSkillResult)) || null
      : null;
    if (callSkill) {
      const body = loadedBodyOf(metaText);
      const dir = (/^Base directory for this skill:\s*(.*)/.exec(metaText) || [])[1] || null;
      if (body) s.loadedSkillBodies[callSkill] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: dir && dir.trim(), ts: o.timestamp || null, via: 'skill' };
      lastSkillResult = null;
    } else if (slashPending && o.type === 'user' && o.message) {
      const c = o.message.content;
      const txt = Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : typeof c === 'string' ? c : '';
      if (o.isMeta && /^Base directory for this skill:/.test(txt)) {
        const body = loadedBodyOf(txt);
        const dir = (/^Base directory for this skill:\s*(.*)/.exec(txt) || [])[1] || null;
        if (body) {
          s.loadedSkillBodies[slashPending.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: dir && dir.trim(), ts: o.timestamp || null, via: 'slash' };
          s.slashSkillRuns[slashPending.name] = true;
        }
        slashPending = null;
      } else if (o.isMeta && !o.isCompactSummary && txt.trim() && !/^\s*</.test(txt)) {
        // A COMMAND's expansion carries no `Base directory` line: `/alfred-code:update` loaded 63,950 chars as one isMeta
        // row and the vintage said no copy existed (audit 2026-10-10, 229e2715). The harness's own rows open with a tag.
        const body = loadedBodyOf(txt);
        if (body) s.loadedSkillBodies[slashPending.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: null, ts: o.timestamp || null, via: 'command' };
        slashPending = null;
      } else if (!o.isMeta && !raw.includes('<command-name>')) slashPending = null;
    } else if (o.type === 'assistant') slashPending = null;
    if (o.type === 'assistant') lastSkillResult = null;
    if (o.type === 'user' && o.message && Array.isArray(o.message.content)) {
      for (const b of o.message.content) if (b && b.type === 'tool_result' && skillCallIds.has(b.tool_use_id)) lastSkillResult = skillCallIds.get(b.tool_use_id);
    }
    // A seat's frontmatter `skills:` arrive as isMeta rows spelled like a slash turn plus `<skill-format>true` - a
    // preload, never a command the session ran (audit 2026-10-10, bc2fa83e: six preloads scored 'slash command x1').
    const preloadRow = o.type === 'user' && o.isMeta && o.message && raw.includes('<command-name>') && raw.includes('<skill-format>true</skill-format>');
    if (preloadRow) {
      const c = o.message?.content;
      const own = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '';
      for (const m of own.matchAll(/<command-name>\s*\/?\s*([A-Za-z0-9_:-]+)\s*<\/command-name>/g)) {
        if (!((m[1] ?? '') in s.preloadedSkills)) s.preloadedSkills[m[1] ?? ''] = o.timestamp || null;
      }
    }
    if (!preloadRow && o.type === 'user' && o.message && raw.includes('<command-name>')) {
      const own = typeof o.message.content === 'string' ? o.message.content
        : Array.isArray(o.message.content) ? o.message.content.filter((c) => c.type === 'text').map((c) => c.text || '').join('\n') : '';
      // A LEADING SPACE inside the tag suppressed the match, and a whole guided-command run then
      // charged its ~2.75M to the previous command's window instead of appearing in the SKILLS
      // table at all.
      for (const m of own.matchAll(/<command-name>\s*\/?\s*([A-Za-z0-9_:-]+)\s*<\/command-name>/g)) {
        const cmdName = m[1] ?? '';
        s.commandInvocations[cmdName] = (s.commandInvocations[cmdName] || 0) + 1;
        slashPending = { name: cmdName };
        if (!s.commandFirstTs[cmdName]) s.commandFirstTs[cmdName] = o.timestamp || null;
        if (lastSkill) s.skillTimeline.push({ ts: o.timestamp || null, skill: null });
        lastSkill = null; // a new slash command ends the previous skill's carry-forward
        // A slash command opens a companion window too: a reference skill loaded in its
        // first messages serves the command, not a phase of its own (measured: a style
        // skill loaded by a command's step charged as a standalone run).
        // `/clear` is a harness reset, not a skill: opening a window for it parks the whole
        // session's real work under a phantom `clear` row and glues the genuine skills onto it
        // as companions (measured: 4 sessions, one with 62 of 71 messages mis-bucketed).
        activeInvoke = cmdName === 'clear' ? null : { skill: cmdName, msgs: 0 };
        if (cmdName === 'clear') stopFlowOpen = false;
        else if (FLOW_SKILL_RE.test(houseBare(cmdName))) stopFlowOpen = true;
        askSinceInvoke = false;
        // A mid-file /clear starts a new working window: raw first->last spans across it
        // read as a multi-day session at ~6% ledger coverage when the real work window was
        // ~89 min at ~96% (measured) - record the boundary so printers can show both.
        if (cmdName === 'clear' && o.timestamp) s.clearTs = o.timestamp;
        if (cmdName === 'clear') liveImgTok = 0;
      }
    }

    if (o.type === 'assistant' && o.message) {
      const m = o.message;
      // usage: fold as max per field per message.id (duplicate lines repeat identical
      // usage in main sessions but progressive streaming snapshots in subagent files)
      if (m.usage && m.id && m.model !== '<synthetic>') {
        if (o.attributionSkill) {
          if (o.attributionSkill !== lastSkill) s.skillTimeline.push({ ts: o.timestamp || null, skill: o.attributionSkill });
          lastSkill = o.attributionSkill;
        }
        let r = msgReg.get(m.id);
        if (!r) {
          r = { model: m.model, skill: o.attributionSkill || lastSkill || null, carried: !o.attributionSkill && !!lastSkill, foreign, u: { in: 0, cc: 0, cr: 0, out: 0 }, split: false, c1h: 0, fast: false };
          msgReg.set(m.id, r);
          if (activeInvoke) activeInvoke.msgs += 1;
          // context size is fixed at message start, so first sighting is exact for spikes
          const ctx = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
          // PEAK context, not just the last one: every threshold in the stack keys off the largest
          // per-message context a session carried, and reports that quoted the final message
          // understated it by 17-43% (10 confirmations).
          if (ctx > s.peakCtx) { s.peakCtx = ctx; s.peakCtxAt = o.timestamp || null; }
          // The COLD FLOOR: the smallest context any message carried is the standing inventory -
          // system prompt, tool schemas, CLAUDE.md, the always-on rules - paid on every single
          // message and re-paid in full after every compaction. Measured at 3.7%-86.8% of a
          // session's cache-read and 23-48% of its own floor, and no report had a row for it.
          if (ctx > 0 && (s.floorCtx === 0 || ctx < s.floorCtx)) s.floorCtx = ctx;
          if (ctx > 0 && !foreign && !s.firstMsgCtx) s.firstMsgCtx = ctx;
          // Cache continuity, by Claude Code's OWN definition (its `Prompt cache (main)` status
          // line): a request is a MISS when it re-processed more than 5% and at least 2,000 tokens
          // of what the previous request had cached; the first request after a compaction is an
          // EXPECTED rebuild, counted apart. What a miss cost is the tokens it wrote back.
          if (ctx > 0) {
            const cc = m.usage.cache_creation_input_tokens || 0;
            const cr = m.usage.cache_read_input_tokens || 0;
            if (prevCache && !foreign) {
              const couldRead = prevCache.cr + prevCache.cc;
              const reprocessed = Math.max(0, couldRead - cr);
              if (couldRead > 0 && reprocessed > 0.05 * couldRead && reprocessed >= 2000) {
                const e = s.efficiency;
                if (afterCompaction) { e.expectedRebuilds += 1; e.expectedRebuildTokens += cc; }
                else {
                  e.cacheMisses += 1; e.cacheMissTokens += cc;
                  if (e.cacheMissAt.length < 10) e.cacheMissAt.push({ ts: o.timestamp || null, reprocessed, recached: cc });
                }
              }
            }
            prevCache = { cr, cc };
            afterCompaction = false;
          }
          // An image result is billed as pixels, never as its base64 text: what it cost is the context growth of the turn
          // that carried it, net of the text results and the previous answer's output (audit 2026-10-10, b35afe70: 70
          // screenshots read as 'Read ~933' and a spike cause '~2 tok', where the growth said ~64k).
          // The CARRY: every image already in context is re-sent as cache-read on this message too, until a compaction
          // or a /clear drops it - priced on arrival only, 29 screenshots read '~78.2k tok' where the carry was ~6.5M
          // (audit 2026-10-11, session 7f8803eb, 12.6% of its cache-read), and no waste analysis named them.
          if (!foreign && liveImgTok && ctx > 0) s.imageCarryTok = (s.imageCarryTok || 0) + liveImgTok;
          const imgN = pending.reduce((n, p) => n + (p.images || 0), 0);
          let imgTok = 0;
          if (imgN && prevCtx != null && ctx - prevCtx > 0) {
            const textTok = approxTok(pending.reduce((n, p) => n + p.chars, 0));
            imgTok = Math.max(0, ctx - prevCtx - textTok - (prevMsgReg ? prevMsgReg.u.out : 0));
            // a copied fork prefix is the parent's bill: its spike still names the cause, the total does not take it
            if (!foreign) { s.imageTok = (s.imageTok || 0) + imgTok; s.imagesMeasured = (s.imagesMeasured || 0) + imgN; liveImgTok += imgTok; }
          }
          if (prevCtx != null && ctx - prevCtx > 0) {
            s.spikes.push({ ts: o.timestamp, delta: ctx - prevCtx, ctx, causes: summarizeCauses(pending, imgTok) });
          } else if (prevCtx != null && (m.usage.cache_creation_input_tokens || 0) > 20000) {
            // Right after a compaction the context DROPS, so a re-cache of the rebuilt prompt has a
            // negative delta and never entered the accumulator - 279,885 tokens, 17.2% of one
            // session's whole cache-write, invisible. Keyed on the write itself, not the delta.
            s.spikes.push({
              ts: o.timestamp,
              delta: m.usage.cache_creation_input_tokens || 0,
              ctx,
              kind: 'cache-write',
              causes: summarizeCauses(pending, null) || 'prompt re-cached after a context reset',
            });
          }
          s.spikes.sort((a, b) => b.delta - a.delta);
          if (s.spikes.length > 5) s.spikes.length = 5;
          prevCtx = ctx; pending = []; prevMsgReg = r;
        }
        r.u.in = Math.max(r.u.in, m.usage.input_tokens || 0);
        r.u.cc = Math.max(r.u.cc, m.usage.cache_creation_input_tokens || 0);
        r.u.cr = Math.max(r.u.cr, m.usage.cache_read_input_tokens || 0);
        r.u.out = Math.max(r.u.out, m.usage.output_tokens || 0);
        // what the price depends on beyond the four counts: the write's TTL split and fast mode
        const ccs = m.usage.cache_creation;
        if (ccs && typeof ccs === 'object') { r.split = true; r.c1h = Math.max(r.c1h, ccs.ephemeral_1h_input_tokens || 0); }
        if (m.usage.speed === 'fast') r.fast = true;
        if (o.attributionSkill && (!r.skill || r.carried)) { r.skill = o.attributionSkill; r.carried = false; }
      }
      if (Array.isArray(m.content)) for (const c of m.content) {
        if (!isToolUse(c) || seenToolUse.has(c.id)) continue;
        seenToolUse.add(c.id);
        if (foreign) s.forkPrefix.toolCalls += 1;
        else if (o.timestamp) {
          s.toolCallTs.push(o.timestamp);
          const ix = { ts: o.timestamp, tool: c.name, id: c.id || null, detail: ledgerDetailOf(c.name, c.input), resultTs: null };
          s.toolCallIdx.push(ix);
          if (c.id) callIdxById.set(c.id, ix);
        }
        const t = s.toolCalls[c.name] || (s.toolCalls[c.name] = { calls: 0, resultChars: 0, errors: 0, firstTs: o.timestamp || null });
        t.calls += 1;
        if (c.input && typeof c.input.file_path === 'string') {
          const rel = foreignDocPath(c.input.file_path, s.cwd) ? null : docRelPath(c.input.file_path);
          if (rel) {
            const d = s.docTouches[rel] || (s.docTouches[rel] = { reads: 0, writes: 0 });
            if (c.name === 'Read') d.reads += 1;
            else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name)) d.writes += 1;
          }
        }
        const info: ToolInfo = { name: c.name };
        toolSeq += 1;
        if (MEMORY_STORE_RE.test(c.name)) {
          s.efficiency.correctionsSaved += pendingSaves.length;
          pendingSaves = [];
        }
        {
          // What the call READS, on both routes - the scorecard's build-dir and re-read rows.
          const i = c.input || {};
          let readTarget = null;
          if (c.name === 'Read' && typeof i.file_path === 'string') readTarget = i.file_path;
          else if (isShellTool(c.name) && typeof i.command === 'string') readTarget = shellReadTarget(maskHeredocs(i.command));
          if (readTarget) {
            info.readTarget = readTarget;
            if (isBuildDirRead(readTarget)) info.buildDir = true;
            // One file, one key: a relative shell read and an absolute Read of it are the same file (516e653d keyed
            // OrderCompletionHandler.cs twice), resolved against the call's own cwd.
            const key = resolveAt(typeof o.cwd === 'string' && o.cwd ? String(o.cwd).replace(/\\/g, '/') : null, readTarget) || readTarget;
            const cur = rereadTrackers[rereadTrackers.length - 1];
            if (cur && cur.before.has(key) && !cur.seen.has(key)) { cur.seen.add(key); info.reread = true; }
            readPaths.add(key);
          }
          // A copied fork prefix is the parent's navigation, counted in the parent's transcript.
          if (!foreign) {
            const nav = s.efficiency.navigation;
            const cls = locateClass(c.name, i);
            if (cls === 'symbol') nav.symbolCalls += 1;
            else if (cls === 'grep') nav.grepCalls += 1;
            if (readTarget && !info.buildDir && SOURCE_EXT_RE.test(readTarget)) {
              nav.reads += 1;
              const win = cls ? navRecent.concat(cls) : navRecent;
              if (win.includes('symbol')) { nav.located += 1; nav.symbolLocated += 1; }
              else if (win.includes('grep')) { nav.located += 1; nav.grepLocated += 1; }
            }
            navRecent.push(cls);
            if (navRecent.length > NAV_WINDOW) navRecent.shift();
          }
          // a dispatched seat may have run the check in its own transcript - the turn is covered
          if (c.name === 'Agent' || c.name === 'Task') turnHadCheck = true;
          if (/^(?:Edit|Write|MultiEdit)$/.test(c.name) && COMPLETED_STAMP_RE.test([i.new_string, i.content, ...(Array.isArray(i.edits) ? i.edits.map((x) => x && x.new_string) : [])].filter((x) => typeof x === 'string').join('\n'))) stopFlowOpen = false;
          // Every file the session TOUCHED, on both routes - the deterministic proxy for a
          // path-scoped rule attach. A Read is both a file tool and a read target, so the two
          // spellings are deduped before counting.
          const touched = new Set<string>();
          if (['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name) && (i.file_path || i.notebook_path)) touched.add(String(i.file_path || i.notebook_path));
          if (readTarget) touched.add(readTarget);
          for (const p of touched) {
            const e = s.fileTouches[p] || (s.fileTouches[p] = { n: 0, firstTs: o.timestamp || null });
            e.n += 1;
          }
        }
        if (c.name === 'Skill' && c.input && c.input.skill) {
          info.skill = c.input.skill;
          skillCallIds.set(c.id, c.input.skill);
          const sk = s.skillInvocations[c.input.skill] || (s.skillInvocations[c.input.skill] = { calls: 0, injectedChars: 0, firstTs: o.timestamp || null });
          sk.calls += 1;
          if (FLOW_SKILL_RE.test(houseBare(c.input.skill))) stopFlowOpen = true;
          // While a FLOW skill's cycle is open, a reference skill loaded for it - after the flow's own clarify ask, many
          // messages in - serves that cycle; only another flow skill opens a phase of its own (audit 2026-10-10,
          // b35afe70: a plugin reference loaded after the design step's ask took 148 of 180 msgs from task-solve).
          const flowOpen = activeInvoke && FLOW_SKILL_RE.test(houseBare(activeInvoke.skill)) && !FLOW_SKILL_RE.test(houseBare(c.input.skill));
          if (activeInvoke && activeInvoke.skill !== c.input.skill && (flowOpen || (activeInvoke.msgs <= 5 && !askSinceInvoke))) {
            if (!companionOf[c.input.skill]) companionOf[c.input.skill] = activeInvoke.skill;
          } else {
            activeInvoke = { skill: c.input.skill, msgs: 0 };
            askSinceInvoke = false;
          }
        } else if (c.name.startsWith('mcp__')) {
          const server = mcpServerOf(c.name);
          const mc = s.mcp[server] || (s.mcp[server] = { calls: 0, resultChars: 0, errors: 0, tools: {}, firstTs: o.timestamp || null });
          mc.calls += 1;
          const tool = c.name.split('__').slice(2).join('__') || '?';
          mc.tools[tool] = (mc.tools[tool] || 0) + 1;
          // The plugin a server came from is in the name itself; a bare registration of the same
          // server name is a different server, never the plugin's use.
          const seg = c.name.split('__')[1] || '';
          if (seg.startsWith('plugin_')) {
            const plugin = seg.slice(7).split('_')[0] ?? '';
            const pm = s.pluginMcp[plugin] || (s.pluginMcp[plugin] = { calls: 0, servers: {}, firstTs: o.timestamp || null });
            pm.calls += 1;
            pm.servers[server] = (pm.servers[server] || 0) + 1;
          }
        } else if ((c.name === 'Agent' || c.name === 'Task') && c.input) {
          s.agentDispatches.push({ id: c.id, desc: c.input.description ? maskSecrets(c.input.description) : null, subagentType: c.input.subagent_type || null, ts: o.timestamp || null });
        }
        if (isShellTool(c.name) && c.input && typeof c.input.command === 'string') {
          const cmdStr = c.input.command;
          // Deterministic counters the report's protocol sweeps previously had no number for
          // (measured: '0 git commits' shipped against 3 commits + a PR merge; occurrence
          // counting, not per-call, since one Bash call can carry two commits).
          // A heredoc body is DATA: a plan file or receipt that merely describes `git commit`
          // is not an invocation. Counting it reported 13 commits where 8 ran, 4 where 1 ran,
          // and 4 where NONE ran (measured across 3 bundles) - blank the payload before counting.
          const cmdShell = maskHeredocs(cmdStr);
          // The COUNTERS need the quoted spans gone too, and the match has to OPEN a segment: every
          // phantom commit in the corpus was a quoted string, one of them inside a command the
          // harness had DENIED (worst case: 12 commits reported against 0 real). Held until the
          // paired tool_result proves the call ran, the same way the doc touches are.
          const cmdCode = maskQuoted(cmdShell);
          info.rmVerifyTail = rmVerifyTail(cmdCode);
          const bindings = bindingsOf(cmdShell);
          const checkCode = maskQuotedShell(cmdShell);
          const checks = classifyChecks(checkCode, cmdShell, bindings);
          if (checks.kinds.length) {
            // One call can be several kinds (`nx run-many -t test,lint`): each kind counts the call once, and the
            // result volume is charged to the first, so the shell-volume share never counts one result twice.
            const firstKind = checks.kinds[0];
            if (firstKind) info.check = firstKind.kind;
            lastCheckSeq = toolSeq; turnHadCheck = true;
            for (const ck of checks.kinds) {
              const k = s.efficiency.checks[ck.kind];
              k.calls += 1;
              if (ck.kind === 'test') { info.scoped = ck.scoped; if (ck.scoped) s.efficiency.checks.test.scoped += 1; else s.efficiency.checks.test.whole += 1; }
            }
            for (const p of checks.logs) checkLogs.add(p);
          } else if (readsCheckLog(checkCode, cmdShell, bindings, checkLogs)) {
            // the read of a log a check wrote: that check's result reaching the session now
            lastCheckSeq = toolSeq; turnHadCheck = true;
            s.efficiency.checkLogReads = (s.efficiency.checkLogReads || 0) + 1;
          }
          // A newline opens a command as `;` does: `cd <repo>` / `git add ...` / `git commit -F - <<'EOF'` on three lines
          // counted 0 and printed 'git commits 0' over a receipted commit (audit 2026-10-10 C05: 390aebcb, 49cb4b82, f6c591fa).
          const commits = (cmdCode.match(/(?:^|[;&|(\n]\s*)git\s+(?:-[\w-]+(?:[= ]\S+)?\s+)*commit\b/g) || []).length;
          const merges = (cmdCode.match(/(?:^|[;&|(\n]\s*)gh\s+pr\s+merge\b/g) || []).length;
          if (COMPLETED_STAMP_RE.test(cmdStr)) stopFlowOpen = false;
          if (/plan-status\.js["']?\s+complete\b/.test(cmdStr)) planCompleteCalls.add(c.id);
          const probe = RECEIPT_PROBE_RE.exec(cmdStr);
          if (probe && RECEIPT_RE.test(cmdStr)) receiptProbed = !/^\s*NOT RUN\b/i.test(probe.slice(1).find((x) => x != null) || '');
          if (commits || merges) {
            pendingGitActs.set(c.id, { commits, merges, checked: (lastCheckSeq >= 0 && toolSeq - lastCheckSeq <= CHECK_WINDOW) || (commits > 0 && receiptProbed), ts: o.timestamp || null });
            if (commits) receiptProbed = false;
          }
          // Doc traffic routed through Bash (heredocs, printf >, rm -f) is real doc I/O the
          // Write/Edit-only counter missed - a receipt written+cleared via Bash showed
          // writes:0, and batched python doc writes showed writes:0 across 3 rewrites (measured).
          // Classified PER OCCURRENCE against its own command segment, write only when the
          // redirect/rm/tee TARGETS that path, once per call per doc - the whole-command
          // check stamped every doc in a `cat A && rm B` as written, counted a `2>/dev/null`
          // as the write signal, and re-counted one doc per prose mention (measured: a
          // single receipt write reported as 5 writes across 2 docs).
          {
            // A write the harness DENIED never happened: the classifier-blocked attempts still
            // counted, reporting 3 writes where 1 executed (measured). The result for this call
            // decides - an is_error result means nothing was written.
            const touched = new Map();
            const roots = bashDocRoots();
            const rootAlt = roots.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
            const docPathRe = new RegExp(`(?:^|[\\s"'\`=(])((?:[^\\s"'\`;|&)]*/)?(?:${rootAlt})[^\\s"'\`;|&)]+)`, 'g');
            // The command's own bindings are read as the literals they stand for: `P=<plan>; cat > $P` wrote the
            // session's one plan and the table never listed it (audit 2026-10-10, b35afe70).
            const docShell = expandBound(cmdShell, bindings);
            const docStr = expandBound(cmdStr, bindings);
            // Where each segment runs: the row's cwd, moved by a literal `cd` - so `cd <parent>` then
            // `<sibling>/.alfred/docs/...` is the sibling's doc (audit 2026-10-10, 49cb4b82).
            let anchor = typeof o.cwd === 'string' && o.cwd ? String(o.cwd).replace(/\\/g, '/') : null;
            for (const seg of docShell.split(/&&|\|\||;|\n/)) {
              const head = segmentHead(seg);
              const cd = /^cd\s+(["']?)([^\s"'$`]+)\1\s*$/.exec(head.trim());
              if (cd) { anchor = resolveAt(anchor, cd[2]); continue; }
              // An existence test names a path and reads none of it: `[ -e "$p" ]`, `test -f`, `ls`, and a `for` list
              // feeding only such tests (audit 2026-10-10, f10cb06a: seven docs scored a read by one existence loop).
              const probe = DOC_PROBE_HEAD_RE.test(head) || loopOnlyProbes(seg, docShell);
              // An in-place edit is a write, never a read (`sed -i '' 's/.../' <plan>`, `perl -0pi -e ...`).
              const inPlace = IN_PLACE_HEAD_RE.test(head);
              // A grep's PATTERN is text it searches for, never a file it reads: `grep -c '<a line naming a doc>'
              // AGENTS.md` read AGENTS.md and scored the named doc a read (audit 2026-10-11, session bca100bd).
              const patterns = pipeStages(seg).flatMap(([from, stage]) => {
                const sh = segmentHead(stage);
                const off = from + stage.length - sh.length;
                return grepPatternSpans(sh).map(([a, b]): [number, number] => [a + off, b + off]);
              });
              for (const pm of seg.matchAll(docPathRe)) {
                const at = pm.index + pm[0].length - (pm[1] ?? '').length;
                if (patterns.some(([a, b]) => at >= a && at < b)) continue;
                const p = (pm[1] ?? '').replace(/[/:,.]+$/, ''); // a trailing separator is punctuation, not the name
                if (p.includes('$')) continue; // unexpanded variable - not a literal doc path
                if (/[*?\[]/.test(p)) continue; // a GLOB names no one document
                const hit = roots.find((r) => p.includes(r));
                if (!hit) continue;
                // Another project's docs are not this project's (audit 2026-10-10, 49cb4b82: `../<sibling>/...` cards).
                if (foreignDocPath(resolveAt(anchor, p) || p, s.cwd)) continue;
                const rel = p.slice(p.indexOf(hit) + hit.length);
                // Only a DOCUMENT: keying on every token under the docs root produced 79 rows for
                // ~6 real documents - directories, globs and trailing punctuation each got a row.
                if (!rel || !/\.md$/i.test(rel)) continue;
                // An ASSIGNMENT is neither a read nor a write; it was counted as a read in 35 of 72
                // occurrences. Only the varWrite check below can turn a binding into a write.
                const assigned = pm[0][0] === '=';
                const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                // A python write reaches the file three ways and only one names the path inside
                // open(): `open("<path>","w")`, `p = "<path>" ... open(p,"w")`, and
                // `Path("<path>").write_text(...)`. Counting only the first read a real write as a
                // READ in 3 audited bundles (a doc reported 0 writes against 6 real edits), so the
                // variable binding and the pathlib form are matched too.
                // The binding and its use sit on DIFFERENT lines of a python heredoc, so both
                // checks run against the whole command, not the segment the path appeared in.
                const varBound = new RegExp(`(\\w+)\\s*=\\s*(?:pathlib\\.)?(?:Path\\()?["'\`][^"'\`]*${esc}`).exec(docStr);
                const varWrite = varBound
                  ? new RegExp(`open\\(\\s*${varBound[1]}\\s*,[^)]*["']w["']|\\b${varBound[1]}\\.write_(text|bytes)\\(|\\bio\\.open\\(\\s*${varBound[1]}\\s*,[^)]*["']w["']`).test(docStr)
                  : false;
                // A runtime handed the path as an ARGUMENT whose script reads its argv and writes a file:
                // `python3 - "$P" <<'PY' ... open(p,'w')` - the plan edits of b35afe70 and ecea6d56 read as reads.
                const argvWrite = !assigned && RUNTIME_HEAD_RE.test(head) && ARGV_READ_RE.test(docStr) && SCRIPT_WRITE_RE.test(docStr);
                // `rm` CLEARS a receipt - counting it as a write reported a written document that
                // was in fact deleted; and `mkdir -p <dir>` is neither read nor write of a document.
                const cleared = new RegExp(`\\brm\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
                const made = new RegExp(`\\bmkdir\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
                const isWrite = varWrite || argvWrite || inPlace || new RegExp(`(>>?\\s*["']?${esc})|(\\btee\\s+(?:-a\\s+)?["']?${esc})|(open\\([^)]*${esc}[^)]*["']w["'])|(${esc}["'\`]?\\s*\\)?\\.write_(text|bytes)\\()`).test(seg);
                const e = touched.get(rel) || { r: false, w: false, c: false, p };
                if (isWrite) e.w = true;
                else if (cleared) e.c = true;
                else if (!made && !assigned && !probe) e.r = true;
                touched.set(rel, e);
              }
            }
            // Held until the paired tool_result proves the command actually ran (below).
            if (touched.size) pendingDocTouch.set(c.id, [...touched.entries()]);
            // The stack's own section route names no doc path: `docs.js show <file>#<id>` resolves the file itself, so
            // the RESULT says which document was read or written (audit 2026-10-10 C03: 18 sessions read their
            // architecture this way and the table listed no architecture row).
            const djs = new Set<string>();
            for (const h of commandHeads(checkCode, cmdShell)) {
              const dm = DOCS_JS_HEAD_RE.exec(h.shell);
              if (dm) djs.add(dm[1] ?? '');
            }
            if (djs.size) pendingDocsJs.set(c.id, djs);
          }
        }
        if (c.name === 'AskUserQuestion') askSinceInvoke = true;
        // An ask is an ANSWER surface too: a flow's stop reports its `Result:` inside the question, never as end_turn
        // prose, so a conforming run's green claims were never scored (audit 2026-10-11, session 5984019e: 9 asks).
        if (c.name === 'AskUserQuestion' && !foreign && c.input && Array.isArray(c.input.questions)) {
          const asked = proseOf(c.input.questions.map((q) => String((q && q.question) || '')).join('\n'));
          if (asked && claimsGreen(asked)) {
            const e = s.efficiency;
            e.greenClaims += 1; e.greenClaimsInAsks = (e.greenClaimsInAsks || 0) + 1;
            if (!turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null);
          }
        }
        // What the call was FOR, in the call's own words - the Bash description the model wrote,
        // the file a Read named, the seat a dispatch went to. The report used to print result
        // SIZES with no call beside them, so whoever wrote it hand-mapped char counts back onto
        // calls by eye (measured: eight results re-derived by hand for one bundle's report).
        // Masked before it is stored, so all three renderers print the same redacted argument -
        // and masked BEFORE the cut, because a slice through a token leaves a prefix the shape
        // regex can no longer see.
        info.label = (() => {
          const i = c.input || {};
          const cut = (v: unknown, n: number): string => maskSecrets(v).slice(0, n);
          if (isShellTool(c.name)) return cut(String(i.description || i.command || '').replace(/\s+/g, ' '), 70);
          if (i.file_path || i.notebook_path) return cut(String(i.file_path || i.notebook_path).split(/[/\\]/).pop(), 120);
          if (c.name === 'Agent' || c.name === 'Task') return cut([i.subagent_type, i.description].filter(Boolean).join(': '), 70);
          if (c.name === 'Skill') return cut(String(i.skill || ''), 120);
          if (i.pattern) return cut(String(i.pattern), 70);
          if (i.query) return cut(String(i.query), 70);
          if (c.name.startsWith('mcp__')) return c.name.split('__').slice(2).join('__');
          return '';
        })();
        if (c.name === 'AskUserQuestion' && c.input && Array.isArray(c.input.questions)) info.questions = c.input.questions;
        toolById.set(c.id, info);
        lastToolName = c.name;
      }
      // The ANSWER side of the scorecard: green claims, long answers, and the assistant half of the
      // correction-streak view. One API message arrives as several rows; they merge by message.id.
      if (!foreign && m.model !== '<synthetic>' && Array.isArray(m.content)) {
        const txt = m.content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
        if (txt) msgText.set(m.id, (msgText.get(m.id) || '') + '\n' + txt);
        const len = proseOf(txt).length;
        const prev = turns[turns.length - 1];
        if (m.id && m.id === lastAsstId && prev && prev.role === 'assistant') prev.len += len;
        else turns.push({ role: 'assistant', len });
        lastAsstId = m.id || null;
        if (m.stop_reason === 'end_turn') {
          const prose = proseOf(msgText.get(m.id) || '');
          if (prose) {
            const e = s.efficiency;
            e.finalAnswers += 1;
            if (prose.length > ANSWER_BUDGET) e.overBudget += 1;
            if (prose.length > LONG_ANSWER) e.longAnswers += 1;
            if (claimsGreen(prose)) { e.greenClaims += 1; if (!turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null); }
          }
          msgText.delete(m.id);
        }
      }
      const hasToolUse = Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_use');
      if (hasToolUse) prevAssistantNoTool = null;
      else if (m.stop_reason === 'end_turn') prevAssistantNoTool = o.timestamp || prevAssistantNoTool;
    }

    if (o.type === 'user' && o.message) {
      const content = o.message.content;
      // Harness-injected user turns (task notifications, system reminders) are not the
      // person typing: counting them inflated userPrompts and manufactured unheld-stop
      // candidates out of background-task completions (measured: a clean session reported
      // 1 candidate whose 'user turn' was a task-notification landing after the close).
      // The harness's own UserPromptSubmit hook already implements the right discriminator, and it
      // is a POSITIVE one: origin.kind === 'human'. Counting by exclusion list inflated the prompt
      // count by up to 500% across 12 bundles - it missed <command-name>, <local-command-stdout>,
      // isCompactSummary, and the sibling records one typed turn produces. The list stays as the
      // fallback for a transcript generation that carries no origin, and it is only as good as its
      // enumeration: <local-command-caveat> (117 occurrences in the 489-transcript audit corpus)
      // and <fork-boilerplate> were still missing, each one manufacturing a free-text user turn -
      // which is what an unheld-stop candidate is built from (285 candidates across that corpus).
      const isInjectedText = (txt: string): boolean => (o.origin
        ? o.origin.kind !== 'human'
        : /^\s*<(task-notification|system-reminder|teammate-message|background-task|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|fork-boilerplate)\b/.test(txt))
        || o.isCompactSummary === true;
      // One typed turn can emit several user records sharing a parentUuid (the command marker, its
      // message, its stdout). The first one counts; the rest are the same turn.
      const firstOfTurn = () => {
        if (!o.parentUuid) return true;
        if (promptParents.has(o.parentUuid)) return false;
        promptParents.add(o.parentUuid);
        return true;
      };
      if (typeof content === 'string') {
        // A Stop-hook denial arrives as an isMeta user STRING with no tool_result, so it is
        // structurally invisible to the is_error path below: one report printed 'Hook blocks - 4'
        // against 6 and then named both Stop blocks two paragraphs later.
        if (/^\s*Stop hook feedback:/.test(content)) {
          s.stopHookBlocks = (s.stopHookBlocks || 0) + 1;
          attributeDenial(content, o.timestamp);
        }
        if (!o.isMeta && !isInjectedText(content) && firstOfTurn()) {
          s.userPrompts++;
          onHumanTurn(content, o.timestamp);
          stopCandidate(o.timestamp);
        }
        return;
      }
      if (!Array.isArray(content)) return;
      // A Skill call's tool_result is a tiny stub; the skill BODY lands as an isMeta text
      // injection right after it. Without this a spike's cause line credited the ~18-token
      // stub while the ~4k-token body drove the jump (measured: cause off by 2 orders).
      if (o.isMeta && lastToolName === 'Skill') {
        const bodyChars = content.filter((c) => c.type === 'text').reduce((n, c) => n + (c.text || '').length, 0);
        if (bodyChars > 500) pending.push({ name: 'skill-body', chars: bodyChars });
      }
      let hasResult = false;
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        hasResult = true;
        // An image block is base64: measuring it as text put a shipped report's headline cost
        // 46x over the truth (353.2k claimed vs 7,756 actually billed, read off the next turn's
        // cache_creation). Images are counted separately and never enter the chars/4 estimate.
        const parts = Array.isArray(c.content) ? c.content : null;
        const imgs = parts ? parts.filter((b) => b && b.type === 'image').length : 0;
        const textParts = parts ? parts.filter((b) => !b || b.type !== 'image') : c.content;
        const text = typeof textParts === 'string' ? textParts : JSON.stringify(textParts || '');
        const chars = text.length;
        if (imgs) s.imageResults = (s.imageResults || 0) + imgs;
        if (planCompleteCalls.has(c.tool_use_id)) {
          const plain = typeof c.content === 'string' ? c.content : parts ? parts.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
          if (/(?:^|\n)plan-status: complete ok - plan /.test(plain)) stopFlowOpen = false;
        }
        const info = toolById.get(c.tool_use_id);
        const ix = callIdxById.get(c.tool_use_id);
        if (ix && o.timestamp && !ix.resultTs) ix.resultTs = o.timestamp;
        pending.push({ name: info ? info.name : '?', chars, images: imgs });
        const imgStat = info ? s.toolCalls[info.name] : undefined;
        if (imgs && imgStat) imgStat.images = (imgStat.images || 0) + imgs;
        if (!info) continue;
        // A correction TYPED into an ask (its Other field) waits on a save like a typed prompt (audit 2026-10-10 C15,
        // 4f1c2ebb): communication-reminder logs it as a `correction` row `via: ask-answer`, so the row reading the
        // transcript reads it too - the same marker test, the same length cap, an offered label never counted.
        if (info.name === 'AskUserQuestion' && !c.is_error)
          for (const a of typedAskAnswers(info.questions, o.toolUseResult, text))
            if (a.length <= STREAK_SHORT && correctionMarker(a)) pendingSaves.push({ ts: o.timestamp || null, left: SAVE_WINDOW });
        // The biggest individual results, joined to what the call asked for. Kept sorted and
        // capped, so this costs nothing on a long session.
        s.topResults.push({ name: info.name, label: info.label || '', chars, ts: o.timestamp || null, error: !!c.is_error && !info.rmVerifyTail });
        s.topResults.sort((a, b) => b.chars - a.chars);
        if (s.topResults.length > 12) s.topResults.length = 12;
        const t = s.toolCalls[info.name];
        // A PreToolUse guard denial is the gate WORKING, not a tool failure - bucketing them
        // as errors made reports call a working gate 'the session's weak point' (measured in
        // three bundles: 124/132, 14/14 and 15/15 'Read errors' were all guard blocks).
        // Match the whole guard family by its shared 'Blocked' word - enumerating two messages
        // missed the commit/rm/force-push variants and split one session's denials into 22
        // 'errors' + 12 blocks when all 34 were gate denials (measured). The COLON is not part of
        // the contract, and the ["…/hooks/*.js"] bracket is attribution, not the test.
        //
        // But 'Blocked' and 'Do NOT retry' are the HARNESS's words too, and matching them bare
        // charged three classes of non-stack denial to the guards. Measured over the 489-transcript
        // audit corpus: 90 real stack blocks (all carrying the PreToolUse guard bracket), against
        // 11 auto-mode-classifier denials ('Blocked by classifier', `toolDenialKind:
        // "automode-blocked"`), 3 harness foreground-`sleep` blocks (no stack hook blocks sleep)
        // and 2 AskUserQuestion schema failures whose own text says 'Do not retry this call' -
        // 16 events filed against guards that never ran, one of them as a phantom
        // `denialsByHook: {"(unattributed)": 1}`. Excluded by their own signatures, and COUNTED as
        // harness denials so the separation is visible rather than a silent drop.
        const harnessDenial =
          o.toolDenialKind === 'automode-blocked' ||        // the auto-mode classifier
          o.toolDenialKind === 'user-rejected' ||           // the user's own no (also caught below as a decline)
          /denied by the Claude Code auto mode classifier/i.test(text) ||
          /\bInputValidationError\b/.test(text) ||          // a tool-schema failure, never a PreToolUse event
          /Blocked: sleep\b/.test(text);                    // the Bash tool's own foreground-sleep block
        // The harness's own prefix for a PreToolUse denial names the event whatever the guard wrote: docs-session's hold
        // opens 'Docs not read yet' and landed in the errors column, in no denials-by-hook row (audit 2026-10-10 C23:
        // 81264f0d, a3d497f8, c5000cb1, f24eb967). Its ledger row names the hook (joinUnattributedDenials).
        const readsAsBlock = c.is_error && (MCP_TOOL_RE.test(info.name) ? HOOK_DENIAL_SHAPE_RE.test(text)
          : (/\bBlocked\b/.test(text) || /\bDo NOT retry\b/i.test(text) || /^\s*(?:\[[^\]]*\]\s*)?PreToolUse:\w+ hook error:/.test(text)));
        const isHookBlock = readsAsBlock && !harnessDenial;
        if (isHookBlock) attributeDenial(text, o.timestamp);
        else if (readsAsBlock) s.harnessDenials = (s.harnessDenials || 0) + 1;  // reads as a block, is the harness's
        const held = pendingDocTouch.get(c.tool_use_id);
        if (held) {
          pendingDocTouch.delete(c.tool_use_id);
          for (const [rel, e] of held) {
            // An occurrence that classified as NOTHING - a bare `VAR=<path>` binding, a `mkdir` of
            // its directory - must not open a row: an all-zero row is one of the 79 the report
            // printed for ~6 real documents.
            // A read whose result says the file is not there read nothing (audit 2026-10-10: ca65b406 and 49cb4b82
            // scored `code-style/CODE-STYLE.md +1r` over 'No such file or directory').
            if (e.r && !e.w && !e.c && missingInResult(plainResult(c), e.p)) continue;
            if (!e.w && !e.c && !e.r) continue;
            const d = s.docTouches[rel] || (s.docTouches[rel] = { reads: 0, writes: 0 });
            if (e.w && !c.is_error) d.bashWrites = (d.bashWrites || 0) + 1;
            else if (e.w && c.is_error) d.bashWritesDenied = (d.bashWritesDenied || 0) + 1;
            if (e.c && !c.is_error) d.cleared = (d.cleared || 0) + 1;
            if (e.r && !e.w && !e.c) d.bashReads = (d.bashReads || 0) + 1;
          }
        }
        const djs = pendingDocsJs.get(c.tool_use_id);
        if (djs) {
          pendingDocsJs.delete(c.tool_use_id);
          for (const [rel, kind] of docsJsTouches(plainResult(c), djs)) {
            const d = s.docTouches[rel] || (s.docTouches[rel] = { reads: 0, writes: 0 });
            d[kind] = (d[kind] || 0) + 1;
            d.docsJs = (d.docsJs || 0) + 1;
          }
        }
        const acts = pendingGitActs.get(c.tool_use_id);
        if (acts) {
          pendingGitActs.delete(c.tool_use_id);
          if (!c.is_error) {
            s.gitCommits += acts.commits; s.prMerges += acts.merges;
            // A commit is CHECKED when a test / build / lint / ci-status call sat within the window
            // before it (ran - not necessarily green; the report opens the run). One Bash call
            // carrying the check and the commit counts as checked.
            if (acts.commits) {
              if (acts.checked) s.efficiency.commitsChecked += acts.commits;
              else s.efficiency.commitsUnchecked.push(acts.ts || o.timestamp || null);
            }
          }
        }
        {
          const e = s.efficiency;
          if (info.buildDir && info.readTarget) {
            e.buildDirReads.calls += 1; e.buildDirReads.chars += chars;
            e.buildDirReads.paths[info.readTarget] = (e.buildDirReads.paths[info.readTarget] || 0) + chars;
          }
          if (info.reread) { const cur = rereadTrackers[rereadTrackers.length - 1]; if (cur) { cur.files += 1; cur.chars += chars; } }
          if (info.check) e.checks[info.check].chars += chars;
        }
        // A DECLINE is the user answering the question, not a tool failure: reports read
        // "The user doesn't want to proceed" as an error and called a working ask a weak point.
        const isDecline = c.is_error && /\buser (?:doesn'?t want to proceed|declined|chose not)\b/i.test(text);
        if (t) {
          t.resultChars += chars;
          if (isHookBlock) t.hookBlocks = (t.hookBlocks || 0) + 1;
          else if (isDecline) t.declines = (t.declines || 0) + 1;
          // The non-zero exit of a removal's own `ls`/`test` tail is the removal CONFIRMED.
          else if (c.is_error && info.rmVerifyTail) t.rmVerifyTails = (t.rmVerifyTails || 0) + 1;
          else if (c.is_error) {
            t.errors += 1;
            // WHEN each error happened, so the report attributes it to the phase that actually ran
            // then. Measured: two errors at 06:57 were reported as the browser phase's, and the
            // browser work did not start until ~07:2x - a whole phase blamed for someone else's.
            if (o.timestamp) (t.errorTs = t.errorTs || []).push(o.timestamp);
            // The call that errored ran a hook's rewrite of the model's input - name the hook beside the error.
            const rw = rewriteOf.get(c.tool_use_id);
            if (rw) (t.rewriteErrors = t.rewriteErrors || []).push({ ts: o.timestamp || null, hooks: rw });
          }
        }
        const skillStat = info.skill ? s.skillInvocations[info.skill] : undefined;
        if (skillStat) skillStat.injectedChars += chars;
        if (info.name.startsWith('mcp__')) {
          const mc = s.mcp[mcpServerOf(info.name)];
          // The same carve-out the tool tally makes above: a user declining an MCP-driven ask is an
          // answer, not a server failure, and counting it inflated the error rate of a working server.
          // A guard denial or a harness rejection (a schema failure, the auto-mode classifier) never
          // reached the server either, so it is counted apart: `errors` is what the SERVER answered
          // with an error - the one number a server health check is opened on. `is_error` is the
          // whole signal: over 3,242 local MCP calls no result opened on an error string without it.
          if (mc) {
            mc.resultChars += chars;
            if (c.is_error && (isHookBlock || harnessDenial)) mc.rejected = (mc.rejected || 0) + 1;
            else if (c.is_error && !isDecline) mc.errors += 1;
          }
        }
      }
      const textJoined = content.filter((c) => c.type === 'text').map((c) => c.text || '').join('\n');
      if (/^\s*Stop hook feedback:/.test(textJoined)) {
        s.stopHookBlocks = (s.stopHookBlocks || 0) + 1;
        attributeDenial(textJoined, o.timestamp);
      }
      if (!hasResult && !o.isMeta && textJoined.trim() && !isInjectedText(textJoined) && firstOfTurn()) {
        s.userPrompts++;
        onHumanTurn(textJoined, o.timestamp);
        stopCandidate(o.timestamp);
      }
    }
  });

  // finalize the folded per-message usage into the tallies; companion skills fold into
  // their parent (resolved transitively) so a nested reference load never steals the run
  const resolveParent = (k: string): string => { const seen = new Set<string>(); while (companionOf[k] && !seen.has(k)) { seen.add(k); k = companionOf[k] ?? k; } return k; };
  const carryRun: Dict<number> = {};
  const pt = priceTable();
  // A copied fork prefix was billed in the parent session, so its dollars are named apart and
  // never added to this session's cost - the rollup would otherwise bill that run twice.
  const costBlock: CostBlock = { usd: 0, prefixUsd: 0, byModel: {}, unpriced: {}, noSplitMsgs: 0, fastMsgs: 0 };
  s.cost = pt.error ? { error: pt.error } : costBlock;
  for (const r of msgReg.values()) {
    const modelKey = String(r.model);
    if (pt.error === undefined) {
      const p = pt.byId.get(priceId(r.model));
      const usd = p ? messageUsd(p, r) : 0;
      if (r.foreign) costBlock.prefixUsd += usd;
      else if (!p) costBlock.unpriced[modelKey] = (costBlock.unpriced[modelKey] || 0) + 1;
      else {
        costBlock.usd += usd;
        costBlock.byModel[modelKey] = (costBlock.byModel[modelKey] || 0) + usd;
        if (r.u.cc && !r.split) costBlock.noSplitMsgs += 1;
        if (r.fast) costBlock.fastMsgs += 1;
      }
    }
    const u = { input_tokens: r.u.in, cache_creation_input_tokens: r.u.cc, cache_read_input_tokens: r.u.cr, output_tokens: r.u.out };
    addUsage(s.total, u);
    if (r.foreign) { s.forkPrefix.msgs += 1; s.forkPrefix.cacheRead += r.u.cr; s.forkPrefix.cacheCreate += r.u.cc; s.forkPrefix.output += r.u.out; }
    addUsage(s.byModel[modelKey] || (s.byModel[modelKey] = newTally()), u);
    if (r.skill) {
      const eff = resolveParent(r.skill);
      const a = s.skillAttribution[eff] || (s.skillAttribution[eff] = { msgs: 0, output: 0, cacheRead: 0, carriedMsgs: 0 });
      a.msgs += 1; a.output += r.u.out; a.cacheRead += r.u.cr;
      if (eff !== r.skill) { a.companionMsgs = (a.companionMsgs || 0) + 1; a.companionOut = (a.companionOut || 0) + r.u.out; }
      if (r.carried) {
        a.carriedMsgs = (a.carriedMsgs || 0) + 1;
        carryRun[eff] = (carryRun[eff] || 0) + 1;
        // A long unbroken carry is a stale stamp absorbing later phases, not the named
        // skill's cost (measured: one stamp froze across 2 full cycles / 1h42m) - surface
        // it so reports flag instead of charging it.
        if ((carryRun[eff] ?? 0) > (a.maxCarryRun || 0)) a.maxCarryRun = carryRun[eff] ?? 0;
      } else carryRun[eff] = 0;
    }
  }
  s.companionOf = companionOf;
  // A correction the session ended on, with no store after it, was never saved.
  for (const p of pendingSaves) s.efficiency.correctionsUnsaved.push(p.ts);
  // The roster omits a manual-only skill (`disable-model-invocation`), and a slash run that loaded its body proves it
  // was installed all the same.
  if (rosters.skills) for (const n of Object.keys(s.slashSkillRuns)) rosters.skills.add(n);
  // Sets do not survive JSON.stringify - the --json dump is the report's own input.
  s.availableSkills = rosters.skills ? [...rosters.skills].sort() : null;
  s.availableAgents = rosters.agents ? [...rosters.agents].sort() : null;
  // an idle compaction nobody came back from ends the session at the activity before it, not at its own rows
  const lastCompaction = s.compactionEvents[s.compactionEvents.length - 1];
  if (lastCompaction && lastCompaction.idle && !replySinceBoundary && spanBeforeBoundary) s.lastTs = spanBeforeBoundary;
  if (!s.firstTs) { s.firstTs = s.anyFirstTs || null; s.lastTs = s.anyLastTs || null; }
  if (s.lastTs && s.anyLastTs && Date.parse(s.anyLastTs) > Date.parse(s.lastTs)) s.idleTail = { from: s.lastTs, to: s.anyLastTs, rowType: s.anyLastType };
  delete s.anyFirstTs; delete s.anyLastTs; delete s.anyLastType;
  s.compactions = compactMeta > 0 ? compactMeta : compactSummary;
  s.efficiency.compactionRereads = rereadTrackers.map((c) => ({ ts: c.ts, candidates: c.before.size, files: c.files, chars: c.chars }));
  // The bill sees calls the transcript never records - the harness's post-turn recap is one - so
  // cost-state cache-read exceeds the transcript's by whole contexts (measured: 694,773 vs 590,045,
  // a gap of exactly one peak context). Say so, or the bundle never reconciles to its bill and the
  // gap gets blamed on the tools.
  if (s.costState && s.costState.cacheRead > s.total.cacheRead) {
    const gap = s.costState.cacheRead - s.total.cacheRead;
    s.untranscribed = { cacheRead: gap, contexts: s.peakCtx ? Math.round((10 * gap) / s.peakCtx) / 10 : null };
  }
  return s as Stats;
}

// Image results across main and seats: the count, which tool carried them, and what the context growth of their turns
// measured - one line both renderers print under the TOOLS table.
function imageLine(main: Stats, agents: AgentStats[]): string | null {
  const srcs = [main, ...agents.map((a) => a.stats)];
  const n = srcs.reduce((k, x) => k + (x.imageResults || 0), 0);
  if (!n) return null;
  const tok = srcs.reduce((k, x) => k + (x.imageTok || 0), 0);
  const measured = srcs.reduce((k, x) => k + (x.imagesMeasured || 0), 0);
  const by: Dict<number> = {};
  for (const x of srcs) for (const [name, t] of Object.entries(x.toolCalls || {})) if (t.images) by[name] = (by[name] || 0) + t.images;
  const per = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  const carry = srcs.reduce((k, x) => k + (x.imageCarryTok || 0), 0);
  const cr = srcs.reduce((k, x) => k + ((x.total && x.total.cacheRead) || 0), 0);
  const carried = carry ? ` - that is their ARRIVAL; then CARRIED ~${fmt(carry)} tok of cache-read, re-sent on every later message until a compaction or /clear dropped them${cr ? ` (${sharePct(carry, cr)} of cache-read)` : ''}` : '';
  return `images ${n} in tool results (${per}) ~${fmt(tok)} tok, from the context growth of the turns that carried ${measured} of them${carried} - never counted as text in the results column`;
}
// Calls whose input a PreToolUse hook REWROTE (`updatedInput`), by hook, and each error such a call returned with the
// hook named - one line both renderers print under the TOOLS table. Without it an error the rewrite caused read as
// the model's own (audit 2026-10-11, session ae38c08f).
function rewriteLine(main: Stats, agents: AgentStats[], tools: Dict<{ rewrites?: number; rewriteErrors?: { ts: string | null; hooks: string[] }[] }>): string | null {
  const n = Object.values(tools).reduce((k, t) => k + (t.rewrites || 0), 0);
  if (!n) return null;
  const by: Dict<number> = {};
  for (const x of [main, ...agents.map((a) => a.stats)]) for (const [h, k] of Object.entries(x.rewritesByHook || {})) by[h] = (by[h] || 0) + k;
  const hooks = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([h, k]) => `${h} ${k}`).join(', ');
  const errs = Object.entries(tools).flatMap(([name, t]) => (t.rewriteErrors || []).map((e) => `${name}@${String(e.ts || '?').slice(11, 19)} after ${e.hooks.join(' + ')}`));
  return `${n} call(s) ran with input a PreToolUse hook REWROTE (updatedInput): ${hooks}${errs.length ? `; ${errs.length} of them errored - ${errs.join(', ')}: open the rewrite on that call's toolUseID before attributing the error to the model` : ''}`;
}

// Hook runs the harness cancelled, main and seats, one row per hook: timed out, cancelled otherwise, the longest run and
// the cap, and the event / tool each fired on. Both renderers print it; a timed-out gate's verdict was dropped.
function hookTimeoutRows(main: Stats, agents: AgentStats[]) {
  const by: Dict<{ hook: string; timedOut: number; cancelled: number; maxMs: number; timeoutMs: number | null; events: Dict<number> }> = {};
  for (const x of [main, ...agents.map((a) => a.stats)]) {
    for (const [hook, e] of Object.entries(x.hookTimeouts || {})) {
      const r = by[hook] || (by[hook] = { hook, timedOut: 0, cancelled: 0, maxMs: 0, timeoutMs: null, events: {} });
      r.timedOut += e.timedOut; r.cancelled += e.cancelled; r.maxMs = Math.max(r.maxMs, e.maxMs || 0);
      if (e.timeoutMs != null) r.timeoutMs = e.timeoutMs;
      for (const [ev, n] of Object.entries(e.events || {})) r.events[ev] = (r.events[ev] || 0) + n;
    }
  }
  return Object.values(by).sort((a, b) => b.timedOut - a.timedOut || b.cancelled - a.cancelled)
    .map((r) => ({ ...r, where: Object.entries(r.events).sort((a, b) => b[1] - a[1]).map(([ev, n]) => `${ev}${n > 1 ? ` x${n}` : ''}`).join(', '),
      longest: `${(r.maxMs / 1000).toFixed(1)}s${r.timeoutMs ? ` of a ${Math.round(r.timeoutMs / 1000)}s cap` : ''}` }));
}

function summarizeCauses(pending: Pending[], imageTok: number | null = 0): string {
  const by: Dict<{ n: number; chars: number }> = {};
  let images = 0;
  for (const p of pending) {
    const e = by[p.name] || (by[p.name] = { n: 0, chars: 0 });
    e.n += 1; e.chars += p.chars;
    images += p.images || 0;
  }
  const rows = Object.entries(by).map(([name, e]): [string, number | null] => [`${name}×${e.n}`, approxTok(e.chars)]);
  // imageTok null: the growth was not this turn's (a re-cache after a context reset), so the images carry no figure
  if (images) rows.push([`image×${images}`, imageTok]);
  return rows.sort((a, b) => (b[1] || 0) - (a[1] || 0)).slice(0, 3)
    .map(([label, tok]) => (tok == null ? `${label} (pixels, not measured on a re-cache)` : `${label} (~${fmt(tok)} tok${label.startsWith('image×') ? ', from the context growth' : ''})`)).join(', ');
}

// cost-state sums every model the session billed, its seats included, so the main transcript alone is the wrong
// subtrahend: one session printed a 66.5M 'untranscribed' gap where main + seats left 17.6M (audit 2026-10-10,
// e499fc94). The seats' transcripts are subtracted before the remainder is named untranscribed.
function reconcileUntranscribed(main: Stats, agents: AgentStats[]): void {
  if (!main.costState) return;
  const seats = agents.reduce((n, a) => n + ((a.stats && a.stats.total && a.stats.total.cacheRead) || 0), 0);
  const gap = main.costState.cacheRead - main.total.cacheRead - seats;
  if (gap <= 0) { delete main.untranscribed; return; }
  main.untranscribed = { cacheRead: gap, contexts: main.peakCtx ? Math.round((10 * gap) / main.peakCtx) / 10 : null, ...(seats ? { seatsCacheRead: seats } : {}) };
}

// ---------- subagents (the session's <id>/subagents/ directory) ----------

async function analyzeSubagents(sessionFile: string, window: TimeWindow | null | undefined): Promise<AgentStats[]> {
  // Native layout: <sid>.jsonl + <sid>/subagents/. Audit bundles (what the
  // capture-usage-report skill archives) put subagents/ as a SIBLING of the
  // transcript - without the fallback a bundle re-analysis silently drops every seat.
  // Workflow-tool fan-outs nest under subagents/workflows/<wf-id>/agent-*.jsonl - a flat
  // scan silently dropped 703 transcripts (~35% of output) across two audited bundles,
  // so recurse (bounded) and tag each nested entry with its group.
  let dir = path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents');
  if (!fs.existsSync(dir)) dir = path.join(path.dirname(sessionFile), 'subagents');
  if (!fs.existsSync(dir)) return [];
  const out: AgentStats[] = [];
  const walk = async (d: string, group: string | null, depth: number): Promise<void> => {
    for (const f of fs.readdirSync(d)) {
      const full = path.join(d, f);
      let st: fs.Stats;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (depth < 2) await walk(full, group ? `${group}/${f}` : f, depth + 1);
        continue;
      }
      if (!f.endsWith('.jsonl')) continue;
      let meta: AgentMeta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(d, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { /* meta optional */ }
      if (group && !meta.agentType) meta.agentType = 'workflow-subagent';
      const t = await analyzeTranscript(full, window);
      if (window && t.total.msgs === 0) continue; // dispatched entirely outside the window
      out.push({ id: f.replace(/^agent-|\.jsonl$/g, ''), group: group || null, meta, stats: t });
    }
  };
  await walk(dir, null, 0);
  return out;
}

// ---------- hook-log join ----------

async function analyzeHookLog(file: string): Promise<HookLog> {
  const byTool: HookLog['byTool'] = {}; let rows = 0; let firstTs: string | null = null; let lastTs: string | null = null;
  const rowsIdx: HookLog['rowsIdx'] = [];   // { ts, tool } per row - the per-side join needs the rows, not their count
  // The stack version each row's hook ran from (audit 2026-10-11 SD14): the one record of the install a session
  // LOADED that survives a later install rewriting the stamp. A row from a hook older than the field carries none.
  const versions: HookLog['versions'] = {};
  await readJsonl(file, (o: HookLogRow) => {
    if (!o.tool) return;
    rows++;
    if (o.ts) { if (!firstTs || o.ts < firstTs) firstTs = o.ts; if (!lastTs || o.ts > lastTs) lastTs = o.ts; rowsIdx.push({ ts: o.ts, tool: o.tool, id: o.tool_use_id || null, detail: o.detail || null }); }
    if (typeof o.version === 'string' && o.version) {
      const v = versions[o.version] || (versions[o.version] = { rows: 0, firstTs: null, lastTs: null });
      v.rows += 1;
      if (o.ts) { if (!v.firstTs || o.ts < v.firstTs) v.firstTs = o.ts; if (!v.lastTs || o.ts > v.lastTs) v.lastTs = o.ts; }
    }
    const t = byTool[o.tool] || (byTool[o.tool] = { calls: 0, details: {} });
    t.calls += 1;
    if (o.detail) t.details[o.detail] = (t.details[o.detail] || 0) + 1;
  });
  return { rows, byTool, firstTs, lastTs, rowsIdx, versions };
}

// ---------- report ----------

function tallyRow(label: string, t: Tally): string {
  return `  ${pad(label, 22)} ${rpad(fmt(t.input), 8)} ${rpad(fmt(t.cacheCreate), 11)} ${rpad(fmt(t.cacheRead), 11)} ${rpad(fmt(t.output), 8)} ${rpad(t.msgs, 6)} ${rpad(fmt(ctxOf(t)), 8)}`;
}

const CTX_WARN = 120000; // avg ctx/msg above this = the conversation, not the tools, is the cost

// One aggregation, two renderers (text + markdown) - the numbers can never diverge by printer.
function computeAggregates(main: Stats, agents: AgentStats[]) {
  const agentTotal = newTally();
  const byType: Dict<TypeGroup> = {};
  for (const a of agents) {
    mergeTally(agentTotal, a.stats.total);
    const type = a.meta.agentType || '(unknown)';
    const g = byType[type] || (byType[type] = { n: 0, tally: newTally(), tools: {}, descs: [], wall: 0, span: 0, seatMs: 0, intervals: [], firstTs: null, lastTs: null, cost: 0 });
    g.n += 1; mergeTally(g.tally, a.stats.total);
    g.cost += (a.stats.cost && a.stats.cost.usd) || 0;
    for (const [name, t] of Object.entries(a.stats.toolCalls)) g.tools[name] = (g.tools[name] || 0) + t.calls;
    if (a.meta.description && g.descs.length < 2) g.descs.push(maskSecrets(a.meta.description));
    if (a.stats.firstTs && a.stats.lastTs) {
      g.seatMs += new Date(a.stats.lastTs).getTime() - new Date(a.stats.firstTs).getTime();
      g.intervals.push([Date.parse(a.stats.firstTs), Date.parse(a.stats.lastTs)]);
      if (!g.firstTs || a.stats.firstTs < g.firstTs) g.firstTs = a.stats.firstTs;
      if (!g.lastTs || a.stats.lastTs > g.lastTs) g.lastTs = a.stats.lastTs;
    }
  }
  // wall = the union of the group's seat intervals, NOT the outer span and NOT summed seat
  // durations - the summed form overstated a 10-seat parallel fan-out 3x, and the outer
  // span read two 10-minute waves dispatched 4h apart as a 4h11m wall (both measured).
  // span (outer first -> last) is kept so the printer can flag multi-wave groups.
  for (const g of Object.values(byType)) {
    if (!g.intervals.length) continue;
    g.intervals.sort((x, y) => x[0] - y[0]);
    let wall = 0; let [cs, ce] = g.intervals[0] ?? [0, 0];
    for (const [st, en] of g.intervals.slice(1)) {
      if (st <= ce) ce = Math.max(ce, en);
      else { wall += ce - cs; cs = st; ce = en; }
    }
    g.wall = wall + (ce - cs);
    g.span = Date.parse(g.lastTs ?? '') - Date.parse(g.firstTs ?? '');
  }
  const grand = newTally(); mergeTally(grand, main.total); mergeTally(grand, agentTotal);

  const skillSet = new Set([...Object.keys(main.skillInvocations), ...Object.keys(main.skillAttribution)]);
  for (const a of agents) for (const k of [...Object.keys(a.stats.skillInvocations), ...Object.keys(a.stats.skillAttribution)]) skillSet.add(k);
  const skillRows = [...skillSet].sort().map((k) => {
    const inv = { calls: 0, injectedChars: 0 };
    for (const src of [main, ...agents.map((a) => a.stats)]) {
      const si = src.skillInvocations[k];
      if (si) { inv.calls += si.calls; inv.injectedChars += si.injectedChars; }
    }
    const mAttr: Stats['skillAttribution'][string] = main.skillAttribution[k] || { msgs: 0, output: 0, cacheRead: 0, carriedMsgs: 0 };
    const sub: { msgs: number; output: number; cacheRead: number; types: Dict<number> } = { msgs: 0, output: 0, cacheRead: 0, types: {} };
    for (const a of agents) {
      const sa = a.stats.skillAttribution[k];
      if (!sa) continue;
      sub.msgs += sa.msgs; sub.output += sa.output; sub.cacheRead += sa.cacheRead || 0;
      const ty = a.meta.agentType || '(unknown)';
      sub.types[ty] = (sub.types[ty] || 0) + 1;
    }
    // A companion's own cost is folded into the skill that loaded it, so its row would read
    // `0 msgs / 0 output` for a run that provably happened - measured, and read by an audit as
    // 'the skill did not run'. Name the row it was folded into instead of printing the zero.
    const folded = (() => {
      const map = main.companionOf || {};
      const seen = new Set<string>();
      let cur: string | null = map[k] || null;
      while (cur && map[cur] && !seen.has(cur)) { seen.add(cur); cur = map[cur] ?? null; }
      return cur;
    })();
    return { skill: k, cmd: main.commandInvocations[k] || 0, inv, mAttr, sub, folded };
  });
  // Seats whose transcripts carry no skill stamp are real dispatch cost the SKILLS rows
  // cannot show - name them so an undercount reads as coverage, never as fewer dispatches.
  // A seat with its OWN Skill invocations is not stampless (its calls show in the rows) -
  // counted separately; for the truly stampless, the main session's stamp timeline at the
  // seat's dispatch moment gives a suggestion the report may cite as inferred, never charge.
  const unattributed: { n: number; types: Dict<number>; selfInvoked: number; guesses: Dict<number> } = { n: 0, types: {}, selfInvoked: 0, guesses: {} };
  const tl = main.skillTimeline || [];
  for (const a of agents) {
    if (Object.keys(a.stats.skillAttribution).length) continue;
    if (Object.keys(a.stats.skillInvocations).length) { unattributed.selfInvoked += 1; continue; }
    unattributed.n += 1;
    const ty = a.meta.agentType || '(unknown)';
    unattributed.types[ty] = (unattributed.types[ty] || 0) + 1;
    if (a.stats.firstTs) {
      let guess: string | null = null;
      for (const e of tl) {
        if (!e.ts || e.ts > a.stats.firstTs) break;
        guess = e.skill;
      }
      if (guess) unattributed.guesses[guess] = (unattributed.guesses[guess] || 0) + 1;
    }
  }

  const docRows: Dict<{ main: number; agents: number; writes: number; bashReads: number; bashWrites: number; docsJs: number }> = {};
  let inject = main.styleInjections;
  let attach = main.styleRuleAttaches;
  for (const [rel, d] of Object.entries(main.docTouches)) {
    const r = docRows[rel] || (docRows[rel] = { main: 0, agents: 0, writes: 0, bashReads: 0, bashWrites: 0, docsJs: 0 });
    r.main += d.reads; r.writes += d.writes; r.bashReads += d.bashReads || 0; r.bashWrites += d.bashWrites || 0; r.docsJs += d.docsJs || 0;
  }
  for (const a of agents) {
    inject += a.stats.styleInjections;
    attach += a.stats.styleRuleAttaches;
    for (const [rel, d] of Object.entries(a.stats.docTouches)) {
      const r = docRows[rel] || (docRows[rel] = { main: 0, agents: 0, writes: 0, bashReads: 0, bashWrites: 0, docsJs: 0 });
      r.agents += d.reads; r.writes += d.writes; r.bashReads += d.bashReads || 0; r.bashWrites += d.bashWrites || 0; r.docsJs += d.docsJs || 0;
    }
  }

  const mcpServers: Dict<{ calls: number; resultChars: number; errors: number; rejected: number; tools: Dict<number> }> = {};
  for (const src of [main, ...agents.map((a) => a.stats)]) {
    for (const [server, m] of Object.entries(src.mcp)) {
      const e = mcpServers[server] || (mcpServers[server] = { calls: 0, resultChars: 0, errors: 0, rejected: 0, tools: {} });
      e.calls += m.calls; e.resultChars += m.resultChars; e.errors += m.errors; e.rejected += m.rejected || 0;
      for (const [t, n] of Object.entries(m.tools)) e.tools[t] = (e.tools[t] || 0) + n;
    }
  }

  const tools: Dict<{ calls: number; resultChars: number; errors: number; hookBlocks: number; declines: number; rmVerifyTails: number; rewrites: number; errorTs: string[]; rewriteErrors: { ts: string | null; hooks: string[] }[] }> = {};
  for (const src of [main, ...agents.map((a) => a.stats)]) {
    for (const [name, t] of Object.entries(src.toolCalls)) {
      const e = tools[name] || (tools[name] = { calls: 0, resultChars: 0, errors: 0, hookBlocks: 0, declines: 0, rmVerifyTails: 0, rewrites: 0, errorTs: [], rewriteErrors: [] });
      e.calls += t.calls; e.resultChars += t.resultChars; e.errors += t.errors; e.hookBlocks += t.hookBlocks || 0;
      e.declines += t.declines || 0; e.rmVerifyTails += t.rmVerifyTails || 0; e.rewrites += t.rewrites || 0;
      if (t.errorTs) e.errorTs = e.errorTs.concat(t.errorTs).sort();
      if (t.rewriteErrors) e.rewriteErrors = e.rewriteErrors.concat(t.rewriteErrors);
    }
  }

  // Dispatch overhead: how much of each seat's input was re-sending its OWN first-message context
  // (CLAUDE.md, the rules, the skills its frontmatter preloads - measured 26k-70k chars of skills
  // alone per designer / implementer / verifier seat) rather than the work. A seat over 60% bought
  // little per dispatch; a one-message seat is 100% by construction and says so.
  const dispatchOverhead: { seats: number; heavy: number; preloadTokens: number; seatInputTokens: number; heavySeats: { type: string; msgs: number; floor: number; share: number }[] } = { seats: 0, heavy: 0, preloadTokens: 0, seatInputTokens: 0, heavySeats: [] };
  for (const a of agents) {
    const st = a.stats;
    const inTok = st.total.cacheRead + st.total.input + st.total.cacheCreate;
    if (!st.total.msgs || !inTok || !st.floorCtx) continue;
    const preload = st.floorCtx * st.total.msgs;
    dispatchOverhead.seats += 1; dispatchOverhead.preloadTokens += preload; dispatchOverhead.seatInputTokens += inTok;
    if (preload / inTok > 0.6) {
      dispatchOverhead.heavy += 1;
      if (dispatchOverhead.heavySeats.length < 8) dispatchOverhead.heavySeats.push({ type: a.meta.agentType || '(unknown)', msgs: st.total.msgs, floor: st.floorCtx, share: Math.round((100 * preload) / inTok) });
    }
  }
  // Navigation is counted per transcript - a seat's locate window never reaches into the main
  // session's calls - and summed here, because the seats do most of the code reading.
  const navigation = { reads: 0, located: 0, symbolLocated: 0, grepLocated: 0, symbolCalls: 0, grepCalls: 0 };
  let wholeFileBracket = 0;
  for (const src of [main, ...agents.map((a) => a.stats)]) {
    const n: Partial<Efficiency['navigation']> = (src.efficiency && src.efficiency.navigation) || {};
    for (const k of Object.keys(navigation) as (keyof typeof navigation)[]) navigation[k] += n[k] || 0;
    wholeFileBracket += (src.denialsByHook && src.denialsByHook[WHOLE_FILE_HOOK]) || 0;
  }
  // Dollars: the session is its main transcript plus every seat, each priced from its own folded
  // messages; the seat types are the table's per-seat rows.
  const cost: { usd: number; main: number; subagents: number; seats: number; byType: Dict<number>; unpriced: Dict<number>; noSplitMsgs: number; fastMsgs: number; prefixUsd: number; error: string | null } = { usd: 0, main: 0, subagents: 0, seats: agents.length, byType: {}, unpriced: {}, noSplitMsgs: 0, fastMsgs: 0, prefixUsd: 0, error: null };
  for (const src of [main, ...agents.map((a) => a.stats)]) {
    const c = src.cost;
    if (c.error) { cost.error = c.error; continue; }
    cost.usd += c.usd || 0; cost.prefixUsd += c.prefixUsd || 0;
    cost.noSplitMsgs += c.noSplitMsgs || 0; cost.fastMsgs += c.fastMsgs || 0;
    for (const [m, n] of Object.entries(c.unpriced || {})) cost.unpriced[m] = (cost.unpriced[m] || 0) + n;
  }
  cost.main = (main.cost && main.cost.usd) || 0;
  for (const [type, g] of Object.entries(byType)) { cost.byType[type] = g.cost; cost.subagents += g.cost; }
  return { agentTotal, grand, byType, skillRows, unattributed, docRows, inject, attach, mcpServers, tools, dispatchOverhead, navigation, wholeFileBracket, cost };
}

// ---------- hook-block ledger (which GUARD fired, not just which tool was denied) ----------
// The transcript shows a denied tool call, never WHICH hook denied it, so the per-hook block rate -
// the number that says whether a gate is earning its keep or misfiring - was unmeasurable. The
// guard hooks now append one row per block to <data root>/statistics/hook-blocks/<session>.jsonl; this reads
// them. A block costs the denial text plus the retried turn, so the count IS the cost signal.
// A DIRECTORY is the project's shared collection - one file per session - so reading all of it
// attributes every other session's blocks to the one being analyzed (measured: a bundle's report
// carried a sibling session's denial). The session being analyzed names its own file, so a
// directory is narrowed to `<session-id>.jsonl` and, when that is absent, to nothing at all: an
// empty tally is the truth, a neighbour's rows are not. Pass the file directly to bypass this.
// The log-only rows shell-guards.js writes, each a table of its own in the Probes section: what the row marks.
const SHELL_PROBES = {
  'bg-note': "an actor's first background shell call - the note on how to watch it was sent",
  'monitor-note': "an actor's first Monitor call - the one-start-line note was sent",
  'sed-multi-match': 'an unaddressed sed -i whose pattern matched more than one line - the lines were named',
};

// THE COLLECTOR'S RECEIPT (scripts/collect-session.js): `collected.json` beside the transcript, one row per store the
// collector looked for, its `count` the store's rows, else its files. A later row of the same id is a file that store
// withheld (denied, capped), counted into the first row's why. Null when there is none - a bundle from before the
// collector; `error` when it cannot be read. `receipt` (--receipt) names another file: the no-consent shape analyzes a
// <tmp> copy whose own receipt says the text was copied, while the bundle's says it was withheld (R164) - a named
// file that is not there is `missing`, never the copy beside the transcript.
export function readEvidence(transcript: string, receipt?: string | null): Evidence | null {
  let text: string;
  try { text = fs.readFileSync(receipt ? path.resolve(receipt) : path.join(path.dirname(path.resolve(transcript)), 'collected.json'), 'utf8'); }
  catch { return receipt ? { rows: [], collectedAt: null, error: 'missing', file: receipt } : null; }
  let rc: { stores?: { id?: unknown; status?: unknown; rows?: unknown; files?: unknown; why?: unknown }[]; collectedAt?: string } | null;
  try { rc = JSON.parse(text); } catch { rc = null; }
  if (!rc || !Array.isArray(rc.stores)) return { rows: [], collectedAt: null, error: 'unreadable' };
  const rows: EvidenceRow[] = [];
  const withheld = new Map<string, Map<unknown, number>>();
  for (const s of rc.stores) {
    if (!s || typeof s.id !== 'string') continue;
    if (!rows.some((r) => r.id === s.id)) {
      rows.push({ id: s.id, status: String(s.status || '?'), count: s.rows !== undefined ? s.rows : s.files !== undefined ? s.files : '', why: s.why ? String(s.why) : '' });
      continue;
    }
    const w = withheld.get(s.id) || new Map<unknown, number>();
    w.set(s.status, (w.get(s.status) || 0) + 1);
    withheld.set(s.id, w);
  }
  for (const r of rows) {
    const w = withheld.get(r.id);
    if (w) r.why = [r.why, [...w].map(([status, n]) => `${n} ${status}`).join(', ')].filter(Boolean).join('; ');
  }
  return { rows, collectedAt: rc.collectedAt || null };
}
// The receipt's totals, the numbers an author quotes first: '<n> stores, <f> found, <a> absent'.
function evidenceTotals(evidence: Evidence): string {
  const absent = evidence.rows.filter((r) => r.status === 'absent').length;
  return `${evidence.rows.length} stores, ${evidence.rows.length - absent} found, ${absent} absent`;
}
// The lines the full report prints; with no receipt beside the transcript (a native transcript, or a bundle older than
// the collector) the one line saying the stores beyond the transcript are unknown.
function evidenceLines(evidence: Evidence | null | undefined): string[] {
  if (!evidence) return ['no collected.json beside the transcript - stores beyond the transcript are unknown'];
  if (evidence.error === 'missing') return [`--receipt ${evidence.file} not found - stores beyond the transcript are unknown`];
  if (evidence.error) return ['collected.json unreadable - stores beyond the transcript are unknown'];
  return [`collected ${evidence.collectedAt || '?'} - ${evidenceTotals(evidence)}`, ...evidence.rows.map((r) => `${pad(r.id, 26)} ${pad(r.status, 10)} ${rpad(String(r.count), 6)} ${r.why}`)];
}
// A session's ledger where the bundle keeps it: the copy beside the transcript (`tool-usage-<sid>.jsonl`,
// `hook-blocks-<sid>.jsonl`), then the collector's `data/statistics/` copy. Null when neither is there.
const LEDGER_DATA_DIRS: Record<LedgerKind, string> = { 'tool-usage': 'tools-usage', 'hook-blocks': 'hook-blocks' };
export function defaultLedger(transcript: string, kind: LedgerKind): LedgerRef | null {
  const file = path.resolve(transcript);
  const sid = path.basename(file, '.jsonl');
  const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const beside = path.join(path.dirname(file), `${kind}-${sid}.jsonl`);
  if (isFile(beside)) return { file: beside, from: 'beside the transcript' };
  const data = path.join(path.dirname(file), 'data', 'statistics', LEDGER_DATA_DIRS[kind], `${sid}.jsonl`);
  return isFile(data) ? { file: data, from: 'data/' } : null;
}
// `tool-usage: <file> (<from>); hook-blocks: ...` - a flag's value as typed, a default relative to the transcript. An
// absent tool-usage ledger names the switch it waits on (AC-9, 2026-11-10: 'none found' read as a broken collector).
const INSTRUMENT_NOTE = 'records only with ALFRED_CODE_INSTRUMENT=1, default 0';
function ledgersText(ledgers: Dict<LedgerRef | null>, dir: string): string {
  return Object.entries(ledgers).map(([kind, l]) => `${kind}: ${!l ? (kind === 'tool-usage' ? `none found (${INSTRUMENT_NOTE})` : 'none found')
    : `${l.from === 'flag' ? l.file : path.relative(dir, l.file).split(path.sep).join('/')} (${l.from})`}`).join('; ');
}

// Guard prompt classes: a tool-call block row carries `decision` ('ask' | 'deny' | 'park') and `run` (a run marker's
// `at:` value, else `session:<id>`). A row from an older release, or a Stop hold, carries neither: it is `unknown`
// and grouped under its session, never counted as a deny.
const RUN_DECISIONS: readonly string[] = Object.freeze(['ask', 'park', 'deny']);
function tallyRun(out: BlockLedger, row: LedgerRow, sessionId: string | null | undefined): void {
  const run = row.run ? String(row.run) : `session:${sessionId || 'nosession'}`;
  const byRun: Dict<RunTally> = out.byRun || (out.byRun = Object.create(null)); // a run id is untrusted text: no prototype to collide with
  const t = byRun[run] || (byRun[run] = { ask: 0, park: 0, deny: 0, unknown: 0 });
  const decision = row.decision;
  if (RUN_DECISIONS.includes(decision ?? '') && (decision === 'ask' || decision === 'park' || decision === 'deny')) { t[decision] += 1; out.decisionRows = (out.decisionRows || 0) + 1; } else t.unknown += 1;
}
// One line per run, after the per-hook table; none for a ledger with no decision column (its output stays as it was).
function runLines(l: BlockLedger | null | undefined): { run: string; text: string }[] {
  if (!l || !l.decisionRows || !l.byRun) return [];
  return Object.entries(l.byRun).map(([run, t]) => ({ run, text: `${t.ask} prompt(s), ${t.park} parked, ${t.deny} denied${t.unknown ? `, ${t.unknown} unknown` : ''}` }));
}

export function readBlockLedger(target: string | null | undefined, sessionId: string | null | undefined, transcript?: string | null): BlockLedger {
  // `given` separates 'no ledger passed' from 'a ledger with no row for this session' - the second
  // is a measured zero, the first is no measurement at all.
  const out: BlockLedger = { rows: 0, byHook: {}, firstTs: null, lastTs: null, rowTs: [], given: !!target };
  if (!target) return out;
  let files: string[] = [];
  try {
    if (fs.statSync(target).isDirectory()) {
      // The docs root's `hook-blocks/` folder names a ledger `<sid>.jsonl`; a session bundle keeps it beside the transcript
      // as `hook-blocks-<sid>.jsonl`. Reading only the first gave a bundle folder a silent measured zero (audit
      // 2026-10-10, 05c925e9: '0 whole-file denial(s)' over a ledger holding 4) - now neither found says so.
      // In a bundle `<sid>.jsonl` is the transcript itself, never its ledger.
      const self = transcript ? path.resolve(transcript) : null;
      const own = sessionId ? [`hook-blocks-${sessionId}.jsonl`, `${sessionId}.jsonl`].map((n) => path.join(target, n)).find((f) => fs.existsSync(f) && path.resolve(f) !== self) : null;
      files = own ? [own] : [];
      if (!own) { out.given = false; out.missing = `no ledger file for ${sessionId || 'this session'} in ${target}`; }
    } else {
      files = [target];
    }
  } catch { return out; }
  // Read these SYNCHRONOUSLY - readJsonl above is stream-based and resolves a Promise, so a
  // sync caller would return an empty tally before the first line arrived. These ledgers are one
  // short row per block, so a plain readFileSync is both correct and cheap.
  for (const f of files) {
    let lines: string[] = [];
    try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
    for (const line of lines) {
      if (!line.trim()) continue;
      let o: LedgerRow;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.hook) continue;
      // A row carrying a `mode` is a MEASUREMENT, not a block: the fork-liveness probe and the stop
      // hook's tool-ended skip both log and deny nothing.
      if (o.mode) {
        out.probes = (out.probes || 0) + 1; out.probeKinds = out.probeKinds || {}; out.probeKinds[o.kind || o.mode] = (out.probeKinds[o.kind || o.mode] || 0) + 1;
        if (o.mode === 'probe' && o.kind === 'done-gate' && o.detail) (out.doneGateRows || (out.doneGateRows = [])).push({ ...o.detail, ts: o.ts || null });
        if (o.mode === 'probe' && o.kind === 'root-cause' && o.detail) (out.rootCauseRows || (out.rootCauseRows = [])).push(o.detail);
        if (o.mode === 'probe' && o.kind === 'correction') { const c = out.correction || (out.correction = newCorrection()); c.turns += 1; if (o.injected === true) c.injected += 1; }
        if (o.mode === 'probe' && o.kind === 'rationalization') tallyRationalization(out.rationalization || (out.rationalization = newRationalization()), o.detail || {});
        // The shell guards' notes; a row from before `kind` names its kind in `detail.branch`. A kind SHELL_PROBES no
        // longer lists (the symbol-grep probe, removed in complexity stage 1) is skipped.
        const sk = o.mode === 'probe' ? o.kind || (o.detail && o.detail.branch) : null;
        if (sk && Object.hasOwn(SHELL_PROBES, sk)) {
          const sp: Dict<{ rows: number }> = out.shellProbes || (out.shellProbes = {});
          (sp[sk] || (sp[sk] = { rows: 0 })).rows += 1;
        }
        continue;
      }
      out.rows += 1;
      tallyRun(out, o, sessionId);
      if (o.ts) out.rowTs.push({ ts: Date.parse(o.ts), hook: o.hook });
      const e: HookBlockStat = out.byHook[o.hook] || (out.byHook[o.hook] = { blocks: 0, reasons: new Map(), events: new Set(), tools: new Set() });
      e.blocks += 1;
      // Who was blocked (audit 2026-10-10 C07, 0498718d): the block row carries `agent` - a seat's id, or null for the
      // main session. A row from before the field has none, and is counted apart, never guessed.
      if (Object.hasOwn(o, 'agent')) { if (o.agent) { out.seatRows = (out.seatRows || 0) + 1; e.seat = (e.seat || 0) + 1; } else out.mainRows = (out.mainRows || 0) + 1; }
      if (o.event) e.events.add(o.event);
      if (o.tool) e.tools.add(o.tool);   // rows from before the column exist without it - the cell stays empty
      // Keyed by REASON, which carries the file the denial named - two blocks on two different
      // files are two causes, and a table showing only the top one invited exactly that conflation
      // (measured: a report asserted one shared cause across three rows, one of which named a
      // different file and a real credential). The guard's own branch tag rides along when it set
      // one, so a hook with several branches says which fired.
      const r = String(o.reason || '').slice(0, 90);
      const branch = o.detail && o.detail.branch ? String(o.detail.branch) : '';
      const key = branch ? `[${branch}] ${r}` : r;
      e.reasons.set(key, (e.reasons.get(key) || 0) + 1);
      if (o.ts) {
        if (!out.firstTs || o.ts < out.firstTs) out.firstTs = o.ts;
        if (!out.lastTs || o.ts > out.lastTs) out.lastTs = o.ts;
      }
    }
  }

  return out;
}

// ---------- the two method-skill probes (log-only since 2026-09-25) ----------
// guard-stop-contract.js writes where `habits-done-gate` and `habits-root-cause` were
// NEEDED, and never holds or injects: the misses are counted here instead. A done-gate row is a claim
// over a turn's source edit; its unrun rows split EXCLUSIVELY by the user's two named exceptions
// first - a rule against running tests, a project with no tests found - then by whether the skill was
// loaded that turn, then by whether the session loaded it in an EARLIER turn (the main transcript's
// successful Skill calls, before the row). The rest are the misses.
const newDoneGate = (): DoneGate => ({ claims: 0, ran: 0, unrun: 0, byRule: 0, noTests: 0, skillLoaded: 0, inContext: 0, missed: 0 });
function tallyDoneGate(t: DoneGate, d: DoneGateRow, loadedBefore: (ts: string | null) => boolean): void {
  t.claims += 1;
  if (d.outcome === 'ran') { t.ran += 1; return; }
  t.unrun += 1;
  if (d.rule) t.byRule += 1;
  else if (d.tests === 'none-found') t.noTests += 1;
  else if (d.skill) t.skillLoaded += 1;
  else if (loadedBefore(d.ts)) t.inContext += 1;
  else t.missed += 1;
}
const DONE_GATE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-done-gate$/;
const doneGateLine = (t: DoneGate): string => `DONE GATE (probe): ${t.claims} done claim(s) over an edit - ${t.ran} ran after the edit, ${t.unrun} unrun: `
  + `${t.byRule} excused by a rule, ${t.noTests} with no tests found, ${t.skillLoaded} with the skill loaded, ${t.inContext} with it loaded earlier, ${t.missed} MISSED`;

// The Stop build check (check-turn-build.js) ships off and turns on per project 'after a measured
// week'; the done-gate probe above is that measurement. An UNCHECKED claim is an unrun one the user's
// two named exceptions do not excuse (a rule against running tests, no tests found) - the split's
// skill-loaded, loaded-earlier and missed buckets. At TURN_CHECK_THRESHOLD of them in the newest
// TURN_CHECK_WINDOW sessions - one session in three - validate and status paste ONE advisory row. The
// switch is the user's: nothing here writes it, and a project that already set it, or runs the strict
// hook profile (which runs the check anyway) or the minimal one (which switches it off), gets no row.
const TURN_CHECK_WINDOW = 10;
const TURN_CHECK_THRESHOLD = 3;
// The two folders a project's block ledgers live in: the data root's statistics/ (2.8.0), then the docs root's, where a
// session's file not moved yet still sits.
const blockDirsOf = (root: string, docsPath: unknown): string[] => [path.resolve(root, '.alfred', 'statistics', 'hook-blocks'),
  path.resolve(root, String(docsPath || '.alfred/docs'), 'hook-blocks')];
// The `env` objects of a project's settings as the hooks layer them - local over project over account; junk is none.
function settingsEnvsOf(root: string): Dict<unknown>[] {
  const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const readSettings = (f: string): SettingsFile => { try { const d: SettingsFile = parseJson(fs.readFileSync(f, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
  return [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(account, 'settings.json')]
    .map((f) => { const env = readSettings(f).env; return env && typeof env === 'object' ? env : {}; });
}
// One stack setting (`DOCS_PATH`) as `envs` answer it: the first non-empty value, else undefined.
const settingIn = (envs: Dict<unknown>[], suffix: string): unknown => {
  const { envOf } = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts')) as typeof import('../stack/hooks/hook-prelude.mts');
  return envs.map((env) => envOf(env, suffix)).find((v) => v !== undefined && v !== '');
};
// The probe tallies a rollup sums, and the lines one sum prints - the conditions of the totals' own lines.
const PROBE_KEYS = ['doneGate', 'rootCause', 'correction', 'rationalization'] as const;
const addCounts = (sum: Dict<number>, add: Dict<number>): void => { for (const n of Object.keys(sum)) sum[n] = (sum[n] ?? 0) + (add[n] || 0); };
const newProbes = (): Probes => ({ doneGate: newDoneGate(), rootCause: newRootCause(), correction: newCorrection(), rationalization: newRationalization() });
const probeLines = (p: Probes): string[] => [
  p.doneGate.claims ? doneGateLine(p.doneGate) : null,
  p.rootCause.streaks || p.rootCause.intended || p.rootCause.testFirstRed ? rootCauseLine(p.rootCause) : null,
  p.correction.turns ? correctionLine(p.correction) : null,
  p.rationalization.closes ? rationalizationLine(p.rationalization) : null,
].filter((l): l is string => l !== null);
// `sessions`: a folder, walked, or a list of transcript files (one project of the usage scope).
// `launch`: whether this run's own env answers after the settings - the start project's, never another member's (3.12 #4).
function turnCheckAdvice(sessions: string[] | string, projectRoot: string, exclude: { has(k: string): boolean } = new Map<string, unknown>(), { launch = true }: { launch?: boolean } = {}) {
  const { envOf, hookProfile, CORE_PLUGIN } = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts')) as typeof import('../stack/hooks/hook-prelude.mts');
  const root = path.resolve(projectRoot);
  const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const readSettings = (f: string): SettingsFile => { try { const d: SettingsFile = parseJson(fs.readFileSync(f, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
  // The data and docs paths are settings keys: the hooks see local over project over account, so the same order answers
  // here; junk is no setting. TURN_CHECK is one of the stack's variables: the hooks' loader answers it (D4).
  const setting = (suffix: string): unknown => settingIn([...settingsEnvsOf(root), ...(launch ? [process.env] : [])], suffix);
  const { variablesOf } = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'layout.mts')) as typeof import('../stack/hooks/layout.mts');
  // Review finding 9: the strict hook profile runs the Stop build check whatever TURN_CHECK says, so it
  // is advised nothing. A hook reads the profile as CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; the shell a command
  // body runs this from has no such variable, so the account settings' pluginConfigs - the one file
  // Claude Code reads it from (code.claude.com/docs/en/plugins-reference) - answers after it.
  const configs = readSettings(path.join(account, 'settings.json')).pluginConfigs;
  const stored = Object.entries(configs && typeof configs === 'object' ? configs : {})
    .filter(([id]) => id.split('@')[0] === CORE_PLUGIN).map(([, c]) => c && c.options && c.options.hook_profile).find((v): v is string => typeof v === 'string' && v !== '');
  const profile = hookProfile({ CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: process.env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || stored || '' });
  const on = String(envOf(variablesOf(root, { env: process.env }).values, 'TURN_CHECK') || '').trim() === '1' || profile === 'strict';
  // 2.8.0: the ledgers live in the data root's statistics/ (stack/hooks/layout.mts); a session's file not moved there yet
  // is read from the pre-2.8.0 docs root
  const blockDirs = blockDirsOf(root, setting('DOCS_PATH'));
  const newest = (Array.isArray(sessions) ? sessions : findSessionFiles(sessions)).filter((f) => !exclude.has(path.basename(f, '.jsonl')))
    .map((f) => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, TURN_CHECK_WINDOW).map((x) => x.f);
  const doneGate = newDoneGate();
  for (const f of newest) {
    const sid = path.basename(f, '.jsonl');
    const blockDir = blockDirs.find((d) => fs.existsSync(path.join(d, `${sid}.jsonl`))) || blockDirs[0];
    for (const d of readBlockLedger(blockDir, sid, f).doneGateRows || []) tallyDoneGate(doneGate, d, () => false);
  }
  const unchecked = doneGate.skillLoaded + doneGate.inContext + doneGate.missed;
  // minimal switches the build check off whatever TURN_CHECK says, so the key it would advise does nothing
  const advise = !on && profile !== 'minimal' && unchecked >= TURN_CHECK_THRESHOLD;
  const row = advise ? `turn-check: advise - ${unchecked} done claims over an edit had nothing run after it in the newest ${newest.length} sessions `
    + `(threshold ${TURN_CHECK_THRESHOLD} per ${TURN_CHECK_WINDOW}): set ALFRED_CODE_TURN_CHECK=1 to run the scoped build check at Stop` : null;
  return { sessions: newest.length, window: TURN_CHECK_WINDOW, threshold: TURN_CHECK_THRESHOLD, blockDir: blockDirs[0], doneGate, unchecked, on, profile, advise, row };
}

// A root-cause row is the first red build or test run of a streak. The ledger cannot know what came
// next, so the transcript answers it: the run's tool_use_id is found in the session's own transcripts
// (the main one and every subagent's), and what follows it in that actor's file decides - the skill
// loaded before the next fix, or already in context (loaded earlier in the same file, or preloaded by
// the seat's own definition), or loaded only after a fix, or a fix with no load at all (MISSED), or
// no fix after the red run. A fix is a file-tool edit or a shell write to a non-prose file inside the
// session's own cwd (the row's `cwd`; a relative path is inside it, resolved through the command's own
// `cd`s) - a write anywhere else is scratch, and a target behind a variable is not judged. A row with no
// cwd falls back to reading a temp-dir path as scratch. A call whose result is an error - a denied edit,
// a failed Skill load - changed nothing and loaded nothing. A red run the test-first method meant is no
// streak: with that method in context (loaded earlier in the file, or preloaded by the seat) and a call
// description that expects red ('expecting the new test red', 'expecting it to fail'), it is counted as
// intended red, outside the streaks (audit 2026-10-10, session ca65b406: 2 such runs read as streaks).
const newRootCause = () => ({ streaks: 0, beforeFix: 0, inContext: 0, preloaded: 0, afterFix: 0, missed: 0, noFix: 0, unmatched: 0, intended: 0, testFirstRed: 0 });
const ROOT_CAUSE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-root-cause$/;
const TEST_FIRST_SKILL_RE = /(?:^|:)(?:alfred-)?habits-test-first$/;
const EXPECTS_RED_RE = /\bexpect(?:s|ed|ing)?\b(?!\s+(?:no|zero|0|none)\b)[^.;\n]*?\b(?:red|fail|fails|failing|failure)\b/i;
const FIX_EDIT_TOOL_RE = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
const FIX_SKIP_RE = /\.(?:md|mdx|markdown|txt|rst|adoc|log|out|err|tmp|bak)$|(?:^|[\\/])\.claude[\\/]/i;
const TEMP_PATH_RE = /^\/(?:tmp|dev|private\/tmp)\//;
function fixPath(f: unknown, cwd: string | null | undefined): boolean {
  if (typeof f !== 'string' || !f || FIX_SKIP_RE.test(f) || f.startsWith('/dev/')) return false;
  if (!path.isAbsolute(f)) return true;
  if (!cwd) return !TEMP_PATH_RE.test(f);
  const rel = path.relative(cwd, f);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
const FIX_SHELL_WHAT_RE = /^(?:an in-place edit|an interpreter write|a shell redirection|a `tee` write|a copy\/move destination)$/;
let shellWritesLib: typeof import('../stack/hooks/shell-writes.mts') | null | undefined;
function shellWrites() {
  if (shellWritesLib === undefined) {
    try { shellWritesLib = require(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'shell-writes.mts')) as typeof import('../stack/hooks/shell-writes.mts'); } catch { shellWritesLib = null; }
  }
  return shellWritesLib;
}
function isFix(name: string, input: ToolInput, cwd: string | null | undefined): boolean {
  if (FIX_EDIT_TOOL_RE.test(name)) return fixPath(input.file_path || input.notebook_path, cwd);
  const sw = shellWrites();
  if (!isShellTool(name) || !sw) return false;
  try {
    const scan = sw.scanShell(String(input.command || ''));
    return scan.targets.some((t) => {
      if (!FIX_SHELL_WHAT_RE.test(t.what)) return false;
      const raw = scan.expandVars ? scan.expandVars(String(t.raw || '')) : String(t.raw || '');
      if (sw.isVar(raw) || /[$`]/.test(raw) || raw.startsWith('~')) return false;
      if (path.isAbsolute(raw)) return fixPath(raw, cwd);
      // With a known cwd, no anchor means a cd it cannot follow - never guess; with none, no cd at all.
      const base = sw.anchorAt(scan.cds, t.index, cwd || null);
      if (base) return fixPath(path.resolve(base, raw), cwd);
      return cwd ? false : fixPath(raw, cwd);
    });
  } catch { return false; }
}
// The main transcript and its subagents' - the layout analyzeSubagents reads.
function sessionTranscriptFiles(sessionFile: string): string[] {
  const files = [sessionFile];
  let dir = path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents');
  if (!fs.existsSync(dir)) dir = path.join(path.dirname(sessionFile), 'subagents');
  const walk = (d: string, depth: number): void => {
    let names: fs.Dirent[] = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      if (e.isDirectory()) { if (depth < 2) walk(path.join(d, e.name), depth + 1); } else if (e.name.endsWith('.jsonl')) files.push(path.join(d, e.name));
    }
  };
  walk(dir, 0);
  return files;
}
function toolSequence(file: string): SeqStep[] {
  const seq: SeqStep[] = [];
  const failed = new Set<string | undefined>();
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return seq; }
  for (const l of text.split('\n')) {
    if (!l.includes('"tool_use"') && !l.includes('"tool_result"')) continue;
    let o: Row;
    try { o = JSON.parse(l); } catch { continue; }
    const c: Block[] = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const b of c) {
      if (b && b.type === 'tool_use' && o.type === 'assistant')
        seq.push({ id: b.id, name: String(b.name || ''), input: b.input || {}, cwd: typeof o.cwd === 'string' ? o.cwd : null, ts: o.timestamp || null });
      else if (b && b.type === 'tool_result' && b.is_error === true) failed.add(b.tool_use_id);
    }
  }
  for (const st of seq) st.error = failed.has(st.id);
  return seq;
}
const preloadCache = new Map<string, boolean>();
// `root`: the project the session ran in (W2), whose own .claude/agents is read after the stack's.
function seatPreloads(agentType: unknown, skillRe: RegExp = ROOT_CAUSE_SKILL_RE, root = process.cwd()): boolean {
  const name = String(agentType || '').replace(/^.*:/, '');
  if (!name) return false;
  const key = `${name}\0${skillRe.source}\0${root}`;
  if (!preloadCache.has(key)) {
    let hit = false;
    for (const f of [path.join(import.meta.dirname, '..', 'stack', 'agents', `${name}.md`), path.join(root, '.claude', 'agents', name, `${name}.md`), path.join(root, '.claude', 'agents', `${name}.md`)]) {
      try {
        const fm = (fs.readFileSync(f, 'utf8').match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
        const skills = (fm.match(/^skills:\s*\n((?:\s+-\s+.*\n?)+)/m) || [])[1] || '';
        if (skills.split('\n').some((l) => skillRe.test(l.replace(/^\s*-\s*/, '').trim()))) { hit = true; break; }
      } catch { /* not this home */ }
    }
    preloadCache.set(key, hit);
  }
  return preloadCache.get(key) ?? false;
}
function resolveRootCause(details: LedgerDetail[], files: string[], root = process.cwd()): RootCause {
  const t = newRootCause();
  if (!details || !details.length) return t;
  const seqs = files.map(toolSequence);
  const isLoad = (st: SeqStep): boolean => !st.error && st.name === 'Skill' && ROOT_CAUSE_SKILL_RE.test(String(st.input.skill || ''));
  const isTestFirst = (st: SeqStep): boolean => !st.error && st.name === 'Skill' && TEST_FIRST_SKILL_RE.test(String(st.input.skill || ''));
  for (const d of details) {
    let seq: SeqStep[] | null = null;
    let at = -1;
    for (const sq of seqs) { at = d.tool_use_id ? sq.findIndex((st) => st.id === d.tool_use_id) : -1; if (at >= 0) { seq = sq; break; } }
    if (seq && EXPECTS_RED_RE.test(String(seq[at]?.input.description || ''))
      && (seq.slice(0, at).some(isTestFirst) || seatPreloads(d.agent_type, TEST_FIRST_SKILL_RE, root))) { t.intended += 1; continue; }
    t.streaks += 1;
    if (!seq) { t.unmatched += 1; continue; }
    if (seq.slice(0, at).some(isLoad)) { t.inContext += 1; continue; }
    if (seatPreloads(d.agent_type, ROOT_CAUSE_SKILL_RE, root)) { t.preloaded += 1; continue; }
    const rest = seq.slice(at + 1);
    const load = rest.findIndex(isLoad);
    const fix = rest.findIndex((st) => !st.error && isFix(st.name, st.input, st.cwd));
    if (load >= 0 && (fix < 0 || load < fix)) t.beforeFix += 1;
    else if (fix >= 0) { if (load >= 0) t.afterFix += 1; else t.missed += 1; }
    else t.noFix += 1;
  }
  return t;
}
// The main-session / seat split of a block total; rows written before the `agent` field are named as such.
const blockSplit = (l: BlockLedger): string => {
  const main = l.mainRows || 0, seat = l.seatRows || 0, old = l.rows - main - seat;
  if (!main && !seat) return '';
  return ` (${main} main session, ${seat} seat${old ? `, ${old} from rows with no agent field` : ''})`;
};
const rootCauseLine = (t: RootCause): string => `ROOT CAUSE (probe): ${t.streaks} red streak(s) - ${t.beforeFix} loaded before the fix, ${t.inContext} already in context, `
  + `${t.preloaded} preloaded by the seat, ${t.afterFix} loaded after the fix, ${t.missed} MISSED, ${t.noFix} with no fix after, ${t.unmatched} unmatched`
  + (t.intended ? `; ${t.intended} intended red (expected red after habits-test-first, not counted)` : '')
  + (t.testFirstRed ? `; ${t.testFirstRed} test-first red run(s) logged apart (test-first-red rows, not streaks)` : '');
// The correction probe (communication-reminder.js, log-only unless ALFRED_CODE_CORRECTION_NUDGE=inject):
// one row per correction turn. Whether it was then SAVED is the scorecard's corrections-saved row,
// read from the transcript with the same test.
const newCorrection = (): Correction => ({ turns: 0, injected: 0 });
const correctionLine = (t: Correction): string => `CORRECTION NUDGE (probe): ${t.turns} correction turn(s) - ${t.injected} with the save line injected, ${t.turns - t.injected} logged only`;

// The rationalization probe (guard-stop-contract.js, log-only): a close dismissing a failure in a turn
// that had one to dismiss. Split two ways - by the evidence (a red run first, then a skipped test, then
// an added skip marker) and by what the phrase claims - so the rate of each is its own number.
const newRationalization = (): Rationalization => ({ closes: 0, red: 0, skipped: 0, skipEdit: 0, preExisting: 0, unrelated: 0, flaky: 0, deferred: 0 });
function tallyRationalization(t: Rationalization, d: LedgerDetail): void {
  t.closes += 1;
  if (d.evidence === 'red') t.red += 1; else if (d.evidence === 'skipped') t.skipped += 1; else t.skipEdit += 1;
  const p = String(d.phrase || '');
  if (/pre[- ]?existing/i.test(p)) t.preExisting += 1;
  else if (/unrelated|caused by|related to|introduced by|\bfrom (?:my|this|the|our)\b/i.test(p)) t.unrelated += 1;
  else if (/flak|transient|intermittent/i.test(p)) t.flaky += 1;
  else t.deferred += 1;
}
const rationalizationLine = (t: Rationalization): string => `RATIONALIZATION (probe): ${t.closes} close(s) dismissing a failure - ${t.red} after a red run, ${t.skipped} after a skipped test, ${t.skipEdit} after an added skip marker; `
  + `${t.preExisting} pre-existing, ${t.unrelated} unrelated to the change, ${t.flaky} flaky or transient, ${t.deferred} deferred`;

// Resolves a session's probe rows in place; the raw rows never reach a report.
function finishProbes(ledger: BlockLedger, sessionFile: string): BlockLedger {
  if (ledger && ledger.doneGateRows) {
    // The done-gate probe is a main-session Stop row, so the main transcript holds any earlier load.
    const loads = toolSequence(sessionFile).filter((st) => !st.error && st.name === 'Skill' && DONE_GATE_SKILL_RE.test(String(st.input.skill || '')))
      .map((st) => Date.parse(st.ts ?? '')).filter((n) => !Number.isNaN(n));
    const loadedBefore = (ts: string | null): boolean => { const at = Date.parse(ts ?? ''); return !Number.isNaN(at) && loads.some((n) => n < at); };
    ledger.doneGate = newDoneGate();
    for (const d of ledger.doneGateRows) tallyDoneGate(ledger.doneGate, d, loadedBefore);
    delete ledger.doneGateRows;
  }
  // A red-first run the test-first method meant is logged apart as `test-first-red` (guard-stop-contract.js) and never
  // reaches the streak rows; its count rides the ROOT CAUSE line, so a low MISSED is read beside it (audit 2026-10-10 C16).
  const testFirstRed = ledger && ledger.probeKinds ? ledger.probeKinds['test-first-red'] || 0 : 0;
  if (ledger && (ledger.rootCauseRows || testFirstRed)) {
    // W2: the seat files of the folder the session was started in; the run's own for a transcript with no cwd row.
    ledger.rootCause = resolveRootCause(ledger.rootCauseRows || [], sessionTranscriptFiles(sessionFile), startFolderOf(sessionFile) || process.cwd());
    ledger.rootCause.testFirstRed = testFirstRed;
    delete ledger.rootCauseRows;
  }
  return ledger;
}

// The transcript names the TOOL a denial hit and, when the harness prints the bracket, the hook
// file. The JSON permission-decision route prints no bracket at all, so those land in
// '(unattributed)' - and a reader then goes looking for a guard that was never missing. Every guard
// writes a block-ledger row at the moment it denies, so the two join by TIME: nearest row inside
// the window, each row consumed once. Measured on the case that filed this: 0.3s apart.
const DENIAL_JOIN_MS = 5000;
export function joinUnattributedDenials(main: Stats, blockLedger: BlockLedger | null | undefined) {
  const stamps = (main.unattributedDenials || []).map((t) => Date.parse(t)).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  const rows = ((blockLedger && blockLedger.rowTs) || []).slice().sort((a, b) => a.ts - b.ts);
  const used = new Set<number>();
  const joined: Dict<number> = {};
  let matched = 0;
  let worst = 0;
  for (const at of stamps) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < rows.length; i++) {
      if (used.has(i)) continue;
      const d = Math.abs((rows[i]?.ts ?? 0) - at);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0 || bestD > DENIAL_JOIN_MS) continue;
    used.add(best);
    matched += 1;
    if (bestD > worst) worst = bestD;
    const bestHook = rows[best]?.hook ?? '';
    joined[bestHook] = (joined[bestHook] || 0) + 1;
  }
  return { total: stamps.length, matched, joined, worstMs: worst };
}

type JoinMain = Pick<Stats, 'clearTs' | 'firstTs' | 'lastTs' | 'toolCallTs'> & Partial<Pick<Stats, 'toolCallIdx' | 'hookCancelsByCall'>>;
type JoinLog = Pick<HookLog, 'rows' | 'firstTs' | 'lastTs'> & Partial<Pick<HookLog, 'rowsIdx'>>;
export function hookJoinStats(main: JoinMain, agents: AgentStats[], hookLog: JoinLog, tools: Dict<Pick<ToolStat, 'calls'> & Partial<ToolStat>>) {
  const trTools = Object.values(tools).reduce((n, t) => n + t.calls, 0);
  if (!hookLog.firstTs || !hookLog.lastTs) return { trTools, coverage: null };
  // Compare only calls inside the ledger's own window: a ledger wired mid-session
  // (instrumentation installed during the run) legitimately misses everything before
  // its first row - measured at 67 of an 80-row "gap" in a real install session.
  // A 35-58ms hook latency is NOT a coverage gap: comparing raw timestamps put the ledger row a
  // few ms outside the transcript's own window and printed '1 call outside the window' plus a FALSE
  // 'wired mid-session' line over 62/62 and 194/194 real coverage, across 16 bundles. Widen the
  // window by the hook's own latency budget before comparing.
  // Both sides are ISO STRINGS. `firstTs - HOOK_LATENCY_MS` on a string is NaN and every `>=`
  // against NaN is false, so inWin was 0 for every session that had a ledger at all - the report
  // printed '0% of tool calls are inside the ledger window' plus the very 'wired mid-session' line
  // the latency budget above was added to remove. Re-derived by hand across the audited corpus, the
  // true coverage of those same sessions runs 8/8, 10/10, 12/12, 25/25, 50/51 and 65/66. Parse to
  // epoch milliseconds on BOTH sides before any arithmetic.
  // 250ms was the first guess and it was too tight: the hook latencies measured in the audit
  // corpus ran 183/190/213/259/300/331/333/497ms, so HALF of them fell outside the budget and the
  // call they belong to read as out-of-window - which prints the false 'ledger wired mid-session'
  // line this budget exists to remove. 750 clears the measured maximum with room; the window is a
  // tolerance for one hook's own spawn time, not a semantic boundary, so widening it cannot pull
  // in a call from a different phase of the session.
  // Do NOT widen it further. A row written before the ledger gained `tool_use_id` joins by tool name +
  // timestamp, and every extra millisecond buys matches that are guesses; a late row is joined only by the
  // detail it names, inside its own call's span (pass 3 below). A call none of the three passes can match is
  // reported UNJOINED - a wrong join reads as evidence, an unjoined call reads as what it is.
  const HOOK_LATENCY_MS = 750;
  const ms = (ts: string | number): number => (typeof ts === 'number' ? ts : Date.parse(ts));
  const firstMs = ms(hookLog.firstTs);
  const lastMs = ms(hookLog.lastTs);
  const allTs = [main, ...agents.map((a) => a.stats)].flatMap((src) => src.toolCallTs || []);
  // Anchor coverage to the ACTIVE window (after a mid-file /clear) - the raw span counted a
  // dead 23h50m gap as uncovered session time, reporting ~6% coverage for a ~96%-covered
  // 89-minute work window (measured).
  const sessStart = main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs ? main.clearTs : main.firstTs;
  const sessSpan = sessStart && main.lastTs ? Date.parse(main.lastTs) - Date.parse(sessStart) : 0;
  const covSpan = Math.max(0, Math.min(Date.parse(main.lastTs || hookLog.lastTs), Date.parse(hookLog.lastTs)) - Math.max(Date.parse(sessStart || hookLog.firstTs), Date.parse(hookLog.firstTs)));
  const pct = sessSpan > 0 ? Math.round((100 * covSpan) / sessSpan) : 100;
  // A quiet tail (zero calls after the ledger's last row) and a real coverage gap read the
  // same in percentages - count the tail's calls so the report can tell them apart
  // (measured: an idle 38%-of-session tail with 0 tool calls was reported as unlogged activity).
  // Per-side join. A call the harness rejects before PreToolUse leaves no ledger row, and a ledger
  // row can have no transcript call (an ask the transcript never wrote) - a count-based 'unmatched'
  // cancels the two into a false 40 vs 40 (measured). Match each in-window call to the nearest
  // unused row of the same tool within the latency budget and list the leftovers on each side.
  // (a stats object with stamps and no call index - an older dump - still counts its calls by stamp)
  const allCalls: CallRef[] = [main, ...agents.map((a) => a.stats)].flatMap((src): CallRef[] => ((src.toolCallIdx || []).length ? src.toolCallIdx || [] : (src.toolCallTs || []).map((ts) => ({ ts }))));
  const rowsIdx: JoinRow[] = (hookLog.rowsIdx || []).map((r) => ({ ts: r.ts, tool: r.tool, id: r.id || null, detail: r.detail || null, ms: ms(r.ts), used: false }));
  const unmatchedCalls: { ts: string; tool: string | undefined; ambiguous: boolean; cause: string | null }[] = [];
  let matchedCalls = 0;
  let ambiguousCalls = 0;
  // Pass 1 - the call's own id, which a row written since the ledger gained `tool_use_id` carries: exact, whatever the
  // lag (audit 2026-10-10 C07: a batched message's calls run after it finishes streaming, up to 12s past their stamps).
  const byId = new Map(rowsIdx.filter((r) => r.id).map((r): [string | null, JoinRow] => [r.id, r]));
  const joinedById = new Set<CallRef>();
  for (const c of allCalls) {
    const r = c.id ? byId.get(c.id) : null;
    if (r && !r.used && r.tool === c.tool) { r.used = true; joinedById.add(c); }
  }
  const matchedById = joinedById.size;
  const otherDetail = (c: CallRef, r: JoinRow): boolean => !!(c.detail && r.detail && c.detail !== r.detail && !/redacted/.test(`${c.detail}${r.detail}`));
  const timeLeft: { c: CallRef; ambiguous: boolean }[] = [];
  const joinedByTime = new Set<CallRef>();
  for (const c of allCalls) {
    if (joinedById.has(c)) continue;
    const t = ms(c.ts);
    // In the window when the call's run - its stamp to its result, where PreToolUse fires - meets the ledger's.
    const runEnd = c.resultTs ? Math.max(t, ms(c.resultTs)) : t;
    if (!(runEnd >= firstMs - HOOK_LATENCY_MS && t <= lastMs + HOOK_LATENCY_MS)) continue;
    let best: { r: JoinRow; d: number } | null = null;
    let runnerUp: { r: JoinRow; d: number } | null = null;
    for (const r of rowsIdx) {
      if (r.used || r.tool !== c.tool) continue;
      // A row naming another file or description is another call, however close in time (bc2fa83e: four Edits of one
      // batch took each other's rows by nearest stamp). A masked detail may be spelled apart, so it never excludes.
      if (otherDetail(c, r)) continue;
      const d = Math.abs(r.ms - t);
      if (d > HOOK_LATENCY_MS) continue;
      if (!best || d < best.d) { runnerUp = best; best = { r, d }; }
      else if (!runnerUp || d < runnerUp.d) runnerUp = { r, d };
    }
    // Two rows of the same tool within 100ms of each other cannot be told apart by time, and the
    // rows carry no tool_use_id to break the tie - so neither is joined.
    const ambiguous = best && runnerUp && Math.abs(runnerUp.d - best.d) <= 100;
    if (best && !ambiguous) { best.r.used = true; matchedCalls += 1; joinedByTime.add(c); } else timeLeft.push({ c, ambiguous: !!ambiguous });
  }
  // Pass 3 - an older row (no id) the time budget missed: the same tool naming the same detail (the Bash description, the
  // file's basename, the skill), written between the call and its result - PreToolUse fires in that span, however late a
  // batched call runs. Calls take rows in order, so two Edits of one file pair first with first (d37841e9: 'Check for
  // legacy capabilities rule files' 869ms late read as an UNJOINED call plus an orphan row naming that same text).
  let matchedByDetail = 0;
  // A call whose own instrumentation hook the harness cancelled has no row because the hook never wrote one - name that
  // cause, which the transcript records, instead of leaving only the 'rejected before PreToolUse' guess.
  const cancels: Dict<{ hook: string; ms: number | null; timedOut: boolean }[]> = {};
  for (const src of [main, ...agents.map((a) => a.stats)]) Object.assign(cancels, src.hookCancelsByCall || {});
  const causeOf = (c: CallRef): string | null => {
    const x = c.id && (cancels[c.id] || []).find((k) => k.hook === 'instrument-tool-usage.js');
    return x ? `its instrumentation hook was cancelled${x.timedOut ? ' at its timeout' : ''}${x.ms ? ` after ${(x.ms / 1000).toFixed(1)}s` : ''} - no row was written` : null;
  };
  const spanOf = (c: CallRef): [number, number] => [ms(c.ts) - HOOK_LATENCY_MS, (c.resultTs ? ms(c.resultTs) : ms(c.ts) + 60000) + HOOK_LATENCY_MS];
  const inSpan = (x: JoinRow, [lo, hi]: [number, number]): boolean => x.ms >= lo && x.ms <= hi;
  for (const { c, ambiguous } of timeLeft) {
    // two rows equally close by time stay a tie: a detail pass would only pick one of the same two
    if (ambiguous) { unmatchedCalls.push({ ts: c.ts, tool: c.tool, ambiguous, cause: causeOf(c) }); ambiguousCalls += 1; continue; }
    const span = spanOf(c);
    const cands = rowsIdx.filter((x) => !x.used && !x.id && x.tool === c.tool && (x.detail || null) === (c.detail || null) && inSpan(x, span)).sort((a, b) => a.ms - b.ms);
    // A tool that names no detail (SendMessage, TodoWrite) joins only when its run holds one such row and no other
    // leftover call of that tool reaches it.
    const lone = !c.detail && cands.length === 1 && !timeLeft.some((o) => o.c !== c && o.c.tool === c.tool && cands[0] !== undefined && inSpan(cands[0], spanOf(o.c)));
    const r = c.detail ? cands[0] : lone ? cands[0] : null;
    if (r) { r.used = true; matchedByDetail += 1; joinedByTime.add(c); continue; }
    unmatchedCalls.push({ ts: c.ts, tool: c.tool, ambiguous, cause: causeOf(c) });
    if (ambiguous) ambiguousCalls += 1;
  }
  const unmatchedRows = rowsIdx.filter((r) => !r.used).map((r) => ({ ts: r.ts, tool: r.tool }));
  // A call a pass JOINED is covered whatever its stamp: Windows PreToolUse lag ran 788-5,616ms on 6 of 13 calls of one
  // session, so a joined call stamped before the ledger's first row read 'outside the ledger window' and printed the
  // false 'wired mid-session' cause (audit 2026-10-11, session 5b9ce9c5). Only an UNJOINED call is judged by its stamp.
  const joined = (c: CallRef): boolean => joinedById.has(c) || joinedByTime.has(c);
  const inTsWindow = (c: CallRef): boolean => ms(c.ts) >= firstMs - HOOK_LATENCY_MS && ms(c.ts) <= lastMs + HOOK_LATENCY_MS;
  const inWin = allCalls.filter((c) => joined(c) || inTsWindow(c)).length;
  const lagJoined = allCalls.filter((c) => joined(c) && !inTsWindow(c)).length;
  // `lastTs + HOOK_LATENCY_MS` on a string CONCATENATES ('...Z' + 250 = '...Z250'), so this was
  // always false too and the quiet-tail line printed unconditionally.
  const tailCalls = allCalls.filter((c) => !joined(c) && ms(c.ts) > lastMs + HOOK_LATENCY_MS).length;
  // CALL coverage leads, wall clock follows: a session whose last hour is one idle await_summary
  // reads as 38% time-covered and 100% call-covered, and the second number is the true one.
  const callPct = allTs.length ? Math.round((100 * inWin) / allTs.length) : 100;
  return { trTools, coverage: {
    inWin, callPct, pct, calls: allTs.length, outside: allTs.length - inWin, tailCalls, lagJoined, unmatched: Math.max(0, inWin - hookLog.rows),
    latencyMs: HOOK_LATENCY_MS, matchedCalls: matchedCalls + matchedById + matchedByDetail, matchedById, matchedByTime: matchedCalls, matchedByDetail, ambiguousCalls,
    unmatchedCallCount: unmatchedCalls.length, unmatchedCalls: unmatchedCalls.slice(0, 8),
    unmatchedRowCount: unmatchedRows.length, unmatchedRows: unmatchedRows.slice(0, 8),
  } };
}

// The window tier comes from a model id, and the two records that carry one can disagree. The
// session's OWN reminder is the id it was started on; cost-state keys off the billing rows. Say
// which one answered, and say it once - both renderers call this.
export function windowSource(main: Stats): string | null {
  const rem = main.modelIdReminder || null;
  const cs = (main.modelIdsFull || []).join(', ') || null;
  if (!rem && !cs) return null;
  // The reminder is written once, at the start: a `/model` switch after it leaves the reminder naming the model the
  // session no longer runs on, and the line named the wrong model over 34 of 34 messages billed to the other one (audit
  // 2026-10-20 C41, 40c4e87c). The assistant rows' majority wins when it disagrees with the reminder's base id; the
  // window suffix is taken from cost-state's id of that model when it carries one.
  const base = (id: unknown): string => String(id).replace(/\[[^\]]*\]$/, '');
  const ran = Object.entries(main.byModel || {}).filter(([m, t]) => m && !m.startsWith('<') && t && t.msgs).sort((a, b) => b[1].msgs - a[1].msgs);
  const topRow = ran[0];
  if (rem && topRow && base(rem) !== topRow[0]) {
    const [top, t] = topRow;
    const total = ran.reduce((n, [, x]) => n + x.msgs, 0);
    const full = (main.modelIdsFull || []).find((id) => base(id) === top) || top;
    return `${full} (the assistant messages' majority, ${t.msgs} of ${total} msgs) - the session's own model reminder says ${rem}: the model was switched mid-session, the messages win`;
  }
  if (!rem) return `${cs} (from cost-state; the session's own model reminder is absent)`;
  if (!cs) return `${rem} (the session's own model reminder)`;
  const agree = main.modelIdsFull.includes(rem);
  return agree
    ? `${rem} (the session's own model reminder; cost-state agrees)`
    : `${rem} (the session's own model reminder) - cost-state says ${cs}: the reminder wins, it is what the session ran on`;
}

// The user stopping a turn is neither an error nor a hook block, and a session whose LAST row is
// the interrupt marker did not close, it was abandoned - both invisible before.
export function interruptLine(main: Stats): string | null {
  if (!main.userInterrupts) return null;
  const ended = main.lastInterruptTs && main.lastTs && main.lastInterruptTs >= main.lastTs;
  return `user interrupts ${main.userInterrupts}${ended ? ' - the session ENDS on one: it was abandoned by hand, not closed' : ''}`;
}

// ---------- the efficiency scorecard ----------
// One row per practice, each a measured number with its denominator and what the number tests.
// The report JUDGES the rows; the analyzer never scores a session - a rate is read against the
// practice, the turn is opened before a row becomes a finding.
type Aggregates = ReturnType<typeof computeAggregates>;
interface ScoreRow { practice: string; measured: string; tests: string }
function efficiencyRows(main: Stats, agg: Aggregates, blockLedger: BlockLedger | null | undefined): ScoreRow[] {
  const e: Efficiency = main.efficiency;
  const rows: ScoreRow[] = [];
  const tsList = (arr: (string | null)[], n = 6): string => arr.slice(0, n).map((t) => (t ? String(t).slice(11, 19) : '?')).join(', ') + (arr.length > n ? ` … +${arr.length - n}` : '');
  {
    const c = agg.cost || {};
    const pt = priceTable();
    if (c.error || pt.error !== undefined) {
      rows.push({ practice: 'cost at list price', measured: `price table unreadable (${c.error || pt.error}) - no cost computed`, tests: 'meta/model-prices.json, or the file --prices names' });
    } else {
      const seats = Object.entries(c.byType || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, usd]) => `${t} ${fmtUsd(usd)}`).join(', ');
      // The table holds every row the page prices, so a model with no row is one the page did not list when it was
      // fetched - said with the date, never guessed at a sibling's price (2.1.6 K3).
      const unpriced = Object.entries(c.unpriced || {}).map(([m, n]) => `${m} x${n} msg${n === 1 ? '' : 's'} - not on the pricing page (fetched ${pt.table.fetched})`).join(', ');
      const parts = [`~${fmtUsd(c.usd)} - main ${fmtUsd(c.main)}${c.seats ? `, subagents ${fmtUsd(c.subagents)} over ${c.seats} seat(s) (${seats})` : ''}`];
      if (main.totalCostUSD != null) parts.push(`cost-state billed ${fmtUsd(Number(main.totalCostUSD))}`);
      if (unpriced) parts.push(`unpriced: ${unpriced}`);
      if (c.noSplitMsgs) parts.push(`${c.noSplitMsgs} msg(s) with no cache-write split, billed at the 5-minute rate`);
      if (c.fastMsgs) parts.push(`${c.fastMsgs} fast-mode msg(s)`);
      if (c.prefixUsd) parts.push(`fork prefix ${fmtUsd(c.prefixUsd)} left to the parent session's bill`);
      rows.push({ practice: 'cost at list price', measured: parts.join('; '), tests: `list price from ${pt.table.source}, fetched ${pt.table.fetched} - what the work costs at the API's list price, not what a subscription charges; a gap to cost-state's billed figure is the harness's untranscribed side calls; refresh the table from its page, never from memory` });
    }
  }
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    rows.push({ practice: 'standing floor', measured: `~${fmt(main.floorCtx)} tok/msg${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}${own ? `, of which the first prompt ~${fmt(own)} (install ~${fmt(main.floorCtx - own)})` : ''}`, tests: 'the always-on set is the one lever on this number - lint check 33 caps it, /alfred-code:status reports it per install' });
  }
  if (main.imageResults) {
    const carry = main.imageCarryTok || 0;
    rows.push({ practice: 'image carry', measured: `${main.imageResults} image(s) in the main session: ~${fmt(main.imageTok || 0)} tok on arrival (${main.imagesMeasured || 0} measured), ~${fmt(carry)} tok carried as cache-read by the later messages${carry && main.total.cacheRead ? `, ${sharePct(carry, main.total.cacheRead)} of cache-read` : ''}`, tests: 'an image is paid on arrival and again on every later message until a compaction or /clear - a smaller or cropped capture, or reading the UI as text, cuts the carry, not just the arrival' });
  }
  rows.push({
    practice: 'cache continuity',
    measured: `${e.cacheMisses || 0} miss(es), ~${fmt(e.cacheMissTokens || 0)} tok re-cached; ${e.expectedRebuilds || 0} expected rebuild(s) after compaction, ~${fmt(e.expectedRebuildTokens || 0)} tok${(e.cacheMissAt || []).length ? ` - misses at: ${tsList(e.cacheMissAt.map((x) => x.ts))}` : ''}`,
    tests: "Claude Code's own miss rule (over 5% and at least 2,000 tok re-processed); a miss outside a compaction is a cache break - open the turn before it: a system-prompt change, a tool-set change, an idle past the TTL",
  });
  {
    const cr = e.compactionRereads || [];
    const files = cr.reduce((n: number, c) => n + c.files, 0), chars = cr.reduce((n: number, c) => n + c.chars, 0);
    rows.push({ practice: 'compaction re-reads', measured: cr.length ? `${cr.length} compaction(s): ${files} file(s) read before one and again after it, ~${fmt(approxTok(chars))} tok` : 'no compaction', tests: 'what a compaction instruction should keep (the modified files, the plan, the commands) - a re-read after the summary is the summary having dropped it' });
  }
  {
    const b = e.buildDirReads || { calls: 0, chars: 0, paths: {} };
    const top = Object.entries(b.paths).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([p, c]) => `${p.split(/[/\\]/).slice(-2).join('/')} ~${fmt(approxTok(c))}`).join(', ');
    rows.push({ practice: 'build-dir reads', measured: `${b.calls} call(s), ~${fmt(approxTok(b.chars))} tok${top ? ` - top: ${top}` : ''}`, tests: 'node_modules / bin / obj / dist / coverage / lockfiles / logs on either route - the read guard has no class for these; the rate decides whether it gets one' });
  }
  {
    const c = e.checks;
    const t = c.test;
    const bashChars = ['Bash', 'PowerShell', 'Monitor'].reduce((n, k) => n + ((agg.tools[k] && agg.tools[k].resultChars) || 0), 0);
    const checkChars = (['test', 'build', 'lint', 'ci'] as const).reduce((n: number, k) => n + (c[k].chars || 0), 0);
    const share = bashChars ? Math.round((100 * checkChars) / bashChars) : null;
    rows.push({ practice: 'test and build runs', measured: `test ${t.calls} (${t.scoped} scoped, ${t.whole} whole-suite) ~${fmt(approxTok(t.chars))} tok; build ${c.build.calls || 0} ~${fmt(approxTok(c.build.chars || 0))}; lint ${c.lint.calls || 0} ~${fmt(approxTok(c.lint.chars || 0))}; ci ${c.ci.calls || 0}${e.checkLogReads ? `; ${e.checkLogReads} read(s) of a log a check wrote` : ''}${share != null ? ` - ${share}% of shell result volume` : ''}`, tests: 'iterate on ONE test or project, run the whole suite once at the gate; the result chars are what lands in context - a green run needs its summary line, a red run earns its trace' });
  }
  {
    const n = main.gitCommits || 0, k = e.commitsChecked || 0;
    rows.push({ practice: 'checked commits', measured: n ? `${k} of ${n} commit(s) had a test, build, lint or ci-status call in the ${CHECK_WINDOW} tool calls before${(e.commitsUnchecked || []).length ? ` - unchecked at: ${tsList(e.commitsUnchecked)}` : ''}` : 'no commit', tests: 'a check the session can run, before the work is called done - ran, not necessarily green; open the run' });
  }
  rows.push({ practice: 'green claims', measured: `${(e.unverifiedGreenClaims || []).length} of ${e.greenClaims || 0} claim(s) that a check passed landed in a turn that ran no check${e.greenClaimsInAsks ? ` (${e.greenClaimsInAsks} of the claims in an ask's question)` : ''}${(e.unverifiedGreenClaims || []).length ? ` - at: ${tsList(e.unverifiedGreenClaims)}` : ''}`, tests: "evidence, not assertion - open each turn: a check run in an EARLIER turn, or in a dispatched seat's own transcript, is evidence the regex cannot see" });
  rows.push({ practice: 'correction streaks', measured: `${(e.correctionStreaks || []).length} streak(s) (${STREAK_TURNS} short user turns in a row, each after a ${fmt(STREAK_LONG)}+ char answer, as communication-reminder counts them)${(e.correctionStreaks || []).length ? ` at: ${tsList(e.correctionStreaks)}` : ''}; ${e.correctionTurns || 0} of ${e.longAnswered || 0} answer(s) over ${fmt(STREAK_LONG)} chars drew a short (under ${STREAK_SHORT} char) user turn`, tests: 'after two corrections the context holds the failed drafts: the format ask, or /clear with a prompt that carries what was learned; the second number is what the strict walk did not chain' });
  {
    const total = (e.correctionsSaved || 0) + (e.correctionsUnsaved || []).length;
    const unsaved = (e.correctionsUnsaved || []).length;
    rows.push({ practice: 'corrections saved to memory', measured: `${e.correctionsSaved || 0} of ${total} correction(s) saved within ${SAVE_WINDOW} replies; ${unsaved} unsaved${total ? ` (${Math.round((100 * unsaved) / total)}%)` : ''}${unsaved ? ` at: ${tsList(e.correctionsUnsaved)}` : ''}`, tests: 'a correction the user had to make (a short turn carrying a correction marker, as communication-reminder reads it) is a preference or a lesson; one never stored is made again next session' });
  }
  rows.push({ practice: 'long answers', measured: `${e.overBudget || 0} of ${e.finalAnswers || 0} final answer(s) over the ${ANSWER_BUDGET}-char answer budget, ${e.longAnswers || 0} over ${fmt(LONG_ANSWER)} chars of prose (code, tables and command output exempt)`, tests: "the answer budget (alfred-interaction, a HARD rule no hook enforces) - the user's own ask may have lifted it, check the prompt before scoring" });
  {
    const n = agg.navigation || { reads: 0, located: 0, grepLocated: 0, symbolCalls: 0 };
    // The ledger names the guard for every denial; the transcript's bracket misses the JSON
    // permission route, so it is the fallback and says so.
    const denials = blockLedger && blockLedger.given
      ? `${(blockLedger.byHook[WHOLE_FILE_HOOK] || { blocks: 0 }).blocks} whole-file denial(s) (hook-block ledger)`
      : `${agg.wholeFileBracket || 0} whole-file denial(s) (transcript bracket - ${blockLedger && blockLedger.missing ? `${blockLedger.missing}` : 'pass --hook-blocks for the ledger'})`;
    rows.push({ practice: 'navigation', measured: `${n.located} of ${n.reads} source-file read(s) had a locate step in the ${NAV_WINDOW} calls before${n.reads ? ` (${Math.round((100 * n.located) / n.reads)}%)` : ''}; symbol tools ${n.symbolCalls} call(s) against ${n.grepLocated} grep-then-read sequence(s); ${denials}`, tests: 'alfred-navigation, main and seats: locate through the navigation tools (the LSP first, then a scoped grep), then read the range - a read with no locate step before it reads to FIND something, a grep-then-read answers a symbol question by name-match, and every whole-file denial is a round trip lost' });
  }
  {
    const servers = Object.entries(agg.mcpServers || {});
    const calls = servers.reduce((n, [, m]) => n + m.calls, 0);
    const errs = servers.reduce((n, [, m]) => n + m.errors, 0);
    const rejected = servers.reduce((n, [, m]) => n + (m.rejected || 0), 0);
    const per = servers.filter(([, m]) => m.errors).sort((a, b) => b[1].errors - a[1].errors).map(([s, m]) => `${s} ${m.errors}/${m.calls}`).join(', ');
    rows.push({ practice: 'MCP failures', measured: calls ? `${errs} of ${calls} MCP call(s) returned an error${per ? `: ${per}` : ''}${rejected ? `; ${rejected} more rejected before the server ran (a guard or the harness)` : ''}` : 'no MCP call', tests: "main and seats: a server that errors on a material share of its calls is down or misconfigured, not misused - that count, never one error, is what opens a server health check; a guard denial, a harness rejection and a declined ask are not the server's" });
  }
  {
    const d = agg.dispatchOverhead || { seats: 0 };
    rows.push({ practice: 'dispatch overhead', measured: d.seats ? `${d.heavy} of ${d.seats} seat(s) spent over 60% of their input re-sending their own first-message context; ~${fmt(d.preloadTokens)} of ~${fmt(d.seatInputTokens)} seat input tok is that context${d.heavySeats.length ? ` - ${d.heavySeats.slice(0, 4).map((h) => `${h.type} (${h.msgs} msg, ${h.share}%)`).join(', ')}` : ''}` : 'no dispatch', tests: 'a dispatch pays its preload before any work - a brief that returns less than that preload is a trade lost; a one-message seat is 100% by construction' });
  }
  return rows;
}

// One SUBTOTAL or TOTAL row of the rollup: the cells the session row fills that add up, the rest blank.
function sumRow(label: string, tally: Tally, usd: number | null | undefined, corr: { total: number; saved: number }): string {
  return `  ${pad(label, 38)} ${pad('', 12)} ${rpad(fmt(tally.output), 8)} ${rpad(fmt(tally.cacheRead), 11)} ${rpad(tally.msgs, 6)} ${rpad('', 8)} `
    + `${rpad('', 6)} ${rpad('', 9)} ${rpad(priceTable().error ? '-' : fmtUsd(usd), 9)} ${rpad('', 8)} `
    + `${rpad(corr.total ? `${corr.saved}/${corr.total}` : '-', 10)}`;
}

// The complement of every consumption table above it: one row per INSTALLED artifact, and the
// unused names collapsed to one line per layer so a 79-skill install stays readable.
function printInventoryBlock(invUse: InventoryUse | null | undefined, rel?: string): void {
  if (!invUse) return;
  const many = invUse.source.sessions > 1;
  const tag = rel === undefined ? '' : ` [${rel}]`;
  if (!invUse.source.sessions) console.log(`\nINVENTORY vs USE${tag} (what the install HAS - no session of this project in the run, so nothing was touched)`);
  else console.log(`\nINVENTORY vs USE${tag} (what the install HAS against what ${many ? `these ${invUse.source.sessions} sessions` : 'this session'}`
    + ' touched - a name listed and unused was installed and never reached)');
  console.log(`  source: skills/agents/rules from ${invUse.source.skills_agents_rules}; plugins from ${invUse.source.plugins}; MCP from ${invUse.source.mcps}`);
  for (const L of inventoryLayers(invUse)) {
    if (!L.rows) continue;
    console.log(`  ${L.label.toUpperCase()} - used ${L.usedInstalled} of ${L.total} installed${L.observedOnly ? `, +${L.observedOnly} used but in no inventory the run could read` : ''}`);
    if (L.used.length) console.log(`    ${pad('name', 38)} ${pad('source', 10)} ${pad('installed', 9)} ${pad('used', 9)} ${pad('how', 42)} first use`);
    for (const r of L.used) console.log(`    ${pad(r.name, 38)} ${pad(r.source, 10)} ${pad(installedCell(r), 9)} ${pad(usedCell(r), 9)} ${pad(r.how.join(', '), 42)} ${r.firstUse || ''}`);
    if (L.notObservable.length) console.log(`    always-on - in every prompt, use not observable (${L.notObservable.length}): ${L.notObservable.join(', ')}`);
    if (L.unused.length) console.log(`    ${many ? 'never used' : 'unused'} (${L.unused.length}): ${L.unused.join(', ')}`);
  }
  console.log('  a plugin counts as installed only in the sessions a registry record reaches (its scope, project, install date and enable) or that loaded or used it; a hook scores from the rows naming its command, so one that only adds context is not observable; and a catalog-sourced row proves the stack ships the artifact, never that this project installed it');
}

type ReportSources = { evidence?: Evidence | null } & ({ ledgers: Dict<LedgerRef | null>; dir: string } | { ledgers?: undefined; dir?: string });
function printReport(main: Stats, agents: AgentStats[], hookLog: HookLog | null | undefined, window: TimeWindow | null | undefined, blockLedger: BlockLedger | null | undefined, invUse: InventoryUse | null | undefined, sources: ReportSources = {}): void {
  const span = main.firstTs && main.lastTs ? new Date(main.lastTs).getTime() - new Date(main.firstTs).getTime() : null;
  console.log(`Session ${path.basename(main.file, '.jsonl')}  ${main.firstTs || '?'} → ${main.lastTs || '?'} (${dur(span)})${main.ccVersion ? `  Claude Code ${main.ccVersion}` : ''}`);
  if (main.idleTail) console.log(`  ${idleTailLine(main).replace(/`/g, '')}`);
  if (main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs) {
    console.log(`  active window since last /clear: ${main.clearTs} → ${main.lastTs} (${dur(new Date(main.lastTs ?? 0).getTime() - new Date(main.clearTs).getTime())}) - use this, not the raw span, for duration claims`);
  }
  if (window) console.log(`windowed: ${window.fromStr || 'start'} → ${window.toStr || 'end'} (subagents dispatched outside the window are excluded)`);
  console.log(`user prompts ${main.userPrompts}${main.queuedPrompts ? ` (${main.queuedPrompts} queued while the model worked)` : ''} · API messages ${main.total.msgs} · compactions ${main.compactions} · API errors ${main.apiErrors} · git commits ${main.gitCommits || 0}${main.prMerges ? ` (+${main.prMerges} pr-merge)` : ''}`);
  // The PEAK is what every threshold in the stack keys off; the average understated it by 17-43%.
  if (main.peakCtx) console.log(`peak ctx ${fmt(main.peakCtx)} per message${main.peakCtxAt ? ` (at ${main.peakCtxAt})` : ''} - the number every fresh-session threshold is measured against, not the average below`);
  if (main.thinkingTokens) console.log(`thinking ${fmt(main.thinkingTokens)} tok (cost-state.modelUsage) - billed, and attributable to no single message: spike residuals close against this, not against tool output`);
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    console.log(`standing inventory ~${fmt(main.floorCtx)} tok/msg (system prompt + tool schemas + CLAUDE.md + always-on rules) - paid on EVERY message${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}, and re-paid in full after every compaction`);
    if (own) console.log(`  of which ~${fmt(own)} is the session's own first prompt (typed text + slash expansion, chars/4) - the install's floor is ~${fmt(main.floorCtx - own)}`);
    const ins = instructionsBreakdown(main);
    if (ins) {
      console.log(`  instructions at session start: ${ins.files} file(s), ${ins.chars} chars (~${fmt(approxTok(ins.chars))} tok) - ${ins.rows.slice(0, 8).map((r) => `${r.file} ${r.chars}`).join(', ')}${ins.rows.length > 8 ? `, +${ins.rows.length - 8} more` : ''}`);
      if (ins.twice.length) console.log(`  LOADED TWICE under a renamed rule's old and new name: ${ins.twice.map((t) => `${t.old} + ${t.now}`).join(', ')} - ~${fmt(approxTok(ins.twiceChars))} tok of the floor is the stale copies`);
    }
  }
  {
    const src = windowSource(main);
    if (src) console.log(`model (with window suffix) ${src} - the assistant messages strip the suffix, and it is what picks the context tier`);
    const il = interruptLine(main);
    if (il) console.log(il);
  }
  if (main.totalCostUSD != null) console.log(`billed $${Number(main.totalCostUSD).toFixed(2)} (cost-state)`);
  if (main.untranscribed) console.log('untranscribed calls: cost-state cache-read ' + fmt(main.costState?.cacheRead) + ' vs transcript ' + fmt(main.total.cacheRead) + (main.untranscribed.seatsCacheRead ? ' + seats ' + fmt(main.untranscribed.seatsCacheRead) : '') + ' - gap ' + fmt(main.untranscribed.cacheRead) + (main.untranscribed.contexts != null ? ' (~' + main.untranscribed.contexts + 'x the peak context)' : '') + ': the harness' + String.fromCharCode(39) + 's post-turn recap or compaction call(s) are billed and written to no transcript row - the bundle reconciles to its bill only with this line');
  if (main.forkPrefix && main.forkPrefix.msgs) console.log('fork prefix: ' + main.forkPrefix.msgs + ' msgs / ' + fmt(main.forkPrefix.cacheRead) + ' cache-read / ' + main.forkPrefix.toolCalls + ' tool calls carry another session' + String.fromCharCode(39) + 's id (' + main.forkPrefix.sessionIds.join(', ') + ') - a copied prefix of that transcript, counted there; this file' + String.fromCharCode(39) + 's own tail is ' + (main.total.msgs - main.forkPrefix.msgs) + ' msgs / ' + fmt(main.total.cacheRead - main.forkPrefix.cacheRead) + ' cache-read, and the ledger cross-check is judged over that tail only');
  if (main.stopHookBlocks) console.log(`Stop-hook denials ${main.stopHookBlocks} - these arrive as meta user TEXT, not tool results, so they are absent from the hook-blk column below`);
  if (main.harnessDenials) console.log(`Harness denials ${main.harnessDenials} - read as a block (auto-mode classifier, a foreground sleep, a tool-schema failure) but no stack hook ran: excluded from hook-blk, never charge a guard for them`);
  {
    const byHook = Object.entries(main.denialsByHook || {}).sort((a, b) => b[1] - a[1]);
    if (byHook.length) console.log(`denials by hook: ${byHook.map(([h, n]) => `${h}×${n}`).join(', ')} - the bracket is attribution only; '(unattributed)' is the JSON permission route, not a missing block`);
    const dj = joinUnattributedDenials(main, blockLedger);
    if (dj.matched) console.log(`  joined by ledger timestamp (within ${Math.round(dj.worstMs)}ms): ${Object.entries(dj.joined).map(([h, n]) => `${h}×${n}`).join(', ')}${dj.matched < dj.total ? ` - ${dj.total - dj.matched} still unattributed` : ''}`);
  }
  for (const c of main.compactionEvents || []) {
    console.log(`  compaction ${c.ts || '?'}: ${c.pre != null ? fmt(c.pre) : '?'} -> ${c.post != null ? fmt(c.post) : '?'} tok, dropped ${c.dropped != null ? fmt(c.dropped) : '?'}${c.durationMs ? `, ${dur(c.durationMs)}` : ''}${c.trigger ? ` (${c.trigger}${c.idle ? ', idle' : ''})` : ''}`);
  }
  {
    const evs = (main.apiErrorEvents || []).filter((e) => e.ctx != null);
    if (evs.length) console.log(`  API errors fired at ctx ${evs.slice(0, 5).map((e) => `~${fmt(e.ctx)}`).join(', ')}${evs.length > 5 ? ` … +${evs.length - 5} more` : ''} - a cluster at high ctx is context pressure, not provider flakiness`);
  }
  if (main.unheldStopCandidates && main.unheldStopCandidates.length) {
    const cands = main.unheldStopCandidates;
    console.log(`  ${cands.length} unheld-stop candidate${cands.length === 1 ? '' : 's'} (free-text user turn right after a no-tool end_turn - check each against the active skill's stop contract): ${cands.slice(0, 10).map((c) => `${c.stopTs}→${c.userTs || '?'}`).join(', ')}${cands.length > 10 ? ` … +${cands.length - 10} more` : ''}`);
  }
  if (sources.ledgers) console.log(`ledgers read: ${ledgersText(sources.ledgers, sources.dir)}`);
  console.log('\nEVIDENCE COVERAGE');
  for (const l of evidenceLines(sources.evidence)) console.log(`  ${l}`);
  const agg = computeAggregates(main, agents);

  console.log('\nTOKENS (deduped per API message; ctx/msg = avg context re-sent per call)');
  console.log(`  ${pad('scope / model', 22)} ${rpad('input', 8)} ${rpad('cache-write', 11)} ${rpad('cache-read', 11)} ${rpad('output', 8)} ${rpad('msgs', 6)} ${rpad('ctx/msg', 8)}`);
  console.log(tallyRow('main session', main.total));
  for (const [m, t] of Object.entries(main.byModel)) console.log(tallyRow('  ' + m, t));
  if (ctxOf(main.total) > CTX_WARN) {
    console.log(`  ! avg context/msg ${fmt(ctxOf(main.total))} - the cost driver is carried-forward conversation, not tool output:`);
    console.log(`    run pipeline steps in fresh sessions that resume from the plan file instead of one long chat.`);
  }
  if (agents.length) {
    console.log(tallyRow(`subagents (${agents.length})`, agg.agentTotal));
    console.log(tallyRow('TOTAL', agg.grand));
  }

  if (agents.length) {
    console.log('\nSUBAGENTS (exact per-dispatch cost, grouped by agent type)');
    console.log(`  ${pad('agent type', 28)} ${rpad('n', 3)} ${rpad('output', 8)} ${rpad('cache-read', 11)} ${rpad('msgs', 5)} ${rpad('cost', 8)} ${rpad('wall', 7)}  top tools`);
    for (const [type, g] of Object.entries(agg.byType).sort((a, b) => b[1].tally.output - a[1].tally.output)) {
      const top = Object.entries(g.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      // seat-time is printed for EVERY multi-dispatch group: when seats overlap it shows the
      // parallelism win, when they don't it stops the outer span being read as per-seat cost
      // (measured: a 1h17m span over ~22m of actual seat activity framed as 'most expensive pair').
      const waves = g.n > 1 && g.span > g.wall * 1.5 ? `, dispatched in waves over ${dur(g.span)}` : '';
      console.log(`  ${pad(type, 28)} ${rpad(g.n, 3)} ${rpad(fmt(g.tally.output), 8)} ${rpad(fmt(g.tally.cacheRead), 11)} ${rpad(g.tally.msgs, 5)} ${rpad(agg.cost.error ? '-' : fmtUsd(g.cost), 8)} ${rpad(dur(g.wall), 7)}  ${top}${g.n > 1 ? ` (seat-time ${dur(g.seatMs)}${waves})` : ''}`);
      if (g.descs.length) console.log(`  ${pad('', 28)} e.g. ${g.descs.map((d) => JSON.stringify(d.slice(0, 40))).join(', ')}`);
    }
  }

  if (agg.skillRows.length) {
    // Main and subagent attribution are printed SPLIT, never summed: a dispatched seat
    // inherits whatever skill stamp was last active in the main session, so a seat type
    // foreign to the skill (a verifier charged to an installer command) means the stamp
    // bled from an adjacent run - measured in a real session, where 223 verifier msgs
    // landed on a plugin-update command that dispatches nothing.
    console.log('\nSKILLS (cmd = slash invocations; calls = Skill tool invocations; attributed = API msgs stamped while the skill was active - the real cost signal)');
    console.log('  (sub rows list the seat types carrying the stamp - a seat type foreign to the skill = stamp bleed from an adjacent run, do not charge it)');
    console.log(`  ${pad('skill', 44)} ${rpad('cmd', 4)} ${rpad('calls', 5)} ${rpad('result', 9)} ${rpad('attr msgs', 9)} ${rpad('attr out', 9)} ${rpad('attr cache-rd', 13)}`);
    for (const r of agg.skillRows) {
      const carried = r.mAttr.carriedMsgs ? ` (${r.mAttr.carriedMsgs} carried${(r.mAttr.maxCarryRun ?? 0) >= 30 ? ', carry likely stale - a frozen stamp absorbing later phases' : ''})` : '';
      const comp = r.mAttr.companionMsgs ? ` (+${r.mAttr.companionMsgs} via companion loads, ~${fmt(r.mAttr.companionOut || 0)} of the out)` : '';
      const folded = r.folded && !r.mAttr.msgs;
      const msgCell = folded ? `folded -> ${r.folded}` : r.mAttr.msgs + carried + comp;
      console.log(`  ${pad(r.skill, 44)} ${rpad(r.cmd || '', 4)} ${rpad(r.inv.calls, 5)} ${rpad('~' + fmt(approxTok(r.inv.injectedChars)), 9)} ${rpad(msgCell, 9)} ${rpad(folded ? '-' : fmt(r.mAttr.output), 9)} ${rpad(folded ? '-' : fmt(r.mAttr.cacheRead), 13)}`);
      if (r.sub.msgs) {
        const seats = Object.entries(r.sub.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
        console.log(`  ${pad(`    sub: ${seats}`, 44)} ${rpad('', 4)} ${rpad('', 5)} ${rpad('', 9)} ${rpad(r.sub.msgs, 9)} ${rpad(fmt(r.sub.output), 9)} ${rpad(fmt(r.sub.cacheRead), 13)}`);
      }
    }
    if (agg.unattributed.n || agg.unattributed.selfInvoked) {
      const types = Object.entries(agg.unattributed.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
      const guesses = Object.entries(agg.unattributed.guesses).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ');
      const self = agg.unattributed.selfInvoked ? ` (+${agg.unattributed.selfInvoked} more stamped only by their own Skill calls)` : '';
      if (agg.unattributed.n) console.log(`  (${agg.unattributed.n} dispatched seat${agg.unattributed.n === 1 ? '' : 's'} carry no skill stamp and are uncosted above: ${types}${guesses ? `; dispatch-window suggests ${guesses} - inferred, cite as such, never charge` : ''} - attribution coverage, not fewer dispatches)${self}`);
      else console.log(`  ${self.trim()}`);
    }
  }

  if (Object.keys(agg.docRows).length || agg.inject || agg.attach) {
    console.log('\nGENERATED DOCS (capture-doc consumption; reads = orientation happening, writes = capture/loop maintenance)');
    console.log(`  ${pad('doc', 44)} ${rpad('main-reads', 10)} ${rpad('agent-reads', 11)} ${rpad('writes', 6)}`);
    for (const [rel, r] of Object.entries(agg.docRows).sort((a, b) => (b[1].main + b[1].agents) - (a[1].main + a[1].agents))) {
      const bash = (r.bashReads || r.bashWrites) ? `  (+${r.bashReads || 0}r/${r.bashWrites || 0}w via Bash${r.docsJs ? `, ${r.docsJs} by docs.js` : ''})` : '';
      console.log(`  ${pad(rel, 44)} ${rpad(r.main, 10)} ${rpad(r.agents, 11)} ${rpad(r.writes, 6)}${bash}`);
    }
    if (agg.attach) console.log(`  ${pad('(style rule attached on file touch)', 44)} ${rpad('-', 10)} ${rpad('-', 11)} ${rpad('-', 6)}  ×${agg.attach}`);
    if (agg.inject) console.log(`  ${pad('(style injected by legacy hook)', 44)} ${rpad('-', 10)} ${rpad('-', 11)} ${rpad('-', 6)}  ×${agg.inject}`);
  }

  if (Object.keys(agg.mcpServers).length) {
    console.log('\nMCP (main + subagents; results measured in chars, shown as ~tokens)');
    console.log(`  ${pad('server', 18)} ${rpad('calls', 5)} ${rpad('results', 9)} ${rpad('errors', 6)}  top tools`);
    for (const [server, m] of Object.entries(agg.mcpServers).sort((a, b) => b[1].calls - a[1].calls)) {
      const top = Object.entries(m.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      console.log(`  ${pad(server, 18)} ${rpad(m.calls, 5)} ${rpad('~' + fmt(approxTok(m.resultChars)), 9)} ${rpad(m.errors, 6)}  ${top}`);
    }
  }

  printInventoryBlock(invUse);

  console.log('\nTOOLS (main + subagents; result volume = what lands back in context; declines = the USER answering an ask, never a failure; hook-blk = PreToolUse denials - a denial may be a FALSE POSITIVE, so read the block before scoring it as the gate working; hook-rw = calls a PreToolUse hook rewrote before they ran)');
  console.log(`  ${pad('tool', 28)} ${rpad('calls', 5)} ${rpad('results', 9)} ${rpad('errors', 6)} ${rpad('declines', 9)} ${rpad('hook-blk', 8)} ${rpad('hook-rw', 7)}`);
  {
    // Top 15 by result volume, PLUS any dropped row carrying errors or hook blocks - a
    // 100%-error tool must never vanish on low volume (measured: 2/2-error browser_click did).
    const rows = Object.entries(agg.tools).sort((a, b) => b[1].resultChars - a[1].resultChars);
    const shown = rows.slice(0, 15).concat(rows.slice(15).filter(([, t]) => t.errors > 0 || t.hookBlocks > 0 || t.rewrites > 0));
    for (const [name, t] of shown) {
      console.log(`  ${pad(name, 28)} ${rpad(t.calls, 5)} ${rpad('~' + fmt(approxTok(t.resultChars)), 9)} ${rpad(t.errors, 6)} ${rpad(t.declines || '', 9)} ${rpad(t.hookBlocks || '', 8)} ${rpad(t.rewrites || '', 7)}`);
    }
    const rmv = Object.values(agg.tools).reduce((n, t) => n + (t.rmVerifyTails || 0), 0);
    if (rmv) console.log(`  ${rmv} shell call(s) ended on an ls/test verifying an rm - the non-zero exit there is the removal CONFIRMED, so they are not in the errors column`);
    const img = imageLine(main, agents);
    if (img) console.log(`  ${img}`);
    const rw = rewriteLine(main, agents, agg.tools);
    if (rw) console.log(`  ${rw}`);
  }
  {
    const errs = Object.entries(agg.tools).filter(([, t]) => (t.errorTs || []).length);
    if (errs.length) {
      console.log('\n  errors, by WHEN they landed (attribute them to the phase running at that time, never to the loudest one):');
      for (const [name, t] of errs) {
        const ts = t.errorTs.slice(0, 6).map((x) => String(x).slice(11, 19)).join(', ');
        const rw = (t.rewriteErrors || []).length;
        console.log(`  ${pad(name, 28)} ${rpad(t.errors, 5)} ${ts}${t.errorTs.length > 6 ? ` … +${t.errorTs.length - 6}` : ''}${rw ? ` - ${rw} on a call a hook rewrote` : ''}`);
      }
    }
  }
  {
    const hto = hookTimeoutRows(main, agents);
    if (hto.length) {
      console.log('\nHOOK TIMEOUTS (hook runs the harness CANCELLED - each one gave no verdict: a PreToolUse gate that times out does not gate, and the call runs on)');
      console.log(`  ${pad('hook', 32)} ${rpad('timed-out', 9)} ${rpad('cancelled', 9)} ${pad('longest run', 22)} event / tool`);
      for (const r of hto) console.log(`  ${pad(r.hook, 32)} ${rpad(r.timedOut, 9)} ${rpad(r.cancelled || '', 9)} ${pad(r.longest, 22)} ${r.where}`);
    }
  }
  if (main.topResults && main.topResults.length) {
    console.log('\n  biggest single results (the call is named, so nothing has to be mapped back by hand):');
    for (const r of main.topResults.slice(0, 8)) {
      console.log(`  ${pad(r.name + (r.label ? ` ${r.label}` : ''), 60)} ${rpad('~' + fmt(approxTok(r.chars)), 9)} ${r.error ? 'error' : ''}`);
    }
  }

  console.log('\nEFFICIENCY (the practice scorecard - measured numbers with their denominators; the rate is judged, never the presence)');
  for (const r of efficiencyRows(main, agg, blockLedger)) {
    console.log(`  ${pad(r.practice, 22)} ${r.measured}`);
    console.log(`  ${pad('', 22)} tests: ${r.tests}`);
  }

  if (blockLedger && blockLedger.rows) {
    console.log('\nHOOK BLOCKS (which guard fired; a block costs its denial text plus the retried turn)');
    console.log(`  ${pad('hook', 32)} ${rpad('blocks', 6)} ${rpad('event / tool', 22)} top reason`);
    for (const [h, e] of Object.entries(blockLedger.byHook).sort((a, b) => b[1].blocks - a[1].blocks)) {
      const reasons = [...e.reasons.entries()].sort((a, b) => b[1] - a[1]);
      const where = [...e.events].join(',') + (e.tools.size ? ' / ' + [...e.tools].join(',') : '');
      console.log(`  ${pad(h, 32)} ${rpad(e.blocks, 6)} ${rpad(where, 22)} ${(reasons[0] && reasons[0][0]) || ''}${reasons[0] && reasons[0][1] > 1 ? ` x${reasons[0][1]}` : ''}`);
      // Each further DISTINCT reason on its own line: they are different causes, and one line per
      // hook made a report assert a single shared cause across rows that named different files.
      for (const [r, n] of reasons.slice(1, 5)) console.log(`  ${pad('', 32)} ${rpad('', 6)} ${rpad('', 22)} ${r}${n > 1 ? ` x${n}` : ''}`);
      if (reasons.length > 5) console.log(`  ${pad('', 32)} ${rpad('', 6)} ${rpad('', 22)} … +${reasons.length - 5} more distinct reason(s)`);
    }
    console.log(`  ${blockLedger.rows} block(s) total${blockSplit(blockLedger)} - review each distinct reason on its own; two reasons naming two files are two causes.`);
    for (const r of runLines(blockLedger)) console.log(`  ${r.run}: ${r.text}`);
  }
  if (blockLedger && blockLedger.missing) console.log(`\nHOOK BLOCKS: ${blockLedger.missing} (looked for <sid>.jsonl and hook-blocks-<sid>.jsonl) - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript`);
  if (blockLedger && blockLedger.doneGate) console.log('\n' + doneGateLine(blockLedger.doneGate));
  if (blockLedger && blockLedger.rootCause) console.log((blockLedger.doneGate ? '' : '\n') + rootCauseLine(blockLedger.rootCause));
  if (blockLedger && blockLedger.correction) console.log((blockLedger.doneGate || blockLedger.rootCause ? '' : '\n') + correctionLine(blockLedger.correction));
  if (blockLedger && blockLedger.rationalization) console.log((blockLedger.doneGate || blockLedger.rootCause || blockLedger.correction ? '' : '\n') + rationalizationLine(blockLedger.rationalization));
  if (blockLedger && blockLedger.probes) console.log('\nPROBES ' + blockLedger.probes + ' row(s), log-only - denied nothing: ' + Object.entries(blockLedger.probeKinds ?? {}).map(([k, n]) => k + ' x' + n).join(', ') + ' (a probe row is a measurement of how often the gate WOULD fire; judge its rate before it becomes a denial)');

  if (main.spikes.length) {
    console.log('\nCONTEXT SPIKES (main session - biggest single-turn context jumps and what landed before them)');
    for (const sp of main.spikes) {
      console.log(`  +${rpad(fmt(sp.delta), 7)} → ${fmt(sp.ctx)} ctx  ${sp.ts || '?'}  after: ${sp.causes || '(prompt/attachment only)'}`);
    }
  }

  if (hookLog) {
    console.log(`\nHOOK LOG join (${hookLog.rows} rows - identity ledger only, tokens come from the transcript)`);
    for (const [tool, t] of Object.entries(hookLog.byTool).sort((a, b) => b[1].calls - a[1].calls).slice(0, 10)) {
      const top = Object.entries(t.details).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, n]) => `${d}×${n}`).join(', ');
      console.log(`  ${pad(tool, 28)} ${rpad(t.calls, 5)}  ${top}`);
    }
    const ledgerVer = ledgerVersionText(hookLog);
    if (ledgerVer) console.log(`  stack loaded: ${ledgerVer} (the hook's own read of the install it ran from)`);
    const j = hookJoinStats(main, agents, hookLog, agg.tools);
    if (j.coverage) {
      console.log(`  coverage: ledger window ${hookLog.firstTs} → ${hookLog.lastTs} spans ~${j.coverage.pct}% of the session`);
      console.log(`  cross-check: ${j.coverage.callPct}% of tool calls are inside the ledger window - ${j.coverage.inWin} of ${j.coverage.calls}${j.coverage.calls !== j.trTools ? ` (${j.trTools} in the file; the rest belong to the fork prefix)` : ''} - vs ${hookLog.rows} ledger rows`);
      if (j.coverage.outside > 0) console.log(`  ${j.coverage.outside} call${j.coverage.outside === 1 ? '' : 's'} outside the ledger window (${j.coverage.tailCalls} after its last row${j.coverage.tailCalls === 0 ? ' - a quiet tail, not lost coverage' : ''}) - two causes, both real: a ledger wired mid-session legitimately misses the head, and a call the HARNESS rejected before PreToolUse (a classifier denial, a schema failure) never reaches a hook at all and can have no row`);
      console.log(`  joined: ${j.coverage.matchedCalls} call(s) - ${j.coverage.matchedById} by tool_use_id, ${j.coverage.matchedByTime} by tool + timestamp within ${j.coverage.latencyMs}ms, ${j.coverage.matchedByDetail} by detail (same tool and detail, between the call and its result)${j.coverage.lagJoined ? `; ${j.coverage.lagJoined} of them stamped outside the ledger window by hook lag, counted covered` : ''}`);
      if (j.coverage.unmatchedCallCount) console.log('  ' + j.coverage.unmatchedCallCount + ' in-window call(s) UNJOINED - no row carrying its tool_use_id, none of the same tool within ' + j.coverage.latencyMs + 'ms, none naming its detail before its result' + (j.coverage.ambiguousCalls ? ` (${j.coverage.ambiguousCalls} of them ambiguous: two rows of that tool sit equally close)` : '') + ': ' + j.coverage.unmatchedCalls.map((c) => c.tool + '@' + c.ts + (c.ambiguous ? ' (ambiguous)' : '') + (c.cause ? ` (${c.cause})` : '')).join(', ') + ' - a call the harness rejected before PreToolUse leaves no row, so unjoined is reported rather than guessed');
      if (j.coverage.unmatchedRowCount) console.log('  ' + j.coverage.unmatchedRowCount + ' ledger row(s) with no transcript call: ' + j.coverage.unmatchedRows.map((c) => c.tool + '@' + c.ts).join(', ') + ' - an ask or a call the transcript never wrote');
      if (j.coverage.unmatched > 0) console.log(`  ${j.coverage.unmatched} in-window call${j.coverage.unmatched === 1 ? '' : 's'} with no ledger row - check each call's own tool_result for a Blocked:/error string (harness-level blocks and input-validation failures never reach PreToolUse) before calling it a gap`);
    } else {
      console.log(`  cross-check: transcript saw ${j.trTools} tool calls vs ${hookLog.rows} hook rows (ledger rows carry no timestamps, so window coverage is unavailable)`);
    }
  }
}

// ---------- markdown report skeleton ----------
// --report-md emits the per-session report SKELETON: every table is machine-written,
// so a report author cannot misquote the numbers (measured: 5 wrong claims across 4
// hand-written session reports, each a prose restatement of tool output). The FILL IN
// sections at the end are the only judgment surface.
// The vintage block: machine-written, so 'the session broke rule X' is checked against the text
// the session LOADED instead of the text on disk today.
// The versions the tool-usage ledger's rows name, in the order they ran: `v2.2.2 on 40 of 40 rows`, a mid-session update
// as two spans. Null when no row carries one (no ledger, or a hook older than the field).
function ledgerVersionText(hookLog: HookLog | null | undefined): string | null {
  const vs = Object.entries((hookLog && hookLog.versions) || {}).sort((a, b) => String(a[1].firstTs || '').localeCompare(String(b[1].firstTs || '')));
  if (!vs.length) return null;
  const span = (r: { firstTs: string | null; lastTs: string | null }): string => (vs.length > 1 && r.firstTs && r.lastTs ? ` (${r.firstTs} → ${r.lastTs})` : '');
  return vs.map(([ver, r]) => `v${ver} on ${r.rows} of ${hookLog?.rows} rows${span(r)}`).join(', ');
}

function vintageMarkdown(invUse: InventoryUse | null | undefined, main: Stats, out: string[], hookLog: HookLog | null | undefined): void {
  const v = invUse && invUse.vintage;
  const ledgerVer = ledgerVersionText(hookLog);
  out.push('## Session vintage', '');
  out.push('_The install this session ran on, not the one on disk today. Every claim that the session broke a rule, skipped a step or ignored a clause is checked against THESE rows: a `DIFFERS` row means the current source is not what the session read, and the claim must quote the loaded body instead._', '');
  out.push('| | |', '|---|---|');
  out.push(`| Session ran | ${main.firstTs || '?'} → ${main.lastTs || '?'}${main.ccVersion ? ` (Claude Code ${main.ccVersion}, the transcript's own \`version\`)` : ''} |`);
  const st = v && v.stamp;
  if (st) {
    const when = st.installed || '?';
    const rel = st.installed && main.lastTs ? (st.installed > main.lastTs ? 'INSTALLED AFTER this session - what is on disk was never what this session loaded'
      : installedDuring(st.installed, main.firstTs, main.lastTs) ? `INSTALLED DURING this session at ${st.installed} - rows before it ran on the prior install` : 'installed before this session ran') : 'install date unknown';
    out.push(`| Stack install | v${st.version || '?'} (${st.sha ? st.sha.slice(0, 12) : 'sha unknown'}), stamped ${when} - ${rel} |`);
  } else if (ledgerVer) {
    out.push('| Stack install | no `alfred-code.stamp` reachable - the Stack loaded row names the version this session\'s hooks ran from |');
  } else {
    out.push('| Stack install | no `alfred-code.stamp` reachable - the install version this session loaded is UNKNOWN, do not assume today\'s |');
  }
  // Written by the instrumentation hook on each call, from the plugin it ran from - so it holds when the stamp is gone
  // or post-dates the session (audit 2026-10-11 SD14, session cc87fa6c).
  if (ledgerVer) out.push(`| Stack loaded | ${ledgerVer} - the tool-usage ledger's \`version\`, read by the hook from the install it ran from |`);
  out.push(`| Inventory source | ${(v && v.inventoryWhy) || (invUse && invUse.source.skills_agents_rules) || '-'} |`, '');
  const rows = (v && v.rows) || [];
  if (!rows.length) {
    out.push('_No skill or slash-command run in this session, so there is no body to compare._', '');
    return;
  }
  out.push('| skill / command run | how | body the session loaded | current source | verdict |', '|---|---|---|---|---|');
  for (const r of rows) {
    out.push(`| ${r.name} | ${r.how} | ${r.loadedChars != null ? `${r.loadedChars} chars` : '-'} | ${r.currentChars != null ? `${r.currentChars} chars` : (r.file || '-')} | ${r.verdict} |`);
  }
  out.push('');
}

function inventoryMarkdown(invUse: InventoryUse | null | undefined, out: string[]): void {
  if (!invUse) return;
  const many = invUse.source.sessions > 1;
  out.push('## Inventory vs use', '');
  out.push(`_Inventory source: skills/agents/rules from ${invUse.source.skills_agents_rules}; plugins from ${invUse.source.plugins}; MCP from ${invUse.source.mcps}._`, '');
  out.push(`_The installed set is resolved PER SESSION from that session's own \`cwd\`, so \`installed\` reads K of the ${invUse.source.sessions} session(s) this run covered and a name nothing installed is never reported as unused._`, '');
  out.push('_Every row is an artifact an install HAS. A path-scoped rule is scored from the transcript records that name it (a `nested_memory` attach, guard-read-whole-file\'s shell-route notice) and by a glob proxy over the files the session touched; an always-on rule is in every prompt, so its use is not observable at all. A plugin counts as installed only in the sessions a registry record reaches (its scope, project, install date and enable) or that loaded or used it; a hook scores from the rows naming its command, so one that only adds context is not observable; and a catalog-sourced row proves the stack ships the artifact, never that this project installed it._', '');
  for (const L of inventoryLayers(invUse)) {
    if (!L.rows) continue;
    out.push(`### ${L.label.charAt(0).toUpperCase()}${L.label.slice(1)} (used ${L.usedInstalled} of ${L.total} installed${L.observedOnly ? `, +${L.observedOnly} used but in no inventory the run could read` : ''})`, '');
    if (L.used.length) {
      out.push('| name | source | installed | used | how | first use |', '|---|---|---|---|---|---|');
      for (const r of L.used) out.push(`| ${r.name} | ${r.source} | ${installedCell(r)} | ${usedCell(r)} | ${r.how.join(', ')} | ${r.firstUse || ''} |`);
      out.push('');
    }
    if (L.notObservable.length) out.push(`> always-on - in every prompt, use not observable (${L.notObservable.length}): ${L.notObservable.join(', ')}`, '');
    if (L.unused.length) out.push(`> ${many ? 'never used' : 'unused'} (${L.unused.length}): ${L.unused.join(', ')}`, '');
  }
}

// ---------- the Conformance section: each claim the stack makes, graded by conformance.mts ----------
// The verdict cites these rows; it never recounts them. One parse of the session, its seats and the state the claims
// read (data/ beside the transcript, else --data-root), graded against meta/conformance.json and every expect.json.
const cell = (s: unknown): string => maskSecrets(String(s)).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
type ConformanceRow = import('./conformance.mts').ClaimResult & { claim: string; source: string; evidence: string[] | 'trace' };
type ConformanceDone = {
  rows: ConformanceRow[]; steps: { skill: string; step: string; windows: number; pass: number; fail: number; skip: number }[]; dataRoot: string | null | undefined;
  hookBlocks: string | null; window?: { from: string | null; to: string | null }; ms: number; error?: undefined;
};
type Conformance = ConformanceDone | { error: string; ms: number };
function conformanceOf(transcript: string, { dataRoot, hookBlocks, window }: { dataRoot?: string | null | undefined; hookBlocks?: string | null | undefined; window?: TimeWindow | null | undefined } = {}): Conformance {
  const started = Date.now();
  try {
    const cf = require('./conformance.mts') as typeof import('./conformance.mts');
    const sc = require('./skill-comply.mts') as typeof import('./skill-comply.mts');
    const whole = cf.loadBundle(transcript, { ...(dataRoot ? { dataRoot } : {}), ...(hookBlocks ? { hookBlocks } : {}) });
    // a windowed report grades the span it reports, never the whole session around it
    const bundle = window ? cf.windowBundle(whole, window.from, window.to) : whole;
    const claims = cf.loadClaims();
    const rows = cf.gradeClaims(bundle, claims).flatMap((g, i) => { const cl = claims[i]; return cl ? [{ ...g, claim: cl.claim, source: cl.source.file, evidence: cf.evidenceOf(cl) }] : []; });
    const steps: { skill: string; step: string; windows: number; pass: number; fail: number; skip: number }[] = [];
    for (const skill of sc.listSkills()) {
      let expect: import('./conformance.mts').Expectation;
      try { expect = sc.loadExpectation(skill).data; } catch { continue; }   // check 52 reports a broken file; the report skips it
      const graded = cf.gradeSession(bundle.session.main, expect);
      if (!graded.length) continue;
      for (const s of expect.steps) {
        const vs = graded.map((w) => w.result.steps.find((x) => x.id === s.id)?.verdict);
        const pass = vs.filter((v) => v === 'PASS').length, fail = vs.filter((v) => v === 'FAIL').length;
        steps.push({ skill, step: s.id, windows: graded.length, pass, fail, skip: vs.length - pass - fail });
      }
    }
    return { rows, steps, dataRoot: bundle.dataRoot, hookBlocks: hookBlocks ? path.resolve(hookBlocks) : null, ...(window ? { window: { from: window.fromStr || null, to: window.toStr || null } } : {}), ms: Date.now() - started };
  } catch (err) {
    return { error: errOf(err).message, ms: Date.now() - started };
  }
}
function conformanceSection(c: Conformance): string[] {
  const out = ['## Conformance - expected vs observed (machine-written)', ''];
  if (c.error !== undefined) return [...out, `_Not computed: ${cell(c.error)} - no claim is graded, so none may be cited as held._`, ''];
  out.push('_Each claim the stack makes, graded over this session by `scripts/conformance.mts`: `applied` counts the windows it opened, each `held`, `violated` or `not visible` (its evidence absent - never read as held). The verdict cites these rows; it never recounts them._', '');
  out.push('| id | area | claim | source | applied | held | violated | not visible | missing | locators |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const r of c.rows) {
    const src = `\`${r.source}\`${Array.isArray(r.evidence) ? ` (state: ${r.evidence.join(', ')})` : ''}`;
    out.push(`| ${r.id} | ${r.area} | ${cell(r.claim)} | ${cell(src)} | ${r.applied}${r.partial ? ` (${r.partial} across a compaction)` : ''} | ${r.held} | ${r.violated} | ${r.notVisible} | ${cell(r.missing)} | ${cell(r.locators.join('; '))} |`);
  }
  out.push('');
  if (c.steps.length) {
    out.push('| skill | step | windows | pass | fail | skip |', '|---|---|---|---|---|---|');
    for (const s of c.steps) out.push(`| ${s.skill} | ${s.step} | ${s.windows} | ${s.pass} | ${s.fail} | ${s.skip} |`);
    out.push('');
  } else out.push('_No skill with a `meta/skill-comply/` expectation opened a window in this session._', '');
  const root = c.dataRoot ? `data root \`${c.dataRoot}\`` : 'no data root (no `--data-root`, no `data/` beside the transcript) - every state claim reads not visible';
  const span = c.window ? `; windowed: ${c.window.from || 'start'} → ${c.window.to || 'end'}` : '';
  out.push(`_Graded in ${c.ms} ms; ${root}${c.hookBlocks ? `; hook-blocks \`${c.hookBlocks}\`` : ''}${span}._`, '');
  return out;
}

function printMarkdown(main: Stats, agents: AgentStats[], hookLog: HookLog | null | undefined, window: TimeWindow | null | undefined, blockLedger: BlockLedger | null | undefined, invUse: InventoryUse | null | undefined, conformance: Conformance | null | undefined, sources: ReportSources = {}): void {
  const extraFacts: string[] = [];
  if (main.peakCtx) extraFacts.push(`- **Peak context** ${fmt(main.peakCtx)} tokens per message${main.peakCtxAt ? ` (at ${main.peakCtxAt})` : ''} - every fresh-session threshold is measured against this, not the average.`);
  if (main.thinkingTokens) extraFacts.push(`- **Thinking** ${fmt(main.thinkingTokens)} tokens (\`cost-state.modelUsage\`) - billed, attributable to no single message.`);
  if (main.floorCtx) {
    const share = floorShare(main);
    const own = floorPromptTok(main);
    const ins = instructionsBreakdown(main);
    if (ins) {
      extraFacts.push(`- **Instructions at session start**: ${ins.files} file(s), ${ins.chars} chars (~${fmt(approxTok(ins.chars))} tok) - ${ins.rows.map((r) => `\`${r.file}\` ${r.chars}`).join(', ')}.`);
      if (ins.twice.length) extraFacts.push(`- **Loaded twice** under a renamed rule's old and new name: ${ins.twice.map((t) => `\`${t.old}\` + \`${t.now}\``).join(', ')} - ~${fmt(approxTok(ins.twiceChars))} tokens of the floor are the stale copies.`);
    }
    extraFacts.push(`- **Standing inventory** ~${fmt(main.floorCtx)} tokens/message (system prompt + tool schemas + CLAUDE.md + always-on rules) - paid on EVERY message${share != null ? `, ~${share}% of the context sent (cache-read + cache-write + input)` : ''}, and re-paid in full after every compaction.${own ? ` Of it, ~${fmt(own)} is the session's own first prompt (typed text + slash expansion, chars/4), so the install's floor is ~${fmt(main.floorCtx - own)}.` : ''}`);
  }
  {
    const src = windowSource(main);
    if (src) extraFacts.push(`- **Model (with window suffix)** ${src} - the assistant messages strip the suffix, and it is what picks the context tier.`);
    const il = interruptLine(main);
    if (il) extraFacts.push(`- **Interrupts** ${il.replace(/^user interrupts /, '')}`);
  }
  if (main.totalCostUSD != null) extraFacts.push(`- **Billed** $${Number(main.totalCostUSD).toFixed(2)} (\`cost-state\`).`);
  if (main.untranscribed) extraFacts.push('- **Untranscribed calls** cost-state cache-read ' + fmt(main.costState?.cacheRead) + ' vs transcript ' + fmt(main.total.cacheRead) + (main.untranscribed.seatsCacheRead ? ' + seats ' + fmt(main.untranscribed.seatsCacheRead) : '') + ' - gap ' + fmt(main.untranscribed.cacheRead) + (main.untranscribed.contexts != null ? ' (~' + main.untranscribed.contexts + 'x the peak context)' : '') + ': the harness' + String.fromCharCode(39) + 's post-turn recap or compaction call(s) are billed and written to no transcript row.');
  if (main.forkPrefix && main.forkPrefix.msgs) extraFacts.push('- **Fork prefix** ' + main.forkPrefix.msgs + ' msgs / ' + fmt(main.forkPrefix.cacheRead) + ' cache-read / ' + main.forkPrefix.toolCalls + ' tool calls carry another session' + String.fromCharCode(39) + 's id (' + main.forkPrefix.sessionIds.join(', ') + ') - a copied prefix, counted under that transcript; this file' + String.fromCharCode(39) + 's own tail is ' + (main.total.msgs - main.forkPrefix.msgs) + ' msgs / ' + fmt(main.total.cacheRead - main.forkPrefix.cacheRead) + ' cache-read.');
  if (main.stopHookBlocks) extraFacts.push(`- **Stop-hook denials** ${main.stopHookBlocks} - meta user TEXT, not tool results, so absent from the \`hook-blk\` column.`);
  if (main.harnessDenials) extraFacts.push(`- **Harness denials** ${main.harnessDenials} - the auto-mode classifier, a foreground \`sleep\`, or a tool-schema failure. They read as a block and no stack hook ran: excluded from \`hook-blk\`, and never charged to a guard.`);
  {
    const byHook = Object.entries(main.denialsByHook || {}).sort((a, b) => b[1] - a[1]);
    if (byHook.length) extraFacts.push(`- **Denials by hook**: ${byHook.map(([h, n]) => `\`${h}\` x${n}`).join(', ')} - the bracket is attribution only; \`(unattributed)\` is the JSON permission route.`);
    const dj = joinUnattributedDenials(main, blockLedger);
    if (dj.matched) extraFacts.push(`- **Unattributed denials joined by ledger timestamp** (within ${Math.round(dj.worstMs)}ms): ${Object.entries(dj.joined).map(([h, n]) => `\`${h}\` x${n}`).join(', ')}${dj.matched < dj.total ? ` - ${dj.total - dj.matched} still unattributed.` : '.'}`);
  }
  for (const c of main.compactionEvents || []) {
    extraFacts.push(`- **Compaction** ${c.ts || '?'}: ${c.pre != null ? fmt(c.pre) : '?'} -> ${c.post != null ? fmt(c.post) : '?'} tokens, dropped ${c.dropped != null ? fmt(c.dropped) : '?'}${c.durationMs ? `, ${dur(c.durationMs)}` : ''}${c.idle ? ' (auto, idle)' : ''}.`);
  }
  const agg = computeAggregates(main, agents);
  const out: string[] = [];
  const span = main.firstTs && main.lastTs ? new Date(main.lastTs).getTime() - new Date(main.firstTs).getTime() : null;
  const mdTally = (label: string, t: Tally): string => `| ${label} | ${fmt(t.input)} | ${fmt(t.cacheCreate)} | ${fmt(t.cacheRead)} | ${fmt(t.output)} | ${t.msgs} | ${fmt(ctxOf(t))} |`;

  out.push(`# Stack usage report - session \`${path.basename(main.file, '.jsonl')}\``, '');
  out.push('Generated by `analyze-usage.js --report-md` - every number in the tables below is the');
  out.push("analyzer's own output. Fill ONLY the marked judgment sections; a claim there must cite a");
  out.push('table row above, or a transcript measurement labeled as such.', '');
  if (window) out.push(`> Windowed: ${window.fromStr || 'start'} → ${window.toStr || 'end'} (subagents dispatched outside the window are excluded)`, '');

  out.push('## Environment', '');
  out.push('| | |', '|---|---|');
  out.push(`| Session window | ${main.firstTs || '?'} → ${main.lastTs || '?'} (${dur(span)})${main.idleTail ? `; ${idleTailLine(main)}` : ''} |`);
  if (main.clearTs && main.firstTs !== null && main.clearTs > main.firstTs) {
    out.push(`| Active window (since last /clear) | ${main.clearTs} → ${main.lastTs} (${dur(new Date(main.lastTs ?? 0).getTime() - new Date(main.clearTs).getTime())}) - use this, not the raw span, for duration claims |`);
  }
  if (main.ccVersion) out.push(`| Claude Code (this session's transcript) | ${main.ccVersion} |`);
  out.push(`| Volume | ${main.userPrompts} user prompts${main.queuedPrompts ? ` (${main.queuedPrompts} queued while the model worked)` : ''} · ${main.total.msgs} API messages · ${main.compactions} compactions · ${main.apiErrors} API errors |`);
  {
    const evs = (main.apiErrorEvents || []).filter((e) => e.ctx != null);
    if (evs.length) out.push(`| API errors fired at ctx | ${evs.slice(0, 5).map((e) => `~${fmt(e.ctx)}`).join(', ')}${evs.length > 5 ? ` … +${evs.length - 5} more` : ''} - a cluster at high ctx is context pressure, not provider flakiness |`);
  }
  out.push(`| Git commits (Bash occurrence count) | ${main.gitCommits || 0}${main.prMerges ? ` (+${main.prMerges} pr-merge)` : ''} |`);
  if (main.unheldStopCandidates && main.unheldStopCandidates.length) {
    const cands = main.unheldStopCandidates;
    out.push(`| Unheld-stop candidates | ${cands.length} (free-text user turn right after a no-tool end_turn; check each against the active skill's stop contract): ${cands.slice(0, 10).map((c) => `${c.stopTs}→${c.userTs || '?'}`).join(', ')}${cands.length > 10 ? ` … +${cands.length - 10} more` : ''} |`);
  }
  out.push(`| Models (main) | ${Object.entries(main.byModel).map(([m, t]) => `\`${m}\` ×${t.msgs}`).join(', ') || '-'} |`);
  out.push(`| Subagent transcripts | ${agents.length} |`);
  out.push(`| Hook ledger | ${hookLog ? `joined (${hookLog.rows} rows)` : 'absent - identity attribution unavailable, not inferred; the tool-usage ledger records only with ALFRED_CODE_INSTRUMENT=1 (default 0)'} |`);
  if (sources.ledgers) out.push(`| Ledgers read | ${ledgersText(sources.ledgers, sources.dir)} |`);
  out.push('');
  if (extraFacts.length) out.push('', ...extraFacts, '');

  out.push('## Evidence coverage', '');
  if (sources.evidence && !sources.evidence.error) {
    out.push(`_The collector's receipt (\`collected.json\`, written ${sources.evidence.collectedAt || '?'}): ${evidenceTotals(sources.evidence)}. One row per store it looked for. An \`absent\` row's why is the reason the store is missing - never a measured zero._`, '');
    out.push('| store | status | count | why |', '|---|---|---|---|');
    for (const r of sources.evidence.rows) out.push(`| ${r.id} | ${r.status} | ${r.count} | ${String(r.why).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')} |`);
    out.push('');
  } else {
    out.push(...evidenceLines(sources.evidence), '');
  }

  vintageMarkdown(invUse, main, out, hookLog);

  out.push('## Tokens (deduped per API message; ctx/msg = avg context re-sent per call)', '');
  out.push('| scope | input | cache-write | cache-read | output | msgs | ctx/msg |', '|---|---|---|---|---|---|---|');
  out.push(mdTally('main session', main.total));
  for (const [m, t] of Object.entries(main.byModel)) out.push(mdTally(`- ${m}`, t));
  if (agents.length) { out.push(mdTally(`subagents (${agents.length})`, agg.agentTotal)); out.push(mdTally('**TOTAL**', agg.grand)); }
  out.push('');
  if (ctxOf(main.total) > CTX_WARN) {
    out.push(`> ! avg context/msg ${fmt(ctxOf(main.total))} - the cost driver is carried-forward conversation, not tool output: run pipeline steps in fresh sessions that resume from the plan file instead of one long chat.`, '');
  }

  if (agents.length) {
    out.push('## Subagent dispatches (exact per-dispatch cost, grouped by agent type)', '');
    out.push('| agent type | n | output | cache-read | msgs | cost | wall | top tools |', '|---|---|---|---|---|---|---|---|');
    for (const [type, g] of Object.entries(agg.byType).sort((a, b) => b[1].tally.output - a[1].tally.output)) {
      const top = Object.entries(g.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      const waves = g.n > 1 && g.span > g.wall * 1.5 ? `, dispatched in waves over ${dur(g.span)}` : '';
      out.push(`| ${type} | ${g.n} | ${fmt(g.tally.output)} | ${fmt(g.tally.cacheRead)} | ${g.tally.msgs} | ${agg.cost.error ? '-' : fmtUsd(g.cost)} | ${dur(g.wall)}${g.n > 1 ? ` (seat-time ${dur(g.seatMs)}${waves})` : ''} | ${top} |`);
    }
    out.push('');
  }

  if (agg.skillRows.length) {
    out.push('## Skills (attribution split main vs sub)', '');
    out.push('A `sub:` row names the seat types carrying the stamp - a seat type foreign to the skill is');
    out.push('stamp bleed from an adjacent run: report it as bleed, never charge it to the skill.');
    out.push('`cmd` = slash invocations counted from command markers; `(N carried)` = msgs attributed by');
    out.push('carry-forward after the stamp dropped at a task-notification - inferred, not stamped.');
    out.push('`(+N via companion loads)` = msgs a nested in-protocol reference load would have stolen,');
    out.push('folded back into the invoking skill, and `folded -> <skill>` on the companion row itself -');
    out.push('its cost is charged there, so the row is not a run that cost nothing; `carry likely stale` = an unbroken 30+-msg carry run -');
    out.push("a frozen stamp absorbing later phases, flag it, don't charge it.", '');
    out.push('| skill | cmd | calls | result | attr msgs | attr out | attr cache-rd |', '|---|---|---|---|---|---|---|');
    for (const r of agg.skillRows) {
      const carried = r.mAttr.carriedMsgs ? ` (${r.mAttr.carriedMsgs} carried${(r.mAttr.maxCarryRun ?? 0) >= 30 ? ', carry likely stale' : ''})` : '';
      const comp = r.mAttr.companionMsgs ? ` (+${r.mAttr.companionMsgs} via companion loads, ~${fmt(r.mAttr.companionOut || 0)} of the out)` : '';
      const folded = r.folded && !r.mAttr.msgs;
      const msgCell = folded ? `folded -> ${r.folded}` : `${r.mAttr.msgs}${carried}${comp}`;
      out.push(`| ${r.skill} | ${r.cmd || ''} | ${r.inv.calls} | ~${fmt(approxTok(r.inv.injectedChars))} | ${msgCell} | ${folded ? '-' : fmt(r.mAttr.output)} | ${folded ? '-' : fmt(r.mAttr.cacheRead)} |`);
      if (r.sub.msgs) {
        const seats = Object.entries(r.sub.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
        out.push(`| - sub: ${seats} | | | | ${r.sub.msgs} | ${fmt(r.sub.output)} | ${fmt(r.sub.cacheRead)} |`);
      }
    }
    if (agg.unattributed.n || agg.unattributed.selfInvoked) {
      const types = Object.entries(agg.unattributed.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}×${n}`).join(' ');
      const guesses = Object.entries(agg.unattributed.guesses).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}×${n}`).join(' ');
      const self = agg.unattributed.selfInvoked ? ` +${agg.unattributed.selfInvoked} more stamped only by their own Skill calls.` : '';
      if (agg.unattributed.n) out.push('', `> ${agg.unattributed.n} dispatched seat${agg.unattributed.n === 1 ? '' : 's'} carry no skill stamp and are uncosted in the rows above: ${types}${guesses ? `; dispatch-window suggests ${guesses} - inferred, cite as such, never charge` : ''} - attribution coverage, not fewer dispatches (cross-check the Subagent dispatches table).${self}`);
      else out.push('', `>${self}`);
    }
    out.push('');
  }

  const docEntries = Object.entries(agg.docRows).sort((a, b) => (b[1].main + b[1].agents) - (a[1].main + a[1].agents));
  if (docEntries.length || agg.inject || agg.attach) {
    out.push('## Generated docs (reads = orientation happening, writes = capture/loop maintenance)', '');
    out.push('_A **lower bound**. This table reads the Bash command text, so doc I/O routed through a script the session WROTE and then ran is invisible to it - measured at 5 reported against >=53 real. When a session writes its own helper, name that script here and treat the counts as a floor. A `docs.js` section read or write is counted from the call\'s own output (the file it names), in the via-Bash cell._', '');
    out.push('| doc | main-reads | agent-reads | writes | via Bash (r/w) |', '|---|---|---|---|---|');
    for (const [rel, r] of docEntries) out.push(`| ${rel} | ${r.main} | ${r.agents} | ${r.writes} | ${(r.bashReads || r.bashWrites) ? `${r.bashReads || 0}/${r.bashWrites || 0}${r.docsJs ? ` (${r.docsJs} by docs.js)` : ''}` : ''} |`);
    if (agg.attach) out.push(`| (style rule attached on file touch) | - | - | ×${agg.attach} | |`);
    if (agg.inject) out.push(`| (style injected by legacy hook) | - | - | ×${agg.inject} | |`);
    out.push('');
  }

  const mcpEntries = Object.entries(agg.mcpServers).sort((a, b) => b[1].calls - a[1].calls);
  if (mcpEntries.length) {
    out.push('## MCP (main + subagents)', '');
    out.push('| server | calls | results | errors | top tools |', '|---|---|---|---|---|');
    for (const [server, m] of mcpEntries) {
      const top = Object.entries(m.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}×${c}`).join(' ');
      out.push(`| ${server} | ${m.calls} | ~${fmt(approxTok(m.resultChars))} | ${m.errors} | ${top} |`);
    }
    out.push('');
  }

  inventoryMarkdown(invUse, out);

  out.push('## Tools (main + subagents; result volume = what lands back in context)', '');
  out.push('`hook-blk` = PreToolUse denials. A denial is not automatically the gate working - it may be a FALSE POSITIVE, and a false positive costs the denial text plus the whole retried turn. Read the block before scoring it. (Shipped verbatim over sessions whose blocks were 2 of 2 and 3 of 3 false positives, across 11 bundles.)', '');
  out.push('`hook-rw` = calls a PreToolUse hook REWROTE (`updatedInput`) before they ran - what ran is not what the model wrote.', '');
  out.push('| tool | calls | results | errors | declines | hook-blk | hook-rw |', '|---|---|---|---|---|---|---|');
  {
    const rows = Object.entries(agg.tools).sort((a, b) => b[1].resultChars - a[1].resultChars);
    const shown = rows.slice(0, 15).concat(rows.slice(15).filter(([, t]) => t.errors > 0 || t.hookBlocks > 0 || t.rewrites > 0));
    for (const [name, t] of shown) {
      out.push(`| ${name} | ${t.calls} | ~${fmt(approxTok(t.resultChars))} | ${t.errors} | ${t.declines || ''} | ${t.hookBlocks || ''} | ${t.rewrites || ''} |`);
    }
    const rmv = Object.values(agg.tools).reduce((n, t) => n + (t.rmVerifyTails || 0), 0);
    if (rmv) out.push('', `> ${rmv} shell call(s) ended on an \`ls\`/\`test\` verifying an \`rm\` - the non-zero exit there is the removal CONFIRMED, so they are not counted in the errors column.`);
    const img = imageLine(main, agents);
    if (img) out.push('', `> ${img}.`);
    const rw = rewriteLine(main, agents, agg.tools);
    if (rw) out.push('', `> ${rw}.`);
  }
  out.push('');
  {
    const hto = hookTimeoutRows(main, agents);
    if (hto.length) {
      out.push('### Hook timeouts', '');
      out.push('Hook runs the harness CANCELLED - each one gave no verdict: a PreToolUse gate that times out does not gate, and the call runs on.', '');
      out.push('| hook | timed out | cancelled | longest run | event / tool |', '|---|---|---|---|---|');
      for (const r of hto) out.push(`| ${r.hook} | ${r.timedOut} | ${r.cancelled || ''} | ${r.longest} | ${r.where} |`);
      out.push('');
    }
  }
  {
    const errs = Object.entries(agg.tools).filter(([, t]) => (t.errorTs || []).length);
    if (errs.length) {
      out.push('### Errors, by when they landed', '');
      out.push('Attribute each error to the phase that was RUNNING at that time. Measured: two errors at');
      out.push('06:57 were reported as the browser phase\'s, and the browser work started ~07:2x.', '');
      out.push('| tool | errors | timestamps | after a hook rewrite |', '|---|---|---|---|');
      for (const [name, t] of errs) {
        const rw = (t.rewriteErrors || []).map((e) => `${String(e.ts || '?').slice(11, 19)} ${e.hooks.join(' + ')}`).join(', ');
        out.push(`| ${name} | ${t.errors} | ${t.errorTs.slice(0, 6).map((x) => String(x).slice(11, 19)).join(', ')}${t.errorTs.length > 6 ? ` … +${t.errorTs.length - 6}` : ''} | ${rw} |`);
      }
      out.push('');
    }
  }
  if (main.topResults && main.topResults.length) {
    out.push('### Biggest single results', '');
    out.push('Each row is ONE call with its own label - the Bash description the model wrote, the file a');
    out.push('Read named, the seat a dispatch went to - so a result size never has to be mapped back onto');
    out.push('a call by hand (measured: one report re-derived eight of these by eye).', '');
    out.push('| tool | what the call asked for | result | when |', '|---|---|---|---|');
    for (const r of main.topResults.slice(0, 8)) {
      out.push(`| ${r.name}${r.error ? ' (error)' : ''} | ${r.label || ''} | ~${fmt(approxTok(r.chars))} | ${r.ts || ''} |`);
    }
    out.push('');
  }

  out.push('## Efficiency scorecard (machine-written; judge the rate, never the presence)', '');
  out.push('Each row measures the session against one practice - the official Claude Code guidance and the stack\'s own audits agree on all of them. A number here is not yet a finding: the row says what to open before it becomes one.', '');
  out.push('| practice | measured | what it tests |', '|---|---|---|');
  for (const r of efficiencyRows(main, agg, blockLedger)) out.push(`| ${r.practice} | ${r.measured.replace(/\|/g, '\\|')} | ${r.tests.replace(/\|/g, '\\|')} |`);
  out.push('');

  if (main.spikes.length) {
    out.push('## Context spikes (main session)', '');
    out.push('| Δ | to ctx | when | after |', '|---|---|---|---|');
    for (const sp of main.spikes) out.push(`| +${fmt(sp.delta)} | ${fmt(sp.ctx)} | ${sp.ts || '?'} | ${sp.causes || '(prompt/attachment only)'} |`);
    out.push('');
  }

  if (hookLog) {
    const j = hookJoinStats(main, agents, hookLog, agg.tools);
    out.push('## Hook-log join (identity ledger; tokens come from the transcript)', '');
    if (j.coverage) {
      out.push(`- Coverage: ledger window ${hookLog.firstTs} → ${hookLog.lastTs} spans ~${j.coverage.pct}% of the session.`);
      out.push(`- Cross-check: ${j.coverage.callPct}% of tool calls are inside the ledger window - ${j.coverage.inWin} of ${j.coverage.calls}${j.coverage.calls !== j.trTools ? ` (${j.trTools} in the file; the rest belong to the fork prefix)` : ''} - vs ${hookLog.rows} ledger rows.`);
      if (j.coverage.outside > 0) out.push(`- ${j.coverage.outside} call${j.coverage.outside === 1 ? '' : 's'} outside the ledger window (${j.coverage.tailCalls} after its last row${j.coverage.tailCalls === 0 ? ' - a quiet tail, not lost coverage' : ''}) - two causes, both real: a ledger wired mid-session legitimately misses the head, and a call the HARNESS rejected before PreToolUse (a classifier denial, a schema failure) never reaches a hook and can have no row.`);
      out.push(`- joined: ${j.coverage.matchedCalls} call(s) - ${j.coverage.matchedById} by \`tool_use_id\`, ${j.coverage.matchedByTime} by tool + timestamp within ${j.coverage.latencyMs}ms, ${j.coverage.matchedByDetail} by detail (same tool and detail, between the call and its result)${j.coverage.lagJoined ? `; ${j.coverage.lagJoined} of them stamped outside the ledger window by hook lag, counted covered` : ''}`);
      if (j.coverage.unmatchedCallCount) out.push('- ' + j.coverage.unmatchedCallCount + ' in-window call(s) UNJOINED - no row carrying its `tool_use_id`, none of the same tool within ' + j.coverage.latencyMs + 'ms, none naming its detail before its result' + (j.coverage.ambiguousCalls ? ` (${j.coverage.ambiguousCalls} ambiguous: two rows of that tool sit equally close)` : '') + ': ' + j.coverage.unmatchedCalls.map((c) => c.tool + '@' + c.ts + (c.ambiguous ? ' (ambiguous)' : '') + (c.cause ? ` (${c.cause})` : '')).join(', ') + ' - an unjoinable call is reported unjoined, never joined to a neighbouring row. A call the harness rejected before PreToolUse leaves no row at all.');
      if (j.coverage.unmatchedRowCount) out.push('- ' + j.coverage.unmatchedRowCount + ' ledger row(s) with no transcript call: ' + j.coverage.unmatchedRows.map((c) => c.tool + '@' + c.ts).join(', ') + ' - an ask or a call the transcript never wrote.');
      if (j.coverage.unmatched > 0) out.push(`- ${j.coverage.unmatched} in-window call${j.coverage.unmatched === 1 ? '' : 's'} with no ledger row - check each call's own tool_result for a Blocked:/error string (harness-level blocks and input-validation failures never reach PreToolUse) before calling it a gap.`);
    } else {
      out.push(`- ${j.trTools} transcript tool calls vs ${hookLog.rows} ledger rows (ledger rows carry no timestamps, so window coverage is unavailable).`);
    }
    out.push('');
  }

  // The markdown emitter never received the ledger at all, so the bundle reports the sweeps
  // actually read carried no guard-block section - 7 confirmations, while the terminal report
  // printed one from the same data.
  out.push('## Guard blocks - FILL IN (which guard fired; a block costs its denial text plus the retried turn)', '');
  if (blockLedger && blockLedger.rows) {
    out.push('_A block is not automatically the gate working. A FALSE positive is the most expensive event in this table - it costs the denial plus the whole retried turn - so read each top reason and say whether it stopped honest work._', '');
    out.push('_Answer that below the table: one line per ROW, saying whether that reason caught something or stopped honest work._', '');
    out.push('_ONE ROW PER DISTINCT REASON, not per hook: a reason carries the file the denial named, so two reasons under one hook are two causes and must be judged separately (measured: a report asserted one shared cause across three rows, one of which named a different file and a real credential)._', '');
    out.push('| hook | blocks | event / tool | reason |', '|---|---|---|---|');
    for (const [hook, e] of Object.entries(blockLedger.byHook).sort((a, b) => b[1].blocks - a[1].blocks)) {
      const where = [...e.events].join(',') + (e.tools.size ? ' / ' + [...e.tools].join(',') : '');
      for (const [r, n] of [...e.reasons.entries()].sort((x, y) => y[1] - x[1])) {
        out.push(`| \`${hook}\` | ${n} | ${where} | ${String(r).replace(/\|/g, '\\|')} |`);
      }
    }
    out.push('', `${blockLedger.rows} block(s) total${blockSplit(blockLedger)}.`, '');
    const perRun = runLines(blockLedger);
    if (perRun.length) out.push(...perRun.map((r) => `- \`${r.run}\`: ${r.text}`), '');
  } else if (blockLedger && blockLedger.missing) {
    out.push(`_${blockLedger.missing} (looked for \`<sid>.jsonl\` and \`hook-blocks-<sid>.jsonl\`) - no measurement, never a zero; a repo never set up writes no row, so count its blocks from the transcript. Pass the ledger file itself._`, '');
  } else {
    out.push('_No ledger rows. That means EITHER no guard fired OR the ledger was never written - say which, do not infer. The transcript alone records which TOOL was denied, never which hook._', '');
    out.push('_This is a QUESTION to answer here, in one line, from the ledger test you ran: `no guard fired` (the ledger path was absent AND the Tools table shows no `hook-blk`), or `ledger absent` (there ARE hook-blk denials and the hook that fired is unavailable). Shipped unanswered, verbatim, in audited bundles._', '');
  }
  if (blockLedger && (blockLedger.doneGate || blockLedger.rootCause || blockLedger.correction || blockLedger.rationalization || blockLedger.shellProbes)) {
    out.push('## Probes - log-only (where a method skill or a habit was needed, and what the session did)', '');
    const dg = blockLedger.doneGate;
    if (dg) out.push('| probe | claims over an edit | ran after it | excused by a rule | no tests found | skill loaded, unrun | loaded earlier, unrun | MISSED |', '|---|---|---|---|---|---|---|---|',
      `| done gate | ${dg.claims} | ${dg.ran} | ${dg.byRule} | ${dg.noTests} | ${dg.skillLoaded} | ${dg.inContext} | ${dg.missed} |`, '');
    const rc = blockLedger.rootCause;
    if (rc) out.push('| probe | red streaks | loaded before the fix | in context | preloaded | loaded after the fix | MISSED | no fix after | unmatched | intended red (test-first, not counted) |', '|---|---|---|---|---|---|---|---|---|---|',
      `| root cause | ${rc.streaks} | ${rc.beforeFix} | ${rc.inContext} | ${rc.preloaded} | ${rc.afterFix} | ${rc.missed} | ${rc.noFix} | ${rc.unmatched} | ${rc.intended || 0} |`, '');
    const co = blockLedger.correction;
    if (co) out.push('| probe | correction turns | save line injected | logged only |', '|---|---|---|---|',
      `| correction nudge | ${co.turns} | ${co.injected} | ${co.turns - co.injected} |`, '');
    const ra = blockLedger.rationalization;
    if (ra) out.push('| probe | dismissing closes | after a red run | after a skipped test | after a skip marker | pre-existing | unrelated | flaky or transient | deferred |', '|---|---|---|---|---|---|---|---|---|',
      `| rationalization | ${ra.closes} | ${ra.red} | ${ra.skipped} | ${ra.skipEdit} | ${ra.preExisting} | ${ra.unrelated} | ${ra.flaky} | ${ra.deferred} |`, '');
    for (const [kind, marks] of Object.entries(SHELL_PROBES)) {
      const sp = blockLedger.shellProbes && blockLedger.shellProbes[kind];
      if (sp) out.push('| probe | rows | what it marks |', '|---|---|---|', `| ${kind} | ${sp.rows} | ${marks} |`, '');
    }
  }
  if (conformance) out.push(...conformanceSection(conformance));
  out.push('## Waste analysis - FILL IN', '', '_Ranked by tokens wasted. Every claim cites a table row above, or a transcript measurement labeled as such._', '');
  out.push('## Protocol check - FILL IN', '', "_One verdict per skill run, judged against that skill's own SKILL.md steps, citing the transcript turn that proves it. Mark unavailable rather than inferring._", '');
  out.push('## Efficiency verdict - FILL IN', '');
  out.push('_Two lines, both mandatory, each citing scorecard rows or table rows above:_', '');
  out.push('- **TOKEN VERDICT**: delivered <what the session left behind> / cost <total tokens from the Tokens table> / avoidable <N of M tok, P%> - the avoidable share is a measured number built from the rows above (re-reads, whole-suite output, build-dir reads, cache misses, dispatch overhead), never an adjective. A session that spent heavily and delivered is a PASS - say so.');
  out.push('- **EFFECTIVENESS**: did the work land (the artifact, the commits and whether each was checked), how many corrections it took (the correction-streak row plus every user redirect you read), how many green claims had no check behind them, how many stops were not held (the protocol check\'s sweep 1). One line, numbers with denominators.', '');
  out.push('## Verdict - FILL IN', '', '| skill | worked as intended | biggest strength | biggest waste source | one concrete suggestion |', '|---|---|---|---|---|', '');
  console.log(out.join('\n'));
}

// ---------- --check-report: the judgment sections against the machine tables ----------
// The judgment sections of a filled report carried numbers that contradicted the machine tables
// three lines above them - 49 findings across the audited set, the largest single cluster. Every
// number a judgment section states must come from a machine row of the SAME report, or carry its
// own locator (`L<n>`, a line of the transcript the bundle ships). This prints one row per number
// that has neither, and the run is not done while it prints a row.
export const JUDGMENT_HEAD_RE = /FILL IN|per skill run|waste analysis|protocol check|efficiency verdict|^#+\s*verdict|guard blocks/i;
// The Guard blocks section is BOTH: the skeleton writes its per-hook TABLE and the author answers
// underneath it, so the table's own numbers are machine rows, not claims to be sourced.
const MACHINE_TABLE_SECTION_RE = /guard blocks/i;
// A locator in any spelling the skill's own sections prescribe: the protocol check cites `turn N`,
// the waste rows cite `L<n>`. Both are a row of the transcript the bundle ships, and both are
// range-checked against it below.
const LOCATOR_RE = /\b(?:L\d+|turns?\s+\d+|lines?\s+\d+|rows?\s+\d+)\b/i;
// The guard after the digits keeps a date or a clock time from reading as one ('row 2026-10-05T10:55' named row 2026);
// a range end ('L12-14') still reads its start.
const LOCATOR_G = /\b(?:L(\d+)|turns?\s+(\d+)|lines?\s+(\d+)|rows?\s+(\d+))\b(?!:\d|-\d{1,2}-\d)/gi;
// A number token, with the units the tables print: `8.0k`, `~12`, `1,204`, `53%`, `$0.42`. The
// magnitude suffix binds to the digits with no space - `1 block(s)` is the number 1, not '1 b'.
// A digit glued to a letter, a digit or a dot on its left is part of a name (`af39`, `x86`, `v2.11.0`), never a count.
const NUMBER_TOKEN_RE = /(?<![A-Za-z0-9_.])\d[\d,]*(?:\.\d+)?(?:[kKmMbB](?![A-Za-z]))?%?/g;
const numValue = (tok: unknown): number | null => {
  const m = /^(\d[\d,]*(?:\.\d+)?)([kKmMbB]?)%?$/.exec(String(tok).trim());
  if (!m) return null;
  const n = Number((m[1] ?? '').replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const multipliers: Dict<number> = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, b: 1e9, B: 1e9 };
  const mult = multipliers[m[2] ?? ''] || 1;
  return n * mult;
};
// Dates, clock times and locators are not judgment numbers - strip them before tokenizing. The locator check strips
// the dates and times alone.
const stripDates = (line: unknown): string => String(line)
  .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, ' ')
  .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
  .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
// A UUID (every session id) and a hex hash name a thing; the digits in them are no printed count (a CI flake of
// 2026-11-04: `...-af39-...` lent the check a machine 39).
const stripNonClaims = (line: unknown): string => stripDates(line)
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ')
  .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/gi, ' ')
  .replace(/\bL\d+(?:-L?\d+)?\b/g, ' ')
  .replace(/\b(?:turns?|lines?|rows?)\s+\d+(?:\s*-\s*\d+)?\b/gi, ' ');
const numbersIn = (line: unknown): { tok: string; value: number }[] => {
  const out: { tok: string; value: number }[] = [];
  for (const m of stripNonClaims(line).matchAll(NUMBER_TOKEN_RE)) {
    const v = numValue(m[0]);
    if (v != null) out.push({ tok: m[0].trim(), value: v });
  }
  return out;
};

interface CheckResult {
  file: string; rows: { section: string; line: number; tok: string; text: string }[]; badLocators: { line: number; locator: string; text: string }[];
  verdicts: { line: number; text: string }[]; emptyClaims: { line: number; name: string; rows: number; at: number; text: string }[]; transcript: string | null; transcriptLines: number | null;
}
export function checkReport(file: string): CheckResult {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  // The bundle's own transcript, when it sits beside the report: it is what makes an `L<n>`
  // locator RESOLVABLE rather than merely well-shaped.
  let transcriptLines: number | null = null;
  let transcript: string | null = null;
  try {
    const dir = path.dirname(path.resolve(file));
    const cand = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && !LEDGER_FILE_RE.test(f))
      .map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    if (cand) { transcript = cand; transcriptLines = fs.readFileSync(cand, 'utf8').split('\n').filter((l) => l.trim()).length; }
  } catch { /* no transcript beside the report - locators stay unverified, and the footer says so */ }

  const machine = { values: new Set<number>(), tokens: new Set<string>() };
  const judgment: CheckResult['rows'] = [];      // { section, line, n }
  const authored: number[] = [];      // the judgment lines an author wrote - the only ones whose locators are citations
  let section = '(preamble)';
  let isJudgment = false;
  let machineTables = false;
  lines.forEach((line, i) => {
    const h = /^#{2,6}\s+(.*)$/.exec(line);
    if (h) { section = (h[1] ?? '').trim(); isJudgment = JUDGMENT_HEAD_RE.test(line); machineTables = MACHINE_TABLE_SECTION_RE.test(line); return; }
    const t = line.trim();
    if (!t) return;
    if (!isJudgment || (machineTables && t.startsWith('|'))) {
      for (const n of numbersIn(line)) { machine.values.add(n.value); machine.tokens.add(n.tok.toLowerCase()); }
      return;
    }
    // Skeleton text is not an authored claim: the italic instruction lines and the blockquotes the
    // skeleton itself prints carry numbers of their own.
    if (/^[_>]/.test(t) || /^\|\s*-+/.test(t) || /^-{3,}$/.test(t)) return;
    authored.push(i);
    const hasLocator = LOCATOR_RE.test(stripDates(line));
    for (const n of numbersIn(line)) {
      if (hasLocator) continue;
      if (machine.values.has(n.value) || machine.tokens.has(n.tok.toLowerCase())) continue;
      // The tables print ROUNDED values (`8.0k`), so a claim restating one as `8,000` is the same
      // number and not a finding. 1% - wide enough for the printer's own rounding, far too narrow
      // for a total the author summed by hand (measured on a real report: a hand-summed 995k sits
      // 9% from every row it came from, and is exactly the kind of number that drifted).
      if ([...machine.values].some((m) => Math.abs(m - n.value) <= Math.max(0.5, 0.01 * m))) continue;
      judgment.push({ section, line: i + 1, tok: n.tok, text: t.replace(/\s+/g, ' ').slice(0, 120) });
    }
  });
  // An out-of-range locator is not a citation either. Only an authored judgment line cites: a machine section's own
  // text ('... AFTER this session's last row 2026-10-05T10:55:30.735Z') locates nothing.
  const badLocators: CheckResult['badLocators'] = [];
  if (transcriptLines) {
    authored.forEach((i) => {
      const line = lines[i];
      for (const m of stripDates(line).matchAll(LOCATOR_G)) {
        const n = Number(m[1] || m[2] || m[3] || m[4]);
        if (n > transcriptLines) badLocators.push({ line: i + 1, locator: m[0].trim(), text: String(line).trim().replace(/\s+/g, ' ').slice(0, 120) });
      }
    });
  }
  // The skeleton's TOKEN VERDICT asks for `avoidable <N of M tok, P%>`, a measured share; a verdict that says 'small' or
  // 'none' with no number printed clean (audit 2026-10-10, 229e2715 and b35afe70: the measured share was 1.7%).
  const verdicts: CheckResult['verdicts'] = [];
  lines.forEach((line, i) => {
    if (!/TOKEN VERDICT/.test(line) || /^\s*[_>]/.test(line)) return;
    const after = (/\bavoidable\b([\s\S]*)$/i.exec(line) || [])[1];
    const share = after != null && AVOIDABLE_SHARE_RE.test(after) && /\d(?:[\d.,]*)\s*%/.test(after);
    if (!share) verdicts.push({ line: i + 1, text: line.trim().replace(/\s+/g, ' ').slice(0, 120) });
  });
  return { file, rows: judgment, badLocators, verdicts, emptyClaims: emptyTableClaims(lines, authored), transcript, transcriptLines };
}
// A judgment line that says a machine table printed nothing ('none printed', 'no rows', 'nothing flagged') while this
// report's own table of that name has rows (audit 2026-10-20 C40, fc4fec40: 'Sweep 1 - unheld-stop candidates: none
// printed in the Environment table' over an Environment row printing 6). The name is a key row's label in a key-value
// table (`| | |` header - the row is printed only when it has something, so an absent label is never judged), or the
// heading of a machine section holding a column table ('Guard blocks', 'Skills').
const EMPTY_CLAIM_RE = /\b(?:none (?:printed|listed|flagged|shown)|(?:printed|listed|flagged|shows?) (?:none|nothing)|nothing (?:printed|listed|flagged)|no rows?|zero rows|0 rows)\b/i;
const normName = (s: unknown): string => String(s).toLowerCase().replace(/[`*_]/g, '').replace(/[-\s]+/g, ' ').trim();
function emptyTableClaims(lines: string[], authored: number[]): CheckResult['emptyClaims'] {
  type Table = { name: string; rows: number; line: number; key?: boolean };
  const tables: Table[] = [];   // { name, rows, line }
  let section: Table | null = null;
  let judgmentSection = false;
  let header: string[] | null = null;   // the current table's header cells, null outside a table
  let kv = false;
  lines.forEach((line, i) => {
    const h = /^#{2,6}\s+(.*)$/.exec(line);
    if (h) {
      judgmentSection = JUDGMENT_HEAD_RE.test(line) && !MACHINE_TABLE_SECTION_RE.test(line);
      // 'Tokens (deduped ...)' and 'Guard blocks - FILL IN (...)' are named by their words before the qualifier.
      section = judgmentSection ? null : { name: (((h[1] ?? '').split(/\s+[-(:]\s*|\s*\(/)[0]) ?? '').trim(), rows: 0, line: i + 1 };
      if (section) tables.push(section);
      header = null;
      return;
    }
    const t = line.trim();
    if (!t.startsWith('|')) { header = null; return; }
    if (!section) return;
    const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!header) { header = cells; kv = cells.every((c) => !c); return; }
    if (cells.every((c) => /^:?-+:?$/.test(c))) return;
    // A key row is a subject only when its value opens on a count above 0 ('| Unheld-stop candidates | 6 (...) |'); a
    // row that always prints ('| Hook ledger | absent - ... |', opening on a word) states no rows to contradict.
    if (kv) {
      const n = /^~?(\d[\d,]*)(?![\d.,]*[kKmM%])/.exec(cells[1] || '');
      const count = n ? Number((n[1] ?? '').replace(/,/g, '')) : 0;
      if (cells[0] && count > 0) tables.push({ name: cells[0], rows: count, line: i + 1, key: true });
      return;
    }
    section.rows++;
  });
  // A key-value table's section counts no rows of its own (its rows are the keys), so its heading is never a subject:
  // 'none printed in the Environment table' is judged by the key row it names, or not at all.
  const named = tables.filter((tb) => tb.rows > 0 && normName(tb.name).length > 2);
  const out: CheckResult['emptyClaims'] = [];
  for (const i of authored) {
    const text = String(lines[i]);
    if (!EMPTY_CLAIM_RE.test(text)) continue;
    const said = normName(text);
    const hit = named.find((tb) => tb.key && said.includes(normName(tb.name)))
      || named.find((tb) => !tb.key && said.includes(normName(tb.name)));
    if (hit) out.push({ line: i + 1, name: hit.name, rows: hit.rows, at: hit.line, text: text.trim().replace(/\s+/g, ' ').slice(0, 120) });
  }
  return out;
}
// `<N> of <M>`: two measured amounts, each a number with an optional unit (`~4.8M of 16.5M`, `672k of 40.2M tok`).
const AVOIDABLE_SHARE_RE = /~?\$?\d[\d.,]*\s*[kKmMbB]?\s*(?:tok(?:ens)?\s*)?of\s+~?\$?\d[\d.,]*/;

function printCheckReport(res: CheckResult): number {
  console.log(`CHECK-REPORT ${res.file}`);
  console.log(`  locators checked against ${res.transcript ? `${res.transcript} (${res.transcriptLines} rows)` : 'nothing - no transcript beside the report, so an L<n> is accepted on shape alone'}`);
  if (res.rows.length) {
    console.log(`  ${pad('section', 28)} ${pad('line', 6)} ${pad('number', 10)} the claim`);
    for (const r of res.rows) console.log(`  ${pad(r.section.slice(0, 28), 28)} ${pad(r.line, 6)} ${pad(r.tok, 10)} ${r.text}`);
  }
  for (const b of res.badLocators) console.log(`  locator out of range  line ${b.line}  ${b.locator} - the transcript has ${res.transcriptLines} rows: ${b.text}`);
  for (const v of res.verdicts || []) console.log(`  TOKEN VERDICT without a share  line ${v.line} - needs 'avoidable <N> of <M> tok, <P>%' from the rows above: ${v.text}`);
  for (const e of res.emptyClaims || []) console.log(`  says nothing printed  line ${e.line} - this report's '${e.name}' (line ${e.at}) prints ${e.rows}; judge each one: ${e.text}`);
  const n = res.rows.length + res.badLocators.length + (res.verdicts || []).length + (res.emptyClaims || []).length;
  if (!n) { console.log('  clean - every number in a judgment section traces to a machine row of this report or carries a resolvable L<n>, and the TOKEN VERDICT states its avoidable share'); return 0; }
  console.log(`  ${n} finding(s) - each number must quote a machine table row of THIS report or carry an L<n> locator that resolves, the TOKEN VERDICT must state 'avoidable <N> of <M> tok, <P>%', and a 'nothing printed' line must agree with the table it names. The run is not done while this prints a row.`);
  return 1;
}

// Exported for the tests: the join's arithmetic shipped broken (ISO string minus a number = NaN,
// so every ledger-joined session printed '0% of tool calls are inside the ledger window') and
// stayed broken because nothing could reach the function to pin it.
export { sessionsDirOf };

// ---------- entry ----------

// `--out <file>` instead of a shell redirect: the harness's auto-mode classifier denies
// `node analyze-usage.js <s.jsonl> --report-md > <dir>/report-usage.md` (measured: 6 Bash round
// trips and ~10.5 min lost per run to finding the rename-then-mv workaround), and a flag the tool
// owns cannot be read as a redirect at all.
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const outFile = oi >= 0 ? args[oi + 1] : null;
  if (!outFile) return runAnalysis();
  const sink: string[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => sink.push(a.map(String).join(' '));
  try {
    await runAnalysis();
  } finally {
    console.log = realLog;
    const body = `${sink.join('\n')}\n`;
    fs.writeFileSync(outFile, body);
    console.log(`written: ${outFile} (${body.split('\n').length - 1} lines, ${body.length} chars)`);
  }
  return undefined;
}

async function runAnalysis(): Promise<void> {
  const args = process.argv.slice(2);
  const flagVal = (flag: string): string | null | undefined => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  // Every occurrence of a value flag, so a repeated `--exclude-session <id>` is never read as the target.
  const VALUE_FLAGS = new Set(['--hook-log', '--hook-blocks', '--from', '--to', '--docs-root', '--inventory', '--plugins', '--out', '--check-report', '--prices', '--exclude-session', '--turn-check-advice', '--data-root', '--receipt']);
  const flagValIdx = new Set(args.map((a, i) => (VALUE_FLAGS.has(a) ? i + 1 : -1)).filter((i) => i > 0));
  const named = args.find((a, i) => !a.startsWith('--') && !flagValIdx.has(i));
  // The report CHECK is its own pass: it reads a filled report, not a transcript.
  const checkFile = flagVal('--check-report');
  if (checkFile) {
    process.exitCode = printCheckReport(checkReport(checkFile));
    return;
  }
  // No folder or transcript named: the usage scope of where this runs (usage-scope.mts) - its first transcript folder,
  // else the start project's own (sessionsDirOf), which a read then fails on as before. A named path sets no scope.
  const scope = named ? null : usageScope(process.cwd(), { env: process.env });
  const target = named || scope?.projects.flatMap((p) => p.dirs)[0]
    || sessionsDirOf(scope?.projects[0]?.root, process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
  const asJson = args.includes('--json');
  const asMd = args.includes('--report-md');
  const hookFile = flagVal('--hook-log');
  const blockDir = flagVal('--hook-blocks');
  const docsRoot = flagVal('--docs-root');
  const inventoryDir = flagVal('--inventory');
  const pluginsFile = flagVal('--plugins');
  const pricesFile = flagVal('--prices');
  if (pricesFile) { priceFile = path.resolve(pricesFile); priceCache = null; }
  // one spelling for both routes: backslashes normalized, `./` dropped, one trailing slash
  if (docsRoot) {
    const r = String(docsRoot).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '') + '/';
    if (!docsPrefixes.includes(r)) docsPrefixes.push(r);
  }
  const fromStr = flagVal('--from'), toStr = flagVal('--to');
  const window = fromStr || toStr
    ? { from: fromStr ? Date.parse(fromStr) : null, to: toStr ? Date.parse(toStr) : null, fromStr, toStr }
    : null;
  if (!target || (named && args.includes('--scope')) || (window && (Number.isNaN(window.from) || Number.isNaN(window.to)))) {
    console.error('usage: analyze-usage.js [<session.jsonl | sessions-dir>] [--from <ISO ts>] [--to <ISO ts>] [--hook-log <tool-usage.jsonl>] [--hook-blocks <dir|file>] [--docs-root <path>] [--inventory <.claude dir>] [--plugins <installed_plugins.json>] [--prices <model-prices.json>] [--exclude-session <id>] [--turn-check-advice <project-root>] [--data-root <dir>] [--receipt <collected.json>] [--no-conformance] [--json] [--report-md] [--out <file>]\n       analyze-usage.js --check-report <report-usage.md>');
    console.error('       analyze-usage.js --scope   # no path named: the projects, transcript folders and sessions a run here reads');
    process.exit(1);
  }

  // The session RUNNING this analyzer is left out of a directory read: its transcript is half-written,
  // and a rollup over `~/.claude/projects` scored it beside the finished ones. Claude Code names it in
  // every tool shell (`CLAUDE_CODE_SESSION_ID` - exact, where a 'modified in the last N seconds' rule
  // would also drop a session that just closed and keep one idle past N); `--exclude-session`
  // (repeatable, comma-separated) names more, such as a second live session in another terminal.
  const excludeWhy = new Map();
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] !== '--exclude-session') continue;
    for (const id of String(args[i + 1]).split(',').map((x) => x.trim()).filter(Boolean)) excludeWhy.set(id, '--exclude-session');
  }
  const liveId = process.env.CLAUDE_CODE_SESSION_ID;
  if (liveId && !excludeWhy.has(liveId)) excludeWhy.set(liveId, 'CLAUDE_CODE_SESSION_ID');

  // W2: the scope as lines, for the skill and status - ids, paths and counts, read from each transcript's head alone.
  // 3.12 #6: the live session and each --exclude-session leave the counts and the session lines as they leave the
  // rollup, each named once on an `excluded:` line.
  if (scope && args.includes('--scope')) {
    const got = sessionsOf(scope);
    const excluded: string[] = [];
    const members = got.members.map((m) => ({ ...m, files: m.files.filter((f) => {
      const why = excludeWhy.get(path.basename(f, '.jsonl'));
      if (why) excluded.push(`excluded: ${path.basename(f, '.jsonl')}\t${m.rel}\t${why}`);
      return !why;
    }) }));
    const out = [`scope: ${scope.projects.length} projects`, ...members.map((m) => `project: ${m.rel}\t${m.root}\t${m.files.length}`)];
    out.push(...scope.leftOut.map((l) => `left-out: ${l.rel}\t${l.why}`));
    for (const m of members) out.push(...m.files.map((f) => `session: ${path.basename(f, '.jsonl')}\t${m.rel}\t${f}`));
    out.push(...excluded);
    if (got.other) out.push(`other-start-folder: ${got.other}`);
    console.log([...out, ...scope.notes.map((n) => `note: ${n}`)].join('\n'));
    return;
  }

  // The Stop build check advisory: ONE row or nothing, over the newest sessions' own ledgers - no
  // transcript is analysed, so it stays cheap on a long history, and a missing directory is no row.
  const adviceRoot = flagVal('--turn-check-advice');
  // W2: one call per project in scope, on its own sessions and its own root (the start's root, not a sub-folder the run began
  // in - review #1), each reading its own switch; a row is prefixed with its project when the scope holds more than one.
  // A named folder sets no scope: the flag's value is the project, as before.
  if (adviceRoot) {
    const members: { rel: string | null; root: string; files: string[] | string }[] = scope ? sessionsOf(scope).members : [{ rel: null, files: target, root: adviceRoot }];
    const runs = members.map((m, i) => ({ project: m.rel, ...turnCheckAdvice(m.files, m.root, excludeWhy, { launch: i === 0 }) }));
    const many = runs.length > 1;
    const first = runs[0];
    if (asJson) console.log(JSON.stringify(many || !first ? runs : (({ project, ...one }) => one)(first), null, 2));
    else for (const r of runs) if (r.row) console.log(many ? `${r.project}: ${r.row}` : r.row);
    return;
  }

  if (fs.statSync(target).isDirectory()) {
    // rollup mode: one line per session under the directory, newest first. RECURSIVE - a
    // collected corpus nests one folder per project and one per session, and the flat one-level
    // history folder is just the depth-0 case of the same walk.
    const excludedSessions: { session: string; why: string }[] = [];
    // W2: with more than one project in scope, each session is its member's - a project column, a SUBTOTAL per member,
    // one inventory block each; one project prints every line as before.
    const got = scope ? sessionsOf(scope) : null;
    const many = Boolean(got && got.members.length > 1);
    const ownerOf = new Map<string, string>(got ? got.members.flatMap((m) => m.files.map((f): [string, string] => [f, m.rel])) : []);
    const width = many ? Math.max(7, ...(got?.members ?? []).map((m) => m.rel.length)) : 0;
    const lead = (cell: string | undefined): string => (many ? `${pad(cell, width)} ` : '');
    type Part = { tally: Tally; usd: number; sessions: number; corr: { saved: number; total: number }; acc: InventoryAcc; probes: Probes };
    const part0 = (): Part => ({ tally: newTally(), usd: 0, sessions: 0, corr: { saved: 0, total: 0 },
      acc: newInventoryUse(loadPlugins(pluginsFile)), probes: newProbes() });
    const parts = new Map<string, Part>(many ? (got?.members ?? []).map((m): [string, Part] => [m.rel, part0()]) : []);
    const partOf = (f: string): Part | undefined => { const owner = ownerOf.get(f); return owner === undefined ? undefined : parts.get(owner); };
    const files = (got ? got.members.flatMap((m) => m.files) : findSessionFiles(target))
      .filter((f) => {
        const why = excludeWhy.get(path.basename(f, '.jsonl'));
        if (why) excludedSessions.push({ session: path.basename(f, '.jsonl'), why });
        return !why;
      })
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (!asJson) console.log(lead('project') + `  ${pad('session', 38)} ${pad('start', 12)} ${rpad('output', 8)} ${rpad('cache-read', 11)} ${rpad('msgs', 6)} ${rpad('ctx/msg', 8)} ${rpad('agents', 6)} ${rpad('agent-out', 9)} ${rpad('cost', 9)} ${rpad('mcp-err', 8)} ${rpad('corr-saved', 10)}`);
    const grand = newTally();
    let grandUsd = 0;
    // Corrections saved to memory, over the run: the number the S2.2 threshold (25% unsaved) reads.
    const grandCorr = { saved: 0, total: 0 };
    // Fed one session at a time and never held as a list: the corpus answer must not cost the
    // corpus. Each session's installed set is resolved from its OWN cwd (cached per cwd, so a
    // one-project folder resolves exactly once), because a corpus spans projects that installed
    // different things and one project's inventory would report the rest's names as unused.
    const acc = newInventoryUse(loadPlugins(pluginsFile));
    type RollupSession = { session: string; start: string | null; total: Tally; agents: number; cost: number | null; mcp: { calls: number; errors: number }; corrections: { saved: number; total: number }; project?: string };
    const rollupJson: { sessions: RollupSession[] } & Dict<unknown> = { sessions: [] };
    // The probe tallies of the corpus's OWN sessions, each read from its own ledger file.
    // W2: the start project's sessions read the flag's folder; another member's, the first of its own two that holds the
    // session's file, else nothing - no measurement, never a zero read off the start project's folder. 3.12 #4: the second
    // is under the docs root the member's own settings name (never the start session's env), as the hooks wrote it.
    const probeSum = blockDir ? newProbes() : null;
    const ledgerDirOf = (f: string, part: Part | undefined): string | null | undefined => {
      if (!part || ownerOf.get(f) === got?.members[0]?.rel) return blockDir;
      const root = got?.members.find((m) => m.rel === ownerOf.get(f))?.root ?? '';
      return blockDirsOf(root, settingIn(settingsEnvsOf(root), 'DOCS_PATH')).find((d) => fs.existsSync(path.join(d, path.basename(f)))) || null;
    };
    for (const f of files) {
      const ledgerDir = probeSum ? ledgerDirOf(f, partOf(f)) : null;
      if (probeSum && ledgerDir) {
        const led = finishProbes(readBlockLedger(ledgerDir, path.basename(f, '.jsonl'), f), f);
        const part = partOf(f);
        for (const sums of [probeSum, ...(part ? [part.probes] : [])])
          for (const k of PROBE_KEYS) { const ledgerPart = led[k]; if (ledgerPart) addCounts(sums[k], ledgerPart); }
      }
      const s = await analyzeTranscript(f, window);
      const agents = await analyzeSubagents(f, window);
      reconcileUntranscribed(s, agents);
      const rel = ownerOf.get(f);
      const part = partOf(f);
      addSessionUse(part ? part.acc : acc, s, agents, !part || rel === got?.members[0]?.rel ? inventoryDir : null, path.dirname(f));
      const at = newTally();
      for (const a of agents) mergeTally(at, a.stats.total);
      mergeTally(grand, s.total); mergeTally(grand, at);
      // one cost per session - its own messages plus its seats, a fork prefix left to its parent
      const priced = !s.cost.error;
      const usd = priced ? [s, ...agents.map((a) => a.stats)].reduce((n, x) => n + ((x.cost && x.cost.usd) || 0), 0) : null;
      if (usd !== null) grandUsd += usd;
      // MCP calls the server answered with an error, main and seats - the per-session number a
      // server health check is judged on across a corpus
      const mcp = { calls: 0, errors: 0 };
      for (const x of [s, ...agents.map((a) => a.stats)]) for (const m of Object.values(x.mcp || {})) { mcp.calls += m.calls; mcp.errors += m.errors; }
      const eff: Partial<Efficiency> = s.efficiency || {};
      const corrections = { saved: eff.correctionsSaved || 0, total: (eff.correctionsSaved || 0) + (eff.correctionsUnsaved || []).length };
      grandCorr.saved += corrections.saved; grandCorr.total += corrections.total;
      if (part) {
        mergeTally(part.tally, s.total); mergeTally(part.tally, at);
        if (usd !== null) part.usd += usd;
        part.sessions += 1; part.corr.saved += corrections.saved; part.corr.total += corrections.total;
      }
      const row = `  ${pad(path.basename(f, '.jsonl'), 38)} ${pad((s.firstTs || '?').slice(0, 10), 12)} ${rpad(fmt(s.total.output), 8)} ${rpad(fmt(s.total.cacheRead), 11)} ${rpad(s.total.msgs, 6)} ${rpad(fmt(ctxOf(s.total)), 8)} ${rpad(agents.length, 6)} ${rpad(fmt(at.output), 9)} ${rpad(fmtUsd(usd), 9)} ${rpad(mcp.calls ? `${mcp.errors}/${mcp.calls}` : '-', 8)} ${rpad(corrections.total ? `${corrections.saved}/${corrections.total}` : '-', 10)}`;
      const sessionRecord: RollupSession = { session: path.basename(f, '.jsonl'), start: s.firstTs, total: s.total, agents: agents.length, cost: usd, mcp, corrections };
      if (asJson) rollupJson.sessions.push(sessionRecord);
      else console.log(lead(rel) + row);
      if (asJson && many && rel !== undefined) sessionRecord.project = rel;
    }
    const invUse = acc.sessions ? finishInventoryUse(acc) : null;
    // 3.12 #5: a member no session ran in is read from its own install, so its block still names what it holds.
    for (const m of many ? got?.members ?? [] : []) {
      const p = parts.get(m.rel);
      if (p && !p.acc.sessions) addInventoryOnly(p.acc, m.rel === got?.members[0]?.rel && inventoryDir ? inventoryDir : path.join(m.root, '.claude'));
    }
    const memberInv = [...parts].map(([rel, p]): [string, InventoryUse] => [rel, finishInventoryUse(p.acc)]);
    if (scope && (many || scope.leftOut.length || got?.other || scope.notes.length))
      Object.assign(rollupJson, { leftOut: scope.leftOut, otherStartFolder: got?.other, notes: scope.notes });
    if (many) rollupJson.projects = memberInv.flatMap(([rel, inventory]) => {
      const p = parts.get(rel);
      return p ? [{ rel, sessions: p.sessions, total: p.tally, cost: priceTable().error ? null : p.usd, inventory }] : [];
    });
    if (asJson) { console.log(JSON.stringify({ ...rollupJson, excludedSessions, total: grand, cost: priceTable().error ? null : grandUsd, corrections: grandCorr, inventory: invUse, ...(probeSum ? { probes: probeSum } : {}) }, null, 2)); return; }
    for (const [rel, p] of parts) console.log(lead('') + sumRow(`SUBTOTAL ${rel}`, p.tally, p.usd, p.corr));
    console.log(lead('') + sumRow('TOTAL', grand, grandUsd, grandCorr));
    if (scope && scope.leftOut.length) console.log(`left out: ${scope.leftOut.map((l) => `${l.rel} (${l.why})`).join(', ')}`);
    if (got && got.other) console.log(`other start folder: ${got.other}`);
    for (const n of scope ? scope.notes : []) console.log(n);
    if (excludedSessions.length) {
      const label = (x: { session: string; why: string }): string => `${x.session} (${x.why === 'CLAUDE_CODE_SESSION_ID' ? 'CLAUDE_CODE_SESSION_ID - the session running this analyzer' : x.why})`;
      console.log(`\nexcluded ${excludedSessions.length} session${excludedSessions.length === 1 ? '' : 's'}: ${excludedSessions.map(label).join(', ')}`);
    }
    const unsaved = grandCorr.total - grandCorr.saved;
    console.log(`\ncorrections saved to memory over ${files.length} session${files.length === 1 ? '' : 's'}: ${grandCorr.total ? `${grandCorr.saved} of ${grandCorr.total}; ${unsaved} unsaved (${Math.round((100 * unsaved) / grandCorr.total)}%)` : 'no correction turn'}`);
    const perProject = [...parts].flatMap(([rel, p]) => probeLines(p.probes).map((l) => `${rel}: ${l}`));
    if (perProject.length) console.log('\n' + perProject.join('\n'));
    if (probeSum && probeSum.doneGate.claims) console.log('\n' + doneGateLine(probeSum.doneGate));
    if (probeSum && (probeSum.rootCause.streaks || probeSum.rootCause.intended || probeSum.rootCause.testFirstRed)) console.log((probeSum.doneGate.claims ? '' : '\n') + rootCauseLine(probeSum.rootCause));
    if (probeSum && probeSum.correction.turns) console.log((probeSum.doneGate.claims || probeSum.rootCause.streaks ? '' : '\n') + correctionLine(probeSum.correction));
    if (probeSum && probeSum.rationalization.closes) console.log((probeSum.doneGate.claims || probeSum.rootCause.streaks || probeSum.correction.turns ? '' : '\n') + rationalizationLine(probeSum.rationalization));
    printInventoryBlock(invUse);
    for (const [rel, inv] of memberInv) printInventoryBlock(inv, rel);
    console.log('\nRun again with one session file for the full skills/MCP/tools/spikes report.');
    return;
  }

  const mainStats = await analyzeTranscript(target, window);
  const agents = await analyzeSubagents(target, window);
  reconcileUntranscribed(mainStats, agents);
  // A flag names the ledger; without one, the bundle's own copy beside the transcript, then its data/ copy.
  const ledgers: Dict<LedgerRef | null> = {
    'tool-usage': hookFile ? { file: hookFile, from: 'flag' } : defaultLedger(target, 'tool-usage'),
    'hook-blocks': blockDir ? { file: blockDir, from: 'flag' } : defaultLedger(target, 'hook-blocks'),
  };
  const hookPath = ledgers['tool-usage'] ? ledgers['tool-usage'].file : null;
  const blockPath = ledgers['hook-blocks'] ? ledgers['hook-blocks'].file : null;
  const evidence = readEvidence(target, flagVal('--receipt'));
  const sources: ReportSources = { evidence, ledgers, dir: path.dirname(path.resolve(target)) };
  const hookLog = hookPath ? await analyzeHookLog(hookPath) : null;
  // ONE ledger read, handed to every emitter. --report-md and --json used to drop it entirely,
  // so the bundle reports that quote the markdown - the ones the sweeps actually read - carried no
  // guard-block section at all (7 confirmations), while the terminal report had it.
  const blockLedger = finishProbes(readBlockLedger(blockPath, path.basename(target, '.jsonl'), target), target);
  const invAcc = newInventoryUse(loadPlugins(pluginsFile));
  addSessionUse(invAcc, mainStats, agents, inventoryDir, sources.dir);
  const invUse = finishInventoryUse(invAcc);
  const conformance = (asJson || asMd) && !args.includes('--no-conformance') ? conformanceOf(target, { dataRoot: flagVal('--data-root'), hookBlocks: blockPath, window }) : null;
  if (asJson) {
    // The join's own numbers were computed only at RENDER time, so `--json` could not see them and
    // nothing could test them - which is how the NaN cross-check above shipped and stayed shipped.
    // Fold them into the dump beside the ledger they describe.
    const agg = computeAggregates(mainStats, agents);
    const join = hookLog ? hookJoinStats(mainStats, agents, hookLog, agg.tools) : null;
    const hl = hookLog ? (({ rowsIdx, ...rest }) => rest)(hookLog) : hookLog;   // the row index is the join's input, not a report field
    const body = { main: mainStats, agents, hookLog: hl && join ? { ...hl, ...join.coverage ? { coverage: join.coverage } : {} } : hl, hookBlocks: blockLedger, dispatchOverhead: agg.dispatchOverhead, cost: agg.cost, inventory: invUse, evidence, ...(conformance ? { conformance } : {}) };
    console.log(JSON.stringify(window ? { window: { from: fromStr, to: toStr }, ...body } : body, null, 2));
    return;
  }
  if (asMd) {
    printMarkdown(mainStats, agents, hookLog, window, blockLedger, invUse, conformance, sources);
    return;
  }
  printReport(mainStats, agents, hookLog, window, blockLedger, invUse, sources);
}

// Run only as a COMMAND. Required as a module (the tests, which need to reach hookJoinStats),
// it must define its functions and do nothing else - otherwise the require prints the usage
// line and exits 1 before a single assertion runs.
if (IS_MAIN) {
  (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
  Promise.resolve().then(main).catch((e: Error) => { console.error(e.message); process.exit(1); });
}
