// the model price table and the cost of one message.

import fs from 'node:fs';
import path from 'node:path';
import { errorText } from '../core/values.mts';
import { errCode } from './format.mts';
import type { MsgRec, PriceFile, PriceRates, PriceRow, PriceTableState } from './types.mts';

// ---------- list prices ----------
// The cost row prices every API message at LIST price from one dated table - meta/model-prices.json,
// which names its source page and fetch date - so a dollar figure always says what it was priced
// against. Priced from the FOLDED usage per message.id: one response arrives as several rows (1.99
// rows per id across 842 local transcripts, 12,526 ids with output growing row to row), and a
// per-row sum would have billed cache-read 1.92x and output 1.80x (measured 2026-09-23; the folded
// totals sit at a median 1.000 (cache-read) and 0.999 (output) of cost-state's own, 177 sessions).
let priceFile = path.join(import.meta.dirname, '..', '..', 'meta', 'model-prices.json');
let priceCache: PriceTableState | null = null;
export function priceTable(): PriceTableState {
  if (priceCache) return priceCache;
  try {
    const t: PriceFile = JSON.parse(fs.readFileSync(priceFile, 'utf8'));
    if (!Array.isArray(t.models)) throw new Error('no models array');
    priceCache = { table: t, byId: new Map(t.models.map((m): [string, PriceRow] => [m.id, m])) };
  } catch (e) {
    priceCache = { error: errCode(e) === 'ENOENT' ? 'not found' : errorText(e) };
  }
  return priceCache;
}
// The dated IDs of models before the 4.6 generation carry a snapshot date, and the harness can add a
// window suffix (`[1m]`); the table keys the dateless id.
export const priceId = (model: unknown): string => String(model || '').toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
// usage.cache_creation splits a write by TTL, and the two bill differently (1.25x and 2x input) -
// measured locally at 56% 5-minute and 44% 1-hour writes by tokens, so one rate would misprice both.
// Fast mode scales every input column by the row's fast/standard input ratio and bills its own output.
// A row priced by prompt length (`long_prompt`, Claude Haiku 5.5) bills a message whose whole prompt - input, cache
// reads and writes - is over its threshold at the block's rates, every column (the source page, 2026-10-14).
export function messageUsd(row: PriceRow, r: MsgRec): number {
  const p: PriceRates = row.long_prompt && r.u.in + r.u.cr + r.u.cc > row.long_prompt.over ? { ...row, ...row.long_prompt } : row;
  const fast = r.fast && p.fast;
  const f = fast ? fast.input / p.input : 1;
  const w1h = r.split ? Math.min(r.c1h, r.u.cc) : 0;
  const w5 = r.u.cc - w1h;
  return (r.u.in * p.input * f + w5 * p.cache_write_5m * f + w1h * p.cache_write_1h * f
    + r.u.cr * p.cache_read * f + r.u.out * (fast ? fast.output : p.output)) / 1e6;
}
export const fmtUsd = (n: number | null | undefined): string => {
  if (n == null) return '-';
  if (n === 0) return '$0';
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
};

// `--prices <file>` points the cost row at another table than meta/model-prices.json.
export function setPriceFile(file: string): void { priceFile = file; priceCache = null; }
