import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import nodePath from 'node:path';
import { AUTO_SKILL_RE, typedLine } from './guard-fresh-session-start-flow.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Prelude } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
// --- the MODE BANNER (the user's ruling, 2026-10-15) ---
// A typed task, capture, loop, issue or mode command opens its first reply with two lines saying how this session
// will behave during the run: whether auto-run is on (each ask answered with its Recommended option while the user is away - no
// typed prompt in the last 10 minutes - and waiting for them otherwise, or each one waiting
// for the user), and how it meets a full context - it compacts (hook-prelude.mts compactCause), or it offers
// a fresh session at its trigger - with the numbers behind it, from the same engine every offer reads. Once per typed
// command: the expansion fires once, and the lines say they are not repeated. Never on a phase's Skill call, a seat's or
// a session nobody is at. It rides AFTER whatever else this expansion injects, so each of those keeps its own shape.
export const BANNER_RE = AUTO_SKILL_RE;   // every family a banner opens can run in auto-run (capture joined 2026-10-17, mode 2026-10-27)
const BANNER_HEAD = 'Open your reply to this command with these two lines, exactly as written, and never repeat them in a later reply:';
const tokens = (n: number) => (n >= 1000000 && n % 1000000 === 0 ? `${n / 1000000}M` : `${Math.round(n / 1000)}k`);
// A configured auto-compact window this project's own compactions show was not honoured (fresh-session.mts
// compactWindowIgnored - audit 2026-10-20 C10): said ONCE per session, wherever the session first meets it (a compaction
// start or a banner), naming the documented route that applies a window to the running session. No cause is claimed.
export function acwIgnoredNote() {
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
export const lasts = () => { try { return (require('./hook-prelude.mts') as Prelude).autoLasts(PROJECT_ROOT()); } catch { return 'auto-run stays on for the session until'; } };
export const standingHere = () => { try { return (require('./hook-prelude.mts') as Prelude).autoRunStanding(PROJECT_ROOT()); } catch { return false; } };
// Where the standing auto-run is held, for the run contract: this folder's own mode file, or - mode inheritance D3 - the member's it inherits.
export const standingFile = () => {
  try { const i = (require('./mode-settings.mts') as typeof import('./mode-settings.mts')).autoRunInherited(PROJECT_ROOT(), process.env);
    if (i && i.held === 'own') return `${i.from}/.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1 - this folder inherits it`; } catch { /* the own file's wording */ }
  return '.claude/settings.local.json holds ALFRED_CODE_AUTO_RUN=1';
};
export function modeBanner(autoOn: boolean) {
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
export function firstExpansion() {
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
// The solve flow a /mode-auto-run code change follows by reading it: the library copy the model could load - personal, then
// project, the prelude's order - while skillOverrides leaves it on or user-invocable-only; never the plugin cache's own
// stack/skills source, which is no copy. A copy skillOverrides turns off is said as such (M8), never as not installed.
export function solveFlowLine() {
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
// Context comes from the last assistant message's usage, same source the stop contract uses: a
// `<synthetic>` row's zero usage is skipped, and a last row bigger than the window retries over 8MB.
export function lastUsage(tail = 512 * 1024) {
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
export function priorOrchestrationRun() {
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
export function compactNoteFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), `guard-fresh-compactnote-${key}.said`);
}
export function chainedOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-fresh-chained-${key}.offered`;
}
// The chained offer is SPENT only once an ask was answered after it, like the size offer: the file records the
// transcript's size when it was injected (`size <n>`). Written at injection alone, an offer injected on a prompt the
// client double-submitted landed on the abandoned branch and silenced the live one (audit 2026-10-10 C09, 5e550067:
// 53 messages on cycle 1's history, ~9.3M of 35.1M cache-read). A file from before this line carries no size: spent.
export function chainedOfferSpent() {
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
export const REOFFER_GROWTH = 1.5;
export function sizeOfferFile() {
  const key = String(guardFreshSessionStartState.payload.transcript_path || guardFreshSessionStartState.payload.session_id || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-fresh-size-${key}.offered`;
}
// The offer file holds the context it was made at and the transcript's size then: the offer counts as ANSWERED only
// once an ask was answered past that size. Written at the deny alone, the identical retry passed with no ask between
// (audit 2026-10-08, replayed 2 then 0). A file from before this line carries no size and reads as answered.
export function sizeOfferedAt() {
  try { return parseInt(fs.readFileSync(sizeOfferFile(), 'utf8'), 10) || 0; } catch { return 0; }
}
export function sizeOfferAnswered() {
  try {
    const at = fs.readFileSync(sizeOfferFile(), 'utf8').trim().split(/\s+/)[1];
    return at === undefined || guardFreshSessionStartState.fresh.askAnsweredSince(parseInt(at, 10) || 0);
  } catch { return true; }
}
export function recordSizeOffer(ctx: number) {
  try { fs.writeFileSync(sizeOfferFile(), `${ctx} ${guardFreshSessionStartState.fresh.transcriptSize()}`); } catch { /* never let state break the gate */ }
  sweepOffers();
}
// State hygiene when an offer is written (hook-prelude.mts sweepStale, audit 2026-10-08 S9): offers past 7 days go.
export function sweepOffers() {
  try {
    const pre = (require('./hook-prelude.mts') as Prelude);
    if (typeof pre.sweepStale === 'function') pre.sweepStale(guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir(), 'guard-fresh-');
  } catch { /* no prelude: nothing swept */ }
}
