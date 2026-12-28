// What a status file says: the schema 1 object, built from the engines, and the modes line a session start prints. Reads only;
// session-status-write.mts writes the file.
import fs from 'node:fs';
import path from 'node:path';
import { depsOf, envOf, objectOf, posInt, posix, rootOf } from './session-status-base.mts';
import { PROMPT_MAX } from './session-status-constants.mts';
import type { Deps, DepsInput, Fields, HistoryEntry, ModesSource, OpenPlan, Payload, ScorerField, StatusFile } from './session-status-types.mts';

export const compactOn = (p: Payload, d: Deps): boolean | null => (d.prelude && d.prelude.compactCause ? Boolean(d.prelude.compactCause(p, d.env)) : null);
export function scoringField(state: unknown): ScorerField | null {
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

// The session's record in the history: the one the caller read, else its own.
export const entryOf = (fields: Fields, root: string | null, id: string, d: Deps): HistoryEntry | null =>
  (fields.entry !== undefined ? fields.entry : d.history && d.history.entryFor && root ? d.history.entryFor(root, id) : null);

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
      const entry = entryOf(f, root, id, d);
      out.handoffPrompt = handoffPrompt(root, entry && typeof entry.branch === 'string' ? entry.branch : '', d);
    }
  } catch { out.handoffPrompt = null; }
  if ('plan' in f) out.plan = planField(root, f.plan, d);
  return out;
}

// A carried value as the file should hold it: autoRun true only as the boolean, a scorer only as null or an object - a
// hand-edited "false" read as true (R136).
export const autoRunOf = (s: { autoRun?: unknown }): boolean => s.autoRun === true;
export const scoringOf = (s: { scorer?: unknown }): Record<string, unknown> | null => (s.scorer && typeof s.scorer === 'object' && !Array.isArray(s.scorer) ? s.scorer as Record<string, unknown> : null);

// The modes a status names, in the words and order of the first prompt's ON line (communication-reminder.js); '' when none is on.
export function modesLine(s: ModesSource | null | undefined): string {
  const [sc, ac]: [Record<string, unknown> | null, { on?: unknown; at?: unknown }] = s && typeof s === 'object' ? [scoringOf(s), (s.autoCompact || {}) as { on?: unknown; at?: unknown }] : [null, {}];
  // the clock is the unnamed form: only a typed present or away is said
  const who = s && (s.presence === 'present' || s.presence === 'away') ? ` on (${s.presence})` : '';
  const on = [s && s.autoRun === true && `auto-run${who}`, sc && sc.on && `scoring ${sc.level}${sc.end === 'level' && posInt(sc.stall) ? ` level ${sc.stall}` : posInt(sc.rounds) ? ` rounds ${sc.rounds}` : ''}`,
    ac.on && `auto-compact${posInt(ac.at) ? ` (at ${Math.round((ac.at as number) / 1000)}k)` : ''}`,
    s && (s.guardLevel === 'high' || s.guardLevel === 'low') && `guard level ${s.guardLevel}`].filter(Boolean);
  return on.length ? `Modes ON: ${on.join(', ')}` : '';
}
