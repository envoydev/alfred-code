// the transcript parser - one pass over a session file.

import path from 'node:path';
import { localOnlyRow, isIdleNotice, idleByTiming, idleFloor } from '../../stack/hooks/hook-prelude.mts';
import { bindingsOf, claimsGreen, classifyChecks, commandHeads, expandBound, isBuildDirRead, isShellTool, locateClass, readsCheckLog, rmVerifyTail, shellReadTarget } from './classify-checks.mts';
import { ACTIVITY_ROW_TYPES, ANSWER_BUDGET, ARGV_READ_RE, CHECK_WINDOW, COMPLETED_STAMP_RE, DOC_PROBE_HEAD_RE, DOCS_JS_HEAD_RE, FLOW_SKILL_RE, HOOK_DENIAL_SHAPE_RE, IN_PLACE_HEAD_RE, LONG_ANSWER, MCP_TOOL_RE, MEMORY_STORE_RE, NAV_WINDOW, RECEIPT_PROBE_RE, RECEIPT_RE, RUNTIME_HEAD_RE, SAVE_WINDOW, SCRIPT_WRITE_RE, SOURCE_EXT_RE, STREAK_LONG, STREAK_SHORT, STREAK_TURNS } from './constants.mts';
import { bashDocRoots, docRelPath, docsJsTouches, foreignDocPath, grepPatternSpans, loopOnlyProbes, maskHeredocs, maskQuoted, maskQuotedShell, missingInResult, pipeStages, plainResult, resolveAt, segmentHead, styleMarkersOf } from './doc-touch.mts';
import { approxTok, isToolUse, maskSecrets } from './format.mts';
import { houseBare } from './inventory-use.mts';
import { hookCommandKey, hookFileOf, hookJsonOf } from './plugins.mts';
import { messageUsd, priceId, priceTable } from './prices.mts';
import { summarizeCauses } from './report-lines.mts';
import { addUsage, newTally } from './tally.mts';
import { correctionMarker, headingFingerprint, ledgerDetailOf, loadedBodyOf, mcpServerOf, paraFingerprint, proseOf, typedAskAnswers } from './text.mts';
import { forkParents, readJsonl } from './transcript-io.mts';
import type { CostBlock, CostError, Dict, DocTouchState, ModelUsage, MsgRec, Pending, Row, Stats, StatsBuilding, TimeWindow, ToolCallIx, ToolInfo } from './types.mts';

export async function analyzeTranscript(file: string, window: TimeWindow | null | undefined): Promise<Stats> {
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
    // report charged to the install (audit 2026-10-10 C06, 5e550053).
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
        // row - one authorized a seat dispatch, and the header read 'user prompts 3' over 5 (audit 2026-10-10, 5e550064
        // and 5e550048). A task notification rides the same attachment and is no person.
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
        // and a rule loaded under its old and new name was invisible (audit 2026-10-10, 5e550030: 34,059 chars twice).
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
          // 2026-10-11, session 5e550009: 5 timeouts against the 10s cap, one the stop contract's ask-shape gate).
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
          // model wrote, so an error on that call is the rewrite's first suspect (audit 2026-10-11, session 5e550054: a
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
    const style = styleMarkersOf();
    if (style.rule.some((m) => raw.includes(m))) s.styleRuleAttaches++;
    if (style.inject.some((m) => raw.includes(m))) s.styleInjections++;
    // The session's window is its ACTIVITY - a user, assistant, system or attachment row. A queued `/clear` 3h41m after
    // the last turn (a `queue-operation` row) stretched 'Session 5h 17m' and read the ledger as covering ~30% of it
    // (audit 2026-10-10, 5e550059); such a tail is kept apart and printed as idle.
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
    // run read as a harness command (5e550056: 'No skill or slash-command run', 'used 0 of 72').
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
        // row and the vintage said no copy existed (audit 2026-10-10, 5e550061). The harness's own rows open with a tag.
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
    // preload, never a command the session ran (audit 2026-10-10, 5e550059: six preloads scored 'slash command x1').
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
          // that carried it, net of the text results and the previous answer's output (audit 2026-10-10, 5e550035: 70
          // screenshots read as 'Read ~933' and a spike cause '~2 tok', where the growth said ~64k).
          // The CARRY: every image already in context is re-sent as cache-read on this message too, until a compaction
          // or a /clear drops it - priced on arrival only, 29 screenshots read '~78.2k tok' where the carry was ~6.5M
          // (audit 2026-10-11, session 5e550015, 12.6% of its cache-read), and no waste analysis named them.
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
            // One file, one key: a relative shell read and an absolute Read of it are the same file (5e550063 keyed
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
          // 5e550035: a plugin reference loaded after the design step's ask took 148 of 180 msgs from task-solve).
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
          // counted 0 and printed 'git commits 0' over a receipted commit (audit 2026-10-10 C05: 5e550038, 5e550033, 5e550023).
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
            // session's one plan and the table never listed it (audit 2026-10-10, 5e550035).
            const docShell = expandBound(cmdShell, bindings);
            const docStr = expandBound(cmdStr, bindings);
            // Where each segment runs: the row's cwd, moved by a literal `cd` - so `cd <parent>` then
            // `<sibling>/.alfred/docs/...` is the sibling's doc (audit 2026-10-10, 5e550033).
            let anchor = typeof o.cwd === 'string' && o.cwd ? String(o.cwd).replace(/\\/g, '/') : null;
            for (const seg of docShell.split(/&&|\|\||;|\n/)) {
              const head = segmentHead(seg);
              const cd = /^cd\s+(["']?)([^\s"'$`]+)\1\s*$/.exec(head.trim());
              if (cd) { anchor = resolveAt(anchor, cd[2]); continue; }
              // An existence test names a path and reads none of it: `[ -e "$p" ]`, `test -f`, `ls`, and a `for` list
              // feeding only such tests (audit 2026-10-10, 5e550034: seven docs scored a read by one existence loop).
              const probe = DOC_PROBE_HEAD_RE.test(head) || loopOnlyProbes(seg, docShell);
              // An in-place edit is a write, never a read (`sed -i '' 's/.../' <plan>`, `perl -0pi -e ...`).
              const inPlace = IN_PLACE_HEAD_RE.test(head);
              // A grep's PATTERN is text it searches for, never a file it reads: `grep -c '<a line naming a doc>'
              // AGENTS.md` read AGENTS.md and scored the named doc a read (audit 2026-10-11, session 5e550049).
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
                // Another project's docs are not this project's (audit 2026-10-10, 5e550033: `../<sibling>/...` cards).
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
                // `python3 - "$P" <<'PY' ... open(p,'w')` - the plan edits of 5e550035 and 5e550071 read as reads.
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
        // prose, so a conforming run's green claims were never scored (audit 2026-10-11, session 5e550007: 9 asks).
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
        // 5e550041): communication-reminder logs it as a `correction` row `via: ask-answer`, so the row reading the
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
        // 5e550066, 5e550044, 5e550065, 5e550008). Its ledger row names the hook (joinUnattributedDenials).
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
            // A read whose result says the file is not there read nothing (audit 2026-10-10: 5e550067 and 5e550033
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
  const cost: CostBlock | CostError = pt.error ? { error: pt.error } : costBlock;
  s.cost = cost;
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
  return { ...s, cost, companionOf };
}
