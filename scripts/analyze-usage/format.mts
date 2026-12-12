// small formatting and value helpers shared by the report code.

import { PEM_PRIVATE_G, SECRET_SHAPE_G } from './constants.mts';
import type { Block, ToolUseBlock } from './types.mts';

export const errCode = (e: unknown): unknown => (e instanceof Error && 'code' in e ? e.code : undefined);
export const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const isToolUse = (c: Block): c is ToolUseBlock => c.type === 'tool_use';

// ---------- small helpers ----------

export const fmt = (n: number | null | undefined): string => {
  if (n == null) return '-';
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
};
export const approxTok = (chars: number): number => Math.round(chars / 4);
export const sharePct = (part: number, whole: number): string => `${((100 * part) / whole).toFixed(1)}%`;
export const dur = (ms: number | null | undefined): string => {
  if (!ms || ms < 0) return '-';
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};
export const pad = (s: unknown, w: number): string => String(s).length >= w ? String(s) : String(s) + ' '.repeat(w - String(s).length);
export const rpad = (s: unknown, w: number): string => String(s).length >= w ? String(s) : ' '.repeat(w - String(s).length) + String(s);
export const maskSecrets = (s: unknown): string => String(s == null ? '' : s)
  .replace(SECRET_SHAPE_G, (m) => `<redacted credential (${m.length} chars)>`)
  .replace(PEM_PRIVATE_G, '<redacted PEM private key>');

// ---------- the Conformance section: each claim the stack makes, graded by conformance.mts ----------
// The verdict cites these rows; it never recounts them. One parse of the session, its seats and the state the claims
// read (data/ beside the transcript, else --data-root), graded against meta/conformance.json and every expect.json.
export const cell = (s: unknown): string => maskSecrets(String(s)).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
