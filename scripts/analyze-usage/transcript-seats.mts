// the seats of a session: each one's stats, and the bill the transcripts cannot account for.

import fs from 'node:fs';
import path from 'node:path';
import { seatTranscripts } from './transcript-io.mts';
import { analyzeTranscript } from './transcript.mts';
import type { AgentMeta, AgentStats, Stats, TimeWindow } from './types.mts';

// What the harness wrote beside a seat's transcript about its dispatch; a seat without that file has no meta.
function seatMeta(file: string): AgentMeta {
  try {
    const read: AgentMeta | null = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
    return read && typeof read === 'object' ? read : {};
  } catch { return {}; }
}

export async function analyzeSubagents(sessionFile: string, window: TimeWindow | null | undefined): Promise<AgentStats[]> {
  const out: AgentStats[] = [];
  for (const { file, group } of seatTranscripts(sessionFile)) {
    const meta = seatMeta(file);
    if (group && !meta.agentType) meta.agentType = 'workflow-subagent';
    const stats = await analyzeTranscript(file, window);
    if (window && stats.total.msgs === 0) continue; // dispatched entirely outside the window
    out.push({ id: path.basename(file).replace(/^agent-|\.jsonl$/g, ''), group, meta, stats });
  }
  return out;
}

// cost-state sums every model the session billed, its seats included, so the seats' transcripts are subtracted before the
// remainder is named untranscribed.
export function reconcileUntranscribed(main: Stats, agents: AgentStats[]): void {
  if (!main.costState) return;
  const seats = agents.reduce((n, a) => n + ((a.stats && a.stats.total && a.stats.total.cacheRead) || 0), 0);
  const gap = main.costState.cacheRead - main.total.cacheRead - seats;
  if (gap <= 0) { delete main.untranscribed; return; }
  main.untranscribed = { cacheRead: gap, contexts: main.peakCtx ? Math.round((10 * gap) / main.peakCtx) / 10 : null, ...(seats ? { seatsCacheRead: seats } : {}) };
}
