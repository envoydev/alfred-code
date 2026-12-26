import fs from 'node:fs';
import type { HookInput, Marks, RunKinds, TranscriptRow } from './preferences-session-types.mts';
import { layout, prelude, runStore } from './preferences-session-base.mts';
import { ARCH_RUN, EVENT, EVERY_TYPE_PART, GO_ON, HARNESS_ROW, QUALITY_TYPE, RESUME_ANYWAY, REVIEW_RUN, RUN_NAME, RUN_TAIL } from './preferences-session-consts.mts';
import { readBytes } from './preferences-session-files.mts';

export function runOf(name: unknown): string {
  const run = String(name || '').trim().replace(/^\//, '');
  return RUN_NAME.test(run) ? run : '';
}
// The types a session record holds. A record an older version wrote has one `part`, 'chain' for every type.
export function partsMarked(marks: { parts?: unknown; part?: unknown }): string[] | undefined {
  if (Array.isArray(marks.parts)) return marks.parts.map(String);
  if (marks.part === EVERY_TYPE_PART) return Object.values(QUALITY_TYPE);
  return typeof marks.part === 'string' && marks.part ? [marks.part] : undefined;
}
// A capture-quality or loop-quality run goes by its types (hook-prelude.mts qualityParts, recorded beside the run; an older copy's
// capture name is read from its words there): the code and architecture types review the code, the architecture type reads the
// architecture doc.
export function runKinds(run: unknown, parts: readonly string[] | undefined): RunKinds {
  const name = String(run || '');
  const lib = prelude();
  const held = parts ?? (lib && typeof lib.qualityParts === 'function' ? lib.qualityParts(name, '') : []);
  const arch = ARCH_RUN.test(name) || held.includes(QUALITY_TYPE.architecture);
  return { review: arch || REVIEW_RUN.test(name) || held.includes(QUALITY_TYPE.code), arch };
}
// The words behind a run's command. An expansion with no command_args reads them from the typed prompt minus its command, as
// the start hook does.
function argsOf(input: HookInput): unknown {
  if (input.hook_event_name !== EVENT.typed) return input.tool_input?.args;
  return typeof input.command_args === 'string' ? input.command_args : String(input.prompt || '').replace(/^\s*\/[A-Za-z0-9:_-]+\s*/, '');
}
// A resume names no type: the run file's open ones are read, by the choice `quality-run.js resume` itself makes. None reads as every type.
function openTypes(input: HookInput, skill: 'capture' | 'loop', args: unknown): string[] | null {
  try {
    const store = runStore();
    return store && layout ? store.openParts(layout.sessionRoot(String(input.cwd || '')), skill, String(input.session_id || ''), RESUME_ANYWAY.test(String(args ?? ''))) : null;
  } catch { return null; }
}
// A run starts where the transcript stood when it was recorded, and ends at the user's next typed turn - any but the run's
// own command row: read only at an architecture analyzer's start and a reviewing main session's read while entries are left,
// never per prompt. No transcript, or one that cannot be read, keeps the run.
export function recordRun(marks: Marks, run: string, input: HookInput): void {
  endRun(marks);
  marks.run = run;
  const args = argsOf(input);
  const lib = prelude();
  const parts = lib && typeof lib.qualityParts === 'function' ? lib.qualityParts(run, args, (skill) => openTypes(input, skill, args)) : [];
  if (parts.length) marks.parts = parts;
  // The call's id: a hook that refused the call (the built-in review's deny, the fresh-session hold) ends the run at its
  // first read that would bring docs, where the record was made before anyone knew the call would run.
  if (input.tool_use_id) marks.runId = String(input.tool_use_id);
  const file = typeof input.transcript_path === 'string' ? input.transcript_path : '';
  if (!file) return;
  marks.runFile = file;
  marks.runAt = 0;
  try { marks.runAt = fs.statSync(file).size; } catch { /* not there yet: the whole file is after the start */ }
}
export function endRun(marks: Marks): void {
  delete marks.run; delete marks.parts; delete marks.part; delete marks.runAt; delete marks.runFile; delete marks.runId;
}
// The text of a row the user typed, or null: not the harness's (a skill body, a summary, a command's output, a notification, a
// seat's hand-back frame), not a tool result, and not a reply that only says go on.
function typedTurn(row: TranscriptRow | null | undefined): string | null {
  if (!row || row.type !== 'user' || row.isMeta || row.isCompactSummary || row.interruptedMessageId) return null;
  const content = row.message?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    if (content.some((part) => part && part.type === 'tool_result')) return null;
    text = content.filter((part) => part && part.type === 'text').map((part) => String(part.text || '')).join('\n');
  }
  return HARNESS_ROW.test(text) || GO_ON.test(text) ? null : text;
}
function isRefused(row: TranscriptRow | null | undefined, callId: string): boolean {
  const content = row?.message?.content;
  return Array.isArray(content) && content.some((part) => part && part.type === 'tool_result' && part.tool_use_id === callId && part.is_error === true);
}
export function runLive(marks: Marks): boolean {
  const file = marks.runFile;
  const at = Number(marks.runAt);
  if (typeof file !== 'string' || !file || !Number.isFinite(at)) return true;
  let text = '';
  try {
    const { size } = fs.statSync(file);
    if (size <= at) return true;
    text = readBytes(file, RUN_TAIL, Math.max(at, size - RUN_TAIL)).toString('utf8');
  } catch { return true; }
  const own = new RegExp(`<command-name>\\s*/?(?:[\\w-]+:)?${String(marks.run || '').replace(/[^\w-]/g, '')}\\s*</command-name>`);
  const callId = typeof marks.runId === 'string' ? marks.runId : '';
  for (const line of text.split('\n')) {
    if (!line.includes('"user"')) continue;
    let row: TranscriptRow | null;
    try { row = JSON.parse(line) as TranscriptRow | null; } catch { continue; }
    if (callId && isRefused(row, callId)) return false;
    const typed = typedTurn(row);
    if (typed !== null && !own.test(typed)) return false;
  }
  return true;
}
