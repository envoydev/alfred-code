// walk.mts - the walk of the layer-table gate: the span back to the newest typed init / configure command, the calls and asks in it, and the printed table a void shows.
// Imports only its siblings, reads no process.env or stdin at load, and keeps no state: the payload and the prelude's readers come from the cell (state.mts).
import { layerTableState } from './state.mts';
import { LAYERS, MARKER, MAX_DENIALS, TABLE_RE, blockingRecords, recorded, resultText } from './rows.mts';
import type { Block, Row, ToolResponse, Use, Walk } from './types.mts';

export const unrunLayer = (rs: string[], asked: string[]) => {
  const w = walkSpan(rs);
  if (!w || !w.uses.some((b) => /stack-select\.js\b/.test(String((b.input && b.input.command) || '')))) return null;
  const ran = new Set();
  let denials: Record<string, number> = {};
  for (const b of w.uses) {
    if (b.typed || answeredAsk(w, b)) { denials = {}; continue; }
    const d = b.id in w.results && new RegExp(`${MARKER}: the (${LAYERS}) table never ran`).exec(w.results[b.id] ?? '');
    if (d) denials[d[1] ?? ''] = (denials[d[1] ?? ''] || 0) + 1;
    const m = TABLE_RE.exec(String((b.input && b.input.command) || ''));
    if (m) ran.add((m[1] ?? '').toLowerCase());
  }
  return asked.find((l) => !ran.has(l) && (denials[l] || 0) < MAX_DENIALS) || null;
};

// THE NEXT STEP (2026-10-21): a Bash walk step is judged against the walk so far - the latest layer table needs an
// answered ask after it, and init's walk (all five layers, in order) needs every earlier layer's table to have run before
// a later table, the prerequisite check (`--emit`) or the installer. Configure walks only the areas its user picked, so
// it gets the first check alone. Both are judged only since a typed init / configure prompt.
export const ORDER = ['rules', 'agents', 'skills', 'hooks', 'plugins'];
export const WALKS = /\balfred-code:(init|configure)\b/;
export const EMIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--emit\b/;
export const INSTALL_RE = /install[\\/]alfred-code\.js["']?\s+install\b/;
// The walk's span (step 6.5): rows back to the newest typed init / configure command, its tool calls in order with each
// typed reply as a `{ typed: true }` entry where it stands, and the results by tool_use_id; null outside a walk.
export const SLASH_RE = /^\s*(?:<command-(?:message|name)>|\/[A-Za-z][\w:-]*(?:\s|$))/;
export const SHELL_ROW_RE = /^\s*<bash-(?:input|stdout|stderr)>/;
export const rowText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.type === 'text' && x.text) || '').join('\n') : '');
// A configure command typed with a change after its name - '/alfred-code:configure add angular-material skill only' - is
// the layer's answer: configure.md's 'A typed change' puts no layer ask, so the next step is not held for one (2026-12-08).
// The words after the name, less the docs-versioning flag and its value, must hold an add, drop or remove verb.
export const DOCS_FLAG_RE = /--docs-versioning(?:=\S*|\s+(?!--)\S+)?/gi;   // the word after it is its value, a bad one too: that run stops on the usage line
export const AREA_ASK = /^Which areas to adjust this run\?/;   // configure step 2's ask
export const CHANGE_VERB_RE = /(?:^|\s)(?:add|drop|remove)(?=\s|$)/i;
export function typedChange(text: string): boolean {
  const tagged = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  const args = tagged ? tagged[1] ?? '' : text.replace(/^[\s\S]*?alfred-code:configure\b/, '');
  return CHANGE_VERB_RE.test(args.replace(DOCS_FLAG_RE, ' '));
}
// After a compaction the typed command row is still in the transcript before the summary: a configure typed with a change
// keeps it across the summary, unless the run fell back to the area ask before it (deferred minor, 2026-12-08). A row the
// tail does not hold, or another typed slash command first, reads as no change - the walk is judged, the strict side.
export function changeBefore(rs: string[], summaryAt: number): boolean {
  let fellBack = false;
  for (let i = summaryAt - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'assistant' && Array.isArray(content)
      && content.some((b) => b && b.name === 'AskUserQuestion' && (b.input?.questions ?? []).some((q) => AREA_ASK.test(String(q?.question ?? ''))))) fellBack = true;
    if (o && o.type === 'user' && o.isCompactSummary) return false;
    if (!(o && o.type === 'user' && typeof content === 'string') || o.isMeta || layerTableState.harnessPrompt(content) || SHELL_ROW_RE.test(content)) continue;
    const walk = WALKS.exec(content);
    if (walk) return walk[1] === 'configure' && !fellBack && typedChange(content);
    if (SLASH_RE.test(content)) return false;
  }
  return false;
}
export function walkSpan(rs: string[]): Walk | null {
  const rows: ({ typed: true } | { type: string | undefined; content: Block[] })[] = [];
  let walk: RegExpExecArray | null = null;
  let compacted = false;
  let change = false;
  for (let i = rs.length - 1; i >= 0 && !walk; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && o.isCompactSummary) {
      walk = WALKS.exec(rowText(content));
      if (!walk) return null;
      compacted = true;
      if (walk[1] === 'configure') change = changeBefore(rs, i);
      break;
    }
    if (o && o.type === 'user' && typeof content === 'string') {
      if (o.isMeta || layerTableState.harnessPrompt(content) || SHELL_ROW_RE.test(content)) continue;
      walk = WALKS.exec(content);
      if (walk) { change = walk[1] === 'configure' && typedChange(content); break; }
      if (SLASH_RE.test(content)) return null;
      rows.unshift({ typed: true });
      continue;
    }
    if (Array.isArray(content)) rows.unshift({ type: o.type, content });
  }
  if (!walk) return null;
  const records = blockingRecords(rs);
  const results: Record<string, string> = {};
  const failed: Record<string, boolean> = {};
  const uses: Use[] = [];
  for (const o of rows) {
    if ('typed' in o) { uses.push(o); continue; }
    for (const b of o.content) {
      if (!b) continue;
      if (o.type === 'user' && b.type === 'tool_result') {
        results[b.tool_use_id] = recorded(records, b.tool_use_id, resultText(b.content));
        if (b.is_error === true) failed[b.tool_use_id] = true;
      }
      if (o.type === 'assistant' && b.type === 'tool_use' && b.id !== layerTableState.ownId) uses.push(b);
    }
  }
  return { walk: walk[1], compacted, change, uses, results, failed };
}
// An ask the user answered: a result that is no error (every real answer arrives with is_error false), no denial of
// ours, and no idle timeout's close (ruling S3).
export const answeredAsk = (w: Walk, b: Block) => b.name === 'AskUserQuestion' && b.id !== layerTableState.ownId && b.id in w.results && !w.failed[b.id]
  && !(w.results[b.id] ?? '').includes(MARKER) && !layerTableState.askTimedOut(w.results[b.id] ?? '');

// The answers replaced by the void line - null for a shape this was not measured on (no answers object, or an empty one).
export const voidedResponse = (resp: ToolResponse | undefined, line: string) => {
  const answers = resp && resp.answers;
  if (!resp || !answers || Object.prototype.toString.call(answers) !== '[object Object]' || !Object.keys(answers).length) return null;
  const out = { ...resp, answers: Object.fromEntries(Object.keys(answers).map((k) => [k, line])) };
  if ('annotations' in resp) out.annotations = {};
  return out;
};

// What a void prints (F27): a table closed by its total line (`to`) ends there, and the plan starts at its header - the
// update call cats update-workspace.md after the plan, and its preflight lines come before it. A report or an audit,
// whose proof is no closing line, prints whole.
export function tableAlone(text: string, { to, from }: { to?: RegExp | undefined; from?: RegExp | undefined }) {
  const lines = text.split('\n');
  let end = lines.length;
  if (to) for (let i = lines.length - 1; i >= 0; i--) if (to.test(lines[i] ?? '')) { end = i + 1; break; }
  const start = from ? Math.max(0, lines.slice(0, end).findIndex((l) => from.test(l))) : 0;
  return lines.slice(start, end).join('\n').trimEnd();
}
