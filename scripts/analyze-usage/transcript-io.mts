// reading transcripts, their seats' files and hook logs off disk.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { CLEAR_MARKER_RE, ORIGIN_ID_RE } from './constants.mts';
import { ASSISTANT_ROW_RE, SEAT_WALK_DEPTH, SEATS_FOLDER, SESSION_ID_RE } from './transcript-constants.mts';
import type { Block, HookLog, HookLogRow, Row, SeatFile, SeqStep } from './types.mts';

function eachLine(file: string, onLine: (line: string) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const reader = readline.createInterface({ input: fs.createReadStream(file) });
    reader.on('line', onLine);
    reader.on('close', resolve);
    reader.on('error', reject);
  });
}
// A half-written line, and a row of a shape the reader does not know, are skipped: one bad row never ends the read.
export function readJsonl<T>(file: string, onObj: (o: T, raw: string) => void): Promise<void> {
  return eachLine(file, (l) => { try { onObj(JSON.parse(l), l); } catch { /* skipped, as said above */ } });
}
// The sessions this file opens as a copy of, and the message ids it shares with them. ORIGIN_ID_RE's note in constants.mts
// says why the id alone proves nothing.
export async function forkParents(file: string, ownId: string): Promise<{ ids: Set<string>; origins: Set<string> }> {
  const out = { ids: new Set<string>(), origins: new Set<string>() };
  if (!SESSION_ID_RE.test(ownId)) return out;
  // Pass 1, regex only - no JSON.parse, so naming the candidate parents costs one cheap scan.
  const candidates = new Set<string>();
  let sawAssistant = false;
  let clearOpened = false;
  await eachLine(file, (l) => {
    if (!sawAssistant) {
      if (CLEAR_MARKER_RE.test(l)) clearOpened = true;
      if (ASSISTANT_ROW_RE.test(l)) sawAssistant = true;
    }
    const m = ORIGIN_ID_RE.exec(l);
    if (m && m[1] !== ownId) candidates.add(m[1] ?? '');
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
  // Pass 3: confirm the copy. Only foreign assistant rows are parsed, and none once each parent has
  // a shared message id - in a real fork that lands within the first rows.
  await eachLine(file, (l) => {
    if (parentIds.size === out.origins.size) return;
    const m = ORIGIN_ID_RE.exec(l);
    const origin = m ? m[1] ?? '' : '';
    if (!m || origin === ownId || out.origins.has(origin) || !parentIds.has(origin)) return;
    if (!ASSISTANT_ROW_RE.test(l)) return;
    let o: Row;
    try { o = JSON.parse(l); } catch { return; }
    const id = o.type === 'assistant' && o.message ? o.message.id : null;
    if (id && parentIds.get(origin)?.has(id)) out.origins.add(origin);
  });
  for (const origin of out.origins) for (const id of parentIds.get(origin) ?? []) out.ids.add(id);
  return out;
}

// The transcripts of a session's seats. The harness keeps them in <session id>/subagents/, a collected bundle in a
// subagents/ folder beside the transcript, and a workflow's fan-out in folders below either, which name its group.
export function seatTranscripts(sessionFile: string): SeatFile[] {
  const folders = [path.join(sessionFile.replace(/\.jsonl$/, ''), SEATS_FOLDER), path.join(path.dirname(sessionFile), SEATS_FOLDER)];
  const root = folders.find((folder) => fs.existsSync(folder));
  const found: SeatFile[] = [];
  const walk = (folder: string, group: string | null, depth: number): void => {
    for (const name of fs.readdirSync(folder)) {
      const file = path.join(folder, name);
      let stat: fs.Stats;
      try { stat = fs.statSync(file); } catch { continue; }
      if (stat.isDirectory()) { if (depth < SEAT_WALK_DEPTH) walk(file, group ? `${group}/${name}` : name, depth + 1); }
      else if (name.endsWith('.jsonl')) found.push({ file, group });
    }
  };
  if (root) walk(root, null, 0);
  return found;
}

// ---------- hook-log join ----------

export async function analyzeHookLog(file: string): Promise<HookLog> {
  const byTool: HookLog['byTool'] = {}; let rows = 0; let firstTs: string | null = null; let lastTs: string | null = null;
  const rowsIdx: HookLog['rowsIdx'] = [];   // the per-side join needs the rows, not their count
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
// The main transcript and its seats'.
export const sessionTranscriptFiles = (sessionFile: string): string[] => [sessionFile, ...seatTranscripts(sessionFile).map((seat) => seat.file)];
// Every tool call of one transcript in order, each marked where its result is an error; an unreadable file has none.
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
