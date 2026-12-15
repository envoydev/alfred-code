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
import { ENTRY_FILE, docsRootEnv, layout, permissionModeLine } from './guard-fresh-session-start-base.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Payload, Prelude, Fresh, Usage, AnsweredAsk, ContentBlock, TickFlat, PlanCall, TickFolder, Hold, ToolInput, PlanEdit, ApprovalStamp, ModeFlags, WriteResult, Flow, PointerRow } from './guard-fresh-session-start-types.mts';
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
// `denyOnly` is for a block no Yes could undo - a prompt there would do nothing: the same deny in every mode (ALFRED_CODE_GUARD_ASK=0
// for this one call, as the layer-table gate's hold does).
function blockCall(input: Payload, cls: string, text: string, route: string, denyOnly?: boolean) {
  let code = 2;
  try {
    const p = (require('./hook-prelude.mts') as Prelude);
    const decision = p.askOrBlock(input, text, { guard: 'guard-fresh-session-start', cls, route, ...(denyOnly ? { env: { ...process.env, ALFRED_CODE_GUARD_ASK: '0' } } : {}) });
    if (decision === 'ask' && guardFreshSessionStartState.askedOffer) { try { guardFreshSessionStartState.askedOffer(); } catch { /* state is best effort */ } }
    code = p.blockExitCode(input, decision);
  }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
// One MEASUREMENT row in the hook-blocks ledger: it carries a `mode`, which the analyzer reads as a probe, never a
// block. Best-effort - a lost row is a lost measurement, never a changed turn.
function ledgerRow(row: Record<string, unknown>) {
  try {
    const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd(), ['hook-blocks']); } catch { return nodePath.resolve(process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd(), docsRootEnv(), 'hook-blocks'); } })();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(nodePath.join(dir, `${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
      ts: new Date().toISOString(), hook: nodePath.basename(ENTRY_FILE), event: guardFreshSessionStartState.payload.hook_event_name || '', tool: guardFreshSessionStartState.payload.tool_name || '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}
const UNATTENDED_SKIP = 'skip: auto-run is on, or this is a print-mode run - no person is asked, logged, not offered';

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
function compactHoldFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-compact-${key}.hold`);
}
// THE ASK-GAP ARM (audit 2026-10-20 C49, 5e550097): an ask answered after a long idle never reached the idle-gap offer -
// that route reads the gap since the last reply at a TYPED prompt, and here the gap sat inside the ask (posted 01:09,
// answered 05:57); the first call after it re-cached ~170k and 52 messages ran at 198-244k. So a changing call whose
// newest answered AskUserQuestion waited the idle wait or more leaves the idle route's hold, once per ask (a marker naming
// its tool_use id). The wait is the cache life the ask's own reply wrote (fresh-session.mts idleWait, usage audit 2026-11-03
// U16 - 5m, 1h, else one hour), unless `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` names an hour count. A fresh-session ask
// is the choice itself, never a new slow ask (review fix pass, run B, M4: with the 5-minute wait, a 'Continue here' given
// after the wait re-armed the hold it had just answered, and the next change was denied at once). The common case pays
// one 256KB tail read and a substring test; the engine loads only once an answered ask is found.
function engineOf(): Fresh | null {
  try { return require(nodePath.join(import.meta.dirname, 'fresh-session.mts')) as Fresh; } catch { return null; }   // no engine beside this hook: every offer is off anyway
}
function idleWaitOf(usage: Usage | null) {
  const eng = engineOf();
  try { return eng ? eng.idleWait(usage, process.env, eng.hostOf(guardFreshSessionStartState.payload)) : null; } catch { return null; }
}
function askGapArm() {
  try {
    if (parseFloat(String(guardFreshSessionStartState.envOf(process.env, 'FRESH_SESSION_AFTER_HOURS'))) === 0) return null;   // the route off: no read at all
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p || guardFreshSessionStartState.payload.agent_id) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 256 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const text = buf.toString('utf8');
    if (!text.includes('"AskUserQuestion"')) return null;
    let ask: AnsweredAsk | null = null;
    let answeredAt = NaN;
    for (const line of text.split('\n')) {
      if (line.includes('"AskUserQuestion"') && line.includes('"assistant"')) {
        try {
          const o = JSON.parse(line);
          const use = o.type === 'assistant' && !o.isSidechain && Array.isArray(o.message && o.message.content)
            && o.message.content.find((b: ContentBlock | null) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion');
          if (use) { ask = { id: String(use.id || ''), at: Date.parse(o.timestamp || ''), usage: o.message.usage || null, input: use.input }; answeredAt = NaN; }
        } catch { /* the window's cut first line */ }
      } else if (ask && ask.id && line.includes('"tool_result"') && line.includes(ask.id)) {
        try {
          const o = JSON.parse(line);
          if (o.type === 'user' && Array.isArray(o.message && o.message.content)
            && o.message.content.some((b: ContentBlock | null) => b && b.type === 'tool_result' && b.tool_use_id === (ask as AnsweredAsk).id)) answeredAt = Date.parse(o.timestamp || '');
        } catch { /* a cut row */ }
      }
    }
    if (!ask || !ask.id || !Number.isFinite(ask.at) || !Number.isFinite(answeredAt)) return null;
    const eng = engineOf();
    if (eng && typeof eng.isFreshAsk === 'function' && eng.isFreshAsk(ask.input)) return null;
    const gapMs = answeredAt - ask.at;
    const wait = idleWaitOf(ask.usage);
    if (!wait || !(wait.ms > 0) || gapMs < wait.ms) return null;
    const key = String(p || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
    const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-askgap-${key}.armed`);
    try { if (fs.readFileSync(marker, 'utf8').trim() === ask.id) return null; } catch { /* not armed for this ask */ }
    return { id: ask.id, gapH: Math.round(gapMs / 360000) / 10, gapMs, wait, marker };
  } catch { return null; }
}
// THE TICK HOLD (usage audit 2026-11-03 U13): past the trigger the offer waited for a Stop, and a build that ticks its
// plan card by card emits none between tasks - so the next task ran at the full carry, and the offer came only at the
// close. A main-session edit that ticks a plan card DONE is judged here: past the trigger, with tasks still open, no other
// card in flight and the verdict paying, it leaves the hold (route 'tick'), and the NEXT task's first change is put to the
// user - the plan's Resume line already holds the cursor. The common case pays a path test and one regex.
const PLAN_FILE_RE = /(?:^|[\\/])plans[\\/][^\\/]+\.md$/i;
const STATUS_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?([A-Za-z_]+)/im;
const DONE_LINE_RE = /^\s*[-*]\s*\**status\**\s*:\s*\**\s*`?DONE\b/im;
// PF1 flat plan - until 4.0.0: the tick as an edit of a single-file plan
function tickCall(): TickFlat | null {
  try {
    if (guardFreshSessionStartState.payload.agent_id || !/^(?:Edit|MultiEdit|Write)$/.test(String(guardFreshSessionStartState.payload.tool_name || ''))) return null;
    const input = guardFreshSessionStartState.payload.tool_input || {};
    const file = typeof input.file_path === 'string' ? input.file_path : '';
    if (!PLAN_FILE_RE.test(file)) return null;
    const added = guardFreshSessionStartState.payload.tool_name === 'Write' ? input.content
      : guardFreshSessionStartState.payload.tool_name === 'Edit' ? input.new_string
      : Array.isArray(input.edits) ? input.edits.map((e) => (e && typeof e.new_string === 'string' ? e.new_string : '')).join('\n') : '';
    if (typeof added !== 'string' || !DONE_LINE_RE.test(added)) return null;
    return { file: nodePath.resolve(guardFreshSessionStartState.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd(), file) };
  } catch { return null; }
}
// PF1 (D12, spec 6): a main-session shell call of the plan writer script names its plan. The substring test is all a call
// that names no plan pays; the engine is required on first use, and one that did not load is no evidence.
const loadPlanStatus = () => require('./plan-status-command.mts') as typeof import('./plan-status-command.mts');
guardFreshSessionStartState.planStatusMod = undefined!;
const planStatusEngine = () => { if (guardFreshSessionStartState.planStatusMod === undefined) { try { guardFreshSessionStartState.planStatusMod = loadPlanStatus(); } catch { guardFreshSessionStartState.planStatusMod = null; } } return guardFreshSessionStartState.planStatusMod; };
function planCall(): PlanCall | null {
  try {
    if (guardFreshSessionStartState.payload.agent_id || !/^(?:Bash|PowerShell|Monitor)$/.test(String(guardFreshSessionStartState.payload.tool_name || ''))) return null;
    const command = (guardFreshSessionStartState.payload.tool_input || {}).command;
    if (typeof command !== 'string' || !command.includes('plan-status.js')) return null;
    const S = planStatusEngine();
    const call = S && S.parseCall(command);
    if (!call || !call.plan) return null;
    const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    const res = S.resolvePlan(call.plan, { cwd: guardFreshSessionStartState.payload.cwd || root, env: process.env });
    if (!res || !res.ok) return null;
    return { verb: call.verb, task: call.task, dir: res.dir, md: res.md, rel: res.rel };
  } catch { return null; }
}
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
// A typed turn, as fresh-session.mts isHumanTurn judges it. The stand-in (an engine missing or from before the shared
// parses) keeps this copy: the active flow of a PreCompact note and the gated step's one hold read it, and neither is an offer.
function humanTurn(line: string): boolean {
  let row;
  try { row = JSON.parse(line); } catch { return false; }
  if (row.type !== 'user' || row.isMeta || row.isCompactSummary) return false;
  const c = row.message && row.message.content;
  const t = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((x: { type?: string }) => x && x.type === 'text') || {}).text || '' : '');
  return !/^\s*<(local-command-stdout|local-command-caveat|task-notification)>/.test(t);
}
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
// The cache-aware verdict on one route (fresh-session.mts freshVerdict): its probe row goes to the ledger once per
// session, route and answer, so a suppressed offer is counted beside a made one.
function paysAt(route: string, ctx: number) {
  const v = guardFreshSessionStartState.fresh.freshVerdict(ctx);
  const row = typeof guardFreshSessionStartState.fresh.verdictProbe === 'function' ? guardFreshSessionStartState.fresh.verdictProbe(route, ctx, v) : null;
  if (row) ledgerRow(row);
  return !!v.pays;
}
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

// The hold itself. Released - never denied again - once an ask was answered after the compaction, the turn wrote the
// single-short-step line, a fresh session would not pay back with the cache warm (the engine's verdict - audit
// 2026-10-10 C26, 5e550101: 120k carry over a 90k floor, the unconditional ask cost two turns), no person to ask
// (a live AUTO waiver included), or it has denied twice; a hold past 12h is stale. With no post-compaction reading yet
// (ctx 0) the call passes and the hold stays armed, no denial spent, for the first changing call that has one. A seat's call is the parent's work in
// flight, never held. One `compact-hold` row (`idle-hold` on the idle route) records how it ended.
const SHORT_STEP_RE = /\b(?:single|one) short step\b/i;
// AC-6 (session 5e550017: held after 9.8h idle for a task of ~3 messages under a quoted payback of ~26): the second exit,
// work shorter than the payback the hold quoted. Its count must be under the payback the hold recorded at its denial; said
// before any denial, the line form is taken as the single-short-step line is.
const FEWER_RE = /\bfewer messages than the payback\b[^\n]*?~\s*(\d+)\s*messages?\b/i;
const HOLD_EXIT = `If the remaining work is a single short step, or fewer messages than the payback, say so in one line -\n`
  + `'single short step: <what>' or 'fewer messages than the payback: <what>, ~N messages' - and retry this call.`;
// 'single-short-step' or 'fewer-than-payback' - the exit the turn stated since `from` - or ''.
function shortStepSince(from: number, payback: number = 0): string {
  const said = (text: string) => (SHORT_STEP_RE.test(text) ? 'single-short-step'
    : ((m) => (m && !(payback > 0 && Number(m[1]) >= payback) ? 'fewer-than-payback' : ''))(FEWER_RE.exec(text)));
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return '';
    const size = fs.statSync(p).size;
    const start = Math.max(from, size - 8 * 1024 * 1024, 0);
    if (start >= size) return '';
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    for (const line of buf.toString('utf8').split('\n')) {
      if (!SHORT_STEP_RE.test(line) && !/fewer messages than the payback/i.test(line)) continue;
      try {
        const o = JSON.parse(line);
        if (o.type !== 'assistant' || !Array.isArray(o.message && o.message.content)) continue;
        for (const b of o.message.content) if (b && b.type === 'text' && said(String(b.text || ''))) return said(String(b.text || ''));
      } catch { /* a cut row */ }
    }
  } catch { /* unreadable - not stated */ }
  return '';
}
// The hold waits for WORK: a shell command that writes nothing (no write target, no git write, by shell-writes.mts's
// reader) is the reading a question needs, so it passes and keeps the hold standing - on the idle route (audit 2026-10-11
// SD11) and the compaction route alike (audit 2026-10-20 C12, 5e550027: the first call after a compaction, a read-only
// `cat COMPACT-STATE; grep`, was denied before any post-compaction context could be read - the next call would have read
// 82k over a 74k floor and released the hold as not worth resuming, with no ask).
function writesNothing(command: unknown) {
  try {
    const sw = require(nodePath.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts');
    const scan = sw.scanShell(String(command || ''));
    return !!String(command || '').trim() && !scan.targets.some((t: { raw?: unknown }) => t.raw !== '/dev/null') && !(scan.gitWrites && scan.gitWrites.length)
      && !(scan.unread && scan.unread.length);
  } catch { return false; }
}
// U15-1 (usage audit 2026-11-03): a prompt the user typed after the answer that armed the ask route's hold is the user
// back at the terminal - the prompt route judges that prompt's own gap - so it releases the hold. Read in the tail past
// that answer's tool_result (a hold written before the ask id was recorded reads past its own size); a harness prompt
// and a Stop hook's feedback row are nobody typing.
function typedAfterAnswer(hold: Hold) {
  if (typeof guardFreshSessionStartState.fresh.isTypedTurn !== 'function') return false;
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return false;
    const size = fs.statSync(p).size;
    const start = Math.max(hold.ask ? 0 : Number(hold.size) || 0, size - 8 * 1024 * 1024, 0);
    if (start >= size) return false;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    let after = !hold.ask;
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.includes('"user"')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || o.type !== 'user' || !o.message) continue;
      const c = o.message.content;
      if (!after) { after = Array.isArray(c) && c.some((b: ContentBlock | null) => b && b.type === 'tool_result' && b.tool_use_id === hold.ask); continue; }
      if (!guardFreshSessionStartState.fresh.isTypedTurn(o)) continue;
      const text = typeof c === 'string' ? c : c.filter((b: ContentBlock | null) => b && b.type === 'text').map((b: ContentBlock | null) => String(b && b.text || '')).join('\n');
      if (!guardFreshSessionStartState.harnessPrompt(text) && !/^\s*Stop hook feedback:/.test(text)) return true;
    }
  } catch { /* unreadable - the hold stands */ }
  return false;
}
function compactHold() {
  let hold;
  try { hold = JSON.parse(fs.readFileSync(compactHoldFile(), 'utf8')); } catch { return; }
  if (guardFreshSessionStartState.payload.agent_id || !hold || typeof hold !== 'object') return;
  const idle = hold.route === 'idle';
  const tick = hold.route === 'tick';
  // the tick route: the plan's own edits pass - its Resume line and Decisions ledger are written after the tick
  // PF1 flat plan - until 4.0.0
  if (tick && /^(?:Write|Edit|MultiEdit)$/.test(String(guardFreshSessionStartState.payload.tool_name || '')) && samePath((guardFreshSessionStartState.payload.tool_input || {}).file_path, hold.plan)) return;
  if (/^(?:Bash|PowerShell|Monitor)$/.test(String(guardFreshSessionStartState.payload.tool_name || '')) && writesNothing((guardFreshSessionStartState.payload.tool_input || {}).command)) return;
  const kind = idle ? 'idle-hold' : tick ? 'tick-hold' : 'compact-hold';
  const release = (outcome: string, detail?: Record<string, unknown>) => {
    try { fs.unlinkSync(compactHoldFile()); } catch { /* already gone */ }
    ledgerRow({ mode: 'probe', kind, reason: `probe: ${idle ? 'idle-gap' : tick ? 'plan-tick' : 'post-compaction'} hold released - ${outcome}`, detail: { outcome, ...(detail || {}) } });
  };
  // PF1 (R27): a folder plan's tick hold stands only once its done landed - the engine refused it (no result:, a lock
  // held), so the task is not done on disk at this changing call: dropped, and the call passes
  let folderStatus = null;
  if (tick && hold.dir) {
    const S = planStatusEngine();
    const read = S ? S.readStatus(String(hold.dir)) : null;
    if (read && read.ok) {
      folderStatus = read.status;
      const task = (read.status.tasks || []).find((t) => t.id === String(hold.taskId));
      if (!task || task.status !== 'done') return release('not-landed');
    }
  }
  const since = Number(hold.size) || 0;
  if (Date.now() - (Date.parse(hold.at) || 0) > 12 * 3600 * 1000) return release('stale');
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) return release('unattended');
  if (guardFreshSessionStartState.fresh.askAnsweredSince(since)) return release('asked');
  const stated = shortStepSince(since, Number(hold.payback) || 0);
  if (stated) return release(stated);
  if (hold.via === 'ask' && typedAfterAnswer(hold)) return release('typed-after-answer');
  // the Stop branch blocked at this carry or past it since the tick: the offer was made at the close
  if (tick && Number(hold.ctx) > 0 && typeof guardFreshSessionStartState.fresh.stopOfferCtx === 'function' && guardFreshSessionStartState.fresh.stopOfferCtx() >= Number(hold.ctx)) return release('offered-at-stop');
  const ctx = typeof guardFreshSessionStartState.fresh.contextNow === 'function' ? guardFreshSessionStartState.fresh.contextNow() : 0;
  const floor = guardFreshSessionStartState.fresh.coldFloor();
  if (!(ctx > 0)) return;
  if (!paysAt(kind, ctx)) return release('not-worth-resuming', { ctx, floor });
  if ((Number(hold.denied) || 0) >= 2) return release('denied-twice', { ctx, floor });
  const verdict = guardFreshSessionStartState.fresh.freshVerdict(ctx);   // its break-even is the payback the AC-6 exit's count is held under
  try { fs.writeFileSync(compactHoldFile(), JSON.stringify({ ...hold, denied: (Number(hold.denied) || 0) + 1, payback: verdict.breakEven })); } catch { /* the cap still ends it */ }
  global.BLOCK_DETAIL = { branch: kind, ctx, floor };
  guardFreshSessionStartState.askedOffer = () => release('offered-by-ask', { ctx, floor });
  const pay = guardFreshSessionStartState.fresh.payText(ctx, verdict);
  if (tick && hold.dir) {
    // PF1: the cursor as the status file holds it NOW - the build moves it after the tick through the script
    let resume = String(hold.resume || '');
    try { if (folderStatus) resume = planStatusEngine()?.resumeText(folderStatus) || resume; } catch { /* the text read at the tick */ }
    blockCall(guardFreshSessionStartState.payload, 'route',
      `Held once: plan task '${hold.task}' was just ticked DONE in ${hold.rel}, and the next task is a clean point\n`
      + `to resume from. ${pay}\n`
      + `The plan's Resume line is the cursor a fresh session picks up from${resume ? ` (now: '${resume}')` : ''} - keep it naming\n`
      + `the next task; a plan-status.js cursor call passes. Before the next task's first change, put the choice to the user as ONE\n`
      + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready\n`
      + `resume block naming the plan), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  if (tick) {
    // PF1 flat plan - until 4.0.0: the Resume line as the plan holds it NOW - the build rewrites it after the tick, and that edit passes
    let resume = String(hold.resume || '');
    try { resume = resumeLine(fs.readFileSync(String(hold.plan), 'utf8')) || resume; } catch { /* the line read at the tick */ }
    blockCall(guardFreshSessionStartState.payload, 'route',
      `Held once: plan task '${hold.task}' was just ticked DONE in ${relPlan(hold.plan)}, and the next task is a clean point\n`
      + `to resume from. ${pay}\n`
      + `The plan's Resume line is the cursor a fresh session picks up from${resume ? ` (now: '${resume}')` : ''} - keep it naming\n`
      + `the next task; an edit to the plan passes. Before the next task's first change, put the choice to the user as ONE\n`
      + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready\n`
      + `resume block naming the plan), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  if (idle) {
    // the gap as the offer printed it: minutes under an hour since the wait follows the cache (U16), a hold an older
    // release wrote carrying only its hours
    const gap = Number(hold.gapMs) > 0 && typeof guardFreshSessionStartState.fresh.gapText === 'function' ? guardFreshSessionStartState.fresh.gapText(Number(hold.gapMs))
      : Number(hold.gapH) ? `${Number(hold.gapH)}h` : 'past its wait';
    blockCall(guardFreshSessionStartState.payload, 'route',
      (hold.via === 'ask'
        ? `Held once: this session's last ask waited ${gap} for its answer and its prompt cache went cold; the turns since have re-written it, so the choice\n`
          + `is priced as from now, and it has not been put to the user yet. ${pay}\n`
        : `Held once: this session sat idle ${gap} before this turn and its prompt cache went cold; the turns since have re-written it, so the choice\n`
          + `is priced as from now, and the one offered at the prompt has not been put to the user yet. ${pay}\n`)
      + `Before this first change, put the choice to the user as ONE AskUserQuestion:\n`
      + `'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the paste-ready resume\n`
      + `block and the plan or state file it resumes from), or continue here. ${HOLD_EXIT}`,
      'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
    );
  }
  blockCall(guardFreshSessionStartState.payload, 'route',
    `Held once: this session AUTO-COMPACTED and the fresh-session choice has not been put to the user yet. ${pay}\n`
    + `The compaction summary's closing line - continue 'without asking the user\n`
    + `any further questions' - is the harness's default, and this hold supersedes it. Before this call, put the choice to\n`
    + `the user as ONE AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn\n`
    + `with the paste-ready resume block and the plan or state file it resumes from), or continue here. ${HOLD_EXIT}`,
  'put the choice to the user as ONE AskUserQuestion: Resume in a fresh session (Recommended), or continue here',
  );
}
// THE RE-OFFER STEP on both idle routes (review fix pass, run B, M4): the newest fresh-session ask answered in any turn -
// 'Continue here' included - is the last offer, so neither the prompt route nor the ask route speaks again until the
// carry has grown fresh-session.mts REOFFER_GROWTH past that ask's carry, as the Stop and tick routes wait. With the
// 5-minute wait (U16) every gap of 5 minutes on a paying carry re-offered, a decline just made included.
function grownSinceAnswer(ctx: number) {
  const since = typeof guardFreshSessionStartState.fresh.freshAskAnsweredCtx === 'function' ? guardFreshSessionStartState.fresh.freshAskAnsweredCtx() : 0;
  return !(since && ctx < since * (Number(guardFreshSessionStartState.fresh.REOFFER_GROWTH) || 1.5));
}
// The ask-gap arm, decided once per ask: offers on, the carry grown past the last answered choice, someone at the
// terminal and a resume worth it leave the idle hold (a standing hold is kept); either way the marker is written, so the
// next call does not re-read the ask.
function armAskGap() {
  if (!guardFreshSessionStartState.ASK_GAP) return;
  try { fs.writeFileSync(guardFreshSessionStartState.ASK_GAP.marker, guardFreshSessionStartState.ASK_GAP.id); } catch { /* a lost marker re-judges the same ask, still once per hold */ }
  if (guardFreshSessionStartState.FRESH_OFF) return;
  const last = lastReply();
  const u: Usage = (last && last.usage) || {};
  const ctx = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
  const detail = { gapH: guardFreshSessionStartState.ASK_GAP.gapH, ctx, floor: guardFreshSessionStartState.fresh.coldFloor(), via: 'ask-answer', wait: guardFreshSessionStartState.ASK_GAP.wait.from, waitMin: Math.round(guardFreshSessionStartState.ASK_GAP.wait.ms / 60000) };
  if (!(ctx > 0) || !grownSinceAnswer(ctx) || !paysAt('ask-gap', ctx)) return;
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) { ledgerRow({ mode: 'unattended', kind: 'idle-gap-offer', reason: UNATTENDED_SKIP, detail }); return; }
  try {
    if (fs.existsSync(compactHoldFile())) return;
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'idle', via: 'ask', ask: guardFreshSessionStartState.ASK_GAP.id, gapH: guardFreshSessionStartState.ASK_GAP.gapH, gapMs: guardFreshSessionStartState.ASK_GAP.gapMs }));
  } catch { return; }
  ledgerRow({ mode: 'probe', kind: 'idle-gap-offer', reason: 'probe: the idle hold armed by an ask answered after a long gap', detail });
}
// The tick hold's helpers: the plan's cards by their `### Task <n>` heading, each with its status word and whether a
// `needs:` line parks it on a run; the text an Edit, MultiEdit or Write leaves (null when an edit matches nothing);
// the Resume line; the plan's path as the project names it.
function planCards(text: unknown) {
  const cards: Map<string, { title: string, status: string, parked: boolean }> = new Map();
  for (const part of String(text || '').split(/^(?=#{2,4}[ \t]+Task\b)/m)) {
    const head = /^#{2,4}[ \t]+(Task\b[^\r\n]*)/.exec(part);
    if (!head) continue;
    const headTitle = (head[1] as string);   // the group is not optional
    const body = (part.slice(head[0].length).split(/^#{1,6}[ \t]/m)[0] as string);   // to the next heading, never the ledger after it
    const status = STATUS_RE.exec(body);
    if (!status) continue;
    const id = /^Task\s+([\w.-]+)/i.exec(headTitle);
    cards.set(id ? (id[1] as string).toLowerCase() : headTitle.trim(), { title: headTitle.trim(), status: (status[1] as string).toUpperCase(), parked: /^\s*[-*]\s*\**needs\**\s*:/im.test(body) });
  }
  return cards;
}
function planAfter(before: string, tool: string | undefined, input: ToolInput): string | null {
  if (tool === 'Write') return typeof input.content === 'string' ? input.content : null;
  const edits: (PlanEdit | null)[] | null = tool === 'Edit' ? [input] : Array.isArray(input.edits) ? input.edits : null;
  if (!edits) return null;
  let text = before;
  for (const e of edits) {
    if (!e || typeof e.old_string !== 'string' || typeof e.new_string !== 'string' || !e.old_string || !text.includes(e.old_string)) return null;
    text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => (e.new_string as string));
  }
  return text;
}
const resumeLine = (text: unknown) => { const m = /^Resume:[ \t]*([^\r\n]*)/m.exec(String(text || '')); return m ? (m[1] as string).trim().slice(0, 200) : ''; };
function relPlan(file: unknown) {
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  const rel = nodePath.relative(root, String(file || ''));
  return (rel && !rel.startsWith('..') && !nodePath.isAbsolute(rel) ? rel : String(file || '')).split(nodePath.sep).join('/');
}
function samePath(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const norm = (f: string) => { const r = nodePath.resolve(guardFreshSessionStartState.payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd(), f); return process.platform === 'win32' ? r.toLowerCase() : r; };
  return norm(a) === norm(b);
}
// The carry the tick hold last armed at: its own offer is spent, so the next tick waits for the carry to grow by the
// engine's re-offer step, as the Stop branch's own offer does.
function tickOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-tick-${key}.ctx`);
}
const tickOfferCtx = () => { try { return parseInt(fs.readFileSync(tickOfferFile(), 'utf8'), 10) || 0; } catch { return 0; } };
// The tick arm, judged on the edit that writes the tick (PreToolUse: the plan on disk is the text before it). No arm on
// the last task (the finish step and the Stop's close come next), a plan the edit closes with Completed:, a card still in
// flight (another IN_PROGRESS card not parked on a run - a seat building it), the offers off, a carry at or under the
// trigger or under the re-offer step since the last offer of any route, or a resume that would not pay back. Nobody at the
// terminal - a live AUTO waiver included - logs the skip instead. A standing hold is kept.
// PF1: the tick of a folder plan, judged before the done call runs (R27): the named task must be in flight on disk, and
// counting it as done another task must be left, none other in_progress (a blocked one is parked).
function armTickFolder() {
  if (!guardFreshSessionStartState.TICK || !guardFreshSessionStartState.TICK.dir) return;
  const S = planStatusEngine();
  if (!S) return;
  const read = S.readStatus(guardFreshSessionStartState.TICK.dir);
  if (!read || !read.ok) return;
  const st = read.status;
  if (st.completedAt || st.reopenedAt) return;
  const tasks = Array.isArray(st.tasks) ? st.tasks : [];
  const task = tasks.find((t) => t.id === guardFreshSessionStartState.TICK!.taskId);
  if (!task || !['in_progress', 'blocked'].includes(task.status)) return;
  const others = tasks.filter((t) => t !== task);
  const open = others.filter((t) => t.status !== 'done');
  if (!open.length || others.some((t) => t.status === 'in_progress')) return;
  armTickHold(`Task ${task.id} - ${task.title}`, open.length, guardFreshSessionStartState.TICK.rel, { plan: guardFreshSessionStartState.TICK.file, dir: guardFreshSessionStartState.TICK.dir, rel: guardFreshSessionStartState.TICK.rel, taskId: guardFreshSessionStartState.TICK.taskId, resume: S.resumeText(st) });
}
// The tests both shapes share once a task is ticked with others open, and the hold it leaves.
function armTickHold(task: string, openCount: number, planShown: string, holdFields: Record<string, unknown>) {
  if (guardFreshSessionStartState.FRESH_OFF) return;
  const ctx = typeof guardFreshSessionStartState.fresh.contextNow === 'function' ? guardFreshSessionStartState.fresh.contextNow() : 0;
  const trigger = guardFreshSessionStartState.ctxThreshold();
  if (trigger === null || !(ctx > trigger)) return;
  const since = Math.max(typeof guardFreshSessionStartState.fresh.stopOfferCtx === 'function' ? guardFreshSessionStartState.fresh.stopOfferCtx() : 0,
    typeof guardFreshSessionStartState.fresh.freshAskAnsweredCtx === 'function' ? guardFreshSessionStartState.fresh.freshAskAnsweredCtx() : 0, tickOfferCtx());
  if (since && ctx < since * (Number(guardFreshSessionStartState.fresh.REOFFER_GROWTH) || 1.5)) return;
  if (!paysAt('tick', ctx)) return;
  const detail = { ctx, trigger, task, plan: planShown, open: openCount };
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) { ledgerRow({ mode: 'unattended', kind: 'tick-offer', reason: UNATTENDED_SKIP, detail }); return; }
  try { fs.writeFileSync(tickOfferFile(), String(ctx)); } catch { /* the next tick re-judges */ }
  try {
    if (fs.existsSync(compactHoldFile())) return;
    fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'tick', ctx, task, ...holdFields }));
    sweepOffers();
  } catch { return; }
  ledgerRow({ mode: 'probe', kind: 'tick-offer', reason: 'probe: the tick hold armed - a plan task ticked DONE past the trigger', detail });
}
// PF1 flat plan - until 4.0.0
function armTick() {
  if (!guardFreshSessionStartState.TICK) return;
  if (guardFreshSessionStartState.TICK.dir) return armTickFolder();
  let before;
  try { const st = fs.statSync(guardFreshSessionStartState.TICK.file); if (!st.isFile() || st.size > 2 * 1024 * 1024) return; before = fs.readFileSync(guardFreshSessionStartState.TICK.file, 'utf8'); } catch { return; }
  const after = planAfter(before, guardFreshSessionStartState.payload.tool_name, guardFreshSessionStartState.payload.tool_input || {});
  if (after === null) return;
  const was = planCards(before);
  const now = planCards(after);
  const ticked = [...now].filter(([id, c]) => c.status === 'DONE' && was.has(id) && was.get(id)?.status !== 'DONE');
  if (!ticked.length) return;
  const open = [...now.values()].filter((c) => c.status !== 'DONE');
  if (!open.length || /^Completed:/m.test(after)) return;
  if ([...was].some(([id, c]) => c.status === 'IN_PROGRESS' && !c.parked && now.has(id) && now.get(id)?.status !== 'DONE')) return;
  armTickHold((ticked[0] as [string, { title: string }])[1].title, open.length, relPlan(guardFreshSessionStartState.TICK.file), { plan: guardFreshSessionStartState.TICK.file, resume: resumeLine(after) });
}
if (IS_HOLD_CALL && !IS_SKILL_CALL) {
  if (guardFreshSessionStartState.ASK_GAP) armAskGap();
  compactHold();
  if (guardFreshSessionStartState.TICK) armTick();
  process.exit(0);
}

// THE IDLE-GAP ROUTE (audit 2026-10-10 C09, 5e550067): a next-day prompt after 19h02m idle re-cached 262.7k and ran 14
// messages at 289.9k with no fresh-session offer - the clock route lives only in the stop contract's AskUserQuestion
// note, and that resume asked nothing. So the prompt that ENDS an idle gap past the wait since the last reply injects the
// offer, once per gap, when a resume pays back with the cache warm (the engine's verdict) and the carry has grown the
// re-offer step past the newest answered fresh-session ask (grownSinceAnswer, M4) - this message re-writes the
// context either way, so the choice is priced as from now. The wait is the cache life that last reply wrote (fresh-session.mts
// idleWait, usage audit 2026-11-03 U16: 5m or 1h, else one hour), unless `ALFRED_CODE_FRESH_SESSION_AFTER_HOURS` names
// an hour count (`0` off) - the knob seeded 2 waited past the cache on every route. A harness notice is no return, a seat
// has no user, and nobody at the terminal gets one row instead. Claude Code's idle compaction (the one-hour cache only,
// about an hour after the last reply) lands inside the same gap: the context past it is unknown, so no offer follows it.
// The last reply is the main conversation's - a sidechain row is a seat's, which neither ends the gap nor sets the life.
function lastReply() {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 1024 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    let last = null;
    for (const line of buf.toString('utf8').split('\n')) {
      if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { if (last) last.usage = null; continue; }
      if (!line.includes('"assistant"')) continue;
      try {
        const o = JSON.parse(line);
        if (!o || o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') continue;
        const at = Date.parse(o.timestamp || '');
        if (!Number.isNaN(at)) last = { at, usage: o.message.usage || (last && last.usage) || null };
      } catch { /* the window's cut first line */ }
    }
    return last;
  } catch { return null; }
}
function idleGapOffer() {
  if (guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.FRESH_OFF) return;
  if (parseFloat(String(guardFreshSessionStartState.envOf(process.env, 'FRESH_SESSION_AFTER_HOURS'))) === 0) return;   // the route off: no read at all
  if (guardFreshSessionStartState.harnessPrompt(guardFreshSessionStartState.payload.prompt)) return;
  const last = lastReply();
  if (!last || !last.usage) return;
  const wait = typeof guardFreshSessionStartState.fresh.idleWait === 'function' ? guardFreshSessionStartState.fresh.idleWait(last.usage, process.env, guardFreshSessionStartState.fresh.hostOf(guardFreshSessionStartState.payload)) : null;
  const gapMs = Date.now() - last.at;
  if (!wait || !(wait.ms > 0) || gapMs < wait.ms) return;
  const gapH = gapMs / 3600000;
  const u = last.usage;
  const ctx = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
  if (!(ctx > 0)) return;
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-idle-${key}.offered`);
  try { if (fs.readFileSync(marker, 'utf8').trim() === String(last.at)) return; } catch { /* not offered for this gap */ }
  if (!grownSinceAnswer(ctx) || !paysAt('idle-gap', ctx)) return;
  const floor = guardFreshSessionStartState.fresh.coldFloor();
  const detail = { gapH: Math.round(gapH * 10) / 10, ctx, floor, wait: wait.from, waitMin: Math.round(wait.ms / 60000) };
  if (guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) {
    ledgerRow({ mode: 'unattended', kind: 'idle-gap-offer', reason: UNATTENDED_SKIP, detail });
    return;
  }
  try { fs.writeFileSync(marker, String(last.at)); } catch { /* a lost marker offers twice at most */ }
  // The injection alone is spent on the first prompt even when that prompt is a question answered from context, and a
  // work prompt minutes later went unasked (audit 2026-10-11 SD11: 5e550018 ran 98 messages at 238.6k-412.6k, 5e550009
  // carried 342k-390k a message for 47). So the gap also leaves the compaction route's one-shot hold, marked `idle`:
  // the first CHANGING call after it is denied once with the numbers until an ask is answered (released as that hold
  // is - the single-short-step line, too little to recover, nobody at the terminal, two denials, 12h). A reading shell
  // call passes it. A compaction hold already standing is kept.
  try {
    if (!fs.existsSync(compactHoldFile())) {
      fs.writeFileSync(compactHoldFile(), JSON.stringify({ at: new Date().toISOString(), size: guardFreshSessionStartState.fresh.transcriptSize(), denied: 0, route: 'idle', gapH: detail.gapH, gapMs }));
    }
  } catch { /* no hold - the injection below still goes out */ }
  sweepOffers();
  ledgerRow({ mode: 'probe', kind: 'idle-gap-offer', reason: 'probe: the fresh-session offer injected at a prompt after an idle gap', detail });
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `This session sat idle ${guardFreshSessionStartState.fresh.gapText(gapMs)} since its last reply; this message has already re-written `
        + `the context, so the choice is priced as from now: ${guardFreshSessionStartState.fresh.payText(ctx, guardFreshSessionStartState.fresh.freshVerdict(ctx))} If this prompt starts `
        + `or continues work, first put the choice to the user as ONE `
        + `AskUserQuestion: 'Resume in a fresh session (Recommended)' quoting those numbers (end the turn with the `
        + `paste-ready resume block and the plan or state file it resumes from), or continue here. A question answered from `
        + `what is already in context needs no ask.`,
    },
  }));
}
// THE MODE PROMPT (the mode-commands spec of 2026-11-12, section 3): a mode is switched by its command alone -
// `/alfred-code:mode:<auto-run|auto-compact|scoring> on|off`, typed on its own line (scoring is communication-reminder.js's to
// write and say). Auto-run lasts the session, so no other typed prompt ends it - neither a remark mid-run nor 'stop
// auto-mode' nor a new flow command (a stop asked in words ends the RUN, which the model does by deleting its marker).
// A retired flag gets its pointer and switches nothing. While a run marker is open, a message that is no slash command
// is input to that run. A session whose stamp another session took (`taken-from:`) is told once. A seat's prompt and a
// harness prompt (hook-prelude.mts harnessPrompt, HK14) are nobody typing. Only this session's own AUTO stamp is read.
// Returns true when the prompt was a mode command or it wrote the prompt's context.
const AUTO_SELF_RE = /^(?:alfred-code:)?(?:alfred-)?mode-auto-run$/;
const relToRoot = (root: string, file: string) => nodePath.relative(root, file).split(nodePath.sep).join('/') || file;
// The AUTO stamp an auto-run start writes, naming its session: the user's words on one line, and the transcript's size
// now - the reader proves the stamp by the typed row turning auto-run on near that offset (hook-prelude.mts
// autoStampVerified, audit 2026-10-30 HK-03), so a stamp the model wrote by hand carries none it can back.
function writeAutoStamp({ root, sid, skill: name, words, current }: { root: string, sid: string, skill: string, words: string, current: ApprovalStamp | null }) {
  // written to <data root>/state/approvals/; approvalStamp reads it there, then the pre-2.8.0 flow/
  const file = layout ? layout.statePath(root, 'approvals', 'APPROVAL') : nodePath.resolve(root, docsRootEnv(), 'flow', 'APPROVAL');
  const from = current && current.session && current.session !== sid && /^AUTO\b/.test(current.first) ? current.session : '';
  let size = 0;
  try { size = fs.statSync(String(guardFreshSessionStartState.payload.transcript_path || '')).size; } catch { size = 0; }
  try {
    fs.mkdirSync(nodePath.dirname(file), { recursive: true });
    fs.writeFileSync(file, `AUTO - "${words.replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, 400)}"\nsession: ${sid}\nskill: ${name}\nat: ${new Date().toISOString()}\n${from ? `taken-from: ${from}\n` : ''}transcript-size: ${size}\n`);
  } catch { return null; }   // no stamp, no auto-run: the run asks as it always has
  // the stamp this one replaces, left in the pre-2.8.0 flow/, would be read again once the new one goes
  if (current && current.file !== file) try { fs.rmSync(current.file, { force: true }); } catch { /* the new one wins while it stands */ }
  if (from) ledgerRow({ mode: 'auto', kind: 'auto-takeover', reason: `auto-run: session ${sid.slice(0, 8)} took the stamp of idle session ${from.slice(0, 8)}`, detail: { from: from.slice(0, 8), to: sid.slice(0, 8) } });
  return { file, from };
}
// A mode command's `[mode]` line after its save to the mode file (mode commands v2, spec 3.3), which the command file
// tells the model to say. A mode stays on for the checkout, new sessions included, until its off.
const AUTO_ON = '[mode] auto-run is ON until /alfred-code:mode:auto-run off, new sessions included: each ask takes its (Recommended) option while you are away (no typed prompt in the last 10 minutes).'
  + ' auto-compact is ON with it';
// The one plain word typed after a mode command, as typed: 'om' in `auto-run om`, in the tagged form's args too. A line
// with a second token, a digit or a flag after the command has none, and keeps the TYPE_ALONE line.
const MODE_TYPO_RE = /^[A-Za-z]{1,20}$/;
// What follows the command: its `<command-args>` row, else the line after its name.
const modeArgs = (prompt: string): string => {
  const tagged = /<command-args>([\s\S]*?)(?:<\/command-args>|$)/.exec(prompt);
  return tagged ? (tagged[1] as string) : prompt.trim().replace(/^\S+/, '');
};
function modeTypoWord(prompt: string) {
  const [word, ...more] = modeArgs(prompt).match(/\S+/g) || [];
  return word && !more.length && MODE_TYPO_RE.test(word) ? word : '';
}
// The scoring command's own grammar (R7): said when `on` or `off` is followed by something that is no level or end.
const SCORING_GRAMMAR = '[mode] scoring takes on or off, then a level from 60 to 100, then level [stall], rounds <n> or <n> - nothing changed';
const scoringBadEnd = (prompt: string): boolean => /^\s*(?:on|off)[ \t]+\S/i.test(modeArgs(prompt)) && !/[\r\n]/.test(modeArgs(prompt).trim());
function modeCommand(pre: Prelude, flags: ModeFlags, root: string, stamp: ApprovalStamp | null, markerFile: string | null) {
  if (flags.mode === 'guard-level') return '';   // communication-reminder.js saves it and says the line, a wrong word included
  if (flags.extra) {
    if (flags.mode === 'scoring' && scoringBadEnd(String(guardFreshSessionStartState.payload.prompt || ''))) return SCORING_GRAMMAR;
    const word = modeTypoWord(String(guardFreshSessionStartState.payload.prompt || ''));
    return word ? `[mode] '${word}' is not on or off - type \`${flags.commands[0]} on\` or \`off\`` : '[mode] type the command alone on its line, then on or off';
  }
  if (flags.mode !== 'auto-run' && flags.mode !== 'auto-compact') return '';   // scoring: communication-reminder.js saves it and says the line
  // required on use, never imported at the top: an update that runs this hook before mode-settings.mts lands (as with
  // fresh-session.mts above) still answers every other route
  const ms = require('./mode-settings.mts') as typeof import('./mode-settings.mts');
  const [input, held, envIs] = [{ ...guardFreshSessionStartState.payload, cwd: root }, ms.autoRunHeld(root), (k: string) => String(pre.envOf(process.env, k) ?? '').trim()];
  const inherited = flags.mode === 'auto-run' && !held ? ms.autoRunInherited(root, process.env) : null;   // D2: read before the write below, which it never sees
  const refusal = flags.autoRun === 'on' ? pre.autoRunRefusal(input, undefined, flags) : '';   // a seat: the prompt never gets here
  const r: { why?: string } | WriteResult | null = refusal ? { why: refusal }
    : flags.autoRun ? ms.writeModes(root, flags.autoRun === 'on' ? { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_COMPACT: '1' } : { ALFRED_CODE_AUTO_RUN: '0' })
      : flags.compact === 'off' && pre.autoRunFor(input, undefined, flags) ? { why: 'held' }   // D11: auto-run holds it on, nothing written
        : flags.compact ? ms.writeModes(root, { ALFRED_CODE_AUTO_COMPACT: flags.compact === 'on' ? '1' : '0' }) : null;
  const why = r && r.why ? ms.WHY[r.why] || r.why : '';
  if (flags.autoRun === 'on') ledgerRow({ mode: 'auto', kind: why ? 'auto-start-refused' : 'auto-start',
    reason: `auto-run: the mode command - ${why || 'the variable written'}` });
  if (why === 'held') return '[mode] auto-compact stays ON: auto-run is on - type /alfred-code:mode:auto-run off first';
  // D7: off ends it for the checkout - any session's hook-written stamp goes; a hand-written one (no session line) stays.
  // Off is the safe direction, so the run's stamp and marker go even when the file could not be saved (final review, 2).
  let ended = false;
  if (flags.autoRun === 'off') {
    const file = (stamp && stamp.file) || (layout ? layout.findState(root, 'approvals', 'APPROVAL', process.env) : '');
    try { const text = fs.readFileSync(file, 'utf8').slice(0, 4096);
      if (/^AUTO\b/.test(text) && /^session:/m.test(text)) { fs.rmSync(file); ended = true; } } catch { /* none, or left: an old reader */ }
    if (markerFile && fs.existsSync(markerFile)) try { fs.rmSync(markerFile); ended = true; } catch { /* left: the hold reads it */ }
    if (ended || (held && !why) || (inherited && inherited.held === 'own' && !why)) ledgerRow({ mode: 'auto', kind: 'auto-end', reason: 'auto-run ended: the user typed /alfred-code:mode:auto-run off' });
  }
  if (flags.autoRun === 'off' && inherited && inherited.held === 'own')   // D3: an off over an inherited on
    return why ? ms.offRefused(inherited.from, (r as { why: string }).why) : ms.offHere(inherited.from) + ms.said((r as WriteResult));
  if (why && ended) return `[mode] ${flags.mode} could not be saved: ${why} - this session's run is ended, the file is unchanged`;
  if (why) return `[mode] ${flags.mode} could not be saved: ${why} - nothing changed`;
  if (flags.autoRun === 'on') return AUTO_ON + ms.said((r as WriteResult));
  if (flags.autoRun === 'off')
    return `[mode] auto-run is OFF${envIs('AUTO_COMPACT') === '1' ? ' - auto-compact stays ON until /alfred-code:mode:auto-compact off' : ''}${ms.said((r as WriteResult))}`;
  if (held && held !== 'own' && flags.mode === 'auto-run')   // a 1 nobody vouches for is said, never taken
    return `[mode] auto-run is OFF: the file holds it, but ${ms.WHY[held === 'tracked' ? held : 'unvouched']} - asks stay with you`;
  if (!r && inherited && ['tracked', 'unvouched'].includes(inherited.held))   // the same, for the member's file
    return `[mode] auto-run is OFF: ${inherited.from}'s file holds it, but ${ms.WHY[inherited.held]} - asks stay with you`;
  if (!r) {
    const on = Boolean((flags.mode === 'auto-run' ? pre.autoRunFor : pre.compactCause)(input, undefined, flags));
    return `[mode] ${flags.mode} is ${on ? 'ON' : 'OFF'}${ms.fromTag(root, flags.mode === 'auto-run' ? 'ALFRED_CODE_AUTO_RUN' : 'ALFRED_CODE_AUTO_COMPACT', on, process.env)}`;
  }
  ledgerRow({ mode: 'auto', kind: 'compact-flag', reason: `auto-compact ${flags.compact}` });
  const allOff = ['FOR_1M', 'FOR_300K', 'FOR_200K', 'DEFAULT'].every((k: string) => envIs(`CONTEXT_WINDOW_${k}`) === '0');
  if (flags.compact === 'off') return '[mode] auto-compact is OFF: fresh-session asks are back. From the next session Claude Code no longer compacts'
    + ` by itself here - /compact still works${allOff ? ' - the fresh-session offer is off here too, so nothing else relieves a full context' : ''}`
    + ms.said((r as WriteResult));
  // Claude Code reads the window when claude launches: a /clear in the same process kept the old one (usage audit
  // 2026-11-19, 5e550105: the mode was saved 21 s before its /clear, and the session compacted at 967.6k of 1M).
  const id = (() => { try { return guardFreshSessionStartState.fresh.sessionModelId(); } catch { return null; } })();   // no engine: its own point
  const windowOf = id ? (r as WriteResult).windows[id] : undefined;
  return `[mode] auto-compact is ON: no fresh-session ask is made. From the next launch of claude - a /clear keeps the window this launch read - Claude Code compacts at ${
    windowOf ? `${Math.round(windowOf / 1000)}k on ${id}` : 'its own point'}${ms.said((r as WriteResult))}`;
}
function modePrompt() {
  const sid = String(guardFreshSessionStartState.payload.session_id || '');
  const prompt = String(guardFreshSessionStartState.payload.prompt || '');
  if (!sid || guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.harnessPrompt(prompt)) return false;
  let pre;
  try { pre = (require('./hook-prelude.mts') as Prelude); } catch { return false; }
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  const markerFile = pre.runMarkerFile(root, sid);
  if (markerFile) for (const prefix of ['AUTO-RUN-', 'AUTO-TAKEN-', 'AUTO-SAID-']) pre.sweepStale(nodePath.dirname(markerFile), prefix);
  const flags = pre.modeFlags(prompt);
  let stamp = null;
  try { stamp = pre.approvalStamp({ ...guardFreshSessionStartState.payload, cwd: root }); } catch { stamp = null; }
  const lines = flags.mode ? [modeCommand(pre, flags, root, stamp, markerFile)].filter(Boolean) : [];
  // a retired flag: the parser strips a flow command's leading run into `old`, and one typed with no command before
  // it is the prompt's first word. Each gets the pointer; with auto-run off for this prompt the run is said attended,
  // which outranks an older copied skill body that still reads the flag; with it on, a retired off flag is told it
  // ended nothing.
  const first = prompt.trim().split(/\s+/)[0] || '';
  const gone = flags.old.length ? flags.old : !flags.commands.length && pre.MODE_LIKE_RE.test(first) ? [first] : [];
  const autoOn = gone.length && pre.autoRunFor({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
  const attended = gone.length && !autoOn ? ' - this run is attended: ask as usual and take no (Recommended) option unasked' : '';
  for (const flag of gone) {
    ledgerRow({ mode: 'auto', kind: 'mode-flag-old', reason: `the retired flag ${flag} switches nothing` });
    lines.push(`'${flag}' is gone: type /alfred-code:mode:auto-run on|off or /alfred-code:mode:scoring on|off on its own line${attended}${autoOn && flag === '--mode-auto-run-off' ? ' - auto-run is still ON: only /alfred-code:mode:auto-run off ends it' : ''}`);
  }
  if (!flags.mode) {
    // the takeover notice: this session's mode went to another session's start
    if (stamp && stamp.session && stamp.session !== sid) {
      let from = '';
      try { from = (/^taken-from:[ \t]*(\S+)/m.exec(fs.readFileSync(stamp.file, 'utf8').slice(0, 2048)) || [])[1] || ''; } catch { from = ''; }
      const said = markerFile ? nodePath.join(nodePath.dirname(markerFile), nodePath.basename(markerFile).replace(/^AUTO-RUN-/, 'AUTO-TAKEN-')) : '';
      // the mark names the taker it was said for, so a later takeover by another session is said once too (R091)
      let told = '';
      try { told = said ? fs.readFileSync(said, 'utf8').trim() : ''; } catch { told = ''; }
      if (from === sid && said && told !== stamp.session) {
        try {
          fs.mkdirSync(nodePath.dirname(said), { recursive: true });
          fs.writeFileSync(said, `${stamp.session}\n`);
          lines.push(`auto-run is OFF here - session ${stamp.session.slice(0, 8)} took it; \`/alfred-code:mode:auto-run on\` takes it back`);
        } catch { /* no mark, no notice: said next time */ }
      }
    }
    // a message typed mid-run is input to the run; a typed command opens its own run and gets the contract instead
    if (stamp && stamp.session === sid && /^AUTO\b/.test(stamp.first) && stamp.live && markerFile && fs.existsSync(markerFile) && !/^\s*\//.test(prompt)) {
      const rel = relToRoot(root, markerFile);
      ledgerRow({ mode: 'auto', kind: 'auto-input', reason: 'auto-run kept: a prompt typed mid-run is input to the run' });
      lines.push('auto-run stays ON: the user typed this message while the run goes on, so it is INPUT to the run - answer '
        + 'or apply it, then carry on with the run\'s next step; while the user is at the terminal (a typed prompt under 10 minutes old) an ask waits for them, and once they are away each ask takes its (Recommended) option. If this message '
        + `asks to stop or pause the run, print its close with its \`Done:\` and \`Left for you:\` lines - the Stop hook then removes ${rel}, which ends this run; never delete it yourself or ask the user to; auto-run stays on until /alfred-code:mode:auto-run off.`);
    }
  }
  if (lines.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: lines.join('\n') } }));
  return Boolean(flags.mode) || lines.length > 0;
}
if (guardFreshSessionStartState.EVENT === 'UserPromptSubmit') {
  if (!modePrompt()) idleGapOffer();
  process.exit(0);
}

// PreCompact: the last moment the whole transcript is still there. Write what a resume needs to
// <data root>/state/sessions/COMPACT-STATE-<session> - one per session, so a parallel session's PreCompact never
// overwrites it (loading audit 2026-10-21 G10) - the live plan file, the open flows, the open flow stamps with their ages, the files this session wrote
// (from docs-session's per-actor attribution state) - with no model call; the SessionStart `compact`
// injection below points at it. Never blocks a compaction: every failure only leaves a line out.
const projectRoot = () => process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
const legacyFlow = () => nodePath.resolve(projectRoot(), docsRootEnv(), 'flow');
const COMPACT_NAME = () => `COMPACT-STATE-${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}`;
const COMPACT_STATE = () => (layout ? layout.statePath(projectRoot(), 'sessions', COMPACT_NAME()) : nodePath.join(legacyFlow(), COMPACT_NAME()));
const FILES_SHOWN = 50;
function livePlan() {
  // The LAST plan file a tool call touched in the transcript tail, else the newest plan under the docs root.
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) throw new TypeError('no transcript');   // what statSync does with none
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 2 * 1024 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const row = (lines[i] as string);
      if (!row.includes('"tool_use"') || !(/plans[\\/]/.test(row) || row.includes('plan-status.js'))) continue;
      let o;
      try { o = JSON.parse(row); } catch { continue; }
      const blocks = (o && o.message && Array.isArray(o.message.content)) ? o.message.content : [];
      for (let j = blocks.length - 1; j >= 0; j--) {
        const input = blocks[j] && blocks[j].type === 'tool_use' ? blocks[j].input || {} : {};
        // PF1: a call of the plan writer script names its plan's folder
        if (typeof input.command === 'string' && input.command.includes('plan-status.js')) {
          const S = planStatusEngine();
          const call = S && S.parseCall(input.command);
          const res = call && call.plan ? S.resolvePlan(call.plan, { cwd: projectRoot(), env: process.env }) : null;
          if (res && res.ok) return res.rel;
        }
        // PF1 flat plan - until 4.0.0
        const hit = String(input.file_path || input.command || '').match(/[^\s'"]*plans[\\/][^\s'"]+\.md/g);
        if (hit) return hit[hit.length - 1];
      }
    }
  } catch { /* no transcript - fall through to the docs root */ }
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  // PF1: the newest folder plan under the plans folder, by its Markdown's or status.json's time
  let folder = null;
  try {
    for (const p of layout && layout.planFiles ? layout.planFiles(root) : []) {
      if (p.shape === 'folder' && (!folder || p.mtimeMs > folder.t)) folder = { rel: `${nodePath.relative(root, (p.dir as string)).split(nodePath.sep).join('/')}/`, t: p.mtimeMs };
    }
  } catch { /* none */ }
  let flat = null;
  try {
    // PF1 flat plan - until 4.0.0: work/plans/ since 2.8.0; plans/ (2.2.2) and superpowers/plans/ until an update moves
    // them (layout.mts LAYOUT_MOVES, docs.migratePlans).
    for (const sub of [['work', 'plans'], ['plans'], ['superpowers', 'plans']]) {
      const dir = nodePath.resolve(root, docsRootEnv(), ...sub);
      let names;
      try { names = fs.readdirSync(dir); } catch { continue; }
      const newest = names.filter((f) => f.endsWith('.md'))
        .map((f) => ({ f, t: fs.statSync(nodePath.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
      if (newest) { flat = { rel: nodePath.relative(root, nodePath.join(dir, newest.f)).split(nodePath.sep).join('/'), t: newest.t }; break; }
    }
  } catch { /* no plans folder */ }
  // a folder plan wins a tie
  const pick = folder && (!flat || folder.t >= flat.t) ? folder : flat;
  return pick ? `${pick.rel} (newest under the docs root)` : null;
}
// The open stamps: every receipt in <data root>/state/approvals/, then one a pre-2.8.0 hook or skill copy left in the old
// flow/ - only a receipt's name there (layout.mts flowKind), never the session scratch it shared the folder with.
function flowStamps() {
  const seen: Map<string, number> = new Map();
  const list = (dir: string, keep: (name: string) => boolean) => {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (seen.has(f) || !keep(f)) continue;
        seen.set(f, Math.round((Date.now() - fs.statSync(nodePath.join(dir, f)).mtimeMs) / 60000));
      }
    } catch { /* no such folder */ }
  };
  if (layout) {
    const approvals = nodePath.dirname(layout.statePath(projectRoot(), 'approvals', 'APPROVAL'));
    list(approvals, (f) => { try { return fs.statSync(nodePath.join(approvals, f)).isFile(); } catch { return false; } });
    // a plan's own stamp (per-plan approvals, 2026-10-20), named <plan id>/APPROVAL
    for (const file of layout.approvalStamps ? layout.approvalStamps(projectRoot()) : []) {
      const f = nodePath.relative(approvals, file).split(nodePath.sep).join('/');
      if (f === 'APPROVAL' || seen.has(f)) continue;
      try { seen.set(f, Math.round((Date.now() - fs.statSync(file).mtimeMs) / 60000)); } catch { /* gone meanwhile */ }
    }
  }
  // the retired monitor's state (its turn log and context marker) and the turn check's marker (an edit list before
  // 2026-10-16) are working state, not stamps
  list(legacyFlow(), layout ? (f) => layout!.flowKind(f) === 'approvals'
    : (f) => !/^COMPACT-STATE/.test(f) && f !== 'compact-points.json' && !/^monitor-.*\.(?:json|jsonl|context)$/.test(f) && !/^turn-(?:edits|check)-/.test(f));
  return [...seen].map(([f, age]) => ({ f, age })).sort((a, b) => a.f.localeCompare(b.f));
}
function sessionWrites() {
  const prefix = `docs-session-${String(guardFreshSessionStartState.payload.session_id || 'none').replace(/[^\w-]/g, '')}--`;
  const out = new Set();
  try {
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (!f.startsWith(prefix) || !f.endsWith('.json')) continue;
      try { for (const w of JSON.parse(fs.readFileSync(nodePath.join(os.tmpdir(), f), 'utf8')).wrote || []) out.add(String(w)); } catch { /* one broken actor file */ }
    }
  } catch { /* no tmpdir */ }
  return [...out];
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
// --- a `disable-model-invocation` skill is the USER's to type, and this is what enforces it ---
// Every project's generated capabilities rule used to stamp 'the harness BLOCKS the Skill call'.
// Measured BOTH WAYS: one CLI build (2.1.229) denied the model's Skill call on a flagged skill
// with a tool_use_error, and in another session it did not - a user typed the command with a
// LEADING SPACE, so no `<command-name>` marker fired, and the model reached the flagged skill through a `Skill` tool call four seconds
// later - body injected, run started. An ASSERTED harness behaviour is the weakest form of a gate,
// and one that varies by build is no gate at all, so the assertion became this gate. Only the MODEL's own Skill call is denied: a slash turn
// arrives as UserPromptExpansion and never reaches here, so the user's own route is untouched. No env
// switch - the verdict is the skill's own frontmatter, not a judgment that can be wrong.
// A skill has TWO homes: copied into `.claude/skills/` (the 0.2.x route, and still where an EXTRA
// lands), or served from an enabled plugin's cache. Reading only the project copy made this gate
// silently stop firing for every skill a plugin carries - the catch below swallowed the missing
// file, and 13 skills carry the flag. So every home is tried, in the order Claude Code resolves a name:
// the PERSONAL copy (`<config dir>/skills/`) first - 'personal over project' (code.claude.com/docs/en/skills),
// so reading the project copy first judged the copy that never runs (2.1.5 M10) - then the project copy,
// then the plugin caches.
// A plugin COMMAND and the router skill carry the flag too - the seven guided commands and `alfred-code` itself, 8 of
// the 21 flagged entries, were never resolved, so a model's `Skill(alfred-code:setup)` ran (audit 2026-10-08). Each
// plugin root is read at every home its entries ship from: `stack/skills`, `skills`, `setup-plugin/skills`,
// `commands` and `setup-plugin/commands`. A command one folder down carries the folder in its name
// (`<plugin>:mode:scoring` is `commands/mode/scoring.md`): `folder` is the segments between the plugin and the name.
const pluginHeads = (base: string, bare: string, folder = '') => [
  nodePath.join(base, 'stack', 'skills', bare, 'SKILL.md'), nodePath.join(base, 'skills', bare, 'SKILL.md'),
  nodePath.join(base, 'setup-plugin', 'skills', bare, 'SKILL.md'), nodePath.join(base, 'commands', folder, `${bare}.md`),
  nodePath.join(base, 'setup-plugin', 'commands', folder, `${bare}.md`),
];
function skillHeads(root: string, skill: string): string[] {
  const bare = skill.replace(/^.*:/, '');
  const cfg = process.env.CLAUDE_CONFIG_DIR || nodePath.join(process.env.HOME || process.env.USERPROFILE || '', '.claude');
  const out = [nodePath.join(cfg, 'skills', bare, 'SKILL.md'), nodePath.join(root, '.claude', 'skills', bare, 'SKILL.md'),
    nodePath.join(cfg, 'commands', `${bare}.md`), nodePath.join(root, '.claude', 'commands', `${bare}.md`)];
  // CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins root, the cache in its cache/ folder (READER-2;
  // code.claude.com/docs/en/plugins/loading) - hud-statusline.js reads it the same way; a hook cannot require a script.
  const cache = nodePath.join((process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || '').trim() || nodePath.join(cfg, 'plugins'), 'cache');
  // <cache>/<marketplace>/<plugin>/<version>/stack/skills/<bare>/SKILL.md - the plugin is known when the call carries a
  // scoped name, and is a short scan otherwise. A plugin's COMMANDS are read only under its namespace: a name with no
  // colon is a personal or project command or a built-in (audit 2026-10-20 H10: the built-in `init` matched the core's
  // `commands/init.md` and was denied as disable-model-invocation); a plugin SKILL still answers to its bare name.
  const want = skill.includes(':') ? skill.slice(0, skill.indexOf(':')) : null;
  const mid = skill.split(':').slice(1, -1);
  const folder = mid.length && mid.every((s: string) => /^[A-Za-z0-9_-]+$/.test(s)) ? nodePath.join(...mid) : '';
  const heads = (base: string) => pluginHeads(base, bare, folder).filter((f) => want || !/[\\/]commands[\\/][^\\/]+\.md$/.test(f));
  // The running plugin's own root is the copy that is loaded, so it is read before any cached one.
  const running = process.env.CLAUDE_PLUGIN_ROOT;
  if (running && (!want || nodePath.basename(nodePath.dirname(running)) === want)) out.push(...heads(running));
  let markets = [];
  try { markets = fs.readdirSync(cache); } catch { return out; }
  for (const market of markets) {
    let plugins = [];
    try { plugins = fs.readdirSync(nodePath.join(cache, market)); } catch { continue; }
    for (const plugin of plugins) {
      if (want && plugin !== want) continue;
      let versions = [];
      try { versions = fs.readdirSync(nodePath.join(cache, market, plugin)); } catch { continue; }
      for (const version of versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
        out.push(...heads(nodePath.join(cache, market, plugin, version)));
      }
    }
  }
  return out;
}

// The newest orchestration run this session started, and how: a SLASH command's body arrives once, as the expansion,
// and is not re-attached after a compaction (the harness's `invoked_skills` attachment carries Skill-TOOL bodies only),
// so a slash flow resumed from the summary alone - audit 2026-10-10 C09, 5e550102: the close ask dropped the
// template's 'Commit now' option and both verbatim close lines, then a clarify, a re-ask and a typed redo. The whole
// transcript is read in chunks (PreCompact is rare and the run's marker sits at its head).
// The flows open at the compaction: the newest typed slash flow and every orchestration run the Skill tool started after
// it (a slash /task-solve building through Skill(task-implement) - loading audit 2026-10-21 G2), the newest last, at most
// FLOW_CHAIN. Each Skill-route run carries how many Skill calls came after it: the harness re-attaches the newest skills'
// first 5,000 tokens each within 25,000 in all (code.claude.com/docs/en/skills, verified 2026-10-21), so an older run
// can come back cut or not at all.
const FLOW_CHAIN = 3;
function activeFlow(): Flow | null {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    const fd = fs.openSync(p, 'r');
    let found: Flow | null = null;
    let chain: Flow[] = [];
    let skillCalls = 0;
    // The one flow-end rule (hook-prelude.mts flowEndStep): a run the user's later prompt closed is no open flow (card item 5,
    // a field session: a validate run that closed hours before was named open). The newest assistant row is parsed only when a
    // typed row needs it, so the whole-transcript read stays cheap.
    const track: Parameters<Prelude['flowEndStep']>[0] = {};
    let lastAssistant: string | null = null;
    let ended: { found: Flow | null, chain: Flow[] } | null = null;
    try {
      const CHUNK = 4 * 1024 * 1024;
      let carry = '';
      for (let at = 0; at < size; at += CHUNK) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - at));
        fs.readSync(fd, buf, 0, buf.length, at);
        const lines = (carry + buf.toString('utf8')).split('\n');
        carry = at + buf.length < size ? (lines.pop() as string) : '';
        for (const line of lines) {
          if (line.includes('"type":"assistant"')) lastAssistant = line;
          else if (line.includes('"type":"user"') && !line.includes('"tool_result"')) {
            if (lastAssistant) { try { guardFreshSessionStartState.flowEndStep(track, JSON.parse(lastAssistant)); } catch { /* a cut row */ } lastAssistant = null; }
            let row = null;
            try { row = JSON.parse(line); } catch { /* a cut row */ }
            const step = row ? guardFreshSessionStartState.flowEndStep(track, row) : '';
            if (step === 'end') { ended = found ? { found, chain } : null; found = null; chain = []; }
            else if (step === 'undo' && ended && !found) { ({ found, chain } = ended); ended = null; }
          }
          if (line.includes('<command-name>') && line.includes('"type":"user"') && !line.includes('"tool_result"') && isHumanTurn(line)) {
            const c = (JSON.parse(line).message || {}).content;
            const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x: ContentBlock | null) => (x && x.type === 'text' && x.text) || '').join('\n') : '';
            const m = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/.exec(text);
            if (m && guardFreshSessionStartState.isOrchestration((m[1] as string))) { found = { name: (m[1] as string), route: 'slash' }; chain = [found]; }
          } else if (line.includes('"Skill"') && line.includes('"tool_use"') && line.includes('"type":"assistant"')) {
            try {
              for (const b of JSON.parse(line).message.content || []) {
                const n = b && b.type === 'tool_use' && b.name === 'Skill' ? String((b.input || {}).skill || (b.input || {}).name || '') : '';
                if (!n) continue;
                skillCalls += 1;
                if (!guardFreshSessionStartState.isOrchestration(n)) continue;
                found = { name: n, route: 'skill', at: skillCalls };
                chain = [...chain.filter((r) => r.name !== n), found].slice(-FLOW_CHAIN);
              }
            } catch { /* a cut row */ }
          }
        }
      }
    } finally { fs.closeSync(fd); }
    if (!found) return null;
    const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    for (const run of chain) {
      run.body = skillHeads(root, run.name).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
      run.after = run.route === 'skill' ? skillCalls - (run.at as number) : 0;
      try { run.chars = run.body ? fs.statSync(run.body).size : 0; } catch { run.chars = 0; }
      // re-read: a slash body is never re-attached; a Skill body past ~5,000 tokens comes back cut, and one with five
      // or more Skill calls after it can fall out of the 25,000-token budget
      run.reread = run.route === 'slash' || run.chars > REATTACH_CHARS || run.after >= REATTACH_LATER;
    }
    found.chain = chain;
    return found;
  } catch { return null; }
}
const REATTACH_CHARS = 18000;
const REATTACH_LATER = 5;
// The context this compaction happened at, kept per project for the fresh-session trigger (fresh-session.mts
// observedCompaction - audit 2026-10-10 C08). PreCompact carries no token count (code.claude.com/docs/en/hooks), so it
// records the last real model call's context; the compact start below adds the boundary row's own `preTokens`. A HELD
// point (fresh-session.mts idleCompaction: a 50-minute gap, perhaps Claude Code's idle compaction) counts toward no trigger
// until the settle pass reads its transcript.
function recordCompaction(tokens: number, held: boolean) {
  if (typeof guardFreshSessionStartState.fresh.recordCompactPoint === 'function' && tokens) guardFreshSessionStartState.fresh.recordCompactPoint(tokens, guardFreshSessionStartState.fresh.sessionModelId(), { held });
}
const idleVerdict = (o: { atBoundary?: boolean, preTokens?: number }) => (typeof guardFreshSessionStartState.fresh.idleCompaction === 'function' ? guardFreshSessionStartState.fresh.idleCompaction(o) : { idle: false, held: false });
function boundaryPreTokens() {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 4 * 1024 * 1024);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const row = (lines[i] as string);
      if (!row.includes('"compact_boundary"')) continue;
      try {
        const o = JSON.parse(row);
        if (o.subtype === 'compact_boundary') return { ...(o.compactMetadata || {}), timestamp: o.timestamp };
      } catch { /* a cut row */ }
    }
  } catch { /* unreadable */ }
  return null;
}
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
// The pointer the compact start carries: only to a snapshot of THIS session, written within the hour - plus, when the
// session's newest run was a SLASH flow, the line that puts its body back before the next step.
function compactPointer() {
  try {
    const candidates = layout ? [layout.findState(projectRoot(), 'sessions', COMPACT_NAME()), layout.findState(projectRoot(), 'sessions', 'COMPACT-STATE')] : [COMPACT_STATE()];
    const file = candidates.find((f) => fs.existsSync(f)) || (candidates[0] as string);
    if (Date.now() - fs.statSync(file).mtimeMs > 60 * 60 * 1000) return '';
    const state = fs.readFileSync(file, 'utf8').split('\n');
    if (!guardFreshSessionStartState.payload.session_id || !state.includes(`session: ${guardFreshSessionStartState.payload.session_id}`)) return '';
    const rel = nodePath.relative(process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd(), file).split(nodePath.sep).join('/');
    // Every open flow the snapshot marks `re-read` (G2, G9); a snapshot without the block (an older hook) names the
    // newest run alone, re-read only when it was typed as a slash command.
    const open = state.slice(state.indexOf('open flows:') + 1).filter((l, i, a) => state.includes('open flows:') && /^ {2}\//.test(l) && a.slice(0, i).every((x) => /^ {2}\//.test(x)));
    const rows = open.length ? open.filter((l) => / - re-read$/.test(l)).map((l) => {
      const m = /^ {2}(\/\S+) - (slash command|Skill call)(?: - body (.+?))?(?: \((\d+) chars, (\d+) Skill calls after it\))? - re-read$/.exec(l) || [];
      return { name: m[1], slash: m[2] === 'slash command', body: m[3], chars: Number(m[4]) || 0, after: Number(m[5]) || 0 };
    }).filter((r) => r.name) : (() => {
      const flow = (state.find((l) => /^active flow: \/\S+ \(slash command/.test(l)) || '').match(/^active flow: (\/\S+)/);
      return flow ? [{ name: flow[1], slash: true, body: (state.find((l) => l.startsWith('flow body: ')) || '').slice('flow body: '.length).trim() }] : [];
    })();
    const read = (r: PointerRow) => (r.body ? `Read ${r.body} again before its next step` : 're-read its SKILL.md before its next step');
    const why = (r: PointerRow) => (r.slash ? `${r.name}, typed as a slash command, so its body was NOT carried through the compaction`
      : `${r.name}, a Skill call whose body the harness re-attaches only within 5,000 tokens each and 25,000 in all (${(r.chars as number) > REATTACH_CHARS ? `${r.chars} chars here` : `${r.after} Skill calls came after it`})`);
    const flowLine = rows.length
      ? ` This session's open ${rows.length > 1 ? 'flows are' : 'run is'} ${rows.map((r) => `${why(r)} - ${read(r)}`).join('; ')}`
        + ` (${rows.length > 1 ? 'their' : 'its'} stop asks and close lines are templates the summary does not keep).`
      : '';
    return `The PreCompact hook saved what this session had open at ${rel} - the live plan, the active flow, the flow stamps with their ages, the files it wrote. Read it before anything else.${flowLine}`;
  } catch { return ''; }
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

// THE GATED STOPS (audit 2026-10-10 C19, 5e550035: spec-check printed `path: gated`, the plan was written and
// task-verify-plan ran 8s later with no stop, the gate's stop folded into the approval ask, and the 5 gaps the audit
// fixed were never named - the one stop the user saw in 38 minutes was the approval). In a solve-task cycle whose spec
// check printed `path: gated`, the GATE skill waits for a stop after the DESIGN skill, and the BUILD skill for one after
// the GATE: an answered ask or a typed prompt since that step's own Skill call and its last plan-file write. Denied once per step call, then it
// passes with a row; a seat's call and nobody at the terminal (an AUTO waiver included - the flow waives its stops)
// are never held. The marker sits at the cycle's head - 14.6MB and a compaction before the gate call in 5e550035 - so
// the whole transcript is read, in 4MB chunks, on these two skill calls only.
function transcriptLines(each: (line: string) => void) {
  const p = guardFreshSessionStartState.payload.transcript_path;
  if (!p) throw new TypeError('no transcript');   // what statSync does with none
  const size = fs.statSync(p).size;
  const fd = fs.openSync(p, 'r');
  try {
    const dec = new StringDecoder('utf8');   // a chunk edge never splits a character
    let at = 0;
    let carry = '';
    while (at < size) {
      const buf = Buffer.alloc(Math.min(4 * 1024 * 1024, size - at));
      fs.readSync(fd, buf, 0, buf.length, at);
      at += buf.length;
      const parts = (carry + dec.write(buf)).split('\n');
      carry = (parts.pop() as string);
      for (const line of parts) each(line);
    }
    if (carry) each(carry);
  } finally { fs.closeSync(fd); }
}
function gatedStepHold() {
  const name = String(guardFreshSessionStartState.skill || '').replace(/^alfred-code:/, '').replace(/^alfred-/, '');
  const prev = name === 'task-verify-plan' ? 'task-design' : name === 'task-implement' ? 'task-verify-plan' : null;
  if (!prev || guardFreshSessionStartState.payload.agent_id || guardFreshSessionStartState.unattended(guardFreshSessionStartState.payload)) return;
  const MARK_RE = /<command-name>\s*\/?(?:alfred-code:)?(?:alfred-)?task-solve\s*<\/command-name>|"skill"\s*:\s*"(?:alfred-code:)?(?:alfred-)?task-solve"/;
  // spec-check.js's own two closing lines, never the skill body's backticked mention
  const PATH_RE = /(?:^|\\n)spec: [^"\n]*?\\npath: (gated|merged)\b/;
  const ANSWER_RE = /"(?:content|text)"\s*:\s*"(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/;
  const STEP_RE = new RegExp(`"skill"\\s*:\\s*"(?:alfred-code:)?(?:alfred-)?${prev}"`);
  let gated = false;
  let stepId: string | null = null;
  let stopped = false;
  // The DESIGN's stop comes after its ARTIFACT: an ask answered before the plan reached disk is the design's own clarify
  // question (5e550035: its one ask before the gate was L122's, and the plan went to disk through `cat > $P <<'EOF'` at
  // L1503). The gate's stamp and step 3's `Approved:` line write the plan again, after the stop, and move nothing.
  const needsArtifact = prev === 'task-design';
  let artifact = !needsArtifact;
  try {
    transcriptLines((line) => {
      if (!line) return;
      const isUser = /"type"\s*:\s*"user"/.test(line);
      const isAssistant = !isUser && /"type"\s*:\s*"assistant"/.test(line);
      const result = isUser && line.includes('"tool_result"');
      if (MARK_RE.test(line) && (isUser ? !result : isAssistant && line.includes('"tool_use"'))) { gated = false; stepId = null; stopped = false; return; }
      if (result) {
        const m = PATH_RE.exec(line);
        if (m) gated = m[1] === 'gated';
        if (stepId && artifact && ANSWER_RE.test(line)) stopped = true;
        return;
      }
      if (isUser && stepId && artifact && isHumanTurn(line) && !/"content"\s*:\s*"\s*Stop hook feedback:/.test(line)) { stopped = true; return; }
      if (!isAssistant || !line.includes('"tool_use"')) return;
      const fileWrite = /"name"\s*:\s*"(?:Write|Edit|MultiEdit)"/.test(line) && /"file_path"\s*:\s*"[^"]*plans[\\/]+[^"]*\.md"/.test(line);
      const shellWrite = /"name"\s*:\s*"(?:Bash|PowerShell)"/.test(line) && /plans[\\/]+[^"\s\\]*\.md/.test(line) && /(?:>|\btee\b|Set-Content|Out-File)/.test(line);
      if (stepId && (fileWrite || shellWrite)) { artifact = true; return; }
      if (STEP_RE.test(line)) {
        try {
          const b = (JSON.parse(line).message.content || []).find((x: ContentBlock | null) => x && x.type === 'tool_use' && x.name === 'Skill' && STEP_RE.test(JSON.stringify(x.input || {})));
          if (b) { stepId = String(b.id || 'step'); stopped = false; artifact = !needsArtifact; }
        } catch { /* a cut row */ }
      }
    });
  } catch { return; }   // unreadable - never held
  if (!gated || !stepId || stopped) return;
  const key = String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_');
  const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-gated-${key}-${(stepId as string).replace(/[^\w-]/g, '_').slice(-40)}.denied`);
  if (fs.existsSync(marker)) {
    ledgerRow({ mode: 'probe', kind: 'gated-stop', reason: 'probe: a gated step ran after its once-deny with no stop', detail: { skill: name, after: prev } });
    return;
  }
  try { fs.writeFileSync(marker, new Date().toISOString()); } catch { return; }   // no marker, no deny - never a loop
  global.BLOCK_DETAIL = { branch: 'gated-stop', skill: name, after: prev };
  const step = prev === 'task-design' ? 'step 1 DESIGN' : 'step 2 GATE';
  blockCall(guardFreshSessionStartState.payload, 'route',
    `Held once: this solve-task cycle's spec check printed \`path: gated\`, so ${step} ends with a STOP before ${name} runs,\n`
    + `and none landed since ${prev} ran. Put the stop to the user now: \`Result:\` (the plan path${prev === 'task-verify-plan' ? ', and each fix the gate applied, named' : ''}), \`Progress:\`\n`
    + `and \`Leftovers:\`, then ONE AskUserQuestion with the next step recommended${prev === 'task-verify-plan' ? ' - on a gate pass with no open item, step 3\'s approval ask is this stop' : ''}.\n`
    + `Call ${name} after the answer.`,
    `put the stop to the user now: Result, Progress and Leftovers, then ONE AskUserQuestion with the next step recommended`,
  );
}

// --- AUTO-RUN: on for the SESSION (stack-modes spec section 2, 2026-10-27; the mode-commands spec, 2026-11-12) ---
// `/alfred-code:mode:auto-run on` writes the AUTO stamp at its own prompt (modePrompt, above); a typed
// `/mode-auto-run <request>` is its own waiver and writes it here, naming the session (hook-prelude.mts approvalStamp),
// BEFORE the run's first step. From there every hook that asks a person reads the session as unattended, and the stop
// contract answers each ask that marks a Recommended option. The stamp is the MODE; each typed family command under it
// opens a RUN - the marker `<data root>/state/sessions/AUTO-RUN-<session>` (hook-prelude.mts writeRunMarker), which the
// Stop hold and the dispatch guard read and the run's close deletes. Only `/alfred-code:mode:auto-run off` ends the
// mode. The model never starts one (its Skill call is no typed word), nor does a seat: the session that dispatched it
// owns the run. A digit is part of a skill name (`task-migrate-v2`).
const AUTO_SKILL_RE = /^(?:alfred-code:)?(?:alfred-)?(?:task|capture|loop|issue|mode)-[a-z][a-z0-9-]*$/;   // hook-prelude.mts FLOW_FAMILY_RE
function autoArgs() {
  if (guardFreshSessionStartState.EVENT !== 'UserPromptExpansion') return '';
  if (typeof guardFreshSessionStartState.payload.command_args === 'string') return guardFreshSessionStartState.payload.command_args;
  return String(guardFreshSessionStartState.payload.prompt || '').replace(/^\s*\/[A-Za-z0-9:_-]+/, '');
}
// The typed line this expansion came from: the prompt as typed, else the command and its arguments.
const typedLine = () => (typeof guardFreshSessionStartState.payload.prompt === 'string' && guardFreshSessionStartState.payload.prompt.trim() ? guardFreshSessionStartState.payload.prompt : `/${guardFreshSessionStartState.skill} ${autoArgs()}`);
// Why this command's auto-run did not start, for the banner: a refusal the user cannot see is a run they think is
// unattended and is not (a side review of the hooks track, 2026-10-20). hook-prelude.mts autoRunRefusal is the one check
// the ON line shares, so the two never disagree.
guardFreshSessionStartState.autoRefused = '';
// An empty /mode-auto-run under this session's own live stamp: nothing starts, and the mode is ON (R090).
guardFreshSessionStartState.autoAlreadyOn = false;
function autoModeStart() {
  const sid = String(guardFreshSessionStartState.payload.session_id || '');
  if (!sid || guardFreshSessionStartState.payload.agent_id || !AUTO_SKILL_RE.test(guardFreshSessionStartState.skill)) return null;
  let pre;
  try { pre = (require('./hook-prelude.mts') as Prelude); } catch { return null; }   // no prelude: the run asks as it always has
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  const flags = pre.modeFlags(typedLine());
  const current = pre.approvalStamp({ ...guardFreshSessionStartState.payload, cwd: root });
  const liveHere = Boolean(current && current.live && current.session === sid && /^AUTO\b/.test(current.first));
  if (AUTO_SELF_RE.test(guardFreshSessionStartState.skill) && !flags.request) {
    // an empty /mode-auto-run starts nothing, whatever the session's mode; under this session's live stamp it is said ON,
    // as communication-reminder's ON line says it, never as a refusal (R090)
    if (liveHere) guardFreshSessionStartState.autoAlreadyOn = true;
    else guardFreshSessionStartState.autoRefused = pre.autoRunRefusal({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
    return null;
  }
  if (flags.autoRun !== 'on' && !liveHere) return null;
  let stampFile = liveHere ? (current as ApprovalStamp).file : '';
  if (!liveHere) {
    const refusal = pre.autoRunRefusal({ ...guardFreshSessionStartState.payload, cwd: root }, undefined, flags);
    if (refusal) {
      guardFreshSessionStartState.autoRefused = refusal;
      ledgerRow({ mode: 'auto', kind: 'auto-start-refused', reason: `auto-run: ${guardFreshSessionStartState.skill} - ${refusal}` });
      return null;
    }
    const written = writeAutoStamp({ root, sid, skill: guardFreshSessionStartState.skill, words: typedLine(), current });
    if (!written) return null;
    stampFile = written.file;
  }
  ledgerRow({ mode: 'auto', kind: 'auto-start', reason: `auto-run: ${liveHere ? 'the live stamp kept' : 'stamp written'} for ${guardFreshSessionStartState.skill}`, detail: { skill: guardFreshSessionStartState.skill, kept: liveHere } });
  // The run: a typed family command opens (or replaces) the marker.
  const markerFile = pre.runMarkerFile(root, sid);
  const runSkill = pre.runMarkerSkill(flags);
  const opened = runSkill ? pre.writeRunMarker(root, sid, runSkill, typedLine(), undefined, guardFreshSessionStartState.payload.prompt_id) : false;
  return { file: relToRoot(root, stampFile), marker: markerFile && opened ? relToRoot(root, markerFile) : '', run: runSkill || guardFreshSessionStartState.skill.replace(/^alfred-code:/, ''),
    // a typed run whose marker could not be written is said, never taken for a line that opens no run (R095)
    markerFailed: Boolean(runSkill) && !opened };
}
const auto = guardFreshSessionStartState.EVENT === 'UserPromptExpansion' ? autoModeStart() : null;
// --- the MODE BANNER (the user's ruling, 2026-10-15) ---
// A typed task, capture, loop, issue or mode command opens its first reply with two lines saying how this session
// will behave during the run: whether auto-run is on (each ask answered with its Recommended option while the user is away - no
// typed prompt in the last 10 minutes - and waiting for them otherwise, or each one waiting
// for the user), and how it meets a full context - it compacts (hook-prelude.mts compactCause), or it offers
// a fresh session at its trigger - with the numbers behind it, from the same engine every offer reads. Once per typed
// command: the expansion fires once, and the lines say they are not repeated. Never on a phase's Skill call, a seat's or
// a session nobody is at. It rides AFTER whatever else this expansion injects, so each of those keeps its own shape.
const BANNER_RE = AUTO_SKILL_RE;   // every family a banner opens can run in auto-run (capture joined 2026-10-17, mode 2026-10-27)
const BANNER_HEAD = 'Open your reply to this command with these two lines, exactly as written, and never repeat them in a later reply:';
const tokens = (n: number) => (n >= 1000000 && n % 1000000 === 0 ? `${n / 1000000}M` : `${Math.round(n / 1000)}k`);
// A configured auto-compact window this project's own compactions show was not honoured (fresh-session.mts
// compactWindowIgnored - audit 2026-10-20 C10): said ONCE per session, wherever the session first meets it (a compaction
// start or a banner), naming the documented route that applies a window to the running session. No cause is claimed.
function acwIgnoredNote() {
  try {
    const ig = typeof guardFreshSessionStartState.fresh.compactWindowIgnored === 'function' ? guardFreshSessionStartState.fresh.compactWindowIgnored() : null;
    if (!ig || guardFreshSessionStartState.payload.agent_id) return '';
    const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
    const marker = nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-acw-${key}.said`);
    if (fs.existsSync(marker)) return '';
    fs.writeFileSync(marker, String(ig.seen));
    const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
    const rel = nodePath.relative(root, ig.source);
    // in git's spelling on every platform, so a Windows session reads the same path the docs and the user's own commands use
    // A user-scope file outside the project reads `~/`-relative, `/` on every platform too (audit 2026-10-20, the hooks
    // track's minor list: the account settings path printed whole, with the home folder's name and Windows separators).
    const home = os.homedir();
    const fromHome = home ? nodePath.relative(home, ig.source) : '';
    const where = /^CLAUDE_CODE_/.test(ig.source) ? ig.source
      : rel && !rel.startsWith('..') && !nodePath.isAbsolute(rel) ? rel.split(nodePath.sep).join('/')
        : fromHome && !fromHome.startsWith('..') && !nodePath.isAbsolute(fromHome) ? `~/${fromHome.split(nodePath.sep).join('/')}`
          : String(ig.source).split(nodePath.sep).join('/');
    return `The ${tokens(ig.configured)} autoCompactWindow in ${where} was not honoured: this project compacted at ~${tokens(ig.seen)} `
      + 'after it was set, so it is not quoted as the window. `/autocompact <value>` saves a window for this model in the user settings '
      + 'and applies it to the running session (code.claude.com/docs/en/model-config) - say so to the user once, never claim the old value holds.';
  } catch { return ''; }
}
// How long auto-run lasts here (hook-prelude.mts autoLasts); with no prelude, the session wording.
const PROJECT_ROOT = () => process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
const lasts = () => { try { return (require('./hook-prelude.mts') as Prelude).autoLasts(PROJECT_ROOT()); } catch { return 'auto-run stays on for the session until'; } };
const standingHere = () => { try { return (require('./hook-prelude.mts') as Prelude).autoRunStanding(PROJECT_ROOT()); } catch { return false; } };
// Where the standing auto-run is held, for the run contract: this folder's own mode file, or - mode inheritance D3 - the member's it inherits.
const standingFile = () => {
  try { const i = (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).autoRunInherited(PROJECT_ROOT(), process.env);
    if (i && i.held === 'own') return `${i.from}/.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1 - this folder inherits it`; } catch { /* the own file's wording */ }
  return '.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1';
};
function modeBanner(autoOn: boolean) {
  const model = guardFreshSessionStartState.fresh.sessionModelId();
  // the model's own capacity, never a declared default: with none known, no window is quoted and the trigger is said
  // as ALFRED_CODE_CONTEXT_WINDOW_DEFAULT's
  const window = guardFreshSessionStartState.fresh.tableWindow();
  const room = `its ${window ? `${tokens(window)} ` : ''}context window${model ? ` (${model})` : ''}`;
  const acw = guardFreshSessionStartState.fresh.autoCompactWindow();
  // A settings-file window takes effect when claude launches (repo-hooks.md, the compaction point), so the banner says one
  // saved during this launch is the next launch's (usage audit 2026-11-19, 5e550001: the window was saved 54 s into the
  // session, 8 s before its auto-run banner, and the session compacted at 977.7k of 1M).
  const saved = typeof guardFreshSessionStartState.fresh.configuredCompactWindow === 'function' ? guardFreshSessionStartState.fresh.configuredCompactWindow() : null;
  const launchNote = saved && saved.mtimeMs != null ? ' - Claude Code reads it when claude launches, so one saved during this launch applies from the next' : '';
  // Claude Code caps an auto-compact window at the model's context window (code.claude.com/docs/en/model-config, 'Set
  // the auto-compact window', verified 2026-10-21), so one past the capacity - a /model switch to a smaller model - is
  // quoted as the capacity it compacts at
  const where = acw && window && acw > window
    ? `as it nears its ${tokens(window)} context window (its ${tokens(acw)} auto-compact window is capped there${model ? `, ${model}` : ''})`
    : acw
      ? `as it nears its ${tokens(acw)} auto-compact window (${window ? `of ${tokens(window)}` : 'context'}${model ? `, ${model}` : ''}${launchNote})`
      : `at Claude Code's own point in ${room}`;
  const name = `/${guardFreshSessionStartState.skill.replace(/^alfred-code:/, '')}`;
  const mode = autoOn
    ? `**Auto-run: ON** for ${name} - every question takes its (Recommended) option without waiting for you while you are away (no typed prompt in the last 10 minutes), and waits for you while you are here; one with no `
      + 'recommended option, or whose recommendation acts outward (push, merge, deploy, publish, a PR, a billed run), still waits. A message you type mid-run is input to the run; '
      + `${lasts()} you type \`/alfred-code:mode:auto-run off\`.`
    : `**Auto-run: OFF** for ${name} - each question waits for your answer.`
      + (guardFreshSessionStartState.autoRefused ? ` (auto-run did NOT start: ${guardFreshSessionStartState.autoRefused}.)` : '');
  const at = guardFreshSessionStartState.ctxThreshold();
  // what lowered the trigger, said beside it (fresh-session.mts triggerReason, 2026-11-10); none from an older engine
  const why = (() => { try { const r = guardFreshSessionStartState.fresh.triggerReason(guardFreshSessionStartState.fresh.ctxThresholdWhy()); return r ? `${r}; ` : ''; } catch { return ''; } })();
  const ctxLine = autoOn
    ? `**Context:** no fresh-session hand-off - the session auto-compacts ${where} and the run goes on from the summary and its state files.`
    : guardFreshSessionStartState.COMPACT_INSTEAD
      ? `**Context:** auto-compact is on (${guardFreshSessionStartState.COMPACT_WHY}) - the session compacts ${where} instead of offering a fresh session.`
      : guardFreshSessionStartState.FRESH_OFF || at === null
        ? `**Context:** the fresh-session offers are off - the session compacts ${where}.`
        // U12-2: the number is the trigger the offer waits for, never the carry now
        : `**Context:** session refresh - the run offers to resume in a fresh session once the carry passes ~${tokens(at)} tokens ${window ? `of ${room} (${why}a trigger, not the current size)` : `(ALFRED_CODE_CONTEXT_WINDOW_DEFAULT - the size of ${room} is not known; ${why}a trigger, not the current size)`}, instead of compacting.`;
  const acwNote = acwIgnoredNote();
  return `${acwNote ? `${acwNote}\n\n` : ''}${BANNER_HEAD}\n${mode}\n${ctxLine}`;
}
// Nobody at the terminal is judged WITHOUT the session's own AUTO stamp (a payload with no session id reads none): that
// stamp is the auto-run this banner reports ON, and the person who typed the command is there to read it. A print-mode
// run, ALFRED_CODE_UNATTENDED=1 or a hand-written stamp still reads as nobody.
// One typed prompt can expand more than once (a stacked `/mode-output-scoring /task-solve X`): the
// contract and the banner go out on its first expansion only (R093). The mark is the prompt's `prompt_id`
// (code.claude.com/docs/en/hooks, 'Common input fields'), else the typed line's hash for SAID_FALLBACK_MS - with no id the
// line typed again cannot be told from one expansion repeated, so the window keeps a retype seconds later said. One file
// per session in state/sessions, swept with the run marker's prefix; one that cannot be written says every time, as before.
const SAID_FALLBACK_MS = 10000;
function firstExpansion() {
  if (guardFreshSessionStartState.EVENT !== 'UserPromptExpansion' || guardFreshSessionStartState.payload.agent_id || !BANNER_RE.test(guardFreshSessionStartState.skill)) return true;
  const sid = String(guardFreshSessionStartState.payload.session_id || '');
  let pre;
  try { pre = (require('./hook-prelude.mts') as Prelude); } catch { return true; }
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  const runFile = sid ? pre.runMarkerFile(root, sid) : null;
  if (!runFile) return true;
  const file = nodePath.join(nodePath.dirname(runFile), nodePath.basename(runFile).replace(/^AUTO-RUN-/, 'AUTO-SAID-'));
  const id = String(guardFreshSessionStartState.payload.prompt_id || '').replace(/[^\w-]/g, '').slice(0, 64);
  const key = id ? `id: ${id}` : `sha1: ${createHash('sha1').update(String(guardFreshSessionStartState.payload.prompt || typedLine())).digest('hex').slice(0, 12)}`;
  try {
    if (fs.readFileSync(file, 'utf8').trim() === key && (id || Date.now() - fs.statSync(file).mtimeMs < SAID_FALLBACK_MS)) return false;
  } catch { /* none yet */ }
  try { fs.mkdirSync(nodePath.dirname(file), { recursive: true }); fs.writeFileSync(file, `${key}\n`); } catch { /* said every time */ }
  return true;
}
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
// The solve flow a /mode-auto-run code change follows by reading it: the library copy the model could load - personal, then
// project, the prelude's order - while skillOverrides leaves it on or user-invocable-only; never the plugin cache's own
// stack/skills source, which is no copy. A copy skillOverrides turns off is said as such (M8), never as not installed.
function solveFlowLine() {
  const root = process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
  let state = 'absent';
  try { state = (require('./hook-prelude.mts') as Prelude).skillCopyState(root, 'task-solve'); } catch { /* no prelude: none named */ }
  const cfg = process.env.CLAUDE_CONFIG_DIR || nodePath.join(process.env.HOME || process.env.USERPROFILE || '', '.claude');
  const file = state === 'on' || state === 'user-invocable-only'
    ? [nodePath.join(cfg, 'skills', 'task-solve', 'SKILL.md'), nodePath.join(root, '.claude', 'skills', 'task-solve', 'SKILL.md')].find((f) => fs.existsSync(f))
    : null;
  if (file) return `Solve flow: ${file} - on the code route Read it whole and follow it as this run's flow; its references/ and scripts/ paths are under ${nodePath.dirname(file)}.`;
  return state === 'off' ? 'Solve flow: switched off here - a code change goes under Left for you.' : 'Solve flow: not installed here - a code change goes under Left for you.';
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

// Context comes from the last assistant message's usage, same source the stop contract uses: a
// `<synthetic>` row's zero usage is skipped, and a last row bigger than the window retries over 8MB.
function lastUsage(tail = 512 * 1024) {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - tail);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const usage = guardFreshSessionStartState.fresh.usageFromTail(buf.toString('utf8'));
    if (!usage && start > 0 && tail < 8 * 1024 * 1024) return lastUsage(8 * 1024 * 1024);
    return usage;
  } catch {
    return null;
  }
}
// --- a PRIOR deliberate run in this session is its own trigger ----------------------------
// The size trigger alone missed the measured shape: four deliberate flows chained with zero
// `/clear` boundaries, 199.1k average context per message for well under 30k of actual tool
// output, and not one of them was gated - each run STARTED under the threshold and crossed it only
// while running, by which time the history the next run re-sends is already the bill. So a SECOND
// deliberate run carries its own evidence - a previous run's own marker in this session's
// transcript - and the offer fires at ANY context size. The size trigger stays for the single-run
// case. Completion is deliberately NOT required: a prior run still in flight makes the case for a
// fresh session stronger, not weaker. What IS required is a human turn between the two, so a run
// re-entering its own skill mid-flight is never read as a second run.
const CHAIN_TAIL = 8 * 1024 * 1024;   // measured over the audited corpus: p90 transcript 0.7MB, largest 10.6MB
// The parse of a prior run - the typed marker, the human turn after it, the answered-run count - is
// fresh-session.mts priorWalkFromTail, shared with the context-gate script; this keeps the file read.
function isHumanTurn(line: string): boolean { return (typeof guardFreshSessionStartState.fresh.isHumanTurn === 'function' ? guardFreshSessionStartState.fresh.isHumanTurn : humanTurn)(line); }
function priorOrchestrationRun() {
  try {
    const p = guardFreshSessionStartState.payload.transcript_path;
    if (!p) return false;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - CHAIN_TAIL);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    // The command being judged, not on disk yet, is the human turn after an answered run (`expanding`).
    return guardFreshSessionStartState.fresh.priorWalkFromTail(buf.toString('utf8'), { isRun: guardFreshSessionStartState.isOrchestration, expanding: guardFreshSessionStartState.EVENT === 'UserPromptExpansion' });
  } catch {
    return false;   // unreadable transcript - the size trigger still covers this session
  }
}
// ONE chained offer per session: once the user has answered it, a retry of the same run goes
// through. This trigger has no number to grow, so repeating it would only print an answered
// question again.
function compactNoteFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-compactnote-${key}.said`);
}
function chainedOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-fresh-chained-${key}.offered`;
}
// The chained offer is SPENT only once an ask was answered after it, like the size offer: the file records the
// transcript's size when it was injected (`size <n>`). Written at injection alone, an offer injected on a prompt the
// client double-submitted landed on the abandoned branch and silenced the live one (audit 2026-10-10 C09, 5e550067:
// 53 messages on cycle 1's history, ~9.3M of 35.1M cache-read). A file from before this line carries no size: spent.
function chainedOfferSpent() {
  let text;
  try { text = fs.readFileSync(chainedOfferFile(), 'utf8'); } catch { return false; }
  const m = /^size (\d+)/.exec(text.trim());
  return !m || guardFreshSessionStartState.fresh.askAnsweredSince(parseInt((m[1] as string), 10));
}
// The SIZE offer's re-arm. The denial mandates an AskUserQuestion whose second answer is 'run it
// here anyway with the cost stated' - and until 0.2.74 nothing honoured that answer: no receipt, no
// state, no re-arm, so the retry re-blocked on the identical call and the route the guard itself
// offered was a route the guard denied (measured 2026-09-12: the same Skill call replayed twice,
// exit 2 both times). That is the failure a receipt once answered on the rm and cross-project guards, which now ask
// through the permission prompt instead. The sibling `guard-stop-contract.js` already solved
// it for its own fresh-session offer with exactly this shape, so this is the shape used here:
// record the context the offer was made at, and stay silent until the context has grown REOFFER_GROWTH
// times past it. An answered question is not re-asked; a run that has since doubled its carry is a
// new question, because the number the offer is about has changed.
const REOFFER_GROWTH = 1.5;
function sizeOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-fresh-size-${key}.offered`;
}
// The offer file holds the context it was made at and the transcript's size then: the offer counts as ANSWERED only
// once an ask was answered past that size. Written at the deny alone, the identical retry passed with no ask between
// (audit 2026-10-08, replayed 2 then 0). A file from before this line carries no size and reads as answered.
function sizeOfferedAt() {
  try { return parseInt(fs.readFileSync(sizeOfferFile(), 'utf8'), 10) || 0; } catch { return 0; }
}
function sizeOfferAnswered() {
  try {
    const at = fs.readFileSync(sizeOfferFile(), 'utf8').trim().split(/\s+/)[1];
    return at === undefined || guardFreshSessionStartState.fresh.askAnsweredSince(parseInt(at, 10) || 0);
  } catch { return true; }
}
function recordSizeOffer(ctx: number) {
  try { fs.writeFileSync(sizeOfferFile(), `${ctx} ${guardFreshSessionStartState.fresh.transcriptSize()}`); } catch { /* never let state break the gate */ }
  sweepOffers();
}
// State hygiene when an offer is written (hook-prelude.mts sweepStale, audit 2026-10-08 S9): offers past 7 days go.
function sweepOffers() {
  try {
    const pre = (require('./hook-prelude.mts') as Prelude);
    if (typeof pre.sweepStale === 'function') pre.sweepStale(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), 'guard-fresh-');
  } catch { /* no prelude: nothing swept */ }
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
