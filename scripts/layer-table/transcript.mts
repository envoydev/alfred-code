// transcript.mts - what the rows of a transcript say to the layer-table gate: the text of a result, the voids Claude Code recorded, the span back to the typed prompt with its texts, commands and denials, the table calls, the layer asks and the step banners.
// Pure apart from the call's own id, which it reads from the cell (state.mts).
import { AUDIT_RE, BANNER, GUIDED, LAST_LINE_REPORTS, LAYER_ASK, MARKER, MAX_DENIALS, PLUGIN_COMMAND, TABLE_RE, WS_PLAN_RE } from './constants.mts';
import { layerTableState } from './state.mts';
import type { Row, ToolInput } from './types.mts';

// With no table call since the typed prompt there is nothing to prove (M15).
export const tableCall = (cmd: string) => TABLE_RE.test(cmd) || AUDIT_RE.test(cmd) || WS_PLAN_RE.test(cmd) || LAST_LINE_REPORTS.some((r) => r.re.test(cmd) && !r.skip.test(cmd));
export const tailHasTable = (rs: string[]) => {
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') return false;
    if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_use' && tableCall(String((b.input && b.input.command) || '')))) return true;
  }
  return false;
};

// The layers whose selection asks a call puts (LAYER_ASK), each once.
export const layersAsked = (input: ToolInput | undefined) => {
  const qs = input && Array.isArray(input.questions) ? input.questions : [];
  const out = new Set<string>();
  for (const q of qs) {
    const m = LAYER_ASK.exec(String((q && q.question) || ''));
    if (m) out.add((m[1] || m[2] || '').toLowerCase());
  }
  return [...out];
};

export const resultText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('\n') : '');

// The void's own record: each `hook_blocking_error` row carrying the marker, by its toolUseID. The 2026-10-28 probe
// recorded the field names, not their nesting, so the id is read at the row's top level or under `attachment`.
export const blockingRecords = (rs: string[]) => {
  const out = new Map<string, string>();
  for (const line of rs) {
    if (!line.includes('hook_blocking_error') || !line.includes(MARKER)) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const a = (o && o.attachment) || {};
    const id = o.toolUseID ?? a.toolUseID;
    if (typeof id !== 'string' || !id) continue;
    const v = a.blockingError ?? o.blockingError;
    out.set(id, typeof v === 'string' && v.includes(MARKER) ? v : line);
  }
  return out;
};
// A stored result as the readers take it: a void Claude Code did not apply is still a void.
export const recorded = (records: Map<string, string>, id: string, text: string) => (text.includes(MARKER) || !records.has(id) ? text : `${text}\n${records.get(id)}`);
// The ids of the asks whose stored result lacks the void Claude Code recorded: the model saw the blind answer beside the
// reason (the block-only behaviour).
export const unappliedVoids = (rs: string[]): string[] => {
  const records = blockingRecords(rs);
  const out: string[] = [];
  if (!records.size) return out;
  for (const line of rs) {
    if (!line.includes('tool_result')) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o && o.type === 'user' && o.message && o.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b && b.type === 'tool_result' && records.has(b.tool_use_id) && !resultText(b.content).includes(MARKER)) out.push(b.tool_use_id);
    }
  }
  return out;
};

// One pass back to the typed prompt: the prompt itself, the assistant text, the commands run, and how many of OUR
// denials of `kind` came after the last answered ask - so each check below keeps its own valve of MAX_DENIALS.
export const span = (rs: string[], kind: string) => {
  const out: { prompt: string; texts: string[]; commands: string[]; denials: number } = { prompt: '', texts: [], commands: [], denials: 0 };
  const records = blockingRecords(rs);
  const results: Record<string, string> = {};
  let answered = false;
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') { out.prompt = content; break; }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (o.type === 'user' && b.type === 'tool_result') {
        const r = recorded(records, b.tool_use_id, resultText(b.content));
        results[b.tool_use_id] = r;
        if (!answered && r.includes(`${MARKER}: ${kind}`)) out.denials += 1;
      }
      if (o.type !== 'assistant') continue;
      if (b.type === 'text') out.texts.push(b.text || '');
      if (b.type !== 'tool_use') continue;
      if (b.name === 'AskUserQuestion' && b.id !== layerTableState.ownId && b.id in results && !(results[b.id] ?? '').includes(MARKER)) answered = true;
      out.commands.push(String((b.input && b.input.command) || ''));
    }
  }
  return out;
};

// The banner numbers a guided run skipped since its first banner, with the run's own total (GUIDED says why); null where none is missing.
export const bannerGap = (rs: string[]) => {
  const s = span(rs, 'step banner');
  if (!GUIDED.test(s.prompt) || s.denials >= MAX_DENIALS) return null;
  const seen = new Set<number>();
  let total = 0;
  for (const t of s.texts) for (const m of t.matchAll(BANNER)) { seen.add(Number(m[1])); total = Number(m[2]); }
  if (!seen.size) return null;
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const missing: number[] = [];
  for (let n = lo; n <= hi; n++) if (!seen.has(n)) missing.push(n);
  return missing.length ? { missing, total } : null;
};
// Whether the newest typed command of the plugin is validate: a typed reply after it is no new command, any later command is.
export const inValidate = (rs: string[]): boolean => {
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    const command = o && o.type === 'user' && typeof content === 'string' ? PLUGIN_COMMAND.exec(content) : null;
    if (command) return command[1] === 'validate';
  }
  return false;
};
export const guidedRun = (rs: string[]) => {
  const s = span(rs, 'step banner');
  return GUIDED.test(s.prompt) && s.texts.some((t) => t.search(BANNER) >= 0);
};
