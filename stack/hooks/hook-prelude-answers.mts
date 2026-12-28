// The transcript rows that show the user: who answered an ask, a typed switch of auto-run, a queued message. Pure - a row or a line in.
// A part of hook-prelude.mts.

import { isPlainObject } from './hook-prelude-constants.mts';
import type { Row } from './hook-prelude-types.mts';
import { modeFlags } from './hook-prelude-flags.mts';
import { harnessPrompt, holdsAutoWord, isTypedCandidate, rowOf, typedRowText } from './hook-prelude-transcript.mts';
import { LOCAL_ONLY_RE } from './hook-prelude-transcript-constants.mts';

// 'on' / 'off' when a typed line switches auto-run (the one parser), else null.
export const autoEventOf = (text: string): string | null => { const f = modeFlags(text); return f.family && f.autoRun ? f.autoRun : null; };
// Who answered an answer row: its own `permissionDecision.source` (2.1.323), else ''. The one reader of it.
export const answerSource = (row: Row | null | undefined): string => { const s = row && row.permissionDecision && row.permissionDecision.source; return typeof s === 'string' ? s : ''; };
// Whether a person gave an answer row's answer (D25): the source opens `user`, never `hook`.
export const byUser = (row: Row | null | undefined): boolean => answerSource(row).startsWith('user');
// Whether a row may be the user's by its origin: a peer's, a task's or a schedule's row is not (queuedText asks the same of a queued one).
export function fromUser(row: Row | null | undefined): boolean
{
    const kind = isPlainObject(row?.origin) ? row.origin.kind : undefined;
    return kind === undefined || kind === 'human';
}
// 'on' / 'off' when a transcript line is the user's row switching auto-run - typed, or queued while a turn ran - else null: the
// one read every judge of auto-run shares. With `session`, a row naming another session is none.
export function typedAutoEvent(line: Buffer | string, session?: string): string | null
{
    if (!holdsAutoWord(line) || !(isTypedCandidate(line) || line.includes('"queued_command"'))) return null;
    const row = rowOf(line);
    if (!row || (session && row.sessionId && row.sessionId !== session)) return null;
    return autoEventOf((fromUser(row) ? typedRowText(row) : '') || queuedText(row));
}
// An answer is the user's only as the result of an AskUserQuestion call (the final review of 2026-10-30 FA-4: an
// `answers`-shaped result under another tool's id counted as one). The ids of the AskUserQuestion calls an assistant row
// makes, and the ids a user row's tool results answer.
export const askCallIds = (row: Row | null | undefined): string[] => { const c = row && row.type === 'assistant' && row.message && row.message.content;
    return Array.isArray(c) ? c.filter((b) => b && b.type === 'tool_use' && b.name === 'AskUserQuestion' && typeof b.id === 'string').map((b) => b.id) : []; };
export const resultIds = (row: Row | null | undefined): string[] => { const c = row && row.type === 'user' && row.message && row.message.content;
    return Array.isArray(c) ? c.filter((b) => b && b.type === 'tool_result' && typeof b.tool_use_id === 'string').map((b) => b.tool_use_id) : []; };
// A message the user typed while a turn ran is a `queued_command` attachment, never a typed row. Only origin `human`
// counts, with text of its own: a task notice, a seat's message and a hook's text are no person. That text, else ''.
export function queuedText(row: Row | null): string
{
    const att = row && row.type === 'attachment' && !row.isMeta && !row.isSidechain && isPlainObject(row.attachment) ? row.attachment : null;
    if (!att || att.type !== 'queued_command' || !isPlainObject(att.origin) || att.origin.kind !== 'human') return '';
    const prompt: unknown = att.prompt;
    const text = typeof prompt === 'string' ? prompt
        : Array.isArray(prompt) ? prompt.map((part) => (isPlainObject(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
    return text.trim() !== '' && !harnessPrompt(text) && !LOCAL_ONLY_RE.test(text) ? text : '';
}
