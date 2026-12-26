// guard-stop-contract-stop-1.mts - runs of consecutive statements of `main`, lifted to functions; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AssistantRow, Block, Fresh, Prelude } from './guard-stop-contract-types.mts';
import { AUTO_LINE_NOTE, unrecordedAutoLines } from './guard-stop-contract-io.mts';
import { CLOCK_HOURS, DECISION_OFFER_RE, DELIVERABLE_HANDOFF_RE, DIFF_HOLD_RE, DONE_RE, GATED_STEP_RE, PENDING_RE, QUOTED_OUTPUT_RE, STATUS_QUESTION_RE, USER_ONLY_RE, WAITER_RE, blankLines, closeProse, doneClaim, doneProse, handsBack, handsBackAhead, nothingPending, onlyHandoffPending, openingQuestion, pendingProse, strategySkippedOverFiles, typedQuestion } from './guard-stop-contract-runs.mts';
import { DEFERRED_BY_YOU_LINE_RE, DEFERRED_BY_YOU_RE, NEUTRAL_LATIN_SHARE, RESUME_HANDOFF_RE, WAIT_CLAIM_RE, fencedPasteShown, latinShare, noTestRule, rationalization, subagentOwnTools, testsDeclared } from './guard-stop-contract-closes.mts';
import { AUTO_CONTINUE_CAP, ROTATE_RE, credentialTodo } from './guard-stop-contract-credentials.mts';
import { LEFT_ADVICE, WHOLE_ANSWER, missingFields } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { lastAssistantMessage, deferAnsweredThisTurn, secretExposure, askedExposure, rotateAskAnswered, credentialScan, parkedOnHeldPass, endRunOnClose, countAutoContinue, blockDetail, breadcrumb, sealScorecard, closeRead, withoutLeftForYou } from './guard-stop-contract-steps-3.mts';
import { autoHolds, settleAskFixed, flowStateFile, newestTypedPrompt } from './guard-stop-contract-steps-5.mts';
import { runStartMs, autoAnswerRowsSince, ledgerRow, userCommandHandoff, registeredWork, seatLive, liveBackgroundWork, ownWorkRunning, answersOthersOpen, shellRunLive } from './guard-stop-contract-steps-1.mts';
import { answersInfoRequest, scoringOwed, askJustAnswered, freshPickedThisTurn, turnUnread, progressOf, readOnlyTurn } from './guard-stop-contract-steps-2.mts';
import { turnWork, execLineMissed } from './guard-stop-contract-steps-4.mts';
import { flowState } from './guard-stop-contract-steps-6.mts';
const require = createRequire(import.meta.url);

export function entryRun1(ctx: StopContractContext): void {
ctx.unattended = () => false;
ctx.printMode = () => false;     // hook-prelude.mts printMode - a `claude -p` run: nobody can answer an ask
ctx.autoLive = () => false;   // hook-prelude.mts autoStampLive - a live AUTO waiver of this session
ctx.stampOf = () => null;     // hook-prelude.mts approvalStamp - the stamp's state, an auto-run's named session included
// hook-prelude.mts runMarkerFile - this session's auto-run marker, open while a run goes; null without the prelude (no hold)
ctx.runMarkerOf = () => null;
// hook-prelude.mts pluginWalkNow - the plugin walk (init, update, configure, validate, install, setup) this call runs inside, else ''
ctx.pluginWalk = () => '';
// hook-prelude.mts modeFlags - a typed line's mode flags and request; without the prelude no line arms the solve-flow mark
ctx.modeFlagsOf = () => ({ request: '' });
// hook-prelude.mts flowEndStep - the one flow-end rule (card items 5, 7, 12); without the prelude a run ends only at its stamp
ctx.flowEndStep = () => '';
// The Stop chain (hook-prelude.mts stopHeldThisCycle): without the prelude, any continuation stands down - the old reading.
ctx.stopHeld = (input) => !!(input && input.stop_hook_active);
ctx.markHeld = () => {};
ctx.doneExempted = () => false; // stopRun2's exemption list, read again by stopRun7
ctx.awayStep = '';
// Where the auto-continue count lives (audit 2026-10-14 HK05): beside this hook's chain marker, never in it - the marker
// is cleared at every new cycle and every workSince reopen, which is exactly what an auto-mode run does between holds.
ctx.autoCountFile = (input) => path.join(ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(),
  `alfred-stop-held-guard-stop-contract-Stop-${String(input.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}-main.auto`);
ctx.houseDash = /[\u2014\u2013\u2015]/; // hook-prelude.mts HOUSE_DASH, the one dash class
ctx.withoutShortLived = (text) => text; // hook-prelude.mts withoutShortLived - a short-lived link's own token blanked
// hook-prelude.mts unreadable - text the English lists cannot judge (30% or more of its letters outside ASCII)
ctx.unreadable = (text) => { const l = String(text || '').match(/\p{L}/gu) || []; return l.length > 0 && l.filter((c) => c > '\u007f').length / l.length >= 0.3; };
}

export function entryRun2(ctx: StopContractContext): void {
try {
  ctx.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!ctx.payload || typeof ctx.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts) is judged in guard-stop-contract-command.mts, after this; the flag starts false.
ctx.cursorOff = false;
}

export function entryRun3(ctx: StopContractContext): void {
// The fresh-session arithmetic lives in fresh-session.mts beside this hook, shared with
// guard-fresh-session-start.js. An update from an older install can run this hook before that file
// lands: the stand-in keeps every fresh-session offer OFF and the rest of this hook running.
try { ctx.fresh = require(path.join(import.meta.dirname, 'fresh-session.mts')) as Fresh; } catch {
  // the stand-in names only what this hook reads of the engine, so it is cast to the engine's type
  ctx.fresh = {
    use() {}, freshAt: (k: unknown, d: unknown) => d, FRESH_AT_200K: 0, FRESH_AT_300K: 0, FRESH_AT_1M: 0, FRESH_OFF: true, COMPACT_INSTEAD: false,
    sessionModelId: () => null, tableWindow: () => null, recordSessionModel: () => false, knownWindow: () => null,
    ctxThreshold: () => null, coldFloor: () => null, worthResuming: () => false,
    freshVerdict: () => ({ pays: false }), verdictProbe: () => null, payText: () => '', notPayText: () => '',
  } as unknown as Fresh;
}
ctx.fresh.use(ctx.payload);
ctx.ctxThreshold = ctx.fresh.ctxThreshold;
ctx.coldFloor = ctx.fresh.coldFloor;
// why this session compacts instead of offering a fresh one (hook-prelude.mts compactCause): the project's variable, auto-run or its own switch
ctx.COMPACT_WHY = (() => { try { const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); return pre.COMPACT_SAID[pre.compactCause(ctx.payload)] || ''; } catch { return ctx.fresh.COMPACT_INSTEAD ? 'ALFRED_CODE_AUTO_COMPACT=1' : ''; } })();
ctx.COMPACT_INSTEAD = Boolean(ctx.COMPACT_WHY);
ctx.FRESH_OFF = ctx.fresh.FRESH_OFF || ctx.COMPACT_INSTEAD;
ctx.FRESH_AFTER_HOURS = (() => {
  const n = typeof ctx.fresh.afterHoursOf === 'function' ? ctx.fresh.afterHoursOf()
    : (() => { const v = parseFloat(ctx.envOf(process.env, 'FRESH_SESSION_AFTER_HOURS') ?? ''); return Number.isNaN(v) || v < 0 ? null : v; })();
  return n === null ? CLOCK_HOURS : n;
})();

// How far the context must grow before the fresh-session offer is made again (stopRun9, guard-stop-contract-stop-2.mts) - the engine's, shared with the
// tick hold (usage audit 2026-11-03 U13).
ctx.REOFFER_GROWTH = typeof ctx.fresh.REOFFER_GROWTH === 'number' ? ctx.fresh.REOFFER_GROWTH : 1.5;
// The close's text before the hand-off's lead paragraph, fences blanked: the done-close exemption reads its pending items there.
ctx.userStepRest = '';
// Set once per Stop from the close's raw text (its fences included): `tail` has the fences blanked, so it cannot show them.
ctx.userStepClose = false;
}

export function subRun1(ctx: StopContractContext): void {
  // a run with no hand-back tool reports through its last message; sealed before any exit, a continuation's included
  sealScorecard(ctx, ctx.payload.last_assistant_message);
  if (ctx.payload.stop_hook_active) process.exit(0); // a continuation this hook caused - the once-marker's twin, never a loop
  const text = (typeof ctx.payload.last_assistant_message === 'string' ? ctx.payload.last_assistant_message : '').replace(/```[\s\S]*?```/g, ' ');
  const tools = subagentOwnTools(ctx.payload.agent_transcript_path);
  if (!tools) process.exit(0);
  const wakeup = tools.some((b) => b.name === 'ScheduleWakeup');
  const claim = WAIT_CLAIM_RE.exec(text.slice(-800));
  if (!wakeup && !claim) process.exit(0);
  const reportsBack = tools.some((b) => (b.input && b.input.run_in_background === true) || /^(Agent|Task|Monitor)$/.test(b.name));
  if (reportsBack) process.exit(0);
  const key = String(ctx.payload.agent_id || ctx.payload.agent_transcript_path).replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  const held = `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-subagent-${key}.held`;
  if (fs.existsSync(held)) process.exit(0); // held once already - never a loop
  try { fs.writeFileSync(held, new Date().toISOString()); } catch { /* the hold still fires; only the once-marker is lost */ }
  blockDetail(ctx, 'subagent-wait', claim ? claim[0] : 'ScheduleWakeup');
  process.stderr.write(
    'You are a subagent, and you started no background work of your own - nothing will notify or re-invoke you, '
    + 'so ending this turn ends your task undone. The wait, wakeup, loop or other agents in the history above '
    + 'belong to the session that dispatched you, not to you. Do the task in your directive now. '
    + "If you truly cannot, reply with 'BLOCKED: <reason>' and stop.\n");
}

export function entryRun4(ctx: StopContractContext): void {
// --- what ran: the done gate's own, wider question --------------------------------------------------
// Not a run: a read, a navigation, a write verb, git, a shell keyword or builtin, and the PowerShell
// cmdlets of the same families (Invoke-Pester and the like stay runs).
ctx.NOT_A_RUN_RE = new RegExp('^(?:' + [
  'cat', 'bat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'find', 'fd', 'ls', 'll', 'dir', 'tree', 'wc', 'file',
  'stat', 'du', 'df', 'echo', 'printf', 'pwd', 'which', 'where', 'whereis', 'type', 'cd', 'pushd', 'popd', 'true', 'false', ':', 'sleep', 'wait',
  'date', 'whoami', 'hostname', 'uname', 'id', 'export', 'set', 'unset', 'alias', 'source', '\\.', 'diff', 'cmp', 'comm', 'sort', 'uniq', 'cut',
  'tr', 'paste', 'column', 'nl', 'od', 'xxd', 'hexdump', 'strings', 'jq', 'yq', 'sed', 'awk', 'gawk', 'tee', 'cp', 'mv', 'rm', 'rmdir', 'mkdir',
  'touch', 'truncate', 'chmod', 'chown', 'ln', 'install', 'rsync', 'git', 'gh', 'open', 'xdg-open', 'start', 'code', 'clear', 'basename',
  'dirname', 'realpath', 'readlink', 'mktemp', 'history', 'kill', 'pkill', 'killall', 'ps', 'pgrep', 'lsof', 'xargs', 'base64', 'shasum',
  'sha256sum', 'md5', 'md5sum', 'cksum', 'zip', 'unzip', 'tar', 'gzip', 'gunzip', 'exit', 'return', 'read', 'for', 'while', 'until', 'do',
  'done', 'if', 'then', 'else', 'elif', 'fi', 'case', 'esac', 'in', 'function', 'test', '\\[\\[?',
  '(?:get|set|add|out|write|select|where|foreach|measure|test|new|remove|copy|move|rename|resolve|split|join|format|sort|group|compare|convertto|convertfrom|clear|push|pop)-[a-z]+',
].join('|') + ')$', 'i');
ctx.shellWrites = null;
try { ctx.shellWrites = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); } catch { /* a copy that runs before it lands counts no shell edit */ }
}

export function stopRun1(ctx: StopContractContext): void {
  // State hygiene, once a Stop (hook-prelude.mts sweepStale, audit 2026-10-08 S9): this hook's markers and the Stop-chain
  // markers past 7 days go, and its log keeps its newest 256KB past 1MB.
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const logDir = ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    if (typeof pre.sweepStale === 'function') { pre.sweepStale(logDir, 'guard-stop-'); pre.sweepStale(logDir, 'alfred-stop-held-'); pre.capLog(path.join(logDir, 'guard-stop-contract.log')); }
  } catch { /* no prelude: nothing swept */ }
  // ALFRED_CODE_MAXIMUM_RUN_AGENTS (agent-cap.mts, required inside a try - a copy without it runs unchanged): the main
  // session's Stop reconciles the agent registry against the payload's background_tasks. It never decides.
  ctx.agentCap = null;
  try { ctx.agentCap = require('./agent-cap.mts') as typeof import('./agent-cap.mts'); } catch { /* no module: no cap */ }
  if (ctx.agentCap) ctx.agentCap.stopReconcile(ctx.payload, process.env);
  try { settleAskFixed(ctx); } catch { /* the ask-fixed rows wait for the next run; never decides */ }
  // The scoring backstop (scoringOwed, guard-stop-contract-steps-2.mts): a close that owes a Scored: line and lacks it is held ONCE per typed prompt
  // - the SCORING-HELD marker names the cycle - so a grader's notification turn is never held again. It runs before the
  // stopHeld exit (R17): a rewrite after this hook's own hold for another reason is still judged. A grader seat still
  // running is the loop's own wait; a seat's own Stop never owes it. Fail-open: a throw reads as not owed.
  ctx.scoringOwes = false;
  ctx.scoringHold = '';
  if (!ctx.payload.agent_id && ctx.payload.transcript_path) {
    try {
      const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
      const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
      const state = typeof pre.scoringState === 'function' ? pre.scoringState(root, ctx.payload.session_id) : null;
      // a test run or a build still out wakes the session again: the grade is owed at that later Stop. Another seat is no grader.
      if (state && state.usable && !seatLive(ctx, /(?:^|:)output-scoring$/) && !shellRunLive(ctx)) {
        const { owed, cycle, unbacked } = scoringOwed(ctx, state, pre, root);
        ctx.scoringOwes = Boolean(owed);
        const marker = owed ? pre.scoringHeldFile(root, ctx.payload.session_id) : null;
        let held = '';
        try { if (marker) held = fs.readFileSync(marker, 'utf8').trim(); } catch { /* no marker: this session never held */ }
        if (marker && held !== cycle) {
          fs.mkdirSync(path.dirname(marker), { recursive: true });
          fs.writeFileSync(marker, `${cycle}\n`);
          if (unbacked) ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'scoring-receipt-unbacked', reason: 'probe: a Scored: line with no rounds.log release or final behind it - held' });
          blockDetail(ctx, 'scoring', owed);
          ctx.scoringHold = `Stop: this request owes a grade - ${owed} - and the close carries no Scored: line the loop wrote. `
            + `${unbacked ? 'The Scored: line here has no rounds.log release behind it; only the line scorecard.js next prints after the loop counts. ' : ''}`
            + 'Run the mode-output-scoring loop on that output now and close with the Scored: line `next` prints; '
            + 'where no seat can grade, its Fallback (a SELF grade) applies. Held once for this request.\n';
        }
      }
    } catch { /* fail-open: the backstop never breaks a Stop */ }
  }
}

export function stopRun2(ctx: StopContractContext): void {
  // Only a continuation THIS hook caused stands down; one a sibling Stop hook caused is judged once more, and this
  // hook still blocks at most once per cycle (hook-prelude.mts, the Stop chain - audit 2026-10-08 S1).
  // A close written right after this hook's own hold is a Stop the chain passes unread (the temp-project drive of
  // 2026-11-27), so a run close there ends the run first. Any other close goes on to every later hold - the rotation ask,
  // the auto-fields hold - and ends the run in the command file's AUTO-RUN section (review 2026-11-27, finding 2).
  if (ctx.stopHeld(ctx.payload)) {
    endRunOnClose(ctx, ctx.payload, ctx.payload.last_assistant_message);
    parkedOnHeldPass(ctx, ctx.payload, ctx.payload.last_assistant_message);
    process.exit(0);
  }
  // The probes below count per TURN, and a continuation is the same turn - they read only the turn's own Stop.
  ctx.continuation = !!ctx.payload.stop_hook_active;
  // The harness sends the turn's final text as `last_assistant_message` (Stop / SubagentStop) and
  // documents the transcript as written ASYNCHRONOUSLY - it can lag the in-memory turn, which is
  // how a live decision stop reads as the previous turn's clean close. The field wins; the
  // transcript tail is the fallback for a build that does not send it.
  ctx.text = typeof ctx.payload.last_assistant_message === 'string' ? ctx.payload.last_assistant_message : '';
  if (!ctx.text.trim()) {
    let last = lastAssistantMessage(ctx);
    // A close the transcript has not flushed yet reads as the turn's previous row - a tool call - and passed unjudged:
    // 'Say the word when you want it pushed.' was written 97ms before the Stop summary, its replay blocks, and no row
    // recorded the pass (audit 2026-10-10 C15, 5e550042). So a tool-ended or missing read waits once, 300ms, and reads
    // again; a close found only on the retry writes one `no-tail` probe row, so a late flush is counted.
    const toolEnded = (l: AssistantRow | null) => !l || l.message.content.some((b: Block) => b && b.type === 'tool_use');
    if (toolEnded(last)) {
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); } catch { /* no wait: judged on the first read */ }
      const again = lastAssistantMessage(ctx);
      if (!toolEnded(again)) {
        last = again;
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'no-tail', reason: 'probe: the close was not on disk at the first read - judged on the 300ms retry' });
      }
    }
    if (!last) { breadcrumb(ctx, 'Stop: no assistant message readable - passing'); process.exit(0); }
    const blocks = last.message.content;
    const hasToolUse = blocks.some((b: Block) => b && b.type === 'tool_use');
    if (hasToolUse) {
      // The turn ended on a tool call, not prose - nothing to judge. LOGGED, never denied: how often a
      // Stop lands here is the number that says whether this early exit hides closes it should read.
      ledgerRow(ctx, { tool: '', mode: 'skip-tool-end', kind: 'tool-ended-turn', reason: 'skip: the turn ended on a tool call - logged, not judged' });
      process.exit(0);
    }
    ctx.text = blocks.filter((b: Block) => b && b.type === 'text').map((b: Block) => b.text || '').join('\n');
    if (!ctx.text.trim()) { breadcrumb(ctx, 'Stop: merged message carries no text - passing'); process.exit(0); }
  }
  // Fenced spans are PAYLOAD, not prose: the fresh-session contract asks the turn to end with a
  // paste-ready resume block, and judging inside that fence made this hook block its own mandated
  // deliverable (measured: DONE_RE matched `green` and PENDING_RE matched `NOT pushed`, both inside
  // the fence; replay exit 2 at both window tiers). communication-reminder's proseOf() strips
  // fences the same way - this is the same rule for the contract check.
  ctx.prose = ctx.text.replace(/(?<!`)(```+)(?!`)[\s\S]*?\1/g, ' ');
  // Under auto-run the acts listed under 'Left for you' are the user's: no question, hand-back or pending step is read there.
  const judged = (() => { try { return autoHolds(ctx) ? withoutLeftForYou(ctx.prose) : ctx.prose; } catch { return ctx.prose; } })();
  ctx.tail = judged.slice(-1500); // the offer lives at the end of the turn
  ctx.userStepRest = '';
  ctx.userStepClose = userCommandHandoff(ctx, ctx.text);
  // C16: one note when the close's `auto:` lines outnumber the auto-answer rows since the run marker's start (the session's start
  // with no marker). Context on exit 0 (Stop's `hookSpecificOutput.additionalContext`, code.claude.com/docs/en/hooks) - never a
  // `decision: block` of its own; a Stop held for another reason (exit 2) carries it after the block reason. The note continues the turn once, like a hold, but is not shown as an error; its own continuation
  // (`stop_hook_active`) and a seat's Stop (a seat's reply goes to its dispatcher) get none. It is written in the exit handler,
  // since this Stop path has many exits and no other stdout write.
  if (!ctx.payload.agent_id && !ctx.payload.stop_hook_active) {
    try {
      if (unrecordedAutoLines(ctx.text, autoAnswerRowsSince(ctx, runStartMs(ctx)))) {
        process.on('exit', (code) => {
          // exit 0: context the turn goes on with; exit 2: the Stop is held for another reason, so the note joins the block reason on stderr
          try {
            if (code === 0) fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: AUTO_LINE_NOTE } }));
            else if (code === 2) fs.writeSync(2, `\n${AUTO_LINE_NOTE}\n`);
          } catch { /* a lost note costs nothing */ }
        });
      }
    } catch { /* fail-open: the close goes out unnoted */ }
  }
  // The DONE half is read over the whole close, bounded at 16KB (re-verify 3 R3-m11: a done claim 1,600 characters up
  // hid a 'push when you say so' stall); the pending half, the question and the exemptions stay on the tail.
  const closeWhole = closeProse(judged.slice(-16 * 1024));
  // ... and the done/pending halves read it with code spans, paths and negations removed (see
  // closeProse): each of those cost a measured false block on a close that asked nothing.
  // A line opening `Deferred by you:` names what the user deferred through an ask answered THIS turn, and is nothing owed
  // - the cross-track contract with validate's close (audit 2026-10-11 SD10: 'Acknowledge and defer' was answered at the
  // run's own credential ask, the close listed the rotation as still owed, and the block forced a 142k restate, sessions
  // 5e550050 and 5e550122). Without such an answer in the turn the line is judged like any other.
  // With no transcript to read (a replay, a harness that sends none), the mandated line is taken at its word - the
  // judge's own reading (retune 3.7.1: 'Deferred by you: committing ..., until you have reviewed it' held a close).
  const deferredLines = DEFERRED_BY_YOU_RE.test(ctx.tail) && (deferAnsweredThisTurn(ctx) || turnUnread(ctx));
  const closeText = deferredLines ? ctx.tail.split('\n').filter((l) => !DEFERRED_BY_YOU_LINE_RE.test(l)).join('\n') : ctx.tail;
  ctx.closeTail = closeProse(closeText);
  // The pending half reads no QUOTED output (audit 2026-10-20 H9, 5e550012: '15f00b6c (not pushed)' quoted git's own line
  // and held the close): a single-quoted span, and a parenthetical right after a sha or a code span, are what an earlier
  // step printed, never the close's own item. Only that half - a hand-back is still read in them.
  const pendingTail = closeProse(pendingProse(closeText).replace(QUOTED_OUTPUT_RE, ' '));
  // The phrase list only ever covered the shapes MEASURED in the corpus, so an ordinary
  // decision question ('What's the deploy target?', 'Which one should we go with?') walked
  // straight past it (reproduced). A turn that ends on a question and hands nothing to a tool is
  // the shape the contract is about, whatever words it uses.
  ctx.endsOnQuestion = /[?\uff1f\u061f]["')\]\u300d\u300f\uff09]*\s*$/.test(ctx.tail.trim())
    || /\b(which|what|who|where|when|how|should|do you|would you|prefer)\b[^?]{0,120}\?\s*$/i.test(ctx.tail.trim());
  // ...but a question ABOUT something already settled, or a rhetorical aside mid-report, is not a
  // stop: require the question to be the turn's last word, which the tests above already encode.
  ctx.closeDone = doneProse(closeWhole);
  // A close in ANOTHER LANGUAGE (retune 3.7.1, the user's ruling: no non-English text in plugin code) is read on
  // language-neutral signals only: the close labels the stack keeps in English in any reply language
  // (alfred-interaction.md - `Result:`, `Progress:`, `Not run:`, `Left for you:`, `Deferred by you:`) and the close's
  // shape. Done is a `Result:` line or a `Progress: N of M` with N past 0; owed is a `Progress:` short of M, a `Not run:`
  // or a `Left for you:` line. A close carrying none of them passes - a stated limit, not a miss to fix with a word list.
  // `Leftovers:` alone is no signal: read as owed, it would hold 5 corpus closes in another language that the labels
  // release, each listing the user's own manual steps and live checks.
  const neutral = (latinShare(ctx.prose.slice(-16 * 1024)) ?? 1) < NEUTRAL_LATIN_SHARE;
  const progress = progressOf(ctx, closeText);
  const labelDone = ctx.RESULT_LABEL_RE.test(closeText) || (!!progress && progress.n > 0);
  const labelOwed = (!!progress && progress.n < progress.m) || ctx.OWED_LABEL_RE.test(closeText);
  // The diff held for the user's review is the tree's standing state, not a hand-back (the judge's own release; retune
  // 3.7.1: 7 sampled closes held on 'the diff stays uncommitted for your review' alone) - blanked before closeProse, whose
  // negation read ('Nothing is committed - the diff is waiting ...') would otherwise leave its 'for your review' behind.
  // A step gated on work that reports ('I will finish the run once it reports') is owed when the registry shows nothing
  // running (5e550102: the same close is status 3s after a verifier launched, and a stall once the registry is empty).
  // The question test is shape alone there too: only a close ENDING on '?' asked it (a '?' inside a list of inputs the
  // close still owes is no ask the prose-ask branch can read in that language - 1 corpus close, 'Progress: 20 of 21').
  const doneBase = neutral
    ? labelDone && labelOwed && !/\?["')\]*_]*\s*$/.test(ctx.tail.trim())
    : DONE_RE.test(ctx.closeDone) && (PENDING_RE.test(pendingTail) || handsBackAhead(closeProse(closeText.replace(DIFF_HOLD_RE, blankLines)))
      || (GATED_STEP_RE.test(ctx.closeTail) && liveBackgroundWork(ctx) === false)) && !/\?/.test(ctx.tail);
  // Each exemption below is named, and the first that fires on a close the base test held writes one `mode: probe`,
  // `kind: done-close-exempt` row naming it (audit 2026-10-20 H9: the exemptions wrote nothing, so a change to one -
  // C03 - could not be measured). The order and the short circuit are the old chain's.
  const handed = handsBack(ctx.closeTail);
  const DONE_EXEMPTIONS: Array<[string, () => boolean]> = [
    // A command only the user can run, handed to them (userCommandHandoff), is their step, not the model's pending move.
    // the step the hand-off unblocks ('not pushed yet: npm needs your login') is no other pending item
    ['user-command', () => ctx.userStepClose && !ctx.userStepRest.split(/(?<=[.!?])\s+|\n/).some((x) => PENDING_RE.test(x) && !USER_ONLY_RE.test(x))],
    // A background job the user has no say over is a status line, not a pending decision -
    // blocking it forced an AskUserQuestion over 'tests are still running in CI' (reproduced).
    // ...and the harness's own idiom for a backgrounded job is part of that shape. Without these
    // spellings a pure status line ('Waiting on CI run <id> in the background - I'll merge when it
    // goes green') was blocked, and the denial's own prescribed escape then tripped PROSE_ASK_RE:
    // one status close, two blocks, from two branches of this hook (measured, 87k re-sent).
    // The THIRD spelling is the run-state VERB plus a named waiter, with no job noun anywhere: the
    // two noun-anchored forms above blocked 'the integration half (~6-7 min) is still running and
    // will notify on completion' only because the noun was 'half', and then passed the SAME close
    // reworded a minute later - 'still running' is in PENDING_RE and 'still executing' is not
    // (measured, 121,858 cache-read on the retried turn). A gate a synonym defeats teaches the
    // model to reword rather than to close properly, so the verb and the waiter are SYNONYM SETS.
    // Each of the three gives way to a hand-back in the same close (re-verify 2 R2-M1: 'The build is still running;
    // awaiting your approval to push' passed in every state, on base too).
    ['background-job', () => !handed && /\b(ci|pipeline|workflow|build|suite|tests?|job|deploy(ment)?)\b[^.\n]{0,40}\b((still )?(running|in progress|queued|pending)|in the background|backgrounded)\b/i.test(ctx.tail)],
    ['background-idiom', () => !handed && /\b(in the background|backgrounded|i'?ll report back|watching (it|the run|for))\b/i.test(ctx.tail)],
    ['background-waiter', () => !handed && ctx.BACKGROUND_RE.test(ctx.tail) && WAITER_RE.test(ctx.tail)],
    // ...and a close that says the run itself has nothing pending is finished, not stalled.
    ['nothing-pending', () => nothingPending(ctx.tail, ctx.closeTail)],
    // ...and a close in another language, with work this session launched still out in the registry or the transcript:
    // the English wait words cannot read it, so the work itself decides (retune 3.7.1).
    ['neutral-live-work', () => neutral && liveBackgroundWork(ctx) === true],
    // ...and a close over work this session launched that is still out, named as running or waited on, is a
    // status line (2.1.6 H4) - read late, since it is the one test that opens the transcript.
    ['own-work-running', () => ownWorkRunning(ctx, ctx.closeTail, ctx.tail)],
    // ...and the answer to the user's own status or time question ('How much time is left?') while work this session
    // launched is still out in the registry: a report they asked for, not a stall (usage audit 2026-11-03 U10, 5e550013).
    ['status-question', () => STATUS_QUESTION_RE.test(newestTypedPrompt(ctx).trim()) && registeredWork(ctx) === true],
    // ...and the answer to any typed question, with or without work out (session audit 2026-11-27 B12, S04). A DECISION put to
    // the user in the reply ('Up to you if we push today', 'Your call') is no answer, and keeps the hold, as in `answersInfoRequest`.
    ['typed-question', () => openingQuestion(newestTypedPrompt(ctx)) && !DECISION_OFFER_RE.test(ctx.closeTail)],
    // ...an answer to the user's question listing only other people's or deferred items (5e550037), and the mandated
    // close after the user picked the fresh-session option this turn (5e550070: 'Nothing is committed or pushed' read as
    // done + pending, and the resume block was forced out again at 132.4k) - audit 2026-10-10 C15.
    ['answers-others-open', () => answersOthersOpen(ctx, ctx.closeTail)],
    ['fresh-picked', () => freshPickedThisTurn(ctx)],
    // ...and, with no transcript to show the pick, a close that IS the hand-off: a fenced paste block naming `/clear` or a
    // fresh session (retune 3.7.1: 4 corpus closes, each after the pick; a readable transcript with no pick still holds).
    ['resume-unread', () => turnUnread(ctx) && fencedPasteShown(ctx.text) && RESUME_HANDOFF_RE.test(ctx.prose)],
    // ...and an answer to a request for information from a turn that changed nothing (audit 2026-10-11 SD10, 5e550009;
    // the read-only survey and the typed question of audit 2026-10-20 C03 ride it).
    ['answers-info-request', () => answersInfoRequest(ctx, ctx.closeTail)],
    // ...and a close that hands the user a finished deliverable to send or post, with no decision offered and no other pending
    // item beside it (field fixes W2.1: 'draft written - copy below').
    ['deliverable-handoff', () => DELIVERABLE_HANDOFF_RE.test(ctx.closeTail) && !DECISION_OFFER_RE.test(ctx.closeTail) && onlyHandoffPending(ctx.closeTail)],
  ];
  // an away run takes some closes for a done close that the base test did not: they pass the same exemptions (stopRun7)
  ctx.doneExempted = () => DONE_EXEMPTIONS.some(([, fires]) => fires());
  const doneExempt = doneBase ? (DONE_EXEMPTIONS.find(([, fires]) => fires())?.[0] ?? null) : null;
  ctx.doneClose = doneBase && !doneExempt;
  if (doneExempt) {
    ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'done-close-exempt', exempt: doneExempt,
      reason: `probe: a done close with a pending item passed - ${doneExempt}`, detail: { exempt: doneExempt } });
  }
  // The done-gate PROBE, log-only since 2026-09-25 (the user's ruling: rely on the skill's description
  // and the flows that load it, and count the misses). A claim over a turn with a source edit writes
  // one row per turn - `unrun` when the last edit came after the last run (or none ran), `ran` when a
  // run followed it - and never holds the close. It runs BEFORE every branch that can hold: a held
  // close's continuation arrives with stop_hook_active, so a probe placed after one never ran.
  // Everything it reads sits inside one try, so nothing it does can skip the branches below.
  try {
    const claim = !ctx.continuation && !ctx.partOff('guard-stop-contract', 'done') ? doneClaim(ctx.prose) : null;
    const work = claim ? turnWork(ctx) : null;
    const outcome = !work ? null : work.lastEdit ? 'unrun' : work.lastKept && work.lastRun ? 'ran' : null;
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const probed = outcome && work && `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-donegate-${safe(ctx.payload.session_id || 'nosession')}-${safe(work.turnKey)}.probed`;
    if (probed && work && !fs.existsSync(probed)) {
      try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
      const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd());
      ledgerRow(ctx, {
        tool: '', mode: 'probe', kind: 'done-gate', reason: `probe: a done claim, ${outcome} - logged, not held`,
        detail: { claim, file: (work.lastEdit || work.lastKept)?.rel, outcome, run: work.lastRun ? work.lastRun.kind : null,
          skill: work.skill, tests: testsDeclared(root), rule: noTestRule(root) },
      });
    }
  } catch { /* an unreadable turn is no proof of an edit - no row, and the branches below still run */ }
  // The RATIONALIZATION probe, log-only (the user's 'count first' ruling): a close dismissing a
  // failure ('unrelated to my change', 'pre-existing', 'flaky', 'skipping the tests for now') in a
  // turn that had a red build or test run, a run reporting a skipped test, or an edit adding a skip
  // marker writes one row per turn. The phrase is read first, so a close without one reads no
  // transcript. It sits before every holding branch for the done gate's reason.
  try {
    const phrase = ctx.continuation ? null : rationalization(ctx.prose);
    const work = phrase ? turnWork(ctx) : null;
    const evidence = !work ? null : work.red.length ? 'red' : work.skipped.length ? 'skipped' : work.skipEdit ? 'skip-edit' : null;
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const probed = evidence && work && `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-rationalization-${safe(ctx.payload.session_id || 'nosession')}-${safe(work.turnKey)}.probed`;
    if (probed && work && !fs.existsSync(probed)) {
      try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
      ledgerRow(ctx, {
        tool: '', mode: 'probe', kind: 'rationalization', reason: `probe: a dismissal after ${evidence === 'red' ? 'a red run' : 'a skipped test'} - logged, not held`,
        detail: { phrase, evidence, red: work.red, skipped: work.skipped, skipEdit: work.skipEdit },
      });
    }
  } catch { /* an unreadable turn logs nothing, and the branches below still run */ }
}

export function stopRun3(ctx: StopContractContext): void {
  // Two FLOW probes, log-only (audit 2026-10-10, T4 cross-track - the rate is read before anything holds): a turn that
  // loaded habits-execution-strategy and wrote no `Execution:` line after it (5e550006), and a source edit after a
  // typed prompt that followed the plan's `Completed:` stamp, with no new plan file (5e550040) - one row per turn and
  // one per stamp. Main session only: a seat's transcript is not the cycle's.
  if (!ctx.continuation && ctx.payload.hook_event_name === 'Stop') {
    try {
      const ex = execLineMissed(ctx);
      const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
      const probed = ex && ex.missed && !/(?:^|\n|[.;!?]\s+)[^\S\n]*(?:[-*+]\s*)?\**Execution\**\s*:/i.test(ctx.prose)
        && `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-execline-${safe(ctx.payload.session_id || 'nosession')}-${safe(ex.turnKey)}.probed`;
      if (probed && !fs.existsSync(probed)) {
        try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'execution-line', reason: 'probe: habits-execution-strategy loaded and no `Execution:` line after it - logged, not held' });
      }
    } catch { /* an unreadable turn logs nothing */ }
    // A third, once per session: a session whose edits spanned 2+ files with no habits-execution-strategy load before its
    // first edit (5e550015). The flag rides the flow state, so the row is written once.
    try {
      const f = flowState(ctx);
      const skip = strategySkippedOverFiles(f);
      if (skip) {
        try { fs.writeFileSync(flowStateFile(ctx), JSON.stringify({ ...f, noStrategyLogged: true })); } catch { /* logs once more at most */ }
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'no-execution-strategy',
          reason: 'probe: edits across 2+ files with no habits-execution-strategy load before the first - logged, not held', detail: skip });
      }
    } catch { /* an unreadable transcript logs nothing */ }
    try {
      const f = flowState(ctx);
      if (f.flow && f.completed !== null && f.editAfterAt > f.completed && !f.planAfter && f.postCloseLogged !== f.completed) {
        try { fs.writeFileSync(flowStateFile(ctx), JSON.stringify({ ...f, postCloseLogged: f.completed })); } catch { /* logs once more at most */ }
        ledgerRow(ctx, { tool: '', mode: 'probe', kind: 'post-close-edit',
          reason: 'probe: a source edit after the plan\'s Completed stamp, with no new plan file - logged, not held',
          detail: { file: f.editAfterFile, ungated: /(?:^|\n)[^\S\n]*(?:[-*+]\s*)?\**ungated\**\s*:/i.test(ctx.prose) } });
      }
    } catch { /* no flow state - no row */ }
  }
  // A live credential that has entered this session outranks every other close: it cannot be
  // undone by a later turn, and the transcript keeps the value whatever happens next. This branch
  // runs FIRST and fires on a clean close too - three measured exposures ended exactly there.
  ctx.exposure = null;
  if (!ctx.ROTATE_ASK_ON || askJustAnswered(ctx) || rotateAskAnswered(ctx)) return;
  // a value the model was sent decides first; then a product to-do in prose, logged once, where the whole transcript was
  // read and held no value
  const shape = () => { const row = secretExposure(ctx); return row && !askedExposure(ctx, row) ? { route: 'shape', key: row.key } : null; };
  if (!ROTATE_RE.test(ctx.prose)) ctx.exposure = shape();
  else if (credentialTodo(ctx.prose) && credentialScan(ctx).read) ctx.exposure = shape() ?? { route: credentialScan(ctx).seen ? 'close' : 'named' };
  else ctx.exposure = { route: 'close' };
}

export function stopRun4(ctx: StopContractContext): void {
  const key = ctx.exposure!.key || crypto.createHash('sha1').update(ctx.prose).digest('hex').slice(0, 16);
  const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
  const marker = `${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-rotate-${safe(ctx.payload.session_id || 'nosession')}-${key}.logged`;
  if (!fs.existsSync(marker)) {
    try { fs.writeFileSync(marker, new Date().toISOString()); } catch { /* a lost marker logs the exposure twice at most */ }
    ledgerRow(ctx, { tool: '', mode: 'unattended', kind: 'rotate-ask',
      reason: ctx.exposure!.route === 'named' ? 'skip: a to-do in prose, no value seen - logged, not held'
        : `skip: a credential entered this session (${ctx.exposure!.route === 'close' ? 'named for rotation in the close' : 'a shape the model was sent'}) and no person can answer here (print mode or auto-run) - logged, not held` });
  }
}

export function stopRun5(ctx: StopContractContext): void {
  blockDetail(ctx, 'auto-fields', 'solve-task close under AUTO without Result / Progress / Leftovers');
  process.stderr.write('This solve-task close went out under the AUTO waiver without its THREE named fields. A waived stop still\n'
    + 'prints them, because the morning reader has nothing else: restate the close with `Result:` (one line plus the\n'
    + 'artifact path), `Progress:` (<N> of <M> steps) and `Leftovers:` (what this run started and did not finish, or\n'
    + '`none`) - and a headline that agrees with the leftovers. Nothing else changes. missing: '
    + missingFields(closeRead(ctx.text)).map((n) => `\`${n}:\``).join(', ')
    + `\n${WHOLE_ANSWER}`);
}

export function stopRun6(ctx: StopContractContext, autoStamp: ReturnType<Prelude['approvalStamp']> | null, markerStat: import('node:fs').Stats | null, autoMarker: string | null): void {
  // A run waiting on work it launched itself is not idle: that work's completion notice re-invokes the session, so
  // nobody needs to send it back. Held anyway, every such wait cost one full-context turn that only restated the
  // wait - 9 in 5e550086, 5 in 5e550097, ~3.4M tokens across the bundles (audit 2026-10-20 C02). The registry or the
  // transcript decides (liveBackgroundWork), never the close's wording; an idle run with nothing out is still held.
  // A command only the user can run, handed to them (userCommandHandoff), is a wait the run cannot end itself: sent back,
  // the run was told to put an ask the user-step check then denies (review 2026-12-07).
  if (ctx.userStepClose) {
    ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-wait', reason: 'auto-run: the run handed the user a command only they can run - not held' });
    process.exit(0);
  }
  if (liveBackgroundWork(ctx) === true) {
    ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-wait', reason: 'auto-run: the run waits on work this session launched - its notice wakes the run, not held' });
    process.exit(0);
  }
  const nth = countAutoContinue(ctx, autoStamp?.session, markerStat!.mtimeMs);
  if (nth >= AUTO_CONTINUE_CAP) {
    autoCapRow(ctx, nth, autoMarker);
    process.exit(0);
  }
  blockDetail(ctx, 'auto-continue', autoStamp?.first.slice(0, 120));
  process.stderr.write(autoContinueText(ctx, autoMarker));
}

// The cap's one row: the AUTO_CONTINUE_CAP-th Stop under a run marker passes with it, the later ones with none.
export function autoCapRow(ctx: StopContractContext, nth: number, autoMarker: string | null): void {
  if (nth !== AUTO_CONTINUE_CAP) return;
  ledgerRow(ctx, { tool: '', mode: 'auto', kind: 'auto-continue-cap', detail: { count: nth, marker: autoMarker },
    reason: `auto-run: the ${AUTO_CONTINUE_CAP}th Stop under this run marker passes - the run was sent back ${AUTO_CONTINUE_CAP - 1} times; the marker stands until the run's close or /alfred-code:mode:auto-run off` });
}

// The 'run not closed' text of stopRun6's hold; also the second half of the scoring hold's joint Stop (stop-3 scoringStopText).
export function autoContinueText(ctx: StopContractContext, autoMarker: string | null): string {
  // A typed question the turn answered without changing anything is held like any close (branch review G2): the answer is out
  // already, so the text keeps it and does not ask for it again.
  const answered = (() => { try { return !ctx.partOff('guard-stop-contract', 'question') && typedQuestion(newestTypedPrompt(ctx)) && readOnlyTurn(ctx); } catch { return false; } })();
  return (answered ? 'Your answer to the user\'s question stands - do not repeat it. A question does not end the run.\n' : '')
    + `auto-run is on and its run is not closed (${autoMarker} stands). This is a note to the model,\n`
    + 'not a question to the user: go on with the run\'s next step now, or close the run.\n'
    + 'Take each stop\'s (Recommended) option and decide what you can yourself; an act that needs the user\'s OK is left undone and listed under \'Left for you\', never put as an ask. If the run is finished,\n'
    + `print its close with its \`Done:\` and \`Left for you:\` lines (or \`Result:\` and \`Leftovers:\`) - the hook then removes ${autoMarker}, which ends this run; never delete it yourself and never ask the user to; ${(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).autoLasts(process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || ''); } catch { return 'auto-run stays on for the session until'; } })()}\n`
    + '/alfred-code:mode:auto-run off. If it waits on work this session started, end the turn with one line saying so; if the next\n'
    + 'step needs the user - an ask that must wait, or an outward act (push, publish, post, send) they have not approved, whether its ask is open or was answered in words - leave it undone and list it under \'Left for you\' in the close (for a series, one line covering the rest of it), go on with the steps that do not depend on it, and never restate it in prose.\n'
    + (answered ? LEFT_ADVICE : `${LEFT_ADVICE} ${WHOLE_ANSWER}`);
}
