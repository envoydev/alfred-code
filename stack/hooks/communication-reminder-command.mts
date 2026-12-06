// The short-answer contract (alfred-interaction.md: 'at most 3 sentences plus points', 'if the
// user wants deeper detail they will ask') failed as prose the same way every other house mandate
// did: the user re-asked for it as a BRAND NEW rule while both rule copies carried it verbatim,
// and the memory record holds four separate 'you write too much text' / 'shorter and simpler'
// corrections across sessions. Prose guards measured ignored 1/5-1/3 of the time; mechanisms held.
// This hook is the mechanization. It was guard-answer-length.js (until 2026-10-20, when it blocked long answers), then
// guard-answer.js (until 2026-11-22): it defends nothing, it only sends the reminder, so it takes that name.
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
//   for the session and gets its `[mode]` line, an on line names what to grade, a typed stack gets the stacked line - the state is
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
const ENTRY_FILE = fileURLToPath(new URL('./communication-reminder.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// The members of the payload the hook gets on stdin that this file reads; it is parsed JSON, so each may be absent.
interface ToolResponse { answers?: Record<string, unknown> | null; afkTimeoutMs?: unknown }
interface AskOption { label?: unknown }
interface AskQuestion { question?: unknown; options?: AskOption[] | null; multiSelect?: unknown }
interface HookPayload
{
  hook_event_name?: string;
  tool_name?: string;
  tool_use_id?: string;
  session_id?: string;
  agent_id?: string;
  cwd?: string;
  transcript_path?: string;
  prompt?: string;
  tool_input?: { questions?: AskQuestion[] } | null;
  tool_response?: ToolResponse | string | null;
}
// What modeFlags (hook-prelude.mts) returns for a typed line, and the scoring state it reads.
interface ModeFlags
{
  family: boolean;
  mode: string | null;
  flagOnly: boolean;
  extra: boolean;
  autoRun: string | null;
  scoring: string | null;
  compact: string | null;
  guardLevel: string | null;
  level: string | null;
  rounds: string | null;
}
interface ScoringState
{
  usable: boolean;
  on: boolean;
  level: number;
  rounds: number;
  outputs: string[];
  ignored: string[];
  source: string;
  copy: string | null;
}
// The state of this prompt's scoring: the loader's state, plus the typed switch's flag and the text it gave.
interface ScoringView extends ScoringState { flag: string | null; said?: string; saved?: string }
interface Layout { statsPath: (root: string, parts: string[]) => string }
interface ModesText { context: string; message: string; line: string; autoRun?: boolean; scoring?: ScoringView | null }
interface Fresh { use: (input: HookPayload) => void; autoCompactWindow: () => number | null | undefined }
interface AgentCap
{
  startLine: (env: NodeJS.ProcessEnv) => string;
  openRegistry: (root: string, sessionId: string | undefined, env: NodeJS.ProcessEnv) => unknown;
  clearDenied: (registry: unknown) => void;
}
interface AskedCalls { refusalNote: (calls: unknown) => string; refusedCalls: (input: HookPayload) => unknown }
interface ApprovalStamp { live?: boolean; session?: string; first?: string }
interface ModeWrite { changed?: boolean; why?: string }
interface ModeSettings
{
  writeModes: (root: string, updates: Record<string, string | null>) => ModeWrite;
  WHY: Record<string, string>;
  said: (result: ModeWrite) => string;
  autoRunInherited: (root: string, env: NodeJS.ProcessEnv) => { held?: string; from?: string } | null;
  fromTag: (root: string, key: string, on: boolean, env: NodeJS.ProcessEnv) => string;
}
// The members of hook-prelude.mts this file reads. All but envOf, standDown and cursorStandDown are feature-detected or
// read only once the prelude has the scoring state, since a copy older than this hook may lack them.
interface Prelude
{
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined;
  harnessPrompt?: (prompt: unknown) => boolean;
  scoringState?: (root: string, sessionId: string | undefined, env: NodeJS.ProcessEnv) => ScoringState;
  standDown: (hook: string) => boolean;
  cursorStandDown: (input: object, file: string) => boolean;
  askTimeoutMarker?: (sessionId: string | undefined) => string | null;
  askTimedOut?: (response: unknown) => boolean;
}
interface ModesPrelude extends Prelude
{
  scoringState: (root: string, sessionId: string | undefined, env: NodeJS.ProcessEnv) => ScoringState;
  SCORING_PHRASES: Record<string, string>;
  scoringNotedFile: (root: string, sessionId: string | undefined, env: NodeJS.ProcessEnv) => string | null | undefined;
  scoringHeldFile: (root: string, sessionId: string, env: NodeJS.ProcessEnv) => string;
  sweepStale: (dir: string, prefix: string) => void;
  sweepScoringFolders: (dir: string) => void;
  autoRunFor?: (input: HookPayload, env: NodeJS.ProcessEnv, flags: ModeFlags | null) => boolean;
  autoRunRefusal: (input: HookPayload, env: NodeJS.ProcessEnv, flags: ModeFlags | null) => string;
  approvalStamp: (input: HookPayload, env: NodeJS.ProcessEnv) => ApprovalStamp | null;
  modeFlags: (text: string) => ModeFlags;
  stackNamed: (text: unknown) => boolean;
  pluginWalkNow?: (input: HookPayload, prompt: unknown) => string;
  hookDisabled: (hook: string, env: NodeJS.ProcessEnv) => boolean;
  compactCause?: (input: HookPayload, env: NodeJS.ProcessEnv, flags: ModeFlags | null) => unknown;
  guardLevel?: (env: NodeJS.ProcessEnv) => string;
}

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running - envOf falls back to the bare ALFRED_CODE_ read (pre-2.0.0 behaviour) the same
// way.
let envOf: Prelude['envOf'] = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
let harnessPrompt: (prompt: unknown) => boolean = (prompt) => /^\s*<task-notification>/.test(String(prompt || ''));   // hook-prelude.mts harnessPrompt
let pre: ModesPrelude | null = null;   // the prelude, for the modes' state and lines - no prelude, no scoring, no auto-run line, no ON line (R32)
if (IS_MAIN) {
  try {
    const prelude = require('./hook-prelude.mts') as Prelude;
    envOf = prelude.envOf;
    harnessPrompt = prelude.harnessPrompt || harnessPrompt;
    if (prelude.scoringState) pre = prelude as ModesPrelude;
    if (prelude.standDown('communication-reminder')) process.exit(0);
  } catch { /* an install without the prelude runs the hook unchanged */ }
}
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
let payload: HookPayload;
try {
  payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
if (!payload || typeof payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - outside the try, a caller's exit must not be swallowed.
let cursorOff = false;
try { cursorOff = (require('./hook-prelude.mts') as Prelude).cursorStandDown(payload, ENTRY_FILE); } catch { /* no prelude: run */ }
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
  const w = process.stderr.write.bind(process.stderr) as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
  process.stderr.write = (chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); };
  const exit: (code?: number | string | null) => never = process.exit.bind(process);
  process.exit = (code?: number | string | null): never => {
    if (code === 2) {
      try {
        const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as Layout).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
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
          reason: last.split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: (globalThis as { BLOCK_DETAIL?: unknown }).BLOCK_DETAIL || undefined,
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  };
})();

const BUDGET = 900; // soft: ~3 sentences plus points, the rule's own shape

// --- transcript tail (last ~512KB): the final assistant message and the user's last real turn ---
function tailLines(): string[] {
  const p = payload.transcript_path;
  if (!p) return [];
  const size = fs.statSync(p).size;
  const start = Math.max(0, size - 512 * 1024);
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(size - start);
  fs.readSync(fd, buf, 0, buf.length, start);
  fs.closeSync(fd);
  return buf.toString('utf8').split('\n');
}

// Prose only: code blocks, tables, inline spans and link targets are the parts a short answer is
// allowed to be long in - they carry the payload, not the talking.
function proseOf(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*\|.*$/gm, '')
    .replace(/^\s*>.*$/gm, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/\]\([^)\s]*\)/g, ']')
    .replace(/\s+/g, ' ')
    .trim();
}

// The budget text, one copy for both routes that inject it.
// The rule (alfred-interaction.md) is the budget's home, cached once; this per-turn copy carries only the delta that
// needs the last-position slot (audit 2026-10-14 RU06: the full 751-char text rode every prompt and session start, saved
// in the transcript each turn - ~22.5K chars over a 30-turn session).
const BUDGET_TEXT =
        `Answer budget (alfred-interaction.md): at most ${BUDGET} characters of prose, near 150 words, bullets count; lead with 3 sentences or fewer, a short reply too, result first; answer only what was asked - no unasked size, risks or other ways; a result, cause or recommendation's first sentence carries its label: (high confidence), (medium confidence - <what is not verified>) or (low confidence - <why>); fit it before sending. ` +
        `Code, tables and command output are exempt. A list of items is a table, one short row each. A question gets an answer, not the work. It binds replies to the user only, never code, code comments, tickets or dev-log data. Only THIS message's depth words lift it (in detail / walk me ` +
        `through / step by step / teach me / ELI5 / write a plan, or the same ask in any language), and an entry of the user's personal preferences doc sets it. Single dashes and single quotes, an ` +
        `AskUserQuestion's text included.`;

// --- the correction streak: N short human turns in a row, each right after a long answer -----
// The interaction rule says a re-ask on the SAME deliverable is ONE format AskUserQuestion, not
// another redraft. It shipped as prose and lost: nine corrections, nine redrafts, 1.64M cache-read,
// no ask. The detector is tuned on that one session - three short turns (under 200 chars), each
// following an assistant answer over 1,500 chars of prose - and it only INJECTS a line, so a wrong
// guess costs one sentence of context, never a turn. Watched for a week before it grows.
const STREAK_TURNS = 3;
const STREAK_SHORT = 200;
const STREAK_LONG = 1500;
interface ContentBlock { type?: string; text?: string }
interface TranscriptRow { type?: string; isMeta?: boolean; message?: { id?: string; content?: string | ContentBlock[] } }
interface Turn { role: 'assistant' | 'user'; len: number; text?: string; interrupt?: boolean }
// In order: { role, len } - assistant rows merged by message.id, prose only; a user turn also keeps
// its text, and an interruption row is marked, because it sits between an answer and its correction.
function conversationTurns(): { turns: Turn[]; lastUserText: string } {
  const turns: Turn[] = [];
  let lastId: string | null = null;
  let lastUserText = '';
  for (const line of tailLines()) {
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let o: TranscriptRow | null;
    try { o = JSON.parse(line) as TranscriptRow | null; } catch { continue; }
    if (!o || !o.message) continue;
    if (o.type === 'assistant' && Array.isArray(o.message.content)) {
      const text = o.message.content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
      const len = proseOf(text).length;
      const id = o.message.id;
      const prev = turns[turns.length - 1];
      if (id && id === lastId && prev && prev.role === 'assistant') prev.len += len;
      else turns.push({ role: 'assistant', len });
      lastId = id || null;
    } else if (o.type === 'user' && !o.isMeta) {
      const c = o.message.content;
      const typed = typeof c === 'string' ? c
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '';
      // tool results, harness markers and slash commands are not corrections
      if (!typed.trim() || /^\s*</.test(typed)) continue;
      lastUserText = typed.trim();
      turns.push({ role: 'user', len: lastUserText.length, text: lastUserText, interrupt: /^\[Request interrupted by user/.test(lastUserText) });
    }
  }
  return { turns, lastUserText };
}
function correctionStreak(currentPrompt: unknown): number {
  try {
    const { turns, lastUserText } = conversationTurns();
    // the prompt being submitted is the last turn - unless the transcript already holds it
    const now = String(currentPrompt || '').trim();
    if (now && now !== lastUserText && !/^</.test(now)) turns.push({ role: 'user', len: now.length });
    let streak = 0;
    for (let i = turns.length - 1; i >= 1; i -= 2) {
      const u = turns[i];
      const a = turns[i - 1];
      if (!u || !a || u.role !== 'user' || a.role !== 'assistant' || u.len === 0 || u.len > STREAK_SHORT || a.len < STREAK_LONG) break;
      streak += 1;
    }
    return streak;
  } catch { return 0; }
}

// --- correction-turn test (the one single-turn test; analyze-usage.js carries the pinned copy) ---
// The old test was a SHAPE - a short turn right after a 1,500+ char answer - so it counted whatever
// the user said next: replayed over the local transcripts, 51 of its 60 hits were status checks,
// questions and requests (and it missed the corrections that followed a short answer). A correction
// is now a short typed turn that follows an answer of any length AND carries a correction marker -
// in-sample, 3 of the replay's 52 hits were not corrections. A STRONG marker counts anywhere; a WEAK
// one (an opening 'but', 'instead', 'it should') only in a turn that asks nothing, where it is a
// correction rather than a challenge. 'why can't you' is a question about a limit, not a correction.
// Audit 2026-10-20 C20: 'why you' after an explain verb ('Explain why you chose X', 4a210c3c) asks for an explanation,
// and a 'not working' / 'doesn't work' inside a stated reason ('push without ci, because it's not working', 3a8a1ee3) is
// the user's remark about their own system - neither counts.
const CORRECTION_STRONG_RE = /^\W*(?:no|nope|nah|wrong|incorrect|not (?:that|this|what|quite|like that|right|correct)|undo|revert|roll ?back)\b|(?:^|[.,;:!?]\s*|\b(?:but|and|please|pls|so|then|also|just)\s+)(?:do not|don'?t|dont|never|stop \w+ing)\b|\byou (?:did not|didn'?t|didnt|have not|haven'?t|havent|should not|shouldn'?t|forgot|missed|ignored|broke|skipped|removed|deleted|dropped|lost|said|told)\b|(?<!\b(?:explain|describe|tell me|show me|clarify|walk me through)\b[^.!?\n]{0,40})\bwhy (?:did |do |are |have |haven'?t |didn'?t |would |were )?you\b(?! (?:cannot|can'?t|can not|couldn'?t)\b)|\bi (?:said|asked|told you|meant|wanted|did not ask|didn'?t ask|never asked|already (?:said|told|asked))\b|\b(?:still|again) (?:there|broken|fail\w*|wrong|the same|red|happen\w*|error\w*|doesn'?t|does not|isn'?t|is not|not)\b|\bsame (?:error|issue|problem|bug)\b|\b(?:that'?s|that is|this is|it'?s|it is) (?:wrong|incorrect|not (?:right|correct|what|how|it))\b|\bnot what i\b|\bi (?:do not|don'?t|dont|did not|didn'?t) (?:want|need|like)\b|(?<!\b(?:because|cause|coz|cuz)\b[^.,!?\n]{0,40})(?:\b(?:does not|doesn'?t|did not|didn'?t) (?:fit|work|help|make sense)\b|\bnot working\b)|\b(?:too (?:long|much text|verbose|many words|complicated|complex)|a lot of text|less text|shorter|simpler|more concise)\b/i;
const CORRECTION_WEAK_RE = /^\W*but\b|^\W*(?:ok(?:ay)?|yes|yeah|fine|sure|good|right)\b\W*but\b|^\W*stop\b|\binstead\b|(?<!\b(?:what|which|how|whether|where|when|who|why)\b[^.,;:!?\n]{0,60})\b(?:it|this|that|they|these|those|there) should(?:n'?t| not| have| be| stay| use| go)\b/i;
function correctionMarker(text: unknown): string | null {
  const t = String(text || '').replace(/[‘’]/g, "'").trim();
  const m = t.match(CORRECTION_STRONG_RE) || (!t.includes('?') && t.match(CORRECTION_WEAK_RE));
  return m ? m[0].trim().slice(0, 40) : null;
}
// --- end correction-turn test

// The prompt being submitted, judged by the test above: it follows an assistant answer (an
// interruption row between them does not count) and is a typed turn of at most STREAK_SHORT chars.
function correctionTurn(currentPrompt: unknown): string | null {
  try {
    const now = String(currentPrompt || '').trim();
    if (!now || now.length > STREAK_SHORT || /^[</]/.test(now)) return null;
    const marker = correctionMarker(now);
    if (!marker) return null;
    const { turns } = conversationTurns();
    let end = turns.length;
    const lastTurn = turns[end - 1];
    if (end && lastTurn && lastTurn.role === 'user' && lastTurn.text === now) end -= 1; // the prompt's own row
    for (let i = end - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      if (!turn) break;
      if (turn.role === 'assistant') return marker;
      if (!turn.interrupt) return null;
    }
    return null;
  } catch { return null; }
}

// One MEASUREMENT row in the hook-blocks ledger (a `mode`, so the analyzer reads a probe, never a
// block). Best-effort - a lost row is a lost measurement, never a changed turn.
function ledgerRow(row: Record<string, unknown>): void {
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
    const dir = (() => { try { return (require('./layout.mts') as Layout).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ENTRY_FILE), event: payload.hook_event_name || '', tool: '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}

// --- the verbatim re-ask: the same question, typed again ------------------------------------
// Measured in three sessions of one day: the user re-sent an identical question 2-3 times (one of
// them escalating /model and /effort between the tries) before the run recognized the
// miscommunication and asked what was meant. 'Ambiguous goal: ask' was loaded, verbatim, in the
// session that took three. A repeat is evidence the last answer missed the goal, not evidence the
// answer needs to be longer - so the FIRST repeat is the signal.
// Only the last typed turn is compared, and only a prompt long enough to be a question: a repeated
// 'continue' / 'go on' is pacing. The prompt row is already on disk when this hook fires, so a
// trailing copy of the prompt itself is dropped before the comparison - otherwise every turn would
// read as its own repeat.
const REPEAT_MIN_CHARS = 15;
function repeatsLastPrompt(currentPrompt: unknown): boolean {
  try {
    const now = String(currentPrompt || '').trim();
    if (now.length < REPEAT_MIN_CHARS || /^\s*[</]/.test(now)) return false;
    const typed: string[] = [];
    let answered = true;   // has an assistant row followed the last typed turn?
    for (const line of tailLines()) {
      if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
      let o: TranscriptRow | null;
      try { o = JSON.parse(line) as TranscriptRow | null; } catch { continue; }
      if (!o || !o.message) continue;
      if (o.type === 'assistant') { answered = true; continue; }
      if (o.type !== 'user' || o.isMeta) continue;
      const c = o.message.content;
      const t = typeof c === 'string' ? c
        : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n') : '';
      if (!t.trim() || /^\s*[</]/.test(t.trim())) continue;
      typed.push(t.trim());
      answered = false;
    }
    // The prompt row is written BEFORE this hook fires on some builds and after it on others. It is
    // this turn's own row exactly when no assistant row follows it - that trailing copy is dropped,
    // or every turn would read as its own repeat.
    if (!answered && typed.length && typed[typed.length - 1] === now) typed.pop();
    return typed.length > 0 && typed[typed.length - 1] === now;
  } catch { return false; }
}

// --- the answer TYPED into an ask (audit 2026-10-10 C15 / C07) ----------------------------------------------------
// An answer written into an AskUserQuestion's Other field is the user speaking, but it arrives as a tool result, so the
// prompt-time readers above never saw it: two corrections typed there ('Why you bother me ... Right now!') logged no
// correction row and the session's lesson never reached memory (4f1c2ebb), a project fact typed there was neither logged
// nor saved (8f44a003), and an answer naming a folder was re-read as the hand-off destination and never opened
// (69dbed46). So each answer that matches none of the offered labels writes one `ask-answer-typed` row, a short one
// carrying a correction marker also writes the `correction` row (the same test, the same nudge mode), and one naming a
// path gets a note to open it and restate what it changes before acting. Log and inject only - it never blocks.
const PATH_IN_ANSWER_RE = /(?:^|[\s'"(`])((?:~|\.{1,2})?\/?(?:[\w.@-]+\/){2,}[\w.@-]*)/;
// The save line both correction routes inject. A correction often carries a PROJECT FACT (audit 2026-10-10, T5
// cross-track, 84eedb4b: 'api from develop is for current version' - a branch pairing acted on, never stored) or a stated
// preference (audit 2026-10-11 SD16, session ce9d4811: 'I do not want it global but per project scope' was never stored and
// restated 3 minutes later). The stack depends on no memory server since 2026-10-24, so the line names the two homes that
// outlast the session: the preferences docs for how the user wants the work done, Claude Code's own memory for the rest.
const SAVE_LINE = 'keep what it teaches before continuing - a preference it states (\'per project, never global\') as an entry '
  + 'in the preferences docs (/capture-preferences), and the lesson or a project fact it states (a branch, an environment, a '
  + 'version pairing) in Claude Code\'s own memory';
function typedAnswers(p: HookPayload): { question: string; answer: string }[] {
  const asked = p.tool_input && p.tool_input.questions;
  const questions = Array.isArray(asked) ? asked : [];
  const response = p.tool_response;
  let answers: Record<string, unknown> | null = response && typeof response === 'object' && response.answers && typeof response.answers === 'object'
    ? response.answers : null;
  if (!answers) {
    // the text form: The user answered: "Q"="A" (one pair per question)
    const t = typeof p.tool_response === 'string' ? p.tool_response : JSON.stringify(p.tool_response || '');
    answers = {};
    for (const [, question = '', value = ''] of t.matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) answers[question] = value;
  }
  const out: { question: string; answer: string }[] = [];
  for (const [q, a] of Object.entries(answers)) {
    const answer = String(a || '').trim();
    if (!answer) continue;
    const spec = questions.find((x) => x && String(x.question || '').trim() === q.trim());
    const labels = new Set(((spec && spec.options) || []).map((o) => String((o && o.label) || '').trim()));
    const parts = spec && spec.multiSelect ? answer.split(/,\s*/) : [answer];
    if (labels.size && parts.every((x) => labels.has(x.trim()))) continue;
    out.push({ question: q, answer });
  }
  return out;
}
// An ask the idle timeout closed is no answer (ruling S3, hook-prelude.mts `askTimedOut`): the session's timeout marker is
// written, one `ask-timeout` probe row, and a note that the run may go on on its own judgment but holds no approval -
// the dispatch guard denies the next implementer dispatch on a stamp written after it, once. An answered ask, or a
// typed prompt, clears the marker.
const ASK_TIMEOUT_NOTE = 'The question above timed out - nobody answered it (Claude Code closed the idle dialog). '
  + 'It is no answer: no approval, no consent, no pick. Go on only with steps that need no decision; never write an '
  + 'APPROVAL or AUTO stamp, commit or dispatch on it - re-ask when the user is back.';
const timeoutMarker = (): string | null => { try { const p = require('./hook-prelude.mts') as Prelude; return typeof p.askTimeoutMarker === 'function' ? p.askTimeoutMarker(payload.session_id) : null; } catch { return null; } };
const askTimedOut = (r: unknown): boolean => { try { const p = require('./hook-prelude.mts') as Prelude; return typeof p.askTimedOut === 'function' && p.askTimedOut(r); } catch { return false; } };
if (payload.hook_event_name === 'PostToolUse' && payload.tool_name === 'AskUserQuestion' && askTimedOut(payload.tool_response)) {
  const marker = timeoutMarker();
  try { if (marker) fs.writeFileSync(marker, new Date().toISOString()); } catch { /* a dir that takes no marker: the note still goes */ }
  ledgerRow({ mode: 'probe', kind: 'ask-timeout', reason: 'probe: an ask closed by the idle timeout - no answer',
    detail: { afkTimeoutMs: Number(typeof payload.tool_response === 'object' && payload.tool_response ? payload.tool_response.afkTimeoutMs : undefined) || null } });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: ASK_TIMEOUT_NOTE } }));
  process.exit(0);
}
const clearTimeoutMarker = () => { const m = timeoutMarker(); try { if (m) fs.rmSync(m, { force: true }); } catch { /* fail-open */ } };
if (payload.hook_event_name === 'PostToolUse' && payload.tool_name === 'AskUserQuestion') {
  clearTimeoutMarker();
  const typed = (() => { try { return typedAnswers(payload); } catch { return []; } })();
  if (!typed.length) process.exit(0);
  const nudgeMode = String(envOf(process.env, 'CORRECTION_NUDGE') || 'log').trim().toLowerCase();
  const notes = [];
  for (const { answer } of typed) {
    const marker = nudgeMode === '0' || nudgeMode === 'off' || answer.length > STREAK_SHORT ? null : correctionMarker(answer);
    // a URL is no path to open
    const named = (answer.replace(/\b\w+:\/\/\S+/g, ' ').match(PATH_IN_ANSWER_RE) || [])[1] || null;
    ledgerRow({ mode: 'probe', kind: 'ask-answer-typed', reason: 'probe: an ask answered in its own words, not an offered label',
      detail: { chars: answer.length, correction: marker, path: !!named } });
    if (marker) {
      const inject = nudgeMode === 'inject';
      ledgerRow({ mode: 'probe', kind: 'correction', injected: inject, reason: `probe: a correction typed into an ask - ${inject ? 'save line injected' : 'logged, nothing injected'}`,
        detail: { marker, chars: answer.length, via: 'ask-answer' } });
      if (inject) notes.push(`CORRECTION: the answer typed into the ask reads as a correction - ${SAVE_LINE}`);
    }
    if (named) {
      notes.push(`The answer typed into the ask names a path (${named}). Open it before acting, and restate in visible text, one sentence, what the answer changes - a typed answer is often a redirect, and one naming a folder was re-read as a hand-off destination and never opened.`);
    }
  }
  if (notes.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join(' ') } }));
  process.exit(0);
}

// --- the modes (stack-modes spec section 3; the mode-commands spec, 2026-11-12): the session's modes and their lines ---
// A mode is switched by its command, typed alone on its line (hook-prelude.mts modeFlags). A mode's state for this prompt
// is that line, else the stored state - computed here, never read back after the start hook's write, since the two
// hooks run in parallel: an auto-run `on` counts only when autoRunRefusal says '', else the stamp live for this session
// decides; the scoring command writes the session's SCORING- file, which outranks ALFRED_CODE_SCORING, and gets its
// `[mode]` line - the first line of the context, since the command file tells the model to say a line starting so. A
// seat's prompt and a missing prelude carry no line. Each other line rides after the budget with one leading space.
const AUTO_LINE = 'auto-run: on - each ask takes its (Recommended) option; only /alfred-code:mode:auto-run off ends it';
// The plugin's own walks are never auto-run's (the user's ruling, 2026-11-20): the line says so for their turns.
// A standing auto-run the checkout inherits from a workspace member's mode file (mode inheritance D3): the member's rel, else ''.
function inheritedAutoFrom(root: string): string | undefined {
  try { const i = (require('./mode-settings.mts') as ModeSettings).autoRunInherited(root, process.env); return i && i.held === 'own' ? i.from : ''; } catch { return ''; }
}
const inheritedAutoLine = (from: string | undefined): string => `auto-run: on, inherited from ${from} - each ask takes its (Recommended) option; /alfred-code:mode:auto-run off here stops it for this folder`;
const walkLine = (walk: string): string => `auto-run: on, but not for /alfred-code:${walk} - put each of its asks to the user and wait for the answer`;
const SCORING_UNUSABLE: Record<string, string> = { absent: 'the scoring skill is not installed in this project', off: 'the scoring skill is switched off in this project' };
function scoringPhrases(prelude: ModesPrelude, outputs: string[]): string | undefined {
  const p = outputs.map((o) => prelude.SCORING_PHRASES[o]);
  return p.length > 1 ? `${p.slice(0, -1).join(', ')} or ${p[p.length - 1]}` : p[0];
}
// ' (from <rel>)' on the bare scoring line where the member's mode file holds the state it says (mode inheritance D3).
function scoringFrom(root: string, on: boolean): string {
  try { return (require('./mode-settings.mts') as ModeSettings).fromTag(root, 'ALFRED_CODE_SCORING', on, process.env); } catch { return ''; }
}
function scoringOnLine(prelude: ModesPrelude, s: ScoringState, auto: boolean): string {
  return `scoring: on (level ${s.level}, rounds ${s.rounds}, ${s.source}${auto ? ', auto-run' : ''}) - load mode-output-scoring before releasing a ${scoringPhrases(prelude, s.outputs)}; /alfred-code:mode:scoring off stops it`;
}
// An ignored ALFRED_CODE_SCORING_OUTPUTS name is ledgered once per session and name: the names already reported sit in
// the session's SCORING-NOTED- file, and a name that file cannot take is not ledgered, so no prompt repeats it (R25).
function noteIgnored(prelude: ModesPrelude, root: string, sid: string | undefined, ignored: string[]): void {
  if (!ignored.length) return;
  const file = prelude.scoringNotedFile(root, sid, process.env);
  if (!file) return;
  let seen: string[] = [];
  try { seen = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* none noted yet */ }
  const fresh = ignored.filter((n) => !seen.includes(n));
  if (!fresh.length) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, fresh.map((n) => `${n}\n`).join(''));
  } catch { return; }
  for (const name of fresh) {
    ledgerRow({ mode: 'probe', kind: 'scoring-outputs-ignored', reason: `probe: ALFRED_CODE_SCORING_OUTPUTS names '${name}', which is no automatic output - ignored`, detail: { name } });
  }
}
// auto-run for this prompt: the typed off, the typed on when nothing refuses it, else the stamp live for this session.
function autoRunNow(prelude: ModesPrelude, flags: ModeFlags | null): boolean {
  try {
    if (typeof prelude.autoRunFor === 'function') return prelude.autoRunFor(payload, process.env, flags);
    // a prelude older than autoRunFor (the copy route mid-update): its body, from the calls that prelude has
    if (flags && flags.autoRun === 'off') return false;
    if (flags && flags.autoRun === 'on' && !prelude.autoRunRefusal(payload, process.env, flags)) return true;
    const stamp = prelude.approvalStamp(payload, process.env);
    return Boolean(stamp && stamp.live && stamp.session && stamp.session === String(payload.session_id || '') && /^AUTO\b/.test(String(stamp.first)));
  } catch { return false; }
}
// The scoring for this prompt: the state the loader's variables give, then the typed switch saved to the mode file (mode
// commands v2) where the scoring can be switched. A level outside 60 to 100 or a failed save changes nothing (`said`).
function scoringNow(prelude: ModesPrelude, flags: ModeFlags | null, root: string, sid: string | undefined): ScoringView | null {
  try {
    // State hygiene (R11): the SCORING- files (v1's switch files among them) and the draft folders, each at most once a day per dir.
    try {
      const sessions = path.dirname(prelude.scoringHeldFile(root, 'x', process.env));
      prelude.sweepStale(sessions, 'SCORING-');
      prelude.sweepScoringFolders(path.join(sessions, 'scoring'));
    } catch { /* no layout - nothing of ours to sweep */ }
    const s = prelude.scoringState(root, sid, process.env);
    noteIgnored(prelude, root, sid, s.ignored);
    const flag = flags && s.usable && s.copy !== 'user-invocable-only' ? flags.scoring : null;
    if (!flag || !flags) return { ...s, flag };
    const level = flags.level ? Number(flags.level) : null;   // stored canonical: 080 is 80
    if (level !== null && (level < 60 || level > 100)) return { ...s, flag: null, said: '[mode] the level is a whole number from 60 to 100 - nothing changed' };
    const rounds = flags.rounds ? Number(flags.rounds) : null;   // stored canonical: 03 is 3
    if (rounds !== null && (rounds < 1 || rounds > 10)) return { ...s, flag: null, said: '[mode] the rounds are a whole number from 1 to 10 - nothing changed' };
    const ms = require('./mode-settings.mts') as ModeSettings;
    const r = ms.writeModes(root, { ALFRED_CODE_SCORING: flag === 'on' ? '1' : '0', ...(level ? { ALFRED_CODE_SCORING_LEVEL: String(level) } : {}), ...(rounds ? { ALFRED_CODE_SCORING_ROUNDS: String(rounds) } : {}) });
    if (r.why) return { ...s, flag: null, said: `[mode] scoring could not be saved: ${ms.WHY[r.why]} - nothing changed` };
    if (r.changed) ledgerRow({ mode: 'probe', kind: 'scoring-flag', reason: `probe: scoring ${flag} saved to the mode file`, detail: { state: flag, level, rounds } });
    return { ...s, on: flag === 'on', level: level || s.level, rounds: rounds || s.rounds, flag, saved: ms.said(r), source: 'env' };   // this prompt wrote the child's own value
  } catch { return null; }
}
// The guard level for this prompt: the saved ALFRED_CODE_GUARD_LEVEL the loader gave, then the typed word saved to the mode
// file (`medium` is the default, so it removes the key). `said` is the [mode] line of a typed guard-level command, else ''.
function guardLevelNow(prelude: ModesPrelude, flags: ModeFlags | null, root: string): { level: string; said: string } {
  const read = (): string => (typeof prelude.guardLevel === 'function' ? prelude.guardLevel(process.env) : 'medium');
  try {
    if (!flags || flags.mode !== 'guard-level') return { level: read(), said: '' };
    if (flags.extra) return { level: read(), said: '[mode] the guard level is high, medium or low - nothing changed' };
    const word = flags.guardLevel;
    if (!word) return { level: read(), said: `[mode] guard level is ${read().toUpperCase()}` };
    const ms = require('./mode-settings.mts') as ModeSettings;
    const r = ms.writeModes(root, { ALFRED_CODE_GUARD_LEVEL: word === 'medium' ? null : word });
    if (r.why) return { level: read(), said: `[mode] guard level could not be saved: ${ms.WHY[r.why]} - nothing changed` };
    if (r.changed) ledgerRow({ mode: 'probe', kind: 'guard-level-flag', reason: `probe: guard level ${word} saved to the mode file`, detail: { level: word } });
    return { level: word, said: `[mode] guard level is ${word.toUpperCase()}${ms.said(r)}` };
  } catch { return { level: 'medium', said: '' }; }
}
// ' (at 400k)' when a settings file names this session's model's compaction window (the engine's own reader), else ''.
function compactAt(): string {
  try { const fresh = require('./fresh-session.mts') as Fresh; fresh.use(payload); const n = fresh.autoCompactWindow();
    return n ? ` (at ${Math.round(n / 1000)}k)` : ''; } catch { return ''; }
}
// The modes for this payload, once: `prompt` is the typed text (null on the compaction route - no typed line, no stack,
// no ON line). Returns the context lines, the scoring command's `[mode]` line and the ON line's text ('' when no mode is on).
function modesText(prompt: string | null | undefined): ModesText {
  // The agent cap's line (agent-cap.mts startLine): '' at the default 5, so a session that never set it pays nothing.
  let cap = '';
  try { if (!payload.agent_id) cap = (require('./agent-cap.mts') as AgentCap).startLine(process.env); } catch { /* no module: no line */ }
  cap = cap ? ` ${cap}` : '';
  const none: ModesText = { context: cap, message: '', line: '' };
  try {
    if (!pre || payload.agent_id) return none;
    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
    const sid = payload.session_id;
    const parsed = prompt === null ? null : pre.modeFlags(String(prompt || ''));
    const flags = parsed && parsed.family ? parsed : null;   // a mode command line, or a `/mode-auto-run <request>`
    const auto = autoRunNow(pre, flags);
    const s = scoringNow(pre, flags, root, sid);
    const guard = guardLevelNow(pre, flags, root);
    const lines: string[] = [];
    if (s && s.usable) {
      if (s.flag === 'off') lines.push('scoring: off');
      else if (s.on) lines.push(scoringOnLine(pre, s, auto));
      // a mode line switches and starts nothing, so it is no stack (spec section 4, round-0 M7)
      if (prompt !== null && pre.stackNamed(prompt) && !(parsed && parsed.flagOnly)) {
        lines.push(`scoring: stacked for this request (level ${s.level}, rounds ${s.rounds}) - grade this request's output with mode-output-scoring before releasing it`);
      }
    }
    if (auto) {
      const walk = typeof pre.pluginWalkNow === 'function' ? pre.pluginWalkNow(payload, prompt) : '';
      const from = walk ? '' : inheritedAutoFrom(root);
      lines.push(walk ? walkLine(walk) : from ? inheritedAutoLine(from) : AUTO_LINE);
    }
    const scoring = s !== null && s.usable && s.on;
    // auto-compact: auto-run, or the variable - this prompt's typed on or off first, while the hook that saves it runs
    const typed = flags && flags.compact && !pre.hookDisabled('guard-fresh-session-start', process.env) ? flags.compact : '';
    const compact = auto || (typed ? typed === 'on' : Boolean(typeof pre.compactCause === 'function' && pre.compactCause(payload, process.env, flags)));
    const on = [auto ? 'auto-run' : '', scoring ? `scoring (level ${s.level}${Number.isInteger(s.rounds) && s.rounds > 0 ? ` rounds ${s.rounds}` : ''})` : '', compact ? `auto-compact${compactAt()}` : '', guard.level !== 'medium' ? `guard level ${guard.level}` : ''].filter(Boolean);
    const line = parsed && parsed.mode === 'guard-level' ? guard.said
      : !(parsed && parsed.mode === 'scoring') || parsed.extra || !s ? ''
      : !s.usable || s.copy === 'user-invocable-only' ? `[mode] scoring is not available here: ${(s.copy && SCORING_UNUSABLE[s.copy]) || (s.usable ? 'the scoring skill is user-invocable-only here' : 'a scoring hook is switched off')}`
        : s.said || `[mode] scoring is ${scoring ? `ON${s.flag ? '' : scoringFrom(root, true)} (level ${s.level}, rounds ${s.rounds})` : `OFF${s.flag ? '' : scoringFrom(root, false)}${s.flag === 'off' ? ` (level ${s.level}, rounds ${s.rounds} kept)` : ''}`}${s.saved || ''}`;
    return { context: lines.map((l) => ` ${l}`).join('') + cap, message: prompt !== null && on.length ? `Modes ON: ${on.join(', ')}` : '', line, autoRun: auto, scoring: s };
  } catch { return none; }
}

// The size note on the LAST reply (reply-budget.mts), a typed prompt's only; a missing module or a failed read adds none.
const replyNote = (): string => { try { const note = (require('./reply-budget.mts') as typeof import('./reply-budget.mts')).noteFor(payload.transcript_path); return note ? ` ${note}` : ''; } catch { return ''; } };

// The native rules summary (rules-summary.mts), one more line of the same block; a missing module or a throw adds none.
const rulesSummary = (): string => {
  try {
    const line = (require(path.join(import.meta.dirname, 'rules-summary.mts')) as typeof import('./rules-summary.mts')).summaryLine(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd(), payload.session_id, process.env);
    return line ? `\n${line}` : '';
  } catch { return ''; }
};

if (payload.hook_event_name === 'UserPromptSubmit') {
  // A harness prompt is no user turn: no budget, no correction test (audit 2026-10-10 C25, 758ce661: the 780-char
  // budget rode a background gate's completion notice, ~195 tokens carried on every later message; 2026-10-14 HK14: and
  // every seat's hand-back - 351 of 960 injections in a week).
  if (harnessPrompt(payload.prompt)) process.exit(0);
  clearTimeoutMarker();
  // A denial the agent cap recorded lives for one typed prompt: the Stop half never continues once the user moved on.
  try {
    const agentCap = require('./agent-cap.mts') as AgentCap;
    const reg = agentCap.openRegistry(process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd(), payload.session_id, process.env);
    if (reg) agentCap.clearDenied(reg);
  } catch { /* no module: nothing recorded */ }
  const repeat =repeatsLastPrompt(payload.prompt) ? ' VERBATIM RE-ASK: this prompt is identical to ' +
    'the previous one. The last answer missed - do not re-answer it longer or from a different angle. ' +
    'Ask ONE AskUserQuestion about the goal, with the readings you are choosing between as options ' +
    '(measured: three identical turns, /model and /effort escalated between them, before the run asked).'
    : '';
  const streak = correctionStreak(payload.prompt);
  const extra = streak >= STREAK_TURNS
    ? ' FORMAT ASK: ' + streak + ' consecutive short turns, each after a long answer. If these are ' +
      'corrections of the SAME deliverable, the house rule (alfred-interaction) says the next act is ONE ' +
      'AskUserQuestion on the format - shape, length, language, what to keep - not another redraft ' +
      '(measured: nine corrections and nine redrafts of one report with no ask, 1.64M cache-read).'
    : '';
  // The correction nudge, LOG-ONLY by default (the user's 'count first' ruling): 38 of 38 and then
  // 35 of 35 measured corrections were never saved anywhere. ALFRED_CODE_CORRECTION_NUDGE:
  // `log` (the seed, and the value when absent) writes one row per correction turn and injects
  // nothing; `inject` also hands the save line back; `0` (or `off`) is off.
  const nudgeMode = String(envOf(process.env, 'CORRECTION_NUDGE') || 'log').trim().toLowerCase();
  const marker = nudgeMode === '0' || nudgeMode === 'off' ? null : correctionTurn(payload.prompt);
  const inject = !!marker && nudgeMode === 'inject';
  if (marker) {
    ledgerRow({ mode: 'probe', kind: 'correction', injected: inject,
      reason: `probe: a correction turn - ${inject ? 'save line injected' : 'logged, nothing injected'}`,
      detail: { marker, chars: String(payload.prompt).trim().length } });
  }
  const nudge = inject ? ` CORRECTION: this reads as a correction - ${SAVE_LINE}` : '';
  const modes = modesText(payload.prompt);
  // The reason of each guard ask the user said No to: Claude Code drops the ask's own context on a No (asked-calls.mts).
  const refused = (() => { try { const calls = require('./asked-calls.mts') as AskedCalls; return calls.refusalNote(calls.refusedCalls(payload)); } catch { return ''; } })();
  // The ON line is a systemMessage beside the context: the user sees it, the model reads the context lines (spec section 3).
  process.stdout.write(JSON.stringify({
    ...(modes.message ? { systemMessage: modes.message } : {}),
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: (modes.line ? `${modes.line}\n` : '') + BUDGET_TEXT + replyNote() + extra + repeat + nudge + refused + modes.context + rulesSummary() },
  }));
  // The session status file (session-status.mts): this prompt's autoRun and scoring, under history-session's own gates.
  // The stand-down runs as the write's gate, only once the compare says a write is due (R137).
  try { if (pre) (require('./session-status.mts') as typeof import('./session-status.mts')).onPrompt(payload, modes, () => !pre.standDown('history-session')); } catch { /* the status file never costs the prompt */ }
  process.exit(0);
}

// A COMPACTION rebuilds the context without the injection and emits no UserPromptSubmit, so the
// budget simply disappears for the rest of the session: measured absent for 74 of 195 messages in
// one session and 277 of 366 (75.7%) in another, where the close came in at 1.44x the hard cap -
// all four compactMetadata.preservedMessages records carry preserved:false for the budget's uuid.
// A co-installed plugin's banner WAS re-injected at every compaction, so this route is proven.
// Any hook whose whole value is an INJECTION needs this wiring; a hook that only BLOCKS does not.
// A seat's own compaction runs this inside the seat (its agent_id on the payload, loading audit 2026-10-21 G3): a
// seat's report has its own shape, so no budget goes there.
if (payload.hook_event_name === 'SessionStart' && !payload.agent_id) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: BUDGET_TEXT + modesText(null).context + rulesSummary() },
  }));
  process.exit(0);
}


process.exit(0);
