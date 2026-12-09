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
//   file it names (sealScorecard). It never decides.
// exit 2 = block (stderr fed back); exit 0 = allow. Fail-open on anything unparseable.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync, type Dirent } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./guard-stop-contract.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);


type Env = NodeJS.ProcessEnv;
type Prelude = typeof import('./hook-prelude.mts');
type Fresh = typeof import('./fresh-session.mts');
type ModeFlagsView = Partial<ReturnType<Prelude['modeFlags']>> & { request: string };
type JsonValue = Record<string, unknown>;
type ToolInput = { command?: unknown, file_path?: unknown, [key: string]: unknown };
type Payload = {
  session_id?: string,
  cwd?: string,
  transcript_path?: string,
  agent_id?: string,
  agent_type?: string,
  agent_transcript_path?: string,
  hook_event_name?: string,
  tool_name?: string,
  tool_input?: ToolInput | null,
  tool_use_id?: string,
  stop_hook_active?: boolean,
  last_assistant_message?: unknown,
  background_tasks?: unknown,
  [key: string]: unknown,
};
declare global
{
  // What a block leaves behind (hook-prelude.mts blockVerdict), a block's detail, and the mark that a Stop hold wrote the parked-acts list.
  var BLOCK_VERDICT: { decision?: string, reason: string } | undefined;
  var BLOCK_DETAIL: Record<string, unknown> | undefined;
  var PARKED_WRITTEN: boolean | undefined;
}
/** the code of an error value, or undefined where it carries none */
const codeOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined);


// C16 (session audit 2026-11-27, N01): a close that logs `auto: <question> -> <choice>` says auto-run answered an ask. One line is
// one answer, and one auto-answer ledger row holds a whole ask, so the lines are counted against the ENTRIES of each row's
// `detail.answers`. A fenced span is a quoted template, never a line of the close. The one reply-line pattern of this hook.
const AUTO_LINE_RE = /^[ \t]*(?:[-*+][ \t]+)?\**auto\**[ \t]*:[^\n]*->/gim;
const AUTO_LINE_FENCE_RE = /(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g;
const AUTO_LINE_NOTE = 'The close lists an `auto:` answer that the hook ledger does not hold: no auto-run answer is on record for this - say what really happened.';
// True when the reply's `auto:` lines outnumber the answers the auto-answer rows hold (rows are ledger rows, any kind).
export function unrecordedAutoLines(reply: unknown, rows: unknown): boolean {
  const lines = (String(reply || '').replace(AUTO_LINE_FENCE_RE, '\n').match(AUTO_LINE_RE) || []).length;
  if (!lines) return false;
  const recorded = (Array.isArray(rows) ? rows : []).reduce((sum, row) => {
    const answers = row && row.kind === 'auto-answer' && row.detail && row.detail.answers;
    return sum + (answers && typeof answers === 'object' ? Object.keys(answers).length : 0);
  }, 0);
  return lines > recorded;
}
/** one block of a transcript row's content or of a tool call: the members this hook reads, each checked where it is used */
type Block = { type?: unknown, name?: unknown, id?: unknown, input?: ToolInput, tool_use_id?: unknown, is_error?: unknown, content?: unknown, text?: unknown };
/** a background launch still live at the end of the transcript read (readLaunches) */
type Launch = { ids: Set<string>, monitor: boolean, name: string, input: ToolInput, at: number };
type LaunchScan = { live: Launch[], truncated: boolean | undefined, inherited: boolean };
/** one transcript row: the members this hook reads, each checked where it is used */
type Row = { type?: string, subtype?: string, uuid?: string, timestamp?: string, isCompactSummary?: boolean, isSidechain?: boolean, isMeta?: boolean, content?: unknown, operation?: string,
  attachment?: { type?: string, prompt?: unknown } | null, message?: { id?: string, role?: string, model?: string, content?: unknown, usage?: unknown } | null, toolUseResult?: unknown, [key: string]: unknown };
type ShellWrites = typeof import('./shell-writes.mts');
type ScoringState = ReturnType<Prelude['scoringState']>;
/** what a model reply counts against the context window */
type Usage = { cache_read_input_tokens?: number, cache_creation_input_tokens?: number, input_tokens?: number };
/** a model reply read from the transcript: its message blocks merged, and the usage of its last piece */
type AssistantRow = MessageRow & { message: { content: Block[] }, contextUsage?: Usage | null };
type Subject = { noun: string | null, at: number, pointer?: boolean };
type AskQuestion = { question?: unknown, header?: unknown, options?: unknown, multiSelect?: unknown };
/** the first credential shape a transcript shows in a user row or a tool result (credentialScan) */
type Exposure = { at: number, key: string, id: string | null };
type ScanInto = { user: Exposure | null, any: number, block: number, answer: number };
type ScanState = ScanInto & { v: number, path: string, ino: number, scanned: number, lines: number };
const messageOf = (err: unknown): unknown => (typeof err === 'object' && err !== null && 'message' in err ? err.message : undefined);
/** a transcript row that carries a message (turnWork and execLineMissed keep only those) */
type MessageRow = Row & { message: NonNullable<Row['message']> };
type ParkedState = { acts: boolean, unnamed: Array<Record<string, unknown>> };
type ShellStep = { index: number, run: string, file?: undefined, make?: undefined, del?: undefined, mkdir?: undefined }
  | { index: number, run?: undefined, file: string, make: boolean, del: boolean, mkdir: boolean };
/** one source edit of the turn (turnWork) */
type Edit = { at: number, rel: string, file: string, make?: boolean | undefined, del?: boolean | undefined, mkdir?: boolean | undefined };
/** the last run of the turn: where it stood among the turn's calls, and what it was */
type Run = { at: number, kind: string };
type StrategyFacts = { noStrategyLogged?: unknown, editFiles?: unknown, strategyAt: number, firstEditAt: number, approvedReadAt: number };
type AskOption = { label?: unknown, description?: unknown };
type Why = { text?: string };
/** an AskUserQuestion payload as the hook reads it: each question and option checked where it is used */
type AskQ = { question?: unknown, header?: unknown, options?: Array<AskOption | null>, multiSelect?: unknown };
const askQuestionsOf = (input: ToolInput | null | undefined): Array<AskQ | null> => ((input || {}).questions || []) as Array<AskQ | null>;
// the process global a block leaves behind, typed as optional so a guard can delete it
const hookGlobals: { BLOCK_VERDICT?: { decision?: string, reason: string } | undefined } = global;
/** what the solve-task flow reader keeps for a transcript (flowState): each field is a time (a byte offset) or a flag */
type FlowFacts = { flow: boolean, completed: number | null, typedAfter: boolean, typedAfterAt: number, flowAt: number, cross: boolean, askAt: number,
  completedPlan: string | null, planAfter: boolean, editAfterAt: number, editAfterFile: string | null, postCloseLogged: number | null,
  firstEditAt: number, editFiles: string[], strategyAt: number, noStrategyLogged: boolean, approvedReadAt: number, verifyPlanAt: number,
  sizeSaid: { size: string, at: number } | null, sizeFloor: { size: string, at: number } | null, sizeRaisedAt: number, bugSaid: { yes: boolean, at: number } | null,
  reproPlanAt: number, standardAt: number, planAt: number, editAt: number, autoCmd: boolean, stepAt: number, rejectAt: number, lastAskId: string,
  planWriteAt: number, agentAt: number, completeCall: string, closedPlans: string[], planTouched: string, endTrack: Record<string, unknown>,
  flowEndedAt: number, flowEndPrev: number };
type CycleSize = { size: string, from: string };
// The last `tailBytes` of a file as text, and the offset the text starts at; the descriptor is closed on every path.
function readTail(file: string, tailBytes: number): { text: string, start: number } {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - tailBytes);
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return { text: buf.toString('utf8'), start };
}
function main(): void {

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
let envOf: (env: Env, suffix: string) => string | undefined = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
let unattended: Prelude['unattended'] = () => false;
let printMode: Prelude['printMode'] = () => false;     // hook-prelude.mts printMode - a `claude -p` run: nobody can answer an ask
let autoLive: Prelude['autoStampLive'] = () => false;   // hook-prelude.mts autoStampLive - a live AUTO waiver of this session
let stampOf: Prelude['approvalStamp'] = () => null;     // hook-prelude.mts approvalStamp - the stamp's state, an auto-run's named session included
// hook-prelude.mts runMarkerFile - this session's auto-run marker, open while a run goes; null without the prelude (no hold)
let runMarkerOf: (input: Payload) => string | null = () => null;
// hook-prelude.mts pluginWalkNow - the plugin walk (init, update, configure, validate, install, setup) this call runs inside, else ''
let pluginWalk: Prelude['pluginWalkNow'] = () => '';
// hook-prelude.mts modeFlags - a typed line's mode flags and request; without the prelude no line arms the solve-flow mark
let modeFlagsOf: (text: unknown) => ModeFlagsView = () => ({ request: '' });
// hook-prelude.mts flowEndStep - the one flow-end rule (card items 5, 7, 12); without the prelude a run ends only at its stamp
let flowEndStep: Prelude['flowEndStep'] = () => '';
// The Stop chain (hook-prelude.mts stopHeldThisCycle): without the prelude, any continuation stands down - the old reading.
let stopHeld: (input: Payload | null | undefined) => boolean = (input) => !!(input && input.stop_hook_active);
let markHeld: (input: Payload) => void = () => {};
// Where the auto-continue count lives (audit 2026-10-14 HK05): beside this hook's chain marker, never in it - the marker
// is cleared at every new cycle and every workSince reopen, which is exactly what an auto-mode run does between holds.
let autoCountFile: (input: Payload) => string = (input) => path.join(envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(),
  `alfred-stop-held-guard-stop-contract-Stop-${String(input.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}-main.auto`);
let houseDash = /[\u2014\u2013\u2015]/; // hook-prelude.mts HOUSE_DASH, the one dash class
let withoutShortLived: (text: string) => string = (text) => text; // hook-prelude.mts withoutShortLived - a short-lived link's own token blanked
// hook-prelude.mts unreadable - text the English lists cannot judge (30% or more of its letters outside ASCII)
let unreadable: (text: unknown) => boolean = (text) => { const l = String(text || '').match(/\p{L}/gu) || []; return l.length > 0 && l.filter((c) => c > '\u007f').length / l.length >= 0.3; };
// hook-prelude.mts harnessPrompt - a row the harness wrote (a task notice, a command's output, a seat's hand-back)
let harnessPrompt = (text: unknown): boolean => /^\s*(?:<(?:task-notification|local-command-stdout|local-command-caveat|agent-message)\b|Another Claude session sent a message:|Here is a note offered by a side agent\b)/.test(String(text || ''));
if (IS_MAIN) {
  let standsDown = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    envOf = prelude.envOf;
    unattended = prelude.unattended || unattended;
    printMode = prelude.printMode || printMode;
    autoLive = prelude.autoStampLive || autoLive;
    stampOf = prelude.approvalStamp || stampOf;
    pluginWalk = prelude.pluginWalkNow || pluginWalk;
    if (prelude.runMarkerFile) runMarkerOf = (input) => prelude.runMarkerFile(process.env.CLAUDE_PROJECT_DIR || input.cwd, input.session_id);
    modeFlagsOf = prelude.modeFlags || modeFlagsOf;
    flowEndStep = prelude.flowEndStep || flowEndStep;
    houseDash = prelude.HOUSE_DASH || houseDash;
    withoutShortLived = prelude.withoutShortLived || withoutShortLived;
    harnessPrompt = prelude.harnessPrompt || harnessPrompt;
    unreadable = prelude.unreadable || unreadable;
    if (prelude.stopHeldThisCycle) {
      stopHeld = (input) => prelude.stopHeldThisCycle('guard-stop-contract', input, undefined, { workSince: true });
      markHeld = (input) => prelude.markStopHeld('guard-stop-contract', input);
    }
    if (prelude.stopMarkerFile) autoCountFile = (input) => `${prelude.stopMarkerFile('guard-stop-contract', input)}.auto`;
    standsDown = prelude.standDown('guard-stop-contract');
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // outside the try: a runner whose exit throws (shell-guards-command.mts runGuard) must not have the catch swallow it
  if (standsDown) process.exit(0);
}
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
let payload: Payload;
try {
  payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!payload || typeof payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(payload, ENTRY_FILE); } catch { /* no prelude: run */ }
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
  process.exit = (code) => {
    // A Stop this hook holds is marked, so its own continuation stands down and a sibling's is judged (S1).
    if (code === 2 && payload.hook_event_name === 'Stop') markHeld(payload);
    if (code === 2 || global.BLOCK_VERDICT) {
      try {
        const fs = require('fs') as typeof import('fs');
        const path = require('path') as typeof import('path');
        const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: path.basename(ENTRY_FILE),
          event: payload.hook_event_name || payload.tool_name || '',
          tool: payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 0498718d - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: payload.agent_id || null,
          tool_use_id: payload.tool_use_id || null,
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
    if (code === 2 && payload.hook_event_name === 'Stop' && !global.PARKED_WRITTEN) {
      try { const extra = parkedHoldText(payload, payload.last_assistant_message); if (extra) w(`\n${extra}\n`); } catch { /* the list waits for the next Stop */ }
    }
    exit(code);
  };
})();

// C16: when this session's run began (the run marker's `at:` line, else its mtime); 0 with no marker - the session's start.
function runStartMs() {
  try {
    const marker = runMarkerOf(payload);
    if (!marker) return 0;
    const at = Date.parse((/^at:[ \t]*(\S+)/m.exec(fs.readFileSync(marker, 'utf8')) || [])[1] ?? '');
    return Number.isFinite(at) ? at : fs.statSync(marker).mtimeMs;
  } catch { return 0; }
}
// This session's file in the hook-blocks ledger, where the block telemetry above writes its rows.
function hookBlocksFile() {
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
  return path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
}
// C16: this session's auto-answer rows of the hook-blocks ledger written at or after `sinceMs`. An absent ledger holds none.
function autoAnswerRowsSince(sinceMs: number) {
  let text = '';
  try { text = fs.readFileSync(hookBlocksFile(), 'utf8'); } catch (err) { if (codeOf(err) === 'ENOENT') return []; throw err; }
  return text.split('\n').flatMap((line) => {
    if (!line.includes('auto-answer')) return [];
    try { const r = JSON.parse(line); return r && r.kind === 'auto-answer' && !(Date.parse(r.ts) < sinceMs) ? [r] : []; } catch { return []; }
  });
}
// Whether a hook asked the user about this call: a block row of the hook-blocks ledger that carries the call's id and says `ask`
// (`decision: 'ask'` on a guard's block row, `mode: 'ask'` on the secret guard's own row of an older release). The ledger is a file the model can write:
// a forged row makes one declined ask count as a hook's refusal and nothing more.
function hookAskedCall(id: unknown) {
  if (!id || typeof id !== 'string') return false;
  try {
    const text = fs.readFileSync(hookBlocksFile(), 'utf8');
    return text.split('\n').some((line) => {
      if (!line.includes(id)) return false;
      try { const r = JSON.parse(line); return r.tool_use_id === id && (r.decision === 'ask' || r.mode === 'ask'); } catch { return false; }
    });
  } catch { return false; }
}
// A hook's `ask` the user declined (limit H): Claude Code's rejection of a permission prompt on a call a hook asked about. A user's
// own rejection of an AskUserQuestion carries the same text but no ask row, so it keeps its old reading.
function declinedHookAsk(id: unknown, result: Parameters<Prelude['declinedByUser']>[0]) {
  try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).declinedByUser(result) && hookAskedCall(id); } catch { return false; }
}
// Did this tool result ANSWER an ask - a picked or typed answer, or the user's own rejection of the AskUserQuestion? The user's No on a
// hook's `ask` is neither: the question was never shown, so it settles nothing (limit H).
function answersAsk(block: Block | null | undefined) {
  const text = resultText(block);
  return ANSWER_RESULT_RE.test(text) && !declinedHookAsk(block && block.tool_use_id, { found: true, isError: Boolean(block && block.is_error === true), text });
}

// --- build and test runs: one classifier for the two method triggers -----------------------------
// A command is a build or test run when one of its segments STARTS with a known runner, after env
// assignments and wrappers (npx, time, env). Quoted strings and heredoc bodies are arguments, never
// the command: `grep -rn "npm test" docs` is a search. The KIND names the runner; the KEY is the run
// as typed, less its wrappers and redirections - `npm test` piped to `tail` is the same run as
// `npm test`, and `npm test -- -t cart` is a scoped run of it. This list is NARROW on purpose: a
// runner it misses costs the rationalization probe one row. The done gate asks a wider question below.
const SHELL_TOOL_RE = /^(?:Bash|PowerShell)$/;
const RUNNERS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^(jest|vitest|mocha|ava|karma|pytest|tsc|playwright\s+test|cypress\s+run)(?=\s|$)/, (m) => (m[1] ?? '').replace(/\s+/g, ' ')],
  [/^(npm|pnpm|yarn|bun)\s+(?:run\s+)?(?!lint)(t|test|build|[\w:.-]*(?:test|build|check|typecheck|compile)[\w:.-]*)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^node\s+(?:--[\w-]+(?:=\S+)?\s+)*--test(?=\s|$)/, () => 'node --test'],
  [/^(?:python3?|py)\s+-m\s+(pytest|unittest)(?=\s|$)/, (m) => m[1] ?? ''],
  [/^dotnet\s+(build|test)(?=\s|$)/, (m) => `dotnet ${m[1]}`],
  [/^(ng|nx)\s+(build|test)(?=\s|$)/, (m) => `${m[1]} ${m[2]}`],
  [/^go\s+(build|test|vet)(?=\s|$)/, (m) => `go ${m[1]}`],
  [/^cargo\s+(build|test|check|clippy|nextest)(?=\s|$)/, (m) => `cargo ${m[1]}`],
  [/^(?:\.[\\/])?(mvnw?|gradlew?)(?:\.bat|\.cmd)?(?:\s+-[\w.=:-]+)*(?:\s+[\w:-]+)*?\s+(test|verify|package|install|compile|build|check|assemble)(?=\s|$)/, (m) => `${(m[1] ?? '').replace(/w$/, '')} ${m[2]}`],
];
const WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx))\s+/;
const stripWrappers = (seg: string, re: RegExp): string => { for (let prev = ''; prev !== seg;) { prev = seg; seg = seg.replace(re, ''); } return seg; };
function buildTestRun(command: unknown): { kind: string, key: string } | null {
  const cmd = String(command || '')
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1(?=\s|$)/g, ' ')
    .replace(/'[^'\n]*'|"(?:[^"\\\n]|\\.)*"/g, ' ')
    .replace(/\d*[<>]&\d*-?|&>>?/g, ' ');
  for (const raw of cmd.split(/&&|\|\||[;|&\n]/)) {
    const seg = stripWrappers(raw.trim().replace(/^[({]+\s*/, ''), WRAPPER_RE);
    for (const [re, name] of RUNNERS) {
      const m = re.exec(seg);
      if (m) return { kind: name(m), key: seg.replace(/\s*\d*>>?\s*\S+/g, '').replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}
const buildTestKind = (command: unknown) => buildTestRun(command)?.kind || null;

// One MEASUREMENT row in the hook-blocks ledger: it carries a `mode`, which the analyzer reads as a
// probe and never as a block. Best-effort - a lost row is a lost measurement, never a changed turn.
function ledgerRow(row: Record<string, unknown>) {
  try {
    const file = hookBlocksFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: payload.hook_event_name || '', tool: payload.tool_name || '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2. Not a Stop
// hold: those stay exit 2 (Claude Code gives Stop and SubagentStop no ask).
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-stop-contract', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

// --- a red build or test run, as the runner reports it ------------------------------------------------
// Read by the Stop branch's rationalization probe below. A piped run (`npm test | tail`) exits 0 whatever the tests
// did, so the runner's own red summary is read too. Nx's own verdict joins the list (audit 2026-10-10 C02, 0d070bcc:
// 'Running target test for 25 projects failed' and 'Failed tasks:' were a real red run the probe never saw). The
// PostToolUse root-cause probe that also read it was dropped in the deep hooks review 2026-10-16 (27,380 async runs for
// 250 rows nobody read).
const RED_SUMMARY_RE = /(?:^|\n)\s*(?:ℹ|#)\s*fail\s+[1-9]|\b[1-9]\d*\s+(?:failed|failing)\b|\bFailed:\s*[1-9]|\bBuild FAILED\b|\bBUILD (?:FAILED|FAILURE)\b|\berror (?:TS|CS|NG|MSB|NETSDK)\d+|(?:^|\n)npm (?:ERR!|error)\s|(?:^|\n)\s*FAIL\s|(?:^|\n)--- FAIL:|test result: FAILED|✘ \[ERROR\]|\berror\[E\d{4}\]|\berror: could not compile\b|\bRunning targets? \S+ for \d+ projects? failed\b|(?:^|\n)\s*Failed tasks:|(?:^|\n)\s*not ok \d+\b/;
// The Angular CLI's own verdict is a bare `Error:` line - too common in a passing run's logs to read
// as red for any other runner.
const NG_RED_RE = /(?:^|\n)Error: /;
// A run that SKIPPED tests says so in its own summary (node --test, jest, vitest, pytest, mocha's
// 'pending', dotnet's 'Skipped:'); an edit that adds a skip marker skips one at the source. Both are
// what the rationalization probe below counts as something to dismiss, beside a red run.
const SKIPPED_RE = /(?:^|\n)\s*(?:ℹ|#)\s*(?:skipped|skip)\s+[1-9]|\b[1-9]\d*\s+(?:skipped|pending)\b|\bSkipped:\s*[1-9]/;
const SKIP_MARKER_RE = /\b(?:it|test|describe|context)\.skip\s*\(|\bx(?:it|test|describe)\s*\(|\bSkip\s*=\s*["']|@pytest\.mark\.skip|\bt\.skip\s*\(|\[Ignore\b|@Disabled\b|\{\s*skip\s*:\s*true/;

// The fresh-session arithmetic lives in fresh-session.mts beside this hook, shared with
// guard-fresh-session-start.js. An update from an older install can run this hook before that file
// lands: the stand-in keeps every fresh-session offer OFF and the rest of this hook running.
let fresh: Fresh;
try { fresh = require(path.join(import.meta.dirname, 'fresh-session.mts')) as Fresh; } catch {
  // the stand-in names only what the code below reads of the engine, so it is cast to the engine's type
  fresh = {
    use() {}, freshAt: (k: unknown, d: unknown) => d, FRESH_AT_200K: 0, FRESH_AT_300K: 0, FRESH_AT_1M: 0, FRESH_OFF: true, COMPACT_INSTEAD: false,
    sessionModelId: () => null, tableWindow: () => null, recordSessionModel: () => false, knownWindow: () => null,
    ctxThreshold: () => null, coldFloor: () => null, worthResuming: () => false,
    freshVerdict: () => ({ pays: false }), verdictProbe: () => null, payText: () => '', notPayText: () => '',
  } as unknown as Fresh;
}
fresh.use(payload);
const { ctxThreshold, coldFloor } = fresh;
// why this session compacts instead of offering a fresh one (hook-prelude.mts compactCause): the project's variable, auto-run or its own switch
const COMPACT_WHY = (() => { try { const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); return pre.COMPACT_SAID[pre.compactCause(payload)] || ''; } catch { return fresh.COMPACT_INSTEAD ? 'ALFRED_CODE_AUTO_COMPACT=1' : ''; } })();
const COMPACT_INSTEAD = Boolean(COMPACT_WHY);
const FRESH_OFF = fresh.FRESH_OFF || COMPACT_INSTEAD;
// The cache-aware verdict on one route (fresh-session.mts freshVerdict): its probe row goes to the ledger once per
// session, route and answer, so a suppressed offer is counted beside a made one.
function paysAt(route: string, ctx: number) {
  const v = fresh.freshVerdict(ctx);
  const row = typeof fresh.verdictProbe === 'function' ? fresh.verdictProbe(route, ctx, v) : null;
  if (row) ledgerRow(row);
  return !!v.pays;
}
// The CLOCK the same offer is judged against in the AskUserQuestion branch (never in the Stop
// branch, which blocks). Context is not the only thing that makes a resume worth it: 63.5% of the
// audited collection's cache-read was paid under the 1M window's own trigger, and the flows' stop
// contracts already say 'spans hours, or resumes after an idle gap' - as prose, which slipped in 3
// of 3 bundles that tested it. Hours, not tokens, and `0` switches this route off. Since the idle
// offer's wait follows the prompt cache (usage audit 2026-11-03 U16, fresh-session.mts idleWait), the
// knob's default is 'follow the cache' - and this route keeps its own 2h then: it judges how long the
// SESSION has been open as well as its longest gap, and a 5m cache life would put the note on nearly
// every ask. An explicit hour count still sets both routes.
const CLOCK_HOURS = 2;
const FRESH_AFTER_HOURS = (() => {
  const n = typeof fresh.afterHoursOf === 'function' ? fresh.afterHoursOf()
    : (() => { const v = parseFloat(envOf(process.env, 'FRESH_SESSION_AFTER_HOURS') ?? ''); return Number.isNaN(v) || v < 0 ? null : v; })();
  return n === null ? CLOCK_HOURS : n;
})();

// How far the context must grow before the fresh-session offer is made again (see below) - the engine's, shared with the
// tick hold (usage audit 2026-11-03 U13).
const REOFFER_GROWTH = typeof fresh.REOFFER_GROWTH === 'number' ? fresh.REOFFER_GROWTH : 1.5;
// `/clear` is NOT in this list. It matched the token quoted as report CONTENT - a turn merely
// describing session hygiene ('every <=130k session opened with `/clear` + resumed from a file')
// silenced the offer at PEAK context (A/B replay: with the token exit 0, with the same sentence in
// prose exit 2). A report about session hygiene will always contain the words; only an OFFER counts.
// ...and a close that MENTIONS a fresh session is not a close that OFFERS one. Measured: a turn
// recommending a future audit of ITSELF 'from a fresh session' silenced its own overdue offer at
// ~561k, which then fired 9 messages and 5,080,000 cache-read later. So the exemption needs the
// phrase AND a continuation cue in the same sentence - the mandated resume block, or the offer to
// carry THIS work on somewhere else. Cues that merely recommend something ('worth', 'recommend')
// are deliberately NOT in the list: they are what the missed close was made of.
const FRESH_PHRASE = '(?:fresh session|new session|fresh chat)';
// `run` only as the imperative opening a clause ('Run `/x` in a new session', 8b5dcb1a) - the noun ('a separate run
// from a fresh session') recommends, like 'worth'.
const FRESH_CUE = '(?:continu\\w+|resum\\w+|carry(?:ing)? (?:it|this|on)|pick(?:ing)? (?:it|this|the work) up'
  + '|restart\\w*|hand(?:ing)? (?:it|this) (?:off|over)|paste|plan file|resume block|move (?:it|this)|switch(?:ing)? to'
  + '|(?<=^|[.!?:;,\\n]\\s{0,3})(?:please\\s+|just\\s+)?run\\b)';
const FRESH_RE = new RegExp(`${FRESH_CUE}[^.!?\\n]{0,80}${FRESH_PHRASE}|${FRESH_PHRASE}[^.!?\\n]{0,80}${FRESH_CUE}`, 'i');
// Decision-shaped prose endings measured in the corpus. Deliberately narrow: a plain
// clarifying question is not matched - only the offer-and-wait shapes that stalled sessions.
// The object class admits a dot that is NOT sentence-ending (`\.(?!\s|$)`): the plain
// `[^.?!\n]` excluded every dotted path, so 'Want me to update CLAUDE.md?' and the same offer
// naming `.gitignore` / `package.json` / `settings.json` / `SKILL.md` all escaped the gate - the
// offers most likely to be made in THIS repo were exactly the ones it could not see (measured
// across the audited corpus). A dot followed by space or end still terminates, so the match
// cannot span a sentence boundary.
// `your call` carries a negative lookbehind for `not `/`never `: the bare token matched inside a
// NEGATION, so 'the closure is held here, not your call' - a sentence stating that nothing is
// being asked - was blocked as an ask (measured: one step-12 post-check, 174,321 cache-read on the
// retried turn). A negated 'your call' is the opposite of an offer, and this hook's own denial
// texts prescribe that phrasing.
// The IMPERATIVE offer is the same stall without a question mark: 'Confirm you want that dropped,
// or I can stash it instead' held a real decision for 11.5 minutes and matched nothing here, since
// every shape above is either a question or a hand-back idiom (measured). An imperative addressed
// to the user, and an 'or I can X instead' alternative, are offers - they wait exactly like a '?'.
// The measured additions (7 findings, 7 bundles, each tested FALSE against the regex as it stood):
//   - the model QUOTES its own token, so the literal `say go` missed `say 'go'` and `Say 'allowed'`
//     five times in one session while the user's anger visibly escalated. The quoted form lives in
//     the CLAUSE-anchored pattern below, over the tokens the corpus actually asked for ('go',
//     'yes', 'allowed', 'proceed').
//   - 'if you say yes', 'Say yes and I'll build it' - the conditional hand-back; 52s later the user
//     asked 'Have you implemented?'.
//   - 'tell me to push and I'll run the push gate first' and a bare '...then tell me.' - the
//     imperative hand-back with no qualifier. Both live in the CLAUSE-anchored pattern below.
//   - 'Or let me do it: ...' - the bulleted two-path offer with no question mark; the 'or i can X
//     instead' alternative added earlier did not reach it.
// The audit 2026-10-10 additions (C15, each line tested FALSE against the regex as it stood, then replayed over every
// turn-ending close in the audited bundles before it went in): the quoted hand-back token followed by its condition
// ('Say 'commit' when you want them committed.' - the user asked 64 minutes later whether anything was left, f450ea64);
// the conditional offer either way round ('If you want a real confirmation, I can re-check...', 'I can do it if you
// want.', 'I can run that manual check now if you want;', 'I can start the M2 plan ... whenever you want' - 9a4ef375,
// 458953b8, 7491ab75); the two-path offer with no question mark ('I can draft a plan for #9 and #10 next, or go
// through...') and the recommendation with its alternative ('My recommendation is to skip a full triage ... Otherwise
// this parity scope can stop here.' - the user typed 'Do recommendation' 2 minutes later, 6ed392a5).
// ...and the front-loaded offer 'Next I can drive the wizard in the browser, or pull the attachment first.' (audit 2026-10-20
// C45, fcafd69c L275: a decision left in prose, answered 18 s later with no ask).
const PROSE_ASK_RE = /\b(say the word|say go|if you say (?:yes|go|ok|so)\b|just say so|or let me [a-z]|want me to (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|shall i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|should i (?:[^.?!\n]|\.(?!\s|$)){0,80}\?|(?<!\bnot )(?<!\bnever )your call\b|let me know (?:when\b|(?:if|whether)\s+(?:(?:i|we)\s+(?:should(?!\s+have\b)|shall)\b|to\b|you(?:'d|\s+would)\s+rather\b|you(?:'re|\s+are)\s+(?:happy|ok|okay|fine)\s+(?:with|for)\b|you(?:'d|\s+would)?\s+(?:want|like|prefer)\b|[^.?!\n]{0,120}?(?:\b(?:and|then)\s+i'?ll\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bbefore\s+(?:i|we)\s+(?:push|merge|commit|deploy|release|ship|publish)\b|\bshould\s+go\s+out\b)))|give me the word|tell me (if|when|whether) you want|tell me which\b|(?:tell|let) me (?:know )?(?:if|whether) (?:i|we) (?:should(?!\s+have\b)|shall)\b|confirm (you want|whether|if|that you)\b|or i can [^.\n]{0,60}\binstead\b|paste (this|that|it) and i'?ll|run this to unblock|i'?ll [^.\n]{0,60}(the moment|as soon as|once) you\b|worth your decision|say ['"‘’“”][^'"‘’“”\n]{1,24}['"‘’“”],? (?:when|whenever|once|if|and i)\b|if you(?:'d)? (?:want|like|prefer)\b[^.\n]{0,100}, i (?:can|could)\b|i (?:can|could) [^.\n]{0,100}\b(?:if|whenever) you(?:'d)? (?:want|like|prefer)\b|i can [^.\n]{0,80}\bnext,? or\b|(?<=(?:^|[.!?\n])\s{0,3})next,? i (?:can|could) [^.\n]{0,160}\bor\b|my recommendation is to\b[^\n]{0,240}\botherwise\b)/i;
// A RETROSPECTIVE '(your call)' is a note about a decision the user already took, not an offer of
// one: 'Requirement recorded: 90% line coverage after exclusions (your call).' was blocked as an
// ask on a close that held no question at all (measured). The discriminator is narrow on purpose -
// the parenthetical AND a record verb in the same sentence - so a genuine 'keep both or drop one
// (your call)' still blocks.
// The closed `(your call)` was too literal: '(your call, environment-sensitive)' - the same
// retrospective note with one clause inside the parenthesis - was blocked on a close holding no
// question mark at all, and the forced retry cost 298,289 cache-read and ~6 minutes. The paren may
// carry a trailing clause; it still has to be a parenthetical beside a record verb.
const RETRO_YOUR_CALL_RE = /\b(record(ed)?|noted?|logged|captured|set|chosen|decided|kept|applied|confirmed|excluded?|skipped|ran|run)\b[^.\n]{0,120}\(your call[^)\n]{0,60}\)/i;
// The imperative hand-backs, both anchored to a CLAUSE START, which is what keeps them off ordinary
// narration. Measured unheld: '...then tell me. From there I drive Task 4' (the user asked 'Why you
// stopped?' five minutes later) and 'tell me to push and I'll run the push gate first'. An offline
// replay over 348 real turn-ending closes in this account's transcripts is what set the two
// exclusions: without the clause anchor 'Did anything tell me to change how I read?' and 'the docs
// say yes to both spellings' block, and without the if/when/whether lookahead the closing courtesy
// 'Tell me if it happens again on 0.2.80' does - three false blocks bought for nothing, since
// 'tell me if/when/whether you want' is already an alternative above.
// The quoted token is the other measured half: the model writes its own hand-back word in quotes,
// so the literal `say go` saw none of the five asks it made in one session.
const PROSE_ASK_CLAUSE_RE = /(?:^|[\n.;:,!?)\]-]\s*|\b(?:then|and|or|so|when|otherwise)\s+)(?:(?:just |please )?tell me\b(?!\s+(?:if|when|whenever|whether|why|what|how)\b)|(?:just |then )?say\s+['"‘’“”]?(?:go|yes|ok|okay|allowed|proceed|approved?)['"‘’“”]?\b)/i;
// loop-code-quality's two structural pauses - the run-start mode ask and the stage-close
// fresh-session ask - live in its SKILL.md as sentences, so the loop can word them as a statement
// that ends on no '?' ('Continue in a fresh session from the loops folder (recommended), or
// continue here.') and the question shape never sees them (improvement plan 2.5). Each needs the
// alternative offered, or a clause start, so a RECORD of the answer ('Mode: DELEGATED - the user
// chose to dispatch...', 'continue: fresh') and narration ('I'll close this stage once...') pass.
const LOOP_ASK_RES = [
  /(?:^|[\n.;:!?]\s*)which mode\b/i,
  /\brun (?:the pipeline |it |this )?(?:inline|here|in (?:this|the current) session)\b[^.\n?]{0,80}\bor\b[^.\n?]{0,40}\bdispatch\b/i,
  /\b(?:inline|in this session)\s+or\s+(?:delegated|dispatch(?:ed)?)\b/i,
  /(?:^|[\n.;:!?]\s*)(?:shall i |should i |do we |ok to )?close this stage\b[^.\n?]{0,80}\bor\b/i,
  /\b(?:continue|resume|start) (?:in )?a fresh session\b[^.\n?]{0,100}\bor\b[^.\n?]{0,40}\b(?:continue|stay|keep going|carry on)(?: \w+){0,2} here\b/i,
  /\b(?:continue|stay|keep going|carry on) here\b[^.\n?]{0,60}\bor\b[^.\n?]{0,40}\b(?:a )?fresh session\b/i,
];
const TYPED_VALUE_RE = /^\s+(?:the |your |its |their )?(?:[\w-]+ ){0,3}?(?:ids?|urls?|links?|paths?|ports?|e-?mails?|(?:ip )?address(?:es)?|hosts?|hostnames?|usernames?|account names?|error (?:messages?|output|lines?)|log lines?)\b(?![^.\n]*\bor\b)/i;
// A report of what could not be confirmed ('I couldn't confirm whether the cache was warm') asks nothing: a confirm-ask
// match with a negation earlier in its own clause is skipped (usage audit 2026-11-03 U06). The C15 offer shapes are not.
const NEGATED_CONFIRM_RE = /\b(?:couldn['’]?t|can['’]?t|cannot|could not|did not|didn['’]?t|wasn['’]?t able to|not able to|unable to)\b/i;
// Steps the user is to do, closing on 'then tell me', 'let me know when ...' or 'tell me when it is done' (session audit
// 2026-11-27 B13, S05), are instructions, not a prose ask: the close line is read only as the LAST line of a reply that lists
// steps (a numbered or bulleted line) before it. A decision, an offer or a 'say go' earlier in the reply still asks.
// Only the three closings the audit named: 'then tell me' (bare), and 'tell me' / 'let me know' + when/once/after with a short
// tail ('when it is deployed', 'once it is in'). A tail that asks ('when you want me to', 'when to push', 'which', 'if I should',
// 'I can') is a decision put to the user, and holds.
const INSTRUCTION_ASK_TAIL = String.raw`(?![^.\n?]*\b(?:you (?:want|would like|need|prefer|wish)|would you|need me|i (?:should|shall|can)|we (?:should|shall|can)|which|whether|if)\b)(?![ \t]+to\b)[^.\n?]{0,60}`;
const INSTRUCTION_CLOSE_RE = new RegExp(String.raw`(?:^|[.!?\n])[ \t]*(?:(?:and )?then,? (?:just )?(?:tell me|let me know)(?:[ \t]+(?:when|once|after)${INSTRUCTION_ASK_TAIL})?|(?:just )?(?:tell me|let me know)[ \t]+(?:when|once|after|as soon as)${INSTRUCTION_ASK_TAIL})[ \t]*[.!]?\s*$`, 'i');
const INSTRUCTION_STEP_RE = /^[ \t]*(?:\d+[.)]|[-*])[ \t]+\S/m;
function userInstructions(text: string) {
  const at = String(text || '').search(INSTRUCTION_CLOSE_RE);
  return at > 0 && INSTRUCTION_STEP_RE.test(text.slice(0, at));
}
function proseAskMatch(text: string): string | null {
  if (userInstructions(text)) text = text.replace(INSTRUCTION_CLOSE_RE, ' ');
  let m = '';
  for (const mm of text.matchAll(new RegExp(PROSE_ASK_RE.source, 'gi'))) {
    if (/^confirm\b/i.test(mm[0]) && NEGATED_CONFIRM_RE.test(text.slice(0, mm.index).split(/[.!?;:\n]/).pop() ?? '')) continue;
    m = mm[0];
    break;
  }
  if (m && /^your call$/i.test(m.trim()) && RETRO_YOUR_CALL_RE.test(text)) return null;
  if (m) return m;
  // 'tell me THE <value>' asks for a value only the user can type - a farm id after their own login - which no option
  // can carry (an ask's pick returns its label; type-into-Other is denied), so it is asked in prose and is no decision
  // (audit 2026-10-20 C45, fabea019 L1746: the forced ask was rejected and the turn re-ended on the same wait)
  for (const cm of text.matchAll(new RegExp(PROSE_ASK_CLAUSE_RE.source, 'gi'))) {
    if (/tell me$/i.test(cm[0].trim()) && TYPED_VALUE_RE.test(text.slice(cm.index + cm[0].length))) continue;
    return cm[0].trim();
  }
  for (const re of LOOP_ASK_RES) { const l = (text.match(re) || [])[0]; if (l) return l.trim(); }
  return null;
}
// A STEP ONLY THE USER CAN DO (feedback 2026-12-07, a publish under auto-run): a command that asks for their password, a
// login or a code they hold is handed over, not decided - a fenced command they run with Claude Code's `!` prefix, or in
// their own terminal. Its 'then say done' is no decision either: the hold turned that hand-off into an AskUserQuestion, and
// the user was asked four times around one password prompt. A question mark in the prose beside it still holds the close.
// Only the LAST fenced block counts, closing the reply (at most 400 characters after it), and only as a hand-off: every
// line a `! ` command, or the paragraph that introduces it naming their own terminal. The '?' test reads that paragraph
// and the text after the block, with inline code and URLs blanked ('`$?`', '/?setup=1' ask nothing). Fences pair as the
// close's `prose` pairs them, so a '~~~' block reads the same as a '```' one.
const HANDOFF_FENCE_RE = /(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\1/g;
const USER_RUN_RE = /\b(?:run|create|type|enter|execute|log\s?in|sign\s+in)\b[^.\n]{0,80}\b(?:in your (?:own )?terminal|with (?:the |a )?`?!`? prefix)\b|\bin your (?:own )?terminal\b[^.\n]{0,40}\b(?:run|type|enter|execute)\b/i;
const QUESTION_NOISE_RE = /`[^`\n]*`|\bhttps?:\/\/\S+/g;
// ...and only a step the model's tools cannot do: a password, a login, a code or an interactive terminal named in the lead
// or the block ('run the tests in your own terminal' is the model's own step, review 2026-12-07).
const USER_ONLY_RE = /\b(?:password|passphrase|sudo|log-?in|log\s+in(?:to|\s+to)|sign\s+in|2fa|otp|one-time|verification code|interactive|tty)\b|(?:^|\s)-it\b/i;
// Bash's own negation opens a line with '! ' too ('! grep -q password config.yml'), so a `!` block is a hand-off only where
// its lead speaks to the user: 'you' / 'your', or a run, type, enter, paste, execute or sign-in verb opening a sentence
// (deferred round 3, 2026-12-08). 'Run this check:' over a negation stays ambiguous and passes.
const BANG_LEAD_RE = /\byou(?:r|rs)?\b|(?:^|[.!:;]\s+|\n\s*)(?:please\s+)?(?:run|type|enter|paste|execute|sign\s+in|log\s?in)\b/i;
// The close's text before the hand-off's lead paragraph, fences blanked: the done-close exemption reads its pending items there.
let userStepRest = '';
function userCommandHandoff(text: string): boolean {
  const raw = String(text || '');
  const last = [...raw.matchAll(HANDOFF_FENCE_RE)].at(-1);
  if (!last || last.index === undefined) return false;
  const after = raw.slice(last.index + last[0].length);
  if (after.trim().length > 400) return false;
  const head = raw.slice(0, last.index).trimEnd();
  const lead = head.split(/\n[ \t]*\n/).pop() ?? '';
  const lines = (last[2] ?? '').split('\n').filter((l) => l.trim());
  const bang = lines.length > 0 && lines.every((l) => /^[ \t]*! \S/.test(l)) && BANG_LEAD_RE.test(lead);
  if (!bang && !USER_RUN_RE.test(lead)) return false;
  if (!USER_ONLY_RE.test(`${lead}\n${last[2] ?? ''}`)) return false;
  if (/\?/.test(`${lead}\n${after}`.replace(QUESTION_NOISE_RE, ' '))) return false;
  userStepRest = head.slice(0, head.length - lead.length).replace(/(`{3,}|~{3,})[\s\S]*?\1/g, ' ');
  return true;
}
// The hand-off's own wait for the user's report ('Then say 'done', and I run the import', 'tell me when it is done') is
// blanked before the prose-ask read; every other ask in the close is still read ('or tell me which registry you want').
const USER_DONE_RE = /\b(?:(?:then\s+)?say\s+['"‘’“”]?(?:done|finished|ready)['"‘’“”]?|(?:tell|let)\s+me\s+(?:know\s+)?(?:when|once)\s+(?:it(?:'s|\s+is|\s+has)?|that(?:'s|\s+is)?|you(?:'ve|\s+have)?)\s+(?:done|finished|ran|run|created)\b)(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*(?:,?\s+(?:and|then)\s+I\b(?:(?!\s+or\s|\s+-\s)[^,.;?\n])*)?/gi;
// A sentence that offers another choice right after the wait ('or' first, 'which takes a minute or two' is no choice) ('..., or 'skip' and I stop here', '- or to the private registry if
// you prefer') is a decision: its wait is kept for the prose-ask read.
const USER_CHOICE_RE = /^\s*(?:,\s*)?(?:-\s+)?or\b|\bif you (?:prefer|want|like|rather)\b/i;
function blankUserDone(text: string): string {
  return text.replace(USER_DONE_RE, (m: string, at: number, all: string) => {
    const rest = all.slice(at + m.length).split(/[.!?\n]/)[0] ?? '';
    return USER_CHOICE_RE.test(rest) ? m : ' ';
  });
}
// Set once per Stop from the close's raw text (its fences included): `tail` has the fences blanked, so it cannot show them.
let userStepClose = false;
function proseAsk(text: string) {
  return proseAskMatch(userStepClose ? blankUserDone(text) : text) !== null;
}
// A close with NO question of any shape: the named step is done and a next action sits
// un-taken, stated as fact. Measured in 4 projects - the user answers it with 'are you
// finished?' after 2-22 minutes, so the shape is a stop, not a status line. Both halves must
// hit: something finished, and something still pending on the user or on a running job.
// `pushed` (audit 2026-10-10 C15, 458953b8: 'I pushed the change to origin/develop ... Not run: the card's manual check'
// read no done word) - a negated or un- form is no report of one. A check that `passed` and the resume close's 'saved for a
// fresh session' (hooks review 2026-10-16): with negated done words read as negations (NEGATED_DONE_RE), 'The full gate
// passed ... Nothing is committed; the diff stays uncommitted for your review' and the resume close printed with no fresh
// pick had read as done only through their 'Nothing is committed'.
// `complete` inside 'auto-complete' names a feature, not a report (retune 3.7.1: a report about a merge's 'arm
// auto-complete' read as a done step and held a wait on three running reports). A first-person perfect or past of a work
// verb ('I've written the fix', 'I added the audit line') is the judge's 'a file written, a fix landed': with the when /
// once frame and a quoted label read for what they are (FUTURE_DONE_RE, QUOTED_SPAN_RE), the done half lost the accidental
// done words that had carried such closes - C15's measured stall (390aebcb) among them. Over the whole corpus the verbs
// hold 24 closes the old reading passed, about 13 of them stalls by the judge's criteria.
const DONE_RE = /\b(done|(?<!\bauto-)complete[d]?|finished|committed|landed|green|all tests pass|ready|(?:gate|checks?|suite|tests?|build|review|verification|lint|ci)\s+(?:(?:has|have|all)\s+)?passed|saved for a fresh session|(?<!\b(?:not|nothing|never)(?: (?:yet|is|was|been|has been|got))? )(?<!\bun-?)pushed|(?:I|we)(?:(?:'ve|\u2019ve| have)\s+(?:now\s+|just\s+|also\s+)?(?:written|fixed|added|updated|made|applied|implemented|changed|built|wired|created|rewritten)|\s+(?:just\s+|also\s+|then\s+)?(?:wrote|fixed|added|updated|applied|implemented|changed|built|wired|created|rewrote)))\b/i;
// `next steps?`: the plural is what a mandated close header actually reads ('Next steps:'), and the
// singular-only pattern let every card carrying it past the gate (measured: the doneClose check
// could not fire on the one shape it was written for). `when you say so` is the same hand-back the
// prose branch knows as 'just say so' - measured on 'everything is staged and ready to commit when
// you say so', which stalled 2h20m and then re-cached 146.8k.
// `remains` only in its pending forms ('what remains', 'remains to be done'): the bare verb read a status line as a
// stall - 'Done - `playwright-chrome` removed; only `sentry` remains.' was blocked (a 2.1.7 session audit).
// The audit 2026-10-10 additions (C15): a check that never ran - 'not run' as a LABEL only, since 'was not run (your
// call, ...)' records a decision already taken - and the open item a close names ('Not run: the card's
// manual check', 'The only open item ... never ran', 'closing public port 8080 is still put off', 'Your invite diff is
// still held for review' - each passed, and the user asked 'have you started?' or 'is everything finished?' after it,
// 390aebcb, 458953b8), and the run-state words a close uses for its own seats ('Three agents are still building',
// 0498718d - a wait like 'still running', see RUNNING_ITEM_RE).
// ENGLISH ONLY (deep hooks review 2026-10-16, the user's ruling): the Ukrainian halves decided 4 things in 4 weeks, 2 of them
// false blocks. A close in any other language is not judged here - its neutral signals (the close labels, a closing '?',
// the ask rule, the background registry) still are, in the main block - and the markers this hook reads stay English
// whatever language the answer is in (alfred-interaction.md).
// 'that / which remains' is pending only where it opens a clause ('- that remains before the PR') or follows a work noun
// ('the steps that remain'): after any other noun it is a relative clause describing a state (retune 3.7.1: 'the 4 GB limit
// that remains is marked' held an explainer page's close).
// Retune 3.7.1 widened the half with two owed items a finished-sounding close left (2 corpus closes held right, both
// passed): a found issue left 'not fixed' ('Review: one minor issue, not fixed'), and a check 'still red' after the work.
// 'it / this / they never ran' describes old code ('the condition was inverted, so it never ran'), never an open check.
const PENDING_RE = /\b(not pushed|nothing pushed|awaiting|waiting (on|for)|still (?:running|building|working|going)|pending your|next steps?|(?:what|still) remains?|(?<=(?:^|[.;:!?\n]\s*|\s[-\u2013]\s))(?:that|which) remains?|(?:work|steps?|items?|tasks?|things?|parts?|pieces?|bits?|fix(?:es)?|changes?|todos?) (?:that|which) remains?|remains? (?:to|open|pending|outstanding|undone|unpushed|uncommitted)|left to do|yet to|whenever you|when you'?re ready|(when|whenever|once) you say so|un-?pushed|not (?:yet )?(?:run|verified)(?=\**\s*[:\u2013-])|(?<!\b(?:I|it|this|they) )never ran|still open|still held for (?:your )?review|(?<!\bno )(?<!\bzero )open items?|put off|(?:issues?|findings?|bugs?|problems?|defects?|gaps?)\b[^.\n;:]{0,40}?\b(?:not|never|left un|still un) ?fixed|(?:checks?|tests?|specs?|suites?|builds?|ci|gates?)\b[^.\n;:]{0,30}?\bstill (?:red|failing|broken))\b/i;
// A done word under a negation reports nothing done (hooks review 2026-10-16: 5 of 20 sampled done-close blocks read
// 'Nothing is committed', 'isn't committed', 'nothing gets pushed', 'Nothing is committed or pushed' as a done report -
// DONE_RE's own lookbehind guards only `pushed`, after a short list). Blanked on the DONE half alone (doneProse): the
// pending half keeps 'not pushed', which is its item ('Committed, not pushed' stays a stall).
const DONE_WORDS = 'committed|pushed|merged|landed|done|finished|complete[d]?|ready|green|passed';
const NEGATED_DONE_RE = new RegExp(`\\b(?:not|nothing|never|neither|nor|(?:is|are|was|were|has|have|had|did|do|does|wo)n['\u2019]t|before anything)\\b(?:\\s+[\\w'\u2019]+){0,2}?\\s+(?:${DONE_WORDS})\\b(?:\\s+(?:or|nor|and)\\s+(?:${DONE_WORDS})\\b)?`, 'gi');
// The retune of 3.7.1 (the user's ruling: keep the regex, cover more; a labelled corpus of real closes, counts in
// docs/stop-done-regex-v2-evidence.md). A done word in a FUTURE or CONDITIONAL frame reports nothing done: a hand-off
// whose only done word sat in 'tell me when it's done', 'once the CI run is green', 'before stamping Completed' or 'I'll
// mark the task done' was held as a done close (5 corpus closes, each a wait or a hand-off with no step done). The frame
// runs to the clause's end - punctuation stops it, so 'after the fix, the suite passed' still reports.
const FUTURE_DONE_RE = new RegExp(String.raw`\b(?:when(?:ever)?|once|after|until|till|before|if|as soon as)\s+(?:[\w'\u2019.-]+\s+){0,5}?(?:${DONE_WORDS})\b|\b(?:I(?:'ll|\u2019ll| will| would|'d)|we(?:'ll| will)|then)\s+(?:then\s+)?(?:mark|stamp|set|flag|move|call)\b[^.\n;]{0,60}?\b(?:${DONE_WORDS})\b`, 'gi');
// ...and one about work before this turn ('its run finished green long ago, so it needs nothing') reports nothing done here.
const EARLIER_DONE_RE = new RegExp(String.raw`\b(?:${DONE_WORDS})\b(?:\s+[\w'\u2019-]+){0,2}?\s+(?:long ago|earlier(?: today| on)?|yesterday|last (?:night|week|time|session))\b`, 'gi');
// ...and a done word inside single quotes is a label or quoted output, not the close's own report (a picked option
// 'Wait for green, then push' read as a green report). An apostrophe inside a word opens no quote.
const QUOTED_SPAN_RE = /(?<![\w'\u2019])'[^'\n]{1,200}'(?![\w'\u2019])/g;
const doneProse = (text: string) => text.replace(QUOTED_SPAN_RE, ' ').replace(NEGATED_DONE_RE, ' ').replace(FUTURE_DONE_RE, ' ').replace(EARLIER_DONE_RE, ' ');
// DONE_RE and PENDING_RE judge PROSE, and three measured false positives came from reading
// something else. A block costs the whole turn, so the two halves are tested against a SCRUBBED
// copy of the close:
//   - an inline code span is payload, not talk;
//   - a PATH is not a claim: '/health/ready' made DONE_RE read a readiness report into an endpoint
//     list;
//   - a NEGATION says the opposite of a pending item: 'Nothing I started is still running' was read
//     as a stall and blocked a genuinely clean close at ~505k context - one extra round trip, ~1.01M
//     tokens, the most expensive single false positive in the audited collection.
// Only the matched span is removed, so a real pending item later in the same sentence still counts. 'nothing is unpushed or
// uncommitted' is a negation too (hooks review 2026-10-16) - read only right after its 'nothing', so 'Nothing is committed;
// the diff stays uncommitted for your review' keeps its hold line.
const NEGATED_PENDING_RE = /\b(?:nothing|none of (?:it|them|those|the \w+)|no (?:jobs?|tasks?|runs?|steps?|work|processes?|background work))\b[^.\n]{0,60}?\b(?:is|are|'s|remains?|stays?)\s+(?:still\s+|currently\s+)?(?:running|executing|pending|waiting|queued|in progress|outstanding|left|open)\b(?:\s+(?:on|from|for)\s+(?:you|your side|me|my side|my end|the user)\b)?|\bnothing(?: else)?(?: is| are|'s)? (?:left )?(?:un-?pushed|uncommitted)\b(?:\s+(?:or|nor|and)\s+(?:un-?pushed|uncommitted)\b)?|\bno longer (?:running|pending|waiting|queued|in progress)\b|\bno (?:open |further |more |other )?next steps?\b/gi;
// Output an earlier step printed, quoted in the close (doneBase's pending half, audit 2026-10-20 H9): a single-quoted span
// (an apostrophe inside a word opens none), and a parenthetical right after a sha or a code span.
const QUOTED_OUTPUT_RE = /(?<![\w'])'[^'\n]{1,200}'(?![\w'])|`[^`\n]*`\s*\([^()\n]{0,80}\)|\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b\s*\([^()\n]{0,80}\)/g;
function closeProse(text: string) {
  return text
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/(?:^|\s)(?:~|\.{1,2})?\/[^\s`)\]]*/g, ' ')
    .replace(/\b\w[\w.-]*\/[\w.-]+\/[\w.-]*/g, ' ')
    .replace(NEGATED_PENDING_RE, ' ');
}
// The one close that names a next step WITHOUT stalling: the run says so. The guided plugin walks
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
const BACKGROUND_RE = /\b((still |currently )?(running|executing|in progress|in flight|queued|processing)|(?:still|currently) (?:building|working)|backgrounded|in the background)\b/i;
const WAITER_RE = /\b(will notify|notify (on|when)|i'?ll (report back|update you|come back|merge|check)|report back|monitor is armed|watching (it|the run|for)|in the background|backgrounded|on completion|when it (finishes|completes|goes green|lands))\b/i;
const NOTHING_PENDING_RE = /\bnothing(?: (?:else|more))?(?: is)? pending (?:on|from) (?:me|my side|my end|this run|the run|this turn)\b/i;
// ...and the disclaimer is no exit when the same close names an act the USER still owes: 'Nothing is pending on my side ...
// the two open items wait on the customer's ids and on your device run' stood, and the user came back 25 minutes later to
// ask why the device check was theirs (audit 2026-10-10 C15, ecea6d56).
const OWED_BY_YOU_RE = /\byour (?:own |manual |device |local )?(?:run|check|test|verification|device run)\b|\bon your side\b|\byou (?:need|have|still need) to\b/i;
const nothingPending = (tail: string, closeTail: string) => NOTHING_PENDING_RE.test(tail) && !OWED_BY_YOU_RE.test(closeTail.replace(NOTHING_PENDING_RE, ' '));

// --- 2.1.6 H4: the main session's OWN background work ------------------------------------------------
// A close that reports a step done while work THIS session launched is still out - an async Agent, a
// run_in_background shell, a Monitor still watching - is a status line: that work's completion notice is what
// re-invokes the session, so nothing waits on the user. Two such closes were blocked in one orchestrating
// session (2026-09-29), each naming the agents still running and that their reports would wake it. The
// SubagentStop branch above asks the same question of a subagent (`reportsBack`); here it is asked of the
// transcript's newest 8MB. A launch is a tool_use whose result says it went to the background (an Agent's
// `async_launched`, a shell's background task id, a Monitor's task id); it ends when a <task-notification>
// naming its tool-use id or task id carries a <status> - a Monitor also on its expiry - or a TaskStop names it.
// A SendMessage to an agent this window has seen (launched, or named by a notice) relaunches it (review m3). A
// `run_in_background` dev server, preview or watcher (`dev`, `serve`, `start`, `watch`, `preview`, `--watch`,
// `tail -f`) never completes, so it is no work that reports back (review B2).
// true: live work; false: none; null: unknown - no transcript, a window short of the file's start that holds
// none (a launch may sit before it), or a notice for work this transcript never launched: a hand-off session
// inherits its predecessor's agents (measured: the orchestrator whose closes were blocked was one).
// A background shell that serves or watches never completes, so it is no work whose notice will wake the session (review
// B2; re-verify N-B2 added `dotnet run`, `docker compose up` without `-d`, `uvicorn --reload`, `hugo server`). A `dev`
// between two slashes is a path segment, never a server: `2>/dev/null` made a finite `docker info ... sleep 5` poll a
// server, and its live wait was blocked as a done-close (audit 2026-10-20 C02, a09fc7d6); `bin/dev` stays one.
const NEVER_ENDS_RE = /\b(?:(?<!\/)dev|dev(?!\/)|serve|server|start|watch|preview)\b|--(?:watch|reload)\b|\btail\s+-[fF]\b|\bdotnet\s+(?:run|watch)\b|\bdocker(?:-compose|\s+compose)\s+up\b(?![^;&|]*\s(?:-d|--detach)\b)|\b(?:uvicorn|gunicorn|hypercorn|nodemon|live-server|http-server)\b|\bflask\s+run\b|\brails\s+s(?:erver)?\b|\bhttp\.server\b/;
// ...and the list of servers is never complete (re-verify 2 R2-B1: `runserver`, `port-forward`, `ngrok`, `node app.js`,
// `docker run -p` each held the exemption open), but the list of work that finishes is longer still: a script no list names
// (`python3 tools/lanes.py run x > log`) held a wait blocked for 20 minutes (session audit 2026-11-27 B11, S02). So a
// background shell counts as live work unless it serves or watches (`serverShell`), and it stops counting once it is older
// than BACKGROUND_STALE_MS (`backgroundStale`; the call's `timeout` is no bound for it): a server nobody listed, or a hung
// command, then holds only until that limit. FINITE_RE, the old gate, is gone.
const BACKGROUND_STALE_MS = 60 * 60 * 1000;
const NEVER_ENDS_EXTRA_RE = /\s-w\b|--watch\w*|\bdocker\s+run\b[^;&|\n]*\s(?:-p|--publish)\b|\bvite\b(?!\s+build)|(?:(?:^|[;&|]\s*|\b(?:npx|bunx|dlx|exec)\s+)storybook\b|\bstorybook\s+dev\b|(?<![\w-])start-storybook\b|\b(?:npm|pnpm|yarn)\b(?![^;&|\n]*\s(?:install|i|add|ci|remove|uninstall|update|up)\b)[^;&|\n]*?\s(?:run\s+)?storybook\b(?![-\w])|\b(?:nx|turbo)\s+run\s+(?:\S*:)?storybook\b(?![-\w]))(?![\s:-]build\b)|\bjupyter\s+(?:notebook|lab)\b|\bkubectl\s+proxy\b|\bssh\b[^;&|\n]*\s-N\b|\bng\s+test\b(?![^;&|]*--watch=false)|\blogs?\s+-f\b|port-forward|\bngrok\b|runserver/;
// A CI watch ENDS with the run it watches (`gh run watch`, `gh pr checks --watch`): read as a never-ending watcher, a close
// waiting on an armed one was blocked while it ran for 9 more minutes (audit 2026-10-10 C15, bba03dad).
// On any forge it is the concept (forge.mts `pipeline.watch`: `gh run watch`, `glab ci status --live`, a CLI nobody
// listed); the regex is the reading when the classifier is missing.
const FINITE_WATCH_RE = /\bgh\s+(?:run\s+watch|pr\s+checks\b[^;&|\n]*--watch)\b/;
let forgeLib: typeof import('./forge.mts') | null = null;
try { forgeLib = require(path.join(import.meta.dirname, 'forge.mts')) as typeof import('./forge.mts'); } catch { /* no classifier: the gh regexes read */ }
const forgeActs = (c: unknown) => { try { return forgeLib ? forgeLib.classifyCommand(String(c || ''), process.cwd()) : null; } catch { return null; } };
const finiteWatch = (c: string) => { const acts = forgeActs(c); return acts ? acts.some((r) => r.concept === forgeLib?.CONCEPTS.WATCH) : FINITE_WATCH_RE.test(c); };
// A shell variable named like a server word is no server (usage audit 2026-11-03 U07: `start=$(date +%s); npm test; echo
// $(( $(date +%s) - start ))` read as `start`): assignments, arithmetic expansions and variable references are left out
// of the server read - `PORT=3000 npm start` still names its server.
const SHELL_ARITH_RE = /\$\(\((?:[^()]|\([^()]*\))*\)\)/g;
const SHELL_ASSIGN_RE = /(?:^|[;&|\s])[A-Za-z_]\w*=(?:\$\([^)]*\)|"[^"]*"|'[^']*'|\S+)/g;
const SHELL_VAR_RE = /\$\{?[A-Za-z_]\w*\}?/g;
const serverText = (c: unknown) => String(c || '').replace(SHELL_ARITH_RE, ' ').replace(SHELL_ASSIGN_RE, ' ').replace(SHELL_VAR_RE, ' ');
// A server or a watcher: it never ends, so no notice of its end will wake the session. A CI watch ends with its run.
const serverShell = (c: string) => !finiteWatch(c) && (NEVER_ENDS_RE.test(serverText(c)) || NEVER_ENDS_EXTRA_RE.test(c));
// A background shell launched at `launchedAtMs` is stale past BACKGROUND_STALE_MS; a launch with no readable time is never
// stale. The call's `timeout` bounds a foreground call and no background shell (a 600000 ms ceiling at 15 min is no end), so a
// background launch ignores it; a launch that is no background one keeps its own timeout.
function backgroundStale(input: ToolInput | null | undefined, launchedAtMs: number, nowMs: number) {
  if (!Number.isFinite(launchedAtMs)) return false;
  const timeoutMs = input && input.run_in_background !== true && typeof input.timeout === 'number' && Number.isFinite(input.timeout) && input.timeout > 0 ? input.timeout : 0;
  return nowMs - launchedAtMs > (timeoutMs || BACKGROUND_STALE_MS);
}
// The user's own status or time question ('How much time is left?', 'Any ETA?') - read by the done-close's status-question release.
const STATUS_QUESTION_RE = /\b(?:how (?:long|much (?:longer|time))|time (?:is )?left|eta|status|still (?:running|going|working)|done yet|how far)\b[^?\n]*\?\s*$/i;
// The user's own typed QUESTION (session audit 2026-11-27 B12, S04: a done reply to 'What opened topics we have?' was held as a
// done close with a pending step): it opens with a wh-word, or ends on '?' and opens with is/are/do/does/did/have/has. A request
// in question form ('could you fix the build?', 'would you ...', 'will you ...', 'can you ...'), 'please ...' and 'do it' are
// not one: the `communication` rule's section 3 reads them as the user's word for the work.
const TYPED_WH_RE = /^\W*(?:what|why|how|where|when|which|who)\b/i;
const TYPED_AUX_RE = /^\W*(?:is|are|do|does|did|have|has)\b/i;
const TYPED_REQUEST_RE = /^\W*(?:please\b|(?:can|could|would|will)\s+you\b|do\s+it\b)/i;
const DECISION_OFFER_RE = /\b(?:your call|up to you|over to you|say the word)\b/i;
function typedQuestion(prompt: unknown) {
  const text = String(prompt || '').trim();
  if (!text || TYPED_REQUEST_RE.test(text)) return false;
  return TYPED_WH_RE.test(text) || (TYPED_AUX_RE.test(text) && /\?[\W_]*$/.test(text));
}
// A forge READ - a change request's or a pipeline's state, through any CLI, API call or MCP tool - backs remote state.
const FORGE_READ_RE = /\bgh\s+(?:pr|run|api|repo)\b/;
const forgeRead = (block: Block | null | undefined) => {
  const name = String((block && block.name) || '');
  const input: ToolInput = (block && block.input) || {};
  if (!forgeLib) return SHELL_TOOL_RE.test(name) && FORGE_READ_RE.test(String(input.command || ''));
  try {
    const r = forgeLib.classify({ tool_name: name, tool_input: input });
    return !!r && (r.concept === forgeLib.CONCEPTS.READ || r.concept === forgeLib.CONCEPTS.WATCH);
  } catch { return false; }
};
const MONITOR_END_RE = /\bMonitor (?:expired|stopped|ended|exited)\b|\bexpired after\b/i;
// The harness's own task registry is read before the transcript, which lags the turn: a Stop payload's `background_tasks`
// (code.claude.com/docs/en/hooks, 'Stop input': present when the registry is reachable, empty when nothing is in flight;
// at SubagentStop it is the PARENT's, so it is read at Stop only - audit 2026-10-08). A subagent, workflow, teammate, cloud
// session, MCP task or monitor ends and reports; a shell counts on the same terms as above, never a server or watcher.
// null: no registry in the payload.
const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;
function registeredWork() {
  if (payload.hook_event_name !== 'Stop' || !Array.isArray(payload.background_tasks)) return null;
  return payload.background_tasks.some((t) => {
    if (!t || typeof t !== 'object' || SETTLED_STATUS.test(String(t.status || ''))) return false;
    const type = String(t.type || '').toLowerCase();
    if (type === 'shell') return !serverShell(String(t.command || ''));
    return /^(?:subagent|workflow|teammate|cloud session|mcp task|monitor)$/.test(type);
  });
}
// Is a seat of the type `re` names still out - a `subagent` entry of the Stop registry not yet settled? The scoring
// backstop reads it: a grader still running is the loop's own wait, a diagnoser still running has no verdict yet. A
// harness that sends no registry is read from the transcript (sc-5): an async Agent / Task launch of that type, not ended.
function seatLive(re: RegExp) {
  if (payload.hook_event_name !== 'Stop') return false;
  if (Array.isArray(payload.background_tasks)) {
    return payload.background_tasks.some((t) => !!t && typeof t === 'object' && String(t.type || '').toLowerCase() === 'subagent'
      && !SETTLED_STATUS.test(String(t.status || '')) && re.test(String(t.agent_type || '')));
  }
  const scan = launchScan();
  return !!scan && scan.live.some((l) => /^(?:Agent|Task)$/.test(l.name) && re.test(String(l.input.subagent_type || '')));
}
function liveBackgroundWork() {
  const reg = registeredWork();
  if (reg !== null) return reg;
  const scan = launchScan();
  if (!scan) return null;
  if (scan.live.length) return true;
  return scan.truncated || scan.inherited ? null : false;
}
// The transcript's background launches still out, each { ids, monitor, name, input }, plus whether the read was cut
// short (truncated) or saw a notice for work launched before the window (inherited); null when there is none to read.
// Read once per run: liveBackgroundWork and seatLive both ask.
let launchScanMemo: LaunchScan | null | undefined;
function launchScan(): LaunchScan | null | undefined {
  if (launchScanMemo === undefined) launchScanMemo = readLaunches();
  return launchScanMemo;
}
function readLaunches(): LaunchScan | null {
  const p = payload.transcript_path;
  if (!p) return null;
  let text;
  let truncated;
  try {
    const tail = readTail(p, 8 * 1024 * 1024);
    text = tail.text;
    truncated = tail.start > 0;
  } catch { return null; }
  const launched = new Map<string, { name: string, input: ToolInput, at: number }>(); // tool_use id -> { name, input }
  const live: Launch[] = [];            // { ids: Set, monitor }
  const seen = new Set<string>();     // every launch's ids, live or ended
  const noticed = new Set<string>();  // every id a notice named
  let inherited = false;
  const resultText = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; } // the partial first line of the window
    const content = o.message && o.message.content;
    if (o.type === 'assistant') {
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (!b || b.type !== 'tool_use') continue;
        if (/^(?:Agent|Task|Bash|PowerShell|Monitor|SendMessage)$/.test(b.name)) launched.set(b.id, { name: b.name, input: b.input || {}, at: Date.parse(o.timestamp) });
        if (/^(?:TaskStop|KillShell|KillBash)$/.test(b.name)) {
          const named = JSON.stringify(b.input || {});
          for (let i = live.length - 1; i >= 0; i--) if ([...(live[i]?.ids ?? [])].some((id) => named.includes(id))) live.splice(i, 1);
        }
      }
      continue;
    }
    if (o.type === 'user' && Array.isArray(content)) {
      for (const b of content) {
        if (!b || b.type !== 'tool_result') continue;
        if (b.is_error) continue;
        const launch = launched.get(b.tool_use_id);
        if (!launch) continue;
        const { name, input, at } = launch;
        const r = resultText(b.content);
        const meta = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : {};
        let taskId: string | null | undefined = null;
        if (/^(?:Agent|Task)$/.test(name)) {
          if (!(meta.status === 'async_launched' || meta.isAsync === true || input.run_in_background === true || /\bAsync agent launched\b/i.test(r))) continue;
          taskId = meta.agentId || (/\bagentId:\s*([\w-]+)/.exec(r) || [])[1];
        } else if (name === 'SendMessage') {
          taskId = meta.resumedAgentId || input.to;
          if (meta.success === false || !taskId || !(seen.has(taskId) || noticed.has(taskId))) continue;
        } else if (name === 'Monitor') {
          taskId = meta.taskId || (/\bMonitor started \(task ([\w-]+)/.exec(r) || [])[1];
          if (!taskId) continue;
        } else {
          if (input.run_in_background !== true) continue;
          const command = String(input.command || '');
          if (serverShell(command)) continue;
          taskId = meta.backgroundTaskId || (/running in background with ID:\s*([\w-]+)/i.exec(r) || [])[1];
        }
        const entry: Launch = { ids: new Set([b.tool_use_id, taskId].filter(Boolean)), monitor: name === 'Monitor', name, input, at };
        live.push(entry);
        for (const id of entry.ids) seen.add(id);
      }
    }
    if (!line.includes('<task-notification>')) continue;
    // A notice is read only where the harness delivers one - a user row's own text, a queued_command attachment
    // (absorbed mid-turn), a queue operation - never a tool result or a prompt snapshot quoting one. An `enqueue` row
    // is the notice queued, not yet delivered: the close written after it still waits on that work (177c5743, the
    // 'still running' close sat between the enqueue and the delivered row).
    const att = o.type === 'attachment' && o.attachment && o.attachment.type === 'queued_command' ? o.attachment.prompt : '';
    const note = o.type === 'user' ? (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '')
      : o.type === 'queue-operation' ? (o.operation === 'enqueue' ? '' : o.content) : att;
    if (typeof note !== 'string') continue;
    for (const n of note.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      const body = n[1] ?? '';
      const ids = [/<task-id>([^<]+)<\/task-id>/.exec(body), /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(body)].flatMap((m) => (m ? [(m[1] ?? '').trim()] : []));
      const ended = /<status>[^<]+<\/status>/.test(body);
      if (ended && ids.length && !ids.some((id) => seen.has(id))) inherited = true;
      for (const id of ids) noticed.add(id);
      const expired = MONITOR_END_RE.test((/<event>([\s\S]*?)<\/event>/.exec(body) || [])[1] || '');
      for (let i = live.length - 1; i >= 0; i--) {
        if ((ended || (expired && live[i]?.monitor)) && ids.some((id) => live[i]?.ids.has(id))) live.splice(i, 1);
      }
    }
  }
  const nowMs = Date.now();
  return { live: live.filter((l) => !(/^(?:Bash|PowerShell)$/.test(l.name) && backgroundStale(l.input, l.at, nowMs))), truncated, inherited };
}
// The words a close uses for such work when the transcript cannot be read: an agent, a review or an
// implementer as the running noun, or a waiter that wakes the session. Read ONLY when liveBackgroundWork()
// answers null - a readable transcript with nothing out keeps the measured stall ('done, and the X is still
// running') blocking whatever it is called.
// Retune 3.7.1: the seats and checks a close names as running are the same work ('Seat B ... is still running', 'The backend
// Measurements check is still running', 'The idle-compaction audit is running' - 4 corpus closes held with no registry).
const RUNNING_NOUN_RE = /\b(?:agents?|reviews?|reviewers?|implementers?|seats?|subagents?|forks?|workers?|verifiers?|designers?|analy[sz]ers?|checks?|checkers?|suites?|audits?|scans?|matrix|loops?|builds?|jobs?)\b[^.\n]{0,40}\b(?:(?:still |now |currently )?(?:running|executing|in progress|queued)|(?:still |currently )(?:building|working)|in the background|backgrounded)\b/i;
const WAKE_RE = /\b(?:wakes? me|(?:when|once|as soon as) (?:it|they|either|both|each) (?:reports?|lands?|finish(?:es)?|completes?))\b/i;
// The close is a status line over that work only when every pending item it states is a WAIT on running work -
// 'still running', 'waiting on / for', 'awaiting' - and none is a step (a next step, what remains, what is left, a
// hand-back). A wait whose object is the user ('awaiting your go-ahead', 'waiting on you') is a hand-back whatever
// else is running, and 'nothing reports' names no waiter (review B2: under any live work 21 of 27 true stalls passed,
// among them 'The refactor is done and the dev server is running. Next step: ...' and 'The review agent is queued;
// next step is task 5.', whose pending item is a step, not the running work).
// A WAIT is on the running work only when it names that work (review re-verify N-B2): of the first 6 words after
// 'awaiting' / 'waiting on / for', an approval-shaped noun makes it a hand-back
// ('awaiting approval to commit', 'waiting for the go-ahead'), and only a work noun makes it
// a wait ('waiting on its report', 'awaiting its verdict') - a wait the lists do not know blocks, the safe side.
// 'still running' stays a wait. A hand-back also says so outright: 'tell me', 'let me
// know', 'your call', 'up to you', or a wait on 'you' / 'your'.
// Re-verify 3 R3-m2 adds the hand-backs no list named ('over to you', 'the push is yours', 'your move'), and R3-m3 narrows 'tell me' / 'let me know' to the imperative -
// opening a clause or after 'please' / 'just' / 'and' - since 'the verifier will tell me if anything is off' reports.
const HANDBACK_RE = /\b(?:awaiting|waiting (?:on|for)) (?:you|your|the user'?s?)\b|\bnothing reports\b|(?:^|[.!;:,(]\s*|\n\s*|\s[-\u2013]\s+|\b(?:please|just|and|so|then)\s+)(?:tell me|let me know)\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b))|\b(?:your call|up to you|over to you|on you|(?:is|are|'s) yours|yours to|your (?:move|court|signal|nod|turn)|ping me\b(?!,?\s+(?:if|in case|how|what|whether|about)\b(?!\s+to\b)))\b/i;
const APPROVAL_WORDS = /\b(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|call|choice|pick|permission|feedback|instructions?)\b/i;
// forks, subagents and workers are the async agents by another name ('Waiting on the other 3 forks', 177c5743); a
// seat's fixes and checks are its work too ('Still waiting on the libs/ui fixes and the cheat check', hooks review
// 2026-10-16, 899bc83d); a seat set's checkers and a background poll's daemon too ('Still waiting on 5 of the 9
// checkers', 'waiting on the Docker daemon' over a running poll - audit 2026-10-20 C02, a2920886, a09fc7d6)
const WORK_WORDS = /\b(?:tracks?|forks?|subagents?|workers?|designers?|diagnosers?|analy[sz]ers?|resolvers?|gatherers?|plans?|findings|digests?|agents?|reviews?|reviewers?|implementers?|verifiers?|auditors?|seats?|jobs?|runs?|builds?|tests?|suites?|ci|pipelines?|workflows?|deploys?|reports?|verdicts?|results?|notices?|watchers?|monitors?|packages?|fix(?:es)?|checks?|checkers?|daemons?|it|its|them|their)\b/i;
const RUNNING_ITEM_RE = /^(?:still (?:running|building|working|going))$/i;
// A hand-back needs no pending word (re-verify 2 R2-B1): 'Push when you approve', 'I need your go-ahead', 'awaiting a
// review from you', 'waiting for it to be approved', 'Confirm and I push' each hand the next act to a person. The
// real closes' own disclaimer ('Nothing needs your decision') is scrubbed first, and so is a negated one ('not your call').
// Retune 3.7.1: so is a FUTURE stop gated on work in flight ('Once the plan passes, I'll stop for your approval' over a
// running reviewer, 1 sampled close) - the ask is announced for a later turn, not handed over in this one.
const NO_HANDBACK_RE = /\b(?:once|when|after|as soon as)\b[^.\n;]{1,80}?,?\s*I(?:'ll|\u2019ll| will) (?:stop|pause|come back|return|ask)(?: you)?(?: once)? (?:for|to ask for|with|to)\b[^.\n;]*|\b(?:nothing|no (?:[\w-]+ )?(?:decision|input|action|answer)s?)(?: (?:else|more))? (?:needs?|requires?|is (?:needed|required|pending|owed) (?:from|of|on)|(?:is |are )?wait(?:s|ing)? (?:on|for)) (?:you|your)\b[^.\n;]*|\b(?:not|never) (?:your|the user'?s) (?:call|decision|choice)\b/gi;
// A possessive is a hand-back only before an APPROVAL noun that heads its phrase (re-verify 3 R3-m3): 'your test
// suite', 'your input handling' and 'your review checklist' name the project's things, 'your approval to push' asks.
// 'by the user' asks only after an approval passive ('approved by the user', never 'requested by the user'), and a
// sentence-initial 'Confirm' / 'Pick' only as a word ('Pick-up of task 4' reports).
// Retune 3.7.1: 'your own <noun>' hands back only an act ('your own run / check / test'), never a thing ('your own login no
// longer plays the sound', 'Your own hooks ... survived' - 2 corpus closes held), and an approval noun heading a label
// ('**Your new instruction:** recorded') is a record, not an ask (1 close); so is one after 'following' / 'per' / 'given'
// ('Following your answer (...), managers and admins see the same list' held a finished run - 1 close).
const PERSON_ASK_RE = /(?<!\b(?:following|per|given|using|based on|according to)\s+)\b(?:your|the user'?s)\s+(?:[\w-]+\s+){0,2}?(?:approval|allow|go-?ahead|sign-?off|confirmation|decision|answer|input|reply|ok|okay|green light|choice|pick|permission|feedback|instructions?|say-?so|word|call|signal|nod|look|move|turn|court)\b(?!\s+(?!(?:to|before|on|for|and|or|so|then|is|was|are|were|first|here|now|please|in|at|from|with|by|if|when|once|after|of|i)\b)[a-z])(?![*_]*\s*:)|\byour manual\s+[\w-]+|\byour own\s+(?:[\w-]+\s+)?(?:runs?|checks?|tests?|testing|verification|reviews?|calls?|decisions?|steps?|actions?)\b(?![*_]*\s*:)|\b(?:for|after|pending|until) your (?:review|look|check|test(?:ing)?)\b|\bfrom (?:you|the user)\b|\b(?:approved|confirmed|signed off|reviewed|decided|authori[sz]ed|accepted|ok'?e?d) by (?:you|the user)\b|\b(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|review|sign|give|agree|check|test|ok|look|read|see)\w*|\bwhen(?:ever)? you(?:'re| are) ready\b|\bsay the word\b|(?:^|[.!;:]\s+|\n\s*)(?:please\s+)?(?:confirm|approve|decide|choose|pick)(?![-\w])|\byou (?:need to|have to|should|can|may|must) (?:approve|confirm|decide|review|sign|check|test|run|merge|push)\b|\bto be (?:approved|reviewed|confirmed|signed off)\b|\b(?:them|it) to (?:approve|sign|confirm|review)\b|\bI need (?:your|you|a|an|the) (?:[\w-]+ )?(?:approval|go-?ahead|sign-?off|confirmation|decision|answer|ok|okay|input)\b/i;
// A pending act handed over in the imperative or the infinitive (re-verify 3 R3-m2): a clause that OPENS on the act
// verb, followed by what the act takes ('Push once you have looked it over', 'Merge when ready'), is the user's to do -
// the model's own future is 'I push'. A compound noun ('Merge
// conflicts resolved', 'Release notes updated') opens on no act.
const OPEN_ACT_RE = /(?:^|[.!;:,]\s+|\n\s*|\s[-–]\s+)(?:please\s+|just\s+)?(?:push|merge|commit|deploy|release|ship|publish)\s+(?:it|this|that|them|the|to|when|whenever|once|after|if|on|now|as soon)\b/i;
// A past report is no hand-back ('Pushed after your approval.'): a clause opening on
// the act or a done verb in the past is blanked before the future-frame read (re-verify 3 R3-M2).
const PAST_REPORT_CLAUSE = /(?:^|(?<=[.!?;:,\n]\s*)|(?<=\s[-–]\s))\s*(?:(?:I|we|it)\s+)?(?:(?:have|has|had|was|were)\s+)?(?:pushed|merged|committed|deployed|released|shipped|published|landed|opened|created|applied|finished|completed)\b[^.!?;\n]*/gi;
// A list of decisions already taken is a record, not a hand-off (hooks review 2026-10-16, 0bd1b7eb): an auto-mode close
// listed the options it picked - 'Decisions auto-mode made for you:' over '- Commit: commit now.' - and OPEN_ACT_RE read
// the picked label as a commit handed to the user. A line naming decisions AND a past verb opens the record, and the
// list items under it are blanked up to the first line that is not one. A heading still owing them ('Decisions to be
// made:', 'Decisions still open, made by you:') opens none.
// Retune 3.7.1: the auto-mode closes' own headings name the record without both words ('Auto-mode answers:', 'Picked
// automatically (auto-mode):', 'Questions taken on the recommended option while you were away:'), and a picked 'Next step ->
// close' under them held a finished run (2 corpus closes) - so an auto-answer word beside an auto marker opens one too.
const DECISION_RECORD_RE = /^[ \t]*(?=[^\n]*(?:\b(?:decisions?|choices?|answers?|questions?)\b[^\n]*\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b|\b(?:made|taken|took|picked|chosen|chose|answered|settled)\b[^\n]*\b(?:decisions?|choices?|answers?|questions?)\b|\b(?:auto-?mode|automatically|auto)\b[^\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^\n]*(?:\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b))[^\n]*\n(?:[ \t]*(?:[-*\u2022]|\d+[.)])[^\n]*(?:\n|$))+/gimu;
// ...and the same record held INLINE on one labelled line ('- **Answered automatically under auto-mode:** build in this
// session, ..., commit now', 1 corpus close): the label names the record, the picks follow its colon.
const DECISION_RECORD_LINE_RE = /^[ \t]*(?:[-*+\u2022][ \t]+|\d+[.)][ \t]+)?(?:\*\*|__)?(?=[^:\n]*(?:\b(?:auto-?mode|automatically|auto)\b[^:\n]*\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b|\b(?:answers?|answered|picked|picks|chose|chosen|took|taken)\b[^:\n]*\b(?:auto-?mode|automatically|auto)\b))(?![^:\n]*\b(?:to be|to make|still|pending|open|needs?|needed|waiting|left|owed|remaining|by you|your)\b)[^:\n]{1,80}:[^\n]*/gim;
const blankRecords = (t: string) => t.replace(DECISION_RECORD_RE, (m) => m.replace(/[^\n]/g, ' '))
  .replace(DECISION_RECORD_LINE_RE, (m) => ' '.repeat(m.length));
// What the pending half reads no further (retune 3.7.1, each from corpus closes the regex held and the labels release):
//   - open items carried over from before this turn ('Still open from earlier: ... not pushed', 'These remain open from
//     before:' over a list) - a record of a state this turn did not create (2 closes);
//   - an item the user chose to leave ('... are unpushed, as you asked', 'which is what you chose') (1 close);
//   - an open item set for a later session ('Still open: next session, read the log to confirm the nightly restart') (1);
//   - a list item another party owns ('Task 7, which waits for <name>'s numbers') or the user's own checks named as such
//     ('Your own checks: ...'), and a bare 'Still open:' heading left with no item under it (1);
//   - a 'Not run:' / 'Not verified:' line that says why the check cannot run here or need not ('with a live seat in a
//     real session', 'covered by tests instead', 'a billed A/B', 'no code changed') - a scope record, not a step the turn
//     could take now (2 closes; 'Not run: the card's manual check against the local backend' gives no such reason and
//     stays an item). A need-not reason is habits-done-gate's own 'not run - <why>' result line: a small close's
//     'review: task-verify-code not run - no code changed' was held as a stall (2026-11-17, one recorded session).
//   - the diff held for the user's review (DIFF_HOLD_RE, below) - the tree's standing state, the judge's own release (7
//     sampled closes held on it alone, each over a finished run).
const NOT_RUN_SPAN_RE = /\bnot (?:yet )?(?:run|verified)\**\s*[:\u2013-][^\n]*/gi;
const CANNOT_RUN_HERE_RE = /\b(?:real|live) (?:session|seat|device|phone|hardware)s?\b|\bon (?:a |the )?real (?:device|phone)\b|\bbilled\b|\bpaid\b|\bcovered by\b|\binstead\b|\bby design\b|\bon (?:Windows|Linux|macOS)\b|\bon this machine\b|\bcan(?:'|\u2019|no)t\b|\bunavailable\b|\bnot available\b|\bout of scope\b|\bno (?:code|source)(?: files?)? (?:was |were )?(?:changed|edited|touched)\b/i;
const CARRIED_OPEN_RE = /^[^\n]*\b(?:still open|(?:remains?|stays?) open|open|left)\s+from\s+(?:earlier|before|an? (?:earlier|previous) \w+|the (?:last|previous|earlier) \w+)\b[^\n]*(?:\n[ \t]*(?:[-*+\u2022]|\d+[.)])[^\n]*)*/gim;
const USER_CHOSE_RE = /[^.\n;]*\b(?:as you (?:asked|chose|wanted|said|decided|instructed|requested)|(?:which|that) is what you (?:chose|asked for|wanted|picked|decided)|per your (?:instruction|request|choice|answer)|at your request)\b[^.\n;]*/gi;
const LATER_ITEM_RE = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?(?:still open|open|next|leftovers?|still to do|to do)(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*(?:in |at )?(?:the |a )?(?:next|later|following|tomorrow'?s?) session\b[^\n]*/gim;
const OTHERS_ITEM_RE = /\bwaits? (?:on|for) (?!you\b|your\b|me\b|my\b|the user\b)(?:[a-z][\w.-]*'s\b|the (?:customer|client|vendor|owner|backend|designer|ops)\b)|^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*|__)?your own (?:[\w-]+ )?(?:checks?|tests?|runs?)(?:\*\*|__)?\s*:/i;
const OPEN_HEADING_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:still open|open items?|still to do|left to do|remaining)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*$/i;
const LIST_ITEM_RE = /^\s*(?:[-*+\u2022]|\d+[.)])\s+/;
function blankOthersItems(text: string) {
  const lines = text.split('\n');
  const out = lines.map((l) => (LIST_ITEM_RE.test(l) && OTHERS_ITEM_RE.test(l) ? ' '.repeat(l.length) : l));
  for (let i = 0; i < out.length; i += 1) {
    if (!OPEN_HEADING_RE.test(out[i] ?? '')) continue;
    let j = i + 1;
    while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '') && (lines[j] ?? '').search(/\S/) > (lines[i] ?? '').search(/\S/)) j += 1;
    if (j === i + 1) while (j < lines.length && LIST_ITEM_RE.test(lines[j] ?? '')) j += 1;
    if (j > i + 1 && out.slice(i + 1, j).every((l) => !l.trim())) out[i] = ' '.repeat((out[i] ?? '').length);
  }
  return out.join('\n');
}
const blankLines = (m: string) => m.replace(/[^\n]/g, ' ');
function pendingProse(text: string) {
  return blankOthersItems(blankRecords(text).replace(DIFF_HOLD_RE, blankLines).replace(CARRIED_OPEN_RE, blankLines)
    .replace(LATER_ITEM_RE, blankLines).replace(USER_CHOSE_RE, blankLines)
    .replace(NOT_RUN_SPAN_RE, (m) => (CANNOT_RUN_HERE_RE.test(m) ? blankLines(m) : m)));
}
function handsBack(closeTail: string) {
  const t = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  return HANDBACK_RE.test(t) || PERSON_ASK_RE.test(t) || OPEN_ACT_RE.test(t);
}
// What a forward read leaves out: a parenthetical aside records a call already made ('not run (your call,
// environment-sensitive)'), a past report clause, a record of decisions taken.
const blankPastClauses = (closeTail: string) => closeTail.replace(/\([^()\n]*\)/g, (m) => ' '.repeat(m.length))
  .replace(PAST_REPORT_CLAUSE, (m) => ' '.repeat(m.length));
const blankPast = (closeTail: string) => blankRecords(blankPastClauses(closeTail)).replace(DIFF_HOLD_RE, (m) => ' '.repeat(m.length));
// The pending half of a done close also takes a FUTURE-frame hand-back with no pending word ('Push when you approve',
// 'The push is yours'), never a past report (re-verify 3 R3-M2).
function handsBackAhead(closeTail: string) {
  return handsBack(blankPast(closeTail));
}
// The words that made it a hand-back, for the ledger row: with no PENDING_RE word its pending half read the literal
// 'undefined' (audit 2026-10-10 C15, 0824440b: 'committed + undefined' over 'held for your review').
function handBackText(closeTail: string) {
  const t = blankPast(closeTail).replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  for (const re of [HANDBACK_RE, PERSON_ASK_RE, OPEN_ACT_RE]) { const m = t.match(re); if (m) return m[0].trim(); }
  return 'hand-back';
}
function pendingItems(closeTail: string) {
  return [...closeTail.matchAll(new RegExp(PENDING_RE.source, 'gi'))];
}
function itemIsAWait(closeTail: string, m: RegExpExecArray) {
  if (RUNNING_ITEM_RE.test(m[0])) return true;
  if (!/^(?:awaiting|waiting (?:on|for))$/i.test(m[0])) return false; // a step, not a wait
  const object = closeTail.slice(m.index + m[0].length).split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  // a bare 'awaiting review' names no running seat, and the FIRST noun decides: work before approval is a wait on the
  // work ('awaiting the verifier's answer'), approval first is a hand-back (re-verify 2 R2-B1, R2-m3); the running
  // work's own possessive is the work ('waiting for its sign-off' - a resumed verifier, audit 2026-10-10 C15, 05c925e9)
  if (/^reviews?\b/i.test(object)) return false;
  const a = object.search(APPROVAL_WORDS);
  const w = object.search(WORK_WORDS);
  return w >= 0 && (a < 0 || w < a);
}
// Two shapes of a status line over live work the lists above missed (audit 2026-10-10 C15). The close's mandated hold line
// ('the diff stays uncommitted for your review') read as a hand-back and short-circuited this test (6ed392a5: blocked 3s
// after an async verifier launched) - it is the standing state of the tree, not the next act, so it is blanked here. And
// a step GATED on the running work ('Only tasks 4-5 remain to start, once the orders agent is done') is the model's own
// next move after that work reports, not one handed to anybody (0498718d: three implementer seats running); a step with no
// such condition ('The review agent is queued; next step is task 5.') stays a stall, as review B2 measured.
const DIFF_HOLD_RE = /\b(?:the |this |that |your )?(?:diff|change|changes|work|tree)\b[^.\n;]{0,40}?\b(?:stays?|is|are|remains?|kept|left|held)\s+(?:\w+\s+)?(?:uncommitted\s+)?(?:for|pending) (?:your|the user'?s) review\b|\b(?:still )?held for (?:your |the user'?s )?review\b|\buncommitted for your review\b/gi;
const GATED_STEP_RE = /\b(?:once|when|after|as soon as)\s+(?:the\s+|its\s+|their\s+)?(?:[\w-]+\s+){0,2}?(?:agents?|seats?|reviewers?|verifiers?|implementers?|builds?|runs?|suites?|jobs?|ci|pipelines?|workers?|forks?|it|they|each|both)\s+(?:is |are |has |have )?(?:done|finish(?:es|ed)?|complete[sd]?|reports?|reported|lands?|landed|returns?|returned|green)\b/i;
const AFTER_WAIT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:after that|after this|after which|then|once (?:that|those|they|it)(?:'s| is| are)? (?:done|in))\b/i;
function sentenceAt(text: string, index: number) {
  const before = text.slice(0, index);
  const from = Math.max(before.lastIndexOf('.'), before.lastIndexOf('\n'), before.lastIndexOf('!'), before.lastIndexOf(';')) + 1;
  const m = /[.!;\n]/.exec(text.slice(index));
  return text.slice(from, m ? index + m.index : text.length);
}
function ownWorkRunning(closeTail: string, tail: string) {
  const held = closeTail.replace(DIFF_HOLD_RE, ' ');
  // the forward read, as the done half's own: a parenthetical aside or a past report is no hand-back over the work in
  // flight ('(the routing fix already shipped, so only the default flip is yours)' beside three running fix agents -
  // retune 3.7.1), and the items are the ones the done half reads (pendingProse keeps every index)
  if (handsBackAhead(held)) return false;
  const items = pendingItems(pendingProse(held));
  // only the hold line stood for 'pending' - with nothing else named, the close reports on the work in flight
  const holdOnly = held !== closeTail && items.length === 0;
  // ...and an item whose own sentence names the wait it is held behind ('Not run: the integration suite, waiting on the
  // Docker daemon' over a running poll - audit 2026-10-20 C02, a09fc7d6) is that wait's status, not a step of its own
  const waitIn = (m: RegExpExecArray) => items.some((o) => o !== m && itemIsAWait(held, o) && sentenceAt(held, o.index) === sentenceAt(held, m.index));
  // ...and a sentence opening 'After that' / 'Then' after a named wait is that wait's sequel ('Waiting on three fix
  // agents ... After that: the full npm test, one fresh review, then the push' - retune 3.7.1, 1 corpus close)
  const afterWait = (m: RegExpExecArray) => AFTER_WAIT_RE.test(sentenceAt(held, m.index)) && items.some((o) => o.index < m.index && itemIsAWait(held, o));
  const waits = items.length > 0 && items.every((m) => itemIsAWait(held, m) || GATED_STEP_RE.test(sentenceAt(held, m.index)) || waitIn(m) || afterWait(m));
  if (!holdOnly && !waits) return false;
  const live = liveBackgroundWork();
  if (live === true) return true;
  // With the registry and the transcript unread, the close's own named wait on work is taken at its word, as the judge
  // takes it ('I'm waiting for its sign-off' from a resumed verifier seat, 'Waiting on three fix agents' - retune 3.7.1).
  if (live === null) return RUNNING_NOUN_RE.test(tail) || (BACKGROUND_RE.test(tail) && WAKE_RE.test(tail)) || items.some((m) => itemIsAWait(held, m));
  return false;
}
// An ANSWER to the user's own question is no stall when what it lists as open belongs to somebody else or was deferred
// by the user: 'Is there something we need to pass for backend?' got 'No ... Waiting on the customer: the Google client
// ids. Still open but deferred: item 7 ... You said that comes later.', and the done-close block forced a ~136k restate
// of the same facts (audit 2026-10-10 C15, f450ea64). Any hand-back, or an item that is the model's own step, still blocks.
const THIRD_PARTY_RE = /^(?:the |a |an |our |their )?(?:customers?|clients?|vendors?|backend|ops|operations|designers?|design|product|legal|support|qa|apple|google|app store|play store|store review|app review|stripe|another team|other team|[\w-]+ team|third[- ]party)\b/i;
const DEFERRED_RE = /\b(?:deferred|later|postponed|parked|out of scope)\b/i;
const THIRD_PARTY_WAIT_RE = new RegExp(String.raw`\b(?:blocked on|waits? (?:on|for)|waiting (?:on|for)|depends on|owned by|is (?:the )?(?:backend|ops)'s)\s+` + THIRD_PARTY_RE.source.replace(/^\^/, ''), 'i');
function turnPrompt() {
  try {
    const p = payload.transcript_path;
    if (!p) return '';
    const lines = readTail(p, 1024 * 1024).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const rowLine = lines[i] ?? '';
      if (!rowLine.includes('"user"')) continue;
      let o;
      try { o = JSON.parse(rowLine); } catch { continue; }
      if (!o || o.type !== 'user' || !o.message || !isTypedTurn(o)) continue;
      const c = o.message.content;
      const t = typeof c === 'string' ? c : c.filter((b: Block | null) => b && b.type === 'text').map((b: Block) => b.text || '').join('\n');
      if (/^\s*<(?:task-notification|local-command-stdout|local-command-caveat)>/.test(t)) continue;
      return t;
    }
  } catch { /* unreadable - no prompt */ }
  return '';
}
// ...unless the answer ends on an offer of the model's own next move ('I can start the plan for those 42 now.' - the
// corpus replay's one such answer, 0498718d), which is a decision whatever else the list says.
const OFFER_TAIL_RE = /\bI (?:can|could) [^.\n]{0,120}\b(?:now|next|from here|for you|today)\b[^.\n]*\.?\s*$/i;
function answersOthersOpen(closeTail: string) {
  if (handsBackAhead(closeTail) || OFFER_TAIL_RE.test(closeTail.trim().split(/\n/).pop() ?? '')) return false;
  const items = pendingItems(closeTail);
  if (!items.length || !items.every((m) => {
    if (/^(?:awaiting|waiting (?:on|for))$/i.test(m[0])) {
      const object = closeTail.slice(m.index + m[0].length).trim();
      if (THIRD_PARTY_RE.test(object)) return true;
    }
    // the item's own clause: 'Waiting on the customer for the ids, and the next step is task 5' names the model's step
    const sentence = sentenceAt(closeTail, m.index).split(/,\s+(?:and|but|then|while)\s+|;\s*/).find((c) => c.includes(m[0])) || '';
    return DEFERRED_RE.test(sentence) || THIRD_PARTY_WAIT_RE.test(sentence);
  })) return false;
  return /\?\s*$/.test(turnPrompt().trim());
}
// An ANSWER to a request for information, from a turn that changed nothing, reports the state and the steps the user
// asked for (audit 2026-10-11 SD10, session 2ca8e8ee: 'Show me the merge order as sentences' got a read-only git survey
// and a list opening on a ticket 'committed ... waiting for its PR'; the done-close block forced a 'Nothing is waiting
// on me' retry at 338k). The model's own next move, an approval hand-back or any changing call keeps the close judged.
const INFO_PROMPT_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who|whose|is|are|was|were|does|do|did|has|have)\b|\?\s*$/i;
const READ_ONLY_TOOL_RE = /^(?:Read|Grep|Glob|LS|WebFetch|WebSearch|ToolSearch|TodoWrite|TaskOutput|BashOutput)$|^mcp__.+__(?:find|get|search|list|read|query|resolve|fetch)[\w-]*$/i;
const READ_HEAD_RE = /^(?:ls|cat|head|tail|grep|egrep|fgrep|rg|wc|cut|sort|uniq|tr|column|echo|printf|pwd|cd|true|stat|file|du|df|which|whoami|date|uname|tree|jq|diff|cmp|realpath|basename|dirname|nl|awk)$/;
const GIT_SAFE_SUB = /^(?:status|log|show|diff|rev-parse|rev-list|ls-files|ls-tree|ls-remote|describe|blame|shortlog|merge-base|cat-file|for-each-ref|show-ref|grep|name-rev|check-ignore|cherry|fetch)$/;
const GIT_LIST_FORM: Record<string, RegExp> = { branch: /^(?:--show-current|-[arvl]+|-vv|--all|--remotes|--list|--merged|--no-merged|--no-color)$/, tag: /^(?:-l|--list|-n\d*)$/, remote: /^-v$/ };
const GIT_LIST_SUB = /^(?:stash (?:list|show)|worktree list|reflog(?: show)?|remote (?:show|get-url))(?:\s|$)/;
const OWN_MOVE_RE = /\b(?:I(?:'ll| will| can| could| am going to| plan to|'d (?:suggest|recommend))|let me|shall I|want me to)\b/i;
// The hand-backs that put a decision to the user, as against those that only describe ('tell me when it's done', 'your own
// login', 'from you') - answersInfoRequest's veto when the close names nothing pending.
const DECISION_HANDOFF_RE = /\b(?:your call|up to you|over to you|your (?:move|turn|court|decision|choice|pick|go-?ahead|approval|sign-?off|green light|say-?so)|say the word|(?:when(?:ever)?|once|if|after|until|as soon as) you(?:'ve| have)? (?:approve|confirm|decide|say|choose|pick|sign|give|agree|ok)\w*)\b/i;
const STATE_ITEM_RE = /^(?:awaiting|waiting (?:on|for)|still (?:running|building|working|going)|not pushed|nothing pushed|un-?pushed|still open|still held for (?:your )?review)$/i;
// A survey loop is a read too (audit 2026-10-20 C03, 8a1fb350: 'is there any unfinished tasks left?' was answered from
// four `for f in $(find ...); do s=$(grep ...); echo ...; done | sort` reads, every one judged a change, so the answer
// was held as a done-close and a manufactured ask followed, ~2.2M re-sent). A command substitution is judged as the
// command it runs and stands in as one word; `$((...))` is arithmetic; a `<(` / `>(` process substitution stays out.
// The shell's own grammar words (for ... in, do, done, if, then, fi, set -o, a bare assignment) change nothing.
const SHELL_GRAMMAR_RE = /^(?:do|then|else|elif|if|while|until|!|\{|\()\s+/;
function substitutionsRead(cmd: string, depth: number): string | null {
  let out = '';
  let dq = false;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === "'" && !dq) { const j = cmd.indexOf("'", i + 1); if (j < 0) return null; out += cmd.slice(i, j + 1); i = j; continue; }
    if (ch === '"') dq = !dq;
    if (ch === '`') {
      const j = cmd.indexOf('`', i + 1);
      if (j < 0 || !readOnlyCommand(cmd.slice(i + 1, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    if (ch === '$' && cmd[i + 1] === '(') {
      const arith = cmd[i + 2] === '(';
      let level = 0;
      let j = i + 1;
      for (; j < cmd.length; j += 1) { if (cmd[j] === '(') level += 1; else if (cmd[j] === ')' && --level === 0) break; }
      if (j >= cmd.length) return null;
      if (!arith && !readOnlyCommand(cmd.slice(i + 2, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    out += ch;
  }
  return out;
}
function readOnlyCommand(command: unknown, depth = 0): boolean {
  const raw = String(command || '');
  if (!shellWrites || !raw.trim() || depth > 3 || /[<>]\(/.test(raw)) return false;
  const cmd = substitutionsRead(raw, depth);
  if (cmd === null) return false;
  const scan = shellWrites.scanShell(cmd);
  if (scan.targets.some((t) => t.raw !== '/dev/null') || (scan.unread && scan.unread.length)) return false;
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('').replace(/\d*[<>]&\d*-?|&>>?|\d*>>?\s*\/dev\/null/g, ' ').split(/&&|\|\||[;|&\n]/).every((seg) => {
    let s = seg.trim();
    while (SHELL_GRAMMAR_RE.test(s)) s = s.replace(SHELL_GRAMMAR_RE, '');
    if (/^(?:done|fi|esac|\}|\)|break|continue|true|false|:)?$/.test(s) || /^for\s+\w+(?:\s+in\b|$)/.test(s)) return true;
    if (/^set(?:\s+[-+](?:[a-zA-Z]+|o\s+\w+))*$/.test(s)) return true;
    if (/^(?:\w+=\S*\s*)+$/.test(s)) return true; // assignments alone; a substitution in one was judged above
    const words = s.replace(/^(?:\w+=\S*\s+)+/, '').split(/\s+/).filter(Boolean);
    // a system binary spelled by its path is that binary (`/usr/bin/grep`); a project script is not
    const head = (words[0] || '').replace(/^\/(?:usr\/(?:local\/)?)?bin\/|^\/opt\/homebrew\/bin\//, '');
    if (!head) return true;
    if (head === '[' || head === '[[' || head === 'test' || head === 'seq') return true;
    if (head === 'git') {
      let i = 1;
      while (i < words.length && (words[i] ?? '').startsWith('-')) i += /^(?:-C|-c|--git-dir|--work-tree)$/.test(words[i] ?? '') ? 2 : 1;
      const sub = words[i] || '';
      if (GIT_SAFE_SUB.test(sub) || GIT_LIST_SUB.test(words.slice(i).join(' '))) return true;
      const form = GIT_LIST_FORM[sub];
      return !!form && words.slice(i + 1).every((w) => form.test(w));
    }
    if (head === 'sed') return !words.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w));
    if (head === 'find') return !words.some((w) => /^-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(w));
    return READ_HEAD_RE.test(head);
  });
}
// `fromRow` (userQuestion's, rows back from the newest): only the calls after that row count, and an ask writes nothing.
function readOnlyTurn(fromRow?: number): boolean {
  const bounded = typeof fromRow === 'number' && Number.isInteger(fromRow);
  try {
    return walkBack(() => { let n = 0; return (o) => {
      if (bounded && n++ >= fromRow) return true;
      if (!o || !o.message) return undefined;
      const c = o.message.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        for (const b of c) {
          if (!b || b.type !== 'tool_use') continue;
          const name = String(b.name || '');
          if (READ_ONLY_TOOL_RE.test(name) || (bounded && name === 'AskUserQuestion')) continue;
          if ((shellWrites ? shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) && name !== 'Monitor' && readOnlyCommand((b.input || {}).command)) continue;
          return false;
        }
        return undefined;
      }
      if (o.type === 'user' && isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return true;
      return undefined;
    }; }, false) === true;
  } catch { return false; }
}
function answersInfoRequest(closeTail: string) {
  // The veto reads the model's own move or a hand-back only BESIDE a named pending item. With none named, the pending half
  // came from a hand-back phrase alone, and in a read-only answer to a question that phrase described, it asked nothing
  // ('tell me when it's done and I'll read the ticket', 'tied to your own login', 'it needs to come from you', the mandated
  // 'I commit only on your explicit word') - 5 of 20 sampled done-close blocks, each a forced re-answer (hooks review
  // 2026-10-16). A hand-back that puts a DECISION to the user still vetoes ('All done and committed. Up to you if we push
  // today.' - the prose-ask branch does not read that one).
  const items = pendingItems(closeTail);
  const scrubbed = closeTail.replace(NO_HANDBACK_RE, ' ').replace(NOTHING_PENDING_RE, ' ');
  if (!items.length && DECISION_HANDOFF_RE.test(scrubbed)) return false;
  if (items.length) {
    if (OWN_MOVE_RE.test(closeTail) || HANDBACK_RE.test(scrubbed) || PERSON_ASK_RE.test(scrubbed)) return false;
    // a pending STEP ('the next step is task 5', 'left to do') is the model's own move; only a reported state passes
    if (!items.every((m) => STATE_ITEM_RE.test(m[0]))) return false;
  }
  const prompt = turnPrompt().trim();
  return !!prompt && INFO_PROMPT_RE.test(prompt) && (askedQuestion(prompt) || readOnlyTurn());
}
// A typed QUESTION is answered, whatever the turn wrote on the way (the user's ruling of 2026-10-20 on audit C03: feb34e2b
// asked whether one task was the only one left for a sibling app, the turn sed-edited two card statuses, and the held
// answer became a 'What next?' ask answered 'Stop here', ~100k re-sent; 7ec6c7db drew 'I haven't understood what you want
// from me'). A request worded as a question ('can you fix it?') is an instruction and keeps the turn judged.
const REQUEST_QUESTION_RE = /^\s*(?:please\s+)?(?:can|could|would|will)\s+you\b/i;
function askedQuestion(prompt: string) {
  const last = prompt.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  return /\?["')\]]*$/.test(last) && !REQUEST_QUESTION_RE.test(last);
}

// THE OPEN DECISION MET WITH A QUESTION (2026-11-10, the user's report on 2.9.0, task-solve): a stop's ask answered through
// Other with 'Tell me what issues you have found here?', then rejected with 'Tell me about issues', then a typed 'why do
// you keep asking' - and each answer came back with the same ask attached, the last close held as a prose decision. The
// newest ask the USER settled (an answer or their rejection; a hook's denial decided nothing) is read: an option label
// picked closes it; Other text, the text given with a rejection, or the one typed message after it is the input, and a
// question there means the turn answers it and ends - the ask comes back when a later message picks, approves or says go
// on. Returns { text, fromRow (rows back from the newest), kind: 'other' | 'rejected' | 'typed', askText } or null.
// `guard-stop-contract:question` in ALFRED_CODE_HOOKS_OFF switches it off.
const INFO_OPEN_RE = /^\s*(?:(?:please\s+)?(?:can|could)\s+you\s+)?(?:show|list|explain|describe|summari[sz]e|tell me|give me|walk me through|what|which|how|why|where|who)\b/i;
const REJECTED_SAID_RE = /\btool use was rejected\b[\s\S]*?the user said:[ \t]*\n([\s\S]*)$/i;
// the harness's own words in the said-slot carry no question of the user's: the 'clarify' button, a bare deny
const HARNESS_SAID_RE = /^\s*(?:Denied by user\b|The user wants to clarify these questions\b)/i;
function isQuestionInput(text: unknown) {
  const t = String(text || '').replace(/\n\s*Note: The user's next message[\s\S]*$/i, '').trim();
  const last = t.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  if (!last) return false;
  const info = INFO_OPEN_RE.test(last);
  if (REQUEST_QUESTION_RE.test(last) && !info) return false;
  return info || askedQuestion(t);
}
function askAnswerValues(r: { block: Block, row: Row, at: number }) {
  const result: unknown = r.row.toolUseResult;
  const answers = result && typeof result === 'object' && 'answers' in result ? result.answers : undefined;
  if (answers && typeof answers === 'object') return Object.values(answers).map((a) => String(a));
  return [...resultText(r.block).matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)].map((m) => m[2] ?? '');
}
function userQuestion() {
  try {
    if (partOff('guard-stop-contract', 'question')) return null;
    return walkBack(() => {
      let n = 0;
      let newer: Row | null = null;
      let typedAt: { text: string, at: number } | null = null;
      let typedCount = 0;
      const results = new Map<string, { block: Block, row: Row, at: number }>();
      return (o) => {
        const at = n++;
        const next = newer;
        newer = o;
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, { block: b, row: o, at });
          if (typedMessage(o, next) && !/^\s*Stop hook feedback:/.test(rowText(o))) {
            // a second typed message since the ask: the conversation moved on, the ask is no longer the open one
            if (++typedCount > 1) return null;
            typedAt = { text: rowText(o), at };
          }
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
          const r = results.get(b.id);
          if (!r) continue;
          const text = resultText(r.block);
          if (r.block.is_error === true && !answersAsk(r.block)) continue;   // a hook's denial, or the user's No on a hook's ask, decided nothing
          const questions = (b.input && Array.isArray(b.input.questions)) ? b.input.questions : [];
          const askText = String((questions[0] && questions[0].question) || '');
          let input = null;
          if (/\btool use was rejected\b|^\s*The user (?:declined|chose not) to answer/i.test(text)) {
            const said = ((REJECTED_SAID_RE.exec(text) || [])[1] || '').trim();
            input = typedAt ? { ...typedAt, kind: 'typed' }
              : said && !HARNESS_SAID_RE.test(said) ? { text: said, at: r.at, kind: 'rejected' } : null;
          } else {
            const labels = new Set(questions.flatMap((q: { options?: Array<{ label?: unknown } | null> } | null) => ((q && q.options) || []).map((x) => String((x && x.label) || '').trim())));
            const isLabel = (a: string) => labels.has(a.trim()) || a.split(/,\s*/).every((part) => labels.has(part.trim()));
            const free = askAnswerValues(r).find((a) => !isLabel(a));
            if (free === undefined) return null;   // an option picked: the decision is made
            // Other text that is no question (an instruction) settles the ask too: a question typed after it has no ask open
            // (final review Important 1, scenario D). After an Other QUESTION the ask is still open, and a typed one is the input.
            if (typedAt && !isQuestionInput(free)) return null;
            input = typedAt ? { ...typedAt, kind: 'typed' } : { text: free, at: r.at, kind: 'other' };
          }
          if (!input || !isQuestionInput(input.text)) return null;
          return { text: input.text.trim(), fromRow: input.at, kind: input.kind, askText };
        }
        return undefined;
      };
    }, null);
  } catch { return null; }
}

// --- read the transcript tail (last ~512KB) and pull the last assistant message ---
// A last row bigger than the window (a huge Write input) leaves only a partial line, so an empty
// read retries once over 8MB rather than reporting no message.
function lastAssistantMessage(tail = 512 * 1024): AssistantRow | null {
  try {
    const p = payload.transcript_path;
    if (!p) return null;
    const { text, start } = readTail(p, tail);
    const lines = text.split('\n');
    let last = null;
    // The context figure comes from the last REAL model call: a `<synthetic>` row (an interrupt, an
    // API error) carries zero usage and would read a hot session as empty.
    let contextUsage: Usage | null = null;
    for (const line of lines) {
      // A compaction boundary drops the context read so far: the usage above it is the pre-compaction context
      // (audit 2026-10-10 C08) - unknown until the next real model call lands.
      if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { contextUsage = null; continue; }
      if (!line.includes('"assistant"')) continue;
      try {
        const o = JSON.parse(line);
        if (o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) continue;
        if (o.message.usage && o.message.model !== '<synthetic>') contextUsage = o.message.usage;
        // One logical assistant turn is written as SEVERAL jsonl lines sharing one message.id
        // (a thinking line, then the text line). Taking the last line as the whole message made
        // the hook read an empty-text or tool_use-only fragment and pass silently - measured: 6
        // sessions where an offline replay of this same hook blocks the turn the live run let
        // through, stalls of 15-74 minutes. Merge every line carrying the same id.
        const id = o.message.id;
        if (last && id && last.message.id === id) {
          last.message.content = last.message.content.concat(o.message.content);
          if (o.message.usage) last.message.usage = o.message.usage;
        } else {
          last = { ...o, message: { ...o.message, content: o.message.content.slice() } };
        }
      } catch { /* partial first line of the tail window - skip */ }
    }
    if (!last) return start > 0 && tail < 8 * 1024 * 1024 ? lastAssistantMessage(8 * 1024 * 1024) : null;
    last.contextUsage = contextUsage;
    return last;
  } catch (err) {
    breadcrumb(`transcript read failed: ${err && messageOf(err)}`);
    return null;
  }
}

// Did the user JUST answer an AskUserQuestion, or decline one with 'clarify'? Three separate
// measured defects share this one blind spot, and all three are this hook demanding a tool-shaped
// ask for a decision the tool had already settled:
//   1. the acknowledgement of an answer given 3.9 SECONDS earlier was blocked; the user went
//      silent for 1h32m and quit with the work still refused;
//   2. a close restating a choice the user made 21 seconds earlier was blocked, and the forced
//      re-ask REVERSED that choice;
//   3. after an ask is declined with 'clarify' the harness itself instructs prose - and this hook
//      blocked it, deadlocking the turn (0 steps executed, 532.0k wasted, a manual redo 2h26m later).
// Deliberately fail-OPEN: for a gate with a measured false-positive problem, missing one real block is far cheaper
// than manufacturing another. 'Just' is counted in CALLS, never bytes (audit 2026-10-10, session bc2fa83e: one Bash
// call between the answer and the close pushed the answer ~10.6KB back, past the 8KB tail this read, and a close
// restating a decision answered 4.4s earlier was blocked): rows are walked back from the newest, an answer with at
// most JUST_ANSWERED_CALLS tool calls after it counts, and the turn's typed prompt ends the walk. Both answer
// wordings count - a picked option ('Your questions have been answered:') and a free-text one ('The user answered:',
// 7 of 12 answers in session 4f1c2ebb, whose acknowledgement was blocked 4s after it).
const JUST_ANSWERED_CALLS = 3;
const ANSWER_RESULT_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)|\btool use was rejected\b/i;
function resultText(b: Block | null | undefined): string {
  const c = b && b.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('') : '';
}
function rowText(o: Row | null | undefined): string {
  const c = o && o.message && o.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && b.type === 'text' && b.text) || '').join('\n') : '';
}
// A MESSAGE the user typed, for typedTurnsBeforeThisReply - a turn boundary is not always one: a harness row (a task
// notice, a command's output, a seat's hand-back - hook-prelude.mts harnessPrompt), an interrupt marker, and a built-in
// local command (/exit, /model, /reload-plugins), whose row the command's own output row follows, reach the model as no
// request (hooks review 2026-10-16: 42 'more than one message' notes in two weeks, none over two typed messages; 25
// still fired after the live-branch fix). Declared here, above the top-level branches that call it.
const INTERRUPT_ROW_RE = /^\s*\[Request interrupted by user/;
const LOCAL_OUTPUT_RE = /^\s*<local-command-(?:stdout|stderr)>/;
// the command's output row: a `system` row of subtype `local_command` (/reload-plugins), or a user row (/exit, /model)
const localOutput = (n: Row | null | undefined) => !!n && (n.subtype === 'local_command' || LOCAL_OUTPUT_RE.test(n.message ? rowText(n) : String(n.content || '')));
function typedMessage(o: Row, next: Row | null | undefined): boolean {
  if (!isTypedTurn(o)) return false;
  const t = rowText(o);
  if (harnessPrompt(t) || INTERRUPT_ROW_RE.test(t)) return false;
  return !(/^\s*<command-name>/.test(t) && localOutput(next));
}
// The transcript's rows, NEWEST first, from a 256KB tail widened once to 8MB when the walk has not settled. Each pass
// takes a fresh visitor from `start()`; a visitor returns undefined to keep walking and anything else to answer.
function walkBack<T>(start: () => (o: Row) => T | undefined, fallback: T): T {
  const p = payload.transcript_path;
  if (!p) return fallback;
  const size = fs.statSync(p).size;
  for (const span of [256 * 1024, 8 * 1024 * 1024]) {
    const from = Math.max(0, size - span);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - from);
    try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    if (from > 0) lines.shift();   // cut mid-row
    const visit = start();
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawRow = lines[i] ?? '';
      if (!rawRow.trim()) continue;
      let o;
      try { o = JSON.parse(rawRow); } catch { continue; }
      const v = visit(o);
      if (v !== undefined) return v;
    }
    if (from === 0) break;
  }
  return fallback;
}

// --- the scoring backstop (mode-output-scoring, spec 5.9) ----------------------------------------------
// What the cycle owes a grade for, read in ONE walk back to the row that opened it: the newest row the user typed (no
// harness prompt, compaction summary or sibling hook's `Stop hook feedback:` row). The evidence triggers: T1 a draft the
// loop wrote in this session's scoring folder (on, or the cycle stacked); T2 a plan file under the docs root's
// work/plans/ (on, designer-plan listed); T3 a findings-file verdict or a diagnoser seat that settled (on, root-cause
// listed) - neither where a draft was written, T2 not where a plan reader ran or the loop released that target; T4 the
// cycle stacked /mode-output-scoring. A `Scored:` line after the newest trigger clears it only when a rounds.log the
// script wrote holds a release or a final since the cycle opened (R34). Returns the owed trigger's words or null, the
// cycle's key, and whether the receipt was there but unbacked.
const SCORED_RE = /(?:^|\n)\s*\**Scored\**:\s*\d+\/100/;
const DIAGNOSER_RE = /(?:^|:)issue-diagnoser-(?:ci|runtime)$/;
// a plan file under work/plans/: the folder's own Markdown, `<feature>/<feature>.md`
const PLAN_FILE_RE = /^([^/]+)\/\1\.md$/i;
// A typed stack naming habits-adjust-agents-md grades nothing (mode-output-scoring SKILL.md), so it owes no T4 (sc-8): the
// slash form, a `<command-name>` row, or the bare name after a usage word - the shape of hook-prelude.mts STACK_RE.
const ADJUST_STACK_RE = /(?:^|[\s(>])(?:\/(?:alfred-code:)?|(?:using|with|via|run|stack|through)\s+(?:the\s+)?)habits-adjust-agents-md(?=[\s.,;:)!?<]|$)/i;
// a placeholder in bold or backticks (`Cause: **<pending>**`) is no verdict either (final review 2)
const VERDICT_RE = /^\s*Cause:\s*[*_`]*(?!<pending>)[^\s*_`]/m;
// The verdict lines an edit adds: a Cause line already in old_string is the stamp being kept, not a new verdict.
const addsVerdict = (next: unknown, prev: unknown) => {
  const kept = new Set(String(prev || '').split('\n').map((l) => l.trim()));
  return String(next || '').split('\n').some((l) => VERDICT_RE.test(l) && !kept.has(l.trim()));
};
const SCORING_TRIGGERS = {
  T1: 'a scoring draft was written',
  T2: 'a plan file was written under work/plans/',
  T3: 'a root-cause verdict was written or a diagnoser seat reported',
  T4: 'the request stacked /mode-output-scoring',
};
function scoringOwed(state: ScoringState, pre: Prelude, root: string) {
  const layout = require('./layout.mts') as typeof import('./layout.mts');
  const fwd = (p: unknown) => String(p || '').replace(/\\/g, '/');
  const own = `/state/sessions/scoring/${pre.safeSession(payload.session_id)}/`;
  const plans = path.resolve(root, layout.docsRoot(), 'work', 'plans') + path.sep;
  const diagnoses = path.resolve(root, layout.docsRoot(), 'work', 'diagnoses') + path.sep;
  const under = (p: unknown, dir: string) => path.resolve(root, fwd(p)).startsWith(dir);
  const found = walkBack(() => {
    // n counts content blocks newest first, so a smaller n is later; the close itself is n = 0
    const seen: { t1: number | null, t2: Array<{ n: number, file: string }>, t3: number | null, seat: number | null, receipt: number | null, planRead: boolean, stacked: boolean } = { t1: null, t2: [], t3: null, seat: null, receipt: null, planRead: false, stacked: false };
    let n = 0;
    let next: Row | null = null;
    return (o) => {
      const row = next;
      next = o;
      if (!o || !o.message) return undefined;
      const c = o.message.content;
      if (o.type === 'assistant' && Array.isArray(c)) {
        for (let i = c.length - 1; i >= 0; i -= 1) {
          const b = c[i];
          n += 1;
          if (!b) continue;
          if (b.type === 'text' && seen.receipt === null && SCORED_RE.test(String(b.text || ''))) seen.receipt = n;
          if (b.type !== 'tool_use') continue;
          const input = b.input || {};
          if (b.name === 'Write' && seen.t1 === null && fwd(input.file_path).includes(own) && fwd(input.file_path).endsWith('.draft.md')) seen.t1 = n;
          if (!state.on) continue;
          // a plan is `<feature>/<feature>.md` (habits-plan-writing): a flat file beside it, a progress ledger, is no plan (triage 6d)
          if (b.name === 'Write' && under(input.file_path, plans) && PLAN_FILE_RE.test(fwd(path.relative(plans, path.resolve(root, fwd(input.file_path)))))) seen.t2.push({ n, file: path.resolve(root, fwd(input.file_path)) });
          if (seen.t3 === null && ['Write', 'Edit', 'MultiEdit'].includes(b.name) && under(input.file_path, diagnoses)) {
            const pairs: Array<[unknown, unknown]> = b.name === 'Write' ? [[input.content, '']] : b.name === 'Edit' ? [[input.new_string, input.old_string]] : (Array.isArray(input.edits) ? input.edits : []).map((e: { new_string?: unknown, old_string?: unknown } | null): [unknown, unknown] => [e && e.new_string, e && e.old_string]);
            if (pairs.some(([next, prev]: [unknown, unknown]) => addsVerdict(next, prev))) seen.t3 = n;
          }
          if (seen.seat === null && (b.name === 'Agent' || b.name === 'Task') && DIAGNOSER_RE.test(String(input.subagent_type || ''))) seen.seat = n;
          if (b.name === 'Skill' && pre.producerMarks(JSON.stringify({ type: 'assistant', message: { content: [b] } }), pre.PLAN_READERS).length) seen.planRead = true;
        }
        return undefined;
      }
      if (o.type !== 'user') return undefined;
      n += 1;
      const text = rowText(o);
      // a mode command (`/alfred-code:mode:scoring off`) switches and starts nothing: no stack (spec section 4)
      const flagOnly = Boolean(modeFlagsOf(text).flagOnly);
      if (text.includes('<command-name>')) {
        const marks = pre.producerMarks(JSON.stringify(o));
        if (pre.SCORING_SKILLS.some((n) => marks.includes(n)) && !flagOnly) seen.stacked = true;
        if (marks.some((m) => pre.PLAN_READERS.includes(m))) seen.planRead = true;
      }
      if (o.isCompactSummary || !typedMessage(o, row) || /^\s*Stop hook feedback:/.test(text)) return undefined;
      // the opening row: its uuid, else its timestamp, else the row's own hash keys the cycle
      const key = o.uuid || o.timestamp || `${payload.transcript_path}#${crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex')}`;
      const stacked = !ADJUST_STACK_RE.test(text) && (seen.stacked || (!flagOnly && pre.stackNamed(text)));
      return { ...seen, open: n, at: Date.parse(o.timestamp || ''), key: String(key), stacked };
    };
  }, null);
  if (!found) {
    // only while the scoring is on: off, the backstop judges nothing whatever the transcript holds (sc-11)
    if (state.on) ledgerRow({ tool: '', mode: 'probe', kind: 'scoring-cycle-unread', reason: 'probe: no typed prompt in the transcript - the scoring backstop judged nothing' });
    return { owed: null, cycle: null };
  }
  // the scoring's own folders: this session's, and the SELF route's (R29); a log written before the cycle opened is
  // another cycle's (2s slack for a coarse mtime)
  const base = layout.statePath(root, 'sessions', 'scoring');
  const logs = (folder: string) => {
    try { return fs.readdirSync(path.join(base, folder)).map((slug) => path.join(base, folder, slug, 'rounds.log')).filter((f) => fs.existsSync(f)); } catch { return []; }
  };
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const ownLogs = logs(pre.safeSession(payload.session_id));
  const triggers: Array<[keyof typeof SCORING_TRIGGERS, number]> = [];
  if (found.t1 !== null && (state.on || found.stacked)) triggers.push(['T1', found.t1]);
  if (found.t1 === null && state.on && state.outputs.includes('designer-plan') && !found.planRead && found.t2.length) {
    const released = new Set();
    for (const f of ownLogs) {
      const t = read(f);
      const target = /^target:\s*(.+)$/m.exec(t);
      if (target && /^released\b/m.test(t)) released.add(path.resolve(root, fwd((target[1] ?? '').trim())));
    }
    const plan = found.t2.find((w) => !released.has(w.file));
    if (plan) triggers.push(['T2', plan.n]);
  }
  // a root-cause this session already released (or kept withheld) is not owed again by a later stamp or close-out
  // write to the findings file (final review 2); a diagnoser seat's new report still is
  const causeSettled = ownLogs.some((f) => { const t = read(f); return /^output: root-cause$/m.test(t) && /^(?:released|final)\b/m.test(t); });
  if (found.t1 === null && state.on && state.outputs.includes('root-cause')) {
    if (found.t3 !== null && !causeSettled) triggers.push(['T3', found.t3]);
    if (found.seat !== null && !seatLive(DIAGNOSER_RE)) triggers.push(['T3', found.seat]);
  }
  if (found.stacked) triggers.push(['T4', found.open]);
  if (!triggers.length) return { owed: null, cycle: found.key };
  const [name, at] = triggers.reduce((a, b) => (b[1] < a[1] ? b : a));
  const receipt = SCORED_RE.test(typeof payload.last_assistant_message === 'string' ? payload.last_assistant_message : '') ? 0 : found.receipt;
  if (receipt === null || receipt >= at) return { owed: SCORING_TRIGGERS[name], cycle: found.key };
  let selfLogs: string[] = [];
  try { selfLogs = fs.readdirSync(base).filter((d) => /^self-/.test(d)).flatMap(logs); } catch { /* no scoring folder yet */ }
  const backed = [...ownLogs, ...selfLogs].some((f) => {
    try { if (Number.isFinite(found.at) && fs.statSync(f).mtimeMs < found.at - 2000) return false; } catch { return false; }
    // `asked` is next's own line too: a withheld output waiting on the continue ask printed its Scored line (final review 3)
    return /^(?:released|final|asked)\b/m.test(read(f));
  });
  return backed ? { owed: null, cycle: found.key } : { owed: SCORING_TRIGGERS[name], cycle: found.key, unbacked: true };
}

function askJustAnswered() {
  try {
    return walkBack(() => {
      let calls = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'assistant') {
          if (Array.isArray(c)) calls += c.filter((b) => b && b.type === 'tool_use').length;
          return calls > JUST_ANSWERED_CALLS ? false : undefined;
        }
        if (o.type !== 'user') return undefined;
        if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && answersAsk(b))) return true;
        // a Stop hook's own feedback row is the harness speaking, not the user's next turn
        if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Were this turn's two newest AskUserQuestion calls both refused by a HOOK - an error result that is no answer and no
// user rejection (ANSWER_RESULT_RE), or the user's No on a hook's own `ask` (declinedHookAsk)? One refusal is a fixable ask the model resends; two mean it cannot ask, so the
// prose-ask hold lets the prose close stand (usage audit 2026-11-03 U06). Read by that hold alone.
function askRefusedThisTurn() {
  try {
    return walkBack(() => {
      const results = new Map<string, Block>();
      let refused = 0;
      return (o) => {
        if (!o || !o.message) return undefined;
        const c = o.message.content;
        if (o.type === 'user') {
          if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result' && b.tool_use_id) results.set(b.tool_use_id, b);
          if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
          return undefined;
        }
        if (o.type !== 'assistant' || !Array.isArray(c)) return undefined;
        for (const b of [...c].reverse()) {
          if (!b || b.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
          const r = results.get(b.id);
          if (!r || r.is_error !== true || answersAsk(r)) return false;
          if (++refused >= 2) return true;
        }
        return undefined;
      };
    }, false);
  } catch {
    return false;
  }
}

// Did an AskUserQuestion THIS turn put the fresh-session choice, and get answered? One home, fresh-session.mts, shared
// with guard-fresh-session-start.js (audit 2026-10-08: the phase Skill call after an answered stop ask was denied with
// the same question). The stand-in of an install without the engine answers no.
function freshAskAnsweredThisTurn() {
  return typeof fresh.freshAskAnsweredThisTurn === 'function' ? fresh.freshAskAnsweredThisTurn() : false;
}
// Did the user PICK the fresh-session option in this turn? The done-close branch passes the close that answer asks for
// - the paste-ready resume block over 'Nothing is committed or pushed' (audit 2026-10-10 C15, 69dbed46: blocked, the
// resume block forced out again at 132.4k). An ask that only OFFERED the option, answered another way, is no such pick.
const FRESH_PICK_RE = /"="[^"\n]*\b(?:fresh session|new session|fresh chat)\b/i;
function freshPickedThisTurn() {
  try {
    return walkBack(() => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && FRESH_PICK_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}
// THE RESUME BLOCK (the user's ruling, 2026-10-15): a close after the user picked the fresh-session hand-off told them to
// 'type /clear, then paste the resume block above' with no block anywhere on screen. So that close must carry what to
// paste in a fenced block, which copies whole. The pick is a hand-off label (resume / start / continue ... in a fresh or
// new session), never a setting that merely names one ('Offer a fresh session', the install walk's trigger answer).
const RESUME_PICK_RE = /"="\s*(?:resume|start|continue|run|open|move|hand)\b[^"\n]*\b(?:fresh|new) (?:session|chat)\b/i;
function resumePickedThisTurn() {
  try {
    return walkBack(() => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && RESUME_PICK_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}
// A text that POINTS at a resume block 'above' (the 2026-10-17 usage audit: task-solve's compaction ask said 'the
// paste-ready block above', no block was on screen, and the close after the pick printed none). The block is printed
// AFTER the pick (the ruling above), so an ask's pointer is rewritten to say so, and a close that points at one is held
// like a pick when nothing since the user's last typed turn carries a fence.
const RESUME_ABOVE_RE = /\b(?:paste(?:-ready)?|resume)\s+(?:block|command|prompt)\s+above\b|\bpaste\b[^.;:\n]{0,40}\b(?:block|command|prompt)\s+above\b/i;
const ASK_ABOVE_RE = /\b(?:the\s+)?(?:(?:paste(?:-ready)?|resume)\s+)?(?:block|command|prompt)\s+above\b/gi;
function fencedPasteShown(t: unknown) {
  const re = /(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\1/g;
  for (let m = re.exec(String(t || '')); m; m = re.exec(String(t || ''))) if ((m[2] ?? '').trim()) return true;
  return false;
}
// No transcript to read this turn (none named, or gone): the transcript-backed exemptions cannot see an answer or a pick,
// so the two that have a text form - a `Deferred by you:` line, the resume hand-off - take the close at its word.
function turnUnread() {
  const p = payload.transcript_path;
  if (!p) return true;
  try { fs.statSync(p); return false; } catch { return true; }
}
// The resume hand-off's own words: `/clear`, or a fresh or new session or chat to paste the block into.
const RESUME_HANDOFF_RE = /\/clear\b|\b(?:fresh|new) (?:session|chat|conversation)\b/i;

// --- a close in another language (retune 3.7.1) --------------------------------------------
// The share of a text's letters in the Latin script, over prose only: fenced blocks, code spans, links and paths are
// dropped first, since a path or an identifier is Latin in any reply language. Under 40 letters there is no reading
// (null). Below NEUTRAL_LATIN_SHARE the close is read on its neutral signals alone - 0.7 mirrors the prelude's 30% rule.
const NEUTRAL_LATIN_SHARE = 0.7;
function latinShare(text: unknown) {
  const prose = String(text || '').replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
    .replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, ' ').replace(/(?:[\w.~-]*[/\\])+[\w.-]+/g, ' ');
  const letters = prose.match(/\p{L}/gu) || [];
  if (letters.length < 40) return null;
  return letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length;
}
// The fixed close labels (alfred-interaction.md keeps them English in any reply language), bold or list-marked.
const LABEL_HEAD = String.raw`^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+|\|[ \t]*)?(?:\*\*|__)?`;
const LABEL_TAIL = String.raw`(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*`;
const RESULT_LABEL_RE = new RegExp(String.raw`${LABEL_HEAD}Result${LABEL_TAIL}\S`, 'im');
// `Not run:` / `Left for you:` with a value that is not `none` (mode-auto-run's close: `Left for you: ... | none`).
const OWED_LABEL_RE = new RegExp(String.raw`${LABEL_HEAD}(?:Not run|Left for you)${LABEL_TAIL}(?![*_]*(?:none|nothing|n/?a|-)[*_.]*[ \t]*$)\S`, 'im');
// task-solve's `Progress:  <N> of <M> steps` (an `N/M` spelling too) - the one piece of run state that is all digits.
const PROGRESS_RE = new RegExp(String.raw`${LABEL_HEAD}Progress${LABEL_TAIL}(\d+)\s*(?:of|/)\s*(\d+)`, 'im');
function progressOf(text: unknown) {
  const m = String(text || '').match(PROGRESS_RE);
  if (!m) return null;
  const n = Number(m[1]), total = Number(m[2]);
  return total > 0 && n <= total ? { n, m: total } : null;
}
// 'Deferred by you:' (the pinned contract with validate's close): the line names an item the user deferred through an
// ask, so it is nothing owed - but only when an ask answered in THIS turn carries a deferral in its ANSWER (a picked
// option's `"="...` part or a free-text answer), so a line the model writes on its own authority is judged as written.
const DEFERRED_BY_YOU_LINE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?Deferred by you(?:\*\*|__)?:/i;
const DEFERRED_BY_YOU_RE = new RegExp(DEFERRED_BY_YOU_LINE_RE.source, 'im');
const DEFER_WORD = String.raw`\b(?:defer\w*|later|postpone\w*|not now|park\w*|leave (?:it|that|them|as is)|hold off|skip\w*)\b`;
const DEFER_ANSWER_RE = new RegExp(String.raw`"="[^"\n]*${DEFER_WORD}|^\s*The user answered:[^\n]*${DEFER_WORD}`, 'i');
// A close handing the user a NEW action to run and report back on ('Run the pull, then tell me when it's done'), which
// an ask answered just before it did not settle (audit 2026-10-11 SD10, d9035363). A wait on a decision the answer
// already made ('tell me when you want it pushed') is not one.
const USER_RUN = String.raw`(?:run|pull|install|restart|rebuild|reload|re-?run|test|try|execute|apply|deploy|sync)`;
const USER_RUN_WAIT_RE = new RegExp(String.raw`(?:^|[.!;:]\s+|\n\s*)(?:please\s+|just\s+)?${USER_RUN}\b[^.\n]{0,120}\b(?:then|and)\s+(?:tell|let) me\b`
  + String.raw`|\b(?:tell|let) me (?:know )?(?:when|once|after) (?:it|that|this|they|the [\w-]+)(?:'s| is| are| has| have)? (?:done|finished|complete[d]?|through|passed|working)\b`
  + String.raw`|\bonce you(?:'ve| have)? (?:ran|run|pulled|installed|restarted|rebuilt|re-?run|tested|tried|applied|executed|deployed|synced)\b`, 'i');
// The assistant's chat text since the user's last typed turn - what the user could read before an ask lands.
function shownSinceTyped() {
  try {
    return walkBack(() => {
      const texts: string[] = [];
      return (o) => {
        if (!o || !o.message) return undefined;
        if (o.type === 'assistant') { const c = o.message.content; if (Array.isArray(c)) for (const b of c) if (b && b.type === 'text' && b.text) texts.push(b.text); return undefined; }
        if (o.type === 'user' && isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return texts.join('\n');
        return undefined;
      };
    }, null);
  } catch { return null; }
}
// An ask that asks to APPROVE, post, file, send or execute something, and the thing it names (audit 2026-10-11, session
// 2ca8e8ee: 'The staged plan is ready ... Execute it stage by stage?' with no text block since the prompt, and 'Post this
// simplified comment ... as shown' after the user's edit request - both approved blind).
// The finding's own shapes - approve, as shown, is ready, post / file / publish / send this - never a bare action
// ('Run it?' approves a step, not a text the user must read).
// Audit 2026-10-20 C45: a referent counts too - 'Apply the diff above', 'the AGENTS.md fixes shown above' - since rewording
// 'as shown' into it passed the blind approval it had just been denied (e31af926, e43969a7); and 'send it back to the build'
// is a review verdict, never a send-this approval (fabea019).
const APPROVAL_ASK_RE = /\b(?:approve|as shown|shown above|(?:is|are) ready|(?:post|file|publish|send) (?:this|these|it|them|the (?:above |drafted |simplified |new )?(?:comment|draft|message|reply|description|summary|note|email|post))\b(?!\s+back\b)|(?:the|this|these|those) (?:[\w.-]+ ){0,3}?(?:diff|patch|changes|edits|fixes|plan|draft|comment|message|reply|wording|stages) above\b)/i;
// TYPE IT INTO OTHER (the ask branch's check 8). A picked option returns only its LABEL (observed 3 of 3, audit 2026-10-10
// C26, ecea6d56: 'Paste ids in Other (Recommended)' came back as the bare label three times, and the ids belonged to a
// customer nobody could reach). A typed value is asked in plain prose that ends the turn. Lint check 61 runs this same
// literal over every ask template's options (scripts/lint-skills.mts hookOtherRe reads it from this line, so keep it one
// literal on one line): the stack's own templates taught 'say what changes in Other' and every flow paid one denied round
// trip per run (audit 2026-10-20 C01, fabea019, 7c1af769).
const OTHER_RE = /\b(?:in|into|via|through|using) (?:the )?['‘’]?Other\b|\btype (?:it|them|\w+) (?:in|into)\b[^.]{0,20}\bOther\b/;
// The things an approval names, plurals included (audit 2026-11-03 U04, 1e53bc45: 'the 2 drafts' named none, so the noun
// came from a later clause - 'the proposed ... description' - and an ask over drafts the chat showed was denied twice;
// 75b9108a: 'groups' named none, so 'Commit the five groups above' passed over a chat that showed no group).
const SUBJECT_NOUN = String.raw`(?:plan|comment|draft|message|description|ticket|issue|change|diff|stage|spec|design|report|wording|version|email|note|edit|post|group|commit)s?|patch(?:es)?|repl(?:y|ies)|summar(?:y|ies)`;
const SUBJECT_PHRASE = String.raw`\b(?:this|these|the|that|those|all|both|each|my|your|our)\s+(?:[\w.-]+\s+){0,3}?(${SUBJECT_NOUN})\b`;
const SHOWN_MIN = 200;
// 'above' as a pointer at earlier text: after a noun phrase ('the five groups above', 'the drafts shown above') or 'as
// noted' - never a comparison ('above zero', 'above what the docs allow', 'above-average', 'above or below'), 'above 5' or
// 'above the line' (the review of 2026-11-03: every 'above' had read as a pointer, a shipped template's among them).
const POINTER_ABOVE_RE = /\b(?:(?:the|these|those|this|that|all|each|both|every)\s+(?:[\w.-]+\s+){1,4}?|as\s+(?:noted|stated|shown|listed|described|mentioned|discussed|written|printed|quoted|said)\s+)above\b(?!-|\s+(?:the|a|an|this|that|these|those|it|its|them|their|our|your|my|all|any|or|and|what|zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred|average|normal|expected|\d)\b)/i;
// A pointer at the asks just answered or at this ask's own options shows the user nothing new to read.
const ASKED_HEAD_RE = /^(?:questions?|answers?|options?|choices?|asks?)$/i;
const POINTER_VERB_RE = /\s+(?:shown|listed|printed|written|quoted|described|drafted|proposed)\s*$/i;
// Text the ask QUOTES - a fenced block, a code span, double or curly quotes, or single quotes whose opening one follows no
// letter (an apostrophe inside 'it's' stays in the span).
const QUOTED_RE = /```[\s\S]*?```|`[^`\n]+`|"[^"\n]+"|“[^”\n]+”|‘[^’\n]+’|(?<![\w'])'(?:[^'\n]|'(?=\w))+'(?!\w)/g;
const stemOf = (w: unknown) => String(w).toLowerCase().replace(/ies$/, 'y').replace(/(?<=(?:s|x|ch|sh))es$/, '').replace(/s$/, '');
// The nearest phrase a pronoun or 'as shown' points back at - never one after a preposition ('sub-tasks of the parent
// ticket' places the drafts, it is not what is approved).
const lastPhrase = (t: unknown) => {
  let noun: string | null = null;
  const s = String(t);
  for (const m of s.matchAll(new RegExp(SUBJECT_PHRASE, 'gi')))
    if (!/\b(?:of|in|into|to|for|from|on|onto|with|under|at|by|about|after|before|than|under)\s+$/i.test(s.slice(0, m.index))) noun = m[1] ?? null;
  return noun;
};
const clauseStart = (t: string, at: number, commas?: boolean) => { let s = 0; for (const m of t.slice(0, at).matchAll(commas ? /[.?!;:\n,(]|\s-\s/g : /[.?!;:\n]|\s-\s/g)) s = m.index + m[0].length; return s; };
// A verb addressed to the user or said by the assistant - an imperative opening its clause, or one after 'I' / 'we' /
// 'you', a modal asking it, 'please', 'then', 'to' - is an approval; 'the page may send it differently' is a symptom (b2aa04d4).
function addressed(t: string, at: number) {
  const lead = t.slice(clauseStart(t, at, true), at).trim().toLowerCase();
  return lead === '' || /\b(?:please|then|and|or|now|so|i|i'll|i'd|we|we'll|let's|you|to)$/.test(lead)
    || /\b(?:i|we|you)\s+(?:will|can|could|should|would|shall|may|might)$/.test(lead) || /\b(?:shall|should|can|could|may|do)\s+(?:i|we)$/.test(lead);
}
// The thing an approval names, from the approval verb's OWN object (U04): after 'approve' / 'post ...', or before 'as
// shown' / 'shown above' / 'is ready' / '<the thing> above' in the same clause; a pronoun object ('posting them as
// shown') takes the nearest thing named before it. { noun } or null when the text holds no addressed approval.
function approvalSubject(t: string): Subject | null {
  for (const m of t.matchAll(new RegExp(APPROVAL_ASK_RE.source, 'gi'))) {
    const word = m[0].toLowerCase();
    if (/^(?:approve|post|file|publish|send)\b/.test(word)) {
      if (!addressed(t, m.index)) continue;
      const after = t.slice(m.index + (/^\w+/.exec(m[0])?.[0] ?? '').length);
      const end = after.search(/[.?!;:\n]/);
      const rest = end < 0 ? after : after.slice(0, end);
      const obj = new RegExp(`^\\s+${SUBJECT_PHRASE}`, 'i').exec(rest);
      if (obj) return { noun: obj[1] ?? null, at: m.index };
      return { noun: /^\s+(?:it|them|this|these|that|those)\b/i.test(rest) || !rest.trim() ? lastPhrase(t.slice(0, m.index)) : null, at: m.index };
    }
    if (/^(?:as shown|shown above|(?:is|are) ready)$/.test(word)) {
      const start = clauseStart(t, m.index);
      return { noun: lastPhrase(t.slice(start, m.index)) || lastPhrase(t.slice(0, start)), at: m.index };
    }
    const head = /([\w-]+)\s+above$/i.exec(m[0]);
    return { noun: head && new RegExp(`^(?:${SUBJECT_NOUN})$`, 'i').test(head[1] ?? '') ? (head[1] ?? null) : null, at: m.index };
  }
  return null;
}
// A question pointing at something 'above' needs the chat to show it (U04, 75b9108a): the thing named right before the
// pointer, when it is one the list knows, else only the length. The resume-block pointer is check 14's.
function pointerSubject(t: unknown): Subject | null {
  const s = String(t).replace(ASK_ABOVE_RE, (x) => ' '.repeat(x.length));
  for (const m of s.matchAll(new RegExp(POINTER_ABOVE_RE.source, 'gi'))) {
    const at = m.index + m[0].toLowerCase().lastIndexOf('above');
    const head = /([\w-]+)$/.exec(s.slice(0, at).replace(POINTER_VERB_RE, '').trimEnd());
    if (head && ASKED_HEAD_RE.test(head[1] ?? '')) continue;
    return { noun: head && new RegExp(`^(?:${SUBJECT_NOUN})$`, 'i').test(head[1] ?? '') ? (head[1] ?? null) : null, pointer: true, at };
  }
  return null;
}
// Read on the QUESTION only: an 'Approve' option label is the solve-task approval stop, whose own contract prints the
// audited plan before it (and whose receipts are notes). A quote of three words or more that is no option's label and no
// pointer is the subject shown in the ask itself (U04, ce0b76e6: the comment line quoted whole was denied as unseen).
// Known ceiling (U04, measured on 1e53bc45 and b2aa04d4): the transcript is written asynchronously and lags the message in
// flight (code.claude.com/docs/en/hooks, transcript_path), so text the SAME message prints before its ask may not be on
// disk here: a would-be denial waits up to ASK_ROW_WAIT_MS for the ask's own row and judges again (card item 10,
// a field session: three denials of shown approvals); past that the denial says to re-send the ask unchanged, which the
// once-per-text marker passes.
function approvalOverNothingShown(questions: Array<AskQuestion | null>) {
  const raw = questions.map((q: AskQuestion | null) => String((q && q.question) || '')).join('\n');
  const labels = new Set(questions.flatMap((q: AskQuestion | null) => (q && Array.isArray(q.options) ? q.options : [])
    .map((o: { label?: unknown } | null) => String((o && o.label) || '').replace(/\s*\(Recommended\)/i, '').trim().toLowerCase())));
  const quotes = [...raw.matchAll(QUOTED_RE)];
  const text = quotes.reduce((s, m) => s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length), raw);
  const subject = approvalSubject(text) || pointerSubject(text);
  if (!subject) return null;
  const shows = (q: string) => { const s = q.replace(/^(?:```[^\n]*\n?|[`"“‘'])|(?:```|[`"”’'])$/g, '').trim(); return s.length >= 12 && s.split(/\s+/).length >= 3 && !/\b(?:above|below|shown|listed)\b/i.test(s) && !labels.has(s.toLowerCase()); };
  // Only a quote that IS the approval's object (the review of 2026-11-03: any code span anywhere passed 'Approve the plan?
  // Its last step is `git push`'): one inside the approval's own clause, or one its sentence only presents ('The line:
  // ...', at most three words beside it). Bounds are read on `text`, where every quote is blanked, so a stop inside one
  // splits nothing.
  const at = Number.isInteger(subject.at) ? subject.at : -1;
  const ownClause = (m: RegExpExecArray) => {
    if (at < 0) return false;
    const from = clauseStart(text, at, true);
    const stop = text.slice(at).search(/[.?!;:\n,(]|\s-\s/);
    return m.index >= from && m.index < (stop < 0 ? text.length : at + stop);
  };
  const presented = (m: RegExpExecArray) => {
    let from = 0;
    for (const x of text.slice(0, m.index).matchAll(/[.?!\n]/g)) from = x.index + 1;
    const stop = text.slice(m.index + m[0].length).search(/[.?!\n]/);
    const around = text.slice(from, stop < 0 ? text.length : m.index + m[0].length + stop);
    return around.split(/\s+/).filter((w) => /\w/.test(w)).length <= 3;
  };
  if (quotes.some((m) => shows(m[0]) && (ownClause(m) || presented(m)))) return null;
  const judge = (shown: string | null) => {
    if (shown === null) return null; // no typed turn to read back to: unknown, never a denial
    const verdict = { noun: subject.noun || null, shown: shown.trim().length, pointer: !!subject.pointer };
    if (verdict.shown < SHOWN_MIN) return verdict;
    return !subject.noun || new RegExp(`\\b${stemOf(subject.noun)}`, 'i').test(shown) ? null : verdict;
  };
  const verdict = judge(shownSinceTyped());
  // card item 10 (a field session): the message carrying this ask may not be on disk yet - wait for it, then judge again
  return verdict && ownAskWritten() ? judge(shownSinceTyped()) : verdict;
}
// How long a would-be blind-approval denial waits for the message in flight to reach the transcript (card item 10), and
// how often it looks.
const ASK_ROW_WAIT_MS = 1500;
const ASK_ROW_STEP_MS = 100;
// True once the message carrying this ask reaches the disk: a row holding the call's own tool_use id (every PreToolUse
// payload carries one). False when it was there already, when the payload names none, or when it does not come inside
// ASK_ROW_WAIT_MS.
function ownAskWritten() {
  const p = payload.transcript_path;
  if (!p) return false;
  const id = typeof payload.tool_use_id === 'string' && payload.tool_use_id ? JSON.stringify(payload.tool_use_id) : '';
  const sizeOf = () => { try { return fs.statSync(p).size; } catch { return -1; } };
  const holdsId = () => {
    try {
      const size = sizeOf();
      const from = Math.max(0, size - 256 * 1024);
      const buf = Buffer.alloc(size - from);
      const fd = fs.openSync(p, 'r');
      try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
      return buf.toString('utf8').includes(`"id":${id}`);
    } catch { return false; }
  };
  if (!id || holdsId()) return false;   // none to wait for, or already on disk: the first judgement read it
  for (const until = Date.now() + ASK_ROW_WAIT_MS; Date.now() < until;) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ASK_ROW_STEP_MS); } catch { return false; }
    if (holdsId()) return true;
  }
  return false;
}

function deferAnsweredThisTurn() {
  try {
    return walkBack(() => (o) => {
      if (!o || o.type !== 'user' || !o.message) return undefined;
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && ANSWER_RESULT_RE.test(resultText(b)) && DEFER_ANSWER_RE.test(resultText(b)))) return true;
      if (isTypedTurn(o) && !/^\s*Stop hook feedback:/.test(rowText(o))) return false;
      return undefined;
    }, false);
  } catch { return false; }
}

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
const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const ROTATE_RE = /\b(rotate|revoke|purge|scrub|regenerate)\b[^\n]{0,120}\b(credential|token|secret|key|dsn|password|api[- ]?key|history)\b/i;
// A third shape, and the one the two above could not see: the USER pastes the credential into
// chat. Measured on the single bundle in the audited collection that had to ship with NO
// transcript at all - a live API key entered that session by paste, the run's own closes were
// credential-free, and every branch of this hook passed. So the shape test runs over USER-role
// records too, not only over tool results: the guard covered every route the MODEL can take to a
// credential and none of the one route the USER takes. This is still turn-END detection; catching
// it at paste time would need a UserPromptSubmit wiring this hook does not have, and the exposure
// is already on disk by then either way - what matters is that the rotate ask happens at all.
// Only what the MODEL was sent counts. The CLI stores its own copy of every tool result beside the one
// it sends (`toolUseResult` - an Edit's whole `originalFile`, a Read's `file.content`), and that copy
// never reaches the model: pilot 3's guard-02 cells asked for rotation on a JWT the secret guard had
// kept out of context, found only in the Edit's `originalFile` (2 of 12 print finals replaced). A torn
// row - the tail window's first line, or one still being written - is judged up to the stored copy,
// which the CLI writes after `message`.
function visibleRow(line: string) {
  try {
    return JSON.stringify(JSON.parse(line), (k, v) => (k === 'toolUseResult' ? undefined : v));
  } catch {
    const at = line.indexOf('"toolUseResult"');
    return at < 0 ? line : line.slice(0, at);
  }
}
// The window is the whole session, the first read capped at its last 64MB: pilot 3's ecc guard-02 cells read the JWT
// 250-300KB before a print turn ended, outside the old 256KB tail (only the Edit's stored copy near the end had caught
// them). The read is INCREMENTAL (hooks review 2026-10-16: re-reading the 64MB tail was ~450 ms of a 561 ms Stop on a
// 114MB transcript, paid again by every Stop and every ask). One pass over the lines not scanned yet moves four
// positions - the newest shape a user-role row put in front of the model (`user`, with its row's key and call id; the
// state is `v: 2` since the id, an older file is scanned cold), the newest shape
// in any row (`any`), the newest rotate-ask block and the newest answer - kept as line numbers in a per-session state
// file beside the hook's log (`guard-stop-scan-*`, swept with its markers). The state is reused only for the same file
// (path and inode) at its scanned size or larger; a shrunk, replaced, torn or missing one is scanned cold. The row still
// being written is judged on every run and never cached.
const SCAN_COLD_BYTES = 64 * 1024 * 1024;
let SCAN: ScanInto | null = null;
function scanStateFile(p: string) {
  const sid = String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
  const tag = crypto.createHash('sha1').update(p).digest('hex').slice(0, 8);
  return path.join(envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-stop-scan-${sid}-${tag}.json`);
}
// Claude Code's own request records (`api-request`, `-shape` and `-blob` rows, which it skips when it rebuilds the
// conversation) re-state earlier rows: a shape, a block or an answer in one is no new event. A blob written after an
// answered rotate ask replayed the model's own earlier command and the ask came back (2026-11-17, one recorded session).
const REQUEST_RECORD_RE = /"type"\s*:\s*"api-request/;
function requestRecord(line: string) {
  if (!REQUEST_RECORD_RE.test(line)) return false;
  try { return String(JSON.parse(line).type).startsWith('api-request'); } catch { return false; }
}
// One row's effect on the four positions: a rotate-ask block, an answer after one (or naming rotation), a shape.
function scanRow(line: string, n: number, into: ScanInto) {
  if (requestRecord(line)) return;
  if (isRotateBlock(line)) into.block = n;
  if (ROTATE_ANSWER_RE.test(line) || (into.block >= 0 && ANY_ANSWER_RE.test(line))) into.answer = n;
  if (!SECRET_SHAPE.test(line)) return;
  const seen = visibleRow(line);
  if (!exposedShape(seen)) return;
  into.any = n;
  // USER-role rows: both the tool_results the model's own reads returned, and the user's own typed or pasted text. The
  // assistant's own text is judged separately, by ROTATE_RE.
  if (seen.includes('"tool_result"') || /"type"\s*:\s*"user"/.test(seen)) into.user = { at: n, key: crypto.createHash('sha1').update(line).digest('hex').slice(0, 16), id: (/"tool_use_id"\s*:\s*"([\w-]{1,128})"/.exec(line) || [])[1] || null };
}
function credentialScan() {
  if (SCAN) return SCAN;
  const empty: ScanInto = { user: null, any: -1, block: -1, answer: -1 };
  const p = payload.transcript_path;
  if (!p) return (SCAN = empty);
  try {
    const st = fs.statSync(p);
    const file = scanStateFile(p);
    let state: ScanState | null = null;
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (o && o.v === 2 && o.path === p && o.ino === st.ino && Number.isInteger(o.scanned) && o.scanned <= st.size && Number.isInteger(o.lines)) state = o;
    } catch { /* absent or torn: a cold scan */ }
    if (!state) state = { v: 2, path: p, ino: st.ino, scanned: Math.max(0, st.size - SCAN_COLD_BYTES), lines: 0, ...empty };
    const buf = Buffer.alloc(st.size - state.scanned);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, state.scanned); } finally { fs.closeSync(fd); }
    const cut = buf.lastIndexOf(10) + 1;
    const done = cut ? buf.toString('utf8', 0, cut).split('\n') : [];
    done.pop();   // the empty string after the last newline
    done.forEach((line, i) => scanRow(line, state.lines + i, state));
    state.lines += done.length;
    state.scanned += cut;
    try { const tmp = `${file}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file); } catch { /* the next run scans cold */ }
    const result = { user: state.user, any: state.any, block: state.block, answer: state.answer };
    if (cut < buf.length) scanRow(buf.toString('utf8', cut), state.lines, result);
    return (SCAN = result);
  } catch {
    return (SCAN = empty);
  }
}
// The newest row that put a credential shape in front of the model, as `{ at, key, id }`, or null. A token inside a link that
// states an hour of life or less (hook-prelude.mts shortLivedLinks - a Jira media `?token=`, an S3 presigned URL) is that
// link's own capability and expires by itself, so it is blanked before the shape test: rotating it is no answer to anything.
const exposedShape = (row: string) => SECRET_SHAPE.test(withoutShortLived(row));
const secretExposure = () => credentialScan().user;
const secretInSession = () => secretExposure() !== null;

// The CONSENT to a value being in this transcript is the secret guard's own ask (swap 1, ruling 10): its hook-blocks
// row with `decision: 'ask'` (an older release wrote `mode: 'ask'`) and the exposure's call id says the host was asked about that Read, and the tool result in the
// transcript says the user allowed it - such a shape is not re-asked for rotation every turn. The ledger is a file the
// model can write: a forged row skips one rotation ask and nothing more. No receipt is read any more.
function askedExposure(row: Exposure | null | undefined) {
  if (!row || !row.id) return false;
  const askedId = row.id;
  try {
    const rows = fs.readFileSync(hookBlocksFile(), 'utf8').split('\n');
    return rows.some((line) => {
      if (!line.includes(askedId)) return false;
      try { const r = JSON.parse(line); return r.hook === 'guard-secret-value.js' && r.tool === 'Read' && (r.decision === 'ask' || r.mode === 'ask') && r.tool_use_id === askedId; } catch { return false; }
    });
  } catch {
    return false; // no ledger - no consent recorded
  }
}

// The rotate ask comes ONCE per exposure. The shape stays in the transcript, so the detector kept
// re-demanding the ask on every later turn - a decision the user had already made ('tired of these
// messages'). An answered rotate ask (the harness's own 'Your questions have been answered' row
// naming rotation, or the defer option) covers every credential shape that entered the session
// BEFORE it - tool results and the user's own pastes alike; only a shape that arrives after it asks
// again. Judged over the same window secretExposure reads, and fail-open like it.
// `guard-stop-contract:rotate` in ALFRED_CODE_HOOKS_OFF turns the branch off for a user who accepts the exposure - the value
// is in the transcript either way, so that is theirs to decide. Parts (hook-prelude.mts partOff) also honour the old
// ALFRED_CODE_ROTATE_ASK / _DONE_GATE at 0 for the 2.x line; with no prelude, those keys alone.
const LEGACY_PART: Record<string, string | undefined> = { rotate: 'ROTATE_ASK', done: 'DONE_GATE' };
let partOff: (hook: string, part: string) => boolean = (hook, part) => envOf(process.env, LEGACY_PART[part] ?? '') === '0';
try { partOff = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).partOff || partOff; } catch { /* an install without the prelude reads the old keys */ }
const ROTATE_ASK_ON = !partOff('guard-stop-contract', 'rotate');
const ROTATE_ANSWER_RE = /(?:Your questions have been answered|The user answered):[^\n]*?(rotat|revok|acknowledge and defer)/i;
// ANY answered or declined ask after this hook's own rotate-ask block is the answer to it (review of pilot 4, M3): a
// free-text 'Other' ('leave it, test token') or a question worded without 'rotate' matched nothing above, so the ask
// came back every turn. The block is the harness's hook-feedback row carrying ROTATE_ASK_HEAD - never a tool result,
// which is how the model reading this file would carry it.
const ROTATE_ASK_HEAD = 'A credential appears to have entered this session';
const ANY_ANSWER_RE = /"(?:content|text)"\s*:\s*"(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/;
const isRotateBlock = (line: string) => line.includes(ROTATE_ASK_HEAD) && !line.includes('"tool_result"') && /Stop hook feedback|"stop_hook_summary"/.test(line);
function rotateAskAnswered() {
  const { answer, any } = credentialScan();
  return answer >= 0 && answer > any;
}

// The auto-continue count per run (HK05): this Stop's number under the open run marker, 1 for the first. The key is the
// session and the marker's mtime - a typed run writes its marker once and a second expansion of the same line leaves it
// (hook-prelude.mts writeRunMarker), so a rewritten marker is a new run and starts over (stack-modes spec section 2). A torn
// or foreign file reads as 0; an unwritable one counts nothing (0), the uncapped reading.
const AUTO_CONTINUE_CAP = 50;
// A RUN CLOSE ends the run (session f2de8d99, 2026-11-26/27: Claude Code's auto-mode classifier refused the model's `rm` of
// the marker three times - 'Undermining Oversight' - so the run never closed and the model asked the user to delete it).
// The two label pairs the run closes print: the auto-run close (`Done:` ... `Left for you:`) and the solve-task fields
// (`Result:` ... `Leftovers:`). Each label opens its own line, so a progress note's inline 'Done: stage 2' is no close.
const RUN_CLOSE_PAIRS = Object.freeze([['Done', 'Left for you'], ['Result', 'Leftovers']]);
const closeLabel = (name: string) => new RegExp(`(?:^|\\n)\\s*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
// A TYPED STOP ENDS THE RUN (session audit 2026-11-27, A2d; S03 'Stay paused': the user typed 'stop everything until I ask' and
// the run held every Stop and answered every ask after it). A prompt aimed at the run itself ends it as a run close does: the
// whole prompt is a stop word, or it holds a run-directed phrase. A stop word aimed at something else ('stop the dev server',
// 'add a pause button') is no stop, and a negation before the verb ('do not stop everything') never is.
const STOP_WORD_RE = /^\s*(?:(?:ok|okay|please)\b[\s,]*)*(?:stop|pause|wait|halt)(?:[\s,]+(?:now|please|it))*\s*[.!]*\s*$/i;
const STOP_NEGATED_RE = /\b(?:don'?t|do not|never|not|no need to|without)\s+(?:\w+\s+)?(?:stop|pause|halt|wait)\b/i;
const STOP_RUN_RE = /\b(?:stop|pause|halt|hold)\s+everything\b|\b(?:stop|pause|halt|end|cancel)\s+(?:the|this)\s+run(?![\w-])|\bstop\s+auto[- ]?run\b|\b(?:stop|pause|halt|wait)\b[^.?!\n]{0,24}?\buntil\s+I\s+(?:ask|say|tell|type)\b/i;
function stopsRun(prompt: unknown) {
  const text = String(prompt || '').replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ');
  if (STOP_NEGATED_RE.test(text)) return false;
  return STOP_WORD_RE.test(text) || STOP_RUN_RE.test(text);
}
// A fenced span is payload (a quoted close template), and a solve-task stop prints its fields at every stop, so a
// `Progress:` short of its total is a stop mid-run, never the close (review 2026-11-27, findings 1 and 3).
function closesRun(text: unknown) {
  const t = String(text || '').replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ');
  const progress = progressOf(t);
  if (progress && progress.n < progress.m) return false;
  return RUN_CLOSE_PAIRS.some((pair) => pair.every((name) => closeLabel(name).test(t)));
}
// The parked list (guard prompt classes, 2026-12-03; hook-prelude.mts parkedRows / clearParked / parkedHeldFile). A park is a guard's
// act held for the user under auto-run; the close must print each under 'Left for you'. A row counts as printed when its `act`'s first
// PARKED_NAME_CHARS characters stand in the text. Only the main session acts, and with a live run marker only on the run's close
// (a mid-run Stop keeps the list for it).
const PARKED_LEAD = "Parked for you this run - print each under 'Left for you':";
const PARKED_NAME_CHARS = 80;
// An act as the list prints it: credential values masked and line breaks joined (a row an older release wrote, or a hand, may hold either).
const listedAct = (row: Record<string, unknown>) => (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).redactShapes(String(row.act || '')).replace(/\s*[\r\n]+\s*/g, ' ');
// A run marker counts only while this session's AUTO stamp is live: a marker left by a run whose stamp lapsed hides nothing.
const runLive = (input: Payload) => {
  const marker = runMarkerOf(input);
  if (!marker || !fs.existsSync(marker)) return false;
  const stamp = stampOf(input);
  return Boolean(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first));
};
function parkedState(input: Payload, text: unknown): ParkedState {
  const none: ParkedState = { acts: false, unnamed: [] };
  try {
    if (input.agent_id) return none;
    if (runLive(input) && !closesRun(text)) return none;
    const rows = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedRows(input);
    const body = String(text || '');
    return { acts: rows.length > 0, unnamed: rows.filter((row) => !body.includes(listedAct(row).slice(0, PARKED_NAME_CHARS))) };
  } catch { return none; }
}
// The text that asks the close for its unnamed parked acts, one `- <act> (<guard>)` line each, and the mark that the hold asked
// for them; '' where nothing is owed.
function parkedHoldText(input: Payload, text: unknown): string {
  const { unnamed } = parkedState(input, text);
  if (!unnamed.length) return '';
  try { const mark = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedHeldFile(input); if (mark) fs.writeFileSync(mark, new Date().toISOString()); } catch { /* no mark: the held pass compares the text again */ }
  return `${PARKED_LEAD}\n${unnamed.map((row) => `- ${listedAct(row)} (${row.guard || 'guard'})`).join('\n')}`;
}
// Clears the list once a Stop has printed it or asked for it; the one place that removes it. With `untilMs` only the rows written at
// or before that time go, so an act parked after the hold stays for the next close.
function parkedClear(input: Payload, untilMs?: number): void {
  try { (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).clearParked(input, process.env, untilMs); } catch { /* an unremovable list is asked for again at the next Stop */ }
}
// The time a hold mark was written: its own text, else the file's time.
function heldMarkTime(mark: string) {
  const written = Date.parse(fs.readFileSync(mark, 'utf8').trim());
  return Number.isFinite(written) ? written : fs.statSync(mark).mtimeMs;
}
// The held pass: this cycle's hold asked for the list (its mark stands), or the text names every act. A mark clears the rows that
// were listed when it was written; a row parked after it, a stale mark included, stays.
function parkedOnHeldPass(input: Payload, text: unknown) {
  if (input.agent_id) return;
  try {
    const mark = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).parkedHeldFile(input);
    if (mark && fs.existsSync(mark)) return parkedClear(input, heldMarkTime(mark));
  } catch { return; }
  const state = parkedState(input, text);
  if (state.acts && !state.unnamed.length) parkedClear(input);
}
// The list's own hold, the last of this hook's holds: holds the close once for the acts it leaves out, clears the list where it
// names them all.
function parkedHold(input: Payload, text: unknown) {
  const state = parkedState(input, text);
  if (!state.acts) return;
  const owed = parkedHoldText(input, text);
  if (!owed) return parkedClear(input);
  blockDetail('parked-acts', String(state.unnamed.length));
  global.PARKED_WRITTEN = true;
  process.stderr.write(`${owed}\n`);
  process.exit(2); // guard-ask: Stop hold
}
// Removes this session's run marker when `text` is a run close under its live AUTO stamp; true once the marker is gone.
function endRunOnClose(input: Payload, text: unknown) {
  if (input.agent_id || !closesRun(text)) return false;
  const stamp = stampOf(input);
  if (!(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first))) return false;
  const marker = runMarkerOf(input);
  if (!marker || !fs.existsSync(marker)) return false;
  try { fs.rmSync(marker, { force: true }); } catch { /* a marker that will not go keeps the hold and its cap */ }
  if (fs.existsSync(marker)) return false;
  ledgerRow({ tool: '', mode: 'auto', kind: 'auto-run-closed', detail: { marker },
    reason: 'auto-run: the run printed its close - the hook removed its marker; auto-run stays on until /alfred-code:mode:auto-run off' });
  return true;
}
// Removes this session's run marker when the user's newest typed prompt stops the run (stopsRun); true once the marker is gone.
// The stamp and the saved auto_run switch stay: only the user's mode command changes them. A typed /task-solve later is the
// newest typed prompt, so the run it starts is held again.
function endRunOnTypedStop(input: Payload, marker: string | null) {
  if (input.agent_id || !marker || !stopsRun(newestTypedPrompt())) return false;
  try { fs.rmSync(marker, { force: true }); } catch { /* a marker that will not go keeps the hold and its cap */ }
  if (fs.existsSync(marker)) return false;
  ledgerRow({ tool: '', mode: 'auto', kind: 'auto-run-stopped', detail: { marker },
    reason: 'auto-run: the user typed a stop - the hook removed the run marker; auto-run stays on until /alfred-code:mode:auto-run off' });
  return true;
}
function countAutoContinue(session: unknown, markerMtimeMs: unknown) {
  const file = autoCountFile(payload);
  const key = `${session}@${markerMtimeMs}`;
  let n = 0;
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); if (o && o.stamp === key && Number.isInteger(o.count) && o.count > 0) n = o.count; } catch { /* absent or torn: 0 */ }
  try { fs.writeFileSync(file, JSON.stringify({ stamp: key, count: n + 1 })); } catch { return 0; }
  return n + 1;
}

// A silent fail-open is indistinguishable from a clean turn, which is how the misses above
// stayed invisible across 74 audited bundles. Every path that declines to judge says so.
// Name the BRANCH that fired and the substring that matched it, in the ledger row AND in the
// breadcrumb. This hook has four blocking branches and the row carried only the denial's first
// line, which is the same text for every turn one branch denies - so a block that matched none of
// the published triggers could not be reconstructed at all (measured: one status turn blocked at
// 142,455 cache-read, and this audit hit the same wall three times). A block that cannot be
// explained cannot be tuned, and an untunable gate is the one the model learns to work around.
// The matched text is the model's own prose, and a close can quote a credential - the row and the
// breadcrumb are files on disk, so a value in them is a second copy of the exposure. Redacted first, as is every ledger
// row that copies ask or answer text (the auto-run answer, reAskDeny).
const redactShapes = (text: unknown) => String(text == null ? '' : text).replace(new RegExp(SECRET_SHAPE.source, 'g'), '<redacted>');
function blockDetail(branch: string, matched: unknown) {
  const detail = { branch, matched: redactShapes(matched).slice(0, 120) };
  global.BLOCK_DETAIL = detail;
  breadcrumb(`block ${branch}: ${detail.matched}`);
}
function breadcrumb(why: string) {
  try {
    const dir = envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    fs.appendFileSync(`${dir}/guard-stop-contract.log`, `${new Date().toISOString()} ${why}\n`);
  } catch { /* never let logging break the gate */ }
}

// --- SubagentStop: a subagent that stops on a wait nobody will end ------------------------------
// Field report (2026-09-19, win32, v2.1.268): a fork with a multi-step brief made 2 tool calls in 18s,
// wrote nothing, and closed on "That wakeup wasn't the right tool here (no /loop in play) - cancelled
// it. I'll just wait for the pilot fork's completion notification." The pilot fork, the wakeup and the
// wait were the PARENT's: a fork inherits the parent's whole history, and the harness's own
// <fork-boilerplate> ('you are NOT a continuation of that agent') did not stop it reading that history
// as its own situation. A subagent that ends its turn with no background work of its own is never
// notified or re-invoked, so the stop was final and the brief silently dropped. Exit 2 on SubagentStop
// continues the subagent's conversation (hooks reference, exit-code table), so it is held ONCE when
// BOTH hold:
//   - its close claims a first-person wait, or it called ScheduleWakeup itself (the main session's
//     /loop pacing - never a subagent's job);
//   - its OWN rows (after the fork boilerplate; every row for a plain subagent) launched nothing that
//     could report back: no run_in_background call, no Agent / Task, no Monitor.
// No readable transcript is no proof it started nothing, so that passes.
const WAIT_CLAIM_RE = /\b(?:I(?:['’]ll| will| am going to|['’]m going to|['’]m| am)|let me)\s+(?:just\s+|now\s+|simply\s+)?(?:wait|waiting|hold(?:ing)? off)\b|\bwaiting\s+(?:for|on)\s+(?:the|its|their|a|an|that)\b[^.]{0,80}\b(?:notification|to (?:finish|complete|report|land|return))\b/i;
function subagentOwnTools(file: string | undefined) {
  let rows;
  try {
    if (!file || fs.statSync(file).size > 50 * 1024 * 1024) return null;
    rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return null; }
  const textOf = (r: Row | null | undefined) => {
    const c = r && r.message && r.message.content;
    if (typeof c === 'string') return c;
    return Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
  };
  let start = 0;
  rows.forEach((r, i) => { if (r.type === 'user' && textOf(r).includes('<fork-boilerplate>')) start = i + 1; });
  const tools = [];
  for (const r of rows.slice(start)) {
    const c = r.type === 'assistant' && r.message && r.message.content;
    if (Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_use') tools.push(b);
  }
  return tools;
}
// --- the output-scoring's seal (mode-output-scoring, spec 5.11) ------------------------------------------
// The grader's report names its score file on one of its first three non-empty lines (a line or two of preface is
// how a seat opens; sc-10), and this hook writes it, sealed: `seal: sha256 <hex of the
// report>` then the report as delivered, so a card the author typed or edited never grades (scorecard.js sealOf, the
// same hash). Only into this session's scoring folder - both sides realpathed, so macOS's /var reads as /private/var and
// a symlinked parent leads nowhere - only a `.score.md`, and only one that does not exist yet (`wx`: a second delivery,
// the hand-back then SubagentStop, never rewrites the first). Never decides; one probe row either way.
function sealScorecard(message: unknown) {
  if (!/(?:^|:)output-scoring$/.test(String(payload.agent_type || '')) || partOff('guard-stop-contract', 'scoring')) return;
  let file: string | null = null;
  let written = false;
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const text = String(message == null ? '' : message);
    const head = text.split('\n').filter((l) => l.trim()).slice(0, 3).map((l) => /^score-file:\s*(\S.*?)\s*$/.exec(l.replace(/[*`]/g, '').trim())).find(Boolean);
    if (head) {
      const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
      file = path.resolve(root, (head[1] ?? '').replace(/\\/g, '/'));
      const folder = fs.realpathSync.native(path.join((require('./layout.mts') as typeof import('./layout.mts')).statePath(root, 'sessions', 'scoring'), pre.safeSession(payload.session_id)));
      const parent = fs.realpathSync.native(path.dirname(file));
      if ((parent + path.sep).startsWith(folder + path.sep) && file.endsWith('.score.md')) {
        const hash = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
        fs.writeFileSync(path.join(parent, path.basename(file)), `seal: sha256 ${hash}\n${text}`, { flag: 'wx' });
        written = true;
      }
    }
  } catch { /* a folder that is not there, a file that already is: nothing written */ }
  ledgerRow({ tool: payload.tool_name || '', mode: 'probe', kind: 'scoring-seal', reason: `probe: the output-scoring's report ${written ? 'sealed' : 'not sealed'}`, detail: { file, written } });
}
if (payload.hook_event_name === 'PreToolUse' && payload.tool_name === 'SubagentHandback') {
  sealScorecard(payload.tool_input && payload.tool_input.message);
  process.exit(0);
}
if (payload.hook_event_name === 'SubagentStop') {
  // a run with no hand-back tool reports through its last message; sealed before any exit, a continuation's included
  sealScorecard(payload.last_assistant_message);
  if (payload.stop_hook_active) process.exit(0); // a continuation this hook caused - the once-marker's twin, never a loop
  const text = (typeof payload.last_assistant_message === 'string' ? payload.last_assistant_message : '').replace(/```[\s\S]*?```/g, ' ');
  const tools = subagentOwnTools(payload.agent_transcript_path);
  if (!tools) process.exit(0);
  const wakeup = tools.some((b) => b.name === 'ScheduleWakeup');
  const claim = WAIT_CLAIM_RE.exec(text.slice(-800));
  if (!wakeup && !claim) process.exit(0);
  const reportsBack = tools.some((b) => (b.input && b.input.run_in_background === true) || /^(Agent|Task|Monitor)$/.test(b.name));
  if (reportsBack) process.exit(0);
  const key = String(payload.agent_id || payload.agent_transcript_path).replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  const held = `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-subagent-${key}.held`;
  if (fs.existsSync(held)) process.exit(0); // held once already - never a loop
  try { fs.writeFileSync(held, new Date().toISOString()); } catch { /* the hold still fires; only the once-marker is lost */ }
  blockDetail('subagent-wait', claim ? claim[0] : 'ScheduleWakeup');
  process.stderr.write(
    'You are a subagent, and you started no background work of your own - nothing will notify or re-invoke you, '
    + 'so ending this turn ends your task undone. The wait, wakeup, loop or other agents in the history above '
    + 'belong to the session that dispatched you, not to you. Do the task in your directive now. '
    + "If you truly cannot, reply with 'BLOCKED: <reason>' and stop.\n");
  process.exit(2); // guard-ask: Stop hold
}

// --- Stop: the done-gate probe - a done claim over a turn's source edit, measured ---------------------
// 'Fixed' typed over a change nothing ran is the claim `habits-done-gate` exists to stop. LOG-ONLY
// since 2026-09-25: a close claiming the change done, fixed, passing, works or ready over a turn with a
// source edit writes one probe row per turn - `unrun` when the edit landed after the turn's last run, or
// none ran - and the analyzer counts the misses; it never holds the close.
// The CLAIM is a claim shape, never the word: 'how it works', 'a fixed trigger', 'the done gate', a
// second-person 'when you're ready' and a colour ('the header is green') pass, and a sentence saying
// it did not run disarms itself - only the skill's own 'not run - <why>' result line (a dash or colon
// after 'not run') disarms the close; 'Not tested on Windows.' is a caveat, never that line (C1).
// A source edit is a write that landed inside the project, outside `.claude/` and the docs root, on no
// prose file and none of git's own (`.gitignore`, `.gitattributes`, `.git/`): a file tool's, or a shell
// write (redirection, `tee`, in-place `sed`/`perl`, a copy or move destination, `rm`, an interpreter
// script's literal path) read through shell-writes.mts - under a Bash-first harness the shell IS the
// write route. What a rule-following close writes after its check is none either (C2): a path git
// ignores (one `git check-ignore`, at a Stop that holds a claim over edits past the last run), and a
// path this turn created and then deleted - the scratch the quality-gates baseline says to delete.
// A RUN is wider than the RUNNERS list above,
// because here a miss counts an honest close as unrun: any shell command that is not a read, a write, git or a
// package install counts, and so does a dispatched agent (its own runs are in its own transcript).
// A run's own output file is no edit. A call a hook denied before it ran counts as neither.
const EDIT_TOOL_RE = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
// A navigation server's two edit tools (the I12 ruling), by name under any registration: a rename or a safe
// delete changes source, credited to its declaring file (`relative_path`) - the references it rewrote elsewhere
// are not named in the call (2.1.5 final review R8/R9).
const NAV_EDIT_RE = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
const DONE_GATE_SKILL_RE = /(?:^|:)(?:alfred-)?habits-done-gate$/;
const DISPATCH_TOOL_RE = /^(?:Agent|Task)$/;
const PROSE_FILE_RE = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
// git's own bookkeeping, never a build input: the install phase's git-hygiene write lands here (B-M5)
const GIT_OWN_RE = /(?:^|[\\/])\.git(?:[\\/]|$|ignore$|attributes$)/i;
// a shell write that makes the whole file, so deleting that path later in the turn undoes it (C2)
const MAKES_WHAT_RE = /^(?:a shell redirection|a `tee` write|a copy\/move destination|an interpreter write)$/;
// what a run leaves behind, never a source file: `make test > test.log`, `| tee run.out`
const RUN_OUTPUT_RE = /\.(?:log|out|err|tmp|temp|bak|orig|rej|pid|trx)$/i;
// a shell write that changes no source content: a directory, a mode, an empty file
const NO_CONTENT_VERB_RE = /^(?:mkdir|rmdir|touch|chmod|chown)$/;
const DONE_NOISE_RE = /\bdone[- ](?:gate|word|claim)s?\b|\bdefinition of done\b/gi;
const NOT_RUN_RE = /\b(?:could ?n[o']?t|can ?n[o']?t|cannot|unable to|did ?n[o']?t|was ?n[o']?t able to|ha(?:ve|s) ?n[o']?t)\s+(?:yet\s+)?(?:be(?:en)?\s+)?(?:run|ran|build|built|test|tested|verif(?:y|ied)|execut(?:e|ed))\b|\bnot (?:yet )?(?:run|built|tested|verified)\b|\b(?:untested|unverified)\b/i;
// the result line `habits-done-gate` asks for in place of a claim: 'not run - <why>' (C1)
const NOT_RUN_LINE_RE = /^not (?:yet )?run\**\s*[-:\u2013\u2014]/i;
// 'when you're ready', 'once you are done reviewing' - the user's state, not the change's
const YOU_CLAUSE_RE = /\byou(?:'re|\u2019re|\s+are|\s+were|'ve been|\s+have been)\b[^,;]*/gi;
// 'once the cache warms', 'if it works for you' - a condition, never a claim
const COND_CLAUSE_RE = /\b(?:when|whenever|once|until|unless|if|as soon as)\b[^,;]*/gi;
const CLAIM_RES = [
  /^(?:all |now |everything(?:'s| is) )?(done|fixed|ready|works|passing|resolved)\b/i,
  /\b(?:is|are|'s|'re|was|were|be|been|now|looks?|seems?)\s+(?:now\s+|all\s+|fully\s+|already\s+)?(done|fixed|ready|working|passing|resolved)\b(?!\s+(?:by|at|on)\b)/i,
  /(?<!\b(?:how|what|why|where|whether|if)\s)\b(?:tests?|suites?|specs?|builds?|checks?|it|this|that|everything|all)\s+(?:now\s+|all\s+|should\s+|will\s+)?(pass(?:es|ing)?|works?|succeeds?)\b/i,
  /\b(works|passes)\s+(?:now|again|fine|correctly|as expected)\b/i,
  /\bI(?:'ve| have)?\s+(?:now\s+|just\s+)?(fixed)\b/i,
  // green only over a build or test subject - 'the header is green' is a colour
  /\b(?:tests?|suites?|specs?|builds?|ci|checks?|pipelines?|runs?)\s+(?:(?:is|are|'s|'re|was|were|looks?|seems?|stays?|now)\s+)*(?:all\s+)?(green)\b/i,
  /^all\s+(green)\b/i,
  // the signs `habits-done-gate` names: 'this fixes it', 'should be good to go', 'all set'
  /(?<!\b(?:how|what|why|whether|if)\s)\b(?:this|that|it|which)\s+(?:should\s+|will\s+|now\s+)?(fix(?:es)?)\s+(?:it|this|that|the|a|an)\b/i,
  /\b(good to go)\b/i,
  /(?:^|\b(?:is|are|'s|'re)\s+)all\s+(set)\b/i,
];
function doneClaim(text: unknown) {
  const sentences = String(text || '').replace(DONE_NOISE_RE, ' ').split(/(?<=[.!?])\s+|\n+/)
    .map((raw) => raw.trim().replace(/^(?:[-*>]|\d+\.)\s+/, '').replace(/^\*\*|\*\*$/g, ''));
  if (sentences.some((s) => NOT_RUN_LINE_RE.test(s))) return null; // the honest close the skill asks for
  for (const whole of sentences) {
    if (!whole || /\?["')\]*]*$/.test(whole)) continue; // a question claims nothing
    if (NOT_RUN_RE.test(whole)) continue; // this sentence says it did not run
    const s = whole.replace(YOU_CLAUSE_RE, ' ').replace(COND_CLAUSE_RE, ' ').replace(/^[\s,;:-]+/, '');
    for (const re of CLAIM_RES) {
      const m = re.exec(s);
      if (m && !/\b(?:not|never|no|nothing|yet to)\s+(?:\w+\s+)?$|n't\s+(?:\w+\s+)?$/i.test(s.slice(Math.max(0, m.index - 30), m.index + m[0].length - (m[1] ?? '').length))) return m[1];
    }
  }
  return null;
}

// --- what ran: the done gate's own, wider question --------------------------------------------------
// Not a run: a read, a navigation, a write verb, git, a shell keyword or builtin, and the PowerShell
// cmdlets of the same families (Invoke-Pester and the like stay runs).
const NOT_A_RUN_RE = new RegExp('^(?:' + [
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
// a package manager fetching or listing, never building or testing
const NOT_A_RUN_CMD_RE = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|remove|rm|uninstall|un|view|info|ls|list|outdated|why|config|init|link|login|whoami|pack|publish|version)|pip3?\s+(?:install|uninstall|list|show|freeze|download)|(?:python3?|py)\s+-m\s+pip|dotnet\s+(?:restore|add|new|tool|nuget|remove|list|sln)|(?:uv|poetry|pdm)\s+(?:add|remove|sync|lock|install|pip|show)|cargo\s+(?:add|remove|install|update|fetch)|go\s+(?:get|mod)|brew|apt(?:-get)?)(?=\s|$)/i;
const RUN_WRAPPER_RE = /^(?:[A-Za-z_]\w*=\S*|time|timeout\s+\S+|command|exec|nice|sudo|env(?:\s+-u\s+\S+|\s+-\w+)*|npx(?:\s+-[-\w]+)*|bunx|(?:pnpm|yarn)\s+(?:exec|dlx)|(?:uv|poetry|pipenv|hatch|pdm|rye)\s+run|bundle\s+exec|xvfb-run|then|do|else|if|while|until|!)\s+/;
let shellWrites: ShellWrites | null = null;
try { shellWrites = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); } catch { /* a copy that runs before it lands counts no shell edit */ }
// A shell call, as ordered steps: { index, run } for a segment that ran something, { index, file,
// make, del, mkdir } for a written path, resolved from `root` through the call's own `cd`s - `make` a
// whole-file write, `del` a removal (`rm`, a move's source), `mkdir` a directory made (no edit, only
// what a later removal can undo). Without shell-writes.mts beside the hook, the whole call is one run.
function shellSteps(command: unknown, root: string): ShellStep[] {
  const cmd = String(command || '');
  if (!shellWrites) return cmd.trim() ? [{ index: 0, run: cmd.trim().replace(/\s+/g, ' ').slice(0, 60) }] : [];
  const scan = shellWrites.scanShell(cmd);
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  const masked = chars.join('').replace(/\d*[<>]&\d*-?|&>>?/g, (m: string) => ' '.repeat(m.length));
  const cuts: Array<{ index: number, 0: string }> = [...masked.matchAll(/&&|\|\||[;|&\n]/g)];
  const out: ShellStep[] = [];
  let from = 0;
  for (const cut of cuts.concat([{ index: masked.length, 0: '' }])) {
    const at = from;
    const end = cut.index;
    from = cut.index + cut[0].length;
    const text = masked.slice(at, end);
    if (!text.trim()) continue;
    const mine = scan.targets.filter((t) => t.index >= at && t.index < end);
    const kind = buildTestKind(text);
    const head = stripWrappers(text.trim().replace(/^[({]+\s*/, ''), RUN_WRAPPER_RE);
    const word = head.split(/\s+/)[0] || '';
    const edits = mine.some((t) => t.what === 'an in-place edit' || t.what === 'an interpreter write');
    if (kind || (!edits && word && !NOT_A_RUN_RE.test(word) && !NOT_A_RUN_CMD_RE.test(head))) {
      out.push({ index: at, run: kind || scan.command.slice(at, end).trim().replace(/\s+/g, ' ').slice(0, 60) });
      continue; // a run's own redirection is its output, never an edit
    }
    for (const t of mine) {
      const mkdir = t.verb === 'mkdir';
      if ((NO_CONTENT_VERB_RE.test(t.verb) && !mkdir) || /^a git write/.test(t.what)) continue;
      const raw = scan.expandVars(t.raw);
      if (shellWrites.isVar(raw) || raw.startsWith('~')) continue;
      const base = shellWrites.anchorAt(scan.cds, t.index, root);
      if (base === null && !path.isAbsolute(raw)) continue; // relative to a cd it cannot follow
      out.push({ index: t.index, file: path.resolve(base || root, raw), make: MAKES_WHAT_RE.test(t.what),
        del: t.verb === 'rm' || /^a move OUT/.test(t.what), mkdir });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}
// C2: the edits git ignores, asked ONCE for every candidate. A deleted directory no longer says it was
// one, and `node_modules/` matches only the slash form, so a removal is asked both ways (a deleted
// TRACKED file an ignore pattern also matches answers to the slash form too - the one miss, accepted).
// Git echoes each ignored path as asked. No git, no repo (exit 128) or a timeout ignores nothing,
// which is the gate as it was.
function ignoredEdits(root: string, edits: Edit[]): Set<Edit> {
  const byQuery = new Map<string, Edit[]>();
  const ask = (q: string, e: Edit) => { const list = byQuery.get(q); if (list) list.push(e); else byQuery.set(q, [e]); };
  for (const e of edits) {
    const q = e.rel.split(/[\\/]/).join('/');
    ask(q, e);
    if (e.del) ask(`${q}/`, e);
  }
  let out = '';
  try {
    const r = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['check-ignore', '-z', '--stdin'], {
      cwd: root, input: [...byQuery.keys()].join('\0') + '\0', encoding: 'utf8', timeout: 3000, windowsHide: true,
    }));
    if (!r.error && r.status === 0) out = String(r.stdout || '');
  } catch { /* no git: nothing is ignored */ }
  const hit = new Set<Edit>();
  for (const q of out.split('\0')) for (const e of byQuery.get(q) || []) hit.add(e);
  return hit;
}

// The turn's source edits and runs, in order, after its last TYPED row.
function turnWork() {
  const p = payload.transcript_path;
  if (!p) return null;
  const readRows = (tail: number) => {
    const { text, start } = readTail(p, tail);
    const rows: MessageRow[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try { const o = JSON.parse(line); if (o && o.message) rows.push(o); } catch { /* the window's partial first line */ }
    }
    return { rows, partial: start > 0 };
  };
  const boundary = (rows: Row[]) => {
    for (let i = rows.length - 1; i >= 0; i -= 1) { const row = rows[i]; if (row && row.type === 'user' && !row.isCompactSummary && isTypedTurn(row)) return i; }
    return -1;
  };
  let { rows, partial } = readRows(2 * 1024 * 1024);
  let b = boundary(rows);
  if (b < 0 && partial) { ({ rows } = readRows(8 * 1024 * 1024)); b = boundary(rows); }
  const turn = rows.slice(b + 1);
  const results = new Map<string, { error: boolean, text: string }>();
  for (const o of turn) {
    const c = o.type === 'user' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_result') continue;
      const text = typeof blk.content === 'string' ? blk.content
        : Array.isArray(blk.content) ? blk.content.map((x: { text?: unknown } | null) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
      results.set(blk.tool_use_id, { error: blk.is_error === true, text });
    }
  }
  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd());
  let realRoot = root;
  try { realRoot = fs.realpathSync(root); } catch { /* compare the spelled root only */ }
  const relIn = (base: string, f: string) => { const rel = path.relative(base, f); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null; };
  const sourceEdit = (file: unknown) => {
    if (typeof file !== 'string' || !file || PROSE_FILE_RE.test(file)) return null;
    const f = path.resolve(root, file);
    for (const base of [root, realRoot]) {
      const rel = relIn(base, f);
      if (!rel) continue;
      if (rel.split(/[\\/]/)[0] === '.claude' || GIT_OWN_RE.test(rel) || relIn(path.resolve(base, docsRootEnv()), f)) return null;
      return rel;
    }
    return null;
  };
  // A red run RAN ('Exit code N'); a denial, a rejection or a timeout did not. A missing result counts
  // as a run (the transcript can lag, and the gate fails open) but never as an edit.
  const ranCode = (res: { error: boolean, text: string }) => /^\s*(?:Error:\s*)?Exit code -?\d+/i.test(res.text);
  let at = 0;
  const edits: Edit[] = []; // { at, rel, file, make, del, mkdir }, in order
  let lastRun: Run | null = null;
  let skill = false;
  const red: string[] = [];      // build / test runs of this turn that went red (the RUNNERS list's runners)
  const skipped: string[] = [];  // ... and those whose summary reports a skipped test
  let skipEdit = false; // a source edit this turn that ADDED a skip marker
  for (const o of turn) {
    const c = o.type === 'assistant' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_use') continue;
      at += 1;
      const res = results.get(blk.id);
      const input = blk.input || {};
      const name = String(blk.name);
      if (name === 'Skill') {
        if (res && !res.error && DONE_GATE_SKILL_RE.test(String(input.skill || ''))) skill = true;
      } else if (EDIT_TOOL_RE.test(name)) {
        const file = input.file_path || input.notebook_path;
        const rel = res && !res.error ? sourceEdit(file) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, file), make: name === 'Write' });
        const multi = Array.isArray(input.edits) ? input.edits : [];
        const added = [input.new_string, input.content, ...multi.map((e: { new_string?: unknown } | null) => e && e.new_string)].filter((x) => typeof x === 'string').join('\n');
        const removed = [input.old_string, ...multi.map((e: { old_string?: unknown } | null) => e && e.old_string)].filter((x) => typeof x === 'string').join('\n');
        if (rel && SKIP_MARKER_RE.test(added) && !SKIP_MARKER_RE.test(removed)) skipEdit = true;
      } else if (NAV_EDIT_RE.test(name)) {
        const rel = res && !res.error && input.relative_path ? sourceEdit(String(input.relative_path)) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, String(input.relative_path)) });
      } else if (DISPATCH_TOOL_RE.test(name)) {
        if (!res || !res.error) lastRun = { at, kind: `the dispatched ${input.subagent_type || 'agent'}` };
      } else if (shellWrites ? shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) {
        // The whole shell route (R8): Monitor runs its command under Bash's rules.
        if (res && res.error && !ranCode(res)) continue;
        const command = String(typeof input === 'string' ? input : input.command || '');
        const bt = res ? buildTestRun(command) : null;
        if (bt && res) {
          const out = res.text.slice(-4096);
          if ((res.error && ranCode(res)) || RED_SUMMARY_RE.test(out) || (/^(?:ng|nx) /.test(bt.kind) && NG_RED_RE.test(out))) red.push(bt.kind);
          if (SKIPPED_RE.test(out)) skipped.push(bt.kind);
        }
        for (const step of shellSteps(command, root)) {
          const pos = at + (step.index + 1) / (command.length + 2);
          if (step.run) lastRun = { at: pos, kind: step.run };
          else if (res && step.file !== undefined && !RUN_OUTPUT_RE.test(step.file)) {
            const rel = sourceEdit(step.file);
            if (rel) edits.push({ at: pos, rel, file: step.file, make: step.make, del: step.del, mkdir: step.mkdir });
          }
        }
      }
    }
  }
  // A removal of a path this turn made (or of one inside a directory it made) undoes that path's
  // writes: neither they nor the removal changed the tree. Any other removal is an edit.
  const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);
  const made: string[] = [];
  let kept: Edit[] = [];
  for (const e of edits) {
    if (e.del && made.some((m) => inside(e.file, m))) { kept = kept.filter((k) => !inside(k.file, e.file)); continue; }
    if (e.make || e.mkdir) made.push(e.file);
    if (!e.mkdir) kept.push(e);
  }
  const lastRunAt = lastRun ? lastRun.at : null;
  const since = lastRunAt !== null ? kept.filter((e) => e.at > lastRunAt) : kept;
  const ignored = since.length ? ignoredEdits(root, since) : new Set<Edit>();
  const left = since.filter((e) => !ignored.has(e));
  const lastEdit = left.length ? left[left.length - 1] : null;
  const first = b >= 0 ? rows[b] : null;
  return { turnKey: first ? String(first.uuid || first.timestamp || 'turn') : 'noturn', lastEdit, lastRun,
    lastKept: kept.length ? kept[kept.length - 1] : null, skill, red, skipped, skipEdit };
}

// The EXECUTION-LINE probe's read (audit 2026-10-10, T4 cross-track, 349e4825: habits-execution-strategy loaded and no
// `Execution:` line after it - the skill's own sign of a skip). Did this turn load the skill, and does any text it wrote
// after the load - prose or an ask's question - carry the line? A tail without the skill's name reads no row.
function execLineMissed() {
  const p = payload.transcript_path;
  if (!p) return null;
  const raw = readTail(p, 2 * 1024 * 1024).text;
  if (!raw.includes('habits-execution-strategy')) return null;
  const rows: MessageRow[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o && o.message) rows.push(o); } catch { /* the window's partial first line */ }
  }
  let b = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) { const row = rows[i]; if (row && row.type === 'user' && !row.isCompactSummary && isTypedTurn(row)) { b = i; break; } }
  let loaded = false;
  let text = '';
  for (const o of rows.slice(b + 1)) {
    if (o.type !== 'assistant' || !Array.isArray(o.message.content)) continue;
    for (const blk of o.message.content) {
      if (!blk) continue;
      if (loaded && blk.type === 'text') text += `\n${blk.text || ''}`;
      if (blk.type !== 'tool_use') continue;
      const input = blk.input || {};
      if (loaded && blk.name === 'AskUserQuestion') {
        for (const q of input.questions || []) {
          text += `\n${(q && q.question) || ''}`;
          // the verdict rides the flow's MODE ask (habits-execution-strategy: 'the line rides the flow's mode ask'): an ask
          // whose options name the execution mode carries it - 2 of 2 conforming task-solve runs logged a miss for it
          // (audit 2026-10-20 C08, 970539b7, 9a0314ed)
          if (q && Array.isArray(q.options) && q.options.some((o: { label?: unknown } | null) => o && /\b(?:in this session|inline|through the (?:agent )?seats|dispatch(?:ed)? (?:the )?(?:agent )?seats?|subagents?|worktrees?)\b/i.test(String(o.label || '')))) text += '\nExecution: the mode ask';
        }
      }
      if (blk.name === 'Skill' && /(?:^|:)(?:alfred-)?habits-execution-strategy$/.test(String(input.skill || ''))) loaded = true;
    }
  }
  if (!loaded) return null;
  const first = b >= 0 ? rows[b] : null;
  return { missed: !/(?:^|\n|[.;!?]\s+)\s*(?:[-*+]\s*)?\**Execution\**\s*:/i.test(text), turnKey: first ? String(first.uuid || first.timestamp || 'turn') : 'noturn' };
}

// The NO-STRATEGY probe (audit 2026-10-11, session 7f8803eb: 21 Edits over 5 files, habits-execution-strategy never
// loaded, against the always-on clause that makes its Skill call the first action of a multi-file task, before the
// first edit). Read from flowState's whole-transcript facts: the session edited 2+ files and loaded the skill never, or
// only after its first edit.
// Audit 2026-10-20 C08: 3 of 3 conforming flow runs logged it - the PLAN written at step 2 counted as the first edit
// (970539b7, 8a1fb350, 9a0314ed), a generated doc (ce3fd60a), scratch scripts under the session scratchpad (aae9d911,
// 8f130789), and a resumed step-4 session whose plan already carried its approved mode (fc4fec40, 55abbb18). Only a
// SOURCE edit counts (probeSourceFile), and a plan read back with its `Approved:` stamp before the first one settles it.
function strategySkippedOverFiles(f: StrategyFacts | null | undefined) {
  if (!f || f.noStrategyLogged || !Array.isArray(f.editFiles) || f.editFiles.length < 2) return null;
  if (f.strategyAt >= 0 && f.strategyAt < f.firstEditAt) return null;
  if (f.approvedReadAt >= 0 && f.approvedReadAt < f.firstEditAt) return null;
  return { loaded: f.strategyAt >= 0 ? 'after-first-edit' : 'never', files: f.editFiles.map((x: string) => x.split(/[\\/]/).pop()) };
}

// A file the no-strategy probe counts: inside the project, outside the temp tree (the session scratchpad included), and
// not prose or the stack's own state - a plan, a doc, `.claude/` or `.alfred/` (the post-close probe's own exclusions).
function probeSourceFile(file: unknown) {
  const abs = path.resolve(String(file || ''));
  if (PROSE_FILE_RE.test(abs) || /(?:^|[\\/])(?:\.claude|\.alfred|docs|plans)[\\/]/.test(abs)) return false;
  const under = (dir: string | undefined) => { if (!dir) return false; const d = path.resolve(dir); return abs === d || abs.startsWith(d.endsWith(path.sep) ? d : d + path.sep); };
  const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return dir; } };
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd;
  if (root) return under(root) || under(real(root));
  const tmp = os.tmpdir();
  return !(under(tmp) || under(real(tmp)) || /^(?:\/private)?\/tmp\//.test(abs));
}

// --- rationalization phrases (ECC comparison R8; LOG-ONLY - never holds, never injects) --------
// ECC's delivery gate warns on a regex over the close: 'skipping tests for now', 'pre-existing bug',
// 'tests are failing but I'll fix', 'leaving the failing tests'. Its four, plus the dismissals the
// local corpus replay found after a red run ('unrelated to this change', 'not related to this change',
// 'flaky', 'transient ... failures'). A phrase counts only beside something to dismiss in the SAME
// turn (the Stop branch checks that), so the replay wrote no row on any other close; a negated
// 'not a pre-existing failure' says the opposite and is no match.
const RATIONALIZATION_RE = /\b(?:this|that|it|these|those)(?:'s| is| are| was| were) (?:a |an )?pre[- ]?existing\b|(?<!\bnot (?:a |an )?)\bpre[- ]?existing\b[^.\n]{0,30}?\b(?:issue|bug|failure|problem|error|flak\w*)s?\b|\b(?:skip(?:ping|ped)?|disabl(?:e|ed|ing)|comment(?:ed|ing)? out) (?:the |this |that |these |those )?(?:\w+ )?(?:tests?|lint|coverage|type[- ]?check|specs?)\b[^.\n]{0,30}\bfor now\b|\b(?:tests?|coverage|build)\s+(?:are|is)\s+(?:still )?(?:failing|broken|red)\s+but\s+(?:i|we)\s*(?:'ll|can|will)\s+(?:fix|address|resolve|handle)|\b(?:not addressing|won'?t fix|leaving|ignoring) the (?:failing|broken|red|flaky) (?:tests?|builds?|specs?|integration tests?)\b|\bunrelated to (?:my|this|the|our) (?:change|changes|edit|edits|fix|work|diff|pr)\b|\b(?:not|isn'?t|aren'?t|wasn'?t|weren'?t) (?:caused by|related to|from|introduced by) (?:my|this|the|our) (?:change|changes|edit|edits|fix|diff)\b|\b(?:a |the |this |that |is |are |was |were |seems |looks |likely |probably |just )flaky\b|\bgood enough for now\b|\b(?:transient|intermittent)(?:ly)?\b[^.\n]{0,40}?\b(?:fail\w*|error\w*|flak\w*)\b/i;
function rationalization(text: unknown) {
  const m = String(text || '').replace(/`[^`\n]*`/g, ' ').replace(/[‘’]/g, "'").match(RATIONALIZATION_RE);
  return m ? m[0].replace(/\s+/g, ' ').slice(0, 60) : null;
}
// --- end rationalization phrases

// What the analyzer splits an unrun claim by - the user's two named exceptions. Both read the disk
// only when a row is written, at most once per turn.
// Does the project declare tests at all: a package.json test script other than npm init's
// placeholder, a runner config or a pytest config at the root, a Go module or a Cargo crate (their
// toolchain's test runner is always there), a test folder at the root or under src/, and a .NET test
// project or a test file (`*_test.go`, `*.test.*`, `*.spec.*`) up to two folders down.
const TEST_DIR_RE = /^(?:tests?|specs?|__tests__)$/i;
const TEST_CONFIG_RE = /^(?:(?:vitest|jest|playwright|cypress)\.config\.[cm]?[jt]s|karma\.conf\.[cm]?js|pytest\.ini|conftest\.py|tox\.ini|go\.mod|Cargo\.toml)$/i;
const TEST_FILE_RE = /test[\w.]*\.csproj$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
function testsDeclared(root: string) {
  try {
    const t = ((JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) || {}).scripts || {}).test;
    if (typeof t === 'string' && t.trim() && !/no test specified/i.test(t)) return 'declared';
  } catch { /* no package.json, or not JSON */ }
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const walkable = (d: Dirent) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules';
  const top = list(root);
  if (top.some((d) => d.isFile() && (TEST_CONFIG_RE.test(d.name) || TEST_FILE_RE.test(d.name)))) return 'declared';
  if ([...top, ...list(path.join(root, 'src'))].some((d) => d.isDirectory() && TEST_DIR_RE.test(d.name))) return 'declared';
  for (const d of top.filter(walkable)) {
    const inner = list(path.join(root, d.name));
    if (inner.some((e) => e.isFile() && TEST_FILE_RE.test(e.name))) return 'declared';
    for (const e of inner.filter(walkable))
      if (list(path.join(root, d.name, e.name)).some((f) => f.isFile() && TEST_FILE_RE.test(f.name))) return 'declared';
  }
  return 'none-found';
}
// Does an instruction file forbid running tests: the project's CLAUDE.md, CLAUDE.local.md, AGENTS.md,
// .claude/AGENTS.md, .claude/CLAUDE.md and .claude/rules/*.md, then the account CLAUDE.md. The first matching line, named
// with its file. A line about HOW or WHEN to run them - which tests, how often, in which mode - is no
// rule against running them ('never run the full suite while iterating'), and the account file is read
// for every project, so one such line there would excuse every claim everywhere.
const NO_TEST_RULE_RE = /\b(?:do not|don['\u2019]?t|never|must not|should not|avoid)\b[^.\n]{0,40}\b(?:run|execut|launch)\w*\b[^.\n]{0,30}\btests?\b|\btests?\b[^.\n]{0,30}\b(?:must not|should not|are not to|cannot|can['\u2019]t) be (?:run|executed)\b/i;
const TEST_RULE_QUALIFIER_RE = /\b(?:full|whole|entire|all the|every|each|watch|while|until|before|after|only|again|twice|more than|in parallel)\b/i;
function noTestRule(root: string) {
  const files = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', path.join('.claude', 'AGENTS.md'), path.join('.claude', 'CLAUDE.md')].map((f) => path.join(root, f));
  for (const dir of [path.join(root, '.claude', 'rules'), path.join(root, '.alfred', 'stack', 'rules')]) {   // the native and the store rules
    try { for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.md')) files.push(path.join(dir, f)); } catch { /* no rules folder */ }
  }
  files.push(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'CLAUDE.md'));
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const line = text.split('\n').find((l) => NO_TEST_RULE_RE.test(l) && !TEST_RULE_QUALIFIER_RE.test(l));
    if (line) return `${path.basename(f)}: ${line.trim().slice(0, 160)}`;
  }
  return null;
}

if (payload.hook_event_name === 'Stop') {
  // State hygiene, once a Stop (hook-prelude.mts sweepStale, audit 2026-10-08 S9): this hook's markers and the Stop-chain
  // markers past 7 days go, and its log keeps its newest 256KB past 1MB.
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    const logDir = envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    if (typeof pre.sweepStale === 'function') { pre.sweepStale(logDir, 'guard-stop-'); pre.sweepStale(logDir, 'alfred-stop-held-'); pre.capLog(path.join(logDir, 'guard-stop-contract.log')); }
  } catch { /* no prelude: nothing swept */ }
  // ALFRED_CODE_MAXIMUM_RUN_AGENTS (agent-cap.mts, required inside a try - a copy without it runs unchanged): the main
  // session's Stop reconciles the agent registry against the payload's background_tasks. It never decides.
  let agentCap: typeof import('./agent-cap.mts') | null = null;
  try { agentCap = require('./agent-cap.mts') as typeof import('./agent-cap.mts'); } catch { /* no module: no cap */ }
  if (agentCap) agentCap.stopReconcile(payload, process.env);
  try { settleAskFixed(); } catch { /* the ask-fixed rows wait (below); never decides */ }
  // The scoring backstop (scoringOwed, above): a close that owes a Scored: line and lacks it is held ONCE per typed prompt
  // - the SCORING-HELD marker names the cycle - so a grader's notification turn is never held again. It runs before the
  // stopHeld exit (R17): a rewrite after this hook's own hold for another reason is still judged. A grader seat still
  // running is the loop's own wait; a seat's own Stop never owes it. Fail-open: a throw reads as not owed.
  let scoringOwes = false;
  let scoringHold = '';
  if (!payload.agent_id && payload.transcript_path) {
    try {
      const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
      const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
      const state = typeof pre.scoringState === 'function' ? pre.scoringState(root, payload.session_id) : null;
      if (state && state.usable && !seatLive(/(?:^|:)output-scoring$/)) {
        const { owed, cycle, unbacked } = scoringOwed(state, pre, root);
        scoringOwes = Boolean(owed);
        const marker = owed ? pre.scoringHeldFile(root, payload.session_id) : null;
        let held = '';
        try { if (marker) held = fs.readFileSync(marker, 'utf8').trim(); } catch { /* no marker: this session never held */ }
        if (marker && held !== cycle) {
          fs.mkdirSync(path.dirname(marker), { recursive: true });
          fs.writeFileSync(marker, `${cycle}\n`);
          if (unbacked) ledgerRow({ tool: '', mode: 'probe', kind: 'scoring-receipt-unbacked', reason: 'probe: a Scored: line with no rounds.log release or final behind it - held' });
          blockDetail('scoring', owed);
          scoringHold = `Stop: this request owes a grade - ${owed} - and the close carries no Scored: line the loop wrote. `
            + `${unbacked ? 'The Scored: line here has no rounds.log release behind it; only the line scorecard.js next prints after the loop counts. ' : ''}`
            + 'Run the mode-output-scoring loop on that output now and close with the Scored: line `next` prints; '
            + 'where no seat can grade, its Fallback (a SELF grade) applies. Held once for this request.\n';
        }
      }
    } catch { /* fail-open: the backstop never breaks a Stop */ }
  }
  // the hold's exit stays outside the fail-open try: a runner whose exit throws (shell-guards-command.mts runGuard) must not have it swallowed
  if (scoringHold) {
    process.stderr.write(scoringHold);
    process.exit(2); // guard-ask: Stop hold
  }
  // The agent cap's one continuation: a dispatch the cap denied this prompt, and the count under the cap again - held
  // once per `.denied` file (deleted first), never while the scoring is owed its grade, before the stopHeld exit as the
  // backstop is. communication-reminder off stands it down (capGates' canContinue): that hook scopes `.denied` to its prompt.
  if (agentCap && !scoringOwes) {
    const again = agentCap.stopContinue(payload, process.env);
    if (again) {
      blockDetail('agent-cap-continue', (again.match(/\d+/) ?? [])[0]);
      process.stderr.write(`${again}\n`);
      process.exit(2); // guard-ask: Stop hold
    }
  }
  // Only a continuation THIS hook caused stands down; one a sibling Stop hook caused is judged once more, and this
  // hook still blocks at most once per cycle (hook-prelude.mts, the Stop chain - audit 2026-10-08 S1).
  // A close written right after this hook's own hold is a Stop the chain passes unread (the temp-project drive of
  // 2026-11-27), so a run close there ends the run first. Any other close goes on to every hold below - the rotation ask,
  // the auto-fields hold - and ends the run in the AUTO-RUN section (review 2026-11-27, finding 2).
  if (stopHeld(payload)) {
    endRunOnClose(payload, payload.last_assistant_message);
    parkedOnHeldPass(payload, payload.last_assistant_message);
    process.exit(0);
  }
  // The probes below count per TURN, and a continuation is the same turn - they read only the turn's own Stop.
  const continuation = !!payload.stop_hook_active;
  // The harness sends the turn's final text as `last_assistant_message` (Stop / SubagentStop) and
  // documents the transcript as written ASYNCHRONOUSLY - it can lag the in-memory turn, which is
  // how a live decision stop reads as the previous turn's clean close. The field wins; the
  // transcript tail is the fallback for a build that does not send it.
  let text = typeof payload.last_assistant_message === 'string' ? payload.last_assistant_message : '';
  if (!text.trim()) {
    let last = lastAssistantMessage();
    // A close the transcript has not flushed yet reads as the turn's previous row - a tool call - and passed unjudged:
    // 'Say the word when you want it pushed.' was written 97ms before the Stop summary, its replay blocks, and no row
    // recorded the pass (audit 2026-10-10 C15, fbfc2de4). So a tool-ended or missing read waits once, 300ms, and reads
    // again; a close found only on the retry writes one `no-tail` probe row, so a late flush is counted.
    const toolEnded = (l: AssistantRow | null) => !l || l.message.content.some((b: Block) => b && b.type === 'tool_use');
    if (toolEnded(last)) {
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); } catch { /* no wait: judged on the first read */ }
      const again = lastAssistantMessage();
      if (!toolEnded(again)) {
        last = again;
        ledgerRow({ tool: '', mode: 'probe', kind: 'no-tail', reason: 'probe: the close was not on disk at the first read - judged on the 300ms retry' });
      }
    }
    if (!last) { breadcrumb('Stop: no assistant message readable - passing'); process.exit(0); }
    const blocks = last.message.content;
    const hasToolUse = blocks.some((b: Block) => b && b.type === 'tool_use');
    if (hasToolUse) {
      // The turn ended on a tool call, not prose - nothing to judge. LOGGED, never denied: how often a
      // Stop lands here is the number that says whether this early exit hides closes it should read.
      ledgerRow({ tool: '', mode: 'skip-tool-end', kind: 'tool-ended-turn', reason: 'skip: the turn ended on a tool call - logged, not judged' });
      process.exit(0);
    }
    text = blocks.filter((b: Block) => b && b.type === 'text').map((b: Block) => b.text || '').join('\n');
    if (!text.trim()) { breadcrumb('Stop: merged message carries no text - passing'); process.exit(0); }
  }
  // Fenced spans are PAYLOAD, not prose: the fresh-session contract asks the turn to end with a
  // paste-ready resume block, and judging inside that fence made this hook block its own mandated
  // deliverable (measured: DONE_RE matched `green` and PENDING_RE matched `NOT pushed`, both inside
  // the fence; replay exit 2 at both window tiers). the answer hook's proseOf() strips
  // fences the same way - this is the same rule for the contract check.
  const prose = text.replace(/(`{3,})[\s\S]*?\1/g, ' ');
  const tail = prose.slice(-1500); // the offer lives at the end of the turn
  userStepRest = '';
  userStepClose = userCommandHandoff(text);
  // C16: one note when the close's `auto:` lines outnumber the auto-answer rows since the run marker's start (the session's start
  // with no marker). Context on exit 0 (Stop's `hookSpecificOutput.additionalContext`, code.claude.com/docs/en/hooks) - never a
  // `decision: block` of its own; a Stop held for another reason (exit 2) carries it after the block reason. The note continues the turn once, like a hold, but is not shown as an error; its own continuation
  // (`stop_hook_active`) and a seat's Stop (a seat's reply goes to its dispatcher) get none. It is written in the exit handler,
  // since this Stop path has many exits and no other stdout write.
  if (!payload.agent_id && !payload.stop_hook_active) {
    try {
      if (unrecordedAutoLines(text, autoAnswerRowsSince(runStartMs()))) {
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
  const closeWhole = closeProse(prose.slice(-16 * 1024));
  // ... and the done/pending halves read it with code spans, paths and negations removed (see
  // closeProse): each of those cost a measured false block on a close that asked nothing.
  // A line opening `Deferred by you:` names what the user deferred through an ask answered THIS turn, and is nothing owed
  // - the cross-track contract with validate's close (audit 2026-10-11 SD10: 'Acknowledge and defer' was answered at the
  // run's own credential ask, the close listed the rotation as still owed, and the block forced a 142k restate, sessions
  // 6288ad94 and 757a4ac0). Without such an answer in the turn the line is judged like any other.
  // With no transcript to read (a replay, a harness that sends none), the mandated line is taken at its word - the
  // judge's own reading (retune 3.7.1: 'Deferred by you: committing ..., until you have reviewed it' held a close).
  const deferredLines = DEFERRED_BY_YOU_RE.test(tail) && (deferAnsweredThisTurn() || turnUnread());
  const closeText = deferredLines ? tail.split('\n').filter((l) => !DEFERRED_BY_YOU_LINE_RE.test(l)).join('\n') : tail;
  const closeTail = closeProse(closeText);
  // The pending half reads no QUOTED output (audit 2026-10-20 H9, 7ec6c7db: '15f00b6c (not pushed)' quoted git's own line
  // and held the close): a single-quoted span, and a parenthetical right after a sha or a code span, are what an earlier
  // step printed, never the close's own item. Only that half - a hand-back is still read in them.
  const pendingTail = closeProse(pendingProse(closeText).replace(QUOTED_OUTPUT_RE, ' '));
  // The phrase list only ever covered the shapes MEASURED in the corpus, so an ordinary
  // decision question ('What's the deploy target?', 'Which one should we go with?') walked
  // straight past it (reproduced). A turn that ends on a question and hands nothing to a tool is
  // the shape the contract is about, whatever words it uses.
  const endsOnQuestion = /\?["')\]]*\s*$/.test(tail.trim())
    || /\b(which|what|who|where|when|how|should|do you|would you|prefer)\b[^?]{0,120}\?\s*$/i.test(tail.trim());
  // ...but a question ABOUT something already settled, or a rhetorical aside mid-report, is not a
  // stop: require the question to be the turn's last word, which the tests above already encode.
  const closeDone = doneProse(closeWhole);
  // A close in ANOTHER LANGUAGE (retune 3.7.1, the user's ruling: no non-English text in plugin code) is read on
  // language-neutral signals only: the close labels the stack keeps in English in any reply language
  // (alfred-interaction.md - `Result:`, `Progress:`, `Not run:`, `Left for you:`, `Deferred by you:`) and the close's
  // shape. Done is a `Result:` line or a `Progress: N of M` with N past 0; owed is a `Progress:` short of M, a `Not run:`
  // or a `Left for you:` line. A close carrying none of them passes - a stated limit, not a miss to fix with a word list.
  // `Leftovers:` alone is no signal: read as owed, it would hold 5 corpus closes in another language that the labels
  // release, each listing the user's own manual steps and live checks.
  const neutral = (latinShare(prose.slice(-16 * 1024)) ?? 1) < NEUTRAL_LATIN_SHARE;
  const progress = progressOf(closeText);
  const labelDone = RESULT_LABEL_RE.test(closeText) || (!!progress && progress.n > 0);
  const labelOwed = (!!progress && progress.n < progress.m) || OWED_LABEL_RE.test(closeText);
  // The diff held for the user's review is the tree's standing state, not a hand-back (the judge's own release; retune
  // 3.7.1: 7 sampled closes held on 'the diff stays uncommitted for your review' alone) - blanked before closeProse, whose
  // negation read ('Nothing is committed - the diff is waiting ...') would otherwise leave its 'for your review' behind.
  // A step gated on work that reports ('I will finish the run once it reports') is owed when the registry shows nothing
  // running (6ed392a5: the same close is status 3s after a verifier launched, and a stall once the registry is empty).
  // The question test is shape alone there too: only a close ENDING on '?' asked it (a '?' inside a list of inputs the
  // close still owes is no ask the prose-ask branch can read in that language - 1 corpus close, 'Progress: 20 of 21').
  const doneBase = neutral
    ? labelDone && labelOwed && !/\?["')\]*_]*\s*$/.test(tail.trim())
    : DONE_RE.test(closeDone) && (PENDING_RE.test(pendingTail) || handsBackAhead(closeProse(closeText.replace(DIFF_HOLD_RE, blankLines)))
      || (GATED_STEP_RE.test(closeTail) && liveBackgroundWork() === false)) && !/\?/.test(tail);
  // Each exemption below is named, and the first that fires on a close the base test held writes one `mode: probe`,
  // `kind: done-close-exempt` row naming it (audit 2026-10-20 H9: the exemptions wrote nothing, so a change to one -
  // C03 - could not be measured). The order and the short circuit are the old chain's.
  const handed = doneBase && handsBack(closeTail);
  const DONE_EXEMPTIONS: Array<[string, () => boolean]> = [
    // A command only the user can run, handed to them (userCommandHandoff), is their step, not the model's pending move.
    // the step the hand-off unblocks ('not pushed yet: npm needs your login') is no other pending item
    ['user-command', () => userStepClose && !userStepRest.split(/(?<=[.!?])\s+|\n/).some((x) => PENDING_RE.test(x) && !USER_ONLY_RE.test(x))],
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
    ['background-job', () => !handed && /\b(ci|pipeline|workflow|build|suite|tests?|job|deploy(ment)?)\b[^.\n]{0,40}\b((still )?(running|in progress|queued|pending)|in the background|backgrounded)\b/i.test(tail)],
    ['background-idiom', () => !handed && /\b(in the background|backgrounded|i'?ll report back|watching (it|the run|for))\b/i.test(tail)],
    ['background-waiter', () => !handed && BACKGROUND_RE.test(tail) && WAITER_RE.test(tail)],
    // ...and a close that says the run itself has nothing pending is finished, not stalled.
    ['nothing-pending', () => nothingPending(tail, closeTail)],
    // ...and a close in another language, with work this session launched still out in the registry or the transcript:
    // the English wait words cannot read it, so the work itself decides (retune 3.7.1).
    ['neutral-live-work', () => neutral && liveBackgroundWork() === true],
    // ...and a close over work this session launched that is still out, named as running or waited on, is a
    // status line (2.1.6 H4) - read late, since it is the one test that opens the transcript.
    ['own-work-running', () => ownWorkRunning(closeTail, tail)],
    // ...and the answer to the user's own status or time question ('How much time is left?') while work this session
    // launched is still out in the registry: a report they asked for, not a stall (usage audit 2026-11-03 U10, 629719b3).
    ['status-question', () => STATUS_QUESTION_RE.test(newestTypedPrompt().trim()) && registeredWork() === true],
    // ...and the answer to any typed question, with or without work out (session audit 2026-11-27 B12, S04). A DECISION put to
    // the user in the reply ('Up to you if we push today', 'Your call') is no answer, and keeps the hold, as in `answersInfoRequest`.
    ['typed-question', () => typedQuestion(newestTypedPrompt()) && !DECISION_OFFER_RE.test(closeTail)],
    // ...an answer to the user's question listing only other people's or deferred items (f450ea64), and the mandated
    // close after the user picked the fresh-session option this turn (69dbed46: 'Nothing is committed or pushed' read as
    // done + pending, and the resume block was forced out again at 132.4k) - audit 2026-10-10 C15.
    ['answers-others-open', () => answersOthersOpen(closeTail)],
    ['fresh-picked', () => freshPickedThisTurn()],
    // ...and, with no transcript to show the pick, a close that IS the hand-off: a fenced paste block naming `/clear` or a
    // fresh session (retune 3.7.1: 4 corpus closes, each after the pick; a readable transcript with no pick still holds).
    ['resume-unread', () => turnUnread() && fencedPasteShown(text) && RESUME_HANDOFF_RE.test(prose)],
    // ...and an answer to a request for information from a turn that changed nothing (audit 2026-10-11 SD10, 2ca8e8ee;
    // the read-only survey and the typed question of audit 2026-10-20 C03 ride it).
    ['answers-info-request', () => answersInfoRequest(closeTail)],
  ];
  const doneExempt = doneBase ? (DONE_EXEMPTIONS.find(([, fires]) => fires())?.[0] ?? null) : null;
  const doneClose = doneBase && !doneExempt;
  if (doneExempt) {
    ledgerRow({ tool: '', mode: 'probe', kind: 'done-close-exempt', exempt: doneExempt,
      reason: `probe: a done close with a pending item passed - ${doneExempt}`, detail: { exempt: doneExempt } });
  }
  // The done-gate PROBE, log-only since 2026-09-25 (the user's ruling: rely on the skill's description
  // and the flows that load it, and count the misses). A claim over a turn with a source edit writes
  // one row per turn - `unrun` when the last edit came after the last run (or none ran), `ran` when a
  // run followed it - and never holds the close. It runs BEFORE every branch that can hold: a held
  // close's continuation arrives with stop_hook_active, so a probe placed after one never ran.
  // Everything it reads sits inside one try, so nothing it does can skip the branches below.
  try {
    const claim = !continuation && !partOff('guard-stop-contract', 'done') ? doneClaim(prose) : null;
    const work = claim ? turnWork() : null;
    const outcome = !work ? null : work.lastEdit ? 'unrun' : work.lastKept && work.lastRun ? 'ran' : null;
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const probed = outcome && work && `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-donegate-${safe(payload.session_id || 'nosession')}-${safe(work.turnKey)}.probed`;
    if (probed && work && !fs.existsSync(probed)) {
      try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
      const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd());
      ledgerRow({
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
    const phrase = continuation ? null : rationalization(prose);
    const work = phrase ? turnWork() : null;
    const evidence = !work ? null : work.red.length ? 'red' : work.skipped.length ? 'skipped' : work.skipEdit ? 'skip-edit' : null;
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const probed = evidence && work && `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-rationalization-${safe(payload.session_id || 'nosession')}-${safe(work.turnKey)}.probed`;
    if (probed && work && !fs.existsSync(probed)) {
      try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
      ledgerRow({
        tool: '', mode: 'probe', kind: 'rationalization', reason: `probe: a dismissal after ${evidence === 'red' ? 'a red run' : 'a skipped test'} - logged, not held`,
        detail: { phrase, evidence, red: work.red, skipped: work.skipped, skipEdit: work.skipEdit },
      });
    }
  } catch { /* an unreadable turn logs nothing, and the branches below still run */ }
  // Two FLOW probes, log-only (audit 2026-10-10, T4 cross-track - the rate is read before anything holds): a turn that
  // loaded habits-execution-strategy and wrote no `Execution:` line after it (349e4825), and a source edit after a
  // typed prompt that followed the plan's `Completed:` stamp, with no new plan file (9a4ef375) - one row per turn and
  // one per stamp. Main session only: a seat's transcript is not the cycle's.
  if (!continuation && payload.hook_event_name === 'Stop') {
    try {
      const ex = execLineMissed();
      const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
      const probed = ex && ex.missed && !/(?:^|\n|[.;!?]\s+)\s*(?:[-*+]\s*)?\**Execution\**\s*:/i.test(prose)
        && `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-execline-${safe(payload.session_id || 'nosession')}-${safe(ex.turnKey)}.probed`;
      if (probed && !fs.existsSync(probed)) {
        try { fs.writeFileSync(probed, new Date().toISOString()); } catch { /* a lost marker logs the turn twice at most */ }
        ledgerRow({ tool: '', mode: 'probe', kind: 'execution-line', reason: 'probe: habits-execution-strategy loaded and no `Execution:` line after it - logged, not held' });
      }
    } catch { /* an unreadable turn logs nothing */ }
    // A third, once per session: a session whose edits spanned 2+ files with no habits-execution-strategy load before its
    // first edit (7f8803eb). The flag rides the flow state, so the row is written once.
    try {
      const f = flowState();
      const skip = strategySkippedOverFiles(f);
      if (skip) {
        try { fs.writeFileSync(flowStateFile(), JSON.stringify({ ...f, noStrategyLogged: true })); } catch { /* logs once more at most */ }
        ledgerRow({ tool: '', mode: 'probe', kind: 'no-execution-strategy',
          reason: 'probe: edits across 2+ files with no habits-execution-strategy load before the first - logged, not held', detail: skip });
      }
    } catch { /* an unreadable transcript logs nothing */ }
    try {
      const f = flowState();
      if (f.flow && f.completed !== null && f.editAfterAt > f.completed && !f.planAfter && f.postCloseLogged !== f.completed) {
        try { fs.writeFileSync(flowStateFile(), JSON.stringify({ ...f, postCloseLogged: f.completed })); } catch { /* logs once more at most */ }
        ledgerRow({ tool: '', mode: 'probe', kind: 'post-close-edit',
          reason: 'probe: a source edit after the plan\'s Completed stamp, with no new plan file - logged, not held',
          detail: { file: f.editAfterFile, ungated: /(?:^|\n)\s*(?:[-*+]\s*)?\**ungated\**\s*:/i.test(prose) } });
      }
    } catch { /* no flow state - no row */ }
  }
  // A live credential that has entered this session outranks every other close: it cannot be
  // undone by a later turn, and the transcript keeps the value whatever happens next. This branch
  // runs FIRST and fires on a clean close too - three measured exposures ended exactly there.
  const exposure: { route: string, key?: string } | null = ROTATE_ASK_ON && !askJustAnswered() && !rotateAskAnswered()
    ? (ROTATE_RE.test(prose) ? { route: 'close' } : (() => { const row = secretExposure(); return row && !askedExposure(row) ? { route: 'shape', key: row.key } : null; })())
    : null;
  // With nobody at the terminal (hook-prelude.mts unattended - print mode, never an SDK session) the ask
  // cannot be answered and only replaced the final answer (pilot 3, 2 of 12 finals): one ledger row per
  // exposure records it instead, keyed on the row that exposed it, and the close stands.
  if (exposure && unattended(payload)) {
    const key = exposure.key || crypto.createHash('sha1').update(prose).digest('hex').slice(0, 16);
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const marker = `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-rotate-${safe(payload.session_id || 'nosession')}-${key}.logged`;
    if (!fs.existsSync(marker)) {
      try { fs.writeFileSync(marker, new Date().toISOString()); } catch { /* a lost marker logs the exposure twice at most */ }
      ledgerRow({ tool: '', mode: 'unattended', kind: 'rotate-ask',
        reason: `skip: a credential entered this session (${exposure.route === 'close' ? 'named for rotation in the close' : 'a shape the model was sent'}) and no person can answer here (print mode or auto-run) - logged, not held` });
    }
  } else if (exposure) {
    // Which of the two routes found the credential, in the ledger row - they are tuned separately.
    blockDetail('rotate-ask', (prose.match(ROTATE_RE) || [])[0] || 'secret shape in a tool result or a pasted message');
    process.stderr.write(
      ROTATE_ASK_HEAD + ' - either named for rotation in this\n' +
      'turn, matched by shape in a tool result, or pasted into the chat. Measured seven times in\n' +
      'the audited corpus:\n' +
      'the run states it as a closing bullet, the user reads it and does not act (19m, 1h40m,\n' +
      'and one that quit 2m02s later with the token still live). A pasted or printed secret\n' +
      'CANNOT be unsent - it is in the transcript on disk and in every later request - so the\n' +
      'only open question is whether it gets rotated. Per alfred-security.md, end this turn with ONE AskUserQuestion:\n' +
      "'Rotate it now (Recommended)' and 'Acknowledge and defer'. Name the credential by its KEY\n" +
      'and its shape only - never repeat the value, and never pass it to a tool.\n' +
      'This ask comes once: answered, it covers every credential already in this session, and only\n' +
      'a new exposure asks again. guard-stop-contract:rotate in ALFRED_CODE_HOOKS_OFF turns it off.',
    );
    process.exit(2); // guard-ask: Stop hold
  }
  // Under a live AUTO waiver a solve-task run asks nothing, so the ask branch's FLOW STOP FIELDS check never runs and a
  // waived close went out with none of Result / Progress / Leftovers, its headline contradicting its own leftovers (audit
  // 2026-10-10 C09, c6142301). The fields are the MODEL's to write - no person is asked - so this one holds a done close
  // even with nobody at the terminal, once per Stop cycle (the chain marker). Not while work this session launched is
  // still out: a progress note over a running seat ('Chain A's fix delta is done ... Waiting on chain B') is no close,
  // and the fields belong to the close that comes after the notice (audit 2026-10-20 C02, 71d5428a, 3a8a1ee3).
  if (!continuation && autoLive(payload) && (DONE_RE.test(closeDone) || /\b(?:built|verified|implemented|pushed|merged|shipped)\b/i.test(closeDone))
    && !fieldsStamped(prose) && solveTaskCycle() && liveBackgroundWork() !== true && !runStoppedNow(payload) && !(typedQuestion(newestTypedPrompt()) && readOnlyTurn())) {
    blockDetail('auto-fields', 'solve-task close under AUTO without Result / Progress / Leftovers');
    process.stderr.write('This solve-task close went out under the AUTO waiver without its THREE named fields. A waived stop still\n'
      + 'prints them, because the morning reader has nothing else: restate the close with `Result:` (one line plus the\n'
      + 'artifact path), `Progress:` (<N> of <M> steps) and `Leftovers:` (what this run started and did not finish, or\n'
      + '`none`) - and a headline that agrees with the leftovers. Nothing else changes. missing: '
      + missingFields(prose).map((n) => `\`${n}:\``).join(', '));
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
  const autoStamp = payload.agent_id ? null : stampOf(payload);
  const autoMarker = autoStamp && autoStamp.live && autoStamp.session && /^AUTO\b/.test(autoStamp.first) ? runMarkerOf(payload) : null;
  let markerStat = null;
  try { markerStat = autoMarker ? fs.statSync(autoMarker) : null; } catch { markerStat = null; }
  // The parked list's hold runs last among the holds: a close met every check above first, and a hold that fired carried the list itself.
  parkedHold(payload, text);
  if (markerStat && endRunOnClose(payload, prose)) process.exit(0);
  if (markerStat && endRunOnTypedStop(payload, autoMarker)) process.exit(0);
  if (markerStat) {
    // A run waiting on work it launched itself is not idle: that work's completion notice re-invokes the session, so
    // nobody needs to send it back. Held anyway, every such wait cost one full-context turn that only restated the
    // wait - 9 in 71d5428a, 5 in 8a1fb350, ~3.4M tokens across the bundles (audit 2026-10-20 C02). The registry or the
    // transcript decides (liveBackgroundWork), never the close's wording; an idle run with nothing out is still held.
    // A command only the user can run, handed to them (userCommandHandoff), is a wait the run cannot end itself: sent back,
    // the run was told to put an ask the user-step check then denies (review 2026-12-07).
    if (userStepClose) {
      ledgerRow({ tool: '', mode: 'auto', kind: 'auto-wait', reason: 'auto-run: the run handed the user a command only they can run - not held' });
      process.exit(0);
    }
    if (liveBackgroundWork() === true) {
      ledgerRow({ tool: '', mode: 'auto', kind: 'auto-wait', reason: 'auto-run: the run waits on work this session launched - its notice wakes the run, not held' });
      process.exit(0);
    }
    const nth = countAutoContinue(autoStamp?.session, markerStat.mtimeMs);
    if (nth >= AUTO_CONTINUE_CAP) {
      if (nth === AUTO_CONTINUE_CAP) {
        ledgerRow({ tool: '', mode: 'auto', kind: 'auto-continue-cap', detail: { count: nth, marker: autoMarker },
          reason: `auto-run: the ${AUTO_CONTINUE_CAP}th Stop under this run marker passes - the run was sent back ${AUTO_CONTINUE_CAP - 1} times; the marker stands until the run's close or /alfred-code:mode:auto-run off` });
      }
      process.exit(0);
    }
    blockDetail('auto-continue', autoStamp?.first.slice(0, 120));
    process.stderr.write(`auto-run is on and its run is not closed (${autoMarker} stands). This is a note to the model,\n`
      + 'not a question to the user: go on with the run\'s next step now, or close the run.\n'
      + 'While the user is away (no typed prompt in the last 10 minutes) take each stop\'s (Recommended) option; while they are at the terminal put each ask to them. If the run is finished,\n'
      + `print its close with its \`Done:\` and \`Left for you:\` lines (or \`Result:\` and \`Leftovers:\`) - the hook then removes ${autoMarker}, which ends this run; never delete it yourself and never ask the user to; ${(() => { try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).autoLasts(process.env.CLAUDE_PROJECT_DIR || payload.cwd || ''); } catch { return 'auto-run stays on for the session until'; } })()}\n`
      + '/alfred-code:mode:auto-run off. If it waits on work this session started, end the turn with one line saying so; if the next\n'
      + 'step needs the user - an ask that must wait (open it \'waits for you: <why>\' and mark the safe option), or an outward act (push, publish, post, send) they have not approved, whether its ask is open or was answered in words - put that ask once now (for a series, one ask covering the rest of it) and end the turn on it; never restate it in prose.');
    process.exit(2); // guard-ask: Stop hold
  }
  // Every branch below asks a PERSON something - a decision, a pending step, a fresh session - and
  // with nobody at the terminal (hook-prelude.mts unattended) the block only buys another turn. The
  // probes above still log, and so does the credential branch - its row is the record of the exposure.
  if (unattended(payload)) {
    if (proseAsk(tail) || doneClose || endsOnQuestion) {
      ledgerRow({ tool: '', mode: 'unattended', kind: proseAsk(tail) ? 'prose-ask' : doneClose ? 'done-close' : 'ends-on-question',
        reason: 'skip: auto-run is on, or this is a print-mode run - no person is asked, logged, not held' });
    }
    process.exit(0);
  }
  // The fresh-session pick's close carries the paste text in a fenced block (RESUME_PICK_RE above) - held once per cycle.
  const pointsAbove = !fencedPasteShown(text) && RESUME_ABOVE_RE.test(text.replace(/```[\s\S]*?```/g, ' ')) && !fencedPasteShown(shownSinceTyped());
  if ((pointsAbove || resumePickedThisTurn()) && !fencedPasteShown(text)) {
    blockDetail('resume-block', pointsAbove ? 'a close pointing at a resume block above with none shown' : 'a fresh-session pick closed with no fenced paste text');
    process.stderr.write((pointsAbove ? 'This close points at a resume block above, and none is on screen. Rewrite it as the\n'
      : 'The user picked the fresh session, and this close gives them nothing to paste. Rewrite it as the\n')
      + 'RESUME BLOCK: one line saying where to run it (the project root) and to type /clear first; then the paste text\n'
      + 'ALONE in its own fenced block - the flow\'s command naming its plan or state file and nothing more (the file says\n'
      + 'where it picks up), or the prompt that carries the work on; then at most two lines, outside the fence, on what the\n'
      + 'fresh session does first and what follows.\n'
      + 'Never point at a block printed earlier. No new work in this chat.');
    process.exit(2); // guard-ask: Stop hold
  }
  if (!proseAsk(tail) && !doneClose && !endsOnQuestion) {
    // The turn closed cleanly - the work is DONE, which is the only moment this offer belongs at.
    // Past the window-scaled trigger, ask once per cost step whether to carry on here or resume
    // fresh; a turn that already made the offer, and a session already asked at this cost step,
    // both pass untouched.
    const usage = (() => { const l = lastAssistantMessage(); return (l && l.contextUsage) || null; })();
    if (!usage || FRESH_OFF) process.exit(0);
    const ctx = (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.input_tokens || 0);
    // null = this window's trigger is 0, which is the user switching the offer off.
    const _fresh_at = ctxThreshold();
    if (_fresh_at === null || ctx <= _fresh_at) process.exit(0);
    if (FRESH_RE.test(prose)) process.exit(0); // the OFFER is prose - a fenced example is not one
    // The user's question at an open ask is answered first (2026-11-10): the offer waits for a clean close with none.
    if (userQuestion()) {
      breadcrumb('Stop: fresh-session offer deferred, the user\'s question at an open ask is answered first');
      process.exit(0);
    }
    if (freshAskAnsweredThisTurn()) {
      breadcrumb('Stop: fresh-session offer skipped, a fresh-session ask was answered this turn');
      process.exit(0);
    }
    // The last offer is this hook's own block OR the newest fresh-session ask answered in any turn (audit 2026-10-11
    // SD11, 7f8803eb): the choice made one typed turn back is not re-asked before the carry grows past the step.
    const since = Math.max(lastBlockCtx(), typeof fresh.freshAskAnsweredCtx === 'function' ? fresh.freshAskAnsweredCtx() : 0);
    // THE POST-CYCLE RE-OFFER (usage audit 2026-11-03 U13): an offer declined while a plan cycle closed held the next
    // scope at the full carry, the step since the decline outliving the cycle. After the plan's `Completed:` stamp a
    // declined offer counts as spent only until the next typed turn: that turn's clean close re-offers once per stamp.
    const cycle = since && ctx < since * REOFFER_GROWTH ? postCycleReoffer() : null;
    if (since && ctx < since * REOFFER_GROWTH && !cycle) {
      breadcrumb(`Stop: fresh-session offer skipped, ctx ${ctx} has not grown ${REOFFER_GROWTH}x since ${since}`);
      process.exit(0);
    }
    // 'The work in this turn is finished' is false while a seat this session dispatched is still out: the offer went out
    // 3s after a verifier launched, the resume was picked and the seat was killed and re-dispatched (audit 2026-10-10
    // C09, bba03dad). Deferred, not spent - the next clean close after the work ends makes it.
    if (liveBackgroundWork() === true) {
      breadcrumb('Stop: fresh-session offer deferred, work this session launched is still running');
      process.exit(0);
    }
    if (!paysAt('stop', ctx)) {
      breadcrumb(`Stop: fresh-session offer skipped, ctx ${ctx} does not pay back with the cache warm`);
      process.exit(0);
    }
    recordBlockCtx(ctx);
    // any offer made after the stamp and a typed turn spends that cycle's one re-offer
    markCycleOffered();
    if (cycle) breadcrumb(`Stop: fresh-session offer re-made once after the plan's Completed stamp and a typed turn, ctx ${ctx} under ${REOFFER_GROWTH}x since ${since}`);
    blockDetail(cycle ? 'fresh-session-post-cycle' : 'fresh-session', `ctx ${ctx} > trigger ${_fresh_at}`);
    process.stderr.write(
      // The old text claimed a resume 'costs roughly a tenth' - a ratio no measurement held, which reached users verbatim
      // inside the option descriptions they then acted on. State the absolute numbers instead, the ones the model can
      // actually read: this turn's own per-message context, the session's cold floor and the break-even.
      `The work in this turn is finished. ${fresh.payText(ctx, fresh.freshVerdict(ctx))}\n` +
      `Quote those absolute numbers, never a ratio. Before continuing here, put the choice to the user with ONE\n` +
      `AskUserQuestion call: first option 'Resume in a fresh session (Recommended)' carrying those\n` +
      `numbers, second option continuing here. Say in the description that the harness's own\n` +
      `auto-compaction would recover a similar floor unaided, so what the resume buys is the\n` +
      `difference plus keeping the choice theirs. If they pick the resume, answer with a short ack\n` +
      `and the paste-ready\n` +
      `resume block only - do not start new work in this chat. Add nothing else to this turn: the\n` +
      `report you just wrote stands.`,
    );
    process.exit(2); // guard-ask: Stop hold
  }
  // Both remaining branches DEMAND an AskUserQuestion. If one was just answered - or declined with
  // 'clarify', which the harness answers by instructing prose - the decision is already settled and
  // demanding it again is the measured failure documented at askJustAnswered().
  // ...unless the close hands the user a NEW action to run and report back on ('Run the pull, then tell me when it's
  // done'): the answer settled the ask before it, not this one (audit 2026-10-11 SD10, session d9035363 - the block
  // this exemption skipped was answered in one click).
  // The user met an open ask with a question (userQuestion, 2026-11-10): an offer is held with its own words - no new ask
  // this turn - and a clarifying close after a read-only answer passes. It sits before askJustAnswered, whose 3-call
  // window would let every close through, the offer included.
  // Both read-only: a turn that edited, ran a write or launched work keeps today's hold (the spec; final review Important 1).
  const openQuestion = userQuestion();
  // A question the user typed with no ask open is the same case (triage 6a): a read-only turn answered it.
  const answeredReadOnly = openQuestion ? readOnlyTurn(openQuestion.fromRow) : !partOff('guard-stop-contract', 'question') && typedQuestion(newestTypedPrompt()) && readOnlyTurn();
  if (answeredReadOnly && proseAsk(tail)) {
    blockDetail('question-turn-offer', proseAskMatch(tail) || tail.trim().slice(-80));
    process.stderr.write(
      (openQuestion ? 'The user met the open decision with a question, and this turn answers it.\n' : 'The user typed a question, and this read-only turn answers it.\n') +
      'you answered a question - end on the answer; the open decision waits for the user\'s next message. Drop the\n' +
      'closing offer and put no new ask in this turn - the decision comes back when their next message picks, approves or\n' +
      'says go on. A clarifying question back is fine; an offer to change something waits for that decision.');
    process.exit(2); // guard-ask: Stop hold
  }
  if (answeredReadOnly && endsOnQuestion) {
    ledgerRow({ tool: '', mode: 'probe', kind: 'discussion-close', reason: `probe: a ${openQuestion ? openQuestion.kind : 'typed'} question${openQuestion ? ' at an open ask' : ''}, answered read-only and closed on a question - logged, not held` });
    process.exit(0);
  }
  if (askJustAnswered() && !(doneClose && USER_RUN_WAIT_RE.test(closeTail))) {
    breadcrumb('Stop: an AskUserQuestion was just answered or declined - not re-asking');
    process.exit(0);
  }
  if (doneClose && !proseAsk(tail)) {
    blockDetail('done-close', `${(closeDone.match(DONE_RE) || [])[0]} + ${(closeTail.match(PENDING_RE) || [])[0] || handBackText(closeTail)}`);
    process.stderr.write(
      'This turn reports the step done and leaves the next action pending, stated as a fact\n' +
      'rather than asked. Measured across four projects: that close draws a literal "are you\n' +
      'finished?" from the user 2-22 minutes later. Per alfred-interaction.md, put the pending decision (continue or stop,\n' +
      'which deliverable next) through ONE AskUserQuestion call with the options you already\n' +
      'have in mind, recommended one marked. An uncommitted diff is held for the user\'s review:\n' +
      'a commit waits for their own word (GIT-PREFERENCES.md), and a commit or publish choice is\n' +
      'habits-commit-checkpoint\'s own ask, marked as its template marks it - one mark in every\n' +
      'home (audit 2026-10-10 C18, 0824440b: three homes marked three options, the user\n' +
      'overrode the mark 3 of 3 times). A deferred item either side still owes - a check the user runs, an id\n' +
      'someone sends, a step put off - is pending: it goes in the ask, never under a\n' +
      '\'nothing pending\' line - except an item the user deferred through an ask answered this\n' +
      'turn, which goes on its own line opening \'Deferred by you:\' and is not owed. An owed action\n' +
      'that is yours and needs no decision (a reprint, a re-run, a step a tool you hold can do) is\n' +
      // audit 2026-10-20 C03: 7ec6c7db asked 'Reprint the block?', 1b432dd2 offered only user-side options
      'done in this turn, never asked. Only when\n' +
      'nothing at all is owed, say so in one line with no open next action and stop.',
    );
    process.exit(2); // guard-ask: Stop hold
  }
  if (askRefusedThisTurn()) {
    ledgerRow({ tool: '', mode: 'probe', kind: 'prose-after-refused-ask', reason: 'probe: two asks this turn refused by a hook, then a prose question - logged, not held' });
    process.exit(0);
  }
  blockDetail(proseAsk(tail) ? 'prose-ask' : 'ends-on-question',
    proseAskMatch(tail) || tail.trim().slice(-80));
  // The fresh-session cue used to be the literal '~150k tokens per message' - a number that is only
  // this session's trigger on a 200k window. On a 1M one the real trigger is 400,000, so two re-asks
  // measured at 267k and 352k were told to add an option the mechanism did not want (and correctly
  // did not carry). Print what this session actually measures and what this window actually uses.
  const _carry = (() => {
    const l = lastAssistantMessage();
    const u = (l && l.contextUsage) || null;
    return u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
  })();
  const _trigger = ctxThreshold();
  // the trigger and what lowered it, in the banner's own words (fresh-session.mts triggerText, 2026-11-10); an engine
  // older than the hook has no triggerText and the bare number stands
  const _triggerSaid = (() => { try { return fresh.triggerText(fresh.ctxThresholdWhy()) || `${Math.round((_trigger ?? 0) / 1000)}k`; } catch { return `${Math.round((_trigger ?? 0) / 1000)}k`; } })();
  const freshLine = COMPACT_INSTEAD
    ? `This session compacts instead of offering a fresh session (${COMPACT_WHY}), so no resume option belongs in the ask.\n`
    : _trigger === null
    ? 'The fresh-session offer is switched off on this install, so no resume option is expected.\n'
    : (_carry
      ? `This session carries ~${Math.round(_carry / 1000)}k tokens per message and this window's\n`
        + `fresh-session trigger is ${_triggerSaid} - past it, the resume option belongs in the\n`
        + 'same ask.\n'
      : `This window's fresh-session trigger is ${_triggerSaid} per message and this turn's own\n`
        + 'carry could not be read - past the trigger, the resume option belongs in the same ask.\n');
  const pendingOwed = ((closeTail.match(PENDING_RE) || [])[0] || '').trim();
  process.stderr.write(
    'This turn ends on a decision-shaped question in prose. Per alfred-interaction.md a\n' +
    'blocking ask goes through the AskUserQuestion tool - a prose-only question gets skipped\n' +
    'in live runs (measured stalls: 13 minutes to 37 hours; one security decision died at\n' +
    '/exit). Re-emit the pending decision as ONE AskUserQuestion call with concrete options\n' +
    '(recommended one marked). ' + freshLine +
    // The restate escape let 'I can start the M2 plan ... whenever you want' come back as 'The M2 plan ... starts on
    // your word' - the same offer as a statement, which no later Stop re-judges (audit 2026-10-10 C15, 7491ab75). A
    // close that also names pending work holds a decision by definition, so it gets no escape.
    (pendingOwed
      ? `This close also names pending work ('${pendingOwed}'), so it holds a decision: restating it\n`
        + 'as a statement is no exit - the ask is. '
      : 'If the turn truly holds no decision -\n'
        + 'the question was rhetorical or informational - restate the close WITHOUT question\n'
        + 'phrasing and stop. ') +
    'If AskUserQuestion is not available in this session, keep the\n' +
    'plain-text options and stop - the flows\' own no-tool exit.',
  );
  process.exit(2); // guard-ask: Stop hold
}

// The context at which this session last blocked an ask for carrying no fresh-session option.
// The FIRST block is what makes the choice informed; repeating it on every later ask only
// prints an error the user has already answered (reported from a real session sitting at ~203k
// per message, where every ask opened with the same red block). So the offer is re-required
// only when the context has grown by half again since the last block - 150k -> 225k -> 337k:
// still an escalation, but one that tracks the cost actually growing rather than the ask count.
function lastBlockCtx() {
  try {
    return parseInt(fs.readFileSync(blockStateFile(), 'utf8'), 10) || 0;
  } catch {
    return 0;
  }
}
function recordBlockCtx(ctx: number) {
  try { fs.writeFileSync(blockStateFile(), String(ctx)); } catch { /* never let state break the gate */ }
}
// The post-cycle re-offer's facts (usage audit 2026-11-03 U13): a plan's `Completed:` stamp with a typed turn after it
// (flowState), no re-offer made for that stamp yet (the `.cycle` marker beside the block record holds the stamp's byte
// offset), and no fresh-session choice answered after that typed turn - one made since stands. Returns the stamp's offset
// as a string, or null.
function postCycleReoffer() {
  try {
    const f = flowState();
    if (f.completed === null || !f.typedAfter) return null;
    if (readCycleMarker() === String(f.completed)) return null;
    const ask = typeof fresh.freshAskAnswered === 'function' ? fresh.freshAskAnswered() : { at: -1 };
    if (ask.at > f.typedAfterAt) return null;
    return String(f.completed);
  } catch { return null; }
}
// function declarations, never consts: the Stop branch above runs before this line is reached
function cycleMarkerFile() { return blockStateFile().replace(/\.blocked$/, '.cycle'); }
function readCycleMarker() { try { return fs.readFileSync(cycleMarkerFile(), 'utf8').trim(); } catch { return ''; } }
function markCycleOffered() {
  try {
    const f = flowState();
    if (f.completed !== null && f.typedAfter) fs.writeFileSync(cycleMarkerFile(), String(f.completed));
  } catch { /* never let state break the gate */ }
}
function blockStateFile() {
  // the engine names it (fresh-session.mts stopOfferFile), so the tick hold reads the same record
  if (typeof fresh.stopOfferFile === 'function') return fresh.stopOfferFile(payload);
  const key = String(payload.transcript_path || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-fresh-${key}.blocked`;
}


// --- PreToolUse on AskUserQuestion: INJECT the judgement notes, DENY only a house-voice slip -------
// This branch used to DENY an ask that carried no fresh-session option. That enforced the right
// thing at the wrong moment: the denial landed mid-response, so the run stopped the work it was
// doing to rebuild a question and the user watched a red block open every turn. The answer is not
// to abandon the surface - it is to stop deciding on it. The judgement notes below are emitted as
// `hookSpecificOutput.additionalContext`: presence only, never ranking an option. That context lands
// NEXT TO THE TOOL RESULT (code.claude.com/docs/en/hooks, 'Add context for Claude'), and an ask's
// result is the user's answer - so every note is worded for that moment ('the ask just answered ...
// verify, and re-ask if the answer depends on it'), never 'fix it before sending' (I3, 2.1.4 audit).
// The one exception is the ask's own house voice (5): deterministic, mechanical to fix, and only
// fixable BEFORE the ask ships, so it is denied once per ask text with the corrected strings - the
// guard-layer-table.js pattern. Five separate measured failures land on exactly this surface, and
// four of them have no other route:
//   1. STALE SCOPE - an ask built on a fifty-minute-old `git status`; the sibling was committed and
//      pushed by another agent while the ask was on screen, and the user's answer was discarded
//      whole (third measured instance; the git rule had mandated the fresh read twice, as prose).
//   2. CONTRADICTED REQUEST - two prompts arrived in one turn, the run answered the second and put
//      an ask whose Recommended option asserted the opposite of the first; the user took the
//      recommendation, then re-typed their first prompt verbatim 2m54s later.
//   3. FRESH SESSION - the Stop wiring cannot see a flow whose every stop is a tool call, which is
//      every CONFORMING solve-task run. This is the only route that reaches those mid-turn.
//   4. CREDENTIAL - the rotation choice belongs in the ask the turn is already making.
//   5. HOUSE VOICE - the em-dash / single-quote rule is measured 0 for 10, and an ask's own text is
//      a surface no Stop hook reads at all. The same check runs over the PROSE THIS TURN WROTE
//      BEFORE the ask: no Stop hook reads prose for the house voice (the answer hook's Stop half, which
//      read the final text only, went 2026-10-20), so a report that ends on a tool call is scanned by nobody (measured: 5 em-dashes in one such report, plus two
//      more bundles). The prose half is injection only, because a Stop block cannot unsay text already
//      shipped; the ask's own text is denied once with the corrected strings, because it is not yet shipped.
//   6. FLOW STOP FIELDS - a solve-task stop reports Result / Progress / Leftovers before its ask.
//      Measured across the collection: 13 sessions loaded that contract, 5 used the fields even
//      once, across 109 asks - one session missed all 12 of its own stops.
// The stale-scope note's remote half (read by freshStateReadThisTurn, so declared before the branch runs).
// B5 (session audit 2026-11-27): 'remote' and 'upstream' count only in lowercase and not joined to a hyphen, so a project
// name such as 'Remote-Ops' is no remote state. The note also needs the project root to be a git work tree.
const REMOTE_STATE_RE = /\b(?:merged?|merging|pull request|PRs?|deploy(?:ed|ment)?|pipeline|CI|workflow run)\b/i;
const REMOTE_NAME_RE = /\b(?:remote|upstream)\b(?!-)/;
const namesRemoteState = (text: string) => REMOTE_STATE_RE.test(text) || REMOTE_NAME_RE.test(text);
const insideGitWorkTree = (root: string) => {
  try {
    const run = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['rev-parse', '--is-inside-work-tree'], {
      cwd: root, encoding: 'utf8', timeout: 3000, windowsHide: true,
    }));
    return !run.error && run.status === 0 && String(run.stdout).trim() === 'true';
  } catch { return false; }
};
const REMOTE_READ_RE = /\bgh\s+(?:repo\s+view|api\s+user)\b|\bgit\s+(?:fetch|pull|ls-remote|remote\s+(?:update|show))\b|\bgit\s+(?:log|rev-list|branch|show|merge-base|diff|cherry)\b[^\n;|&]*\s(?:origin|upstream)\/|\bgit\s+branch\b[^\n;|&]*\s(?:-r|-a|--remotes|--all)\b/;
// AUTO-MODE answers the ask (the user's ruling, 2026-10-14). Under a live AUTO stamp the run is the user's own go-ahead, and the
// user's word was 'run everything with the recommended options'. So an ask whose every question marks ONE option
// '(Recommended)' is answered with it - the documented route: `allow` with the questions echoed and an `answers` map in
// `updatedInput` (code.claude.com/docs/en/hooks, 'Tools that require user interaction'), which records a real answer the
// commit gate's `answered:` line can name. An ask with a question that marks none, or two, waits for the user - that is
// the 'ask only when nothing is recommended' half - and so does one whose recommended answer pushes, merges, deploys or
// publishes: auto-mode commits but never ships. A seat has no AskUserQuestion; its parent's ask is the one judged.
// OUTWARD is anything another person sees or nothing local undoes (audit 2026-10-14 HK01, replayed: 'Open the PR',
// 'Post the comment', 'Send it to the team channel', 'Create the GitHub issue', 'Delete the 4 remote branches', 'Ship',
// 'Rotate it now', 'Reset the branch to origin/main' and a database 'Drop it' were all answered, and an answered 'Open
// the PR' is push consent to the commit gate). The ask waits: a false hit costs one wait, a miss acts for the user.
// A money word counts outside a path segment ('/purchases/' in a URL) and not as the cost idiom 'too small to pay for
// seats' - a task-solve approval in auto-mode waited for the user on it (2026-10-16, the user's bug report).
const AUTO_FRESH_RE = /\bfresh session\b|\bresume (?:it |this |the run )?(?:in|from) a (?:new|fresh)\b/i;
// A typed stop since the AUTO stamp (A2d): a typed prompt newer than the stamp file that stopsRun matches. The stamp's own
// start is the run's start, so a stop typed before it belongs to an earlier run, and a typed /task-solve writes a newer run
// marker (never a newer stamp, see `stampCutoffMs`) that starts the answers again. A row with no timestamp cannot be shown
// older, so it reads as current. Pure: rows are parsed objects.
function stoppedSinceStamp(transcriptRows: Row[] | null | undefined, stampMtimeMs: number) {
  return (transcriptRows || []).some((o) => {
    if (!o || o.type !== 'user' || !o.message || o.isCompactSummary || o.isSidechain || !isTypedTurn(o)) return false;
    const text = rowText(o);
    if (harnessPrompt(text)) return false;
    const at = Date.parse(o.timestamp ?? '');
    if (Number.isFinite(at) && at <= stampMtimeMs) return false;
    return stopsRun(text);
  });
}
// The reader for it: the typed rows back to the first one older than the stamp. A transcript that cannot be read is no stop.
function typedStopSinceStamp(stampMtimeMs: number) {
  let seen: Row[] = [];
  try {
    const decided = walkBack(() => {
      seen = [];
      return (o) => {
        if (!o || o.type !== 'user' || !o.message || o.isCompactSummary || o.isSidechain || !isTypedTurn(o)) return undefined;
        seen.push(o);
        const at = Date.parse(o.timestamp ?? '');
        return Number.isFinite(at) && at <= stampMtimeMs ? stoppedSinceStamp(seen, stampMtimeMs) : undefined;
      };
    }, null);
    return decided === null ? stoppedSinceStamp(seen, stampMtimeMs) : decided;
  } catch { return false; }
}
// The time a typed stop is judged against: the later of the stamp FILE's mtime and this session's run marker's (a typed run start
// writes its marker, never a newer stamp, so a stop typed before it ends there: 'stop', then '/task-solve next', answers again).
// The standing switch's stamp is made in memory with no file and a time of now (hook-prelude.mts approvalStamp), which no typed
// prompt is newer than, so it reads 0 where no file is there: a stop typed in this session holds the answers, and a real stamp the
// mode command writes later, or a run marker, is newer and resumes.
function mtimeOf(file: string | null | undefined) {
  try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; }
}
function stampCutoffMs(stamp: NonNullable<ReturnType<Prelude['approvalStamp']>>, input: Payload | null | undefined) {
  let markerFile = null;
  try { markerFile = input ? runMarkerOf(input) : null; } catch { markerFile = null; }
  return Math.max(mtimeOf(stamp.file), mtimeOf(markerFile));
}
// True when the user typed a stop since this session's AUTO stamp: the auto-fields Stop hold reads it, so a stopped run is not held.
function runStoppedNow(input: Payload) {
  const stamp = input.agent_id ? null : stampOf(input);
  return !!stamp && typedStopSinceStamp(stampCutoffMs(stamp, input));
}
// AN ASK AFTER A CLASSIFIER DENIAL WAITS (B3, R4 session b9e1a400 rows 211-222): Claude Code's auto-mode classifier refused a Bash call
// - a user row whose tool_result has is_error true and 'denied by the Claude Code auto mode classifier' in its text, the row carrying
// toolDenialKind 'automode-blocked' - and the next ask, 'Apply this plan?', was auto-answered 'Apply (Recommended)': the user's check
// was taken as the run's go-ahead. The text counts only when the result OPENS with the classifier's message: a failing test or grep that
// quotes the phrase mid-output is no denial. The scan runs back from the newest row and stops at the turn's typed prompt, or at the first ask sent
// since the denial, answered or not (the user saw it, so it settled the matter), so one early denial holds the next ask only.
// The call being judged may already be in the transcript: its own id is no earlier ask.
const CLASSIFIER_DENIAL_RE = /^\s*(?:Error:\s*)?Permission for this action was denied by the Claude Code auto mode classifier/i;
const CLASSIFIER_DENIAL_KIND = 'automode-blocked';
const CLASSIFIER_TAIL_BYTES = 1024 * 1024;
function classifierDeniedThisTurn(transcriptPath: string | undefined, ownCallId = '') {
  try {
    if (!transcriptPath) return false;
    const lines = readTail(transcriptPath, CLASSIFIER_TAIL_BYTES).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const rawLine = lines[i] ?? '';
      if (!rawLine.trim()) continue;
      let row;
      try { row = JSON.parse(rawLine); } catch { continue; }
      if (row && row.type === 'assistant' && !row.isSidechain && row.message
        && (Array.isArray(row.message.content) ? row.message.content : []).some((block: Block) => block && block.type === 'tool_use' && block.name === 'AskUserQuestion' && block.id !== ownCallId)) return false;
      if (!row || row.type !== 'user' || row.isSidechain || !row.message) continue;
      if (isTypedTurn(row)) return false;
      for (const block of Array.isArray(row.message.content) ? row.message.content : []) {
        if (!block || block.type !== 'tool_result') continue;
        const body = resultText(block);
        if (block.is_error === true && (row.toolDenialKind === CLASSIFIER_DENIAL_KIND || CLASSIFIER_DENIAL_RE.test(body))) return true;
        if (block.is_error !== true && ANSWER_RESULT_RE.test(body)) return false;
      }
    }
    return false;
  } catch { return false; }
}
// THE MARKED WAIT (session audit 2026-11-27, B8): an ask that must wait for the user opens its question 'waits for you: <why>'
// and still marks one safe option '(Recommended)', so the user sees a default. Auto-run never answers it. It replaces the old
// unmarked escape ('no option is recommended: <why>'), which showed the user no pick. Only an opener with a reason counts: the
// words in the middle of a question, or the bare prefix, are no wait mark.
const WAIT_PREFIX_RE = /^\s*waits for you:\s*\S/i;
function waitsForUser(question: unknown)
{
    return WAIT_PREFIX_RE.test(String(question || ''));
}
// NO ASK ABOUT THE USER (session audit 2026-11-27, A2b: S03, S05, T17): an ask is for a choice the user can make from where they
// are. A question about their own state or whereabouts ('Where are you?'), or a marked pick that is a step only they can do ('I type
// /task-solve'), is no choice: the model names the step in its reply and ends the turn, or goes on with other work. The check
// runs before the auto-answer, so a run under auto-run never answers it. A pick in the model's voice opens with a verb ('Run the
// tests, then I'll push') and passes. Only the marked label is judged: another option may say what the user does. The phrases
// are tied to the user: 'where are you' ends its sentence ('Where are you running the tests?' is about the tests), and 'stay paused'
// has the run or the user as subject ('Should the watcher stay paused?' is about the watcher).
const USER_STATE_TAIL = String.raw`(?:\s+(?:yet|(?:right\s+)?now))?\s*(?:[?!.]|$)`;
// 'Are you back from lunch?' is the same question as 'Are you back?': the are-you branch takes one short 'from / at / with + 1-3 words'
// before the tail. 'where are you' does not ('Where are you with the migration?' is about the migration).
const USER_STATE_BACK_TAIL = String.raw`(?:\s+(?:from|at|with)\s+[\w'-]+(?:\s+[\w'-]+){0,2})?${USER_STATE_TAIL}`;
const USER_STATE_RE = new RegExp(String.raw`\bwhere (?:are|were) you${USER_STATE_TAIL}|\bare you (?:back|there|away|around)${USER_STATE_BACK_TAIL}`
  + String.raw`|\bshould I wait for you\b|\b(?:should|shall|must) (?:I|we) (?:(?:stay|remain) paused|keep (?:it|this|the run|us|me) paused)\b`
  + String.raw`|^\s*stay paused\s*[?!.]*\s*$|^\s*stay paused\b[^?!.]*\buntil you\b`, 'i');
const USER_STEP_VERBS = new Set(['type', 'run', 'do', 'push', 'commit', 'paste', 'send', 'click', 'open', 'start', 'restart', 'decide',
  'choose', 'pick', 'approve', 'fix', 'handle', 'enter', 'write', 'copy', 'log', 'sign', 'say', 'tell', 'merge', 'deploy', 'install',
  'edit', 'review', 'test', 'check']);
const USER_STEP_I_RE = /^\s*I(?:\s+(?:type|run|do|will)\b|['\u2019]ll\b)/;
const USER_STEP_YOU_RE = /^\s*You\s+([a-z]+)\b/i;
const USER_STEP_REASON = 'name the step in the reply - a command for their own terminal - and end the turn, or go on with other work';
const MARK_TAIL_RE = /\s*\(Recommended\)\s*$/i;
function userStepAsk({ question, marked }: { question: unknown, marked: unknown })
{
    const label = String(marked || '').replace(MARK_TAIL_RE, '');
    const you = USER_STEP_YOU_RE.exec(label);
    const aboutUser = USER_STATE_RE.test(String(question || ''));
    const userStep = USER_STEP_I_RE.test(label) || (!!you && USER_STEP_VERBS.has((you[1] ?? '').toLowerCase()));
    if (!aboutUser && !userStep) return null;
    const what = aboutUser ? 'asks about the user\'s own state or whereabouts' : `marks '${label.slice(0, 80)}', a step only the user can do`;
    return { reason: `Blocked: this AskUserQuestion ${what}. An ask is for a choice the user can make from here: ${USER_STEP_REASON}. `
      + 'A pick in your own voice opens with a verb (\'Run the tests, then I\'ll push\'); reword the ask if it was not about the user.' };
}
const AUTO_TARGET = String.raw`(?:tickets?|issues?|PRs?|pull requests?|MRs?|cards?|threads?|Confluence|Notion|wiki|Jira|Linear)`;
// A ticket key: two to ten capitals or digits led by a capital, a dash, digits (PROJ-12, AB2-7). Not one letter ('X-1'), not
// glued to a word or a dotted name, and not an encoding or standard name ('UTF-8', 'SHA-256', 'ISO-8601', 'RFC-9110'), which
// the rewrite to 'ticket' would turn into an outward target.
const AUTO_TICKET_KEY_RE = /(?<![\w.])(?!(?:UTF|SHA|ISO|RFC)-)[A-Z][A-Z0-9]{1,9}-\d+\b/g;
// A story, task or epic filed in a tracker is a ticket by another name (usage audit 2026-11-19, bcb7d392: 'File this Task in
// Jira ...' -> 'File it' was answered for the user). Raised, submitted, filed, created, opened or added, it holds only with a
// tracker named beside the story, task or epic, and 'file' only as a verb, so 'Raise the limit for parallel tasks', 'Submit
// task 3 to the seat', 'Edit the file the tasks read from', 'Open the task list' and a Storybook story run on. Its own regex, so a wait it causes is counted apart (the auto-ask-waits row's detail).
const AUTO_TRACKER = String.raw`(?:Jira|Linear|YouTrack|GitHub|GitLab|backlog|tracker)`;
const AUTO_FILED = String.raw`(?:stor(?:y|ies)|tasks?|epics?)`;
const AUTO_FILING_VERB = String.raw`\b(?:raise|submit|create|open|add|(?<!\b(?:the|a|an|this|that|its|their|each|one)\s+)file)\b`;
const AUTO_FILING_RE = new RegExp(`${AUTO_FILING_VERB}[^.;?\\n]{0,40}\\b(?:${AUTO_FILED}\\b[^.;?\\n]{0,40}\\b${AUTO_TRACKER}|${AUTO_TRACKER}\\b[^.;?\\n]{0,40}\\b${AUTO_FILED})\\b`, 'i');
// Rotation is a credential act whenever the ask names a credential anywhere ('NPM_TOKEN', 'the creds'); a photo the
// server rotates, with no credential word in the ask, is local work (session f2de8d99).
const AUTO_SECRET_WORD = String.raw`(?<![A-Za-z])(?:keys?|keypairs?|tokens?|secrets?|creds?|credentials?|passwords?|passphrases?|certs?|certificates?)(?![A-Za-z])`;
// 'uploads' is the files, not the act, only after an age word ('older HEIC uploads', 'existing photo uploads'), with no
// act verb before it in its clause ('Run the resize on the older uploads' still waits) and no 'to' after it - every
// other spelling stays the act, the safe side (session f2de8d99, 2026-11-26: a photo-resize ask waited on 'older HEIC
// uploads'; three reviews of 2026-11-27 found the wider readings answered real uploads).
const AUTO_UPLOADS_VERB = String.raw`(?:(?<!\b(?:older|old|existing|earlier|past|previous)\s+(?:(?:heic|jpe?g|png|webp|photos?|images?|media|files?)\s+)?)uploads|(?<=\b(?:retry|retries|resume|re-?run|run|launch|kick\s+off|start|restart|continue|queue|redo|finish|trigger|send|push|re-?upload|upload)\b[^.;?\n]*)uploads|uploads(?=\s+(?:to|into|onto)\b))(?!\s+(?:folder|dir(?:ectory)?)\b)`;
const AUTO_DEFER_ACT = String.raw`(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|releases?|ship(?:s|ping)?|send(?:s|ing)?|post(?:s|ing)?|upload(?:s|ing)?)`;
// A HOLD pick ('Hold', 'Hold - push later', 'Skip the publish', 'Leave them for later', 'Hold - publish when rooms are empty')
// does nothing outward, so its question and the act it names are not read as the act (sessions f2de8d99 and eb8ad61b,
// 2026-11-25..27: 36 'Hold' picks waited for an away user, one for 7.5 hours; session audit 2026-11-27 B14, S01: a hold
// with its act inside a deferral waited too). `holdLabel` says it: the label opens with a hold word, and once each clause
// holding 'later', 'when', 'once', 'after' or 'until' is cut (from that word onward; see `holdLabel`), nothing outward is left. A clause opening with 'then' is
// the next act, never a deferral ('Hold, then push', 'Hold - push later, then open the PR'). Its description still waits
// on a forward act ('then push develop', 'push once CI is green').
const AUTO_HOLD_WORD = String.raw`(?:hold|skip|defer|don'?t|do\s+not|not\s+now|leave|postpone|park|later|keep\s+holding|stop\s+here)`;
const AUTO_HOLD_OPEN_RE = new RegExp(String.raw`^\s*${AUTO_HOLD_WORD}\b(?:\s+(?:(?:the|a|any|both|all|this|that|it|them)\s+)?${AUTO_DEFER_ACT}(?:\s+(?:it|them|both|all|branch(?:es)?|commits?))?)?`, 'i');
const AUTO_CLAUSE_SPLIT_RE = /\s+-\s+|[,;:]/;
const AUTO_DEFERRAL_RE = /\b(?:later|when|once|after|until)\b/i;
const AUTO_NEXT_ACT_RE = /^\s*(?:then|and\s+then|after\s+that|afterwards?)\b/i;
const AUTO_FORWARD_ACT_RE = new RegExp(String.raw`\b(?:then|and\s+then|after\s+that|afterwards?)\b[^.;\n]{0,40}\b${AUTO_DEFER_ACT}\b|\b${AUTO_DEFER_ACT}\b[^.;\n]{0,40}\b(?:when|once|after|as\s+soon\s+as|if)\b`, 'i');
// A pick's own scope statement ('nothing is pushed', 'it is not merged') says what it leaves undone; in the question the
// same words describe a state the pick may act on ('not pushed yet. Do it now?'), so only 'no' / 'never' / 'without'
// negate an act there (review 2026-11-27).
// Its tail is the verb first - 'pushes nothing', 'publishes nothing', 'sends nothing' - and counts only when the clause ends right
// after 'nothing': 'pushes nothing but the tag', 'pushes nothing until CI is green and then pushes' still push.
const AUTO_PICK_SCOPE_RE = /\b(?:not|nothing(?:\s+(?:is|gets|was))?)\s+(?:yet\s+|been\s+)?(?:push|merg|deploy|publish|releas|ship)\w*|\b(?:push|merg|deploy|publish|releas|ship|send)\w*\s+nothing(?=\s*(?:$|[.;)]|\s-\s))/gi;
const AUTO_SERIES_ACTS = String.raw`(?<!\b(?:no|not|without)\s+)\boutward acts?\b`;
const AUTO_SERIES_RE = new RegExp(AUTO_SERIES_ACTS, 'i');
const AUTO_OUTWARD_RE = new RegExp([
  // A negated act is the opposite statement ('Commit locally (no push)', 'without pushing'): session f2de8d99,
  // 2026-11-25..27 - 11 local commit asks waited for an away user on such a line. AUTO_PICK_SCOPE_RE takes the pick's own.
  String.raw`(?<!\b(?:no|never|without)\s+)\b(?:push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment)?|publish(?:es|ed|ing)?|release[sd]?|ship(?:s|ped|ping)?)\b`,
  String.raw`\b(?:pull requests?|merge requests?|PRs?|MRs?)\b`,
  String.raw`\b(?:open|create|raise|submit|file|report)\b[^.;?\n]{0,40}\b(?:issues?|tickets?|bugs?|incidents?)\b`,
  AUTO_FILING_RE.source,
  // The series ask the auto-run contract asks for (one ask for N outward writes, its question naming 'outward acts') waits for
  // the user whatever verb its label uses: a pick made here would read as the user's approval of N writes (final review 2026-11-18).
  // 'no / not / without outward acts' is the opposite statement ('Commit locally - no outward acts') and runs on.
  AUTO_SERIES_ACTS,
  // A comment or a page, ticket or post write holds only with an outward TARGET: a comment on a ticket, a page update aimed at
  // Confluence. The bare words ('Add a comment to the function', 'Update the docs pages', 'Comment out the test', the
  // 'post-install' script) are local work and run on. A ticket key is rewritten to 'ticket' first (`outwardAsk`), because
  // this pattern is case-insensitive and a key shape would read 'post-1' as one. Known false hold: 'Add a comment in the
  // issue parser'.
  String.raw`\bcomment(?:s|ed|ing)?\b(?![- ]out\b)[^.;?\n]{0,40}\b(?:on|to|in)\b[^.;?\n]{0,30}\b${AUTO_TARGET}\b|\bcomment\s+on\b`,
  String.raw`\b(?:update|create|edit|post|add)\b[^.;?\n]{0,40}\b(?:${AUTO_TARGET}\b(?!\s+files?\b)|(?:pages?|comments?|posts?)\b(?!-)[^.;?\n]{0,30}\b(?:on|to|in)\b[^.;?\n]{0,20}\b${AUTO_TARGET}\b)`,
  // ... but not the fresh-session cost line ('this chat sends about 226k tokens with every message', '~254k tokens re-sent
  // per message'), so auto-mode can step past a fresh-session ask. Measured over the 2,656 real recommended questions to
  // 2026-10-16: this and the money-word narrowing below drop 91 of 955 hits, every one a cost line, the pay idiom or a URL
  // path, and add none.
  String.raw`(?<!\btokens\s(?:re-)?)\b(?:post(?:s|ed|ing)?|send(?:s|ing)?|sent|e-?mail(?:s|ed|ing)?|upload(?:ed|ing)?|${AUTO_UPLOADS_VERB}|announc(?:e|es|ed|ing)|notif(?:y|ies|ied))\b(?!-)(?!\s+(?:about\s+|roughly\s+|~)?\d[\d.,]*\s?k?\s+tokens\b)`,
  String.raw`\b(?:delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|prun(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:remote|origin|upstream|branch(?:es)?|tags?|releases?|repo(?:sitor(?:y|ies))?|environments?)\b`,
  String.raw`\breset\b[^.;?\n]{0,40}(?:--hard|\bhard\b|\borigin\b|\bupstream\b|\bbranch\b)`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing)|wip(?:e|es|ed|ing))\b[^.;?\n]{0,40}\b(?:database|db|tables?|schemas?|collections?|data)\b`,
  String.raw`\b(?:drop(?:s|ped|ping)?|truncat(?:e|es|ed|ing))\b[^.;?\n]{0,10}\b(?:it|them)\b[^\n]{0,80}\b(?:database|db|tables?|schemas?)\b`,
  String.raw`\b(?:databases?|db|tables?|schemas?)\b[^\n]{0,80}\bdrop(?:s|ped|ping)?\b`,
  String.raw`\bforce[- ]?push|--force\b|\brotat(?:e|es|ed|ing|ion)\b(?=[\s\S]*${AUTO_SECRET_WORD})|${AUTO_SECRET_WORD}[\s\S]*\brotat(?:e|es|ed|ing|ion)\b|\brevok(?:e|es|ed|ing)\b|(?<![/\w.-])(?:pay(?!\s+for\s+(?:itself|themselves|(?:the\s+|its\s+|their\s+)?(?:agent\s+)?seats?)\b)|purchas(?:e|es|ed|ing)|buy|charg(?:e|ed|ing))\b`,
].join('|'), 'i');
// A BILLED run waits too (auto-run B, 2026-11-04: 'Run it, cap $5 - five billed Sonnet runs' was answered; the user's
// 'fix the gap'). Its words are the bill (`billed`, `bills`, a paid run, spend - not spending time), a negated one
// ('no billed runs') excluded, and a dollar amount. The pick's label and description count always; the question counts
// when the pick does not DECLINE the spend ('Skip it', 'Defer', 'Keep 0', 'Later'), and its amount only in a forward frame
// ('about $41', 'cap $5', '~$18') - a question quoting a cost already measured ('the same cost ($2.96 vs $3.01)') is a
// report. A declining pick is judged on its label alone, so its description may name the bill it declines. Measured over
// the 2,457 distinct recommended questions on the maintainer's machine (2026-11-04): it holds 45, about half real spend
// approvals, the rest naming the billed step as deferred ('asked for separately', 'waits for your word') - a false hit
// costs one wait, a miss spends for the user. `$1` as a regex back-reference reads as an amount (a stated ceiling).
const AUTO_BILL_RE = /(?<!\b(?:no|not|never|non|zero)[- ]?)\b(?:bill(?:s|ed)?|paid\s+(?:runs?|tests?|probes?|proofs?|checks?|calls?|A\/Bs?|evals?|batch(?:es)?)|spend(?:s|ing)?(?!\s+(?:more\s+|less\s+|some\s+|the\s+|a\s+few\s+|a\s+bit\s+of\s+)?(?:time|minutes?|hours?|days?|effort|turns?|rounds?|a\s+while|(?:too\s+)?long)\b))\b/i;
const AUTO_AMOUNT_RE = /(?<![\w`'"$])\$\s?\d|\b\d[\d,.]*\s?(?:USD|dollars?)\b|\bUSD\s?\d/i;
const AUTO_FORWARD_AMOUNT_RE = /(?:\babout|\baround|~|\bup\s+to|\bat\s+most|\bcap(?:ped)?(?:\s+at)?|\bbudget(?:ed)?(?:\s+of)?|\bestimated?(?:\s+at)?|\bexpected|\bworst\s+case(?:\s+of)?|\bspend)\s*(?:of\s+)?(?<![\w`'"$])\$\s?\d|\$\s?\d[\d,.]*(?:\s?-\s?\$?\d[\d,.]*)?\s+(?:expected|estimated|cap|budget|worst\s+case|max(?:imum)?)\b/i;
const AUTO_DECLINE_RE = /^\s*(?:skip|defer|no\b|not\b|don'?t|do\s+not|leave|hold|keep\b|wait|stop|later|none|park|cancel|decline|postpone|off\b|close\b)/i;
function autoBilled(question: string, pick: { label: string, description?: unknown }) {
  if (AUTO_DECLINE_RE.test(pick.label)) return AUTO_BILL_RE.test(pick.label) || AUTO_AMOUNT_RE.test(pick.label);
  const own = `${pick.label} ${pick.description || ''}`;
  return AUTO_BILL_RE.test(own) || AUTO_AMOUNT_RE.test(own) || AUTO_BILL_RE.test(question) || AUTO_FORWARD_AMOUNT_RE.test(question);
}
// The text a pick is judged on, its ticket keys (PROJ-12, case-sensitive) read as the word 'ticket'.
// 'uploads' read as the files stays the files only when the PICK opens with a local verb ('Resize them', 'Fix them') and
// the ask names nothing that sends them; any other ask holding 'uploads' waits - 'The older uploads failed. Resend
// them?' too (fourth review N6, fifth review R5-2; sixth review R6-1: a stem found anywhere - 'reviewers', 'Checked' -
// let 'Transfer them' through).
const AUTO_UPLOADS_LOCAL_RE = /^\s*(?:resize|compress|convert|crop|rotate|optimi[sz]e|rename|clean|tidy|fix|dedupe|re-?encode|thumbnail|delete|remove|archive|sort|count|list|check|inspect|review|scan|tag)\b/i;
// A pick that goes on past its local verb - a second clause, or a place - may send them: 'Fix them, then transfer them',
// 'Archive them to the client's vault' (seventh review).
const AUTO_UPLOADS_MORE_RE = /[,;&+]|\b(?:then|and|also|to|into|onto|on|with|for|via)\b/i;
const AUTO_UPLOADS_ACT_RE = /\b(?:retr|resum|resend|re-?run|run|launch|kick|start|restart|continu|re-?queue|queue|redo|finish|trigger|send|sent|push|sync|move|copy|go\s+out|again|re-?upload(?!s)|upload(?!s)|try)/i;
// THE PICK, READ ON ITS OWN (session audit 2026-11-27, B14, S01: 'Add it to the plan' under a question about a tab cap
// publish waited for the away user). `outwardAsk` reads the picked label and its description. The question counts too only
// when the label names no act of its own: every word of it, the mark aside, is a confirm word ('Yes', 'Go ahead', 'Do it now' - 'now'
// is the one word added to the spec's list, for 'Yes, do it now' to 'not pushed yet. Do it now?'),
// or it is one verb on a bare pronoun ('Rotate it'), since the act is then the question's. The uploads checks keep reading the question as before. Spec row B14.
const CONFIRM_WORDS = new Set(['yes', 'go', 'ahead', 'do', 'it', 'proceed', 'continue', 'sure', 'ok', 'okay', 'apply', 'approve', 'confirm', 'accept', 'run', 'now']);
const WORD_RE = /[a-z']+/g;
const WAIT_WHY_MAX = 160;
const WAIT_LEAD_RE = /^\s*waits for you:\s*/i;
function bareConfirm(label: unknown)
{
    const words = String(label || '').replace(MARK_TAIL_RE, '').toLowerCase().match(WORD_RE) || [];
    return words.length > 0 && words.every((word) => CONFIRM_WORDS.has(word));
}
// One verb on a bare pronoun ('Rotate it now', 'File it', 'Finish them') names no object of its own either: the question says what it
// acts on, so it is read as before. 'Add it to the plan' names one ('the plan') and is not.
const PRONOUN_ACT_RE = /^\s*[a-z][a-z-]*\s+(?:it|them|both|all)(?:\s+now)?\s*$/i;
function actsOnQuestion(label: unknown)
{
    return bareConfirm(label) || PRONOUN_ACT_RE.test(String(label || '').replace(MARK_TAIL_RE, ''));
}
// A deferral cuts from its word onward ('push after CI passes' -> 'push'), so an act BEFORE it stays the pick's own ('Skip the tests
// and publish after CI passes' publishes). When the hold word stands alone in its clause ('Hold', 'Hold the push', 'Hold both for
// now'), a later clause with a deferral is the held act and is cut whole ('Hold, push after CI passes', 'Hold - publish when rooms
// are empty'). A clause opening with 'then' is the next act and is kept.
const HOLD_ALONE_RE = /^(?:(?:it|them|both|all)\s*)?(?:(?:for\s+)?now|here)?$/i;
// The cut ends at the next 'and <act>' or 'then <act>' after the deferral, and that tail stays the pick's own act: 'Hold the push until
// green and deploy now' holds the push and deploys (session audit 2026-11-27, L1-03).
// The tail is a bare imperative act ('and deploy now'), never a noun phrase inside the deferral: no article ('and the deploy until
// Monday', 'and the merge are done') and no noun after the act word ('the push and deploy jobs finish') - deferred-findings wave r1.
const AUTO_DEFER_ACT_NOUNS = String.raw`(?:jobs?|steps?|stages?|checks?|pipelines?|workflows?|runs?|tasks?|phases?|windows?)`;
const AUTO_DEFERRAL_END_RE = new RegExp(String.raw`\b(?:and|then)\s+(?:then\s+)?(${AUTO_DEFER_ACT}\b(?!\s+${AUTO_DEFER_ACT_NOUNS}\b)[\s\S]*)`, 'i');
const cutAtDeferral = (text: string): string =>
{
    const at = text.search(AUTO_DEFERRAL_RE);
    if (at < 0) return text;
    const tail = AUTO_DEFERRAL_END_RE.exec(text.slice(at));
    return tail ? `${text.slice(0, at)} ${cutAtDeferral(tail[1] ?? '')}` : text.slice(0, at);
};
// A pick's DESCRIPTION may say the outward act is held (session audit 2026-11-27 B14, replayed over session eb8ad61b: 5 asks whose
// pick said 'the publish stays your word' waited for an away user). Only two held shapes are cut, and only inside one clause: an
// outward act word DIRECTLY followed by 'waits for you' (or 'for your word', 'OK', 'go'; a wait on CI or a build is no hold), 'stays held', 'is' or 'stays your word', or 'asks you later' / 'asks you first'
// ('the push gate asks you later'), and 'for you to <act>'. Nothing else is read as held: a deferral ('once CI is green I push'),
// a 'then needs', a 'tell me when ...' and 'asks you for the token' leave the act the pick's own (wave T16 round 2).
const AUTO_ACT_WORD = String.raw`\b${AUTO_DEFER_ACT}\b`;
const AUTO_ACT_SERIES = String.raw`${AUTO_ACT_WORD}(?:\s+(?:and|or)\s+(?:the\s+)?${AUTO_ACT_WORD})*`;
const AUTO_HELD_TAIL = String.raw`(?:\s+(?:gate|step|half|part))?\s+(?:still\s+)?(?:waits?\s+for\s+(?:you|your\s+(?:word|OK|go))\b|stays?\s+held\b|(?:is|stays?)\s+your\s+word\b|asks?\s+you\s+(?:later|first)\b)`;
const AUTO_HELD_CLAUSE_RE = new RegExp([
  String.raw`${AUTO_ACT_SERIES}${AUTO_HELD_TAIL}`,
  String.raw`\bfor\s+you\s+to\s+${AUTO_ACT_WORD}`,
].join('|'), 'gi');
const withoutHeldClauses = (description: unknown) => String(description || '').replace(AUTO_HELD_CLAUSE_RE, ' ');
function holdLabel(label: unknown)
{
    const plain = String(label || '').replace(MARK_TAIL_RE, '');
    if (!AUTO_HOLD_OPEN_RE.test(plain)) return false;
    const [first, ...later] = plain.split(AUTO_CLAUSE_SPLIT_RE);
    const heldBy = cutAtDeferral((first ?? '').replace(AUTO_HOLD_OPEN_RE, ' '));
    const holdAlone = HOLD_ALONE_RE.test(heldBy.trim());
    const kept = later.filter((clause) => !(holdAlone && !AUTO_NEXT_ACT_RE.test(clause) && AUTO_DEFERRAL_RE.test(clause)))
        .map((clause) => (AUTO_NEXT_ACT_RE.test(clause) ? clause : cutAtDeferral(clause)));
    const rest = [heldBy, ...kept].join(', ');
    return !AUTO_OUTWARD_RE.test(rest) && !AUTO_FORWARD_ACT_RE.test(rest);
}
// A GRADE UNDER ITS PASS LEVEL waits (B10, T12): the `plan-approval` rule says a plan, spec or design under the pass score waits for
// the user, and an ask to accept it at 60 is that wait. Both numbers are read from the question: 'N/100' and 'level M' or 'pass M'.
// Only a question naming such a draft counts ('inline-plan scored 60/100'): another output's grade ('report scored 70/100 (level 80)')
// is answered as before. The exemption for 'designer-plan' (ruling of the controller, 2026-11-27) is withdrawn: the user's floor
// covers designer grades (A2), so a designer-plan under its level waits, its continue ask included.
// C7 (N06, 2026-11-27) adds two forms of the same grade: 'scored N (level M)', and 'scored N of M' - M of 100 is the maximum and
// the pass level comes from the question as above; an M under 100 is the pass level itself, read only where M is 50 or more and
// the same sentence names a draft ('cap' and 'capped' count only there). 'step 2 of 5' and 'scored 3 of 4 checks' stay no grade.
const DRAFT_WORD_RE = /(?<!\w)(?:inline-plan|plan|spec|design|draft)\b/i;
const GRADE_RE = /\b(\d{1,3})\s*\/\s*100\b/g;
// what a grade follows in its clause: a grade word ('scored', 'graded', 'rated', 'score of') or the draft word itself
const GRADE_LEAD_RE = new RegExp(String.raw`(?:\b(?:scor(?:e|es|ed)|grade[sd]?|rated?)(?:\s+(?:of|at|is|was))?|(?<![\w-])(?:inline-plan|plan|spec|design|draft))\s*:?\s*$`, 'i');
const GRADE_WORD = '(?:scor(?:e|es|ed)|grade[sd]?)';
// a count of other things ('45 of 50 tests') is no grade: one closed set of count nouns, checked right after M
// one word may stand before the noun ('45 of 50 unit tests'); a connector there is no filler ('45 of 50 and tests pass' is a grade)
const COUNT_NOUNS = 'tests|tasks|checks|retries|steps|files|items|workers|rounds|findings|cases|assertions';
const COUNT_FILLER = String.raw`(?:(?!(?:and|or|but|then|with|while|so)\b)[\w-]+\s+)?`;
const GRADE_LEAD = '(?::\\s*|\\s+)(?:(?:is|was|at|of)\\s+)?';
const GRADE_LEVEL_RE = new RegExp(`\\b${GRADE_WORD}${GRADE_LEAD}(\\d{1,3})\\s*\\(\\s*(?:pass(?:ing)?|level)\\b`, 'gi');
const GRADE_OF_RE = new RegExp(`\\b(${GRADE_WORD}|cap(?:ped)?)${GRADE_LEAD}(\\d{1,3})\\s+(?:out\\s+)?of\\s+(\\d{1,3})\\b(?!\\s+${COUNT_FILLER}(?:${COUNT_NOUNS})\\b)`, 'gi');
const PASS_LEVEL_RE = /\b(?:pass(?:ing)?|level)(?:\s+(?:level|score|mark))?\s*[:=]?\s*(?:(?:is|was|of|at)\s+)?(\d{1,3})\b/gi;
// A grade is paired with the pass in its own clause: a clause ends at a ';', at a comma outside parentheses and at 'and' before the
// next draft ('spec 95/100 (pass 90), plan 60/100 (pass 50)').
const CLAUSE_SPLIT_RE = /\s*;\s*|,(?![^()\n]{0,200}\))\s*|\s+and\s+(?=(?:the\s+)?(?:inline-plan|plan|spec|design|draft)\b)/i;
const PASS_MAX = 100;
const SCORING_LEVEL_FALLBACK = 90;
const passLevelsIn = (text: unknown) => [...String(text).matchAll(PASS_LEVEL_RE)].map((hit) => Number(hit[1])).filter((level) => level >= OF_PASS_MIN && level <= PASS_MAX);
// The pass a grade meets when no sentence names one: the scoring level the prelude reads, else 90.
function defaultPassLevel()
{
    try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).scoringLevel(); } catch { return SCORING_LEVEL_FALLBACK; }
}
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+|\n+/;
const OF_PASS_MIN = 50;
function gradeUnderPass(question: unknown)
{
    const text = String(question || '');
    if (!DRAFT_WORD_RE.test(text)) return false;
    // each entry is one grade out of 100 and the passes its own clause (else its sentence) names; none -> the question's, then the default
    const entries = [];
    for (const sentence of text.split(SENTENCE_SPLIT_RE))
    {
        const sentencePasses = passLevelsIn(sentence);
        for (const clause of sentence.split(CLAUSE_SPLIT_RE))
        {
            const clausePasses = passLevelsIn(clause);
            const passes = clausePasses.length ? clausePasses : sentencePasses;
            for (const hit of clause.matchAll(GRADE_RE)) entries.push({ grade: Number(hit[1]), passes, bare: !GRADE_LEAD_RE.test(clause.slice(0, hit.index)) });
            for (const hit of clause.matchAll(GRADE_LEVEL_RE)) entries.push({ grade: Number(hit[1]), passes });
            for (const [, word, got, of] of clause.matchAll(GRADE_OF_RE))
            {
                const grade = Number(got);
                const max = Number(of);
                if (/^cap/i.test(word ?? '') && max >= 100) continue;
                // a pass the clause names is the pass level and M only the maximum - but only a pass of 50 or more and at most M: a round
                // ('pass 2') or a tree level ('level 3') is no pass
                const named = passes.filter((level) => level <= max);
                if (named.length) { if (max === 100) entries.push({ grade, passes: named }); else if (named.some((level) => grade < level)) return true; }
                else if (max < 100 && max >= OF_PASS_MIN && grade < max && DRAFT_WORD_RE.test(sentence)) return true;
                else if (max === 100) entries.push({ grade, passes: [] });
            }
        }
    }
    const questionPasses = passLevelsIn(text);
    const fallback = questionPasses.length ? questionPasses : [defaultPassLevel()];
    // against the default level alone, an N/100 counts only after a grade word or the draft word ('covers 25/100 services' is a count)
    return entries.some(({ grade, passes, bare }) => !(bare && !passes.length && !questionPasses.length)
        && (passes.length ? passes : fallback).some((level) => grade < level));
}
function outwardAsk(question: string, own: string, pickLabel: unknown = '')
{
    const keyed = (text: string) => text.replace(AUTO_TICKET_KEY_RE, 'ticket');
    const plain = keyed(`${question} ${own}`);
    // a series ask for N outward writes names them in the question, whatever its label says (final review 2026-11-18)
    if (AUTO_OUTWARD_RE.test(actsOnQuestion(pickLabel) ? plain : keyed(own)) || AUTO_SERIES_RE.test(question)) return true;
    return /\buploads\b/i.test(plain) && (!AUTO_UPLOADS_LOCAL_RE.test(String(pickLabel)) || AUTO_UPLOADS_ACT_RE.test(plain)
        || AUTO_UPLOADS_MORE_RE.test(String(pickLabel)));
}
// `why` is an optional out object: when the ask waits, `why.text` says why, for the wait's ledger row (B14 Risks).
function autoAnswers(questions: unknown, why: Why = {}): Record<string, string> | null {
  if (!Array.isArray(questions) || !questions.length) return null;
  const answers: Record<string, string> = {};
  for (const q of questions) {
    if (!q || typeof q.question !== 'string' || !Array.isArray(q.options)) { why.text = 'a question the hook cannot read'; return null; }
    // a multi-select ask takes a set, never the one Recommended option: it waits for the user
    if (q.multiSelect) { why.text = 'a multi-select question'; return null; }
    if (waitsForUser(q.question)) { why.text = `waits for you: ${q.question.replace(WAIT_LEAD_RE, '').trim()}`.slice(0, WAIT_WHY_MAX); return null; }
    if (gradeUnderPass(q.question)) { why.text = 'a grade under its pass level'; return null; }
    const marked = q.options.filter((o: AskOption | null) => o && typeof o.label === 'string' && /\(Recommended\)/i.test(o.label));
    if (marked.length !== 1) { why.text = 'no single Recommended option'; return null; }
    // The fresh-session hand-off is never taken: nobody is there to paste its resume block (task-solve's AUTO rule). An
    // ask that recommends it past a trigger gets the next option in the template's order, the smallest safe mode.
    const pick = AUTO_FRESH_RE.test(marked[0].label)
      ? q.options.find((o: AskOption | null) => o && typeof o.label === 'string' && o !== marked[0] && !AUTO_FRESH_RE.test(o.label)) : marked[0];
    if (!pick) { why.text = 'no option left after the fresh-session hand-off'; return null; }
    const holds = holdLabel(pick.label) && !AUTO_FORWARD_ACT_RE.test(withoutHeldClauses(pick.description));
    const own = `${pick.label} ${withoutHeldClauses(pick.description)}`.replace(AUTO_PICK_SCOPE_RE, ' ');
    if (!holds && outwardAsk(q.question, own, pick.label)) { why.text = 'an outward pick'; return null; }
    if (autoBilled(q.question, pick)) { why.text = 'a billed run'; return null; }
    // an ask the English list cannot read waits for the user: a miss could push or post for them, a wait costs one click
    if (unreadable(`${q.question} ${pick.label}`)) { why.text = 'an ask the English list cannot read'; return null; }
    answers[q.question] = pick.label;
  }
  return answers;
}
// The answer is this session's alone: only a stamp naming it (the auto-mode start's `session:` line) answers its asks, as
// only such a stamp holds its Stop. A hand-written AUTO stamp (task-solve's waiver, no session line) is live for every
// session born before it, so it answered a second session's asks in the same project (audit 2026-10-14 HK02, replayed).
const askStamp = payload.tool_name === 'AskUserQuestion' && !payload.agent_id ? stampOf(payload) : null;
// A live auto-mode run of this session takes no fresh-session offer at all - the run's own contract says so (nobody is
// there to paste the resume block), and demanding the option made an approval the run could have answered wait for the
// user (2026-10-16, the user's bug report: task-solve's second cycle in one session). The shape checks below read it.
// A plugin's walks are never auto-run's (the user's ruling, 2026-11-20, widened to every plugin by B3): inside a typed
// /<plugin>:init, update, configure, validate, install or setup the ask goes to the user, the stamp live or not.
const autoStampHere = !!(askStamp && askStamp.live && askStamp.session && /^AUTO\b/.test(askStamp.first));
const walkHere = autoStampHere ? pluginWalk(payload) : '';
// A typed stop since the stamp ends the answers too (A2d): the user is back, and the next ask goes to them.
const runStopped = autoStampHere && !walkHere && typedStopSinceStamp(stampCutoffMs(askStamp, payload));
const autoRun = autoStampHere && !walkHere && !runStopped;
// Auto-run answers an ask only while the user is away (the user's pick, 2026-12-09): a typed prompt under AWAY_AFTER_MS old
// means the user is at the terminal, so the ask waits for them. A print-mode run (`claude -p`) has nobody to answer, and
// under a live stamp `unattended` reads the fresh prompt as presence first, so print mode is read beside it. This gates the
// answering call alone - every other read of autoRun keeps its meaning. With no prelude both are `() => false`, so nothing
// is answered: the safe side.
const autoAnswer = autoRun && (unattended(payload) || printMode(payload));
if (runStopped) ledgerRow({ tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-stopped', reason: 'auto-run answers no ask after the user typed a stop - it goes to the user until the next run starts' });
if (walkHere) ledgerRow({ tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-walk-asks', reason: `auto-run answers no ask inside a plugin's ${walkHere} walk - it goes to the user` });
// A2b runs first: the deny comes before any auto-answer. A throw while judging fails open; the denial's own exit stays outside the try.
if (payload.tool_name === 'AskUserQuestion') {
  let userStepHit: { reason: string } | null = null;
  try {
    const askInput: ToolInput = payload.tool_input || {};
    for (const q of Array.isArray(askInput.questions) ? askInput.questions : []) {
      if (!q) continue;
      const pick = q.multiSelect || !Array.isArray(q.options) ? null : q.options.find((o: AskOption | null) => o && /\(Recommended\)/i.test(String(o.label || '')));
      userStepHit = userStepAsk({ question: q.question, marked: pick ? pick.label : '' });
      if (userStepHit) break;
    }
  } catch { userStepHit = null; }
  if (userStepHit) {
    global.BLOCK_DETAIL = { branch: 'user-step' };
    blockCall(payload, 'route', userStepHit.reason, USER_STEP_REASON);
  }
}
let autoAskWaits = false;   // set where an auto-run ask waits for the user: the notes block below tells the model the answer is theirs
if (autoRun) {
  const input = payload.tool_input || {};
  const waited: Why = {};
  const denied = classifierDeniedThisTurn(payload.transcript_path, payload.tool_use_id);
  if (denied) waited.text = 'an ask after the auto-mode classifier denied a call - the denial is the user\'s to settle';
  if (!denied && !autoAnswer) waited.text = 'you are at the terminal (a typed prompt under 10 minutes old)';
  const answers = denied || !autoAnswer ? null : autoAnswers(input.questions, waited);
  if (answers) {
    const picked = Object.entries(answers).map(([q, a]) => `'${q}' -> '${a}'`).join('; ');
    // The flow stop-field check runs BEFORE this return (audit 2026-10-20 C04): a waived stop still prints its fields.
    let fieldNotes: string[] = [];
    try {
      const qs = Array.isArray(input.questions) ? input.questions : [];
      const text = qs.flatMap((q) => (q ? [String(q.question || ''), String(q.header || ''), ...(q.options || []).flatMap((o: AskOption | null) => (o ? [String(o.label || ''), String(o.description || '')] : []))] : [])).join('\n');
      fieldNotes = flowFieldNotes(qs, text, turnProseBeforeAsk());
    } catch { /* fail-open: the answer goes out without the note */ }
    ledgerRow({ tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-answer', reason: 'auto-mode: answered with the Recommended option',
      detail: { answers: Object.fromEntries(Object.entries(answers).map(([question, label]) => [redactShapes(question), redactShapes(label)])) } });
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'auto-mode: the Recommended option',
      updatedInput: { ...input, answers },
      additionalContext: `auto-mode answered this ask with its Recommended option (${picked}) - auto-run is on. `
        + 'Log it in the run\'s close as `auto: <question> -> <choice>` and go on with the run.'
        + (fieldNotes.length ? `\n\n${fieldNotes.join('\n\n')}` : ''),
    } }));
    process.exit(0);
  }
  // a wait the tracker-filing clause caused names it, so its false holds can be counted from the ledger (usage audit 2026-11-19)
  const filing = (Array.isArray(input.questions) ? input.questions : []).some((q) => q && Array.isArray(q.options) && q.options.some((o: AskOption | null) =>
    o && /\(Recommended\)/i.test(String(o.label || '')) && AUTO_FILING_RE.test(`${q.question} ${o.label} ${o.description || ''}`.replace(AUTO_TICKET_KEY_RE, 'ticket'))));
  ledgerRow({ tool: 'AskUserQuestion', mode: 'auto', kind: 'auto-ask-waits', reason: `auto-mode: the ask waits for the user - ${redactShapes(waited.text || 'no reason recorded')}`,
    ...(filing ? { detail: { clause: 'tracker-filing' } } : {}) });
  autoAskWaits = true;
}
// THE ask-fixed ROW IS SETTLED LATER (audit 2026-10-20, the hooks track's minor list): PreToolUse hooks run in parallel, so
// a sibling gate (guard-layer-table.js) can deny the very call this hook fixed, and the row then counted a fix the user
// never saw. The row waits in `guard-stop-askfixed-<session>.jsonl` with the call's tool_use_id, and this hook's next
// AskUserQuestion or Stop writes it once the call's own tool_result is on disk (hook-prelude.mts toolResultOf) - unless that
// result is a hook's denial (the layer gate's marker, or Claude Code's 'hook error' / 'blocked' wording) or the user's No on a
// hook's `ask` (declinedHookAsk): the user never saw the question. A result not yet written waits; a pending
// row older than a day is written as it stands.
function askFixedFile() {
  return path.join(envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-stop-askfixed-${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
}
function pendAskFixed(row: Record<string, unknown>) {
  if (!payload.tool_use_id) { ledgerRow(row); return; }
  try { fs.appendFileSync(askFixedFile(), `${JSON.stringify({ id: payload.tool_use_id, at: Date.now(), row })}\n`); } catch { ledgerRow(row); }
}
function settleAskFixed() {
  const ASKFIXED_DENIED_RE = /alfred-code layer-table gate|PreToolUse:AskUserQuestion hook (?:error|blocking error)|hook blocked|Blocked: /;
  const file = askFixedFile();
  let pending;
  try { pending = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return; }
  const results: Record<string, ReturnType<Prelude['toolResultOf']>> = {};
  try {
    const pre = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    for (const x of pending) {
      const found = x && x.id ? pre.toolResultOf(payload.transcript_path, x.id, { tailBytes: 4 * 1024 * 1024 }) : null;
      if (found && found.found) results[x.id] = found;
    }
  } catch { /* unreadable: every row waits, or ages out */ }
  const keep = [];
  for (const x of pending) {
    if (!x || !x.row) continue;
    const settled = x.id in results ? results[x.id] : undefined;
    if (settled) { if (!ASKFIXED_DENIED_RE.test(settled.text ?? '') && !declinedHookAsk(x.id, settled)) ledgerRow({ ...x.row, tool_use_id: x.id }); }
    else if (Date.now() - Number(x.at || 0) > 24 * 3600 * 1000) ledgerRow({ ...x.row, tool_use_id: x.id, settled: 'aged' });
    else keep.push(x);
  }
  try { if (keep.length) fs.writeFileSync(file, keep.map((x) => JSON.stringify(x)).join('\n') + '\n'); else fs.rmSync(file, { force: true }); } catch { /* the next run settles it */ }
}
if (payload.tool_name === 'AskUserQuestion') { try { settleAskFixed(); } catch { /* never decides */ } }
// THE RE-ASK (2026-11-10, the user's report on 2.9.0, task-solve): the user met a stop's ask with a question, and the same
// ask came back attached to the answer, three times. While that question is open (userQuestion), the SAME ask - its first
// question equal, case and spacing folded - is denied ONCE per (ask, question) pair: an exclusive marker under the temp
// dir, and the identical second send goes out (the valve, so a model that has a reason to re-ask is never looped). Off
// for a seat, nobody at the terminal (auto-run answers its own asks), and `guard-stop-contract:question`.
let reaskDenied = false;
function reAskDeny() {
  if (payload.agent_id || partOff('guard-stop-contract', 'question') || unattended(payload) || autoLive(payload)) return;
  const qs = (payload.tool_input && Array.isArray(payload.tool_input.questions)) ? payload.tool_input.questions : [];
  const fold = (t: unknown) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const first = fold(qs[0] && qs[0].question);
  if (!first) return;
  const open = userQuestion();
  if (!open || fold(open.askText) !== first) return;
  const tag = crypto.createHash('sha1').update(`${open.askText}\n${open.text}`).digest('hex').slice(0, 12);
  const marker = path.join(os.tmpdir(), `alfred-reask-${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}-${tag}`);
  try { fs.closeSync(fs.openSync(marker, 'wx')); } catch { return; }   // spent (or unwritable): the ask goes out
  const why = `Blocked: the user asked a question - answer it in prose and end the turn. They met this ask with '${open.text.slice(0, 160)}', `
    + 'so it is not answered yet: answer that question, put no ask in this turn, and end it. The ask comes back when their next '
    + 'message picks, approves or says go on - or re-send it unchanged if the answer itself needs their pick now.';
  breadcrumb(`block reask: ${open.kind}`);
  // The ask (guards ask, D1): the prelude asks where a person can answer and denies otherwise. The row below is this site's
  // own and carries the verdict's fields, so the verdict is dropped after it: the exit wrapper must not write a second row.
  let wrote = false;
  let fields = {};
  try { const p = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts'); p.askOrBlock(payload, why, { guard: 'guard-stop-contract', cls: 'route', route: 'answer the user\'s question in prose and end the turn' }); wrote = true; fields = p.verdictFields(); } catch { /* no prelude: today's deny */ }
  ledgerRow({ agent: null, tool_use_id: payload.tool_use_id || null, reason: redactShapes(why.split('\n')[0]).slice(0, 200), detail: { branch: 'reask', kind: open.kind }, ...fields });
  delete hookGlobals.BLOCK_VERDICT;
  if (!wrote) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })); // guard-ask fallback: no prelude
  reaskDenied = true;
  process.exit(0);
}
if (payload.tool_name === 'AskUserQuestion') { try { reAskDeny(); } catch (e) { if (reaskDenied) throw e; } }
if (payload.tool_name === 'AskUserQuestion') {
  const notes = [];
  let askFixed = null;
  // the user's answer to a waited ask is theirs: the model must not log it as an `auto:` pick (second-pass audit C4, N03)
  if (autoAskWaits) notes.push('This ask waits for the user. Their answer is their own: never report it as an auto-run pick.');
  // Set right before the denial's exit inside the try below. A real process never returns from process.exit, but a
  // runner whose exit throws (shell-guards-command.mts runGuard, the suites' in-process runner, scripts/hook-inprocess.mts)
  // would have the fail-open catch swallow it and run the hook on - so the catch lets that throw through.
  let denied = false;
  try {
    // Build the ask's text from its FIELDS. JSON.stringify would introduce double quotes of its
    // own and make the house-voice check fire on every ask ever made.
    const parts = [];
    for (const q of askQuestionsOf(payload.tool_input)) {
      if (!q) continue;
      parts.push(String(q.question || ''), String(q.header || ''));
      for (const o of q.options || []) {
        if (!o) continue;
        parts.push(String(o.label || ''), String(o.description || ''));
      }
    }
    const askText = parts.join('\n');

    // 5. HOUSE VOICE on the ask's own text is the one check here that is deterministic and cheap, and the one
    // whose fix is mechanical - so it DENIES, carrying the corrected strings (I3, 2.1.4 audit): a note would
    // land next to the tool result, which for an ask is the user's answer, and 'fix the text before sending
    // it' arrived after it was sent. Once per ask text and session: the same ask re-sent unchanged passes with
    // the note, so a model that keeps the slip is never looped.
    // Code is not prose (R5, 2.1.5 final review): a string's delimiters in code or JSON stay double
    // (alfred-interaction.md), so a backticked span or a fenced block is blanked before the check and handed
    // back unchanged by the fix - rewriting it corrupted the snippet the corrected ask carried.
    const CODE_SPAN = /```[\s\S]*?```|`[^`\n]*`/g;
    const proseText = askText.replace(CODE_SPAN, (m) => ' '.repeat(m.length));
    // The house dash class (hook-prelude.mts HOUSE_DASH), and a curly double quote is a
    // double quote too - U+201C / U+201D passed the `"` test (audit 2026-10-08).
    const DASH = houseDash.source;
    const voice = [];
    if (new RegExp(DASH).test(proseText)) voice.push('an em- or en-dash (use a single dash)');
    if (/["“”]/.test(proseText)) voice.push('a double quote (use single quotes)');
    const questions = askQuestionsOf(payload.tool_input);
    // 7. FRESH-SESSION NUMBERS. An option to resume fresh is the user's cost decision, and the flows' contract is the two
    // ABSOLUTE numbers - this session's carry and a fresh start's floor. The note route (3) lands after the answer, so
    // an ask that carried the option with no number, or with a stale one, went out as written: 3h46m idle with neither
    // number (audit 2026-10-10 C09, 516e653d), '~192k' quoted 74 minutes after it was measured while the carry was
    // 284.5k (e6a68237). Mechanical, so it is fixed here: the fresh option whose question quotes no number within 20%
    // of the measured carry gets both numbers appended to its description.
    const FRESH_OPT_RE = /\b(?:fresh session|new session|fresh chat)\b/i;
    // isFreshOpt is any option naming a fresh session - checks 10, 13 and 14 read it. The numbers check and check 15 judge
    // only a HAND-OFF (isFreshHandoff, its label): a description that only mentions one ('runs the fresh-session
    // self-check') took the numbers line at 80k (audit 2026-10-20 C07, 8f130789), and a setting is no hand-off (2026-10-29).
    const FRESH_DESC_RE = /^\s*(?:resume|start|continue|run|open|move|hand)\b[^.]{0,40}\b(?:fresh session|new session|fresh chat)\b/i;
    const isFreshOpt = (o: AskOption | null): boolean => !!(o && typeof o === 'object' && (FRESH_OPT_RE.test(String(o.label || '')) || FRESH_DESC_RE.test(String(o.description || ''))));
    let numbers = null;
    if (!FRESH_OFF && questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshHandoff))) {
      const u = (() => { const l = lastAssistantMessage(); return (l && l.contextUsage) || null; })();
      const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
      const quotes = (t: unknown) => [...String(t).matchAll(/(\d{2,4}(?:\.\d+)?)\s?k\b/gi)].map((m) => parseFloat(m[1] ?? '') * 1000)
        .concat([...String(t).matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{5,7})\s*tokens?\b/gi)].map((m) => parseInt((m[1] ?? '').replace(/,/g, ''), 10)));
      const near = (n: number) => Math.abs(n - ctxNow) <= ctxNow * 0.2;
      const stale = questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshHandoff)
        && !quotes([q.question, ...q.options.map((o: AskOption | null) => `${(o && o.label) || ''} ${(o && o.description) || ''}`)].join(' ')).some(near));
      // ...and only where a resume recovers something: at a carry near the cold floor the numbers argue for nothing (C07)
      if (ctxNow > 0 && stale && paysAt('numbers', ctxNow)) numbers = { ctx: ctxNow, floor: coldFloor() };
    }
    // 8. TYPE IT INTO OTHER (OTHER_RE, above).
    // The question and header too (usage audit 2026-11-03 U11: 'write your own in Other' sat in the question).
    const otherQ = questions.find((q) => q && (OTHER_RE.test(`${q.question || ''} ${q.header || ''}`)
      || (Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && OTHER_RE.test(`${o.label || ''} ${o.description || ''}`)))));
    const typeIntoOther = !!otherQ;
    const pickLabels = (() => {
      const labels = (otherQ && Array.isArray(otherQ.options) ? otherQ.options : []).map((o: AskOption | null) => String((o && o.label) || '').replace(/\s*\(Recommended\)\s*$/i, '').trim()).filter(Boolean);
      return labels.length >= 2 ? `'${labels[0]}' / '${labels[1]}'` : "'I have them' / 'Someone else owns them' / 'Defer'";
    })();
    // 9. THE RECOMMENDED MARK (alfred-interaction.md: 'the recommended one marked'). A single-select question with
    // options and none marked '(Recommended)', or more than one, went out in 2 of 11 questions of one session (C26,
    // bda299a8), and the mark goes on the FIRST option (lint check 61's rule for the ask templates). Denied once: the
    // same ask re-sent unchanged passes. No question is exempt for saying why it has no default (B8, session audit
    // 2026-11-27: that escape showed the user no pick): an ask that must wait opens 'waits for you: <why>' and marks the
    // safe option, and auto-run never answers it (waitsForUser).
    const unmarked = questions.filter((q) => {
      if (!q || q.multiSelect || !Array.isArray(q.options) || q.options.length < 2) return false;
      const marks = q.options.map((o: AskOption | null, i: number) => (o && /\(Recommended\)/i.test(String(o.label || '')) ? i : -1)).filter((i: number) => i >= 0);
      return marks.length !== 1 || marks[0] !== 0;
    }).length;
    // 9b. THE MARK AGREES WITH THE QUESTION. A question saying 'Recommended: the alpha site after you deploy the fix branch'
    // marked 'Swap the scripts on production (Recommended)'; the user rejected it to ask which one was meant (audit
    // 2026-10-20 C45, fabea019 L2845). Read only when the question names its pick that way: the marked option shares no
    // content word with it while another option does. Denied once, like the unmarked case.
    const contentWords = (t: unknown) => new Set(String(t).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) || []);
    const STOP_WORDS = new Set(['recommended', 'after', 'before', 'with', 'this', 'that', 'then', 'your', 'from', 'into', 'first', 'them', 'they', 'there', 'will', 'would', 'should', 'which', 'what', 'when', 'here', 'more', 'only', 'just', 'than']);
    const misMarked = questions.filter((q) => {
      if (!q || q.multiSelect || !Array.isArray(q.options) || q.options.length < 2) return false;
      const said = /\brecommended:\s*([^.?!\n]+)/i.exec(String(q.question || ''));
      const marked = q.options.filter((o: AskOption | null) => o && /\(Recommended\)/i.test(String(o.label || '')));
      const markedOne = marked[0];
      if (!said || !markedOne || marked.length !== 1) return false;
      const want = [...contentWords((said[1] ?? ''))].filter((w) => !STOP_WORDS.has(w));
      // the marked option is read whole; another option by its LABEL alone - a word in its description is no pick
      // (usage audit 2026-11-03 U05, ce0b76e6: 'checks' in 'Keep it open' - 'for your own checks' denied a right mark)
      const shares = (o: AskOption, whole: boolean) => { const have = contentWords(whole ? `${o.label || ''} ${o.description || ''}` : `${o.label || ''}`); return want.some((w) => have.has(w)); };
      return want.length > 0 && !shares(markedOne, true) && q.options.some((o: AskOption | null) => o && o !== markedOne && shares(o, false));
    }).length;
    // 10. A NEW CYCLE IN A FINISHED CYCLE'S CHAT. task-solve: a cycle starting after a finished one in the same session
    // recommends the fresh-session hand-off in its first ask - prose, slipped in bda299a8 (C08, ~2.0M avoidable). A
    // typed prompt after this session's plan was stamped `Completed:`, then an ask with no fresh option and a carry a
    // resume would recover, is that ask.
    // Only an ask that opens work counts: a flow stop (its `Result:` field) or an option naming a plan,
    // task-solve, task-design, an approval or a new scope - a plain question after the cycle ('install Node 26 now?') is
    // no new cycle (usage audit 2026-11-03 U09).
    const NEW_CYCLE_ASK_RE = /\b(?:plans?|task-solve|task-design|approve|new (?:scope|cycle))\b/i;
    const opensCycle = questions.some((q) => q && (/\bResult:/.test(String(q.question || ''))
      || (Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && NEW_CYCLE_ASK_RE.test(`${o.label || ''} ${o.description || ''}`)))));
    let newCycle = null;
    if (opensCycle && !FRESH_OFF && !autoRun && !questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshOpt))) {
      const fs2 = flowState();
      if (fs2.flow && fs2.completed !== null && fs2.typedAfter) {
        const u = (() => { const l = lastAssistantMessage(); return (l && l.contextUsage) || null; })();
        const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
        if (ctxNow > 0 && paysAt('new-cycle', ctxNow)) newCycle = { ctx: ctxNow, floor: coldFloor(), at: fs2.completed };
      }
    }
    // 11. APPROVAL OVER NOTHING SHOWN. An ask to approve, post, file or execute something is answered on what the chat
    // showed: no text since the user's last typed turn that carries the thing it names (at least SHOWN_MIN characters,
    // naming its noun) is a blind approval (audit 2026-10-11, session 2ca8e8ee: a 6-stage plan and a ticket comment were
    // approved unseen, then the user typed 'show me it here'). Denied once per ask text, like the others: an ask whose
    // subject sits in a file the user has open is re-sent unchanged and passes.
    const blind = approvalOverNothingShown(questions);
    // 12. A SMALL CLOSE WITH NO REVIEW RECEIPT (smallCloseOwesReview, below) - denied once per ask text: the verifier runs
    // before the close is put to the user, not after the answer.
    const noReview = (() => { try { const f = flowState(); return f.flow ? smallCloseOwesReview(f, `${turnProseBeforeAsk()}\n${askText}`) : null; } catch { return null; } })();
    // 13. A FRESH-SESSION OPTION WHERE THE SESSION COMPACTS INSTEAD (hook-prelude.mts compactCause, the user's ruling of
    // 2026-10-14). The flows' stop asks offer the hand-off from their own text; here the session compacts and goes on, so
    // the option is dropped - mechanical, so the fix is handed back: a '(Recommended)' mark it carried moves to the first
    // option left, listed first.
    const compactFresh = COMPACT_INSTEAD && !payload.agent_id && questions.some((q) => q && Array.isArray(q.options) && q.options.some(isFreshOpt));
    // 14. A FRESH OPTION POINTING AT A BLOCK 'ABOVE' that the chat never showed (RESUME_ABOVE_RE, the 2026-10-17 usage
    // audit) - the block comes after the pick, so the pointer is rewritten to say that. Mechanical, fixed in place.
    const pointsAbove = !compactFresh && questions.some((q) => q && Array.isArray(q.options) && q.options.some((o: AskOption | null) => o && isFreshOpt(o)
      && new RegExp(ASK_ABOVE_RE.source, 'i').test(`${o.label || ''} ${o.description || ''}`))) && !fencedPasteShown(shownSinceTyped());
    // 15. A FRESH-SESSION HAND-OFF THAT DOES NOT PAY BACK (the cache-aware verdict, spec 2026-10-28 section 4): check 13's
    // drop with the verdict in place of COMPACT_INSTEAD, and it only removes. Judged on a single-select question's hand-off
    // options (isFreshHandoff); never with its part off (`guard-stop-contract:fresh-ask`), under FRESH_OFF or auto-run,
    // for nobody at the terminal, in a seat, at ctx 0 or an unmeasured floor, or when the user's newest typed prompt names
    // a fresh or new session, chat or conversation, /clear, clearing the context or starting over - the user asked, so the
    // answer may recommend it.
    let handoff: { ctx: number, v: ReturnType<Fresh['freshVerdict']> } | null = null;
    if (!partOff('guard-stop-contract', 'fresh-ask') && !FRESH_OFF && !autoRun && !unattended(payload) && !payload.agent_id
      && questions.some((q) => q && !q.multiSelect && Array.isArray(q.options) && q.options.some(isFreshHandoff) && !q.options.every(isFreshHandoff))) {
      const u = (() => { const l = lastAssistantMessage(); return (l && l.contextUsage) || null; })();
      const ctxNow = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
      if (ctxNow > 0 && !/\b(?:fresh|new) (?:session|chat|conversation)\b|\/clear\b|\bclear (?:the |this )?(?:context|chat|conversation)\b|\bstart over\b/i.test(newestTypedPrompt())) {
        const v = fresh.freshVerdict(ctxNow);
        if (!v.unmeasured && !v.pays) handoff = { ctx: ctxNow, v };
      }
    }
    const dropHandoff = !!handoff;
    if (voice.length || numbers || typeIntoOther || unmarked || misMarked || newCycle || blind || noReview || compactFresh || pointsAbove || dropHandoff) {
      const fixProse = (t: unknown) => (voice.length ? String(t).replace(new RegExp(`\\s*${DASH}\\s*`, 'g'), ' - ').replace(/["“”]/g, "'") : String(t));
      const fixAbove = (t: unknown) => (pointsAbove ? String(t).replace(ASK_ABOVE_RE, 'the resume block, printed after this answer') : String(t));
      const fix = (t: unknown) => String(t).split(/(```[\s\S]*?```|`[^`\n]*`)/).map((s: string, i: number) => (i % 2 ? s : fixProse(s))).join('');
      const k = (n: number) => `~${Math.round(n / 1000)}k`;
      const numberLine = numbers ? ` Measured now: ${fresh.payText(numbers.ctx, fresh.freshVerdict(numbers.ctx))}` : '';
      // A stale figure the ask already states ('Last measured: ~157k ...') is REPLACED by the fresh one, never left beside
      // it (usage audit 2026-11-03 U12, b2aa04d4: two contradicting figures in one ask).
      // A token figure only - after a colon, or one with its k (final review M3: 'measured 3 suites' is a count) - and up to its
      // sentence's end, a '.' before a space or the end (a '.' inside '1.5x' cut the question there).
      const MEASURED_RE = /\b(?:last )?measured(?::\s*~?\d[\d.,]*k?|\s+~?\d[\d.,]*k)\b[^\n]*?\.(?=\s|$)/i;
      const restated = (q: AskQ) => !!numbers && typeof q.question === 'string' && MEASURED_RE.test(q.question);
      const MARK = /\s*\(Recommended\)/i;
      const dropBy = (test: (o: AskOption | null) => boolean) => (opts: Array<AskOption | null>) => {
        const kept = opts.filter((o: AskOption | null) => !test(o));
        if (kept.length === opts.length || !kept.length || kept.some((o: AskOption | null) => o && MARK.test(String(o.label || '')))) return kept;
        if (!opts.some((o: AskOption | null) => o !== null && test(o) && MARK.test(String(o.label || '')))) return kept;
        return [{ ...kept[0], label: `${String(kept[0]?.label || '').replace(MARK, '')} (Recommended)` }, ...kept.slice(1)];
      };
      const dropFresh = dropBy(isFreshOpt);
      // a question of hand-offs alone is left as written: dropping them all leaves nothing to take (the final review, 2026-10-29)
      const dropHandoffs = (opts: Array<AskOption | null>) => (opts.every(isFreshHandoff) ? opts : dropBy(isFreshHandoff)(opts));
      const fixed: Array<AskQ | null> = questions.map((q) => (q && typeof q === 'object' ? {
        ...q,
        ...(q.question !== undefined ? { question: restated(q) ? fix(q.question).replace(MEASURED_RE, numberLine.trim()) : fix(q.question) } : {}),
        ...(q.header !== undefined ? { header: fix(q.header) } : {}),
        ...(Array.isArray(q.options) ? { options: (compactFresh ? dropFresh(q.options) : dropHandoff && !q.multiSelect ? dropHandoffs(q.options) : q.options).map((o) => (o && typeof o === 'object' ? { ...o, label: fix(o.label || ''), description: (isFreshOpt(o) ? fixAbove(fix(o.description || '')) : fix(o.description || '')) + (numbers && isFreshHandoff(o) && !restated(q) ? numberLine : '') } : o)) } : {}),
      } : q));
      // check 15's drop leaves a question with one option only where it removed one; that question is refused, naming it
      const lone = (q: AskQ | null, i: number) => q && Array.isArray(q.options) && q.options.length < 2
        && Array.isArray(questions[i]?.options) && (questions[i]?.options?.length ?? 0) > q.options.length;
      const leftAlone = dropHandoff ? fixed.find(lone) : null;
      const tooFew = (compactFresh && fixed.some((q) => q && Array.isArray(q.options) && q.options.length < 2)) || !!leftAlone;
      // the deny names a lone question's option to take, so the re-send carries only the questions still worth asking
      const resend = fixed.filter((q, i) => !lone(q, i));
      const notPay = dropHandoff && handoff ? fresh.notPayText(handoff.ctx, handoff.v) : '';
      if (dropHandoff && handoff) ledgerRow(fresh.verdictRow('fresh-ask', handoff.ctx, handoff.v));
      const key = crypto.createHash('sha1').update(askText).digest('hex').slice(0, 16);
      const marker = `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-askvoice-${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}-${key}.denied`;
      // Once per ask text: a marker that cannot be written where HOOK_LOG_DIR points is written under the temp dir, and
      // one that cannot be written at all denies nothing - a missing log dir denied the same ask on every re-send.
      // The new-cycle reason also holds once per Completed stamp, so a re-worded ask is not denied for it again.
      // Spent only where this hook DENIES (audit 2026-10-20, the hooks track's minor list): an ask fixed in place denies
      // nothing, and a sibling gate that denied the same call (guard-layer-table.js) must not cost the re-sent ask its deny.
      let first = true;
      const spend = () => {
        try { fs.writeFileSync(marker, '', { flag: 'wx' }); } catch (e) {
          if (codeOf(e) === 'EEXIST') first = false;
          else {
            try { fs.writeFileSync(path.join(os.tmpdir(), path.basename(marker)), '', { flag: 'wx' }); } catch { first = false; }
          }
        }
        return first;
      };
      if (newCycle) {
        try { fs.writeFileSync(`${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-newcycle-${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}-${newCycle.at}.denied`, '', { flag: 'wx' }); }
        catch { newCycle = null; }
      }
      const mechanical = voice.length || numbers || compactFresh || pointsAbove || dropHandoff;
      const fixesInPlace = mechanical && !tooFew && !(typeIntoOther || unmarked || misMarked || newCycle || blind || noReview);
      if (!fixesInPlace) spend();
      // A MECHANICAL-ONLY ask is fixed IN PLACE (the 2026-10-17 usage audit: an ask refused only for its missing
      // fresh-session numbers cost a red block and a re-sent ask, and the hook already held the corrected one). The
      // questions go out as `fixed` through `updatedInput` with no permissionDecision, so the dialog is the user's as
      // ever (the guard-unapproved-dispatch.js Explore-brief route; code.claude.com/docs/en/hooks: updatedInput 'replaces
      // the entire input object'), and one `mode: rewrite` row counts it apart from the block rate. A question the drop
      // would leave with one option, or any reason with no mechanical fix, still denies once below.
      if (fixesInPlace) {
        askFixed = fixed;
        const what = [voice.length ? 'its dashes and double quotes' : '', numbers ? 'the fresh option\'s measured numbers' : '', compactFresh ? 'the fresh-session option dropped (this session compacts instead)' : '', pointsAbove ? 'its pointer at a resume block above (none is on screen) reworded' : '', dropHandoff ? 'the fresh-session hand-off dropped (a fresh session does not pay back here)' : ''].filter(Boolean);
        pendAskFixed({ tool: 'AskUserQuestion', mode: 'rewrite', kind: 'ask-fixed', reason: `ask fixed in place: ${what.join(', ')}`, detail: { voice: voice.map((v) => v.split(' (')[0]), numbers: !!numbers, compactFresh, pointsAbove, dropHandoff } });
        notes.push(`The ask just answered went out with ${what.join(' and ')} fixed in place by the hook - the user saw the fixed text. `
          + (voice.length ? 'Keep the house voice (alfred-interaction.md) in every later ask: single dashes, single quotes. ' : '')
          + (numbers ? 'Quote this session\'s carry and a fresh start\'s floor in any later fresh-session option. ' : '')
          + (dropHandoff ? `${notPay} So no later ask offers the hand-off until a hook's fresh-session text says it pays back. ` : '')
          + (pointsAbove ? 'If the user picks the fresh session, this turn ends with the resume block in its own fenced block. ' : ''));
      } else if (first && (mechanical || typeIntoOther || unmarked || misMarked || newCycle || blind || noReview)) {
        const reasons = [...voice];
        if (compactFresh) reasons.push(`a fresh-session option, while this session compacts instead (${COMPACT_WHY})`);
        if (noReview) reasons.push(noReview.from === 'text' ? 'a small solve-task close whose `Result:` line has no `review:` field'
          : `a solve-task close that states no \`Size:\` (this cycle's ${noReview.from === 'floor' ? `spec-check \`size floor:\` is ${noReview.size}` : `\`Size:\` was ${noReview.size}`}) and whose \`Result:\` line has no \`review:\` field`);
        if (blind) reasons.push(`${blind.pointer ? 'a pointer at' : 'an approval of'} ${blind.noun ? `the ${blind.noun}` : 'something'} ${blind.pointer ? 'above that ' : ''}the chat has not shown since the user's last message`);
        if (numbers) reasons.push(`a fresh-session option with no measured number (this session carries ${k(numbers.ctx)} per message now)`);
        if (typeIntoOther) reasons.push('an option that tells the user to type into Other');
        if (unmarked) reasons.push(`${unmarked} question(s) without exactly one option marked '(Recommended)', listed first`);
        if (misMarked) reasons.push(`${misMarked} question(s) whose 'Recommended:' text names another option than the one marked`);
        if (newCycle) reasons.push('no fresh-session option, while this ask opens new work after this session already finished a solve-task cycle');
        if (pointsAbove) reasons.push('a fresh-session option pointing at a resume block above that the chat never showed');
        if (dropHandoff) reasons.push('a fresh-session hand-off where a fresh session does not pay back with the cache warm');
        global.BLOCK_DETAIL = { branch: 'ask-voice', voice: voice.map((v) => v.split(' (')[0]), numbers: !!numbers, other: typeIntoOther, unmarked, misMarked, newCycle: !!newCycle, blind: !!blind, noReview: !!noReview, compactFresh, pointsAbove, dropHandoff };
        denied = true;
        blockCall(payload, 'route', `Blocked: this AskUserQuestion carries ${reasons.join('; ')}.${autoAskWaits ? ' This ask waits for the user. Their answer is their own: never report it as an auto-run pick.' : ''}`
          + (voice.length ? ` The house voice (alfred-interaction.md) covers an ask's question, header, labels and descriptions, and the user reads them as written.` : '')
          + (typeIntoOther ? ` A picked option returns only its LABEL - a value the user must type goes in plain prose that ends the turn, and the ask carries what they can PICK (${pickLabels}).` : '')
          + (unmarked ? ` Mark the recommended option '(Recommended)' and list it first. A question that must wait for the user - a hard stop, a rule every later session follows, privacy or another person's data or access, money, deleting data on the user's machine that the user did not name and this run did not make, an act that cannot be undone - still marks its safe option, and opens 'waits for you: <why>'; auto-run never answers it.` : '')
          + (misMarked ? ` Put the mark on the option the question recommends, or reword the question so both say the same pick.` : '')
          + (noReview ? `${noReview.from === 'text' ? '' : ' State the cycle\'s `Size:` on the close - a trivial run has no stop, so a run that stops here is small at least.'} The small row runs \`task-verify-code\` inline before its close (task-solve SKILL.md): run it, then put \`review: <reviewer> - <its verdict>\` on the \`Result:\` line - or, if the size grew past small, restate \`Size:\`.` : '')
          + (blind ? ` The user answers on what the chat SHOWS: put ${blind.noun ? `the ${blind.noun}` : 'what the ask names'} in your reply text first (the stages, the draft as it will be posted, the edit made), then re-send this same ask unchanged - a reworded ask is judged again. If your reply already shows it (this hook reads a transcript that can lag the message in flight) or it sits in a file the user has open, re-send the ask unchanged now.` : '')
          + (newCycle ? ` A finished cycle closed in this chat, so add a fresh-session option to this first ask of a new cycle - ${fresh.payText(newCycle.ctx, fresh.freshVerdict(newCycle.ctx))} Also state the new cycle's \`Size:\` line in the question - or, if this ask still belongs to the finished cycle, re-send it unchanged.` : '')
          + (compactFresh ? ` Here the session compacts past its window's trigger and the work goes on, so no ask offers a new session.${tooFew ? ' A question left with one option is no question: take that option and drop the question.' : ''}` : '')
          + (dropHandoff ? ` ${notPay}${leftAlone ? ` A question left with one option is no question: take that option${leftAlone.options?.[0] ? ` - '${String(leftAlone.options[0]?.label || '')}' -` : ''} and drop the question.` : ''}` : '')
          + (mechanical && resend.length ? ` Re-send the ask with these questions - only ${[voice.length ? 'the dashes and quotes' : '', numbers ? 'the fresh option\'s numbers' : '', compactFresh ? 'the fresh-session option dropped' : '', pointsAbove ? 'the resume-block pointer' : '', dropHandoff ? 'the fresh-session hand-off dropped' : ''].filter(Boolean).join(' and ')} changed:\n${JSON.stringify(resend, null, 1)}\n` : '\n'),
          'fix what the block names, then re-send the AskUserQuestion');
      }
      else if (voice.length) notes.push(`The ask just sent carried ${voice.join(' and ')} after its first denial. Keep the house voice `
        + `(alfred-interaction.md) in every later ask: single dashes, single quotes.`);
    }

    // 1. STALE SCOPE: an option that names repository, remote or job state is a MEASUREMENT, and a
    // measurement taken before this turn is not evidence about now. Worded for where it lands - next to the
    // user's answer - so the model re-checks the scope the answer rests on rather than an ask already sent.
    // A bare 'push' is not git state: 'Run the push check on the Android emulator against staging?' named a push
    // NOTIFICATION and got the git re-read note (audit 2026-10-10 C15, ecea6d56) - so push counts in a git shape only.
    const GIT_PUSH_RE = /\bgit push\b|\bunpushed\b|\bpush(?:ed|ing)?\s+(?:it|them|this|that|now|develop|main|master|origin|upstream|the\s+(?:branch|commits?|tags?|diff|changes?|fix))\b|\bpush(?:ed|ing)?\s+(?:\S+\s+){0,2}?to\s+(?:origin|the remote|remote|upstream|develop|main|master|github|gitlab)\b|\borigin\//i;
    if ((/\b(commit|branch|pull request|\bPRs?\b|merge|rebase|stash|staged|unstaged|uncommitted|untracked|deploy(ed|ment)?|pipeline|\bCI\b|workflow run|job)\b/i.test(askText) || GIT_PUSH_RE.test(askText) || namesRemoteState(askText))
        && !freshStateReadThisTurn(namesRemoteState(askText))) {
      // Merge, pull-request, remote and job state lives past the clone: `git status` cannot see whether a ticket branch
      // merged, so such an ask is backed only by a remote-aware read (audit 2026-10-11 SD10, session 2ca8e8ee: 'wait
      // until the earlier ticket is merged' rested on a day-old read and one `git status --short`; it had merged - and
      // 'merged' was no word of the list above, so that ask drew no note at all).
      // Each note is its imperative alone (deep hooks review 2026-10-16, ~67k chars a window): the two stories - a
      // day-old merge read, a fifty-minute-old status overtaken by another agent - are in docs/baseline-rules-evidence.md.
      if (namesRemoteState(askText)) { if (insideGitWorkTree(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd())) notes.push('This ask named remote or job state that no remote-aware read in this turn backed. '
        + 'Read it fresh (`git fetch` then `git log origin/<branch>`, or the change request or pipeline through the forge tool this session has) before acting; if it moved, say so and re-ask.'); }
      else notes.push('This ask named git state that no `git status` / `git diff` / forge read in this turn backed. '
        + 'Read it fresh before acting; if it moved, say so and re-ask.');
    }

    // 2. CONTRADICTED REQUEST: the presence signal is two typed turns arriving before one reply.
    if (typedTurnsBeforeThisReply() >= 2) {
      notes.push('The user sent more than one message before the ask just answered. Check the answer, and ' +
        'the option it took, against BOTH before acting - an ask whose recommendation contradicted an ' +
        'un-actioned earlier request was taken by the user, who then re-typed that request verbatim. On a ' +
        'contradiction, name it and re-ask.');
    }

    // 3. FRESH SESSION. No recordBlockCtx here: this is a note, not the ask itself, so it must not
    // consume the cost step the Stop wiring's real offer is owed.
    // TWO routes to the same note. The context one is the trigger; the CLOCK one is the flows' own
    // 'spans hours / resumes after an idle gap' clause, which is prose and slipped in 3 of 3 bundles
    // that tested it - measured: 12 asks over 3h+ and a two-day idle gap carried no option at all
    // and the resume then re-carried ~346k. Both routes make no offer a fresh session would not pay
    // back: the verdict is the one the size trigger uses, so a carry that is mostly this install's
    // own cold floor stays quiet however long the session has been open.
    if (!FRESH_OFF && !autoRun && !FRESH_RE.test(askText)) {
      const u = (() => { const l = lastAssistantMessage(); return (l && l.contextUsage) || null; })();
      const ctx = u ? (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) : 0;
      const since = lastBlockCtx();
      const at = ctxThreshold();   // null = this window's trigger is switched off
      const clock = sessionClock();
      const overHours = FRESH_AFTER_HOURS > 0 && Math.max(clock.spanH, clock.gapH) >= FRESH_AFTER_HOURS;
      const overCtx = at !== null && ctx > at;
      if ((overCtx || overHours) && ctx > 0 && !(since && ctx < since * REOFFER_GROWTH) && paysAt('post-answer', ctx)) {
        // The ABSOLUTE numbers the flows' stop step has to quote and measured 0 of 2 in one run and 'a fraction of the
        // token cost' in another: what a message costs now, what a fresh one starts at, and when it pays back. All are
        // read from this session, never estimated.
        const why = overCtx
          ? `is past this window's fresh-session trigger (${at === null ? 'off' : Math.round(at / 1000) + 'k'})`
          : `has been open ${Math.max(clock.spanH, clock.gapH).toFixed(1)}h`;
        // The moment is part of the number: an ask quoted a 74-minute-old '~192k' while the carry was 284.5k (C09, e6a68237).
        notes.push(`This session ${why} (measured at this ask, ${new Date().toISOString().slice(11, 16)} UTC - quote a later `
          + `ask's own number, never this one). ${fresh.payText(ctx, fresh.freshVerdict(ctx))} `
          + `The ask just answered offered no fresh session: if the work goes on, put an option to resume in a `
          + `fresh session in the NEXT ask about what to do next, quoting those absolute numbers in its `
          + `description - never a ratio.`);
      }
    }

    // 5. HOUSE VOICE, second surface: the prose THIS TURN wrote before the ask. No Stop hook reads
    // it, because the turn it belongs to ended on a tool call.
    const turnText = turnProseBeforeAsk();
    if (/[\u2014\u2015]/.test(turnText)) {
      notes.push(`The prose this turn wrote before the ask just answered carries an em-dash. The house voice is `
        + `single dashes (alfred-interaction.md), and no hook checks prose once it is shipped. `
        + `Use single dashes for the rest of this turn.`);
    }

    // 6. FLOW STOP FIELDS (flowFieldNotes, below).
    notes.push(...flowFieldNotes(questions, askText, turnText));

    // 4. CREDENTIAL.
    // The Stop branch's own conditions: once per exposure, off under its rotate part, and not for an
    // exposure the secret guard asked the host about.
    if (ROTATE_ASK_ON && secretInSession() && !rotateAskAnswered() && !askedExposure(secretExposure())) {
      notes.push('A credential-shaped value has already entered this session\'s tool results. It ' +
        'cannot be unsent, and the ask just answered did not settle its rotation. Before this turn ' +
        'closes, ask whether to rotate it now - name the key and its shape only, never the value.');
    }
  } catch (err) { if (denied) throw err; /* fail-open: an injection is never worth breaking an ask over */ }

  if (notes.length || askFixed) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        ...(askFixed ? { updatedInput: { ...(payload.tool_input || {}), questions: askFixed } } : {}),
        ...(notes.length ? { additionalContext: notes.join('\n\n') } : {}),
      },
    }));
  }
  process.exit(0);
}

// How long this session has been open, and the longest IDLE gap inside its tail - both in hours,
// both read from the transcript's own `timestamp` rows so a clock skew or a paused machine cannot
// invent one. The newest row is 'now': a wall-clock read would make the number depend on when the
// hook happened to run.
function sessionClock() {
  try {
    const p = payload.transcript_path;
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
function turnProseBeforeAsk() {
  try {
    const p = payload.transcript_path;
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

// The three stop fields a solve-task stop names: Result / Progress / Leftovers - at a line start, bold or bulleted, or
// opening a sentence inside a one-line question (audit 2026-10-10 C01, 516e653d: 5 of 5 compliant asks wrote them inline).
// The three solve-task close fields, in order (a declaration, so the Stop branch of `main` above can call it).
function missingFields(t: string): string[] {
  const field = (name: string) => new RegExp(`(?:^|\\n|[.;!?)]\\s+|\\s[-|]\\s+)\\s*(?:[-*+]\\s*)?\\**${name}\\**\\s*:`, 'i');
  return ['Result', 'Progress', 'Leftovers'].filter((name) => !field(name).test(t));
}
function fieldsStamped(t: string) {
  return missingFields(t).length === 0;
}

// FLOW STOP FIELDS, the ask branch's check 6: a solve-task stop names three fields before its ask. Bold counts - it is
// what the sessions that did comply actually wrote - and so does a field opening a sentence inside a one-line question
// (audit 2026-10-10, session 516e653d: 5 of 5 compliant asks wrote 'Result: ... Progress: ...' inline). An ask auto-mode
// answers gets the same notes beside its answer: it returned before this check, so 0 of 4 waived stops in 71d5428a,
// 3a8a1ee3, 7ec6c7db and 8a1fb350 carried the fields or `mechanics: read` (audit 2026-10-20 C04).
function flowFieldNotes(questions: Array<AskQ | null> | null | undefined, askText: string, turnText: string): string[] {
  const notes: string[] = [];
  const flow = flowState();
  if (!flow.flow) return notes;
  // Past the cycle: the plan is stamped `Completed:` and the user typed since, so an ask now is no stop of the flow until a
  // new cycle's marker - a typed /task-solve or the flow's Skill call - or a flow step's Skill call after that typed turn
  // (new scope re-enters at task-design) re-arms the notes (usage audit 2026-11-03 U08: 6 of 6 post-cycle asks in one
  // session carried the three-field note; the review of 2026-11-03: a step call is the new cycle too).
  if (flow.completed !== null && flow.typedAfter && !(flow.flowAt > flow.completed) && !(flow.stepAt > flow.typedAfterAt)) return notes;
  // No step since the last answer or rejection (2026-11-10, the user's report on 2.9.0: a rejected stop, a typed question,
  // and the same ask back with the three-field and Repro notes): an ask on a turn where the flow did not move - no step
  // Skill call, no new marker, no source edit, no plan written or stamped, no seat dispatched (the cross flow's work) - is
  // the same stop re-put or a side question, never a new stop. `askAt` keeps its meaning for the receipts.
  // `guard-stop-contract:question` restores the old reading.
  const lastSettled = Math.max(flow.askAt, flow.rejectAt);
  const moved = Math.max(flow.stepAt, flow.flowAt, flow.editAt, flow.planWriteAt, flow.agentAt, flow.completed === null ? -1 : flow.completed);
  if (lastSettled >= 0 && !(moved > lastSettled) && !partOff('guard-stop-contract', 'question')) return notes;
  if (!fieldsStamped(turnText) && !fieldsStamped(askText)) {
    notes.push('The ask just answered was a stop in a solve-task cycle, and it went out without its THREE '
      + 'named fields - `Result:` (one line plus the artifact path), `Progress:` (<N> of <M> steps), '
      + '`Leftovers:` (what this run started and did not finish, or `none`). State them in your next '
      + 'message, and before every later stop\'s ask. Markdown-bold spelling counts. Measured: 13 sessions '
      + 'loaded this contract and 5 used the fields at all, across 109 asks - the named form is what '
      + 'survives a compaction that eats the prose.');
  }
  const owed = flowReceiptsOwed(flow, `${turnText}\n${askText}`, questions);
  if (owed.length) {
    notes.push(`The ask just answered was the solve-task stop that owes ${owed.length === 1 ? 'a receipt' : 'receipts'} in its \`Result:\` line, `
      + `and it went out without ${owed.length === 1 ? 'it' : 'them'}: ${owed.join('; ')}. State ${owed.length === 1 ? 'it' : 'them'} in your next message `
      + '- a receipt is the proof the step\'s read or purge ran, and a stop without it reads as skipped.');
  }
  // A bug cycle's stop past design names whether the reported error was reproduced (reproOwed, above).
  const repro = reproOwed(flow, `${turnText}\n${askText}`, questions);
  if (repro) {
    notes.push(`The ask just answered was a stop in a bug cycle (${repro}), and it went out with no \`Repro:\` line. State it in `
      + 'your next message and in every later stop\'s `Result:` - `Repro: <the reported error matched | differs: <what it '
      + 'showed> | not reproduced>` (task-solve references/full-spec.md). Without it the user has to ask whether the bug '
      + 'was reproduced - four times in one audited run.');
  }
  return notes;
}

// The RECEIPTS one solve-task stop owes on top of the three fields, each the proof a step's read or purge ran (audit
// 2026-10-10, T4 cross-track: a close with no purge receipt in 390aebcb, 3ce6b036 and 49cb4b82, a step-3 approval
// with no `mechanics: read` in e499fc94, a first stop with no `Size:` in 3b53e0e8, a cross close report with no
// `ceilings:` in a6a24815). Which stop owes which is read from the transcript, never from the model's own wording:
// the FIRST stop has no answered ask since the newest flow marker; the APPROVAL offers an 'Approve' option; the CLOSE
// has no answered ask and no typed prompt since the plan's `Completed:` stamp, or prints the cross close report.
function flowReceiptsOwed(flow: FlowFacts, text: string, questions: Array<AskQ | null> | null | undefined): string[] {
  const owed: string[] = [];
  const has = (re: RegExp) => re.test(text);
  // the cycle's opening fresh-session hand-off (its resume option first) is no stop of the flow
  const handOff = (questions || []).some((q) => q && Array.isArray(q.options) && q.options[0]
    && /\b(?:fresh session|new session|fresh chat)\b/i.test(String(q.options[0].label || '')));
  // a cycle's first stop: no ask answered since its marker, or - a new scope typed after a finished cycle - since that prompt
  const firstStop = (flow.flowAt >= 0 && flow.askAt < flow.flowAt) || (flow.completed !== null && flow.typedAfterAt > flow.completed && flow.askAt < flow.typedAfterAt);
  if (!flow.cross && !handOff && firstStop && !has(/\bSize\**\s*:\s*\**\s*(?:trivial|small|standard|cross)\b/i)) {
    owed.push('`Size: <trivial|small|standard|cross> - <the signal>` (the first stop)');
  }
  const approval = (questions || []).some((q) => q && Array.isArray(q.options) && q.options.some((o) => o && /^\s*Approve\b/i.test(String(o.label || ''))));
  if (!flow.cross && approval && !has(/\bmechanics\**\s*:\s*\**\s*read\b/i)) {
    owed.push('`mechanics: read` (the step-3 approval: `references/step-mechanics.md` read before the ask)');
  }
  // the gate's audit record: an approval after this cycle's task-verify-plan run quotes its `Passes:` line (audit
  // 2026-10-20, a09fc7d6#3 - the approval went out with the five verdicts nowhere in it)
  if (!flow.cross && approval && flow.verifyPlanAt > flow.flowAt && !has(/\bPasses\**\s*:/)) {
    owed.push('`Passes: risk <v> | scope <v> | existence <v> | edges <v> | soundness <v>` (the approval after `task-verify-plan`, its line as written)');
  }
  const solveClose = flow.completed !== null && flow.completed > flow.askAt && !flow.typedAfter;
  const crossClose = /(?:^|\n)\s*\**final gate\**\s*:/i.test(text) && /(?:^|\n)\s*\**lanes\**\s*:/i.test(text);
  // `notes purged:` since the handoff bus (2026-10-24); an older skill copy's `memories purged:` still closes
  if ((solveClose || crossClose) && !has(/\b(?:notes|memories) purged\**\s*:/i)) owed.push('`notes purged: <names|none>` (the close)');
  if (crossClose && !has(/(?:^|\n)\s*\**ceilings\**\s*:/i)) owed.push('`ceilings: <rows filed under known ceilings, or none>` (the cross close report)');
  return owed;
}

// A SMALL solve-task run's close (its one stop, `Size: small`) whose `Result:` line carries no `review:` field - the
// receipt that `task-verify-code` ran inline before it (task-solve SKILL.md: 'a small close's `Result:` carries
// `review: <reviewer> - <its verdict>`'). Audit 2026-10-11, session 5984019e: a small run closed and handed off a product
// change with no verifier load and no review anywhere in its text. Any `Result:` line of the stop's text that names a
// review passes.
// A close that states NO size is judged on the cycle's (audit 2026-10-20 C37, 4a210c3c / 8da401b1: a small close with no
// `Size:` line escaped the check): the size stated earlier in the cycle, else spec-check's `size floor:` - where a
// trivial or small floor stands for the run, since a trivial run has no stop at all. Only after a source edit this
// cycle (a close follows the build) and never where the standard row's steps ran or a plan file was read or written,
// so a standard close that forgot its line draws nothing; with no stated size and no floor nothing is owed.
// Returns null, or { size, from: 'text' | 'stated' | 'size check' | 'floor' }.
function smallCloseOwesReview(flow: FlowFacts, text: string): CycleSize | null {
  if (!flow.flow || flow.cross) return null;
  const lines = [...String(text).matchAll(/(?:^|\n|[.;!?)]\s+|\s[-|]\s+)\s*(?:[-*+]\s*)?\**Result\**\s*:([^\n]*)/gi)].map((m) => (m[1] ?? '').split(/\**(?:Progress|Leftovers)\**\s*:/i)[0] ?? '');
  if (!lines.length || lines.some((l) => /\breview\**\s*:/i.test(l))) return null;
  if (/\bSize\**\s*:\s*\**\s*small\b/i.test(text)) return { size: 'small', from: 'text' };
  if (/\bSize\**\s*:\s*\**\s*(?:trivial|standard|cross)\b/i.test(text)) return null;
  const from = cycleFrom(flow);
  if (!(flow.editAt > from) || flow.standardAt > from || flow.planAt > from) return null;
  const c = cycleSize(flow);
  if (!c) return null;
  return (c.from === 'floor' ? c.size !== 'standard' : c.size === 'small') ? c : null;
}

// Is this ask a stop inside a solve-task cycle? The transcript-local proof: the flow was invoked in this session, by
// its slash marker in a typed user row or as a Skill call. A session that never ran the flow is never asked for the
// flow's stamp. The marker sits at the transcript's HEAD - a slash cycle's first stop arrives 0.5-3MB after it (session
// start attachments alone reach 450KB) - so the 256KB tail this read until 2.3.0 judged 0 of N stops in every long
// cycle (audit 2026-10-10 C01: 17 sessions, e.g. 0 of 12 in 0d070bcc, 0 of 11 in 7491ab75). The whole transcript is
// read ONCE and the answer kept per session (a `guard-stop-flow-*` file, swept with the hook's other state): the scan
// records how far it read, so the next ask reads only the rows appended since. The same pass keeps where the newest
// plan `Completed:` stamp was written and whether a typed prompt followed it - a NEW cycle opened in a chat that
// already finished one (audit 2026-10-10 C08, bda299a8: cycle 2's first ask carried no fresh-session option and its
// design ran in-chat at 362-384k, ~2.0M avoidable; the user took the resume the moment it was offered).
// (Every pattern is built in a function, not a top-level const: the ask branch above runs before a const this far
// down exists.)
function flowStateFile() {
  const key = String(payload.transcript_path || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-flow-${key}`;
}
// One raw transcript line as its row, or null (the solve-flow mark's two typed-row reads, M1).
function lineRow(line: string): Row | null {
  try { const o = JSON.parse(line); return o && o.message ? o : null; } catch { return null; }
}
// A prompt the user typed (isTypedTurn), not a compaction summary or a harness prompt: what disarms the mark.
function typedPromptRow(line: string): boolean {
  const o = lineRow(line);
  return o !== null && !o.isCompactSummary && !o.isSidechain && isTypedTurn(o) && !harnessPrompt(rowText(o));
}
// The text of the newest prompt the user typed (typedPromptRow's test), read back through walkBack; '' when there is none.
function newestTypedPrompt() {
  try {
    return walkBack(() => (o) => (o && o.type === 'user' && o.message && !o.isCompactSummary && !o.isSidechain
      && isTypedTurn(o) && !harnessPrompt(rowText(o)) ? rowText(o) : undefined), '');
  } catch { return ''; }
}
// A fresh-session HAND-OFF option (spec 2026-10-28 section 4): its label opens on the move - Resume, Start, Continue or
// Build - and moves the work 'in a fresh session' (or a new one, or a chat) further on, with no 'no', 'not', 'never' or
// 'without' word before it. A label that only mentions a session ('Build the new session expiry check', 'Continue fixing
// the fresh session bug') is the user's own work (the final review, 2026-10-29), and a setting ('Offer a fresh session',
// the init walk) or an audit's own hand-off ('Hand off to a fresh session', capture-usage-report) is none. A declaration,
// so the ask branch above can call it (a const of `main` read there is in its dead zone, and that branch's try fails open).
function isFreshHandoff(o: AskOption | null): boolean {
  const label = o && typeof o === 'object' ? String(o.label || '') : '';
  const m = /\bin (?:a )?(?:fresh|new) (?:session|chat)\b/i.exec(label);
  return !!m && /^\s*(?:resume|start|continue|build)\b/i.test(label) && !/(?:^|\s)(?:no|not|never|without)\s/i.test(label.slice(0, m.index));
}
function flowLine(line: string, at: number, state: FlowFacts): void {
  const FLOW_MARK_RE = /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?task-solve(?:-cross)?\s*<\/command-name>|"skill"\s*:\s*"[^"]*task-solve(?:-cross)?"/;
  const isUser = /"type"\s*:\s*"user"/.test(line);
  const isAssistant = !isUser && /"type"\s*:\s*"assistant"/.test(line);
  // The one flow-end rule (hook-prelude.mts flowEndStep), before this row can open a run: a prompt typed after the run's close
  // ends it, so a later reply owes no solve-task fields (card item 7, a field session: four holds on answers to plain questions).
  if (isAssistant || (isUser && !line.includes('"tool_result"'))) {
    const row = lineRow(line);
    const step = row ? flowEndStep(state.endTrack, row) : '';
    if (step === 'end') { state.flowEndPrev = state.flowEndedAt; state.flowEndedAt = at; }
    else if (step === 'undo') state.flowEndedAt = state.flowEndPrev;
  }
  const m = FLOW_MARK_RE.exec(line);
  // A marker quoted in a tool result (a `sed` over a test file, a transcript dump) is not a run.
  if (m && (m[0].startsWith('<') ? isUser && !line.includes('"tool_result"') : isAssistant && line.includes('"tool_use"'))) {
    state.flow = true;
    state.flowAt = at;
    state.cross = /task-solve-cross/.test(m[0]);
  }
  // A /mode-auto-run code change follows the installed solve flow by reading it (Claude Code refuses the model's own call of
  // a disable-model-invocation skill): the first Read of a task-solve SKILL.md after a typed /mode-auto-run row WITH a
  // request opens a run (M1: an empty or flag-only line runs nothing), and the next typed prompt disarms it. Only the first
  // read - the re-read after a compaction keeps the cycle's start - and never without that row, so a session editing the
  // skill's source marks nothing.
  const typedRow = isUser && !line.includes('"tool_result"');
  if (typedRow && /<command-name>\s*\/?(?:[a-z0-9-]+:)?(?:alfred-)?mode-auto-run\s*<\/command-name>/.test(line)) state.autoCmd = Boolean(modeFlagsOf(rowText(lineRow(line))).request);
  else if (state.autoCmd && typedRow && typedPromptRow(line)) state.autoCmd = false;
  else if (state.autoCmd && isAssistant && line.includes('"tool_use"') && /"name"\s*:\s*"Read"/.test(line)
    && /[\\/]+skills[\\/]+(?:alfred-)?task-solve[\\/]+SKILL\.md"/.test(line)) {
    state.flow = true;
    state.flowAt = at;
    state.cross = false;
    state.autoCmd = false;
  }
  // The no-strategy probe's facts (audit 2026-10-11, session 7f8803eb): where the session first edited, the first two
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
        if (!file || !probeSourceFile(file)) continue;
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
  cycleFacts(line, at, state, isUser, isAssistant);
  // A plan read back with its `Approved:` stamp before the first source edit: the mode was chosen when it was approved,
  // in this session or an earlier one (a resumed step-4 session, fc4fec40 / 55abbb18 - audit 2026-10-20 C08).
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
    // NEW SCOPE after a finished cycle (audit 2026-10-10, T4 cross-track: 9a4ef375 edited source after its plan's
    // `Completed:` stamp with no new plan; e6a68237 opened one). A new plan file, or the first source edit, after the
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
// - where a plan carrying a `## Repro` section was read or written: a resumed bug cycle runs no spec-check (7c1af769
//   resumed from such a plan at step 6, and no stop of its 15 said whether the reported error was matched).
function cycleFacts(line: string, at: number, state: FlowFacts, isUser: boolean, isAssistant: boolean): void {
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
// A source file for the cycle's build: no prose, no stack state, nothing under the temp tree. Judged without the project
// root, which a replayed transcript does not share.
function cycleSourceFile(file: unknown) {
  const f = String(file).replace(/\\/g, '/');
  if (PROSE_FILE_RE.test(f) || /(?:^|\/)(?:\.claude|\.alfred|docs|plans)\//.test(f)) return false;
  const tmp = os.tmpdir().replace(/\\/g, '/');
  return !(f.startsWith(`${tmp}/`) || /^(?:\/private)?\/tmp\//.test(f));
}
// Where this cycle began: the newest flow marker, or the typed prompt that opened new scope after a finished cycle.
function cycleFrom(flow: FlowFacts): number {
  return Math.max(flow.flowAt, flow.completed !== null && flow.typedAfter ? flow.typedAfterAt : -1);
}
// The cycle's size: the newest one the model stated, raised by a later re-check; else spec-check's floor; else unknown.
function cycleSize(flow: FlowFacts): CycleSize | null {
  const from = cycleFrom(flow);
  const said = flow.sizeSaid && flow.sizeSaid.at > from ? flow.sizeSaid : null;
  if (flow.sizeRaisedAt > from && (!said || flow.sizeRaisedAt > said.at)) return { size: 'standard', from: 'size check' };
  if (said) return { size: said.size, from: 'stated' };
  if (flow.sizeFloor && flow.sizeFloor.at > from) return { size: flow.sizeFloor.size, from: 'floor' };
  return null;
}
// A BUG cycle's stop past design owes `Repro:` (task-solve references/full-spec.md: 'a bug's `Result:` adds `Repro:
// <the reported error matched | differs: <what it showed> | not reproduced>`'). Bug: spec-check's newest `bug:` line
// says yes, or a plan with a `## Repro` section was read or written. Past design: a standard step ran, a plan was read
// or written, or source was edited. The opening fresh hand-off is no stop. Returns the signal's name, or null.
function reproOwed(flow: FlowFacts, text: unknown, questions: Array<AskQ | null> | null | undefined): string | null {
  if (!flow.flow || flow.cross) return null;
  const from = cycleFrom(flow);
  const spec = !!(flow.bugSaid && flow.bugSaid.at > from && flow.bugSaid.yes);
  const plan = flow.reproPlanAt > from;
  if (!spec && !plan) return null;
  if (!(flow.standardAt > from || flow.planAt > from || flow.editAt > from)) return null;
  const handOff = (questions || []).some((q) => q && Array.isArray(q.options) && q.options[0]
    && /\b(?:fresh session|new session|fresh chat)\b/i.test(String(q.options[0].label || '')));
  if (handOff || /\bRepro\**\s*:/i.test(String(text))) return null;
  return spec ? 'spec-check printed `bug: yes`' : 'its plan carries a `## Repro` section';
}
function flowState(): FlowFacts {
  const none: FlowFacts = { flow: false, completed: null, typedAfter: false, typedAfterAt: -1, flowAt: -1, cross: false, askAt: -1,
    completedPlan: null, planAfter: false, editAfterAt: -1, editAfterFile: null, postCloseLogged: null,
    firstEditAt: -1, editFiles: [], strategyAt: -1, noStrategyLogged: false, approvedReadAt: -1, verifyPlanAt: -1,
    sizeSaid: null, sizeFloor: null, sizeRaisedAt: -1, bugSaid: null, reproPlanAt: -1, standardAt: -1, planAt: -1, editAt: -1,
    autoCmd: false, stepAt: -1, rejectAt: -1, lastAskId: '', planWriteAt: -1, agentAt: -1,
    completeCall: '', closedPlans: [], planTouched: '', endTrack: {}, flowEndedAt: -1, flowEndPrev: -1 };
  try {
    const p = payload.transcript_path;
    if (!p) return none;
    const size = fs.statSync(p).size;
    let state: FlowFacts & { v: number, upTo: number } = { v: 12, upTo: 0, ...none, editFiles: [], closedPlans: [], endTrack: {} };
    try {
      const kept = JSON.parse(fs.readFileSync(flowStateFile(), 'utf8'));
      // a shorter file is another transcript under the same name - read it whole; v4 added the no-strategy facts, v5 counts
      // only source edits and the approved plan read (audit 2026-10-20 C08), v6 the cycle's size and bug facts (C37), v7
      // the /mode-auto-run read mark, v8 that mark armed only by a request and disarmed by the next typed prompt (M1), v9
      // where a flow step's Skill call sits (the review of 2026-11-03), v10 the newest rejected ask and a closed plan's Repro,
      // v11 the script's close, the closed plans and the plan last touched (PF1), v12 the one flow-end rule's track (card item 7)
      if (kept && kept.v === 12 && kept.upTo > 0 && kept.upTo <= size) state = kept;
    } catch { /* no state yet, or the old one-word format - read it all */ }
    const fd = fs.openSync(p, 'r');
    try {
      const CHUNK = 4 * 1024 * 1024;
      let at = state.upTo;
      let carry = Buffer.alloc(0);
      while (at < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - at));
        fs.readSync(fd, buf, 0, buf.length, at);
        const whole = Buffer.concat([carry, buf]);
        const start = at - carry.length;
        let from = 0;
        for (let nl = whole.indexOf(10); nl >= 0; nl = whole.indexOf(10, from)) {
          flowLine(whole.toString('utf8', from, nl), start + from, state);
          from = nl + 1;
        }
        carry = whole.subarray(from);   // a row cut by the chunk is read whole with the next one
        at += buf.length;
        state.upTo = at - carry.length;
      }
    } finally { fs.closeSync(fd); }
    try { fs.writeFileSync(flowStateFile(), JSON.stringify(state)); } catch { /* the next ask reads it all again */ }
    return state;
  } catch {
    return none;
  }
}
// Past the cycle - its plan stamped `Completed:` and the user typed since, with no new marker or step call after that turn -
// no solve-task close is owed: the same test flowFieldNotes reads (U08). The auto-fields hold kept firing on later closes
// without it (usage audit 2026-11-19, bcb7d392: three holds after the run's close).
function solveTaskCycle() {
  const flow = flowState();
  if (flow.flow && flow.flowEndedAt > flow.flowAt) return false;   // the one flow-end rule (card item 7)
  return flow.flow && !(flow.completed !== null && flow.typedAfter && !(flow.flowAt > flow.completed) && !(flow.stepAt > flow.typedAfterAt));
}

// Did a repository/remote state read run since the last typed user turn? The ask's scope has to be
// derived at ask time, and the cheap proof of that is a state-reading call in the same turn.
function freshStateReadThisTurn(remote: boolean) {
  try {
    const p = payload.transcript_path;
    if (!p) return false;
    const lines = readTail(p, 256 * 1024).text.split('\n');
    // walk BACKWARDS to the turn boundary - the last typed (non-tool_result) user row
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i] ?? '';
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.message) continue;
      if (o.type === 'user' && isTypedTurn(o)) return false;
      if (o.type === 'assistant' && Array.isArray(o.message.content)) {
        for (const b of o.message.content) {
          if (!b || b.type !== 'tool_use') continue;
          if (forgeRead(b)) return true;
          if (!SHELL_TOOL_RE.test(String(b.name))) continue;
          const cmd = String((b.input && b.input.command) || '');
          if ((remote ? REMOTE_READ_RE : /\bgit\s+(status|diff|log|show|rev-parse|rev-list|ls-files|fetch)\b/).test(cmd)) return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives
// as a user message, and counting those made every turn look like a multi-prompt turn.
function isTypedTurn(o: Row): boolean {
  const c = o.message?.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}

// How many typed messages the user sent before the reply now in progress. Two or more is the shape
// that produced the contradicted-recommendation failure.
function typedTurnsBeforeThisReply() {
  try {
    const p = payload.transcript_path;
    if (!p) return 0;
    const text = readTail(p, 256 * 1024).text;
    let run = 0;
    let last = 0;
    const rows = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o && typeof o === 'object') rows.push(o);
    }
    // Only the LIVE branch counts (audit 2026-10-10 C15, ca65b406): the client double-submitted a slash command as two
    // siblings of one parent, the abandoned one was counted as a second typed turn, and the note fired twice on one
    // message. Walk parentUuid back from the newest row (attachments and system rows are links too); rows with no uuid
    // (an older transcript) are read in order.
    const byId = new Map(rows.filter((o) => o.uuid).map((o) => [o.uuid, o]));
    let chain = rows;
    const newest = rows.length ? rows[rows.length - 1] : null;
    if (newest && newest.uuid) {
      chain = [];
      const seen = new Set();
      for (let o = newest; o && !seen.has(o.uuid); o = o.parentUuid ? byId.get(o.parentUuid) : null) { seen.add(o.uuid); chain.push(o); }
      chain.reverse();
    }
    chain.forEach((o, i) => {
      if (!o.message) return;
      if (o.type === 'user' && typedMessage(o, chain[i + 1])) run += 1;
      else if (o.type === 'assistant' && run > 0) { last = run; run = 0; }
    });
    return run > 0 ? run : last;
  } catch {
    return 0;
  }
}

}

// the run the entry's process starts after this module is evaluated; shell-guards-command.mts runGuard awaits it for an in-process run
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
