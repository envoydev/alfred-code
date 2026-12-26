// guard-stop-contract-solve-run.mts - what one transcript row says about a solve-task run: its start, its steps, its close, and the size and bug facts of its cycle.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Block, FlowFacts } from './guard-stop-contract-types.mts';
import { ANY_ANSWER_RE } from './guard-stop-contract-credentials-constants.mts';
import { AUTO_RUN_COMMAND_RE, COMPLETED_LINE_RE, FLOW_MARK_RE, PLAN_RE, REPRO_HEAD_RE, SAID_RE, START_PICK_RE } from './guard-stop-contract-solve-run-constants.mts';
import { askQuestionsOf } from './guard-stop-contract-io.mts';
import { cycleSourceFile } from './guard-stop-contract-machine.mts';
import { isTypedTurn, lineRow, resultText, rowText } from './guard-stop-contract-rows.mts';
import { INTERRUPT_ROW_RE, LOCAL_ONLY_ROW_RE, STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import { PROSE_FILE_RE } from './guard-stop-contract-work-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { logDir, pathName } from './guard-stop-contract-state.mts';
import { STRATEGY_SKILL_RE } from './guard-stop-contract-turn-constants.mts';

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
export const flowStateFile = (ctx: StopContractContext): string => `${logDir(ctx)}/guard-stop-flow-${pathName(ctx.payload.transcript_path || '')}`;

// A prompt the user typed (isTypedTurn), not a compaction summary or a harness prompt: what disarms the mark.
function typedPromptRow(ctx: StopContractContext, line: string): boolean {
  const o = lineRow(line);
  return o !== null && !o.isCompactSummary && !o.isSidechain && isTypedTurn(o) && !ctx.harnessPrompt(rowText(o));
}

// A file the no-strategy probe counts: inside the project, outside the temp tree (the session scratchpad included), and
// not prose or the stack's own state - a plan, a doc, `.claude/` or `.alfred/` (the post-close probe's own exclusions).
function probeSourceFile(ctx: StopContractContext, file: unknown) {
  const abs = path.resolve(String(file || ''));
  if (PROSE_FILE_RE.test(abs) || /(?:^|[\\/])(?:\.claude|\.alfred|docs|plans)[\\/]/.test(abs)) return false;
  const under = (dir: string | undefined) => { if (!dir) return false; const d = path.resolve(dir); return abs === d || abs.startsWith(d.endsWith(path.sep) ? d : d + path.sep); };
  const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return dir; } };
  const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd;
  if (root) return under(root) || under(real(root));
  const tmp = os.tmpdir();
  return !(under(tmp) || under(real(tmp)) || /^(?:\/private)?\/tmp\//.test(abs));
}

// True when the answer row of an AskUserQuestion carries a pick whose label starts 'Start /task-solve' (any plugin prefix, never -cross).
function startPick(line: string): boolean {
  try {
    const c = JSON.parse(line).message.content;
    return Array.isArray(c) && c.some((b: Block | null) => !!b && b.type === 'tool_result' && /^\s*Your questions have been answered:/.test(resultText(b))
      && START_PICK_RE.test(resultText(b)));
  } catch { return false; }
}
export function flowLine(ctx: StopContractContext, line: string, at: number, state: FlowFacts): void {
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
  else if (typedRow && AUTO_RUN_COMMAND_RE.test(line)) state.autoCmd = Boolean(ctx.modeFlagsOf(rowText(lineRow(line))).request);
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
    if (!STOP_FEEDBACK_RE.test(text) && !INTERRUPT_ROW_RE.test(text) && !LOCAL_ONLY_ROW_RE.test(text)) state.typedAt = at;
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
        if (b.name === 'Skill' && state.strategyAt < 0 && STRATEGY_SKILL_RE.test(String(input.skill || ''))) state.strategyAt = at;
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
