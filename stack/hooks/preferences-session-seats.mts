import fs from 'node:fs';
import path from 'path';
import type { Context, HookInput, Marks, SeatDocs, SeatFile } from './preferences-session-types.mts';
import { ARCH_SEAT, CODE_DOCS, JUDGE, READ_ONLY_BUILTINS, RUN_NAME, SEAT_ALL_TOOLS, SEAT_DISALLOWED_ENTRY, SEAT_EDIT_TOOL, SEAT_FRONTMATTER, SEAT_TOOLS_ENTRY, STAMP_BYTES, STAMP_COPY_ROUTE, seatDenies } from './preferences-session-consts.mts';
import { layout, prelude, runStore } from './preferences-session-base.mts';


// ---- who is handed what -------------------------------------------------------------------------------------------
// The seats an install holds as copies, from the install stamp: the `library-agents:` line (`name=<sha>,...`), which the
// plugin routes fill (seats linked from the library); on the full copy route (`seats-route: copy`) that line is empty and
// the `picked-agents:` line (`name@<home>,...`) names the copied seats, so it is read too. Empty with no stamp or one that
// cannot be read.
function copiedSeats(ctx: Context): Set<string> {
  for (const base of ctx.bases) {
    const file = path.join(base, '.claude', 'alfred-code.stamp');
    let text = '';
    try {
      if (!fs.lstatSync(file).isFile()) continue;
      const fd = fs.openSync(file, 'r');
      try { const buf = Buffer.alloc(STAMP_BYTES); text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, STAMP_BYTES, 0)); } finally { fs.closeSync(fd); }
    } catch { continue; }
    const names = (key: string, mark: string) => { const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(text); return m ? (m[1] as string).split(',').map((x) => (x.split(mark)[0] as string).trim()).filter((x) => /^[\w-]+$/.test(x)) : []; };
    const copyRoute = STAMP_COPY_ROUTE.test(text);
    return new Set([...names('library-agents', '='), ...(copyRoute ? names('picked-agents', '@') : [])]);
  }
  return new Set();
}
// The stack seat an agent type names, or '': `alfred-code:<seat>` always, a bare name only where the stamp records its copy.
export function stackSeat(ctx: Context, type: unknown): string {
  const m = /^(alfred-code:)?([\w-]+)$/.exec(String(type || ''));
  if (!m) return '';
  const seat = (m[2] as string);
  if (m[1]) return seat;
  return (JUDGE.test(seat) || ARCH_SEAT.test(seat)) && copiedSeats(ctx).has(seat) ? seat : '';
}
// What a seat is handed: a judge the code docs; the architecture analyzer the architecture doc, where `arch` holds -
// inside an architecture quality run at its start, and after a start that handed it at its reads.
export function seatDocs(ctx: Context, type: unknown, arch: unknown): SeatDocs | null {
  const seat = stackSeat(ctx, type);
  if (JUDGE.test(seat)) return { defs: CODE_DOCS, kind: 'code' };
  if (ARCH_SEAT.test(seat) && arch) return { defs: CODE_DOCS.filter((d) => d.key === 'ARCHITECTURE'), kind: 'architecture' };
  return null;
}
// Whether a seat is handed the code preferences at its start (C10): a stack judge or the architecture seat (`alfred-code:`
// spelled, as before); a stack or project seat whose definition grants an edit tool, lists no tools or lists `*`; a built-in
// or unresolved seat unless its type is a read-only built-in. No type, no push. `seat` is what `seatOf` returned.
export function seatGetsPush(seat: SeatFile | 'other' | null, type: unknown): boolean {
  if (!type) return false;
  const name = String(type).replace(/^alfred-code:/, '');
  if (name !== type && (JUDGE.test(name) || ARCH_SEAT.test(name))) return true;
  if (seat === 'other' || !seat || typeof seat.frontmatter !== 'string') return !READ_ONLY_BUILTINS.includes(String(type));
  const block = SEAT_FRONTMATTER.exec(seat.frontmatter);
  const entry = block ? SEAT_TOOLS_ENTRY.exec(String(block[1])) : null;
  const denied = block ? SEAT_DISALLOWED_ENTRY.exec(String(block[1])) : null;
  if (denied && seatDenies(String(denied[1]), 'Edit') && seatDenies(String(denied[1]), 'Write')) return false;
  if (!entry) return true;
  const tools = String(entry[1]).trim();
  return !tools || SEAT_ALL_TOOLS.test(tools) || SEAT_EDIT_TOOL.test(tools);
}
export const runOf = (name: unknown) => { const n = String(name || '').trim().replace(/^\//, ''); return RUN_NAME.test(n) ? n : ''; };
// A run starts where the transcript stood when it was recorded, and ends at the user's next typed turn - any but the run's
// own command row (the user's answer of 2026-10-22, 'Transcript check at the hold'): read only at an architecture
// analyzer's start and a reviewing main session's read while entries are left, never per prompt. No transcript, or one that cannot be read,
// keeps the run.
const RUN_TAIL = 8 * 1024 * 1024;
export function recordRun(marks: Marks, run: string, input: HookInput): void {
  marks.run = run;
  const p = prelude();
  // An expansion with no command_args reads its topic from the typed prompt minus its command, as the start hook does (R124).
  const typedArgs = () => (typeof input.command_args === 'string' ? input.command_args : String(input.prompt || '').replace(/^\s*\/[A-Za-z0-9:_-]+\s*/, ''));
  const args = input.hook_event_name === 'UserPromptExpansion' ? typedArgs() : (input.tool_input || {}).args;
  // A resume names no type: the run file's open ones are read, by the choice `quality-run.js resume` itself makes. None reads as every type.
  const open = (skill: 'capture' | 'loop'): string[] | null => {
    try {
      const store = runStore();
      return store && layout ? store.openParts(layout.sessionRoot(String(input.cwd || '')), skill, String(input.session_id || ''), /(?:^|\s)anyway(?:\s|$)/i.test(String(args ?? ''))) : null;
    } catch { return null; }
  };
  const parts = p && typeof p.qualityParts === 'function' ? p.qualityParts(run, args, open) : [];
  if (parts.length) marks.parts = parts; else delete marks.parts;
  delete marks.part;
  // the call's id: a hook that refused the call (the built-in review's deny, the fresh-session hold) ends the run at its
  // first read that would bring docs, where the record was made before anyone knew the call would run (review 2026-10-23)
  if (input.tool_use_id) marks.runId = String(input.tool_use_id); else delete marks.runId;
  const file = typeof input.transcript_path === 'string' ? input.transcript_path : '';
  let size = NaN;
  try { size = fs.statSync(file).size; } catch { /* not there yet: the whole file is after the start */ }
  if (file) { marks.runFile = file; marks.runAt = Number.isFinite(size) ? size : 0; } else { delete marks.runFile; delete marks.runAt; }
}
// A row the user typed: not the harness's (a skill body, a summary, a command's output, a notification, a seat's hand-back
// frame - hook-prelude.mts harnessPrompt's list - a `!` shell command and its output, an Esc's interrupt marker, which
// carries no isMeta), not a tool result.
const HARNESS_ROW = /^\s*(?:<(?:local-command-stdout|local-command-caveat|task-notification|agent-message|cross-session-message|bash-input|bash-stdout|bash-stderr)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message:|Here is a note offered by a side agent\b|\[Request interrupted by user)/;
// A typed reply that only says go on keeps the run (the user's answer of 2026-10-22, 'Keep go-on replies'): a typed
// 'continue' after an Esc ended it, so the helpers after it lost the hand-over. English only, as the other hooks read.
const GO_ON = /^\s*(?:continue|go on|proceed|carry on|resume|keep going|yes|ok|okay)[\s.!]*$/i;
function typedTurn(row: { type?: unknown, isMeta?: unknown, isCompactSummary?: unknown, interruptedMessageId?: unknown, message?: { content?: unknown } } | null | undefined): string | null {
  if (!row || row.type !== 'user' || row.isMeta || row.isCompactSummary || row.interruptedMessageId) return null;
  const c = row.message && row.message.content;
  let text = '';
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((x) => x && x.type === 'tool_result')) return null;
    text = c.filter((x) => x && x.type === 'text').map((x) => String(x.text || '')).join('\n');
  }
  return HARNESS_ROW.test(text) || GO_ON.test(text) ? null : text;
}
export function runLive(marks: Marks): boolean {
  const file = marks.runFile;
  const at = Number(marks.runAt);
  if (typeof file !== 'string' || !file || !Number.isFinite(at)) return true;
  let text = '';
  try {
    const size = fs.statSync(file).size;
    if (size <= at) return true;
    const from = Math.max(at, size - RUN_TAIL);
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(size - from); text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, from)); } finally { fs.closeSync(fd); }
  } catch { return true; }
  const own = new RegExp(`<command-name>\\s*/?(?:[\\w-]+:)?${String(marks.run || '').replace(/[^\w-]/g, '')}\\s*</command-name>`);
  const id = typeof marks.runId === 'string' && marks.runId ? marks.runId : '';
  for (const line of text.split('\n')) {
    if (!line.includes('"user"')) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const c = row && row.message && row.message.content;
    if (id && Array.isArray(c) && c.some((x) => x && x.type === 'tool_result' && x.tool_use_id === id && x.is_error === true)) return false;
    const typed = typedTurn(row);
    if (typed !== null && !own.test(typed)) return false;
  }
  return true;
}
