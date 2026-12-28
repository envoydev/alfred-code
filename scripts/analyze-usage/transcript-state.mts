// the empty stats and the empty context one pass over a transcript starts from.

import { newTally } from './tally.mts';
import type { TranscriptContext } from './transcript-context.mts';
import type { StatsBuilding } from './types.mts';

const newStats = (file: string): StatsBuilding => ({
  file,
  cwd: null,                   // the project path on the machine that RAN this session
  fileTouches: {},             // path as the call named it -> { n, firstTs } - the rule glob proxy
  ruleAttachments: {},         // rule file name -> { records, shellNotices, firstTs }
  commandFirstTs: {},          // slash-command name -> first invocation ts
  availableSkills: null,       // the roster the harness gave THIS session - the installed set at the time
  availableAgents: null,       // the agent types it registered
  loadedSkillBodies: {},       // skill -> { chars, headings, path, ts, via } - the body the session really loaded
  slashSkillRuns: {},          // slash command -> true when its expansion carried a skill body: a skill run, roster or not
  forkPrefix: { rows: 0, msgs: 0, cacheRead: 0, cacheCreate: 0, output: 0, toolCalls: 0, sessionIds: [] },
  costState: null,             // the cost-state record's own totals - the only side that sees the harness's recap calls
  toolCallIdx: [],             // one entry per tool_use outside the fork prefix - the per-side ledger join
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
  unheldStopCandidates: [],    // { stopTs, userTs } - free-text user turn right after a no-tool end_turn: a candidate unheld gate for the report's protocol sweep
});

// What each field holds is said in transcript-context.mts.
export const newTranscriptContext = (file: string): TranscriptContext => ({
  s: newStats(file),
  msgReg: new Map(),
  seenToolUse: new Set(),
  toolById: new Map(),
  pendingDocTouch: new Map(),
  pendingDocsJs: new Map(),
  pendingGitActs: new Map(),
  promptParents: new Set(),
  prevCtx: null,
  prevMsgReg: null,
  liveImgTok: 0,
  pending: [],
  compactMeta: 0,
  compactSummary: 0,
  idleReplyTs: null,
  idlePrompt: false,
  idleCommand: false,
  replySinceBoundary: true,
  spanBeforeBoundary: null,
  lastSkill: null,
  answeredBeforeWindow: false,
  companionOf: {},
  activeInvoke: null,
  askSinceInvoke: false,
  prevCache: null,
  afterCompaction: false,
  rereadTrackers: [],
  rosters: { skills: null, agents: null },
  readPaths: new Set(),
  toolSeq: 0,
  navRecent: [],
  lastCheckSeq: -1,
  checkLogs: new Set(),
  turnHadCheck: false,
  msgText: new Map(),
  turns: [],
  pendingSaves: [],
  lastAsstId: null,
  lastToolName: null,
  slashPending: null,
  skillCallIds: new Map(),
  callIdxById: new Map(),
  rewriteOf: new Map(),
  lastSkillResult: null,
  prevAssistantNoTool: null,
  stopFlowOpen: false,
  planCompleteCalls: new Set(),
  receiptProbed: false,
});
