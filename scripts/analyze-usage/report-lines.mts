// one-line summaries the report prints.

import path from 'node:path';
import { loadManifest } from '../install/manifest.mts';
import { approxTok, dur, fmt, pad, rpad, sharePct } from './format.mts';
import { fmtUsd, priceTable } from './prices.mts';
import { ctxOf } from './tally.mts';
import { FLOOR_PROMPT_MIN_TOKENS, SPIKE_CAUSES_SHOWN } from './transcript-constants.mts';
import type { AgentStats, Dict, Pending, Stats, Tally } from './types.mts';

const withSeats = (main: Stats, agents: AgentStats[]): Stats[] => [main, ...agents.map((a) => a.stats)];

export const idleTailLine = (main: Stats): string => (main.idleTail ? `idle tail ${dur(Date.parse(main.idleTail.to) - Date.parse(main.idleTail.from))} after the last turn, to a \`${main.idleTail.rowType || '?'}\` row at ${main.idleTail.to} - not session time` : '');
// The session-start instruction files, largest first, and any rule loaded under both the old and the new name of a
// manifest rename (`renamed.rules`), which the session paid for twice.
export function instructionsBreakdown(main: Stats) {
  const files = main.instructionFiles;
  if (!files || !files.length) return null;
  const name = (p: string): string => { const m = /\/\.claude\/rules\/(.+)$/.exec(p); return m ? m[1] ?? '' : p.split('/').slice(-2).join('/'); };
  const total = files.reduce((n, f) => n + f.chars, 0);
  const rows = files.slice().sort((a, b) => b.chars - a.chars).map((f) => ({ file: name(f.path), chars: f.chars }));
  let renamed: Record<string, string> = {};
  try { renamed = (loadManifest(path.join(import.meta.dirname, '..', '..')).renamed || {}).rules || {}; } catch { renamed = {}; }
  const have = new Map(rows.map((r) => [r.file.replace(/\.md$/, ''), r]));
  const twice = Object.entries(renamed).filter(([o, n]) => have.has(o) && have.has(n)).map(([o, n]) => ({ old: `${o}.md`, now: `${n}.md`, chars: have.get(o)?.chars ?? 0 }));
  return { files: rows.length, chars: total, rows, twice, twiceChars: twice.reduce((n, t) => n + t.chars, 0) };
}
// The standing floor's share of the context the session SENT: floor x messages against every input-side token - cache
// read, cache write and uncached input, which is what each message's context is made of. Against cache-read alone, a
// short run whose first floor copy was a cache WRITE printed an impossible '~113% of cache-read' (audit 2026-10-11,
// session 5e550056: 76.3k x 4 msgs = 305.2k over 269.5k cache-read, with 55.9k of cache-write beside it).
export function floorShare(main: Stats): number | null {
  const t: Partial<Tally> = main.total || {};
  const sent = (t.cacheRead || 0) + (t.cacheCreate || 0) + (t.input || 0);
  return sent && main.floorCtx ? Math.min(100, Math.round((100 * main.floorCtx * (t.msgs || 0)) / sent)) : null;
}

// The part of the floor that is the session's own opening prompt, when the floor is the first message (a later,
// smaller message - after a compaction - carries no such prompt). Null when it is not, or is under 1k tokens.
export function floorPromptTok(main: Stats): number | null {
  if (!main.floorCtx || main.floorCtx !== main.firstMsgCtx) return null;
  const tok = approxTok(main.floorPromptChars || 0);
  return tok >= FLOOR_PROMPT_MIN_TOKENS && tok < main.floorCtx ? tok : null;
}

// Image results across main and seats: the count, which tool carried them, and what the context growth of their turns
// measured - one line both renderers print under the TOOLS table.
export function imageLine(main: Stats, agents: AgentStats[]): string | null {
  const srcs = withSeats(main, agents);
  const n = srcs.reduce((k, x) => k + (x.imageResults || 0), 0);
  if (!n) return null;
  const tok = srcs.reduce((k, x) => k + (x.imageTok || 0), 0);
  const measured = srcs.reduce((k, x) => k + (x.imagesMeasured || 0), 0);
  const by: Dict<number> = {};
  for (const x of srcs) for (const [name, t] of Object.entries(x.toolCalls || {})) if (t.images) by[name] = (by[name] || 0) + t.images;
  const per = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  const carry = srcs.reduce((k, x) => k + (x.imageCarryTok || 0), 0);
  const cr = srcs.reduce((k, x) => k + ((x.total && x.total.cacheRead) || 0), 0);
  const carried = carry ? ` - that is their ARRIVAL; then CARRIED ~${fmt(carry)} tok of cache-read, re-sent on every later message until a compaction or /clear dropped them${cr ? ` (${sharePct(carry, cr)} of cache-read)` : ''}` : '';
  return `images ${n} in tool results (${per}) ~${fmt(tok)} tok, from the context growth of the turns that carried ${measured} of them${carried} - never counted as text in the results column`;
}
// Calls whose input a PreToolUse hook REWROTE (`updatedInput`), by hook, and each error such a call returned with the
// hook named - one line both renderers print under the TOOLS table. Without it an error the rewrite caused read as
// the model's own (audit 2026-10-11, session 5e550054).
export function rewriteLine(main: Stats, agents: AgentStats[], tools: Dict<{ rewrites?: number; rewriteErrors?: { ts: string | null; hooks: string[] }[] }>): string | null {
  const n = Object.values(tools).reduce((k, t) => k + (t.rewrites || 0), 0);
  if (!n) return null;
  const by: Dict<number> = {};
  for (const x of withSeats(main, agents)) for (const [h, k] of Object.entries(x.rewritesByHook || {})) by[h] = (by[h] || 0) + k;
  const hooks = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([h, k]) => `${h} ${k}`).join(', ');
  const errs = Object.entries(tools).flatMap(([name, t]) => (t.rewriteErrors || []).map((e) => `${name}@${String(e.ts || '?').slice(11, 19)} after ${e.hooks.join(' + ')}`));
  return `${n} call(s) ran with input a PreToolUse hook REWROTE (updatedInput): ${hooks}${errs.length ? `; ${errs.length} of them errored - ${errs.join(', ')}: open the rewrite on that call's toolUseID before attributing the error to the model` : ''}`;
}

// Hook runs the harness cancelled, main and seats, one row per hook: timed out, cancelled otherwise, the longest run and
// the cap, and the event / tool each fired on. Both renderers print it; a timed-out gate's verdict was dropped.
export function hookTimeoutRows(main: Stats, agents: AgentStats[]) {
  const by: Dict<{ hook: string; timedOut: number; cancelled: number; maxMs: number; timeoutMs: number | null; events: Dict<number> }> = {};
  for (const x of withSeats(main, agents)) {
    for (const [hook, e] of Object.entries(x.hookTimeouts || {})) {
      const r = by[hook] || (by[hook] = { hook, timedOut: 0, cancelled: 0, maxMs: 0, timeoutMs: null, events: {} });
      r.timedOut += e.timedOut; r.cancelled += e.cancelled; r.maxMs = Math.max(r.maxMs, e.maxMs || 0);
      if (e.timeoutMs != null) r.timeoutMs = e.timeoutMs;
      for (const [ev, n] of Object.entries(e.events || {})) r.events[ev] = (r.events[ev] || 0) + n;
    }
  }
  return Object.values(by).sort((a, b) => b.timedOut - a.timedOut || b.cancelled - a.cancelled)
    .map((r) => ({ ...r, where: Object.entries(r.events).sort((a, b) => b[1] - a[1]).map(([ev, n]) => `${ev}${n > 1 ? ` x${n}` : ''}`).join(', '),
      longest: `${(r.maxMs / 1000).toFixed(1)}s${r.timeoutMs ? ` of a ${Math.round(r.timeoutMs / 1000)}s cap` : ''}` }));
}

// What grew a context: the heaviest tool results that landed before the message, each with its estimated tokens.
export function summarizeCauses(pending: Pending[], imageTok: number | null = 0): string {
  const by: Dict<{ n: number; chars: number }> = {};
  let images = 0;
  for (const p of pending) {
    const e = by[p.name] || (by[p.name] = { n: 0, chars: 0 });
    e.n += 1; e.chars += p.chars;
    images += p.images || 0;
  }
  const rows = Object.entries(by).map(([name, e]): [string, number | null] => [`${name}×${e.n}`, approxTok(e.chars)]);
  // imageTok null: the growth was not this turn's (a re-cache after a context reset), so the images carry no figure
  if (images) rows.push([`image×${images}`, imageTok]);
  return rows.sort((a, b) => (b[1] || 0) - (a[1] || 0)).slice(0, SPIKE_CAUSES_SHOWN)
    .map(([label, tok]) => (tok == null ? `${label} (pixels, not measured on a re-cache)` : `${label} (~${fmt(tok)} tok${label.startsWith('image×') ? ', from the context growth' : ''})`)).join(', ');
}

export function tallyRow(label: string, t: Tally): string {
  return `  ${pad(label, 22)} ${rpad(fmt(t.input), 8)} ${rpad(fmt(t.cacheCreate), 11)} ${rpad(fmt(t.cacheRead), 11)} ${rpad(fmt(t.output), 8)} ${rpad(t.msgs, 6)} ${rpad(fmt(ctxOf(t)), 8)}`;
}

// The window tier comes from a model id, and the two records that carry one can disagree. The
// session's OWN reminder is the id it was started on; cost-state keys off the billing rows. Say
// which one answered, and say it once - both renderers call this.
export function windowSource(main: Stats): string | null {
  const rem = main.modelIdReminder || null;
  const cs = (main.modelIdsFull || []).join(', ') || null;
  if (!rem && !cs) return null;
  // The reminder is written once, at the start: a `/model` switch after it leaves the reminder naming the model the
  // session no longer runs on, and the line named the wrong model over 34 of 34 messages billed to the other one (audit
  // 2026-10-20 C41, 5e550072). The assistant rows' majority wins when it disagrees with the reminder's base id; the
  // window suffix is taken from cost-state's id of that model when it carries one.
  const base = (id: unknown): string => String(id).replace(/\[[^\]]*\]$/, '');
  const ran = Object.entries(main.byModel || {}).filter(([m, t]) => m && !m.startsWith('<') && t && t.msgs).sort((a, b) => b[1].msgs - a[1].msgs);
  const topRow = ran[0];
  if (rem && topRow && base(rem) !== topRow[0]) {
    const [top, t] = topRow;
    const total = ran.reduce((n, [, x]) => n + x.msgs, 0);
    const full = (main.modelIdsFull || []).find((id) => base(id) === top) || top;
    return `${full} (the assistant messages' majority, ${t.msgs} of ${total} msgs) - the session's own model reminder says ${rem}: the model was switched mid-session, the messages win`;
  }
  if (!rem) return `${cs} (from cost-state; the session's own model reminder is absent)`;
  if (!cs) return `${rem} (the session's own model reminder)`;
  const agree = main.modelIdsFull.includes(rem);
  return agree
    ? `${rem} (the session's own model reminder; cost-state agrees)`
    : `${rem} (the session's own model reminder) - cost-state says ${cs}: the reminder wins, it is what the session ran on`;
}

// The user stopping a turn is neither an error nor a hook block, and a session whose LAST row is
// the interrupt marker did not close, it was abandoned - both invisible before.
export function interruptLine(main: Stats): string | null {
  if (!main.userInterrupts) return null;
  const ended = main.lastInterruptTs && main.lastTs && main.lastInterruptTs >= main.lastTs;
  return `user interrupts ${main.userInterrupts}${ended ? ' - the session ENDS on one: it was abandoned by hand, not closed' : ''}`;
}

// One SUBTOTAL or TOTAL row of the rollup: the cells the session row fills that add up, the rest blank.
export function sumRow(label: string, tally: Tally, usd: number | null | undefined, corr: { total: number; saved: number }): string {
  return `  ${pad(label, 38)} ${pad('', 12)} ${rpad(fmt(tally.output), 8)} ${rpad(fmt(tally.cacheRead), 11)} ${rpad(tally.msgs, 6)} ${rpad('', 8)} `
    + `${rpad('', 6)} ${rpad('', 9)} ${rpad(priceTable().error ? '-' : fmtUsd(usd), 9)} ${rpad('', 8)} `
    + `${rpad(corr.total ? `${corr.saved}/${corr.total}` : '-', 10)}`;
}
