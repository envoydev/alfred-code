// One write of the status file: where it goes, whether it is due, what of the file it carries, and the write itself.
// Fail-open: nothing here throws, and a failed write leaves no half-written file.
import fs from 'node:fs';
import path from 'node:path';
import { depsOf, linkedState, objectOf, rootOf, same, statusFolder, writeWhole } from './session-status-base.mts';
import { autoRunOf, buildStatus, compactOn, entryOf, planField, scoringOf } from './session-status-build.mts';
import { CONTROL_RE, DAY_MS, FIELDS, ID_RE, SLOW_MS } from './session-status-constants.mts';
import { readerOn } from './session-status-managed.mts';
import type { Deps, DepsInput, Fields, Payload, StatusFile, WriteOptions, WriteResult, Writing } from './session-status-types.mts';

export const msSince = (from: bigint): number => Math.round(Number(process.hrtime.bigint() - from) / 1e4) / 100;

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

// The prompt writes an auto-compact-only change at once; a window's own change waits for the Stop.
const compactSame = (s: StatusFile, p: Payload, d: Deps): boolean => { try { return !s.autoCompact || s.autoCompact.on === compactOn(p, d); } catch { return true; } };

// One probe row in the hook-blocks ledger communication-reminder's ledgerRow writes; its own failure is swallowed.
export function probeRow(payload: unknown, row: Record<string, unknown>, d: Deps): void {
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
export const readStatusFile = (file: string, id: string): StatusFile | null => {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8')) as StatusFile | null;
    return s && typeof s === 'object' && !Array.isArray(s) && s.schema === 1 && s.session === id && FIELDS.every((k) => k === 'plan' || k in s) ? s : null;
  } catch { return null; }
};
const sameButTime = (a: StatusFile, b: StatusFile): boolean => FIELDS.every((k) => k === 'updatedAt' || same(a[k], b[k]));

// PF1 (R30): at Stop, a file with no plan takes the history record's folder plan - the session's newest plan write or plan
// call - when the fresh-session hook set none (it is off, or the plan was named before 3.12).
function planFromHistory({ d, root, id, fields }: Writing): void {
  const entry = entryOf(fields, root, id, d);
  fields.entry = entry;   // buildStatus takes it as read: the record is read once per write
  const named = entry && typeof entry.plan === 'string' ? entry.plan.replace(/\\/g, '/') : '';
  if (!named || !root || named.startsWith('~/') || path.posix.isAbsolute(named) || /^[A-Za-z]:\//.test(named) || !d.layout || !d.layout.planOf) return;
  const plan = d.layout.planOf(path.resolve(root, named));
  if (plan && plan.shape === 'folder') fields.plan = plan.dir;
}
const carryModes = (fields: Fields, current: StatusFile): void => { fields.autoRun = autoRunOf(current); fields.scorer = scoringOf(current); };

// What each caller compares and carries before the build; an answer ends the write there.
const BEFORE: Record<string, (w: Writing) => WriteResult | null> = {
  // PF1 (R28): the plan call's folder, checked, against the file's - equal is unchanged, with no build and no write
  plan: ({ d, root, current, upgrade, fields, gate }) => {
    const want = planField(root, fields.plan, d);
    if (!upgrade && current && same(current.plan, want)) return 'unchanged';
    // a --plan naming no folder on disk (a typo) names no plan: the session keeps the one it has (final review, finding 3)
    if (want === null && current && root && !fs.existsSync(path.resolve(root, String(fields.plan).replace(/\\/g, '/')))) return 'unchanged';
    if (gate && !gate()) return 'skipped';
    fields.plan = want;
    if (current) { carryModes(fields, current); fields.handoffPrompt = current.handoffPrompt; }
    return null;
  },
  // ...unless the file says auto-run without compact - an older core's file, corrected now, not at the next Stop (R116)
  modes: ({ p, d, current, upgrade, fields, gate }) => {
    if (!upgrade && current && compactSame(current, p, d) && same(current.autoRun, fields.autoRun) && same(current.scorer, fields.scorer)
      && (current.autoRun !== true || current.fullContext === 'compact')) return 'unchanged';
    if (gate && !gate()) return 'skipped';
    if (current) fields.handoffPrompt = current.handoffPrompt;
    return null;
  },
  changed: (w) => {
    if (!w.fields.plan) planFromHistory(w);
    if (w.current) carryModes(w.fields, w.current);
    return null;
  },
};
// What another hook wrote since the first read is kept: the rename would undo it (R135). `next` comes back with those
// values; a changed autoRun changes fullContext too, so it is rebuilt, the handoff prompt carried so history is not read twice.
const AFTER: Record<string, (w: Writing, next: StatusFile, again: StatusFile) => StatusFile> = {
  // a plan call or a prompt since the first read
  changed: ({ p, d, root, current, fields }, next, again) => {
    const isSwitched = autoRunOf(again) !== next.autoRun;
    const out = isSwitched ? buildStatus(p, { ...fields, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: next.handoffPrompt }, d) : next;
    if (!isSwitched) out.scorer = scoringOf(again);
    if (current && !same(again.plan, current.plan)) out.plan = planField(root, again.plan, d);
    return out;
  },
  // a Stop's handoff prompt or a plan call since the first read
  modes: ({ d, root, current }, next, again) => {
    if (!same(again.handoffPrompt, current ? current.handoffPrompt : null)) next.handoffPrompt = again.handoffPrompt;
    if (!same(again.plan, current ? current.plan : null)) next.plan = planField(root, again.plan, d);
    return next;
  },
  // a prompt's or a Stop's values since the first read
  plan: ({ p, d, fields }, next, again) => {
    if (autoRunOf(again) !== next.autoRun) return buildStatus(p, { ...fields, autoRun: autoRunOf(again), scorer: scoringOf(again), handoffPrompt: again.handoffPrompt }, d);
    next.scorer = scoringOf(again);
    next.handoffPrompt = again.handoffPrompt;
    return next;
  },
};
// A live session's file never reaches the prune age: an unchanged one has its time moved once a day.
function keepFresh(file: string): void {
  try { if (Date.now() - fs.statSync(file).mtimeMs > DAY_MS) { const now = new Date(); fs.utimesSync(file, now, now); } } catch { /* the next Stop */ }
}
function writeDue(w: Writing, when: string): WriteResult {
  const ended = BEFORE[when]?.(w);
  if (ended) return ended;
  const built = buildStatus(w.p, w.fields, w.d);
  if (when === 'changed' && w.current && !w.upgrade && sameButTime(built, w.current)) { keepFresh(w.file); return 'unchanged'; }
  // the Stop and the plan call have nothing to keep where the file was not there at the first read
  const again = when === 'modes' || w.current ? readStatusFile(w.file, w.id) : null;
  writeWhole(w.file, (again && AFTER[when]?.(w, built, again)) || built);
  return 'written';
}

// 'always' writes; 'modes' (UserPromptSubmit) compares autoRun and the scorer first and builds only on a difference;
// 'changed' (Stop) writes when any field but updatedAt differs, carrying the prompt's autoRun and scorer from the file;
// 'plan' (a plan call at PreToolUse, PF1 R28) compares the checked folder with the file's first and carries the rest.
// `gate` (the prompt's stand-down) runs only once a write is due - after the compare, never on an unchanged prompt (R137).
export function writeStatus(payload: unknown, fields?: Fields | null, { when = 'always', deps, gate, on }: WriteOptions = {}): WriteResult {
  const d = depsOf(deps);
  let file: string | null = null;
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
    const given: Fields = { ...(fields && typeof fields === 'object' ? fields : {}) };
    // PF1 D12: every write carries the plan the file holds, checked again; a file from before the key is written once
    // whatever else changed, so it gains the key (R2)
    if (current && !('plan' in given)) given.plan = current.plan;
    const result = writeDue({ p, d, root: rootOf(p, d.env), id, file, current, upgrade: !!current && !('plan' in current), fields: given, gate }, when);
    if (result !== 'written') return result;
    const ms = Math.max(0, d.clock() - t0);
    probeRow(p, { kind: 'status-write', result: ms > SLOW_MS ? 'slow' : 'ok', ms, gateMs }, d);
    return 'written';
  } catch {
    if (file) probeRow(payload, { kind: 'status-write', result: 'failed', ms: Math.max(0, (() => { try { return d.clock() - t0; } catch { return 0; } })()), gateMs }, d);
    return 'skipped';
  }
}
