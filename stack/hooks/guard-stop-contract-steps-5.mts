// guard-stop-contract-steps-5.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import type { Block, FlowFacts, Payload, Prelude } from './guard-stop-contract-types.mts';
import { askQuestionsOf, readTail } from './guard-stop-contract-io.mts';
import { ANY_ANSWER_RE, asksForQuestions } from './guard-stop-contract-credentials.mts';
import { INTERRUPT_ROW_RE, LOCAL_ONLY_ROW_RE, PROSE_FILE_RE, SKIPPED_CALL_RE, cycleSourceFile, isTypedTurn, lineRow, localOutput, queuedPrompt, resultText, rowText, typedText } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { declinedHookAsk, ledgerRow } from './guard-stop-contract-steps-1.mts';
import { probeSourceFile, askFixedFile, commitGateReader, typedStopSinceStamp, runStoppedNow } from './guard-stop-contract-steps-4.mts';
import { walkBack } from './guard-stop-contract-steps-2.mts';
const require = createRequire(import.meta.url);

// Removes this session's run marker when the user typed a stop since it was written (typedStopSinceStamp), whatever they typed
// after the stop; true once the marker is gone. The stamp and the saved auto_run switch stay: only the user's mode command
// changes them. A typed /task-solve later writes a newer marker, so the run it starts is held again. A marker time that is 0
// or unread is no time to read from: no stop, and the hold stays.
export function endRunOnTypedStop(ctx: StopContractContext, input: Payload, marker: string | null, markerMs: number) {
  if (input.agent_id || !marker || !(markerMs > 0) || !typedStopSinceStamp(ctx, markerMs)) return false;
  try { fs.rmSync(marker, { force: true }); } catch { /* a marker that will not go keeps the hold and its cap */ }
  if (fs.existsSync(marker)) return false;
  ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-run-stopped', detail: { marker },
    reason: 'auto-run: the user typed a stop - the hook removed the run marker; auto-run stays on until /alfred-code:mode:auto-run off' });
  return true;
}

export function settleAskFixed(ctx: StopContractContext) {
  const ASKFIXED_DENIED_RE = /alfred-code layer-table gate|PreToolUse:AskUserQuestion hook (?:error|blocking error)|hook blocked|Blocked: /;
  const file = askFixedFile(ctx);
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  // a torn line is dropped alone, so the rows beside it still settle
  const pending = text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const results: Record<string, ReturnType<Prelude['toolResultOf']>> = {};
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    for (const x of pending) {
      const found = x && x.id ? pre.toolResultOf(ctx.payload.transcript_path, x.id, { tailBytes: 4 * 1024 * 1024 }) : null;
      if (found && found.found) results[x.id] = found;
    }
  } catch { /* unreadable: every row waits, or ages out */ }
  const keep = [];
  for (const x of pending) {
    if (!x || !x.row) continue;
    const settled = x.id in results ? results[x.id] : undefined;
    if (settled) { if (!ASKFIXED_DENIED_RE.test(settled.text ?? '') && !declinedHookAsk(ctx, x.id, settled)) ledgerRow(ctx, { ...x.row, tool_use_id: x.id }); }
    else if (Date.now() - Number(x.at || 0) > 24 * 3600 * 1000) ledgerRow(ctx, { ...x.row, tool_use_id: x.id, settled: 'aged' });
    else keep.push(x);
  }
  try { if (keep.length) fs.writeFileSync(file, keep.map((x) => JSON.stringify(x)).join('\n') + '\n'); else fs.rmSync(file, { force: true }); } catch { /* the next run settles it */ }
}

// How long this session has been open, and the longest IDLE gap inside its tail - both in hours,
// both read from the transcript's own `timestamp` rows so a clock skew or a paused machine cannot
// invent one. The newest row is 'now': a wall-clock read would make the number depend on when the
// hook happened to run.
export function sessionClock(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return { spanH: 0, gapH: 0 };
    const size = fs.statSync(p).size;
    const head = Buffer.alloc(Math.min(size, 64 * 1024));
    const start = Math.max(0, size - 256 * 1024);
    const tailBuf = Buffer.alloc(size - start);
    const fd = fs.openSync(p, 'r');
    try {
      fs.readSync(fd, head, 0, head.length, 0);
      fs.readSync(fd, tailBuf, 0, tailBuf.length, start);
    } finally { fs.closeSync(fd); }
    const at = (line: string) => {
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(line);
      const t = m ? Date.parse(m[1] ?? '') : NaN;
      return Number.isNaN(t) ? null : t;
    };
    let first = null;
    for (const line of head.toString('utf8').split('\n')) { const t = at(line); if (t) { first = t; break; } }
    let prev = null; let gap = 0; let last = null;
    for (const line of tailBuf.toString('utf8').split('\n')) {
      const t = at(line);
      if (!t) continue;
      if (prev && t - prev > gap) gap = t - prev;
      prev = t; last = t;
    }
    const H = 3600 * 1000;
    return { spanH: first && last && last > first ? (last - first) / H : 0, gapH: gap / H };
  } catch {
    return { spanH: 0, gapH: 0 };   // unreadable clock - this route simply does not fire
  }
}

// The assistant prose written in THIS turn, before the ask now being made: every text block after
// the last typed user row - a surface no Stop hook reaches, because the message it belongs to ends on
// a tool call.
export function turnProseBeforeAsk(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return '';
    const lines = readTail(p, 256 * 1024).text.split('\n');
    const out = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawLine = lines[i] ?? '';
      if (!rawLine.trim()) continue;
      let o;
      try { o = JSON.parse(rawLine); } catch { continue; }
      if (!o || !o.message) continue;
      if (o.type === 'user' && isTypedTurn(o)) break;   // the turn boundary
      if (o.type === 'assistant' && Array.isArray(o.message.content)) {
        out.unshift(o.message.content.filter((b: Block | null): b is Block => !!b && b.type === 'text').map((b: Block) => b.text || '').join('\n'));
      }
    }
    // Fenced spans are payload, not prose - the same rule the Stop branch applies to a close.
    return out.join('\n').replace(/```[\s\S]*?```/g, ' ');
  } catch {
    return '';
  }
}

// Is this ask a stop inside a solve-task cycle? The transcript-local proof: the flow was invoked in this session, by
// its slash marker in a typed user row or as a Skill call. A session that never ran the flow is never asked for the
// flow's stamp. The marker sits at the transcript's HEAD - a slash cycle's first stop arrives 0.5-3MB after it (session
// start attachments alone reach 450KB) - so the 256KB tail this read until 2.3.0 judged 0 of N stops in every long
// cycle (audit 2026-10-10 C01: 17 sessions, e.g. 0 of 12 in 5e550019, 0 of 11 in 5e550118). The whole transcript is
// read ONCE and the answer kept per session (a `guard-stop-flow-*` file, swept with the hook's other state): the scan
// records how far it read, so the next ask reads only the rows appended since. The same pass keeps where the newest
// plan `Completed:` stamp was written and whether a typed prompt followed it - a NEW cycle opened in a chat that
// already finished one (audit 2026-10-10 C08, 5e550064: cycle 2's first ask carried no fresh-session option and its
// design ran in-chat at 362-384k, ~2.0M avoidable; the user took the resume the moment it was offered).
// (Every pattern is built in a function, not a top-level const: the ask branch of the command file runs before a const this far
// down exists.)
export function flowStateFile(ctx: StopContractContext) {
  const key = String(ctx.payload.transcript_path || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-flow-${key}`;
}

// A prompt the user typed (isTypedTurn), not a compaction summary or a harness prompt: what disarms the mark.
function typedPromptRow(ctx: StopContractContext, line: string): boolean {
  const o = lineRow(line);
  return o !== null && !o.isCompactSummary && !o.isSidechain && isTypedTurn(o) && !ctx.harnessPrompt(rowText(o));
}

// The newest prompt the user typed, mid-run messages included (typedText), and what names its row (its id, else its time),
// read back through walkBack; both '' where there is none or it cannot be read.
function newestPrompt(ctx: StopContractContext, passFeedback: boolean): { key: string; text: string } {
  try {
    return walkBack(ctx, () => {
      // read newest first: a command's row followed by its own output is a local command (/model), and no prompt
      let output = false;
      return (o) => {
        if (localOutput(o)) { output = true; return undefined; }
        const text = typedText(o, ctx.harnessPrompt);
        if (text === null || LOCAL_ONLY_ROW_RE.test(text)) return undefined;
        const local = output && /^\s*<command-(?:name|message)>/.test(text);
        output = false;
        return local || (passFeedback && /^\s*Stop hook feedback:/.test(text)) ? undefined : { key: String(o.uuid || o.timestamp || ''), text };
      };
    }, { key: '', text: '' });
  } catch { return { key: '', text: '' }; }
}

export function newestTypedPrompt(ctx: StopContractContext) {
  return newestPrompt(ctx, false).text;
}

// The same prompt with a hold's own 'Stop hook feedback:' row passed over: the away hold counts per typed prompt, and a
// feedback row taken for one would start the count again at every hold.
export function newestUserPrompt(ctx: StopContractContext): { key: string; text: string } {
  return newestPrompt(ctx, true);
}

// The newest typed prompt asks to be asked (asksForQuestions): read once per run. An unread prompt is no wish.
export function askedFor(ctx: StopContractContext): boolean {
  if (ctx.askedForMemo === undefined) {
    // past a hold's own feedback row, which is no prompt of theirs
    try { ctx.askedForMemo = asksForQuestions(newestUserPrompt(ctx).text); } catch { ctx.askedForMemo = false; }
  }
  return ctx.askedForMemo;
}

// A live auto-run stamp for this session, no typed stop, no plugin walk and no wish to be asked: the Stop holds then say
// decide or park, never ask (D1.3). Read once per run.
export function autoHolds(ctx: StopContractContext): boolean {
  if (ctx.autoHoldsMemo === undefined) {
    const stamp = ctx.payload.agent_id ? null : ctx.stampOf(ctx.payload);
    ctx.autoHoldsMemo = !!(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first))
      && !runStoppedNow(ctx, ctx.payload) && !ctx.pluginWalk(ctx.payload) && !askedFor(ctx);
  }
  return ctx.autoHoldsMemo;
}

// True when the newest thing of the user's side is their stop of the turn: the interrupt row, or the result a stopped task
// leaves for a call it skipped. A later typed or queued message is newer and ends it.
export function interruptedLast(ctx: StopContractContext): boolean {
  try {
    return walkBack(ctx, () => (o) => {
      if (queuedPrompt(o) !== null) return false;
      if (!o || o.type !== 'user' || !o.message || o.isMeta || o.isSidechain || o.isCompactSummary) return undefined;
      const c = o.message.content;
      // the interrupt words are the user's row alone: a tool result may quote them out of a file
      const results = Array.isArray(c) ? c.filter((b: Block | null) => b?.type === 'tool_result').map((b: Block) => resultText(b)) : [];
      return INTERRUPT_ROW_RE.test(rowText(o)) || [rowText(o), ...results].some((t) => SKIPPED_CALL_RE.test(t));
    }, false);
  } catch { return false; }
}

// The words of the newest turn as the commit gate reads it (typedRowText), for the consent read: '' when there is none.
export function newestConsentText(ctx: StopContractContext): string {
  try {
    const gate = commitGateReader();
    return walkBack(ctx, () => (o) => {
      let text = queuedPrompt(o);
      if (text === null) {
        if (!o || o.type !== 'user' || !o.message || o.isCompactSummary || o.isSidechain || o.isMeta) return undefined;
        text = gate.typedRowText(o.message.content);
      }
      const origin = (o.origin as { kind?: unknown } | undefined)?.kind;   // a queued row carries its own on the attachment, `human` already
      return text === null ? undefined : gate.consentSaid(text, ctx.harnessPrompt(text), origin)?.words;
    }, '', (line) => (gate.unreadTypedLine(line) ? '' : undefined));
  } catch { return ''; }
}

// True when the answer row of an AskUserQuestion carries a pick whose label starts 'Start /task-solve' (any plugin prefix, never -cross).
function startPick(line: string): boolean {
  try {
    const c = JSON.parse(line).message.content;
    return Array.isArray(c) && c.some((b: Block | null) => !!b && b.type === 'tool_result' && /^\s*Your questions have been answered:/.test(resultText(b))
      && /"="Start\s+\/(?:[a-z0-9-]+:)?(?:alfred-)?task-solve(?![\w-])/.test(resultText(b)));
  } catch { return false; }
}

export function flowLine(ctx: StopContractContext, line: string, at: number, state: FlowFacts): void {
  const FLOW_MARK_RE = /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?task-solve(?:-cross)?\s*<\/command-name>|"skill"\s*:\s*"[^"]*task-solve(?:-cross)?"/;
  const isUser = /"type"\s*:\s*"user"/.test(line);
  const isAssistant = !isUser && /"type"\s*:\s*"assistant"/.test(line);
  // The one flow-end rule (hook-prelude.mts flowEndStep), before this row can open a run: a prompt typed after the run's close
  // ends it, so a later reply owes no solve-task fields (card item 7, a field session: four holds on answers to plain questions).
  if (isAssistant || (isUser && !line.includes('"tool_result"'))) {
    const row = lineRow(line);
    const step = row ? ctx.flowEndStep(state.endTrack, row) : '';
    if (step === 'end') { state.flowEndPrev = state.flowEndedAt; state.flowEndedAt = at; }
    else if (step === 'undo') state.flowEndedAt = state.flowEndPrev;
  }
  const m = FLOW_MARK_RE.exec(line);
  // A marker quoted in a tool result (a `sed` over a test file, a transcript dump) is not a run.
  const marked = m !== null && (m[0].startsWith('<') ? isUser && !line.includes('"tool_result"') : isAssistant && line.includes('"tool_use"'));
  if (m && marked) {
    state.flow = true;
    state.flowAt = at;
    state.cross = /task-solve-cross/.test(m[0]);
    state.typedAt = -1;   // the run began at the prompt before this mark, so no later typed prompt is on record (W2.2)
  }
  // A /mode-auto-run code change follows the installed solve flow by reading it (Claude Code refuses the model's own call of
  // a disable-model-invocation skill): the first Read of a task-solve SKILL.md after a typed /mode-auto-run row WITH a
  // request opens a run (M1: an empty or flag-only line runs nothing), and the next typed prompt disarms it. Only the first
  // read - the re-read after a compaction keeps the cycle's start - and never without that row, so a session editing the
  // skill's source marks nothing.
  const typedRow = isUser && !line.includes('"tool_result"');
  // A 'Start /task-solve' pick on habits-execution-strategy's ask runs the flow in this chat by the same Read, so the answer arms
  // it as a typed /mode-auto-run request does (the cross command stays the user's to type). A row that will not parse arms nothing.
  if (isUser && !state.autoCmd && line.includes('have been answered') && startPick(line)) state.autoCmd = true;
  else if (typedRow && /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?mode-auto-run\s*<\/command-name>/.test(line)) state.autoCmd = Boolean(ctx.modeFlagsOf(rowText(lineRow(line))).request);
  else if (state.autoCmd && typedRow && typedPromptRow(ctx, line)) state.autoCmd = false;
  else if (state.autoCmd && isAssistant && line.includes('"tool_use"') && /"name"\s*:\s*"Read"/.test(line)
    && /[\\/]+skills[\\/]+(?:alfred-)?task-solve[\\/]+SKILL\.md"/.test(line)) {
    state.flow = true;
    state.flowAt = at;
    state.cross = false;
    state.autoCmd = false;
    state.typedAt = -1;
  }
  // W2.2: where the newest prompt the user typed sits, so a later close can tell whether a solve-task step ran since it. A Stop
  // hook's feedback row, an interrupt note and a `!` line or local command's rows are no prompt. The run's own start prompt is
  // reset above, never recorded here.
  if (typedRow && !marked && typedPromptRow(ctx, line)) {
    const text = rowText(lineRow(line));
    if (!/^\s*Stop hook feedback:/.test(text) && !INTERRUPT_ROW_RE.test(text) && !LOCAL_ONLY_ROW_RE.test(text)) state.typedAt = at;
  }
  // The no-strategy probe's facts (audit 2026-10-11, session 5e550015): where the session first edited, the first two
  // files it edited, and where it first loaded habits-execution-strategy - read across the whole transcript once, like
  // the rest of this state (its 17.7MB of screenshots put the edits far past any tail).
  if (isAssistant && line.includes('"tool_use"') && /"name"\s*:\s*"(?:Write|Edit|MultiEdit|NotebookEdit|Skill)"/.test(line)
      && (state.editFiles.length < 2 || state.strategyAt < 0)) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (!b || b.type !== 'tool_use') continue;
        const input = b.input || {};
        if (b.name === 'Skill' && state.strategyAt < 0 && /(?:^|:)(?:alfred-)?habits-execution-strategy$/.test(String(input.skill || ''))) state.strategyAt = at;
        const file = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name) ? String(input.file_path || input.notebook_path || '') : '';
        if (!file || !probeSourceFile(ctx, file)) continue;
        if (state.firstEditAt < 0) state.firstEditAt = at;
        if (state.editFiles.length < 2 && !state.editFiles.includes(file)) state.editFiles.push(file);
      }
    } catch { /* a cut row */ }
  }
  // Where a flow STEP's Skill call sits (the review of 2026-11-03): new scope after `Completed:` re-enters at step 1
  // through task-design (task-solve SKILL.md), never task-solve itself, so a step call after the typed turn re-arms
  // the stop notes (flowFieldNotes) as the flow's own marker does.
  if (isAssistant && line.includes('"tool_use"') && /task-(?:design|verify-plan|implement|verify-code)/.test(line)) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (b && b.type === 'tool_use' && b.name === 'Skill' && /(?:^|:)(?:alfred-)?task-(?:design|verify-plan|implement|verify-code)$/.test(String((b.input || {}).skill || ''))) state.stepAt = at;
      }
    } catch { /* a cut row */ }
  }
  // Where this cycle's plan gate ran - its approval quotes the gate's `Passes:` line (flowReceiptsOwed).
  if (isAssistant && line.includes('task-verify-plan') && line.includes('"tool_use"')) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (b && b.type === 'tool_use' && b.name === 'Skill' && /(?:^|:)(?:alfred-)?task-verify-plan$/.test(String((b.input || {}).skill || ''))) state.verifyPlanAt = at;
      }
    } catch { /* a cut row */ }
  }
  cycleFacts(ctx, line, at, state, isUser, isAssistant);
  // A plan read back with its `Approved:` stamp before the first source edit: the mode was chosen when it was approved,
  // in this session or an earlier one (a resumed step-4 session, 5e550062 / 5e550131 - audit 2026-10-20 C08).
  if (state.approvedReadAt < 0 && isUser && line.includes('"tool_result"') && line.includes('Approved')) {
    try {
      const o = JSON.parse(line);
      const text = (Array.isArray(o.message.content) ? o.message.content : []).filter((c: Block | null): c is Block => !!c && c.type === 'tool_result')
        .map((c: Block) => (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: Block | null) => (x && x.text) || '').join('\n') : '')).join('\n');
      if (/(?:^|\n)\s*(?:\d+[\t→]\s*)?[-*]?\s*\**Approved\**\s*:/.test(text)) state.approvedReadAt = at;
    } catch { /* a cut row */ }
  }
  // Where the newest ANSWERED ask sits: the first stop is the ask with no answer since the newest marker, and the close
  // the one with none since the plan's Completed stamp (audit 2026-10-10, the T4 cross-track receipts).
  if (isUser && line.includes('"tool_result"') && ANY_ANSWER_RE.test(line)) state.askAt = at;
  // ...and where the newest REJECTED ask sits (ANY_ANSWER_RE reads answers and declines only): the user's rejection of an
  // AskUserQuestion, its result keyed by the ask's own id, since an Edit's rejection reads the same words.
  if (isAssistant && line.includes('"tool_use"') && /"name"\s*:\s*"(?:Agent|Task)"/.test(line)) state.agentAt = at;
  if (isAssistant && line.includes('"AskUserQuestion"') && line.includes('"tool_use"')) {
    try { for (const b of JSON.parse(line).message.content || []) if (b && b.type === 'tool_use' && b.name === 'AskUserQuestion') state.lastAskId = String(b.id || ''); } catch { /* a cut row */ }
  }
  if (isUser && state.lastAskId && line.includes('tool use was rejected') && line.includes(state.lastAskId)) {
    try {
      const c = JSON.parse(line).message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && b.tool_use_id === state.lastAskId && /\btool use was rejected\b/.test(resultText(b)))) state.rejectAt = at;
    } catch { /* a cut row */ }
  }
  // PF1 (spec 6, R23/R24): a plan folder closes through the script - the engine's own `complete ok` line in the result of
  // the call that ran `complete`, never an echo of those words, a read of a file holding them or a refused complete.
  if (isAssistant && line.includes('"tool_use"') && line.includes('plan-status') && /"name"\s*:\s*"(?:Bash|PowerShell|Monitor)"/.test(line)) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (b && b.type === 'tool_use' && /^(?:Bash|PowerShell|Monitor)$/.test(b.name)
          && /plan-status\.js["']?\s+complete\b/.test(String((b.input || {}).command || ''))) state.completeCall = String(b.id || '');
      }
    } catch { /* a cut row */ }
  }
  if (isUser && line.includes('"tool_result"') && line.includes('plan-status:')) {
    try {
      for (const c of JSON.parse(line).message.content || []) {
        if (!c || c.type !== 'tool_result') continue;
        const text = resultText(c);
        const closed = state.completeCall && c.tool_use_id === state.completeCall
          ? /(?:^|\n)plan-status: complete ok - plan ([^\s(]+) \(([^)\r\n]+)\)\r?(?:\n|$)/.exec(text) : null;
        if (closed) {
          const rel = (closed[2] ?? '').replace(/\\/g, '/').replace(/\/*$/, '/');
          Object.assign(state, { completed: at, typedAfter: false, typedAfterAt: -1, completedPlan: `${rel}${closed[1]}.md`, planAfter: false, editAfterAt: -1, editAfterFile: null });
        }
        // R25: a plan the engine reports closed - its line 1 and a `Completed:` line in one result
        const named = /(?:^|\n)plan-status: [a-z-]+(?: ok)? - (?:nothing to change - )?plan ([^\s(]+) \(/.exec(text);
        if (named && /(?:^|\n)Completed: \S/.test(text) && !state.closedPlans.includes(named[1] ?? '')) state.closedPlans = [...state.closedPlans, named[1] ?? ''].slice(-20);
      }
    } catch { /* a cut row */ }
  }
  // PF1 flat plan - until 4.0.0: a single-file plan closes on its own `Completed:` write.
  // Either separator: a Windows file_path reads `plans\\` in the raw row and `plans\` parsed (gate, Windows leg, 2026-10-11).
  if (isAssistant && line.includes('Completed:') && /plans[\\/]/.test(line) && line.includes('"tool_use"')) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (!b || b.type !== 'tool_use') continue;
        const input = b.input || {};
        const target = String(input.file_path || input.notebook_path || input.command || '');
        const body = [input.content, input.new_string, input.command, ...(Array.isArray(input.edits) ? input.edits.map((e: { new_string?: unknown } | null) => e && e.new_string) : [])].join('\n');
        if (/(?:^|[\\/])plans[\\/]/.test(target) && /(?:^|\n)\s*[-*]?\s*\**Completed:/.test(body)) {
          Object.assign(state, { completed: at, typedAfter: false, typedAfterAt: -1, completedPlan: input.file_path || null, planAfter: false, editAfterAt: -1, editAfterFile: null });
        }
      }
    } catch { /* a cut row */ }
  } else if (isUser && state.completed !== null && !line.includes('"tool_result"')) {
    try {
      const o = JSON.parse(line);
      if (o.message && isTypedTurn(o) && !o.isCompactSummary
        && !/^\s*(?:<(?:local-command-stdout|local-command-caveat|task-notification)>|Stop hook feedback:)/.test(rowText(o))) {
        if (!state.typedAfter) state.typedAfterAt = at;
        state.typedAfter = true;
      }
    } catch { /* a cut row */ }
  } else if (isAssistant && state.completed !== null && state.typedAfter && line.includes('"tool_use"') && /"name"\s*:\s*"(?:Write|Edit|MultiEdit|NotebookEdit)"/.test(line)) {
    // NEW SCOPE after a finished cycle (audit 2026-10-10, T4 cross-track: 5e550040 edited source after its plan's
    // `Completed:` stamp with no new plan; 5e550140 opened one). A new plan file, or the first source edit, after the
    // stamp and a typed prompt - the Stop probe logs the edit that no plan covers, once per stamp.
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (!b || b.type !== 'tool_use' || !/^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name)) continue;
        const file = String((b.input && (b.input.file_path || b.input.notebook_path)) || '');
        const fwd = file.replace(/\\/g, '/');
        const closedMd = state.completedPlan ? String(state.completedPlan).replace(/\\/g, '/') : null;
        const isClosedPlan = !!closedMd && (fwd === closedMd || fwd.endsWith(`/${closedMd}`));
        if (/(?:^|[\\/])plans[\\/]/.test(file) && !isClosedPlan) state.planAfter = true;
        else if (state.editAfterAt < 0 && file && !PROSE_FILE_RE.test(file) && !/(?:^|[\\/])(?:\.claude|\.alfred|docs)[\\/]/.test(file)) {
          state.editAfterAt = at;
          state.editAfterFile = file.split(/[\\/]/).pop() ?? null;
        }
      }
    } catch { /* a cut row */ }
  }
}

// The CYCLE'S SIZE AND BUG FACTS (audit 2026-10-20 C37), read from the transcript, never from the stop's own wording:
// - the size the model stated (`Size: <x>` in its text or an ask, the newest), the `size floor:` and `bug: yes|no`
//   lines spec-check printed into a tool result, and a `size check: raise to standard` from its re-check;
// - where the standard row's own steps ran (a task-design / verify-plan / implement load), where a plan file was read
//   or written, and where the newest source edit landed - a close comes after the build;
// - where a plan carrying a `## Repro` section was read or written: a resumed bug cycle runs no spec-check (5e550011
//   resumed from such a plan at step 6, and no stop of its 15 said whether the reported error was matched).
function cycleFacts(ctx: StopContractContext, line: string, at: number, state: FlowFacts, isUser: boolean, isAssistant: boolean): void {
  const SAID_RE = /\bSize\**\s*:\s*\**\s*(trivial|small|standard|cross)\b/gi;
  const REPRO_HEAD_RE = /(?:^|\n)[ \t]*(?:\d+[\t→:][ \t]*)?#{2,4}[ \t]*Repro(?:duction)?\b/i;
  // a CLOSED plan owes no Repro (2026-11-10): its Completed line, prefix- and bold-tolerant as the Read readers are
  const COMPLETED_LINE_RE = /(?:^|\n)[ \t]*(?:\d+[\t→:][ \t]*)?[-*]?\s*\**Completed:/;
  // a file directly under plans/ (PF1 flat plan - until 4.0.0) or a plan folder's <id>/<id>.md
  const PLAN_RE = /(?:^|[\\/])plans[\\/](?:([^\\/]+)[\\/]\1\.md|[^\\/]+)$/;
  if (isAssistant && /Size\**\s*:\s*\**\s*(?:trivial|small|standard|cross)/i.test(line)) {
    try {
      const said = (JSON.parse(line).message.content || []).flatMap((b: Block | null) => (!b ? []
        : b.type === 'text' ? [String(b.text || '')]
          : b.type === 'tool_use' && b.name === 'AskUserQuestion' ? askQuestionsOf(b.input).flatMap((q) => (q ? [String(q.question || ''), ...(q.options || []).map((o) => `${(o && o.label) || ''} ${(o && o.description) || ''}`)] : []))
            : [])).join('\n');
      const m = [...said.matchAll(SAID_RE)].pop();
      if (m) state.sizeSaid = { size: (m[1] ?? '').toLowerCase(), at };
    } catch { /* a cut row */ }
  }
  if (isUser && line.includes('"tool_result"') && (line.includes('size floor:') || line.includes('size check: raise') || line.includes('Repro'))) {
    try {
      const o = JSON.parse(line);
      const text = (Array.isArray(o.message.content) ? o.message.content : []).filter((c: Block | null): c is Block => !!c && c.type === 'tool_result')
        .map((c: Block) => (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: Block | null) => (x && x.text) || '').join('\n') : '')).join('\n');
      // spec-check's own lines open a line of their own; a read of its source or tests carries a line-number prefix
      const floor = /(?:^|\n)size floor: (trivial|small|standard)\b/.exec(text);
      if (floor) state.sizeFloor = { size: floor[1] ?? '', at };
      const bug = /(?:^|\n)bug: (yes|no)\b/.exec(text);
      if (floor && bug) state.bugSaid = { yes: bug[1] === 'yes', at };
      if (/(?:^|\n)size check: raise to standard\b/.test(text)) state.sizeRaisedAt = at;
      // R25: the Markdown of a plan the script reported closed owes no Repro
      if (REPRO_HEAD_RE.test(text) && !COMPLETED_LINE_RE.test(text) && !(state.planTouched && state.closedPlans.includes(state.planTouched))) state.reproPlanAt = at;
    } catch { /* a cut row */ }
  }
  if (isAssistant && line.includes('"tool_use"') && /"name"\s*:\s*"(?:Write|Edit|MultiEdit|NotebookEdit|Read|Skill)"/.test(line)) {
    try {
      for (const b of JSON.parse(line).message.content || []) {
        if (!b || b.type !== 'tool_use') continue;
        const input = b.input || {};
        if (b.name === 'Skill') {
          if (/(?:^|:)(?:alfred-)?task-(?:design|verify-plan|implement)$/.test(String(input.skill || ''))) state.standardAt = at;
          continue;
        }
        const file = String(input.file_path || input.notebook_path || '');
        const planHit = PLAN_RE.exec(file);
        if (planHit) {
          state.planAt = at;
          state.planTouched = planHit[1] || '';
          const body = [input.content, input.new_string, ...(Array.isArray(input.edits) ? input.edits.map((e: { new_string?: unknown } | null) => e && e.new_string) : [])].join('\n');
          if (b.name !== 'Read') state.planWriteAt = at;
          if (b.name !== 'Read' && REPRO_HEAD_RE.test(body) && !COMPLETED_LINE_RE.test(body)) state.reproPlanAt = at;
        } else if (b.name !== 'Read' && file && cycleSourceFile(file)) state.editAt = at;
      }
    } catch { /* a cut row */ }
  }
}
