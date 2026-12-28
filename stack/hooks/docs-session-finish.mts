// docs-session-finish.mts - the Stop ask's readers: the finish ask text, the idle spans, the dead scopes and the capture's own check.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import { docsSessionState } from './docs-session-state.mts';
import type { Docs, AskRow, WarnRow, DeadRow, HookInput, DeadScope, PrefsReader, State, ScopeCache, Hit } from './docs-session-types.mts';
import { createRequire } from 'node:module';
import { FILES_NAMED, IDLE_EDGE_MS, IDLE_GAP_MS, TRANSCRIPT_TAIL } from './docs-session-constants.mts';
import { saveState } from './docs-session-store.mts';
import { askLines, warnLines } from './docs-session-pretool.mts';
const require = createRequire(import.meta.url);
// The warning block leads, the ask block follows - never merged into a single confusing one, and the
// warning never borrows a command from its neighbour, because none of the lines it prints comes from
// askLines. An ask can be discharged with one reply ('docs ok') and ends the turn as far as a reader can
// tell; a warning can never be discharged at all. Printing it after that affordance would let a reader who
// answers the ask stop reading before ever reaching it, so the undischargeable half comes first.
export function finishAsk(docs: Docs, files: string[], asks: AskRow[], warnings: WarnRow[] = [], closing: string[] = [], dead: DeadRow[] = []): string {
  const named = `${files.slice(0, FILES_NAMED).join(', ')}${files.length > FILES_NAMED ? ` and ${files.length - FILES_NAMED} more` : ''}`;
  const parts = [`Docs check: you changed ${named}`];
  if (warnings.length) parts.push('', ...warnLines(files, warnings));
  if (asks.length) parts.push('', ...askLines(docs, files, asks));
  if (dead.length) parts.push('', ...dead.map((d) => `${d.file} ${d.id} - its Scope: \`${d.glob}\` reaches no file since this session's change - ask the user to run /capture-preferences to re-scope ${d.id}`));
  if (closing.length) parts.push('', ...closing);
  return parts.join('\n');
}
// The IDLE spans of this session: gaps of at least 10 minutes between two consecutive transcript rows, when no model
// call and no tool of this session ran. An unclaimed change whose file was last written well inside one was made
// outside the session - the user's own edit in an IDE during a break (audit 2026-10-11 SD09, session 5e550018: 'you
// changed Directory.Build.props' for a version bump made in a 4h33m gap). The newest TRANSCRIPT_TAIL of the transcript is read; a
// file written within 30s of either edge, or with no transcript, stays the session's.
function idleSpans(transcriptPath: string): [number, number][] {
  try {
    const size = fs.statSync(transcriptPath).size;
    const from = Math.max(0, size - TRANSCRIPT_TAIL);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(size - from);
    try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
    const times: number[] = [];
    for (const m of buf.toString('utf8').matchAll(/"timestamp"\s*:\s*"([^"]+)"/g)) { const t = Date.parse((m[1] as string)); if (Number.isFinite(t)) times.push(t); }
    times.sort((a, b) => a - b);
    const spans: [number, number][] = [];
    for (let i = 1; i < times.length; i++) if ((times[i] as number) - (times[i - 1] as number) >= IDLE_GAP_MS) spans.push([(times[i - 1] as number) + IDLE_EDGE_MS, (times[i] as number) - IDLE_EDGE_MS]);
    return spans;
  } catch { return []; }
}
export function changedWhileIdle(root: string, files: string[], transcriptPath: string | undefined): Set<string> {
  const spans = transcriptPath ? idleSpans(transcriptPath) : [];
  if (!spans.length) return new Set();
  const out = new Set<string>();
  for (const f of files) {
    let t;
    try { t = fs.statSync(path.join(root, f)).mtimeMs; } catch { continue; }
    if (spans.some(([a, b]) => t > a && t < b)) out.add(f);
  }
  return out;
}
// Work this session launched that is still out at Stop, from the harness's own registry - the Stop payload's
// `background_tasks` (code.claude.com/docs/en/hooks, 'Stop input': empty when nothing is in flight; the stop contract
// reads the same field). Any unsettled entry counts: a watch that resumes the build is a pause the ask waits out. No
// registry in the payload (an older Claude Code) reads as none, the old behaviour.
const SETTLED_STATUS = /^(?:completed?|done|failed|killed|stopped|cancell?ed|error|finished)$/i;
export const liveBackgroundWork = (input: HookInput): boolean => input.hook_event_name === 'Stop' && Array.isArray(input.background_tasks)
  && input.background_tasks.some((t) => t && typeof t === 'object' && !SETTLED_STATUS.test(String(t.status || '')));
// A code or architecture preference entry whose Scope: reaches no file (D4 of the docs-watch spec): the capture's own
// reader decides (deadScopes of the capture-preferences skill, loaded below). The user's words are never rewritten - the
// close names the entry. No copy, a throw or no row adds nothing.
export function deadScopeRows(root: string): DeadScope[] {
  deadScopeRows.load();
  if (!docsSessionState.prefsReader || typeof docsSessionState.prefsReader.deadScopes !== 'function' || typeof docsSessionState.prefsReader.scopeOf !== 'function') return [];
  try {
    // The vanished file is matched by the reader that found the Scope: dead, so every spelling it reads (a folder, a
    // bare path, a file-name glob, a rooted glob) is judged one way (final review I2).
    const rows = docsSessionState.deadFromWitnesses || docsSessionState.prefsReader.deadScopes(root).map((r) => ({ file: path.basename(String((r.doc && r.doc.file) || '')), id: r.id, glob: r.glob }));
    return rows.map((r) => ({ ...r, part: (docsSessionState.prefsReader as PrefsReader).scopeOf(r.glob)[0] }))
      .filter((r) => r.part && typeof r.part.test === 'function')
      .map(({ part, ...r }) => ({ ...r, matches: (part as { test: (file: string) => boolean }).test }));
  } catch { return []; }
}
deadScopeRows.load = () => {
  if (docsSessionState.prefsReader === undefined) {
    try { docsSessionState.prefsReader = require(path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'scripts', 'preferences-command.mts')) as PrefsReader; } catch { docsSessionState.prefsReader = null; }
  }
};
// Whether a Scope: may be dead, without listing the tree on every Stop (R081): the reader names one file each live Scope
// reaches, and while the docs keep their times and each of those files still exists, no live Scope can have died since,
// so the last count stands. A dead one can only revive (a new file), which costs a diff, never a missed name. An older
// capture copy with no witness reader takes the old read.
export function scopesMayBeDead(root: string, state: State, sessionId: string | undefined): boolean {
  deadScopeRows.load();
  if (!docsSessionState.prefsReader || typeof docsSessionState.prefsReader.scopeWitnesses !== 'function' || typeof docsSessionState.prefsReader.scopeDocsKey !== 'function') return deadScopeRows(root).length > 0;
  try {
    const key = docsSessionState.prefsReader.scopeDocsKey(root);
    const c = state.scopes;
    if (c && c.key === key && Array.isArray(c.witnesses) && c.witnesses.every((f) => fs.existsSync(path.join(root, f)))) return c.dead > 0;
    const w = docsSessionState.prefsReader.scopeWitnesses(root);
    docsSessionState.deadFromWitnesses = w.filter((x) => !x.witness).map((x) => ({ file: x.file, id: x.id, glob: x.glob }));
    state.scopes = { key, dead: docsSessionState.deadFromWitnesses.length, witnesses: (([...new Set(w.map((x) => x.witness).filter(Boolean))]) as string[]) };
    saveState(sessionId, state);
    return (state.scopes as ScopeCache).dead > 0;
  } catch { return false; }
}
// A recomputed hit the capture already saw: its domain's watch.json was written after this session started and after
// every file the hit names last changed (a deleted file has no time, so it keeps the hit). A quality loop recomputes the
// assessment at its stop, after its fixes, so those fixes are not asked again; a fix made after the recompute is.
export function captureSaw(root: string, docs: Docs, h: Hit, startedAt: number): boolean {
  let w;
  try { w = fs.statSync(path.join(docs.domainDir(h.domain), 'watch.json')).mtimeMs; } catch { return false; }
  if (!(w >= (startedAt + 1) * 1000)) return false;
  return h.files.every((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs <= w; } catch { return false; } });
}
