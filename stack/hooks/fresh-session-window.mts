// fresh-session-window.mts - which context window a session runs in: the saved model, the configured compact window, the recorded compact points.
import fs from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
import { freshSessionState } from './fresh-session-state.mts';
import type { Env, TierKey, SavedModel, CompactWindow, Point } from './fresh-session-types.mts';
import * as prelude from './hook-prelude.mts';
const require = createRequire(import.meta.url);
const { envOf } = prelude;
// The tier a window belongs to - the one rule the hooks and the auto-compact seeding (compactWindowSeeds below, which
// mode-settings.mts writeModes calls) both read: 1M and up, 300K and up, 200K and up; under 200K, or unknown, no tier (null).
export function tierKeyOf(window: unknown): TierKey | null {
  const w = Number(window) || 0;
  return w >= 1000000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M' : w >= 300000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K'
    : w >= 200000 ? 'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K' : null;
}
// The default's seed, and what it reads as when unset or garbage: it fires before compaction in every window of 200K or
// more, so a session the hook cannot place is never judged against a number past where the harness compacts.
export const DEFAULT_SEED = 180000;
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
const PAYBACK_DEFAULT = 30;
// ALFRED_CODE_FRESH_SESSION_PAYBACK: a whole number from 0 to 1000; anything else is 30, and 0 lets no offer pay.
export function paybackOf(env: Env = process.env): number {
  const raw = envOf(env, 'FRESH_SESSION_PAYBACK');
  const s = raw === undefined || raw === null ? '' : String(raw).trim();
  return /^\d+$/.test(s) && Number(s) <= 1000 ? Number(s) : PAYBACK_DEFAULT;
}
// The knob: a non-negative hour count (decimals work, `0` off) is the user's wait; anything else - unset, 'cache', garbage,
// a negative - is null, follow the cache.
export function afterHoursOf(env: Env = process.env): number | null {
  const n = parseFloat(String(envOf(env || {}, 'FRESH_SESSION_AFTER_HOURS')));
  return Number.isNaN(n) || n < 0 ? null : n;
}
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
export function sessionModelId(): string | null {
  if (freshSessionState._modelId === undefined) freshSessionState._modelId = readModelId();
  return freshSessionState._modelId;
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
    const p = freshSessionState.payload.transcript_path;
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
  const root = process.env.CLAUDE_PROJECT_DIR || freshSessionState.payload.cwd || process.cwd();
  return (require('./layout.mts') as typeof import('./layout.mts')).statePath(root, 'sessions', 'models.json');
}
function readSavedModels(): Record<string, SavedModel> {
  try {
    const rows = JSON.parse(fs.readFileSync(savedModelsFile(), 'utf8'));
    return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {};
  } catch { return {}; }
}
function savedModel(): { model: string, at: number } | null {
  const sid = String(freshSessionState.payload.session_id || '');
  const row = sid ? readSavedModels()[sid] : null;
  const at = row && Date.parse(row.at || '');
  return row && typeof row.model === 'string' && row.model && Number.isFinite(at) ? { model: row.model, at: at as number } : null;
}
// Saves the model a SessionStart (`model`) or PostModelSwitch (`to_model`) names for this session, keeping the newest
// SAVED_MODELS sessions. No session id or no model saves nothing - the transcript answers then.
export function recordSessionModel(model: unknown): boolean {
  try {
    const sid = String(freshSessionState.payload.session_id || '');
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
    freshSessionState._modelId = undefined;
    freshSessionState._knownWindow = undefined;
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
// project's and the user's settings files, the local one first (managed settings are not read) - a `modelSettings` entry
// for this session's model before that file's top-level key. Claude Code writes an entry under the model's canonical name and
// matches its dated, `[1m]` and provider ids to it (settings-reference, `modelSettings`, read 2026-12-25), as modelKey does. The top-level key counts in EVERY file, the user's included: the settings reference gives it 'Scope:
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
    const root = process.env.CLAUDE_PROJECT_DIR || freshSessionState.payload.cwd || process.cwd();
    const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir() || '', '.claude');
    const files = [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(account, 'settings.json')];
    for (const file of files) {
      let s: { modelSettings?: unknown, autoCompactWindow?: unknown } | null | undefined;
      try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      if (!s || typeof s !== 'object') continue;
      const perModel = (s.modelSettings && typeof s.modelSettings === 'object' ? s.modelSettings : {}) as Record<string, unknown>;
      const key = modelKey(sessionModelId(), Object.keys(perModel));
      const entry = key === null ? null : perModel[key];
      const n = valid(entry && typeof entry === 'object' && 'autoCompactWindow' in entry ? entry.autoCompactWindow : undefined) || valid(s.autoCompactWindow);
      if (n) { let mtimeMs: number | null = null; try { mtimeMs = fs.statSync(file).mtimeMs; } catch { /* read a moment ago */ } return { n, source: file, mtimeMs }; }
    }
  } catch { /* no root, no home */ }
  return null;
}
// the /clear command row a session a /clear started opens on
const CLEAR_START_RE = /<command-name>\/clear<\/command-name>/;
// The transcript's first 64KB, or '' with none.
function transcriptHead(): string {
  try {
    const fd = fs.openSync(String(freshSessionState.payload.transcript_path || ''), 'r');
    const buf = Buffer.alloc(64 * 1024);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8', 0, n);
  } catch { return ''; }
}
// When this session started: the transcript's first timestamped row (its first 64KB).
export function sessionStartedAt(): number | null {
  if (freshSessionState._started !== undefined) return freshSessionState._started;
  freshSessionState._started = null;
  const m = transcriptHead().match(/"timestamp"\s*:\s*"([^"]+)"/);
  const t = m ? Date.parse(m[1] as string) : NaN;
  if (Number.isFinite(t)) freshSessionState._started = t;
  return freshSessionState._started;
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
export const COMPACT_POINTS_DAYS = 30;
export const COMPACT_FRESH_MS = 5 * 60 * 1000;   // a compact start reads the boundary of ITS compaction: an older last boundary is an earlier one (12c)
export function compactPointsFile(write: boolean = false): string {
  const root = process.env.CLAUDE_PROJECT_DIR || freshSessionState.payload.cwd || process.cwd();
  let layout = null;
  try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
  if (layout) return write ? layout.statePath(root, 'sessions', 'compact-points.json') : layout.findState(root, 'sessions', 'compact-points.json');
  return path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs', 'flow', 'compact-points.json'); // pre-2.8.0, no layout.mts here
}
export function readCompactPoints(): Point[] {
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
    rows.push({ at: new Date().toISOString(), session: String(freshSessionState.payload.session_id || ''), model: String(model).toLowerCase(), tokens: n,
      ...(started ? { started: new Date(started).toISOString() } : {}), ...(held ? { held: true } : {}), cleared: sessionClearStarted() });
    const file = compactPointsFile(true);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rows.slice(-40), null, 1) + '\n');
    fs.renameSync(tmp, file);
    freshSessionState._ignored = undefined;
    freshSessionState._knownWindow = undefined;
    return true;
  } catch { return false; }
}
