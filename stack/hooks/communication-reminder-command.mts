// The short-answer contract (alfred-interaction.md: 'at most 3 sentences plus points', 'if the
// user wants deeper detail they will ask') failed as prose the same way every other house mandate
// did: the user re-asked for it as a BRAND NEW rule while both rule copies carried it verbatim,
// and the memory record holds four separate 'you write too much text' / 'shorter and simpler'
// corrections across sessions. Prose guards measured ignored 1/5-1/3 of the time; mechanisms held.
// This hook is the mechanization: it sends the reminder and blocks nothing.
//
// UserPromptSubmit wiring: appends the answer budget to the turn's context, where it lands LAST -
//   immediately before the answer is written, not 30 bullets deep in an always-on rule. It also
//   carries the FORMAT ASK on a correction streak: the third consecutive short human turn that
//   follows a long answer gets one line naming the interaction rule's 're-ask on the SAME
//   deliverable -> ONE format AskUserQuestion' - injection only, never a denial. Measured lost as
//   prose: nine corrections and nine redrafts of one report, 1.64M cache-read, no ask. And it writes
//   the CORRECTION probe: one ledger row per correction turn (ALFRED_CODE_CORRECTION_NUDGE, seeded
//   `log`; `inject` adds the save line).
//   And the modes' lines (stack-modes spec section 3): `/alfred-code:mode:scoring on|off` switches the scoring
//   for the checkout and gets its `[mode]` line, an on line names what to grade, a typed stack gets the stacked line - the state is
//   the prelude's, shared with the stop contract; while auto-run is on, its line; and the user-visible ON line, a
//   `systemMessage` listing the modes on.
// No Stop wiring since 2026-10-20 (the user's ruling): the length cap and the em-dash block at Stop are gone - the
//   answer budget is the interaction rule's, injected here, never enforced by a block.
// SessionStart:compact wiring: re-emits the budget (and the modes' context lines, never the ON line) as additionalContext after a compaction, which drops the
//   UserPromptSubmit injection; startup, resume and clear get it from the first prompt (deep hooks review 2026-10-16).
// PostToolUse AskUserQuestion wiring: an answer typed into an ask's Other field is the user speaking through a tool
//   result - one probe row, the correction test over it, and a note to open a path it names (audit 2026-10-10 C15).
// Never blocks: every route exits 0. Fail-open on anything unparseable.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASK_TIMEOUT_NOTE, FORMAT_ASK_LEAD, FORMAT_ASK_REST, REASK_NOTE } from './communication-reminder-constants.mts';
import { settingsParseNotes } from './communication-reminder-settings.mts';
import { communicationReminderState } from './communication-reminder-state.mts';
import { modesText } from './communication-reminder-switches.mts';
import { PATH_IN_ANSWER_RE, SAVE_LINE, STREAK_SHORT, STREAK_TURNS, correctionMarker, correctionStreak, correctionTurn, repeatsLastPrompt, typedAnswers } from './communication-reminder-turns.mts';
import type { AgentCap, AskedCalls, HookPayload, Layout, ModesHost, ModesPrelude, Prelude } from './communication-reminder-types.mts';
const ENTRY_FILE = fileURLToPath(new URL('./communication-reminder.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);
// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running - envOf falls back to the bare ALFRED_CODE_ read (pre-2.0.0 behaviour) the same
// way.
let envOf = (env: NodeJS.ProcessEnv, suffix: string): string | undefined => env[`ALFRED_CODE_${suffix}`];
let harnessPrompt: (prompt: unknown) => boolean = (prompt) => /^\s*(?:<(?:task-notification|local-command-stdout|local-command-caveat|agent-message|cross-session-message)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b)/.test(String(prompt || ''));   // hook-prelude.mts harnessPrompt
let pre: ModesPrelude | null = null;   // the prelude, for the modes' state and lines (R32)
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
// The project the hook runs for: the launch's project dir, else the payload's cwd, else this process's.
const projectRoot = (): string => process.env.CLAUDE_PROJECT_DIR || communicationReminderState.payload.cwd || process.cwd();
const BUDGET = 900; // soft: ~3 sentences plus points, the rule's own shape
// The budget text, one copy for both routes that inject it.
// The rule (alfred-interaction.md) is the budget's home, cached once; this per-turn copy carries only the delta that
// needs the last-position slot (audit 2026-10-14 RU06: the full 751-char text rode every prompt and session start, saved
// in the transcript each turn - ~22.5K chars over a 30-turn session).
const BUDGET_TEXT =
        `Answer budget (alfred-interaction.md): at most ${BUDGET} characters of prose, near 150 words, bullets count; lead with 3 sentences or fewer, a short reply too, result first; answer only what was asked - no unasked size, risks or other ways; a result, cause or recommendation's first sentence carries its label: (high confidence), (medium confidence - <what is not verified>) or (low confidence - <why>); fit it before sending. ` +
        `Code, tables and command output are exempt. A list of items is a table, one short row each. A question gets an answer, not the work. So does a discussion - an idea, an opinion, an observation or thinking aloud - with at most read-only checks. It binds replies to the user only, never code, code comments, tickets or dev-log data. Only THIS message's depth words lift it (in detail / walk me ` +
        `through / step by step / teach me / ELI5 / write a plan, or the same ask in any language), and an entry of the user's personal preferences doc sets it. Single dashes and single quotes, an ` +
        `AskUserQuestion's text included.`;
// One MEASUREMENT row in the hook-blocks ledger (a `mode`, so the analyzer reads a probe, never a
// block). Best-effort - a lost row is a lost measurement, never a changed turn.
function ledgerRow(row: Record<string, unknown>): void {
  try {
    const root = projectRoot();
    const dir = (() => { try { return (require('./layout.mts') as Layout).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${String(communicationReminderState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: communicationReminderState.payload.hook_event_name || '', tool: '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}
// An ask the idle timeout closed is no answer (ruling S3, hook-prelude.mts `askTimedOut`): the session's timeout marker is
// written, one `ask-timeout` probe row, and a note that the run may go on on its own judgment but holds no approval -
// the dispatch guard denies the next implementer dispatch on a stamp written after it, once. An answered ask, or a
// typed prompt, clears the marker.
const timeoutMarker = (): string | null => { try { const p = require('./hook-prelude.mts') as Prelude; return typeof p.askTimeoutMarker === 'function' ? p.askTimeoutMarker(communicationReminderState.payload.session_id) : null; } catch { return null; } };
const askTimedOut = (r: unknown): boolean => { try { const p = require('./hook-prelude.mts') as Prelude; return typeof p.askTimedOut === 'function' && p.askTimedOut(r); } catch { return false; } };
const clearTimeoutMarker = () => { const m = timeoutMarker(); try { if (m) fs.rmSync(m, { force: true }); } catch { /* fail-open */ } };
// The size note on the LAST reply (reply-budget.mts), a typed prompt's only; a missing module or a failed read adds none.
const replyNote = (): string => { try { const note = (require('./reply-budget.mts') as typeof import('./reply-budget.mts')).noteFor(communicationReminderState.payload.transcript_path); return note ? ` ${note}` : ''; } catch { return ''; } };
// The native rules summary (rules-summary.mts), one more line of the same block; a missing module or a throw adds none.
const rulesSummary = (): string => {
  try {
    const line = (require(path.join(import.meta.dirname, 'rules-summary.mts')) as typeof import('./rules-summary.mts')).summaryLine(projectRoot(), communicationReminderState.payload.session_id, process.env);
    return line ? `\n${line}` : '';
  } catch { return ''; }
};
// The correction nudge, LOG-ONLY by default (the user's 'count first' ruling): 38 of 38 and then
// 35 of 35 measured corrections were never saved anywhere. ALFRED_CODE_CORRECTION_NUDGE:
// `log` (the seed, and the value when absent) writes one row per correction turn and injects
// nothing; `inject` also hands the save line back; `0` (or `off`) is off.
function nudgeMode(): 'off' | 'log' | 'inject'
{
  const mode = String(envOf(process.env, 'CORRECTION_NUDGE') || 'log').trim().toLowerCase();
  if (mode === '0' || mode === 'off') return 'off';
  return mode === 'inject' ? 'inject' : 'log';
}
const modesHost = (): ModesHost | null => (pre ? { prelude: pre, root: projectRoot(), ledgerRow } : null);
const emit = (out: Record<string, unknown>): void => { process.stdout.write(JSON.stringify(out)); };

// PostToolUse AskUserQuestion, closed by the idle timeout.
function timedOutAsk({ tool_response: response }: HookPayload): void
{
  const marker = timeoutMarker();
  try { if (marker) fs.writeFileSync(marker, new Date().toISOString()); } catch { /* a dir that takes no marker: the note still goes */ }
  ledgerRow({ mode: 'probe', kind: 'ask-timeout', reason: 'probe: an ask closed by the idle timeout - no answer',
    detail: { afkTimeoutMs: Number(typeof response === 'object' && response ? response.afkTimeoutMs : undefined) || null } });
  emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: ASK_TIMEOUT_NOTE } });
}

// PostToolUse AskUserQuestion, answered: an answer typed into the Other field is the user speaking.
function answeredAsk(payload: HookPayload): void
{
  clearTimeoutMarker();
  const typed = (() => { try { return typedAnswers(payload); } catch { return []; } })();
  if (!typed.length) return;
  const mode = nudgeMode();
  const notes: string[] = [];
  for (const { answer } of typed)
  {
    const marker = mode === 'off' || answer.length > STREAK_SHORT ? null : correctionMarker(answer);
    // a URL is no path to open
    const named = (answer.replace(/\b\w+:\/\/\S+/g, ' ').match(PATH_IN_ANSWER_RE) || [])[1] || null;
    ledgerRow({ mode: 'probe', kind: 'ask-answer-typed', reason: 'probe: an ask answered in its own words, not an offered label',
      detail: { chars: answer.length, correction: marker, path: !!named } });
    if (marker)
    {
      const inject = mode === 'inject';
      ledgerRow({ mode: 'probe', kind: 'correction', injected: inject, reason: `probe: a correction typed into an ask - ${inject ? 'save line injected' : 'logged, nothing injected'}`,
        detail: { marker, chars: answer.length, via: 'ask-answer' } });
      if (inject) notes.push(`CORRECTION: the answer typed into the ask reads as a correction - ${SAVE_LINE}`);
    }
    if (named)
    {
      notes.push(`The answer typed into the ask names a path (${named}). Open it before acting, and restate in visible text, one sentence, what the answer changes - a typed answer is often a redirect, and one naming a folder was re-read as a hand-off destination and never opened.`);
    }
  }
  if (notes.length) emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join(' ') } });
}

// A typed prompt's own notes: a verbatim re-ask, a streak of short turns, a correction. Each is '' where it does not hold.
function promptNotes(prompt: string | undefined): { extra: string; repeat: string; nudge: string }
{
  const repeat = repeatsLastPrompt(prompt) ? REASK_NOTE : '';
  const streak = correctionStreak(prompt);
  const extra = streak >= STREAK_TURNS ? FORMAT_ASK_LEAD + streak + FORMAT_ASK_REST : '';
  const mode = nudgeMode();
  const marker = mode === 'off' ? null : correctionTurn(prompt);
  const inject = !!marker && mode === 'inject';
  if (marker)
  {
    ledgerRow({ mode: 'probe', kind: 'correction', injected: inject,
      reason: `probe: a correction turn - ${inject ? 'save line injected' : 'logged, nothing injected'}`,
      detail: { marker, chars: String(prompt).trim().length } });
  }
  return { extra, repeat, nudge: inject ? ` CORRECTION: this reads as a correction - ${SAVE_LINE}` : '' };
}

// UserPromptSubmit.
function typedPrompt(payload: HookPayload): void
{
  // A harness prompt is no user turn: no budget, no correction test (audit 2026-10-10 C25, 5e550101: the 780-char
  // budget rode a background gate's completion notice, ~195 tokens carried on every later message; 2026-10-14 HK14: and
  // every seat's hand-back - 351 of 960 injections in a week).
  if (harnessPrompt(payload.prompt)) return;
  communicationReminderState.harnessPrompt = harnessPrompt;
  clearTimeoutMarker();
  // A denial the agent cap recorded lives for one typed prompt: the Stop half never continues once the user moved on.
  try
  {
    const agentCap = require('./agent-cap.mts') as AgentCap;
    const reg = agentCap.openRegistry(projectRoot(), payload.session_id, process.env);
    if (reg) agentCap.clearDenied(reg);
  }
  catch { /* no module: nothing recorded */ }
  const { extra, repeat, nudge } = promptNotes(payload.prompt);
  const modes = modesText(payload.prompt, modesHost());
  // The reason of each guard ask the user said No to: Claude Code drops the ask's own context on a No (asked-calls.mts).
  const refused = (() => { try { const calls = require('./asked-calls.mts') as AskedCalls; return calls.refusalNote(calls.refusedCalls(payload)); } catch { return ''; } })();
  // A settings file that stopped parsing mid-session, named once per change (communication-reminder-settings.mts).
  const settingsNotice = (() => { try { const notes = settingsParseNotes(projectRoot()); return notes.length ? `${notes.join('\n')}\n` : ''; } catch { return ''; } })();
  // The ON line is a systemMessage beside the context: the user sees it, the model reads the context lines (spec section 3).
  emit({
    ...(modes.message ? { systemMessage: modes.message } : {}),
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: settingsNotice + (modes.line ? `${modes.line}\n` : '') + BUDGET_TEXT + replyNote() + extra + repeat + nudge + refused + modes.context + rulesSummary() },
  });
  // The session status file (session-status.mts): this prompt's autoRun and scoring, under history-session's own gates.
  // The stand-down runs as the write's gate, only once the compare says a write is due (R137).
  try { const prelude = pre; if (prelude) (require('./session-status.mts') as typeof import('./session-status.mts')).onPrompt(payload, modes, () => !prelude.standDown('history-session')); } catch { /* the status file never costs the prompt */ }
}

// A COMPACTION rebuilds the context without the injection and emits no UserPromptSubmit, so the
// budget simply disappears for the rest of the session: measured absent for 74 of 195 messages in
// one session and 277 of 366 (75.7%) in another, where the close came in at 1.44x the hard cap -
// all four compactMetadata.preservedMessages records carry preserved:false for the budget's uuid.
// A co-installed plugin's banner WAS re-injected at every compaction, so this route is proven.
// Any hook whose whole value is an INJECTION needs this wiring; a hook that only BLOCKS does not.
// A seat's own compaction runs this inside the seat (its agent_id on the payload, loading audit 2026-10-21 G3): a
// seat's report has its own shape, so no budget goes there.
function compacted(): void
{
  emit({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: BUDGET_TEXT + modesText(null, modesHost()).context + rulesSummary() } });
}

// The hook's run, once Node starts it through communication-reminder.js: the payload, then the one route its event takes.
function main(): void {
  try {
    const prelude = require('./hook-prelude.mts') as Prelude;
    envOf = prelude.envOf;
    harnessPrompt = prelude.harnessPrompt || harnessPrompt;
    if (prelude.scoringState) pre = prelude as ModesPrelude;
    if (prelude.standDown('communication-reminder')) process.exit(0);
  } catch { /* an install without the prelude runs the hook unchanged */ }
  let parsed: unknown;
  try { parsed = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
  if (!parsed || typeof parsed !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
  const payload = parsed as HookPayload;
  communicationReminderState.payload = payload;
  // GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
  let cursorOff = false;
  try { cursorOff = (require('./hook-prelude.mts') as Prelude).cursorStandDown(payload, ENTRY_FILE); } catch { /* no prelude: run */ }
  if (cursorOff) process.exit(0);

  const event = payload.hook_event_name;
  if (event === 'PostToolUse' && payload.tool_name === 'AskUserQuestion') { if (askTimedOut(payload.tool_response)) timedOutAsk(payload); else answeredAsk(payload); }
  else if (event === 'UserPromptSubmit') typedPrompt(payload);
  else if (event === 'SessionStart' && !payload.agent_id) compacted();
  process.exit(0);
}
if (IS_MAIN) main();
