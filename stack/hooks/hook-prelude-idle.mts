// Whether a compaction was the idle one Claude Code starts by itself. Pure: rows, numbers and an environment in.
// A part of hook-prelude.mts.

import { IDLE_GAP_MS, IDLE_MIN_TOKENS, IDLE_MIN_TOKENS_FLOOR, IDLE_NOTICE_RE } from './hook-prelude-constants.mts';
import { LOCAL_ONLY_RE } from './hook-prelude-transcript-constants.mts';
import type { Env, Row } from './hook-prelude-types.mts';

// IDLE COMPACTION (2026-10-30): Claude Code compacts a session on its own about an hour after the last reply, before the
// prompt cache expires (`idleCompaction`, on by default), once its context is at or over CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS
// (code.claude.com/docs/en/env-vars: default 200000, a value under 100000 raised to it, one that is no positive whole
// number ignored). Its boundary says only `trigger: auto`; the `system` / `informational` row after it ('Compacted while
// idle, ...') is written after the compact start's hooks run, so a hook judges by the timing and fresh-session.mts's settle
// pass confirms from the notice. Such a compaction is no context limit, so it lowers no fresh-session trigger. The notice
// has two spellings: the terminal's, and VS Code's and the desktop app's ('Compacted using a summary written while you were
// away', code.claude.com/docs/en/settings-reference, 'Idle compaction in VS Code and the desktop app').
export function idleFloor(env?: Env): number
{
    const raw = String((env || process.env).CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS || '').trim();
    const n = /^\d+$/.test(raw) ? Number(raw) : 0;
    return n > 0 ? Math.max(n, IDLE_MIN_TOKENS_FLOOR) : IDLE_MIN_TOKENS;
}
export function isIdleNotice(row: Row | null | undefined): boolean
{
    if (!row || row.type !== 'system' || row.subtype !== 'informational') return false;
    const c = row.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text || '').join('') : '';
    return IDLE_NOTICE_RE.test(text);
}
export function localOnlyRow(row: Row | null | undefined): boolean
{
    if (!row || row.type !== 'user') return false;
    if (row.isMeta || row.isCompactSummary) return true;
    const c = row.message && row.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
    return LOCAL_ONLY_RE.test(text);
}
// The timing verdict: 50 minutes or more from the last reply to the compaction's start, nothing since that could start a
// model call, and the context at or over the idle floor.
export function idleByTiming({ gapMs, promptSince, preTokens, floor }: { gapMs?: number | undefined; promptSince?: unknown; preTokens?: number | undefined; floor?: number | undefined } = {}): boolean
{
    if (gapMs === undefined || preTokens === undefined || floor === undefined || ![gapMs, preTokens, floor].every(Number.isFinite)) return false;
    return gapMs >= IDLE_GAP_MS && !promptSince && preTokens >= floor;
}
