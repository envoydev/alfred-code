// the steps of an assistant message: its usage, its tool calls and its answer.

import { isShellTool } from '../../stack/hooks/shell-writes.mts';
import { bindingsOf, claimsGreen, classifyChecks, expandBound, isBuildDirRead, locateClass, readsCheckLog, rmVerifyTail, shellReadTarget } from './classify-checks.mts';
import { ANSWER_BUDGET, CHECK_WINDOW, COMPLETED_STAMP_RE, FLOW_SKILL_RE, LONG_ANSWER, MEMORY_STORE_RE, NAV_WINDOW, RECEIPT_PROBE_RE, RECEIPT_RE, SOURCE_EXT_RE } from './constants.mts';
import { docRelPath, foreignDocPath, maskHeredocs, maskQuoted, maskQuotedShell, resolveAt } from './doc-touch.mts';
import { approxTok, isToolUse, maskSecrets } from './format.mts';
import { houseBare } from './inventory-disk.mts';
import { summarizeCauses } from './report-lines.mts';
import { ledgerDetailOf, mcpNameOf, proseOf, textOf } from './text.mts';
import { CACHE_MISS_MIN_TOKENS, CACHE_MISS_SHARE, CACHE_MISSES_KEPT, COMPANION_MAX_MSGS, DISPATCH_TOOLS, FILE_WRITE_TOOLS, GIT_COMMIT_G, LABEL_NAME_CHARS, LABEL_TEXT_CHARS, PLAN_COMPLETE_CALL_RE, PR_MERGE_G, RECACHE_MIN_TOKENS, SPIKES_KEPT, SYNTHETIC_MODEL } from './transcript-constants.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { docsJsVerbs, shellDocTouches } from './transcript-shell-docs.mts';
import { maskedCut } from './transcript-steps.mts';
import type { Row, ToolInfo, ToolInput, ToolUseBlock } from './types.mts';

// The folder a row's call ran in, with forward slashes.
const rowCwdOf = (o: Row): string | null => (typeof o.cwd === 'string' && o.cwd ? o.cwd.replace(/\\/g, '/') : null);

// an assistant message's usage: first sighting, peak and floor context, cache continuity, image carry, spikes, the folded maxima.
export function assistantUsage(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  // usage: fold as max per field per message.id (duplicate lines repeat identical
  // usage in main sessions but progressive streaming snapshots in subagent files)
  if (m.usage && m.id && m.model !== SYNTHETIC_MODEL) {
    if (o.attributionSkill) {
      if (o.attributionSkill !== ctx.lastSkill) ctx.s.skillTimeline.push({ ts: o.timestamp || null, skill: o.attributionSkill });
      ctx.lastSkill = o.attributionSkill;
    }
    let r = ctx.msgReg.get(m.id);
    if (!r) {
      r = { model: m.model, skill: o.attributionSkill || ctx.lastSkill || null, carried: !o.attributionSkill && !!ctx.lastSkill, foreign, u: { in: 0, cc: 0, cr: 0, out: 0 }, split: false, c1h: 0, fast: false };
      ctx.msgReg.set(m.id, r);
      if (ctx.activeInvoke) ctx.activeInvoke.msgs += 1;
      // context size is fixed at message start, so first sighting is exact for spikes
      const ctxSize = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
      // PEAK context, not just the last one: every threshold in the stack keys off the largest
      // per-message context a session carried, and reports that quoted the final message
      // understated it by 17-43% (10 confirmations).
      if (ctxSize > ctx.s.peakCtx) { ctx.s.peakCtx = ctxSize; ctx.s.peakCtxAt = o.timestamp || null; }
      // The COLD FLOOR: the smallest context any message carried is the standing inventory -
      // system prompt, tool schemas, CLAUDE.md, the always-on rules - paid on every single
      // message and re-paid in full after every compaction. Measured at 3.7%-86.8% of a
      // session's cache-read and 23-48% of its own floor, and no report had a row for it.
      if (ctxSize > 0 && (ctx.s.floorCtx === 0 || ctxSize < ctx.s.floorCtx)) ctx.s.floorCtx = ctxSize;
      if (ctxSize > 0 && !foreign && !ctx.s.firstMsgCtx) ctx.s.firstMsgCtx = ctxSize;
      // Cache continuity, by Claude Code's OWN definition (its `Prompt cache (main)` status
      // line): a request is a MISS when it re-processed more than 5% and at least 2,000 tokens
      // of what the previous request had cached; the first request after a compaction is an
      // EXPECTED rebuild, counted apart. What a miss cost is the tokens it wrote back.
      if (ctxSize > 0) {
        const cc = m.usage.cache_creation_input_tokens || 0;
        const cr = m.usage.cache_read_input_tokens || 0;
        if (ctx.prevCache && !foreign) {
          const couldRead = ctx.prevCache.cr + ctx.prevCache.cc;
          const reprocessed = Math.max(0, couldRead - cr);
          if (couldRead > 0 && reprocessed > CACHE_MISS_SHARE * couldRead && reprocessed >= CACHE_MISS_MIN_TOKENS) {
            const e = ctx.s.efficiency;
            if (ctx.afterCompaction) { e.expectedRebuilds += 1; e.expectedRebuildTokens += cc; }
            else {
              e.cacheMisses += 1; e.cacheMissTokens += cc;
              if (e.cacheMissAt.length < CACHE_MISSES_KEPT) e.cacheMissAt.push({ ts: o.timestamp || null, reprocessed, recached: cc });
            }
          }
        }
        ctx.prevCache = { cr, cc };
        ctx.afterCompaction = false;
      }
      // An image result is billed as pixels, never as its base64 text: what it cost is the context growth of the turn
      // that carried it, net of the text results and the previous answer's output (audit 2026-10-10, 5e550035: 70
      // screenshots read as 'Read ~933' and a spike cause '~2 tok', where the growth said ~64k).
      // The CARRY: every image already in context is re-sent as cache-read on this message too, until a compaction
      // or a /clear drops it - priced on arrival only, 29 screenshots read '~78.2k tok' where the carry was ~6.5M
      // (audit 2026-10-11, session 5e550015, 12.6% of its cache-read), and no waste analysis named them.
      if (!foreign && ctx.liveImgTok && ctxSize > 0) ctx.s.imageCarryTok = (ctx.s.imageCarryTok || 0) + ctx.liveImgTok;
      const imgN = ctx.pending.reduce((n, p) => n + (p.images || 0), 0);
      let imgTok = 0;
      if (imgN && ctx.prevCtx != null && ctxSize - ctx.prevCtx > 0) {
        const textTok = approxTok(ctx.pending.reduce((n, p) => n + p.chars, 0));
        imgTok = Math.max(0, ctxSize - ctx.prevCtx - textTok - (ctx.prevMsgReg ? ctx.prevMsgReg.u.out : 0));
        // a copied fork prefix is the parent's bill: its spike still names the cause, the total does not take it
        if (!foreign) { ctx.s.imageTok = (ctx.s.imageTok || 0) + imgTok; ctx.s.imagesMeasured = (ctx.s.imagesMeasured || 0) + imgN; ctx.liveImgTok += imgTok; }
      }
      if (ctx.prevCtx != null && ctxSize - ctx.prevCtx > 0) {
        ctx.s.spikes.push({ ts: o.timestamp, delta: ctxSize - ctx.prevCtx, ctx: ctxSize, causes: summarizeCauses(ctx.pending, imgTok) });
      } else if (ctx.prevCtx != null && (m.usage.cache_creation_input_tokens || 0) > RECACHE_MIN_TOKENS) {
        // Right after a compaction the context DROPS, so a re-cache of the rebuilt prompt has a
        // negative delta and never entered the accumulator - 279,885 tokens, 17.2% of one
        // session's whole cache-write, invisible. Keyed on the write itself, not the delta.
        ctx.s.spikes.push({
          ts: o.timestamp,
          delta: m.usage.cache_creation_input_tokens || 0,
          ctx: ctxSize,
          kind: 'cache-write',
          causes: summarizeCauses(ctx.pending, null) || 'prompt re-cached after a context reset',
        });
      }
      ctx.s.spikes.sort((a, b) => b.delta - a.delta);
      if (ctx.s.spikes.length > SPIKES_KEPT) ctx.s.spikes.length = SPIKES_KEPT;
      ctx.prevCtx = ctxSize; ctx.pending = []; ctx.prevMsgReg = r;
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
}

// The call as counted: once per tool, and a call of the session's own once more for the ledger join.
function countCall(ctx: TranscriptContext, o: Row, c: ToolUseBlock, foreign: boolean): void {
  if (foreign) ctx.s.forkPrefix.toolCalls += 1;
  else if (o.timestamp) {
    ctx.s.toolCallTs.push(o.timestamp);
    const ix = { ts: o.timestamp, tool: c.name, id: c.id || null, detail: ledgerDetailOf(c.name, c.input), resultTs: null };
    ctx.s.toolCallIdx.push(ix);
    if (c.id) ctx.callIdxById.set(c.id, ix);
  }
  const t = ctx.s.toolCalls[c.name] || (ctx.s.toolCalls[c.name] = { calls: 0, resultChars: 0, errors: 0, firstTs: o.timestamp || null });
  t.calls += 1;
}

// A file tool's touch of a document; a document of another project is not this one's.
function countDocTouch(ctx: TranscriptContext, c: ToolUseBlock): void {
  if (!c.input || typeof c.input.file_path !== 'string') return;
  const rel = foreignDocPath(c.input.file_path, ctx.s.cwd) ? null : docRelPath(c.input.file_path);
  if (!rel) return;
  const d = ctx.s.docTouches[rel] || (ctx.s.docTouches[rel] = { reads: 0, writes: 0 });
  if (c.name === 'Read') d.reads += 1;
  else if (FILE_WRITE_TOOLS.has(c.name)) d.writes += 1;
}

// What the call READS, on both routes: the re-reads and the build-folder reads of the scorecard, and how a source file
// was located before it was read.
function countRead(ctx: TranscriptContext, o: Row, c: ToolUseBlock, info: ToolInfo, foreign: boolean): void {
  const i = c.input || {};
  let readTarget: string | null = null;
  if (c.name === 'Read' && typeof i.file_path === 'string') readTarget = i.file_path;
  else if (isShellTool(c.name) && typeof i.command === 'string') readTarget = shellReadTarget(maskHeredocs(i.command));
  if (readTarget) {
    info.readTarget = readTarget;
    if (isBuildDirRead(readTarget)) info.buildDir = true;
    // One file, one key: a relative shell read and an absolute Read of it are the same file, resolved against the
    // call's own cwd.
    const key = resolveAt(rowCwdOf(o), readTarget) || readTarget;
    const cur = ctx.rereadTrackers[ctx.rereadTrackers.length - 1];
    if (cur && cur.before.has(key) && !cur.seen.has(key)) { cur.seen.add(key); info.reread = true; }
    ctx.readPaths.add(key);
  }
  // A copied fork prefix is the parent's navigation, counted in the parent's transcript.
  if (!foreign) {
    const nav = ctx.s.efficiency.navigation;
    const cls = locateClass(c.name, i);
    if (cls === 'symbol') nav.symbolCalls += 1;
    else if (cls === 'grep') nav.grepCalls += 1;
    if (readTarget && !info.buildDir && SOURCE_EXT_RE.test(readTarget)) {
      nav.reads += 1;
      const win = cls ? ctx.navRecent.concat(cls) : ctx.navRecent;
      if (win.includes('symbol')) { nav.located += 1; nav.symbolLocated += 1; }
      else if (win.includes('grep')) { nav.located += 1; nav.grepLocated += 1; }
    }
    ctx.navRecent.push(cls);
    if (ctx.navRecent.length > NAV_WINDOW) ctx.navRecent.shift();
  }
}

// Every file the session TOUCHED, on both routes - the deterministic proxy for a path-scoped rule attach. A Read is both
// a file tool and a read target, so each path counts once a call.
function countFileTouches(ctx: TranscriptContext, o: Row, c: ToolUseBlock, info: ToolInfo): void {
  const i = c.input || {};
  const touched = new Set<string>();
  if ((c.name === 'Read' || FILE_WRITE_TOOLS.has(c.name)) && (i.file_path || i.notebook_path)) touched.add(String(i.file_path || i.notebook_path));
  if (info.readTarget) touched.add(info.readTarget);
  for (const p of touched) {
    const e = ctx.s.fileTouches[p] || (ctx.s.fileTouches[p] = { n: 0, firstTs: o.timestamp || null });
    e.n += 1;
  }
}

// Whether a file tool's new text stamps a plan completed.
const stampsCompleted = (name: string, i: ToolInput): boolean => FILE_WRITE_TOOLS.has(name)
  && COMPLETED_STAMP_RE.test([i.new_string, i.content, ...(Array.isArray(i.edits) ? i.edits.map((x) => x && x.new_string) : [])].filter((x) => typeof x === 'string').join('\n'));

// A Skill call: a phase of its own, or a reference loaded for the skill that is open.
function openSkill(ctx: TranscriptContext, o: Row, c: ToolUseBlock, info: ToolInfo, skill: string): void {
  info.skill = skill;
  ctx.skillCallIds.set(c.id, skill);
  const sk = ctx.s.skillInvocations[skill] || (ctx.s.skillInvocations[skill] = { calls: 0, injectedChars: 0, firstTs: o.timestamp || null });
  sk.calls += 1;
  const isFlow = FLOW_SKILL_RE.test(houseBare(skill));
  if (isFlow) ctx.stopFlowOpen = true;
  // While a FLOW skill's cycle is open, a reference skill loaded for it - after the flow's own clarify ask, many
  // messages in - serves that cycle; only another flow skill opens a phase of its own.
  const flowOpen = ctx.activeInvoke && FLOW_SKILL_RE.test(houseBare(ctx.activeInvoke.skill)) && !isFlow;
  if (ctx.activeInvoke && ctx.activeInvoke.skill !== skill && (flowOpen || (ctx.activeInvoke.msgs <= COMPANION_MAX_MSGS && !ctx.askSinceInvoke))) {
    if (!ctx.companionOf[skill]) ctx.companionOf[skill] = ctx.activeInvoke.skill;
  } else {
    ctx.activeInvoke = { skill, msgs: 0 };
    ctx.askSinceInvoke = false;
  }
}

// An MCP call, by its server and, where the name says a plugin brought that server, by the plugin. A bare registration of
// the same server name is a different server, never the plugin's use.
function countMcpCall(ctx: TranscriptContext, o: Row, c: ToolUseBlock): void {
  const { plugin, server: named, tool } = mcpNameOf(c.name);
  const server = named ?? '?';
  const mc = ctx.s.mcp[server] || (ctx.s.mcp[server] = { calls: 0, resultChars: 0, errors: 0, tools: {}, firstTs: o.timestamp || null });
  mc.calls += 1;
  mc.tools[tool || '?'] = (mc.tools[tool || '?'] || 0) + 1;
  if (plugin !== null) {
    const pm = ctx.s.pluginMcp[plugin] || (ctx.s.pluginMcp[plugin] = { calls: 0, servers: {}, firstTs: o.timestamp || null });
    pm.calls += 1;
    pm.servers[server] = (pm.servers[server] || 0) + 1;
  }
}

// A shell command: the checks it runs, the log of a check it reads, the git acts and the documents it touches. What it
// did is held until its result proves it ran - a call the harness denied did nothing.
function readShellCommand(ctx: TranscriptContext, o: Row, c: ToolUseBlock, info: ToolInfo, command: string): void {
  // A heredoc body is DATA: a plan file or a receipt that merely describes `git commit` is no invocation. The git
  // counters blank the quoted spans too, and their match has to OPEN a segment.
  const cmdShell = maskHeredocs(command);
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
    ctx.lastCheckSeq = ctx.toolSeq; ctx.turnHadCheck = true;
    for (const ck of checks.kinds) {
      const k = ctx.s.efficiency.checks[ck.kind];
      k.calls += 1;
      if (ck.kind === 'test') { info.scoped = ck.scoped; if (ck.scoped) ctx.s.efficiency.checks.test.scoped += 1; else ctx.s.efficiency.checks.test.whole += 1; }
    }
    for (const p of checks.logs) ctx.checkLogs.add(p);
  } else if (readsCheckLog(checkCode, cmdShell, bindings, ctx.checkLogs)) {
    // the read of a log a check wrote: that check's result reaching the session now
    ctx.lastCheckSeq = ctx.toolSeq; ctx.turnHadCheck = true;
    ctx.s.efficiency.checkLogReads = (ctx.s.efficiency.checkLogReads || 0) + 1;
  }
  // Counted by occurrence, not by call: one command can carry two commits.
  const commits = (cmdCode.match(GIT_COMMIT_G) || []).length;
  const merges = (cmdCode.match(PR_MERGE_G) || []).length;
  if (COMPLETED_STAMP_RE.test(command)) ctx.stopFlowOpen = false;
  if (PLAN_COMPLETE_CALL_RE.test(command)) ctx.planCompleteCalls.add(c.id);
  const probe = RECEIPT_PROBE_RE.exec(command);
  if (probe && RECEIPT_RE.test(command)) ctx.receiptProbed = !/^\s*NOT RUN\b/i.test(probe.slice(1).find((x) => x != null) || '');
  if (commits || merges) {
    ctx.pendingGitActs.set(c.id, { commits, merges, checked: (ctx.lastCheckSeq >= 0 && ctx.toolSeq - ctx.lastCheckSeq <= CHECK_WINDOW) || (commits > 0 && ctx.receiptProbed), ts: o.timestamp || null });
    if (commits) ctx.receiptProbed = false;
  }
  // The command's own bindings are read as the literals they stand for: `P=<plan>; cat > $P` writes that plan.
  const touched = shellDocTouches({ code: expandBound(cmdShell, bindings), text: expandBound(command, bindings), rowCwd: rowCwdOf(o), projectCwd: ctx.s.cwd });
  if (touched.size) ctx.pendingDocTouch.set(c.id, [...touched.entries()]);
  const verbs = docsJsVerbs(checkCode, cmdShell);
  if (verbs.size) ctx.pendingDocsJs.set(c.id, verbs);
}

// An ask is an ANSWER surface too: a flow's stop reports its `Result:` inside the question, never as end_turn prose.
function scoreAskClaims(ctx: TranscriptContext, o: Row, questions: NonNullable<ToolInput['questions']>): void {
  const asked = proseOf(questions.map((q) => String((q && q.question) || '')).join('\n'));
  if (!asked || !claimsGreen(asked)) return;
  const e = ctx.s.efficiency;
  e.greenClaims += 1; e.greenClaimsInAsks = (e.greenClaimsInAsks || 0) + 1;
  if (!ctx.turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null);
}

// What the call was FOR, in the call's own words - the description of a shell call, the file a Read named, the seat a
// dispatch went to. Masked before it is stored, so every renderer prints the same redacted text.
function callLabel(name: string, i: ToolInput): string {
  if (isShellTool(name)) return maskedCut(String(i.description || i.command || '').replace(/\s+/g, ' '), LABEL_TEXT_CHARS);
  if (i.file_path || i.notebook_path) return maskedCut(String(i.file_path || i.notebook_path).split(/[/\\]/).pop(), LABEL_NAME_CHARS);
  if (DISPATCH_TOOLS.has(name)) return maskedCut([i.subagent_type, i.description].filter(Boolean).join(': '), LABEL_TEXT_CHARS);
  if (name === 'Skill') return maskedCut(String(i.skill || ''), LABEL_NAME_CHARS);
  if (i.pattern) return maskedCut(String(i.pattern), LABEL_TEXT_CHARS);
  if (i.query) return maskedCut(String(i.query), LABEL_TEXT_CHARS);
  return name.startsWith('mcp__') ? mcpNameOf(name).tool : '';
}

// an assistant message's tool calls, each read once: tallies, reads, checks, git acts, doc touches, labels.
export function assistantTools(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  if (!Array.isArray(m.content)) return;
  for (const c of m.content) {
    if (!isToolUse(c) || ctx.seenToolUse.has(c.id)) continue;
    ctx.seenToolUse.add(c.id);
    const input = c.input || {};
    const info: ToolInfo = { name: c.name };
    countCall(ctx, o, c, foreign);
    countDocTouch(ctx, c);
    ctx.toolSeq += 1;
    if (MEMORY_STORE_RE.test(c.name)) {
      ctx.s.efficiency.correctionsSaved += ctx.pendingSaves.length;
      ctx.pendingSaves = [];
    }
    countRead(ctx, o, c, info, foreign);
    countFileTouches(ctx, o, c, info);
    // a dispatched seat may have run the check in its own transcript - the turn is covered
    if (DISPATCH_TOOLS.has(c.name)) ctx.turnHadCheck = true;
    if (stampsCompleted(c.name, input)) ctx.stopFlowOpen = false;
    if (c.name === 'Skill' && input.skill) openSkill(ctx, o, c, info, input.skill);
    else if (c.name.startsWith('mcp__')) countMcpCall(ctx, o, c);
    else if (DISPATCH_TOOLS.has(c.name) && c.input) {
      ctx.s.agentDispatches.push({ id: c.id, desc: input.description ? maskSecrets(input.description) : null, subagentType: input.subagent_type || null, ts: o.timestamp || null });
    }
    if (isShellTool(c.name) && typeof input.command === 'string') readShellCommand(ctx, o, c, info, input.command);
    if (c.name === 'AskUserQuestion') {
      ctx.askSinceInvoke = true;
      if (Array.isArray(input.questions)) {
        info.questions = input.questions;
        if (!foreign) scoreAskClaims(ctx, o, input.questions);
      }
    }
    info.label = callLabel(c.name, input);
    ctx.toolById.set(c.id, info);
    ctx.lastToolName = c.name;
  }
}

// an assistant message's answer side: green claims, answer length, the turn view, the unheld-stop candidate.
export function assistantAnswer(ctx: TranscriptContext, o: Row, m: NonNullable<Row['message']>, foreign: boolean): void {
  // The ANSWER side of the scorecard: green claims, long answers, and the assistant half of the
  // correction-streak view. One API message arrives as several rows; they merge by message.id.
  if (!foreign && m.model !== SYNTHETIC_MODEL && Array.isArray(m.content)) {
    const txt = textOf(m.content);
    if (txt) ctx.msgText.set(m.id, (ctx.msgText.get(m.id) || '') + '\n' + txt);
    const len = proseOf(txt).length;
    const prev = ctx.turns[ctx.turns.length - 1];
    if (m.id && m.id === ctx.lastAsstId && prev && prev.role === 'assistant') prev.len += len;
    else ctx.turns.push({ role: 'assistant', len });
    ctx.lastAsstId = m.id || null;
    if (m.stop_reason === 'end_turn') {
      const prose = proseOf(ctx.msgText.get(m.id) || '');
      if (prose) {
        const e = ctx.s.efficiency;
        e.finalAnswers += 1;
        if (prose.length > ANSWER_BUDGET) e.overBudget += 1;
        if (prose.length > LONG_ANSWER) e.longAnswers += 1;
        if (claimsGreen(prose)) { e.greenClaims += 1; if (!ctx.turnHadCheck) e.unverifiedGreenClaims.push(o.timestamp || null); }
      }
      ctx.msgText.delete(m.id);
    }
  }
  const hasToolUse = Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_use');
  if (hasToolUse) ctx.prevAssistantNoTool = null;
  else if (m.stop_reason === 'end_turn') ctx.prevAssistantNoTool = o.timestamp || ctx.prevAssistantNoTool;
}
