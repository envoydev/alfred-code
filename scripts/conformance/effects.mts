// The one file of the conformance scorer that reads the disk: a session's bundle, the claims, a claim's fixtures and the lines the claims cite.
import fs from 'node:fs';
import path from 'node:path';
import * as sc from '../skill-comply.mts';
import { resolveClaims } from './claims.mts';
import { CLAIMS_FILE, FIXTURES, ROOT, STATE_SOURCES } from './constants.mts';
import type { Bundle, BundleState, CitedClaim, Claim, Run, Seat, StateRow, StateSource } from './types.mts';
import { isDirectory, isFile } from '../core/disk-reads.mts';

const toMs = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(n) ? n : null; };

// One session as a run leaves it: `<sid>.jsonl`, its seats under `<sid>/subagents/`, and the data root's state - each
// source null (with the path it was looked for at in `missing`) when absent or unreadable, else its rows.
interface LoadedBundle extends Bundle { sid: string; session: { main: Run; seats: Seat[] }; state: BundleState }
export function loadBundle(transcript: string, { dataRoot, hookBlocks }: { dataRoot?: string | null; hookBlocks?: string } = {}): LoadedBundle {
  const file = path.resolve(transcript);
  const dir = path.dirname(file);
  const sid = path.basename(file).replace(/\.jsonl$/, '');
  const main: Run = sc.parseTranscript(fs.readFileSync(file, 'utf8'));
  // A bundle keeps the seats beside the transcript, as analyze-usage's analyzeSubagents already reads them.
  const seatDir = isDirectory(path.join(dir, sid, 'subagents')) ? path.join(dir, sid, 'subagents') : path.join(dir, 'subagents');
  const seats = (isDirectory(seatDir) ? fs.readdirSync(seatDir) : []).filter((n) => /^agent-.+\.jsonl$/.test(n)).sort().map((n) => {
    let agentType: string | null = null;
    try { agentType = JSON.parse(fs.readFileSync(path.join(seatDir, n.replace(/\.jsonl$/, '.meta.json')), 'utf8')).agentType || null; } catch { /* no meta: an unnamed seat */ }
    return { agentType, run: sc.parseTranscript(fs.readFileSync(path.join(seatDir, n), 'utf8'), { sidechain: true }) };
  });
  const root = dataRoot !== undefined ? (dataRoot ? path.resolve(dataRoot) : null) : (isDirectory(path.join(dir, 'data')) ? path.join(dir, 'data') : null);
  const rel = (src: StateSource): string => STATE_SOURCES[src].replace('<sid>', sid);
  const at = (src: StateSource): string | null => (root ? path.join(root, ...rel(src).split('/').filter(Boolean)) : null);
  const missing: Record<string, string> = {};
  const absent = (src: StateSource, why = ''): null => { missing[src] = `${src === 'ledger' && hookBlocks ? path.resolve(hookBlocks) : rel(src)}${why}`; return null; };

  const history: StateRow[] | null = (() => {
    const p = at('history');
    if (!p || !isFile(p)) return absent('history');
    let rec: { rulings?: unknown } | null | undefined;
    try { rec = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return absent('history', ' (unreadable)'); }
    if (!rec || !Array.isArray(rec.rulings)) return absent('history');   // an older writer kept no rulings
    return rec.rulings.filter((r) => r && typeof r === 'object').map((r) => ({ ts: toMs(r.ts), question: r.question, answer: r.answer }));
  })();
  const scoring: StateRow[] | null = (() => {
    const p = at('scoring');
    if (!p || !isDirectory(p)) return absent('scoring');
    const rows: StateRow[] = [];
    for (const slug of fs.readdirSync(p).sort()) {
      const log = path.join(p, slug, 'rounds.log');
      if (!isFile(log)) continue;
      const ts = fs.statSync(log).mtimeMs;
      for (const line of fs.readFileSync(log, 'utf8').split('\n')) if (line.trim()) rows.push({ slug, line: line.trim(), ts });
    }
    return rows;
  })();
  const ledger: StateRow[] | null = (() => {
    // A --hook-blocks folder names the ledger as the analyzer's readBlockLedger does: a bundle keeps it beside the
    // transcript as hook-blocks-<sid>.jsonl, the docs root as <sid>.jsonl - which in a bundle is the transcript itself.
    const p = hookBlocks
      ? (isDirectory(hookBlocks) ? [`hook-blocks-${sid}.jsonl`, `${sid}.jsonl`].map((n) => path.resolve(hookBlocks, n)).find((f) => isFile(f) && f !== file) : path.resolve(hookBlocks))
      : at('ledger');
    if (!p || !isFile(p)) return absent('ledger');
    const rows: StateRow[] = [];
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (r && typeof r === 'object') rows.push({ ...r, ts: toMs(r.ts) }); } catch { /* a cut line */ }
    }
    return rows;
  })();
  return { sid, dataRoot: root, session: { main, seats }, state: { history, scoring, ledger, missing } };
}

// The claims of a file, meta/conformance.json by default.
export const loadClaims = (file = CLAIMS_FILE): Claim[] => resolveClaims(JSON.parse(fs.readFileSync(file, 'utf8')), path.relative(ROOT, file));

// A claim's fixture bundles, scripts/fixtures/conformance/<id>/<case>/s.jsonl: held, violated, and unseen for a state claim.
export function claimFixtures(id: string): Record<string, Bundle> {
  const out: Record<string, Bundle> = {};
  for (const k of ['held', 'violated', 'unseen']) {
    const f = path.join(FIXTURES, id, k, 's.jsonl');
    if (isFile(f)) out[k] = loadBundle(f);
  }
  return out;
}

// Lint check 68: a claim cites the line that states its behaviour, so that line leaving its file sends the claim to review.
export function lintConformance(claims: CitedClaim[]): string[] {
  return claims.flatMap((c) => {
    let text: string;
    try { text = fs.readFileSync(path.join(ROOT, c.source.file), 'utf8'); }
    catch { return [`meta/conformance.json claim ${c.id}: its source ${c.source.file} does not exist (check 68)`]; }
    return text.includes(c.source.marker) ? [] : [`meta/conformance.json claim ${c.id}: its marker is no longer in ${c.source.file} - the behaviour it cites changed, so review the claim (check 68)`];
  });
}
