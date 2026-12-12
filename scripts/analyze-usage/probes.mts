// the done-gate, root-cause, correction and rationalization probes.

import fs from 'node:fs';
import path from 'node:path';
import * as shellWritesLib from '../../stack/hooks/shell-writes.mts';
import { isShellTool } from './classify-checks.mts';
import { DONE_GATE_SKILL_RE, EXPECTS_RED_RE, FIX_EDIT_TOOL_RE, FIX_SHELL_WHAT_RE, FIX_SKIP_RE, ROOT_CAUSE_SKILL_RE, TEMP_PATH_RE, TEST_FIRST_SKILL_RE } from './constants.mts';
import { startFolderOf } from './inventory-disk.mts';
import { sessionTranscriptFiles, toolSequence } from './transcript-io.mts';
import type { BlockLedger, Correction, Dict, DoneGate, DoneGateRow, LedgerDetail, Probes, Rationalization, RootCause, SeqStep, ToolInput } from './types.mts';

// ---------- the two method-skill probes (log-only since 2026-09-25) ----------
// guard-stop-contract.js writes where `habits-done-gate` and `habits-root-cause` were
// NEEDED, and never holds or injects: the misses are counted here instead. A done-gate row is a claim
// over a turn's source edit; its unrun rows split EXCLUSIVELY by the user's two named exceptions
// first - a rule against running tests, a project with no tests found - then by whether the skill was
// loaded that turn, then by whether the session loaded it in an EARLIER turn (the main transcript's
// successful Skill calls, before the row). The rest are the misses.
export const newDoneGate = (): DoneGate => ({ claims: 0, ran: 0, unrun: 0, byRule: 0, noTests: 0, skillLoaded: 0, inContext: 0, missed: 0 });
export function tallyDoneGate(t: DoneGate, d: DoneGateRow, loadedBefore: (ts: string | null) => boolean): void {
  t.claims += 1;
  if (d.outcome === 'ran') { t.ran += 1; return; }
  t.unrun += 1;
  if (d.rule) t.byRule += 1;
  else if (d.tests === 'none-found') t.noTests += 1;
  else if (d.skill) t.skillLoaded += 1;
  else if (loadedBefore(d.ts)) t.inContext += 1;
  else t.missed += 1;
}
export const doneGateLine = (t: DoneGate): string => `DONE GATE (probe): ${t.claims} done claim(s) over an edit - ${t.ran} ran after the edit, ${t.unrun} unrun: `
  + `${t.byRule} excused by a rule, ${t.noTests} with no tests found, ${t.skillLoaded} with the skill loaded, ${t.inContext} with it loaded earlier, ${t.missed} MISSED`;
export const addCounts = (sum: Dict<number>, add: Dict<number>): void => { for (const n of Object.keys(sum)) sum[n] = (sum[n] ?? 0) + (add[n] || 0); };
export const newProbes = (): Probes => ({ doneGate: newDoneGate(), rootCause: newRootCause(), correction: newCorrection(), rationalization: newRationalization() });
export const probeLines = (p: Probes): string[] => [
  p.doneGate.claims ? doneGateLine(p.doneGate) : null,
  p.rootCause.streaks || p.rootCause.intended || p.rootCause.testFirstRed ? rootCauseLine(p.rootCause) : null,
  p.correction.turns ? correctionLine(p.correction) : null,
  p.rationalization.closes ? rationalizationLine(p.rationalization) : null,
].filter((l): l is string => l !== null);

// A root-cause row is the first red build or test run of a streak. The ledger cannot know what came
// next, so the transcript answers it: the run's tool_use_id is found in the session's own transcripts
// (the main one and every subagent's), and what follows it in that actor's file decides - the skill
// loaded before the next fix, or already in context (loaded earlier in the same file, or preloaded by
// the seat's own definition), or loaded only after a fix, or a fix with no load at all (MISSED), or
// no fix after the red run. A fix is a file-tool edit or a shell write to a non-prose file inside the
// session's own cwd (the row's `cwd`; a relative path is inside it, resolved through the command's own
// `cd`s) - a write anywhere else is scratch, and a target behind a variable is not judged. A row with no
// cwd falls back to reading a temp-dir path as scratch. A call whose result is an error - a denied edit,
// a failed Skill load - changed nothing and loaded nothing. A red run the test-first method meant is no
// streak: with that method in context (loaded earlier in the file, or preloaded by the seat) and a call
// description that expects red ('expecting the new test red', 'expecting it to fail'), it is counted as
// intended red, outside the streaks (audit 2026-10-10, session 5e550067: 2 such runs read as streaks).
const newRootCause = () => ({ streaks: 0, beforeFix: 0, inContext: 0, preloaded: 0, afterFix: 0, missed: 0, noFix: 0, unmatched: 0, intended: 0, testFirstRed: 0 });
function fixPath(f: unknown, cwd: string | null | undefined): boolean {
  if (typeof f !== 'string' || !f || FIX_SKIP_RE.test(f) || f.startsWith('/dev/')) return false;
  if (!path.isAbsolute(f)) return true;
  if (!cwd) return !TEMP_PATH_RE.test(f);
  const rel = path.relative(cwd, f);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function isFix(name: string, input: ToolInput, cwd: string | null | undefined): boolean {
  if (FIX_EDIT_TOOL_RE.test(name)) return fixPath(input.file_path || input.notebook_path, cwd);
  if (!isShellTool(name)) return false;
  const sw = shellWritesLib;
  try {
    const scan = sw.scanShell(String(input.command || ''));
    return scan.targets.some((t) => {
      if (!FIX_SHELL_WHAT_RE.test(t.what)) return false;
      const raw = scan.expandVars ? scan.expandVars(String(t.raw || '')) : String(t.raw || '');
      if (sw.isVar(raw) || /[$`]/.test(raw) || raw.startsWith('~')) return false;
      if (path.isAbsolute(raw)) return fixPath(raw, cwd);
      // With a known cwd, no anchor means a cd it cannot follow - never guess; with none, no cd at all.
      const base = sw.anchorAt(scan.cds, t.index, cwd || null);
      if (base) return fixPath(path.resolve(base, raw), cwd);
      return cwd ? false : fixPath(raw, cwd);
    });
  } catch { return false; }
}
const preloadCache = new Map<string, boolean>();
// `root`: the project the session ran in (W2), whose own .claude/agents is read after the stack's.
function seatPreloads(agentType: unknown, skillRe: RegExp = ROOT_CAUSE_SKILL_RE, root = process.cwd()): boolean {
  const name = String(agentType || '').replace(/^.*:/, '');
  if (!name) return false;
  const key = `${name}\0${skillRe.source}\0${root}`;
  if (!preloadCache.has(key)) {
    let hit = false;
    for (const f of [path.join(import.meta.dirname, '..', '..', 'stack', 'agents', `${name}.md`), path.join(root, '.claude', 'agents', name, `${name}.md`), path.join(root, '.claude', 'agents', `${name}.md`)]) {
      try {
        const fm = (fs.readFileSync(f, 'utf8').match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
        const skills = (fm.match(/^skills:\s*\n((?:\s+-\s+.*\n?)+)/m) || [])[1] || '';
        if (skills.split('\n').some((l) => skillRe.test(l.replace(/^\s*-\s*/, '').trim()))) { hit = true; break; }
      } catch { /* not this home */ }
    }
    preloadCache.set(key, hit);
  }
  return preloadCache.get(key) ?? false;
}
function resolveRootCause(details: LedgerDetail[], files: string[], root = process.cwd()): RootCause {
  const t = newRootCause();
  if (!details || !details.length) return t;
  const seqs = files.map(toolSequence);
  const isLoad = (st: SeqStep): boolean => !st.error && st.name === 'Skill' && ROOT_CAUSE_SKILL_RE.test(String(st.input.skill || ''));
  const isTestFirst = (st: SeqStep): boolean => !st.error && st.name === 'Skill' && TEST_FIRST_SKILL_RE.test(String(st.input.skill || ''));
  for (const d of details) {
    let seq: SeqStep[] | null = null;
    let at = -1;
    for (const sq of seqs) { at = d.tool_use_id ? sq.findIndex((st) => st.id === d.tool_use_id) : -1; if (at >= 0) { seq = sq; break; } }
    if (seq && EXPECTS_RED_RE.test(String(seq[at]?.input.description || ''))
      && (seq.slice(0, at).some(isTestFirst) || seatPreloads(d.agent_type, TEST_FIRST_SKILL_RE, root))) { t.intended += 1; continue; }
    t.streaks += 1;
    if (!seq) { t.unmatched += 1; continue; }
    if (seq.slice(0, at).some(isLoad)) { t.inContext += 1; continue; }
    if (seatPreloads(d.agent_type, ROOT_CAUSE_SKILL_RE, root)) { t.preloaded += 1; continue; }
    const rest = seq.slice(at + 1);
    const load = rest.findIndex(isLoad);
    const fix = rest.findIndex((st) => !st.error && isFix(st.name, st.input, st.cwd));
    if (load >= 0 && (fix < 0 || load < fix)) t.beforeFix += 1;
    else if (fix >= 0) { if (load >= 0) t.afterFix += 1; else t.missed += 1; }
    else t.noFix += 1;
  }
  return t;
}
// The main-session / seat split of a block total; rows written before the `agent` field are named as such.
export const blockSplit = (l: BlockLedger): string => {
  const main = l.mainRows || 0, seat = l.seatRows || 0, old = l.rows - main - seat;
  if (!main && !seat) return '';
  return ` (${main} main session, ${seat} seat${old ? `, ${old} from rows with no agent field` : ''})`;
};
export const rootCauseLine = (t: RootCause): string => `ROOT CAUSE (probe): ${t.streaks} red streak(s) - ${t.beforeFix} loaded before the fix, ${t.inContext} already in context, `
  + `${t.preloaded} preloaded by the seat, ${t.afterFix} loaded after the fix, ${t.missed} MISSED, ${t.noFix} with no fix after, ${t.unmatched} unmatched`
  + (t.intended ? `; ${t.intended} intended red (expected red after habits-test-first, not counted)` : '')
  + (t.testFirstRed ? `; ${t.testFirstRed} test-first red run(s) logged apart (test-first-red rows, not streaks)` : '');
// The correction probe (communication-reminder.js, log-only unless ALFRED_CODE_CORRECTION_NUDGE=inject):
// one row per correction turn. Whether it was then SAVED is the scorecard's corrections-saved row,
// read from the transcript with the same test.
export const newCorrection = (): Correction => ({ turns: 0, injected: 0 });
export const correctionLine = (t: Correction): string => `CORRECTION NUDGE (probe): ${t.turns} correction turn(s) - ${t.injected} with the save line injected, ${t.turns - t.injected} logged only`;

// The rationalization probe (guard-stop-contract.js, log-only): a close dismissing a failure in a turn
// that had one to dismiss. Split two ways - by the evidence (a red run first, then a skipped test, then
// an added skip marker) and by what the phrase claims - so the rate of each is its own number.
export const newRationalization = (): Rationalization => ({ closes: 0, red: 0, skipped: 0, skipEdit: 0, preExisting: 0, unrelated: 0, flaky: 0, deferred: 0 });
export function tallyRationalization(t: Rationalization, d: LedgerDetail): void {
  t.closes += 1;
  if (d.evidence === 'red') t.red += 1; else if (d.evidence === 'skipped') t.skipped += 1; else t.skipEdit += 1;
  const p = String(d.phrase || '');
  if (/pre[- ]?existing/i.test(p)) t.preExisting += 1;
  else if (/unrelated|caused by|related to|introduced by|\bfrom (?:my|this|the|our)\b/i.test(p)) t.unrelated += 1;
  else if (/flak|transient|intermittent/i.test(p)) t.flaky += 1;
  else t.deferred += 1;
}
export const rationalizationLine = (t: Rationalization): string => `RATIONALIZATION (probe): ${t.closes} close(s) dismissing a failure - ${t.red} after a red run, ${t.skipped} after a skipped test, ${t.skipEdit} after an added skip marker; `
  + `${t.preExisting} pre-existing, ${t.unrelated} unrelated to the change, ${t.flaky} flaky or transient, ${t.deferred} deferred`;

// Resolves a session's probe rows in place; the raw rows never reach a report.
export function finishProbes(ledger: BlockLedger, sessionFile: string): BlockLedger {
  if (ledger && ledger.doneGateRows) {
    // The done-gate probe is a main-session Stop row, so the main transcript holds any earlier load.
    const loads = toolSequence(sessionFile).filter((st) => !st.error && st.name === 'Skill' && DONE_GATE_SKILL_RE.test(String(st.input.skill || '')))
      .map((st) => Date.parse(st.ts ?? '')).filter((n) => !Number.isNaN(n));
    const loadedBefore = (ts: string | null): boolean => { const at = Date.parse(ts ?? ''); return !Number.isNaN(at) && loads.some((n) => n < at); };
    ledger.doneGate = newDoneGate();
    for (const d of ledger.doneGateRows) tallyDoneGate(ledger.doneGate, d, loadedBefore);
    delete ledger.doneGateRows;
  }
  // A red-first run the test-first method meant is logged apart as `test-first-red` (guard-stop-contract.js) and never
  // reaches the streak rows; its count rides the ROOT CAUSE line, so a low MISSED is read beside it (audit 2026-10-10 C16).
  const testFirstRed = ledger && ledger.probeKinds ? ledger.probeKinds['test-first-red'] || 0 : 0;
  if (ledger && (ledger.rootCauseRows || testFirstRed)) {
    // W2: the seat files of the folder the session was started in; the run's own for a transcript with no cwd row.
    ledger.rootCause = resolveRootCause(ledger.rootCauseRows || [], sessionTranscriptFiles(sessionFile), startFolderOf(sessionFile) || process.cwd());
    ledger.rootCause.testFirstRed = testFirstRed;
    delete ledger.rootCauseRows;
  }
  return ledger;
}
