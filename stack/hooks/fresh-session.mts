// fresh-session.mts - the fresh-session ARITHMETIC guard-stop-contract.js and
// guard-fresh-session-start.js share: the trigger per window tier, which window this session runs
// in, and what a resume would recover. An ENGINE, copied beside the hooks and never wired (the
// docs.js / history.js pattern): both hooks require it from their own directory (import.meta.dirname), so the plugin cache and a
// copied install find it the same way, and model-windows.json is read from beside it.
// The two copies it replaces were identical, block for block, when they were moved here.
import fs from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
// Ships beside hook-prelude.mts on both routes (never among the three engines copied alone), so the
// import is unconditional, the same assumption every other cross-file require here already makes.
import * as prelude from './hook-prelude.mts';

const require = createRequire(import.meta.url);
const { envOf } = prelude;
// An ask the idle timeout closed is no answer (ruling S3); a prelude without the test reads none as timed out.
const askTimedOut = typeof prelude.askTimedOut === 'function' ? prelude.askTimedOut : () => false;

type Payload = { transcript_path?: string | undefined, cwd?: string | undefined, session_id?: string | undefined };
type Usage = { cache_read_input_tokens?: number | undefined, cache_creation_input_tokens?: number | undefined, input_tokens?: number | undefined, cache_creation?: { ephemeral_1h_input_tokens?: unknown, ephemeral_5m_input_tokens?: unknown } | null | undefined };
type Row = { type?: string | undefined, subtype?: string | undefined, timestamp?: string | undefined, isSidechain?: boolean | undefined, isMeta?: boolean | undefined, message?: { model?: string | undefined, content?: unknown, usage?: Usage | null | undefined } | undefined, compactMetadata?: { durationMs?: unknown, preTokens?: unknown, trigger?: unknown } | undefined, toolUseResult?: unknown };
type Block = { type?: unknown, content?: unknown, text?: unknown, tool_use_id?: string | undefined, id?: string | undefined, name?: string | undefined, input?: unknown };
type Point = { at?: string | undefined, session?: string | undefined, model?: string | undefined, tokens?: unknown, cleared?: boolean | undefined, started?: string | undefined, held?: boolean | undefined, settled?: boolean | undefined };
type Boundary = { at: number, durationMs: number, preTokens: number, trigger: unknown };
type SavedModel = { model?: unknown, at?: string | undefined };
type CompactWindow = { n: number, source: string, mtimeMs: number | null };
type IgnoredWindow = { configured: number, seen: number, source: string };
type TriggerWhy = { at: number | null, tierAt: number, tiered: boolean, by: string | null, n: number | null };
type Ttl = { ttl: '1h' | '5m', ttlFrom: string, version: string | null };
type Verdict = { pays: boolean, ttl: '1h' | '5m', ttlFrom: string, version: string | null, readRate: number, writeRate: number, floor: number | null, resumeRead: number, readShare: number | null, payback: number, breakEven: number | null, unmeasured: boolean };
type TierKey = 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M' | 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K' | 'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K';
type Env = Record<string, string | undefined>;

// The hook's parsed payload - the transcript path and cwd the reads below need. A hook calls
// use(payload) once, before its first call into this file.
let payload: Payload = {};
export function use(p: unknown) {
  payload = p && typeof p === 'object' ? (p as Payload) : {};
  _knownWindow = undefined;
  _ignored = undefined;
  _started = undefined;
  _modelId = undefined;
  _floor = undefined;
  _firstUsage = undefined;
  _ttl = undefined;
  _settleRan = false;
}

// The trigger is an ABSOLUTE token count per WINDOW TIER, one environment variable each (the user's ruling of 2026-10-16;
// the percentage knob before them was inert at its default on both real tiers, so the clamps decided and the setting lied
// about what it controlled). Say when you want to be asked:
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_1M   - the trigger on a 1M window, 1,000,000 and up (seeded 400,000)
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_300K - the trigger on a 300K window, 300,000 up to 1M (seeded 280,000)
//   ALFRED_CODE_CONTEXT_WINDOW_FOR_200K - the trigger on a 200K window, 200,000 up to 300K (seeded 180,000)
//   ALFRED_CODE_CONTEXT_WINDOW_DEFAULT  - the trigger when the window is unknown or under 200K, or its tier's own value
//                                         is unset or garbage (seeded 180,000; unset or garbage reads as 180,000)
// The WINDOW is the session model's own capacity and nothing else (the user's ruling of 2026-10-21): a window takes the
// largest tier it reaches (tierKeyOf), and a trigger below its own tier's number is clamped inside it (ctxThreshold).
// The default is a TRIGGER, never a window: until 2026-10-21 it was the window an unlisted model was assumed to run in, so a
// session the hook could not place sat on the 300K tier's 280,000 whatever its real size. `0` on a tier turns that tier's
// offer off, `0` on the default the offer of a session with no tier. NOTE the 1M seed sits ABOVE the harness's own auto-compaction (measured preTokens 387,619 / 391,290 / 393,516 /
// 393,969 / 395,112 / 396,651 / 396,954 / 397,171 across three projects), so on that tier the Stop offer is usually
// unreachable by design and the SessionStart `compact` route is what reaches the user - lower the variable to be asked
// before the harness decides. Read through envOf - the key is passed with the ALFRED_CODE_ prefix, read by its suffix.
export function freshAt(key: unknown, dflt: number): number {
  const n = parseInt(String(envOf(process.env, String(key).replace(/^ALFRED_CODE_/, ''))), 10);
  return Number.isNaN(n) || n < 0 ? dflt : n;   // unset or garbage takes the fallback; 0 is a real answer (off)
}
// The default's seed, and what it reads as when unset or garbage: it fires before compaction in every window of 200K or
// more, so a session the hook cannot place is never judged against a number past where the harness compacts.
const DEFAULT_SEED = 180000;
export const DEFAULT_AT = freshAt('ALFRED_CODE_CONTEXT_WINDOW_DEFAULT', DEFAULT_SEED);
// The tier a window belongs to - the one rule the hooks and the auto-compact seeding (compactWindowSeeds below, which
// mode-settings.mts writeModes calls) both read: 1M and up, 300K and up, 200K and up; under 200K, or unknown, no tier (null).
export function tierKeyOf(window: unknown): TierKey | null {
  const w = Number(window) || 0;
  return w >= 1000000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M' : w >= 300000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K'
    : w >= 200000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K' : null;
}
// { <model id>: <tokens> }: each tier's trigger from `env` (unset or garbage: its DEFAULT, else DEFAULT_SEED; `0` skips it), held
// at 90% of the window and inside 100k-1M; under 200K no row. ALFRED_CODE_AUTO_COMPACT is the caller's test.
export function compactWindowSeeds(models: unknown, env: Env | null = {}): Record<string, number> {
  const num = (key: string) => { const n = parseInt((env && Object.hasOwn(env, key) ? env[key] : NaN) as string, 10); return Number.isNaN(n) || n < 0 ? null : n; };
  const dflt = num('ALFRED_CODE_CONTEXT_WINDOW_DEFAULT') ?? DEFAULT_SEED;
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(models && typeof models === 'object' && !Array.isArray(models) ? models : {})) {
    const at = tierKeyOf(n) && /^[a-z0-9][a-z0-9-]{0,99}$/.test(id) ? num(tierKeyOf(n) as string) ?? dflt : 0;
    if (at > 0) out[id] = Math.max(100000, Math.min(1000000, at >= Number(n) ? Math.floor(Number(n) * 0.9) : at));
  }
  return out;
}
export const FRESH_AT_1M = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', DEFAULT_AT);
export const FRESH_AT_300K = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_300K', DEFAULT_AT);
export const FRESH_AT_200K = freshAt('ALFRED_CODE_CONTEXT_WINDOW_FOR_200K', DEFAULT_AT);
const FRESH_AT = { ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: FRESH_AT_1M, ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: FRESH_AT_300K, ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: FRESH_AT_200K };
// COMPACT INSTEAD (the user's rulings, 2026-10-14 and 2026-10-16): ALFRED_CODE_AUTO_COMPACT=1 makes the project compact where
// it would have been offered a fresh session - the installer seeds each model's autoCompactWindow at its tier's trigger
// above (compactWindowSeeds), and every offer, ask, note and hold reads the gate as OFF: the switch, never a
// tier set to 0, is what turns the fresh-session hook off. `0` (the seed) keeps the offers; anything but `1` reads as `0`.
export const COMPACT_INSTEAD = String(envOf(process.env, 'AUTO_COMPACT') || '').trim() === '1';
// `0` on all three tiers AND the DEFAULT (the trigger of a session with no tier) is the other whole off switch. The
// retired ALFRED_CODE_FRESH_SESSION_PCT / _DEFAULT are not read.
export const FRESH_OFF = (FRESH_AT_1M === 0 && FRESH_AT_300K === 0 && FRESH_AT_200K === 0 && DEFAULT_AT === 0) || COMPACT_INSTEAD;

// --- which context WINDOW is this session running in? -------------------------------------
// ONE rule: the session model's FULL id is looked up in `model-windows.json`, shipped beside this hook
// and replaced on every update, so a new model arrives with the release that lists it. That row is the model's
// capacity; a model the table does not list has NO known window (the user's ruling of 2026-10-21) and takes
// ALFRED_CODE_CONTEXT_WINDOW_DEFAULT as its trigger - no window is assumed for it. Two MEASURED facts can only lower a
// known window (audit 2026-10-10 C08): the install's own auto-compact window when a setting names it, and the lowest
// compaction point this project recorded for the model (autoCompactWindow / observedCompaction below). Nothing else
// decides - not a `[1m]`/`[200k]` id suffix, not the carry. Those inferences each fixed one case
// and broke another (Sonnet 5 runs 1M on a bare id, so the suffix read offered a resume at ~252k),
// and a window that moves with the session's own history cannot be predicted by the person who set
// it. The table holds the API maximum from the Claude models docs; a session that runs smaller than
// its row is the table's error, corrected in the table.
// The id comes from two places, and the NEWER one wins:
// - the model SessionStart and PostModelSwitch hand guard-fresh-session-start.js, saved per session in
//   `<data root>/state/sessions/models.json` (recordSessionModel). Verified in the hooks reference
//   (code.claude.com/docs/en/hooks, read 2026-10-21): SessionStart is the only event whose input carries `model` - it
//   may be left out, after /clear for one - and PostModelSwitch carries `to_model`; no event carries a window size.
//   It is the only id there is before the session's first reply.
// - the main transcript's last `message.model` - subagents write their own files, so a Haiku helper cannot answer for
//   the session - or the harness's `model` attachment row (`identity.modelId`, re-written after every compaction).
//   Right after a compaction the harness re-attaches 0.4-0.6MB (invoked skill bodies, the instructions, the agent
//   listing) before the next assistant row, so a 512KB tail held no model and the window fell to the DEFAULT tier
//   (audit 2026-10-10 C08: 180,000 for a 1M session in 6 ledgers). The read widens once to 8MB.
// The settings `model` key is never read: it holds what was typed, an alias like `sonnet` that names no capacity - the
// user's report of 2026-10-21, where `sonnet` matched no row and a 1M session was judged on a 300k default window.
// Measured: the PreToolUse payload carries no model and no window, and no env var names either.
// Memoized per payload (audit 2026-10-20, the hooks track's minor list: a UserPromptExpansion read up to 8MB five or six
// times for one answer); `use()` clears it.
let _modelId: string | null | undefined;
export function sessionModelId(): string | null {
  if (_modelId === undefined) _modelId = readModelId();
  return _modelId;
}
function readModelId(): string | null {
  const saved = savedModel();
  const seen = transcriptModel();
  if (saved && seen && seen.at > saved.at) return seen.model;   // a reply after the record names the model it ran on
  return saved ? saved.model : seen ? seen.model : null;
}
// The transcript's last model row: { model, at } - `at` is the row's timestamp, NaN when it has none.
function transcriptModel(): { model: string, at: number } | null {
  try {
    const p = payload.transcript_path;
    if (!p) return null;
    const size = fs.statSync(p).size;
    for (const span of [512 * 1024, 8 * 1024 * 1024]) {
      const start = Math.max(0, size - span);
      const fd = fs.openSync(p, 'r');
      const buf = Buffer.alloc(size - start);
      try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
      const lines = buf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!(lines[i] as string).includes('"model"') && !(lines[i] as string).includes('"modelId"')) continue;
        try {
          const o = JSON.parse(lines[i] as string);
          const m = o.type === 'assistant' ? o.message && o.message.model
            : o.type === 'attachment' && o.attachment && o.attachment.type === 'model' ? o.attachment.identity && o.attachment.identity.modelId : null;
          if (m && m !== '<synthetic>') return { model: String(m), at: Date.parse(o.timestamp || '') };
        } catch { /* partial first line of the tail - skip */ }
      }
      if (start === 0) break;
    }
  } catch { /* unreadable transcript */ }
  return null;
}
// The model this session's SessionStart / PostModelSwitch saved: { model, at } (at in ms), or null.
const SAVED_MODELS = 40;
function savedModelsFile(): string {
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  return (require('./layout.mts') as typeof import('./layout.mts')).statePath(root, 'sessions', 'models.json');
}
function readSavedModels(): Record<string, SavedModel> {
  try {
    const rows = JSON.parse(fs.readFileSync(savedModelsFile(), 'utf8'));
    return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {};
  } catch { return {}; }
}
function savedModel(): { model: string, at: number } | null {
  const sid = String(payload.session_id || '');
  const row = sid ? readSavedModels()[sid] : null;
  const at = row && Date.parse(row.at || '');
  return row && typeof row.model === 'string' && row.model && Number.isFinite(at) ? { model: row.model, at: at as number } : null;
}
// Saves the model a SessionStart (`model`) or PostModelSwitch (`to_model`) names for this session, keeping the newest
// SAVED_MODELS sessions. No session id or no model saves nothing - the transcript answers then.
export function recordSessionModel(model: unknown): boolean {
  try {
    const sid = String(payload.session_id || '');
    const id = String(model || '').trim();
    if (!sid || !id) return false;
    const rows = readSavedModels();
    rows[sid] = { model: id, at: new Date().toISOString() };
    const kept = Object.entries(rows).filter(([, r]) => r && Number.isFinite(Date.parse(r.at || '')))
      .sort(([, a], [, b]) => Date.parse(a.at as string) - Date.parse(b.at as string)).slice(-SAVED_MODELS);
    const file = savedModelsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept), null, 1) + '\n');
    fs.renameSync(tmp, file);
    _modelId = undefined;
    _knownWindow = undefined;
    return true;
  } catch { return false; }
}
// A key matches the id itself, a dated snapshot (`claude-haiku-4-5-20251001`, Vertex's `@20251101`), a
// Bedrock version (`-v1:0`), Claude Code's `[1m]` suffix and a provider-prefixed id
// (`us.anthropic.claude-opus-5-v1:0`); the longest matching key wins. Nothing else may follow the key: a
// bare `-` let `claude-opus-5-5` read as a snapshot of `claude-opus-5` and take its window silently (2.1.5 M6).
// The one key rule for both tables keyed by model: the windows here, the cache read rates below.
export function modelKey(id: unknown, keys: Iterable<string>): string | null {
  const s = String(id || '').toLowerCase();
  if (!s) return null;
  let best: string | null = null;
  for (const key of keys) {
    const k = String(key).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`(^|[./])${k}(?=$|-\\d{8}(?!\\d)|-v\\d|@|:|\\[)`).test(s)) continue;
    if (!best || key.length > best.length) best = key;
  }
  return best;
}
export function tableWindow(): number | null {
  const id = sessionModelId();
  if (!id) return null;
  let models: Record<string, unknown> = {};
  try { models = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'model-windows.json'), 'utf8')).models || {}; } catch { return null; }
  const key = modelKey(id, Object.keys(models).filter((k) => Number(models[k]) >= 100000));
  return key ? Number(models[key]) : null;
}
// The install's own AUTO-COMPACT window, when it is set (code.claude.com/docs/en/model-config, 'Set the auto-compact
// window': 'how full the context window can get before Claude Code compacts'; settings-reference `autoCompactWindow` /
// `modelSettings`). Read in the documented order: the environment variable (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, the docs'
// one spelling; `CLAUDE_CODE_AUTOCOMPACT_WINDOW` too, which they do not name), then each
// settings file from the highest scope down - a `modelSettings` entry for this session's model before that file's
// top-level key. The top-level key counts in EVERY file, the user's included: the settings reference gives it 'Scope:
// Any file' and no model limit (re-read 2026-10-14, audit HK03) - the Opus 5 / Fable 5.1 limit on the user file is
// `effortLevel`'s, and skipping it here left a user window under the trigger (390k) unread until a compaction was recorded.
// 'auto', garbage or a value above 1M is no window; an env value under 100K reads as the 100K minimum Claude Code applies (model-config, 'Values and warnings'). This only ever LOWERS the window: the harness caps the
// auto-compact window at the model's own.
// The configured window and where it came from: `{ n, source, mtimeMs }` - the env name with no mtime, or the settings
// file with its mtime (the moment the value could first take effect, at the next launch of claude).
// The env value may carry a k or M suffix (Claude Code 2.1.304 and later: code.claude.com/docs/en/env-vars); a
// plain number is tokens. The settings value takes no suffix.
const suffixed = (v: unknown): unknown => { const m = /^(\d+)([kKmM])$/.exec(String(v || '').trim()); return m ? Number(m[1]) * (/[kK]/.test(m[2] as string) ? 1000 : 1000000) : v; };
export function configuredCompactWindow(): CompactWindow | null {
  const valid = (v: unknown) => { const n = typeof v === 'number' ? v : /^\d+$/.test(String(v || '').trim()) ? parseInt(v as string, 10) : NaN; return n >= 100000 && n <= 1000000 ? n : null; };
  for (const k of ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_CODE_AUTOCOMPACT_WINDOW']) {
    const raw = suffixed(process.env[k]);
    const n = valid(raw) || (/^\d+$/.test(String(raw || '').trim()) && Number(raw) >= 1 && Number(raw) < 100000 ? 100000 : null);
    if (n) return { n, source: k, mtimeMs: null };
  }
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
    const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir() || '', '.claude');
    const id = String(sessionModelId() || '').toLowerCase();
    const files = [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(account, 'settings.json')];
    for (const file of files) {
      let s: { modelSettings?: unknown, autoCompactWindow?: unknown } | null | undefined;
      try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      if (!s || typeof s !== 'object') continue;
      const per = s.modelSettings && typeof s.modelSettings === 'object' && id
        ? Object.entries(s.modelSettings as Record<string, unknown>).find(([k]) => k.toLowerCase() === id || id.endsWith(`/${k.toLowerCase()}`) || id.endsWith(`.${k.toLowerCase()}`)) : null;
      const entry = per ? per[1] : null;
      const n = valid(entry && typeof entry === 'object' && 'autoCompactWindow' in entry ? entry.autoCompactWindow : undefined) || valid(s.autoCompactWindow);
      if (n) { let mtimeMs: number | null = null; try { mtimeMs = fs.statSync(file).mtimeMs; } catch { /* read a moment ago */ } return { n, source: file, mtimeMs }; }
    }
  } catch { /* no root, no home */ }
  return null;
}
// A configured window the harness did NOT honour (audit 2026-10-20 C10, 5e550082 / 5e550104 / 5e550103): a 350k
// `modelSettings.<model>.autoCompactWindow` in the project's settings.local.json, and three sessions compacted at
// 466.8k-469.7k while the asks quoted 350k. The settings reference does not say which scopes Claude Code reads the key
// from, so no cause is claimed - only the measurement: an automatic compaction this project recorded for the model, more
// than 5% above the configured window, by a session that LAUNCHED after the value was written (the key is read when claude
// launches: a session already running when it was written proves nothing, and nor does one a /clear started, which runs in
// the launch before it - usage audit 2026-11-19, 5e550105: cleared 21 s after the save, it compacted at 967.6k of a 400k
// window; an env window counts this session's own points). Then the key is no window: the asks stop quoting it, and the
// start hook says once that it was not honoured.
const IGNORED_SLACK = 1.05;
// the /clear command row a session a /clear started opens on
const CLEAR_START_RE = /<command-name>\/clear<\/command-name>/;
let _ignored: IgnoredWindow | null | undefined;
export function compactWindowIgnored(): IgnoredWindow | null {
  if (_ignored !== undefined) return _ignored;
  _ignored = null;
  try {
    const c = configuredCompactWindow();
    const id = String(sessionModelId() || '').toLowerCase();
    if (!c || !id) return _ignored;
    const sid = String(payload.session_id || '');
    // A point written before 928a174a carries no `cleared`, so it cannot tell a launch from a /clear: it is no evidence,
    // and a saved window is never marked not honoured by one (the usage audit's C1a residual, closed 2026-11-19).
    const launched = (r: Point) => c.mtimeMs == null || r.cleared === false;
    const mine = (r: Point) => sid && r.session === sid && (c.mtimeMs == null || (sessionStartedAt() || 0) >= c.mtimeMs) && launched(r);
    const after = (r: Point) => c.mtimeMs != null && Date.parse(r.started || '') >= c.mtimeMs && launched(r);
    const over = truePoints().filter((r) => r.model === id && Number(r.tokens) > c.n * IGNORED_SLACK && (mine(r) || after(r)));
    if (over.length) _ignored = { configured: c.n, seen: Math.max(...over.map((r) => Number(r.tokens))), source: c.source };
  } catch { /* unreadable - the key stands */ }
  return _ignored;
}
export function autoCompactWindow(): number | null {
  const c = configuredCompactWindow();
  return c && !compactWindowIgnored() ? c.n : null;
}
// The transcript's first 64KB, or '' with none.
function transcriptHead(): string {
  try {
    const fd = fs.openSync(String(payload.transcript_path || ''), 'r');
    const buf = Buffer.alloc(64 * 1024);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8', 0, n);
  } catch { return ''; }
}
// When this session started: the transcript's first timestamped row (its first 64KB).
let _started: number | null | undefined;
function sessionStartedAt(): number | null {
  if (_started !== undefined) return _started;
  _started = null;
  const m = transcriptHead().match(/"timestamp"\s*:\s*"([^"]+)"/);
  const t = m ? Date.parse(m[1] as string) : NaN;
  if (Number.isFinite(t)) _started = t;
  return _started;
}
// Whether a /clear started this session - it then runs in the launch before it, with that launch's auto-compact window.
function sessionClearStarted(): boolean {
  return CLEAR_START_RE.test(transcriptHead());
}
// The compaction points this PROJECT has measured: each automatic compaction leaves its context in
// `<data root>/state/sessions/compact-points.json` (guard-fresh-session-start.js writes it at PreCompact and at the compact
// start; the pre-2.8.0 `<docs>/flow/` one is read until the first write moves its rows), and
// the lowest one for this session's model in the last 30 days is a fact about where the harness compacts here - which
// the model's row cannot know (audit 2026-10-10 C08: 29 compactions of one project at 300-400k against a 400k trigger,
// so the Stop offer could not fire before the harness compacted).
const COMPACT_POINTS_DAYS = 30;
const COMPACT_FRESH_MS = 5 * 60 * 1000;   // a compact start reads the boundary of ITS compaction: an older last boundary is an earlier one (12c)
export function compactPointsFile(write: boolean = false): string {
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  let layout = null;
  try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
  if (layout) return write ? layout.statePath(root, 'sessions', 'compact-points.json') : layout.findState(root, 'sessions', 'compact-points.json');
  return path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs', 'flow', 'compact-points.json'); // pre-2.8.0, no layout.mts here
}
function readCompactPoints(): Point[] {
  try {
    const rows = JSON.parse(fs.readFileSync(compactPointsFile(), 'utf8'));
    return Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object' && Number(r.tokens) >= 50000 && typeof r.model === 'string') : [];
  } catch { return []; }
}
export function recordCompactPoint(tokens: unknown, model: unknown, { held }: { held?: boolean } = {}): boolean {
  try {
    const n = Math.round(Number(tokens));
    if (!(n >= 50000) || !model) return false;
    const cut = Date.now() - COMPACT_POINTS_DAYS * 86400000;
    const rows = readCompactPoints().filter((r) => Date.parse(r.at as string) >= cut);
    const started = sessionStartedAt();
    rows.push({ at: new Date().toISOString(), session: String(payload.session_id || ''), model: String(model).toLowerCase(), tokens: n,
      ...(started ? { started: new Date(started).toISOString() } : {}), ...(held ? { held: true } : {}), cleared: sessionClearStarted() });
    const file = compactPointsFile(true);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows.slice(-40), null, 1) + '\n');
    fs.renameSync(tmp, file);
    _ignored = undefined;
    _knownWindow = undefined;
    return true;
  } catch { return false; }
}
// The points that count. A HELD one - a compaction after a 50-minute gap, so perhaps Claude Code's idle compaction
// (hook-prelude.mts idleByTiming) - counts only once the settle pass found no idle notice after its boundary.
function truePoints(): Point[] {
  if (!_settleRan) { _settleRan = true; settleCompactPoints(); }
  return readCompactPoints().filter((r) => !r.held);
}
// --- the settle pass (2026-10-30): each pending point confirmed against its own transcript ---------
// Once per process. A row with no session, or one that is no id (hook-prelude.mts SESSION_ID_RE), is out of reach: kept,
// counted, never read. Else, read the transcript beside this session's own: missing 10 min on - dropped (untied); not
// 30 s old - wait; its boundary's idle notice - dropped; no boundary while the session went on 10 min, or after an hour -
// dropped (untied); a boundary 30 s past with no notice - settled, a true point. Untied is DROPPED, not kept: a kept one
// can hold a wrong trigger for 30 days, a dropped true one costs until the next real compaction (the seeded tier till then).
const SETTLE_BUDGET = 64 * 1024 * 1024;
const READ_CAP = 32 * 1024 * 1024;
const READ_SLACK = 1200000;
let _settleRan = false;
const pointKey = (r: Point) => `${r.at}|${r.session}|${r.tokens}`;
const DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
export function settleCompactPoints({ now = Date.now(), budgetBytes = SETTLE_BUDGET, capBytes = READ_CAP }: { now?: number, budgetBytes?: number, capBytes?: number } = {}): { dropped: number, settled: number } {
  const res = { dropped: 0, settled: 0 };
  try {
    const own = String(payload.transcript_path || '');
    const sid = String(payload.session_id || '');
    const byFile: Map<string, Point[]> = new Map();
    for (const r of readCompactPoints()) {
      const at = Date.parse(r.at as string);
      // a Windows device name is no transcript to open (R132): kept, never read
      if (r.settled || !r.session || !prelude.SESSION_ID_RE.test(String(r.session)) || DEVICE_NAME_RE.test(String(r.session)) || !Number.isFinite(at) || !own) continue;
      if (now < at + 30000) continue;
      const file = r.session === sid ? own : path.join(path.dirname(own), `${r.session}.jsonl`);
      if (!byFile.has(file)) byFile.set(file, []);
      (byFile.get(file) as Point[]).push(r);
    }
    const decide: Map<string, string> = new Map();
    let spent = 0;
    for (const [file, rows] of byFile) {
      if (spent >= budgetBytes) break;
      let st: import('fs').Stats | null = null;
      try { st = fs.statSync(file); } catch { /* missing */ }
      if (!st) { for (const r of rows) if (now >= Date.parse(r.at as string) + 600000) decide.set(pointKey(r), 'drop'); continue; }
      // a transcript that is no plain file (a directory) waits, decided by nothing: on Windows a directory's size reads 0,
      // so no read fails there and an empty window would drop its rows an hour on (the gate's VM leg, 2026-11-04)
      if (!st.isFile()) continue;
      // one file that cannot be read (a directory, a lock) is skipped alone; the rest of the pass still decides (R131)
      try {
      // one window per run of rows under 15 min apart, so the hours between two compactions are never read
      const sorted = rows.slice().sort((a, b) => Date.parse(a.at as string) - Date.parse(b.at as string));
      const runs: Point[][] = [];
      for (const r of sorted) {
        const last = runs[runs.length - 1];
        if (last && Date.parse(r.at as string) - Date.parse((last[last.length - 1] as Point).at as string) <= 900000) last.push(r); else runs.push([r]);
      }
      for (const run of runs) {
        if (spent >= budgetBytes) break;
        // past the first window a read takes only what the budget has left (R130); a window that budget cut short decides
        // nothing - the next pass reads it whole - so a point is never dropped for the budget's sake
        const room = spent ? Math.min(capBytes, budgetBytes - spent) : capBytes;
        const w = readWindow(file, Date.parse((run[0] as Point).at as string) - 120000, Date.parse((run[run.length - 1] as Point).at as string) + 750000, { capBytes: room });
        spent += w.bytes;
        if (w.capped && room < capBytes) break;
        // a row is decided only on what the read reached: a cut read decides nothing it stopped short of, and an hour on drops it
        const reached = (t: number) => w.reachedTo >= t + READ_SLACK;
        for (const r of run) {
          const at = Date.parse(r.at as string);
          const b = w.boundaries.find((x) => x.trigger === 'auto' && x.at - (Number(x.durationMs) || 0) - 120000 <= at && at <= x.at + 120000);
          if (!reached(b ? b.at + 30000 : at + 750000)) { if (now >= at + 3600000) decide.set(pointKey(r), 'drop'); continue; }
          if (!b) { if (st.mtimeMs >= at + 600000 || now >= at + 3600000) decide.set(pointKey(r), 'drop'); continue; }
          if (w.notices.some((n) => n >= b.at - 1000 && n <= b.at + 30000)) decide.set(pointKey(r), 'drop');
          else if (now >= b.at + 30000) decide.set(pointKey(r), 'settle');
        }
      }
      } catch { /* this file's rows wait; the next pass tries again */ }
    }
    if (!decide.size) return res;
    // applied to a fresh read, by key: a point another hook recorded since this pass began survives it
    const rows: Point[] = [];
    for (const r of readCompactPoints()) {
      const d = decide.get(pointKey(r));
      if (d === 'drop') { res.dropped++; continue; }
      if (d === 'settle' && !r.settled) {
        const { held, ...rest } = r;
        rows.push({ ...rest, settled: true });
        res.settled++;
        continue;
      }
      rows.push(r);
    }
    if (!res.dropped && !res.settled) return res;
    const out = compactPointsFile(true);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows, null, 1) + '\n');
    fs.renameSync(tmp, out);
    _ignored = undefined;
    _knownWindow = undefined;
  } catch { /* the points stand as they are; the next pass tries again */ }
  return res;
}
// A point's WINDOW of its transcript, never the whole file (real ones run to hundreds of MB): a binary search over 64KB
// blocks by the newest timestamp in each, for the first block 20 min before `fromMs` - the slack over the worst lag a row
// was measured to sit behind the newest before it (14.5 min over the twelve largest transcripts, 2026-10-30) - then one
// forward read until the newest timestamp passes `toMs` + the slack, or `capBytes`. Only boundary and notice lines parse.
// `reachedTo`: the newest timestamp the forward read saw, Infinity once it read to the file's end.
function readWindow(file: string, fromMs: number, toMs: number, { slackMs = READ_SLACK, capBytes = READ_CAP }: { slackMs?: number, capBytes?: number } = {}): { boundaries: Boundary[], notices: number[], bytes: number, reachedTo: number, capped: boolean } {
  const out: { boundaries: Boundary[], notices: number[], bytes: number, reachedTo: number, capped: boolean } = { boundaries: [], notices: [], bytes: 0, reachedTo: NaN, capped: false };
  const TS_RE = /"timestamp"\s*:\s*"([^"]+)"/g;
  const newest = (text: string) => {
    let best = NaN;
    for (const m of text.matchAll(TS_RE)) { const t = Date.parse(m[1] as string); if (Number.isFinite(t) && !(t <= best)) best = t; }
    return best;
  };
  const take = (line: string) => {
    if (!line.includes('"compact_boundary"') && !line.includes('Compacted ')) return;   // either notice spelling (hook-prelude.mts)
    let o;
    try { o = JSON.parse(line); } catch { return; }   // a garbage line, or one still being written
    const at = Date.parse((o && o.timestamp) || '');
    if (!Number.isFinite(at)) return;
    if (o.type === 'system' && o.subtype === 'compact_boundary') {
      const m = o.compactMetadata || {};
      out.boundaries.push({ at, durationMs: Number(m.durationMs), preTokens: Number(m.preTokens), trigger: m.trigger });
    } else if (prelude.isIdleNotice(o)) out.notices.push(at);
  };
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const BLOCK = 64 * 1024;
    const probe = Buffer.alloc(BLOCK);
    // the newest timestamp from block `i` on, reading up to 16 blocks past a stretch with none (one huge row)
    const stamp = (k: number) => {
      const n = fs.readSync(fd, probe, 0, BLOCK, k * BLOCK);
      out.bytes += n;
      return newest(probe.toString('utf8', 0, n));
    };
    // ... and with none ahead (a row of over 1 MB whose timestamp ends it), the nearest one behind stands for the block
    const blockAt = (i: number) => {
      for (let k = i; k < i + 16 && k * BLOCK < size; k++) { const t = stamp(k); if (Number.isFinite(t)) return t; }
      for (let k = i - 1; k >= 0 && k > i - 16; k--) { const t = stamp(k); if (Number.isFinite(t)) return t; }
      return NaN;
    };
    let lo = 0;
    let hi = Math.ceil(size / BLOCK);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const t = blockAt(mid);
      if (!Number.isFinite(t) || t >= fromMs - slackMs) hi = mid; else lo = mid + 1;
    }
    let pos = Math.max(0, lo - 1) * BLOCK;
    const first = pos;
    const chunk = Buffer.alloc(1024 * 1024);
    let rest = '';
    let seen = NaN;
    let read = 0;
    while (pos < size && read < capBytes && !(seen >= toMs + slackMs)) {
      // never past the cap: a caller's budget is a number of bytes, not of chunks (R130)
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, capBytes - read), pos);
      if (n <= 0) break;
      pos += n;
      read += n;
      out.bytes += n;
      const lines = (rest + chunk.toString('utf8', 0, n)).split('\n');
      rest = lines.pop() as string;
      if (first > 0 && read === n) lines.shift();   // the block's cut first line
      for (const line of lines) {
        const t = newest(line);
        if (Number.isFinite(t) && !(t <= seen)) seen = t;
        take(line);
      }
    }
    if (rest) take(rest);   // the file's last line, with no newline after it yet
    out.reachedTo = pos >= size ? Infinity : seen;
    out.capped = pos < size && read >= capBytes && !(seen >= toMs + slackMs);
  } finally { fs.closeSync(fd); }
  return out;
}
// --- the idle compaction (2026-10-30) ------------------------------------------------------------
// What a compaction's transcript says about it, from a 4MB tail: the last main-thread reply before it, whether anything
// that could start a model call came since (a typed prompt, a prompt command, a task notification, a tool result - a
// local command or a `!` line cannot), its start and context, and at the boundary the idle notice when already written.
const COMMAND_ROW_RE = /^\s*<command-(?:name|message)>/;
const LOCAL_OUTPUT_RE = /^\s*<local-command-std(?:out|err)>/;
function rowText(o: Row | null | undefined): string {
  const c = o && o.message && o.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
}
// True when a boundary row's timestamp is within COMPACT_FRESH_MS of now: the boundary of THIS compaction. An older one, or one
// with no usable time, is an earlier compaction's (12c). The one test the facts reader and the compact start share.
export function boundaryFresh(timestamp: unknown, now: number = Date.now()): boolean {
  return now - Date.parse(String(timestamp || '')) <= COMPACT_FRESH_MS;
}
function compactionFacts({ atBoundary = false }: { atBoundary?: boolean } = {}): { lastReplyAt: number, promptSince: boolean, start: number, preTokens: number, boundaryAt: number, notice: boolean } | null {
  const p = String(payload.transcript_path || '');
  if (!p) return null;
  const size = fs.statSync(p).size;
  const from = Math.max(0, size - 4 * 1024 * 1024);
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(size - from);
  try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
  const rows: Row[] = [];
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line) continue;
    try { const o = JSON.parse(line); if (o && typeof o === 'object') rows.push(o); } catch { /* the tail's cut first line */ }
  }
  let b = -1;
  if (atBoundary) {
    for (let i = rows.length - 1; i >= 0 && b < 0; i--) if ((rows[i] as Row).type === 'system' && (rows[i] as Row).subtype === 'compact_boundary') b = i;
    if (b < 0) return null;
  }
  const before = b < 0 ? rows : rows.slice(0, b);
  let reply = -1;
  for (let i = before.length - 1; i >= 0 && reply < 0; i--) {
    const o = before[i] as Row;
    if (o.type === 'assistant' && !o.isSidechain && o.message && o.message.model !== '<synthetic>') reply = i;
  }
  // a command row is a prompt command unless a local command's output row follows it
  let promptSince = false;
  let command = false;
  for (const o of before.slice(reply + 1)) {
    if (o.type !== 'user') continue;
    if (prelude.localOnlyRow(o)) { if (LOCAL_OUTPUT_RE.test(rowText(o))) command = false; continue; }
    if (COMMAND_ROW_RE.test(rowText(o))) { command = true; continue; }
    promptSince = true;
    break;
  }
  if (command) promptSince = true;
  const lastReplyAt = reply < 0 ? NaN : Date.parse((before[reply] as Row).timestamp || '');
  if (!atBoundary) return { lastReplyAt, promptSince, start: Date.now(), preTokens: NaN, boundaryAt: NaN, notice: false };
  const meta = (rows[b] as Row).compactMetadata || {};
  const boundaryAt = Date.parse((rows[b] as Row).timestamp || '');
  if (!boundaryFresh((rows[b] as Row).timestamp)) return null;   // 12c: an earlier compaction's boundary, or no time on it
  const duration = Number(meta.durationMs);
  let notice = false;
  for (const o of rows.slice(b + 1)) {
    if (o.type === 'system' && o.subtype === 'compact_boundary') break;
    if (prelude.isIdleNotice(o) && Math.abs(Date.parse(o.timestamp || '') - boundaryAt) <= 30000) notice = true;
  }
  return { lastReplyAt, promptSince, start: boundaryAt - (Number.isFinite(duration) ? duration : 0), preTokens: Number(meta.preTokens), boundaryAt, notice };
}
// The verdict on this session's compaction: `idle` - the notice, else the timing (hook-prelude.mts idleByTiming); `held`
// - `idle`, or a gap of 50 minutes or more whatever came since and whatever the tokens (PreCompact's count is the last
// reply's input side, 1-5k under the boundary's preTokens, so a floor test there lets an idle one through). A reader that
// fails answers neither, and the point is recorded as before.
export function idleCompaction({ atBoundary = false, preTokens }: { atBoundary?: boolean, preTokens?: unknown } = {}): { idle: boolean, held: boolean } {
  try {
    const f = compactionFacts({ atBoundary });
    if (!f) return { idle: false, held: false };
    const gapMs = f.start - f.lastReplyAt;
    const idle = f.notice || prelude.idleByTiming({ gapMs, promptSince: f.promptSince, preTokens: atBoundary ? f.preTokens : Number(preTokens),
      floor: prelude.idleFloor(process.env) });
    // A last reply with no time (or none) is an unknown gap - maybe idle: never CALLED idle, but held so the settle pass
    // decides it from the transcript (R133).
    return { idle: !!idle, held: !!idle || !Number.isFinite(gapMs) || gapMs >= prelude.IDLE_GAP_MS };
  } catch { return { idle: false, held: false }; }
}
function observedCompaction(): number | null {
  const id = String(sessionModelId() || '').toLowerCase();
  if (!id) return null;
  const cut = Date.now() - COMPACT_POINTS_DAYS * 86400000;
  const seen = truePoints().filter((r) => r.model === id && Date.parse(r.at as string) >= cut).map((r) => Number(r.tokens));
  return seen.length ? Math.min(...seen) : null;
}
let _knownWindow: number | null | undefined;
export function knownWindow(): number | null {
  if (_knownWindow === undefined) {
    const table = tableWindow();
    const acw = autoCompactWindow();
    _knownWindow = acw && (!table || acw < table) ? acw : table;
  }
  return _knownWindow;
}
// The trigger this session is judged against: the tier of the model's own capacity (tierKeyOf), else - no known
// capacity, one under 200K - ALFRED_CODE_CONTEXT_WINDOW_DEFAULT itself, so the offer always has a number behind it.
export function ctxThreshold(): number | null {
  return ctxThresholdWhy().at;
}
// The trigger and WHY it sits where it does (2026-11-10, the user's report: a banner said 329k on a 1M model and nothing
// said why it was not the 400k tier): { at, tierAt, tiered, by: 'window' | 'capacity' | 'compaction' | null, n }.
export function ctxThresholdWhy(): TriggerWhy {
  const window = knownWindow();
  const table = tableWindow();
  // The TIER is the model's own capacity, its table row - an auto-compact window only lowers the room the trigger must
  // fit in (the clamp below). Tiering by the lowered window put a 1M model under a 400k compaction window on another
  // tier's trigger (2026-10-14).
  const tier = tierKeyOf(table);
  const tierAt = tier ? FRESH_AT[tier] : DEFAULT_AT;
  let at = tierAt;
  let by: string | null = null;
  let n: number | null = null;
  // A trigger at or above the window it applies to can never be reached, and a gate that cannot
  // fire is the gate not existing. Honour the number that was set up to the point it goes
  // unreachable, then clamp it back inside the window.
  if (at > 0 && window && at >= window) {
    at = Math.floor(window * 0.9);
    by = table && window < table ? 'window' : 'capacity';
    n = window;
  }
  // ... and a trigger the harness's MEASURED compaction point sits under is the same unreachable gate: it is held at
  // 90% of the lowest automatic compaction this project recorded for this model. The seeded tier numbers are untouched.
  const seen = at > 0 ? observedCompaction() : null;
  if (seen && at >= seen * 0.9) {
    at = Math.floor(seen * 0.9);
    by = 'compaction';
    n = seen;
  }
  return { at: at > 0 ? at : null, tierAt, tiered: !!tier, by, n };   // at null = this trigger's offer is switched off
}
// What lowered the trigger, in words, or '' when nothing did: 'the 400k tier, lowered by this project's auto-compact
// window of 366k'. triggerText puts it after the number: '329k (the 400k tier, ...)'.
export function triggerReason(why: TriggerWhy | null | undefined): string {
  if (!why || !why.by || !why.at) return '';
  const k = (x: number) => `${Math.round(x / 1000)}k`;
  const base = why.tiered ? `the ${k(why.tierAt)} tier` : `the ${k(why.tierAt)} default`;
  return why.by === 'window' ? `${base}, lowered by this project's auto-compact window of ${k(why.n as number)}`
    : why.by === 'compaction' ? `${base}, lowered by the lowest compaction this project recorded, ~${k(why.n as number)}`
      : `${base}, lowered to fit the model's ${k(why.n as number)} context window`;
}
export function triggerText(why: TriggerWhy | null | undefined): string {
  if (!why || !why.at) return '';
  const reason = triggerReason(why);
  return `${Math.round(why.at / 1000)}k${reason ? ` (${reason})` : ''}`;
}
// --- what a fresh session restarts at: the session's own cold floor ---------------------------
// A large share of the carry can be the INSTALL's own standing inventory - system prompt, CLAUDE.md, the always-on
// rules - which a fresh session pays again on its first message (87k-134k across the nine audited projects). The
// verdict below prices that restart against the warm cache.
// The floor is the FIRST main-session reply's usage, read forward from the head in 512KB chunks up to 8MB: a head of
// attachment rows or a long paste once hid it in a single 512KB read (and the floor then read as unmeasured), and a
// sidechain or `<synthetic>` row stood in for it. Lines split on the newline byte, the bytes past a chunk's last one
// carried into the next, so a line - and a multibyte character on the cut - is decoded whole. Memoized per payload.
const FLOOR_CHUNK = 512 * 1024;
const FLOOR_READ_MAX = 8 * 1024 * 1024;
let _floor: number | null | undefined;
let _firstUsage: Usage | null | undefined;
function replyUsage(line: string): Usage | null {
  if (!line.includes('"assistant"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }   // a partial or shapeless row - keep looking
  if (!o || o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') return null;
  const u = o.message.usage && typeof o.message.usage === 'object' ? o.message.usage : null;
  // a reply that reports no tokens (an error row) is no floor - one read as 0 left the session unmeasured for good
  return u && (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0) > 0 ? u : null;
}
function setFloor(u: Usage) { _firstUsage = u; _floor = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0); }
function readFloor() {
  if (_floor !== undefined) return;
  _floor = null;
  _firstUsage = null;
  let fd: number | undefined;
  try {
    const p = payload.transcript_path;
    if (!p) return;
    fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(FLOOR_CHUNK);
    let carry = Buffer.alloc(0);
    let pos = 0;
    let eof = false;
    while (pos < FLOOR_READ_MAX) {
      const n = fs.readSync(fd, buf, 0, Math.min(FLOOR_CHUNK, FLOOR_READ_MAX - pos), pos);
      if (n <= 0) { eof = true; break; }
      pos += n;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      let start = 0;
      for (let nl = data.indexOf(0x0a); nl !== -1; nl = data.indexOf(0x0a, start)) {
        const u = replyUsage(data.toString('utf8', start, nl));
        start = nl + 1;
        if (u) { setFloor(u); return; }
      }
      carry = Buffer.from(data.subarray(start));
    }
    // a last line with no newline is whole only at the end of the file
    const u = eof && carry.length ? replyUsage(carry.toString('utf8')) : null;
    if (u) setFloor(u);
  } catch { /* unreadable - no floor */ } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
  }
}
export function coldFloor(): number | null { readFloor(); return _floor as number | null; }
// The first reply's usage object (its cached share is reported beside the verdict); null when the floor is unread.
function firstUsage(): Usage | null { readFloor(); return _firstUsage as Usage | null; }

// --- the cache-aware VERDICT: does a fresh session pay back with the prompt cache warm? ---------------------------------
// Prices in thousandths of the model's input price, held equal to meta/model-prices.json by fresh-verdict.test.mts: a
// cached re-read per model, a new cache write per TTL. Continuing re-reads this session's carry every message; a fresh
// session writes its floor new (a full write - sequential sessions rarely share a prefix) and re-reads what a resume
// reads (RESUME_READ, an upper bound). Over P messages fresh is cheaper exactly when G * (w - r) < P * (ctx - G) * r,
// G = F + R - every term an integer, so the boundary is exact. The cache is judged warm on every route: by the time a
// hook speaks the request it rides has already been paid (spec 2026-10-28, 'The finding that shapes the design').
export const RESUME_READ = 13000;
export const CACHE_READ_RATES: Readonly<Record<string, number>> = Object.freeze({ 'claude-opus-5-5': 50, 'claude-sonnet-5-5': 50, 'claude-fable-5-2': 25, 'claude-mythos-5-2': 25,
    'claude-fable-5-1': 25, 'claude-mythos-5-1': 25 });
const OTHER_READ_RATE = 100;   // an unknown model over-states the read: more offers, the old direction
export const WRITE_RATES = Object.freeze({ '1h': 2000, '5m': 1250 });
const PAYBACK_DEFAULT = 30;
export function readRateOf(id: unknown): number {
  const key = modelKey(id, Object.keys(CACHE_READ_RATES));
  return key ? (CACHE_READ_RATES[key] as number) : OTHER_READ_RATE;
}
// ALFRED_CODE_FRESH_SESSION_PAYBACK: a whole number from 0 to 1000; anything else is 30, and 0 lets no offer pay.
export function paybackOf(env: Env = process.env): number {
  const raw = envOf(env, 'FRESH_SESSION_PAYBACK');
  const s = raw === undefined || raw === null ? '' : String(raw).trim();
  return /^\d+$/.test(s) && Number(s) <= 1000 ? Number(s) : PAYBACK_DEFAULT;
}
// The session's cache TTL: the newest main-session reply that WROTE cache says which (`cache_creation`'s 1h or 5m
// split), read backward from a 64KB tail widened once to 1MB. It reads on past a `compact_boundary` - the TTL is the
// session's, not the context's - and skips a line that does not parse (the tail's cut first one included). No split
// found is the API default, 5m. `version` is the newest parsed row's Claude Code version. Memoized per payload.
let _ttl: Ttl | undefined;
export function cacheTtl(): Ttl {
  if (_ttl === undefined) _ttl = readTtl();
  return _ttl;
}
function readTtl(tail: number = 64 * 1024): Ttl {
  let version: string | null = null;
  try {
    const p = payload.transcript_path;
    if (p) {
      const size = fs.statSync(p).size;
      const start = Math.max(0, size - tail);
      const fd = fs.openSync(p, 'r');
      const buf = Buffer.alloc(size - start);
      try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
      const lines = buf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i]) continue;
        let o;
        try { o = JSON.parse(lines[i] as string); } catch { continue; }
        if (!o || typeof o !== 'object') continue;
        if (version === null && typeof o.version === 'string') version = o.version;
        if (o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') continue;
        const split = o.message.usage && o.message.usage.cache_creation;
        if (!split) continue;
        if (split.ephemeral_1h_input_tokens > 0) return { ttl: '1h', ttlFrom: 'split', version };
        if (split.ephemeral_5m_input_tokens > 0) return { ttl: '5m', ttlFrom: 'split', version };
      }
      if (start > 0 && tail < 1024 * 1024) return readTtl(1024 * 1024);
    }
  } catch { /* unreadable - the default */ }
  return { ttl: '5m', ttlFrom: 'fallback', version };
}
// ---- the idle wait (usage audit 2026-11-03 U16) ---------------------------------------------------------------------------
// How long a session sits idle before the prompt that ends the gap, or an ask answered after one, is offered a fresh
// session. It waited ALFRED_CODE_FRESH_SESSION_AFTER_HOURS, seeded 2 - past the cache life on every route: a subscription's
// main conversation caches for 1h, credits, an API key or a cloud provider for 5m, a subagent for 5m, and
// `promptCacheTtl` / `CLAUDE_CODE_PROMPT_CACHE_TTL` pick either (code.claude.com/docs/en/prompt-caching, 'Which TTL each
// request gets'). So the gap's first message had paid the cold re-write an hour or more before anyone was asked. The wait
// now FOLLOWS THE CACHE: the life the session's last main-conversation reply wrote, read by the host's own reader (the
// HOST ADAPTER below). A host that keeps no such record, or a reply that wrote none, takes the neutral fallback - the
// explicit setting, else one hour. An explicit hour count overrides on every host, and `0` turns the route off.
export const AFTER_HOURS_FOLLOW = 'cache';   // the catalog's default word (meta/environment.json): anything not an hour count follows
const CACHE_LIFE_MS = Object.freeze({ '1h': 3600000, '5m': 300000 });
const IDLE_WAIT_FALLBACK_MS = 3600000;
// The knob: a non-negative hour count (decimals work, `0` off) is the user's wait; anything else - unset, 'cache', garbage,
// a negative - is null, follow the cache.
export function afterHoursOf(env: Env = process.env): number | null {
  const n = parseFloat(String(envOf(env || {}, 'FRESH_SESSION_AFTER_HOURS')));
  return Number.isNaN(n) || n < 0 ? null : n;
}
// THE HOST ADAPTER. A reader per host takes the newest main-conversation reply's usage and answers the cache life that
// reply wrote, in ms, or null for none. Claude Code's transcript records it as `message.usage.cache_creation` -
// `ephemeral_1h_input_tokens` / `ephemeral_5m_input_tokens` - the 1h split first, as cacheTtl reads it. Cursor and Codex
// keep no such record, so they have no reader and every reply there takes the fallback.
function claudeCodeCacheLife(usage: unknown): number | null {
  const split = usage && typeof usage === 'object' ? (usage as Usage).cache_creation : null;
  if (!split || typeof split !== 'object') return null;
  if (Number(split.ephemeral_1h_input_tokens) > 0) return CACHE_LIFE_MS['1h'];
  if (Number(split.ephemeral_5m_input_tokens) > 0) return CACHE_LIFE_MS['5m'];
  return null;
}
const CACHE_LIFE_READERS: Readonly<Record<string, (usage: unknown) => number | null>> = Object.freeze({ 'claude-code': claudeCodeCacheLife });
// The host that sent the payload: Cursor by the payload alone (hook-prelude.mts cursorHost, never the environment), else
// Claude Code. A host this file cannot tell apart reads as Claude Code, whose reader finds no split in a record it did not write.
export function hostOf(p: Record<string, unknown> = payload): string {
  try { if (typeof prelude.cursorHost === 'function' && prelude.cursorHost(p)) return 'cursor'; } catch { /* read as Claude Code */ }
  return 'claude-code';
}
export function cacheLifeOf(usage: unknown, host: string = hostOf()): number | null {
  const reader = Object.prototype.hasOwnProperty.call(CACHE_LIFE_READERS, host) ? CACHE_LIFE_READERS[host] : null;
  if (!reader) return null;
  try { return reader(usage); } catch { return null; }
}
// The wait: { ms, from } - 'setting' (an explicit hour count; ms 0 is off), 'cache' (the life the reply wrote) or
// 'fallback' (no record: one hour).
export function idleWait(usage: unknown, env: Env = process.env, host: string = hostOf()): { ms: number, from: string } {
  const hours = afterHoursOf(env);
  if (hours !== null) return { ms: hours * 3600000, from: 'setting' };
  const life = cacheLifeOf(usage, host);
  return life ? { ms: life, from: 'cache' } : { ms: IDLE_WAIT_FALLBACK_MS, from: 'fallback' };
}
// A gap as the texts print it: whole minutes under an hour ('6 min'), else hours to one decimal ('2.1h').
export const gapText = (ms: number): string => (ms < 3600000 ? `${Math.max(1, Math.round(ms / 60000))} min` : `${(ms / 3600000).toFixed(1)}h`);

// The verdict at this carry. No reading (ctx 0), an unmeasured floor and P 0 each answer no: the arithmetic cannot be
// done, and no route offers at an unknown carry. `breakEven` is the messages fresh needs to pay back, rounded up; null
// when the carry is no more than G (or unread). `readShare` is reported, never priced.
export function freshVerdict(ctx: unknown): Verdict {
  const floor = coldFloor() as number;
  const unmeasured = !(floor > 0);
  const { ttl, ttlFrom, version } = cacheTtl();
  const readRate = readRateOf(sessionModelId());
  const writeRate = WRITE_RATES[ttl];
  const payback = paybackOf();
  const u = firstUsage();
  const readShare = unmeasured || !u ? null : Math.round(1000 * (u.cache_read_input_tokens || 0) / floor) / 1000;
  const carry = Number(ctx) > 0 ? Math.floor(Number(ctx)) : 0;
  const G = unmeasured ? null : floor + RESUME_READ;
  let breakEven: number | null = null;
  let pays = false;
  if (carry > 0 && G !== null && carry > G) {
    const cost = G * (writeRate - readRate);
    const saving = (carry - G) * readRate;
    breakEven = Math.floor(cost / saving);
    if (breakEven * saving < cost) breakEven += 1;   // integer ceiling, whatever the float quotient rounded to
    pays = payback > 0 && cost < payback * saving;
  }
  return { pays, ttl, ttlFrom, version, readRate, writeRate, floor: unmeasured ? null : floor, resumeRead: RESUME_READ, readShare, payback, breakEven, unmeasured };
}
// A rate in thousandths as the texts print it: 50 -> '0.05x', 2000 -> '2x'.
export const rateX = (thousandths: number): string => `${Number((thousandths / 1000).toFixed(3))}x`;
const kTokens = (n: number): string => `~${Math.round(n / 1000)}k`;
// What the hooks say (spec section 3): the two absolute numbers and the break-even, never a ratio of the carry.
export function payText(ctx: number, v: Verdict | null | undefined): string {
  if (!v || !v.pays) return '';
  return `This session carries ${kTokens(ctx)} tokens per message; with the cache warm (${v.ttl} TTL) a turn re-reads it at ${rateX(v.readRate)} the input price. `
    + `A fresh session restarts at ${kTokens(v.floor as number)}, written new at ${rateX(v.writeRate)}, and pays back in about ${v.breakEven} messages.`;
}
export function notPayText(ctx: number, v: Verdict | null | undefined): string {
  if (!v || v.pays || v.unmeasured || !(ctx > 0)) return '';
  if (v.payback === 0) return `This session carries ${kTokens(ctx)} tokens per message; fresh-session offers are off here (ALFRED_CODE_FRESH_SESSION_PAYBACK is 0).`;
  if (v.breakEven === null) {
    return `This session carries ${kTokens(ctx)} tokens per message, no more than a fresh session's ${kTokens(v.floor as number)} floor plus the ${kTokens(v.resumeRead)} it re-reads, `
      + 'so a fresh session saves nothing.';
  }
  return `This session carries ${kTokens(ctx)} tokens per message; with the cache warm (${v.ttl} TTL) a turn re-reads it at ${rateX(v.readRate)}. `
    + `A fresh session restarts at ${kTokens(v.floor as number)}, written new at ${rateX(v.writeRate)}, and would pay back only after about ${v.breakEven} messages, `
    + (v.breakEven > v.payback ? `past the ${v.payback}-message window.` : `no sooner than the ${v.payback}-message window ends.`);
}
// The verdict's probe row for the hook-blocks ledger (`mode: probe`, which the block rate skips): what each route decided,
// beside the retired 40% rule's answer (`share40`; an unread floor or carry answered yes), so a suppressed offer counts.
export function verdictRow(route: string, ctx: number, v: Verdict) {
  const floor = v.floor as number;
  return {
    mode: 'probe', kind: 'fresh-verdict', reason: `probe: fresh-session verdict on the ${route} route - ${v.pays ? 'pays' : 'does not pay'}`,
    detail: {
      route, ctx, floor, ttl: v.ttl, ttlFrom: v.ttlFrom, version: v.version, readRate: v.readRate, readShare: v.readShare,
      breakEven: v.breakEven, payback: v.payback, resumeRead: v.resumeRead, pays: v.pays,
      share40: !(ctx > 0) || !(floor > 0) ? true : (ctx - floor) >= ctx * 0.4,
      // nobody at the terminal: such a row was never put to a person, so the reopen counts can leave it out
      unattended: typeof prelude.unattended === 'function' ? !!prelude.unattended(payload) : false,
    },
  };
}
// That row at most once per session per route per value of `pays` (an exclusive marker in the hook log dir); null when
// it was written already or the marker cannot be.
export function verdictProbe(route: string, ctx: number, v: Verdict): ReturnType<typeof verdictRow> | null {
  try {
    const dir = envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();
    const key = String(payload.session_id || payload.transcript_path || 'nosession').replace(/[^\w-]/g, '_').slice(-80);
    fs.writeFileSync(path.join(dir, `guard-fresh-verdict-${key}-${String(route).replace(/[^\w-]/g, '_')}-${v.pays}`), new Date().toISOString(), { flag: 'wx' });
    if (typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'guard-fresh-verdict-');
  } catch { return null; }
  return verdictRow(route, ctx, v);
}
// True when a fresh session is worth offering: the verdict pays. An unread floor or carry answers no.
export function worthResuming(ctx: unknown): boolean {
  return freshVerdict(ctx).pays;
}

// The context the LAST assistant message carried, read BACKWARDS from a small tail - for a hook that
// fires on every tool call, where the Stop hooks' 512KB forward scan would be paid hundreds of times
// a session. A tail holding no usage row widens once; anything unreadable is 0 (nothing to report).
export function contextNow(tail: number = 64 * 1024): number {
  try {
    const p = payload.transcript_path;
    if (!p) return 0;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - tail);
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      // A compaction boundary ends the read: a usage row above it is the PRE-compaction context, and reading it 12s after
      // the compaction reported 315,542 where the real context was 98,553 (audit 2026-10-10 C08) - unknown until the
      // first assistant row after the boundary lands.
      if ((lines[i] as string).includes('"compact_boundary"')) {
        try { if (JSON.parse(lines[i] as string).subtype === 'compact_boundary') return 0; } catch { /* a cut row - read on */ }
      }
      if (!(lines[i] as string).includes('"usage"')) continue;
      try {
        const o = JSON.parse(lines[i] as string);
        const u = o.type === 'assistant' && o.message && o.message.model !== '<synthetic>' && o.message.usage;
        if (u) return (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);
      } catch { /* partial first line of the tail - skip */ }
    }
    return start > 0 && tail < 1024 * 1024 ? contextNow(1024 * 1024) : 0;
  } catch { return 0; }
}
// The usage of the last main-session reply in the text of a transcript's TAIL (the guard's own file read and its 8MB
// retry stay with the caller; the context-gate script reads the same way). A `<synthetic>` row's zero usage is skipped,
// a compaction boundary resets (the usage above it is the pre-compaction context, audit 2026-10-10 C08), and a first line
// the tail window cut in two parses as nothing. The raw usage object comes back, so a caller sums what it needs.
export function usageFromTail(text: string): Usage | null {
  let usage: Usage | null = null;
  for (const line of text.split('\n')) {
    if (line.includes('"compact_boundary"') && /"subtype"\s*:\s*"compact_boundary"/.test(line)) { usage = null; continue; }
    if (!line.includes('"assistant"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'assistant' && o.message && o.message.usage && o.message.model !== '<synthetic>') usage = o.message.usage;
    } catch { /* partial first line of the tail window - skip */ }
  }
  return usage;
}
// A `user` record the harness wrote is not the user speaking. Measured 2026-09-14: a slash skill's
// own body lands as an `isMeta` user record on the very next line, so every run's FIRST sub-skill
// call read its own start as a prior run and offered a fresh session inside a fresh session.
// The other harness-written kinds in the corpus: compact summaries, local-command output and
// task notifications.
export function isHumanTurn(line: string): boolean {
  let row;
  try { row = JSON.parse(line); } catch { return false; }
  if (row.type !== 'user' || row.isMeta || row.isCompactSummary) return false;
  const c = row.message && row.message.content;
  const t = typeof c === 'string' ? c : (Array.isArray(c) ? (c.find((x: { type?: string }) => x && x.type === 'text') || {}).text || '' : '');
  return !/^\s*<(local-command-stdout|local-command-caveat|task-notification)>/.test(t);
}
// A RUN is what the user typed: the slash route's `<command-name>` marker in a HUMAN turn's own prompt.
const RUN_MARKER_RE = /<command-name>\s*\/?([A-Za-z0-9:_-]+)\s*<\/command-name>/;
// ...and an answer is not a RUN until it WORKED: audit 2026-10-20 C13 - the model gate's one-line refusal
// ('switch to Sonnet and run it again'), after a single probe call, read as a finished run and the re-typed command was
// told to start a fresh session. A run counts once its answer made RUN_MIN_CALLS tool calls, the whole run's calls
// counted across the human turns inside it; an ask is a call, so a run that stopped to ask and went on still counts.
const RUN_MIN_CALLS = 2;
// One of this stack's own guided commands: `/alfred-code:` and a command name (the plugin namespace, never another plugin's).
const isGuidedWalk = (name: string): boolean => /^alfred-code:[A-Za-z0-9_-]+$/.test(name);
// Did an EARLIER typed run finish before the newest human turn? `text` is a transcript tail (the guard reads 8MB of it).
// `isRun` says which command names are runs (the guard passes its orchestration list; the default is a guided walk of
// this stack). `expanding`: the command being judged is not on disk yet (UserPromptExpansion fires as it expands), so it
// is itself the human turn after the last answered run, which the final line counts.
// The marker as text anywhere else is not a run - measured 2026-09-15, 28 of 73 markers in the corpus sat in tool results
// (a `sed` over a test file, a transcript dump), and one replayed session was offered a fresh session for a run nobody
// typed. A `Skill` tool_use is NOT a run either: a solve flow calls its own phases that way, and its approval step puts a
// human turn between them, so counting them read ONE gated cycle as a chain (measured 2026-09-14).
// ONE test does both jobs: an earlier run counts only when a HUMAN turn follows it - a `user` record that is not a
// tool_result. That excludes the prompt being judged whether or not its row is on disk yet, because nothing human follows
// it. It also keeps the SAME command chained twice, which matching the last hit by NAME did not.
// ...and a typed marker is not a RUN until the model answered it. Measured (AUDIT/_tools/dupslash.js): 7 of 115 sessions
// re-submitted an orchestration command before any assistant turn - a mis-typed or superseded command, or a double
// submit 3-4s apart - and the human turn that followed made this read the abandoned one as a finished prior run. Worst
// case: a fresh post-`/clear` build resume was told to start a fresh session, the user rejected the ask and quit with 0
// of 2 tasks built and 100% of the session's 86.7k tokens spent on the detour. So the marker needs a real ASSISTANT turn
// between it and the next human turn: a run nobody answered carried no history for the next run to re-send.
export function priorWalkFromTail(text: string, { isRun = isGuidedWalk, expanding = false }: { isRun?: (name: string) => boolean, expanding?: boolean } = {}): boolean {
  let seenRun = false;
  let calls = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // A row that carries BOTH type strings is a user row quoting a transcript, not an answer:
    // it is skipped, which errs toward making no offer - the direction the measured harm was in.
    if (seenRun && /"type"\s*:\s*"assistant"/.test(line) && !/"type"\s*:\s*"user"/.test(line)
        && !/"model"\s*:\s*"<synthetic>"/.test(line)) {
      calls += (line.match(/"type"\s*:\s*"tool_use"/g) || []).length;
      continue;
    }
    if (!line.includes('"type":"user"') || line.includes('"tool_result"') || !isHumanTurn(line)) continue;
    if (seenRun && calls >= RUN_MIN_CALLS) return true;
    const c = (JSON.parse(line).message || {}).content;
    const m = RUN_MARKER_RE.exec(typeof c === 'string' ? c : (Array.isArray(c) ? c.map((x: { type?: string, text?: string }) => (x && x.type === 'text' && x.text) || '').join('\n') : ''));
    if (m && isRun(m[1] as string)) { seenRun = true; calls = 0; }
  }
  return expanding && seenRun && calls >= RUN_MIN_CALLS;
}
// ---- the asks this session answered (moved from guard-stop-contract.js, audit 2026-10-08) ------------------------------
// The transcript's bytes from `from` on, the newest `max` at most; '' when there is none.
function transcriptText(from: number = 0, max: number = 512 * 1024): string {
  try {
    const p = payload.transcript_path;
    if (!p) return '';
    const size = fs.statSync(p).size;
    const start = Math.max(from, size - max, 0);
    if (start >= size) return '';
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(size - start);
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    return buf.toString('utf8');
  } catch { return ''; }
}
export function transcriptSize(): number { try { return fs.statSync(String(payload.transcript_path || '')).size; } catch { return 0; } }
// A user row is a TYPED turn only when it carries text and no tool_result - a tool result arrives as a user message.
export function isTypedTurn(o: { message: { content?: unknown }, isMeta?: boolean | undefined }): boolean {
  const c = o.message.content;
  if (typeof c === 'string') return !o.isMeta && c.trim().length > 0;
  if (!Array.isArray(c)) return false;
  if (c.some((b) => b && b.type === 'tool_result')) return false;
  return !o.isMeta && c.some((b) => b && b.type === 'text' && String(b.text || '').trim());
}
// Did an AskUserQuestion THIS turn (since the last typed prompt) put the fresh-session choice, and get answered?
// Measured (5e550124): a capture skill's own gate asked 'Fresh session (Recommended) / Continue here', the user
// answered, and the fresh-session block on the close forced an identical second ask; task-solve's stop asks carry
// 'Resume in a fresh session', and after 'Implement' the phase Skill call was denied with the same question. The
// choice is made either way - 'Continue here' included. A Stop hook's own feedback row is no typed prompt. Fail-open.
const FRESH_ASK_RE = /(?:fresh session|new session|fresh chat)/i;
// An AskUserQuestion input that puts the fresh-session choice - the one test every reader of an answered choice makes,
// the idle ask route's too (review fix pass, run B, M4).
export const isFreshAsk = (input: unknown): boolean => FRESH_ASK_RE.test(JSON.stringify(input || {}));
// Both answer wordings: a picked option, and a free-text one ('The user answered:' - 7 of 12 answers in audit
// 2026-10-10 session 5e550041, whose 4-second acknowledgement the Stop branch then blocked).
const ANSWERED_RE = /^\s*(?:Your questions have been answered:|The user answered:)/;
const blockText = (b: Block): string => (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => (x && x.text) || '').join('') : '');
// A tool_result block of a user row that ANSWERS an ask: one of the two answer wordings, and no idle timeout - in the
// text or the row's own `toolUseResult.afkTimeoutMs` (ruling S3: a dialog closed with some picks made still says so).
const answeredBlock = (o: Row | null | undefined, b: Block | null | undefined, re: RegExp = ANSWERED_RE): boolean => !!b && b.type === 'tool_result' && re.test(blockText(b))
  && !askTimedOut(blockText(b)) && !askTimedOut(o && o.toolUseResult);
export function freshAskAnsweredThisTurn(): boolean {
  try {
    const lines = transcriptText().split('\n');
    const answered = new Set();
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!(lines[i] as string).trim()) continue;
      let o;
      try { o = JSON.parse(lines[i] as string); } catch { continue; }
      if (!o || !o.message) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        if (Array.isArray(c)) {
          for (const b of c) {
            if (answeredBlock(o, b)) answered.add(b.tool_use_id);
          }
        }
        if (isTypedTurn(o) && !(typeof c === 'string' && /^Stop hook feedback:/.test(c))) return false;
        continue;
      }
      if (o.type !== 'assistant' || !Array.isArray(c)) continue;
      for (const b of c) {
        if (b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
// The context, in tokens, at the NEWEST answered AskUserQuestion that put the fresh-session choice - in any turn of the
// newest 8MB - read from the usage of the model call that made the ask; 0 when there is none. The Stop offer counts it
// as its own last offer, so a choice answered one typed turn back is not asked again until the carry grows past the
// re-offer step (audit 2026-10-11 SD11, session 5e550015: 'Continue in fresh session' answered, the next turn's close
// carrying the asked-for resume prompt was blocked and the re-ask denied by the user, 878.8k cache-read).
export function freshAskAnsweredCtx(): number { return freshAskAnswered().ctx; }
// The same newest answered fresh-session ask with `at`, the byte offset of the row that answered it (-1 when there is
// none): the Stop branch's post-cycle re-offer counts a choice made before the cycle's next typed turn as spent, and one
// made after it as standing (usage audit 2026-11-03 U13). Lines split on the newline byte, so an offset is a byte offset.
export function freshAskAnswered(): { ctx: number, at: number } {
  const none = { ctx: 0, at: -1 };
  try {
    const p = payload.transcript_path;
    if (!p) return none;
    const size = fs.statSync(p).size;
    const start = Math.max(0, size - 8 * 1024 * 1024);
    const buf = Buffer.alloc(size - start);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const rows: [number, number][] = [];
    for (let from = 0; from < buf.length;) {
      let nl = buf.indexOf(10, from);
      if (nl < 0) nl = buf.length;
      rows.push([from, nl]);
      from = nl + 1;
    }
    const answered = new Map();
    for (let i = rows.length - 1; i >= 0; i--) {
      const line = buf.toString('utf8', (rows[i] as [number, number])[0], (rows[i] as [number, number])[1]);
      // only an answer row or an ask row can matter: the idle prompt route reads this at every prompt past the wait
      // (review fix pass, run B, M4), so no other row is parsed
      if (!line.includes('tool_result') && !line.includes('AskUserQuestion')) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.message || !Array.isArray(o.message.content)) continue;
      const c = o.message.content;
      if (o.type === 'user') {
        for (const b of c) {
          if (answeredBlock(o, b) && !answered.has(b.tool_use_id)) answered.set(b.tool_use_id, start + (rows[i] as [number, number])[0]);
        }
        continue;
      }
      if (o.type !== 'assistant') continue;
      const hit = c.find((b: Block) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && answered.has(b.id) && isFreshAsk(b.input));
      if (!hit) continue;
      const u = o.message.usage || {};
      return { ctx: (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0), at: answered.get(hit.id) };
    }
    return none;
  } catch {
    return none;
  }
}
// Was any ask answered (or declined) in the transcript past byte `from` - the size an offer recorded? Only an ask's own
// tool_result counts - the answer wordings opening it - never the same words inside a file a Read or a shell call printed,
// and never an ask the idle timeout closed (audit 2026-10-20, the hooks track's minor list; ruling S3).
const ANSWERED_OR_DECLINED_RE = /^\s*(?:Your questions have been answered:|The user answered:|The user (?:declined|chose not) to answer)/i;
export function askAnsweredSince(from: number): boolean {
  for (const line of transcriptText(from, 8 * 1024 * 1024).split('\n')) {
    if (!line.includes('tool_result')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.type !== 'user' || !o.message || !Array.isArray(o.message.content)) continue;
    if (o.message.content.some((b: Block) => answeredBlock(o, b, ANSWERED_OR_DECLINED_RE))) return true;
  }
  return false;
}
// ---- the last offer each route made (usage audit 2026-11-03 U13) -------------------------------------------------------
// How far the carry must grow before an offer is made again - 150k -> 225k -> 337k: an escalation that tracks the cost
// growing rather than the ask count (guard-stop-contract.js lastBlockCtx).
export const REOFFER_GROWTH = 1.5;
// The Stop branch's record of the carry it last blocked at. The tick hold reads it too: an offer made at a close is spent
// for the tick after it, and a tick hold the Stop has offered over since is released.
export function stopOfferFile(p: Payload = payload): string {
  const key = String((p && p.transcript_path) || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return `${envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-fresh-${key}.blocked`;
}
export function stopOfferCtx(p: Payload = payload): number {
  try { return parseInt(fs.readFileSync(stopOfferFile(p), 'utf8'), 10) || 0; } catch { return 0; }
}
