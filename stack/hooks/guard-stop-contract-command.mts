// Four wirings (Stop, SubagentStop, PreToolUse AskUserQuestion, PreToolUse SubagentHandback - the shell-result one went
// in the deep hooks review 2026-10-16). The first three hold one contract: the blocking-ask mandate (alfred-interaction.md) and the
// fresh-session construction check (the flow skills' stop contracts) both failed as prose in
// every audited strengthening - measured across 123 sessions: ~25 sessions ended turns on
// 'say the word' / 'want me to X?' prose (stalls of 13min-37h, one plaintext-credential
// decision dropped at /exit), and the 150k fresh-session option fired in ~0 of 50+ qualifying
// asks (0/11, 0/14, 0/7...) with the clause loaded verbatim. This hook is the mechanization.
//
// Stop wiring: a turn that ends on a decision-shaped question in PROSE (no AskUserQuestion
//   call in the final assistant message) is blocked - the model re-emits it as the tool call.
//   The text judged is the payload's `last_assistant_message` (the harness's own copy of the
//   turn's final text); the transcript tail is the fallback for a build that does not send it.
//   The same Stop wiring carries the fresh-session offer: on a CLEAN close past the
//   window-scaled trigger, the turn is held once so the user is asked whether to continue here
//   or resume fresh. It fires only after the work is done (never mid-response, which is what the
//   old PreToolUse denial did), and re-arms only when the context has grown 1.5x since the last
//   one - so a long session is asked once per real cost step, not once per question.
//   It also carries the DONE-GATE PROBE, log-only: a close claiming the change done / fixed / passing /
//   works / ready over a turn with a source edit (a file tool's, or a shell write read through
//   shell-writes.mts) writes one row per turn - `unrun` when the edit landed after the turn's last run
//   (`guard-stop-contract:done` in ALFRED_CODE_HOOKS_OFF off). And the RATIONALIZATION PROBE, log-only: a close dismissing a
//   failure in a turn with a red run, a skipped test or an added skip marker writes one row per turn.
// SubagentStop wiring: a subagent that closes on a wait nobody will end, with no background work of
//   its own, is held once and told to do its directive (see the branch below for the field report).
// PreToolUse (AskUserQuestion) wiring: the judgement notes are INJECTED - `hookSpecificOutput.additionalContext`,
//   presence-only, never ranking an option - and land beside the user's ANSWER, so each is worded for
//   that moment. It carries the four checks that have no other route (stale ask scope, a recommendation
//   contradicting an un-actioned request, the fresh-session offer for a flow whose every stop is a tool
//   call, and a live credential). A mechanical slip in the ask's own text (house voice, the fresh option's numbers)
//   is FIXED IN PLACE through updatedInput; a reason it cannot fix denies once per ask text, carrying the
//   corrected strings (I3, 2.1.4 audit; the 2026-10-17 usage audit). The fresh-session DENIAL this matcher used
//   to carry is gone for good: it fired mid-response and cost the user a red block every turn.
// PreToolUse (SubagentHandback) wiring: the output-scoring seal - the grader's report is written, sealed, into the score
//   file it names (sealScorecard). Before that, a seat whose own transcript shows a shell still running, unnamed in its
//   report, is held once per shell (leftoverHoldText) and nothing is sealed; the hook stops nothing.
// exit 2 = block (stderr fed back); exit 0 = allow. Fail-open on anything unparseable.
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AskOption, Env, Payload } from './guard-stop-contract-types.mts';
import { ANSWER_AGAIN, ANSWER_BEFORE_ASK, DONE_RE, THIRD_PARTY_RE, WHOLE_ANSWER } from './guard-stop-contract-pending-constants.mts';
import { typedQuestion } from './guard-stop-contract-typed.mts';
import { fencedPasteShown } from './guard-stop-contract-closes.mts';
import { LEGACY_PART, ROTATE_ASK_HEAD, ROTATE_RE } from './guard-stop-contract-credentials-constants.mts';
import { USER_STEP_REASON } from './guard-stop-contract-ask-constants.mts';
import { fieldsStamped } from './guard-stop-contract-flow.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { leftoverHoldText, liveBackgroundWork } from './guard-stop-contract-background.mts';
import { ledgerRow } from './guard-stop-contract-ledger.mts';
import { proseAsk } from './guard-stop-contract-prose-ask.mts';
import { readOnlyTurn, resumePickedThisTurn, userQuestion, workSinceTyped } from './guard-stop-contract-turn.mts';
import { closeRead } from './guard-stop-contract-left.mts';
import { answeredTyped, askFirst, askedFor, autoHolds, isRunStamp, newestTypedPrompt, runStoppedNow, userPresent } from './guard-stop-contract-prompts.mts';
import { parkedState, parkedHoldText, endRunOnClose, redactShapes, blockDetail, breadcrumb, sealScorecard } from './guard-stop-contract-steps-3.mts';
import { endRunOnTypedStop, interruptedLast } from './guard-stop-contract-steps-5.mts';
import { flowState, solveStepSinceTyped, solveTaskCycle } from './guard-stop-contract-steps-6.mts';
import { setDefaults, readPayload, loadEngine, holdWaitingSeat, loadShellWrites, sweepAndScore, readClose, findExposure, logExposure, holdMissingFields, holdOpenRun } from './guard-stop-contract-stop-1.mts';
import { passUnattended, holdResumeBlock, offerFreshSession, holdQuestionOffer, passAnsweredClose, holdDoneClose, holdProseAsk, readAutoRun, findUserStep, answerAutoRunAsk, readAskText, checkAsk } from './guard-stop-contract-stop-2.mts';
import { fixAsk, noteFixedAsk, denyAsk, noteAsk, writeAskNotes, scoringStopText } from './guard-stop-contract-stop-3.mts';
import { parkedClear } from './guard-stop-contract-io.mts';
import { sessionName } from './guard-stop-contract-state.mts';
const ENTRY_FILE = fileURLToPath(new URL('./guard-stop-contract.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

declare global
{
  // The mark that a Stop hold wrote the parked-acts list. BLOCK_VERDICT and BLOCK_DETAIL: hook-prelude.mts.
  var PARKED_WRITTEN: boolean | undefined;
}

// the process global a block leaves behind, typed as optional so a guard can delete it
const hookGlobals: { BLOCK_VERDICT?: { decision?: string, reason: string } | undefined } = global;
function main(): void {
  const ctx = {} as StopContractContext;
  ctx.ENTRY_FILE = ENTRY_FILE;

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Env, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
setDefaults(ctx);
// hook-prelude.mts harnessPrompt - a row the harness wrote (a task notice, a command's output, a seat's hand-back)
let harnessPrompt = (text: unknown): boolean => /^\s*(?:<(?:task-notification|local-command-stdout|local-command-caveat|agent-message|cross-session-message)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b)/.test(String(text || ''));
if (IS_MAIN) {
  let standsDown = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    envOf = prelude.envOf;
    ctx.unattended = prelude.unattended || ctx.unattended;
    ctx.printMode = prelude.printMode || ctx.printMode;
    ctx.autoLive = prelude.autoStampLive || ctx.autoLive;
    ctx.stampOf = prelude.approvalStamp || ctx.stampOf;
    ctx.pluginWalk = prelude.pluginWalkNow || ctx.pluginWalk;
    if (prelude.runMarkerFile) ctx.runMarkerOf = (input) => prelude.runMarkerFile(process.env.CLAUDE_PROJECT_DIR || input.cwd, input.session_id);
    ctx.modeFlagsOf = prelude.modeFlags || ctx.modeFlagsOf;
    ctx.flowEndStep = prelude.flowEndStep || ctx.flowEndStep;
    ctx.houseDash = prelude.HOUSE_DASH || ctx.houseDash;
    ctx.withoutShortLived = prelude.withoutShortLived || ctx.withoutShortLived;
    harnessPrompt = prelude.harnessPrompt || harnessPrompt;
    ctx.unreadable = prelude.unreadable || ctx.unreadable;
    if (prelude.stopHeldThisCycle) {
      ctx.stopHeld = (input) => prelude.stopHeldThisCycle('guard-stop-contract', input, undefined, { workSince: true });
      ctx.markHeld = (input) => prelude.markStopHeld('guard-stop-contract', input);
    }
    if (prelude.stopMarkerFile) ctx.autoCountFile = (input) => `${prelude.stopMarkerFile('guard-stop-contract', input)}.auto`;
    standsDown = prelude.standDown('guard-stop-contract');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // outside the try: a runner whose exit throws (shell-guards-runner.mts runGuard) must not have the catch swallow it
  if (standsDown) process.exit(0);
}
ctx.envOf = envOf;
ctx.harnessPrompt = harnessPrompt;
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
ctx.docsRootEnv = docsRootEnv;
readPayload(ctx);
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - the exit is outside the try, a caller's exit must not be swallowed.
try { ctx.cursorOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(ctx.payload, ENTRY_FILE); } catch { /* no prelude: run */ }
if (ctx.cursorOff) process.exit(0);

// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  let said = ''; // every word the hold writes, for stopHoldOut
  const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); said += last; return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
  const exit: typeof process.exit = process.exit.bind(process);
  process.exit = (code) => {
    // A Stop this hook holds is marked, so its own continuation stands down and a sibling's is judged (S1).
    if (code === 2 && ctx.payload.hook_event_name === 'Stop') ctx.markHeld(ctx.payload);
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: ctx.payload.hook_event_name || ctx.payload.tool_name || '',
          tool: ctx.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: ctx.payload.agent_id || null,
          tool_use_id: ctx.payload.tool_use_id || null,
          reason: (global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          // An ask says so there: a user's No on it reads like their own rejection of the AskUserQuestion, and `decision` tells the two apart (hookAskedCall).
          ...(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    // A main-session Stop hold that is a close also asks for the run's parked acts (parkedHoldText); written past the ledger row
    // and by the pipe's own writer, so the row's reason stays the hold's first line. The list hold wrote its own text already.
    if (code === 2 && ctx.payload.hook_event_name === 'Stop' && !global.PARKED_WRITTEN) {
      // the hold's own text already asks for the answer, at its own place: the list adds no second ask
      try { const owed = parkedHoldText(ctx, ctx.payload, ctx.payload.last_assistant_message); const extra = /answer again/.test(said) ? owed.replace(`${WHOLE_ANSWER} `, '') : owed; if (extra) { said += extra; w(`\n${extra}\n`); } } catch { /* the list waits for the next Stop */ }
    }
    if (code === 2 && /^(?:Stop|SubagentStop)$/.test(String(ctx.payload.hook_event_name))) {
      try { process.stdout.write((require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).stopHoldOut(said)); } catch { /* no prelude: the hold alone */ }
    }
    exit(code);
  };
})();

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2. Not a Stop
// hold: those stay exit 2 (Claude Code gives Stop and SubagentStop no ask).
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-stop-contract', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

loadEngine(ctx);
// The one close that names a next step WITHOUT stalling (NOTHING_PENDING_RE, guard-stop-contract-pending-constants.mts): the run says so. The guided plugin walks
// (init / configure / update / validate) end on a suggestion card - reload the session, re-run the
// capabilities capture - and close it with one verbatim line (pinned in shared-rules.json):
// 'Nothing is pending on this run - these are yours to run when you choose.'
// That sentence is the ambiguity the doneClose branch exists to
// catch, resolved in the text itself: nothing waits on the model, so nothing is asked. Narrow on
// purpose - the disclaimer must name the RUN or the model as the side with nothing pending; a
// bare 'nothing pending' already passed, and 'pending your review' still stalls.
// The walks print it CONDITIONALLY - only when their card owes the user nothing. A still-required
// user action (revoke the old token, fill in a credential, run a rotation) is pending by
// definition, and a close carrying one goes through the ask instead; measured: one close stated
// 'Still owed: revoke the old token in Sentry's dashboard' and this line in the same message,
// which is a stall wearing the finished-close sentence.

// A job the session is WAITING on, and the waiter it names. Both halves must hit for the
// done-close exemption: a run-state verb alone ('the migration is still running') can still be a
// stall, and a waiter alone is a promise about nothing. Verbs and waiters are listed as SYNONYM
// SETS on purpose - 'running' vs 'executing' decided a block once, which is the failure that
// retired the noun list this replaces.
ctx.BACKGROUND_RE = /\b((still |currently )?(running|executing|in progress|in flight|queued|processing)|(?:still|currently) (?:building|working)|backgrounded|in the background)\b/i;

ctx.forgeLib = null;
try { ctx.forgeLib = require(path.join(import.meta.dirname, 'forge.mts')) as typeof import('./forge.mts'); } catch { /* no classifier: the gh regexes read */ }
ctx.THIRD_PARTY_WAIT_RE = new RegExp(String.raw`\b(?:blocked on|waits? (?:on|for)|waiting (?:on|for)|depends on|owned by|is (?:the )?(?:backend|ops)'s)\s+` + THIRD_PARTY_RE.source.replace(/^\^/, ''), 'i');

// The fixed close labels (alfred-interaction.md keeps them English in any reply language), bold or list-marked.
const LABEL_HEAD = String.raw`^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+|\|[ \t]*)?(?:\*\*|__)?`;
const LABEL_TAIL = String.raw`(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*`;
ctx.RESULT_LABEL_RE = new RegExp(String.raw`${LABEL_HEAD}Result${LABEL_TAIL}\S`, 'im');
// `Not run:` / `Left for you:` with a value that is not `none` (mode-auto-run's close: `Left for you: ... | none`).
ctx.OWED_LABEL_RE = new RegExp(String.raw`${LABEL_HEAD}(?:Not run|Left for you)${LABEL_TAIL}(?![*_]*(?:none|nothing|n/?a|-)[*_.]*[ \t]*$)\S`, 'im');
// task-solve's `Progress:  <N> of <M> steps` (an `N/M` spelling too) - the one piece of run state that is all digits.
ctx.PROGRESS_RE = new RegExp(String.raw`${LABEL_HEAD}Progress${LABEL_TAIL}(\d+)\s*(?:of|/)\s*(\d+)`, 'im');
// TYPE IT INTO OTHER (the ask branch's check 8). A picked option returns only its LABEL (observed 3 of 3, audit 2026-10-10
// C26, 5e550071: 'Paste ids in Other (Recommended)' came back as the bare label three times, and the ids belonged to a
// customer nobody could reach). A typed value is asked in plain prose that ends the turn. Lint check 61 runs this same
// literal over every ask template's options (scripts/lint-skills/effects.mts hookOtherRe reads it from this line, so keep it one
// literal on one line): the stack's own templates taught 'say what changes in Other' and every flow paid one denied round
// trip per run (audit 2026-10-20 C01, 5e550094, 5e550011).
const OTHER_RE = /\b(?:in|into|via|through|using) (?:the )?['‘’]?Other\b(?! +[A-Z])|\btype (?:it|them|\w+) (?:in|into)\b[^.]{0,20}\bOther\b(?! +[A-Z])/;
// 'above' as a pointer at earlier text: after a noun phrase ('the five groups above', 'the drafts shown above') or 'as
// noted' - never a comparison ('above zero', 'above what the docs allow', 'above-average', 'above or below'), 'above 5' or
// 'above the line' (the review of 2026-11-03: every 'above' had read as a pointer, a shipped template's among them).
const POINTER_ABOVE_RE = /\b(?:(?:the|these|those|this|that|all|each|both|every)\s+(?:[\w.-]+\s+){1,4}?|as\s+(?:noted|stated|shown|listed|described|mentioned|discussed|written|printed|quoted|said)\s+)above\b(?!-|\s+(?:the|a|an|this|that|these|those|it|its|them|their|our|your|my|all|any|or|and|what|zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred|average|normal|expected|\d)\b)/i;
ctx.POINTER_ABOVE_RE = POINTER_ABOVE_RE;

// --- credential exposure ------------------------------------------------------------------
// SEVEN measured exposures across the audited corpus, and the two shapes need two different
// detectors, because in three of them the run NOTICED and in one it never did:
//   NOTICED  - the close names the exposure and prescribes rotation as a prose bullet. Every
//              such turn passed every branch of this hook; the user read it and quit without
//              acting (19m, 1h40m, and one 2m02s before /exit). A rotation verb beside a
//              credential noun is a pending DECISION, not a status line.
//   UNNOTICED- the session's FIRST tool call `cat`ed an account settings.json whole and printed
//              two live tokens; both closes were credential-free, so nothing in the assistant's
//              own text could ever have caught it. The values existed only in a tool_result.
// The token VALUE is never read into a variable, never logged and never printed - only its shape
// is matched, and the denial names the shape alone.
const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
ctx.SECRET_SHAPE = SECRET_SHAPE;
ctx.SCAN = null;

ctx.partOff = (hook, part) => envOf(process.env, LEGACY_PART[part] ?? '') === '0';
try { ctx.partOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).partOff || ctx.partOff; } catch { /* an install without the prelude reads the old keys */ }
ctx.ROTATE_ASK_ON = !ctx.partOff('guard-stop-contract', 'rotate');
// Presence alone, at every guard level: the project ask and the time-estimate asks are no act. A call nobody can answer (unattended or
// print mode, asked first as presenceOf asks it), a transcript that says nothing and an install without the prelude all read as away.
ctx.askerAway = () => true;
try
{
  const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
  ctx.askerAway = (input) => prelude.nobodyCanAnswer(input) || (prelude.userAway(input, Date.now(), true) && !prelude.heardLately(input));
} catch { /* as above */ }

// The list's own hold, the last of this hook's holds: holds the close once for the acts it leaves out, clears the list where it
// names them all.
function parkedHold(input: Payload, text: unknown) {
  const state = parkedState(ctx, input, text);
  if (!state.acts) return;
  const owed = parkedHoldText(ctx, input, text);
  if (!owed) return parkedClear(input);
  blockDetail(ctx, 'parked-acts', String(state.unnamed.length));
  global.PARKED_WRITTEN = true;
  process.stderr.write(`${owed}\n`);
  process.exit(2); // guard-ask: Stop hold
}

if (ctx.payload.hook_event_name === 'PreToolUse' && ctx.payload.tool_name === 'SubagentHandback') {
  // the hold first: a held hand-back seals nothing, so the report that goes out is the one sealed
  const left = leftoverHoldText(ctx);
  if (left) {
    process.stderr.write(left);
    process.exit(2); // guard-ask: Stop hold
  }
  sealScorecard(ctx, ctx.payload.tool_input && ctx.payload.tool_input.message);
  process.exit(0);
}
if (ctx.payload.hook_event_name === 'SubagentStop') {
  holdWaitingSeat(ctx);
  process.exit(2); // guard-ask: Stop hold
}

loadShellWrites(ctx);

if (ctx.payload.hook_event_name === 'Stop') {
  sweepAndScore(ctx);
  // the hold's exit stays outside the fail-open try: a runner whose exit throws (shell-guards-runner.mts runGuard) must not have it swallowed
  if (ctx.scoringHold) {
    process.stderr.write(scoringStopText(ctx));
    process.exit(2); // guard-ask: Stop hold
  }
  // The agent cap's one continuation: a dispatch the cap denied this prompt, and the count under the cap again - held
  // once per `.denied` file (deleted first), never while the scoring is owed its grade, before the stopHeld exit as the
  // backstop is. communication-reminder off stands it down (capGates' canContinue): that hook scopes `.denied` to its prompt.
  if (ctx.agentCap && !ctx.scoringOwes) {
    const again = ctx.agentCap.stopContinue(ctx.payload, process.env);
    if (again) {
      blockDetail(ctx, 'agent-cap-continue', (again.match(/\d+/) ?? [])[0]);
      process.stderr.write(`${again}\nIf you answered a question of the user's since then: ${ANSWER_AGAIN}\n`);
      process.exit(2); // guard-ask: Stop hold
    }
  }
  readClose(ctx);
  findExposure(ctx);
  // With nobody at the terminal (hook-prelude.mts unattended - print mode, never an SDK session) the ask
  // cannot be answered and only replaced the final answer (pilot 3, 2 of 12 finals): one ledger row per
  // exposure records it instead, keyed on the row that exposed it, and the close stands.
  if (ctx.exposure && (ctx.exposure.route === 'named' || ctx.unattended(ctx.payload))) {
    logExposure(ctx);
  } else if (ctx.exposure) {
    // Which of the two routes found the credential, in the ledger row - they are tuned separately.
    blockDetail(ctx, 'rotate-ask', (ctx.prose.match(ROTATE_RE) || [])[0] || 'secret shape in a tool result or a pasted message');
    process.stderr.write(
      ROTATE_ASK_HEAD + ' - either named for rotation in this\n' +
      'turn, matched by shape in a tool result, or pasted into the chat. A secret that was pasted or\n' +
      'printed cannot be unsent, so the only open question is whether it gets rotated. Per\n' +
      "alfred-security.md, end this turn with ONE AskUserQuestion: 'Rotate it now (Recommended)' and\n" +
      "'Acknowledge and defer'. Name the credential by its KEY and shape only - never repeat the\n" +
      'value or pass it to a tool. This ask comes once: only a new exposure asks again.\n' +
      `guard-stop-contract:rotate in ALFRED_CODE_HOOKS_OFF turns it off.\n${ANSWER_BEFORE_ASK}`,
    );
    process.exit(2); // guard-ask: Stop hold
  }
  // Under a live AUTO waiver a solve-task run asks nothing, so the ask branch's FLOW STOP FIELDS check never runs and a
  // waived close went out with none of Result / Progress / Leftovers, its headline contradicting its own leftovers (audit
  // 2026-10-10 C09, 5e550025). The fields are the MODEL's to write - no person is asked - so this one holds a done close
  // even with nobody at the terminal, once per Stop cycle (the chain marker). Not while work this session launched is
  // still out: a progress note over a running seat ('Chain A's fix delta is done ... Waiting on chain B') is no close,
  // and the fields belong to the close that comes after the notice (audit 2026-10-20 C02, 5e550086, 5e550096).
  if (!ctx.continuation && ctx.autoLive(ctx.payload) && (DONE_RE.test(ctx.closeDone) || /\b(?:built|verified|implemented|pushed|merged|shipped)\b/i.test(ctx.closeDone))
    && !fieldsStamped(closeRead(ctx.text)) && solveTaskCycle(ctx) && (solveStepSinceTyped(flowState(ctx)) || workSinceTyped(ctx, flowState(ctx).typedAt)) && liveBackgroundWork(ctx) !== true && !runStoppedNow(ctx, ctx.payload) && !(typedQuestion(newestTypedPrompt(ctx)) && readOnlyTurn(ctx))) {
    holdMissingFields(ctx);
    process.exit(2); // guard-ask: Stop hold
  }
  // AUTO-RUN (stack-modes spec section 2, 2026-10-27; auto-mode, the user's ruling of 2026-10-14): the session's AUTO stamp
  // (guard-fresh-session-start.js, a `session:` line naming this session) is the MODE, and the run marker
  // `<data root>/state/sessions/AUTO-RUN-<session>` is the RUN in it - open from a typed family command until the run's
  // close, which this hook reads to remove it (endRunOnClose), or a typed stop (endRunOnTypedStop). Until then a turn that ends between steps idles the run
  // until a person comes back, so a Stop under both is sent back to the run. Between runs the mode answers asks and holds
  // nothing. A torn or garbage marker still counts (spec, Error handling). The Stop chain bounds a cycle: once held, the
  // next Stop passes unless a tool call ran in between (hook-prelude.mts stopHeldThisCycle, workSince). A hand-written AUTO
  // stamp (task-solve's, no session line) is never held here: its flow closes itself. Claude Code's own 8-continuation cap
  // 'resets each time Claude calls a tool' (code.claude.com/docs/en/hooks, Stop decision control), so the holds are counted
  // per run marker, and the AUTO_CONTINUE_CAP-th Stop passes with one `auto-continue-cap` row (audit 2026-10-14 HK05, the
  // user's ruling: 50); a new marker counts from 0 again.
  const autoStamp = ctx.payload.agent_id ? null : ctx.stampOf(ctx.payload);
  const autoMarker = isRunStamp(autoStamp) ? ctx.runMarkerOf(ctx.payload) : null;
  let markerStat = null;
  try { markerStat = autoMarker ? fs.statSync(autoMarker) : null; } catch { markerStat = null; }
  // The parked list's hold runs last among the holds: a close met every check above first, and a hold that fired carried the list itself.
  parkedHold(ctx.payload, ctx.text);
  // A pick the run logged although the user asked to choose first is sent back once, before any close or run hold reads the turn.
  const sendBack = askFirst(ctx);
  if (sendBack) {
    blockDetail(ctx, 'ask-first', 'a logged pick after a request to be asked');
    ledgerRow(ctx,{ tool: '', mode: 'auto', kind: 'ask-first', reason: 'auto-run: the user asked to be asked before a choice - the logged pick is sent back once' });
    process.stderr.write(`${sendBack}\n${WHOLE_ANSWER}\n`);
    process.exit(2); // guard-ask: Stop hold
  }
  if (markerStat && endRunOnClose(ctx, ctx.payload, ctx.text)) process.exit(0);
  if (markerStat && endRunOnTypedStop(ctx, ctx.payload, autoMarker, markerStat.mtimeMs)) process.exit(0);
  // a turn the user stopped is not sent back to the run
  if (markerStat && interruptedLast(ctx)) {
    ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-interrupted', reason: 'auto-run: the user stopped the turn - not held' });
    process.exit(0);
  }
  // The run's own hold says 'never put as an ask', so it stands aside where the user asked to be asked and the reply asks: the
  // marker stays, and the Stop goes on to the attended holds below. An answer to a question typed mid-run is held like any
  // close (branch review G2): the run is still open, and no list of phrasings tells an answer that goes on from one that ends.
  // Under the typed `present` the question is the user's too, so the attended holds send it to the question tool; an answer to a
  // question they typed is no such ask.
  const asks = proseAsk(ctx, ctx.tail) || ctx.endsOnQuestion;
  const holdsRun = !!markerStat && !(asks && (askedFor(ctx) || (userPresent(ctx) && !answeredTyped(ctx))));
  if (holdsRun) {
    holdOpenRun(ctx, autoStamp, markerStat, autoMarker);
    process.exit(2); // guard-ask: Stop hold
  }
  // read for every close now, an away one included: a failed read is no live stamp
  const awayAuto = (() => { try { return autoHolds(ctx); } catch { return false; } })();
  ctx.ownActWait = awayAuto && readOnlyTurn(ctx);
  if (passUnattended(ctx, awayAuto)) {
    if (ctx.doneClose && !proseAsk(ctx, ctx.tail)) holdDoneClose(ctx, true);
    else holdProseAsk(ctx, true);
    process.exit(2); // guard-ask: Stop hold
  }
  if ((ctx.pointsAbove || resumePickedThisTurn(ctx)) && !fencedPasteShown(ctx.text)) {
    holdResumeBlock(ctx);
    process.exit(2); // guard-ask: Stop hold
  }
  if (!proseAsk(ctx, ctx.tail) && !ctx.doneClose && !ctx.endsOnQuestion) {
    offerFreshSession(ctx);
    process.exit(2); // guard-ask: Stop hold
  }
  // Both remaining branches DEMAND an AskUserQuestion. If one was just answered - or declined with
  // 'clarify', which the harness answers by instructing prose - the decision is already settled and
  // demanding it again is the measured failure documented at askJustAnswered().
  // ...unless the close hands the user a NEW action to run and report back on ('Run the pull, then tell me when it's
  // done'): the answer settled the ask before it, not this one (audit 2026-10-11 SD10, session 5e550057 - the block
  // this exemption skipped was answered in one click).
  // The user met an open ask with a question (userQuestion, 2026-11-10): an offer is held with its own words - no new ask
  // this turn - and a clarifying close after a read-only answer passes. It sits before askJustAnswered, whose 3-call
  // window would let every close through, the offer included.
  // Both read-only: a turn that edited, ran a write or launched work keeps today's hold (the spec; final review Important 1).
  const openQuestion = userQuestion(ctx);
  // A question the user typed with no ask open is the same case (triage 6a): a read-only turn answered it.
  const answeredReadOnly = openQuestion ? readOnlyTurn(ctx, openQuestion.fromRow) : !ctx.partOff('guard-stop-contract', 'question') && typedQuestion(newestTypedPrompt(ctx)) && readOnlyTurn(ctx);
  if (answeredReadOnly && proseAsk(ctx, ctx.tail)) {
    holdQuestionOffer(ctx, openQuestion);
    process.exit(2); // guard-ask: Stop hold
  }
  passAnsweredClose(ctx, answeredReadOnly, openQuestion);
  if (ctx.doneClose && !proseAsk(ctx, ctx.tail)) {
    holdDoneClose(ctx, autoHolds(ctx));
    process.exit(2); // guard-ask: Stop hold
  }
  holdProseAsk(ctx, autoHolds(ctx));
  process.exit(2); // guard-ask: Stop hold
}

// A mode command held during the turn is applied before the ask is judged; its line rides with the ask's notes.
let held: string[] = [];
if (ctx.payload.tool_name === 'AskUserQuestion') {
  try { held = (require('./mode-queue.mts') as typeof import('./mode-queue.mts')).applyQueued(ctx.payload as unknown as Record<string, unknown>); } catch { held = []; }
}
readAutoRun(ctx);
// A2b runs first: the deny comes before any auto-answer. A throw while judging fails open; the denial's own exit stays outside the try.
if (ctx.payload.tool_name === 'AskUserQuestion') {
  findUserStep(ctx);
  if (ctx.userStepHit) {
    global.BLOCK_DETAIL = { branch: 'user-step' };
    blockCall(ctx.payload, 'route', ctx.userStepHit.reason, USER_STEP_REASON);
  }
}
answerAutoRunAsk(ctx);
function reAskDeny() {
  if (ctx.payload.agent_id || ctx.partOff('guard-stop-contract', 'question') || ctx.unattended(ctx.payload) || ctx.autoLive(ctx.payload)) return;
  const qs = (ctx.payload.tool_input && Array.isArray(ctx.payload.tool_input.questions)) ? ctx.payload.tool_input.questions : [];
  const fold = (t: unknown) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const first = fold(qs[0] && qs[0].question);
  if (!first) return;
  const open = userQuestion(ctx);
  if (!open || fold(open.askText) !== first) return;
  const tag = crypto.createHash('sha1').update(`${open.askText}\n${open.text}`).digest('hex').slice(0, 12);
  const marker = path.join(os.tmpdir(), `alfred-reask-${sessionName(ctx.payload).slice(-80)}-${tag}`);
  try { fs.closeSync(fs.openSync(marker, 'wx')); } catch { return; }   // spent (or unwritable): the ask goes out
  const why = `Blocked: the user asked a question - answer it in prose and end the turn. They met this ask with '${open.text.slice(0, 160)}', `
    + 'so it is not answered yet: answer that question, put no ask in this turn, and end it. The ask comes back when their next '
    + 'message picks, approves or says go on - or re-send it unchanged if the answer itself needs their pick now.';
  breadcrumb(ctx, `block reask: ${open.kind}`);
  // The ask (guards ask, D1): the prelude asks where a person can answer and denies otherwise. The row below is this site's
  // own and carries the verdict's fields, so the verdict is dropped after it: the exit wrapper must not write a second row.
  let wrote = false;
  let fields = {};
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); p.askOrBlock(ctx.payload, why, { guard: 'guard-stop-contract', cls: 'route', route: 'answer the user\'s question in prose and end the turn' }); wrote = true; fields = p.verdictFields(); } catch { /* no prelude: today's deny */ }
  ledgerRow(ctx, { agent: null, tool_use_id: ctx.payload.tool_use_id || null, reason: redactShapes(ctx, why.split('\n')[0]).slice(0, 200), detail: { branch: 'reask', kind: open.kind }, ...fields });
  delete hookGlobals.BLOCK_VERDICT;
  if (!wrote) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })); // guard-ask fallback: no prelude
  ctx.reaskDenied = true;
  process.exit(0);
}
if (ctx.payload.tool_name === 'AskUserQuestion') { try { reAskDeny(); } catch (e) { if (ctx.reaskDenied) throw e; } }
if (ctx.payload.tool_name === 'AskUserQuestion') {
  const notes = [...held];
  ctx.askFixed = null;
  // the user's answer to a waited ask is theirs: the model must not log it as an `auto:` pick (second-pass audit C4, N03)
  if (ctx.autoAskWaits) notes.push('This ask waits for the user. Their answer is their own: never report it as an auto-run pick.');
  // Set right before the denial's exit inside the try below. A real process never returns from process.exit, but a
  // runner whose exit throws (shell-guards-runner.mts runGuard, the suites' in-process runner, scripts/hook-inprocess.mts)
  // would have the fail-open catch swallow it and run the hook on - so the catch lets that throw through.
  ctx.denied = false;
  try {
    readAskText(ctx);
    // 8. TYPE IT INTO OTHER (OTHER_RE, above).
    // The question and header too (usage audit 2026-11-03 U11: 'write your own in Other' sat in the question).
    const otherQ = ctx.questions.find((q) => q && (OTHER_RE.test(`${q.question || ''}\n${q.header || ''}`)
      || (Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && OTHER_RE.test(`${o.label || ''}\n${o.description || ''}`)))));
    checkAsk(ctx, otherQ);
    if (ctx.voice.length || ctx.numbers || ctx.typeIntoOther || ctx.unmarked || ctx.misMarked || ctx.newCycle || ctx.blind || ctx.noReview || ctx.compactFresh || ctx.pointsAbove2 || ctx.dropHandoff) {
      fixAsk(ctx);
      // A MECHANICAL-ONLY ask is fixed IN PLACE (the 2026-10-17 usage audit: an ask refused only for its missing
      // fresh-session numbers cost a red block and a re-sent ask, and the hook already held the corrected one). The
      // questions go out as `fixed` through `updatedInput` with no permissionDecision, so the dialog is the user's as
      // ever (the guard-unapproved-dispatch.js Explore-brief route; code.claude.com/docs/en/hooks: updatedInput 'replaces
      // the entire input object'), and one `mode: rewrite` row counts it apart from the block rate. A question the drop
      // would leave with one option, or any reason with no mechanical fix, still denies once below.
      if (ctx.fixesInPlace) {
        noteFixedAsk(ctx, notes);
      } else if (ctx.blindAgain && ctx.blind) {
        // D5.6: the re-send over a diff the chat still has not shown - the blind reason alone, its in-flight note kept
        denyAsk(ctx);
        blockCall(ctx.payload, 'route', `Blocked: this AskUserQuestion carries ${ctx.reasons.join('; ')}, and this is its re-send.${ctx.autoAskWaits ? ' This ask waits for the user. Their answer is their own: never report it as an auto-run pick.' : ''}`
          + ` The user answers on what the chat SHOWS: put ${ctx.blind.noun ? `the ${ctx.blind.noun}` : 'what the ask names'} in your reply text first (the stages, the draft as it will be posted, the edit made), then re-send this same ask unchanged. If your reply already shows it (this hook reads a transcript that can lag the message in flight) or it sits in a file the user has open, re-send the ask unchanged now - a third send goes out.\n`,
          'show what the ask names in your reply text, then re-send the AskUserQuestion');
      } else if (ctx.first && (ctx.mechanical || ctx.typeIntoOther || ctx.unmarked || ctx.misMarked || ctx.newCycle || ctx.blind || ctx.noReview)) {
        denyAsk(ctx);
        blockCall(ctx.payload, 'route', `Blocked: this AskUserQuestion carries ${ctx.reasons.join('; ')}.${ctx.autoAskWaits ? ' This ask waits for the user. Their answer is their own: never report it as an auto-run pick.' : ''}`
          + (ctx.voice.length ? ` The house voice (alfred-interaction.md) covers an ask's question, header, labels and descriptions, and the user reads them as written.` : '')
          + (ctx.typeIntoOther ? ` A picked option returns only its LABEL - a value the user must type goes in plain prose that ends the turn, and the ask carries what they can PICK (${ctx.pickLabels}).` : '')
          + (ctx.unmarked ? ` Mark the recommended option '(Recommended)' and list it first. A question that must wait for the user - a hard stop, a rule every later session follows, privacy or another person's data or access, money, deleting data on the user's machine that the user did not name and this run did not make, an act that cannot be undone - still marks its safe option, and opens 'waits for you: <why>'; auto-run never answers it.` : '')
          + (ctx.misMarked ? ` Put the mark on the option the question recommends, or reword the question so both say the same pick.` : '')
          + (ctx.noReview ? `${ctx.noReview.from === 'text' ? '' : ' State the cycle\'s `Size:` on the close - a trivial run has no stop, so a run that stops here is small at least.'} The small row runs \`task-verify-code\` inline before its close (task-solve SKILL.md): run it, then put \`review: <reviewer> - <its verdict>\` on the \`Result:\` line - or, if the size grew past small, restate \`Size:\`.` : '')
          + (ctx.blind ? ` The user answers on what the chat SHOWS: put ${ctx.blind.noun ? `the ${ctx.blind.noun}` : 'what the ask names'} in your reply text first (the stages, the draft as it will be posted, the edit made), then re-send this same ask unchanged - a reworded ask is judged again. If your reply already shows it (this hook reads a transcript that can lag the message in flight) or it sits in a file the user has open, re-send the ask unchanged now.` : '')
          + (ctx.newCycle ? ` A finished cycle closed in this chat, so add a fresh-session option to this first ask of a new cycle - ${ctx.fresh.payText(ctx.newCycle.ctx, ctx.fresh.freshVerdict(ctx.newCycle.ctx))} Also state the new cycle's \`Size:\` line in the question - or, if this ask still belongs to the finished cycle, re-send it unchanged.` : '')
          + (ctx.compactFresh ? ` Here the session compacts past its window's trigger and the work goes on, so no ask offers a new session.${ctx.tooFew ? ' A question left with one option is no question: take that option and drop the question.' : ''}` : '')
          + (ctx.dropHandoff ? ` ${ctx.notPay}${ctx.leftAlone ? ` A question left with one option is no question: take that option${ctx.leftAlone.options?.[0] ? ` - '${String(ctx.leftAlone.options[0]?.label || '')}' -` : ''} and drop the question.` : ''}` : '')
          + (ctx.mechanical && ctx.resend.length ? ` Re-send the ask with these questions - only ${[ctx.voice.length ? 'the dashes and quotes' : '', ctx.numbers ? 'the fresh option\'s numbers' : '', ctx.compactFresh ? 'the fresh-session option dropped' : '', ctx.pointsAbove2 ? 'the resume-block pointer' : '', ctx.dropHandoff ? 'the fresh-session hand-off dropped' : ''].filter(Boolean).join(' and ')} changed:\n${JSON.stringify(ctx.resend, null, 1)}\n` : '\n'),
          'fix what the block names, then re-send the AskUserQuestion');
      }
      else if (ctx.voice.length) notes.push(`The ask just sent carried ${ctx.voice.join(' and ')} after its first denial. Keep the house voice `
        + `(alfred-interaction.md) in every later ask: single dashes, single quotes.`);
    }

    noteAsk(ctx, notes);
  } catch (err) { if (ctx.denied) throw err; /* fail-open: an injection is never worth breaking an ask over */ }

  writeAskNotes(ctx, notes);
}

}

// the run the entry's process starts after this module is evaluated; shell-guards-runner.mts runGuard awaits it for an in-process run
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
