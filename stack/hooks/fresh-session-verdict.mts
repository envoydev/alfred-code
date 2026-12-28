// fresh-session-verdict.mts - the cold floor, the cache-aware verdict and the idle wait, from fresh-session.mts.
import fs from 'fs';
import path from 'path';
import { CACHE_LIFE_MS, CACHE_READ_RATES, HOUR_MS, IDLE_WAIT_FALLBACK_MS, OTHER_READ_RATE, RESUME_READ, TAIL_SMALL, TAIL_SMALL_WIDE, WRITE_RATES } from './fresh-session-constants.mts';
import { hookLogDir, transcriptTail } from './fresh-session-effects.mts';
import { firstInFile } from './fresh-session-scan.mts';
import { freshSessionState } from './fresh-session-state.mts';
import type { Env, Ttl, Usage, Verdict } from './fresh-session-types.mts';
import { afterHoursOf, modelKey, paybackOf, sessionModelId } from './fresh-session-window.mts';
import * as prelude from './hook-prelude.mts';

// The context of one reply: what its call read from the cache, wrote to it and sent past it.
export const contextTokens = (u: Usage): number => (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.input_tokens || 0);

// --- what a fresh session restarts at: the session's own cold floor ---------------------------
// A large share of the carry can be the INSTALL's own standing inventory - system prompt, CLAUDE.md, the always-on
// rules - which a fresh session pays again on its first message (87k-134k across the nine audited projects). The
// verdict below prices that restart against the warm cache.
// The floor is the FIRST main-session reply's usage, read forward from the head in 512KB chunks up to 8MB: a head of
// attachment rows or a long paste once hid it in a single 512KB read (and the floor then read as unmeasured), and a
// sidechain or `<synthetic>` row stood in for it. Memoized per payload.
function replyUsage(line: string): Usage | null {
  if (!line.includes('"assistant"')) return null;
  let o;
  try { o = JSON.parse(line); } catch { return null; }   // a partial or shapeless row - keep looking
  if (!o || o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') return null;
  const u = o.message.usage && typeof o.message.usage === 'object' ? o.message.usage : null;
  // a reply that reports no tokens (an error row) is no floor - one read as 0 left the session unmeasured for good
  return u && contextTokens(u) > 0 ? u : null;
}
function readFloor(): void {
  if (freshSessionState._floor !== undefined) return;
  const file = freshSessionState.payload.transcript_path;
  const usage = file ? firstInFile(file, replyUsage) : null;
  freshSessionState._firstUsage = usage;
  freshSessionState._floor = usage && contextTokens(usage);
}
export function coldFloor(): number | null { readFloor(); return freshSessionState._floor as number | null; }
// The first reply's usage object (its cached share is reported beside the verdict); null when the floor is unread.
function firstUsage(): Usage | null { readFloor(); return freshSessionState._firstUsage as Usage | null; }
// --- the cache-aware VERDICT: does a fresh session pay back with the prompt cache warm? ---------------------------------
// Prices in thousandths of the model's input price, held equal to meta/model-prices.json by fresh-verdict.test.mts: a
// cached re-read per model, a new cache write per TTL. Continuing re-reads this session's carry every message; a fresh
// session writes its floor new (a full write - sequential sessions rarely share a prefix) and re-reads what a resume
// reads (RESUME_READ, an upper bound). Over P messages fresh is cheaper exactly when G * (w - r) < P * (ctx - G) * r,
// G = F + R - every term an integer, so the boundary is exact. The cache is judged warm on every route: by the time a
// hook speaks the request it rides has already been paid (spec 2026-10-28, 'The finding that shapes the design').
export function readRateOf(id: unknown): number {
  const key = modelKey(id, Object.keys(CACHE_READ_RATES));
  return key ? (CACHE_READ_RATES[key] as number) : OTHER_READ_RATE;
}
// The session's cache TTL: the newest main-session reply that WROTE cache says which (`cache_creation`'s 1h or 5m
// split), read backward from a 64KB tail widened once to 1MB. It reads on past a `compact_boundary` - the TTL is the
// session's, not the context's - and skips a line that does not parse (the tail's cut first one included). No split
// found is the API default, 5m. `version` is the newest parsed row's Claude Code version. Memoized per payload.
export function cacheTtl(): Ttl {
  if (freshSessionState._ttl === undefined) freshSessionState._ttl = readTtl();
  return freshSessionState._ttl;
}
function readTtl(span: number = TAIL_SMALL): Ttl {
  let version: string | null = null;
  const tail = transcriptTail(span);
  if (tail) {
    const lines = tail.bytes.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]) continue;
      let o;
      try { o = JSON.parse(lines[i] as string); } catch { continue; }
      if (!o || typeof o !== 'object') continue;
      if (version === null && typeof o.version === 'string') version = o.version;
      if (o.type !== 'assistant' || o.isSidechain || !o.message || o.message.model === '<synthetic>') continue;
      const split = o.message.usage && o.message.usage.cache_creation;
      if (!split) continue;
      if (split.ephemeral_1h_input_tokens > 0) return { ttl: '1h', ttlFrom: 'split', version };
      if (split.ephemeral_5m_input_tokens > 0) return { ttl: '5m', ttlFrom: 'split', version };
    }
    if (tail.start > 0 && span < TAIL_SMALL_WIDE) return readTtl(TAIL_SMALL_WIDE);
  }
  return { ttl: '5m', ttlFrom: 'fallback', version };
}
// ---- the idle wait (usage audit 2026-11-03 U16) ---------------------------------------------------------------------------
// How long a session sits idle before the prompt that ends the gap, or an ask answered after one, is offered a fresh
// session. It waited ALFRED_CODE_FRESH_SESSION_AFTER_HOURS, seeded 2 - past the cache life on every route: a subscription's
// main conversation caches for 1h, credits, an API key or a cloud provider for 5m, a subagent for 5m, and
// `promptCacheTtl` / `CLAUDE_CODE_PROMPT_CACHE_TTL` pick either (code.claude.com/docs/en/prompt-caching, 'Which TTL each
// request gets'). So the gap's first message had paid the cold re-write an hour or more before anyone was asked. The wait
// now FOLLOWS THE CACHE: the life the session's last main-conversation reply wrote, read by the host's own reader (the
// HOST ADAPTER below). A host that keeps no such record, or a reply that wrote none, takes the neutral fallback - the
// explicit setting, else one hour. An explicit hour count overrides on every host, and `0` turns the route off.
// THE HOST ADAPTER. A reader per host takes the newest main-conversation reply's usage and answers the cache life that
// reply wrote, in ms, or null for none. Claude Code's transcript records it as `message.usage.cache_creation` -
// `ephemeral_1h_input_tokens` / `ephemeral_5m_input_tokens` - the 1h split first, as cacheTtl reads it. Cursor and Codex
// keep no such record, so they have no reader and every reply there takes the fallback.
function claudeCodeCacheLife(usage: unknown): number | null {
  const split = usage && typeof usage === 'object' ? (usage as Usage).cache_creation : null;
  if (!split || typeof split !== 'object') return null;
  if (Number(split.ephemeral_1h_input_tokens) > 0) return CACHE_LIFE_MS['1h'];
  if (Number(split.ephemeral_5m_input_tokens) > 0) return CACHE_LIFE_MS['5m'];
  return null;
}
const CACHE_LIFE_READERS: Readonly<Record<string, (usage: unknown) => number | null>> = Object.freeze({ 'claude-code': claudeCodeCacheLife });
// The host that sent the payload: Cursor by the payload alone (hook-prelude.mts cursorHost, never the environment), else
// Claude Code. A host this file cannot tell apart reads as Claude Code, whose reader finds no split in a record it did not write.
export function hostOf(p: unknown = freshSessionState.payload): string {
  // Only a plain object can carry a Cursor field; null, an array or a scalar reads as the empty payload.
  const input = p !== null && typeof p === 'object' && !Array.isArray(p) ? p : {};
  try { if (typeof prelude.cursorHost === 'function' && prelude.cursorHost(input)) return 'cursor'; } catch { /* read as Claude Code */ }
  return 'claude-code';
}
export function cacheLifeOf(usage: unknown, host: string = hostOf()): number | null {
  const reader = Object.prototype.hasOwnProperty.call(CACHE_LIFE_READERS, host) ? CACHE_LIFE_READERS[host] : null;
  if (!reader) return null;
  try { return reader(usage); } catch { return null; }
}
// The wait: { ms, from } - 'setting' (an explicit hour count; ms 0 is off), 'cache' (the life the reply wrote) or
// 'fallback' (no record: one hour).
export function idleWait(usage: unknown, env: Env = process.env, host: string = hostOf()): { ms: number, from: string } {
  const hours = afterHoursOf(env);
  if (hours !== null) return { ms: hours * HOUR_MS, from: 'setting' };
  const life = cacheLifeOf(usage, host);
  return life ? { ms: life, from: 'cache' } : { ms: IDLE_WAIT_FALLBACK_MS, from: 'fallback' };
}
// A gap as the texts print it: whole minutes under an hour ('6 min'), else hours to one decimal ('2.1h').
export const gapText = (ms: number): string => (ms < HOUR_MS ? `${Math.max(1, Math.round(ms / 60000))} min` : `${(ms / HOUR_MS).toFixed(1)}h`);
// The verdict at this carry. No reading (ctx 0), an unmeasured floor and P 0 each answer no: the arithmetic cannot be
// done, and no route offers at an unknown carry. `breakEven` is the messages fresh needs to pay back, rounded up; null
// when the carry is no more than G (or unread). `readShare` is reported, never priced.
export function freshVerdict(ctx: unknown): Verdict {
  const floor = coldFloor() as number;
  const unmeasured = !(floor > 0);
  const { ttl, ttlFrom, version } = cacheTtl();
  const readRate = readRateOf(sessionModelId());
  const writeRate = WRITE_RATES[ttl];
  const payback = paybackOf();
  const u = firstUsage();
  const readShare = unmeasured || !u ? null : Math.round(1000 * (u.cache_read_input_tokens || 0) / floor) / 1000;
  const carry = Number(ctx) > 0 ? Math.floor(Number(ctx)) : 0;
  const G = unmeasured ? null : floor + RESUME_READ;
  let breakEven: number | null = null;
  let pays = false;
  if (carry > 0 && G !== null && carry > G) {
    const cost = G * (writeRate - readRate);
    const saving = (carry - G) * readRate;
    breakEven = Math.floor(cost / saving);
    if (breakEven * saving < cost) breakEven += 1;   // integer ceiling, whatever the float quotient rounded to
    pays = payback > 0 && cost < payback * saving;
  }
  return { pays, ttl, ttlFrom, version, readRate, writeRate, floor: unmeasured ? null : floor, resumeRead: RESUME_READ, readShare, payback, breakEven, unmeasured };
}
// A rate in thousandths as the texts print it: 50 -> '0.05x', 2000 -> '2x'.
export const rateX = (thousandths: number): string => `${Number((thousandths / 1000).toFixed(3))}x`;
const kTokens = (n: number): string => `~${Math.round(n / 1000)}k`;
// What the hooks say (spec section 3): the two absolute numbers and the break-even, never a ratio of the carry.
export function payText(ctx: number, v: Verdict | null | undefined): string {
  if (!v || !v.pays) return '';
  return `This session carries ${kTokens(ctx)} tokens per message; with the cache warm (${v.ttl} TTL) a turn re-reads it at ${rateX(v.readRate)} the input price. `
    + `A fresh session restarts at ${kTokens(v.floor as number)}, written new at ${rateX(v.writeRate)}, and pays back in about ${v.breakEven} messages.`;
}
export function notPayText(ctx: number, v: Verdict | null | undefined): string {
  if (!v || v.pays || v.unmeasured || !(ctx > 0)) return '';
  if (v.payback === 0) return `This session carries ${kTokens(ctx)} tokens per message; fresh-session offers are off here (ALFRED_CODE_FRESH_SESSION_PAYBACK is 0).`;
  if (v.breakEven === null) {
    return `This session carries ${kTokens(ctx)} tokens per message, no more than a fresh session's ${kTokens(v.floor as number)} floor plus the ${kTokens(v.resumeRead)} it re-reads, `
      + 'so a fresh session saves nothing.';
  }
  return `This session carries ${kTokens(ctx)} tokens per message; with the cache warm (${v.ttl} TTL) a turn re-reads it at ${rateX(v.readRate)}. `
    + `A fresh session restarts at ${kTokens(v.floor as number)}, written new at ${rateX(v.writeRate)}, and would pay back only after about ${v.breakEven} messages, `
    + (v.breakEven > v.payback ? `past the ${v.payback}-message window.` : `no sooner than the ${v.payback}-message window ends.`);
}
// The verdict's probe row for the hook-blocks ledger (`mode: probe`, which the block rate skips): what each route decided,
// beside the retired 40% rule's answer (`share40`; an unread floor or carry answered yes), so a suppressed offer counts.
export function verdictRow(route: string, ctx: number, v: Verdict) {
  const floor = v.floor as number;
  return {
    mode: 'probe', kind: 'fresh-verdict', reason: `probe: fresh-session verdict on the ${route} route - ${v.pays ? 'pays' : 'does not pay'}`,
    detail: {
      route, ctx, floor, ttl: v.ttl, ttlFrom: v.ttlFrom, version: v.version, readRate: v.readRate, readShare: v.readShare,
      breakEven: v.breakEven, payback: v.payback, resumeRead: v.resumeRead, pays: v.pays,
      share40: !(ctx > 0) || !(floor > 0) ? true : (ctx - floor) >= ctx * 0.4,
      // nobody at the terminal: such a row was never put to a person, so the reopen counts can leave it out
      unattended: typeof prelude.unattended === 'function' ? !!prelude.unattended(freshSessionState.payload) : false,
    },
  };
}
// That row at most once per session per route per value of `pays` (an exclusive marker in the hook log dir); null when
// it was written already or the marker cannot be.
export function verdictProbe(route: string, ctx: number, v: Verdict): ReturnType<typeof verdictRow> | null {
  try {
    const dir = hookLogDir();
    const key = String(freshSessionState.payload.session_id || freshSessionState.payload.transcript_path || 'nosession').replace(/[^\w-]/g, '_').slice(-80);
    fs.writeFileSync(path.join(dir, `guard-fresh-verdict-${key}-${String(route).replace(/[^\w-]/g, '_')}-${v.pays}`), new Date().toISOString(), { flag: 'wx' });
    if (typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'guard-fresh-verdict-');
  } catch { return null; }
  return verdictRow(route, ctx, v);
}
// True when a fresh session is worth offering: the verdict pays. An unread floor or carry answers no.
export function worthResuming(ctx: unknown): boolean {
  return freshVerdict(ctx).pays;
}
// The context the LAST assistant message carried, read BACKWARDS from a small tail - for a hook that
// fires on every tool call, where the Stop hooks' 512KB forward scan would be paid hundreds of times
// a session. A tail holding no usage row widens once; anything unreadable is 0 (nothing to report).
export function contextNow(span: number = TAIL_SMALL): number {
  const tail = transcriptTail(span);
  if (!tail) return 0;
  const lines = tail.bytes.toString('utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    // A compaction boundary ends the read: a usage row above it is the PRE-compaction context, and reading it 12s after
    // the compaction reported 315,542 where the real context was 98,553 (audit 2026-10-10 C08) - unknown until the
    // first assistant row after the boundary lands.
    if ((lines[i] as string).includes('"compact_boundary"')) {
      try { if (JSON.parse(lines[i] as string).subtype === 'compact_boundary') return 0; } catch { /* a cut row - read on */ }
    }
    if (!(lines[i] as string).includes('"usage"')) continue;
    try {
      const o = JSON.parse(lines[i] as string);
      const u = o.type === 'assistant' && o.message && o.message.model !== '<synthetic>' && o.message.usage;
      if (u) return contextTokens(u);
    } catch { /* partial first line of the tail - skip */ }
  }
  return tail.start > 0 && span < TAIL_SMALL_WIDE ? contextNow(TAIL_SMALL_WIDE) : 0;
}
