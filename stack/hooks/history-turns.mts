// history-turns.mts - what a chat said, out of a pass's transcript rows: each turn's words the PERSON typed and the turn's
// last reply. Pure: rows in. No tool result, notice, seat's or other agent's row, hook text or command expansion is a
// person's (typed-request.mts decides, with the harness's own shapes left out here). Part of the history engine (HOOK_ENGINES).

import { scrubLines } from './history-base.mts';
import { COMMAND_ARGS_RE, COMMAND_NAME_RE, COMMAND_RE, INJECTED_RE, NOT_ASKED_RE, RECORD_BYTES_MAX, SAID_CAP, SYNTHETIC_MODEL, TEXT_CAP, TURNS_KEPT } from './history-constants.mts';
import type { Tracked, TranscriptRow, Turn } from './history-types.mts';
import { ENTRY_TYPE } from './typed-request-constants.mts';
import { isPart, textOf, typedRequestOf } from './typed-request.mts';
import type { TranscriptEntry } from './typed-request-types.mts';

// The words of a typed request, a slash command as `/name arguments`; '' for a row that is nobody's typing.
export function askedOf(row: TranscriptRow): string {
  const entry = row as TranscriptEntry;
  const content = entry.message && entry.message.content;
  if (row.isSidechain || (Array.isArray(content) && content.some((part) => isPart(part) && part.type === 'tool_result'))) return '';
  const said = (typedRequestOf(entry) || '').replace(INJECTED_RE, ' ').trim();
  if (!said || NOT_ASKED_RE.test(said)) return '';
  if (!COMMAND_RE.test(said)) return said;
  return `${COMMAND_NAME_RE.exec(said)?.[1] ?? ''} ${COMMAND_ARGS_RE.exec(said)?.[1] ?? ''}`.trim();
}

const replyOf = (row: TranscriptRow): string => {
  const entry = row as TranscriptEntry & { message?: { model?: unknown } };
  if (row.isSidechain || entry.type !== ENTRY_TYPE.assistant || entry.message?.model === SYNTHETIC_MODEL) return '';
  return textOf(entry).trim();
};

// The turns after these rows: a typed request opens one, and each later reply text takes the place of its `said`.
// Where anything here throws, the mask included, the pass saves no turn: `turns` come back as they were.
export function turnsAfter(turns: Turn[], rows: (TranscriptRow | null)[], mask: (text: unknown, cap: number) => string = scrubLines): Turn[] {
  const out = turns.slice();
  try {
    for (const row of rows) {
      if (!row) continue;
      const asked = askedOf(row);
      if (asked) {
        const queued = (row as TranscriptEntry).type === 'attachment';
        out.push({ ts: String(row.timestamp || ''), asked: mask(asked, TEXT_CAP), said: '', ...(queued ? { queued } : {}) });
        continue;
      }
      const said = replyOf(row);
      const last = out[out.length - 1];
      if (said && last) out[out.length - 1] = { ...last, said: mask(said, SAID_CAP) };
    }
  } catch { return turns; }
  return out.slice(-TURNS_KEPT);
}

// The record with its oldest turns dropped until it is under its size.
export function fitted(entry: Tracked, bytesOf: (text: string) => number): Tracked {
  if (!entry.turns) return entry;
  const turns = entry.turns.slice();
  let out: Tracked = { ...entry, turns };
  while (turns.length && bytesOf(JSON.stringify(out, null, 1)) > RECORD_BYTES_MAX) { turns.shift(); out = { ...entry, turns }; }
  return out;
}
