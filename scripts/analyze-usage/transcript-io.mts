// reading transcripts, subagent files and hook logs.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { CLEAR_MARKER_RE, ORIGIN_ID_RE } from './constants.mts';
import { analyzeTranscript } from './transcript.mts';
import type { AgentMeta, AgentStats, Block, HookLog, HookLogRow, Row, SeqStep, Stats, TimeWindow } from './types.mts';

export function readJsonl<T>(file: string, onObj: (o: T, raw: string) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => { try { onObj(JSON.parse(l), l); } catch { /* skip broken line */ } });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
}
export async function forkParents(file: string, ownId: string, isSessionId: (x: string) => boolean): Promise<{ ids: Set<string>; origins: Set<string> }> {
  const out = { ids: new Set<string>(), origins: new Set<string>() };
  if (!isSessionId(ownId)) return out;
  // Pass 1, regex only - no JSON.parse, so naming the candidate parents costs one cheap scan.
  const candidates = new Set<string>();
  let sawAssistant = false;
  let clearOpened = false;
  await new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => {
      if (!sawAssistant) {
        if (CLEAR_MARKER_RE.test(l)) clearOpened = true;
        if (/"type"\s*:\s*"assistant"/.test(l)) sawAssistant = true;
      }
      const m = ORIGIN_ID_RE.exec(l);
      if (m && m[1] !== ownId) candidates.add(m[1] ?? '');
    });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
  if (clearOpened || !candidates.size) return out;
  // Pass 2: the named parent's own assistant message ids. A parent this machine cannot reach
  // proves nothing, so its rows stay this file's own - an undercount of the prefix is recoverable,
  // a whole session billed to someone else is not.
  const parentIds = new Map<string, Set<string>>();
  for (const origin of candidates) {
    const parent = path.join(path.dirname(file), `${origin}.jsonl`);
    if (!fs.existsSync(parent)) continue;
    const ids = new Set<string>();
    await readJsonl(parent, (o: Row) => { if (o.type === 'assistant' && o.message && o.message.id) ids.add(o.message.id); });
    if (ids.size) parentIds.set(origin, ids);
  }
  if (!parentIds.size) return out;
  // Pass 3: confirm the copy. Only foreign assistant rows are parsed, and the scan stops at the
  // first shared message id per parent - in a real fork that lands within the first rows.
  await new Promise<void>((resolve, reject) => {
    const rl = readline.createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (l) => {
      if (parentIds.size === out.origins.size) return;
      const m = ORIGIN_ID_RE.exec(l);
      const origin = m ? m[1] ?? '' : '';
      if (!m || origin === ownId || out.origins.has(origin) || !parentIds.has(origin)) return;
      if (!/"type"\s*:\s*"assistant"/.test(l)) return;
      let o: Row;
      try { o = JSON.parse(l); } catch { return; }
      const id = o.type === 'assistant' && o.message ? o.message.id : null;
      if (id && parentIds.get(origin)?.has(id)) out.origins.add(origin);
    });
    rl.on('close', resolve);
    rl.on('error', reject);
  });
  for (const origin of out.origins) for (const id of parentIds.get(origin) ?? []) out.ids.add(id);
  return out;
}

// cost-state sums every model the session billed, its seats included, so the main transcript alone is the wrong
// subtrahend: one session printed a 66.5M 'untranscribed' gap where main + seats left 17.6M (audit 2026-10-10,
// 5e550047). The seats' transcripts are subtracted before the remainder is named untranscribed.
export function reconcileUntranscribed(main: Stats, agents: AgentStats[]): void {
  if (!main.costState) return;
  const seats = agents.reduce((n, a) => n + ((a.stats && a.stats.total && a.stats.total.cacheRead) || 0), 0);
  const gap = main.costState.cacheRead - main.total.cacheRead - seats;
  if (gap <= 0) { delete main.untranscribed; return; }
  main.untranscribed = { cacheRead: gap, contexts: main.peakCtx ? Math.round((10 * gap) / main.peakCtx) / 10 : null, ...(seats ? { seatsCacheRead: seats } : {}) };
}

// ---------- subagents (the session's <id>/subagents/ directory) ----------

export async function analyzeSubagents(sessionFile: string, window: TimeWindow | null | undefined): Promise<AgentStats[]> {
  // Native layout: <sid>.jsonl + <sid>/subagents/. Audit bundles (what the
  // capture-usage-report skill archives) put subagents/ as a SIBLING of the
  // transcript - without the fallback a bundle re-analysis silently drops every seat.
  // Workflow-tool fan-outs nest under subagents/workflows/<wf-id>/agent-*.jsonl - a flat
  // scan silently dropped 703 transcripts (~35% of output) across two audited bundles,
  // so recurse (bounded) and tag each nested entry with its group.
  let dir = path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents');
  if (!fs.existsSync(dir)) dir = path.join(path.dirname(sessionFile), 'subagents');
  if (!fs.existsSync(dir)) return [];
  const out: AgentStats[] = [];
  const walk = async (d: string, group: string | null, depth: number): Promise<void> => {
    for (const f of fs.readdirSync(d)) {
      const full = path.join(d, f);
      let st: fs.Stats;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (depth < 2) await walk(full, group ? `${group}/${f}` : f, depth + 1);
        continue;
      }
      if (!f.endsWith('.jsonl')) continue;
      let meta: AgentMeta = {};
      try { const read: AgentMeta | null = JSON.parse(fs.readFileSync(path.join(d, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); if (read && typeof read === 'object') meta = read; } catch { /* meta optional */ }
      if (group && !meta.agentType) meta.agentType = 'workflow-subagent';
      const t = await analyzeTranscript(full, window);
      if (window && t.total.msgs === 0) continue; // dispatched entirely outside the window
      out.push({ id: f.replace(/^agent-|\.jsonl$/g, ''), group: group || null, meta, stats: t });
    }
  };
  await walk(dir, null, 0);
  return out;
}

// ---------- hook-log join ----------

export async function analyzeHookLog(file: string): Promise<HookLog> {
  const byTool: HookLog['byTool'] = {}; let rows = 0; let firstTs: string | null = null; let lastTs: string | null = null;
  const rowsIdx: HookLog['rowsIdx'] = [];   // { ts, tool } per row - the per-side join needs the rows, not their count
  // The stack version each row's hook ran from (audit 2026-10-11 SD14): the one record of the install a session
  // LOADED that survives a later install rewriting the stamp. A row from a hook older than the field carries none.
  const versions: HookLog['versions'] = {};
  await readJsonl(file, (o: HookLogRow) => {
    if (!o.tool) return;
    rows++;
    if (o.ts) { if (!firstTs || o.ts < firstTs) firstTs = o.ts; if (!lastTs || o.ts > lastTs) lastTs = o.ts; rowsIdx.push({ ts: o.ts, tool: o.tool, id: o.tool_use_id || null, detail: o.detail || null }); }
    if (typeof o.version === 'string' && o.version) {
      const v = versions[o.version] || (versions[o.version] = { rows: 0, firstTs: null, lastTs: null });
      v.rows += 1;
      if (o.ts) { if (!v.firstTs || o.ts < v.firstTs) v.firstTs = o.ts; if (!v.lastTs || o.ts > v.lastTs) v.lastTs = o.ts; }
    }
    const t = byTool[o.tool] || (byTool[o.tool] = { calls: 0, details: {} });
    t.calls += 1;
    if (o.detail) t.details[o.detail] = (t.details[o.detail] || 0) + 1;
  });
  return { rows, byTool, firstTs, lastTs, rowsIdx, versions };
}
// The main transcript and its subagents' - the layout analyzeSubagents reads.
export function sessionTranscriptFiles(sessionFile: string): string[] {
  const files = [sessionFile];
  let dir = path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents');
  if (!fs.existsSync(dir)) dir = path.join(path.dirname(sessionFile), 'subagents');
  const walk = (d: string, depth: number): void => {
    let names: fs.Dirent[] = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      if (e.isDirectory()) { if (depth < 2) walk(path.join(d, e.name), depth + 1); } else if (e.name.endsWith('.jsonl')) files.push(path.join(d, e.name));
    }
  };
  walk(dir, 0);
  return files;
}
export function toolSequence(file: string): SeqStep[] {
  const seq: SeqStep[] = [];
  const failed = new Set<string | undefined>();
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return seq; }
  for (const l of text.split('\n')) {
    if (!l.includes('"tool_use"') && !l.includes('"tool_result"')) continue;
    let o: Row;
    try { o = JSON.parse(l); } catch { continue; }
    const c: Block[] = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const b of c) {
      if (b && b.type === 'tool_use' && o.type === 'assistant')
        seq.push({ id: b.id, name: String(b.name || ''), input: b.input || {}, cwd: typeof o.cwd === 'string' ? o.cwd : null, ts: o.timestamp || null });
      else if (b && b.type === 'tool_result' && b.is_error === true) failed.add(b.tool_use_id);
    }
  }
  for (const st of seq) st.error = failed.has(st.id);
  return seq;
}
