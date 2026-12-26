// What a replay says: which jobs run, the tally per route, the verdicts and the printed lines. Pure.
import { HIGH_RATE_PERCENT, ROUTES, SAMPLE_HASHES, UNEXERCISED } from './constants.mts';
import { routeId } from './extract.mts';
import type { Counts, Job, LedgerRow, Result, RouteStats, RunReport } from './types.mts';

// The jobs of the routes `hook` names (every route without it), at most `limit` a route where one is given.
export function pickJobs(all: Job[], hook: string | undefined, limit: number): Job[] {
  const jobs = hook ? all.filter((j) => j.route.includes(hook)) : all;
  if (!limit) return jobs;
  const perRoute = new Map<string, number>();
  return jobs.filter((j) => {
    const n = (perRoute.get(j.route) || 0) + 1;
    perRoute.set(j.route, n);
    return n <= limit;
  });
}

export const countsLine = (counts: Counts): string =>
  `rows ${counts.rows} | tool_use ${counts.toolUse} | stop points ${counts.stops} | prompts ${counts.prompts} | subagent stops ${counts.subagentStops}`;

export function routeCountLines(jobs: Job[]): string[] {
  const byRoute: Record<string, number> = {};
  for (const j of jobs) byRoute[j.route] = (byRoute[j.route] || 0) + 1;
  return Object.entries(byRoute).sort((x, y) => y[1] - x[1]).map(([route, n]) => `${String(n).padStart(7)} ${route}`);
}

export function tallyRoutes(results: Result[]): RouteStats[] {
  const always = new Set(ROUTES.filter((r) => r.always).map((r) => routeId(r)));
  const byRoute = new Map<string, RouteStats>();
  for (const r of results) {
    const s = byRoute.get(r.route) || { route: r.route, always: always.has(r.route), replayed: 0, fired: 0, errors: 0, firedKeys: [] };
    s.replayed++;
    if (r.fired) { s.fired++; if (s.firedKeys.length < SAMPLE_HASHES) s.firedKeys.push(r.key.split('|')[1] as string); }
    if (r.error) s.errors++;
    byRoute.set(r.route, s);
  }
  return [...byRoute.values()].sort((x, y) => x.route.localeCompare(y.route));
}

const isDead = (s: RouteStats): boolean => s.fired === 0 && !s.always && !UNEXERCISED[s.route];
export const deadRoutes = (rows: RouteStats[]): RouteStats[] => rows.filter(isDead);

function verdictOf(s: RouteStats, rate: number): string {
  if (s.always) return 'by design (always injects)';
  if (isDead(s)) return '**DEAD**';
  if (s.fired === 0) return 'unexercised (declared)';
  return rate > HIGH_RATE_PERCENT ? '**REVIEW** - high rate for real traffic' : 'live';
}

export function tableLines(rows: RouteStats[]): string[] {
  const lines = rows.map((s) => {
    const rate = s.replayed ? (s.fired / s.replayed) * 100 : 0;
    return `| ${s.route} | ${s.replayed} | ${s.fired} | ${rate.toFixed(2)}% | ${s.errors} | ${verdictOf(s, rate)} |`;
  });
  return ['', '| route | replayed | fired | rate | errors | verdict |', '|---|---:|---:|---:|---:|---|', ...lines];
}

// Adds a ledger file's rows to `counts`, by hook and event. A line that is no JSON is skipped: a ledger can end mid-row.
export function countLedgerRows(text: string, counts: Record<string, number>): void {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let row: LedgerRow;
    try { row = JSON.parse(line); } catch { continue; }
    const key = `${row.hook || '?'}::${row.event || row.tool || '?'}`;
    counts[key] = (counts[key] || 0) + 1;
  }
}

// Whether a session's ledger holds the row a probe route writes when it acts.
export const hasProbeRow = (text: string, probe: string | undefined): boolean => text.split('\n').some((line) => {
  try { const row: LedgerRow = JSON.parse(line); return row.mode === 'probe' && row.kind === probe; } catch { return false; }
});

  // Cross-check against what the guards actually recorded in the FIELD. The replay is a model of
  // how the hooks run; the ledger is what happened. A route the replay calls dead that the field
  // shows firing means the harness has drifted, not that the gate is dead.
export function fieldLines(field: Record<string, number>): string[] {
  const rows = Object.entries(field).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return [];
  return ['', 'Field ledger (hook-blocks rows collected with the bundles):', ...rows.map(([key, n]) => `  ${String(n).padStart(4)}  ${key}`)];
}

// Hashes only - the file is safe to track. A moved verdict names a hash; look it up locally.
export const reportText = ({ rows, replays, transcripts, field, date }: RunReport): string => JSON.stringify({
  generated: date,
  corpusTranscripts: transcripts, replays,
  routes: rows.map((s) => ({ route: s.route, replayed: s.replayed, fired: s.fired, errors: s.errors, sampleFiredHashes: s.firedKeys })),
  fieldLedger: field,
}, null, 2) + '\n';
