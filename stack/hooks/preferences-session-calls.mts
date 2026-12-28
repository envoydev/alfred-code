import path from 'node:path';
import type { Context, Marks, Need, SeatDocs, Session } from './preferences-session-types.mts';
import { forgeLib, shellReader } from './preferences-session-base.mts';
import { CODE_DOCS, CODE_MIN_ROOM, DESIGN_RUN, EDIT_TOOLS, EVENT, FS_COPY, FS_COPY_KEYS, FS_DRY_RUN, FS_PATH_KEYS, FS_WRITE, GIT_DOC, GREP_STEER, INLINE_CAP, MCP_TOOL, NAV_EDIT, NAV_READ, NO_RECORD, READ_PATH, RUN_KEYS } from './preferences-session-consts.mts';
import { inPrefs, readDoc, readDocs, readMarks } from './preferences-session-files.mts';
import { lockRecord } from './hook-lock.mts';
import { addMarks, blockRow, loadMarks, recordFiles, saveMarks } from './preferences-session-marks.mts';
import { entryPieces } from './preferences-session-members.mts';
import { codeNeeds, codeReason, docRead, gitReason } from './preferences-session-needs.mts';
import { exempt, isShell, real, relOf } from './preferences-session-paths.mts';
import { designPush } from './preferences-session-push.mts';
import { endRun, partsMarked, recordRun, runKinds, runLive, runOf } from './preferences-session-runs.mts';
import { seatDocs } from './preferences-session-seats.mts';
import { gitWrites, mcpGitWrite, shellMarks, shellReads, shellTargets } from './preferences-session-shell.mts';

// What a call changes: the files it writes, and whether it is a git write.
interface Change { targets: string[]; git: boolean }
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// ---- the docs beside a call that runs -----------------------------------------------------------------------------
// The next part of the docs as context beside a call that is let run. With nowhere to keep the record it would repeat at
// every call, so the docs are only named, to be read `before`.
function contextFor(s: Session, marks: Marks, needs: Need[], seat: { mode: 'read' | 'review'; kind: string; before: string; tail: string }): void {
  const handed = codeReason(s.ctx, needs, [], INLINE_CAP, true, seat.mode, seat.kind);
  for (const key of handed.marks) marks[key] = true;
  if (!saveMarks(s.files, marks)) { s.reply.context(EVENT.call, unrecorded(needs.map((n) => n.doc.rel), seat.before)); return; }
  const whole = `${handed.text}${seat.tail}`;
  blockRow(s.ctx, s.input, seat.mode, whole, { mode: 'context' });
  s.reply.context(EVENT.call, whole);
}
const unrecorded = (rels: string[], before: string): string => `${NO_RECORD} - read ${rels.join(', ')} before ${before}.`;

// Who reads against the docs: a seat by its type, the main session while a review run is on.
function readerOf(s: Session, marks: Marks): SeatDocs | null {
  if (s.input.agent_id) return seatDocs(s.base, s.input.agent_type, Boolean(marks.arch));
  return runKinds(marks.run, partsMarked(marks)).review ? { defs: CODE_DOCS, kind: 'code' } : null;
}
// A read that brings the next part of the docs `seat` names; false once every entry has come, or once the main session's
// review run has ended (its record then drops the run, so no later read reads the transcript again).
function handNextPart(s: Session, marks: Marks, seat: SeatDocs, isGrep: boolean): boolean {
  const needs = codeNeeds(readDocs(s.ctx, seat.defs), marks, [], true);
  if (!needs.length) return false;
  if (!s.input.agent_id && !runLive(marks)) {
    endRun(marks);
    saveMarks(s.files, marks);
    return false;
  }
  contextFor(s, marks, needs, { mode: 'read', kind: seat.kind, before: 'your findings', tail: isGrep ? `\n${GREP_STEER}` : '' });
  return true;
}

// ---- the calls ----------------------------------------------------------------------------------------------------
// A review call runs with the docs beside it, its later parts with the run's reads (handNextPart); the call's id stays in the
// record, so another hook's refusal of it still ends the run.
function onSkill(s: Session, marks: Marks): void {
  const run = s.input.agent_id ? '' : runOf(s.input.tool_input?.skill);
  if (!run) return;
  recordRun(marks, run, s.input);
  saveMarks(s.files, marks);
  if (DESIGN_RUN.test(run)) {
    const design = designPush(s.ctx, s.files, marks);
    if (design) s.reply.context(EVENT.call, design);
    return;
  }
  if (!runKinds(run, partsMarked(marks)).review) return;
  const needs = codeNeeds(readDocs(s.ctx, CODE_DOCS), marks, [], true);
  if (needs.length) contextFor(s, marks, needs, { mode: 'review', kind: 'code', before: 'this review', tail: '' });
}

function onRead(s: Session, marks: Marks, cwd: string): void {
  const name = String(s.input.tool_name);
  const args = s.input.tool_input ?? {};
  if (name === 'Read') addMarks(s.files, marks, readMarks(s.ctx, args, cwd));
  const key = READ_PATH.get(name);
  const raw = key ? text(args[key]) : '';
  if (name === 'Read' && !raw) return;
  if (raw && inPrefs(s.ctx, real(path.resolve(cwd, raw)))) return;   // the docs themselves, the ancestors' included, are never held
  const seat = readerOf(s, marks);
  if (seat) handNextPart(s, marks, seat, name === 'Grep');
}

// A shell command marks the docs it reads, and a seat's `cat` or `grep` of code reads as its Read does (the user's ruling of
// 2026-10-22). Null where the command is answered already.
function shellChange(s: Session, marks: Marks, cwd: string): Change | null {
  const command = text(s.input.tool_input?.command);
  if (!command) return null;
  const targets = s.owner ? s.owner.targets : shellTargets(command, cwd);
  addMarks(s.files, marks, shellMarks(s.ctx, command, targets, cwd));
  const seat = readerOf(s, marks);
  const reads = seat ? shellReads(s.ctx, command, cwd) : null;
  if (seat && reads && handNextPart(s, marks, seat, reads.grep)) return null;
  return { targets, git: s.owner ? s.owner.git : gitWrites(command, cwd) };
}
function serverChange(s: Session, cwd: string): Change | null {
  const name = String(s.input.tool_name);
  const args = s.input.tool_input ?? {};
  if (FS_DRY_RUN.test(name) && args.dryRun === true) return null;
  const written = (FS_COPY.test(name) ? FS_COPY_KEYS : FS_PATH_KEYS).map((key) => text(args[key])).filter(Boolean);
  if (!written.length) return null;
  if (s.owner?.targets.length) return { targets: s.owner.targets, git: false };
  return { targets: s.owner?.file ? [s.owner.file] : written.map((file) => path.resolve(cwd, file)), git: false };
}
// What the call changes, or null where it changes nothing this hook holds.
function changeOf(s: Session, marks: Marks, cwd: string): Change | null {
  const name = String(s.input.tool_name || '');
  const args = s.input.tool_input ?? {};
  const oneFile = (file: string, from: string): Change => ({ targets: file ? [s.owner?.file || path.resolve(from, file)] : [], git: false });
  if (EDIT_TOOLS.test(name)) return oneFile(text(args.file_path) || text(args.notebook_path), cwd);
  if (NAV_EDIT.test(name)) return oneFile(text(args.relative_path), s.start);
  if (isShell(name) && shellReader) return shellChange(s, marks, cwd);
  if (FS_WRITE.test(name)) return serverChange(s, cwd);
  if (MCP_TOOL.test(name) && forgeLib) return mcpGitWrite(s.input) ? { targets: [], git: true } : null;
  return null;
}

// ---- the hold -----------------------------------------------------------------------------------------------------
interface Hold { reasons: string[]; marks: string[]; kinds: string[]; rels: string[] }
function holdFor(ctx: Context, marks: Marks, change: Change): Hold {
  const hold: Hold = { reasons: [], marks: [], kinds: [], rels: [] };
  let room = INLINE_CAP;
  const gitDoc = change.git && !marks[GIT_DOC.key] ? readDoc(ctx, GIT_DOC) : null;
  if (gitDoc && !docRead(gitDoc, marks)) {
    const handed = gitReason(gitDoc, room);
    hold.reasons.push(handed.text); hold.marks.push(GIT_DOC.key); hold.kinds.push('git'); hold.rels.push(gitDoc.rel);
    room -= handed.used;
  }
  const editing = change.targets.filter((file) => !exempt(ctx, file)).map((file) => relOf(ctx, file)).filter((rel) => rel !== null);
  const needs = editing.length ? codeNeeds(readDocs(ctx, CODE_DOCS), marks, editing, false) : [];
  if (needs.length && room >= CODE_MIN_ROOM) {
    const handed = codeReason(ctx, needs, editing, room, room === INLINE_CAP);
    hold.reasons.push(handed.text); hold.marks.push(...handed.marks); hold.kinds.push('code'); hold.rels.push(...needs.map((n) => n.doc.rel));
  }
  return hold;
}
function holdChange(s: Session, marks: Marks, change: Change): void {
  const hold = holdFor(s.ctx, marks, change);
  if (!hold.reasons.length) return;
  for (const key of hold.marks) marks[key] = true;
  // Nowhere to keep the record: a hold here would repeat at every call, so the call passes with the docs named.
  if (!saveMarks(s.files, marks)) { s.reply.context(EVENT.call, unrecorded(hold.rels, 'this change')); return; }
  const reason = hold.reasons.join('\n\n');
  s.reply.hold(s.input, reason);
  blockRow(s.ctx, s.input, hold.kinds.join('+'), reason);
}

// A call's marks: the actor's own, and in a member the run of the start's record, which is where the run is kept.
function callMarks(s: Session): Marks {
  const marks = loadMarks(s.files);
  if (!s.isMember) return marks;
  const atStart = loadMarks(recordFiles(s.base, s.input.session_id, s.actor));
  for (const key of RUN_KEYS) { if (atStart[key] === undefined) delete marks[key]; else marks[key] = atStart[key]; }
  return marks;
}
export function onCall(s: Session): void {
  const { input, start } = s;
  const cwd = text(input.cwd) ? path.resolve(start, text(input.cwd)) : start;
  const name = String(input.tool_name || '');
  lockRecord(s.files);
  const marks = callMarks(s);
  if (s.isMember && marks.entered !== true) s.reply.owe(entryPieces(s.ctx, s.base, input, s.files, marks));
  if (name === 'Skill') { onSkill(s, marks); return; }
  if (READ_PATH.has(name) || NAV_READ.test(name)) { onRead(s, marks, cwd); return; }
  const change = changeOf(s, marks, cwd);
  if (change) holdChange(s, marks, change);
}
