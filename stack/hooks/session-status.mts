// session-status.mts - the session status file (2026-10-29): what the stack does at a full context, published per main
// session for session-inspector at <project root>/.alfred/state/sessions/status/<session id>.json, schema 1 (the data
// root's own .gitignore keeps it out of git; through 3.12.1 it was <root>/.claude/session-inspector/status/). A public
// contract: a field is never renamed, dropped or retyped, only added. No stdin and no process of its own -
// history-session.js calls it at SessionStart and Stop, communication-reminder.js at UserPromptSubmit, guard-fresh-session-start.js
// at a plan call, each inside a try.
// Fail-open: nothing here throws, and a failed write leaves no half-written file.
import fs from 'node:fs';
import path from 'node:path';
import { depsOf, legacyStatusDir, linkedState, objectOf, readList, rootOf, statusFolder } from './session-status-base.mts';
import { buildStatus, modesLine, scoringField } from './session-status-build.mts';
import { ID_RE, MODES_SOURCES, PRUNE_MS, PRUNE_NAME, SWEEP_ROOT_MIN_AGE_MS } from './session-status-constants.mts';
import { readerOn } from './session-status-managed.mts';
import { isFolder, removeStatus } from './session-status-remove.mts';
import type { Deps, DepsInput, Gate, HistoryEntry, Payload, WriteResult } from './session-status-types.mts';
import { msSince, probeRow, readStatusFile, statusFile, writeStatus } from './session-status-write.mts';
// The module's face: its callers and the tests name session-status.mts, whichever file holds the part.
export { FIELDS, PRUNE_MS, EXCLUDE_COMMENT, SWEEP_ROOT_MIN_AGE_MS } from './session-status-constants.mts';
export { rootOf, statusFolder, linkedState } from './session-status-base.mts';
export { buildStatus, handoffPrompt, modesLine, planField } from './session-status-build.mts';
export { registrySettings, managedPlugins, enabledPluginKeys, readerOn } from './session-status-managed.mts';
export { removeStatus } from './session-status-remove.mts';
export { writeStatus } from './session-status-write.mts';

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

// Who is there, for the same line: '' where the prelude is absent or cannot read it, which names no form.
const presenceOfStart = (d: Deps, p: Payload): string => { try { return d.prelude && d.prelude.presenceOf ? d.prelude.presenceOf(p, d.env) : ''; } catch { return ''; } };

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
    if (MODES_SOURCES.includes(p.source)) line = modesLine({ ...(readStatusFile(statusFile(p, d, on) || '', String(p.session_id))
      || buildStatus(p, { entry, handoffPrompt: null }, d)), guardLevel: guardLevelOf(d), presence: presenceOfStart(d, p) });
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
