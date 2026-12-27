// guard-stop-contract-prompts.mts - what the user typed last, a stop they typed, a wish to be asked, and whether a live auto-run answers for them.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Payload, Prelude, Row } from './guard-stop-contract-types.mts';
import { asksForQuestions, stopsRun } from './guard-stop-contract-credentials.mts';
import { mtimeOf } from './guard-stop-contract-machine.mts';
import { isTypedTurn, localOutput, typedText } from './guard-stop-contract-rows.mts';
import { LOCAL_ONLY_ROW_RE, STOP_FEEDBACK_RE } from './guard-stop-contract-rows-constants.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { claimMarker, logDir, sessionName } from './guard-stop-contract-state.mts';
import { walkBack } from './guard-stop-contract-transcript.mts';
import { readOnlyTurn } from './guard-stop-contract-turn.mts';
import { typedQuestion } from './guard-stop-contract-typed.mts';
import { ASK_FIRST_LINE } from './mode-words-constants.mts';
const require = createRequire(import.meta.url);
// A line that logs a pick the run made itself.
const OWN_PICK_RE = /^\s*(?:[-*]\s*)?(?:\*\*)?auto:(?:\*\*)?\s*\S.*?(?:->|→)/m;

type Stamp = NonNullable<ReturnType<Prelude['approvalStamp']>>;
/** a live AUTO stamp that names its session: the auto-run of this session, never a hand-written waiver */
export const isRunStamp = (stamp: Stamp | null | undefined): stamp is Stamp => Boolean(stamp && stamp.live && stamp.session && /^AUTO\b/.test(stamp.first));

// A typed stop since the AUTO stamp (A2d): a typed prompt newer than the stamp file that stopsRun matches. The stamp's own
// start is the run's start, so a stop typed before it belongs to an earlier run, and a typed /task-solve writes a newer run
// marker (never a newer stamp, see `stampCutoffMs`) that starts the answers again. A row with no timestamp cannot be shown
// older, so it reads as current. Pure: rows are parsed objects.
function stoppedSinceStamp(ctx: StopContractContext, transcriptRows: Row[] | null | undefined, stampMtimeMs: number) {
  // newest first: a go-ahead typed after the stop lifts it, by the reader the plan approval uses
  for (const o of transcriptRows || []) {
    const text = typedText(o, ctx.harnessPrompt);
    if (text === null) continue;
    const at = Date.parse(o.timestamp ?? '');
    if (Number.isFinite(at) && at <= stampMtimeMs) continue;
    if (STOP_FEEDBACK_RE.test(text)) continue;   // a hold's own text is the harness's, never a stop
    if (stopsRun(text)) return true;
    if (liftsStop(text)) return false;
  }
  return false;
}
// A helper that will not load lifts nothing.
function liftsStop(text: string): boolean {
  try { return (require('./auto-approval.mts') as typeof import('./auto-approval.mts')).liftsStop(text); }
  catch { return false; }
}

// The reader for it: the typed rows back to the first USER row older than the stamp (a message typed mid-run never ends the
// walk). A transcript that cannot be read is no stop.
export function typedStopSinceStamp(ctx: StopContractContext, stampMtimeMs: number) {
  let seen: Row[] = [];
  try {
    const decided = walkBack(ctx, () => {
      seen = [];
      return (o) => {
        const userRow = !!o && o.type === 'user' && !!o.message && !o.isCompactSummary && !o.isSidechain && isTypedTurn(o);
        if (!userRow && typedText(o, ctx.harnessPrompt) === null) return undefined;
        seen.push(o);
        const at = Date.parse(o.timestamp ?? '');
        return userRow && Number.isFinite(at) && at <= stampMtimeMs ? stoppedSinceStamp(ctx, seen, stampMtimeMs) : undefined;
      };
    }, null);
    return decided === null ? stoppedSinceStamp(ctx, seen, stampMtimeMs) : decided;
  } catch { return false; }
}

export function stampCutoffMs(ctx: StopContractContext, stamp: Stamp, input: Payload | null | undefined) {
  let markerFile = null;
  try { markerFile = input ? ctx.runMarkerOf(input) : null; } catch { markerFile = null; }
  return Math.max(mtimeOf(stamp.file), mtimeOf(markerFile));
}

// True when the user typed a stop since this session's AUTO stamp: the auto-fields Stop hold reads it, so a stopped run is not held.
export function runStoppedNow(ctx: StopContractContext, input: Payload) {
  const stamp = input.agent_id ? null : ctx.stampOf(input);
  return !!stamp && typedStopSinceStamp(ctx, stampCutoffMs(ctx, stamp, input));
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
        return local || (passFeedback && STOP_FEEDBACK_RE.test(text)) ? undefined : { key: String(o.uuid || o.timestamp || ''), text };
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
    try { ctx.askedForMemo = asksForQuestions(newestUserPrompt(ctx).text, userPresent(ctx)); } catch { ctx.askedForMemo = false; }
  }
  return ctx.askedForMemo;
}

// The typed `present`: each question is the user's, whatever the run would answer. A prelude that cannot say reads as the clock.
export function userPresent(ctx: StopContractContext): boolean {
  try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).presenceOf(ctx.payload) === 'present'; }
  catch { return false; }
}

// A live auto-run stamp for this session, no typed stop, no plugin walk, no wish to be asked and no typed `present`: the Stop
// holds then say decide or park, never ask (D1.3). Read once per run.
export function autoHolds(ctx: StopContractContext): boolean {
  if (ctx.autoHoldsMemo === undefined) {
    const stamp = ctx.payload.agent_id ? null : ctx.stampOf(ctx.payload);
    ctx.autoHoldsMemo = isRunStamp(stamp)
      && !runStoppedNow(ctx, ctx.payload) && !ctx.pluginWalk(ctx.payload) && !askedFor(ctx) && !userPresent(ctx);
  }
  return ctx.autoHoldsMemo;
}

// A question the user typed, answered by a turn that changed nothing.
export function answeredTyped(ctx: StopContractContext): boolean {
  try { return !ctx.partOff('guard-stop-contract', 'question') && typedQuestion(newestTypedPrompt(ctx)) && readOnlyTurn(ctx); }
  catch { return false; }
}

// Whether a question went to the user since their newest typed prompt. A transcript that cannot be read counts as asked: nothing is held.
function askedSincePrompt(ctx: StopContractContext): boolean {
  try {
    return walkBack(ctx, () => (o) => {
      const content = o.type === 'assistant' ? o.message?.content : null;
      if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion')) return true;
      const text = typedText(o, ctx.harnessPrompt);
      return text === null || STOP_FEEDBACK_RE.test(text) ? undefined : false;
    }, true);
  } catch { return true; }
}

// The send-back of a turn that logged a pick of its own although the user asked to be asked first: ASK_FIRST_LINE, else ''. Once for
// each such request: the marker that exists or cannot be made means no hold.
export function askFirst(ctx: StopContractContext): string {
  try {
    if (ctx.payload.agent_id || !userPresent(ctx) || !askedFor(ctx) || !OWN_PICK_RE.test(ctx.prose)|| askedSincePrompt(ctx)) return '';
    const key = crypto.createHash('sha1').update(newestUserPrompt(ctx).key).digest('hex').slice(0, 16);
    return claimMarker(path.join(logDir(ctx), `alfred-ask-first-${sessionName(ctx.payload)}-${key}`)) === 'new' ? ASK_FIRST_LINE : '';
  } catch { return ''; }
}
