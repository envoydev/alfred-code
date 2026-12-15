// Three routes into ONE decision: a DELIBERATE orchestration run - a capture, a loop, a solve
// flow - must start in a session that is not already carrying a finished run's history.
//   PreToolUse (Skill)      - the run arrives as a Skill call. Blocks it (blockCall below).
//   UserPromptExpansion     - the run arrives as a SLASH COMMAND, which emits NO Skill event at
//                             all: measured 4 of 4 runs slash-injected, ZERO Skill tool_use events
//                             in 45 messages, two captures entered at 150k and 164k, both ungated.
//                             The event fires exactly on a typed command and names it
//                             (`command_name`), and its matcher lists the orchestration commands, so
//                             no ordinary prompt spawns this hook (2.1.5 M14 - it was UserPromptSubmit,
//                             which fired on every prompt and parsed a `<command-name>` marker, missing
//                             one typed with a leading space). This route INJECTS the ask; it never
//                             blocks, because a blocked expansion shows its reason to the user only -
//                             the run would be lost and the model would never learn why. Every typed
//                             task-* / capture-* / loop-* / issue-* command also gets the MODE BANNER
//                             (auto-mode ON or OFF, and how the session meets a full context).
//   SessionStart (compact)  - the harness has just auto-compacted, which is PROOF the session
//                             reached the ceiling the gate exists for (the harness's own compaction
//                             point, which moves with the window), at a moment a Stop may never come (measured: 23m27s /
//                             277 messages / +178k ctx, zero Stop events; and a conforming
//                             solve-task run emits zero Stops BY DESIGN). Injects, cannot block. The rule existed as
// prose in the generated capabilities rule and lost every time it was tested: measured across 4
// sessions, one of which NAMED the fresh-session need in its own text ('a fresh session is the
// right home for a loop like this') and then ran the loop anyway, to 380k tokens per message.
// Same step run fresh in the next session cost 134k. This is that rule mechanized.
//   UserPromptSubmit        - the mode prompt (modePrompt: a mode command switching its mode for the session, a retired
//                             flag's pointer, the takeover notice; any other typed prompt is input to the run - the
//                             user's ruling of 2026-10-15), else the idle-gap offer (audit 2026-10-10 C09): the prompt ending a
//                             gap past the clock route's hours injects the offer once per gap. It runs beside the
//                             two other prompt hooks, in parallel, and reads one 1MB tail; it never judges a command.
// A review of the code starting on the Skill, Agent or expansion route also takes the REVIEW SNAPSHOT the commit guard
// reads (below), whatever the fresh-session decision is.
//
// The incoming skill must be one of the orchestration entry points below - everything else passes -
// and then EITHER trigger is enough: the session's context is already past the threshold, or - on
// the slash route only - this session has already made one typed run (see priorOrchestrationRun
// below, which is what reaches the chained case the size trigger structurally cannot).
// A block goes through blockCall: hook-prelude.mts askOrBlock asks, or denies where nobody can answer, and the hook
// exits 2 only on a Cursor deny or park, or with no prelude; every other exit it makes is 0. Fail-open on anything unparseable.
import { createHash } from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import nodePath from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { lastUsage, firstExpansion, BANNER_RE, modeBanner, standingHere, standingFile, lasts, solveFlowLine, acwIgnoredNote, sweepOffers, compactNoteFile, sizeOfferedAt, sizeOfferAnswered, REOFFER_GROWTH, chainedOfferSpent, priorOrchestrationRun, chainedOfferFile, recordSizeOffer, sizeOfferFile } from './guard-fresh-session-start-banner.mts';
import { ENTRY_FILE, docsRootEnv, FILES_SHOWN, COMPACT_STATE, permissionModeLine } from './guard-fresh-session-start-base.mts';
import { blockCall, ledgerRow } from './guard-fresh-session-start-block.mts';
import { flowStamps, sessionWrites, activeFlow, skillHeads, autoModeStart, gatedStepHold, compactPointer, boundaryPreTokens } from './guard-fresh-session-start-flow.mts';
import { compactHoldFile, armAskGap, compactHold, armTick, idleGapOffer, UNATTENDED_SKIP } from './guard-fresh-session-start-hold.mts';
import { modePrompt, livePlan, AUTO_SELF_RE } from './guard-fresh-session-start-mode.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import { planCall, planStatusEngine, askGapArm, tickCall, humanTurn, paysAt } from './guard-fresh-session-start-ticks.mts';
import type { Prelude, Fresh } from './guard-fresh-session-start-types.mts';
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
guardFreshSessionStartState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
guardFreshSessionStartState.unattended = () => false;
// hook-prelude.mts harnessPrompt - a prompt the harness wrote (a task notice, a command's output, a seat's hand-back).
guardFreshSessionStartState.harnessPrompt = (prompt) => /^\s*<(?:task-notification|local-command-stdout|local-command-caveat)>/.test(String(prompt || ''));
// hook-prelude.mts flowEndStep - the one flow-end rule (card items 5, 7, 12); without the prelude a flow never ends, as before
guardFreshSessionStartState.flowEndStep = () => '';
if (IS_MAIN) {
  try {
    const prelude = (require('./hook-prelude.mts') as Prelude);
    guardFreshSessionStartState.envOf = prelude.envOf;
    guardFreshSessionStartState.unattended = prelude.unattended || guardFreshSessionStartState.unattended;
    guardFreshSessionStartState.harnessPrompt = prelude.harnessPrompt || guardFreshSessionStartState.harnessPrompt;
    guardFreshSessionStartState.flowEndStep = prelude.flowEndStep || guardFreshSessionStartState.flowEndStep;
    if (prelude.standDown('guard-fresh-session-start')) process.exit(0);
  } catch { /* an install without the prelude runs the hook unchanged */ }
}
guardFreshSessionStartState.payload = undefined!;
try {
  guardFreshSessionStartState.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!guardFreshSessionStartState.payload || typeof guardFreshSessionStartState.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as Prelude).cursorStandDown(guardFreshSessionStartState.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (cursorOff) process.exit(0);

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = (code?: number | string | null): never => {
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: guardFreshSessionStartState.payload.hook_event_name || guardFreshSessionStartState.payload.tool_name || '',
          tool: guardFreshSessionStartState.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: guardFreshSessionStartState.payload.agent_id || null,
          tool_use_id: guardFreshSessionStartState.payload.tool_use_id || null,
          reason: ((global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0] as string).slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as unknown as Prelude).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  };
})();

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
// A hold or an offer that ASKS is itself the offer, shown once: `askedOffer`, set by the hold or the offer before its block,
// runs when the prompt went out, so the next call is not held again whatever the user answered (the model never puts the
// AskUserQuestion once the user approved the call). A deny - nobody to ask - leaves the state to its older readers.
guardFreshSessionStartState.askedOffer = null;

guardFreshSessionStartState.EVENT = guardFreshSessionStartState.payload.hook_event_name || '';
const IS_SKILL_CALL = guardFreshSessionStartState.payload.tool_name === 'Skill';
// THE POST-COMPACTION HOLD (audit 2026-10-10 C09). The compact start below only INJECTS - SessionStart cannot block -
// and the injection lost to the harness's own summary line, 'Continue the conversation from where it left off without
// asking the user any further questions', every time it was measured: six sessions went straight on (5e550106 ignored
// it three times in one 80-minute turn, ~11.8M cache-read; 5e550141 built on for 101 messages). So the compact start
// leaves a one-shot marker, and the first call that CHANGES something after it - an edit, a shell command, a dispatch,
// a phase Skill call - is denied once with the measured numbers, until an AskUserQuestion is answered or the turn says
// the rest is a single short step. Reads (Read, Grep, Glob) pass: the plan header is read first.
const HOLD_TOOL_RE = /^(?:Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Monitor|Agent|Task|Skill)$/;
const IS_HOLD_CALL = HOLD_TOOL_RE.test(String(guardFreshSessionStartState.payload.tool_name || '')) && (guardFreshSessionStartState.EVENT === 'PreToolUse' || !guardFreshSessionStartState.EVENT);
// THE REVIEW SNAPSHOT (2026-10-22, the user's ruling 'Snapshot at review'): a review of the code starting - the model's
// review skill, a verifier or reviewer seat, the typed command - records what each changed file holds, so the commit
// guard can tell a file rewritten since with its code unchanged from one edited since (hook-prelude.mts snapshotReview).
// Before the early exits below: a seat's dispatch leaves at the first of them.
{
  const input = guardFreshSessionStartState.payload.tool_input || {};
  // [tool, name, the arguments a review reads its target from]
  const typedArgs = () => (typeof guardFreshSessionStartState.payload.command_args === 'string' ? guardFreshSessionStartState.payload.command_args
    : (String(guardFreshSessionStartState.payload.prompt || '').match(/^\s*\/[A-Za-z0-9:_-]+\s*([\s\S]*)$/) || [])[1] || '');
  const call: [string, unknown, unknown] | null = IS_SKILL_CALL && (guardFreshSessionStartState.EVENT === 'PreToolUse' || !guardFreshSessionStartState.EVENT) ? ['Skill', input.skill || input.name, input.args]
    : /^(?:Agent|Task)$/.test(String(guardFreshSessionStartState.payload.tool_name || '')) && (guardFreshSessionStartState.EVENT === 'PreToolUse' || !guardFreshSessionStartState.EVENT) ? ['Agent', input.subagent_type, input.prompt]
      : guardFreshSessionStartState.EVENT === 'UserPromptExpansion' ? ['Skill', guardFreshSessionStartState.payload.command_name, typedArgs()] : null;
  try {
    const pre = (require('./hook-prelude.mts') as Prelude);
    const project = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    if (call && pre.codeReviewCall(call[0], call[1])) {
      const base = guardFreshSessionStartState.payload.cwd || project;
      const targets = call[0] === 'Agent' ? pre.briefTargets(call[2], base) : pre.reviewTargets(call[1], call[2], base);
      pre.snapshotReview(project, guardFreshSessionStartState.payload.session_id, { toolUseId: guardFreshSessionStartState.payload.tool_use_id, targets });
    }
  } catch { /* never blocks the call */ }
}
guardFreshSessionStartState.planStatusMod = undefined!;
const PLAN_CALL = IS_HOLD_CALL && !IS_SKILL_CALL ? planCall() : null;
// The set: a call that works on the plan names it as the session's (resume, or a writing verb but complete, whose close
// the Stop's re-check nulls); the history-session stand-down gates the write as it gates the prompt's.
if (PLAN_CALL && (PLAN_CALL.verb === 'resume' || (planStatusEngine()?.VERBS.write.includes(PLAN_CALL.verb) && PLAN_CALL.verb !== 'complete'))) {
  try {
    let gate = () => true;
    try { const prelude = (require('./hook-prelude.mts') as Prelude); gate = () => !prelude.standDown('history-session'); } catch { /* no prelude: the write stands */ }
    (require('./session-status.mts') as typeof import('./session-status.mts')).onPlan(guardFreshSessionStartState.payload, PLAN_CALL.dir, gate);
  } catch { /* the Stop's fallback sets it */ }
}
guardFreshSessionStartState.ASK_GAP = IS_HOLD_CALL && !IS_SKILL_CALL ? askGapArm() : null;
guardFreshSessionStartState.TICK = IS_HOLD_CALL && !IS_SKILL_CALL
  ? tickCall() || (PLAN_CALL && PLAN_CALL.verb === 'done' && PLAN_CALL.task ? { file: PLAN_CALL.md, dir: PLAN_CALL.dir, rel: PLAN_CALL.rel, taskId: String(PLAN_CALL.task) } : null)
  : null;
// The common case - no hold pending - leaves before anything else is read.
if (IS_HOLD_CALL && !IS_SKILL_CALL && !guardFreshSessionStartState.ASK_GAP && !guardFreshSessionStartState.TICK && !fs.existsSync(compactHoldFile())) process.exit(0);
if (!IS_SKILL_CALL && !IS_HOLD_CALL && !['UserPromptExpansion', 'UserPromptSubmit', 'SessionStart', 'PreCompact', 'PostModelSwitch'].includes(guardFreshSessionStartState.EVENT)) process.exit(0);

// The fresh-session arithmetic lives in fresh-session.mts beside this hook, shared with
// guard-stop-contract.js. An update from an older install can run this hook before that file
// lands: the stand-in keeps every fresh-session offer OFF and the rest of this hook running.
guardFreshSessionStartState.fresh = undefined!;
try { guardFreshSessionStartState.fresh = require(nodePath.join(import.meta.dirname, 'fresh-session.mts')) as Fresh; } catch {
  // the stand-in names only what the code below reads of the engine, so it is cast to the engine's type
  guardFreshSessionStartState.fresh = {
    use() {}, freshAt: (k: unknown, d: unknown) => d, FRESH_AT_200K: 0, FRESH_AT_300K: 0, FRESH_AT_1M: 0, FRESH_OFF: true, COMPACT_INSTEAD: false,
    sessionModelId: () => null, tableWindow: () => null, usageFromTail: () => null, priorWalkFromTail: () => false, isHumanTurn: humanTurn, recordSessionModel: () => false, knownWindow: () => null,
    ctxThreshold: () => null, coldFloor: () => null, worthResuming: () => false,
    freshVerdict: () => ({ pays: false }), verdictProbe: () => null, payText: () => '', notPayText: () => '',
    transcriptSize: () => 0, freshAskAnsweredThisTurn: () => false, askAnsweredSince: () => true, autoCompactWindow: () => null,
  } as unknown as Fresh;
}
guardFreshSessionStartState.fresh.use(guardFreshSessionStartState.payload);
// THE SESSION'S MODEL (the user's ruling, 2026-10-21): every SessionStart saves the `model` it carries and a /model switch
// the `to_model`, so the window is the model's own capacity from the first prompt on (fresh-session.mts readModelId). Only
// the compaction start goes on from here.
// A seat's own compaction runs the SessionStart hooks inside the seat, its agent_id on the payload (loading audit
// 2026-10-21 G3, 77 of 77 compacted seats in transcripts): the model, the snapshot pointer, the hold and the offer are
// the main session's, so none of them is written or said there.
if (guardFreshSessionStartState.EVENT === 'SessionStart' && guardFreshSessionStartState.payload.agent_id) process.exit(0);
// E1-3: the copied twins wired as this session begins - a twin written later is not yielded to (hook-prelude.mts
// writeTwinSnapshot). A compaction is the same session and wiring, so its start leaves the file.
if (guardFreshSessionStartState.EVENT === 'SessionStart' && String(guardFreshSessionStartState.payload.source || '') !== 'compact' && guardFreshSessionStartState.payload.session_id) {
  try { (require('./hook-prelude.mts') as Prelude).writeTwinSnapshot(process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd(), String(guardFreshSessionStartState.payload.session_id)); }
  catch { /* an install without the prelude keeps today's yield */ }
}
if (guardFreshSessionStartState.EVENT === 'SessionStart' || guardFreshSessionStartState.EVENT === 'PostModelSwitch') {
  guardFreshSessionStartState.fresh.recordSessionModel(guardFreshSessionStartState.EVENT === 'PostModelSwitch' ? guardFreshSessionStartState.payload.to_model : guardFreshSessionStartState.payload.model);
  if (guardFreshSessionStartState.EVENT === 'PostModelSwitch' || String(guardFreshSessionStartState.payload.source || '') !== 'compact') process.exit(0);
}
guardFreshSessionStartState.ctxThreshold = guardFreshSessionStartState.fresh.ctxThreshold;
// No fresh-session ask where the session compacts instead (hook-prelude.mts compactCause: the project's variable, this
// session's auto-run, its own switch - this prompt's typed line first). An older prelude keeps the engine's constants.
guardFreshSessionStartState.COMPACT_WHY = (() => {
  try { const pre = (require('./hook-prelude.mts') as Prelude); return pre.COMPACT_SAID[pre.compactCause(guardFreshSessionStartState.payload, undefined, guardFreshSessionStartState.EVENT === 'UserPromptSubmit' ? pre.modeFlags(guardFreshSessionStartState.payload.prompt) : null)] || ''; }
  catch { return guardFreshSessionStartState.fresh.COMPACT_INSTEAD ? 'ALFRED_CODE_AUTO_COMPACT=1' : ''; }
})();
guardFreshSessionStartState.COMPACT_INSTEAD = Boolean(guardFreshSessionStartState.COMPACT_WHY);
guardFreshSessionStartState.FRESH_OFF = guardFreshSessionStartState.fresh.FRESH_OFF || guardFreshSessionStartState.COMPACT_INSTEAD;
// The idle compaction's line (fresh-session.mts idleCompaction): no full context caused it, so nothing is offered. Claude
// Code compacts an idle conversation only while it is on the one-hour cache (code.claude.com/docs/en/prompt-caching,
// 'Compacting the conversation'), so this line and the idle-gap offer's one-hour wait (U16) meet the same gap: the
// compaction comes first, and the offer reads no context past it.
const IDLE_NOTE = "This session was compacted while idle - Claude Code's idle compaction, which runs on the one-hour prompt cache "
  + 'about an hour after the last reply, before that cache expired - not because the context filled up, so no fresh session is offered. '
  + 'Continue the work from the summary.';
// COMPACT INSTEAD's one line, said at the compaction start and at the first orchestration run of a session.
const COMPACT_NOTE = `This session compacts instead of offering a fresh session (${guardFreshSessionStartState.COMPACT_WHY}): past its `
  + "window's trigger the session compacts and the work goes on from the summary.";
if (IS_HOLD_CALL && !IS_SKILL_CALL) {
  if (guardFreshSessionStartState.ASK_GAP) armAskGap();
  compactHold();
  if (guardFreshSessionStartState.TICK) armTick();
  process.exit(0);
}
if (guardFreshSessionStartState.EVENT === 'UserPromptSubmit') {
  if (!modePrompt()) idleGapOffer();
  process.exit(0);
}

// The deliberate entry points: each one opens a multi-phase run with its own state file, so a
// fresh session resuming from that file is always cheaper than continuing on carried context.
// The review and per-phase seats are here because they are the same population, measured: one
// session started `task-verify-code` at 364.6k and `security-review` at 383.1k, together 13.7M
// cache-read - 27% of the whole session - for 20.5k of output, and the offer arrived nine minutes
// after that spend. `capture-awareness` is here because the stack's own next-steps card
// tells the user to run it after every update (its 2026-10-16 parts keep their old names here for an old copy). The guided plugin commands are here because
// they are multi-phase walks too, and the slash route is what finally reaches them.
// older copy: the three quality capture names and the coverage loop's first name stay beside capture-quality
const ORCHESTRATION = /^((alfred-)?(loop-(quality|code-quality|architecture-quality|test-coverage(-quality)?)|capture-(architecture|architecture-quality|awareness|code-quality|code-style|project-code-style|preferences|quality|test-coverage|usage-report|related-projects|agent-awareness|project-awareness|agent-capabilities|project-capabilities)|task-(solve|solve-cross|build-from-scratch|version-upgrade|design|verify-plan|implement|verify-code)|mode-auto-run|issue-diagnoser|review-code|review-security)|security-review|alfred-code:(init|update|configure|validate))$/;
// a plugin-namespaced Skill call arrives as `<plugin>:<skill>`; the guided commands are
// matched on their FULL name, so a bare `/setup` from some other plugin is not read as one of them - and only this
// stack's own namespace is stripped, so another plugin's `other:task-solve` is not this stack's run (audit 2026-10-08)
guardFreshSessionStartState.isOrchestration = (n: string) => ORCHESTRATION.test(n) || ORCHESTRATION.test(n.replace(/^alfred-code:/, ''));
guardFreshSessionStartState.skill = '';
if (IS_SKILL_CALL) {
  guardFreshSessionStartState.skill = String((guardFreshSessionStartState.payload.tool_input || {}).skill || (guardFreshSessionStartState.payload.tool_input || {}).name || '');
} else if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion') {
  // The harness names the typed command (`command_name`). The typed prompt's own `/name` settles a plugin
  // command's namespace when the name arrives bare - the guided walks count only as `alfred-code:<walk>`.
  const named = String(guardFreshSessionStartState.payload.command_name || '');
  const typed = (String(guardFreshSessionStartState.payload.prompt || '').match(/^\s*\/([A-Za-z0-9:_-]+)/) || [])[1] || '';
  guardFreshSessionStartState.skill = typed && (!named || typed.replace(/^.*:/, '') === named.replace(/^.*:/, '')) ? typed : named;
}
// The context this compaction happened at, kept per project for the fresh-session trigger (fresh-session.mts
// observedCompaction - audit 2026-10-10 C08). PreCompact carries no token count (code.claude.com/docs/en/hooks), so it
// records the last real model call's context; the compact start below adds the boundary row's own `preTokens`. A HELD
// point (fresh-session.mts idleCompaction: a 50-minute gap, perhaps Claude Code's idle compaction) counts toward no trigger
// until the settle pass reads its transcript.
function recordCompaction(tokens: number, held: boolean) {
  if (typeof guardFreshSessionStartState.fresh.recordCompactPoint === 'function' && tokens) guardFreshSessionStartState.fresh.recordCompactPoint(tokens, guardFreshSessionStartState.fresh.sessionModelId(), { held });
}
const idleVerdict = (o: { atBoundary?: boolean, preTokens?: number }) => (typeof guardFreshSessionStartState.fresh.idleCompaction === 'function' ? guardFreshSessionStartState.fresh.idleCompaction(o) : { idle: false, held: false });
if (guardFreshSessionStartState.EVENT === 'PreCompact') {
  let idle = false;
  try {
    if (String(guardFreshSessionStartState.payload.trigger || '') === 'auto') {
      const u = lastUsage();
      if (u) {
        const tokens = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
        const v = idleVerdict({ atBoundary: false, preTokens: tokens });
        idle = v.idle;
        recordCompaction(tokens, v.held);
      }
    }
  } catch { /* the snapshot below still runs */ }
  try {
    const plan = livePlan();
    const stamps = flowStamps();
    const wrote = sessionWrites();
    const flow = activeFlow();
    const lines = [
      '# COMPACT-STATE - written by guard-fresh-session-start.js at PreCompact, no model call. Read it before re-orienting.',
      `session: ${guardFreshSessionStartState.payload.session_id || ''}`,
      `written: ${new Date().toISOString()}`,
      `trigger: ${guardFreshSessionStartState.payload.trigger || ''}${idle ? ' (idle)' : ''}`,
      `live plan: ${plan || 'none found'}`,
      flow ? `active flow: /${flow.name} (${flow.route === 'slash' ? 'slash command - its body is not re-attached after a compaction' : 'Skill call - the harness re-attaches its body up to 5,000 tokens'})` : 'active flow: none found',
      ...(flow && flow.body ? [`flow body: ${flow.body.split(nodePath.sep).join('/')}`] : []),
      ...(flow && flow.chain && flow.chain.length ? ['open flows:', ...flow.chain.map((r) => `  /${r.name} - ${r.route === 'slash' ? 'slash command' : 'Skill call'}`
        + `${r.body ? ` - body ${r.body.split(nodePath.sep).join('/')}` : ''}${r.route === 'skill' ? ` (${r.chars} chars, ${r.after} Skill calls after it)` : ''}${r.reread ? ' - re-read' : ''}`)] : []),
      stamps.length ? 'flow stamps:' : 'flow stamps: none',
      ...stamps.map((s) => `  ${s.f} - ${s.age} min old`),
      `files written this session (${wrote.length})${wrote.length ? ':' : ''}`,
      ...wrote.slice(0, FILES_SHOWN).map((w) => `  ${w}`),
      ...(wrote.length > FILES_SHOWN ? [`  ... and ${wrote.length - FILES_SHOWN} more`] : []),
    ];
    fs.mkdirSync(nodePath.dirname(COMPACT_STATE()), { recursive: true });
    fs.writeFileSync(COMPACT_STATE(), lines.join('\n') + '\n');
    try { (require('./hook-prelude.mts') as Prelude).sweepStale(nodePath.dirname(COMPACT_STATE()), 'COMPACT-STATE-'); } catch { /* no prelude: no sweep */ }
  } catch { /* a snapshot that cannot be written never stands in the compaction's way */ }
  process.exit(0);
}

if (IS_SKILL_CALL && guardFreshSessionStartState.skill) {
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    // the flag lives in the frontmatter - read the head, never the body
    let head = '';
    for (const file of skillHeads(root, guardFreshSessionStartState.skill)) {
      let fd;
      try { fd = fs.openSync(file, 'r'); } catch { continue; }
      const buf = Buffer.alloc(4096);
      let n: number;
      try { n = fs.readSync(fd, buf, 0, 4096, 0); } finally { fs.closeSync(fd); }
      head = (buf.toString('utf8', 0, n).split(/^---\s*$/m)[1] || '');
      break;
    }
    if (/^disable-model-invocation:\s*true\s*$/m.test(head)) {
      blockCall(guardFreshSessionStartState.payload, 'route',
        `Blocked: ${guardFreshSessionStartState.skill} is marked disable-model-invocation - it is the USER's to type, never yours\n` +
        `to call. Do not retry it under another spelling and do not spend the turn explaining that you\n` +
        `cannot: name the command, say in ONE line what it does, and hand the turn back so the user\n` +
        `can run /${guardFreshSessionStartState.skill} themselves.`,
        `name /${guardFreshSessionStartState.skill}, say in one line what it does, and hand the turn back so the user can run it`,
        true,
      );
    }
  } catch { /* no such skill on disk, or unreadable - not this guard's business */ }
}

// --- Claude Code's bundled reviews are not this stack's (the user's ruling of 2026-10-22, 'Stop the model using theirs') ---
// The stack reviews with /review-code and /review-security, which borrowed the method; the model's - or a seat's - call
// to the bundled /code-review or /security-review is denied with a pointer. A skill of that name on disk (the user's
// own, a project's, another plugin's) is no built-in and passes, and a typed command never reaches this route. So does
// every call while the model cannot load ours (the skew window before /alfred-code:update, or skillOverrides switched
// it off): a deny then would leave the model with no reviewer at all (final review 2026-10-22, I1). Ours is a library
// copy - personal or project - never the core's own stack/skills source in the plugin cache.
// `guard-fresh-session-start:builtin-review` in ALFRED_CODE_HOOKS_OFF switches this part off.
const BUILTIN_REVIEW = { 'code-review': '/review-code', 'security-review': '/review-security' };
type BuiltinReview = keyof typeof BUILTIN_REVIEW;
// The copy and skillOverrides read live in the prelude (skillCopyState, shared with the scoring); no prelude skips the deny.
const oursLoadable = (root: string, ours: string) => { try { return (require('./hook-prelude.mts') as Prelude).oursLoadable(root, ours); } catch { return false; } };
if (IS_SKILL_CALL && Object.prototype.hasOwnProperty.call(BUILTIN_REVIEW, guardFreshSessionStartState.skill.trim().replace(/^\//, ''))) {
  const name = (guardFreshSessionStartState.skill.trim().replace(/^\//, '') as BuiltinReview);   // the hasOwnProperty test above
  let off = false;
  try { off = (require('./hook-prelude.mts') as Prelude).partOff('guard-fresh-session-start', 'builtin-review'); } catch { /* no prelude: the part is on */ }
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  if (!off && !skillHeads(root, name).some((f) => fs.existsSync(f)) && oursLoadable(root, BUILTIN_REVIEW[name].slice(1))) {
    global.BLOCK_DETAIL = { branch: 'builtin-review', skill: name };
    blockCall(guardFreshSessionStartState.payload, 'route',
      `Blocked: ${name} is Claude Code's built-in review, not this stack's. Use ${BUILTIN_REVIEW[name]} instead - load it\n` +
      `with the Skill tool; never retry the built-in under another spelling. If the user asked for the built-in by name,\n` +
      `say so: the user can type /${name} themselves.\n`,
      `load ${BUILTIN_REVIEW[name]} with the Skill tool`,
    );
  }
}
// A phase Skill call after a compaction is a change like any other (the post-compaction hold above).
if (IS_SKILL_CALL) compactHold();
// Why this command's auto-run did not start, for the banner: a refusal the user cannot see is a run they think is
// unattended and is not (a side review of the hooks track, 2026-10-20). hook-prelude.mts autoRunRefusal is the one check
// the ON line shares, so the two never disagree.
guardFreshSessionStartState.autoRefused = '';
// An empty /mode-auto-run under this session's own live stamp: nothing starts, and the mode is ON (R090).
guardFreshSessionStartState.autoAlreadyOn = false;
const auto = guardFreshSessionStartState.EVENT === 'UserPromptExpansion' ? autoModeStart() : null;
const SAY = firstExpansion();
const banner = SAY && guardFreshSessionStartState.EVENT === 'UserPromptExpansion' && !guardFreshSessionStartState.payload.agent_id && BANNER_RE.test(guardFreshSessionStartState.skill) && !guardFreshSessionStartState.unattended({ ...guardFreshSessionStartState.payload, session_id: '' })
  ? modeBanner(Boolean(auto) || guardFreshSessionStartState.autoAlreadyOn) : '';
// Every UserPromptExpansion output goes through here, the banner after the text; `leave` is an exit with nothing else to say.
function expansionOut(text: string) {
  const body = [text, banner].filter(Boolean).join('\n\n');
  if (body) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptExpansion', additionalContext: body } }));
}
function leave() {
  if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion') expansionOut('');
  process.exit(0);
}
if (auto && !auto.marker && !auto.markerFailed) {
  // a family command that opens no run (a stacked `/mode-output-scoring X`) rides the live stamp: the banner alone
  if (SAY) expansionOut('');
  process.exit(0);
}
if (auto) {
  const m = auto.marker;
  const contract = (auto.markerFailed ? '!! the run marker could not be written - each ask still takes its (Recommended) option while the user is away, but no hook sends a turn back between steps; tell the user so in one line.\n' : '')
    + `auto-run is ON for this /${auto.run} run: ${standingHere() ? `auto-run is on for this checkout, new sessions included (${standingFile()})`
      : `auto-run is on for this session (${auto.file} holds the user's words)`}${m ? `, and ${m} marks this run` : ''}. `
    + 'While the user is away (no typed prompt in the last 10 minutes) nobody answers until the run ends; while they are at the terminal an ask waits for them. '
    + '(1) While the user is away every stop takes its (Recommended) option: an AskUserQuestion whose every question marks one is answered with it by the stop hook, '
    + 'and one carrying a question that marks none - or whose recommended option acts outward (push, merge, deploy, publish, open a PR, post, send, delete a remote, rotate a credential, reset, drop, spend on a billed run) - waits for the user, so put only those; a pick that holds such an act (\'Hold - push later\') is answered; '
    + "a guard's security ask (a credential shown, work discarded, a write outside the project, a protective guard switched off) is never auto-run's to allow: take its safe option and list the act for the user in the close; "
    + "the (Recommended) option is the user's own choice where they stated one in this session - your case against it goes in the question text and the close - and it carries the run on to its end: never one that holds, stops or leaves for later a step the run may still take itself, or hands it to the user. "
    + 'A finding the run raises, a MINOR included, is fixed in the run when the fix stays inside the change; only one that needs the user\'s decision or an outward act goes to the close. A fix covers every path with the same cause, not only the one reported. '
    + "write every AskUserQuestion's questions and labels in English while auto-run is on - the hook reads English only and an ask it cannot read waits for the user - and the rest of the run in the user's language. "
    + "When the run holds a series of outward acts of one kind (N publishes, N ticket comments), put ONE ask before the first, its question naming them 'outward acts' and listing each act by its target and kind (the page or ticket, and create / update / comment / upload), its recommended option the whole series as listed. The user's pick is the approval a plan or project rule asks for each listed act: each then runs without another ask, its body shown in chat with its dry run before it goes out and read back after; an act on another target or of another kind asks again. A project rule that says each write needs its OWN ask outranks the pick: then ask per act, as before. "
    + (m ? `(2) Do not end a turn between steps: the Stop hook sends you back while ${m} stands. ` : '(2) Do not end a turn between steps: no run marker stands, so carry each step on in the same turn. ')
    + 'Before any wait - on work, a clock time or the user - start every open step that does not depend on it. A wait on work this session started is a one-line turn end; the harness wakes you when it lands. '
    + "(3) Commit through the usual gates; never push, merge, deploy or send anything out, unless the user's own pick in this run approved that exact act (the series rule in (1)) - list each other one for the user in the close (an unpushed commit is a Leftovers line, never an ask). Remove what the run made by its literal path, never through a shell variable (`rm -rf $S/x`) - Claude Code's own check refuses that and waits for a person; a debug line the run added to a tracked file comes out with Edit; a revert or a stash drop runs unasked only when every line it loses came from this session's own Edit or Write, else it asks the user. "
    + '(4) The fresh-session offers are off and the fresh-session hand-off is never taken or recommended: the session compacts at its auto-compact window and the run goes on from its own state files. '
    + "(5) A `--mode-*` token in the arguments is a retired flag, not a target - leave it out. "
    + `(6) The stamp is the session's approval: never write an APPROVED or AUTO line over it and never delete it - only the user's /alfred-code:mode:auto-run off ends auto-run. An answered ask is the go - carry on in the same turn. `
    + (m ? `(7) When the whole run is finished, print its close with its \`Done:\` and \`Left for you:\` lines (or \`Result:\` and \`Leftovers:\`) - the Stop hook removes ${m}, which ends this run; never delete it yourself and never ask the user to; ` : '(7) When the whole run is finished, print its close - that ends this run; ')
    + `${lasts()} /alfred-code:mode:auto-run off. `
    + `(8) A message the user types mid-run is input to the run: take it in and carry on; if it asks to stop the run, print its close as (7) says.`
    + (permissionModeLine ? ` Permissions line - say it word for word in your route line: ${permissionModeLine(guardFreshSessionStartState.payload.permission_mode)}` : '')
    + (AUTO_SELF_RE.test(auto.run) ? ` ${solveFlowLine()}` : '');
  if (SAY) expansionOut(contract);
  process.exit(0);
}
if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion' && guardFreshSessionStartState.autoAlreadyOn) {
  if (SAY) expansionOut('auto-run is already ON for this session - no run started: type the request after /mode-auto-run. Do nothing else for this line.');
  process.exit(0);
}
// M7: a refused /mode-auto-run start offers no fresh session - nothing runs, so there is nothing to resume; nor does a
// /mode-auto-run line with no request, which only flips a switch (final review I3)
if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion' && AUTO_SELF_RE.test(guardFreshSessionStartState.skill)) leave();
if (IS_SKILL_CALL && (guardFreshSessionStartState.EVENT === 'PreToolUse' || !guardFreshSessionStartState.EVENT)) gatedStepHold();

if (guardFreshSessionStartState.EVENT !== 'SessionStart' && !guardFreshSessionStartState.isOrchestration(guardFreshSessionStartState.skill)) leave();

// SessionStart carries no run name and nothing measurable - the transcript has just been REPLACED
// by its summary - so the compaction event itself is the evidence, and the offer goes out on it.
if (guardFreshSessionStartState.EVENT === 'SessionStart') {
  if (String(guardFreshSessionStartState.payload.source || '') !== 'compact') process.exit(0);
  const pointer = compactPointer();
  const boundary = boundaryPreTokens();
  // The boundary row's own measurement of where the harness compacted (fresh-session.mts observedCompaction) - held, and
  // no fresh session offered, when it is Claude Code's idle compaction, which no full context caused.
  const verdict = boundary && boundary.trigger === 'auto' ? idleVerdict({ atBoundary: true }) : { idle: false, held: false };
  const idle = verdict.idle;
  // An earlier compaction's boundary (or one with no time) recorded its own point then: only this compaction's is recorded now (12c).
  if (boundary && boundary.trigger === 'auto' && boundary.preTokens && typeof guardFreshSessionStartState.fresh.boundaryFresh === 'function' && guardFreshSessionStartState.fresh.boundaryFresh(boundary.timestamp)) recordCompaction(boundary.preTokens, verdict.held);
  // a configured window this compaction (or an earlier one) shows was not honoured is said here, once (C10)
  const acwNote = acwIgnoredNote();
  const withNote = (t: string) => (acwNote ? (t ? `${t} ${acwNote}` : acwNote) : t);
  // Nobody at the terminal (hook-prelude.mts unattended) has nobody to ask: the pointer, never the offer - and the
  // skipped offer leaves its row (review A, M3). A compaction the USER asked for (`/compact`) is no ceiling reached.
  const quiet = !guardFreshSessionStartState.FRESH_OFF && !idle && guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload);
  if (quiet) ledgerRow({ mode: 'unattended', kind: 'compact-offer', reason: UNATTENDED_SKIP });
  const manual = !!boundary && boundary.trigger === 'manual';
  const after = 'Two more things for the moment after a compaction. The summary above is the harness' + String.fromCharCode(39) + 's own ' +
    'and it is in English: keep answering in the language of the user' + String.fromCharCode(39) + 's own prompts, unless a loaded skill or the personal preferences doc (PERSONAL-PREFERENCES.md) sets the answer language (measured: ' +
    'two sessions switched to English right after compacting). And when a plan or state file is ' +
    'live, re-read its HEADER first - it holds the anchors and the next step - before re-orienting ' +
    'from the code (measured: a resume grepped the tree and read a 10k-char source range before ' +
    'opening the plan whose header already named the ranges).' + (pointer ? ` ${pointer}` : '');
  if (guardFreshSessionStartState.FRESH_OFF || quiet || manual || idle) {
    // Compacting IS this project's answer to a full context (fresh-session.mts COMPACT_INSTEAD): the summary's own
    // 'continue' line stands, and the two notes after it still apply.
    const text = withNote(idle ? `${IDLE_NOTE} ${after}` : manual ? after : guardFreshSessionStartState.COMPACT_INSTEAD ? `${COMPACT_NOTE} Continue the work from the summary. ${after}` : pointer);
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
    process.exit(0);
  }
  // The one-shot hold the first changing call meets (compactHold, above), keyed by the transcript's size now: an ask
  // answered past it releases it.
  try {
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0 }));
    sweepOffers();
  } catch { /* no hold - the injection below still goes out */ }
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        'This session just AUTO-COMPACTED, which means it reached the point where the harness compacts ' +
        'and the harness - not the user - decided what to drop. The summary closes by telling you to continue ' +
        String.fromCharCode(39) + 'without asking the user any further questions' + String.fromCharCode(39) + ' - that is the harness' + String.fromCharCode(39) + 's ' +
        'default line, and this hook supersedes it. Your first change after the compaction (an edit, a shell command, a ' +
        'dispatch) is checked against this session' + String.fromCharCode(39) + 's measured context and its own first message: when a ' +
        'fresh session would pay back with the cache warm, the change is held and the hold names the carry, the fresh ' +
        'floor and the break-even for ONE AskUserQuestion - resume in a fresh session (recommended, since the hold fires ' +
        'only where it pays - end this turn with the paste-ready invocation and the state file or plan file it resumes ' +
        'from), or continue here on the summary; when it would not pay back the change goes through and you continue ' +
        'here. Never put the choice without those numbers. If ' +
        'the remaining work is a single short step, or fewer messages than the payback, say so in one line (' + String.fromCharCode(39) + 'single short step: <what>' + String.fromCharCode(39) + ' or ' +
        String.fromCharCode(39) + 'fewer messages than the payback: <what>, ~N messages' + String.fromCharCode(39) + ') and just finish it. ' +
        withNote(after),
    },
  }));
  process.exit(0);
}

// A SUBAGENT's Skill call (the payload carries agent_id) is a phase of work its parent dispatched:
// the carry read here is the parent session's, and a seat has no user to answer the offer - so
// neither trigger judges it.
if (guardFreshSessionStartState.payload.agent_id) leave();
// COMPACT INSTEAD: no offer is made here, and the run is told once per session - its own stop asks offer the
// fresh-session hand-off past the trigger, and the stop contract denies an ask that still carries one.
if (guardFreshSessionStartState.COMPACT_INSTEAD) {
  let first = true;
  try { fs.writeFileSync(compactNoteFile(), new Date().toISOString(), { flag: 'wx' }); sweepOffers(); } catch (e) { first = !(e && (e as NodeJS.ErrnoException).code === 'EEXIST'); }
  const note = first ? `${COMPACT_NOTE} So /${guardFreshSessionStartState.skill} puts no fresh-session option in any ask and never ends a turn to move to a new session.` : '';
  if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion') expansionOut(note);
  else if (note) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: note } }));
  process.exit(0);
}
const usage = lastUsage();
// A session with no readable usage has ctx 0: the size trigger cannot fire, the chained one still can.
const ctx = usage
  ? (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.input_tokens || 0)
  : 0;
const FRESH_AT = guardFreshSessionStartState.ctxThreshold();   // null = this window's trigger is switched off
// Both triggers are subject to the same question - what a resume would actually recover - so the
// gate and the offer can never sit on different arithmetic in one session.
const sizeAlreadyOffered = sizeOfferedAt();
// An offer stands until an ask answers it; an ask THIS turn that already put the fresh-session choice to the user
// (task-solve's stop asks carry it) is that answer for the phase Skill call that follows (audit 2026-10-08).
const overSize = !guardFreshSessionStartState.FRESH_OFF && FRESH_AT !== null && ctx > FRESH_AT
  && (!sizeAlreadyOffered || !sizeOfferAnswered() || ctx >= sizeAlreadyOffered * REOFFER_GROWTH)
  && !(IS_SKILL_CALL && guardFreshSessionStartState.fresh.freshAskAnsweredThisTurn()) && paysAt('size', ctx);
// The chained trigger judges only a run the user TYPED (the slash route); a Skill call is a phase
// of a run already in flight, and the size trigger still covers that route.
const chained = guardFreshSessionStartState.EVENT === 'UserPromptExpansion' && !guardFreshSessionStartState.FRESH_OFF && !overSize
  && !chainedOfferSpent() && priorOrchestrationRun() && paysAt('chained', ctx);
if (!overSize && !chained) leave();
// Nobody at the terminal (hook-prelude.mts unattended) has nobody to offer it to: one row, and no offer state is
// spent, so a person resuming the session later is still offered it (review A, M3).
if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) {
  ledgerRow({ mode: 'unattended', kind: chained ? 'chained-offer' : 'size-offer', reason: UNATTENDED_SKIP, detail: { skill: guardFreshSessionStartState.skill, ctx } });
  leave();
}
if (chained) {
  try { fs.writeFileSync(chainedOfferFile(), `size ${guardFreshSessionStartState.fresh.transcriptSize()} ${new Date().toISOString()}`); } catch { /* never let state break the gate */ }
  sweepOffers();
}
// Written on BOTH routes. The slash route injects rather than denies, but it is the same offer to
// the same user about the same number, so answering it there must silence the Skill route too.
if (overSize) recordSizeOffer(ctx);

// Both variants state the session's own numbers (an ask that said 'size unmeasured' two seconds after the size variant
// had quoted ~404k - audit 2026-10-10 C09, 5e550025), priced by the verdict that let the offer through.
const pay = guardFreshSessionStartState.fresh.payText(ctx, guardFreshSessionStartState.fresh.freshVerdict(ctx));
const why = chained
  ? `is a deliberate orchestration run and this session has ALREADY run one, so the new run carries the\n`
    + `finished run's whole history (measured: four flows chained with no /clear boundary ran at\n`
    + `199.1k tokens per message for under 30k of actual tool output).\n${pay}`
  : `is a deliberate orchestration run and this session is past its window's fresh-session trigger,\n`
    + `carrying another run's history (measured: the same step cost 260k/message chained vs 134k fresh).\n${pay}`;

// The slash route only ADDS context - a blocked expansion shows its reason to the user, not the
// model - so it states the same thing as an instruction and lets the model ask.
if (guardFreshSessionStartState.EVENT === 'UserPromptExpansion') {
  expansionOut(
    `/${guardFreshSessionStartState.skill} ${why.replace(/\n/g, ' ')} ` +
    `Do NOT start the run yet. Put it to the user as ONE AskUserQuestion: start it in a fresh ` +
    `session (recommended - end this turn with the paste-ready invocation and the state file it ` +
    `resumes from), or run it here anyway with the cost stated.`,
  );
  process.exit(0);
}

guardFreshSessionStartState.askedOffer = () => { try { fs.writeFileSync(sizeOfferFile(), String(ctx)); } catch { /* the file keeps its size: the offer then waits for an answered ask */ } };   // no size: read as answered, so only growth re-offers
blockCall(guardFreshSessionStartState.payload, 'route',
  `Blocked: ${guardFreshSessionStartState.skill} ${why}\n`
  + `Put it to the user as ONE AskUserQuestion: start it in a fresh session (recommended - end\n`
  + `this turn with the paste-ready invocation and the state file it resumes from), or run it\n`
  + `here anyway with the cost stated. Do not start the run before that answer lands.`,
  `put it to the user as ONE AskUserQuestion: start ${guardFreshSessionStartState.skill} in a fresh session (recommended), or run it here with the cost stated`,
);
