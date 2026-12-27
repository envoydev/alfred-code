// the receipt, the ledgers and the guard-block ledger.

import fs from 'node:fs';
import path from 'node:path';
import { INSTRUMENT_NOTE, LEDGER_DATA_DIRS, RUN_DECISIONS, SHELL_PROBES } from './constants.mts';
import { pad, rpad } from './format.mts';
import { newCorrection, newRationalization, tallyRationalization } from './probes.mts';
import type { BlockLedger, Dict, Evidence, EvidenceRow, HookBlockStat, LedgerKind, LedgerRef, LedgerRow, RunTally } from './types.mts';
import { relPosix } from '../core/paths.mts';

// THE COLLECTOR'S RECEIPT (scripts/collect-session.js): `collected.json` beside the transcript, one row per store the
// collector looked for, its `count` the store's rows, else its files. A later row of the same id is a file that store
// withheld (denied, capped), counted into the first row's why. Null when there is none - a bundle from before the
// collector; `error` when it cannot be read. `receipt` (--receipt) names another file: the no-consent shape analyzes a
// <tmp> copy whose own receipt says the text was copied, while the bundle's says it was withheld (R164) - a named
// file that is not there is `missing`, never the copy beside the transcript.
export function readEvidence(transcript: string, receipt?: string | null): Evidence | null {
  let text: string;
  try { text = fs.readFileSync(receipt ? path.resolve(receipt) : path.join(path.dirname(path.resolve(transcript)), 'collected.json'), 'utf8'); }
  catch { return receipt ? { rows: [], collectedAt: null, error: 'missing', file: receipt } : null; }
  let rc: { stores?: { id?: unknown; status?: unknown; rows?: unknown; files?: unknown; why?: unknown }[]; collectedAt?: string } | null;
  try { rc = JSON.parse(text); } catch { rc = null; }
  if (!rc || !Array.isArray(rc.stores)) return { rows: [], collectedAt: null, error: 'unreadable' };
  const rows: EvidenceRow[] = [];
  const withheld = new Map<string, Map<unknown, number>>();
  for (const s of rc.stores) {
    if (!s || typeof s.id !== 'string') continue;
    if (!rows.some((r) => r.id === s.id)) {
      rows.push({ id: s.id, status: String(s.status || '?'), count: s.rows !== undefined ? s.rows : s.files !== undefined ? s.files : '', why: s.why ? String(s.why) : '' });
      continue;
    }
    const w = withheld.get(s.id) || new Map<unknown, number>();
    w.set(s.status, (w.get(s.status) || 0) + 1);
    withheld.set(s.id, w);
  }
  for (const r of rows) {
    const w = withheld.get(r.id);
    if (w) r.why = [r.why, [...w].map(([status, n]) => `${n} ${status}`).join(', ')].filter(Boolean).join('; ');
  }
  return { rows, collectedAt: rc.collectedAt || null };
}
// The receipt's totals, the numbers an author quotes first: '<n> stores, <f> found, <a> absent'.
export function evidenceTotals(evidence: Evidence): string {
  const absent = evidence.rows.filter((r) => r.status === 'absent').length;
  return `${evidence.rows.length} stores, ${evidence.rows.length - absent} found, ${absent} absent`;
}
// The lines the full report prints; with no receipt beside the transcript (a native transcript, or a bundle older than
// the collector) the one line saying the stores beyond the transcript are unknown.
export function evidenceLines(evidence: Evidence | null | undefined): string[] {
  if (!evidence) return ['no collected.json beside the transcript - stores beyond the transcript are unknown'];
  if (evidence.error === 'missing') return [`--receipt ${evidence.file} not found - stores beyond the transcript are unknown`];
  if (evidence.error) return ['collected.json unreadable - stores beyond the transcript are unknown'];
  return [`collected ${evidence.collectedAt || '?'} - ${evidenceTotals(evidence)}`, ...evidence.rows.map((r) => `${pad(r.id, 26)} ${pad(r.status, 10)} ${rpad(String(r.count), 6)} ${r.why}`)];
}
// A session's ledger where the bundle keeps it: the copy beside the transcript (`tool-usage-<sid>.jsonl`,
// `hook-blocks-<sid>.jsonl`), then the collector's `data/statistics/` copy. Null when neither is there.
export function defaultLedger(transcript: string, kind: LedgerKind): LedgerRef | null {
  const file = path.resolve(transcript);
  const sid = path.basename(file, '.jsonl');
  const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const beside = path.join(path.dirname(file), `${kind}-${sid}.jsonl`);
  if (isFile(beside)) return { file: beside, from: 'beside the transcript' };
  const data = path.join(path.dirname(file), 'data', 'statistics', LEDGER_DATA_DIRS[kind], `${sid}.jsonl`);
  return isFile(data) ? { file: data, from: 'data/' } : null;
}
// `tool-usage: <file> (<from>); hook-blocks: ...` - a flag's value as typed, a default relative to the transcript.
export function ledgersText(ledgers: Dict<LedgerRef | null>, dir: string): string {
  return Object.entries(ledgers).map(([kind, l]) => `${kind}: ${!l ? (kind === 'tool-usage' ? `none found (${INSTRUMENT_NOTE})` : 'none found')
    : `${l.from === 'flag' ? l.file : relPosix(dir, l.file)} (${l.from})`}`).join('; ');
}
function tallyRun(out: BlockLedger, row: LedgerRow, sessionId: string | null | undefined): void {
  const run = row.run ? String(row.run) : `session:${sessionId || 'nosession'}`;
  const byRun: Dict<RunTally> = out.byRun || (out.byRun = Object.create(null)); // a run id is untrusted text: no prototype to collide with
  const t = byRun[run] || (byRun[run] = { ask: 0, park: 0, deny: 0, unknown: 0 });
  const decision = row.decision;
  if (RUN_DECISIONS.includes(decision ?? '') && (decision === 'ask' || decision === 'park' || decision === 'deny')) { t[decision] += 1; out.decisionRows = (out.decisionRows || 0) + 1; } else t.unknown += 1;
}
// One line per run, after the per-hook table; none for a ledger with no decision column (its output stays as it was).
export function runLines(l: BlockLedger | null | undefined): { run: string; text: string }[] {
  if (!l || !l.decisionRows || !l.byRun) return [];
  return Object.entries(l.byRun).map(([run, t]) => ({ run, text: `${t.ask} prompt(s), ${t.park} parked, ${t.deny} denied${t.unknown ? `, ${t.unknown} unknown` : ''}` }));
}

// The hook-block ledger: which GUARD fired. The transcript shows a denied tool call, never which hook denied it; the
// guards append one row per block to <data root>/statistics/hook-blocks/<session>.jsonl. A block costs the denial text
// plus the retried turn, so the count IS the cost signal. A directory holds every session's file, so it is narrowed to
// this session's own and, when that is absent, to nothing at all - a neighbour's rows are not this session's. A file
// passed directly is read as given.
export function readBlockLedger(target: string | null | undefined, sessionId: string | null | undefined, transcript?: string | null): BlockLedger {
  // `given` is true for a ledger that was read, where no row is a measured zero, and false where none was passed or none
  // could be read, which is no measurement at all.
  const out: BlockLedger = { rows: 0, byHook: {}, firstTs: null, lastTs: null, rowTs: [], given: !!target };
  if (!target) return out;
  const unread = (file: string): BlockLedger => { out.given = false; out.missing = `no ledger could be read at ${file}`; return out; };
  let files: string[] = [];
  try {
    if (fs.statSync(target).isDirectory()) {
      // The docs root's `hook-blocks/` folder names a ledger `<sid>.jsonl`; a session bundle keeps it beside the transcript
      // as `hook-blocks-<sid>.jsonl`. Reading only the first gave a bundle folder a silent measured zero (audit
      // 2026-10-10, 5e550060: '0 whole-file denial(s)' over a ledger holding 4) - now neither found says so.
      // In a bundle `<sid>.jsonl` is the transcript itself, never its ledger.
      const self = transcript ? path.resolve(transcript) : null;
      const own = sessionId ? [`hook-blocks-${sessionId}.jsonl`, `${sessionId}.jsonl`].map((n) => path.join(target, n)).find((f) => fs.existsSync(f) && path.resolve(f) !== self) : null;
      files = own ? [own] : [];
      if (!own) { out.given = false; out.missing = `no ledger file for ${sessionId || 'this session'} in ${target}`; }
    } else {
      files = [target];
    }
  } catch { return unread(target); }
  // Read whole and synchronously, unlike a transcript: a ledger is one short row per block.
  for (const f of files) {
    let lines: string[] = [];
    try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { return unread(f); }
    for (const line of lines) {
      if (!line.trim()) continue;
      let o: LedgerRow;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.hook) continue;
      // A row carrying a `mode` is a MEASUREMENT, not a block: the fork-liveness probe and the stop
      // hook's tool-ended skip both log and deny nothing.
      if (o.mode) {
        out.probes = (out.probes || 0) + 1; out.probeKinds = out.probeKinds || {}; out.probeKinds[o.kind || o.mode] = (out.probeKinds[o.kind || o.mode] || 0) + 1;
        if (o.mode === 'probe' && o.kind === 'done-gate' && o.detail) (out.doneGateRows || (out.doneGateRows = [])).push({ ...o.detail, ts: o.ts || null });
        if (o.mode === 'probe' && o.kind === 'root-cause' && o.detail) (out.rootCauseRows || (out.rootCauseRows = [])).push(o.detail);
        if (o.mode === 'probe' && o.kind === 'correction') { const c = out.correction || (out.correction = newCorrection()); c.turns += 1; if (o.injected === true) c.injected += 1; }
        if (o.mode === 'probe' && o.kind === 'rationalization') tallyRationalization(out.rationalization || (out.rationalization = newRationalization()), o.detail || {});
        // The shell guards' notes; a row from before `kind` names its kind in `detail.branch`. A kind SHELL_PROBES no
        // longer lists (the symbol-grep probe, removed in complexity stage 1) is skipped.
        const sk = o.mode === 'probe' ? o.kind || (o.detail && o.detail.branch) : null;
        if (sk && Object.hasOwn(SHELL_PROBES, sk)) {
          const sp: Dict<{ rows: number }> = out.shellProbes || (out.shellProbes = {});
          (sp[sk] || (sp[sk] = { rows: 0 })).rows += 1;
        }
        continue;
      }
      out.rows += 1;
      tallyRun(out, o, sessionId);
      if (o.ts) out.rowTs.push({ ts: Date.parse(o.ts), hook: o.hook });
      const e: HookBlockStat = out.byHook[o.hook] || (out.byHook[o.hook] = { blocks: 0, reasons: new Map(), events: new Set(), tools: new Set() });
      e.blocks += 1;
      // Who was blocked (audit 2026-10-10 C07, 5e550039): the block row carries `agent` - a seat's id, or null for the
      // main session. A row from before the field has none, and is counted apart, never guessed.
      if (Object.hasOwn(o, 'agent')) { if (o.agent) { out.seatRows = (out.seatRows || 0) + 1; e.seat = (e.seat || 0) + 1; } else out.mainRows = (out.mainRows || 0) + 1; }
      if (o.event) e.events.add(o.event);
      if (o.tool) e.tools.add(o.tool);   // rows from before the column exist without it - the cell stays empty
      // Keyed by REASON, which carries the file the denial named - two blocks on two different
      // files are two causes, and a table showing only the top one invited exactly that conflation
      // (measured: a report asserted one shared cause across three rows, one of which named a
      // different file and a real credential). The guard's own branch tag rides along when it set
      // one, so a hook with several branches says which fired.
      const r = String(o.reason || '').slice(0, 90);
      const branch = o.detail && o.detail.branch ? String(o.detail.branch) : '';
      const key = branch ? `[${branch}] ${r}` : r;
      e.reasons.set(key, (e.reasons.get(key) || 0) + 1);
      if (o.ts) {
        if (!out.firstTs || o.ts < out.firstTs) out.firstTs = o.ts;
        if (!out.lastTs || o.ts > out.lastTs) out.lastTs = o.ts;
      }
    }
  }

  return out;
}
