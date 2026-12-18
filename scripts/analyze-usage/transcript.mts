// the transcript parser - one pass over a session file.

import path from 'node:path';
import { messageUsd, priceId, priceTable } from './prices.mts';
import { addUsage, newTally } from './tally.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { forkParents, readJsonl } from './transcript-io.mts';
import { attachmentsRow, sessionRow, commandRow } from './transcript-rows-1.mts';
import { assistantUsage, assistantTools, assistantAnswer } from './transcript-rows-2.mts';
import { userTurn } from './transcript-rows-3.mts';
import { attributeDenial, firstOfTurn, isInjectedText, onHumanTurn, resolveParent, stopCandidate } from './transcript-steps.mts';
import type { CostBlock, CostError, Dict, DocTouchState, MsgRec, Row, Stats, TimeWindow, ToolCallIx, ToolInfo } from './types.mts';

export async function analyzeTranscript(file: string, window: TimeWindow | null | undefined): Promise<Stats> {
  const ctx = {} as TranscriptContext;
  // Rows proven to be a copied prefix are counted apart, and the ledger join runs over the tail.
  const ownId = path.basename(file, '.jsonl');
  const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
  const ownIsSession = SESSION_ID.test(ownId);
  const fork = await forkParents(file, ownId, (x) => SESSION_ID.test(x));
  ctx.s = {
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
  ctx.msgReg = new Map<string, MsgRec>();       // message.id -> {model, skill, carried, u:{in,cc,cr,out}} folded max per field
  ctx.seenToolUse = new Set<string | undefined>();  // tool_use id dedup across duplicated assistant lines
  ctx.toolById = new Map<string | undefined, ToolInfo>();
  // doc writes seen in a Bash command, tallied only once the result shows it executed
  ctx.pendingDocTouch = new Map<string | undefined, [string, DocTouchState][]>();     // tool_use id -> { name, skill }
  ctx.pendingDocsJs = new Map<string | undefined, Set<string>>();       // tool_use id -> Set of docs.js verbs the call ran (show, toc, set, where)
  ctx.pendingGitActs = new Map<string | undefined, { commits: number; merges: number; checked: boolean; ts: string | null }>();      // tool_use id -> { commits, merges } - released on a non-error result
  ctx.promptParents = new Set<string>();       // parentUuid of a counted user turn - siblings are the same turn
  ctx.prevCtx = null;
  ctx.prevMsgReg = null;           // the previous API message's folded usage - its output is in the next context too
  ctx.liveImgTok = 0;              // measured image tokens still in context - re-sent on every message until a reset
  ctx.pending = [];               // tool results since the previous counted assistant msg
  // One real compaction emits TWO lines (a system compactMetadata + a user isCompactSummary,
  // ms apart) - counting both doubled the number in four audited bundles. Count boundaries;
  // fall back to summaries only for a transcript that carries no boundary lines at all.
  ctx.compactMeta = 0;
  ctx.compactSummary = 0;
  // The idle-compaction timing: the last main-thread reply and whether anything since it could start a model call (a
  // command row is a prompt command unless a local command's output row follows it); the span before each boundary.
  ctx.idleReplyTs = null;
  ctx.idlePrompt = false;
  ctx.idleCommand = false;
  ctx.replySinceBoundary = true;
  ctx.spanBeforeBoundary = null;
  // attributionSkill drops to undefined at an async task-notification and never recovers for
  // the rest of a run (measured: ~2h of one skill's session unattributed). Carry the last
  // stamp forward - reset at a compaction or a new slash command - and count carried msgs
  // separately so the report can say how much attribution is inferred vs stamped.
  ctx.lastSkill = null;
  // A skill invoked within a few messages of another skill's own invocation is that skill's
  // in-protocol reference load (a reviewer loading the house style skill), not a new phase.
  // Without this the stamp switches to the companion and the parent's whole run is
  // misattributed (measured: a review that caught 2 MATERIAL findings shipped in a report
  // as '1 msg - not a review pass of substance').
  ctx.companionOf = {};          // skill -> the parent skill it was loaded in service of
  ctx.activeInvoke = null;         // { skill, msgs } - last non-companion Skill call + msgs since
  ctx.askSinceInvoke = false;      // an AskUserQuestion between the parent invoke and a Skill
  // --- the scorecard's per-transcript trackers ---
  ctx.prevCache = null;            // { cr, cc } of the previous first-sighted API message
  ctx.afterCompaction = false;     // the next API message is an EXPECTED rebuild, not a miss
  ctx.rereadTrackers = [];
  ctx.rosters = { skills: null, agents: null };   // the roster Sets, sorted into s.availableSkills / s.availableAgents at the end
  ctx.readPaths = new Set<string>();     // every file read so far, by the path the call named
  ctx.toolSeq = 0;                 // tool_use ordinal in this transcript
  ctx.navRecent = [];            // locate class of the last NAV_WINDOW own tool calls
  ctx.lastCheckSeq = -1;           // ordinal of the last test / build / lint / ci-status call
  ctx.checkLogs = new Set<string>();     // files a check redirected its output into - a later read of one is its result
  ctx.turnHadCheck = false;        // a check ran, or a seat was dispatched, since the last human turn
  ctx.msgText = new Map<string | undefined, string>();       // message.id -> text so far (one message arrives as several rows)
  ctx.turns = [];                // { role, len } - the correction-streak view, as the hook builds it
  ctx.pendingSaves = [];           // corrections still inside their save window: { ts, left }
  ctx.lastAsstId = null;
  // A carried stamp ends at the next HUMAN turn that does not CONTINUE the run, not only at the
  // next Skill call: a new request is a new phase, and the carry otherwise charged that phase to
  // whatever skill was last active (measured: one run's later phases billed to a skill that had
  // stopped). A continuation says only 'keep going' - it opens nothing, so the stamp survives it.
  ctx.CONTINUATION_RE = /^(?:y|yes|yep|yeah|ok|okay|k|sure|go|go on|go ahead|continue|proceed|next|do it|carry on|again)\b[\s.!,]*$/i;
                                   // call means the user gated a NEW phase - never fold it as
                                   // a companion (measured: a post-gate flow folded into the
                                   // ask-side skill and reported as its cost)
  ctx.lastToolName = null;         // attributes isMeta skill-body injections to spike causes
  ctx.slashPending = null;         // { name } - a slash command whose expansion row has not arrived yet
  ctx.skillCallIds = new Map<string | undefined, string>();  // Skill tool_use id -> skill: its body arrives as an isMeta row naming that id
  ctx.callIdxById = new Map<string | undefined, ToolCallIx>();   // tool_use id -> its toolCallIdx entry, which takes the result's timestamp
  ctx.rewriteOf = new Map<string | undefined, string[]>();     // tool_use id -> the hooks that rewrote its input before it ran
  ctx.lastSkillResult = null;      // the Skill call whose result came last, for a body row that names no id
  ctx.prevAssistantNoTool = null;  // ts of an end_turn assistant msg with no tool_use
  // Usage audit 2026-11-03 U03: a candidate counts only while a FLOW is open - a typed flow command or a flow skill's
  // Skill call opens it, a tool call writing a `Completed:` stamp or a /clear closes it - since a stop contract binds only
  // inside a flow; and a COMMIT-GATE receipt carrying a probe of what ran checks the next commit (the receipt quotes checks
  // from earlier turns; 'NOT RUN' checks nothing).
  ctx.stopFlowOpen = false;
  // PF1: a plan folder closes on the engine's `complete ok` line in the result of the call that ran `complete`
  ctx.planCompleteCalls = new Set<string | undefined>();
  ctx.receiptProbed = false;
  await readJsonl(file, (o: Row, raw: string) => {
    const origin = typeof o.session_id === 'string' ? o.session_id : typeof o.sessionId === 'string' ? o.sessionId : null;
    // The id alone is a candidate, never the verdict: an assistant row is prefix only when the
    // parent's transcript holds its message id, and the other row types only inside a file some
    // assistant row already proved to be a copy of that parent.
    const foreignOrigin = ownIsSession && !!origin && origin !== ownId && fork.origins.has(origin);
    const rowMsgId = o.type === 'assistant' && o.message && typeof o.message.id === 'string' ? o.message.id : null;
    const foreign = foreignOrigin && (rowMsgId ? fork.ids.has(rowMsgId) : true);
    if (foreign) {
      ctx.s.forkPrefix.rows += 1;
      if (!ctx.s.forkPrefix.sessionIds.includes(origin)) ctx.s.forkPrefix.sessionIds.push(origin);
    }
    // What the session sent before its first answer - the typed prompt and a slash run's expansion - is the session's
    // own, not the install's: a /task-solve opening of ~112k chars sat inside a '139.4k standing inventory' that the
    // report charged to the install (audit 2026-10-10 C06, 5e550053).
    if (!foreign && !ctx.s.firstMsgCtx && o.type === 'user' && o.message) {
      const c = o.message.content;
      ctx.s.floorPromptChars += typeof c === 'string' ? c.length
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').reduce((n, b) => n + String(b.text || '').length, 0) : 0;
    }
    if (window && o.timestamp) {
      const ts = Date.parse(o.timestamp);
      if ((window.from != null && ts < window.from) || (window.to != null && ts > window.to)) return;
    }
    attachmentsRow(ctx, o, foreign);
    sessionRow(ctx, o, raw);
    commandRow(ctx, o, raw);

    if (o.type === 'assistant' && o.message) {
      const m = o.message;
      assistantUsage(ctx, o, m, foreign);
      assistantTools(ctx, o, m, foreign);
      assistantAnswer(ctx, o, m, foreign);
    }

    if (o.type === 'user' && o.message) {
      const content = o.message.content;
      if (typeof content === 'string') {
        // A Stop-hook denial arrives as an isMeta user STRING with no tool_result, so it is
        // structurally invisible to the is_error path below: one report printed 'Hook blocks - 4'
        // against 6 and then named both Stop blocks two paragraphs later.
        if (/^\s*Stop hook feedback:/.test(content)) {
          ctx.s.stopHookBlocks = (ctx.s.stopHookBlocks || 0) + 1;
          attributeDenial(ctx, content, o.timestamp);
        }
        if (!o.isMeta && !isInjectedText(ctx, o, content) && firstOfTurn(ctx, o)) {
          ctx.s.userPrompts++;
          onHumanTurn(ctx, content, o.timestamp);
          stopCandidate(ctx, o.timestamp);
        }
        return;
      }
      if (!Array.isArray(content)) return;
      userTurn(ctx, o, content);
    }
  });

  // finalize the folded per-message usage into the tallies; companion skills fold into
  // their parent (resolved transitively) so a nested reference load never steals the run
  const carryRun: Dict<number> = {};
  const pt = priceTable();
  // A copied fork prefix was billed in the parent session, so its dollars are named apart and
  // never added to this session's cost - the rollup would otherwise bill that run twice.
  const costBlock: CostBlock = { usd: 0, prefixUsd: 0, byModel: {}, unpriced: {}, noSplitMsgs: 0, fastMsgs: 0 };
  const cost: CostBlock | CostError = pt.error ? { error: pt.error } : costBlock;
  ctx.s.cost = cost;
  for (const r of ctx.msgReg.values()) {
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
    addUsage(ctx.s.total, u);
    if (r.foreign) { ctx.s.forkPrefix.msgs += 1; ctx.s.forkPrefix.cacheRead += r.u.cr; ctx.s.forkPrefix.cacheCreate += r.u.cc; ctx.s.forkPrefix.output += r.u.out; }
    addUsage(ctx.s.byModel[modelKey] || (ctx.s.byModel[modelKey] = newTally()), u);
    if (r.skill) {
      const eff = resolveParent(ctx, r.skill);
      const a = ctx.s.skillAttribution[eff] || (ctx.s.skillAttribution[eff] = { msgs: 0, output: 0, cacheRead: 0, carriedMsgs: 0 });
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
  ctx.s.companionOf = ctx.companionOf;
  // A correction the session ended on, with no store after it, was never saved.
  for (const p of ctx.pendingSaves) ctx.s.efficiency.correctionsUnsaved.push(p.ts);
  // The roster omits a manual-only skill (`disable-model-invocation`), and a slash run that loaded its body proves it
  // was installed all the same.
  if (ctx.rosters.skills) for (const n of Object.keys(ctx.s.slashSkillRuns)) ctx.rosters.skills.add(n);
  // Sets do not survive JSON.stringify - the --json dump is the report's own input.
  ctx.s.availableSkills = ctx.rosters.skills ? [...ctx.rosters.skills].sort() : null;
  ctx.s.availableAgents = ctx.rosters.agents ? [...ctx.rosters.agents].sort() : null;
  // an idle compaction nobody came back from ends the session at the activity before it, not at its own rows
  const lastCompaction = ctx.s.compactionEvents[ctx.s.compactionEvents.length - 1];
  if (lastCompaction && lastCompaction.idle && !ctx.replySinceBoundary && ctx.spanBeforeBoundary) ctx.s.lastTs = ctx.spanBeforeBoundary;
  if (!ctx.s.firstTs) { ctx.s.firstTs = ctx.s.anyFirstTs || null; ctx.s.lastTs = ctx.s.anyLastTs || null; }
  if (ctx.s.lastTs && ctx.s.anyLastTs && Date.parse(ctx.s.anyLastTs) > Date.parse(ctx.s.lastTs)) ctx.s.idleTail = { from: ctx.s.lastTs, to: ctx.s.anyLastTs, rowType: ctx.s.anyLastType };
  delete ctx.s.anyFirstTs; delete ctx.s.anyLastTs; delete ctx.s.anyLastType;
  ctx.s.compactions = ctx.compactMeta > 0 ? ctx.compactMeta : ctx.compactSummary;
  ctx.s.efficiency.compactionRereads = ctx.rereadTrackers.map((c) => ({ ts: c.ts, candidates: c.before.size, files: c.files, chars: c.chars }));
  // The bill sees calls the transcript never records - the harness's post-turn recap is one - so
  // cost-state cache-read exceeds the transcript's by whole contexts (measured: 694,773 vs 590,045,
  // a gap of exactly one peak context). Say so, or the bundle never reconciles to its bill and the
  // gap gets blamed on the tools.
  if (ctx.s.costState && ctx.s.costState.cacheRead > ctx.s.total.cacheRead) {
    const gap = ctx.s.costState.cacheRead - ctx.s.total.cacheRead;
    ctx.s.untranscribed = { cacheRead: gap, contexts: ctx.s.peakCtx ? Math.round((10 * gap) / ctx.s.peakCtx) / 10 : null };
  }
  return { ...ctx.s, cost, companionOf: ctx.companionOf };
}
