// analyzeTranscript's row steps (Rule L2) - the row-level steps for attachments, session facts and slash commands.

import { idleByTiming, idleFloor, isIdleNotice, localOnlyRow } from '../../stack/hooks/hook-prelude.mts';
import { ACTIVITY_ROW_TYPES, FLOW_SKILL_RE } from './constants.mts';
import { styleMarkersOf } from './doc-touch.mts';
import { houseBare } from './inventory-use.mts';
import { hookCommandKey, hookFileOf, hookJsonOf } from './plugins.mts';
import { headingFingerprint, loadedBodyOf, paraFingerprint } from './text.mts';
import type { TranscriptContext } from './transcript-context.mts';
import { bump, onHumanTurn, openCompactionTracker, stopCandidate, sum } from './transcript-steps.mts';
import type { Row } from './types.mts';

// the row's attachments: queued prompts, instructions, rosters, loaded skill bodies, hook runs, rule attaches.
export function attachmentsRow(ctx: TranscriptContext, o: Row, foreign: boolean): void {
  // An ATTACHMENT is context the session paid for and the accumulator never saw: the largest
  // spike in one bundle printed as '(prompt/attachment only)' with no cause at all, because
  // attachment records never entered `pending`. A file the session itself edited comes back as
  // an attachment too (`edited_text_file`), which an install RUN generates by the dozen.
  if (o.type === 'user' && Array.isArray(o.attachments)) {
    for (const at of o.attachments) {
      const body = typeof at === 'string' ? at : JSON.stringify(at || '');
      ctx.pending.push({ name: `attachment:${(at && typeof at === 'object' && at.type) || 'text'}`, chars: body.length });
    }
  }
  if (!ctx.s.cwd && typeof o.cwd === 'string' && o.cwd) ctx.s.cwd = o.cwd;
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
        ctx.s.userPrompts++;
        ctx.s.queuedPrompts = (ctx.s.queuedPrompts || 0) + 1;
        onHumanTurn(ctx, typed, o.timestamp || at.timestamp);
        stopCandidate(ctx, o.timestamp);
      }
      // What the session was GIVEN as standing instructions - each CLAUDE.md / AGENTS.md / always-on rule with its
      // text - is the session-start `instructions` attachment. The analyzer never read it, so the floor was one number
      // and a rule loaded under its old and new name was invisible (audit 2026-10-10, 5e550030: 34,059 chars twice).
      if (at.type === 'instructions' && Array.isArray(at.files) && !foreign && !ctx.s.instructionFiles) {
        ctx.s.instructionFiles = at.files.filter((x) => x && typeof x.path === 'string').map((x) => ({
          path: (x.path ?? '').replace(/\\/g, '/'), type: x.type || null, chars: typeof x.content === 'string' ? x.content.length : 0,
        }));
      }
      if (at.type === 'skill_listing') {
        const names = Array.isArray(at.names) && at.names.length ? at.names
          : [...String(at.content || '').matchAll(/^- ([A-Za-z0-9_:.-]+):/gm)].map((m) => m[1] ?? '');
        if (names.length) { ctx.rosters.skills = ctx.rosters.skills || new Set<string>(); for (const n of names) ctx.rosters.skills.add(n); }
      } else if (at.type === 'agent_listing_delta') {
        if (Array.isArray(at.addedTypes) && at.addedTypes.length) {
          ctx.rosters.agents = ctx.rosters.agents || new Set<string>();
          for (const n of at.addedTypes) ctx.rosters.agents.add(n);
        }
        if (Array.isArray(at.removedTypes) && ctx.rosters.agents) for (const n of at.removedTypes) ctx.rosters.agents.delete(n);
      } else if (at.type === 'invoked_skills') {
        // The BODY the session actually loaded, verbatim. It is the only reference a 'the session
        // broke rule X' claim can be checked against - today's SKILL.md is a different document.
        for (const sk of Array.isArray(at.skills) ? at.skills : []) {
          if (!sk || !sk.name) continue;
          const body = loadedBodyOf(sk.content);
          if (!body) continue;
          ctx.s.loadedSkillBodies[sk.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: sk.path || null, ts: o.timestamp || null, via: (ctx.s.loadedSkillBodies[sk.name] || {}).via };
        }
      }
      // A hook's run is on record when the row names its command: `hook_success`, the error and
      // cancel rows, and a blocking error's inner object. A `hook_additional_context` row names
      // none (measured: 3,470 UserPromptSubmit rows, no command on any), so it proves no owner.
      if (typeof at.type === 'string' && at.type.startsWith('hook_')) {
        const cmd = at.command || (at.blockingError && typeof at.blockingError === 'object' ? at.blockingError.command : null);
        if (cmd) {
          const k = hookCommandKey(cmd);
          const e = ctx.s.hookCommands[k] || (ctx.s.hookCommands[k] = { n: 0, firstTs: o.timestamp || null });
          e.n += 1;
        }
        // A hook the harness CANCELLED - at its timeout (`timedOut`) or otherwise - gave no verdict: a PreToolUse gate that
        // times out does not gate, and the instrumentation hook writes no ledger row, so its call reads UNJOINED (audit
        // 2026-10-11, session 5e550009: 5 timeouts against the 10s cap, one the stop contract's ask-shape gate).
        if (at.type === 'hook_cancelled' && !foreign) {
          const hook = hookFileOf(at);
          const e = ctx.s.hookTimeouts[hook] || (ctx.s.hookTimeouts[hook] = { timedOut: 0, cancelled: 0, maxMs: 0, timeoutMs: null, events: {} });
          if (at.timedOut) e.timedOut += 1; else e.cancelled += 1;
          if (Number(at.durationMs) > e.maxMs) e.maxMs = Number(at.durationMs);
          if (at.timeoutMs != null) e.timeoutMs = Number(at.timeoutMs);
          const ev = [at.hookEvent || String(at.hookName || '').split(':')[0] || '?', String(at.hookName || '').split(':')[1] || ''].filter(Boolean).join(' ');
          e.events[ev] = (e.events[ev] || 0) + 1;
          if (at.toolUseID) (ctx.s.hookCancelsByCall[at.toolUseID] = ctx.s.hookCancelsByCall[at.toolUseID] || []).push({ hook, ms: Number(at.durationMs) || null, timedOut: !!at.timedOut });
        }
        // A PreToolUse hook that answers `hookSpecificOutput.updatedInput` REWROTE the call: what ran is not what the
        // model wrote, so an error on that call is the rewrite's first suspect (audit 2026-10-11, session 5e550054: a
        // guard's rewrite of 1 of 149 Bash calls caused its error, and the report blamed the model's heredoc).
        if (at.type === 'hook_success' && !foreign && at.toolUseID && String(at.stdout || '').includes('updatedInput')) {
          const hso = (hookJsonOf(at.stdout) || {}).hookSpecificOutput;
          if (hso && hso.updatedInput && typeof hso.updatedInput === 'object') {
            const hook = hookFileOf(at);
            const list = ctx.rewriteOf.get(at.toolUseID) || [];
            if (!list.includes(hook)) {
              if (!list.length) {
                const name = (ctx.toolById.get(at.toolUseID) || {}).name || String(at.hookName || '').split(':')[1] || null;
                const t = name && ctx.s.toolCalls[name];
                if (t) t.rewrites = (t.rewrites || 0) + 1;
              }
              list.push(hook);
              ctx.rewriteOf.set(at.toolUseID, list);
              ctx.s.rewritesByHook[hook] = (ctx.s.rewritesByHook[hook] || 0) + 1;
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
          const e = ctx.s.diagnostics[x] || (ctx.s.diagnostics[x] = { n: 0, firstTs: o.timestamp || null });
          e.n += 1;
        }
      }
      if (at.type === 'nested_memory') {
        const p = String(at.displayPath || at.path || '').replace(/\\/g, '/');
        const m = /(?:^|\/)\.claude\/rules\/([^/]+\.md)$/.exec(p);
        if (m) bump(ctx, o, m[1] ?? '', 'records');
      } else if (at.type === 'hook_additional_context') {
        const txt = Array.isArray(at.content) ? at.content.join('\n') : String(at.content || '');
        // one notice can name its rule twice - the notice is the event, not each mention
        const named = new Set([...txt.matchAll(/(?:\.claude|\.alfred[\\/]stack)[\\/]rules[\\/]([A-Za-z0-9._-]+\.md)/g)].map((x) => x[1] ?? ''));
        // the rule loader's block: one `## <name> (<path>)` heading per rule sent, a continued chunk not counted again
        const sent = new Set([...txt.matchAll(/^## ([A-Za-z0-9._-]+) \([^)\n]+\.md\)$/gm)].map((x) => `${x[1]}.md`));
        for (const r of named) if (!sent.has(r)) bump(ctx, o, r, 'shellNotices');
        for (const r of sent) bump(ctx, o, r, 'loaderBlocks');
      }
    }
  }
}

// the row's session facts: style markers, activity span, idle timing, version, model id, interrupts, cost-state, compaction metadata.
export function sessionRow(ctx: TranscriptContext, o: Row, raw: string): void {
  const style = styleMarkersOf();
  if (style.rule.some((m) => raw.includes(m))) ctx.s.styleRuleAttaches++;
  if (style.inject.some((m) => raw.includes(m))) ctx.s.styleInjections++;
  // The session's window is its ACTIVITY - a user, assistant, system or attachment row. A queued `/clear` 3h41m after
  // the last turn (a `queue-operation` row) stretched 'Session 5h 17m' and read the ledger as covering ~30% of it
  // (audit 2026-10-10, 5e550059); such a tail is kept apart and printed as idle.
  const lastBefore = ctx.s.lastTs;
  if (o.timestamp) {
    if (!ctx.s.anyFirstTs) ctx.s.anyFirstTs = o.timestamp;
    if (!ctx.s.anyLastTs || o.timestamp >= ctx.s.anyLastTs) { ctx.s.anyLastTs = o.timestamp; ctx.s.anyLastType = o.type || null; }
    if (ACTIVITY_ROW_TYPES.has(o.type)) { if (!ctx.s.firstTs) ctx.s.firstTs = o.timestamp; ctx.s.lastTs = o.timestamp; }
  }
  if (o.type === 'assistant' && !o.isSidechain && o.message && o.message.model !== '<synthetic>') {
    ctx.idleReplyTs = o.timestamp || null; ctx.idlePrompt = false; ctx.idleCommand = false; ctx.replySinceBoundary = true;
  } else if (o.type === 'user' && o.message) {
    const c = o.message.content;
    const first = typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
    if (localOnlyRow(o)) { if (/^\s*<local-command-std(?:out|err)>/.test(first)) ctx.idleCommand = false; }
    else if (/^\s*<command-(?:name|message)>/.test(first)) ctx.idleCommand = true;
    else ctx.idlePrompt = true;
  }
  if (isIdleNotice(o)) {
    const last = ctx.s.compactionEvents[ctx.s.compactionEvents.length - 1];
    if (last && last.ts && Math.abs(Date.parse(o.timestamp || '') - Date.parse(last.ts)) <= 30000) last.idle = true;
  }
  if (!ctx.s.ccVersion && o.version) ctx.s.ccVersion = o.version;
  // TWO records name the model, and they can DISAGREE: `cost-state.modelUsage` keys off the id
  // the billing rows carry, while the session's own reminder names the id it was STARTED on
  // (measured: a bundle whose cost-state said one tier and whose reminder said another - the
  // report picked the wrong window and judged the fresh-session gate against the wrong number).
  // Keep both and say which answered; the reminder is the session's own statement about itself.
  if (!ctx.s.modelIdReminder) {
    const mid = raw.match(/exact model ID is ([A-Za-z0-9._:@[\]-]+)/);
    if (mid) ctx.s.modelIdReminder = (mid[1] ?? '').replace(/[.,'"`]+$/, '');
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
      ctx.s.userInterrupts += 1;
      if (o.timestamp) ctx.s.lastInterruptTs = o.timestamp;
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
    if (think > ctx.s.thinkingTokens) ctx.s.thinkingTokens = think;
    for (const id of Object.keys(o.modelUsage)) if (!ctx.s.modelIdsFull.includes(id)) ctx.s.modelIdsFull.push(id);
    if (o.totalCostUSD != null && (ctx.s.totalCostUSD == null || o.totalCostUSD > ctx.s.totalCostUSD)) ctx.s.totalCostUSD = o.totalCostUSD;
    // The bill's own totals: the harness's post-turn recap call (`away_summary`) is billed and
    // written to no transcript row, so this is the only side that sees it.
    const cr = sum(ctx, o, 'cacheReadInputTokens');
    if (!ctx.s.costState || cr > ctx.s.costState.cacheRead) ctx.s.costState = { cacheRead: cr, cacheCreate: sum(ctx, o, 'cacheCreationInputTokens'), input: sum(ctx, o, 'inputTokens'), output: sum(ctx, o, 'outputTokens') };
  }
  if (o.compactMetadata) {
    ctx.compactMeta++;
    // The metadata was read and only a COUNT was printed - 738,247 dropped tokens and 4m02s of
    // wall clock discarded across one session's compactions, the single largest unexplained
    // number in several reports.
    const cm = o.compactMetadata;
    const pre = cm.preTokens ?? cm.preCompactTokens ?? null;
    const post = cm.postTokens ?? cm.postCompactTokens ?? null;
    ctx.s.compactionEvents.push({
      ts: o.timestamp || null,
      pre,
      post,
      dropped: pre != null && post != null ? pre - post : null,
      durationMs: cm.durationMs ?? cm.duration ?? null,
      trigger: cm.trigger || null,
      idle: cm.trigger === 'auto' && idleByTiming({ gapMs: Date.parse(o.timestamp || '') - (Number(cm.durationMs ?? cm.duration) || 0) - Date.parse(ctx.idleReplyTs || ''),
        promptSince: ctx.idlePrompt || ctx.idleCommand, preTokens: Number(pre), floor: idleFloor(process.env) }),
    });
    ctx.spanBeforeBoundary = lastBefore;
    ctx.replySinceBoundary = false;
    if (ctx.lastSkill) ctx.s.skillTimeline.push({ ts: o.timestamp || null, skill: null });
    ctx.lastSkill = null;
    openCompactionTracker(ctx, o.timestamp);
  }
}

// the row's slash commands and skill loads: compact summary, API errors, skill bodies, preloads, command markers.
export function commandRow(ctx: TranscriptContext, o: Row, raw: string): void {
  if (o.isCompactSummary) {
    ctx.compactSummary++;
    // a transcript generation with no boundary line: the summary is the only marker
    if (ctx.compactMeta === 0) openCompactionTracker(ctx, o.timestamp);
  }
  // Record the context level each API error fired at - reports guessed at causes when
  // errors clustered at high ctx (measured: 22 errors at ~200k ctx read as flakiness).
  if (o.isApiErrorMessage) { ctx.s.apiErrors++; ctx.s.apiErrorEvents.push({ ts: o.timestamp || null, ctx: ctx.prevCtx }); }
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
    ? (o.sourceToolUseID ? ctx.skillCallIds.get(o.sourceToolUseID) : (!ctx.slashPending && ctx.lastSkillResult)) || null
    : null;
  if (callSkill) {
    const body = loadedBodyOf(metaText);
    const dir = (/^Base directory for this skill:\s*(.*)/.exec(metaText) || [])[1] || null;
    if (body) ctx.s.loadedSkillBodies[callSkill] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: dir && dir.trim(), ts: o.timestamp || null, via: 'skill' };
    ctx.lastSkillResult = null;
  } else if (ctx.slashPending && o.type === 'user' && o.message) {
    const c = o.message.content;
    const txt = Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : typeof c === 'string' ? c : '';
    if (o.isMeta && /^Base directory for this skill:/.test(txt)) {
      const body = loadedBodyOf(txt);
      const dir = (/^Base directory for this skill:\s*(.*)/.exec(txt) || [])[1] || null;
      if (body) {
        ctx.s.loadedSkillBodies[ctx.slashPending.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: dir && dir.trim(), ts: o.timestamp || null, via: 'slash' };
        ctx.s.slashSkillRuns[ctx.slashPending.name] = true;
      }
      ctx.slashPending = null;
    } else if (o.isMeta && !o.isCompactSummary && txt.trim() && !/^\s*</.test(txt)) {
      // A COMMAND's expansion carries no `Base directory` line: `/alfred-code:update` loaded 63,950 chars as one isMeta
      // row and the vintage said no copy existed (audit 2026-10-10, 5e550061). The harness's own rows open with a tag.
      const body = loadedBodyOf(txt);
      if (body) ctx.s.loadedSkillBodies[ctx.slashPending.name] = { chars: body.length, headings: headingFingerprint(body), paras: paraFingerprint(body), path: null, ts: o.timestamp || null, via: 'command' };
      ctx.slashPending = null;
    } else if (!o.isMeta && !raw.includes('<command-name>')) ctx.slashPending = null;
  } else if (o.type === 'assistant') ctx.slashPending = null;
  if (o.type === 'assistant') ctx.lastSkillResult = null;
  if (o.type === 'user' && o.message && Array.isArray(o.message.content)) {
    for (const b of o.message.content) if (b && b.type === 'tool_result' && ctx.skillCallIds.has(b.tool_use_id)) ctx.lastSkillResult = ctx.skillCallIds.get(b.tool_use_id);
  }
  // A seat's frontmatter `skills:` arrive as isMeta rows spelled like a slash turn plus `<skill-format>true` - a
  // preload, never a command the session ran (audit 2026-10-10, 5e550059: six preloads scored 'slash command x1').
  const preloadRow = o.type === 'user' && o.isMeta && o.message && raw.includes('<command-name>') && raw.includes('<skill-format>true</skill-format>');
  if (preloadRow) {
    const c = o.message?.content;
    const own = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '';
    for (const m of own.matchAll(/<command-name>\s*\/?\s*([A-Za-z0-9_:-]+)\s*<\/command-name>/g)) {
      if (!((m[1] ?? '') in ctx.s.preloadedSkills)) ctx.s.preloadedSkills[m[1] ?? ''] = o.timestamp || null;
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
      ctx.s.commandInvocations[cmdName] = (ctx.s.commandInvocations[cmdName] || 0) + 1;
      ctx.slashPending = { name: cmdName };
      if (!ctx.s.commandFirstTs[cmdName]) ctx.s.commandFirstTs[cmdName] = o.timestamp || null;
      if (ctx.lastSkill) ctx.s.skillTimeline.push({ ts: o.timestamp || null, skill: null });
      ctx.lastSkill = null; // a new slash command ends the previous skill's carry-forward
      // A slash command opens a companion window too: a reference skill loaded in its
      // first messages serves the command, not a phase of its own (measured: a style
      // skill loaded by a command's step charged as a standalone run).
      // `/clear` is a harness reset, not a skill: opening a window for it parks the whole
      // session's real work under a phantom `clear` row and glues the genuine skills onto it
      // as companions (measured: 4 sessions, one with 62 of 71 messages mis-bucketed).
      ctx.activeInvoke = cmdName === 'clear' ? null : { skill: cmdName, msgs: 0 };
      if (cmdName === 'clear') ctx.stopFlowOpen = false;
      else if (FLOW_SKILL_RE.test(houseBare(cmdName))) ctx.stopFlowOpen = true;
      ctx.askSinceInvoke = false;
      // A mid-file /clear starts a new working window: raw first->last spans across it
      // read as a multi-day session at ~6% ledger coverage when the real work window was
      // ~89 min at ~96% (measured) - record the boundary so printers can show both.
      if (cmdName === 'clear' && o.timestamp) ctx.s.clearTs = o.timestamp;
      if (cmdName === 'clear') ctx.liveImgTok = 0;
    }
  }
}
