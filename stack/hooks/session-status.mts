// session-status.mts - the session status file (2026-10-29): what the stack does at a full context, published per main
// session for session-inspector at <project root>/.alfred/state/sessions/status/<session id>.json, schema 1 (the data
// root's own .gitignore keeps it out of git; through 3.12.1 it was <root>/.claude/session-inspector/status/). A public
// contract: a field is never renamed, dropped or retyped, only added. No stdin and no process of its own -
// history-session.js calls it at SessionStart and Stop, communication-reminder.js at UserPromptSubmit, each inside a try.
// Fail-open: nothing here throws, and a failed write leaves no half-written file.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';
import type { Deps, DepsInput, Fields, Gate, HistoryEntry, ModesSource, OpenPlan, Payload, ScorerField, StatusFile, WriteOptions, WriteResult } from './session-status-types.mts';
import { CONTROL_RE, depsOf, envOf, legacyStatusDir, linkedState, objectOf, posInt, posix, readList, rootOf, same, statusFolder } from './session-status-base.mts';
import { DAY_MS, FIELDS, ID_RE, PROMPT_MAX, PRUNE_MS, PRUNE_NAME, SLOW_MS, SWEEP_ROOT_MIN_AGE_MS } from './session-status-constants.mts';
import { readerOn } from './session-status-managed.mts';
import { isFolder, removeStatus } from './session-status-remove.mts';
export type { ManagedOptions } from './session-status-types.mts';
export { FIELDS, PRUNE_MS, SLOW_MS, EXCLUDE_COMMENT, SWEEP_ROOT_MIN_AGE_MS } from './session-status-constants.mts';
export { baseOf, rootOf, statusFolder, linkedState } from './session-status-base.mts';
export { registrySettings, managedPlugins, enabledPluginKeys, readerOn } from './session-status-managed.mts';
export { ensureExcluded, removeStatus } from './session-status-remove.mts';

const require = createRequire(import.meta.url);
const msSince = (from: bigint): number => Math.round(Number(process.hrtime.bigint() - from) / 1e4) / 100;

// The file a write goes to, and whether a linked data-root segment refused it. `readerIsOn`, when a boolean, is the
// caller's one read of the reader gate.
function statusTarget(payload: unknown, deps?: DepsInput | null, readerIsOn?: unknown): { file: string | null; refused: boolean } {
  const none = { file: null, refused: false };
  try {
    const d = depsOf(deps);
    const p = objectOf(payload);
    if (!p || p.agent_id) return none;
    const id = String(p.session_id || '');
    if (!ID_RE.test(id)) return none;
    const root = rootOf(p, d.env);
    if (!root || !path.isAbsolute(root) || !d.layout) return none;
    if (!(typeof readerIsOn === 'boolean' ? readerIsOn : readerOn(root, d.env, d))) return none;
    if (!fs.statSync(root).isDirectory()) return none;   // a vanished root: never rebuilt by mkdirSync
    if (CONTROL_RE.test(root)) return none;
    if (linkedState(root, d)) return { file: null, refused: true };
    return { file: path.join(statusFolder(root, d), `${id}.json`), refused: false };
  } catch { return none; }
}
export const statusFile = (payload: unknown, deps?: DepsInput | null, readerIsOn?: unknown): string | null => statusTarget(payload, deps, readerIsOn).file;

const compactOn = (p: Payload, d: Deps): boolean | null => (d.prelude && d.prelude.compactCause ? Boolean(d.prelude.compactCause(p, d.env)) : null);
// The prompt writes an auto-compact-only change at once; a window's own change waits for the Stop.
const compactSame = (s: StatusFile, p: Payload, d: Deps): boolean => { try { return !s.autoCompact || s.autoCompact.on === compactOn(p, d); } catch { return true; } };
function scoringField(state: unknown): ScorerField | null {
  const given = state as { usable?: unknown; on?: unknown; level?: unknown; rounds?: unknown; end?: unknown; stall?: unknown } | null | undefined;
  if (!given || typeof given !== 'object' || !given.usable) return null;
  return { on: Boolean(given.on), level: given.level, rounds: given.rounds, ...(given.end === 'level' ? { end: 'level' as const, stall: given.stall } : {}) };
}

// The prompt that resumes this session's work: its newest open plan on the branch, with the plan's Resume: text (spec 3).
export function handoffPrompt(root: string | null, branch: string, deps?: DepsInput | null): string | null {
  try {
    const d = depsOf(deps);
    const H = d.history;
    if (!H || !H.openPlan || !root) return null;
    const count = H.historyCount(envOf(d, 'HISTORY'));
    if (!count || !branch || branch === 'HEAD') return null;
    const open = H.openPlan(root, branch, count) as OpenPlan | null;
    if (!open) return null;
    // PF1 (R26): a folder plan is resumed through the writer script, which prints its state and its open cards
    if (open.dir) return `Run node .claude/hooks/plan-status.js resume --plan ${open.dir}, check that branch ${branch} is checked out, and continue from its Resume: line (${open.resume}).`.slice(0, PROMPT_MAX);
    // PF1 flat plan - until 4.0.0
    return `Read ${open.plan}, check that branch ${branch} is checked out, and continue from its Resume: line (${open.resume}).`.slice(0, PROMPT_MAX);
  } catch { return null; }
}

// The plan the session works on (PF1 D12): its folder relative to the root, forward slashes, one trailing slash - or
// null for anything that is no plan folder by shape, no directory, outside the root or a plan whose status.json says it
// is completed. An absent or unreadable status.json, or an engine that did not load, keeps the folder (PF1 F7).
export function planField(root: unknown, candidate: unknown, deps?: DepsInput | null): string | null {
  try {
    if (typeof candidate !== 'string' || !candidate || typeof root !== 'string' || !root) return null;
    const d = depsOf(deps);
    const L = d.layout;
    if (!L || typeof L.planOf !== 'function' || typeof L.realpathOrSelf !== 'function') return null;
    const abs = path.resolve(root, candidate.replace(/\\/g, '/'));
    const plan = L.planOf(abs);
    if (!plan || plan.shape !== 'folder' || path.resolve(plan.dir) !== abs) return null;
    if (!fs.statSync(abs).isDirectory()) return null;
    const rel = path.relative(L.realpathOrSelf(root), L.realpathOrSelf(abs));
    if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith(`..${path.sep}`)) return null;
    const P = d.planStatus;
    if (P && typeof P.readStatus === 'function') {
      const read = P.readStatus(abs);
      if (read && read.ok && read.status && read.status.completedAt) return null;
    }
    return `${posix(rel)}/`;
  } catch { return null; }
}

// The schema 1 object. `fields` may carry autoRun, scorer and handoffPrompt as they go in the file, and the history
// `entry` (undefined: read it); anything it leaves out is computed as at SessionStart.
export function buildStatus(payload: unknown, fields?: Fields | null, deps?: DepsInput | null): StatusFile {
  const d = depsOf(deps);
  const p = objectOf(payload) || {};
  const f = fields && typeof fields === 'object' ? fields : {};
  const id = String(p.session_id || '');
  const root = rootOf(p, d.env);
  const out: StatusFile = { schema: 1, session: id, fullContext: 'off', updatedAt: new Date().toISOString(), model: null, window: null, resumeAt: null,
    autoRun: false, scorer: null, autoCompact: null, handoffPrompt: null, plan: null };
  try {
    if ('autoRun' in f) out.autoRun = Boolean(f.autoRun);
    else if (d.prelude && d.prelude.autoRunFor) out.autoRun = Boolean(d.prelude.autoRunFor(p, d.env, null));   // R118
  } catch { out.autoRun = false; }
  // Auto-run offers no fresh session - the session compacts (guard-fresh-session-start's context line) - whatever the
  // trigger; nor does a session nobody attends (hook-prelude.mts unattended) or one that compacts instead (compactCause).
  let noOffer = out.autoRun;
  try { noOffer = noOffer || Boolean(d.prelude && ((d.prelude.unattended && d.prelude.unattended(p, d.env)) || (d.prelude.compactCause && d.prelude.compactCause(p, d.env)))); } catch { /* attended */ }
  if (noOffer) out.fullContext = 'compact';
  try {
    const F = d.fresh;
    if (F) {
      F.use(p);
      const model = F.sessionModelId();
      const at = F.ctxThreshold();
      out.model = typeof model === 'string' && model ? model : null;
      out.window = posInt(F.knownWindow());
      out.resumeAt = posInt(at);
      out.fullContext = noOffer || F.COMPACT_INSTEAD ? 'compact' : F.FRESH_OFF || at == null ? 'off' : 'fresh-session';
    }
  } catch { /* the engine's fields stay null */ }
  try {
    if ('scorer' in f) out.scorer = (f.scorer || null) as StatusFile['scorer'];
    else if (d.prelude && d.prelude.scoringState && root) out.scorer = scoringField(d.prelude.scoringState(root, id, d.env));
  } catch { out.scorer = null; }
  try { const on = compactOn(p, d); if (d.fresh && on !== null) out.autoCompact = { on, at: on ? posInt(d.fresh.autoCompactWindow()) : null }; }
  catch { out.autoCompact = null; }   // null: the engine cannot be loaded
  try {
    if ('handoffPrompt' in f) out.handoffPrompt = typeof f.handoffPrompt === 'string' && f.handoffPrompt ? f.handoffPrompt.slice(0, PROMPT_MAX) : null;
    else {
      const entry = f.entry !== undefined ? f.entry : d.history && d.history.entryFor && root ? d.history.entryFor(root, id) : null;
      out.handoffPrompt = handoffPrompt(root, entry && typeof entry.branch === 'string' ? entry.branch : '', d);
    }
  } catch { out.handoffPrompt = null; }
  if ('plan' in f) out.plan = planField(root, f.plan, d);
  return out;
}

// One probe row in the hook-blocks ledger communication-reminder's ledgerRow writes; its own failure is swallowed.
function probeRow(payload: unknown, row: Record<string, unknown>, d: Deps): void {
  try {
    const p = objectOf(payload) || {};
    const root = rootOf(p, d.env);
    if (!root || !d.layout) return;
    const dir = d.layout.statsPath(root, ['hook-blocks'], d.env);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${String(p.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), `${JSON.stringify({
      ts: new Date().toISOString(), hook: 'session-status.mts', event: p.hook_event_name || '', tool: '', mode: 'probe', ...row,
    })}\n`);
  } catch { /* never throws */ }
}
const readStatusFile = (file: string, id: string): StatusFile | null => {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8')) as StatusFile | null;
    return s && typeof s === 'object' && !Array.isArray(s) && s.schema === 1 && s.session === id && FIELDS.every((k) => k === 'plan' || k in s) ? s : null;
  } catch { return null; }
};
// A carried value as the file should hold it: autoRun true only as the boolean, a scorer only as null or an object - a
// hand-edited "false" read as true (R136).
const autoRunOf = (s: { autoRun?: unknown }): boolean => s.autoRun === true;
const scoringOf = (s: { scorer?: unknown }): Record<string, unknown> | null => (s.scorer && typeof s.scorer === 'object' && !Array.isArray(s.scorer) ? s.scorer as Record<string, unknown> : null);
const sameButTime = (a: StatusFile, b: StatusFile): boolean => FIELDS.every((k) => k === 'updatedAt' || same(a[k], b[k]));

// 'always' writes; 'modes' (UserPromptSubmit) compares autoRun and the scorer first and builds only on a difference;
// 'changed' (Stop) writes when any field but updatedAt differs, carrying the prompt's autoRun and scorer from the file;
// 'plan' (a plan call at PreToolUse, PF1 R28) compares the checked folder with the file's first and carries the rest.
// `gate` (the prompt's stand-down) runs only once a write is due - after the compare, never on an unchanged prompt (R137).
export function writeStatus(payload: unknown, fields?: Fields | null, { when = 'always', deps, gate, on }: WriteOptions = {}): WriteResult {
  const d = depsOf(deps);
  let file: string | null = null;
  let tmp: string | null = null;
  let t0 = 0;
  let gateMs = 0;
  try {
    const gateFrom = process.hrtime.bigint();
    const target = statusTarget(payload, d, on);
    file = target.file;
    gateMs = msSince(gateFrom);
    if (!file) {
      if (target.refused) probeRow(payload, { kind: 'status-write', result: 'refused', ms: 0, gateMs }, d);
      return 'skipped';
    }
    const p = objectOf(payload) ?? {};
    const id = String(p.session_id);
    t0 = d.clock();
    const current = readStatusFile(file, id);
    const f: Fields = { ...(fields && typeof fields === 'object' ? fields : {}) };
    // PF1 D12: every write carries the plan the file holds, checked again; a file from before the key is written once
    // whatever else changed, so it gains the key (R2)
    const upgrade = !!current && !('plan' in current);
    if (current && !('plan' in f)) f.plan = current.plan;
    const root = rootOf(p, d.env);
    if (when === 'changed' && !f.plan) {
      // PF1 (R30): at Stop, a file with no plan takes the history record's folder plan - the session's newest plan write
      // or plan call - when the fresh-session hook set none (it is off, or the plan was named before 3.12)
      const entry = f.entry !== undefined ? f.entry : d.history && d.history.entryFor && root ? d.history.entryFor(root, id) : null;
      f.entry = entry;   // buildStatus takes it as read: the record is read once per write
      const named = entry && typeof entry.plan === 'string' ? entry.plan.replace(/\\/g, '/') : '';
      if (named && root && !named.startsWith('~/') && !path.posix.isAbsolute(named) && !/^[A-Za-z]:\//.test(named) && d.layout && d.layout.planOf) {
        const plan = d.layout.planOf(path.resolve(root, named));
        if (plan && plan.shape === 'folder') f.plan = plan.dir;
      }
    }
    if (when === 'plan') {
      // PF1 (R28): the plan call's folder, checked, against the file's - equal is unchanged, with no build and no write
      const want = planField(root, f.plan, d);
      if (!upgrade && current && same(current.plan, want)) return 'unchanged';
      // a --plan naming no folder on disk (a typo) names no plan: the session keeps the one it has (final review, finding 3)
      if (want === null && current && root && !fs.existsSync(path.resolve(root, String(f.plan).replace(/\\/g, '/')))) return 'unchanged';
      if (gate && !gate()) return 'skipped';
      f.plan = want;
      if (current) { f.autoRun = autoRunOf(current); f.scorer = scoringOf(current); f.handoffPrompt = current.handoffPrompt; }
    } else if (when === 'modes') {
      // ...unless the file says auto-run without compact - an older core's file, corrected now, not at the next Stop (R116)
      if (!upgrade && current && compactSame(current, p, d) && same(current.autoRun, f.autoRun) && same(current.scorer, f.scorer)
        && (current.autoRun !== true || current.fullContext === 'compact')) return 'unchanged';
      if (gate && !gate()) return 'skipped';
      if (current) f.handoffPrompt = current.handoffPrompt;
    } else if (when === 'changed' && current) {
      f.autoRun = autoRunOf(current);
      f.scorer = scoringOf(current);
    }
    let next = buildStatus(p, f, d);
    if (when === 'changed' && current) {
      if (!upgrade && sameButTime(next, current)) {
        // a live session's file never reaches the prune age
        try { if (Date.now() - fs.statSync(file).mtimeMs > DAY_MS) { const now = new Date(); fs.utimesSync(file, now, now); } } catch { /* the next Stop */ }
        return 'unchanged';
      }
      const again = readStatusFile(file, id);   // a prompt landing since the first read keeps its values
      // a changed autoRun changes fullContext too: rebuilt, the handoff prompt carried so history is not read twice
      if (again && autoRunOf(again) !== next.autoRun) next = buildStatus(p, { ...f, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: next.handoffPrompt }, d);
      else if (again) next.scorer = scoringOf(again);
      // PF1: a plan call landing since the first read keeps its plan
      if (again && !same(again.plan, current.plan)) next.plan = planField(root, again.plan, d);
    } else if (when === 'modes') {
      // A Stop writing the handoff prompt since the first read keeps it: the rename would undo it (R135).
      const again = readStatusFile(file, id);
      if (again && !same(again.handoffPrompt, current ? current.handoffPrompt : null)) next.handoffPrompt = again.handoffPrompt;
      // PF1: a plan call landing since the first read keeps its plan
      if (again && !same(again.plan, current ? current.plan : null)) next.plan = planField(root, again.plan, d);
    } else if (when === 'plan' && current) {
      // a prompt's or a Stop's values that landed since the first read are kept; a changed autoRun rebuilds fullContext
      const again = readStatusFile(file, id);
      if (again && autoRunOf(again) !== next.autoRun) next = buildStatus(p, { ...f, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: again.handoffPrompt }, d);
      else if (again) { next.scorer = scoringOf(again); next.handoffPrompt = again.handoffPrompt; }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    tmp = `${file}.${process.pid}.tmp`;
    try { fs.unlinkSync(tmp); } catch { /* none there */ }
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(tmp, file);
    tmp = null;
    const ms = Math.max(0, d.clock() - t0);
    probeRow(p, { kind: 'status-write', result: ms > SLOW_MS ? 'slow' : 'ok', ms, gateMs }, d);
    return 'written';
  } catch {
    if (tmp) { try { fs.unlinkSync(tmp); } catch { /* none */ } }
    if (file) probeRow(payload, { kind: 'status-write', result: 'failed', ms: Math.max(0, (() => { try { return d.clock() - t0; } catch { return 0; } })()), gateMs }, d);
    return 'skipped';
  }
}

// At SessionStart: every status file over 7 days old in the status folder goes, this session's own kept; a linked
// folder is skipped. The legacy folders and the list are the sweep's alone (removeStatus).
export function pruneStatus(root: unknown, sessionId: string, now: number, deps?: DepsInput | null): number {
  const d = depsOf(deps);
  let count = 0;
  try {
    if (typeof root !== 'string' || !path.isAbsolute(root) || !d.layout || linkedState(root, d)) return 0;
    const own = `${sessionId}.json`;
    const folder = statusFolder(root, d);
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { return 0; }
    for (const name of names) {
      if (!PRUNE_NAME.test(name) || name === own) continue;
      const file = path.join(folder, name);
      try {
        const st = fs.lstatSync(file);
        if (st.isFile() && now - st.mtimeMs > PRUNE_MS) { fs.unlinkSync(file); count++; }
      } catch { /* gone, or not ours to remove */ }
    }
  } catch { /* what was pruned */ }
  return count;
}

// The saved guard level the loader gave this hook's env: 'high', 'medium' or 'low'; 'medium' where the prelude is absent.
const guardLevelOf = (d: Deps): string => { try { return d.prelude && d.prelude.guardLevel ? d.prelude.guardLevel(d.env) : 'medium'; } catch { return 'medium'; } };

// The modes a status names, in the words and order of the first prompt's ON line (communication-reminder.js); '' when none is on.
export function modesLine(s: ModesSource | null | undefined): string {
  const [sc, ac]: [Record<string, unknown> | null, { on?: unknown; at?: unknown }] = s && typeof s === 'object' ? [scoringOf(s), (s.autoCompact || {}) as { on?: unknown; at?: unknown }] : [null, {}];
  const on = [s && s.autoRun === true && 'auto-run', sc && sc.on && `scoring ${sc.level}${sc.end === 'level' && posInt(sc.stall) ? ` level ${sc.stall}` : posInt(sc.rounds) ? ` rounds ${sc.rounds}` : ''}`,
    ac.on && `auto-compact${posInt(ac.at) ? ` (at ${Math.round((ac.at as number) / 1000)}k)` : ''}`,
    s && (s.guardLevel === 'high' || s.guardLevel === 'low') && `guard level ${s.guardLevel}`].filter(Boolean);
  return on.length ? `Modes ON: ${on.join(', ')}` : '';
}

// Whether the sweep has work: the list names an absolute base, or the root holds the legacy status folder. Nothing writes
// in either any more, so the reader's state no longer matters. An empty or absent list and no folder cost one list read.
function sweepDue(root: string, d: Deps): boolean {
  try {
    return readList(root, d).some((b) => path.isAbsolute(b)) || isFolder(legacyStatusDir(root));
  } catch { return false; }
}

// The callers' one line each. The session start returns the modes line (startup, resume, clear - a compaction says none).
// `deps` is a test's seam: history-session.js hands none.
export function onSessionStart(payload: unknown, entry: HistoryEntry | null | undefined, deps?: DepsInput | null): string {
  let line = '';
  try {
    const p = objectOf(payload);
    if (!p || p.agent_id || !ID_RE.test(String(p.session_id || ''))) return '';
    const d = depsOf(deps);
    const root = rootOf(p, d.env);
    // once per SessionStart (a compact start included): an install without the mod leaves one timed row at the start, never one per turn
    const gateFrom = process.hrtime.bigint();
    const on = readerOn(root, d.env, d);
    if (!on) probeRow(p, { kind: 'status-gate', result: 'off', ms: msSince(gateFrom) }, d);
    writeStatus(p, { entry }, { when: 'always', deps: d, on });
    if ((['startup', 'resume', 'clear'] as unknown[]).includes(p.source)) line = modesLine({ ...(readStatusFile(statusFile(p, d, on) || '', String(p.session_id))
      || buildStatus(p, { entry, handoffPrompt: null }, d)), guardLevel: guardLevelOf(d) });
    if (!root) return line;
    if (path.isAbsolute(root) && sweepDue(root, d)) {
      const sweepFrom = process.hrtime.bigint();
      const swept = removeStatus(root, d, { rootMinAgeMs: SWEEP_ROOT_MIN_AGE_MS });
      if (swept.files || swept.lines) probeRow(p, { kind: 'status-sweep', files: swept.files, lines: swept.lines, bases: swept.bases, ms: msSince(sweepFrom) }, d);
    }
    pruneStatus(root, String(p.session_id), Date.now(), d);
  } catch { /* fail-open */ }
  return line;
}
export function onStop(payload: unknown, entry?: HistoryEntry | null): WriteResult {
  try { return writeStatus(payload, { entry }, { when: 'changed' }); } catch { return 'skipped'; }
}
// PF1 (D12, R28): a plan call at PreToolUse names the plan the session works on; a seat's call sets nothing.
export function onPlan(payload: unknown, folder: unknown, gate?: unknown): WriteResult {
  try {
    const p = objectOf(payload);
    if (!p || p.agent_id || typeof folder !== 'string' || !folder) return 'skipped';
    return writeStatus(p, { plan: folder }, { when: 'plan', gate: typeof gate === 'function' ? gate as Gate : undefined });
  } catch { return 'skipped'; }
}
export function onPrompt(payload: unknown, modes: { autoRun?: unknown; scoring?: unknown } | null | undefined, gate?: unknown): WriteResult {
  try {
    if (!modes || typeof modes.autoRun !== 'boolean') return 'skipped';
    return writeStatus(payload, { autoRun: modes.autoRun, scorer: scoringField(modes.scoring) }, { when: 'modes', gate: typeof gate === 'function' ? gate as Gate : undefined });
  } catch { return 'skipped'; }
}
