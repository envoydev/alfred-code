// analyzeTranscript's row steps (Rule L2) - the user-row step: tool results and the typed prompt.

import { HOOK_DENIAL_SHAPE_RE, MCP_TOOL_RE, SAVE_WINDOW, STREAK_SHORT } from './constants.mts';
import { docsJsTouches, missingInResult, plainResult } from './doc-touch.mts';
import { correctionMarker, mcpServerOf, typedAskAnswers } from './text.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { attributeDenial, firstOfTurn, isInjectedText, onHumanTurn, stopCandidate } from './transcript-steps.mts';
import type { Block, Row } from './types.mts';

// a user row's tool results and typed prompt, once its text-only and shape exits are past.
export function userTurn(ctx: TranscriptContext, o: Row, content: Block[]): void {
  // A Skill call's tool_result is a tiny stub; the skill BODY lands as an isMeta text
  // injection right after it. Without this a spike's cause line credited the ~18-token
  // stub while the ~4k-token body drove the jump (measured: cause off by 2 orders).
  if (o.isMeta && ctx.lastToolName === 'Skill') {
    const bodyChars = content.filter((c) => c.type === 'text').reduce((n, c) => n + (c.text || '').length, 0);
    if (bodyChars > 500) ctx.pending.push({ name: 'skill-body', chars: bodyChars });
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
    if (imgs) ctx.s.imageResults = (ctx.s.imageResults || 0) + imgs;
    if (ctx.planCompleteCalls.has(c.tool_use_id)) {
      const plain = typeof c.content === 'string' ? c.content : parts ? parts.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
      if (/(?:^|\n)plan-status: complete ok - plan /.test(plain)) ctx.stopFlowOpen = false;
    }
    const info = ctx.toolById.get(c.tool_use_id);
    const ix = ctx.callIdxById.get(c.tool_use_id);
    if (ix && o.timestamp && !ix.resultTs) ix.resultTs = o.timestamp;
    ctx.pending.push({ name: info ? info.name : '?', chars, images: imgs });
    const imgStat = info ? ctx.s.toolCalls[info.name] : undefined;
    if (imgs && imgStat) imgStat.images = (imgStat.images || 0) + imgs;
    if (!info) continue;
    // A correction TYPED into an ask (its Other field) waits on a save like a typed prompt (audit 2026-10-10 C15,
    // 5e550041): communication-reminder logs it as a `correction` row `via: ask-answer`, so the row reading the
    // transcript reads it too - the same marker test, the same length cap, an offered label never counted.
    if (info.name === 'AskUserQuestion' && !c.is_error)
      for (const a of typedAskAnswers(info.questions, o.toolUseResult, text))
        if (a.length <= STREAK_SHORT && correctionMarker(a)) ctx.pendingSaves.push({ ts: o.timestamp || null, left: SAVE_WINDOW });
    // The biggest individual results, joined to what the call asked for. Kept sorted and
    // capped, so this costs nothing on a long session.
    ctx.s.topResults.push({ name: info.name, label: info.label || '', chars, ts: o.timestamp || null, error: !!c.is_error && !info.rmVerifyTail });
    ctx.s.topResults.sort((a, b) => b.chars - a.chars);
    if (ctx.s.topResults.length > 12) ctx.s.topResults.length = 12;
    const t = ctx.s.toolCalls[info.name];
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
    if (isHookBlock) attributeDenial(ctx, text, o.timestamp);
    else if (readsAsBlock) ctx.s.harnessDenials = (ctx.s.harnessDenials || 0) + 1;  // reads as a block, is the harness's
    const held = ctx.pendingDocTouch.get(c.tool_use_id);
    if (held) {
      ctx.pendingDocTouch.delete(c.tool_use_id);
      for (const [rel, e] of held) {
        // An occurrence that classified as NOTHING - a bare `VAR=<path>` binding, a `mkdir` of
        // its directory - must not open a row: an all-zero row is one of the 79 the report
        // printed for ~6 real documents.
        // A read whose result says the file is not there read nothing (audit 2026-10-10: 5e550067 and 5e550033
        // scored `code-style/CODE-STYLE.md +1r` over 'No such file or directory').
        if (e.r && !e.w && !e.c && missingInResult(plainResult(c), e.p)) continue;
        if (!e.w && !e.c && !e.r) continue;
        const d = ctx.s.docTouches[rel] || (ctx.s.docTouches[rel] = { reads: 0, writes: 0 });
        if (e.w && !c.is_error) d.bashWrites = (d.bashWrites || 0) + 1;
        else if (e.w && c.is_error) d.bashWritesDenied = (d.bashWritesDenied || 0) + 1;
        if (e.c && !c.is_error) d.cleared = (d.cleared || 0) + 1;
        if (e.r && !e.w && !e.c) d.bashReads = (d.bashReads || 0) + 1;
      }
    }
    const djs = ctx.pendingDocsJs.get(c.tool_use_id);
    if (djs) {
      ctx.pendingDocsJs.delete(c.tool_use_id);
      for (const [rel, kind] of docsJsTouches(plainResult(c), djs)) {
        const d = ctx.s.docTouches[rel] || (ctx.s.docTouches[rel] = { reads: 0, writes: 0 });
        d[kind] = (d[kind] || 0) + 1;
        d.docsJs = (d.docsJs || 0) + 1;
      }
    }
    const acts = ctx.pendingGitActs.get(c.tool_use_id);
    if (acts) {
      ctx.pendingGitActs.delete(c.tool_use_id);
      if (!c.is_error) {
        ctx.s.gitCommits += acts.commits; ctx.s.prMerges += acts.merges;
        // A commit is CHECKED when a test / build / lint / ci-status call sat within the window
        // before it (ran - not necessarily green; the report opens the run). One Bash call
        // carrying the check and the commit counts as checked.
        if (acts.commits) {
          if (acts.checked) ctx.s.efficiency.commitsChecked += acts.commits;
          else ctx.s.efficiency.commitsUnchecked.push(acts.ts || o.timestamp || null);
        }
      }
    }
    {
      const e = ctx.s.efficiency;
      if (info.buildDir && info.readTarget) {
        e.buildDirReads.calls += 1; e.buildDirReads.chars += chars;
        e.buildDirReads.paths[info.readTarget] = (e.buildDirReads.paths[info.readTarget] || 0) + chars;
      }
      if (info.reread) { const cur = ctx.rereadTrackers[ctx.rereadTrackers.length - 1]; if (cur) { cur.files += 1; cur.chars += chars; } }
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
        const rw = ctx.rewriteOf.get(c.tool_use_id);
        if (rw) (t.rewriteErrors = t.rewriteErrors || []).push({ ts: o.timestamp || null, hooks: rw });
      }
    }
    const skillStat = info.skill ? ctx.s.skillInvocations[info.skill] : undefined;
    if (skillStat) skillStat.injectedChars += chars;
    if (info.name.startsWith('mcp__')) {
      const mc = ctx.s.mcp[mcpServerOf(info.name)];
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
    ctx.s.stopHookBlocks = (ctx.s.stopHookBlocks || 0) + 1;
    attributeDenial(ctx, textJoined, o.timestamp);
  }
  if (!hasResult && !o.isMeta && textJoined.trim() && !isInjectedText(ctx, o, textJoined) && firstOfTurn(ctx, o)) {
    ctx.s.userPrompts++;
    onHumanTurn(ctx, textJoined, o.timestamp);
    stopCandidate(ctx, o.timestamp);
  }
}
