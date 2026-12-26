import type { Seat, SeatDocs, Session } from './preferences-session-types.mts';
import { ARCH_SEAT, CODE_DOCS, DESIGN_RUN, EVENT, JUDGE, NO_ORDER_SEAT, PERSONAL_DOC, SOURCE } from './preferences-session-consts.mts';
import { blockRow, dropRecord, loadMarks, recordFiles, saveMarks } from './preferences-session-marks.mts';
import { dropMembers } from './preferences-session-members.mts';
import { compactNote, designPush, hostText, memoryText, personalPush, seatPush, toolsText } from './preferences-session-push.mts';
import { partsMarked, recordRun, runKinds, runLive, runOf } from './preferences-session-runs.mts';
import { seatDocs, seatGetsPush, seatOf, stackSeat } from './preferences-session-seats.mts';

const joined = (parts: string[]): string => parts.filter(Boolean).join('\n\n');

export function onStart(s: Session): void {
  const { ctx, input, files, reply } = s;
  const isCompact = input.source === SOURCE.compact;
  const isClear = input.source === SOURCE.clear;
  if (s.hasMembers && (isClear || isCompact)) dropMembers(files, isCompact);
  // A /clear starts a new conversation: the record goes. A compaction keeps it, the run and a seat's architecture
  // hand-over with it: the read hold fires once per session, and the start adds a note naming what was read.
  if (isClear) dropRecord(files);
  const note = isCompact ? compactNote(loadMarks(files)) : '';
  if (input.agent_id) {
    // A seat's own compaction: the personal doc is the main session's, the seat's tool order is its own.
    const tools = input.agent_type && !NO_ORDER_SEAT.test(input.agent_type) ? toolsText(ctx, seatOf(ctx, input.agent_type)) : '';
    const text = joined([tools, hostText(), note]);
    if (text) reply.context(EVENT.start, text);
    return;
  }
  // The personal doc leads: in an output Claude Code caps, the tools line is the part to lose; the host lines are short.
  const personal = personalPush(ctx);
  const rest = joined([personal, toolsText(ctx, null), hostText(), note]);
  const text = joined([rest, memoryText(ctx, rest ? rest.length + 2 : 0)]);
  // A measurement, never a block (`mode`): the usage analyzer's preferences claim reads it.
  if (personal) blockRow(ctx, input, 'preferences-push', `probe: preferences-push - ${PERSONAL_DOC.file}, ${personal.length} chars`, { mode: 'probe' });
  if (text) reply.context(EVENT.start, text);
}

// What a seat's start hands it. The architecture seat outside an architecture run gets nothing (the user's ruling of
// 2026-10-22); every other seat that can write gets the code docs and, with an agent_id, the read mark.
function startDocs(s: Session, definition: Seat): SeatDocs | null {
  const { ctx, input } = s;
  const main = loadMarks(recordFiles(ctx, input.session_id, 'main'));
  const judged = seatDocs(ctx, input.agent_type, runKinds(main.run, partsMarked(main)).arch && runLive(main));
  if (judged) return judged;
  const stack = stackSeat(ctx, input.agent_type);
  if (ARCH_SEAT.test(stack) || JUDGE.test(stack)) return null;
  return seatGetsPush(definition, input.agent_type) ? { defs: CODE_DOCS, kind: 'code', hold: 'edit' } : null;
}
export function onSeatStart(s: Session): void {
  const { ctx, input, files, reply } = s;
  const definition = seatOf(ctx, input.agent_type);
  const tools = NO_ORDER_SEAT.test(String(input.agent_type || '')) ? '' : toolsText(ctx, definition);
  const seat = startDocs(s, definition);
  const docs = seat ? seatPush(ctx, input.agent_id ? files : null, seat, seat.kind === 'architecture' ? { arch: true } : {}) : '';
  const text = joined([docs, tools, hostText()]);
  if (text) reply.context(EVENT.seat, text);
}

// A typed run emits no Skill call: it is recorded here, and a typed review is handed the code docs as a seat is.
export function onTyped(s: Session): void {
  const { ctx, input, files, reply } = s;
  const run = input.agent_id ? '' : runOf(input.command_name);
  if (!run) return;
  const marks = loadMarks(files);
  recordRun(marks, run, input);
  saveMarks(files, marks);
  const isReview = runKinds(run, partsMarked(marks)).review;
  const text = DESIGN_RUN.test(run) ? designPush(ctx, files, marks) : isReview ? seatPush(ctx, files, { defs: CODE_DOCS, kind: 'code' }) : '';
  if (text) reply.context(EVENT.typed, text);
}
